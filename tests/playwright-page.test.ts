import { describe, expect, it, vi } from "vitest";
import { runFlowScript, type FlowScriptActions } from "../src/main/embedded/flow-script";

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
    expect(calls.find((c) => c.name === "navigate")?.args).toEqual(["https://app.example.com/tenants"]);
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
    expect(calls.find((c) => c.name === "wait")?.args).toEqual([
      "network-idle",
      undefined,
      4000,
    ]);
  });

  it("supports negated expect assertions and fails cleanly on mismatch", async () => {
    const { actions } = createStubActions();
    await expect(
      runFlowScript({
        script: `await expect(page.locator(".tenant-name")).toHaveText("Wrong Name");`,
        vars: {},
        params: {},
        budgetMs: 2_000,
        actions,
      }),
    ).rejects.toThrow(/期望文本为 Wrong Name/);

    const ok = await runFlowScript({
      script: `
        await expect(page.locator(".tenant-name")).not.toHaveText("Other");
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
