import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { WorkspaceService } from "@core/service";
import {
  type AiDailyMode,
  type AiPageContext,
  type AiWriteDenial,
  aiWriteDenial,
  aiWriteDenialMessage,
} from "@shared/ai-policy";
import type {
  AiActivityDetail,
  AiApprovalDecision,
  AiApprovalOutcome,
  McpSettings,
} from "@shared/types";
import {
  aiEffectiveOrigins,
  boundActivityValue,
  describeToolAction,
  previewActivityResult,
  redactMcpArgs,
  saveMcpSettings,
} from "./settings-audit";
import type { EmbeddedSurface, ToolDefinition } from "./types";

export interface McpGovernanceHost {
  readonly settingsPath: string;
  readonly auditPath: string;
  readonly service: WorkspaceService;
  readonly embedded?: EmbeddedSurface;
  readonly sessionGrants: Set<string>;
  getSettings(): McpSettings;
  setSettings(next: McpSettings): void;
  onChange?: () => void;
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
export function originGate(
  host: McpGovernanceHost,
  tool: ToolDefinition,
  args: Record<string, unknown>,
): { tabId: string; page: AiPageContext; denial?: AiWriteDenial } | undefined {
  if (!tool.inputTarget) return undefined;
  const surface = host.embedded;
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
  const denial = aiWriteDenial(page, buildAiPolicyArgs(host));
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
export async function resolveOriginGate(
  host: McpGovernanceHost,
  tool: ToolDefinition,
  gate: { tabId: string; page: AiPageContext; denial?: AiWriteDenial },
  args: Record<string, unknown>,
): Promise<{ refusal?: string; approval?: AiApprovalOutcome }> {
  const denial = gate.denial;
  if (!denial) return {};
  const message = aiWriteDenialMessage(denial, gate.page.origin);
  if (denial !== "daily-origin-unauthorized" || !host.approve) {
    return { refusal: message };
  }
  const surface = host.embedded;
  const facts = surface?.actionFacts?.(gate.tabId);
  const action = approvalAction(tool, args);
  const decision = await host.approve({
    tool: tool.name,
    // The window translates `actionKey`; this plain-language fallback is only
    // what the log and the audit file keep, where the reader is the user
    // scanning a history rather than a renderer with an i18n table.
    summary: describeToolAction(tool.name, args),
    origin: gate.page.origin,
    siteName: siteNameOf(host.service, gate.page.origin),
    context: contextOf(host.service, facts),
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
      host.sessionGrants.add(gate.page.origin);
      host.onChange?.();
      return { approval: decision };
    case "allow-always": {
      // The stored list is what the settings page edits, so "always" goes
      // there — one place to change your mind, and it survives a restart.
      const current = host.getSettings();
      const origins = [...new Set([...current.aiOrigins, gate.page.origin])];
      const next = { ...current, aiOrigins: origins };
      host.setSettings(next);
      saveMcpSettings(host.settingsPath, next);
      host.onChange?.();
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
export function approvalAction(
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
    case "run_browser_script":
      return { actionKey: "app.aiApprovalActionEvaluate" };
    case "run_flow": {
      const flowName = named(args["flowName"]);
      return {
        actionKey: "app.aiApprovalActionFlow",
        ...(flowName ? { actionParams: { target: flowName } } : {}),
      };
    }
    default:
      return { actionKey: "app.aiApprovalActionGeneric" };
  }
}

/** Site name for an origin, or "" when the workspace has no site there. */
function siteNameOf(service: WorkspaceService, origin: string): string {
  try {
    return service.findSiteByOrigin(origin)?.name ?? "";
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
function contextOf(
  service: WorkspaceService,
  facts: { identityId?: string; profileId?: string; clean?: boolean } | undefined,
): string {
  if (!facts) return "";
  try {
    if (facts.identityId) {
      const identity = service.findIdentity(facts.identityId);
      return identity ? `账号 · ${identity.name}` : "账号";
    }
    if (facts.clean) return "干净身份";
    const snapshot = service.snapshot();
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
export function buildAiPolicyArgs(host: McpGovernanceHost): {
  dailyMode: AiDailyMode;
  listedOrigins: string[];
  knownUrls: string[];
} {
  let knownUrls: string[] = [];
  try {
    const snapshot = host.service.snapshot();
    knownUrls = [
      ...snapshot.sites.map((site) => site.baseUrl),
      ...snapshot.bookmarks.map((bookmark) => bookmark.url),
    ];
  } catch {
    knownUrls = [];
  }
  const settings = host.getSettings();
  return {
    dailyMode: settings.aiMode,
    listedOrigins: aiEffectiveOrigins(settings.aiMode, settings.aiOrigins, host.sessionGrants),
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
export function auditArgs(args: unknown, output: unknown): unknown {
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

export function writeAuditLog(
  auditPath: string,
  tool: string,
  args: unknown,
  ok: boolean,
  error?: string,
  page?: { origin: string; tabId: string },
): void {
  try {
    mkdirSync(dirname(auditPath), { recursive: true });
    appendFileSync(
      auditPath,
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
 * One call's arguments and result, small enough to keep in the activity log.
 *
 * Arguments go through the same secret handling as the audit log first. A
 * typed value is always masked: `type_browser_text`'s `text` may be a password
 * the AI was handed, and the detail view is a renderer surface.
 */
function activityDetail(
  tool: string,
  args: Record<string, unknown>,
  output: unknown,
): AiActivityDetail {
  const masked = auditArgs(args, output);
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
export function notePageAction(
  host: McpGovernanceHost,
  tool: ToolDefinition,
  args: Record<string, unknown>,
  ok: boolean,
  originAuthorized: boolean,
  approval?: AiApprovalOutcome,
  error?: string,
  output?: unknown,
): { origin: string; tabId: string } | undefined {
  const records = tool.recordsPageAction ?? Boolean(tool.inputTarget);
  if (!records || !host.embedded?.aiPageContext) return undefined;
  const target = tool.pageTarget ?? tool.inputTarget;
  if (!target) return undefined;
  let tabId: string | undefined;
  let origin = "";
  let facts: ReturnType<NonNullable<EmbeddedSurface["actionFacts"]>> | undefined;
  try {
    tabId = target(args);
    if (!tabId) return undefined;
    origin = host.embedded.aiPageContext(tabId).origin;
    // The richer facts are optional on the surface, so a caller that cannot
    // provide them logs the call with just the origin rather than failing.
    facts = host.embedded.actionFacts?.(tabId);
  } catch {
    return undefined;
  }
  if (!origin) return undefined;
  try {
    host.onPageAction?.({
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
      ...(ok || error ? { details: [activityDetail(tool.name, args, output)] } : {}),
      ...(approval ? { approval } : {}),
      ...(error ? { error } : {}),
    });
  } catch {
    // A listener that throws must not turn a successful action into a failure.
  }
  return { origin, tabId };
}
