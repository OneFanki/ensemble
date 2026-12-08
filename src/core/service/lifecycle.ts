// 启动初始化、快照投影与事件广播。
import { mergeManualEngines } from "../engines";
import { t } from "../i18n/translate";
import { CredentialPresence, WorkspaceSnapshot } from "@shared/types";
import type { Svc } from "./helpers";

export async function initialize(svc: Svc, ): Promise<void> {
  // Older builds could store `plain:` payloads when no keyring existed. Rewrite
  // them with OS protection before anything can read them.
  await svc.vault.migrateLegacyPlaintext();
  // Anything recorded as running from a previous session is stale: the app owns
  // browser lifetimes, so no instance can survive a restart. A non-empty list
  // means the last shutdown was not graceful, so browsers may still be alive.
  svc.needsOrphanSweep = svc.data.instances.length > 0;
  svc.data.instances = [];
  svc.persist();
  // Use the cached engine list so the first paint is not blocked by scanning.
  const cached = svc.cachedEngines();
  svc.engines = mergeManualEngines(cached, svc.data.manualEngines);
  svc.enginesReady = cached.length > 0;
}
/**
 * Slow startup work that must not block the window: reclaim orphaned browsers
 * from a previous crash, then refresh the engine list in the background.
 */
export async function startBackgroundMaintenance(svc: Svc, ): Promise<void> {
  svc.maintenanceDone = (async () => {
    if (svc.needsOrphanSweep) {
      await svc.reapOrphans();
    }
    await svc.sweepCleanProfiles();
    await svc.scanAvailableEngines();
    svc.emit();
  })();
  await svc.maintenanceDone;
}
export function snapshot(svc: Svc, ): WorkspaceSnapshot {
  return {
    sites: svc.data.sites,
    bookmarks: [...svc.data.bookmarks].sort((a, b) => a.order - b.order),
    bookmarkFolders: [...svc.data.bookmarkFolders].sort((a, b) => a.order - b.order),
    identities: svc.data.identities,
    views: svc.data.views,
    flows: svc.data.flows,
    engines: svc.engines,
    enginesReady: svc.enginesReady,
    instances: [...svc.liveInstances.values()],
    layoutPresets: svc.data.layoutPresets,
    settings: svc.settingsSnapshot(),
    credentials: svc.credentialPresence(),
    platform: svc.options.platform,
    appVersion: svc.options.appVersion,
    userDataDir: svc.options.userDataDir,
    systemLocale: svc.options.systemLocale ?? "",
  };
}
export function credentialPresence(svc: Svc, ): CredentialPresence {
  const presence = svc.vault.presence();
  const mode = svc.vault.mode;
  const warning = svc.vault.secure
    ? svc.vault.hasLegacyPlaintext
      ? t("vault.legacyPlain")
      : undefined
    : svc.vault.backend === "basic_text"
      ? t("vault.basicText")
      : t("vault.unavailable");
  return {
    secure: svc.vault.secure,
    backend: svc.vault.backend,
    mode,
    locked: svc.vault.locked,
    canManageMaster: mode === "master" || svc.vault.secure,
    ...(warning ? { warning } : {}),
    site: presence.site,
    identity: presence.identity,
  };
}
export function persist(svc: Svc, ): void {
  svc.store.write(svc.data);
  svc.options.onChange?.();
}
export function emit(svc: Svc, ): void {
  svc.options.onChange?.();
}

// ---------- sites ----------
export async function shutdown(svc: Svc, ): Promise<void> {
  await svc.stopAll();
}

// ---------- read helpers for the UI ----------
