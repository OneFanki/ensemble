<script setup lang="ts">
import type { EmbeddedDevice, EmbeddedTab, StageRect } from "@shared/embedded";
import { EMBEDDED_DEVTOOLS_GRIP, EMBEDDED_DEVTOOLS_HEAD } from "@shared/embedded";
import { Activity, Bug, Smartphone, X } from "lucide-vue-next";
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useEmbeddedStore } from "../../stores/embedded";
import { useWorkspaceStore } from "../../stores/workspace";
import DevicePanel from "../DevicePanel.vue";
import PerformancePanel from "../PerformancePanel.vue";
import { applyEmbeddedDevice, applyEmbeddedViewport } from "./browserActions";

const props = defineProps<{
  activeTab: EmbeddedTab | undefined;
  stageWidth: number;
  stageHeight: number;
}>();

const store = useEmbeddedStore();
const workspace = useWorkspaceStore();
const { t } = useI18n();

/**
 * Pages with a docked DevTools panel: the seam its handle sits in, and the band
 * across its top where the app's own close button lives.
 *
 * The panel is a native surface laid out by main, so this only draws the seam and
 * the band. The arithmetic has to match `placeDevTools` in the main process pixel
 * for pixel or the handle lands beside the gap it is supposed to fill — both
 * sides read `EMBEDDED_DEVTOOLS_GRIP` / `EMBEDDED_DEVTOOLS_HEAD` and round the
 * same way.
 */
const devtoolsPanels = computed(() => {
  const stages: Array<{
    id: string;
    tabId: string;
    rect: StageRect;
    width: number;
    tab: "front-end" | "device" | "performance";
    page: EmbeddedTab;
  }> = [];
  const page = props.activeTab;
  if (!page?.devtoolsOpen || page.devtoolsWidth === undefined) return [];
  const rect = { x: 0, y: 0, width: props.stageWidth, height: Math.max(1, props.stageHeight) };
  stages.push({
    id: page.id,
    tabId: page.id,
    rect,
    width: page.devtoolsWidth,
    tab: page.devtoolsTab ?? "front-end",
    page,
  });
  return stages.map((entry) => {
    /*
     * Split the cell, then let the page fit into what is left.
     *
     * Splitting the page's fitted box instead made the panel's width depend on
     * the page's aspect ratio: a 393×852 device fits as a tall narrow box, and
     * 42% of that is about 150px — the panel collapsed the moment a phone was
     * chosen. The panel's share belongs to the cell; the page is fitted inside
     * the remainder by the main process.
     */
    const split = Math.round(entry.rect.width * (1 - entry.width));
    const left = Math.max(1, split - Math.round(EMBEDDED_DEVTOOLS_GRIP / 2));
    const panelX = entry.rect.x + left + EMBEDDED_DEVTOOLS_GRIP;
    const panelWidth = Math.max(1, entry.rect.width - left - EMBEDDED_DEVTOOLS_GRIP);
    return {
      key: entry.id,
      tabId: entry.tabId,
      tab: entry.tab,
      device: entry.page.device,
      viewport: entry.page.viewport,
      viewportOverride: entry.page.viewportOverride,
      /*
       * A narrow panel keeps only the tab icons.
       *
       * Three Chinese labels need about 240px; below that the third tab slid
       * under the close button and became unclickable. The width is already
       * known here, so this is decided per panel rather than by a container
       * query the absolutely positioned strip cannot host.
       */
      compact: panelWidth < 240,
      grip: {
        left: entry.rect.x + left,
        top: entry.rect.y,
        width: EMBEDDED_DEVTOOLS_GRIP,
        height: entry.rect.height,
      },
      head: {
        left: panelX,
        top: entry.rect.y,
        width: panelWidth,
        height: EMBEDDED_DEVTOOLS_HEAD,
      },
      /*
       * Our own panels fill everything below the strip.
       *
       * They are HTML, so unlike the native front-end they could be drawn
       * anywhere; keeping them inside the same rectangle as the front-end means
       * switching tabs never moves the split or changes what the page thinks its
       * size is.
       */
      body: {
        left: panelX,
        top: entry.rect.y + EMBEDDED_DEVTOOLS_HEAD,
        width: panelWidth,
        height: Math.max(1, entry.rect.height - EMBEDDED_DEVTOOLS_HEAD),
      },
    };
  });
});

const devtoolsGrips = computed(() =>
  devtoolsPanels.value.map((panel) => ({ key: panel.key, tabId: panel.tabId, ...panel.grip })),
);

/**
 * The panel's tabs, in display order.
 *
 * The native front-end first because that is what the panel has always been
 * known for; the two we own come after, so a person who only ever opens DevTools
 * sees no change at all.
 */
const DEVTOOLS_TABS = [
  { id: "front-end" as const, icon: Bug, labelKey: "app.devtoolsTabFrontEnd" },
  { id: "device" as const, icon: Smartphone, labelKey: "app.devtoolsTabDevice" },
  { id: "performance" as const, icon: Activity, labelKey: "app.devtoolsTabPerformance" },
];

function showDevtoolsTab(tabId: string, tab: "front-end" | "device" | "performance"): void {
  void window.ensemble.showEmbeddedDevtoolsTab(tabId, tab);
}

function closeDevTools(tabId: string): void {
  void window.ensemble.closeEmbeddedDevTools(tabId);
}

async function setDevice(tabId: string, device: EmbeddedDevice | null): Promise<void> {
  await applyEmbeddedDevice(tabId, device, (msg, tone) => workspace.notify(msg, tone));
}

async function setViewport(
  tabId: string,
  mode: { width: number; height: number } | "adaptive" | "inherit",
): Promise<void> {
  await applyEmbeddedViewport(tabId, mode, (msg, tone) => workspace.notify(msg, tone));
}

function startDevToolsResize(tabId: string, event: PointerEvent): void {
  event.preventDefault();
  event.stopPropagation();
  // Same shield as the stage dividers: the first move lands over one of the two
  // native surfaces, which would otherwise take the pointer and freeze the grip.
  store.holdPointer();
  void window.ensemble.resizeEmbeddedDevTools(tabId);
  const stop = (): void => {
    window.removeEventListener("pointerup", stop);
    store.releasePointer();
    void window.ensemble.endEmbeddedDevToolsResize();
  };
  window.addEventListener("pointerup", stop, { once: true });
}
</script>

<template>
  <!-- The seam between a page and its docked DevTools panel. Both sides are
       native surfaces, so only a real gap between them leaves anywhere for
       this to be seen and grabbed. -->
  <div
    v-for="grip in devtoolsGrips"
    :key="`devtools-grip-${grip.key}`"
    class="devtools-grip"
    :style="{
      left: `${grip.left}px`,
      top: `${grip.top}px`,
      width: `${grip.width}px`,
      height: `${grip.height}px`,
    }"
    @pointerdown="startDevToolsResize(grip.tabId, $event)"
  ></div>

  <!--
    The strip above a docked panel. The panel is a native surface, so the
    close button cannot be drawn on top of it — it lives here instead, in the
    26px the panel gives up at its top (see `EMBEDDED_DEVTOOLS_HEAD`).
  -->
  <div
    v-for="panel in devtoolsPanels"
    :key="`devtools-head-${panel.key}`"
    class="devtools-head"
    :style="{
      left: `${panel.head.left}px`,
      top: `${panel.head.top}px`,
      width: `${panel.head.width}px`,
      height: `${panel.head.height}px`,
    }"
  >
    <!--
      Three tabs, one rectangle.

      The native front-end is a WebContentsView, so when one of our own
      panels is showing it has to be parked off screen entirely — two owners
      of one rect would fight, and the native one always wins. Switching is
      therefore "which surface owns this rectangle", not "which layer is on
      top".
    -->
    <div class="devtools-tabs" role="tablist">
      <button
        v-for="entry in DEVTOOLS_TABS"
        :key="entry.id"
        type="button"
        role="tab"
        class="devtools-tab"
        :class="{ active: panel.tab === entry.id, compact: panel.compact }"
        :aria-selected="panel.tab === entry.id"
        :aria-label="panel.compact ? t(entry.labelKey) : undefined"
        v-tooltip="panel.compact ? t(entry.labelKey) : undefined"
        :data-devtools-tab="entry.id"
        @click="showDevtoolsTab(panel.tabId, entry.id)"
      >
        <component :is="entry.icon" :size="11" />
        <span v-if="!panel.compact">{{ t(entry.labelKey) }}</span>
      </button>
    </div>
    <button
      type="button"
      class="devtools-head-close"
      :aria-label="t('app.browserDevToolsClose')"
      v-tooltip="t('app.browserDevToolsClose')"
      :data-devtools-close="panel.tabId"
      @click="closeDevTools(panel.tabId)"
    >
      <X :size="12" />
    </button>
  </div>

  <!-- Our own panel bodies. Only one is mounted per page, and only when
       that page's tab is the one showing. -->
  <template v-for="panel in devtoolsPanels" :key="`devtools-body-${panel.key}`">
    <div
      v-if="panel.tab !== 'front-end'"
      class="devtools-body"
      :style="{
        left: `${panel.body.left}px`,
        top: `${panel.body.top}px`,
        width: `${panel.body.width}px`,
        height: `${panel.body.height}px`,
      }"
    >
      <DevicePanel
        v-if="panel.tab === 'device'"
        :device="panel.device"
        :viewport="panel.viewport ?? null"
        :viewport-override="panel.viewportOverride"
        @device="setDevice(panel.tabId, $event)"
        @viewport="setViewport(panel.tabId, $event)"
      />
      <PerformancePanel v-else-if="panel.tab === 'performance'" :tab-id="panel.tabId" />
    </div>
  </template>
</template>

<style scoped>
/*
 * The page ↔ DevTools seam.
 *
 * Wider hit area than it looks: the visible line is drawn by `::before` in the
 * middle of the gap, while the element itself fills the gap. A 7px target is
 * hard to hit on a fast move, and the two neighbours are native surfaces that
 * will keep the pointer if it slips off — so the element is the whole gutter and
 * the line is only what marks it.
 */
.devtools-grip {
  position: absolute;
  z-index: 2;
  cursor: col-resize;
  touch-action: none;
}

.devtools-grip::before {
  content: "";
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: 1px;
  transform: translateX(-50%);
  background: var(--line);
  transition: background var(--motion-fast) var(--ease-out);
}

.devtools-grip:hover::before,
.devtools-grip:active::before {
  background: var(--accent);
}

/*
 * The strip the app owns above a docked panel.
 *
 * It fills the 26px hole `placeDevTools` leaves at the panel's top, so it has to
 * be painted (not transparent) or the stage behind shows through the gap.
 */
.devtools-head {
  position: absolute;
  z-index: 3;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 4px 0 4px;
  box-sizing: border-box;
  background: var(--surface);
  border-bottom: 1px solid var(--line-soft);
  /* The strip is only 26px, so the tabs have to fit it exactly: no padding
     tricks, no taller hit areas — anything bigger is clipped by the panel. */
  overflow: hidden;
}

/* Tabs, not a label: this strip is now the panel's own title bar and its mode
   switch. Each tab is the whole click target. */
.devtools-tabs {
  display: flex;
  align-items: stretch;
  gap: 2px;
  min-width: 0;
  height: 100%;
}

.devtools-tab {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 8px;
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--faint);
  font-size: 10.5px;
  white-space: nowrap;
  cursor: pointer;
}

.devtools-tab:hover {
  background: var(--surface-2);
  color: var(--text-secondary);
}

/* The active tab is marked by the same bottom rule the panel body sits under,
   so the strip reads as attached to the surface below it. */
.devtools-tab.active {
  color: var(--text);
  box-shadow: inset 0 -2px 0 var(--accent-text);
}

.devtools-head-close {
  margin-left: auto;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  flex: 0 0 20px;
  border-radius: 4px;
  color: var(--faint);
}

.devtools-head-close:hover {
  background: var(--surface-3);
  color: var(--text);
}

/* Our own panel bodies, inside the same rectangle the native front-end
   occupies. HTML, so it needs an explicit layer above the guest nodes. */
.devtools-body {
  position: absolute;
  z-index: 3;
  overflow: hidden;
  background: var(--surface);
}
</style>
