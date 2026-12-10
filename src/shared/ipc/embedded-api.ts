import type {
  EmbeddedDevice,
  EmbeddedDropTarget,
  EmbeddedState,
  EmbeddedTab,
  PerfSample,
  StageRect,
  ThreadSnapshot,
} from "../embedded";
import type { LayoutId, LoginCaptureNotice, SlotRect } from "../types";

export interface EmbeddedIpcApi {
  /** The focused page asked for find (Ctrl+F pressed inside it). */
  onFindRequested(listener: () => void): () => void;
  /** Current surface state; also broadcast on every change. */
  getEmbeddedState(): Promise<EmbeddedState>;
  onEmbeddedState(listener: (state: EmbeddedState) => void): () => void;
  /** Fires when the main process wants the browser page brought forward. */
  onEmbeddedPage(listener: () => void): () => void;
  /**
   * Fires after a zoom gesture in a page, with the new percentage.
   *
   * The renderer draws a short-lived overlay from this; the gesture itself
   * never reaches the chrome.
   */
  onEmbeddedZoomNotice(listener: (notice: { tabId: string; zoom: number }) => void): () => void;
  /** Reports where the native views may paint, in content-area pixels. */
  setEmbeddedStage(stage: StageRect | null): void;
  /** Opens a blank tab; optionally bound to an identity for its partition. */
  openEmbeddedTab(input: {
    url?: string;
    identityId?: string;
    siteId?: string;
    label?: string;
    color?: string;
    /**
     * Target container. Omitted means "the view on stage, if any"; `null` asks
     * for a loose tab explicitly, which the dock's "Tabs" block needs.
     */
    viewId?: string | null;
    /**
     * Open in the throwaway session instead of the daily profile. Only the
     * explicit "clean open" action sets this; a bookmark or a typed address
     * omits it, so the login already in the daily profile is reused.
     */
    clean?: boolean;
    /**
     * Profile to open the page under, when it has no identity.
     *
     * Omitted means the user's default profile, which is what every caller that
     * predates profiles wants. `ephemeral` says the chosen profile keeps nothing
     * on disk, so the main process gives this browser its own in-memory session
     * instead of a shared persistent one.
     */
    profileId?: string;
    ephemeral?: boolean;
  }): Promise<EmbeddedTab>;
  /**
   * Opens a page in a specific view and returns the new state.
   *
   * The view header's "+" now asks which account first, so the same channel
   * carries the answer: `identityId` opens in that account's partition at its
   * start page (with the usual autofill), while `url`/`clean` cover the site's
   * daily and throwaway openings. Omitted entirely, the page is a blank tab in
   * the daily profile, which is what the empty-slot button still asks for.
   */
  openEmbeddedTabInView(
    viewId: string,
    options?: { identityId?: string; url?: string; clean?: boolean },
  ): Promise<EmbeddedState>;
  /**
   * Opens a page pinned to `slotIndex`, then focuses it.
   *
   * `identityId` is optional because an empty slot has two legitimate meanings:
   * "just put a page here" (the daily profile, as the address bar would) and
   * "this cell is this account". Without it, filling a grid meant adding a page
   * and then going to find the account elsewhere. `url`/`clean` carry the site's
   * daily and throwaway openings, which belong in the same cell.
   */
  openEmbeddedTabInSlot(
    viewId: string,
    slotIndex: number,
    options?: { identityId?: string; url?: string; clean?: boolean },
  ): Promise<EmbeddedState>;
  /**
   * Opens a blank page in an existing instance and shows it.
   *
   * A browser instance is a session, not a single page: one account usually
   * needs a console tab, a docs tab and the page under test at the same time.
   */
  openEmbeddedTabInInstance(instanceId: string): Promise<EmbeddedState>;
  /** Duplicates a page (same instance, same URL) and shows the copy. */
  duplicateEmbeddedTab(tabId: string): Promise<EmbeddedState>;
  /** Closes every page of an instance except `tabId`. */
  closeOtherEmbeddedTabs(tabId: string): Promise<EmbeddedState>;
  /**
   * Opens an identity as a new page in the flat tab strip, even when a view is
   * on stage. This is what clicking an account card means.
   */
  openEmbeddedIdentity(identityId: string): Promise<EmbeddedState>;
  /** Opens (or merges into) the container of a saved view. */
  openEmbeddedView(viewId: string): Promise<EmbeddedState>;
  /** Login fields seen in an embedded page; never includes the password. */
  onLoginCaptured(listener: (notice: LoginCaptureNotice) => void): () => void;
  /**
   * Every login still waiting to be saved, newest first.
   *
   * The prompt is only the newest entry; this is what lets a user come back to
   * one they let pass, instead of signing out and in again to recreate it.
   */
  pendingLogins(): Promise<LoginCaptureNotice[]>;
  /** Fires whenever the pending list changes. */
  onPendingLoginsChanged(listener: (list: LoginCaptureNotice[]) => void): () => void;
  /** Forgets a pending capture the user declined to save. */
  dismissLoginCapture(token: string): Promise<void>;
  closeEmbeddedTab(tabId: string, options?: { keepInstance?: boolean }): Promise<EmbeddedState>;
  activateEmbeddedTab(tabId: string): Promise<EmbeddedState>;
  navigateEmbeddedTab(tabId: string, url: string): Promise<EmbeddedTab>;
  embeddedBack(tabId: string): Promise<void>;
  embeddedForward(tabId: string): Promise<void>;
  reloadEmbeddedTab(tabId: string): Promise<void>;
  /** Reloads with the page's HTTP cache dropped first. */
  clearCacheReloadEmbeddedTab(tabId: string): Promise<void>;
  /** Brings a view on stage; null returns to the loose tab list. */
  activateEmbeddedView(viewId: string | null): Promise<EmbeddedState>;
  /** Creates an empty view and puts it on stage. */
  createEmbeddedView(input: { name?: string; layoutId?: LayoutId }): Promise<EmbeddedState>;
  /**
   * Launches several identities into one scratch view with the default layout.
   * The main process owns the whole run: pages are created concurrently, pinned
   * by index, and rolled back together when one fails.
   */
  launchEmbeddedIdentities(identityIds: string[]): Promise<EmbeddedState>;
  /**
   * Parks (or restores) every docked DevTools panel. Called while a menu that
   * reaches the stage is open: the panel is a native view and would bury the
   * menu's HTML no matter what z-index it claimed.
   */
  setDevtoolsParked(parked: boolean): Promise<void>;
  setEmbeddedViewLayout(viewId: string, layoutId: LayoutId): Promise<EmbeddedState>;
  /** Groups every loose page into a new view with this layout; returns its id. */
  groupLooseTabs(layoutId: LayoutId): Promise<string | undefined>;
  /** Applies slot geometry dragged by hand (fractions of the stage). */
  setEmbeddedViewSlots(viewId: string, rects: SlotRect[]): Promise<EmbeddedState>;
  /** Binds a tab to one slot of a view; null empties the slot. */
  pinEmbeddedTab(viewId: string, slotIndex: number, tabId: string | null): Promise<EmbeddedState>;
  /**
   * Puts one page into a cell, even if its instance already holds another cell.
   *
   * This is the same-account split: two pages of one browser window side by side,
   * sharing cookies because they share the instance. Distinct from
   * {@link pinEmbeddedTab}, which moves an instance and refuses to show it twice.
   */
  splitEmbeddedTabIntoSlot(
    viewId: string,
    slotIndex: number,
    pageId: string,
  ): Promise<EmbeddedState>;
  /** Ends a split: every cell of that instance goes back to following it. */
  unsplitEmbeddedSlot(viewId: string, slotIndex: number): Promise<EmbeddedState>;
  renameEmbeddedView(viewId: string, name: string): Promise<EmbeddedState>;
  colorEmbeddedView(viewId: string, color: string | null): Promise<EmbeddedState>;
  collapseEmbeddedView(viewId: string, collapsed: boolean): Promise<EmbeddedState>;
  /** Closes a view; "opened" leaves hand-made and AI tabs running. */
  closeEmbeddedView(viewId: string, mode: "all" | "opened"): Promise<EmbeddedState>;
  dropEmbeddedTab(tabId: string, target: EmbeddedDropTarget): Promise<EmbeddedState>;
  /**
   * Reorders whole instances on the account bar.
   *
   * The rail lists instances, so dragging a chip moves the dragged instance's
   * whole page block before/after the target instance's block in the tab array —
   * the same array the strip reads per instance, so per-instance page order is
   * untouched.
   */
  dropEmbeddedInstance(
    sourceInstanceId: string,
    targetInstanceId: string,
    edge: "before" | "after",
  ): Promise<EmbeddedState>;
  fillEmbeddedLogin(tabId: string): Promise<{
    ok: boolean;
    reason?: string;
    submitted?: boolean;
    missingFields?: string[];
  }>;
  /** Opens DevTools for one page, docked beside it inside the same cell. */
  openEmbeddedDevTools(tabId: string): Promise<void>;
  /** Closes the panel and releases the view that hosted it. */
  closeEmbeddedDevTools(tabId: string): Promise<void>;
  /**
   * Starts dragging the split between a page and its docked panel.
   *
   * Main polls the cursor for the duration: the pointer is mostly over one of
   * the two native surfaces, where the renderer sees nothing. Ends on the
   * pointer-up reported by either surface, or by `endEmbeddedDevToolsResize`
   * when the pointer came back over app chrome.
   */
  resizeEmbeddedDevTools(tabId: string): Promise<void>;
  endEmbeddedDevToolsResize(): Promise<void>;
  /**
   * Ctrl +/-/0 on one page. Returns the new factor in percent.
   *
   * Per page on purpose: two accounts side by side may need different sizes (a
   * dense table vs. a form), and a per-site factor would silently apply to every
   * account that happens to share the site.
   */
  zoomEmbeddedTab(tabId: string, direction: "in" | "out" | "reset"): Promise<number>;
  /**
   * Sets a page's fixed CSS viewport.
   *
   * Three answers, because a workspace default exists: `{width,height}` pins
   * this page, `"adaptive"` opts it out of the default, `"inherit"` sends it
   * back to following the default. `null` is accepted as a synonym for
   * `"adaptive"` for older callers.
   */
  setEmbeddedViewport(
    tabId: string,
    mode: { width: number; height: number } | "adaptive" | "inherit" | null,
  ): Promise<{ width: number; height: number } | null | undefined>;
  /**
   * Applies a simulated device, or clears it with `null`.
   *
   * Clearing keeps the device's size as a plain viewport: "stop pretending to be
   * a phone" is not the same request as "go back to filling the cell".
   */
  setEmbeddedDevice(tabId: string, device: EmbeddedDevice | null): Promise<EmbeddedDevice | null>;
  /**
   * Sets a page's background-sleep policy.
   *
   * `"auto"` restores the default (sleep when off stage and idle); `"never"`
   * keeps the page running in the background. Setting `"never"` wakes a page
   * that is already asleep, so the answer is true immediately.
   */
  setEmbeddedSleep(tabId: string, policy: "auto" | "never"): Promise<EmbeddedTab>;
  /**
   * Mutes or unmutes this page's output.
   *
   * A renderer call is a user action, so it also clears/sets the "the user
   * wants sound" flag the AI's automatic mute respects.
   */
  setEmbeddedMuted(tabId: string, muted: boolean): Promise<EmbeddedTab>;
  /** Samples taken so far while the performance tab was open. */
  readEmbeddedPerf(tabId: string): Promise<PerfSample[]>;
  /** Starts or stops the per-thread tracing behind the panel's thread group. */
  setEmbeddedThreadSampling(tabId: string, enabled: boolean): Promise<void>;
  /** The per-thread occupancy snapshot; empty until sampling has started. */
  readEmbeddedThreads(tabId: string): Promise<ThreadSnapshot>;
  /** Which tab of the docked panel owns it. */
  showEmbeddedDevtoolsTab(
    tabId: string,
    tab: "front-end" | "device" | "performance",
  ): Promise<void>;
  findInEmbeddedTab(
    tabId: string,
    text: string,
    options?: { forward?: boolean; findNext?: boolean },
  ): Promise<{ matches: number; activeMatch: number }>;
  stopEmbeddedFind(tabId: string): Promise<void>;
  /**
   * Tells main a `<webview>` is attached so it can be driven over CDP.
   *
   * The renderer owns the node; main cannot enumerate guests on its own. The
   * guest id is Electron's id for the guest `webContents`, read off the node
   * once it reports `dom-ready`; `tabId` is what main was already waiting on,
   * so the two halves can be joined.
   */
  registerEmbeddedGuest(guestId: number, tabId?: string, partition?: string): Promise<void>;
  /**
   * Closes the guest's CDP session before its node is removed.
   *
   * Must be awaited before unmounting: detaching after the guest is destroyed
   * takes the native target out from under an in-flight command.
   */
  teardownEmbeddedGuest(guestId: number): Promise<void>;
  /**
   * Fires when a page needs a node mounted.
   *
   * Main cannot create DOM, so it asks; the reply is the `registerEmbeddedGuest`
   * call that follows `dom-ready`. The payload carries everything the node needs
   * at creation time — partition and URL are creation-time attributes.
   */
  onEmbeddedGuestMount(
    listener: (payload: {
      tabId: string;
      partition: string;
      url: string;
      allowPopups: boolean;
    }) => void,
  ): () => void;
  /** Fires when a page's node may be removed (its session is already closed). */
  onEmbeddedGuestUnmount(listener: (payload: { tabId: string }) => void): () => void;
  /**
   * Fires when main needs a page to paint for a moment (a screenshot).
   *
   * `present: false` puts it back. The reply is `confirmEmbeddedGuestPresented`,
   * which is what lets main wait for a frame instead of guessing with a timer.
   */
  onEmbeddedGuestPresent(
    listener: (payload: { requestId: number; tabId: string; present: boolean }) => void,
  ): () => void;
  /** Renderer → main: the requested presentation is done (or failed). */
  confirmEmbeddedGuestPresented(requestId: number, shown: boolean): Promise<void>;
  /** Renderer → main: a node now has its real box, so the page is readable. */
  confirmEmbeddedGuestLaidOut(tabId: string): Promise<void>;
  /**
   * Moves a page into its own OS window, or back onto the stage when it is
   * already out (toggle). Resolves with the new window id, or `docked: true`
   * after the page came back.
   */
  popOutBrowserTab(tabId: string): Promise<{ windowId?: number; docked?: boolean }>;
  /** Moves a popped-out page back onto the main stage. */
  dockBrowserTab(tabId: string): Promise<{ docked: boolean }>;
}
