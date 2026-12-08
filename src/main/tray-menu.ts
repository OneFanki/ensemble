// 托盘与菜单：图标资产、文件对话框、Tray/JumpList/macOS 菜单与窗口辅助。

import { app, BrowserWindow, dialog, Menu, nativeImage, Tray, webContents } from "electron";
import type { OpenDialogOptions, SaveDialogOptions } from "electron";
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { t } from "@core/i18n/translate";
import { activateWindowForPid } from "@core/launch/window-focus";
import { IPC } from "@shared/ipc";
import { broadcastWorkspace, ctx } from "./app-context";
import type { AppContext } from "./app-context";
import { shutdownAndQuit } from "./app-lifecycle";
import { appDisplayName, headless, runsStockElectronBinary, SPAWNED_WINDOW_ARG } from "./config";
import { launchSpawnedWindow, listSpawnedWindows } from "./spawn-window";
import { createWindow } from "./windows/main-window";

export function buildAssetPath(file: string): string {
  // Packaged: unpacked next to the asar so the native tray loader can read it
  // without going through the archive.
  return app.isPackaged
    ? join(process.resourcesPath, "app.asar.unpacked", "build", file)
    : join(__dirname, "../../build", file);
}

/**
 * Icon the app presents to the OS.
 *
 * Windows takes it from the executable once packaged; in development the process
 * is electron.exe, whose own icon is Electron's. Passing ours to every window and
 * to native dialogs is what keeps a stray Electron logo out of the taskbar, the
 * window frame and the file pickers.
 */
export function appIconPath(): string | undefined {
  const candidates = [join(__dirname, "../../build/icon.png"), buildAssetPath("icon.png")];
  return candidates.find((candidate) => existsSync(candidate));
}

/**
 * Native file pickers, parented to the main window.
 *
 * Without a parent the dialog is a standalone window that belongs to the process
 * — on Windows that means it shows electron.exe's icon and can appear behind the
 * app. A parent makes it modal to Ensemble and inherit Ensemble's icon.
 */
export function showOpenDialog(options: OpenDialogOptions) {
  return ctx.mainWindow && !ctx.mainWindow.isDestroyed()
    ? dialog.showOpenDialog(ctx.mainWindow, options)
    : dialog.showOpenDialog(options);
}

export function showSaveDialog(options: SaveDialogOptions) {
  return ctx.mainWindow && !ctx.mainWindow.isDestroyed()
    ? dialog.showSaveDialog(ctx.mainWindow, options)
    : dialog.showSaveDialog(options);
}

export function loadTrayImage(): Electron.NativeImage {
  if (process.platform === "darwin") {
    // The menu bar only uses the alpha channel of a template image, so the
    // colored app mark would render as a solid block. 16pt + @2x keeps the
    // glyph sharp and lets macOS tint it for light and dark menu bars.
    const template = nativeImage.createFromPath(buildAssetPath("trayTemplate.png"));
    if (!template.isEmpty()) {
      // nativeImage pairs trayTemplate@2x.png automatically on Retina displays;
      // the Template suffix also marks it as a template image, but set it
      // explicitly so a renamed asset cannot silently lose the tinting.
      template.setTemplateImage(true);
      return template;
    }
  }
  for (const file of ["tray.png", "icon.png"]) {
    const image = nativeImage.createFromPath(buildAssetPath(file));
    if (!image.isEmpty()) return image;
  }
  // A missing tray asset must not break the tray; an empty image keeps the app
  // running invisibly rather than crashing at startup.
  return nativeImage.createFromBuffer(Buffer.from("", "utf8"));
}

/*
 * Spawned windows live one process per window, in sibling directories of this
 * one (`<appData>/<userData name>-windows/window-<stamp>`); see
 * `src/main/spawn-window.ts` for the data model. Both helpers below only name
 * that shape once.
 */
export function windowsRoot(): string {
  return join(dirname(app.getPath("userData")), `${basename(app.getPath("userData"))}-windows`);
}

export function launchSpawnedWindowFromApp(): void {
  launchSpawnedWindow({
    sourceUserData: app.getPath("userData"),
    execPath: process.execPath,
    appPath: runsStockElectronBinary ? app.getAppPath() : "",
    extraArgs: [SPAWNED_WINDOW_ARG],
  });
}

export function showMainWindow(): void {
  // A headless run has no window to show; raising one would defeat the point.
  if (headless) return;
  if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) {
    void createWindow();
    return;
  }
  if (ctx.mainWindow.isMinimized()) ctx.mainWindow.restore();
  ctx.mainWindow.show();
  ctx.mainWindow.focus();
}

/**
 * Makes an automated run invisible without making the window unreal.
 *
 * A window created with `show: false` and never shown is not a faithful
 * environment: Chromium stops producing compositor frames for it, so
 * `Page.captureScreenshot` hangs rather than returning pixels (measured — the
 * freeze pass and every screenshot went from ~100ms to never completing).
 *
 * Parked outside every display has the same effect one level down: the window
 * itself has frames, but a `<webview>` inside it does not, and a guest never
 * answers a capture while its embedder is at a coordinate no display covers.
 * So the window stays where a display is and is made invisible instead: fully
 * transparent, out of the taskbar, never focused.
 */
export function parkWindowOffscreen(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  win.setSkipTaskbar(true);
  win.setOpacity(0);
  win.setIgnoreMouseEvents(true);
  win.webContents.setBackgroundThrottling(false);
  win.showInactive();
}

/** Local `HH:MM` for a spawned window's creation stamp; unreadable stamps fall
 * back to "—", since the ordinal is what actually identifies the entry. */
export function windowLabel(createdAt: string): string {
  const at = new Date(createdAt);
  const time = Number.isNaN(at.getTime())
    ? "—"
    : `${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`;
  return `窗口 · ${time} 打开`;
}

/**
 * Builds the tray menu at the moment it is shown, never ahead of time.
 *
 * `setContextMenu` would freeze a snapshot: spawned windows are separate
 * processes whose births and exits this process does not observe, so a menu
 * built earlier silently listed windows that no longer exist — or missed ones
 * that do. Building on every open makes liveness a property of the moment the
 * user actually looks, which is the only moment it matters.
 */
export function buildTrayMenu(): Menu {
  const mcp = ctx.mcpServer?.status();
  const running = ctx.service?.snapshot().instances.length ?? 0;
  /*
   * The window group is the whole reason the tray belongs to one instance:
   * the primary window is focused in-process, spawned windows are separate
   * processes reachable only by the pid in their directory's lockfile, and
   * activating a pid is a platform call.
   */
  const windows: Electron.MenuItemConstructorOptions[] = [
    { label: "主窗口", click: () => showMainWindow() },
    ...listSpawnedWindows(windowsRoot()).map((entry) => ({
      label: windowLabel(entry.createdAt),
      click: () => {
        void activateWindowForPid(entry.pid);
      },
    })),
  ];
  return Menu.buildFromTemplate([
    ...windows,
    { type: "separator" },
    {
      label: "新开窗口",
      click: () => {
        launchSpawnedWindowFromApp();
      },
    },
    { type: "separator" },
    ...(running > 0
      ? [
          {
            label: `关闭所有浏览器 (${running})`,
            click: () => {
              void ctx.service?.stopAll().then(() => broadcastWorkspace());
            },
          },
          { type: "separator" as const },
        ]
      : []),
    {
      label: mcp?.running ? `AI 接入：已开启 (${mcp.port})` : "AI 接入：已关闭",
      enabled: false,
    },
    { type: "separator" },
    {
      label: "退出",
      click: () => {
        void shutdownAndQuit();
      },
    },
  ]);
}

export function createTray(): void {
  if (ctx.tray) return;
  ctx.tray = new Tray(loadTrayImage());
  ctx.tray.setToolTip(appDisplayName);
  ctx.tray.on("click", () => {
    // With other windows on screen, "open" has to ask *which* one: the list is
    // the context menu, so a click pops that instead of guessing the primary.
    if (listSpawnedWindows(windowsRoot()).length > 0) ctx.tray?.popUpContextMenu(buildTrayMenu());
    else showMainWindow();
  });
  // The right-click menu is the same list, built now — never a snapshot taken
  // at startup, which is how a tray ended up showing one window while three
  // were open.
  ctx.tray.on("right-click", () => ctx.tray?.popUpContextMenu(buildTrayMenu()));
  ctx.tray.on("double-click", () => showMainWindow());
}

/**
 * The taskbar icon's right-click "new window" task.
 *
 * The task is just a plain start of the app: with an instance already running
 * the duplicate launch resolves to a new window (see the singleton lock), and
 * without one it starts Ensemble normally — one task, both jobs. Only the
 * packaged build sets arguments; a dev build passes its app path so the child
 * loads this workspace.
 */
export function installJumpList(): void {
  app.setUserTasks([
    {
      title: "新开窗口",
      description: `再开一个 ${appDisplayName} 窗口`,
      program: process.execPath,
      // The stock Electron binary needs the app path as its first argument or
      // the task opens its welcome screen instead of this app; a packaged
      // binary embeds the app and takes none. The dev env var is the wrong
      // signal — a direct `electron .` run has it unset and still needs the path.
      arguments: runsStockElectronBinary ? `"${app.getAppPath()}"` : "",
      iconPath: process.execPath,
      iconIndex: 0,
    },
  ]);
}

/**
 * macOS application menu.
 *
 * A menu-less app has no accelerator table at all: Cmd+, does nothing and
 * Cmd+Q / Cmd+H / Cmd+M lose their standard meanings, because those bindings
 * live in the menu, not in Chromium. Windows and Linux keep the bare window —
 * there the menu bar would draw a strip the layout does not account for.
 *
 * The app menu, the edit menu and the window roles come from Electron's own
 * roles, so their labels follow the system language. View and the close
 * bindings are built by hand: the stock roles act on the shell instead of the
 * embedded page, and Cmd+W must close a tab before it closes a window.
 */
export function buildMacMenu(): Menu {
  return Menu.buildFromTemplate([
    {
      label: app.name,
      submenu: [
        { role: "about" },
        { type: "separator" },
        {
          label: t("menu.settings"),
          accelerator: "Command+,",
          click: () => requestOpenSettings(),
        },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    { role: "editMenu" },
    // Not Electron's stock View menu: AppKit consumes a menu accelerator before the
    // key reaches `before-input-event`, and the role's reload/zoom act on the
    // shell's own webContents — reloading the whole UI and zooming the chrome
    // instead of the page the user is looking at. Every item below forwards to
    // the embedded browser, which is the surface these keys drive.
    {
      label: t("menu.view"),
      submenu: [
        {
          label: t("menu.reload"),
          accelerator: "Command+R",
          click: () => ctx.embedded?.reloadActive(),
        },
        {
          label: t("menu.forceReload"),
          accelerator: "Command+Shift+R",
          click: () => ctx.embedded?.hardReloadActive(),
        },
        { type: "separator" },
        {
          label: t("menu.devtools"),
          accelerator: "Command+Alt+I",
          click: () => ctx.embedded?.toggleDevToolsForFocusedPage(),
        },
        { type: "separator" },
        {
          label: t("menu.zoomIn"),
          accelerator: "Command+Plus",
          click: () => ctx.embedded?.zoomActive("in"),
        },
        {
          label: t("menu.zoomOut"),
          accelerator: "Command+-",
          click: () => ctx.embedded?.zoomActive("out"),
        },
        {
          label: t("menu.zoomReset"),
          accelerator: "Command+0",
          click: () => ctx.embedded?.zoomActive("reset"),
        },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    // Cmd+W is the browser binding first: close the page, and only fall back to
    // the window when there is no page to close. The stock close role closed the
    // window (or quit the app) no matter what the user was looking at.
    {
      label: t("menu.window"),
      submenu: [
        {
          label: t("menu.closeTab"),
          accelerator: "Command+W",
          click: () => closeActiveTabOrWindow(),
        },
        {
          label: t("menu.closeWindow"),
          accelerator: "Command+Shift+W",
          click: () => ctx.mainWindow?.close(),
        },
        { type: "separator" },
        { role: "minimize" },
        { role: "zoom" },
        { type: "separator" },
        { role: "front" },
      ],
    },
  ]);
}

/**
 * Cmd+W closes the framed page; with nothing framed it means the window, which
 * is what the close button already does (hide under `closeToTray`, else quit).
 */
export function closeActiveTabOrWindow(): void {
  if (ctx.embedded?.closeActiveTab()) return;
  ctx.mainWindow?.close();
}

/** Opens Settings from the native menu; the renderer owns the page itself. */
export function requestOpenSettings(): void {
  showMainWindow();
  if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) return;
  const send = () => {
    if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) ctx.mainWindow.webContents.send(IPC.appOpenSettings);
  };
  // A request that lands while the page is still loading would reach a renderer
  // that has not registered its listener yet; hold it until the load settles.
  if (ctx.mainWindow.webContents.isLoading()) {
    ctx.mainWindow.webContents.once("did-finish-load", send);
    return;
  }
  send();
}
