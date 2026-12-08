<script setup lang="ts">
import type { EmbeddedTab } from "@shared/embedded";
import { ChevronDown, ChevronUp, X } from "lucide-vue-next";
import { nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useEmbeddedStore } from "../../stores/embedded";
import InputShell from "../ui/InputShell.vue";

const props = defineProps<{
  open: boolean;
  activeTab: EmbeddedTab | undefined;
}>();

const emit = defineEmits<{
  close: [];
}>();

const store = useEmbeddedStore();
const { t } = useI18n();

const findText = ref("");
const findResult = ref<{ matches: number; activeMatch: number } | null>(null);
const findInput = ref<HTMLInputElement | null>(null);

watch(
  () => store.state.activeTabId,
  () => {
    findResult.value = null;
  },
);

/*
 * Opening the bar focuses and selects its field.
 *
 * Chrome's Ctrl+F does three things at once — open, focus, select — and anything
 * less makes the shortcut feel half-wired: typing after Ctrl+F would otherwise
 * go to the page, and a second Ctrl+F could not be used to start a fresh query.
 */
watch(
  () => props.open,
  (open) => {
    if (!open) {
      findResult.value = null;
      return;
    }
    void nextTick(() => {
      findInput.value?.focus();
      findInput.value?.select();
    });
  },
);

function focusInput(): void {
  findInput.value?.focus();
  findInput.value?.select();
}

async function runFind(direction: "next" | "prev" | "reset"): Promise<void> {
  const tab = props.activeTab;
  if (!tab || !findText.value) return;
  findResult.value = await window.ensemble.findInEmbeddedTab(tab.id, findText.value, {
    forward: direction !== "prev",
    findNext: direction !== "reset",
  });
}

function closeFind(): void {
  emit("close");
}

function clearHighlight(): void {
  const tab = props.activeTab;
  if (tab) void window.ensemble.stopEmbeddedFind(tab.id);
  findResult.value = null;
}

defineExpose({ focusInput, clearHighlight });
</script>

<template>
  <!--
    Find sits over the page, top-right, like every browser since Chrome.

    It used to be its own row under the toolbar, which made the whole stage
    jump down by its height whenever it opened and pushed the page layout
    around — the one thing a transient control must not do. As an overlay it
    costs nothing until it is used, and closing it leaves the page exactly
    where it was.
  -->
  <div v-if="open" class="findbar" data-find-bar>
    <InputShell size="toolbar" class="find-shell">
      <input
        ref="findInput"
        v-model="findText"
        type="text"
        :placeholder="t('app.browserFindPlaceholder')"
        @input="runFind('reset')"
        @keydown.enter.prevent="runFind('next')"
        @keydown.shift.enter.prevent="runFind('prev')"
        @keydown.esc.prevent="closeFind"
      />
    </InputShell>
    <span class="count">
      {{ findResult ? `${findResult.activeMatch} / ${findResult.matches}` : "—" }}
    </span>
    <button
      type="button"
      class="icon"
      :aria-label="t('app.browserFindPrev')"
      @click="runFind('prev')"
    >
      <ChevronUp :size="13" />
    </button>
    <button
      type="button"
      class="icon"
      :aria-label="t('app.browserFindNext')"
      @click="runFind('next')"
    >
      <ChevronDown :size="13" />
    </button>
    <button
      type="button"
      class="icon"
      :aria-label="t('app.browserFindClose')"
      @click="closeFind"
    >
      <X :size="13" />
    </button>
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

.findbar {
  position: absolute;
  z-index: var(--z-dropdown);
  top: 10px;
  right: 14px;
  display: flex;
  align-items: center;
  gap: 4px;
  width: min(340px, calc(100% - 28px));
  padding: 5px 6px 5px 8px;
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  background: var(--surface);
  box-shadow: var(--shadow-menu);
}

/* The find bar is the same control with the same focus treatment as the
   omnibox, so it uses the same shell at the panel's smaller height. */
.findbar .input-shell {
  flex: 1 1 auto;
  min-width: 0;
  height: 24px;
  padding: 0 6px;
  --shell-radius: var(--radius-sm);
  border-radius: var(--shell-radius);
}

.findbar .icon {
  width: 22px;
  height: 22px;
}

.count {
  min-width: 52px;
  text-align: center;
  color: var(--faint);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
</style>
