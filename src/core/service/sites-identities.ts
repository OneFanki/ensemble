import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import type { Identity, IdentityDraft, Site, SiteDraft } from "@shared/types";
import { resolvePassword } from "../credentials/vault";
import { t } from "../i18n/translate";
import type { Svc } from "./helpers";
import { sanitizeLoginFields, trimTrailingSlash } from "./internals";

/**
 * Adds or updates a site, optionally with its default password.
 *
 * The password rides on the draft instead of a follow-up `setPassword` call
 * because a new site has no id to address until it is saved: the dialog would
 * have to save, read the new id back, and save again. One write, and a locked
 * vault fails before anything is stored rather than leaving a site whose
 * password silently did not land.
 *
 * `password` empty means "leave whatever is there"; `clearSitePassword` is the
 * explicit removal. Two separate signals because a blank input field is a
 * common accident, and treating it as "delete the saved password" would lose
 * a secret the user never asked to lose.
 */
export async function saveSite(self: Svc, draft: SiteDraft): Promise<Site> {
  const now = new Date().toISOString();
  const password = typeof draft.password === "string" ? draft.password : "";
  // Checked up front: writing the site and then failing on the vault would
  // leave the dialog reporting an error for a site that now exists.
  if (password || draft.clearSitePassword) self.guardVaultUnlocked();

  let site: Site;
  if (draft.id) {
    const existing = self.data.sites.find((item) => item.id === draft.id);
    if (!existing) throw new Error(t("error.siteMissing"));
    Object.assign(existing, {
      name: draft.name,
      baseUrl: trimTrailingSlash(draft.baseUrl),
      loginPath: draft.loginPath,
      authCheckPath: draft.authCheckPath,
      authCheckSignedOut: draft.authCheckSignedOut,
      authTokenKey: draft.authTokenKey,
      authTokenHeader: draft.authTokenHeader,
      autoSubmit: draft.autoSubmit,
      updatedAt: now,
    });
    site = existing;
  } else {
    site = {
      id: randomUUID(),
      name: draft.name,
      baseUrl: trimTrailingSlash(draft.baseUrl),
      loginPath: draft.loginPath,
      authCheckPath: draft.authCheckPath,
      authCheckSignedOut: draft.authCheckSignedOut,
      authTokenKey: draft.authTokenKey,
      authTokenHeader: draft.authTokenHeader,
      autoSubmit: draft.autoSubmit,
      createdAt: now,
      updatedAt: now,
    };
    self.data.sites.push(site);
  }
  // Only what the user actually did. An empty input and an unfelt checkbox
  // both mean "leave the stored password alone".
  if (password) await self.vault.set({ kind: "site", id: site.id }, password);
  else if (draft.clearSitePassword) self.vault.clear({ kind: "site", id: site.id });

  self.persist();
  return site;
}

export function deleteSite(self: Svc, id: string): void {
  const identityIds = self.data.identities
    .filter((identity) => identity.siteId === id)
    .map((identity) => identity.id);
  for (const instance of [...self.liveInstances.values()]) {
    if (instance.siteId === id) {
      void self.stopInstance(instance.id);
    }
  }
  const removedViewIds = new Set(
    self.data.views.filter((view) => view.siteId === id).map((view) => view.id),
  );
  self.data.sites = self.data.sites.filter((item) => item.id !== id);
  self.data.identities = self.data.identities.filter((item) => item.siteId !== id);
  self.data.views = self.data.views.filter((item) => item.siteId !== id);
  // A flow is a sequence of steps against one site's UI; without the site it
  // has nowhere to run, so it goes with it rather than lingering as an entry
  // that can only fail.
  self.data.flows = self.data.flows.filter((item) => item.siteId !== id);
  for (const identityId of identityIds) {
    self.vault.clear({ kind: "identity", id: identityId });
  }
  self.vault.clearSite(id);
  if (self.settings.lastViewId && removedViewIds.has(self.settings.lastViewId)) {
    delete self.settings.lastViewId;
    self.settingsStore.write(self.settings);
  }
  self.persist();
}

/**
 * Moves a site within the list.
 *
 * The array order is the only order: sites are grouped by tag in the UI, and
 * the same global order decides the order inside every group (and the order
 * of the site groups on the identity and flow pages). Moving a site into
 * another tag group is an edit of the site's tags, not a reorder, so it stays
 * in the site dialog.
 */
export function moveSite(self: Svc, id: string, toIndex: number): void {
  const from = self.data.sites.findIndex((site) => site.id === id);
  if (from < 0) throw new Error(t("error.siteMissing"));
  const [moved] = self.data.sites.splice(from, 1);
  if (!moved) return;
  const target = Math.max(0, Math.min(self.data.sites.length, Math.trunc(toIndex)));
  self.data.sites.splice(target, 0, moved);
  self.persist();
}

export async function saveIdentity(
  self: Svc,
  draft: IdentityDraft,
  password?: string,
): Promise<Identity> {
  const site = self.data.sites.find((item) => item.id === draft.siteId);
  if (!site) throw new Error(t("error.siteMissing"));
  const now = new Date().toISOString();
  // A reference reuses the source wholesale, so validate it before writing
  // anything: pointing at a missing or second-hand reference would produce an
  // identity that cannot log in and gives no clue why.
  const source = self.resolveCredentialSource(draft);

  let identity: Identity;
  if (draft.id) {
    const existing = self.data.identities.find((item) => item.id === draft.id);
    if (!existing) throw new Error(t("error.identityMissing"));
    // An identity other identities point at cannot become a reference itself:
    // that would create a chain, and chains are deliberately not supported.
    if (source && self.data.identities.some((item) => item.credentialFrom === existing.id)) {
      throw new Error(t("error.referenceHasDependents"));
    }
    Object.assign(existing, {
      // Without this line the dialog's site picker did nothing on an existing
      // account: every other field was written, so the form reported success
      // while the account stayed where it was.
      siteId: draft.siteId,
      name: source ? source.name : draft.name,
      username: source ? source.username : draft.username,
      role: source ? source.role : draft.role,
      color: source ? source.color : draft.color,
      engineId: draft.engineId,
      startPath: draft.startPath,
      passwordMode: draft.passwordMode,
      credentialFrom: draft.passwordMode === "reference" ? draft.credentialFrom : undefined,
      // Extra login fields belong to the account, so they never follow a reference.
      extraFields: sanitizeLoginFields(draft.extraFields),
      note: source ? source.note : draft.note,
      updatedAt: now,
    });
    identity = existing;
  } else {
    identity = {
      id: randomUUID(),
      siteId: draft.siteId,
      name: source ? source.name : draft.name,
      username: source ? source.username : draft.username,
      role: source ? source.role : draft.role,
      color: source ? source.color : draft.color,
      engineId: draft.engineId,
      startPath: draft.startPath,
      passwordMode: draft.passwordMode,
      ...(draft.passwordMode === "reference" && draft.credentialFrom
        ? { credentialFrom: draft.credentialFrom }
        : {}),
      extraFields: sanitizeLoginFields(draft.extraFields),
      note: source ? source.note : draft.note,
      status: "unknown",
      createdAt: now,
      updatedAt: now,
    };
    self.data.identities.push(identity);
  }

  if (password) {
    await self.vault.set({ kind: "identity", id: identity.id }, password);
  }
  if (draft.passwordMode === "inherit") {
    self.vault.clear({ kind: "identity", id: identity.id });
  }
  // A reference is "exactly the same account", so editing the source has to
  // reach everyone pointing at it. Without this the copied fields drift and the
  // UI cannot explain why two identities that share a login show different names.
  if (identity.passwordMode !== "reference") self.syncDependents(identity);
  self.persist();
  return identity;
}

/**
 * Points a set of accounts at one site.
 *
 * Two jobs, one method: accounts whose site was lost (see the identity type's
 * `siteId` note) get a home again, and moving accounts between sites is the
 * same write. Nothing else about the account changes — credentials, extra
 * fields and tags are the account's own.
 *
 * The external-browser profile lives under `<root>/<siteId>/<id>`, so a moved
 * account starts a fresh profile there. That is acceptable for the re-link
 * case this exists for (an unlinked account could never launch at all); the
 * built-in surface keeps its session, because its partition is keyed by the
 * account id.
 */
export function linkIdentitiesToSite(
  self: Svc,
  identityIds: string[],
  siteId: string,
): { linked: number } {
  const site = self.data.sites.find((item) => item.id === siteId);
  if (!site) throw new Error(t("error.siteMissing"));
  const wanted = new Set(identityIds.map(String));
  const now = new Date().toISOString();
  let linked = 0;
  for (const identity of self.data.identities) {
    if (!wanted.has(identity.id) || identity.siteId === site.id) continue;
    identity.siteId = site.id;
    identity.updatedAt = now;
    linked += 1;
  }
  if (linked > 0) self.persist();
  return { linked };
}

/** Copies the synced fields of a reference source onto everyone referencing it. */
export function syncDependents(self: Svc, source: Identity): void {
  for (const dependent of self.data.identities) {
    if (dependent.credentialFrom !== source.id) continue;
    dependent.name = source.name;
    dependent.username = source.username;
    dependent.role = source.role;
    dependent.color = source.color;
    dependent.note = source.note;
    dependent.updatedAt = source.updatedAt;
  }
}

/**
 * Validates and returns the identity a reference points at.
 *
 * Returns undefined for non-reference modes. A reference must name an existing
 * identity that is not itself a reference, and may not point at itself.
 */
export function resolveCredentialSource(self: Svc, draft: IdentityDraft): Identity | undefined {
  if (draft.passwordMode !== "reference") return undefined;
  const sourceId = draft.credentialFrom;
  if (!sourceId) throw new Error(t("error.referenceMissing"));
  if (sourceId === draft.id) throw new Error(t("error.referenceSelf"));
  const source = self.data.identities.find((item) => item.id === sourceId);
  if (!source) throw new Error(t("error.referenceMissing"));
  if (source.passwordMode === "reference") throw new Error(t("error.referenceChain"));
  return source;
}

/**
 * Turns a reference into an independent copy.
 *
 * The resolved password is written as the identity's own `custom` credential, so
 * detaching can never fall back to the site default and silently change which
 * password is used. Synced display fields keep their current values.
 */
export async function detachReference(self: Svc, id: string): Promise<Identity> {
  const identity = self.data.identities.find((item) => item.id === id);
  if (!identity) throw new Error(t("error.identityMissing"));
  if (identity.passwordMode !== "reference") return identity;
  const resolved = await resolvePassword(
    self.vault,
    identity,
    identity.siteId,
    self.data.identities,
  );
  if (!resolved.password) throw new Error(t("error.referenceMissing"));
  await self.vault.set({ kind: "identity", id: identity.id }, resolved.password);
  identity.passwordMode = "custom";
  identity.credentialFrom = undefined;
  identity.updatedAt = new Date().toISOString();
  self.persist();
  return identity;
}

export async function deleteIdentity(self: Svc, id: string): Promise<void> {
  for (const instance of [...self.liveInstances.values()]) {
    if (instance.identityId === id) void self.stopInstance(instance.id);
  }
  // Identities referencing this one would otherwise have no way to log in and
  // no visible reason why. Materialise the resolved password into each of them
  // before the source disappears.
  const dependents = self.data.identities.filter((item) => item.credentialFrom === id);
  const resolved = await resolvePassword(
    self.vault,
    { id, passwordMode: "custom" },
    "",
    self.data.identities,
  );
  for (const dependent of dependents) {
    if (resolved.password) {
      await self.vault.set({ kind: "identity", id: dependent.id }, resolved.password);
      dependent.passwordMode = "custom";
    } else {
      dependent.passwordMode = "inherit";
    }
    dependent.credentialFrom = undefined;
    dependent.updatedAt = new Date().toISOString();
  }
  self.data.identities = self.data.identities.filter((item) => item.id !== id);
  for (const view of self.data.views) {
    view.identityIds = view.identityIds.filter((identityId) => identityId !== id);
    delete view.slotAssignments[id];
    delete view.paths[id];
  }
  self.data.views = self.data.views.filter((view) => view.identityIds.length > 0);
  self.vault.clear({ kind: "identity", id });
  self.persist();
}

/**
 * Drops the browser profile directory for one identity. Useful when a profile was
 * polluted before sync was disabled, or when the site's own state got corrupted.
 * Credentials stored in the vault are kept; only browser-side state is removed.
 */
export async function rebuildIdentityProfile(self: Svc, id: string): Promise<void> {
  const identity = self.data.identities.find((item) => item.id === id);
  if (!identity) throw new Error(t("error.identityMissing"));

  const running = [...self.liveInstances.values()].find((instance) => instance.identityId === id);
  if (running) {
    await self.stopInstance(running.id);
  }

  const dir = self.profileDirFor(id);
  if (dir) await rm(dir, { recursive: true, force: true });

  identity.status = "unknown";
  identity.lastCheckedAt = undefined;
  identity.updatedAt = new Date().toISOString();
  self.persist();
}
