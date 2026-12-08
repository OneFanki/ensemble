// 浏览器身份档案的增删改、默认档案切换与合并保留。
import { BUILTIN_PROFILES, DEFAULT_SETTINGS } from "@shared/defaults";
import { EMBEDDED_DEFAULT_PROFILE_ID } from "@shared/embedded";
import { AppSettings, BrowserProfile } from "@shared/types";
import { open } from "../credentials/crypto";
import type { Svc } from "./helpers";

/**
 * Adds a profile.
 *
 * New profiles persist by default. An ephemeral one has nothing to keep, so
 * creating it in advance is pointless — "clean session" is built in and a
 * second one behaves identically — hence no option to ask for one here.
 */
export function createProfile(svc: Svc, name: string): AppSettings {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("身份名称不能为空");
  const profile: BrowserProfile = {
    id: `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: trimmed,
    retention: "persist",
  };
  svc.settings = { ...svc.settings, profiles: [...svc.settings.profiles, profile] };
  svc.settingsStore.write(svc.settings);
  svc.emit();
  return svc.settingsSnapshot();
}
/**
 * Renames a profile.
 *
 * The built-ins are refused: the default session is the name every other piece
 * of the interface refers to that jar by, and a renamed built-in would leave
 * the chooser's own wording disagreeing with the list. The clean session is not
 * a profile anyone manages either — it is the fixed throwaway.
 */
export function renameProfile(svc: Svc, id: string, name: string): AppSettings {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("身份名称不能为空");
  const target = svc.settings.profiles.find((profile) => profile.id === id);
  if (!target) throw new Error("会话不存在");
  if (target.builtin) throw new Error("内置身份不能改名");
  svc.settings = {
    ...svc.settings,
    profiles: svc.settings.profiles.map((profile) =>
      profile.id === id ? { ...profile, name: trimmed } : profile,
    ),
  };
  svc.settingsStore.write(svc.settings);
  svc.emit();
  return svc.settingsSnapshot();
}
/**
 * Removes a profile.
 *
 * The built-ins stay: "default" is where a bookmark with no account lands, and
 * removing it would leave that case with nothing to open in. A user profile can
 * go, and if it was the default the choice moves to the built-in rather than
 * dangling.
 *
 * The partition on disk is deliberately left alone. Deleting cookies is not
 * something "remove this row from a list" should do behind the user's back, and
 * re-adding a profile with the same id is not possible anyway (ids are fresh).
 */
export function deleteProfile(svc: Svc, id: string): AppSettings {
  const target = svc.settings.profiles.find((profile) => profile.id === id);
  if (!target) throw new Error("会话不存在");
  if (target.builtin) throw new Error("内置身份不能删除");
  const profiles = svc.settings.profiles.filter((profile) => profile.id !== id);
  const defaultProfileId =
    svc.settings.defaultProfileId === id
      ? (profiles.find((profile) => profile.id === EMBEDDED_DEFAULT_PROFILE_ID)?.id ??
        profiles[0]?.id ??
        EMBEDDED_DEFAULT_PROFILE_ID)
      : svc.settings.defaultProfileId;
  svc.settings = { ...svc.settings, profiles, defaultProfileId };
  svc.settingsStore.write(svc.settings);
  svc.emit();
  return svc.settingsSnapshot();
}
/** The profile a page with no account opens in when none is named. */
export function defaultProfile(svc: Svc, ): BrowserProfile {
  return (
    svc.settings.profiles.find((profile) => profile.id === svc.settings.defaultProfileId) ??
    svc.settings.profiles[0] ?? {
      id: EMBEDDED_DEFAULT_PROFILE_ID,
      name: "默认身份",
      retention: "persist",
    }
  );
}
/**
 * Chooses which profile a new page opens in when nobody names one.
 *
 * The ephemeral built-in is refused on purpose: a "default profile" that forgets
 * everything on quit would silently turn every bookmark into a signed-out page,
 * and the user would have no way to tell that from a broken login.
 */
export function setDefaultProfile(svc: Svc, id: string): AppSettings {
  const target = svc.settings.profiles.find((profile) => profile.id === id);
  if (!target) throw new Error("会话不存在");
  if (target.retention === "ephemeral") throw new Error("干净身份不能设为默认身份");
  if (svc.settings.defaultProfileId === id) return svc.settingsSnapshot();
  svc.settings = { ...svc.settings, defaultProfileId: id };
  svc.settingsStore.write(svc.settings);
  svc.emit();
  return svc.settingsSnapshot();
}
/**
 * The user-created persistent profiles the merge invitation is about.
 *
 * Accounts never sit in profiles — every account keeps its own session, which
 * is exactly why the profile concept is folding into the account concept. A
 * profile here is a named cookie jar for account-less pages, and any of them
 * means this workspace was built when profiles were a thing the user managed.
 */
export function mergeableProfiles(svc: Svc, ): Array<{ id: string; name: string }> {
  return svc.settings.profiles
    .filter((profile) => !profile.builtin && profile.retention === "persist")
    .map((profile) => ({ id: profile.id, name: profile.name }));
}
/**
 * Whether the settings page should show the merge invitation.
 *
 * Only workspaces that actually hold a user-created profile see it — a user
 * with just the built-in default has nothing to merge and must never be asked.
 * Once answered (merged or kept), `profilesMerged` keeps the invitation from
 * coming back: it is an offer on a settings page, not a dialog that interrupts.
 */
export function profileMergePending(svc: Svc, ): boolean {
  if (svc.settings.profilesMerged) return false;
  return svc.mergeableProfiles().length > 0;
}
/**
 * Merges every user-created profile into the built-in default.
 *
 * What merging means, concretely: the profile rows leave the settings list and
 * the default falls back to the built-in, so every account-less page from now
 * on opens in the one everyday jar. Nothing on disk is deleted — the built-in
 * surface keeps each profile's partition data under `<userData>/Partitions`,
 * and the external surface keeps `<profileRoot>/profiles/<id>` — because
 * "merge these rows" must never be the click that destroys logins the user
 * may still want. The trade-off is stated in the invitation: pages that were
 * signed in under a merged profile sign in again.
 *
 * Running windows are left alone for the same reason; they simply have no
 * launcher any more once this lands.
 */
export function mergeProfilesToDefault(svc: Svc, ): AppSettings {
  const merged = svc.mergeableProfiles();
  if (merged.length === 0) throw new Error("没有可合并的身份");
  const mergedIds = new Set(merged.map((profile) => profile.id));
  const profiles = svc.settings.profiles.filter((profile) => !mergedIds.has(profile.id));
  const defaultProfileId = mergedIds.has(svc.settings.defaultProfileId)
    ? (profiles.find((profile) => profile.id === EMBEDDED_DEFAULT_PROFILE_ID)?.id ??
      profiles[0]?.id ??
      EMBEDDED_DEFAULT_PROFILE_ID)
    : svc.settings.defaultProfileId;
  svc.settings = { ...svc.settings, profiles, defaultProfileId, profilesMerged: true };
  svc.settingsStore.write(svc.settings);
  svc.emit();
  return svc.settingsSnapshot();
}
/**
 * Answers the invitation with "keep them", so it stops showing.
 *
 * The rows stay exactly as they are. Nothing in the product opens a new page
 * in a named profile any more, so keeping them preserves what those jars hold
 * and nothing else; the data on disk is untouched either way.
 */
export function keepProfiles(svc: Svc, ): AppSettings {
  if (svc.settings.profilesMerged) return svc.settingsSnapshot();
  svc.settings = { ...svc.settings, profilesMerged: true };
  svc.settingsStore.write(svc.settings);
  svc.emit();
  return svc.settingsSnapshot();
}
/**
 * Takes the factory default layout while the user has never picked one.
 *
 * The default changed from 2×2 to no-layout: without this, every existing
 * install keeps a value it never chose (it came from the old factory default)
 * and the new default would only apply to fresh installs. Once anything picks
 * a layout, `layoutExplicit` is written and this stops touching the field.
 */
export function adoptDefaultLayout(svc: Svc, loaded: AppSettings): AppSettings {
  if (loaded.layoutExplicit) return loaded;
  return { ...loaded, layout: DEFAULT_SETTINGS.layout };
}
/**
 * Guarantees the two built-in profiles exist and that `defaultProfileId` points
 * at a real one.
 *
 * Three ways a settings file can be wrong here, all of them ordinary:
 *
 * - written before profiles existed, so the field is absent;
 * - hand-edited, with a built-in row removed;
 * - pointing `defaultProfileId` at a profile the user has since deleted.
 *
 * Any of these would leave a bookmark or a typed address with nowhere to open,
 * and the failure would surface as a blank page rather than as an error. The
 * built-ins are therefore re-inserted in place (keeping their position, so the
 * chooser does not reshuffle) and a dangling default falls back to the first
 * persistent profile.
 */
export function repairProfiles(svc: Svc, loaded: AppSettings): AppSettings {
  const existing = Array.isArray(loaded.profiles) ? loaded.profiles : [];
  const known = new Set(existing.map((profile) => profile.id));
  const missing = BUILTIN_PROFILES.filter((profile) => !known.has(profile.id));
  // Built-ins first, in their declared order, then whatever the user added —
  // but only if the file had none of them, otherwise the user's own ordering
  // is what they chose to look at.
  const profiles = missing.length
    ? [...existing, ...missing.map((profile) => ({ ...profile }))]
    : existing;
  const fallback =
    profiles.find((profile) => profile.id === EMBEDDED_DEFAULT_PROFILE_ID)?.id ??
    profiles.find((profile) => profile.retention === "persist")?.id ??
    profiles[0]?.id ??
    EMBEDDED_DEFAULT_PROFILE_ID;
  const defaultProfileId = profiles.some((profile) => profile.id === loaded.defaultProfileId)
    ? loaded.defaultProfileId
    : fallback;
  if (profiles === loaded.profiles && defaultProfileId === loaded.defaultProfileId) {
    return loaded;
  }
  return { ...loaded, profiles, defaultProfileId };
}

// ---------- credentials ----------
