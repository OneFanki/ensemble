// 嵌入式浏览器的视图容器生命周期、布局槽位、同账号分屏与批量启动（从 browser.ts 抽离）。
import { randomUUID } from "node:crypto";
import {
  type EmbeddedState,
  type EmbeddedTab,
  type EmbeddedView,
  embeddedSlotRects,
  findViewContainer,
  isEmbeddedLayout,
  resolveSlotTabs,
  settleSplitPages,
} from "@shared/embedded";
import type { LayoutId, RoleColor, SlotRect } from "@shared/types";
import type { BrowserStore, TabRecord, ViewRecord } from "./browser-types";
import { dropOrphanPinsImpl, normalizeSlotPagesImpl } from "./stage-layout";

export interface ViewManagerHost {
  readonly store: BrowserStore;
  state(): EmbeddedState;
  findTab(tabId: string): TabRecord | undefined;
  requireTab(tabId: string): TabRecord;
  findView(viewId: string): ViewRecord | undefined;
  requireView(viewId: string): ViewRecord;
  viewTabs(viewId: string): TabRecord[];
  instanceTabs(instanceId: string): TabRecord[];
  instanceRoot(instanceId: string): TabRecord | undefined;
  activePageOf(instanceId: string): TabRecord | undefined;
  pageForSlot(view: ViewRecord, index: number): TabRecord | undefined;
  viewRoots(viewId: string): TabRecord[];
  setActivePage(tab: TabRecord): void;
  assignView(tab: TabRecord, viewId: string): void;
  detachFromView(tab: TabRecord): void;
  normalizeSlots(view: ViewRecord): void;
  applyLayout(): void;
  emitState(): void;
  flushHeldState(): void;
  createTab(input: {
    url?: string;
    identityId?: string;
    siteId?: string;
    label?: string;
    color?: RoleColor;
    viewId?: string;
    origin?: "view" | "manual" | "ai";
  }): Promise<EmbeddedTab>;
  closeTab(tabId: string): EmbeddedState;
}

/**
 * Opens (or reuses) the container for a saved view definition.
 *
 * Reopening merges into the existing container so logins survive; the caller
 * adds the members that are missing and then calls `activateView`.
 */
export function ensureViewImpl(
  host: ViewManagerHost,
  input: {
    viewDefinitionId: string;
    name: string;
    layoutId: LayoutId;
    color?: RoleColor;
  },
): string {
  const existing = host.store.views.find(
    (view) => view.viewDefinitionId === input.viewDefinitionId,
  );
  if (existing) {
    existing.name = input.name;
    if (input.color) existing.color = input.color;
    if (isEmbeddedLayout(input.layoutId) && existing.slotTabs.length === 0) {
      existing.layoutId = input.layoutId;
    }
    return existing.id;
  }
  const view = addViewImpl(host.store, {
    name: input.name,
    layoutId: input.layoutId,
    viewDefinitionId: input.viewDefinitionId,
    ...(input.color ? { color: input.color } : {}),
  });
  return view.id;
}

/** Creates an empty view container and puts it on stage. */
export function createViewImpl(
  host: ViewManagerHost,
  input: { name?: string; layoutId?: LayoutId; color?: RoleColor },
): EmbeddedState {
  const { store } = host;
  const view = addViewImpl(store, {
    name: input.name ?? "",
    layoutId: input.layoutId ?? "free",
    ...(input.color ? { color: input.color } : {}),
  });
  store.activeViewId = view.id;
  delete store.activeTabId;
  host.applyLayout();
  host.emitState();
  return host.state();
}

export function addViewImpl(
  store: BrowserStore,
  input: {
    name: string;
    layoutId: LayoutId;
    color?: RoleColor;
    viewDefinitionId?: string;
  },
): ViewRecord {
  const slotCount = embeddedSlotRects(input.layoutId, {
    x: 0,
    y: 0,
    width: 1,
    height: 1,
  }).length;
  store.viewSeq += 1;
  const view: ViewRecord = {
    id: randomUUID(),
    name: input.name.trim() || `视图 ${store.viewSeq}`,
    ...(input.color ? { color: input.color } : {}),
    ...(input.viewDefinitionId ? { viewDefinitionId: input.viewDefinitionId } : {}),
    layoutId: input.layoutId,
    slotTabs: new Array<string | null>(slotCount).fill(null),
    collapsed: false,
  };
  store.views.push(view);
  return view;
}

/** Brings a view on stage; `null` returns to the flat loose-tab list. */
export function activateViewImpl(host: ViewManagerHost, viewId: string | null): EmbeddedState {
  const { store } = host;
  if (!viewId) {
    store.activeViewId = undefined;
    const loose = store.tabs.filter((tab) => !tab.viewId);
    const remembered = loose.find((tab) => tab.id === store.activeTabId);
    store.activeTabId = (remembered ?? loose[0])?.id;
  } else {
    const view = host.requireView(viewId);
    store.activeViewId = view.id;
    const slotTab = view.slotTabs.find((id): id is string => Boolean(id));
    const root =
      (view.focusedTabId ? host.findTab(view.focusedTabId) : undefined) ||
      (slotTab ? host.findTab(slotTab) : undefined) ||
      host.viewRoots(view.id)[0];
    store.activeTabId = root ? (host.activePageOf(root.instanceId)?.id ?? root.id) : undefined;
    if (root) view.focusedTabId = root.id;
  }
  host.applyLayout();
  host.emitState();
  return host.state();
}

export function setViewLayoutImpl(
  host: ViewManagerHost,
  viewId: string,
  layoutId: LayoutId,
): EmbeddedState {
  const view = host.requireView(viewId);
  const next = layoutId === "1x1" ? "free" : layoutId;
  if (!isEmbeddedLayout(next)) return host.state();
  view.layoutId = next;
  delete view.slotRects;
  host.normalizeSlots(view);
  host.applyLayout();
  if (view.viewDefinitionId) {
    host.store.options.onViewLayoutChange?.(view.viewDefinitionId, next);
  }
  host.emitState();
  return host.state();
}

/** Applies slot geometry dragged by hand (fractions 0–1 of the stage). */
export function setViewSlotRectsImpl(
  host: ViewManagerHost,
  viewId: string,
  rects: SlotRect[],
): EmbeddedState {
  const view = host.requireView(viewId);
  if (!rects.length) return host.state();
  view.slotRects = rects.map((rect) => ({
    x: Math.max(0, Math.min(1, rect.x)),
    y: Math.max(0, Math.min(1, rect.y)),
    width: Math.max(0.02, Math.min(1, rect.width)),
    height: Math.max(0.02, Math.min(1, rect.height)),
  }));
  host.applyLayout();
  host.emitState();
  return host.state();
}

/** Pins a tab into one slot of a view; `null` clears it. */
export function pinTabImpl(
  host: ViewManagerHost,
  viewId: string,
  slotIndex: number,
  tabId: string | null,
): EmbeddedState {
  const view = host.requireView(viewId);
  const slotCount = embeddedSlotRects(
    view.layoutId,
    { x: 0, y: 0, width: 1, height: 1 },
    view.slotRects,
  ).length;
  if (slotIndex < 0 || slotIndex >= slotCount) throw new Error("槽位不存在");
  const tab = tabId ? host.requireTab(tabId) : undefined;
  const root = tab ? (host.instanceRoot(tab.instanceId) ?? tab) : undefined;
  placeInstanceInSlotImpl(host, view, slotIndex, root, tab);
  host.applyLayout();
  host.emitState();
  return host.state();
}

/**
 * Puts one *page* into a slot, splitting an instance across two cells.
 *
 * Both cells name the same instance, and `slotPages` says which page each one
 * shows so cookies, storage, and the session partition stay shared.
 */
export function splitTabIntoSlotImpl(
  host: ViewManagerHost,
  viewId: string,
  slotIndex: number,
  pageId: string,
): EmbeddedState {
  const { store } = host;
  const view = host.requireView(viewId);
  const slotCount = embeddedSlotRects(
    view.layoutId,
    { x: 0, y: 0, width: 1, height: 1 },
    view.slotRects,
  ).length;
  if (slotIndex < 0 || slotIndex >= slotCount) throw new Error("槽位不存在");
  const page = host.requireTab(pageId);
  const root = host.instanceRoot(page.instanceId) ?? page;
  if (root.viewId && root.viewId !== view.id) {
    host.detachFromView(root);
  }
  for (const item of host.instanceTabs(root.instanceId)) item.viewId = view.id;

  const next = [...view.slotTabs];
  while (next.length < slotCount) next.push(null);
  next[slotIndex] = root.id;
  const pages = normalizeSlotPagesImpl(host, view);
  for (let index = 0; index < next.length; index += 1) {
    if (index === slotIndex || pages[index]) continue;
    if (view.slotTabs[index] !== root.id) continue;
    const showing = host.pageForSlot(view, index);
    if (showing && showing.id !== page.id) pages[index] = showing.id;
  }
  view.slotTabs = resolveSlotTabs(
    host.viewRoots(view.id).map((item) => item.id),
    next,
    slotCount,
    { allowDuplicates: true },
  );
  pages[slotIndex] = page.id;

  const settled = settleSplitPages({
    slotTabs: view.slotTabs,
    slotPages: pages,
    slotIndex,
    rootId: root.id,
    pageId: page.id,
    instanceActiveId: host.activePageOf(root.instanceId)?.id,
    otherPages: host
      .instanceTabs(root.instanceId)
      .map((item) => item.id)
      .filter((id) => id !== page.id),
  });
  if (settled.released.length > 0) {
    view.slotTabs = resolveSlotTabs(
      host.viewRoots(view.id).map((item) => item.id),
      settled.slotTabs,
      slotCount,
      { allowDuplicates: true },
    );
  }
  view.slotPages = settled.slotPages;

  view.focusedTabId = root.id;
  store.activeTabId = page.id;
  store.activeViewId = view.id;
  host.applyLayout();
  host.emitState();
  return host.state();
}

/** Ends a split: every cell of that instance goes back to following it. */
export function unsplitSlotImpl(
  host: ViewManagerHost,
  viewId: string,
  slotIndex: number,
): EmbeddedState {
  const view = host.requireView(viewId);
  const rootId = view.slotTabs[slotIndex];
  if (!rootId) return host.state();
  if (view.slotPages) {
    view.slotPages = view.slotPages.map((id, index) =>
      view.slotTabs[index] === rootId ? null : id,
    );
    dropOrphanPinsImpl(host, view);
  }
  host.applyLayout();
  host.emitState();
  return host.state();
}

function placeInstanceInSlotImpl(
  host: ViewManagerHost,
  view: ViewRecord,
  slotIndex: number,
  root: TabRecord | undefined,
  pinned?: TabRecord,
): void {
  const { store } = host;
  const slotCount = embeddedSlotRects(
    view.layoutId,
    { x: 0, y: 0, width: 1, height: 1 },
    view.slotRects,
  ).length;
  if (root && root.viewId !== view.id) {
    host.assignView(root, view.id);
  }
  const next = [...view.slotTabs];
  while (next.length < slotCount) next.push(null);
  if (root) {
    const duplicate = next.indexOf(root.id);
    if (duplicate >= 0) next[duplicate] = null;
  }
  next[slotIndex] = root ? root.id : null;
  view.slotTabs = resolveSlotTabs(
    host.viewRoots(view.id).map((item) => item.id),
    next,
    slotCount,
  );
  if (root && view.focusedTabId !== root.id) {
    view.focusedTabId = root.id;
    store.activeTabId = pinned?.id ?? root.id;
  }
  store.activeViewId = view.id;
}

/**
 * Launches a batch of identities into one view, a few pages at a time.
 *
 * Any failure recycles every page this call created together with the
 * container: a batch is all-or-nothing.
 */
export async function launchIdentityBatchImpl(
  host: ViewManagerHost,
  inputs: Array<{
    identityId?: string;
    siteId?: string;
    label?: string;
    color?: RoleColor;
    url?: string;
  }>,
  viewId: string,
  onCreated?: (tab: EmbeddedTab, index: number) => void,
  concurrency = 8,
): Promise<EmbeddedState> {
  const { store } = host;
  const view = host.requireView(viewId);
  let failed = false;
  let cursor = 0;
  view.launching = { total: inputs.length, done: 0 };
  store.stateHold += 1;
  const worker = async (): Promise<void> => {
    while (cursor < inputs.length && !failed) {
      const index = cursor++;
      const input = inputs[index];
      if (!input) break;
      try {
        const tab = await host.createTab({
          ...(input.url ? { url: input.url } : {}),
          ...(input.identityId ? { identityId: input.identityId } : {}),
          ...(input.siteId ? { siteId: input.siteId } : {}),
          ...(input.label ? { label: input.label } : {}),
          ...(input.color ? { color: input.color } : {}),
          viewId: view.id,
          origin: "manual",
        });
        onCreated?.(tab, index);
        pinBatchTabImpl(host, view, index, tab.id);
        if (view.launching) view.launching.done += 1;
        host.flushHeldState();
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  const results = await Promise.allSettled(
    Array.from({ length: Math.max(1, Math.min(concurrency, inputs.length)) }, worker),
  );
  const failure = results.find((item) => item.status === "rejected");
  if (failure) {
    failed = true;
    closeViewImpl(host, view.id, "all");
    store.stateHold = Math.max(0, store.stateHold - 1);
    store.stateHeld = false;
    host.emitState();
    throw failure.reason;
  }
  host.applyLayout();
  delete view.launching;
  store.stateHold = Math.max(0, store.stateHold - 1);
  store.stateHeld = false;
  host.emitState();
  return host.state();
}

function pinBatchTabImpl(
  host: ViewManagerHost,
  view: EmbeddedView,
  slotIndex: number,
  tabId: string,
): void {
  const slotCount = embeddedSlotRects(
    view.layoutId,
    { x: 0, y: 0, width: 1, height: 1 },
    view.slotRects,
  ).length;
  if (slotIndex < 0 || slotIndex >= slotCount) return;
  const tab = host.requireTab(tabId);
  const root = host.instanceRoot(tab.instanceId) ?? tab;
  placeInstanceInSlotImpl(host, view, slotIndex, root, tab);
  host.applyLayout();
  host.emitState();
}

export function renameViewImpl(host: ViewManagerHost, viewId: string, name: string): EmbeddedState {
  const view = host.requireView(viewId);
  const next = name.trim();
  if (next) view.name = next;
  host.emitState();
  return host.state();
}

export function setViewColorImpl(
  host: ViewManagerHost,
  viewId: string,
  color: RoleColor | null,
): EmbeddedState {
  const view = host.requireView(viewId);
  if (color) view.color = color;
  else delete view.color;
  host.emitState();
  return host.state();
}

export function setViewCollapsedImpl(
  host: ViewManagerHost,
  viewId: string,
  collapsed: boolean,
): EmbeddedState {
  const view = host.requireView(viewId);
  view.collapsed = collapsed;
  host.emitState();
  return host.state();
}

/** Points the toolbar back at the page the view already shows. */
export function keepViewSelectionImpl(
  host: ViewManagerHost,
  viewId: string,
  preferredTabId?: string,
): EmbeddedState {
  const { store } = host;
  const view = host.findView(viewId);
  if (!view) return host.state();
  const occupied = view.slotTabs.filter((id): id is string => Boolean(id));
  const selected =
    (preferredTabId && occupied.includes(preferredTabId) ? preferredTabId : undefined) ??
    occupied[0];
  const target = selected ? host.findTab(selected) : undefined;
  const page = target ? host.activePageOf(target.instanceId) : undefined;
  if (page && target) {
    store.activeTabId = page.id;
    host.setActivePage(page);
    view.focusedTabId = target.id;
  }
  store.activeViewId = view.id;
  host.applyLayout();
  host.emitState();
  return host.state();
}

/** Closes a view container, and with it some or all of its pages. */
export function closeViewImpl(
  host: ViewManagerHost,
  viewId: string,
  mode: "all" | "opened" | "ai" = "all",
): EmbeddedState {
  const { store } = host;
  // 两种 id 都认：台上容器的 id，或保存的视图定义的 id。
  const view = findViewContainer(store.views, viewId, store.activeViewId);
  if (!view) return host.state();
  const doomed = host.viewTabs(view.id).filter((tab) => {
    if (mode === "all") return true;
    if (mode === "ai") return tab.origin !== "manual";
    return tab.origin === "view";
  });
  for (const tab of doomed) host.closeTab(tab.id);
  for (const tab of host.viewTabs(view.id)) delete tab.viewId;
  store.views = store.views.filter((item) => item.id !== view.id);
  if (store.activeViewId === view.id) {
    store.activeViewId = undefined;
    const loose = store.tabs.filter((tab) => !tab.viewId);
    store.activeTabId = loose[0]?.id;
  }
  host.applyLayout();
  host.emitState();
  return host.state();
}

/** View on stage, for AI tools that omit an explicit view id. */
export function defaultViewIdImpl(store: BrowserStore): string | undefined {
  return store.activeViewId;
}

/** View a layout tool should act on, grouping loose AI tabs into a new view if needed. */
export function layoutTargetViewImpl(host: ViewManagerHost, layoutId?: string): string | undefined {
  const { store } = host;
  if (store.activeViewId) return store.activeViewId;
  const loose = store.tabs.filter((tab) => !tab.viewId && tab.origin === "ai");
  if (loose.length === 0) return undefined;
  const layout = layoutId && isEmbeddedLayout(layoutId) ? layoutId : "2x1";
  const view = addViewImpl(store, { name: "新视图", layoutId: layout });
  for (const tab of loose) host.assignView(tab, view.id);
  store.activeViewId = view.id;
  store.activeTabId = loose[0]?.id;
  host.applyLayout();
  host.emitState();
  return view.id;
}

/** First cell of a view that holds no instance. */
export function firstEmptySlotImpl(host: ViewManagerHost, viewId: string): number | undefined {
  const view = host.findView(viewId);
  if (!view) return undefined;
  const slotCount = embeddedSlotRects(
    view.layoutId,
    { x: 0, y: 0, width: 1, height: 1 },
    view.slotRects,
  ).length;
  const slots = resolveSlotTabs(
    host.viewRoots(view.id).map((item) => item.id),
    view.slotTabs,
    slotCount,
  );
  const index = slots.indexOf(null);
  return index >= 0 ? index : undefined;
}

/** Re-applies a saved `slotAssignments` map after a container was (re)opened. */
export function applySlotAssignmentsImpl(
  host: ViewManagerHost,
  viewId: string,
  slots: Record<string, number>,
): void {
  const view = host.findView(viewId);
  if (!view) return;
  const slotCount = embeddedSlotRects(
    view.layoutId,
    { x: 0, y: 0, width: 1, height: 1 },
    view.slotRects,
  ).length;
  const next: (string | null)[] = new Array<string | null>(slotCount).fill(null);
  for (const [tabId, index] of Object.entries(slots)) {
    if (index >= 0 && index < slotCount && !next[index] && host.findTab(tabId)) {
      next[index] = tabId;
    }
  }
  view.slotTabs = resolveSlotTabs(
    host.viewTabs(view.id).map((tab) => tab.id),
    next,
    slotCount,
  );
  host.applyLayout();
}
