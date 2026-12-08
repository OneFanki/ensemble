<script setup lang="ts">
import type { Flow, FlowParam, FlowStep } from "@shared/flows";
import { FLOW_TEXT_FIELDS, summarizeStep } from "@shared/flows";
import type { Identity, Site } from "@shared/types";
import { Download, ListChecks, Pencil, Play, Plus, Search, Trash2 } from "lucide-vue-next";
import { computed, nextTick, ref, watch, watchEffect } from "vue";
import { useI18n } from "vue-i18n";
import FlowEditorDialog from "./FlowEditorDialog.vue";
import GroupCollapseAll from "./GroupCollapseAll.vue";
import Modal from "./Modal.vue";
import SelectField from "./SelectField.vue";
import AppButton from "./ui/AppButton.vue";
import EmptyState from "./ui/EmptyState.vue";
import FormField from "./ui/FormField.vue";
import GroupHeader from "./ui/GroupHeader.vue";
import IconButton from "./ui/IconButton.vue";
import PageHeader from "./ui/PageHeader.vue";
import SplitPane from "./ui/SplitPane.vue";
import TextField from "./ui/TextField.vue";
import { useGroupCollapse } from "../composables/useGroupCollapse";
import { useConfirmStore } from "../stores/confirm";
import { useNavigationStore } from "../stores/navigation";
import { useWorkspaceStore } from "../stores/workspace";

/**
 * Flows: the fourth kind of asset, next to sites, accounts and views.
 *
 * A site says where to go and how to sign in. An account says who. A view says
 * what to look at together. A flow says what to do — the sequence an AI worked
 * out on this particular admin console, kept so it does not have to be worked
 * out again. It belongs to a site because the steps reference that site's DOM and
 * mean nothing anywhere else.
 *
 * This page owns the list, the detail pane and the run dialog. The editor is its
 * own component (`FlowEditorDialog`): 29 actions' worth of fields is a component
 * by itself, and keeping it here made one file hold two unrelated jobs.
 */
const store = useWorkspaceStore();
const confirm = useConfirmStore();
const navigation = useNavigationStore();
const { t } = useI18n();

const selectedId = ref("");
const editing = ref<Flow | "new" | null>(null);
const running = ref<Flow | null>(null);
const runParams = ref<Record<string, string>>({});
const runIdentityId = ref<string>("");
const runResult = ref<{ ok: boolean; index?: number; reason?: string; steps: number } | null>(null);
const runError = ref("");

const flows = computed(() => store.flows);

/** Grouped by site: a flow is useless without knowing which console it drives. */
const groups = computed(() => {
  const bySite = new Map<string, Flow[]>();
  for (const flow of flows.value) {
    const list = bySite.get(flow.siteId) ?? [];
    list.push(flow);
    bySite.set(flow.siteId, list);
  }
  return [...bySite.entries()].map(([siteId, items]) => ({
    siteId,
    name: store.sites.find((site) => site.id === siteId)?.name ?? "—",
    flows: items,
  }));
});

const groupCollapse = useGroupCollapse("ensemble.groups.flows");
const groupKeys = computed(() => groups.value.map((group) => group.siteId));
const allCollapsed = computed(() => groupCollapse.allCollapsed(groupKeys.value));

const selected = computed<Flow | undefined>(
  () => flows.value.find((flow) => flow.id === selectedId.value) ?? flows.value[0],
);

watchEffect(() => {
  const current = selected.value;
  if (current && current.id !== selectedId.value) selectedId.value = current.id;
});

const selectedSite = computed<Site | undefined>(() =>
  store.sites.find((site) => site.id === selected.value?.siteId),
);

/** Accounts of the flow's site; the run dialog offers them, first one by default. */
const runnableIdentities = computed<Identity[]>(() =>
  selected.value
    ? store.identities.filter((identity) => identity.siteId === selected.value?.siteId)
    : [],
);

function flowSiteName(flow: Flow): string {
  return store.sites.find((site) => site.id === flow.siteId)?.name ?? "—";
}

function stepSummary(step: FlowStep) {
  return summarizeStep(step);
}

function actionLabel(action: FlowStep["action"]): string {
  const key = `app.action${action.charAt(0).toUpperCase()}${action.slice(1)}`;
  return t(key);
}

/* ------------------------------------------------------- detail: search -- */

const search = ref("");
const activeMatch = ref(0);
const stepElements = ref<HTMLElement[]>([]);

/** 详情页找「第几步」用，匹配面与编辑器里的搜索一致。 */
function stepMatches(step: FlowStep, index: number): boolean {
  const term = search.value.trim().toLowerCase();
  if (!term) return false;
  const label = actionLabel(step.action);
  const parts: string[] = [String(index + 1), step.action, label, step.note ?? ""];
  for (const field of FLOW_TEXT_FIELDS) {
    const value = step[field];
    if (typeof value === "string") parts.push(value);
  }
  if (step.key) parts.push(step.key);
  if (step.as) parts.push(step.as);
  if (step.method) parts.push(step.method);
  const summary = stepSummary(step);
  parts.push(summary.target, summary.detail ?? "");
  return parts.some((part) => part.toLowerCase().includes(term));
}

const matches = computed(() => {
  const flow = selected.value;
  if (!flow || !search.value.trim()) return [];
  return flow.steps
    .map((step, index) => (stepMatches(step, index) ? index : -1))
    .filter((index) => index >= 0);
});

function scrollToActiveMatch() {
  const index = matches.value[activeMatch.value];
  if (index === undefined) return;
  stepElements.value[index]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

function cycleMatch(delta: number) {
  const count = matches.value.length;
  if (count === 0) return;
  activeMatch.value = (activeMatch.value + delta + count) % count;
  void nextTick(scrollToActiveMatch);
}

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

// 换流程时清掉搜索：不然上一份流程的命中数会照在这份上，看起来像没找到。
watch(selectedId, () => {
  search.value = "";
  activeMatch.value = 0;
});
watch(search, () => {
  activeMatch.value = 0;
});

/* ------------------------------------------------------------------ run -- */

function openRun(flow: Flow) {
  running.value = flow;
  runResult.value = null;
  runError.value = "";
  const values: Record<string, string> = {};
  for (const param of flow.params) values[param.name] = param.default ?? "";
  runParams.value = values;
  const first = store.identities.find((identity) => identity.siteId === flow.siteId);
  runIdentityId.value = first?.id ?? "";
}

async function confirmRun() {
  const flow = running.value;
  if (!flow) return;
  runError.value = "";
  const outcome = await store.runFlow({
    flowId: flow.id,
    ...(runIdentityId.value ? { identityId: runIdentityId.value } : {}),
    params: runParams.value,
  });
  if (!outcome) {
    runError.value = t("app.toastRequestFailed");
    return;
  }
  runResult.value = {
    ok: outcome.run.ok,
    ...(outcome.run.failedAt !== undefined ? { index: outcome.run.failedAt + 1 } : {}),
    ...(outcome.run.reason ? { reason: outcome.run.reason } : {}),
    steps: outcome.run.steps.length,
  };
  if (outcome.run.ok) {
    store.notify(t("app.flowRunDone", { count: outcome.run.steps.length }), "success");
  } else {
    store.notify(t("app.flowRunFailedShort", { index: (outcome.run.failedAt ?? 0) + 1 }), "error");
  }
}

async function removeFlow(flow: Flow) {
  const accepted = await confirm.ask({
    title: t("app.delete"),
    body: t("app.flowDeleteConfirm", { name: flow.name }),
    confirmLabel: t("app.delete"),
    tone: "danger",
  });
  if (!accepted) return;
  await store.deleteFlow(flow.id);
}

async function exportPlaywright(flow: Flow) {
  const outcome = await store.exportFlowPlaywright(flow.id);
  if (!outcome || outcome.canceled || !outcome.path) return;
  store.notify(t("app.flowExportPlaywrightDone", { path: outcome.path }), "success");
}

/* --------------------------------------------------------------- editor -- */

const editorError = ref("");

function openEditor(flow?: Flow) {
  editorError.value = "";
  editing.value = flow ?? "new";
}

async function saveDraft(draft: {
  id?: string;
  siteId: string;
  name: string;
  description: string;
  params: FlowParam[];
  steps: FlowStep[];
}) {
  editorError.value = "";
  const saved = await store.saveFlow(draft);
  if (saved === undefined) return;
  editing.value = null;
}
</script>

<template>
  <section class="page flows">
    <PageHeader :title="$t('app.flows')">
      <template #actions>
        <GroupCollapseAll
          v-if="groups.length > 1"
          :all-collapsed="allCollapsed"
          @toggle="groupCollapse.toggleAll(groupKeys)"
        />
        <!-- The empty state below carries this action, next to the sentence that
             explains it. One page with the same button in both places asks the
             user which one is the real one. -->
        <AppButton
          v-if="flows.length"
          variant="primary"
          :disabled="!store.sites.length"
          :title="store.sites.length ? '' : $t('app.flowNoSite')"
          @click="openEditor()"
        >
          <Plus :size="13" />
          {{ $t("app.newFlow") }}
        </AppButton>
      </template>
    </PageHeader>

    <!--
      With no site, "new flow" cannot be the suggestion: a flow has to belong to
      one, so the button would only ever be inert. The empty state points at the
      thing that is actually missing instead, which is also why it is the only
      place the action appears while there is nothing to list.
    -->
    <EmptyState
      v-if="!flows.length"
      :text="store.sites.length ? $t('app.flowsEmpty') : $t('app.flowsEmptyNoSite')"
    >
      <template #icon><ListChecks :size="22" /></template>
      <AppButton v-if="store.sites.length" variant="primary" @click="openEditor()">
        <Plus :size="13" />
        {{ $t("app.newFlow") }}
      </AppButton>
      <AppButton v-else variant="primary" @click="navigation.navigate('sites')">
        {{ $t("app.flowGoToSites") }}
      </AppButton>
    </EmptyState>

    <SplitPane v-else dense>
      <template #list>
        <div class="flow-list" role="listbox" :aria-label="$t('app.flows')">
          <template v-for="group in groups" :key="group.siteId">
            <GroupHeader
              :name="group.name"
              :count="group.flows.length"
              :collapsed="groupCollapse.isCollapsed(group.siteId)"
              @toggle="groupCollapse.toggle(group.siteId)"
            />
            <button
              v-for="flow in groupCollapse.isCollapsed(group.siteId) ? [] : group.flows"
              :key="flow.id"
              type="button"
              role="option"
              class="flow-row"
              :class="{ selected: flow.id === selected?.id }"
              :aria-selected="flow.id === selected?.id"
              @click="selectedId = flow.id"
            >
              <span class="flow-copy">
                <span class="flow-name">{{ flow.name }}</span>
                <span class="flow-sub mono">
                  {{ $t("app.flowStepsCount", { count: flow.steps.length }) }}
                  <template v-if="flow.params.length">
                    · {{ $t("app.flowParamsCount", { count: flow.params.length }) }}
                  </template>
                </span>
              </span>
            </button>
          </template>
        </div>
      </template>

      <template #detail>
        <div v-if="selected" class="detail">
          <div class="detail-head">
            <div class="detail-copy">
              <h2>{{ selected.name }}</h2>
              <p class="detail-sub">
                {{ flowSiteName(selected) }} ·
                {{ $t("app.flowStepsCount", { count: selected.steps.length }) }}
              </p>
              <p v-if="selected.description" class="detail-desc">{{ selected.description }}</p>
            </div>
            <div class="detail-actions">
              <AppButton
                size="sm"
                :disabled="store.busy === 'flow' || !runnableIdentities.length"
                @click="openRun(selected)"
              >
                <Play :size="11" />
                {{ $t("app.flowRun") }}
              </AppButton>
              <IconButton :ariaLabel="$t('app.edit')" @click="openEditor(selected)">
                <Pencil :size="12" />
              </IconButton>
              <IconButton :ariaLabel="$t('app.flowExportPlaywright')" @click="exportPlaywright(selected)">
                <Download :size="12" />
              </IconButton>
              <IconButton variant="danger" :ariaLabel="$t('app.delete')" @click="removeFlow(selected)">
                <Trash2 :size="12" />
              </IconButton>
            </div>
          </div>

          <div v-if="selected.params.length" class="block">
            <p class="block-title">{{ $t("app.flowParams") }}</p>
            <div class="param-list">
              <span
                v-for="param in selected.params"
                :key="param.name"
                class="param-chip"
                :class="{ secret: param.secret }"
              >
                <span class="param-name mono">{{ param.name }}</span>
                <span class="param-label">{{ param.label }}</span>
                <span v-if="param.required" class="param-flag">{{
                  $t("app.flowParamRequiredShort")
                }}</span>
              </span>
            </div>
          </div>

          <div class="block">
            <div class="block-head">
              <p class="block-title">{{ $t("app.flowSteps") }}</p>
            </div>
            <!-- 搜索只在步骤够多时出现：两三个步骤一眼看得完，一个搜索框只会多一层干扰。 -->
            <label v-if="selected.steps.length > 6" class="step-search">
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
            <ol class="steps">
              <li
                v-for="(step, index) in selected.steps"
                :key="index"
                :ref="(el) => (stepElements[index] = el as HTMLElement)"
                class="step"
                :class="{
                  matched: matches.includes(index),
                  dimmed: Boolean(search.trim()) && !matches.includes(index),
                }"
              >
                <span class="step-index mono">{{ index + 1 }}</span>
                <span class="step-action">{{ actionLabel(step.action) }}</span>
                <span class="step-target mono">{{ stepSummary(step).target }}</span>
                <span v-if="stepSummary(step).detail" class="step-detail">
                  {{ stepSummary(step).detail }}
                </span>
              </li>
            </ol>
          </div>
        </div>
      </template>
    </SplitPane>

    <!-- Run: parameters first, because a flow is a template rather than a macro
         with hard-coded values. -->
    <Modal
      v-if="running"
      :open="true"
      :title="$t('app.flowRunTitle')"
      :description="running.name"
      width="520px"
      @close="running = null"
    >
      <div class="run-form">
        <FormField v-if="runnableIdentities.length > 1" :label="$t('app.flowRunIdentity')">
          <SelectField
            :model-value="runIdentityId || undefined"
            :options="runnableIdentities.map((i) => ({ value: i.id, label: i.name, hint: i.username }))"
            :aria-label="$t('app.flowRunIdentity')"
            @update:model-value="runIdentityId = $event ?? ''"
          />
        </FormField>
        <p v-else-if="runnableIdentities.length === 1" class="run-note">
          {{ $t("app.flowRunIdentity") }}：{{ runnableIdentities[0]?.name }}
        </p>
        <p v-else class="run-note">{{ $t("app.flowNoSite") }}</p>

        <p v-if="!running.params.length" class="run-note">{{ $t("app.flowRunNoParams") }}</p>
        <FormField v-for="param in running.params" :key="param.name">
          <template #label>
            {{ param.label }}
            <span class="field-var mono">{{ param.name }}</span>
            <span v-if="param.required" class="param-flag">{{
              $t("app.flowParamRequiredShort")
            }}</span>
          </template>
          <TextField
            v-model="runParams[param.name]"
            :type="param.secret ? 'password' : 'text'"
            :placeholder="param.default ?? ''"
            autocomplete="off"
          />
        </FormField>

        <p v-if="runError" class="run-error">{{ runError }}</p>
        <p v-if="runResult && !runResult.ok" class="run-error">
          {{ $t("app.flowRunFailed", { index: runResult.index ?? 0, reason: runResult.reason ?? "" }) }}
        </p>
        <p v-else-if="runResult?.ok" class="run-ok">
          {{ $t("app.flowRunDone", { count: runResult.steps }) }}
        </p>
      </div>
      <template #footer>
        <span class="spacer"></span>
        <AppButton @click="running = null">{{ $t("app.close") }}</AppButton>
        <AppButton
          variant="primary"
          :disabled="store.busy === 'flow' || !runnableIdentities.length"
          @click="confirmRun"
        >
          <Play :size="12" />
          {{ store.busy === "flow" ? $t("app.flowRunning") : $t("app.flowRun") }}
        </AppButton>
      </template>
    </Modal>

    <!-- Editor: the same shape the MCP tools write, so a flow saved by an AI can
         be opened and fixed here, and vice versa. -->
    <FlowEditorDialog
      v-if="editing"
      :flow="editing"
      :sites="store.sites"
      :saving="store.busy === 'flow'"
      :error="editorError"
      @close="editing = null"
      @save="saveDraft"
    />
  </section>
</template>

<style scoped>
.flow-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-height: 0;
  padding-right: 2px;
}

.flow-row {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 9px;
  border-radius: var(--radius);
  border: 1px solid transparent;
  text-align: left;
  color: var(--text-secondary);
}

.flow-row:hover {
  background: var(--surface-2);
}

.flow-row.selected {
  background: var(--surface-3);
  border-color: var(--line);
  color: var(--text);
}

.flow-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.flow-name {
  font-size: 12.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.flow-sub {
  font-size: 10px;
  color: var(--faint);
}

.detail {
  border: 1px solid var(--line-soft);
  border-radius: var(--radius-lg);
  background: var(--surface);
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-height: 0;
  overflow-y: auto;
}

.detail-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.detail-copy h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 500;
}

.detail-sub {
  margin: 5px 0 0;
  font-size: 11.5px;
  color: var(--faint);
}

.detail-desc {
  margin: 8px 0 0;
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.6;
  max-width: 640px;
}

.detail-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 6px;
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

.param-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.param-chip {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: var(--bg-elevated);
  font-size: 11px;
}

.param-name {
  color: var(--text-secondary);
}

.param-label {
  color: var(--faint);
}

.param-flag {
  font-size: 9.5px;
  padding: 1px 5px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  color: var(--accent-text);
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

.steps {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.step {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  font-size: 12px;
  transition: opacity var(--motion-fast) var(--ease-out);
}

.step:nth-child(odd) {
  background: color-mix(in srgb, var(--surface-2) 55%, transparent);
}

.step.dimmed {
  opacity: 0.35;
}

.step.matched {
  box-shadow: inset 2px 0 0 var(--accent);
}

.step-index {
  width: 18px;
  color: var(--faint);
  font-size: 10px;
  flex: none;
}

.step-action {
  min-width: 62px;
  color: var(--text-secondary);
}

.step-target {
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.step-detail {
  color: var(--faint);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.run-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: min(62vh, 560px);
  overflow-y: auto;
}

.run-form :deep(.field) {
  gap: 5px;
}

.run-form :deep(.label) {
  font-size: 11px;
  letter-spacing: 0;
  text-transform: none;
  color: var(--faint);
}

.field-var {
  font-size: 10px;
  color: var(--muted);
}

.run-form :deep(.input) {
  padding: 6px 9px;
  font-size: 12px;
}

.run-note {
  margin: 0;
  font-size: 11.5px;
  color: var(--faint);
}

.run-error {
  margin: 0;
  font-size: 11.5px;
  color: var(--red);
  line-height: 1.5;
}

.run-ok {
  margin: 0;
  font-size: 11.5px;
  color: var(--green);
}
</style>
