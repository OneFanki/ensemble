import type { Identity, RoleColor, Site } from "@shared/types";

export type IdentitiesMode = "use" | "edit";

export interface IdentityGroup {
  siteId: string;
  name: string;
  url: string;
  site?: Site;
  people: Identity[];
  total: number;
}

export type TranslateFn = (key: string, params?: Record<string, unknown>) => string;

export function roleVar(color: RoleColor): string {
  return `var(--role-${color})`;
}

export function formatRelative(iso: string | undefined, t: TranslateFn): string {
  if (!iso) return t("app.statusUnchecked");
  const delta = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(delta / 60_000);
  if (minutes < 1) return t("app.justNow");
  if (minutes < 60) return t("app.minutesAgo", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("app.hoursAgo", { count: hours });
  return t("app.daysAgo", { count: Math.floor(hours / 24) });
}

export function statusLabelOf(identity: Identity, isRunning: boolean, t: TranslateFn): string {
  if (isRunning) return t("app.statusRunning");
  if (identity.status === "expired") return t("app.statusExpired");
  if (identity.status === "signed-in") return formatRelative(identity.lastCheckedAt, t);
  return t("app.statusUnchecked");
}

export function passwordLabelOf(identity: Identity, passwordSet: boolean, t: TranslateFn): string {
  if (identity.passwordMode === "reference") return t("app.passwordReferenced");
  if (!passwordSet) return t("app.passwordNotSet");
  return identity.passwordMode === "custom" ? t("app.passwordCustom") : t("app.passwordInherit");
}

/**
 * The facts the card folds into "+N".
 *
 * Only things a user set on purpose: a browser that differs from the default,
 * and each extra login field by its label. The list is also the chip's tooltip,
 * so folding them never hides what they are — it only stops them from reflowing
 * the grid.
 */
export function extraFactsOf(identity: Identity, engineBrand: string | undefined): string[] {
  const facts: string[] = [];
  if (engineBrand) facts.push(engineBrand);
  for (const field of identity.extraFields ?? []) facts.push(field.label);
  return facts;
}
