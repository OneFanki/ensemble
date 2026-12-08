// 前置窗口轮询与切换回执浮标。

// ---- which window is in front ----

import { BrowserWindow, screen, webContents } from "electron";
import { join } from "node:path";
import { nextActiveInstanceId } from "@core/launch/active-instance";
import { foregroundWindowPid } from "@core/launch/window-focus";
import type { ScreenRect } from "@core/launch/window-focus";
import { IPC } from "@shared/ipc";
import type { FocusLabelPayload } from "@shared/types";
import { ctx } from "../app-context";
import type { AppContext } from "../app-context";
import { appDisplayName, headless, isDev } from "../config";
import { appIconPath } from "../tray-menu";
import { OVERLAY_MARGIN } from "../windows/overlay";

/**
 * How often the foreground window is resolved. Identical pages give no visual
 * clue about which account a window belongs to, so the switcher highlights the
 * row the user is actually looking at. Windows reads this from the long-lived
 * helper in a few milliseconds; macOS would have to spawn `osascript` each time,
 * so it polls slowly instead.
 */
export const ACTIVE_POLL_MS = process.platform === "win32" ? 260 : 1_100;

let activePollTimer: NodeJS.Timeout | null = null;
let activePollBusy = false;
let activeInstanceId: string | null = null;
/**
 * When we last told the overlay "this one is in front".
 *
 * Raising a window and the OS reporting it as foreground are not instantaneous:
 * Windows can take a beat after `SetForegroundWindow`, and a poll landing in that
 * gap would report "nothing of ours is in front" and wipe the highlight the user
 * just triggered. A short grace period absorbs that race without hiding a real
 * failure for long.
 */
let activePublishAt = 0;
export const ACTIVE_PUBLISH_GRACE_MS = 900;

export function publishActiveInstance(next: string | null): void {
  if (next === activeInstanceId) return;
  activeInstanceId = next;
  if (next !== null) activePublishAt = Date.now();
  if (ctx.overlayWindow && !ctx.overlayWindow.isDestroyed()) {
    ctx.overlayWindow.webContents.send(IPC.instanceActive, next);
  }
}

export async function pollActiveInstance(): Promise<void> {
  if (activePollBusy || !ctx.service) return;
  activePollBusy = true;
  try {
    const next = nextActiveInstanceId({
      foregroundPid: await foregroundWindowPid(),
      selfPid: process.pid,
      instances: ctx.service.snapshot().instances,
    });
    // `undefined` means "keep the current highlight": either the foreground
    // could not be read, or it is one of our own windows.
    if (next === undefined) return;
    // A raise we just performed may not have reached the foreground yet.
    if (next === null && Date.now() - activePublishAt < ACTIVE_PUBLISH_GRACE_MS) return;
    publishActiveInstance(next);
  } finally {
    activePollBusy = false;
  }
}

export function startActiveWatcher(): void {
  if (activePollTimer || !ctx.service) return;
  activePollTimer = setInterval(() => {
    void pollActiveInstance();
  }, ACTIVE_POLL_MS);
  void pollActiveInstance();
}

export function stopActiveWatcher(): void {
  if (activePollTimer) {
    clearInterval(activePollTimer);
    activePollTimer = null;
  }
  publishActiveInstance(null);
}

// ---- transient identity label over a just-raised window ----

export const FOCUS_LABEL_WIDTH = 420;
export const FOCUS_LABEL_HEIGHT = 84;
/** Long enough to read a name, short enough not to sit on top of the page. */
export const FOCUS_LABEL_DURATION = 2_200;

let focusLabelTimer: NodeJS.Timeout | null = null;
let focusLabelSeq = 0;
/** Latest payload while the label page is still loading; only this one is sent. */
let pendingFocusLabel: FocusLabelPayload | null = null;
let waitingForFocusLabelLoad = false;

/**
 * A frameless, click-through window that shows the account name over the window
 * that was just raised. It never takes focus: stealing it would immediately
 * undo the raise it is describing.
 */
export function ensureFocusLabel(): BrowserWindow {
  if (ctx.focusLabelWindow && !ctx.focusLabelWindow.isDestroyed()) return ctx.focusLabelWindow;
  const win = new BrowserWindow({
    width: FOCUS_LABEL_WIDTH,
    height: FOCUS_LABEL_HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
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
  win.setIgnoreMouseEvents(true);
  win.setAlwaysOnTop(true, process.platform === "darwin" ? "floating" : "screen-saver");
  if (process.platform === "darwin") {
    // Same reason as the strip: the default transform would turn the process
    // into a UIElementApplication and take the Dock icon with it.
    win.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
  }
  win.on("closed", () => {
    if (ctx.focusLabelWindow === win) ctx.focusLabelWindow = null;
  });
  if (isDev && process.env["ELECTRON_RENDERER_URL"]) {
    void win.loadURL(`${process.env["ELECTRON_RENDERER_URL"]}#focus-label`);
  } else {
    void win.loadFile(join(__dirname, "../renderer/index.html"), { hash: "focus-label" });
  }
  ctx.focusLabelWindow = win;
  return win;
}

export function hideFocusLabel(): void {
  if (focusLabelTimer) {
    clearTimeout(focusLabelTimer);
    focusLabelTimer = null;
  }
  pendingFocusLabel = null;
  if (ctx.focusLabelWindow && !ctx.focusLabelWindow.isDestroyed()) ctx.focusLabelWindow.hide();
}

/** Shows the label over one window; the payload is built from the identity. */
export function flashFocusLabel(instanceId: string, rect: ScreenRect | undefined): void {
  if (headless) return;
  if (!(ctx.settingsCache?.focusLabelEnabled ?? true)) return;
  if (!ctx.service || !rect) return;
  const snapshot = ctx.service.snapshot();
  const instance = snapshot.instances.find((item) => item.id === instanceId);
  if (!instance) return;
  const identity = instance.identityId ? ctx.service.findIdentity(instance.identityId) : undefined;
  const site = snapshot.sites.find((item) => item.id === instance.siteId);
  focusLabelSeq += 1;
  const payload: FocusLabelPayload = {
    label: instance.label,
    ...(identity?.role ? { role: identity.role } : {}),
    color: identity?.color ?? "slate",
    ...(snapshot.sites.length > 1 && site ? { site: site.name } : {}),
    seq: focusLabelSeq,
  };
  const win = ensureFocusLabel();
  const area = screen.getDisplayMatching({
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  }).workArea;
  const x = Math.round(
    Math.min(
      Math.max(area.x + OVERLAY_MARGIN, rect.x + rect.width / 2 - FOCUS_LABEL_WIDTH / 2),
      Math.max(area.x, area.x + area.width - FOCUS_LABEL_WIDTH - OVERLAY_MARGIN),
    ),
  );
  const y = Math.round(
    Math.min(
      Math.max(area.y + OVERLAY_MARGIN, rect.y + 14),
      Math.max(area.y, area.y + area.height - FOCUS_LABEL_HEIGHT - OVERLAY_MARGIN),
    ),
  );
  win.setBounds({ x, y, width: FOCUS_LABEL_WIDTH, height: FOCUS_LABEL_HEIGHT });
  const reveal = (next: FocusLabelPayload) => {
    if (win.isDestroyed()) return;
    win.webContents.send(IPC.focusLabelShow, next);
    win.showInactive();
    win.setAlwaysOnTop(true, process.platform === "darwin" ? "floating" : "screen-saver");
  };
  if (win.webContents.isLoading()) {
    // Rapid switches while the window is still loading must not queue one send
    // per click: keep only the newest payload and flush it once when ready.
    pendingFocusLabel = payload;
    if (!waitingForFocusLabelLoad) {
      waitingForFocusLabelLoad = true;
      win.webContents.once("did-finish-load", () => {
        waitingForFocusLabelLoad = false;
        const next = pendingFocusLabel;
        pendingFocusLabel = null;
        if (next) reveal(next);
      });
    }
  } else {
    reveal(payload);
  }
  if (focusLabelTimer) clearTimeout(focusLabelTimer);
  focusLabelTimer = setTimeout(hideFocusLabel, FOCUS_LABEL_DURATION);
}
