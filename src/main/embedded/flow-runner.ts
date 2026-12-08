import {
  buildReadExpression,
  buildSelectExpression,
  type DomSnapshot,
  type TargetInput,
  type WaitCondition,
  type WaitResult,
} from "@core/cdp/inspect";
import { checkCdpCommand } from "@core/cdp/flow-whitelist";
import type { PageActivity, PageNetworkEntry } from "@core/cdp/page-log";
import {
  DEVICE_PRESETS,
  type EmbeddedDevice,
  type EmbeddedEmulation,
  type EmbeddedViewport,
} from "@shared/embedded";
import {
  describeLoginOutcome,
  flowFilePaths,
  type FlowRunResult,
  type FlowStep,
  type FlowStepResult,
  interpolateStep,
  resolveFlowUrl,
} from "@shared/flows";
import type { CdpExecutor } from "./cdp";
import {
  flowScriptValueToString,
  runFlowScript,
  type FlowScriptActions,
  type FlowScriptTarget,
} from "./flow-script";

export interface FlowDialogSummary {
  type: string;
  message: string;
  defaultPrompt?: string;
  hasBrowserHandler?: boolean;
  blocksPage?: boolean;
}

export interface FlowRunnerTab {
  view: {
    webContents: {
      getURL(): string;
      isLoading(): boolean;
      isDestroyed(): boolean;
    };
  };
  cdp: CdpExecutor;
  dialog?: {
    type: string;
    message?: string;
    blocksPage?: boolean;
  };
}

export interface FlowRunnerHost {
  navigate(tabId: string, url: string): Promise<{ cancelled?: string }>;
  type(
    tabId: string,
    target: TargetInput,
    text: string,
    options?: { clear?: boolean; submit?: boolean },
  ): Promise<{ secret?: boolean; dialog?: FlowDialogSummary }>;
  click(
    tabId: string,
    target: TargetInput,
  ): Promise<{ text?: string; dialog?: FlowDialogSummary }>;
  hover(
    tabId: string,
    target: TargetInput,
  ): Promise<{ text?: string; dialog?: FlowDialogSummary }>;
  scroll(
    tabId: string,
    options: { target?: TargetInput; deltaX?: number; deltaY?: number },
  ): Promise<{
    scrolled?: { x: number; y: number };
    moved?: boolean;
    dialog?: FlowDialogSummary;
  }>;
  setChecked(
    tabId: string,
    target: TargetInput,
    desired: boolean,
  ): Promise<{ changed?: boolean; dialog?: FlowDialogSummary }>;
  drag(
    tabId: string,
    from: TargetInput,
    to: TargetInput,
  ): Promise<{
    dialog?: FlowDialogSummary;
    dropped?: boolean;
    droppedAtTarget?: boolean;
    warning?: string;
    fromText?: string;
    fromTag?: string;
    toText?: string;
    toTag?: string;
    reordered?: boolean;
  }>;
  setFiles(
    tabId: string,
    target: TargetInput,
    paths: string[],
  ): Promise<{ count?: number; dialog?: FlowDialogSummary }>;
  handleDialog(
    tabId: string,
    options: { accept: boolean; promptText?: string },
  ): Promise<{ handled: boolean; type?: string; note?: string }>;
  back(tabId: string): void;
  forward(tabId: string): void;
  reload(tabId: string): void;
  hardReload(tabId: string): void;
  pressKeys(tabId: string, key: string): Promise<{ dialog?: FlowDialogSummary }>;
  fillLogin(tabId: string): Promise<{
    ok: boolean;
    reason?: string;
    submitted?: boolean;
    missingFields?: string[];
  }>;
  wait(
    tabId: string,
    options: {
      condition: WaitCondition;
      target?: TargetInput;
      text?: string;
      status?: number;
      timeoutMs: number;
    },
  ): Promise<WaitResult>;
  attributes(tabId: string, target: TargetInput, names?: string[]): Promise<unknown>;
  visibility(tabId: string, target: TargetInput): Promise<{ visible?: boolean }>;
  readPageActivity(tabId: string): Promise<PageActivity>;
  readRequests(
    tabId: string,
    options?: { url?: string; status?: number },
  ): Promise<{ requests: PageNetworkEntry[] }>;
  snapshotDom(tabId: string): Promise<DomSnapshot>;
  screenshot(
    tabId: string,
    options?: { target?: TargetInput; timeoutMs?: number },
  ): Promise<{ path: string }>;
  evaluate<T>(tabId: string, expression: string, options?: { timeoutMs?: number }): Promise<T>;
  setViewport(tabId: string, size: EmbeddedViewport | null): void;
  setDevice(tabId: string, device: EmbeddedDevice | null): Promise<EmbeddedDevice | null>;
  setEmulation(
    tabId: string,
    patch: {
      timezone?: string | null;
      mediaType?: string | null;
      offline?: boolean | null;
      geolocation?: { latitude: number; longitude: number; accuracy?: number } | null;
    },
  ): Promise<EmbeddedEmulation>;
  flowCdpExtended(): boolean;
  syncTab(tab: FlowRunnerTab): void;
  emitState(): void;
}

/** runFlow 单步执行的结果：detail 进日志，value 由 read/script 产出供原语取值。 */
interface FlowStepOutcome {
  detail?: string;
  value?: string;
}

/**
 * wait 的「流程预算耗尽」信号。
 *
 * wait 原来直接在 case 里 return 整个失败结果；单步执行被抽成函数后，
 * 这个结果要穿过原语路径（脚本里的 `await wait(...)`）回到循环才能上报，
 * 用一个专门的错误类型携带它——循环按原来的形状（reason、不含当前步骤的
 * steps）转成 FlowRunResult，调用方看到的东西不变。
 */
class FlowBudgetExhaustedError extends Error {
  constructor() {
    super("流程预算已用完");
    this.name = "FlowBudgetExhaustedError";
  }
}

function hasTargetInput(step: FlowStep): boolean {
  return Boolean(step.label || step.selector || step.text || step.role);
}

function flowEndpoint(step: FlowStep, end: "from" | "to"): TargetInput {
  const selector = end === "from" ? step.fromSelector : step.toSelector;
  const text = end === "from" ? step.fromText : step.toText;
  if (selector) return { selector };
  if (text) return { text };
  throw new Error(`drag 步骤缺少${end === "from" ? "起点" : "终点"}定位`);
}

function flowDialogError(dialog: FlowDialogSummary): Error {
  const text = String(dialog.message ?? "").slice(0, 200);
  return new Error(
    `页面弹出了 ${dialog.type} 弹窗（${text}），后面的步骤会卡住。下一步加一个 dialog 步骤回答它`,
  );
}

function dialogDetail(text: string | undefined, dialog?: FlowDialogSummary): string {
  const base = text ?? "";
  if (!dialog) return base;
  const message = String(dialog.message ?? "").slice(0, 80);
  return `${base}${base ? "，" : ""}打开了 ${dialog.type} 弹窗「${message}」`;
}

function targetOf(step: FlowStep): TargetInput {
  const nth = step.nth === undefined ? {} : { nth: step.nth };
  if (step.selector) return { selector: step.selector, ...nth };
  return {
    ...(step.label ? { label: step.label } : {}),
    ...(step.text ? { text: step.text } : {}),
    ...(step.role ? { role: step.role } : {}),
    ...(step.exact ? { exact: true } : {}),
    ...nth,
  };
}

function summarizeCdpResult(response: unknown): string {
  if (response === undefined || response === null) return "完成";
  if (typeof response === "string" || typeof response === "number" || typeof response === "boolean") {
    return String(response).slice(0, 200);
  }
  const record = response as Record<string, unknown>;
  const evaluated = record["result"];
  if (evaluated && typeof evaluated === "object") {
    const value = (evaluated as Record<string, unknown>)["value"];
    if (value !== undefined) return String(value).slice(0, 200);
  }
  try {
    const text = JSON.stringify(response);
    return text.length > 200 ? `${text.slice(0, 200)}…` : text;
  } catch {
    return "完成";
  }
}

async function settleNavigation(
  host: FlowRunnerHost,
  tab: FlowRunnerTab,
  fromUrl: string,
): Promise<boolean> {
  const started = Date.now();
  let loading = false;
  while (Date.now() - started < 600) {
    if (tab.view.webContents.isDestroyed()) return false;
    if (tab.view.webContents.isLoading() || tab.view.webContents.getURL() !== fromUrl) {
      loading = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  if (!loading) return false;
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (tab.view.webContents.isDestroyed()) return false;
    if (!tab.view.webContents.isLoading()) {
      host.syncTab(tab);
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  host.syncTab(tab);
  return true;
}

function buildScriptActions(
  host: FlowRunnerHost,
  tabId: string,
  tab: FlowRunnerTab,
  runStep: (step: FlowStep) => Promise<FlowStepOutcome>,
): FlowScriptActions {
  const asStep = (input: FlowScriptTarget): FlowStep => {
    if (typeof input === "string") return { action: "click", selector: input };
    return { action: "click", ...input };
  };
  const asTarget = (input: FlowScriptTarget): TargetInput => targetOf(asStep(input));
  return {
    navigate: (url) => runStep({ action: "navigate", url }),
    back: () => runStep({ action: "back" }),
    forward: () => runStep({ action: "forward" }),
    reload: () => runStep({ action: "reload" }),
    url: () => {
      try {
        return tab.view.webContents.getURL();
      } catch {
        return "";
      }
    },
    click: (target) => runStep(asStep(target)),
    fill: (target, value) => runStep({ ...asStep(target), action: "fill", value }),
    type: (target, value, submit) =>
      runStep({ ...asStep(target), action: "type", value, ...(submit ? { submit: true } : {}) }),
    select: (target, option) => runStep({ ...asStep(target), action: "select", option }),
    press: (key) => runStep({ action: "press", key }),
    hover: (target) => runStep({ ...asStep(target), action: "hover" }),
    scroll: (options = {}) =>
      runStep({
        action: "scroll",
        ...(options.target ? asStep(options.target) : {}),
        ...(options.deltaX !== undefined ? { deltaX: options.deltaX } : {}),
        ...(options.deltaY !== undefined ? { deltaY: options.deltaY } : {}),
      }),
    check: (target, desired) =>
      runStep({ ...asStep(target), action: "check", checked: desired }),
    setFiles: (target, paths) =>
      runStep({ ...asStep(target), action: "setFiles", value: paths.join("\n") }),
    drag: (from, to) => {
      const endpoint = (input: FlowScriptTarget, end: "from" | "to") => {
        const target = typeof input === "string" ? { selector: input } : input;
        if (!target.selector && !target.text) throw new Error("drag 的端点要用 selector 或 text 定位");
        return end === "from"
          ? { ...(target.selector ? { fromSelector: target.selector } : {}), ...(target.text ? { fromText: target.text } : {}) }
          : { ...(target.selector ? { toSelector: target.selector } : {}), ...(target.text ? { toText: target.text } : {}) };
      };
      return runStep({ action: "drag", ...endpoint(from, "from"), ...endpoint(to, "to") });
    },
    wait: (condition, expect, timeoutMs, target) =>
      runStep({
        ...(target ? asStep(target) : { action: "wait" }),
        action: "wait",
        condition,
        ...(expect !== undefined ? { expect } : {}),
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      }),
    read: async (target, as) => {
      const outcome = await runStep({ ...asStep(target), action: "read", ...(as ? { as } : {}) });
      return outcome.value ?? "";
    },
    readAttr: async (target, name) => {
      const res = (await host.attributes(tabId, asTarget(target), name ? [name] : undefined)) as {
        secret?: true;
        value?: string;
        text?: string;
        attributes?: Record<string, string | null>;
      };
      if (res.secret) return "[redacted]";
      if (name) return res.attributes?.[name] ?? null;
      return res.value ?? res.text ?? "";
    },
    isVisible: async (target) => {
      const probe = await host.visibility(tabId, asTarget(target));
      return probe.visible === true;
    },
    evaluate: <T = unknown>(expression: string) => host.evaluate<T>(tabId, expression),
    screenshot: (target) =>
      host.screenshot(tabId, target ? { target: asTarget(target) } : undefined),
  };
}

/**
 * Executes a declarative flow step-by-step against one embedded tab.
 *
 * Every action delegates back through `host` (the same primitives the MCP tools
 * expose), so dialog checks, password redaction, and verified typing behave
 * identically across single tool calls, declarative flows, and `script` steps.
 */
export async function runEmbeddedFlow(
  host: FlowRunnerHost,
  tabId: string,
  tab: FlowRunnerTab,
  steps: FlowStep[],
  options: { baseUrl: string; vars: Record<string, string>; timeoutMs: number },
): Promise<FlowRunResult> {
  const started = Date.now();
  const results: FlowStepResult[] = [];
  const vars = { ...options.vars };
  const flowParams = { ...vars };
  const rawCdpSteps: string[] = [];

  const runStepAction = async (step: FlowStep): Promise<FlowStepOutcome> => {
    const target = targetOf(step);
    switch (step.action) {
      case "navigate": {
        const url = resolveFlowUrl(step.url ?? "", options.baseUrl);
        const current = (() => {
          try {
            return tab.view.webContents.getURL();
          } catch {
            return "";
          }
        })();
        if (current === url && !tab.view.webContents.isLoading()) {
          return { detail: `${url}（已在该地址）` };
        }
        const moved = await host.navigate(tabId, url);
        if (moved.cancelled === "beforeunload") {
          throw new Error(
            "导航被页面的 beforeunload 拦下，页面停在原地址。先加一个 dialog 步骤（accept: true 离开）再重试",
          );
        }
        return { detail: url };
      }
      case "fill": {
        const typed = await host.type(tabId, target, step.value ?? "", { clear: true });
        return { detail: typed.secret ? "[redacted]" : step.value };
      }
      case "click": {
        const clicked = await host.click(tabId, target);
        return { detail: dialogDetail(clicked.text, clicked.dialog) };
      }
      case "type": {
        const typed = await host.type(tabId, target, step.value ?? "", {
          clear: false,
          submit: step.submit === true,
        });
        if (typed.dialog) throw flowDialogError(typed.dialog);
        return { detail: typed.secret ? "[redacted]" : step.value };
      }
      case "hover": {
        const hovered = await host.hover(tabId, target);
        if (hovered.dialog) throw flowDialogError(hovered.dialog);
        return { detail: hovered.text };
      }
      case "scroll": {
        const scrolled = await host.scroll(tabId, {
          ...(hasTargetInput(step) ? { target } : {}),
          ...(step.deltaX === undefined ? {} : { deltaX: step.deltaX }),
          ...(step.deltaY === undefined ? {} : { deltaY: step.deltaY }),
        });
        if (scrolled.dialog) throw flowDialogError(scrolled.dialog);
        const delta = scrolled.scrolled;
        return {
          detail: delta
            ? `位移 ${Math.round(delta.x)},${Math.round(delta.y)}${scrolled.moved === false ? "（未移动）" : ""}`
            : scrolled.moved === false
              ? "未移动"
              : undefined,
        };
      }
      case "check": {
        const desired = step.checked !== false;
        const checked = await host.setChecked(tabId, target, desired);
        if (checked.dialog) throw flowDialogError(checked.dialog);
        return {
          detail: `${desired ? "勾选" : "取消勾选"}${checked.changed === false ? "（已是该状态）" : ""}`,
        };
      }
      case "drag": {
        const from = flowEndpoint(step, "from");
        const to = flowEndpoint(step, "to");
        const dragged = await host.drag(tabId, from, to);
        if (dragged.dialog) throw flowDialogError(dragged.dialog);
        if (dragged.dropped === false) {
          throw new Error(`拖拽未被页面接收：${dragged.warning ?? "目标不接受放置"}`);
        }
        if (dragged.droppedAtTarget === false) {
          throw new Error(`拖拽落点偏离终点：${dragged.warning ?? "坐标异常"}`);
        }
        return {
          detail: `${dragged.fromText ?? dragged.fromTag ?? "起点"} → ${dragged.toText ?? dragged.toTag ?? "终点"}${dragged.reordered ? "（已重排）" : ""}`,
        };
      }
      case "setFiles": {
        const paths = flowFilePaths(step.value);
        const uploaded = await host.setFiles(tabId, target, paths);
        if (uploaded.dialog) throw flowDialogError(uploaded.dialog);
        return { detail: `${uploaded.count ?? paths.length} 个文件` };
      }
      case "dialog": {
        if (typeof step.accept !== "boolean") {
          throw new Error("dialog 步骤需要 accept（true 确定 / false 取消）");
        }
        const answered = await host.handleDialog(tabId, {
          accept: step.accept,
          ...(step.value === undefined ? {} : { promptText: step.value }),
        });
        if (!answered.handled) {
          return { detail: answered.note ?? "没有待应答的弹窗" };
        }
        return { detail: `${answered.type ?? "弹窗"}：${step.accept ? "确定" : "取消"}` };
      }
      case "back":
      case "forward": {
        const before = tab.view.webContents.getURL();
        if (step.action === "back") host.back(tabId);
        else host.forward(tabId);
        const landed = await settleNavigation(host, tab, before);
        if (!landed) return { detail: "没有可前进/后退的历史" };
        const after = tab.view.webContents.getURL();
        return { detail: after };
      }
      case "reload": {
        if (step.ignoreCache === true) host.hardReload(tabId);
        else host.reload(tabId);
        await settleNavigation(host, tab, tab.view.webContents.getURL());
        return { detail: step.ignoreCache === true ? "刷新（清空缓存）" : "刷新" };
      }
      case "select": {
        const selected = await tab.cdp.evaluate<{
          ok: boolean;
          reason?: string;
          available?: string[];
          text?: string;
        }>(buildSelectExpression(target, step.option ?? ""));
        if (!selected.ok) {
          const hint = selected.available?.length
            ? `（可选：${selected.available.join(" / ")}）`
            : "";
          throw new Error(`无法选择「${step.option}」：${selected.reason ?? "unknown"}${hint}`);
        }
        return { detail: selected.text };
      }
      case "press": {
        const key = (step.key ?? "").trim();
        if (key.includes("+")) {
          const pressed = await host.pressKeys(tabId, key);
          if (pressed.dialog) throw flowDialogError(pressed.dialog);
          return { detail: key };
        }
        await tab.cdp.pressNamedKey(key);
        return { detail: key };
      }
      case "login": {
        const filled = await host.fillLogin(tabId);
        if (!filled.ok) throw new Error(`无法填充登录：${filled.reason ?? "unknown"}`);
        return { detail: describeLoginOutcome(filled.submitted, filled.missingFields) };
      }
      case "wait": {
        const remaining = Math.max(200, options.timeoutMs - (Date.now() - started));
        const stepBudget = step.timeoutMs ?? 5000;
        const outcome = await host.wait(tabId, {
          condition: step.condition ?? "visible",
          ...(step.condition === "text" || step.condition === "url" ? {} : { target }),
          ...(step.expect ? { text: step.expect } : {}),
          ...(step.status === undefined ? {} : { status: step.status }),
          timeoutMs: Math.min(stepBudget, remaining),
        });
        if (!outcome.ok && !step.optional) {
          if (remaining < stepBudget) {
            throw new FlowBudgetExhaustedError();
          }
          throw new Error(`等待超时：${outcome.reason ?? "unknown"}`);
        }
        return { detail: outcome.ok ? `等了 ${outcome.waitedMs}ms` : "超时，按可选项继续" };
      }
      case "read": {
        const read = await tab.cdp.evaluate<{
          ok: boolean;
          reason?: string;
          value?: string;
        }>(buildReadExpression(target));
        if (!read.ok) throw new Error(`无法读取：${read.reason ?? "unknown"}`);
        if (step.as) vars[step.as] = read.value ?? "";
        return {
          detail: step.as ? `${step.as} = ${read.value}` : read.value,
          value: read.value ?? "",
        };
      }
      case "readAttr": {
        const names = (step.value ?? "")
          .split(",")
          .map((name) => name.trim())
          .filter(Boolean);
        const read = (await host.attributes(
          tabId,
          target,
          names.length > 0 ? names : undefined,
        )) as {
          ok: boolean;
          selector?: string;
          value?: string;
          text?: string;
          secret?: true;
          attributes?: Record<string, string | null>;
        };
        const value = read.secret
          ? "[redacted]"
          : names.length > 0
            ? JSON.stringify(read.attributes ?? {})
            : (read.value ?? read.text ?? "");
        if (step.as) vars[step.as] = value;
        return { detail: step.as ? `${step.as} = ${value}` : value, value };
      }
      case "readConsole": {
        const activity = await host.readPageActivity(tabId);
        const value = JSON.stringify({
          url: activity.url,
          title: activity.title,
          logs: activity.logs.slice(-100),
          requests: activity.recent.slice(0, 50),
          inflight: activity.inflight,
          dropped: activity.dropped,
        });
        if (step.as) vars[step.as] = value;
        const failed = activity.logs.filter((line) => line.level === "error").length;
        return {
          detail: [
            `${activity.logs.length} 行日志`,
            failed > 0 ? `${failed} 条报错` : undefined,
            `${activity.recent.length} 条请求`,
            step.as ? `→ ${step.as}` : undefined,
          ]
            .filter(Boolean)
            .join("，"),
          value,
        };
      }
      case "readRequests": {
        const read = await host.readRequests(tabId, {
          ...(step.value?.trim() ? { url: step.value.trim() } : {}),
          ...(step.status === undefined ? {} : { status: step.status }),
        });
        const value = JSON.stringify(read);
        if (step.as) vars[step.as] = value;
        return {
          detail: `${read.requests.length} 条请求${step.as ? ` → ${step.as}` : ""}`,
          value,
        };
      }
      case "snapshot": {
        const snapshot = await host.snapshotDom(tabId);
        const value = JSON.stringify(snapshot);
        if (step.as) vars[step.as] = value;
        return {
          detail: `${snapshot.nodes.length} 个可见元素${snapshot.truncated ? "（已截断）" : ""}${step.as ? ` → ${step.as}` : ""}`,
          value,
        };
      }
      case "screenshot": {
        const shot = await host.screenshot(tabId, {
          ...(hasTargetInput(step) ? { target } : {}),
          ...(step.timeoutMs === undefined ? {} : { timeoutMs: step.timeoutMs }),
        });
        if (step.as) vars[step.as] = shot.path;
        return { detail: shot.path, value: shot.path };
      }
      case "evaluate": {
        const outcome = await host.evaluate<unknown>(tabId, step.value ?? "", {
          ...(step.timeoutMs === undefined ? {} : { timeoutMs: step.timeoutMs }),
        });
        const value = flowScriptValueToString(outcome);
        if (step.as) vars[step.as] = value;
        return {
          detail: `${step.as ? `${step.as} = ` : ""}${value.slice(0, 200)}`,
          value,
        };
      }
      case "viewport": {
        const size =
          step.width !== undefined && step.height !== undefined
            ? { width: step.width, height: step.height }
            : null;
        host.setViewport(tabId, size);
        return { detail: size ? `${size.width}×${size.height}` : "恢复自适应" };
      }
      case "device": {
        const name = step.value?.trim() ?? "";
        const preset = name ? DEVICE_PRESETS.find((device) => device.name === name) : undefined;
        if (name && !preset) {
          throw new Error(
            `不认识的设备 ${name}；可选 ${DEVICE_PRESETS.map((device) => device.name).join(" / ")}`,
          );
        }
        const applied = await host.setDevice(tabId, preset ?? null);
        return { detail: applied ? `设备 ${applied.name}` : "清除设备" };
      }
      case "emulation": {
        const raw = step.value?.trim() ?? "";
        if (!raw) throw new Error("emulation 步骤需要 value（环境 JSON）");
        let parsed: {
          timezone?: string | null;
          mediaType?: string | null;
          offline?: boolean | null;
          geolocation?: { latitude: number; longitude: number; accuracy?: number } | null;
        };
        try {
          parsed = JSON.parse(raw) as typeof parsed;
        } catch {
          throw new Error(`emulation 的 value 不是合法 JSON：${raw.slice(0, 80)}`);
        }
        const applied = await host.setEmulation(tabId, parsed);
        return { detail: JSON.stringify(applied) };
      }
      case "script": {
        const remaining = Math.max(200, options.timeoutMs - (Date.now() - started));
        const budget = Math.min(step.timeoutMs ?? remaining, remaining);
        const outcome = await runFlowScript({
          script: step.value ?? "",
          vars,
          params: flowParams,
          budgetMs: budget,
          actions: buildScriptActions(host, tabId, tab, runStepAction),
        });
        const value = flowScriptValueToString(outcome.value);
        if (step.as) vars[step.as] = value;
        const parts: string[] = [];
        if (outcome.logs.length > 0) {
          parts.push(`console ${outcome.logs.length} 行`);
        }
        if (step.as) parts.push(`${step.as} = ${value.slice(0, 120)}`);
        return { detail: parts.length > 0 ? parts.join("；") : undefined, value };
      }
      case "cdp": {
        const method = (step.method ?? "").trim();
        const verdict = checkCdpCommand(method, {
          gatedAllowed: host.flowCdpExtended(),
        });
        if (!verdict.ok) throw new Error(verdict.reason);
        const response = await tab.cdp.send<unknown>(method, step.params ?? {}, {
          timeoutMs: step.timeoutMs ?? 30_000,
        });
        rawCdpSteps.push(method);
        return { detail: `${method} ${summarizeCdpResult(response)}` };
      }
      default:
        throw new Error(`不认识的动作 ${String(step.action)}`);
    }
  };

  for (let index = 0; index < steps.length; index += 1) {
    if (Date.now() - started > options.timeoutMs) {
      return {
        ok: false,
        failedAt: index,
        reason: `流程超过 ${Math.round(options.timeoutMs / 1000)} 秒仍未跑完`,
        steps: results,
      };
    }
    const raw = steps[index] as FlowStep;
    const label = `第 ${index + 1} 步（${raw.action}）`;
    if (tab.dialog && tab.dialog.blocksPage !== false && raw.action !== "dialog") {
      return {
        ok: false,
        failedAt: index,
        reason: `${label}：上一步打开了 ${tab.dialog.type} 弹窗「${String(tab.dialog.message ?? "").slice(0, 120)}」，页面正阻塞着，这一步执行不了。在它前面加一个 dialog 步骤回答弹窗`,
        steps: results,
      };
    }
    let step: FlowStep;
    try {
      step = interpolateStep(raw, vars);
    } catch (error) {
      return {
        ok: false,
        failedAt: index,
        reason: `${label}：${(error as Error).message}`,
        steps: results,
      };
    }

    try {
      const outcome = await runStepAction(step);
      host.syncTab(tab);
      results.push({
        index,
        action: step.action,
        ok: true,
        ...(outcome.detail ? { detail: outcome.detail } : {}),
      });
    } catch (error) {
      if (step.optional) {
        results.push({
          index,
          action: step.action,
          ok: false,
          optional: true,
          detail: (error as Error).message,
        });
        continue;
      }
      if (error instanceof FlowBudgetExhaustedError) {
        return {
          ok: false,
          failedAt: index,
          reason: `流程超过 ${Math.round(options.timeoutMs / 1000)} 秒仍未跑完`,
          steps: results,
          vars,
        };
      }
      return {
        ok: false,
        failedAt: index,
        reason: `${label}失败：${(error as Error).message}`,
        steps: [
          ...results,
          { index, action: step.action, ok: false, detail: (error as Error).message },
        ],
        vars,
      };
    }
  }
  host.emitState();
  return {
    ok: true,
    steps: results,
    vars,
    ...(rawCdpSteps.length > 0 ? { rawCdp: rawCdpSteps } : {}),
    ...(rawCdpSteps.length > 2
      ? {
          note: `这一趟用了 ${rawCdpSteps.length} 次原始 CDP 命令。超过两次通常说明缺一个封装动作，把常见用法做成动作会稳得多`,
        }
      : {}),
  };
}
