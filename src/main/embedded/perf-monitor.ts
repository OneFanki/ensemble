// 嵌入式浏览器的性能计数器与线程级 Tracing 采样器（从 browser.ts 抽离）。
import {
  deriveSample,
  type PerfSample,
  perfWindowSummary,
  pushSample,
  type RawMetrics,
} from "@core/cdp/performance";
import {
  aggregateThreads,
  mergeThreadWindows,
  type ThreadOccupancy,
  type TraceEvent,
  threadLabel,
} from "@core/cdp/tracing";
import {
  type PerfMetric,
  type PerfMetricSummary,
  THREAD_HISTORY_MAX,
  THREAD_TRACE_INTERVAL_MS,
  THREAD_TRACE_WINDOW_MS,
  type ThreadRow,
  type ThreadSnapshot,
} from "@shared/embedded";
import type { WebContents, WebContentsView } from "electron";

export interface PerfSamplingState {
  history: PerfSample[];
  previous: RawMetrics | undefined;
  startedAt: number;
  firstAt: number;
  timer?: ReturnType<typeof setTimeout>;
  owner: "panel" | "ai";
  aiIdleTimer?: ReturnType<typeof setTimeout>;
}

export interface ThreadSamplingState {
  rows: ThreadRow[];
  previous: ThreadOccupancy[];
  startedAt: number;
  timer?: ReturnType<typeof setTimeout>;
  windows: number;
  recording: boolean;
  stopped: boolean;
  owner: "panel" | "ai";
  aiIdleTimer?: ReturnType<typeof setTimeout>;
}

export interface PerfTabRecord {
  id: string;
  url: string;
  title: string;
  view: { webContents: WebContents };
  cdp: {
    send<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
    sendQuiet<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
    onEvent(listener: (method: string, params: unknown) => void): () => void;
  };
  devtools?: { view: WebContentsView };
  devtoolsTab?: "front-end" | "device" | "performance";
  perf?: PerfSamplingState;
  perfGeneration?: number;
  threads?: ThreadSamplingState;
  threadGeneration?: number;
}

export interface PerfMonitorHost<T extends PerfTabRecord = PerfTabRecord> {
  readonly tabs: readonly T[];
  readonly perfConfig: { intervalMs: number; windowMs: number };
  readonly perfAiIdleMs: number;
  findTab(tabId: string): T | undefined;
  requireTab(tabId: string): T;
  emitState(): void;
  syncSessionHold(tab: T): void;
  placeDevTools(tab: T): void;
}

export interface PerfMeasureResult {
  tabId: string;
  url: string;
  title: string;
  from: string;
  to: string;
  durationMs: number;
  windowMs: number;
  intervalMs: number;
  samples: number;
  metrics: Record<PerfMetric, PerfMetricSummary>;
  recent: {
    from: string;
    to: string;
    samples: number;
    metrics: Record<PerfMetric, PerfMetricSummary>;
  };
}

export function showDevtoolsTabImpl<T extends PerfTabRecord>(
  host: PerfMonitorHost<T>,
  tabId: string,
  tab: "front-end" | "device" | "performance",
): void {
  const record = host.requireTab(tabId);
  if (!record.devtools) throw new Error("开发者工具面板没有打开");
  record.devtoolsTab = tab === "front-end" ? undefined : tab;
  if (tab === "front-end") host.placeDevTools(record);
  else record.devtools.view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  if (tab === "performance") void startPerfSamplingImpl(host, record);
  else {
    stopPerfSamplingImpl(host, record);
    if (record.threads?.owner === "panel") stopThreadSamplingImpl(host, record);
  }
  host.emitState();
}

export async function startPerfSamplingImpl<T extends PerfTabRecord>(
  host: PerfMonitorHost<T>,
  tab: T,
  owner: "panel" | "ai" = "panel",
): Promise<void> {
  stopPerfSamplingImpl(host, tab);
  const contents = tab.view.webContents;
  if (contents.isDestroyed()) return;
  tab.perf = {
    history: [],
    previous: undefined,
    startedAt: Date.now(),
    firstAt: Date.now(),
    owner,
  };
  try {
    await tab.cdp.sendQuiet("Performance.enable");
  } catch {
    return;
  }
  const generation = (tab.perfGeneration ?? 0) + 1;
  tab.perfGeneration = generation;
  const { intervalMs, windowMs } = host.perfConfig;
  let lastPublish = 0;
  const tick = async (): Promise<void> => {
    if (tab.perfGeneration !== generation || !tab.perf) return;
    const now = Date.now();
    const interval = now - tab.perf.firstAt;
    tab.perf.firstAt = now;
    try {
      const response = await tab.cdp.sendQuiet<{
        metrics?: Array<{ name: string; value: number }>;
      }>("Performance.getMetrics");
      const raw: RawMetrics = {};
      for (const item of response?.metrics ?? []) {
        (raw as Record<string, number>)[item.name] = item.value;
      }
      const sample = deriveSample(tab.perf.previous, raw, interval, tab.perf.startedAt);
      tab.perf.history = pushSample(tab.perf.history, sample, { windowMs, intervalMs });
      tab.perf.previous = raw;
      if (now - lastPublish >= 1_000) {
        lastPublish = now;
        host.emitState();
      }
    } catch {
      // The page navigated or went away mid-sample; the next tick either recovers or stops.
    }
    if (tab.perfGeneration !== generation || !tab.perf) return;
    tab.perf.timer = setTimeout(() => void tick(), intervalMs);
    tab.perf.timer.unref?.();
  };
  tab.perf.timer = setTimeout(() => void tick(), intervalMs);
  tab.perf.timer.unref?.();
  host.syncSessionHold(tab);
}

export function stopPerfSamplingImpl<T extends PerfTabRecord>(
  host: PerfMonitorHost<T>,
  tab: T,
): void {
  if (tab.perf?.timer) clearTimeout(tab.perf.timer);
  if (tab.perf?.aiIdleTimer) clearTimeout(tab.perf.aiIdleTimer);
  delete tab.perf;
  tab.perfGeneration = (tab.perfGeneration ?? 0) + 1;
  host.syncSessionHold(tab);
}

export function startThreadSamplingImpl<T extends PerfTabRecord>(
  host: PerfMonitorHost<T>,
  tab: T,
  owner: "panel" | "ai" = "panel",
  idleMs = host.perfAiIdleMs,
): void {
  if (tab.threads && !tab.threads.stopped) {
    if (owner === "panel") {
      if (tab.threads.aiIdleTimer) {
        clearTimeout(tab.threads.aiIdleTimer);
        delete tab.threads.aiIdleTimer;
      }
      tab.threads.owner = "panel";
    } else if (tab.threads.owner === "ai") {
      armThreadAiIdleTimerImpl(host, tab.id, idleMs);
    }
    return;
  }
  for (const other of host.tabs) {
    if (other.id !== tab.id && other.threads) stopThreadSamplingImpl(host, other);
  }
  stopThreadSamplingImpl(host, tab);
  const generation = (tab.threadGeneration ?? 0) + 1;
  tab.threadGeneration = generation;
  tab.threads = {
    rows: [],
    previous: [],
    startedAt: Date.now(),
    windows: 0,
    recording: false,
    stopped: false,
    owner,
  };
  const record = tab.threads;
  if (owner === "ai") armThreadAiIdleTimerImpl(host, tab.id, idleMs);

  const tick = async (): Promise<void> => {
    if (tab.threadGeneration !== generation || tab.threads !== record || record.stopped) return;
    if (!record.recording) {
      record.recording = true;
      try {
        await captureThreadWindowImpl(tab, record);
      } catch {
        // 页面导航或会话被释放；下一轮继续试。
      } finally {
        record.recording = false;
      }
      if (tab.threadGeneration !== generation || tab.threads !== record || record.stopped) return;
      host.emitState();
    }
    tab.threads.timer = setTimeout(() => void tick(), THREAD_TRACE_INTERVAL_MS);
    tab.threads.timer.unref?.();
  };
  void tick();
  host.syncSessionHold(tab);
}

export function armThreadAiIdleTimerImpl<T extends PerfTabRecord>(
  host: PerfMonitorHost<T>,
  tabId: string,
  idleMs: number,
): void {
  const tab = host.findTab(tabId);
  if (!tab?.threads || tab.threads.owner !== "ai") return;
  if (tab.threads.aiIdleTimer) clearTimeout(tab.threads.aiIdleTimer);
  tab.threads.aiIdleTimer = setTimeout(
    () => {
      const record = host.findTab(tabId);
      if (record?.threads?.owner === "ai") {
        stopThreadSamplingImpl(host, record);
        host.emitState();
      }
    },
    Math.max(0, idleMs),
  );
  tab.threads.aiIdleTimer.unref?.();
}

export function stopThreadSamplingImpl<T extends PerfTabRecord>(
  host: PerfMonitorHost<T>,
  tab: T,
): void {
  if (tab.threads?.timer) clearTimeout(tab.threads.timer);
  if (tab.threads?.aiIdleTimer) clearTimeout(tab.threads.aiIdleTimer);
  if (tab.threads) tab.threads.stopped = true;
  delete tab.threads;
  tab.threadGeneration = (tab.threadGeneration ?? 0) + 1;
  host.syncSessionHold(tab);
}

async function captureThreadWindowImpl(
  tab: PerfTabRecord,
  record: ThreadSamplingState,
): Promise<void> {
  const events: TraceEvent[] = [];
  let complete: (() => void) | undefined;
  const done = new Promise<void>((resolve) => {
    complete = resolve;
  });
  const contents = tab.view?.webContents;
  const rendererPid =
    contents && !contents.isDestroyed() && typeof contents.getOSProcessId === "function"
      ? contents.getOSProcessId()
      : undefined;
  const off = tab.cdp.onEvent((method, params) => {
    if (method === "Tracing.dataCollected") {
      const value = (params as { value?: TraceEvent[] }).value;
      if (Array.isArray(value)) events.push(...value);
    } else if (method === "Tracing.tracingComplete") {
      complete?.();
    }
  });
  try {
    await tab.cdp.send("Tracing.start", {
      categories: "toplevel",
      transferMode: "ReportEvents",
    });
    await new Promise((resolve) => setTimeout(resolve, THREAD_TRACE_WINDOW_MS));
    await tab.cdp.send("Tracing.end");
    await Promise.race([done, new Promise((resolve) => setTimeout(resolve, 3_000))]);
  } finally {
    off();
  }

  const { threads } = aggregateThreads(events, THREAD_TRACE_WINDOW_MS, { rendererPid });
  const merged = mergeThreadWindows(record.previous, threads);
  record.previous = merged;
  record.windows += 1;
  const t = Date.now() - record.startedAt;

  record.rows = merged.slice(0, 24).map((thread) => {
    const previous = record.rows.find((row) => row.name === thread.name);
    const history = [...(previous?.history ?? []), { t, percent: thread.percent }];
    return {
      name: thread.name,
      label: threadLabel(thread.name),
      process: thread.process,
      percent: thread.percent,
      peak: Math.max(previous?.peak ?? 0, thread.percent),
      history: history.slice(-THREAD_HISTORY_MAX),
      idleWindows: thread.idleWindows ?? 0,
      ...(thread.housekeeping ? { housekeeping: true } : {}),
    };
  });
}

export function threadSnapshotImpl<T extends PerfTabRecord>(
  host: PerfMonitorHost<T>,
  tabId: string,
): ThreadSnapshot {
  const tab = host.findTab(tabId);
  if (tab?.threads?.owner === "ai") armThreadAiIdleTimerImpl(host, tabId, host.perfAiIdleMs);
  return {
    rows: tab?.threads?.rows ?? [],
    windowMs: THREAD_TRACE_WINDOW_MS,
    windows: tab?.threads?.windows ?? 0,
  };
}

export function setThreadSamplingImpl<T extends PerfTabRecord>(
  host: PerfMonitorHost<T>,
  tabId: string,
  enabled: boolean,
  options: { owner?: "panel" | "ai"; idleMs?: number } = {},
): void {
  const tab = host.findTab(tabId);
  if (!tab) return;
  const owner = options.owner ?? "panel";
  if (enabled) {
    startThreadSamplingImpl(host, tab, owner, options.idleMs ?? host.perfAiIdleMs);
  } else if (owner === "panel" || tab.threads?.owner !== "panel") {
    stopThreadSamplingImpl(host, tab);
  }
  host.emitState();
}

export function armAiIdleTimerImpl<T extends PerfTabRecord>(
  host: PerfMonitorHost<T>,
  tabId: string,
  idleMs: number,
): void {
  const tab = host.findTab(tabId);
  if (!tab?.perf || tab.perf.owner !== "ai") return;
  if (tab.perf.aiIdleTimer) clearTimeout(tab.perf.aiIdleTimer);
  tab.perf.aiIdleTimer = setTimeout(
    () => {
      const record = host.findTab(tabId);
      if (record?.perf?.owner === "ai") stopPerfSamplingImpl(host, record);
    },
    Math.max(0, idleMs),
  );
  tab.perf.aiIdleTimer.unref?.();
}

export function noteAiActivityImpl<T extends PerfTabRecord>(
  host: PerfMonitorHost<T>,
  tabId: string,
): void {
  const tab = host.findTab(tabId);
  if (!tab || tab.view?.webContents?.isDestroyed()) return;
  if (tab.perf) {
    armAiIdleTimerImpl(host, tabId, host.perfAiIdleMs);
    return;
  }
  void startPerfSamplingImpl(host, tab, "ai").then(() => {
    armAiIdleTimerImpl(host, tabId, host.perfAiIdleMs);
  });
}

export async function readPerfHistoryImpl<T extends PerfTabRecord>(
  host: PerfMonitorHost<T>,
  tabId: string,
  idleMs = host.perfAiIdleMs,
): Promise<PerfSample[]> {
  const tab = host.requireTab(tabId);
  if (!tab.perf) await startPerfSamplingImpl(host, tab, "ai");
  const perf = host.findTab(tabId)?.perf;
  if (!perf) throw new Error("这一页无法读取性能指标");
  armAiIdleTimerImpl(host, tabId, idleMs);
  return perf.history;
}

export async function measurePerformanceImpl<T extends PerfTabRecord>(
  host: PerfMonitorHost<T>,
  tabId: string,
  options: { durationMs: number; idleMs: number },
): Promise<PerfMeasureResult> {
  const tab = host.requireTab(tabId);
  const contents = tab.view?.webContents;
  if (!contents || contents.isDestroyed()) throw new Error("页面已关闭");
  if (!tab.perf) await startPerfSamplingImpl(host, tab, "ai");
  const perf = tab.perf;
  if (!perf) throw new Error("这一页无法读取性能指标");
  if (perf.owner === "ai" && perf.aiIdleTimer) {
    clearTimeout(perf.aiIdleTimer);
    delete perf.aiIdleTimer;
  }
  const startedAt = Date.now();
  const windowStartT = Math.max(0, startedAt - perf.startedAt);
  await new Promise((done) => setTimeout(done, Math.max(0, options.durationMs)));
  const live = host.findTab(tabId)?.perf;
  if (!live) throw new Error("采样在测量期间被停止");
  const windowEndT = Math.max(0, Date.now() - perf.startedAt);
  const observed = live.history.filter(
    (sample) => sample.t >= windowStartT && sample.t <= windowEndT,
  );
  const newest = observed[observed.length - 1];
  const oldestObserved = observed[0];
  const all = live.history;
  const oldestAll = all[0];
  if (live.owner === "ai") {
    if (live.aiIdleTimer) clearTimeout(live.aiIdleTimer);
    live.aiIdleTimer = setTimeout(
      () => {
        const record = host.findTab(tabId);
        if (record?.perf?.owner === "ai") stopPerfSamplingImpl(host, record);
      },
      Math.max(0, options.idleMs),
    );
    live.aiIdleTimer.unref?.();
  }
  return {
    tabId: tab.id,
    url: tab.url,
    title: tab.title,
    from: new Date(live.startedAt + (oldestObserved?.t ?? windowStartT)).toISOString(),
    to: new Date(live.startedAt + (newest?.t ?? windowStartT)).toISOString(),
    durationMs: Date.now() - startedAt,
    windowMs: host.perfConfig.windowMs,
    intervalMs: host.perfConfig.intervalMs,
    samples: observed.length,
    metrics: perfWindowSummary(observed, windowStartT),
    recent: {
      from: new Date(live.startedAt + (oldestAll?.t ?? 0)).toISOString(),
      to: new Date(live.startedAt + (all[all.length - 1]?.t ?? oldestAll?.t ?? 0)).toISOString(),
      samples: all.length,
      metrics: perfWindowSummary(all, oldestAll?.t ?? 0),
    },
  };
}
