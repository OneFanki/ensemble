import type { Flow } from "../flows";
import type { AppSettings } from "./settings";

export type Platform = "win32" | "darwin" | "linux";

export type EngineFamily = "chromium" | "firefox" | "webkit";
export type EngineChannel = "stable" | "beta" | "dev" | "canary";
export type EngineSource = "registry" | "standard" | "path" | "flatpak" | "snap" | "manual";
export type EngineStatus = "ready" | "unverified" | "blocked";

export interface Engine {
  id: string;
  family: EngineFamily;
  brand: string;
  channel: EngineChannel;
  exePath: string;
  version?: string;
  source: EngineSource;
  cdp: boolean;
  status: EngineStatus;
  blockReason?: string;
  /** Extra arguments that must precede browser arguments, used by flatpak. */
  launchArgs?: string[];
  /** Overrides where profiles for this engine are stored (flatpak/snap confinement). */
  profileBase?: string;
}

/**
 * A login form input beyond username and password, such as a tenant code.
 * `label` is matched against the field's placeholder/name/label text on the page.
 */
export interface LoginField {
  label: string;
  value: string;
}

/**
 * A plain bookmark: a name and an address, nothing else.
 *
 * Deliberately not a {@link Site}. A site is a login recipe — it knows a login
 * path, an auth check, default passwords and the accounts that belong to it, and
 * opening one lands on the login form with a session of its own. A bookmark only
 * says "this page, in the daily profile". Conflating the two was the reason the
 * default surface had no way to keep a page without inventing an identity for
 * it: opening a bookmark must reuse the login already in the daily profile, not
 * start a fresh session and ask for a password.
 *
 * The difference the user sees is the outcome: a bookmark opens the address
 * directly, a site opens its login page and fills it.
 */
export interface Bookmark {
  id: string;
  name: string;
  url: string;
  /** Site icon, inlined by the main process exactly like a tab's. */
  favicon?: string;
  /**
   * Folder this bookmark sits in; absent means unfiled (the top level).
   *
   * Folders are real records ({@link BookmarkFolder}) because they nest: a
   * single-level label can live on the bookmark itself, but once a folder can
   * have children, renaming or moving a middle node must not rewrite every
   * descendant — the tree owns the names, the bookmarks only point at a leaf.
   * Deleting a folder keeps its contents by re-parenting them one level up.
   */
  folderId?: string;
  /** Sort key; lower first. New bookmarks append. */
  order: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * A folder in the bookmark tree. Nesting is the reason this is a record rather
 * than a label on the bookmark (see {@link Bookmark.folderId}); ids keep
 * renames and subtree moves O(1) writes instead of rewrites of every path.
 */
export interface BookmarkFolder {
  id: string;
  name: string;
  /** Parent folder id; absent means the top level. */
  parentId?: string;
  /** Sort key among siblings; lower first. New folders append. */
  order: number;
  createdAt: string;
  updatedAt: string;
}

export interface BookmarkDraft {
  id?: string;
  name: string;
  url: string;
  /** Absent or empty moves the bookmark to unfiled. */
  folderId?: string;
}

export interface BookmarkFolderDraft {
  id?: string;
  name: string;
  /** Absent or empty puts the folder at the top level; also how a folder moves. */
  parentId?: string;
}

export type BookmarkSourceKind = "edge" | "chrome" | "firefox";

/**
 * A detected browser profile whose bookmarks can be imported, without its local
 * path: the renderer addresses sources by opaque id, and the main process is
 * the only side that knows where the files live.
 */
export interface BookmarkImportSourceInfo {
  id: string;
  kind: BookmarkSourceKind;
  browser: string;
  profile: string;
  /** http(s) bookmarks in the profile; `-1` means not counted (Firefox). */
  count: number;
}

export interface BookmarkImportOutcome {
  bookmarks: number;
  folders: number;
  skipped: number;
}

export interface Site {
  id: string;
  name: string;
  baseUrl: string;
  loginPath: string;
  authCheckPath?: string;
  /**
   * Body marker that means "signed out" even when the check endpoint answers
   * 200.
   *
   * Some backends wrap every answer in a 200 envelope (`{"status":2014,...}`),
   * so a plain HTTP-status probe reads a signed-out session as signed in and
   * never fills. When set, the probe also matches this string against the
   * response body (first 4 KiB) and treats a hit as signed out.
   */
  authCheckSignedOut?: string;
  /**
   * localStorage key that holds the site's session token, for header-token
   * sites.
   *
   * Some backends authenticate a private header (`token`) read from the page's
   * localStorage instead of a cookie, so a cookie-only probe reads every
   * session — including a live one — as signed out. When set, the check probe
   * reads this key at check time and sends the value along.
   */
  authTokenKey?: string;
  /**
   * Header name the token is sent as. Defaults to "token" when a key is set;
   * only meaningful together with {@link Site.authTokenKey}.
   */
  authTokenHeader?: string;
  /**
   * Whether to press the login button after filling.
   *
   * Absent means "follow `settings.autoSubmitLogin`", which is the shape a
   * per-site override should have: a site only stores a value when someone made
   * a decision about *this* site.
   *
   * A stored boolean is honoured as-is, `false` included. Older builds wrote
   * `false` on every new site, so some of those values mean "nobody chose
   * anything" rather than "keep this one manual" — but the two are
   * indistinguishable in the data, and silently starting to submit a login form
   * someone may have deliberately kept manual is the worse mistake. The dialog
   * shows the resolved value, so a stale `false` is one click from correction.
   */
  autoSubmit?: boolean;
  /**
   * Origin credentials were last used against.
   *
   * Changing `baseUrl` is a normal edit, but it also redirects where the password
   * gets typed. When the current origin differs from this one, filling asks for
   * confirmation first — the same idea as SSH's `known_hosts`.
   */
  lastOrigin?: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * How an identity gets its password.
 *
 * `reference` reuses another identity's credentials wholesale: username, password,
 * display name, role, colour, note and extra fields all follow the source. Anything
 * that needs to differ must be detached into its own copy first.
 */
export type PasswordMode = "inherit" | "custom" | "reference";
export type IdentityStatus = "unknown" | "signed-in" | "expired";
export type RoleColor = "amber" | "teal" | "violet" | "rose" | "blue" | "slate";

export interface Identity {
  id: string;
  /**
   * Site this account belongs to, or `undefined` for an account whose site is
   * gone.
   *
   * Optional on purpose: the v2 rename dropped this key from every account it
   * migrated, and those files are out in the wild. The account page shows them
   * under {@link identityOrphanSite} and offers a bulk re-link, which is why the
   * field must stay readable as absent instead of being coerced to `""`.
   */
  siteId?: string;
  name: string;
  username: string;
  role: string;
  color: RoleColor;
  engineId?: string;
  startPath?: string;
  passwordMode: PasswordMode;
  /**
   * Identity whose credentials this one reuses, used when `passwordMode` is
   * `"reference"`. The source must not itself be a reference.
   */
  credentialFrom?: string;
  status: IdentityStatus;
  lastCheckedAt?: string;
  /** Extra login fields, per account — the only place they exist. */
  extraFields?: LoginField[];
  note?: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Built-in ids are stable strings such as "2x2" or "free". Custom presets use a
 * generated id, so views only ever reference a preset by id.
 */
export type LayoutId = string;

/** A window rectangle in fractions of the work area (0–1). */
export interface SlotRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A named window arrangement. `slots` positions windows edge to edge across the
 * whole work area; an empty slot list means "no layout": every window opens at
 * full work-area size and windows overlap instead of shrinking.
 */
export interface LayoutPreset {
  id: LayoutId;
  name: string;
  slots: SlotRect[];
  builtin: boolean;
}

/**
 * 一组账号的启动定义。UI 已退役（P1-3，ADR 0012）：没有页面再创建或打开它，
 * 「启动一组」由实例行的多选批量启动承接。字段与存储原样保留——workspace
 * 的读写 round-trip 不丢这个字段，既有数据保持可解析。
 */
export interface View {
  id: string;
  siteId: string;
  name: string;
  identityIds: string[];
  layoutId: LayoutId;
  /** identityId -> slot index. Missing entries fall back to launch order. */
  slotAssignments: Record<string, number>;
  paths: Record<string, string>;
  /**
   * Set when this view was copied from another site. It records provenance only:
   * the copy is independent, and "sync from source" is a manual action.
   */
  copiedFrom?: { siteId: string; viewId: string };
  createdAt: string;
  updatedAt: string;
}

/** Outcome of copying a view to another site. */
export interface ViewCopyResult {
  view: View;
  /** Identities created on the target site as references to the source ones. */
  createdReferences: string[];
  /** Source members that already had a matching account on the target site. */
  reused: string[];
  /** Source members that could not be matched and were skipped. */
  skipped: string[];
}

export interface RunningInstance {
  id: string;
  identityId?: string;
  label: string;
  siteId: string;
  engineId: string;
  pid: number;
  profileDir: string;
  mode: "cdp" | "external";
  cdpPort?: number;
  targetId?: string;
  /** Preset and slot the window was placed with, so later retiles keep it put. */
  layoutId?: LayoutId;
  slotIndex?: number;
  startedAt: string;
  clean?: boolean;
  /**
   * Profile a profile-window was opened in, when there is one.
   *
   * Only external launches by profile set this. It exists so the run dock can
   * say which jar a window belongs to — two profile windows of the same browser
   * are otherwise indistinguishable rows.
   */
  profileId?: string;
}

/**
 * Content of the short-lived label shown over a browser window right after it
 * is raised. Separate pages look identical, so the label is the only thing that
 * tells the user which account that window belongs to.
 */
export interface FocusLabelPayload {
  label: string;
  role?: string;
  color: RoleColor;
  /** Only set when several sites are running at once. */
  site?: string;
  /** Bumped by the sender so the renderer can restart the fade animation. */
  seq: number;
}

export interface AuthCheckResult {
  identityId: string;
  status: IdentityStatus;
  checkedAt: string;
  detail?: string;
  /**
   * Which set of logins was looked at. The in-app browser and external windows
   * keep separate sessions, so a verdict only means something together with
   * this. Absent when nothing could be checked.
   */
  surface?: "embedded" | "external";
}

export interface AuthBatchTotals {
  signedIn: number;
  expired: number;
  unknown: number;
}

export interface AuthBatchResult {
  siteId?: string;
  checkedAt: string;
  totals: AuthBatchTotals;
  results: AuthCheckResult[];
}

export interface ReloginResult {
  identityId: string;
  label: string;
  ok: boolean;
  detail?: string;
}

export interface ReloginBatchResult {
  attempted: number;
  succeeded: number;
  results: ReloginResult[];
}

export interface ViewRestoreOutcome {
  restored: boolean;
  viewId?: string;
  viewName?: string;
  reason?: string;
}

export interface LaunchResult {
  instance: RunningInstance;
  identities: Identity[];
}

/** Emitted after a best-effort fill that follows a launch or view start. */
export interface AutoFillReport {
  identityId: string;
  label: string;
  filled: boolean;
  submitted: boolean;
  /**
   * True when the launch pipeline confirmed a signed-in session — either it was
   * already there, or the auto-login routine just established one.
   */
  loggedIn?: boolean;
  /** Configured fields whose input could not be located on the page. */
  missingFields: string[];
  /** Visible inputs the page has that no configuration describes yet. */
  unmatchedFields: string[];
  skipped?:
    | "no-password"
    | "not-login-page"
    | "cross-origin"
    | "origin-changed"
    | "external"
    | "failed"
    | "login-failed";
  /**
   * When `skipped` is "no-password", which credential was absent.
   *
   * The launch path used to stay silent here and the manual fill button said
   * "this account has no password" either way — wrong half the time, because an
   * inheriting account is only as good as its site's default. Naming the reason
   * lets the toast point at the dialog that actually fixes it.
   */
  missingCredential?: "identity-empty" | "site-empty" | "no-site" | "reference-broken";
  /**
   * True when the launch actively navigated to the site's login page and then
   * found no form there.
   *
   * "No login form" is ordinary on a landing page and a defect on `/login`; the
   * flag is what lets the history keep the second case and drop the first.
   */
  navigatedToLogin?: boolean;
}

export interface CredentialPresence {
  secure: boolean;
  backend: string;
  /** "os" uses the platform keychain; "master" uses an app master password. */
  mode: "os" | "master";
  locked: boolean;
  /** True when a master password can be set or changed right now. */
  canManageMaster: boolean;
  warning?: string;
  site: Record<string, boolean>;
  identity: Record<string, boolean>;
}

export interface WorkspaceSnapshot {
  sites: Site[];
  /** Plain bookmarks on the new-tab surface; no credentials, no site. */
  bookmarks: Bookmark[];
  /** Folders of the bookmark tree; bookmarks reference these by id. */
  bookmarkFolders: BookmarkFolder[];
  identities: Identity[];
  views: View[];
  /** Reusable step sequences, one per repeatable job on a site. */
  flows: Flow[];
  engines: Engine[];
  /** False while the background engine scan is still running. */
  enginesReady: boolean;
  instances: RunningInstance[];
  /** User-defined layout presets; built-ins live in @shared/layouts. */
  layoutPresets: LayoutPreset[];
  settings: AppSettings;
  credentials: CredentialPresence;
  platform: Platform;
  appVersion: string;
  userDataDir: string;
  /**
   * The OS language tag, e.g. "zh-CN".
   *
   * Sent so the renderer can resolve `settings.locale === "system"` itself —
   * `navigator.language` inside Electron follows `--lang`, which this app sets,
   * so asking the browser would answer with the app's own choice rather than the
   * user's OS setting.
   */
  systemLocale: string;
}

export interface SiteDraft {
  id?: string;
  name: string;
  baseUrl: string;
  loginPath: string;
  authCheckPath?: string;
  /** Body marker that reads as "signed out" on a 200 response; see {@link Site}. */
  authCheckSignedOut?: string;
  /** localStorage key that holds the session token; see {@link Site.authTokenKey}. */
  authTokenKey?: string;
  /** Header name the token is sent as; see {@link Site.authTokenHeader}. */
  authTokenHeader?: string;
  /** Absent = follow the global default. */
  autoSubmit?: boolean;
  /**
   * Set or replace the site's default password as part of saving.
   *
   * Carried on the draft rather than written through `setPassword` afterwards
   * because a new site has no id until it has been saved: the dialog would have
   * to save twice and thread the id back. One write, one place.
   *
   * Never read back — the renderer only learns whether a password exists, via
   * `credentials.site[siteId]`. An empty string means "leave it alone"; use
   * {@link clearSitePassword} to remove one.
   */
  password?: string;
  /** Removes the site's default password while saving (no value round-trip). */
  clearSitePassword?: boolean;
}

/**
 * Raised when a fill targets a site whose address changed since the password was
 * last used there. The UI must show the two origins and ask before proceeding.
 */
export interface OriginChangedNotice {
  identityId: string;
  siteId: string;
  siteName: string;
  expectedOrigin: string;
  currentOrigin: string;
}

export interface IdentityDraft {
  id?: string;
  siteId: string;
  name: string;
  username: string;
  role: string;
  color: RoleColor;
  engineId?: string;
  startPath?: string;
  passwordMode: PasswordMode;
  /** Source identity when `passwordMode` is `"reference"`. */
  credentialFrom?: string;
  /** Only sent when the user typed a new password. Never returned by the main process. */
  password?: string;
  /**
   * Token from a captured login. The main process holds the password; sending
   * the token is how the form saves it without the secret ever being here.
   */
  captureToken?: string;
  extraFields?: LoginField[];
  note?: string;
}

/**
 * {@link View} 的表单草稿。视图页与表单已随 P1-3 退役，仅为数据兼容保留。
 */
export interface ViewDraft {
  id?: string;
  siteId: string;
  name: string;
  identityIds: string[];
  layoutId: LayoutId;
  slotAssignments: Record<string, number>;
  paths: Record<string, string>;
}

/**
 * A login form submission seen on the built-in surface.
 *
 * Carries no password: the secret stays in the main process until the user
 * accepts the save, and the renderer only ever holds this token.
 */
export interface LoginCaptureNotice {
  token: string;
  username: string;
  origin: string;
  path: string;
  tabId: string;
  /** Site matched by origin, when one exists; new sites are created instead. */
  siteId?: string;
  /**
   * Tenant, organization or whatever else the form asked for beside the
   * username. Part of the account's identity on a multi-tenant site.
   */
  extraFields?: { label: string; value: string }[];
}

export interface LayoutPresetDraft {
  id?: string;
  name: string;
  slots: SlotRect[];
}

export interface PasswordOwner {
  kind: "site" | "identity";
  id: string;
}
