// 嵌入式浏览器各子模块的宿主适配器装配中心（从 browser.ts 抽离）。
import { isBlankTab } from "@shared/embedded";
import {
  activePageOfImpl,
  activeViewImpl,
  applyZoomImpl,
  type BrowserStateHost,
  describeImpl,
  describeViewImpl,
  emitStateImpl,
  findIdentityRootImpl,
  findTabImpl,
  findViewImpl,
  flushHeldStateImpl,
  instanceRootImpl,
  instanceTabsImpl,
  pageForSlotImpl,
  profileOfInstanceImpl,
  requireTabImpl,
  requireViewImpl,
  safeNavImpl,
  selectPageImpl,
  sendStateImpl,
  setActivePageImpl,
  stateImpl,
  syncSessionHoldImpl,
  viewportOfImpl,
  viewRootsImpl,
  viewTabsImpl,
} from "./browser-state";
import {
  type BrowserStore,
  FlatCaptureError,
  type TabRecord,
  type ViewRecord,
} from "./browser-types";
import {
  closeDevToolsImpl,
  type DevToolsHost,
  dropDevToolsImpl,
  openDevToolsImpl,
  placeDevToolsImpl,
} from "./devtools";
import type { FlowRunnerHost } from "./flow-runner";
import { isOnScreenImpl, type PageCaptureHost } from "./page-capture";
import {
  clearDialogImpl,
  type PageDialogsHost,
  recordUnloadBlockImpl,
  throwIfDialogOpenImpl,
  trackDialogsImpl,
  withDialogHintImpl,
} from "./page-dialogs";
import {
  applyDeviceImpl,
  type PageEmulationHost,
  stopTouchCursorPollerImpl,
  syncTouchCursorPollerImpl,
  zoomByImpl,
} from "./page-emulation";
import { type PageInspectHost, resolveActionTargetImpl } from "./page-inspect";
import type { PagePointerHost } from "./page-pointer";
import type { PageTypingWaitHost } from "./page-typing-wait";
import {
  type PerfMonitorHost,
  startPerfSamplingImpl,
  stopPerfSamplingImpl,
  stopThreadSamplingImpl,
} from "./perf-monitor";
import {
  installLoginCaptureImpl,
  partitionOfImpl,
  type SessionScriptsHost,
} from "./session-scripts";
import {
  applyLayoutImpl,
  hostContentSizeImpl,
  normalizeSlotsImpl,
  type StageLayoutHost,
} from "./stage-layout";
import {
  closeAllTabsImpl,
  closeTabImpl,
  createTabImpl,
  type TabLifecycleHost,
} from "./tab-lifecycle";
import {
  hardReloadImpl,
  reloadImpl,
  type TabNavigationHost,
  whenReadyImpl,
} from "./tab-navigation";
import {
  markCdpActivityImpl,
  sleepFactsImpl,
  sweepFrozenCandidatesImpl,
  type TabSleepMuteHost,
  wakeStagedTabsImpl,
  wakeTabImpl,
} from "./tab-sleep-mute";
import { syncTabImpl, type TabWiringHost, wireTabImpl } from "./tab-wiring";
import type { ViewManagerHost } from "./view-manager";
import { assignViewImpl, detachFromViewImpl, type ViewOrderHost } from "./view-order";

export interface BrowserAdapters {
  stateHost(): BrowserStateHost;
  stageHost(): StageLayoutHost;
  viewOrderHost(): ViewOrderHost;
  viewHost(): ViewManagerHost;
  sessionHost(): SessionScriptsHost;
  wiringHost(): TabWiringHost;
  navHost(): TabNavigationHost;
  lifecycleHost(): TabLifecycleHost;
  sleepHost(): TabSleepMuteHost;
  inspectHost(): PageInspectHost<TabRecord>;
  pointerHost(): PagePointerHost<TabRecord>;
  dialogsHost(): PageDialogsHost<TabRecord>;
  typingWaitHost(): PageTypingWaitHost<TabRecord>;
  captureHost(): PageCaptureHost<TabRecord>;
  emulationHost(): PageEmulationHost<TabRecord>;
  perfHost(): PerfMonitorHost<TabRecord>;
  devtoolsHost(): DevToolsHost<TabRecord, ViewRecord>;
  flowHost(
    surface: Omit<FlowRunnerHost, "flowCdpExtended" | "syncTab" | "emitState">,
  ): FlowRunnerHost;
}

export function createBrowserAdapters(
  store: BrowserStore,
  devtoolsOpen: (tab: TabRecord) => boolean,
): BrowserAdapters {
  const findTab = (id: string) => findTabImpl(store, id);
  const requireTab = (id: string) => requireTabImpl(store, id);
  const findView = (id: string) => findViewImpl(store, id);
  const requireView = (id: string) => requireViewImpl(store, id);
  const activeView = () => activeViewImpl(store);
  const viewTabs = (id: string) => viewTabsImpl(store, id);
  const instanceTabs = (id: string) => instanceTabsImpl(store, id);
  const instanceRoot = (id: string) => instanceRootImpl(store, id);
  const profileOfInstance = (id: string) => profileOfInstanceImpl(store, id);
  const activePageOf = (id: string) => activePageOfImpl(store, id);
  const pageForSlot = (view: ViewRecord, index: number) => pageForSlotImpl(store, view, index);
  const viewRoots = (id: string) => viewRootsImpl(store, id);
  const setActivePage = (tab: TabRecord) => setActivePageImpl(store, tab);
  const viewportOf = (tab: TabRecord) => viewportOfImpl(store, tab);
  const applyZoom = (tab: TabRecord, percent: number) => applyZoomImpl(store, tab, percent);
  const syncSessionHold = (tab: TabRecord) => syncSessionHoldImpl(store, tab);
  const partitionOf = (tab: TabRecord) => partitionOfImpl(store, tab);

  const stateHost = (): BrowserStateHost => ({
    store,
    partitionOf,
    devtoolsOpen,
    sleepFacts: (tab, now) => sleepFactsImpl(sleepHost(), tab, now),
    startPerfSampling: (tab, owner) => startPerfSamplingImpl(perfHost(), tab, owner),
    applyLayout: () => applyLayoutImpl(stageHost()),
    syncTouchCursorPoller: () => syncTouchCursorPollerImpl(emulationHost()),
    stopTouchCursorPoller: () => stopTouchCursorPollerImpl(emulationHost()),
    closeAllTabs: () => closeAllTabsImpl(lifecycleHost()),
    sweepFrozenCandidates: () => sweepFrozenCandidatesImpl(sleepHost()),
    wakeStagedTabs: () => wakeStagedTabsImpl(sleepHost()),
  });

  const emitState = () => emitStateImpl(stateHost());
  const sendState = () => sendStateImpl(stateHost());
  const state = () => stateImpl(stateHost());
  const describe = (tab: TabRecord) => describeImpl(stateHost(), tab);
  const applyLayout = () => applyLayoutImpl(stageHost());

  const stageHost = (): StageLayoutHost => ({
    store,
    activeView,
    findTab,
    activePageOf,
    pageForSlot,
    viewRoots,
    viewportOf,
    applyZoom,
    wakeTab: (id) => wakeTabImpl(sleepHost(), id),
    placeDevTools: (tab, forOpening) => placeDevToolsImpl(devtoolsHost(), tab, forOpening),
    syncTouchCursorPoller: () => syncTouchCursorPollerImpl(emulationHost()),
    stopTouchCursorPoller: () => stopTouchCursorPollerImpl(emulationHost()),
    sendState,
  });

  const viewOrderHost = (): ViewOrderHost => ({
    store,
    state,
    requireTab,
    findView,
    requireView,
    instanceTabs,
    instanceRoot,
    viewRoots,
    applyLayout,
    emitState,
  });

  const viewHost = (): ViewManagerHost => ({
    store,
    state,
    findTab,
    requireTab,
    findView,
    requireView,
    viewTabs,
    instanceTabs,
    instanceRoot,
    activePageOf,
    pageForSlot,
    viewRoots,
    setActivePage,
    assignView: (tab, viewId) => assignViewImpl(viewOrderHost(), tab, viewId),
    detachFromView: (tab) => detachFromViewImpl(viewOrderHost(), tab),
    normalizeSlots: (view) => normalizeSlotsImpl(stageHost(), view),
    applyLayout,
    emitState,
    flushHeldState: () => flushHeldStateImpl(stateHost()),
    createTab: (input) => createTabImpl(lifecycleHost(), input),
    closeTab: (id) => closeTabImpl(lifecycleHost(), id),
  });

  const sessionHost = (): SessionScriptsHost => ({
    store,
    findTab,
    requireTab,
    syncSessionHold,
  });

  const wiringHost = (): TabWiringHost => ({
    store,
    emitState,
    safeNav: safeNavImpl,
    selectPage: (tab) => selectPageImpl(stateHost(), tab),
    installLoginCapture: (tab) => installLoginCaptureImpl(sessionHost(), tab),
    applyDevice: (tab, device, options) => applyDeviceImpl(emulationHost(), tab, device, options),
    trackDialogs: (tab) => trackDialogsImpl(dialogsHost(), tab),
    recordUnloadBlock: (tab, event) => recordUnloadBlockImpl(dialogsHost(), tab, event),
    createTab: (input) => createTabImpl(lifecycleHost(), input),
    closeTab: (id) => closeTabImpl(lifecycleHost(), id),
    reload: (id) => reloadImpl(navHost(), id),
    hardReload: (id) => hardReloadImpl(navHost(), id),
    devtoolsOpen,
    openDevTools: (id) => openDevToolsImpl(devtoolsHost(), id),
    closeDevTools: (id) => closeDevToolsImpl(devtoolsHost(), id),
    zoomBy: (id, dir) => zoomByImpl(emulationHost(), id, dir),
  });

  const navHost = (): TabNavigationHost => ({
    store,
    requireTab,
    describe,
    safeNav: safeNavImpl,
    throwIfDialogOpen: (tab, cause) => throwIfDialogOpenImpl(tab, cause),
    wakeTab: (id) => wakeTabImpl(sleepHost(), id),
    applyLayout,
    emitState,
    zoomBy: (id, dir) => zoomByImpl(emulationHost(), id, dir),
  });

  const lifecycleHost = (): TabLifecycleHost => ({
    store,
    state,
    describe,
    describeView: describeViewImpl,
    findTab,
    requireTab,
    findView,
    instanceTabs,
    instanceRoot,
    profileOfInstance,
    setActivePage,
    assignView: (tab, viewId) => assignViewImpl(viewOrderHost(), tab, viewId),
    detachFromView: (tab) => detachFromViewImpl(viewOrderHost(), tab),
    applyZoom,
    wireTab: (tab) => wireTabImpl(wiringHost(), tab),
    applyLayout,
    emitState,
    markCdpActivity: (id) => markCdpActivityImpl(sleepHost(), id),
    dropDevTools: (tab) => dropDevToolsImpl(devtoolsHost(), tab),
    stopPerfSampling: (tab) => stopPerfSamplingImpl(perfHost(), tab),
    stopThreadSampling: (tab) => stopThreadSamplingImpl(perfHost(), tab),
    clearDialog: (tab) => clearDialogImpl(dialogsHost(), tab),
    stopTouchCursorPoller: () => stopTouchCursorPollerImpl(emulationHost()),
  });

  const sleepHost = (): TabSleepMuteHost => ({
    store,
    findTab,
    requireTab,
    describe,
    devtoolsOpen,
    isOnScreen: (tab) => isOnScreenImpl(captureHost(), tab),
    sendState,
  });

  const inspectHost = (): PageInspectHost<TabRecord> => ({
    requireTab,
    withDialogHint: withDialogHintImpl,
  });

  const pointerHost = (): PagePointerHost<TabRecord> => ({
    requireTab,
    resolveActionTarget: resolveActionTargetImpl,
    withDialogHint: withDialogHintImpl,
  });

  const dialogsHost = (): PageDialogsHost<TabRecord> => ({
    dialogAutoDismissMs: store.options.dialogAutoDismissMs,
    findTab,
    requireTab,
    whenReady: (tab, targetUrl) => whenReadyImpl(tab, targetUrl),
    syncSessionHold,
    emitState,
  });

  const typingWaitHost = (): PageTypingWaitHost<TabRecord> => ({
    hasGuests: Boolean(store.options.guests),
    requireTab,
    resolveActionTarget: resolveActionTargetImpl,
    withDialogHint: withDialogHintImpl,
  });

  const captureHost = (): PageCaptureHost<TabRecord> => ({
    host: store.host,
    shotDir: store.options.shotDir,
    headless: store.options.headless,
    defaultZoom: store.defaultZoom,
    popouts: store.options.popouts,
    guests: store.options.guests,
    resolveLogin: store.options.resolveLogin,
    createFlatCaptureError: () => new FlatCaptureError(),
    findTab,
    requireTab,
    findIdentityRoot: (id) => findIdentityRootImpl(stateHost(), id),
    hostContentSize: () => hostContentSizeImpl(store),
    applyZoom,
    syncSessionHold,
    withDialogHint: withDialogHintImpl,
  });

  const emulationHost = (): PageEmulationHost<TabRecord> => ({
    host: store.host,
    tabs: store.tabs,
    stage: store.stage,
    stagedTabs: store.stagedTabs,
    defaultZoom: store.defaultZoom,
    getTouchCursorTimer: () => store.touchCursorTimer,
    setTouchCursorTimer: (timer) => {
      store.touchCursorTimer = timer;
    },
    requireTab,
    viewportOf,
    applyZoom,
    applyLayout,
    emitState,
    syncSessionHold,
  });

  const perfHost = (): PerfMonitorHost<TabRecord> => ({
    tabs: store.tabs,
    perfConfig: store.perfConfig,
    perfAiIdleMs: store.perfAiIdleMs,
    findTab,
    requireTab,
    emitState,
    syncSessionHold,
    placeDevTools: (tab) => placeDevToolsImpl(devtoolsHost(), tab),
  });

  const devtoolsHost = (): DevToolsHost<TabRecord, ViewRecord> => ({
    host: store.host,
    tabs: store.tabs,
    stage: store.stage,
    activeTabId: store.activeTabId,
    getDevtoolsParked: () => store.devtoolsParked,
    setDevtoolsParkedFlag: (parked) => {
      store.devtoolsParked = parked;
    },
    getDevtoolsLanguagePrimed: () => store.devtoolsLanguagePrimed,
    setDevtoolsLanguagePrimed: (primed) => {
      store.devtoolsLanguagePrimed = primed;
    },
    getDevtoolsResize: () => store.devtoolsResize,
    setDevtoolsResize: (session) => {
      store.devtoolsResize = session;
    },
    findTab,
    requireTab,
    activeView,
    activePageOf,
    pageForSlot,
    viewportOf,
    devtoolsOpen,
    isBlankTab: (tab) => isBlankTab(tab),
    wakeTab: (id) => wakeTabImpl(sleepHost(), id),
    stopPerfSampling: (tab) => stopPerfSamplingImpl(perfHost(), tab),
    stopThreadSampling: (tab) => stopThreadSamplingImpl(perfHost(), tab),
    applyLayout,
    emitState,
  });

  const flowHost = (
    surface: Omit<FlowRunnerHost, "flowCdpExtended" | "syncTab" | "emitState">,
  ): FlowRunnerHost => ({
    ...surface,
    flowCdpExtended: () => store.options.flowCdpExtended?.() === true,
    syncTab: (t) => syncTabImpl(t as TabRecord),
    emitState,
  });

  return {
    stateHost,
    stageHost,
    viewOrderHost,
    viewHost,
    sessionHost,
    wiringHost,
    navHost,
    lifecycleHost,
    sleepHost,
    inspectHost,
    pointerHost,
    dialogsHost,
    typingWaitHost,
    captureHost,
    emulationHost,
    perfHost,
    devtoolsHost,
    flowHost,
  };
}
