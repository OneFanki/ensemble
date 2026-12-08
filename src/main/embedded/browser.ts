import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildDomSnapshotExpression,
  buildAttributeExpression,
  buildCheckExpression,
  buildClickHitExpression,
  buildDragPointsExpression,
  buildDragProbeExpression,
  buildDragReorderExpression,
  buildDragResultExpression,
  buildElementInfoExpression,
  buildElementPointExpression,
  buildElementRectExpression,
  buildFileInputExpression,
  buildFindByLocatorExpression,
  buildFocusExpression,
  buildInputValueExpression,
  buildSelectExpression,
  buildVisibilityExpression,
  buildWaitExpression,
  type DomSnapshot,
  describeTarget,
  locatorErrorText,
  locatorStaleHandleText,
  locatorUnknownHandleText,
  type ElementMatch,
  type ElementTarget,
  type LocatorMatches,
  type TargetInput,
  type VisibilityProbe,
  type WaitCondition,
  type WaitResult,
} from "@core/cdp/inspect";
import {
  PAGE_ACTIVITY_READ_SCRIPT,
  PAGE_ACTIVITY_SCRIPT,
  PAGE_CONSOLE_SCRIPT,
  PAGE_LOG_LIMIT,
  PAGE_LOG_TEXT_LIMIT,
  buildNetworkIdleExpression,
  buildWaitResponseExpression,
  looksLikeHostNoise,
  type PageActivity,
  type PageLogLevel,
  type PageNetworkEntry,
} from "@core/cdp/page-log";
import { clientIdentityScript } from "@core/cdp/client-identity";
import {
  bodyMarksSignedOut,
  buildAuthCheckExpression,
  buildFillExpression,
  type AuthTokenSource,
} from "@core/cdp/login";
import type { PerfSample, RawMetrics } from "@core/cdp/performance";
import { shouldSleepPage, sleepExemptReason } from "@core/cdp/sleep";
import type { SleepCandidate } from "@core/cdp/sleep";
import type { ThreadOccupancy } from "@core/cdp/tracing";
import type { MissingCredentialReason } from "@core/credentials/vault";
import { t } from "@core/i18n/translate";
import { flattenPngOntoWhite, pngIsFlat } from "./png";
import { type AiPageContext, aiOriginOf } from "@shared/ai-policy";
import {
  clampZoom,
  desktopUserAgent,
  EMBEDDED_DEVTOOLS_DEFAULT,
  EMBEDDED_DEVTOOLS_GRIP,
  EMBEDDED_DEVTOOLS_HEAD,
  EMBEDDED_DEVTOOLS_MAX,
  EMBEDDED_DEVTOOLS_MIN,
  EMBEDDED_DEFAULT_PROFILE_ID,
  EMBEDDED_PAGE_FRAME_GUTTER,
  EMBEDDED_SLOT_HEADER,
  type EmbeddedState,
  type EmbeddedTab,
  type EmbeddedView,
  embeddedPartition,
  embeddedSlotRects,
  embeddedTabPartition,
  embeddedViewRect,
  findViewContainer,
  inlineFavicon,
  insetSlotRects,
  isBlankTab,
  isEmbeddedLayout,
  stageDrawsSlotHeaders,
  neighborZoomStep,
  normalizeEmbeddedUrl,
  PERF_SAMPLE_INTERVAL_DEFAULT_MS,
  PERF_WINDOW_DEFAULT_MS,
  THREAD_HISTORY_MAX,
  THREAD_TRACE_INTERVAL_MS,
  THREAD_TRACE_WINDOW_MS,
  type ThreadRow,
  type ThreadSnapshot,
  normalizePerfSampleInterval,
  normalizePerfWindow,
  planTabClick,
  pointerInsidePage,
  resolveDefaultTabId,
  resolveSlotPages,
  resolveSlotTabs,
  settleSplitPages,
  type EmbeddedDevice,
  type EmbeddedEmulation,
  type EmbeddedGeolocation,
  type EmbeddedViewport,
  type PerfMetric,
  type PerfMetricSummary,
  type StageRect,
  type TabSleepPolicy,
  viewIsOnScreen,
  viewportFitRect,
  ZOOM_STEPS,
} from "@shared/embedded";
import type { FlowRunResult, FlowStep } from "@shared/flows";
import {
  beginDevToolsResizeImpl,
  cellOfImpl,
  closeDevToolsImpl,
  type DevToolsHost,
  dropDevToolsImpl,
  endDevToolsResizeImpl,
  fitPageBesidePanelImpl,
  openDevToolsImpl,
  parkDevToolsImpl,
  placeDevToolsImpl,
  setDevtoolsParkedImpl,
  splitWidthImpl,
  toggleDevToolsForFocusedPageImpl,
} from "./devtools";
import { runEmbeddedFlow } from "./flow-runner";
import {
  BEFOREUNLOAD_HINT,
  clearDialogImpl,
  DIALOG_AUTO_DISMISS_MS,
  DIALOG_BLOCKING_HINT,
  DialogInterruptedError,
  type DialogOpenedInfo,
  dialogOpenedFieldsImpl,
  dialogStatusImpl,
  handleDialogImpl,
  openDialogWaitImpl,
  type PageDialogsHost,
  recordUnloadBlockImpl,
  throwIfDialogOpenImpl,
  trackDialogsImpl,
  withDialogHintImpl,
} from "./page-dialogs";
import {
  announceZoomImpl,
  applyDeviceImpl,
  type PageEmulationHost,
  setDeviceImpl,
  setEmulationImpl,
  setMouseTouchImpl,
  setViewportImpl,
  stopTouchCursorPollerImpl,
  syncTouchCursorPollerImpl,
  tickTouchCursorImpl,
  zoomByImpl,
} from "./page-emulation";
import {
  addInitScriptImpl,
  authProbeImpl,
  authProbeOfIdentityImpl,
  cancelScriptImpl,
  fillLoginImpl,
  findInTabImpl,
  isOnScreenImpl,
  listInitScriptsImpl,
  type PageCaptureHost,
  removeInitScriptImpl,
  replayInitScriptsImpl,
  screenshotImpl,
  stopFindImpl,
  zoomFactorOfImpl,
} from "./page-capture";
import {
  fillFormImpl,
  multiMatchWarning,
  type PageTypingWaitHost,
  typeImpl,
  typeIntoImpl,
  waitImpl,
} from "./page-typing-wait";
import {
  attributesImpl,
  elementInfoImpl,
  findElementsImpl,
  type PageInspectHost,
  probeEventLoopImpl,
  resolveActionTargetImpl,
  snapshotDomImpl,
  visibilityImpl,
} from "./page-inspect";
import {
  clickImpl,
  dragImpl,
  hoverImpl,
  type PagePointerHost,
  pressKeysImpl,
  scrollImpl,
  setCheckedImpl,
  setFilesImpl,
} from "./page-pointer";
import {
  armAiIdleTimerImpl,
  armThreadAiIdleTimerImpl,
  measurePerformanceImpl,
  noteAiActivityImpl,
  type PerfMeasureResult,
  type PerfMonitorHost,
  readPerfHistoryImpl,
  setThreadSamplingImpl,
  showDevtoolsTabImpl,
  startPerfSamplingImpl,
  startThreadSamplingImpl,
  stopPerfSamplingImpl,
  stopThreadSamplingImpl,
  threadSnapshotImpl,
} from "./perf-monitor";
import type { AppSettings, LayoutId, RoleColor, SlotRect } from "@shared/types";
import {
  app,
  BrowserWindow,
  Menu,
  screen,
  session,
  shell,
  WebContentsView,
  type Event as ElectronEvent,
  type InputEvent,
  type Session,
  type WebContents,
} from "electron";
import { EmbeddedCdp, KEY_TABLE, MODIFIER_KEYS, type CdpExecutor } from "./cdp";
import { GuestPageSurface, type PageSurface } from "./surface";
import { GuestCdp, type GuestCdpTarget } from "./guest-cdp";
import { LOGIN_CAPTURE_BINDING, LOGIN_CAPTURE_SCRIPT } from "./login-capture";
import { applyProxyToSession } from "../proxy";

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
const SLEEP_GRACE_DEFAULT_MS = 60_000;
const SLEEP_SWEEP_DEFAULT_MS = 10_000;

/**
 * How long a JavaScript dialog may block its page before it is dismissed.
 *
 * A dialog blocks everything: no DOM read, no click, no screenshot. A caller that
 * opened one and then failed, or a person who walked away, would otherwise leave
 * the page unusable until the tab was closed. 30 seconds is long enough for a
 * human to read a confirm and for an AI step to answer it, and short enough that
 * the page comes back on its own.
 */

/**
 * How long a dispatched wheel event gets to reach the page.
 *
 * A wheel is queued against the compositor, so the page's own `wheel` listener
 * runs on the next compositing frame — not when the CDP command returns. On a
 * page that is being throttled (backgrounded, or a window another window covers)
 * that frame can be a full second away: measured 1007ms between frames and
 * 3068ms from dispatch to the page's listener, while the scroll itself applied
 * in 0ms once the event arrived.
 *
 * The ceiling is deliberately above that measurement: it is only a safety net
 * for a page that will never receive the event at all (one that went away
 * mid-call). Reaching it means the position read-back is the only evidence
 * there is, which is exactly the old behaviour.
 */

/**
 * 对话框挡路时，返回体与报错共用的一句话。
 *
 * 动作工具在对话框打开时返回结构化结果（dialog + hint），读工具把它作为
 * 报错抛出；两种出口都必须说清同一件事：先看弹窗、再答弹窗、然后重试。
 */

/**
 * beforeunload 被拦时的说明。页面没有被阻塞，缺的是一次去留决定。
 */

/**
 * 页面事件循环探针失败时的说明。
 */

/**
 * 「截出来的是一张纯色图」的专用错误。
 *
 * 这种失败没有任何异常信号：没 raster 过的 guest 会把一个尺寸正确、只有一个
 * 颜色的帧当成截图交回来，调用方拿到路径、字节数、没有报错，打开却是一张空白
 * 图。它比超时更危险，因为超时至少会被发现。MCP 层据此返回 `page-busy` 一族
 * 的失败结果，而不是冒充成功。
 */
class FlatCaptureError extends Error {
  readonly flat = true;

  constructor() {
    super("截图内容是一整片纯色，不是这张页面：页面没有产出过画面（窗口最小化后打开的页面常见）。可以稍后重试。");
    this.name = "FlatCaptureError";
  }
}

/**
 * 「对话框在命令执行途中打开」的专用错误。
 *
 * 打开弹窗的那条输入命令在 CDP 层永远等不到回应（实测：modal 打开后
 * `Input.dispatch*` 不 ack），打断等待靠的是 `Page.javascriptDialogOpening`
 * 事件信号。动作工具捕获它换回结构化返回（dialog + hint）；读工具让它
 * 直接冒出去，message 本身就是完整指引。
 */

/**
 * 动作工具被「弹窗打开」打断时，返回体里的结构化片段。
 *
 * 弹窗本身就是那次点击/按键的页面回应，所以 `ok` 仍为 true：动作已送达，
 * 接下来该做的是处理弹窗而不是重试动作。
 */

/**
 * 每个标签页最多同时登记多少个元素句柄。
 *
 * 句柄是轻量定位描述符，但一个失控的循环可以登记到内存爆掉为止；超出就淘汰
 * 最早登记的——被淘汰的 id 此后报「句柄不存在」，重新 find 一次就回来。
 */

/** The sampling knobs in force right now, already range-checked. */
interface PerfConfig {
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

interface TabRecord {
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
   * effective size is {@link viewportOf}, never this field directly.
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
   * a session opens. See {@link ensureConsoleScript}.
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
   *
   * Capped at {@link PAGE_LOG_LIMIT}; dropped lines are counted so a reader can
   * say the history is partial instead of silently showing the tail.
   *
   * `host` marks a line the host produced, not the page ({@link
   * looksLikeHostNoise}); readers filter it out by default.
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
   * page is blocked — measured on 45.2.1, the `Input.dispatchMouseEvent` that
   * opened it never returns, and neither does any `Runtime.evaluate` issued
   * afterwards. A tool that asks "is something in the way" has to answer from
   * this record alone rather than by asking the page.
   *
   * `autoDismiss` is the escape hatch: a caller that never comes back must not
   * leave the page wedged for the rest of the session.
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
     * 后页面照常回答命令（见 {@link recordUnloadBlock}）——这种记录标记为
     * false：输入命令不因它被打断，前置检查也不因它拒绝发命令。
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
  /**
   * Unsubscribes the CDP listener that fills in `dialog`.
   *
   * Per tab because the executor is rebuilt with the carrier while the record
   * survives it — closing a page has to unsubscribe, or the listener outlives
   * the page it describes.
   */
  dialogListener?: () => void;
  /**
   * 输入命令挂着的「对话框已打开」一次性信号（`withDialogHint` 创建）。
   *
   * `Page.javascriptDialogOpening` 到达时 resolve：正在等待的输入命令立刻
   * 返回，而不是等它自己的 30 秒上限——对话框打开的那条输入命令在 CDP 层
   * 永远等不到回应（实测），靠事件信号打断是唯一及时的路。命令收尾时若
   * 信号还是自己建的这份就删掉；并发命令共享同一份，谁后完成谁删。
   */
  dialogWait?: { promise: Promise<void>; resolve: () => void };
  /**
   * navigate 挂着的「离开被 beforeunload 拦下」一次性信号。
   *
   * 拦截发生时 navigate 还在等加载完成，不靠这条信号就得等满 10 秒超时才
   * 返回——而拦截本身几毫秒内就已成事实。
   */
  unloadWait?: { promise: Promise<void>; resolve: () => void };
  /**
   * handle_browser_dialog(accept: true) 对一条 beforeunload 记录的「放行」标记。
   *
   * Electron 的 will-prevent-unload 在事件派发返回时就把去留定了，异步的
   * preventDefault 不起作用；放行只能带着这个标记把被拦的导航重发一遍，
   * 再触发的拦截在 {@link recordUnloadBlock} 里同步消费掉它。did-navigate
   * 是兜底清理，防止标记在异常路径上残留。
   */
  unloadAnswer?: "leave";
  /**
   * navigate 正在发起的这次导航的目标地址。
   *
   * will-prevent-unload 事件不带去向（Electron 45 的监听器签名只有 event），
   * 主进程自己发起的导航只有这里知道；{@link recordUnloadBlock} 把它抄进
   * beforeunload 记录的 blockedTarget，供 accept=true 重发。navigate 收尾
   * 即清：拦截若发生，发生在 loadURL 返回之前，记录里已经抄走了一份。
   */
  pendingUnloadNav?: string;
  /**
   * 本页装了登录捕获绑定，绑定事件要求会话保持附加才会送达。
   *
   * 由 {@link installLoginCapture} 声明，是否真的钉住由 syncSessionHold 的
   * 统一谓词裁决——各功能直接调 holdSession 会互相冲掉。
   */
  loginCaptureHold?: boolean;
  /**
   * The DevTools panel this app hosts for the page, when one exists.
   *
   * A guest cannot hand its tools to a `<webview>` — `setDevToolsWebContents`
   * needs a `WebContents` the embedder owns outright, and a guest is sandboxed
   * by its embedder, so a webview host never receives the `DevToolsHost` binding
   * and renders the front-end with no connection to anything. The panel
   * therefore stays a native `WebContentsView` laid out by this manager *beside*
   * the page's cell: the page keeps the left part, the tools take the right, and
   * the renderer draws the drag handle in the gap between the two.
   */
  devtools?: DevToolsRecord;
  /** Monotonic per page, so an in-flight setup step can detect a newer panel. */
  devtoolsGeneration?: number;
  /**
   * 本标签页登记过的元素句柄（`find_browser_element` 的产物），id → 存储的定位
   * 描述符。
   *
   * **句柄是定位描述符的持久化，不是节点身份。** 登记时不保存任何 DOM 引用或
   * backendNodeId——页面一重渲染它们就全部失效。使用时用存储的 locator 在当前
   * 文档里重新解析；定位命中的元素换了 DOM 节点没关系，「同一定位描述的同一
   * 逻辑元素」还在原处。定位命中多个时，按句柄记住的文本特征（登记时或上次
   * 命中时选中那一项的文本，见 `trait`）对齐；对不齐就报「匹配 N 个」，不猜。
   *
   * 只存在内存里，随标签页消亡；跨标签页永不共享——句柄 id 只在本 tab 的这张
   * 表里有效，别的表查不到就报「句柄不存在」。
   */
  elementHandles?: Map<string, { locator: ElementTarget; trait: string | null; createdAt: string }>;
  /** 句柄 id 的页内自增序列，保证 id 单调唯一。 */
  elementHandleSeq?: number;
  /**
   * 导航前存在、导航后失效的句柄 id。
   *
   * 拿它区分「页面已导航，句柄失效，请重新 find」（id 在这里）与「句柄不存在」
   * （哪里都没有）——前者指引重查，后者说明参数就给错了，两种修法不同。
   */
  staleHandleIds?: Set<string>;
}

interface DevToolsRecord {
  view: WebContentsView;
  /** Fraction of the cell the panel takes; the page gets the rest. */
  width: number;
  /** Value of `TabRecord.devtoolsGeneration` when this panel was created. */
  generation: number;
}

interface ViewRecord extends EmbeddedView {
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
  /**
   * Credentials for one identity, or the specific reason they are unavailable.
   *
   * The reason is part of the contract rather than "undefined means missing":
   * an account that inherits a site default and a site that never got one used
   * to produce the same "no password" toast, which points at the wrong dialog
   * half the time. Whatever this reports is shown to the user verbatim.
   */
  resolveLogin?: (identityId: string) => Promise<ResolveLoginResult>;
  onStateChange?: (state: EmbeddedState) => void;
  /** Asks the renderer to switch to the browser page. */
  onShowPage?: () => void;
  /**
   * Never raise the host window.
   *
   * Set by automated runs, which drive a real app on a machine somebody is
   * working on. Raising the window is a user-facing courtesy — "you asked for
   * this page, here it is" — and a test asking for a page is not a user.
   */
  headless?: boolean;
  /**
   * Put parked pages to sleep once they have been idle for a while.
   *
   * A page parked off the window is still "visible" to Chromium, so the stock
   * background throttling never fires while the app window itself is on screen,
   * and neither CPU throttling nor `setVisible(false)` stops a rAF-driven
   * scene (both measured). What does is CDP `Page.setWebLifecycleState:
   * "frozen"` — it suspends the page's JavaScript entirely (an evaluate against
   * a frozen page never returns), which stops the scene's timers and render
   * loop with it. The sweep freezes a parked page once its grace has lapsed
   * and no CDP command is in flight; the first CDP command of an AI burst wakes
   * it before the command runs (`GuestCdp`'s activity hook awaits the wake),
   * and re-staging or navigation wakes it too. A page can opt out with
   * `sleepPolicy: "never"`. Headless runs keep this off: their timing
   * assertions assume pages run unthrottled.
   */
  aiIdleFreeze?: boolean;
  /** How long AI traffic keeps a parked page awake; defaults to 60 seconds. */
  sleepGraceMs?: number;
  /** How often the sleep sweep runs; defaults to 10 seconds. */
  sleepSweepMs?: number;
  /**
   * How long a JavaScript dialog may block its page before it is dismissed.
   *
   * An option rather than a constant so an e2e can compress it instead of
   * waiting 30 seconds per case.
   */
  dialogAutoDismissMs?: number;
  /**
   * Whether a flow's raw `cdp` step may use the optional tier.
   *
   * A function, not a boolean: flows run long after the browser was
   * constructed, and the setting can change in between. Reading it per run is
   * what makes "the setting is off now" mean what the user expects.
   */
  flowCdpExtended?: () => boolean;
  /**
   * Hosts pages as `<webview>` nodes owned by the renderer.
   *
   * Required, not optional: the guest is the only carrier. Keeping a second one
   * around meant every layout path carried a branch for moving native views that
   * no longer existed, and those branches were what silently parked pages over
   * the chrome whenever a new overlay forgot to announce itself.
   */
  guests: GuestHost;
  /**
   * 拆窗（页面承载到独立 OS 窗口）的窗口簿记，主进程装配时注入。
   *
   * 管理器只问三件事：这个页面是否在弹窗里（布局与截图路径据此分流）、弹窗的
   * 内容区与可见性（bounds 记录与在屏判断）、承载窗口是谁（截图 prime 指路）。
   * 换代挂载序列在 {@link EmbeddedBrowser.remountCarrier}，窗口生命周期在
   * PopoutManager（popout.ts）。
   */
  popouts?: PopoutDirector;
  /** Persists a runtime layout change back to the view definition. */
  onViewLayoutChange?: (viewDefinitionId: string, layoutId: LayoutId) => void;
  onFocusTab?: (tabId: string) => void;
  /**
   * A login form was submitted inside an embedded page.
   *
   * The password travels from page to main through a CDP binding, never through
   * the app's renderer; the callback is where it is turned into a vault entry.
   */
  onLoginCaptured?: (capture: {
    tabId: string;
    username: string;
    password: string;
    origin: string;
    path: string;
    /** Tenant and any other fields the form asked for, as typed. */
    extraFields?: { label: string; value: string }[];
  }) => void;
  /**
   * Proxy settings for the partitions this browser creates.
   *
   * Each identity and each clean session has its own partition, and Chromium
   * keeps proxy rules per partition — so the same settings have to be pushed to
   * every one of them, and again whenever they change. A page loaded before the
   * change keeps the proxy it started with; a reload picks up the new one, which
   * is how a normal browser behaves.
   */
  proxy?: () => Pick<AppSettings, "proxyMode" | "proxyUrl" | "proxyBypass">;
  /**
   * A session partition was just configured.
   *
   * Downloads live on the session, not the page, so the download manager has to
   * hook every partition this surface creates — identity partitions and clean
   * sessions alike.
   */
  onSessionReady?: (ses: Session) => void;
}

/** Scheme + host of a URL, or "" for anything that does not parse. */
function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

/**
 * 直连定位命中多个时的非致命提醒。
 *
 * 直连路径的历史行为是「取排名第一的元素」，保持不变——把它改成报错会让每一
 * 个组件库页面的常规调用都失败。但静默取第一个正是试运行里点错元素的那类事故：
 * 调用方有权知道「匹配不止一个」。页内 resolveTarget 现在随命中带回 matchCount，
 * count > 1 时把它翻成一句话。句柄路径的严格归属（对齐或报「匹配 N 个」）在
 * resolveActionTarget 里已经完成，解析成功带显式 nth 重新定位；调用方自己给了
 * nth 的同理——两者都不再重复提醒。
 */

/**
 * Whether two URLs address the same document.
 *
 * Used only to recognise that a navigation arrived: absolute vs relative form
 * and a trailing slash are the same page, while a genuinely different path is
 * not. Query and hash are ignored — a login bounce keeps them different on
 * purpose, and treating that as "still navigating" would time out.
 */
function sameDocumentUrl(actual: string, expected: string): boolean {
  try {
    const a = new URL(actual);
    const b = new URL(expected);
    const trim = (path: string) => path.replace(/\/+$/, "") || "/";
    return a.origin === b.origin && trim(a.pathname) === trim(b.pathname);
  } catch {
    return actual === expected;
  }
}

/**
 * Has a navigation landed?
 *
 * Exported because the rule is easy to get subtly wrong and the cost of getting
 * it wrong is invisible: a comparison that only accepted the requested address
 * made every login page (`/` → `/login`, `/login` → `/home`) sit out the whole
 * ten-second deadline. It did not fail, it just felt like the app was slow.
 *
 * Three ways to have arrived:
 *  1. the address we asked for, trailing slash aside;
 *  2. any *other* address, once the document is parsed — the redirect case;
 *  3. when we do not know where we started, only (1) is trustworthy.
 */
export function navigationArrived(input: {
  href: string;
  state: string;
  wanted: string;
  startedFrom?: string;
}): boolean {
  const parsed = input.state === "interactive" || input.state === "complete";
  if (!parsed) return false;
  if (input.href === input.wanted || sameDocumentUrl(input.href, input.wanted)) return true;
  // A redirect: the page is no longer on the document it left, which is enough
  // to say the navigation we asked for has happened.
  return Boolean(input.startedFrom) && input.href !== input.startedFrom;
}

/**
 * The in-app browser surface.
 *
 * Pages are `<webview>` guests owned by the window's renderer, so a whole cast
 * of accounts fits on one screen without opening a system window each. This class
 * decides where each page goes and drives it over CDP; the renderer draws both
 * the chrome (tab strip, per-slot header, sidebar) and the page nodes.
 *
 * Only one view is on stage at a time: a view is a shared screen region, and
 * every view keeps its own grid layout and focused slot while it is off screen.
 *
 * Session partitions are per identity and separate from the external browser's
 * profile directory on purpose — see `embeddedPartition`.
 */
/**
 * Moves one instance's whole page block before/after another instance's block.
 *
 * The tab array is the global order every list reads: the account bar takes the
 * first page per instance, the strip filters per instance, so moving the block
 * reorders the rail without disturbing any per-instance page order. Returns
 * `null` when nothing should change — dragging an instance onto itself, or onto
 * a target that does not exist.
 *
 * Instances can interleave in this array (open A, open B, open another tab in A),
 * and that is fine: both readers derive their orders per instance, so inserting
 * the block beside the anchor's first (or last) page keeps every view honest.
 * Exported for tests — the surrounding class carries a real window, and this
 * logic is pure.
 */
export function reorderInstanceBlock<T extends { id: string; instanceId: string }>(
  tabs: T[],
  sourceInstanceId: string,
  targetInstanceId: string,
  edge: "before" | "after",
): T[] | null {
  if (sourceInstanceId === targetInstanceId) return null;
  const block = tabs.filter((tab) => tab.instanceId === sourceInstanceId);
  if (!block.length) return null;
  if (!tabs.some((tab) => tab.instanceId === targetInstanceId)) return null;
  const sourceIds = new Set(block.map((tab) => tab.id));
  const rest = tabs.filter((tab) => !sourceIds.has(tab.id));
  let insertAt: number;
  if (edge === "before") {
    insertAt = rest.findIndex((tab) => tab.instanceId === targetInstanceId);
  } else {
    insertAt = 0;
    for (const [index, tab] of rest.entries()) {
      if (tab.instanceId === targetInstanceId) insertAt = index + 1;
    }
  }
  const next = [...rest];
  next.splice(insertAt, 0, ...block);
  return next;
}

export class EmbeddedBrowser {  private host: BrowserWindow | null = null;
  /** Polls the system pointer while a touch page is on stage. */
  private touchCursorTimer?: ReturnType<typeof setInterval>;

  /** The renderer-side page host. Always present; see `EmbeddedBrowserOptions`. */
  private get guests(): GuestHost {
    return this.options.guests;
  }
  private tabs: TabRecord[] = [];
  private views: ViewRecord[] = [];
  /** Active page per browser instance; the page a slot shows. */
  private instanceActive = new Map<string, string>();
  /**
   * Instances opened as a deliberate clean session.
   *
   * Kept out of `TabRecord` because it is a property of the instance (the shared
   * session), not of a page: every page this instance opens has to stay in the
   * same throwaway partition, or a popup mid-flow would silently switch to the
   * daily profile.
   */
  private cleanInstances = new Set<string>();
  /**
   * Profile each instance was opened under.
   *
   * Also per instance rather than per page, and for the same reason as `clean`:
   * a popup must inherit the profile its opener lives in, or completing an OAuth
   * handshake would drop the resulting cookie into a different jar than the page
   * that started it. Absent means the built-in default profile.
   */
  private instanceProfiles = new Map<string, string>();
  /** Instances whose profile is ephemeral (nothing survives the process). */
  private ephemeralInstances = new Set<string>();
  private activeTabId: string | undefined;
  private activeViewId: string | undefined;
  private stage: StageRect | null = null;
  /** Last stage size, kept so off-screen pages keep a realistic viewport. */
  private lastStage: StageRect | null = null;
  /**
   * Last window content size that was actually readable.
   *
   * The window can be briefly unmeasurable (hidden to the tray), and keeping the
   * last real value beats any fallback: the size decides whether a page counts
   * as visible, which decides which screenshot path is taken.
   */
  private lastContentSize: { width: number; height: number } | null = null;
  private pendingState = false;
  /**
   * Broadcasts held back while a multi-page operation is in flight.
   *
   * A view launch creates several pages one after another, and each page
   * published its own state: first the new (still empty) view on stage, then one
   * broadcast per page as it arrived. Every intermediate state is legitimate on
   * its own, but the renderer draws each one, so the stage went blank for ~120ms
   * and then filled in cell by cell — what a user sees as the page flickering.
   *
   * Counted rather than boolean: launches can overlap with an AI tool opening a
   * page of its own, and whoever finishes last has to be the one that flushes.
   */
  private stateHold = 0;
  private stateHeld = false;
  /** True while a stage-covering menu has the docked DevTools panels parked. */
  private devtoolsParked = false;
  /**
   * The DevTools front-end language was seeded in this run.
   *
   * Priming loads the front-end once before the panel exists; doing that for
   * every panel would double the first paint of each new DevTools view.
   */
  private devtoolsLanguagePrimed = false;
  private viewSeq = 0;
  /** AI 开页的创建序号发号器，见 `TabRecord.aiOpenSeq`。 */
  private aiTabSeq = 0;
  /**
   * Rebuilds in flight, one per page at most.
   *
   * The ticket lets a close cancel a rebuild that is already waiting for the
   * old front-end to die: without it, closing the panel during that wait let the
   * rebuild bring it back a moment later.
   */
  private devtoolsRebuilds = new Map<string, { cancelled: boolean }>();
  /** Default zoom for pages that have not been adjusted by hand. */
  private defaultZoom = 100;
  /**
   * Sampling cadence and chart window, mirrored from settings.
   *
   * Held here rather than read from settings at each tick: the sampler runs in a
   * timer chain on the main thread, and reaching into the settings store from
   * there would make every 200ms tick depend on disk-backed state.
   */
  private perfConfig: PerfConfig = {
    intervalMs: PERF_SAMPLE_INTERVAL_DEFAULT_MS,
    windowMs: PERF_WINDOW_DEFAULT_MS,
  };
  /**
   * How long an AI-owned sampler keeps running after the last AI page activity.
   *
   * This is the honest answer to "how far back does a performance read see":
   * sampling covers AI activity plus this tail, not the page's whole lifetime.
   * A tail this long covers the common "act, then ask how the act went" pattern;
   * beyond it the numbers simply do not exist, and the tools say so rather than
   * implying a window that is not there.
   */
  private perfAiIdleMs = 15_000;
  /**
   * Workspace default fixed viewport, mirrored from settings.
   *
   * `undefined` means adaptive. Kept here rather than read from settings on
   * demand because `applyLayout` runs on every geometry change and must not
   * touch the workspace store.
   */
  private defaultViewport: EmbeddedViewport | undefined;
  /**
   * Downloaded icons, keyed by source URL.
   *
   * Many pages of one site share an icon and a site re-reports it on every
   * navigation, so fetching per event would hit the network far more than
   * needed. Bounded because the entries hold base64 payloads.
   */
  private faviconCache = new Map<string, { data: string; fetched: number }>();
  /**
   * Per-page AI activity bookkeeping for the parked-page sleep.
   *
   * `aiActiveUntil` records how long CDP traffic keeps a page exempt from the
   * sweep; `frozenTabs` tracks pages currently frozen (JavaScript suspended);
   * `stagedTabs` mirrors "which pages are on stage right now" (recomputed by
   * `applyLayout`, the one placement authority) so the sweep never freezes a
   * page the user is looking at. All three are runtime-only: a restart starts
   * from scratch.
   */
  private aiActiveUntil = new Map<string, number>();
  private frozenTabs = new Set<string>();
  private stagedTabs = new Set<string>();
  private freezeSweep: NodeJS.Timeout | undefined;
  /** The two sleep timings, from options so an e2e can compress them. */
  private readonly sleepGraceMs: number;
  private readonly sleepSweepMs: number;
  /** The live split drag, if one is in progress. */
  private devtoolsResize:
    | {
        timer: NodeJS.Timeout;
        listeners: Array<{
          contents: WebContents;
          handler: (event: ElectronEvent, input: InputEvent) => void;
        }>;
      }
    | undefined;

  constructor(private readonly options: EmbeddedBrowserOptions) {
    this.sleepGraceMs = options.sleepGraceMs ?? SLEEP_GRACE_DEFAULT_MS;
    this.sleepSweepMs = options.sleepSweepMs ?? SLEEP_SWEEP_DEFAULT_MS;
    // The sweep must exist from construction, not from the first CDP command:
    // it used to be armed lazily inside `markCdpActivity`, so a session with no
    // AI traffic — the common one — never froze anything at all.
    if (options.aiIdleFreeze) {
      this.freezeSweep = setInterval(() => this.sweepFrozenCandidates(), this.sleepSweepMs);
      this.freezeSweep.unref?.();
    }
  }

  /**
   * Applies the global zoom setting.
   *
   * Pages with no override follow it, so changing the setting is visible on
   * every untouched page immediately. A page the user zoomed by hand keeps its
   * factor: silently resetting it would undo exactly what the keystroke was for.
   */
  setDefaultZoom(percent: number): void {
    const next = clampZoom(percent);
    if (next === this.defaultZoom) return;
    this.defaultZoom = next;
    for (const tab of this.tabs) {
      if (tab.zoomOverride !== undefined) continue;
      this.applyZoom(tab, next);
    }
    this.emitState();
  }

  /**
   * Sets the workspace default fixed viewport.
   *
   * Pages that made no viewport choice of their own follow it — that is the
   * whole point of having a default, and it is what makes "set it once, look at
   * four accounts at 390×844" one action instead of four. Pages that pinned
   * their own size (`viewportOverride` is an object) or explicitly opted out
   * (`null`) are left alone.
   *
   * Clearing it has to hand the zoom factor back. While a viewport is active the
   * fit scale *owns* `webContents` zoom, so a page that stops having a fixed size
   * keeps rendering at that scale unless it is reset here — and the chrome, which
   * reads `zoomOverride ?? defaultZoom`, would truthfully report 100% while the
   * page was still shrunk. Reported as "the zoom says 100% but it is not".
   */
  setDefaultViewport(size: EmbeddedViewport | undefined): void {
    if (
      this.defaultViewport?.width === size?.width &&
      this.defaultViewport?.height === size?.height
    ) {
      return;
    }
    this.defaultViewport = size;
    for (const tab of this.tabs) {
      // A page that made its own choice does not follow the default either way.
      // "Its own choice" means a size or a deliberate opt-out — both leave the
      // page at a zoom someone else decided. What must not survive either way is
      // the fit scale: it is a property of having *been* fitted, and once no
      // viewport applies it silently keeps the page shrunk at the old factor.
      if (tab.viewportOverride !== undefined) {
        if (!this.viewportOf(tab)) {
          delete tab.viewportScale;
          this.applyZoom(tab, tab.zoomOverride ?? this.defaultZoom);
        }
        continue;
      }
      if (this.viewportOf(tab)) continue;
      delete tab.viewportScale;
      this.applyZoom(tab, tab.zoomOverride ?? this.defaultZoom);
    }
    this.applyLayout();
    this.emitState();
  }

  /**
   * Applies the sampling settings.
   *
   * Both numbers are read at sampling time rather than captured when a page is
   * created, so a change has to reach the samplers already running. They are
   * restarted rather than re-tuned in place: the interval lives in a `setTimeout`
   * chain and the window decides what history is kept, and a chart drawn half at
   * one cadence and half at another has a subtle lie in its x axis — the gap
   * between two points would not mean what the spacing says.
   *
   * The restart is cheap and only affects pages whose panel is showing the
   * performance tab, because that is the only time a sampler exists for the
   * panel. An AI-owned sampler is left alone: it has its own cursor and the agent
   * is mid-measurement.
   */
  setPerfConfig(config: { intervalMs?: number; windowMs?: number }): void {
    const next: PerfConfig = {
      intervalMs: normalizePerfSampleInterval(config.intervalMs ?? this.perfConfig.intervalMs),
      windowMs: normalizePerfWindow(config.windowMs ?? this.perfConfig.windowMs),
    };
    if (
      next.intervalMs === this.perfConfig.intervalMs &&
      next.windowMs === this.perfConfig.windowMs
    ) {
      return;
    }
    this.perfConfig = next;
    for (const tab of this.tabs) {
      if (tab.perf?.owner !== "panel") continue;
      void this.startPerfSampling(tab, "panel");
    }
  }

  /**
   * The size a page actually renders at.
   *
   * One resolution order for the whole surface: a device wins over everything —
   * it *is* a size, and the page has been told to lay out at exactly that size —
   * then an explicit page choice, then the workspace default, then the cell.
   * Every reader (`describe`, `placePageSurface`, `applyZoom`, `zoomBy`) goes
   * through this so the chrome and the geometry can never disagree.
   */
  private viewportOf(tab: TabRecord): EmbeddedViewport | undefined {
    if (tab.device) return { width: tab.device.width, height: tab.device.height };
    if (tab.viewportOverride !== undefined) return tab.viewportOverride ?? undefined;
    return this.defaultViewport;
  }

  /** Binds the surface to the main window; safe to call again on recreation. */
  attach(win: BrowserWindow): void {
    if (this.host === win) return;
    this.host = win;
    this.stage = null;
    // A destroyed window takes its child views with it; drop the records rather
    // than keeping handles to closed renderers.
    win.once("closed", () => {
      if (this.host !== win) return;
      this.stopTouchCursorPoller();
      this.host = null;
      this.stage = null;
      this.closeAllTabs();
      this.emitState();
    });
    // Parked pages sit just past the content edge, so shrinking the window would
    // pull them back inside and paint them over whatever page is showing. A full
    // re-layout re-parks them and then puts the page on stage back with the last
    // known stage rect; the renderer's resize observer corrects that rect a
    // moment later. Doing only the parking would leave the stage blank during
    // the drag.
    win.on("resize", () => {
      if (this.host !== win) return;
      this.applyLayout();
      this.syncTouchCursorPoller();
    });
    win.on("focus", () => this.syncTouchCursorPoller());
    win.on("blur", () => this.stopTouchCursorPoller());
    win.on("minimize", () => {
      this.stopTouchCursorPoller();
      // The stage is no longer showing anything, so its page joins the sleep
      // candidates immediately instead of waiting out the next sweep tick.
      this.sweepFrozenCandidates();
    });
    win.on("restore", () => {
      this.syncTouchCursorPoller();
      // Whatever the sweep froze while the window was down comes back with it.
      this.wakeStagedTabs();
    });
    // 托盘收纳走 hide：与最小化同一语义——用户看不见舞台，台上页照常入冻；
    // 唤醒对称地发生在 show。
    win.on("hide", () => this.sweepFrozenCandidates());
    win.on("show", () => {
      if (win.isMinimized()) return;
      this.wakeStagedTabs();
    });
    this.sendState();
  }

  /** Wakes every page the stage is holding: they are visible again. */
  private wakeStagedTabs(): void {
    for (const id of this.stagedTabs) void this.wakeTab(id);
  }

  isOpen(): boolean {
    return Boolean(this.host && !this.host.isDestroyed());
  }

  state(): EmbeddedState {
    return {
      tabs: this.tabs.map((tab) => this.describe(tab)),
      views: this.views.map((view) => this.describeView(view)),
      ...(this.activeTabId ? { activeTabId: this.activeTabId } : {}),
      ...(this.activeViewId ? { activeViewId: this.activeViewId } : {}),
      ...(this.devtoolsParked ? { devtoolsParked: true } : {}),
      carrier: "guest",
    };
  }

  private describe(tab: TabRecord): EmbeddedTab {
    const contents = tab.view?.webContents;
    const effectiveViewport = this.viewportOf(tab);
    const pending = !contents || contents.isDestroyed();
    const audible = Boolean(contents && !contents.isDestroyed() && contents.isCurrentlyAudible());
    const frozen = this.frozenTabs.has(tab.id);
    // The published reason comes from the same fact assembly the sweep reads,
    // so what a tool result says about a page can never disagree with what the
    // sweep would do to it. A carrier-less page has no facts and publishes none.
    const sleepExempt = frozen
      ? undefined
      : (() => {
          const now = Date.now();
          const candidate = this.sleepFacts(tab, now);
          return candidate ? sleepExemptReason(candidate, now) : undefined;
        })();
    const clean = this.cleanInstances.has(tab.instanceId);
    /*
     * The default profile is not a missing value.
     *
     * Leaving `profileId` absent made readers infer the profile from the
     * partition string, whose legacy literal contains "clean". A page that is
     * neither an identity nor a throwaway is the built-in default profile, so
     * say that explicitly.
     */
    const profileId =
      this.instanceProfiles.get(tab.instanceId) ??
      (clean || tab.identityId ? undefined : EMBEDDED_DEFAULT_PROFILE_ID);
    return {
      id: tab.id,
      ...(tab.identityId ? { identityId: tab.identityId } : {}),
      ...(tab.siteId ? { siteId: tab.siteId } : {}),
      label: tab.label,
      ...(tab.color ? { color: tab.color } : {}),
      url: tab.url,
      title: tab.title,
      ...(tab.favicon ? { favicon: tab.favicon } : {}),
      loading: tab.loading,
      canGoBack: this.safeNav(tab, "canGoBack"),
      canGoForward: this.safeNav(tab, "canGoForward"),
      ...(tab.viewId ? { viewId: tab.viewId } : {}),
      origin: tab.origin,
      instanceId: tab.instanceId,
      ...(tab.openerId ? { openerId: tab.openerId } : {}),
      ...(clean ? { clean: true } : {}),
      ...(profileId ? { profileId } : {}),
      partition: this.partitionOf(tab),
      active: this.instanceActive.get(tab.instanceId) === tab.id,
      ...(this.options.popouts?.has(tab.id) ? { popout: true } : {}),
      ...(tab.muted ? { muted: true } : {}),
      ...(audible ? { audible: true } : {}),
      ...(tab.everAudible ? { everAudible: true } : {}),
      ...(frozen ? { sleeping: true } : {}),
      ...(sleepExempt ? { sleepExempt } : {}),
      ...(tab.dialog
        ? {
            dialog: {
              type: tab.dialog.type,
              message: tab.dialog.message,
              ...(tab.dialog.defaultPrompt ? { defaultPrompt: tab.dialog.defaultPrompt } : {}),
            },
          }
        : {}),
      ...(tab.sleepPolicy ? { sleepPolicy: tab.sleepPolicy } : {}),
      // In viewport mode the fit scale *is* the effective zoom; reporting the
      // untouched override here would make the chrome claim 100% while the
      // page actually renders at the fit factor. `viewport` is the *effective*
      // size so the menu can mark the active row; `viewportOverride` is what
      // the page itself chose, which the menu needs to show "inherit".
      zoom: effectiveViewport
        ? Math.round((tab.viewportScale ?? 1) * 100)
        : (tab.zoomOverride ?? this.defaultZoom),
      ...(effectiveViewport ? { viewport: effectiveViewport } : {}),
      ...(tab.viewportOverride === undefined
        ? {}
        : { viewportOverride: tab.viewportOverride ?? null }),
      ...(tab.device ? { device: { ...tab.device } } : {}),
      devtoolsOpen: this.devtoolsOpen(tab),
      ...(tab.devtools ? { devtoolsWidth: tab.devtools.width } : {}),
      ...(tab.devtoolsTab ? { devtoolsTab: tab.devtoolsTab } : {}),
      // No bounds while the carrier is still being created: the renderer uses
      // the absence to mean "not laid out yet" and keeps the node hidden until
      // a real rect arrives, instead of placing it at 0×0.
      ...(pending
        ? {}
        : {
            bounds: (() => {
              const rect = tab.view.getBounds();
              return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
            })(),
            /*
             * The cell is published for the resize frame, and only while the
             * page is actually on stage: a parked page keeps the cell it had
             * before it left, which would describe a box nothing is fitted into.
             * Converted to the same stage-relative space as `bounds` so the
             * renderer can compare the two without a second origin.
             */
            ...(tab.fitCell && this.stage && this.stagedTabs.has(tab.id)
              ? {
                  cell: {
                    x: tab.fitCell.x - this.stage.x,
                    y: tab.fitCell.y - this.stage.y,
                    width: tab.fitCell.width,
                    height: tab.fitCell.height,
                  },
                }
              : {}),
          }),
    };
  }

  /**
   * Whether this page has a panel open.
   *
   * Answered from our own record, not from `isDevToolsOpened()`: once the tools
   * are handed a `WebContents` of ours through `setDevToolsWebContents`, Electron
   * no longer reports them as "this page's DevTools" and the getter stays false
   * for a panel that is running and visible. Measured on Electron 45.
   *
   * Reported as open only while the panel is actually docked. A panel whose page
   * left the stage is parked at 0×0 — it still exists, so `tab.devtools` is the
   * wrong answer: the renderer draws the drag seam from this flag, and a seam
   * over a page with no panel beside it is a handle that moves nothing. A blank
   * page never docks one at all (`cellOf` refuses: the app draws that surface,
   * not the guest), so it reports closed however many times it was clicked.
   */
  private devtoolsOpen(tab: TabRecord): boolean {
    return Boolean(tab.devtools) && this.cellOf(tab) !== undefined;
  }

  private describeView(view: ViewRecord): EmbeddedView {
    return {
      id: view.id,
      name: view.name,
      ...(view.color ? { color: view.color } : {}),
      ...(view.viewDefinitionId ? { viewDefinitionId: view.viewDefinitionId } : {}),
      layoutId: view.layoutId,
      ...(view.slotRects?.length ? { slotRects: view.slotRects.map((rect) => ({ ...rect })) } : {}),
      slotTabs: [...view.slotTabs],
      ...(view.slotPages?.some(Boolean) ? { slotPages: [...view.slotPages] } : {}),
      ...(view.launching ? { launching: { ...view.launching } } : {}),
      collapsed: view.collapsed,
      ...(view.focusedTabId ? { focusedTabId: view.focusedTabId } : {}),
    };
  }

  private safeNav(tab: TabRecord, direction: "canGoBack" | "canGoForward"): boolean {
    try {
      const history = tab.view.webContents.navigationHistory;
      return direction === "canGoBack" ? history.canGoBack() : history.canGoForward();
    } catch {
      return false;
    }
  }

  /** Raises the main window and asks its renderer to show the browser page. */
  focusPage(): void {
    const host = this.host;
    // Still tell the renderer which page to show — the window just does not come
    // forward, so an automated run leaves the desktop alone.
    if (this.options.headless) {
      this.options.onShowPage?.();
      return;
    }
    if (!host || host.isDestroyed()) return;
    if (host.isMinimized()) host.restore();
    host.show();
    host.focus();
    this.options.onShowPage?.();
  }

  /** The renderer reports where the views may paint. */
  setStage(stage: StageRect | null): void {
    this.stage = stage;
    if (stage) this.lastStage = stage;
    this.applyLayout();
    if (stage) this.syncTouchCursorPoller();
    else this.stopTouchCursorPoller();
    /*
     * The renderer draws a guest from `bounds`, so a layout change only reaches
     * the screen through a state broadcast. Without this the nodes kept the
     * rect they were given before the run dock opened and covered it: the dock
     * looked dead to the pointer, and dragging its resize handle started on the
     * handle and then entered a page's box.
     */
    this.sendState();
  }

  // ---------- views ----------

  private findView(viewId: string): ViewRecord | undefined {
    return this.views.find((view) => view.id === viewId);
  }

  /**
   * The view container a tool or the chrome means by `viewId`.
   *
   * Two kinds of id reach here. The chrome and the surface's own code name the
   * on-stage container; an AI client has either kind in hand — `list_views`
   * gives saved view definition ids, `list_browser_tabs` gives container ids —
   * and both are "the view" to it. The rule itself lives in `findViewContainer`.
   */
  private requireView(viewId: string): ViewRecord {
    const view = findViewContainer(this.views, viewId, this.activeViewId);
    if (!view) {
      throw new Error(
        `视图不存在：${viewId}（保存的视图用 list_views 查，已打开的视图用 list_browser_tabs 的 views 查）`,
      );
    }
    return view;
  }

  private activeView(): ViewRecord | undefined {
    return this.activeViewId ? this.findView(this.activeViewId) : undefined;
  }

  private viewTabs(viewId: string): TabRecord[] {
    return this.tabs.filter((tab) => tab.viewId === viewId);
  }

  /** Pages of one browser instance, in creation order. */
  private instanceTabs(instanceId: string): TabRecord[] {
    return this.tabs.filter((tab) => tab.instanceId === instanceId);
  }

  /** The page id that doubles as the instance id. */
  private instanceRoot(instanceId: string): TabRecord | undefined {
    return this.tabs.find((tab) => tab.id === instanceId) ?? this.instanceTabs(instanceId)[0];
  }

  /** Profile an instance was opened under; absent means the built-in default. */
  private profileOfInstance(instanceId: string): string | undefined {
    return this.instanceProfiles.get(instanceId);
  }

  /** Page the instance is currently showing; falls back to its first page. */
  private activePageOf(instanceId: string): TabRecord | undefined {
    const activeId = this.instanceActive.get(instanceId);
    return (
      (activeId ? this.tabs.find((tab) => tab.id === activeId) : undefined) ??
      this.instanceRoot(instanceId)
    );
  }

  /**
   * Page a slot actually shows.
   *
   * `slotTabs` names the instance; `slotPages` pins which of its pages that cell
   * displays. A pin is what makes side-by-side comparison of one account work:
   * the same instance in two cells, each showing a different page. Without a pin
   * the cell follows the instance's active page, which is right for the ordinary
   * one-cell-per-instance case.
   *
   * The pin is validated against the instance in that slot, so a closed page or
   * a reshuffled instance cannot leave a cell pointing at a stranger.
   */
  private pageForSlot(view: ViewRecord, index: number): TabRecord | undefined {
    const rootId = view.slotTabs[index];
    if (!rootId) return undefined;
    const root = this.findTab(rootId);
    const instanceId = root?.instanceId ?? rootId;
    const pinnedId = view.slotPages?.[index];
    if (pinnedId) {
      const pinned = this.findTab(pinnedId);
      if (pinned && pinned.instanceId === instanceId) return pinned;
    }
    return this.activePageOf(instanceId);
  }

  /** One representative (the root) per instance inside a view. */
  private viewRoots(viewId: string): TabRecord[] {
    const seen = new Set<string>();
    const roots: TabRecord[] = [];
    for (const tab of this.tabs) {
      if (tab.viewId !== viewId || seen.has(tab.instanceId)) continue;
      seen.add(tab.instanceId);
      const root = this.instanceRoot(tab.instanceId);
      if (root) roots.push(root);
    }
    return roots;
  }

  /**
   * Switches which page an instance shows.
   *
   * Slot membership is by instance, so this changes pixels without touching the
   * layout: a page opened by `window.open` takes over its opener's slot.
   */
  private setActivePage(tab: TabRecord): void {
    this.instanceActive.set(tab.instanceId, tab.id);
  }

  /**
   * Marks a visible page as the selected one, without changing the layout.
   *
   * Used when the click happened inside the native page itself: the slot is
   * already correct, only the selection label and the typing target move.
   */
  private selectPage(tab: TabRecord): void {
    this.setActivePage(tab);
    this.activeTabId = tab.id;
    const root = this.instanceRoot(tab.instanceId);
    if (root?.viewId) {
      const view = this.findView(root.viewId);
      if (view) {
        view.focusedTabId = root.id;
        this.activeViewId = view.id;
      }
    }
    this.emitState();
  }

  private requireTab(tabId: string): TabRecord {
    const tab = this.findTab(tabId);
    if (!tab) throw new Error(`标签页不存在：${tabId}`);
    if (tab.view.webContents.isDestroyed()) throw new Error("页面已关闭");
    return tab;
  }

  /**
   * Opens (or reuses) the container for a saved view definition.
   *
   * Reopening merges into the existing container so logins survive; the caller
   * adds the members that are missing and then calls `activateView`.
   */
  ensureView(input: {
    viewDefinitionId: string;
    name: string;
    layoutId: LayoutId;
    color?: RoleColor;
  }): string {
    const existing = this.views.find((view) => view.viewDefinitionId === input.viewDefinitionId);
    if (existing) {
      existing.name = input.name;
      if (input.color) existing.color = input.color;
      if (isEmbeddedLayout(input.layoutId) && existing.slotTabs.length === 0) {
        existing.layoutId = input.layoutId;
      }
      return existing.id;
    }
    const view = this.addView({
      name: input.name,
      layoutId: input.layoutId,
      viewDefinitionId: input.viewDefinitionId,
      ...(input.color ? { color: input.color } : {}),
    });
    return view.id;
  }

  /**
   * Creates an empty view container and puts it on stage.
   *
   * Views are only ever created explicitly: dropping tabs together reorders them
   * instead. An empty container therefore has to survive, or a newly created one
   * would vanish before the user could drag anything into it.
   *
   * "No layout" is the default: a container is usually made to receive a handful
   * of pages one at a time, and a 2×1 default meant the first page arrived
   * squeezed into half the stage beside an empty cell the user never asked for.
   * The layout is then chosen by what actually gets dropped in, or by the picker
   * in the view's header.
   */
  createView(input: { name?: string; layoutId?: LayoutId; color?: RoleColor }): EmbeddedState {
    const view = this.addView({
      name: input.name ?? "",
      layoutId: input.layoutId ?? "free",
      ...(input.color ? { color: input.color } : {}),
    });
    this.activeViewId = view.id;
    delete this.activeTabId;
    this.applyLayout();
    this.emitState();
    return this.state();
  }

  private addView(input: {
    name: string;
    layoutId: LayoutId;
    color?: RoleColor;
    viewDefinitionId?: string;
  }): ViewRecord {
    const slotCount = embeddedSlotRects(input.layoutId, {
      x: 0,
      y: 0,
      width: 1,
      height: 1,
    }).length;
    this.viewSeq += 1;
    const view: ViewRecord = {
      id: randomUUID(),
      name: input.name.trim() || `视图 ${this.viewSeq}`,
      ...(input.color ? { color: input.color } : {}),
      ...(input.viewDefinitionId ? { viewDefinitionId: input.viewDefinitionId } : {}),
      layoutId: input.layoutId,
      slotTabs: new Array<string | null>(slotCount).fill(null),
      collapsed: false,
    };
    this.views.push(view);
    return view;
  }

  /** Brings a view on stage; `null` returns to the flat loose-tab list. */
  activateView(viewId: string | null): EmbeddedState {
    if (!viewId) {
      this.activeViewId = undefined;
      const loose = this.tabs.filter((tab) => !tab.viewId);
      const remembered = loose.find((tab) => tab.id === this.activeTabId);
      this.activeTabId = (remembered ?? loose[0])?.id;
    } else {
      const view = this.requireView(viewId);
      this.activeViewId = view.id;
      // Prefer the remembered focus, then the first occupied slot, then any tab
      // the view still owns (a collapsed or emptied view keeps its members).
      const slotTab = view.slotTabs.find((id): id is string => Boolean(id));
      const root =
        (view.focusedTabId ? this.findTab(view.focusedTabId) : undefined) ||
        (slotTab ? this.findTab(slotTab) : undefined) ||
        this.viewRoots(view.id)[0];
      this.activeTabId = root ? (this.activePageOf(root.instanceId)?.id ?? root.id) : undefined;
      if (root) view.focusedTabId = root.id;
    }
    this.applyLayout();
    this.emitState();
    return this.state();
  }

  setViewLayout(viewId: string, layoutId: LayoutId): EmbeddedState {
    const view = this.requireView(viewId);
    // "1x1" and "free" mean the same thing here (one page fills the stage), so
    // the surface keeps only "free" as the canonical value.
    const next = layoutId === "1x1" ? "free" : layoutId;
    if (!isEmbeddedLayout(next)) return this.state();
    view.layoutId = next;
    // Picking a preset discards a hand-dragged geometry; the preset is the new
    // intent, and keeping the old fractions would make the choice look ignored.
    delete view.slotRects;
    // Normalized here as well as in `applyLayout`: this container may not be the
    // one on stage, so the generic pass would not touch it.
    this.normalizeSlots(view);
    this.applyLayout();
    if (view.viewDefinitionId) {
      this.options.onViewLayoutChange?.(view.viewDefinitionId, next);
    }
    this.emitState();
    return this.state();
  }

  /**
   * Applies slot geometry dragged by hand.
   *
   * `rects` are fractions of the stage (0–1). The container keeps them for this
   * run; the saved view definition still stores a preset, so reopening falls back
   * to the preset's even split.
   */
  setViewSlotRects(viewId: string, rects: SlotRect[]): EmbeddedState {
    const view = this.requireView(viewId);
    if (!rects.length) return this.state();
    view.slotRects = rects.map((rect) => ({
      x: Math.max(0, Math.min(1, rect.x)),
      y: Math.max(0, Math.min(1, rect.y)),
      width: Math.max(0.02, Math.min(1, rect.width)),
      height: Math.max(0.02, Math.min(1, rect.height)),
    }));
    this.applyLayout();
    this.emitState();
    return this.state();
  }

  /** Pins a tab into one slot of a view; `null` clears it. */
  pinTab(viewId: string, slotIndex: number, tabId: string | null): EmbeddedState {
    const view = this.requireView(viewId);
    const slotCount = embeddedSlotRects(
      view.layoutId,
      { x: 0, y: 0, width: 1, height: 1 },
      view.slotRects,
    ).length;
    if (slotIndex < 0 || slotIndex >= slotCount) throw new Error("槽位不存在");
    const tab = tabId ? this.requireTab(tabId) : undefined;
    const root = tab ? (this.instanceRoot(tab.instanceId) ?? tab) : undefined;
    this.placeInstanceInSlot(view, slotIndex, root, tab);
    this.applyLayout();
    this.emitState();
    return this.state();
  }

  /**
   * Puts one *page* into a slot, splitting an instance across two cells.
   *
   * This is the drag-a-tab-onto-a-cell gesture inside a single browser window:
   * two pages of the same account side by side. The instance is not duplicated —
   * both cells name the same instance, and `slotPages` says which page each one
   * shows. Cookies, storage and the session partition stay shared, which is the
   * entire point; a second instance would be a second login.
   *
   * The instance is pinned into the target slot even when it already occupies
   * another one: the same instance appearing twice is the feature here, and
   * `resolveSlotTabs` is told so explicitly for this call.
   */
  splitTabIntoSlot(viewId: string, slotIndex: number, pageId: string): EmbeddedState {
    const view = this.requireView(viewId);
    const slotCount = embeddedSlotRects(
      view.layoutId,
      { x: 0, y: 0, width: 1, height: 1 },
      view.slotRects,
    ).length;
    if (slotIndex < 0 || slotIndex >= slotCount) throw new Error("槽位不存在");
    const page = this.requireTab(pageId);
    const root = this.instanceRoot(page.instanceId) ?? page;
    if (root.viewId && root.viewId !== view.id) {
      // A page from another view joins this one whole; there is no half-move.
      this.detachFromView(root);
    }
    for (const item of this.instanceTabs(root.instanceId)) item.viewId = view.id;

    const next = [...view.slotTabs];
    while (next.length < slotCount) next.push(null);
    // The slot assignment itself may already hold this instance in another cell;
    // that is allowed here and is what makes the split work.
    next[slotIndex] = root.id;
    const pages = this.normalizeSlotPages(view);
    /**
     * Freeze what the other cells are showing *before* the new page becomes the
     * instance's active one.
     *
     * Every cell without a pin follows the instance's active page. Dropping a
     * page here is about to make that page active, so each sibling cell would
     * silently switch to it — both halves would show the same thing, which is
     * exactly what the split was meant to avoid. Writing today's page into each
     * sibling's pin keeps the picture stable, and clicking a cell's own strip can
     * still change it, one cell at a time.
     *
     * The dropped page itself is excluded: it is about to own the target cell,
     * and freezing a sibling onto it would pin one page into two cells — one
     * surface cannot fill both, and the loser of the `setBounds` fight renders
     * as an empty cell.
     */
    for (let index = 0; index < next.length; index += 1) {
      if (index === slotIndex || pages[index]) continue;
      if (view.slotTabs[index] !== root.id) continue;
      const showing = this.pageForSlot(view, index);
      if (showing && showing.id !== page.id) pages[index] = showing.id;
    }
    view.slotTabs = resolveSlotTabs(
      this.viewRoots(view.id).map((item) => item.id),
      next,
      slotCount,
      { allowDuplicates: true },
    );
    pages[slotIndex] = page.id;

    /**
     * A pin is not the only way a sibling lands on the dropped page: a stale
     * pin from an earlier split, or plain following of the instance's active
     * page, points at it just as well. `settleSplitPages` re-pins those cells
     * to another page of the instance, or releases them when the instance has
     * only the one page — releasing means the cell goes back to the slot table
     * so another instance (or nobody) fills it.
     */
    const settled = settleSplitPages({
      slotTabs: view.slotTabs,
      slotPages: pages,
      slotIndex,
      rootId: root.id,
      pageId: page.id,
      instanceActiveId: this.activePageOf(root.instanceId)?.id,
      otherPages: this.instanceTabs(root.instanceId)
        .map((item) => item.id)
        .filter((id) => id !== page.id),
    });
    if (settled.released.length > 0) {
      view.slotTabs = resolveSlotTabs(
        this.viewRoots(view.id).map((item) => item.id),
        settled.slotTabs,
        slotCount,
        { allowDuplicates: true },
      );
    }
    view.slotPages = settled.slotPages;

    view.focusedTabId = root.id;
    this.activeTabId = page.id;
    this.activeViewId = view.id;
    this.applyLayout();
    this.emitState();
    return this.state();
  }

  /**
   * Ends a split: every cell of that instance goes back to following it.
   *
   * "Un-split" has to clear all of the instance's pins, not just the clicked
   * cell's. One cell following the window while its sibling still pins a page is
   * the same confusion in a smaller dose — both cells would still be showing
   * different pages, just without a visible reason.
   *
   * The duplicate slot entry itself stays: the user may still want the same
   * instance visible in two cells after a merge (a console and a page, say), and
   * the merge control is about "this cell shows what the window shows", not about
   * destroying the second cell.
   */
  unsplitSlot(viewId: string, slotIndex: number): EmbeddedState {
    const view = this.requireView(viewId);
    const rootId = view.slotTabs[slotIndex];
    if (!rootId) return this.state();
    if (view.slotPages) {
      view.slotPages = view.slotPages.map((id, index) =>
        view.slotTabs[index] === rootId ? null : id,
      );
      this.dropOrphanPins(view);
    }
    this.applyLayout();
    this.emitState();
    return this.state();
  }
  private normalizeSlotPages(view: ViewRecord): (string | null)[] {
    return resolveSlotPages(view.slotTabs, view.slotPages, (tabId) =>
      this.findTab(tabId)?.instanceId,
    );
  }

  /**
   * Writes one instance into a view's slot table. Shared by the drag-and-drop
   * pin and the batch launcher; callers decide whether an out-of-range slot is
   * an error (the UI) or a silent skip (the batch).
   */
  private placeInstanceInSlot(
    view: ViewRecord,
    slotIndex: number,
    root: TabRecord | undefined,
    pinned?: TabRecord,
  ): void {
    const slotCount = embeddedSlotRects(
      view.layoutId,
      { x: 0, y: 0, width: 1, height: 1 },
      view.slotRects,
    ).length;
    if (root && root.viewId !== view.id) {
      // Pinning is also how a loose instance joins a view.
      this.assignView(root, view.id);
    }
    const next = [...view.slotTabs];
    while (next.length < slotCount) next.push(null);
    if (root) {
      const duplicate = next.indexOf(root.id);
      if (duplicate >= 0) next[duplicate] = null;
    }
    next[slotIndex] = root ? root.id : null;
    view.slotTabs = resolveSlotTabs(
      this.viewRoots(view.id).map((item) => item.id),
      next,
      slotCount,
    );
    if (root && view.focusedTabId !== root.id) {
      view.focusedTabId = root.id;
      this.activeTabId = pinned?.id ?? root.id;
    }
    this.activeViewId = view.id;
  }

  /**
   * Launches a batch of identities into one view, a few pages at a time.
   *
   * The batch belongs to the main process, not to a renderer for-loop: pages
   * are created `concurrency` at a time (each `createTab` waits out a full page
   * load, so serial creation made a four-member batch take four loads end to
   * end), and each page is pinned into the slot matching its order — against
   * the slot count read *at pin time*, so a layout switched to Free mid-run
   * just leaves the extras off stage instead of throwing "槽位不存在" and
   * killing the run. Any failure recycles every page this call created together
   * with the container: a batch is all-or-nothing (same rule as the external
   * launcher).
   *
   * The default concurrency covers a whole typical selection at once — a batch
   * the user picks by hand is small, and queuing a fourth account behind three
   * finished ones read as "the launch stalled". The cap is memory, not policy:
   * every page is a full renderer process on its own profile partition.
   */
  async launchIdentityBatch(
    inputs: Array<{
      identityId?: string;
      siteId?: string;
      label?: string;
      color?: RoleColor;
      url?: string;
    }>,
    viewId: string,
    onCreated?: (tab: EmbeddedTab, index: number) => void,
    concurrency = 8,
  ): Promise<EmbeddedState> {
    const view = this.requireView(viewId);
    let failed = false;
    let cursor = 0;
    // The launch marker is what the stage shows while the cells are still
    // empty — a free layout has one cell, so without it nothing on screen moves
    // until the first page lands. It dies with the batch, success or rollback.
    view.launching = { total: inputs.length, done: 0 };
    // Held from before the first page so the noisy per-createTab broadcasts
    // stay merged; the container itself was broadcast by the caller, and every
    // pin above flushes what is held so the stage fills cell by cell.
    this.stateHold += 1;
    const worker = async (): Promise<void> => {
      while (cursor < inputs.length && !failed) {
        const index = cursor++;
        const input = inputs[index];
        if (!input) break;
        try {
          const tab = await this.createTab({
            ...(input.url ? { url: input.url } : {}),
            ...(input.identityId ? { identityId: input.identityId } : {}),
            ...(input.siteId ? { siteId: input.siteId } : {}),
            ...(input.label ? { label: input.label } : {}),
            ...(input.color ? { color: input.color } : {}),
            viewId: view.id,
            origin: "manual",
          });
          onCreated?.(tab, index);
          this.pinBatchTab(view, index, tab.id);
          // The cell lights up the moment its page is pinned, not when the whole
          // batch has finished loading: from the accounts page the switch to the
          // browser page lands first, and this is what the user watches.
          if (view.launching) view.launching.done += 1;
          this.flushHeldState();
        } catch (error) {
          // Flag first: sibling workers check it before starting another page.
          failed = true;
          throw error;
        }
      }
    };
    // allSettled, not all: a rollback must wait out the in-flight page loads,
    // or pages that land after the recycle would survive as orphans.
    const results = await Promise.allSettled(
      Array.from({ length: Math.max(1, Math.min(concurrency, inputs.length)) }, worker),
    );
    const failure = results.find((item) => item.status === "rejected");
    if (failure) {
      failed = true;
      // The container came from this call, so it goes back with the pages —
      // the launch marker dies with it.
      this.closeView(view.id, "all");
      // A rollback changes the surface too: release the hold before reporting,
      // or the renderer keeps showing pages that no longer exist.
      this.stateHold = Math.max(0, this.stateHold - 1);
      this.stateHeld = false;
      this.emitState();
      throw failure.reason;
    }
    // No trailing activate(): the old renderer loop never activated during a
    // batch, and activate() routes through planTabClick, whose grid plan would
    // write a slot entry even into a Free layout's empty slot table. Pinning
    // has already focused the page in slot 0 for a slotted layout.
    this.applyLayout();
    delete view.launching;
    // Release and publish what is left: intermediate frames went out through the
    // per-pin flushes above, so this is only the final correction.
    this.stateHold = Math.max(0, this.stateHold - 1);
    this.stateHeld = false;
    this.emitState();
    return this.state();
  }

  /**
   * Batch-time pin: slots are counted when the pin runs, not when the batch
   * started, and an out-of-range index is a skip rather than an error — with
   * more members than cells the extras stay in the view off stage, which is the
   * same rule a manual drop follows.
   */
  private pinBatchTab(view: EmbeddedView, slotIndex: number, tabId: string): void {
    const slotCount = embeddedSlotRects(
      view.layoutId,
      { x: 0, y: 0, width: 1, height: 1 },
      view.slotRects,
    ).length;
    if (slotIndex < 0 || slotIndex >= slotCount) return;
    const tab = this.requireTab(tabId);
    const root = this.instanceRoot(tab.instanceId) ?? tab;
    this.placeInstanceInSlot(view, slotIndex, root, tab);
    this.applyLayout();
    this.emitState();
  }

  renameView(viewId: string, name: string): EmbeddedState {
    const view = this.requireView(viewId);
    const next = name.trim();
    if (next) view.name = next;
    this.emitState();
    return this.state();
  }

  setViewColor(viewId: string, color: RoleColor | null): EmbeddedState {
    const view = this.requireView(viewId);
    if (color) view.color = color;
    else delete view.color;
    this.emitState();
    return this.state();
  }

  setViewCollapsed(viewId: string, collapsed: boolean): EmbeddedState {
    const view = this.requireView(viewId);
    view.collapsed = collapsed;
    this.emitState();
    return this.state();
  }

  /**
   * Points the toolbar back at the page the view already shows.
   *
   * Joining a full grid leaves the new page off stage. Letting it become the
   * active tab anyway would make the address bar describe a page nobody can see
   * while the "selected" marker stays on another cell.
   */
  keepViewSelection(viewId: string, preferredTabId?: string): EmbeddedState {
    const view = this.findView(viewId);
    if (!view) return this.state();
    const occupied = view.slotTabs.filter((id): id is string => Boolean(id));
    const selected =
      (preferredTabId && occupied.includes(preferredTabId) ? preferredTabId : undefined) ??
      occupied[0];
    const target = selected ? this.findTab(selected) : undefined;
    const page = target ? this.activePageOf(target.instanceId) : undefined;
    if (page && target) {
      this.activeTabId = page.id;
      this.setActivePage(page);
      view.focusedTabId = target.id;
    }
    this.activeViewId = view.id;
    this.applyLayout();
    this.emitState();
    return this.state();
  }

  /**
   * Closes a view container, and with it some or all of its pages.
   *
   * - `"all"` closes every page.
   * - `"opened"` closes only the pages the view itself launched (an account
   *   launched as a view member) and leaves hand-made or AI-added tabs running.
   * - `"ai"` closes every page the AI side opened — view members and pages
   *   `open_browser_tab` created — and leaves the pages the person opened.
   *   That is the default for the AI's own tool: a page it arranged into a view
   *   is its work, and closing the view should take the work with it.
   *
   * Pages go through `closeTab` one by one rather than being dropped straight
   * out of the list: that path first brings a popped-out page back, so its
   * window does not outlive the page, and releases the cell that pinned it.
   * Whatever stays loses its view and becomes a loose page.
   *
   * A view id the caller did not find closes nothing and changes nothing. The
   * batch-launch rollback relies on that for a container that never got made.
   */
  closeView(viewId: string, mode: "all" | "opened" | "ai" = "all"): EmbeddedState {
    // 两种 id 都认：台上容器的 id，或保存的视图定义的 id。
    const view = findViewContainer(this.views, viewId, this.activeViewId);
    if (!view) return this.state();
    const doomed = this.viewTabs(view.id).filter((tab) => {
      if (mode === "all") return true;
      if (mode === "ai") return tab.origin !== "manual";
      return tab.origin === "view";
    });
    for (const tab of doomed) this.closeTab(tab.id);
    for (const tab of this.viewTabs(view.id)) delete tab.viewId;
    this.views = this.views.filter((item) => item.id !== view.id);
    if (this.activeViewId === view.id) {
      this.activeViewId = undefined;
      const loose = this.tabs.filter((tab) => !tab.viewId);
      this.activeTabId = loose[0]?.id;
    }
    this.applyLayout();
    this.emitState();
    return this.state();
  }

  /**
   * Drop handling for the sidebar.
   *
   * Rows reorder the flat tab list; the middle band of a row that belongs to a
   * view joins that view. Dropping onto a view block joins it regardless of the
   * band. Nothing here creates a view: containers come from the explicit button,
   * which is the only way an empty one can survive long enough to be filled.
   */
  dropTab(
    tabId: string,
    target:
      | { kind: "tab"; tabId: string; edge: "before" | "after" | "middle" }
      | { kind: "view"; viewId: string }
      | { kind: "loose" },
  ): EmbeddedState {
    const tab = this.requireTab(tabId);
    if (target.kind === "loose") {
      this.detachFromView(tab);
      // "Loose" means "take it out of the view"; appending moves it to the end of
      // the flat strip, which is where new loose tabs live.
      const from = this.tabs.indexOf(tab);
      if (from >= 0 && from !== this.tabs.length - 1) {
        this.tabs.splice(from, 1);
        this.tabs.push(tab);
      }
      this.activeViewId = undefined;
      this.activeTabId = tab.id;
      this.applyLayout();
      this.emitState();
      return this.state();
    }
    if (target.kind === "view") {
      const view = this.requireView(target.viewId);
      this.assignView(tab, view.id);
      this.activeViewId = view.id;
      this.activeTabId = tab.id;
      view.focusedTabId = tab.id;
      this.applyLayout();
      this.emitState();
      return this.state();
    }
    const targetTab = this.requireTab(target.tabId);
    if (targetTab.id === tab.id) return this.state();
    const targetView = targetTab.viewId ? this.findView(targetTab.viewId) : undefined;
    const joining = target.edge === "middle" && targetView;
    if (joining && targetView) {
      this.assignView(tab, targetView.id);
      this.activeViewId = targetView.id;
      this.activeTabId = tab.id;
      targetView.focusedTabId = tab.id;
    } else {
      // Dropping a view member next to a loose row means leaving the view: the
      // loose strip is where it is about to appear.
      if (!targetView && tab.viewId) this.detachFromView(tab);
      // Reordering into a member row of another view means joining it there.
      if (targetView && tab.viewId !== targetView.id) this.assignView(tab, targetView.id);
      const after = target.edge === "after" || (target.edge === "middle" && !targetView);
      this.reorder(tab, targetTab, after);
      if (targetView) this.resequenceView(targetView);
    }
    this.applyLayout();
    this.emitState();
    return this.state();
  }

  /**
   * Reorders instances on the account bar; the geometry is `reorderInstanceBlock`'s.
   *
   * Active ids travel with their pages: dragging a running instance, even the
   * one on stage, changes where its block sits, not which page is showing.
   */
  dropInstance(
    sourceInstanceId: string,
    targetInstanceId: string,
    edge: "before" | "after",
  ): EmbeddedState {
    const next = reorderInstanceBlock(this.tabs, sourceInstanceId, targetInstanceId, edge);
    if (!next) return this.state();
    this.tabs = next;
    this.applyLayout();
    this.emitState();
    return this.state();
  }

  /**
   * Rebuilds the slot order from the tab order.
   *
   * Called after a reorder inside a view: the sidebar order is the layout order,
   * so keeping old pins would make dragging look like it did nothing.
   *
   * A split view is exempt. Its slot table repeats one instance on purpose and
   * each cell pins a page by position — refilling from the tab order collapses
   * the duplicate back into one cell and drops the pins. Reordering a split
   * instance's pages changes which strip pill sits where, not which cell shows
   * which page, so the grid simply stays as it is.
   */
  private resequenceView(view: ViewRecord): void {
    if (this.viewHasSplit(view)) return;
    const slotCount = embeddedSlotRects(
      view.layoutId,
      { x: 0, y: 0, width: 1, height: 1 },
      view.slotRects,
    ).length;
    view.slotTabs = resolveSlotTabs(
      this.viewRoots(view.id).map((item) => item.id),
      undefined,
      slotCount,
    );
  }

  private reorder(tab: TabRecord, anchor: TabRecord, after = false): void {
    const from = this.tabs.indexOf(tab);
    if (from < 0 || tab === anchor) return;
    this.tabs.splice(from, 1);
    let to = this.tabs.indexOf(anchor);
    if (to < 0) to = this.tabs.length;
    else if (after) to += 1;
    this.tabs.splice(to, 0, tab);
  }

  /** Puts a browser instance into a view, swapping it into a free or focused slot. */
  private assignView(tab: TabRecord, viewId: string): void {
    const view = this.findView(viewId);
    if (!view) return;
    const root = this.instanceRoot(tab.instanceId) ?? tab;
    // Moving between views detaches first; landing in the view the tab already
    // names (the normal path — the field is written at creation) keeps
    // everything and still resolves the slot below, because a fresh tab is not
    // in any slot yet.
    if (root.viewId && root.viewId !== view.id) this.detachFromView(root);
    for (const page of this.instanceTabs(root.instanceId)) page.viewId = view.id;
    const slotCount = embeddedSlotRects(
      view.layoutId,
      { x: 0, y: 0, width: 1, height: 1 },
      view.slotRects,
    ).length;
    view.slotTabs = resolveSlotTabs(
      this.viewRoots(view.id).map((item) => item.id),
      view.slotTabs,
      slotCount,
    );
  }

  /**
   * Removes a browser instance from its view, leaving the container in place.
   *
   * An emptied container is deliberately kept: it was created on purpose, and
   * closing it automatically would make it impossible to drag a second page in.
   */
  private detachFromView(tab: TabRecord): void {
    const root = this.instanceRoot(tab.instanceId) ?? tab;
    if (!root.viewId) return;
    const viewId = root.viewId;
    for (const page of this.instanceTabs(root.instanceId)) delete page.viewId;
    const view = this.findView(viewId);
    if (!view) return;
    view.slotTabs = view.slotTabs.map((id) => (id === root.id ? null : id));
    if (view.focusedTabId === root.id) delete view.focusedTabId;
  }

  // ---------- tabs ----------

  async createTab(input: {
    url?: string;
    identityId?: string;
    siteId?: string;
    label?: string;
    color?: RoleColor;
    viewId?: string;
    origin?: "view" | "manual" | "ai";
    /** Start with output muted; AI-created pages pass true. */
    muted?: boolean;
    /**
     * Open with no shared state at all.
     *
     * Only an explicit "clean open" sets this. A page with no identity that
     * omits it lands in the default profile — that is what makes a bookmark and
     * a typed address reuse the login the user already has.
     */
    clean?: boolean;
    /**
     * Profile to open in when the page has no identity. Absent means the
     * default, so every caller that predates profiles keeps its behaviour.
     */
    profileId?: string;
    /** True when the resolved profile is ephemeral (a "clean" profile row). */
    ephemeral?: boolean;
    /** Existing instance that should own this page; omitted creates a new one. */
    instanceId?: string;
    openerId?: string;
  }): Promise<EmbeddedTab> {
    const id = randomUUID();
    const parent = input.instanceId ? this.instanceRoot(input.instanceId) : undefined;
    // The group key, not the parent page's id: closing the page that used to be
    // the root must not turn the surviving pages into a new instance, and a page
    // opened into that instance still has to join them.
    const instanceId = parent ? parent.instanceId : id;
    // A page opened by another page shares its session: that is what makes it
    // the same browser instance rather than a second window.
    const identityId = input.identityId ?? parent?.identityId;
    const siteId = input.siteId ?? parent?.siteId;
    // A popup inherits its opener's world, including a deliberate clean open: it
    // must not jump into the daily profile halfway through a throwaway flow.
    const clean = input.clean ?? (parent ? this.cleanInstances.has(parent.instanceId) : false);
    /*
     * The profile a popup belongs to is its opener's, never a fresh default.
     *
     * Same reason as `clean`: a login flow that opens a popup must stay in the
     * profile it started in, or the sign-in completes into a different cookie
     * jar than the page that asked for it.
     */
    const profileId = input.profileId ?? this.profileOfInstance(instanceId);
    const ephemeral = input.ephemeral ?? this.ephemeralInstances.has(instanceId);
    const partition = embeddedTabPartition({
      ...(identityId ? { identityId } : {}),
      clean,
      instanceId,
      ...(profileId ? { profileId } : {}),
      ephemeral,
    });
    // Remembered per instance: neither `clean` nor the profile is part of the tab
    // record, and the next page opened by this instance has to agree with it.
    if (clean || ephemeral) this.cleanInstances.add(instanceId);
    if (profileId) this.instanceProfiles.set(instanceId, profileId);
    if (ephemeral) this.ephemeralInstances.add(instanceId);
    this.configureSession(partition);
    /*
     * Resolve the target before the tab exists.
     *
     * Two reasons. An unusable address should fail before anything is published,
     * so no tab flashes in and out. More importantly, the tab's `url` is what
     * decides whether the stage draws the app's own new-tab surface — and that
     * surface was being shown for the whole load: the record said `about:blank`
     * until `loadURL` resolved, so opening an account showed a new tab, sat
     * there while the site's first byte arrived, and only then switched to the
     * page. A browser shows the page it is loading, not the page it is leaving.
     */
    const target = normalizeEmbeddedUrl(input.url ?? "about:blank");
    if (!target) throw new Error("只支持 http(s) 地址");
    /*
     * The tab is in the list before its carrier exists.
     *
     * A guest's `webContents` only appears once the renderer mounts the node,
     * and mounting is driven by a state broadcast — so publishing the tab after
     * the node exists is a deadlock: the renderer never sees the page it is
     * being asked to host, gives it no box, and the guest reports a 0×0
     * viewport.
     */
    const tab: TabRecord = {
      id,
      ...(identityId ? { identityId } : {}),
      ...(siteId ? { siteId } : {}),
      // From the very first broadcast the tab belongs to its view. Writing the
      // field only after the carrier opened (the old behaviour) left the tab
      // looking loose during the await — and with a batch's workers interleaving,
      // another worker's mid-hold flush then showed it under the loose group
      // before it moved into the view.
      ...(input.viewId && this.findView(input.viewId) ? { viewId: input.viewId } : {}),
      label: input.label?.trim() || t("page.untitled"),
      ...(input.color ? { color: input.color } : {}),
      // A popup inherits how its opener is being listened to; a fresh tab
      // starts muted only when its creator asked for it (AI-opened pages).
      ...((input.muted ?? parent?.muted) ? { muted: true } : {}),
      ...(parent?.userUnmuted ? { userUnmuted: true } : {}),
      origin: input.origin ?? parent?.origin ?? "manual",
      instanceId,
      ...(input.openerId ? { openerId: input.openerId } : {}),
      // Placeholder until the node attaches; nothing may touch it before
      // `openCarrier` returns, because a guest page has no `webContents` until
      // the renderer creates one.
      view: null as unknown as PageSurface,
      cdp: null as unknown as CdpExecutor,
      // The address it is *going to*, from the first broadcast. A browser's tab
      // says where it is heading while it loads; saying `about:blank` until the
      // load finishes made the stage draw the new-tab surface instead.
      url: target,
      title: "",
      // Set immediately: the tab strip shows a spinner from this, and without
      // it the strip claimed the page was already done while it was loading.
      loading: true,
      crashed: false,
    };
    // 页面（含它弹出的子页）只要是 AI 来源就排进「最近打开」的序列。
    if (tab.origin === "ai") tab.aiOpenSeq = ++this.aiTabSeq;
    this.tabs.push(tab);
    /*
     * Claim the stage in the same broadcast that announces the tab.
     *
     * `openCarrier` below waits for the renderer to mount the guest node — a
     * round trip of a few hundred milliseconds, longer on a busy machine. While
     * `activeTabId` still pointed at the previous (blank) page, the stage kept
     * drawing the new-tab surface for that whole window; the user reads it as
     * "clicked an account, got a new tab, waited". Selecting the tab here means
     * the very first state the renderer sees is already the loading page.
     *
     * An AI-opened page does not claim anything: `activeTabId` doubles as the
     * flat stage's "who is on screen", and a background page must not take the
     * stage — or the user's selection — away just because a client opened it.
     * Callers that work with the page pass its id explicitly, and one that
     * omits it is answered with the AI's own latest page (`defaultTabId`),
     * never with the person's.
     */
    const previousActiveTabId = this.activeTabId;
    const previousInstanceActive = this.instanceActive.get(instanceId);
    if (input.origin !== "ai") {
      this.activeTabId = id;
    }
    this.setActivePage(tab);
    this.emitState();
    /*
     * 挂载失败必须把标签记录撤掉。
     *
     * 记录是在挂载前发布的（上面那段注释解释了为什么），但发布不等于成功：
     * 渲染层没能在时限内挂上节点时 `openCarrier` 会拒绝，而早先的代码直接把
     * 异常抛给调用方，记录留在 `tabs` 里、`loading` 永远是 true。界面于是显示
     * 一个永远转圈的空页，`ensureStarterTab` 的「已经有页面就不再建」也会被这
     * 条幽灵记录挡住——表现就是「启动后什么都没有」。
     */
    let carrier: { view: PageSurface; cdp: CdpExecutor };
    try {
      carrier = await this.openCarrier({ tabId: id, partition, url: target });
    } catch (error) {
      const index = this.tabs.findIndex((item) => item.id === id);
      if (index >= 0) this.tabs.splice(index, 1);
      this.instanceActive.delete(instanceId);
      if (previousInstanceActive) this.instanceActive.set(instanceId, previousInstanceActive);
      this.activeTabId = previousActiveTabId;
      this.emitState();
      throw error;
    }
    tab.view = carrier.view;
    tab.cdp = carrier.cdp;
    // Before the first document can make noise: a tab created muted has to be
    // muted from its first frame, not after the first state broadcast.
    tab.view.webContents.setAudioMuted(Boolean(tab.muted));
    this.wireTab(tab);
    // A new page starts at the global default; only a deliberate keystroke
    // creates an override, so the setting keeps applying to everything else.
    this.applyZoom(tab, parent ? (parent.zoomOverride ?? this.defaultZoom) : this.defaultZoom);

    if (parent) {
      // A popup joins its opener's container and slot; it never becomes a new
      // slot candidate. The view on stage stays whatever it was: a page in an
      // off-stage view must not drag its view forward just by opening a popup.
      if (parent.viewId) {
        tab.viewId = parent.viewId;
        const owner = this.findView(parent.viewId);
        if (owner) owner.focusedTabId = parent.id;
      }
    } else if (input.viewId && this.findView(input.viewId)) {
      // Opening a loose tab must actually show it, even when another view was on
      // stage; opening into a view brings that view forward instead.
      this.assignView(tab, input.viewId);
      const owner = this.findView(input.viewId);
      // Select the new page only when it really landed in a cell. An off-stage
      // page that stole the marker would leave "selected" pointing at something
      // invisible, and the next swap would target slot 1 instead of the cell the
      // user is looking at.
      if (owner && owner.slotTabs.includes(tab.id)) owner.focusedTabId = tab.id;
      this.activeViewId = input.viewId;
    } else if (input.origin === "ai") {
      // An AI-opened page lands in its own instance — no container, no stage
      // cell, no change to what the user is looking at. Whether it ever takes
      // the stage is decided by the placement pass and by an explicit act of the
      // user (clicking its rail entry) or the AI (`open_browser_view`,
      // `pin_browser_tab`, `activate`). Its guest node still gets a parked,
      // full-size box off-window, so reads and screenshots work as usual while
      // it waits — and the sleep sweep treats it like any other parked page
      // instead of exempting it for occupying a cell nobody watches.
    } else {
      delete this.activeViewId;
    }
    this.applyLayout();
    /*
     * Publish the switch before waiting out the load.
     *
     * `loadURL` resolves on `did-finish-load`, seconds away on a slow site, and
     * the only broadcast so far was the one right after `push` — at which point
     * `activeTabId` still named the previous (blank) page. The renderer
     * therefore kept drawing the new-tab surface for the whole load and the
     * real page appeared only at the end. The tab already carries its
     * destination and `loading: true`; saying so here is what turns "stuck on a
     * new tab" into "loading, address already filled".
     */
    this.emitState();

    /*
     * 首个文档的补丁必须在导航之前注册。
     *
     * 节点以 `about:blank` 创建，此刻还没有真正加载任何站点，会话也已由
     * `openCarrier` 内的 `onSessionOpen` 打开——这是唯一能赶在目标页脚本
     * 之前完成注册的时刻。晚于这里，站点首屏就已经做完判定了。
     */
    await this.ensureClientIdentity(tab);

    await tab.view.webContents.loadURL(target).catch(() => {
      // A failed load still leaves a usable tab; the error page is visible.
    });
    // 同 `navigate`：就绪与采集器安装是两条异步线，调用方回来的第一件事
    // 可能就是发起请求，这里必须确认包装已经生效。
    await this.installPageActivity(tab);
    this.syncTab(tab);
    this.applyLayout();
    this.emitState();
    return this.describe(tab);
  }

  /**
   * Resolves how a new page will be displayed.
   *
   * A guest's `webContents` arrives asynchronously — the renderer has to mount
   * the node first — so this is the only place the manager learns the page's
   * `webContents`; everything downstream talks to `PageSurface` and
   * `CdpExecutor`.
   */
  private async openCarrier(input: {
    tabId: string;
    partition: string;
    url: string;
  }): Promise<{ view: PageSurface; cdp: CdpExecutor }> {
    const mounted = await this.guests.mount({
      tabId: input.tabId,
      partition: input.partition,
      url: input.url,
    });
    // The executor is built here, not by the host: it needs both the guest the
    // host just registered and the presentation hook, and the manager is the
    // only place that knows the tab id those two are keyed by.
    return {
      view: new GuestPageSurface(mounted.contents, () => ({
        x: this.stage?.x ?? 0,
        y: this.stage?.y ?? 0,
      })),
      cdp: this.guestExecutor(input.tabId),
    };
  }

  /**
   * The CDP executor for a page whose guest is registered under `tabId`.
   *
   * Built here rather than by the host because it needs both the guest (which
   * the host registered) and the presentation hook for screenshots, and the
   * manager is the only place that knows which tab both are keyed by.
   */
  private guestExecutor(tabId: string): CdpExecutor {
    const guests = this.options.guests;
    if (!guests) throw new Error("没有可用的页面载体");
    return new GuestCdp(
      guests.targetFor(tabId),
      tabId,
      (id, visible) => guests.present(id, visible),
      // Every AI-facing command goes through this executor. Waking here is what
      // makes a frozen page usable again without the sweep having to poll.
      () => this.markCdpActivity(tabId),
    );
  }

  private configureSession(partition: string): void {
    const target = session.fromPartition(partition);
    // No preload is ever registered on these partitions: they run untrusted
    // remote pages, so the only bridge is the main process.
    const userAgent = desktopUserAgent(target.getUserAgent(), process.versions.chrome);
    if (userAgent && !userAgent.includes("Electron/")) target.setUserAgent(userAgent);
    // Chromium keeps proxy rules per session, so every identity partition needs
    // them applied — the default session's rules do not reach these.
    const proxy = this.options.proxy?.();
    if (proxy) void applyProxyToSession(target, proxy);
    target.setPermissionRequestHandler((_contents, permission, callback) => {
      // Remote pages get no camera, microphone, geolocation or notifications by
      // default. Anything a test needs must be added here deliberately.
      const allowed: string[] = [];
      callback(allowed.includes(permission));
    });
    target.setPermissionCheckHandler(() => false);
    // Same reason as the proxy: a download is session state, so a partition
    // that is never handed to the manager would download invisibly.
    this.options.onSessionReady?.(target);
  }

  /**
   * Installs the login-form listener in a freshly loaded document.
   *
   * `Runtime.addBinding` exposes one function to the page; the value it passes
   * arrives here as a `bindingCalled` event, so the password is in main-process
   * memory and never in the renderer that draws the app chrome.
   */
  private async installLoginCapture(tab: TabRecord): Promise<void> {
    if (!this.options.onLoginCaptured) return;
    const contents = tab.view.webContents;
    if (contents.isDestroyed()) return;
    try {
      /*
       * Added on every document, not once per tab.
       *
       * `Runtime.addBinding` looks target-wide, but the function it exposes is
       * installed on each execution context, and a submitted native form is
       * exactly the moment the document is replaced: the page that held the
       * filled-in fields navigates, and the next document comes up without
       * `__ensembleLoginCaptured`. A per-tab "already added" flag therefore
       * dropped the one capture that mattered most — the plain
       * `<form action=...>` login, which is still the common case outside
       * single-page apps. Re-adding is a no-op that throws, so that is caught and
       * ignored; the cost of the redundant call is one CDP command per load.
       */
      await tab.cdp.send("Runtime.addBinding", { name: LOGIN_CAPTURE_BINDING }).catch(() => {});
      await tab.cdp.evaluate(LOGIN_CAPTURE_SCRIPT);
      /*
       * The listener lives in the page, but the binding's events are only
       * delivered while a CDP session is attached. Idle release is right for
       * commands — the next one reopens — but a form submitted by the user
       * arrives whenever they press Enter, and an event emitted with nobody
       * attached is dropped rather than queued. So the session stays held for
       * as long as an instrumented document is loaded.
       *
       * 钉住与否交给 syncSessionHold 的统一谓词：这里只声明需求。各功能各自
       * 直接调 holdSession 会互相冲掉——后写的 false 会覆盖先写的 true。
       */
      tab.loginCaptureHold = true;
      this.syncSessionHold(tab);
    } catch {
      // A page that navigated away or a failed load has nothing to instrument.
    }
  }

  /**
   * Installs the console/network collector in the current document.
   *
   * Same per-document rule as login capture: a navigation replaces `window`, so
   * the script has to run again on every document. Unlike login capture it does
   * not need a held session — it collects into a page-side buffer that a later
   * read picks up, so losing the debugger in between costs nothing.
   *
   * Best-effort: a page that is still loading, or one whose document changed
   * under us, simply has no collector, and a read reports `installed: false`
   * instead of failing the tool call.
   */
  private async installPageActivity(tab: TabRecord): Promise<void> {
    if (tab.view.webContents.isDestroyed()) return;
    // Re-register the wrapper first: a session that was released and reopened
    // came back without it, and the current document's collector embeds the
    // same script anyway (the marker keeps it single).
    await this.ensureConsoleScript(tab);
    await this.ensureClientIdentity(tab);
    try {
      await tab.cdp.evaluate(PAGE_ACTIVITY_SCRIPT);
    } catch {
      // Nothing to instrument yet; the next read installs on demand.
    }
  }

  /**
   * Registers the console-argument wrapper ahead of every future document.
   *
   * `Page.addScriptToEvaluateOnNewDocument` is the only way to run before the
   * page's own scripts, which is what makes `console.log("x", {seq: 1})`
   * arrive formatted instead of as "x [object Object]" — the formatting has to
   * happen before the runtime collapses the arguments.
   *
   * Called from `installPageActivity` (so a navigation re-registers for the
   * next document) and from the session-open hook. Two limits are accepted and
   * honest:
   *
   * - **The document being parsed when this runs is not covered.** Registering
   *   any earlier (from `wireTab`, before the first navigation) measurably
   *   wedges the session: a command racing the first navigation re-enters the
   *   session-open path and every later command times out. What keeps the
   *   coverage honest is the collector's embedded copy — the document that is
   *   already loaded gets the wrapper the moment the collector installs, so
   *   every log an agent could trigger is formatted; only an inline script's
   *   parse-time logs are not, and those lines still arrive, unformatted.
   * - **The registration is not pinned.** Keeping a session open for
   *   observation alone is the trade this app refuses (that is what idle
   *   release exists to prevent). A registration lost to a released session
   *   costs formatting only, and it is re-registered when a session opens
   *   ({@link replayConsoleScript}) and on the next activity here.
   */
  private async ensureConsoleScript(tab: TabRecord): Promise<void> {
    if (tab.consoleScriptId || tab.view.webContents.isDestroyed()) return;
    try {
      const response = await tab.cdp.send<{ identifier: string }>(
        "Page.addScriptToEvaluateOnNewDocument",
        { source: PAGE_CONSOLE_SCRIPT },
      );
      if (response?.identifier) tab.consoleScriptId = response.identifier;
    } catch {
      // A session that is not open yet cannot take the registration. The next
      // did-finish-load or read retries; until then lines are unformatted.
    }
  }

  /**
   * Re-registers the console wrapper in a freshly opened session.
   *
   * Called from the guest manager's session-open hook, next to the caller's
   * init scripts. The old id belonged to the released session; the wrapper is
   * registered as new and the id replaced.
   */
  async replayConsoleScript(tabId: string, cdp: CdpExecutor): Promise<void> {
    const tab = this.findTab(tabId);
    if (!tab || tab.view.webContents.isDestroyed()) return;
    tab.consoleScriptId = undefined;
    try {
      const response = await cdp.send<{ identifier: string }>(
        "Page.addScriptToEvaluateOnNewDocument",
        { source: PAGE_CONSOLE_SCRIPT },
      );
      if (response?.identifier) tab.consoleScriptId = response.identifier;
    } catch {
      // The replay is best effort; ensureConsoleScript retries on activity.
    }
  }

  /**
   * 在每个新文档的最前面补上被 Electron 裁掉的 `window.chrome` 成员。
   *
   * 这段必须在页面自己的脚本之前跑：站点在首屏就检查 `window.chrome` 是否
   * 像浏览器，晚一步只能看到一个已经做出判定的页面。
   * `addScriptToEvaluateOnNewDocument` 是目前唯一能做到这一点的通道。
   *
   * 与 console 包装同样不钉住会话：丢失的代价是「页面又变成一个 window.chrome
   * 为空的 Electron」，而 `syncSessionHold` 的谓词里有登录捕获在钉，重放会随
   * 每次会话打开发生；导航开始时还会再补一次（{@link refreshClientIdentity}），
   * 覆盖「会话已闲置释放、用户过一会儿才点链接」这条路径。
   */
  private async ensureClientIdentity(tab: TabRecord): Promise<void> {
    if (tab.clientIdentityScriptId || tab.view.webContents.isDestroyed()) return;
    try {
      const response = await tab.cdp.send<{ identifier: string }>(
        "Page.addScriptToEvaluateOnNewDocument",
        { source: clientIdentityScript() },
      );
      if (response?.identifier) tab.clientIdentityScriptId = response.identifier;
    } catch {
      // A session that is not open yet cannot take the registration; the next
      // navigation or activity retries.
    }
  }

  /**
   * Registers the patch for the document that is about to be created.
   *
   * `ensureClientIdentity` alone leaves a hole: the registration lives in the
   * CDP session, and the session is released after 1.5s idle. A person who reads
   * a page for ten seconds and then follows a link navigates into a document
   * that never got the patch — the exact case of a human logging in by hand.
   *
   * Called from `did-start-loading`, which fires for both a scripted navigation
   * and a person clicking a link, and from `navigate` before it issues the load.
   * `did-start-navigation` is too late: Chromium has already begun building the
   * new document when that event is emitted (measured — a registration made
   * there misses the document it was meant for).
   *
   * The id is cleared first because a released session takes its registration
   * with it. Keeping the old id would read as "already registered" and skip the
   * one call that matters.
   */
  private async refreshClientIdentity(tab: TabRecord): Promise<void> {
    if (tab.view.webContents.isDestroyed()) return;
    tab.clientIdentityScriptId = undefined;
    await this.ensureClientIdentity(tab);
  }

  /** 会话重新打开后重放补丁；旧 id 属于已释放的那次会话。 */
  async replayClientIdentity(tabId: string, cdp: CdpExecutor): Promise<void> {
    const tab = this.findTab(tabId);
    // 不检查 tab.view：首个文档的会话是在 openCarrier 返回之前打开的，那时
    // 视图还没挂到 tab 上，检查它会让首屏永远拿不到补丁。
    if (!tab) return;
    tab.clientIdentityScriptId = undefined;
    try {
      const response = await cdp.send<{ identifier: string }>(
        "Page.addScriptToEvaluateOnNewDocument",
        { source: clientIdentityScript() },
      );
      if (response?.identifier) tab.clientIdentityScriptId = response.identifier;
    } catch {
      // Best effort; ensureClientIdentity retries on the next load.
    }
  }

  /**
   * Returns what the page logged and requested since the previous read.
   *
   * Two sources, merged, because neither alone is enough:
   *
   * - **Console** lines come from the `console-message` event in main. That
   *   fires from the first line of the first document; a page-side wrapper only
   *   installs after `did-finish-load` and would miss the boot failure that is
   *   usually the whole answer.
   * - **Network** activity comes from the page-side collector, because knowing
   *   a request is *in flight* needs a hook around `fetch`/XHR, and there is no
   *   event for that without a pinned CDP session.
   *
   * Reading clears both, so the next call answers "what happened since".
   *
   * Lines the host itself produced (Electron's dev-mode security warnings and
   * the like — see {@link looksLikeHostNoise}) are kept out of the result
   * unless the caller asks for them with `includeHost`. They are still stored
   * and still consumed by the read, so a later `includeHost` read sees only
   * what arrived after the previous one.
   */
  async readPageActivity(
    tabId: string,
    options: { includeHost?: boolean } = {},
  ): Promise<PageActivity> {
    const tab = this.requireTab(tabId);
    await this.installPageActivity(tab);
    const page = await tab.cdp.evaluate<PageActivity>(PAGE_ACTIVITY_READ_SCRIPT, {
      awaitPromise: true,
    });
    const fromMainAll = tab.consoleLog ?? [];
    const droppedFromMain = tab.consoleDropped ?? 0;
    const hadMainLines = fromMainAll.length > 0;
    tab.consoleLog = [];
    tab.consoleDropped = 0;
    const fromMain = options.includeHost ? fromMainAll : fromMainAll.filter((line) => !line.host);
    const hostHidden = fromMainAll.length - fromMain.length;
    // Main-side lines are the ones a page-side wrapper could not see (and the
    // ones it could: both channels are real, and a double-reported line is more
    // honest than dropping one). Sorted by time so the order reads right.
    const logs = [...page.logs, ...fromMain].sort((a, b) => a.at.localeCompare(b.at));
    return {
      ...page,
      logs,
      installed: page.installed || hadMainLines,
      dropped: page.dropped + droppedFromMain,
      hostHidden,
    };
  }

  /**
   * Reads the page's settled requests **without consuming anything**.
   *
   * The collector keeps a rolling window of the last settled `fetch`/XHR
   * entries, and `readPageActivity` already treats it as peekable — the window
   * is only ever trimmed by new traffic, never by a read. This method therefore
   * needs no cursor and no clearing: it runs the same read expression and
   * reports the window (filtered, bounded), and a later `readPageActivity` — the
   * console tool — still sees everything this call saw. The only thing this
   * deliberately does *not* touch is the console log, which remains the console
   * tool's consume-on-read channel.
   *
   * In-flight requests are reported alongside so "the page is calling something
   * and it has not come back yet" is visible instead of reading as silence.
   */
  async readRequests(
    tabId: string,
    options: {
      /** URL substring, case-insensitive. */
      url?: string;
      /** Exact method, case-insensitive ("GET", "POST"). */
      method?: string;
      /** Exact settled status. Failed requests never match a status. */
      status?: number;
      /** Cap on returned entries, oldest dropped. Default all. */
      limit?: number;
    } = {},
  ): Promise<{
    requests: PageNetworkEntry[];
    inflight: Array<{ method: string; url: string; at: string; ms: number }>;
    installed: boolean;
  }> {
    const tab = this.requireTab(tabId);
    await this.installPageActivity(tab);
    const page = await tab.cdp.evaluate<PageActivity>(PAGE_ACTIVITY_READ_SCRIPT, {
      awaitPromise: true,
    });
    const needle = options.url?.trim().toLowerCase() ?? "";
    const method = options.method?.trim().toUpperCase() ?? "";
    const limit =
      Number.isFinite(options.limit) && (options.limit as number) > 0
        ? Math.trunc(options.limit as number)
        : undefined;
    const matched = page.recent.filter((entry) => {
      if (needle && !entry.url.toLowerCase().includes(needle)) return false;
      if (method && entry.method.toUpperCase() !== method) return false;
      if (options.status !== undefined && entry.status !== options.status) return false;
      return true;
    });
    return {
      requests: limit === undefined ? matched : matched.slice(-limit),
      inflight: page.inflight,
      installed: page.installed,
    };
  }

  /**
   * The session a page lives in.
   *
   * Derived rather than stored: the identity and the instance already say it, and
   * a copy on the tab record would be one more thing that can disagree. The icon
   * fetch needs it because an icon request has to travel through the same session
   * the page uses (cookies, region, referrer), not the app's default session.
   */
  private partitionOf(tab: TabRecord): string {
    const profileId = this.instanceProfiles.get(tab.instanceId);
    return embeddedTabPartition({
      ...(tab.identityId ? { identityId: tab.identityId } : {}),
      clean: this.cleanInstances.has(tab.instanceId),
      instanceId: tab.instanceId,
      ...(profileId ? { profileId } : {}),
      ephemeral: this.ephemeralInstances.has(tab.instanceId),
    });
  }

  /**
   * Downloads a site icon and inlines it.
   *
   * Electron reports icons through `page-favicon-updated`, but the renderer
   * cannot be handed a remote URL: its CSP only allows `data:` images, and a
   * remote fetch from the app renderer would leak a request the page's own
   * session already made. So the bytes are fetched with the tab's session and
   * converted here; the type and size rules live in `inlineFavicon` so they can
   * be tested without Electron.
   *
   * Failure is silent on purpose — an icon is decoration, and a site behind a
   * login can answer 403 for a request the page itself would have made.
   */
  private async loadFavicon(tab: TabRecord, url: string): Promise<void> {
    if (!/^https?:\/\//i.test(url)) return;
    const hit = this.faviconCache.get(url);
    if (hit) {
      tab.favicon = hit.data;
      return;
    }
    const contents = tab.view.webContents;
    if (contents.isDestroyed()) return;
    try {
      const response = await session.fromPartition(this.partitionOf(tab)).fetch(url);
      if (!response.ok) return;
      const bytes = new Uint8Array(await response.arrayBuffer());
      const data = inlineFavicon(response.headers.get("content-type"), bytes);
      if (!data) return;
      this.faviconCache.set(url, { data, fetched: Date.now() });
      if (this.faviconCache.size > 120) {
        // Cheap eviction: drop the oldest quarter instead of tracking hits.
        const oldest = [...this.faviconCache.entries()]
          .sort((a, b) => a[1].fetched - b[1].fetched)
          .slice(0, 30);
        for (const [key] of oldest) this.faviconCache.delete(key);
      }
      tab.favicon = data;
    } catch {
      // Offline, blocked, or gone: keep whatever the tab showed before.
    }
  }

  private wireTab(tab: TabRecord): void {
    const contents = tab.view.webContents;
    const update = () => {
      this.syncTab(tab);
      this.emitState();
    };

    contents.on("page-favicon-updated", (_event, urls) => {
      const first = urls[0];
      if (!first) return;
      void this.loadFavicon(tab, first).then(() => this.emitState());
    });
    /*
     * Console history, straight from the renderer.
     *
     * This event fires from the first line of the first document, which is why
     * it is the primary source rather than a page-side wrapper: a wrapper can
     * only install after `did-finish-load`, and by then a page that failed to
     * boot has already printed the reason. It also reports things page script
     * cannot wrap — network failures, CSP violations, blocked mixed content.
     */
    contents.on("console-message", (details) => {
      // The first argument is the structured record; the positional `level` /
      // `message` that follow it are the deprecated form kept for old callers.
      const level: PageLogLevel =
        details.level === "error"
          ? "error"
          : details.level === "warning"
            ? "warn"
            : details.level === "info"
              ? "info"
              : "debug";
      const log = (tab.consoleLog ??= []);
      if (log.length >= PAGE_LOG_LIMIT) {
        log.shift();
        tab.consoleDropped = (tab.consoleDropped ?? 0) + 1;
      }
      const text = String(details.message ?? "").slice(0, PAGE_LOG_TEXT_LIMIT);
      if (!text) return;
      const source = details.sourceId ? String(details.sourceId) : undefined;
      log.push({
        at: new Date().toISOString(),
        level,
        text,
        ...(source ? { source } : {}),
        // Tagged, not dropped: the default reader excludes these, and
        // `includeHost` can still ask for them. Dropping here would make the
        // exclusion irreversible and the exclusion itself untestable.
        ...(looksLikeHostNoise({ text, source }) ? { host: true } : {}),
      });
    });
    contents.on("page-title-updated", (_event, title) => {
      tab.title = title;
      // 拆出的页面把标题同步进系统标题栏；strip 上的同一份标题照常更新。
      this.options.popouts?.setTitle(tab.id, title);
      update();
    });
    // A page that starts or stops making sound changes which icon the strip
    // should draw; without this event the speaker would wait for an unrelated
    // title/navigation update. The first audible report also latches
    // `everAudible`: the icon gate reads "has made sound", not "is making
    // sound", so a page that has gone quiet again keeps its speaker control.
    contents.on("audio-state-changed", () => {
      if (contents.isCurrentlyAudible()) tab.everAudible = true;
      update();
    });
    contents.on("did-start-loading", () => {
      tab.loading = true;
      /*
       * 一个新文档开始：如果上一个文档已经消费掉了补丁，这里必须重新注册。
       *
       * 首个文档不动这一处：那时 `replayClientIdentity` 已经赶在导航前注册好，
       * 此刻清掉 id 再补反而晚一步（实测首屏会丢）。上一个文档落地过
       * （`clientIdentityApplied`）之后，之前那份注册要么已经用掉，要么随
       * 会话释放消失，两种情况都得重新来过。
       */
      if (tab.clientIdentityApplied) {
        tab.clientIdentityScriptId = undefined;
        void this.ensureClientIdentity(tab);
      }
      update();
    });
    contents.on("did-stop-loading", () => {
      tab.loading = false;
      this.syncTab(tab);
      update();
    });
    contents.on("did-navigate", (_event, url) => {
      // An icon belongs to an origin, not to a tab. Keeping the old one across a
      // navigation would label the new site with the previous site's mark until
      // the new icon arrives.
      if (originOf(url) !== originOf(tab.url)) delete tab.favicon;
      /*
       * 元素句柄挂在文档上：跨文档导航（含刷新）之后，定位描述符描述的页面已经
       * 不存在，整体失效。旧 id 记入 staleHandleIds，此后使用报「页面已导航，
       * 句柄失效，请重新 find」而不是「句柄不存在」——两种情况该做的事不同。
       * 页内导航（did-navigate-in-page）不换文档，描述符仍然成立，不清空。
       */
      if (tab.elementHandles?.size) {
        const stale = tab.staleHandleIds ?? new Set<string>();
        for (const id of tab.elementHandles.keys()) stale.add(id);
        tab.staleHandleIds = stale;
      }
      tab.elementHandles = new Map();
      tab.url = url;
      // 真的导航走了：beforeunload 的放行标记已完成使命，兜底清掉。
      delete tab.unloadAnswer;
      update();
    });
    /*
     * beforeunload 拦下导航：Electron 不弹原生的「离开/留下」框，改发这个事件
     * （实测不发 Page.javascriptDialogOpening），所以离开拦截在这里记账。
     */
    contents.on("will-prevent-unload", (event) => {
      this.recordUnloadBlock(tab, event);
    });
    contents.on("did-navigate-in-page", (_event, url) => {
      tab.url = url;
      update();
    });
    // DevTools can also be closed from their own header; the toolbar's toggle
    // state has to follow that, or the button stays "on" after the panel is gone.
    contents.on("devtools-opened", update);
    contents.on("devtools-closed", update);
    /*
     * Login capture: the page hands the credentials to the main process through
     * a CDP binding, so they never enter the app's renderer. The script is
     * installed per document (a navigation replaces `window`).
     */
    contents.debugger.on("message", (_event, method, params) => {
      if (method !== "Runtime.bindingCalled") return;
      const payload = params as { name?: string; payload?: string } | undefined;
      if (payload?.name !== LOGIN_CAPTURE_BINDING || typeof payload.payload !== "string") return;
      let parsed: { username?: unknown; password?: unknown; origin?: unknown; path?: unknown };
      try {
        parsed = JSON.parse(payload.payload) as typeof parsed;
      } catch {
        return;
      }
      if (
        typeof parsed.username !== "string" ||
        typeof parsed.password !== "string" ||
        typeof parsed.origin !== "string"
      ) {
        return;
      }
      if (!parsed.username.trim() || !parsed.password) return;
      const extra = Array.isArray((parsed as { extraFields?: unknown }).extraFields)
        ? ((parsed as { extraFields: unknown[] }).extraFields
            .filter(
              (item): item is { label: string; value: string } =>
                Boolean(item) &&
                typeof item === "object" &&
                typeof (item as { label?: unknown }).label === "string" &&
                typeof (item as { value?: unknown }).value === "string",
            )
            .map((item) => ({ label: item.label.slice(0, 40), value: item.value.slice(0, 200) })))
        : [];
      this.options.onLoginCaptured?.({
        tabId: tab.id,
        username: parsed.username.trim().slice(0, 200),
        password: parsed.password.slice(0, 500),
        origin: parsed.origin,
        path: typeof parsed.path === "string" ? parsed.path : "/",
        ...(extra.length ? { extraFields: extra } : {}),
      });
    });
    contents.on("did-finish-load", () => {
      void this.installLoginCapture(tab);
      // A reload keeps the tab record, so the mute has to be put back on the
      // new document; a page the user muted must not come back talking.
      contents.setAudioMuted(Boolean(tab.muted));
      // Started at load, not only at first read: a caller asking "why did the
      // page break" wants the errors that happened before it thought to look.
      void this.installPageActivity(tab);
      // 这个文档已经消费掉了补丁；下一次加载必须重新注册。
      tab.clientIdentityApplied = true;
      /*
       * Re-apply a device after every navigation.
       *
       * A cross-document navigation replaces the renderer's view of the world,
       * and the metrics override does not follow it. Without this, clicking any
       * link on a page being tested as a phone dropped the page back to a
       * desktop viewport mid-flow — the exact moment the emulation matters.
       * `applyDevice` is a no-op when the device has not changed, so this costs
       * nothing on pages that are not being emulated.
       */
      if (tab.device) void this.applyDevice(tab, tab.device, { reapply: true });
    });
    /*
     * JS 弹窗会卡死页面，所以从页面一创建就盯着。
     *
     * 实测（Electron 45.2.1）：`confirm()` 打开后，**触发它的
     * `Input.dispatchMouseEvent` 永远不返回**，之后的 `Runtime.evaluate` 也一样
     * ——页面被阻塞在弹窗上。默认的 30 秒单命令上限会把一次 click 变成一次超时，
     * 调用方看到的却是「点了没反应」。而 `Page.handleJavaScriptDialog` 在弹窗
     * 打开期间仍能正常应答，所以只要知道有弹窗，就能把页面解开。
     *
     * 监听必须在这里注册，不能等到某个工具调用时：事件不重放，等工具跑起来时
     * 事件早就过去了。`Page.enable` 由 guest manager 的会话建立钩子保证（会话
     * 空闲释放后重开时会重放），所以订阅本身跟着 executor 走，不跟着会话走。
     */
    this.trackDialogs(tab);
    /*
     * Clicking anywhere inside a page selects that cell.
     *
     * Without this, the selection only moves when a dock row or a slot header is
     * clicked, which reads as "the highlighted cell is the last one I clicked in
     * the sidebar" instead of "the cell I am typing into". The native page owns
     * the click, so its focus event is the only signal that reaches us.
     */
    contents.on("focus", () => {
      // 拆出的页面在自己的窗口里获得焦点；它不上主舞台，焦点也不代表用户想把
      // 主舞台的选择切过去——点了弹窗里的页面后主舞台保持原样。
      if (this.options.popouts?.has(tab.id)) return;
      if (this.activeTabId === tab.id) return;
      this.selectPage(tab);
    });
    contents.on("render-process-gone", () => {
      tab.crashed = true;
      update();
    });
    contents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
      // -3 is an aborted navigation caused by another navigation starting.
      if (!isMainFrame || code === -3) return;
      tab.title = `${description || "加载失败"}`;
      tab.url = url;
      update();
    });
    contents.on("context-menu", (_event, params) => {
      const menu = Menu.buildFromTemplate([
        {
          label: "后退",
          enabled: this.safeNav(tab, "canGoBack"),
          click: () => contents.navigationHistory.goBack(),
        },
        {
          label: "前进",
          enabled: this.safeNav(tab, "canGoForward"),
          click: () => contents.navigationHistory.goForward(),
        },
        { type: "separator" },
        { label: "重新加载", click: () => contents.reload() },
        {
          label: "复制链接",
          enabled: Boolean(params.linkURL),
          click: () => {
            void import("electron").then(({ clipboard }) =>
              clipboard.writeText(params.linkURL || tab.url),
            );
          },
        },
        {
          label: "在系统浏览器中打开",
          click: () => {
            const target = normalizeEmbeddedUrl(tab.url);
            if (target) void shell.openExternal(target);
          },
        },
      ]);
      // 拆出的页面在自己的窗口上弹菜单，而不是把菜单弹回主窗口。
      const poppedWindow = this.options.popouts?.hostWebContents(tab.id);
      menu.popup({
        window: (poppedWindow ? BrowserWindow.fromWebContents(poppedWindow) : undefined) ??
          this.host ??
          undefined,
      });
    });
    contents.setWindowOpenHandler(({ url }) => {
      const target = normalizeEmbeddedUrl(url);
      if (target && /^https?:/i.test(target)) {
        // A popup belongs to the instance that opened it: same session, same
        // view slot. Treating it as a new slot would turn a login popup into an
        // extra screen region the user never asked for.
        void this.createTab({
          url: target,
          instanceId: tab.instanceId,
          openerId: tab.id,
          label: tab.label,
          ...(tab.color ? { color: tab.color } : {}),
        });
      } else if (/^https?:/i.test(url)) {
        void shell.openExternal(url);
      }
      return { action: "deny" };
    });
    contents.on("will-navigate", (event, url) => {
      if (normalizeEmbeddedUrl(url)) return;
      event.preventDefault();
      if (/^https?:/i.test(url) || /^mailto:/i.test(url)) void shell.openExternal(url);
    });
    contents.on("before-input-event", (event, input) => {
      // One physical press arrives twice: `before-input-event` fires for the
      // keyDown and again for the keyUp. Shortcuts act on the way down only —
      // they are commands, not states.
      if (input.type !== "keyDown") return;
      const key = input.key.toLowerCase();
      const modifier = process.platform === "darwin" ? input.meta : input.control;
      if (modifier && key === "f") {
        event.preventDefault();
        this.options.onFocusTab?.(tab.id);
      }
      if (modifier && key === "w") {
        event.preventDefault();
        this.closeTab(tab.id);
      }
      // Browser muscle memory: Ctrl+R / F5 reload the page the key lands on,
      // Ctrl+Shift+R bypasses the cache. Electron binds no default reload, so
      // without the interception the keystroke dies in the page and reads as
      // a dead shortcut.
      if (key === "f5" || (modifier && key === "r")) {
        event.preventDefault();
        if (modifier && input.shift) this.hardReload(tab.id);
        else this.reload(tab.id);
      }
      // The same toggle Chrome offers: F12, and Ctrl+Shift+I for laptops whose
      // F12 shares a row with volume.
      // Auto-repeat is ignored: holding the key would otherwise flip the panel
      // open and shut until the user lets go.
      if (!input.isAutoRepeat && (key === "f12" || (modifier && input.shift && key === "i"))) {
        event.preventDefault();
        if (this.devtoolsOpen(tab)) this.closeDevTools(tab.id);
        else this.openDevTools(tab.id);
      }
      // Zoom has to be intercepted here: a page can swallow Ctrl +/- itself
      // (code editors do), and the gesture must still work on that page.
      if (modifier && (key === "=" || key === "+")) {
        event.preventDefault();
        this.zoomBy(tab.id, "in");
      }
      if (modifier && (key === "-" || key === "_")) {
        event.preventDefault();
        this.zoomBy(tab.id, "out");
      }
      if (modifier && key === "0") {
        event.preventDefault();
        this.zoomBy(tab.id, "reset");
      }
    });
    /*
     * Ctrl + wheel, which is how most people zoom.
     *
     * Electron does not bind it, and without this handler the gesture reaches
     * the page and is either ignored or — worse — scrolls the page diagonally,
     * because Chromium treats ctrl+wheel as a pinch on some platforms. Routing
     * it through `zoomBy` also means the overlay and the clamp behave exactly
     * like the keyboard.
     */
    contents.on("zoom-changed", (_event, direction) => {
      this.zoomBy(tab.id, direction === "in" ? "in" : "out");
    });
  }

  private syncTab(tab: TabRecord): void {
    const contents = tab.view.webContents;
    if (contents.isDestroyed()) return;
    tab.url = contents.getURL() || tab.url;
    const title = contents.getTitle();
    if (title) tab.title = title;
  }

  /**
   * Waits for the page to have landed on `url` with a parsed document.
   *
   * `readyState` alone is not enough: the document being replaced is *also*
   * `complete`, so a check that only looked at it returned immediately against
   * the old page — the flow then waited on elements of the page it was leaving
   * and read from the wrong document. The URL is the signal that the navigation
   * actually happened.
   *
   * A redirect to a *different path* is the normal shape of a login page
   * (`/` → `/login`, `/login` → `/home`), so a URL comparison against the
   * requested address is not a reliable arrival test on its own: matching only
   * the requested path made every such navigation wait out the whole deadline.
   * A ten-second stall did not read as "a redirect happened", it read as the app
   * being slow. Arrival is therefore either "the URL we asked for" or "any URL
   * other than the one we started from, fully parsed" — both mean the document
   * that is now loaded is the new one.
   */
  private async whenReady(
    tab: TabRecord,
    url: string,
    startedFrom?: string,
    timeoutMs = 10_000,
  ): Promise<void> {
    const startedAt = Date.now();
    const wanted = normalizeEmbeddedUrl(url) ?? url;
    while (Date.now() - startedAt < timeoutMs) {
      try {
        const ready = await tab.cdp.evaluate<{ href: string; state: string }>(
          "({ href: location.href, state: document.readyState })",
        );
        if (navigationArrived({ ...ready, wanted, startedFrom })) return;
      } catch {
        // Navigation in progress: the execution context is being replaced.
      }
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
  }

  /**
   * Navigates the tab and reports whether the page let it happen.
   *
   * 返回体在导航真的完成时是 `{ tab }`；被 beforeunload 拦下时多出
   * `cancelled: "beforeunload"` 与说明——拦截后的「成功」比失败更误导，调用方
   * 会拿着旧页面的地址当新地址继续走。拦截记录本身可应答：read_browser_dialog
   * 看它，handle_browser_dialog 决定去留（accept=true 重发这次导航）。
   */
  async navigate(
    tabId: string,
    url: string,
  ): Promise<{ tab: EmbeddedTab; cancelled?: "beforeunload"; note?: string }> {
    const tab = this.requireTab(tabId);
    // 真实弹窗挡着时页面发不了命令，导航只会空等：先答弹窗。
    if (tab.dialog && tab.dialog.blocksPage !== false) this.throwIfDialogOpen(tab);
    const target = normalizeEmbeddedUrl(url);
    if (!target) throw new Error("只支持 http(s) 地址");
    /*
     * 重新加载同一个地址时，地址比较在导航发生**之前**就为真——这是「流程第一步
     * 导航到站点首页，而页面已经在那儿」的常见情形。解法不在 `whenReady` 里加
     * 判据（那要靠猜事件时序），而是让流程步骤自己识别这种情况：已经在该地址
     * 而且没在加载，就没有任何事要做，后续步骤直接作用在当前文档上。想刷新页面
     * 是 `reload` 动作的职责，不是 `navigate` 的。
     */
    const before = (() => {
      try {
        return tab.view.webContents.getURL();
      } catch {
        return "";
      }
    })();
    // A frozen page must take the navigation; loadURL alone can leave the
    // old document parked in the lifecycle cache.
    this.wakeTab(tabId);
    /*
     * 导航之前补注册客户端特征。
     *
     * 必须在这里，不能只靠 `did-start-navigation`：那个事件发出时 Chromium
     * 已经开始建新文档，注册赶不上同一次导航（实测：首个文档有补丁，第二次
     * 导航后的文档没有）。`navigate` 是唯一一个「已知马上要换文档」的时刻，
     * 所以在这里同步注册，保证下一个文档一定带上。
     */
    await this.refreshClientIdentity(tab);
    // will-prevent-unload 不带去向，主进程发起的导航只有这里知道目标。
    tab.pendingUnloadNav = target;
    // 拦截记录一出现就返回，不等加载超时：拦截本身几毫秒内就已成事实。
    let resolveUnload!: () => void;
    const unloadPromise = new Promise<void>((done) => {
      resolveUnload = done;
    });
    tab.unloadWait = { promise: unloadPromise, resolve: resolveUnload };
    try {
      await tab.view.webContents.loadURL(target).catch(() => {
        // 拦截（did-fail-load）与加载失败都到这里；是不是拦截由下面的记录说话。
      });
      if (this.options.guests) {
        await Promise.race([this.whenReady(tab, target, before), tab.unloadWait.promise]);
      }
      /*
       * 等采集器在这份文档上装好再返回。
       *
       * `readyState === "complete"` 与 `installPageActivity` 是两条独立的异步
       * 任务，前者先成立不代表后者已完成。调用方在导航返回后立刻 `fetch`，
       * 若采集器尚未包装 `window.fetch`，这次请求不会被记录——表现为
       * 「接口明明回来了，`read_browser_requests` 却是空的」，而且只在机器
       * 忙、时序挤在一起时复现。这里补一次等待，把这个窗口关掉。
       */
      await this.installPageActivity(tab);
    } finally {
      if (tab.unloadWait?.promise === unloadPromise) delete tab.unloadWait;
      // 拦截记录已经在 blockedTarget 里抄走了地址；记录没产生就说明这次导航
      // 与拦截无关，别把地址留给下一次无关的拦截。
      if (tab.dialog?.type !== "beforeunload") delete tab.pendingUnloadNav;
    }
    const blocked = tab.dialog?.type === "beforeunload" && tab.dialog.blocksPage === false;
    this.syncTab(tab);
    // The page is no longer blank, so it has to take over its cell: until now
    // the renderer was drawing the app's own new-tab surface there instead.
    this.applyLayout();
    this.emitState();
    if (blocked) {
      return {
        tab: this.describe(tab),
        cancelled: "beforeunload",
        note: BEFOREUNLOAD_HINT,
      };
    }
    return { tab: this.describe(tab) };
  }

  back(tabId: string): void {
    const tab = this.requireTab(tabId);
    this.wakeTab(tabId);
    if (this.safeNav(tab, "canGoBack")) tab.view.webContents.navigationHistory.goBack();
  }

  forward(tabId: string): void {
    const tab = this.requireTab(tabId);
    this.wakeTab(tabId);
    if (this.safeNav(tab, "canGoForward")) tab.view.webContents.navigationHistory.goForward();
  }

  reload(tabId: string): void {
    const tab = this.requireTab(tabId);
    this.wakeTab(tabId);
    tab.crashed = false;
    tab.view.webContents.reload();
  }

  /** Reloads bypassing the HTTP cache — Chrome's Ctrl+Shift+R. */
  hardReload(tabId: string): void {
    const tab = this.requireTab(tabId);
    this.wakeTab(tabId);
    tab.crashed = false;
    tab.view.webContents.reloadIgnoringCache();
  }

  /** Reloads whatever page the chrome is currently framing (app-level Ctrl+R). */
  reloadActive(): void {
    if (this.activeTabId) this.reload(this.activeTabId);
  }

  /**
   * Zooms whatever page the chrome is currently framing (app-level Cmd+±/0).
   *
   * The menu accelerator is the only path left for these keys once the native
   * View menu stops using Electron's `viewMenu` role, so the active page has to
   * be addressable without the renderer naming a tab id.
   */
  zoomActive(direction: "in" | "out" | "reset"): number | undefined {
    if (!this.activeTabId) return undefined;
    return this.zoomBy(this.activeTabId, direction);
  }

  /**
   * Drops the page's HTTP cache, then reloads it — "empty cache and reload".
   *
   * The cache is per session, not per page: Electron offers no per-URL purge, so
   * this clears the identity's whole partition cache. That is the honest scope —
   * other pages in the same profile will re-fetch too — and it is why the menu
   * item is not a plain refresh.
   *
   * The reload waits for the clear: reloading first lets in-flight subresources
   * be answered from the cache being cleared, which is the exact thing the user
   * clicked to avoid.
   */
  async clearCacheAndReload(tabId: string): Promise<void> {
    const tab = this.requireTab(tabId);
    this.wakeTab(tabId);
    await session.fromPartition(this.partitionOf(tab)).clearCache();
    if (tab.view.webContents.isDestroyed()) return;
    tab.crashed = false;
    // `reloadIgnoringCache` as well: the clear handles what is on disk, this
    // handles what is already in the renderer's memory cache.
    tab.view.webContents.reloadIgnoringCache();
  }

  hardReloadActive(): void {
    if (this.activeTabId) this.hardReload(this.activeTabId);
  }

  /**
   * The click rules live in `planTabClick`; this applies the result, re-runs the
   * grid math when an instance swapped into a slot, and moves focus into the page.
   *
   * Slot membership is by instance, so a click on a secondary page only switches
   * which page that instance shows; only a click on an instance's root page can
   * pull it onto the stage.
   */
  activate(tabId: string): EmbeddedState {
    const tab = this.requireTab(tabId);
    // 拆出的页面选中 = 把弹窗提到前台；strip 高亮它，主舞台不重排——它的像素
    // 不在舞台里。
    const poppedContents = this.options.popouts?.has(tabId)
      ? this.options.popouts.hostWebContents(tabId)
      : undefined;
    const popWindow =
      poppedContents && !poppedContents.isDestroyed()
        ? BrowserWindow.fromWebContents(poppedContents)
        : undefined;
    if (popWindow && !popWindow.isDestroyed()) {
      // 拆出的页面选中 = 把弹窗提到前台；strip 高亮它，主舞台不重排——它的像素
      // 不在舞台里。restore/show 只保证「可见」：已经可见、只是被压在主窗口
      // 后面的弹窗，show() 是空操作，Windows 的 focus() 又常被前台策略拒绝——
      // 真正把窗口挪到前面的是 moveTop()，focus() 负责接键入。
      if (popWindow.isMinimized()) popWindow.restore();
      popWindow.show();
      popWindow.moveTop();
      popWindow.focus();
      this.setActivePage(tab);
      this.emitState();
      return this.state();
    }
    this.setActivePage(tab);
    const root = this.instanceRoot(tab.instanceId) ?? tab;
    const plan = planTabClick(
      {
        tabs: this.tabs.map((item) => this.describe(item)),
        views: this.views.map((view) => this.describeView(view)),
        ...(this.activeTabId ? { activeTabId: this.activeTabId } : {}),
        ...(this.activeViewId ? { activeViewId: this.activeViewId } : {}),
      },
      root.id,
    );
    this.activeTabId = tab.id;
    if (plan.activeViewId) this.activeViewId = plan.activeViewId;
    else delete this.activeViewId;
    for (const next of plan.views) {
      const current = this.findView(next.id);
      if (!current) continue;
      current.slotTabs = [...next.slotTabs];
      if (next.focusedTabId) current.focusedTabId = next.focusedTabId;
      else delete current.focusedTabId;
    }
    this.applyLayout();
    this.focusActiveView();
    this.emitState();
    return this.state();
  }

  private focusActiveView(): void {
    if (!this.activeTabId) return;
    const tab = this.findTab(this.activeTabId);
    const contents = tab?.view?.webContents;
    if (!contents || contents.isDestroyed()) return;
    contents.focus();
  }

  /**
   * Closes whatever page the chrome is currently framing.
   *
   * Returns false when nothing is open, so the caller can fall back to the
   * window: on a settings page Cmd+W must still close the window, not do
   * nothing.
   */
  closeActiveTab(): boolean {
    if (!this.activeTabId) return false;
    this.closeTab(this.activeTabId);
    return true;
  }

  closeTab(tabId: string): EmbeddedState {
    const tab = this.findTab(tabId);
    if (!tab) return this.state();
    // 页面关闭时它的弹窗没有存在的意义。dock 先撤销登记再销毁，弹窗的
    // closed 钩子看到登记已撤就不会走「回主舞台」的换代。
    void this.options.popouts?.dock(tabId).catch(() => undefined);
    const view = tab.viewId ? this.findView(tab.viewId) : undefined;
    // A split cell that was showing this exact page loses its pin first, so the
    // cell falls back to the instance's active page instead of pointing at a
    // closed one. `normalizeSlotPages` would catch it later, but the cell would
    // be blank for one broadcast before that runs.
    //
    // The cell itself goes too when the instance still holds another cell: with
    // no page of its own it would draw the same window as its sibling, which is
    // the duplicate the pinning exists to avoid.
    if (view?.slotPages) {
      const released: number[] = [];
      view.slotPages = view.slotPages.map((id, index) => {
        if (id !== tabId) return id;
        const rootId = view.slotTabs[index];
        if (rootId && view.slotTabs.some((other, at) => at !== index && other === rootId)) {
          released.push(index);
        }
        return null;
      });
      if (!view.slotPages.some(Boolean)) delete view.slotPages;
      for (const index of released) view.slotTabs[index] = null;
      this.dropOrphanPins(view);
    }
    const instanceId = tab.instanceId;
    const wasActive = this.instanceActive.get(instanceId) === tabId;
    const siblings = this.instanceTabs(instanceId).filter((item) => item.id !== tabId);
    this.discardTab(tab);
    // The instance keeps running on its remaining pages: closing one page is not
    // closing the window. Only the last page frees the view slot.
    if (view && siblings.length === 0) {
      view.slotTabs = view.slotTabs.map((id) => (id === instanceId || id === tabId ? null : id));
      if (view.focusedTabId === instanceId || view.focusedTabId === tabId) {
        delete view.focusedTabId;
      }
      // The container stays: it may be intentionally empty, waiting for a page.
    } else if (view && siblings.length > 0) {
      /**
       * A slot names an instance by its root page's id. Closing that page left
       * the slot pointing at a tab that no longer exists, so resolving the grid
       * dropped the cell's contents — the surviving pages were still running,
       * just unreachable from the stage. The oldest survivor takes the name.
       */
      const successor = siblings[0];
      if (successor) {
        view.slotTabs = view.slotTabs.map((id) =>
          id === tabId || id === instanceId ? successor.id : id,
        );
        if (view.focusedTabId === tabId || view.focusedTabId === instanceId) {
          view.focusedTabId = successor.id;
        }
      }
    }
    const survivor = siblings[siblings.length - 1];
    if (survivor) {
      if (wasActive || !this.instanceActive.has(instanceId)) this.setActivePage(survivor);
    } else {
      this.instanceActive.delete(instanceId);
    }
    if (this.activeTabId === tabId) {
      // Stay inside the instance first, then the same view, then anywhere.
      const inView = view ? this.tabs.filter((item) => item.viewId === view.id) : [];
      this.activeTabId =
        survivor?.id ?? inView[inView.length - 1]?.id ?? this.tabs[this.tabs.length - 1]?.id;
      if (survivor && view) view.focusedTabId = this.instanceRoot(instanceId)?.id;
    }
    this.applyLayout();
    this.emitState();
    return this.state();
  }

  /**
   * Opens one more page inside an existing browser instance.
   *
   * This is the strip's "+". A new instance would be a second browser with a
   * second session, which is the opposite of what a profile with a console open
   * needs; the page has to join the same cookies, storage and window.
   */
  async openInInstance(instanceId: string): Promise<EmbeddedState> {
    const root = this.instanceRoot(instanceId);
    if (!root) throw new Error(`浏览器不存在：${instanceId}`);
    const tab = await this.createTab({ instanceId: root.id });
    this.activate(tab.id);
    return this.state();
  }

  /**
   * Duplicates a page in its own instance.
   *
   * Same session, same address, same cell — the copy only becomes a second page
   * in the strip, which is what "duplicate this tab" means in a browser. A blank
   * page has nothing to duplicate but the tab itself, so the copy is blank too.
   */
  async duplicateTab(tabId: string): Promise<EmbeddedState> {
    const tab = this.requireTab(tabId);
    const copy = await this.createTab({
      instanceId: tab.instanceId,
      openerId: tab.id,
      label: tab.label,
      ...(isBlankTab(tab) ? {} : { url: tab.url }),
    });
    this.activate(copy.id);
    return this.state();
  }

  /** Closes every page of an instance except the one named. */
  closeOtherTabs(tabId: string): EmbeddedState {
    const tab = this.requireTab(tabId);
    for (const sibling of this.instanceTabs(tab.instanceId)) {
      if (sibling.id !== tab.id) this.closeTab(sibling.id);
    }
    return this.state();
  }

  /**
   * 单个页面的公开描述（拆出编排需要 instanceId 判断「同实例一个弹窗」）。
   */
  describeTab(tabId: string): EmbeddedTab {
    return this.describe(this.requireTab(tabId));
  }

  /**
   * 把一个页面在窗口之间搬迁：拆出到弹窗（`"popout"`）或收回主舞台（`"stage"`）。
   *
   * 节点无法跨窗口迁移——`<webview>` 归宿主渲染层 DOM 所有，卸载即销毁
   * guest（2026-11-18 spike 实测）——所以搬迁是完整的换代：旧载体先完整释放
   * （teardown CDP 会话，等它应答，再让旧窗口删节点；顺序反了会在在途命令
   * 下面抽走 native target，进程级崩溃），新窗口按同一分区重建节点。分区在
   * session 层，登录态、Cookie 与存储跨换代原样保留；CDP 会话在新节点上重开，
   * guest manager 的会话建立钩子重放会话内状态（预置脚本、`Page.enable`）。
   *
   * 挂载请求按 tabId 路由（guestHost 实现查 popouts 登记），所以「拆出」必须
   * 先登记弹窗再进到这里，收回则相反——先换代，登记撤销后新节点自然落在
   * 主窗口。
   *
   * 页面本体在换代中重载一次：SPA 内存态与未提交的表单不保留，这是重建路径
   * 的固有限制；会话层（登录态）不丢。
   */
  async remountCarrier(tabId: string, target: "popout" | "stage"): Promise<EmbeddedTab> {
    // 不走 requireTab：换代场景恰恰是「载体刚死」——弹窗被用户关掉时 tab 的
    // 旧 guest 已销毁，requireTab 对此抛「页面已关闭」。tab 记录本身还在，
    // 要换掉的正是那具死载体。
    const tab = this.findTab(tabId);
    if (!tab) throw new Error(`标签页不存在：${tabId}`);
    const partition = this.partitionOf(tab);
    const url = tab.url;
    const muted = tab.muted;
    const zoom = tab.zoomOverride ?? this.defaultZoom;
    const poppedOut = this.options.popouts?.has(tab.id) ?? false;

    // 1. 释放旧载体。弹窗被用户直接关掉时 guest 已随窗口销毁，release 与
    //    unmount 都要按「已经没了」处理而不是报错。
    await this.guests.release(tabId).catch(() => undefined);
    this.guests.unmount(tabId);
    // 「节点已布局」的标记跟着旧节点走：不清掉的话，换代后的命令会在新节点
    // 还没有真实视口时就放行，页内可见性检查全部答 false。
    this.guests.forgetLaidOut?.(tabId);

    // 2. 在目标窗口重建节点。弹窗模式用恒定 {0,0} 原点的 surface：bounds
    //    记录弹窗内容区（下一步写入），不掺入主舞台偏移。
    const mounted = await this.guests.mount({ tabId, partition, url });
    tab.view =
      target === "popout"
        ? new GuestPageSurface(mounted.contents, () => ({ x: 0, y: 0 }))
        : new GuestPageSurface(mounted.contents, () => ({
            x: this.stage?.x ?? 0,
            y: this.stage?.y ?? 0,
          }));
    tab.cdp = this.guestExecutor(tabId);
    tab.view.webContents.setAudioMuted(Boolean(muted));
    this.wireTab(tab);
    this.applyZoom(tab, zoom);

    if (target === "popout") {
      const size = this.options.popouts?.contentSize(tab.id);
      if (size) tab.view.setBounds({ x: 0, y: 0, width: size.width, height: size.height });
      // 拆出把实例从视图槽位摘出来：槽位显示的是实例的 active 页，而那页马上
      // 就不在舞台上了，留着一个画不出的格子比空着更误导。
      this.detachFromView(tab);
      // 主舞台若正选中这一页，切走：留着的选中项画不出像素，下一次布局会让
      // 舞台空白。
      if (this.activeTabId === tab.id) this.retargetActiveTabFrom(tab.id);
    }

    this.applyLayout();
    this.emitState();
    if (target === "stage") this.activate(tab.id);
    return this.describe(tab);
  }

  /**
   * 把主舞台的选择从 `tabId` 挪开：优先同实例的其它页，再退到任意其它标签。
   * 都没有时清空选择（舞台留白比指向一个画不出的页面诚实）。
   */
  private retargetActiveTabFrom(tabId: string): void {
    const current = this.findTab(tabId);
    const sibling = current
      ? this.instanceTabs(current.instanceId).find((item) => item.id !== tabId)
      : undefined;
    const fallback = this.tabs.find(
      (item) => item.id !== tabId && !this.options.popouts?.has(item.id),
    );
    const next = sibling ?? fallback;
    if (next) {
      this.activeTabId = next.id;
      this.setActivePage(next);
    } else {
      delete this.activeTabId;
    }
  }

  /**
   * 弹窗尺寸变化后重新记录 bounds（截图路径与在屏判断读它）。
   *
   * 由主进程在弹窗 `resize` 事件里调用；页面节点的摆放是弹窗渲染层自己的事，
   * 这里只维护记录值。
   */
  syncPopoutBounds(tabId: string): void {
    if (!this.options.popouts?.has(tabId)) return;
    const tab = this.findTab(tabId);
    const size = this.options.popouts.contentSize(tabId);
    if (!tab || !size) return;
    tab.view?.setBounds({ x: 0, y: 0, width: size.width, height: size.height });
  }

  private discardTab(tab: TabRecord): void {
    const index = this.tabs.indexOf(tab);
    if (index >= 0) this.tabs.splice(index, 1);
    /*
     * The panel goes with its page.
     *
     * `dropDevTools` used to be reachable only from the explicit close paths —
     * the key, the toolbar row, the title band's button. Closing the *tab* is
     * not one of them, so the panel's `WebContentsView` survived: the tab was
     * gone from the strip while a full DevTools front-end stayed alive and kept
     * painting wherever it had last been placed. Nothing would ever close it,
     * because every path that could find it looked up a tab that no longer
     * existed.
     */
    this.dropDevTools(tab);
    this.stopPerfSampling(tab);
    this.stopThreadSampling(tab);
    this.aiActiveUntil.delete(tab.id);
    this.frozenTabs.delete(tab.id);
    this.stagedTabs.delete(tab.id);
    // A dialog's timers belong to the page that opened them; a closed tab must
    // not keep a timer alive that would then try to answer a dialog on a page
    // nobody can reach.
    this.clearDialog(tab);
    // The last page of an instance carries the instance with it; drop the
    // clean-session marker with it so the set does not grow forever.
    if (!this.tabs.some((item) => item.instanceId === tab.instanceId)) {
      this.cleanInstances.delete(tab.instanceId);
      this.instanceProfiles.delete(tab.instanceId);
      this.ephemeralInstances.delete(tab.instanceId);
      this.instanceActive.delete(tab.instanceId);
    }
    // A page still waiting for its carrier has neither an executor nor a
    // surface; the tab record is written before either exists, so closing it
    // early has to be a no-op rather than a null dereference.
    tab.cdp?.detach();
    // A guest's node belongs to the renderer, so it cannot be removed here —
    // and it must not be: destroying the guest while a CDP command is in flight
    // is a process-level crash. The handshake closes the session, and only its
    // reply authorises the renderer to drop the node.
    const guests = this.guests;
    void guests
      .release(tab.id)
      .catch(() => undefined)
      .then(() => guests.unmount(tab.id));
  }

  private closeAllTabs(): void {
    this.stopTouchCursorPoller();
    for (const tab of [...this.tabs]) this.discardTab(tab);
    this.tabs = [];
    this.views = [];
    this.cleanInstances.clear();
    this.instanceProfiles.clear();
    this.ephemeralInstances.clear();
    this.activeTabId = undefined;
    this.activeViewId = undefined;
  }

  /** Closes the surface entirely; used on app shutdown. */
  dispose(): void {
    this.stopTouchCursorPoller();
    this.closeAllTabs();
    this.host = null;
    this.stage = null;
    this.lastStage = null;
  }

  /**
   * Rebuilds a view's slot table from its layout.
   *
   * The slot count follows the layout, not the stage: it is decided by the preset
   * or the hand-dragged fractions, so this must not depend on the browser page
   * being mounted.
   */
  private normalizeSlots(view: ViewRecord): void {
    const count = embeddedSlotRects(
      view.layoutId,
      { x: 0, y: 0, width: 1, height: 1 },
      view.slotRects,
    ).length;
    view.slotTabs = resolveSlotTabs(
      this.viewRoots(view.id).map((tab) => tab.id),
      view.slotTabs,
      count,
      // A slot table that already repeats an instance is a deliberate split;
      // re-resolving must not collapse it back to one cell.
      { allowDuplicates: this.viewHasSplit(view) },
    );
    // Page pins follow the slots they belong to: a reshuffle that moved a cell
    // to another instance, or a trimmed tail, must not leave a stale pin.
    const pages = this.normalizeSlotPages(view);
    if (pages.some(Boolean)) view.slotPages = pages;
    else delete view.slotPages;
    if (view.focusedTabId && !view.slotTabs.includes(view.focusedTabId)) {
      // The focused page may sit in a trimmed slot; keep the marker honest
      // instead of leaving it on a cell that no longer exists.
      const first = view.slotTabs.find((id): id is string => Boolean(id));
      if (first) view.focusedTabId = first;
      else delete view.focusedTabId;
    }
  }

  /** True while two slots of this view hold the same instance on purpose. */
  private viewHasSplit(view: ViewRecord): boolean {
    const seen = new Set<string>();
    for (const id of view.slotTabs) {
      if (!id) continue;
      if (seen.has(id)) return true;
      seen.add(id);
    }
    return false;
  }

  /**
   * Drops pins whose cell no longer repeats another cell's instance.
   *
   * A pin is only meaningful while its instance fills at least two cells. Once a
   * split collapses — the pinned page closed, the duplicate cell cleared — any pin
   * left behind would silently freeze the surviving cell on whatever page it was
   * showing, and the strip would look like it could still switch pages but could
   * not.
   */
  private dropOrphanPins(view: ViewRecord): void {
    if (!view.slotPages) return;
    const pages = this.normalizeSlotPages(view);
    if (pages.some(Boolean)) view.slotPages = pages;
    else delete view.slotPages;
  }

  /**
   * The rect a page's view takes inside its cell, and the zoom to go with it.
   *
   * Adaptive pages fill the cell at their usual zoom. Fixed-viewport pages are
   * scaled to fit and centred, with the zoom factor set to the fit scale so the
   * page lays out at exactly the requested CSS size — the same trade devtools
   * responsive mode makes. Remembering the resolved scale on the tab keeps
   * `applyZoom` honest from wherever layout next touches the page.
   */
  private placePageSurface(tab: TabRecord, cell: StageRect): StageRect {
    const viewport = this.viewportOf(tab);
    if (!viewport) {
      /*
       * Leaving a fixed viewport hands the zoom factor back.
       *
       * The fit scale owns `webContents` zoom while a viewport is active. Every
       * caller that clears a viewport is supposed to reset it, but layout is the
       * one place that runs for every path — doing it here means a page cannot
       * stay shrunk at an old fit factor just because one caller forgot. The
       * page would otherwise report a desktop viewport while rendering at 36%.
       */
      delete tab.viewportScale;
      delete tab.fitCell;
      this.applyZoom(tab, tab.zoomOverride ?? this.defaultZoom);
      return cell;
    }
    const { rect, scale } = viewportFitRect(cell, viewport);
    tab.viewportScale = scale;
    tab.fitCell = cell;
    tab.view.webContents.setZoomFactor(scale);
    return rect;
  }

  private applyLayout(): void {
    const host = this.host;
    if (!host || host.isDestroyed()) return;
    /**
     * Slot tables are layout *state*, not geometry, so they are normalized even
     * when no stage has been reported.
     *
     * The browser page is not always mounted: the user may be on the accounts
     * page, and an MCP call can arrive before the renderer has reported its
     * stage. Skipping this left `slotTabs` at the old length, so switching 2×2 →
     * 2×1 from `set_browser_layout` still listed four entries and a later launch
     * reused a grid the user had already changed.
     */
    const current = this.activeView();
    if (current) this.normalizeSlots(current);
    if (!this.stage) {
      // No stage means the browser page is not mounted (the console covers it,
      // or the window has no chrome yet). Guests keep their nodes but give up
      // their place: the renderer hides a page that reports no rect, and
      // leaving the last rect behind would paint pages over the console.
      for (const tab of this.tabs) {
        // A tab is published before its carrier exists — the renderer has to
        // see the page in order to mount a node for it — so this can run while
        // `view` is still the placeholder. Reading `webContents` off it threw
        // here on the first state broadcast of a fresh session.
        const contents = tab.view?.webContents;
        if (!contents || contents.isDestroyed()) continue;
        // 拆出的页面不归零：bounds 是弹窗内容区的记录，不是主窗口的舞台位置。
        if (this.options.popouts?.has(tab.id)) continue;
        tab.view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
      }
      this.stagedTabs.clear();
      this.dockAllDevTools();
      return;
    }

    const view = this.activeView();
    if (!view) {
      /*
       * Flat mode: one page fills the whole stage.
       *
       * This used to subtract `EMBEDDED_SLOT_HEADER` from the top, because the
       * flat stage drew a header band with the instance's page tabs. It does not
       * draw one any more — the window-level strip above the toolbar owns the
       * tabs in every mode, and the flat band was a second identical row. The
       * subtraction stayed behind, so every flat page was inset 26px and the
       * stage showed a dark band above it that belonged to nothing.
       */
      const staged = new Set<string>();
      const tab = this.activeTabId ? this.findTab(this.activeTabId) : undefined;
      const page = tab ? this.activePageOf(tab.instanceId) : undefined;
      // A page that has not navigated anywhere keeps its rect off the stage so the
      // app's own new-tab surface (search box, engine picker) is what the user
      // sees. The renderer draws it; there is no page to draw behind it.
      // `view` is the placeholder until `openCarrier` returns — the tab is
      // published long before that, and `setStage` can land inside the gap. The
      // no-stage branch above guards this read; this branch used to assume the
      // carrier had already arrived and crashed on the first broadcast instead.
      if (
        page &&
        !page.viewId &&
        // 拆出的页面画在弹窗里，不占主舞台：选中它时舞台留白，像素归弹窗管。
        !this.options.popouts?.has(page.id) &&
        !isBlankTab(page) &&
        page.view?.webContents &&
        !page.view.webContents.isDestroyed()
      ) {
        void this.wakeTab(page.id);
        page.view.setBounds(this.placePageSurface(page, this.stage));
        staged.add(page.id);
      }
      this.parkUnstaged(staged);
      this.dockAllDevTools();
      return;
    }

    const slots = insetSlotRects(
      embeddedSlotRects(view.layoutId, this.stage, view.slotRects),
      this.stage,
    );
    // One cell is the browser, not a grid: no band, so the page gets the whole
    // rectangle. Several cells keep the band, because the account name and the
    // page tabs are what tell the cells apart.
    const header = stageDrawsSlotHeaders(slots.length) ? EMBEDDED_SLOT_HEADER : 0;
    const staged = new Set<string>();
    // `slotTabs` was already normalized above; the geometry is the only thing
    // left to do here.
    slots.forEach((slot, index) => {
      const rootId = view.slotTabs[index];
      if (!rootId) return;
      // A slot shows one instance; which page of it is on screen is decided by
      // `slotPages` when the cell pinned one (same-account side by side), and by
      // `instanceActive` otherwise, so popups reuse the slot instead of adding a
      // cell.
      const page = this.pageForSlot(view, index);
      // Same placeholder hazard as the flat branch: a tab can sit in `slotTabs`
      // before its carrier exists (assigned at creation, or mid-batch), so the
      // view may still be the null placeholder here.
      if (!page || !page.view || page.view.webContents.isDestroyed()) return;
      // Same reason as the flat branch: a blank page keeps its cell for HTML.
      if (isBlankTab(page)) return;
      void this.wakeTab(page.id);
      page.view.setBounds(this.placePageSurface(page, embeddedViewRect(slot, header)));
      staged.add(page.id);
    });
    this.parkUnstaged(staged);
    this.dockAllDevTools();
  }

  /**
   * Re-seats every open panel beside its page after a layout pass.
   *
   * `applyLayout` writes each page's *full* cell, which is correct for a page
   * with no panel and wrong for one with a panel: the panel would be left where
   * it was while the page grew under it. Docking afterwards is what keeps the
   * two halves of the split on the same cell through a resize, a layout change,
   * a tab switch and a dragged stage divider. Pages that left the stage get
   * their panel parked by the same call.
   */
  private dockAllDevTools(): void {
    for (const tab of this.tabs) {
      if (tab.devtools) this.placeDevTools(tab);
    }
  }

  /**
   * Clears the placement of every page this pass did not stage.
   *
   * `stagedTabs` is documented as "recomputed by applyLayout", but it was only
   * ever added to, and no page's bounds were ever cleared. Switching to a new tab
   * therefore left the previous page holding a full-stage rect: `getBounds()`
   * still said "I am the stage", `viewIsOnScreen` still said yes, and the
   * renderer kept painting it. The tab strip moved, the address bar emptied, and
   * the pixels did not — reported as "the new tab does not actually switch".
   *
   * Only pages that *had* a box are cleared. A page that has never been placed
   * (a background tab opened through MCP, one that is still loading) keeps its
   * zero rect and, more importantly, is never given one here: writing a rect and
   * then clearing it would leave the guest with a box it was laid out for and
   * then had taken away, and `capturePage` on that reports `UnknownVizError`
   * instead of pixels — which is how a background screenshot stopped working
   * when this first cleared everything unconditionally.
   */
  private parkUnstaged(staged: Set<string>): void {
    for (const tab of this.tabs) {
      if (staged.has(tab.id)) continue;
      // 拆出的页面不属于主窗口的舞台：它的 bounds 记录的是弹窗内容区（remount
      // 时写入，resize 时跟随），归零会让截图路径把它当成没有视口的页面。
      if (this.options.popouts?.has(tab.id)) continue;
      const contents = tab.view?.webContents;
      if (!contents || contents.isDestroyed()) continue;
      // A page with a fixed viewport keeps the box that viewport asks for
      // instead of being zeroed. Clearing it made `set_browser_viewport` a no-op
      // for any page the user was not looking at: the call returned the size it
      // had stored while `innerWidth` still read the old value, and the page only
      // picked the size up if it was later brought on stage. The box is placed
      // just off the window, so the page is still culled from the compositor and
      // still unreachable by the pointer.
      const viewport = this.viewportOf(tab);
      if (viewport && this.stage) {
        const { rect, scale } = viewportFitRect(this.stage, viewport);
        tab.viewportScale = scale;
        contents.setZoomFactor(scale);
        tab.view.setBounds({ x: -rect.width, y: rect.y, width: rect.width, height: rect.height });
        continue;
      }
      const bounds = tab.view.getBounds();
      if (bounds.width <= 0 || bounds.height <= 0) continue;
      tab.view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    }
    this.stagedTabs = staged;
  }

  /**
   * Records CDP traffic and wakes the page if the sweep put it to sleep.
   *
   * Called by `GuestCdp` before every AI-facing command, so the first command
   * of a burst — a screenshot, a click — never lands on a frozen page: a frozen
   * page suspends JavaScript entirely, and an evaluate against it would never
   * return. The wake is awaited (not fired and forgotten) so the ordering holds
   * without relying on CDP pipelining. `lifecycle()` deliberately bypasses this
   * hook, or the freeze sweep would keep every page awake by marking its own
   * freeze as activity.
   *
   * 同时把刷新后的 AI 宽限广播出去：渲染层据此让 AI 活跃页保持出帧（见
   * `needsCompositorFrames`），状态不广播，摆位就不会跟着宽限走。
   */
  private async markCdpActivity(tabId: string): Promise<void> {
    if (!this.options.aiIdleFreeze) return;
    this.aiActiveUntil.set(tabId, Date.now() + this.sleepGraceMs);
    // 宽限刷新必须立刻广播：渲染层靠 sleepExempt === "ai-active" 把不在台上的
    // 节点摆回窗口内（窗外节点被合成器 cull，rAF 只剩约 1fps），不广播的话
    // 第一条命令期间的摆位要等下一次 sweep 才会生效。sendState 自带合并，
    // 逐条命令触发不会放大成逐条 IPC。
    this.sendState();
    await this.wakeTab(tabId);
  }

  /** Wakes a sleeping page: AI traffic, re-staging, navigation, reload. */
  private async wakeTab(tabId: string): Promise<void> {
    if (!this.options.aiIdleFreeze) return;
    const tab = this.findTab(tabId);
    if (!tab || !this.frozenTabs.delete(tab.id)) return;
    try {
      await tab.cdp.lifecycle("active");
    } catch {
      // Best-effort: a failed wake is retried by the next CDP command, and
      // navigation paths below do not depend on the lifecycle state.
    } finally {
      // The chrome's snowflake follows this flag, and a wake can happen while
      // the page is on screen — the user clicked its tab.
      this.sendState();
    }
  }

  /**
   * Sets a page's background-sleep policy.
   *
   * `"auto"` restores the default. `"never"` wakes a page that is already
   * asleep, so the policy is true from the moment it is chosen rather than from
   * the next command that happens to reach the page.
   */
  async setSleepPolicy(tabId: string, policy: "auto" | TabSleepPolicy): Promise<EmbeddedTab> {
    const tab = this.requireTab(tabId);
    if (policy === "never") {
      tab.sleepPolicy = "never";
      await this.wakeTab(tab.id);
    } else {
      delete tab.sleepPolicy;
    }
    this.sendState();
    return this.describe(tab);
  }

  /**
   * Mutes or unmutes one page's output.
   *
   * `setAudioMuted` only affects the output path: the page's media element,
   * Web Audio graph and timers keep running, so an AI testing a sound-related
   * interface sees exactly the same page state with or without this.
   *
   * A user click records their intent (`userUnmuted`), which is what stops a
   * later AI operation from silently re-muting the tab they just unmuted. It
   * also drops `aiMuted`: once a person has touched the control, the mute —
   * or its absence — is theirs, and `restoreAfterAi` must not undo it.
   */
  setMuted(tabId: string, muted: boolean, options: { byUser?: boolean } = {}): EmbeddedTab {
    const tab = this.requireTab(tabId);
    if (muted) tab.muted = true;
    else delete tab.muted;
    if (options.byUser) {
      if (muted) delete tab.userUnmuted;
      else tab.userUnmuted = true;
      delete tab.aiMuted;
    }
    const contents = tab.view?.webContents;
    if (contents && !contents.isDestroyed()) contents.setAudioMuted(muted);
    this.sendState();
    return this.describe(tab);
  }

  /**
   * Mutes before an AI page operation, but only a page that is making sound
   * right now.
   *
   * A silent page is left completely alone: muting it could not be heard and
   * would only plant a muted state the tab strip would eventually show. A page
   * that is audible gets a temporary mute tagged `aiMuted`, which
   * `restoreAfterAi` lifts when the action finishes — unless the person asked
   * to hear the page (`userUnmuted`), in which case nothing is touched.
   * Idempotent; called once per tool call.
   */
  muteForAi(tabId: string): void {
    const tab = this.requireTab(tabId);
    if (tab.userUnmuted || tab.muted) return;
    const contents = tab.view?.webContents;
    if (!contents || contents.isDestroyed() || !contents.isCurrentlyAudible()) return;
    tab.aiMuted = true;
    this.setMuted(tab.id, true);
  }

  /**
   * Lifts the mute `muteForAi` applied once the AI action is over.
   *
   * Only a mute the AI applied is lifted (`aiMuted` guards it), so a page the
   * user muted themselves, or one `muteForAi` never touched, comes out exactly
   * as it went in. A page that vanished during the action has nothing to
   * restore; a page whose mute the user took over mid-action lost the flag in
   * `setMuted`, so their choice stands.
   */
  restoreAfterAi(tabId: string): void {
    const tab = this.findTab(tabId);
    if (!tab || !tab.aiMuted) return;
    delete tab.aiMuted;
    if (tab.muted) this.setMuted(tab.id, false);
  }

  /**
   * Gathers the sleep facts of one page.
   *
   * This is the only place the facts are assembled — `describe` reads the same
   * result to publish `sleepExempt`, so the published reason and the sweep's
   * decision can never drift apart. The sweep, not this method, owns the one
   * side effect: refreshing the AI window of a page with a command in flight,
   * so the grace starts after the command finishes rather than when it started.
   */
  private sleepFacts(tab: TabRecord, now: number): SleepCandidate | undefined {
    // A page is published before its carrier exists so the renderer can be
    // asked to host it; both the sweep and a state broadcast can land in that
    // window, and neither has facts to read yet.
    const contents = tab.view?.webContents;
    if (!contents || contents.isDestroyed()) return undefined;
    const busy = tab.cdp.busy();
    return {
      // 「用户真在看」＝ 该页是台上实例的当前页 × 宿主窗口可见。占格不再是
      // 豁免：最小化或隐藏的窗口什么都不显示，批量启动的后台成员与容器共享
      // 格位却从没上台（bounds 为 0），二者都必须照常入冻。拆出的页面以弹窗
      // 自己的可见性为准——用户正看着的弹窗不该被冻住。
      userVisible: this.options.popouts?.has(tab.id)
        ? this.isOnScreen(tab)
        : this.stagedTabs.has(tab.id) && this.hostVisible(),
      frozen: this.frozenTabs.has(tab.id),
      available: true,
      loading: contents.isLoading(),
      crashed: tab.crashed,
      blank: isBlankTab(tab),
      devtoolsOpen: this.devtoolsOpen(tab),
      audible: contents.isCurrentlyAudible(),
      policy: tab.sleepPolicy,
      aiActiveUntil: this.aiActiveUntil.get(tab.id),
      busy,
    };
  }

  /** Whether the window carrying the stage is on screen right now. */
  private hostVisible(): boolean {
    const host = this.host;
    if (!host || host.isDestroyed()) return false;
    return host.isVisible() && !host.isMinimized();
  }

  /**
   * Freezes parked pages whose sleep grace has lapsed.
   *
   * `shouldSleepPage` owns the rules; this method only gathers the facts. A
   * page that refuses the lifecycle command simply stays awake: the feature
   * degrades to "no sleeping" instead of breaking automation. The same pass
   * also wakes: a page the user can see again (restored window, brought back on
   * stage, a popout un-minimised) must not stay suspended behind an event the
   * placement pass already handled — the check is idempotent with `wakeTab`,
   * so it only catches pages the event-driven paths missed.
   */
  private sweepFrozenCandidates(): void {
    const now = Date.now();
    for (const id of [...this.aiActiveUntil.keys()]) {
      if (!this.findTab(id)) {
        this.aiActiveUntil.delete(id);
        this.frozenTabs.delete(id);
        this.stagedTabs.delete(id);
      }
    }
    for (const tab of this.tabs) {
      const candidate = this.sleepFacts(tab, now);
      if (!candidate) continue;
      // While a command is in flight the page is not idle, whatever the clock
      // says. Refresh the window so the full grace follows its completion.
      if (candidate.busy) this.aiActiveUntil.set(tab.id, now + this.sleepGraceMs);
      if (candidate.frozen && candidate.userVisible) {
        void this.wakeTab(tab.id);
        continue;
      }
      if (!shouldSleepPage(candidate, now)) continue;
      this.frozenTabs.add(tab.id);
      void tab.cdp.lifecycle("frozen").then(
        () => this.sendState(),
        () => {
          this.frozenTabs.delete(tab.id);
          this.sendState();
        },
      );
    }
  }

  /**
   * Size of the window content area, used to decide whether a page can be seen.
   *
   * The screen bounds must not be confused with the stage: a page that is off
   * stage sits left of the *window*, and judging that against the stage width
   * gives the wrong answer. With the window hidden to the tray,
   * `getContentBounds()` is not always usable, so the last real measurement is
   * remembered instead of falling back to a guess.
   */
  private hostContentSize(): { width: number; height: number } {
    const host = this.host;
    if (host && !host.isDestroyed()) {
      const bounds = host.getContentBounds();
      if (bounds.width > 0 && bounds.height > 0) {
        this.lastContentSize = { width: bounds.width, height: bounds.height };
        return this.lastContentSize;
      }
    }
    if (this.lastContentSize) return this.lastContentSize;
    return { width: 1920, height: 1080 };
  }

  private emitState(): void {
    this.options.onStateChange?.(this.state());
    // Held: remember that something changed and let the operation's final
    // release flush one broadcast instead of a dozen.
    if (this.stateHold > 0) {
      this.stateHeld = true;
      return;
    }
    this.sendState();
  }

  /**
   * Runs `work` without broadcasting intermediate states.
   *
   * The final state is always sent, even when `work` throws: a rollback changes
   * the surface too, and a renderer left showing pages that no longer exist is
   * worse than a brief wait.
   */
  withoutBroadcasts<T>(work: () => Promise<T>): Promise<T> {
    return this.withHeldState(work);
  }

  /**
   * Publishes one broadcast while a hold is active, without ending it.
   *
   * A batch holds its state so the noisy per-createTab broadcasts stay merged,
   * but the hold must not blind a launch: each page that lands in its cell
   * flushes what is held, so the stage fills one cell at a time while the rest
   * are still loading. `sendState` coalesces bursts, so three workers flushing
   * within the same tick still produce one frame.
   */
  private flushHeldState(): void {
    if (this.stateHeld) {
      this.stateHeld = false;
      this.sendState();
    }
  }

  private async withHeldState<T>(work: () => Promise<T>): Promise<T> {
    this.stateHold += 1;
    try {
      return await work();
    } finally {
      this.stateHold = Math.max(0, this.stateHold - 1);
      if (this.stateHold === 0 && this.stateHeld) {
        this.stateHeld = false;
        this.sendState();
      }
    }
  }

  private sendState(): void {
    const host = this.host;
    if (!host || host.isDestroyed()) return;
    if (this.pendingState) return;
    this.pendingState = true;
    // Coalesce bursts: load events fire several times per navigation.
    setImmediate(() => {
      this.pendingState = false;
      const current = this.host;
      if (!current || current.isDestroyed()) return;
      current.webContents.send("embedded:state", this.state());
    });
  }

  findTab(tabId: string): TabRecord | undefined {
    return this.tabs.find((tab) => tab.id === tabId);
  }

  /**
   * The page the caller means when it omits an id.
   *
   * The only caller is the AI surface, and the rule lives in `resolveDefaultTabId`:
   * the page the AI opened most recently comes first; only a client that has
   * opened nothing of its own is answered with the person's active page.
   */
  defaultTabId(requested?: string): string {
    if (requested) return requested;
    const onStage = this.activeView()?.slotTabs.find((id): id is string => Boolean(id));
    const id = resolveDefaultTabId({
      tabs: this.tabs,
      activeTabId: this.activeTabId,
      ...(onStage ? { onStageTabId: onStage } : {}),
    });
    if (!id) throw new Error("没有打开的标签页");
    return id;
  }

  /** View on stage, for AI tools that omit an explicit view id. */
  defaultViewId(): string | undefined {
    return this.activeViewId;
  }

  /**
   * View a layout tool should act on.
   *
   * The view on stage, if any. Otherwise asking for a grid means "put my pages
   * on one screen", so the pages the AI itself opened and that sit in no view
   * are grouped into a new view instead of failing — the same result as
   * dragging them together by hand. Pages the person opened are left alone: an
   * AI tidying up its own work must not pull someone else's pages on stage.
   */
  layoutTargetView(layoutId?: string): string | undefined {
    if (this.activeViewId) return this.activeViewId;
    const loose = this.tabs.filter((tab) => !tab.viewId && tab.origin === "ai");
    if (loose.length === 0) return undefined;
    const layout = layoutId && isEmbeddedLayout(layoutId) ? layoutId : "2x1";
    const view = this.addView({ name: "新视图", layoutId: layout });
    for (const tab of loose) this.assignView(tab, view.id);
    this.activeViewId = view.id;
    this.activeTabId = loose[0]?.id;
    this.applyLayout();
    this.emitState();
    return view.id;
  }

  /**
   * Root page of an identity inside a view, if it is already open.
   *
   * Root pages only: a popup also carries the identity, but reusing it as the
   * view member would hide which window a saved view actually opened.
   */
  findIdentityTab(viewId: string, identityId: string): EmbeddedTab | undefined {
    const tab = this.tabs.find(
      (item) =>
        item.viewId === viewId && item.identityId === identityId && item.instanceId === item.id,
    );
    return tab ? this.describe(tab) : undefined;
  }

  /** Loose root page of an identity, used to merge repeated opens. */
  findLooseIdentityTab(identityId: string): EmbeddedTab | undefined {
    const tab = this.tabs.find(
      (item) => !item.viewId && item.identityId === identityId && item.instanceId === item.id,
    );
    return tab ? this.describe(tab) : undefined;
  }

  /** The instance root page for an identity, wherever it lives. */
  findIdentityRoot(identityId: string): EmbeddedTab | undefined {
    const tab = this.tabs.find(
      (item) => item.identityId === identityId && item.instanceId === item.id,
    );
    return tab ? this.describe(tab) : undefined;
  }

  /**
   * First cell of a view that holds no instance.
   *
   * Opening an account has to distinguish "there is room, put it on stage" from
   * "the grid is full, keep it off stage". Without that split, every open either
   * replaces the selected cell or shoves the whole view aside.
   */
  firstEmptySlot(viewId: string): number | undefined {
    const view = this.findView(viewId);
    if (!view) return undefined;
    const slotCount = embeddedSlotRects(
      view.layoutId,
      { x: 0, y: 0, width: 1, height: 1 },
      view.slotRects,
    ).length;
    const slots = resolveSlotTabs(
      this.viewRoots(view.id).map((item) => item.id),
      view.slotTabs,
      slotCount,
    );
    const index = slots.indexOf(null);
    return index >= 0 ? index : undefined;
  }

  /**
   * Re-applies a saved `slotAssignments` map after a container was (re)opened.
   *
   * The definition stores identity ids, the container stores tab ids; the caller
   * has already translated them. Unknown slots are ignored by `resolveSlotTabs`.
   */
  applySlotAssignments(viewId: string, slots: Record<string, number>): void {
    const view = this.findView(viewId);
    if (!view) return;
    const slotCount = embeddedSlotRects(
      view.layoutId,
      { x: 0, y: 0, width: 1, height: 1 },
      view.slotRects,
    ).length;
    const next: (string | null)[] = new Array<string | null>(slotCount).fill(null);
    for (const [tabId, index] of Object.entries(slots)) {
      if (index >= 0 && index < slotCount && !next[index] && this.findTab(tabId)) {
        next[index] = tabId;
      }
    }
    view.slotTabs = resolveSlotTabs(
      this.viewTabs(view.id).map((tab) => tab.id),
      next,
      slotCount,
    );
    this.applyLayout();
  }

  // ---------- AI-facing operations ----------

  /**
   * What an AI client needs to know before it may send input to a tab.
   *
   * The policy lives in `shared/ai-policy.ts`; this only reports facts about the
   * page. `clean` is read from the instance marker because an identity-less tab
   * is either daily or clean and the URL cannot tell them apart.
   */
  aiPageContext(tabId: string): AiPageContext {
    const tab = this.requireTab(tabId);
    return {
      ...(tab.identityId ? { identityId: tab.identityId } : {}),
      ...(this.cleanInstances.has(tab.instanceId) ? { clean: true } : {}),
      origin: aiOriginOf(tab.url),
    };
  }

  /**
   * The page facts an activity record needs, which the gate does not.
   *
   * Kept apart from {@link aiPageContext} on purpose: the policy answers "may
   * this happen" from three facts, and widening that shape every time the log
   * wants one more field would blur which fields the decision is allowed to
   * depend on. The site and the profile are context for a reader afterwards —
   * `site` and `clean` live on different levels (the tab and the instance), so
   * this is also the one place that knows how to join them.
   */
  actionFacts(tabId: string): {
    origin: string;
    title: string;
    identityId?: string;
    siteId?: string;
    clean?: boolean;
    profileId?: string;
  } {
    const tab = this.requireTab(tabId);
    const clean = this.cleanInstances.has(tab.instanceId);
    const profileId =
      this.profileOfInstance(tab.instanceId) ??
      (clean || tab.identityId ? undefined : EMBEDDED_DEFAULT_PROFILE_ID);
    return {
      origin: aiOriginOf(tab.url),
      title: tab.title,
      ...(tab.identityId ? { identityId: tab.identityId } : {}),
      ...(tab.siteId ? { siteId: tab.siteId } : {}),
      ...(clean ? { clean: true } : {}),
      ...(profileId ? { profileId } : {}),
    };
  }

  /**
   * 事件循环探针：页内 `setTimeout(0)` 在预算内跑不跑得动。
   *
   * CDP 的 `Runtime.evaluate` 走的是调试通道，页面主线程半挂死时它**仍能
   * 返回**（实测，prompt() 之后），所以「读得到」不等于「活着」。探针必须
   * 用页面自己的定时器：循环停摆时那个 Promise 永不 resolve，`awaitPromise`
   * 的求值也就等不到回应——本地计时器到点即判死。
   *
   * 预算取 2.5s，覆盖两类场景。真阻塞：循环停摆的定时器**永不**跑，预算
   * 多长都抓得住，放宽只是晚一点报。宿主节流：最小化的窗口把页内定时器钳
   * 到 ~1s（实测），后台与被遮挡窗口有同类钳制——预算必须容纳钳制值，健康
   * 页面才不会在最小化下被误判。按窗口状态动态选预算覆盖不全（节流场景不止
   * 最小化一种），固定预算语义也更诚实：它就是给页面事件循环的宽限。
   *
   * 走 `evaluate` 而不是裸 send，是为了顺带把页面呈现出来：不呈现时页内定时
   * 器同样被钳，会把「被节流」误报成「已阻塞」。
   */
  private inspectHost(): PageInspectHost<TabRecord> {
    return {
      requireTab: (id) => this.requireTab(id),
      withDialogHint: (tab, run) => this.withDialogHint(tab, run),
    };
  }

  private pointerHost(): PagePointerHost<TabRecord> {
    return {
      requireTab: (id) => this.requireTab(id),
      resolveActionTarget: (tab, target) => this.resolveActionTarget(tab, target),
      withDialogHint: (tab, run) => this.withDialogHint(tab, run),
    };
  }

  private async probeEventLoop(tab: TabRecord): Promise<boolean> {
    return probeEventLoopImpl(tab);
  }

  async snapshotDom(tabId: string, options: { maxNodes?: number } = {}): Promise<DomSnapshot> {
    return snapshotDomImpl(this.inspectHost(), tabId, options);
  }

  async visibility(tabId: string, target: TargetInput): Promise<VisibilityProbe> {
    return visibilityImpl(this.inspectHost(), tabId, target);
  }

  async findElements(
    tabId: string,
    locator: TargetInput,
    options: { timeoutMs?: number } = {},
  ) {
    return findElementsImpl(this.inspectHost(), tabId, locator, options);
  }

  private async resolveActionTarget(tab: TabRecord, target: TargetInput): Promise<TargetInput> {
    return resolveActionTargetImpl(tab, target);
  }

  async click(tabId: string, target: TargetInput) {
    return clickImpl(this.pointerHost(), tabId, target);
  }

  async hover(tabId: string, target: TargetInput) {
    return hoverImpl(this.pointerHost(), tabId, target);
  }

  async scroll(
    tabId: string,
    options: { target?: TargetInput; deltaX?: number; deltaY?: number } = {},
  ) {
    return scrollImpl(this.pointerHost(), tabId, options);
  }

  async pressKeys(tabId: string, keys: string) {
    return pressKeysImpl(this.pointerHost(), tabId, keys);
  }

  async setFiles(tabId: string, target: TargetInput, paths: string[]) {
    return setFilesImpl(this.pointerHost(), tabId, target, paths);
  }

  async drag(tabId: string, from: TargetInput, to: TargetInput) {
    return dragImpl(this.pointerHost(), tabId, from, to);
  }

  async setChecked(tabId: string, target: TargetInput, desired: boolean) {
    return setCheckedImpl(this.pointerHost(), tabId, target, desired);
  }

  async elementInfo(tabId: string, target: TargetInput): Promise<unknown> {
    return elementInfoImpl(this.inspectHost(), tabId, target);
  }

  async attributes(tabId: string, target: TargetInput, names?: string[]): Promise<unknown> {
    return attributesImpl(this.inspectHost(), tabId, target, names);
  }

  /**
   * The JavaScript dialog this page is showing, if any.
   *
   * A read, not a poll: the record is filled by the CDP listener installed when
   * the page was created, so the answer works even while the page is blocked —
   * which is precisely when a caller needs to ask.
   *
   * `pageBlocked` 区分两种状态：真实弹窗（alert/confirm，页面阻塞）与被
   * beforeunload 拦下的导航（页面活着，缺一个去留决定）。
   */
  private dialogsHost(): PageDialogsHost<TabRecord> {
    return {
      dialogAutoDismissMs: this.options.dialogAutoDismissMs,
      findTab: (id) => this.findTab(id),
      requireTab: (id) => this.requireTab(id),
      whenReady: (tab, targetUrl) => this.whenReady(tab, targetUrl),
      syncSessionHold: (tab) => this.syncSessionHold(tab),
      emitState: () => this.emitState(),
    };
  }

  dialogStatus(tabId: string) {
    return dialogStatusImpl(this.dialogsHost(), tabId);
  }

  async handleDialog(
    tabId: string,
    options: { accept: boolean; promptText?: string },
  ): Promise<{ ok: true; handled: boolean; type?: string; note?: string }> {
    return handleDialogImpl(this.dialogsHost(), tabId, options);
  }

  private trackDialogs(tab: TabRecord): void {
    trackDialogsImpl(this.dialogsHost(), tab);
  }

  private clearDialog(tab: TabRecord): void {
    clearDialogImpl(this.dialogsHost(), tab);
  }

  private recordUnloadBlock(tab: TabRecord, event: Electron.Event): void {
    recordUnloadBlockImpl(this.dialogsHost(), tab, event);
  }

  private async withDialogHint<T>(tab: TabRecord, run: () => Promise<T>): Promise<T> {
    return withDialogHintImpl(tab, run);
  }

  private openDialogWait(tab: TabRecord): { promise: Promise<void>; resolve: () => void } {
    return openDialogWaitImpl(tab);
  }

  private dialogOpenedFields(error: DialogInterruptedError): DialogOpenedInfo {
    return dialogOpenedFieldsImpl(error);
  }

  private throwIfDialogOpen(tab: TabRecord, cause?: unknown): never {
    return throwIfDialogOpenImpl(tab, cause);
  }

  /**
   * Replaces a field's contents and optionally submits.
   *
   * The single place these three steps live: a guest only accepts keyboard and
   * text input for the element its last real pointer event landed on, so the
   * field has to be clicked first. Three copies of that rule is how one call
   * site ends up typing into the wrong element while the others work — which is
   * exactly what happened.
   */
  private typingWaitHost(): PageTypingWaitHost<TabRecord> {
    return {
      hasGuests: Boolean(this.options.guests),
      requireTab: (id) => this.requireTab(id),
      resolveActionTarget: (tab, target) => this.resolveActionTarget(tab, target),
      withDialogHint: (tab, run) => this.withDialogHint(tab, run),
    };
  }

  private async typeInto(
    tab: TabRecord,
    target: TargetInput,
    value: string,
    options: { clear?: boolean; submit?: boolean } = {},
  ): Promise<void> {
    return typeIntoImpl(this.typingWaitHost(), tab, target, value, options);
  }

  async type(
    tabId: string,
    target: TargetInput,
    text: string,
    options: { submit?: boolean; clear?: boolean } = {},
  ) {
    return typeImpl(this.typingWaitHost(), tabId, target, text, options);
  }

  async wait(
    tabId: string,
    input: {
      condition: WaitCondition;
      target?: TargetInput;
      text?: string;
      timeoutMs: number;
      quietMs?: number;
      status?: number;
    },
  ): Promise<WaitResult> {
    return waitImpl(this.typingWaitHost(), tabId, input);
  }

  async fillForm(
    tabId: string,
    fields: Array<{
      target: TargetInput;
      value: string;
      submit?: boolean;
      clear?: boolean;
    }>,
  ) {
    return fillFormImpl(this.typingWaitHost(), tabId, fields);
  }

  /**
   * Runs a saved flow's steps against one tab.
   *
   * Every step goes through the same primitives the individual tools use, so a
   * flow clicks and types exactly like a person driving the app would. 动作层
   * 始终如此；编排层（script 步骤）能调用的也是这同一条单步实现路径——
   * 能力边界就是原语集合，没有第二套动作代码。
   *
   * A failed step stops the run and reports where. Continuing would be worse:
   * the remaining steps assume the page reached the state this one was meant to
   * produce, and carrying on from a half-finished form creates real data on the
   * tested system. Steps marked `optional` (a wait that may time out) are the
   * one exception.
   */
  async runFlow(
    tabId: string,
    steps: FlowStep[],
    options: { baseUrl: string; vars: Record<string, string>; timeoutMs: number },
  ): Promise<FlowRunResult> {
    const tab = this.requireTab(tabId);
    return runEmbeddedFlow(
      {
        navigate: (id, url) => this.navigate(id, url),
        type: (id, target, value, opts) => this.type(id, target, value, opts),
        click: (id, target) => this.click(id, target),
        hover: (id, target) => this.hover(id, target),
        scroll: (id, opts) => this.scroll(id, opts),
        setChecked: (id, target, desired) => this.setChecked(id, target, desired),
        drag: (id, from, to) => this.drag(id, from, to),
        setFiles: (id, target, paths) => this.setFiles(id, target, paths),
        handleDialog: (id, opts) => this.handleDialog(id, opts),
        back: (id) => this.back(id),
        forward: (id) => this.forward(id),
        reload: (id) => this.reload(id),
        hardReload: (id) => this.hardReload(id),
        pressKeys: (id, key) => this.pressKeys(id, key),
        fillLogin: (id) => this.fillLogin(id),
        wait: (id, opts) => this.wait(id, opts),
        attributes: (id, target, names) => this.attributes(id, target, names),
        visibility: (id, target) => this.visibility(id, target),
        readPageActivity: (id) => this.readPageActivity(id),
        readRequests: (id, opts) => this.readRequests(id, opts),
        snapshotDom: (id) => this.snapshotDom(id),
        screenshot: (id, opts) => this.screenshot(id, opts),
        evaluate: (id, expr, opts) => this.evaluate(id, expr, opts),
        setViewport: (id, size) => this.setViewport(id, size),
        setDevice: (id, device) => this.setDevice(id, device),
        setEmulation: (id, patch) => this.setEmulation(id, patch),
        flowCdpExtended: () => this.options.flowCdpExtended?.() === true,
        syncTab: (t) => this.syncTab(t as TabRecord),
        emitState: () => this.emitState(),
      },
      tabId,
      tab,
      steps,
      options,
    );
  }

  /**
   * Runs an expression in the page and returns its value.
   *
   * `timeoutMs` is the caller's own budget for their script, not a ceiling on
   * the transport. A long scrape and a hung page look identical from here, so
   * the deadline is whichever the caller asked for and the error says which —
   * `DeadlineError` means "we stopped waiting", not "the page failed".
   */
  async evaluate<T>(
    tabId: string,
    expression: string,
    options: { timeoutMs?: number } = {},
  ): Promise<T> {
    const tab = this.requireTab(tabId);
    return tab.cdp.evaluate<T>(expression, {
      awaitPromise: true,
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    });
  }

  /**
   * Registers a script that runs before every document from now on.
   *
   * `Page.addScriptToEvaluateOnNewDocument` is the only way to get code in ahead
   * of the page's own: by the time `evaluate` runs, the site's bundle has already
   * installed whatever the caller wanted to wrap. Patching `VideoDecoder`, a
   * `window` property a framework reads at module scope, or a timer a script
   * starts on load all need to be there first.
   *
   * **Not applied to the current document.** A registration affects the next
   * navigation, and saying so in the result is the difference between a caller
   * that reloads and one that concludes the feature is broken.
   *
   * Sessions do not survive: the guest manager detaches after 1.5s idle, which
   * wipes every session-level registration. So the map on the tab is the source
   * of truth and the session is (re)populated from it — see {@link syncSessionHold}
   * for the pin that stops the detach from happening in the first place.
   */
  private captureHost(): PageCaptureHost<TabRecord> {
    return {
      host: this.host,
      shotDir: this.options.shotDir,
      headless: this.options.headless,
      defaultZoom: this.defaultZoom,
      popouts: this.options.popouts,
      guests: this.options.guests,
      resolveLogin: this.options.resolveLogin,
      createFlatCaptureError: () => new FlatCaptureError(),
      findTab: (id) => this.findTab(id),
      requireTab: (id) => this.requireTab(id),
      findIdentityRoot: (id) => this.findIdentityRoot(id),
      hostContentSize: () => this.hostContentSize(),
      applyZoom: (tab, percent) => this.applyZoom(tab, percent),
      syncSessionHold: (tab) => this.syncSessionHold(tab),
      withDialogHint: (tab, run) => this.withDialogHint(tab, run),
    };
  }

  async addInitScript(tabId: string, source: string): Promise<{ scriptId: string }> {
    return addInitScriptImpl(this.captureHost(), tabId, source);
  }

  listInitScripts(
    tabId: string,
  ): Array<{ scriptId: string; createdAt: string; preview: string }> {
    return listInitScriptsImpl(this.captureHost(), tabId);
  }

  async removeInitScript(tabId: string, scriptId: string): Promise<void> {
    return removeInitScriptImpl(this.captureHost(), tabId, scriptId);
  }

  async replayInitScripts(tabId: string, cdp: CdpExecutor): Promise<number> {
    return replayInitScriptsImpl(this.captureHost(), tabId, cdp);
  }

  async cancelScript(tabId: string): Promise<void> {
    return cancelScriptImpl(this.captureHost(), tabId);
  }

  async screenshot(
    tabId: string,
    options: {
      format?: "png" | "jpeg";
      quality?: number;
      inline?: boolean;
      timeoutMs?: number;
      target?: TargetInput;
    } = {},
  ): Promise<{ path: string; bytes: number; data?: string; mimeType?: string }> {
    return screenshotImpl(this.captureHost(), tabId, options);
  }

  private zoomFactorOf(tab: TabRecord): number {
    return zoomFactorOfImpl(tab);
  }

  private isOnScreen(tab: TabRecord): boolean {
    return isOnScreenImpl(this.captureHost(), tab);
  }

  async authProbe(
    tabId: string,
    checkPath: string,
    baseUrl: string,
    signedOutMarker?: string,
    token?: AuthTokenSource,
  ) {
    return authProbeImpl(this.captureHost(), tabId, checkPath, baseUrl, signedOutMarker, token);
  }

  async authProbeOfIdentity(
    identityId: string,
    site: { authCheckPath?: string; baseUrl: string; authCheckSignedOut?: string },
    token?: AuthTokenSource,
  ) {
    return authProbeOfIdentityImpl(this.captureHost(), identityId, site, token);
  }

  async fillLogin(tabId: string) {
    return fillLoginImpl(this.captureHost(), tabId);
  }

  async findInTab(
    tabId: string,
    text: string,
    options: { forward?: boolean; findNext?: boolean } = {},
  ): Promise<{ matches: number; activeMatch: number }> {
    return findInTabImpl(this.captureHost(), tabId, text, options);
  }

  stopFind(tabId: string): void {
    stopFindImpl(this.captureHost(), tabId);
  }

  /**
   * Zooms one page, the Ctrl +/- gesture.
   *
   * The step list mirrors Chrome's: 50/67/75/80/90/100/110/125/150/175/200.
   * Snapping to it means the same two keystrokes land on the same factor as a
   * real browser, instead of drifting through arbitrary percentages.
   */
  private emulationHost(): PageEmulationHost<TabRecord> {
    return {
      host: this.host,
      tabs: this.tabs,
      stage: this.stage,
      stagedTabs: this.stagedTabs,
      defaultZoom: this.defaultZoom,
      getTouchCursorTimer: () => this.touchCursorTimer,
      setTouchCursorTimer: (timer) => {
        this.touchCursorTimer = timer;
      },
      requireTab: (id) => this.requireTab(id),
      viewportOf: (tab) => this.viewportOf(tab),
      applyZoom: (tab, percent) => this.applyZoom(tab, percent),
      applyLayout: () => this.applyLayout(),
      emitState: () => this.emitState(),
      syncSessionHold: (tab) => this.syncSessionHold(tab),
    };
  }

  zoomBy(tabId: string, direction: "in" | "out" | "reset"): number {
    return zoomByImpl(this.emulationHost(), tabId, direction);
  }

  private announceZoom(tab: TabRecord, percent: number): void {
    announceZoomImpl(this.emulationHost(), tab, percent);
  }

  setViewport(
    tabId: string,
    size: EmbeddedViewport | null | undefined,
  ): EmbeddedViewport | null | undefined {
    return setViewportImpl(this.emulationHost(), tabId, size);
  }

  async setDevice(tabId: string, device: EmbeddedDevice | null): Promise<EmbeddedDevice | null> {
    return setDeviceImpl(this.emulationHost(), tabId, device);
  }

  private async applyDevice(
    tab: TabRecord,
    device: EmbeddedDevice | undefined,
    options: { reapply?: boolean } = {},
  ): Promise<void> {
    return applyDeviceImpl(this.emulationHost(), tab, device, options);
  }

  async setEmulation(
    tabId: string,
    patch: {
      timezone?: string | null;
      mediaType?: string | null;
      offline?: boolean | null;
      geolocation?: EmbeddedGeolocation | null;
    },
  ): Promise<EmbeddedEmulation> {
    return setEmulationImpl(this.emulationHost(), tabId, patch);
  }

  private setMouseTouch(tab: TabRecord, enabled: boolean): void {
    setMouseTouchImpl(tab, enabled);
  }

  private syncTouchCursorPoller(): void {
    syncTouchCursorPollerImpl(this.emulationHost());
  }

  private stopTouchCursorPoller(): void {
    stopTouchCursorPollerImpl(this.emulationHost());
  }

  private tickTouchCursor(): void {
    tickTouchCursorImpl(this.emulationHost());
  }

  /**
   * Whether this page's CDP session has to stay attached, and why.
   *
   * Four features live in session state rather than in the target — device
   * emulation overrides, the performance counters, the environment overrides
   * (timezone / media / offline / geolocation), and pre-document scripts —
   * and all of them are wiped by the idle detach. They are also independent: a
   * page can be wearing a phone while a script registration is added and removed
   * around it, and unpinning on the last removal used to be the kind of bug that
   * silently turns the emulated phone back into a desktop mid-run.
   *
   * 第五项是挂起的弹窗：拦截挂在「debugger 已附加且 Page.enable」上。弹窗开着
   * 的时候闲置分离一旦发生，被抑制的弹窗会被 Chromium 交还给 Electron 的
   * 原生对话框兜底——那是用户桌面上的一个真弹窗，带着页面的原始文案。所以
   * 从弹窗登记到应答/兜底取消之间，会话不许分离。
   *
   * One predicate, one call site, so "nothing needs the session" is decided in
   * exactly one place.
   */
  private syncSessionHold(tab: TabRecord): void {
    const needed = Boolean(
      tab.device ||
        tab.perf ||
        tab.threads ||
        tab.emulation ||
        (tab.initScripts?.size ?? 0) > 0 ||
        tab.loginCaptureHold === true ||
        // 合成的 beforeunload 记录不挡会话分离：页面活着，拦截也不依赖 CDP。
        (tab.dialog !== undefined && tab.dialog.blocksPage !== false),
    );
    this.options.guests?.holdSession?.(tab.id, needed);
  }

  /**
   * Switches which tab of the docked panel owns its rectangle.
   *
   * Three tabs, one rectangle. The native front-end cannot share: it is a
   * `WebContentsView`, so it paints over anything the renderer draws and hiding
   * it is the only way our own panels can be seen. So the front-end is parked
   * (zero-sized, not closed — its console history has to survive a trip to
   * another tab and back) while one of ours is showing.
   */
  private perfHost(): PerfMonitorHost<TabRecord> {
    return {
      tabs: this.tabs,
      perfConfig: this.perfConfig,
      perfAiIdleMs: this.perfAiIdleMs,
      findTab: (id) => this.findTab(id),
      requireTab: (id) => this.requireTab(id),
      emitState: () => this.emitState(),
      syncSessionHold: (tab) => this.syncSessionHold(tab),
      placeDevTools: (tab) => this.placeDevTools(tab),
    };
  }

  private devtoolsHost(): DevToolsHost<TabRecord, ViewRecord> {
    return {
      host: this.host,
      tabs: this.tabs,
      stage: this.stage,
      activeTabId: this.activeTabId,
      getDevtoolsParked: () => this.devtoolsParked,
      setDevtoolsParkedFlag: (parked) => {
        this.devtoolsParked = parked;
      },
      getDevtoolsLanguagePrimed: () => this.devtoolsLanguagePrimed,
      setDevtoolsLanguagePrimed: (primed) => {
        this.devtoolsLanguagePrimed = primed;
      },
      getDevtoolsResize: () => this.devtoolsResize,
      setDevtoolsResize: (session) => {
        this.devtoolsResize = session;
      },
      findTab: (id) => this.findTab(id),
      requireTab: (id) => this.requireTab(id),
      activeView: () => this.activeView(),
      activePageOf: (instanceId) => this.activePageOf(instanceId),
      pageForSlot: (view, index) => this.pageForSlot(view, index),
      viewportOf: (tab) => this.viewportOf(tab),
      devtoolsOpen: (tab) => this.devtoolsOpen(tab),
      isBlankTab: (tab) => isBlankTab(tab),
      wakeTab: (id) => this.wakeTab(id),
      stopPerfSampling: (tab) => this.stopPerfSampling(tab),
      stopThreadSampling: (tab) => this.stopThreadSampling(tab),
      applyLayout: () => this.applyLayout(),
      emitState: () => this.emitState(),
    };
  }

  showDevtoolsTab(tabId: string, tab: "front-end" | "device" | "performance"): void {
    showDevtoolsTabImpl(this.perfHost(), tabId, tab);
  }

  private async startPerfSampling(tab: TabRecord, owner: "panel" | "ai" = "panel"): Promise<void> {
    return startPerfSamplingImpl(this.perfHost(), tab, owner);
  }

  private stopPerfSampling(tab: TabRecord): void {
    stopPerfSamplingImpl(this.perfHost(), tab);
  }

  perfHistory(tabId: string): PerfSample[] {
    return this.findTab(tabId)?.perf?.history ?? [];
  }

  private startThreadSampling(
    tab: TabRecord,
    owner: "panel" | "ai" = "panel",
    idleMs = this.perfAiIdleMs,
  ): void {
    startThreadSamplingImpl(this.perfHost(), tab, owner, idleMs);
  }

  private armThreadAiIdleTimer(tabId: string, idleMs: number): void {
    armThreadAiIdleTimerImpl(this.perfHost(), tabId, idleMs);
  }

  private stopThreadSampling(tab: TabRecord): void {
    stopThreadSamplingImpl(this.perfHost(), tab);
  }

  threadSnapshot(tabId: string): ThreadSnapshot {
    return threadSnapshotImpl(this.perfHost(), tabId);
  }

  setThreadSampling(
    tabId: string,
    enabled: boolean,
    options: { owner?: "panel" | "ai"; idleMs?: number } = {},
  ): void {
    setThreadSamplingImpl(this.perfHost(), tabId, enabled, options);
  }

  private armAiIdleTimer(tabId: string, idleMs: number): void {
    armAiIdleTimerImpl(this.perfHost(), tabId, idleMs);
  }

  noteAiActivity(tabId: string): void {
    noteAiActivityImpl(this.perfHost(), tabId);
  }

  async readPerfHistory(tabId: string, idleMs = this.perfAiIdleMs): Promise<PerfSample[]> {
    return readPerfHistoryImpl(this.perfHost(), tabId, idleMs);
  }

  async measurePerformance(
    tabId: string,
    options: { durationMs: number; idleMs: number },
  ): Promise<PerfMeasureResult> {
    return measurePerformanceImpl(this.perfHost(), tabId, options);
  }

  private applyZoom(tab: TabRecord, percent: number): void {
    const contents = tab.view.webContents;
    if (contents.isDestroyed()) return;
    if (this.viewportOf(tab)) {
      contents.setZoomFactor(tab.viewportScale ?? 1);
      return;
    }
    contents.setZoomFactor(Math.min(2, Math.max(0.5, percent / 100)));
  }

  async openDevTools(tabId: string): Promise<void> {
    return openDevToolsImpl(this.devtoolsHost(), tabId);
  }

  closeDevTools(tabId: string): void {
    closeDevToolsImpl(this.devtoolsHost(), tabId);
  }

  private dropDevTools(tab: TabRecord): void {
    dropDevToolsImpl(this.devtoolsHost(), tab);
  }

  private placeDevTools(tab: TabRecord, forOpening = false): void {
    placeDevToolsImpl(this.devtoolsHost(), tab, forOpening);
  }

  private splitWidth(rect: StageRect, width: number): number {
    return splitWidthImpl(rect, width);
  }

  private fitPageBesidePanel(tab: TabRecord, cell: StageRect, left: number): void {
    fitPageBesidePanelImpl(this.devtoolsHost(), tab, cell, left);
  }

  private parkDevTools(tab: TabRecord, holdPage = false): void {
    parkDevToolsImpl(this.devtoolsHost(), tab, holdPage);
  }

  setDevtoolsParked(parked: boolean): void {
    setDevtoolsParkedImpl(this.devtoolsHost(), parked);
  }

  private cellOf(tab: TabRecord): StageRect | undefined {
    return cellOfImpl(this.devtoolsHost(), tab);
  }

  beginDevToolsResize(tabId: string): void {
    beginDevToolsResizeImpl(this.devtoolsHost(), tabId);
  }

  endDevToolsResize(): void {
    endDevToolsResizeImpl(this.devtoolsHost());
  }

  toggleDevToolsForFocusedPage(): void {
    toggleDevToolsForFocusedPageImpl(this.devtoolsHost());
  }

  static readonly slotHeaderHeight = EMBEDDED_SLOT_HEADER;

}

