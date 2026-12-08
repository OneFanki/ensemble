// 内嵌表面桥接：GuestHost 适配、浏览器实例装配与 present 关联。

import { BrowserWindow, webContents } from "electron";
import { join } from "node:path";
import { resolveLoginFields } from "@core/login-fields";
import { DEFAULT_SETTINGS } from "@shared/defaults";
import { IPC } from "@shared/ipc";
import { broadcastMessages, broadcastWorkspace, ctx, downloads, loginCaptures, messageStore, sendPendingLogins } from "./app-context";
import type { AppContext } from "./app-context";
import { dialogAutoDismissMs, headless, sleepGraceMs, sleepSweepMs, sleepTest, userDataDir } from "./config";
import type { GuestHost } from "./embedded/browser";
import { EmbeddedBrowser } from "./embedded/browser";
import { appIconPath } from "./tray-menu";
import { mountTargetFor } from "./windows/popout";

/** Correlation for "show this page briefly" requests (screenshot of a hidden tab). */
let presentSeq = 0;
export const presentWaiters = new Map<number, (payload: { requestId: number; shown: boolean }) => void>();

/**
 * The renderer's half of the carrier contract.
 *
 * Main cannot create a `<webview>` node, so mounting is a request: send the
 * page's creation parameters, wait for the renderer to report `dom-ready`, then
 * hand back the guest's `webContents` and its CDP executor. Every page open
 * goes through this once, which is why the wait has a deadline — a renderer
 * that never answers must fail the open instead of hanging a tool call.
 *
 * 拆出的页面把请求发给它的弹窗：路由只查登记表，换代（拆出/收回）不需要
 * 这里的任何配合。
 */
export const guestHost: GuestHost = {
  async mount({ tabId, partition, url }) {
    const win = mountTargetFor(tabId);
    if (!win) throw new Error("窗口已关闭");
    /*
     * 等渲染层报告节点挂载完成。
     *
     * 超时不是固定 10 秒：`dom-ready` 的到达时间包括启动 Electron 子进程、
     * 解析 Vue、创建 `<webview>` 节点，在机器忙（并行跑多个实例、CPU 满载）
     * 时能到十几秒。固定值在那种情况下把「机器慢」报成「页面起不来」，而
     * 调用方从消息里分不出这两件事。
     *
     * 20 秒是实测的余量：满载机器上最慢一次是 12.4 秒。真正挂死的页面仍然
     * 会失败，只是晚 10 秒——而失败消息现在会说明等的是什么。
     */
    const timeoutMs = 20_000;
    const pending = ctx.guestManager.awaitGuest(tabId, timeoutMs);
    const request = {
      tabId,
      partition,
      url,
      // Creation-time capability: a node created without it cannot receive
      // popup requests at all, and the request would never reach main.
      allowPopups: true,
    };
    win.webContents.send(IPC.embeddedGuestMount, request);
    /*
     * 持续重发，直到节点挂上或超时。
     *
     * 渲染层在挂载时才订阅这个通道，而那发生在其文档加载完之后；一次 `send`
     * 落在没有监听者的通道上会被静默丢弃。固定重试一次（早先的 400ms 单发）
     * 只覆盖「晚一帧」的情形；冷启动的 dev 渲染层要等 Vite 预打包依赖，第一帧
     * 可能晚好几秒，两次请求就全落空，随后 20 秒超时——而标签记录已经进了状态，
     * 界面上留下一个永远加载中的空页。
     *
     * 轮询的代价可以忽略：请求只是一条 IPC 消息，渲染层对同一 tabId 的重复请求
     * 是 no-op（节点已存在时直接回报）。
     */
    const retry = setInterval(() => {
      if (ctx.guestManager.guestIdFor(tabId)) return;
      const current = mountTargetFor(tabId);
      if (!current) return;
      current.webContents.send(IPC.embeddedGuestMount, request);
    }, 400);
    retry.unref?.();
    try {
      await pending;
    } finally {
      clearInterval(retry);
    }
    const guestId = ctx.guestManager.guestIdFor(tabId);
    const contents = guestId ? ctx.guestManager.contentsOf(guestId) : undefined;
    const cdp = guestId ? ctx.guestManager.cdpFor(guestId) : undefined;
    if (!contents || !cdp) {
      throw new Error(
        `页面节点在 ${Math.round(timeoutMs / 1000)} 秒内没有挂载完成。` +
          "渲染层没有报告这个页面的 <webview>，常见原因是窗口正在关闭，或渲染进程卡住。",
      );
    }
    return { contents, cdp };
  },
  async release(tabId) {
    const guestId = ctx.guestManager.guestIdFor(tabId);
    ctx.guestManager.releaseKey(tabId);
    if (guestId) await ctx.guestManager.teardown(guestId);
  },
  unmount(tabId) {
    /*
     * 广播给每一个承载窗口，而不是查表路由：拆出换代时「旧节点所在的窗口」
     * 是登记变更之前的主窗口——路由表此刻已经指向弹窗，发给它等于旧窗口的
     * 节点永远删不掉，主窗口里留一个同分区的僵尸 guest。各窗口的渲染层对
     * 不存在的 tabId 是 no-op，广播是安全的。
     */
    const targets: BrowserWindow[] = ctx.mainWindow ? [ctx.mainWindow] : [];
    for (const id of ctx.popouts?.tabIds() ?? []) {
      const win = ctx.popouts?.windowFor(id);
      if (win) targets.push(win);
    }
    for (const win of targets) {
      if (!win || win.isDestroyed()) continue;
      win.webContents.send(IPC.embeddedGuestUnmount, { tabId });
    }
  },
  forgetLaidOut(tabId) {
    ctx.guestManager.forgetLaidOut(tabId);
  },
  present(tabId, visible) {
    // 拆出的页面有自己的窗口，不需要主窗口短暂呈现：它要么整窗可见，要么
    // 最小化（截图走渲染路径，与主窗口最小化同一分支）。
    if (ctx.popouts?.has(tabId)) return Promise.resolve();
    const win = ctx.mainWindow;
    if (!win || win.isDestroyed()) return Promise.reject(new Error("窗口已关闭"));
    const requestId = ++presentSeq;
    return new Promise<void>((resolve, reject) => {
      const done = (payload: { requestId: number; shown: boolean }): void => {
        if (payload.requestId !== requestId) return;
        presentWaiters.delete(requestId);
        clearTimeout(timer);
        resolve();
      };
      // A renderer that never replies must not hang a screenshot; the capture
      // itself has its own timeout, so giving up here just means "try anyway".
      const timer = setTimeout(() => {
        presentWaiters.delete(requestId);
        reject(new Error("页面没有及时呈现"));
      }, 1_500);
      timer.unref?.();
      presentWaiters.set(requestId, done);
      win.webContents.send(IPC.embeddedGuestPresent, { requestId, tabId, present: visible });
    });
  },
  holdSession(tabId, hold) {
    const guestId = ctx.guestManager.guestIdFor(tabId);
    if (guestId) ctx.guestManager.pinSession(guestId, hold);
  },
  primeForCapture: () => ctx.guestManager.primeForCapture(),
  targetFor: (tabId) => ctx.guestManager.targetFor(tabId),
};
/**
 * Creates the in-app browser surface on first use.
 *
 * Lazily constructed because a user who never opens it pays nothing at startup.
 * It paints inside the main window, so it is re-attached whenever that window is
 * recreated (the tray keeps the app alive after the window is closed).
 * `service` is read through the closure so the surface always sees the live
 * workspace; credentials never leave the main process.
 */
export function ensureEmbeddedBrowser(): EmbeddedBrowser {
  if (ctx.embedded) {
    if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) ctx.embedded.attach(ctx.mainWindow);
    return ctx.embedded;
  }
  ctx.embedded = new EmbeddedBrowser({
    shotDir: join(userDataDir(), "screenshots"),
    // The detached DevTools window is created by the browser manager, so it
    // needs the icon too rather than falling back to electron.exe's.
    ...(appIconPath() ? { appIcon: appIconPath() } : {}),
    resolveLogin: async (identityId) => {
      if (!ctx.service) return { ok: false, missing: "no-identity" } as const;
      const identity = ctx.service.findIdentity(identityId);
      if (!identity) return { ok: false, missing: "no-identity" } as const;
      const site = ctx.service.findSite(identity.siteId);
      if (!site) return { ok: false, missing: "no-site-record" } as const;
      // The resolver mirrors the external launch path, including references.
      // It also reports *which* password is missing, so the toast can say "this
      // site has no default" instead of blaming an account that inherits one.
      const resolution = await ctx.service.resolvePasswordDetail(identityId);
      if (!resolution.password) {
        return { ok: false, missing: resolution.missing ?? "identity-empty" } as const;
      }
      return {
        ok: true,
        payload: {
          username: identity.username,
          password: resolution.password,
          // One resolver for the global default and the per-site override, so
          // the built-in surface and the external launcher cannot answer
          // differently.
          submit: ctx.service.effectiveAutoSubmit(site),
          extraFields: resolveLoginFields(identity),
          baseUrl: site.baseUrl,
        },
      } as const;
    },
    onShowPage: () => {
      if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
        ctx.mainWindow.webContents.send(IPC.embeddedPage);
      }
    },
    ...(headless ? { headless: true } : {}),
    // Headless runs keep every page unthrottled (same reason as the windows
    // themselves); interactive runs freeze parked pages an AI is not using.
    ...(headless && !sleepTest ? {} : { aiIdleFreeze: true }),
    ...(sleepGraceMs ? { sleepGraceMs } : {}),
    ...(sleepSweepMs ? { sleepSweepMs } : {}),
    ...(dialogAutoDismissMs ? { dialogAutoDismissMs } : {}),
    // Read lazily: pages are opened long after the browser is constructed, and
    // the settings may have changed since. Tabs already open keep the proxy they
    // loaded with until they reload, which is how a browser behaves.
    proxy: () => ctx.settingsCache ?? (ctx.service?.settingsSnapshot() ?? DEFAULT_SETTINGS),
    // Read per run, like the proxy setting: a flow runs long after construction,
    // and turning the switch off has to take effect on the next flow rather than
    // on the next launch.
    flowCdpExtended: () =>
      (ctx.settingsCache ?? ctx.service?.settingsSnapshot() ?? DEFAULT_SETTINGS).flowCdpExtended === true,
    // Downloads are session state, so every partition the surface configures
    // has to be handed to the manager — a missed one downloads invisibly.
    onSessionReady: (ses) => downloads.attach(ses),
    guests: guestHost,
    // 拆窗窗口的簿记视图：布局、截图路径与休眠扫描据此把拆出的页面分流到
    // 它自己的窗口。读的是函数，装配顺序无关。
    popouts: {
      has: (tabId) => ctx.popouts?.has(tabId) ?? false,
      contentSize: (tabId) => ctx.popouts?.contentSize(tabId),
      visibility: (tabId) => ctx.popouts?.visibility(tabId),
      hostWebContents: (tabId) => ctx.popouts?.hostWebContents(tabId),
      dock: (tabId) => ctx.popouts?.dock(tabId) ?? Promise.resolve(),
      setTitle: (tabId, title) => ctx.popouts?.setTitle(tabId, title),
    },
    // Dragging a layout picker in the sidebar edits the open container only for
    // hand-made views; saved views persist the choice back to the definition.
    onViewLayoutChange: (viewDefinitionId, layoutId) => {
      try {
        ctx.service?.setViewLayout(viewDefinitionId, layoutId);
        broadcastWorkspace();
      } catch {
        // The definition may have been deleted while its container stayed open.
      }
    },
    onFocusTab: () => {
      if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) return;
      ctx.mainWindow.webContents.send(IPC.embeddedPage);
      /*
       * Both: show the browser page *and* open find. Ctrl+F pressed inside a
       * guest arrives here as this callback, and the renderer's own keydown
       * handler never fires for it — the page consumed the keystroke.
       */
      ctx.mainWindow.webContents.send(IPC.embeddedFindRequested);
    },
    /*
     * A login form was submitted inside a page. The secret stays here: the
     * renderer receives a token and the username, and only picks a site/account
     * name. Writing the vault happens in `IPC.loginCaptureSave` below.
     */
    onLoginCaptured: (capture) => {
      if (!loginCaptures) return;
      const site = ctx.service?.findSiteByOrigin(capture.origin);
      /*
       * A multi-tenant system asks for tenant + user + password, so the tenant is
       * part of which account this is: `admin` on tenant A and `admin` on tenant
       * B are different logins. Passing it through is what stops the second
       * tenant being silently treated as "already saved".
       */
      const tenant = capture.extraFields?.find((field) => /tenant|租户|org|企业/i.test(field.label))?.value;
      // Signing in as an account the vault already stores (a saved identity, or
      // a page an AI opened with `fill_browser_login`) must not offer to save a
      // duplicate. Only a genuinely new credential is worth a prompt.
      if (site && ctx.service?.hasSavedLogin(site.id, capture.username, tenant)) return;
      const notice = loginCaptures.add(capture);
      if (!notice) return;
      const withSite = site ? (loginCaptures.attachSite(notice.token, site.id) ?? notice) : notice;
      /*
       * The prompt is the moment; the history is the record.
       *
       * The bar disappears on its own and only lives while there is something
       * pending, so without a message the login is only findable again by
       * signing out and back in. Recorded here rather than when the user acts so
       * that ignoring the prompt still leaves a trace of what happened.
       */
      messageStore().add({
        kind: "login-capture",
        tone: "info",
        titleKey: "app.messagesLoginCaptured",
        titleParams: { user: withSite.username, site: site?.name ?? withSite.origin },
        action: { type: "login-capture", token: withSite.token },
      });
      // Two shapes of the same news: the single notice for the prompt, the whole
      // list for the panel behind it. Both are sent so a listener on either one
      // is correct, and the list is what self-corrects after an expiry.
      if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
        ctx.mainWindow.webContents.send(IPC.embeddedLoginCaptured, withSite);
      }
      sendPendingLogins();
      broadcastMessages();
    },
  });
  if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) ctx.embedded.attach(ctx.mainWindow);
  // Pages created later pick the default up in `createTab`; pages already open
  // (after the window was recreated) need it applied now.
  ctx.embedded.setDefaultZoom(ctx.settingsCache?.browserZoom ?? 100);
  ctx.embedded.setDefaultViewport(ctx.settingsCache?.browserViewport ?? undefined);
  ctx.embedded.setPerfConfig({
    intervalMs: ctx.settingsCache?.perfSampleIntervalMs,
    windowMs: ctx.settingsCache?.perfWindowMs,
  });
  return ctx.embedded;
}

/**
 * Start page of an identity inside the embedded surface.
 *
 * Kept next to the browser factory because both the restore path and the
 * identity page use it; the external launcher has its own equivalent.
 */
export function embeddedStartUrl(identityId: string): string | undefined {
  if (!ctx.service) return undefined;
  const identity = ctx.service.findIdentity(identityId);
  if (!identity) return undefined;
  const site = ctx.service.findSite(identity.siteId);
  if (!site) return undefined;
  const path = identity.startPath || site.loginPath || "/";
  try {
    return new URL(path, site.baseUrl).toString();
  } catch {
    return undefined;
  }
}
