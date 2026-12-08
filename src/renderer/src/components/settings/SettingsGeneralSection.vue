<script setup lang="ts">
import type { LocaleSetting } from "@shared/locale";
import { useWorkspaceStore } from "../../stores/workspace";
import SelectField from "../SelectField.vue";
import SettingGroup from "../ui/SettingGroup.vue";
import SettingRow from "../ui/SettingRow.vue";
import TextField from "../ui/TextField.vue";
import SettingsNetworkGroup from "./SettingsNetworkGroup.vue";

const emit = defineEmits<{
  theme: [theme: "dark" | "light" | "system"];
  locale: [locale: LocaleSetting];
}>();

const store = useWorkspaceStore();
</script>

<template>
  <SettingGroup :title="$t('app.appearanceTitle')">
    <SettingRow :label="$t('app.theme')">
      <div class="segmented">
        <button
          type="button"
          class="seg"
          :class="{ on: store.settings.theme === 'dark' }"
          @click="emit('theme', 'dark')"
        >
          {{ $t("app.themeDark") }}
        </button>
        <button
          type="button"
          class="seg"
          :class="{ on: store.settings.theme === 'light' }"
          @click="emit('theme', 'light')"
        >
          {{ $t("app.themeLight") }}
        </button>
        <button
          type="button"
          class="seg"
          :class="{ on: store.settings.theme === 'system' }"
          @click="emit('theme', 'system')"
        >
          {{ $t("app.themeSystem") }}
        </button>
      </div>
    </SettingRow>
    <SettingRow :label="$t('app.language')">
      <div class="segmented">
        <button
          type="button"
          class="seg"
          :class="{ on: store.settings.locale === 'system' }"
          :title="$t('app.languageSystemHint')"
          @click="emit('locale', 'system')"
        >
          {{ $t("app.languageSystem") }}
        </button>
        <button
          type="button"
          class="seg"
          :class="{ on: store.settings.locale === 'zh' }"
          @click="emit('locale', 'zh')"
        >
          {{ $t("app.languageZh") }}
        </button>
        <button
          type="button"
          class="seg"
          :class="{ on: store.settings.locale === 'en' }"
          @click="emit('locale', 'en')"
        >
          English
        </button>
      </div>
    </SettingRow>
  </SettingGroup>

  <SettingGroup :title="$t('app.browsingTitle')">
    <SettingRow :label="$t('app.browserZoomSetting')" :hint="$t('app.browserZoomNote')">
      <div class="interval">
        <TextField
          class="interval-input"
          mono
          type="number"
          min="50"
          max="200"
          step="5"
          :model-value="store.settings.browserZoom"
          @change="
            store.saveSettings({
              browserZoom: Math.min(
                200,
                Math.max(
                  50,
                  Math.round(Number(($event.target as HTMLInputElement).value)) || 100,
                ),
              ),
            })
          "
        />
        <span class="unit mono">%</span>
      </div>
    </SettingRow>
    <SettingRow :label="$t('app.searchEngineSetting')" :hint="$t('app.searchEngineNote')">
      <div class="select-slot">
        <SelectField
          :model-value="store.settings.searchEngineId"
          :options="
            store.searchEngines.map((engine) => ({ value: engine.id, label: engine.name }))
          "
          @update:model-value="
            store.saveSettings({
              searchEngineId: $event ?? store.settings.searchEngineId,
            })
          "
        />
      </div>
    </SettingRow>
    <SettingRow :label="$t('app.bookmarkShowTitle')">
      <div class="segmented">
        <button
          type="button"
          class="seg"
          :class="{ on: store.settings.newTabBookmarks }"
          @click="store.saveSettings({ newTabBookmarks: true })"
        >
          {{ $t("app.on") }}
        </button>
        <button
          type="button"
          class="seg"
          :class="{ on: !store.settings.newTabBookmarks }"
          @click="store.saveSettings({ newTabBookmarks: false })"
        >
          {{ $t("app.off") }}
        </button>
      </div>
    </SettingRow>
  </SettingGroup>

  <SettingGroup :title="$t('app.launchTitle')">
    <SettingRow :label="$t('app.launchInterval')" :hint="$t('app.launchIntervalNote')">
      <div class="interval">
        <TextField
          class="interval-input"
          mono
          type="number"
          min="0"
          max="5000"
          step="50"
          :model-value="store.settings.launchIntervalMs"
          @change="
            store.saveSettings({
              launchIntervalMs: Math.min(
                5000,
                Math.max(0, Number(($event.target as HTMLInputElement).value) || 0),
              ),
            })
          "
        />
        <span class="unit mono">ms</span>
      </div>
    </SettingRow>
    <SettingRow :label="$t('app.autoFillLaunch')" :hint="$t('app.autoFillLaunchNote')">
      <div class="segmented">
        <button
          type="button"
          class="seg"
          :class="{ on: store.settings.autoFillOnLaunch }"
          @click="store.saveSettings({ autoFillOnLaunch: true })"
        >
          {{ $t("app.on") }}
        </button>
        <button
          type="button"
          class="seg"
          :class="{ on: !store.settings.autoFillOnLaunch }"
          @click="store.saveSettings({ autoFillOnLaunch: false })"
        >
          {{ $t("app.off") }}
        </button>
      </div>
    </SettingRow>
    <!--
      Auto-submit is its own switch, next to autofill but not part of it:
      "type my password in" and "press the button for me" are two decisions,
      and someone may want the first without the second (a site with a
      captcha, or one that locks the account after a couple of tries). A site
      can override this in its own dialog; that override is the exception, so
      the normal answer belongs here.
    -->
    <SettingRow :label="$t('app.autoSubmitLabel')" :hint="$t('app.autoSubmitNote')">
      <div class="segmented">
        <button
          type="button"
          class="seg"
          :class="{ on: store.settings.autoSubmitLogin }"
          @click="store.saveSettings({ autoSubmitLogin: true })"
        >
          {{ $t("app.on") }}
        </button>
        <button
          type="button"
          class="seg"
          :class="{ on: !store.settings.autoSubmitLogin }"
          @click="store.saveSettings({ autoSubmitLogin: false })"
        >
          {{ $t("app.off") }}
        </button>
      </div>
    </SettingRow>
    <!--
      A flow's raw CDP step starts at the tier that only acts on the
      current page. Widening it to network observation and device
      emulation is a deliberate act, so it is a switch rather than the
      default. Cross-partition domains stay forbidden either way.
    -->
    <SettingRow :label="$t('app.flowCdpSetting')" :hint="$t('app.flowCdpNote')">
      <div class="segmented">
        <button
          type="button"
          class="seg"
          :class="{ on: store.settings.flowCdpExtended }"
          @click="store.saveSettings({ flowCdpExtended: true })"
        >
          {{ $t("app.on") }}
        </button>
        <button
          type="button"
          class="seg"
          :class="{ on: !store.settings.flowCdpExtended }"
          @click="store.saveSettings({ flowCdpExtended: false })"
        >
          {{ $t("app.off") }}
        </button>
      </div>
    </SettingRow>
    <SettingRow :label="$t('app.restoreView')" :hint="$t('app.restoreViewNote')">
      <div class="segmented">
        <button
          type="button"
          class="seg"
          :class="{ on: store.settings.restoreLastView }"
          @click="store.saveSettings({ restoreLastView: true })"
        >
          {{ $t("app.on") }}
        </button>
        <button
          type="button"
          class="seg"
          :class="{ on: !store.settings.restoreLastView }"
          @click="store.saveSettings({ restoreLastView: false })"
        >
          {{ $t("app.off") }}
        </button>
      </div>
    </SettingRow>
    <SettingRow :label="$t('app.autoUpdateSetting')" :hint="$t('app.autoUpdateNote')">
      <div class="segmented">
        <button
          type="button"
          class="seg"
          :class="{ on: store.settings.autoCheckUpdates }"
          @click="store.saveSettings({ autoCheckUpdates: true })"
        >
          {{ $t("app.on") }}
        </button>
        <button
          type="button"
          class="seg"
          :class="{ on: !store.settings.autoCheckUpdates }"
          @click="store.saveSettings({ autoCheckUpdates: false })"
        >
          {{ $t("app.off") }}
        </button>
      </div>
    </SettingRow>
  </SettingGroup>

  <SettingsNetworkGroup />

  <SettingGroup :title="$t('app.windowTitle')">
    <SettingRow :label="$t('app.overlaySetting')" :hint="$t('app.overlaySettingNote')">
      <div class="segmented">
        <button
          type="button"
          class="seg"
          :class="{ on: store.settings.overlayEnabled }"
          @click="store.saveSettings({ overlayEnabled: true })"
        >
          {{ $t("app.on") }}
        </button>
        <button
          type="button"
          class="seg"
          :class="{ on: !store.settings.overlayEnabled }"
          @click="store.saveSettings({ overlayEnabled: false })"
        >
          {{ $t("app.off") }}
        </button>
      </div>
    </SettingRow>
    <SettingRow :label="$t('app.focusLabelSetting')" :hint="$t('app.focusLabelSettingNote')">
      <div class="segmented">
        <button
          type="button"
          class="seg"
          :class="{ on: store.settings.focusLabelEnabled }"
          @click="store.saveSettings({ focusLabelEnabled: true })"
        >
          {{ $t("app.on") }}
        </button>
        <button
          type="button"
          class="seg"
          :class="{ on: !store.settings.focusLabelEnabled }"
          @click="store.saveSettings({ focusLabelEnabled: false })"
        >
          {{ $t("app.off") }}
        </button>
      </div>
    </SettingRow>
  </SettingGroup>

  <SettingGroup :title="$t('app.detectionTitle')">
    <SettingRow :label="$t('app.headlessUaSetting')" :hint="$t('app.headlessUaNote')">
      <div class="segmented">
        <button
          type="button"
          class="seg"
          :class="{ on: store.settings.headlessCheckUa === 'desktop' }"
          @click="store.saveSettings({ headlessCheckUa: 'desktop' })"
        >
          {{ $t("app.headlessUaDesktop") }}
        </button>
        <button
          type="button"
          class="seg"
          :class="{ on: store.settings.headlessCheckUa === 'headless' }"
          @click="store.saveSettings({ headlessCheckUa: 'headless' })"
        >
          {{ $t("app.headlessUaHeadless") }}
        </button>
      </div>
    </SettingRow>
  </SettingGroup>
</template>

<style scoped>
.select-slot {
  width: 170px;
}

.interval {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.interval-input {
  width: 90px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  color: var(--text-secondary);
  font-size: 11px;
  padding: 6px 8px;
  outline: 0;
}

.interval-input:focus {
  border-color: color-mix(in srgb, var(--line) 55%, var(--accent));
}

.unit {
  font-size: 10.5px;
  color: var(--faint);
}

/*
 * A recessed track with the chosen half standing back up.
 *
 * No shadow, no gradient: the shell is flat, and a cast shadow under a 20px chip
 * was the only place a control pretended to float. Flat does not mean "no
 * signal" — the chip is a step lighter than the track it sits in, and a hairline
 * keeps its edge. That difference in depth is what says "chosen"; it just does
 * not need baked lighting to do it.
 */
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
