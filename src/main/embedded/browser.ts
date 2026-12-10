import type {
  DomSnapshot,
  TargetInput,
  VisibilityProbe,
  WaitCondition,
  WaitResult,
} from "@core/cdp/inspect";
import type { AuthTokenSource } from "@core/cdp/login";
import type { PageActivity, PageNetworkEntry } from "@core/cdp/page-log";
import type { PerfSample } from "@core/cdp/performance";
import type { AiPageContext } from "@shared/ai-policy";
import {
  EMBEDDED_SLOT_HEADER,
  type EmbeddedDevice,
  type EmbeddedEmulation,
  type EmbeddedGeolocation,
  type EmbeddedState,
  type EmbeddedTab,
  type EmbeddedViewport,
  type StageRect,
  type TabSleepPolicy,
  type ThreadSnapshot,
} from "@shared/embedded";
import type { FlowRunResult, FlowStep } from "@shared/flows";
import type { LayoutId, RoleColor, SlotRect } from "@shared/types";
import type { BrowserWindow } from "electron";
import { type BrowserAdapters, createBrowserAdapters } from "./browser-adapters";
import * as stateMod from "./browser-state";
import {
  type BrowserStore,
  createBrowserStore,
  type EmbeddedBrowserOptions,
  type TabRecord,
} from "./browser-types";
import type { CdpExecutor } from "./cdp";
import * as devtoolsMod from "./devtools";
import { runEmbeddedFlow } from "./flow-runner";
import * as captureMod from "./page-capture";
import * as dialogsMod from "./page-dialogs";
import * as emulationMod from "./page-emulation";
import * as inspectMod from "./page-inspect";
import * as pointerMod from "./page-pointer";
import * as typingWaitMod from "./page-typing-wait";
import * as perfMod from "./perf-monitor";
import * as sessionMod from "./session-scripts";
import * as layoutMod from "./stage-layout";
import * as lifecycleMod from "./tab-lifecycle";
import * as navMod from "./tab-navigation";
import * as sleepMod from "./tab-sleep-mute";
import * as viewMod from "./view-manager";
import * as orderMod from "./view-order";

export type {
  EmbeddedBrowserOptions,
  EmbeddedLoginPayload,
  GuestHost,
  PopoutDirector,
  ResolveLoginResult,
} from "./browser-types";
export { navigationArrived } from "./tab-navigation";
export { reorderInstanceBlock } from "./view-order";

/**
 * The in-app browser surface.
 *
 * Pages are `<webview>` guests owned by the window's renderer, so a whole cast
 * of accounts fits on one screen without opening a system window each. This
 * class acts as a thin facade delegating layout, views, lifecycle, navigation,
 * session scripts, sleep/mute, DevTools, and CDP actions to focused submodules.
 */
export class EmbeddedBrowser {
  static readonly slotHeaderHeight = EMBEDDED_SLOT_HEADER;

  private readonly store: BrowserStore;
  private readonly adapters: BrowserAdapters;

  constructor(options: EmbeddedBrowserOptions) {
    this.store = createBrowserStore(options);
    this.adapters = createBrowserAdapters(this.store, (tab) => this.devtoolsOpen(tab));
    if (options.aiIdleFreeze) {
      this.store.freezeSweep = setInterval(
        () => sleepMod.sweepFrozenCandidatesImpl(this.adapters.sleepHost()),
        this.store.sleepSweepMs,
      );
      this.store.freezeSweep.unref?.();
    }
  }

  /**
   * Whether this page has a panel open.
   *
   * Answered from our own record, not from `isDevToolsOpened()`, and reported
   * as open only while the panel is actually docked in a visible stage cell.
   */
  private devtoolsOpen(tab: TabRecord): boolean {
    return Boolean(tab.devtools) && this.cellOf(tab) !== undefined;
  }

  private cellOf(tab: TabRecord): StageRect | undefined {
    return devtoolsMod.cellOfImpl(this.adapters.devtoolsHost(), tab);
  }

  // ---------- configuration & host lifecycle ----------

  setDefaultZoom(percent: number): void {
    stateMod.setDefaultZoomImpl(this.adapters.stateHost(), percent);
  }

  setDefaultViewport(size: EmbeddedViewport | undefined): void {
    stateMod.setDefaultViewportImpl(this.adapters.stateHost(), size);
  }

  setPerfConfig(config: { intervalMs?: number; windowMs?: number }): void {
    stateMod.setPerfConfigImpl(this.adapters.stateHost(), config);
  }

  attach(win: BrowserWindow): void {
    stateMod.attachHostImpl(this.adapters.stateHost(), win);
  }

  isOpen(): boolean {
    return stateMod.isOpenImpl(this.store);
  }

  state(): EmbeddedState {
    return stateMod.stateImpl(this.adapters.stateHost());
  }

  focusPage(): void {
    stateMod.focusPageImpl(this.store);
  }

  setStage(stage: StageRect | null): void {
    layoutMod.setStageImpl(this.adapters.stageHost(), stage);
  }

  withoutBroadcasts<T>(work: () => Promise<T>): Promise<T> {
    return stateMod.withoutBroadcastsImpl(this.adapters.stateHost(), work);
  }

  dispose(): void {
    lifecycleMod.disposeImpl(this.adapters.lifecycleHost());
  }

  // ---------- views & ordering ----------

  ensureView(input: {
    viewDefinitionId: string;
    name: string;
    layoutId: LayoutId;
    color?: RoleColor;
  }): string {
    return viewMod.ensureViewImpl(this.adapters.viewHost(), input);
  }

  createView(input: { name?: string; layoutId?: LayoutId; color?: RoleColor }): EmbeddedState {
    return viewMod.createViewImpl(this.adapters.viewHost(), input);
  }

  activateView(viewId: string | null): EmbeddedState {
    return viewMod.activateViewImpl(this.adapters.viewHost(), viewId);
  }

  setViewLayout(viewId: string, layoutId: LayoutId): EmbeddedState {
    return viewMod.setViewLayoutImpl(this.adapters.viewHost(), viewId, layoutId);
  }

  setViewSlotRects(viewId: string, rects: SlotRect[]): EmbeddedState {
    return viewMod.setViewSlotRectsImpl(this.adapters.viewHost(), viewId, rects);
  }

  pinTab(viewId: string, slotIndex: number, tabId: string | null): EmbeddedState {
    return viewMod.pinTabImpl(this.adapters.viewHost(), viewId, slotIndex, tabId);
  }

  splitTabIntoSlot(viewId: string, slotIndex: number, pageId: string): EmbeddedState {
    return viewMod.splitTabIntoSlotImpl(this.adapters.viewHost(), viewId, slotIndex, pageId);
  }

  unsplitSlot(viewId: string, slotIndex: number): EmbeddedState {
    return viewMod.unsplitSlotImpl(this.adapters.viewHost(), viewId, slotIndex);
  }

  async launchIdentityBatch(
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
    return viewMod.launchIdentityBatchImpl(
      this.adapters.viewHost(),
      inputs,
      viewId,
      onCreated,
      concurrency,
    );
  }

  renameView(viewId: string, name: string): EmbeddedState {
    return viewMod.renameViewImpl(this.adapters.viewHost(), viewId, name);
  }

  setViewColor(viewId: string, color: RoleColor | null): EmbeddedState {
    return viewMod.setViewColorImpl(this.adapters.viewHost(), viewId, color);
  }

  setViewCollapsed(viewId: string, collapsed: boolean): EmbeddedState {
    return viewMod.setViewCollapsedImpl(this.adapters.viewHost(), viewId, collapsed);
  }

  keepViewSelection(viewId: string, preferredTabId?: string): EmbeddedState {
    return viewMod.keepViewSelectionImpl(this.adapters.viewHost(), viewId, preferredTabId);
  }

  closeView(viewId: string, mode: "all" | "opened" | "ai" = "all"): EmbeddedState {
    return viewMod.closeViewImpl(this.adapters.viewHost(), viewId, mode);
  }

  dropTab(
    tabId: string,
    target:
      | { kind: "tab"; tabId: string; edge: "before" | "after" | "middle" }
      | { kind: "view"; viewId: string }
      | { kind: "loose" },
  ): EmbeddedState {
    return orderMod.dropTabImpl(this.adapters.viewOrderHost(), tabId, target);
  }

  dropInstance(
    sourceInstanceId: string,
    targetInstanceId: string,
    edge: "before" | "after",
  ): EmbeddedState {
    return orderMod.dropInstanceImpl(
      this.adapters.viewOrderHost(),
      sourceInstanceId,
      targetInstanceId,
      edge,
    );
  }

  defaultViewId(): string | undefined {
    return viewMod.defaultViewIdImpl(this.store);
  }

  layoutTargetView(layoutId?: string): string | undefined {
    return viewMod.layoutTargetViewImpl(this.adapters.viewHost(), layoutId);
  }

  firstEmptySlot(viewId: string): number | undefined {
    return viewMod.firstEmptySlotImpl(this.adapters.viewHost(), viewId);
  }

  applySlotAssignments(viewId: string, slots: Record<string, number>): void {
    viewMod.applySlotAssignmentsImpl(this.adapters.viewHost(), viewId, slots);
  }

  // ---------- tabs & navigation ----------

  async createTab(input: {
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
  }): Promise<EmbeddedTab> {
    return lifecycleMod.createTabImpl(this.adapters.lifecycleHost(), input);
  }

  async navigate(
    tabId: string,
    url: string,
  ): Promise<{ tab: EmbeddedTab; cancelled?: "beforeunload"; note?: string }> {
    return navMod.navigateImpl(this.adapters.navHost(), tabId, url);
  }

  back(tabId: string): void {
    navMod.backImpl(this.adapters.navHost(), tabId);
  }

  forward(tabId: string): void {
    navMod.forwardImpl(this.adapters.navHost(), tabId);
  }

  reload(tabId: string): void {
    navMod.reloadImpl(this.adapters.navHost(), tabId);
  }

  hardReload(tabId: string): void {
    navMod.hardReloadImpl(this.adapters.navHost(), tabId);
  }

  reloadActive(): void {
    navMod.reloadActiveImpl(this.adapters.navHost());
  }

  zoomActive(direction: "in" | "out" | "reset"): number | undefined {
    return navMod.zoomActiveImpl(this.adapters.navHost(), direction);
  }

  async clearCacheAndReload(tabId: string): Promise<void> {
    return navMod.clearCacheAndReloadImpl(this.adapters.navHost(), tabId);
  }

  hardReloadActive(): void {
    navMod.hardReloadActiveImpl(this.adapters.navHost());
  }

  activate(tabId: string): EmbeddedState {
    return lifecycleMod.activateImpl(this.adapters.lifecycleHost(), tabId);
  }

  closeActiveTab(): boolean {
    return lifecycleMod.closeActiveTabImpl(this.adapters.lifecycleHost());
  }

  closeTab(tabId: string): EmbeddedState {
    return lifecycleMod.closeTabImpl(this.adapters.lifecycleHost(), tabId);
  }

  async closeTabKeepingInstance(tabId: string): Promise<EmbeddedState> {
    return lifecycleMod.closeTabKeepingInstanceImpl(this.adapters.lifecycleHost(), tabId);
  }

  async openInInstance(instanceId: string): Promise<EmbeddedState> {
    return lifecycleMod.openInInstanceImpl(this.adapters.lifecycleHost(), instanceId);
  }

  async duplicateTab(tabId: string): Promise<EmbeddedState> {
    return lifecycleMod.duplicateTabImpl(this.adapters.lifecycleHost(), tabId);
  }

  closeOtherTabs(tabId: string): EmbeddedState {
    return lifecycleMod.closeOtherTabsImpl(this.adapters.lifecycleHost(), tabId);
  }

  describeTab(tabId: string): EmbeddedTab {
    return lifecycleMod.describeTabImpl(this.adapters.lifecycleHost(), tabId);
  }

  async remountCarrier(tabId: string, target: "popout" | "stage"): Promise<EmbeddedTab> {
    return lifecycleMod.remountCarrierImpl(this.adapters.lifecycleHost(), tabId, target);
  }

  syncPopoutBounds(tabId: string): void {
    lifecycleMod.syncPopoutBoundsImpl(this.adapters.lifecycleHost(), tabId);
  }

  // ---------- session scripts, activity & sleep/mute ----------

  async replayConsoleScript(tabId: string, cdp: CdpExecutor): Promise<void> {
    return sessionMod.replayConsoleScriptImpl(this.adapters.sessionHost(), tabId, cdp);
  }

  async replayClientIdentity(tabId: string, cdp: CdpExecutor): Promise<void> {
    return sessionMod.replayClientIdentityImpl(this.adapters.sessionHost(), tabId, cdp);
  }

  async readPageActivity(
    tabId: string,
    options: { includeHost?: boolean } = {},
  ): Promise<PageActivity> {
    return sessionMod.readPageActivityImpl(this.adapters.sessionHost(), tabId, options);
  }

  async readRequests(
    tabId: string,
    options: { url?: string; method?: string; status?: number; limit?: number } = {},
  ): Promise<{
    requests: PageNetworkEntry[];
    inflight: Array<{ method: string; url: string; at: string; ms: number }>;
    installed: boolean;
  }> {
    return sessionMod.readRequestsImpl(this.adapters.sessionHost(), tabId, options);
  }

  async setSleepPolicy(tabId: string, policy: "auto" | TabSleepPolicy): Promise<EmbeddedTab> {
    return sleepMod.setSleepPolicyImpl(this.adapters.sleepHost(), tabId, policy);
  }

  setMuted(tabId: string, muted: boolean, options: { byUser?: boolean } = {}): EmbeddedTab {
    return sleepMod.setMutedImpl(this.adapters.sleepHost(), tabId, muted, options);
  }

  muteForAi(tabId: string): void {
    sleepMod.muteForAiImpl(this.adapters.sleepHost(), tabId);
  }

  restoreAfterAi(tabId: string): void {
    sleepMod.restoreAfterAiImpl(this.adapters.sleepHost(), tabId);
  }

  // ---------- lookups & AI facts ----------

  findTab(tabId: string): TabRecord | undefined {
    return stateMod.findTabImpl(this.store, tabId);
  }

  defaultTabId(requested?: string): string {
    return stateMod.defaultTabIdImpl(this.store, requested);
  }

  findIdentityTab(viewId: string, identityId: string): EmbeddedTab | undefined {
    return stateMod.findIdentityTabImpl(this.adapters.stateHost(), viewId, identityId);
  }

  findLooseIdentityTab(identityId: string): EmbeddedTab | undefined {
    return stateMod.findLooseIdentityTabImpl(this.adapters.stateHost(), identityId);
  }

  findIdentityRoot(identityId: string): EmbeddedTab | undefined {
    return stateMod.findIdentityRootImpl(this.adapters.stateHost(), identityId);
  }

  aiPageContext(tabId: string): AiPageContext {
    return stateMod.aiPageContextImpl(this.store, tabId);
  }

  actionFacts(tabId: string) {
    return stateMod.actionFactsImpl(this.store, tabId);
  }

  // ---------- inspection, pointer, dialogs, typing, flows ----------

  async snapshotDom(tabId: string, options: { maxNodes?: number } = {}): Promise<DomSnapshot> {
    return inspectMod.snapshotDomImpl(this.adapters.inspectHost(), tabId, options);
  }

  async visibility(tabId: string, target: TargetInput): Promise<VisibilityProbe> {
    return inspectMod.visibilityImpl(this.adapters.inspectHost(), tabId, target);
  }

  async findElements(tabId: string, locator: TargetInput, options: { timeoutMs?: number } = {}) {
    return inspectMod.findElementsImpl(this.adapters.inspectHost(), tabId, locator, options);
  }

  async click(tabId: string, target: TargetInput) {
    return pointerMod.clickImpl(this.adapters.pointerHost(), tabId, target);
  }

  async hover(tabId: string, target: TargetInput) {
    return pointerMod.hoverImpl(this.adapters.pointerHost(), tabId, target);
  }

  async scroll(
    tabId: string,
    options: { target?: TargetInput; deltaX?: number; deltaY?: number } = {},
  ) {
    return pointerMod.scrollImpl(this.adapters.pointerHost(), tabId, options);
  }

  async pressKeys(tabId: string, keys: string) {
    return pointerMod.pressKeysImpl(this.adapters.pointerHost(), tabId, keys);
  }

  async setFiles(tabId: string, target: TargetInput, paths: string[]) {
    return pointerMod.setFilesImpl(this.adapters.pointerHost(), tabId, target, paths);
  }

  async drag(tabId: string, from: TargetInput, to: TargetInput) {
    return pointerMod.dragImpl(this.adapters.pointerHost(), tabId, from, to);
  }

  async setChecked(tabId: string, target: TargetInput, desired: boolean) {
    return pointerMod.setCheckedImpl(this.adapters.pointerHost(), tabId, target, desired);
  }

  async elementInfo(tabId: string, target: TargetInput): Promise<unknown> {
    return inspectMod.elementInfoImpl(this.adapters.inspectHost(), tabId, target);
  }

  async attributes(tabId: string, target: TargetInput, names?: string[]): Promise<unknown> {
    return inspectMod.attributesImpl(this.adapters.inspectHost(), tabId, target, names);
  }

  dialogStatus(tabId: string) {
    return dialogsMod.dialogStatusImpl(this.adapters.dialogsHost(), tabId);
  }

  async handleDialog(
    tabId: string,
    options: { accept: boolean; promptText?: string },
  ): Promise<{ ok: true; handled: boolean; type?: string; note?: string }> {
    return dialogsMod.handleDialogImpl(this.adapters.dialogsHost(), tabId, options);
  }

  async type(
    tabId: string,
    target: TargetInput,
    text: string,
    options: { submit?: boolean; clear?: boolean } = {},
  ) {
    return typingWaitMod.typeImpl(this.adapters.typingWaitHost(), tabId, target, text, options);
  }

  async wait(
    tabId: string,
    input: {
      condition: WaitCondition;
      target?: TargetInput;
      text?: string;
      timeoutMs: number;
      quietMs?: number;
      status?: number;
    },
  ): Promise<WaitResult> {
    return typingWaitMod.waitImpl(this.adapters.typingWaitHost(), tabId, input);
  }

  async fillForm(
    tabId: string,
    fields: Array<{
      target: TargetInput;
      value: string;
      submit?: boolean;
      clear?: boolean;
    }>,
  ) {
    return typingWaitMod.fillFormImpl(this.adapters.typingWaitHost(), tabId, fields);
  }

  async runFlow(
    tabId: string,
    steps: FlowStep[],
    options: { baseUrl: string; vars: Record<string, string>; timeoutMs: number },
  ): Promise<FlowRunResult> {
    const tab = stateMod.requireTabImpl(this.store, tabId);
    const flowHost = this.adapters.flowHost({
      navigate: (id, url) => this.navigate(id, url),
      type: (id, target, value, opts) => this.type(id, target, value, opts),
      click: (id, target) => this.click(id, target),
      hover: (id, target) => this.hover(id, target),
      scroll: (id, opts) => this.scroll(id, opts),
      setChecked: (id, target, desired) => this.setChecked(id, target, desired),
      drag: (id, from, to) => this.drag(id, from, to),
      setFiles: (id, target, paths) => this.setFiles(id, target, paths),
      handleDialog: (id, opts) => this.handleDialog(id, opts),
      back: (id) => this.back(id),
      forward: (id) => this.forward(id),
      reload: (id) => this.reload(id),
      hardReload: (id) => this.hardReload(id),
      pressKeys: (id, key) => this.pressKeys(id, key),
      fillLogin: (id) => this.fillLogin(id),
      wait: (id, opts) => this.wait(id, opts),
      attributes: (id, target, names) => this.attributes(id, target, names),
      elementInfo: (id, target) => this.elementInfo(id, target),
      visibility: (id, target) => this.visibility(id, target),
      readPageActivity: (id) => this.readPageActivity(id),
      readRequests: (id, opts) => this.readRequests(id, opts),
      snapshotDom: (id) => this.snapshotDom(id),
      screenshot: (id, opts) => this.screenshot(id, opts),
      evaluate: (id, expr, opts) => this.evaluate(id, expr, opts),
      setViewport: (id, size) => this.setViewport(id, size),
      setDevice: (id, device) => this.setDevice(id, device),
      setEmulation: (id, patch) => this.setEmulation(id, patch),
    });
    return runEmbeddedFlow(flowHost, tabId, tab, steps, options);
  }

  async evaluate<T>(
    tabId: string,
    expression: string,
    options: { timeoutMs?: number } = {},
  ): Promise<T> {
    const tab = stateMod.requireTabImpl(this.store, tabId);
    return tab.cdp.evaluate<T>(expression, {
      awaitPromise: true,
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    });
  }

  // ---------- init scripts, capture, auth & find ----------

  async addInitScript(tabId: string, source: string): Promise<{ scriptId: string }> {
    return captureMod.addInitScriptImpl(this.adapters.captureHost(), tabId, source);
  }

  listInitScripts(tabId: string): Array<{ scriptId: string; createdAt: string; preview: string }> {
    return captureMod.listInitScriptsImpl(this.adapters.captureHost(), tabId);
  }

  async removeInitScript(tabId: string, scriptId: string): Promise<void> {
    return captureMod.removeInitScriptImpl(this.adapters.captureHost(), tabId, scriptId);
  }

  async replayInitScripts(tabId: string, cdp: CdpExecutor): Promise<number> {
    return captureMod.replayInitScriptsImpl(this.adapters.captureHost(), tabId, cdp);
  }

  async cancelScript(tabId: string): Promise<void> {
    return captureMod.cancelScriptImpl(this.adapters.captureHost(), tabId);
  }

  async screenshot(
    tabId: string,
    options: {
      format?: "png" | "jpeg";
      quality?: number;
      inline?: boolean;
      timeoutMs?: number;
      target?: TargetInput;
    } = {},
  ): Promise<{ path: string; bytes: number; data?: string; mimeType?: string }> {
    return captureMod.screenshotImpl(this.adapters.captureHost(), tabId, options);
  }

  async authProbe(
    tabId: string,
    checkPath: string,
    baseUrl: string,
    signedOutMarker?: string,
    token?: AuthTokenSource,
  ) {
    return captureMod.authProbeImpl(
      this.adapters.captureHost(),
      tabId,
      checkPath,
      baseUrl,
      signedOutMarker,
      token,
    );
  }

  async authProbeOfIdentity(
    identityId: string,
    site: { authCheckPath?: string; baseUrl: string; authCheckSignedOut?: string },
    token?: AuthTokenSource,
  ) {
    return captureMod.authProbeOfIdentityImpl(this.adapters.captureHost(), identityId, site, token);
  }

  async fillLogin(tabId: string) {
    return captureMod.fillLoginImpl(this.adapters.captureHost(), tabId);
  }

  async findInTab(
    tabId: string,
    text: string,
    options: { forward?: boolean; findNext?: boolean } = {},
  ): Promise<{ matches: number; activeMatch: number }> {
    return captureMod.findInTabImpl(this.adapters.captureHost(), tabId, text, options);
  }

  stopFind(tabId: string): void {
    captureMod.stopFindImpl(this.adapters.captureHost(), tabId);
  }

  // ---------- zoom, viewport, device & emulation ----------

  zoomBy(tabId: string, direction: "in" | "out" | "reset"): number {
    return emulationMod.zoomByImpl(this.adapters.emulationHost(), tabId, direction);
  }

  setViewport(
    tabId: string,
    size: EmbeddedViewport | null | undefined,
  ): EmbeddedViewport | null | undefined {
    return emulationMod.setViewportImpl(this.adapters.emulationHost(), tabId, size);
  }

  async setDevice(tabId: string, device: EmbeddedDevice | null): Promise<EmbeddedDevice | null> {
    return emulationMod.setDeviceImpl(this.adapters.emulationHost(), tabId, device);
  }

  async setEmulation(
    tabId: string,
    patch: {
      timezone?: string | null;
      mediaType?: string | null;
      offline?: boolean | null;
      geolocation?: EmbeddedGeolocation | null;
    },
  ): Promise<EmbeddedEmulation> {
    return emulationMod.setEmulationImpl(this.adapters.emulationHost(), tabId, patch);
  }

  // ---------- performance & DevTools ----------

  showDevtoolsTab(tabId: string, tab: "front-end" | "device" | "performance"): void {
    perfMod.showDevtoolsTabImpl(this.adapters.perfHost(), tabId, tab);
  }

  perfHistory(tabId: string): PerfSample[] {
    return this.findTab(tabId)?.perf?.history ?? [];
  }

  threadSnapshot(tabId: string): ThreadSnapshot {
    return perfMod.threadSnapshotImpl(this.adapters.perfHost(), tabId);
  }

  setThreadSampling(
    tabId: string,
    enabled: boolean,
    options: { owner?: "panel" | "ai"; idleMs?: number } = {},
  ): void {
    perfMod.setThreadSamplingImpl(this.adapters.perfHost(), tabId, enabled, options);
  }

  noteAiActivity(tabId: string): void {
    perfMod.noteAiActivityImpl(this.adapters.perfHost(), tabId);
  }

  async readPerfHistory(tabId: string, idleMs = this.store.perfAiIdleMs): Promise<PerfSample[]> {
    return perfMod.readPerfHistoryImpl(this.adapters.perfHost(), tabId, idleMs);
  }

  async measurePerformance(
    tabId: string,
    options: { durationMs: number; idleMs: number },
  ): Promise<perfMod.PerfMeasureResult> {
    return perfMod.measurePerformanceImpl(this.adapters.perfHost(), tabId, options);
  }

  async openDevTools(tabId: string): Promise<void> {
    return devtoolsMod.openDevToolsImpl(this.adapters.devtoolsHost(), tabId);
  }

  closeDevTools(tabId: string): void {
    devtoolsMod.closeDevToolsImpl(this.adapters.devtoolsHost(), tabId);
  }

  setDevtoolsParked(parked: boolean): void {
    devtoolsMod.setDevtoolsParkedImpl(this.adapters.devtoolsHost(), parked);
  }

  beginDevToolsResize(tabId: string): void {
    devtoolsMod.beginDevToolsResizeImpl(this.adapters.devtoolsHost(), tabId);
  }

  endDevToolsResize(): void {
    devtoolsMod.endDevToolsResizeImpl(this.adapters.devtoolsHost());
  }

  toggleDevToolsForFocusedPage(): void {
    devtoolsMod.toggleDevToolsForFocusedPageImpl(this.adapters.devtoolsHost());
  }
}
