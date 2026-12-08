<script setup lang="ts">
import type { Identity } from "@shared/types";
import {
  Check,
  CheckSquare,
  HeartPulse,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Square,
  Users,
} from "lucide-vue-next";
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useEmbeddedStore } from "../../stores/embedded";
import { useWorkspaceStore } from "../../stores/workspace";
import AppButton from "../ui/AppButton.vue";
import EmptyState from "../ui/EmptyState.vue";
import IconButton from "../ui/IconButton.vue";
import LaunchSplitButton from "../ui/LaunchSplitButton.vue";
import IdentitiesSelectBar from "./IdentitiesSelectBar.vue";
import {
  extraFactsOf,
  type IdentityGroup,
  passwordLabelOf,
  roleVar,
  statusLabelOf,
} from "./types";

const props = defineProps<{
  activeGroup: IdentityGroup | null;
  activeSiteId: string;
  visibleIdentities: Identity[];
  selecting: boolean;
  selected: Set<string>;
}>();

const emit = defineEmits<{
  startSelecting: [];
  endSelecting: [];
  toggleSelected: [identityId: string];
  toggleAll: [];
  openLinkSite: [];
  openExport: [];
  sessionHealth: [];
  newIdentity: [siteId?: string];
  editSite: [siteId: string];
  editIdentity: [id: string];
  launched: [];
}>();

const store = useWorkspaceStore();
const embedded = useEmbeddedStore();
const { t } = useI18n();

const selectableIdentities = computed(() => props.activeGroup?.people ?? []);

const allSelected = computed(
  () =>
    selectableIdentities.value.length > 0 &&
    selectableIdentities.value.every((identity) => props.selected.has(identity.id)),
);

const notRunningSelected = computed(() =>
  props.visibleIdentities.filter(
    (identity) => props.selected.has(identity.id) && !store.instanceFor(identity.id),
  ),
);

function statusLabel(identity: Identity): string {
  return statusLabelOf(identity, Boolean(store.instanceFor(identity.id)), t);
}

function passwordLabel(identity: Identity): string {
  return passwordLabelOf(identity, store.identityPasswordSet(identity), t);
}

function extraFacts(identity: Identity): string[] {
  const brand = identity.engineId ? store.engineFor(identity)?.brand : undefined;
  return extraFactsOf(identity, brand);
}

async function launchHere(identity: Identity): Promise<void> {
  await embedded.openIdentity(identity.id);
  emit("launched");
}

async function launch(identity: Identity): Promise<void> {
  if (props.selecting) {
    emit("toggleSelected", identity.id);
    return;
  }
  await launchHere(identity);
}

function onCardClick(identity: Identity): void {
  if (props.selecting) {
    emit("toggleSelected", identity.id);
    return;
  }
  void launch(identity);
}

async function launchExternal(identity: Identity, engineId: string): Promise<void> {
  if (props.selecting) return;
  const instance = store.instanceFor(identity.id);
  if (instance) {
    await store.focusInstance(instance.id);
    emit("launched");
    return;
  }
  await store.launchIdentity(identity.id, undefined, engineId);
  emit("launched");
}

async function relogin(identity: Identity): Promise<void> {
  const instance = store.instanceFor(identity.id);
  if (instance) {
    // Raising the window is not relogin: the fill has to be asked for.
    await store.fillLogin(identity.id);
    return;
  }
  await embedded.openIdentity(identity.id);
}

async function checkAuth(identity: Identity): Promise<void> {
  await store.checkAuth(identity.id);
}

async function launchSelected(): Promise<void> {
  const ids = notRunningSelected.value.map((identity) => identity.id);
  if (ids.length === 0) return;
  await embedded.openIdentitiesInNewView(ids);
  emit("endSelecting");
  emit("launched");
}

async function launchSelectedExternal(engineId: string): Promise<void> {
  const ids = notRunningSelected.value.map((identity) => identity.id);
  if (ids.length === 0) return;
  await store.launchIdentities(ids, engineId);
  emit("endSelecting");
  emit("launched");
}
</script>

<template>
  <div class="split-body" data-split-body>
    <IdentitiesSelectBar
      v-if="selecting"
      :selected-count="selected.size"
      :all-selected="allSelected"
      :launchable-count="notRunningSelected.length"
      @toggle-all="emit('toggleAll')"
      @launch-selected="launchSelected"
      @launch-selected-external="launchSelectedExternal"
      @open-link-site="emit('openLinkSite')"
      @open-export="emit('openExport')"
      @cancel="emit('endSelecting')"
    />

    <!-- The site's own header: name, address, and everything that acts on it.
         It gives up its row while selecting — the bar carries the count and
         the actions, and the left column still marks which site is open. -->
    <div v-if="activeGroup && !selecting" class="detail-head">
      <span class="detail-name">{{ activeGroup.name }}</span>
      <span v-if="activeGroup.url" class="detail-url mono">{{ activeGroup.url }}</span>
      <span class="sel-spacer"></span>
      <button
        v-if="selectableIdentities.length"
        type="button"
        class="bar-icon"
        :aria-label="$t('app.batchSelect')"
        :title="$t('app.batchSelectHint')"
        data-batch-select
        @click="emit('startSelecting')"
      >
        <CheckSquare :size="13" />
      </button>
      <button
        type="button"
        class="bar-icon"
        :aria-label="$t('app.sessionHealth')"
        :title="$t('app.sessionHealth')"
        data-session-health
        @click="emit('sessionHealth')"
      >
        <HeartPulse :size="13" />
      </button>
      <template v-if="activeGroup.siteId !== '__orphan__'">
        <button
          type="button"
          class="bar-icon"
          :aria-label="$t('app.newIdentityHere')"
          :title="$t('app.newIdentityHere')"
          :data-add-identity="activeGroup.siteId"
          @click="emit('newIdentity', activeGroup.siteId)"
        >
          <Plus :size="13" />
        </button>
        <button
          type="button"
          class="bar-icon"
          :aria-label="$t('app.editThisSite')"
          :title="$t('app.editThisSite')"
          :data-edit-site="activeGroup.siteId"
          @click="emit('editSite', activeGroup.siteId)"
        >
          <Pencil :size="12" />
        </button>
      </template>
    </div>

    <div class="split-scroll" data-tile-scroll>
      <div class="cards">
        <template v-if="activeGroup">
          <div class="id-table-head" :class="{ picking: selecting }" aria-hidden="true">
            <span v-if="selecting"></span>
            <span>{{ $t("app.columnAccount") }}</span>
            <span>{{ $t("app.columnRolePassword") }}</span>
            <span>{{ $t("app.status") }}</span>
            <span class="table-head-actions">{{ $t("app.columnActions") }}</span>
          </div>
          <!-- A `div` with a button role, not a `<button>`: the row carries
               real launch controls inside it. -->
          <div
            v-for="(identity, index) in activeGroup.people"
            :key="identity.id"
            class="id-card"
            :class="{
              running: Boolean(store.instanceFor(identity.id)),
              picking: selecting,
              picked: selected.has(identity.id),
              last: index === activeGroup.people.length - 1,
            }"
            :style="{ '--role': roleVar(identity.color) }"
            role="button"
            tabindex="0"
            :aria-pressed="selecting ? selected.has(identity.id) : undefined"
            @click="onCardClick(identity)"
            @keydown.enter.prevent="onCardClick(identity)"
            @keydown.space.prevent="onCardClick(identity)"
          >
            <span v-if="selecting" class="pick-mark" :class="{ on: selected.has(identity.id) }">
              <Check v-if="selected.has(identity.id)" :size="11" />
            </span>
            <div class="card-top">
              <span class="avatar">{{ identity.name.slice(0, 1) }}</span>
              <span class="who">
                <span class="name">{{ identity.name }}</span>
                <span class="acct mono">{{ identity.username }}</span>
              </span>
            </div>

            <div class="meta-row">
              <span class="tag tag-role" :title="identity.role">{{ identity.role }}</span>
              <span class="tag plain" :class="{ missing: !store.identityPasswordSet(identity) }">
                {{ passwordLabel(identity) }}
              </span>
              <span
                v-if="extraFacts(identity).length"
                class="tag plain more"
                :title="extraFacts(identity).join(' · ')"
                :aria-label="extraFacts(identity).join(' · ')"
              >
                +{{ extraFacts(identity).length }}
              </span>
            </div>

            <span
              class="state mono"
              :class="{
                live: Boolean(store.instanceFor(identity.id)),
                warn: identity.status === 'expired',
              }"
              :title="statusLabel(identity)"
            >
              <span class="dot"></span>{{ statusLabel(identity) }}
            </span>

            <div v-if="!selecting" class="card-actions">
              <span class="card-session">
                <template v-if="store.instanceFor(identity.id)">
                  <IconButton :ariaLabel="$t('app.switchTo')" @click.stop="launch(identity)">
                    <Play :size="12" />
                  </IconButton>
                  <IconButton
                    :ariaLabel="$t('app.stop')"
                    @click.stop="store.stopInstance(store.instanceFor(identity.id)!.id)"
                  >
                    <Square :size="11" />
                  </IconButton>
                </template>
                <LaunchSplitButton
                  v-else
                  compact
                  :aria-label="$t('app.launch')"
                  :data-hook="`launch-${identity.id}`"
                  @launch="launch(identity)"
                  @launch-external="launchExternal(identity, $event)"
                />
                <IconButton :ariaLabel="$t('app.relaunch')" @click.stop="relogin(identity)">
                  <RotateCcw :size="12" />
                </IconButton>
                <IconButton :ariaLabel="$t('app.checkAuth')" @click.stop="checkAuth(identity)">
                  <HeartPulse :size="12" />
                </IconButton>
              </span>
              <span class="card-manage">
                <IconButton
                  :ariaLabel="$t('app.edit')"
                  :data-edit-identity="identity.id"
                  @click.stop="emit('editIdentity', identity.id)"
                >
                  <Pencil :size="12" />
                </IconButton>
              </span>
            </div>
            <div v-else class="card-pick-note mono">
              {{
                store.instanceFor(identity.id)
                  ? $t("app.batchAlreadyRunning")
                  : $t("app.batchWillLaunch")
              }}
            </div>
          </div>
        </template>

        <EmptyState
          v-if="!visibleIdentities.length"
          :text="store.identities.length ? $t('app.noMatchingIdentities') : $t('app.empty')"
        >
          <template #icon><Users :size="22" /></template>
          <AppButton variant="primary" @click="emit('newIdentity', activeSiteId || undefined)">
            <Plus :size="13" />
            {{ $t("app.newIdentity") }}
          </AppButton>
        </EmptyState>
        <p
          v-else-if="activeGroup && !activeGroup.people.length"
          class="detail-empty"
          data-detail-empty
        >
          {{ $t("app.noAccountsInSite") }}
        </p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.split-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  min-height: 0;
  padding-left: 12px;
  padding-top: 2px;
}

.split-scroll {
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding-bottom: 4px;
}

.detail-head {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  min-width: 0;
  flex: 0 0 auto;
}

.detail-name {
  font-size: var(--fs-base);
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail-url {
  font-size: var(--fs-2xs);
  color: var(--faint);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.detail-empty {
  margin: 0;
  padding: 10px 2px;
  font-size: var(--fs-sm);
  color: var(--faint);
}

.sel-spacer {
  flex: 1 1 auto;
  min-width: 0;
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

.cards {
  --id-cols: minmax(0, 1.15fr) minmax(0, 1.1fr) 58px 146px;
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  gap: 0;
  min-width: 0;
  padding: 1px 2px 2px 1px;
}

.id-table-head {
  display: grid;
  grid-template-columns: var(--id-cols);
  align-items: center;
  gap: 10px;
  padding: 6px 10px 6px 12px;
  border: 1px solid var(--line);
  border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  background: var(--bg-elevated);
  color: var(--faint);
  font-size: 10px;
  letter-spacing: 0.04em;
}

.id-table-head.picking {
  grid-template-columns: 16px var(--id-cols);
}

.table-head-actions {
  justify-self: end;
}

.id-card {
  --role: var(--role-slate);
  position: relative;
  text-align: left;
  cursor: pointer;
  font: inherit;
  color: inherit;
  display: grid;
  grid-template-columns: var(--id-cols);
  align-items: center;
  gap: 10px;
  min-width: 0;
  min-height: 46px;
  padding: 7px 10px 7px 12px;
  border: 1px solid var(--line);
  border-top: 0;
  border-radius: 0;
  background: var(--surface);
  overflow: hidden;
  transition:
    border-color var(--motion-base) var(--ease-out),
    background var(--motion-base) var(--ease-out);
}

.id-card.last {
  border-radius: 0 0 var(--radius-lg) var(--radius-lg);
}

.id-card.picking {
  grid-template-columns: 16px var(--id-cols);
  cursor: pointer;
}

.id-card::before {
  content: "";
  position: absolute;
  inset: 0 auto 0 0;
  width: 2px;
  background: var(--role);
  opacity: 0.9;
}

.id-card:hover {
  border-color: color-mix(in srgb, var(--role) 34%, var(--line));
}

.id-card.running {
  border-color: color-mix(in srgb, var(--role) 46%, var(--line));
  background: var(--surface-2);
}

.id-card.picked {
  border-color: color-mix(in srgb, var(--accent) 62%, var(--line));
  background: color-mix(in srgb, var(--accent) 8%, var(--surface));
}

.pick-mark {
  width: 15px;
  height: 15px;
  border-radius: 4px;
  border: 1px solid var(--line);
  background: var(--bg-elevated);
  display: grid;
  place-items: center;
  color: var(--action-foreground);
}

.pick-mark.on {
  border-color: transparent;
  background: var(--action);
}

.card-pick-note {
  font-size: 10.5px;
  color: var(--faint);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-top {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.avatar {
  width: 32px;
  height: 32px;
  flex: 0 0 32px;
  border-radius: var(--radius-lg);
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--role) 15%, var(--surface));
  color: color-mix(in srgb, var(--role) 82%, var(--text));
  font-size: var(--fs-base);
  font-weight: 500;
}

.who {
  min-width: 0;
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.name {
  font-size: var(--fs-base);
  font-weight: 500;
  letter-spacing: 0.005em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.acct {
  font-size: var(--fs-2xs);
  line-height: 1.35;
  color: var(--faint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.state {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  overflow: hidden;
  font-size: 10.5px;
  color: var(--faint);
  white-space: nowrap;
  flex: 0 0 auto;
}

.state .dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--role) 45%, var(--faint));
}

.state.live {
  color: var(--green);
}

.state.live .dot {
  background: var(--green);
  box-shadow: 0 0 7px color-mix(in srgb, var(--green) 70%, transparent);
}

.state.warn {
  color: var(--accent-text);
}

.state.warn .dot {
  background: var(--accent);
}

.meta-row {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: nowrap;
  overflow: hidden;
  min-height: 18px;
}

.tag {
  font-size: 10px;
  letter-spacing: 0.03em;
  border: 1px solid color-mix(in srgb, var(--role) 30%, var(--line));
  border-radius: 3px;
  padding: 2px 5px;
  color: color-mix(in srgb, var(--role) 72%, var(--text-secondary));
  background: color-mix(in srgb, var(--role) 7%, transparent);
  white-space: nowrap;
  min-width: 0;
  flex: 0 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
}

.meta-row > .tag-role {
  flex: 0 1 auto;
  max-width: 50%;
}

.meta-row > .tag.plain {
  flex: 0 1 auto;
  min-width: 0;
}

.meta-row > .tag.more {
  flex: 0 0 auto;
  font-variant-numeric: tabular-nums;
}

.tag.plain {
  color: var(--faint);
  border-color: var(--line-soft);
  background: transparent;
}

.tag.plain.missing {
  color: color-mix(in srgb, var(--accent) 82%, var(--text));
  border-color: color-mix(in srgb, var(--accent) 34%, var(--line-soft));
}

.card-actions {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  min-width: 0;
  overflow: hidden;
  font-size: 11px;
  color: var(--muted);
}

.card-session {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 0 0 auto;
  overflow: hidden;
}

.card-manage {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
}

.cards:has(> .empty) {
  display: flex;
  flex-direction: column;
}

.empty {
  justify-self: center;
}

@media (max-width: 820px) {
  .cards {
    --id-cols: minmax(0, 1.1fr) minmax(0, 0.8fr) 78px minmax(150px, 1.4fr);
  }
}
</style>
