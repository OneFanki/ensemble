import type { EmbeddedState } from "@shared/embedded";
import { type ApprovalRequest, type EnsembleApi, type HttpAuthChallenge, IPC } from "@shared/ipc";
import type {
  AiActivityRecord,
  AiPageAction,
  AppMessageView,
  AutoFillReport,
  DownloadEntry,
  FocusLabelPayload,
  LoginCaptureNotice,
  McpStatus,
  ViewRestoreOutcome,
  WorkspaceSnapshot,
} from "@shared/types";
import type { UpdateCheckResult, UpdateProgress } from "@shared/update";
import { contextBridge, ipcRenderer } from "electron";

const api: EnsembleApi = {
  getWorkspace: () => ipcRenderer.invoke(IPC.workspaceGet),
  onWorkspaceChanged: (listener: (snapshot: WorkspaceSnapshot) => void) => {
    const handler = (_event: unknown, snapshot: WorkspaceSnapshot) => listener(snapshot);
    ipcRenderer.on(IPC.workspaceChanged, handler);
    return () => ipcRenderer.removeListener(IPC.workspaceChanged, handler);
  },

  scanEngines: () => ipcRenderer.invoke(IPC.enginesScan),
  addManualEngine: () => ipcRenderer.invoke(IPC.enginesAddManual),
  removeManualEngine: (exePath) => ipcRenderer.invoke(IPC.enginesRemoveManual, exePath),

  saveSite: (draft) => ipcRenderer.invoke(IPC.siteSave, draft),
  deleteSite: (id) => ipcRenderer.invoke(IPC.siteDelete, id),
  moveSite: (id, toIndex) => ipcRenderer.invoke(IPC.siteMove, id, toIndex),
  saveIdentity: (draft) => ipcRenderer.invoke(IPC.identitySave, draft),
  deleteIdentity: (id) => ipcRenderer.invoke(IPC.identityDelete, id),
  linkIdentitiesToSite: (identityIds, siteId) =>
    ipcRenderer.invoke(IPC.identityLinkSite, identityIds, siteId),
  rebuildIdentityProfile: (id) => ipcRenderer.invoke(IPC.identityRebuildProfile, id),
  detachReference: (id) => ipcRenderer.invoke(IPC.identityDetachReference, id),
  saveView: (draft) => ipcRenderer.invoke(IPC.viewSave, draft),
  deleteView: (id) => ipcRenderer.invoke(IPC.viewDelete, id),
  moveView: (id, toIndex) => ipcRenderer.invoke(IPC.viewMove, id, toIndex),
  setViewLayout: (viewId, layoutId) => ipcRenderer.invoke(IPC.viewSetLayout, viewId, layoutId),
  setViewSlotAssignments: (viewId, assignments) =>
    ipcRenderer.invoke(IPC.viewSetSlots, viewId, assignments),
  retileView: (viewId) => ipcRenderer.invoke(IPC.viewRetile, viewId),
  copyViewToSite: (viewId, targetSiteId) =>
    ipcRenderer.invoke(IPC.viewCopyToSite, viewId, targetSiteId),
  saveFlow: (draft) => ipcRenderer.invoke(IPC.flowSave, draft),
  deleteFlow: (id) => ipcRenderer.invoke(IPC.flowDelete, id),
  runFlow: (input) => ipcRenderer.invoke(IPC.flowRun, input),
  exportFlowPlaywright: (flowId) => ipcRenderer.invoke(IPC.flowExportPlaywright, flowId),
  saveBookmark: (draft) => ipcRenderer.invoke(IPC.bookmarkSave, draft),
  setBookmarkFavicon: (id, favicon) => ipcRenderer.invoke(IPC.bookmarkFavicon, id, favicon),
  deleteBookmark: (id) => ipcRenderer.invoke(IPC.bookmarkDelete, id),
  deleteBookmarksBulk: (bookmarkIds, folderIds) =>
    ipcRenderer.invoke(IPC.bookmarkDeleteBulk, bookmarkIds, folderIds),
  moveBookmark: (id, toIndex) => ipcRenderer.invoke(IPC.bookmarkMove, id, toIndex),
  saveBookmarkFolder: (draft) => ipcRenderer.invoke(IPC.bookmarkFolderSave, draft),
  deleteBookmarkFolder: (id) => ipcRenderer.invoke(IPC.bookmarkFolderDelete, id),
  moveBookmarkFolder: (id, toIndex) => ipcRenderer.invoke(IPC.bookmarkFolderMove, id, toIndex),
  bookmarkImportSources: () => ipcRenderer.invoke(IPC.bookmarkImportSources),
  bookmarkImport: (id) => ipcRenderer.invoke(IPC.bookmarkImport, id),
  acceptSiteOrigin: (siteId) => ipcRenderer.invoke(IPC.siteAcceptOrigin, siteId),
  takeOriginNotice: () => ipcRenderer.invoke(IPC.siteOriginNotice),
  saveLayoutPreset: (draft) => ipcRenderer.invoke(IPC.layoutPresetSave, draft),
  deleteLayoutPreset: (id) => ipcRenderer.invoke(IPC.layoutPresetDelete, id),
  createProfile: (name) => ipcRenderer.invoke(IPC.profileCreate, name),
  renameProfile: (id, name) => ipcRenderer.invoke(IPC.profileRename, id, name),
  deleteProfile: (id) => ipcRenderer.invoke(IPC.profileDelete, id),
  setDefaultProfile: (id) => ipcRenderer.invoke(IPC.profileSetDefault, id),
  profileMergeStatus: () => ipcRenderer.invoke(IPC.profileMergeStatus),
  mergeProfilesToDefault: () => ipcRenderer.invoke(IPC.profileMergeApply),
  keepProfiles: () => ipcRenderer.invoke(IPC.profileMergeKeep),
  exportWorkspace: (options) => ipcRenderer.invoke(IPC.dataExport, options),
  pickImport: () => ipcRenderer.invoke(IPC.dataImportPick),
  applyImport: (passphrase) => ipcRenderer.invoke(IPC.dataImportApply, passphrase),
  exportAccounts: (options) => ipcRenderer.invoke(IPC.accountsExport, options),
  pickAccountsImport: () => ipcRenderer.invoke(IPC.accountsImportPick),
  applyAccountsImport: (passphrase) => ipcRenderer.invoke(IPC.accountsImportApply, passphrase),
  saveSettings: (patch) => ipcRenderer.invoke(IPC.settingsSave, patch),
  testProxyConnectivity: () => ipcRenderer.invoke(IPC.proxyTestConnectivity),

  mcpStatus: () => ipcRenderer.invoke(IPC.mcpInfo),
  updateMcp: (patch) => ipcRenderer.invoke(IPC.mcpUpdate, patch),
  onMcpChanged: (listener) => {
    const handler = (_event: unknown, status: McpStatus) => listener(status);
    ipcRenderer.on(IPC.mcpChanged, handler);
    return () => ipcRenderer.removeListener(IPC.mcpChanged, handler);
  },
  onOpenSettings: (listener: () => void) => {
    const handler = () => listener();
    ipcRenderer.on(IPC.appOpenSettings, handler);
    return () => ipcRenderer.removeListener(IPC.appOpenSettings, handler);
  },
  listDownloads: () => ipcRenderer.invoke(IPC.downloadsList),
  actOnDownload: (action, id) => ipcRenderer.invoke(IPC.downloadsAct, action, id),
  onDownloadsChanged: (listener) => {
    const handler = (_event: unknown, entries: DownloadEntry[]) => listener(entries);
    ipcRenderer.on(IPC.downloadsChanged, handler);
    return () => ipcRenderer.removeListener(IPC.downloadsChanged, handler);
  },
  onAiPageAction: (listener) => {
    const handler = (_event: unknown, action: AiPageAction) => listener(action);
    ipcRenderer.on(IPC.aiPageAction, handler);
    return () => ipcRenderer.removeListener(IPC.aiPageAction, handler);
  },

  setPassword: (owner, password) => ipcRenderer.invoke(IPC.credentialsSet, owner, password),
  clearPassword: (owner) => ipcRenderer.invoke(IPC.credentialsClear, owner),
  copyPassword: (owner) => ipcRenderer.invoke(IPC.credentialsCopy, owner),
  unlockVault: (password) => ipcRenderer.invoke(IPC.credentialsUnlock, password),
  lockVault: () => ipcRenderer.invoke(IPC.credentialsLock),
  setMasterPassword: (password) => ipcRenderer.invoke(IPC.credentialsSetMaster, password),
  removeMasterPassword: () => ipcRenderer.invoke(IPC.credentialsRemoveMaster),
  changeMasterPassword: (current, next) =>
    ipcRenderer.invoke(IPC.credentialsChangeMaster, current, next),

  launchIdentity: (identityId, pathOverride, engineId) =>
    ipcRenderer.invoke(IPC.instanceLaunch, identityId, pathOverride, engineId),
  launchIdentities: (identityIds, engineId) =>
    ipcRenderer.invoke(IPC.instanceLaunchBatch, identityIds, engineId),
  launchView: (viewId, engineId) =>
    ipcRenderer.invoke(IPC.instanceLaunchView, viewId, engineId),
  launchViewMember: (viewId, identityId, engineId) =>
    ipcRenderer.invoke(IPC.instanceLaunchViewMember, viewId, identityId, engineId),
  launchCleanSession: (siteId, engineId) =>
    ipcRenderer.invoke(IPC.instanceClean, siteId, engineId),
  launchProfile: (profileId, options) =>
    ipcRenderer.invoke(IPC.instanceLaunchProfile, profileId, options),
  stopInstance: (id) => ipcRenderer.invoke(IPC.instanceStop, id),
  stopAll: () => ipcRenderer.invoke(IPC.instanceStopAll),
  stopView: (viewId) => ipcRenderer.invoke(IPC.instanceStopView, viewId),
  focusInstance: (id) => ipcRenderer.invoke(IPC.instanceFocus, id),
  onActiveInstance: (listener: (instanceId: string | null) => void) => {
    const handler = (_event: unknown, instanceId: string | null) => listener(instanceId);
    ipcRenderer.on(IPC.instanceActive, handler);
    return () => ipcRenderer.removeListener(IPC.instanceActive, handler);
  },
  onFocusLabelShow: (listener: (payload: FocusLabelPayload) => void) => {
    const handler = (_event: unknown, payload: FocusLabelPayload) => listener(payload);
    ipcRenderer.on(IPC.focusLabelShow, handler);
    return () => ipcRenderer.removeListener(IPC.focusLabelShow, handler);
  },
  checkAuth: (identityId) => ipcRenderer.invoke(IPC.authCheck, identityId),
  checkAllAuth: (siteId) => ipcRenderer.invoke(IPC.authCheckAll, siteId),
  reloginExpired: (siteId) => ipcRenderer.invoke(IPC.authReloginExpired, siteId),
  fillLogin: (identityId) => ipcRenderer.invoke(IPC.authFill, identityId),
  onFindRequested: (listener: () => void) => {
    const handler = () => listener();
    ipcRenderer.on(IPC.embeddedFindRequested, handler);
    return () => ipcRenderer.removeListener(IPC.embeddedFindRequested, handler);
  },
  onAutoFilled: (listener: (report: AutoFillReport) => void) => {
    const handler = (_event: unknown, report: AutoFillReport) => listener(report);
    ipcRenderer.on(IPC.authAutoFilled, handler);
    return () => ipcRenderer.removeListener(IPC.authAutoFilled, handler);
  },
  onViewRestored: (listener: (outcome: ViewRestoreOutcome) => void) => {
    const handler = (_event: unknown, outcome: ViewRestoreOutcome) => listener(outcome);
    ipcRenderer.on(IPC.viewRestored, handler);
    return () => ipcRenderer.removeListener(IPC.viewRestored, handler);
  },

  resizeOverlay: (size) => ipcRenderer.invoke(IPC.overlayResize, size),
  setOverlayCompact: (compact) => ipcRenderer.invoke(IPC.overlayCompact, compact),
  moveOverlay: (position) => ipcRenderer.invoke(IPC.overlayMove, position),
  hideOverlay: () => ipcRenderer.invoke(IPC.overlayHide),

  getEmbeddedState: () => ipcRenderer.invoke(IPC.embeddedStateGet),
  onEmbeddedState: (listener: (state: EmbeddedState) => void) => {
    const handler = (_event: unknown, state: EmbeddedState) => listener(state);
    ipcRenderer.on(IPC.embeddedState, handler);
    return () => ipcRenderer.removeListener(IPC.embeddedState, handler);
  },
  onEmbeddedPage: (listener: () => void) => {
    const handler = () => listener();
    ipcRenderer.on(IPC.embeddedPage, handler);
    return () => ipcRenderer.removeListener(IPC.embeddedPage, handler);
  },
  onEmbeddedZoomNotice: (listener: (notice: { tabId: string; zoom: number }) => void) => {
    const handler = (_event: unknown, notice: { tabId: string; zoom: number }) => listener(notice);
    ipcRenderer.on(IPC.embeddedZoomNotice, handler);
    return () => ipcRenderer.removeListener(IPC.embeddedZoomNotice, handler);
  },
  setEmbeddedStage: (stage) => {
    ipcRenderer.send(IPC.embeddedStage, stage);
  },
  openEmbeddedTab: (input) => ipcRenderer.invoke(IPC.embeddedOpen, input),
  openEmbeddedTabInView: (viewId, options) =>
    ipcRenderer.invoke(IPC.embeddedOpenInView, viewId, options),
  openEmbeddedTabInSlot: (viewId, slotIndex, options) =>
    ipcRenderer.invoke(IPC.embeddedOpenInSlot, viewId, slotIndex, options),
  openEmbeddedTabInInstance: (instanceId) =>
    ipcRenderer.invoke(IPC.embeddedOpenInInstance, instanceId),
  duplicateEmbeddedTab: (tabId) => ipcRenderer.invoke(IPC.embeddedDuplicate, tabId),
  closeOtherEmbeddedTabs: (tabId) => ipcRenderer.invoke(IPC.embeddedCloseOthers, tabId),
  openEmbeddedIdentity: (identityId) => ipcRenderer.invoke(IPC.embeddedOpenIdentity, identityId),
  openEmbeddedView: (viewId) => ipcRenderer.invoke(IPC.embeddedOpenView, viewId),
  onLoginCaptured: (listener: (notice: LoginCaptureNotice) => void) => {
    const handler = (_event: unknown, notice: LoginCaptureNotice) => listener(notice);
    ipcRenderer.on(IPC.embeddedLoginCaptured, handler);
    return () => ipcRenderer.removeListener(IPC.embeddedLoginCaptured, handler);
  },
  pendingLogins: () => ipcRenderer.invoke(IPC.embeddedLoginPending),
  onPendingLoginsChanged: (listener: (list: LoginCaptureNotice[]) => void) => {
    const handler = (_event: unknown, list: LoginCaptureNotice[]) => listener(list);
    ipcRenderer.on(IPC.embeddedLoginChanged, handler);
    return () => ipcRenderer.removeListener(IPC.embeddedLoginChanged, handler);
  },
  dismissLoginCapture: (token) => ipcRenderer.invoke(IPC.embeddedLoginDismiss, token),
  listMessages: () => ipcRenderer.invoke(IPC.messagesList),
  addMessage: (input) => ipcRenderer.invoke(IPC.messagesAdd, input),
  markMessageRead: (id) => ipcRenderer.invoke(IPC.messagesRead, id),
  markAllMessagesRead: () => ipcRenderer.invoke(IPC.messagesReadAll),
  removeMessage: (id) => ipcRenderer.invoke(IPC.messagesRemove, id),
  clearMessages: () => ipcRenderer.invoke(IPC.messagesClear),
  onMessagesChanged: (listener: (list: AppMessageView[]) => void) => {
    const handler = (_event: unknown, list: AppMessageView[]) => listener(list);
    ipcRenderer.on(IPC.messagesChanged, handler);
    return () => ipcRenderer.removeListener(IPC.messagesChanged, handler);
  },
  listAiActivity: () => ipcRenderer.invoke(IPC.aiActivityList),
  clearAiActivity: () => ipcRenderer.invoke(IPC.aiActivityClear),
  onAiActivityChanged: (listener: (list: AiActivityRecord[]) => void) => {
    const handler = (_event: unknown, list: AiActivityRecord[]) => listener(list);
    ipcRenderer.on(IPC.aiActivityChanged, handler);
    return () => ipcRenderer.removeListener(IPC.aiActivityChanged, handler);
  },
  onApprovalRequest: (listener: (request: ApprovalRequest) => void) => {
    const handler = (_event: unknown, request: ApprovalRequest) => listener(request);
    ipcRenderer.on(IPC.approvalRequest, handler);
    return () => ipcRenderer.removeListener(IPC.approvalRequest, handler);
  },
  onApprovalDismiss: (listener: () => void) => {
    const handler = () => listener();
    ipcRenderer.on(IPC.approvalDismiss, handler);
    return () => ipcRenderer.removeListener(IPC.approvalDismiss, handler);
  },
  respondApproval: (id, decision) => ipcRenderer.invoke(IPC.approvalRespond, id, decision),
  cancelApproval: (id) => ipcRenderer.invoke(IPC.approvalCancel, id),
  currentApproval: () => ipcRenderer.invoke(IPC.approvalCurrent),
  closeEmbeddedTab: (tabId, options) => ipcRenderer.invoke(IPC.embeddedClose, tabId, options),
  activateEmbeddedTab: (tabId) => ipcRenderer.invoke(IPC.embeddedActivate, tabId),
  navigateEmbeddedTab: (tabId, url) => ipcRenderer.invoke(IPC.embeddedNavigate, tabId, url),
  embeddedBack: (tabId) => ipcRenderer.invoke(IPC.embeddedBack, tabId),
  embeddedForward: (tabId) => ipcRenderer.invoke(IPC.embeddedForward, tabId),
  reloadEmbeddedTab: (tabId) => ipcRenderer.invoke(IPC.embeddedReload, tabId),
  clearCacheReloadEmbeddedTab: (tabId) =>
    ipcRenderer.invoke(IPC.embeddedClearCacheReload, tabId),
  activateEmbeddedView: (viewId) => ipcRenderer.invoke(IPC.embeddedViewActivate, viewId),
  createEmbeddedView: (input) => ipcRenderer.invoke(IPC.embeddedViewCreate, input),
  launchEmbeddedIdentities: (identityIds) =>
    ipcRenderer.invoke(IPC.embeddedLaunchBatch, identityIds),
  setDevtoolsParked: (parked) => ipcRenderer.invoke(IPC.embeddedDevtoolsPark, parked),
  setEmbeddedViewLayout: (viewId, layoutId) =>
    ipcRenderer.invoke(IPC.embeddedViewLayout, viewId, layoutId),
  groupLooseTabs: (layoutId) => ipcRenderer.invoke(IPC.embeddedGroupLoose, layoutId),
  setEmbeddedViewSlots: (viewId, rects) => ipcRenderer.invoke(IPC.embeddedViewSlots, viewId, rects),
  pinEmbeddedTab: (viewId, slotIndex, tabId) =>
    ipcRenderer.invoke(IPC.embeddedViewPin, viewId, slotIndex, tabId),
  splitEmbeddedTabIntoSlot: (viewId, slotIndex, pageId) =>
    ipcRenderer.invoke(IPC.embeddedViewSplit, viewId, slotIndex, pageId),
  unsplitEmbeddedSlot: (viewId, slotIndex) =>
    ipcRenderer.invoke(IPC.embeddedViewUnsplit, viewId, slotIndex),
  renameEmbeddedView: (viewId, name) => ipcRenderer.invoke(IPC.embeddedViewRename, viewId, name),
  colorEmbeddedView: (viewId, color) => ipcRenderer.invoke(IPC.embeddedViewColor, viewId, color),
  collapseEmbeddedView: (viewId, collapsed) =>
    ipcRenderer.invoke(IPC.embeddedViewCollapse, viewId, collapsed),
  closeEmbeddedView: (viewId, mode) => ipcRenderer.invoke(IPC.embeddedViewClose, viewId, mode),
  dropEmbeddedTab: (tabId, target) => ipcRenderer.invoke(IPC.embeddedDropTab, tabId, target),
  dropEmbeddedInstance: (sourceInstanceId, targetInstanceId, edge) =>
    ipcRenderer.invoke(IPC.embeddedDropInstance, sourceInstanceId, targetInstanceId, edge),
  fillEmbeddedLogin: (tabId) => ipcRenderer.invoke(IPC.embeddedFill, tabId),
  openEmbeddedDevTools: (tabId) => ipcRenderer.invoke(IPC.embeddedDevTools, tabId),
  closeEmbeddedDevTools: (tabId) => ipcRenderer.invoke(IPC.embeddedDevToolsClose, tabId),
  resizeEmbeddedDevTools: (tabId) => ipcRenderer.invoke(IPC.embeddedDevToolsResize, tabId),
  endEmbeddedDevToolsResize: () => ipcRenderer.invoke(IPC.embeddedDevToolsResizeEnd),
  zoomEmbeddedTab: (tabId, direction) => ipcRenderer.invoke(IPC.embeddedZoom, tabId, direction),
  setEmbeddedViewport: (tabId, size) => ipcRenderer.invoke(IPC.embeddedViewport, tabId, size),
  setEmbeddedDevice: (tabId, device) => ipcRenderer.invoke(IPC.embeddedDevice, tabId, device),
  setEmbeddedSleep: (tabId, policy) => ipcRenderer.invoke(IPC.embeddedSleep, tabId, policy),
  setEmbeddedMuted: (tabId, muted) => ipcRenderer.invoke(IPC.embeddedMuted, tabId, muted),
  readEmbeddedPerf: (tabId) => ipcRenderer.invoke(IPC.embeddedPerf, tabId),
  setEmbeddedThreadSampling: (tabId, enabled) =>
    ipcRenderer.invoke(IPC.embeddedThreads, tabId, enabled),
  readEmbeddedThreads: (tabId) => ipcRenderer.invoke(IPC.embeddedThreadSnapshot, tabId),
  showEmbeddedDevtoolsTab: (tabId, tab) =>
    ipcRenderer.invoke(IPC.embeddedDevtoolsTab, tabId, tab),
  findInEmbeddedTab: (tabId, text, options) =>
    ipcRenderer.invoke(IPC.embeddedFind, tabId, text, options),
  stopEmbeddedFind: (tabId) => ipcRenderer.invoke(IPC.embeddedStopFind, tabId),
  registerEmbeddedGuest: (guestId, tabId, partition) =>
    ipcRenderer.invoke(IPC.embeddedGuestRegister, guestId, tabId, partition),
  teardownEmbeddedGuest: (guestId) => ipcRenderer.invoke(IPC.embeddedGuestTeardown, guestId),
  onEmbeddedGuestMount: (listener) => {
    const handler = (_event: unknown, payload: Parameters<typeof listener>[0]) => listener(payload);
    ipcRenderer.on(IPC.embeddedGuestMount, handler);
    return () => ipcRenderer.removeListener(IPC.embeddedGuestMount, handler);
  },
  onEmbeddedGuestUnmount: (listener) => {
    const handler = (_event: unknown, payload: { tabId: string }) => listener(payload);
    ipcRenderer.on(IPC.embeddedGuestUnmount, handler);
    return () => ipcRenderer.removeListener(IPC.embeddedGuestUnmount, handler);
  },
  onEmbeddedGuestPresent: (listener) => {
    const handler = (
      _event: unknown,
      payload: { requestId: number; tabId: string; present: boolean },
    ) => listener(payload);
    ipcRenderer.on(IPC.embeddedGuestPresent, handler);
    return () => ipcRenderer.removeListener(IPC.embeddedGuestPresent, handler);
  },
  confirmEmbeddedGuestPresented: (requestId, shown) =>
    ipcRenderer.invoke(IPC.embeddedGuestPresented, requestId, shown),
  confirmEmbeddedGuestLaidOut: (tabId) =>
    ipcRenderer.invoke(IPC.embeddedGuestLaidOut, tabId),
  popOutBrowserTab: (tabId) => ipcRenderer.invoke(IPC.embeddedTabPopOut, tabId),
  dockBrowserTab: (tabId) => ipcRenderer.invoke(IPC.embeddedTabDock, tabId),

  saveAppSettings: (patch) => ipcRenderer.invoke(IPC.settingsSave, patch),
  setTheme: (theme) => ipcRenderer.invoke(IPC.appSetTheme, theme),
  quitApp: () => ipcRenderer.invoke(IPC.appQuit),
  spawnWindow: () => ipcRenderer.invoke(IPC.appSpawnWindow),
  openExternal: (url) => ipcRenderer.invoke(IPC.appOpenExternal, url),
  checkUpdate: () => ipcRenderer.invoke(IPC.appCheckUpdate),
  downloadUpdate: () => ipcRenderer.invoke(IPC.appDownloadUpdate),
  installUpdate: () => ipcRenderer.invoke(IPC.appInstallUpdate),
  onUpdateAvailable: (listener: (result: UpdateCheckResult) => void) => {
    const handler = (_event: unknown, result: UpdateCheckResult) => listener(result);
    ipcRenderer.on(IPC.appUpdateAvailable, handler);
    return () => ipcRenderer.removeListener(IPC.appUpdateAvailable, handler);
  },
  onUpdateProgress: (listener: (progress: UpdateProgress) => void) => {
    const handler = (_event: unknown, progress: UpdateProgress) => listener(progress);
    ipcRenderer.on(IPC.appUpdateProgress, handler);
    return () => ipcRenderer.removeListener(IPC.appUpdateProgress, handler);
  },

  minimizeWindow: () => ipcRenderer.invoke(IPC.windowMinimize),
  toggleMaximizeWindow: () => ipcRenderer.invoke(IPC.windowToggleMaximize),
  closeWindow: () => ipcRenderer.invoke(IPC.windowClose),
  showWindow: () => ipcRenderer.invoke(IPC.windowShow),

  onHttpAuthChallenge: (listener: (challenge: HttpAuthChallenge) => void) => {
    const handler = (_event: unknown, challenge: HttpAuthChallenge) => listener(challenge);
    ipcRenderer.on(IPC.httpAuthChallenge, handler);
    return () => ipcRenderer.removeListener(IPC.httpAuthChallenge, handler);
  },
  httpAuthRespond: (id, username, password) =>
    ipcRenderer.invoke(IPC.httpAuthRespond, id, username, password),
  httpAuthCancel: (id) => ipcRenderer.invoke(IPC.httpAuthCancel, id),
};

contextBridge.exposeInMainWorld("ensemble", api);
