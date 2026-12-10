<script setup lang="ts">
import { lastActionAtByTab } from "@shared/ai-dot";
import type { EmbeddedTab } from "@shared/embedded";
import { ChevronLeft, ChevronRight, Pin, Plus, Snowflake, Volume2, VolumeX, X } from "lucide-vue-next";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useAiDotTip } from "../../composables/aiDotTip";
import { useHorizontalStrip } from "../../composables/horizontalStrip";
import { useNowMs } from "../../composables/useNowMs";
import { useEmbeddedStore } from "../../stores/embedded";
import { useWorkspaceStore } from "../../stores/workspace";
import TabIcon from "../TabIcon.vue";

defineProps<{
  platform: string;
}>();

const emit = defineEmits<{
  openTabMenu: [page: EmbeddedTab, event: MouseEvent];
}>();

const store = useEmbeddedStore();
const workspace = useWorkspaceStore();
const { t } = useI18n();

const activeTab = computed(() => store.activeTab);

/**
 * The instance whose pages the second row lists.
 *
 * The stage is single-cell (ADR 0012): it shows one instance, and the strip
 * below the instance rail is that instance's pages — which is what a tab strip
 * means.
 */
const windowInstanceId = computed<string | null>(() => activeTab.value?.instanceId ?? null);

const windowPages = computed<EmbeddedTab[]>(() =>
  windowInstanceId.value ? store.instancePages(windowInstanceId.value) : [],
);

/** Which page the strip marks as current: the one on stage. */
const windowActivePageId = computed<string | null>(() => activeTab.value?.id ?? null);

/**
 * The sleep state a tab should show, if any.
 *
 * `sleeping` and the `never` policy are mutually exclusive in practice — setting
 * the policy wakes the page — but they are separate facts, so the badge picks
 * the live state first and the policy second.
 */
function sleepStateOf(page: EmbeddedTab): "sleeping" | "never" | undefined {
  if (page.sleeping) return "sleeping";
  return page.sleepPolicy === "never" ? "never" : undefined;
}

/**
 * The AI state a tab is drawing, if any.
 *
 * Per page, not per account: the rail answers "is the AI on this account", and a
 * tab has to answer "is it on *this page*" — an account can have three pages open
 * and only one of them being driven. The log records a tab id, so the two views
 * come from the same fact rather than from a second counter.
 *
 * No dot while idle, deliberately: a resting tab should be exactly what it was
 * before this feature existed. A permanently-present grey dot would be a second
 * favicon to read on every tab, every day, to learn nothing.
 */
const aiLastActionByTab = computed(() => lastActionAtByTab(workspace.aiActivity));
const now = useNowMs();
const aiTip = useAiDotTip();

function aiDotOf(page: EmbeddedTab): { state: "active" | "recent"; text: string; color: string } | null {
  const tip = aiTip.tipOf(aiLastActionByTab.value.get(page.id), now.value);
  return tip ? { state: tip.state, text: tip.text, color: tip.color } : null;
}

/**
 * A tab's hover label: the AI state when there is one, and the page's title.
 *
 * It replaces the native `title` rather than joining it, because the native one
 * cannot carry the dot and would have popped up underneath our own label after a
 * second's delay. The URL is the part of the old label that has nowhere else to
 * live — the address bar only shows the page in front.
 */
function tabLabelOf(page: EmbeddedTab): { text: string; dot?: string; detail: string[] } {
  const dot = aiDotOf(page);
  const detail: string[] = [];
  // 主行不是页面标题时（AI 状态行）标题才补进明细；平时标题就是主行，再列一遍
  // 等于同一个名字读两次。地址永远在明细里。
  if (dot) detail.push(store.titleOf(page));
  detail.push(page.url);
  const state = sleepStateOf(page);
  if (state) detail.push(state === "sleeping" ? t("app.tabSleeping") : t("app.tabNeverSleep"));
  if (!dot) return { text: store.titleOf(page), detail };
  return { text: dot.text, dot: dot.color, detail };
}

/** Clicking a strip tab puts that page on the stage. */
function activateWindowPage(pageId: string): void {
  void store.activate(pageId);
}

function onWindowPageDragStart(page: EmbeddedTab, event: DragEvent): void {
  store.dragTab(page.id);
  event.dataTransfer?.setData("text/plain", page.id);
  event.dataTransfer?.setData("application/x-ensemble-page", page.id);
  if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
}

function onWindowPageDragEnd(): void {
  stripDropHint.value = null;
  store.dragTab(null);
}

/**
 * Reordering inside the strip.
 *
 * The drag data is the same payload the cells read (`application/x-ensemble-page`),
 * so a drop here means "this page belongs at this spot in the instance's tab
 * order" — the same reorder the dock rows perform, arriving via the strip. Only
 * a page of the same instance qualifies: the strip lists one browser's pages, and
 * dropping a foreign page between them would splice two windows' tab lists
 * together. The edge splits at the target's midpoint — left half lands before it,
 * right half lands after.
 */
const stripDropHint = ref<{ tabId: string; edge: "before" | "after" } | null>(null);

function onStripTabDragOver(page: EmbeddedTab, event: DragEvent): void {
  const dragId = store.draggingTabId;
  const dragPage = dragId ? store.tabs.find((tab) => tab.id === dragId) : undefined;
  if (!dragPage || dragPage.instanceId !== page.instanceId || dragId === page.id) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const edge: "before" | "after" = event.clientX - rect.left < rect.width / 2 ? "before" : "after";
  stripDropHint.value = { tabId: page.id, edge };
}

function onStripTabDragLeave(page: EmbeddedTab): void {
  if (stripDropHint.value?.tabId === page.id) stripDropHint.value = null;
}

/** Insertion marker on the edge the drop would land on; only while a drag is live. */
function stripDropClass(page: EmbeddedTab): Record<string, boolean> {
  const hint = stripDropHint.value;
  if (!store.draggingTabId || !hint || hint.tabId !== page.id) return {};
  return { [`drop-${hint.edge}`]: true };
}

async function onStripTabDrop(page: EmbeddedTab, event: DragEvent): Promise<void> {
  event.preventDefault();
  const dragId = store.draggingTabId;
  const hint = stripDropHint.value;
  stripDropHint.value = null;
  store.dragTab(null);
  if (!dragId || dragId === page.id || !hint || hint.tabId !== page.id) return;
  // Copied into a fresh literal like the dock's drop does: the IPC argument must
  // be plain data whatever the ref was holding.
  await store.dropTab(dragId, { kind: "tab", tabId: page.id, edge: hint.edge });
}

/**
 * Middle-click closes, the way every browser does it.
 *
 * Chromium starts an autoscroll on a middle press, so the mousedown is answered
 * here with `preventDefault`; the close itself happens on `auxclick`, which a
 * middle release fires and a plain left click does not.
 */
function onWindowPageMouseDown(event: MouseEvent): void {
  if (event.button === 1) event.preventDefault();
}

function onWindowPageAuxClick(page: EmbeddedTab, event: MouseEvent): void {
  if (event.button !== 1) return;
  event.preventDefault();
  store.closeTab(page.id, { keepInstance: true });
}

/**
 * The strip's "+": another page in the same instance, asked as which account.
 *
 * With no page open there is no instance to grow, which made this a button that
 * did nothing at the exact moment it was the only page control on screen. It
 * falls back to a fresh loose tab — the same thing the toolbar's "+" does.
 */
function addWindowPage(): void {
  if (windowInstanceId.value) void store.openTabInInstance(windowInstanceId.value);
  else void store.openLooseTab();
}

/**
 * The strip's horizontal-scroll kit: wheel turns into horizontal glide, and the
 * two edge chevrons show only while that side still has content. The scrollbar
 * itself never appears — see the composable for why these two are the scrollbar's
 * replacements rather than decorations on top of it.
 */
const strip = useHorizontalStrip();
</script>

<template>
  <div class="tabstrip" :data-platform="platform">
    <!--
      定位容器：两端箭头钉在标签列表的可视边缘（该方向没有内容时不渲染），
      滚动条不出现，「还有更多」由箭头表达。列表本体按实例 key 整棵替换。
    -->
    <div class="tabs-wrap">
      <div
        :key="windowInstanceId ?? 'none'"
        :ref="strip.scroller"
        class="tabs"
        role="tablist"
        :aria-label="t('app.browserTabs')"
        @wheel="strip.onWheel"
        @scroll.passive="strip.onScroll"
      >
        <TransitionGroup name="tab">
          <button
            v-for="page in windowPages"
            :key="page.id"
            type="button"
            role="tab"
            class="tab"
            :class="{ active: page.id === windowActivePageId, ...stripDropClass(page) }"
            :aria-selected="page.id === windowActivePageId"
            :data-tab-id="page.id"
            :data-sleep="sleepStateOf(page)"
            draggable="true"
            v-tooltip="tabLabelOf(page)"
            @click="activateWindowPage(page.id)"
            @mousedown="onWindowPageMouseDown"
            @auxclick="onWindowPageAuxClick(page, $event)"
            @dragstart="onWindowPageDragStart(page, $event)"
            @dragend="onWindowPageDragEnd"
            @dragover="onStripTabDragOver(page, $event)"
            @dragleave="onStripTabDragLeave(page)"
            @drop="onStripTabDrop(page, $event)"
            @contextmenu.prevent.stop="emit('openTabMenu', page, $event)"
          >
            <!-- One icon slot, three states: loading, asleep, or the site. The
                 spinner used to replace the close button, which left a loading
                 tab with no way to close it and moved the close when it
                 finished. -->
            <span class="tab-fav">
              <span
                v-if="page.loading"
                class="tab-loading"
                :aria-label="t('app.browserLoading')"
              ></span>
              <Snowflake
                v-else-if="page.sleeping"
                :size="12"
                class="tab-sleep"
                :aria-label="t('app.tabSleeping')"
              />
              <TabIcon v-else :src="page.favicon" :size="13" />
            </span>
            <span class="tab-label">{{ store.titleOf(page) }}</span>
            <Pin
              v-if="!page.sleeping && page.sleepPolicy === 'never'"
              :size="10"
              class="tab-keep"
              :aria-label="t('app.tabNeverSleep')"
            />
            <!-- 只有出过声的页面才有声音状态可言：从未出声的页面不显示任何
                 图标，出过声的按当前是否静音显示，静音页保留控件以便解除。 -->
            <span
              v-if="page.everAudible"
              class="tab-audio"
              :class="{ muted: page.muted }"
              role="button"
              tabindex="0"
              :data-audio="page.muted ? 'muted' : 'audible'"
              :aria-label="page.muted ? t('app.tabUnmute') : t('app.tabMute')"
              v-tooltip="page.muted ? t('app.tabUnmute') : t('app.tabMute')"
              @click.stop="void store.setMuted(page.id, !page.muted)"
              @keydown.enter.stop="void store.setMuted(page.id, !page.muted)"
              @keydown.space.prevent.stop="void store.setMuted(page.id, !page.muted)"
            >
              <VolumeX v-if="page.muted" :size="11" />
              <Volume2 v-else :size="11" />
            </span>
            <!--
              The AI state, on the tab it belongs to.

              Per page, not per account: an account can have three pages open and
              only one of them being driven, and this dot answers "is it on *this*
              page". No dot at rest — a permanently-present grey one would be a
              second favicon to read on every tab, every day, to learn nothing.
            -->
            <span
              v-if="aiDotOf(page)"
              class="tab-ai-dot"
              :class="aiDotOf(page)!.state"
              :data-tab-ai-dot="aiDotOf(page)!.state"
            ></span>
            <!-- Always rendered. A close affordance that exists only on the
                 current tab turns "close these four" into four hover round
                 trips; the resting state is quiet enough not to compete. -->
            <span
              class="tab-close"
              role="button"
              tabindex="0"
              :aria-label="t('app.browserCloseTab')"
              :data-close-tab="page.id"
              @click.stop="store.closeTab(page.id, { keepInstance: true })"
              @keydown.enter.stop="store.closeTab(page.id, { keepInstance: true })"
              @keydown.space.prevent.stop="store.closeTab(page.id, { keepInstance: true })"
            >
              <X :size="10" />
            </span>
          </button>
        </TransitionGroup>
      </div>

      <!-- 两端箭头：该方向没有内容时不渲染。 -->
      <button
        v-if="strip.canLeft.value"
        type="button"
        class="strip-nudge left"
        :aria-label="t('app.stripNudgeLeft')"
        v-tooltip="t('app.stripNudgeLeft')"
        @click="strip.nudge(-1)"
      >
        <ChevronLeft :size="12" />
      </button>
      <button
        v-if="strip.canRight.value"
        type="button"
        class="strip-nudge right"
        :aria-label="t('app.stripNudgeRight')"
        v-tooltip="t('app.stripNudgeRight')"
        @click="strip.nudge(1)"
      >
        <ChevronRight :size="12" />
      </button>
    </div>
    <button
      type="button"
      class="strip-add"
      :aria-label="t('app.browserNewTabHere')"
      v-tooltip="t('app.browserNewTabHere')"
      @click="addWindowPage"
    >
      <Plus :size="14" />
    </button>
    <div class="strip-drag drag-region"></div>
  </div>
</template>

<style scoped>
/* ---------------------------------------------------------------------------
 * Tab strip
 *
 * The window's first row, the way every browser draws it: tabs on top, the
 * address row beneath them, the page under that. The band is the frame colour
 * and the active tab is the chrome colour with no bottom edge, so the strip and
 * the address row read as one surface.
 *
 * Because this row meets the window's top-right corner, *it* reserves the
 * caption band — the native buttons are painted over the client area there.
 * Exactly one row reserves it; when both this and the address row did, the
 * address row's share became a dead gap on its right.
 * ------------------------------------------------------------------------ */
.tabstrip {
  flex: 1 1 auto;
  display: flex;
  align-items: flex-end;
  gap: 2px;
  min-width: 0;
  height: 100%;
  padding-left: 6px;
  background: var(--frame);
}

.tabstrip[data-platform="win32"],
.tabstrip[data-platform="linux"] {
  padding-right: calc(var(--window-controls-width, 138px) + 6px);
}

/*
 * The tab row hugs its tabs and grows only as far as they need, so the "+"
 * sits immediately after the last tab the way every browser draws it. It was
 * `flex: 1 1 auto`, which stretched the row to the full window and left the "+"
 * floating in the middle of the strip, far from the tab it belongs to.
 * Overflowing rows still shrink: `min-width: 0` plus the tabs' own `min-width`.
 *
 * The wrapper exists for the edge chevrons: they pin to the list's visible
 * edges, which only works from outside the scroll container — inside it they
 * would scroll away with the content. The scroller itself is hidden; the
 * chevrons are what says "there is more".
 */
.tabs-wrap {
  position: relative;
  display: flex;
  align-items: flex-end;
  min-width: 0;
  flex: 0 1 auto;
  height: 100%;
}

.tabs {
  display: flex;
  align-items: flex-end;
  gap: 1px;
  min-width: 0;
  flex: 1 1 auto;
  /* Sideways, not shown. Hiding was how the strip used to "fit": once the row was
     full, every tab shrank together until the titles were three characters and
     the ones past the edge were unreachable. A scrolling row keeps every title
     whole and lets the user walk to the rest — by wheel or by the edge chevrons.
     The scrollbar itself never renders and never takes layout space. */
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  height: 100%;
}

.tabs::-webkit-scrollbar {
  display: none;
}

/*
 * The strip's edge chevrons. Their fade is painted from the strip's own frame
 * colour, so a tab sliding under one dissolves into the surface instead of
 * being cut by a hard edge.
 */
.strip-nudge {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 20px;
  display: grid;
  place-items: center;
  color: var(--faint);
  z-index: 1;
}

.strip-nudge:hover {
  color: var(--text);
}

.strip-nudge.left {
  left: 0;
  background: linear-gradient(to right, var(--frame) 45%, transparent);
}

.strip-nudge.right {
  right: 0;
  background: linear-gradient(to left, var(--frame) 45%, transparent);
}

/*
 * A tab fills the whole strip so that its top edge is the window's top edge.
 *
 * It used to be 30px inside a 34px band, bottom-aligned: the 4px of frame above
 * every tab was dead space that could not be clicked, and people who slam the
 * pointer at the top of the screen to switch tabs hit the window frame instead.
 * The maximised-window case is the one that matters — the top of the screen is
 * an infinite target, and a control that starts 4px below it throws that away.
 *
 * The radius stays: a rounded tab is what says "browser". Its corners are only
 * a few pixels, and the middle of the label — where a click lands — is inside.
 */
.tab {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 100%;
  padding: 0 6px 0 10px;
  border-radius: 7px 7px 0 0;
  min-width: 46px;
  max-width: 184px;
  /* Their own width, capped above, and never squeezed: the row scrolls when the
     tabs do not fit, so a long title must not borrow width from its neighbours. */
  flex: 0 0 auto;
  font-size: var(--fs-base);
  color: var(--text-secondary);
  white-space: nowrap;
  position: relative;
}

.tab:hover {
  background: color-mix(in srgb, var(--text) 6%, transparent);
  color: var(--text);
}

/*
 * A new tab grows from nothing instead of appearing at full width.
 *
 * Without this the strip re-lays out in one frame: the new tab materialises
 * already at its final width and every tab to its right jumps sideways. The eye
 * reads that as a flash, not as a tab being added.
 *
 * It animates `width`, not `max-width`. `max-width` only caps a box whose width
 * comes from somewhere else, and this tab's width comes from its own content —
 * so a transition on the cap changed nothing and the strip still snapped. The
 * three width-driving properties are animated together: `width` for the box,
 * `min-width` because the resting rule floors it at 46px, and the horizontal
 * padding because a zero-width tab that still carries 10px of padding pops in at
 * the wrong size for one frame.
 */
.tab-enter-active,
.tab-leave-active {
  overflow: hidden;
  transition:
    width var(--motion-base) var(--ease-out),
    min-width var(--motion-base) var(--ease-out),
    padding var(--motion-base) var(--ease-out),
    opacity var(--motion-fast) var(--ease-out);
}

.tab-enter-from,
.tab-leave-to {
  width: 0;
  min-width: 0;
  padding-left: 0;
  padding-right: 0;
  opacity: 0;
}

/* Leaving tabs stay in flow while they shrink, so the neighbours slide across
   as the space closes rather than snapping when the node is dropped. */
.tab-leave-active {
  position: relative;
}

.tab-move {
  transition: transform var(--motion-base) var(--ease-out);
}

/* Same colour as the toolbar, and deliberately no bottom border: the tab and the
   toolbar form one continuous surface. */
.tab.active {
  background: var(--chrome);
  color: var(--text);
  box-shadow: 0 -1px 0 color-mix(in srgb, var(--line) 40%, transparent);
}

/* Hairline separators between inactive neighbours, as every browser draws them. */
.tab + .tab::before {
  content: "";
  position: absolute;
  left: -1px;
  top: 9px;
  bottom: 9px;
  width: 1px;
  background: var(--line);
}

.tab:hover::before,
.tab.active::before,
.tab.active + .tab::before {
  display: none;
}

/* Where a dragged tab would land: a rule on the near edge of the tab under the
   pointer, the insertion mark every browser draws while reordering tabs. */
.tab.drop-before::after,
.tab.drop-after::after {
  content: "";
  position: absolute;
  top: 6px;
  bottom: 4px;
  width: 2px;
  border-radius: 1px;
  background: var(--accent);
}

.tab.drop-before::after {
  left: 0;
}

.tab.drop-after::after {
  right: 0;
}

.tab-fav {
  width: 14px;
  height: 14px;
  flex: 0 0 14px;
  display: grid;
  place-items: center;
  overflow: hidden;
}

.tab-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  flex: 1 1 auto;
}

/*
 * The AI state dot, on the tab it belongs to.
 *
 * Same 6px circle and same two states as the account bar's, on the tab's leading
 * edge instead of the avatar — the tab has no avatar, and the dot is being read
 * while scanning titles, so it sits where the scan starts.
 *
 * It takes layout space (a 6px column, no absolute positioning): a badge on a
 * tab's corner has nowhere to go that does not cover the favicon or the close.
 * The cost is six pixels on a tab that is being driven, which is exactly the tab
 * that has earned them.
 */
.tab-ai-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
  flex: 0 0 6px;
  pointer-events: none;
}

.tab-ai-dot.active {
  animation: ai-breathe 1.6s ease-in-out infinite;
}

.tab-ai-dot.recent {
  animation: none;
  opacity: 0.9;
}

@keyframes ai-breathe {
  0%,
  100% {
    opacity: 0.35;
    transform: scale(0.8);
  }
  50% {
    opacity: 1;
    transform: scale(1);
  }
}

/* Only present when the page is audible or muted, so it costs no width on a
   silent tab. The muted glyph stays after the sound stops: that is the only
   place to click to bring it back. */
.tab-audio {
  display: grid;
  place-items: center;
  width: 15px;
  height: 15px;
  border-radius: 4px;
  color: var(--dim);
  flex: 0 0 15px;
}

.tab-audio.muted {
  color: var(--faint);
}

.tab-audio:hover {
  background: var(--surface-3);
  color: var(--text);
}

/* Always present, quiet at rest and full strength under the pointer. The close
   used to exist only on the current tab, so closing several meant hovering each
   one on the way; a half-opacity cross is still not the loudest mark in the
   strip, and the title keeps the space it had. */
.tab-close {
  display: grid;
  place-items: center;
  width: 16px;
  height: 16px;
  border-radius: 4px;
  color: var(--faint);
  flex: 0 0 16px;
  opacity: 0.6;
}

.tab:hover .tab-close,
.tab.active .tab-close {
  opacity: 1;
}

/* The sleep state uses the favicon slot; the never-sleep pin sits beside the
   title so it is visible without hovering. */
.tab-sleep {
  color: var(--blue);
}

.tab-keep {
  flex: 0 0 auto;
  color: var(--accent-text);
}

.tab-close:hover {
  background: color-mix(in srgb, var(--red) 20%, transparent);
  color: var(--red);
}

/* In the favicon slot: the site icon is not meaningful until the page answers,
   and this keeps the close button present while it loads. */
.tab-loading {
  width: 12px;
  height: 12px;
  flex: 0 0 12px;
  border-radius: 50%;
  border: 1.5px solid color-mix(in srgb, var(--accent) 30%, transparent);
  border-top-color: var(--accent-text);
  animation: tabspin var(--motion-slow) linear infinite;
}

@keyframes tabspin {
  to {
    transform: rotate(360deg);
  }
}

/*
 * The strip's "add page" button.
 *
 * Not `.new-tab`: the new-tab *surface* is a child component whose root carries
 * that class, and a scoped parent rule reaches a child's root element. The two
 * were the same name, so this rule's 26×26 box sized the whole new-tab surface
 * into a thumbnail in the stage's corner.
 */
.strip-add {
  align-self: center;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: var(--radius);
  color: var(--muted);
  flex: 0 0 26px;
  margin: 0 2px;
}

.strip-add:hover {
  background: color-mix(in srgb, var(--text) 7%, transparent);
  color: var(--text);
}

/*
 * The empty stretch after the last tab.
 *
 * It used to be a window drag band, because the strip was the window's top
 * edge. The address row above is that band now; a second one here would let a
 * drag that starts mid-window (right above the page) move the window, which is
 * how a stray drag over a tab quietly slid the whole app.
 */
.strip-drag {
  flex: 1 1 auto;
  min-width: 12px;
  height: 100%;
}
</style>
