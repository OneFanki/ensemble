// 应用域 IPC：实例启动、设置、MCP 端点、下载与导入导出确认。

import { app, ipcMain, shell } from "electron";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WorkspaceService } from "@core/service";
import { parseAccountBundle } from "@shared/accounts-transfer";
import { IPC } from "@shared/ipc";
import type { AccountsExportOutcome, AccountsImportPickOutcome, ExportOutcome, ImportPickOutcome } from "@shared/ipc";
import { parseExportFile } from "@shared/transfer";
import type { AppSettings, DownloadAction, McpPatch, SettingsPatch } from "@shared/types";
import { ctx } from "../app-context";
import type { AppContext } from "../app-context";
import { broadcastWorkspace, downloads } from "../app-context";
import { dateStamp, httpAuth, shutdownAndQuit } from "../app-lifecycle";
import { applySettingsPatch, applyTheme } from "../settings-apply";
import { launchSpawnedWindowFromApp, showMainWindow, showOpenDialog, showSaveDialog } from "../tray-menu";
import { checkForUpdate, connectivityProbes, downloadPendingUpdate, installDownloadedUpdate, runConnectivityProbe } from "../updater";
import { flashFocusLabel, publishActiveInstance } from "../windows/focus-label";
import { applyOverlayCompact, clampOverlaySize, currentOverlaySize, hideOverlay, overlayAreaAt, writeOverlayState } from "../windows/overlay";

export function registerAppIpc(ctx: AppContext, workspace: WorkspaceService): void {
  const handle = <T>(channel: string, listener: (...args: any[]) => Promise<T> | T) => {
    ipcMain.handle(channel, async (_event, ...args) => listener(...args));
  };
  handle(IPC.instanceLaunch, async (identityId: string, pathOverride?: string, engineId?: string) => {
    const result = await workspace.launchIdentity(
      String(identityId),
      pathOverride,
      typeof engineId === "string" && engineId ? engineId : undefined,
    );
    broadcastWorkspace();
    return result;
  });

  handle(IPC.instanceLaunchBatch, async (identityIds: string[], engineId?: string) => {
    const result = await workspace.launchIdentities(
      identityIds.map(String),
      typeof engineId === "string" && engineId ? engineId : undefined,
    );
    broadcastWorkspace();
    return result;
  });

  handle(IPC.instanceLaunchView, async (viewId: string, engineId?: string) => {
    const result = await workspace.launchView(
      String(viewId),
      typeof engineId === "string" && engineId ? engineId : undefined,
    );
    broadcastWorkspace();
    return result;
  });

  handle(
    IPC.instanceLaunchViewMember,
    async (viewId: string, identityId: string, engineId?: string) => {
      const result = await workspace.launchViewMember(
        String(viewId),
        String(identityId),
        typeof engineId === "string" && engineId ? engineId : undefined,
      );
      broadcastWorkspace();
      return result;
    },
  );

  handle(IPC.instanceLaunchProfile, async (profileId: string, options?: { url?: string; engineId?: string }) => {
    const result = await workspace.launchProfile(String(profileId), {
      ...(options?.url ? { url: String(options.url) } : {}),
      ...(options?.engineId ? { engineId: String(options.engineId) } : {}),
    });
    broadcastWorkspace();
    return result;
  });

  handle(IPC.instanceClean, async (siteId?: string, engineId?: string) => {
    const result = await workspace.launchCleanSession(
      siteId ? String(siteId) : undefined,
      typeof engineId === "string" && engineId ? engineId : undefined,
    );
    broadcastWorkspace();
    return result;
  });

  handle(IPC.instanceStop, async (id: string) => {
    await workspace.stopInstance(String(id));
    broadcastWorkspace();
  });

  handle(IPC.instanceStopAll, async () => {
    await workspace.stopAll();
    broadcastWorkspace();
  });

  handle(IPC.instanceStopView, async (viewId: string) => {
    await workspace.stopView(String(viewId));
    broadcastWorkspace();
  });

  handle(IPC.instanceFocus, async (id: string) => {
    const instanceId = String(id);
    const focused = await workspace.focusInstance(instanceId);
    // The label is shown from the window rect measured *after* raising, so it
    // lands over the restored window rather than wherever it was minimized to.
    if (focused) {
      const rect = await workspace.instanceWindowRect(instanceId).catch(() => undefined);
      flashFocusLabel(instanceId, rect);
      // Do not wait for the next poll: clicking straight after the raise feels
      // broken if the highlight lags behind.
      publishActiveInstance(instanceId);
    }
    return focused;
  });

  handle(IPC.authCheck, async (identityId: string) => {
    const result = await workspace.checkAuth(String(identityId));
    broadcastWorkspace();
    return result;
  });

  handle(IPC.authCheckAll, async (siteId?: string) => {
    const result = await workspace.checkAllAuth(siteId ? String(siteId) : undefined);
    // One broadcast for the whole batch: the service persisted once.
    broadcastWorkspace();
    return result;
  });

  handle(IPC.authReloginExpired, async (siteId?: string) => {
    const result = await workspace.reloginExpired(siteId ? String(siteId) : undefined);
    broadcastWorkspace();
    return result;
  });

  handle(IPC.authFill, async (identityId: string) => {
    const result = await workspace.fillLogin(String(identityId));
    broadcastWorkspace();
    return result;
  });

  handle(IPC.settingsSave, (patch: SettingsPatch) => {
    applySettingsPatch(patch);
    // The renderer expects the full settings object after a save.
    return workspace.settingsSnapshot();
  });

  handle(IPC.dataExport, async (options: { includeSecrets: boolean; passphrase?: string }) => {
    const { canceled, filePath } = await showSaveDialog({
      title: "导出配置",
      defaultPath: join(app.getPath("documents"), `ensemble-${dateStamp()}.json`),
      filters: [{ name: "Ensemble 配置", extensions: ["json"] }],
    });
    const outcome: ExportOutcome = { canceled: true };
    if (canceled || !filePath) return outcome;
    const passphrase = String(options?.passphrase ?? "");
    const exported = await workspace.exportWorkspace(options?.includeSecrets ? passphrase : undefined);
    writeFileSync(filePath, `${JSON.stringify(exported.file, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    return {
      canceled: false,
      path: filePath,
      counts: exported.counts,
      secretsIncluded: exported.secretsIncluded,
    } satisfies ExportOutcome;
  });

  handle(IPC.dataImportPick, async () => {
    const { canceled, filePaths } = await showOpenDialog({
      title: "导入配置",
      properties: ["openFile"],
      filters: [{ name: "Ensemble 配置", extensions: ["json"] }],
    });
    const outcome: ImportPickOutcome = { canceled: true };
    const filePath = filePaths?.[0];
    if (canceled || !filePath) return outcome;
    let payload: ReturnType<typeof parseExportFile>;
    try {
      payload = parseExportFile(JSON.parse(readFileSync(filePath, "utf8")));
    } catch (error) {
      throw new Error(`无法读取该文件：${(error as Error).message}`);
    }
    ctx.pendingImport = { path: filePath, payload };
    return {
      canceled: false,
      path: filePath,
      preview: {
        version: payload.version,
        exportedAt: payload.exportedAt,
        hasSecrets: Boolean(payload.secrets),
        sites: payload.sites.length,
        identities: payload.identities.length,
        views: payload.views.length,
        flows: payload.flows?.length ?? 0,
        layoutPresets: payload.layoutPresets.length,
        bookmarks: payload.bookmarks?.length ?? 0,
      },
    } satisfies ImportPickOutcome;
  });

  handle(IPC.dataImportApply, (passphrase?: string) => {
    if (!ctx.pendingImport) throw new Error("请先选择要导入的配置文件");
    const { payload } = ctx.pendingImport;
    // Clear only after the merge succeeds: a wrong passphrase throws before any
    // write, and dropping the payload here would force the user to re-pick the
    // very same file just to retype it.
    const result = workspace.importWorkspace(payload, passphrase ? String(passphrase) : undefined);
    ctx.pendingImport = null;
    broadcastWorkspace();
    return result;
  });

  /*
   * Account bundles: sharing a chosen subset of accounts with a colleague.
   *
   * Kept separate from `data:export` above, which is a whole-workspace
   * migration file. A bundle is matched by site URL and username on the
   * receiving side, so it lands correctly in someone else's workspace.
   */
  handle(
    IPC.accountsExport,
    async (options: {
      siteIds: string[];
      identityIds: string[];
      passphrase?: string;
      note?: string;
    }) => {
      const { canceled, filePath } = await showSaveDialog({
        title: "导出账号",
        defaultPath: join(app.getPath("documents"), `ensemble-accounts-${dateStamp()}.json`),
        filters: [{ name: "Ensemble 账号包", extensions: ["json"] }],
      });
      const outcome: AccountsExportOutcome = { canceled: true };
      if (canceled || !filePath) return outcome;
      const passphrase = String(options?.passphrase ?? "");
      const exported = await workspace.exportAccounts({
        siteIds: Array.isArray(options?.siteIds) ? options.siteIds.map(String) : [],
        identityIds: Array.isArray(options?.identityIds) ? options.identityIds.map(String) : [],
        ...(passphrase ? { passphrase } : {}),
        ...(options?.note ? { note: String(options.note) } : {}),
      });
      writeFileSync(filePath, `${JSON.stringify(exported.file, null, 2)}\n`, {
        encoding: "utf8",
        mode: 0o600,
      });
      return {
        canceled: false,
        path: filePath,
        counts: exported.counts,
        secretsIncluded: Boolean(exported.file.secrets),
      } satisfies AccountsExportOutcome;
    },
  );

  handle(IPC.accountsImportPick, async () => {
    const { canceled, filePaths } = await showOpenDialog({
      title: "导入账号",
      properties: ["openFile"],
      filters: [{ name: "Ensemble 账号包", extensions: ["json"] }],
    });
    const outcome: AccountsImportPickOutcome = { canceled: true };
    const filePath = filePaths?.[0];
    if (canceled || !filePath) return outcome;
    let payload: ReturnType<typeof parseAccountBundle>;
    try {
      payload = parseAccountBundle(JSON.parse(readFileSync(filePath, "utf8")));
    } catch (error) {
      throw new Error(`无法读取该文件：${(error as Error).message}`);
    }
    ctx.pendingAccountBundle = { path: filePath, payload };
    return {
      canceled: false,
      path: filePath,
      preview: workspace.previewAccountBundle(payload),
    } satisfies AccountsImportPickOutcome;
  });

  handle(IPC.accountsImportApply, (passphrase?: string) => {
    if (!ctx.pendingAccountBundle) throw new Error("请先选择要导入的账号文件");
    const { payload } = ctx.pendingAccountBundle;
    const result = workspace.importAccountBundle(
      payload,
      passphrase ? String(passphrase) : undefined,
    );
    ctx.pendingAccountBundle = null;
    broadcastWorkspace();
    return { result, snapshot: workspace.snapshot() };
  });

  handle(IPC.mcpInfo, () => ctx.mcpServer?.status());

  handle(IPC.mcpUpdate, async (patch: McpPatch) => {
    if (!ctx.mcpServer) throw new Error("MCP 服务未初始化");
    const status = await ctx.mcpServer.update(patch ?? {});
    return status;
  });

  handle(IPC.downloadsList, () => downloads.list());

  /*
   * One entry point for every toolbar action.
   *
   * `open` and `reveal` are the reason this lives in main: the path stays on
   * this side, and the renderer only ever names an entry by id. A cancelled or
   * interrupted download has no file to open, so those actions no-op instead of
   * failing the whole call.
   */
  handle(IPC.downloadsAct, (action: DownloadAction, id?: string) => {
    const entry = id ? downloads.find(id) : undefined;
    switch (action) {
      case "cancel":
        if (id) downloads.cancel(id);
        break;
      case "remove":
        if (id) downloads.remove(id);
        break;
      case "clear":
        downloads.clear();
        break;
      case "open":
        if (entry?.savePath) void shell.openPath(entry.savePath);
        break;
      case "reveal":
        if (entry?.savePath) shell.showItemInFolder(entry.savePath);
        break;
    }
    return downloads.list();
  });

  handle(IPC.appSetTheme, (theme: AppSettings["theme"]) => {
    applyTheme(theme);
  });

  handle(IPC.appQuit, async () => {
    await shutdownAndQuit();
  });

  handle(IPC.appSpawnWindow, () => {
    launchSpawnedWindowFromApp();
  });

  handle(IPC.appOpenExternal, async (url: string) => {
    // The renderer only ever passes URLs from its own message table, but a
    // compromised renderer would otherwise get a system-browser launch for any
    // scheme. Restrict to the two the UI needs.
    if (!/^https?:\/\//i.test(String(url))) return;
    await shell.openExternal(String(url));
  });

  handle(IPC.appCheckUpdate, async () => {
    const result = await checkForUpdate();
    // A manual check is an explicit ask: show the result for this version even if
    // the user postponed it earlier, otherwise the button would look broken.
    if (result.status === "available") ctx.pendingUpdate = result;
    return result;
  });

  handle(IPC.proxyTestConnectivity, async () => {
    return Promise.all(connectivityProbes().map(runConnectivityProbe));
  });

  handle(IPC.appDownloadUpdate, async () => {
    if (!ctx.pendingUpdate || ctx.pendingUpdate.status !== "available") {
      throw new Error("没有待安装的新版本，请先检查更新。");
    }
    return downloadPendingUpdate(ctx.pendingUpdate);
  });

  handle(IPC.appInstallUpdate, async () => {
    await installDownloadedUpdate();
  });

  handle(IPC.windowMinimize, () => {
    ctx.mainWindow?.minimize();
  });

  handle(IPC.windowToggleMaximize, () => {
    if (!ctx.mainWindow) return false;
    if (ctx.mainWindow.isMaximized()) {
      ctx.mainWindow.unmaximize();
      return false;
    }
    ctx.mainWindow.maximize();
    return true;
  });

  handle(IPC.windowClose, () => {
    ctx.mainWindow?.close();
  });

  handle(IPC.windowShow, () => {
    showMainWindow();
  });

  handle(IPC.httpAuthRespond, (id: string, username: string, password: string) => {
    httpAuth.submit(id, username, password);
  });

  handle(IPC.httpAuthCancel, (id: string) => {
    httpAuth.cancel(id);
  });

  handle(IPC.overlayResize, (size: { width?: number; height?: number }) => {
    if (!ctx.overlayWindow || ctx.overlayWindow.isDestroyed()) return;
    ctx.overlaySize = clampOverlaySize(
      Number(size?.width ?? ctx.overlaySize.width),
      Number(size?.height ?? ctx.overlaySize.height),
    );
    if (ctx.overlayCompact) return;
    const bounds = ctx.overlayWindow.getBounds();
    if (bounds.width !== ctx.overlaySize.width || bounds.height !== ctx.overlaySize.height) {
      ctx.overlayWindow.setBounds({
        ...bounds,
        width: ctx.overlaySize.width,
        height: ctx.overlaySize.height,
      });
    }
    // Persist right away: a resize is a deliberate user action, and the next
    // show re-applies the stored size.
    const [x, y] = ctx.overlayWindow.getPosition();
    if (typeof x === "number" && typeof y === "number") writeOverlayState(x, y);
  });

  handle(IPC.overlayCompact, (compact: boolean) => {
    applyOverlayCompact(compact === true);
  });

  /**
   * Drag support for the collapsed square.
   *
   * The ball is a frameless window with a fixed size, so the renderer cannot move
   * it with CSS. It reports screen coordinates while the pointer is down; with
   * `snap` (pointer released) the window docks to the nearest horizontal edge,
   * which is what makes it feel like a desktop widget rather than a stray window.
   */
  handle(IPC.overlayMove, (position: { x?: number; y?: number; snap?: boolean }) => {
    if (!ctx.overlayWindow || ctx.overlayWindow.isDestroyed()) return;
    const size = currentOverlaySize();
    const rawX = Number(position?.x ?? ctx.overlayWindow.getBounds().x);
    const rawY = Number(position?.y ?? ctx.overlayWindow.getBounds().y);
    let x = Number.isFinite(rawX) ? rawX : 0;
    let y = Number.isFinite(rawY) ? rawY : 0;
    // Resolve the display from the target point, not from where the window still
    // is: a fast drag across monitors would otherwise be clamped to the old one.
    const area = overlayAreaAt(x + size.width / 2, y + size.height / 2);
    const minX = area.x;
    const minY = area.y;
    const maxX = Math.max(minX, area.x + area.width - size.width);
    const maxY = Math.max(minY, area.y + area.height - size.height);
    x = Math.min(Math.max(x, minX), maxX);
    y = Math.min(Math.max(y, minY), maxY);

    if (position?.snap === true) {
      // Only snap horizontally: the ball belongs to an edge, and docking top or
      // bottom would put it under the taskbar or off a full-height window.
      x = x + size.width / 2 < area.x + area.width / 2 ? minX : maxX;
    }
    // setBounds, not setPosition: on Windows a transparent frameless window
    // drifts one pixel taller on every setPosition call (measured at 150% DPI),
    // which made a drag slowly stretch the collapsed square. Naming the size
    // explicitly keeps the window exactly as big as it should be.
    ctx.overlayWindow.setBounds({
      x: Math.round(x),
      y: Math.round(y),
      width: size.width,
      height: size.height,
    });
    if (position?.snap === true) writeOverlayState(Math.round(x), Math.round(y));
  });

  handle(IPC.overlayHide, () => {
    hideOverlay();
  });

}
