// MCP 工具工厂共享上下文构造器：从 server.ts 抽离，保持主类聚焦协议与闸门。
import type { WorkspaceService } from "@core/service";
import { joinUrl } from "@core/util/url";
import type { AiDailyMode } from "@shared/ai-policy";
import type { Flow } from "@shared/flows";
import { identityDraftSchema } from "@shared/schemas";
import type { Identity, IdentityDraft, SettingsPatch, Site, View } from "@shared/types";
import type { EmbeddedSurface, ToolContext } from "./types";

export interface ToolContextDeps {
  service: WorkspaceService;
  embedded?: EmbeddedSurface;
  surface: () => EmbeddedSurface;
  browserOverview: () => Record<string, unknown>;
  aiPolicyArgs: () => { dailyMode: AiDailyMode; listedOrigins: string[]; knownUrls: string[] };
  runNamed: (name: string, args: Record<string, unknown>) => unknown | Promise<unknown>;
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
  createFlowTab?: (
    flow: Flow,
    identityId?: string,
  ) => Promise<{ tabId: string; identityId?: string }>;
  updateSettings?: (patch: SettingsPatch) => SettingsPatch | Promise<SettingsPatch>;
}

export function createToolContext(deps: ToolContextDeps): ToolContext {
  const { service, surface } = deps;

  const siteSummary = (site: Site) => ({
    id: site.id,
    name: site.name,
    baseUrl: site.baseUrl,
    loginPath: site.loginPath,
    ...(site.authCheckPath ? { authCheckPath: site.authCheckPath } : {}),
    ...(site.authCheckSignedOut ? { authCheckSignedOut: site.authCheckSignedOut } : {}),
    ...(site.autoSubmit === undefined ? {} : { autoSubmit: site.autoSubmit }),
    autoSubmitEffective: service.effectiveAutoSubmit(site),
    lastOrigin: site.lastOrigin ?? null,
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

  const wantsExternal = (args: Record<string, unknown>): boolean => {
    const value = args["external"];
    if (value !== undefined && typeof value !== "boolean") {
      throw new Error("external 必须是布尔值");
    }
    return value === true;
  };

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
    embedded: deps.embedded,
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
    browserOverview: deps.browserOverview,
    aiPolicyArgs: deps.aiPolicyArgs,
    runNamed: deps.runNamed,
    exportAccounts: deps.exportAccounts,
    importAccounts: deps.importAccounts,
    previewAccounts: deps.previewAccounts,
    createFlowTab: deps.createFlowTab,
    updateSettings: deps.updateSettings,
  };
}
