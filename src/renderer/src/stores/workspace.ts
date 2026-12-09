import { DEFAULT_SETTINGS } from "@shared/defaults";
import type { Flow, FlowDraft } from "@shared/flows";
import type { EnsembleApi } from "@shared/ipc";
import { BUILTIN_LAYOUTS, FREE_LAYOUT_ID, findLayout, isFreeLayout } from "@shared/layouts";
import { DEFAULT_NEW_TAB_BACKDROP, newTabBackdrop } from "@shared/newtab";
import { DEFAULT_SEARCH_ENGINE_ID, SEARCH_ENGINES, type SearchEngine } from "@shared/search";
import type {
  AddMessageInput,
  AiActivityRecord,
  AppMessageView,
  AppSettings,
  Bookmark,
  BookmarkDraft,
  BookmarkFolder,
  BookmarkFolderDraft,
  BookmarkImportOutcome,
  BookmarkImportSourceInfo,
  Engine,
  Identity,
  IdentityDraft,
  LayoutId,
  LayoutPreset,
  LayoutPresetDraft,
  LoginCaptureNotice,
  McpStatus,
  Site,
  SiteDraft,
  View,
  ViewDraft,
  WorkspaceSnapshot,
} from "@shared/types";
import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { tr } from "../i18n";
import { useConfirmStore } from "./confirm";
import { createWorkspaceRuntimeActions } from "./workspaceRuntimeActions";
import { createWorkspaceSettingsActions } from "./workspaceSettingsActions";

declare global {
  interface Window {
    ensemble: EnsembleApi;
  }
}

export interface ToastMessage {
  id: number;
  text: string;
  tone: "info" | "error" | "success" | "warning";
}

export const useWorkspaceStore = defineStore("workspace", () => {
  const snapshot = ref<WorkspaceSnapshot | null>(null);
  const loading = ref(true);
  const busy = ref<string | null>(null);
  const toasts = ref<ToastMessage[]>([]);
  /**
   * Logins seen in embedded pages that have not been saved yet, newest first.
   *
   * A list, not a single notice. The prompt only ever shows the newest one — a
   * stack of bars over the page would be worse than useless while someone is
   * still working — but dropping the older ones lost the password: the only way
   * back was to sign out and in again, and the login the user wanted to keep was
   * often the one that scrolled away. The list is the record, and the bar's
   * header is simply its first entry.
   */
  const pendingLogins = ref<LoginCaptureNotice[]>([]);
  /**
   * The message centre's history, newest first.
   *
   * On disk rather than in memory: the point is coming back to something that
   * already scrolled past, including after a restart. `unreadMessages` feeds both
   * entry points' badges so neither has to count for itself.
   */
  const messages = ref<AppMessageView[]>([]);
  const unreadMessages = computed(() => messages.value.filter((item) => !item.read).length);
  /**
   * What AI clients did, newest first.
   *
   * A log rather than a second inbox: there is no unread count, and nothing here
   * feeds a badge. The toolbar panel and the console page read the same list.
   */
  const aiActivity = ref<AiActivityRecord[]>([]);
  /** Most recently used site; only a default for new drafts, not a global scope. */
  const recentSiteId = ref<string | null>(null);
  /**
   * The MCP endpoint as the main process reports it.
   *
   * Shared rather than owned by the settings page: the status bar shows the same
   * state on every screen, and a second copy would go stale the moment settings
   * changed the port or switched the endpoint off.
   */
  const mcp = ref<McpStatus | null>(null);
  /** AI page actions this session, keyed by tab id: a row is a tab. */
  const aiActions = ref<Record<string, number>>({});
  /** Tab of the most recent AI action, so the dock can pulse the right row. */
  const lastAiTabId = ref<string | null>(null);
  let toastSeq = 0;

  const api = computed(() => window.ensemble);
  const confirm = useConfirmStore();

  function apply(next: WorkspaceSnapshot) {
    snapshot.value = next;
    if (!recentSiteId.value || !next.sites.some((site) => site.id === recentSiteId.value)) {
      recentSiteId.value = next.settings.lastSiteId ?? next.sites[0]?.id ?? null;
    }
  }

  /**
   * Replaces the settings half of the snapshot from a settings reply.
   *
   * The profile actions answer with `AppSettings` rather than a whole workspace
   * snapshot, because a profile is a settings row and nothing else in the
   * workspace changed. Merging stops the reply from being applied twice: the
   * service also emits, so the broadcast lands with the same value a moment
   * later and this makes that second write a no-op rather than a rerender.
   */
  function applySettings(next: AppSettings) {
    if (!snapshot.value) return;
    snapshot.value = { ...snapshot.value, settings: next };
  }

  async function init() {
    loading.value = true;
    try {
      apply(await window.ensemble.getWorkspace());
      window.ensemble.onWorkspaceChanged((next) => apply(next));
      window.ensemble.onAutoFilled((report) => announceAutoFill(report));
      window.ensemble.onLoginCaptured((notice) => {
        // Both events fire for one capture: the list is authoritative, and the
        // single-notice event only exists so an older main process still works.
        if (!pendingLogins.value.some((item) => item.token === notice.token)) {
          pendingLogins.value = [notice, ...pendingLogins.value];
        }
      });
      window.ensemble.onPendingLoginsChanged((list) => {
        pendingLogins.value = list;
      });
      // Captures made before this window existed (a reload, a reopened window)
      // are still in main; the event only carries changes from here on.
      pendingLogins.value = await window.ensemble.pendingLogins();
      window.ensemble.onMessagesChanged((list) => {
        messages.value = list;
      });
      messages.value = await window.ensemble.listMessages();
      window.ensemble.onAiActivityChanged((list) => {
        aiActivity.value = list;
      });
      aiActivity.value = await window.ensemble.listAiActivity();
      window.ensemble.onMcpChanged((status) => {
        mcp.value = status;
      });
      window.ensemble.onAiPageAction((event) => {
        // Per-tab totals for this session; the dock shows them beside the
        // account, so "how much has the AI done to *this* page" is answerable at
        // a glance instead of by reading the audit log.
        aiActions.value = { ...aiActions.value, [event.tabId]: event.count };
        lastAiTabId.value = event.tabId;
      });
    } finally {
      loading.value = false;
    }
  }

  /**
   * Message mutations are round trips, not local edits.
   *
   * Main owns the staleness decision — a row whose target disappeared must come
   * back marked — so every call returns the list as it now stands. Editing
   * locally first would let the two disagree.
   */
  async function refreshMessages(): Promise<void> {
    messages.value = await window.ensemble.listMessages();
  }

  async function markMessageRead(id: string): Promise<void> {
    messages.value = await window.ensemble.markMessageRead(id);
  }

  async function markAllMessagesRead(): Promise<void> {
    messages.value = await window.ensemble.markAllMessagesRead();
  }

  async function removeMessage(id: string): Promise<void> {
    messages.value = await window.ensemble.removeMessage(id);
  }

  async function clearMessages(): Promise<void> {
    messages.value = await window.ensemble.clearMessages();
  }

  async function addMessage(input: AddMessageInput): Promise<void> {
    messages.value = await window.ensemble.addMessage(input);
  }

  async function refreshAiActivity(): Promise<void> {
    aiActivity.value = await window.ensemble.listAiActivity();
  }

  async function clearAiActivity(): Promise<void> {
    aiActivity.value = await window.ensemble.clearAiActivity();
  }

  /** Forgets a capture without saving it; the secret is dropped in the main process. */
  async function dismissLoginCapture(notice: LoginCaptureNotice): Promise<void> {
    pendingLogins.value = pendingLogins.value.filter((item) => item.token !== notice.token);
    await window.ensemble.dismissLoginCapture(notice.token);
  }

  /**
   * Drops a capture the user has just saved.
   *
   * The main process removes it from its own list and broadcasts, so this is
   * only the local half: waiting for the round trip would leave the bar offering
   * an account that already exists for a frame.
   */
  function clearLoginCapture(token?: string): void {
    pendingLogins.value = token ? pendingLogins.value.filter((item) => item.token !== token) : [];
  }

  function notify(text: string, tone: ToastMessage["tone"] = "info") {
    const id = ++toastSeq;
    toasts.value = [...toasts.value, { id, text, tone }];
    setTimeout(() => {
      toasts.value = toasts.value.filter((toast) => toast.id !== id);
    }, 4200);
  }

  async function run<T>(
    key: string,
    task: () => Promise<T>,
    success?: string,
  ): Promise<T | undefined> {
    busy.value = key;
    try {
      const result = await task();
      if (success) notify(success, "success");
      return result;
    } catch (error) {
      // Electron wraps IPC rejections as "Error invoking remote method 'x': Error: …";
      // the wrapper means nothing to the user, so show only the real message.
      notify(
        (error as Error).message.replace(
          /^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/,
          "",
        ),
        "error",
      );
      return undefined;
    } finally {
      busy.value = null;
    }
  }

  const sites = computed<Site[]>(() => snapshot.value?.sites ?? []);
  const identities = computed<Identity[]>(() => snapshot.value?.identities ?? []);
  const views = computed<View[]>(() => snapshot.value?.views ?? []);
  const flows = computed<Flow[]>(() => snapshot.value?.flows ?? []);
  /** Plain bookmarks in stored order; the main process already sorted them. */
  const bookmarks = computed<Bookmark[]>(() => snapshot.value?.bookmarks ?? []);
  /** Folders of the bookmark tree, in stored order. */
  const bookmarkFolders = computed<BookmarkFolder[]>(() => snapshot.value?.bookmarkFolders ?? []);
  const engines = computed<Engine[]>(() => snapshot.value?.engines ?? []);
  const enginesReady = computed(() => snapshot.value?.enginesReady ?? true);
  /**
   * The snapshot's settings, or the shared defaults before it arrives.
   *
   * The fallback is `DEFAULT_SETTINGS` rather than a literal copy: every new
   * setting would otherwise need to be added in two places, and the one that
   * gets forgotten is this one — which only shows up as a type error, or worse,
   * as a field that is `undefined` for the first paint.
   */
  const settings = computed<AppSettings>(() => snapshot.value?.settings ?? DEFAULT_SETTINGS);
  const instances = computed(() => snapshot.value?.instances ?? []);
  const credentials = computed(() => snapshot.value?.credentials);

  /** Built-in presets first, then whatever the user saved. */
  const layoutPresets = computed<LayoutPreset[]>(() => [
    ...BUILTIN_LAYOUTS,
    ...(snapshot.value?.layoutPresets ?? []),
  ]);

  /**
   * Engines a new tab can search with: the built-ins in code plus the user's.
   *
   * Built-ins live in code rather than in the store so an upgrade can fix a URL
   * without a migration, and so a fresh install has something to search with
   * before settings have ever been written.
   */
  const searchEngines = computed<SearchEngine[]>(() => [
    ...SEARCH_ENGINES,
    ...(settings.value.customSearchEngines ?? []),
  ]);

  /** The engine the new-tab box uses; falls back if the choice disappeared. */
  const searchEngine = computed<SearchEngine>(() => {
    const id = settings.value.searchEngineId || DEFAULT_SEARCH_ENGINE_ID;
    return (
      searchEngines.value.find((engine) => engine.id === id) ??
      searchEngines.value.find((engine) => engine.id === DEFAULT_SEARCH_ENGINE_ID) ??
      (SEARCH_ENGINES[0] as SearchEngine)
    );
  });

  /**
   * Backdrop of the new-tab surface; a stale id falls back, it never throws.
   *
   * The id only — the paint is the stylesheet's job. A preset has to look
   * different on light than on dark, and CSS is the only place that can answer
   * that without a stale read of `data-theme`.
   */
  const newTabBackdropId = computed(
    () => newTabBackdrop(settings.value.newTabBackground || DEFAULT_NEW_TAB_BACKDROP).id,
  );

  /**
   * The site a new draft defaults to.
   *
   * There is no global "current site": the embedded browser takes any address,
   * and a view spans sites. This is only the last site the user worked with, so
   * "new identity" can pre-select something sensible.
   */
  const defaultSite = computed<Site | undefined>(
    () => sites.value.find((site) => site.id === recentSiteId.value) ?? sites.value[0],
  );

  /**
   * The browser external launches use.
   *
   * One global setting, matching the title bar's single switch. It used to be
   * derived from whichever site was used last, so the browser name shown in the
   * switch changed when the user moved between sites — while accounts from
   * different sites were meant to launch into the same surface.
   */
  const defaultEngine = computed<Engine | undefined>(() => {
    const preferredId = settings.value.defaultEngineId;
    return (
      engines.value.find((engine) => engine.id === preferredId) ??
      engines.value.find((engine) => engine.cdp && engine.status === "ready") ??
      engines.value.find((engine) => engine.cdp) ??
      engines.value[0]
    );
  });

  function markSiteUsed(id: string) {
    recentSiteId.value = id;
    void window.ensemble.saveSettings({ lastSiteId: id });
  }

  /** Identities of a site, in stored order. */
  function identitiesOf(siteId: string): Identity[] {
    return identities.value.filter((identity) => identity.siteId === siteId);
  }

  /** Identity counts per site, for the account page's group headers. */
  const identityCountBySite = computed<Record<string, number>>(() => {
    const counts: Record<string, number> = {};
    for (const identity of identities.value) {
      // An account with no site has no group; the page counts those separately.
      if (!identity.siteId) continue;
      counts[identity.siteId] = (counts[identity.siteId] ?? 0) + 1;
    }
    return counts;
  });

  function identityPasswordSet(identity: Identity): boolean {
    if (identity.passwordMode === "reference") {
      // A reference never owns a credential: it resolves through its source,
      // which may itself fall back to the source site's default password.
      const source = identity.credentialFrom
        ? identities.value.find((item) => item.id === identity.credentialFrom)
        : undefined;
      return source ? identityPasswordSet(source) : false;
    }
    if (identity.passwordMode === "custom") {
      return Boolean(credentials.value?.identity[identity.id]);
    }
    // An account with no site has no site default to inherit.
    const siteId = identity.siteId;
    if (!siteId) return false;
    return Boolean(credentials.value?.site[siteId]);
  }

  function instanceFor(identityId: string) {
    return instances.value.find((instance) => instance.identityId === identityId);
  }

  function engineFor(identity: Identity): Engine | undefined {
    // An identity may override the global browser; otherwise the global default
    // decides, exactly like the main service does.
    const id = identity.engineId ?? settings.value.defaultEngineId;
    return engines.value.find((engine) => engine.id === id) ?? defaultEngine.value;
  }

  function presetById(id: LayoutId | undefined): LayoutPreset {
    // "1 × 1" and "no layout" are the same single full-stage cell once embedded
    // views exist, so legacy definitions that saved 1x1 read back as free.
    return findLayout(id === "1x1" ? FREE_LAYOUT_ID : id, snapshot.value?.layoutPresets ?? []);
  }

  /** Presets offered for a view: "1 × 1" is folded into "no layout". */
  const viewLayoutPresets = computed<LayoutPreset[]>(() =>
    layoutPresets.value.filter((preset) => preset.id !== "1x1"),
  );

  /** The no-layout preset is the only built-in whose name needs translating. */
  function presetName(preset: LayoutPreset): string {
    return preset.id === FREE_LAYOUT_ID ? tr("app.freeLayoutName") : preset.name;
  }

  function toPlain<T>(value: T): T {
    // Drafts originate from Vue reactive objects. Their nested arrays/records stay
    // Proxy-wrapped, and the IPC structured-clone algorithm rejects Proxies with
    // "An object could not be cloned". Drafts are JSON data, so a round trip is safe.
    return JSON.parse(JSON.stringify(value)) as T;
  }

  async function saveSite(draft: SiteDraft) {
    return run("site", () => window.ensemble.saveSite(toPlain(draft)), tr("app.toastSiteSaved"));
  }

  async function deleteSite(id: string) {
    return run("site", () => window.ensemble.deleteSite(id));
  }

  /**
   * Drag-to-reorder for the sites list.
   *
   * Applies the returned snapshot instead of waiting for the broadcast, for the
   * same reason `moveView` does: the dropped card must stay where it was put.
   */
  async function moveSite(id: string, toIndex: number) {
    return run("site", async () => {
      apply(await window.ensemble.moveSite(id, toIndex));
    });
  }

  async function saveIdentity(draft: IdentityDraft) {
    return run(
      "identity",
      () => window.ensemble.saveIdentity(toPlain(draft)),
      tr("app.toastIdentitySaved"),
    );
  }

  async function deleteIdentity(id: string) {
    return run("identity", () => window.ensemble.deleteIdentity(id));
  }

  /** Points a batch of accounts at one site; the message names the count. */
  async function linkIdentitiesToSite(identityIds: string[], siteId: string) {
    const site = sites.value.find((item) => item.id === siteId);
    const result = await run(
      "identity",
      () => window.ensemble.linkIdentitiesToSite(identityIds, siteId),
      tr("app.toastIdentitiesLinked", {
        count: identityIds.length,
        site: site?.name ?? "",
      }),
    );
    return result;
  }

  async function rebuildIdentityProfile(id: string) {
    return run(
      "identity",
      () => window.ensemble.rebuildIdentityProfile(id),
      tr("app.toastProfileCleared"),
    );
  }

  /** Turns a reference into a standalone copy; the resolved password is kept. */
  async function detachReference(id: string) {
    return run(
      "identity",
      () => window.ensemble.detachReference(id),
      tr("app.toastReferenceDetached"),
    );
  }

  /** Accepts a changed site address; the next fill is allowed again. */
  async function acceptSiteOrigin(siteId: string) {
    return run("site", () => window.ensemble.acceptSiteOrigin(siteId));
  }

  async function takeOriginNotice() {
    return window.ensemble.takeOriginNotice();
  }

  /** Copies a view onto another site, referencing accounts where needed. */
  async function copyViewToSite(viewId: string, targetSiteId: string) {
    return run("view", () => window.ensemble.copyViewToSite(viewId, targetSiteId));
  }

  async function saveView(draft: ViewDraft) {
    return run("view", () => window.ensemble.saveView(toPlain(draft)), tr("app.toastViewSaved"));
  }

  async function deleteView(id: string) {
    return run("view", () => window.ensemble.deleteView(id));
  }

  /**
   * Drag-to-reorder for the views list.
   *
   * Applies the returned snapshot instead of waiting for the broadcast: the row
   * the user just dropped has to stay where they put it, and a re-broadcast that
   * lands a frame later would let the list visibly snap back first.
   */
  async function moveView(id: string, toIndex: number) {
    return run("view", async () => {
      const next = await window.ensemble.moveView(id, toIndex);
      apply(next);
      return next;
    });
  }

  async function saveFlow(draft: FlowDraft) {
    return run("flow", () => window.ensemble.saveFlow(toPlain(draft)));
  }

  async function deleteFlow(id: string) {
    return run("flow", () => window.ensemble.deleteFlow(id));
  }

  /*
   * Bookmark mutations apply the returned snapshot instead of waiting for the
   * broadcast: the star reads `bookmarks` right after adding, and an event that
   * has not landed yet would make the follow-up icon write miss its target.
   *
   * Each returns `true` on success and `undefined` on failure — `run` swallows
   * the error into a toast, so the boolean is the only way a caller can avoid
   * celebrating a save that never landed.
   */
  async function saveBookmark(draft: BookmarkDraft) {
    return run("bookmark", async () => {
      const next = await window.ensemble.saveBookmark(toPlain(draft));
      apply(next);
      return next;
    });
  }

  async function setBookmarkFavicon(id: string, favicon?: string) {
    return run("bookmark", async () => {
      apply(await window.ensemble.setBookmarkFavicon(id, favicon));
      return true;
    });
  }

  async function deleteBookmark(id: string) {
    return run("bookmark", async () => {
      apply(await window.ensemble.deleteBookmark(id));
      return true;
    });
  }

  /**
   * Deletes a picked set in one pass; picked folders take their whole subtree.
   * The counts shown in the confirmation live where the selection is picked —
   * the renderer computes them from the tree it is already showing.
   */
  async function deleteBookmarksBulk(bookmarkIds: string[], folderIds: string[]) {
    return run("bookmark", async () => {
      apply(await window.ensemble.deleteBookmarksBulk(bookmarkIds, folderIds));
      return true;
    });
  }

  async function moveBookmark(id: string, toIndex: number) {
    return run("bookmark", async () => {
      apply(await window.ensemble.moveBookmark(id, toIndex));
    });
  }

  /** Adds a bookmark folder, or renames and moves an existing one. */
  async function saveBookmarkFolder(draft: BookmarkFolderDraft) {
    return run("bookmark", async () => {
      apply(await window.ensemble.saveBookmarkFolder(toPlain(draft)));
      return true;
    });
  }

  /** Deletes one folder; its contents re-parent one level up. */
  async function deleteBookmarkFolder(id: string) {
    return run("bookmark", async () => {
      apply(await window.ensemble.deleteBookmarkFolder(id));
      return true;
    });
  }

  /** Reorders a folder among its siblings; parents change through folder-save. */
  async function moveBookmarkFolder(id: string, toIndex: number) {
    return run("bookmark", async () => {
      apply(await window.ensemble.moveBookmarkFolder(id, toIndex));
    });
  }

  /** Detected browser profiles that can be imported, refreshed per dialog open. */
  const bookmarkImportSources = ref<BookmarkImportSourceInfo[]>([]);
  async function loadBookmarkImportSources() {
    return run("bookmark", async () => {
      bookmarkImportSources.value = await window.ensemble.bookmarkImportSources();
      return true;
    });
  }

  /** Imports one detected source by id; resolves undefined on failure. */
  async function importBookmarks(id: string): Promise<BookmarkImportOutcome | undefined> {
    return run("bookmark", async () => {
      const result = await window.ensemble.bookmarkImport(id);
      apply(result.snapshot);
      return result.imported;
    });
  }

  /**
   * Runs a flow and reports the outcome.
   *
   * A failed step is not an IPC error — the run completed and says where it
   * stopped — so this returns the result rather than letting `run` swallow it.
   */
  async function runFlow(input: {
    flowId: string;
    identityId?: string;
    params?: Record<string, string>;
    tabId?: string;
  }) {
    return run("flow", () => window.ensemble.runFlow(toPlain(input)));
  }

  async function exportFlowPlaywright(flowId: string) {
    return run("flow", () => window.ensemble.exportFlowPlaywright(flowId));
  }

  /** Changes the stored preset of one view without opening its dialog. */
  async function setViewLayout(viewId: string, layoutId: LayoutId) {
    return run("view", () => window.ensemble.setViewLayout(viewId, layoutId));
  }

  /** identityId -> slot index, written whenever a chip is dropped on a slot. */
  async function setViewSlots(viewId: string, assignments: Record<string, number>) {
    return run("view", async () => {
      const next = await window.ensemble.setViewSlotAssignments(viewId, toPlain(assignments));
      // Windows already open should move with the chips, not wait for a relaunch.
      if (
        next.instances.some(
          (instance) => instance.identityId && assignments[instance.identityId] !== undefined,
        )
      ) {
        await window.ensemble.retileView(viewId);
      }
      return next;
    });
  }

  async function saveLayoutPreset(draft: LayoutPresetDraft): Promise<LayoutPreset | undefined> {
    return run(
      "layout",
      () => window.ensemble.saveLayoutPreset(toPlain(draft)),
      tr("app.toastLayoutSaved"),
    );
  }

  async function deleteLayoutPreset(id: LayoutId) {
    return run(
      "layout",
      () => window.ensemble.deleteLayoutPreset(id),
      tr("app.toastLayoutDeleted"),
    );
  }

  const { announceAutoFill, ...runtimeActions } = createWorkspaceRuntimeActions({
    run,
    apply,
    notify,
    sites,
    acceptSiteOrigin,
    confirm,
  });

  const settingsActions = createWorkspaceSettingsActions({
    run,
    applySettings,
    notify,
    toPlain,
    mcp,
  });

  return {
    snapshot,
    loading,
    busy,
    toasts,
    pendingLogins,
    messages,
    unreadMessages,
    refreshMessages,
    markMessageRead,
    markAllMessagesRead,
    removeMessage,
    clearMessages,
    addMessage,
    aiActivity,
    refreshAiActivity,
    clearAiActivity,
    dismissLoginCapture,
    clearLoginCapture,
    mcp,
    aiActions,
    lastAiTabId,
    sites,
    identities,
    views,
    engines,
    enginesReady,
    settings,
    bookmarks,
    instances,
    credentials,
    defaultSite,
    recentSiteId,
    identitiesOf,
    identityCountBySite,
    markSiteUsed,
    defaultEngine,
    layoutPresets,
    searchEngines,
    searchEngine,
    newTabBackdropId,
    api,
    init,
    notify,
    identityPasswordSet,
    instanceFor,
    engineFor,
    presetById,
    presetName,
    viewLayoutPresets,
    isFreeLayout,
    flows,
    saveSite,
    deleteSite,
    moveSite,
    saveIdentity,
    deleteIdentity,
    linkIdentitiesToSite,
    rebuildIdentityProfile,
    detachReference,
    acceptSiteOrigin,
    takeOriginNotice,
    copyViewToSite,
    saveView,
    deleteView,
    moveView,
    saveFlow,
    deleteFlow,
    saveBookmark,
    setBookmarkFavicon,
    deleteBookmark,
    deleteBookmarksBulk,
    moveBookmark,
    saveBookmarkFolder,
    bookmarkFolders,
    bookmarkImportSources,
    loadBookmarkImportSources,
    importBookmarks,
    deleteBookmarkFolder,
    moveBookmarkFolder,
    runFlow,
    exportFlowPlaywright,
    setViewLayout,
    setViewSlots,
    saveLayoutPreset,
    deleteLayoutPreset,
    ...runtimeActions,
    ...settingsActions,
  };
});
