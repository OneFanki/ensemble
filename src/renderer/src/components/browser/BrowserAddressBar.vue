<script setup lang="ts">
import type { EmbeddedTab } from "@shared/embedded";
import { resolveBrowserInput } from "@shared/search";
import { CornerDownLeft } from "lucide-vue-next";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useFloatingLayer } from "../../composables/floatingLayer";
import { useEmbeddedStore } from "../../stores/embedded";
import { useWorkspaceStore } from "../../stores/workspace";
import InputShell from "../ui/InputShell.vue";

const props = defineProps<{
  activeTab: EmbeddedTab | undefined;
}>();

const emit = defineEmits<{
  suggestionsVisibleChange: [visible: boolean];
}>();

const store = useEmbeddedStore();
const workspace = useWorkspaceStore();
const { t } = useI18n();

const address = ref("");

watch(
  () => props.activeTab?.url,
  (url) => {
    // A fresh tab sits on about:blank; putting that in the address field makes
    // the user delete text before typing. An empty field is the honest state.
    const next = !url || url === "about:blank" ? "" : url;
    if (next !== address.value) address.value = next;
  },
  { immediate: true },
);

/**
 * Site suggestions in the address bar.
 *
 * Typing "后台" is how people look for a system they use daily; the embedded
 * browser can reach it by address, but only this app knows which address and
 * which login path. Matching is on the name and the host, and the suggestion
 * resolves to the full login URL.
 */
const siteSuggestions = computed(() => {
  const term = address.value.trim().toLowerCase();
  if (!term || /^https?:\/\//i.test(term)) return [];
  return workspace.sites
    .map((site) => {
      const host = (() => {
        try {
          return new URL(site.baseUrl).host.toLowerCase();
        } catch {
          return "";
        }
      })();
      const nameHit = site.name.toLowerCase().includes(term);
      const hostHit = host.includes(term);
      if (!nameHit && !hostHit) return undefined;
      let url: string | undefined;
      try {
        url = new URL(site.loginPath || "/", site.baseUrl).toString();
      } catch {
        url = undefined;
      }
      return url ? { site, url, nameHit } : undefined;
    })
    .filter(
      (item): item is { site: (typeof workspace.sites)[number]; url: string; nameHit: boolean } =>
        Boolean(item),
    )
    .sort((left, right) => Number(right.nameHit) - Number(left.nameHit))
    .slice(0, 6);
});

const suggestionsOpen = ref(false);
// The address box is not in a drag region, but the list it opens reaches the
// top of the window on a narrow layout; registering it keeps the rule uniform.
useFloatingLayer(suggestionsOpen);

const suggestionsVisible = computed(() => suggestionsOpen.value && siteSuggestions.value.length > 0);
watch(suggestionsVisible, (visible) => emit("suggestionsVisibleChange", visible));

function pickSuggestion(url: string): void {
  address.value = url;
  suggestionsOpen.value = false;
  void navigate();
}

/**
 * Navigates the active tab, or opens one when the surface is empty.
 *
 * Typing an address with nothing open is a complete instruction: it says "show
 * me this page". Requiring a separate "+" first would just be an extra click.
 *
 * The same field also takes words: anything that is not an address goes to the
 * selected search engine. Two inputs that look identical must not disagree
 * about what Enter does, so this shares `resolveBrowserInput` with the new-tab
 * surface.
 */
async function navigate(): Promise<void> {
  const target = resolveBrowserInput(address.value, workspace.searchEngine);
  if (!target) {
    if (address.value.trim()) workspace.notify(t("app.newTabBadInput"), "error");
    return;
  }
  const tab = props.activeTab;
  if (!tab) {
    await store.openTabWith(target);
    return;
  }
  address.value = target;
  await window.ensemble.navigateEmbeddedTab(tab.id, target);
}
</script>

<template>
  <!--
    The omnibox is an `InputShell`, the same control the new-tab page uses.
    The shell owns the border, the fill and the one-shot focus sweep; this
    input is only the text area inside it, which is what keeps the two search
    boxes from growing separate focus treatments — they had one, and the
    address bar's ended up a dirty olive line on the light theme.

    `.address` is a plain positioning box, not a form: the list of site
    suggestions hangs off it (absolute, full width of the field) and a form
    cannot wrap the shell without nesting two of them.
  -->
  <div class="address">
    <InputShell as="form" size="toolbar" class="address-shell" @submit.prevent="navigate">
      <input
        v-model="address"
        type="text"
        spellcheck="false"
        :placeholder="t('app.browserAddress')"
        @focus="suggestionsOpen = true"
        @input="suggestionsOpen = true"
        @blur="suggestionsOpen = false"
        @keydown.esc="suggestionsOpen = false"
      />
      <!-- An explicit go button: Enter is invisible to a mouse user. It only
           appears once there is something to go to, so the field is quiet at
           rest instead of carrying a permanently greyed-out arrow. -->
      <button
        v-if="address.trim()"
        type="submit"
        class="go"
        :aria-label="t('app.browserGo')"
        v-tooltip="t('app.browserGo')"
      >
        <CornerDownLeft :size="13" />
      </button>
    </InputShell>

    <!-- Sites are the bookmarks: typing a name resolves to its login URL. -->
    <Transition name="menu-pop">
      <div v-if="suggestionsVisible" class="site-suggestions">
        <button
          v-for="item in siteSuggestions"
          :key="item.site.id"
          type="button"
          class="suggestion"
          @mousedown.prevent="pickSuggestion(item.url)"
        >
          <span class="sugg-name">{{ item.site.name }}</span>
          <span class="sugg-url mono">{{ item.url }}</span>
        </button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.address {
  position: relative;
  flex: 1;
  min-width: 0;
  /* The shell fills the box so the suggestion list, which is positioned against
     this element, lines up with the drawn field rather than with the row. */
}

.address-shell {
  width: 100%;
}

/* Site suggestions hang under the field. They are plain HTML, so they paint
   above the native page only while the page is parked for an overlay. */
.site-suggestions {
  position: absolute;
  z-index: 71;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
  box-shadow: var(--shadow-menu);
  overflow: hidden;
  transform-origin: top center;
}

.suggestion {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 7px 9px;
  text-align: left;
  color: var(--muted);
}

.suggestion:hover,
.suggestion:focus-visible {
  background: var(--surface-2);
  color: var(--text);
}

.sugg-name {
  font-size: 11.5px;
  white-space: nowrap;
}

.sugg-url {
  margin-left: auto;
  font-size: 10px;
  color: var(--faint);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

/* The address input carries one thing the shared shell cannot know about: the
   go button sits over its trailing edge, so the text needs room not to run
   underneath it. */
.address input {
  padding-right: 26px;
}

/* The go affordance lives inside the field so the toolbar stays one row, and
   appears only once there is something to go to: a permanently disabled arrow
   at the field's edge is a control that never does anything, and Enter already
   submits. */
.go {
  position: absolute;
  right: 4px;
  top: 50%;
  transform: translateY(-50%);
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.go:hover {
  background: var(--surface-3);
  color: var(--text);
}

@keyframes app-menu-in {
  from {
    opacity: 0;
    transform: translateY(calc(-1 * var(--motion-shift))) scale(var(--motion-pop-scale));
  }
}

.menu-pop-enter-active {
  animation: app-menu-in var(--motion-base) var(--ease-out);
}

.menu-pop-leave-active {
  animation: app-menu-out var(--motion-fast) var(--ease-in) forwards;
  pointer-events: none;
}

@keyframes app-menu-out {
  to {
    opacity: 0;
    transform: translateY(calc(-1 * var(--motion-shift))) scale(var(--motion-pop-scale));
  }
}
</style>
