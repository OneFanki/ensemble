
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, nativeTheme, net, safeStorage, screen, session, shell, Tray, webContents } from "electron";
import type { OpenDialogOptions, SaveDialogOptions } from "electron";
import { spawn } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { copyFile, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { AiActivityStore } from "@core/ai-activity";
import { shouldRecordAutoFill } from "@core/autofill-history";
import { detectBookmarkSources } from "@core/bookmarks-import";
import type { BookmarkImportSource as DetectSource } from "@core/bookmarks-import";
import { resolveAuthTokenSource } from "@core/cdp/login";
import type { SecretBox } from "@core/credentials/vault";
import { setCoreLocale, t } from "@core/i18n/translate";
import { nextActiveInstanceId } from "@core/launch/active-instance";
import { activateWindowForPid, disposeWindowFocus, foregroundWindowPid, warmUpWindowFocus } from "@core/launch/window-focus";
import type { ScreenRect } from "@core/launch/window-focus";
import { resolveLoginFields } from "@core/login-fields";
import { MessageStore } from "@core/messages";
import { WorkspaceService } from "@core/service";
import { downloadUpdateAsset } from "@core/update/download";
import { buildWindowsInstallScript, updateFileName } from "@core/update/install";
import { parseAccountBundle } from "@shared/accounts-transfer";
import { DEFAULT_SETTINGS } from "@shared/defaults";
import type { EmbeddedDropTarget, EmbeddedTab, StageRect } from "@shared/embedded";
import { DEVICE_DPR_MAX, DEVICE_DPR_MIN, isBlankTab, normalizeDevice, normalizeViewportSize, VIEWPORT_MAX_HEIGHT, VIEWPORT_MAX_WIDTH, VIEWPORT_MIN } from "@shared/embedded";
import { clampFlowTimeout, FLOW_TIMEOUT_DEFAULT_MS, resolveParams } from "@shared/flows";
import type { Flow, FlowDraft } from "@shared/flows";
import type { AccountsExportOutcome, AccountsImportPickOutcome, ApprovalRequest, ExportOutcome, FlowRunOutcome, ImportPickOutcome } from "@shared/ipc";
import { IPC } from "@shared/ipc";
import { localeTag, resolveLocale } from "@shared/locale";
import { CONNECTIVITY_PROBES } from "@shared/proxy";
import type { ConnectivityProbe, ConnectivityProbeResult } from "@shared/proxy";
import { bookmarkDraftSchema, bookmarkFolderDraftSchema, flowDraftSchema, identityDraftSchema, layoutPresetDraftSchema, passwordOwnerSchema, settingsPatchSchema, siteDraftSchema, viewDraftSchema } from "@shared/schemas";
import { parseExportFile } from "@shared/transfer";
import type { AddMessageInput, AiActivityRecord, AiApprovalDecision, AppMessageView, AppSettings, BookmarkDraft, BookmarkFolderDraft, BookmarkImportSourceInfo, DownloadAction, DownloadEntry, FocusLabelPayload, IdentityDraft, LayoutId, LayoutPresetDraft, McpPatch, PasswordOwner, Platform, RoleColor, SettingsPatch, SiteDraft, SlotRect, ViewDraft, WorkspaceSnapshot } from "@shared/types";
import { evaluateUpdateFromList, parseReleasesList, RELEASES_LIST_API } from "@shared/update";
import type { UpdateCheckResult, UpdateProgress } from "@shared/update";
import { aiActivityStore, broadcastAiActivity, broadcastMcp, broadcastWorkspace, ctx } from "./app-context";
import { dateStamp, logLine } from "./app-lifecycle";
import { APPROVAL_TIMEOUT_MS, ApprovalCoordinator } from "./approval";
import { appDisplayName, isDarkTheme, isolatedDev, profileRoot, runsStockElectronBinary, SafeStorageBox, SPAWNED_WINDOW_ARG, systemLocaleTag, titleBarOverlay, userDataDir } from "./config";
import { DownloadManager } from "./downloads";
import { ensureEmbeddedBrowser } from "./embedded-bridge";
import { openEmbeddedView, openFlowTab, restoreLastSurface, scheduleEmbeddedLogin } from "./embedded-flows";
import { EmbeddedBrowser } from "./embedded/browser";
import type { GuestHost } from "./embedded/browser";
import { BrowserGuestManager } from "./embedded/guests";
import { LoginCaptureStore } from "./embedded/login-capture";
import { PopoutManager } from "./embedded/popout";
import { fixRealmEncoding, HttpAuthCoordinator } from "./http-auth";
import { registerAppIpc } from "./ipc/app-ipc";
import { registerEmbeddedIpc } from "./ipc/embedded-ipc";
import { exportFlowPlaywrightWithDialog } from "./ipc/flow-export";
import { registerWorkspaceIpc } from "./ipc/workspace-ipc";
import { DEV_DEFAULT_PORT, McpServer } from "./mcp/server";
import { applyProxyToDefaultSession } from "./proxy";
import { applySettingsPatch, applyTheme } from "./settings-apply";
import { acquireSingletonLock } from "./single-instance";
import { launchSpawnedWindow, listSpawnedWindows } from "./spawn-window";
import { showMainWindow } from "./tray-menu";
import { createTrustedUpdateFetch } from "./update-fetch";
import { DEV_APP_NAME, devUserDataDir } from "./user-data";
import { approvalInteractive, requestApproval } from "./windows/approval-window";
import { createWindow } from "./windows/main-window";
import { workAreaRect } from "./windows/overlay";
import { dockBrowserTab, installPopoutManager, popOutBrowserTab } from "./windows/popout";

/**
 * AI page actions this session, keyed by tab.
 *
 * Keyed by tab rather than by origin because the badge sits on a row, and a row
 * is a tab. Keying by origin made every tab of one site show the same number, so
 * two rows of the same site looked like the AI had worked on both — the count
 * answered a site-level question while claiming to answer a row-level one.
 *
 * Reset when the app restarts rather than persisted: "how many operations the AI
 * made here" is a session fact, and a number that kept growing across launches
 * would stop meaning anything.
 *
 * A closed tab keeps its entry on purpose: reopening the same site in a new tab
 * legitimately starts from zero, and the memory cost of a session's worth of
 * UUID keys is negligible next to holding the pages themselves.
 */
const aiActionsByTab = new Map<string, number>();














function registerIpc(workspace: WorkspaceService): void {
  registerWorkspaceIpc(ctx, workspace);
  registerAppIpc(ctx, workspace);
  registerEmbeddedIpc(ctx, workspace);
}






const singletonLock = acquireSingletonLock(join(app.getPath("userData"), "lockfile"), process.pid);
if (!singletonLock.acquired) {
  if (singletonLock.holderPid !== undefined) {
    /*
     * A second start of the app is another way of asking for a new window.
     * The running instance's files are the library; seed a sibling directory
     * from them and hand the window over as a detached child, exactly as the
     * in-app "new window" does. This process then has no role left — the
     * workspace, MCP endpoint and tray all stay with the first instance.
     */
    logLine(`duplicate start: handing over a spawned window (holder pid ${singletonLock.holderPid})`);
    launchSpawnedWindow({
      sourceUserData: app.getPath("userData"),
      execPath: process.execPath,
      appPath: runsStockElectronBinary ? app.getAppPath() : "",
      extraArgs: [SPAWNED_WINDOW_ARG],
    });
  } else {
    const holder = singletonLock.holderPid !== undefined ? `（pid ${singletonLock.holderPid}）` : "";
    console.error(
      `[ensemble] 已有实例持有实例锁${holder}，本次启动退出。若确认没有正在运行的 Ensemble，可删除锁文件后重试：${join(app.getPath("userData"), "lockfile")}`,
    );
  }
  app.quit();
} else {

  // Windows' native window occlusion tracking has been observed to mark a
  // docked DevTools view (a WebContentsView beside another one) as occluded:
  // its chrome paints once, the content area never does, and the panel reads as
  // a black rectangle. The headless probe cannot see this — it reproduces only
  // on a real, composited window. The app keeps its pages on screen by design,
  // so the tracker's savings are worthless here and the false positives are
  // fatal. Must be set before `app.whenReady`.
  if (process.platform === "win32") {
    app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
  }

  app.whenReady().then(async () => {
    mkdirSync(profileRoot(), { recursive: true });
    // A normal exit removes the lock file; a crash leaves it, and the next
    // start heals that by pid check instead of refusing to start.
    if (singletonLock.acquired) {
      app.on("will-quit", () => {
        singletonLock.release();
      });
    }
    // Windows groups taskbar entries by AppUserModelID and takes the icon from
    // the packaged executable. In development the process is electron.exe, so
    // without this the taskbar shows Electron's logo for our window.
    //
    // A development build carries its own id. Sharing the packaged app's id made
    // Windows treat both windows as one application: they stacked into a single
    // taskbar button, so the dev window and the installed one could not be
    // pinned, switched or closed independently.
    if (process.platform === "win32") {
      app.setAppUserModelId(
        isolatedDev ? "io.github.onefanki.ensemble.dev" : "io.github.onefanki.ensemble",
      );
    }
    // The About panel is reachable from the app menu; without this it shows the
    // bare product name with no version, which is the first thing a bug report
    // needs.
    if (process.platform === "darwin") {
      app.setAboutPanelOptions({
        applicationName: appDisplayName,
        applicationVersion: app.getVersion(),
        version: `Electron ${process.versions.electron ?? ""}`,
        copyright: "MIT License",
      });
    }

    // Initialised before the service exists: the vault reads `available` from
    // synchronous getters, so the keychain probe must already have settled.
    const secretBox = new SafeStorageBox();
    await secretBox.init();

    ctx.service = new WorkspaceService({
      userDataDir: userDataDir(),
      profileRoot: profileRoot(),
      platform: process.platform as "win32" | "darwin" | "linux",
      secretBox,
      appVersion: app.getVersion(),
      systemLocale: systemLocaleTag(),
      workArea: workAreaRect,
      onChange: broadcastWorkspace,
      onAutoFill: (report) => {
        if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
          ctx.mainWindow.webContents.send(IPC.authAutoFilled, report);
        }
      },
      // 登录检测先看内置浏览器里已经打开的页面：AI 操作的和用户看着的都是那一套
      // 登录状态。内置浏览器还没创建过时就没有这样的页面，交给外部那条路。
      embeddedAuthProbe: async (identityId, site) =>
        ctx.embedded?.authProbeOfIdentity(identityId, site, resolveAuthTokenSource(site)),
    });

    ctx.settingsCache = ctx.service.settingsSnapshot();
    setCoreLocale(resolveLocale(ctx.settingsCache.locale, systemLocaleTag()));
    applyTheme(ctx.settingsCache.theme);
    // Before anything reaches the network — the startup update check included.
    // Awaited so the proxy is in force for that first request rather than racing
    // it; `setProxy` only touches in-memory Chromium state, so this is fast.
    await applyProxyToDefaultSession(ctx.settingsCache);

    // Follow OS appearance changes while the setting is "system": the renderer
    // gets prefers-color-scheme updates itself, but the native window background
    // and Windows/Linux caption buttons have to be recolored here.
    nativeTheme.on("updated", () => {
      if (ctx.currentTheme !== "system") return;
      if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) return;
      ctx.mainWindow.setBackgroundColor(isDarkTheme("system") ? "#0b0d10" : "#f3efe6");
      if (process.platform !== "darwin") {
        ctx.mainWindow.setTitleBarOverlay(titleBarOverlay("system"));
      }
    });

    // initialize() only reads local JSON and the engine cache, so the window can
    // appear right away. Orphan sweeping and engine scanning run afterwards.
    await ctx.service.initialize();
    ctx.settingsCache = ctx.service.settingsSnapshot();

    ctx.mcpServer = new McpServer({
      settingsPath: join(userDataDir(), "mcp.json"),
      auditPath: join(userDataDir(), "mcp-audit.log"),
      service: ctx.service,
      appVersion: app.getVersion(),
      // A development build gets the next port, so it can run beside the
      // installed app instead of fighting it for one socket.
      ...(isolatedDev ? { defaultPort: DEV_DEFAULT_PORT } : {}),
      // The refusal that can be lifted: an origin the user never decided about
      // becomes a question in the bottom-right corner instead of a dead end.
      // Absent in a headless run, where there is nobody to ask — the gate then
      // refuses with its own message rather than claiming a person said no.
      ...(approvalInteractive() ? { approve: requestApproval } : {}),
      // The log is the record; this is the live signal the dock shows.
      onPageAction: (event) => {        /*
         * Recorded before anything about the window is checked: the AI keeps
         * working while the app sits in the tray, and a history that only
         * recorded what happened on screen would be missing exactly the calls
         * nobody was watching.
         */
        aiActivityStore().add({
          tool: event.tool,
          origin: event.origin,
          ...(event.siteId ? { siteId: event.siteId } : {}),
          ...(event.identityId ? { identityId: event.identityId } : {}),
          ...(event.profileId ? { profileId: event.profileId } : {}),
          ...(event.clean ? { clean: true } : {}),
          tabId: event.tabId,
          ...(event.tabTitle ? { tabTitle: event.tabTitle } : {}),
          ...(event.summary ? { summary: event.summary } : {}),
          ...(event.details?.length ? { details: event.details } : {}),
          ok: event.ok,
          originAuthorized: event.originAuthorized,
          ...(event.approval ? { approval: event.approval } : {}),
          ...(event.error ? { error: event.error } : {}),
        });
        broadcastAiActivity();
        if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) return;
        aiActionsByTab.set(event.tabId, (aiActionsByTab.get(event.tabId) ?? 0) + 1);
        ctx.mainWindow.webContents.send(IPC.aiPageAction, {
          origin: event.origin,
          tabId: event.tabId,
          tool: event.tool,
          ok: event.ok,
          originAuthorized: event.originAuthorized,
          count: aiActionsByTab.get(event.tabId) ?? 0,
        });
      },
      embedded: {
        state: () => ensureEmbeddedBrowser().state(),
        // 能力清单工具原样上报的名字：MCP 的浏览器工具都走内置表面。
        surfaceName: () => "embedded",
        createTab: async (input) => {
          const browser = ensureEmbeddedBrowser();
          const created = await browser.createTab({
            ...(input.url ? { url: input.url } : {}),
            ...(input.identityId ? { identityId: input.identityId } : {}),
            ...(input.siteId ? { siteId: input.siteId } : {}),
            ...(input.label ? { label: input.label } : {}),
            ...(input.color ? { color: input.color as RoleColor } : {}),
            ...(input.muted ? { muted: true } : {}),
            // AI scratch work goes in a throwaway session, never the daily
            // profile.
            //
            // An identity-less tab opened by a person is everyday browsing, but
            // one opened by an AI client is a scratch surface — automating a
            // page the user happens to be signed in to is exactly what the
            // origin gate exists to prevent, and letting the AI create such a
            // tab would sidestep it. A `clean` session is disposable by
            // construction and has no user login to protect, so everything the
            // AI does there is its own.
            ...(input.identityId ? {} : { clean: true }),
            // 不带 viewId：AI 开的页落自己的实例，不占台上的格位、不接管用户
            // 的选中。台上与否由放置逻辑与显式的上台操作决定（点实例条、
            // open_browser_view、pin_browser_tab、activate）；页面在台外仍保有
            // 完整尺寸的停靠框，读取、截图照常工作，闲置后照常休眠。要把多页
            // 摆上同一屏幕，用 open_browser_view 或 compose_view。
            origin: "ai",
          });
          // Deliberately no `focusPage()` here.
          //
          // Raising the window and switching it to the browser page is right for
          // a click from the UI — the person just asked to see a page. An AI
          // client is different: it opens pages to work on them, often while the
          // user is reading or editing something else in the same app, and having
          // the window jump to the front on every `open_browser_tab` makes the
          // endpoint unusable. The page gets a real viewport either way:
          // `createTab` gives the parked node a full-size box off-window, so
          // screenshots and DOM queries work while it is off screen.
          // 不等登录，但等「要不要登录」的判断：未登录时页面随后会被带到登录页，
          // 这件事要让调用方从返回值里知道。点名了地址，登录后回到它。
          const login = input.identityId
            ? await scheduleEmbeddedLogin(created.id, input.identityId, {
                ...(input.url && input.url !== "about:blank" ? { returnUrl: input.url } : {}),
              })
            : undefined;
          return login ? { ...created, login } : created;
        },
        navigate: (tabId, url) => ensureEmbeddedBrowser().navigate(tabId, url),
        back: (tabId) => ensureEmbeddedBrowser().back(tabId),
        forward: (tabId) => ensureEmbeddedBrowser().forward(tabId),
        reload: (tabId, options) =>
          options?.ignoreCache
            ? ensureEmbeddedBrowser().hardReload(tabId)
            : ensureEmbeddedBrowser().reload(tabId),
        // Facts for the per-origin AI gate. Passed as a function so the MCP
        // server never holds a tab reference of its own.
        aiPageContext: (tabId) => ensureEmbeddedBrowser().aiPageContext(tabId),
        // The log's site/profile context, which the gate must not depend on.
        actionFacts: (tabId) => ensureEmbeddedBrowser().actionFacts(tabId),
        closeTab: (tabId) => ensureEmbeddedBrowser().closeTab(tabId),
        closeView: (viewId, mode) => ensureEmbeddedBrowser().closeView(viewId, mode ?? "ai"),
        // 拆出与收回是两个动作，不是一个开关：已经拆出的页面再「拆出」不会
        // 悄悄把它收回去。编排函数在文件上方（popOutBrowserTab / dockBrowserTab）。
        popOutTab: async (tabId) => {
          if (ctx.popouts?.has(tabId)) return { alreadyPoppedOut: true };
          return popOutBrowserTab(tabId);
        },
        dockTab: async (tabId) => {
          if (!ctx.popouts?.has(tabId)) return { docked: false, reason: "not-popped-out" };
          await dockBrowserTab(tabId);
          return { docked: true };
        },
        activate: (tabId) => ensureEmbeddedBrowser().activate(tabId),
        snapshotDom: (tabId, options) => ensureEmbeddedBrowser().snapshotDom(tabId, options),
        click: (tabId, target) => ensureEmbeddedBrowser().click(tabId, target),
        hover: (tabId, target) => ensureEmbeddedBrowser().hover(tabId, target),
        scroll: (tabId, options) => ensureEmbeddedBrowser().scroll(tabId, options),
        pressKeys: (tabId, keys) => ensureEmbeddedBrowser().pressKeys(tabId, keys),
        dialogStatus: (tabId) => ensureEmbeddedBrowser().dialogStatus(tabId),
        handleDialog: (tabId, options) => ensureEmbeddedBrowser().handleDialog(tabId, options),
        setFiles: (tabId, target, paths) => ensureEmbeddedBrowser().setFiles(tabId, target, paths),
        drag: (tabId, from, to) => ensureEmbeddedBrowser().drag(tabId, from, to),
        setChecked: (tabId, target, checked) =>
          ensureEmbeddedBrowser().setChecked(tabId, target, checked),
        elementInfo: (tabId, target) => ensureEmbeddedBrowser().elementInfo(tabId, target),
        findElements: (tabId, locator, options) =>
          ensureEmbeddedBrowser().findElements(tabId, locator, options),
        attributes: (tabId, target, names) =>
          ensureEmbeddedBrowser().attributes(tabId, target, names),
        type: (tabId, target, text, options) =>
          ensureEmbeddedBrowser().type(tabId, target, text, options),
        fillForm: (tabId, fields) => ensureEmbeddedBrowser().fillForm(tabId, fields),
        runFlow: (tabId, steps, options) =>
          ensureEmbeddedBrowser().runFlow(tabId, steps, options),
        evaluate: (tabId, expression, options) =>
          ensureEmbeddedBrowser().evaluate(tabId, expression, options),
        screenshot: (tabId, options) => ensureEmbeddedBrowser().screenshot(tabId, options),
        addInitScript: (tabId, source) => ensureEmbeddedBrowser().addInitScript(tabId, source),
        listInitScripts: (tabId) => ensureEmbeddedBrowser().listInitScripts(tabId),
        removeInitScript: (tabId, scriptId) =>
          ensureEmbeddedBrowser().removeInitScript(tabId, scriptId),
        cancelScript: (tabId) => ensureEmbeddedBrowser().cancelScript(tabId),
        visibility: (tabId, target) => ensureEmbeddedBrowser().visibility(tabId, target),
        readPageActivity: (tabId, options) =>
          ensureEmbeddedBrowser().readPageActivity(tabId, options),
        readRequests: (tabId, options) => ensureEmbeddedBrowser().readRequests(tabId, options),
        setEmulation: (tabId, patch) => ensureEmbeddedBrowser().setEmulation(tabId, patch),
        measurePerformance: (tabId, options) =>
          ensureEmbeddedBrowser().measurePerformance(tabId, options),
        readPerfHistory: (tabId) => ensureEmbeddedBrowser().readPerfHistory(tabId),
        setThreadSampling: (tabId, enabled, options) =>
          ensureEmbeddedBrowser().setThreadSampling(tabId, enabled, options),
        threadSnapshot: (tabId) => ensureEmbeddedBrowser().threadSnapshot(tabId),
        noteAiActivity: (tabId) => ensureEmbeddedBrowser().noteAiActivity(tabId),
        wait: (tabId, input) => ensureEmbeddedBrowser().wait(tabId, input),
        setLayout: (layoutId, viewId) =>
          ensureEmbeddedBrowser().setViewLayout(
            viewId ?? ensureEmbeddedBrowser().defaultViewId() ?? "",
            layoutId,
          ),
        setViewport: (tabId, size) => ensureEmbeddedBrowser().setViewport(tabId, size),
        setMuted: (tabId, muted, options) =>
          ensureEmbeddedBrowser().setMuted(tabId, muted, options),
        muteForAi: (tabId) => ensureEmbeddedBrowser().muteForAi(tabId),
        restoreAfterAi: (tabId) => ensureEmbeddedBrowser().restoreAfterAi(tabId),
        pinTab: (slotIndex, tabId, viewId) =>
          ensureEmbeddedBrowser().pinTab(
            viewId ?? ensureEmbeddedBrowser().defaultViewId() ?? "",
            slotIndex,
            tabId,
          ),
        moveTab: (tabId, target) => ensureEmbeddedBrowser().dropTab(tabId, target),
        fillLogin: (tabId) => ensureEmbeddedBrowser().fillLogin(tabId),
        defaultTabId: (requested) => ensureEmbeddedBrowser().defaultTabId(requested),
        defaultViewId: () => ensureEmbeddedBrowser().defaultViewId(),
        layoutTargetView: (layoutId) => ensureEmbeddedBrowser().layoutTargetView(layoutId),
        // Same reasoning as the AI `createTab` above: an AI opening a view must
        // not take the window away from the user. Recording `lastViewId` still
        // happens, so "restore last scene" sees what the AI worked on.
        openView: (viewId, options) =>
          openEmbeddedView(viewId, { reveal: false, ...(options?.muted ? { muted: true } : {}) }),
        /**
         * A container for a saved view, without opening its members.
         *
         * `compose_view` combines tabs that are already open, so it needs the
         * container only — `openView` would open a fresh tab per saved member
         * and leave the originals loose beside the duplicates.
         */
        openViewContainer: (viewId) => {
          if (!ctx.service) throw new Error("工作区尚未就绪");
          const view = ctx.service.findView(viewId);
          if (!view) throw new Error("视图不存在");
          return ensureEmbeddedBrowser().ensureView({
            viewDefinitionId: view.id,
            name: view.name,
            layoutId: view.layoutId,
          });
        },
      },
      /*
       * Account bundles for AI clients. No save/open dialog: an AI has nobody to
       * answer one, so bundles are read and written under a fixed directory and
       * the path travels in the tool call.
       */
      exportAccounts: async (input) => {
        if (!ctx.service) throw new Error("工作区未就绪");
        const exported = await ctx.service.exportAccounts(input);
        const dir = join(userDataDir(), "accounts-export");
        mkdirSync(dir, { recursive: true });
        const file = join(dir, `accounts-${dateStamp()}-${Date.now().toString(36)}.json`);
        writeFileSync(file, `${JSON.stringify(exported.file, null, 2)}\n`, {
          encoding: "utf8",
          mode: 0o600,
        });
        return {
          path: file,
          counts: exported.counts,
          withPasswords: exported.counts.withPasswords,
        };
      },
      previewAccounts: (filePath) => {
        if (!ctx.service) throw new Error("工作区未就绪");
        const parsed = parseAccountBundle(JSON.parse(readFileSync(filePath, "utf8")));
        return ctx.service.previewAccountBundle(parsed);
      },
      importAccounts: (filePath, passphrase) => {
        if (!ctx.service) throw new Error("工作区未就绪");
        const parsed = parseAccountBundle(JSON.parse(readFileSync(filePath, "utf8")));
        const result = ctx.service.importAccountBundle(parsed, passphrase);
        broadcastWorkspace();
        return result;
      },
      // The MCP path is an AI page operation from the first frame; a flow opened
      // there must not surprise the user with autoplay either.
      createFlowTab: (flow, identityId) => openFlowTab(flow, identityId, undefined, { muted: true }),
      // One implementation for both entry points: this is the same path the
      // settings page takes, so an AI changing the theme or proxy gets the live
      // side effects rather than a value that is only written to disk.
      updateSettings: (patch) => applySettingsPatch(patch),
      onChange: broadcastMcp,
    });

    registerIpc(ctx.service);
    /*
     * The endpoint starts before the window, never after it.
     *
     * These used to be serial: `await createWindow(); await mcpServer.start()`.
     * `createWindow` awaits the renderer load, whose promise settles on
     * did-finish-load — a load that never finished therefore left the endpoint
     * unbound for the whole session, while `status()` reported enabled-but-not-
     * running with no error to explain it. Nothing in the server needs the
     * window (`ensureEmbeddedBrowser` attaches lazily), so the window cannot
     * gate it any more.
     *
     * Started, not awaited: a busy port spends the whole retry ladder (~9 s)
     * inside `start()`, and that wait belongs behind the window, not in front of
     * it — the upgrade case where the previous instance is still releasing the
     * socket is exactly when the window would otherwise sit missing. The status
     * line lands in main.log as soon as the bind settles, whichever finishes
     * first.
     */
    const mcp = ctx.mcpServer;
    /*
     * Started, never awaited.
     *
     * 端口被占时 `start()` 要走完整条重试阶梯（约 9 秒）。早先这里有一个
     * `await mcpReady` 排在建窗口之后，于是那 9 秒连同后面的空白页创建一起被
     * 挡住：用户看到一扇没有任何标签页的空窗口，要等十秒才出现新标签页。绑定
     * 结果由下面的 `logLine` 记录，主链路没有任何步骤需要它完成。
     */
    void mcp
      .start()
      .then(() => {
        const endpoint = mcp.status();
        logLine(
          endpoint.running
            ? `mcp listening on ${endpoint.url}`
            : `mcp not running (enabled=${endpoint.enabled})${endpoint.error ? `: ${endpoint.error}` : ""}`,
        );
      })
      .catch((error: unknown) => {
        logLine(`mcp start failed: ${(error as Error).message}`);
      });
    await createWindow();
    // 拆窗窗口管理器：主窗口就绪后装配，MCP 与 UI 的入口都经它创建弹窗。
    installPopoutManager();

    /**
     * A freshly started window opens with one blank page.
     *
     * An empty stage is a dead end: the toolbar is there but nothing it acts on
     * exists yet, and the new-tab surface — search box, engine picker, backdrop —
     * only appears once a page exists. Opening one is what makes the app usable
     * the moment it starts, for the person typing an address and equally for an
     * AI that later looks for a tab to drive.
     *
     * Runs after the restore attempt: a restored view already has pages, and
     * adding a blank one on top would put an empty tab in front of real work.
     */
    const ensureStarterTab = async (): Promise<void> => {
      try {
        const browser = ensureEmbeddedBrowser();
        if (browser.state().tabs.length > 0) return;
        await browser.createTab({});
        // No `focusPage()`: the window is already in front at startup, and the
        // renderer mounts the browser page on its own.
      } catch (error) {
        // A blank starter page is a convenience; never let it abort startup.
        console.error("[ensemble] could not open the starter tab", error);
      }
    };

    // Maintenance runs in the background, but restoring waits on it so a cold
    // start does not race the engine scan and fail with "no browser".
    void ctx.service.startBackgroundMaintenance();
    const restoreTarget = ctx.mainWindow;
    // Internal "nothing to do" reasons never reach the UI; an actual launch
    // failure does, because the user asked for the restore to happen.
    const quietReasons = new Set(["disabled", "no-view", "already-attempted", "missing"]);
    void restoreLastSurface().then(async (outcome) => {
      if (outcome.restored || (outcome.reason && !quietReasons.has(outcome.reason))) {
        if (restoreTarget && !restoreTarget.isDestroyed()) {
          restoreTarget.webContents.send(IPC.viewRestored, outcome);
        }
      }
      await ensureStarterTab();
      broadcastWorkspace();
    });

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) void createWindow();
      else showMainWindow();
    });
  });
}

/*
 * HTTP authentication: nginx's basic-auth wall, protected backends, proxy
 * logins. Without a handler Electron cancels every challenge silently, and the
 * user stares at a raw 401 page with nowhere to type. The coordinator shows one
 * dialog per protection space (queued, so a page and its favicon opening the
 * same origin produce one prompt) and caches answers per browser session for
 * the rest of the process lifetime — credentials were never asked to be
 * remembered, so nothing is persisted.
 */
