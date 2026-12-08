/**
 * Flows: a reusable, site-scoped sequence of UI steps.
 *
 * The AI figures out how to do something once (create a tenant, invite a user,
 * flip a feature flag), saves the sequence here, and the next session runs it in
 * one call instead of rediscovering the page.
 *
 * **动作层是步骤，编排层才是脚本。** 两者是分开的两件事：
 *
 * 1. 每个动作都走 `Input.dispatch*` 这条真实输入管线，这是「点击真的生效了」
 *    有意义的原因。第一稿曾把整个流程设计成一段在页面里求值的 JS，被否掉：
 *    合成事件触发不了框架处理器，那等于多出一条更弱的执行路径。
 * 2. 编排（循环、条件、从读到的值推导下一步）曾经只能靠把步骤铺平来表达，
 *    后来以 `script` 步骤放开：脚本在 `node:vm` 里跑，能调用的只有动作原语，
 *    **能力边界 = 工具集合**——脚本做不了任何「直接一步步排」做不到的事，
 *    也没有 require/process/网络/凭据。执行器见
 *    `src/main/embedded/flow-script.ts`。
 * 3. 声明式步骤人能读、能改、能重排；script 步骤是编排者的工具，出现在
 *    流程里时也应当一眼看出它编排了哪几个原语。
 *
 * **动作集要与封装动作对齐。** 每个已在 `BrowserManager` 上封装的页面动作都有
 * 一个同名的流程步骤；没有步骤的动作，写流程的人只能退到 `cdp` 或 `script`，
 * 而那正是可读性最差、也最容易绕过命中回读与弹窗处理的两条路。新增封装动作时
 * 一并在这里登记，`FLOW_ACTION_GROUPS` 是 UI 的分组顺序。
 */

/**
 * `network-idle` joins the DOM conditions because a step is written as intent:
 * "wait until the save finished" is a request-activity fact, and the model
 * should not have to know which module answers it. `load` and `response` are
 * the same kind of fact — `load` about the document's lifecycle, `response`
 * about one specific request having come back.
 */
export const WAIT_CONDITIONS = [
  "visible",
  "hidden",
  "text",
  "url",
  "value",
  "network-idle",
  "load",
  "response",
] as const;
export type WaitCondition = (typeof WAIT_CONDITIONS)[number];

/**
 * `cdp` is the escape hatch, and it is the only action that runs a command
 * nobody wrapped.
 *
 * Everything else here goes through an input pipeline or a purpose-built
 * helper, which is what makes "the page saw a real click" true. A raw command
 * can bypass that, so it is gated by a tier list (`core/cdp/flow-whitelist.ts`)
 * and meant for the cases the wrappers genuinely cannot express — setting a file
 * input, answering a dialog. Using it more than twice in one flow is the signal
 * that an action is missing from the wrappers.
 *
 * Order is load-bearing in one place only: `navigate` stays first and the
 * original eight stay in their original order, because the zod refusal message
 * is asserted as `只支持 navigate/fill/…`. New actions are appended in the
 * groups they belong to, and `FLOW_ACTION_GROUPS` must cover this list exactly
 * (a test pins that).
 */
export const FLOW_ACTIONS = [
  // 最初的动作集
  "navigate",
  "fill",
  "click",
  "select",
  "press",
  "login",
  "wait",
  "read",
  // 交互补充
  "type",
  "hover",
  "scroll",
  "check",
  "drag",
  "setFiles",
  "dialog",
  // 导航补充
  "back",
  "forward",
  "reload",
  // 读取补充
  "readAttr",
  "readConsole",
  "readRequests",
  "snapshot",
  "screenshot",
  "evaluate",
  // 环境模拟
  "viewport",
  "device",
  "emulation",
  // 编排与逃生口
  "script",
  "cdp",
] as const;
export type FlowAction = (typeof FLOW_ACTIONS)[number];

/**
 * 动作在界面上的分组与顺序。
 *
 * 29 个动作平铺成一个下拉已经不好找了；分组同时也是「这类动作用在哪一步」的
 * 提示——导航类在开头、读取类在中间、环境类通常在准备阶段。分组只决定展示，
 * 不影响执行：流程里的步骤顺序仍然由作者排。
 */
export const FLOW_ACTION_GROUPS = [
  { id: "navigate", actions: ["navigate", "back", "forward", "reload"] },
  {
    id: "interact",
    actions: [
      "click",
      "fill",
      "type",
      "select",
      "press",
      "hover",
      "scroll",
      "check",
      "drag",
      "setFiles",
      "dialog",
    ],
  },
  {
    id: "read",
    actions: [
      "read",
      "readAttr",
      "readConsole",
      "readRequests",
      "snapshot",
      "screenshot",
      "evaluate",
    ],
  },
  { id: "orchestrate", actions: ["wait", "login", "script"] },
  { id: "env", actions: ["viewport", "device", "emulation"] },
  { id: "raw", actions: ["cdp"] },
] as const;
export type FlowActionGroupId = (typeof FLOW_ACTION_GROUPS)[number]["id"];

/**
 * script 步骤的脚本长度上限。
 *
 * 编排脚本只需要循环与条件，写不到一万字符；上限挡的是把整个抓取逻辑塞进
 * 一个步骤。schema 层用同一个常量，两边不会各说各话。
 */
export const FLOW_SCRIPT_MAX_CHARS = 10_000;

/** Keys the page inspector understands when a step needs a target. */
export interface FlowTarget {
  selector?: string;
  label?: string;
  text?: string;
  role?: string;
  exact?: boolean;
  /**
   * 匹配多个时取第几个（0 起，负数从尾数）。
   *
   * 流程刻意不支持跨步骤复用的元素句柄：句柄会在导航或重渲染后失效，而流程
   * 是一串可能隔几秒才走到的步骤，「第 3 步拿到的句柄第 7 步还能用吗」是一个
   * 作者无法预测的隐性状态。按序号取是同一类需求的静态表达。
   */
  nth?: number;
}

export interface FlowStep extends FlowTarget {
  action: FlowAction;
  /** Shown in the UI and to the AI instead of re-deriving one from the fields. */
  note?: string;
  /**
   * 文本载荷，含义随动作变化：`fill` / `type` 的输入内容、`setFiles` 的文件
   * 路径（一行一个）、`dialog` 的 prompt 输入、`evaluate` 的页面内表达式、
   * `readAttr` 的属性名（逗号分隔）、`readRequests` 的 URL 过滤、`device` 的
   * 预设名、`emulation` 的环境 JSON、`script` 的脚本本体。
   */
  value?: string;
  /** Absolute http(s) address, or a path resolved against the flow's site. */
  url?: string;
  /** Option text for a `select` step. */
  option?: string;
  /**
   * Key for a `press` step: a name from `FLOW_KEYS`, or a chord such as
   * `Control+a` (modifiers first, main key last).
   */
  key?: string;
  /** Condition for `wait`. */
  condition?: WaitCondition;
  /** Text compared by a `wait` step. */
  expect?: string;
  /** Exact HTTP status a `wait response` step requires. */
  status?: number;
  /** Milliseconds for `wait`; defaults to 5000. For `script`, the whole body's budget. */
  timeoutMs?: number;
  /** A `wait` that is allowed to time out without failing the flow. */
  optional?: boolean;
  /** Variable name a `read` / `script` / read-family step stores its result under. */
  as?: string;
  /** Wheel distance for `scroll`; a positive `deltaY` scrolls down. */
  deltaX?: number;
  deltaY?: number;
  /** Target state for `check`; absent means "tick it". */
  checked?: boolean;
  /** `drag` start point, named like the tool's `fromSelector` / `fromText`. */
  fromSelector?: string;
  fromText?: string;
  /** `drag` end point, named like the tool's `toSelector` / `toText`. */
  toSelector?: string;
  toText?: string;
  /**
   * Answer for a `dialog` step.
   *
   * Required rather than defaulting to `true`: answering a confirm is exactly the
   * kind of irreversible choice a missing field must not decide on its own.
   */
  accept?: boolean;
  /** `reload` with the HTTP cache bypassed (Ctrl+Shift+R). */
  ignoreCache?: boolean;
  /** `viewport` size in CSS pixels; both absent means "back to fit the cell". */
  width?: number;
  height?: number;
  /** `type` presses Enter afterwards. */
  submit?: boolean;
  /**
   * CDP method name for a `cdp` step, e.g. `DOM.setFileInputFiles`.
   *
   * Checked against the tier list at run time, not at save time: the setting
   * that unlocks the optional tier can change between the two, and a flow saved
   * while it was on must still fail honestly when it is off.
   */
  method?: string;
  /** Parameters passed through verbatim. Not interpolated into numbers. */
  params?: Record<string, unknown>;
}

export interface FlowParam {
  /** Identifier used in `{{name}}`. */
  name: string;
  /** What the field means, shown when a person runs the flow. */
  label: string;
  required?: boolean;
  /** Masked in the audit log and rendered as a password input. */
  secret?: boolean;
  default?: string;
  description?: string;
}

export interface Flow {
  id: string;
  siteId: string;
  name: string;
  description: string;
  params: FlowParam[];
  steps: FlowStep[];
  createdAt: string;
  updatedAt: string;
}

export interface FlowDraft {
  id?: string;
  siteId: string;
  name: string;
  description?: string;
  params?: FlowParam[];
  steps: FlowStep[];
}

const PRESS_KEYS = [
  "Enter",
  "Escape",
  "Tab",
  "Backspace",
  "Delete",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  " ",
] as const;

export const FLOW_KEYS = PRESS_KEYS;

/** 修饰键名，与 `BrowserManager.pressKeys` 接受的写法一致（含常用别名）。 */
const MODIFIER_NAMES = new Set(["alt", "control", "ctrl", "meta", "cmd", "shift", "option"]);

/**
 * Whether a `press` step can dispatch this key.
 *
 * Two shapes: a name from `FLOW_KEYS`, or a chord written `Modifier+…+key` whose
 * modifiers are Alt / Control / Shift / Meta (aliases ctrl, cmd, option) and
 * whose main key is another `FLOW_KEYS` name or a single character. The space
 * key is checked before trimming, because trimming turns it into an empty
 * string and a chord splitter would drop it.
 */
export function isValidPressKey(key: string): boolean {
  if (key === " ") return true;
  const parts = key
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return false;
  if (parts.length === 1) return (FLOW_KEYS as readonly string[]).includes(parts[0] as string);
  const main = parts[parts.length - 1] as string;
  const modifiers = parts.slice(0, -1);
  if (!modifiers.every((name) => MODIFIER_NAMES.has(name.toLowerCase()))) return false;
  return (FLOW_KEYS as readonly string[]).includes(main) || main.length === 1;
}

/**
 * Fields that may carry `{{variable}}`.
 *
 * Kept as one exported list because two places must agree: the run-time
 * substitution and the save-time scan for undeclared names. When they drifted,
 * a typo in a field the scan did not read was accepted at save time and then
 * failed halfway through a run.
 */
export const FLOW_TEXT_FIELDS = [
  "value",
  "url",
  "option",
  "expect",
  "label",
  "text",
  "selector",
  "fromSelector",
  "fromText",
  "toSelector",
  "toText",
] as const;

/** One line describing a step, for the list in the UI and for tool output. */
export interface StepSummary {
  action: FlowAction;
  target: string;
  detail?: string;
}

/**
 * How long a flow may run before the executor gives up, when the caller says
 * nothing.
 *
 * The default stays at two minutes because that covers the ordinary
 * create-an-account flow. It is no longer a *ceiling*: a flow that uploads a
 * large file or imports a batch legitimately runs longer, and the old hardcoded
 * value made those fail while the work carried on in the background — the caller
 * got a timeout for something that had actually succeeded.
 */
export const FLOW_TIMEOUT_DEFAULT_MS = 120_000;

/**
 * The longest a caller may ask for.
 *
 * Ten minutes: past this a flow is a batch job, and a tool call that blocks for
 * that long is the wrong shape — the caller should chunk it or watch with
 * `wait_browser_condition`. Bounded rather than unbounded so a typo in `timeoutMs` cannot
 * hold a tab for an hour.
 */
export const FLOW_TIMEOUT_MAX_MS = 600_000;

/** Clamps a caller's request into the supported range. */
export function clampFlowTimeout(requested: unknown): number {
  const value = Number(requested);
  if (!Number.isFinite(value) || value <= 0) return FLOW_TIMEOUT_DEFAULT_MS;
  return Math.min(Math.max(Math.trunc(value), 1_000), FLOW_TIMEOUT_MAX_MS);
}

/** One step's outcome, as reported back to the UI and to an AI caller. */
export interface FlowStepResult {
  index: number;
  action: FlowAction;
  ok: boolean;
  /** Details such as the matched option or the value a `read` captured. */
  detail?: string;
  /** True when a failure was allowed and the run continued. */
  optional?: boolean;
}

export interface FlowRunResult {
  ok: boolean;
  /** Index of the step that stopped the run, when `ok` is false. */
  failedAt?: number;
  reason?: string;
  steps: FlowStepResult[];
  /** Variables captured by `read` steps, so an AI can reuse them (e.g. a new id). */
  vars?: Record<string, string>;
  /**
   * Every raw CDP command the run issued, in order.
   *
   * Present only when a `cdp` step ran. The count is the useful part: more than
   * two almost always means an action is missing from the wrappers, and `note`
   * says so rather than leaving the caller to notice.
   */
  rawCdp?: string[];
  /** A one-line remark about the run as a whole; currently only that count. */
  note?: string;
}
