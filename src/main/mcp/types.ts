// MCP 工具面的共享类型：工具定义、内嵌浏览器表面契约与工具工厂上下文。
import type { ElementTarget, WaitResult } from "@core/cdp/inspect";
import type { WorkspaceService } from "@core/service";
import { FLOW_ACTIONS, WAIT_CONDITIONS } from "@shared/flows";
import type { Flow, FlowRunResult, FlowStep } from "@shared/flows";
import type { AiDailyMode } from "@shared/ai-policy";
import type { Identity, IdentityDraft, SettingsPatch, Site, View } from "@shared/types";

export type ToolKind = "read" | "write" | "run" | "danger";
/**
 * One block of a tool result.
 *
 * MCP has two content shapes that matter here: `text`, which is what every tool
 * has always returned, and `image`, which is the only way an image ever reaches
 * a model that cannot open a local file. A tool that returns a screenshot gives
 * `content` back directly instead of a value to serialise.
 */
export type ToolContent =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };
export interface ToolDefinition {
  name: string;
  description: string;
  kind: ToolKind;
  inputSchema: Record<string, unknown>;
  /**
   * Path to the page this tool sends input to, read off its arguments.
   *
   * Present only on tools that press, type or run code: those are the ones the
   * origin gate covers. Reading a page, screenshotting it and switching tabs stay
   * open everywhere — that is what "read-only" means here.
   */
  inputTarget?: (args: Record<string, unknown>) => string | undefined;
  /**
   * Page this tool works on, even when it does not send input.
   *
   * Reads, screenshots, performance sampling and navigation all touch a page
   * without passing the origin gate. They still need to mute it by default, and
   * some of them should be recorded in the activity log, so they name their tab
   * here rather than overloading `inputTarget` (which would incorrectly subject
   * a read to the write gate).
   */
  pageTarget?: (args: Record<string, unknown>) => string | undefined;
  /**
   * Whether this call belongs in the page activity log.
   *
   * Defaults to "only tools with `inputTarget`", the historical behaviour. A
   * tool that names a page but does not send input can opt in; one that names a
   * page for muting alone should not flood the log.
   */
  recordsPageAction?: boolean;
  /**
   * Callable but absent from `tools/list`.
   *
   * For compatibility aliases: a client already configured against an old name
   * must keep working, but every session pays for every advertised tool, and an
   * alias repeated in the list is paid for with no gain — the model cannot
   * usefully prefer either name.
   */
  hidden?: boolean;
  /**
   * 参数别名：调用方可能写出的其它名字 → 规范名。
   *
   * 在「缺必填 / 未声明参数」校验之前套用，所以别名和规范名一样是合法入参。
   * 两类用法：改名后的旧名（`pageId` → `tabId`），以及按习惯很容易写出的
   * 简写（对象专属工具里的 `id` → `identityId` / `viewId`）。别名与规范名
   * 同时给了非空值时在入口拒绝——各说各的才是歧义。
   */
  argumentAliases?: Record<string, string>;
  /**
   * 入参归一：别名换完之后、校验之前的一次改写机会。
   *
   * 给「旧写法用两个字段表达新写法的一个字段」这种别名表表达不了的形状，
   * 例如 `set_password` 的 `ownerKind + ownerId` → `siteId` / `identityId`。
   * 返回改写后的参数；返回字符串表示这次调用被拒绝，字符串就是原因。
   */
  normalizeArguments?: (args: Record<string, unknown>) => Record<string, unknown> | string;
  run: (args: Record<string, unknown>) => unknown | Promise<unknown>;
  /**
   * Turns a tool's own return value into the result's content blocks.
   *
   * Defaults to one `text` block holding the JSON. Screenshots use it because
   * an inline image is not JSON: base64 in a text block would be a wall of
   * characters the model cannot see, and the whole point of asking for an image
   * is that it be seen.
   */
  content?: (output: unknown) => ToolContent[];
}
/**
 * What the MCP layer needs from the in-app browser.
 *
 * Declared structurally rather than importing `EmbeddedBrowser`: that class lives
 * beside Electron, and the MCP server must stay constructible in a plain Node
 * test. When the surface is absent the browser tools report it as unavailable.
 */
export interface EmbeddedSurface {
  state(): {
    tabs: Array<{
      id: string;
      label: string;
      url: string;
      title: string;
      identityId?: string;
      /** Site the tab was opened for; a view's home site is inferred from these. */
      siteId?: string;
      /**
       * Browser instance the page belongs to. A popup shares its opener's
       * instance, and a slot always shows the instance's root page, so a
       * secondary page cannot be pinned on its own.
       */
      instanceId?: string;
      /** Container the tab currently sits in; used to undo a failed compose. */
      viewId?: string;
      clean?: boolean;
      /** Default-profile tabs report `"default"`; absent on identity pages. */
      profileId?: string;
      muted?: boolean;
      audible?: boolean;
      /** True once the page has produced sound; the chrome gates icons on it. */
      everAudible?: boolean;
    }>;
    views?: Array<{
      id: string;
      name: string;
      layoutId: string;
      /** Page id per cell; `compose_view` reads this to know where a tab sat. */
      slotTabs?: Array<string | null>;
    }>;
    activeTabId?: string;
    activeViewId?: string;
  };
  /**
   * Facts the origin gate needs about one page.
   *
   * Optional so a surface without the gate still constructs — the tools then
   * refuse input rather than assuming permission, which is the safe direction.
   */
  aiPageContext?(tabId: string): { identityId?: string; clean?: boolean; origin: string };
  /**
   * Context for the activity log and the authorization window.
   *
   * Separate from {@link aiPageContext} because the decision may only depend on
   * three facts, while a record wants to say which site and which profile it
   * happened in. Optional for the same reason: a surface that cannot say simply
   * logs less.
   */
  actionFacts?(tabId: string): {
    origin: string;
    title: string;
    identityId?: string;
    siteId?: string;
    clean?: boolean;
    profileId?: string;
  };
  createTab(input: {
    url?: string;
    identityId?: string;
    siteId?: string;
    label?: string;
    color?: string;
    /** Start the page muted; AI-created pages pass true. */
    muted?: boolean;
  }): Promise<unknown>;
  navigate(tabId: string, url: string): Promise<unknown>;
  /** History navigation; a no-op when there is nothing to go back or forward to. */
  back(tabId: string): unknown;
  forward(tabId: string): unknown;
  reload(tabId: string, options?: { ignoreCache?: boolean }): unknown;
  closeTab(tabId: string): unknown;
  activate(tabId: string): unknown;
  snapshotDom(tabId: string, options?: { maxNodes?: number }): Promise<unknown>;
  click(tabId: string, target: ElementTarget | string): Promise<unknown>;
  /** Moves the pointer over a target without pressing; opens hover-driven UI. */
  hover(tabId: string, target: ElementTarget | string): Promise<unknown>;
  /**
   * Scrolls the page, or the container a target sits in.
   *
   * `moved` says whether the position actually changed: a page already at its
   * end reports false, which is the difference between "nothing to scroll" and
   * "the scroll did not work".
   */
  scroll(
    tabId: string,
    options?: { target?: ElementTarget | string; deltaX?: number; deltaY?: number },
  ): Promise<unknown>;
  /** Presses a key combination written as `"Control+a"`; mask is derived here. */
  pressKeys(tabId: string, keys: string): Promise<unknown>;
  /**
   * The JavaScript dialog this page is blocked on, if any.
   *
   * A read, and it has to be a separate tool: while a dialog is up the page
   * answers no script, so any tool that tried to detect one by evaluating in the
   * page would time out instead. The answer comes from main's own event record.
   */
  dialogStatus(tabId: string): {
    dialog: {
      type: string;
      message: string;
      defaultPrompt?: string;
      url?: string;
      msOpen: number;
      /** false 表示 beforeunload 拦截：页面活着，缺一个去留决定。 */
      pageBlocked: boolean;
      hint?: string;
    } | null;
  };
  /** Answers the page's dialog; `accept: false` dismisses it. */
  handleDialog(
    tabId: string,
    options: { accept: boolean; promptText?: string },
  ): Promise<unknown>;
  /**
   * Puts files into a file input.
   *
   * Absolute paths on the machine running Ensemble. The browser reads them; the
   * page only ever receives the file names, so this grants the page nothing it
   * could use to read the filesystem.
   */
  setFiles(tabId: string, target: ElementTarget | string, paths: string[]): Promise<unknown>;
  /** Drags one element onto another with real pointer moves in between. */
  drag(tabId: string, from: ElementTarget | string, to: ElementTarget | string): Promise<unknown>;
  /** Sets a checkbox or radio to a state, clicking only when it differs. */
  setChecked(tabId: string, target: ElementTarget | string, checked: boolean): Promise<unknown>;
  /** Role, name, text, state, attributes and value of one element. */
  elementInfo(tabId: string, target: ElementTarget | string): Promise<unknown>;
  /**
   * 按定位描述符查找元素并登记句柄。
   *
   * 句柄由表面持有（每个标签页一张表），动作工具用 `handle` 参数取回描述符
   * 重新解析——句柄的存在性、导航失效都由表面回答，协议层只透传。
   */
  findElements(
    tabId: string,
    locator: ElementTarget | string,
    options?: { timeoutMs?: number },
  ): Promise<unknown>;
  /** Reads attributes, or the element's text/value when no name is given. */
  attributes(tabId: string, target: ElementTarget | string, names?: string[]): Promise<unknown>;
  type(
    tabId: string,
    target: ElementTarget | string,
    text: string,
    options?: { submit?: boolean; clear?: boolean },
  ): Promise<unknown>;
  /** Fills several fields in one call; each entry is a real input event. */
  fillForm(
    tabId: string,
    fields: Array<{
      target: ElementTarget | string;
      value: string;
      submit?: boolean;
      clear?: boolean;
    }>,
  ): Promise<unknown>;
  /** Runs a saved flow's steps against one tab, reporting every step. */
  runFlow(
    tabId: string,
    steps: FlowStep[],
    options: { baseUrl: string; vars: Record<string, string>; timeoutMs: number },
  ): Promise<FlowRunResult>;
  /** Runs an expression in the page, bounded by the caller's own deadline. */
  evaluate(
    tabId: string,
    expression: string,
    options?: { timeoutMs?: number },
  ): Promise<unknown>;
  screenshot(
    tabId: string,
    options?: {
      format?: "png" | "jpeg";
      quality?: number;
      inline?: boolean;
      timeoutMs?: number;
      /**
       * Element to capture instead of the viewport.
       *
       * Resolved to a clip rectangle in the page, because a full-page capture
       * with the caller cropping it afterwards needs an image library the caller
       * may not have — and the interesting rectangle is usually a small part of a
       * tall page.
       */
      target?: ElementTarget | string;
    },
  ): Promise<{ path: string; bytes: number; data?: string; mimeType?: string }>;
  visibility(tabId: string, target: ElementTarget | string): Promise<unknown>;
  /** Polls a page condition; see `buildWaitExpression` for the conditions. */
  wait(
    tabId: string,
    input: {
      condition:
        | "visible"
        | "hidden"
        | "text"
        | "url"
        | "value"
        | "network-idle"
        | "load"
        | "response";
      target?: ElementTarget | string;
      text?: string;
      timeoutMs: number;
      quietMs?: number;
      /** For `response`: exact status required on the matching request. */
      status?: number;
    },
  ): Promise<WaitResult>;
  /**
   * Console lines and request activity since the previous read.
   *
   * `includeHost` lifts the default exclusion of lines the host itself
   * produced (its dev-mode warnings); see the tool description.
   *
   * Optional: a surface without the collector reports nothing rather than
   * failing, which is the same shape the other capability gaps use.
   */
  readPageActivity?(tabId: string, options?: { includeHost?: boolean }): Promise<unknown>;
  /**
   * The page's settled requests, read **without consuming** anything.
   *
   * Separate from `readPageActivity` because the two tools answer different
   * questions with different semantics: the console tool consumes its channel,
   * this one peeks at a rolling window that every later read still sees.
   * Optional for the same reason as `readPageActivity`.
   */
  readRequests?(
    tabId: string,
    options?: {
      url?: string;
      method?: string;
      status?: number;
      limit?: number;
    },
  ): Promise<unknown>;
  /**
   * Applies or clears environment overrides (timezone / media / offline /
   * geolocation) on one page; returns what is in force afterwards.
   *
   * Optional like the rest of the browser surface: a carrier without CDP access
   * reports the capability as absent instead of pretending to emulate.
   */
  setEmulation?(
    tabId: string,
    patch: {
      timezone?: string | null;
      mediaType?: string | null;
      offline?: boolean | null;
      geolocation?: { latitude: number; longitude: number; accuracy?: number } | null;
    },
  ): Promise<unknown>;
  /**
   * Measures the page's rendering/GC work for a moment and reports a summary.
   *
   * Optional for the same reason as `readPageActivity`: a surface that cannot
   * sample reports the capability as absent instead of pretending to measure.
   */
  measurePerformance?(
    tabId: string,
    options: { durationMs: number; idleMs: number },
  ): Promise<unknown>;
  /**
   * The raw samples behind `measurePerformance`, newest last.
   *
   * Separate from the summary because the two answer different questions: a
   * model deciding "is this slow" wants numbers it cannot mis-add, while one
   * correlating a spike with a console line wants the points. Optional for the
   * same reason as the rest of the browser surface.
   */
  readPerfHistory?(tabId: string): Promise<unknown>;
  /**
   * Starts or stops per-thread tracing, and reads the resulting snapshot.
   *
   * Separate from the counter-based sampler because it costs two orders of
   * magnitude more: `readPerfHistory` reads counters, this records a trace.
   * Optional for the same reason as the rest of the surface.
   */
  setThreadSampling?(
    tabId: string,
    enabled: boolean,
    options?: { owner?: "panel" | "ai"; idleMs?: number },
  ): void;
  threadSnapshot?(tabId: string): unknown;
  /**
   * Notes that an AI tool is touching this page, keeping its performance
   * sampler alive for a short tail.
   *
   * This is what makes the sampled window honest: the cost of a click or a
   * fill happens during the tool call, not during the reads around it, so
   * every AI page operation touches this on the way in. Optional — a surface
   * without sampling simply never extends its window.
   */
  noteAiActivity?(tabId: string): void;
  /** `viewId` omitted means the view currently on stage. */
  setLayout(layoutId: string, viewId?: string): unknown;
  /** Pins a page to a fixed CSS viewport; null returns it to adaptive fill. */
  setViewport(tabId: string, size: { width: number; height: number } | null): unknown;
  /** Mutes or unmutes a page; `byUser` is false for AI-driven calls. */
  setMuted?(tabId: string, muted: boolean, options?: { byUser?: boolean }): unknown;
  /** Mutes before an AI page operation, but only a page making sound right now. */
  muteForAi?(tabId: string): void;
  /**
   * Lifts the mute `muteForAi` applied once the AI action is over.
   *
   * Safe to call unconditionally after every action: a page `muteForAi` never
   * touched (silent pages, user-unmuted pages) comes back unchanged.
   */
  restoreAfterAi?(tabId: string): void;
  pinTab(slotIndex: number, tabId: string | null, viewId?: string): unknown;
  /** Reorders the dock, or moves a tab in/out of a view. */
  moveTab(
    tabId: string,
    target:
      | { kind: "tab"; tabId: string; edge: "before" | "after" | "middle" }
      | { kind: "view"; viewId: string }
      | { kind: "loose" },
  ): unknown;
  /**
   * 把页面拆出到独立 OS 窗口。已经拆出的页面不动，返回 alreadyPoppedOut。
   *
   * Optional like the rest of the capability surface: a host without window
   * management reports the capability as absent instead of promising a move it
   * cannot make.
   */
  popOutTab?(tabId: string): Promise<unknown>;
  /** 把已拆出的页面收回主舞台；没有拆出的页面不动，返回 docked: false。 */
  dockTab?(tabId: string): Promise<unknown>;
  /**
   * 关闭一个视图容器：容器移除，`ai` 只关 AI 侧打开的页面，`all` 关里面的
   * 全部页面，其余页面变成不属于任何视图的独立页面。视图不存在时不动。
   */
  closeView?(viewId: string, mode?: "ai" | "all"): unknown;
  fillLogin(tabId: string): Promise<unknown>;
  defaultTabId(requested?: string): string;
  /** Id of the view on stage, so layout tools do not need one spelled out. */
  defaultViewId(): string | undefined;
  /**
   * 这块表面自己的名字，例如 "embedded"。
   *
   * 能力清单工具把它原样报给调用方，用来区分内置与外部等不同宿主实现。
   * 可选：没实现时工具报 "unknown"，清单的其余部分照常工作。
   */
  surfaceName?(): string;
  /** View a layout call should use; may group loose tabs into a new one. */
  layoutTargetView(layoutId?: string): string | undefined;
  /** Opens a saved view definition as a container on the built-in surface. */
  openView(viewId: string, options?: { muted?: boolean }): Promise<unknown>;
  /**
   * Creates (or finds) the container for a saved view **without** opening its
   * member tabs, and returns the container id.
   *
   * `openView` is the wrong primitive for `compose_view`: the tabs being
   * combined are already open, and `openView` opens one tab per saved member by
   * definition — the originals would stay loose next to fresh duplicates.
   */
  openViewContainer?(viewId: string): string | Promise<string>;
  /**
   * Registers a script to run before any document loads, from now on.
   *
   * Returns the registration id, which is what removes it again. The script does
   * not run in the current document — that is the whole difference between this
   * and `evaluate`, and the one thing a caller must not be left guessing about.
   *
   * Optional like the rest of the capability surface: a host that cannot inject
   * reports the capability as absent instead of pretending to have registered
   * something that will never run.
   */
  addInitScript?(
    tabId: string,
    source: string,
  ): Promise<{ scriptId: string }>;
  /** The scripts currently registered on a page, in the order they will run. */
  listInitScripts?(tabId: string): Array<{ scriptId: string; createdAt: string; preview: string }>;
  /** Removes a registration; a later navigation stops running it. */
  removeInitScript?(tabId: string, scriptId: string): Promise<void>;
  /**
   * Stops whatever script is currently executing in the page.
   *
   * `Runtime.terminateExecution`, which unwinds the running stack. Best effort
   * by nature: a script parked on an unresolved Promise is not executing at
   * that moment, so it resumes unaffected.
   */
  cancelScript?(tabId: string): Promise<void>;
}
/**
 * The names of every optional member of {@link EmbeddedSurface}.
 *
 * Derived from the interface itself: a member whose type includes `undefined`
 * (that is what `?` means to the type system) lands in this union. When a new
 * optional method is added to the interface, {@link surfaceCapabilities} stops
 * compiling until its report covers it — the completeness of the capability
 * report is guarded by the compiler, not by someone remembering.
 */
export type OptionalSurfaceMethod = Exclude<
  {
    [K in keyof EmbeddedSurface]-?: undefined extends EmbeddedSurface[K] ? K : never;
  }[keyof EmbeddedSurface],
  "surfaceName"
>;
/**
 * Reports which optional surface methods exist, by checking the object.
 *
 * The answer has to come from the surface itself, not from a table written
 * beside the interface: a host without CDP (an external browser, a future
 * CLI carrier) implements fewer methods, and a static table would keep
 * promising capabilities that object never had. Every browser tool already
 * guards the same methods with `if (!method) throw` — this is the one place
 * a caller can ask before trying.
 */
export function surfaceCapabilities(surface: EmbeddedSurface): Record<OptionalSurfaceMethod, boolean> {
  const present = (method: OptionalSurfaceMethod): boolean =>
    typeof surface[method] === "function";
  return {
    aiPageContext: present("aiPageContext"),
    actionFacts: present("actionFacts"),
    readPageActivity: present("readPageActivity"),
    readRequests: present("readRequests"),
    setEmulation: present("setEmulation"),
    measurePerformance: present("measurePerformance"),
    readPerfHistory: present("readPerfHistory"),
    setThreadSampling: present("setThreadSampling"),
    threadSnapshot: present("threadSnapshot"),
    noteAiActivity: present("noteAiActivity"),
    setMuted: present("setMuted"),
    muteForAi: present("muteForAi"),
    restoreAfterAi: present("restoreAfterAi"),
    openViewContainer: present("openViewContainer"),
    popOutTab: present("popOutTab"),
    dockTab: present("dockTab"),
    closeView: present("closeView"),
    addInitScript: present("addInitScript"),
    listInitScripts: present("listInitScripts"),
    removeInitScript: present("removeInitScript"),
    cancelScript: present("cancelScript"),
  };
}
/**
 * The enums that do not depend on a surface: wait conditions, flow actions,
 * and the tier story of the flow's raw CDP step.
 *
 * Imported from the shared constants — the same source the zod schemas and the
 * tool input schemas derive from. A hand-copied list would drift the first
 * time a condition or action type was added.
 */
export function staticCapabilities() {
  return {
    waitConditions: [...WAIT_CONDITIONS],
    flowActions: [...FLOW_ACTIONS],
    flowCdpStep: {
      // Derived, not asserted: remove `cdp` from FLOW_ACTIONS and this flips
      // without anyone editing this file.
      available: FLOW_ACTIONS.includes("cdp"),
      // The gated tier is unlocked by this setting; the deny tier is not a
      // setting (see `core/cdp/flow-whitelist.ts`).
      gatedTierSetting: "flowCdpExtended",
    },
  };
}

/**
 * 工具工厂共享的运行上下文。
 *
 * `McpServer` 在 `toolContext()` 里组装一次，各工具工厂只经它访问服务与表面，
 * 不直接持有服务器实例——拆分后工具模块与 `McpServer` 保持单向依赖。
 */
export interface ToolContext {
  readonly service: WorkspaceService;
  /** 内嵌表面本体，可能缺席（纯 Node 测试）；缺席时浏览器工具报不可用。 */
  readonly embedded?: EmbeddedSurface;
  /** 当前内嵌表面；无表面时抛出可读错误。 */
  surface(): EmbeddedSurface;
  /** 解析浏览器工具的目标页：省略 tabId 时落到 AI 最近打开的页面。 */
  tabId(args: Record<string, unknown>): string;
  siteSummary(site: Site): Record<string, unknown>;
  identitySummary(identity: Identity): Record<string, unknown>;
  viewSummary(view: View): Record<string, unknown>;
  findSite(id: unknown): Site;
  findIdentity(id: unknown): Identity;
  findView(id: unknown): View;
  wantsExternal(args: Record<string, unknown>): boolean;
  embeddedIdentityStartUrl(identity: Identity): string | undefined;
  requireConfirm(args: Record<string, unknown>, field?: string): void;
  identityDraftFrom(siteId: string, item: Record<string, unknown>): IdentityDraft;
  browserOverview(): Record<string, unknown>;
  aiPolicyArgs(): { dailyMode: AiDailyMode; listedOrigins: string[]; knownUrls: string[] };
  runNamed(name: string, args: Record<string, unknown>): unknown | Promise<unknown>;
  readonly exportAccounts?: (input: {
    siteIds: string[];
    identityIds: string[];
    passphrase?: string;
    note?: string;
  }) => Promise<{ path: string; counts: { sites: number; accounts: number; withPasswords: number } }>;
  readonly previewAccounts?: (path: string) => unknown;
  readonly importAccounts?: (path: string, passphrase?: string) => unknown;
  readonly createFlowTab?: (flow: Flow, identityId?: string) => Promise<{ tabId: string; identityId?: string }>;
  readonly updateSettings?: (patch: SettingsPatch) => SettingsPatch | Promise<SettingsPatch>;
}
