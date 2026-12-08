import type { BundleCounts, BundleImportResult, BundlePreview } from "./accounts-transfer";
import type {
  EmbeddedDevice,
  EmbeddedDropTarget,
  EmbeddedState,
  EmbeddedTab,
  PerfSample,
  StageRect,
  ThreadSnapshot,
} from "./embedded";
import type { FlowDraft, FlowRunResult } from "./flows";
import type { ConnectivityProbeResult } from "./proxy";
import type { ExportCounts, ImportPreview, ImportResult } from "./transfer";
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
  LoginCaptureNotice,
  McpPatch,
  McpStatus,
  OriginChangedNotice,
  PasswordOwner,
  ReloginBatchResult,
  SettingsPatch,
  SiteDraft,
  SlotRect,
  ViewCopyResult,
  ViewDraft,
  ViewRestoreOutcome,
  WorkspaceSnapshot,
} from "./types";
import type { UpdateCheckResult, UpdateProgress } from "./update";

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

export const IPC = {
  workspaceGet: "workspace:get",
  workspaceChanged: "workspace:changed",
  enginesScan: "engines:scan",
  enginesAddManual: "engines:add-manual",
  enginesRemoveManual: "engines:remove-manual",
  siteSave: "site:save",
  siteDelete: "site:delete",
  /** Reorders sites; the stored array order is the display order. */
  siteMove: "site:move",
  identitySave: "identity:save",
  identityDelete: "identity:delete",
  /** Points a batch of accounts at one site; also re-links accounts with none. */
  identityLinkSite: "identity:link-site",
  identityRebuildProfile: "identity:rebuild-profile",
  /** Detaches a credential reference into an independent copy. */
  identityDetachReference: "identity:detach-reference",
  viewSave: "view:save",
  viewDelete: "view:delete",
  viewMove: "view:move",
  viewSetLayout: "view:set-layout",
  viewSetSlots: "view:set-slots",
  viewRetile: "view:retile",
  /** Copies a view to another site, resolving members by username. */
  viewCopyToSite: "view:copy-to-site",
  flowSave: "flow:save",
  flowDelete: "flow:delete",
  /** Runs a saved flow against a tab and reports every step's outcome. */
  flowRun: "flow:run",
  /** Exports a saved flow as a standalone Playwright .spec.ts test file. */
  flowExportPlaywright: "flow:export-playwright",
  /** Adds or renames a plain bookmark (a name and an address, no site). */
  bookmarkSave: "bookmark:save",
  /** Stores the icon a page already showed, so the grid needs no fetch. */
  bookmarkFavicon: "bookmark:favicon",
  bookmarkDelete: "bookmark:delete",
  /** Deletes a picked set of bookmarks and folders; folders take their subtree. */
  bookmarkDeleteBulk: "bookmark:delete-bulk",
  /** Moves one bookmark to an explicit index and renumbers the rest. */
  bookmarkMove: "bookmark:move",
  /** Adds a bookmark folder, or renames and moves an existing one. */
  bookmarkFolderSave: "bookmark:folder-save",
  /** Deletes one folder; its contents re-parent one level up. */
  bookmarkFolderDelete: "bookmark:folder-delete",
  /** Reorders a folder among its siblings; parents are changed by folder-save. */
  bookmarkFolderMove: "bookmark:folder-move",
  /** Detects importable browser bookmark profiles on this machine. */
  bookmarkImportSources: "bookmark:import-sources",
  /** Imports one detected source by id. */
  bookmarkImport: "bookmark:import",
  /** Accepts a changed site address so credential filling may proceed again. */
  siteAcceptOrigin: "site:accept-origin",
  /** Reads the address-change notice left by the last blocked fill. */
  siteOriginNotice: "site:origin-notice",
  layoutPresetSave: "layout:save",
  layoutPresetDelete: "layout:delete",
  /** Creates a profile; new profiles persist, so no retention is asked for. */
  profileCreate: "profile:create",
  /** Renames a profile, built-in ones included. */
  profileRename: "profile:rename",
  /** Deletes a user profile; built-ins are refused by the service. */
  profileDelete: "profile:delete",
  /** Chooses which profile a page with no account opens in. */
  profileSetDefault: "profile:set-default",
  /** Whether the settings page should offer the profile-merge invitation. */
  profileMergeStatus: "profile:merge-status",
  /** Merges every user-created profile into the built-in default. */
  profileMergeApply: "profile:merge-apply",
  /** Answers the merge invitation with "keep them"; it will not show again. */
  profileMergeKeep: "profile:merge-keep",
  dataExport: "data:export",
  dataImportPick: "data:import-pick",
  dataImportApply: "data:import-apply",
  accountsExport: "accounts:export",
  accountsImportPick: "accounts:import-pick",
  accountsImportApply: "accounts:import-apply",
  mcpInfo: "mcp:info",
  mcpUpdate: "mcp:update",
  mcpChanged: "mcp:changed",
  /** Downloads across every identity partition. */
  downloadsList: "downloads:list",
  downloadsAct: "downloads:act",
  /** Main → renderer: the download list changed (progress, finish, removal). */
  downloadsChanged: "downloads:changed",
  /** Main → renderer: the macOS app menu asked for the settings page (Cmd+,). */
  appOpenSettings: "app:open-settings",
  /** Main → renderer: an AI client acted on a page, with its origin. */
  aiPageAction: "ai:page-action",
  /** Renderer → main: the AI activity log, newest first. */
  aiActivityList: "ai:activity-list",
  /** Renderer → main: empty the AI activity log. */
  aiActivityClear: "ai:activity-clear",
  /** Main → renderer: the AI activity log changed. */
  aiActivityChanged: "ai:activity-changed",
  /** Main → the authorization window: show this request. */
  approvalRequest: "approval:request",
  /** Main → the authorization window: nothing left to answer. */
  approvalDismiss: "approval:dismiss",
  /** The authorization window → main: the user's answer. */
  approvalRespond: "approval:respond",
  /** The authorization window → main: closed without answering. */
  approvalCancel: "approval:cancel",
  /** The authorization window → main: what should I show right now? */
  approvalCurrent: "approval:current",
  credentialsSet: "credentials:set",
  credentialsClear: "credentials:clear",
  credentialsCopy: "credentials:copy",
  credentialsUnlock: "credentials:unlock",
  credentialsLock: "credentials:lock",
  credentialsSetMaster: "credentials:set-master",
  credentialsRemoveMaster: "credentials:remove-master",
  credentialsChangeMaster: "credentials:change-master",
  instanceLaunch: "instance:launch",
  instanceLaunchBatch: "instance:launch-batch",
  instanceLaunchView: "instance:launch-view",
  instanceLaunchViewMember: "instance:launch-view-member",
  instanceLaunchProfile: "instance:launch-profile",
  instanceClean: "instance:clean",
  instanceStop: "instance:stop",
  instanceStopAll: "instance:stop-all",
  instanceStopView: "instance:stop-view",
  instanceFocus: "instance:focus",
  instanceActive: "instance:active",
  focusLabelShow: "focus-label:show",
  authCheck: "auth:check",
  authCheckAll: "auth:check-all",
  authReloginExpired: "auth:relogin-expired",
  authFill: "auth:fill",
  authAutoFilled: "auth:auto-filled",
  viewRestored: "view:restored",
  overlayResize: "overlay:resize",
  overlayHide: "overlay:hide",
  /** Switches the strip between its list and the floating ball. */
  overlayCompact: "overlay:compact",
  /** Moves the overlay window while the floating ball is dragged. */
  overlayMove: "overlay:move",
  /** Current tabs, views and focus of the embedded surface. */
  embeddedState: "embedded:state",
  /** One-shot read used when the renderer mounts. */
  embeddedStateGet: "embedded:state-get",
  /** Asks the renderer to switch to the browser page. */
  embeddedPage: "embedded:page",
  /**
   * Main → renderer: the page asked for find (Ctrl+F pressed inside the guest).
   *
   * The keystroke lands in the page, not in the app chrome, so the renderer never
   * sees it. Switching pages alone is not enough — the bar has to open too, or
   * the shortcut appears to do nothing. Distinct from `embeddedFind` above,
   * which is the renderer *asking* the page to search.
   */
  embeddedFindRequested: "embedded:find-requested",
  /** Main → renderer: a login form was submitted in an embedded page. */
  embeddedLoginCaptured: "embedded:login-captured",
  /**
   * Main → renderer: this page's zoom just changed from a gesture.
   *
   * Ctrl +/-, Ctrl+wheel and Ctrl+0 land in the page, so the chrome never sees
   * them and cannot show what happened. Like every browser, the gesture gets a
   * brief overlay with the new percentage and then goes away — the toolbar no
   * longer carries a permanent zoom readout to update.
   */
  embeddedZoomNotice: "embedded:zoom-notice",
  /** Renderer → main: every login still waiting to be saved, newest first. */
  embeddedLoginPending: "embedded:login-pending",
  /** Main → renderer: the pending list changed (saved, dismissed, expired). */
  embeddedLoginChanged: "embedded:login-changed",
  /** Renderer → main: forget a pending capture the user declined. */
  embeddedLoginDismiss: "embedded:login-dismiss",
  /** Renderer → main: the message centre's history, newest first. */
  messagesList: "messages:list",
  /** Renderer → main: mark one message read. */
  messagesRead: "messages:read",
  /** Renderer → main: mark everything read. */
  messagesReadAll: "messages:read-all",
  /** Renderer → main: drop one message (and any secret it pointed at). */
  messagesRemove: "messages:remove",
  /** Renderer → main: empty the history. */
  messagesClear: "messages:clear",
  /** Renderer → main: record one message produced by the interface itself. */
  messagesAdd: "messages:add",
  /** Main → renderer: the history or unread count changed. */
  messagesChanged: "messages:changed",
  /** Sends the stage rectangle (content area under the chrome) to the manager. */
  embeddedStage: "embedded:stage",
  embeddedOpen: "embedded:open",
  /** Opens a blank tab directly into a named view. */
  embeddedOpenInView: "embedded:open-in-view",
  /** Opens a blank tab pinned to one slot of a view. */
  embeddedOpenInSlot: "embedded:open-in-slot",
  /** Opens a blank page in an existing instance, so one profile gets several tabs. */
  embeddedOpenInInstance: "embedded:open-in-instance",
  /** Duplicates one page into the instance that owns it. */
  embeddedDuplicate: "embedded:duplicate",
  /** Closes every other page of the same instance. */
  embeddedCloseOthers: "embedded:close-others",
  embeddedOpenIdentity: "embedded:open-identity",
  embeddedOpenView: "embedded:open-view",
  embeddedClose: "embedded:close",
  embeddedActivate: "embedded:activate",
  embeddedNavigate: "embedded:navigate",
  embeddedBack: "embedded:back",
  embeddedForward: "embedded:forward",
  embeddedReload: "embedded:reload",
  /** Reloads after dropping this page's HTTP cache ("empty cache and reload"). */
  embeddedClearCacheReload: "embedded:clear-cache-reload",
  embeddedViewActivate: "embedded:view-activate",
  /** Creates an empty view container; views are never created by dragging. */
  embeddedViewCreate: "embedded:view-create",
  /** Launches several identities into one scratch view; owned by the main process. */
  embeddedLaunchBatch: "embedded:launch-batch",
  /** Renderer → main: a stage-covering menu is up; docked DevTools step aside. */
  embeddedDevtoolsPark: "embedded:devtools-park",
  embeddedViewLayout: "embedded:view-layout",
  /** Groups every loose page into a new view with this layout. */
  embeddedGroupLoose: "embedded:group-loose",
  /** Hand-dragged slot geometry, in fractions of the stage. */
  embeddedViewSlots: "embedded:view-slots",
  embeddedViewPin: "embedded:view-pin",
  /** Puts one page into a cell, letting an instance appear in two cells. */
  embeddedViewSplit: "embedded:view-split",
  /** Ends a split: the instance's cells go back to following it. */
  embeddedViewUnsplit: "embedded:view-unsplit",
  embeddedViewRename: "embedded:view-rename",
  embeddedViewColor: "embedded:view-color",
  embeddedViewCollapse: "embedded:view-collapse",
  embeddedViewClose: "embedded:view-close",
  embeddedDropTab: "embedded:drop-tab",
  /** Reorders whole instances on the account bar; see the API comment. */
  embeddedDropInstance: "embedded:drop-instance",
  /** Fills the tab's saved credentials; refuses cross-origin pages. */
  embeddedFill: "embedded:fill",
  embeddedDevTools: "embedded:devtools",
  embeddedDevToolsClose: "embedded:devtools-close",
  /** Starts a live drag of the split between a page and its docked panel. */
  embeddedDevToolsResize: "embedded:devtools-resize",
  embeddedDevToolsResizeEnd: "embedded:devtools-resize-end",
  embeddedZoom: "embedded:zoom",
  embeddedViewport: "embedded:viewport",
  /** Applies or clears a simulated device (size + DPR + touch + UA). */
  embeddedDevice: "embedded:device",
  /** Per-page background-sleep policy: follow the default, or never sleep. */
  embeddedSleep: "embedded:sleep",
  /** Mutes or unmutes one page's output; the page keeps playing internally. */
  embeddedMuted: "embedded:muted",
  /** Reads the samples taken while the performance tab is open. */
  embeddedPerf: "embedded:perf",
  /** Starts or stops thread-level tracing for the performance tab. */
  embeddedThreads: "embedded:threads",
  /** Reads the per-thread occupancy snapshot. */
  embeddedThreadSnapshot: "embedded:thread-snapshot",
  /** Switches the docked panel between the front-end and our own tabs. */
  embeddedDevtoolsTab: "embedded:devtools-tab",
  embeddedFind: "embedded:find",
  embeddedStopFind: "embedded:stop-find",
  /** Freezes the browser stage into an image so HTML overlays can float over it. */
  /** Renderer → main: a `<webview>` node exists and may be driven. */
  embeddedGuestRegister: "embedded:guest-register",
  /** Renderer → main: close this guest's CDP session before unmounting the node. */
  embeddedGuestTeardown: "embedded:guest-teardown",
  /**
   * Main → renderer: mount a node for this page.
   *
   * The renderer owns the DOM, so main cannot create the node itself; it asks
   * and waits for the `dom-ready` report. One request per page id, and a page
   * that already has a node is a no-op.
   */
  embeddedGuestMount: "embedded:guest-mount",
  /** Main → renderer: this page is gone; unmount after the teardown reply. */
  embeddedGuestUnmount: "embedded:guest-unmount",
  /**
   * Main → renderer: show this page for a moment, or put it back.
   *
   * A guest only produces frames while it is actually painting: hidden, fully
   * occluded and off-window guests all refuse `Page.captureScreenshot` by never
   * answering it (measured — Chromium culls them from the compositor). A
   * screenshot of a background tab therefore has to present the page briefly.
   */
  embeddedGuestPresent: "embedded:guest-present",
  /** Renderer → main: that presentation finished; carries the request id. */
  embeddedGuestPresented: "embedded:guest-presented",
  /** Renderer → main: a node exists and has been given its box. */
  embeddedGuestLaidOut: "embedded:guest-laid-out",
  /** Renderer → main: move a page into its own OS window (or back, when already out). */
  embeddedTabPopOut: "embedded:tab-pop-out",
  /** Renderer → main: move a popped-out page back onto the main stage. */
  embeddedTabDock: "embedded:tab-dock",
  settingsSave: "settings:save",
  /** Fires the connectivity test shown in the proxy settings. */
  proxyTestConnectivity: "proxy:test-connectivity",
  appSetTheme: "app:set-theme",
  appQuit: "app:quit",
  /** Spawns a second, fully isolated instance (its own user-data directory). */
  appSpawnWindow: "app:spawn-window",
  appOpenExternal: "app:open-external",
  appCheckUpdate: "app:check-update",
  /** Starts the verified download of the release found by the last check. */
  appDownloadUpdate: "app:download-update",
  /** Applies a downloaded update: quits, installs, relaunches. */
  appInstallUpdate: "app:install-update",
  /** Fires when a background check finds a newer release. */
  appUpdateAvailable: "app:update-available",
  /** Download progress for the update dialog. */
  appUpdateProgress: "app:update-progress",
  windowMinimize: "window:minimize",
  windowToggleMaximize: "window:toggle-maximize",
  windowClose: "window:close",
  windowShow: "window:show",
  /** Fires when a server demands HTTP authentication (basic/digest, or a proxy). */
  httpAuthChallenge: "http-auth:challenge",
  /** Renderer → main: the credentials the user typed for one challenge. */
  httpAuthRespond: "http-auth:respond",
  /** Renderer → main: the user dismissed the challenge; the request gets the 401. */
  httpAuthCancel: "http-auth:cancel",
} as const;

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

export interface EnsembleApi {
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
  bookmarkImport(id: string): Promise<{ snapshot: WorkspaceSnapshot; imported: BookmarkImportOutcome }>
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
  profileMergeStatus(): Promise<{ pending: boolean; profiles: Array<{ id: string; name: string }> }>;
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
  launchIdentity(identityId: string, pathOverride?: string, engineId?: string): Promise<LaunchResult>;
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
  /** The focused page asked for find (Ctrl+F pressed inside it). */
  onFindRequested(listener: () => void): () => void;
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

  /** Raises the main window and switches it to the browser page. */
  /** Current surface state; also broadcast on every change. */
  getEmbeddedState(): Promise<EmbeddedState>;
  onEmbeddedState(listener: (state: EmbeddedState) => void): () => void;
  /** Fires when the main process wants the browser page brought forward. */
  onEmbeddedPage(listener: () => void): () => void;
  /**
   * Fires after a zoom gesture in a page, with the new percentage.
   *
   * The renderer draws a short-lived overlay from this; the gesture itself
   * never reaches the chrome.
   */
  onEmbeddedZoomNotice(listener: (notice: { tabId: string; zoom: number }) => void): () => void;
  /** Reports where the native views may paint, in content-area pixels. */
  setEmbeddedStage(stage: StageRect | null): void;
  /** Opens a blank tab; optionally bound to an identity for its partition. */
  openEmbeddedTab(input: {
    url?: string;
    identityId?: string;
    siteId?: string;
    label?: string;
    color?: string;
    /**
     * Target container. Omitted means "the view on stage, if any"; `null` asks
     * for a loose tab explicitly, which the dock's "Tabs" block needs.
     */
    viewId?: string | null;
    /**
     * Open in the throwaway session instead of the daily profile. Only the
     * explicit "clean open" action sets this; a bookmark or a typed address
     * omits it, so the login already in the daily profile is reused.
     */
    clean?: boolean;
    /**
     * Profile to open the page under, when it has no identity.
     *
     * Omitted means the user's default profile, which is what every caller that
     * predates profiles wants. `ephemeral` says the chosen profile keeps nothing
     * on disk, so the main process gives this browser its own in-memory session
     * instead of a shared persistent one.
     */
    profileId?: string;
    ephemeral?: boolean;
  }): Promise<EmbeddedTab>;
  /**
   * Opens a page in a specific view and returns the new state.
   *
   * The view header's "+" now asks which account first, so the same channel
   * carries the answer: `identityId` opens in that account's partition at its
   * start page (with the usual autofill), while `url`/`clean` cover the site's
   * daily and throwaway openings. Omitted entirely, the page is a blank tab in
   * the daily profile, which is what the empty-slot button still asks for.
   */
  openEmbeddedTabInView(
    viewId: string,
    options?: { identityId?: string; url?: string; clean?: boolean },
  ): Promise<EmbeddedState>;
  /**
   * Opens a page pinned to `slotIndex`, then focuses it.
   *
   * `identityId` is optional because an empty slot has two legitimate meanings:
   * "just put a page here" (the daily profile, as the address bar would) and
   * "this cell is this account". Without it, filling a grid meant adding a page
   * and then going to find the account elsewhere. `url`/`clean` carry the site's
   * daily and throwaway openings, which belong in the same cell.
   */
  openEmbeddedTabInSlot(
    viewId: string,
    slotIndex: number,
    options?: { identityId?: string; url?: string; clean?: boolean },
  ): Promise<EmbeddedState>;
  /**
   * Opens a blank page in an existing instance and shows it.
   *
   * A browser instance is a session, not a single page: one account usually
   * needs a console tab, a docs tab and the page under test at the same time.
   */
  openEmbeddedTabInInstance(instanceId: string): Promise<EmbeddedState>;
  /** Duplicates a page (same instance, same URL) and shows the copy. */
  duplicateEmbeddedTab(tabId: string): Promise<EmbeddedState>;
  /** Closes every page of an instance except `tabId`. */
  closeOtherEmbeddedTabs(tabId: string): Promise<EmbeddedState>;
  /**
   * Opens an identity as a new page in the flat tab strip, even when a view is
   * on stage. This is what clicking an account card means.
   */
  openEmbeddedIdentity(identityId: string): Promise<EmbeddedState>;
  /** Opens (or merges into) the container of a saved view. */
  openEmbeddedView(viewId: string): Promise<EmbeddedState>;
  /** Login fields seen in an embedded page; never includes the password. */
  onLoginCaptured(listener: (notice: LoginCaptureNotice) => void): () => void;
  /**
   * Every login still waiting to be saved, newest first.
   *
   * The prompt is only the newest entry; this is what lets a user come back to
   * one they let pass, instead of signing out and in again to recreate it.
   */
  pendingLogins(): Promise<LoginCaptureNotice[]>;
  /** Fires whenever the pending list changes. */
  onPendingLoginsChanged(listener: (list: LoginCaptureNotice[]) => void): () => void;
  /** Forgets a pending capture the user declined to save. */
  dismissLoginCapture(token: string): Promise<void>;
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
  closeEmbeddedTab(tabId: string): Promise<EmbeddedState>;
  activateEmbeddedTab(tabId: string): Promise<EmbeddedState>;
  navigateEmbeddedTab(tabId: string, url: string): Promise<EmbeddedTab>;
  embeddedBack(tabId: string): Promise<void>;
  embeddedForward(tabId: string): Promise<void>;
  reloadEmbeddedTab(tabId: string): Promise<void>;
  /** Reloads with the page's HTTP cache dropped first. */
  clearCacheReloadEmbeddedTab(tabId: string): Promise<void>;
  /** Brings a view on stage; null returns to the loose tab list. */
  activateEmbeddedView(viewId: string | null): Promise<EmbeddedState>;
  /** Creates an empty view and puts it on stage. */
  createEmbeddedView(input: { name?: string; layoutId?: LayoutId }): Promise<EmbeddedState>;
  /**
   * Launches several identities into one scratch view with the default layout.
   * The main process owns the whole run: pages are created concurrently, pinned
   * by index, and rolled back together when one fails.
   */
  launchEmbeddedIdentities(identityIds: string[]): Promise<EmbeddedState>;
  /**
   * Parks (or restores) every docked DevTools panel. Called while a menu that
   * reaches the stage is open: the panel is a native view and would bury the
   * menu's HTML no matter what z-index it claimed.
   */
  setDevtoolsParked(parked: boolean): Promise<void>;
  setEmbeddedViewLayout(viewId: string, layoutId: LayoutId): Promise<EmbeddedState>;
  /** Groups every loose page into a new view with this layout; returns its id. */
  groupLooseTabs(layoutId: LayoutId): Promise<string | undefined>;
  /** Applies slot geometry dragged by hand (fractions of the stage). */
  setEmbeddedViewSlots(viewId: string, rects: SlotRect[]): Promise<EmbeddedState>;
  /** Binds a tab to one slot of a view; null empties the slot. */
  pinEmbeddedTab(viewId: string, slotIndex: number, tabId: string | null): Promise<EmbeddedState>;
  /**
   * Puts one page into a cell, even if its instance already holds another cell.
   *
   * This is the same-account split: two pages of one browser window side by side,
   * sharing cookies because they share the instance. Distinct from
   * {@link pinEmbeddedTab}, which moves an instance and refuses to show it twice.
   */
  splitEmbeddedTabIntoSlot(
    viewId: string,
    slotIndex: number,
    pageId: string,
  ): Promise<EmbeddedState>;
  /** Ends a split: every cell of that instance goes back to following it. */
  unsplitEmbeddedSlot(viewId: string, slotIndex: number): Promise<EmbeddedState>;
  renameEmbeddedView(viewId: string, name: string): Promise<EmbeddedState>;
  colorEmbeddedView(viewId: string, color: string | null): Promise<EmbeddedState>;
  collapseEmbeddedView(viewId: string, collapsed: boolean): Promise<EmbeddedState>;
  /** Closes a view; "opened" leaves hand-made and AI tabs running. */
  closeEmbeddedView(viewId: string, mode: "all" | "opened"): Promise<EmbeddedState>;
  dropEmbeddedTab(tabId: string, target: EmbeddedDropTarget): Promise<EmbeddedState>;
  /**
   * Reorders whole instances on the account bar.
   *
   * The rail lists instances, so dragging a chip moves the dragged instance's
   * whole page block before/after the target instance's block in the tab array —
   * the same array the strip reads per instance, so per-instance page order is
   * untouched.
   */
  dropEmbeddedInstance(
    sourceInstanceId: string,
    targetInstanceId: string,
    edge: "before" | "after",
  ): Promise<EmbeddedState>;
  fillEmbeddedLogin(tabId: string): Promise<{
    ok: boolean;
    reason?: string;
    submitted?: boolean;
    missingFields?: string[];
  }>;
  /** Opens DevTools for one page, docked beside it inside the same cell. */
  openEmbeddedDevTools(tabId: string): Promise<void>;
  /** Closes the panel and releases the view that hosted it. */
  closeEmbeddedDevTools(tabId: string): Promise<void>;
  /**
   * Starts dragging the split between a page and its docked panel.
   *
   * Main polls the cursor for the duration: the pointer is mostly over one of
   * the two native surfaces, where the renderer sees nothing. Ends on the
   * pointer-up reported by either surface, or by `endEmbeddedDevToolsResize`
   * when the pointer came back over app chrome.
   */
  resizeEmbeddedDevTools(tabId: string): Promise<void>;
  endEmbeddedDevToolsResize(): Promise<void>;
  /**
   * Ctrl +/-/0 on one page. Returns the new factor in percent.
   *
   * Per page on purpose: two accounts side by side may need different sizes (a
   * dense table vs. a form), and a per-site factor would silently apply to every
   * account that happens to share the site.
   */
  zoomEmbeddedTab(tabId: string, direction: "in" | "out" | "reset"): Promise<number>;
  /** Pins a page to a fixed CSS viewport; null returns it to adaptive fill. */
  /**
   * Sets a page's fixed CSS viewport.
   *
   * Three answers, because a workspace default exists: `{width,height}` pins
   * this page, `"adaptive"` opts it out of the default, `"inherit"` sends it
   * back to following the default. `null` is accepted as a synonym for
   * `"adaptive"` for older callers.
   */
  setEmbeddedViewport(
    tabId: string,
    mode: { width: number; height: number } | "adaptive" | "inherit" | null,
  ): Promise<{ width: number; height: number } | null | undefined>;
  /**
   * Applies a simulated device, or clears it with `null`.
   *
   * Clearing keeps the device's size as a plain viewport: "stop pretending to be
   * a phone" is not the same request as "go back to filling the cell".
   */
  setEmbeddedDevice(tabId: string, device: EmbeddedDevice | null): Promise<EmbeddedDevice | null>;
  /**
   * Sets a page's background-sleep policy.
   *
   * `"auto"` restores the default (sleep when off stage and idle); `"never"`
   * keeps the page running in the background. Setting `"never"` wakes a page
   * that is already asleep, so the answer is true immediately.
   */
  setEmbeddedSleep(tabId: string, policy: "auto" | "never"): Promise<EmbeddedTab>;
  /**
   * Mutes or unmutes this page's output.
   *
   * A renderer call is a user action, so it also clears/sets the "the user
   * wants sound" flag the AI's automatic mute respects.
   */
  setEmbeddedMuted(tabId: string, muted: boolean): Promise<EmbeddedTab>;
  /** Samples taken so far while the performance tab was open. */
  readEmbeddedPerf(tabId: string): Promise<PerfSample[]>;
  /** Starts or stops the per-thread tracing behind the panel's thread group. */
  setEmbeddedThreadSampling(tabId: string, enabled: boolean): Promise<void>;
  /** The per-thread occupancy snapshot; empty until sampling has started. */
  readEmbeddedThreads(tabId: string): Promise<ThreadSnapshot>;
  /** Which tab of the docked panel owns it. */
  showEmbeddedDevtoolsTab(
    tabId: string,
    tab: "front-end" | "device" | "performance",
  ): Promise<void>;
  findInEmbeddedTab(
    tabId: string,
    text: string,
    options?: { forward?: boolean; findNext?: boolean },
  ): Promise<{ matches: number; activeMatch: number }>;
  stopEmbeddedFind(tabId: string): Promise<void>;
  /**
   * Captures every page on stage as positioned images so a rich HTML overlay can
   * float above the browser. Native views paint over HTML, so the alternative is
   * hiding pages.
   */

  /**
   * Tells main a `<webview>` is attached so it can be driven over CDP.
   *
   * The renderer owns the node; main cannot enumerate guests on its own. The
   * guest id is Electron's id for the guest `webContents`, read off the node
   * once it reports `dom-ready`; `tabId` is what main was already waiting on,
   * so the two halves can be joined.
   */
  registerEmbeddedGuest(guestId: number, tabId?: string, partition?: string): Promise<void>;
  /**
   * Closes the guest's CDP session before its node is removed.
   *
   * Must be awaited before unmounting: detaching after the guest is destroyed
   * takes the native target out from under an in-flight command.
   */
  teardownEmbeddedGuest(guestId: number): Promise<void>;
  /**
   * Fires when a page needs a node mounted.
   *
   * Main cannot create DOM, so it asks; the reply is the `registerEmbeddedGuest`
   * call that follows `dom-ready`. The payload carries everything the node needs
   * at creation time — partition and URL are creation-time attributes.
   */
  onEmbeddedGuestMount(
    listener: (payload: { tabId: string; partition: string; url: string; allowPopups: boolean }) => void,
  ): () => void;
  /** Fires when a page's node may be removed (its session is already closed). */
  onEmbeddedGuestUnmount(listener: (payload: { tabId: string }) => void): () => void;
  /**
   * Fires when main needs a page to paint for a moment (a screenshot).
   *
   * `present: false` puts it back. The reply is `confirmEmbeddedGuestPresented`,
   * which is what lets main wait for a frame instead of guessing with a timer.
   */
  onEmbeddedGuestPresent(
    listener: (payload: { requestId: number; tabId: string; present: boolean }) => void,
  ): () => void;
  /** Renderer → main: the requested presentation is done (or failed). */
  confirmEmbeddedGuestPresented(requestId: number, shown: boolean): Promise<void>;
  /** Renderer → main: a node now has its real box, so the page is readable. */
  confirmEmbeddedGuestLaidOut(tabId: string): Promise<void>;
  /**
   * Moves a page into its own OS window, or back onto the stage when it is
   * already out (toggle). Resolves with the new window id, or `docked: true`
   * after the page came back.
   */
  popOutBrowserTab(tabId: string): Promise<{ windowId?: number; docked?: boolean }>;
  /** Moves a popped-out page back onto the main stage. */
  dockBrowserTab(tabId: string): Promise<{ docked: boolean }>;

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
