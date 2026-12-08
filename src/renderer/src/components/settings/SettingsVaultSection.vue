<script setup lang="ts">
import { ShieldAlert, ShieldCheck } from "lucide-vue-next";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useWorkspaceStore } from "../../stores/workspace";
import AppButton from "../ui/AppButton.vue";
import SettingGroup from "../ui/SettingGroup.vue";
import TextField from "../ui/TextField.vue";

const store = useWorkspaceStore();
const { t } = useI18n();

const unlockPassword = ref("");
const masterForm = ref<"set" | "change" | null>(null);
const currentPassword = ref("");
const nextPassword = ref("");
const confirmPassword = ref("");
const masterError = ref<string | null>(null);

const canSubmitMaster = computed(
  () =>
    nextPassword.value.length >= 8 &&
    nextPassword.value === confirmPassword.value &&
    (masterForm.value === "set" || currentPassword.value.length > 0),
);

async function submitUnlock() {
  const unlocked = await store.unlockVault(unlockPassword.value);
  if (unlocked) unlockPassword.value = "";
}

function toggleMasterForm(mode: "set" | "change") {
  masterForm.value = masterForm.value === mode ? null : mode;
  currentPassword.value = "";
  nextPassword.value = "";
  confirmPassword.value = "";
  masterError.value = null;
}

function resetMasterForm() {
  masterForm.value = null;
  currentPassword.value = "";
  nextPassword.value = "";
  confirmPassword.value = "";
  masterError.value = null;
}

async function submitMaster() {
  masterError.value = null;
  if (nextPassword.value !== confirmPassword.value) {
    masterError.value = t("app.masterMismatch");
    return;
  }
  if (masterForm.value === "set") {
    await store.setMasterPassword(nextPassword.value);
    resetMasterForm();
    return;
  }
  const changed = await store.changeMasterPassword(currentPassword.value, nextPassword.value);
  if (changed) resetMasterForm();
  else masterError.value = t("app.wrongMaster");
}
</script>

<template>
  <SettingGroup :title="$t('app.vaultTitle')">
    <div class="vault-row">
      <ShieldCheck v-if="store.credentials?.secure" :size="16" class="vault-icon ok" />
      <ShieldAlert v-else :size="16" class="vault-icon warn" />
      <div class="vault-copy">
        <span class="vault-title">
          {{ store.credentials?.secure ? $t("app.secure") : $t("app.insecure") }}
        </span>
        <span class="mono vault-backend">{{ store.credentials?.backend ?? "unknown" }}</span>
      </div>
      <span v-if="store.credentials?.warning" class="vault-warning">
        {{ store.credentials.warning }}
      </span>
    </div>

    <div v-if="store.credentials?.locked" class="vault-unlock">
      <TextField
        v-model="unlockPassword"
        type="password"
        mono
        :placeholder="$t('app.vaultUnlockPlaceholder')"
        autocomplete="current-password"
        @keyup.enter="submitUnlock"
      />
      <AppButton variant="primary" :disabled="!unlockPassword" @click="submitUnlock">
        {{ $t("app.unlock") }}
      </AppButton>
    </div>

    <div v-else-if="store.credentials?.mode === 'master'" class="vault-actions">
      <AppButton @click="toggleMasterForm('change')">{{ $t("app.changeMaster") }}</AppButton>
      <AppButton @click="store.lockVault()">{{ $t("app.lockNow") }}</AppButton>
      <AppButton v-if="store.credentials.canManageMaster" @click="store.removeMasterPassword()">
        {{ $t("app.backToKeychain") }}
      </AppButton>
    </div>

    <div v-else-if="store.credentials?.canManageMaster" class="vault-actions">
      <AppButton @click="toggleMasterForm('set')">{{ $t("app.setMaster") }}</AppButton>
    </div>

    <div v-if="masterForm" class="master-form">
      <TextField
        v-if="masterForm === 'change'"
        v-model="currentPassword"
        type="password"
        mono
        :placeholder="$t('app.currentMaster')"
        autocomplete="current-password"
      />
      <TextField
        v-model="nextPassword"
        type="password"
        mono
        :placeholder="masterForm === 'set' ? $t('app.setMasterPlaceholder') : $t('app.newMaster')"
        autocomplete="new-password"
      />
      <TextField
        v-model="confirmPassword"
        type="password"
        mono
        :placeholder="$t('app.repeatPassword')"
        autocomplete="new-password"
      />
      <div class="vault-actions">
        <AppButton variant="primary" :disabled="!canSubmitMaster" @click="submitMaster">
          {{ masterForm === "set" ? $t("app.enableMaster") : $t("app.saveNewMaster") }}
        </AppButton>
        <AppButton @click="resetMasterForm">{{ $t("app.cancel") }}</AppButton>
      </div>
      <p v-if="masterError" class="error" role="alert">{{ masterError }}</p>
    </div>
    <!-- Stays visible: a master password that cannot be recovered is a
         consequence nobody should discover afterwards. -->
    <p class="fineprint">{{ $t("app.vaultExplainer") }}</p>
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

.vault-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
  border: 1px solid var(--line-soft);
  border-radius: var(--radius);
  background: var(--bg-elevated);
  padding: 10px 12px;
}

.vault-icon.ok {
  color: var(--green);
}

.vault-icon.warn {
  color: var(--accent-text);
}

.vault-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.vault-title {
  font-size: 11.5px;
}

.vault-backend {
  font-size: 10.5px;
  color: var(--faint);
}

.vault-warning {
  margin-left: auto;
  max-width: 55%;
  font-size: 11px;
  line-height: 1.5;
  color: var(--accent-text);
}

.vault-unlock,
.vault-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  flex-wrap: wrap;
}

.vault-unlock :deep(.input) {
  flex: 1 1 220px;
}

.master-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 10px;
  border: 1px solid var(--line-soft);
  border-radius: var(--radius);
  background: var(--bg-elevated);
  padding: 10px 12px;
}

/* These sit on the boxed panel, not on the page, so their fill follows it. */
.master-form :deep(.input) {
  background: var(--surface);
  padding: 6px 9px;
  font-size: 11px;
}

.error {
  margin: 0;
  font-size: 11px;
  color: var(--red);
}
</style>
