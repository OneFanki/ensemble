// 嵌入式浏览器的输入回读验证、表单批量填充与条件轮询等待（从 browser.ts 抽离）。
import {
  buildElementPointExpression,
  buildFocusExpression,
  buildInputValueExpression,
  buildSelectExpression,
  buildWaitExpression,
  describeTarget,
  type TargetInput,
  type WaitCondition,
  type WaitResult,
} from "@core/cdp/inspect";
import {
  buildNetworkIdleExpression,
  buildWaitResponseExpression,
  PAGE_ACTIVITY_SCRIPT,
} from "@core/cdp/page-log";
import type { CdpExecutor } from "./cdp";
import {
  DialogInterruptedError,
  type DialogOpenedInfo,
  dialogOpenedFieldsImpl,
} from "./page-dialogs";

export function multiMatchWarning(
  target: TargetInput,
  count: number | undefined,
): string | undefined {
  if (typeof count !== "number" || count <= 1) return undefined;
  if (typeof target !== "string" && target.nth !== undefined) return undefined;
  return `${describeTarget(target)} 匹配 ${count} 个元素，已操作第 1 个；要精确请用 find_browser_element 收窄或 nth`;
}

export interface TypingTabRecord {
  id: string;
  cdp: CdpExecutor;
}

export interface PageTypingWaitHost<T extends TypingTabRecord = TypingTabRecord> {
  readonly hasGuests: boolean;
  requireTab(tabId: string): T;
  resolveActionTarget(tab: T, target: TargetInput): Promise<TargetInput>;
  withDialogHint<R>(tab: T, run: () => Promise<R>): Promise<R>;
}

async function runTypingStepsImpl<T extends TypingTabRecord>(
  host: PageTypingWaitHost<T>,
  tab: T,
  target: TargetInput,
  value: string,
  options: { clear?: boolean; byKey?: boolean },
): Promise<void> {
  if (tab.cdp.requiresPointerBeforeTyping) {
    const point = await tab.cdp
      .elementPoint(buildElementPointExpression(target))
      .catch(() => undefined);
    if (point?.ok && point.x !== undefined && point.y !== undefined) {
      await tab.cdp.clickAt(point.x, point.y).catch(() => undefined);
    }
  }
  if (options.clear !== false) await tab.cdp.selectAll().catch(() => undefined);
  if (options.byKey && tab.cdp.insertTextByKey) {
    const insertByKey = tab.cdp.insertTextByKey.bind(tab.cdp);
    await host.withDialogHint(tab, () => insertByKey(value));
    return;
  }
  await host.withDialogHint(tab, () => tab.cdp.insertText(value));
}

async function verifiedTypingImpl<T extends TypingTabRecord>(
  host: PageTypingWaitHost<T>,
  tab: T,
  target: TargetInput,
  value: string,
  options: { clear?: boolean; submit?: boolean },
): Promise<void> {
  const reading = async (): Promise<string | undefined> => {
    const read = await tab.cdp
      .evaluate<{ ok: boolean; value?: string }>(buildInputValueExpression(target))
      .catch(() => undefined);
    return read?.ok ? (read.value ?? "") : undefined;
  };
  const clear = options.clear !== false;
  const previous = (await reading()) ?? "";
  const expected = clear ? value : previous + value;
  const attempts = 3;
  let byKey = false;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (attempt === 2) byKey = Boolean(tab.cdp.insertTextByKey);
    if (attempt > 1) {
      await tab.cdp.evaluate(buildFocusExpression(target)).catch(() => undefined);
    }
    await runTypingStepsImpl(host, tab, target, value, { clear, byKey });
    const after = await reading();
    if (after === undefined) break;
    if (after === expected || after !== previous) break;
    if (attempt === attempts) {
      throw new Error(
        `输入 ${attempts} 次后页面里的值没有变化（${describeTarget(target)}）` +
          "——页面没有接收这次输入",
      );
    }
  }
  if (options.submit) {
    await host.withDialogHint(tab, () => tab.cdp.pressNamedKey("Enter"));
  }
}

export async function typeIntoImpl<T extends TypingTabRecord>(
  host: PageTypingWaitHost<T>,
  tab: T,
  target: TargetInput,
  value: string,
  options: { clear?: boolean; submit?: boolean } = {},
): Promise<void> {
  const run = () => verifiedTypingImpl(host, tab, target, value, options);
  if (host.hasGuests && tab.cdp.runInputSequence) {
    await tab.cdp.runInputSequence(run);
    return;
  }
  await run();
}

export async function typeImpl<T extends TypingTabRecord>(
  host: PageTypingWaitHost<T>,
  tabId: string,
  target: TargetInput,
  text: string,
  options: { submit?: boolean; clear?: boolean } = {},
): Promise<{
  ok: true;
  secret?: true;
  selector?: string;
  warning?: string;
  dialog?: DialogOpenedInfo["dialog"];
  hint?: string;
}> {
  const tab = host.requireTab(tabId);
  const effective = await host.resolveActionTarget(tab, target);
  const focus = await tab.cdp.evaluate<{
    ok: boolean;
    reason?: string;
    tag?: string;
    inputType?: string;
    selector?: string;
    matchCount?: number;
  }>(buildFocusExpression(effective));
  if (!focus.ok) {
    throw new Error(`无法输入到 ${describeTarget(effective)}：${focus.reason ?? "unknown"}`);
  }
  if (focus.tag === "select") {
    throw new Error(
      `「${describeTarget(effective)}」是 select 下拉框，type_browser_text 无法对它逐字输入。` +
        "请改用 fill_browser_form，按 option 的文字或值精确选择",
    );
  }
  try {
    await typeIntoImpl(host, tab, effective, text, options);
  } catch (error) {
    if (error instanceof DialogInterruptedError) {
      return {
        ok: true,
        ...(focus.selector ? { selector: focus.selector } : {}),
        ...dialogOpenedFieldsImpl(error),
      };
    }
    throw error;
  }
  const warning = multiMatchWarning(effective, focus.matchCount);
  return {
    ok: true,
    ...(focus.selector ? { selector: focus.selector } : {}),
    ...(focus.inputType === "password" ? { secret: true as const } : {}),
    ...(warning ? { warning } : {}),
  };
}

export async function waitImpl<T extends TypingTabRecord>(
  host: PageTypingWaitHost<T>,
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
  const tab = host.requireTab(tabId);
  const target =
    input.target === undefined ? undefined : await host.resolveActionTarget(tab, input.target);
  const started = Date.now();
  const deadline = started + input.timeoutMs;
  let last: WaitResult | undefined;
  while (Date.now() < deadline) {
    const remaining = Math.max(200, deadline - Date.now());
    if (input.condition === "network-idle" || input.condition === "response") {
      await tab.cdp.evaluate(PAGE_ACTIVITY_SCRIPT).catch(() => undefined);
    }
    const expression =
      input.condition === "network-idle"
        ? buildNetworkIdleExpression({
            timeoutMs: remaining,
            ...(input.quietMs === undefined ? {} : { quietMs: input.quietMs }),
          })
        : input.condition === "response"
          ? buildWaitResponseExpression({
              expect: input.text ?? "",
              ...(input.status === undefined ? {} : { status: input.status }),
              timeoutMs: remaining,
            })
          : buildWaitExpression({ ...input, target, timeoutMs: remaining });
    try {
      const result = await Promise.race([
        tab.cdp.evaluate<WaitResult>(expression, {
          awaitPromise: true,
          timeoutMs: remaining + 2_000,
        }),
        new Promise<WaitResult>((resolve) =>
          setTimeout(
            () =>
              resolve({
                ok: false,
                waitedMs: remaining,
                timedOut: true,
                timedOutAt: "bridge" as const,
                reason: "bridge-timeout",
              }),
            remaining + 400,
          ),
        ),
      ]);
      if (result.ok || !result.timedOut || result.reason !== "bridge-timeout") return result;
      last = result;
    } catch (error) {
      last = {
        ok: false,
        waitedMs: Date.now() - started,
        timedOut: true,
        timedOutAt: "bridge",
        reason: String((error as Error)?.message ?? error).slice(0, 200),
      };
    }
  }
  return (
    last ?? {
      ok: false,
      waitedMs: Date.now() - started,
      timedOut: true,
      timedOutAt: "page",
      reason: "timeout",
    }
  );
}

export async function fillFormImpl<T extends TypingTabRecord>(
  host: PageTypingWaitHost<T>,
  tabId: string,
  fields: Array<{
    target: TargetInput;
    value: string;
    submit?: boolean;
    clear?: boolean;
  }>,
): Promise<{
  ok: true;
  filled: Array<{ field: string; selector?: string; secret?: true; warning?: string }>;
  failed: Array<{ field: string; reason: string }>;
  dialog?: DialogOpenedInfo["dialog"];
  hint?: string;
}> {
  const tab = host.requireTab(tabId);
  const filled: Array<{ field: string; selector?: string; secret?: true; warning?: string }> = [];
  const failed: Array<{ field: string; reason: string }> = [];
  const claimed = new Map<string, { field: string; target: string }>();
  for (const field of fields) {
    const name = describeTarget(field.target);
    const focus = await tab.cdp.evaluate<{
      ok: boolean;
      reason?: string;
      tag?: string;
      inputType?: string;
      selector?: string;
      matchCount?: number;
    }>(buildFocusExpression(field.target));
    if (!focus.ok) {
      failed.push({
        field: name,
        reason: `无法定位可输入控件：${focus.reason ?? "unknown"}`,
      });
      continue;
    }
    const selectorKey = focus.selector ?? "";
    const prior = selectorKey ? claimed.get(selectorKey) : undefined;
    if (prior && prior.target !== name) {
      failed.push({
        field: name,
        reason: `与字段「${prior.field}」解析到了同一个控件，为避免把值写进另一个字段，本字段未填写`,
      });
      continue;
    }
    if (selectorKey && !prior) claimed.set(selectorKey, { field: name, target: name });
    if (focus.tag === "select") {
      const picked = await tab.cdp.evaluate<{
        ok: boolean;
        reason?: string;
        available?: string[];
        value?: string;
        text?: string;
        selector?: string;
        matchCount?: number;
      }>(buildSelectExpression(field.target, field.value));
      if (!picked.ok) {
        const hint = picked.available?.length ? `，可选：${picked.available.join(" / ")}` : "";
        failed.push({
          field: name,
          reason: `select 选项「${field.value}」不存在（${picked.reason ?? "unknown"}${hint}）`,
        });
        continue;
      }
      const warning = multiMatchWarning(field.target, picked.matchCount);
      if (field.submit) await tab.cdp.pressNamedKey("Enter");
      filled.push({
        field: name,
        ...(picked.selector ? { selector: picked.selector } : {}),
        ...(warning ? { warning } : {}),
      });
      continue;
    }
    try {
      await typeIntoImpl(host, tab, field.target, field.value, {
        clear: field.clear !== false,
        ...(field.submit ? { submit: true } : {}),
      });
    } catch (error) {
      if (error instanceof DialogInterruptedError) {
        return { ok: true, filled, failed, ...dialogOpenedFieldsImpl(error) };
      }
      throw error;
    }
    const warning = multiMatchWarning(field.target, focus.matchCount);
    filled.push({
      field: name,
      ...(focus.selector ? { selector: focus.selector } : {}),
      ...(focus.inputType === "password" ? { secret: true as const } : {}),
      ...(warning ? { warning } : {}),
    });
  }
  return { ok: true, filled, failed };
}
