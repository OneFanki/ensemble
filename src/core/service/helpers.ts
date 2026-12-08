// 子模块共享的内部视图：Svc 是类成员的完整成员表（字段 + 方法签名）。
// 门面在委托时做一次 `this as unknown as Svc` 断言；接口与类保持同签名。
import type { CredentialVault } from "../credentials/vault";
import type { JsonStore } from "../storage/json-store";
import type {
  AccountBundleFile,
  BundleCounts,
  BundleImportResult,
  BundlePreview,
  BundleSecrets,
} from "@shared/accounts-transfer";
import type { FrameInset, ScreenRect } from "../launch/window-focus";
import type { Rect } from "../layout/grid";
import { evaluate } from "../cdp/browser";
import type { BookmarkSourceKind } from "../bookmarks-import";
import type { FillOutcome } from "../cdp/login";
import type { MissingCredentialReason } from "../credentials/vault";
import type { EngineCache, WorkspaceData } from "../processes/registry";
import type { WorkspaceServiceOptions } from "../service";
import type { Flow, FlowDraft } from "@shared/flows";
import { exportCounts, type ImportResult, type WorkspaceExportFile } from "@shared/transfer";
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
  LoginField,
  OriginChangedNotice,
  PasswordOwner,
  ReloginBatchResult,
  ReloginResult,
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

export interface Svc {
  store: JsonStore<WorkspaceData>;
  settingsStore: JsonStore<AppSettings>;
  engineCacheStore: JsonStore<EngineCache>;
  vault: CredentialVault;
  data: WorkspaceData;
  settings: AppSettings;
  engines: Engine[];
  enginesReady: boolean;
  needsOrphanSweep: boolean;
  pendingOriginConfirmation: OriginChangedNotice | undefined;
  maintenanceDone: Promise<void>;
  liveInstances: Map<string, RunningInstance>;
  cleanProfileRetries: Map<string, Promise<void>>;
  placedBounds: Map<string, Rect>;
  pendingIdentityLaunches: Map<string, Promise<LaunchResult>>;
  frameInset: FrameInset | undefined;
  restoreAttempted: boolean;
  readonly options: WorkspaceServiceOptions;

initialize(): Promise<void> ;
startBackgroundMaintenance(): Promise<void> ;
cachedEngines(): Engine[] ;
writeEngineCache(): void ;
get profileRoot(): string ;
get userDataDir(): string ;
settingsSnapshot(): AppSettings ;
scanAvailableEngines(): Promise<Engine[]> ;
enginesSnapshot(): Engine[] ;
addManualEngine(exePath: string): void ;
removeManualEngine(exePath: string): void ;
snapshot(): WorkspaceSnapshot ;
credentialPresence(): CredentialPresence ;
persist(): void ;
emit(): void ;
saveSite(draft: SiteDraft): Promise<Site> ;
deleteSite(id: string): void ;
moveSite(id: string, toIndex: number): void ;
saveIdentity(draft: IdentityDraft, password?: string): Promise<Identity> ;
linkIdentitiesToSite(identityIds: string[], siteId: string): { linked: number } ;
syncDependents(source: Identity): void ;
resolveCredentialSource(draft: IdentityDraft): Identity | undefined ;
detachReference(id: string): Promise<Identity> ;
deleteIdentity(id: string): Promise<void> ;
rebuildIdentityProfile(id: string): Promise<void> ;
presetFor(layoutId: LayoutId): LayoutPreset ;
sanitizeAssignments( layout: LayoutPreset, identityIds: string[], assignments: Record<string, number>, ): Record<string, number> ;
saveView(draft: ViewDraft): View ;
copyViewToSite(sourceViewId: string, targetSiteId: string): ViewCopyResult ;
deleteView(id: string): void ;
moveView(id: string, toIndex: number): void ;
saveFlow(draft: FlowDraft): Flow ;
deleteFlow(id: string): void ;
saveBookmark(draft: BookmarkDraft): Bookmark ;
saveBookmarkFolder(draft: BookmarkFolderDraft): BookmarkFolder ;
isBookmarkFolderDescendant(maybeAncestorId: string, folderId: string): boolean ;
importBookmarksFromSource(source: { kind: BookmarkSourceKind; browser: string; profile: string; file: string; }): Promise<{ bookmarks: number; folders: number; skipped: number }> ;
deleteBookmarkFolder(id: string): { folders: number; bookmarks: number } ;
setBookmarkFavicon(id: string, favicon: string | undefined): Bookmark ;
deleteBookmark(id: string): void ;
deleteBookmarksBulk( bookmarkIds: string[], folderIds: string[], ): { folders: number; bookmarks: number } ;
moveBookmark(id: string, toIndex: number): void ;
moveBookmarkFolder(id: string, toIndex: number): void ;
setViewLayout(viewId: string, layoutId: LayoutId): void ;
setViewSlotAssignments(viewId: string, assignments: Record<string, number>): void ;
retileView(viewId: string): Promise<void> ;
saveLayoutPreset(draft: LayoutPresetDraft): LayoutPreset ;
deleteLayoutPreset(id: LayoutId): void ;
exportWorkspace(passphrase?: string): Promise<{ file: WorkspaceExportFile; counts: ReturnType<typeof exportCounts>; secretsIncluded: boolean; }> ;
importWorkspace(file: WorkspaceExportFile, passphrase?: string): Promise<ImportResult> ;
exportAccounts(input: { siteIds: string[]; identityIds: string[]; passphrase?: string; note?: string; }): Promise<{ file: AccountBundleFile; counts: BundleCounts }> ;
openBundleSecrets(file: AccountBundleFile, passphrase: string): BundleSecrets ;
previewAccountBundle(file: AccountBundleFile): BundlePreview ;
importAccountBundle(file: AccountBundleFile, passphrase?: string): Promise<BundleImportResult> ;
saveSettings(patch: SettingsPatch): AppSettings ;
createProfile(name: string): AppSettings ;
renameProfile(id: string, name: string): AppSettings ;
deleteProfile(id: string): AppSettings ;
defaultProfile(): BrowserProfile ;
setDefaultProfile(id: string): AppSettings ;
mergeableProfiles(): Array<{ id: string; name: string }> ;
profileMergePending(): boolean ;
mergeProfilesToDefault(): AppSettings ;
keepProfiles(): AppSettings ;
adoptDefaultLayout(loaded: AppSettings): AppSettings ;
repairProfiles(loaded: AppSettings): AppSettings ;
setPassword(owner: PasswordOwner, password: string): Promise<void> ;
clearPassword(owner: PasswordOwner): void ;
copyPassword(owner: PasswordOwner): Promise<string | undefined> ;
resolvedPassword(identityId: string): Promise<string | undefined> ;
resolvePasswordDetail(identityId: string): Promise<{ password?: string; source: "identity" | "site" | "missing"; missing?: MissingCredentialReason; }> ;
unlockVault(password: string): boolean ;
lockVault(): void ;
setMasterPassword(password: string): Promise<void> ;
removeMasterPassword(): Promise<void> ;
changeMasterPassword(current: string, next: string): Promise<boolean> ;
guardVaultUnlocked(): void ;
resolveEngine(identity: Identity | undefined, engineId?: string): Engine ;
defaultEngine(): Engine | undefined ;
effectiveAutoSubmit(site: Pick<Site, "autoSubmit">): boolean ;
workArea(): Rect ;
learnFrameInset(instance: RunningInstance): Promise<void> ;
slotBounds(preset: LayoutPreset, area: Rect, index: number): Rect ;
resolveSlotIndex( preset: LayoutPreset, identity: Identity, assignments: Record<string, number>, taken: Set<number>, fallback: number, ): number ;
firstFreeSlotIndex(preset: LayoutPreset): number ;
windowsUntouched(preset: LayoutPreset): Promise<boolean> ;
launchIdentity( identityId: string, pathOverride?: string, engineId?: string, ): Promise<LaunchResult> ;
launchIdentityNow( identityId: string, pathOverride?: string, engineId?: string, ): Promise<LaunchResult> ;
launchView(viewId: string, engineId?: string): Promise<LaunchResult> ;
rememberLaunchedView(viewId: string): void ;
launchIdentities(identityIds: string[], engineId?: string): Promise<LaunchResult> ;
launchGroup( siteFor: (identity: Identity) => Site, members: Identity[], preset: LayoutPreset, assignments: Record<string, number>, pathFor: (identity: Identity) => string | undefined, engineId?: string, ): Promise<LaunchResult> ;
restoreLastView(): Promise<ViewRestoreOutcome> ;
launchViewMember( viewId: string, identityId: string, engineId?: string, ): Promise<LaunchResult> ;
launchCleanSession(siteId?: string, engineId?: string): Promise<LaunchResult> ;
launchProfile( profileId: string, options?: { url?: string; engineId?: string }, ): Promise<LaunchResult> ;
stopInstance(instanceId: string): Promise<void> ;
stopAll(): Promise<void> ;
stopView(viewId: string): Promise<void> ;
watchInstance(instance: RunningInstance, exited: Promise<void>): void ;
forgetExitedInstance(instance: RunningInstance): Promise<void> ;
tileInstances( preset: LayoutPreset, instances: RunningInstance[], slotByInstance?: Map<string, number>, ): Promise<void> ;
disposeCleanProfile(instance: RunningInstance): Promise<void> ;
retryCleanProfile(dir: string): void ;
sweepCleanProfiles(): Promise<void> ;
reapOrphans(): Promise<void> ;
findInstance(identityId: string): RunningInstance | undefined ;
requireSite(identity: Identity): Site ;
checkAuth(identityId: string): Promise<AuthCheckResult> ;
runAuthCheck(identity: Identity): Promise<{ result: AuthCheckResult; changed: boolean; }> ;
checkInOpenWindow( identity: Identity, site: Site, checkPath: string, page: Parameters<typeof evaluate>[0], checkedAt: string, unknown: (detail: string) => { result: AuthCheckResult; changed: boolean }, ): Promise<{ result: AuthCheckResult; changed: boolean }> ;
checkHeadless( identity: Identity, site: Site, checkPath: string, checkedAt: string, unknown: (detail: string) => { result: AuthCheckResult; changed: boolean }, ): Promise<{ result: AuthCheckResult; changed: boolean }> ;
recordStatus( identity: Identity, checkedAt: string, httpStatus: number, envelopeSignedOut: boolean, surface: AuthCheckResult["surface"], ): { result: AuthCheckResult; changed: boolean } ;
checkAllAuth(siteId?: string): Promise<AuthBatchResult> ;
reloginExpired(siteId?: string): Promise<ReloginBatchResult> ;
findInstanceByPid(pid: number): RunningInstance | undefined ;
instanceWindowRect(instanceId: string): Promise<ScreenRect | undefined> ;
focusInstance(instanceId: string): Promise<boolean> ;
fillLogin(identityId: string): Promise<AuthCheckResult> ;
autoFillAfterLaunch( identity: Identity, site: Site, instance: RunningInstance, ): Promise<AutoFillReport> ;
tryFill( identity: Identity, site: Site, page: Parameters<typeof evaluate>[0], ): Promise<FillOutcome> ;
recordSiteOrigin(site: Site, origin: string): void ;
takeOriginNotice(): OriginChangedNotice | undefined ;
acceptSiteOrigin(siteId: string): void ;
scheduleAutoFill(identity: Identity, site: Site, instance: RunningInstance): void ;
shutdown(): Promise<void> ;
findIdentity(id: string): Identity | undefined ;
findSite(id: string | undefined): Site | undefined ;
findSiteByOrigin(origin: string): Site | undefined ;
hasSavedLogin(siteId: string, username: string, tenant?: string): boolean ;
findView(id: string): View | undefined ;
profileDirFor(identityId: string): string | undefined ;
profileDirExists(identityId: string): boolean ;
}
