// 主进程共享状态：ctx 单例（各域可变的窗口/服务引用）与 const 共享实例，
// 以及跨域广播。字段初值与拆分前 index.ts 的模块级声明一致。

import { BrowserWindow, Tray, webContents } from "electron";
import { join } from "node:path";
import { AiActivityStore } from "@core/ai-activity";
import { MessageStore } from "@core/messages";
import { WorkspaceService } from "@core/service";
import { parseAccountBundle } from "@shared/accounts-transfer";
import type { ApprovalRequest } from "@shared/ipc";
import { IPC } from "@shared/ipc";
import { parseExportFile } from "@shared/transfer";
import type { AiActivityRecord, AppMessageView, AppSettings, DownloadEntry } from "@shared/types";
import type { UpdateCheckResult } from "@shared/update";
import { userDataDir } from "./config";
import { DownloadManager } from "./downloads";
import { EmbeddedBrowser } from "./embedded/browser";
import { BrowserGuestManager } from "./embedded/guests";
import { LoginCaptureStore } from "./embedded/login-capture";
import { PopoutManager } from "./embedded/popout";
import { McpServer } from "./mcp/server";
import { OVERLAY_DEFAULT_HEIGHT, OVERLAY_DEFAULT_WIDTH, syncOverlay } from "./windows/overlay";

export interface AppContext {
  mainWindow: BrowserWindow | null;
  overlayWindow: BrowserWindow | null;
  service: WorkspaceService | null;
  quitting: boolean;
  currentTheme: AppSettings["theme"];
  tray: Tray | null;
  mcpServer: McpServer | null;
  settingsCache: AppSettings | null;
  embedded: EmbeddedBrowser | null;
  popouts: PopoutManager | null;
  guestManager: BrowserGuestManager;
  pendingImport: { path: string; payload: ReturnType<typeof parseExportFile> } | null;
  pendingAccountBundle: { path: string; payload: ReturnType<typeof parseAccountBundle> } | null;
  pendingUpdate: UpdateCheckResult | null;
  approvalPayload: ApprovalRequest | null;
  overlaySize: { width: number; height: number };
  overlayCompact: boolean;
  approvalWindow: BrowserWindow | null;
  approvalReady: boolean;
  focusLabelWindow: BrowserWindow | null;
}

// 单例：字段在启动装配时赋值；guestManager/downloads/loginCaptures 等实例下方直接初始化。
export const ctx: AppContext = {
  mainWindow: null,
  overlayWindow: null,
  service: null,
  quitting: false,
  currentTheme: "dark",
  tray: null,
  mcpServer: null,
  settingsCache: null,
  embedded: null,
  popouts: null,
  guestManager: null as never,
  pendingImport: null,
  pendingAccountBundle: null,
  pendingUpdate: null,
  approvalPayload: null,
  overlaySize: { width: OVERLAY_DEFAULT_WIDTH, height: OVERLAY_DEFAULT_HEIGHT },
  overlayCompact: false,
  approvalWindow: null,
  approvalReady: false,
  focusLabelWindow: null,
};

/** Logins seen in embedded pages, waiting for the user to accept or dismiss. */
export const loginCaptures = new LoginCaptureStore();
/**
 * The message centre's history.
 *
 * Created lazily rather than at module scope: `userData` is only final after the
 * dev/installed split has run, so a store built too early would open the file in
 * Electron's default directory instead of beside `workspace.json`.
 */
let messages: MessageStore | null = null;

export function messageStore(): MessageStore {
  if (!messages) messages = new MessageStore(join(userDataDir(), "messages.json"));
  return messages;
}

/**
 * The AI activity log.
 *
 * Its own file, not the message centre: a busy assistant writes dozens of rows an
 * hour, and sharing the 500-row message cap meant login captures and expired
 * accounts were pushed out of the list they were meant to be read in.
 */
let aiActivity: AiActivityStore | null = null;

export function aiActivityStore(): AiActivityStore {
  if (!aiActivity) aiActivity = new AiActivityStore(join(userDataDir(), "ai-activity.json"));
  return aiActivity;
}

export function broadcastAiActivity(): AiActivityRecord[] {
  const list = aiActivityStore().list();
  if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
    ctx.mainWindow.webContents.send(IPC.aiActivityChanged, list);
  }
  return list;
}

/**
 * The history as the interface sees it.
 *
 * Staleness is decided here, on every read, because it is a fact about the world
 * rather than about the message: a capture token only lives in this process, a
 * tab only while it is open, an identity only until it is deleted. History from
 * last week still says what happened and simply stops offering the action.
 */
export function messageViews(): AppMessageView[] {
  const openTabs = new Set(ctx.embedded?.state().tabs.map((tab) => tab.id) ?? []);
  const pendingTokens = new Set(loginCaptures.list().map((item) => item.token));
  const identities = new Set((ctx.service?.snapshot().identities ?? []).map((item) => item.id));
  return messageStore()
    .list()
    // Rows written before AI activity moved out of the message centre are still
    // on disk. They are dropped on the way out rather than migrated: the record
    // they describe is already in the AI log's own history from that day on, and
    // a half-migrated row would show up as news a second time.
    .filter((message) => (message.kind as string) !== "ai")
    .map((message) => {
      if (!message.action) return message;
      const stale =
        message.action.type === "login-capture"
          ? !pendingTokens.has(message.action.token)
          : message.action.type === "tab"
            ? !openTabs.has(message.action.tabId)
            : !identities.has(message.action.identityId);
      return stale ? { ...message, stale: true } : message;
    });
}

export function broadcastMessages(): AppMessageView[] {
  const list = messageViews();
  if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
    ctx.mainWindow.webContents.send(IPC.messagesChanged, list);
  }
  return list;
}
/**
 * CDP sessions on `<webview>` guests.
 *
 * Exists independently of `embedded`: the guest lifecycle belongs to the DOM
 * (the renderer creates and removes the nodes), so this manager has to be live
 * from the first window, not from the first browser tab. Popup routing is
 * attached once a guest is mapped to a tab; until then a guest that asks for a
 * window simply does not get one.
 */
ctx.guestManager = new BrowserGuestManager({
  /*
   * A released session comes back bare, and two things live in it.
   *
   * `Page.enable` is restored by the manager itself (dialog and lifecycle events
   * hang off it). Pre-document scripts are restored here: the registrations live
   * in the session, so an idle detach wipes them, and a page whose node the
   * renderer replaced starts on a brand-new guest that never had them. The tab
   * record holds the source of truth; this replays it.
   *
   * Read lazily: this manager is constructed before the browser exists, and the
   * browser comes and goes with the window.
   */
  onSessionOpen: async (guestId, cdp) => {
    const tabId = ctx.guestManager.keyFor(guestId);
    if (!tabId || !ctx.embedded) return;
    await ctx.embedded.replayInitScripts(tabId, cdp).catch(() => undefined);
    await ctx.embedded.replayConsoleScript(tabId, cdp).catch(() => undefined);
    await ctx.embedded.replayClientIdentity(tabId, cdp).catch(() => undefined);
  },
});
/**
 * Downloads from every identity partition, for the browser toolbar.
 *
 * Created up front rather than with the browser: the list has to survive the
 * surface being closed and reopened, and the IPC channel answers even before a
 * tab exists.
 */
export const downloads = new DownloadManager(broadcastDownloads);
/**
 * Pushes the pending-login list to the renderer.
 *
 * One channel for the whole list rather than an event per change: the bar shows
 * the newest entry and a panel shows the rest, and both read from the same list.
 * Sending the list also makes expiry self-correcting — a capture that timed out
 * simply stops appearing.
 */
export function sendPendingLogins(): void {
  if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) return;
  ctx.mainWindow.webContents.send(IPC.embeddedLoginChanged, loginCaptures.list());
}

export function broadcastWorkspace(): void {
  if (!ctx.service) return;
  const snapshot = ctx.service.snapshot();
  for (const win of [ctx.mainWindow, ctx.overlayWindow]) {
    if (win && !win.isDestroyed()) win.webContents.send(IPC.workspaceChanged, snapshot);
  }
  syncOverlay(snapshot);
}

/**
 * Pushes the endpoint state to the window.
 *
 * The status bar shows whether the endpoint is running and on which port on
 * every screen, so a port change or a toggle has to reach it without the user
 * opening settings and back.
 */
export function broadcastMcp(): void {
  if (!ctx.mcpServer) return;
  if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
    ctx.mainWindow.webContents.send(IPC.mcpChanged, ctx.mcpServer.status());
  }
}

/**
 * The toolbar draws the list, so it is told whenever an entry changes.
 *
 * The manager throttles progress updates; a finished download skips that and
 * arrives immediately, because "it is done" is the one update the user acts on.
 */
export function broadcastDownloads(entries: DownloadEntry[]): void {
  if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
    ctx.mainWindow.webContents.send(IPC.downloadsChanged, entries);
  }
}
