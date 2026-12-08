// 嵌入式浏览器的后台休眠冻结、唤醒追踪、静音与 AI 自动静音（从 browser.ts 抽离）。
import { type SleepCandidate, shouldSleepPage } from "@core/cdp/sleep";
import { type EmbeddedTab, isBlankTab, type TabSleepPolicy } from "@shared/embedded";
import type { BrowserStore, TabRecord } from "./browser-types";
import { hostVisibleImpl } from "./stage-layout";

export interface TabSleepMuteHost {
  readonly store: BrowserStore;
  findTab(tabId: string): TabRecord | undefined;
  requireTab(tabId: string): TabRecord;
  describe(tab: TabRecord): EmbeddedTab;
  devtoolsOpen(tab: TabRecord): boolean;
  isOnScreen(tab: TabRecord): boolean;
  sendState(): void;
}

/** Records CDP traffic and wakes the page if the sweep put it to sleep. */
export async function markCdpActivityImpl(host: TabSleepMuteHost, tabId: string): Promise<void> {
  const { store } = host;
  if (!store.options.aiIdleFreeze) return;
  store.aiActiveUntil.set(tabId, Date.now() + store.sleepGraceMs);
  host.sendState();
  await wakeTabImpl(host, tabId);
}

/** Wakes a sleeping page: AI traffic, re-staging, navigation, reload. */
export async function wakeTabImpl(host: TabSleepMuteHost, tabId: string): Promise<void> {
  const { store } = host;
  if (!store.options.aiIdleFreeze) return;
  const tab = host.findTab(tabId);
  if (!tab || !store.frozenTabs.delete(tab.id)) return;
  try {
    await tab.cdp.lifecycle("active");
  } catch {
    // Best-effort: a failed wake is retried by the next CDP command.
  } finally {
    host.sendState();
  }
}

/** Wakes every page the stage is holding: they are visible again. */
export function wakeStagedTabsImpl(host: TabSleepMuteHost): void {
  for (const id of host.store.stagedTabs) void wakeTabImpl(host, id);
}

/** Sets a page's background-sleep policy. */
export async function setSleepPolicyImpl(
  host: TabSleepMuteHost,
  tabId: string,
  policy: "auto" | TabSleepPolicy,
): Promise<EmbeddedTab> {
  const tab = host.requireTab(tabId);
  if (policy === "never") {
    tab.sleepPolicy = "never";
    await wakeTabImpl(host, tab.id);
  } else {
    delete tab.sleepPolicy;
  }
  host.sendState();
  return host.describe(tab);
}

/** Mutes or unmutes one page's output. */
export function setMutedImpl(
  host: TabSleepMuteHost,
  tabId: string,
  muted: boolean,
  options: { byUser?: boolean } = {},
): EmbeddedTab {
  const tab = host.requireTab(tabId);
  if (muted) tab.muted = true;
  else delete tab.muted;
  if (options.byUser) {
    if (muted) delete tab.userUnmuted;
    else tab.userUnmuted = true;
    delete tab.aiMuted;
  }
  const contents = tab.view?.webContents;
  if (contents && !contents.isDestroyed()) contents.setAudioMuted(muted);
  host.sendState();
  return host.describe(tab);
}

/** Mutes before an AI page operation, but only a page that is making sound right now. */
export function muteForAiImpl(host: TabSleepMuteHost, tabId: string): void {
  const tab = host.requireTab(tabId);
  if (tab.userUnmuted || tab.muted) return;
  const contents = tab.view?.webContents;
  if (!contents || contents.isDestroyed() || !contents.isCurrentlyAudible()) return;
  tab.aiMuted = true;
  setMutedImpl(host, tab.id, true);
}

/** Lifts the mute `muteForAiImpl` applied once the AI action is over. */
export function restoreAfterAiImpl(host: TabSleepMuteHost, tabId: string): void {
  const tab = host.findTab(tabId);
  if (!tab?.aiMuted) return;
  delete tab.aiMuted;
  if (tab.muted) setMutedImpl(host, tab.id, false);
}

/** Gathers the sleep facts of one page. */
export function sleepFactsImpl(
  host: TabSleepMuteHost,
  tab: TabRecord,
  _now: number,
): SleepCandidate | undefined {
  const { store } = host;
  const contents = tab.view?.webContents;
  if (!contents || contents.isDestroyed()) return undefined;
  const busy = tab.cdp.busy();
  return {
    userVisible: store.options.popouts?.has(tab.id)
      ? host.isOnScreen(tab)
      : store.stagedTabs.has(tab.id) && hostVisibleImpl(store),
    frozen: store.frozenTabs.has(tab.id),
    available: true,
    loading: contents.isLoading(),
    crashed: tab.crashed,
    blank: isBlankTab(tab),
    devtoolsOpen: host.devtoolsOpen(tab),
    audible: contents.isCurrentlyAudible(),
    policy: tab.sleepPolicy,
    aiActiveUntil: store.aiActiveUntil.get(tab.id),
    busy,
  };
}

/** Freezes parked pages whose sleep grace has lapsed. */
export function sweepFrozenCandidatesImpl(host: TabSleepMuteHost): void {
  const { store } = host;
  const now = Date.now();
  for (const id of [...store.aiActiveUntil.keys()]) {
    if (!host.findTab(id)) {
      store.aiActiveUntil.delete(id);
      store.frozenTabs.delete(id);
      store.stagedTabs.delete(id);
    }
  }
  for (const tab of store.tabs) {
    const candidate = sleepFactsImpl(host, tab, now);
    if (!candidate) continue;
    if (candidate.busy) store.aiActiveUntil.set(tab.id, now + store.sleepGraceMs);
    if (candidate.frozen && candidate.userVisible) {
      void wakeTabImpl(host, tab.id);
      continue;
    }
    if (!shouldSleepPage(candidate, now)) continue;
    store.frozenTabs.add(tab.id);
    void tab.cdp.lifecycle("frozen").then(
      () => host.sendState(),
      () => {
        store.frozenTabs.delete(tab.id);
        host.sendState();
      },
    );
  }
}
