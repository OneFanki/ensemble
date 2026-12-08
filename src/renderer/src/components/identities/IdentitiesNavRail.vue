<script setup lang="ts">
import type { BrowserProfile } from "@shared/types";
import { onClickOutside } from "@vueuse/core";
import {
  Globe,
  Layers,
  Pencil,
  Plus,
  Search,
  ShieldOff,
  Star,
  Trash2,
  Users,
} from "lucide-vue-next";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useAnchoredPanel } from "../../composables/anchoredPanel";
import { profileLabel } from "../../profile-label";
import { useConfirmStore } from "../../stores/confirm";
import { useEmbeddedStore } from "../../stores/embedded";
import { useWorkspaceStore } from "../../stores/workspace";
import type { IdentitiesMode, IdentityGroup } from "./types";

const props = defineProps<{
  mode: IdentitiesMode;
  query: string;
  listedGroups: IdentityGroup[];
  hasGroups: boolean;
  activeSiteId: string;
}>();

const emit = defineEmits<{
  "update:query": [value: string];
  selectSite: [siteId: string];
  createIdentity: [];
  renameIdentity: [profile: BrowserProfile];
  newIdentity: [];
  newSite: [];
  launched: [];
}>();

const store = useWorkspaceStore();
const embedded = useEmbeddedStore();
const confirm = useConfirmStore();
const { t } = useI18n();

const searchModel = computed({
  get: () => props.query,
  set: (value: string) => emit("update:query", value),
});

/*
 * Sessions: the jars pages can be opened in, above the accounts.
 *
 * The clean session is listed last and is not renamed here: it is the one fixed
 * throwaway, and a throwaway with a custom name invites people to keep it.
 */
const persistentProfiles = computed(() =>
  (store.settings.profiles ?? []).filter((profile) => profile.retention !== "ephemeral"),
);
const cleanProfile = computed(() =>
  (store.settings.profiles ?? []).find((profile) => profile.retention === "ephemeral"),
);
const defaultProfileId = computed(() => store.settings.defaultProfileId);

function labelOf(profile: BrowserProfile): string {
  return profileLabel(profile, t);
}

async function launchSession(profileId: string): Promise<void> {
  await embedded.openProfileTab(profileId);
  emit("launched");
}

/** Deleting one: the confirm names it, because the row is not in view any more. */
async function removeIdentity(profile: BrowserProfile): Promise<void> {
  const accepted = await confirm.ask({
    title: t("app.sessionDeleteTitle"),
    body: t("app.sessionDeleteBody", { name: profile.name }),
    confirmLabel: t("app.delete"),
    tone: "danger",
  });
  if (!accepted) return;
  await store.deleteProfile(profile.id);
}

/**
 * 新建入口：一个 `+`，点开再选建什么。
 *
 * 面板里用文字行而不是图标：账号和站点是两个实体，地球图标既可能是「站点」也可能
 * 被读成「打开网页」，此时文字比图形省一次辨认。
 */
const createOpen = ref(false);
const createRoot = ref<HTMLElement | null>(null);
const createPanel = ref<HTMLElement | null>(null);
const createPanelStyle = ref<Record<string, string>>({});

onClickOutside(createRoot, (event) => {
  const target = event.target;
  if (target instanceof Element && target.closest("[data-floating-panel]")) return;
  createOpen.value = false;
});

useAnchoredPanel({
  open: createOpen,
  anchor: () => createRoot.value,
  panel: createPanel,
  style: createPanelStyle,
  minWidth: 168,
});

function createAccount(): void {
  createOpen.value = false;
  emit("newIdentity");
}

function createSite(): void {
  createOpen.value = false;
  emit("newSite");
}
</script>

<template>
  <div class="split-nav" data-split-nav>
    <!--
      The search sits above the list it filters.
      From the top of the left column it reads as filtering the list below it,
      which is both what it does and what makes a site search discoverable.
    -->
    <label class="nav-search">
      <Search :size="12" />
      <input v-model="searchModel" type="search" :placeholder="$t('app.searchSitesOrAccounts')" />
    </label>

    <!-- Global identities, at the top of the left column. -->
    <div class="nav-head">
      <span>{{ $t("app.identitiesGlobal") }}</span>
      <button
        type="button"
        class="nav-add"
        :aria-label="$t('app.identityNew')"
        :title="$t('app.identityNew')"
        data-new-identity
        @click="emit('createIdentity')"
      >
        <Plus :size="11" />
      </button>
    </div>

    <template v-if="mode === 'use'">
      <button
        v-for="profile in persistentProfiles"
        :key="profile.id"
        type="button"
        class="nav-row"
        :class="{ current: profile.id === defaultProfileId }"
        :data-launch-session="profile.id"
        :title="labelOf(profile)"
        @click="launchSession(profile.id)"
      >
        <Layers :size="12" class="nav-icon" />
        <span class="nav-name">{{ labelOf(profile) }}</span>
      </button>
      <button
        v-if="cleanProfile"
        type="button"
        class="nav-row dashed"
        :data-launch-session="cleanProfile.id"
        :title="labelOf(cleanProfile)"
        @click="launchSession(cleanProfile.id)"
      >
        <ShieldOff :size="12" class="nav-icon" />
        <span class="nav-name">{{ labelOf(cleanProfile) }}</span>
      </button>
    </template>

    <template v-else>
      <div
        v-for="profile in persistentProfiles"
        :key="profile.id"
        class="nav-row identity-row"
        :class="{ current: profile.id === defaultProfileId }"
        :data-identity-row="profile.id"
      >
        <Layers :size="12" class="nav-icon" />
        <span class="nav-name">{{ labelOf(profile) }}</span>
        <span v-if="profile.id === defaultProfileId" class="identity-badge">{{
          $t("app.sessionDefaultBadge")
        }}</span>
        <span class="identity-actions">
          <button
            v-if="profile.id !== defaultProfileId"
            type="button"
            class="row-action"
            :aria-label="$t('app.sessionSetDefault')"
            :title="$t('app.sessionSetDefault')"
            :data-identity-default="profile.id"
            @click.stop="store.setDefaultProfile(profile.id)"
          >
            <Star :size="11" />
          </button>
          <button
            v-if="!profile.builtin"
            type="button"
            class="row-action"
            :aria-label="$t('app.sessionRename')"
            :title="$t('app.sessionRename')"
            :data-identity-rename="profile.id"
            @click.stop="emit('renameIdentity', profile)"
          >
            <Pencil :size="11" />
          </button>
          <button
            v-if="!profile.builtin"
            type="button"
            class="row-action danger"
            :aria-label="$t('app.sessionDeleteTitle')"
            :title="$t('app.sessionDeleteTitle')"
            :data-identity-delete="profile.id"
            @click.stop="removeIdentity(profile)"
          >
            <Trash2 :size="11" />
          </button>
        </span>
      </div>
      <div
        v-if="cleanProfile"
        class="nav-row identity-row dashed"
        :data-identity-row="cleanProfile.id"
      >
        <ShieldOff :size="12" class="nav-icon" />
        <span class="nav-name">{{ labelOf(cleanProfile) }}</span>
      </div>
    </template>

    <div class="nav-head nav-head-sites">
      <span>{{ $t("app.sites") }}</span>
      <!-- One `+` with two branches: an account and a site are two answers to
           "add something", and a list header with two buttons on it is a
           toolbar wearing a heading. -->
      <span ref="createRoot" class="create-root">
        <button
          type="button"
          class="nav-add"
          :class="{ on: createOpen }"
          :aria-label="$t('app.createEntry')"
          :title="$t('app.createEntry')"
          :aria-expanded="createOpen"
          aria-haspopup="menu"
          data-create-entry
          @click.stop="createOpen = !createOpen"
        >
          <Plus :size="11" />
        </button>
        <Teleport to="body">
          <Transition name="menu-pop">
            <div
              v-if="createOpen"
              ref="createPanel"
              class="create-panel"
              :style="createPanelStyle"
              role="menu"
              data-floating-panel
              data-create-panel
            >
              <button
                type="button"
                role="menuitem"
                class="row"
                data-new-account
                @click.stop="createAccount"
              >
                <Users :size="12" class="row-icon" />
                <span>{{ $t("app.newIdentity") }}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                class="row"
                data-new-site
                @click.stop="createSite"
              >
                <Globe :size="12" class="row-icon" />
                <span>{{ $t("app.newSite") }}</span>
              </button>
            </div>
          </Transition>
        </Teleport>
      </span>
    </div>

    <button
      v-for="group in listedGroups"
      :key="group.siteId"
      type="button"
      class="nav-row site"
      :class="{ active: group.siteId === activeSiteId }"
      :data-site-row="group.siteId"
      :title="group.name"
      @click="emit('selectSite', group.siteId)"
    >
      <span class="nav-name">{{ group.name }}</span>
      <span class="nav-count mono">{{ group.people.length }}</span>
    </button>
    <p v-if="!hasGroups" class="nav-empty">{{ $t("app.noSitesYet") }}</p>
  </div>
</template>

<style scoped>
.split-nav {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-height: 0;
  overflow-y: auto;
  padding-right: 8px;
  border-right: 1px solid var(--line-soft);
}

/*
 * The search field, at the top of the left column.
 *
 * Full width of the column and shaped like a field, not like a toolbar control:
 * it filters the list underneath it, and the field's own width is the claim
 * "type here to narrow what is below".
 */
.nav-search {
  display: flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 7px;
  margin-bottom: 8px;
  border: 1px solid var(--line-soft);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--text) 4%, transparent);
  color: var(--faint);
  flex: 0 0 auto;
}

.nav-search:focus-within {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--line-soft));
}

.nav-search input {
  flex: 1 1 auto;
  min-width: 0;
  border: 0;
  background: none;
  color: var(--text);
  font-size: var(--fs-2xs);
  outline: none;
}

.nav-search input::placeholder {
  color: var(--faint);
}

.nav-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding: 2px 6px 4px;
  font-size: 10px;
  letter-spacing: 0.04em;
  color: var(--faint);
  flex: 0 0 auto;
}

.nav-head-sites {
  margin-top: 10px;
}

.nav-add {
  display: grid;
  place-items: center;
  width: 16px;
  height: 16px;
  border-radius: var(--radius-sm);
  color: var(--faint);
}

.nav-add:hover {
  background: color-mix(in srgb, var(--text) 8%, transparent);
  color: var(--text);
}

/* The create door's anchor. `inline-flex` so the button inside keeps its own box
   instead of stretching to the row's height. */
.create-root {
  display: inline-flex;
}

/*
 * The create menu: two rows, no icons column.
 *
 * Placed by `useAnchoredPanel` in viewport coordinates (it teleports to `<body>`),
 * which is what lets it escape the pane's `overflow: hidden` — and the reason it
 * is unaffected by the pane's `backdrop-filter` making that box a containing
 * block for fixed descendants.
 */
.create-panel {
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

/* The exit mirrors the entrance at the faster, accelerating token split:
   entries settle, exits leave. `forwards` holds the last frame until Vue
   unmounts the panel, and `pointer-events: none` hands clicks back to the page
   during the exit instead of letting a vanishing panel eat one. */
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

.create-panel .row {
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

.create-panel .row:hover {
  background: var(--surface-2);
  color: var(--text);
}

.create-panel .row-icon {
  flex: 0 0 auto;
  color: var(--faint);
}

/* One row per place. The left column is a table of contents, so its rows are
   text with a count — a tile in the narrow column would be a card with nothing
   in it. */
.nav-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 26px;
  padding: 0 6px;
  border-radius: var(--radius-sm);
  color: var(--text-secondary);
  font-size: var(--fs-sm);
  text-align: left;
  flex: 0 0 auto;
}

.nav-row:hover {
  background: color-mix(in srgb, var(--text) 7%, transparent);
  color: var(--text);
}

.nav-row.active {
  background: var(--surface-3);
  color: var(--text);
}

/* The default session is marked on its icon, not by a filled row: the row is a
   place you open, and a filled row reads as "you are here". */
.nav-row.current .nav-icon {
  color: var(--accent);
}

.nav-row.dashed {
  border: 1px dashed var(--line-soft);
  color: var(--muted);
}

.nav-icon {
  flex: 0 0 auto;
  color: var(--faint);
}

.nav-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nav-count {
  flex: 0 0 auto;
  font-size: 10px;
  color: var(--faint);
}

/*
 * A global identity's row: name, an optional 「默认」 badge, and its writes.
 *
 * The actions stay hidden until the row is hovered or focused. They are the
 * low-frequency half of the row — an identity is clicked to open it far more
 * often than it is renamed — and three resting icons in a 200px column would
 * leave the name four characters.
 */
.identity-row {
  position: relative;
}

.identity-badge {
  flex: 0 0 auto;
  padding: 0 4px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  color: var(--accent-text);
  font-size: var(--fs-2xs);
  line-height: 15px;
}

.identity-actions {
  display: flex;
  align-items: center;
  gap: 1px;
  flex: 0 0 auto;
  opacity: 0;
}

.identity-row:hover .identity-actions,
.identity-row:focus-within .identity-actions {
  opacity: 1;
}

.row-action {
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border-radius: 3px;
  color: var(--faint);
}

.row-action:hover {
  background: color-mix(in srgb, var(--text) 9%, transparent);
  color: var(--text);
}

.row-action.danger:hover {
  background: color-mix(in srgb, var(--red) 16%, transparent);
  color: var(--red);
}

.nav-empty {
  margin: 0;
  padding: 4px 6px;
  font-size: var(--fs-2xs);
  color: var(--faint);
}
</style>
