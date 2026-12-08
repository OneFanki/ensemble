import type { EmbeddedViewport } from "../embedded";
import type { LocaleSetting } from "../locale";
import type { SearchEngine } from "../search";
import type { LayoutId } from "./workspace";

/**
 * A browsing profile: one environment with its own login state.
 *
 * Accounts and everyday browsing look like different features, but they are the
 * same thing underneath: a partition that keeps cookies under its own name.
 * {@link Identity} stays a richer object — it also carries credentials, a site
 * and login checks — while a profile is just the partition and how long it
 * lives. Treating them as one concept in the interface is what lets "new
 * browser" offer both without explaining the difference twice.
 *
 * `retention` is the only real difference between the built-ins:
 *
 * - `persist` writes to disk, so a sign-in survives a restart. That is what
 *   everyday browsing means.
 * - `ephemeral` lives in memory and is keyed per running browser, so it dies
 *   with the process. "Clean session" is not a separate feature — it is a
 *   profile with this retention.
 */
export interface BrowserProfile {
  id: string;
  /** Shown in the chooser and in the profile page; the built-in one is renamed. */
  name: string;
  retention: BrowserProfileRetention;
  /**
   * Set on the two rows the app ships with. A built-in profile can be renamed
   * but not deleted, and its partition name is stable so old logins keep
   * working.
   */
  builtin?: boolean;
}

export type BrowserProfileRetention = "persist" | "ephemeral";

export interface AppSettings {
  theme: "dark" | "light" | "system";
  /** UI language; `"system"` follows the OS. See {@link LocaleSetting}. */
  locale: LocaleSetting;
  /**
   * Profiles available for everyday pages, in the order the chooser lists them.
   *
   * The two built-ins (`default`, `clean`) are always present; the loader
   * re-inserts them if a file predates this field or lost them in an edit. A
   * user-created profile is a third row with the same shape.
   */
  profiles: BrowserProfile[];
  /**
   * Profile a page with no account opens in when the caller does not name one —
   * a bookmark, a typed address, the toolbar's "+".
   */
  defaultProfileId: string;
  /**
   * The one-time profile-merge invitation has been dealt with.
   *
   * Set when the user either merges their extra profiles into the default one or
   * asks to keep them. A workspace whose user never created a profile never sees
   * the invitation in the first place; this flag only stops it from re-appearing
   * for someone who answered it.
   */
  profilesMerged?: boolean;
  lastSiteId?: string;
  lastView:
    | "browser"
    | "messages"
    | "ai"
    | "sites"
    | "identities"
    | "flows"
    | "tags"
    | "bookmarks"
    | "profiles";
  /**
   * View launched most recently. Only used when {@link restoreLastView} is on;
   * it is not the "selected view in the UI" and may point at another site.
   */
  lastViewId?: string;
  /** Reopen {@link lastViewId} once the app finishes starting. */
  restoreLastView: boolean;
  /** Show the always-on-top switcher that lists running instances. */
  overlayEnabled: boolean;
  /**
   * User agent a headless session check presents to the site.
   *
   * "desktop" (default) sends the normal desktop UA, which is what a user's own
   * browser sends; "headless" sends Chromium's honest headless UA. Overriding the
   * UA is a basic browser feature (devtools can do it), not fingerprint
   * spoofing, and it keeps a background check from looking like a crawler to the
   * site under test.
   */
  headlessCheckUa: "desktop" | "headless";
  /**
   * After switching windows, briefly show the account name over the window that
   * was just raised. Identical pages otherwise make it impossible to tell which
   * account a window belongs to.
   */
  focusLabelEnabled: boolean;
  /**
   * Delay between two windows of the same view, in milliseconds. 0 by default:
   * launchers are cheap, and the old 350ms made an eight-member view feel slow.
   * Users on a constrained machine can raise it.
   */
  launchIntervalMs: number;
  /**
   * Default layout for a new view and for a batch launch.
   *
   * `"free"` (no layout) out of the box: both entry points start with a single
   * page, and a grid default put that page in a quarter of the stage beside
   * empty cells nobody asked for.
   */
  layout: LayoutId;
  /**
   * Whether {@link AppSettings.layout} was chosen by the user.
   *
   * Read only while loading: while it is false the stored `layout` is replaced
   * with the factory default, so an install created under an older factory
   * default picks up the new one instead of keeping a value nobody chose. Picking
   * a layout in Settings sets it to true.
   */
  layoutExplicit: boolean;
  /**
   * Browser used when an external launch does not name one.
   *
   * Global on purpose. It used to live on each site, which meant the same
   * "launch externally" action routed differently depending on which site the
   * account belonged to. An identity can still override it when one account
   * genuinely needs another browser.
   *
   * Unset means "pick one": the first engine that supports CDP, else the first
   * engine found. That keeps a fresh install working with no configuration.
   *
   * This is only a *default*. Every launch point offers its own browser list, so
   * the choice is made at the moment of launching rather than by flipping a mode
   * first — see `surface` on the launch calls.
   */
  defaultEngineId?: string;
  /** Fill saved credentials as soon as a launched window reaches a login form. */
  autoFillOnLaunch: boolean;
  /**
   * Press the login button right after a fill, unless a site says otherwise.
   *
   * Filling without submitting leaves every account parked on a filled form, one
   * click short of signed in — which for a view of six accounts is six clicks.
   * The default is on because that is what "open this account" is supposed to
   * mean. A site can override it (`Site.autoSubmit`), which is the escape hatch
   * for a console that hates being submitted by a robot, or one with a captcha
   * that would be burned by a wasted attempt.
   */
  autoSubmitLogin: boolean;
  /**
   * Default zoom for pages in the built-in browser, in percent.
   *
   * Applied to new pages and to pages the user has not adjusted by hand. Ctrl +
   * plus/minus adjusts one page only; Ctrl+0 returns it to this value. There is
   * deliberately no per-site zoom: a site is one login recipe shared by several
   * accounts, so a site-level factor would silently apply to identities that
   * only happen to share it, and the extra dimension is hard to explain.
   */
  browserZoom: number;
  /**
   * Default fixed CSS viewport for pages in the built-in browser.
   *
   * The workspace-wide answer to "what size should pages render at?". A page
   * follows it until the user pins its own size from that tab's context menu,
   * and can be sent back to following it from the same menu. `null` means
   * adaptive: every page fills its cell.
   *
   * Separate axis from {@link browserZoom}: zoom scales a page at its own layout
   * size, a fixed viewport changes the layout size itself.
   */
  browserViewport: EmbeddedViewport | null;
  /**
   * Whether a flow's raw `cdp` step may use the optional tier.
   *
   * The optional tier is `Network.*`, `Fetch.*`, `Emulation.*`,
   * `Performance.*` — each one changes how a page behaves or reads its traffic.
   * Off by default: a flow saved by somebody who turned this on has to fail with
   * a reason when it is off, not silently do something else.
   *
   * The forbidden tier is not affected by this switch. Crossing into another
   * identity's partition is not a preference.
   */
  flowCdpExtended: boolean;
  /**
   * How far back the performance monitor's chart reaches, in milliseconds.
   *
   * The window is a trade-off between resolution and reach: a narrower one puts
   * more pixels between seconds, which is what makes a stutter visible, and a
   * wider one shows a slow climb. Range-checked on write by
   * `normalizePerfWindow`, so a stored value is always one the chart can draw.
   */
  perfWindowMs: number;
  /**
   * How often the performance monitor samples, in milliseconds.
   *
   * Lower is finer and slightly more expensive: each reading is a synchronous
   * CDP call on the page's main thread. The floor is the point where Chromium
   * has nothing new to report rather than an arbitrary round number.
   */
  perfSampleIntervalMs: number;
  /**
   * Which performance metrics the panel hides.
   *
   * 存「隐藏的」而不是「显示的」：新增指标默认可见，老设置文件不用改。
   * 线程行不在这里——它们是动态的，始终可见。
   */
  perfHiddenMetrics?: string[];
  /**
   * Engine a blank tab searches with, and the one the address bar falls back to
   * for text that is not an address.
   *
   * A blank tab is a search box in this app because the surface is meant to
   * replace the user's own browser while developing: opening a new page to look
   * something up must not require leaving the app.
   */
  searchEngineId: string;
  /** Engines the user added; built-ins live in code and are always available. */
  customSearchEngines: SearchEngine[];
  /**
   * Backdrop of the new-tab surface, by preset id (see `shared/newtab.ts`).
   *
   * A preset rather than a file path: the surface must paint before any network
   * or disk read, and a user-supplied image would need its own storage and its
   * own cleanup path. Presets are a closed set that can grow later.
   */
  newTabBackground: string;
  /**
   * Show the bookmark grid on the new-tab surface.
   *
   * On by default. A user who wants the search box alone can turn it off, and
   * the page then looks exactly like a plain browser start page.
   */
  newTabBookmarks: boolean;
  /**
   * Keep running in the tray when the window is closed. On by default: the local
   * MCP endpoint dies with the process, so an accidental close would disconnect
   * every AI client mid-task.
   */
  closeToTray: boolean;
  /**
   * Version of the in-app guide the user has already read.
   *
   * One counter for one introduction: the guide is both the first-run screen and
   * the handbook the title-bar dot and Settings open later. A file written by an
   * older build may still carry `onboardingVersion` from the retired spotlight
   * tour; it is ignored on load and dropped on the next save.
   */
  guideVersion: number;
  /**
   * Check GitHub for a newer release shortly after launch and every few hours.
   * On by default: finding out about updates should not depend on remembering to
   * press a button. Only the check is automatic — downloading and installing
   * always start from an explicit click.
   */
  autoCheckUpdates: boolean;
  /**
   * Version the user chose to postpone. Suppresses the update prompt for that
   * exact version until a newer one is published, so "later" is not asked again
   * on every launch.
   */
  dismissedUpdateVersion?: string;
  /**
   * How the app reaches the network: update checks, update downloads, and the
   * pages in the built-in browser.
   *
   * "system" is the default and means "whatever the OS says", which is what a
   * real browser does and what a Clash/TUN setup expects — the user turns on a
   * proxy once, at the system level, and every app that follows it works.
   * "off" forces a direct connection for users whose system proxy would break
   * local test addresses. "manual" is for proxies that never reach the OS
   * settings (a container, a remote proxy, or a rule set the user keeps apart).
   */
  proxyMode: ProxyMode;
  /**
   * `http://host:port` or `socks5://host:port`; only read when
   * {@link proxyMode} is "manual".
   */
  proxyUrl?: string;
  /**
   * Hosts that skip the proxy, comma-separated (Chromium's `proxyBypassRules`
   * syntax). Localhost is always bypassed: every test environment this app
   * exists to drive lives there.
   */
  proxyBypass?: string;
}

/** See {@link AppSettings.proxyMode}. */
export type ProxyMode = "system" | "off" | "manual";

export type SettingsPatch = Partial<
  Pick<
    AppSettings,
    | "theme"
    | "locale"
    | "lastSiteId"
    | "lastView"
    | "lastViewId"
    | "restoreLastView"
    | "overlayEnabled"
    | "headlessCheckUa"
    | "focusLabelEnabled"
    | "launchIntervalMs"
    | "layout"
    | "defaultEngineId"
    | "autoFillOnLaunch"
    | "autoSubmitLogin"
    | "browserZoom"
    | "browserViewport"
    | "flowCdpExtended"
    | "perfWindowMs"
    | "perfSampleIntervalMs"
    | "perfHiddenMetrics"
    | "searchEngineId"
    | "customSearchEngines"
    | "newTabBackground"
    | "newTabBookmarks"
    | "closeToTray"
    | "guideVersion"
    | "autoCheckUpdates"
    | "dismissedUpdateVersion"
    | "proxyMode"
    | "proxyUrl"
    | "proxyBypass"
  >
>;
