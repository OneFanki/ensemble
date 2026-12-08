export interface ElementTarget {
  selector?: string;
  /** Text of the visible label next to a form field ("用户名"). */
  label?: string;
  /** Text of a button, link or other interactive element ("创建租户"). */
  text?: string;
  /** ARIA role, used to disambiguate ("button", "combobox"). */
  role?: string;
  /** Require an exact match instead of a prefix / substring match. */
  exact?: boolean;
  /**
   * 收窄字段：元素自身可见文本包含该子串。
   *
   * 与 `text` 不同，`text` 参与打分排名，`hasText` 是硬过滤——过滤后剩下的每个
   * 都算命中。比较先做空白归一再转小写，所以「B」也能排掉「b」。
   */
  hasText?: string;
  /** 收窄字段：元素自身可见文本不包含该子串。 */
  hasNotText?: string;
  /** 收窄字段：true 只留可见元素，false 只留不可见元素。 */
  visible?: boolean;
  /**
   * 匹配多个时取第几个。0 起，负数从尾数（-1 是最后一个）。
   *
   * 不给时单目标解析取排名第一的（与历史行为一致）；句柄路径不给 nth 会按
   * 「登记/上次命中的文本特征」对齐，对不齐才报「匹配 N 个」。
   */
  nth?: number;
  /**
   * `find_browser_element` 登记的句柄 id。
   *
   * 只在 main 层被解释（查该标签页的句柄表，换出存储的定位描述符），页内脚本
   * 从不读这个字段。与 selector / label / text / role 互斥。
   */
  handle?: string;
}

/** Shorthand: a bare string is a CSS selector. */
export type TargetInput = string | ElementTarget;

/** One entry of a find preview: what the caller needs to pick between matches. */
export interface ElementMatch {
  tag: string;
  /** 元素可见文本，截断到 80 字符；也是句柄特征对齐用的那一串。 */
  text: string;
  visible: boolean;
  rect: { x: number; y: number; width: number; height: number };
}

/**
 * 一次收窄定位的完整结果。
 *
 * `ok: false` 时 `reason` 说明为什么没有选出唯一元素——找不到、多个且无法决定、
 * nth 越界或选择器无效。调用方（main 层）把这些 reason 映射成面向模型的报错
 * （见本文件的 `locatorErrorText`），页内脚本只报告事实。
 */
export interface LocatorMatches {
  ok: boolean;
  reason?: "not-found" | "ambiguous" | "nth-out-of-range" | "invalid-selector" | "no-target";
  /** 应用收窄字段之后的匹配总数。 */
  count: number;
  /** 实际选中的匹配下标（ok: true 时存在）。 */
  index?: number;
  matchedBy?: string;
  /** 全部匹配的预览（上限 50 条；count 仍是真实总数）。 */
  matches: ElementMatch[];
  /** 选中的那一条，省得调用方再按 index 查一次。 */
  picked?: ElementMatch;
}

export interface FindLocatorOptions {
  /**
   * 使用句柄时的对齐特征：登记或上次命中时选中元素的文本。在当前匹配里恰好
   * 只有一个的文本与之相同时选它——重渲染换掉 DOM 节点、打乱顺序之后，
   * 「同一定位 + 同一文本」仍然指向同一逻辑元素。
   */
  trait?: string;
  /** 显式取第几个（0 起，负数从尾数）；给了一定按位置取，覆盖 trait。 */
  nth?: number;
  /**
   * 登记模式：只要有一个匹配就按 nth（默认 0）定位，不做多匹配判定。
   * find 工具要允许「先看到有 N 个」再决定收窄，所以登记时不因多匹配报错。
   */
  first?: boolean;
}

export interface DomSnapshotNode {
  role: string;
  name: string;
  tag: string;
  selector: string;
  /**
   * Text of the label a person would read next to this control. Filled for form
   * fields even when the control has no accessible name of its own (a component
   * library's selection box shows the chosen value, not its field label).
   */
  field?: string;
  bounds: { x: number; y: number; width: number; height: number };
  /**
   * Index of the nearest reported ancestor in `nodes`, or absent for a root.
   *
   * The list stays flat because every consumer already treats it as a list, and
   * a nested tree would double the payload on pages that are mostly text. What
   * was missing is *enough* structure to answer "which dialog is this button
   * in": a parent index gets that for one integer, and a caller that does not
   * care can ignore it.
   *
   * It points at the nearest ancestor that survived the same filter (visible,
   * interactive / heading / text leaf), not necessarily the DOM parent: the
   * skipped levels carry no information the model can use.
   */
  parent?: number;
  /** Distance from the nearest reported root; 0 for a top-level node. */
  depth?: number;
}

export interface DomSnapshot {
  url: string;
  title: string;
  viewport: { width: number; height: number };
  nodes: DomSnapshotNode[];
  /** Total visible elements considered before the cap was applied. */
  total: number;
  truncated: boolean;
}

export interface ElementPoint {
  ok: boolean;
  reason?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  tag?: string;
  text?: string;
  /** Selector of the element that was actually resolved. */
  selector?: string;
  matchedBy?: string;
  /**
   * 收窄后的匹配总数。直连动作取排名第一的元素不变，但上层据此在 count > 1 时
   * 附一条非致命 warning（「匹配 N 个，已操作第 1 个」）。
   */
  matchCount?: number;
}

export interface VisibilityProbe {
  exists: boolean;
  visible: boolean;
  reason?: string;
  bounds?: { x: number; y: number; width: number; height: number };
  selector?: string;
  name?: string;
}

/**
 * What a `wait` can wait for.
 *
 * `network-idle` and `response` are the odd ones out: the first five are
 * page-DOM facts, and these two are facts about the page's request activity,
 * read from the collector in `page-log.ts`. `load` stays here because it is a
 * DOM fact (`document.readyState`), just one about the document's lifecycle
 * rather than its content. They are all in one list because callers pick a wait
 * by intent — "until this settled" — not by which internal module answers it.
 */
export type WaitCondition =
  | "visible"
  | "hidden"
  | "text"
  | "url"
  | "value"
  | "network-idle"
  | "load"
  | "response";

export interface WaitResult {
  ok: boolean;
  waitedMs: number;
  timedOut?: boolean;
  /**
   * Which deadline ran out, when one did.
   *
   * `"page"` means the in-page poll loop reached its own deadline and reports
   * the real reason in `reason` (`url-mismatch`, `text-absent`, …) — the
   * condition genuinely did not hold. `"bridge"` means the page never answered
   * at all before this side gave up, which is a different diagnosis: the page is
   * throttled, frozen or stuck, and retrying with the same condition will
   * probably behave the same way.
   *
   * The two were indistinguishable before — both arrived as `evaluate-timeout`,
   * and a caller could not tell "the toast never appeared" from "the tab stopped
   * responding".
   */
  timedOutAt?: "page" | "bridge";
  reason?: string;
  /**
   * What was matched, for the caller's log: the URL for `url`, the readyState
   * (`"complete"`) for `load`, the match reason for element conditions — so the
   * caller can tell which condition released the wait.
   */
  matched?: string;
}

/** Serialises a target into the page script without letting it inject code. */
export function targetSource(target: TargetInput): string {
  return JSON.stringify(typeof target === "string" ? { selector: target } : target);
}

/** Human-readable name for an error message. */
export function describeTarget(target: TargetInput): string {
  if (typeof target === "string") return target;
  if (target.selector) return target.selector;
  if (target.label) return `标签「${target.label}」`;
  if (target.text) return `文本「${target.text}」`;
  if (target.role) return `role=${target.role}`;
  return "目标";
}

/**
 * 报错文案集中在 core：单测直接断言措辞，main 层只负责把 `LocatorMatches` 的
 * reason 映射成这些句子并抛出。文案是给模型看的行动指引——「给 nth 或加收窄」
 * 就是下一步该做的事。
 */
export function locatorNotFoundText(description: string): string {
  return `找不到 ${description}：页面上没有匹配的元素（text 匹配的是可交互元素和有自身文字的可见元素）`;
}

export function locatorAmbiguousText(description: string, count: number): string {
  return `${description} 匹配 ${count} 个元素：给 nth（0 起，负数从尾数）或加收窄字段（hasText / hasNotText / visible）后再操作`;
}

export function locatorNthOutOfRangeText(description: string, nth: number, count: number): string {
  return `${description} 的 nth=${nth} 超出范围：当前匹配 ${count} 个${
    count > 0 ? `（0 到 ${count - 1}，负数从尾数）` : ""
  }`;
}

export function locatorInvalidSelectorText(description: string): string {
  return `${description}：选择器无效`;
}

export function locatorStaleHandleText(handleId: string): string {
  return `句柄 ${handleId} 已失效：页面已导航，句柄失效，请重新 find`;
}

export function locatorUnknownHandleText(handleId: string): string {
  return `句柄不存在：${handleId}。句柄只在本标签页内有效，请先用 find_browser_element 查找`;
}

/** Maps an in-page reason to the wording the caller sees. */
export function locatorErrorText(
  reason: NonNullable<LocatorMatches["reason"]>,
  description: string,
  count: number,
  nth?: number,
): string {
  switch (reason) {
    case "invalid-selector":
      return locatorInvalidSelectorText(description);
    case "ambiguous":
      return locatorAmbiguousText(description, count);
    case "nth-out-of-range":
      return locatorNthOutOfRangeText(description, nth ?? 0, count);
    default:
      return locatorNotFoundText(description);
  }
}
