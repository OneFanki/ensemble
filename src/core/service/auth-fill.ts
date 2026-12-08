import type {
  AuthCheckResult,
  AutoFillReport,
  Engine,
  Identity,
  RunningInstance,
  Site,
} from "@shared/types";
import { evaluate, navigateAndWait } from "../cdp/browser";
import {
  bodyMarksSignedOut,
  buildAuthCheckExpression,
  buildFillExpression,
  type FillOutcome,
  resolveAuthTokenSource,
} from "../cdp/login";
import { resolvePassword } from "../credentials/vault";
import { t } from "../i18n/translate";
import { cdpRegistry } from "../launch/browser";
import {
  type HeadlessSession,
  openHeadlessSession,
  supportsHeadlessSession,
} from "../launch/headless";
import { resolveLoginFields } from "../login-fields";
import { sameOrigin } from "../util/url";
import type { Svc } from "./helpers";

/**
 * Inspects one identity without persisting. Batch checks touch workspace.json
 * once at the end instead of once per identity, which matters for a view of
 * eight windows.
 */
export async function runAuthCheck(
  self: Svc,
  identity: Identity,
): Promise<{
  result: AuthCheckResult;
  changed: boolean;
}> {
  const checkedAt = new Date().toISOString();
  const unknown = (detail: string): { result: AuthCheckResult; changed: boolean } => ({
    result: { identityId: identity.id, status: "unknown", checkedAt, detail },
    changed: false,
  });

  const site = self.data.sites.find((item) => item.id === identity.siteId);
  if (!site) return unknown(t("error.siteMissing"));
  const checkPath = site.authCheckPath;
  if (!checkPath) return unknown(t("auth.noCheckPath"));

  // 内置浏览器里开着这个账号的页面：就地检测，看的是 AI 实际在用的那套登录状态。
  if (self.options.embeddedAuthProbe) {
    const probed = await self.options.embeddedAuthProbe(identity.id, site);
    if (probed === "unavailable") return unknown(t("auth.embeddedUnavailable"));
    if (probed) {
      return self.recordStatus(
        identity,
        checkedAt,
        probed.httpStatus,
        probed.signedOut,
        "embedded",
      );
    }
  }

  const instance = self.findInstance(identity.id);
  if (instance) {
    const entry = cdpRegistry.get(instance.id);
    if (!entry) return unknown(t("auth.noCdp"));
    return self.checkInOpenWindow(identity, site, checkPath, entry.page, checkedAt, unknown);
  }

  // No window: run the same check in a temporary headless session over this
  // identity's own profile. This is the case the feature exists for — the user
  // should not have to open eight windows to learn that two of them expired.
  if (self.options.headlessAuthCheck === false) return unknown(t("auth.notRunning"));
  return self.checkHeadless(identity, site, checkPath, checkedAt, unknown);
}

/** Reads the verdict from a page that is already open in a visible window. */
export async function checkInOpenWindow(
  self: Svc,
  identity: Identity,
  site: Site,
  checkPath: string,
  page: Parameters<typeof evaluate>[0],
  checkedAt: string,
  unknown: (detail: string) => { result: AuthCheckResult; changed: boolean },
): Promise<{ result: AuthCheckResult; changed: boolean }> {
  try {
    const location = await evaluate<string>(page, "location.href");
    if (!sameOrigin(location, site.baseUrl)) return unknown(t("auth.crossOrigin"));
    const result = await evaluate<{ status: number; ok: boolean; url: string; body?: string }>(
      page,
      buildAuthCheckExpression(checkPath, resolveAuthTokenSource(site)),
      { awaitPromise: true },
    );
    return self.recordStatus(
      identity,
      checkedAt,
      result.status,
      bodyMarksSignedOut(result.body, site.authCheckSignedOut),
      "external",
    );
  } catch (error) {
    return unknown((error as Error).message);
  }
}

/**
 * Opens a windowless session over the identity's profile, asks the check
 * endpoint, and closes it again. The window is never shown, so this works for
 * identities the user has not launched.
 */
export async function checkHeadless(
  self: Svc,
  identity: Identity,
  site: Site,
  checkPath: string,
  checkedAt: string,
  unknown: (detail: string) => { result: AuthCheckResult; changed: boolean },
): Promise<{ result: AuthCheckResult; changed: boolean }> {
  let engine: Engine;
  try {
    engine = self.resolveEngine(identity);
  } catch (error) {
    return unknown((error as Error).message);
  }
  if (!supportsHeadlessSession(engine))
    return unknown(t("auth.noHeadless", { brand: engine.brand }));

  const base = site.baseUrl.replace(/\/+$/, "");
  const startUrl = `${base}${checkPath}`;
  let session: HeadlessSession | undefined;
  try {
    session = await openHeadlessSession({
      engine,
      profileRoot: self.options.profileRoot,
      siteId: site.id,
      profileKey: identity.id,
      userAgent: self.settings.headlessCheckUa,
    });
    // The check runs on the site's own origin, so `credentials: include` sees
    // the profile's real cookies. Navigating first also makes a cross-origin
    // redirect visible instead of silently checking the wrong site.
    await navigateAndWait(session.page, startUrl, 15_000);
    const location = await evaluate<string>(session.page, "location.href");
    if (!sameOrigin(location, site.baseUrl)) return unknown(t("auth.crossOrigin"));
    const result = await evaluate<{ status: number; ok: boolean; url: string; body?: string }>(
      session.page,
      buildAuthCheckExpression(checkPath, resolveAuthTokenSource(site)),
      { awaitPromise: true },
    );
    return self.recordStatus(
      identity,
      checkedAt,
      result.status,
      bodyMarksSignedOut(result.body, site.authCheckSignedOut),
      "external",
    );
  } catch (error) {
    return unknown((error as Error).message);
  } finally {
    await session?.close();
  }
}

/**
 * Best-effort fill right after a window opens. The page may still be loading or
 * may redirect to a login form, so this polls briefly and never throws: a launch
 * must succeed even when there is nothing to fill.
 */
export async function autoFillAfterLaunch(
  self: Svc,
  identity: Identity,
  site: Site,
  instance: RunningInstance,
): Promise<AutoFillReport> {
  const base = {
    identityId: identity.id,
    label: identity.name,
    filled: false,
    submitted: false,
    missingFields: [] as string[],
    unmatchedFields: [] as string[],
  };
  const entry = cdpRegistry.get(instance.id);
  if (!entry) return { ...base, skipped: "external" };
  const resolution = await resolvePassword(self.vault, identity, site.id, self.data.identities);
  if (!resolution.password) {
    return {
      ...base,
      skipped: "no-password",
      ...(resolution.missing ? { missingCredential: resolution.missing } : {}),
    };
  }

  // A window that is still painting a client-rendered login page can take a
  // few seconds on a loaded machine; giving up early reads as "autofill broke".
  const deadline = Date.now() + 15_000;
  let last: FillOutcome | undefined;
  let failed = false;
  while (Date.now() < deadline) {
    try {
      last = await self.tryFill(identity, site, entry.page);
      failed = false;
    } catch {
      // A navigation can destroy the execution context between two polls.
      // That is transient during startup, so retry until the deadline instead
      // of reporting a broken fill on the first hiccup.
      failed = true;
    }
    if (last?.ok || (last && last.reason !== "password-field-not-found")) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  if (failed && !last) return { ...base, skipped: "failed" };
  if (!last?.ok) {
    // A form that never appears usually means the window opened already signed in.
    if (last?.reason === "cross-origin") return { ...base, skipped: "cross-origin" };
    if (last?.reason === "origin-changed") return { ...base, skipped: "origin-changed" };
    return { ...base, skipped: "not-login-page" };
  }
  return {
    ...base,
    filled: true,
    submitted: last.submitted,
    missingFields: last.missingExtra,
    unmatchedFields: last.unmatchedInputs,
  };
}

/** Shared fill path used by the explicit action and the post-launch attempt. */
export async function tryFill(
  self: Svc,
  identity: Identity,
  site: Site,
  page: Parameters<typeof evaluate>[0],
): Promise<FillOutcome> {
  const resolved = await resolvePassword(self.vault, identity, site.id, self.data.identities);
  if (!resolved.password) {
    throw new Error(t("error.noPassword"));
  }
  // The page may have redirected to an SSO domain between the launch and now;
  // typing the password into a foreign origin would leak it to that site.
  const location = await evaluate<string>(page, "location.href");
  if (!sameOrigin(location, site.baseUrl)) {
    return {
      ok: false,
      reason: "cross-origin",
      filledUsername: false,
      submitted: false,
      filledExtra: [],
      missingExtra: [],
      unmatchedInputs: [],
    };
  }
  // The site's own address is editable, so "same origin as baseUrl" only proves
  // the page matches the *current* config. If the origin differs from the one
  // this site last used, the address itself was changed — refuse until the user
  // confirms, otherwise a quiet edit would redirect the password elsewhere.
  const expected = site.lastOrigin;
  const currentOrigin = new URL(site.baseUrl).origin;
  if (expected && expected !== currentOrigin) {
    self.pendingOriginConfirmation = {
      identityId: identity.id,
      siteId: site.id,
      siteName: site.name,
      expectedOrigin: expected,
      currentOrigin,
    };
    return {
      ok: false,
      reason: "origin-changed",
      filledUsername: false,
      submitted: false,
      filledExtra: [],
      missingExtra: [],
      unmatchedInputs: [],
    };
  }
  self.recordSiteOrigin(site, currentOrigin);
  return evaluate<FillOutcome>(
    page,
    buildFillExpression({
      username: identity.username,
      password: resolved.password,
      submit: self.effectiveAutoSubmit(site),
      extraFields: resolveLoginFields(identity),
    }),
  );
}
