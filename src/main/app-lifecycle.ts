// 应用生命周期与底层工具：退出清理顺序、HTTP 认证协调、日志、app 事件注册。

import { app, session } from "electron";
import { appendFileSync, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { disposeWindowFocus } from "@core/launch/window-focus";
import { IPC } from "@shared/ipc";
import { ctx } from "./app-context";

import { isSpawnedWindow, userDataDir } from "./config";
import { fixRealmEncoding, HttpAuthCoordinator } from "./http-auth";
import { stopUpdateWatcher } from "./updater";
import { approvals } from "./windows/approval-window";
import { hideFocusLabel, stopActiveWatcher } from "./windows/focus-label";

export async function shutdownAndQuit(): Promise<void> {
  if (ctx.quitting) return;
  ctx.quitting = true;
  /*
   * One line per teardown step, through the same channel as startup.
   *
   * A quit that hangs used to leave nothing behind: the window closed and the
   * process just sat there, with no way to tell which step never returned.
   * The last `quit:` line in main.log names the step that is stuck; a `failed`
   * line names the step that threw. Ordering only — no behaviour here.
   */
  logLine("quit: shutdown-start");
  try {
    // Order matters: stop accepting new AI requests before tearing down browsers,
    // so a tool call cannot start a launch halfway through shutdown.
    await ctx.mcpServer?.stop();
    logLine("quit: mcp-stopped");
    stopUpdateWatcher();
    // No dialog can outlive the window it was about to answer for. An approval
    // question left open would keep its MCP call waiting past `mcpServer.stop()`,
    // so both are answered here — with a refusal, which is what a closed window
    // means.
    httpAuth.abandonAll();
    approvals.abandonAll();
    logLine("quit: approvals-abandoned");
    if (ctx.approvalWindow && !ctx.approvalWindow.isDestroyed()) ctx.approvalWindow.destroy();
    ctx.approvalWindow = null;
    ctx.approvalReady = false;
    ctx.approvalPayload = null;
    ctx.tray?.destroy();
    ctx.tray = null;
    logLine("quit: tray-destroyed");
    stopActiveWatcher();
    hideFocusLabel();
    if (ctx.focusLabelWindow && !ctx.focusLabelWindow.isDestroyed()) ctx.focusLabelWindow.destroy();
    ctx.focusLabelWindow = null;
    logLine("quit: focus-label-cleared");
    // 拆出的窗口在页面载体销毁前回收：它们是本进程的 Chromium 窗口，退出
    // 顺序约束的「回收浏览器」覆盖它们。
    await ctx.popouts?.dockAll();
    logLine("quit: popouts-docked");
    // Embedded views are Chromium renderers inside this process, so they must be
    // gone before the app quits; there is no external process to reclaim.
    ctx.embedded?.dispose();
    ctx.embedded = null;
    logLine("quit: embedded-disposed");
    // Any guest still attached belongs to the window being destroyed; closing
    // its session first is what keeps the teardown from racing the destruction.
    await ctx.guestManager.dispose();
    logLine("quit: guests-disposed");
    if (ctx.overlayWindow && !ctx.overlayWindow.isDestroyed()) ctx.overlayWindow.destroy();
    ctx.overlayWindow = null;
    disposeWindowFocus();
    logLine("quit: windows-focus-disposed");
    await ctx.service?.shutdown();
    logLine("quit: service-shutdown");
  } catch (error) {
    logLine(`quit: failed ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
    throw error;
  } finally {
    logLine("quit: app-quit-requested");
    app.quit();
  }
}

export function dateStamp(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
}

/**
 * Startup diagnostics on disk.
 *
 * A packaged macOS app launched from Finder has no readable stdout, so a failed
 * bind or a renderer that never finished loading left no trace anywhere the user
 * (or a later debugging session) could look. Startup-critical lines land in
 * userData/logs/main.log instead. The file is truncated past the cap rather than
 * rotated: one bounded file, nothing to clean up by hand.
 */
export const LOG_MAX_BYTES = 512 * 1024;

export function logLine(message: string): void {
  try {
    const dir = join(userDataDir(), "logs");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "main.log");
    if (existsSync(file) && statSync(file).size > LOG_MAX_BYTES) writeFileSync(file, "");
    appendFileSync(file, `${new Date().toISOString()} ${message}\n`, "utf8");
  } catch {
    // Diagnostics must never be the reason startup fails.
  }
}

// A second instance would own its own browsers and MCP port, and both would write
// workspace.json. The lock is this app's own exclusive-create file with the
// holder's pid in it: a crashed or force-killed previous run leaves the file
// behind, and the pid check is what tells a leftover (self-heals, lock taken)
// from a live instance (this start exits, saying why). The platform singleton
// this replaces treated the mere presence of the file as "already running",
// which twice sent a start into a silent quit with nothing but GPU warnings.
export const httpAuth = new HttpAuthCoordinator();
export const httpAuthSessions = new Map<Electron.Session, string>();
export let httpAuthSessionSeq = 0;

app.on(
  "login",
  (event, webContents, authenticationResponseDetails, authInfo, callback) => {
    event.preventDefault();
    const ses = webContents?.session ?? session.defaultSession;
    let sessionKey = httpAuthSessions.get(ses);
    if (!sessionKey) {
      httpAuthSessionSeq += 1;
      sessionKey = `s${httpAuthSessionSeq}`;
      httpAuthSessions.set(ses, sessionKey);
    }
    let origin = "";
    try {
      origin = new URL(authenticationResponseDetails.url).origin;
    } catch {
      // A malformed request URL still deserves the dialog; the key just gets
      // less specific and the credentials less reusable.
    }
    const shown = httpAuth.begin(
      `${authInfo.isProxy ? "proxy" : origin}|${authInfo.host}:${authInfo.port}|${authInfo.realm ?? ""}`,
      {
        host: authInfo.host,
        ...(authInfo.port ? { port: authInfo.port } : {}),
        ...(authInfo.realm ? { realm: fixRealmEncoding(authInfo.realm) } : {}),
        scheme: authInfo.scheme,
        isProxy: authInfo.isProxy,
      },
      callback,
    );
    if (shown) ctx.mainWindow?.webContents.send(IPC.httpAuthChallenge, shown);
  },
);

// Registering this listener takes over the quit decision: without an explicit
// app.quit() here the process stays alive after the last window closes (and a
// portable build's exe stays locked on Windows).
app.on("window-all-closed", () => {
  logLine("quit: window-all-closed");
  if (process.platform === "darwin") return;
  if (ctx.quitting) {
    app.quit();
    return;
  }
  // Tray mode keeps the process (and with it the MCP endpoint) alive even if the
  // window was destroyed without a close event. A spawned window has no tray to
  // come back through, so for it the window is the whole app.
  if (ctx.settingsCache?.closeToTray && !isSpawnedWindow) return;
  // Windows were destroyed without a close event; still stop our browsers.
  void shutdownAndQuit();
});

/**
 * Every quit path (tray menu, system shutdown, `app.quit()` from anywhere) funnels
 * through the same teardown: the MCP socket is closed first so no AI client can
 * start work while browsers are being reclaimed.
 */
app.on("before-quit", (event) => {
  if (ctx.quitting) return;
  logLine("quit: before-quit");
  event.preventDefault();
  void shutdownAndQuit();
});

process.on("uncaughtException", (error) => {
  console.error("[ensemble] uncaught exception", error);
});

// The last line of a clean run: pairs with "quit: shutdown-start" so a log ends
// with either the real exit code or — by its absence — proof the process never
// got there.
process.on("exit", (code) => {
  logLine(`quit: process-exit code=${code}`);
});

process.on("unhandledRejection", (reason) => {
  console.error("[ensemble] unhandled rejection", reason);
});
