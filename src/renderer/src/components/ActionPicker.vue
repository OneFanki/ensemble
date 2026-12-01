<script setup lang="ts">
/**
 * 流程步骤的动作选择器。
 *
 * 为什么不是直接用 `SelectField`：动作有 29 个，平铺成一列既高又难找。这里按
 * `FLOW_ACTION_GROUPS` 分组、支持关键词过滤，并按组顺序排——写流程时要找的通常
 * 是「读取类里那个」，分组比字母序快得多。
 *
 * 过滤只匹配动作的中文标签与动作名（`readAttr` 这类），因为作者心里的说法两种
 * 都可能：人按标签找，AI 按动作名找。
 */
import type { FlowAction } from "@shared/flows";
import { FLOW_ACTION_GROUPS, FLOW_ACTIONS } from "@shared/flows";
import { Check, ChevronDown, Search } from "lucide-vue-next";
import { onClickOutside } from "@vueuse/core";
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useAnchoredPanel } from "../composables/anchoredPanel";

const props = defineProps<{
  modelValue: FlowAction;
}>();

const emit = defineEmits<{ "update:modelValue": [value: FlowAction] }>();

const { t } = useI18n();
const open = ref(false);
const query = ref("");
const activeIndex = ref(0);
const root = ref<HTMLElement | null>(null);
const panel = ref<HTMLElement | null>(null);
const panelStyle = ref<Record<string, string>>({});
const searchInput = ref<HTMLInputElement | null>(null);

function actionLabel(action: FlowAction): string {
  return t(`app.action${action.charAt(0).toUpperCase()}${action.slice(1)}`);
}

function groupLabel(id: string): string {
  return t(`app.actionGroup${id.charAt(0).toUpperCase()}${id.slice(1)}`);
}

onClickOutside(root, (event) => {
  const target = event.target;
  if (target instanceof Element && target.closest("[data-floating-panel]")) return;
  open.value = false;
});

useAnchoredPanel({
  open,
  anchor: () => root.value?.querySelector<HTMLElement>(".action-trigger"),
  panel,
  style: panelStyle,
  minWidth: 240,
});

/** 当前动作属于哪个分组——触发器上只显示动作名，分组在面板里才需要。 */
const currentLabel = computed(() => actionLabel(props.modelValue));

const filtered = computed(() => {
  const term = query.value.trim().toLowerCase();
  const groups = FLOW_ACTION_GROUPS.map((group) => ({
    id: group.id,
    label: groupLabel(group.id),
    actions: (group.actions as readonly FlowAction[]).filter((action) => {
      if (!term) return true;
      return (
        action.toLowerCase().includes(term) || actionLabel(action).toLowerCase().includes(term)
      );
    }),
  }));
  return groups.filter((group) => group.actions.length > 0);
});

/** 面板里的动作顺序，键盘导航按它走；分组标题不占位。 */
const flatActions = computed(() => filtered.value.flatMap((group) => group.actions));

watch(open, async (value) => {
  if (!value) return;
  query.value = "";
  const index = flatActions.value.indexOf(props.modelValue);
  activeIndex.value = index >= 0 ? index : 0;
  await nextTick();
  searchInput.value?.focus();
});

watch([query, () => open.value], async () => {
  await nextTick();
  if (open.value && flatActions.value.length > 0 && activeIndex.value >= flatActions.value.length) {
    activeIndex.value = 0;
  }
});

function toggle() {
  open.value = !open.value;
}

function choose(action: FlowAction) {
  emit("update:modelValue", action);
  open.value = false;
}

function onSearchKeydown(event: KeyboardEvent) {
  const count = flatActions.value.length;
  if (event.key === "Escape") {
    open.value = false;
    return;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (count === 0) return;
    const step = event.key === "ArrowDown" ? 1 : -1;
    activeIndex.value = (activeIndex.value + step + count) % count;
    return;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    const action = flatActions.value[activeIndex.value];
    if (action) choose(action);
  }
}

/** 是否是这个动作的第几个命中——键盘高亮与鼠标悬停共用一个。 */
function actionIndex(action: FlowAction): number {
  return flatActions.value.indexOf(action);
}

const ALL_ACTIONS = FLOW_ACTIONS;
</script>

<template>
  <div ref="root" class="action-picker">
    <button
      type="button"
      class="action-trigger"
      :aria-label="$t('app.flowStepAction')"
      :aria-expanded="open"
      aria-haspopup="listbox"
      :title="currentLabel"
      @click="toggle"
    >
      <span class="action-value">{{ currentLabel }}</span>
      <ChevronDown :size="12" class="chevron" :class="{ flip: open }" />
    </button>

    <Teleport to="body">
      <Transition name="menu-pop">
        <div
          v-if="open"
          ref="panel"
          class="action-panel"
          :style="panelStyle"
          role="listbox"
          data-floating-panel
        >
          <label class="action-search">
            <Search :size="12" />
            <input
              ref="searchInput"
              v-model="query"
              type="search"
              :placeholder="$t('app.flowStepActionSearch')"
              autocomplete="off"
              @keydown="onSearchKeydown"
            />
          </label>
          <div class="action-list">
            <template v-for="group in filtered" :key="group.id">
              <p class="action-group">{{ group.label }}</p>
              <button
                v-for="action in group.actions"
                :key="action"
                type="button"
                role="option"
                class="action-option"
                :class="{
                  active: actionIndex(action) === activeIndex,
                  selected: action === modelValue,
                }"
                :aria-selected="action === modelValue"
                @click="choose(action)"
                @mouseenter="activeIndex = actionIndex(action)"
              >
                <span class="action-option-label">{{ actionLabel(action) }}</span>
                <span class="action-option-id mono">{{ action }}</span>
                <Check v-if="action === modelValue" :size="12" class="action-option-check" />
              </button>
            </template>
            <p v-if="!flatActions.length" class="action-empty">{{ $t("app.noOptions") }}</p>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.action-picker {
  position: relative;
  min-width: 0;
  flex: 0 0 auto;
}

.action-trigger {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 116px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  padding: 5px 9px;
  font-size: 11.5px;
  color: var(--text);
  text-align: left;
}

.action-trigger:hover {
  border-color: color-mix(in srgb, var(--line) 65%, var(--accent));
}

.action-value {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chevron {
  flex: 0 0 12px;
  color: var(--faint);
  transition: transform var(--motion-fast) var(--ease-out);
}

.chevron.flip {
  transform: rotate(180deg);
}

.action-panel {
  position: fixed;
  pointer-events: auto;
  z-index: 90;
  display: flex;
  flex-direction: column;
  max-height: 380px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
  box-shadow: var(--shadow-menu);
  padding: 4px;
  transform-origin: top center;
}

.action-search {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  margin-bottom: 4px;
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  color: var(--faint);
  flex: 0 0 auto;
}

.action-search input {
  flex: 1 1 auto;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--text);
  font-size: 11.5px;
  outline: none;
}

.action-list {
  overflow-y: auto;
  min-height: 0;
}

.action-group {
  margin: 6px 8px 3px;
  font-size: 9.5px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--faint);
}

.action-group:first-child {
  margin-top: 2px;
}

.action-option {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 5px 7px;
  border-radius: var(--radius-sm);
  color: var(--muted);
  font-size: 11.5px;
  text-align: left;
}

.action-option:hover,
.action-option.active {
  background: var(--surface-2);
  color: var(--text-secondary);
}

.action-option.selected {
  color: var(--text);
}

.action-option-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.action-option-id {
  font-size: 9.5px;
  color: var(--faint);
  flex: 0 0 auto;
}

.action-option-check {
  flex: 0 0 12px;
  color: var(--accent-text);
}

.action-empty {
  margin: 8px;
  font-size: 11px;
  color: var(--faint);
}

.menu-pop-leave-active {
  animation: action-pop-out var(--motion-fast) var(--ease-in) forwards;
  pointer-events: none;
}

.menu-pop-enter-active {
  animation: action-pop-in var(--motion-base) var(--ease-out);
}

/* Scoped styles scope keyframe names too, so this component declares its own
   pair rather than borrowing SelectField's. Both directions share one geometry,
   which is what keeps them reading as the same panel. */
@keyframes action-pop-in {
  from {
    opacity: 0;
    transform: translateY(calc(-1 * var(--motion-shift))) scale(var(--motion-pop-scale));
  }
}

@keyframes action-pop-out {
  to {
    opacity: 0;
    transform: translateY(calc(-1 * var(--motion-shift))) scale(var(--motion-pop-scale));
  }
}
</style>
