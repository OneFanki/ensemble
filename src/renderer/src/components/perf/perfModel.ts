import type { PerfMetric, PerfSample, ThreadSnapshot } from "@shared/embedded";
import {
  PERCENT_METRICS,
  PERF_METRICS,
  perfArea,
  perfAxisLabel,
  perfPolyline,
  perfSparkPoints,
} from "@shared/embedded";

export const WINDOW_OPTIONS = [
  { value: "10000", label: "10 s" },
  { value: "20000", label: "20 s" },
  { value: "60000", label: "1 min" },
  { value: "120000", label: "2 min" },
];

export const INTERVAL_OPTIONS = [
  { value: "100", label: "100 ms" },
  { value: "200", label: "200 ms" },
  { value: "500", label: "500 ms" },
  { value: "1000", label: "1 s" },
];

export const CHART_WIDTH = 100;
export const CHART_HEIGHT = 40;
export const AXIS_DROP_MS = 2_000;

export interface PerfLane {
  ticks: [string, string, string];
  line: string;
  area: string;
}

export const METRIC_LABELS: Record<PerfMetric, string> = {
  cpu: "app.perfCpu",
  otherThreads: "app.perfOtherThreads",
  script: "app.perfScript",
  styleTime: "app.perfStyleTime",
  layoutTime: "app.perfLayoutTime",
  nodes: "app.perfNodes",
  listeners: "app.perfListeners",
  documents: "app.perfDocuments",
  frames: "app.perfFrames",
  heap: "app.perfHeap",
  layouts: "app.perfLayouts",
  styleRecalcs: "app.perfStyleRecalcs",
};

/**
 * The hue for a metric's category.
 *
 * CPU的几条同色系：它们都是「这段时间花在哪儿」的分项，同一组读起来才能
 * 直接对比；结构类用蓝色，与耗时区分开。线程行按进程取色，见 `threadProcessColor`。
 */
export const METRIC_COLORS: Record<PerfMetric, string> = {
  cpu: "var(--amber)",
  // 比主线程淡一档：同一条进程里的另一半，从属关系要看得出来。
  otherThreads: "color-mix(in srgb, var(--amber) 55%, transparent)",
  script: "var(--amber)",
  styleTime: "var(--rose)",
  layoutTime: "var(--rose)",
  heap: "var(--violet)",
  nodes: "var(--blue)",
  listeners: "var(--blue)",
  documents: "var(--blue)",
  frames: "var(--blue)",
  layouts: "var(--rose)",
  styleRecalcs: "var(--rose)",
};

export function samePerfSeries(a: PerfSample[], b: PerfSample[]): boolean {
  if (a.length !== b.length) return false;
  if (a.length === 0) return true;
  return a[0]?.t === b[0]?.t && a[a.length - 1]?.t === b[b.length - 1]?.t;
}

export function formatPerfBytes(bytes: number): string {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const power = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** power).toFixed(power === 0 ? 0 : 1)} ${units[power]}`;
}

export function formatPerfValue(metric: PerfMetric, sample: PerfSample | undefined): string {
  if (!sample) return "—";
  switch (metric) {
    case "heap":
      return formatPerfBytes(sample.heap);
    case "layouts":
    case "styleRecalcs":
      return sample[metric].toFixed(1);
    default:
      return PERCENT_METRICS.has(metric) ? `${sample[metric].toFixed(1)}%` : String(sample[metric]);
  }
}

/**
 * 窗口内的峰值，只用于 Y 轴刻度。
 *
 * 面板不再单独显示一行峰值数字：曲线本身就是峰值，右轴的刻度也标出了它，
 * 而多一列数字会把名字挤窄（实测为了塞下两列数字，长名字被截成「主线程…」）。
 */
export function peakPerfValue(history: PerfSample[], metric: PerfMetric): number {
  let peak = 0;
  for (const sample of history) {
    if (sample.warmup && PERCENT_METRICS.has(metric)) continue;
    if (sample[metric] > peak) peak = sample[metric];
  }
  return peak;
}

export function computeMetricLanes(
  history: PerfSample[],
  windowMs: number,
  baseT: number,
  axisFor: (metric: PerfMetric) => number,
): Record<PerfMetric, PerfLane> {
  const result = {} as Record<PerfMetric, PerfLane>;
  for (const metric of PERF_METRICS) {
    const top = axisFor(metric);
    const points = perfSparkPoints(history, metric, CHART_WIDTH, CHART_HEIGHT, top, windowMs, {
      origin: baseT,
      extendRight: true,
    });
    result[metric] = {
      ticks: [perfAxisLabel(metric, top), perfAxisLabel(metric, top / 2), perfAxisLabel(metric, 0)],
      line: perfPolyline(points),
      area: perfArea(points, CHART_HEIGHT),
    };
  }
  return result;
}

/**
 * Thread lanes, keyed by thread name.
 *
 * Percent on a fixed 0–100 scale, same as the CPU metrics: a worker at 3% must
 * look like 3%, not fill its lane because it happens to be the busiest thread.
 */
export function computeThreadLanes(snapshot: ThreadSnapshot): Record<string, PerfLane> {
  const result: Record<string, PerfLane> = {};
  if (snapshot.rows.length === 0) return result;
  const span = Math.max(snapshot.windowMs * 8, snapshot.windows * snapshot.windowMs);
  const origin = Math.max(0, (snapshot.rows[0]?.history.at(-1)?.t ?? 0) - span);
  for (const row of snapshot.rows) {
    const points = row.history.map((point) => ({
      x: ((point.t - origin) / span) * CHART_WIDTH,
      y: CHART_HEIGHT - (Math.min(100, point.percent) / 100) * CHART_HEIGHT,
    }));
    result[row.name] = {
      ticks: ["100%", "50%", "0%"],
      line: perfPolyline(points),
      area: perfArea(points, CHART_HEIGHT),
    };
  }
  return result;
}

/** Thread rows grouped by process, so "the renderer" reads as one block. */
export function groupThreadRows(
  rows: ThreadSnapshot["rows"],
): Array<{ key: string; rows: ThreadSnapshot["rows"] }> {
  const groups: Array<{ key: string; rows: ThreadSnapshot["rows"] }> = [];
  const order = ["renderer", "worker", "gpu", "browser", "other"] as const;
  for (const process of order) {
    const matched = rows.filter((row) => row.process === process);
    if (matched.length > 0) groups.push({ key: process, rows: matched });
  }
  return groups;
}

export function threadProcessColor(process: string): string {
  switch (process) {
    case "renderer":
      return "var(--amber)";
    case "worker":
      return "var(--teal, var(--amber))";
    case "gpu":
      return "var(--violet)";
    case "browser":
      return "var(--blue)";
    default:
      return "var(--muted)";
  }
}
