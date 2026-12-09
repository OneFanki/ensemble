import {
  buildFindByLocatorExpression,
  type LocatorMatches,
  type TargetInput,
} from "@core/cdp/inspect";
import type { FlowStep } from "@shared/flows";
import type { FlowRunnerHost, FlowRunnerTab } from "./flow-runner";
import type { FlowScriptActions, FlowScriptTarget } from "./flow-script";

export interface FlowStepOutcome {
  detail?: string;
  value?: string;
}

export function buildTargetFromStep(step: FlowStep): TargetInput {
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

function toTargetInput(input: FlowScriptTarget): TargetInput {
  if (typeof input === "string") return { selector: input };
  return {
    ...(input.selector ? { selector: input.selector } : {}),
    ...(input.label ? { label: input.label } : {}),
    ...(input.text ? { text: input.text } : {}),
    ...(input.role ? { role: input.role } : {}),
    ...(input.exact ? { exact: true } : {}),
    ...(input.hasText !== undefined ? { hasText: input.hasText } : {}),
    ...(input.hasNotText !== undefined ? { hasNotText: input.hasNotText } : {}),
    ...(input.visible !== undefined ? { visible: input.visible } : {}),
    ...(input.nth !== undefined ? { nth: input.nth } : {}),
  };
}

function toStepStub(input: FlowScriptTarget): FlowStep {
  if (typeof input === "string") return { action: "click", selector: input };
  return {
    action: "click",
    ...(input.selector ? { selector: input.selector } : {}),
    ...(input.label ? { label: input.label } : {}),
    ...(input.text ? { text: input.text } : {}),
    ...(input.role ? { role: input.role } : {}),
    ...(input.exact ? { exact: true } : {}),
    ...(input.nth !== undefined ? { nth: input.nth } : {}),
  };
}

export function buildFlowScriptActions(
  host: FlowRunnerHost,
  tabId: string,
  tab: FlowRunnerTab,
  runStep: (step: FlowStep, targetOverride?: TargetInput) => Promise<FlowStepOutcome>,
): FlowScriptActions {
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
    click: (target) => runStep(toStepStub(target), toTargetInput(target)),
    fill: (target, value) =>
      runStep({ ...toStepStub(target), action: "fill", value }, toTargetInput(target)),
    type: (target, value, submit) =>
      runStep(
        { ...toStepStub(target), action: "type", value, ...(submit ? { submit: true } : {}) },
        toTargetInput(target),
      ),
    select: (target, option) =>
      runStep({ ...toStepStub(target), action: "select", option }, toTargetInput(target)),
    press: (key) => runStep({ action: "press", key }),
    hover: (target) => runStep({ ...toStepStub(target), action: "hover" }, toTargetInput(target)),
    scroll: (options = {}) =>
      runStep(
        {
          action: "scroll",
          ...(options.target ? toStepStub(options.target) : {}),
          ...(options.deltaX !== undefined ? { deltaX: options.deltaX } : {}),
          ...(options.deltaY !== undefined ? { deltaY: options.deltaY } : {}),
        },
        options.target ? toTargetInput(options.target) : undefined,
      ),
    check: (target, desired) =>
      runStep({ ...toStepStub(target), action: "check", checked: desired }, toTargetInput(target)),
    setFiles: (target, paths) =>
      runStep(
        { ...toStepStub(target), action: "setFiles", value: paths.join("\n") },
        toTargetInput(target),
      ),
    drag: (from, to) => {
      const endpoint = (input: FlowScriptTarget, end: "from" | "to") => {
        const target = typeof input === "string" ? { selector: input } : input;
        if (!target.selector && !target.text) {
          throw new Error("drag 的端点要用 selector 或 text 定位");
        }
        return end === "from"
          ? {
              ...(target.selector ? { fromSelector: target.selector } : {}),
              ...(target.text ? { fromText: target.text } : {}),
            }
          : {
              ...(target.selector ? { toSelector: target.selector } : {}),
              ...(target.text ? { toText: target.text } : {}),
            };
      };
      return runStep({ action: "drag", ...endpoint(from, "from"), ...endpoint(to, "to") });
    },
    wait: (condition, expect, timeoutMs, target) =>
      runStep(
        {
          ...(target ? toStepStub(target) : { action: "wait" }),
          action: "wait",
          condition,
          ...(expect !== undefined ? { expect } : {}),
          ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        },
        target ? toTargetInput(target) : undefined,
      ),
    read: async (target, as) => {
      const outcome = await runStep(
        { ...toStepStub(target), action: "read", ...(as ? { as } : {}) },
        toTargetInput(target),
      );
      return outcome.value ?? "";
    },
    readAttr: async (target, name) => {
      const res = (await host.attributes(
        tabId,
        toTargetInput(target),
        name ? [name] : undefined,
      )) as {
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
      const probe = await host.visibility(tabId, toTargetInput(target));
      return probe.visible === true;
    },
    count: async (target) => {
      const resolved = toTargetInput(target);
      const found = await tab.cdp.evaluate<LocatorMatches>(
        buildFindByLocatorExpression(resolved, { first: true }),
      );
      if (found.reason === "invalid-selector") {
        throw new Error(
          `无效的选择器：${typeof resolved === "string" ? resolved : (resolved.selector ?? "")}`,
        );
      }
      return found.count ?? 0;
    },
    elementState: async (target) => {
      if (!host.elementInfo) return null;
      try {
        const info = (await host.elementInfo(tabId, toTargetInput(target))) as {
          state?: {
            visible?: boolean;
            enabled?: boolean;
            checked?: boolean;
            editable?: boolean;
          };
        };
        if (!info?.state) return null;
        return {
          visible: info.state.visible === true,
          enabled: info.state.enabled !== false,
          ...(info.state.checked !== undefined ? { checked: info.state.checked } : {}),
          ...(info.state.editable !== undefined ? { editable: info.state.editable } : {}),
        };
      } catch {
        return null;
      }
    },
    evaluate: <T = unknown>(expression: string) => host.evaluate<T>(tabId, expression),
    screenshot: (target) =>
      host.screenshot(tabId, target ? { target: toTargetInput(target) } : undefined),
  };
}
