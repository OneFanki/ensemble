// 嵌入式浏览器的停靠式 DevTools 面板生命周期、几何排布与拖拽调整（从 browser.ts 抽离）。
import {
  EMBEDDED_DEVTOOLS_DEFAULT,
  EMBEDDED_DEVTOOLS_GRIP,
  EMBEDDED_DEVTOOLS_HEAD,
  EMBEDDED_DEVTOOLS_MAX,
  EMBEDDED_DEVTOOLS_MIN,
  EMBEDDED_PAGE_FRAME_GUTTER,
  EMBEDDED_SLOT_HEADER,
  type EmbeddedViewport,
  embeddedSlotRects,
  embeddedViewRect,
  insetSlotRects,
  type StageRect,
  stageDrawsSlotHeaders,
  viewportFitRect,
} from "@shared/embedded";
import type { LayoutId, SlotRect } from "@shared/types";
import {
  app,
  type BrowserWindow,
  type Event as ElectronEvent,
  type InputEvent,
  screen,
  type WebContents,
  WebContentsView,
} from "electron";
import { primeDevToolsFrontendLanguage } from "./devtools-language";

export interface DevToolsRecordLike {
  view: WebContentsView;
  width: number;
  generation: number;
}

export interface DevToolsResizeSession {
  timer: NodeJS.Timeout;
  listeners: Array<{
    contents: WebContents;
    handler: (event: ElectronEvent, input: InputEvent) => void;
  }>;
}

export interface DevToolsTabRecord {
  id: string;
  instanceId: string;
  url: string;
  view: {
    webContents: WebContents;
    getBounds(): StageRect;
    setBounds(rect: StageRect): void;
  };
  devtools?: DevToolsRecordLike;
  devtoolsGeneration?: number;
  devtoolsTab?: "front-end" | "device" | "performance";
  viewportScale?: number;
  fitCell?: StageRect;
  perf?: { owner: "panel" | "ai" };
  threads?: { owner: "panel" | "ai" };
}

export interface DevToolsViewRecord {
  layoutId: LayoutId;
  slotRects?: SlotRect[];
  focusedTabId?: string;
}

export interface DevToolsHost<
  T extends DevToolsTabRecord = DevToolsTabRecord,
  V extends DevToolsViewRecord = DevToolsViewRecord,
> {
  readonly host: BrowserWindow | null;
  readonly tabs: readonly T[];
  readonly stage: StageRect | null;
  readonly activeTabId: string | undefined;
  getDevtoolsParked(): boolean;
  setDevtoolsParkedFlag(parked: boolean): void;
  getDevtoolsLanguagePrimed(): boolean;
  setDevtoolsLanguagePrimed(primed: boolean): void;
  getDevtoolsResize(): DevToolsResizeSession | undefined;
  setDevtoolsResize(session: DevToolsResizeSession | undefined): void;
  findTab(tabId: string): T | undefined;
  requireTab(tabId: string): T;
  activeView(): V | undefined;
  activePageOf(instanceId: string): T | undefined;
  pageForSlot(view: V, index: number): T | undefined;
  viewportOf(tab: T): EmbeddedViewport | undefined;
  devtoolsOpen(tab: T): boolean;
  isBlankTab(tab: T): boolean;
  wakeTab(tabId: string): Promise<void>;
  stopPerfSampling(tab: T): void;
  stopThreadSampling(tab: T): void;
  applyLayout(): void;
  emitState(): void;
}

export async function openDevToolsImpl<T extends DevToolsTabRecord, V extends DevToolsViewRecord>(
  host: DevToolsHost<T, V>,
  tabId: string,
): Promise<void> {
  const tab = host.requireTab(tabId);
  const contents = tab.view.webContents;
  if (contents.isDestroyed()) return;
  void host.wakeTab(tabId);
  if (tab.devtools) {
    placeDevToolsImpl(host, tab);
    host.emitState();
    return;
  }
  await primeDevToolsLanguageImpl(host, contents);
  if (!host.tabs.includes(tab) || contents.isDestroyed()) return;
  const view = new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  view.setBackgroundColor("#101317");
  view.webContents.on("did-finish-load", () => {
    void view.webContents
      .insertCSS("html, body { cursor: default; }", { cssOrigin: "user" })
      .catch(() => undefined);
  });
  const generation = (tab.devtoolsGeneration ?? 0) + 1;
  tab.devtoolsGeneration = generation;
  tab.devtools = { view, width: EMBEDDED_DEVTOOLS_DEFAULT, generation };
  host.host?.contentView.addChildView(view);
  placeDevToolsImpl(host, tab, true);
  contents.setDevToolsWebContents(view.webContents);
  contents.openDevTools({ mode: "detach" });
  watchDevToolsKeysImpl(host, tab);
  host.emitState();
}

async function primeDevToolsLanguageImpl<T extends DevToolsTabRecord, V extends DevToolsViewRecord>(
  host: DevToolsHost<T, V>,
  contents: WebContents,
): Promise<void> {
  if (host.getDevtoolsLanguagePrimed()) return;
  const win = host.host;
  if (!win || win.isDestroyed()) return;
  const language = app.getLocale().toLowerCase().startsWith("zh") ? "zh" : "en";
  if (await primeDevToolsFrontendLanguage({ host: win, contents, language })) {
    host.setDevtoolsLanguagePrimed(true);
  }
}

function watchDevToolsKeysImpl<T extends DevToolsTabRecord, V extends DevToolsViewRecord>(
  host: DevToolsHost<T, V>,
  tab: T,
): void {
  const contents = tab.devtools?.view.webContents;
  if (!contents) return;
  contents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || input.isAutoRepeat) return;
    const key = input.key.toLowerCase();
    const modifier = process.platform === "darwin" ? input.meta : input.control;
    if (key === "f12" || (modifier && input.shift && key === "i")) {
      event.preventDefault();
      if (host.findTab(tab.id)) closeDevToolsImpl(host, tab.id);
    }
  });
}

export function closeDevToolsImpl<T extends DevToolsTabRecord, V extends DevToolsViewRecord>(
  host: DevToolsHost<T, V>,
  tabId: string,
): void {
  const tab = host.requireTab(tabId);
  dropDevToolsImpl(host, tab);
  host.applyLayout();
  host.emitState();
}

export function dropDevToolsImpl<T extends DevToolsTabRecord, V extends DevToolsViewRecord>(
  host: DevToolsHost<T, V>,
  tab: T,
): void {
  const devtools = tab.devtools;
  if (!devtools) return;
  delete tab.devtools;
  if (tab.perf?.owner === "panel") host.stopPerfSampling(tab);
  if (tab.threads?.owner === "panel") host.stopThreadSampling(tab);
  try {
    const contents = tab.view?.webContents;
    if (contents && !contents.isDestroyed()) contents.closeDevTools();
  } catch {
    // The page is gone; the panel below still needs tearing down.
  }
  try {
    host.host?.contentView.removeChildView(devtools.view);
  } catch {
    // The window may be closing; the front-end is closed next either way.
  }
  if (!devtools.view.webContents.isDestroyed()) devtools.view.webContents.close();
}

export function splitWidthImpl(rect: StageRect, width: number): number {
  const split = Math.round(rect.width * (1 - width));
  return Math.max(1, split - Math.round(EMBEDDED_DEVTOOLS_GRIP / 2));
}

export function fitPageBesidePanelImpl<T extends DevToolsTabRecord, V extends DevToolsViewRecord>(
  host: DevToolsHost<T, V>,
  tab: T,
  cell: StageRect,
  left: number,
): void {
  const area = { ...cell, width: left };
  const viewport = host.viewportOf(tab);
  if (!viewport) {
    delete tab.viewportScale;
    delete tab.fitCell;
    tab.view.setBounds(area);
    return;
  }
  const framed = {
    x: area.x + EMBEDDED_PAGE_FRAME_GUTTER,
    y: area.y + EMBEDDED_PAGE_FRAME_GUTTER,
    width: Math.max(1, area.width - EMBEDDED_PAGE_FRAME_GUTTER * 2),
    height: Math.max(1, area.height - EMBEDDED_PAGE_FRAME_GUTTER * 2),
  };
  const { rect, scale } = viewportFitRect(framed, viewport);
  tab.viewportScale = scale;
  tab.fitCell = framed;
  tab.view.webContents.setZoomFactor(scale);
  tab.view.setBounds(rect);
}

export function cellOfImpl<T extends DevToolsTabRecord, V extends DevToolsViewRecord>(
  host: DevToolsHost<T, V>,
  tab: T,
): StageRect | undefined {
  const stage = host.stage;
  if (!stage) return undefined;
  if (host.isBlankTab(tab)) return undefined;
  const view = host.activeView();
  if (!view) {
    if (host.activeTabId !== tab.id) return undefined;
    const active = host.activePageOf(tab.instanceId);
    if (!active || active.id !== tab.id) return undefined;
    return stage;
  }
  const slots = insetSlotRects(embeddedSlotRects(view.layoutId, stage, view.slotRects), stage);
  const header = stageDrawsSlotHeaders(slots.length) ? EMBEDDED_SLOT_HEADER : 0;
  for (let index = 0; index < slots.length; index += 1) {
    const slot = slots[index];
    if (!slot) continue;
    if (host.pageForSlot(view, index)?.id !== tab.id) continue;
    return embeddedViewRect(slot, header);
  }
  return undefined;
}

export function parkDevToolsImpl<T extends DevToolsTabRecord, V extends DevToolsViewRecord>(
  host: DevToolsHost<T, V>,
  tab: T,
  holdPage = false,
): void {
  const devtools = tab.devtools;
  if (!devtools) return;
  devtools.view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  if (!holdPage) return;
  const rect = cellOfImpl(host, tab);
  if (!rect) return;
  fitPageBesidePanelImpl(host, tab, rect, splitWidthImpl(rect, devtools.width));
}

export function placeDevToolsImpl<T extends DevToolsTabRecord, V extends DevToolsViewRecord>(
  host: DevToolsHost<T, V>,
  tab: T,
  forOpening = false,
): void {
  const devtools = tab.devtools;
  const win = host.host;
  if (!devtools || !win || win.isDestroyed()) return;
  if (host.getDevtoolsParked()) {
    parkDevToolsImpl(host, tab, true);
    return;
  }
  let rect = cellOfImpl(host, tab);
  if (!rect && forOpening) {
    const reported = tab.view.getBounds();
    if (reported.width > 0 && reported.height > 0) {
      const origin = host.stage ?? { x: 0, y: 0 };
      rect = { ...reported, x: reported.x + origin.x, y: reported.y + origin.y };
    }
  }
  if (!rect) {
    parkDevToolsImpl(host, tab);
    return;
  }
  const left = splitWidthImpl(rect, devtools.width);
  fitPageBesidePanelImpl(host, tab, rect, left);
  if (tab.devtoolsTab) {
    devtools.view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    return;
  }
  const panelTop = rect.y + EMBEDDED_DEVTOOLS_HEAD;
  devtools.view.setBounds({
    x: rect.x + left + EMBEDDED_DEVTOOLS_GRIP,
    y: panelTop,
    width: Math.max(1, rect.width - left - EMBEDDED_DEVTOOLS_GRIP),
    height: Math.max(1, rect.height - EMBEDDED_DEVTOOLS_HEAD),
  });
  devtools.view.webContents.invalidate();
}

export function setDevtoolsParkedImpl<T extends DevToolsTabRecord, V extends DevToolsViewRecord>(
  host: DevToolsHost<T, V>,
  parked: boolean,
): void {
  if (host.getDevtoolsParked() === parked) return;
  host.setDevtoolsParkedFlag(parked);
  for (const tab of host.tabs) {
    if (!tab.devtools) continue;
    if (parked) parkDevToolsImpl(host, tab, true);
    else placeDevToolsImpl(host, tab);
  }
}

export function beginDevToolsResizeImpl<T extends DevToolsTabRecord, V extends DevToolsViewRecord>(
  host: DevToolsHost<T, V>,
  tabId: string,
): void {
  const tab = host.requireTab(tabId);
  const win = host.host;
  if (!tab.devtools || !win || win.isDestroyed()) return;
  endDevToolsResizeImpl(host);
  const rect = cellOfImpl(host, tab);
  if (!rect) return;
  let lastPublish = 0;
  const move = (): void => {
    const live = host.findTab(tabId);
    if (!live?.devtools) {
      endDevToolsResizeImpl(host);
      return;
    }
    const cursor = screen.getCursorScreenPoint();
    const content = win.getContentBounds();
    const localX = cursor.x - content.x;
    const fraction = (rect.width - (localX - rect.x)) / rect.width;
    const next = Math.min(EMBEDDED_DEVTOOLS_MAX, Math.max(EMBEDDED_DEVTOOLS_MIN, fraction));
    if (Math.abs(next - live.devtools.width) < 0.001) return;
    live.devtools.width = next;
    placeDevToolsImpl(host, live);
    const now = Date.now();
    if (now - lastPublish >= 80) {
      lastPublish = now;
      host.emitState();
    }
  };
  const timer = setInterval(move, 16);
  const listeners: DevToolsResizeSession["listeners"] = [];
  for (const contents of [tab.view.webContents, tab.devtools.view.webContents]) {
    const handler = (_event: ElectronEvent, input: InputEvent): void => {
      if (input.type === "mouseUp") endDevToolsResizeImpl(host);
    };
    contents.on("input-event", handler);
    listeners.push({ contents, handler });
  }
  host.setDevtoolsResize({ timer, listeners });
  move();
}

export function endDevToolsResizeImpl<T extends DevToolsTabRecord, V extends DevToolsViewRecord>(
  host: DevToolsHost<T, V>,
): void {
  const session = host.getDevtoolsResize();
  if (!session) return;
  host.setDevtoolsResize(undefined);
  clearInterval(session.timer);
  for (const { contents, handler } of session.listeners) {
    if (!contents.isDestroyed()) contents.removeListener("input-event", handler);
  }
  host.emitState();
}

export function toggleDevToolsForFocusedPageImpl<
  T extends DevToolsTabRecord,
  V extends DevToolsViewRecord,
>(host: DevToolsHost<T, V>): void {
  const view = host.activeView();
  const tabId = view?.focusedTabId ?? host.activeTabId;
  const tab = tabId ? host.findTab(tabId) : undefined;
  if (!tab) return;
  if (host.devtoolsOpen(tab)) closeDevToolsImpl(host, tab.id);
  else void openDevToolsImpl(host, tab.id);
}
