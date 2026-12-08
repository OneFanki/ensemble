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
