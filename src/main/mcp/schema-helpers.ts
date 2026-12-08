// JSON Schema 构造器与入参解析纯函数，工具定义共用。
import { ZodError } from "zod";
import type { ElementTarget } from "@core/cdp/inspect";
import { suggestNames } from "@core/util/name-suggestions";
import { EMBEDDED_LAYOUTS } from "@shared/embedded";
import { FLOW_ACTIONS, WAIT_CONDITIONS } from "@shared/flows";
import type { FlowDraft } from "@shared/flows";
import { LOCALE_SETTINGS } from "@shared/locale";
import { NEW_TAB_BACKDROPS } from "@shared/newtab";
import { SEARCH_ENGINES } from "@shared/search";
import { flowDraftSchema } from "@shared/schemas";
import type { ToolDefinition } from "./types";

export const string = (description: string) => ({ type: "string", description });
export const integer = (description: string) => ({ type: "integer", description });
export const boolean = (description: string) => ({ type: "boolean", description });
/**
 * The `confirm` property of every destructive tool.
 *
 * The refusal at call time is explicit; the schema says the same before the call
 * is made, so a client sees the requirement while it is still writing arguments.
 */
export const confirmProp = () => ({
  type: "boolean",
  description: "破坏性操作：必须显式传 true 才会执行，省略或 false 都会被拒绝",
});
/**
 * `fill_browser_login` 失败原因码的中文说明。
 *
 * `reason` 保持原码不变（调用方可能在按它分支），另带一句 `note` 说清下一步。
 * 解析器自己给出的原因（账号或站点没存密码）已经是本地化的人话，不在此列。
 */
export const FILL_LOGIN_NOTES: Record<string, string> = {
  "no-identity":
    "这个标签页不属于任何账号（一次性干净身份，或用户在默认身份里打开的页面），没有可填的凭据。要带着账号的登录状态打开，用 open_browser_tab 传 identityId。",
  "no-password": "该账号没有可用的密码。",
  "cross-origin": "当前页面不是账号所属站点的页面：凭据只填到它自己的站点上。",
  "bad-site": "账号所属站点的地址无法解析，请检查站点配置。",
  "password-field-not-found":
    "页面上没找到密码输入框：可能还不在登录页，或页面尚未加载完。先用 read_browser_page 看页面，或用 wait_browser_condition 等登录表单出现。",
  "fill-failed": "页面没有接受这次填充。先用 read_browser_page 看表单结构。",
};
/**
 * 带账号开页时「登录这一步」的几种状态，以及调用方在该状态下该做什么。
 *
 * 页面在调用方拿到返回值之后还可能被登录流程导航走（未登录时先去登录页）。
 * 不说的话，调用方下一步读到的就是一个自己没要求打开的页面。状态由宿主
 * 判断（见主进程的 `EmbeddedLoginState`），这里只负责把「接下来等什么」说清。
 */
export const LOGIN_STATE_NOTES: Record<string, string> = {
  "signed-in": "账号已登录，页面停在要求的地址上，可以直接操作。",
  "signing-in":
    "账号未登录：正在自动填表并提交，登录后会回到要求的地址。用 wait_browser_condition 的 url 条件等它回来再操作。",
  "login-form":
    "账号未登录：登录表单会被填好但不提交（站点关闭了自动提交）。用 click_browser_element 按下登录，登录后用 navigate_browser_tab 回到要求的地址。",
  unknown:
    "站点没有配置登录检测（或页面不在站点自己的源上），判断不了登录状态；登录表单出现时会被自动填好。",
};
/** 开页返回里的 `login`：宿主给了状态才带。 */
export function loginSummary(
  created: unknown,
): Record<string, never> | { login: { state: string; note?: string } } {
  const state = (created as { login?: unknown } | null)?.login;
  if (typeof state !== "string") return {};
  const note = LOGIN_STATE_NOTES[state];
  return { login: { state, ...(note ? { note } : {}) } };
}
/**
 * The `tabId` property, used by every browser tool.
 *
 * Shared so the sentence a client reads is identical everywhere instead of ten
 * near-copies that each pay for themselves in the injected tool list.
 *
 * The sentence has to carry one distinction the caller cannot otherwise guess:
 * a page the AI opened never becomes "the active page" (it does not take the
 * stage away from the person), so "omit it and you get the active tab" sent
 * every id-less call to the person's page. Omitting means the AI's own latest
 * page; the person's page is reached only by naming it.
 */
export const tabIdProp = () =>
  string(
    "标签页 id。省略＝你最近打开的页面；你没有打开页面时才是用户正在看的页面（要操作它请显式传 list_browser_tabs 里 active 为 true 的 id）",
  );
/**
 * The identity fields shared by `create_identity` and `create_identities`.
 *
 * Same shape on purpose: the single and batch tools take the same properties,
 * so a model that learned one has learned both. Defining them once also keeps
 * the injected list from carrying two near-identical 500-character schemas.
 */
export const identityProps = (): Record<string, unknown> => ({
  name: string("显示名称，例如 管理员 · 主账号"),
  username: string("账号"),
  password: string("密码，写入加密凭据库后不回显"),
  role: string("角色标签，默认 member"),
  color: {
    type: "string",
    enum: ["amber", "teal", "violet", "rose", "blue", "slate"],
    description: "账号色",
  },
  engineId: string("覆盖站点默认引擎"),
  startPath: string("起始路径，默认 /"),
  note: string("备注"),
  credentialFrom: string(
    "引用另一个账号的凭据（跨站点复用）。传了就忽略 password，被引用的账号不能再是引用",
  ),
  extraFields: {
    type: "array",
    description: "该账号专用的额外登录字段，例如每个租户自己的租户名",
    items: object({ label: string("字段名"), value: string("字段值") }, ["label", "value"]),
  },
});
export function object(
  properties: Record<string, unknown>,
  required: string[] = [],
): Record<string, unknown> {
  return { type: "object", properties, required, additionalProperties: false };
}
/** 按 issue 的 path 从原始入参里取回收到的值；字符串直接展示，其余 JSON 化。 */
export function receivedValue(args: unknown, path: (string | number | symbol)[]): string {
  let current: unknown = args;
  for (const key of path) {
    if (current === null || typeof current !== "object") return String(current);
    current = (current as Record<string | number | symbol, unknown>)[key];
  }
  return typeof current === "string" ? current : JSON.stringify(current);
}
/**
 * save_flow 的入参解析。
 *
 * 步骤的 action 与 condition 是枚举，写错时 zod 的原文
 * （"Invalid option: expected one of …"）既不指出第几步也不是业务语言，
 * 和 validateFlow 的「第 N 步（…）…」风格脱节；这两类错误在这里重写成
 * 同一句话式，其余字段的错误保持 zod 原样。
 */
export function parseFlowDraft(args: unknown): FlowDraft {
  try {
    return flowDraftSchema.parse(args);
  } catch (error) {
    if (!(error instanceof ZodError)) throw error;
    const rewritten = error.issues.map((issue): string | undefined => {
      if (issue.code !== "invalid_value") return undefined;
      const [steps, index, field] = issue.path;
      if (steps !== "steps" || typeof index !== "number") return undefined;
      if (field === "action") {
        return `第 ${index + 1} 步（action）只支持 ${FLOW_ACTIONS.join("/")}，收到 ${receivedValue(args, issue.path)}`;
      }
      if (field === "condition") {
        return `第 ${index + 1} 步（condition）只支持 ${WAIT_CONDITIONS.join("/")}，收到 ${receivedValue(args, issue.path)}`;
      }
      return undefined;
    });
    if (!rewritten.some((message) => message !== undefined)) throw error;
    throw new Error(
      error.issues.map((issue, position) => rewritten[position] ?? issue.message).join("；"),
    );
  }
}
/**
 * How a tool names the element it acts on.
 *
 * `selector` is a CSS path and stays supported for callers that already have
 * one, but it is the wrong default for pages built from component libraries: the
 * snapshot can only express those as long `:nth-of-type` chains, and one extra
 * conditional field breaks the chain. A person reads the label next to a field
 * or the text on a button, so the tools accept the same thing.
 */
export const targetProps = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  selector: string("CSS 选择器。页面结构一变就可能失效；能用 label 时优先用 label"),
  label: string("表单字段旁的标签文字，例如「用户名」。按它找到对应的输入框"),
  role: {
    type: "string",
    description: "ARIA role，例如 button / combobox / textbox，用于在同名元素中收窄",
  },
  exact: { type: "boolean", description: "要求文字完全相等，默认按前缀/包含匹配" },
  ...extra,
});
/**
 * 句柄参数对：动作工具在定位字段之外（或取而代之）接受的两个可选字段。
 *
 * `handle` 指向 find_browser_element 登记的定位描述符，页面重渲染后仍指向同一
 * 逻辑元素；`nth` 在定位命中多个时取第几个。两者都进 targetFrom，互斥校验也在
 * 那里做——五个工具共用同一条规则，不会各说各话。
 */
export const handleProps = (): Record<string, unknown> => ({
  handle: string("find_browser_element 返回的句柄 id；与 selector/label/text/role 二选一"),
  nth: integer("定位命中多个时取第几个（0 起，负数从尾数）；配合句柄时对句柄的定位生效"),
});
/**
 * Settings an MCP client may change.
 *
 * A closed whitelist rather than a blacklist: a setting added to `AppSettings`
 * later must be opted in here, so it can never become AI-writable by accident.
 *
 * Deliberately absent, and not accidentally:
 * - every key of `McpSettings` (`enabled`, `port`, `token`, `allowWrite`,
 *   `allowRun`, `allowDelete`, `aiMode`, `aiOrigins`). Letting a tool edit the
 *   endpoint's own permissions is self-elevation: one call turns `allowDelete` on,
 *   the next call deletes the workspace. The person decides those in Settings.
 * - credentials and vault state. MCP is write-only for secrets and has no
 *   read-back; a settings tool that could touch them would be that hole by
 *   another name.
 * - UI bookkeeping (`guideVersion`, `lastView` / `lastSiteId` /
 *   `dismissedUpdateVersion`). Harmless, but not a stable contract an AI should
 *   depend on.
 */
export const WRITABLE_SETTINGS = [
  "theme",
  "locale",
  "layout",
  "defaultEngineId",
  "autoFillOnLaunch",
  "autoSubmitLogin",
  "browserZoom",
  "searchEngineId",
  "newTabBackground",
  "newTabBookmarks",
  "restoreLastView",
  "overlayEnabled",
  "focusLabelEnabled",
  "launchIntervalMs",
  "headlessCheckUa",
  "closeToTray",
  "autoCheckUpdates",
  "proxyMode",
  "proxyUrl",
  "proxyBypass",
] as const;
/**
 * Schema properties for `update_settings`.
 *
 * Spelled out rather than derived from `settingsPatchSchema`: the wire schema is
 * what a model reads, and `additionalProperties: true` is what lets a
 * non-whitelisted key reach the tool so it can answer "not allowed, here is the
 * list" instead of a client-side schema error.
 */
export const writableSettingsProps = (): Record<string, unknown> => ({
  theme: { type: "string", enum: ["dark", "light", "system"], description: "界面主题" },
  locale: { type: "string", enum: [...LOCALE_SETTINGS], description: "界面语言" },
  // 取值范围写在描述里：调用方没法从别处查到一个设置项接受什么，
  // 猜错的后果是静默落回默认值，而不是一句报错。
  layout: string(
    `外部启动（launch_external_browser）多个账号时的窗口布局：${EMBEDDED_LAYOUTS.join(" / ")}（free 与 1x1 等价），或 list_layouts 里自定义预设的 id。只管外部浏览器窗口，内置浏览器不受它影响`,
  ),
  defaultEngineId: string(
    "外部启动时默认使用的浏览器引擎 id，可选值用 list_browser_engines 查；省略则自动选择",
  ),
  autoFillOnLaunch: { type: "boolean", description: "启动后自动填充已保存的账号密码" },
  autoSubmitLogin: { type: "boolean", description: "填充后自动提交登录表单（站点可覆盖）" },
  browserZoom: integer("内置浏览器默认缩放百分比，50–200"),
  searchEngineId: {
    type: "string",
    description: `新标签页搜索与地址栏兜底使用的搜索引擎 id：内置 ${SEARCH_ENGINES.map((engine) => engine.id).join(" / ")}，或用户自己添加的搜索引擎 id`,
  },
  newTabBackground: {
    type: "string",
    enum: NEW_TAB_BACKDROPS.map((backdrop) => backdrop.id),
    description: "新标签页背景预设",
  },
  newTabBookmarks: { type: "boolean", description: "新标签页是否显示书签栏" },
  restoreLastView: { type: "boolean", description: "启动时恢复上次启动的视图" },
  overlayEnabled: { type: "boolean", description: "是否显示置顶的浏览器切换浮层" },
  focusLabelEnabled: { type: "boolean", description: "切换窗口后短暂显示账号名" },
  launchIntervalMs: integer("连续启动多个浏览器窗口时，相邻两次之间的等待毫秒数，0–5000"),
  headlessCheckUa: {
    type: "string",
    enum: ["desktop", "headless"],
    description: "不显示窗口做登录状态检测时使用的 UA",
  },
  closeToTray: { type: "boolean", description: "关闭窗口时最小化到托盘而不是退出" },
  autoCheckUpdates: { type: "boolean", description: "自动检查更新" },
  proxyMode: { type: "string", enum: ["system", "off", "manual"], description: "代理模式" },
  proxyUrl: string("代理地址，例如 http://127.0.0.1:7890；仅 manual 模式生效"),
  proxyBypass: string("跳过代理的主机列表（逗号分隔）"),
});
/**
 * Builds a target from prefixed keys, for tools that take two of them.
 *
 * drag needs a start and an end, so its arguments cannot be the unprefixed
 * selector / text that every other tool uses. Rather than teach targetFrom about
 * every multi-target tool, this reads the prefixed pair and produces the same
 * shape.
 */
export function prefixedTarget(
  args: Record<string, unknown>,
  prefix: "from" | "to",
  what: string,
): ElementTarget {
  const selectorKey = prefix + "Selector";
  const textKey = prefix + "Text";
  const selector = typeof args[selectorKey] === "string" ? (args[selectorKey] as string).trim() : "";
  const text = typeof args[textKey] === "string" ? (args[textKey] as string).trim() : "";
  if (!selector && !text) throw new Error(what + "需要 " + selectorKey + " 或 " + textKey);
  return {
    ...(selector ? { selector } : {}),
    ...(text ? { text } : {}),
  };
}
/**
 * Builds the element target from tool arguments, rejecting an empty one.
 *
 * `withText` picks which argument carries the element's text: the action tools
 * call it `text`; `wait_browser_condition` and `screenshot_browser_tab` call it
 * `elementText`, because on those `text` is a shorthand for the value to wait
 * for / is not declared at all. The refusal names the field this tool actually
 * takes — pointing a wait at `text` sent the caller straight into a second
 * refusal for an undeclared argument.
 */
export function targetFrom(args: Record<string, unknown>, options: { withText: boolean }): ElementTarget {
  const textKey = options.withText ? "text" : "elementText";
  const text = args[textKey];
  const selector = typeof args["selector"] === "string" ? args["selector"].trim() : "";
  const label = typeof args["label"] === "string" ? args["label"].trim() : "";
  const buttonText = typeof text === "string" ? text.trim() : "";
  const role = typeof args["role"] === "string" ? args["role"].trim() : "";
  const handle = typeof args["handle"] === "string" ? args["handle"].trim() : "";
  const nth = targetNth(args);
  /*
   * handle 与定位字段互斥，二选一。混用几乎必然是调用方没想清楚要哪条路：
   * 句柄复用 find_browser_element 的登记，定位字段重新定位——同一调用里两者
   * 并存时结果取决于解析顺序，这种歧义在入口就拒绝。
   */
  if (handle) {
    if (selector || label || buttonText || role) {
      throw new Error("handle 与 selector/label/text/role 只能给一个：句柄用于复用 find_browser_element 的结果，定位字段用于直接定位");
    }
    return { handle, ...(nth !== undefined ? { nth } : {}) };
  }
  if (!selector && !label && !buttonText && !role) {
    throw new Error(
      `需要 selector、label、${textKey} 或 role 之一来定位元素，或传 handle 复用 find_browser_element 的句柄`,
    );
  }
  return {
    ...(selector ? { selector } : {}),
    ...(label ? { label } : {}),
    ...(buttonText ? { text: buttonText } : {}),
    ...(role ? { role } : {}),
    ...(args["exact"] === true ? { exact: true } : {}),
    ...(nth !== undefined ? { nth } : {}),
  };
}
/** Reads the optional `nth` argument: any finite integer counts, even negatives. */
export function targetNth(args: Record<string, unknown>): number | undefined {
  const value = args["nth"];
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.trunc(value);
}
/**
 * `text` 是 `fullKey` 的简写：把它落到完整字段上，两者同时给了非空值就拒绝。
 *
 * 其余每个定位工具都用 `text` 指元素上的文字，调用方凭习惯把 `text` 传给
 * `wait_browser_condition` / `screenshot_browser_tab` 时，不该撞上「该工具没有这个参数」。
 * 简写与完整字段各说各的才是歧义，所以并存时在入口就拒。
 */
export function withTextShorthand(
  args: Record<string, unknown>,
  fullKey: "elementText" | "expect",
): Record<string, unknown> {
  const shorthand = typeof args["text"] === "string" ? args["text"].trim() : "";
  if (!shorthand) return args;
  const full = typeof args[fullKey] === "string" ? (args[fullKey] as string).trim() : "";
  if (full) throw new Error(`text 与 ${fullKey} 只能给一个：text 是 ${fullKey} 的简写`);
  return { ...args, [fullKey]: shorthand };
}
/**
 * 收窄字段只属于 find_browser_element：动作工具的定位不吃它们（要精确就先 find
 * 再用 handle），把 `hasText` 传给 click 这类调用是张冠李戴的典型，报错时点名
 * 去处比一句「未知参数」更能直接纠正。
 */
export const FIND_ONLY_FIELDS = new Set(["hasText", "hasNotText", "visible"]);
/**
 * 「未声明的参数」的报错：逐个点名，能猜到想传哪个时直接给出来。
 *
 * `suggestions` 是参数名 → 它最可能想要的几个规范名。差一个字母的名字
 * （`name` 对 `names`）只说「没有这个参数」，调用方还得回去翻一遍 schema。
 */
export function unknownArgumentsMessage(
  unknown: string[],
  suggestions: ReadonlyMap<string, readonly string[]> = new Map(),
): string {
  const listed = unknown.map((key) => {
    // 专属解释优先于相似建议：`hasText` 与 `text` 只差三个字母，但它真正该去的地方是 find。
    if (FIND_ONLY_FIELDS.has(key)) {
      return `${key}（该字段属于 find_browser_element 的收窄字段，这个工具不接受；要精确定位请先 find 再传 handle）`;
    }
    const close = suggestions.get(key) ?? [];
    return close.length > 0
      ? `${key}（该工具没有这个参数；你是不是想传 ${close.join(" / ")}）`
      : `${key}（该工具没有这个参数）`;
  });
  return `未知参数：${listed.join("、")}`;
}
/** 名字没对上时的建议：最相近的在前，最多三个。 */
export function suggestionsFor(names: readonly string[], declared: readonly string[]): Map<string, string[]> {
  const close = new Map<string, string[]>();
  for (const name of names) {
    const found = suggestNames(name, declared);
    if (found.length > 0) close.set(name, found);
  }
  return close;
}
/**
 * 把别名换成规范名，返回新的参数对象与「别名和规范名冲突」的错误。
 *
 * 不改调用方传进来的对象：审计日志要留原话时还有它可用。
 */
export function canonicalArguments(
  tool: ToolDefinition,
  args: Record<string, unknown>,
): { args: Record<string, unknown>; conflict?: string } {
  const aliases = tool.argumentAliases;
  if (!aliases) return { args };
  const out: Record<string, unknown> = {};
  let conflict: string | undefined;
  for (const [key, value] of Object.entries(args)) {
    const canonical = aliases[key];
    if (!canonical) {
      out[key] = value;
      continue;
    }
    // 与规范名同给：两个都有值才算冲突，空串与 null 不算「给了」。
    const existing = args[canonical];
    const given = (item: unknown) =>
      item !== undefined && item !== null && !(typeof item === "string" && item.trim() === "");
    if (given(existing) && given(value)) {
      conflict ??= `${key} 是 ${canonical} 的别名，两个都给且都有值：只传 ${canonical}`;
      continue;
    }
    if (!given(out[canonical])) out[canonical] = value;
  }
  return conflict ? { args: out, conflict } : { args: out };
}
/**
 * 改过名的工具：旧名字 → 规范名。
 *
 * 旧名字不再对外广播——每个会话都为工具列表里的每一项付费，一个别名重复出现
 * 只会让模型在两个名字之间无所适从。但已经按旧名字配好的客户端、提示词和
 * 脚本照常能用：调用旧名字等于调用规范名字，档位与闸门也跟着规范名字走。
 */
export const LEGACY_TOOL_NAMES: ReadonlyArray<{ name: string; canonical: string }> = [
  { name: "export_accounts", canonical: "export_identities" },
  { name: "import_accounts", canonical: "import_identities" },
  { name: "preview_accounts", canonical: "preview_identities" },
  { name: "detach_identity_reference", canonical: "detach_identity_credentials" },
  { name: "check_auth", canonical: "check_identity_auth" },
  { name: "stop_instance", canonical: "stop_external_browser" },
  { name: "stop_all", canonical: "stop_all_external_browsers" },
  { name: "set_tab_page", canonical: "activate_browser_tab" },
  { name: "wait_browser", canonical: "wait_browser_condition" },
  { name: "check_element_visible", canonical: "check_browser_element_visible" },
  { name: "set_view_layout", canonical: "update_view" },
];
/**
 * Builds a find locator: a base field (selector / label / text / role) plus the
 * narrowing fields.
 *
 * Narrowing alone has no candidate pool to filter — `hasText` narrows *within*
 * what a base field matched — so a call without any base field is refused here,
 * with the reason, instead of surfacing later as a confusing page-side timeout.
 */
export function findLocatorFrom(args: Record<string, unknown>): ElementTarget {
  const selector = typeof args["selector"] === "string" ? args["selector"].trim() : "";
  const label = typeof args["label"] === "string" ? args["label"].trim() : "";
  const text = typeof args["text"] === "string" ? args["text"].trim() : "";
  const role = typeof args["role"] === "string" ? args["role"].trim() : "";
  if (!selector && !label && !text && !role) {
    throw new Error("需要 selector、label、text 或 role 之一来定位元素（收窄字段只能配合定位字段使用）");
  }
  const hasText = typeof args["hasText"] === "string" ? args["hasText"] : "";
  const hasNotText = typeof args["hasNotText"] === "string" ? args["hasNotText"] : "";
  const nth = targetNth(args);
  return {
    ...(selector ? { selector } : {}),
    ...(label ? { label } : {}),
    ...(text ? { text } : {}),
    ...(role ? { role } : {}),
    ...(args["exact"] === true ? { exact: true } : {}),
    ...(hasText ? { hasText } : {}),
    ...(hasNotText ? { hasNotText } : {}),
    ...(typeof args["visible"] === "boolean" ? { visible: args["visible"] } : {}),
    ...(nth !== undefined ? { nth } : {}),
  };
}

/**
 * The compatibility aliases for renamed tools, derived from the canonical ones.
 *
 * Each alias is callable but not advertised (`hidden`), carries the canonical
 * tool's kind, page targets and result formatter, and hands the call over.
 */
export function legacyAliases(
current: ToolDefinition[],
runNamed: (name: string, args: Record<string, unknown>) => unknown | Promise<unknown>,
): ToolDefinition[] {
  const byName = new Map(current.map((tool) => [tool.name, tool]));
  return LEGACY_TOOL_NAMES.flatMap((legacy) => {
    const canonical = byName.get(legacy.canonical);
    if (!canonical) return [];
    return [
      {
        name: legacy.name,
        description: `兼容别名，等同 ${legacy.canonical}。`,
        kind: canonical.kind,
        inputSchema: canonical.inputSchema,
        // 旧工具名要配得上旧参数名。按改动前的写法整句照抄的调用，用的是
        // 旧名字加旧参数（`set_tab_page` 配 `pageId`）；别名表不带过来，
        // 入口校验只认规范名，这句调用就被它自己的兼容路径拒掉。
        ...(canonical.argumentAliases ? { argumentAliases: canonical.argumentAliases } : {}),
        ...(canonical.normalizeArguments ? { normalizeArguments: canonical.normalizeArguments } : {}),
        ...(canonical.inputTarget ? { inputTarget: canonical.inputTarget } : {}),
        ...(canonical.pageTarget ? { pageTarget: canonical.pageTarget } : {}),
        ...(canonical.recordsPageAction ? { recordsPageAction: true } : {}),
        ...(canonical.content ? { content: canonical.content } : {}),
        hidden: true,
        run: (args: Record<string, unknown>) => runNamed(legacy.canonical, args),
      },
    ];
  });
}

/**
 * 组装工具面：各业务域的工厂模块提供工具定义，本类补上兼容别名。
 */
