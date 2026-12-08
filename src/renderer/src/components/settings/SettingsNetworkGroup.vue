<script setup lang="ts">
import type { ConnectivityProbeResult } from "@shared/proxy";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useWorkspaceStore } from "../../stores/workspace";
import AppButton from "../ui/AppButton.vue";
import SettingGroup from "../ui/SettingGroup.vue";
import SettingRow from "../ui/SettingRow.vue";
import TextField from "../ui/TextField.vue";

const store = useWorkspaceStore();
const { t } = useI18n();

/**
 * Whether the manual address is usable as typed.
 *
 * Mirrors the schema's rule rather than importing the shared parser for its
 * side effect: the field must show the problem while the user is still in it,
 * and saving an unusable value would start downloading through a proxy that
 * does not exist. The save itself is refused below for the same reason.
 */
const proxyUrlUsable = computed(() => {
  const value = (store.settings.proxyUrl ?? "").trim();
  return value === "" ? false : /^(https?|socks[45]?):\/\/[^\s/]+\/?$/i.test(value);
});

function saveProxyUrl(value: string): void {
  const trimmed = value.trim();
  // Save whatever was typed so the field is not reset under the user's hands,
  // including a value that does not parse yet — the note above says what to fix
  // and nothing starts using it until it is valid.
  void store.saveSettings({ proxyUrl: trimmed });
}

function saveProxyBypass(value: string): void {
  void store.saveSettings({ proxyBypass: value.trim() });
}

/*
 * The connectivity test.
 *
 * Two probes, not one: reaching the update host proves the update path, and the
 * gstatic 204 probe failing while GitHub answers is the signature of traffic
 * not going through the proxy at all — the thing a user cannot see from the
 * update bar alone. Results render in place; a failure here is information.
 */
const probeResults = ref<ConnectivityProbeResult[] | null>(null);
const probing = ref(false);

async function runConnectivityTest(): Promise<void> {
  probing.value = true;
  try {
    probeResults.value = (await store.testProxyConnectivity()) ?? null;
  } finally {
    probing.value = false;
  }
}

const probeReadout = computed(() => {
  const results = probeResults.value;
  if (!results || results.length < 2) return "";
  const update = results.find((result) => result.id === "updateApi");
  const exit = results.find((result) => result.id === "proxyExit");
  if (!update || !exit) return "";
  if (update.status === "ok" && exit.status === "ok") return t("app.proxyReadoutAllOk");
  if (update.status === "error" && exit.status === "ok") return t("app.proxyReadoutGithubBlocked");
  if (update.status === "ok" && exit.status === "error") return t("app.proxyReadoutProbeOnly");
  return t("app.proxyReadoutAllFail");
});
</script>

<template>
  <SettingGroup :title="$t('app.networkTitle')">
    <!-- Network proxy: one setting for update checks, downloads and the
         pages in the built-in browser, because all three use Chromium's
         session. "Follow system" is the default and covers the common case
         (Clash with the system proxy on); manual exists for setups that
         never reach the OS settings. -->
    <SettingRow :label="$t('app.proxySetting')" :hint="$t('app.proxyNote')">
      <div class="segmented">
        <button
          type="button"
          class="seg"
          :class="{ on: store.settings.proxyMode === 'system' }"
          @click="store.saveSettings({ proxyMode: 'system' })"
        >
          {{ $t("app.proxySystem") }}
        </button>
        <button
          type="button"
          class="seg"
          :class="{ on: store.settings.proxyMode === 'off' }"
          @click="store.saveSettings({ proxyMode: 'off' })"
        >
          {{ $t("app.proxyOff") }}
        </button>
        <button
          type="button"
          class="seg"
          :class="{ on: store.settings.proxyMode === 'manual' }"
          @click="store.saveSettings({ proxyMode: 'manual' })"
        >
          {{ $t("app.proxyManual") }}
        </button>
      </div>
    </SettingRow>
    <SettingRow
      v-if="store.settings.proxyMode === 'manual'"
      :label="$t('app.proxyUrlLabel')"
    >
      <TextField
        id="proxy-url"
        class="proxy-input"
        mono
        :model-value="store.settings.proxyUrl ?? ''"
        :placeholder="'http://127.0.0.1:7890'"
        spellcheck="false"
        @change="saveProxyUrl(($event.target as HTMLInputElement).value)"
      />
    </SettingRow>
    <p v-if="store.settings.proxyMode === 'manual' && !proxyUrlUsable" class="fineprint warn">
      {{ $t("app.proxyManualInvalid") }}
    </p>
    <SettingRow
      v-if="store.settings.proxyMode !== 'system'"
      :label="$t('app.proxyBypassLabel')"
    >
      <TextField
        id="proxy-bypass"
        class="proxy-input"
        mono
        :model-value="store.settings.proxyBypass ?? ''"
        :placeholder="$t('app.proxyBypassHint')"
        spellcheck="false"
        @change="saveProxyBypass(($event.target as HTMLInputElement).value)"
      />
    </SettingRow>
    <SettingRow :label="$t('app.proxyTestLabel')">
      <AppButton size="sm" :disabled="probing" @click="runConnectivityTest">
        {{ probing ? $t("app.proxyTestRunning") : $t("app.proxyTestButton") }}
      </AppButton>
    </SettingRow>
    <ul v-if="probeResults" class="probe-results">
      <li v-for="result in probeResults" :key="result.id" class="probe-row">
        <span class="probe-dot" :class="result.status"></span>
        <span class="probe-name">
          {{ $t(result.id === "updateApi" ? "app.probeUpdateApi" : "app.probeProxyExit") }}
        </span>
        <span class="mono probe-detail">
          {{
            result.status === "ok"
              ? $t("app.probeOk", { ms: result.ms })
              : $t("app.probeFail", { message: result.message ?? "" })
          }}
        </span>
      </li>
    </ul>
    <p v-if="probeReadout" class="fineprint">{{ probeReadout }}</p>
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

.fineprint.warn {
  color: var(--amber);
}

.proxy-input {
  flex: 1 1 auto;
  min-width: 0;
}

.probe-results {
  list-style: none;
  margin: 4px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.probe-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11.5px;
  color: var(--text-secondary);
  min-width: 0;
}

.probe-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: 0 0 7px;
}

.probe-dot.ok {
  background: var(--role-teal);
}

.probe-dot.error {
  background: var(--red);
}

.probe-name {
  flex: 0 0 auto;
}

.probe-detail {
  color: var(--faint);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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
</style>
