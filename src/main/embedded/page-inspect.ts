// 嵌入式浏览器的 DOM 快照、可见性探测、句柄定位与属性读取（从 browser.ts 抽离）。
import { randomBytes } from "node:crypto";
import {
  buildAttributeExpression,
  buildDomSnapshotExpression,
  buildElementInfoExpression,
  buildFindByLocatorExpression,
  buildVisibilityExpression,
  type DomSnapshot,
  describeTarget,
  type ElementMatch,
  type ElementTarget,
  type LocatorMatches,
  locatorErrorText,
  locatorStaleHandleText,
  locatorUnknownHandleText,
  type TargetInput,
  type VisibilityProbe,
} from "@core/cdp/inspect";
import type { CdpExecutor } from "./cdp";
import { DialogInterruptedError } from "./page-dialogs";

export const LOOP_BLOCKED_HINT =
  "页面事件循环已阻塞（页内定时器持续不运行）。常见原因是页面调用了本环境不支持的 " +
  "prompt()，或一段脚本把主线程卡死；CDP 的读取走别的通道所以仍能返回，不代表页面正常。" +
  "这个页面无法继续驱动，建议关闭标签页重开。";

export const ELEMENT_HANDLE_LIMIT = 64;

export interface InspectTabRecord {
  id: string;
  cdp: CdpExecutor;
  elementHandles?: Map<string, { locator: ElementTarget; trait: string | null; createdAt: string }>;
  elementHandleSeq?: number;
  staleHandleIds?: Set<string>;
}

export interface PageInspectHost<T extends InspectTabRecord = InspectTabRecord> {
  requireTab(tabId: string): T;
  withDialogHint<R>(tab: T, run: () => Promise<R>): Promise<R>;
}

export async function probeEventLoopImpl(tab: InspectTabRecord): Promise<boolean> {
  const beat = tab.cdp
    .evaluate<unknown>("new Promise((resolve) => { setTimeout(() => resolve(true), 0); })", {
      awaitPromise: true,
      timeoutMs: 3_000,
    })
    .then((): "alive" => "alive")
    .catch((): "failed" => "failed");
  const deadline = new Promise<"deadline">((resolve) => {
    const timer = setTimeout(() => resolve("deadline"), 2_500);
    timer.unref?.();
  });
  const outcome = await Promise.race([beat, deadline]);
  if (outcome === "alive") return true;
  if (outcome === "deadline") return false;
  return true;
}

export async function snapshotDomImpl<T extends InspectTabRecord>(
  host: PageInspectHost<T>,
  tabId: string,
  options: { maxNodes?: number } = {},
): Promise<DomSnapshot> {
  const tab = host.requireTab(tabId);
  if ((await probeEventLoopImpl(tab)) === false) {
    throw new Error(LOOP_BLOCKED_HINT);
  }
  let snapshot: DomSnapshot;
  try {
    snapshot = await host.withDialogHint(tab, () =>
      tab.cdp.snapshotDom(buildDomSnapshotExpression(options)),
    );
  } catch (error) {
    if (!(error instanceof DialogInterruptedError) && (await probeEventLoopImpl(tab)) === false) {
      throw new Error(LOOP_BLOCKED_HINT);
    }
    throw error;
  }
  return snapshot;
}

export async function resolveActionTargetImpl(
  tab: InspectTabRecord,
  target: TargetInput,
): Promise<TargetInput> {
  if (typeof target === "string" || !target.handle) return target;
  const handleId = target.handle;
  const stored = tab.elementHandles?.get(handleId);
  if (!stored) {
    if (tab.staleHandleIds?.has(handleId)) throw new Error(locatorStaleHandleText(handleId));
    throw new Error(locatorUnknownHandleText(handleId));
  }
  const found = await tab.cdp.evaluate<LocatorMatches>(
    buildFindByLocatorExpression(stored.locator, {
      ...(target.nth !== undefined ? { nth: target.nth } : {}),
      ...(stored.trait ? { trait: stored.trait } : {}),
    }),
  );
  if (!found.ok || found.index === undefined) {
    const reason = found.reason ?? "not-found";
    throw new Error(
      locatorErrorText(reason, describeTarget(stored.locator), found.count, target.nth),
    );
  }
  const trait = found.matches[found.index]?.text ?? null;
  tab.elementHandles?.set(handleId, { ...stored, trait });
  return { ...stored.locator, nth: found.index };
}

export async function visibilityImpl<T extends InspectTabRecord>(
  host: PageInspectHost<T>,
  tabId: string,
  target: TargetInput,
): Promise<VisibilityProbe> {
  const tab = host.requireTab(tabId);
  const effective = await resolveActionTargetImpl(tab, target);
  return host.withDialogHint(tab, () => tab.cdp.visibility(buildVisibilityExpression(effective)));
}

export async function findElementsImpl<T extends InspectTabRecord>(
  host: PageInspectHost<T>,
  tabId: string,
  locator: TargetInput,
  options: { timeoutMs?: number } = {},
): Promise<{
  ok: true;
  handleId: string;
  count: number;
  index: number;
  resolved: boolean;
  matches: ElementMatch[];
}> {
  const tab = host.requireTab(tabId);
  const spec = typeof locator === "string" ? { selector: locator } : locator;
  if (!spec.selector && !spec.label && !spec.text && !spec.role) {
    throw new Error(
      "需要 selector、label、text 或 role 之一来定位元素（收窄字段只能配合定位字段使用）",
    );
  }
  const timeoutMs = Math.min(60_000, Math.max(100, Math.trunc(options.timeoutMs ?? 5_000)));
  const started = Date.now();
  let found: LocatorMatches | undefined;
  while (Date.now() - started < timeoutMs) {
    const remaining = Math.max(200, timeoutMs - (Date.now() - started));
    try {
      found = await tab.cdp.evaluate<LocatorMatches>(
        buildFindByLocatorExpression(locator, {
          first: true,
          ...(spec.nth !== undefined ? { nth: spec.nth } : {}),
        }),
        { timeoutMs: remaining + 2_000 },
      );
    } catch {
      found = undefined;
    }
    if (
      found &&
      (found.count > 0 ||
        found.reason === "invalid-selector" ||
        found.reason === "nth-out-of-range")
    ) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  if (!found) {
    throw new Error(
      `找不到匹配 ${describeTarget(locator)} 的元素：等待 ${timeoutMs}ms 内没有出现任何匹配（text 匹配的是可交互元素和有自身文字的可见元素）`,
    );
  }
  if (found.reason === "invalid-selector" || found.reason === "nth-out-of-range") {
    throw new Error(locatorErrorText(found.reason, describeTarget(locator), found.count, spec.nth));
  }
  if (!found.count || found.index === undefined) {
    throw new Error(
      `找不到匹配 ${describeTarget(locator)} 的元素：等待 ${timeoutMs}ms 内没有出现任何匹配（text 匹配的是可交互元素和有自身文字的可见元素）`,
    );
  }
  if (!tab.elementHandles) tab.elementHandles = new Map();
  while (tab.elementHandles.size >= ELEMENT_HANDLE_LIMIT) {
    const oldest = tab.elementHandles.keys().next().value;
    if (oldest === undefined) break;
    tab.elementHandles.delete(oldest);
  }
  const seq = (tab.elementHandleSeq ?? 0) + 1;
  tab.elementHandleSeq = seq;
  const handleId = `el-${seq}-${randomBytes(2).toString("hex")}`;
  const resolved = found.count === 1 || spec.nth !== undefined;
  tab.elementHandles.set(handleId, {
    locator: { ...spec },
    trait: resolved ? (found.matches[found.index]?.text ?? null) : null,
    createdAt: new Date().toISOString(),
  });
  return {
    ok: true,
    handleId,
    count: found.count,
    index: found.index,
    resolved,
    matches: found.matches,
  };
}

export async function elementInfoImpl<T extends InspectTabRecord>(
  host: PageInspectHost<T>,
  tabId: string,
  target: TargetInput,
): Promise<unknown> {
  const tab = host.requireTab(tabId);
  const effective = await resolveActionTargetImpl(tab, target);
  const info = await host.withDialogHint(tab, () =>
    tab.cdp.evaluate<{ ok: boolean; reason?: string }>(buildElementInfoExpression(effective)),
  );
  if (!info.ok) {
    throw new Error(`找不到 ${describeTarget(effective)}：${info.reason ?? "unknown"}`);
  }
  return info;
}

export async function attributesImpl<T extends InspectTabRecord>(
  host: PageInspectHost<T>,
  tabId: string,
  target: TargetInput,
  names?: string[],
): Promise<unknown> {
  const tab = host.requireTab(tabId);
  const result = await host.withDialogHint(tab, () =>
    tab.cdp.evaluate<{ ok: boolean; reason?: string }>(buildAttributeExpression(target, names)),
  );
  if (!result.ok) {
    throw new Error(`找不到 ${describeTarget(target)}：${result.reason ?? "unknown"}`);
  }
  return result;
}
