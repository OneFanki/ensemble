import { appendFileSync, mkdirSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname } from "node:path";
import type { WorkspaceService } from "@core/service";
import { suggestNames } from "@core/util/name-suggestions";
import { joinUrl } from "@core/util/url";
import { AI_DAILY_MODES, aiWriteDenial, aiWriteDenialMessage, type AiDailyMode, type AiPageContext, type AiWriteDenial } from "@shared/ai-policy";
import type { Flow } from "@shared/flows";
import { identityDraftSchema } from "@shared/schemas";
import type { AiActivityDetail, AiApprovalDecision, AiApprovalOutcome, Identity, IdentityDraft, McpSettings, McpStatus, SettingsPatch, Site, View } from "@shared/types";
import { bookmarksFlowsTools } from "./tools/bookmarks-flows";
import { browserActionsTools } from "./tools/browser-actions";
import { browserInspectTools } from "./tools/browser-inspect";
import { browserLayoutTools } from "./tools/browser-layout";
import { browserNavTools } from "./tools/browser-nav";
import { externalTools } from "./tools/external";
import { workspaceTools } from "./tools/workspace";
import { canonicalArguments, legacyAliases, LEGACY_TOOL_NAMES, suggestionsFor, unknownArgumentsMessage } from "./schema-helpers";
import { aiEffectiveOrigins, boundActivityValue, clampPort, describeToolAction, isOriginString, loadMcpSettings, newMcpToken, previewActivityResult, redactMcpArgs, saveMcpSettings, timingSafeToken, withoutPartition, WORKSPACE_SUMMARY_TAB_MAX } from "./settings-audit";
import type { EmbeddedSurface, ToolContext, ToolDefinition } from "./types";

const MAX_BODY_BYTES = 1_000_000;
const AUDIT_FILE = "mcp-audit.log";
/**
 * Retry ladder for a busy port, in milliseconds.
 *
 * EADDRINUSE is what an upgrade or a quick restart looks like from here: the
 * previous instance is still releasing the socket. A single failed bind used to
 * leave the endpoint dead until the user toggled it or restarted the app, so a
 * busy port now gets ~9 seconds of patience instead of one attempt.
 */
const BIND_RETRY_DELAYS_MS = [300, 600, 1_200, 2_400, 4_800];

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
const SERVER_INSTRUCTIONS = [
  "Ensemble (同台) is a local multi-identity browser workbench for testing permission systems.",
  "It stores sites, accounts (tool names say \"identity\"; each has its own sign-in state), views,",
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

/**
 * A deliberately small MCP server over loopback HTTP.
 *
 * It answers the JSON-RPC subset every client needs (initialize, tools/list,
 * tools/call, ping) and stays stateless, so there is no session to leak or expire.
 * The full MCP SDK would add a dependency tree to the packaged app for very little
 * benefit here; this file is the entire protocol surface.
 */
export class McpServer {
  private server: Server | null = null;
  private running = false;
  /** True between the first bind attempt and the last one settling. */
  private starting = false;
  private lastError: string | undefined;
  /** errno code behind `lastError`; only a busy port is worth another attempt. */
  private lastErrorKind: string | undefined;
  private settings: McpSettings;
  /** Port the current socket is on, kept after close so status() stays readable. */
  private cachedPort = 0;
  /**
   * Origins the user allowed "for this session" in the authorization window.
   *
   * In memory only, and cleared when the endpoint stops: the answer was given
   * about this run, so it should not survive a restart as if it were permanent.
   */
  private sessionGrants = new Set<string>();

  constructor(
    private readonly options: {
      settingsPath: string;
      auditPath: string;
      service: WorkspaceService;
      appVersion: string;
      /** Default endpoint port when nothing is stored; see {@link DEV_DEFAULT_PORT}. */
      defaultPort?: number;
      /**
       * The in-app browser surface. Optional so the server can be constructed in
       * tests without an Electron window; when absent the browser tools report
       * that the surface is unavailable instead of crashing.
       */
      embedded?: EmbeddedSurface;
      /**
       * Account bundles need file IO, which lives in the main process. Injected
       * so the MCP server stays constructible in a plain Node test.
       */
      exportAccounts?: (input: {
        siteIds: string[];
        identityIds: string[];
        passphrase?: string;
        note?: string;
      }) => Promise<{ path: string; counts: { sites: number; accounts: number; withPasswords: number } }>;
      previewAccounts?: (path: string) => unknown;
      importAccounts?: (path: string, passphrase?: string) => unknown;
      /**
       * Opens a tab for a flow run. The MCP layer cannot create a page bound to
       * an identity's partition by itself, so the main process does it — the
       * same path the UI's run button takes.
       */
      createFlowTab?: (
        flow: Flow,
        identityId?: string,
      ) => Promise<{ tabId: string; identityId?: string }>;
      /**
       * Applies a settings patch the way the settings page does.
       *
       * Writing settings is not just a store update: theme, locale, page zoom
       * and the proxy all have live side effects in the main process, plus the
       * workspace broadcast that repaints the UI. A tool that called
       * `service.saveSettings` directly would persist the value and leave the
       * running app on the old theme/proxy, which reads as "the change did
       * nothing". Injected so both entry points share one implementation.
       *
       * Optional: a plain-Node caller (tests, a future CLI) has no Electron side
       * effects to run, and then only the persisted value changes.
       */
      updateSettings?: (patch: SettingsPatch) => SettingsPatch | Promise<SettingsPatch>;
      onChange?: () => void;
      /**
       * Asks the person before an AI call reaches a signed-in page.
       *
       * Injected rather than owned: the question is a window, and the MCP server
       * is deliberately constructible without Electron. The resolver returns the
       * user's answer, or `deny` when nobody answered in time. Absent means there
       * is no way to ask (a plain-Node test, headless automation), so a refusal
       * stays a refusal.
       */
      approve?: (input: {
        tool: string;
        summary: string;
        origin: string;
        siteName: string;
        context: string;
        tabTitle: string;
        /** i18n key naming what the call is about to do. */
        actionKey: string;
        actionParams?: Record<string, string>;
      }) => Promise<AiApprovalDecision>;
      /**
       * One AI action was aimed at a page, whether it succeeded or was refused.
       *
       * The audit log already records every call; this is the live signal the
       * dock needs, because "the AI is touching this site right now" is only
       * useful while it is happening.
       */
      onPageAction?: (event: {
        tool: string;
        tabId: string;
        origin: string;
        ok: boolean;
        originAuthorized: boolean;
        siteId?: string;
        identityId?: string;
        profileId?: string;
        clean?: boolean;
        tabTitle?: string;
        summary?: string;
        details?: AiActivityDetail[];
        approval?: AiApprovalOutcome;
        error?: string;
      }) => void;
    },
  ) {
    this.settings = loadMcpSettings(options.settingsPath, options.defaultPort);
  }

  settingsSnapshot(): McpSettings {
    return { ...this.settings };
  }

  /**
   * Port the socket is actually bound to.
   *
   * When the stored port is 0 the OS assigns one, and when a bind fails the
   * stored port is a lie. Reporting the live address keeps `status()` honest —
   * a client that trusted the configured number would post into the void.
   */
  private boundPort(): number | undefined {
    const address = this.server?.address();
    if (address && typeof address !== "string") return address.port;
    return this.cachedPort > 0 ? this.cachedPort : undefined;
  }

  status(): McpStatus {
    const port = this.boundPort() ?? this.settings.port;
    return {
      enabled: this.settings.enabled,
      running: this.running,
      starting: this.starting,
      port,
      url: `http://127.0.0.1:${port}/mcp`,
      token: this.settings.token,
      allowWrite: this.settings.allowWrite,
      allowRun: this.settings.allowRun,
      allowDelete: this.settings.allowDelete,
      aiMode: this.settings.aiMode,
      aiOrigins: [...this.settings.aiOrigins],
      aiSessionOrigins: [...this.sessionGrants],
      toolCount: this.toolList().length,
      ...(this.lastError ? { error: this.lastError } : {}),
    };
  }

  async update(patch: {
    enabled?: boolean;
    port?: number;
    allowWrite?: boolean;
    allowRun?: boolean;
    allowDelete?: boolean;
    /** Which policy the stored origin list is read under. */
    aiMode?: "allowlist" | "denylist" | "allow-all" | "deny-all";
    /** Adds or removes one origin from the stored list. */
    aiOrigin?: { origin: string; allowed: boolean };
    /** Adds several origins in one write; duplicates and malformed entries are dropped. */
    aiOriginsAdd?: string[];
    rotateToken?: boolean;
  }): Promise<McpStatus> {
    const next: McpSettings = { ...this.settings };
    if (patch.enabled !== undefined) next.enabled = patch.enabled;
    if (patch.allowWrite !== undefined) next.allowWrite = patch.allowWrite;
    if (patch.allowRun !== undefined) next.allowRun = patch.allowRun;
    if (patch.allowDelete !== undefined) next.allowDelete = patch.allowDelete;
    if (patch.aiMode !== undefined) {
      if (!AI_DAILY_MODES.includes(patch.aiMode)) throw new Error("未知的 AI 权限策略");
      // The list is deliberately untouched here. A user who switches to "allow
      // all" for an afternoon and back must find their addresses still there.
      next.aiMode = patch.aiMode;
    }
    if (patch.aiOrigin) {
      const { origin, allowed } = patch.aiOrigin;
      if (!isOriginString(origin)) throw new Error("AI 权限只接受 http(s) 来源");
      next.aiOrigins = allowed
        ? [...new Set([...next.aiOrigins, origin])]
        : next.aiOrigins.filter((item) => item !== origin);
      // An explicit revoke also cancels a session grant: otherwise "撤销" in the
      // panel would appear to do nothing until the app restarted, because the
      // grant kept the origin open.
      if (!allowed) this.sessionGrants.delete(origin);
    }
    if (patch.aiOriginsAdd) {
      // Malformed entries are dropped rather than thrown on: this arrives from a
      // bulk action over the user's own bookmarks, and one bad address must not
      // cancel the other thirty. The single-add path above still throws, because
      // there the user typed the value and needs to hear about it.
      const valid = patch.aiOriginsAdd.filter((item): item is string => isOriginString(item));
      next.aiOrigins = [...new Set([...next.aiOrigins, ...valid])];
    }
    if (patch.rotateToken) next.token = newMcpToken();
    if (patch.port !== undefined) next.port = clampPort(patch.port);

    const portChanged = next.port !== this.settings.port;
    this.settings = next;
    saveMcpSettings(this.options.settingsPath, next);

    if (portChanged || !next.enabled) await this.stop();
    if (next.enabled) await this.start();
    this.options.onChange?.();
    return this.status();
  }

  /**
   * Binds the endpoint, waiting out a port that is still being released.
   *
   * Only EADDRINUSE is retried: a port that is merely busy heals by waiting,
   * while EACCES and friends will fail identically however long we wait, and
   * retrying them would just delay the error the user needs to see.
   */
  async start(): Promise<void> {
    if (!this.settings.enabled || this.server) return;
    this.lastError = undefined;
    this.lastErrorKind = undefined;
    this.starting = true;
    try {
      for (let attempt = 0; attempt <= BIND_RETRY_DELAYS_MS.length; attempt += 1) {
        // The user may switch the endpoint off while a retry is waiting.
        if (!this.settings.enabled) return;
        if (await this.tryBind()) return;
        if (this.lastErrorKind !== "EADDRINUSE") return;
        const delay = BIND_RETRY_DELAYS_MS[attempt];
        if (delay === undefined) return;
        console.warn(`[mcp] port ${this.settings.port} is busy, retrying in ${delay}ms`);
        // Let the UI say "starting" instead of "not running" with no reason.
        this.options.onChange?.();
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    } finally {
      this.starting = false;
      this.options.onChange?.();
    }
  }

  /** One bind attempt; resolves true once the socket is listening. */
  private async tryBind(): Promise<boolean> {
    const server = createServer((request, response) => {
      void this.handle(request, response);
    });
    return new Promise<boolean>((resolve) => {
      const onError = (error: NodeJS.ErrnoException) => {
        server.removeListener("listening", onListening);
        server.close();
        this.server = null;
        this.running = false;
        this.lastError = error.message;
        this.lastErrorKind = error.code;
        console.error("[mcp] failed to bind", this.settings.port, error.message);
        resolve(false);
      };
      const onListening = () => {
        server.removeListener("error", onError);
        this.server = server;
        this.running = true;
        this.lastErrorKind = undefined;
        const address = server.address();
        this.cachedPort =
          address && typeof address !== "string" ? address.port : this.settings.port;
        console.log(`[mcp] listening on http://127.0.0.1:${this.cachedPort}/mcp`);
        resolve(true);
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(this.settings.port, "127.0.0.1");
    });
  }

  /**
   * Closing must release the socket before the process exits. If a client keeps a
   * connection open, `close()` alone waits for it forever, so connections are
   * destroyed first. This is what guarantees no MCP residue after quitting.
   */
  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.running = false;
    // Session grants belong to a running endpoint: "for this session" was said
    // about the connection the AI is using, so stopping it ends them. Anything
    // the user wants permanent went into the stored list instead.
    this.sessionGrants.clear();
    if (!server) return;
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      // A second safety net for sockets registered after closeAllConnections.
      setTimeout(resolve, 1_500).unref?.();
    });
  }

  private allowedHost(request: IncomingMessage): boolean {
    const host = request.headers.host;
    if (!host) return false;
    // The Host header must name the port the socket is really on: with a stored
    // port of 0 the configured value says nothing about where the server listens.
    const port = this.boundPort() ?? this.cachedPort;
    const allowed = [`127.0.0.1:${port}`, `localhost:${port}`];
    return allowed.includes(host.toLowerCase());
  }

  private allowedOrigin(request: IncomingMessage): boolean {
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

  private authorized(request: IncomingMessage): boolean {
    const header = request.headers.authorization;
    if (!header?.startsWith("Bearer ")) return false;
    return timingSafeToken(header.slice(7).trim(), this.settings.token);
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const send = (status: number, body?: unknown, headers: Record<string, string> = {}) => {
      const payload = body === undefined ? "" : JSON.stringify(body);
      response.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        ...headers,
      });
      response.end(payload);
    };

    // Loopback plus Host/Origin checks stop a web page from reaching this endpoint
    // through a DNS-rebinding or cross-origin request.
    if (!this.allowedHost(request) || !this.allowedOrigin(request)) {
      send(403, { error: "forbidden origin" });
      return;
    }
    if (!this.authorized(request)) {
      send(401, { error: "missing or invalid token" }, { "www-authenticate": "Bearer" });
      return;
    }

    const url = new URL(request.url ?? "/", `http://127.0.0.1:${this.settings.port}`);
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
              serverInfo: { name: "ensemble", version: this.options.appVersion },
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
          send(200, { jsonrpc: "2.0", id, result: { tools: this.toolList() } });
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
          const tool = this.tools().find((item) => item.name === params.name);
          if (!tool) {
            /*
             * 名字没对上不是死路：调用方凭印象写出的名字往往只差一点。把最相近
             * 的几个摆出来，下一次调用就对得上；只说「没有这个工具」，调用方
             * 只能回去把整份工具列表再读一遍。只在对外广播的名字里找——隐藏的
             * 兼容别名不会被「建议」出来。
             */
            const close = suggestNames(
              String(params.name ?? ""),
              this.toolList().map((item) => item.name),
            );
            const hint =
              close.length > 0 ? `。没有这个名字的工具；你是不是想调用：${close.join(" / ")}` : "";
            send(200, {
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: `unknown tool: ${params.name ?? ""}${hint}` },
            });
            return;
          }
          const gate = this.gate(tool);
          if (gate) {
            this.audit(tool.name, params.arguments, false, gate);
            send(200, {
              jsonrpc: "2.0",
              id,
              result: { content: [{ type: "text", text: gate }], isError: true },
            });
            return;
          }
          // 别名先换成规范名：之后的校验、闸门与工具本身只认规范名。
          const canonical = canonicalArguments(tool, params.arguments ?? {});
          if (canonical.conflict) {
            this.audit(tool.name, params.arguments, false, canonical.conflict);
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
            this.audit(tool.name, canonical.args, false, normalized);
            send(200, {
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: normalized },
            });
            return;
          }
          const args = normalized;
          const missing = this.missingArguments(tool, args);
          if (missing.length > 0) {
            // Validated here rather than inside each tool: a tool that silently
            // ran with an empty selector would click whatever happened to be
            // first on the page, which is worse than a protocol error.
            const messageText = `缺少必填参数：${missing.join(", ")}`;
            this.audit(tool.name, args, false, messageText);
            send(200, {
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: messageText },
            });
            return;
          }
          const unknown = this.unknownArguments(tool, args);
          if (unknown.length > 0) {
            const declared = Object.keys(
              (tool.inputSchema["properties"] ?? {}) as Record<string, unknown>,
            );
            const messageText = unknownArgumentsMessage(
              unknown,
              suggestionsFor(unknown, [...declared, ...Object.keys(tool.argumentAliases ?? {})]),
            );
            this.audit(tool.name, args, false, messageText);
            send(200, {
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: messageText },
            });
            return;
          }
          // The origin gate sits here rather than inside each tool so a new
          // input tool cannot forget it: it only has to declare `inputTarget`.
          const origin = this.originGate(tool, args);
          const verdict = origin ? await this.resolveOriginGate(tool, origin, args) : {};
          if (verdict.refusal) {
            const page = this.notePageAction(tool, args, false, false, verdict.approval, verdict.refusal);
            this.audit(tool.name, args, false, verdict.refusal, page);
            send(200, {
              jsonrpc: "2.0",
              id,
              result: { content: [{ type: "text", text: verdict.refusal }], isError: true },
            });
            return;
          }
          try {
            /*
             * An AI page operation silences only a page that is making sound
             * right now, and only for the duration of the action.
             *
             * `muteForAi` leaves pages that have never been audible completely
             * alone — a mute nobody could hear would just plant a muted state
             * the tab strip would show. Whatever it does mute is tagged, and
             * the `finally` below lifts exactly that mute when the action
             * ends, so the page's sound state comes out as it went in. The
             * explicit mute tool is exempt: auto-muting before an unmute
             * would undo the call it is about to make. Applying this after the
             * approval decision means a refused call does not silence
             * anything.
             */
            let aiMutedPageId: string | undefined;
            try {
              const pageId = tool.pageTarget?.(args) ?? tool.inputTarget?.(args);
              if (pageId && tool.name !== "set_browser_muted") {
                this.options.embedded?.muteForAi?.(pageId);
                aiMutedPageId = pageId;
              }
              // Any AI page activity keeps that page's performance sampler
              // alive, so the cost of the operation itself lands in the
              // window the agent will read afterwards. A refused call never
              // reaches here: nothing happened, nothing to sample.
              if (pageId) this.options.embedded?.noteAiActivity?.(pageId);
            } catch {
              // A tab lookup that fails must not turn the tool call into a failure.
            }
            let output: unknown;
            try {
              output = await tool.run(args);
            } finally {
              // Runs on failure too: a timed-out read must not leave the page
              // silent behind it. Pages the mute never touched restore as
              // no-ops.
              if (aiMutedPageId) this.options.embedded?.restoreAfterAi?.(aiMutedPageId);
            }
            const page = this.notePageAction(
              tool,
              args,
              true,
              true,
              verdict.approval,
              undefined,
              output,
            );
            this.audit(
              tool.name,
              this.auditArgs(args, output),
              true,
              undefined,
              page,
            );
            // The client sees the same result minus storage internals. The
            // default profile's partition literally contains "clean", and a
            // model reading it has no way to know that is a legacy name.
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
            const page = this.notePageAction(tool, args, false, true);
            this.audit(tool.name, args, false, messageText, page);
            send(200, {
              jsonrpc: "2.0",
              id,
              result: { content: [{ type: "text", text: messageText }], isError: true },
            });
          }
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
   * Names from the schema's `required` list that are absent or blank.
   *
   * Only presence is checked, not types: the schemas here are hand-written JSON
   * Schema fragments and every tool coerces its own arguments. This is the last
   * guard against a request that would otherwise act on an empty selector.
   */
  private missingArguments(tool: ToolDefinition, args: Record<string, unknown>): string[] {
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
  private unknownArguments(tool: ToolDefinition, args: Record<string, unknown>): string[] {
    if (tool.inputSchema["additionalProperties"] !== false) return [];
    const properties = tool.inputSchema["properties"];
    if (!properties || typeof properties !== "object") return [];
    const known = new Set(Object.keys(properties as Record<string, unknown>));
    return Object.keys(args).filter((key) => !known.has(key));
  }

  private gate(tool: ToolDefinition): string | undefined {
    if (tool.kind === "read") return undefined;
    if (tool.kind === "write" && !this.settings.allowWrite) {
      return "写入权限已关闭，请在 Ensemble 设置的「AI 接入」里开启。";
    }
    if (tool.kind === "run" && !this.settings.allowRun) {
      return "运行权限已关闭，请在 Ensemble 设置的「AI 接入」里开启。";
    }
    if (tool.kind === "danger" && !this.settings.allowDelete) {
      return "删除权限已关闭，请在 Ensemble 设置的「AI 接入」里开启。";
    }
    return undefined;
  }

  /**
   * The per-origin check for tools that send input to a page.
   *
   * Returns the page the tool names and the gate's verdict on it. Separated from
   * the refusal message because an unlisted origin is not a dead end any more:
   * the caller may ask the user about it, and that decision has to be made with
   * the same page facts the policy used.
   *
   * A tool that declares `inputTarget` but whose surface cannot report the
   * page's context is refused by the caller — the safe direction when the gate
   * cannot see what it guards.
   */
  private originGate(
    tool: ToolDefinition,
    args: Record<string, unknown>,
  ): { tabId: string; page: AiPageContext; denial?: AiWriteDenial } | undefined {
    if (!tool.inputTarget) return undefined;
    const surface = this.options.embedded;
    if (!surface) return undefined;
    let tabId: string | undefined;
    try {
      tabId = tool.inputTarget(args);
    } catch {
      // The tab lookup itself failed; the tool will report that properly.
      return undefined;
    }
    if (!tabId) return undefined;
    if (!surface.aiPageContext) {
      return { tabId, page: { origin: "" }, denial: "unknown-origin" };
    }
    const page = surface.aiPageContext(tabId);
    const denial = aiWriteDenial(page, this.aiPolicyArgs());
    return { tabId, page, ...(denial ? { denial } : {}) };
  }

  /**
   * Turns a gate verdict into either "go ahead" or the text to refuse with.
   *
   * Only one denial is worth asking about: an origin the user never decided on.
   * A blocklist entry and a whole-profile "deny all" are decisions the user
   * already made — re-asking them on every call would be nagging, and the answer
   * would have nowhere to go that the policy does not already say. A page with
   * no usable origin is not a place to operate on at all.
   */
  private async resolveOriginGate(
    tool: ToolDefinition,
    gate: { tabId: string; page: AiPageContext; denial?: AiWriteDenial },
    args: Record<string, unknown>,
  ): Promise<{ refusal?: string; approval?: AiApprovalOutcome }> {
    const denial = gate.denial;
    if (!denial) return {};
    const message = aiWriteDenialMessage(denial, gate.page.origin);
    if (denial !== "daily-origin-unauthorized" || !this.options.approve) {
      return { refusal: message };
    }
    const surface = this.options.embedded;
    const facts = surface?.actionFacts?.(gate.tabId);
    const action = this.approvalAction(tool, args);
    const decision = await this.options.approve({
      tool: tool.name,
      // The window translates `actionKey`; this plain-language fallback is only
      // what the log and the audit file keep, where the reader is the user
      // scanning a history rather than a renderer with an i18n table.
      summary: describeToolAction(tool.name, args),
      origin: gate.page.origin,
      siteName: this.siteNameOf(gate.page.origin),
      context: this.contextOf(facts),
      tabTitle: facts?.title ?? "",
      actionKey: action.actionKey,
      ...(action.actionParams ? { actionParams: action.actionParams } : {}),
    });
    switch (decision) {
      case "allow-once":
        return { approval: decision };
      case "allow-session":
        // Memory only. The user said "this session"; writing it to disk would
        // silently upgrade the answer to one they did not give.
        this.sessionGrants.add(gate.page.origin);
        this.options.onChange?.();
        return { approval: decision };
      case "allow-always": {
        // The stored list is what the settings page edits, so "always" goes
        // there — one place to change your mind, and it survives a restart.
        const origins = [...new Set([...this.settings.aiOrigins, gate.page.origin])];
        this.settings = { ...this.settings, aiOrigins: origins };
        saveMcpSettings(this.options.settingsPath, this.settings);
        this.options.onChange?.();
        return { approval: decision };
      }
      case "deny":
        return {
          refusal: `用户拒绝了这次操作，来源 ${gate.page.origin} 仍为只读。请停下来把情况告诉用户，不要重试，也不要换一个工具绕过。`,
          approval: decision,
        };
    }
  }

  /** One line naming what the call is about to do, for the authorization window. */
  private approvalAction(
    tool: ToolDefinition,
    args: Record<string, unknown>,
  ): { actionKey: string; actionParams?: Record<string, string> } {
    const named = (value: unknown): string | undefined =>
      typeof value === "string" && value.trim() ? value.trim() : undefined;
    const target =
      named(args["label"]) ?? named(args["text"]) ?? named(args["selector"]) ?? named(args["role"]);
    switch (tool.name) {
      case "click_browser_element":
        return target
          ? { actionKey: "app.aiApprovalActionClick", actionParams: { target } }
          : { actionKey: "app.aiApprovalActionClickPage" };
      case "type_browser_text":
        // The text itself is never carried: it may be a password the AI is about
        // to type, and the window is a renderer. Naming the field is enough for
        // the person to decide.
        return target
          ? { actionKey: "app.aiApprovalActionType", actionParams: { target } }
          : { actionKey: "app.aiApprovalActionTypePage" };
      case "fill_browser_form":
        return { actionKey: "app.aiApprovalActionFillForm" };
      case "fill_browser_login":
        return { actionKey: "app.aiApprovalActionFillLogin" };
      case "evaluate_browser_page":
        return { actionKey: "app.aiApprovalActionEvaluate" };
      case "run_flow":
        return {
          actionKey: "app.aiApprovalActionFlow",
          ...(named(args["flowName"]) ? { actionParams: { target: named(args["flowName"])! } } : {}),
        };
      default:
        return { actionKey: "app.aiApprovalActionGeneric" };
    }
  }

  /** Site name for an origin, or "" when the workspace has no site there. */
  private siteNameOf(origin: string): string {
    try {
      return this.options.service.findSiteByOrigin(origin)?.name ?? "";
    } catch {
      return "";
    }
  }

  /**
   * Which profile or account the page belongs to, in words.
   *
   * The window shows this so a decision about "this site" is made knowing what
   * is signed in there — an origin alone does not say whether it is the everyday
   * profile or a test account's session.
   */
  private contextOf(facts: { identityId?: string; profileId?: string; clean?: boolean } | undefined): string {
    if (!facts) return "";
    try {
      if (facts.identityId) {
        const identity = this.options.service.findIdentity(facts.identityId);
        return identity ? `账号 · ${identity.name}` : "账号";
      }
      if (facts.clean) return "干净身份";
      const snapshot = this.options.service.snapshot();
      const profile = (snapshot.settings.profiles ?? []).find((item) => item.id === facts.profileId);
      return profile ? `身份 · ${profile.name}` : "默认身份";
    } catch {
      return "";
    }
  }

  /**
   * The allow list plus the addresses the workspace already knows.
   *
   * `knownUrls` is what makes navigation checkable at all: a site's base URL and
   * a bookmark are destinations the user named, so moving there is not the AI
   * being talked into something by a page.
   */
  private aiPolicyArgs(): { dailyMode: AiDailyMode; listedOrigins: string[]; knownUrls: string[] } {
    let knownUrls: string[] = [];
    try {
      const snapshot = this.options.service.snapshot();
      knownUrls = [
        ...snapshot.sites.map((site) => site.baseUrl),
        ...snapshot.bookmarks.map((bookmark) => bookmark.url),
      ];
    } catch {
      knownUrls = [];
    }
    return {
      dailyMode: this.settings.aiMode,
      listedOrigins: aiEffectiveOrigins(
        this.settings.aiMode,
        this.settings.aiOrigins,
        this.sessionGrants,
      ),
      knownUrls,
    };
  }

  /**
   * The arguments as they may be written to the audit log.
   *
   * A tool reports `secret: true` when it typed into a password field: the
   * parameter is called `text`, so name-based redaction cannot see it, and a
   * brand-new credential (creating a tenant account) has no stored value that
   * `fill_browser_login` could use instead.
   */
  private auditArgs(args: unknown, output: unknown): unknown {
    if (typeof args !== "object" || args === null) return args;
    const masked: Record<string, unknown> = { ...(args as Record<string, unknown>) };
    const result = output as { secret?: unknown; filled?: Array<{ secret?: unknown }> } | null;
    if (typeof result === "object" && result !== null && result.secret === true) {
      if (typeof masked["text"] === "string") masked["text"] = "[redacted]";
      return masked;
    }
    // A form fill reports one entry per field. Only the fields that turned out to
    // be password inputs get masked; the rest of the form is ordinary text and
    // stays readable in the log.
    const secrets = new Set<number>();
    if (typeof result === "object" && result !== null && Array.isArray(result.filled)) {
      result.filled.forEach((item, index) => {
        if (item?.secret === true) secrets.add(index);
      });
    }
    if (secrets.size === 0 || !Array.isArray(masked["fields"])) return masked;
    masked["fields"] = (masked["fields"] as unknown[]).map((field, index) => {
      if (!secrets.has(index) || typeof field !== "object" || field === null) return field;
      return { ...(field as Record<string, unknown>), value: "[redacted]" };
    });
    return masked;
  }

  private audit(
    tool: string,
    args: unknown,
    ok: boolean,
    error?: string,
    page?: { origin: string; tabId: string },
  ): void {
    try {
      mkdirSync(dirname(this.options.auditPath), { recursive: true });
      appendFileSync(
        this.options.auditPath,
        `${JSON.stringify({
          at: new Date().toISOString(),
          tool,
          args: redactMcpArgs(args),
          ok,
          // Which site and which page the call touched, not just which tool ran.
          // Reading the log to answer "what did the AI do on this site / in this
          // window" is the point of having one; without the tab id the answer
          // needs a join against time windows as soon as two windows are open.
          ...(page ? { origin: page.origin, tabId: page.tabId } : {}),
          ...(error ? { error } : {}),
        })}\n`,
        { encoding: "utf8", mode: 0o600 },
      );
    } catch {
      // Audit logging must never break a tool call.
    }
  }

  /**
   * The page a tool is about to act on, if it names one.
   *
   * Reported to the live listener as well, so the dock can show that an AI is
   * working in a page while it happens rather than only in the log afterwards.
   *
   * Both the origin and the tab id come back: the origin answers "which site did
   * the AI touch" (the permission unit), the tab answers "which page" (the unit
   * the dock's badge counts and the unit a reader of the log actually wants when
   * two windows of one site are open).
   */
  /**
   * One call's arguments and result, small enough to keep in the activity log.
   *
   * Arguments go through the same secret handling as the audit log first. A
   * typed value is always masked: `type_browser_text`'s `text` may be a password
   * the AI was handed, and the detail view is a renderer surface.
   */
  private activityDetail(
    tool: string,
    args: Record<string, unknown>,
    output: unknown,
  ): AiActivityDetail {
    const masked = this.auditArgs(args, output);
    const redacted =
      typeof masked === "object" && masked !== null
        ? (redactMcpArgs(masked) as Record<string, unknown>)
        : {};
    if (tool === "type_browser_text" && "text" in redacted) redacted["text"] = "[redacted]";
    const bounded = boundActivityValue(redacted) as Record<string, unknown>;
    const result = previewActivityResult(output);
    return {
      at: new Date().toISOString(),
      ...(Object.keys(bounded).length ? { args: bounded } : {}),
      ...(result ? { result } : {}),
    };
  }

  private notePageAction(
    tool: ToolDefinition,
    args: Record<string, unknown>,
    ok: boolean,
    originAuthorized: boolean,
    approval?: AiApprovalOutcome,
    error?: string,
    output?: unknown,
  ): { origin: string; tabId: string } | undefined {
    const records = tool.recordsPageAction ?? Boolean(tool.inputTarget);
    if (!records || !this.options.embedded?.aiPageContext) return undefined;
    const target = tool.pageTarget ?? tool.inputTarget;
    if (!target) return undefined;
    let tabId: string | undefined;
    let origin = "";
    let facts: ReturnType<NonNullable<EmbeddedSurface["actionFacts"]>> | undefined;
    try {
      tabId = target(args);
      if (!tabId) return undefined;
      origin = this.options.embedded.aiPageContext(tabId).origin;
      // The richer facts are optional on the surface, so a caller that cannot
      // provide them logs the call with just the origin rather than failing.
      facts = this.options.embedded.actionFacts?.(tabId);
    } catch {
      return undefined;
    }
    if (!origin) return undefined;
    try {
      this.options.onPageAction?.({
        tool: tool.name,
        tabId,
        origin,
        ok,
        originAuthorized,
        ...(facts?.siteId ? { siteId: facts.siteId } : {}),
        ...(facts?.identityId ? { identityId: facts.identityId } : {}),
        ...(facts?.profileId ? { profileId: facts.profileId } : {}),
        ...(facts?.clean ? { clean: true } : {}),
        ...(facts?.title ? { tabTitle: facts.title } : {}),
        // Built here, from the same formatter the authorization card uses, so
        // "what the AI asked to do" and "what it did" are the same sentence.
        summary: describeToolAction(tool.name, args),
        ...(ok || error ? { details: [this.activityDetail(tool.name, args, output)] } : {}),
        ...(approval ? { approval } : {}),
        ...(error ? { error } : {}),
      });
    } catch {
      // A listener that throws must not turn a successful action into a failure.
    }
    return { origin, tabId };
  }

  private toolList(): Array<{
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
  }> {
    return this.tools()
      .filter((tool) => !tool.hidden)
      .map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      }));
  }

  /**
   * Executes a tool by name, the way a compatibility alias hands off.
   *
   * Gates and entry validation do not run again: the alias call already passed
   * them, and the alias carries the canonical tool's kind and page targets.
   * Argument aliases do run, so an old parameter name reaches `run` under the
   * canonical one.
   */
  private runNamed(name: string, args: Record<string, unknown>): unknown | Promise<unknown> {
    const tool = this.tools().find((item) => item.name === name);
    if (!tool) throw new Error(`内部错误：找不到工具 ${name}`);
    return tool.run(canonicalArguments(tool, args).args);
  }

  private tools(): ToolDefinition[] {
    const ctx = this.toolContext();
    // 旧名字的兼容别名在数组拼完后由 `legacyAliases` 统一追加。
    const current: ToolDefinition[] = [
      ...workspaceTools(ctx),
      ...externalTools(ctx),
      ...bookmarksFlowsTools(ctx),
      ...browserNavTools(ctx),
      ...browserInspectTools(ctx),
      ...browserActionsTools(ctx),
      ...browserLayoutTools(ctx),
    ];
    return [...current, ...legacyAliases(current, (name, args) => this.runNamed(name, args))];
  }

  /**
   * The context the tool factory modules share.
   *
   * These are the closures that used to live at the top of `tools()`; they
   * keep reading `this.options` so the factories stay free of any reference
   * to the server class.
   */
  private toolContext(): ToolContext {
    const service = this.options.service;

    const siteSummary = (site: Site) => ({
      id: site.id,
      name: site.name,
      baseUrl: site.baseUrl,
      loginPath: site.loginPath,
      ...(site.authCheckPath ? { authCheckPath: site.authCheckPath } : {}),
      ...(site.authCheckSignedOut ? { authCheckSignedOut: site.authCheckSignedOut } : {}),
      // Both the explicit override and what it resolves to: a client asking
      // "will this site submit after filling" needs the answer, while one that
      // wants to change it needs to know whether a site-level value exists.
      ...(site.autoSubmit === undefined ? {} : { autoSubmit: site.autoSubmit }),
      autoSubmitEffective: service.effectiveAutoSubmit(site),
      // The origin the password was last used with; a different current origin
      // means filling will ask for confirmation first.
      lastOrigin: site.lastOrigin ?? null,
      // Existence only, the counterpart of `hasPassword` on an identity. Without
      // it a client sees `passwordMode: "inherit"` and cannot tell whether the
      // site actually holds a default — the dead end where autofill fails and
      // every visible field looks fine.
      defaultPasswordSet: Boolean(service.snapshot().credentials.site[site.id]),
      identityCount: service.snapshot().identities.filter((identity) => identity.siteId === site.id)
        .length,
      viewCount: service.snapshot().views.filter((view) => view.siteId === site.id).length,
    });

    const identitySummary = (identity: Identity) => ({
      id: identity.id,
      siteId: identity.siteId,
      name: identity.name,
      username: identity.username,
      role: identity.role,
      color: identity.color,
      engineId: identity.engineId ?? null,
      startPath: identity.startPath ?? null,
      passwordMode: identity.passwordMode,
      credentialFrom: identity.credentialFrom ?? null,
      hasPassword: Boolean(service.snapshot().credentials.identity[identity.id]),
      extraFields: identity.extraFields ?? [],
      note: identity.note ?? null,
    });

    const viewSummary = (view: View) => ({
      id: view.id,
      siteId: view.siteId,
      name: view.name,
      identityIds: view.identityIds,
      layoutId: view.layoutId,
      slotAssignments: view.slotAssignments,
      paths: view.paths,
    });

    const findSite = (id: unknown): Site => {
      const site = service.snapshot().sites.find((item) => item.id === id);
      if (!site) throw new Error(`站点不存在：${String(id)}`);
      return site;
    };
    const findIdentity = (id: unknown): Identity => {
      const identity = service.snapshot().identities.find((item) => item.id === id);
      if (!identity) throw new Error(`账号不存在：${String(id)}`);
      return identity;
    };
    const findView = (id: unknown): View => {
      const view = service.snapshot().views.find((item) => item.id === id);
      if (!view) throw new Error(`视图不存在：${String(id)}`);
      return view;
    };
    /**
     * `launch_*` 的 external 开关，只认真正的布尔值。把 "true"、1 这类值静默
     * 当成内置路径，调用方会以为开的是外部窗口。
     */
    const wantsExternal = (args: Record<string, unknown>): boolean => {
      const value = args["external"];
      if (value !== undefined && typeof value !== "boolean") {
        throw new Error("external 必须是布尔值");
      }
      return value === true;
    };

    // launch_* 默认落内置表面，与 browserTools 的浏览器工具共用同一条访问路径。
    const surface = () => this.embeddedSurface();
    /**
     * 账号在内置表面的起始地址：账号自己的起始路径优先，退回站点登录路径。
     * 与主进程内置浏览器打开账号页的推导保持一致，保证 launch_identity 与
     * 界面上点账号卡片落在同一个页面。
     */
    const embeddedIdentityStartUrl = (identity: Identity): string | undefined => {
      const site = identity.siteId
        ? service.snapshot().sites.find((item) => item.id === identity.siteId)
        : undefined;
      if (!site) return undefined;
      try {
        return joinUrl(site.baseUrl, identity.startPath || site.loginPath || "/");
      } catch {
        return undefined;
      }
    };

    const requireConfirm = (args: Record<string, unknown>, field = "confirm"): void => {
      if (args[field] !== true) {
        throw new Error(`这是破坏性操作，必须显式传 ${field}: true 才会执行。请先与用户确认。`);
      }
    };

    const identityDraftFrom = (siteId: string, item: Record<string, unknown>): IdentityDraft => {
      // An explicit credentialFrom wins over `password`: a reference reuses the
      // source identity's credentials, so a password here would be contradictory.
      const credentialFrom =
        typeof item["credentialFrom"] === "string" && item["credentialFrom"]
          ? item["credentialFrom"]
          : undefined;
      const draft: IdentityDraft = {
        siteId,
        name: String(item["name"] ?? ""),
        username: String(item["username"] ?? ""),
        role: typeof item["role"] === "string" ? item["role"] : "member",
        color: (item["color"] as IdentityDraft["color"]) ?? "slate",
        passwordMode: credentialFrom ? "reference" : item["password"] ? "custom" : "inherit",
        ...(credentialFrom ? { credentialFrom } : {}),
        startPath: typeof item["startPath"] === "string" ? item["startPath"] : "/",
        ...(typeof item["engineId"] === "string" ? { engineId: item["engineId"] } : {}),
        ...(Array.isArray(item["extraFields"])
          ? { extraFields: item["extraFields"] as IdentityDraft["extraFields"] }
          : {}),
        ...(typeof item["note"] === "string" ? { note: item["note"] } : {}),
      };
      return identityDraftSchema.parse(draft);
    };
    const tabId = (args: Record<string, unknown>): string =>
      surface().defaultTabId(
        typeof args["tabId"] === "string" && args["tabId"] ? args["tabId"] : undefined,
      );
    return {
      service,
      embedded: this.options.embedded,
      surface,
      tabId,
      siteSummary,
      identitySummary,
      viewSummary,
      findSite,
      findIdentity,
      findView,
      wantsExternal,
      embeddedIdentityStartUrl,
      requireConfirm,
      identityDraftFrom,
      browserOverview: () => this.browserOverview(),
      aiPolicyArgs: () => this.aiPolicyArgs(),
      runNamed: (name, args) => this.runNamed(name, args),
      exportAccounts: this.options.exportAccounts,
      importAccounts: this.options.importAccounts,
      previewAccounts: this.options.previewAccounts,
      createFlowTab: this.options.createFlowTab,
      updateSettings: this.options.updateSettings,
    };
  }

  /**
   * The embedded surface, or a readable refusal when the host has none.
   *
   * Launch tools open the embedded surface by default, so they go through the
   * same accessor as the browser tools: a host without an in-app browser (a
   * plain Node build) must answer with a clear error instead of crashing on an
   * undefined method lookup.
   */
  private embeddedSurface(): EmbeddedSurface {
    const embedded = this.options.embedded;
    if (!embedded) {
      throw new Error("内置浏览器不可用：这个桌面端没有提供页面表面。");
    }
    return embedded;
  }

  /**
   * The embedded browser's part of the workspace summary.
   *
   * Reports what is open, not the whole surface state: the summary is read
   * first and often, so it carries the few fields that answer "what can I work
   * on". A host without the surface is reported as such rather than omitted —
   * a missing key would read as "nothing is open".
   */
  private browserOverview(): Record<string, unknown> {
    if (!this.options.embedded) return { available: false };
    try {
      const state = this.options.embedded.state();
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
        views: (state.views ?? []).map((view) => ({ id: view.id, name: view.name, layoutId: view.layoutId })),
      };
    } catch (error) {
      return { available: false, note: (error as Error).message };
    }
  }
}

export { DEV_DEFAULT_PORT, EVALUATE_RESULT_MAX_BYTES, aiEffectiveOrigins, defaultMcpSettings, describeToolAction, loadMcpSettings, newMcpToken, previewActivityResult, redactMcpArgs, saveMcpSettings, withoutPartition } from "./settings-audit";
export type { EmbeddedSurface } from "./types";
