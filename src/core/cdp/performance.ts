/**
 * Performance sampling for one page.
 *
 * The numbers come from CDP's `Performance.getMetrics`, which is the same
 * source Chrome's own performance monitor reads — so the fields and their units
 * match what a developer already knows: bytes, counts, seconds.
 *
 * ## Why this is not just a list of numbers
 *
 * A devtools metric table is a *time series*: the interesting question is never
 * "how many DOM nodes are there" but "did the node count climb while I clicked".
 * So each sample carries a timestamp and the history is kept, which is only
 * possible if something polls. That polling is why this module exists as a
 * scheduler rather than a one-shot read.
 *
 * ## Bounded, and only while watched
 *
 * A page that is being profiled is a page whose CDP session cannot idle-release,
 * and idle release exists so pages cannot detect the debugger. Sampling
 * therefore only runs while the performance tab is actually open, and the
 * history is capped — leaving the tab open overnight must not grow the app's
 * memory without limit.
 *
 * Deltas are computed here rather than in the renderer because the raw counters
 * (`LayoutCount`, `RecalcStyleCount`, `TaskDuration`) are cumulative since the
 * document loaded: a chart of the raw value would only ever trend upward, which
 * says nothing about where the cost happened. The derived series is what a
 * performance monitor is for.
 */

/** The sampling defaults and the history ceiling, re-exported for callers. */
export {
  PERF_HISTORY_MAX,
  PERF_SAMPLE_INTERVAL_DEFAULT_MS,
  PERF_WINDOW_DEFAULT_MS,
} from "@shared/embedded";

import type { PerfMetric, PerfMetricSummary, PerfSample } from "@shared/embedded";
import {
  PERF_METRICS,
  PERF_WINDOW_DEFAULT_MS,
  perfHistoryLimit,
  perfPeak,
  perfSparkPath,
  perfSummarize,
} from "@shared/embedded";
export type { PerfMetric, PerfMetricSummary, PerfSample } from "@shared/embedded";

/**
 * The subset of `Performance.getMetrics` this module reads.
 *
 * Kept as a plain record rather than generating a type from CDP: the fields are
 * a stable, documented set, and a wrong key reads as `undefined` (handled) while
 * a generated type would only restate the same names.
 */
export interface RawMetrics {
  Timestamp?: number;
  Nodes?: number;
  JSEventListeners?: number;
  Documents?: number;
  Frames?: number;
  JSHeapUsedSize?: number;
  LayoutCount?: number;
  RecalcStyleCount?: number;
  TaskDuration?: number;
  /** CPU seconds spent on the renderer's main thread (cumulative). */
  ThreadTime?: number;
  /** CPU seconds spent by the whole renderer process, all threads (cumulative). */
  ProcessTime?: number;
  /** JS execution seconds (cumulative). */
  ScriptDuration?: number;
  /** Style recalculation seconds (cumulative). */
  RecalcStyleDuration?: number;
  /** Layout seconds (cumulative). */
  LayoutDuration?: number;
}

/**
 * Turns two raw readings into one display sample.
 *
 * `elapsedMs` is the gap since the *previous* reading, not the time since
 * sampling began. Using the total duration made every spike average itself into
 * the whole run: CPU read as a slowly drifting number and the rates looked like
 * flat lines even while the page was visibly struggling. Each sample describes
 * its own interval.
 *
 * The sample's `t` is still absolute — milliseconds since `startedAt` — because
 * that is what the chart's x axis needs. The two are deliberately separate.
 *
 * The first reading has no predecessor, so every rate is zero: reporting the
 * cumulative totals as if they were a rate would draw a spike that never
 * happened. Counts are instantaneous and reported as-is from the first sample.
 *
 * `cpu` is the share of the interval the renderer spent on tasks. It uses
 * `TaskDuration` rather than `ScriptDuration` because layout and style work is
 * usually the reason a page feels slow, and script time alone would miss it.
 */
export function deriveSample(
  previous: RawMetrics | undefined,
  current: RawMetrics,
  elapsedMs: number,
  startedAt: number,
): PerfSample {
  const count = (value: number | undefined): number => (Number.isFinite(value) ? Number(value) : 0);
  const nodes = count(current.Nodes);
  const listeners = count(current.JSEventListeners);
  const documents = count(current.Documents);
  const frames = count(current.Frames);
  const heap = count(current.JSHeapUsedSize);

  const interval = elapsedMs > 0 ? elapsedMs / 1000 : 0;
  const rate = (now: number | undefined, before: number | undefined): number => {
    if (!previous || !interval) return 0;
    const delta = count(now) - count(before);
    // A counter that went backwards means the document was replaced; the
    // honest answer is "no rate yet", not a negative one.
    if (delta < 0) return 0;
    return Math.round((delta / interval) * 10) / 10;
  };
  const busySeconds = (now: number | undefined, before: number | undefined): number => {
    if (!previous) return 0;
    const delta = count(now) - count(before);
    return delta < 0 ? 0 : delta;
  };
  /**
   * 一段耗时占本次 interval 的百分比。
   *
   * `ProcessTime` 是整条渲染进程所有线程的累计 CPU 秒数，`ThreadTime` 只算
   * 主线程；两者之差就是 worker、光栅、合成这些线程的开销。差值可能因计数器
   * 更新粒度略为负，夹到 0 而不是画出一条向下的曲线。
   */
  const percentOf = (seconds: number): number =>
    interval ? Math.round((seconds / interval) * 1000) / 10 : 0;
  const otherThreadSeconds = Math.max(
    0,
    busySeconds(current.ProcessTime, previous?.ProcessTime) -
      busySeconds(current.ThreadTime, previous?.ThreadTime),
  );

  return {
    t: Math.max(0, Math.round(Date.now() - startedAt)),
    at: new Date().toISOString(),
    cpu: Math.min(100, percentOf(busySeconds(current.TaskDuration, previous?.TaskDuration))),
    // 主线程之外这条渲染进程的占用。夹到 100 不是为了精确，而是这条曲线与
    // `cpu` 共用一个百分比轴；超采样（interval 被拉长）时不至于画出格。
    otherThreads: Math.min(100, percentOf(otherThreadSeconds)),
    script: Math.min(100, percentOf(busySeconds(current.ScriptDuration, previous?.ScriptDuration))),
    styleTime: Math.min(
      100,
      percentOf(busySeconds(current.RecalcStyleDuration, previous?.RecalcStyleDuration)),
    ),
    layoutTime: Math.min(
      100,
      percentOf(busySeconds(current.LayoutDuration, previous?.LayoutDuration)),
    ),
    nodes,
    listeners,
    documents,
    frames,
    heap,
    layouts: rate(current.LayoutCount, previous?.LayoutCount),
    styleRecalcs: rate(current.RecalcStyleCount, previous?.RecalcStyleCount),
    // The rates above are zero because there is nothing to difference against,
    // not because the page was idle. Flagging it is what lets a summary ignore
    // this sample instead of averaging a fake zero into its mean — with a short
    // window that fake zero was half the answer.
    ...(previous ? {} : { warmup: true }),
  };
}

/**
 * Appends a sample and trims the history back to the chart's window.
 *
 * Trimming is by **time**, with a count ceiling only as a backstop. A busy page
 * delays the sampler, so a count-only cap would keep a hundred samples spanning
 * more than the window the chart draws — those extra samples are invisible
 * anyway (they would be clamped to the left edge), and the "we hold one window
 * of data" claim would quietly stop being true.
 *
 * Both numbers come from the caller because both are settings now. The ceiling
 * still matters: target window and interval multiply, and 120s at 100ms would
 * otherwise be 1,200 samples per series across eight series.
 */
export function pushSample(
  history: PerfSample[],
  sample: PerfSample,
  options: { windowMs?: number; intervalMs?: number } = {},
): PerfSample[] {
  const windowMs = options.windowMs ?? PERF_WINDOW_DEFAULT_MS;
  const limit = perfHistoryLimit(windowMs, options.intervalMs ?? 200);
  const left = sample.t - windowMs;
  const next = [...history.filter((item) => item.t >= left), sample];
  return next.length > limit ? next.slice(next.length - limit) : next;
}

/**
 * The largest value a metric reached, floored so a chart has a usable scale.
 *
 * A series that is all zeros would otherwise divide by zero, and a series with a
 * single spike would flatline everything else against the top of the axis.
 */
export function peakOf(history: PerfSample[], metric: PerfMetric, floor = 1): number {
  let peak = 0;
  for (const sample of history) {
    const value = sample[metric];
    if (value > peak) peak = value;
  }
  return Math.max(floor, peak);
}

/**
 * Every metric's summary over one window, with `maxAt` moved to that window's
 * own origin.
 *
 * `perfSummarize` reports `maxAt` on the sample clock — milliseconds since the
 * sampler started. A caller reading "the last 3 seconds" cannot use that
 * directly: it wants the offset from *its* window's start, which is what the
 * `offsetT` argument is. The same history summarized twice with different
 * offsets is exactly the dual reading `measure_browser_performance` reports:
 * the observation interval and the whole buffer each get their own origin.
 *
 * A window with no usable reading still produces a row per metric, with
 * `samples: 0` — "not measured yet", never "zero cost".
 */
export function perfWindowSummary(
  history: PerfSample[],
  offsetT = 0,
): Record<PerfMetric, PerfMetricSummary> {
  const metrics = {} as Record<PerfMetric, PerfMetricSummary>;
  for (const metric of PERF_METRICS) {
    const summary = perfSummarize(history, metric);
    metrics[metric] = summary
      ? { ...summary, maxAt: Math.max(0, summary.maxAt - offsetT) }
      : { avg: 0, max: 0, maxAt: 0, last: 0, samples: 0 };
  }
  return metrics;
}

/** A sample reduced to what a chart line needs. */
export function seriesOf(
  history: PerfSample[],
  metric: PerfMetric,
  peak: number,
): Array<{ x: number; y: number }> {
  const span = history.length > 1 ? history[history.length - 1]!.t - history[0]!.t : 1;
  return history.map((sample) => {
    const x = span > 0 ? (sample.t - history[0]!.t) / span : 0;
    return { x, y: peak > 0 ? Math.min(1, sample[metric] / peak) : 0 };
  });
}

/** Re-exported so `e2e` and tests read the same charting rules as the panel. */
export {
  perfArea,
  perfAxisLabel,
  perfAxisMax,
  perfPeak,
  perfPolyline,
  perfSparkPath,
  perfSparkPoints,
} from "@shared/embedded";
