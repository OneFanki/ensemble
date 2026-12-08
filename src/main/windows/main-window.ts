// 主窗口创建与生命周期挂钩。

import { BrowserWindow, Menu, shell, webContents } from "electron";
import { join } from "node:path";
import { ctx } from "../app-context";
import type { AppContext } from "../app-context";
import { logLine, shutdownAndQuit } from "../app-lifecycle";
import { appDisplayName, headless, isDarkTheme, isDev, isSpawnedWindow, RENDERER_LOAD_TIMEOUT_MS, titleBarOverlay } from "../config";
import { ensureEmbeddedBrowser } from "../embedded-bridge";
import { appIconPath, buildMacMenu, createTray, installJumpList, parkWindowOffscreen } from "../tray-menu";
import { startUpdateWatcher } from "../updater";

export async function createWindow(): Promise<void> {
  const isMac = process.platform === "darwin";
  ctx.mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    // Show immediately: a dark window frame appears in well under a second and the
    // first paint lands right after. Waiting for ready-to-show makes startup feel
    // several hundred milliseconds slower than it is.
    // A headless run still shows the window, but off every display (see below):
    // a window that is never shown stops producing compositor frames, which
    // makes `Page.captureScreenshot` hang instead of returning pixels.
    show: !headless,
    backgroundColor: isDarkTheme(ctx.currentTheme) ? "#0b0d10" : "#f3efe6",
    title: appDisplayName,
    titleBarStyle: "hidden",
    // Packaged builds take the executable icon (build/icon.ico); in development
    // the window and taskbar need it passed explicitly.
    ...(appIconPath() ? { icon: appIconPath() } : {}),
    ...(isMac
      ? { trafficLightPosition: { x: 14, y: 14 } }
      : {
          titleBarOverlay: titleBarOverlay(ctx.currentTheme),
        }),
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // `<webview>` is the carrier for the built-in browser surface (ADR 0011).
      // It has to be on for the window that hosts the nodes; every guest is
      // still hardened in `will-attach-webview`, which is where `webviewTag`
      // is turned back off for the guest itself.
      webviewTag: true,
      spellcheck: false,
    },
  });

  Menu.setApplicationMenu(isMac ? buildMacMenu() : null);

  // Guests in this window are hardened and watched by the guest manager. It has
  // to be installed before the renderer loads, because `will-attach-webview`
  // fires the moment the first `<webview>` element is parsed.
  ctx.guestManager.install(ctx.mainWindow.webContents);

  ctx.mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });

  ctx.mainWindow.webContents.on("will-navigate", (event, url) => {
    const devUrl = process.env["ELECTRON_RENDERER_URL"];
    const allowed = devUrl ? url.startsWith(devUrl) : url.startsWith("file://");
    if (!allowed) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    }
  });

  // F12 / Ctrl+Shift+I with the focus on the app's own chrome (a tab strip, the
  // dock, an address bar). When the focus is inside a page, that page's
  // `before-input-event` handles the toggle and this listener never fires; from
  // the chrome, no page sees the key at all — which read as "F12 does nothing".
  //
  // The same reach applies to reload: with the focus on the chrome, Ctrl+R / F5
  // must still reload the page the chrome is framing instead of falling dead.
  //
  // keyDown only: the keyUp of the same press arrives after DevTools have opened
  // and taken focus, and toggling on it would shut the panel immediately.
  ctx.mainWindow.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || input.isAutoRepeat) return;
    const key = input.key.toLowerCase();
    const modifier = process.platform === "darwin" ? input.meta : input.control;
    if (key === "f5" || (modifier && key === "r")) {
      event.preventDefault();
      if (modifier && input.shift) ensureEmbeddedBrowser().hardReloadActive();
      else ensureEmbeddedBrowser().reloadActive();
      return;
    }
    if (key !== "f12" && !(modifier && input.shift && key === "i")) return;
    event.preventDefault();
    ensureEmbeddedBrowser().toggleDevToolsForFocusedPage();
  });

  ctx.mainWindow.on("close", (event) => {
    if (ctx.quitting) return;
    // Closing the window is the common accident; the tray keeps the MCP endpoint
    // and any running browsers alive. Quit explicitly from the tray or the menu.
    // A spawned window has no tray — hiding it would strand the process where
    // nothing on screen could bring it back — so it always quits outright.
    if (ctx.settingsCache?.closeToTray && !isSpawnedWindow) {
      event.preventDefault();
      ctx.mainWindow?.hide();
      return;
    }
    event.preventDefault();
    void shutdownAndQuit();
  });

  /*
   * 主窗口真的没了，弹窗不能留成孤儿。
   *
   * 这曾是 `parent: mainWindow` 的全部理由，代价是两条生命周期被绑在一起：主
   * 窗口最小化时弹窗跟着不可见，而「主窗口收起来、这一页还在」正是拆窗要的。
   * 现在换成这一句显式登记——只在主窗口真的销毁时（`destroy` 路径，不是上面
   * 的 hide）回收，销毁顺序与退出时一致：先拆出的窗口，后页面载体。
   *
   * `dockAll` 而不是逐个 `destroy`：它还负责把页面换回主舞台。此刻主窗口已不
   * 存在，换代只会失败，所以这里不等结果，`dockAll` 内部的登记撤销与关窗照常
   * 完成。
   */
  ctx.mainWindow.on("closed", () => {
    void ctx.popouts?.dockAll().catch(() => undefined);
  });

  /*
   * The window is already on screen; what this await guards is everything that
   * comes after it. `loadFile` settles on did-finish-load, and a renderer that
   * never finishes loading leaves that promise pending forever — which used to
   * take the tray, the embedded surface and the MCP endpoint down with it.
   * Racing a deadline keeps a stuck load from becoming a stuck app.
   */
  const loadPromise =
    isDev && process.env["ELECTRON_RENDERER_URL"]
      ? ctx.mainWindow.loadURL(process.env["ELECTRON_RENDERER_URL"])
      : ctx.mainWindow.loadFile(join(__dirname, "../renderer/index.html"));
  const loaded = await Promise.race([
    loadPromise.then(
      () => true,
      (error: unknown) => {
        logLine(`renderer load failed: ${(error as Error).message}`);
        console.error("[ensemble] renderer load failed", error);
        return false;
      },
    ),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), RENDERER_LOAD_TIMEOUT_MS)),
  ]);
  if (!loaded) {
    logLine(`renderer load did not finish within ${RENDERER_LOAD_TIMEOUT_MS}ms`);
    console.error(`[ensemble] renderer load did not finish within ${RENDERER_LOAD_TIMEOUT_MS}ms`);
  }

  if (headless) parkWindowOffscreen(ctx.mainWindow);

  // Pages survive in the manager while the window is closed to the tray; hand
  // them the new host so the next visit shows the same tabs.
  ctx.embedded?.attach(ctx.mainWindow);

  // Setting the overlay only in the constructor leaves the caption buttons in the
  // default dark palette on some Windows builds; reapplying once the window exists
  // (and on every theme change) is what actually colors them.
  if (!isMac) ctx.mainWindow.setTitleBarOverlay(titleBarOverlay(ctx.currentTheme));
  // A headless run has nothing to click a tray icon on, and a tray icon is itself
  // a visible artifact on the user's desktop. A spawned window skips the ctx.tray
  // too: the primary instance's tray is the one that lists every window, so a
  // second icon would be a duplicate handle to the same thing.
  if (!headless && !isSpawnedWindow) {
    createTray();
    if (process.platform === "win32") installJumpList();
  }
  startUpdateWatcher();
}
