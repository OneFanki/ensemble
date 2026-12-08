<script setup lang="ts">
import type { EmbeddedTab } from "@shared/embedded";
import { VIEWPORT_PRESETS } from "@shared/embedded";
import { Monitor } from "lucide-vue-next";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useFloatingLayer } from "../../composables/floatingLayer";
import { useEmbeddedStore } from "../../stores/embedded";
import { useWorkspaceStore } from "../../stores/workspace";
import BrowserZoomStepper from "./BrowserZoomStepper.vue";

defineProps<{
  activeTab: EmbeddedTab | undefined;
}>();

const emit = defineEmits<{
  zoom: [direction: "in" | "out" | "reset"];
  openChange: [open: boolean];
}>();

const store = useEmbeddedStore();
const workspace = useWorkspaceStore();
const { t } = useI18n();

/**
 * Workspace-wide resolution, and the toolbar menu that sets it.
 *
 * Kept out of the tab menu on purpose: this is the answer for "how big should
 * pages be by default", which is a setting, while the tab menu answers "how big
 * should *this* page be". Putting both in the tab menu made one of them look
 * like a bug — a control that silently changed four pages at once.
 */
const globalViewport = computed(() => workspace.settings.browserViewport);
const globalViewportOpen = ref(false);
// Registered so the window's drag band stops swallowing clicks while this menu
// is up; without it, clicking the header's empty space to dismiss the menu did
// nothing at all. See `composables/floatingLayer.ts`.
useFloatingLayer(globalViewportOpen);

function toggleGlobalViewport(): void {
  globalViewportOpen.value = !globalViewportOpen.value;
}

// One click anywhere else closes it, like the toolbar's other dropdowns. The
// handler is capture-phase so a click on a menu row still selects before this
// runs, and pointer-down on the menu itself is exempt.
watch(globalViewportOpen, (open) => {
  emit("openChange", open);
  if (open) window.addEventListener("pointerdown", onGlobalViewportOutside, true);
  else window.removeEventListener("pointerdown", onGlobalViewportOutside, true);
});

function onGlobalViewportOutside(event: PointerEvent): void {
  const target = event.target;
  if (target instanceof Element && target.closest(".global-viewport")) return;
  globalViewportOpen.value = false;
}

onBeforeUnmount(() => {
  window.removeEventListener("pointerdown", onGlobalViewportOutside, true);
});

async function applyGlobalViewport(size: { width: number; height: number } | null): Promise<void> {
  globalViewportOpen.value = false;
  await store.setDefaultViewport(size);
}
</script>

<template>
  <!--
    Workspace-wide resolution. It sits in the toolbar because it is a
    setting, not a page action: the same size applies to every page until
    one is given its own. Its menu says so in a line and points at the
    per-page path (right-click the tab), because the two controls otherwise
    look like the same feature in two places.
  -->
  <div class="global-viewport">
    <button
      type="button"
      class="icon viewport-btn"
      :class="{ changed: Boolean(globalViewport) }"
      v-tooltip="t('app.viewportDefaultHint')"
      :aria-label="t('app.viewportDefaultLabel')"
      :aria-expanded="globalViewportOpen"
      @click="toggleGlobalViewport"
    >
      <Monitor :size="15" />
      <span v-if="globalViewport" class="viewport-tag mono">
        {{ globalViewport.width }}×{{ globalViewport.height }}
      </span>
    </button>
    <Transition name="menu-pop">
      <div v-if="globalViewportOpen" class="global-viewport-menu" role="menu">
        <!--
          Zoom, inside the size menu.

          Both change what the page looks like without changing its window:
          "make it a phone" and "make everything 25% bigger" are two answers
          to the same wish, and keeping them apart meant a permanent 110px
          stepper in the toolbar for a number that is 100% on almost every
          page. The stepper keeps the − value + shape so anyone who used the
          toolbar one recognises it.
        -->
        <div v-if="activeTab" class="zoom-field">
          <span class="zoom-label">{{ t("app.zoomTitle") }}</span>
          <BrowserZoomStepper
            :zoom="activeTab.zoom"
            :default-zoom="workspace.settings.browserZoom"
            @zoom="emit('zoom', $event)"
          />
        </div>
        <p class="global-viewport-note">{{ t("app.viewportDefaultHint") }}</p>
        <button
          type="button"
          role="menuitem"
          class="tab-menu-item"
          :class="{ checked: !globalViewport }"
          @click="applyGlobalViewport(null)"
        >
          {{ t("app.viewportGlobalOff") }}
        </button>
        <button
          v-for="preset in VIEWPORT_PRESETS"
          :key="preset.name"
          type="button"
          role="menuitem"
          class="tab-menu-item mono"
          :class="{
            checked:
              globalViewport?.width === preset.width && globalViewport?.height === preset.height,
          }"
          @click="applyGlobalViewport({ width: preset.width, height: preset.height })"
        >
          {{ preset.name }}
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

.zoom-field {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
}

.zoom-label {
  font-size: var(--fs-2xs);
  color: var(--faint);
  white-space: nowrap;
}

/* Workspace-wide resolution. Same shape as the zoom stepper because it is the
   same kind of control — a small value with a menu — but it reads as a setting:
   quiet until a size is actually pinned. */
.global-viewport {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
}

/* An icon, plus the size only once one is set: a permanently wide "自适应"
   button in the toolbar draws more attention than the setting deserves, and the
   toolbar has to survive a 960px window. */
.viewport-btn {
  position: relative;
  gap: 5px;
  width: auto;
  padding: 0 8px;
}

.viewport-btn.changed {
  color: var(--accent-text);
}

.viewport-tag {
  font-size: var(--fs-2xs);
  line-height: 1;
}

.global-viewport-menu {
  position: absolute;
  z-index: 72;
  top: calc(100% + 6px);
  right: 0;
  min-width: 208px;
  max-height: 60vh;
  overflow-y: auto;
  padding: 5px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
  box-shadow: var(--shadow-menu);
  transform-origin: top right;
}

/* The line that separates "default for every page" from "set one page": without
   it the two menus look like the same feature with two entrances. */
.global-viewport-note {
  margin: 2px 6px 6px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--line-soft);
  font-size: 10px;
  line-height: 1.5;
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

.tab-menu-item.checked {
  color: var(--accent-text);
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
