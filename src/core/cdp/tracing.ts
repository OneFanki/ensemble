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
 * A thread's occupancy is the sum of its complete (`ph: "X"`) slice durations
 * divided by the window. That is not the same as CPU time — it counts wall time
 * spent inside slices, so a thread that is blocked inside one still reads as
 * busy. It is the same number Chrome's own thread tracks draw, and it is the
 * honest one for "is this thread doing work", which is the question here.
 */

/** One thread's share of a trace window. */
export interface ThreadOccupancy {
  /** Chromium's own name for the thread, e.g. `CrRendererMain`. */
  name: string;
  /** Which process the thread lives in; see {@link classifyProcess}. */
  process: ThreadProcess;
  /** Milliseconds spent inside complete slices during the window. */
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
 * Derived from the thread name rather than from the pid, because the same pid
 * can host several named threads and the names are the stable signal: Chromium
 * names its main threads `CrRendererMain` / `CrBrowserMain` and the GPU process
 * carries `GpuVSyncThread` and friends. Anything unrecognised is `other` rather
 * than guessed at.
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
  /** Duration in microseconds for `X` slices. */
  dur?: number;
  args?: { name?: string };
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

/**
 * Which process a thread name implies.
 *
 * `DedicatedWorker thread` is Chromium's name for a dedicated worker; workers
 * that have been given a name appear as that name instead, which is why the
 * worker check is a prefix test rather than an equality.
 *
 * 浏览器自己的线程池（`ThreadPoolForegroundWorker` 等）**不算 Worker**：它们
 * 是 Chromium 的实现细节，页面创作者一个都没起过，把它们归进 Worker 分组会
 * 让「这个页面有几个 worker」得到假答案。
 */
export function classifyProcess(threadName: string): ThreadProcess {
  if (/^CrRendererMain$/i.test(threadName)) return "renderer";
  if (/^CrBrowserMain$/i.test(threadName)) return "browser";
  if (/^(Gpu|Viz|Dawn|Skia)/i.test(threadName)) return "gpu";
  if (/^ThreadPool/i.test(threadName)) return "other";
  if (/^DedicatedWorker/i.test(threadName)) return "worker";
  if (/worker/i.test(threadName)) return "worker";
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
 * Aggregates trace events into per-thread occupancy, busiest first.
 *
 * `windowMs` is the recording span the caller asked for, and it is the divisor:
 * using the actual wall time between start and end would make a thread's share
 * drift with how long the trace handoff took rather than with the work done.
 *
 * Threads with no measured work are dropped. A Chromium renderer has ~20
 * threads and a trace window touches a handful of them; listing the idle ones
 * would bury the two that matter. The `renderer` main thread is kept even at
 * zero — "the main thread is idle" is itself an answer when something else is
 * busy.
 */
export function aggregateThreads(
  events: TraceEvent[],
  windowMs: number,
): { threads: ThreadOccupancy[]; totalEvents: number } {
  const names = new Map<string, string>();
  for (const event of events) {
    if (event.name !== "thread_name") continue;
    const label = event.args?.name;
    if (typeof label === "string" && label) names.set(`${event.pid ?? 0}:${event.tid ?? 0}`, label);
  }

  const busy = new Map<string, number>();
  for (const event of events) {
    if (event.ph !== "X" || typeof event.dur !== "number") continue;
    const key = `${event.pid ?? 0}:${event.tid ?? 0}`;
    busy.set(key, (busy.get(key) ?? 0) + event.dur / 1000);
  }

  const divisor = windowMs > 0 ? windowMs : 1;
  /*
   * 按线程名合并，不按 pid:tid。
   *
   * Chromium 会为一类工作起多个同名线程——线程池里同时有八个
   * `ThreadPoolForegroundWorker`，每个都有自己的 tid。按 tid 分行会让面板
   * 出现八行同名、各占几个百分点的条目，读者既分不出也无从比较；合并成一行
   * 「线程池（前台）合计 12%」才是能用的信息。真正的单线程（worker、主线程）
   * 各自有唯一名字，合并对它们没有影响。
   */
  const byName = new Map<string, number>();
  for (const [key, busyMs] of busy) {
    const threadName = names.get(key);
    if (!threadName || TRACING_THREADS.has(threadName)) continue;
    byName.set(threadName, (byName.get(threadName) ?? 0) + busyMs);
  }

  const threads: ThreadOccupancy[] = [];
  for (const [threadName, busyMs] of byName) {
    threads.push({
      name: threadName,
      process: classifyProcess(threadName),
      busyMs: Math.round(busyMs * 10) / 10,
      percent: Math.min(100, Math.round((busyMs / divisor) * 1000) / 10),
      ...(HOUSEKEEPING_THREADS.has(threadName) ? { housekeeping: true } : {}),
    });
  }

  // Keep an idle main thread visible; drop everything else that did nothing.
  if (!threads.some((thread) => thread.process === "renderer")) {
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
