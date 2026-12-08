<script setup lang="ts">
import { RELEASES_PAGE_URL, REPOSITORY_URL, type UpdateCheckResult } from "@shared/update";
import { ExternalLink, Github, RefreshCw } from "lucide-vue-next";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useConfirmStore } from "../../stores/confirm";
import { useWorkspaceStore } from "../../stores/workspace";
import AppButton from "../ui/AppButton.vue";
import SettingGroup from "../ui/SettingGroup.vue";

const emit = defineEmits<{
  updateFound: [result: UpdateCheckResult];
}>();

const store = useWorkspaceStore();
const confirm = useConfirmStore();
const { t } = useI18n();

const update = ref<UpdateCheckResult | null>(null);
const checkingUpdate = ref(false);

const updateTone = computed(() => {
  if (!update.value) return "muted";
  if (update.value.status === "available") return "warn";
  if (update.value.status === "error") return "error";
  return "ok";
});

const updateText = computed(() => {
  if (!update.value) return t("app.updateIdle");
  if (update.value.status === "current") {
    return t("app.updateCurrent", { version: update.value.current });
  }
  if (update.value.status === "available") {
    return t("app.updateAvailable", {
      current: update.value.current,
      latest: update.value.latest,
    });
  }
  return t("app.updateFailed");
});

async function checkUpdate() {
  checkingUpdate.value = true;
  try {
    const result = await window.ensemble.checkUpdate();
    update.value = result;
    // A manual check asks "is there one?" — the answer belongs in the update
    // dialog, not in a line of text the user then has to act on elsewhere.
    if (result.status === "available") emit("updateFound", result);
  } finally {
    checkingUpdate.value = false;
  }
}

async function openExternal(url: string) {
  await window.ensemble.openExternal(url);
}

async function quitApp() {
  const accepted = await confirm.ask({
    title: t("app.confirmQuitTitle"),
    body: t("app.quitConfirm"),
    confirmLabel: t("app.confirmQuitAction"),
    tone: "danger",
  });
  if (!accepted) return;
  await window.ensemble.quitApp();
}
</script>

<template>
  <SettingGroup :title="$t('app.about')">
    <template #actions>
      <AppButton variant="danger" @click="quitApp">{{ $t("app.quitApp") }}</AppButton>
    </template>
    <dl class="about">
      <div>
        <dt>{{ $t("app.version") }}</dt>
        <dd class="mono">{{ store.snapshot?.appVersion }}</dd>
      </div>
      <div>
        <dt>{{ $t("app.platform") }}</dt>
        <dd class="mono">{{ store.snapshot?.platform }}</dd>
      </div>
      <div>
        <dt>{{ $t("app.dataDir") }}</dt>
        <dd class="mono">{{ store.snapshot?.userDataDir }}</dd>
      </div>
      <div>
        <dt>{{ $t("app.profileRoot") }}</dt>
        <dd class="mono">{{ store.snapshot?.userDataDir }}\profiles</dd>
      </div>
    </dl>

    <div class="update-row">
      <div class="update-copy">
        <p class="update-state" :class="updateTone">
          {{ updateText }}
        </p>
        <p v-if="update?.status === 'available'" class="update-hint">
          {{ $t("app.updateManualHint") }}
        </p>
      </div>
      <div class="update-actions">
        <AppButton :disabled="checkingUpdate" @click="checkUpdate">
          <RefreshCw :size="12" :class="{ spinning: checkingUpdate }" />
          {{ checkingUpdate ? $t("app.updateChecking") : $t("app.updateCheck") }}
        </AppButton>
        <AppButton @click="openExternal(update?.url ?? RELEASES_PAGE_URL)">
          <ExternalLink :size="12" />
          {{ $t("app.openReleases") }}
        </AppButton>
        <AppButton @click="openExternal(REPOSITORY_URL)">
          <Github :size="12" />
          {{ $t("app.openRepository") }}
        </AppButton>
      </div>
    </div>
  </SettingGroup>
</template>

<style scoped>
.about {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 18px;
  margin: 12px 0 0;
}

.about div {
  display: flex;
  gap: 10px;
  align-items: baseline;
  min-width: 0;
}

.about dt {
  font-size: 10.5px;
  color: var(--faint);
  letter-spacing: 0.06em;
  min-width: 70px;
}

.about dd {
  margin: 0;
  font-size: 11px;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  direction: rtl;
  text-align: left;
}

.update-row {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--line-soft);
  display: flex;
  align-items: flex-start;
  gap: 16px;
  flex-wrap: wrap;
}

.update-copy {
  min-width: 0;
  flex: 1 1 260px;
}

.update-state {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.6;
}

.update-state.muted {
  color: var(--faint);
}

.update-state.ok {
  color: var(--green);
}

.update-state.warn {
  color: var(--accent-text);
}

.update-state.error {
  color: var(--red);
}

.update-hint {
  margin: 4px 0 0;
  font-size: 10.5px;
  line-height: 1.6;
  color: var(--faint);
}

.update-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
  flex-wrap: wrap;
}

.spinning {
  animation: spin var(--motion-slow) linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 1000px) {
  .about {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
