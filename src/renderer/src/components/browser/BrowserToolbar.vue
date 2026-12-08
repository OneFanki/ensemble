<script setup lang="ts">
import type { EmbeddedTab } from "@shared/embedded";
import { isBlankTab } from "@shared/embedded";
import type { Bookmark, BookmarkDraft, LoginCaptureNotice } from "@shared/types";
import type { UpdateCheckResult } from "@shared/update";
import {
  ArrowLeft,
  ArrowRight,
  Eraser,
  KeyRound,
  RotateCw,
  Search,
  Sparkles,
  Star,
} from "lucide-vue-next";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useFloatingLayer } from "../../composables/floatingLayer";
import { useNavigationStore } from "../../stores/navigation";
import { useWorkspaceStore } from "../../stores/workspace";
import AiPanel from "../AiPanel.vue";
import BrowserAddressBar from "./BrowserAddressBar.vue";
import BrowserAppMenu from "./BrowserAppMenu.vue";
import BrowserBellPopover from "./BrowserBellPopover.vue";
import BrowserDownloadsPopover from "./BrowserDownloadsPopover.vue";
import BrowserViewportMenu from "./BrowserViewportMenu.vue";
import { fillReasonKey, samePage } from "./browserActions";

const props = defineProps<{
  platform: string;
  activeTab: EmbeddedTab | undefined;
  findOpen: boolean;
}>();

const emit = defineEmits<{
  toggleFind: [];
  zoom: [direction: "in" | "out" | "reset"];
  toggleDevtools: [];
  openConsole: [view?: "identities" | "settings" | "messages" | "ai", origin?: string];
  openGuide: [];
  updateFound: [result: UpdateCheckResult];
  saveCapture: [notice: LoginCaptureNotice];
  openBookmarkDialog: [draft: BookmarkDraft];
  overlayChange: [];
}>();

const workspace = useWorkspaceStore();
const navigation = useNavigationStore();
const { t } = useI18n();

function goBack(): void {
  const tab = props.activeTab;
  if (tab) window.ensemble.embeddedBack(tab.id);
}

function goForward(): void {
  const tab = props.activeTab;
  if (tab) window.ensemble.embeddedForward(tab.id);
}

function reload(): void {
  const tab = props.activeTab;
  if (tab) window.ensemble.reloadEmbeddedTab(tab.id);
}

/**
 * Reload actions on the refresh button, reached by right-click.
 *
 * A plain reload is already the left click, so the menu exists for the one
 * variation a user cannot otherwise reach: dropping the HTTP cache first. It is
 * a real context menu (pointer position, Escape and outside clicks dismiss it)
 * rather than a second button, because it is a rare action and the toolbar has
 * no room for a permanent split control.
 */
const reloadMenu = ref<{ x: number; y: number } | null>(null);
const reloadMenuOpen = computed(() => reloadMenu.value !== null);
useFloatingLayer(reloadMenuOpen);

function openReloadMenu(event: MouseEvent): void {
  const width = 216;
  const height = 78;
  reloadMenu.value = {
    x: Math.min(event.clientX, window.innerWidth - width - 8),
    y: Math.min(event.clientY, window.innerHeight - height - 8),
  };
  window.addEventListener("pointerdown", onReloadMenuPointerDown, true);
  window.addEventListener("keydown", onReloadMenuKeydown, true);
}

function closeReloadMenu(): void {
  window.removeEventListener("pointerdown", onReloadMenuPointerDown, true);
  window.removeEventListener("keydown", onReloadMenuKeydown, true);
  reloadMenu.value = null;
}

function onReloadMenuPointerDown(event: PointerEvent): void {
  const target = event.target;
  if (target instanceof HTMLElement && target.closest(".reload-menu")) return;
  closeReloadMenu();
}

function onReloadMenuKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") closeReloadMenu();
}

function reloadFromMenu(): void {
  closeReloadMenu();
  reload();
}

async function clearCacheReload(): Promise<void> {
  const tab = props.activeTab;
  closeReloadMenu();
  if (!tab) return;
  await window.ensemble.clearCacheReloadEmbeddedTab(tab.id);
}

/**
 * Whether the active page is already a bookmark.
 *
 * Compared by URL, not by name: two bookmarks may share a title but never the
 * address they open, and this drives a toggle — a star that is filled must mean
 * "clicking it removes exactly this entry".
 */
const bookmarkedEntry = computed<Bookmark | undefined>(() => {
  const tab = props.activeTab;
  if (!tab || isBlankTab(tab)) return undefined;
  return workspace.bookmarks.find((item) => samePage(item.url, tab.url));
});

/**
 * Star in the address bar: one click removes an existing bookmark, adding opens
 * the bookmark dialog with the page prefilled.
 */
async function toggleBookmark(): Promise<void> {
  const tab = props.activeTab;
  if (!tab || isBlankTab(tab)) return;
  const existing = bookmarkedEntry.value;
  if (existing) {
    await workspace.deleteBookmark(existing.id);
    workspace.notify(t("app.bookmarkRemoved", { name: existing.name }), "success");
    return;
  }
  let host = "";
  try {
    const parsed = new URL(tab.url);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") host = parsed.host;
  } catch {
    host = "";
  }
  if (!host) return;
  const name = (tab.title || "").trim() || host;
  emit("openBookmarkDialog", { name: name.slice(0, 120), url: tab.url });
}

async function fillLogin(tabId: string): Promise<void> {
  const result = await window.ensemble.fillEmbeddedLogin(tabId);
  if (result.ok) return;
  workspace.notify(t(fillReasonKey(result.reason)), "error");
}

/** The AI endpoint's live state, shown on the toolbar AI entry. */
const aiRunning = computed(() => Boolean(workspace.mcp?.running));

/**
 * The three right-corner popovers (AI, bell, app menu) are mutually exclusive:
 * opening one closes the others.
 */
const aiPanelOpen = ref(false);
const suggestionsVisible = ref(false);
const downloadsOpen = ref(false);
const globalViewportOpen = ref(false);
const bellOpen = ref(false);
const appMenuOpen = ref(false);

const downloadsRef = ref<InstanceType<typeof BrowserDownloadsPopover> | null>(null);
const bellRef = ref<InstanceType<typeof BrowserBellPopover> | null>(null);

/**
 * The origin the panel may offer to authorize.
 *
 * Undefined for an account page, a clean session, and a non-web page: the first
 * two are driveable already and the third is not a place to operate on, so a
 * permission control there would teach the user it is decorative.
 */
const aiPanelOrigin = computed<string | undefined>(() => {
  const tab = props.activeTab;
  if (!tab || tab.identityId || tab.clean) return undefined;
  try {
    const parsed = new URL(tab.url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
});

function toggleAiPanel(): void {
  aiPanelOpen.value = !aiPanelOpen.value;
  if (aiPanelOpen.value) {
    bellOpen.value = false;
    appMenuOpen.value = false;
    void workspace.refreshAiActivity();
  }
}

function openAiConsole(): void {
  aiPanelOpen.value = false;
  emit("openConsole", "ai", aiPanelOrigin.value);
}

function openAiSettings(): void {
  aiPanelOpen.value = false;
  navigation.navigate("settings", "mcp");
}

function toggleBell(): void {
  bellOpen.value = !bellOpen.value;
  if (!bellOpen.value) return;
  aiPanelOpen.value = false;
  appMenuOpen.value = false;
  void workspace.refreshMessages();
}

function toggleAppMenu(): void {
  appMenuOpen.value = !appMenuOpen.value;
  if (appMenuOpen.value) {
    aiPanelOpen.value = false;
    bellOpen.value = false;
  }
}

/** Closes the panel on a click anywhere else, the way a menu does. */
function onDocumentPointerDown(event: PointerEvent): void {
  if (!downloadsOpen.value && !bellOpen.value) return;
  const target = event.target as Node | null;
  const inside = downloadsRef.value?.contains(target) || bellRef.value?.contains(target);
  if (inside) return;
  downloadsOpen.value = false;
  bellOpen.value = false;
}

watch(
  () => [suggestionsVisible.value, globalViewportOpen.value, downloadsOpen.value] as const,
  () => emit("overlayChange"),
);

onMounted(() => {
  document.addEventListener("pointerdown", onDocumentPointerDown);
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onDocumentPointerDown);
  window.removeEventListener("pointerdown", onReloadMenuPointerDown, true);
  window.removeEventListener("keydown", onReloadMenuKeydown, true);
});

function handleEscape(): boolean {
  return bellRef.value?.handleEscape() ?? false;
}

defineExpose({ handleEscape });
</script>

<template>
  <div class="toolbar" :data-platform="platform">
    <button
      type="button"
      class="icon"
      :disabled="!activeTab?.canGoBack"
      v-tooltip="t('app.browserBack')"
      :aria-label="t('app.browserBack')"
      @click="goBack"
    >
      <ArrowLeft :size="15" />
    </button>
    <button
      type="button"
      class="icon"
      :disabled="!activeTab?.canGoForward"
      v-tooltip="t('app.browserForward')"
      :aria-label="t('app.browserForward')"
      @click="goForward"
    >
      <ArrowRight :size="15" />
    </button>
    <button
      type="button"
      class="icon"
      v-tooltip="t('app.browserReload')"
      :aria-label="t('app.browserReload')"
      :aria-haspopup="'menu'"
      data-reload-button
      @click="reload"
      @contextmenu.prevent.stop="openReloadMenu"
    >
      <RotateCw :size="15" :class="{ spin: activeTab?.loading }" />
    </button>

    <BrowserAddressBar
      :active-tab="activeTab"
      @suggestions-visible-change="suggestionsVisible = $event"
    />

    <button
      v-if="activeTab && !isBlankTab(activeTab)"
      type="button"
      class="icon star"
      :class="{ marked: Boolean(bookmarkedEntry) }"
      v-tooltip="bookmarkedEntry ? t('app.bookmarkRemove') : t('app.bookmarkAddHint')"
      :aria-label="bookmarkedEntry ? t('app.bookmarkRemove') : t('app.bookmarkAdd')"
      :aria-pressed="Boolean(bookmarkedEntry)"
      @click="toggleBookmark"
    >
      <Star :size="15" :fill="bookmarkedEntry ? 'currentColor' : 'none'" />
    </button>
    <button
      v-if="activeTab?.identityId"
      type="button"
      class="icon"
      v-tooltip="t('app.browserFillHint')"
      :aria-label="t('app.browserFill')"
      @click="fillLogin(activeTab.id)"
    >
      <KeyRound :size="15" />
    </button>
    <!--
      AI: one entry for the whole feature.
    -->
    <div class="ai-anchor">
      <button
        type="button"
        class="icon ai-entry"
        :class="{ active: aiPanelOpen, live: aiRunning }"
        :aria-label="t('app.mcpAiAccess')"
        :aria-expanded="aiPanelOpen"
        v-tooltip="t('app.mcpAiAccess')"
        data-ai-panel
        @click="toggleAiPanel"
      >
        <Sparkles :size="15" />
        <!-- A dot, not a colour change: "connected" has to read at a glance
             without the icon looking like a toggle that was switched on. -->
        <span v-if="aiRunning" class="ai-live-dot"></span>
      </button>
      <Transition name="menu-pop">
        <AiPanel
          v-if="aiPanelOpen"
          :open="aiPanelOpen"
          :origin="aiPanelOrigin"
          @close="aiPanelOpen = false"
          @open-console="openAiConsole"
          @open-settings="openAiSettings"
        />
      </Transition>
    </div>
    <button
      type="button"
      class="icon"
      :class="{ active: findOpen }"
      v-tooltip="t('app.browserFind')"
      data-find-toggle
      @click="emit('toggleFind')"
    >
      <Search :size="15" />
    </button>

    <BrowserDownloadsPopover ref="downloadsRef" v-model:open="downloadsOpen" />

    <BrowserViewportMenu
      :active-tab="activeTab"
      @zoom="emit('zoom', $event)"
      @open-change="globalViewportOpen = $event"
    />

    <BrowserBellPopover
      ref="bellRef"
      :open="bellOpen"
      @toggle="toggleBell"
      @close="bellOpen = false"
      @open-messages="emit('openConsole', 'messages')"
      @save-capture="emit('saveCapture', $event)"
    />

    <BrowserAppMenu
      :open="appMenuOpen"
      :active-tab="activeTab"
      @toggle="toggleAppMenu"
      @close="appMenuOpen = false"
      @zoom="emit('zoom', $event)"
      @toggle-devtools="emit('toggleDevtools')"
      @open-settings="emit('openConsole', 'settings')"
      @open-guide="emit('openGuide')"
      @update-found="emit('updateFound', $event)"
    />

    <Teleport to="body">
      <Transition name="menu-pop">
        <div
          v-if="reloadMenu"
          class="reload-menu"
          role="menu"
          :style="{ left: `${reloadMenu.x}px`, top: `${reloadMenu.y}px` }"
        >
          <button type="button" role="menuitem" class="tab-menu-item" @click="reloadFromMenu">
            <RotateCw :size="12" />
            {{ t("app.browserReload") }}
          </button>
          <button type="button" role="menuitem" class="tab-menu-item" @click="clearCacheReload">
            <Eraser :size="12" />
            {{ t("app.browserClearCacheReload") }}
          </button>
          <p class="reload-menu-note">{{ t("app.browserClearCacheReloadHint") }}</p>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  align-items: center;
  gap: 2px;
  height: var(--address-row-height);
  padding: 0 8px;
  background: var(--chrome);
  flex: 0 0 auto;
}

/*
 * The address row is the second row now, so it no longer reaches the window's
 * top-right corner and no longer reserves the caption band — that belongs to
 * the tab strip above it.
 *
 * macOS draws the traffic lights over the first row's left end; the account
 * bar, the first element of that row, indents past them, and this row aligns
 * its left edge with the account bar, so it carries the same indent.
 */
.toolbar[data-platform="darwin"] {
  padding-left: 82px;
}

/* Sits level with the address field, both 30px tall: a control that is shorter
   than the input beside it reads as secondary, and "+" is the primary action. */
.icon {
  display: grid;
  place-items: center;
  width: var(--control-lg);
  height: var(--control-lg);
  border: none;
  border-radius: var(--radius);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  flex: 0 0 auto;
}

.icon:hover {
  background: var(--surface-2);
  color: var(--text);
}

.icon:disabled {
  opacity: 0.3;
  cursor: default;
  background: transparent;
}

.icon.active {
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  color: var(--accent-text);
}

/*
 * A saved bookmark is a different kind of "on": it is a property of the page,
 * not of the toolbar, and it stays that way every time you come back.
 */
.icon.star.marked {
  color: var(--accent);
}

/*
 * The AI entry and its panel.
 */
.ai-anchor {
  position: relative;
  display: flex;
}

.ai-entry {
  position: relative;
}

/* A dot on the icon's shoulder, like the bell's: "connected" is the one thing
   that has to be readable without opening anything. */
.ai-live-dot {
  position: absolute;
  top: 7px;
  right: 8px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--green);
  box-shadow: 0 0 0 2px var(--surface);
}

.ai-anchor :deep(.ai-panel) {
  position: absolute;
  z-index: 71;
  top: calc(100% + 6px);
  right: 0;
  width: 380px;
  max-width: calc(100vw - 24px);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
  box-shadow: var(--shadow-menu);
  transform-origin: top right;
}

.spin {
  animation: spin var(--motion-slow) linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

/* The reload menu is the same object as the tab menu; it just carries a note line,
   so the width is pinned to keep that line on two rows instead of one long one. */
.reload-menu {
  position: fixed;
  z-index: 95;
  width: 216px;
  padding: 4px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
  box-shadow: var(--shadow-dialog);
  transform-origin: top left;
}

.reload-menu-note {
  margin: 0;
  padding: 4px 8px 6px;
  font-size: 10.5px;
  line-height: 1.45;
  color: var(--faint);
}

.tab-menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  color: var(--muted);
  font-size: 11.5px;
  text-align: left;
}

.tab-menu-item:hover:not(:disabled) {
  background: var(--surface-2);
  color: var(--text);
}

@keyframes app-menu-in {
  from {
    opacity: 0;
    transform: translateY(calc(-1 * var(--motion-shift))) scale(var(--motion-pop-scale));
  }
}

.menu-pop-enter-active {
  animation: app-menu-in var(--motion-base) var(--ease-out);
}

.menu-pop-leave-active {
  animation: app-menu-out var(--motion-fast) var(--ease-in) forwards;
  pointer-events: none;
}

@keyframes app-menu-out {
  to {
    opacity: 0;
    transform: translateY(calc(-1 * var(--motion-shift))) scale(var(--motion-pop-scale));
  }
}
</style>
