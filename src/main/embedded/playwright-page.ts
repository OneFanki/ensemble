/**
 * Lightweight Playwright-compatible `page` and `locator` facade for Ensemble's
 * script runtime (`flow-script.ts` and MCP `run_browser_script`).
 *
 * ## Capability scope
 *
 * This is a single-tab, guarded Playwright-style subset mapped onto Ensemble's
 * CDP primitives — NOT an embedded `playwright-core` runtime. It supports
 * standard locators (`locator`, `getByRole`, `getByLabel`, `getByText`,
 * `getByPlaceholder`, `getByTestId`, CSS descendant `.locator(...)`,
 * `.filter({ hasText, hasNotText, visible })`, `.first/.last/.nth`), common
 * actions, and web-first retrying `expect(...)` matchers while staying inside
 * Ensemble's origin gate, password redaction, and timeout budget.
 */
import type { FlowTarget, WaitCondition } from "@shared/flows";

export { createPlaywrightExpect, type PlaywrightExpectOptions } from "./playwright-expect";

export interface PlaywrightTarget extends FlowTarget {
  hasText?: string;
  hasNotText?: string;
  visible?: boolean;
}

export interface PlaywrightElementState {
  visible: boolean;
  enabled: boolean;
  checked?: boolean;
  editable?: boolean;
}

export interface PlaywrightBackend {
  navigate(url: string): Promise<unknown>;
  back?(): Promise<unknown>;
  forward?(): Promise<unknown>;
  reload?(): Promise<unknown>;
  url?(): string;
  click(target: PlaywrightTarget | string): Promise<unknown>;
  fill(target: PlaywrightTarget | string, value: string): Promise<unknown>;
  type?(target: PlaywrightTarget | string, value: string, submit?: boolean): Promise<unknown>;
  select(target: PlaywrightTarget | string, option: string): Promise<unknown>;
  press(key: string): Promise<unknown>;
  hover(target: PlaywrightTarget | string): Promise<unknown>;
  scroll(options?: {
    target?: PlaywrightTarget | string;
    deltaX?: number;
    deltaY?: number;
  }): Promise<unknown>;
  check(target: PlaywrightTarget | string, desired: boolean): Promise<unknown>;
  setFiles(target: PlaywrightTarget | string, paths: string[]): Promise<unknown>;
  drag(from: PlaywrightTarget | string, to: PlaywrightTarget | string): Promise<unknown>;
  wait(
    condition: WaitCondition,
    expect?: string,
    timeoutMs?: number,
    target?: PlaywrightTarget | string,
  ): Promise<unknown>;
  read(target: PlaywrightTarget | string, as?: string): Promise<string>;
  readAttr?(target: PlaywrightTarget | string, name?: string): Promise<string | null>;
  isVisible?(target: PlaywrightTarget | string): Promise<boolean>;
  count?(target: PlaywrightTarget | string): Promise<number>;
  elementState?(target: PlaywrightTarget | string): Promise<PlaywrightElementState | null>;
  evaluate?<T = unknown>(expression: string): Promise<T>;
  screenshot?(target?: PlaywrightTarget | string): Promise<{ path: string }>;
}

export interface PlaywrightPageOptions {
  isAborted?: () => boolean;
}

export interface PlaywrightLocator {
  readonly __ensembleTarget: PlaywrightTarget;
  locator(selector: string): PlaywrightLocator;
  filter(options: { hasText?: string; hasNotText?: string; visible?: boolean }): PlaywrightLocator;
  first(): PlaywrightLocator;
  last(): PlaywrightLocator;
  nth(index: number): PlaywrightLocator;
  click(): Promise<void>;
  dblclick(): Promise<void>;
  fill(value: string): Promise<void>;
  clear(): Promise<void>;
  type(value: string): Promise<void>;
  pressSequentially(value: string): Promise<void>;
  selectOption(option: string | { label?: string; value?: string }): Promise<void>;
  hover(): Promise<void>;
  check(): Promise<void>;
  uncheck(): Promise<void>;
  setChecked(desired: boolean): Promise<void>;
  setInputFiles(files: string | string[]): Promise<void>;
  dragTo(target: PlaywrightLocator): Promise<void>;
  scrollIntoViewIfNeeded(): Promise<void>;
  press(key: string): Promise<void>;
  waitFor(options?: {
    state?: "visible" | "hidden" | "attached" | "detached";
    timeout?: number;
  }): Promise<void>;
  textContent(): Promise<string>;
  innerText(): Promise<string>;
  inputValue(): Promise<string>;
  getAttribute(name: string): Promise<string | null>;
  count(): Promise<number>;
  isVisible(): Promise<boolean>;
  isHidden(): Promise<boolean>;
  isEnabled(): Promise<boolean>;
  isDisabled(): Promise<boolean>;
  isChecked(): Promise<boolean>;
  isEditable(): Promise<boolean>;
  screenshot(): Promise<{ path: string }>;
}

export interface PlaywrightPage {
  readonly __ensemblePage: true;
  goto(url: string): Promise<void>;
  goBack(): Promise<void>;
  goForward(): Promise<void>;
  reload(): Promise<void>;
  url(): string;
  title(): Promise<string>;
  locator(selector: string): PlaywrightLocator;
  getByLabel(label: string, options?: { exact?: boolean }): PlaywrightLocator;
  getByText(text: string, options?: { exact?: boolean }): PlaywrightLocator;
  getByRole(role: string, options?: { name?: string; exact?: boolean }): PlaywrightLocator;
  getByPlaceholder(text: string, options?: { exact?: boolean }): PlaywrightLocator;
  getByTestId(testId: string): PlaywrightLocator;
  click(selector: string): Promise<void>;
  dblclick(selector: string): Promise<void>;
  fill(selector: string, value: string): Promise<void>;
  hover(selector: string): Promise<void>;
  check(selector: string): Promise<void>;
  uncheck(selector: string): Promise<void>;
  selectOption(
    selector: string,
    option: string | { label?: string; value?: string },
  ): Promise<void>;
  press(selector: string, key: string): Promise<void>;
  keyboard: { press(key: string): Promise<void> };
  mouse: { wheel(deltaX: number, deltaY: number): Promise<void> };
  waitForSelector(
    selector: string,
    options?: { state?: "visible" | "hidden"; timeout?: number },
  ): Promise<void>;
  waitForURL(pattern: string | RegExp, options?: { timeout?: number }): Promise<void>;
  waitForLoadState(
    state?: "load" | "domcontentloaded" | "networkidle",
    options?: { timeout?: number },
  ): Promise<void>;
  waitForResponse(urlPart: string, options?: { timeout?: number }): Promise<void>;
  waitForTimeout(ms: number): Promise<void>;
  evaluate<T = unknown>(fnOrExpr: string | ((...args: unknown[]) => T), arg?: unknown): Promise<T>;
  screenshot(): Promise<{ path: string }>;
}

function escapeAttrSelector(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function combineCssSelectors(parent: string, child: string): string {
  const parents = parent
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const children = child
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (parents.length === 0) return child.trim();
  if (children.length === 0) return parent.trim();
  const out: string[] = [];
  for (const p of parents) {
    for (const c of children) {
      out.push(`${p} ${c}`);
    }
  }
  return out.join(", ");
}

/** Builds a Playwright-compatible `page` object backed by Ensemble's guarded primitives. */
export function createPlaywrightPage(
  backend: PlaywrightBackend,
  pageOptions: PlaywrightPageOptions = {},
): PlaywrightPage {
  const readState = async (target: PlaywrightTarget): Promise<PlaywrightElementState> => {
    if (!backend.elementState) {
      throw new Error(
        "当前运行环境不支持读取元素状态（isEnabled/isDisabled/isChecked/isEditable）",
      );
    }
    const state = await backend.elementState(target);
    if (!state) throw new Error("目标元素不存在，无法读取状态");
    return state;
  };

  const makeLocator = (target: PlaywrightTarget): PlaywrightLocator => {
    const loc: PlaywrightLocator = {
      __ensembleTarget: target,
      locator: (subSelector: string) => {
        if (!target.selector || target.hasText || target.hasNotText || target.nth !== undefined) {
          throw new Error(
            "当前仅支持在纯 CSS locator 上链式调用 .locator(subSelector)；语义定位器或已过滤/索引的定位器请改用组合 CSS 选择器或 .filter({ hasText })",
          );
        }
        return makeLocator({
          ...target,
          selector: combineCssSelectors(target.selector, subSelector),
        });
      },
      filter: (options) =>
        makeLocator({
          ...target,
          ...(options.hasText !== undefined ? { hasText: options.hasText } : {}),
          ...(options.hasNotText !== undefined ? { hasNotText: options.hasNotText } : {}),
          ...(options.visible !== undefined ? { visible: options.visible } : {}),
        }),
      first: () => makeLocator({ ...target, nth: 0 }),
      last: () => makeLocator({ ...target, nth: -1 }),
      nth: (index: number) => makeLocator({ ...target, nth: index }),
      click: async () => {
        await backend.click(target);
      },
      dblclick: async () => {
        await backend.click(target);
        await backend.click(target);
      },
      fill: async (value: string) => {
        await backend.fill(target, value);
      },
      clear: async () => {
        await backend.fill(target, "");
      },
      type: async (value: string) => {
        if (backend.type) await backend.type(target, value);
        else await backend.fill(target, value);
      },
      pressSequentially: async (value: string) => {
        if (backend.type) await backend.type(target, value);
        else await backend.fill(target, value);
      },
      selectOption: async (option) => {
        const text = typeof option === "string" ? option : (option.label ?? option.value ?? "");
        await backend.select(target, text);
      },
      hover: async () => {
        await backend.hover(target);
      },
      check: async () => {
        await backend.check(target, true);
      },
      uncheck: async () => {
        await backend.check(target, false);
      },
      setChecked: async (desired: boolean) => {
        await backend.check(target, desired);
      },
      setInputFiles: async (files: string | string[]) => {
        await backend.setFiles(target, Array.isArray(files) ? files : [files]);
      },
      dragTo: async (dest: PlaywrightLocator) => {
        await backend.drag(target, dest.__ensembleTarget);
      },
      scrollIntoViewIfNeeded: async () => {
        await backend.scroll({ target });
      },
      press: async (key: string) => {
        await backend.click(target);
        await backend.press(key);
      },
      waitFor: async (options = {}) => {
        const state =
          options.state === "hidden" || options.state === "detached" ? "hidden" : "visible";
        await backend.wait(state, undefined, options.timeout, target);
      },
      textContent: async () => backend.read(target),
      innerText: async () => backend.read(target),
      inputValue: async () => {
        if (backend.readAttr) return (await backend.readAttr(target)) ?? "";
        return backend.read(target);
      },
      getAttribute: async (name: string) => {
        if (!backend.readAttr) throw new Error("当前运行环境不支持 getAttribute");
        return backend.readAttr(target, name);
      },
      count: async () => {
        if (!backend.count) throw new Error("当前运行环境不支持 locator.count()");
        return backend.count(target);
      },
      isVisible: async () => {
        if (backend.isVisible) return backend.isVisible(target);
        try {
          await backend.wait("visible", undefined, 250, target);
          return true;
        } catch {
          return false;
        }
      },
      isHidden: async () => !(await loc.isVisible()),
      isEnabled: async () => (await readState(target)).enabled,
      isDisabled: async () => !(await readState(target)).enabled,
      isChecked: async () => (await readState(target)).checked === true,
      isEditable: async () => (await readState(target)).editable === true,
      screenshot: async () => {
        if (!backend.screenshot) throw new Error("当前运行环境不支持 screenshot");
        return backend.screenshot(target);
      },
    };
    return loc;
  };

  const page: PlaywrightPage = {
    __ensemblePage: true,
    goto: async (url: string) => {
      await backend.navigate(url);
    },
    goBack: async () => {
      if (!backend.back) throw new Error("当前运行环境不支持 goBack");
      await backend.back();
    },
    goForward: async () => {
      if (!backend.forward) throw new Error("当前运行环境不支持 goForward");
      await backend.forward();
    },
    reload: async () => {
      if (!backend.reload) throw new Error("当前运行环境不支持 reload");
      await backend.reload();
    },
    url: () => backend.url?.() ?? "",
    title: async () => {
      if (!backend.evaluate) return "";
      return String((await backend.evaluate<string>("document.title")) ?? "");
    },
    locator: (selector: string) => makeLocator({ selector }),
    getByLabel: (label: string, options = {}) =>
      makeLocator({ label, ...(options.exact ? { exact: true } : {}) }),
    getByText: (text: string, options = {}) =>
      makeLocator({ text, ...(options.exact ? { exact: true } : {}) }),
    getByRole: (role: string, options = {}) =>
      makeLocator({
        role,
        ...(options.name ? { text: options.name } : {}),
        ...(options.exact ? { exact: true } : {}),
      }),
    getByPlaceholder: (text: string, options = {}) =>
      makeLocator({
        selector: options.exact
          ? `[placeholder="${escapeAttrSelector(text)}"]`
          : `[placeholder*="${escapeAttrSelector(text)}"]`,
      }),
    getByTestId: (testId: string) =>
      makeLocator({ selector: `[data-testid="${escapeAttrSelector(testId)}"]` }),
    click: async (selector: string) => {
      await backend.click({ selector });
    },
    dblclick: async (selector: string) => {
      await backend.click({ selector });
      await backend.click({ selector });
    },
    fill: async (selector: string, value: string) => {
      await backend.fill({ selector }, value);
    },
    hover: async (selector: string) => {
      await backend.hover({ selector });
    },
    check: async (selector: string) => {
      await backend.check({ selector }, true);
    },
    uncheck: async (selector: string) => {
      await backend.check({ selector }, false);
    },
    selectOption: async (selector, option) => {
      const text = typeof option === "string" ? option : (option.label ?? option.value ?? "");
      await backend.select({ selector }, text);
    },
    press: async (selector: string, key: string) => {
      await backend.click({ selector });
      await backend.press(key);
    },
    keyboard: {
      press: async (key: string) => {
        await backend.press(key);
      },
    },
    mouse: {
      wheel: async (deltaX: number, deltaY: number) => {
        await backend.scroll({ deltaX, deltaY });
      },
    },
    waitForSelector: async (selector: string, options = {}) => {
      const condition: WaitCondition = options.state === "hidden" ? "hidden" : "visible";
      await backend.wait(condition, undefined, options.timeout, { selector });
    },
    waitForURL: async (pattern: string | RegExp, options = {}) => {
      if (typeof pattern === "string") {
        await backend.wait("url", pattern, options.timeout);
        return;
      }
      const deadline = Date.now() + (options.timeout ?? 5_000);
      while (Date.now() < deadline) {
        if (pageOptions.isAborted?.()) throw new Error("脚本已超时，waitForURL 已中止");
        if (pattern.test(page.url())) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(`等待 URL 匹配 ${String(pattern)} 超时，当前为 ${page.url()}`);
    },
    waitForLoadState: async (state = "load", options = {}) => {
      const condition: WaitCondition = state === "networkidle" ? "network-idle" : "load";
      await backend.wait(condition, undefined, options.timeout);
    },
    waitForResponse: async (urlPart: string, options = {}) => {
      await backend.wait("response", urlPart, options.timeout);
    },
    waitForTimeout: async (ms: number) => {
      const duration = Math.max(0, Math.trunc(Number.isFinite(ms) ? ms : 0));
      const deadline = Date.now() + duration;
      while (Date.now() < deadline) {
        if (pageOptions.isAborted?.()) throw new Error("脚本已超时，waitForTimeout 已中止");
        await new Promise((resolve) =>
          setTimeout(resolve, Math.min(100, Math.max(1, deadline - Date.now()))),
        );
      }
    },
    evaluate: async <T = unknown>(
      fnOrExpr: string | ((...args: unknown[]) => T),
      arg?: unknown,
    ): Promise<T> => {
      if (!backend.evaluate) throw new Error("当前运行环境不支持 page.evaluate");
      const expression =
        typeof fnOrExpr === "function"
          ? `(${fnOrExpr.toString()})(${arg === undefined ? "" : JSON.stringify(arg)})`
          : fnOrExpr;
      return backend.evaluate<T>(expression);
    },
    screenshot: async () => {
      if (!backend.screenshot) throw new Error("当前运行环境不支持 screenshot");
      return backend.screenshot();
    },
  };
  return page;
}
