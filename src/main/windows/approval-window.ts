// AI 授权弹窗：摆放、载荷同步与决策回传。

// ---- the authorization window ----

import { BrowserWindow } from "electron";
import { join } from "node:path";
import { IPC } from "@shared/ipc";
import type { AiApprovalDecision } from "@shared/types";
import { ctx } from "../app-context";

import { APPROVAL_TIMEOUT_MS, ApprovalCoordinator } from "../approval";
import { appDisplayName, headless, isDev } from "../config";
import { appIconPath } from "../tray-menu";
import { OVERLAY_MARGIN, overlayDisplayArea, reinforceOverlayTop } from "../windows/overlay";

/**
 * Width and height of the authorization card.
 *
 * Wider than the switcher strip and fixed: the card carries one sentence, one
 * line of site context, one note, and four buttons in a row. The height is
 * measured from the card's own content — a taller window would leave a dead band
 * under the buttons that no amount of CSS could remove, because the window is the
 * frame the card is drawn inside.
 */
export const APPROVAL_WIDTH = 420;
export const APPROVAL_HEIGHT = 176;


/**
 * The queue behind the window.
 *
 * Constructed with `onChange` wired to {@link syncApprovalWindow}, which is the
 * only thing that shows, updates or closes the window — the coordinator itself
 * has no idea a window exists.
 */
export const approvals = new ApprovalCoordinator(APPROVAL_TIMEOUT_MS, Date.now, () => {
  syncApprovalWindow();
});

/**
 * Puts the window in the bottom-right corner of the display the main window is
 * on.
 *
 * Recomputed on every show rather than cached: the user may have dragged the app
 * to another monitor between two requests. `setBounds` rather than
 * `setPosition` because on Windows a transparent frameless window drifts a pixel
 * taller on every position-only call (the overlay's drag had the same bug).
 */
export function placeApprovalWindow(win: BrowserWindow): void {
  const area = overlayDisplayArea();
  win.setBounds({
    x: Math.max(area.x, area.x + area.width - APPROVAL_WIDTH - OVERLAY_MARGIN),
    y: Math.max(area.y, area.y + area.height - APPROVAL_HEIGHT - OVERLAY_MARGIN),
    width: APPROVAL_WIDTH,
    height: APPROVAL_HEIGHT,
  });
}

export function ensureApprovalWindow(): BrowserWindow {
  if (ctx.approvalWindow && !ctx.approvalWindow.isDestroyed()) return ctx.approvalWindow;
  ctx.approvalReady = false;
  const win = new BrowserWindow({
    width: APPROVAL_WIDTH,
    height: APPROVAL_HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    // Same reason as the switcher: Windows adds an invisible resize border to
    // frameless windows, and this one is small enough that the border is most of
    // it.
    thickFrame: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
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
  win.on("show", () => reinforceOverlayTop(win));
  win.on("closed", () => {
    if (ctx.approvalWindow === win) ctx.approvalWindow = null;
    ctx.approvalReady = false;
  });
  win.webContents.on("did-finish-load", () => {
    ctx.approvalReady = true;
    // Whatever was asked while the page was still loading is sent now; only the
    // newest request matters, since the others are queued in the coordinator.
    if (ctx.approvalPayload) win.webContents.send(IPC.approvalRequest, ctx.approvalPayload);
  });
  if (isDev && process.env["ELECTRON_RENDERER_URL"]) {
    void win.loadURL(`${process.env["ELECTRON_RENDERER_URL"]}#approval`);
  } else {
    void win.loadFile(join(__dirname, "../renderer/index.html"), { hash: "approval" });
  }
  ctx.approvalWindow = win;
  return win;
}

/**
 * Shows the next question, or closes the window when the queue is empty.
 *
 * `showInactive` on purpose: the question is blocking the AI, not the person. A
 * window that stole focus could pull the caret out of whatever the user was
 * typing into — including the page the AI is waiting on.
 */
export function syncApprovalWindow(): void {
  const current = approvals.current() ?? null;
  if (!current) {
    ctx.approvalPayload = null;
    if (ctx.approvalWindow && !ctx.approvalWindow.isDestroyed() && ctx.approvalWindow.isVisible()) {
      ctx.approvalWindow.hide();
      ctx.approvalWindow.webContents.send(IPC.approvalDismiss);
    }
    return;
  }
  ctx.approvalPayload = {
    id: current.id,
    tool: current.tool,
    summary: current.summary,
    actionKey: current.actionKey,
    ...(current.actionParams ? { actionParams: current.actionParams } : {}),
    origin: current.origin,
    siteName: current.siteName,
    context: current.context,
    tabTitle: current.tabTitle,
    expiresAt: current.expiresAt,
  };
  const win = ensureApprovalWindow();
  if (ctx.approvalReady && !win.isDestroyed()) {
    win.webContents.send(IPC.approvalRequest, ctx.approvalPayload);
  }
  /*
   * A headless run has no desktop to appear on, but the window still exists and
   * the page still runs — that is what lets the e2e suite drive the four buttons
   * through the debugger.
   */
  if (!headless) {
    placeApprovalWindow(win);
    if (!win.isVisible()) win.showInactive();
    reinforceOverlayTop(win);
  }
}

/**
 * Asks the person, for the MCP server.
 *
 * Headless runs have nobody to ask, and a write tool that waited the full minute
 * for an answer nobody could give would make every automated suite crawl. The
 * safe answer is immediate — unless the run explicitly opts into driving the
 * window through the debugger, which is how the approval flow gets tested.
 */
/**
 * Asks the person, for the MCP server.
 *
 * Whether anyone can be asked is decided where the server is constructed: a
 * headless run has nobody at the screen, so there is no approver at all and the
 * gate refuses with its own message instead of pretending a person said no.
 */
export async function requestApproval(input: {
  tool: string;
  summary: string;
  actionKey: string;
  actionParams?: Record<string, string>;
  origin: string;
  siteName: string;
  context: string;
  tabTitle: string;
}): Promise<AiApprovalDecision> {
  return approvals.ask(input);
}

/**
 * Whether a window can be shown at all.
 *
 * A headless run has no desktop, but it still builds the window and drives it
 * through the debugger when a suite opts in — that is how the four buttons get
 * tested. Without the opt-in there is no way to answer, so no one is asked.
 */
export function approvalInteractive(): boolean {
  return !headless || process.env["ENSEMBLE_APPROVAL_UI"] === "1";
}
export async function answerApproval(id: string, decision: AiApprovalDecision): Promise<void> {
  approvals.answer(id, decision);
}

export async function cancelApproval(id: string): Promise<void> {
  approvals.cancel(id);
}

/**
 * Whether an IPC call came from the authorization window.
 *
 * The console, the switcher and the authorization card are separate renderer
 * processes sharing one preload, so any of them can invoke any channel. For a
 * permission decision that matters: the answer must come from the card the user
 * was actually shown.
 */
export function approvalSender(event: Electron.IpcMainInvokeEvent): boolean {
  const win = ctx.approvalWindow;
  if (!win || win.isDestroyed()) return false;
  return event.sender.id === win.webContents.id;
}
