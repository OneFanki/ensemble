<script setup lang="ts">
import type { EmbeddedTab } from "@shared/embedded";
import { isBlankTab } from "@shared/embedded";
import {
  Copy,
  CornerDownLeft,
  PictureInPicture2,
  Pin,
  Snowflake,
  Volume2,
  VolumeX,
  X,
} from "lucide-vue-next";
import { computed, onBeforeUnmount, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useFloatingLayer } from "../../composables/floatingLayer";
import { useEmbeddedStore } from "../../stores/embedded";

const store = useEmbeddedStore();
const { t } = useI18n();

/**
 * Right-click menu for a page tab.
 *
 * This is the one popup that cannot live in the header band, so it asks the
 * store to freeze the stage first — the native pages are parked, a snapshot
 * stands in for them, and the menu is plain HTML on top. Closes on the next
 * click anywhere.
 */
const tabMenu = ref<{ page: EmbeddedTab; x: number; y: number } | null>(null);
// The page menu is a floating layer like the others, so the header has to be
// clickable while it is up — otherwise the one gesture everyone reaches for to
// dismiss it (click the empty part of the chrome) does nothing.
const tabMenuOpen = computed(() => tabMenu.value !== null);
useFloatingLayer(tabMenuOpen);

async function open(page: EmbeddedTab, event: MouseEvent): Promise<void> {
  const x = Math.min(event.clientX, window.innerWidth - 208);
  const y = Math.min(event.clientY, window.innerHeight - 160);
  await store.coverStage();
  tabMenu.value = { page, x, y };
  window.addEventListener("pointerdown", onMenuPointerDown, true);
  window.addEventListener("keydown", onMenuKeydown, true);
}

function close(): void {
  window.removeEventListener("pointerdown", onMenuPointerDown, true);
  window.removeEventListener("keydown", onMenuKeydown, true);
  tabMenu.value = null;
  store.setStageMenu(false);
}

function onMenuPointerDown(event: PointerEvent): void {
  const target = event.target;
  if (target instanceof HTMLElement && target.closest(".tab-menu")) return;
  close();
}

function onMenuKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") close();
}

onBeforeUnmount(() => {
  window.removeEventListener("pointerdown", onMenuPointerDown, true);
  window.removeEventListener("keydown", onMenuKeydown, true);
});

async function duplicateTab(): Promise<void> {
  const page = tabMenu.value?.page;
  close();
  if (page) await store.duplicateTab(page.id);
}

async function closeTab(): Promise<void> {
  const page = tabMenu.value?.page;
  close();
  if (page) await store.closeTab(page.id, { keepInstance: true });
}

async function closeOtherTabs(): Promise<void> {
  const page = tabMenu.value?.page;
  close();
  if (page) await store.closeOtherTabs(page.id);
}

async function copyTabUrl(): Promise<void> {
  const page = tabMenu.value?.page;
  close();
  if (!page || isBlankTab(page)) return;
  await navigator.clipboard.writeText(page.url);
}

const menuPageCount = computed(() => {
  const page = tabMenu.value?.page;
  return page ? store.instancePages(page.instanceId).length : 0;
});

/** The menu page's sleep policy, read live so a change marks the new row. */
const menuSleepPolicy = computed(() => {
  const id = tabMenu.value?.page.id;
  return id ? store.state.tabs.find((tab) => tab.id === id)?.sleepPolicy : undefined;
});

/** The menu page's mute state, read live like the sleep policy. */
const menuMuted = computed(() => {
  const id = tabMenu.value?.page.id;
  return Boolean(id && store.state.tabs.find((tab) => tab.id === id)?.muted);
});

async function toggleMenuMute(): Promise<void> {
  const page = tabMenu.value?.page;
  close();
  if (page) await store.setMuted(page.id, !page.muted);
}

/**
 * Applies a sleep policy to the menu's page.
 *
 * Closing the menu is part of the action: the menu floats over a frozen stage,
 * and a policy change that stayed open would look like it had done nothing.
 */
async function applySleepPolicy(policy: "auto" | "never"): Promise<void> {
  const page = tabMenu.value?.page;
  close();
  if (page) await store.setSleepPolicy(page.id, policy);
}

/**
 * 拆出到独立窗口，已拆出时收回主舞台。
 *
 * 只发动作，不等结果：`popout` 标记由主进程广播回来，菜单下一层打开时文案自然
 * 就是新状态。空白页的那一行在模板里禁用，主进程同样会拒绝——这里不再重复判定。
 */
async function toggleTabPopout(): Promise<void> {
  const page = tabMenu.value?.page;
  close();
  if (page) await store.popOutTab(page.id);
}

defineExpose({ open, close });
</script>

<template>
  <!--
    Page actions. Positioned at the click point in viewport coordinates; the
    stage was frozen before this appeared (see `open`), so it is not
    covered by the native page under the cursor.
  -->
  <Teleport to="body">
    <Transition name="menu-pop">
      <div
        v-if="tabMenu"
        class="tab-menu"
        role="menu"
        :style="{ left: `${tabMenu.x}px`, top: `${tabMenu.y}px` }"
      >
        <button type="button" role="menuitem" class="tab-menu-item" @click="duplicateTab">
          <Copy :size="12" />
          {{ t("app.browserDuplicateTab") }}
        </button>
        <button
          type="button"
          class="tab-menu-item"
          :disabled="isBlankTab(tabMenu.page)"
          @click="copyTabUrl"
        >
          <CornerDownLeft :size="12" />
          {{ t("app.browserCopyUrl") }}
        </button>
        <div class="tab-menu-sep"></div>
        <!--
          Popping the page out. The label follows the state main broadcasts:
          `popout` is main's decision, so this row only sends the toggle and lets
          the next broadcast relabel it. Blank pages are disabled here for the
          same reason the action itself refuses them — there is no content to
          move, so a popout would only be an empty window.
        -->
        <button
          type="button"
          role="menuitem"
          class="tab-menu-item"
          :class="{ checked: tabMenu.page.popout }"
          :disabled="isBlankTab(tabMenu.page)"
          data-tab-popout
          @click="toggleTabPopout"
        >
          <PictureInPicture2 :size="12" />
          {{ tabMenu.page.popout ? t("app.tabPopIn") : t("app.tabPopOut") }}
        </button>
        <div class="tab-menu-sep"></div>
        <!--
          Sleep policy, per page. "Follow default" is the resting choice: a page
          off stage sleeps after an idle period, which is what keeps a dozen
          background pages from each running a scene. "Never sleep" is the
          exception for the page that has to keep working in the background.
        -->
        <div class="menu-section-label">{{ t("app.tabSleepPolicy") }}</div>
        <button
          type="button"
          role="menuitem"
          class="tab-menu-item"
          :class="{ checked: menuSleepPolicy !== 'never' }"
          data-sleep-policy="auto"
          @click="applySleepPolicy('auto')"
        >
          <Snowflake :size="12" />
          {{ t("app.tabSleepDefault") }}
        </button>
        <button
          type="button"
          role="menuitem"
          class="tab-menu-item"
          :class="{ checked: menuSleepPolicy === 'never' }"
          data-sleep-policy="never"
          @click="applySleepPolicy('never')"
        >
          <Pin :size="11" />
          {{ t("app.tabNeverSleep") }}
        </button>
        <div class="tab-menu-sep"></div>
        <button
          type="button"
          role="menuitem"
          class="tab-menu-item"
          :class="{ checked: menuMuted }"
          :data-tab-mute="menuMuted ? 'unmute' : 'mute'"
          @click="toggleMenuMute"
        >
          <VolumeX v-if="menuMuted" :size="12" />
          <Volume2 v-else :size="12" />
          {{ menuMuted ? t("app.tabUnmute") : t("app.tabMute") }}
        </button>
        <div class="tab-menu-sep"></div>
        <button type="button" role="menuitem" class="tab-menu-item" @click="closeTab">
          <X :size="12" />
          {{ t("app.browserCloseTab") }}
        </button>
        <button
          type="button"
          role="menuitem"
          class="tab-menu-item"
          :disabled="menuPageCount < 2"
          @click="closeOtherTabs"
        >
          <X :size="12" />
          {{ t("app.browserCloseOtherTabs") }}
        </button>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.tab-menu {
  position: fixed;
  z-index: 95;
  min-width: 196px;
  padding: 4px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
  box-shadow: var(--shadow-dialog);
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

.tab-menu-item:disabled {
  opacity: 0.4;
}

.tab-menu-sep {
  height: 1px;
  margin: 4px 2px;
  background: var(--line-soft);
}

/* Resolution section of the tab menu. */
.menu-section-label {
  padding: 4px 10px 2px;
  font-size: 9.5px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--faint);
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
