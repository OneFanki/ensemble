/**
 * Turns a short Chromium trace into per-thread CPU occupancy.
 *
 * ## Why this exists
 *
 * `Performance.getMetrics` reports `ProcessTime - ThreadTime`, which covers
 * every thread in the renderer *lumped together* — a busy worker and a busy
 * compositor read the same. That is enough to notice "something off the main
 * thread is working" and useless for saying which. The only way to split it is
 * Tracing, because Chromium's own trace records every thread with a name.
 *
 * ## Why a short repeating window rather than a long recording
 *
 * Measured on this project (Electron 45, Windows): recording 300ms with the
 * `toplevel` category produces ~400 events and costs 14–22ms to hand back, and
 * a fixed workload runs at the same speed while recording (7ms median with and
 * without). So a few hundred milliseconds every couple of seconds is cheap
 * enough to run continuously — unlike `devtools.timeline`, which produces four
 * times the events for call-tree detail nobody asked for here.
 *
 * ## What "busy" means here
 *
 * A thread's occupancy is the union of its complete (`ph: "X"`) slice intervals
 * divided by the window. Merging overlapping intervals prevents nested `toplevel`
 * tasks from double-counting wall time. That is still wall time inside slices
 * rather than kernel CPU time, matching Chrome's own thread tracks.
 */

/** One thread's share of a trace window. */
export interface ThreadOccupancy {
  /** Stable identifier (Chromium thread name, with `#N` disambiguation for sibling workers). */
  name: string;
  /** Which process the thread lives in; see {@link classifyProcess}. */
  process: ThreadProcess;
  /** Milliseconds spent inside merged complete slices during the window. */
  busyMs: number;
  /** Share of the window, 0–100, rounded to a tenth. */
  percent: number;
  /**
   * 连续多少个窗口没有活动；0 表示这一窗有活动。
   *
   * 只在跨窗口合并时出现。面板用它决定「先留着这一行（0%），还是已经安静
   * 够久可以移除」——直接删会让下面的行跳上去。
   */
  idleWindows?: number;
  /**
   * 这条线程的忙碌与页面无关（GPU 垂直同步等固定开销）。
   *
   * 数值是真的，但它不回答「这个页面哪里慢」，面板据此把它排在后面、
   * 显示得淡一些。
   */
  housekeeping?: boolean;
}

/**
 * Which process a thread belongs to.
 *
 * Derived from the thread name and (when known) whether the thread lives inside
 * the inspected tab's renderer process. Chromium names its main threads
 * `CrRendererMain` / `CrBrowserMain` and the GPU process carries `GpuVSyncThread`
 * and friends. Anything unrecognised outside the renderer process is `other`.
 */
export type ThreadProcess = "renderer" | "gpu" | "browser" | "worker" | "other";

/** The subset of a trace event this module reads. */
export interface TraceEvent {
  name?: string;
  /** Thread id; only meaningful together with `pid`. */
  tid?: number;
  /** Process id. */
  pid?: number;
  /** Phase: `X` is a complete slice with a `dur`. */
  ph?: string;
  /** Start timestamp in microseconds for `X` slices (used to merge nested slices). */
  ts?: number;
  /** Duration in microseconds for `X` slices. */
  dur?: number;
  args?: { name?: string };
}

export interface AggregateThreadsOptions {
  /**
   * OS process id of the tab being inspected (`webContents.getOSProcessId()`).
   *
   * Chromium's `Tracing.start` captures events across the whole browser process
   * tree. Filtering renderer-side threads to this pid isolates the inspected tab
   * from other tabs and from Ensemble's own UI renderer, while keeping shared
   * GPU and browser main threads visible.
   */
  rendererPid?: number;
}

/**
 * Threads that belong to the tracing machinery itself.
 *
 * Reporting them would make every sample list a thread that exists only because
 * something is being measured — the observer showing up in its own data.
 */
const TRACING_THREADS = new Set(["PerfettoTrace", "TraceEventMetadataSource", "Chrome_IOThread"]);

/**
 * Threads that are busy by design, whatever the page is doing.
 *
 * 实测：空闲页面上 `GpuVSyncThread` 每窗都接近 100%（它跑的是垂直同步循环），
 * `VizCompositorThread` 同理。报这个数字是诚实的——线程确实在跑——但它不是
 * 关于这个页面的信号，排在列表最前面会把真正是答案的那个 worker 挤下去。
 * 保留在返回里并打上标记，由面板决定怎么显示。
 */
const HOUSEKEEPING_THREADS = new Set(["GpuVSyncThread", "VizCompositorThread"]);

/** Chromium-managed pool threads that legitimately collapse into one aggregate row. */
function isPooledThread(threadName: string): boolean {
  return /^(ThreadPool|CompositorTileWorker|RasterWorker|V8 DefaultWorker|V8 WorkerThread)/i.test(
    threadName,
  );
}

/** Chromium internal renderer threads that are NOT page-created Web Workers. */
const RENDERER_SYSTEM_THREAD =
  /^(CrRendererMain|CrBrowserMain|Compositor|CompositorTileWorker|RasterWorker|ThreadPool|Chrome_|Gpu|Viz|Dawn|Skia|V8 |GC|AudioOutput|AudioInput|AudioThread|MediaThread|MemoryInfra|StackSampling|InProcess|TaskScheduler|WebRTC|VideoCapture|ANGLE|NetworkService|IPC|Mojo|SignalSender|Perfetto|TraceEvent)/;

/**
 * Which process a thread name implies.
 *
 * `CompositorTileWorker` and `RasterWorker` belong to Chromium's renderer
 * pipeline rather than page Web Workers, so they are matched before the generic
 * `worker` rule. When `inRendererProcess` is true, any unrecognised custom-named
 * thread (e.g. `new Worker(url, { name: "audio-dsp" })`) is recognised as a
 * page worker rather than dropped into `other`.
 */
export function classifyProcess(
  threadName: string,
  options: { inRendererProcess?: boolean } = {},
): ThreadProcess {
  if (/^CrRendererMain$/i.test(threadName)) return "renderer";
  if (/^CrBrowserMain$/i.test(threadName)) return "browser";
  if (/^(Gpu|Viz|Dawn|Skia)/i.test(threadName)) return "gpu";
  if (/^(Compositor|CompositorTileWorker|RasterWorker)/i.test(threadName)) return "renderer";
  if (/^ThreadPool/i.test(threadName)) return "other";
  if (/^(DedicatedWorker|SharedWorker|ServiceWorker)/i.test(threadName)) return "worker";
  if (/worker/i.test(threadName)) return "worker";
  if (options.inRendererProcess && !RENDERER_SYSTEM_THREAD.test(threadName)) return "worker";
  return "other";
}

/**
 * A short, human label for a Chromium thread name.
 *
 * Names are kept in the sample as well: an agent searching logs or source for
 * `CrRendererMain` needs the real string, while a person reading the panel
 * needs "渲染主线程". Both are carried.
 */
export function threadLabel(threadName: string): string {
  const numberedWorker = /^DedicatedWorker(?: thread)? #(\d+)$/i.exec(threadName);
  if (numberedWorker) return `Worker #${numberedWorker[1]}`;
  const numberedShared = /^SharedWorker(?: thread)? #(\d+)$/i.exec(threadName);
  if (numberedShared) return `SharedWorker #${numberedShared[1]}`;
  if (/^CrRendererMain$/i.test(threadName)) return "渲染主线程";
  if (/^CrBrowserMain$/i.test(threadName)) return "浏览器主进程";
  if (/^Compositor$/i.test(threadName)) return "合成器";
  if (/^CompositorTileWorker/i.test(threadName)) return "合成瓦片线程";
  if (/^RasterWorker/i.test(threadName)) return "光栅线程";
  if (/^GpuVSyncThread$/i.test(threadName)) return "GPU 垂直同步";
  if (/^VizCompositorThread$/i.test(threadName)) return "显示合成器";
  if (/^DedicatedWorker/i.test(threadName)) return "Worker";
  if (/^ThreadPoolForegroundWorker/i.test(threadName)) return "线程池（前台）";
  if (/^ThreadPoolBackgroundWorker/i.test(threadName)) return "线程池（后台）";
  if (/^Chrome_IOThread$/i.test(threadName)) return "浏览器 IO";
  // 渲染器/工具进程的 IO 与服务线程：名字长且面板左列窄，给中文短名。
  if (/^Chrome_ChildIOThread$/i.test(threadName)) return "子进程 IO";
  if (/^ThreadPoolServiceThread$/i.test(threadName)) return "线程池（服务）";
  // 用户给 worker 起的名字、以及没有映射的新线程，原样显示——比编一个
  // 可能错的中文名诚实。
  return threadName;
}

/**
 * Computes total busy milliseconds from a thread's `X` slices.
 *
 * Chromium `toplevel` traces emit nested `X` slices (outer RunTask wrapping
 * inner subtasks). When timestamps (`ts`) are present, overlapping intervals
 * are merged so nested work is counted once rather than multiplied by nesting
 * depth. Slices without `ts` (synthetic fixtures) fall back to summing `dur`.
 */
function busyMsFromSlices(slices: Array<{ ts?: number; dur: number }>): number {
  const timed: Array<[number, number]> = [];
  let untimedUs = 0;
  for (const slice of slices) {
    if (slice.dur <= 0) continue;
    if (typeof slice.ts === "number" && Number.isFinite(slice.ts)) {
      timed.push([slice.ts, slice.ts + slice.dur]);
    } else {
      untimedUs += slice.dur;
    }
  }
  let timedUs = 0;
  if (timed.length > 0) {
    timed.sort((a, b) => a[0] - b[0]);
    let curStart = timed[0]![0];
    let curEnd = timed[0]![1];
    for (let i = 1; i < timed.length; i += 1) {
      const [start, end] = timed[i]!;
      if (start <= curEnd) {
        if (end > curEnd) curEnd = end;
      } else {
        timedUs += curEnd - curStart;
        curStart = start;
        curEnd = end;
      }
    }
    timedUs += curEnd - curStart;
  }
  return (timedUs + untimedUs) / 1000;
}

/**
 * Aggregates trace events into per-thread occupancy, busiest first.
 *
 * `windowMs` is the recording span the caller asked for, and it is the divisor:
 * using the actual wall time between start and end would make a thread's share
 * drift with how long the trace handoff took rather than with the work done.
 *
 * When `options.rendererPid` is provided, renderer-side threads from other
 * processes (other tabs, Ensemble's own UI) are excluded while shared GPU and
 * browser threads are kept. Pool threads (`ThreadPool*`, `CompositorTileWorker*`,
 * `RasterWorker*`) aggregate into a single row; individual Web Workers remain
 * separate rows so each worker's load is visible on its own.
 */
export function aggregateThreads(
  events: TraceEvent[],
  windowMs: number,
  options: AggregateThreadsOptions = {},
): { threads: ThreadOccupancy[]; totalEvents: number } {
  const rendererPid =
    typeof options.rendererPid === "number" && options.rendererPid > 0
      ? options.rendererPid
      : undefined;

  const meta = new Map<string, { pid: number; tid: number; name: string }>();
  for (const event of events) {
    if (event.name !== "thread_name") continue;
    const label = event.args?.name;
    if (typeof label !== "string" || !label) continue;
    const pid = event.pid ?? 0;
    const tid = event.tid ?? 0;
    meta.set(`${pid}:${tid}`, { pid, tid, name: label });
  }

  /** Decides whether a named thread belongs in this tab's view. */
  const inScope = (entry: { pid: number; name: string }): boolean => {
    if (TRACING_THREADS.has(entry.name)) return false;
    if (rendererPid === undefined) return true;
    if (entry.pid === rendererPid) return true;
    const proc = classifyProcess(entry.name);
    return proc === "gpu" || proc === "browser";
  };

  // Build stable `#N` indices for non-pooled threads sharing the same name
  // (e.g. multiple unnamed `DedicatedWorker thread` instances) across ALL live
  // metadata rows in scope so an idle sibling does not renumber its neighbour.
  const siblingsByName = new Map<string, Array<{ key: string; tid: number }>>();
  for (const [key, entry] of meta) {
    if (!inScope(entry) || isPooledThread(entry.name)) continue;
    let list = siblingsByName.get(entry.name);
    if (!list) {
      list = [];
      siblingsByName.set(entry.name, list);
    }
    list.push({ key, tid: entry.tid });
  }
  const displayNameByKey = new Map<string, string>();
  for (const [rawName, list] of siblingsByName) {
    if (list.length <= 1) {
      if (list[0]) displayNameByKey.set(list[0].key, rawName);
      continue;
    }
    list.sort((a, b) => a.tid - b.tid);
    for (let i = 0; i < list.length; i += 1) {
      displayNameByKey.set(list[i]!.key, `${rawName} #${i + 1}`);
    }
  }

  const slicesByKey = new Map<string, Array<{ ts?: number; dur: number }>>();
  for (const event of events) {
    if (event.ph !== "X" || typeof event.dur !== "number") continue;
    const key = `${event.pid ?? 0}:${event.tid ?? 0}`;
    let list = slicesByKey.get(key);
    if (!list) {
      list = [];
      slicesByKey.set(key, list);
    }
    list.push({ ts: event.ts, dur: event.dur });
  }

  const divisor = windowMs > 0 ? windowMs : 1;
  const rows = new Map<
    string,
    { rawName: string; process: ThreadProcess; busyMs: number; housekeeping: boolean }
  >();

  for (const [key, slices] of slicesByKey) {
    const entry = meta.get(key);
    if (!entry || !inScope(entry)) continue;
    const busyMs = busyMsFromSlices(slices);
    if (busyMs <= 0) continue;

    const pooled = isPooledThread(entry.name);
    const id = pooled ? entry.name : (displayNameByKey.get(key) ?? entry.name);
    const proc = classifyProcess(entry.name, {
      inRendererProcess: rendererPid !== undefined && entry.pid === rendererPid,
    });
    const existing = rows.get(id);
    if (existing) {
      existing.busyMs += busyMs;
    } else {
      rows.set(id, {
        rawName: entry.name,
        process: proc,
        busyMs,
        housekeeping: HOUSEKEEPING_THREADS.has(entry.name),
      });
    }
  }

  const threads: ThreadOccupancy[] = [];
  for (const [name, info] of rows) {
    threads.push({
      name,
      process: info.process,
      busyMs: Math.round(info.busyMs * 10) / 10,
      percent: Math.min(100, Math.round((info.busyMs / divisor) * 1000) / 10),
      ...(info.housekeeping ? { housekeeping: true } : {}),
    });
  }

  // Keep an idle main thread visible; drop everything else that did nothing.
  if (!threads.some((thread) => thread.name === "CrRendererMain")) {
    threads.push({ name: "CrRendererMain", process: "renderer", busyMs: 0, percent: 0 });
  }

  /*
   * 占用的降序，但固定开销的线程排在后半段。
   *
   * 它们是真实读数，只是不回答「这个页面哪里慢」；让一个恒在 100% 的 vsync
   * 线程占住前三行，等于把每次都要跳过的噪音放在最显眼的位置。
   */
  threads.sort((a, b) => {
    if (Boolean(a.housekeeping) !== Boolean(b.housekeeping)) return a.housekeeping ? 1 : -1;
    return b.busyMs - a.busyMs;
  });
  return { threads, totalEvents: events.length };
}

/**
 * Merges a window's threads with the previous ones, for a stable row order.
 *
 * Without this the panel's rows reorder every sample — a worker that ran for
 * one window and then went idle disappears, and the row below it jumps up. A
 * thread seen recently keeps its place with zero activity and is dropped only
 * after it has been quiet for `maxIdleWindows` windows.
 *
 * Ordering: active threads by occupancy, busiest first; then the recently-idle
 * ones in their previous order. That keeps the live part of the list moving
 * with the data while the dead part holds still.
 */
export function mergeThreadWindows(
  previous: ThreadOccupancy[],
  current: ThreadOccupancy[],
  options: { maxIdleWindows?: number } = {},
): ThreadOccupancy[] {
  const maxIdle = options.maxIdleWindows ?? 3;
  const seen = new Set(current.map((thread) => thread.name));
  const active = current.map((thread) => ({ ...thread, idleWindows: 0 }));

  const idle: ThreadOccupancy[] = [];
  for (const thread of previous) {
    if (seen.has(thread.name)) continue;
    const next = (thread.idleWindows ?? 0) + 1;
    if (next > maxIdle) continue;
    idle.push({ ...thread, busyMs: 0, percent: 0, idleWindows: next });
  }

  active.sort((a, b) => {
    if (Boolean(a.housekeeping) !== Boolean(b.housekeeping)) return a.housekeeping ? 1 : -1;
    return b.busyMs - a.busyMs;
  });
  return [...active, ...idle];
}
