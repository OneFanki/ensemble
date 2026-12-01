<script setup lang="ts">
/**
 * One step of a flow, as an editable row.
 *
 * Pulled out of `FlowsPage` because the action set outgrew a single function: 29
 * actions × their own fields is a component, not a template block. The parent
 * owns the array; this owns one entry and never reorders it — moving a step is a
 * list operation and belongs where the list is.
 *
 * Fields are rendered from the action, not from a table of optional props: an
 * action shows exactly what it needs and nothing else. `setAction` clears the
 * payload fields the old action owned so a `value` typed for `fill` cannot
 * silently become an upload path or a page expression when the action changes.
 */
import type { FlowStep, WaitCondition } from "@shared/flows";
import { DEVICE_PRESETS } from "@shared/embedded";
import { FLOW_KEYS, WAIT_CONDITIONS, flowFilePaths } from "@shared/flows";
import { ArrowDown, ArrowUp, GripVertical, X } from "lucide-vue-next";
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import ActionPicker from "./ActionPicker.vue";
import Checkbox from "./ui/Checkbox.vue";
import IconButton from "./ui/IconButton.vue";
import SelectField from "./SelectField.vue";
import TextField from "./ui/TextField.vue";

const props = defineProps<{
  step: FlowStep;
  index: number;
  total: number;
  /** 搜索命中：非命中行淡化，命中行描边。 */
  matched?: boolean;
  searching?: boolean;
}>();

const emit = defineEmits<{
  remove: [];
  move: [delta: number];
  dragstart: [event: DragEvent];
  dragend: [];
}>();

const { t } = useI18n();

/** 哪些动作按元素定位。与 `validateStep` 的必填项保持同一批。 */
const TARGETED: ReadonlySet<FlowStep["action"]> = new Set([
  "click",
  "fill",
  "type",
  "select",
  "press",
  "hover",
  "scroll",
  "check",
  "drag",
  "setFiles",
  "wait",
  "read",
  "readAttr",
  "screenshot",
]);

const needsTarget = computed(() => TARGETED.has(props.step.action));

/**
 * Which text fields the current action can hold.
 *
 * Everything not listed is deleted when the action changes — that is the whole
 * point of the switch below. `label` / `text` / `selector` / `nth` are the
 * locator and survive, because switching from "click" to "hover" is the common
 * case and the locator is the part the author already typed.
 */
const PAYLOAD_FIELDS = [
  "value",
  "url",
  "option",
  "key",
  "condition",
  "expect",
  "status",
  "timeoutMs",
  "optional",
  "as",
  "deltaX",
  "deltaY",
  "checked",
  "fromSelector",
  "fromText",
  "toSelector",
  "toText",
  "accept",
  "ignoreCache",
  "width",
  "height",
  "submit",
  "method",
  "params",
] as const;

function setAction(action: FlowStep["action"]) {
  if (action === props.step.action) return;
  for (const field of PAYLOAD_FIELDS) delete props.step[field];
  props.step.action = action;
  // A couple of actions are useless without a starting value; filling it in
  // beats showing an empty row the author has to guess about.
  if (action === "reload") props.step.ignoreCache = false;
  if (action === "wait") props.step.condition = "visible";
  if (action === "check") props.step.checked = true;
  if (action === "dialog") props.step.accept = true;
}

/** Wait conditions the editor offers, straight from the shared list. */
const waitConditions = WAIT_CONDITIONS;

function conditionLabel(condition: WaitCondition): string {
  // 条件名本身是技术词，但「等文字」比「text」更像人话；两者都给。
  const key = `app.wait${condition.charAt(0).toUpperCase()}${condition.slice(1).replace(/-([a-z])/g, (_m, letter: string) => letter.toUpperCase())}`;
  return `${t(key)} · ${condition}`;
}

/** `expect` 只在比较类条件里有意义，可见性条件不需要它。 */
const needsExpect = computed(() =>
  ["text", "url", "value", "response"].includes(props.step.condition ?? ""),
);

/** `status` 只属于 response 条件。 */
const needsStatus = computed(() => props.step.condition === "response");

const fileCount = computed(() => flowFilePaths(props.step.value).length);

/** 单键建议；组合键由作者自己写，`isValidPressKey` 会在保存时判。 */
const keySuggestions = [
  ...FLOW_KEYS.filter((key) => key !== " "),
  "Control+a",
  "Control+c",
  "Control+v",
  "Shift+Tab",
];

/** 设备预设的键名列表；预设是编译期常量，不需要响应式。 */
const deviceOptions = DEVICE_PRESETS.flatMap((device) => (device.name ? [device.name] : []));

function numberOrUndefined(text: string): number | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  const value = Number(trimmed);
  return Number.isFinite(value) ? Math.trunc(value) : undefined;
}

const stepParamsText = computed(() =>
  props.step.params && Object.keys(props.step.params).length > 0
    ? JSON.stringify(props.step.params)
    : "",
);

/**
 * Keeps the last valid object while the author is mid-keystroke.
 *
 * A raw CDP step's parameters are one JSON field; parsing on every keystroke
 * would either drop the previous value or store `{}` for `{"fi`. Saving with
 * invalid JSON is refused by the same rule this keeps quiet about.
 */
function setStepParams(text: string) {
  const trimmed = text.trim();
  if (!trimmed) {
    delete props.step.params;
    return;
  }
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      props.step.params = parsed as Record<string, unknown>;
    }
  } catch {
    // 保留上一个有效值，别在半截 JSON 上清空。
  }
}

/** 哪几类字段一起出现——模板里用它把「载荷区」与「定位区」分开渲染。 */
const isReadFamily = computed(() =>
  ["read", "readAttr", "readConsole", "readRequests", "snapshot", "screenshot"].includes(
    props.step.action,
  ),
);
</script>

<template>
  <div
    class="step-editor"
    :class="{ matched, dimmed: searching && !matched }"
    :data-step-action="step.action"
  >
    <div class="step-top">
      <span
        class="step-grip"
        draggable="true"
        :title="$t('app.dragReorder')"
        :aria-label="$t('app.dragReorder')"
        @dragstart="emit('dragstart', $event)"
        @dragend="emit('dragend')"
      >
        <GripVertical :size="12" />
      </span>
      <span class="step-index mono">{{ index + 1 }}</span>
      <ActionPicker :model-value="step.action" @update:model-value="setAction" />
      <IconButton
        v-bind:ariaLabel="$t('app.flowStepMoveUp')"
        :title="$t('app.flowStepMoveUp')"
        :disabled="index === 0"
        @click="emit('move', -1)"
      >
        <ArrowUp :size="12" />
      </IconButton>
      <IconButton
        v-bind:ariaLabel="$t('app.flowStepMoveDown')"
        :title="$t('app.flowStepMoveDown')"
        :disabled="index === total - 1"
        @click="emit('move', 1)"
      >
        <ArrowDown :size="12" />
      </IconButton>
      <IconButton variant="danger" v-bind:ariaLabel="$t('app.flowStepRemove')" @click="emit('remove')">
        <X :size="12" />
      </IconButton>
    </div>

    <div class="step-fields">
      <!-- 定位区：动作需要元素时出现，切换动作时保留。 -->
      <template v-if="needsTarget">
        <TextField
          v-model="step.label"
          type="text"
          :placeholder="$t('app.flowStepLabel')"
          :disabled="['click', 'hover', 'read'].includes(step.action) && Boolean(step.text)"
        />
        <TextField
          v-if="['click', 'hover', 'read', 'readAttr'].includes(step.action)"
          v-model="step.text"
          type="text"
          :placeholder="$t('app.flowStepText')"
        />
        <TextField
          v-model="step.selector"
          mono
          type="text"
          :placeholder="$t('app.flowStepSelector')"
        />
        <TextField
          :model-value="step.nth === undefined ? '' : String(step.nth)"
          type="text"
          inputmode="numeric"
          :placeholder="$t('app.flowStepNth')"
          @update:model-value="step.nth = $event ? numberOrUndefined($event) : undefined"
        />
      </template>

      <TextField
        v-if="step.action === 'navigate'"
        v-model="step.url"
        class="full"
        mono
        type="text"
        :placeholder="$t('app.flowStepUrl')"
      />

      <!-- 填写与逐字输入：只有「是否逐字」与「是否回车」不同。 -->
      <TextField
        v-if="step.action === 'fill' || step.action === 'type'"
        v-model="step.value"
        class="full"
        mono
        type="text"
        :placeholder="$t('app.flowStepValue')"
      />
      <Checkbox v-if="step.action === 'type'" v-model="step.submit">
        {{ $t("app.flowStepSubmit") }}
      </Checkbox>

      <TextField
        v-if="step.action === 'select'"
        v-model="step.option"
        class="full"
        type="text"
        :placeholder="$t('app.flowStepOption')"
      />

      <template v-if="step.action === 'press'">
        <TextField
          v-model="step.key"
          class="full"
          mono
          type="text"
          :placeholder="$t('app.flowStepKeyPlaceholder')"
        />
        <div class="key-suggestions">
          <button
            v-for="key in keySuggestions"
            :key="key"
            type="button"
            class="key-chip mono"
            :class="{ active: step.key === key }"
            @click="step.key = key"
          >
            {{ key === " " ? "Space" : key }}
          </button>
        </div>
      </template>

      <template v-if="step.action === 'scroll'">
        <TextField
          :model-value="step.deltaX === undefined ? '' : String(step.deltaX)"
          type="text"
          inputmode="numeric"
          :placeholder="$t('app.flowStepDeltaX')"
          @update:model-value="step.deltaX = $event ? numberOrUndefined($event) : undefined"
        />
        <TextField
          :model-value="step.deltaY === undefined ? '' : String(step.deltaY)"
          type="text"
          inputmode="numeric"
          :placeholder="$t('app.flowStepDeltaY')"
          @update:model-value="step.deltaY = $event ? numberOrUndefined($event) : undefined"
        />
      </template>

      <Checkbox v-if="step.action === 'check'" :model-value="step.checked !== false"
        @update:model-value="step.checked = Boolean($event)">
        {{ $t("app.flowStepChecked") }}
      </Checkbox>

      <template v-if="step.action === 'drag'">
        <TextField
          v-model="step.fromSelector"
          class="full"
          mono
          type="text"
          :placeholder="$t('app.flowStepFromSelector')"
        />
        <TextField
          v-model="step.fromText"
          type="text"
          :placeholder="$t('app.flowStepFromText')"
        />
        <TextField
          v-model="step.toSelector"
          class="full"
          mono
          type="text"
          :placeholder="$t('app.flowStepToSelector')"
        />
        <TextField v-model="step.toText" type="text" :placeholder="$t('app.flowStepToText')" />
      </template>

      <template v-if="step.action === 'setFiles'">
        <textarea
          v-model="step.value"
          class="payload-value full"
          data-field="step-files"
          rows="3"
          spellcheck="false"
          :placeholder="$t('app.flowStepFiles')"
          :aria-label="$t('app.flowStepFiles')"
        ></textarea>
        <p class="field-hint">
          {{ $t("app.flowStepFilesCount", { count: fileCount }) }}
        </p>
      </template>

      <template v-if="step.action === 'dialog'">
        <SelectField
          :model-value="step.accept === false ? 'cancel' : 'accept'"
          :options="[
            { value: 'accept', label: $t('app.flowStepAccept') },
            { value: 'cancel', label: $t('app.flowStepDismiss') },
          ]"
          v-bind:ariaLabel="$t('app.flowStepDialogAnswer')"
          @update:model-value="step.accept = $event !== 'cancel'"
        />
        <TextField
          v-model="step.value"
          class="full"
          type="text"
          :placeholder="$t('app.flowStepPromptText')"
        />
      </template>

      <Checkbox v-if="step.action === 'reload'" v-model="step.ignoreCache">
        {{ $t("app.flowStepIgnoreCache") }}
      </Checkbox>

      <template v-if="step.action === 'wait'">
        <SelectField
          :model-value="step.condition ?? 'visible'"
          :options="waitConditions.map((condition) => ({ value: condition, label: conditionLabel(condition) }))"
          v-bind:ariaLabel="$t('app.flowStepCondition')"
          @update:model-value="step.condition = ($event as WaitCondition) ?? 'visible'"
        />
        <TextField
          v-if="needsExpect"
          v-model="step.expect"
          type="text"
          :placeholder="$t('app.flowStepExpect')"
        />
        <TextField
          v-if="needsStatus"
          :model-value="step.status === undefined ? '' : String(step.status)"
          type="text"
          inputmode="numeric"
          :placeholder="$t('app.flowStepStatus')"
          @update:model-value="step.status = $event ? numberOrUndefined($event) : undefined"
        />
        <TextField
          :model-value="step.timeoutMs === undefined ? '' : String(step.timeoutMs)"
          type="text"
          inputmode="numeric"
          :placeholder="$t('app.flowStepTimeout')"
          @update:model-value="step.timeoutMs = $event ? numberOrUndefined($event) : undefined"
        />
        <Checkbox v-model="step.optional">{{ $t("app.flowStepOptional") }}</Checkbox>
      </template>

      <!-- 读取区的载体：属性名、URL 过滤、设备名、环境 JSON。 -->
      <TextField
        v-if="step.action === 'readAttr'"
        v-model="step.value"
        class="full"
        mono
        type="text"
        :placeholder="$t('app.flowStepAttributeNames')"
      />
      <TextField
        v-if="step.action === 'readRequests'"
        v-model="step.value"
        type="text"
        :placeholder="$t('app.flowStepRequestFilter')"
      />
      <TextField
        v-if="step.action === 'readRequests'"
        :model-value="step.status === undefined ? '' : String(step.status)"
        type="text"
        inputmode="numeric"
        :placeholder="$t('app.flowStepStatus')"
        @update:model-value="step.status = $event ? numberOrUndefined($event) : undefined"
      />
      <template v-if="step.action === 'device'">
        <SelectField
          :model-value="step.value || 'none'"
          :options="[
            { value: 'none', label: $t('app.flowStepDeviceClear') },
            ...deviceOptions.map((name) => ({ value: name, label: name })),
          ]"
          v-bind:ariaLabel="$t('app.flowStepDevice')"
          @update:model-value="step.value = $event === 'none' ? undefined : ($event ?? undefined)"
        />
      </template>
      <TextField
        v-if="step.action === 'emulation'"
        v-model="step.value"
        class="full"
        mono
        type="text"
        :placeholder='{"timezone": "Asia/Tokyo"}'
      />
      <template v-if="step.action === 'viewport'">
        <TextField
          :model-value="step.width === undefined ? '' : String(step.width)"
          type="text"
          inputmode="numeric"
          :placeholder="$t('app.flowStepWidth')"
          @update:model-value="step.width = $event ? numberOrUndefined($event) : undefined"
        />
        <TextField
          :model-value="step.height === undefined ? '' : String(step.height)"
          type="text"
          inputmode="numeric"
          :placeholder="$t('app.flowStepHeight')"
          @update:model-value="step.height = $event ? numberOrUndefined($event) : undefined"
        />
      </template>

      <textarea
        v-if="step.action === 'evaluate' || step.action === 'script'"
        v-model="step.value"
        class="payload-value full"
        data-field="step-body"
        :rows="step.action === 'script' ? 5 : 3"
        spellcheck="false"
        :placeholder="step.action === 'script' ? $t('app.flowStepScript') : $t('app.flowStepExpression')"
        :aria-label="step.action === 'script' ? $t('app.flowStepScript') : $t('app.flowStepExpression')"
      ></textarea>
      <TextField
        v-if="step.action === 'evaluate' || step.action === 'script'"
        :model-value="step.timeoutMs === undefined ? '' : String(step.timeoutMs)"
        type="text"
        inputmode="numeric"
        :placeholder="$t('app.flowStepTimeout')"
        @update:model-value="step.timeoutMs = $event ? numberOrUndefined($event) : undefined"
      />

      <!-- 原始 CDP：方法名 + 参数，两个字段就是协议的全部。 -->
      <template v-if="step.action === 'cdp'">
        <TextField
          v-model="step.method"
          class="full"
          mono
          type="text"
          placeholder="DOM.setFileInputFiles"
        />
        <TextField
          :model-value="stepParamsText"
          class="full"
          mono
          type="text"
          placeholder='{"files": ["C:\\tmp\\a.txt"], "backendNodeId": 123}'
          @update:model-value="setStepParams"
        />
      </template>

      <TextField
        v-if="isReadFamily || step.action === 'evaluate' || step.action === 'script'"
        v-model="step.as"
        mono
        type="text"
        :placeholder="$t('app.flowStepAs')"
      />
    </div>
  </div>
</template>

<style scoped>
.step-editor {
  border: 1px solid var(--line-soft);
  border-radius: var(--radius);
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  transition:
    opacity var(--motion-fast) var(--ease-out),
    border-color var(--motion-base) var(--ease-out);
}

/* 搜索时非命中行淡化但不隐藏：隐藏会打乱拖拽与上下文的相对位置，
   而作者常靠邻居步骤确认「我找的是不是这一条」。 */
.step-editor.dimmed {
  opacity: 0.35;
}

.step-editor.matched {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--line));
  box-shadow: inset 2px 0 0 var(--accent);
}

/* Drag handle: rows are full of inputs, so only the grip starts a drag. */
.step-grip {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  color: var(--faint);
  cursor: grab;
}

.step-grip:active {
  cursor: grabbing;
}

.step-top {
  display: flex;
  align-items: center;
  gap: 8px;
}

.step-index {
  width: 18px;
  color: var(--faint);
  font-size: 10px;
  flex: none;
}

.step-fields {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.step-fields :deep(.input) {
  flex: 1 1 160px;
  min-width: 120px;
}

.step-fields .full {
  flex: 1 1 100%;
}

.payload-value {
  flex: 1 1 100%;
  min-height: 72px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  padding: 7px 9px;
  font-size: 11.5px;
  font-family: var(--font-mono);
  color: var(--text);
  outline: 0;
  resize: vertical;
  transition: border-color var(--motion-base) var(--ease-out);
}

.payload-value:focus {
  border-color: var(--accent);
}

.field-hint {
  flex: 1 1 100%;
  margin: 0;
  font-size: 10.5px;
  color: var(--faint);
}

.key-suggestions {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  flex: 1 1 100%;
}

.key-chip {
  border: 1px solid var(--line);
  border-radius: 999px;
  background: transparent;
  padding: 2px 8px;
  font-size: 10px;
  color: var(--faint);
}

.key-chip:hover {
  color: var(--text-secondary);
  border-color: color-mix(in srgb, var(--line) 65%, var(--accent));
}

.key-chip.active {
  color: var(--accent-text);
  border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}
</style>
