import type { EmbeddedTab } from "./types";

/**
 * What a tab is called in the chrome.
 *
 * A browser shows the page title, not the fact that the tab was opened. The
 * fallback label ("new tab", or the identity name for a tab opened for one)
 * only applies until the page reports a title.
 */
export function tabDisplayTitle(tab: Pick<EmbeddedTab, "title" | "label" | "url">): string {
  const title = tab.title.trim();
  if (!title || title.toLowerCase() === "about:blank") return tab.label;
  return title;
}

/** A tab that has not navigated anywhere yet; its address field starts empty. */
export function isBlankTab(tab: Pick<EmbeddedTab, "url">): boolean {
  return !tab.url || tab.url === "about:blank";
}

/** Largest site icon worth inlining; anything bigger is a misconfigured page. */
export const FAVICON_MAX_BYTES = 512 * 1024;

/**
 * Turns a downloaded icon into a `data:` URL the app renderer may draw.
 *
 * The renderer's CSP only allows `data:` images, so this conversion is the whole
 * reason the main process fetches icons at all. Lives here rather than in the
 * browser manager because the rules are the security-relevant part: anything
 * that is not a plain image type is refused rather than guessed at, since an
 * icon is untrusted bytes from a remote site.
 */
export function inlineFavicon(contentType: string | null, bytes: Uint8Array): string | undefined {
  const type = (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (!type.startsWith("image/")) return undefined;
  if (bytes.byteLength === 0 || bytes.byteLength > FAVICON_MAX_BYTES) return undefined;
  return `data:${type};base64,${toBase64(bytes)}`;
}

/**
 * Base64 without `Buffer` or `btoa`.
 *
 * This module is bundled for the renderer as well as the main process, so it has
 * to run in both: `Buffer` does not exist in a sandboxed renderer, and `btoa`
 * would need the whole payload copied into a binary string first.
 */
function toBase64(bytes: Uint8Array): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index] ?? 0;
    const b = bytes[index + 1];
    const c = bytes[index + 2];
    out += alphabet[a >> 2];
    out += alphabet[((a & 3) << 4) | ((b ?? 0) >> 4)];
    out += b === undefined ? "=" : alphabet[((b & 15) << 2) | ((c ?? 0) >> 6)];
    out += c === undefined ? "=" : alphabet[c & 63];
  }
  return out;
}

/**
 * Session partition for an identity's embedded pages.
 *
 * Deliberately separate from the identity's on-disk browser profile: those two
 * profiles are written by different Chromium builds, and pointing Electron at a
 * profile a newer Chrome last wrote risks a downgrade migration. Separate also
 * means the embedded surface cannot corrupt a working external login.
 */
export function embeddedPartition(key: string): string {
  return `persist:embedded-${key.replace(/[^A-Za-z0-9_-]/g, "_")}`;
}

/**
 * Fixed partition for the user's everyday browsing.
 *
 * Pages with no identity land here: the new-tab surface, a bookmark, a URL typed
 * into the address bar. It persists on purpose — logging in once has to keep
 * working across restarts, which is the whole point of being able to use this as
 * a normal browser and to let an assistant act on an already signed-in profile.
 *
 * The value still reads "clean" because that is the partition earlier versions
 * gave every identity-less page. Keeping the exact string adopts whatever logins
 * the user already has: an upgrade must not sign them out of everything.
 *
 * Profiles added later get their own name (see {@link embeddedProfilePartition}),
 * so this constant is now specifically *the built-in default profile's*
 * partition rather than "the daily partition" in general.
 */
export const EMBEDDED_DAILY_PARTITION = "persist:embedded-clean";

/** Id of the built-in everyday profile. Stable across every version. */
export const EMBEDDED_DEFAULT_PROFILE_ID = "default";

/** Id of the built-in ephemeral profile ("clean session"). */
export const EMBEDDED_CLEAN_PROFILE_ID = "clean";

/**
 * Prefix for a user-created profile's partition.
 *
 * Separate from the built-in default's literal name so that adding profiles did
 * not have to rename the one that already holds logins. The id is user-generated
 * but goes through the same sanitiser as a clean session: a partition string is
 * part of a filesystem path.
 */
export const EMBEDDED_PROFILE_PREFIX = "persist:profile-";

export function embeddedProfilePartition(profileId: string): string {
  return `${EMBEDDED_PROFILE_PREFIX}${profileId.replace(/[^A-Za-z0-9_-]/g, "_")}`;
}

/**
 * Prefix for a throwaway session, one per browser instance.
 *
 * No `persist:` prefix on purpose: Electron keeps such a session in memory only,
 * so its cookies die with the process. That is what "clean open" promises, and
 * the old shared, persistent partition could not keep it — it survived quitting
 * and was handed to the next clean tab as well.
 *
 * Keyed by instance so two clean instances never see each other's login either,
 * while the pages and popups of one instance still share it (a login flow that
 * opens a popup has to work).
 */
export const EMBEDDED_CLEAN_PREFIX = "embedded-clean-";

export function embeddedCleanPartition(instanceId: string): string {
  return `${EMBEDDED_CLEAN_PREFIX}${instanceId.replace(/[^A-Za-z0-9_-]/g, "_")}`;
}

/**
 * Which partition a page belongs to.
 *
 * An identity gets its own partition. Otherwise the page comes from a profile:
 * the built-in default keeps its historical literal, a user-created profile gets
 * a name derived from its id, and an ephemeral one gets a throwaway session keyed
 * by the running browser so two of them never share a login.
 */
export function embeddedTabPartition(input: {
  identityId?: string;
  clean?: boolean;
  /** Instance the page belongs to; names the throwaway session. */
  instanceId: string;
  /**
   * Profile the page belongs to. Absent means the built-in default, which keeps
   * every existing caller — and every login already stored under that
   * partition — working unchanged.
   */
  profileId?: string;
  /** True when `profileId` names an ephemeral profile. */
  ephemeral?: boolean;
}): string {
  if (input.identityId) return embeddedPartition(input.identityId);
  if (input.ephemeral || input.clean) return embeddedCleanPartition(input.instanceId);
  if (!input.profileId || input.profileId === EMBEDDED_DEFAULT_PROFILE_ID) {
    return EMBEDDED_DAILY_PARTITION;
  }
  return embeddedProfilePartition(input.profileId);
}

/**
 * Only http(s) and about:blank are navigable inside the embedded surface.
 * Everything else is either handed to the OS (`mailto:`) or refused, so a page
 * cannot use the embedded browser as a bridge to local files.
 */
export function normalizeEmbeddedUrl(input: string): string | undefined {
  const value = input.trim();
  if (!value) return undefined;
  if (value === "about:blank") return value;
  const parsed = parseHttpUrl(value);
  if (parsed) return parsed;
  // A bare host such as "localhost:3000" parses as a URL whose scheme is
  // "localhost:", not as a failure — so the retry has to sit outside the parse
  // attempt rather than in a catch block.
  if (value.includes("://")) return undefined;
  return parseHttpUrl(`http://${value}`);
}

function parseHttpUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

/**
 * Strips the Electron token so sites do not classify the client as unusual.
 *
 * Also rewrites the Chrome version to the `major.0.0.0` form a real browser
 * sends. Electron hands out the full version (`156.0.8078.75`) and the full
 * number belongs in Client Hints, not in the UA string — a UA carrying it is
 * itself an anomaly signal.
 *
 * This is only the request-side half; the missing `window.chrome` members are
 * restored by `clientIdentityScript` (see `@core/cdp/client-identity`), which
 * has to run before the page's own scripts.
 */
export function desktopUserAgent(raw: string, chromeVersion?: string): string {
  const stripped = raw
    .replace(/\sElectron\/[\d.]+/i, "")
    .replace(/\s+Ensemble\/[\d.]+/i, "")
    .trim();
  const major = (chromeVersion ?? "").split(".")[0] ?? "";
  if (!/^\d+$/.test(major)) return stripped;
  return stripped.replace(/Chrome\/[\d.]+/i, `Chrome/${major}.0.0.0`);
}
