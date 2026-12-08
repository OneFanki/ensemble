import { FLOW_TEXT_FIELDS, type FlowParam, type FlowStep, type StepSummary } from "./model";

export const VARIABLE_REFERENCE = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

/** Replaces `{{name}}` with values. Unknown names are an error, not an empty string. */
export function interpolate(template: string, vars: Record<string, string>): string {
  return template.replace(VARIABLE_REFERENCE, (_match, name: string) => {
    const value = vars[name];
    if (value === undefined) throw new Error(`流程里引用了未定义的变量：${name}`);
    return value;
  });
}

/**
 * Whether a step's `value` is a template at all.
 *
 * A `script` step's body is JavaScript that already receives `vars` and `params`
 * as objects, so `{{…}}` in it is a block statement, not a placeholder.
 * Substituting there would rewrite the program.
 */
export function payloadIsTemplate(step: FlowStep): boolean {
  return step.action !== "script";
}

/** Runs interpolation over every string field of a step. */
export function interpolateStep(step: FlowStep, vars: Record<string, string>): FlowStep {
  const out: FlowStep = { ...step };
  for (const key of FLOW_TEXT_FIELDS) {
    if (key === "value" && !payloadIsTemplate(step)) continue;
    const current = out[key];
    if (typeof current === "string") out[key] = interpolate(current, vars);
  }
  return out;
}

/**
 * Resolves a flow step's address against the flow's site.
 *
 * 站点往往不装在域名根上（baseUrl 带路径，例如 `…/app`），而步骤写的是
 * 「站点内的位置」，所以 `/` 开头的路径按站点根拼接：`/list` + `…/app`
 * 落在 `…/app/list`，而不是 `new URL` 标准语义给出的 `…/list`。不以 `/`
 * 开头的相对段按 URL 常规解析（相对 base 的目录，`../` 可上溯），绝对
 * 地址原样。
 */
export function resolveFlowUrl(url: string, baseUrl: string): string {
  const target = url.trim();
  if (/^https?:\/\//i.test(target)) return target;
  try {
    if (target.startsWith("/")) {
      const base = new URL(baseUrl);
      const prefix = base.pathname.replace(/\/+$/, "");
      // `new URL` 顺手把拼接结果里的 `.`/`..` 规范化掉，上溯不会逃出语义。
      return new URL(`${base.origin}${prefix}${target}`).toString();
    }
    return new URL(target, baseUrl).toString();
  } catch {
    throw new Error(`无法解析地址：${url}`);
  }
}

/**
 * One line describing what a login step did, so the caller knows what to
 * expect next: a redirect (submitted) or a button still to click.
 */
export function describeLoginOutcome(submitted?: boolean, missingFields?: string[]): string {
  if (missingFields?.length) {
    return `已填入账号密码，缺少字段：${missingFields.join("、")}`;
  }
  return submitted
    ? "已填入并提交，等待跳转"
    : "已填入；站点未开自动提交，需自行点击提交或开 update_site 的 autoSubmit";
}

/** Files given to `setFiles`: absolute paths, one per line, blanks dropped. */
export function flowFilePaths(value: string | undefined): string[] {
  return (value ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/** Values a run starts with: declared defaults, overridden by the caller. */
export function resolveParams(
  params: FlowParam[],
  provided: Record<string, string> = {},
): { values: Record<string, string>; secretNames: string[] } {
  const declared = new Set(params.map((param) => param.name));
  const unknown = Object.keys(provided).filter((name) => !declared.has(name));
  if (unknown.length > 0) {
    // A typo in a parameter name would otherwise silently fall back to its
    // default, which is exactly the kind of quiet wrongness this file avoids.
    throw new Error(`未声明的参数：${unknown.join("、")}`);
  }
  const values: Record<string, string> = {};
  const missing: string[] = [];
  for (const param of params) {
    const value = provided[param.name] ?? param.default ?? "";
    if (value === "" && param.required) missing.push(param.label || param.name);
    values[param.name] = value;
  }
  if (missing.length > 0) throw new Error(`缺少参数：${missing.join("、")}`);
  return {
    values,
    secretNames: params.filter((param) => param.secret).map((param) => param.name),
  };
}

export function summarizeStep(step: FlowStep): StepSummary {
  const target =
    step.label ?? step.text ?? step.selector ?? step.role ?? step.url ?? step.key ?? "";
  switch (step.action) {
    case "navigate":
      return { action: step.action, target: step.url ?? "" };
    case "fill":
      return { action: step.action, target, detail: step.value };
    case "type":
      return { action: step.action, target, detail: step.value };
    case "select":
      return { action: step.action, target, detail: step.option };
    case "click":
      return { action: step.action, target };
    case "hover":
      return { action: step.action, target };
    case "scroll": {
      const parts = [
        step.deltaX ? `横向 ${step.deltaX}` : undefined,
        step.deltaY ? `纵向 ${step.deltaY}` : undefined,
      ].filter(Boolean);
      return { action: step.action, target, detail: parts.join(" ") || undefined };
    }
    case "check":
      return {
        action: step.action,
        target,
        detail: step.checked === false ? "取消勾选" : "勾选",
      };
    case "drag": {
      const from = step.fromText ?? step.fromSelector ?? "";
      const to = step.toText ?? step.toSelector ?? "";
      return { action: step.action, target: from, detail: to ? `→ ${to}` : undefined };
    }
    case "setFiles": {
      const count = flowFilePaths(step.value).length;
      return {
        action: step.action,
        target,
        detail: count > 0 ? `${count} 个文件` : undefined,
      };
    }
    case "dialog":
      return {
        action: step.action,
        target: "",
        detail: step.accept ? "确定" : "取消",
      };
    case "back":
      return { action: step.action, target: "" };
    case "forward":
      return { action: step.action, target: "" };
    case "reload":
      return {
        action: step.action,
        target: "",
        detail: step.ignoreCache ? "清空缓存" : undefined,
      };
    case "press":
      return { action: step.action, target: step.key ?? "" };
    case "login":
      return { action: step.action, target: "" };
    case "wait":
      return {
        action: step.action,
        target,
        detail: step.expect ?? step.condition,
      };
    case "read":
      // The arrow matters: the value leaves the page and lands in a variable,
      // and a bare name beside "read" looks like the variable is the source.
      return { action: step.action, target, detail: step.as ? `→ ${step.as}` : undefined };
    case "readAttr": {
      const names = step.value?.trim();
      const into = step.as ? `→ ${step.as}` : "";
      return {
        action: step.action,
        target,
        detail: [names || "文字与值", into].filter(Boolean).join(" ") || undefined,
      };
    }
    case "readConsole":
      return { action: step.action, target: "", detail: step.as ? `→ ${step.as}` : undefined };
    case "readRequests":
      return {
        action: step.action,
        target: step.value ?? "",
        detail: step.as ? `→ ${step.as}` : undefined,
      };
    case "snapshot":
      return { action: step.action, target: "", detail: step.as ? `→ ${step.as}` : undefined };
    case "screenshot":
      return { action: step.action, target, detail: step.as ? `→ ${step.as}` : undefined };
    case "evaluate":
      return {
        action: step.action,
        target: "",
        detail: step.as ? `→ ${step.as}` : (step.value ?? "").slice(0, 40),
      };
    case "viewport":
      return {
        action: step.action,
        target: "",
        detail:
          step.width !== undefined && step.height !== undefined
            ? `${step.width}×${step.height}`
            : "恢复自适应",
      };
    case "device":
      return { action: step.action, target: "", detail: step.value?.trim() || "清除设备" };
    case "emulation":
      return { action: step.action, target: "", detail: step.value };
    case "cdp":
      return { action: step.action, target: step.method ?? "", detail: "原始 CDP" };
    case "script": {
      // 摘要只回答「这是多大的编排、结果落在哪」；脚本本体在编辑器里看。
      const lines = step.value ? step.value.trim().split("\n").length : 0;
      return {
        action: step.action,
        target: "",
        detail:
          [lines > 0 ? `${lines} 行脚本` : undefined, step.as ? `→ ${step.as}` : undefined]
            .filter(Boolean)
            .join(" ") || undefined,
      };
    }
    default:
      return { action: step.action, target };
  }
}
