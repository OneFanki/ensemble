// 工作区与账号包的导出导入：加解密、校验与落库。
import { createKdfParams, deriveKey, open, seal } from "../credentials/crypto";
import { EXPORT_FORMAT, EXPORT_VERSION, exportCounts } from "@shared/transfer";
import type { ImportResult, WorkspaceExportFile } from "@shared/transfer";
import { resolvePassword } from "../credentials/vault";
import { accountBundleCounts, accountSecretKey, buildAccountBundle } from "@shared/accounts-transfer";
import type { AccountBundleFile, BundleCounts, BundleImportResult, BundlePreview, BundleSecrets } from "@shared/accounts-transfer";
import { randomUUID } from "node:crypto";
import { Identity } from "@shared/types";
import { t } from "../i18n/translate";
import type { Svc } from "./helpers";

/**
 * Builds a portable snapshot. Volatile state (login status, browser profiles,
 * running instances) is deliberately dropped: it belongs to this machine.
 * Secrets are only included when a passphrase is supplied, sealed with the same
 * scrypt + AES-256-GCM construction as the vault.
 */
export async function exportWorkspace(svc: Svc, passphrase?: string): Promise<{
  file: WorkspaceExportFile;
  counts: ReturnType<typeof exportCounts>;
  secretsIncluded: boolean;
}> {
  const file: WorkspaceExportFile = {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    sites: svc.data.sites.map((item) => ({ ...item })),
    identities: svc.data.identities.map((item) => {
      const { lastCheckedAt: _checked, ...rest } = item;
      return { ...rest, status: "unknown" as const };
    }),
    views: svc.data.views.map((item) => ({
      ...item,
      identityIds: [...item.identityIds],
      slotAssignments: { ...item.slotAssignments },
      paths: { ...item.paths },
    })),
    flows: svc.data.flows.map((flow) => ({
      ...flow,
      params: flow.params.map((param) => ({ ...param })),
      steps: flow.steps.map((step) => ({ ...step })),
    })),
    layoutPresets: svc.data.layoutPresets.map((item) => ({
      ...item,
      slots: item.slots.map((slot) => ({ ...slot })),
    })),
    bookmarks: svc.data.bookmarks.map((item) => ({ ...item })),
    bookmarkFolders: svc.data.bookmarkFolders.map((item) => ({ ...item })),
  };

  if (passphrase) {
    if (svc.vault.locked) throw new Error(t("vault.locked"));
    const secrets = {
      site: {} as Record<string, string>,
      identity: {} as Record<string, string>,
    };
    for (const site of svc.data.sites) {
      const password = await svc.vault.get({ kind: "site", id: site.id });
      if (password) secrets.site[site.id] = password;
    }
    for (const identity of svc.data.identities) {
      const password = await svc.vault.get({ kind: "identity", id: identity.id });
      if (password) secrets.identity[identity.id] = password;
    }
    const kdf = createKdfParams();
    file.secrets = { kdf, payload: seal(deriveKey(passphrase, kdf), JSON.stringify(secrets)) };
  }

  return { file, counts: exportCounts(file), secretsIncluded: Boolean(file.secrets) };
}
/**
 * Merges a validated export into the current workspace. Entries whose
 * site is missing are skipped rather than attached to the wrong scope.
 */
export async function importWorkspace(svc: Svc, file: WorkspaceExportFile, passphrase?: string): Promise<ImportResult> {
  let secrets: { site: Record<string, string>; identity: Record<string, string> } | undefined;
  if (file.secrets) {
    if (!passphrase) throw new Error(t("error.importNeedsPassphrase"));
    try {
      const key = deriveKey(passphrase, file.secrets.kdf);
      const parsed = JSON.parse(open(key, file.secrets.payload)) as {
        site?: Record<string, string>;
        identity?: Record<string, string>;
      };
      secrets = {
        site: parsed.site ?? {},
        identity: parsed.identity ?? {},
      };
    } catch {
      throw new Error(t("error.importPassphrase"));
    }
    // Writing needs the encryption key, so a locked master-password vault must
    // be unlocked first rather than importing everything except the passwords.
    if (svc.vault.locked) throw new Error(t("vault.locked"));
  }

  let added = 0;
  let updated = 0;

  for (const site of file.sites) {
    const existing = svc.data.sites.find((item) => item.id === site.id);
    if (existing) {
      Object.assign(existing, site, { updatedAt: new Date().toISOString() });
      updated += 1;
    } else {
      svc.data.sites.push({ ...site });
      added += 1;
    }
  }

  const siteIds = new Set(svc.data.sites.map((item) => item.id));
  let skipped = 0;
  for (const identity of file.identities) {
    if (!identity.siteId || !siteIds.has(identity.siteId)) {
      skipped += 1;
      continue;
    }
    const existing = svc.data.identities.find((item) => item.id === identity.id);
    if (existing) {
      Object.assign(existing, identity, { updatedAt: new Date().toISOString() });
      updated += 1;
    } else {
      svc.data.identities.push({ ...identity });
      added += 1;
    }
  }

  const identityIds = new Set(svc.data.identities.map((item) => item.id));
  for (const view of file.views) {
    if (!siteIds.has(view.siteId)) {
      skipped += 1;
      continue;
    }
    const members = view.identityIds.filter((id) => identityIds.has(id));
    if (members.length === 0) {
      skipped += 1;
      continue;
    }
    const slots = Object.fromEntries(
      Object.entries(view.slotAssignments).filter(([id]) => members.includes(id)),
    );
    const existing = svc.data.views.find((item) => item.id === view.id);
    if (existing) {
      Object.assign(existing, view, {
        identityIds: members,
        slotAssignments: slots,
        updatedAt: new Date().toISOString(),
      });
      updated += 1;
    } else {
      svc.data.views.push({ ...view, identityIds: members, slotAssignments: slots });
      added += 1;
    }
  }

  /*
   * Flows merge by id like everything else, but a flow whose site is not in
   * this workspace is skipped: the steps are written against that site's UI,
   * and re-homing them onto a different site would point them at a page they
   * were never meant for.
   */
  for (const flow of file.flows ?? []) {
    if (!siteIds.has(flow.siteId)) {
      skipped += 1;
      continue;
    }
    const existing = svc.data.flows.find((item) => item.id === flow.id);
    if (existing) {
      Object.assign(existing, flow, {
        params: flow.params.map((param) => ({ ...param })),
        steps: flow.steps.map((step) => ({ ...step })),
        updatedAt: new Date().toISOString(),
      });
      updated += 1;
    } else {
      svc.data.flows.push({
        ...flow,
        params: flow.params.map((param) => ({ ...param })),
        steps: flow.steps.map((step) => ({ ...step })),
      });
      added += 1;
    }
  }

  const builtinIds = new Set(["free", "1x1", "2x1", "1x2", "2x2", "3x1"]);
  for (const preset of file.layoutPresets) {
    if (builtinIds.has(preset.id)) continue;
    const existing = svc.data.layoutPresets.find((item) => item.id === preset.id);
    if (existing) {
      Object.assign(existing, preset, { builtin: false });
      updated += 1;
    } else {
      svc.data.layoutPresets.push({ ...preset, builtin: false });
      added += 1;
    }
  }

  /*
   * Folders merge before the bookmarks that point at them, so every imported
   * `folderId` resolves in one pass. Bookmarks have no site to belong to, so
   * nothing is skipped for them. Their `order` is reassigned from the end
   * rather than trusted: the incoming file knows only its own ordering, and
   * letting it write absolute keys would drop imported bookmarks in between
   * the ones already here.
   */
  for (const folder of file.bookmarkFolders ?? []) {
    const existing = svc.data.bookmarkFolders.find((item) => item.id === folder.id);
    if (existing) {
      Object.assign(existing, folder, { updatedAt: new Date().toISOString() });
      updated += 1;
    } else {
      svc.data.bookmarkFolders.push({ ...folder });
      added += 1;
    }
  }
  let nextOrder = svc.data.bookmarks.reduce((max, item) => Math.max(max, item.order), -1) + 1;
  const importedBookmarks = [...(file.bookmarks ?? [])].sort((a, b) => a.order - b.order);
  for (const bookmark of importedBookmarks) {
    const existing = svc.data.bookmarks.find((item) => item.id === bookmark.id);
    if (existing) {
      Object.assign(existing, bookmark, {
        order: existing.order,
        updatedAt: new Date().toISOString(),
      });
      // Object.assign cannot express "the import says unfiled": a missing key
      // would leave the local folder in place, so the field is set or cleared
      // explicitly like `saveBookmark` does.
      if (bookmark.folderId) existing.folderId = bookmark.folderId;
      else delete existing.folderId;
      updated += 1;
    } else {
      svc.data.bookmarks.push({ ...bookmark, order: nextOrder });
      nextOrder += 1;
      added += 1;
    }
  }

  let importedSecrets = 0;
  if (secrets) {
    for (const [id, password] of Object.entries(secrets.site)) {
      if (!siteIds.has(id)) continue;
      await svc.vault.set({ kind: "site", id }, password);
      importedSecrets += 1;
    }
    for (const [id, password] of Object.entries(secrets.identity)) {
      if (!identityIds.has(id)) continue;
      await svc.vault.set({ kind: "identity", id }, password);
      importedSecrets += 1;
    }
  }

  svc.persist();
  return {
    ...exportCounts(file),
    added,
    updated,
    importedSecrets,
    skipped,
  };
}

// ---------- account bundles (share a subset of accounts) ----------
/**
 * Packages selected sites/accounts for another person.
 *
 * Separate from `exportWorkspace` on purpose: that one is a machine-migration
 * file (everything, ids preserved). This one carries only what was chosen, and
 * leaves ids out of the matching path so it can land in someone else's
 * workspace, where the ids differ.
 */
export async function exportAccounts(svc: Svc, input: {
  siteIds: string[];
  identityIds: string[];
  passphrase?: string;
  note?: string;
}): Promise<{ file: AccountBundleFile; counts: BundleCounts }> {
  const wantedSites = new Set(input.siteIds);
  const wantedIdentities = new Set(input.identityIds);
  // An account selection implies its site, otherwise the account would have
  // nowhere to attach on the receiving side. An account with no site cannot be
  // exported: `buildAccountBundle` groups accounts by site, so it would be
  // dropped silently and the user would count accounts that never arrived.
  for (const identity of svc.data.identities) {
    if (wantedIdentities.has(identity.id) && identity.siteId) wantedSites.add(identity.siteId);
  }
  const sites = svc.data.sites.filter((site) => wantedSites.has(site.id));
  if (sites.length === 0) throw new Error("没有选择任何站点或账号");

  const identities = svc.data.identities.filter(
    (identity) =>
      Boolean(identity.siteId) &&
      wantedSites.has(identity.siteId as string) &&
      (wantedIdentities.size === 0 || wantedIdentities.has(identity.id)),
  );

  let passwords: BundleSecrets | undefined;
  if (input.passphrase) {
    if (svc.vault.locked) throw new Error(t("vault.locked"));
    passwords = { site: {}, identity: {} };
    for (const site of sites) {
      const password = await svc.vault.get({ kind: "site", id: site.id });
      if (password) passwords.site[site.baseUrl] = password;
    }
    for (const identity of identities) {
      const site = sites.find((item) => item.id === identity.siteId);
      if (!site) continue;
      const resolved = await resolvePassword(
        svc.vault,
        identity,
        identity.siteId,
        svc.data.identities,
      );
      if (resolved.password) {
        passwords.identity[accountSecretKey(site.baseUrl, identity.username)] = resolved.password;
      }
    }
  }

  const file = buildAccountBundle({
    sites,
    identities,
    ...(passwords ? { passwords } : {}),
    ...(input.note ? { note: input.note } : {}),
  });
  // The plaintext never becomes part of the bundle object; only the sealed
  // blob is attached, and only after this point.
  if (input.passphrase && passwords) {
    const kdf = createKdfParams();
    file.secrets = {
      kdf,
      payload: seal(deriveKey(input.passphrase, kdf), JSON.stringify(passwords)),
    };
  }
  return { file, counts: accountBundleCounts(file) };
}
/**
 * Decrypts a bundle's password blob.
 *
 * Lives here rather than in `shared/` because the crypto helpers belong to the
 * core layer; the shared module only describes the format.
 */
export function openBundleSecrets(svc: Svc, file: AccountBundleFile, passphrase: string): BundleSecrets {
  if (!file.secrets) return { site: {}, identity: {} };
  try {
    const parsed = JSON.parse(
      open(deriveKey(passphrase, file.secrets.kdf), file.secrets.payload),
    ) as { site?: Record<string, string>; identity?: Record<string, string> };
    return { site: parsed.site ?? {}, identity: parsed.identity ?? {} };
  } catch {
    throw new Error("口令不对，无法解开这个文件里的密码");
  }
}
/** What importing this bundle would touch, so the user can decide. */
export function previewAccountBundle(svc: Svc, file: AccountBundleFile): BundlePreview {
  const matchingSites = file.sites
    .filter((bundled) => svc.data.sites.some((site) => site.baseUrl === bundled.baseUrl))
    .map((bundled) => bundled.name);
  return {
    ...accountBundleCounts(file),
    version: file.version,
    exportedAt: file.exportedAt,
    hasSecrets: Boolean(file.secrets),
    matchingSites,
  };
}
/**
 * Merges a bundle into this workspace.
 *
 * Sites are matched by base URL and accounts by username within the resolved
 * site: the sender's ids mean nothing here, and matching on them would either
 * overwrite an unrelated local account or create a duplicate of one.
 */
export async function importAccountBundle(svc: Svc, file: AccountBundleFile, passphrase?: string): Promise<BundleImportResult> {
  let secrets: BundleSecrets | undefined;
  if (file.secrets) {
    if (!passphrase) throw new Error(t("error.importNeedsPassphrase"));
    if (svc.vault.locked) throw new Error(t("vault.locked"));
    secrets = svc.openBundleSecrets(file, passphrase);
  }

  let sitesAdded = 0;
  let accountsAdded = 0;
  let accountsUpdated = 0;
  let passwordsWritten = 0;
  let skipped = 0;
  const now = new Date().toISOString();

  for (const bundled of file.sites) {
    let site = svc.data.sites.find((item) => item.baseUrl === bundled.baseUrl);
    if (!site) {
      site = {
        id: randomUUID(),
        name: bundled.name,
        baseUrl: bundled.baseUrl,
        loginPath: bundled.loginPath,
        ...(bundled.authCheckPath ? { authCheckPath: bundled.authCheckPath } : {}),
        autoSubmit: bundled.autoSubmit,
        createdAt: now,
        updatedAt: now,
      };
      svc.data.sites.push(site);
      sitesAdded += 1;
    }
    const targetSite = site;
    const sitePassword = secrets?.site[bundled.baseUrl];
    if (bundled.hasPassword && sitePassword) {
      await svc.vault.set({ kind: "site", id: targetSite.id }, sitePassword);
      passwordsWritten += 1;
    }

    for (const account of bundled.accounts) {
      const secretKey = accountSecretKey(bundled.baseUrl, account.username);
      // Bundles written before sites stopped owning login fields carry them
      // here. They meant "every account on this site" then, so each account
      // gets them now unless it already sets the same label.
      const fields = [
        ...account.extraFields,
        ...bundled.extraFields.filter(
          (inherited) =>
            !account.extraFields.some(
              (own) => own.label.trim().toLowerCase() === inherited.label.trim().toLowerCase(),
            ),
        ),
      ].map((field) => ({ ...field }));
      const existing = svc.data.identities.find(
        (item) =>
          item.siteId === targetSite.id &&
          item.username.trim().toLowerCase() === account.username.trim().toLowerCase(),
      );
      let identity: Identity;
      if (existing) {
        existing.name = account.name;
        existing.role = account.role;
        existing.color = account.color;
        existing.startPath = account.startPath;
        if (account.note) existing.note = account.note;
        existing.extraFields = fields;
        if (account.hasPassword) existing.passwordMode = "custom";
        existing.updatedAt = now;
        identity = existing;
        accountsUpdated += 1;
      } else {
        identity = {
          id: randomUUID(),
          siteId: targetSite.id,
          name: account.name,
          username: account.username,
          role: account.role,
          color: account.color,
          passwordMode: account.hasPassword ? "custom" : "inherit",
          status: "unknown",
          startPath: account.startPath,
          extraFields: fields,
          ...(account.note ? { note: account.note } : {}),
          createdAt: now,
          updatedAt: now,
        };
        svc.data.identities.push(identity);
        accountsAdded += 1;
      }

      const password = secrets?.identity[secretKey];
      if (account.hasPassword && password) {
        await svc.vault.set({ kind: "identity", id: identity.id }, password);
        passwordsWritten += 1;
      } else if (account.hasPassword) {
        // The bundle says it has a password but none decrypted: say so instead
        // of silently saving an account that can never log in.
        skipped += 1;
      }
    }
  }

  svc.persist();
  return {
    ...accountBundleCounts(file),
    sitesAdded,
    accountsAdded,
    accountsUpdated,
    skipped,
    passwordsWritten,
  };
}

// ---------- settings ----------
