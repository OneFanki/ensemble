import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import type { Identity, LaunchResult, LayoutPreset, RunningInstance, Site } from "@shared/types";
import { setWindowBounds } from "../cdp/browser";
import { t } from "../i18n/translate";
import { cdpRegistry, launchBrowser, stopInstances } from "../launch/browser";
import { measureFrameInset } from "../launch/window-focus";
import { singleWindowRect } from "../layout/grid";
import { isCleanProfileDir, removeCleanProfiles } from "../processes/clean-profiles";
import { findOwnedBrowserProcesses } from "../processes/registry";
import { joinUrl } from "../util/url";
import type { Svc } from "./helpers";

/**
 * Learns the transparent window border once, from a window that is already
 * open. Before this runs, slots use the raw rectangles: the first window of a
 * session opens centred anyway, and the retile after this finishes corrects it.
 */
export async function learnFrameInset(self: Svc, instance: RunningInstance): Promise<void> {
  if (self.frameInset) return;
  if (instance.mode !== "cdp") return;
  try {
    self.frameInset = await measureFrameInset(instance.pid);
  } catch {
    // Unmeasurable frames are treated as zero: windows may keep a small gap,
    // which is cosmetic and never breaks placement.
  }
}

/**
 * True when every window of this preset still sits exactly where the layout
 * put it. Windows the user has since moved, resized, maximized or minimized
 * count as theirs: opening one more window (or a clean session) must not
 * undo that work.
 */
export async function windowsUntouched(self: Svc, preset: LayoutPreset): Promise<boolean> {
  const candidates = [...self.liveInstances.values()].filter(
    (instance) =>
      instance.mode === "cdp" &&
      instance.targetId &&
      instance.layoutId === preset.id &&
      self.placedBounds.has(instance.id),
  );
  for (const instance of candidates) {
    const expected = self.placedBounds.get(instance.id);
    const entry = cdpRegistry.get(instance.id);
    if (!expected || !entry || !instance.targetId) continue;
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
      if (info.bounds.windowState && info.bounds.windowState !== "normal") return false;
      const moved =
        Math.abs(info.bounds.left - expected.x) > 2 ||
        Math.abs(info.bounds.top - expected.y) > 2 ||
        Math.abs(info.bounds.width - expected.width) > 2 ||
        Math.abs(info.bounds.height - expected.height) > 2;
      if (moved) return false;
    } catch {
      // A window that cannot be queried is most likely gone; leave it alone.
      return false;
    }
  }
  return true;
}

export async function launchIdentityNow(
  self: Svc,
  identityId: string,
  pathOverride?: string,
  engineId?: string,
): Promise<LaunchResult> {
  const identity = self.data.identities.find((item) => item.id === identityId);
  if (!identity) throw new Error(t("error.identityMissing"));
  const site = self.data.sites.find((item) => item.id === identity.siteId);
  if (!site) throw new Error(t("error.siteMissing"));
  const engine = self.resolveEngine(identity, engineId);

  const running = [...self.liveInstances.values()].find(
    (instance) => instance.identityId === identityId,
  );
  if (running) {
    return { instance: running, identities: [identity] };
  }

  const startUrl = joinUrl(
    site.baseUrl,
    pathOverride ?? identity.startPath ?? site.loginPath ?? "/",
  );
  const area = self.workArea();
  const preset = self.presetFor(self.settings.layout);
  const slotIndex = self.liveInstances.size === 0 ? 0 : self.firstFreeSlotIndex(preset);
  // The first window is the one being worked in, so it opens centered and
  // large; later windows follow the configured preset.
  const bounds =
    self.liveInstances.size === 0
      ? singleWindowRect(area)
      : self.slotBounds(preset, area, slotIndex);
  // Decide before opening anything: if the user already moved or resized one
  // of this layout's windows, adding another must leave all of them alone.
  const canRetile = await self.windowsUntouched(preset);

  const outcome = await launchBrowser({
    siteId: site.id,
    profileRoot: self.options.profileRoot,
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

  self.liveInstances.set(outcome.instance.id, outcome.instance);
  self.watchInstance(outcome.instance, outcome.exited);
  self.persist();
  self.scheduleAutoFill(identity, site, outcome.instance);
  await self.learnFrameInset(outcome.instance);
  self.placedBounds.set(outcome.instance.id, bounds);
  if (canRetile) await self.tileInstances(preset, [...self.liveInstances.values()]);
  return { instance: outcome.instance, identities: [identity] };
}

/**
 * Opens a set of windows into one layout.
 *
 * Already-running identities are reused rather than relaunched, and a failure
 * halfway rolls back only the windows this call opened, so the screen never
 * ends up with a half-applied layout.
 */
export async function launchGroup(
  self: Svc,
  siteFor: (identity: Identity) => Site,
  members: Identity[],
  preset: LayoutPreset,
  assignments: Record<string, number>,
  pathFor: (identity: Identity) => string | undefined,
  engineId?: string,
): Promise<LaunchResult> {
  const area = self.workArea();
  const launched: RunningInstance[] = [];
  const startedHere: RunningInstance[] = [];
  const takenSlots = new Set<number>();
  const slotByInstance = new Map<string, number>();

  try {
    for (const [index, identity] of members.entries()) {
      const slotIndex = self.resolveSlotIndex(preset, identity, assignments, takenSlots, index);
      takenSlots.add(slotIndex);

      const running = [...self.liveInstances.values()].find(
        (instance) => instance.identityId === identity.id,
      );
      if (running) {
        launched.push(running);
        slotByInstance.set(running.id, slotIndex);
        running.layoutId = preset.id;
        running.slotIndex = slotIndex;
        continue;
      }
      // Each member opens against its own site, so a cross-site view gets the
      // right engine, base URL and default password per window.
      const site = siteFor(identity);
      const engine = self.resolveEngine(identity, engineId);
      const startUrl = joinUrl(
        site.baseUrl,
        pathFor(identity) ?? identity.startPath ?? site.loginPath ?? "/",
      );
      const outcome = await launchBrowser({
        siteId: site.id,
        profileRoot: self.options.profileRoot,
        engine,
        profileKey: identity.id,
        startUrl,
        windowBounds: self.slotBounds(preset, area, slotIndex),
        label: identity.name,
        identityId: identity.id,
        instanceId: randomUUID(),
      });
      outcome.instance.layoutId = preset.id;
      outcome.instance.slotIndex = slotIndex;
      self.liveInstances.set(outcome.instance.id, outcome.instance);
      self.watchInstance(outcome.instance, outcome.exited);
      launched.push(outcome.instance);
      startedHere.push(outcome.instance);
      slotByInstance.set(outcome.instance.id, slotIndex);
      self.scheduleAutoFill(identity, site, outcome.instance);
      // The first window of the session also tells us the real frame inset;
      // the retile at the end of the loop then applies it to every window.
      await self.learnFrameInset(outcome.instance);
      if (self.settings.launchIntervalMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, self.settings.launchIntervalMs));
      }
    }
  } catch (error) {
    // A group is all-or-nothing for the windows it opened itself, so a partial
    // failure does not leave a confusing half-launched ensemble behind.
    if (startedHere.length > 0) {
      await stopInstances(startedHere);
      for (const instance of startedHere) self.liveInstances.delete(instance.id);
      self.persist();
    }
    throw error;
  }

  self.persist();
  // Only this group's windows are rearranged; unrelated instances keep their
  // position, which matters when several groups run side by side.
  const groupInstances = launched.filter((instance) => self.liveInstances.has(instance.id));
  await self.tileInstances(preset, groupInstances, slotByInstance);
  return { instance: launched[0] as RunningInstance, identities: members };
}

export async function forgetExitedInstance(self: Svc, instance: RunningInstance): Promise<void> {
  // A stop triggered from the UI deletes the entry itself; this path must not
  // then resurrect, re-dispose or double-persist anything.
  if (!self.liveInstances.has(instance.id)) return;
  self.liveInstances.delete(instance.id);
  self.placedBounds.delete(instance.id);
  cdpRegistry.delete(instance.id);
  await self.disposeCleanProfile(instance);
  self.persist();
}

/**
 * Re-applies a preset to the windows it belongs to. Launching a second identity
 * used to leave the first one centered and overlapping the newcomer; tiling on
 * each launch keeps the layout matching what the picker promises. Failures are
 * ignored per window: Wayland compositors may refuse absolute placement, and a
 * window that moved nowhere is still usable.
 *
 * `slotByInstance` carries the slots resolved for a view: without it the index
 * of the launch order would silently overwrite drag-and-drop assignments.
 */
export async function tileInstances(
  self: Svc,
  preset: LayoutPreset,
  instances: RunningInstance[],
  slotByInstance?: Map<string, number>,
): Promise<void> {
  const movable = instances.filter(
    (instance) =>
      instance.mode === "cdp" &&
      instance.targetId &&
      (instance.layoutId === undefined || instance.layoutId === preset.id),
  );
  if (movable.length < 2) return;

  await Promise.all(
    movable.map(async (instance, index) => {
      const entry = cdpRegistry.get(instance.id);
      const targetId = instance.targetId;
      if (!entry || !targetId) return;
      const slotIndex = slotByInstance?.get(instance.id) ?? instance.slotIndex ?? index;
      const bounds = self.slotBounds(preset, self.workArea(), slotIndex);
      await setWindowBounds(entry.browser, targetId, bounds).catch(() => {});
      self.placedBounds.set(instance.id, bounds);
    }),
  );
}

/**
 * A clean session promises to leave nothing behind, so its profile directory is
 * dropped once the browser is gone. A locked file must not abort shutdown.
 *
 * `rm` retries with exponential backoff, so a generous maxRetries can block for
 * seconds when Chromium is still flushing. Bound the first attempt to roughly a
 * third of a second: the common case is still covered inline, and a directory
 * that stays locked moves to the background retry instead of stalling the
 * window close or being abandoned until the next startup sweep.
 */
export async function disposeCleanProfile(self: Svc, instance: RunningInstance): Promise<void> {
  if (!instance.clean) return;
  if (!isCleanProfileDir(instance.profileDir)) return;
  const dir = instance.profileDir;
  try {
    await rm(dir, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
  } catch {
    self.retryCleanProfile(dir);
  }
}

/**
 * Removes clean-session directories left behind by a crash or a forced kill.
 * Only runs at startup, before this process has launched any browser of its
 * own, so nothing here can belong to a live window.
 */
export async function sweepCleanProfiles(self: Svc): Promise<void> {
  // Flatpak and Snap engines keep profiles outside profileRoot.
  const roots = [self.options.profileRoot];
  for (const engine of self.engines) {
    if (engine.profileBase) roots.push(engine.profileBase);
  }
  await removeCleanProfiles(roots);
}

export async function reapOrphans(self: Svc): Promise<void> {
  const owned = await findOwnedBrowserProcesses(self.options.profileRoot);
  for (const entry of owned) {
    try {
      if (process.platform === "win32") {
        const { execFile } = await import("node:child_process");
        execFile("taskkill", ["/PID", String(entry.pid), "/T", "/F"], () => {});
      } else {
        process.kill(entry.pid, "SIGKILL");
      }
    } catch {
      // The process may have exited between listing and killing.
    }
  }
}
