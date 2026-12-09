import { describe, expect, it, vi } from "vitest";
import { type FlowScriptActions, runFlowScript } from "../src/main/embedded/flow-script";

function createStubActions() {
  const calls: Array<{ name: string; args: unknown[] }> = [];
  const rec =
    <T>(name: string, result: T) =>
    async (...args: unknown[]): Promise<T> => {
      calls.push({ name, args });
      return result;
    };

  const actions: FlowScriptActions = {
    navigate: rec("navigate", { detail: "ok" }),
    back: rec("back", { detail: "ok" }),
    forward: rec("forward", { detail: "ok" }),
    reload: rec("reload", { detail: "ok" }),
    url: () => "https://app.example.com/tenants",
    click: rec("click", { detail: "ok" }),
    fill: rec("fill", { detail: "ok" }),
    type: rec("type", { detail: "ok" }),
    select: rec("select", { detail: "ok" }),
    press: rec("press", { detail: "ok" }),
    hover: rec("hover", { detail: "ok" }),
    scroll: rec("scroll", { detail: "ok" }),
    check: rec("check", { detail: "ok" }),
    setFiles: rec("setFiles", { detail: "ok" }),
    drag: rec("drag", { detail: "ok" }),
    wait: rec("wait", { detail: "ok" }),
    read: vi.fn(async (target) => {
      calls.push({ name: "read", args: [target] });
      return "Acme Corp";
    }),
    readAttr: vi.fn(async (target, name) => {
      calls.push({ name: "readAttr", args: [target, name] });
      return name === "data-status" ? "active" : "input-val";
    }),
    isVisible: vi.fn(async () => true),
    count: vi.fn(async (target) => {
      calls.push({ name: "count", args: [target] });
      return 3;
    }),
    elementState: vi.fn(async (target) => {
      calls.push({ name: "elementState", args: [target] });
      const sel = typeof target === "string" ? target : (target.selector ?? "");
      if (sel.includes("disabled")) {
        return { visible: true, enabled: false, checked: false, editable: false };
      }
      return { visible: true, enabled: true, checked: true, editable: true };
    }),
    evaluate: vi.fn(async (expr: string) => {
      calls.push({ name: "evaluate", args: [expr] });
      return (expr.includes("document.title") ? "Tenants" : 42) as never;
    }),
    screenshot: vi.fn(async () => ({ path: "/tmp/shot.png" })),
  };

  return { actions, calls };
}

describe("Playwright-compatible page & expect inside runFlowScript", () => {
  it("runs idiomatic Playwright locator chains and page methods", async () => {
    const { actions, calls } = createStubActions();
    const result = await runFlowScript({
      script: `
        await page.goto("https://app.example.com/tenants");
        await page.getByLabel("Tenant Name", { exact: true }).fill(params.name);
        await page.getByRole("button", { name: "Save" }).first().click();
        await page.getByPlaceholder("Search").pressSequentially("acme");
        await page.getByTestId("active-toggle").check();
        await page.keyboard.press("Enter");
        await page.waitForLoadState("networkidle", { timeout: 4000 });
        const name = await page.locator(".tenant-name").last().innerText();
        const status = await page.locator(".tenant-name").getAttribute("data-status");
        const title = await page.title();
        await expect(page.locator(".tenant-name")).toBeVisible();
        await expect(page.locator(".tenant-name")).toHaveText("Acme Corp");
        await expect(page.locator(".tenant-name")).toHaveAttribute("data-status", "active");
        await expect(page).toHaveURL(/tenants/);
        await expect(page).toHaveTitle("Tenants");
        expect(name).toBe("Acme Corp");
        return { name, status, title };
      `,
      vars: {},
      params: { name: "Acme Corp" },
      budgetMs: 5_000,
      actions,
    });

    expect(result.value).toEqual({ name: "Acme Corp", status: "active", title: "Tenants" });
    expect(calls.find((c) => c.name === "navigate")?.args).toEqual([
      "https://app.example.com/tenants",
    ]);
    expect(calls.find((c) => c.name === "fill")?.args).toEqual([
      { label: "Tenant Name", exact: true },
      "Acme Corp",
    ]);
    expect(calls.find((c) => c.name === "click")?.args).toEqual([
      { role: "button", text: "Save", nth: 0 },
    ]);
    expect(calls.find((c) => c.name === "type")?.args).toEqual([
      { selector: '[placeholder*="Search"]' },
      "acme",
    ]);
    expect(calls.find((c) => c.name === "check")?.args).toEqual([
      { selector: '[data-testid="active-toggle"]' },
      true,
    ]);
    expect(calls.find((c) => c.name === "wait")?.args).toEqual(["network-idle", undefined, 4000]);
  });

  it("supports negated expect assertions and fails cleanly on mismatch", async () => {
    const { actions } = createStubActions();
    await expect(
      runFlowScript({
        script: `await expect(page.locator(".tenant-name")).toHaveText("Wrong Name", { timeout: 200 });`,
        vars: {},
        params: {},
        budgetMs: 2_000,
        actions,
      }),
    ).rejects.toThrow(/期望文本为 Wrong Name/);

    const ok = await runFlowScript({
      script: `
        await expect(page.locator(".tenant-name")).not.toHaveText("Other", { timeout: 200 });
        expect([1, 2, 3]).toHaveLength(3);
        return true;
      `,
      vars: {},
      params: {},
      budgetMs: 2_000,
      actions,
    });
    expect(ok.value).toBe(true);
  });

  it("auto-retries web-first assertions until async page state settles", async () => {
    const { actions } = createStubActions();
    let reads = 0;
    actions.read = vi.fn(async () => {
      reads += 1;
      return reads < 3 ? "Loading..." : "Ready!";
    });

    const res = await runFlowScript({
      script: `
        await expect(page.locator(".status")).toHaveText("Ready!", { timeout: 1500 });
        return "settled";
      `,
      vars: {},
      params: {},
      budgetMs: 3_000,
      actions,
    });
    expect(res.value).toBe("settled");
    expect(reads).toBeGreaterThanOrEqual(3);
  });

  it("supports CSS chaining, filter(), count(), dblclick(), clear(), waitForTimeout(), and state assertions", async () => {
    const { actions, calls } = createStubActions();
    const res = await runFlowScript({
      script: `
        const btn = page.locator(".toolbar, .footer").locator("button.save");
        await btn.dblclick();
        await page.locator("input.search").clear();
        const filtered = page.locator(".row").filter({ hasText: "Acme", hasNotText: "Archived", visible: true });
        await filtered.click();
        const total = await page.locator(".row").count();
        await expect(page.locator(".row")).toHaveCount(3);
        await expect(page.locator("#agree")).toBeChecked();
        await expect(page.locator("#agree")).toBeEnabled();
        await expect(page.locator("#agree")).toBeEditable();
        await expect(page.locator("#disabled-btn")).toBeDisabled();
        await expect(page.locator("#disabled-btn")).not.toBeChecked({ timeout: 200 });
        await page.waitForTimeout(20);
        return total;
      `,
      vars: {},
      params: {},
      budgetMs: 5_000,
      actions,
    });

    expect(res.value).toBe(3);
    const clicks = calls.filter((c) => c.name === "click");
    expect(clicks.slice(0, 2).map((c) => c.args[0])).toEqual([
      { selector: ".toolbar button.save, .footer button.save" },
      { selector: ".toolbar button.save, .footer button.save" },
    ]);
    expect(clicks[2]?.args[0]).toEqual({
      selector: ".row",
      hasText: "Acme",
      hasNotText: "Archived",
      visible: true,
    });
    expect(calls.find((c) => c.name === "fill")?.args).toEqual([{ selector: "input.search" }, ""]);
  });

  it("rejects unsupported .locator() chaining on non-CSS semantic locators with a clear message", async () => {
    const { actions } = createStubActions();
    await expect(
      runFlowScript({
        script: `await page.getByText("Row").locator("button").click();`,
        vars: {},
        params: {},
        budgetMs: 2_000,
        actions,
      }),
    ).rejects.toThrow(/仅支持在纯 CSS locator 上链式调用/);
  });

  it("serializes function callbacks passed to page.evaluate", async () => {
    const { actions, calls } = createStubActions();
    const res = await runFlowScript({
      script: `return await page.evaluate((x) => x * 2, 21);`,
      vars: {},
      params: {},
      budgetMs: 2_000,
      actions,
    });
    expect(res.value).toBe(42);
    const evalCall = calls.find((c) => c.name === "evaluate");
    expect(String(evalCall?.args[0])).toContain("(21)");
  });
});
