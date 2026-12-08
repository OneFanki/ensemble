// 更新：检查、连通性探测、下载、安装与定时轮询。

// ---- update check / download / install ----

import { app, net, shell, webContents } from "electron";
import { spawn } from "node:child_process";
import { copyFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { downloadUpdateAsset } from "@core/update/download";
import { buildWindowsInstallScript, updateFileName } from "@core/update/install";
import { IPC } from "@shared/ipc";
import type { ConnectivityProbe, ConnectivityProbeResult } from "@shared/proxy";
import { CONNECTIVITY_PROBES } from "@shared/proxy";
import type { Platform } from "@shared/types";
import type { UpdateCheckResult, UpdateProgress } from "@shared/update";
import { evaluateUpdateFromList, parseReleasesList, RELEASES_LIST_API } from "@shared/update";
import { broadcastMessages, ctx, messageStore } from "./app-context";
import type { AppContext } from "./app-context";
import { shutdownAndQuit } from "./app-lifecycle";
import { trustedUpdateFetch } from "./config";

/** Absolute path of the verified installer, once the download completed. */
let downloadedUpdate: { path: string; version: string; assetName: string } | null = null;
let updateDownloading = false;
let updateTimer: NodeJS.Timeout | null = null;
/** First check runs a few seconds after launch, once the window is up. */
export const UPDATE_FIRST_CHECK_MS = 8_000;
/** How often a background check repeats while the app stays open. */
export const UPDATE_REPEAT_MS = 6 * 60 * 60 * 1_000;
// ---- update: check, download, install ----

export function sendUpdateProgress(progress: UpdateProgress): void {
  if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
    ctx.mainWindow.webContents.send(IPC.appUpdateProgress, progress);
  }
}

/**
 * Requests the release list so an install that skipped versions sees what each
 * of them changed. Never downloads; that is always a separate click.
 */
export async function checkForUpdate(): Promise<UpdateCheckResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  // The end-to-end probe points this at a local server so the real path (parse,
  // match an asset, verify) runs without publishing anything.
  const endpoint = process.env["ENSEMBLE_UPDATE_API"] ?? RELEASES_LIST_API;
  try {
    // `net.fetch`, not the global one: both are Chromium's network stack, but
    // only this one uses `session.defaultSession`, where `applyProxyToDefaultSession`
    // put the user's proxy. The global fetch runs on a session the app never
    // configures, so behind Clash the request hung until it timed out and the
    // download bar never moved.
    const response = await net.fetch(endpoint, {
      headers: { accept: "application/vnd.github+json", "user-agent": "ensemble-update-check" },
      signal: controller.signal,
    });
    if (!response.ok) {
      return {
        status: "error",
        current: app.getVersion(),
        message: `HTTP ${response.status}`,
      } satisfies UpdateCheckResult;
    }
    return evaluateUpdateFromList(
      app.getVersion(),
      parseReleasesList(await response.json()),
      process.platform as Platform,
      process.arch,
    );
  } catch (error) {
    return {
      status: "error",
      current: app.getVersion(),
      message: (error as Error).message,
    } satisfies UpdateCheckResult;
  } finally {
    clearTimeout(timer);
  }
}

export const CONNECTIVITY_TIMEOUT_MS = 5_000;

/**
 * The endpoints one connectivity test run probes.
 *
 * Same list as `CONNECTIVITY_PROBES`, with the e2e's local-server overrides
 * applied; an env override only exists so the flow can be driven without
 * reaching the real network.
 */
export function connectivityProbes(): ConnectivityProbe[] {
  return [
    {
      id: "updateApi",
      url:
        process.env["ENSEMBLE_CONNECTIVITY_UPDATE_API"] ??
        CONNECTIVITY_PROBES.find((probe) => probe.id === "updateApi")!.url,
    },
    {
      id: "proxyExit",
      url:
        process.env["ENSEMBLE_CONNECTIVITY_PROBE"] ??
        CONNECTIVITY_PROBES.find((probe) => probe.id === "proxyExit")!.url,
    },
  ];
}

/**
 * One GET through the default session, timed.
 *
 * The session is the point: it carries whatever `applyProxyToDefaultSession`
 * configured, so a probe answers the same question the update check answers.
 * A non-2xx response counts as a failure with its status kept — a proxy that
 * answers 502 is a finding, not a success.
 */
export async function runConnectivityProbe(probe: ConnectivityProbe): Promise<ConnectivityProbeResult> {
  const started = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONNECTIVITY_TIMEOUT_MS);
  try {
    const response = await net.fetch(probe.url, {
      headers: { "user-agent": "ensemble-connectivity-test" },
      signal: controller.signal,
    });
    const ms = Math.round(performance.now() - started);
    if (!response.ok) {
      return {
        id: probe.id,
        status: "error",
        ms,
        httpStatus: response.status,
        message: `HTTP ${response.status}`,
      };
    }
    return { id: probe.id, status: "ok", ms, httpStatus: response.status };
  } catch (error) {
    return {
      id: probe.id,
      status: "error",
      ms: Math.round(performance.now() - started),
      message: (error as Error).message,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Location the verified installer is written to for the current version. */
export function updateDownloadPath(assetName: string): string {
  const base = process.env["ENSEMBLE_UPDATE_DIR"] ?? join(app.getPath("temp"), "ensemble-updates");
  return join(base, updateFileName(assetName));
}

/**
 * Downloads the installer for the checked release and verifies its checksum.
 *
 * Nothing about the install happens without a user click, and the file is only
 * treated as ready after the SHA-256 GitHub published matches the bytes on disk.
 */
export async function downloadPendingUpdate(result: UpdateCheckResult): Promise<UpdateCheckResult> {
  const asset = result.asset;
  if (!asset?.sha256) {
    throw new Error("该版本没有提供校验值，无法安全下载。");
  }
  if (updateDownloading) throw new Error("正在下载更新，请稍候。");
  if (downloadedUpdate?.version === result.latest) return result;
  updateDownloading = true;
  const destination = updateDownloadPath(asset.name);
  sendUpdateProgress({ phase: "downloading", received: 0, total: asset.size || undefined });
  try {
    let lastEmit = 0;
    await downloadUpdateAsset(asset.url, destination, {
      expectedSha256: asset.sha256,
      // Same network stack as the update check, so the configured proxy still
      // applies, but driven through `net.request`: `net.fetch` leaves
      // `Response.url` empty on every redirect mode, and the downloader reads
      // that field to check where the bytes actually came from.
      fetchImpl: trustedUpdateFetch,
      onProgress: (received, total) => {
        // The renderer only needs a few updates per second; emitting per chunk
        // would flood IPC on a fast connection.
        const now = Date.now();
        if (now - lastEmit < 120 && received !== total) return;
        lastEmit = now;
        sendUpdateProgress({ phase: "downloading", received, ...(total ? { total } : {}) });
      },
    });
    sendUpdateProgress({ phase: "verifying", received: asset.size });
    downloadedUpdate = {
      path: destination,
      version: result.latest ?? result.current,
      assetName: asset.name,
    };
    sendUpdateProgress({ phase: "ready", received: asset.size });
    return result;
  } catch (error) {
    sendUpdateProgress({ phase: "error", received: 0, message: (error as Error).message });
    throw error;
  } finally {
    updateDownloading = false;
  }
}

/**
 * Applies the downloaded update.
 *
 * Windows is the only platform we can chain automatically: the installer runs
 * silently after the app exits and the new build is started again. macOS builds
 * are ad-hoc signed, so an automatic replace would be rejected by Gatekeeper and
 * the dmg is opened for the user instead. Linux AppImages can be swapped in place.
 */
export async function installDownloadedUpdate(): Promise<void> {
  const ready = downloadedUpdate;
  if (!ready) throw new Error("还没有下载完成的更新。");
  // In development the "installer" runs out of an unpacked build, and replacing
  // the Electron binary under a dev session would break the site. The
  // escape hatch exists only so the flow can be exercised deliberately.
  if (!app.isPackaged && process.env["ENSEMBLE_ALLOW_DEV_UPDATE"] !== "1") {
    throw new Error("开发模式下不会执行安装。");
  }

  if (process.platform === "win32") {
    const scriptPath = join(app.getPath("temp"), "ensemble-updates", "apply-update.cmd");
    // The running executable is exactly what the new build should replace and
    // relaunch; deriving it from the product name would guess instead of know.
    const targetExe = process.execPath;
    await writeFile(
      scriptPath,
      buildWindowsInstallScript({
        pid: process.pid,
        installerPath: ready.path,
        appExePath: targetExe,
      }),
      { encoding: "utf8", mode: 0o600 },
    );
    sendUpdateProgress({ phase: "installing", received: 0 });
    const child = spawn("cmd.exe", ["/c", scriptPath], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.unref();
    await shutdownAndQuit();
    return;
  }

  if (process.platform === "darwin") {
    // Open the verified dmg; the user finishes with the standard installer.
    sendUpdateProgress({ phase: "installing", received: 0 });
    await shell.openPath(ready.path);
    return;
  }

  // Linux: only an AppImage can be replaced under a running process by pointing
  // the user at the new file; a .deb needs the package manager.
  if (/\.AppImage$/i.test(ready.path)) {
    const target = process.env["APPIMAGE"];
    if (target) {
      await copyFile(ready.path, target);
      sendUpdateProgress({ phase: "installing", received: 0 });
      app.relaunch();
      await shutdownAndQuit();
      return;
    }
  }
  sendUpdateProgress({ phase: "installing", received: 0 });
  await shell.openPath(ready.path);
}

/** Schedules the launch-time check and the repeating ones. */
export function startUpdateWatcher(): void {
  if (updateTimer) return;
  const tick = async () => {
    // Only the check is automatic. A postponed version stays quiet until a newer
    // one appears, which is what makes "later" mean something.
    if (!ctx.settingsCache?.autoCheckUpdates) return;
    const result = await checkForUpdate();
    if (result.status !== "available" || !result.asset) return;
    if (ctx.settingsCache?.dismissedUpdateVersion === result.latest) return;
    ctx.pendingUpdate = result;
    /*
     * Recorded, not just announced.
     *
     * The dialog is easy to dismiss by accident, and then the only way to learn
     * again is to wait six hours or open settings. A row in history keeps it
     * findable; the same waiting version replaces its own row rather than
     * stacking one per check.
     */
    messageStore().add(
      {
        kind: "app",
        tone: "info",
        titleKey: "app.messagesUpdateAvailable",
        titleParams: { version: result.latest ?? "" },
      },
      12 * 60 * 60_000,
    );
    broadcastMessages();
    if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
      ctx.mainWindow.webContents.send(IPC.appUpdateAvailable, result);
    }
  };
  setTimeout(() => void tick(), UPDATE_FIRST_CHECK_MS);
  updateTimer = setInterval(() => void tick(), UPDATE_REPEAT_MS);
}

export function stopUpdateWatcher(): void {
  if (updateTimer) clearInterval(updateTimer);
  updateTimer = null;
}
