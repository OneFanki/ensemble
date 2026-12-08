<script setup lang="ts">
import type { BundleImportResult, BundlePreview } from "@shared/accounts-transfer";
import type { LocaleSetting } from "@shared/locale";
import type { ConnectivityProbeResult } from "@shared/proxy";
import type { ImportPreview, ImportResult } from "@shared/transfer";
import type { LoginCaptureNotice } from "@shared/types";
import { RELEASES_PAGE_URL, REPOSITORY_URL, type UpdateCheckResult } from "@shared/update";
import {
  ArrowLeft,
  Bookmark,
  Bot,
  Copy,
  Database,
  Download,
  ExternalLink,
  Github,
  Inbox,
  Info,
  ListChecks,
  Monitor,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Upload,
} from "lucide-vue-next";
import { storeToRefs } from "pinia";
import type { Component } from "vue";
import { computed, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useConfirmStore } from "../stores/confirm";
import { useWorkspaceStore } from "../stores/workspace";
import SelectField from "./SelectField.vue";
import AiPolicyEditor from "./AiPolicyEditor.vue";
import BookmarksPage from "./BookmarksPage.vue";
import FlowsPage from "./FlowsPage.vue";
import MessagesPage from "./MessagesPage.vue";
import AppButton from "./ui/AppButton.vue";
import Checkbox from "./ui/Checkbox.vue";
import HintIcon from "./ui/HintIcon.vue";
import PageHeader from "./ui/PageHeader.vue";
import SettingGroup from "./ui/SettingGroup.vue";
import SettingRow from "./ui/SettingRow.vue";
import TextField from "./ui/TextField.vue";

/**
 * The settings section on screen.
 *
 * Settings is a page of its own rather than a pane beside the navigation column:
 * it covers the whole window, the sidebar included, and carries its own tab bar
 * and its own way back. Every other management page is somewhere you go while
 * staying oriented in the workspace; settings is where you change the workspace
 * itself, and leaving a column of destinations on screen next to it would keep
 * offering trips away from the thing being changed.
 *
 * Two groups, one rule between them: **偏好** is how the app behaves, **内容** is
 * the workspace's own lists (bookmarks, messages, flows). They were
 * one flat column, and a list that mixes "dark theme" with "bookmarks" has no
 * order to read — the split is the answer to "where would I look for this".
 */
export type SettingsSection =
  | "general"
  | "engines"
  | "vault"
  | "data"
  | "mcp"
  | "about"
  | "bookmarks"
  | "messages"
  | "flows";

const preferenceTabs: Array<{ id: SettingsSection; labelKey: string; icon: Component }> = [
  { id: "general", labelKey: "app.settingsTabGeneral", icon: SlidersHorizontal },
  { id: "engines", labelKey: "app.settingsTabEngines", icon: Monitor },
  { id: "vault", labelKey: "app.settingsTabVault", icon: ShieldCheck },
  { id: "data", labelKey: "app.settingsTabData", icon: Database },
  { id: "mcp", labelKey: "app.settingsTabMcp", icon: Bot },
  { id: "about", labelKey: "app.settingsTabAbout", icon: Info },
];

/**
 * The workspace's own lists.
 *
 * These used to be a 「更多」 layer over the browser, reachable only from a second
 * entry at the foot of the account column. They are content, not a place you work
 * in: a bookmark list, a message history, a set of flows and a set of groupings
 * are things you open to change and then leave.
 *
 * AI activity is deliberately absent: it has an entry in the address bar's AI
 * panel, which is where "what is it doing" is asked, and a second home for the
 * same log would be one more place to check.
 */
const contentTabs: Array<{ id: SettingsSection; labelKey: string; icon: Component }> = [
  { id: "bookmarks", labelKey: "app.bookmarks", icon: Bookmark },
  { id: "messages", labelKey: "app.messages", icon: Inbox },
  { id: "flows", labelKey: "app.flows", icon: ListChecks },
];

const activeTab = ref<SettingsSection>("general");

/** Whether the current section is one of the workspace's own lists. */
const contentSection = computed(
  () => contentTabs.some((tab) => tab.id === activeTab.value),
);

/**
 * A section requested from outside (the toolbar's AI entry, the update prompt).
 *
 * Keyed on the request counter, not the section id: the page stays mounted while
 * the view is settings, so returning to the requested section after a manual
 * change has to be a new request even though the prop still names the same one.
 */
const props = defineProps<{
  section?: SettingsSection;
  sectionSeq?: number;
  /**
   * Rendered inside the management pane rather than as its own full window.
   *
   * The pane's band already carries the caption reservation and the way back,
   * so the page's own title bar would duplicate both; embedded hides it and
   * the page goes straight to its navigation column.
   */
  embedded?: boolean;
}>();
watch(
  () => props.sectionSeq,
  () => {
    if (props.section) activeTab.value = props.section;
  },
  { immediate: true },
);

const emit = defineEmits<{
  back: [];
  theme: [theme: "dark" | "light" | "system"];
  locale: [locale: LocaleSetting];
  updateFound: [result: UpdateCheckResult];
  /** A message row's "save account": the shell owns the account dialog. */
  saveCapture: [notice: LoginCaptureNotice];
}>();

const store = useWorkspaceStore();
const confirm = useConfirmStore();
const { t } = useI18n();

const scanning = computed(() => store.busy === "scan");
const engines = computed(() => store.engines);

const unlockPassword = ref("");
const masterForm = ref<"set" | "change" | null>(null);
const currentPassword = ref("");
const nextPassword = ref("");
const confirmPassword = ref("");
const masterError = ref<string | null>(null);

// ---- data transfer ----
const includeSecrets = ref(false);
const exportPassphrase = ref("");
const importPreview = ref<{ path: string; preview: ImportPreview } | null>(null);
const importPassphrase = ref("");
const importResult = ref<ImportResult | null>(null);
const transferError = ref<string | null>(null);

// ---- profile merge invitation ----
// Read once when the page mounts; the actions re-read it, because both answers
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

// ---- MCP ----
// `storeToRefs`, not destructuring: a plain `const { mcp } = store` snapshots the
// value, so toggling the endpoint updated the main process while the segmented
// control kept rendering the old state.
const { mcp } = storeToRefs(store);
const portDraft = ref("");

// ---- update check ----
const update = ref<UpdateCheckResult | null>(null);
const checkingUpdate = ref(false);

// ---- network proxy ----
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

const mcpSnippet = computed(() => {
  if (!mcp.value) return "";
  return JSON.stringify(
    {
      mcpServers: {
        ensemble: {
          type: "http",
          url: mcp.value.url,
          headers: { Authorization: `Bearer ${mcp.value.token}` },
        },
      },
    },
    null,
    2,
  );
});

onMounted(async () => {
  await store.mcpStatus();
  portDraft.value = String(mcp.value?.port ?? "");
  await loadMergeStatus();
});

async function refreshMcp(patch: Parameters<typeof store.updateMcp>[0]) {
  await store.updateMcp(patch);
}

async function updatePort() {
  const port = Number.parseInt(portDraft.value, 10);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    store.notify(t("app.mcpBadPort"), "error");
    return;
  }
  await refreshMcp({ port });
}

async function copyText(text: string, successKey = "app.toastCopied") {
  await navigator.clipboard.writeText(text);
  store.notify(t(successKey), "success");
}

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

const canSubmitMaster = computed(
  () =>
    nextPassword.value.length >= 8 &&
    nextPassword.value === confirmPassword.value &&
    (masterForm.value === "set" || currentPassword.value.length > 0),
);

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
  <section class="page settings">
    <!--
      Its own title bar and its own way back: settings covers the window. The
      band is the drag region, and it reserves the caption buttons on the right
      exactly like the browser's tab strip, so switching into settings does not
      move the window controls.
    -->
    <header
      v-if="!props.embedded"
      class="settings-head drag-region"
      :data-platform="store.snapshot?.platform ?? 'win32'"
    >
      <button
        type="button"
        class="back no-drag"
        :aria-label="$t('app.consoleBack')"
        v-tooltip="$t('app.consoleBack')"
        @click="emit('back')"
      >
        <ArrowLeft :size="14" />
        <span class="back-label">{{ $t("app.consoleBack") }}</span>
      </button>
    </header>

    <div class="settings-body">
      <!--
        Settings' own navigation column.

        Not the app's sidebar: this one belongs to the page and dies with it. A
        row of tabs across the top grew sideways with every section added, and
        the horizontal rule it drew competed with the page's own title; a column
        reads like a table of contents and has room for the sections still to
        come.
      -->
      <nav class="settings-nav" role="tablist" :aria-label="$t('app.settings')" aria-orientation="vertical">
        <span class="nav-group-label">{{ $t("app.settingsGroupPreferences") }}</span>
        <button
          v-for="tab in preferenceTabs"
          :key="tab.id"
          type="button"
          role="tab"
          class="tab"
          :class="{ active: activeTab === tab.id }"
          :aria-selected="activeTab === tab.id"
          :data-section="tab.id"
          @click="activeTab = tab.id"
        >
          <component :is="tab.icon" :size="13" />
          <span>{{ $t(tab.labelKey) }}</span>
        </button>

        <!-- The rule is the whole grouping: above it is how the app behaves,
             below it is what the workspace holds. -->
        <div class="nav-group-rule" role="separator"></div>
        <span class="nav-group-label">{{ $t("app.settingsGroupContent") }}</span>
        <button
          v-for="tab in contentTabs"
          :key="tab.id"
          type="button"
          role="tab"
          class="tab"
          :class="{ active: activeTab === tab.id }"
          :aria-selected="activeTab === tab.id"
          :data-section="tab.id"
          @click="activeTab = tab.id"
        >
          <component :is="tab.icon" :size="13" />
          <span>{{ $t(tab.labelKey) }}</span>
        </button>
      </nav>

      <div class="settings-main">
        <PageHeader :title="$t('app.settings')" />
        <div class="scroll">
          <!-- Content sections carry their own page and are mounted instead of
               the settings cards. They keep their own headers, which is what
               makes them the same lists as before with a different frame. -->
          <template v-if="contentSection">
            <BookmarksPage v-if="activeTab === 'bookmarks'" />
            <MessagesPage v-else-if="activeTab === 'messages'" @save-capture="emit('saveCapture', $event)" />
            <FlowsPage v-else-if="activeTab === 'flows'" />
          </template>
          <template v-else>
          <SettingGroup v-if="activeTab === 'engines'" :title="$t('app.engineList')">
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

          <template v-if="activeTab === 'general'">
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

          <SettingGroup v-if="activeTab === 'vault'" :title="$t('app.vaultTitle')">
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
              <AppButton v-if="store.credentials.canManageMaster"
                @click="store.removeMasterPassword()">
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

          <!--
            The one-time profile merge invitation. It exists only for a workspace
            that was built when named profiles were a thing the user managed — a
            workspace with just the built-in default never sees it, and once it
            has been answered (either way) it never comes back.
          -->
          <SettingGroup
            v-if="activeTab === 'data' && mergeStatus?.pending"
            :title="$t('app.mergeProfilesTitle')"
          >
            <SettingRow :label="$t('app.mergeProfilesCount', { count: mergeStatus.profiles.length })">
              <span class="mono merge-names">{{ mergeStatus.profiles.map((profile) => profile.name).join("、") }}</span>
            </SettingRow>
            <p class="fineprint" data-merge-note>{{ $t("app.mergeProfilesExplain") }}</p>
            <p class="fineprint">{{ $t("app.mergeProfilesKeepNote", { dir: (store.snapshot?.userDataDir ?? "") + "\\profiles" }) }}</p>
            <div class="vault-actions">
              <AppButton variant="primary" data-merge-apply @click="mergeProfilesNow">
                {{ $t("app.mergeProfilesConfirm") }}
              </AppButton>
              <AppButton data-merge-keep @click="keepProfilesAsIs">
                {{ $t("app.mergeProfilesKeep") }}
              </AppButton>
            </div>
          </SettingGroup>

          <SettingGroup v-if="activeTab === 'data'" :title="$t('app.dataTitle')">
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
                    <div><dt>{{ $t("app.sites") }}</dt><dd class="mono">{{ importPreview.preview.sites }}</dd></div>
                    <div><dt>{{ $t("app.identities") }}</dt><dd class="mono">{{ importPreview.preview.identities }}</dd></div>
                    <div><dt>{{ $t("app.views") }}</dt><dd class="mono">{{ importPreview.preview.views }}</dd></div>
                    <div><dt>{{ $t("app.layoutPresets") }}</dt><dd class="mono">{{ importPreview.preview.layoutPresets }}</dd></div>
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
                    <AppButton variant="primary" :disabled="store.busy === 'transfer'"
                      @click="doApplyImport">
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
                    <div><dt>{{ $t("app.sites") }}</dt><dd class="mono">{{ accountsPreview.preview.sites }}</dd></div>
                    <div><dt>{{ $t("app.identities") }}</dt><dd class="mono">{{ accountsPreview.preview.accounts }}</dd></div>
                    <div>
                      <dt>{{ $t("app.accountsImportWithPasswords") }}</dt>
                      <dd class="mono">{{ accountsPreview.preview.withPasswords }}</dd>
                    </div>
                  </dl>
                  <p v-if="accountsPreview.preview.matchingSites.length" class="fineprint">
                    {{ $t("app.accountsImportMatching", { names: accountsPreview.preview.matchingSites.join("、") }) }}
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

          <SettingGroup v-if="activeTab === 'mcp'" :title="$t('app.mcpTitle')">
            <template #actions>
              <span class="status-chip" :class="{ on: mcp?.running }">
                {{
                  mcp?.running
                    ? $t("app.mcpRunning")
                    : mcp?.starting
                      ? $t("app.mcpStarting")
                      : $t("app.mcpStopped")
                }}
              </span>
            </template>

            <SettingRow :label="$t('app.mcpEnable')">
              <div class="segmented">
                <button
                  type="button"
                  class="seg"
                  :class="{ on: mcp?.enabled }"
                  @click="refreshMcp({ enabled: true })"
                >
                  {{ $t("app.on") }}
                </button>
                <button
                  type="button"
                  class="seg"
                  :class="{ on: mcp ? !mcp.enabled : false }"
                  @click="refreshMcp({ enabled: false })"
                >
                  {{ $t("app.off") }}
                </button>
              </div>
            </SettingRow>

            <SettingRow :label="$t('app.mcpPort')">
              <TextField v-model="portDraft" class="port-input" mono inputmode="numeric" />
              <AppButton @click="updatePort">{{ $t("app.mcpApplyPort") }}</AppButton>
            </SettingRow>

            <SettingRow :label="$t('app.mcpToolDiscovery')">
              <div class="seg-group">
                <button
                  type="button"
                  class="seg"
                  :class="{ on: mcp?.toolDiscovery !== 'full' }"
                  @click="refreshMcp({ toolDiscovery: 'progressive' })"
                >
                  {{ $t("app.mcpDiscoveryProgressive") }}
                </button>
                <button
                  type="button"
                  class="seg"
                  :class="{ on: mcp?.toolDiscovery === 'full' }"
                  @click="refreshMcp({ toolDiscovery: 'full' })"
                >
                  {{ $t("app.mcpDiscoveryFull") }}
                </button>
              </div>
            </SettingRow>
            <p class="fineprint">{{ $t("app.mcpToolDiscoveryNote") }}</p>

            <SettingRow :label="$t('app.mcpPermissions')">
              <div class="perm-row">
                <Checkbox
                  :model-value="Boolean(mcp?.allowWrite)"
                  @update:model-value="refreshMcp({ allowWrite: $event })"
                >
                  {{ $t("app.mcpAllowWrite") }}
                </Checkbox>
                <Checkbox
                  :model-value="Boolean(mcp?.allowRun)"
                  @update:model-value="refreshMcp({ allowRun: $event })"
                >
                  {{ $t("app.mcpAllowRun") }}
                </Checkbox>
                <Checkbox
                  class="danger"
                  :model-value="Boolean(mcp?.allowDelete)"
                  @update:model-value="refreshMcp({ allowDelete: $event })"
                >
                  {{ $t("app.mcpAllowDelete") }}
                </Checkbox>
              </div>
            </SettingRow>
            <!-- The one hint on this page that stays on screen: it is the only
                 place that says what enabling delete permission actually grants. -->
            <p class="fineprint">{{ $t("app.mcpPermissionNote") }}</p>

            <!--
              The AI gate for profile pages. This is where the policy is thought
              about — all four modes and the whole address list; the toolbar's AI
              panel offers only the decision about the page in front.
            -->
            <div v-if="mcp" class="ai-policy-block">
              <div class="ai-policy-head">
                <span>{{ $t("app.mcpAiOrigins") }}</span>
                <HintIcon :text="$t('app.mcpAiOriginsNote')" />
              </div>
              <AiPolicyEditor :status="mcp" />
            </div>

            <div v-if="mcp" class="mcp-endpoint">
              <!-- The same subsection heading as the policy block above: both
                   divide the "AI 接入" card, so they speak the same way. This one
                   used to be a bare `<p class="conn-title">` with no rule of its
                   own anywhere in the file — it rendered at the browser's default
                   paragraph weight, which put a bold line between the shared
                   `.fineprint` note above it and the `.fineprint` note below. -->
              <div class="ai-policy-head">
                <span>{{ $t("app.mcpConnTitle") }}</span>
              </div>
              <dl class="conn">
                <div>
                  <dt>{{ $t("app.mcpFieldUrl") }}</dt>
                  <dd class="mono url-cell">{{ mcp.url }}</dd>
                </div>
                <div>
                  <dt>{{ $t("app.mcpFieldAuth") }}</dt>
                  <dd class="mono">{{ $t("app.mcpFieldAuthValue") }}</dd>
                </div>
                <div>
                  <dt>{{ $t("app.mcpFieldToken") }}</dt>
                  <dd class="mono token-hidden">{{ "•".repeat(24) }}</dd>
                </div>
              </dl>
              <p class="conn-note">{{ $t("app.mcpTokenHidden") }}</p>
              <div class="conn-actions">
                <AppButton variant="primary" data-copy-config @click="copyText(mcpSnippet, 'app.toastSnippetCopied')">
                  <Copy :size="11" />
                  {{ $t("app.mcpCopyConfig") }}
                </AppButton>
                <AppButton @click="copyText(mcp.url, 'app.toastUrlCopied')">
                  <Copy :size="11" />
                  {{ $t("app.copyUrl") }}
                </AppButton>
                <AppButton variant="danger" @click="refreshMcp({ rotateToken: true })">
                  {{ $t("app.mcpRotate") }}
                </AppButton>
              </div>
              <p class="fineprint">{{ $t("app.mcpTokenNote") }}</p>
            </div>
            <p v-if="mcp?.error" class="error" role="alert">{{ mcp.error }}</p>
          </SettingGroup>

          <SettingGroup v-if="activeTab === 'about'" :title="$t('app.about')">
            <template #actions>
              <AppButton variant="danger" @click="quitApp">{{ $t("app.quitApp") }}</AppButton>
            </template>
            <dl class="about">
              <div><dt>{{ $t("app.version") }}</dt><dd class="mono">{{ store.snapshot?.appVersion }}</dd></div>
              <div><dt>{{ $t("app.platform") }}</dt><dd class="mono">{{ store.snapshot?.platform }}</dd></div>
              <div><dt>{{ $t("app.dataDir") }}</dt><dd class="mono">{{ store.snapshot?.userDataDir }}</dd></div>
              <div><dt>{{ $t("app.profileRoot") }}</dt><dd class="mono">{{ store.snapshot?.userDataDir }}\profiles</dd></div>
            </dl>

            <div class="update-row">
              <div class="update-copy">
                <p class="update-state" :class="updateTone">
                  {{ updateText }}
                </p>
                <p v-if="update?.status === 'available'" class="update-hint">
                  {{ $t("app.updateManualHint") }}
                </p>          </div>
              <div class="update-actions">
                <AppButton :disabled="checkingUpdate"
                  @click="checkUpdate">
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
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
/*
 * Settings is a covering surface, not a pane beside the column.
 *
 * The pages underneath are `<webview>` guests at `z-index: 1` at the app root,
 * so this has to paint its own background on a positioned layer above them —
 * otherwise the browser page shows through the settings form.
 */
.page.settings {
  position: relative;
  z-index: 2;
  background: var(--content);
}

/*
 * The band that holds the way back and the drag region.
 *
 * Same height and same caption reserve as the browser's tab strip: the native
 * window buttons are painted over that corner by the main process, and they must
 * not move when the user switches between browsing and settings.
 */
.settings-head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  height: var(--titlebar-height);
  margin: -24px -28px 0;
  padding: 0 calc(var(--window-controls-width, 138px) + 8px) 0 14px;
  background: var(--frame);
}

.settings-head[data-platform="darwin"] {
  padding-left: 86px;
}

.back {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  padding: 0 9px 0 7px;
  border-radius: var(--radius);
  color: var(--muted);
  font-size: var(--fs-sm);
  flex: 0 0 auto;
}

.back:hover {
  background: var(--chrome);
  color: var(--text);
}

@media (max-width: 1000px) {
  .back-label {
    display: none;
  }
}

/*
 * The page is a two-column frame: settings' own directory on the left, the
 * section on the right.
 *
 * Replaces the header with a row of tabs. A horizontal row grows to the right
 * with every section and ends up as wide as the window; a column reads as a
 * table of contents, has room to grow, and keeps the section title as the only
 * heading on the screen.
 *
 * Cancels the shell page's right padding, the same way `.settings-head` cancels
 * its top one. Without this the scroller stopped 28px short of the window, so
 * the scrollbar was drawn with a strip of bare background beside it — the track
 * has to reach the edge. The section still stops where it always did: that gap
 * moved inward, onto `.scroll`'s own padding.
 */
.settings-body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  gap: var(--space-8);
  margin: 0 -28px 0 0;
  padding: var(--space-6) 0 0 0;
}

/* The column is the window's frame surface — the band the workbench sidebar
   occupies — running edge to edge and flush with the title bar above it.
 *
 * That surface is what the selected row lifts off. `.tab.active` is painted in
 * `--chrome`, one step lighter than the frame in both themes, and the row only
 * reads as raised while it sits on the frame. On `--content` it had nothing to
 * lift off, and on light the two are the same #ffffff, so the current section
 * was invisible.
 *
 * The page's insets are cancelled here and handed back as this column's own
 * padding: the band reaches the window edges (the same 24px/28px `.settings-head`
 * cancels at the top), the tab rows stay exactly where they were, and the frame
 * meets the header above and the window below with no strip of content colour
 * between them.
 *
 * The right padding is the row's other wall. The rows used to stop flush against
 * the band's edge — 28px of breathing room on the left, none on the right — so
 * the selected row ran straight into the content pane and had no right edge to
 * speak of; on light that edge is white against white. A band needs an inset on
 * both sides or it reads as part of what is beside it. */
.settings-nav {
  flex: 0 0 auto;
  width: calc(164px + 28px + 12px);
  margin: calc(-1 * var(--space-6)) 0 -24px -28px;
  padding: calc(var(--space-6) + var(--space-1)) 12px 24px 28px;
  display: flex;
  flex-direction: column;
  gap: 1px;
  background: var(--frame);
  overflow-y: auto;
  scrollbar-width: thin;
}

/* The scroller fills the column edge to edge: its padding is inside itself, so
   the track sits against the window edge while the cards stop short. The header
   above it is not inside the scroller, so it carries the same gap on its own —
   see `.settings-main > .page-head` below. */
.settings-main {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.settings-main > .page-head {
  padding-right: var(--space-8);
}

.tab {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 30px;
  padding: 0 9px;
  border-radius: var(--radius);
  color: var(--text-secondary);
  font-size: var(--fs-sm);
  text-align: left;
  white-space: nowrap;
}

.tab:hover {
  background: color-mix(in srgb, var(--text) 5%, transparent);
  color: var(--text);
}

/*
 * The selected row is a filled surface, the same relationship the app's own
 * navigation uses for its current item — settings is part of the same window
 * even while it covers it. It takes `--selected-on-frame` rather than
 * `--chrome`: both are "a step off the band", but the table of contents is a
 * narrower band with five unselected siblings in it, where the plain chrome step
 * (1.19:1 on dark) reads as slightly different grey rather than as the current
 * section. See the token's note.
 *
 * It only reads as a row while the band has an inset on *both* sides. The rows
 * used to stop flush against the band's edge — 28px of air on the left, none on
 * the right — so the fill ran straight into the content pane; on light, where
 * the fill and the pane are both white, the two joined into one white shape and
 * the current section looked like a notch cut into the pane. The band's right
 * padding is the other half of that fix.
 *
 * The icon takes the row's own text colour, not the accent. The sidebar's items
 * work the same way: a row that is on says so with its background, and tinting
 * its 14px glyph gold added a second, louder signal that the word beside it did
 * not share. Two cues for one state is what made the row look busy.
 */
.tab.active {
  background: var(--selected-on-frame);
  color: var(--text);
}

.tab.active svg {
  color: inherit;
}

/*
 * The two groups of the table of contents.
 *
 * A caption in the same faint weight as the page's column labels, and one rule
 * between the groups. The rule is the only thing needed to say "that was the
 * other kind of section": a second band or a boxed group would draw more than
 * the difference it describes.
 */
.nav-group-label {
  padding: 8px 9px 4px;
  font-size: 10px;
  letter-spacing: 0.06em;
  color: var(--faint);
}

.nav-group-label:first-child {
  padding-top: 0;
}

.nav-group-rule {
  height: 1px;
  margin: 9px 9px 3px;
  background: var(--line-soft);
}

/*
 * The scroller reaches the window edge; only its content is inset.
 *
 * The 26px gap used to sit on `.settings-body`, which is this element's parent —
 * so the scrollbar was painted *inside* that padding and the track ended 26px
 * short of the window, leaving a strip of bare background to its right. Moving
 * the inset to this element's own padding puts the track against the edge, where
 * a scrollbar belongs, and leaves the cards exactly where they were.
 *
 * The header is outside the scroller, so it takes the same gap on its own
 * (`.settings-main > .page-head`) rather than inheriting this padding.
 */
.scroll {
  padding: var(--space-2) var(--space-8) var(--space-6) 0;
  overflow-y: auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/*
 * Rows and cards come from `SettingGroup` / `SettingRow`; the only row styling
 * left here is what those components do not cover.
 */
.spin {
  animation: spin var(--motion-slow) linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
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

.fineprint {
  /*
   * A comment belongs to the row above it, so it sits closer to that row than to
   * what follows — which is why the bottom margin matters. It is the last thing
   * before the next row's `border-top`, and with no bottom margin that hairline
   * landed on the text's descenders: on a one-line comment it read as a
   * strikethrough, on two-line ones it cut through the second line.
   */
  margin: 10px 0 6px;
  font-size: 11px;
  line-height: 1.6;
  color: var(--faint);
  /* One measure for every explanatory line on this page. Unbounded, these ran
     the full width of a maximised window — 150 characters on one line, which is
     twice what reads comfortably and made the page look like an unformatted
     document next to the aligned rows above. */
  max-width: 620px;
}

/* A value that is accepted but cannot be used yet: warn without alarming. */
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

.option-label {
  font-size: 11px;
  color: var(--muted);
  /* Wide enough for the longest label ("Restore last view on start") so the
     switch column stays aligned instead of every row drifting. */
  flex: 0 0 132px;
}

.select-slot {
  width: 170px;
}

/* The engine list carries versions ("Microsoft Edge 155.0.4283.62"), which do
   not fit 170px and would truncate the part that tells two installs apart. */
.wide-select {
  width: 280px;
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
 *
 * This replaced two earlier attempts, and each failed for its own reason. Gold
 * fills said "chosen" clearly but a settings page holds a dozen of them, so the
 * accent stopped being an accent. A grey fill then replaced it — measured
 * against a field colour this control does not actually sit on, so the chosen
 * half came out darker than the track and read as a heavy slab.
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
.master-form :deep(.input),
.transfer-col :deep(.input) {
  background: var(--surface);
  padding: 6px 9px;
  font-size: 11px;
}

.error {
  margin: 0;
  font-size: 11px;
  color: var(--red);
}

/* ---- profile merge invitation ---- */

/* The profile names are data, not prose: the mono face says "these are the rows
   being talked about", and the wrap keeps a long list from pushing the row. */
.merge-names {
  font-size: 11px;
  color: var(--text-secondary);
  overflow-wrap: anywhere;
  text-align: right;
}

/* ---- data transfer ---- */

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

/* The delete permission is the one that can destroy data, so its wording is
   tinted — the box itself stays the shared control. */
.check.danger {
  color: color-mix(in srgb, var(--red) 80%, var(--text));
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

/* ---- MCP ---- */

.status-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 10.5px;
  color: var(--faint);
  border: 1px solid var(--line);
  border-radius: 999px;
  padding: 3px 9px;
}

.status-chip::before {
  content: "";
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--faint);
}

.status-chip.on {
  color: var(--green);
  border-color: color-mix(in srgb, var(--green) 40%, var(--line));
}

.status-chip.on::before {
  background: var(--green);
}

.port-input {
  width: 100px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  padding: 5px 8px;
  font-size: 11px;
  color: var(--text-secondary);
  outline: 0;
}

.perm-row {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
}

/* The AI policy is a block, not a row: four modes stacked and a list under them
   do not fit a label/control column, and squeezing them into one put the mode
   notes beside the radio instead of under their own names. */
.ai-policy-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--line-soft);
}

.ai-policy-head {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: var(--fs-sm);
  color: var(--text-secondary);
}

.mcp-endpoint {
  margin-top: 12px;
  border-top: 1px solid var(--line-soft);
  padding-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.conn {
  margin: 2px 0 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.conn > div {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.conn dt {
  flex: 0 0 62px;
  font-size: 10.5px;
  color: var(--faint);
}

.conn dd {
  margin: 0;
  font-size: 10.5px;
  color: var(--text-secondary);
  user-select: text;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* The token is never rendered in full; this only says "there is one". */
.conn dd.token-hidden {
  letter-spacing: 0.08em;
  color: var(--faint);
  user-select: none;
}

/* The URL is the one value worth reading character by character. */
.conn dd.url-cell {
  padding: 1px 6px;
  border: 1px solid var(--line-soft);
  border-radius: 4px;
  background: var(--bg-elevated);
}

.conn-note {
  margin: 0;
  font-size: 10px;
  color: var(--faint);
}

.conn-actions {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
  margin-top: 2px;
}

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
