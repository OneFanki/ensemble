import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import {
  type AccountBundleFile,
  accountBundleCounts,
  accountSecretKey,
  type BundleCounts,
  type BundleImportResult,
  type BundlePreview,
  type BundleSecrets,
  buildAccountBundle,
} from "@shared/accounts-transfer";
import { BUILTIN_PROFILES, DEFAULT_SETTINGS } from "@shared/defaults";
import { EMBEDDED_DEFAULT_PROFILE_ID } from "@shared/embedded";
import { type Flow, type FlowDraft, validateFlow } from "@shared/flows";
import { findLayout, isFreeLayout } from "@shared/layouts";
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  exportCounts,
  type ImportResult,
  type WorkspaceExportFile,
} from "@shared/transfer";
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
  Platform,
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
import { evaluate, navigateAndWait, setWindowBounds } from "./cdp/browser";
import {
  bodyMarksSignedOut,
  buildAuthCheckExpression,
  buildFillExpression,
  type FillOutcome,
  resolveAuthTokenSource,
} from "./cdp/login";
import { createKdfParams, deriveKey, open, seal } from "./credentials/crypto";
import {
  CredentialVault,
  type MissingCredentialReason,
  resolvePassword,
  type SecretBox,
  type VaultFile,
  VaultLockedError,
} from "./credentials/vault";
import { mergeManualEngines, scanEngines } from "./engines";
import { t } from "./i18n/translate";
import { findInstanceByPid } from "./launch/active-instance";
import { cdpRegistry, launchBrowser, stopInstances } from "./launch/browser";
import {
  type HeadlessSession,
  openHeadlessSession,
  supportsHeadlessSession,
} from "./launch/headless";
import {
  activateWindowForPid,
  type FrameInset,
  measureFrameInset,
  type ScreenRect,
  windowRectForPid,
} from "./launch/window-focus";
import {
  computeSlots,
  fullWorkArea,
  inflateRect,
  type Rect,
  singleWindowRect,
} from "./layout/grid";
import { resolveLoginFields } from "./login-fields";
import {
  CLEAN_PROFILE_PREFIX,
  CLEAN_SESSION_SEGMENT,
  PROFILES_SESSION_SEGMENT,
  isCleanProfileDir,
  removeCleanProfiles,
} from "./processes/clean-profiles";
import {
  type EngineCache,
  emptyWorkspace,
  findOwnedBrowserProcesses,
  sanitizeWorkspace,
  type WorkspaceData,
} from "./processes/registry";
import {
  parseChromiumBookmarks,
  parseFirefoxBookmarks,
  type BookmarkImportNode,
  type BookmarkSourceKind,
} from "./bookmarks-import";
import { JsonStore } from "./storage/json-store";
import { joinUrl, safeExternalUrl, sameOrigin } from "./util/url";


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

import { exportWorkspace as exportWorkspaceImpl, importWorkspace as importWorkspaceImpl, exportAccounts as exportAccountsImpl, openBundleSecrets as openBundleSecretsImpl, previewAccountBundle as previewAccountBundleImpl, importAccountBundle as importAccountBundleImpl } from "./service/transfer";
import { presetFor as presetForImpl, sanitizeAssignments as sanitizeAssignmentsImpl, saveView as saveViewImpl, copyViewToSite as copyViewToSiteImpl, deleteView as deleteViewImpl, moveView as moveViewImpl, setViewLayout as setViewLayoutImpl, setViewSlotAssignments as setViewSlotAssignmentsImpl, retileView as retileViewImpl, saveLayoutPreset as saveLayoutPresetImpl, deleteLayoutPreset as deleteLayoutPresetImpl } from "./service/views";
import { saveBookmark as saveBookmarkImpl, saveBookmarkFolder as saveBookmarkFolderImpl, isBookmarkFolderDescendant as isBookmarkFolderDescendantImpl, importBookmarksFromSource as importBookmarksFromSourceImpl, deleteBookmarkFolder as deleteBookmarkFolderImpl, setBookmarkFavicon as setBookmarkFaviconImpl, deleteBookmark as deleteBookmarkImpl, deleteBookmarksBulk as deleteBookmarksBulkImpl, moveBookmark as moveBookmarkImpl, moveBookmarkFolder as moveBookmarkFolderImpl } from "./service/bookmarks";
import { createProfile as createProfileImpl, renameProfile as renameProfileImpl, deleteProfile as deleteProfileImpl, defaultProfile as defaultProfileImpl, setDefaultProfile as setDefaultProfileImpl, mergeableProfiles as mergeableProfilesImpl, profileMergePending as profileMergePendingImpl, mergeProfilesToDefault as mergeProfilesToDefaultImpl, keepProfiles as keepProfilesImpl, adoptDefaultLayout as adoptDefaultLayoutImpl, repairProfiles as repairProfilesImpl } from "./service/profiles";
import { cachedEngines as cachedEnginesImpl, writeEngineCache as writeEngineCacheImpl, scanAvailableEngines as scanAvailableEnginesImpl, enginesSnapshot as enginesSnapshotImpl, addManualEngine as addManualEngineImpl, removeManualEngine as removeManualEngineImpl, resolveEngine as resolveEngineImpl, defaultEngine as defaultEngineImpl, effectiveAutoSubmit as effectiveAutoSubmitImpl, workArea as workAreaImpl, slotBounds as slotBoundsImpl, resolveSlotIndex as resolveSlotIndexImpl, firstFreeSlotIndex as firstFreeSlotIndexImpl, launchIdentity as launchIdentityImpl, launchView as launchViewImpl, rememberLaunchedView as rememberLaunchedViewImpl, launchIdentities as launchIdentitiesImpl, restoreLastView as restoreLastViewImpl, launchViewMember as launchViewMemberImpl, launchCleanSession as launchCleanSessionImpl, launchProfile as launchProfileImpl } from "./service/launch";
import { setPassword as setPasswordImpl, clearPassword as clearPasswordImpl, copyPassword as copyPasswordImpl, resolvedPassword as resolvedPasswordImpl, resolvePasswordDetail as resolvePasswordDetailImpl, unlockVault as unlockVaultImpl, lockVault as lockVaultImpl, setMasterPassword as setMasterPasswordImpl, removeMasterPassword as removeMasterPasswordImpl, changeMasterPassword as changeMasterPasswordImpl, guardVaultUnlocked as guardVaultUnlockedImpl } from "./service/credentials";
import { initialize as initializeImpl, startBackgroundMaintenance as startBackgroundMaintenanceImpl, snapshot as snapshotImpl, credentialPresence as credentialPresenceImpl, persist as persistImpl, emit as emitImpl, shutdown as shutdownImpl } from "./service/lifecycle";
import { saveFlow as saveFlowImpl, deleteFlow as deleteFlowImpl } from "./service/flows";
import { stopInstance as stopInstanceImpl, stopAll as stopAllImpl, stopView as stopViewImpl, watchInstance as watchInstanceImpl, retryCleanProfile as retryCleanProfileImpl, findInstance as findInstanceImpl, requireSite as requireSiteImpl, checkAuth as checkAuthImpl, recordStatus as recordStatusImpl, checkAllAuth as checkAllAuthImpl, reloginExpired as reloginExpiredImpl, findInstanceByPid as findInstanceByPidImpl, instanceWindowRect as instanceWindowRectImpl, focusInstance as focusInstanceImpl, fillLogin as fillLoginImpl, recordSiteOrigin as recordSiteOriginImpl, takeOriginNotice as takeOriginNoticeImpl, acceptSiteOrigin as acceptSiteOriginImpl, scheduleAutoFill as scheduleAutoFillImpl } from "./service/login-state";
import { RELOGIN_SETTLE_MS, trimTrailingSlash, canonicalBookmarkUrl, roundFraction, sanitizeLoginFields, fillWarnings } from "./service/internals";
import { findSiteByOrigin as findSiteByOriginImpl, hasSavedLogin as hasSavedLoginImpl } from "./service/login-state";
import type { Svc } from "./service/helpers";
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
  async initialize(): Promise<void> { return initializeImpl(this as unknown as Svc); }
  async startBackgroundMaintenance(): Promise<void> { return startBackgroundMaintenanceImpl(this as unknown as Svc); }
  private cachedEngines(): Engine[] { return cachedEnginesImpl(this as unknown as Svc); }
  private writeEngineCache(): void { return writeEngineCacheImpl(this as unknown as Svc); }
  get profileRoot(): string {
    return this.options.profileRoot;
  }
  get userDataDir(): string {
    return this.options.userDataDir;
  }
  settingsSnapshot(): AppSettings {
    return { ...this.settings };
  }
  async scanAvailableEngines(): Promise<Engine[]> { return scanAvailableEnginesImpl(this as unknown as Svc); }
  enginesSnapshot(): Engine[] { return enginesSnapshotImpl(this as unknown as Svc); }
  addManualEngine(exePath: string): void { return addManualEngineImpl(this as unknown as Svc, exePath); }
  removeManualEngine(exePath: string): void { return removeManualEngineImpl(this as unknown as Svc, exePath); }
  snapshot(): WorkspaceSnapshot { return snapshotImpl(this as unknown as Svc); }
  credentialPresence(): CredentialPresence { return credentialPresenceImpl(this as unknown as Svc); }
  private persist(): void { return persistImpl(this as unknown as Svc); }
  private emit(): void { return emitImpl(this as unknown as Svc); }
  /**
   * Adds or updates a site, optionally with its default password.
   *
   * The password rides on the draft instead of a follow-up `setPassword` call
   * because a new site has no id to address until it is saved: the dialog would
   * have to save, read the new id back, and save again. One write, and a locked
   * vault fails before anything is stored rather than leaving a site whose
   * password silently did not land.
   *
   * `password` empty means "leave whatever is there"; `clearSitePassword` is the
   * explicit removal. Two separate signals because a blank input field is a
   * common accident, and treating it as "delete the saved password" would lose
   * a secret the user never asked to lose.
   */
  async saveSite(draft: SiteDraft): Promise<Site> {
    const now = new Date().toISOString();
    const password = typeof draft.password === "string" ? draft.password : "";
    // Checked up front: writing the site and then failing on the vault would
    // leave the dialog reporting an error for a site that now exists.
    if (password || draft.clearSitePassword) this.guardVaultUnlocked();

    let site: Site;
    if (draft.id) {
      const existing = this.data.sites.find((item) => item.id === draft.id);
      if (!existing) throw new Error(t("error.siteMissing"));
      Object.assign(existing, {
        name: draft.name,
        baseUrl: trimTrailingSlash(draft.baseUrl),
        loginPath: draft.loginPath,
        authCheckPath: draft.authCheckPath,
        authCheckSignedOut: draft.authCheckSignedOut,
        authTokenKey: draft.authTokenKey,
        authTokenHeader: draft.authTokenHeader,
        autoSubmit: draft.autoSubmit,
        updatedAt: now,
      });
      site = existing;
    } else {
      site = {
        id: randomUUID(),
        name: draft.name,
        baseUrl: trimTrailingSlash(draft.baseUrl),
        loginPath: draft.loginPath,
        authCheckPath: draft.authCheckPath,
        authCheckSignedOut: draft.authCheckSignedOut,
        authTokenKey: draft.authTokenKey,
        authTokenHeader: draft.authTokenHeader,
        autoSubmit: draft.autoSubmit,
        createdAt: now,
        updatedAt: now,
      };
      this.data.sites.push(site);
    }
    // Only what the user actually did. An empty input and an unfelt checkbox
    // both mean "leave the stored password alone".
    if (password) await this.vault.set({ kind: "site", id: site.id }, password);
    else if (draft.clearSitePassword) this.vault.clear({ kind: "site", id: site.id });

    this.persist();
    return site;
  }
  deleteSite(id: string): void {
    const identityIds = this.data.identities
      .filter((identity) => identity.siteId === id)
      .map((identity) => identity.id);
    for (const instance of [...this.liveInstances.values()]) {
      if (instance.siteId === id) {
        void this.stopInstance(instance.id);
      }
    }
    const removedViewIds = new Set(
      this.data.views.filter((view) => view.siteId === id).map((view) => view.id),
    );
    this.data.sites = this.data.sites.filter((item) => item.id !== id);
    this.data.identities = this.data.identities.filter((item) => item.siteId !== id);
    this.data.views = this.data.views.filter((item) => item.siteId !== id);
    // A flow is a sequence of steps against one site's UI; without the site it
    // has nowhere to run, so it goes with it rather than lingering as an entry
    // that can only fail.
    this.data.flows = this.data.flows.filter((item) => item.siteId !== id);
    for (const identityId of identityIds) {
      this.vault.clear({ kind: "identity", id: identityId });
    }
    this.vault.clearSite(id);
    if (this.settings.lastViewId && removedViewIds.has(this.settings.lastViewId)) {
      delete this.settings.lastViewId;
      this.settingsStore.write(this.settings);
    }
    this.persist();
  }
  /**
   * Moves a site within the list.
   *
   * The array order is the only order: sites are grouped by tag in the UI, and
   * the same global order decides the order inside every group (and the order
   * of the site groups on the identity and flow pages). Moving a site into
   * another tag group is an edit of the site's tags, not a reorder, so it stays
   * in the site dialog.
   */
  moveSite(id: string, toIndex: number): void {
    const from = this.data.sites.findIndex((site) => site.id === id);
    if (from < 0) throw new Error(t("error.siteMissing"));
    const [moved] = this.data.sites.splice(from, 1);
    if (!moved) return;
    const target = Math.max(0, Math.min(this.data.sites.length, Math.trunc(toIndex)));
    this.data.sites.splice(target, 0, moved);
    this.persist();
  }

  // ---------- identities ----------
  async saveIdentity(draft: IdentityDraft, password?: string): Promise<Identity> {
    const site = this.data.sites.find((item) => item.id === draft.siteId);
    if (!site) throw new Error(t("error.siteMissing"));
    const now = new Date().toISOString();
    // A reference reuses the source wholesale, so validate it before writing
    // anything: pointing at a missing or second-hand reference would produce an
    // identity that cannot log in and gives no clue why.
    const source = this.resolveCredentialSource(draft);

    let identity: Identity;
    if (draft.id) {
      const existing = this.data.identities.find((item) => item.id === draft.id);
      if (!existing) throw new Error(t("error.identityMissing"));
      // An identity other identities point at cannot become a reference itself:
      // that would create a chain, and chains are deliberately not supported.
      if (source && this.data.identities.some((item) => item.credentialFrom === existing.id)) {
        throw new Error(t("error.referenceHasDependents"));
      }
      Object.assign(existing, {
        // Without this line the dialog's site picker did nothing on an existing
        // account: every other field was written, so the form reported success
        // while the account stayed where it was.
        siteId: draft.siteId,
        name: source ? source.name : draft.name,
        username: source ? source.username : draft.username,
        role: source ? source.role : draft.role,
        color: source ? source.color : draft.color,
        engineId: draft.engineId,
        startPath: draft.startPath,
        passwordMode: draft.passwordMode,
        credentialFrom: draft.passwordMode === "reference" ? draft.credentialFrom : undefined,
        // Extra login fields belong to the account, so they never follow a reference.
        extraFields: sanitizeLoginFields(draft.extraFields),
        note: source ? source.note : draft.note,
        updatedAt: now,
      });
      identity = existing;
    } else {
      identity = {
        id: randomUUID(),
        siteId: draft.siteId,
        name: source ? source.name : draft.name,
        username: source ? source.username : draft.username,
        role: source ? source.role : draft.role,
        color: source ? source.color : draft.color,
        engineId: draft.engineId,
        startPath: draft.startPath,
        passwordMode: draft.passwordMode,
        ...(draft.passwordMode === "reference" && draft.credentialFrom
          ? { credentialFrom: draft.credentialFrom }
          : {}),
        extraFields: sanitizeLoginFields(draft.extraFields),
        note: source ? source.note : draft.note,
        status: "unknown",
        createdAt: now,
        updatedAt: now,
      };
      this.data.identities.push(identity);
    }

    if (password) {
      await this.vault.set({ kind: "identity", id: identity.id }, password);
    }
    if (draft.passwordMode === "inherit") {
      this.vault.clear({ kind: "identity", id: identity.id });
    }
    // A reference is "exactly the same account", so editing the source has to
    // reach everyone pointing at it. Without this the copied fields drift and the
    // UI cannot explain why two identities that share a login show different names.
    if (identity.passwordMode !== "reference") this.syncDependents(identity);
    this.persist();
    return identity;
  }
  /**
   * Points a set of accounts at one site.
   *
   * Two jobs, one method: accounts whose site was lost (see the identity type's
   * `siteId` note) get a home again, and moving accounts between sites is the
   * same write. Nothing else about the account changes — credentials, extra
   * fields and tags are the account's own.
   *
   * The external-browser profile lives under `<root>/<siteId>/<id>`, so a moved
   * account starts a fresh profile there. That is acceptable for the re-link
   * case this exists for (an unlinked account could never launch at all); the
   * built-in surface keeps its session, because its partition is keyed by the
   * account id.
   */
  linkIdentitiesToSite(identityIds: string[], siteId: string): { linked: number } {
    const site = this.data.sites.find((item) => item.id === siteId);
    if (!site) throw new Error(t("error.siteMissing"));
    const wanted = new Set(identityIds.map(String));
    const now = new Date().toISOString();
    let linked = 0;
    for (const identity of this.data.identities) {
      if (!wanted.has(identity.id) || identity.siteId === site.id) continue;
      identity.siteId = site.id;
      identity.updatedAt = now;
      linked += 1;
    }
    if (linked > 0) this.persist();
    return { linked };
  }
  /** Copies the synced fields of a reference source onto everyone referencing it. */
  private syncDependents(source: Identity): void {
    for (const dependent of this.data.identities) {
      if (dependent.credentialFrom !== source.id) continue;
      dependent.name = source.name;
      dependent.username = source.username;
      dependent.role = source.role;
      dependent.color = source.color;
      dependent.note = source.note;
      dependent.updatedAt = source.updatedAt;
    }
  }
  /**
   * Validates and returns the identity a reference points at.
   *
   * Returns undefined for non-reference modes. A reference must name an existing
   * identity that is not itself a reference, and may not point at itself.
   */
  private resolveCredentialSource(draft: IdentityDraft): Identity | undefined {
    if (draft.passwordMode !== "reference") return undefined;
    const sourceId = draft.credentialFrom;
    if (!sourceId) throw new Error(t("error.referenceMissing"));
    if (sourceId === draft.id) throw new Error(t("error.referenceSelf"));
    const source = this.data.identities.find((item) => item.id === sourceId);
    if (!source) throw new Error(t("error.referenceMissing"));
    if (source.passwordMode === "reference") throw new Error(t("error.referenceChain"));
    return source;
  }
  /**
   * Turns a reference into an independent copy.
   *
   * The resolved password is written as the identity's own `custom` credential, so
   * detaching can never fall back to the site default and silently change which
   * password is used. Synced display fields keep their current values.
   */
  async detachReference(id: string): Promise<Identity> {
    const identity = this.data.identities.find((item) => item.id === id);
    if (!identity) throw new Error(t("error.identityMissing"));
    if (identity.passwordMode !== "reference") return identity;
    const resolved = await resolvePassword(this.vault, identity, identity.siteId, this.data.identities);
    if (!resolved.password) throw new Error(t("error.referenceMissing"));
    await this.vault.set({ kind: "identity", id: identity.id }, resolved.password);
    identity.passwordMode = "custom";
    identity.credentialFrom = undefined;
    identity.updatedAt = new Date().toISOString();
    this.persist();
    return identity;
  }
  async deleteIdentity(id: string): Promise<void> {
    for (const instance of [...this.liveInstances.values()]) {
      if (instance.identityId === id) void this.stopInstance(instance.id);
    }
    // Identities referencing this one would otherwise have no way to log in and
    // no visible reason why. Materialise the resolved password into each of them
    // before the source disappears.
    const dependents = this.data.identities.filter((item) => item.credentialFrom === id);
    const resolved = await resolvePassword(
      this.vault,
      { id, passwordMode: "custom" },
      "",
      this.data.identities,
    );
    for (const dependent of dependents) {
      if (resolved.password) {
        await this.vault.set({ kind: "identity", id: dependent.id }, resolved.password);
        dependent.passwordMode = "custom";
      } else {
        dependent.passwordMode = "inherit";
      }
      dependent.credentialFrom = undefined;
      dependent.updatedAt = new Date().toISOString();
    }
    this.data.identities = this.data.identities.filter((item) => item.id !== id);
    for (const view of this.data.views) {
      view.identityIds = view.identityIds.filter((identityId) => identityId !== id);
      delete view.slotAssignments[id];
      delete view.paths[id];
    }
    this.data.views = this.data.views.filter((view) => view.identityIds.length > 0);
    this.vault.clear({ kind: "identity", id });
    this.persist();
  }
  /**
   * Drops the browser profile directory for one identity. Useful when a profile was
   * polluted before sync was disabled, or when the site's own state got corrupted.
   * Credentials stored in the vault are kept; only browser-side state is removed.
   */
  async rebuildIdentityProfile(id: string): Promise<void> {
    const identity = this.data.identities.find((item) => item.id === id);
    if (!identity) throw new Error(t("error.identityMissing"));

    const running = [...this.liveInstances.values()].find((instance) => instance.identityId === id);
    if (running) {
      await this.stopInstance(running.id);
    }

    const dir = this.profileDirFor(id);
    if (dir) await rm(dir, { recursive: true, force: true });

    identity.status = "unknown";
    identity.lastCheckedAt = undefined;
    identity.updatedAt = new Date().toISOString();
    this.persist();
  }

  // ---------- views ----------
  private presetFor(layoutId: LayoutId): LayoutPreset { return presetForImpl(this as unknown as Svc, layoutId); }
  private sanitizeAssignments( layout: LayoutPreset, identityIds: string[], assignments: Record<string, number>, ): Record<string, number> { return sanitizeAssignmentsImpl(this as unknown as Svc, layout, identityIds, assignments); }
  saveView(draft: ViewDraft): View { return saveViewImpl(this as unknown as Svc, draft); }
  copyViewToSite(sourceViewId: string, targetSiteId: string): ViewCopyResult { return copyViewToSiteImpl(this as unknown as Svc, sourceViewId, targetSiteId); }
  deleteView(id: string): void { return deleteViewImpl(this as unknown as Svc, id); }
  moveView(id: string, toIndex: number): void { return moveViewImpl(this as unknown as Svc, id, toIndex); }
  saveFlow(draft: FlowDraft): Flow { return saveFlowImpl(this as unknown as Svc, draft); }
  deleteFlow(id: string): void { return deleteFlowImpl(this as unknown as Svc, id); }
  saveBookmark(draft: BookmarkDraft): Bookmark { return saveBookmarkImpl(this as unknown as Svc, draft); }
  saveBookmarkFolder(draft: BookmarkFolderDraft): BookmarkFolder { return saveBookmarkFolderImpl(this as unknown as Svc, draft); }
  private isBookmarkFolderDescendant(maybeAncestorId: string, folderId: string): boolean { return isBookmarkFolderDescendantImpl(this as unknown as Svc, maybeAncestorId, folderId); }
  async importBookmarksFromSource(source: { kind: BookmarkSourceKind; browser: string; profile: string; file: string; }): Promise<{ bookmarks: number; folders: number; skipped: number }> { return importBookmarksFromSourceImpl(this as unknown as Svc, source); }
  deleteBookmarkFolder(id: string): { folders: number; bookmarks: number } { return deleteBookmarkFolderImpl(this as unknown as Svc, id); }
  setBookmarkFavicon(id: string, favicon: string | undefined): Bookmark { return setBookmarkFaviconImpl(this as unknown as Svc, id, favicon); }
  deleteBookmark(id: string): void { return deleteBookmarkImpl(this as unknown as Svc, id); }
  deleteBookmarksBulk( bookmarkIds: string[], folderIds: string[], ): { folders: number; bookmarks: number } { return deleteBookmarksBulkImpl(this as unknown as Svc, bookmarkIds, folderIds); }
  moveBookmark(id: string, toIndex: number): void { return moveBookmarkImpl(this as unknown as Svc, id, toIndex); }
  moveBookmarkFolder(id: string, toIndex: number): void { return moveBookmarkFolderImpl(this as unknown as Svc, id, toIndex); }
  setViewLayout(viewId: string, layoutId: LayoutId): void { return setViewLayoutImpl(this as unknown as Svc, viewId, layoutId); }
  setViewSlotAssignments(viewId: string, assignments: Record<string, number>): void { return setViewSlotAssignmentsImpl(this as unknown as Svc, viewId, assignments); }
  async retileView(viewId: string): Promise<void> { return retileViewImpl(this as unknown as Svc, viewId); }
  saveLayoutPreset(draft: LayoutPresetDraft): LayoutPreset { return saveLayoutPresetImpl(this as unknown as Svc, draft); }
  deleteLayoutPreset(id: LayoutId): void { return deleteLayoutPresetImpl(this as unknown as Svc, id); }
  async exportWorkspace(passphrase?: string): Promise<{ file: WorkspaceExportFile; counts: ReturnType<typeof exportCounts>; secretsIncluded: boolean; }> { return exportWorkspaceImpl(this as unknown as Svc, passphrase); }
  async importWorkspace(file: WorkspaceExportFile, passphrase?: string): Promise<ImportResult> { return importWorkspaceImpl(this as unknown as Svc, file, passphrase); }
  async exportAccounts(input: { siteIds: string[]; identityIds: string[]; passphrase?: string; note?: string; }): Promise<{ file: AccountBundleFile; counts: BundleCounts }> { return exportAccountsImpl(this as unknown as Svc, input); }
  private openBundleSecrets(file: AccountBundleFile, passphrase: string): BundleSecrets { return openBundleSecretsImpl(this as unknown as Svc, file, passphrase); }
  previewAccountBundle(file: AccountBundleFile): BundlePreview { return previewAccountBundleImpl(this as unknown as Svc, file); }
  async importAccountBundle(file: AccountBundleFile, passphrase?: string): Promise<BundleImportResult> { return importAccountBundleImpl(this as unknown as Svc, file, passphrase); }
  saveSettings(patch: SettingsPatch): AppSettings {
    // Choosing a layout is what makes it the user's choice, so the load-time
    // default-adoption below stops overriding it.
    const withIntent = patch.layout ? { ...patch, layoutExplicit: true } : patch;
    this.settings = { ...this.settings, ...withIntent };
    this.settingsStore.write(this.settings);
    this.emit();
    return this.settingsSnapshot();
  }

  // ---------- profiles ----------
  createProfile(name: string): AppSettings { return createProfileImpl(this as unknown as Svc, name); }
  renameProfile(id: string, name: string): AppSettings { return renameProfileImpl(this as unknown as Svc, id, name); }
  deleteProfile(id: string): AppSettings { return deleteProfileImpl(this as unknown as Svc, id); }
  defaultProfile(): BrowserProfile { return defaultProfileImpl(this as unknown as Svc); }
  setDefaultProfile(id: string): AppSettings { return setDefaultProfileImpl(this as unknown as Svc, id); }
  mergeableProfiles(): Array<{ id: string; name: string }> { return mergeableProfilesImpl(this as unknown as Svc); }
  profileMergePending(): boolean { return profileMergePendingImpl(this as unknown as Svc); }
  mergeProfilesToDefault(): AppSettings { return mergeProfilesToDefaultImpl(this as unknown as Svc); }
  keepProfiles(): AppSettings { return keepProfilesImpl(this as unknown as Svc); }
  private adoptDefaultLayout(loaded: AppSettings): AppSettings { return adoptDefaultLayoutImpl(this as unknown as Svc, loaded); }
  private repairProfiles(loaded: AppSettings): AppSettings { return repairProfilesImpl(this as unknown as Svc, loaded); }
  async setPassword(owner: PasswordOwner, password: string): Promise<void> { return setPasswordImpl(this as unknown as Svc, owner, password); }
  clearPassword(owner: PasswordOwner): void { return clearPasswordImpl(this as unknown as Svc, owner); }
  async copyPassword(owner: PasswordOwner): Promise<string | undefined> { return copyPasswordImpl(this as unknown as Svc, owner); }
  async resolvedPassword(identityId: string): Promise<string | undefined> { return resolvedPasswordImpl(this as unknown as Svc, identityId); }
  async resolvePasswordDetail(identityId: string): Promise<{ password?: string; source: "identity" | "site" | "missing"; missing?: MissingCredentialReason; }> { return resolvePasswordDetailImpl(this as unknown as Svc, identityId); }
  unlockVault(password: string): boolean { return unlockVaultImpl(this as unknown as Svc, password); }
  lockVault(): void { return lockVaultImpl(this as unknown as Svc); }
  async setMasterPassword(password: string): Promise<void> { return setMasterPasswordImpl(this as unknown as Svc, password); }
  async removeMasterPassword(): Promise<void> { return removeMasterPasswordImpl(this as unknown as Svc); }
  async changeMasterPassword(current: string, next: string): Promise<boolean> { return changeMasterPasswordImpl(this as unknown as Svc, current, next); }
  private guardVaultUnlocked(): void { return guardVaultUnlockedImpl(this as unknown as Svc); }
  private resolveEngine(identity: Identity | undefined, engineId?: string): Engine { return resolveEngineImpl(this as unknown as Svc, identity, engineId); }
  defaultEngine(): Engine | undefined { return defaultEngineImpl(this as unknown as Svc); }
  effectiveAutoSubmit(site: Pick<Site, "autoSubmit">): boolean { return effectiveAutoSubmitImpl(this as unknown as Svc, site); }
  private workArea(): Rect { return workAreaImpl(this as unknown as Svc); }
  /**
   * Learns the transparent window border once, from a window that is already
   * open. Before this runs, slots use the raw rectangles: the first window of a
   * session opens centred anyway, and the retile after this finishes corrects it.
   */
  private async learnFrameInset(instance: RunningInstance): Promise<void> {
    if (this.frameInset) return;
    if (instance.mode !== "cdp") return;
    try {
      this.frameInset = await measureFrameInset(instance.pid);
    } catch {
      // Unmeasurable frames are treated as zero: windows may keep a small gap,
      // which is cosmetic and never breaks placement.
    }
  }
  private slotBounds(preset: LayoutPreset, area: Rect, index: number): Rect { return slotBoundsImpl(this as unknown as Svc, preset, area, index); }
  private resolveSlotIndex( preset: LayoutPreset, identity: Identity, assignments: Record<string, number>, taken: Set<number>, fallback: number, ): number { return resolveSlotIndexImpl(this as unknown as Svc, preset, identity, assignments, taken, fallback); }
  private firstFreeSlotIndex(preset: LayoutPreset): number { return firstFreeSlotIndexImpl(this as unknown as Svc, preset); }
  /**
   * True when every window of this preset still sits exactly where the layout
   * put it. Windows the user has since moved, resized, maximized or minimized
   * count as theirs: opening one more window (or a clean session) must not
   * undo that work.
   */
  private async windowsUntouched(preset: LayoutPreset): Promise<boolean> {
    const candidates = [...this.liveInstances.values()].filter(
      (instance) =>
        instance.mode === "cdp" &&
        instance.targetId &&
        instance.layoutId === preset.id &&
        this.placedBounds.has(instance.id),
    );
    for (const instance of candidates) {
      const expected = this.placedBounds.get(instance.id);
      const entry = cdpRegistry.get(instance.id);
      if (!expected || !entry || !instance.targetId) continue;
      try {
        const info = await entry.browser.send<{
          bounds: {
            left: number;
            top: number;
            width: number;
            height: number;
            windowState?: string;
          };
        }>("Browser.getWindowForTarget", { targetId: instance.targetId });
        if (info.bounds.windowState && info.bounds.windowState !== "normal") return false;
        const moved =
          Math.abs(info.bounds.left - expected.x) > 2 ||
          Math.abs(info.bounds.top - expected.y) > 2 ||
          Math.abs(info.bounds.width - expected.width) > 2 ||
          Math.abs(info.bounds.height - expected.height) > 2;
        if (moved) return false;
      } catch {
        // A window that cannot be queried is most likely gone; leave it alone.
        return false;
      }
    }
    return true;
  }
  async launchIdentity( identityId: string, pathOverride?: string, engineId?: string, ): Promise<LaunchResult> { return launchIdentityImpl(this as unknown as Svc, identityId, pathOverride, engineId); }
  private async launchIdentityNow(
    identityId: string,
    pathOverride?: string,
    engineId?: string,
  ): Promise<LaunchResult> {
    const identity = this.data.identities.find((item) => item.id === identityId);
    if (!identity) throw new Error(t("error.identityMissing"));
    const site = this.data.sites.find((item) => item.id === identity.siteId);
    if (!site) throw new Error(t("error.siteMissing"));
    const engine = this.resolveEngine(identity, engineId);

    const running = [...this.liveInstances.values()].find(
      (instance) => instance.identityId === identityId,
    );
    if (running) {
      return { instance: running, identities: [identity] };
    }

    const startUrl = joinUrl(
      site.baseUrl,
      pathOverride ?? identity.startPath ?? site.loginPath ?? "/",
    );
    const area = this.workArea();
    const preset = this.presetFor(this.settings.layout);
    const slotIndex = this.liveInstances.size === 0 ? 0 : this.firstFreeSlotIndex(preset);
    // The first window is the one being worked in, so it opens centered and
    // large; later windows follow the configured preset.
    const bounds =
      this.liveInstances.size === 0
        ? singleWindowRect(area)
        : this.slotBounds(preset, area, slotIndex);
    // Decide before opening anything: if the user already moved or resized one
    // of this layout's windows, adding another must leave all of them alone.
    const canRetile = await this.windowsUntouched(preset);

    const outcome = await launchBrowser({
      siteId: site.id,
      profileRoot: this.options.profileRoot,
      engine,
      profileKey: identity.id,
      startUrl,
      windowBounds: bounds,
      label: identity.name,
      identityId: identity.id,
      instanceId: randomUUID(),
    });
    outcome.instance.layoutId = preset.id;
    outcome.instance.slotIndex = slotIndex;

    this.liveInstances.set(outcome.instance.id, outcome.instance);
    this.watchInstance(outcome.instance, outcome.exited);
    this.persist();
    this.scheduleAutoFill(identity, site, outcome.instance);
    await this.learnFrameInset(outcome.instance);
    this.placedBounds.set(outcome.instance.id, bounds);
    if (canRetile) await this.tileInstances(preset, [...this.liveInstances.values()]);
    return { instance: outcome.instance, identities: [identity] };
  }
  async launchView(viewId: string, engineId?: string): Promise<LaunchResult> { return launchViewImpl(this as unknown as Svc, viewId, engineId); }
  rememberLaunchedView(viewId: string): void { return rememberLaunchedViewImpl(this as unknown as Svc, viewId); }
  async launchIdentities(identityIds: string[], engineId?: string): Promise<LaunchResult> { return launchIdentitiesImpl(this as unknown as Svc, identityIds, engineId); }
  /**
   * Opens a set of windows into one layout.
   *
   * Already-running identities are reused rather than relaunched, and a failure
   * halfway rolls back only the windows this call opened, so the screen never
   * ends up with a half-applied layout.
   */
  private async launchGroup(
    siteFor: (identity: Identity) => Site,
    members: Identity[],
    preset: LayoutPreset,
    assignments: Record<string, number>,
    pathFor: (identity: Identity) => string | undefined,
    engineId?: string,
  ): Promise<LaunchResult> {
    const area = this.workArea();
    const launched: RunningInstance[] = [];
    const startedHere: RunningInstance[] = [];
    const takenSlots = new Set<number>();
    const slotByInstance = new Map<string, number>();

    try {
      for (const [index, identity] of members.entries()) {
        const slotIndex = this.resolveSlotIndex(preset, identity, assignments, takenSlots, index);
        takenSlots.add(slotIndex);

        const running = [...this.liveInstances.values()].find(
          (instance) => instance.identityId === identity.id,
        );
        if (running) {
          launched.push(running);
          slotByInstance.set(running.id, slotIndex);
          running.layoutId = preset.id;
          running.slotIndex = slotIndex;
          continue;
        }
        // Each member opens against its own site, so a cross-site view gets the
        // right engine, base URL and default password per window.
        const site = siteFor(identity);
        const engine = this.resolveEngine(identity, engineId);
        const startUrl = joinUrl(
          site.baseUrl,
          pathFor(identity) ?? identity.startPath ?? site.loginPath ?? "/",
        );
        const outcome = await launchBrowser({
          siteId: site.id,
          profileRoot: this.options.profileRoot,
          engine,
          profileKey: identity.id,
          startUrl,
          windowBounds: this.slotBounds(preset, area, slotIndex),
          label: identity.name,
          identityId: identity.id,
          instanceId: randomUUID(),
        });
        outcome.instance.layoutId = preset.id;
        outcome.instance.slotIndex = slotIndex;
        this.liveInstances.set(outcome.instance.id, outcome.instance);
        this.watchInstance(outcome.instance, outcome.exited);
        launched.push(outcome.instance);
        startedHere.push(outcome.instance);
        slotByInstance.set(outcome.instance.id, slotIndex);
        this.scheduleAutoFill(identity, site, outcome.instance);
        // The first window of the session also tells us the real frame inset;
        // the retile at the end of the loop then applies it to every window.
        await this.learnFrameInset(outcome.instance);
        if (this.settings.launchIntervalMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, this.settings.launchIntervalMs));
        }
      }
    } catch (error) {
      // A group is all-or-nothing for the windows it opened itself, so a partial
      // failure does not leave a confusing half-launched ensemble behind.
      if (startedHere.length > 0) {
        await stopInstances(startedHere);
        for (const instance of startedHere) this.liveInstances.delete(instance.id);
        this.persist();
      }
      throw error;
    }

    this.persist();
    // Only this group's windows are rearranged; unrelated instances keep their
    // position, which matters when several groups run side by side.
    const groupInstances = launched.filter((instance) => this.liveInstances.has(instance.id));
    await this.tileInstances(preset, groupInstances, slotByInstance);
    return { instance: launched[0] as RunningInstance, identities: members };
  }
  async restoreLastView(): Promise<ViewRestoreOutcome> { return restoreLastViewImpl(this as unknown as Svc); }
  async launchViewMember( viewId: string, identityId: string, engineId?: string, ): Promise<LaunchResult> { return launchViewMemberImpl(this as unknown as Svc, viewId, identityId, engineId); }
  async launchCleanSession(siteId?: string, engineId?: string): Promise<LaunchResult> { return launchCleanSessionImpl(this as unknown as Svc, siteId, engineId); }
  async launchProfile( profileId: string, options?: { url?: string; engineId?: string }, ): Promise<LaunchResult> { return launchProfileImpl(this as unknown as Svc, profileId, options); }
  async stopInstance(instanceId: string): Promise<void> { return stopInstanceImpl(this as unknown as Svc, instanceId); }
  async stopAll(): Promise<void> { return stopAllImpl(this as unknown as Svc); }
  async stopView(viewId: string): Promise<void> { return stopViewImpl(this as unknown as Svc, viewId); }
  private watchInstance(instance: RunningInstance, exited: Promise<void>): void { return watchInstanceImpl(this as unknown as Svc, instance, exited); }
  private async forgetExitedInstance(instance: RunningInstance): Promise<void> {
    // A stop triggered from the UI deletes the entry itself; this path must not
    // then resurrect, re-dispose or double-persist anything.
    if (!this.liveInstances.has(instance.id)) return;
    this.liveInstances.delete(instance.id);
    this.placedBounds.delete(instance.id);
    cdpRegistry.delete(instance.id);
    await this.disposeCleanProfile(instance);
    this.persist();
  }
  /**
   * Re-applies a preset to the windows it belongs to. Launching a second identity
   * used to leave the first one centered and overlapping the newcomer; tiling on
   * each launch keeps the layout matching what the picker promises. Failures are
   * ignored per window: Wayland compositors may refuse absolute placement, and a
   * window that moved nowhere is still usable.
   *
   * `slotByInstance` carries the slots resolved for a view: without it the index
   * of the launch order would silently overwrite drag-and-drop assignments.
   */
  private async tileInstances(
    preset: LayoutPreset,
    instances: RunningInstance[],
    slotByInstance?: Map<string, number>,
  ): Promise<void> {
    const movable = instances.filter(
      (instance) =>
        instance.mode === "cdp" &&
        instance.targetId &&
        (instance.layoutId === undefined || instance.layoutId === preset.id),
    );
    if (movable.length < 2) return;

    await Promise.all(
      movable.map(async (instance, index) => {
        const entry = cdpRegistry.get(instance.id);
        const targetId = instance.targetId;
        if (!entry || !targetId) return;
        const slotIndex = slotByInstance?.get(instance.id) ?? instance.slotIndex ?? index;
        const bounds = this.slotBounds(preset, this.workArea(), slotIndex);
        await setWindowBounds(entry.browser, targetId, bounds).catch(() => {});
        this.placedBounds.set(instance.id, bounds);
      }),
    );
  }
  /**
   * A clean session promises to leave nothing behind, so its profile directory is
   * dropped once the browser is gone. A locked file must not abort shutdown.
   *
   * `rm` retries with exponential backoff, so a generous maxRetries can block for
   * seconds when Chromium is still flushing. Bound the first attempt to roughly a
   * third of a second: the common case is still covered inline, and a directory
   * that stays locked moves to the background retry instead of stalling the
   * window close or being abandoned until the next startup sweep.
   */
  private async disposeCleanProfile(instance: RunningInstance): Promise<void> {
    if (!instance.clean) return;
    if (!isCleanProfileDir(instance.profileDir)) return;
    const dir = instance.profileDir;
    try {
      await rm(dir, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
    } catch {
      this.retryCleanProfile(dir);
    }
  }
  private retryCleanProfile(dir: string): void { return retryCleanProfileImpl(this as unknown as Svc, dir); }
  /**
   * Removes clean-session directories left behind by a crash or a forced kill.
   * Only runs at startup, before this process has launched any browser of its
   * own, so nothing here can belong to a live window.
   */
  private async sweepCleanProfiles(): Promise<void> {
    // Flatpak and Snap engines keep profiles outside profileRoot.
    const roots = [this.options.profileRoot];
    for (const engine of this.engines) {
      if (engine.profileBase) roots.push(engine.profileBase);
    }
    await removeCleanProfiles(roots);
  }
  private async reapOrphans(): Promise<void> {
    const owned = await findOwnedBrowserProcesses(this.options.profileRoot);
    for (const entry of owned) {
      try {
        if (process.platform === "win32") {
          const { execFile } = await import("node:child_process");
          execFile("taskkill", ["/PID", String(entry.pid), "/T", "/F"], () => {});
        } else {
          process.kill(entry.pid, "SIGKILL");
        }
      } catch {
        // The process may have exited between listing and killing.
      }
    }
  }

  // ---------- login state ----------
  private findInstance(identityId: string): RunningInstance | undefined { return findInstanceImpl(this as unknown as Svc, identityId); }
  private requireSite(identity: Identity): Site { return requireSiteImpl(this as unknown as Svc, identity); }
  async checkAuth(identityId: string): Promise<AuthCheckResult> { return checkAuthImpl(this as unknown as Svc, identityId); }
  /**
   * Inspects one identity without persisting. Batch checks touch workspace.json
   * once at the end instead of once per identity, which matters for a view of
   * eight windows.
   */
  private async runAuthCheck(identity: Identity): Promise<{
    result: AuthCheckResult;
    changed: boolean;
  }> {
    const checkedAt = new Date().toISOString();
    const unknown = (detail: string): { result: AuthCheckResult; changed: boolean } => ({
      result: { identityId: identity.id, status: "unknown", checkedAt, detail },
      changed: false,
    });

    const site = this.data.sites.find((item) => item.id === identity.siteId);
    if (!site) return unknown(t("error.siteMissing"));
    const checkPath = site.authCheckPath;
    if (!checkPath) return unknown(t("auth.noCheckPath"));

    // 内置浏览器里开着这个账号的页面：就地检测，看的是 AI 实际在用的那套登录状态。
    if (this.options.embeddedAuthProbe) {
      const probed = await this.options.embeddedAuthProbe(identity.id, site);
      if (probed === "unavailable") return unknown(t("auth.embeddedUnavailable"));
      if (probed) {
        return this.recordStatus(
          identity,
          checkedAt,
          probed.httpStatus,
          probed.signedOut,
          "embedded",
        );
      }
    }

    const instance = this.findInstance(identity.id);
    if (instance) {
      const entry = cdpRegistry.get(instance.id);
      if (!entry) return unknown(t("auth.noCdp"));
      return this.checkInOpenWindow(identity, site, checkPath, entry.page, checkedAt, unknown);
    }

    // No window: run the same check in a temporary headless session over this
    // identity's own profile. This is the case the feature exists for — the user
    // should not have to open eight windows to learn that two of them expired.
    if (this.options.headlessAuthCheck === false) return unknown(t("auth.notRunning"));
    return this.checkHeadless(identity, site, checkPath, checkedAt, unknown);
  }
  /** Reads the verdict from a page that is already open in a visible window. */
  private async checkInOpenWindow(
    identity: Identity,
    site: Site,
    checkPath: string,
    page: Parameters<typeof evaluate>[0],
    checkedAt: string,
    unknown: (detail: string) => { result: AuthCheckResult; changed: boolean },
  ): Promise<{ result: AuthCheckResult; changed: boolean }> {
    try {
      const location = await evaluate<string>(page, "location.href");
      if (!sameOrigin(location, site.baseUrl)) return unknown(t("auth.crossOrigin"));
      const result = await evaluate<{ status: number; ok: boolean; url: string; body?: string }>(
        page,
        buildAuthCheckExpression(checkPath, resolveAuthTokenSource(site)),
        { awaitPromise: true },
      );
      return this.recordStatus(
        identity,
        checkedAt,
        result.status,
        bodyMarksSignedOut(result.body, site.authCheckSignedOut),
        "external",
      );
    } catch (error) {
      return unknown((error as Error).message);
    }
  }
  /**
   * Opens a windowless session over the identity's profile, asks the check
   * endpoint, and closes it again. The window is never shown, so this works for
   * identities the user has not launched.
   */
  private async checkHeadless(
    identity: Identity,
    site: Site,
    checkPath: string,
    checkedAt: string,
    unknown: (detail: string) => { result: AuthCheckResult; changed: boolean },
  ): Promise<{ result: AuthCheckResult; changed: boolean }> {
    let engine: Engine;
    try {
      engine = this.resolveEngine(identity);
    } catch (error) {
      return unknown((error as Error).message);
    }
    if (!supportsHeadlessSession(engine))
      return unknown(t("auth.noHeadless", { brand: engine.brand }));

    const base = site.baseUrl.replace(/\/+$/, "");
    const startUrl = `${base}${checkPath}`;
    let session: HeadlessSession | undefined;
    try {
      session = await openHeadlessSession({
        engine,
        profileRoot: this.options.profileRoot,
        siteId: site.id,
        profileKey: identity.id,
        userAgent: this.settings.headlessCheckUa,
      });
      // The check runs on the site's own origin, so `credentials: include` sees
      // the profile's real cookies. Navigating first also makes a cross-origin
      // redirect visible instead of silently checking the wrong site.
      await navigateAndWait(session.page, startUrl, 15_000);
      const location = await evaluate<string>(session.page, "location.href");
      if (!sameOrigin(location, site.baseUrl)) return unknown(t("auth.crossOrigin"));
      const result = await evaluate<{ status: number; ok: boolean; url: string; body?: string }>(
        session.page,
        buildAuthCheckExpression(checkPath, resolveAuthTokenSource(site)),
        { awaitPromise: true },
      );
      return this.recordStatus(
        identity,
        checkedAt,
        result.status,
        bodyMarksSignedOut(result.body, site.authCheckSignedOut),
        "external",
      );
    } catch (error) {
      return unknown((error as Error).message);
    } finally {
      await session?.close();
    }
  }
  private recordStatus( identity: Identity, checkedAt: string, httpStatus: number, envelopeSignedOut = false, surface: AuthCheckResult["surface"] = "external", ): { result: AuthCheckResult; changed: boolean } { return recordStatusImpl(this as unknown as Svc, identity, checkedAt, httpStatus, envelopeSignedOut, surface); }
  async checkAllAuth(siteId?: string): Promise<AuthBatchResult> { return checkAllAuthImpl(this as unknown as Svc, siteId); }
  async reloginExpired(siteId?: string): Promise<ReloginBatchResult> { return reloginExpiredImpl(this as unknown as Svc, siteId); }
  findInstanceByPid(pid: number): RunningInstance | undefined { return findInstanceByPidImpl(this as unknown as Svc, pid); }
  async instanceWindowRect(instanceId: string): Promise<ScreenRect | undefined> { return instanceWindowRectImpl(this as unknown as Svc, instanceId); }
  async focusInstance(instanceId: string): Promise<boolean> { return focusInstanceImpl(this as unknown as Svc, instanceId); }
  async fillLogin(identityId: string): Promise<AuthCheckResult> { return fillLoginImpl(this as unknown as Svc, identityId); }
  /**
   * Best-effort fill right after a window opens. The page may still be loading or
   * may redirect to a login form, so this polls briefly and never throws: a launch
   * must succeed even when there is nothing to fill.
   */
  private async autoFillAfterLaunch(
    identity: Identity,
    site: Site,
    instance: RunningInstance,
  ): Promise<AutoFillReport> {
    const base = {
      identityId: identity.id,
      label: identity.name,
      filled: false,
      submitted: false,
      missingFields: [] as string[],
      unmatchedFields: [] as string[],
    };
    const entry = cdpRegistry.get(instance.id);
    if (!entry) return { ...base, skipped: "external" };
    const resolution = await resolvePassword(this.vault, identity, site.id, this.data.identities);
    if (!resolution.password) {
      return {
        ...base,
        skipped: "no-password",
        ...(resolution.missing ? { missingCredential: resolution.missing } : {}),
      };
    }

    // A window that is still painting a client-rendered login page can take a
    // few seconds on a loaded machine; giving up early reads as "autofill broke".
    const deadline = Date.now() + 15_000;
    let last: FillOutcome | undefined;
    let failed = false;
    while (Date.now() < deadline) {
      try {
        last = await this.tryFill(identity, site, entry.page);
        failed = false;
      } catch {
        // A navigation can destroy the execution context between two polls.
        // That is transient during startup, so retry until the deadline instead
        // of reporting a broken fill on the first hiccup.
        failed = true;
      }
      if (last?.ok || (last && last.reason !== "password-field-not-found")) break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }

    if (failed && !last) return { ...base, skipped: "failed" };
    if (!last?.ok) {
      // A form that never appears usually means the window opened already signed in.
      if (last?.reason === "cross-origin") return { ...base, skipped: "cross-origin" };
      if (last?.reason === "origin-changed") return { ...base, skipped: "origin-changed" };
      return { ...base, skipped: "not-login-page" };
    }
    return {
      ...base,
      filled: true,
      submitted: last.submitted,
      missingFields: last.missingExtra,
      unmatchedFields: last.unmatchedInputs,
    };
  }
  /** Shared fill path used by the explicit action and the post-launch attempt. */
  private async tryFill(
    identity: Identity,
    site: Site,
    page: Parameters<typeof evaluate>[0],
  ): Promise<FillOutcome> {
    const resolved = await resolvePassword(this.vault, identity, site.id, this.data.identities);
    if (!resolved.password) {
      throw new Error(t("error.noPassword"));
    }
    // The page may have redirected to an SSO domain between the launch and now;
    // typing the password into a foreign origin would leak it to that site.
    const location = await evaluate<string>(page, "location.href");
    if (!sameOrigin(location, site.baseUrl)) {
      return {
        ok: false,
        reason: "cross-origin",
        filledUsername: false,
        submitted: false,
        filledExtra: [],
        missingExtra: [],
        unmatchedInputs: [],
      };
    }
    // The site's own address is editable, so "same origin as baseUrl" only proves
    // the page matches the *current* config. If the origin differs from the one
    // this site last used, the address itself was changed — refuse until the user
    // confirms, otherwise a quiet edit would redirect the password elsewhere.
    const expected = site.lastOrigin;
    const currentOrigin = new URL(site.baseUrl).origin;
    if (expected && expected !== currentOrigin) {
      this.pendingOriginConfirmation = {
        identityId: identity.id,
        siteId: site.id,
        siteName: site.name,
        expectedOrigin: expected,
        currentOrigin,
      };
      return {
        ok: false,
        reason: "origin-changed",
        filledUsername: false,
        submitted: false,
        filledExtra: [],
        missingExtra: [],
        unmatchedInputs: [],
      };
    }
    this.recordSiteOrigin(site, currentOrigin);
    return evaluate<FillOutcome>(
      page,
      buildFillExpression({
        username: identity.username,
        password: resolved.password,
        submit: this.effectiveAutoSubmit(site),
        extraFields: resolveLoginFields(identity),
      }),
    );
  }
  private recordSiteOrigin(site: Site, origin: string): void { return recordSiteOriginImpl(this as unknown as Svc, site, origin); }
  takeOriginNotice(): OriginChangedNotice | undefined { return takeOriginNoticeImpl(this as unknown as Svc); }
  acceptSiteOrigin(siteId: string): void { return acceptSiteOriginImpl(this as unknown as Svc, siteId); }
  private scheduleAutoFill(identity: Identity, site: Site, instance: RunningInstance): void { return scheduleAutoFillImpl(this as unknown as Svc, identity, site, instance); }
  async shutdown(): Promise<void> { return shutdownImpl(this as unknown as Svc); }
  findIdentity(id: string): Identity | undefined {
    return this.data.identities.find((item) => item.id === id);
  }
  findSite(id: string | undefined): Site | undefined {
    if (!id) return undefined;
    return this.data.sites.find((item) => item.id === id);
  }
  findSiteByOrigin(origin: string): Site | undefined { return findSiteByOriginImpl(this as unknown as Svc, origin); }
  hasSavedLogin(siteId: string, username: string, tenant?: string): boolean { return hasSavedLoginImpl(this as unknown as Svc, siteId, username, tenant); }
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




