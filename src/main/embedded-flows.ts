// 内嵌页面编排入口：开视图、登录调度、流程开页与冷启动恢复。

import { webContents } from "electron";
import { shouldRecordAutoFill } from "@core/autofill-history";
import { resolveAuthTokenSource } from "@core/cdp/login";
import { t } from "@core/i18n/translate";
import type { Flow } from "@shared/flows";
import { IPC } from "@shared/ipc";
import { broadcastMessages, ctx, messageStore } from "./app-context";
import type { AppContext } from "./app-context";
import { embeddedStartUrl, ensureEmbeddedBrowser } from "./embedded-bridge";
import { EmbeddedBrowser } from "./embedded/browser";

/**
 * Opens (or merges into) the container of a saved view.
 *
 * Existing tabs are left alone so logins survive a relaunch; only missing members
 * are created. The definition is single-site today, which keeps slot assignments
 * meaningful, while the container itself has no site of its own.
 *
 * `reveal` decides whether the call also raises the app window and switches it
 * to the browser page. Every UI entry point wants that; an AI client does not —
 * it opens pages to work on them, and stealing focus from whatever the user was
 * doing is the difference between a background tool and an interruption.
 */
export async function openEmbeddedView(
  viewId: string,
  options: { reveal?: boolean; muted?: boolean } = {},
): Promise<ReturnType<EmbeddedBrowser["state"]>> {
  const reveal = options.reveal ?? true;
  if (!ctx.service) throw new Error("工作区尚未就绪");
  const view = ctx.service.findView(viewId);
  if (!view) throw new Error("视图不存在");
  const browser = ensureEmbeddedBrowser();
  // Reveal first: every member below awaits its own page load, and a
  // four-account view would hold the switch to the browser page for four loads
  // if the switch waited for them. The container is activated at the end, so the
  // stage fills in behind the switch instead of the switch waiting for it.
  if (reveal) browser.focusPage();
  const containerId = browser.ensureView({
    viewDefinitionId: view.id,
    name: view.name,
    layoutId: view.layoutId,
  });
  for (const identityId of view.identityIds) {
    if (browser.findIdentityTab(containerId, identityId)) continue;
    const url = embeddedStartUrl(identityId);
    if (!url) continue;
    const identity = ctx.service.findIdentity(identityId);
    const tab = await browser.createTab({
      url,
      identityId,
      siteId: identity?.siteId ?? view.siteId,
      label: identity?.name ?? t("tab.unnamed"),
      ...(identity?.color ? { color: identity.color } : {}),
      viewId: containerId,
      origin: "view",
      // AI 打开的视图成员与其它 AI 开页一样创建期预静音：加载期间开始出声的
      // 页面不会外放；始终无声的页面则不带静音标记，也不显示声音图标。
      ...(options.muted ? { muted: true } : {}),
    });
    // A view launch fills credentials just like an external launch does.
    // Without this, opening a saved view left every login form empty while the
    // single-account path filled fine — the same action behaved differently
    // depending on which entry point was used.
    void scheduleEmbeddedLogin(tab.id, identityId);
  }
  // The saved slot assignments are identity ids; map them onto the tabs that
  // exist so a reopened view comes back in the same arrangement.
  const slots: Record<string, number> = {};
  for (const [identityId, index] of Object.entries(view.slotAssignments)) {
    const tab = browser.findIdentityTab(containerId, identityId);
    if (tab) slots[tab.id] = index;
  }
  browser.applySlotAssignments(containerId, slots);
  const next = browser.activateView(containerId);
  ctx.service.rememberLaunchedView(view.id);
  return next;
}

/**
 * 开一个带账号的页面时，登录这一步处于什么状态。
 *
 * `open_browser_tab` 原样带给调用方：页面在它拿到返回值之后还可能被导航走
 * （未登录时先去登录页），不告诉它的话，它下一步读到的就是一个自己没要求
 * 打开的页面。
 */
export type EmbeddedLoginState =
  /** 已登录，页面停在它被要求打开的地址上。 */
  | "signed-in"
  /** 未登录：正在填表并提交，登录后会回到它被要求打开的地址。 */
  | "signing-in"
  /** 未登录：表单会被填好但不提交（站点关着自动提交），等用户或 AI 按下登录。 */
  | "login-form"
  /** 站点没有配置登录检测，或页面不在站点自己的源上：判断不了。 */
  | "unknown";

/**
 * Launch pipeline for an embedded identity tab: confirm the session, sign in
 * when needed, and land where this launch was asked to go.
 *
 * With a check path configured on the site, an in-page fetch decides: signed in
 * → done, the tab stays where it is; signed out → navigate to the site's login
 * page, fill, and — only when the site's `autoSubmit` is on, which is the
 * user's standing consent to press the button — submit, wait for the session to
 * appear, then navigate to `options.returnUrl`, or to the account's start path
 * when the caller named no address. A failed sign-in leaves the filled form on
 * the login page for manual takeover.
 *
 * Without a check path there is no way to tell "already signed in" from "the
 * login page redirected somewhere else", so the routine keeps the old behavior:
 * poll for a password field and fill it, nothing more.
 *
 * The sign-in itself is deliberately not awaited — a four-member view must not
 * hold the launch result for a minute while each page comes up — but the probe
 * that decides whether it is needed is: that one answer is what the caller is
 * told, so it is waited for (bounded, a few attempts while the page settles).
 */
export async function scheduleEmbeddedLogin(
  tabId: string,
  identityId: string,
  options: { returnUrl?: string } = {},
): Promise<EmbeddedLoginState> {
  if (!ctx.service?.settingsSnapshot().autoFillOnLaunch) return "unknown";
  const identity = ctx.service.findIdentity(identityId);
  if (!identity) return "unknown";
  const site = identity.siteId ? ctx.service.findSite(identity.siteId) : undefined;
  const browser = ensureEmbeddedBrowser();
  const startUrl = options.returnUrl || embeddedStartUrl(identityId);

  const report = (extra: {
    filled: boolean;
    submitted: boolean;
    loggedIn?: boolean;
    missingFields?: string[];
    skipped?: "no-password" | "not-login-page" | "cross-origin" | "login-failed";
    /**
     * True when this run actively navigated to the site's login page and *then*
     * failed to find a form there.
     *
     * "No login form" means two very different things depending on how the run
     * got to the page. Reaching a landing page or a dashboard that never shows a
     * password box is the ordinary case — the launch did the right thing by
     * leaving it alone. Stepping onto `/login` and finding no form is a broken
     * site or a wrong `loginPath`, which the user does need to know about.
     */
    navigatedToLogin?: boolean;
  }): void => {
    if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
      ctx.mainWindow.webContents.send(IPC.authAutoFilled, {
        identityId,
        label: identity.name,
        missingFields: [],
        unmatchedFields: [],
        ...extra,
      });
    }
    /*
     * Only the outcomes the user has to act on go into history.
     *
     * A successful fill is already visible in the page and does not need to be
     * looked up later; a failure is exactly what someone scrolls back for. The
     * action reopens that identity's login page, which is the fix for every one
     * of these reasons — missing password, wrong origin, form not found, and the
     * generic "still signed out after signing in".
     *
     * "not-login-page" is the exception, because it is not a failure.
     *
     * It means the tab came up on a page with no password field — a landing
     * page, a dashboard, anything reached without a login step — and the poll
     * simply found nothing to type into. Nothing is broken and there is nothing
     * to fix; the message said "no login form found", which reads to the user as
     * "the app failed at something" when the app in fact did exactly the right
     * thing by leaving the page alone. Recording one of these per launched tab
     * buried the outcomes that do matter under a note about the ordinary case.
     *
     * The one that stays is the contradictory one: the run navigated to the
     * site's own login path and *still* found no form. That is a real defect —
     * a wrong `loginPath`, or a site that renders its form somewhere the field
     * scan cannot see — and it is exactly the sort of thing someone scrolls back
     * for. It stays visible as a toast either way; this only decides history.
     */
    if (!shouldRecordAutoFill(extra)) return;
    messageStore().add(
      {
        kind: "account",
        tone: extra.skipped === "login-failed" ? "warning" : "error",
        titleKey:
          extra.skipped === "login-failed"
            ? "app.messagesLoginFailed"
            : extra.skipped === "no-password"
              ? "app.messagesLoginNoPassword"
              : extra.skipped === "cross-origin"
                ? "app.messagesLoginCrossOrigin"
                : "app.messagesLoginFormNotFound",
        titleParams: { name: identity.name, site: site?.name ?? "" },
        action: {
          type: "identity",
          identityId,
          ...(identity.siteId ? { siteId: identity.siteId } : {}),
        },
      },
      // One row per identity per five minutes: a batch launch of twelve
      // accounts with the same broken site must not bury everything else.
      5 * 60_000,
    );
    broadcastMessages();
  };

  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  /** true = signed in, false = signed out, "pending" = page not ready yet. */
  const probe = async (): Promise<boolean | "pending" | "unknown"> => {
    if (!site?.authCheckPath) return "unknown";
    try {
      const result = await browser.authProbe(
        tabId,
        site.authCheckPath,
        site.baseUrl,
        site.authCheckSignedOut,
        resolveAuthTokenSource(site),
      );
      if (result.ok) return result.signedIn === true;
      if (result.reason === "cross-origin" || result.reason === "bad-site") return "unknown";
    } catch (error) {
      // The tab may be mid-navigation; the caller decides whether to retry.
    }
    return "pending";
  };

  /**
   * Polls fillLogin until the form is found or the deadline passes. Polling
   * mirrors the external path: a client-rendered login form can take seconds,
   * and giving up on the first "no password field" reads as autofill broken.
   */
  const fillOnLoginPage = async (deadlineMs: number) => {
    const deadline = Date.now() + deadlineMs;
    let last: Awaited<ReturnType<typeof browser.fillLogin>> | undefined;
    while (Date.now() < deadline) {
      try {
        last = await browser.fillLogin(tabId);
      } catch {
        // A navigation can destroy the page between two polls; keep trying.
      }
      if (last?.ok) break;
      if (last && last.reason !== "password-field-not-found") break;
      await wait(500);
    }
    return last;
  };

  /** 没有检测路径时的老行为：等登录表单出现就填好，不导航。 */
  const legacyFill = async (): Promise<void> => {
    const filled = await fillOnLoginPage(15_000);
    const skipped = filled?.ok
      ? undefined
      : filled?.reason === "cross-origin"
        ? ("cross-origin" as const)
        : filled?.reason === "no-password" || filled?.reason === "no-identity"
          ? ("no-password" as const)
          : ("not-login-page" as const);
    report({
      filled: filled?.ok === true,
      submitted: filled?.submitted === true,
      missingFields: filled?.missingFields ?? [],
      ...(skipped ? { skipped } : {}),
    });
  };

  if (!site?.authCheckPath) {
    void legacyFill();
    return "unknown";
  }

  // The page was loaded by createTab, but a client-side redirect may still be
  // settling; give the probe a few attempts before concluding. 这一步等的是
  // 「要不要登录」，有上限；登录本身不等。
  let state: boolean | "pending" | "unknown" = "pending";
  for (let attempt = 0; attempt < 6 && state === "pending"; attempt += 1) {
    state = await probe();
    if (state === "pending") await wait(500);
  }
  if (state === true) {
    // Already signed in: the page stays where this launch put it.
    report({ filled: false, submitted: false, loggedIn: true });
    return "signed-in";
  }
  if (state !== false) {
    void legacyFill();
    return "unknown";
  }

  // --- Sign in, then return to where this launch was asked to go. ---
  void (async () => {
    try {
      await browser.navigate(tabId, new URL(site.loginPath, site.baseUrl).toString());
    } catch {
      // A path normalizeEmbeddedUrl rejects leaves the tab where it is;
      // the fill below still runs, protected by its same-origin check.
    }
    const filled = await fillOnLoginPage(15_000);
    if (!filled?.ok) {
      report({
        filled: false,
        submitted: false,
        navigatedToLogin: true,
        skipped:
          filled?.reason === "cross-origin"
            ? "cross-origin"
            : filled?.reason === "no-password" || filled?.reason === "no-identity"
              ? "no-password"
              : "not-login-page",
      });
      return;
    }
    if (!filled.submitted) {
      // autoSubmit is off: the filled form waits for the user's own button.
      report({ filled: true, submitted: false, missingFields: filled.missingFields });
      return;
    }
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      if ((await probe()) === true) {
        if (startUrl) {
          try {
            await browser.navigate(tabId, startUrl);
          } catch {
            // Stay wherever the site landed after sign-in.
          }
        }
        report({
          filled: true,
          submitted: true,
          loggedIn: true,
          missingFields: filled.missingFields,
        });
        return;
      }
      await wait(700);
    }
    // Still signed out after the deadline: the form is filled and the
    // user takes over (captcha, wrong password, extra steps).
    report({
      filled: true,
      submitted: true,
      skipped: "login-failed",
      missingFields: filled.missingFields,
    });
  })();
  return ctx.service.effectiveAutoSubmit(site) ? "signing-in" : "login-form";
}

/**
 * Gives a flow a page to drive.
 *
 * An explicit tab is used as-is: the AI's path, where it already has a
 * signed-in page. Otherwise a tab opens as the given identity, or as the site's
 * first account, and the automatic fill every other launch path uses runs here
 * too — a flow's first step should not have to be "sign in" every time.
 *
 * Shared by the UI's run button and `run_flow` so the two cannot drift: one of
 * them creating a tab differently is exactly the kind of difference that shows
 * up as "works from the app but not from the AI".
 */
export async function openFlowTab(
  flow: Flow,
  requestedIdentityId?: string,
  existingTabId?: string,
  options: { muted?: boolean } = {},
): Promise<{ tabId: string; identityId?: string }> {
  if (existingTabId) {
    return {
      tabId: existingTabId,
      ...(requestedIdentityId ? { identityId: requestedIdentityId } : {}),
    };
  }
  if (!ctx.service) throw new Error("工作区未就绪");
  const site = ctx.service.findSite(flow.siteId);
  if (!site) throw new Error("流程所属站点不存在");
  const identityId =
    requestedIdentityId ||
    (ctx.service
      .snapshot()
      .identities.filter((identity) => identity.siteId === site.id)
      .map((identity) => identity.id)[0] ??
      "");
  if (!identityId) throw new Error("这个站点还没有账号，流程需要一个已登录的页面");

  const browser = ensureEmbeddedBrowser();
  const created = await browser.createTab({
    url: embeddedStartUrl(identityId) ?? site.baseUrl,
    identityId,
    siteId: site.id,
    label: flow.name,
    ...(options.muted ? { muted: true } : {}),
  });
  browser.activate(created.id);
  void scheduleEmbeddedLogin(created.id, identityId);
  // The document is still loading; a step that runs immediately would look at
  // about:blank and fail with "not-found" for a page that is a moment away.
  await new Promise((done) => setTimeout(done, 800));
  return { tabId: created.id, identityId };
}

/** Outcome the renderer shows after a cold start asked to reopen the last view. */
export interface RestoreOutcome {  restored: boolean;
  viewId?: string;
  viewName?: string;
  reason?: string;
}

let restoreAttempted = false;

/**
 * Reopens the last launched view on the built-in surface.
 *
 * The built-in surface is the main one, so restoring it there means no system
 * windows appear at startup. The view definition is the source of truth: its
 * layout and members are replayed into a fresh container.
 */
export async function restoreLastSurface(): Promise<RestoreOutcome> {
  if (restoreAttempted) return { restored: false, reason: "already-attempted" };
  restoreAttempted = true;
  if (!ctx.service) return { restored: false, reason: "disabled" };
  const settings = ctx.service.settingsSnapshot();
  if (!settings.restoreLastView) return { restored: false, reason: "disabled" };
  const viewId = settings.lastViewId;
  if (!viewId) return { restored: false, reason: "no-view" };
  const view = ctx.service.findView(viewId);
  if (!view) return { restored: false, reason: "missing" };
  try {
    await openEmbeddedView(view.id);
    return { restored: true, viewId: view.id, viewName: view.name };
  } catch (error) {
    return {
      restored: false,
      viewId: view.id,
      viewName: view.name,
      reason: (error as Error).message,
    };
  }
}
