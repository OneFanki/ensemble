import type { EmbeddedDevice } from "@shared/embedded";

/** URL equality that ignores the hash and a trailing slash on the path. */
export function samePage(a: string, b: string): boolean {
  if (!a || !b) return false;
  try {
    const left = new URL(a);
    const right = new URL(b);
    const trim = (value: string) => value.replace(/\/+$/, "");
    return (
      left.origin === right.origin &&
      trim(left.pathname) === trim(right.pathname) &&
      left.search === right.search
    );
  } catch {
    return a === b;
  }
}

/**
 * Applies a device, or clears it.
 *
 * The main process owns the CDP work; this only says what the user chose. A
 * failed application is reported rather than swallowed — a device that silently
 * did nothing is indistinguishable from a page that ignores emulation.
 */
export async function applyEmbeddedDevice(
  tabId: string,
  device: EmbeddedDevice | null,
  notify: (message: string, tone: "error") => void,
): Promise<void> {
  try {
    await window.ensemble.setEmbeddedDevice(tabId, device);
  } catch (error) {
    notify(String((error as Error)?.message ?? error), "error");
  }
}

/** The viewport menu and the device panel share one channel; see setEmbeddedViewport. */
export async function applyEmbeddedViewport(
  tabId: string,
  mode: { width: number; height: number } | "adaptive" | "inherit",
  notify: (message: string, tone: "error") => void,
): Promise<void> {
  try {
    await window.ensemble.setEmbeddedViewport(tabId, mode);
  } catch (error) {
    notify(String((error as Error)?.message ?? error), "error");
  }
}

/** Maps a login-fill failure reason from main to the user-facing i18n key. */
export function fillReasonKey(reason?: string): string {
  switch (reason) {
    case "no-identity":
      return "app.browserFillNoIdentity";
    case "no-password":
      // Kept for older surfaces and for a resolver that could not say more.
      return "app.browserFillNoPassword";
    // The four specific reasons. Each names the dialog that actually fixes it:
    // "no password" alone sent users to edit the account when the site was the
    // one missing its default.
    case "identity-empty":
      return "app.browserFillIdentityEmpty";
    case "site-empty":
      return "app.browserFillSiteEmpty";
    case "no-site":
    case "no-site-record":
      return "app.browserFillNoSite";
    case "reference-broken":
      return "app.browserFillReferenceBroken";
    case "cross-origin":
      return "app.browserFillCrossOrigin";
    default:
      return "app.browserFillFailed";
  }
}
