<script setup lang="ts">
import type { BrowserProfile } from "@shared/types";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useWorkspaceStore } from "../../stores/workspace";
import Modal from "../Modal.vue";
import SelectField from "../SelectField.vue";
import AppButton from "../ui/AppButton.vue";
import FormField from "../ui/FormField.vue";
import TextField from "../ui/TextField.vue";

const props = defineProps<{
  selected: Set<string>;
}>();

const emit = defineEmits<{
  batchDone: [];
}>();

const store = useWorkspaceStore();
const { t } = useI18n();

/** Site choices for the batch re-link dialog. */
const siteOptions = computed(() =>
  store.sites.map((site) => ({
    value: site.id,
    label: site.name,
    hint: site.baseUrl,
  })),
);

/** The site picked in the link dialog, before it is confirmed. */
const linkSiteId = ref<string | undefined>(undefined);
const linkOpen = ref(false);

function openLinkSite(): void {
  if (props.selected.size === 0) return;
  // Default to the site most of the selection already belongs to, so the common
  // case (fixing one or two strays) needs no choice at all.
  const counts = new Map<string, number>();
  for (const identity of store.identities) {
    if (!props.selected.has(identity.id) || !identity.siteId) continue;
    counts.set(identity.siteId, (counts.get(identity.siteId) ?? 0) + 1);
  }
  const majority = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  linkSiteId.value = majority ?? store.defaultSite?.id;
  linkOpen.value = true;
}

/**
 * Points every selected account at the confirmed site.
 *
 * Confirmation is the point of the dialog: this write moves credentials' home
 * site for a whole batch, and an accidental click on a dropdown row was one
 * stray pointer away from doing it silently.
 */
async function confirmLinkSite(): Promise<void> {
  const siteId = linkSiteId.value;
  if (!siteId || props.selected.size === 0) return;
  const result = await store.linkIdentitiesToSite([...props.selected], siteId);
  if (!result) return;
  linkOpen.value = false;
  emit("batchDone");
}

/*
 * Sharing the selected accounts with a colleague.
 *
 * This is not the settings → Data export: that one migrates the whole workspace
 * (sites, views, layouts, ids). Here the point is "these three tenant logins",
 * so the selection is the payload and the receiver matches them by URL and
 * username in their own workspace.
 */
const exportOpen = ref(false);
const exportPassphrase = ref("");
const exportError = ref("");
const exporting = ref(false);

function openExport(): void {
  exportError.value = "";
  exportOpen.value = true;
}

async function doExport(): Promise<void> {
  exportError.value = "";
  const passphrase = exportPassphrase.value;
  if (passphrase && passphrase.length < 8) {
    exportError.value = t("app.accountsExportPassTooShort");
    return;
  }
  exporting.value = true;
  try {
    const ids = [...props.selected];
    // Sites are derived from the accounts, so the receiver gets somewhere to
    // attach them without the sender having to pick sites separately.
    const result = await window.ensemble.exportAccounts({
      siteIds: [],
      identityIds: ids,
      ...(passphrase ? { passphrase } : {}),
    });
    if (result.canceled) return;
    store.notify(
      t("app.accountsExportDone", {
        accounts: result.counts?.accounts ?? ids.length,
        sites: result.counts?.sites ?? 0,
      }),
      "success",
    );
    exportOpen.value = false;
    exportPassphrase.value = "";
    emit("batchDone");
  } catch (error) {
    exportError.value = (error as Error).message;
  } finally {
    exporting.value = false;
  }
}

/**
 * Creating or renaming a global identity from the list it joins.
 *
 * A form, so it is a dialog: the name is the only field, and a dialog puts the
 * focus in it and the verdict one click away.
 */
const identityCreateOpen = ref(false);
const identityName = ref("");
const identityError = ref("");
/**
 * Set while the dialog is renaming an existing row; `null` means it is creating
 * one. Declared with the rest of the dialog state because `openCreateIdentity`
 * has to clear it — a create opened after a rename would otherwise carry the old
 * row along and overwrite it.
 */
const renameTarget = ref<BrowserProfile | null>(null);

function openCreateIdentity(): void {
  identityName.value = "";
  identityError.value = "";
  renameTarget.value = null;
  identityCreateOpen.value = true;
}

function closeIdentityDialog(): void {
  identityCreateOpen.value = false;
  renameTarget.value = null;
}

async function submitIdentity(): Promise<void> {
  const name = identityName.value.trim();
  if (!name) {
    identityError.value = t("app.sessionNeedsName");
    return;
  }
  const saved = await store.createProfile(name);
  // `run` in the store answers `undefined` after toasting the rejection, so the
  // dialog only closes on a write that landed.
  if (saved === undefined) return;
  identityCreateOpen.value = false;
  identityError.value = "";
}

/**
 * Renaming a global identity.
 *
 * Same dialog as creating one, with the row's current name filled in — an
 * identity has a name and nothing else, so the two are one form. Built-ins are
 * not offered it: their ids are what old partitions are looked up by, and a
 * renamed built-in would only make the label disagree with the data.
 */
function openRenameIdentity(profile: BrowserProfile): void {
  identityName.value = profile.name;
  identityError.value = "";
  renameTarget.value = profile;
  identityCreateOpen.value = true;
}

async function submitIdentityRename(): Promise<void> {
  const target = renameTarget.value;
  if (!target) return;
  const name = identityName.value.trim();
  if (!name) {
    identityError.value = t("app.sessionNeedsName");
    return;
  }
  const saved = await store.renameProfile(target.id, name);
  if (saved === undefined) return;
  identityCreateOpen.value = false;
  renameTarget.value = null;
  identityError.value = "";
}

defineExpose({
  openLinkSite,
  openExport,
  openCreateIdentity,
  openRenameIdentity,
});
</script>

<template>
  <!-- Choosing the target site is a dialog, not a dropdown in the bar: the
       write moves a whole batch's home site, so it gets an explicit confirm. -->
  <Modal
    :open="linkOpen"
    :title="$t('app.batchLinkSiteTitle')"
    :description="$t('app.batchLinkSiteDesc', { count: selected.size })"
    width="440px"
    @close="linkOpen = false"
  >
    <label class="link-field">
      <span class="label">{{ $t("app.identitySite") }}</span>
      <SelectField
        v-model="linkSiteId"
        :options="siteOptions"
        :placeholder="$t('app.identitySitePick')"
        :aria-label="$t('app.identitySite')"
      />
    </label>
    <template #footer>
      <span class="spacer"></span>
      <AppButton @click="linkOpen = false">{{ $t("app.cancel") }}</AppButton>
      <AppButton
        variant="primary"
        data-confirm-link-site
        :disabled="!linkSiteId || store.busy === 'identity'"
        @click="confirmLinkSite"
      >
        {{ $t("app.batchLinkSiteConfirm") }}
      </AppButton>
    </template>
  </Modal>

  <!-- Sharing a selection has one extra input — a passphrase — and that is
       enough to make it a dialog: an inline strip pushed the card grid down
       while it was open and lost the context of what was being shared. -->
  <Modal
    :open="exportOpen"
    :title="$t('app.accountsExportTitle')"
    :description="$t('app.accountsExportNote', { count: selected.size })"
    width="460px"
    @close="exportOpen = false"
  >
    <FormField :label="$t('app.accountsExportPassphrase')">
      <TextField
        v-model="exportPassphrase"
        type="password"
        autocomplete="new-password"
        :placeholder="$t('app.accountsExportPassphraseHint')"
      />
    </FormField>
    <p v-if="exportError" class="error" role="alert">{{ exportError }}</p>
    <template #footer>
      <span class="spacer"></span>
      <AppButton @click="exportOpen = false">{{ $t("app.cancel") }}</AppButton>
      <AppButton variant="primary" :disabled="exporting" @click="doExport">
        {{ exportPassphrase ? $t("app.accountsExportWithPassword") : $t("app.accountsExportPlain") }}
      </AppButton>
    </template>
  </Modal>

  <!-- The global identities' "one more": a name, and it joins the list. -->
  <Modal
    :open="identityCreateOpen"
    :title="renameTarget ? $t('app.sessionRename') : $t('app.identityNew')"
    width="380px"
    @close="closeIdentityDialog"
  >
    <form @submit.prevent="renameTarget ? submitIdentityRename() : submitIdentity()">
      <FormField :label="$t('app.sessionNameLabel')">
        <TextField
          v-model="identityName"
          type="text"
          maxlength="60"
          :placeholder="$t('app.sessionNamePlaceholder')"
          data-identity-name
        />
      </FormField>
      <p v-if="identityError" class="error" role="alert">{{ identityError }}</p>
    </form>
    <template #footer>
      <span class="spacer"></span>
      <AppButton @click="closeIdentityDialog">{{ $t("app.cancel") }}</AppButton>
      <AppButton
        variant="primary"
        data-identity-create
        @click="renameTarget ? submitIdentityRename() : submitIdentity()"
      >
        {{ renameTarget ? $t("app.save") : $t("app.sessionCreate") }}
      </AppButton>
    </template>
  </Modal>
</template>

<style scoped>
/* Dialog footer layout. Scoped styles do not reach Modal's own slots, so the
   spacer has to be defined here rather than reused from another component. */
.spacer {
  flex: 1;
}

.link-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.link-field .label {
  font-size: 10.5px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--faint);
}

/* The export dialog's two bits of furniture. Its body is one labelled field, so
   it borrows the link dialog's caption treatment rather than a second style. */
.field .label {
  font-size: 10.5px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--faint);
}

.error {
  margin: 0;
  font-size: 11px;
  color: var(--red);
}
</style>
