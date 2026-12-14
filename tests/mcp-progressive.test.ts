import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FlowRunResult, FlowStep } from "@shared/flows";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemorySecretBox } from "../src/core/credentials/vault";
import { WorkspaceService } from "../src/core/service";
import { runFlowScript } from "../src/main/embedded/flow-script";
import { type EmbeddedSurface, McpServer } from "../src/main/mcp/server";

interface RpcEnvelope {
  result?: {
    tools?: Array<{ name: string; description: string; inputSchema?: Record<string, unknown> }>;
    content?: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
    isError?: boolean;
  };
  error?: { code: number; message: string };
}

let dir: string;
let service: WorkspaceService;
let server: McpServer;
let port: number;
let token: string;

async function rpc(body: Record<string, unknown>): Promise<{ status: number; json: RpcEnvelope }> {
  const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      connection: "close",
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: (await response.json()) as RpcEnvelope };
}

function makeSurface(): EmbeddedSurface {
  const tabs = [
    {
      id: "tab-1",
      label: "Admin",
      url: "https://admin.example.test/dashboard",
      title: "Dashboard",
      identityId: "id-1",
    },
  ];
  return {
    state: () => ({ tabs, activeTabId: "tab-1" }),
    aiPageContext: () => ({ identityId: "id-1", origin: "https://admin.example.test" }),
    defaultTabId: (id) => id ?? "tab-1",
    createTab: vi.fn(async () => ({ id: "tab-2" })),
    navigate: vi.fn(async () => ({ ok: true })),
    back: vi.fn(() => ({ ok: true })),
    forward: vi.fn(() => ({ ok: true })),
    reload: vi.fn(() => ({ ok: true })),
    closeTab: vi.fn(() => ({ ok: true })),
    activate: vi.fn(() => ({ ok: true })),
    snapshotDom: vi.fn(async () => ({ nodes: [] })),
    click: vi.fn(async () => ({ ok: true })),
    hover: vi.fn(async () => ({ ok: true })),
    scroll: vi.fn(async () => ({ ok: true, moved: true })),
    pressKeys: vi.fn(async () => ({ ok: true })),
    dialogStatus: vi.fn(() => ({ dialog: null })),
    handleDialog: vi.fn(async () => ({ ok: true, handled: true })),
    defaultViewId: vi.fn(() => "v1"),
    layoutTargetView: vi.fn(() => "v1"),
    setFiles: vi.fn(async () => ({ ok: true, count: 1 })),
    drag: vi.fn(async () => ({ ok: true, dropped: true })),
    setChecked: vi.fn(async () => ({ ok: true, checked: true, changed: true })),
    elementInfo: vi.fn(async () => ({ ok: true })),
    findElements: vi.fn(async () => ({ handleId: "h1", count: 1 })),
    attributes: vi.fn(async () => ({ ok: true, text: "Admin Portal", value: "alice" })),
    type: vi.fn(async () => ({ ok: true, selector: "#u" })),
    fillForm: vi.fn(async () => ({ ok: true, filled: [], failed: [] })),
    fillLogin: vi.fn(async () => ({ ok: true })),
    runFlow: vi.fn(
      async (
        _tabId: string,
        steps: FlowStep[],
        options: { baseUrl: string; vars: Record<string, string>; timeoutMs: number },
      ): Promise<FlowRunResult> => {
        const scriptStep = steps[0];
        const vars = { ...options.vars };
        if (scriptStep?.action === "script") {
          const outcome = await runFlowScript({
            script: scriptStep.value ?? "",
            vars,
            params: options.vars,
            budgetMs: options.timeoutMs,
            actions: {
              navigate: async () => undefined,
              back: async () => undefined,
              forward: async () => undefined,
              reload: async () => undefined,
              click: async () => undefined,
              hover: async () => undefined,
              scroll: async () => undefined,
              fill: async () => undefined,
              type: async () => undefined,
              select: async () => undefined,
              press: async () => undefined,
              check: async () => undefined,
              drag: async () => undefined,
              setFiles: async () => undefined,
              wait: async () => undefined,
              read: async () => "Admin Portal",
              readAttr: async () => "ready",
              isVisible: async () => true,
              screenshot: async () => ({ path: "/tmp/shot.png" }),
              evaluate: async <T = unknown>(expr: string): Promise<T> => {
                if (expr === "location.href") return "https://admin.example.test/dashboard" as T;
                if (expr === "document.title") return "Dashboard" as T;
                return expr as T;
              },
            },
          });
          if (scriptStep.as) vars[scriptStep.as] = String(outcome.value ?? "");
          return {
            ok: true,
            steps: [{ index: 0, action: "script", ok: true }],
            vars,
          };
        }
        return { ok: true, steps: [], vars };
      },
    ),
    evaluate: vi.fn(async () => ({ ok: true })),
    screenshot: vi.fn(async () => ({
      path: "/tmp/shot.png",
      bytes: 12,
      data: "iVBORw0KGgo=",
      mimeType: "image/png",
    })),
    visibility: vi.fn(async () => ({ exists: true, visible: true })),
    wait: vi.fn(async () => ({ ok: true, waitedMs: 5, timedOut: false })),
    readPageActivity: vi.fn(async () => ({ errors: [], console: [], failedRequests: [] })),
    readRequests: vi.fn(async () => ({ requests: [], inflight: 0, installed: true })),
    setLayout: vi.fn(() => ({ ok: true })),
    pinTab: vi.fn(() => ({ ok: true })),
    moveTab: vi.fn(() => ({ ok: true })),
    openView: vi.fn(async () => ({ ok: true })),
    closeView: vi.fn(async () => ({ ok: true })),
    popOutTab: vi.fn(async () => ({ windowId: 1 })),
    dockTab: vi.fn(async () => ({ docked: true })),
    setViewport: vi.fn(async () => ({ ok: true })),
    setMuted: vi.fn(() => ({ tabId: "tab-1", muted: true })),
    setEmulation: vi.fn(async () => ({ ok: true })),
  };
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "ensemble-mcp-progressive-"));
  service = new WorkspaceService({
    userDataDir: dir,
    profileRoot: join(dir, "profiles"),
    platform: "win32",
    secretBox: new MemorySecretBox(),
    appVersion: "2.9.0",
  });
  await service.initialize();
  server = new McpServer({
    settingsPath: join(dir, "mcp.json"),
    auditPath: join(dir, "mcp-audit.log"),
    service,
    appVersion: "2.9.0",
    embedded: makeSurface(),
  });
  await server.update({ enabled: true, port: 0 });
  const status = server.status();
  port = status.port;
  token = status.token;
});

afterEach(async () => {
  await server.stop();
  await service.shutdown();
  rmSync(dir, { recursive: true, force: true });
});

describe("Progressive MCP discovery", () => {
  it("defaults to progressive mode and cuts tools/list payload dramatically", async () => {
    const status = server.status();
    expect(status.toolDiscovery).toBe("progressive");
    expect(status.advertisedToolCount).toBe(2);
    expect(status.toolCount).toBeGreaterThan(70);

    const prog = await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const progTools = prog.json.result?.tools ?? [];
    expect(progTools.map((t) => t.name)).toEqual(["describe_tools", "call_tool"]);
    expect(progTools[0]!.description).toContain("run_browser_script");
    expect(progTools[0]!.description).toContain("export_flow_playwright");
    // Hidden compatibility aliases must never appear in the progressive catalog.
    expect(progTools[0]!.description).not.toContain("launch_identity");
    const progBytes = Buffer.byteLength(JSON.stringify(prog.json.result), "utf8");

    await server.update({ toolDiscovery: "full" });
    expect(server.status().advertisedToolCount).toBe(server.status().toolCount);
    const full = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const fullBytes = Buffer.byteLength(JSON.stringify(full.json.result), "utf8");
    expect(progBytes).toBeLessThan(fullBytes * 0.25);
  });

  it("describes tools in batches and supports keyword search and typo suggestions", async () => {
    const batch = await rpc({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "describe_tools",
        arguments: { names: ["run_browser_script", "export_flow_playwright", "click_element"] },
      },
    });
    const parsed = JSON.parse(batch.json.result?.content?.[0]?.text ?? "{}");
    expect(parsed.tools.map((t: { name: string }) => t.name)).toEqual([
      "run_browser_script",
      "export_flow_playwright",
    ]);
    expect(parsed.tools[0].inputSchema.required).toContain("script");
    expect(parsed.missing[0].name).toBe("click_element");
    expect(parsed.missing[0].suggestions).toContain("click_browser_element");

    const searched = await rpc({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "describe_tools", arguments: { query: "playwright" } },
    });
    const matched = JSON.parse(searched.json.result?.content?.[0]?.text ?? "{}");
    const names = matched.tools.map((t: { name: string }) => t.name);
    expect(names).toContain("run_browser_script");
    expect(names).toContain("export_flow_playwright");
  });

  it("routes call_tool through permission gates, redaction, and native image content", async () => {
    const denied = await rpc({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "call_tool",
        arguments: { name: "delete_site", arguments: { siteId: "s1", confirm: true } },
      },
    });
    expect(denied.json.result?.isError).toBe(true);
    expect(denied.json.result?.content?.[0]?.text).toMatch(/删除权限/);

    const shot = await rpc({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: {
        name: "call_tool",
        arguments: { name: "screenshot_browser_tab", arguments: { inline: true } },
      },
    });
    expect(shot.json.result?.isError).toBeUndefined();
    expect(shot.json.result?.content?.some((c) => c.type === "image")).toBe(true);

    await rpc({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: {
        name: "call_tool",
        arguments: {
          name: "create_site",
          arguments: { name: "Test", baseUrl: "https://t.example", password: "super-secret-value" },
        },
      },
    });
    const auditText = readFileSync(join(dir, "mcp-audit.log"), "utf8");
    expect(auditText).not.toContain("super-secret-value");

    const recursive = await rpc({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: { name: "call_tool", arguments: { name: "call_tool", arguments: {} } },
    });
    expect(recursive.json.error?.code).toBe(-32602);
  });
});

describe("Playwright MCP tools", () => {
  it("runs a Playwright-compatible page + expect script via call_tool", async () => {
    const res = await rpc({
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: {
        name: "call_tool",
        arguments: {
          name: "run_browser_script",
          arguments: {
            script: `
              await expect(page).toHaveURL("dashboard");
              await expect(page).toHaveTitle("Dashboard");
              const heading = await page.getByText("Admin").textContent();
              return heading;
            `,
          },
        },
      },
    });
    expect(res.json.result?.isError).toBeUndefined();
    const body = JSON.parse(res.json.result?.content?.[0]?.text ?? "{}");
    expect(body.ok).toBe(true);
    expect(body.result).toBe("Admin Portal");
  });

  it("exports a saved flow to runnable Playwright .spec.ts without leaking secrets", async () => {
    const site = await service.saveSite({
      name: "Admin Console",
      baseUrl: "https://admin.example.test",
      loginPath: "/login",
    });
    const flow = service.saveFlow({
      siteId: site.id,
      name: "Create Tenant",
      description: "Smoke test",
      params: [{ name: "apiKey", label: "API Key", required: true, secret: true }],
      steps: [
        { action: "login" },
        { action: "navigate", url: "/tenants" },
        { action: "fill", label: "API Key", value: "{{apiKey}}" },
        { action: "click", text: "Save" },
      ],
    });
    const res = await rpc({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: {
        name: "call_tool",
        arguments: { name: "export_flow_playwright", arguments: { flowId: flow.id } },
      },
    });
    expect(res.json.result?.isError).toBeUndefined();
    const exported = JSON.parse(res.json.result?.content?.[0]?.text ?? "{}");
    expect(exported.suggestedFilename).toMatch(/\.spec\.ts$/);
    expect(exported.code).toContain('import { expect, test } from "@playwright/test"');
    expect(exported.code).toContain("process.env.ENSEMBLE_APIKEY");
    expect(exported.envVars).toContain("ENSEMBLE_APIKEY");
    expect(exported.envVars).toContain("ENSEMBLE_USERNAME");
  });
});
