// MCP 设置读写、审计脱敏与返回体投影。
import { randomBytes, timingSafeEqual } from "node:crypto";
import { AI_DAILY_MODES } from "@shared/ai-policy";
import { JsonStore } from "@core/storage/json-store";
import type { Flow } from "@shared/flows";
import type { McpSettings } from "@shared/types";

export const DEFAULT_PORT = 47_821;
/**
 * Default port for a development build.
 *
 * The installed app keeps 47821, so a client already configured for the app the
 * user actually uses keeps working. A dev build takes the next port instead of
 * competing for the same socket: before this, starting `pnpm dev` while the
 * installed copy was running left one of the two endpoints unbound after the
 * retry ladder and then reported the port as busy.
 */
export const DEV_DEFAULT_PORT = 47_822;
const MAX_BODY_BYTES = 1_000_000;
const AUDIT_FILE = "mcp-audit.log";
/**
 * Retry ladder for a busy port, in milliseconds.
 *
 * EADDRINUSE is what an upgrade or a quick restart looks like from here: the
 * previous instance is still releasing the socket. A single failed bind used to
 * leave the endpoint dead until the user toggled it or restarted the app, so a
 * busy port now gets ~9 seconds of patience instead of one attempt.
 */
const BIND_RETRY_DELAYS_MS = [300, 600, 1_200, 2_400, 4_800];

/**
 * What an MCP client is told about this server at `initialize`.
 *
 * The spec has exactly one field for "what is this endpoint", and it is read
 * once per session — a client that connects with only the endpoint config in
 * hand learns the product from here or not at all. Tool descriptions answer
 * "what does this verb do"; this answers "which verb do I want, and what is the
 * thing I am driving".
 *
 * Deliberately short. It is prepended to every session's context, so every
 * sentence must earn its place: the workflow (workspace → site → identity →
 * view), the three rules a model gets wrong when left to guess (which browser
 * surface does the work, how a signed-in page is opened without hand filling a
 * login form, and that a worked-out sequence belongs in a flow rather than being
 * repeated by hand), and where to look when unsure.
 */
const SERVER_INSTRUCTIONS = [
  "Ensemble (同台) is a local multi-identity browser workbench for testing permission systems.",
  "It stores sites, accounts (tool names say \"identity\"; each has its own sign-in state), views,",
  "flows, and an embedded browser an AI can drive. Nothing leaves this machine.",
  "",
  "Order: create_site → create_identity → open_browser_tab, then drive that page with the browser",
  "tools. They take tabId; omitted means the page you opened most recently — never one the user is",
  "looking at. To show someone a page, or check a real browser, call launch_external_browser;",
  "those windows cannot be driven (close with stop_external_browser), so page work happens in the",
  "embedded browser.",
  "",
  "Signing in: do not hand-fill a login form; the account may already be stored.",
  "open_browser_tab resolves the account by itself — identityId, else the first stored account of",
  "the site matching the URL's origin (then siteId); a throw-away clean session when nothing matches.",
  "resolve_browser_target shows which accounts a URL maps to first.",
  "",
  "Browser rules:",
  "- Pages the user opened in the default identity reject AI input until they allow that origin;",
  "  reads, screenshots and tab switching always work.",
  "- Locate by label or text before CSS; call read_browser_page first.",
  "- Use wait_browser_condition instead of sleeping.",
  "- Credentials are write-only over MCP; no tool returns one.",
  "- Close a tab opened for a one-off look as soon as you are done — unused pages are clutter the",
  "  user must clean up. Keep one only if later turns still need it.",
  "",
  "Save what you worked out as a flow, without being asked: steps you ran on more than one page",
  "or account, or expect to run again, belong in save_flow rather than being repeated by hand.",
  "Declare varying parts as params ({{name}} in steps) so one flow answers a different question",
  "each run; note each step, and check list_flows first — updating beats a near-duplicate. Use",
  "`cdp` or `script` only when no same-named step fits.",
  "",
  "When unsure which tool fits, call get_workspace_summary or the list_* tools.",
].join("\n");
export function defaultMcpSettings(port: number = DEFAULT_PORT): McpSettings {
  return {
    enabled: false,
    port,
    token: newMcpToken(),
    allowWrite: true,
    allowRun: true,
    allowDelete: false,
    // Nothing is authorized up front: a profile page is the user's own
    // signed-in browsing, so it stays read-only until they say otherwise.
    aiMode: "allowlist",
    aiOrigins: [],
  };
}
export function newMcpToken(): string {
  return randomBytes(24).toString("base64url");
}
export function clampPort(value: unknown): number {
  const port = typeof value === "number" ? Math.trunc(value) : Number.NaN;
  // 0 means "let the OS pick a free port". It is not settable from the UI; the
  // end-to-end tests use it so they cannot collide with a port some other process
  // (or a previous run) already holds.
  if (port === 0) return 0;
  if (!Number.isInteger(port) || port < 1024 || port > 65_535) {
    throw new Error("MCP 端口必须在 1024–65535 之间");
  }
  return port;
}
/**
 * Loads and repairs the MCP settings file. A missing token is regenerated, and an
 * invalid port falls back to the default instead of leaving the server unstartable.
 *
 * `defaultPort` is a parameter because a development build must not claim the
 * installed app's port (see {@link DEV_DEFAULT_PORT}). Only the *default* moves:
 * a port the user has chosen is honoured as written, in either build.
 */
export function loadMcpSettings(path: string, defaultPort: number = DEFAULT_PORT): McpSettings {
  const store = new JsonStore<McpSettings>(path, () => defaultMcpSettings(defaultPort));
  let raw: Partial<McpSettings>;
  try {
    raw = store.read();
  } catch {
    raw = {};
  }
  const defaults = defaultMcpSettings(defaultPort);
  // 0 is honoured as "let the OS pick a port"; it is what tests write so they
  // never fight over a fixed number.
  const port =
    raw.port === 0 || (typeof raw.port === "number" && raw.port >= 1024 && raw.port <= 65_535)
      ? (raw.port as number)
      : defaults.port;
  const settings: McpSettings = {
    enabled: raw.enabled === true,
    port,
    token: typeof raw.token === "string" && raw.token.length >= 20 ? raw.token : defaults.token,
    allowWrite: raw.allowWrite !== false,
    allowRun: raw.allowRun !== false,
    allowDelete: raw.allowDelete === true,
    // Repaired to http(s) origins only: the list is compared against `URL.origin`,
    // so a malformed entry would never match and would look like a granted
    // permission that silently does nothing.
    aiMode: AI_DAILY_MODES.includes(raw.aiMode as (typeof AI_DAILY_MODES)[number])
      ? (raw.aiMode as McpSettings["aiMode"])
      : "allowlist",
    aiOrigins: Array.isArray(raw.aiOrigins)
      ? [...new Set(raw.aiOrigins.filter((item): item is string => isOriginString(item)))]
      : [],
  };
  store.write(settings);
  return settings;
}
/** True for an `http(s)://host[:port]` string with no path, query or hash. */
export function isOriginString(value: unknown): boolean {
  if (typeof value !== "string" || !value) return false;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    return parsed.origin === value;
  } catch {
    return false;
  }
}
export function saveMcpSettings(path: string, settings: McpSettings): void {
  const store = new JsonStore<McpSettings>(path, defaultMcpSettings);
  store.write(settings);
}
/**
 * Replaces the userinfo of a URL with a marker, keeping the rest readable.
 *
 * A credential can hide inside a perfectly ordinary-looking argument — a proxy
 * address (`http://user:pass@host`) is the obvious one, and any `url` parameter
 * can carry basic auth. Redaction by field name alone would write those to a
 * plain-text log, so every string is checked for it.
 */
export function redactUrlUserinfo(value: string): string {
  return value.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/i, "$1[redacted]@");
}
/** Strips secrets before anything is written to the audit log. */
export function redactMcpArgs(args: unknown): unknown {
  if (Array.isArray(args)) return args.map(redactMcpArgs);
  if (typeof args === "string") return redactUrlUserinfo(args);
  if (typeof args !== "object" || args === null) return args;
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args as Record<string, unknown>)) {
    if (/password|passphrase|token|secret/i.test(key)) {
      result[key] = "[redacted]";
    } else {
      result[key] = redactMcpArgs(value);
    }
  }
  return result;
}
/**
 * A one-line description of what a tool is about to do, for logs and audit rows.
 *
 * The window has its own translated sentence built from the same arguments; this
 * is the plain string that ends up in a log file, where the reader is a person
 * scrolling a history and there is no i18n table to look a key up in.
 *
 * Arguments that might be a secret are never included. A `text` argument on
 * `type_browser_text` is the string being typed, which may be a password the AI
 * was handed — naming the field it is going into is enough to recognise the call.
 */
export function describeToolAction(tool: string, args: Record<string, unknown>): string {
  const named = (value: unknown): string | undefined =>
    typeof value === "string" && value.trim() ? value.trim().slice(0, 80) : undefined;
  const clickTarget =
    named(args["label"]) ?? named(args["text"]) ?? named(args["selector"]) ?? named(args["role"]);
  /*
   * A typed value is never a target.
   *
   * `type_browser_text`'s `text` is the string being typed, which may be a
   * password handed to the AI. The old target chain read it before `selector`,
   * so one call could write the secret into both the audit summary and the
   * activity row. Naming the field is enough to recognise the call.
   */
  const typeTarget =
    named(args["label"]) ?? named(args["selector"]) ?? named(args["role"]);
  switch (tool) {
    case "click_browser_element":
      return clickTarget ? `点击「${clickTarget}」` : "点击页面元素";
    case "find_browser_element":
      return clickTarget ? `查找「${clickTarget}」` : "查找页面元素";
    case "type_browser_text":
      return typeTarget ? `在「${typeTarget}」输入` : "在页面上输入";
    case "fill_browser_form":
      return "填写表单";
    case "fill_browser_login":
      return "填充登录信息";
    case "evaluate_browser_page": {
      const expression = typeof args["expression"] === "string" ? args["expression"] : "";
      const preview = expression.replace(/\s+/g, " ").trim().slice(0, 80);
      return preview ? `执行脚本：${preview}` : "在页面里执行脚本";
    }
    case "run_flow":
      return named(args["flowName"]) ? `运行流程「${named(args["flowName"])}」` : "运行流程";
    default:
      return tool;
  }
}
/** Largest amount of one detail field kept in the activity file. */
export const ACTIVITY_DETAIL_MAX_CHARS = 4_000;
/** Truncates nested argument values so one script cannot balloon the log. */
export function boundActivityValue(value: unknown, depth = 0): unknown {
  if (typeof value === "string") {
    return value.length > ACTIVITY_DETAIL_MAX_CHARS
      ? `${value.slice(0, ACTIVITY_DETAIL_MAX_CHARS)}…`
      : value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => boundActivityValue(item, depth + 1));
  }
  if (typeof value === "object" && value !== null) {
    if (depth >= 4) return "[…]";
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value).slice(0, 30)) {
      out[key] = boundActivityValue(item, depth + 1);
    }
    return out;
  }
  return value;
}
/**
 * Removes storage partitions from a tool result before it reaches an AI client.
 *
 * `partition` is an implementation detail of Chromium's session storage. The
 * default profile's literal happens to be `persist:embedded-clean` because it
 * predates profiles, and a client reading that string reasonably concludes the
 * page is a throwaway session — which changes how it treats the login. Only
 * `clean` should answer that question, so the raw name never leaves the app.
 */
export function withoutPartition(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutPartition);
  if (typeof value !== "object" || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (key === "partition") continue;
    out[key] = withoutPartition(item);
  }
  return out;
}
/** A bounded text preview of a tool result, for the activity detail. */
export function previewActivityResult(output: unknown): string | undefined {
  if (output === undefined || output === null) return undefined;
  let text: string;
  try {
    text = typeof output === "string" ? output : JSON.stringify(output, null, 2);
  } catch {
    text = String(output);
  }
  if (!text) return undefined;
  return text.length > ACTIVITY_DETAIL_MAX_CHARS
    ? `${text.slice(0, ACTIVITY_DETAIL_MAX_CHARS)}…`
    : text;
}

/*
 * ---------- 返回体瘦身 ----------
 *
 * AI 的上下文是稀缺资源：一个 base64 图标就是几千 token，一段脚本可以返回一兆
 * 字节。下面这些投影在 MCP 出口把返回值收敛成调用方真正需要决策的形状；存储与
 * 渲染层 IPC 的字段不受影响。
 */
/**
 * 书签的 MCP 出口形状。
 *
 * `favicon` 是主进程内联的 data: URL，单个就有几 KB——它只在渲染层的新标签页
 * 有意义。MCP 返回里以 `hasFavicon` 报告存在性，内容永不随列表出走。
 */
export function bookmarkSummary(bookmark: {
  id: string;
  name: string;
  url: string;
  favicon?: string;
  folderId?: string;
  order: number;
  createdAt: string;
  updatedAt: string;
}) {
  return {
    id: bookmark.id,
    name: bookmark.name,
    url: bookmark.url,
    hasFavicon: Boolean(bookmark.favicon),
    ...(bookmark.folderId ? { folderId: bookmark.folderId } : {}),
    order: bookmark.order,
    createdAt: bookmark.createdAt,
    updatedAt: bookmark.updatedAt,
  };
}
/** 流程步骤里单个字符串字段的保留长度：判断流程能不能直接跑，预览就够。 */
export const FLOW_FIELD_PREVIEW_CHARS = 200;
/** list_flows / save_flow 返回的步骤数上限；超出截断并标注 stepsTruncated。 */
export const FLOW_STEPS_MAX = 60;
/** list_flows 返回的流程条数上限；超出截断并标注 truncated。 */
export const FLOWS_LIST_MAX = 50;
/**
 * get_workspace_summary 里每个站点携带的账号条数上限；超出截断并标注
 * identitiesTruncated。摘要是会话开头最常被拉取的返回体，一个站点几十个
 * 账号时全量携带会把每次概览都变成一次大响应；需要全量再调 list_identities。
 */
export const WORKSPACE_SUMMARY_IDENTITY_MAX = 20;
/** 概览里内置页面数的上限，理由同上；全量用 list_browser_tabs。 */
export const WORKSPACE_SUMMARY_TAB_MAX = 30;
/** 截断一段可能很长的步骤文本，并注明省略了多少。 */
export function clipFlowText(value: string): string {
  if (value.length <= FLOW_FIELD_PREVIEW_CHARS) return value;
  return `${value.slice(0, FLOW_FIELD_PREVIEW_CHARS)}…（省略 ${value.length - FLOW_FIELD_PREVIEW_CHARS} 字符）`;
}
/** 递归收窄 cdp 步骤的 params 之类任意结构，避免一个步骤带出几 KB 协议参数。 */
export function boundFlowValue(value: unknown, depth: number): unknown {
  if (typeof value === "string") {
    return value.length > FLOW_FIELD_PREVIEW_CHARS ? clipFlowText(value) : value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 10).map((item) => boundFlowValue(item, depth + 1));
  }
  if (typeof value === "object" && value !== null) {
    if (depth >= 3) return "[…]";
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value).slice(0, 20)) {
      out[key] = boundFlowValue(item, depth + 1);
    }
    return out;
  }
  return value;
}
/** 一个流程的 MCP 出口形状：步骤值截断、步骤数封顶。 */
export function flowSummary(flow: Flow) {
  const steps = flow.steps.length > FLOW_STEPS_MAX ? flow.steps.slice(0, FLOW_STEPS_MAX) : flow.steps;
  return {
    id: flow.id,
    siteId: flow.siteId,
    name: flow.name,
    description: flow.description,
    params: flow.params ?? [],
    steps: steps.map((step) => {
      const out: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(step)) {
        if (value === undefined) continue;
        out[key] = typeof value === "string" ? clipFlowText(value) : boundFlowValue(value, 0);
      }
      return out;
    }),
    stepsTotal: flow.steps.length,
    ...(flow.steps.length > FLOW_STEPS_MAX ? { stepsTruncated: true } : {}),
    createdAt: flow.createdAt,
    updatedAt: flow.updatedAt,
  };
}
/**
 * MCP 出口的浏览器页摘要。
 *
 * `EmbeddedTab` 是渲染层的完整页记录：favicon 的 data: URL、存储分区、窗口几何、
 * DevTools 宽度都在上面。AI 判断「操作哪个页、这个页属于谁、现在是什么状态」
 * 只需要下面这些字段——列表里每个 tab 少几 KB， favicon 与分区绝不出走。
 */
export const TAB_SUMMARY_FIELDS = [
  "id",
  "label",
  "url",
  "title",
  "identityId",
  "siteId",
  "instanceId",
  "viewId",
  // 该页是否是它所在实例当前显示的页。不能从 state 级 activeTabId 推导：
  // 那是整个表面的键盘焦点，多实例运行时两者回答的是不同问题。
  "active",
  "clean",
  "profileId",
  "muted",
  "audible",
  "loading",
  // sleeping 与 sleepExempt 是休眠调度的两个对面：谁在冻结、谁醒着以及为
  // 什么——AI 据此判断哪个页在吃资源并自行 close。
  "sleeping",
  "sleepExempt",
  // popout 决定读取/截图走哪条渲染路径，属于 AI 决策字段，不是渲染层私货。
  "popout",
] as const;
export function projectTab(tab: unknown): Record<string, unknown> {
  const record = (tab ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of TAB_SUMMARY_FIELDS) {
    if (record[key] !== undefined) out[key] = record[key];
  }
  return out;
}
export function projectState(state: unknown) {
  const record = (state ?? {}) as Record<string, unknown>;
  return {
    tabs: Array.isArray(record.tabs) ? record.tabs.map((tab) => projectTab(tab)) : [],
    views: Array.isArray(record.views)
      ? record.views.map((view) => {
          const v = (view ?? {}) as Record<string, unknown>;
          return {
            ...(typeof v.id === "string" ? { id: v.id } : {}),
            ...(typeof v.name === "string" ? { name: v.name } : {}),
            // Links the open container back to its saved view definition; the
            // tool chain (set_browser_layout / compose_view / reopen) keys on it.
            ...(typeof v.viewDefinitionId === "string" ? { viewDefinitionId: v.viewDefinitionId } : {}),
            ...(typeof v.layoutId === "string" ? { layoutId: v.layoutId } : {}),
            ...(Array.isArray(v.slotTabs) ? { slotTabs: v.slotTabs } : {}),
          };
        })
      : [],
    ...(typeof record.activeTabId === "string" ? { activeTabId: record.activeTabId } : {}),
    ...(typeof record.activeViewId === "string" ? { activeViewId: record.activeViewId } : {}),
  };
}
/** evaluate_browser_page 返回值的字节上限；超过拒绝返回并提示缩小表达式。 */
export const EVALUATE_RESULT_MAX_BYTES = 64_000;
export function timingSafeToken(actual: string, expected: string): boolean {
  const left = Buffer.from(actual, "utf8");
  const right = Buffer.from(expected, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
/**
 * The origins the policy should read, given the mode and the session's grants.
 *
 * A session grant is an allow, so it only means something where the list means
 * "these are allowed". In a denylist a grant would have to *remove* an entry to
 * have any effect, which would be a strange thing for a button labelled
 * "allow this time" to do — so the two absolute modes and the denylist ignore
 * grants and the policy stays exactly what the user configured.
 */
export function aiEffectiveOrigins(
  mode: McpSettings["aiMode"],
  listed: readonly string[],
  granted: ReadonlySet<string>,
): string[] {
  if (mode !== "allowlist") return [...listed];
  return [...new Set([...listed, ...granted])];
}
