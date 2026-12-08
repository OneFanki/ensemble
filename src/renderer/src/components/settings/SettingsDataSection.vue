<script setup lang="ts">
import type { BundleImportResult, BundlePreview } from "@shared/accounts-transfer";
import type { ImportPreview, ImportResult } from "@shared/transfer";
import { Download, Upload } from "lucide-vue-next";
import { onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useConfirmStore } from "../../stores/confirm";
import { useWorkspaceStore } from "../../stores/workspace";
import AppButton from "../ui/AppButton.vue";
import Checkbox from "../ui/Checkbox.vue";
import SettingGroup from "../ui/SettingGroup.vue";
import SettingRow from "../ui/SettingRow.vue";
import TextField from "../ui/TextField.vue";

const store = useWorkspaceStore();
const confirm = useConfirmStore();
const { t } = useI18n();

// ---- data transfer ----
const includeSecrets = ref(false);
const exportPassphrase = ref("");
const importPreview = ref<{ path: string; preview: ImportPreview } | null>(null);
const importPassphrase = ref("");
const importResult = ref<ImportResult | null>(null);
const transferError = ref<string | null>(null);

// ---- profile merge invitation ----
// Read once when the section mounts; the actions re-read it, because both answers
// end with the block leaving the page.
const mergeStatus = ref<{
  pending: boolean;
  profiles: Array<{ id: string; name: string }>;
} | null>(null);

async function loadMergeStatus(): Promise<void> {
  mergeStatus.value = (await store.profileMergeStatus()) ?? null;
}

async function mergeProfilesNow(): Promise<void> {
  const profiles = mergeStatus.value?.profiles ?? [];
  const accepted = await confirm.ask({
    title: t("app.mergeProfilesTitle"),
    body: t("app.mergeProfilesBody", {
      count: profiles.length,
      names: profiles.map((profile) => profile.name).join("、"),
    }),
    confirmLabel: t("app.mergeProfilesConfirm"),
    tone: "danger",
  });
  if (!accepted) return;
  await store.mergeProfilesToDefault();
  await loadMergeStatus();
}

async function keepProfilesAsIs(): Promise<void> {
  await store.keepProfiles();
  await loadMergeStatus();
}

onMounted(async () => {
  await loadMergeStatus();
});

async function doExport() {
  transferError.value = null;
  if (includeSecrets.value && exportPassphrase.value.length < 8) {
    transferError.value = t("app.exportPassphraseShort");
    return;
  }
  const outcome = await store.exportWorkspace({
    includeSecrets: includeSecrets.value,
    ...(includeSecrets.value ? { passphrase: exportPassphrase.value } : {}),
  });
  if (!outcome) return;
  if (outcome.canceled) return;
  exportPassphrase.value = "";
  store.notify(
    t("app.toastExportDone", {
      identities: outcome.counts?.identities ?? 0,
      secrets: outcome.secretsIncluded ? t("app.exportWithSecrets") : t("app.exportNoSecrets"),
    }),
    "success",
  );
}

async function doPickImport() {
  transferError.value = null;
  importResult.value = null;
  const picked = await store.pickImport();
  if (!picked || picked.canceled || !picked.preview) return;
  importPreview.value = { path: picked.path ?? "", preview: picked.preview };
}

async function doApplyImport() {
  transferError.value = null;
  if (importPreview.value?.preview.hasSecrets && importPassphrase.value.length === 0) {
    transferError.value = t("app.importNeedsPassphrase");
    return;
  }
  const result = await store.applyImport(
    importPreview.value?.preview.hasSecrets ? importPassphrase.value : undefined,
  );
  if (!result) return;
  importResult.value = result;
  importPreview.value = null;
  importPassphrase.value = "";
}

/* ---- account bundles: a colleague's shared logins, not a whole workspace ---- */
const accountsPreview = ref<{ path: string; preview: BundlePreview } | null>(null);
const accountsPassphrase = ref("");
const accountsResult = ref<BundleImportResult | null>(null);

async function pickAccountsImport(): Promise<void> {
  transferError.value = null;
  accountsResult.value = null;
  const picked = await window.ensemble.pickAccountsImport();
  if (picked.canceled || !picked.preview) return;
  accountsPreview.value = { path: picked.path ?? "", preview: picked.preview };
}

async function applyAccountsImport(): Promise<void> {
  transferError.value = null;
  if (accountsPreview.value?.preview.hasSecrets && accountsPassphrase.value.length === 0) {
    transferError.value = t("app.importNeedsPassphrase");
    return;
  }
  try {
    const outcome = await window.ensemble.applyAccountsImport(
      accountsPreview.value?.preview.hasSecrets ? accountsPassphrase.value : undefined,
    );
    accountsResult.value = outcome.result;
    accountsPreview.value = null;
    accountsPassphrase.value = "";
  } catch (error) {
    transferError.value = (error as Error).message;
  }
}
</script>

<template>
  <!--
    The one-time profile merge invitation. It exists only for a workspace
    that was built when named profiles were a thing the user managed — a
    workspace with just the built-in default never sees it, and once it
    has been answered (either way) it never comes back.
  -->
  <SettingGroup v-if="mergeStatus?.pending" :title="$t('app.mergeProfilesTitle')">
    <SettingRow :label="$t('app.mergeProfilesCount', { count: mergeStatus.profiles.length })">
      <span class="mono merge-names">
        {{ mergeStatus.profiles.map((profile) => profile.name).join("、") }}
      </span>
    </SettingRow>
    <p class="fineprint" data-merge-note>{{ $t("app.mergeProfilesExplain") }}</p>
    <p class="fineprint">
      {{
        $t("app.mergeProfilesKeepNote", {
          dir: (store.snapshot?.userDataDir ?? "") + "\\profiles",
        })
      }}
    </p>
    <div class="vault-actions">
      <AppButton variant="primary" data-merge-apply @click="mergeProfilesNow">
        {{ $t("app.mergeProfilesConfirm") }}
      </AppButton>
      <AppButton data-merge-keep @click="keepProfilesAsIs">
        {{ $t("app.mergeProfilesKeep") }}
      </AppButton>
    </div>
  </SettingGroup>

  <SettingGroup :title="$t('app.dataTitle')">
    <SettingRow :label="$t('app.closeToTray')" :hint="$t('app.closeToTrayNote')">
      <div class="segmented">
        <button
          type="button"
          class="seg"
          :class="{ on: store.settings.closeToTray }"
          @click="store.saveSettings({ closeToTray: true })"
        >
          {{ $t("app.on") }}
        </button>
        <button
          type="button"
          class="seg"
          :class="{ on: !store.settings.closeToTray }"
          @click="store.saveSettings({ closeToTray: false })"
        >
          {{ $t("app.off") }}
        </button>
      </div>
    </SettingRow>

    <div class="transfer">
      <div class="transfer-col">
        <h3>{{ $t("app.exportTitle") }}</h3>
        <Checkbox v-model="includeSecrets">
          {{ $t("app.exportIncludeSecrets") }}
        </Checkbox>
        <TextField
          v-if="includeSecrets"
          v-model="exportPassphrase"
          type="password"
          mono
          :placeholder="$t('app.exportPassphrasePlaceholder')"
          autocomplete="new-password"
        />
        <AppButton variant="primary" :disabled="store.busy === 'transfer'" @click="doExport">
          <Download :size="12" />
          {{ $t("app.exportAction") }}
        </AppButton>
        <p class="fineprint">{{ $t("app.exportNote") }}</p>
      </div>

      <div class="transfer-col">
        <h3>{{ $t("app.importTitle") }}</h3>
        <div v-if="importPreview" class="preview-box">
          <p class="preview-name mono">{{ importPreview.path }}</p>
          <dl class="preview-counts">
            <div>
              <dt>{{ $t("app.sites") }}</dt>
              <dd class="mono">{{ importPreview.preview.sites }}</dd>
            </div>
            <div>
              <dt>{{ $t("app.identities") }}</dt>
              <dd class="mono">{{ importPreview.preview.identities }}</dd>
            </div>
            <div>
              <dt>{{ $t("app.views") }}</dt>
              <dd class="mono">{{ importPreview.preview.views }}</dd>
            </div>
            <div>
              <dt>{{ $t("app.layoutPresets") }}</dt>
              <dd class="mono">{{ importPreview.preview.layoutPresets }}</dd>
            </div>
          </dl>
          <TextField
            v-if="importPreview.preview.hasSecrets"
            v-model="importPassphrase"
            type="password"
            mono
            :placeholder="$t('app.importPassphrasePlaceholder')"
            autocomplete="current-password"
          />
          <div class="vault-actions">
            <AppButton
              variant="primary"
              :disabled="store.busy === 'transfer'"
              @click="doApplyImport"
            >
              {{ $t("app.importApply") }}
            </AppButton>
            <AppButton @click="importPreview = null">
              {{ $t("app.cancel") }}
            </AppButton>
          </div>
        </div>
        <AppButton v-else :disabled="store.busy === 'transfer'" @click="doPickImport">
          <Upload :size="12" />
          {{ $t("app.importPick") }}
        </AppButton>
        <p v-if="importResult" class="fineprint">
          {{
            $t("app.importResult", {
              added: importResult.added,
              updated: importResult.updated,
              skipped: importResult.skipped,
            })
          }}
        </p>
        <p class="fineprint">{{ $t("app.importNote") }}</p>
      </div>

      <!-- A colleague's shared logins. Not a workspace file: it lands by
           site URL and username, and carries only the accounts they chose. -->
      <div class="transfer-col">
        <h3>{{ $t("app.accountsImportTitle") }}</h3>
        <div v-if="accountsPreview" class="preview-box">
          <p class="preview-name mono">{{ accountsPreview.path }}</p>
          <dl class="preview-counts">
            <div>
              <dt>{{ $t("app.sites") }}</dt>
              <dd class="mono">{{ accountsPreview.preview.sites }}</dd>
            </div>
            <div>
              <dt>{{ $t("app.identities") }}</dt>
              <dd class="mono">{{ accountsPreview.preview.accounts }}</dd>
            </div>
            <div>
              <dt>{{ $t("app.accountsImportWithPasswords") }}</dt>
              <dd class="mono">{{ accountsPreview.preview.withPasswords }}</dd>
            </div>
          </dl>
          <p v-if="accountsPreview.preview.matchingSites.length" class="fineprint">
            {{
              $t("app.accountsImportMatching", {
                names: accountsPreview.preview.matchingSites.join("、"),
              })
            }}
          </p>
          <TextField
            v-if="accountsPreview.preview.hasSecrets"
            v-model="accountsPassphrase"
            type="password"
            mono
            :placeholder="$t('app.importPassphrasePlaceholder')"
            autocomplete="current-password"
          />
          <div class="vault-actions">
            <AppButton variant="primary" @click="applyAccountsImport">
              {{ $t("app.importApply") }}
            </AppButton>
            <AppButton @click="accountsPreview = null">
              {{ $t("app.cancel") }}
            </AppButton>
          </div>
        </div>
        <AppButton v-else @click="pickAccountsImport">
          <Upload :size="12" />
          {{ $t("app.accountsImportPick") }}
        </AppButton>
        <p v-if="accountsResult" class="fineprint">
          {{
            $t("app.accountsImportResult", {
              added: accountsResult.accountsAdded,
              updated: accountsResult.accountsUpdated,
              passwords: accountsResult.passwordsWritten,
            })
          }}
        </p>
        <p class="fineprint">{{ $t("app.accountsImportNote") }}</p>
      </div>
    </div>
    <p v-if="transferError" class="error" role="alert">{{ transferError }}</p>
  </SettingGroup>
</template>

<style scoped>
.fineprint {
  margin: 10px 0 6px;
  font-size: 11px;
  line-height: 1.6;
  color: var(--faint);
  max-width: 620px;
}

.segmented {
  display: flex;
  gap: 2px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--seg-track);
  padding: 2px;
}

.seg {
  padding: 5px 10px;
  border-radius: 3px;
  font-size: var(--fs-xs);
  color: var(--muted);
  transition:
    background var(--motion-fast) var(--ease-out),
    color var(--motion-fast) var(--ease-out);
}

.seg:hover {
  color: var(--text-secondary);
}

.seg.on {
  background: var(--seg-thumb);
  color: var(--text);
  font-weight: 500;
  box-shadow: inset 0 0 0 1px var(--seg-thumb-line);
}

.vault-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  flex-wrap: wrap;
}

.error {
  margin: 0;
  font-size: 11px;
  color: var(--red);
}

/* The profile names are data, not prose: the mono face says "these are the rows
   being talked about", and the wrap keeps a long list from pushing the row. */
.merge-names {
  font-size: 11px;
  color: var(--text-secondary);
  overflow-wrap: anywhere;
  text-align: right;
}

.transfer {
  display: grid;
  /* Three groups now (workspace export, workspace import, account import), but
     they wrap rather than squeeze: each column has a form in it. */
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 12px;
  margin-top: 12px;
}

.transfer-col {
  border: 1px solid var(--line-soft);
  border-radius: var(--radius);
  background: var(--bg-elevated);
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.transfer-col h3 {
  margin: 0;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--text-secondary);
}

/* These sit on the boxed panel, not on the page, so their fill follows it. */
.transfer-col :deep(.input) {
  background: var(--surface);
  padding: 6px 9px;
  font-size: 11px;
}

.preview-box {
  border: 1px solid color-mix(in srgb, var(--accent) 35%, var(--line));
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--accent) 5%, var(--surface));
  padding: 9px 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.preview-name {
  margin: 0;
  font-size: 10px;
  color: var(--faint);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-counts {
  margin: 0;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.preview-counts dt {
  font-size: 9.5px;
  color: var(--faint);
}

.preview-counts dd {
  margin: 2px 0 0;
  font-size: 11.5px;
  color: var(--text-secondary);
}
</style>
