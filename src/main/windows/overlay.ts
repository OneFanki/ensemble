// 运行实例悬浮条：位置记忆、紧凑形态与快照同步。

import { BrowserWindow, Menu, screen, webContents } from "electron";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { warmUpWindowFocus } from "@core/launch/window-focus";
import type { WorkspaceSnapshot } from "@shared/types";
import { ctx } from "../app-context";
import type { AppContext } from "../app-context";
import { broadcastWorkspace } from "../app-context";
import { appDisplayName, headless, isDev, userDataDir } from "../config";
import { appIconPath } from "../tray-menu";
import { startActiveWatcher, stopActiveWatcher } from "../windows/focus-label";

/**
 * Windows are placed on the display the control panel lives on. Using the cursor
 * picked the wrong monitor whenever the mouse was on another screen, which is
 * how a launch could land somewhere the user was not looking.
 */
export function workAreaRect(): { x: number; y: number; width: number; height: number } {
  const bounds = ctx.mainWindow?.isDestroyed() ? undefined : ctx.mainWindow?.getBounds();
  const display = bounds
    ? screen.getDisplayMatching(bounds)
    : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  return display.workArea;
}

// ---- running-instances overlay ----

export const OVERLAY_DEFAULT_WIDTH = 196;
export const OVERLAY_MIN_WIDTH = 148;
export const OVERLAY_MAX_WIDTH = 420;
export const OVERLAY_MIN_HEIGHT = 40;
export const OVERLAY_DEFAULT_HEIGHT = 92;
/** Ceiling for the automatic height, so a long list scrolls instead of growing. */
export const OVERLAY_MAX_HEIGHT = 420;
/** Keeps a tall overlay from covering the whole screen on a laptop display. */
export const OVERLAY_MAX_HEIGHT_RATIO = 0.6;
export const OVERLAY_MARGIN = 16;
/**
 * Collapsed, the strip becomes a small rounded square that takes no more room
 * than a desktop widget. Its size is fixed: it is a hit target, not a panel.
 *
 * The window is deliberately larger than the visible square: a window clips
 * everything drawn outside its own bounds, so a square that fills the window has
 * its drop shadow cut off at the frame — which is what produced a rectangular
 * black fringe at the rounded corners. The padding is the room the shadow paints
 * into; the square stays centred inside it.
 */
export const OVERLAY_BALL_SIZE = 48;
export const OVERLAY_BALL_PAD = 8;
/** False until the overlay page has loaded; showing earlier paints a blank frame. */
let overlayReady = false;

export interface OverlayState {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  compact?: boolean;
}

export function overlayStatePath(): string {
  return join(userDataDir(), "overlay.json");
}

/**
 * Window geometry only: position and size are pure window preferences, so they
 * do not belong in the portable workspace export. Collapsed state lives in the
 * overlay renderer's localStorage, which also survives restarts.
 */
export function readOverlayState(): OverlayState {
  try {
    const raw = JSON.parse(readFileSync(overlayStatePath(), "utf8")) as Record<string, unknown>;
    const number = (key: string): number | undefined => {
      const value = raw[key];
      return typeof value === "number" && Number.isFinite(value) ? value : undefined;
    };
    const x = number("x");
    const y = number("y");
    const width = number("width");
    const height = number("height");
    return {
      ...(x !== undefined ? { x } : {}),
      ...(y !== undefined ? { y } : {}),
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(raw["compact"] === true ? { compact: true } : {}),
    };
  } catch {
    return {};
  }
}

export function writeOverlayState(x: number, y: number): void {
  try {
    writeFileSync(
      overlayStatePath(),
      `${JSON.stringify({
        x,
        y,
        width: ctx.overlaySize.width,
        height: ctx.overlaySize.height,
        compact: ctx.overlayCompact,
      })}\n`,
      { encoding: "utf8", mode: 0o600 },
    );
  } catch {
    // A lost position is cosmetic; never let it break the overlay.
  }
}

export function overlayDisplayArea(): Electron.Rectangle {
  const bounds = ctx.mainWindow && !ctx.mainWindow.isDestroyed() ? ctx.mainWindow.getBounds() : undefined;
  return (bounds ? screen.getDisplayMatching(bounds) : screen.getPrimaryDisplay()).workArea;
}

/**
 * Work area of the display a point belongs to. Dragging has to follow the ball
 * across monitors, so it cannot reuse the main window's display.
 */
export function overlayAreaAt(x: number, y: number): Electron.Rectangle {
  return screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }).workArea;
}

/** Both axes are clamped here: the renderer asks, the main process decides. */
export function clampOverlaySize(width: number, height: number): { width: number; height: number } {
  const area = overlayDisplayArea();
  const maxHeight = Math.max(
    OVERLAY_MIN_HEIGHT,
    Math.min(OVERLAY_MAX_HEIGHT, Math.round(area.height * OVERLAY_MAX_HEIGHT_RATIO)),
  );
  const clamp = (value: number, min: number, max: number) =>
    Math.round(Math.min(Math.max(Number.isFinite(value) ? value : min, min), max));
  return {
    width: clamp(width, OVERLAY_MIN_WIDTH, Math.min(OVERLAY_MAX_WIDTH, area.width)),
    height: clamp(height, OVERLAY_MIN_HEIGHT, maxHeight),
  };
}

/**
 * Re-asserts the topmost state.
 *
 * A single `alwaysOnTop: true` is not enough in practice: other topmost windows
 * (media players, chat apps' floating widgets) can land above a "floating" level
 * window, and Windows drops the flag in some focus transitions. "screen-saver"
 * is the highest level the platform exposes, and re-applying it after show, move
 * and focus changes keeps the strip where the user expects it.
 */
export function reinforceOverlayTop(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  win.setAlwaysOnTop(true, process.platform === "darwin" ? "floating" : "screen-saver");
}

export function ensureOverlay(): BrowserWindow {
  if (ctx.overlayWindow && !ctx.overlayWindow.isDestroyed()) return ctx.overlayWindow;
  overlayReady = false;
  const area = overlayDisplayArea();
  const state = readOverlayState();
  ctx.overlayCompact = state.compact === true;
  ctx.overlaySize = clampOverlaySize(
    state.width ?? OVERLAY_DEFAULT_WIDTH,
    state.height ?? OVERLAY_DEFAULT_HEIGHT,
  );
  const size = currentOverlaySize();
  const maxX = area.x + area.width - size.width;
  // Default to the left edge, vertically centred: the top-right corner is where
  // Windows puts its own caption buttons, and the bottom-right holds the tray.
  const x = Math.min(Math.max(state.x ?? area.x + OVERLAY_MARGIN, area.x), Math.max(area.x, maxX));
  const y = Math.min(
    Math.max(state.y ?? Math.round(area.y + (area.height - size.height) / 2), area.y),
    Math.max(area.y, area.y + area.height - size.height),
  );

  const win = new BrowserWindow({
    width: size.width,
    height: size.height,
    x,
    y,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    // Windows draws an invisible resize border around frameless windows even at
    // `resizable: false` (it is what also gives them a native shadow). A 48px
    // collapsed window is mostly border, so pressing near its edge started a
    // native resize instead of our drag. thickFrame: false removes that border
    // and the shadow; the expanded strip is resized by its own in-page handle.
    thickFrame: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    // The whole point is staying reachable while browser windows overlap it.
    alwaysOnTop: true,
    skipTaskbar: true,
    title: appDisplayName,
    ...(appIconPath() ? { icon: appIconPath() } : {}),
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.setAlwaysOnTop(true, process.platform === "darwin" ? "floating" : "screen-saver");
  if (process.platform === "darwin") {
    // skipTransformProcessType is load-bearing, not a tuning knob: without it
    // Electron transforms the whole process to UIElementApplication (accessory)
    // and never transforms it back, so the Dock icon, the app menu and Cmd+Tab
    // all disappear the first time the strip is created.
    win.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
  }
  // Topmost is not a one-time switch: loses to other topmost windows and to
  // focus transitions, so every state change that can drop it re-applies it.
  win.on("show", () => reinforceOverlayTop(win));
  win.on("focus", () => reinforceOverlayTop(win));
  win.on("blur", () => {
    // Next tick: the window that just took focus may itself be topmost.
    setTimeout(() => reinforceOverlayTop(win), 60);
  });
  win.on("moved", () => {
    if (win.isDestroyed()) return;
    const [x, y] = win.getPosition();
    if (typeof x === "number" && typeof y === "number") writeOverlayState(x, y);
    reinforceOverlayTop(win);
  });
  win.webContents.on("context-menu", () => {
    // The strip has no close button on purpose: an X next to the collapse
    // control is what people hit when they meant "shrink it". Hiding the strip
    // is a rare, deliberate act, so it lives on the right-click menu instead.
    const zh = (ctx.settingsCache?.locale ?? "zh") !== "en";
    Menu.buildFromTemplate([
      {
        label: ctx.overlayCompact
          ? zh
            ? "展开列表"
            : "Expand the list"
          : zh
            ? "收起为小方块"
            : "Collapse to a square",
        click: () => applyOverlayCompact(!ctx.overlayCompact),
      },
      { type: "separator" },
      {
        label: zh
          ? "隐藏悬浮条（可在设置里重新开启）"
          : "Hide the strip (turn it back on in Settings)",
        click: () => hideOverlay(),
      },
    ]).popup({ window: win });
  });
  win.on("closed", () => {
    if (ctx.overlayWindow === win) ctx.overlayWindow = null;
    overlayReady = false;
  });
  win.webContents.on("did-finish-load", () => {
    overlayReady = true;
    // The first broadcast happened while the page was still loading, so the
    // visibility decision has to be repeated now that content exists.
    syncOverlay();
    reinforceOverlayTop(win);
    // Compiling the PowerShell helper takes ~600ms; doing it now keeps the
    // first click fast instead of paying that cost while the user waits.
    warmUpWindowFocus();
  });

  if (isDev && process.env["ELECTRON_RENDERER_URL"]) {
    // The compact flag travels with the URL so the first paint is already the
    // right shape: reading it over IPC would flash the full strip into a 48px
    // window for a frame.
    const query = ctx.overlayCompact ? "?compact=1" : "";
    void win.loadURL(`${process.env["ELECTRON_RENDERER_URL"]}${query}#overlay`);
  } else {
    void win.loadFile(join(__dirname, "../renderer/index.html"), {
      hash: "overlay",
      ...(ctx.overlayCompact ? { query: { compact: "1" } } : {}),
    });
  }
  ctx.overlayWindow = win;
  return win;
}

/**
 * The size a visible overlay should have right now. Collapsed wins over the
 * stored expanded size: the square is a fixed box and ignores the user's list
 * dimensions until it is expanded again.
 */
export function currentOverlaySize(): { width: number; height: number } {
  const compact = OVERLAY_BALL_SIZE + OVERLAY_BALL_PAD * 2;
  return ctx.overlayCompact ? { width: compact, height: compact } : ctx.overlaySize;
}

/**
 * Collapses or expands the overlay and resizes the window to match.
 *
 * Shared by the renderer's collapse button, the right-click menu and startup
 * restore, so the window geometry is decided in exactly one place.
 */
export function applyOverlayCompact(compact: boolean): void {
  if (!ctx.overlayWindow || ctx.overlayWindow.isDestroyed()) return;
  ctx.overlayCompact = compact;
  const [currentX = 0, currentY = 0] = ctx.overlayWindow.getPosition();
  // Keep the top-left corner, then pull the window back inside the work area: a
  // right-aligned square would otherwise land offscreen after it grows back into
  // the list. The clamps use the display the overlay itself is on, not the main
  // window's, because the square can be parked on a second monitor.
  const ownBounds = ctx.overlayWindow.getBounds();
  const area = overlayAreaAt(ownBounds.x + ownBounds.width / 2, ownBounds.y + ownBounds.height / 2);
  const size = currentOverlaySize();
  const nextX = Math.min(currentX, area.x + area.width - size.width);
  const nextY = Math.min(currentY, area.y + area.height - size.height);
  ctx.overlayWindow.setBounds({
    x: Math.max(area.x, nextX),
    y: Math.max(area.y, nextY),
    width: size.width,
    height: size.height,
  });
  const [finalX, finalY] = ctx.overlayWindow.getPosition();
  if (typeof finalX === "number" && typeof finalY === "number") {
    writeOverlayState(finalX, finalY);
  }
}

/** Hides the strip and remembers that the user turned it off. */
export function hideOverlay(): void {
  ctx.overlayWindow?.hide();
  // Same ordering rule as settingsSave: the emit inside saveSettings must not
  // resurrect the overlay it was just asked to hide.
  if (ctx.settingsCache) ctx.settingsCache = { ...ctx.settingsCache, overlayEnabled: false };
  if (!ctx.service) return;
  ctx.settingsCache = ctx.service.saveSettings({ overlayEnabled: false });
  broadcastWorkspace();
}

/** Shows or hides the switcher to match settings and the number of instances. */
export function syncOverlay(snapshot?: WorkspaceSnapshot): void {
  // The overlay is an always-on-top window over the user's desktop. A headless
  // run must not put one there, whatever the workspace says.
  if (headless) return;
  const current = snapshot ?? ctx.service?.snapshot();
  if (!current) return;
  const enabled = ctx.settingsCache?.overlayEnabled ?? true;
  if (!enabled || current.instances.length === 0) {
    if (ctx.overlayWindow && !ctx.overlayWindow.isDestroyed()) ctx.overlayWindow.hide();
    stopActiveWatcher();
    return;
  }
  const win = ensureOverlay();
  if (!overlayReady) return;
  const bounds = win.getBounds();
  const size = currentOverlaySize();
  if (bounds.width !== size.width || bounds.height !== size.height) {
    win.setBounds({ ...bounds, ...size });
  }
  if (!win.isVisible()) win.showInactive();
  reinforceOverlayTop(win);
  startActiveWatcher();
}
