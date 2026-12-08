/**
 * Performance metrics the monitor shows, in display order.
 *
 * The order is Chrome's own performance monitor, and it is not arbitrary:
 * headline cost first (CPU), then what it costs in memory (heap), then the
 * page's structure (nodes, listeners, documents, frames), then churn (layouts
 * and style recalculations per second). Reading top to bottom answers "is it
 * busy", "is it growing", "is it bloated", "is it thrashing".
 *
 * In `shared/` because the panel renders them: `core/` is Electron-free but not
 * renderer-safe, and the list has to mean the same thing on both sides or the
 * table and the sampler disagree about what exists.
 */
export const PERF_METRICS = [
  "cpu",
  /**
   * 主线程之外这条渲染进程的 CPU 占用（worker、光栅、合成等）。
   *
   * 与 `cpu` 一起看才有意义：`cpu` 只覆盖主线程任务。一个页面主线程闲、曲线
   * 却卡，差额就在这里——最常见的是 worker 在跑重活，或者合成器在为一个
   * 动画持续重绘。
   */
  "otherThreads",
  /** JS 执行占 interval 的比例。`cpu` 含排版与样式，这条只看脚本。 */
  "script",
  /** 样式重算耗时占 interval 的比例；与 `styleRecalcs`（次数）配对看。 */
  "styleTime",
  /** 排版耗时占 interval 的比例；与 `layouts`（次数）配对看。 */
  "layoutTime",
  "heap",
  "nodes",
  "listeners",
  "documents",
  "frames",
  "layouts",
  "styleRecalcs",
] as const;

export type PerfMetric = (typeof PERF_METRICS)[number];

/**
 * One performance sample, in display units.
 *
 * Lives in `shared/` rather than beside the sampler because it crosses the IPC
 * boundary: the panel draws these directly and must not import from `core/`
 * (which is Electron-free but not renderer-safe).
 */
export interface PerfSample {
  /** Milliseconds since the page started being sampled. */
  t: number;
  /** Wall clock, so a sample can be matched against a log line. */
  at: string;
  /** CPU busy percent over the interval; the headline number. */
  cpu: number;
  /** 主线程之外这条渲染进程的 CPU 占用百分比；见 {@link PERF_METRICS}。 */
  otherThreads: number;
  /** JS 执行耗时占 interval 的百分比。 */
  script: number;
  /** 样式重算耗时占 interval 的百分比。 */
  styleTime: number;
  /** 排版耗时占 interval 的百分比。 */
  layoutTime: number;
  nodes: number;
  listeners: number;
  documents: number;
  frames: number;
  /** JS heap in bytes. */
  heap: number;
  /** Layouts per second over the interval. */
  layouts: number;
  /** Style recalculations per second over the interval. */
  styleRecalcs: number;
  /**
   * This reading has no predecessor, so its rate fields are **unknown**, not
   * zero.
   *
   * The first sample of a session cannot be differenced against anything. Marking
   * it lets the chart and the summaries leave it out instead of drawing a drop
   * to zero that never happened — a two-sample window averaged with that fake
   * zero reported half the real CPU.
   */
  warmup?: true;
}

/**
 * How often the performance panel samples: the default and the accepted range.
 *
 * Edge and Chrome sample once a second, which is enough to see a trend and not
 * enough to see a stutter. `Performance.getMetrics` is a cheap counter read, not
 * a tracing session, so a few samples a second costs little — but the read *is*
 * a synchronous main-thread call in the page, so finer intervals start to show
 * up in the numbers they are measuring. Below 100ms there is nothing new to
 * see: Chromium updates these counters per task and per commit, not per
 * microsecond, so a faster timer reads the same values twice.
 */
export const PERF_SAMPLE_INTERVAL_DEFAULT_MS = 200;
export const PERF_SAMPLE_INTERVAL_MIN_MS = 100;
export const PERF_SAMPLE_INTERVAL_MAX_MS = 2_000;

/**
 * The span the chart shows, in milliseconds: the default and the range.
 *
 * Resolution, not history, is what this trades off: the docked panel is roughly
 * 200–350px wide, so a minute across it is ~4px per second and a 200ms stutter
 * becomes sub-pixel. Twenty seconds puts ~11px between seconds. A longer window
 * is the right choice for a slow leak, where the question is "is it climbing
 * over a minute" rather than "did it stutter just now".
 *
 * It is a *window*, not a cap: the axis is always this wide, its right edge is
 * "now", and older samples leave at the left.
 */
export const PERF_WINDOW_DEFAULT_MS = 20_000;
export const PERF_WINDOW_MIN_MS = 5_000;
export const PERF_WINDOW_MAX_MS = 120_000;

/**
 * Hard ceiling on samples kept, whatever window and interval are chosen.
 *
 * The two settings multiply: a two-minute window at 100ms is 1,200 samples per
 * series, eight series, redrawn four times a second. This cap keeps a mistaken
 * pair of settings from turning the monitor into the load it is measuring.
 * Time-based trimming in `pushSample` is still the primary rule.
 */
export const PERF_HISTORY_MAX = 1_200;

/**
 * 线程级采样的参数：每次录多久、多久录一次。
 *
 * 与上面那个 5Hz 的计数器采样是两套东西。计数器读取几乎无成本，可以高频；
 * 线程明细走 Tracing，每窗有 15–30ms 的传输开销（实测），所以窗口要短、
 * 间隔要大。
 *
 * 300ms 一次的成本实测：约 400 条事件、20ms 传输，且不改变被测代码的执行
 * 速度（7ms 基准在中位数上完全一致）。2 秒一轮意味着 15% 的时间在录，
 * 对「看出 worker 什么时候开始烧」足够细。
 */
export const THREAD_TRACE_WINDOW_MS = 300;
export const THREAD_TRACE_INTERVAL_MS = 2_000;

/** 线程曲线保留多少个窗口；与 2 秒一轮相乘约等于一分钟的历史。 */
export const THREAD_HISTORY_MAX = 30;

/** 一个线程在一个窗口里的占用，用于画线程曲线。 */
export interface ThreadSeriesSample {
  /** 距线程采样开始的毫秒数。 */
  t: number;
  /** 这个窗口的占用百分比，0–100。 */
  percent: number;
}

/** 面板上的一行线程：名字、分类、当前值，以及它自己的曲线。 */
export interface ThreadRow {
  /** Chromium 的线程名，供 AI 与日志检索用。 */
  name: string;
  /** 「渲染主线程」「Worker」这类可读名称。 */
  label: string;
  /** 所属进程，用于分组。 */
  process: "renderer" | "gpu" | "browser" | "worker" | "other";
  /** 最新窗口的占用百分比。 */
  percent: number;
  /** 这段历史里的峰值。 */
  peak: number;
  history: ThreadSeriesSample[];
  /** 连续多少个窗口没有活动；0 表示这一窗有活动。 */
  idleWindows: number;
  /** 这条线程的忙碌与页面无关（GPU 垂直同步等固定开销）；面板淡化显示。 */
  housekeeping?: boolean;
}

/** 一次线程采样的完整快照，跨越 IPC 交给面板。 */
export interface ThreadSnapshot {
  rows: ThreadRow[];
  /** 每个窗口的录制时长，画曲线时作为分母。 */
  windowMs: number;
  /** 已录制多少个窗口；0 表示还没有数据。 */
  windows: number;
}

/** Rounds a requested sampling interval into the supported range. */
export function normalizePerfSampleInterval(value: unknown): number {
  // `null`/absent means "no setting yet", not zero. `Number(null)` is 0, which
  // would otherwise clamp up to the minimum and silently change the default for
  // anyone whose settings file predates this field.
  if (value === undefined || value === null || value === "") return PERF_SAMPLE_INTERVAL_DEFAULT_MS;
  const number = Number(value);
  if (!Number.isFinite(number)) return PERF_SAMPLE_INTERVAL_DEFAULT_MS;
  return Math.min(
    PERF_SAMPLE_INTERVAL_MAX_MS,
    Math.max(PERF_SAMPLE_INTERVAL_MIN_MS, Math.round(number)),
  );
}

/** Rounds a requested chart window into the supported range. */
export function normalizePerfWindow(value: unknown): number {
  if (value === undefined || value === null || value === "") return PERF_WINDOW_DEFAULT_MS;
  const number = Number(value);
  if (!Number.isFinite(number)) return PERF_WINDOW_DEFAULT_MS;
  return Math.min(PERF_WINDOW_MAX_MS, Math.max(PERF_WINDOW_MIN_MS, Math.round(number)));
}

/** How many samples those two settings imply, after the ceiling above. */
export function perfHistoryLimit(windowMs: number, intervalMs: number): number {
  const count = Math.ceil(normalizePerfWindow(windowMs) / normalizePerfSampleInterval(intervalMs));
  return Math.min(PERF_HISTORY_MAX, Math.max(2, count));
}

/**
 * Rounds a series peak up to a readable axis top.
 *
 * Two things it has to prevent: an all-zero series dividing by zero, and a
 * chart whose top edge is exactly the highest sample (a steady line then reads
 * as "pinned to the ceiling" instead of "flat"). The 10% headroom is what makes
 * a constant series visibly flat rather than visibly clipped.
 */
export function perfAxisMax(peak: number, ceiling = Number.POSITIVE_INFINITY): number {
  const value = Math.max(1, peak) * 1.1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const stepped = [1, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10].map((factor) => factor * magnitude);
  const top = stepped.find((candidate) => value <= candidate) ?? 10 * magnitude;
  return Math.min(ceiling, Math.max(1, top));
}

/** Metrics whose value is a rate, and so are meaningless without a predecessor. */
const RATE_METRICS = new Set<PerfMetric>([
  "cpu",
  "otherThreads",
  "script",
  "styleTime",
  "layoutTime",
  "layouts",
  "styleRecalcs",
]);

/**
 * The largest value a metric reached across the samples, floored at 1.
 *
 * Floored so a series of zeros has something to scale against; every caller
 * feeds the result to `perfAxisMax`, which adds the readable rounding. Warmup
 * readings are skipped for rate metrics, matching the chart and the summaries —
 * a zero there is not a low reading, it is an absent one.
 */
export function perfPeak(history: PerfSample[], metric: PerfMetric): number {
  const series = RATE_METRICS.has(metric) ? history.filter((sample) => !sample.warmup) : history;
  let peak = 0;
  for (const sample of series) {
    const value = sample[metric];
    if (value > peak) peak = value;
  }
  return Math.max(1, peak);
}

/**
 * One metric's behaviour over a sample window, as facts rather than a curve.
 *
 * An agent cannot read a sparkline. Handing it 100 raw points makes it compute
 * an average in prose and get it wrong; handing it `{avg, max, maxAt}` lets it
 * answer "was the page slow while I clicked" in one step. `maxAt` is milliseconds
 * from the start of sampling, so it can be matched against the timestamps of the
 * log lines it read from `read_browser_console` — the pairing is the whole point.
 */
export interface PerfMetricSummary {
  /** Mean over the samples present. */
  avg: number;
  /** Highest reading in the window. */
  max: number;
  /** Offset of that reading, matching `PerfSample.t`. */
  maxAt: number;
  /** Newest reading, which is what the panel's value column shows. */
  last: number;
  /** How many readings the summary was computed from. */
  samples: number;
}

/**
 * Summarises one metric across the samples it is given.
 *
 * Warmup readings are dropped for rate metrics. Their zero is "no previous
 * counter to difference against", and averaging it in is not a small error: a
 * 200ms observation yields one or two samples, so that fake zero *is* the
 * average, and the tool would report a busy page as idle.
 */
export function perfSummarize(
  history: PerfSample[],
  metric: PerfMetric,
): PerfMetricSummary | undefined {
  const usable = RATE_METRICS.has(metric) ? history.filter((sample) => !sample.warmup) : history;
  if (usable.length === 0) return undefined;
  let sum = 0;
  let max = Number.NEGATIVE_INFINITY;
  let maxAt = 0;
  for (const sample of usable) {
    const value = sample[metric];
    sum += value;
    if (value > max) {
      max = value;
      maxAt = sample.t;
    }
  }
  const last = usable[usable.length - 1];
  if (!last) return undefined;
  return {
    // Rounded here, not by the caller: three decimals of a percentage is noise,
    // and the same rounding on both sides keeps the panel and the tool agreeing.
    avg: Math.round((sum / usable.length) * 1000) / 1000,
    max: Math.round(max * 1000) / 1000,
    maxAt,
    last: Math.round(last[metric] * 1000) / 1000,
    samples: usable.length,
  };
}

/** Options for {@link perfSparkPoints}. */
export interface PerfSparkOptions {
  /**
   * The `t` that should sit at the plot's right edge, on the same clock as
   * `sample.t`.
   *
   * Supplying it turns the axis into a **camera**: x is built once, relative to
   * a fixed origin, and the caller slides the whole path under a transform. That
   * is what lets the chart move every frame instead of only when a sample lands.
   * Omitted, the axis is derived from the last sample and clamped — the static
   * plot this function produced before.
   */
  origin?: number;
  /**
   * Append a flat point one full window past the right edge.
   *
   * Only meaningful with `origin`: a camera at the plot's right edge would
   * otherwise reveal a gap as wide as the time since the last sample. The extra
   * point is always off-screen to the right and clipped, so it costs one path
   * segment and removes the last visible seam.
   */
  extendRight?: boolean;
}

/**
 * The points of one metric's line inside `width × height`.
 *
 * x is wall time, not sample index: the renderer can drop a tick (a busy page
 * delays the timer), and spacing samples evenly would silently compress the
 * gaps and misreport when a spike happened.
 *
 * The horizontal scale is **fixed at one window**, and never fitted to the
 * data. Fitting meant the axis was re-derived from "oldest sample to newest" on
 * every tick, so a freshly opened panel drew one second of data across the
 * whole chart and then squeezed it as more arrived — the curve appeared to zoom
 * out on its own, and a 200ms stutter looked like a long slow wave.
 *
 * `axisMax` is passed in rather than derived so every lane can share one when
 * that is the honest comparison — CPU in percent, for instance — while the
 * default per-metric scaling keeps eight series with different units readable
 * side by side.
 *
 * Returned as numbers rather than a path string because the panel draws two
 * shapes from the same points — the line and the area under it — and the area
 * has to close on the baseline at both ends.
 */
export function perfSparkPoints(
  history: PerfSample[],
  metric: PerfMetric,
  width: number,
  height: number,
  axisMax: number,
  windowMs = PERF_WINDOW_DEFAULT_MS,
  options: PerfSparkOptions = {},
): Array<{ x: number; y: number }> {
  // Warmup readings are dropped when the metric is a rate: their zero means "no
  // previous counter", and drawing it puts a visible drop to the baseline at the
  // left edge of every session. Counts keep theirs — a node count is valid from
  // the very first reading.
  const series = RATE_METRICS.has(metric) ? history.filter((sample) => !sample.warmup) : history;
  if (series.length < 2) return [];
  const span = Math.max(1, windowMs);
  /*
   * Two modes, and the difference is who owns the right edge.
   *
   * Without `origin` the newest sample *is* the right edge, which is what the
   * panel used to do: every path is anchored to `last.t`, so between samples
   * the whole curve stands still and then jumps one step left when the next
   * one lands. That is the stutter, and no sampling rate fixes it — a faster
   * sampler just makes for smaller, more frequent jumps.
   *
   * With `origin` the axis is pinned to a fixed point and the caller slides the
   * path under a transform, so the chart moves every frame regardless of when
   * samples arrive.
   */
  const latest = series[series.length - 1];
  if (!latest) return [];
  const origin = options.origin ?? latest.t - span;
  // Clamping is right for the static plot (a clipped sample would vanish without
  // explanation) and wrong for the camera (a curve that stops at the plot edge
  // pops back into view on the next frame instead of sliding in from outside).
  const clamp = options.origin === undefined;
  const top = Math.max(1, axisMax);
  const points = series.map((sample) => ({
    x: clamp
      ? Math.min(width, Math.max(0, ((sample.t - origin) / span) * width))
      : ((sample.t - origin) / span) * width,
    // One pixel of inset top and bottom: a sample sitting exactly at the
    // maximum would otherwise draw its stroke half outside the viewBox.
    y: height - 1 - Math.min(1, Math.max(0, sample[metric] / top)) * (height - 2),
  }));
  const lastPoint = points[points.length - 1];
  if (options.extendRight && lastPoint) {
    // One window past the right edge: far enough that the camera can never slide
    // past it within a frame, and clipped away entirely until it is needed.
    points.push({ x: lastPoint.x + width, y: lastPoint.y });
  }
  return points;
}

/**
 * Those points as an SVG path.
 *
 * One treatment for every metric: the samples are connected with straight
 * segments. Counts were drawn as staircases for a while — a DOM node count did
 * not climb from 3 to 4, it was 3 and then 4 — but mixing staircases and slopes
 * made the panel look like two different charts, and the vertical jumps were
 * the loudest marks in a surface whose job is comparing eight series at a
 * glance. The sampled values are still the only facts on the line; the segment
 * between two readings is a reading aid, not a claim about the interval.
 */
export function perfPolyline(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return "";
  return points
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(1)},${point.y.toFixed(1)}`)
    .join(" ");
}

/**
 * How far the chart should slide, in viewBox units.
 *
 * The camera is the whole reason the panel can move smoothly: the samples are
 * laid out against `baseT` once per poll, and this value is recomputed every
 * animation frame from the wall clock. `clock` is the current moment expressed
 * on the sample clock (see {@link perfClock}); `baseT` is the axis origin the
 * paths were built against — the **left edge** of the drawn window, i.e. one
 * window before the newest sample.
 *
 * With that origin the newest sample sits exactly at the right edge when the
 * paths are built, and every millisecond since then slides the whole plot left
 * by its share of a window. Before the series has filled a window there is
 * nothing to slide past, so the result stays at zero and the chart grows
 * leftwards from the right edge — which is where it should be.
 */
export function perfCamera(clock: number, baseT: number, windowMs: number, width: number): number {
  const span = Math.max(1, windowMs);
  const overflow = clock - baseT - span;
  if (overflow <= 0) return 0;
  return (overflow / span) * width;
}

/**
 * The current moment on the samples' own clock.
 *
 * Samples carry `t` relative to when sampling started, not a wall clock, so the
 * renderer needs a bridge to draw "now": take the newest sample's `t` and add
 * the real time since it was taken. A missing sample (a fresh panel) reports 0
 * rather than a huge number, so callers can treat it as "nothing to draw yet".
 */
export function perfClock(latest: PerfSample | undefined, nowMs: number): number {
  if (!latest) return 0;
  const takenAt = Date.parse(latest.at);
  if (!Number.isFinite(takenAt)) return latest.t;
  // Clamped at zero: clock skew or a sample read a moment in the future must not
  // rewind the camera.
  return latest.t + Math.max(0, nowMs - takenAt);
}

/**
 * The same line closed down to the baseline, for the filled area.
 *
 * A fill is what makes a low, spiky series readable: a 1px line at the bottom
 * of a 30px lane is nearly invisible, while the shaded region below it shows
 * the shape and the proportion at once. The fill is drawn with low opacity by
 * the caller, so two rows can never obscure each other.
 *
 * The closing edges use the *first and last* points, so the fill follows the
 * line exactly rather than cutting corners under it.
 */
export function perfArea(points: Array<{ x: number; y: number }>, height: number): string {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return "";
  const baseline = height - 1;
  return `${perfPolyline(points)} L${last.x.toFixed(1)},${baseline} L${first.x.toFixed(1)},${baseline} Z`;
}

/** A metric's line as a path string; a thin wrapper over the two helpers above. */
export function perfSparkPath(
  history: PerfSample[],
  metric: PerfMetric,
  width: number,
  height: number,
  axisMax: number,
  windowMs = PERF_WINDOW_DEFAULT_MS,
  options: PerfSparkOptions = {},
): string {
  return perfPolyline(perfSparkPoints(history, metric, width, height, axisMax, windowMs, options));
}

/** Metrics measured in percent, which share an axis ceiling and a label unit. */
export const PERCENT_METRICS: ReadonlySet<PerfMetric> = new Set([
  "cpu",
  "otherThreads",
  "script",
  "styleTime",
  "layoutTime",
]);

function isPercentMetric(metric: PerfMetric): boolean {
  return PERCENT_METRICS.has(metric);
}

/**
 * A compact label for an axis tick.
 *
 * The gutter beside each chart is about 36px wide, so this has to say "16.9 MB"
 * in six glyphs: `17M`. Units are already in the row's name ("JS 堆大小",
 * "布局/秒"), which is the only place that can afford the words.
 *
 * Ticks are rounded *down* to a readable number rather than reporting the
 * precise cap: an axis that says `2.38M` beside a series that never exceeds
 * `1.8M` invites the reader to check the arithmetic instead of reading the
 * chart. `1.8M` and `2M` are both fine; `2.38M` is a number nobody chose.
 */
export function perfAxisLabel(metric: PerfMetric, value: number): string {
  // Zero keeps the metric's own unit: a CPU scale reading "100% / 50% / 0" has
  // one label that belongs to a different axis.
  if (!Number.isFinite(value) || value <= 0) return isPercentMetric(metric) ? "0%" : "0";
  /** Two significant digits, which is as much as 36px can show. */
  const compact = (number: number): string => {
    if (number >= 10) return String(Math.round(number));
    if (number >= 1) return String(Math.round(number * 10) / 10);
    return String(Math.round(number * 100) / 100);
  };
  switch (metric) {
    // 百分比指标共用同一种刻度：一位小数足够区分「闲着」和「干了一点点」。
    case "cpu":
    case "otherThreads":
    case "script":
    case "styleTime":
    case "layoutTime": {
      const rounded = Math.round(value * 10) / 10;
      return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`;
    }
    case "heap": {
      const units = ["B", "K", "M", "G"];
      const power = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
      const scaled = value / 1024 ** power;
      // One decimal below 10 (1.8M), none above (17M): more digits than the
      // gutter can show, and none of them change a decision.
      const shown = scaled >= 10 ? Math.round(scaled) : Math.round(scaled * 10) / 10;
      return `${shown}${units[power]}`;
    }
    case "layouts":
    case "styleRecalcs":
      return compact(value);
    default:
      return value >= 10_000 ? `${compact(value / 1000)}k` : String(Math.round(value));
  }
}
