<script setup lang="ts">
import type { EmbeddedTab } from "@shared/embedded";
import { isBlankTab } from "@shared/embedded";
import type { UpdateCheckResult } from "@shared/update";
import {
  AppWindow,
  BookOpenText,
  Bug,
  Check,
  Info,
  MoreHorizontal,
  Power,
  RefreshCw,
  Settings,
  ShieldOff,
  ZoomIn,
} from "lucide-vue-next";
import { computed, onBeforeUnmount, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useFloatingLayer } from "../../composables/floatingLayer";
import { useWorkspaceStore } from "../../stores/workspace";
import BrowserZoomStepper from "./BrowserZoomStepper.vue";

const props = defineProps<{
  open: boolean;
  activeTab: EmbeddedTab | undefined;
}>();

const emit = defineEmits<{
  toggle: [];
  close: [];
  zoom: [direction: "in" | "out" | "reset"];
  toggleDevtools: [];
  openSettings: [];
  openGuide: [];
  updateFound: [result: UpdateCheckResult];
}>();

const workspace = useWorkspaceStore();
const { t } = useI18n();

const appMenuOpen = computed(() => props.open);
useFloatingLayer(appMenuOpen);

// Same dismissal the AI menu needed: the toolbar is a drag region in its empty
// parts, so without the floating-layer flag a click on that empty space never
// reaches the document at all.
watch(appMenuOpen, (open) => {
  if (open) window.addEventListener("pointerdown", onAppMenuOutside, true);
  else window.removeEventListener("pointerdown", onAppMenuOutside, true);
});

function onAppMenuOutside(event: PointerEvent): void {
  const target = event.target;
  if (target instanceof Element && target.closest(".app-menu-anchor")) return;
  emit("close");
}

onBeforeUnmount(() => {
  window.removeEventListener("pointerdown", onAppMenuOutside, true);
});

function openSettingsFromMenu(): void {
  emit("close");
  emit("openSettings");
}

function openGuideFromMenu(): void {
  emit("close");
  emit("openGuide");
}

function toggleDevtoolsFromMenu(): void {
  const page = props.activeTab;
  if (!page || isBlankTab(page)) return;
  emit("close");
  emit("toggleDevtools");
}

/**
 * 多开：让主进程拉起一个数据完全隔离的第二实例。
 *
 * 菜单收起要赶在 IPC 之前——spawn 是发后即忘，但菜单若等回来再收，会多亮半秒。
 */
async function spawnWindowFromMenu(): Promise<void> {
  emit("close");
  await window.ensemble.spawnWindow();
}

async function checkForUpdates(): Promise<void> {
  emit("close");
  const result = await window.ensemble.checkUpdate();
  // Handed to the shell, which owns the update dialog: the menu and the settings
  // page must not each draw their own copy of it.
  if (result.status === "available") emit("updateFound", result);
}

async function quitApp(): Promise<void> {
  emit("close");
  await window.ensemble.quitApp();
}

/**
 * The app menu's one session action.
 *
 * Where a launch goes used to be a pair of radio rows here. It is gone: a global
 * mode meant every "启动" button in the app silently inherited a decision made in
 * another menu, and the choice only ever means something at the moment of
 * launching. Each launch point now carries its own browser list, and this entry
 * is the built-in throwaway — the surface where poking at a site without
 * touching the saved logins is the normal thing to do.
 */
async function openCleanFromMenu(): Promise<void> {
  emit("close");
  await workspace.openCleanSession();
}
</script>

<template>
  <!--
    The app menu, at the toolbar's right end where every application puts it.

    It used to be a bare gear, which said "settings" and nothing else: every
    other infrequent action had no home, and — the part that mattered — there
    was nowhere to put a second door into the sidebar. Frequent controls stay
    in the toolbar; this menu is the once-in-a-while list.
  -->
  <div class="app-menu-anchor">
    <button
      type="button"
      class="icon app-menu-btn"
      :class="{ active: open }"
      :aria-label="t('app.appMenu')"
      :aria-expanded="open"
      v-tooltip="t('app.appMenu')"
      data-app-menu
      @click="emit('toggle')"
    >
      <MoreHorizontal :size="16" />
    </button>
    <Transition name="menu-pop">
      <div v-if="open" class="app-menu" role="menu">
        <!-- The built-in throwaway. Where launches go is decided at each
             launch point now, so this menu carries only the session action. -->
        <button
          type="button"
          role="menuitem"
          class="app-menu-item"
          data-menu-item="clean-session"
          @click="openCleanFromMenu"
        >
          <ShieldOff :size="14" />
          <span>{{ t("app.cleanSession") }}</span>
        </button>
        <div class="app-menu-rule" role="separator"></div>
        <!--
          Developer tools and AI access: both are "tools for this browser",
          not something a page visit is about. They used to sit in the toolbar
          and spent most of their life unused — the DevTools toggle in
          particular was a permanent bug icon on every screen.
        -->
        <button
          type="button"
          role="menuitemcheckbox"
          class="app-menu-item"
          data-menu-item="devtools"
          :disabled="!activeTab || isBlankTab(activeTab)"
          :aria-checked="Boolean(activeTab?.devtoolsOpen)"
          @click="toggleDevtoolsFromMenu"
        >
          <Bug :size="14" />
          <span>{{ t("app.browserDevTools") }}</span>
          <Check v-if="activeTab?.devtoolsOpen" :size="13" class="app-menu-check" />
        </button>
        <!--
          Zoom, also reachable from the menu.

          Two doors on purpose: the viewport menu is where you go to change
          how the page looks, and this menu is where you go when you remember
          "there was a zoom control somewhere". Both are the same stepper, so
          the value and the reset gesture are identical wherever you land.
        -->
        <div v-if="activeTab" class="app-menu-zoom" data-menu-item="zoom">
          <span class="app-menu-zoom-label">
            <ZoomIn :size="14" />
            <span>{{ t("app.zoomTitle") }}</span>
          </span>
          <BrowserZoomStepper
            :zoom="activeTab.zoom"
            :default-zoom="workspace.settings.browserZoom"
            @zoom="emit('zoom', $event)"
          />
        </div>
        <div class="app-menu-rule" role="separator"></div>
        <button
          type="button"
          role="menuitem"
          class="app-menu-item"
          data-menu-item="settings"
          @click="openSettingsFromMenu"
        >
          <Settings :size="14" />
          <span>{{ t("app.settings") }}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          class="app-menu-item"
          data-menu-item="guide"
          @click="openGuideFromMenu"
        >
          <BookOpenText :size="14" />
          <span>{{ t("app.guideOpen") }}</span>
        </button>
        <!--
          A second Ensemble, isolated: its own workspace, vault and
          profiles, so two screens can each run one without anything
          shared. This menu is the app-level door to it.
        -->
        <button
          type="button"
          role="menuitem"
          class="app-menu-item"
          data-menu-item="new-window"
          @click="spawnWindowFromMenu"
        >
          <AppWindow :size="14" />
          <span>{{ t("app.newWindow") }}</span>
        </button>
        <div class="app-menu-rule" role="separator"></div>
        <button type="button" role="menuitem" class="app-menu-item" @click="checkForUpdates">
          <RefreshCw :size="14" />
          <span>{{ t("app.checkUpdate") }}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          class="app-menu-item"
          @click="openSettingsFromMenu"
        >
          <Info :size="14" />
          <span>{{ t("app.about") }}</span>
        </button>
        <div class="app-menu-rule" role="separator"></div>
        <button type="button" role="menuitem" class="app-menu-item danger" @click="quitApp">
          <Power :size="14" />
          <span>{{ t("app.quitApp") }}</span>
        </button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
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

.icon.active {
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  color: var(--accent-text);
}

/* The app menu entry is a full toolbar button; these rules only place it. Its
   size, hover and icon colour come from `.icon`, which is what keeps it looking
   like the controls beside it rather than like a second kind of button. */
.app-menu-anchor {
  position: relative;
  display: flex;
  align-items: center;
  flex: 0 0 auto;
}

.app-menu-btn {
  margin-left: 2px;
  margin-right: 4px;
}

/*
 * Anchored above the toolbar's bottom edge, right-aligned to its button.
 *
 * Right rather than left: the menu is the last control before the window
 * controls, so a left-anchored panel would run off the window on the right.
 */
.app-menu {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: var(--z-menu, 60);
  min-width: 208px;
  padding: 4px;
  border-radius: var(--radius-md);
  border: 1px solid var(--line);
  background: var(--surface);
  box-shadow: var(--shadow-menu);
  display: flex;
  flex-direction: column;
  /* Same entry as every other anchored panel: it hangs off the button, so it
     grows down and out of it rather than fading in place. */
  transform-origin: top right;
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

.app-menu-item {
  display: flex;
  align-items: center;
  gap: 9px;
  height: 30px;
  padding: 0 9px;
  border-radius: var(--radius-sm);
  color: var(--text-secondary);
  font-size: var(--fs-sm);
  text-align: left;
}

.app-menu-item:hover {
  background: var(--surface-3);
  color: var(--text);
}

/* The zoom row: a label on the left where every other row puts one, and the
   stepper pushed to the right edge. It is not a menu item because it does not
   close the menu — you step twice as often as you step once. */
.app-menu-zoom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 9px;
  height: 30px;
  padding: 0 9px;
  border-radius: var(--radius-sm);
  color: var(--text-secondary);
  font-size: var(--fs-sm);
}

.app-menu-zoom-label {
  display: inline-flex;
  align-items: center;
  gap: 9px;
}

.app-menu-item.danger {
  color: var(--red);
}

.app-menu-item.danger:hover {
  background: color-mix(in srgb, var(--red) 12%, transparent);
}

.app-menu-rule {
  height: 1px;
  margin: 4px 6px;
  background: var(--line-soft);
}

.app-menu-check {
  margin-left: auto;
  color: var(--accent-text);
}
</style>
