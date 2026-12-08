// 嵌入式浏览器的指针与键盘交互：点击、悬停、滚轮、快捷键、文件上传、拖拽与勾选（从 browser.ts 抽离）。
import {
  buildCheckExpression,
  buildClickHitExpression,
  buildDragPointsExpression,
  buildDragProbeExpression,
  buildDragReorderExpression,
  buildDragResultExpression,
  buildElementPointExpression,
  buildFileInputExpression,
  describeTarget,
  type TargetInput,
} from "@core/cdp/inspect";
import { type CdpExecutor, KEY_TABLE, MODIFIER_KEYS } from "./cdp";
import {
  DialogInterruptedError,
  type DialogOpenedInfo,
  dialogOpenedFieldsImpl,
} from "./page-dialogs";
import { multiMatchWarning } from "./page-typing-wait";

export const WHEEL_DELIVERY_TIMEOUT_MS = 6_000;

export interface PointerTabRecord {
  id: string;
  cdp: CdpExecutor;
}

export interface PagePointerHost<T extends PointerTabRecord = PointerTabRecord> {
  requireTab(tabId: string): T;
  resolveActionTarget(tab: T, target: TargetInput): Promise<TargetInput>;
  withDialogHint<R>(tab: T, run: () => Promise<R>): Promise<R>;
}

export async function clickImpl<T extends PointerTabRecord>(
  host: PagePointerHost<T>,
  tabId: string,
  target: TargetInput,
): Promise<{
  ok: true;
  tag?: string;
  text?: string;
  selector?: string;
  warning?: string;
  hit?: { onTarget: boolean; tag?: string; text?: string };
  hitAfter?: { onTarget: boolean; tag?: string; text?: string };
  dialog?: DialogOpenedInfo["dialog"];
  hint?: string;
}> {
  const tab = host.requireTab(tabId);
  const effective = await host.resolveActionTarget(tab, target);
  const point = await host.withDialogHint(tab, () =>
    tab.cdp.elementPoint(buildElementPointExpression(effective)),
  );
  if (!point.ok || point.x === undefined || point.y === undefined) {
    throw new Error(`无法点击 ${describeTarget(effective)}：${point.reason ?? "unknown"}`);
  }
  const px = point.x;
  const py = point.y;
  let pressHit: { onTarget: boolean; tag?: string; text?: string } | null = null;
  let interrupted: DialogInterruptedError | undefined;
  try {
    pressHit = await host.withDialogHint(tab, () => tab.cdp.clickAt(px, py));
  } catch (error) {
    if (error instanceof DialogInterruptedError) interrupted = error;
    else throw error;
  }
  const warning = multiMatchWarning(effective, point.matchCount);
  if (interrupted) {
    return {
      ok: true,
      ...(point.tag ? { tag: point.tag } : {}),
      ...(point.text ? { text: point.text } : {}),
      ...(point.selector ? { selector: point.selector } : {}),
      ...(warning ? { warning } : {}),
      ...dialogOpenedFieldsImpl(interrupted),
    };
  }
  let hitAfter: { onTarget: boolean; tag?: string; text?: string } | undefined;
  try {
    hitAfter = await tab.cdp.evaluate(buildClickHitExpression(point.x, point.y));
  } catch {
    // Navigation right after the click destroys the context; report without hitAfter.
  }
  const onTarget = pressHit?.onTarget === true || hitAfter?.onTarget === true;
  const hitTag = pressHit?.tag ?? hitAfter?.tag;
  const hitText = pressHit?.text ?? hitAfter?.text;
  const haveHit = pressHit !== null || hitAfter !== undefined;
  const hit: { onTarget: boolean; tag?: string; text?: string } = {
    onTarget,
    ...(hitTag ? { tag: hitTag } : {}),
    ...(hitText ? { text: hitText } : {}),
  };
  return {
    ok: true,
    ...(point.tag ? { tag: point.tag } : {}),
    ...(point.text ? { text: point.text } : {}),
    ...(point.selector ? { selector: point.selector } : {}),
    ...(warning ? { warning } : {}),
    ...(haveHit ? { hit } : {}),
    ...(hitAfter ? { hitAfter } : {}),
  };
}

export async function hoverImpl<T extends PointerTabRecord>(
  host: PagePointerHost<T>,
  tabId: string,
  target: TargetInput,
): Promise<{
  ok: true;
  tag?: string;
  text?: string;
  selector?: string;
  warning?: string;
  dialog?: DialogOpenedInfo["dialog"];
  hint?: string;
}> {
  const tab = host.requireTab(tabId);
  const effective = await host.resolveActionTarget(tab, target);
  const point = await host.withDialogHint(tab, () =>
    tab.cdp.elementPoint(buildElementPointExpression(effective)),
  );
  if (!point.ok || point.x === undefined || point.y === undefined) {
    throw new Error(`无法悬停 ${describeTarget(effective)}：${point.reason ?? "unknown"}`);
  }
  const hx = point.x;
  const hy = point.y;
  try {
    await host.withDialogHint(tab, () => tab.cdp.hoverAt(hx, hy));
  } catch (error) {
    if (error instanceof DialogInterruptedError) {
      return {
        ok: true,
        ...(point.tag ? { tag: point.tag } : {}),
        ...(point.text ? { text: point.text } : {}),
        ...(point.selector ? { selector: point.selector } : {}),
        ...(multiMatchWarning(effective, point.matchCount)
          ? { warning: multiMatchWarning(effective, point.matchCount) }
          : {}),
        ...dialogOpenedFieldsImpl(error),
      };
    }
    throw error;
  }
  const warning = multiMatchWarning(effective, point.matchCount);
  return {
    ok: true,
    ...(point.tag ? { tag: point.tag } : {}),
    ...(point.text ? { text: point.text } : {}),
    ...(point.selector ? { selector: point.selector } : {}),
    ...(warning ? { warning } : {}),
  };
}

async function waitForScrollToSettleImpl(
  tab: PointerTabRecord,
): Promise<Array<{ x: number; y: number }>> {
  const read = async (): Promise<Array<{ x: number; y: number }>> =>
    tab.cdp.evaluate<Array<{ x: number; y: number }>>("window.__ensembleScrollProbe.read()");
  const deadline = Date.now() + 1_200;
  let previous = await read().catch(() => []);
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 60));
    const current = await read().catch(() => []);
    const settled =
      previous.length === current.length &&
      previous.every((p, i) => p.x === current[i]?.x && p.y === current[i]?.y);
    if (settled) return current;
    previous = current;
  }
  return previous;
}

export async function scrollImpl<T extends PointerTabRecord>(
  host: PagePointerHost<T>,
  tabId: string,
  options: {
    target?: TargetInput;
    deltaX?: number;
    deltaY?: number;
  } = {},
): Promise<{
  ok: true;
  scrolled?: { x: number; y: number };
  moved?: boolean;
  warning?: string;
  dialog?: DialogOpenedInfo["dialog"];
  hint?: string;
}> {
  const tab = host.requireTab(tabId);
  const collectProbe = (px: number, py: number) => `
    (() => {
      const chain = [];
      const seen = new Set();
      let node = document.elementFromPoint(${JSON.stringify(px)}, ${JSON.stringify(py)});
      while (node && node.nodeType === 1 && !seen.has(node)) {
        seen.add(node);
        const style = getComputedStyle(node);
        const scrollsY = /^(auto|scroll|overlay)$/.test(style.overflowY) && node.scrollHeight > node.clientHeight;
        const scrollsX = /^(auto|scroll|overlay)$/.test(style.overflowX) && node.scrollWidth > node.clientWidth;
        if (scrollsY || scrollsX) chain.push(node);
        node = node.parentElement;
      }
      const root = document.scrollingElement || document.documentElement;
      if (!chain.includes(root)) chain.push(root);
      if (document.body && !chain.includes(document.body)) {
        const bodyStyle = getComputedStyle(document.body);
        if (/^(auto|scroll|overlay)$/.test(bodyStyle.overflowY) && document.body.scrollHeight > document.body.clientHeight) {
          chain.push(document.body);
        }
      }
      window.__ensembleScrollProbe = {
        els: chain,
        read: () => window.__ensembleScrollProbe.els.map((el) => ({ x: el.scrollLeft, y: el.scrollTop })),
      };
      window.__ensembleWheelProbe?.cancel?.();
      const delivery = {};
      delivery.promise = new Promise((resolve) => {
        let done = false;
        let timer;
        const finish = (arrived) => {
          if (done) return;
          done = true;
          window.removeEventListener('wheel', onWheel, true);
          clearTimeout(timer);
          resolve(arrived);
        };
        const onWheel = () => finish(true);
        window.addEventListener('wheel', onWheel, { capture: true, passive: true });
        timer = setTimeout(() => finish(false), ${WHEEL_DELIVERY_TIMEOUT_MS});
        delivery.cancel = () => finish(false);
      });
      window.__ensembleWheelProbe = delivery;
      return window.__ensembleScrollProbe.read();
    })()
  `;

  let x: number;
  let y: number;
  let warning: string | undefined;
  if (options.target) {
    const scrollTarget = options.target;
    const point = await host.withDialogHint(tab, () =>
      tab.cdp.elementPoint(buildElementPointExpression(scrollTarget)),
    );
    if (!point.ok || point.x === undefined || point.y === undefined) {
      throw new Error(`无法滚动 ${describeTarget(options.target)}：${point.reason ?? "unknown"}`);
    }
    x = point.x;
    y = point.y;
    warning = multiMatchWarning(scrollTarget, point.matchCount);
  } else {
    const size = await tab.cdp.evaluate<{ width: number; height: number }>(
      "({ width: window.innerWidth, height: window.innerHeight })",
    );
    x = Math.round(size.width / 2);
    y = Math.round(size.height / 2);
  }
  const before = await tab.cdp.evaluate<Array<{ x: number; y: number }>>(
    collectProbe(Math.round(x), Math.round(y)),
  );
  let interrupted: DialogInterruptedError | undefined;
  try {
    await host.withDialogHint(tab, () =>
      tab.cdp.scrollAt(x, y, options.deltaX ?? 0, options.deltaY ?? 0),
    );
  } catch (error) {
    if (error instanceof DialogInterruptedError) interrupted = error;
    else throw error;
  }
  if (interrupted) {
    return {
      ok: true,
      ...(warning ? { warning } : {}),
      ...dialogOpenedFieldsImpl(interrupted),
    };
  }
  await tab.cdp
    .evaluate<boolean>(
      "(window.__ensembleWheelProbe ? window.__ensembleWheelProbe.promise : Promise.resolve(false))",
      { awaitPromise: true, timeoutMs: WHEEL_DELIVERY_TIMEOUT_MS + 1_000 },
    )
    .catch(() => false);
  const after = await waitForScrollToSettleImpl(tab);
  let scrolled = { x: 0, y: 0 };
  const span = Math.max(before.length, after.length);
  for (let index = 0; index < span; index += 1) {
    const was = before[index] ?? { x: 0, y: 0 };
    const now = after[index] ?? { x: 0, y: 0 };
    const dx = now.x - was.x;
    const dy = now.y - was.y;
    if (Math.abs(dx) + Math.abs(dy) > Math.abs(scrolled.x) + Math.abs(scrolled.y)) {
      scrolled = { x: dx, y: dy };
    }
  }
  return {
    ok: true,
    scrolled,
    moved: scrolled.x !== 0 || scrolled.y !== 0,
    ...(warning ? { warning } : {}),
  };
}

export async function pressKeysImpl<T extends PointerTabRecord>(
  host: PagePointerHost<T>,
  tabId: string,
  keys: string,
): Promise<{
  ok: true;
  keys: string;
  modifiers: number;
  dialog?: DialogOpenedInfo["dialog"];
  hint?: string;
}> {
  const tab = host.requireTab(tabId);
  const parts = keys
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) throw new Error("按键组合不能为空");
  const target = parts[parts.length - 1] as string;
  const modifierNames = parts.slice(0, -1);
  let modifiers = 0;
  for (const name of modifierNames) {
    const entry = MODIFIER_KEYS.find(
      (item) =>
        item.key.toLowerCase() === name.toLowerCase() ||
        (name.toLowerCase() === "ctrl" && item.key === "Control") ||
        (name.toLowerCase() === "cmd" && item.key === "Meta") ||
        (name.toLowerCase() === "option" && item.key === "Alt"),
    );
    if (!entry) throw new Error(`不认识的修饰键：${name}`);
    modifiers |= entry.mask;
  }
  const sendKey = async (key: string, code: string, keyCode: number) => {
    try {
      await host.withDialogHint(tab, () =>
        tab.cdp.pressWithModifiers(key, code, keyCode, modifiers),
      );
    } catch (error) {
      if (error instanceof DialogInterruptedError) return { interrupted: error };
      throw error;
    }
    return {};
  };
  const keyEntry = KEY_TABLE[target] ?? KEY_TABLE[target.charAt(0).toUpperCase() + target.slice(1)];
  if (!keyEntry) {
    if (target.length === 1) {
      const upper = target.toUpperCase();
      const { interrupted } = await sendKey(target, `Key${upper}`, upper.charCodeAt(0));
      return {
        ok: true,
        keys,
        modifiers,
        ...(interrupted ? dialogOpenedFieldsImpl(interrupted) : {}),
      };
    }
    throw new Error(`不支持的按键：${target}`);
  }
  const { interrupted } = await sendKey(keyEntry.key, keyEntry.code, keyEntry.keyCode);
  return {
    ok: true,
    keys,
    modifiers,
    ...(interrupted ? dialogOpenedFieldsImpl(interrupted) : {}),
  };
}

export async function setFilesImpl<T extends PointerTabRecord>(
  host: PagePointerHost<T>,
  tabId: string,
  target: TargetInput,
  paths: string[],
): Promise<{
  ok: true;
  count?: number;
  multiple?: boolean;
  selector?: string;
  warning?: string;
  dialog?: DialogOpenedInfo["dialog"];
  hint?: string;
}> {
  const tab = host.requireTab(tabId);
  if (paths.length === 0) throw new Error("至少要给一个文件路径");
  const probe = await host.withDialogHint(tab, () =>
    tab.cdp.evaluate<{
      ok: boolean;
      reason?: string;
      multiple?: boolean;
      accept?: string;
      selector?: string;
      tag?: string;
      matchCount?: number;
    }>(buildFileInputExpression(target)),
  );
  if (!probe.ok) {
    throw new Error(`无法上传到 ${describeTarget(target)}：${probe.reason ?? "unknown"}`);
  }
  if (probe.multiple !== true && paths.length > 1) {
    throw new Error(
      `这个文件框只能收一个文件（给了 ${paths.length} 个）：${describeTarget(target)}`,
    );
  }
  const selector = probe.selector;
  if (!selector) throw new Error(`无法定位文件框：${describeTarget(target)}`);
  try {
    await host.withDialogHint(tab, () => tab.cdp.setFiles(selector, paths));
  } catch (error) {
    if (error instanceof DialogInterruptedError) {
      return {
        ok: true,
        ...(probe.selector ? { selector: probe.selector } : {}),
        ...(multiMatchWarning(target, probe.matchCount)
          ? { warning: multiMatchWarning(target, probe.matchCount) }
          : {}),
        ...dialogOpenedFieldsImpl(error),
      };
    }
    throw error;
  }
  const warning = multiMatchWarning(target, probe.matchCount);
  return {
    ok: true,
    count: paths.length,
    multiple: probe.multiple === true,
    selector,
    ...(warning ? { warning } : {}),
  };
}

export async function dragImpl<T extends PointerTabRecord>(
  host: PagePointerHost<T>,
  tabId: string,
  from: TargetInput,
  to: TargetInput,
): Promise<{
  ok: true;
  fromTag?: string;
  toTag?: string;
  fromText?: string;
  toText?: string;
  dropped?: boolean;
  dropAt?: { x: number; y: number };
  droppedAtTarget?: boolean;
  reordered?: boolean;
  warning?: string;
  dialog?: DialogOpenedInfo["dialog"];
  hint?: string;
}> {
  const tab = host.requireTab(tabId);
  const points = await host.withDialogHint(tab, () =>
    tab.cdp.evaluate<{
      ok: boolean;
      reason?: string;
      from?: { x: number; y: number };
      to?: { x: number; y: number };
      fromTag?: string;
      toTag?: string;
      fromText?: string;
      toText?: string;
      fromIndex?: number;
      fromMatchCount?: number;
      toMatchCount?: number;
    }>(buildDragPointsExpression(from, to)),
  );
  if (!points.ok || !points.from || !points.to) {
    throw new Error(`无法拖拽：${points.reason ?? "unknown"}`);
  }
  await tab.cdp.evaluate(buildDragProbeExpression());
  let interrupted: DialogInterruptedError | undefined;
  try {
    await host.withDialogHint(tab, () => tab.cdp.dragFromTo(points.from!, points.to!));
  } catch (error) {
    if (error instanceof DialogInterruptedError) interrupted = error;
    else throw error;
  }
  if (interrupted) {
    return {
      ok: true,
      ...(points.fromTag ? { fromTag: points.fromTag } : {}),
      ...(points.toTag ? { toTag: points.toTag } : {}),
      ...dialogOpenedFieldsImpl(interrupted),
    };
  }
  let probe:
    | {
        ok: boolean;
        started?: number;
        over?: number;
        last?: { x: number; y: number };
        drops?: Array<{ x: number; y: number }>;
      }
    | undefined;
  try {
    probe = await tab.cdp.evaluate(buildDragResultExpression());
  } catch {
    // Navigation after drag destroys context; report missing probe.
  }
  const lastDrop = probe?.drops?.at(-1);
  const dropped = (probe?.drops?.length ?? 0) > 0;
  const DROP_RADIUS = 80;
  const droppedAtTarget =
    dropped && lastDrop
      ? Math.hypot(lastDrop.x - points.to.x, lastDrop.y - points.to.y) <= DROP_RADIUS
      : false;
  let reordered: boolean | undefined;
  if (typeof points.fromIndex === "number" && points.fromIndex >= 0) {
    try {
      const after = await tab.cdp.evaluate<{ ok: boolean; reordered?: boolean }>(
        buildDragReorderExpression(from, points.fromIndex),
      );
      if (after.ok) reordered = after.reordered === true;
    } catch {
      // Reorder hint is optional.
    }
  }
  const warnings = [
    multiMatchWarning(from, points.fromMatchCount),
    multiMatchWarning(to, points.toMatchCount),
  ].filter((item): item is string => Boolean(item));
  if (!probe) {
    warnings.push("拖拽后无法读回页面状态（可能跳转了），无法确认 drop 是否送达");
  } else if (!dropped) {
    warnings.push(
      probe.started
        ? "页面收到了 dragstart 但没有 drop——松开可能没送达，或目标不接受放置"
        : "页面没有收到任何拖拽事件——起点元素可能不可拖拽（缺 draggable）或没有拖拽处理",
    );
  } else if (!droppedAtTarget && lastDrop) {
    warnings.push(
      `drop 坐标 (${lastDrop.x}, ${lastDrop.y}) 不在终点 (${points.to.x}, ${points.to.y}) 附近，页面可能从别的位置取了坐标`,
    );
  }
  return {
    ok: true,
    ...(points.fromTag ? { fromTag: points.fromTag } : {}),
    ...(points.toTag ? { toTag: points.toTag } : {}),
    ...(points.fromText ? { fromText: points.fromText } : {}),
    ...(points.toText ? { toText: points.toText } : {}),
    ...(probe ? { dropped, ...(lastDrop ? { dropAt: lastDrop } : {}), droppedAtTarget } : {}),
    ...(reordered !== undefined ? { reordered } : {}),
    ...(warnings.length ? { warning: warnings.join("；") } : {}),
  };
}

export async function setCheckedImpl<T extends PointerTabRecord>(
  host: PagePointerHost<T>,
  tabId: string,
  target: TargetInput,
  desired: boolean,
): Promise<{
  ok: true;
  checked?: boolean;
  changed?: boolean;
  selector?: string;
  stuckAt?: boolean;
  warning?: string;
  dialog?: DialogOpenedInfo["dialog"];
  hint?: string;
}> {
  const tab = host.requireTab(tabId);
  const effective = await host.resolveActionTarget(tab, target);
  let result: {
    ok: boolean;
    reason?: string;
    checked?: boolean;
    changed?: boolean;
    selector?: string;
    tag?: string;
    type?: string;
    stuckAt?: boolean;
    matchCount?: number;
  };
  try {
    result = await host.withDialogHint(tab, () =>
      tab.cdp.evaluate<typeof result>(buildCheckExpression(effective, desired)),
    );
  } catch (error) {
    if (error instanceof DialogInterruptedError) {
      return { ok: true, ...dialogOpenedFieldsImpl(error) };
    }
    throw error;
  }
  if (!result.ok) {
    throw new Error(`无法设置 ${describeTarget(effective)}：${result.reason ?? "unknown"}`);
  }
  const warning = multiMatchWarning(effective, result.matchCount);
  return {
    ok: true,
    checked: result.checked === true,
    changed: result.changed === true,
    ...(result.selector ? { selector: result.selector } : {}),
    ...(result.stuckAt !== undefined ? { stuckAt: result.stuckAt } : {}),
    ...(warning ? { warning } : {}),
  };
}
