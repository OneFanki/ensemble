// 工作区域 IPC：引擎/站点/账号/视图/流程/书签/布局/档案/凭据。

import { clipboard, ipcMain } from "electron";
import type { BookmarkImportSource as DetectSource } from "@core/bookmarks-import";
import { detectBookmarkSources } from "@core/bookmarks-import";
import { WorkspaceService } from "@core/service";
import type { FlowDraft } from "@shared/flows";
import { clampFlowTimeout, FLOW_TIMEOUT_DEFAULT_MS, resolveParams } from "@shared/flows";
import { IPC } from "@shared/ipc";
import type { FlowRunOutcome } from "@shared/ipc";
import { bookmarkDraftSchema, bookmarkFolderDraftSchema, flowDraftSchema, identityDraftSchema, layoutPresetDraftSchema, passwordOwnerSchema, siteDraftSchema, viewDraftSchema } from "@shared/schemas";
import type { BookmarkDraft, BookmarkFolderDraft, BookmarkImportSourceInfo, IdentityDraft, LayoutId, LayoutPresetDraft, PasswordOwner, Platform, SiteDraft, ViewDraft } from "@shared/types";
import { ctx } from "../app-context";
import type { AppContext } from "../app-context";
import { broadcastMessages, broadcastWorkspace, loginCaptures, messageStore, sendPendingLogins } from "../app-context";
import { ensureEmbeddedBrowser } from "../embedded-bridge";
import { openFlowTab } from "../embedded-flows";
import { exportFlowPlaywrightWithDialog } from "../ipc/flow-export";
import { showOpenDialog } from "../tray-menu";

export function registerWorkspaceIpc(ctx: AppContext, workspace: WorkspaceService): void {
  const handle = <T>(channel: string, listener: (...args: any[]) => Promise<T> | T) => {
    ipcMain.handle(channel, async (_event, ...args) => listener(...args));
  };

  handle(IPC.workspaceGet, () => workspace.snapshot());

  handle(IPC.enginesScan, async () => {
    const engines = await workspace.scanAvailableEngines();
    broadcastWorkspace();
    return engines;
  });

  handle(IPC.enginesAddManual, async () => {
    const result = await showOpenDialog({
      title: "选择浏览器可执行文件",
      properties: ["openFile"],
      ...(process.platform === "win32"
        ? { filters: [{ name: "可执行文件", extensions: ["exe"] }] }
        : {}),
    });
    if (result.canceled || result.filePaths.length === 0) {
      return workspace.enginesSnapshot();
    }
    const filePath = result.filePaths[0] as string;
    workspace.addManualEngine(filePath);
    await workspace.scanAvailableEngines();
    broadcastWorkspace();
    return workspace.enginesSnapshot();
  });

  handle(IPC.enginesRemoveManual, async (exePath: string) => {
    workspace.removeManualEngine(String(exePath));
    await workspace.scanAvailableEngines();
    broadcastWorkspace();
    return workspace.enginesSnapshot();
  });

  handle(IPC.siteSave, (draft: SiteDraft) => {
    workspace.saveSite(siteDraftSchema.parse(draft));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.siteDelete, (id: string) => {
    workspace.deleteSite(String(id));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.siteMove, (id: string, toIndex: number) => {
    workspace.moveSite(String(id), Number(toIndex));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.identitySave, async (draft: IdentityDraft) => {
    const parsed = identityDraftSchema.parse(draft);
    const { password, captureToken, ...rest } = parsed;
    // A saved login capture owns the secret; it is released exactly once, here.
    // A second use must fail loudly instead of saving an account with no password.
    let captured: ReturnType<typeof loginCaptures.take>;
    if (captureToken) {
      captured = loginCaptures.take(captureToken);
      if (!captured) throw new Error("这次登录信息已保存过，请重新登录后再试");
    }
    /*
     * The tenant is part of the account for a multi-tenant site, and the form only
     * pre-fills it — a user may well have cleared it. Filling in what the capture
     * actually saw keeps the saved account matching the login that produced it,
     * which is what `hasSavedLogin` compares against on the next sign-in.
     */
    const merged = (() => {
      if (!captured?.extraFields?.length) return rest;
      const already = rest.extraFields ?? [];
      const seen = new Set(already.map((field) => field.label.trim().toLowerCase()));
      const missing = captured.extraFields.filter(
        (field) => field.value.trim() && !seen.has(field.label.trim().toLowerCase()),
      );
      return missing.length ? { ...rest, extraFields: [...already, ...missing] } : rest;
    })();
    // Awaited: writing the vault is asynchronous, and the snapshot returned
    // below is what the form reads to report whether a password is stored.
    // Returning before the write landed made a saved capture look like an
    // account without a password.
    try {
      await workspace.saveIdentity(merged, password ?? captured?.password);
    } catch (error) {
      // Hand the capture back before surfacing the failure. The password lives
      // only in `captured`; without this, one rejected write would retire the
      // prompt and lose the secret, so the account could never be saved from it.
      if (captured) {
        loginCaptures.restore(captured);
        sendPendingLogins();
      }
      throw error;
    }
    broadcastWorkspace();
    // The saved entry leaves the pending list; the bar and the panel read the
    // same list, so both stop offering it.
    if (captured) {
      sendPendingLogins();
      /*
       * The message-centre row for this capture is read now, because saving it
       * *is* reading it. Without this the unread dot stayed lit right after the
       * user had dealt with the only thing in the list — the interface claiming
       * there was news when there was none.
       */
      if (messageStore().markReadByCaptureToken(captured.token)) broadcastMessages();
    }
    return workspace.snapshot();
  });
  handle(IPC.identityDelete, (id: string) => {
    workspace.deleteIdentity(String(id));
    broadcastWorkspace();
    return workspace.snapshot();
  });
  handle(IPC.identityLinkSite, (identityIds: unknown, siteId: unknown) => {
    const ids = Array.isArray(identityIds)
      ? identityIds.filter((id): id is string => typeof id === "string" && id.length > 0)
      : [];
    if (ids.length === 0) throw new Error("请先选择账号");
    workspace.linkIdentitiesToSite(ids, String(siteId));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.identityRebuildProfile, async (id: string) => {
    await workspace.rebuildIdentityProfile(String(id));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.identityDetachReference, (id: string) => {
    workspace.detachReference(String(id));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.viewCopyToSite, (viewId: string, targetSiteId: string) => {
    const result = workspace.copyViewToSite(String(viewId), String(targetSiteId));
    broadcastWorkspace();
    return result;
  });

  handle(IPC.siteAcceptOrigin, (siteId: string) => {
    workspace.acceptSiteOrigin(String(siteId));
    broadcastWorkspace();
  });

  handle(IPC.siteOriginNotice, () => workspace.takeOriginNotice());

  handle(IPC.viewSave, (draft: ViewDraft) => {
    workspace.saveView(viewDraftSchema.parse(draft));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.viewDelete, (id: string) => {
    workspace.deleteView(String(id));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.viewMove, (id: string, toIndex: number) => {
    workspace.moveView(String(id), Number(toIndex));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.viewSetLayout, (viewId: string, layoutId: LayoutId) => {
    workspace.setViewLayout(String(viewId), String(layoutId));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.viewSetSlots, (viewId: string, assignments: Record<string, number>) => {
    workspace.setViewSlotAssignments(String(viewId), assignments);
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.viewRetile, async (viewId: string) => {
    await workspace.retileView(String(viewId));
  });

  handle(IPC.flowSave, (draft: FlowDraft) => {
    workspace.saveFlow(flowDraftSchema.parse(draft));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.flowDelete, (id: string) => {
    workspace.deleteFlow(String(id));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.bookmarkSave, (draft: BookmarkDraft) => {
    workspace.saveBookmark(bookmarkDraftSchema.parse(draft));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.bookmarkFavicon, (id: string, favicon?: string) => {
    workspace.setBookmarkFavicon(String(id), favicon ? String(favicon) : undefined);
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.bookmarkDelete, (id: string) => {
    workspace.deleteBookmark(String(id));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.bookmarkDeleteBulk, (bookmarkIds: unknown, folderIds: unknown) => {
    const bookmarks = Array.isArray(bookmarkIds) ? bookmarkIds.map((id) => String(id)) : [];
    const folders = Array.isArray(folderIds) ? folderIds.map((id) => String(id)) : [];
    workspace.deleteBookmarksBulk(bookmarks, folders);
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.bookmarkMove, (id: string, toIndex: number) => {
    workspace.moveBookmark(String(id), Number(toIndex));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.bookmarkFolderSave, (draft: BookmarkFolderDraft) => {
    workspace.saveBookmarkFolder(bookmarkFolderDraftSchema.parse(draft));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.bookmarkFolderDelete, (id: string) => {
    workspace.deleteBookmarkFolder(String(id));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.bookmarkFolderMove, (id: string, toIndex: number) => {
    workspace.moveBookmarkFolder(String(id), Number(toIndex));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  /*
   * Import sources are detected per listing and kept here: the renderer
   * addresses one by opaque id, so the file paths never cross the bridge and a
   * stale id is answered with the readable "没有可导入的来源" rather than a
   * wrong file being read.
   */
  let importSources: Array<DetectSource & { id: string }> = [];
  handle(IPC.bookmarkImportSources, () => {
    importSources = detectBookmarkSources(process.platform as Platform).map((source, index) => ({
      ...source,
      id: `src-${index}`,
    }));
    return importSources.map(({ file: _file, ...rest }) => rest) satisfies BookmarkImportSourceInfo[];
  });

  handle(IPC.bookmarkImport, async (id: string) => {
    const source = importSources.find((item) => item.id === String(id));
    if (!source) throw new Error("导入来源已过期，请重新打开导入窗口");
    const imported = await workspace.importBookmarksFromSource(source);
    broadcastWorkspace();
    return { snapshot: workspace.snapshot(), imported };
  });

  handle(
    IPC.flowRun,
    async (input: {
      flowId: string;
      identityId?: string;
      params?: Record<string, string>;
      tabId?: string;
      /** How long the run may take; clamped to the supported range. */
      timeoutMs?: number;
    }): Promise<FlowRunOutcome> => {
      const flow = workspace.snapshot().flows.find((item) => item.id === String(input?.flowId));
      if (!flow) throw new Error("流程不存在");
      const { values } = resolveParams(flow.params, input?.params ?? {});
      const opened = await openFlowTab(flow, input?.identityId, input?.tabId);
      const site = workspace.findSite(flow.siteId);
      if (!site) throw new Error("流程所属站点不存在");
      const run = await ensureEmbeddedBrowser().runFlow(opened.tabId, flow.steps, {
        baseUrl: site.baseUrl,
        vars: values,
        timeoutMs: clampFlowTimeout(input?.timeoutMs ?? FLOW_TIMEOUT_DEFAULT_MS),
      });
      return {
        tabId: opened.tabId,
        ...(opened.identityId ? { identityId: opened.identityId } : {}),
        run,
      };
    },
  );
  handle(IPC.flowExportPlaywright, (flowId: string) =>
    exportFlowPlaywrightWithDialog(workspace, String(flowId ?? ""), ctx.mainWindow),
  );

  handle(IPC.layoutPresetSave, (draft: LayoutPresetDraft) => {
    const preset = workspace.saveLayoutPreset(layoutPresetDraftSchema.parse(draft));
    broadcastWorkspace();
    return preset;
  });

  handle(IPC.layoutPresetDelete, (id: LayoutId) => {
    workspace.deleteLayoutPreset(String(id));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  // Profiles live in settings, and the service emits on every change, so
  // `broadcastWorkspace` has already gone out by the time these return. The
  // reply carries the settings object because the caller renders the new row
  // from it instead of waiting for the broadcast.
  handle(IPC.profileCreate, (name: string) => workspace.createProfile(String(name ?? "")));
  handle(IPC.profileRename, (id: string, name: string) =>
    workspace.renameProfile(String(id), String(name ?? "")),
  );
  handle(IPC.profileDelete, (id: string) => workspace.deleteProfile(String(id)));
  handle(IPC.profileSetDefault, (id: string) => workspace.setDefaultProfile(String(id)));
  handle(IPC.profileMergeStatus, () => ({
    pending: workspace.profileMergePending(),
    profiles: workspace.mergeableProfiles(),
  }));
  handle(IPC.profileMergeApply, () => workspace.mergeProfilesToDefault());
  handle(IPC.profileMergeKeep, () => workspace.keepProfiles());

  handle(IPC.credentialsSet, async (owner: PasswordOwner, password: string) => {
    await workspace.setPassword(passwordOwnerSchema.parse(owner), String(password));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.credentialsClear, (owner: PasswordOwner) => {
    workspace.clearPassword(passwordOwnerSchema.parse(owner));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.credentialsCopy, async (owner: PasswordOwner) => {
    const password = await workspace.copyPassword(passwordOwnerSchema.parse(owner));
    if (!password) return false;
    await clipboard.writeText(password);
    setTimeout(() => {
      void clipboard.readText().then((current) => {
        if (current === password) clipboard.clear();
      });
    }, 30_000);
    return true;
  });

  handle(IPC.credentialsUnlock, (password: string) => workspace.unlockVault(String(password)));

  handle(IPC.credentialsLock, () => {
    workspace.lockVault();
    return workspace.snapshot();
  });

  handle(IPC.credentialsSetMaster, async (password: string) => {
    await workspace.setMasterPassword(String(password));
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.credentialsRemoveMaster, async () => {
    await workspace.removeMasterPassword();
    broadcastWorkspace();
    return workspace.snapshot();
  });

  handle(IPC.credentialsChangeMaster, async (current: string, next: string) => {
    const changed = await workspace.changeMasterPassword(String(current), String(next));
    if (changed) broadcastWorkspace();
    return changed;
  });
}
