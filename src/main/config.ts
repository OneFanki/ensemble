// 进程级配置与启动副作用。必须在入口 index.ts 的其它子模块之前 import：
// 本文件的顶层语句会解析 userData、设置应用名并追加 Chromium 开关。

import { app, nativeTheme, safeStorage } from "electron";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { SecretBox } from "@core/credentials/vault";
import { localeTag, resolveLocale } from "@shared/locale";
import type { AppSettings } from "@shared/types";
import { ctx } from "./app-context";
import type { AppContext } from "./app-context";
import { createTrustedUpdateFetch } from "./update-fetch";
import { DEV_APP_NAME, devUserDataDir } from "./user-data";

export const isDev = Boolean(process.env["ELECTRON_RENDERER_URL"]);

/**
 * Marks a child process as a spawned window rather than a full app instance.
 *
 * The tray is the one cross-window surface, so the primary instance alone owns
 * it: a spawned window carries this flag and skips tray creation, instead of
 * the taskbar filling with one identical icon per window.
 */
export const SPAWNED_WINDOW_ARG = "--ensemble-spawned-window";
export const isSpawnedWindow = process.argv.includes(SPAWNED_WINDOW_ARG);

/**
 * Whether this build runs the stock Electron binary rather than a packaged one.
 *
 * A spawned window is launched with `process.execPath`, and the two binaries
 * disagree about arguments: the stock binary needs the app directory as its
 * first argument or it runs Electron's welcome screen instead of this app
 * (observed as a child whose Chromium wrote caches but whose bundle never
 * executed). The packaged executable embeds the app and takes no path. The dev
 * env var is the wrong signal here — a direct `electron .` run has it unset and
 * still needs the path.
 */
export const runsStockElectronBinary = basename(process.execPath).toLowerCase().startsWith("electron");

/**
 * The download transport for update assets. One instance for the whole process:
 * it holds no state, and creating a fresh one per download would only re-parse
 * the same header list.
 */
export const trustedUpdateFetch = createTrustedUpdateFetch();

/**
 * Runs the app without putting anything on screen.
 *
 * Automated checks (the e2e scripts and the screenshot pass) drive a real app,
 * and a real app window steals focus from whoever is working at the machine —
 * a suite spawns the app dozens of times, so the window kept surfacing in front
 * of unrelated work. Everything the checks read (CDP, DOM, frozen captures,
 * MCP) works on a window that was never shown, so the fix is to not show it.
 *
 * Deliberately an environment variable rather than a settings flag: this is a
 * harness concern, not something a user would ever toggle.
 */
export const headless = process.env["ENSEMBLE_HEADLESS"] === "1";

/*
 * Sleep timings for the tab-sleep check.
 *
 * Headless runs normally keep every page unthrottled, which is right for the
 * other suites (a frozen page would turn a screenshot assertion into a timeout)
 * but leaves the sleep path untested. This switch turns the sweep back on with
 * the grace period and interval shrunk to seconds, so one check can observe a
 * page fall asleep and wake again without waiting a full minute. Production
 * ignores both variables.
 */
export const sleepTest = process.env["ENSEMBLE_SLEEP_TEST"] === "1";
export const sleepMsFromEnv = (name: string): number | undefined => {
  if (!sleepTest) return undefined;
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : undefined;
};
export const sleepGraceMs = sleepMsFromEnv("ENSEMBLE_SLEEP_GRACE_MS");
export const sleepSweepMs = sleepMsFromEnv("ENSEMBLE_SLEEP_SWEEP_MS");

/**
 * Shortens the dialog auto-dismiss wait, for an e2e.
 *
 * A separate knob from the sleep timings above because those are gated on
 * `ENSEMBLE_SLEEP_TEST`: a suite that only wants to prove "an unanswered dialog
 * goes away" should not have to turn page-freezing on to do it.
 */
export const dialogAutoDismissMs = (() => {
  const value = Number(process.env["ENSEMBLE_DIALOG_AUTO_DISMISS_MS"]);
  return Number.isFinite(value) && value > 0 ? value : undefined;
})();

// Lets an end-to-end check run against a throwaway workspace instead of the
// user's real one. Must happen before app ready: Electron derives session and
// partition storage from userData, so a late override would split the two.
export const userDataOverride = process.env["ENSEMBLE_USER_DATA"]?.trim();

/**
 * Development runs in a workspace of their own, never the installed app's.
 *
 * See `user-data.ts` for what used to go wrong when the two shared one. The
 * decision is made here, before the single-instance lock below, because that
 * lock lives inside userData: two directories are two instances.
 */
export const devDataDir = devUserDataDir({
  packaged: app.isPackaged,
  appDataDir: app.getPath("appData"),
  argv: process.argv,
  envOverride: userDataOverride,
});
/** True when this run is a development build with its own workspace. */
export const isolatedDev = devDataDir !== undefined;

if (userDataOverride) app.setPath("userData", userDataOverride);
else if (devDataDir) app.setPath("userData", devDataDir);

/**
 * How this build names itself in the title bar, the tray and the About panel.
 *
 * Set before anything reads `app.name`, and only for a development build: the
 * packaged app's name is what Electron derives its default userData path from, so
 * renaming it there would move an existing installation's data out from under it.
 */
export const appDisplayName = isolatedDev ? DEV_APP_NAME : "Ensemble";
if (isolatedDev) app.setName(DEV_APP_NAME);

// Chromium's UI language follows the app's. This is the tag that reaches
// `navigator.language` inside every embedded page, so a site that localizes by
// browser language sees the same language the user reads the app in.
//
// `locale: "system"` resolves to the OS language here — the same resolver the
// renderer uses, so the two can never disagree. Must be set before app ready;
// reading settings.json here is fine because userData was resolved just above.
try {
  const settings = JSON.parse(readFileSync(join(app.getPath("userData"), "settings.json"), "utf8"));
  const locale = resolveLocale(
    settings.locale === "zh" || settings.locale === "en" ? settings.locale : "system",
    app.getPreferredSystemLanguages?.()[0] ?? process.env["LANG"],
  );
  app.commandLine.appendSwitch("lang", localeTag(locale));
} catch {
  // No settings yet (first run): Chromium picks the system language.
}

/**
 * `safeStorage` adapter. Electron 45 deprecated the synchronous
 * `isEncryptionAvailable`/`encryptString`/`decryptString` (removal in 46), so
 * this box speaks the async API only.
 *
 * `available` stays a synchronous property because the vault reads it from
 * synchronous getters (`secure`). It is a snapshot taken once by `init()`,
 * which the app awaits before any window exists — OS-keychain availability does
 * not change over a session, so a snapshot is not a lie.
 */
export class SafeStorageBox implements SecretBox {
  private availableSnapshot = false;
  private initialised = false;

  get backend(): string {
    if (process.platform === "linux") {
      const backend = safeStorage.getSelectedStorageBackend?.();
      return backend ?? "unknown";
    }
    return process.platform === "win32" ? "dpapi" : process.platform === "darwin" ? "keychain" : "unknown";
  }

  get kind(): "os" {
    return "os";
  }

  get available(): boolean {
    return this.availableSnapshot;
  }

  async init(): Promise<void> {
    this.availableSnapshot = await safeStorage.isAsyncEncryptionAvailable();
    this.initialised = true;
  }

  private ensureReady(): void {
    if (!this.initialised) {
      throw new Error("System credential storage is not initialised");
    }
  }

  async encrypt(plain: string): Promise<string> {
    // There is no plaintext fallback: a machine without a usable keychain must
    // either install one or protect the vault with a master password.
    this.ensureReady();
    if (!this.availableSnapshot) {
      throw new Error("System credential storage is unavailable");
    }
    const encrypted = await safeStorage.encryptStringAsync(plain);
    return `enc:${encrypted.toString("base64")}`;
  }

  async decrypt(payload: string): Promise<string> {
    this.ensureReady();
    if (!payload.startsWith("enc:")) throw new Error("Unknown credential payload");
    const decrypted = await safeStorage.decryptStringAsync(Buffer.from(payload.slice(4), "base64"));
    // A rotated key signals `shouldReEncrypt`; re-sealing immediately would race
    // the caller's write. The vault already rewrites on every save, so this
    // passes the plaintext through and the next `set()` persists fresh ciphertext.
    return decrypted.result;
  }
}

/**
 * How long the window load may hold up the rest of startup.
 *
 * The window is visible from the first frame; this deadline only decides when
 * the code behind it (embedded surface, tray, MCP endpoint) stops waiting for a
 * `did-finish-load` that may never arrive.
 */
export const RENDERER_LOAD_TIMEOUT_MS = 15_000;

/**
 * Native window-control colors mirror the renderer tokens for each theme.
 *
 * The colour has to be the *frame* token, not the toolbar's: the overlay is
 * drawn over the tab strip band, and the active tab is the only thing there that
 * takes the toolbar colour. Painting the overlay in the toolbar colour left a
 * light rectangle beside a grey strip.
 */
export const TITLEBAR_COLORS = {
  dark: { color: "#191d22", symbolColor: "#b0b9c4" },
  light: { color: "#dee2e7", symbolColor: "#4d5661" },
} as const;

export function isDarkTheme(theme: AppSettings["theme"]): boolean {
  if (theme === "dark") return true;
  if (theme === "light") return false;
  return nativeTheme.shouldUseDarkColors;
}

/**
 * Height of the window's top band — the tab strip, which is also the drag
 * region and the surface that reserves the caption area.
 *
 * Must match `--titlebar-height` in `tokens.css` (`34px`): the OS draws the
 * window buttons over the client area at this height, so a mismatch either
 * leaves a gap under them or has them overlap the controls. The strip is the
 * window's first row; the address row sits under it and has its own height.
 */
export const TITLEBAR_HEIGHT = 34;

export function titleBarOverlay(theme: AppSettings["theme"]): Electron.TitleBarOverlay {
  return { ...TITLEBAR_COLORS[isDarkTheme(theme) ? "dark" : "light"], height: TITLEBAR_HEIGHT };
}

export function userDataDir(): string {
  return app.getPath("userData");
}

export function profileRoot(): string {
  return join(userDataDir(), "profiles");
}

/**
 * The OS language tag, e.g. "zh-CN".
 *
 * `app.getPreferredSystemLanguages()` reports the OS setting; `--lang` (which
 * this app sets from its own preference) does not affect it. That distinction is
 * the whole point: resolving `locale: "system"` against `navigator.language`
 * would just read back the app's own choice.
 */
export function systemLocaleTag(): string {
  const preferred = app.getPreferredSystemLanguages?.();
  const first = Array.isArray(preferred) && preferred.length > 0 ? preferred[0] : undefined;
  return first ?? process.env["LANG"] ?? process.env["LC_ALL"] ?? "";
}
