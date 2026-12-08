// 嵌入式浏览器的状态查询、描述序列化、配置变更与状态广播（从 browser.ts 抽离）。
import { type SleepCandidate, sleepExemptReason } from "@core/cdp/sleep";
import { type AiPageContext, aiOriginOf } from "@shared/ai-policy";
import {
  clampZoom,
  EMBEDDED_DEFAULT_PROFILE_ID,
  type EmbeddedState,
  type EmbeddedTab,
  type EmbeddedView,
  type EmbeddedViewport,
  findViewContainer,
  normalizePerfSampleInterval,
  normalizePerfWindow,
  resolveDefaultTabId,
} from "@shared/embedded";
import type { BrowserWindow } from "electron";
import type { BrowserStore, PerfConfig, TabRecord, ViewRecord } from "./browser-types";

export interface BrowserStateHost {
  readonly store: BrowserStore;
  partitionOf(tab: TabRecord): string;
  devtoolsOpen(tab: TabRecord): boolean;
  sleepFacts(tab: TabRecord, now: number): SleepCandidate | undefined;
  startPerfSampling(tab: TabRecord, owner?: "panel" | "ai"): Promise<void>;
  applyLayout(): void;
  syncTouchCursorPoller(): void;
  stopTouchCursorPoller(): void;
  closeAllTabs(): void;
  sweepFrozenCandidates(): void;
  wakeStagedTabs(): void;
}

export function viewportOfImpl(store: BrowserStore, tab: TabRecord): EmbeddedViewport | undefined {
  if (tab.device) return { width: tab.device.width, height: tab.device.height };
  if (tab.viewportOverride !== undefined) return tab.viewportOverride ?? undefined;
  return store.defaultViewport;
}

export function applyZoomImpl(store: BrowserStore, tab: TabRecord, percent: number): void {
  const contents = tab.view.webContents;
  if (contents.isDestroyed()) return;
  if (viewportOfImpl(store, tab)) {
    contents.setZoomFactor(tab.viewportScale ?? 1);
    return;
  }
  contents.setZoomFactor(Math.min(2, Math.max(0.5, percent / 100)));
}

export function setDefaultZoomImpl(host: BrowserStateHost, percent: number): void {
  const { store } = host;
  const next = clampZoom(percent);
  if (next === store.defaultZoom) return;
  store.defaultZoom = next;
  for (const tab of store.tabs) {
    if (tab.zoomOverride !== undefined) continue;
    applyZoomImpl(store, tab, next);
  }
  emitStateImpl(host);
}

export function setDefaultViewportImpl(
  host: BrowserStateHost,
  size: EmbeddedViewport | undefined,
): void {
  const { store } = host;
  if (
    store.defaultViewport?.width === size?.width &&
    store.defaultViewport?.height === size?.height
  ) {
    return;
  }
  store.defaultViewport = size;
  for (const tab of store.tabs) {
    if (tab.viewportOverride !== undefined) {
      if (!viewportOfImpl(store, tab)) {
        delete tab.viewportScale;
        applyZoomImpl(store, tab, tab.zoomOverride ?? store.defaultZoom);
      }
      continue;
    }
    if (viewportOfImpl(store, tab)) continue;
    delete tab.viewportScale;
    applyZoomImpl(store, tab, tab.zoomOverride ?? store.defaultZoom);
  }
  host.applyLayout();
  emitStateImpl(host);
}

export function setPerfConfigImpl(
  host: BrowserStateHost,
  config: { intervalMs?: number; windowMs?: number },
): void {
  const { store } = host;
  const next: PerfConfig = {
    intervalMs: normalizePerfSampleInterval(config.intervalMs ?? store.perfConfig.intervalMs),
    windowMs: normalizePerfWindow(config.windowMs ?? store.perfConfig.windowMs),
  };
  if (
    next.intervalMs === store.perfConfig.intervalMs &&
    next.windowMs === store.perfConfig.windowMs
  ) {
    return;
  }
  store.perfConfig = next;
  for (const tab of store.tabs) {
    if (tab.perf?.owner !== "panel") continue;
    void host.startPerfSampling(tab, "panel");
  }
}

export function attachHostImpl(host: BrowserStateHost, win: BrowserWindow): void {
  const { store } = host;
  if (store.host === win) return;
  store.host = win;
  store.stage = null;
  win.once("closed", () => {
    if (store.host !== win) return;
    host.stopTouchCursorPoller();
    store.host = null;
    store.stage = null;
    host.closeAllTabs();
    emitStateImpl(host);
  });
  win.on("resize", () => {
    if (store.host !== win) return;
    host.applyLayout();
    host.syncTouchCursorPoller();
  });
  win.on("focus", () => host.syncTouchCursorPoller());
  win.on("blur", () => host.stopTouchCursorPoller());
  win.on("minimize", () => {
    host.stopTouchCursorPoller();
    host.sweepFrozenCandidates();
  });
  win.on("restore", () => {
    host.syncTouchCursorPoller();
    host.wakeStagedTabs();
  });
  // 托盘收纳走 hide：与最小化同一语义——用户看不见舞台，台上页照常入冻；
  // 唤醒对称地发生在 show。
  win.on("hide", () => host.sweepFrozenCandidates());
  win.on("show", () => {
    if (win.isMinimized()) return;
    host.wakeStagedTabs();
  });
  sendStateImpl(host);
}

export function isOpenImpl(store: BrowserStore): boolean {
  return Boolean(store.host && !store.host.isDestroyed());
}

export function stateImpl(host: BrowserStateHost): EmbeddedState {
  const { store } = host;
  return {
    tabs: store.tabs.map((tab) => describeImpl(host, tab)),
    views: store.views.map((view) => describeViewImpl(view)),
    ...(store.activeTabId ? { activeTabId: store.activeTabId } : {}),
    ...(store.activeViewId ? { activeViewId: store.activeViewId } : {}),
    ...(store.devtoolsParked ? { devtoolsParked: true } : {}),
    carrier: "guest",
  };
}

export function describeImpl(host: BrowserStateHost, tab: TabRecord): EmbeddedTab {
  const { store } = host;
  const contents = tab.view?.webContents;
  const effectiveViewport = viewportOfImpl(store, tab);
  const pending = !contents || contents.isDestroyed();
  const audible = Boolean(contents && !contents.isDestroyed() && contents.isCurrentlyAudible());
  const frozen = store.frozenTabs.has(tab.id);
  const sleepExempt = frozen
    ? undefined
    : (() => {
        const now = Date.now();
        const candidate = host.sleepFacts(tab, now);
        return candidate ? sleepExemptReason(candidate, now) : undefined;
      })();
  const clean = store.cleanInstances.has(tab.instanceId);
  const profileId =
    store.instanceProfiles.get(tab.instanceId) ??
    (clean || tab.identityId ? undefined : EMBEDDED_DEFAULT_PROFILE_ID);
  return {
    id: tab.id,
    ...(tab.identityId ? { identityId: tab.identityId } : {}),
    ...(tab.siteId ? { siteId: tab.siteId } : {}),
    label: tab.label,
    ...(tab.color ? { color: tab.color } : {}),
    url: tab.url,
    title: tab.title,
    ...(tab.favicon ? { favicon: tab.favicon } : {}),
    loading: tab.loading,
    canGoBack: safeNavImpl(tab, "canGoBack"),
    canGoForward: safeNavImpl(tab, "canGoForward"),
    ...(tab.viewId ? { viewId: tab.viewId } : {}),
    origin: tab.origin,
    instanceId: tab.instanceId,
    ...(tab.openerId ? { openerId: tab.openerId } : {}),
    ...(clean ? { clean: true } : {}),
    ...(profileId ? { profileId } : {}),
    partition: host.partitionOf(tab),
    active: store.instanceActive.get(tab.instanceId) === tab.id,
    ...(store.options.popouts?.has(tab.id) ? { popout: true } : {}),
    ...(tab.muted ? { muted: true } : {}),
    ...(audible ? { audible: true } : {}),
    ...(tab.everAudible ? { everAudible: true } : {}),
    ...(frozen ? { sleeping: true } : {}),
    ...(sleepExempt ? { sleepExempt } : {}),
    ...(tab.dialog
      ? {
          dialog: {
            type: tab.dialog.type,
            message: tab.dialog.message,
            ...(tab.dialog.defaultPrompt ? { defaultPrompt: tab.dialog.defaultPrompt } : {}),
          },
        }
      : {}),
    ...(tab.sleepPolicy ? { sleepPolicy: tab.sleepPolicy } : {}),
    zoom: effectiveViewport
      ? Math.round((tab.viewportScale ?? 1) * 100)
      : (tab.zoomOverride ?? store.defaultZoom),
    ...(effectiveViewport ? { viewport: effectiveViewport } : {}),
    ...(tab.viewportOverride === undefined
      ? {}
      : { viewportOverride: tab.viewportOverride ?? null }),
    ...(tab.device ? { device: { ...tab.device } } : {}),
    devtoolsOpen: host.devtoolsOpen(tab),
    ...(tab.devtools ? { devtoolsWidth: tab.devtools.width } : {}),
    ...(tab.devtoolsTab ? { devtoolsTab: tab.devtoolsTab } : {}),
    ...(pending
      ? {}
      : {
          bounds: (() => {
            const rect = tab.view.getBounds();
            return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
          })(),
          ...(tab.fitCell && store.stage && store.stagedTabs.has(tab.id)
            ? {
                cell: {
                  x: tab.fitCell.x - store.stage.x,
                  y: tab.fitCell.y - store.stage.y,
                  width: tab.fitCell.width,
                  height: tab.fitCell.height,
                },
              }
            : {}),
        }),
  };
}

export function describeViewImpl(view: ViewRecord): EmbeddedView {
  return {
    id: view.id,
    name: view.name,
    ...(view.color ? { color: view.color } : {}),
    ...(view.viewDefinitionId ? { viewDefinitionId: view.viewDefinitionId } : {}),
    layoutId: view.layoutId,
    ...(view.slotRects?.length ? { slotRects: view.slotRects.map((rect) => ({ ...rect })) } : {}),
    slotTabs: [...view.slotTabs],
    ...(view.slotPages?.some(Boolean) ? { slotPages: [...view.slotPages] } : {}),
    ...(view.launching ? { launching: { ...view.launching } } : {}),
    collapsed: view.collapsed,
    ...(view.focusedTabId ? { focusedTabId: view.focusedTabId } : {}),
  };
}

export function safeNavImpl(tab: TabRecord, direction: "canGoBack" | "canGoForward"): boolean {
  try {
    const history = tab.view.webContents.navigationHistory;
    return direction === "canGoBack" ? history.canGoBack() : history.canGoForward();
  } catch {
    return false;
  }
}

export function focusPageImpl(store: BrowserStore): void {
  const host = store.host;
  if (store.options.headless) {
    store.options.onShowPage?.();
    return;
  }
  if (!host || host.isDestroyed()) return;
  if (host.isMinimized()) host.restore();
  host.show();
  host.focus();
  store.options.onShowPage?.();
}

export function findViewImpl(store: BrowserStore, viewId: string): ViewRecord | undefined {
  return store.views.find((view) => view.id === viewId);
}

export function requireViewImpl(store: BrowserStore, viewId: string): ViewRecord {
  const view = findViewContainer(store.views, viewId, store.activeViewId);
  if (!view) {
    throw new Error(
      `视图不存在：${viewId}（保存的视图用 list_views 查，已打开的视图用 list_browser_tabs 的 views 查）`,
    );
  }
  return view;
}

export function activeViewImpl(store: BrowserStore): ViewRecord | undefined {
  return store.activeViewId ? findViewImpl(store, store.activeViewId) : undefined;
}

export function viewTabsImpl(store: BrowserStore, viewId: string): TabRecord[] {
  return store.tabs.filter((tab) => tab.viewId === viewId);
}

export function instanceTabsImpl(store: BrowserStore, instanceId: string): TabRecord[] {
  return store.tabs.filter((tab) => tab.instanceId === instanceId);
}

export function instanceRootImpl(store: BrowserStore, instanceId: string): TabRecord | undefined {
  return store.tabs.find((tab) => tab.id === instanceId) ?? instanceTabsImpl(store, instanceId)[0];
}

export function profileOfInstanceImpl(store: BrowserStore, instanceId: string): string | undefined {
  return store.instanceProfiles.get(instanceId);
}

export function activePageOfImpl(store: BrowserStore, instanceId: string): TabRecord | undefined {
  const activeId = store.instanceActive.get(instanceId);
  return (
    (activeId ? store.tabs.find((tab) => tab.id === activeId) : undefined) ??
    instanceRootImpl(store, instanceId)
  );
}

export function pageForSlotImpl(
  store: BrowserStore,
  view: ViewRecord,
  index: number,
): TabRecord | undefined {
  const rootId = view.slotTabs[index];
  if (!rootId) return undefined;
  const root = findTabImpl(store, rootId);
  const instanceId = root?.instanceId ?? rootId;
  const pinnedId = view.slotPages?.[index];
  if (pinnedId) {
    const pinned = findTabImpl(store, pinnedId);
    if (pinned && pinned.instanceId === instanceId) return pinned;
  }
  return activePageOfImpl(store, instanceId);
}

export function viewRootsImpl(store: BrowserStore, viewId: string): TabRecord[] {
  const seen = new Set<string>();
  const roots: TabRecord[] = [];
  for (const tab of store.tabs) {
    if (tab.viewId !== viewId || seen.has(tab.instanceId)) continue;
    seen.add(tab.instanceId);
    const root = instanceRootImpl(store, tab.instanceId);
    if (root) roots.push(root);
  }
  return roots;
}

export function setActivePageImpl(store: BrowserStore, tab: TabRecord): void {
  store.instanceActive.set(tab.instanceId, tab.id);
}

export function selectPageImpl(host: BrowserStateHost, tab: TabRecord): void {
  const { store } = host;
  setActivePageImpl(store, tab);
  store.activeTabId = tab.id;
  const root = instanceRootImpl(store, tab.instanceId);
  if (root?.viewId) {
    const view = findViewImpl(store, root.viewId);
    if (view) {
      view.focusedTabId = root.id;
      store.activeViewId = view.id;
    }
  }
  emitStateImpl(host);
}

export function findTabImpl(store: BrowserStore, tabId: string): TabRecord | undefined {
  return store.tabs.find((tab) => tab.id === tabId);
}

export function requireTabImpl(store: BrowserStore, tabId: string): TabRecord {
  const tab = findTabImpl(store, tabId);
  if (!tab) throw new Error(`标签页不存在：${tabId}`);
  if (tab.view.webContents.isDestroyed()) throw new Error("页面已关闭");
  return tab;
}

export function emitStateImpl(host: BrowserStateHost): void {
  const { store } = host;
  store.options.onStateChange?.(stateImpl(host));
  if (store.stateHold > 0) {
    store.stateHeld = true;
    return;
  }
  sendStateImpl(host);
}

export async function withoutBroadcastsImpl<T>(
  host: BrowserStateHost,
  work: () => Promise<T>,
): Promise<T> {
  const { store } = host;
  store.stateHold += 1;
  try {
    return await work();
  } finally {
    store.stateHold = Math.max(0, store.stateHold - 1);
    if (store.stateHold === 0 && store.stateHeld) {
      store.stateHeld = false;
      sendStateImpl(host);
    }
  }
}

export function flushHeldStateImpl(host: BrowserStateHost): void {
  const { store } = host;
  if (store.stateHeld) {
    store.stateHeld = false;
    sendStateImpl(host);
  }
}

export function sendStateImpl(host: BrowserStateHost): void {
  const { store } = host;
  const win = store.host;
  if (!win || win.isDestroyed()) return;
  if (store.pendingState) return;
  store.pendingState = true;
  setImmediate(() => {
    store.pendingState = false;
    const current = store.host;
    if (!current || current.isDestroyed()) return;
    current.webContents.send("embedded:state", stateImpl(host));
  });
}

export function defaultTabIdImpl(store: BrowserStore, requested?: string): string {
  if (requested) return requested;
  const onStage = activeViewImpl(store)?.slotTabs.find((id): id is string => Boolean(id));
  const id = resolveDefaultTabId({
    tabs: store.tabs,
    activeTabId: store.activeTabId,
    ...(onStage ? { onStageTabId: onStage } : {}),
  });
  if (!id) throw new Error("没有打开的标签页");
  return id;
}

export function findIdentityTabImpl(
  host: BrowserStateHost,
  viewId: string,
  identityId: string,
): EmbeddedTab | undefined {
  const tab = host.store.tabs.find(
    (item) =>
      item.viewId === viewId && item.identityId === identityId && item.instanceId === item.id,
  );
  return tab ? describeImpl(host, tab) : undefined;
}

export function findLooseIdentityTabImpl(
  host: BrowserStateHost,
  identityId: string,
): EmbeddedTab | undefined {
  const tab = host.store.tabs.find(
    (item) => !item.viewId && item.identityId === identityId && item.instanceId === item.id,
  );
  return tab ? describeImpl(host, tab) : undefined;
}

export function findIdentityRootImpl(
  host: BrowserStateHost,
  identityId: string,
): EmbeddedTab | undefined {
  const tab = host.store.tabs.find(
    (item) => item.identityId === identityId && item.instanceId === item.id,
  );
  return tab ? describeImpl(host, tab) : undefined;
}

export function aiPageContextImpl(store: BrowserStore, tabId: string): AiPageContext {
  const tab = requireTabImpl(store, tabId);
  return {
    ...(tab.identityId ? { identityId: tab.identityId } : {}),
    ...(store.cleanInstances.has(tab.instanceId) ? { clean: true } : {}),
    origin: aiOriginOf(tab.url),
  };
}

export function actionFactsImpl(
  store: BrowserStore,
  tabId: string,
): {
  origin: string;
  title: string;
  identityId?: string;
  siteId?: string;
  clean?: boolean;
  profileId?: string;
} {
  const tab = requireTabImpl(store, tabId);
  const clean = store.cleanInstances.has(tab.instanceId);
  const profileId =
    profileOfInstanceImpl(store, tab.instanceId) ??
    (clean || tab.identityId ? undefined : EMBEDDED_DEFAULT_PROFILE_ID);
  return {
    origin: aiOriginOf(tab.url),
    title: tab.title,
    ...(tab.identityId ? { identityId: tab.identityId } : {}),
    ...(tab.siteId ? { siteId: tab.siteId } : {}),
    ...(clean ? { clean: true } : {}),
    ...(profileId ? { profileId } : {}),
  };
}

export function syncSessionHoldImpl(store: BrowserStore, tab: TabRecord): void {
  const needed = Boolean(
    tab.device ||
      tab.perf ||
      tab.threads ||
      tab.emulation ||
      (tab.initScripts?.size ?? 0) > 0 ||
      tab.loginCaptureHold === true ||
      // 合成的 beforeunload 记录不挡会话分离：页面活着，拦截也不依赖 CDP。
      (tab.dialog !== undefined && tab.dialog.blocksPage !== false),
  );
  store.options.guests?.holdSession?.(tab.id, needed);
}
