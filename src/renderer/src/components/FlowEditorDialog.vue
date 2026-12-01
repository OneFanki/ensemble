<script setup lang="ts">
/**
 * 流程编辑弹窗：名称、站点、参数，以及一串步骤。
 *
 * 从 `FlowsPage` 拆出来，因为编辑器自己现在长得比列表页还大：29 个动作、步骤
 * 搜索、拖拽排序。页面负责「有哪些流程」，这里负责「这一份流程长什么样」。
 *
 * The saved shape is exactly what the MCP tools write, so a flow authored by an AI
 * opens here and one authored here runs from `run_flow`.
 */
import type { Flow, FlowParam, FlowStep } from "@shared/flows";
import { FLOW_TEXT_FIELDS, summarizeStep } from "@shared/flows";
import { Plus, Search, X } from "lucide-vue-next";
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import FlowStepEditor from "./FlowStepEditor.vue";
import Modal from "./Modal.vue";
import SelectField from "./SelectField.vue";
import AppButton from "./ui/AppButton.vue";
import Checkbox from "./ui/Checkbox.vue";
import FormField from "./ui/FormField.vue";
import IconButton from "./ui/IconButton.vue";
import LinkButton from "./ui/LinkButton.vue";
import TextField from "./ui/TextField.vue";

const props = defineProps<{
  flow: Flow | "new";
  sites: Array<{ id: string; name: string; baseUrl: string }>;
  saving: boolean;
  error: string;
}>();

const emit = defineEmits<{
  close: [];
  save: [
    draft: {
      id?: string;
      siteId: string;
      name: string;
      description: string;
      params: FlowParam[];
      steps: FlowStep[];
    },
  ];
}>();

const { t } = useI18n();

const draft = ref<{
  id?: string;
  siteId: string;
  name: string;
  description: string;
  params: FlowParam[];
  steps: FlowStep[];
}>({
  siteId: "",
  name: "",
  description: "",
  params: [],
  steps: [],
});

watch(
  () => props.flow,
  (flow) => {
    if (flow === "new") {
      draft.value = {
        siteId: props.sites[0]?.id ?? "",
        name: "",
        description: "",
        params: [],
        steps: [{ action: "navigate", url: "/" }],
      };
      return;
    }
    draft.value = {
      id: flow.id,
      siteId: flow.siteId,
      name: flow.name,
      description: flow.description,
      params: flow.params.map((param) => ({ ...param })),
      steps: flow.steps.map((step) => ({ ...step })),
    };
  },
  { immediate: true },
);

const siteOptions = computed(() =>
  props.sites.map((site) => ({ value: site.id, label: site.name, hint: site.baseUrl })),
);

function addParam() {
  draft.value.params.push({ name: "", label: "" });
}

function addStep() {
  draft.value.steps.push({ action: "fill", label: "", value: "" });
  // 新步骤总是加在末尾，但它才是作者下一步要动的东西：滚过去，别让人自己找。
  void nextTick(() => {
    stepElements.value[stepElements.value.length - 1]?.scrollIntoView({
      block: "nearest",
      behavior: "smooth",
    });
  });
}

function removeStep(index: number) {
  draft.value.steps.splice(index, 1);
}

function moveStep(index: number, delta: number) {
  const next = index + delta;
  const steps = draft.value.steps;
  if (next < 0 || next >= steps.length) return;
  const [item] = steps.splice(index, 1);
  if (item) steps.splice(next, 0, item);
}

/* ------------------------------------------------------------------ 搜索 -- */

const search = ref("");
const activeMatch = ref(0);
const stepElements = ref<HTMLElement[]>([]);

/**
 * 一步是否命中搜索。
 *
 * 匹配的是「这一步在做什么」的全部文字载体：动作标签与动作名、备注、定位
 * 文字，以及所有能填文字的字段（值、地址、选项、断言、变量名）。作者找步骤
 * 时手里握着的往往是其中任意一个。
 */
function stepMatches(step: FlowStep, index: number): boolean {
  const term = search.value.trim().toLowerCase();
  if (!term) return false;
  const label = t(`app.action${step.action.charAt(0).toUpperCase()}${step.action.slice(1)}`);
  const parts: string[] = [String(index + 1), step.action, label, step.note ?? ""];
  for (const field of FLOW_TEXT_FIELDS) {
    const value = step[field];
    if (typeof value === "string") parts.push(value);
  }
  if (step.key) parts.push(step.key);
  if (step.as) parts.push(step.as);
  if (step.method) parts.push(step.method);
  const summary = summarizeStep(step);
  parts.push(summary.target, summary.detail ?? "");
  return parts.some((part) => part.toLowerCase().includes(term));
}

const matches = computed(() =>
  search.value.trim()
    ? draft.value.steps.map((step, index) => (stepMatches(step, index) ? index : -1)).filter((i) => i >= 0)
    : [],
);

watch(search, () => {
  activeMatch.value = 0;
  void scrollToActiveMatch();
});

function scrollToActiveMatch() {
  const index = matches.value[activeMatch.value];
  if (index === undefined) return;
  const element = stepElements.value[index];
  element?.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

function cycleMatch(delta: number) {
  const count = matches.value.length;
  if (count === 0) return;
  activeMatch.value = (activeMatch.value + delta + count) % count;
  void nextTick(scrollToActiveMatch);
}

/** Enter 下一个、Shift+Enter 上一个：搜索框里最顺手的两个键。 */
function onSearchKeydown(event: KeyboardEvent) {
  if (event.key === "Enter") {
    event.preventDefault();
    cycleMatch(event.shiftKey ? -1 : 1);
    return;
  }
  if (event.key === "Escape" && search.value) {
    event.preventDefault();
    search.value = "";
  }
}

/* ---------------------------------------------------------------- 拖拽 -- */

const draggedStepIndex = ref<number | null>(null);
const dropStepIndex = ref<number | null>(null);

function onStepDragStart(index: number, event: DragEvent): void {
  draggedStepIndex.value = index;
  event.dataTransfer?.setData("text/plain", String(index));
  if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
}

function onStepDragOver(index: number, event: DragEvent): void {
  if (draggedStepIndex.value === null || draggedStepIndex.value === index) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
  dropStepIndex.value = index;
}

function onStepDragLeave(index: number): void {
  if (dropStepIndex.value === index) dropStepIndex.value = null;
}

function onStepDrop(index: number): void {
  const from = draggedStepIndex.value;
  onStepDragEnd();
  if (from === null || from === index) return;
  const steps = draft.value.steps;
  const [item] = steps.splice(from, 1);
  if (item) steps.splice(index, 0, item);
}

function onStepDragEnd(): void {
  draggedStepIndex.value = null;
  dropStepIndex.value = null;
}

function submit() {
  emit("save", {
    ...(draft.value.id ? { id: draft.value.id } : {}),
    siteId: draft.value.siteId,
    name: draft.value.name,
    description: draft.value.description,
    params: draft.value.params,
    steps: draft.value.steps,
  });
}
</script>

<template>
  <Modal
    :open="true"
    :title="flow === 'new' ? $t('app.newFlow') : $t('app.editFlow')"
    width="780px"
    @close="emit('close')"
  >
    <div class="editor">
      <div class="editor-row">
        <FormField grow :label="$t('app.flowName')">
          <TextField v-model="draft.name" type="text" :placeholder="$t('app.flowNamePlaceholder')" />
        </FormField>
        <FormField :label="$t('app.flowSite')">
          <SelectField
            :model-value="draft.siteId || undefined"
            :options="siteOptions"
            v-bind:ariaLabel="$t('app.flowSite')"
            @update:model-value="draft.siteId = $event ?? ''"
          />
        </FormField>
      </div>
      <FormField :label="$t('app.flowDescription')">
        <TextField
          v-model="draft.description"
          type="text"
          :placeholder="$t('app.flowDescriptionPlaceholder')"
        />
      </FormField>

      <div class="block">
        <div class="block-head">
          <span class="block-title">{{ $t("app.flowParams") }}</span>
          <LinkButton @click="addParam">
            <Plus :size="11" />
            {{ $t("app.flowParamAdd") }}
          </LinkButton>
        </div>
        <p v-if="!draft.params.length" class="hint">{{ $t("app.flowAddParamFirst") }}</p>
        <div v-for="(param, index) in draft.params" :key="index" class="param-row">
          <TextField v-model="param.name" mono type="text" :placeholder="$t('app.flowParamName')" />
          <TextField v-model="param.label" type="text" :placeholder="$t('app.flowParamLabel')" />
          <TextField v-model="param.default" type="text" :placeholder="$t('app.flowParamDefault')" />
          <Checkbox v-model="param.required">{{ $t("app.flowParamRequired") }}</Checkbox>
          <Checkbox v-model="param.secret">{{ $t("app.flowParamSecret") }}</Checkbox>
          <IconButton
            variant="danger"
            v-bind:ariaLabel="$t('app.flowParamRemove')"
            @click="draft.params.splice(index, 1)"
          >
            <X :size="12" />
          </IconButton>
        </div>
      </div>

      <div class="block">
        <div class="block-head">
          <span class="block-title">{{ $t("app.flowSteps") }}</span>
          <LinkButton @click="addStep">
            <Plus :size="11" />
            {{ $t("app.flowStepAdd") }}
          </LinkButton>
        </div>

        <!--
          搜索放在步骤区标题下、步骤之上：它筛的就是下面这一串，位置本身说明
          作用范围。行不隐藏，只淡化——隐藏会打乱拖拽与上下文。
        -->
        <label v-if="draft.steps.length > 2" class="step-search">
          <Search :size="12" />
          <input
            v-model="search"
            type="search"
            :placeholder="$t('app.flowStepSearch')"
            autocomplete="off"
            @keydown="onSearchKeydown"
          />
          <span v-if="search.trim()" class="step-search-count mono">
            {{ matches.length ? activeMatch + 1 : 0 }} / {{ matches.length }}
          </span>
        </label>

        <div
          v-for="(step, index) in draft.steps"
          :key="index"
          :ref="(el) => (stepElements[index] = el as HTMLElement)"
          :class="{ dragging: draggedStepIndex === index, drop: dropStepIndex === index }"
          @dragover="onStepDragOver(index, $event)"
          @dragleave="onStepDragLeave(index)"
          @drop.prevent="onStepDrop(index)"
        >
          <FlowStepEditor
            :step="step"
            :index="index"
            :total="draft.steps.length"
            :searching="Boolean(search.trim())"
            :matched="matches.includes(index)"
            @remove="removeStep(index)"
            @move="moveStep(index, $event)"
            @dragstart="onStepDragStart(index, $event)"
            @dragend="onStepDragEnd"
          />
        </div>
        <p v-if="search.trim() && matches.length === 0" class="hint">
          {{ $t("app.flowStepSearchEmpty") }}
        </p>
      </div>
      <p v-if="error" class="run-error">{{ error }}</p>
    </div>
    <template #footer>
      <span class="spacer"></span>
      <AppButton @click="emit('close')">{{ $t("app.cancel") }}</AppButton>
      <AppButton variant="primary" :disabled="saving" @click="submit">
        {{ $t("app.save") }}
      </AppButton>
    </template>
  </Modal>
</template>

<style scoped>
.editor {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: min(64vh, 580px);
  overflow-y: auto;
}

.editor-row {
  display: flex;
  gap: 10px;
}

/* The editor's fields are denser than a form's: a step row holds several of them
   and the dialog is already 780px of columns. */
.editor :deep(.field) {
  gap: 5px;
}

.editor :deep(.label) {
  font-size: 11px;
  letter-spacing: 0;
  text-transform: none;
  color: var(--faint);
}

.editor :deep(.input) {
  padding: 6px 9px;
  font-size: 12px;
}

.block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.block-head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.block-title {
  margin: 0;
  font-size: 10.5px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--faint);
}

.block-head .link-btn {
  margin-left: auto;
}

.param-row {
  display: grid;
  grid-template-columns: 110px 1fr 1fr auto auto auto;
  gap: 6px;
  align-items: center;
}

/* The two checkboxes are the densest in the app: they share a row with three
   inputs, so they take the quieter colour the editor uses for its captions. */
.param-row :deep(.check) {
  font-size: 11px;
  color: var(--faint);
}

.step-search {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 9px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--line-soft);
  background: var(--bg-elevated);
  color: var(--faint);
}

.step-search:focus-within {
  border-color: var(--accent);
}

.step-search input {
  flex: 1 1 auto;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--text);
  font-size: 11.5px;
  outline: none;
}

.step-search-count {
  font-size: 10px;
  color: var(--faint);
  flex: 0 0 auto;
}

.dragging {
  opacity: 0.5;
}

/* Insertion line at the top of the step the drag would land on. */
.drop {
  box-shadow: inset 0 2px 0 var(--accent);
}

.hint {
  margin: 0;
  font-size: 11px;
  color: var(--faint);
  line-height: 1.55;
}

.run-error {
  margin: 0;
  font-size: 11.5px;
  color: var(--red);
  line-height: 1.5;
}
</style>
