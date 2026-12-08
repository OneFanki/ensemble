<script setup lang="ts">
import type { LocaleSetting } from "@shared/locale";
import type { LoginCaptureNotice } from "@shared/types";
import type { UpdateCheckResult } from "@shared/update";
import {
  ArrowLeft,
  Bookmark,
  Bot,
  Database,
  Inbox,
  Info,
  ListChecks,
  Monitor,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-vue-next";
import type { Component } from "vue";
import { computed, ref, watch } from "vue";
import { useWorkspaceStore } from "../stores/workspace";
import BookmarksPage from "./BookmarksPage.vue";
import FlowsPage from "./FlowsPage.vue";
import MessagesPage from "./MessagesPage.vue";
import SettingsAboutSection from "./settings/SettingsAboutSection.vue";
import SettingsDataSection from "./settings/SettingsDataSection.vue";
import SettingsEnginesSection from "./settings/SettingsEnginesSection.vue";
import SettingsGeneralSection from "./settings/SettingsGeneralSection.vue";
import SettingsMcpSection from "./settings/SettingsMcpSection.vue";
import SettingsVaultSection from "./settings/SettingsVaultSection.vue";
import PageHeader from "./ui/PageHeader.vue";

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
const contentSection = computed(() => contentTabs.some((tab) => tab.id === activeTab.value));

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
      <nav
        class="settings-nav"
        role="tablist"
        :aria-label="$t('app.settings')"
        aria-orientation="vertical"
      >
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
            <MessagesPage
              v-else-if="activeTab === 'messages'"
              @save-capture="emit('saveCapture', $event)"
            />
            <FlowsPage v-else-if="activeTab === 'flows'" />
          </template>
          <template v-else>
            <SettingsEnginesSection v-if="activeTab === 'engines'" />
            <SettingsGeneralSection
              v-else-if="activeTab === 'general'"
              @theme="emit('theme', $event)"
              @locale="emit('locale', $event)"
            />
            <SettingsVaultSection v-else-if="activeTab === 'vault'" />
            <SettingsDataSection v-else-if="activeTab === 'data'" />
            <SettingsMcpSection v-else-if="activeTab === 'mcp'" />
            <SettingsAboutSection
              v-else-if="activeTab === 'about'"
              @update-found="emit('updateFound', $event)"
            />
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
   occupies — running edge to edge and flush with the title bar above it. */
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

.tab.active {
  background: var(--selected-on-frame);
  color: var(--text);
}

.tab.active svg {
  color: inherit;
}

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

.scroll {
  padding: var(--space-2) var(--space-8) var(--space-6) 0;
  overflow-y: auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
</style>
