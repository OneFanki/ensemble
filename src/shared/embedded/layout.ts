import { BUILTIN_LAYOUTS, FREE_LAYOUT_ID } from "../layouts";
import type { LayoutId, SlotRect } from "../types";
import type { EmbeddedState, EmbeddedTab, EmbeddedView, StageRect } from "./types";

/**
 * Height of the per-slot header the chrome draws above each embedded view.
 *
 * 32, not the 26 it started at. The header carries an account name and that
 * instance's page tabs, and at 26 both were squeezed smaller than the new-tab
 * bookmark strip then was — a row of chrome with less room than a row of links.
 * The relationship is now the other way round on purpose: 32 here against the
 * strip's 28, because the strip decorates a blank page while this band names the
 * account and holds the page tabs. It is shared by the main process and the
 * renderer, so the page inside the cell and the header above it can never
 * disagree about where the boundary is.
 */
export const EMBEDDED_SLOT_HEADER = 32;

/**
 * Width of the draggable gutter between adjacent slots.
 *
 * Native pages paint over HTML, so a divider drawn on the exact boundary would
 * be covered by the page. Every view is therefore inset by this much on an
 * internal edge, which leaves a visible, clickable seam for the divider.
 */
export const EMBEDDED_DIVIDER = 8;

/**
 * Width of the gutter between a page and its docked DevTools panel.
 *
 * Same reason as `EMBEDDED_DIVIDER`: the page and the tools are both native
 * surfaces, so the HTML handle can only be seen and grabbed in a real gap
 * between them. Both sides read this one value, which is what keeps the drawn
 * handle on top of the gap it drags.
 */
export const EMBEDDED_DEVTOOLS_GRIP = 7;

/**
 * Stage margin kept around a page with a fixed viewport.
 *
 * The page is a native surface: a resize handle that overlaps it loses the
 * pointer to the page, and while mouse-to-touch conversion is running over the
 * page its touch cursor wins over the frame — the edge that is supposed to say
 * "drag me" shows a finger instead. Fitting the page inside this margin leaves
 * the handles in host space, where their cursor and hover line work and the
 * touch cursor stops at the website's own edge.
 */
export const EMBEDDED_PAGE_FRAME_GUTTER = 10;

/**
 * Height of the app-owned title band above a docked DevTools panel.
 *
 * The panel is a native `WebContentsView`, so no HTML can be drawn on top of
 * it — which means the app cannot place a close button over the tools. Instead
 * the panel gives up this band at its top and the renderer draws the band: the
 * panel's name on the left, a close button on the right. Both sides read this
 * one value, so the band and the hole in the panel cannot drift apart.
 */
export const EMBEDDED_DEVTOOLS_HEAD = 26;

/**
 * How far the docked panel may go, as a fraction of the cell.
 *
 * Narrower than 20% and the panel's own columns collapse; wider than 70% and
 * the page it is inspecting is too small to see what the tools describe.
 */
export const EMBEDDED_DEVTOOLS_MIN = 0.2;
export const EMBEDDED_DEVTOOLS_MAX = 0.7;
/** The split a panel opens with. */
export const EMBEDDED_DEVTOOLS_DEFAULT = 0.42;

/** Built-in layouts the embedded surface can use, in picker order. */
export const EMBEDDED_LAYOUTS: LayoutId[] = ["free", "1x1", "2x1", "1x2", "2x2", "3x1"];

export function isEmbeddedLayout(id: LayoutId | undefined): id is LayoutId {
  return typeof id === "string" && EMBEDDED_LAYOUTS.includes(id);
}

/** Slot geometry of a view: hand-dragged fractions win over the preset. */
export function viewSlotRects(
  view: Pick<EmbeddedView, "layoutId" | "slotRects">,
  stage: StageRect,
): StageRect[] {
  return embeddedSlotRects(view.layoutId, stage, view.slotRects);
}

/**
 * Shrinks each slot by the divider gutter on its internal right/bottom edges.
 *
 * A slot at the stage edge keeps its full size so the pages still reach the
 * window border; only the seams between two slots become visible gaps.
 */
export function insetSlotRects(slots: StageRect[], stage: StageRect): StageRect[] {
  const right = stage.x + stage.width;
  const bottom = stage.y + stage.height;
  return slots.map((slot) => {
    const internalRight = slot.x + slot.width < right - 1;
    const internalBottom = slot.y + slot.height < bottom - 1;
    return {
      x: slot.x,
      y: slot.y,
      width: Math.max(1, slot.width - (internalRight ? EMBEDDED_DIVIDER : 0)),
      height: Math.max(1, slot.height - (internalBottom ? EMBEDDED_DIVIDER : 0)),
    };
  });
}

/** Same geometry in fractions of the stage, for dragging and for persistence. */
export function viewSlotFractions(view: Pick<EmbeddedView, "layoutId" | "slotRects">): SlotRect[] {
  if (view.slotRects?.length) return view.slotRects.map((rect) => ({ ...rect }));
  const preset = BUILTIN_LAYOUTS.find((item) => item.id === view.layoutId);
  if (!preset || preset.slots.length === 0) return [{ x: 0, y: 0, width: 1, height: 1 }];
  return preset.slots.map((rect) => ({ ...rect }));
}

export function embeddedSlotCount(layoutId: LayoutId, custom?: SlotRect[]): number {
  if (custom?.length) return custom.length;
  const preset = BUILTIN_LAYOUTS.find((item) => item.id === layoutId);
  // "free" shows one tab at a time; anything unknown falls back to a single slot
  // rather than throwing inside a resize path.
  if (!preset || preset.slots.length === 0) return 1;
  return preset.slots.length;
}

/**
 * Where a page node sits, given the stage and whether the page is on it.
 *
 * Pure, and shared with the renderer's pool, because both sides have to agree
 * on one thing: a page that is not on stage still needs a real box *and* must
 * not be anywhere the user can see or click it.
 *
 * Measured on Electron 45, all three of these are load-bearing:
 *
 * - **Keep the size.** A guest with no box reports a 0×0 viewport, and every
 *   visibility check inside it then answers false — reads turn into "element not
 *   found" for a page that is perfectly alive.
 * - **Hide by moving, not by `display`.** `display: none` collapses the viewport
 *   to 0×0 for the same reason; `visibility: hidden` keeps the size but refuses
 *   screenshots. `opacity: 0` does neither.
 * - **Park to the left of the window, not far away.** A node pushed well outside
 *   the window is culled from the compositor and its capture never replies, while
 *   the one-removed-left position stays cheap to bring back for a screenshot.
 */
export function guestNodeRect(input: {
  stage: StageRect | null;
  bounds: StageRect | undefined;
  onStage: boolean;
  window: { width: number; height: number };
}): StageRect {
  const { stage, bounds, onStage, window: win } = input;
  // A zero-size rect is the "carrier not laid out yet" state, not a placement:
  // using it would give the node a 0×0 box, and every visibility check inside
  // the page then answers false.
  const hasBox = Boolean(bounds && bounds.width > 0 && bounds.height > 0);
  if (hasBox && onStage && stage && stage.width > 0 && stage.height > 0 && bounds) {
    return {
      x: stage.x + bounds.x,
      y: stage.y + bounds.y,
      width: bounds.width,
      height: bounds.height,
    };
  }
  /*
   * A page with a fixed viewport keeps *its own* size off stage.
   *
   * This is what makes `set_browser_viewport` mean something for a page nobody
   * is looking at. The box main computes for a parked page is the fit rect of
   * the requested viewport; before this branch existed the renderer ignored it
   * and substituted the stage's size, so the page laid out at the window's
   * width however small the requested viewport was — the tool reported success
   * and `innerWidth` never changed. Position stays off-window: size is what the
   * page reads, visibility is what the user sees.
   */
  if (hasBox && bounds) {
    const width = bounds.width;
    const height = bounds.height;
    return { x: -width, y: stage?.y ?? 0, width, height };
  }
  /*
   * A page that is on stage but has no box yet is parked, not stretched.
   *
   * It used to fall through to the window-sized fallback below, which put a
   * brand-new page at (0,0) covering the whole window — on top of whatever was
   * already there. During a view launch that is several pages arriving at once,
   * so the stage flashed full-window images over itself for a few frames.
   * Parking it keeps the node sized (the 0×0 viewport problem) without putting
   * it anywhere a user can see; its real box is one broadcast away.
   */
  const width = stage && stage.width > 0 ? stage.width : Math.max(1, Math.round(win.width));
  const height = stage && stage.height > 0 ? stage.height : Math.max(1, Math.round(win.height));
  return { x: -width, y: stage?.y ?? 0, width, height };
}

/**
 * 是否该页需要持续出帧。
 *
 * 合成器不为完全在窗口外的节点出帧（rAF 被压到约 1fps），而停放页的节点恰好
 * 就在窗外。以下两种豁免理由下的页面必须满帧运行——滚轮投递、动画后截图、
 * 时序断言都依赖合成帧——所以渲染层用这个判定决定是否把节点贴回窗口边缘：
 *
 * - `ai-active`：AI 命令在飞或宽限期内；
 * - `loading`：主进程把它排在 `ai-active` 之前作为豁免理由，所以正被 AI 操作
 *   的页面在登录跳转期间会在两个理由之间来回切换。只认 `ai-active` 的话，
 *   节点每次切换都被搬回窗外再搬回来，每搬一次都要重新解锁帧调度（实测一次
 *   批量启动里抖了 92 次）。
 *
 * 豁免期结束（宽限过期、加载完成后的 sweep 冻结）后判定自动变回 false，
 * 节点回到窗外，省资源行为不受影响。
 */
export function needsCompositorFrames(tab: Pick<EmbeddedTab, "sleepExempt"> | undefined): boolean {
  return tab?.sleepExempt === "ai-active" || tab?.sleepExempt === "loading";
}

/**
 * 一个「为了被读取而临时呈现」的页面节点该摆在哪里。
 *
 * 舞台有效时摆在舞台原点（自身有盒子就保留自身尺寸，否则用舞台尺寸）；舞台
 * 未上报时退到窗口原点。整页落在窗口视口内，合成器因此持续为该节点 raster，
 * `Page.captureScreenshot` 才有内容可截——这是读页与截图专用的路径。只要帧、
 * 不需要被看见的页面走 {@link aiFramesRect}，两者不共用几何：呈现必须整页
 * 在窗口内，出帧只需与窗口相交，硬凑成一个函数就得二选一。
 */
export function ghostPresentationRect(input: {
  stage: StageRect | null;
  /** 页面自身的盒子；没有（尚未摆放过）传 null，退到舞台或窗口尺寸。 */
  own: StageRect | null;
  window: { width: number; height: number };
}): StageRect {
  const { stage, own, window: win } = input;
  if (stage && stage.width > 0 && stage.height > 0) {
    return own
      ? { x: stage.x, y: stage.y, width: own.width, height: own.height }
      : { x: stage.x, y: stage.y, width: stage.width, height: stage.height };
  }
  return {
    x: 0,
    y: 0,
    width: own ? own.width : Math.max(1, win.width),
    height: own ? own.height : Math.max(1, win.height),
  };
}

/**
 * AI 出帧态下页面节点露在窗口内的宽度（CSS 像素）。
 *
 * 合成器只要求节点与窗口相交就肯为它出帧，相交多少无关。取 2 而不是 1 是给
 * 高缩放留余量；它仍小于 e2e 探针判定「两页重叠」的 4px 门槛。
 */
export const AI_FRAMES_VISIBLE_PX = 2;

/**
 * 一个「只要帧、不要被看见」的页面节点该摆在哪里。
 *
 * 合成器不为完全在窗口外的节点出帧（页内 rAF 被压到约 1fps），而停放页的节点
 * 恰好停在窗外。AI 命令在飞或宽限期内（`sleepExempt === "ai-active"`）的页面
 * 必须满帧——滚轮投递、动画后的读取都依赖合成帧——所以这时把节点贴到窗口
 * 左缘，只露出 {@link AI_FRAMES_VISIBLE_PX}。实测（Electron 45，无头）：露出
 * 1px 时页内 rAF 即恢复满帧（相邻间隔中位 18ms），完全在窗外时约 1fps。
 *
 * 不像呈现（{@link ghostPresentationRect}）那样摆到舞台上：那样它与台上页
 * 同矩形。批量启动时登录监听用的命令会让好几个离台成员页同时进入这个状态，
 * 解锁帧调度用的透明度抖动就以 1% 的不透明度盖在用户正在看的那一页上。贴边
 * 之后这条抖动只发生在窗口最左的一条上，不与任何台上页重叠。
 */
export function aiFramesRect(input: {
  /** 页面自身的盒子；没有（尚未摆放过）传 null，退到窗口尺寸。 */
  own: StageRect | null;
  window: { width: number; height: number };
}): StageRect {
  const { own, window: win } = input;
  const width = own && own.width > 0 ? own.width : Math.max(1, Math.round(win.width));
  const height = own && own.height > 0 ? own.height : Math.max(1, Math.round(win.height));
  return { x: AI_FRAMES_VISIBLE_PX - width, y: 0, width, height };
}

/**
 * Whether a page is painting on screen, i.e. whether the compositor has frames
 * for it.
 *
 * This decides which screenshot path to take, because the two available paths
 * have opposite blind spots (measured on Electron 44 / Chromium 152):
 *
 * | state               | Page.captureScreenshot | capturePage |
 * | ------------------- | ---------------------- | ----------- |
 * | on screen           | works, ~40ms           | works       |
 * | parked off-window   | **never returns**      | works       |
 * | window minimised    | **never returns**      | works       |
 * | window fully hidden | fails                  | fails       |
 *
 * "Never returns" is the dangerous one: it is not an error, so a caller that
 * tries the compositor first pays its full timeout every single time. A page the
 * user switched away from is parked outside the window, so this returns false
 * and the screenshot goes straight to the renderer.
 *
 * The test is a real intersection, not "is the top-left corner inside". A parked
 * node sits at `x = -width` — its left edge is *left* of the window, which the
 * corner check read as on screen because `-1320 < 1320`. That inverted answer
 * sent every screenshot of a background page down the path that never replies.
 *
 * Pure on purpose: the three inputs are all the caller needs to read, and a
 * wrong answer only costs a slower path, never a wrong pixel.
 */
export function viewIsOnScreen(
  rect: { x: number; y: number; width: number; height: number },
  content: { width: number; height: number },
  host: { visible: boolean; minimized: boolean },
): boolean {
  if (!host.visible || host.minimized) return false;
  if (rect.width <= 0 || rect.height <= 0) return false;
  // Touching an edge is not overlapping it: a view parked flush against the
  // window has no pixel on screen, and its compositor produces nothing.
  return (
    rect.x < content.width &&
    rect.x + rect.width > 0 &&
    rect.y < content.height &&
    rect.y + rect.height > 0
  );
}

export function embeddedSlotRects(
  layoutId: LayoutId,
  stage: StageRect,
  custom?: SlotRect[],
): StageRect[] {
  const preset = BUILTIN_LAYOUTS.find((item) => item.id === layoutId);
  const slots: SlotRect[] = custom?.length
    ? custom
    : !preset || preset.slots.length === 0
      ? [{ x: 0, y: 0, width: 1, height: 1 }]
      : preset.slots;
  return slots.map((slot) => {
    const left = Math.round(slot.x * stage.width);
    const top = Math.round(slot.y * stage.height);
    const right = Math.round((slot.x + slot.width) * stage.width);
    const bottom = Math.round((slot.y + slot.height) * stage.height);
    return {
      x: stage.x + left,
      y: stage.y + top,
      width: Math.max(1, right - left),
      height: Math.max(1, bottom - top),
    };
  });
}

/**
 * 调用方没有点名页面时，它指的是哪一个。
 *
 * 调用方是 AI，所以「当前页面」首先是 AI 自己最近打开的那个。AI 开的页按设计
 * 不认领舞台——后台开页不能抢走用户正在看的内容——因此「激活页」指的是用户
 * 正在看的那一页：拿它当默认值，AI 开完页面不带 id 继续操作，点击、输入、
 * 读取全都落在没人要求它碰的页面上。
 *
 * AI 手里没有自己的页面时才退回激活页：「对用户正在看的这一页动手」这个用法
 * 只在那时成立。之后依次是台上视图第一格里的页面、页面列表的第一个。
 *
 * @returns 选中的页面 id；一个页面都没有时返回 undefined，由调用方决定怎么报错
 */
export function resolveDefaultTabId(input: {
  tabs: Array<Pick<EmbeddedTab, "id" | "origin"> & { aiOpenSeq?: number }>;
  /** 表面的键盘焦点所在的页面 */
  activeTabId?: string;
  /** 台上视图第一格里的页面；没有台上视图或格子全空时不传 */
  onStageTabId?: string;
}): string | undefined {
  const { tabs, activeTabId, onStageTabId } = input;
  // 页面列表会被移动页面的操作重排，「最近打开」只能看创建序号。
  let latest: { id: string; aiOpenSeq: number } | undefined;
  for (const tab of tabs) {
    if (tab.origin !== "ai" || tab.aiOpenSeq === undefined) continue;
    if (!latest || tab.aiOpenSeq > latest.aiOpenSeq)
      latest = { id: tab.id, aiOpenSeq: tab.aiOpenSeq };
  }
  if (latest) return latest.id;
  // 激活页与台上格位都可能还记着一个已关闭的页面，认之前先确认它还在。
  const open = (id: string | undefined): id is string =>
    Boolean(id) && tabs.some((tab) => tab.id === id);
  if (open(activeTabId)) return activeTabId;
  if (open(onStageTabId)) return onStageTabId;
  return tabs[0]?.id;
}

/**
 * 按 id 找视图容器：台上容器的 id 与保存的视图定义的 id 都算。
 *
 * AI 手里两种 id 都会有——`list_views` 给的是定义 id，`list_browser_tabs`
 * 给的是容器 id——对它来说都是「那个视图」。只认容器 id 的话，拿着
 * `list_views` 的结果去摆布局，得到的是「视图不存在」。
 *
 * @returns 找不到时返回 undefined。同一个定义开着多个容器时，台上的那个优先
 */
export function findViewContainer<T extends { id: string; viewDefinitionId?: string }>(
  views: T[],
  viewId: string,
  activeViewId?: string,
): T | undefined {
  const exact = views.find((view) => view.id === viewId);
  if (exact) return exact;
  const byDefinition = views.filter((view) => view.viewDefinitionId === viewId);
  return byDefinition.find((view) => view.id === activeViewId) ?? byDefinition[0];
}

/**
 * Area a WebContentsView occupies inside a slot: the chrome draws a header band
 * at the top of every slot so the identity stays visible even though a native
 * view paints over the page. A slot shorter than the header keeps a 1px view
 * rather than producing a negative height.
 *
 * `header` is a parameter because a single-cell stage has no band: with one cell
 * there is nothing to tell apart, and the window-level tab strip already answers
 * "which page is this". Passing `0` gives the page the whole rectangle.
 * Callers that lay out a real grid keep the default.
 */
export function embeddedViewRect(slot: StageRect, header = EMBEDDED_SLOT_HEADER): StageRect {
  const inset = Math.min(header, Math.max(0, slot.height - 1));
  return {
    x: slot.x,
    y: slot.y + inset,
    width: slot.width,
    height: Math.max(1, slot.height - inset),
  };
}

/**
 * Whether a stage with this many cells draws a per-cell header band.
 *
 * A layout is a comparison: several cells whose identity and pages have to stay
 * distinguishable. One cell is just the browser, and the band there duplicated
 * the window's own tab strip — a second row of the same thing, one row lower.
 * Both surfaces read this, so the rule cannot drift between the geometry the
 * main process computes and the chrome the renderer draws.
 */
export function stageDrawsSlotHeaders(slotCount: number): boolean {
  return slotCount > 1;
}

/**
 * Fills `slotTabs` from the tab order: explicit pins win, duplicates and unknown
 * ids are dropped, and the remaining slots take the remaining tabs in order. The
 * result always has exactly `slotCount` entries so callers can index it safely.
 *
 * `allowDuplicates` exists for one gesture: dropping two pages of the same
 * instance into two cells, which is how one account gets compared side by side.
 * The default stays strict because a slot table that silently repeats an
 * instance from a stale pin would show the same page twice with no way to tell
 * why.
 */
export function resolveSlotTabs(
  tabIds: string[],
  current: (string | null)[] | undefined,
  slotCount: number,
  options?: { allowDuplicates?: boolean },
): (string | null)[] {
  const known = new Set(tabIds);
  const taken = new Set<string>();
  const slots: (string | null)[] = [];
  for (let index = 0; index < slotCount; index += 1) {
    const pinned = current?.[index];
    const usable =
      Boolean(pinned) &&
      known.has(pinned as string) &&
      (options?.allowDuplicates || !taken.has(pinned as string));
    if (usable) {
      slots.push(pinned as string);
      taken.add(pinned as string);
    } else {
      slots.push(null);
    }
  }
  const remaining = tabIds.filter((id) => !taken.has(id));
  for (let index = 0; index < slots.length && remaining.length > 0; index += 1) {
    if (slots[index]) continue;
    slots[index] = remaining.shift() ?? null;
  }
  return slots;
}

/**
 * Keeps only the page pins that still mean something.
 *
 * `slotPages[i]` says "this cell shows *that* page of the instance in
 * `slotTabs[i]`". Two conditions make a pin meaningless, and both have bitten:
 *
 * 1. The page is gone (closed) or belongs to a different instance.
 * 2. The instance no longer fills more than one cell. A pin left behind in a
 *    single cell freezes it: the strip lists every page, clicking one moves the
 *    window's active page, and the picture does not change.
 *
 * Pure so the rule can be tested without Electron; the caller supplies the
 * instance lookup.
 */
export function resolveSlotPages(
  slotTabs: (string | null)[],
  current: (string | null)[] | undefined,
  instanceOf: (tabId: string) => string | undefined,
): (string | null)[] {
  const pages: (string | null)[] = new Array<string | null>(slotTabs.length).fill(null);
  for (let index = 0; index < slotTabs.length; index += 1) {
    const pinnedId = current?.[index];
    const rootId = slotTabs[index];
    if (!pinnedId || !rootId) continue;
    const instance = instanceOf(pinnedId);
    if (!instance || instance !== instanceOf(rootId)) continue;
    const cells = slotTabs.filter((id) => id === rootId).length;
    if (cells < 2) continue;
    pages[index] = pinnedId;
  }
  return pages;
}

/**
 * Keeps the dropped page from claiming two cells at once.
 *
 * After a split lands, the same instance may still occupy other cells — and one
 * of them can end up showing the very page that was just dropped into the
 * target cell, either through its own pin or by following the instance's active
 * page. One page is one surface: laid out twice, the second `setBounds` simply
 * overwrites the first, so the other cell goes dark while its strip keeps
 * naming a page that is not there.
 *
 * The rule the target cell forces on its siblings:
 *
 * 1. The dropped page owns the target cell.
 * 2. Any sibling cell of the same instance that would show the dropped page is
 *    re-pinned to the instance's earliest remaining page, in creation order.
 * 3. A single-page instance cannot fill two cells: its extra cell releases the
 *    instance entirely (`released`), and the caller re-resolves the slot table
 *    so another instance, if one is waiting, can take the cell.
 *
 * Pure so the rule can be tested without Electron.
 */
export function settleSplitPages(input: {
  slotTabs: (string | null)[];
  slotPages: (string | null)[];
  slotIndex: number;
  rootId: string;
  pageId: string;
  instanceActiveId?: string;
  otherPages: string[];
}): { slotTabs: (string | null)[]; slotPages: (string | null)[]; released: number[] } {
  const slotTabs = [...input.slotTabs];
  const slotPages = [...input.slotPages];
  const released: number[] = [];
  for (let index = 0; index < slotTabs.length; index += 1) {
    if (index === input.slotIndex) continue;
    if (slotTabs[index] !== input.rootId) continue;
    const effective = slotPages[index] ?? input.instanceActiveId;
    if (effective !== input.pageId) continue;
    const fallback = input.otherPages[0];
    if (fallback) {
      slotPages[index] = fallback;
    } else {
      slotTabs[index] = null;
      slotPages[index] = null;
      released.push(index);
    }
  }
  return { slotTabs, slotPages, released };
}

/**
 * Puts a tab on stage, replacing whatever held the focused slot.
 *
 * Replacing rather than appending is what makes "click an off-stage tab" cheap to
 * undo: the tab that just left the stage is now next to it, so clicking it again
 * swaps back. Falls back to the first slot when nothing is focused.
 */
export function stageTab(
  view: Pick<EmbeddedView, "slotTabs" | "focusedTabId">,
  tabId: string,
): (string | null)[] {
  const slots = [...view.slotTabs];
  if (slots.length === 0 || slots.includes(tabId)) return slots;
  const focused = view.focusedTabId ? slots.indexOf(view.focusedTabId) : -1;
  slots[focused >= 0 ? focused : 0] = tabId;
  return slots;
}

/**
 * The five click rules of the surface, in one place.
 *
 *   click any tab -> switch to its view; if it was off stage, swap it into that
 *   view's focused slot.
 *
 * Keeping this pure means the manager and the tests exercise the same rules. The
 * caller is responsible for re-laying out when `layoutChanged` is true.
 */
export function planTabClick(
  state: Pick<EmbeddedState, "tabs" | "views" | "activeTabId" | "activeViewId">,
  tabId: string,
): Pick<EmbeddedState, "activeTabId" | "activeViewId" | "views"> & { layoutChanged: boolean } {
  const tab = state.tabs.find((item) => item.id === tabId);
  const fail = {
    ...(state.activeTabId ? { activeTabId: state.activeTabId } : {}),
    ...(state.activeViewId ? { activeViewId: state.activeViewId } : {}),
    views: state.views,
    layoutChanged: false,
  };
  if (!tab) return fail;
  if (!tab.viewId) {
    return { activeTabId: tab.id, views: state.views, layoutChanged: false };
  }
  const view = state.views.find((item) => item.id === tab.viewId);
  if (!view) return { activeTabId: tab.id, views: state.views, layoutChanged: false };
  if (view.slotTabs.includes(tab.id)) {
    return {
      activeTabId: tab.id,
      activeViewId: view.id,
      views: state.views.map((item) =>
        item.id === view.id ? { ...item, focusedTabId: tab.id } : item,
      ),
      layoutChanged: false,
    };
  }
  return {
    activeTabId: tab.id,
    activeViewId: view.id,
    views: state.views.map((item) =>
      item.id === view.id
        ? { ...item, slotTabs: stageTab(view, tab.id), focusedTabId: tab.id }
        : item,
    ),
    layoutChanged: true,
  };
}

export { FREE_LAYOUT_ID };
