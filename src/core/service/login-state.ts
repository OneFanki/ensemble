// 实例生命周期、登录态检测与自动填充。
import { cdpRegistry, stopInstances } from "../launch/browser";
import { rm } from "node:fs/promises";
import { findInstanceByPid as lookupPidInstance } from "../launch/active-instance";
import { activateWindowForPid, windowRectForPid } from "../launch/window-focus";
import type { ScreenRect } from "../launch/window-focus";
import { resolvePassword } from "../credentials/vault";
import { fillWarnings, RELOGIN_SETTLE_MS } from "./internals";
import { evaluate, navigateAndWait, setWindowBounds } from "../cdp/browser";
import { joinUrl, sameOrigin } from "../util/url";
import { t } from "../i18n/translate";
import { join } from "node:path";
import { AuthBatchResult, AuthCheckResult, Identity, OriginChangedNotice, ReloginBatchResult, ReloginResult, RunningInstance, Site } from "@shared/types";
import type { Svc } from "./helpers";

export async function stopInstance(svc: Svc, instanceId: string): Promise<void> {
  const instance = svc.liveInstances.get(instanceId);
  if (!instance) return;
  await stopInstances([instance]);
  await svc.disposeCleanProfile(instance);
  svc.liveInstances.delete(instanceId);
  svc.placedBounds.delete(instanceId);
  svc.persist();
}
export async function stopAll(svc: Svc, ): Promise<void> {
  const instances = [...svc.liveInstances.values()];
  await stopInstances(instances);
  await Promise.all(instances.map((instance) => svc.disposeCleanProfile(instance)));
  svc.liveInstances.clear();
  svc.placedBounds.clear();
  svc.persist();
}
/**
 * Closes only the windows one view opened.
 *
 * Membership is the view's current identity list, not the instance's layout:
 * a window launched by hand for an identity that is also in the view is still
 * that identity's window, and the user asked for "this view's pages" to go
 * away. Instances started as part of another view are left alone.
 */
export async function stopView(svc: Svc, viewId: string): Promise<void> {
  const view = svc.data.views.find((item) => item.id === viewId);
  if (!view) throw new Error(t("error.viewMissing"));
  const members = new Set(view.identityIds);
  // Clean sessions and blank windows carry no identity, so they can never be
  // part of a view; a missing id simply matches nothing.
  const instances = [...svc.liveInstances.values()].filter(
    (instance) => instance.identityId !== undefined && members.has(instance.identityId),
  );
  if (instances.length === 0) return;
  await stopInstances(instances);
  await Promise.all(instances.map((instance) => svc.disposeCleanProfile(instance)));
  for (const instance of instances) {
    svc.liveInstances.delete(instance.id);
    svc.placedBounds.delete(instance.id);
  }
  svc.persist();
}
/**
 * Keeps the instance list honest when the browser goes away on its own —
 * the user closed the window, or the process crashed. Without this the UI
 * keeps offering "stop" for a browser that no longer exists.
 */
export function watchInstance(svc: Svc, instance: RunningInstance, exited: Promise<void>): void {
  void exited.then(() => svc.forgetExitedInstance(instance));
}
export function retryCleanProfile(svc: Svc, dir: string): void {
  if (svc.cleanProfileRetries.has(dir)) return;
  const job = (async () => {
    // ~20s ceiling: a busy machine can take a while to flush Chromium's file
    // handles, and giving up early leaves the directory for the next startup
    // sweep. Short enough that a permanently stuck directory still falls
    // through to that sweep.
    for (let attempt = 0; attempt < 40; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      try {
        await rm(dir, { recursive: true, force: true });
        return;
      } catch {
        // The browser may still be shutting down.
      }
    }
  })().finally(() => svc.cleanProfileRetries.delete(dir));
  svc.cleanProfileRetries.set(dir, job);
}
export function findInstance(svc: Svc, identityId: string): RunningInstance | undefined {
  return [...svc.liveInstances.values()].find((instance) => instance.identityId === identityId);
}
export function requireSite(svc: Svc, identity: Identity): Site {
  const site = svc.data.sites.find((item) => item.id === identity.siteId);
  if (!site) throw new Error(t("error.siteMissing"));
  return site;
}
export async function checkAuth(svc: Svc, identityId: string): Promise<AuthCheckResult> {
  const identity = svc.data.identities.find((item) => item.id === identityId);
  if (!identity) throw new Error(t("error.identityMissing"));
  const { result, changed } = await svc.runAuthCheck(identity);
  if (changed) svc.persist();
  return result;
}
/** Stores one verdict and reports whether the workspace needs a save. */
export function recordStatus(svc: Svc, 
  identity: Identity,
  checkedAt: string,
  httpStatus: number,
  envelopeSignedOut = false,
  surface: AuthCheckResult["surface"] = "external",
): { result: AuthCheckResult; changed: boolean } {
  const signedIn = httpStatus >= 200 && httpStatus < 300 && !envelopeSignedOut;
  const status = signedIn ? "signed-in" : "expired";
  identity.status = status;
  identity.lastCheckedAt = checkedAt;
  identity.updatedAt = checkedAt;
  return {
    result: {
      identityId: identity.id,
      status,
      checkedAt,
      surface,
      detail: `HTTP ${httpStatus}${envelopeSignedOut ? " + signed-out marker" : ""}`,
    },
    changed: true,
  };
}
/**
 * Runs the login check for one site (or every identity when omitted).
 * Three at a time: each identity owns a separate browser and CDP socket, so the
 * only shared resource is the page's own server.
 */
export async function checkAllAuth(svc: Svc, siteId?: string): Promise<AuthBatchResult> {
  const identities = svc.data.identities.filter(
    (identity) => !siteId || identity.siteId === siteId,
  );
  const results: AuthCheckResult[] = new Array(identities.length);
  let cursor = 0;
  let changed = false;
  const workers = Math.min(3, identities.length);

  await Promise.all(
    Array.from({ length: workers }, async () => {
      for (;;) {
        const index = cursor;
        cursor += 1;
        if (index >= identities.length) return;
        const identity = identities[index] as Identity;
        const outcome = await svc.runAuthCheck(identity);
        results[index] = outcome.result;
        if (outcome.changed) changed = true;
      }
    }),
  );

  if (changed) svc.persist();
  const totals = { signedIn: 0, expired: 0, unknown: 0 };
  for (const result of results) {
    if (result.status === "signed-in") totals.signedIn += 1;
    else if (result.status === "expired") totals.expired += 1;
    else totals.unknown += 1;
  }
  return {
    ...(siteId ? { siteId } : {}),
    checkedAt: new Date().toISOString(),
    totals,
    results,
  };
}
/**
 * Opens the login page for every expired identity and fills the saved
 * credentials. Sequential on purpose: each launch opens a visible browser
 * window, and starting them together would both overwhelm the machine and make
 * failures impossible to attribute.
 */
export async function reloginExpired(svc: Svc, siteId?: string): Promise<ReloginBatchResult> {
  const targets = svc.data.identities.filter(
    (identity) => (!siteId || identity.siteId === siteId) && identity.status === "expired",
  );
  const results: ReloginResult[] = [];
  for (const [index, identity] of targets.entries()) {
    if (index > 0 && svc.settings.launchIntervalMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, svc.settings.launchIntervalMs));
    }
    try {
      await svc.fillLogin(identity.id);
      results.push({ identityId: identity.id, label: identity.name, ok: true });
    } catch (error) {
      results.push({
        identityId: identity.id,
        label: identity.name,
        ok: false,
        detail: (error as Error).message,
      });
    }
  }
  return {
    attempted: targets.length,
    succeeded: results.filter((result) => result.ok).length,
    results,
  };
}
/** Looks up the live instance owned by a browser process. */
export function findInstanceByPid(svc: Svc, pid: number): RunningInstance | undefined {
  return lookupPidInstance([...svc.liveInstances.values()], pid);
}
/**
 * Visible frame of an instance's window, used to place the transient identity
 * label. CDP knows the window it drives; external browsers are measured by the
 * OS helper instead.
 */
export async function instanceWindowRect(svc: Svc, instanceId: string): Promise<ScreenRect | undefined> {
  const instance = svc.liveInstances.get(instanceId);
  if (!instance) return undefined;
  const entry = cdpRegistry.get(instanceId);
  if (entry && instance.targetId) {
    try {
      const info = await entry.browser.send<{
        bounds: {
          left: number;
          top: number;
          width: number;
          height: number;
          windowState?: string;
        };
      }>("Browser.getWindowForTarget", { targetId: instance.targetId });
      const { left, top, width, height, windowState } = info.bounds;
      if (windowState && windowState !== "normal") return undefined;
      if (width > 0 && height > 0) return { x: left, y: top, width, height };
    } catch {
      // Fall through to the OS measurement.
    }
  }
  return windowRectForPid(instance.pid);
}
/**
 * Raises a running browser window.
 *
 * CDP can only activate the tab, and window managers may ignore that while
 * another application owns the foreground — Windows refuses foreground
 * changes from background processes outright. The OS-level activation below
 * is what actually raises the window, and it also covers external-mode
 * browsers that have no CDP connection.
 */
export async function focusInstance(svc: Svc, instanceId: string): Promise<boolean> {
  const instance = svc.liveInstances.get(instanceId);
  if (!instance) return false;
  const entry = cdpRegistry.get(instanceId);

  if (entry) {
    try {
      if (instance.targetId) {
        const info = await entry.browser
          .send<{ windowId: number; bounds: { windowState?: string } }>(
            "Browser.getWindowForTarget",
            { targetId: instance.targetId },
          )
          .catch(() => undefined);
        if (info?.bounds.windowState === "minimized") {
          await entry.browser
            .send("Browser.setWindowBounds", {
              windowId: info.windowId,
              bounds: { windowState: "normal" },
            })
            .catch(() => {});
        }
      }
      await entry.page.send("Page.bringToFront").catch(() => {});
    } catch {
      // Fall through to the platform activation below.
    }
  }

  if (await activateWindowForPid(instance.pid)) return true;
  // External windows and platforms without a focus helper still count as
  // "handled" when CDP did activate the tab.
  return Boolean(entry);
}
export async function fillLogin(svc: Svc, identityId: string): Promise<AuthCheckResult> {
  const identity = svc.data.identities.find((item) => item.id === identityId);
  if (!identity) throw new Error(t("error.identityMissing"));
  const site = svc.requireSite(identity);
  const resolved = await resolvePassword(svc.vault, identity, site.id, svc.data.identities);
  if (!resolved.password) throw new Error(t("error.noPassword"));

  let instance = svc.findInstance(identityId);
  if (!instance) {
    const result = await svc.launchIdentity(identityId, site.loginPath);
    instance = result.instance;
  }
  const entry = cdpRegistry.get(instance.id);
  if (!entry) throw new Error(t("auth.noCdp"));

  const location = await evaluate<string>(entry.page, "location.href");
  if (!sameOrigin(location, site.baseUrl)) {
    throw new Error(t("auth.crossOrigin"));
  }
  if (!location.includes(site.loginPath)) {
    await navigateAndWait(entry.page, joinUrl(site.baseUrl, site.loginPath));
  }

  const outcome = await svc.tryFill(identity, site, entry.page);
  if (!outcome.ok) {
    if (outcome.reason === "cross-origin") throw new Error(t("auth.crossOrigin"));
    if (outcome.reason === "origin-changed") throw new Error(t("auth.originChanged"));
    throw new Error(t("error.fillFailed", { reason: outcome.reason ?? "unknown" }));
  }

  const notes = [
    outcome.submitted ? t("auth.filledSubmitted") : t("auth.filled"),
    ...fillWarnings(outcome),
  ];
  // A submitted login is not a logged-in session yet: the server's answer —
  // and with it the cookie or token the check reads — lands after the submit,
  // and a client-rendered app may redirect before a probe could run. Settle
  // briefly, then re-check so the expired badge clears itself instead of
  // waiting for a manual session check.
  if (outcome.submitted && site.authCheckPath) {
    await new Promise((resolve) => setTimeout(resolve, RELOGIN_SETTLE_MS));
    const { result, changed } = await svc.runAuthCheck(identity);
    if (changed) svc.persist();
    // Still expired after a fill means the verdict is about the session, not
    // about the fill — keep both facts on the record.
    return result.status === "expired"
      ? { ...result, detail: `${result.detail} · ${notes.join(" · ")}` }
      : result;
  }
  return {
    identityId,
    status: "unknown",
    checkedAt: new Date().toISOString(),
    detail: notes.join(" · "),
  };
}
/** Records the origin a site just authenticated against. */
export function recordSiteOrigin(svc: Svc, site: Site, origin: string): void {
  if (site.lastOrigin === origin) return;
  site.lastOrigin = origin;
  svc.persist();
}
/**
 * The origin mismatch that blocked the last fill, if any.
 *
 * The UI reads this to show "the address changed" and, once the user accepts,
 * calls {@link acceptSiteOrigin} before retrying.
 */
export function takeOriginNotice(svc: Svc, ): OriginChangedNotice | undefined {
  const notice = svc.pendingOriginConfirmation;
  svc.pendingOriginConfirmation = undefined;
  return notice;
}
/** Accepts the current address and records it as the site's trusted origin. */
export function acceptSiteOrigin(svc: Svc, siteId: string): void {
  const site = svc.data.sites.find((item) => item.id === siteId);
  if (!site) throw new Error(t("error.siteMissing"));
  svc.recordSiteOrigin(site, new URL(site.baseUrl).origin);
}
/**
 * Runs the post-launch fill off the critical path: a view of four windows must
 * not wait eight seconds per identity before the UI reports success.
 */
export function scheduleAutoFill(svc: Svc, identity: Identity, site: Site, instance: RunningInstance): void {
  if (!svc.settings.autoFillOnLaunch) return;
  void svc.autoFillAfterLaunch(identity, site, instance)
    .then((report) => svc.options.onAutoFill?.(report))
    .catch(() => {});
}

/**
 * Whether the vault already holds the login for this username on this site.
 *
 * Used to keep the "save this login?" prompt for credentials the vault does
 * not have yet: signing in as an account that is already saved would only
 * offer a duplicate. An identity saved without a password does not count —
 * that is exactly the case worth capturing.
 */
/**
 * Presence-only, deliberately: this answers "would saving this login create a
 * duplicate" from a synchronous callback, and `vault.has` needs no key. A
 * payload that fails to decrypt still counts as saved here — a broken secret
 * needs the vault UI, not a re-save prompt.
 *
 * `tenant` narrows it for multi-tenant systems, where one site hosts many
 * tenants and `admin` is a different account in each. The same username under
 * another tenant is a *new* login, not a duplicate: treating it as saved is
 * how a user signs into a second tenant and gets no prompt at all.
 */
export function hasSavedLogin(svc: Svc, siteId: string, username: string, tenant?: string): boolean {
  const needle = username.trim().toLowerCase();
  if (!needle) return false;
  const tenantNeedle = tenant?.trim().toLowerCase();
  const matchesTenant = (fields: readonly { label: string; value: string }[] | undefined) => {
    if (!tenantNeedle) return true;
    // No recorded tenant means the entry cannot be ruled out as the same
    // account; keeping it avoids offering a duplicate of something saved
    // before tenants were captured.
    const field = (fields ?? []).find((item) => /tenant|租户|org|企业/i.test(item.label));
    return !field || field.value.trim().toLowerCase() === tenantNeedle;
  };
  const identity = svc.data.identities.find(
    (item) =>
      item.siteId === siteId &&
      item.username.trim().toLowerCase() === needle &&
      matchesTenant(item.extraFields),
  );
  if (!identity) return false;
  try {
    if (identity.passwordMode === "custom") {
      return svc.vault.has({ kind: "identity", id: identity.id });
    }
    if (identity.passwordMode === "reference") {
      const source = identity.credentialFrom
        ? svc.data.identities.find((item) => item.id === identity.credentialFrom)
        : undefined;
      return Boolean(
        source && source.passwordMode !== "reference" && svc.vault.has({ kind: "identity", id: source.id }),
      );
    }
    return siteId ? svc.vault.has({ kind: "site", id: siteId }) : false;
  } catch {
    // A locked vault cannot tell; prompting is the safer side of that doubt.
    return false;
  }
}
/**
 * Site whose address matches a page origin, for saving a login seen in the
 * wild. The longest matching base URL wins, so a site mounted under a
 * sub-path beats a site that only shares the origin.
 */
export function findSiteByOrigin(svc: Svc, origin: string): Site | undefined {
  let best: { site: Site; length: number } | undefined;
  for (const site of svc.data.sites) {
    let siteOrigin: string;
    try {
      siteOrigin = new URL(site.baseUrl).origin;
    } catch {
      continue;
    }
    if (siteOrigin !== origin) continue;
    const length = site.baseUrl.length;
    if (!best || length > best.length) best = { site, length };
  }
  return best?.site;
}
