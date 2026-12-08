import { DEVICE_PRESETS, VIEWPORT_MAX_HEIGHT, VIEWPORT_MAX_WIDTH } from "../embedded";
import { flowFilePaths, payloadIsTemplate, VARIABLE_REFERENCE } from "./helpers";
import {
  FLOW_KEYS,
  FLOW_SCRIPT_MAX_CHARS,
  FLOW_TEXT_FIELDS,
  type FlowAction,
  type FlowParam,
  type FlowStep,
  isValidPressKey,
} from "./model";

const VARIABLE = /^\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}$/;

/** The fields a read-family step stores its result under must be a variable name. */
const READS_INTO_VARIABLE: readonly FlowAction[] = [
  "read",
  "readAttr",
  "readConsole",
  "readRequests",
  "snapshot",
];

const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Checks one step in isolation.
 *
 * Every message names the field that is missing rather than saying "invalid
 * step", because these strings end up in front of an AI that has to fix them.
 */
export function validateStep(step: FlowStep, index: number): string[] {
  const problems: string[] = [];
  const at = `第 ${index + 1} 步`;
  const hasTarget = Boolean(step.label || step.selector || step.text || step.role);
  const hasFrom = Boolean(step.fromSelector || step.fromText);
  const hasTo = Boolean(step.toSelector || step.toText);
  switch (step.action) {
    case "navigate":
      if (!step.url?.trim()) problems.push(`${at}（navigate）需要 url`);
      break;
    case "fill":
      if (!step.label && !step.selector) problems.push(`${at}（fill）需要 label 或 selector`);
      if (step.value === undefined) problems.push(`${at}（fill）需要 value`);
      break;
    case "type":
      // 逐字输入与 fill 的目标规则相同，区别在清空与否：fill 整段替换，
      // type 接着已有内容打，用于触发输入框的逐键联想与校验。
      if (!step.label && !step.selector) problems.push(`${at}（type）需要 label 或 selector`);
      if (step.value === undefined) problems.push(`${at}（type）需要 value`);
      break;
    case "click":
      if (!hasTarget) problems.push(`${at}（click）需要 label、text、selector 或 role`);
      break;
    case "hover":
      if (!hasTarget) problems.push(`${at}（hover）需要 label、text、selector 或 role`);
      break;
    case "check":
      if (!hasTarget) problems.push(`${at}（check）需要 label、text、selector 或 role`);
      break;
    case "scroll": {
      const dx = step.deltaX ?? 0;
      const dy = step.deltaY ?? 0;
      if (dx === 0 && dy === 0) {
        problems.push(`${at}（scroll）需要 deltaX 或 deltaY，且至少一个不为 0`);
      }
      break;
    }
    case "drag":
      if (!hasFrom) problems.push(`${at}（drag）需要 fromSelector 或 fromText（起点）`);
      if (!hasTo) problems.push(`${at}（drag）需要 toSelector 或 toText（终点）`);
      break;
    case "setFiles": {
      if (!step.label && !step.selector) problems.push(`${at}（setFiles）需要 label 或 selector`);
      if (flowFilePaths(step.value).length === 0) {
        problems.push(`${at}（setFiles）需要 value（文件绝对路径，一行一个）`);
      }
      break;
    }
    case "dialog":
      if (typeof step.accept !== "boolean") {
        problems.push(`${at}（dialog）需要 accept（true 确定 / false 取消）`);
      }
      break;
    case "select":
      if (!step.label && !step.selector) problems.push(`${at}（select）需要 label 或 selector`);
      if (!step.option?.trim()) problems.push(`${at}（select）需要 option`);
      break;
    case "press":
      // 空格键 trim 之后就是空串，所以「有没有给」要按原值判，不能按 trim 后的判。
      if (!step.key) problems.push(`${at}（press）需要 key`);
      else if (!isValidPressKey(step.key))
        problems.push(
          `${at}（press）不支持按键 ${step.key}；单个按键用 ${FLOW_KEYS.join(" / ")}，组合键写成 Control+a`,
        );
      break;
    case "login":
    case "back":
    case "forward":
      break;
    case "reload":
      break;
    case "wait":
      if (!step.condition) problems.push(`${at}（wait）需要 condition`);
      if (
        step.condition === "text" ||
        step.condition === "url" ||
        step.condition === "value" ||
        step.condition === "response"
      ) {
        if (!step.expect?.trim()) problems.push(`${at}（wait ${step.condition}）需要 expect`);
      }
      if (
        step.condition === "visible" ||
        step.condition === "hidden" ||
        step.condition === "value"
      ) {
        if (!hasTarget)
          problems.push(`${at}（wait ${step.condition}）需要 label、text 或 selector`);
      }
      if (step.status !== undefined) {
        if (!Number.isInteger(step.status) || step.status < 100 || step.status > 599) {
          problems.push(`${at}（wait response）的 status 要是 100–599 的整数`);
        }
      }
      break;
    case "read":
      // `text` is allowed here but not on `fill`: reading a paragraph or a
      // heading by the words on it is how a person would describe it, while
      // typing into "the element whose text is X" has no sensible meaning.
      if (!hasTarget) problems.push(`${at}（read）需要 label、text、selector 或 role`);
      if (!step.as?.trim()) problems.push(`${at}（read）需要 as（变量名）`);
      else if (!VARIABLE_NAME.test(step.as))
        problems.push(`${at}（read）的 as 只能是字母、数字与下划线，且不能以数字开头`);
      break;
    case "readAttr":
      if (!hasTarget) problems.push(`${at}（readAttr）需要 label、text、selector 或 role`);
      if (!step.as?.trim()) problems.push(`${at}（readAttr）需要 as（变量名）`);
      break;
    case "readConsole":
      if (!step.as?.trim()) problems.push(`${at}（readConsole）需要 as（变量名）`);
      break;
    case "readRequests":
      if (!step.as?.trim()) problems.push(`${at}（readRequests）需要 as（变量名）`);
      break;
    case "snapshot":
      if (!step.as?.trim()) problems.push(`${at}（snapshot）需要 as（变量名）`);
      break;
    case "screenshot":
      // 截图本身不改页面数据，`as` 存的是落盘路径；不给也照样截，只是拿不到路径。
      break;
    case "evaluate":
      if (!step.value?.trim()) problems.push(`${at}（evaluate）需要 value（页面内表达式）`);
      break;
    case "viewport": {
      const hasWidth = step.width !== undefined;
      const hasHeight = step.height !== undefined;
      if (hasWidth !== hasHeight) {
        problems.push(`${at}（viewport）的 width 与 height 要成对给；都不给表示恢复自适应`);
      } else if (hasWidth && hasHeight) {
        if (
          !Number.isInteger(step.width) ||
          !Number.isInteger(step.height) ||
          (step.width as number) < 320 ||
          (step.height as number) < 320 ||
          (step.width as number) > VIEWPORT_MAX_WIDTH ||
          (step.height as number) > VIEWPORT_MAX_HEIGHT
        ) {
          problems.push(
            `${at}（viewport）分辨率要是整数：width 320–${VIEWPORT_MAX_WIDTH}，height 320–${VIEWPORT_MAX_HEIGHT}`,
          );
        }
      }
      break;
    }
    case "device": {
      const name = step.value?.trim() ?? "";
      if (name && !DEVICE_PRESETS.some((device) => device.name === name)) {
        problems.push(
          `${at}（device）不认识的设备 ${name}；可选 ${DEVICE_PRESETS.map((d) => d.name).join(" / ")}，留空表示清除`,
        );
      }
      break;
    }
    case "emulation": {
      const raw = step.value?.trim() ?? "";
      if (!raw) {
        problems.push(`${at}（emulation）需要 value（环境 JSON，例如 {"timezone":"Asia/Tokyo"}）`);
        break;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        problems.push(`${at}（emulation）的 value 不是合法 JSON`);
        break;
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        problems.push(`${at}（emulation）的 value 要是一个 JSON 对象`);
        break;
      }
      const keys = Object.keys(parsed as Record<string, unknown>);
      const allowed = ["timezone", "mediaType", "offline", "geolocation"];
      if (keys.length === 0) problems.push(`${at}（emulation）至少要给一项`);
      else {
        const unknown = keys.filter((key) => !allowed.includes(key));
        if (unknown.length > 0) {
          problems.push(
            `${at}（emulation）不认识的键：${unknown.join("、")}；可用 ${allowed.join(" / ")}`,
          );
        }
      }
      break;
    }
    case "cdp":
      // The tier is deliberately not checked here: save-time validation would
      // pass for a flow that the current setting cannot run, which is worse than
      // failing at run time with the reason.
      if (!step.method?.trim()) problems.push(`${at}（cdp）需要 method（CDP 命令名）`);
      else if (!/^[A-Z][A-Za-z]+\.[A-Za-z]+$/.test(step.method.trim()))
        problems.push(`${at}（cdp）的 method 要写成 域.方法，例如 DOM.setFileInputFiles`);
      break;
    case "script":
      // 语法在运行时才编译（报错带行号）；这里只挡空脚本与超长脚本。
      if (!step.value?.trim()) problems.push(`${at}（script）需要 value（脚本内容）`);
      else if (step.value.length > FLOW_SCRIPT_MAX_CHARS)
        problems.push(
          `${at}（script）的 value 超过 ${FLOW_SCRIPT_MAX_CHARS} 字符（当前 ${step.value.length}）`,
        );
      break;
    default:
      problems.push(`${at} 的动作 ${String(step.action)} 不认识`);
  }

  // `as` 的格式对所有写入变量的动作统一检查，省得每个 case 各写一遍。
  if (READS_INTO_VARIABLE.includes(step.action) || step.action === "script") {
    if (step.as && !VARIABLE_NAME.test(step.as)) {
      problems.push(`${at}（${step.action}）的 as 只能是字母、数字与下划线，且不能以数字开头`);
    }
  }
  return problems;
}

/**
 * Validates the whole definition.
 *
 * Variables are collected in order as steps define them, so a `{{value}}` may
 * only refer to a parameter or to something an earlier `read` captured. Catching
 * this at save time is the difference between a clear message now and a run that
 * fails halfway after touching the page.
 */
export function validateFlow(input: { params: FlowParam[]; steps: FlowStep[] }): string[] {
  const problems: string[] = [];
  if (input.steps.length === 0) problems.push("流程至少要有一步");

  const known = new Set<string>();
  for (const param of input.params) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(param.name)) {
      problems.push(`参数名 ${param.name} 只能是字母、数字与下划线`);
      continue;
    }
    if (known.has(param.name)) problems.push(`参数名 ${param.name} 重复`);
    known.add(param.name);
  }

  input.steps.forEach((step, index) => {
    problems.push(...validateStep(step, index));
    const referenced = FLOW_TEXT_FIELDS.filter((key) => key !== "value" || payloadIsTemplate(step))
      .flatMap((key) => {
        const value = step[key];
        return typeof value === "string" ? [value] : [];
      })
      .flatMap((value) => [...value.matchAll(VARIABLE_REFERENCE)])
      .map((match) => match[1] as string);
    for (const name of referenced) {
      if (!known.has(name)) {
        problems.push(`第 ${index + 1} 步引用了未定义的变量 {{${name}}}`);
      }
    }
    if ((step.action === "read" || step.action === "script") && step.as) {
      if (!VARIABLE.test(`{{${step.as}}}`) && !VARIABLE_NAME.test(step.as)) {
        problems.push(`第 ${index + 1} 步的变量名 ${step.as} 不合法`);
      }
      known.add(step.as);
    }
    if (READS_INTO_VARIABLE.includes(step.action) && step.as) known.add(step.as);
    if (step.action === "screenshot" || step.action === "evaluate") {
      if (step.as) known.add(step.as);
    }
  });
  return problems;
}
