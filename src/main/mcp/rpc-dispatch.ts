import type { IncomingMessage, ServerResponse } from "node:http";
import { suggestNames } from "@core/util/name-suggestions";
import type { McpSettings } from "@shared/types";
import {
  auditArgs,
  type McpGovernanceHost,
  notePageAction,
  originGate,
  resolveOriginGate,
  writeAuditLog,
} from "./approval-audit";
import {
  describeProgressiveTools,
  type McpToolListEntry,
  PROGRESSIVE_CALL_TOOL,
  PROGRESSIVE_DESCRIBE_TOOL,
} from "./progressive";
import { canonicalArguments, suggestionsFor, unknownArgumentsMessage } from "./schema-helpers";
import { timingSafeToken, WORKSPACE_SUMMARY_TAB_MAX, withoutPartition } from "./settings-audit";
import type { EmbeddedSurface, ToolDefinition } from "./types";

const MAX_BODY_BYTES = 1_000_000;

/**
 * What an MCP client is told about this server at `initialize`.
 *
 * The spec has exactly one field for "what is this endpoint", and it is read
 * once per session — a client that connects with only the endpoint config in
 * hand learns the product from here or not at all. Tool descriptions answer
 * "what does this verb do"; this answers "which verb do I want, and what is the
 * thing I am driving".
 *
 * Deliberately short. It is prepended to every session's context, so every
 * sentence must earn its place: the workflow (workspace → site → identity →
 * view), the three rules a model gets wrong when left to guess (which browser
 * surface does the work, how a signed-in page is opened without hand filling a
 * login form, and that a worked-out sequence belongs in a flow rather than being
 * repeated by hand), and where to look when unsure.
 */
export const SERVER_INSTRUCTIONS = [
  "Ensemble (同台) is a local multi-identity browser workbench for testing permission systems.",
  'It stores sites, accounts (tool names say "identity"; each has its own sign-in state), views,',
  "flows, and an embedded browser an AI can drive. Nothing leaves this machine.",
  "",
  "Order: create_site → create_identity → open_browser_tab, then drive that page with the browser",
  "tools. They take tabId; omitted means the page you opened most recently — never one the user is",
  "looking at. To show someone a page, or check a real browser, call launch_external_browser;",
  "those windows cannot be driven (close with stop_external_browser), so page work happens in the",
  "embedded browser.",
  "",
  "Signing in: do not hand-fill a login form; the account may already be stored.",
  "open_browser_tab resolves the account by itself — identityId, else the first stored account of",
  "the site matching the URL's origin (then siteId); a throw-away clean session when nothing matches.",
  "resolve_browser_target shows which accounts a URL maps to first.",
  "",
  "Browser rules:",
  "- Pages the user opened in the default identity reject AI input until they allow that origin;",
  "  reads, screenshots and tab switching always work.",
  "- Locate by label or text before CSS; call read_browser_page first.",
  "- Use wait_browser_condition instead of sleeping.",
  "- Credentials are write-only over MCP; no tool returns one.",
  "- Close a tab opened for a one-off look as soon as you are done — unused pages are clutter the",
  "  user must clean up. Keep one only if later turns still need it.",
  "",
  "Save what you worked out as a flow, without being asked: steps you ran on more than one page",
  "or account, or expect to run again, belong in save_flow rather than being repeated by hand.",
  "Declare varying parts as params ({{name}} in steps) so one flow answers a different question",
  "each run; note each step, and check list_flows first — updating beats a near-duplicate. Use",
  "`cdp` or `script` only when no same-named step fits.",
  "",
  "When unsure which tool fits, call get_workspace_summary or the list_* tools.",
].join("\n");

export interface McpRpcHost {
  readonly appVersion: string;
  readonly governance: McpGovernanceHost;
  getSettings(): McpSettings;
  activePort(): number;
  tools(): ToolDefinition[];
  fullToolList(): McpToolListEntry[];
  advertisedToolList(): McpToolListEntry[];
}

type SendResponse = (status: number, body?: unknown, headers?: Record<string, string>) => void;

function allowedHost(request: IncomingMessage, port: number): boolean {
  const host = request.headers.host;
  if (!host) return false;
  // The Host header must name the port the socket is really on: with a stored
  // port of 0 the configured value says nothing about where the server listens.
  const allowed = [`127.0.0.1:${port}`, `localhost:${port}`];
  return allowed.includes(host.toLowerCase());
}

function allowedOrigin(request: IncomingMessage): boolean {
  const origin = request.headers.origin;
  if (!origin) return true;
  try {
    const url = new URL(origin);
    return (
      (url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "::1") &&
      (url.protocol === "http:" || url.protocol === "https:")
    );
  } catch {
    return false;
  }
}

function authorized(request: IncomingMessage, token: string): boolean {
  const header = request.headers.authorization;
  if (!header?.startsWith("Bearer ")) return false;
  return timingSafeToken(header.slice(7).trim(), token);
}

export async function handleMcpHttpRequest(
  host: McpRpcHost,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const send: SendResponse = (status, body, headers = {}) => {
    const payload = body === undefined ? "" : JSON.stringify(body);
    response.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    });
    response.end(payload);
  };

  const settings = host.getSettings();
  // Loopback plus Host/Origin checks stop a web page from reaching this endpoint
  // through a DNS-rebinding or cross-origin request.
  if (!allowedHost(request, host.activePort()) || !allowedOrigin(request)) {
    send(403, { error: "forbidden origin" });
    return;
  }
  if (!authorized(request, settings.token)) {
    send(401, { error: "missing or invalid token" }, { "www-authenticate": "Bearer" });
    return;
  }

  const url = new URL(request.url ?? "/", `http://127.0.0.1:${settings.port}`);
  if (url.pathname !== "/mcp" && url.pathname !== "/") {
    send(404, { error: "not found" });
    return;
  }
  if (request.method === "GET" || request.method === "DELETE") {
    send(405, { error: "stateless server: POST JSON-RPC only" }, { allow: "POST" });
    return;
  }
  if (request.method !== "POST") {
    send(405, { error: "method not allowed" }, { allow: "POST" });
    return;
  }

  let body = "";
  try {
    for await (const chunk of request) {
      body += chunk;
      if (body.length > MAX_BODY_BYTES) throw new Error("body too large");
    }
  } catch {
    send(413, { error: "request body too large" });
    return;
  }

  let message: { id?: number | string | null; method?: string; params?: unknown };
  try {
    message = JSON.parse(body);
  } catch {
    send(400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
    return;
  }

  const id = message.id ?? null;
  const method = typeof message.method === "string" ? message.method : "";
  if (!method) {
    send(400, { jsonrpc: "2.0", id, error: { code: -32600, message: "invalid request" } });
    return;
  }
  // Client-to-server notifications carry no id and expect no response body.
  if (id === null && method.startsWith("notifications/")) {
    send(202);
    return;
  }

  try {
    switch (method) {
      case "initialize": {
        const params = (message.params ?? {}) as { protocolVersion?: string };
        const supported = ["2025-06-18", "2025-03-26", "2024-11-05"];
        send(200, {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: supported.includes(params.protocolVersion ?? "")
              ? params.protocolVersion
              : "2025-06-18",
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "ensemble", version: host.appVersion },
            // The only place a client can learn what this server is *for*.
            // Without it the model sees 60 verbs and no sentence joining them,
            // and has to reverse-engineer the product from tool names. Kept to
            // a few short lines on purpose: it is prepended to every session,
            // so anything long here is paid on every conversation.
            instructions: SERVER_INSTRUCTIONS,
          },
        });
        return;
      }
      case "ping":
        send(200, { jsonrpc: "2.0", id, result: {} });
        return;
      case "tools/list":
        send(200, { jsonrpc: "2.0", id, result: { tools: host.advertisedToolList() } });
        return;
      case "resources/list":
        send(200, { jsonrpc: "2.0", id, result: { resources: [] } });
        return;
      case "prompts/list":
        send(200, { jsonrpc: "2.0", id, result: { prompts: [] } });
        return;
      case "tools/call": {
        const params = (message.params ?? {}) as {
          name?: string;
          arguments?: Record<string, unknown>;
        };
        const calledName = typeof params.name === "string" ? params.name : "";
        const calledArgs =
          typeof params.arguments === "object" && params.arguments !== null ? params.arguments : {};
        if (calledName === PROGRESSIVE_DESCRIBE_TOOL) {
          const described = describeProgressiveTools(host.tools(), calledArgs);
          writeAuditLog(host.governance.auditPath, PROGRESSIVE_DESCRIBE_TOOL, calledArgs, true);
          send(200, {
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text: JSON.stringify(described, null, 2) }],
            },
          });
          return;
        }
        if (calledName === PROGRESSIVE_CALL_TOOL) {
          const failParam = (messageText: string) => {
            writeAuditLog(
              host.governance.auditPath,
              PROGRESSIVE_CALL_TOOL,
              calledArgs,
              false,
              messageText,
            );
            send(200, { jsonrpc: "2.0", id, error: { code: -32602, message: messageText } });
          };
          const targetName =
            typeof calledArgs["name"] === "string" ? calledArgs["name"].trim() : "";
          if (!targetName) {
            failParam("缺少必填参数：name");
            return;
          }
          if (targetName === PROGRESSIVE_CALL_TOOL || targetName === PROGRESSIVE_DESCRIBE_TOOL) {
            failParam(`call_tool 不能嵌套调用 ${targetName}`);
            return;
          }
          const rawInner = calledArgs["arguments"];
          if (
            rawInner !== undefined &&
            (typeof rawInner !== "object" || rawInner === null || Array.isArray(rawInner))
          ) {
            failParam("arguments 必须是对象");
            return;
          }
          await dispatchToolCall(
            host,
            targetName,
            (rawInner as Record<string, unknown> | undefined) ?? {},
            id,
            send,
          );
          return;
        }
        await dispatchToolCall(host, calledName, calledArgs, id, send);
        return;
      }
      default:
        send(200, {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `method not found: ${method}` },
        });
    }
  } catch (error) {
    send(200, {
      jsonrpc: "2.0",
      id,
      error: { code: -32603, message: (error as Error).message },
    });
  }
}

/**
 * 统一执行单个工具调用：直调与渐进式 `call_tool` 共用同一条权限、参数校验、
 * 来源审批、静音与审计脱敏管线。
 */
async function dispatchToolCall(
  host: McpRpcHost,
  name: string,
  rawArgs: Record<string, unknown>,
  id: number | string | null,
  send: SendResponse,
): Promise<void> {
  const { governance } = host;
  const auditPath = governance.auditPath;
  const tool = host.tools().find((item) => item.name === name);
  if (!tool) {
    /*
     * 名字没对上不是死路：调用方凭印象写出的名字往往只差一点。把最相近
     * 的几个摆出来，下一次调用就对得上；只说「没有这个工具」，调用方
     * 只能回去把整份工具列表再读一遍。只在对外广播的名字里找——隐藏的
     * 兼容别名不会被「建议」出来。
     */
    const close = suggestNames(
      name,
      host.fullToolList().map((item) => item.name),
    );
    const hint =
      close.length > 0 ? `。没有这个名字的工具；你是不是想调用：${close.join(" / ")}` : "";
    send(200, {
      jsonrpc: "2.0",
      id,
      error: { code: -32602, message: `unknown tool: ${name}${hint}` },
    });
    return;
  }
  const gate = permissionGate(host.getSettings(), tool);
  if (gate) {
    writeAuditLog(auditPath, tool.name, rawArgs, false, gate);
    send(200, {
      jsonrpc: "2.0",
      id,
      result: { content: [{ type: "text", text: gate }], isError: true },
    });
    return;
  }
  // 别名先换成规范名：之后的校验、闸门与工具本身只认规范名。
  const canonical = canonicalArguments(tool, rawArgs);
  if (canonical.conflict) {
    writeAuditLog(auditPath, tool.name, rawArgs, false, canonical.conflict);
    send(200, {
      jsonrpc: "2.0",
      id,
      error: { code: -32602, message: canonical.conflict },
    });
    return;
  }
  const normalized = tool.normalizeArguments
    ? tool.normalizeArguments(canonical.args)
    : canonical.args;
  if (typeof normalized === "string") {
    writeAuditLog(auditPath, tool.name, canonical.args, false, normalized);
    send(200, {
      jsonrpc: "2.0",
      id,
      error: { code: -32602, message: normalized },
    });
    return;
  }
  const args = normalized;
  const missing = missingArguments(tool, args);
  if (missing.length > 0) {
    const messageText = `缺少必填参数：${missing.join(", ")}`;
    writeAuditLog(auditPath, tool.name, args, false, messageText);
    send(200, {
      jsonrpc: "2.0",
      id,
      error: { code: -32602, message: messageText },
    });
    return;
  }
  const unknown = unknownArguments(tool, args);
  if (unknown.length > 0) {
    const declared = Object.keys((tool.inputSchema["properties"] ?? {}) as Record<string, unknown>);
    const messageText = unknownArgumentsMessage(
      unknown,
      suggestionsFor(unknown, [...declared, ...Object.keys(tool.argumentAliases ?? {})]),
    );
    writeAuditLog(auditPath, tool.name, args, false, messageText);
    send(200, {
      jsonrpc: "2.0",
      id,
      error: { code: -32602, message: messageText },
    });
    return;
  }
  const origin = originGate(governance, tool, args);
  const verdict = origin ? await resolveOriginGate(governance, tool, origin, args) : {};
  if (verdict.refusal) {
    const page = notePageAction(
      governance,
      tool,
      args,
      false,
      false,
      verdict.approval,
      verdict.refusal,
    );
    writeAuditLog(auditPath, tool.name, args, false, verdict.refusal, page);
    send(200, {
      jsonrpc: "2.0",
      id,
      result: { content: [{ type: "text", text: verdict.refusal }], isError: true },
    });
    return;
  }
  try {
    let aiMutedPageId: string | undefined;
    try {
      const pageId = tool.pageTarget?.(args) ?? tool.inputTarget?.(args);
      if (pageId && tool.name !== "set_browser_muted") {
        governance.embedded?.muteForAi?.(pageId);
        aiMutedPageId = pageId;
      }
      if (pageId) governance.embedded?.noteAiActivity?.(pageId);
    } catch {
      // A tab lookup that fails must not turn the tool call into a failure.
    }
    let output: unknown;
    try {
      output = await tool.run(args);
    } finally {
      if (aiMutedPageId) governance.embedded?.restoreAfterAi?.(aiMutedPageId);
    }
    const page = notePageAction(
      governance,
      tool,
      args,
      true,
      true,
      verdict.approval,
      undefined,
      output,
    );
    writeAuditLog(auditPath, tool.name, auditArgs(args, output), true, undefined, page);
    const clientOutput = withoutPartition(output);
    send(200, {
      jsonrpc: "2.0",
      id,
      result: {
        content: tool.content
          ? tool.content(clientOutput)
          : [{ type: "text", text: JSON.stringify(clientOutput ?? null, null, 2) }],
      },
    });
  } catch (error) {
    const messageText = (error as Error).message || "tool failed";
    const page = notePageAction(governance, tool, args, false, true);
    writeAuditLog(auditPath, tool.name, args, false, messageText, page);
    send(200, {
      jsonrpc: "2.0",
      id,
      result: { content: [{ type: "text", text: messageText }], isError: true },
    });
  }
}

/**
 * Names from the schema's `required` list that are absent or blank.
 *
 * Only presence is checked, not types: the schemas here are hand-written JSON
 * Schema fragments and every tool coerces its own arguments. This is the last
 * guard against a request that would otherwise act on an empty selector.
 */
function missingArguments(tool: ToolDefinition, args: Record<string, unknown>): string[] {
  const required = tool.inputSchema["required"];
  if (!Array.isArray(required)) return [];
  return required.filter((name: unknown) => {
    if (typeof name !== "string") return false;
    // `confirm` is checked by the tool itself, which explains what it is for;
    // a generic "missing argument" message would be worse there.
    if (name === "confirm") return false;
    const value = args[name];
    if (value === undefined || value === null) return true;
    return typeof value === "string" && value.trim() === "";
  });
}

/**
 * Arguments the tool's schema does not declare.
 *
 * `additionalProperties: false` 一直写在 schema 里，但此前只有客户端读它——端点
 * 本身不校验，拼错或张冠李戴的字段静默落空：实测把 find 专属的 `hasText` 传给
 * click，调用照常执行、点的是收窄前的第一个元素，调用方毫无察觉。在入口统一
 * 拒绝而不是每个工具各自防：调用方立刻知道字段没有被用上，而不是事后对着错误
 * 的结果猜。`update_settings` 是唯一声明 `additionalProperties: true` 的工具
 * （开放键集、自带白名单），在这里自然放行。
 */
function unknownArguments(tool: ToolDefinition, args: Record<string, unknown>): string[] {
  if (tool.inputSchema["additionalProperties"] !== false) return [];
  const properties = tool.inputSchema["properties"];
  if (!properties || typeof properties !== "object") return [];
  const known = new Set(Object.keys(properties as Record<string, unknown>));
  return Object.keys(args).filter((key) => !known.has(key));
}

function permissionGate(settings: McpSettings, tool: ToolDefinition): string | undefined {
  if (tool.kind === "read") return undefined;
  if (tool.kind === "write" && !settings.allowWrite) {
    return "写入权限已关闭，请在 Ensemble 设置的「AI 接入」里开启。";
  }
  if (tool.kind === "run" && !settings.allowRun) {
    return "运行权限已关闭，请在 Ensemble 设置的「AI 接入」里开启。";
  }
  if (tool.kind === "danger" && !settings.allowDelete) {
    return "删除权限已关闭，请在 Ensemble 设置的「AI 接入」里开启。";
  }
  return undefined;
}

/**
 * The embedded browser's part of the workspace summary.
 *
 * Reports what is open, not the whole surface state: the summary is read
 * first and often, so it carries the few fields that answer "what can I work
 * on". A host without the surface is reported as such rather than omitted —
 * a missing key would read as "nothing is open".
 */
export function buildBrowserOverview(
  embedded: EmbeddedSurface | undefined,
): Record<string, unknown> {
  if (!embedded) return { available: false };
  try {
    const state = embedded.state();
    const tabs = state.tabs.slice(0, WORKSPACE_SUMMARY_TAB_MAX).map((tab) => ({
      id: tab.id,
      title: tab.title,
      url: tab.url,
      ...(tab.identityId ? { identityId: tab.identityId } : {}),
      ...(tab.viewId ? { viewId: tab.viewId } : {}),
      active: tab.id === state.activeTabId,
    }));
    return {
      available: true,
      activeTabId: state.activeTabId ?? null,
      tabs,
      ...(state.tabs.length > WORKSPACE_SUMMARY_TAB_MAX ? { tabsTruncated: true } : {}),
      views: (state.views ?? []).map((view) => ({
        id: view.id,
        name: view.name,
        layoutId: view.layoutId,
      })),
    };
  } catch (error) {
    return { available: false, note: (error as Error).message };
  }
}
