// 嵌入式浏览器标签页的 WebContents 事件绑定、快捷键拦截与状态同步（从 browser.ts 抽离）。
import {
  looksLikeHostNoise,
  PAGE_LOG_LIMIT,
  PAGE_LOG_TEXT_LIMIT,
  type PageLogLevel,
} from "@core/cdp/page-log";
import { type EmbeddedDevice, type EmbeddedTab, normalizeEmbeddedUrl } from "@shared/embedded";
import type { RoleColor } from "@shared/types";
import { BrowserWindow, type Event as ElectronEvent, Menu, shell } from "electron";
import type { BrowserStore, TabRecord } from "./browser-types";
import { LOGIN_CAPTURE_BINDING } from "./login-capture";
import {
  ensureClientIdentityImpl,
  installPageActivityImpl,
  loadFaviconImpl,
} from "./session-scripts";

export interface TabWiringHost {
  readonly store: BrowserStore;
  emitState(): void;
  safeNav(tab: TabRecord, direction: "canGoBack" | "canGoForward"): boolean;
  selectPage(tab: TabRecord): void;
  installLoginCapture(tab: TabRecord): Promise<void>;
  applyDevice(
    tab: TabRecord,
    device: EmbeddedDevice | undefined,
    options?: { reapply?: boolean },
  ): Promise<void>;
  trackDialogs(tab: TabRecord): void;
  recordUnloadBlock(tab: TabRecord, event: ElectronEvent): void;
  createTab(input: {
    url?: string;
    instanceId?: string;
    openerId?: string;
    label?: string;
    color?: RoleColor;
  }): Promise<EmbeddedTab>;
  closeTab(tabId: string): unknown;
  reload(tabId: string): void;
  hardReload(tabId: string): void;
  devtoolsOpen(tab: TabRecord): boolean;
  openDevTools(tabId: string): Promise<void>;
  closeDevTools(tabId: string): void;
  zoomBy(tabId: string, direction: "in" | "out" | "reset"): number;
}

/** Scheme + host of a URL, or "" for anything that does not parse. */
function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

export function syncTabImpl(tab: TabRecord): void {
  const contents = tab.view.webContents;
  if (contents.isDestroyed()) return;
  tab.url = contents.getURL() || tab.url;
  const title = contents.getTitle();
  if (title) tab.title = title;
}

export function wireTabImpl(host: TabWiringHost, tab: TabRecord): void {
  const { store } = host;
  const contents = tab.view.webContents;
  const update = () => {
    syncTabImpl(tab);
    host.emitState();
  };

  contents.on("page-favicon-updated", (_event, urls) => {
    const first = urls[0];
    if (!first) return;
    void loadFaviconImpl(store, tab, first).then(() => host.emitState());
  });
  contents.on("console-message", (details) => {
    const level: PageLogLevel =
      details.level === "error"
        ? "error"
        : details.level === "warning"
          ? "warn"
          : details.level === "info"
            ? "info"
            : "debug";
    if (!tab.consoleLog) tab.consoleLog = [];
    const log = tab.consoleLog;
    if (log.length >= PAGE_LOG_LIMIT) {
      log.shift();
      tab.consoleDropped = (tab.consoleDropped ?? 0) + 1;
    }
    const text = String(details.message ?? "").slice(0, PAGE_LOG_TEXT_LIMIT);
    if (!text) return;
    const source = details.sourceId ? String(details.sourceId) : undefined;
    log.push({
      at: new Date().toISOString(),
      level,
      text,
      ...(source ? { source } : {}),
      ...(looksLikeHostNoise({ text, source }) ? { host: true } : {}),
    });
  });
  contents.on("page-title-updated", (_event, title) => {
    tab.title = title;
    // 拆出的页面把标题同步进系统标题栏；strip 上的同一份标题照常更新。
    store.options.popouts?.setTitle(tab.id, title);
    update();
  });
  contents.on("audio-state-changed", () => {
    if (contents.isCurrentlyAudible()) tab.everAudible = true;
    update();
  });
  contents.on("did-start-loading", () => {
    tab.loading = true;
    if (tab.clientIdentityApplied) {
      tab.clientIdentityScriptId = undefined;
      void ensureClientIdentityImpl(tab);
    }
    update();
  });
  contents.on("did-stop-loading", () => {
    tab.loading = false;
    syncTabImpl(tab);
    update();
  });
  contents.on("did-navigate", (_event, url) => {
    if (originOf(url) !== originOf(tab.url)) delete tab.favicon;
    if (tab.elementHandles?.size) {
      const stale = tab.staleHandleIds ?? new Set<string>();
      for (const id of tab.elementHandles.keys()) stale.add(id);
      tab.staleHandleIds = stale;
    }
    tab.elementHandles = new Map();
    tab.url = url;
    // 真的导航走了：beforeunload 的放行标记已完成使命，兜底清掉。
    delete tab.unloadAnswer;
    update();
  });
  contents.on("will-prevent-unload", (event) => {
    host.recordUnloadBlock(tab, event);
  });
  contents.on("did-navigate-in-page", (_event, url) => {
    tab.url = url;
    update();
  });
  contents.on("devtools-opened", update);
  contents.on("devtools-closed", update);
  contents.debugger.on("message", (_event, method, params) => {
    if (method !== "Runtime.bindingCalled") return;
    const payload = params as { name?: string; payload?: string } | undefined;
    if (payload?.name !== LOGIN_CAPTURE_BINDING || typeof payload.payload !== "string") return;
    let parsed: { username?: unknown; password?: unknown; origin?: unknown; path?: unknown };
    try {
      parsed = JSON.parse(payload.payload) as typeof parsed;
    } catch {
      return;
    }
    if (
      typeof parsed.username !== "string" ||
      typeof parsed.password !== "string" ||
      typeof parsed.origin !== "string"
    ) {
      return;
    }
    if (!parsed.username.trim() || !parsed.password) return;
    const extra = Array.isArray((parsed as { extraFields?: unknown }).extraFields)
      ? (parsed as { extraFields: unknown[] }).extraFields
          .filter(
            (item): item is { label: string; value: string } =>
              Boolean(item) &&
              typeof item === "object" &&
              typeof (item as { label?: unknown }).label === "string" &&
              typeof (item as { value?: unknown }).value === "string",
          )
          .map((item) => ({ label: item.label.slice(0, 40), value: item.value.slice(0, 200) }))
      : [];
    store.options.onLoginCaptured?.({
      tabId: tab.id,
      username: parsed.username.trim().slice(0, 200),
      password: parsed.password.slice(0, 500),
      origin: parsed.origin,
      path: typeof parsed.path === "string" ? parsed.path : "/",
      ...(extra.length ? { extraFields: extra } : {}),
    });
  });
  contents.on("did-finish-load", () => {
    void host.installLoginCapture(tab);
    contents.setAudioMuted(Boolean(tab.muted));
    void installPageActivityImpl(tab);
    // 这个文档已经消费掉了补丁；下一次加载必须重新注册。
    tab.clientIdentityApplied = true;
    if (tab.device) void host.applyDevice(tab, tab.device, { reapply: true });
  });
  host.trackDialogs(tab);
  contents.on("focus", () => {
    // 拆出的页面在自己的窗口里获得焦点；它不上主舞台，焦点也不代表用户想把
    // 主舞台的选择切过去——点了弹窗里的页面后主舞台保持原样。
    if (store.options.popouts?.has(tab.id)) return;
    if (store.activeTabId === tab.id) return;
    host.selectPage(tab);
  });
  contents.on("render-process-gone", () => {
    tab.crashed = true;
    update();
  });
  contents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return;
    tab.title = `${description || "加载失败"}`;
    tab.url = url;
    update();
  });
  contents.on("context-menu", (_event, params) => {
    const menu = Menu.buildFromTemplate([
      {
        label: "后退",
        enabled: host.safeNav(tab, "canGoBack"),
        click: () => contents.navigationHistory.goBack(),
      },
      {
        label: "前进",
        enabled: host.safeNav(tab, "canGoForward"),
        click: () => contents.navigationHistory.goForward(),
      },
      { type: "separator" },
      { label: "重新加载", click: () => contents.reload() },
      {
        label: "复制链接",
        enabled: Boolean(params.linkURL),
        click: () => {
          void import("electron").then(({ clipboard }) =>
            clipboard.writeText(params.linkURL || tab.url),
          );
        },
      },
      {
        label: "在系统浏览器中打开",
        click: () => {
          const target = normalizeEmbeddedUrl(tab.url);
          if (target) void shell.openExternal(target);
        },
      },
    ]);
    // 拆出的页面在自己的窗口上弹菜单，而不是把菜单弹回主窗口。
    const poppedWindow = store.options.popouts?.hostWebContents(tab.id);
    menu.popup({
      window:
        (poppedWindow ? BrowserWindow.fromWebContents(poppedWindow) : undefined) ??
        store.host ??
        undefined,
    });
  });
  contents.setWindowOpenHandler(({ url }) => {
    const target = normalizeEmbeddedUrl(url);
    if (target && /^https?:/i.test(target)) {
      void host.createTab({
        url: target,
        instanceId: tab.instanceId,
        openerId: tab.id,
        label: tab.label,
        ...(tab.color ? { color: tab.color } : {}),
      });
    } else if (/^https?:/i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });
  contents.on("will-navigate", (event, url) => {
    if (normalizeEmbeddedUrl(url)) return;
    event.preventDefault();
    if (/^https?:/i.test(url) || /^mailto:/i.test(url)) void shell.openExternal(url);
  });
  contents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const key = input.key.toLowerCase();
    const modifier = process.platform === "darwin" ? input.meta : input.control;
    if (modifier && key === "f") {
      event.preventDefault();
      store.options.onFocusTab?.(tab.id);
    }
    if (modifier && key === "w") {
      event.preventDefault();
      host.closeTab(tab.id);
    }
    if (key === "f5" || (modifier && key === "r")) {
      event.preventDefault();
      if (modifier && input.shift) host.hardReload(tab.id);
      else host.reload(tab.id);
    }
    if (!input.isAutoRepeat && (key === "f12" || (modifier && input.shift && key === "i"))) {
      event.preventDefault();
      if (host.devtoolsOpen(tab)) host.closeDevTools(tab.id);
      else void host.openDevTools(tab.id);
    }
    if (modifier && (key === "=" || key === "+")) {
      event.preventDefault();
      host.zoomBy(tab.id, "in");
    }
    if (modifier && (key === "-" || key === "_")) {
      event.preventDefault();
      host.zoomBy(tab.id, "out");
    }
    if (modifier && key === "0") {
      event.preventDefault();
      host.zoomBy(tab.id, "reset");
    }
  });
  contents.on("zoom-changed", (_event, direction) => {
    host.zoomBy(tab.id, direction === "in" ? "in" : "out");
  });
}
