// 设置生效：主题重绘与设置补丁的统一应用点（IPC 与 MCP 工具共用）。

import { nativeTheme } from "electron";
import { setCoreLocale } from "@core/i18n/translate";
import { resolveLocale } from "@shared/locale";
import { settingsPatchSchema } from "@shared/schemas";
import type { AppSettings, SettingsPatch } from "@shared/types";
import { broadcastWorkspace, ctx } from "./app-context";

import { isDarkTheme, systemLocaleTag, titleBarOverlay } from "./config";
import { applyProxyToDefaultSession } from "./proxy";

export function applyTheme(theme: AppSettings["theme"]): void {
  ctx.currentTheme = theme;
  nativeTheme.themeSource = theme;
  if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) return;
  ctx.mainWindow.setBackgroundColor(isDarkTheme(theme) ? "#0b0d10" : "#f3efe6");
  if (process.platform !== "darwin") {
    ctx.mainWindow.setTitleBarOverlay(titleBarOverlay(theme));
  }
}

/**
 * Applies a settings patch and every live side effect that belongs to it.
 *
 * Shared by the settings page (IPC) and the MCP `update_settings` tool, so an
 * AI change lands exactly like a person's: theme repainted, locale re-resolved,
 * zoom applied to open pages, proxy re-applied to the default session, workspace
 * rebroadcast. A second copy of this sequence would drift, and the resulting
 * bug — the value is persisted but nothing on screen changes, so the setting
 * looks ignored — is silent and confusing.
 *
 * Returns the parsed patch: the values that were actually written, which is all
 * a caller needs to echo back.
 */
export function applySettingsPatch(patch: SettingsPatch): SettingsPatch {
  if (!ctx.service) throw new Error("工作区尚未就绪");
  const parsed = settingsPatchSchema.parse(patch);
  // Apply to the cache first: saveSettings emits synchronously, and the overlay
  // visibility decision inside that broadcast must already see the new value.
  if (ctx.settingsCache) ctx.settingsCache = { ...ctx.settingsCache, ...parsed };
  const settings = ctx.service.saveSettings(parsed);
  ctx.settingsCache = settings;
  if (parsed.theme) applyTheme(parsed.theme);
  // "system" is resolved, not stored: the core layer needs a concrete language,
  // and it has to get the same one the renderer will pick.
  setCoreLocale(resolveLocale(settings.locale, systemLocaleTag()));
  // The zoom setting reaches open pages only through this call: untouched
  // pages follow it, pages the user zoomed by hand keep their factor.
  if (parsed.browserZoom !== undefined) ctx.embedded?.setDefaultZoom(settings.browserZoom);
  // Same rule for the viewport default: pages that never made their own choice
  // follow it, and a page that picked a size (or opted out) stays as it is.
  if ("browserViewport" in parsed) {
    ctx.embedded?.setDefaultViewport(settings.browserViewport ?? undefined);
  }
  // Sampling settings apply live too: a user who widened the window to watch a
  // slow climb expects the chart in front of them to widen, not the next one.
  if ("perfWindowMs" in parsed || "perfSampleIntervalMs" in parsed) {
    ctx.embedded?.setPerfConfig({
      intervalMs: settings.perfSampleIntervalMs,
      windowMs: settings.perfWindowMs,
    });
  }
  // Proxy changes apply live: a download already failing behind Clash should
  // recover when the user fixes the setting, not on the next launch. Only the
  // default session is touched here; open pages keep the proxy they loaded
  // with until they reload, which is how a browser behaves.
  if (
    parsed.proxyMode !== undefined ||
    parsed.proxyUrl !== undefined ||
    parsed.proxyBypass !== undefined
  ) {
    void applyProxyToDefaultSession(settings).then((state) => {
      console.info(`[proxy] ${state.description}`);
    });
  }
  broadcastWorkspace();
  return parsed;
}
