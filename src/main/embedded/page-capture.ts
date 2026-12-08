// 嵌入式浏览器的文档级脚本注入、截图（含布局锁裁剪）、登录态探测与页内查找（从 browser.ts 抽离）。
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildElementRectExpression, describeTarget, type TargetInput } from "@core/cdp/inspect";
import {
  type AuthTokenSource,
  bodyMarksSignedOut,
  buildAuthCheckExpression,
  buildFillExpression,
} from "@core/cdp/login";
import type { MissingCredentialReason } from "@core/credentials/vault";
import { type EmbeddedDevice, type StageRect, viewIsOnScreen } from "@shared/embedded";
import type { BrowserWindow, WebContents } from "electron";
import type { CdpExecutor } from "./cdp";
import { flattenPngOntoWhite, pngIsFlat } from "./png";

export interface CaptureLoginPayload {
  username: string;
  password: string;
  baseUrl: string;
  submit: boolean;
  extraFields?: Array<{ label: string; value: string }>;
}

export type CaptureLoginResolution =
  | { ok: true; payload: CaptureLoginPayload }
  | { ok: false; missing: MissingCredentialReason | "no-identity" | "no-site-record" };

export interface CaptureTabRecord {
  id: string;
  identityId?: string;
  view: {
    webContents: WebContents;
    getBounds(): StageRect;
  };
  cdp: CdpExecutor;
  device?: EmbeddedDevice;
  zoomOverride?: number;
  initScripts?: Map<string, { source: string; createdAt: string }>;
}

export interface PageCaptureHost<T extends CaptureTabRecord = CaptureTabRecord> {
  readonly host: BrowserWindow | null;
  readonly shotDir: string;
  readonly headless?: boolean;
  readonly defaultZoom: number;
  readonly popouts?: {
    has(tabId: string): boolean;
    contentSize(tabId: string): { width: number; height: number } | undefined;
    visibility(tabId: string): { visible: boolean; minimized: boolean } | undefined;
    hostWebContents(tabId: string): WebContents | undefined;
  };
  readonly guests?: {
    primeForCapture?(host?: WebContents): Promise<boolean | void>;
  };
  readonly resolveLogin?: (identityId: string) => Promise<CaptureLoginResolution | undefined>;
  readonly createFlatCaptureError: () => Error;
  findTab(tabId: string): T | undefined;
  requireTab(tabId: string): T;
  findIdentityRoot(identityId: string): { id: string } | undefined;
  hostContentSize(): { width: number; height: number };
  applyZoom(tab: T, percent: number): void;
  syncSessionHold(tab: T): void;
  withDialogHint<R>(tab: T, run: () => Promise<R>): Promise<R>;
}

export async function addInitScriptImpl<T extends CaptureTabRecord>(
  host: PageCaptureHost<T>,
  tabId: string,
  source: string,
): Promise<{ scriptId: string }> {
  const tab = host.requireTab(tabId);
  const text = source.trim();
  if (!text) throw new Error("script 不能为空");
  const response = await tab.cdp.send<{ identifier: string }>(
    "Page.addScriptToEvaluateOnNewDocument",
    { source: text },
  );
  const scriptId = response?.identifier;
  if (!scriptId) throw new Error("页面没有返回脚本 id");
  if (!tab.initScripts) tab.initScripts = new Map();
  tab.initScripts.set(scriptId, { source: text, createdAt: new Date().toISOString() });
  host.syncSessionHold(tab);
  return { scriptId };
}

export function listInitScriptsImpl<T extends CaptureTabRecord>(
  host: PageCaptureHost<T>,
  tabId: string,
): Array<{ scriptId: string; createdAt: string; preview: string }> {
  const tab = host.findTab(tabId);
  if (!tab?.initScripts) return [];
  return [...tab.initScripts.entries()].map(([scriptId, entry]) => ({
    scriptId,
    createdAt: entry.createdAt,
    preview: entry.source.replace(/\s+/g, " ").slice(0, 120),
  }));
}

export async function removeInitScriptImpl<T extends CaptureTabRecord>(
  host: PageCaptureHost<T>,
  tabId: string,
  scriptId: string,
): Promise<void> {
  const tab = host.requireTab(tabId);
  if (!tab.initScripts?.has(scriptId)) throw new Error(`没有这个脚本：${scriptId}`);
  tab.initScripts.delete(scriptId);
  await tab.cdp
    .send("Page.removeScriptToEvaluateOnNewDocument", { identifier: scriptId })
    .catch(() => undefined);
  host.syncSessionHold(tab);
}

export async function replayInitScriptsImpl<T extends CaptureTabRecord>(
  host: PageCaptureHost<T>,
  tabId: string,
  cdp: CdpExecutor,
): Promise<number> {
  const tab = host.findTab(tabId);
  if (!tab?.initScripts?.size) return 0;
  const previous = [...tab.initScripts.values()];
  const rebuilt = new Map<string, { source: string; createdAt: string }>();
  for (const entry of previous) {
    try {
      const response = await cdp.send<{ identifier: string }>(
        "Page.addScriptToEvaluateOnNewDocument",
        { source: entry.source },
      );
      if (response?.identifier) {
        rebuilt.set(response.identifier, { source: entry.source, createdAt: entry.createdAt });
      }
    } catch {
      // A session that cannot take the registration loses that script; others continue.
    }
  }
  tab.initScripts = rebuilt;
  return rebuilt.size;
}

export async function cancelScriptImpl<T extends CaptureTabRecord>(
  host: PageCaptureHost<T>,
  tabId: string,
): Promise<void> {
  const tab = host.requireTab(tabId);
  await tab.cdp.send("Runtime.terminateExecution", {});
}

export function zoomFactorOfImpl(tab: CaptureTabRecord): number {
  try {
    const factor = tab.view.webContents.getZoomFactor();
    return factor > 0 ? factor : 1;
  } catch {
    return 1;
  }
}

export function isOnScreenImpl<T extends CaptureTabRecord>(
  host: PageCaptureHost<T>,
  tab: T,
): boolean {
  if (tab.view.webContents.isDestroyed()) return false;
  const popouts = host.popouts;
  if (popouts?.has(tab.id)) {
    const visibility = popouts.visibility(tab.id);
    const size = popouts.contentSize(tab.id);
    const bounds = tab.view.getBounds();
    return Boolean(
      visibility?.visible &&
        !visibility.minimized &&
        (size?.width ?? 0) > 0 &&
        (size?.height ?? 0) > 0 &&
        bounds.width > 0 &&
        bounds.height > 0,
    );
  }
  const win = host.host;
  if (!win || win.isDestroyed()) return false;
  return viewIsOnScreen(tab.view.getBounds(), host.hostContentSize(), {
    visible: win.isVisible(),
    minimized: win.isMinimized(),
  });
}

async function captureClipUnderLayoutLockImpl<T extends CaptureTabRecord>(
  host: PageCaptureHost<T>,
  tab: T,
  spec: TargetInput,
  options: { format?: "png" | "jpeg"; quality?: number; timeoutMs?: number },
): Promise<Buffer> {
  const contents = tab.view.webContents;
  const fallbackClip = async (): Promise<{
    clip: { x: number; y: number; width: number; height: number; scale: number };
  }> => {
    const box = await host.withDialogHint(tab, () =>
      tab.cdp.evaluate<{
        clip: { x: number; y: number; width: number; height: number } | null;
        devicePixelRatio: number;
      }>(buildElementRectExpression(spec)),
    );
    if (!box?.clip) {
      throw new Error(`元素不在可视区域内，无法截取：${describeTarget(spec)}`);
    }
    const zoom = zoomFactorOfImpl(tab);
    const displayRatio = zoom > 0 ? box.devicePixelRatio / zoom : box.devicePixelRatio;
    return {
      clip: {
        ...box.clip,
        scale: 1 / (displayRatio > 0 ? displayRatio : 1),
      },
    };
  };
  const probe = await tab.cdp.evaluate<{
    viewportWidth: number;
    viewportHeight: number;
    devicePixelRatio: number;
  }>(
    "(() => ({ viewportWidth: innerWidth, viewportHeight: innerHeight, devicePixelRatio: devicePixelRatio || 1 }))()",
  );
  try {
    await tab.cdp.send("Emulation.setDeviceMetricsOverride", {
      width: probe.viewportWidth,
      height: probe.viewportHeight,
      deviceScaleFactor: probe.devicePixelRatio,
      mobile: false,
    });
    if (!contents.isDestroyed()) contents.setZoomFactor(1);
  } catch {
    const { clip } = await fallbackClip();
    return tab.cdp.screenshot({
      format: options.format,
      quality: options.quality,
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      clip,
    });
  }
  try {
    const box = await host.withDialogHint(tab, () =>
      tab.cdp.evaluate<{
        clip: { x: number; y: number; width: number; height: number } | null;
        devicePixelRatio: number;
      }>(buildElementRectExpression(spec)),
    );
    if (!box?.clip) {
      throw new Error(`元素不在可视区域内，无法截取：${describeTarget(spec)}`);
    }
    return await tab.cdp.screenshot({
      format: options.format,
      quality: options.quality,
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      clip: {
        ...box.clip,
        scale: 1 / (box.devicePixelRatio > 0 ? box.devicePixelRatio : 1),
      },
    });
  } finally {
    await tab.cdp.send("Emulation.clearDeviceMetricsOverride").catch(() => undefined);
    if (!contents.isDestroyed()) {
      try {
        host.applyZoom(tab, tab.zoomOverride ?? host.defaultZoom);
      } catch {
        // The page died under the capture; nothing to restore.
      }
    }
  }
}

export async function screenshotImpl<T extends CaptureTabRecord>(
  host: PageCaptureHost<T>,
  tabId: string,
  options: {
    format?: "png" | "jpeg";
    quality?: number;
    inline?: boolean;
    timeoutMs?: number;
    target?: TargetInput;
  } = {},
): Promise<{ path: string; bytes: number; data?: string; mimeType?: string }> {
  const tab = host.requireTab(tabId);
  let clip: { x: number; y: number; width: number; height: number; scale?: number } | undefined;
  let lockedBuffer: Buffer | undefined;
  if (options.target) {
    const spec = options.target;
    const box = await host.withDialogHint(tab, () =>
      tab.cdp.evaluate<{
        clip: { x: number; y: number; width: number; height: number } | null;
        devicePixelRatio: number;
      }>(buildElementRectExpression(spec)),
    );
    if (!box) throw new Error(`找不到要截取的元素：${describeTarget(spec)}`);
    if (!box.clip) {
      throw new Error(`元素不在可视区域内，无法截取：${describeTarget(spec)}`);
    }
    const zoom = zoomFactorOfImpl(tab);
    const displayRatio = zoom > 0 ? box.devicePixelRatio / zoom : box.devicePixelRatio;
    const needsEmulationLock = Math.abs(zoom - 1) > 0.001 && !tab.device;
    if (!needsEmulationLock) {
      clip = {
        ...box.clip,
        scale: 1 / (displayRatio > 0 ? displayRatio : 1),
      };
    } else {
      lockedBuffer = await captureClipUnderLayoutLockImpl(host, tab, spec, options);
    }
  }
  const raw =
    lockedBuffer ??
    (await (async () => {
      if (!clip && host.headless === true) {
        const size = await tab.cdp
          .evaluate<{ w: number; h: number; dpr: number }>(
            "(() => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio || 1 }))()",
          )
          .catch(() => undefined);
        if (size && size.w > 0 && size.h > 0) {
          const contents = tab.view.webContents;
          const zoomed = Math.abs(zoomFactorOfImpl(tab) - 1) > 0.001;
          let pinned = false;
          try {
            await tab.cdp.send("Emulation.setDeviceMetricsOverride", {
              width: size.w,
              height: size.h,
              deviceScaleFactor: size.dpr,
              mobile: false,
            });
            pinned = true;
            if (!contents.isDestroyed() && zoomed) contents.setZoomFactor(1);
            return await tab.cdp.screenshot({
              format: options.format,
              quality: options.quality,
              ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
              clip: {
                x: 0,
                y: 0,
                width: size.w,
                height: size.h,
                scale: 1 / (size.dpr > 0 ? size.dpr : 1),
              },
            });
          } catch {
            // Fall through to standard capture paths.
          } finally {
            if (pinned) {
              await tab.cdp.send("Emulation.clearDeviceMetricsOverride").catch(() => undefined);
              if (!contents.isDestroyed() && zoomed) {
                try {
                  host.applyZoom(tab, tab.zoomOverride ?? host.defaultZoom);
                } catch {
                  // Ignore dying page.
                }
              }
            }
          }
        }
      }
      const preferRenderer = !isOnScreenImpl(host, tab) && !clip;
      if (preferRenderer) {
        const guestContents = tab.view.webContents;
        const hostContents =
          host.host && !host.host.isDestroyed() ? host.host.webContents : undefined;
        const hostThrottled = hostContents ? hostContents.getBackgroundThrottling() : undefined;
        const guestThrottled = guestContents.isDestroyed()
          ? undefined
          : guestContents.getBackgroundThrottling();
        try {
          if (hostContents && hostThrottled) hostContents.setBackgroundThrottling(false);
          if (!guestContents.isDestroyed() && guestThrottled) {
            guestContents.setBackgroundThrottling(false);
          }
          return await tab.cdp.screenshot({
            format: options.format,
            quality: options.quality,
            preferRenderer,
            ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
          });
        } finally {
          if (hostContents && !hostContents.isDestroyed() && hostThrottled) {
            hostContents.setBackgroundThrottling(true);
          }
          if (!guestContents.isDestroyed() && guestThrottled) {
            guestContents.setBackgroundThrottling(true);
          }
        }
      }
      await host.guests?.primeForCapture?.(host.popouts?.hostWebContents(tab.id));
      return tab.cdp.screenshot({
        format: options.format,
        quality: options.quality,
        preferRenderer,
        ...(clip ? { clip } : {}),
        ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      });
    })());

  const buffer = options.format === "jpeg" ? raw : flattenPngOntoWhite(raw);
  if (options.format !== "jpeg" && pngIsFlat(buffer)) {
    throw host.createFlatCaptureError();
  }
  mkdirSync(host.shotDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const extension = options.format === "jpeg" ? "jpg" : "png";
  const file = join(host.shotDir, `${tab.id.slice(0, 8)}-${stamp}.${extension}`);
  writeFileSync(file, buffer);
  return {
    path: file,
    bytes: buffer.length,
    ...(options.inline
      ? {
          data: buffer.toString("base64"),
          mimeType: extension === "jpg" ? "image/jpeg" : "image/png",
        }
      : {}),
  };
}

export async function authProbeImpl<T extends CaptureTabRecord>(
  host: PageCaptureHost<T>,
  tabId: string,
  checkPath: string,
  baseUrl: string,
  signedOutMarker?: string,
  token?: AuthTokenSource,
): Promise<{
  ok: boolean;
  signedIn?: boolean;
  status?: number;
  signedOut?: boolean;
  reason?: string;
}> {
  const tab = host.requireTab(tabId);
  let expected = "";
  try {
    expected = new URL(baseUrl).origin;
  } catch {
    return { ok: false, reason: "bad-site" };
  }
  let origin = "";
  try {
    origin = await tab.cdp.evaluate<string>("location.origin");
  } catch {
    return { ok: false, reason: "not-loaded" };
  }
  if (!origin || origin === "null") return { ok: false, reason: "not-loaded" };
  if (origin !== expected) return { ok: false, reason: "cross-origin" };
  let result: { ok?: boolean; body?: string; status?: number } | undefined;
  try {
    result = await tab.cdp.evaluate<{ ok: boolean; body?: string; status?: number }>(
      buildAuthCheckExpression(checkPath, token),
      { awaitPromise: true },
    );
  } catch {
    return { ok: false, reason: "probe-failed" };
  }
  if (!result) return { ok: false, reason: "probe-failed" };
  const signedOut = bodyMarksSignedOut(result.body, signedOutMarker);
  const signedIn = result.ok === true && !signedOut;
  return {
    ok: true,
    signedIn,
    signedOut,
    ...(typeof result.status === "number" ? { status: result.status } : {}),
  };
}

export async function authProbeOfIdentityImpl<T extends CaptureTabRecord>(
  host: PageCaptureHost<T>,
  identityId: string,
  site: { authCheckPath?: string; baseUrl: string; authCheckSignedOut?: string },
  token?: AuthTokenSource,
): Promise<{ httpStatus: number; signedOut: boolean } | "unavailable" | undefined> {
  const root = host.findIdentityRoot(identityId);
  if (!root || !site.authCheckPath) return undefined;
  const probe = await authProbeImpl(
    host,
    root.id,
    site.authCheckPath,
    site.baseUrl,
    site.authCheckSignedOut,
    token,
  );
  if (!probe.ok || probe.status === undefined) return "unavailable";
  return { httpStatus: probe.status, signedOut: probe.signedOut === true };
}

export async function fillLoginImpl<T extends CaptureTabRecord>(
  host: PageCaptureHost<T>,
  tabId: string,
): Promise<{
  ok: boolean;
  reason?: string;
  submitted?: boolean;
  missingFields?: string[];
}> {
  const tab = host.requireTab(tabId);
  if (!tab.identityId) return { ok: false, reason: "no-identity" };
  const resolved = await host.resolveLogin?.(tab.identityId);
  if (!resolved) return { ok: false, reason: "no-password" };
  if (!resolved.ok) return { ok: false, reason: resolved.missing };
  const payload = resolved.payload;
  const origin = await tab.cdp.evaluate<string>("location.origin");
  if (!origin || origin === "null") return { ok: false, reason: "password-field-not-found" };
  let expected = "";
  try {
    expected = new URL(payload.baseUrl).origin;
  } catch {
    return { ok: false, reason: "bad-site" };
  }
  if (origin !== expected) return { ok: false, reason: "cross-origin" };
  const result = await tab.cdp.evaluate<{
    ok: boolean;
    reason?: string;
    submitted: boolean;
    missingExtra: string[];
  }>(
    buildFillExpression({
      username: payload.username,
      password: payload.password,
      submit: payload.submit,
      extraFields: payload.extraFields,
    }),
  );
  if (!result.ok) return { ok: false, reason: result.reason ?? "fill-failed" };
  return {
    ok: true,
    submitted: result.submitted,
    missingFields: result.missingExtra,
  };
}

export async function findInTabImpl<T extends CaptureTabRecord>(
  host: PageCaptureHost<T>,
  tabId: string,
  text: string,
  options: { forward?: boolean; findNext?: boolean } = {},
): Promise<{ matches: number; activeMatch: number }> {
  const tab = host.requireTab(tabId);
  const contents = tab.view.webContents;
  if (!text) {
    contents.stopFindInPage("clearSelection");
    return { matches: 0, activeMatch: 0 };
  }
  return new Promise((resolve) => {
    let settled = false;
    let last = { matches: 0, activeMatch: 0 };
    let quietTimer: NodeJS.Timeout | undefined;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      if (quietTimer) clearTimeout(quietTimer);
      contents.removeListener("found-in-page", listener);
      resolve(last);
    };
    const hardTimer = setTimeout(finish, 6_000);
    const listener = (
      _event: unknown,
      result: { finalUpdate: boolean; matches: number; activeMatchOrdinal: number },
    ) => {
      if (!result.finalUpdate) return;
      last = { matches: result.matches, activeMatch: result.activeMatchOrdinal };
      if (quietTimer) clearTimeout(quietTimer);
      if (result.matches > 0) {
        finish();
        return;
      }
      quietTimer = setTimeout(finish, 900);
    };
    contents.on("found-in-page", listener);
    const forward = options.forward ?? true;
    if (options.findNext) contents.findInPage(text, { findNext: true, forward });
    else if (!forward) contents.findInPage(text, { forward: false });
    else contents.findInPage(text);
  });
}

export function stopFindImpl<T extends CaptureTabRecord>(
  host: PageCaptureHost<T>,
  tabId: string,
): void {
  const tab = host.requireTab(tabId);
  tab.view.webContents.stopFindInPage("clearSelection");
}
