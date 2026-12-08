/** How the MCP endpoint advertises tools on `tools/list`. */
export type McpToolDiscovery = "progressive" | "full";

/** Settings for the local MCP endpoint AI clients connect to. */
export interface McpSettings {
  enabled: boolean;
  /** Loopback port; clients are configured against it once. */
  port: number;
  /** Bearer token. Never part of the workspace snapshot. */
  token: string;
  allowWrite: boolean;
  allowRun: boolean;
  allowDelete: boolean;
  /**
   * `progressive` advertises compact discovery/dispatch meta-tools with a one-line
   * catalog so AI clients read full schemas on demand; `full` advertises every
   * tool schema upfront.
   */
  toolDiscovery: McpToolDiscovery;
  /**
   * How the AI may act in pages that belong to a profile rather than an account.
   *
   * `allowlist` and `denylist` read {@link aiOrigins}; the two whole-profile modes
   * ignore it. The mode and the list are stored separately so switching between
   * them never loses the addresses the user entered.
   *
   * A settings file written before this field existed is loaded as `allowlist`,
   * which is what those installs already did: an empty list stays read-only and
   * is never silently widened to "allow all".
   */
  aiMode: "allowlist" | "denylist" | "allow-all" | "deny-all";
  /**
   * Origins the user named for the profile-page gate.
   *
   * Interpreted according to {@link aiMode}: allowed in an allowlist, blocked in a
   * denylist. Kept as-is in the two whole-profile modes, so returning to a list
   * mode restores the previous configuration rather than an empty one.
   */
  aiOrigins: string[];
}

export interface McpStatus {
  enabled: boolean;
  running: boolean;
  /** True while a bind attempt (or the retry ladder behind it) is in flight. */
  starting?: boolean;
  port: number;
  /** Ready-to-paste URL, e.g. http://127.0.0.1:47821/mcp */
  url: string;
  token: string;
  allowWrite: boolean;
  allowRun: boolean;
  allowDelete: boolean;
  toolDiscovery: McpToolDiscovery;
  aiMode: "allowlist" | "denylist" | "allow-all" | "deny-all";
  aiOrigins: string[];
  /**
   * Origins the user allowed "for this session" in the authorization window.
   *
   * Kept in memory only: the answer was given about this run of the app, and
   * writing it to disk would silently turn it into the permanent answer the user
   * did not choose.
   */
  aiSessionOrigins: string[];
  toolCount: number;
  /** Tools advertised on `tools/list` in the active discovery mode. */
  advertisedToolCount: number;
  /** Last bind error, if the port could not be used. */
  error?: string;
}

/**
 * One AI action aimed at a page.
 *
 * Carries the origin because that is the unit the permission is granted in, and
 * the count so the dock can show a running total per site for this session.
 */
export interface AiPageAction {
  origin: string;
  tabId: string;
  tool: string;
  ok: boolean;
  /** False when the action was refused by the daily-profile gate. */
  originAuthorized: boolean;
  /** Actions on this origin since the app started. */
  count: number;
  /** Workspace ids the page belonged to, so the log can group by site. */
  siteId?: string;
  identityId?: string;
  profileId?: string;
  clean?: boolean;
  tabTitle?: string;
  /** What the call did, in one redacted line; see {@link AiActivityRecord}. */
  summary?: string;
  /** How an authorization request ended, when one was shown. */
  approval?: AiApprovalOutcome;
  error?: string;
}

export interface McpPatch {
  enabled?: boolean;
  port?: number;
  allowWrite?: boolean;
  allowRun?: boolean;
  allowDelete?: boolean;
  toolDiscovery?: McpToolDiscovery;
  /** Which policy the stored origin list is read under. */
  aiMode?: "allowlist" | "denylist" | "allow-all" | "deny-all";
  /** Adds or removes one entry of the stored origin list. */
  aiOrigin?: { origin: string; allowed: boolean };
  /**
   * Adds several entries at once.
   *
   * "Add from bookmarks" can produce dozens of origins, and one call per origin
   * would rewrite the settings file dozens of times — each write a chance to
   * leave a half-applied list if the app closes mid-way. Duplicates are dropped
   * by the server.
   */
  aiOriginsAdd?: string[];
  /** Replaces the bearer token; every client must update its config. */
  rotateToken?: boolean;
}

/** Lifecycle of one download, as the toolbar shows it. */
export type DownloadState = "progressing" | "completed" | "cancelled" | "interrupted";

/**
 * One download entry.
 *
 * `savePath` is empty while the save dialog is still open and stays empty when
 * the user cancels it — `state` is the field that says what happened.
 */
export interface DownloadEntry {
  id: string;
  filename: string;
  url: string;
  savePath: string;
  state: DownloadState;
  receivedBytes: number;
  totalBytes: number;
  /** Epoch milliseconds. */
  startedAt: number;
  finishedAt?: number;
}

/** What the toolbar may ask a download to do. */
export type DownloadAction = "cancel" | "open" | "reveal" | "remove" | "clear";

/**
 * Which part of the app a message came from.
 *
 * Separate from `tone`: tone is how loud the row is, kind is which producer it
 * belongs to and therefore what the row can offer to do about it.
 *
 * AI activity used to be a fourth kind. It is not a message — nobody needs to be
 * told the assistant clicked something — so it has its own store and its own
 * list; see {@link AiActivityRecord}.
 */
export type MessageKind = "login-capture" | "account" | "app";

/**
 * Something a message row can do.
 *
 * Stored as data, not a callback: history outlives the process, and the thing it
 * points at may not. A capture token dies with the process, a tab closes, an
 * identity is deleted — so a row has to be able to say "this no longer works"
 * rather than pretend.
 */
export type MessageAction =
  | { type: "login-capture"; token: string }
  | { type: "identity"; identityId: string; siteId?: string }
  | { type: "tab"; tabId: string };

export interface AppMessage {
  id: string;
  /** ISO timestamp; the list is ordered by it, newest first. */
  at: string;
  kind: MessageKind;
  tone: "info" | "success" | "warning" | "error";
  /**
   * The headline as an i18n key, so switching language rewrites history too.
   * Anything untranslatable (a server error, a page title) travels in `detail`.
   */
  titleKey: string;
  titleParams?: Record<string, string>;
  detail?: string;
  action?: MessageAction;
  read: boolean;
}

/** A row as the renderer sees it: `stale` is decided live and never stored. */
export interface AppMessageView extends AppMessage {
  stale?: boolean;
}

export interface AddMessageInput {
  kind: MessageKind;
  tone: AppMessage["tone"];
  titleKey: string;
  titleParams?: Record<string, string>;
  detail?: string;
  action?: MessageAction;
}

/**
 * How a page's AI permission came out.
 *
 * `unlisted` is not the same as `blocked`: one is an address the user never
 * decided about (and can be asked about), the other is one they decided against.
 * The gate treats them differently, so the interface has to be able to tell them
 * apart rather than showing both as a grey shield.
 */
export type AiGateState = "open" | "blocked" | "unlisted";

/** What the user answered in the authorization window. */
export type AiApprovalDecision = "allow-once" | "allow-session" | "allow-always" | "deny";

/** How an authorization request ended, as the log records it. */
export type AiApprovalOutcome = AiApprovalDecision | "timeout";

/**
 * Details of one call inside an activity row.
 *
 * `summary` answers "what kind of call was this"; this answers "what did it
 * actually contain". Arguments go through the same redaction as the audit log,
 * and results are capped so one page dump cannot turn the log into a file of
 * megabytes. `at` is per detail because a merged row can hold several calls.
 */
export interface AiActivityDetail {
  at: string;
  /** Redacted arguments; absent when the tool took none. */
  args?: Record<string, unknown>;
  /** Truncated result preview; absent when there was no output to keep. */
  result?: string;
}

/**
 * One AI call that touched a page.
 *
 * A log entry, not a notification: there is no read flag and no unread count,
 * because nothing here is waiting to be acknowledged. The structured fields are
 * what let the list group by site and say which profile or account was involved
 * — the old message row stored the origin as a display string and redacted the
 * rest.
 */
export interface AiActivityRecord {
  id: string;
  /** ISO timestamp; the list is ordered by it, newest first. */
  at: string;
  tool: string;
  /** Origins the permission is granted in. */
  origin: string;
  siteId?: string;
  identityId?: string;
  profileId?: string;
  /** True when the page belonged to a throwaway session. */
  clean?: boolean;
  tabId: string;
  tabTitle?: string;
  /**
   * One plain-language line naming what the call did ("点击「投放」").
   *
   * Stored rather than derived: a tool name alone does not say what was clicked,
   * and a script call needs at least a preview of the script. The full material
   * lives in {@link details}; this is the line a reader can scan without opening
   * anything.
   */
  summary?: string;
  /**
   * Recent calls folded into this row, newest first.
   *
   * Capped by the store: a repeated call keeps at most three samples. Old rows
   * written before this field existed have none and simply do not expand.
   */
  details?: AiActivityDetail[];
  ok: boolean;
  /** False when the call was refused by the page's origin gate. */
  originAuthorized: boolean;
  /** Present when a window asked the user, or when the call was refused. */
  approval?: AiApprovalOutcome;
  error?: string;
  /** Calls folded into this row by the merge window. */
  count: number;
}

export interface AiActivityInput {
  tool: string;
  origin: string;
  siteId?: string;
  identityId?: string;
  profileId?: string;
  clean?: boolean;
  tabId: string;
  tabTitle?: string;
  summary?: string;
  details?: AiActivityDetail[];
  ok: boolean;
  originAuthorized: boolean;
  approval?: AiApprovalOutcome;
  error?: string;
}

/**
 * The log split by the place it happened.
 *
 * `key` is stable across renders and is what collapse state is keyed by; a site
 * the workspace knows keeps that identity across renames, while a bare origin
 * falls back to the address.
 */
export interface AiActivitySiteGroup {
  key: string;
  siteId?: string;
  origin: string;
  /** Newest first, like the list they came from. */
  records: AiActivityRecord[];
}
