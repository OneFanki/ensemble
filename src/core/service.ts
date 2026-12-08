import { existsSync } from "node:fs";
import { join } from "node:path";
import type {
  AccountBundleFile,
  BundleCounts,
  BundleImportResult,
  BundlePreview,
  BundleSecrets,
} from "@shared/accounts-transfer";
import { DEFAULT_SETTINGS } from "@shared/defaults";
import type { Flow, FlowDraft } from "@shared/flows";
import type { exportCounts, ImportResult, WorkspaceExportFile } from "@shared/transfer";
import type {
  AppSettings,
  AuthBatchResult,
  AuthCheckResult,
  AutoFillReport,
  Bookmark,
  BookmarkDraft,
  BookmarkFolder,
  BookmarkFolderDraft,
  BrowserProfile,
  CredentialPresence,
  Engine,
  Identity,
  IdentityDraft,
  LaunchResult,
  LayoutId,
  LayoutPreset,
  LayoutPresetDraft,
  OriginChangedNotice,
  PasswordOwner,
  Platform,
  ReloginBatchResult,
  RunningInstance,
  SettingsPatch,
  Site,
  SiteDraft,
  View,
  ViewCopyResult,
  ViewDraft,
  ViewRestoreOutcome,
  WorkspaceSnapshot,
} from "@shared/types";
import type { BookmarkSourceKind } from "./bookmarks-import";
import type { evaluate } from "./cdp/browser";
import type { FillOutcome } from "./cdp/login";
import {
  CredentialVault,
  type MissingCredentialReason,
  type SecretBox,
  type VaultFile,
} from "./credentials/vault";
import type { FrameInset, ScreenRect } from "./launch/window-focus";
import type { Rect } from "./layout/grid";
import {
  type EngineCache,
  emptyWorkspace,
  sanitizeWorkspace,
  type WorkspaceData,
} from "./processes/registry";
import * as authFill from "./service/auth-fill";
import * as bookmarks from "./service/bookmarks";
import * as credentials from "./service/credentials";
import * as flows from "./service/flows";
import type { Svc } from "./service/helpers";
import * as launch from "./service/launch";
import * as launchRuntime from "./service/launch-runtime";
import * as lifecycle from "./service/lifecycle";
import * as loginState from "./service/login-state";
import * as profiles from "./service/profiles";
import * as sitesIdentities from "./service/sites-identities";
import * as transfer from "./service/transfer";
import * as views from "./service/views";
import { JsonStore } from "./storage/json-store";

export interface WorkspaceServiceOptions {
  userDataDir: string;
  profileRoot: string;
  platform: Platform;
  secretBox: SecretBox;
  appVersion: string;
  /**
   * The OS language tag, e.g. "zh-CN".
   *
   * Injected rather than read from `process.env` so the renderer can resolve
   * `settings.locale === "system"` against the same value the core layer uses,
   * and so tests can pin it. Optional: without it "system" resolves to English,
   * which is what a test asserting English strings expects anyway.
   */
  systemLocale?: string;
  /** Returns the current window work area, injected by Electron so core stays UI free. */
  workArea?: () => Rect;
  onChange?: () => void;
  /** Reports the outcome of a best-effort fill that ran after a window opened. */
  onAutoFill?: (report: AutoFillReport) => void;
  /**
   * Allow session checks to launch a hidden browser for identities with no
   * window. On by default; unit tests turn it off so a batch check cannot start
   * eight real browsers.
   */
  headlessAuthCheck?: boolean;
  /**
   * 在应用内（内置）浏览器里，就这个账号已打开的页面检测登录状态。
   *
   * 内置页面与外部窗口是两套互不相干的登录状态。账号在内置浏览器里开着
   * 页面时，「现在登没登录」对 AI 和用户说的都是那一套，所以检测先看它。
   * 返回 undefined 表示这个账号在内置浏览器里没有打开页面，走外部那条路；
   * "unavailable" 表示页面开着但问不到（不在站点源上、还在加载），这时如实
   * 回答「检测不了」，而不是换一套登录状态去给一个看似有效的答案。
   */
  embeddedAuthProbe?: (
    identityId: string,
    site: Site,
  ) => Promise<{ httpStatus: number; signedOut: boolean } | "unavailable" | undefined>;
}

export class WorkspaceService {
  private readonly store: JsonStore<WorkspaceData>;
  private readonly settingsStore: JsonStore<AppSettings>;
  private readonly engineCacheStore: JsonStore<EngineCache>;
  private readonly vault: CredentialVault;
  private data: WorkspaceData;
  private settings: AppSettings;
  private engines: Engine[] = [];
  private enginesReady = false;
  private needsOrphanSweep = false;
  /**
   * Set when a fill was refused because the site's address differs from the one
   * its password was last used with. The UI reads it once and asks the user.
   */
  private pendingOriginConfirmation: OriginChangedNotice | undefined;
  /** Resolves once startup cleanup finished; clean sessions wait on it. */
  private maintenanceDone: Promise<void> = Promise.resolve();
  private readonly liveInstances = new Map<string, RunningInstance>();
  /**
   * Failed clean-profile deletes, retried until the exiting browser releases its
   * files. Never blocks window close: the promise only keeps the retry alive.
   */
  private readonly cleanProfileRetries = new Map<string, Promise<void>>();
  /**
   * Bounds we last applied to each window. Used to tell "still where the layout
   * put it" from "the user moved or resized it", so a new window never undoes
   * that work.
   */
  private readonly placedBounds = new Map<string, Rect>();
  /** In-flight single launches, so a double click cannot open two browsers. */
  private readonly pendingIdentityLaunches = new Map<string, Promise<LaunchResult>>();
  /**
   * Measured once per launch from Windows' real window frame. Undefined until
   * the first browser reports it, and always undefined on platforms that place
   * windows exactly where they are told.
   */
  private frameInset: FrameInset | undefined;
  /** Startup restore only makes sense once per process. */
  private restoreAttempted = false;

  constructor(private readonly options: WorkspaceServiceOptions) {
    this.store = new JsonStore(join(options.userDataDir, "workspace.json"), emptyWorkspace);
    this.settingsStore = new JsonStore(join(options.userDataDir, "settings.json"), () => ({
      ...DEFAULT_SETTINGS,
    }));
    this.engineCacheStore = new JsonStore<EngineCache>(
      join(options.userDataDir, "engines.json"),
      () => ({ version: 1, scannedAt: "", engines: [] }),
    );
    this.data = sanitizeWorkspace(this.store.read());
    this.settings = this.repairProfiles(
      this.adoptDefaultLayout({
        ...DEFAULT_SETTINGS,
        ...this.settingsStore.read(),
      }),
    );

    const vaultStore = new JsonStore<VaultFile>(join(options.userDataDir, "vault.json"), () => ({
      version: 2,
      mode: "os",
      site: {},
      identity: {},
    }));
    this.vault = new CredentialVault({
      osBox: options.secretBox,
      persist: (state) => vaultStore.write(state),
      initial: vaultStore.read(),
    });
  }

  private svc(): Svc {
    return this as unknown as Svc;
  }

  async initialize(): Promise<void> {
    return lifecycle.initialize(this.svc());
  }
  async startBackgroundMaintenance(): Promise<void> {
    return lifecycle.startBackgroundMaintenance(this.svc());
  }
  private cachedEngines(): Engine[] {
    return launch.cachedEngines(this.svc());
  }
  private writeEngineCache(): void {
    launch.writeEngineCache(this.svc());
  }
  get profileRoot(): string {
    return this.options.profileRoot;
  }
  get userDataDir(): string {
    return this.options.userDataDir;
  }
  settingsSnapshot(): AppSettings {
    return { ...this.settings };
  }
  async scanAvailableEngines(): Promise<Engine[]> {
    return launch.scanAvailableEngines(this.svc());
  }
  enginesSnapshot(): Engine[] {
    return launch.enginesSnapshot(this.svc());
  }
  addManualEngine(exePath: string): void {
    launch.addManualEngine(this.svc(), exePath);
  }
  removeManualEngine(exePath: string): void {
    launch.removeManualEngine(this.svc(), exePath);
  }
  snapshot(): WorkspaceSnapshot {
    return lifecycle.snapshot(this.svc());
  }
  credentialPresence(): CredentialPresence {
    return lifecycle.credentialPresence(this.svc());
  }
  private persist(): void {
    lifecycle.persist(this.svc());
  }
  private emit(): void {
    lifecycle.emit(this.svc());
  }

  // ---------- sites & identities ----------
  async saveSite(draft: SiteDraft): Promise<Site> {
    return sitesIdentities.saveSite(this.svc(), draft);
  }
  deleteSite(id: string): void {
    sitesIdentities.deleteSite(this.svc(), id);
  }
  moveSite(id: string, toIndex: number): void {
    sitesIdentities.moveSite(this.svc(), id, toIndex);
  }
  async saveIdentity(draft: IdentityDraft, password?: string): Promise<Identity> {
    return sitesIdentities.saveIdentity(this.svc(), draft, password);
  }
  linkIdentitiesToSite(identityIds: string[], siteId: string): { linked: number } {
    return sitesIdentities.linkIdentitiesToSite(this.svc(), identityIds, siteId);
  }
  private syncDependents(source: Identity): void {
    sitesIdentities.syncDependents(this.svc(), source);
  }
  private resolveCredentialSource(draft: IdentityDraft): Identity | undefined {
    return sitesIdentities.resolveCredentialSource(this.svc(), draft);
  }
  async detachReference(id: string): Promise<Identity> {
    return sitesIdentities.detachReference(this.svc(), id);
  }
  async deleteIdentity(id: string): Promise<void> {
    return sitesIdentities.deleteIdentity(this.svc(), id);
  }
  async rebuildIdentityProfile(id: string): Promise<void> {
    return sitesIdentities.rebuildIdentityProfile(this.svc(), id);
  }

  // ---------- views, flows, bookmarks & transfer ----------
  private presetFor(layoutId: LayoutId): LayoutPreset {
    return views.presetFor(this.svc(), layoutId);
  }
  private sanitizeAssignments(
    layout: LayoutPreset,
    identityIds: string[],
    assignments: Record<string, number>,
  ): Record<string, number> {
    return views.sanitizeAssignments(this.svc(), layout, identityIds, assignments);
  }
  saveView(draft: ViewDraft): View {
    return views.saveView(this.svc(), draft);
  }
  copyViewToSite(sourceViewId: string, targetSiteId: string): ViewCopyResult {
    return views.copyViewToSite(this.svc(), sourceViewId, targetSiteId);
  }
  deleteView(id: string): void {
    views.deleteView(this.svc(), id);
  }
  moveView(id: string, toIndex: number): void {
    views.moveView(this.svc(), id, toIndex);
  }
  saveFlow(draft: FlowDraft): Flow {
    return flows.saveFlow(this.svc(), draft);
  }
  deleteFlow(id: string): void {
    flows.deleteFlow(this.svc(), id);
  }
  saveBookmark(draft: BookmarkDraft): Bookmark {
    return bookmarks.saveBookmark(this.svc(), draft);
  }
  saveBookmarkFolder(draft: BookmarkFolderDraft): BookmarkFolder {
    return bookmarks.saveBookmarkFolder(this.svc(), draft);
  }
  private isBookmarkFolderDescendant(maybeAncestorId: string, folderId: string): boolean {
    return bookmarks.isBookmarkFolderDescendant(this.svc(), maybeAncestorId, folderId);
  }
  async importBookmarksFromSource(source: {
    kind: BookmarkSourceKind;
    browser: string;
    profile: string;
    file: string;
  }): Promise<{ bookmarks: number; folders: number; skipped: number }> {
    return bookmarks.importBookmarksFromSource(this.svc(), source);
  }
  deleteBookmarkFolder(id: string): { folders: number; bookmarks: number } {
    return bookmarks.deleteBookmarkFolder(this.svc(), id);
  }
  setBookmarkFavicon(id: string, favicon: string | undefined): Bookmark {
    return bookmarks.setBookmarkFavicon(this.svc(), id, favicon);
  }
  deleteBookmark(id: string): void {
    bookmarks.deleteBookmark(this.svc(), id);
  }
  deleteBookmarksBulk(
    bookmarkIds: string[],
    folderIds: string[],
  ): { folders: number; bookmarks: number } {
    return bookmarks.deleteBookmarksBulk(this.svc(), bookmarkIds, folderIds);
  }
  moveBookmark(id: string, toIndex: number): void {
    bookmarks.moveBookmark(this.svc(), id, toIndex);
  }
  moveBookmarkFolder(id: string, toIndex: number): void {
    bookmarks.moveBookmarkFolder(this.svc(), id, toIndex);
  }
  setViewLayout(viewId: string, layoutId: LayoutId): void {
    views.setViewLayout(this.svc(), viewId, layoutId);
  }
  setViewSlotAssignments(viewId: string, assignments: Record<string, number>): void {
    views.setViewSlotAssignments(this.svc(), viewId, assignments);
  }
  async retileView(viewId: string): Promise<void> {
    return views.retileView(this.svc(), viewId);
  }
  saveLayoutPreset(draft: LayoutPresetDraft): LayoutPreset {
    return views.saveLayoutPreset(this.svc(), draft);
  }
  deleteLayoutPreset(id: LayoutId): void {
    views.deleteLayoutPreset(this.svc(), id);
  }
  async exportWorkspace(passphrase?: string): Promise<{
    file: WorkspaceExportFile;
    counts: ReturnType<typeof exportCounts>;
    secretsIncluded: boolean;
  }> {
    return transfer.exportWorkspace(this.svc(), passphrase);
  }
  async importWorkspace(file: WorkspaceExportFile, passphrase?: string): Promise<ImportResult> {
    return transfer.importWorkspace(this.svc(), file, passphrase);
  }
  async exportAccounts(input: {
    siteIds: string[];
    identityIds: string[];
    passphrase?: string;
    note?: string;
  }): Promise<{ file: AccountBundleFile; counts: BundleCounts }> {
    return transfer.exportAccounts(this.svc(), input);
  }
  private openBundleSecrets(file: AccountBundleFile, passphrase: string): BundleSecrets {
    return transfer.openBundleSecrets(this.svc(), file, passphrase);
  }
  previewAccountBundle(file: AccountBundleFile): BundlePreview {
    return transfer.previewAccountBundle(this.svc(), file);
  }
  async importAccountBundle(
    file: AccountBundleFile,
    passphrase?: string,
  ): Promise<BundleImportResult> {
    return transfer.importAccountBundle(this.svc(), file, passphrase);
  }

  saveSettings(patch: SettingsPatch): AppSettings {
    // Choosing a layout is what makes it the user's choice, so the load-time
    // default-adoption below stops overriding it.
    const withIntent = patch.layout ? { ...patch, layoutExplicit: true } : patch;
    this.settings = { ...this.settings, ...withIntent };
    this.settingsStore.write(this.settings);
    this.emit();
    return this.settingsSnapshot();
  }

  // ---------- profiles & credentials ----------
  createProfile(name: string): AppSettings {
    return profiles.createProfile(this.svc(), name);
  }
  renameProfile(id: string, name: string): AppSettings {
    return profiles.renameProfile(this.svc(), id, name);
  }
  deleteProfile(id: string): AppSettings {
    return profiles.deleteProfile(this.svc(), id);
  }
  defaultProfile(): BrowserProfile {
    return profiles.defaultProfile(this.svc());
  }
  setDefaultProfile(id: string): AppSettings {
    return profiles.setDefaultProfile(this.svc(), id);
  }
  mergeableProfiles(): Array<{ id: string; name: string }> {
    return profiles.mergeableProfiles(this.svc());
  }
  profileMergePending(): boolean {
    return profiles.profileMergePending(this.svc());
  }
  mergeProfilesToDefault(): AppSettings {
    return profiles.mergeProfilesToDefault(this.svc());
  }
  keepProfiles(): AppSettings {
    return profiles.keepProfiles(this.svc());
  }
  private adoptDefaultLayout(loaded: AppSettings): AppSettings {
    return profiles.adoptDefaultLayout(this.svc(), loaded);
  }
  private repairProfiles(loaded: AppSettings): AppSettings {
    return profiles.repairProfiles(this.svc(), loaded);
  }
  async setPassword(owner: PasswordOwner, password: string): Promise<void> {
    return credentials.setPassword(this.svc(), owner, password);
  }
  clearPassword(owner: PasswordOwner): void {
    credentials.clearPassword(this.svc(), owner);
  }
  async copyPassword(owner: PasswordOwner): Promise<string | undefined> {
    return credentials.copyPassword(this.svc(), owner);
  }
  async resolvedPassword(identityId: string): Promise<string | undefined> {
    return credentials.resolvedPassword(this.svc(), identityId);
  }
  async resolvePasswordDetail(identityId: string): Promise<{
    password?: string;
    source: "identity" | "site" | "missing";
    missing?: MissingCredentialReason;
  }> {
    return credentials.resolvePasswordDetail(this.svc(), identityId);
  }
  unlockVault(password: string): boolean {
    return credentials.unlockVault(this.svc(), password);
  }
  lockVault(): void {
    credentials.lockVault(this.svc());
  }
  async setMasterPassword(password: string): Promise<void> {
    return credentials.setMasterPassword(this.svc(), password);
  }
  async removeMasterPassword(): Promise<void> {
    return credentials.removeMasterPassword(this.svc());
  }
  async changeMasterPassword(current: string, next: string): Promise<boolean> {
    return credentials.changeMasterPassword(this.svc(), current, next);
  }
  private guardVaultUnlocked(): void {
    credentials.guardVaultUnlocked(this.svc());
  }

  // ---------- launch & window runtime ----------
  private resolveEngine(identity: Identity | undefined, engineId?: string): Engine {
    return launch.resolveEngine(this.svc(), identity, engineId);
  }
  defaultEngine(): Engine | undefined {
    return launch.defaultEngine(this.svc());
  }
  effectiveAutoSubmit(site: Pick<Site, "autoSubmit">): boolean {
    return launch.effectiveAutoSubmit(this.svc(), site);
  }
  private workArea(): Rect {
    return launch.workArea(this.svc());
  }
  private async learnFrameInset(instance: RunningInstance): Promise<void> {
    return launchRuntime.learnFrameInset(this.svc(), instance);
  }
  private slotBounds(preset: LayoutPreset, area: Rect, index: number): Rect {
    return launch.slotBounds(this.svc(), preset, area, index);
  }
  private resolveSlotIndex(
    preset: LayoutPreset,
    identity: Identity,
    assignments: Record<string, number>,
    taken: Set<number>,
    fallback: number,
  ): number {
    return launch.resolveSlotIndex(this.svc(), preset, identity, assignments, taken, fallback);
  }
  private firstFreeSlotIndex(preset: LayoutPreset): number {
    return launch.firstFreeSlotIndex(this.svc(), preset);
  }
  private async windowsUntouched(preset: LayoutPreset): Promise<boolean> {
    return launchRuntime.windowsUntouched(this.svc(), preset);
  }
  async launchIdentity(
    identityId: string,
    pathOverride?: string,
    engineId?: string,
  ): Promise<LaunchResult> {
    return launch.launchIdentity(this.svc(), identityId, pathOverride, engineId);
  }
  private async launchIdentityNow(
    identityId: string,
    pathOverride?: string,
    engineId?: string,
  ): Promise<LaunchResult> {
    return launchRuntime.launchIdentityNow(this.svc(), identityId, pathOverride, engineId);
  }
  async launchView(viewId: string, engineId?: string): Promise<LaunchResult> {
    return launch.launchView(this.svc(), viewId, engineId);
  }
  rememberLaunchedView(viewId: string): void {
    launch.rememberLaunchedView(this.svc(), viewId);
  }
  async launchIdentities(identityIds: string[], engineId?: string): Promise<LaunchResult> {
    return launch.launchIdentities(this.svc(), identityIds, engineId);
  }
  private async launchGroup(
    siteFor: (identity: Identity) => Site,
    members: Identity[],
    preset: LayoutPreset,
    assignments: Record<string, number>,
    pathFor: (identity: Identity) => string | undefined,
    engineId?: string,
  ): Promise<LaunchResult> {
    return launchRuntime.launchGroup(
      this.svc(),
      siteFor,
      members,
      preset,
      assignments,
      pathFor,
      engineId,
    );
  }
  async restoreLastView(): Promise<ViewRestoreOutcome> {
    return launch.restoreLastView(this.svc());
  }
  async launchViewMember(
    viewId: string,
    identityId: string,
    engineId?: string,
  ): Promise<LaunchResult> {
    return launch.launchViewMember(this.svc(), viewId, identityId, engineId);
  }
  async launchCleanSession(siteId?: string, engineId?: string): Promise<LaunchResult> {
    return launch.launchCleanSession(this.svc(), siteId, engineId);
  }
  async launchProfile(
    profileId: string,
    options?: { url?: string; engineId?: string },
  ): Promise<LaunchResult> {
    return launch.launchProfile(this.svc(), profileId, options);
  }
  async stopInstance(instanceId: string): Promise<void> {
    return loginState.stopInstance(this.svc(), instanceId);
  }
  async stopAll(): Promise<void> {
    return loginState.stopAll(this.svc());
  }
  async stopView(viewId: string): Promise<void> {
    return loginState.stopView(this.svc(), viewId);
  }
  private watchInstance(instance: RunningInstance, exited: Promise<void>): void {
    loginState.watchInstance(this.svc(), instance, exited);
  }
  private async forgetExitedInstance(instance: RunningInstance): Promise<void> {
    return launchRuntime.forgetExitedInstance(this.svc(), instance);
  }
  private async tileInstances(
    preset: LayoutPreset,
    instances: RunningInstance[],
    slotByInstance?: Map<string, number>,
  ): Promise<void> {
    return launchRuntime.tileInstances(this.svc(), preset, instances, slotByInstance);
  }
  private async disposeCleanProfile(instance: RunningInstance): Promise<void> {
    return launchRuntime.disposeCleanProfile(this.svc(), instance);
  }
  private retryCleanProfile(dir: string): void {
    loginState.retryCleanProfile(this.svc(), dir);
  }
  private async sweepCleanProfiles(): Promise<void> {
    return launchRuntime.sweepCleanProfiles(this.svc());
  }
  private async reapOrphans(): Promise<void> {
    return launchRuntime.reapOrphans(this.svc());
  }

  // ---------- login state & auto-fill ----------
  private findInstance(identityId: string): RunningInstance | undefined {
    return loginState.findInstance(this.svc(), identityId);
  }
  private requireSite(identity: Identity): Site {
    return loginState.requireSite(this.svc(), identity);
  }
  async checkAuth(identityId: string): Promise<AuthCheckResult> {
    return loginState.checkAuth(this.svc(), identityId);
  }
  private async runAuthCheck(
    identity: Identity,
  ): Promise<{ result: AuthCheckResult; changed: boolean }> {
    return authFill.runAuthCheck(this.svc(), identity);
  }
  private async checkInOpenWindow(
    identity: Identity,
    site: Site,
    checkPath: string,
    page: Parameters<typeof evaluate>[0],
    checkedAt: string,
    unknown: (detail: string) => { result: AuthCheckResult; changed: boolean },
  ): Promise<{ result: AuthCheckResult; changed: boolean }> {
    return authFill.checkInOpenWindow(
      this.svc(),
      identity,
      site,
      checkPath,
      page,
      checkedAt,
      unknown,
    );
  }
  private async checkHeadless(
    identity: Identity,
    site: Site,
    checkPath: string,
    checkedAt: string,
    unknown: (detail: string) => { result: AuthCheckResult; changed: boolean },
  ): Promise<{ result: AuthCheckResult; changed: boolean }> {
    return authFill.checkHeadless(this.svc(), identity, site, checkPath, checkedAt, unknown);
  }
  private recordStatus(
    identity: Identity,
    checkedAt: string,
    httpStatus: number,
    envelopeSignedOut = false,
    surface: AuthCheckResult["surface"] = "external",
  ): { result: AuthCheckResult; changed: boolean } {
    return loginState.recordStatus(
      this.svc(),
      identity,
      checkedAt,
      httpStatus,
      envelopeSignedOut,
      surface,
    );
  }
  async checkAllAuth(siteId?: string): Promise<AuthBatchResult> {
    return loginState.checkAllAuth(this.svc(), siteId);
  }
  async reloginExpired(siteId?: string): Promise<ReloginBatchResult> {
    return loginState.reloginExpired(this.svc(), siteId);
  }
  findInstanceByPid(pid: number): RunningInstance | undefined {
    return loginState.findInstanceByPid(this.svc(), pid);
  }
  async instanceWindowRect(instanceId: string): Promise<ScreenRect | undefined> {
    return loginState.instanceWindowRect(this.svc(), instanceId);
  }
  async focusInstance(instanceId: string): Promise<boolean> {
    return loginState.focusInstance(this.svc(), instanceId);
  }
  async fillLogin(identityId: string): Promise<AuthCheckResult> {
    return loginState.fillLogin(this.svc(), identityId);
  }
  private async autoFillAfterLaunch(
    identity: Identity,
    site: Site,
    instance: RunningInstance,
  ): Promise<AutoFillReport> {
    return authFill.autoFillAfterLaunch(this.svc(), identity, site, instance);
  }
  private async tryFill(
    identity: Identity,
    site: Site,
    page: Parameters<typeof evaluate>[0],
  ): Promise<FillOutcome> {
    return authFill.tryFill(this.svc(), identity, site, page);
  }
  private recordSiteOrigin(site: Site, origin: string): void {
    loginState.recordSiteOrigin(this.svc(), site, origin);
  }
  takeOriginNotice(): OriginChangedNotice | undefined {
    return loginState.takeOriginNotice(this.svc());
  }
  acceptSiteOrigin(siteId: string): void {
    loginState.acceptSiteOrigin(this.svc(), siteId);
  }
  private scheduleAutoFill(identity: Identity, site: Site, instance: RunningInstance): void {
    loginState.scheduleAutoFill(this.svc(), identity, site, instance);
  }
  async shutdown(): Promise<void> {
    return lifecycle.shutdown(this.svc());
  }

  // ---------- lookups ----------
  findIdentity(id: string): Identity | undefined {
    return this.data.identities.find((item) => item.id === id);
  }
  findSite(id: string | undefined): Site | undefined {
    if (!id) return undefined;
    return this.data.sites.find((item) => item.id === id);
  }
  findSiteByOrigin(origin: string): Site | undefined {
    return loginState.findSiteByOrigin(this.svc(), origin);
  }
  hasSavedLogin(siteId: string, username: string, tenant?: string): boolean {
    return loginState.hasSavedLogin(this.svc(), siteId, username, tenant);
  }
  findView(id: string): View | undefined {
    return this.data.views.find((item) => item.id === id);
  }
  profileDirFor(identityId: string): string | undefined {
    const instance = this.findInstance(identityId);
    if (instance) return instance.profileDir;
    const identity = this.findIdentity(identityId);
    if (!identity) return undefined;
    // An account with no site has no profile directory: `<root>/undefined/<id>`
    // is not a place anything was ever launched from.
    if (!identity.siteId) return undefined;
    return join(this.options.profileRoot, identity.siteId, identity.id);
  }
  profileDirExists(identityId: string): boolean {
    const dir = this.profileDirFor(identityId);
    return dir ? existsSync(dir) : false;
  }
}
