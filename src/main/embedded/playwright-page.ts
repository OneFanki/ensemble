/**
 * Lightweight Playwright-compatible `page` and `expect` facade for Ensemble's
 * script runtime (`flow-script.ts` and MCP `run_browser_script`).
 *
 * ## Why this exists
 *
 * LLMs and test engineers already know Playwright's locator and assertion API
 * cold (`page.getByRole`, `page.getByLabel`, `locator.fill`, `expect(...).toBeVisible`).
 * Wrapping Ensemble's own CDP action primitives in this familiar surface lets
 * both AI agents and existing Playwright snippets run directly inside Ensemble's
 * multi-identity tabs without bypassing Ensemble's security boundary (no `fs`,
 * no `process`, no raw credentials, full origin-gate and timeout enforcement).
 */
import type { FlowTarget, WaitCondition } from "@shared/flows";

export interface PlaywrightBackend {
  navigate(url: string): Promise<unknown>;
  back?(): Promise<unknown>;
  forward?(): Promise<unknown>;
  reload?(): Promise<unknown>;
  url?(): string;
  click(target: FlowTarget | string): Promise<unknown>;
  fill(target: FlowTarget | string, value: string): Promise<unknown>;
  type?(target: FlowTarget | string, value: string, submit?: boolean): Promise<unknown>;
  select(target: FlowTarget | string, option: string): Promise<unknown>;
  press(key: string): Promise<unknown>;
  hover(target: FlowTarget | string): Promise<unknown>;
  scroll(options?: {
    target?: FlowTarget | string;
    deltaX?: number;
    deltaY?: number;
  }): Promise<unknown>;
  check(target: FlowTarget | string, desired: boolean): Promise<unknown>;
  setFiles(target: FlowTarget | string, paths: string[]): Promise<unknown>;
  drag(from: FlowTarget | string, to: FlowTarget | string): Promise<unknown>;
  wait(
    condition: WaitCondition,
    expect?: string,
    timeoutMs?: number,
    target?: FlowTarget | string,
  ): Promise<unknown>;
  read(target: FlowTarget | string, as?: string): Promise<string>;
  readAttr?(target: FlowTarget | string, name?: string): Promise<string | null>;
  isVisible?(target: FlowTarget | string): Promise<boolean>;
  evaluate?<T = unknown>(expression: string): Promise<T>;
  screenshot?(target?: FlowTarget | string): Promise<{ path: string }>;
}

export interface PlaywrightLocator {
  readonly __ensembleTarget: FlowTarget;
  first(): PlaywrightLocator;
  last(): PlaywrightLocator;
  nth(index: number): PlaywrightLocator;
  click(): Promise<void>;
  fill(value: string): Promise<void>;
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
  waitFor(options?: { state?: "visible" | "hidden" | "attached" | "detached"; timeout?: number }): Promise<void>;
  textContent(): Promise<string>;
  innerText(): Promise<string>;
  inputValue(): Promise<string>;
  getAttribute(name: string): Promise<string | null>;
  isVisible(): Promise<boolean>;
  isHidden(): Promise<boolean>;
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
  fill(selector: string, value: string): Promise<void>;
  hover(selector: string): Promise<void>;
  check(selector: string): Promise<void>;
  uncheck(selector: string): Promise<void>;
  selectOption(selector: string, option: string | { label?: string; value?: string }): Promise<void>;
  press(selector: string, key: string): Promise<void>;
  keyboard: { press(key: string): Promise<void> };
  mouse: { wheel(deltaX: number, deltaY: number): Promise<void> };
  waitForSelector(selector: string, options?: { state?: "visible" | "hidden"; timeout?: number }): Promise<void>;
  waitForURL(pattern: string | RegExp, options?: { timeout?: number }): Promise<void>;
  waitForLoadState(state?: "load" | "domcontentloaded" | "networkidle", options?: { timeout?: number }): Promise<void>;
  waitForResponse(urlPart: string, options?: { timeout?: number }): Promise<void>;
  evaluate<T = unknown>(fnOrExpr: string | ((...args: unknown[]) => T), arg?: unknown): Promise<T>;
  screenshot(): Promise<{ path: string }>;
}

function escapeAttrSelector(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function isLocator(value: unknown): value is PlaywrightLocator {
  return Boolean(value && typeof value === "object" && "__ensembleTarget" in value);
}

function isPage(value: unknown): value is PlaywrightPage {
  return Boolean(value && typeof value === "object" && "__ensemblePage" in value);
}

function matchPattern(actual: string, expected: string | RegExp, exact: boolean): boolean {
  if (expected instanceof RegExp) return expected.test(actual);
  return exact ? actual === expected : actual.includes(expected);
}

/** Builds a Playwright-compatible `page` object backed by Ensemble's guarded primitives. */
export function createPlaywrightPage(backend: PlaywrightBackend): PlaywrightPage {
  const makeLocator = (target: FlowTarget): PlaywrightLocator => {
    const loc: PlaywrightLocator = {
      __ensembleTarget: target,
      first: () => makeLocator({ ...target, nth: 0 }),
      last: () => makeLocator({ ...target, nth: -1 }),
      nth: (index: number) => makeLocator({ ...target, nth: index }),
      click: async () => {
        await backend.click(target);
      },
      fill: async (value: string) => {
        await backend.fill(target, value);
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
        const state = options.state === "hidden" || options.state === "detached" ? "hidden" : "visible";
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

/**
 * Lightweight Playwright-compatible `expect(...)` supporting both async locator/page
 * assertions (`toBeVisible`, `toHaveText`, `toHaveURL`, …) and plain JS assertions.
 */
export function createPlaywrightExpect() {
  const buildMatchers = (actual: unknown, negated: boolean) => {
    const assertCond = (passed: boolean, message: string): void => {
      const ok = negated ? !passed : passed;
      if (!ok) throw new Error(negated ? `期望不满足：${message}` : message);
    };

    return {
      // --- async locator / page assertions ---
      async toBeVisible(options?: { timeout?: number }): Promise<void> {
        if (!isLocator(actual)) throw new Error("toBeVisible 只能用于 locator");
        if (negated) {
          await actual.waitFor({ state: "hidden", timeout: options?.timeout });
        } else {
          await actual.waitFor({ state: "visible", timeout: options?.timeout });
        }
      },
      async toBeHidden(options?: { timeout?: number }): Promise<void> {
        if (!isLocator(actual)) throw new Error("toBeHidden 只能用于 locator");
        if (negated) {
          await actual.waitFor({ state: "visible", timeout: options?.timeout });
        } else {
          await actual.waitFor({ state: "hidden", timeout: options?.timeout });
        }
      },
      async toHaveText(expected: string | RegExp): Promise<void> {
        if (!isLocator(actual)) throw new Error("toHaveText 只能用于 locator");
        const text = (await actual.innerText()).trim();
        assertCond(
          matchPattern(text, expected, true),
          `期望文本为 ${String(expected)}，实际为 ${JSON.stringify(text)}`,
        );
      },
      async toContainText(expected: string | RegExp): Promise<void> {
        if (!isLocator(actual)) throw new Error("toContainText 只能用于 locator");
        const text = await actual.innerText();
        assertCond(
          matchPattern(text, expected, false),
          `期望文本包含 ${String(expected)}，实际为 ${JSON.stringify(text)}`,
        );
      },
      async toHaveValue(expected: string | RegExp): Promise<void> {
        if (!isLocator(actual)) throw new Error("toHaveValue 只能用于 locator");
        const value = await actual.inputValue();
        assertCond(
          matchPattern(value, expected, true),
          `期望输入值为 ${String(expected)}，实际为 ${JSON.stringify(value)}`,
        );
      },
      async toHaveAttribute(name: string, expected: string | RegExp): Promise<void> {
        if (!isLocator(actual)) throw new Error("toHaveAttribute 只能用于 locator");
        const value = await actual.getAttribute(name);
        assertCond(
          value !== null && matchPattern(value, expected, true),
          `期望属性 ${name} 为 ${String(expected)}，实际为 ${JSON.stringify(value)}`,
        );
      },
      async toHaveURL(expected: string | RegExp, options?: { timeout?: number }): Promise<void> {
        if (!isPage(actual)) throw new Error("toHaveURL 只能用于 page");
        if (!negated) {
          await actual.waitForURL(expected, options);
          return;
        }
        const current = actual.url();
        assertCond(
          matchPattern(current, expected, false),
          `期望 URL 匹配 ${String(expected)}，实际为 ${JSON.stringify(current)}`,
        );
      },
      async toHaveTitle(expected: string | RegExp): Promise<void> {
        if (!isPage(actual)) throw new Error("toHaveTitle 只能用于 page");
        const title = await actual.title();
        assertCond(
          matchPattern(title, expected, true),
          `期望页面标题为 ${String(expected)}，实际为 ${JSON.stringify(title)}`,
        );
      },

      // --- synchronous value assertions ---
      toBe(expected: unknown): void {
        assertCond(
          Object.is(actual, expected),
          `期望为 ${JSON.stringify(expected)}，实际为 ${JSON.stringify(actual)}`,
        );
      },
      toEqual(expected: unknown): void {
        assertCond(
          JSON.stringify(actual) === JSON.stringify(expected),
          `期望等于 ${JSON.stringify(expected)}，实际为 ${JSON.stringify(actual)}`,
        );
      },
      toContain(expected: unknown): void {
        const hit =
          typeof actual === "string"
            ? actual.includes(String(expected))
            : Array.isArray(actual) && actual.includes(expected);
        assertCond(hit, `期望包含 ${JSON.stringify(expected)}，实际为 ${JSON.stringify(actual)}`);
      },
      toBeTruthy(): void {
        assertCond(Boolean(actual), `期望为真值，实际为 ${JSON.stringify(actual)}`);
      },
      toBeFalsy(): void {
        assertCond(!actual, `期望为假值，实际为 ${JSON.stringify(actual)}`);
      },
      toMatch(pattern: string | RegExp): void {
        const text = String(actual ?? "");
        assertCond(
          matchPattern(text, pattern, false),
          `期望 ${JSON.stringify(text)} 匹配 ${String(pattern)}`,
        );
      },
      toHaveLength(expected: number): void {
        const len =
          typeof actual === "string" || Array.isArray(actual) ? actual.length : undefined;
        assertCond(len === expected, `期望长度为 ${expected}，实际为 ${String(len)}`);
      },
    };
  };

  return (actual: unknown) => ({
    ...buildMatchers(actual, false),
    not: buildMatchers(actual, true),
  });
}
