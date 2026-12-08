import { describe, expect, it } from "vitest";
import {
  exportFlowToPlaywright,
  playwrightLocatorExpr,
  playwrightSpecFilename,
} from "@core/flows/playwright-export";
import type { Flow } from "@shared/flows";

function makeFlow(overrides: Partial<Flow> = {}): Flow {
  return {
    id: "flow-1",
    siteId: "site-1",
    name: "Create tenant and verify badge",
    description: "Creates a tenant and checks the banner text",
    params: [
      { name: "tenant", label: "Tenant name", required: true, default: "acme" },
      { name: "apiKey", label: "API Key", secret: true, default: "NEVER_LEAK" },
    ],
    steps: [
      { action: "navigate", url: "/tenants", note: "Open tenant list" },
      { action: "click", role: "button", text: "New Tenant" },
      { action: "fill", label: "Tenant Name", value: "{{tenant}}" },
      { action: "select", label: "Plan", option: "Pro" },
      { action: "check", label: "Enable Audit", checked: true },
      { action: "click", text: "Save", exact: true },
      { action: "wait", condition: "response", expect: "/api/tenants", status: 201, timeoutMs: 8000 },
      { action: "read", selector: ".tenant-id", as: "createdId" },
      { action: "wait", condition: "hidden", text: "Saving…", optional: true },
      { action: "login" },
    ],
    createdAt: "2026-12-08T00:00:00.000Z",
    updatedAt: "2026-12-08T00:00:00.000Z",
    ...overrides,
  };
}

describe("playwrightSpecFilename", () => {
  it("normalises names into safe .spec.ts filenames", () => {
    expect(playwrightSpecFilename("Create Tenant / Admin")).toBe("create-tenant-admin.spec.ts");
    expect(playwrightSpecFilename("多角色审批流程")).toBe("多角色审批流程.spec.ts");
    expect(playwrightSpecFilename("   ")).toBe("ensemble-flow.spec.ts");
  });
});

describe("playwrightLocatorExpr", () => {
  it("maps selector, label, role, text, exact, and nth consistently", () => {
    expect(playwrightLocatorExpr({ selector: "#submit" })).toBe('page.locator("#submit")');
    expect(playwrightLocatorExpr({ label: "Email", exact: true })).toBe(
      'page.getByLabel("Email", { exact: true })',
    );
    expect(playwrightLocatorExpr({ role: "button", text: "Delete", nth: -1 })).toBe(
      'page.getByRole("button" as never, { name: "Delete" }).last()',
    );
    expect(playwrightLocatorExpr({ text: "Row", nth: 2 })).toBe('page.getByText("Row").nth(2)');
  });
});

describe("exportFlowToPlaywright", () => {
  it("translates declarative steps into runnable Playwright code without leaking secrets", () => {
    const code = exportFlowToPlaywright(makeFlow(), {
      baseUrl: "https://app.example.com/",
      siteName: "Example Admin",
    });

    expect(code).toContain('import { expect, test } from "@playwright/test";');
    expect(code).toContain('await page.goto("https://app.example.com/tenants");');
    expect(code).toContain('await page.getByRole("button" as never, { name: "New Tenant" }).click();');
    expect(code).toContain('await page.getByLabel("Tenant Name").fill(`${vars["tenant"] ?? ""}`);');
    expect(code).toContain('await page.getByLabel("Plan").selectOption({ label: "Pro" });');
    expect(code).toContain('await page.getByLabel("Enable Audit").check();');
    expect(code).toContain('await page.getByText("Save", { exact: true }).click();');
    expect(code).toContain(
      'await page.waitForResponse((res) => res.url().includes("/api/tenants") && res.status() === 201, { timeout: 8000 });',
    );
    expect(code).toContain('vars["createdId"] = ((await page.locator(".tenant-id").innerText()).trim());');
    expect(code).toContain("try {\n    await expect(page.getByText(\"Saving…\")).toBeHidden();\n  } catch {");
    // Secret default values must NEVER appear in exported test code.
    expect(code).not.toContain("NEVER_LEAK");
    expect(code).toContain('process.env.ENSEMBLE_APIKEY ?? ""');
  });

  it("creates a CDP session only when a flow contains raw cdp steps", () => {
    const plain = exportFlowToPlaywright(makeFlow());
    expect(plain).not.toContain("newCDPSession");

    const withCdp = exportFlowToPlaywright(
      makeFlow({
        steps: [{ action: "cdp", method: "Emulation.setFocusEmulationEnabled", params: { enabled: true } }],
      }),
    );
    expect(withCdp).toContain("const cdp = await page.context().newCDPSession(page);");
    expect(withCdp).toContain(
      'await cdp.send("Emulation.setFocusEmulationEnabled" as never, {"enabled":true});',
    );
  });
});
