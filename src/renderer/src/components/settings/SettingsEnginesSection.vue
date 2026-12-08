<script setup lang="ts">
import { Download, Monitor, Plus, RefreshCw } from "lucide-vue-next";
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useWorkspaceStore } from "../../stores/workspace";
import SelectField from "../SelectField.vue";
import AppButton from "../ui/AppButton.vue";
import SettingGroup from "../ui/SettingGroup.vue";
import SettingRow from "../ui/SettingRow.vue";

const store = useWorkspaceStore();
const { t } = useI18n();

const scanning = computed(() => store.busy === "scan");
const engines = computed(() => store.engines);

function statusLabel(status: string): string {
  if (status === "ready") return t("app.available");
  if (status === "blocked") return t("app.unavailable");
  return t("app.unverified");
}

/**
 * Choices for the one browser external launches use.
 *
 * "Automatic" is first and is the default, so a fresh install launches without
 * anyone opening this page. A blocked engine stays listed but disabled: hiding
 * it would make a launch fail with "no browser" while the browser sits right
 * there in the same list.
 */
const defaultBrowserOptions = computed(() => [
  { value: "__auto__", label: t("app.autoPickEngine") },
  ...engines.value.map((engine) => ({
    value: engine.id,
    label: `${engine.brand} ${engine.version ?? ""}`.trim(),
    hint:
      engine.status === "blocked"
        ? t("app.engineBlockedSuffix").trim()
        : !engine.cdp
          ? t("app.engineExternalSuffix").trim()
          : t("app.cdpMode"),
    disabled: engine.status === "blocked",
  })),
]);
</script>

<template>
  <SettingGroup :title="$t('app.engineList')">
    <template #actions>
      <AppButton :disabled="scanning" @click="store.addManualEngine()">
        <Plus :size="12" />
        {{ $t("app.addManual") }}
      </AppButton>
      <AppButton :disabled="scanning" @click="store.scanEngines()">
        <RefreshCw :size="12" :class="{ spin: scanning }" />
        {{ scanning ? $t("app.scanning") : $t("app.scanAgain") }}
      </AppButton>
    </template>

    <!-- The one browser external launches use. It replaced a per-site field:
         the title bar shows a single browser, so the setting behind it has
         to be single too, or the same switch routes differently per account. -->
    <SettingRow :label="$t('app.defaultBrowser')" :hint="$t('app.defaultBrowserNote')">
      <div class="select-slot wide-select">
        <SelectField
          :model-value="store.settings.defaultEngineId ?? '__auto__'"
          :options="defaultBrowserOptions"
          @update:model-value="
            store.saveSettings({
              defaultEngineId: $event === '__auto__' ? undefined : $event,
            })
          "
        />
      </div>
    </SettingRow>

    <div class="engine-table">
      <div class="engine-head">
        <span>{{ $t("app.tableBrowser") }}</span>
        <span>{{ $t("app.tableVersion") }}</span>
        <span>{{ $t("app.tableCapability") }}</span>
        <span>{{ $t("app.tableSource") }}</span>
        <span></span>
      </div>
      <div v-for="engine in engines" :key="engine.id" class="engine-row">
        <span class="e-brand">
          <span class="e-dot" :class="{ blocked: engine.status === 'blocked' }"></span>
          {{ engine.brand }}
        </span>
        <span class="mono e-version">{{ engine.version ?? "—" }}</span>
        <span class="e-capability">
          <span v-if="engine.status === 'blocked'" class="cap blocked">{{ statusLabel(engine.status) }}</span>
          <span v-else-if="engine.cdp" class="cap cdp">CDP</span>
          <span v-else class="cap external">{{ $t("app.externalOnly") }}</span>
        </span>
        <span class="mono e-source">{{ engine.source }}</span>
        <span class="e-actions">
          <button
            v-if="engine.source === 'manual'"
            class="link"
            type="button"
            @click="store.removeManualEngine(engine.exePath)"
          >
            ▲
          </button>
        </span>
      </div>
      <div v-if="!engines.length && !store.enginesReady" class="engine-empty">
        <RefreshCw :size="18" class="spin" />
        <span>{{ $t("app.scanningInstalled") }}</span>
      </div>
      <div v-else-if="!engines.length" class="engine-empty">
        <Monitor :size="18" />
        <span>{{ $t("app.noBrowsersHint") }}</span>
        <div class="links">
          <a href="https://www.google.com/chrome/" target="_blank" rel="noreferrer">
            <Download :size="11" /> Chrome
          </a>
          <a href="https://www.microsoft.com/edge" target="_blank" rel="noreferrer">
            <Download :size="11" /> Edge
          </a>
          <a href="https://brave.com/download/" target="_blank" rel="noreferrer">
            <Download :size="11" /> Brave
          </a>
        </div>
      </div>
    </div>
  </SettingGroup>
</template>

<style scoped>
.spin {
  animation: spin var(--motion-slow) linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.select-slot {
  width: 170px;
}

/* The engine list carries versions ("Microsoft Edge 155.0.4283.62"), which do
   not fit 170px and would truncate the part that tells two installs apart. */
.wide-select {
  width: 280px;
}

.engine-table {
  margin-top: 12px;
  border: 1px solid var(--line-soft);
  border-radius: var(--radius);
  overflow: hidden;
}

.engine-head,
.engine-row {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) 76px 110px 90px 28px;
  align-items: center;
  gap: 10px;
  padding: 7px 10px;
}

.engine-head {
  font-size: 10px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--faint);
  background: var(--bg-elevated);
  border-bottom: 1px solid var(--line-soft);
}

.engine-row {
  font-size: 11.5px;
  color: var(--text-secondary);
  border-bottom: 1px solid var(--line-soft);
}

.engine-row:last-child {
  border-bottom: 0;
}

.engine-row:hover {
  background: var(--surface-2);
}

.e-brand {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.e-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--green);
  flex: 0 0 5px;
}

.e-dot.blocked {
  background: var(--faint);
}

.e-version,
.e-source {
  font-size: 11px;
  color: var(--muted);
}

.cap {
  font-size: 10.5px;
  border: 1px solid var(--line);
  border-radius: 3px;
  padding: 2px 5px;
}

.cap.cdp {
  color: var(--green);
  border-color: color-mix(in srgb, var(--green) 36%, var(--line));
}

.cap.external {
  color: var(--accent-text);
  border-color: color-mix(in srgb, var(--accent) 32%, var(--line));
}

.cap.blocked {
  color: var(--faint);
}

.e-actions {
  display: flex;
  justify-content: flex-end;
}

.link {
  color: var(--faint);
  font-size: 11px;
}

.link:hover {
  color: var(--red);
}

.engine-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 9px;
  padding: 26px 16px;
  color: var(--muted);
  font-size: 11px;
  text-align: center;
}

.links {
  display: flex;
  gap: 10px;
}

.links a {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11.5px;
}
</style>
