<script setup lang="ts">
import type { EmbeddedTab } from "@shared/embedded";
import { isBlankTab } from "@shared/embedded";
import type { Bookmark, BookmarkDraft, LoginCaptureNotice } from "@shared/types";
import type { UpdateCheckResult } from "@shared/update";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useStageGeometry } from "../composables/stageGeometry";
import { useEmbeddedStore } from "../stores/embedded";
import { useWorkspaceStore } from "../stores/workspace";
import AccountRail, { type AccountRailLayer } from "./AccountRail.vue";
import BookmarkDialog from "./BookmarkDialog.vue";
import BrowserDevtoolsOverlay from "./browser/BrowserDevtoolsOverlay.vue";
import BrowserFindBar from "./browser/BrowserFindBar.vue";
import BrowserTabMenu from "./browser/BrowserTabMenu.vue";
import BrowserTabStrip from "./browser/BrowserTabStrip.vue";
import BrowserToolbar from "./browser/BrowserToolbar.vue";
import { applyEmbeddedDevice, applyEmbeddedViewport, samePage } from "./browser/browserActions";
import NewTabPage from "./NewTabPage.vue";
import PageSizeFrame from "./PageSizeFrame.vue";
import AppButton from "./ui/AppButton.vue";

const store = useEmbeddedStore();
const workspace = useWorkspaceStore();
const { t } = useI18n();

const props = defineProps<{
  /** An HTML overlay (for example the site menu) covers the stage. */
  obscured?: boolean;
  /** Which management layer is open, if any; the shell owns the value. */
  layer?: AccountRailLayer | null;
}>();

const emit = defineEmits<{
  /**
   * Open a shell-owned page or layer; omitted means "settings".
   *
   * The second argument is the origin to scope the AI log to — the panel's
   * "查看全部" means "this site's whole log", so the page has to be told which
   * site the reader was looking at.
   */
  openConsole: [view?: "identities" | "settings" | "messages" | "ai", origin?: string];
  /** The account column asked for a management layer, or for it to close. */
  "update:layer": [layer: AccountRailLayer | null];
  /** The app menu's guide entry; the shell owns the dialog. */
  openGuide: [];
  /** A manual update check from the menu found something to install. */
  updateFound: [result: UpdateCheckResult];
  /** A message row's "save account": the shell owns the account dialog. */
  saveCapture: [notice: LoginCaptureNotice];
}>();

/**
 * The stage box in CSS pixels, kept reactive.
 *
 * Measuring lives in `useStageGeometry`, which reports the rectangle to the main
 * process: that call is the only contract with whatever draws pages inside the
 * stage, so it stays in one place rather than being spelled out here.
 */
const geometry = useStageGeometry((rect) => store.setStage(rect));
/** Template ref: `useStageGeometry` owns the measuring, so the ref comes from it. */
const stage = geometry.stage;
const stageBox = geometry.box;
const reportStage = geometry.report;

const toolbarRef = ref<InstanceType<typeof BrowserToolbar> | null>(null);
const findBarRef = ref<InstanceType<typeof BrowserFindBar> | null>(null);
const tabMenuRef = ref<InstanceType<typeof BrowserTabMenu> | null>(null);

const findOpen = ref(false);
/** The bookmark dialog over the stage; `null` means closed. */
const bookmarkDialogDraft = ref<BookmarkDraft | null>(null);

const platform = computed(() => workspace.snapshot?.platform ?? "win32");
const activeTab = computed(() => store.activeTab);
/** Transient zoom percentage; see `showZoomNotice` in the store. */
const zoomNotice = computed(() => store.zoomNotice);

function openTabMenu(page: EmbeddedTab, event: MouseEvent): void {
  void tabMenuRef.value?.open(page, event);
}

/** Toggles the docked DevTools for the page in front, from the menu. */
function toggleDevtoolsFromMenu(): void {
  const page = activeTab.value;
  if (!page || isBlankTab(page)) return;
  if (page.devtoolsOpen) void window.ensemble.closeEmbeddedDevTools(page.id);
  else void window.ensemble.openEmbeddedDevTools(page.id);
}

async function onBookmarkDialogSave(draft: BookmarkDraft): Promise<void> {
  // run() reports the failure itself and returns undefined — without the truth
  // check the star would announce a bookmark that never landed.
  if (!(await workspace.saveBookmark(draft))) return;
  bookmarkDialogDraft.value = null;
  // The icon is already in hand here: the tab fetched it through its own
  // session, so the grid does not have to make a second request for the bytes.
  const saved = workspace.bookmarks.find((item) => samePage(item.url, draft.url));
  if (saved && activeTab.value?.favicon) {
    await workspace.setBookmarkFavicon(saved.id, activeTab.value.favicon);
  }
  workspace.notify(t("app.bookmarkAdded", { name: saved?.name ?? draft.name }), "success");
}

/**
 * Blank pages the stage has to draw itself.
 *
 * A blank page has no rect from main, so its node is parked and the app's own
 * new-tab surface is what the user sees: search box, engine list, and a clear
 * answer for what Enter will do. This is what makes "+" land somewhere instead
 * of on an empty white rectangle.
 */
const blankSurfaces = computed(() => {
  const tab = activeTab.value;
  if (!tab || tab.viewId || !isBlankTab(tab)) return [];
  const box = stageBox.value;
  return [{ tab, slot: { x: 0, y: 0, width: box.width, height: Math.max(1, box.height) } }];
});

/**
 * The page whose edges get resize handles.
 *
 * Only a fixed-size page has an edge to drag: an adaptive page has no CSS size
 * of its own, and a blank page has no guest at all. One page at a time is also
 * what keeps the overlay from becoming a second set of cell borders in a grid.
 */
const pageFrameTab = computed(() => {
  const tab = activeTab.value;
  if (!tab || !tab.bounds || tab.sleeping || isBlankTab(tab)) return undefined;
  if (!tab.device && !tab.viewport) return undefined;
  return store.isOnStage(tab) ? tab : undefined;
});

function resizePage(size: { width: number; height: number }): void {
  const tab = pageFrameTab.value;
  if (!tab) return;
  const notify = (msg: string, tone: "error"): void => workspace.notify(msg, tone);
  if (tab.device) {
    // A dragged size is no longer the preset it started from. Keeping the name
    // would leave "iPhone 15" selected in the panel while the page wears a size
    // that device never had; dropping it makes Custom the honest answer.
    const profile = { ...tab.device };
    delete profile.name;
    void applyEmbeddedDevice(tab.id, { ...profile, width: size.width, height: size.height }, notify);
  } else {
    void applyEmbeddedViewport(tab.id, size, notify);
  }
}

/**
 * Hands the stage to main after an overlay opens or closes.
 *
 * There is nothing to freeze any more. A page is a `<webview>` node in this
 * document, so an overlay stacks over it like any other element and the page
 * keeps running underneath. All an overlay has to do is tell main the stage is
 * still there: closing one that had parked the stage earlier must not leave the
 * pages with no rect to come back to.
 *
 * The cover handshake is still completed. Menus wait for it before opening, and
 * a menu that never hears back stays shut — an overlay that skipped the report
 * would look like a dead button rather than an unstyled one.
 */
function syncStageCover(): void {
  reportStage();
  store.finishCover();
}

// Re-report on a stage resize: the rect main holds is what every overlay and
// every page node is placed from, and collapsing the run dock changes it.
watch(() => [stageBox.value.width, stageBox.value.height] as const, syncStageCover);

// The overlay inputs still matter, but only as a signal to report.
watch(
  () => [props.obscured, store.draggingTabId, store.stageMenuOpen] as const,
  syncStageCover,
);

/** Opens the bar if needed and puts the caret in it; Ctrl+F while it is open. */
function openFindBar(): void {
  if (findOpen.value) {
    findBarRef.value?.focusInput();
    return;
  }
  findOpen.value = true;
}

/** Closes the bar and clears the page's highlight. */
function closeFindBar(): void {
  findOpen.value = false;
  findBarRef.value?.clearHighlight();
}

/**
 * Ctrl +/-/0 from the app chrome; the page itself handles its own keystrokes.
 *
 * The overlay is raised here as well as from the main-process path: a click in
 * the menu is a different way into the same change, and a stepper that silently
 * updates its own number is fine until the menu closes and the number is gone
 * with it.
 */
async function zoom(direction: "in" | "out" | "reset"): Promise<void> {
  const tab = activeTab.value;
  if (!tab) return;
  const next = await window.ensemble.zoomEmbeddedTab(tab.id, direction);
  if (typeof next === "number") store.showZoomNotice({ tabId: tab.id, zoom: next });
}

function onKeydown(event: KeyboardEvent): void {
  const modifier = event.ctrlKey || event.metaKey;
  if (modifier && event.key.toLowerCase() === "f") {
    event.preventDefault();
    openFindBar();
  }
  // The page handles its own Ctrl +/- through `before-input-event`; this branch
  // covers the case where focus is in the app chrome (address bar, toolbar).
  if (modifier && !event.altKey) {
    if (event.key === "=" || event.key === "+") {
      event.preventDefault();
      void zoom("in");
    } else if (event.key === "-" || event.key === "_") {
      event.preventDefault();
      void zoom("out");
    } else if (event.key === "0") {
      event.preventDefault();
      void zoom("reset");
    }
  }
  if (event.key === "Escape") {
    // One key, most-specific first: the bell's row detail, then the bell itself,
    // then the find bar. Otherwise Esc in a popover would also close whatever it
    // is stacked on, which reads as two things happening at once.
    if (toolbarRef.value?.handleEscape()) return;
    if (findOpen.value) closeFindBar();
  }
}

/**
 * A bookmark tile on the new-tab surface.
 *
 * The tile replaces the blank page the user is looking at, which is what the
 * same click does in a browser. If the tab disappeared in the meantime (the
 * state broadcast and a close can race), a new tab is the safe fallback rather
 * than a navigation into a page that is gone.
 */
async function openBookmark(bookmark: Bookmark): Promise<void> {
  const tab = activeTab.value;
  if (!tab) {
    await store.openTabWith(bookmark.url);
    return;
  }
  await window.ensemble.navigateEmbeddedTab(tab.id, bookmark.url);
}

/* Ctrl+F pressed inside a page: the page swallowed the keystroke, so main tells
   us to open the bar. */
const stopFindRequested = window.ensemble.onFindRequested(() => openFindBar());

onMounted(async () => {
  store.setStageMounted(true);
  await store.init();
  // The observer lives in the geometry composable: it owns the measuring and
  // reports to the main process, so nothing here re-implements it.
  geometry.observe();
  window.addEventListener("resize", reportStage);
  window.addEventListener("keydown", onKeydown);
});

onBeforeUnmount(() => {
  stopFindRequested();
  store.setStageMounted(false);
  window.removeEventListener("resize", reportStage);
  window.removeEventListener("keydown", onKeydown);
  // Park the pages: another app page is taking the window, and WebContentsViews
  // paint above HTML no matter what z-index says.
  store.setStage(null);
});
</script>

<template>
  <section class="browser">
    <!--
      The window's top band: accounts on the left, page tabs on the right.
      Under it: the address row above the page stage. The stage's own rectangle
      is what every page node, resize handle and DevTools split is computed from.
    -->
    <div class="top-row" :data-platform="platform">
      <AccountRail
        :active-layer="layer"
        @open-layer="emit('update:layer', $event)"
        @close-layer="emit('update:layer', null)"
      />
      <BrowserTabStrip :platform="platform" @open-tab-menu="openTabMenu" />
    </div>

    <div class="content-col">
      <BrowserToolbar
        ref="toolbarRef"
        :platform="platform"
        :active-tab="activeTab"
        :find-open="findOpen"
        @toggle-find="findOpen ? closeFindBar() : openFindBar()"
        @zoom="zoom"
        @toggle-devtools="toggleDevtoolsFromMenu"
        @open-console="(view, origin) => emit('openConsole', view, origin)"
        @open-guide="emit('openGuide')"
        @update-found="emit('updateFound', $event)"
        @save-capture="emit('saveCapture', $event)"
        @open-bookmark-dialog="bookmarkDialogDraft = $event"
        @overlay-change="syncStageCover"
      />

      <div ref="stage" class="stage">
        <!--
          The zoom readout, for a gesture the chrome never sees.

          Ctrl +/-, Ctrl+wheel and Ctrl+0 are handled inside the page, so there is
          nothing here to update — this overlay is the feedback, and it expires on
          its own. Cheap and centred like every browser's: a short-lived label is
          all the confirmation the gesture needs, and it must not take a row.
        -->
        <Transition name="zoom-pop">
          <div v-if="zoomNotice" class="zoom-toast mono" data-zoom-toast>
            {{ zoomNotice.zoom }}%
          </div>
        </Transition>

        <BrowserFindBar
          ref="findBarRef"
          :open="findOpen"
          :active-tab="activeTab"
          @close="closeFindBar"
        />

        <!-- A blank page has no node on the stage; the app draws it. -->
        <div
          v-for="surface in blankSurfaces"
          :key="`blank-${surface.tab.id}`"
          class="blank-slot"
          :style="
            surface.slot
              ? {
                  left: `${surface.slot.x}px`,
                  top: `${surface.slot.y}px`,
                  width: `${surface.slot.width}px`,
                  height: `${surface.slot.height}px`,
                }
              : { inset: '0' }
          "
        >
          <NewTabPage :tab="surface.tab" @open-bookmark="openBookmark" />
        </div>

        <!-- The page's own resize edges, over the guest and under the panels. -->
        <PageSizeFrame
          v-if="pageFrameTab"
          :tab="pageFrameTab"
          :stage-width="stageBox.width"
          :stage-height="stageBox.height"
          @resize="resizePage"
        />

        <!--
          The stage is single-cell: one page fills it, and the account name lives
          in the instance rail's first row. No header band, no cell geometry —
          what is on stage is always the instance the rail has selected (ADR 0012).
        -->
        <BrowserDevtoolsOverlay
          :active-tab="activeTab"
          :stage-width="stageBox.width"
          :stage-height="stageBox.height"
        />

        <!--
          Batch launch marker: while a batch is still filling this view, the stage
          itself may not move at all — a free layout has one cell and the first
          page takes seconds to land. The marker is the difference between "the
          launch is running" and "the click did nothing". It sits above the guest
          nodes, which live at z-index 1.
        -->
        <div v-if="store.activeView?.launching" class="batch-marker" role="status">
          <span class="batch-spinner spin" aria-hidden="true"></span>
          {{
            t("app.batchStarting", {
              done: store.activeView.launching.done,
              total: store.activeView.launching.total,
            })
          }}
        </div>

        <!--
          The empty stage: no pages anywhere. The instance rail's [+ 启动] and the
          address bar above are the ways out; the button repeats the address bar's
          answer for a first-run screen that has neither.
        -->
        <div v-if="!store.tabs.length" class="stage-empty">
          <p>{{ t("app.browserEmptyTitle") }}</p>
          <p class="sub">{{ t("app.browserEmptyHint") }}</p>
          <!-- One button, not a wall of site chips: the address bar is right above
               and the split new-tab button already lists every site as a bookmark,
               so repeating them here made the empty state look like a menu. -->
          <AppButton class="stage-empty-action" @click="store.openTab()">
            {{ t("app.browserNewTab") }}
          </AppButton>
        </div>
      </div>
    </div>

    <BrowserTabMenu ref="tabMenuRef" />

    <BookmarkDialog
      v-if="bookmarkDialogDraft"
      :draft="bookmarkDialogDraft"
      :folders="workspace.bookmarkFolders"
      @save="onBookmarkDialogSave"
      @close="bookmarkDialogDraft = null"
    />
  </section>
</template>

<style scoped>
.browser {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  height: 100%;
  flex: 1 1 auto;
}

/*
 * The window's first row: accounts on the left, pages on the right.
 *
 * The account bar is capped at half the row (see its own rule). The strip takes
 * whatever is left and scrolls; neither can squeeze the other to nothing.
 */
.top-row {
  flex: 0 0 auto;
  display: flex;
  align-items: stretch;
  min-width: 0;
  height: var(--titlebar-height);
  background: var(--frame);
}

/* The page area: the address row above the stage. */
.content-col {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

/* The zoom readout: centred over the page, gone in 1.2s. */
.zoom-toast {
  position: absolute;
  z-index: var(--z-dropdown);
  top: 14px;
  left: 50%;
  transform: translateX(-50%);
  padding: 5px 12px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text);
  font-size: 12px;
  letter-spacing: 0.02em;
  box-shadow: var(--shadow-menu);
  pointer-events: none;
}

/* Enter and exit as a pair. The exit keeps the centring translate that the
   base style carries — an animation replaces the whole transform, so dropping
   it here would snap the pill to the uncentred position on its way out. */
.zoom-pop-enter-active {
  animation: zoom-toast-in 160ms var(--ease-out);
}

.zoom-pop-leave-active {
  animation: zoom-toast-out 110ms var(--ease-in) forwards;
}

@keyframes zoom-toast-out {
  to {
    opacity: 0;
    transform: translateX(-50%) translateY(-4px);
  }
}

@keyframes zoom-toast-in {
  from {
    opacity: 0;
    transform: translateX(-50%) translateY(-4px);
  }
  to {
    opacity: 1;
    transform: translateX(-50%) translateY(0);
  }
}

.stage {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  /* The stage is content, not frame: a page sits on the same surface as a blank
     tab, so the area behind it must match the page rather than the chrome. */
  background: var(--content);
}

/* A blank page's HTML surface: it fills the cell below the header band. */
.blank-slot {
  position: absolute;
  z-index: 0;
  overflow: hidden;
}

.spin {
  animation: spin var(--motion-slow) linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

/*
 * Batch launch marker at the stage's foot: the one signal a free layout gets
 * while a batch is filling it, since a single cell cannot light up cell by
 * cell. A quiet capsule, not a toast — the launch is progress, not an event.
 */
.batch-marker {
  position: absolute;
  bottom: 16px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 13px;
  border-radius: 999px;
  background: var(--bg-elevated);
  border: 1px solid var(--line-soft);
  box-shadow: 0 4px 14px rgb(0 0 0 / 25%);
  font-size: var(--fs-sm);
  color: var(--text-secondary);
  pointer-events: none;
}

.batch-spinner {
  width: 11px;
  height: 11px;
  flex: none;
  border-radius: 50%;
  border: 1.5px solid var(--line);
  border-top-color: var(--accent-text);
}

/*
 * The stage's own empty state.
 *
 * Not `EmptyState`: that one is a block in a scrolling page and centres itself
 * with `margin: auto`. This one covers the stage exactly, because there is no
 * page under it — the whole surface is blank.
 */
.stage-empty {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 6px;
  text-align: center;
  color: var(--muted);
  font-size: 12px;
}

.stage-empty .sub {
  max-width: 340px;
  color: var(--faint);
  font-size: 11px;
  line-height: 1.6;
}

.stage-empty-action {
  margin-top: 6px;
}
</style>
