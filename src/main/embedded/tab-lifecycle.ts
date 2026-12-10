// 嵌入式浏览器的标签页创建、载体挂载与换代、激活切换及关闭回收（从 browser.ts 抽离）。
import { randomUUID } from "node:crypto";
import { t } from "@core/i18n/translate";
import {
  type EmbeddedState,
  type EmbeddedTab,
  type EmbeddedView,
  embeddedTabPartition,
  isBlankTab,
  normalizeEmbeddedUrl,
  planTabClick,
} from "@shared/embedded";
import type { RoleColor } from "@shared/types";
import { BrowserWindow } from "electron";
import type { BrowserStore, TabRecord, ViewRecord } from "./browser-types";
import type { CdpExecutor } from "./cdp";
import { GuestCdp } from "./guest-cdp";
import {
  configureSessionImpl,
  ensureClientIdentityImpl,
  installPageActivityImpl,
  partitionOfImpl,
} from "./session-scripts";
import { dropOrphanPinsImpl } from "./stage-layout";
import { GuestPageSurface, type PageSurface } from "./surface";
import { syncTabImpl } from "./tab-wiring";

export interface TabLifecycleHost {
  readonly store: BrowserStore;
  state(): EmbeddedState;
  describe(tab: TabRecord): EmbeddedTab;
  describeView(view: ViewRecord): EmbeddedView;
  findTab(tabId: string): TabRecord | undefined;
  requireTab(tabId: string): TabRecord;
  findView(viewId: string): ViewRecord | undefined;
  instanceTabs(instanceId: string): TabRecord[];
  instanceRoot(instanceId: string): TabRecord | undefined;
  profileOfInstance(instanceId: string): string | undefined;
  setActivePage(tab: TabRecord): void;
  assignView(tab: TabRecord, viewId: string): void;
  detachFromView(tab: TabRecord): void;
  applyZoom(tab: TabRecord, percent: number): void;
  wireTab(tab: TabRecord): void;
  applyLayout(): void;
  emitState(): void;
  markCdpActivity(tabId: string): Promise<void>;
  dropDevTools(tab: TabRecord): void;
  stopPerfSampling(tab: TabRecord): void;
  stopThreadSampling(tab: TabRecord): void;
  clearDialog(tab: TabRecord): void;
  stopTouchCursorPoller(): void;
}

export async function createTabImpl(
  host: TabLifecycleHost,
  input: {
    url?: string;
    identityId?: string;
    siteId?: string;
    label?: string;
    color?: RoleColor;
    viewId?: string;
    origin?: "view" | "manual" | "ai";
    muted?: boolean;
    clean?: boolean;
    profileId?: string;
    ephemeral?: boolean;
    instanceId?: string;
    openerId?: string;
  },
): Promise<EmbeddedTab> {
  const { store } = host;
  const id = randomUUID();
  const parent = input.instanceId ? host.instanceRoot(input.instanceId) : undefined;
  const instanceId = parent ? parent.instanceId : id;
  const identityId = input.identityId ?? parent?.identityId;
  const siteId = input.siteId ?? parent?.siteId;
  const clean = input.clean ?? (parent ? store.cleanInstances.has(parent.instanceId) : false);
  const profileId = input.profileId ?? host.profileOfInstance(instanceId);
  const ephemeral = input.ephemeral ?? store.ephemeralInstances.has(instanceId);
  const partition = embeddedTabPartition({
    ...(identityId ? { identityId } : {}),
    clean,
    instanceId,
    ...(profileId ? { profileId } : {}),
    ephemeral,
  });
  if (clean || ephemeral) store.cleanInstances.add(instanceId);
  if (profileId) store.instanceProfiles.set(instanceId, profileId);
  if (ephemeral) store.ephemeralInstances.add(instanceId);
  configureSessionImpl(store, partition);
  const target = normalizeEmbeddedUrl(input.url ?? "about:blank");
  if (!target) throw new Error("只支持 http(s) 地址");
  const tab: TabRecord = {
    id,
    ...(identityId ? { identityId } : {}),
    ...(siteId ? { siteId } : {}),
    ...(input.viewId && host.findView(input.viewId) ? { viewId: input.viewId } : {}),
    label: input.label?.trim() || t("page.untitled"),
    ...(input.color ? { color: input.color } : {}),
    ...((input.muted ?? parent?.muted) ? { muted: true } : {}),
    ...(parent?.userUnmuted ? { userUnmuted: true } : {}),
    origin: input.origin ?? parent?.origin ?? "manual",
    instanceId,
    ...(input.openerId ? { openerId: input.openerId } : {}),
    // Placeholder until the node attaches; nothing may touch it before
    // `openCarrierImpl` returns, because a guest page has no `webContents` until
    // the renderer creates one.
    view: null as unknown as PageSurface,
    cdp: null as unknown as CdpExecutor,
    url: target,
    title: "",
    loading: true,
    crashed: false,
  };
  if (tab.origin === "ai") tab.aiOpenSeq = ++store.aiTabSeq;
  store.tabs.push(tab);
  const previousActiveTabId = store.activeTabId;
  const previousInstanceActive = store.instanceActive.get(instanceId);
  if (input.origin !== "ai") {
    store.activeTabId = id;
  }
  host.setActivePage(tab);
  host.emitState();
  let carrier: { view: PageSurface; cdp: CdpExecutor };
  try {
    carrier = await openCarrierImpl(host, { tabId: id, partition, url: target });
  } catch (error) {
    const index = store.tabs.findIndex((item) => item.id === id);
    if (index >= 0) store.tabs.splice(index, 1);
    store.instanceActive.delete(instanceId);
    if (previousInstanceActive) store.instanceActive.set(instanceId, previousInstanceActive);
    store.activeTabId = previousActiveTabId;
    host.emitState();
    throw error;
  }
  tab.view = carrier.view;
  tab.cdp = carrier.cdp;
  tab.view.webContents.setAudioMuted(Boolean(tab.muted));
  host.wireTab(tab);
  host.applyZoom(tab, parent ? (parent.zoomOverride ?? store.defaultZoom) : store.defaultZoom);

  if (parent) {
    if (parent.viewId) {
      tab.viewId = parent.viewId;
      const owner = host.findView(parent.viewId);
      if (owner) owner.focusedTabId = parent.id;
    }
  } else if (input.viewId && host.findView(input.viewId)) {
    host.assignView(tab, input.viewId);
    const owner = host.findView(input.viewId);
    if (owner?.slotTabs.includes(tab.id)) owner.focusedTabId = tab.id;
    store.activeViewId = input.viewId;
  } else if (input.origin === "ai") {
    // AI-opened pages stay off stage until explicitly pinned or activated.
  } else {
    delete store.activeViewId;
  }
  host.applyLayout();
  host.emitState();

  await ensureClientIdentityImpl(tab);
  await tab.view.webContents.loadURL(target).catch(() => {
    // A failed load still leaves a usable tab; the error page is visible.
  });
  await installPageActivityImpl(tab);
  syncTabImpl(tab);
  host.applyLayout();
  host.emitState();
  return host.describe(tab);
}

async function openCarrierImpl(
  host: TabLifecycleHost,
  input: {
    tabId: string;
    partition: string;
    url: string;
  },
): Promise<{ view: PageSurface; cdp: CdpExecutor }> {
  const { store } = host;
  const mounted = await store.options.guests.mount({
    tabId: input.tabId,
    partition: input.partition,
    url: input.url,
  });
  return {
    view: new GuestPageSurface(mounted.contents, () => ({
      x: store.stage?.x ?? 0,
      y: store.stage?.y ?? 0,
    })),
    cdp: guestExecutorImpl(host, input.tabId),
  };
}

function guestExecutorImpl(host: TabLifecycleHost, tabId: string): CdpExecutor {
  const guests = host.store.options.guests;
  if (!guests) throw new Error("没有可用的页面载体");
  return new GuestCdp(
    guests.targetFor(tabId),
    tabId,
    (id, visible) => guests.present(id, visible),
    () => host.markCdpActivity(tabId),
  );
}

export function activateImpl(host: TabLifecycleHost, tabId: string): EmbeddedState {
  const { store } = host;
  const tab = host.requireTab(tabId);
  const poppedContents = store.options.popouts?.has(tabId)
    ? store.options.popouts.hostWebContents(tabId)
    : undefined;
  const popWindow =
    poppedContents && !poppedContents.isDestroyed()
      ? BrowserWindow.fromWebContents(poppedContents)
      : undefined;
  if (popWindow && !popWindow.isDestroyed()) {
    if (popWindow.isMinimized()) popWindow.restore();
    popWindow.show();
    popWindow.moveTop();
    popWindow.focus();
    host.setActivePage(tab);
    host.emitState();
    return host.state();
  }
  host.setActivePage(tab);
  const root = host.instanceRoot(tab.instanceId) ?? tab;
  const plan = planTabClick(
    {
      tabs: store.tabs.map((item) => host.describe(item)),
      views: store.views.map((view) => host.describeView(view)),
      ...(store.activeTabId ? { activeTabId: store.activeTabId } : {}),
      ...(store.activeViewId ? { activeViewId: store.activeViewId } : {}),
    },
    root.id,
  );
  store.activeTabId = tab.id;
  if (plan.activeViewId) store.activeViewId = plan.activeViewId;
  else delete store.activeViewId;
  for (const next of plan.views) {
    const current = host.findView(next.id);
    if (!current) continue;
    current.slotTabs = [...next.slotTabs];
    if (next.focusedTabId) current.focusedTabId = next.focusedTabId;
    else delete current.focusedTabId;
  }
  host.applyLayout();
  focusActiveViewImpl(host);
  host.emitState();
  return host.state();
}

function focusActiveViewImpl(host: TabLifecycleHost): void {
  const { store } = host;
  if (!store.activeTabId) return;
  const tab = host.findTab(store.activeTabId);
  const contents = tab?.view?.webContents;
  if (!contents || contents.isDestroyed()) return;
  contents.focus();
}

export function closeActiveTabImpl(host: TabLifecycleHost): boolean {
  if (!host.store.activeTabId) return false;
  void closeTabKeepingInstanceImpl(host, host.store.activeTabId).catch(() => undefined);
  return true;
}

/**
 * Closes a page from the tab strip without tearing down its identity when it is
 * the last page in that instance: replaces a loaded page with a fresh blank tab
 * in the same slot/order, and keeps an already-blank sole tab in place.
 */
export async function closeTabKeepingInstanceImpl(
  host: TabLifecycleHost,
  tabId: string,
): Promise<EmbeddedState> {
  const { store } = host;
  const tab = host.findTab(tabId);
  if (!tab) return host.state();
  const siblings = host.instanceTabs(tab.instanceId).filter((item) => item.id !== tabId);
  if (siblings.length > 0) return closeTabImpl(host, tabId);
  if (isBlankTab(tab)) return host.state();
  const originalIndex = store.tabs.indexOf(tab);
  const wasActiveWindow = store.activeTabId === tabId;
  const previousActiveTabId = store.activeTabId;
  const replacement = await createTabImpl(host, {
    instanceId: tab.instanceId,
    label: tab.label,
    ...(tab.color ? { color: tab.color } : {}),
    ...(tab.viewId ? { viewId: tab.viewId } : {}),
    origin: tab.origin,
  });
  const createdIndex = store.tabs.findIndex((item) => item.id === replacement.id);
  if (createdIndex >= 0 && originalIndex >= 0 && createdIndex !== originalIndex) {
    const [moved] = store.tabs.splice(createdIndex, 1);
    if (moved) store.tabs.splice(originalIndex, 0, moved);
  }
  const nextState = closeTabImpl(host, tabId);
  if (wasActiveWindow) {
    return activateImpl(host, replacement.id);
  }
  if (previousActiveTabId && host.findTab(previousActiveTabId)) {
    store.activeTabId = previousActiveTabId;
    host.applyLayout();
    host.emitState();
    return host.state();
  }
  return nextState;
}

export function closeTabImpl(host: TabLifecycleHost, tabId: string): EmbeddedState {
  const { store } = host;
  const tab = host.findTab(tabId);
  if (!tab) return host.state();
  // 页面关闭时它的弹窗没有存在的意义。dock 先撤销登记再销毁，弹窗的
  // closed 钩子看到登记已撤就不会走「回主舞台」的换代。
  void store.options.popouts?.dock(tabId).catch(() => undefined);
  const view = tab.viewId ? host.findView(tab.viewId) : undefined;
  if (view?.slotPages) {
    const released: number[] = [];
    view.slotPages = view.slotPages.map((id, index) => {
      if (id !== tabId) return id;
      const rootId = view.slotTabs[index];
      if (rootId && view.slotTabs.some((other, at) => at !== index && other === rootId)) {
        released.push(index);
      }
      return null;
    });
    if (!view.slotPages.some(Boolean)) delete view.slotPages;
    for (const index of released) view.slotTabs[index] = null;
    dropOrphanPinsImpl(host, view);
  }
  const instanceId = tab.instanceId;
  const wasActive = store.instanceActive.get(instanceId) === tabId;
  const siblings = host.instanceTabs(instanceId).filter((item) => item.id !== tabId);
  discardTabImpl(host, tab);
  if (view && siblings.length === 0) {
    view.slotTabs = view.slotTabs.map((id) => (id === instanceId || id === tabId ? null : id));
    if (view.focusedTabId === instanceId || view.focusedTabId === tabId) {
      delete view.focusedTabId;
    }
  } else if (view && siblings.length > 0) {
    const successor = siblings[0];
    if (successor) {
      view.slotTabs = view.slotTabs.map((id) =>
        id === tabId || id === instanceId ? successor.id : id,
      );
      if (view.focusedTabId === tabId || view.focusedTabId === instanceId) {
        view.focusedTabId = successor.id;
      }
    }
  }
  const survivor = siblings[siblings.length - 1];
  if (survivor) {
    if (wasActive || !store.instanceActive.has(instanceId)) host.setActivePage(survivor);
  } else {
    store.instanceActive.delete(instanceId);
  }
  if (store.activeTabId === tabId) {
    const inView = view ? store.tabs.filter((item) => item.viewId === view.id) : [];
    store.activeTabId =
      survivor?.id ?? inView[inView.length - 1]?.id ?? store.tabs[store.tabs.length - 1]?.id;
    if (survivor && view) view.focusedTabId = host.instanceRoot(instanceId)?.id;
  }
  host.applyLayout();
  host.emitState();
  return host.state();
}

export async function openInInstanceImpl(
  host: TabLifecycleHost,
  instanceId: string,
): Promise<EmbeddedState> {
  const root = host.instanceRoot(instanceId);
  if (!root) throw new Error(`浏览器不存在：${instanceId}`);
  const tab = await createTabImpl(host, { instanceId: root.id });
  activateImpl(host, tab.id);
  return host.state();
}

export async function duplicateTabImpl(
  host: TabLifecycleHost,
  tabId: string,
): Promise<EmbeddedState> {
  const tab = host.requireTab(tabId);
  const copy = await createTabImpl(host, {
    instanceId: tab.instanceId,
    openerId: tab.id,
    label: tab.label,
    ...(isBlankTab(tab) ? {} : { url: tab.url }),
  });
  activateImpl(host, copy.id);
  return host.state();
}

export function closeOtherTabsImpl(host: TabLifecycleHost, tabId: string): EmbeddedState {
  const tab = host.requireTab(tabId);
  for (const sibling of host.instanceTabs(tab.instanceId)) {
    if (sibling.id !== tab.id) closeTabImpl(host, sibling.id);
  }
  return host.state();
}

/** 单个页面的公开描述（拆出编排需要 instanceId 判断「同实例一个弹窗」）。 */
export function describeTabImpl(host: TabLifecycleHost, tabId: string): EmbeddedTab {
  return host.describe(host.requireTab(tabId));
}

/** 把一个页面在窗口之间搬迁：拆出到弹窗（`"popout"`）或收回主舞台（`"stage"`）。 */
export async function remountCarrierImpl(
  host: TabLifecycleHost,
  tabId: string,
  target: "popout" | "stage",
): Promise<EmbeddedTab> {
  const { store } = host;
  const tab = host.findTab(tabId);
  if (!tab) throw new Error(`标签页不存在：${tabId}`);
  const partition = partitionOfImpl(store, tab);
  const url = tab.url;
  const muted = tab.muted;
  const zoom = tab.zoomOverride ?? store.defaultZoom;

  // 1. 释放旧载体。
  await store.options.guests.release(tabId).catch(() => undefined);
  store.options.guests.unmount(tabId);
  store.options.guests.forgetLaidOut?.(tabId);

  // 2. 在目标窗口重建节点。
  const mounted = await store.options.guests.mount({ tabId, partition, url });
  tab.view =
    target === "popout"
      ? new GuestPageSurface(mounted.contents, () => ({ x: 0, y: 0 }))
      : new GuestPageSurface(mounted.contents, () => ({
          x: store.stage?.x ?? 0,
          y: store.stage?.y ?? 0,
        }));
  tab.cdp = guestExecutorImpl(host, tabId);
  tab.view.webContents.setAudioMuted(Boolean(muted));
  host.wireTab(tab);
  host.applyZoom(tab, zoom);

  if (target === "popout") {
    const size = store.options.popouts?.contentSize(tab.id);
    if (size) tab.view.setBounds({ x: 0, y: 0, width: size.width, height: size.height });
    host.detachFromView(tab);
    if (store.activeTabId === tab.id) retargetActiveTabFromImpl(host, tab.id);
  }

  host.applyLayout();
  host.emitState();
  if (target === "stage") activateImpl(host, tab.id);
  return host.describe(tab);
}

function retargetActiveTabFromImpl(host: TabLifecycleHost, tabId: string): void {
  const { store } = host;
  const current = host.findTab(tabId);
  const sibling = current
    ? host.instanceTabs(current.instanceId).find((item) => item.id !== tabId)
    : undefined;
  const fallback = store.tabs.find(
    (item) => item.id !== tabId && !store.options.popouts?.has(item.id),
  );
  const next = sibling ?? fallback;
  if (next) {
    store.activeTabId = next.id;
    host.setActivePage(next);
  } else {
    delete store.activeTabId;
  }
}

/** 弹窗尺寸变化后重新记录 bounds（截图路径与在屏判断读它）。 */
export function syncPopoutBoundsImpl(host: TabLifecycleHost, tabId: string): void {
  const { store } = host;
  if (!store.options.popouts?.has(tabId)) return;
  const tab = host.findTab(tabId);
  const size = store.options.popouts.contentSize(tabId);
  if (!tab || !size) return;
  tab.view?.setBounds({ x: 0, y: 0, width: size.width, height: size.height });
}

export function discardTabImpl(host: TabLifecycleHost, tab: TabRecord): void {
  const { store } = host;
  const index = store.tabs.indexOf(tab);
  if (index >= 0) store.tabs.splice(index, 1);
  host.dropDevTools(tab);
  host.stopPerfSampling(tab);
  host.stopThreadSampling(tab);
  store.aiActiveUntil.delete(tab.id);
  store.frozenTabs.delete(tab.id);
  store.stagedTabs.delete(tab.id);
  host.clearDialog(tab);
  if (!store.tabs.some((item) => item.instanceId === tab.instanceId)) {
    store.cleanInstances.delete(tab.instanceId);
    store.instanceProfiles.delete(tab.instanceId);
    store.ephemeralInstances.delete(tab.instanceId);
    store.instanceActive.delete(tab.instanceId);
  }
  tab.cdp?.detach();
  const guests = store.options.guests;
  void guests
    .release(tab.id)
    .catch(() => undefined)
    .then(() => guests.unmount(tab.id));
}

export function closeAllTabsImpl(host: TabLifecycleHost): void {
  const { store } = host;
  host.stopTouchCursorPoller();
  for (const tab of [...store.tabs]) discardTabImpl(host, tab);
  store.tabs = [];
  store.views = [];
  store.cleanInstances.clear();
  store.instanceProfiles.clear();
  store.ephemeralInstances.clear();
  store.activeTabId = undefined;
  store.activeViewId = undefined;
}

/** Closes the surface entirely; used on app shutdown. */
export function disposeImpl(host: TabLifecycleHost): void {
  const { store } = host;
  host.stopTouchCursorPoller();
  closeAllTabsImpl(host);
  store.host = null;
  store.stage = null;
  store.lastStage = null;
}
