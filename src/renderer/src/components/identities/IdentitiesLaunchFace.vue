<script setup lang="ts">
import type { Identity } from "@shared/types";
import { Check, CheckSquare, Globe, Pencil, Plus, Users, X } from "lucide-vue-next";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useEmbeddedStore } from "../../stores/embedded";
import { useWorkspaceStore } from "../../stores/workspace";
import AppButton from "../ui/AppButton.vue";
import EmptyState from "../ui/EmptyState.vue";
import LaunchSplitButton from "../ui/LaunchSplitButton.vue";
import { type IdentityGroup, roleVar, statusLabelOf } from "./types";

const props = defineProps<{
  activeGroup: IdentityGroup | null;
  activeSiteId: string;
  hasVisibleIdentities: boolean;
}>();

const emit = defineEmits<{
  newIdentity: [siteId?: string];
  editSite: [siteId: string];
  newSite: [];
  launched: [];
}>();

const store = useWorkspaceStore();
const embedded = useEmbeddedStore();
const { t } = useI18n();

const activeIdentities = computed(() => props.activeGroup?.people ?? []);

/**
 * Bulk launch on the launch face, kept apart from the edit face's selection.
 *
 * The bar replaces the site header in place rather than adding a row above the
 * tiles: same height, same slot, and nothing below moves.
 */
const picking = ref(false);
const picked = ref<Set<string>>(new Set());

const pickedIdentities = computed(() =>
  store.identities.filter((identity) => picked.value.has(identity.id)),
);
/** Only the ones not already running — the same rule the edit face's bar uses. */
const pickedLaunchable = computed(() =>
  pickedIdentities.value.filter((identity) => !store.instanceFor(identity.id)),
);

function startPicking(): void {
  picking.value = true;
}

function endPicking(): void {
  picking.value = false;
  picked.value = new Set();
}

function togglePicked(identity: Identity): void {
  const next = new Set(picked.value);
  if (next.has(identity.id)) next.delete(identity.id);
  else next.add(identity.id);
  picked.value = next;
}

const allPicked = computed(
  () =>
    activeIdentities.value.length > 0 &&
    activeIdentities.value.every((identity) => picked.value.has(identity.id)),
);

function togglePickAll(): void {
  if (allPicked.value) {
    picked.value = new Set();
    return;
  }
  picked.value = new Set(activeIdentities.value.map((identity) => identity.id));
}

function statusLabel(identity: Identity): string {
  return statusLabelOf(identity, Boolean(store.instanceFor(identity.id)), t);
}

/** One click on a tile picks it while picking, and opens it otherwise. */
async function onTileClick(identity: Identity): Promise<void> {
  if (picking.value) {
    togglePicked(identity);
    return;
  }
  await embedded.openIdentity(identity.id);
  emit("launched");
}

async function launchPicked(): Promise<void> {
  const ids = pickedLaunchable.value.map((identity) => identity.id);
  if (ids.length === 0) return;
  // Same container as the edit face's batch: a launch of several accounts is
  // about a layout, not about filling the tab strip.
  await embedded.openIdentitiesInNewView(ids);
  endPicking();
  emit("launched");
}

async function launchPickedExternal(engineId: string): Promise<void> {
  const ids = pickedLaunchable.value.map((identity) => identity.id);
  if (ids.length === 0) return;
  await store.launchIdentities(ids, engineId);
  endPicking();
  emit("launched");
}

defineExpose({ endPicking });
</script>

<template>
  <div class="split-body" data-split-body>
    <!--
      One slot, two states: the site header, or the pick bar.

      They are the same height and occupy the same row, so turning picking on
      does not move the tiles: the next click is on a tile the eye is already
      resting on.
    -->
    <div v-if="activeGroup && !picking" class="detail-head">
      <span class="detail-name">{{ activeGroup.name }}</span>
      <span v-if="activeGroup.url" class="detail-url mono">{{ activeGroup.url }}</span>
      <span class="sel-spacer"></span>
      <button
        v-if="activeGroup.people.length"
        type="button"
        class="bar-icon"
        :aria-label="$t('app.batchSelect')"
        :title="$t('app.batchSelectHint')"
        data-tile-pick
        @click="startPicking"
      >
        <CheckSquare :size="13" />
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

    <div v-else-if="picking" class="pick-bar" data-pick-bar>
      <span class="sel-count mono">{{ $t("app.batchSelected", { count: picked.size }) }}</span>
      <button type="button" class="pick-all" @click="togglePickAll">
        {{ allPicked ? $t("app.batchClearAll") : $t("app.batchSelectAll") }}
      </button>
      <span class="sel-spacer"></span>
      <LaunchSplitButton
        variant="primary"
        :label="$t('app.batchLaunch', { count: pickedLaunchable.length })"
        :disabled="!pickedLaunchable.length || store.busy === 'launch'"
        data-hook="pick"
        @launch="launchPicked"
        @launch-external="launchPickedExternal"
      />
      <button
        type="button"
        class="bar-icon"
        :aria-label="$t('app.cancel')"
        :title="$t('app.cancel')"
        data-pick-cancel
        @click="endPicking"
      >
        <X :size="14" />
      </button>
    </div>

    <div class="split-scroll" data-tile-scroll>
      <div v-if="activeGroup && activeGroup.people.length" class="tiles">
        <button
          v-for="identity in activeGroup.people"
          :key="identity.id"
          type="button"
          class="tile"
          :class="{
            running: Boolean(store.instanceFor(identity.id)),
            picking: picking,
            picked: picking && picked.has(identity.id),
          }"
          :style="{ '--role': roleVar(identity.color) }"
          :data-account-tile="identity.id"
          :aria-pressed="picking ? picked.has(identity.id) : undefined"
          :title="`${identity.name} · ${identity.role}`"
          @click="onTileClick(identity)"
        >
          <span class="tile-avatar">{{ identity.name.slice(0, 1) }}</span>
          <span class="tile-text">
            <span class="tile-name">{{ identity.name }}</span>
            <span class="tile-role">{{ identity.role }}</span>
          </span>
          <!-- The pick mark is absolutely positioned, so turning picking on
               changes no tile's size: a grid that reflows the moment you
               enter the mode moves the target out from under the next click. -->
          <span v-if="picking" class="tile-pick" aria-hidden="true">
            <Check v-if="picked.has(identity.id)" :size="11" />
          </span>
          <span
            class="tile-dot"
            :class="{
              live: Boolean(store.instanceFor(identity.id)),
              expired: identity.status === 'expired',
            }"
            :aria-label="statusLabel(identity)"
          ></span>
        </button>
      </div>

      <EmptyState
        v-if="!hasVisibleIdentities"
        :text="store.identities.length ? $t('app.noMatchingIdentities') : $t('app.empty')"
      >
        <template #icon><Users :size="22" /></template>
        <div class="empty-actions">
          <AppButton
            variant="primary"
            data-new-account
            @click="emit('newIdentity', activeSiteId || undefined)"
          >
            <Plus :size="13" />
            {{ $t("app.newIdentity") }}
          </AppButton>
          <AppButton data-new-site @click="emit('newSite')">
            <Globe :size="13" />
            {{ $t("app.newSite") }}
          </AppButton>
        </div>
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

/*
 * The only scroller in the right column.
 *
 * The control row above is a sibling, so a long account list never carries
 * "启动所选" out of the pane: the bar is the one control the pick mode exists for.
 */
.split-scroll {
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding-bottom: 4px;
}

/* The selected site's own header. Same height as the pick bar it is swapped for:
   this row and the bar share one slot, so turning the mode on moves nothing. */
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

/*
 * The pick bar, in the right column's control slot.
 *
 * Height, not min-height, and the same 30px as the site header it replaces.
 */
.pick-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
  height: 30px;
}

.pick-bar .sel-count {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--text);
  white-space: nowrap;
}

/* Same quiet text action as the edit face's "select all". */
.pick-bar .pick-all {
  height: 24px;
  padding: 0 7px;
  border-radius: var(--radius-sm);
  font-size: 11px;
  color: var(--muted);
  white-space: nowrap;
}

.pick-bar .pick-all:hover {
  background: color-mix(in srgb, var(--text) 8%, transparent);
  color: var(--text);
}

.tiles {
  display: grid;
  /* A consistent column width across groups, rather than stretching two tiles to
     fill a row that could hold three. */
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 8px;
}

.tile {
  position: relative;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 9px 10px;
  min-width: 0;
  border: 1px solid var(--line-soft);
  border-radius: var(--radius);
  background: var(--surface);
  text-align: left;
  transition:
    border-color var(--motion-fast) var(--ease-out),
    background var(--motion-fast) var(--ease-out);
}

.tile.picking:hover {
  border-color: var(--line);
}

.tile.picked {
  border-color: color-mix(in srgb, var(--accent) 62%, var(--line));
  background: color-mix(in srgb, var(--accent) 9%, var(--surface));
}

.tile-pick {
  position: absolute;
  left: 5px;
  top: 5px;
  display: grid;
  place-items: center;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 1.5px solid var(--line);
  background: var(--surface);
  color: var(--action-foreground);
  pointer-events: none;
}

.tile.picked .tile-pick {
  border-color: var(--accent);
  background: var(--accent);
}

.tile.picked .tile-avatar {
  opacity: 0.55;
}

.tile:hover {
  border-color: color-mix(in srgb, var(--role) 55%, var(--line));
  background: var(--bg-elevated);
}

.tile-avatar {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  flex: 0 0 26px;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--role) 18%, transparent);
  color: color-mix(in srgb, var(--role) 78%, var(--text));
  font-size: 12px;
}

.tile-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  flex: 1 1 auto;
}

.tile-name {
  font-size: 12px;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tile-role {
  font-size: var(--fs-2xs);
  color: var(--faint);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tile-dot {
  width: 6px;
  height: 6px;
  flex: 0 0 6px;
  border-radius: 50%;
  background: var(--line);
}

.tile-dot.live {
  background: var(--green);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--green) 18%, transparent);
}

.tile-dot.expired {
  background: var(--red);
}

/* The empty state's pair of doors: primary create, secondary site. */
.empty-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.empty {
  justify-self: center;
}
</style>
