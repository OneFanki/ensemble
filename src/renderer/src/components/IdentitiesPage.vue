<script setup lang="ts">
import type { Identity } from "@shared/types";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useWorkspaceStore } from "../stores/workspace";
import IdentitiesEditFace from "./identities/IdentitiesEditFace.vue";
import IdentitiesLaunchFace from "./identities/IdentitiesLaunchFace.vue";
import IdentitiesModals from "./identities/IdentitiesModals.vue";
import IdentitiesNavRail from "./identities/IdentitiesNavRail.vue";
import type { IdentitiesMode, IdentityGroup } from "./identities/types";

const emit = defineEmits<{
  newSite: [];
  editSite: [siteId: string];
  newIdentity: [siteId?: string];
  editIdentity: [id: string];
  sessionHealth: [];
  /** A page was opened: the pane's content is no longer what the user wants. */
  launched: [];
}>();

const store = useWorkspaceStore();
const { t } = useI18n();
const query = ref("");

/**
 * Which of the page's two faces is showing.
 *
 * `use` (the default) shows tiles — avatar, name, one status dot — and a click
 * launches. `edit` is the low-frequency face: rows with every field, per-row
 * actions, and selection for bulk work.
 */
const mode = ref<IdentitiesMode>("use");
const selecting = ref(false);
const selected = ref<Set<string>>(new Set());

const modals = ref<InstanceType<typeof IdentitiesModals> | null>(null);
const launchFace = ref<InstanceType<typeof IdentitiesLaunchFace> | null>(null);

/*
 * Which site the right-hand column is showing.
 *
 * The selection is remembered for the session (`sessionStorage`), because
 * closing the pane and reopening it to the same site is what actually happens.
 */
const STORAGE_KEY = "ensemble.identities.selectedSite";
const selectedSiteId = ref<string>(readSelectedSite());

function readSelectedSite(): string {
  try {
    return window.sessionStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

function selectSite(siteId: string): void {
  selectedSiteId.value = siteId;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, siteId);
  } catch {
    // A blocked storage must not break navigation; the click still works.
  }
}

/**
 * The search term, matched against accounts *and* their site.
 */
const matchesTerm = (identity: Identity, term: string): boolean => {
  if (
    identity.name.toLowerCase().includes(term) ||
    identity.username.toLowerCase().includes(term) ||
    identity.role.toLowerCase().includes(term)
  ) {
    return true;
  }
  const site = store.sites.find((item) => item.id === identity.siteId);
  return Boolean(
    site &&
      (site.name.toLowerCase().includes(term) || site.baseUrl.toLowerCase().includes(term)),
  );
};

const visibleIdentities = computed(() => {
  const term = query.value.trim().toLowerCase();
  if (!term) return store.identities;
  return store.identities.filter((identity) => matchesTerm(identity, term));
});

const termActive = computed(() => query.value.trim().length > 0);

/**
 * One section per site, sorted by name with the "no site" bucket last.
 *
 * Sorting here rather than in the stored array keeps the write path untouched
 * and means a rename re-sorts the list immediately.
 */
const groups = computed(() => {
  const result: IdentityGroup[] = [];
  for (const site of store.sites) {
    const people = visibleIdentities.value.filter((identity) => identity.siteId === site.id);
    const total = store.identities.filter((identity) => identity.siteId === site.id).length;
    if (people.length === 0 && termActive.value) continue;
    result.push({
      siteId: site.id,
      name: site.name,
      url: site.baseUrl,
      site,
      people,
      total,
    });
  }
  const orphans = visibleIdentities.value.filter(
    (identity) => !store.sites.some((site) => site.id === identity.siteId),
  );
  if (orphans.length > 0) {
    result.push({
      siteId: "__orphan__",
      name: t("app.identityOrphanSite"),
      url: "",
      people: orphans,
      total: orphans.length,
    });
  }
  return result.sort((a, b) => {
    if (a.siteId === "__orphan__") return 1;
    if (b.siteId === "__orphan__") return -1;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  });
});

/**
 * The sites the left column lists.
 */
const listedGroups = computed(() => {
  const term = query.value.trim().toLowerCase();
  if (!term) return groups.value;
  return groups.value.filter(
    (group) =>
      group.name.toLowerCase().includes(term) ||
      group.url.toLowerCase().includes(term) ||
      group.people.length > 0,
  );
});

/**
 * The site in the right column: the remembered one while it still exists,
 * otherwise the first site that has any accounts.
 */
const activeSiteId = computed<string>(() => {
  const groupsNow = groups.value;
  if (groupsNow.length === 0) return "";
  const remembered = groupsNow.find((group) => group.siteId === selectedSiteId.value);
  if (remembered) return remembered.siteId;
  const withPeople = groupsNow.find((group) => group.people.length > 0);
  return (withPeople ?? groupsNow[0] ?? null)?.siteId ?? "";
});

const activeGroup = computed(
  () => groups.value.find((group) => group.siteId === activeSiteId.value) ?? null,
);

const activeIdentities = computed(() => activeGroup.value?.people ?? []);

const allSelected = computed(
  () =>
    activeIdentities.value.length > 0 &&
    activeIdentities.value.every((identity) => selected.value.has(identity.id)),
);

function startSelecting(): void {
  selecting.value = true;
}

function endSelecting(): void {
  selecting.value = false;
  selected.value = new Set();
}

function toggleSelected(identityId: string): void {
  const next = new Set(selected.value);
  if (next.has(identityId)) next.delete(identityId);
  else next.add(identityId);
  selected.value = next;
}

function toggleAll(): void {
  selected.value = allSelected.value
    ? new Set()
    : new Set(activeIdentities.value.map((identity) => identity.id));
}

function selectSiteAndReset(siteId: string): void {
  if (siteId !== activeSiteId.value) {
    endSelecting();
    launchFace.value?.endPicking();
  }
  selectSite(siteId);
}

/** Switching faces ends any active selection/picking state. */
function setMode(next: IdentitiesMode): void {
  mode.value = next;
  endSelecting();
  launchFace.value?.endPicking();
}

/*
 * The face switch belongs to the pane's head, not to the page body: the pane
 * owns the control and this page owns the state.
 */
defineExpose({ mode, setMode });
</script>

<template>
  <section class="page identities" :data-mode="mode">
    <div v-if="store.credentials?.warning" class="vault-banner">
      {{ store.credentials.warning }}
    </div>

    <IdentitiesModals ref="modals" :selected="selected" @batch-done="endSelecting" />

    <div v-if="mode === 'use'" class="split-face" data-tile-face>
      <IdentitiesNavRail
        v-model:query="query"
        mode="use"
        :listed-groups="listedGroups"
        :has-groups="groups.length > 0"
        :active-site-id="activeSiteId"
        @select-site="selectSiteAndReset"
        @create-identity="modals?.openCreateIdentity()"
        @new-identity="emit('newIdentity')"
        @new-site="emit('newSite')"
        @launched="emit('launched')"
      />
      <IdentitiesLaunchFace
        ref="launchFace"
        :active-group="activeGroup"
        :active-site-id="activeSiteId"
        :has-visible-identities="visibleIdentities.length > 0"
        @new-identity="emit('newIdentity', $event)"
        @edit-site="emit('editSite', $event)"
        @new-site="emit('newSite')"
        @launched="emit('launched')"
      />
    </div>

    <div v-else class="split-face" data-tile-face>
      <IdentitiesNavRail
        v-model:query="query"
        mode="edit"
        :listed-groups="listedGroups"
        :has-groups="groups.length > 0"
        :active-site-id="activeSiteId"
        @select-site="selectSiteAndReset"
        @create-identity="modals?.openCreateIdentity()"
        @rename-identity="modals?.openRenameIdentity($event)"
        @new-identity="emit('newIdentity')"
        @new-site="emit('newSite')"
        @launched="emit('launched')"
      />
      <IdentitiesEditFace
        :active-group="activeGroup"
        :active-site-id="activeSiteId"
        :visible-identities="visibleIdentities"
        :selecting="selecting"
        :selected="selected"
        @start-selecting="startSelecting"
        @end-selecting="endSelecting"
        @toggle-selected="toggleSelected"
        @toggle-all="toggleAll"
        @open-link-site="modals?.openLinkSite()"
        @open-export="modals?.openExport()"
        @session-health="emit('sessionHealth')"
        @new-identity="emit('newIdentity', $event)"
        @edit-site="emit('editSite', $event)"
        @edit-identity="emit('editIdentity', $event)"
        @launched="emit('launched')"
      />
    </div>
  </section>
</template>

<style scoped>
/*
 * A floating pane is not a window: content only needs breathing room, not
 * full-page margins.
 */
.page.identities {
  padding: 8px 16px 12px;
}

.vault-banner {
  margin-top: 12px;
  padding: 8px 11px;
  border-radius: var(--radius);
  font-size: 11px;
  flex: 0 0 auto;
  border: 1px solid color-mix(in srgb, var(--accent) 32%, var(--line));
  background: color-mix(in srgb, var(--accent) 7%, transparent);
  color: color-mix(in srgb, var(--accent) 78%, var(--text));
}

/*
 * Master and detail, side by side. Both columns scroll independently.
 */
.split-face {
  display: grid;
  grid-template-columns: 148px minmax(0, 1fr);
  margin-top: 4px;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

@media (max-width: 900px) {
  .identities {
    padding: 8px 14px 12px;
  }
}
</style>
