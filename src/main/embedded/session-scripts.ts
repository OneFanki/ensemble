// 嵌入式浏览器的会话分区配置、登录捕获、页面活动/请求采集、客户端特征补丁与图标抓取（从 browser.ts 抽离）。
import { clientIdentityScript } from "@core/cdp/client-identity";
import {
  PAGE_ACTIVITY_READ_SCRIPT,
  PAGE_ACTIVITY_SCRIPT,
  PAGE_CONSOLE_SCRIPT,
  type PageActivity,
  type PageNetworkEntry,
} from "@core/cdp/page-log";
import { desktopUserAgent, embeddedTabPartition, inlineFavicon } from "@shared/embedded";
import { session } from "electron";
import { applyProxyToSession } from "../proxy";
import type { BrowserStore, TabRecord } from "./browser-types";
import type { CdpExecutor } from "./cdp";
import { LOGIN_CAPTURE_BINDING, LOGIN_CAPTURE_SCRIPT } from "./login-capture";

export interface SessionScriptsHost {
  readonly store: BrowserStore;
  findTab(tabId: string): TabRecord | undefined;
  requireTab(tabId: string): TabRecord;
  syncSessionHold(tab: TabRecord): void;
}

export function configureSessionImpl(store: BrowserStore, partition: string): void {
  const target = session.fromPartition(partition);
  // No preload is ever registered on these partitions: they run untrusted
  // remote pages, so the only bridge is the main process.
  const userAgent = desktopUserAgent(target.getUserAgent(), process.versions.chrome);
  if (userAgent && !userAgent.includes("Electron/")) target.setUserAgent(userAgent);
  // Chromium keeps proxy rules per session, so every identity partition needs
  // them applied — the default session's rules do not reach these.
  const proxy = store.options.proxy?.();
  if (proxy) void applyProxyToSession(target, proxy);
  target.setPermissionRequestHandler((_contents, permission, callback) => {
    // Remote pages get no camera, microphone, geolocation or notifications by
    // default. Anything a test needs must be added here deliberately.
    const allowed: string[] = [];
    callback(allowed.includes(permission));
  });
  target.setPermissionCheckHandler(() => false);
  // Same reason as the proxy: a download is session state, so a partition
  // that is never handed to the manager would download invisibly.
  store.options.onSessionReady?.(target);
}

/**
 * Installs the login-form listener in a freshly loaded document.
 *
 * `Runtime.addBinding` exposes one function to the page; the value it passes
 * arrives here as a `bindingCalled` event, so the password is in main-process
 * memory and never in the renderer that draws the app chrome.
 */
export async function installLoginCaptureImpl(
  host: SessionScriptsHost,
  tab: TabRecord,
): Promise<void> {
  if (!host.store.options.onLoginCaptured) return;
  const contents = tab.view.webContents;
  if (contents.isDestroyed()) return;
  try {
    await tab.cdp.send("Runtime.addBinding", { name: LOGIN_CAPTURE_BINDING }).catch(() => {});
    await tab.cdp.evaluate(LOGIN_CAPTURE_SCRIPT);
    tab.loginCaptureHold = true;
    host.syncSessionHold(tab);
  } catch {
    // A page that navigated away or a failed load has nothing to instrument.
  }
}

/**
 * Installs the console/network collector in the current document.
 *
 * Best-effort: a page that is still loading, or one whose document changed
 * under us, simply has no collector, and a read reports `installed: false`
 * instead of failing the tool call.
 */
export async function installPageActivityImpl(tab: TabRecord): Promise<void> {
  if (tab.view.webContents.isDestroyed()) return;
  await ensureConsoleScriptImpl(tab);
  await ensureClientIdentityImpl(tab);
  try {
    await tab.cdp.evaluate(PAGE_ACTIVITY_SCRIPT);
  } catch {
    // Nothing to instrument yet; the next read installs on demand.
  }
}

/** Registers the console-argument wrapper ahead of every future document. */
export async function ensureConsoleScriptImpl(tab: TabRecord): Promise<void> {
  if (tab.consoleScriptId || tab.view.webContents.isDestroyed()) return;
  try {
    const response = await tab.cdp.send<{ identifier: string }>(
      "Page.addScriptToEvaluateOnNewDocument",
      { source: PAGE_CONSOLE_SCRIPT },
    );
    if (response?.identifier) tab.consoleScriptId = response.identifier;
  } catch {
    // A session that is not open yet cannot take the registration.
  }
}

/** Re-registers the console wrapper in a freshly opened session. */
export async function replayConsoleScriptImpl(
  host: SessionScriptsHost,
  tabId: string,
  cdp: CdpExecutor,
): Promise<void> {
  const tab = host.findTab(tabId);
  if (!tab || tab.view.webContents.isDestroyed()) return;
  tab.consoleScriptId = undefined;
  try {
    const response = await cdp.send<{ identifier: string }>(
      "Page.addScriptToEvaluateOnNewDocument",
      { source: PAGE_CONSOLE_SCRIPT },
    );
    if (response?.identifier) tab.consoleScriptId = response.identifier;
  } catch {
    // The replay is best effort; ensureConsoleScriptImpl retries on activity.
  }
}

/** 在每个新文档的最前面补上被 Electron 裁掉的 `window.chrome` 成员。 */
export async function ensureClientIdentityImpl(tab: TabRecord): Promise<void> {
  if (tab.clientIdentityScriptId || tab.view.webContents.isDestroyed()) return;
  try {
    const response = await tab.cdp.send<{ identifier: string }>(
      "Page.addScriptToEvaluateOnNewDocument",
      { source: clientIdentityScript() },
    );
    if (response?.identifier) tab.clientIdentityScriptId = response.identifier;
  } catch {
    // A session that is not open yet cannot take the registration.
  }
}

/** Registers the patch for the document that is about to be created. */
export async function refreshClientIdentityImpl(tab: TabRecord): Promise<void> {
  if (tab.view.webContents.isDestroyed()) return;
  tab.clientIdentityScriptId = undefined;
  await ensureClientIdentityImpl(tab);
}

/** 会话重新打开后重放补丁；旧 id 属于已释放的那次会话。 */
export async function replayClientIdentityImpl(
  host: SessionScriptsHost,
  tabId: string,
  cdp: CdpExecutor,
): Promise<void> {
  const tab = host.findTab(tabId);
  // 不检查 tab.view：首个文档的会话是在 openCarrier 返回之前打开的，那时
  // 视图还没挂到 tab 上，检查它会让首屏永远拿不到补丁。
  if (!tab) return;
  tab.clientIdentityScriptId = undefined;
  try {
    const response = await cdp.send<{ identifier: string }>(
      "Page.addScriptToEvaluateOnNewDocument",
      { source: clientIdentityScript() },
    );
    if (response?.identifier) tab.clientIdentityScriptId = response.identifier;
  } catch {
    // Best effort; ensureClientIdentityImpl retries on the next load.
  }
}

/** Returns what the page logged and requested since the previous read. */
export async function readPageActivityImpl(
  host: SessionScriptsHost,
  tabId: string,
  options: { includeHost?: boolean } = {},
): Promise<PageActivity> {
  const tab = host.requireTab(tabId);
  await installPageActivityImpl(tab);
  const page = await tab.cdp.evaluate<PageActivity>(PAGE_ACTIVITY_READ_SCRIPT, {
    awaitPromise: true,
  });
  const fromMainAll = tab.consoleLog ?? [];
  const droppedFromMain = tab.consoleDropped ?? 0;
  const hadMainLines = fromMainAll.length > 0;
  tab.consoleLog = [];
  tab.consoleDropped = 0;
  const fromMain = options.includeHost ? fromMainAll : fromMainAll.filter((line) => !line.host);
  const hostHidden = fromMainAll.length - fromMain.length;
  const logs = [...page.logs, ...fromMain].sort((a, b) => a.at.localeCompare(b.at));
  return {
    ...page,
    logs,
    installed: page.installed || hadMainLines,
    dropped: page.dropped + droppedFromMain,
    hostHidden,
  };
}

/** Reads the page's settled requests without consuming anything. */
export async function readRequestsImpl(
  host: SessionScriptsHost,
  tabId: string,
  options: {
    url?: string;
    method?: string;
    status?: number;
    limit?: number;
  } = {},
): Promise<{
  requests: PageNetworkEntry[];
  inflight: Array<{ method: string; url: string; at: string; ms: number }>;
  installed: boolean;
}> {
  const tab = host.requireTab(tabId);
  await installPageActivityImpl(tab);
  const page = await tab.cdp.evaluate<PageActivity>(PAGE_ACTIVITY_READ_SCRIPT, {
    awaitPromise: true,
  });
  const needle = options.url?.trim().toLowerCase() ?? "";
  const method = options.method?.trim().toUpperCase() ?? "";
  const limit =
    Number.isFinite(options.limit) && (options.limit as number) > 0
      ? Math.trunc(options.limit as number)
      : undefined;
  const matched = page.recent.filter((entry) => {
    if (needle && !entry.url.toLowerCase().includes(needle)) return false;
    if (method && entry.method.toUpperCase() !== method) return false;
    if (options.status !== undefined && entry.status !== options.status) return false;
    return true;
  });
  return {
    requests: limit === undefined ? matched : matched.slice(-limit),
    inflight: page.inflight,
    installed: page.installed,
  };
}

/** The session a page lives in, derived from identity and instance flags. */
export function partitionOfImpl(store: BrowserStore, tab: TabRecord): string {
  const profileId = store.instanceProfiles.get(tab.instanceId);
  return embeddedTabPartition({
    ...(tab.identityId ? { identityId: tab.identityId } : {}),
    clean: store.cleanInstances.has(tab.instanceId),
    instanceId: tab.instanceId,
    ...(profileId ? { profileId } : {}),
    ephemeral: store.ephemeralInstances.has(tab.instanceId),
  });
}

/** Downloads a site icon through the tab's session and inlines it as a data URL. */
export async function loadFaviconImpl(
  store: BrowserStore,
  tab: TabRecord,
  url: string,
): Promise<void> {
  if (!/^https?:\/\//i.test(url)) return;
  const hit = store.faviconCache.get(url);
  if (hit) {
    tab.favicon = hit.data;
    return;
  }
  const contents = tab.view.webContents;
  if (contents.isDestroyed()) return;
  try {
    const response = await session.fromPartition(partitionOfImpl(store, tab)).fetch(url);
    if (!response.ok) return;
    const bytes = new Uint8Array(await response.arrayBuffer());
    const data = inlineFavicon(response.headers.get("content-type"), bytes);
    if (!data) return;
    store.faviconCache.set(url, { data, fetched: Date.now() });
    if (store.faviconCache.size > 120) {
      const oldest = [...store.faviconCache.entries()]
        .sort((a, b) => a[1].fetched - b[1].fetched)
        .slice(0, 30);
      for (const [key] of oldest) store.faviconCache.delete(key);
    }
    tab.favicon = data;
  } catch {
    // Offline, blocked, or gone: keep whatever the tab showed before.
  }
}
