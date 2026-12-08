import { resolve } from "node:path";

/**
 * Resolves the local Electron binary path across Windows, macOS, and Linux.
 */
export function resolveElectronBinary() {
  if (process.platform === "win32") {
    return resolve("node_modules/electron/dist/electron.exe");
  }
  if (process.platform === "darwin") {
    return resolve("node_modules/electron/dist/Electron.app/Contents/MacOS/Electron");
  }
  return resolve("node_modules/electron/dist/electron");
}

/**
 * Extra Chromium/Electron launch flags required in headless Linux CI containers
 * where user namespaces or suid sandbox may be unavailable.
 */
export function electronPlatformArgs() {
  return process.platform === "linux" ? ["--no-sandbox", "--disable-gpu-sandbox"] : [];
}
