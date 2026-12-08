// 引擎探测与浏览器实例的启动编排、窗口几何。
import { existsSync } from "node:fs";
import { mergeManualEngines, scanEngines } from "../engines";
import { t } from "../i18n/translate";
import { isFreeLayout } from "@shared/layouts";
import { computeSlots, fullWorkArea, inflateRect, singleWindowRect } from "../layout/grid";
import type { Rect } from "../layout/grid";
import { joinUrl } from "../util/url";
import { launchBrowser } from "../launch/browser";
import { randomUUID } from "node:crypto";
import { Engine, Identity, LaunchResult, LayoutPreset, Site, ViewRestoreOutcome } from "@shared/types";
import { CLEAN_PROFILE_PREFIX, CLEAN_SESSION_SEGMENT, PROFILES_SESSION_SEGMENT } from "../processes/clean-profiles";
import type { Svc } from "./helpers";

export function cachedEngines(svc: Svc, ): Engine[] {
  try {
    const cache = svc.engineCacheStore.read();
    if (cache.version !== 1 || !Array.isArray(cache.engines)) return [];
    return cache.engines.filter((engine) => existsSync(engine.exePath));
  } catch {
    return [];
  }
}
export function writeEngineCache(svc: Svc, ): void {
  svc.engineCacheStore.write({
    version: 1,
    scannedAt: new Date().toISOString(),
    engines: svc.engines,
  });
}
export async function scanAvailableEngines(svc: Svc, ): Promise<Engine[]> {
  const scanned = await scanEngines(svc.options.platform);
  svc.engines = mergeManualEngines(scanned, svc.data.manualEngines);
  svc.enginesReady = true;
  svc.writeEngineCache();
  return svc.engines;
}
export function enginesSnapshot(svc: Svc, ): Engine[] {
  return svc.engines;
}
export function addManualEngine(svc: Svc, exePath: string): void {
  if (!svc.data.manualEngines.includes(exePath)) {
    svc.data.manualEngines.push(exePath);
    svc.persist();
  }
}
export function removeManualEngine(svc: Svc, exePath: string): void {
  svc.data.manualEngines = svc.data.manualEngines.filter((item) => item !== exePath);
  svc.persist();
}
/**
 * The browser a launch uses.
 *
 * Precedence, widest to narrowest: the browser the caller picked at the
 * launch point, the account's own override (the escape hatch for one account
 * that genuinely needs another version), then the workspace default.
 *
 * The explicit choice comes first because it is the most specific statement of
 * intent — a user who just picked "Firefox" in a launch menu means it, even if
 * the account has Edge pinned to it.
 */
export function resolveEngine(svc: Svc, identity: Identity | undefined, engineId?: string): Engine {
  const wanted = engineId ?? identity?.engineId ?? svc.settings.defaultEngineId;
  const engine =
    svc.engines.find((item) => item.id === wanted) ?? svc.defaultEngine();
  if (!engine) throw new Error(t("error.noEngine"));
  if (engine.status === "blocked")
    throw new Error(engine.blockReason ?? t("error.engineBlocked"));
  return engine;
}
/**
 * The browser an external launch uses when nothing more specific is asked for.
 *
 * Prefers an engine that speaks CDP: credential filling and session checks need
 * it, so a browser that cannot do those would launch into a session this app
 * cannot verify.
 */
export function defaultEngine(svc: Svc, ): Engine | undefined {
  return svc.engines.find((item) => item.cdp) ?? svc.engines[0];
}
/**
 * Whether filling a site's login form should also press the button.
 *
 * Same shape as the engine default: one global answer, with a per-site escape
 * hatch. Resolved in one place so the external launcher, the embedded surface
 * and the MCP fill tool cannot disagree about it.
 */
export function effectiveAutoSubmit(svc: Svc, site: Pick<Site, "autoSubmit">): boolean {
  return site.autoSubmit ?? svc.settings.autoSubmitLogin;
}
/**
 * The work area of the 主 window's display, in the same unit system the
 * browser uses for window bounds (Electron DIPs == Chromium CSS pixels on
 * Windows; verified at 150% scaling).
 *
 * Deliberately not `screen.avail*` from a browser page: that reports the
 * display the *browser window* happens to be on, and a launch that lands on a
 * secondary monitor would then lay out every slot with the wrong width.
 */
export function workArea(svc: Svc, ): Rect {
  return svc.options.workArea?.() ?? { x: 0, y: 0, width: 1440, height: 900 };
}
/** Bounds for one window under a preset; "no layout" means full work area. */
export function slotBounds(svc: Svc, preset: LayoutPreset, area: Rect, index: number): Rect {
  if (isFreeLayout(preset)) return fullWorkArea(area);
  const rect = computeSlots(preset, area)[index] ?? fullWorkArea(area);
  // Windows insets the visible frame inside the bounds we set, so edge-to-edge
  // slots would still show a gap. Grow by the measured border to close it.
  return inflateRect(rect, svc.frameInset);
}
/**
 * Prefers the user's drag-and-drop assignment, then the first free slot, and
 * finally wraps around when there are more members than slots.
 */
export function resolveSlotIndex(svc: Svc, 
  preset: LayoutPreset,
  identity: Identity,
  assignments: Record<string, number>,
  taken: Set<number>,
  fallback: number,
): number {
  if (isFreeLayout(preset)) return fallback;
  const wanted = assignments[identity.id];
  if (
    typeof wanted === "number" &&
    Number.isInteger(wanted) &&
    wanted >= 0 &&
    wanted < preset.slots.length &&
    !taken.has(wanted)
  ) {
    return wanted;
  }
  for (let index = 0; index < preset.slots.length; index += 1) {
    if (!taken.has(index)) return index;
  }
  return fallback % preset.slots.length;
}
/**
 * Picks a slot no other window of the same preset occupies yet. Overlapping a
 * newcomer on top of an existing window is worse than an uneven grid: the
 * user cannot tell which window they are looking at.
 */
export function firstFreeSlotIndex(svc: Svc, preset: LayoutPreset): number {
  if (isFreeLayout(preset)) return 0;
  const taken = new Set<number>();
  for (const instance of svc.liveInstances.values()) {
    if (instance.layoutId !== preset.id) continue;
    if (typeof instance.slotIndex === "number") taken.add(instance.slotIndex);
  }
  for (let index = 0; index < preset.slots.length; index += 1) {
    if (!taken.has(index)) return index;
  }
  return svc.liveInstances.size % preset.slots.length;
}
/**
 * Opens an account in a real browser window.
 *
 * `engineId` is the browser the user picked at the launch point. Omitting it
 * means "the workspace default", which is what every caller that predates the
 * launch menus wants.
 */
export async function launchIdentity(svc: Svc, 
  identityId: string,
  pathOverride?: string,
  engineId?: string,
): Promise<LaunchResult> {
  // A second click while the first window is still connecting must not start a
  // second browser: Chromium would forward its URL into the first window as an
  // extra tab. Both callers share the one launch and get the same instance.
  const pending = svc.pendingIdentityLaunches.get(identityId);
  if (pending) return pending;
  const job = svc.launchIdentityNow(identityId, pathOverride, engineId);
  svc.pendingIdentityLaunches.set(identityId, job);
  try {
    return await job;
  } finally {
    if (svc.pendingIdentityLaunches.get(identityId) === job) {
      svc.pendingIdentityLaunches.delete(identityId);
    }
  }
}
export async function launchView(svc: Svc, viewId: string, engineId?: string): Promise<LaunchResult> {
  const view = svc.data.views.find((item) => item.id === viewId);
  if (!view) throw new Error(t("error.viewMissing"));

  const members = view.identityIds
    .map((id) => svc.data.identities.find((identity) => identity.id === id))
    .filter((identity): identity is Identity => Boolean(identity));
  if (members.length === 0) throw new Error(t("error.viewMembers"));
  // A view may span sites: external windows are one window per identity, so
  // each one opens against its own site. The shared layout still holds,
  // because slot positions are screen coordinates, not per-site ones.
  const sites = new Map<string, Site>();
  for (const identity of members) {
    const memberSite = svc.data.sites.find((item) => item.id === identity.siteId);
    if (!memberSite) throw new Error(t("error.siteMissing"));
    sites.set(memberSite.id, memberSite);
  }

  const result = await svc.launchGroup(
    (identity) => {
      const site = identity.siteId ? sites.get(identity.siteId) : undefined;
      if (!site) throw new Error(t("error.siteMissing"));
      return site;
    },
    members,
    svc.presetFor(view.layoutId),
    view.slotAssignments,
    (identity) => view.paths[identity.id],
    engineId,
  );
  // Remember the view for "restore on next start". Written only after every
  // window opened, so a half-failed launch never becomes the restore target.
  svc.settings.lastViewId = view.id;
  svc.settingsStore.write(svc.settings);
  return result;
}
/**
 * Records a view as the restore target without launching anything.
 *
 * The built-in surface opens views itself, so it has to tell the workspace
 * which view was last used; otherwise "restore last view" would only ever
 * remember external launches.
 */
export function rememberLaunchedView(svc: Svc, viewId: string): void {
  if (!svc.data.views.some((view) => view.id === viewId)) return;
  if (svc.settings.lastViewId === viewId) return;
  svc.settings.lastViewId = viewId;
  svc.settingsStore.write(svc.settings);
}
/**
 * Launches a hand-picked set of identities with the default layout.
 *
 * This is the identities page's batch action: the same tiling and the same
 * launch interval as a view, but the group is a selection rather than a saved
 * view, and nothing is remembered for restore-on-start. Starting them one by
 * one instead means every new window covers the cards you are still clicking.
 */
export async function launchIdentities(svc: Svc, identityIds: string[], engineId?: string): Promise<LaunchResult> {
  const wanted = new Set(identityIds.map(String));
  const members = svc.data.identities.filter((identity) => wanted.has(identity.id));
  if (members.length === 0) throw new Error(t("error.viewMembers"));
  const siteId = members[0]?.siteId;
  // One layout describes one screen, so a batch spanning two sites would
  // have no sensible tiling; the UI only ever offers the active site.
  if (members.some((identity) => identity.siteId !== siteId)) {
    throw new Error(t("error.batchMixedSites"));
  }
  const site = svc.data.sites.find((item) => item.id === siteId);
  if (!site) throw new Error(t("error.siteMissing"));
  return svc.launchGroup(
    () => site,
    members,
    svc.presetFor(svc.settings.layout),
    {},
    (identity) => identity.startPath,
    engineId,
  );
}
/**
 * Reopens the view that was launched last, once per process. Callers should
 * have the window on screen already: this only starts browsers.
 */
export async function restoreLastView(svc: Svc, ): Promise<ViewRestoreOutcome> {
  if (svc.restoreAttempted) return { restored: false, reason: "already-attempted" };
  svc.restoreAttempted = true;
  if (!svc.settings.restoreLastView) return { restored: false, reason: "disabled" };

  const viewId = svc.settings.lastViewId;
  if (!viewId) return { restored: false, reason: "no-view" };
  const view = svc.data.views.find((item) => item.id === viewId);
  const site = view ? svc.data.sites.find((item) => item.id === view.siteId) : undefined;
  if (!view || !site) {
    // The workspace changed while the app was closed. Drop the dangling id
    // instead of retrying it on every start.
    delete svc.settings.lastViewId;
    svc.settingsStore.write(svc.settings);
    svc.emit();
    return { restored: false, reason: "missing" };
  }

  // Engine scanning runs in the background; launching before it finishes can
  // pick no engine at all on a cold start with an empty cache.
  await svc.maintenanceDone;
  try {
    await svc.launchView(viewId);
    return { restored: true, viewId, viewName: view.name };
  } catch (error) {
    return {
      restored: false,
      viewId,
      viewName: view.name,
      reason: (error as Error).message,
    };
  }
}
/**
 * Reopens one member after the user closed its window. Without this the only
 * recovery was relaunching the whole view, which also restarted windows that
 * were still alive.
 */
export async function launchViewMember(svc: Svc, 
  viewId: string,
  identityId: string,
  engineId?: string,
): Promise<LaunchResult> {
  const view = svc.data.views.find((item) => item.id === viewId);
  if (!view) throw new Error(t("error.viewMissing"));
  const identity = svc.data.identities.find(
    (item) => item.id === identityId && item.siteId === view.siteId,
  );
  if (!identity) throw new Error(t("error.identityMissing"));
  const site = svc.data.sites.find((item) => item.id === view.siteId);
  if (!site) throw new Error(t("error.siteMissing"));

  const running = [...svc.liveInstances.values()].find(
    (instance) => instance.identityId === identityId,
  );
  if (running) return { instance: running, identities: [identity] };

  const preset = svc.presetFor(view.layoutId);
  const taken = new Set<number>();
  for (const memberId of view.identityIds) {
    if (memberId === identityId) continue;
    const instance = [...svc.liveInstances.values()].find(
      (item) => item.identityId === memberId,
    );
    const assigned = view.slotAssignments[memberId];
    if (instance && typeof assigned === "number") taken.add(assigned);
  }
  const fallback = Math.max(0, view.identityIds.indexOf(identityId));
  const slotIndex = svc.resolveSlotIndex(
    preset,
    identity,
    view.slotAssignments,
    taken,
    fallback,
  );

  const engine = svc.resolveEngine(identity, engineId);
  const startUrl = joinUrl(
    site.baseUrl,
    view.paths[identity.id] ?? identity.startPath ?? site.loginPath ?? "/",
  );
  const bounds = svc.slotBounds(preset, svc.workArea(), slotIndex);
  const outcome = await launchBrowser({
    siteId: site.id,
    profileRoot: svc.options.profileRoot,
    engine,
    profileKey: identity.id,
    startUrl,
    windowBounds: bounds,
    label: identity.name,
    identityId: identity.id,
    instanceId: randomUUID(),
  });
  outcome.instance.layoutId = preset.id;
  outcome.instance.slotIndex = slotIndex;
  svc.liveInstances.set(outcome.instance.id, outcome.instance);
  svc.watchInstance(outcome.instance, outcome.exited);
  svc.persist();
  await svc.learnFrameInset(outcome.instance);
  svc.placedBounds.set(outcome.instance.id, bounds);
  svc.scheduleAutoFill(identity, site, outcome.instance);
  return { instance: outcome.instance, identities: [identity] };
}
/**
 * Opens a disposable browser window. With an site it starts on that
 * login page; without one it opens a blank tab, for the cases where all the
 * user wants is a throwaway browser that belongs to no site at all.
 */
export async function launchCleanSession(svc: Svc, siteId?: string, engineId?: string): Promise<LaunchResult> {
  // Reuse of a directory the startup sweep is about to delete must not happen.
  await svc.maintenanceDone;
  const site = siteId ? svc.data.sites.find((item) => item.id === siteId) : undefined;
  if (siteId && !site) throw new Error(t("error.siteMissing"));
  const engine = svc.resolveEngine(undefined, engineId);

  const area = svc.workArea();
  const preset = svc.presetFor(svc.settings.layout);
  const slotIndex = svc.liveInstances.size === 0 ? 0 : svc.firstFreeSlotIndex(preset);
  const slot =
    svc.liveInstances.size === 0
      ? singleWindowRect(area)
      : svc.slotBounds(preset, area, slotIndex);
  // Opening a throwaway window used to re-tile every other window, silently
  // undoing positions the user had just set by hand.
  const canRetile = await svc.windowsUntouched(preset);
  const instanceId = randomUUID();

  const outcome = await launchBrowser({
    // Site-free sessions live in their own segment so deleting an
    // site can never adopt or stop them.
    siteId: site?.id ?? CLEAN_SESSION_SEGMENT,
    profileRoot: svc.options.profileRoot,
    engine,
    profileKey: `${CLEAN_PROFILE_PREFIX}${instanceId}`,
    startUrl: site ? joinUrl(site.baseUrl, site.loginPath || "/") : "about:blank",
    windowBounds: slot,
    label: t("instance.cleanLabel"),
    instanceId,
    clean: true,
  });
  outcome.instance.layoutId = preset.id;
  outcome.instance.slotIndex = slotIndex;

  svc.liveInstances.set(outcome.instance.id, outcome.instance);
  svc.watchInstance(outcome.instance, outcome.exited);
  svc.persist();
  await svc.learnFrameInset(outcome.instance);
  svc.placedBounds.set(outcome.instance.id, slot);
  if (canRetile) await svc.tileInstances(preset, [...svc.liveInstances.values()]);
  return { instance: outcome.instance, identities: [] };
}
/**
 * Opens a real browser window in one profile.
 *
 * The profile is a cookie jar the user named, and the external surface keeps it
 * as a directory of its own: `<root>/profiles/<profileId>`. That is
 * deliberately not the same storage the built-in surface uses for the same
 * profile — the two surfaces are different Chromium builds writing to
 * different places — but it is the same idea, so "work profile" means one
 * jar on each side rather than one jar shared between them.
 *
 * An ephemeral profile gets a throwaway directory (`clean-<uuid>`) that is
 * removed when the window closes, which is what makes a clean session on the
 * external surface actually clean.
 */
export async function launchProfile(svc: Svc, 
  profileId: string,
  options?: { url?: string; engineId?: string },
): Promise<LaunchResult> {
  await svc.maintenanceDone;
  const profile = svc.settings.profiles.find((item) => item.id === profileId);
  if (!profile) throw new Error("会话不存在");
  const engine = svc.resolveEngine(undefined, options?.engineId);
  const ephemeral = profile.retention === "ephemeral";

  const area = svc.workArea();
  const preset = svc.presetFor(svc.settings.layout);
  const slotIndex = svc.liveInstances.size === 0 ? 0 : svc.firstFreeSlotIndex(preset);
  const slot =
    svc.liveInstances.size === 0
      ? singleWindowRect(area)
      : svc.slotBounds(preset, area, slotIndex);
  const canRetile = await svc.windowsUntouched(preset);
  const instanceId = randomUUID();

  const outcome = await launchBrowser({
    // A profile is not a site, so it lives in its own root segment. Keeping
    // it out of a site directory means deleting a site can never stop or
    // adopt a profile window.
    siteId: PROFILES_SESSION_SEGMENT,
    profileRoot: svc.options.profileRoot,
    engine,
    profileKey: ephemeral ? `${CLEAN_PROFILE_PREFIX}${instanceId}` : profile.id,
    startUrl: options?.url ?? "about:blank",
    windowBounds: slot,
    label: profile.name,
    instanceId,
    ...(ephemeral ? { clean: true } : {}),
  });
  outcome.instance.layoutId = preset.id;
  outcome.instance.slotIndex = slotIndex;
  // The row in the run dock has to say which jar this window is, or two
  // profile windows of the same browser are indistinguishable there.
  outcome.instance.profileId = profile.id;

  svc.liveInstances.set(outcome.instance.id, outcome.instance);
  svc.watchInstance(outcome.instance, outcome.exited);
  svc.persist();
  await svc.learnFrameInset(outcome.instance);
  svc.placedBounds.set(outcome.instance.id, slot);
  if (canRetile) await svc.tileInstances(preset, [...svc.liveInstances.values()]);
  return { instance: outcome.instance, identities: [] };
}
