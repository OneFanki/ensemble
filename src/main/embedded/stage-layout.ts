// 嵌入式浏览器的舞台几何计算、槽位归一化与离台页面泊位（从 browser.ts 抽离）。
import {
  EMBEDDED_SLOT_HEADER,
  type EmbeddedViewport,
  embeddedSlotRects,
  embeddedViewRect,
  insetSlotRects,
  isBlankTab,
  resolveSlotPages,
  resolveSlotTabs,
  type StageRect,
  stageDrawsSlotHeaders,
  viewportFitRect,
} from "@shared/embedded";
import type { BrowserStore, TabRecord, ViewRecord } from "./browser-types";

export interface StageLayoutHost {
  readonly store: BrowserStore;
  activeView(): ViewRecord | undefined;
  findTab(tabId: string): TabRecord | undefined;
  activePageOf(instanceId: string): TabRecord | undefined;
  pageForSlot(view: ViewRecord, index: number): TabRecord | undefined;
  viewRoots(viewId: string): TabRecord[];
  viewportOf(tab: TabRecord): EmbeddedViewport | undefined;
  applyZoom(tab: TabRecord, percent: number): void;
  wakeTab(tabId: string): Promise<void>;
  placeDevTools(tab: TabRecord, forOpening?: boolean): void;
  syncTouchCursorPoller(): void;
  stopTouchCursorPoller(): void;
  sendState(): void;
}

/** The renderer reports where the views may paint. */
export function setStageImpl(host: StageLayoutHost, stage: StageRect | null): void {
  const { store } = host;
  store.stage = stage;
  if (stage) store.lastStage = stage;
  applyLayoutImpl(host);
  if (stage) host.syncTouchCursorPoller();
  else host.stopTouchCursorPoller();
  /*
   * The renderer draws a guest from `bounds`, so a layout change only reaches
   * the screen through a state broadcast. Without this the nodes kept the
   * rect they were given before the run dock opened and covered it.
   */
  host.sendState();
}

export function normalizeSlotPagesImpl(
  host: Pick<StageLayoutHost, "findTab">,
  view: ViewRecord,
): (string | null)[] {
  return resolveSlotPages(
    view.slotTabs,
    view.slotPages,
    (tabId) => host.findTab(tabId)?.instanceId,
  );
}

/** True while two slots of this view hold the same instance on purpose. */
export function viewHasSplitImpl(view: ViewRecord): boolean {
  const seen = new Set<string>();
  for (const id of view.slotTabs) {
    if (!id) continue;
    if (seen.has(id)) return true;
    seen.add(id);
  }
  return false;
}

/**
 * Drops pins whose cell no longer repeats another cell's instance.
 *
 * A pin is only meaningful while its instance fills at least two cells. Once a
 * split collapses — the pinned page closed, the duplicate cell cleared — any pin
 * left behind would silently freeze the surviving cell on whatever page it was
 * showing, and the strip would look like it could still switch pages but could
 * not.
 */
export function dropOrphanPinsImpl(host: Pick<StageLayoutHost, "findTab">, view: ViewRecord): void {
  if (!view.slotPages) return;
  const pages = normalizeSlotPagesImpl(host, view);
  if (pages.some(Boolean)) view.slotPages = pages;
  else delete view.slotPages;
}

/**
 * Rebuilds a view's slot table from its layout.
 *
 * The slot count follows the layout, not the stage: it is decided by the preset
 * or the hand-dragged fractions, so this must not depend on the browser page
 * being mounted.
 */
export function normalizeSlotsImpl(host: StageLayoutHost, view: ViewRecord): void {
  const count = embeddedSlotRects(
    view.layoutId,
    { x: 0, y: 0, width: 1, height: 1 },
    view.slotRects,
  ).length;
  view.slotTabs = resolveSlotTabs(
    host.viewRoots(view.id).map((tab) => tab.id),
    view.slotTabs,
    count,
    // A slot table that already repeats an instance is a deliberate split;
    // re-resolving must not collapse it back to one cell.
    { allowDuplicates: viewHasSplitImpl(view) },
  );
  // Page pins follow the slots they belong to: a reshuffle that moved a cell
  // to another instance, or a trimmed tail, must not leave a stale pin.
  const pages = normalizeSlotPagesImpl(host, view);
  if (pages.some(Boolean)) view.slotPages = pages;
  else delete view.slotPages;
  if (view.focusedTabId && !view.slotTabs.includes(view.focusedTabId)) {
    const first = view.slotTabs.find((id): id is string => Boolean(id));
    if (first) view.focusedTabId = first;
    else delete view.focusedTabId;
  }
}

/**
 * The rect a page's view takes inside its cell, and the zoom to go with it.
 *
 * Adaptive pages fill the cell at their usual zoom. Fixed-viewport pages are
 * scaled to fit and centred, with the zoom factor set to the fit scale so the
 * page lays out at exactly the requested CSS size.
 */
export function placePageSurfaceImpl(
  host: StageLayoutHost,
  tab: TabRecord,
  cell: StageRect,
): StageRect {
  const viewport = host.viewportOf(tab);
  if (!viewport) {
    delete tab.viewportScale;
    delete tab.fitCell;
    host.applyZoom(tab, tab.zoomOverride ?? host.store.defaultZoom);
    return cell;
  }
  const { rect, scale } = viewportFitRect(cell, viewport);
  tab.viewportScale = scale;
  tab.fitCell = cell;
  tab.view.webContents.setZoomFactor(scale);
  return rect;
}

export function applyLayoutImpl(host: StageLayoutHost): void {
  const { store } = host;
  const win = store.host;
  if (!win || win.isDestroyed()) return;
  /**
   * Slot tables are layout *state*, not geometry, so they are normalized even
   * when no stage has been reported.
   */
  const current = host.activeView();
  if (current) normalizeSlotsImpl(host, current);
  if (!store.stage) {
    for (const tab of store.tabs) {
      const contents = tab.view?.webContents;
      if (!contents || contents.isDestroyed()) continue;
      // 拆出的页面不归零：bounds 是弹窗内容区的记录，不是主窗口的舞台位置。
      if (store.options.popouts?.has(tab.id)) continue;
      tab.view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    }
    store.stagedTabs.clear();
    dockAllDevToolsImpl(host);
    return;
  }

  const view = host.activeView();
  if (!view) {
    const staged = new Set<string>();
    const tab = store.activeTabId ? host.findTab(store.activeTabId) : undefined;
    const page = tab ? host.activePageOf(tab.instanceId) : undefined;
    if (
      page &&
      !page.viewId &&
      // 拆出的页面画在弹窗里，不占主舞台：选中它时舞台留白，像素归弹窗管。
      !store.options.popouts?.has(page.id) &&
      !isBlankTab(page) &&
      page.view?.webContents &&
      !page.view.webContents.isDestroyed()
    ) {
      void host.wakeTab(page.id);
      page.view.setBounds(placePageSurfaceImpl(host, page, store.stage));
      staged.add(page.id);
    }
    parkUnstagedImpl(host, staged);
    dockAllDevToolsImpl(host);
    return;
  }

  const slots = insetSlotRects(
    embeddedSlotRects(view.layoutId, store.stage, view.slotRects),
    store.stage,
  );
  const header = stageDrawsSlotHeaders(slots.length) ? EMBEDDED_SLOT_HEADER : 0;
  const staged = new Set<string>();
  slots.forEach((slot, index) => {
    const rootId = view.slotTabs[index];
    if (!rootId) return;
    const page = host.pageForSlot(view, index);
    if (!page?.view || page.view.webContents.isDestroyed()) return;
    if (isBlankTab(page)) return;
    void host.wakeTab(page.id);
    page.view.setBounds(placePageSurfaceImpl(host, page, embeddedViewRect(slot, header)));
    staged.add(page.id);
  });
  parkUnstagedImpl(host, staged);
  dockAllDevToolsImpl(host);
}

/** Re-seats every open panel beside its page after a layout pass. */
export function dockAllDevToolsImpl(host: StageLayoutHost): void {
  for (const tab of host.store.tabs) {
    if (tab.devtools) host.placeDevTools(tab);
  }
}

/** Clears the placement of every page this pass did not stage. */
export function parkUnstagedImpl(host: StageLayoutHost, staged: Set<string>): void {
  const { store } = host;
  for (const tab of store.tabs) {
    if (staged.has(tab.id)) continue;
    // 拆出的页面不属于主窗口的舞台：它的 bounds 记录的是弹窗内容区（remount
    // 时写入，resize 时跟随），归零会让截图路径把它当成没有视口的页面。
    if (store.options.popouts?.has(tab.id)) continue;
    const contents = tab.view?.webContents;
    if (!contents || contents.isDestroyed()) continue;
    const viewport = host.viewportOf(tab);
    if (viewport && store.stage) {
      const { rect, scale } = viewportFitRect(store.stage, viewport);
      tab.viewportScale = scale;
      contents.setZoomFactor(scale);
      tab.view.setBounds({ x: -rect.width, y: rect.y, width: rect.width, height: rect.height });
      continue;
    }
    const bounds = tab.view.getBounds();
    if (bounds.width <= 0 || bounds.height <= 0) continue;
    tab.view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  }
  store.stagedTabs = staged;
}

/** Whether the window carrying the stage is on screen right now. */
export function hostVisibleImpl(store: BrowserStore): boolean {
  const win = store.host;
  if (!win || win.isDestroyed()) return false;
  return win.isVisible() && !win.isMinimized();
}

/**
 * Size of the window content area, used to decide whether a page can be seen.
 *
 * With the window hidden to the tray, `getContentBounds()` is not always
 * usable, so the last real measurement is remembered instead of falling back
 * to a guess.
 */
export function hostContentSizeImpl(store: BrowserStore): { width: number; height: number } {
  const win = store.host;
  if (win && !win.isDestroyed()) {
    const bounds = win.getContentBounds();
    if (bounds.width > 0 && bounds.height > 0) {
      store.lastContentSize = { width: bounds.width, height: bounds.height };
      return store.lastContentSize;
    }
  }
  if (store.lastContentSize) return store.lastContentSize;
  return { width: 1920, height: 1080 };
}
