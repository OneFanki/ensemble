<script setup lang="ts">
import { onClickOutside } from "@vueuse/core";
import { Download, Link2, MoreHorizontal, X } from "lucide-vue-next";
import { ref } from "vue";
import { useAnchoredPanel } from "../../composables/anchoredPanel";
import { useWorkspaceStore } from "../../stores/workspace";
import AppButton from "../ui/AppButton.vue";
import LaunchSplitButton from "../ui/LaunchSplitButton.vue";

defineProps<{
  selectedCount: number;
  allSelected: boolean;
  launchableCount: number;
}>();

const emit = defineEmits<{
  toggleAll: [];
  launchSelected: [];
  launchSelectedExternal: [engineId: string];
  openLinkSite: [];
  openExport: [];
  cancel: [];
}>();

const store = useWorkspaceStore();

/**
 * The selection bar's overflow menu.
 *
 * Re-linking and exporting are occasional actions on a selection; keeping them
 * inline made the bar a row of five controls plus a sentence. The menu is
 * anchored to the `⋯` and teleports to `<body>` for the same reason every other
 * popover here does — the pane clips its own scroll area.
 */
const selectMenuOpen = ref(false);
const selectMenuRoot = ref<HTMLElement | null>(null);
const selectMenu = ref<HTMLElement | null>(null);
const selectMenuStyle = ref<Record<string, string>>({});

onClickOutside(selectMenuRoot, (event) => {
  const target = event.target;
  if (target instanceof Element && target.closest("[data-floating-panel]")) return;
  selectMenuOpen.value = false;
});

useAnchoredPanel({
  open: selectMenuOpen,
  anchor: () => selectMenuRoot.value,
  panel: selectMenu,
  style: selectMenuStyle,
  minWidth: 168,
});
</script>

<template>
  <div class="select-bar">
    <span class="sel-count mono">
      {{ $t("app.batchSelected", { count: selectedCount }) }}
    </span>
    <AppButton class="sel-all" @click="emit('toggleAll')">
      {{ allSelected ? $t("app.batchClearAll") : $t("app.batchSelectAll") }}
    </AppButton>
    <span class="sel-spacer"></span>
    <LaunchSplitButton
      variant="primary"
      :label="$t('app.batchLaunch', { count: launchableCount })"
      :disabled="!launchableCount || store.busy === 'launch'"
      data-hook="batch"
      @launch="emit('launchSelected')"
      @launch-external="emit('launchSelectedExternal', $event)"
    />
    <span ref="selectMenuRoot" class="sel-more">
      <button
        type="button"
        class="bar-icon"
        :class="{ on: selectMenuOpen }"
        :aria-label="$t('app.batchMore')"
        :title="$t('app.batchMore')"
        :aria-expanded="selectMenuOpen"
        aria-haspopup="menu"
        data-batch-more
        @click.stop="selectMenuOpen = !selectMenuOpen"
      >
        <MoreHorizontal :size="14" />
      </button>
    </span>
    <button
      type="button"
      class="bar-icon"
      :aria-label="$t('app.cancel')"
      :title="$t('app.cancel')"
      data-batch-cancel
      @click="emit('cancel')"
    >
      <X :size="14" />
    </button>

    <!-- Re-linking and exporting are occasional actions on a selection;
         behind `⋯` they stop reading as peers of "launch". Teleported to
         the body because the pane clips its own scroll area. -->
    <Teleport to="body">
      <Transition name="menu-pop">
        <div
          v-if="selectMenuOpen"
          ref="selectMenu"
          class="select-menu"
          :style="selectMenuStyle"
          role="menu"
          data-floating-panel
          data-batch-menu
        >
          <button
            type="button"
            role="menuitem"
            class="row"
            :disabled="selectedCount === 0"
            data-batch-link-site
            @click.stop="
              selectMenuOpen = false;
              emit('openLinkSite');
            "
          >
            <Link2 :size="12" class="row-icon" />
            <span>{{ $t("app.batchLinkSite") }}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            class="row"
            :disabled="selectedCount === 0"
            data-batch-export
            @click.stop="
              selectMenuOpen = false;
              emit('openExport');
            "
          >
            <Download :size="12" class="row-icon" />
            <span>{{ $t("app.accountsExport") }}</span>
          </button>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.select-bar {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 8px;
  height: 30px;
  padding: 0;
  flex: 0 0 auto;
  min-width: 0;
}

.sel-count {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--text);
  white-space: nowrap;
}

.select-bar .sel-all {
  height: 24px;
  padding: 0 7px;
  font-size: 11px;
  color: var(--muted);
  background: transparent;
}

.select-bar .sel-all:hover {
  background: color-mix(in srgb, var(--text) 8%, transparent);
  color: var(--text);
}

.sel-spacer {
  flex: 1 1 auto;
  min-width: 0;
}

.sel-more {
  display: inline-flex;
}

.bar-icon {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: var(--radius-sm);
  color: var(--faint);
}

.bar-icon:hover {
  background: color-mix(in srgb, var(--text) 8%, transparent);
  color: var(--text);
}

.bar-icon.on {
  background: var(--selected);
  color: var(--text);
}

.select-menu {
  position: fixed;
  pointer-events: auto;
  z-index: 90;
  min-width: 168px;
  padding: 4px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
  box-shadow: var(--shadow-menu);
  transform-origin: top left;
}

@keyframes create-panel-in {
  from {
    opacity: 0;
    transform: translateY(calc(-1 * var(--motion-shift))) scale(var(--motion-pop-scale));
  }
}

.menu-pop-leave-active {
  animation: create-panel-out var(--motion-fast) var(--ease-in) forwards;
  pointer-events: none;
}

.menu-pop-enter-active {
  animation: create-panel-in var(--motion-base) var(--ease-out);
}

@keyframes create-panel-out {
  to {
    opacity: 0;
    transform: translateY(calc(-1 * var(--motion-shift))) scale(var(--motion-pop-scale));
  }
}

.select-menu .row {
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

.select-menu .row:hover:not(:disabled) {
  background: var(--surface-2);
  color: var(--text);
}

.select-menu .row:disabled {
  opacity: 0.45;
}

.select-menu .row-icon {
  flex: 0 0 auto;
  color: var(--faint);
}
</style>
