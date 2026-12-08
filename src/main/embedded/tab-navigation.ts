// 嵌入式浏览器的导航、就绪判定、历史前后退与刷新清缓存（从 browser.ts 抽离）。
import { type EmbeddedTab, normalizeEmbeddedUrl } from "@shared/embedded";
import { session } from "electron";
import type { BrowserStore, TabRecord } from "./browser-types";
import { BEFOREUNLOAD_HINT } from "./page-dialogs";
import {
  installPageActivityImpl,
  partitionOfImpl,
  refreshClientIdentityImpl,
} from "./session-scripts";
import { syncTabImpl } from "./tab-wiring";

export interface TabNavigationHost {
  readonly store: BrowserStore;
  requireTab(tabId: string): TabRecord;
  describe(tab: TabRecord): EmbeddedTab;
  safeNav(tab: TabRecord, direction: "canGoBack" | "canGoForward"): boolean;
  throwIfDialogOpen(tab: TabRecord, cause?: unknown): never;
  wakeTab(tabId: string): Promise<void>;
  applyLayout(): void;
  emitState(): void;
  zoomBy(tabId: string, direction: "in" | "out" | "reset"): number;
}

/**
 * Whether two URLs address the same document.
 *
 * Used only to recognise that a navigation arrived: absolute vs relative form
 * and a trailing slash are the same page, while a genuinely different path is
 * not. Query and hash are ignored — a login bounce keeps them different on
 * purpose, and treating that as "still navigating" would time out.
 */
function sameDocumentUrl(actual: string, expected: string): boolean {
  try {
    const a = new URL(actual);
    const b = new URL(expected);
    const trim = (path: string) => path.replace(/\/+$/, "") || "/";
    return a.origin === b.origin && trim(a.pathname) === trim(b.pathname);
  } catch {
    return actual === expected;
  }
}

/**
 * Has a navigation landed?
 *
 * Exported because the rule is easy to get subtly wrong and the cost of getting
 * it wrong is invisible: a comparison that only accepted the requested address
 * made every login page (`/` → `/login`, `/login` → `/home`) sit out the whole
 * ten-second deadline.
 */
export function navigationArrived(input: {
  href: string;
  state: string;
  wanted: string;
  startedFrom?: string;
}): boolean {
  const parsed = input.state === "interactive" || input.state === "complete";
  if (!parsed) return false;
  if (input.href === input.wanted || sameDocumentUrl(input.href, input.wanted)) return true;
  return Boolean(input.startedFrom) && input.href !== input.startedFrom;
}

/** Waits for the page to have landed on `url` with a parsed document. */
export async function whenReadyImpl(
  tab: TabRecord,
  url: string,
  startedFrom?: string,
  timeoutMs = 10_000,
): Promise<void> {
  const startedAt = Date.now();
  const wanted = normalizeEmbeddedUrl(url) ?? url;
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const ready = await tab.cdp.evaluate<{ href: string; state: string }>(
        "({ href: location.href, state: document.readyState })",
      );
      if (navigationArrived({ ...ready, wanted, startedFrom })) return;
    } catch {
      // Navigation in progress: the execution context is being replaced.
    }
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
}

/** Navigates the tab and reports whether the page let it happen. */
export async function navigateImpl(
  host: TabNavigationHost,
  tabId: string,
  url: string,
): Promise<{ tab: EmbeddedTab; cancelled?: "beforeunload"; note?: string }> {
  const tab = host.requireTab(tabId);
  if (tab.dialog && tab.dialog.blocksPage !== false) host.throwIfDialogOpen(tab);
  const target = normalizeEmbeddedUrl(url);
  if (!target) throw new Error("只支持 http(s) 地址");
  const before = (() => {
    try {
      return tab.view.webContents.getURL();
    } catch {
      return "";
    }
  })();
  void host.wakeTab(tabId);
  await refreshClientIdentityImpl(tab);
  tab.pendingUnloadNav = target;
  let resolveUnload!: () => void;
  const unloadPromise = new Promise<void>((done) => {
    resolveUnload = done;
  });
  tab.unloadWait = { promise: unloadPromise, resolve: resolveUnload };
  try {
    await tab.view.webContents.loadURL(target).catch(() => {
      // 拦截（did-fail-load）与加载失败都到这里；是不是拦截由下面的记录说话。
    });
    if (host.store.options.guests) {
      await Promise.race([whenReadyImpl(tab, target, before), tab.unloadWait.promise]);
    }
    await installPageActivityImpl(tab);
  } finally {
    if (tab.unloadWait?.promise === unloadPromise) delete tab.unloadWait;
    if (tab.dialog?.type !== "beforeunload") delete tab.pendingUnloadNav;
  }
  const blocked = tab.dialog?.type === "beforeunload" && tab.dialog.blocksPage === false;
  syncTabImpl(tab);
  host.applyLayout();
  host.emitState();
  if (blocked) {
    return {
      tab: host.describe(tab),
      cancelled: "beforeunload",
      note: BEFOREUNLOAD_HINT,
    };
  }
  return { tab: host.describe(tab) };
}

export function backImpl(host: TabNavigationHost, tabId: string): void {
  const tab = host.requireTab(tabId);
  void host.wakeTab(tabId);
  if (host.safeNav(tab, "canGoBack")) tab.view.webContents.navigationHistory.goBack();
}

export function forwardImpl(host: TabNavigationHost, tabId: string): void {
  const tab = host.requireTab(tabId);
  void host.wakeTab(tabId);
  if (host.safeNav(tab, "canGoForward")) tab.view.webContents.navigationHistory.goForward();
}

export function reloadImpl(host: TabNavigationHost, tabId: string): void {
  const tab = host.requireTab(tabId);
  void host.wakeTab(tabId);
  tab.crashed = false;
  tab.view.webContents.reload();
}

/** Reloads bypassing the HTTP cache — Chrome's Ctrl+Shift+R. */
export function hardReloadImpl(host: TabNavigationHost, tabId: string): void {
  const tab = host.requireTab(tabId);
  void host.wakeTab(tabId);
  tab.crashed = false;
  tab.view.webContents.reloadIgnoringCache();
}

/** Reloads whatever page the chrome is currently framing (app-level Ctrl+R). */
export function reloadActiveImpl(host: TabNavigationHost): void {
  if (host.store.activeTabId) reloadImpl(host, host.store.activeTabId);
}

/** Zooms whatever page the chrome is currently framing (app-level Cmd+±/0). */
export function zoomActiveImpl(
  host: TabNavigationHost,
  direction: "in" | "out" | "reset",
): number | undefined {
  if (!host.store.activeTabId) return undefined;
  return host.zoomBy(host.store.activeTabId, direction);
}

/** Drops the page's HTTP cache, then reloads it — "empty cache and reload". */
export async function clearCacheAndReloadImpl(
  host: TabNavigationHost,
  tabId: string,
): Promise<void> {
  const tab = host.requireTab(tabId);
  void host.wakeTab(tabId);
  await session.fromPartition(partitionOfImpl(host.store, tab)).clearCache();
  if (tab.view.webContents.isDestroyed()) return;
  tab.crashed = false;
  tab.view.webContents.reloadIgnoringCache();
}

export function hardReloadActiveImpl(host: TabNavigationHost): void {
  if (host.store.activeTabId) hardReloadImpl(host, host.store.activeTabId);
}
