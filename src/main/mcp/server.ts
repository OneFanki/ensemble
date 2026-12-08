import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { WorkspaceService } from "@core/service";
import { AI_DAILY_MODES } from "@shared/ai-policy";
import type { Flow } from "@shared/flows";
import type {
  AiActivityDetail,
  AiApprovalDecision,
  AiApprovalOutcome,
  McpSettings,
  McpStatus,
  McpToolDiscovery,
  SettingsPatch,
} from "@shared/types";
import { buildAiPolicyArgs, type McpGovernanceHost } from "./approval-audit";
import { buildProgressiveToolList, type McpToolListEntry } from "./progressive";
import { buildBrowserOverview, handleMcpHttpRequest, type McpRpcHost } from "./rpc-dispatch";
import { canonicalArguments, legacyAliases } from "./schema-helpers";
import {
  clampPort,
  isOriginString,
  loadMcpSettings,
  newMcpToken,
  saveMcpSettings,
} from "./settings-audit";
import { createToolContext } from "./tool-context";
import { bookmarksFlowsTools } from "./tools/bookmarks-flows";
import { browserActionsTools } from "./tools/browser-actions";
import { browserInspectTools } from "./tools/browser-inspect";
import { browserLayoutTools } from "./tools/browser-layout";
import { browserNavTools } from "./tools/browser-nav";
import { externalTools } from "./tools/external";
import { workspaceTools } from "./tools/workspace";
import type { EmbeddedSurface, ToolContext, ToolDefinition } from "./types";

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
 * A deliberately small MCP server over loopback HTTP.
 *
 * It answers the JSON-RPC subset every client needs (initialize, tools/list,
 * tools/call, ping) and stays stateless, so there is no session to leak or expire.
 * The full MCP SDK would add a dependency tree to the packaged app for very little
 * benefit here; this file coordinates lifecycle, settings, and tool assembly while
 * delegating HTTP/JSON-RPC dispatch (`rpc-dispatch.ts`) and approval/audit
 * governance (`approval-audit.ts`).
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
      }) => Promise<{
        path: string;
        counts: { sites: number; accounts: number; withPasswords: number };
      }>;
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
    const allTools = this.fullToolList();
    const advertised = this.advertisedToolList();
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
      toolDiscovery: this.settings.toolDiscovery,
      aiMode: this.settings.aiMode,
      aiOrigins: [...this.settings.aiOrigins],
      aiSessionOrigins: [...this.sessionGrants],
      toolCount: allTools.length,
      advertisedToolCount: advertised.length,
      ...(this.lastError ? { error: this.lastError } : {}),
    };
  }

  async update(patch: {
    enabled?: boolean;
    port?: number;
    allowWrite?: boolean;
    allowRun?: boolean;
    allowDelete?: boolean;
    toolDiscovery?: McpToolDiscovery;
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
    if (patch.toolDiscovery !== undefined) {
      if (patch.toolDiscovery !== "progressive" && patch.toolDiscovery !== "full") {
        throw new Error("未知的 MCP 工具发现模式");
      }
      next.toolDiscovery = patch.toolDiscovery;
    }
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

  private governanceHost(): McpGovernanceHost {
    return {
      settingsPath: this.options.settingsPath,
      auditPath: this.options.auditPath,
      service: this.options.service,
      embedded: this.options.embedded,
      sessionGrants: this.sessionGrants,
      getSettings: () => this.settings,
      setSettings: (next) => {
        this.settings = next;
      },
      onChange: this.options.onChange,
      approve: this.options.approve,
      onPageAction: this.options.onPageAction,
    };
  }

  private rpcHost(): McpRpcHost {
    return {
      appVersion: this.options.appVersion,
      governance: this.governanceHost(),
      getSettings: () => this.settings,
      activePort: () => this.boundPort() ?? this.cachedPort,
      tools: () => this.tools(),
      fullToolList: () => this.fullToolList(),
      advertisedToolList: () => this.advertisedToolList(),
    };
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    await handleMcpHttpRequest(this.rpcHost(), request, response);
  }

  private fullToolList(): McpToolListEntry[] {
    return this.tools()
      .filter((tool) => !tool.hidden)
      .map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      }));
  }

  private advertisedToolList(): McpToolListEntry[] {
    if (this.settings.toolDiscovery === "progressive") {
      return buildProgressiveToolList(this.tools());
    }
    return this.fullToolList();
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

  private toolContext(): ToolContext {
    const governance = this.governanceHost();
    return createToolContext({
      service: this.options.service,
      embedded: this.options.embedded,
      surface: () => this.embeddedSurface(),
      browserOverview: () => buildBrowserOverview(this.options.embedded),
      aiPolicyArgs: () => buildAiPolicyArgs(governance),
      runNamed: (name, args) => this.runNamed(name, args),
      exportAccounts: this.options.exportAccounts,
      importAccounts: this.options.importAccounts,
      previewAccounts: this.options.previewAccounts,
      createFlowTab: this.options.createFlowTab,
      updateSettings: this.options.updateSettings,
    });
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
}

export {
  aiEffectiveOrigins,
  DEV_DEFAULT_PORT,
  defaultMcpSettings,
  describeToolAction,
  EVALUATE_RESULT_MAX_BYTES,
  loadMcpSettings,
  newMcpToken,
  previewActivityResult,
  redactMcpArgs,
  saveMcpSettings,
  withoutPartition,
} from "./settings-audit";
export type { EmbeddedSurface } from "./types";
