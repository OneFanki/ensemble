// 嵌入式浏览器的缩放、固定视口、设备模拟、环境覆写与触摸光标轮询（从 browser.ts 抽离）。
import {
  clampZoom,
  type EmbeddedDevice,
  type EmbeddedEmulation,
  type EmbeddedGeolocation,
  type EmbeddedViewport,
  neighborZoomStep,
  pointerInsidePage,
  type StageRect,
  ZOOM_STEPS,
} from "@shared/embedded";
import { type BrowserWindow, screen, type WebContents } from "electron";

export interface EmulationTabRecord {
  id: string;
  view: {
    webContents: WebContents;
    getBounds(): StageRect;
  };
  cdp: {
    send<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
  };
  zoomOverride?: number;
  viewportOverride?: EmbeddedViewport | null;
  viewportScale?: number;
  device?: EmbeddedDevice;
  emulation?: EmbeddedEmulation;
  mouseTouchEnabled?: boolean;
}

export interface PageEmulationHost<T extends EmulationTabRecord = EmulationTabRecord> {
  readonly host: BrowserWindow | null;
  readonly tabs: readonly T[];
  readonly stage: StageRect | null;
  readonly stagedTabs: ReadonlySet<string>;
  readonly defaultZoom: number;
  getTouchCursorTimer(): ReturnType<typeof setInterval> | undefined;
  setTouchCursorTimer(timer: ReturnType<typeof setInterval> | undefined): void;
  requireTab(tabId: string): T;
  viewportOf(tab: T): EmbeddedViewport | undefined;
  applyZoom(tab: T, percent: number): void;
  applyLayout(): void;
  emitState(): void;
  syncSessionHold(tab: T): void;
}

export function announceZoomImpl<T extends EmulationTabRecord>(
  host: PageEmulationHost<T>,
  tab: T,
  percent: number,
): void {
  const win = host.host;
  if (!win || win.isDestroyed()) return;
  win.webContents.send("embedded:zoom-notice", {
    tabId: tab.id,
    zoom: Math.round(percent),
  });
}

export function zoomByImpl<T extends EmulationTabRecord>(
  host: PageEmulationHost<T>,
  tabId: string,
  direction: "in" | "out" | "reset",
): number {
  const tab = host.requireTab(tabId);
  const viewport = host.viewportOf(tab);
  if (viewport && direction !== "reset") {
    const percent = Math.round((tab.viewportScale ?? 1) * 100);
    announceZoomImpl(host, tab, percent);
    return percent;
  }
  if (viewport) setViewportImpl(host, tabId, undefined);
  const current = tab.zoomOverride ?? host.defaultZoom;
  const next =
    direction === "reset"
      ? host.defaultZoom
      : clampZoom(ZOOM_STEPS[neighborZoomStep(current, direction)] ?? current);
  host.applyZoom(tab, next);
  if (direction === "reset" || next === host.defaultZoom) delete tab.zoomOverride;
  else tab.zoomOverride = next;
  announceZoomImpl(host, tab, next);
  host.emitState();
  return next;
}

export function setViewportImpl<T extends EmulationTabRecord>(
  host: PageEmulationHost<T>,
  tabId: string,
  size: EmbeddedViewport | null | undefined,
): EmbeddedViewport | null | undefined {
  const tab = host.requireTab(tabId);
  if (tab.device) {
    void applyDeviceImpl(host, tab, undefined);
  }
  if (size === undefined) delete tab.viewportOverride;
  else tab.viewportOverride = size;
  if (!host.viewportOf(tab)) {
    delete tab.viewportScale;
    host.applyZoom(tab, tab.zoomOverride ?? host.defaultZoom);
  }
  host.applyLayout();
  host.emitState();
  return size;
}

export async function setDeviceImpl<T extends EmulationTabRecord>(
  host: PageEmulationHost<T>,
  tabId: string,
  device: EmbeddedDevice | null,
): Promise<EmbeddedDevice | null> {
  const tab = host.requireTab(tabId);
  const keepSize = device ? undefined : tab.device;
  await applyDeviceImpl(host, tab, device ?? undefined);
  if (keepSize) tab.viewportOverride = { width: keepSize.width, height: keepSize.height };
  host.applyLayout();
  host.emitState();
  return device;
}

export async function applyDeviceImpl<T extends EmulationTabRecord>(
  host: PageEmulationHost<T>,
  tab: T,
  device: EmbeddedDevice | undefined,
  options: { reapply?: boolean } = {},
): Promise<void> {
  const contents = tab.view.webContents;
  if (contents.isDestroyed()) return;
  const before = tab.device;
  if (device) tab.device = device;
  else delete tab.device;
  const changed =
    options.reapply === true ||
    !before !== !device ||
    (device && before && JSON.stringify(before) !== JSON.stringify(device));
  if (!changed) return;
  if (options.reapply) {
    delete tab.mouseTouchEnabled;
  } else {
    setMouseTouchImpl(tab, false);
  }
  try {
    if (device) {
      await tab.cdp.send("Emulation.setDeviceMetricsOverride", {
        width: device.width,
        height: device.height,
        deviceScaleFactor: device.dpr,
        mobile: device.touch || device.dpr > 1 || Boolean(device.userAgent),
      });
      await tab.cdp.send("Emulation.setTouchEmulationEnabled", {
        enabled: device.touch,
        maxTouchPoints: device.touch ? 5 : 1,
      });
      if (!device.touch) setMouseTouchImpl(tab, false);
      if (device.userAgent) {
        await tab.cdp.send("Emulation.setUserAgentOverride", {
          userAgent: device.userAgent,
        });
      } else {
        await tab.cdp.send("Emulation.setUserAgentOverride", { userAgent: "" }).catch(() => {});
      }
    } else {
      await tab.cdp.send("Emulation.clearDeviceMetricsOverride").catch(() => undefined);
      await tab.cdp
        .send("Emulation.setTouchEmulationEnabled", { enabled: false })
        .catch(() => undefined);
      await tab.cdp
        .send("Emulation.setEmitTouchEventsForMouse", { enabled: false })
        .catch(() => undefined);
      await tab.cdp
        .send("Emulation.setUserAgentOverride", { userAgent: "" })
        .catch(() => undefined);
    }
  } catch {
    // A page that navigated mid-call keeps the device on the record so the next load reapplies it.
  }
  host.syncSessionHold(tab);
  syncTouchCursorPollerImpl(host);
}

export async function setEmulationImpl<T extends EmulationTabRecord>(
  host: PageEmulationHost<T>,
  tabId: string,
  patch: {
    timezone?: string | null;
    mediaType?: string | null;
    offline?: boolean | null;
    geolocation?: EmbeddedGeolocation | null;
  },
): Promise<EmbeddedEmulation> {
  const tab = host.requireTab(tabId);
  const next: EmbeddedEmulation = { ...(tab.emulation ?? {}) };
  const contents = tab.view.webContents;
  if (contents.isDestroyed()) throw new Error("页面已关闭");

  if ("timezone" in patch) {
    const value = typeof patch.timezone === "string" ? patch.timezone.trim() : "";
    if (value) {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: value });
      } catch {
        throw new Error(`不是有效的 IANA 时区名：${value}`);
      }
      await tab.cdp.send("Emulation.setTimezoneOverride", { timezoneId: value });
      next.timezone = value;
    } else {
      await tab.cdp.send("Emulation.setTimezoneOverride", { timezoneId: "" });
      delete next.timezone;
    }
  }

  if ("mediaType" in patch) {
    const value = typeof patch.mediaType === "string" ? patch.mediaType.trim() : "";
    await tab.cdp.send("Emulation.setEmulatedMedia", { media: value });
    if (value) next.mediaType = value;
    else delete next.mediaType;
  }

  if ("offline" in patch) {
    const offline = patch.offline === true;
    await tab.cdp.send("Network.enable").catch(() => undefined);
    await tab.cdp.send(
      "Network.emulateNetworkConditions",
      offline
        ? { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 }
        : { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
    );
    if (offline) next.offline = true;
    else delete next.offline;
  }

  if ("geolocation" in patch) {
    const value = patch.geolocation;
    if (value && Number.isFinite(value.latitude) && Number.isFinite(value.longitude)) {
      const params = {
        latitude: value.latitude,
        longitude: value.longitude,
        accuracy:
          Number.isFinite(value.accuracy) && (value.accuracy as number) > 0
            ? (value.accuracy as number)
            : 1,
      };
      await tab.cdp.send("Emulation.setGeolocationOverride", params);
      next.geolocation = params;
    } else {
      await tab.cdp.send("Emulation.clearGeolocationOverride");
      delete next.geolocation;
    }
  }

  if (Object.keys(next).length === 0) delete tab.emulation;
  else tab.emulation = next;
  host.syncSessionHold(tab);
  return { ...next };
}

export function setMouseTouchImpl(tab: EmulationTabRecord, enabled: boolean): void {
  if (tab.view?.webContents.isDestroyed()) {
    delete tab.mouseTouchEnabled;
    return;
  }
  if (enabled && !tab.device?.touch) return;
  if (tab.mouseTouchEnabled === enabled) return;
  if (!enabled && tab.mouseTouchEnabled === undefined) return;
  tab.mouseTouchEnabled = enabled;
  void tab.cdp
    .send("Emulation.setEmitTouchEventsForMouse", { enabled, configuration: "mobile" })
    .catch(() => {
      if (tab.mouseTouchEnabled === enabled) {
        tab.mouseTouchEnabled = enabled ? undefined : true;
      }
    });
}

export function syncTouchCursorPollerImpl<T extends EmulationTabRecord>(
  host: PageEmulationHost<T>,
): void {
  const win = host.host;
  const active =
    Boolean(win && !win.isDestroyed() && win.isFocused() && !win.isMinimized()) &&
    Boolean(host.stage) &&
    host.tabs.some((tab) => tab.device?.touch && tab.view && !tab.view.webContents.isDestroyed());
  if (!active) {
    stopTouchCursorPollerImpl(host);
    return;
  }
  if (host.getTouchCursorTimer()) return;
  host.setTouchCursorTimer(setInterval(() => tickTouchCursorImpl(host), 16));
  tickTouchCursorImpl(host);
}

export function stopTouchCursorPollerImpl<T extends EmulationTabRecord>(
  host: PageEmulationHost<T>,
): void {
  const timer = host.getTouchCursorTimer();
  if (timer) {
    clearInterval(timer);
    host.setTouchCursorTimer(undefined);
  }
  for (const tab of host.tabs) {
    if (tab.mouseTouchEnabled) setMouseTouchImpl(tab, false);
  }
}

export function tickTouchCursorImpl<T extends EmulationTabRecord>(
  host: PageEmulationHost<T>,
): void {
  const win = host.host;
  const stage = host.stage;
  if (
    !win ||
    win.isDestroyed() ||
    !win.isFocused() ||
    win.isMinimized() ||
    !stage ||
    !host.tabs.some((tab) => tab.device?.touch && tab.view && !tab.view.webContents.isDestroyed())
  ) {
    stopTouchCursorPollerImpl(host);
    return;
  }
  const point = screen.getCursorScreenPoint();
  const content = win.getContentBounds();
  for (const tab of host.tabs) {
    const inside = Boolean(
      tab.device?.touch &&
        host.stagedTabs.has(tab.id) &&
        pointerInsidePage(point, content, stage, tab.view.getBounds()),
    );
    if (tab.device?.touch) setMouseTouchImpl(tab, inside);
  }
}
