// 凭据的写入、解锁与主密码管理。
import { VaultLockedError, resolvePassword } from "../credentials/vault";
import type { MissingCredentialReason } from "../credentials/vault";
import { PasswordOwner } from "@shared/types";
import { t } from "../i18n/translate";
import type { Svc } from "./helpers";

export async function setPassword(svc: Svc, owner: PasswordOwner, password: string): Promise<void> {
  svc.guardVaultUnlocked();
  await svc.vault.set(owner, password);
  svc.persist();
}
export function clearPassword(svc: Svc, owner: PasswordOwner): void {
  svc.vault.clear(owner);
  svc.persist();
}
export async function copyPassword(svc: Svc, owner: PasswordOwner): Promise<string | undefined> {
  svc.guardVaultUnlocked();
  return svc.vault.get(owner);
}
/**
 * Password an identity would log in with, following references.
 *
 * Kept in the main process: the embedded login resolver needs the resolved value
 * but the renderer must never see it.
 */
export async function resolvedPassword(svc: Svc, identityId: string): Promise<string | undefined> {
  svc.guardVaultUnlocked();
  const identity = svc.data.identities.find((item) => item.id === identityId);
  if (!identity) return undefined;
  return (await resolvePassword(svc.vault, identity, identity.siteId, svc.data.identities)).password;
}
/**
 * The same lookup as {@link resolvedPassword}, plus why it failed.
 *
 * Used by the fill path: "no password" alone sends the user to the wrong
 * dialog when the account merely inherits a site default that was never set.
 */
export async function resolvePasswordDetail(svc: Svc, identityId: string): Promise<{
  password?: string;
  source: "identity" | "site" | "missing";
  missing?: MissingCredentialReason;
}> {
  svc.guardVaultUnlocked();
  const identity = svc.data.identities.find((item) => item.id === identityId);
  if (!identity) return { source: "missing", missing: "identity-empty" };
  return resolvePassword(svc.vault, identity, identity.siteId, svc.data.identities);
}
export function unlockVault(svc: Svc, password: string): boolean {
  const unlocked = svc.vault.unlock(password);
  svc.emit();
  return unlocked;
}
export function lockVault(svc: Svc, ): void {
  svc.vault.lock();
  svc.emit();
}
export async function setMasterPassword(svc: Svc, password: string): Promise<void> {
  if (password.length < 8) throw new Error(t("vault.masterTooShort"));
  if (!svc.vault.secure) throw new Error(t("vault.unavailable"));
  await svc.vault.setMasterPassword(password);
  svc.emit();
}
export async function removeMasterPassword(svc: Svc, ): Promise<void> {
  await svc.vault.removeMasterPassword();
  svc.emit();
}
export async function changeMasterPassword(svc: Svc, current: string, next: string): Promise<boolean> {
  if (next.length < 8) throw new Error(t("vault.masterTooShort"));
  const changed = await svc.vault.changeMasterPassword(current, next);
  svc.emit();
  return changed;
}
export function guardVaultUnlocked(svc: Svc, ): void {
  if (svc.vault.locked) throw new VaultLockedError(t("vault.locked"));
}

// ---------- launching ----------
