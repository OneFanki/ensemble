// 嵌入式浏览器的内部记录类型、对外接口、常量与共享状态容器（从 browser.ts 抽离）。
import type { ElementTarget } from "@core/cdp/inspect";
import type { PageLogLevel } from "@core/cdp/page-log";
import type { PerfSample, RawMetrics } from "@core/cdp/performance";
import type { ThreadOccupancy } from "@core/cdp/tracing";
import type { MissingCredentialReason } from "@core/credentials/vault";
import {
  type EmbeddedDevice,
  type EmbeddedEmulation,
  type EmbeddedState,
  type EmbeddedView,
  type EmbeddedViewport,
  PERF_SAMPLE_INTERVAL_DEFAULT_MS,
  PERF_WINDOW_DEFAULT_MS,
  type StageRect,
  type TabSleepPolicy,
  type ThreadRow,
} from "@shared/embedded";
import type { AppSettings, LayoutId, RoleColor } from "@shared/types";
import type {
  BrowserWindow,
  Event as ElectronEvent,
  InputEvent,
  Session,
  WebContents,
  WebContentsView,
} from "electron";
import type { CdpExecutor } from "./cdp";
import type { GuestCdpTarget } from "./guest-cdp";
import type { PageSurface } from "./surface";

/**
 * Defaults for the background sleep: how long CDP traffic keeps a parked page
 * awake, and how often the sweep looks.
 *
 * The grace is generous on purpose: a polling wait or a slow flow re-marks the
 * page on every command, so the window only ever lapses on real idleness — an
 * AI session that stopped talking, a page parked while the user reads the
 * accounts page. The two are constructor options so an e2e can compress them
 * without waiting a minute for every transition.
 */
export const SLEEP_GRACE_DEFAULT_MS = 60_000;
export const SLEEP_SWEEP_DEFAULT_MS = 10_000;

/**
 * 「截出来的是一张纯色图」的专用错误。
 *
 * 这种失败没有任何异常信号：没 raster 过的 guest 会把一个尺寸正确、只有一个
 * 颜色的帧当成截图交回来，调用方拿到路径、字节数、没有报错，打开却是一张空白
 * 图。它比超时更危险，因为超时至少会被发现。MCP 层据此返回 `page-busy` 一族
 * 的失败结果，而不是冒充成功。
 */
export class FlatCaptureError extends Error {
  readonly flat = true;

  constructor() {
    super(
      "截图内容是一整片纯色，不是这张页面：页面没有产出过画面（窗口最小化后打开的页面常见）。可以稍后重试。",
    );
    this.name = "FlatCaptureError";
  }
}

/** The sampling knobs in force right now, already range-checked. */
export interface PerfConfig {
  intervalMs: number;
  windowMs: number;
}

export interface EmbeddedLoginPayload {
  username: string;
  password: string;
  submit: boolean;
  extraFields: { label: string; value: string }[];
  /** Site origin the credentials belong to. */
  baseUrl: string;
}

/**
 * What the credential resolver found.
 *
 * `missing` is passed straight through to the toast that explains why nothing
 * was typed, so the user is told "this site has no default password" instead of
 * "this account has no password" when the account is merely inheriting one.
 */
export type ResolveLoginResult =
  | { ok: true; payload: EmbeddedLoginPayload }
  | { ok: false; missing: MissingCredentialReason | "no-identity" | "no-site-record" };

export interface TabRecord {
  id: string;
  identityId?: string;
  siteId?: string;
  label: string;
  color?: RoleColor;
  viewId?: string;
  origin: "view" | "manual" | "ai";
  /**
   * AI 开的页面独有的创建序号：工具省略 tabId 时取「AI 最近打开的那个」，
   * 靠它比较先后（见 `resolveDefaultTabId`）。页面列表会被移动操作重排，
   * 数组下标不能当创建顺序用。
   */
  aiOpenSeq?: number;
  /**
   * Zoom this page was set to by hand, in percent.
   *
   * Absent means "follow the global default", which is what lets the setting
   * apply to every page the user has not touched while leaving a deliberately
   * zoomed page alone. It is in-memory on purpose: a tab does not survive a
   * restart, and persisting per-page zoom would resurrect settings for pages
   * that no longer exist.
   */
  zoomOverride?: number;
  /**
   * The page's own viewport choice.
   *
   * Absent means "inherit the workspace default" — the common case, and what
   * makes one global size reach every page. `null` is an explicit "adaptive,
   * even when a default exists"; an object pins this page alone. The page's
   * effective size is {@link viewportOfImpl}, never this field directly.
   */
  viewportOverride?: EmbeddedViewport | null;
  /**
   * Device this page is impersonating, when it is.
   *
   * Kept separate from `viewportOverride` because it is a different kind of
   * claim: the viewport is where the page lays out, the device is what the page
   * believes it is running on. Applying one means talking to CDP and pinning the
   * session; applying the other is pure geometry.
   */
  device?: EmbeddedDevice;
  /**
   * Per-page background-sleep override.
   *
   * Absent means "follow the default": a page that is off stage sleeps after an
   * idle period. `"never"` keeps this page running for as long as it exists.
   * In-memory like the zoom and viewport overrides — a tab does not survive a
   * restart, so a persisted policy would only apply to a page that is gone.
   */
  sleepPolicy?: TabSleepPolicy;
  /**
   * Output is muted for this page.
   *
   * A tab record field rather than a WebContents property alone: a reload
   * rebuilds the document but the record survives, and the user expects the
   * mute to survive with it.
   */
  muted?: boolean;
  /**
   * The user explicitly asked to hear this tab.
   *
   * Set by the speaker control, never by the AI. `muteForAi` reads it so an
   * automatic AI mute cannot override a person who just unmuted the page.
   */
  userUnmuted?: boolean;
  /**
   * This page has produced sound at least once in its life.
   *
   * Latched on the first audible report and never cleared for the life of the
   * tab record. The chrome gates the speaker control on this rather than on the
   * momentary `audible` flag: a page that never made sound has no audio state
   * worth showing, so it shows no speaker at all — muted or not.
   */
  everAudible?: boolean;
  /**
   * The current mute was applied by `muteForAi`, not by a person or the
   * explicit mute tool.
   *
   * `restoreAfterAi` clears the flag and lifts exactly that mute, so an AI
   * action leaves the page's sound state as it found it. A user touch of the
   * speaker control drops the flag: from then on the mute belongs to whoever
   * is holding the page, and the AI must not undo it.
   */
  aiMuted?: boolean;
  /**
   * Whether mouse input is currently being converted into touch input.
   *
   * Chromium's mouse-to-touch emulation also installs a native touch cursor on
   * the window. Keeping the conversion enabled while the pointer is away is
   * what made that gray dot follow the pointer over the toolbar and DevTools,
   * so the poller turns it on only for the page under the pointer. `undefined`
   * means "not applied yet" and lets a failed command be retried.
   */
  mouseTouchEnabled?: boolean;
  /**
   * The box this page's fixed viewport is fitted into, in window coordinates.
   *
   * Published stage-relative as `cell`. The resize frame needs it to know when
   * a drag would make the page exceed its box: the fit scale would drop and the
   * page would visibly shrink while the pointer keeps moving outwards.
   */
  fitCell?: StageRect;
  /**
   * Which tab of the docked panel is showing.
   *
   * Absent means the native front-end. The other two are ours, drawn by the
   * renderer — mutually exclusive with the front-end, because a native view
   * paints over anything the renderer draws and two owners of one rectangle
   * would fight.
   */
  devtoolsTab?: "front-end" | "device" | "performance";
  /**
   * Performance samples.
   *
   * Present while the performance tab is open, and for a while after any AI
   * page activity (see `noteAiActivity`): the panel's history is drawn, the
   * agent's is summarised. Not persisted — a history that outlived both
   * readers would describe a page nobody is profiling, and filling it pins the
   * CDP session, which is exactly what idle release exists to avoid.
   */
  perf?: {
    history: PerfSample[];
    previous: RawMetrics | undefined;
    startedAt: number;
    /** Wall clock of the first sample, so `t` is an offset from it. */
    firstAt: number;
    timer?: ReturnType<typeof setTimeout>;
    /**
     * Who is sampling.
     *
     * The panel stops its sampler when its tab is hidden — leaving is the
     * signal that nobody is reading. An agent's sampler has no tab to watch, so
     * it stops after a quiet period instead, and the distinction is what keeps
     * the panel from being silently killed by an agent read or vice versa.
     */
    owner: "panel" | "ai";
    /** Stops an agent-owned sampler once AI page activity goes quiet. */
    aiIdleTimer?: ReturnType<typeof setTimeout>;
  };
  /** Guards a stale sampling closure from writing after a restart. */
  perfGeneration?: number;
  /**
   * 线程级采样：周期录一小段 Tracing，聚合出各线程的占用。
   *
   * 与 `perf` 分开是刻意的，两者成本差两个量级：`perf` 每 200ms 读一次
   * 计数器，几乎免费；线程明细每窗要录 300ms 并传回几百条事件。所以它
   * 只在面板展开线程分组时才启动，且默认关闭。
   */
  threads?: {
    rows: ThreadRow[];
    /** 上一窗的占用，供 `mergeThreadWindows` 保持行序。 */
    previous: ThreadOccupancy[];
    startedAt: number;
    timer?: ReturnType<typeof setTimeout>;
    /** 已录制的窗口数，面板用来判断「有没有数据」。 */
    windows: number;
    /** 一次录制还没结束时不叠加下一轮。 */
    recording: boolean;
    /** 让停止请求能打断正在等待中的录制。 */
    stopped: boolean;
    /** 谁启动的采样：panel 由面板折叠释放，ai 靠闲置超时自动回收。 */
    owner: "panel" | "ai";
    /** AI 独占线程采样时的自动停止计时器。 */
    aiIdleTimer?: ReturnType<typeof setTimeout>;
  };
  /** 线程采样器的重启代数，防止旧闭包写进新会话。 */
  threadGeneration?: number;
  /**
   * Scripts that run before any document loads, keyed by CDP's own id.
   *
   * Kept on the record rather than only in the CDP session for two reasons: the
   * session is released after 1.5s idle (which wipes the registrations), and the
   * renderer can replace a page's node at any moment, which gives a brand-new
   * guest with none of them. This map is the source of truth that both a session
   * reopen and a node replacement replay from.
   *
   * Holds page script, never credentials — a caller can already run anything it
   * likes through `evaluate`, so this grants no capability it did not have.
   */
  initScripts?: Map<string, { source: string; createdAt: string }>;
  /**
   * The session-level id of the host's own console-wrapping init script.
   *
   * Separate from `initScripts` on purpose: that map is caller-visible (listed,
   * removable), and this one is housekeeping the host does for its own
   * observation. It also deliberately does **not** pin the session — a
   * registration lost to an idle detach costs formatting only (the
   * console-message event keeps collecting), and re-registration happens when
   * a session opens.
   */
  consoleScriptId?: string;
  /**
   * The session-level id of the client-identity patch (see
   * `core/cdp/client-identity.ts`).
   *
   * Housekeeping like `consoleScriptId` — not caller-visible, not removable.
   * Losing it to an idle detach would be worse than losing the console wrapper:
   * the next document would come back with an empty `window.chrome` and be
   * classified as a non-browser again, so it is re-registered whenever a session
   * opens and again before every navigation.
   */
  clientIdentityScriptId?: string;
  /**
   * 是否已经有一个文档消费掉了补丁。
   *
   * 区分「首屏」与「后续导航」：首屏的注册由会话打开钩子完成（那时对话框拦截
   * 等初始化要跑，注册顺手就做了），后续导航则必须在 `did-start-loading` 里
   * 重新注册——之前那份已经随文档或会话消失。
   */
  clientIdentityApplied?: boolean;
  /**
   * Environment overrides this page currently wears: timezone, media type,
   * offline and geolocation.
   *
   * The record is the echo a tool reads back — the CDP session itself does not
   * answer "what is overridden" — and it dies with the tab, so nothing here is
   * ever persisted. Any key here pins the CDP session (see `syncSessionHold`):
   * an idle detach would silently drop every override and the page would drift
   * back to reality mid-run.
   */
  emulation?: EmbeddedEmulation;
  /** Zoom factor the current viewport fit resolved to; drives `applyZoom`. */
  viewportScale?: number;
  /**
   * The browser instance (window) this page belongs to.
   *
   * A view slot is one isolated browser instance, not one page: a page can open
   * more pages with `window.open`, and those pages belong to the same instance
   * rather than becoming new slot candidates. The root page's id doubles as the
   * instance id.
   */
  instanceId: string;
  /** Page that opened this one, for ordering and for closing the opener's group. */
  openerId?: string;
  /**
   * Where this page is displayed.
   *
   * An interface rather than a concrete `WebContentsView`: the page may be
   * hosted by main (today) or by the renderer as a `<webview>` (migration in
   * progress). Everything the manager asks of a page — navigate, drive over
   * CDP, occupy a rectangle — is the same either way.
   */
  view: PageSurface;
  /**
   * Command surface for this page.
   *
   * An interface, not `EmbeddedCdp`: a page hosted as a `<webview>` is driven
   * through the guest manager (which owns idle release and the teardown
   * handshake), and every caller must go through that route or the handshake
   * loses track of in-flight commands.
   */
  cdp: CdpExecutor;
  url: string;
  title: string;
  /** Inlined site icon; cleared when the page moves to another origin. */
  favicon?: string;
  loading: boolean;
  crashed: boolean;
  /**
   * Console lines this page produced, newest last.
   *
   * Collected from the `console-message` event rather than from page script:
   * the page-side wrapper can only install after `did-finish-load`, which is
   * after the first lines — exactly the ones that explain why a page failed to
   * boot. The event fires for every line from the first document onward, and it
   * also covers messages a page cannot wrap (network errors, CSP violations).
   */
  consoleLog?: Array<{
    at: string;
    level: PageLogLevel;
    text: string;
    source?: string;
    host?: boolean;
  }>;
  consoleDropped?: number;
  /**
   * The JavaScript dialog this page is showing right now, if any.
   *
   * Kept on the tab rather than inside a promise because the dialog outlives
   * every command: it stays up until somebody answers it, and while it is up the
   * page is blocked. `autoDismiss` is the escape hatch: a caller that never
   * comes back must not leave the page wedged for the rest of the session.
   */
  dialog?: {
    type: "alert" | "confirm" | "prompt" | "beforeunload";
    message: string;
    defaultPrompt?: string;
    url?: string;
    openedAt: number;
    /**
     * 这条记录对应的弹窗是否把页面挡住了。
     *
     * alert / confirm（以及 CDP 事件报来的任何弹窗）打开期间页面是阻塞的，
     * 这是记录的默认语义。beforeunload 在 Electron 里不走原生弹窗——离开被拦
     * 后页面照常回答命令——这种记录标记为 false：输入命令不因它被打断，
     * 前置检查也不因它拒绝发命令。
     */
    blocksPage?: boolean;
    /**
     * beforeunload 拦下的那次导航要去的地址。accept=true 时用它重发导航；
     * 拦截来自页面内链接且拿不到去向时缺省。
     */
    blockedTarget?: string;
    /** Drops the dialog if nobody answers it; cleared when one is answered. */
    autoDismiss?: ReturnType<typeof setTimeout>;
  };
  /** Unsubscribes the CDP listener that fills in `dialog`. */
  dialogListener?: () => void;
  /** 输入命令挂着的「对话框已打开」一次性信号（`withDialogHint` 创建）。 */
  dialogWait?: { promise: Promise<void>; resolve: () => void };
  /** navigate 挂着的「离开被 beforeunload 拦下」一次性信号。 */
  unloadWait?: { promise: Promise<void>; resolve: () => void };
  /** handle_browser_dialog(accept: true) 对一条 beforeunload 记录的「放行」标记。 */
  unloadAnswer?: "leave";
  /** navigate 正在发起的这次导航的目标地址。 */
  pendingUnloadNav?: string;
  /** 本页装了登录捕获绑定，绑定事件要求会话保持附加才会送达。 */
  loginCaptureHold?: boolean;
  /** The DevTools panel this app hosts for the page, when one exists. */
  devtools?: DevToolsRecord;
  /** Monotonic per page, so an in-flight setup step can detect a newer panel. */
  devtoolsGeneration?: number;
  /** 本标签页登记过的元素句柄（`find_browser_element` 的产物），id → 存储的定位描述符。 */
  elementHandles?: Map<string, { locator: ElementTarget; trait: string | null; createdAt: string }>;
  /** 句柄 id 的页内自增序列，保证 id 单调唯一。 */
  elementHandleSeq?: number;
  /** 导航前存在、导航后失效的句柄 id。 */
  staleHandleIds?: Set<string>;
}

export interface DevToolsRecord {
  view: WebContentsView;
  /** Fraction of the cell the panel takes; the page gets the rest. */
  width: number;
  /** Value of `TabRecord.devtoolsGeneration` when this panel was created. */
  generation: number;
}

export interface ViewRecord extends EmbeddedView {
  /** Tabs this container was opened from; absent for hand-made views. */
  viewDefinitionId?: string;
}

/** Where a page's renderer comes from. */
export interface GuestHost {
  /**
   * Creates the node for a page and resolves once it can be driven.
   *
   * The renderer owns the DOM, so main has to ask; the reply arrives after the
   * node reports `dom-ready` with its guest id. Resolving late is normal — this
   * is one round trip through IPC — but it can also fail, which is why callers
   * get a rejection rather than a page that silently cannot be driven.
   */
  mount(input: {
    tabId: string;
    partition: string;
    url: string;
  }): Promise<{ contents: WebContents }>;
  /**
   * Closes the page's CDP session.
   *
   * Resolves once it is safe to remove the node: detaching after the guest is
   * destroyed takes the native target out from under an in-flight command.
   */
  release(tabId: string): Promise<void>;
  /** Tells the renderer the node may be removed. Sent after `release`. */
  unmount(tabId: string): void;
  /**
   * Drops the "this page's node has a real box" mark kept for `tabId`.
   *
   * A carrier swap reuses the tab id for a brand-new node; without this the
   * commands issued in the gap between mount and first layout would run against
   * a 0×0 viewport while believing the page was laid out.
   */
  forgetLaidOut?(tabId: string): void;
  /**
   * Asks the renderer to show a page for a moment, or to put it back.
   *
   * A guest only produces frames while it is actually painting, so a screenshot
   * of a background tab has to present it first. Resolves once the renderer
   * reports the change applied — not when a frame has landed; the caller still
   * retries its capture.
   */
  present(tabId: string, visible: boolean): Promise<void>;
  /**
   * Keeps a page's CDP session attached while it can emit unprompted events.
   *
   * Idle release is right for request/response traffic, but an event the page
   * pushes while nothing is attached reaches nobody and is not replayed later.
   * Login capture is the one such stream, so the session is held only while a
   * page actually has a credential form to submit.
   */
  holdSession?(tabId: string, hold: boolean): void;
  /**
   * Makes the embedding window produce a frame before a guest is captured.
   *
   * A guest's compositor stays silent until its embedder has painted, and a
   * silent guest answers `Page.captureScreenshot` by never replying. The window
   * cannot be assumed to have painted: a headless run parks it off every
   * display, and a minimised one is equally frame-less.
   *
   * `hostWebContents` names the window the guest lives in; omitted means the
   * main window. A popped-out page's embedder is its popout, and priming the
   * wrong window leaves the guest just as frame-less.
   */
  primeForCapture?(hostWebContents?: WebContents): Promise<boolean>;
  /** The command target for a page's guest, resolved per command. */
  targetFor(tabId: string): GuestCdpTarget;
}

/**
 * 拆窗窗口的簿记视图（由 PopoutManager 实现，见 popout.ts）。
 *
 * 定义在浏览器管理器一侧而非 popout.ts，是为了让布局与截图代码只依赖它需要
 * 的五个问题——窗口创建、关闭编排与退出回收都不经过这里。
 */
export interface PopoutDirector {
  /** 该页面当前是否承载在独立窗口里。 */
  has(tabId: string): boolean;
  /** 弹窗内容区尺寸（CSS 像素）；窗口已关时 undefined。 */
  contentSize(tabId: string): { width: number; height: number } | undefined;
  /** 弹窗可见性与最小化状态；窗口已关时 undefined。 */
  visibility(tabId: string): { visible: boolean; minimized: boolean } | undefined;
  /** 弹窗的承载 webContents（截图 prime 与 multi-host 安装的指路凭据）。 */
  hostWebContents(tabId: string): WebContents | undefined;
  /** 撤销登记并销毁弹窗；页面关闭时调用，不触发回主舞台的换代。 */
  dock(tabId: string): Promise<void>;
  /** 页面标题同步进弹窗的系统标题栏。 */
  setTitle(tabId: string, title: string): void;
}

export interface EmbeddedBrowserOptions {
  /** Where screenshots are written; created on demand. */
  shotDir: string;
  /** Icon for app-owned windows (the DevTools window), so none shows Electron's. */
  appIcon?: string;
  /** Credentials for one identity, or the specific reason they are unavailable. */
  resolveLogin?: (identityId: string) => Promise<ResolveLoginResult>;
  onStateChange?: (state: EmbeddedState) => void;
  /** Asks the renderer to switch to the browser page. */
  onShowPage?: () => void;
  /** Never raise the host window (set by automated runs). */
  headless?: boolean;
  /** Put parked pages to sleep once they have been idle for a while. */
  aiIdleFreeze?: boolean;
  /** How long AI traffic keeps a parked page awake; defaults to 60 seconds. */
  sleepGraceMs?: number;
  /** How often the sleep sweep runs; defaults to 10 seconds. */
  sleepSweepMs?: number;
  /** How long a JavaScript dialog may block its page before it is dismissed. */
  dialogAutoDismissMs?: number;
  /** Whether a flow's raw `cdp` step may use the optional tier. */
  flowCdpExtended?: () => boolean;
  /** Hosts pages as `<webview>` nodes owned by the renderer. */
  guests: GuestHost;
  /** 拆窗（页面承载到独立 OS 窗口）的窗口簿记，主进程装配时注入。 */
  popouts?: PopoutDirector;
  /** Persists a runtime layout change back to the view definition. */
  onViewLayoutChange?: (viewDefinitionId: string, layoutId: LayoutId) => void;
  onFocusTab?: (tabId: string) => void;
  /** A login form was submitted inside an embedded page. */
  onLoginCaptured?: (capture: {
    tabId: string;
    username: string;
    password: string;
    origin: string;
    path: string;
    /** Tenant and any other fields the form asked for, as typed. */
    extraFields?: { label: string; value: string }[];
  }) => void;
  /** Proxy settings for the partitions this browser creates. */
  proxy?: () => Pick<AppSettings, "proxyMode" | "proxyUrl" | "proxyBypass">;
  /** A session partition was just configured. */
  onSessionReady?: (ses: Session) => void;
}

export interface BrowserStore {
  readonly options: EmbeddedBrowserOptions;
  host: BrowserWindow | null;
  touchCursorTimer: ReturnType<typeof setInterval> | undefined;
  tabs: TabRecord[];
  views: ViewRecord[];
  instanceActive: Map<string, string>;
  cleanInstances: Set<string>;
  instanceProfiles: Map<string, string>;
  ephemeralInstances: Set<string>;
  activeTabId: string | undefined;
  activeViewId: string | undefined;
  stage: StageRect | null;
  lastStage: StageRect | null;
  lastContentSize: { width: number; height: number } | null;
  pendingState: boolean;
  stateHold: number;
  stateHeld: boolean;
  devtoolsParked: boolean;
  devtoolsLanguagePrimed: boolean;
  viewSeq: number;
  aiTabSeq: number;
  defaultZoom: number;
  perfConfig: PerfConfig;
  perfAiIdleMs: number;
  defaultViewport: EmbeddedViewport | undefined;
  faviconCache: Map<string, { data: string; fetched: number }>;
  aiActiveUntil: Map<string, number>;
  frozenTabs: Set<string>;
  stagedTabs: Set<string>;
  freezeSweep: NodeJS.Timeout | undefined;
  readonly sleepGraceMs: number;
  readonly sleepSweepMs: number;
  devtoolsResize:
    | {
        timer: NodeJS.Timeout;
        listeners: Array<{
          contents: WebContents;
          handler: (event: ElectronEvent, input: InputEvent) => void;
        }>;
      }
    | undefined;
}

export function createBrowserStore(options: EmbeddedBrowserOptions): BrowserStore {
  return {
    options,
    host: null,
    touchCursorTimer: undefined,
    tabs: [],
    views: [],
    instanceActive: new Map(),
    cleanInstances: new Set(),
    instanceProfiles: new Map(),
    ephemeralInstances: new Set(),
    activeTabId: undefined,
    activeViewId: undefined,
    stage: null,
    lastStage: null,
    lastContentSize: null,
    pendingState: false,
    stateHold: 0,
    stateHeld: false,
    devtoolsParked: false,
    devtoolsLanguagePrimed: false,
    viewSeq: 0,
    aiTabSeq: 0,
    defaultZoom: 100,
    perfConfig: {
      intervalMs: PERF_SAMPLE_INTERVAL_DEFAULT_MS,
      windowMs: PERF_WINDOW_DEFAULT_MS,
    },
    perfAiIdleMs: 15_000,
    defaultViewport: undefined,
    faviconCache: new Map(),
    aiActiveUntil: new Map(),
    frozenTabs: new Set(),
    stagedTabs: new Set(),
    freezeSweep: undefined,
    sleepGraceMs: options.sleepGraceMs ?? SLEEP_GRACE_DEFAULT_MS,
    sleepSweepMs: options.sleepSweepMs ?? SLEEP_SWEEP_DEFAULT_MS,
    devtoolsResize: undefined,
  };
}
