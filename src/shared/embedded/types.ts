import type { LayoutId, RoleColor, SlotRect } from "../types";

/**
 * Per-page override of the background-sleep policy.
 *
 * The default (absent) is "sleep when off stage and idle". `"never"` is the
 * exception a dashboard or a music player needs.
 */
export type TabSleepPolicy = "never";

/**
 * A page rendered at a fixed CSS viewport instead of filling its cell.
 *
 * The page lays out at exactly `width × height` — `innerWidth` and every media
 * query see the target — while the view is scaled down to fit the cell, like
 * devtools responsive mode. `undefined` (no override) means adaptive: fill the
 * cell, which is the default.
 */
export interface EmbeddedViewport {
  width: number;
  height: number;
}

/**
 * A simulated device: the viewport plus everything that makes a page believe it
 * is on a phone.
 *
 * Two separate things, deliberately kept apart:
 *
 * - A **viewport** is geometry. It is useful on its own (check a 768px layout
 *   without resizing the window) and leaves the page a desktop browser.
 * - A **device** is an identity. `innerWidth` alone never makes a site serve its
 *   mobile UI; it also reads `navigator.maxTouchPoints`, `matchMedia("(pointer:
 *   coarse)")`, and the UA — and redirects to `/m` or shows an "open our app"
 *   banner on the last one.
 *
 * A device therefore *contains* a viewport. The menu offers both, and switching
 * from a device back to a viewport keeps the size and drops the rest, which is
 * the direction a person actually moves while debugging.
 */
export interface EmbeddedDevice extends EmbeddedViewport {
  /** Device pixel ratio the page should report (`innerWidth` stays CSS px). */
  dpr: number;
  /** UA string; absent leaves the browser's own. */
  userAgent?: string;
  /** Whether to emulate touch. A tablet or phone sets this; a console does not. */
  touch: boolean;
  /** One-tap menu label; absent for anything the user typed. */
  name?: string;
}

/** A coordinate a page's geolocation API should report. */
export interface EmbeddedGeolocation {
  latitude: number;
  longitude: number;
  /** Metres of the confidence radius; the protocol's own default is 1. */
  accuracy?: number;
}

/**
 * Environment overrides one page wears, as the tab record keeps them.
 *
 * A key left `undefined` means "not overridden" — the page sees the real thing.
 * The record is the source of truth for what is in force (a tool echoes it back)
 * and it dies with the tab: nothing here is meant to outlive the page it
 * distorts. Overrides reach the page through CDP, so the same session-pinning
 * rule as device emulation applies — an idle session detach would silently drop
 * them all.
 */
export interface EmbeddedEmulation {
  /** IANA name the page's clock uses ("Asia/Tokyo"); absent means system. */
  timezone?: string;
  /** CSS media type the page sees ("print", "screen"); absent means real. */
  mediaType?: string;
  /** True while the page's network is cut; absent or false means connected. */
  offline?: boolean;
  /** Position the geolocation API answers with; absent means real. */
  geolocation?: EmbeddedGeolocation;
}

/**
 * A page hosted inside the app's own browser surface.
 *
 * The embedded surface exists so AI-driven work does not open a system window per
 * account: everything happens inside one window the user can watch and take over.
 * Each tab carries its identity so the chrome can label it, but the tab itself is
 * just a page — several tabs of the same identity is a legitimate arrangement.
 */
export interface EmbeddedTab {
  id: string;
  identityId?: string;
  siteId?: string;
  label: string;
  color?: RoleColor;
  url: string;
  title: string;
  /**
   * Site icon, already inlined as a `data:` URL.
   *
   * The app renderer never loads a remote image: the main process fetches the
   * icon through the page's own session (so a logged-in site resolves it the
   * same way the page does) and hands over bytes. Absent for blank pages and
   * for sites that publish no icon.
   */
  favicon?: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** View this page's browser instance belongs to; absent means ungrouped. */
  viewId?: string;
  /** Where the tab came from, so closing a view can leave hand-made tabs alone. */
  origin: "view" | "manual" | "ai";
  /**
   * Browser instance (window) this page belongs to.
   *
   * A view slot holds an instance, not a page. Pages opened by a page (a
   * `target="_blank"` link, an OAuth popup) join the same instance and never
   * become extra slot candidates. The instance id is the root page's id.
   */
  instanceId: string;
  /** Page that opened this one. */
  openerId?: string;
  /**
   * True when this instance lives in the throwaway partition.
   *
   * Surfaced so the chrome can say so: being signed out is expected in a clean
   * session and surprising in the daily profile, and the partition is the one
   * thing the URL cannot tell you.
   */
  clean?: boolean;
  /**
   * Profile this browser instance was opened under.
   *
   * Absent means the built-in default profile. The chrome shows it so someone
   * comparing two windows can tell which logins each one has; the partition
   * already encodes it, but a partition string is not something to show a person.
   */
  profileId?: string;
  /**
   * Session partition this page's renderer lives in.
   *
   * Sent with the tab rather than re-derived in the renderer: the partition is
   * a storage boundary, and two places computing it is how an identity ends up
   * sharing cookies with the daily profile. The renderer only copies it onto
   * the `<webview>` node, which is a creation-time attribute.
   */
  partition: string;
  /** True for the page currently shown by its instance. */
  active: boolean;
  /**
   * True while the page is popped out into its own OS window.
   *
   * The strip keeps showing the tab; the pixels live in the popout, so the
   * stage has nothing to draw for it. Selecting the tab focuses the popout.
   */
  popout?: boolean;
  /**
   * True when Ensemble is not playing this page's sound.
   *
   * Set by the tab's speaker control or by the AI, and kept per page so a
   * reload does not quietly unmute it. It only silences the output path; the
   * page's own media and Web Audio keep running.
   */
  muted?: boolean;
  /** True while the page is actually producing audio. */
  audible?: boolean;
  /**
   * True once the page has produced audio at any point in its life.
   *
   * The speaker control only means something on a page that can make sound: a
   * page that has never been audible shows no audio state at all, whether its
   * output is currently muted or not.
   */
  everAudible?: boolean;
  /**
   * True while the page's JavaScript is suspended by the background sleep.
   *
   * A sleeping page keeps its DOM, scroll position and login state; only its
   * execution stops. The chrome swaps the favicon for a snowflake while this is
   * set, so a quiet page does not look like a broken one.
   */
  sleeping?: boolean;
  /**
   * Why this awake page is not being frozen yet, as one short string.
   *
   * The same facts the sleep sweep reads, published so an AI can tell which
   * pages are holding resources and why — and close the ones it no longer
   * needs. Absent on a page that is already `sleeping`, and absent (with
   * `sleeping` also absent) on a page the next sweep will freeze.
   */
  sleepExempt?: string;
  /**
   * JavaScript dialog this page is blocked on, when one is up.
   *
   * While it is set the page answers nothing — no DOM read, no click, no
   * screenshot — so it is shown in the chrome rather than left to look like a
   * hung page. A person sees what the page is asking; an AI reads the same fact
   * from `read_browser_dialog` rather than guessing from timeouts.
   */
  dialog?: {
    type: "alert" | "confirm" | "prompt" | "beforeunload";
    message: string;
    defaultPrompt?: string;
  };
  /**
   * Per-page override of the background-sleep policy.
   *
   * Absent means "follow the default": a page that is off stage sleeps after an
   * idle period. `"never"` keeps this page running in the background for as
   * long as it exists — the exception for a dashboard or a music player.
   */
  sleepPolicy?: TabSleepPolicy;
  /** Effective zoom in percent; `100` means the page renders at its natural size. */
  zoom: number;
  /**
   * Fixed CSS viewport this page renders at, when set.
   *
   * This is the *effective* size: the page's own override when it has one,
   * otherwise the workspace default. The view shows a scaled-down preview, and
   * `bounds` holds the fitted rect it actually occupies.
   */
  viewport?: EmbeddedViewport;
  /**
   * The page's own viewport choice, when it made one.
   *
   * Absent means "inherit the workspace default", which is what lets one global
   * size apply to every page the user has not touched. `null` is an explicit
   * "adaptive, even though a default exists"; an object pins this page alone.
   * The distinction between absent and null is the point: only a page that made
   * an explicit choice may disagree with the default.
   */
  viewportOverride?: EmbeddedViewport | null;
  /**
   * Device this page is impersonating, when it is.
   *
   * A device supersedes the viewport: it carries its own size, and on top of it
   * touch, a DPR and a UA. When it is set the page lays out at the device's
   * size too, so the two never disagree about how wide the page is.
   *
   * Absent means "not emulating"; the viewport fields below still apply then.
   */
  device?: EmbeddedDevice;
  /** True while this page's DevTools are open (docked by default). */
  devtoolsOpen: boolean;
  /**
   * Which of the panel's three tabs is showing.
   *
   * The native front-end, our device picker, or our performance monitor. Only
   * one can own the panel's rectangle at a time, because the front-end is a
   * native view that paints over anything the renderer draws.
   */
  devtoolsTab?: "front-end" | "device" | "performance";
  /**
   * Fraction of the page's cell the docked panel takes, when it is docked.
   *
   * Absent while the panel is closed or detached. Published so the renderer can
   * draw the drag handle exactly where the native views part: the page and the
   * panel are laid out by main, and the handle is the only part of the split the
   * HTML owns.
   */
  devtoolsWidth?: number;
  /**
   * Where the page sits inside the stage, in stage-relative pixels.
   *
   * Computed by main from the layout, so the renderer positions the node from
   * it rather than re-deriving the cell arithmetic. Absent while the carrier is
   * still being created — that is the renderer's signal to keep the node hidden
   * instead of placing it at 0×0.
   */
  bounds?: StageRect;
  /**
   * The box the page's fixed viewport is fitted into, in stage-relative pixels.
   *
   * One cell in a plain stage, a slot in a grid, or the half beside a docked
   * panel. The resize frame uses it as the ceiling for a drag: a page wider than
   * its cell would be scaled down, so the edge under the pointer would stop
   * following and the page would shrink in the other axis.
   */
  cell?: StageRect;
}

/**
 * A view is one shared screen region.
 *
 * Tabs inside a view share the region: at most `slots` of them are on stage, the
 * rest keep running off screen. Without any view the surface behaves like a plain
 * browser with a flat tab strip.
 */
export interface EmbeddedView {
  id: string;
  name: string;
  color?: RoleColor;
  /** View definition this container was opened from, used to merge relaunches. */
  viewDefinitionId?: string;
  layoutId: LayoutId;
  /**
   * Custom slot geometry in fractions of the stage, produced by dragging a
   * divider. Absent means "use the preset's geometry"; picking a preset clears it.
   */
  slotRects?: SlotRect[];
  /** Tab id per slot; null for an empty slot. Length always equals the slot count. */
  slotTabs: (string | null)[];
  /**
   * A batch launch still filling this view's cells.
   *
   * Present only while `launchIdentityBatch` is running: `done` counts the
   * pages already pinned, `total` the ones requested. The stage draws a small
   * progress marker from it — a free layout has one cell, so "the cells light
   * up one by one" cannot show progress there, and without a marker the stage
   * sits still for the whole launch. Cleared when the batch settles.
   */
  launching?: { total: number; done: number };
  /**
   * Page each slot displays, when it differs from the instance's active page.
   *
   * A slot names an *instance*, and normally the instance has one cell and shows
   * whichever of its pages is active. Side-by-side comparison of one account
   * needs two cells of the same instance showing two different pages, and then
   * "the active page" cannot answer for both — so a slot may pin a page here.
   * `null`/absent means "follow the instance", which is the ordinary case.
   */
  slotPages?: (string | null)[];
  collapsed: boolean;
  /** Tab that owns the keyboard and receives replacements. */
  focusedTabId?: string;
}

/**
 * `activeTabId` is the tab that owns the keyboard and is the default target for
 * AI calls. `activeViewId` is the shared region currently on screen; only one
 * view is visible at a time, but every view keeps its own grid and focus.
 */
export interface EmbeddedState {
  tabs: EmbeddedTab[];
  views: EmbeddedView[];
  activeTabId?: string;
  activeViewId?: string;
  /**
   * True while docked DevTools panels are stepped aside for a stage-covering
   * menu (see `setDevtoolsParked`). The panels are native views that no HTML
   * can stack over, so while the flag holds they are parked off-screen; the
   * per-tab `devtoolsOpen` flags keep reporting true.
   */
  devtoolsParked?: boolean;
  /**
   * What draws the pages.
   *
   * `native` is a main-process view composited above the app's HTML; `guest` is a
   * `<webview>` node inside the app's own document. The difference decides
   * whether an overlay has to freeze the stage: a native view is never behind
   * HTML no matter what its z-index says, while a guest takes part in the normal
   * stacking order.
   */
  carrier?: "native" | "guest";
}

/** Where a dragged tab is being dropped. */
export type EmbeddedDropTarget =
  | { kind: "tab"; tabId: string; edge: "before" | "after" | "middle" }
  | { kind: "view"; viewId: string }
  | { kind: "loose" };

/** Rectangle in the window's content area, CSS pixels. */
export interface StageRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
