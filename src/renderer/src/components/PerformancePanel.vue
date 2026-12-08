<script setup lang="ts">
import type { PerfMetric, PerfSample, ThreadSnapshot } from "@shared/embedded";
import {
  PERF_METRICS,
  PERCENT_METRICS,
  PERF_SAMPLE_INTERVAL_DEFAULT_MS,
  PERF_WINDOW_DEFAULT_MS,
  perfArea,
  perfAxisLabel,
  perfAxisMax,
  perfCamera,
  perfClock,
  perfPolyline,
  perfSparkPoints,
} from "@shared/embedded";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useWorkspaceStore } from "../stores/workspace";
import SelectField from "./SelectField.vue";

/**
 * Performance monitor: the same numbers Chrome's own panel shows, as a live
 * series.
 *
 * ## Layout
 *
 * Two columns. The left one is a list — tick, name, current value, peak — and
 * the right one is the curves. Every row of both columns shares one grid, so a
 * name and its curve line up without measuring anything at runtime. Stacking the
 * numbers on top of each chart (the previous design) meant the value of one
 * metric sat above the chart of the same metric but visually belonged to the row
 * above it; a list reads as a list.
 *
 * ## Two groups
 *
 * Fixed metrics come from `Performance.getMetrics` and are the same rows on
 * every page. Threads come from `Tracing` and are not: a page may have zero
 * workers or eight. So they are a separate group under the fixed ones, and the
 * thread group is what turns tracing on — recording is two orders of magnitude
 * more expensive than a counter read, and nobody should pay for it while the
 * group is collapsed.
 *
 * ## What is remembered
 *
 * The fixed rows' ticks are a setting (`perfHiddenMetrics`), stored as the
 * *hidden* set so a new metric appears by default rather than staying invisible
 * because an old settings file never mentioned it. Thread rows are always on:
 * they exist because something is running, so hiding one would mean answering
 * "which thread is working" with silence.
 *
 * ## Two clocks
 *
 * Samples arrive every 200ms; the viewport moves every frame. Paths are laid out
 * once per poll against a fixed origin and slid under an SVG transform by a
 * `requestAnimationFrame` loop, so the chart moves smoothly between samples
 * instead of jumping one step when the next arrives.
 */
const props = defineProps<{ tabId: string }>();

const { t } = useI18n();
const workspace = useWorkspaceStore();

const WINDOW_OPTIONS = [
  { value: "10000", label: "10 s" },
  { value: "20000", label: "20 s" },
  { value: "60000", label: "1 min" },
  { value: "120000", label: "2 min" },
];

const INTERVAL_OPTIONS = [
  { value: "100", label: "100 ms" },
  { value: "200", label: "200 ms" },
  { value: "500", label: "500 ms" },
  { value: "1000", label: "1 s" },
];

function setWindow(value: string | undefined): void {
  void workspace.saveSettings({ perfWindowMs: Number(value ?? PERF_WINDOW_DEFAULT_MS) });
}

function applySampleInterval(value: string | undefined): void {
  void workspace.saveSettings({
    perfSampleIntervalMs: Number(value ?? PERF_SAMPLE_INTERVAL_DEFAULT_MS),
  });
}

const windowMs = computed(() => workspace.settings.perfWindowMs || PERF_WINDOW_DEFAULT_MS);
const intervalMs = computed(
  () => workspace.settings.perfSampleIntervalMs || PERF_SAMPLE_INTERVAL_DEFAULT_MS,
);

const history = ref<PerfSample[]>([]);

/**
 * Which fixed metrics are hidden.
 *
 * Read from settings through a `Set` because the render loop asks this per row
 * per frame; `Array.includes` on a dozen entries is fine but this reads better
 * next to the toggle. Saved on change, so the choice survives a restart — which
 * is the whole point of it being a setting rather than component state.
 */
const hidden = computed(() => new Set(workspace.settings.perfHiddenMetrics ?? []));

function toggle(metric: PerfMetric): void {
  const next = new Set(hidden.value);
  if (next.has(metric)) next.delete(metric);
  else next.add(metric);
  void workspace.saveSettings({ perfHiddenMetrics: [...next] });
}

function isShown(metric: PerfMetric): boolean {
  return !hidden.value.has(metric);
}

const shownCount = computed(() => PERF_METRICS.filter((metric) => isShown(metric)).length);

let alive = true;
let reading = false;

const baseT = ref(0);
const camera = ref(0);

function sameSeries(a: PerfSample[], b: PerfSample[]): boolean {
  if (a.length !== b.length) return false;
  if (a.length === 0) return true;
  return a[0]!.t === b[0]!.t && a[a.length - 1]!.t === b[b.length - 1]!.t;
}

async function poll(): Promise<void> {
  if (reading) return;
  reading = true;
  try {
    const next = await window.ensemble.readEmbeddedPerf(props.tabId);
    if (!alive) return;
    if (sameSeries(next, history.value)) return;
    const newest = next[next.length - 1];
    baseT.value = newest ? newest.t - windowMs.value : 0;
    history.value = next;
    refreshAxes();
  } catch {
    // The page went away; the next poll either recovers or the panel closes.
  } finally {
    reading = false;
  }
}

// --- thread sampling ------------------------------------------------------

const threads = ref<ThreadSnapshot>({ rows: [], windowMs: 300, windows: 0 });
const threadsOpen = ref(false);
let threadPolling = false;

/**
 * Turns the thread tracer on with the group, and off when it collapses.
 *
 * Fire-and-forget with a catch: a page that has gone away cannot start a trace,
 * and the panel closing around that is normal, not an error worth showing.
 */
watch(threadsOpen, (open) => {
  void window.ensemble.setEmbeddedThreadSampling(props.tabId, open).catch(() => undefined);
  if (!open) threads.value = { rows: [], windowMs: 300, windows: 0 };
});

async function pollThreads(): Promise<void> {
  if (!threadsOpen.value || threadPolling) return;
  threadPolling = true;
  try {
    const next = await window.ensemble.readEmbeddedThreads(props.tabId);
    if (!alive) return;
    threads.value = next;
  } catch {
    // Same as the metric poll: a page that went away reports nothing.
  } finally {
    threadPolling = false;
  }
}

let frame: number | undefined;
let pollTimer: ReturnType<typeof setTimeout> | undefined;

function stepCamera(): void {
  if (!alive) return;
  const latest = history.value[history.value.length - 1];
  camera.value = perfCamera(
    perfClock(latest, Date.now()),
    baseT.value,
    windowMs.value,
    CHART_WIDTH,
  );
  frame = requestAnimationFrame(stepCamera);
}

/**
 * Polls both sources once per turn.
 *
 * The metric poll runs at the sampling rate; the thread poll runs slower
 * because its data only changes once per trace window (2s), and asking five
 * times a second would spend IPC on a value that cannot have moved.
 */
const THREAD_POLL_DIVISOR = 4;
let pollCount = 0;

function schedulePoll(): void {
  if (!alive) return;
  pollTimer = setTimeout(() => {
    void poll();
    pollCount += 1;
    if (pollCount % THREAD_POLL_DIVISOR === 0) void pollThreads();
    schedulePoll();
  }, intervalMs.value);
}

onMounted(() => {
  void poll();
  schedulePoll();
  frame = requestAnimationFrame(stepCamera);
});

onBeforeUnmount(() => {
  alive = false;
  if (pollTimer) clearTimeout(pollTimer);
  if (frame !== undefined) cancelAnimationFrame(frame);
  // 面板关掉就等于「没人看了」，采样器必须停——留着它等于让一个看不见的
  // 面板常驻持有调试会话。
  if (threadsOpen.value) {
    void window.ensemble.setEmbeddedThreadSampling(props.tabId, false).catch(() => undefined);
  }
});

// --- formatting -----------------------------------------------------------

const latest = computed(() => history.value[history.value.length - 1]);

function valueOf(metric: PerfMetric, sample = latest.value): string {
  if (!sample) return "—";
  switch (metric) {
    case "heap":
      return formatBytes(sample.heap);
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
 * 刻度需要的是数值，所以这个函数留在组件里而不是搬进 shared。
 */
function peakValueOf(metric: PerfMetric): number {
  let peak = 0;
  for (const sample of history.value) {
    if (sample.warmup && PERCENT_METRICS.has(metric)) continue;
    if (sample[metric] > peak) peak = sample[metric];
  }
  return peak;
}

const METRIC_LABELS: Record<PerfMetric, string> = {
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
 * 直接对比；结构类用蓝色，与耗时区分开。线程行按进程取色，见 `threadColor`。
 */
const METRIC_COLORS: Record<PerfMetric, string> = {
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

function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const power = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** power).toFixed(power === 0 ? 0 : 1)} ${units[power]}`;
}

const axisState = ref<Record<string, number>>({});

function axisFor(metric: PerfMetric): number {
  if (PERCENT_METRICS.has(metric)) return 100;
  return axisState.value[metric] ?? perfAxisMax(peakValueOf(metric));
}

const AXIS_DROP_MS = 2_000;
const lastAxisDrop = new Map<string, number>();

function refreshAxes(): void {
  const now = Date.now();
  const next = { ...axisState.value };
  let changed = false;
  for (const metric of PERF_METRICS) {
    if (PERCENT_METRICS.has(metric)) continue;
    const needed = perfAxisMax(peakValueOf(metric));
    const current = next[metric];
    if (current === undefined || needed > current) {
      next[metric] = needed;
      lastAxisDrop.set(metric, now);
      changed = changed || current !== needed;
    } else if (needed < current && now - (lastAxisDrop.get(metric) ?? 0) >= AXIS_DROP_MS) {
      next[metric] = needed;
      lastAxisDrop.set(metric, now);
      changed = true;
    }
  }
  if (changed) axisState.value = next;
}

const CHART_WIDTH = 100;
const CHART_HEIGHT = 40;

interface Lane {
  ticks: [string, string, string];
  line: string;
  area: string;
}

const lanes = computed<Record<PerfMetric, Lane>>(() => {
  const result = {} as Record<PerfMetric, Lane>;
  for (const metric of PERF_METRICS) {
    const top = axisFor(metric);
    const points = perfSparkPoints(
      history.value,
      metric,
      CHART_WIDTH,
      CHART_HEIGHT,
      top,
      windowMs.value,
      { origin: baseT.value, extendRight: true },
    );
    result[metric] = {
      ticks: [
        perfAxisLabel(metric, top),
        perfAxisLabel(metric, top / 2),
        perfAxisLabel(metric, 0),
      ],
      line: perfPolyline(points),
      area: perfArea(points, CHART_HEIGHT),
    };
  }
  return result;
});

/**
 * Thread lanes, keyed by thread name.
 *
 * Percent on a fixed 0–100 scale, same as the CPU metrics: a worker at 3% must
 * look like 3%, not fill its lane because it happens to be the busiest thread.
 * The thread history is its own series with its own timestamps (one point per
 * trace window), so it gets its own path builder rather than `perfSparkPoints`,
 * which expects `PerfSample[]`.
 */
const threadLanes = computed<Record<string, Lane>>(() => {
  const result: Record<string, Lane> = {};
  const snapshot = threads.value;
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
});

/** Thread rows grouped by process, so "the renderer" reads as one block. */
const threadGroups = computed(() => {
  const groups: Array<{ key: string; rows: typeof threads.value.rows }> = [];
  const order = ["renderer", "worker", "gpu", "browser", "other"] as const;
  for (const process of order) {
    const rows = threads.value.rows.filter((row) => row.process === process);
    if (rows.length > 0) groups.push({ key: process, rows });
  }
  return groups;
});

function threadColor(process: string): string {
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
</script>

<template>
  <div class="perf-panel" data-perf-panel>
    <div class="perf-inner">
      <div class="perf-head">
        <span class="perf-title">{{ t("app.perfTitle") }}</span>
        <span class="perf-controls">
          <span class="perf-knob" :title="t('app.perfWindowSetting')">
            <SelectField
              compact
              :model-value="String(windowMs)"
              :options="WINDOW_OPTIONS"
              :aria-label="t('app.perfWindowSetting')"
              data-perf-window
              @update:model-value="setWindow"
            />
          </span>
          <span class="perf-knob" :title="t('app.perfIntervalSetting')">
            <SelectField
              compact
              :model-value="String(intervalMs)"
              :options="INTERVAL_OPTIONS"
              :aria-label="t('app.perfIntervalSetting')"
              data-perf-interval
              @update:model-value="applySampleInterval"
            />
          </span>
        </span>
      </div>

      <!--
        左列表 / 右曲线。

        两侧共用同一行高与行序：`display: contents` 让每一行成为网格的参与者，
        于是第 n 行的名字必然与第 n 条曲线对齐。用 JS 量高度再对齐会随字体缩放
        漂移，而且每次采样都要重算。
      -->
      <div class="perf-grid" :class="{ empty: shownCount === 0 }">
        <div class="perf-grid-list">
          <button
            v-for="metric in PERF_METRICS"
            :key="metric"
            type="button"
            class="perf-grid-row name-row"
            :class="{ off: !isShown(metric) }"
            :data-perf-metric="metric"
            :style="{ '--spark': METRIC_COLORS[metric] }"
            :title="isShown(metric) ? t('app.perfHide') : t('app.perfShow')"
            @click="toggle(metric)"
          >
            <span class="metric-check" :class="{ on: isShown(metric) }"></span>
            <span class="metric-name">{{ t(METRIC_LABELS[metric]) }}</span>
            <span class="metric-value mono" :data-perf-value="metric">{{ valueOf(metric) }}</span>
          </button>

          <button
            v-if="threads.rows.length === 0"
            type="button"
            class="perf-grid-row name-row thread-toggle"
            :class="{ open: threadsOpen }"
            data-perf-threads
            @click="threadsOpen = !threadsOpen"
          >
            <span class="metric-check" :class="{ on: threadsOpen }"></span>
            <span class="metric-name">{{ t("app.perfThreads") }}</span>
          </button>

          <template v-else>
            <button
              type="button"
              class="perf-grid-row name-row thread-toggle"
              :class="{ open: threadsOpen }"
              data-perf-threads
              @click="threadsOpen = !threadsOpen"
            >
              <span class="metric-check on"></span>
              <span class="metric-name">{{ t("app.perfThreads") }}</span>
            </button>
            <div v-for="group in threadGroups" :key="group.key" class="thread-group">
              <div
                v-for="row in group.rows"
                :key="row.name"
                class="perf-grid-row name-row thread-row"
                :class="{ idle: row.idleWindows > 0, fixed: row.housekeeping }"
                :data-perf-thread="row.name"
                :style="{ '--spark': threadColor(row.process) }"
              >
                <span class="metric-check on"></span>
                <span class="metric-name" :title="row.name">{{ row.label }}</span>
                <span class="metric-value mono">{{ row.percent.toFixed(1) }}%</span>
              </div>
            </div>
          </template>
        </div>

        <div class="perf-grid-charts">
          <div
            v-for="metric in PERF_METRICS"
            :key="metric"
            class="perf-grid-row chart-row"
            :class="{ off: !isShown(metric) }"
            :style="{ '--spark': METRIC_COLORS[metric] }"
            :data-perf-chart="metric"
          >
            <span v-if="isShown(metric)" class="metric-chart">
              <svg
                class="metric-spark"
                :viewBox="`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <line
                  x1="0"
                  :y1="CHART_HEIGHT / 2"
                  :x2="CHART_WIDTH"
                  :y2="CHART_HEIGHT / 2"
                  class="spark-grid dashed"
                />
                <g class="spark-scroll" :transform="`translate(${-camera} 0)`">
                  <path :d="lanes[metric].area" class="spark-area" />
                  <path :d="lanes[metric].line" class="spark-line" />
                </g>
              </svg>
              <span
                v-for="(tick, index) in lanes[metric].ticks.slice(0, 2)"
                :key="index"
                class="chart-tick mono"
                :class="`at-${index}`"
              >{{ tick }}</span>
            </span>
          </div>

          <div
            v-if="threads.rows.length === 0"
            class="perf-grid-row chart-row thread-chart-row"
            :class="{ open: threadsOpen }"
          >
            <span v-if="threadsOpen" class="perf-hint">{{ t("app.perfThreadsHint") }}</span>
          </div>

          <template v-else>
            <div class="perf-grid-row chart-row thread-chart-row"></div>
            <div v-for="group in threadGroups" :key="group.key" class="thread-group">
              <div
                v-for="row in group.rows"
                :key="row.name"
                class="perf-grid-row chart-row"
                :class="{ idle: row.idleWindows > 0, fixed: row.housekeeping }"
                :style="{ '--spark': threadColor(row.process) }"
              >
                <span class="metric-chart">
                  <svg
                    class="metric-spark"
                    :viewBox="`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <line
                      x1="0"
                      :y1="CHART_HEIGHT / 2"
                      :x2="CHART_WIDTH"
                      :y2="CHART_HEIGHT / 2"
                      class="spark-grid dashed"
                    />
                    <g v-if="threadLanes[row.name]">
                      <path :d="threadLanes[row.name]!.area" class="spark-area" />
                      <path :d="threadLanes[row.name]!.line" class="spark-line" />
                    </g>
                  </svg>
                  <span class="chart-tick mono at-0">100%</span>
                  <span class="chart-tick mono at-1">50%</span>
                </span>
              </div>
            </div>
          </template>
        </div>
      </div>

      <p v-if="history.length < 2" class="perf-hint status">{{ t("app.perfCollecting") }}</p>
    </div>
  </div>
</template>

<style scoped>
.perf-panel {
  height: 100%;
  min-height: 0;
  background: var(--surface);
  container-type: inline-size;
  /*
   * 行分隔线的颜色。
   *
   * 比 `--line` 亮一档：`--line` 是给表格、卡片的边用的，压在深色曲线上
   * 几乎看不见，而这条线是这个面板唯一的分隔手段。比 `--faint` 暗一档：
   * 刻度文字与次要标注用它，分隔线不该和它们争注意力。
   */
  --perf-rule: color-mix(in srgb, var(--faint) 42%, var(--line));
}

.perf-inner {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  padding: 10px 12px;
  font-size: 11.5px;
  color: var(--text-secondary);
}

.perf-head {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
  padding: 0 2px 8px;
  border-bottom: 1px solid var(--line-soft);
}

.perf-title {
  font-size: 10.5px;
  font-weight: 500;
  color: var(--text);
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.perf-controls {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: 1 1 auto;
  justify-content: flex-end;
  min-width: 0;
}

.perf-knob {
  flex: 0 0 auto;
}

/*
 * 两列网格。
 *
 * 左列宽度按内容定：最长名字「JS 事件监听器」「其他线程 CPU」约 80px + 勾选框 +
 * 一列数值 38px + 间距 ≈ 150px，再留一点余量。
 */
.perf-grid {
  display: grid;
  grid-template-columns: minmax(150px, 172px) minmax(0, 1fr);
  grid-template-rows: auto;
  flex: 1 1 auto;
  min-height: 0;
  /* 列间不留 gap：分隔线要一路贯穿到曲线列的右缘，中间任何缝隙都会把它截断。
     列之间的视觉间隔由左列的 padding-right 提供（见 `.perf-grid-list`）。 */
  gap: 0;
  padding-top: 6px;
  overflow-y: auto;
  overflow-x: hidden;
}

.perf-grid-list,
.perf-grid-charts {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

/* 左列是定宽的：任何一行算出更宽的 max-content，都只能在这里被裁掉，
   不能溢进右侧曲线区压住刻度。 */
.perf-grid-list {
  overflow: hidden;
}

/* `.thread-group` 只是分组容器：`display: contents` 让里面的行直接成为列的
   参与者，行序与右侧严格一致。 */
.thread-group {
  display: contents;
}

/*
 * 每一行由一条横线分隔，那条线同时是上一行的 0 轴与下一行的 100% 轴。
 *
 * 行高 47 = 1px 上边框 + 46px 内容。图表画在内容区里并从 0% 铺到 100%，
 * 所以相邻两行的分界正好落在两条曲线的端点上——不需要在 SVG 里再各画一条
 * 顶线和底线（旧做法的两条线挤在行间 2px 里，看起来像一根脏边）。
 *
 * 线色比 `--line` 亮一档：`--line`（#363c44）只在表格分隔线上够看，压在
 * 这片深色曲线上几乎消失。`--rule` 是本面板自己的分隔色，只在这两处用。
 * 高度的定义只有这一处，两列靠它对齐。
 */
.perf-grid-row {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 47px;
  min-width: 0;
  flex: none;
  border-top: 1px solid var(--perf-rule);
}

.name-row {
  padding: 0 4px;
  /* 右内边距是两列之间唯一的间隔（网格 gap 为 0，让分割线一路贯通）。
     加在行上而不是列容器上：行才是画那条线的盒子。 */
  padding-right: 14px;
  /* 只清掉左/右/下三条边框：上边框是行分割线，来自 `.perf-grid-row`，
     写下 `border: none` 会把它一起清掉——左列就只剩右侧有横线。 */
  border-right: none;
  border-bottom: none;
  border-left: none;
  border-radius: 0;
  background: transparent;
  color: var(--text-secondary);
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}

.name-row:hover {
  background: var(--hover, color-mix(in srgb, var(--text) 6%, transparent));
  color: var(--text);
}

.name-row.off {
  opacity: 0.42;
}

/* 线程行不可勾选（它们始终可见），所以不给指针与 hover 反馈。 */
.thread-row,
.thread-toggle {
  cursor: default;
}

.thread-row.idle {
  opacity: 0.5;
}

/* 固定开销的线程（GPU 垂直同步等）：数值是真的，但不回答「这个页面哪里慢」。
   淡化到能看见、不抢注意力的程度。 */
.thread-row.fixed {
  opacity: 0.55;
}

.thread-toggle {
  margin-top: 2px;
  /* 组标题不加色块：它不画曲线，涂成某条线的颜色会暗示它属于那条线。 */
  --spark: var(--muted);
  color: var(--muted);
}

.metric-check {
  width: 9px;
  height: 9px;
  flex: none;
  border: 1px solid var(--line);
  border-radius: 2px;
}

/* 勾选框的填充色取 `--spark`；线程行必须自己也设上，否则动态行画出一个
   空方框——看起来像「没勾选」，而线程本来是始终可见的。 */
.metric-check.on {
  border-color: var(--spark, var(--muted));
  background: var(--spark, var(--muted));
}

/*
 * 名字可以收缩，但只在放不下时收缩。
 *
 * `flex-basis: auto` 让短名字占满剩余宽度，没有截断；长线程名（如未映射的
 * Chromium 内部线程）放不下时收缩成省略号，而不是撑破左列——`flex-shrink: 0`
 * 会让名字按 max-content 排版，把数值列挤进右侧曲线区，与刻度重叠。
 */
.metric-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 数值是右对齐的等宽数字，所以同一列的数字必然对齐——这是「看上去整齐」的
   全部来源，不需要额外对齐代码。 */
/* 数值取这条线自己的颜色：一眼就能把数字和曲线对起来，不用读名字。
   线程行同样走 `--spark`（按进程取色）。 */
.metric-value {
  flex: 0 0 auto;
  min-width: 38px;
  text-align: right;
  color: var(--spark, var(--text));
  font-size: 11px;
}

.chart-row {
  /* 图表占满行的内容区：曲线的 100% 与 0% 各落在一条行分割线上。 */
  padding: 0;
}

.metric-chart {
  position: relative;
  display: block;
  width: 100%;
  height: 46px;
  min-width: 0;
  padding-left: 34px;
}

.metric-spark {
  display: block;
  width: 100%;
  height: 100%;
  overflow: hidden;
}

/*
 * 只标上界与中点。
 *
 * 0 不标：每行底部那条分割线就是它的 0 轴，同时也是下一行的 100% 轴。
 * 相邻两行若各标一次（上一行的 0%、下一行的 100%），两个数字会挤在同一条
 * 线两侧，读起来像一串连在一起的百分数。
 */
.chart-tick {
  position: absolute;
  left: 0;
  width: 30px;
  font-size: 9px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  text-align: right;
  color: var(--muted);
  pointer-events: none;
}

.chart-tick.at-0 {
  top: 0;
}

.chart-tick.at-1 {
  top: 50%;
  transform: translateY(-50%);
}

.spark-grid {
  stroke: var(--faint);
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
  opacity: 0.6;
}

.spark-grid.dashed {
  stroke: var(--line-soft);
  stroke-dasharray: 2 3;
  opacity: 0.9;
}

.spark-line {
  fill: none;
  stroke: var(--spark);
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
}

.spark-area {
  fill: var(--spark);
  opacity: 0.16;
  stroke: none;
}

.perf-hint {
  margin: 6px 4px 0;
  font-size: 10.5px;
  color: var(--faint);
}

.perf-hint.status {
  flex: none;
}

.thread-chart-row {
  color: var(--faint);
}

.thread-chart-row .perf-hint {
  margin: 0;
}
</style>
