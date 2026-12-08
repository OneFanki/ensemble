// service 子模块共享的模块级常量与纯函数（自门面提出，行为原样）。
import type { LoginField } from "@shared/types";
import type { FillOutcome } from "../cdp/login";
import { t } from "../i18n/translate";

/**
 * How long a relogin waits before re-checking the session.
 *
 * The submit's answer — the cookie or localStorage token the probe reads —
 * arrives after the fill returns, and the SPA usually redirects right after;
 * probing immediately reads the pre-login state back.
 */
export const RELOGIN_SETTLE_MS = 2_000;

export function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

/** Canonical comparison key for a bookmark URL; unreadable input compares as itself. */
export function canonicalBookmarkUrl(url: string): string {
  try {
    return new URL(url).toString();
  } catch {
    return url;
  }
}

/** Three decimals is plenty for a 4K screen and keeps stored presets readable. */
export function roundFraction(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Drops rows the UI may have left empty while the user was editing. */
export function sanitizeLoginFields(fields: LoginField[] | undefined): LoginField[] | undefined {
  const cleaned = (fields ?? [])
    .map((field) => ({ label: field.label.trim(), value: field.value.trim() }))
    .filter((field) => field.label);
  return cleaned.length > 0 ? cleaned : undefined;
}

/** Human readable notes about fields the fill could not place. */
export function fillWarnings(outcome: FillOutcome): string[] {
  const notes: string[] = [];
  if (outcome.missingExtra.length > 0) {
    notes.push(t("auth.missingFields", { fields: outcome.missingExtra.join("、") }));
  }
  if (outcome.unmatchedInputs.length > 0) {
    notes.push(t("auth.unmatchedFields", { fields: outcome.unmatchedInputs.join("、") }));
  }
  return notes;
}
