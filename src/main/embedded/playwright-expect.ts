/**
 * Lightweight Playwright-compatible `expect(...)` with web-first auto-retry
 * assertions for Ensemble's script runtime (`flow-script.ts` / `run_browser_script`).
 *
 * Async locator/page matchers (`toHaveText`, `toContainText`, `toHaveValue`,
 * `toHaveAttribute`, `toHaveTitle`, `toHaveURL`, `toHaveCount`, `toBeChecked`,
 * `toBeDisabled`, `toBeEnabled`, `toBeEditable`) poll until the condition holds
 * or the timeout expires, matching Playwright's web-first ergonomics.
 */
import type { PlaywrightLocator, PlaywrightPage } from "./playwright-page";

export interface PlaywrightExpectOptions {
  /** Default polling budget (ms) for web-first assertions when callers omit `{ timeout }`. */
  defaultTimeoutMs?: number;
  /** Stops polling early when the enclosing script budget has already expired. */
  isAborted?: () => boolean;
}

const DEFAULT_ASSERT_TIMEOUT_MS = 5_000;
const ASSERT_POLL_INTERVAL_MS = 100;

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createPlaywrightExpect(config: PlaywrightExpectOptions = {}) {
  const defaultTimeoutMs = Math.max(0, config.defaultTimeoutMs ?? DEFAULT_ASSERT_TIMEOUT_MS);

  const pollAssertion = async (
    probe: () => Promise<{ passed: boolean; message: string }>,
    negated: boolean,
    timeout?: number,
  ): Promise<void> => {
    const budget = timeout === undefined ? defaultTimeoutMs : Math.max(0, timeout);
    const deadline = Date.now() + budget;
    let lastError: string | undefined;

    while (true) {
      if (config.isAborted?.()) {
        throw new Error("脚本已超时，断言已中止");
      }
      try {
        const result = await probe();
        const ok = negated ? !result.passed : result.passed;
        if (ok) return;
        lastError = negated ? `期望不满足：${result.message}` : result.message;
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
      if (Date.now() >= deadline) {
        throw new Error(lastError ?? "断言超时");
      }
      await sleep(Math.min(ASSERT_POLL_INTERVAL_MS, Math.max(10, deadline - Date.now())));
    }
  };

  const buildMatchers = (actual: unknown, negated: boolean) => {
    const assertCond = (passed: boolean, message: string): void => {
      const ok = negated ? !passed : passed;
      if (!ok) throw new Error(negated ? `期望不满足：${message}` : message);
    };

    return {
      // --- async locator / page web-first assertions ---
      async toBeVisible(options?: { timeout?: number }): Promise<void> {
        if (!isLocator(actual)) throw new Error("toBeVisible 只能用于 locator");
        await actual.waitFor({
          state: negated ? "hidden" : "visible",
          timeout: options?.timeout ?? defaultTimeoutMs,
        });
      },
      async toBeHidden(options?: { timeout?: number }): Promise<void> {
        if (!isLocator(actual)) throw new Error("toBeHidden 只能用于 locator");
        await actual.waitFor({
          state: negated ? "visible" : "hidden",
          timeout: options?.timeout ?? defaultTimeoutMs,
        });
      },
      async toHaveText(expected: string | RegExp, options?: { timeout?: number }): Promise<void> {
        if (!isLocator(actual)) throw new Error("toHaveText 只能用于 locator");
        await pollAssertion(
          async () => {
            const text = (await actual.innerText()).trim();
            return {
              passed: matchPattern(text, expected, true),
              message: `期望文本为 ${String(expected)}，实际为 ${JSON.stringify(text)}`,
            };
          },
          negated,
          options?.timeout,
        );
      },
      async toContainText(
        expected: string | RegExp,
        options?: { timeout?: number },
      ): Promise<void> {
        if (!isLocator(actual)) throw new Error("toContainText 只能用于 locator");
        await pollAssertion(
          async () => {
            const text = await actual.innerText();
            return {
              passed: matchPattern(text, expected, false),
              message: `期望文本包含 ${String(expected)}，实际为 ${JSON.stringify(text)}`,
            };
          },
          negated,
          options?.timeout,
        );
      },
      async toHaveValue(expected: string | RegExp, options?: { timeout?: number }): Promise<void> {
        if (!isLocator(actual)) throw new Error("toHaveValue 只能用于 locator");
        await pollAssertion(
          async () => {
            const value = await actual.inputValue();
            return {
              passed: matchPattern(value, expected, true),
              message: `期望输入值为 ${String(expected)}，实际为 ${JSON.stringify(value)}`,
            };
          },
          negated,
          options?.timeout,
        );
      },
      async toHaveAttribute(
        name: string,
        expected: string | RegExp,
        options?: { timeout?: number },
      ): Promise<void> {
        if (!isLocator(actual)) throw new Error("toHaveAttribute 只能用于 locator");
        await pollAssertion(
          async () => {
            const value = await actual.getAttribute(name);
            return {
              passed: value !== null && matchPattern(value, expected, true),
              message: `期望属性 ${name} 为 ${String(expected)}，实际为 ${JSON.stringify(value)}`,
            };
          },
          negated,
          options?.timeout,
        );
      },
      async toHaveCount(expected: number, options?: { timeout?: number }): Promise<void> {
        if (!isLocator(actual)) throw new Error("toHaveCount 只能用于 locator");
        await pollAssertion(
          async () => {
            const count = await actual.count();
            return {
              passed: count === expected,
              message: `期望元素数量为 ${expected}，实际为 ${count}`,
            };
          },
          negated,
          options?.timeout,
        );
      },
      async toBeChecked(options?: { checked?: boolean; timeout?: number }): Promise<void> {
        if (!isLocator(actual)) throw new Error("toBeChecked 只能用于 locator");
        const want = options?.checked ?? true;
        await pollAssertion(
          async () => {
            const checked = await actual.isChecked();
            return {
              passed: checked === want,
              message: `期望勾选状态为 ${String(want)}，实际为 ${String(checked)}`,
            };
          },
          negated,
          options?.timeout,
        );
      },
      async toBeDisabled(options?: { timeout?: number }): Promise<void> {
        if (!isLocator(actual)) throw new Error("toBeDisabled 只能用于 locator");
        await pollAssertion(
          async () => {
            const disabled = await actual.isDisabled();
            return {
              passed: disabled,
              message: "期望元素处于禁用状态，实际为可用",
            };
          },
          negated,
          options?.timeout,
        );
      },
      async toBeEnabled(options?: { timeout?: number }): Promise<void> {
        if (!isLocator(actual)) throw new Error("toBeEnabled 只能用于 locator");
        await pollAssertion(
          async () => {
            const enabled = await actual.isEnabled();
            return {
              passed: enabled,
              message: "期望元素处于可用状态，实际为禁用",
            };
          },
          negated,
          options?.timeout,
        );
      },
      async toBeEditable(options?: { timeout?: number }): Promise<void> {
        if (!isLocator(actual)) throw new Error("toBeEditable 只能用于 locator");
        await pollAssertion(
          async () => {
            const editable = await actual.isEditable();
            return {
              passed: editable,
              message: "期望元素可编辑，实际不可编辑",
            };
          },
          negated,
          options?.timeout,
        );
      },
      async toHaveURL(expected: string | RegExp, options?: { timeout?: number }): Promise<void> {
        if (!isPage(actual)) throw new Error("toHaveURL 只能用于 page");
        if (!negated) {
          await actual.waitForURL(expected, { timeout: options?.timeout ?? defaultTimeoutMs });
          return;
        }
        await pollAssertion(
          async () => {
            const current = actual.url();
            return {
              passed: matchPattern(current, expected, false),
              message: `期望 URL 匹配 ${String(expected)}，实际为 ${JSON.stringify(current)}`,
            };
          },
          negated,
          options?.timeout,
        );
      },
      async toHaveTitle(expected: string | RegExp, options?: { timeout?: number }): Promise<void> {
        if (!isPage(actual)) throw new Error("toHaveTitle 只能用于 page");
        await pollAssertion(
          async () => {
            const title = await actual.title();
            return {
              passed: matchPattern(title, expected, true),
              message: `期望页面标题为 ${String(expected)}，实际为 ${JSON.stringify(title)}`,
            };
          },
          negated,
          options?.timeout,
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
        const len = typeof actual === "string" || Array.isArray(actual) ? actual.length : undefined;
        assertCond(len === expected, `期望长度为 ${expected}，实际为 ${String(len)}`);
      },
    };
  };

  return (actual: unknown) => ({
    ...buildMatchers(actual, false),
    not: buildMatchers(actual, true),
  });
}
