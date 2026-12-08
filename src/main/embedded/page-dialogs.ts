// 嵌入式浏览器的 JavaScript 弹窗（alert/confirm/prompt/beforeunload）拦截与应答（从 browser.ts 抽离）。
import type { Event as ElectronEvent, WebContents } from "electron";

export const DIALOG_AUTO_DISMISS_MS = 30_000;

export const DIALOG_BLOCKING_HINT =
  "用 read_browser_dialog 确认内容，用 handle_browser_dialog 回答（accept: true 为确定），然后再继续。";

export const BEFOREUNLOAD_HINT =
  "离开被页面的 beforeunload 处理器拦下了，页面还留在原地且可以继续操作。" +
  "用 handle_browser_dialog 决定：accept: true 离开（会重新发起刚才那次导航），accept: false 留下。";

export interface DialogPayload {
  type: string;
  message: string;
  defaultPrompt?: string;
  url?: string;
}

export class DialogInterruptedError extends Error {
  readonly dialog: DialogPayload;
  constructor(dialog: DialogPayload) {
    super(
      `动作触发了 ${dialog.type} 弹窗：「${dialog.message.replace(/\s+/g, " ").trim().slice(0, 120)}」。${DIALOG_BLOCKING_HINT}`,
    );
    this.name = "DialogInterruptedError";
    this.dialog = dialog;
  }
}

export interface DialogOpenedInfo {
  dialog: DialogPayload;
  hint: string;
}

export interface TabDialogState {
  type: "alert" | "confirm" | "prompt" | "beforeunload";
  message: string;
  defaultPrompt?: string;
  url?: string;
  openedAt: number;
  autoDismiss?: ReturnType<typeof setTimeout>;
  blocksPage?: boolean;
  blockedTarget?: string;
}

export interface DialogTabRecord {
  id: string;
  view: { webContents: WebContents };
  cdp: {
    onEvent(listener: (method: string, params: Record<string, unknown>) => void): () => void;
    handleDialog(accept: boolean, promptText?: string): Promise<void>;
  };
  dialog?: TabDialogState;
  dialogListener?: () => void;
  dialogWait?: { promise: Promise<void>; resolve: () => void };
  unloadWait?: { promise: Promise<void>; resolve: () => void };
  unloadAnswer?: "leave";
  pendingUnloadNav?: string;
}

export interface PageDialogsHost<T extends DialogTabRecord = DialogTabRecord> {
  readonly dialogAutoDismissMs?: number;
  findTab(tabId: string): T | undefined;
  requireTab(tabId: string): T;
  whenReady(tab: T, targetUrl: string): Promise<void>;
  syncSessionHold(tab: T): void;
  emitState(): void;
}

export function dialogStatusImpl<T extends DialogTabRecord>(
  host: PageDialogsHost<T>,
  tabId: string,
): {
  dialog: {
    type: string;
    message: string;
    defaultPrompt?: string;
    url?: string;
    msOpen: number;
    pageBlocked: boolean;
    hint?: string;
  } | null;
} {
  const tab = host.findTab(tabId);
  if (!tab?.dialog) return { dialog: null };
  const blocked = tab.dialog.blocksPage !== false;
  return {
    dialog: {
      type: tab.dialog.type,
      message: tab.dialog.message,
      ...(tab.dialog.defaultPrompt ? { defaultPrompt: tab.dialog.defaultPrompt } : {}),
      ...(tab.dialog.url ? { url: tab.dialog.url } : {}),
      msOpen: Date.now() - tab.dialog.openedAt,
      pageBlocked: blocked,
      ...(blocked ? { hint: DIALOG_BLOCKING_HINT } : { hint: BEFOREUNLOAD_HINT }),
    },
  };
}

export async function handleDialogImpl<T extends DialogTabRecord>(
  host: PageDialogsHost<T>,
  tabId: string,
  options: { accept: boolean; promptText?: string },
): Promise<{ ok: true; handled: boolean; type?: string; note?: string }> {
  const tab = host.requireTab(tabId);
  const open = tab.dialog;
  const type = open?.type;
  if (open && open.blocksPage === false) {
    const target = open.blockedTarget;
    clearDialogImpl(host, tab);
    if (!options.accept) {
      return { ok: true, handled: true, type: "beforeunload" };
    }
    if (!target) {
      return {
        ok: true,
        handled: false,
        type: "beforeunload",
        note: "这次拦截拿不到要去的地址（不是本工具发起的导航），无法替页面重发；页面保持在原地。",
      };
    }
    tab.unloadAnswer = "leave";
    await tab.view.webContents.loadURL(target).catch(() => {
      delete tab.unloadAnswer;
    });
    await host.whenReady(tab, target);
    return { ok: true, handled: true, type: "beforeunload" };
  }
  try {
    await tab.cdp.handleDialog(options.accept, options.promptText);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/no dialog is showing|No dialog/i.test(message)) {
      clearDialogImpl(host, tab);
      return { ok: true, handled: false, ...(type ? { type } : {}) };
    }
    throw error;
  }
  clearDialogImpl(host, tab);
  await new Promise((resolve) => setTimeout(resolve, 30));
  return { ok: true, handled: true, ...(type ? { type } : {}) };
}

export function trackDialogsImpl<T extends DialogTabRecord>(
  host: PageDialogsHost<T>,
  tab: T,
): void {
  tab.dialogListener?.();
  tab.dialogListener = tab.cdp.onEvent((method, params) => {
    if (method === "Page.javascriptDialogOpening") {
      const type = String(params["type"] ?? "");
      const known =
        type === "alert" || type === "confirm" || type === "prompt" || type === "beforeunload";
      clearDialogImpl(host, tab);
      tab.dialog = {
        type: known ? type : "alert",
        message: String(params["message"] ?? ""),
        ...(typeof params["defaultPrompt"] === "string" && params["defaultPrompt"]
          ? { defaultPrompt: params["defaultPrompt"] }
          : {}),
        ...(typeof params["url"] === "string" && params["url"] ? { url: params["url"] } : {}),
        openedAt: Date.now(),
      };
      tab.dialogWait?.resolve();
      const budget = host.dialogAutoDismissMs ?? DIALOG_AUTO_DISMISS_MS;
      tab.dialog.autoDismiss = setTimeout(() => {
        const open = tab.dialog;
        if (!open) return;
        delete open.autoDismiss;
        if (open.blocksPage === false) {
          clearDialogImpl(host, tab);
          host.emitState();
          return;
        }
        void tab.cdp.handleDialog(false).catch(() => undefined);
        clearDialogImpl(host, tab);
        host.emitState();
      }, budget);
      tab.dialog.autoDismiss.unref?.();
      host.syncSessionHold(tab);
      host.emitState();
      return;
    }
    if (method === "Page.javascriptDialogClosed") {
      if (tab.dialog?.blocksPage === false) return;
      clearDialogImpl(host, tab);
      host.emitState();
    }
  });
}

export function clearDialogImpl<T extends DialogTabRecord>(host: PageDialogsHost<T>, tab: T): void {
  const dialog = tab.dialog;
  if (!dialog) return;
  if (dialog.autoDismiss) clearTimeout(dialog.autoDismiss);
  delete tab.dialog;
  if (dialog.type === "beforeunload") delete tab.pendingUnloadNav;
  host.syncSessionHold(tab);
}

export function recordUnloadBlockImpl<T extends DialogTabRecord>(
  host: PageDialogsHost<T>,
  tab: T,
  event: ElectronEvent,
): void {
  if (tab.unloadAnswer === "leave") {
    delete tab.unloadAnswer;
    event.preventDefault();
    return;
  }
  const blockedTarget = tab.pendingUnloadNav;
  clearDialogImpl(host, tab);
  tab.dialog = {
    type: "beforeunload",
    message: "页面要求确认后才允许离开当前地址。",
    ...(blockedTarget ? { blockedTarget } : {}),
    openedAt: Date.now(),
    blocksPage: false,
  };
  tab.unloadWait?.resolve();
  host.emitState();
}

export function openDialogWaitImpl(tab: DialogTabRecord): {
  promise: Promise<void>;
  resolve: () => void;
} {
  if (!tab.dialogWait) {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    tab.dialogWait = { promise, resolve };
  }
  return tab.dialogWait;
}

export function dialogOpenedFieldsImpl(error: DialogInterruptedError): DialogOpenedInfo {
  return {
    dialog: error.dialog,
    hint: `动作已发出，页面用上面的弹窗接管了流程；这条命令提前中断，页面与弹窗保持原样。${DIALOG_BLOCKING_HINT}`,
  };
}

export function throwIfDialogOpenImpl(tab: DialogTabRecord, cause?: unknown): never {
  const dialog = tab.dialog;
  if (!dialog) throw cause instanceof Error ? cause : new Error(String(cause));
  const message = dialog.message.replace(/\s+/g, " ").trim().slice(0, 120);
  throw new Error(
    `页面被一个 ${dialog.type} 弹窗挡住，这条命令没有做完：「${message}」。` +
      "用 read_browser_dialog 看它，用 handle_browser_dialog 回答（accept: true 为确定），然后再重试。",
  );
}

export async function withDialogHintImpl<R>(
  tab: DialogTabRecord,
  run: () => Promise<R>,
): Promise<R> {
  if (tab.dialog && tab.dialog.blocksPage !== false) throwIfDialogOpenImpl(tab);
  const wait = openDialogWaitImpl(tab);
  const runPromise = run();
  runPromise.catch(() => undefined);
  try {
    return await Promise.race([
      runPromise,
      wait.promise.then(() => {
        throw new DialogInterruptedError({
          type: tab.dialog?.type ?? "alert",
          message: tab.dialog?.message ?? "",
          ...(tab.dialog?.defaultPrompt ? { defaultPrompt: tab.dialog.defaultPrompt } : {}),
          ...(tab.dialog?.url ? { url: tab.dialog.url } : {}),
        });
      }),
    ]);
  } catch (error) {
    if (!(error instanceof DialogInterruptedError)) {
      if (tab.dialog && tab.dialog.blocksPage !== false) {
        throwIfDialogOpenImpl(tab, error);
      }
    }
    throw error;
  } finally {
    if (tab.dialogWait === wait) delete tab.dialogWait;
  }
}
