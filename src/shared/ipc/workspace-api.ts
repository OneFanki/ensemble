import type { BundleCounts, BundleImportResult, BundlePreview } from "../accounts-transfer";
import type { FlowDraft, FlowRunResult } from "../flows";
import type { ConnectivityProbeResult } from "../proxy";
import type { ExportCounts, ImportPreview, ImportResult } from "../transfer";
import type {
  AddMessageInput,
  AiActivityRecord,
  AiApprovalDecision,
  AiPageAction,
  AppMessageView,
  AppSettings,
  AuthBatchResult,
  AuthCheckResult,
  AutoFillReport,
  BookmarkDraft,
  BookmarkFolderDraft,
  BookmarkImportOutcome,
  BookmarkImportSourceInfo,
  DownloadAction,
  DownloadEntry,
  Engine,
  FocusLabelPayload,
  IdentityDraft,
  LaunchResult,
  LayoutId,
  LayoutPreset,
  LayoutPresetDraft,
  McpPatch,
  McpStatus,
  OriginChangedNotice,
  PasswordOwner,
  ReloginBatchResult,
  SettingsPatch,
  SiteDraft,
  ViewCopyResult,
  ViewDraft,
  ViewRestoreOutcome,
  WorkspaceSnapshot,
} from "../types";
import type { UpdateCheckResult, UpdateProgress } from "../update";

export interface ExportOutcome {
  canceled: boolean;
  path?: string;
  counts?: ExportCounts;
  secretsIncluded?: boolean;
}

export interface ImportPickOutcome {
  canceled: boolean;
  path?: string;
  preview?: ImportPreview;
}

/** Account bundles: a chosen subset of accounts, for sharing with a colleague. */
export interface AccountsExportOutcome {
  canceled: boolean;
  path?: string;
  counts?: BundleCounts;
  secretsIncluded?: boolean;
}

export interface AccountsImportPickOutcome {
  canceled: boolean;
  path?: string;
  preview?: BundlePreview;
}

export interface AccountsImportApplyOutcome {
  result: BundleImportResult;
  snapshot: WorkspaceSnapshot;
}

/** What a flow run reports back: which tab it drove, and how far it got. */
export interface FlowRunOutcome {
  tabId: string;
  identityId?: string;
  run: FlowRunResult;
}

/**
 * One HTTP authentication challenge, as shown in the dialog. Only what the user
 * needs to decide crosses to the renderer — no request details beyond the
 * origin's address, and the realm only because sites label their areas with it.
 */
export interface HttpAuthChallenge {
  /** Matches one pending challenge in the main process; echo it back. */
  id: string;
  host: string;
  port?: number;
  /** Protection space the server named; absent when it did not send one. */
  realm?: string;
  /** "Basic", "Digest", "Negotiate"… shown as text, never parsed here. */
  scheme: string;
  /** True when the challenge comes from a proxy rather than the site. */
  isProxy: boolean;
}

/**
 * One AI request that needs the user's answer before it can reach a page.
 *
 * Everything here is a fact the window has to show so the user can decide:
 * which site, which tool, what it is about to do, and which profile or account
 * the page belongs to. `expiresAt` is computed in the main process so the
 * countdown the window draws cannot disagree with the timer that actually ends
 * the request.
 */
export interface ApprovalRequest {
  id: string;
  /** The tool the AI is calling, e.g. `click_browser_element`. */
  tool: string;
  /** Plain-language summary, already redacted. Used for logs and as a fallback. */
  summary: string;
  /**
   * i18n key describing the action, and its parameters.
   *
   * Separate from `summary` because the card is a renderer with a language
   * setting: a stored Chinese sentence would show Chinese to an English user.
   */
  actionKey: string;
  actionParams?: Record<string, string>;
  origin: string;
  /** Site name when the workspace knows one, else empty. */
  siteName: string;
  /** Context line: profile name, account name, or "clean session". */
  context: string;
  tabTitle: string;
  /** Epoch ms; when this passes unanswered, the request is refused. */
  expiresAt: number;
}

export interface WorkspaceIpcApi {
  getWorkspace(): Promise<WorkspaceSnapshot>;
  onWorkspaceChanged(listener: (snapshot: WorkspaceSnapshot) => void): () => void;

  scanEngines(): Promise<Engine[]>;
  addManualEngine(): Promise<Engine[]>;
  removeManualEngine(exePath: string): Promise<Engine[]>;

  saveSite(draft: SiteDraft): Promise<WorkspaceSnapshot>;
  deleteSite(id: string): Promise<WorkspaceSnapshot>;
  /** Moves a site within the list; the stored array order is the display order. */
  moveSite(id: string, toIndex: number): Promise<WorkspaceSnapshot>;
  saveIdentity(draft: IdentityDraft): Promise<WorkspaceSnapshot>;
  deleteIdentity(id: string): Promise<WorkspaceSnapshot>;
  /**
   * Points a batch of accounts at one site.
   *
   * The account form has a site picker, but re-linking a dozen accounts one at a
   * time is the kind of chore that ends with them still unlinked. Returns the
   * snapshot so the page updates in one pass.
   */
  linkIdentitiesToSite(identityIds: string[], siteId: string): Promise<WorkspaceSnapshot>;
  /** Deletes the browser profile directory so the next launch starts signed out. */
  rebuildIdentityProfile(id: string): Promise<WorkspaceSnapshot>;
  /** Turns a credential reference into an independent copy with its own password. */
  detachReference(id: string): Promise<WorkspaceSnapshot>;
  saveView(draft: ViewDraft): Promise<WorkspaceSnapshot>;
  deleteView(id: string): Promise<WorkspaceSnapshot>;
  /** Moves a view within the list; the stored array order is the list order. */
  moveView(id: string, toIndex: number): Promise<WorkspaceSnapshot>;
  setViewLayout(viewId: string, layoutId: LayoutId): Promise<WorkspaceSnapshot>;
  setViewSlotAssignments(
    viewId: string,
    assignments: Record<string, number>,
  ): Promise<WorkspaceSnapshot>;
  /** Repositions the windows of one view after its slots changed. */
  retileView(viewId: string): Promise<void>;
  /** Copies a view to another site; members are matched by username. */
  copyViewToSite(viewId: string, targetSiteId: string): Promise<ViewCopyResult>;
  saveFlow(draft: FlowDraft): Promise<WorkspaceSnapshot>;
  deleteFlow(id: string): Promise<WorkspaceSnapshot>;
  /**
   * Adds or renames a plain bookmark. Returns the snapshot rather than the
   * record: the new-tab grid and any open bookmark panel both read from it.
   */
  saveBookmark(draft: BookmarkDraft): Promise<WorkspaceSnapshot>;
  /** Attaches an already-inlined `data:image/*` icon, or clears it. */
  setBookmarkFavicon(id: string, favicon?: string): Promise<WorkspaceSnapshot>;
  deleteBookmark(id: string): Promise<WorkspaceSnapshot>;
  /** Deletes a picked set in one pass; picked folders take their whole subtree. */
  deleteBookmarksBulk(bookmarkIds: string[], folderIds: string[]): Promise<WorkspaceSnapshot>;
  moveBookmark(id: string, toIndex: number): Promise<WorkspaceSnapshot>;
  /** Adds a bookmark folder, or renames and moves an existing one. */
  saveBookmarkFolder(draft: BookmarkFolderDraft): Promise<WorkspaceSnapshot>;
  /** Deletes one folder; its contents re-parent one level up. */
  deleteBookmarkFolder(id: string): Promise<WorkspaceSnapshot>;
  /** Moves a folder among its siblings; only the sibling order changes. */
  moveBookmarkFolder(id: string, toIndex: number): Promise<WorkspaceSnapshot>;
  /** Detects importable browser bookmark profiles on this machine. */
  bookmarkImportSources(): Promise<BookmarkImportSourceInfo[]>;
  /** Imports one detected source by id; the snapshot already carries the tree. */
  bookmarkImport(
    id: string,
  ): Promise<{ snapshot: WorkspaceSnapshot; imported: BookmarkImportOutcome }>;
  /**
   * Runs a flow. Omitting `identityId` opens a fresh tab as the site's first
   * usable account; the result names the tab so the caller can watch it.
   */
  runFlow(input: {
    flowId: string;
    identityId?: string;
    params?: Record<string, string>;
    tabId?: string;
  }): Promise<FlowRunOutcome>;
  /** Saves a flow as a standalone Playwright .spec.ts file via a native save dialog. */
  exportFlowPlaywright(flowId: string): Promise<{
    canceled: boolean;
    path?: string;
    envVars?: string[];
  }>;
  /** Records the site's current address as trusted. */
  acceptSiteOrigin(siteId: string): Promise<void>;
  /** Takes the pending address-change notice, if a fill was blocked by one. */
  takeOriginNotice(): Promise<OriginChangedNotice | undefined>;
  /** Returns the saved preset so the caller can select it right away. */
  saveLayoutPreset(draft: LayoutPresetDraft): Promise<LayoutPreset>;
  deleteLayoutPreset(id: LayoutId): Promise<WorkspaceSnapshot>;
  /** Asks for a destination file, then writes the portable workspace there. */
  exportWorkspace(options: {
    includeSecrets: boolean;
    passphrase?: string;
  }): Promise<ExportOutcome>;
  /** Asks for a file, validates it, and keeps it pending for `applyImport`. */
  pickImport(): Promise<ImportPickOutcome>;
  applyImport(passphrase?: string): Promise<ImportResult>;
  /**
   * Writes a shareable account bundle: only the chosen sites and accounts.
   * Distinct from `exportWorkspace`, which is a whole-workspace migration file.
   */
  exportAccounts(options: {
    siteIds: string[];
    identityIds: string[];
    passphrase?: string;
    note?: string;
  }): Promise<AccountsExportOutcome>;
  pickAccountsImport(): Promise<AccountsImportPickOutcome>;
  applyAccountsImport(passphrase?: string): Promise<AccountsImportApplyOutcome>;
  saveSettings(patch: SettingsPatch): Promise<WorkspaceSnapshot>;
  /**
   * Creates a profile and returns the new settings.
   *
   * Profiles are settings, not workspace content: they belong to this machine's
   * browser sessions rather than to the accounts being tested, so they travel
   * with the app's own settings file and never appear in an export.
   */
  createProfile(name: string): Promise<AppSettings>;
  renameProfile(id: string, name: string): Promise<AppSettings>;
  deleteProfile(id: string): Promise<AppSettings>;
  setDefaultProfile(id: string): Promise<AppSettings>;
  /**
   * The merge invitation's current state: the user-created profiles it names,
   * and whether it should show at all.
   */
  profileMergeStatus(): Promise<{
    pending: boolean;
    profiles: Array<{ id: string; name: string }>;
  }>;
  /** Merges every user-created profile into the built-in default; returns the settings. */
  mergeProfilesToDefault(): Promise<AppSettings>;
  /** Answers the invitation with "keep them"; it will not show again. */
  keepProfiles(): Promise<AppSettings>;
  /** Fires the connectivity test; every probe is one GET through the session. */
  testProxyConnectivity(): Promise<ConnectivityProbeResult[]>;

  mcpStatus(): Promise<McpStatus>;
  updateMcp(patch: McpPatch): Promise<McpStatus>;
  /** Fires when the endpoint starts, stops, or moves to another port. */
  onMcpChanged(listener: (status: McpStatus) => void): () => void;
  /**
   * Fires when the native app menu asks for the settings page.
   *
   * On macOS the menu is the only way to reach Cmd+, — a menu-less app has no
   * accelerator table at all — so the request travels from main to renderer
   * instead of the renderer binding the key itself.
   */
  onOpenSettings(listener: () => void): () => void;
  /**
   * Downloads from every identity partition, newest first.
   *
   * A download belongs to the session that started it, not to a tab: the list
   * survives closing the page that triggered it, which is what makes "open the
   * file I just downloaded" possible after the page is gone.
   */
  listDownloads(): Promise<DownloadEntry[]>;
  /**
   * Acts on one entry and returns the list after the action.
   *
   * `clear` ignores the id and drops every finished entry; `remove` drops one.
   * Opening and revealing go through `shell` in the main process, so the
   * renderer never learns a path it could hand to something else.
   */
  actOnDownload(action: DownloadAction, id?: string): Promise<DownloadEntry[]>;
  /** Fires on progress, completion, cancellation and removal. */
  onDownloadsChanged(listener: (entries: DownloadEntry[]) => void): () => void;
  /**
   * Fires whenever an AI client acts on a page, with the site it touched.
   *
   * The dock shows the count so "the AI is operating this site" is visible while
   * it happens; the audit log is the durable record of the same events.
   */
  onAiPageAction(listener: (event: AiPageAction) => void): () => void;

  setPassword(owner: PasswordOwner, password: string): Promise<WorkspaceSnapshot>;
  clearPassword(owner: PasswordOwner): Promise<WorkspaceSnapshot>;
  copyPassword(owner: PasswordOwner): Promise<boolean>;
  /** Returns false when the master password is wrong. */
  unlockVault(password: string): Promise<boolean>;
  lockVault(): Promise<WorkspaceSnapshot>;
  setMasterPassword(password: string): Promise<WorkspaceSnapshot>;
  removeMasterPassword(): Promise<WorkspaceSnapshot>;
  changeMasterPassword(current: string, next: string): Promise<boolean>;

  /*
   * External launches.
   *
   * Every one of these takes an optional `engineId` — the browser the user
   * picked in that launch point's own menu. Omitting it means the workspace
   * default. These always open real browser windows; the built-in surface has
   * its own channels (`openEmbedded*`), so there is no mode to get wrong.
   */
  launchIdentity(
    identityId: string,
    pathOverride?: string,
    engineId?: string,
  ): Promise<LaunchResult>;
  /**
   * Opens several identities at once, tiled with the default layout. This is the
   * identities page's "launch selected" action.
   */
  launchIdentities(identityIds: string[], engineId?: string): Promise<LaunchResult>;
  launchView(viewId: string, engineId?: string): Promise<LaunchResult>;
  launchViewMember(viewId: string, identityId: string, engineId?: string): Promise<LaunchResult>;
  /** Without an siteId this opens a blank tab outside any site. */
  launchCleanSession(siteId?: string, engineId?: string): Promise<LaunchResult>;
  /**
   * Opens a real browser window in a named profile.
   *
   * The external counterpart of opening a browser in a profile: same jar by name,
   * its own directory on this surface.
   */
  launchProfile(
    profileId: string,
    options?: { url?: string; engineId?: string },
  ): Promise<LaunchResult>;
  stopInstance(id: string): Promise<void>;
  stopAll(): Promise<void>;
  /** Stops only the windows belonging to one view. */
  stopView(viewId: string): Promise<void>;
  /** Brings a running browser window to the front; false for external mode. */
  focusInstance(id: string): Promise<boolean>;
  /**
   * Id of the instance whose window currently owns the OS foreground, or null.
   * Follows windows the user raised by hand, not just our own clicks.
   */
  onActiveInstance(listener: (instanceId: string | null) => void): () => void;
  /** Fires when a just-raised window should flash its account label. */
  onFocusLabelShow(listener: (payload: FocusLabelPayload) => void): () => void;
  checkAuth(identityId: string): Promise<AuthCheckResult>;
  /** Runs the login check for every identity of one site (or all). */
  checkAllAuth(siteId?: string): Promise<AuthBatchResult>;
  /** Opens the login page and fills credentials for every expired identity. */
  reloginExpired(siteId?: string): Promise<ReloginBatchResult>;
  fillLogin(identityId: string): Promise<AuthCheckResult>;
  /** Fires when a launch triggers a best-effort credential fill. */
  onAutoFilled(listener: (report: AutoFillReport) => void): () => void;
  /** Fires once at startup when the last view was restored (or failed). */
  onViewRestored(listener: (outcome: ViewRestoreOutcome) => void): () => void;

  /**
   * Resizes the running-instances overlay; the main process clamps both axes.
   * Either axis may be omitted, in which case the stored size is kept — the
   * renderer only measures height, width belongs to the user's manual resize.
   */
  resizeOverlay(size: { width?: number; height?: number }): Promise<void>;
  /** Collapses the strip into a floating ball, or expands it back. */
  setOverlayCompact(compact: boolean): Promise<void>;
  /**
   * Moves the overlay window to a screen position. `snap` docks the floating
   * ball to the nearest screen edge once the drag ends.
   */
  moveOverlay(position: { x: number; y: number; snap?: boolean }): Promise<void>;
  /** Hides the overlay and remembers the preference. */
  hideOverlay(): Promise<void>;

  /** The message centre's history, newest first, with stale actions marked. */
  listMessages(): Promise<AppMessageView[]>;
  /** Records a message produced by the interface (a failed save, an update, …). */
  addMessage(input: AddMessageInput): Promise<AppMessageView[]>;
  markMessageRead(id: string): Promise<AppMessageView[]>;
  markAllMessagesRead(): Promise<AppMessageView[]>;
  removeMessage(id: string): Promise<AppMessageView[]>;
  clearMessages(): Promise<AppMessageView[]>;
  /** Fires whenever the history or the unread count changes. */
  onMessagesChanged(listener: (list: AppMessageView[]) => void): () => void;
  /** What AI clients did, newest first. A log, not a notification list. */
  listAiActivity(): Promise<AiActivityRecord[]>;
  clearAiActivity(): Promise<AiActivityRecord[]>;
  onAiActivityChanged(listener: (list: AiActivityRecord[]) => void): () => void;
  /** Fires when an AI request is waiting for the user's answer. */
  onApprovalRequest(listener: (request: ApprovalRequest) => void): () => void;
  /** Fires when the last pending request is gone, so the window can close. */
  onApprovalDismiss(listener: () => void): () => void;
  respondApproval(id: string, decision: AiApprovalDecision): Promise<void>;
  cancelApproval(id: string): Promise<void>;
  /** What the card should show right now; null when nothing is waiting. */
  currentApproval(): Promise<ApprovalRequest | null>;

  saveAppSettings(patch: SettingsPatch): Promise<AppSettings>;
  setTheme(theme: AppSettings["theme"]): Promise<void>;
  /** Fully quits: stops browsers and the MCP endpoint, then exits. */
  quitApp(): Promise<void>;
  /**
   * Spawns a second, fully isolated instance.
   *
   * The child gets a fresh user-data directory of its own, so it owns a separate
   * workspace, credential vault, browser profiles and MCP endpoint. That is what
   * makes two windows on two screens safe: nothing is shared, so nothing can
   * race. The same per-directory instance lock keeps one directory single.
   */
  spawnWindow(): Promise<void>;
  /** Opens a documentation or release URL in the system browser. */
  openExternal(url: string): Promise<void>;
  /** Compares the running version with the latest GitHub release; check-only. */
  checkUpdate(): Promise<UpdateCheckResult>;
  /**
   * Downloads the installer for the release the last check found and verifies
   * its SHA-256. Resolves once the file is verified and ready to install.
   */
  downloadUpdate(): Promise<UpdateCheckResult>;
  /** Quits, installs the verified update and relaunches the new version. */
  installUpdate(): Promise<void>;
  /** Fires when a background check (not the manual button) finds a new version. */
  onUpdateAvailable(listener: (result: UpdateCheckResult) => void): () => void;
  onUpdateProgress(listener: (progress: UpdateProgress) => void): () => void;

  minimizeWindow(): Promise<void>;
  toggleMaximizeWindow(): Promise<boolean>;
  closeWindow(): Promise<void>;
  /** Shows the window again; used when the app is running in the tray. */
  showWindow(): Promise<void>;

  /** Fires when a server or proxy demands HTTP credentials. */
  onHttpAuthChallenge(listener: (challenge: HttpAuthChallenge) => void): () => void;
  /** Answers one challenge. Credentials go straight to the main process. */
  httpAuthRespond(id: string, username: string, password: string): Promise<void>;
  /** Dismisses one challenge; the request proceeds to its 401 response. */
  httpAuthCancel(id: string): Promise<void>;
}
