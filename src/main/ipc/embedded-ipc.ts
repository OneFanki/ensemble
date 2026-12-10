// 内嵌浏览器域 IPC：状态/开页/驱动/截图/弹窗/性能等。

import { ipcMain, webContents } from "electron";
import { t } from "@core/i18n/translate";
import { WorkspaceService } from "@core/service";
import type { EmbeddedDropTarget, StageRect } from "@shared/embedded";
import { DEVICE_DPR_MAX, DEVICE_DPR_MIN, normalizeDevice, normalizeViewportSize, VIEWPORT_MAX_HEIGHT, VIEWPORT_MAX_WIDTH, VIEWPORT_MIN } from "@shared/embedded";
import { IPC } from "@shared/ipc";
import type { AddMessageInput, AiApprovalDecision, LayoutId, RoleColor, SlotRect } from "@shared/types";
import { ctx } from "../app-context";
import type { AppContext } from "../app-context";
import { aiActivityStore, broadcastAiActivity, broadcastMessages, loginCaptures, messageStore, messageViews, sendPendingLogins } from "../app-context";
import { embeddedStartUrl, ensureEmbeddedBrowser, presentWaiters } from "../embedded-bridge";
import { openEmbeddedView, scheduleEmbeddedLogin } from "../embedded-flows";
import { answerApproval, approvalSender, cancelApproval } from "../windows/approval-window";
import { dockBrowserTab, popOutBrowserTab } from "../windows/popout";

export function registerEmbeddedIpc(ctx: AppContext, workspace: WorkspaceService): void {
  const handle = <T>(channel: string, listener: (...args: any[]) => Promise<T> | T) => {
    ipcMain.handle(channel, async (_event, ...args) => listener(...args));
  };
  // ---- embedded browser surface ----

  handle(IPC.embeddedStateGet, () => ensureEmbeddedBrowser().state());

  handle(
    IPC.embeddedOpen,
    async (input: {
      url?: string;
      identityId?: string;
      siteId?: string;
      label?: string;
      color?: string;
      viewId?: string | null;
      clean?: boolean;
      profileId?: string;
      ephemeral?: boolean;
    }) => {
      const browser = ensureEmbeddedBrowser();
      // "+" while a view is on stage adds to that view; a loose tab would vanish
      // off stage and look like the click did nothing. The dock's "Tabs" block
      // passes `viewId: null` because there the answer is the opposite.
      const explicit = input !== undefined && input !== null && "viewId" in input;
      const viewId = explicit ? (input?.viewId ?? undefined) : browser.defaultViewId();
      // Batch launch names identities without URLs; those pages must land on the
      // account's start page, same as clicking the card — not on a blank tab.
      // Every caller that wants a blank tab omits `identityId`.
      const resolvedUrl =
        input?.url ??
        (input?.identityId ? embeddedStartUrl(String(input.identityId)) : undefined);
      /*
       * A page with no account belongs to a profile, and omitting the id has to
       * mean "the user's default" rather than "the built-in one" — otherwise a
       * bookmark would ignore the default profile setting, which is the whole
       * point of having that setting.
       *
       * An account's page ignores profiles entirely: its partition comes from the
       * identity, which is what keeps one account's logins away from every other.
       */
      const profile = input?.identityId
        ? undefined
        : input?.profileId
          ? workspace.settingsSnapshot().profiles.find((item) => item.id === input.profileId)
          : workspace.defaultProfile();
      const tab = await browser.createTab({
        ...(resolvedUrl ? { url: resolvedUrl } : {}),
        ...(input?.identityId ? { identityId: input.identityId } : {}),
        ...(input?.siteId ? { siteId: input.siteId } : {}),
        ...(input?.label ? { label: input.label } : {}),
        ...(input?.color ? { color: input.color as RoleColor } : {}),
        ...(viewId ? { viewId } : {}),
        // An identity always owns its own partition; `clean` only decides for a
        // page that has none, so the two never disagree.
        ...(input?.clean ? { clean: true } : {}),
        ...(profile ? { profileId: profile.id } : {}),
        /*
         * The profile's own retention decides, not the caller. `ephemeral` exists
         * on the wire only so an older renderer could ask for it explicitly; a
         * profile row knows its retention, so trusting a flag that agrees with
         * the id it sent would be a second source of truth for a storage
         * boundary. `clean` above stays separate because it is the one case with
         * no profile row behind it.
         */
        ...(profile?.retention === "ephemeral" || input?.ephemeral ? { ephemeral: true } : {}),
        origin: "manual",
      });
      // Opening a bookmark as one of its accounts is the same intent as
      // clicking that account's card, so it fills the same way. A blank tab or
      // a clean session names no identity and is skipped inside the scheduler.
      if (input?.identityId) {
        void scheduleEmbeddedLogin(tab.id, input.identityId, {
          ...(input.url ? { returnUrl: input.url } : {}),
        });
      }
      // A "+" that omits `viewId` means "add a page here and show it". When the
      // grid is full, the new page has no free cell, so swap it into the
      // selected one — otherwise the stage keeps showing the old page and the
      // click looks like it did nothing. The displaced instance stays in the
      // view off stage. An explicit `viewId` (batch launch) is left alone: there
      // the caller is filling cells one by one, and a fifth member of a 2×2 must
      // not evict one of the four.
      if (!explicit && viewId) browser.activate(tab.id);
      // The caller gets the tab itself; the stores need its id to pin it.
      return tab;
    },
  );

  /**
   * Opens a page in a specific view.
   *
   * The sidebar's "+" on a view header means "add a page here", not "add a page
   * to whatever is on stage", so it names the view explicitly. When every cell
   * is taken the page would otherwise be created off stage and the header's "+"
   * would look broken, so it swaps into the selected cell like the toolbar's "+".
   *
   * `identityId` is the account the user picked in the chooser: the page then
   * opens in that identity's partition, lands on the site's start page and gets
   * the same autofill a launch from anywhere else does. `url`/`clean` cover the
   * daily and throwaway openings of one site into this view.
   */
  handle(
    IPC.embeddedOpenInView,
    async (
      viewId: string,
      options?: { identityId?: string; url?: string; clean?: boolean },
    ) => {
      const browser = ensureEmbeddedBrowser();
      const identity =
        typeof options?.identityId === "string" && options.identityId
          ? ctx.service?.findIdentity(String(options.identityId))
          : undefined;
      // Without a URL an identity-born page would stay on about:blank while the
      // renderer keeps drawing the new-tab surface — the dock says the account's
      // name, the stage shows a search box, and nothing ever loads.
      const resolvedUrl =
        options?.url ??
        (identity ? embeddedStartUrl(identity.id) : undefined);
      const tab = await browser.createTab({
        viewId: String(viewId),
        origin: "manual",
        ...(resolvedUrl ? { url: resolvedUrl } : {}),
        ...(identity ? { identityId: identity.id, siteId: identity.siteId } : {}),
        ...(identity ? { label: identity.name, color: identity.color } : {}),
        ...(options?.clean ? { clean: true } : {}),
      });
      if (identity) {
        void scheduleEmbeddedLogin(tab.id, identity.id, {
          ...(options?.url ? { returnUrl: options.url } : {}),
        });
      }
      browser.activate(tab.id);
      browser.focusPage();
      return browser.state();
    },
  );

  /**
   * Opens a blank tab in one specific slot and focuses it.
   *
   * This is the empty slot's "add a page" button: the click says which cell the
   * page belongs in, so the tab is pinned there rather than wherever the view's
   * focus happened to be.
   */
  handle(
    IPC.embeddedOpenInSlot,
    async (
      viewId: string,
      slotIndex: number,
      options?: { identityId?: string; url?: string; clean?: boolean },
    ) => {
      const browser = ensureEmbeddedBrowser();
      // An identity-born cell: the page opens in that account's own partition,
      // so the slot's login state is the account the user picked, and the dock
      // already shows its name. Naming it after the identity means a grid of
      // six accounts reads as six accounts instead of six "新标签页".
      const identity =
        typeof options?.identityId === "string" && options.identityId
          ? ctx.service?.findIdentity(String(options.identityId))
          : undefined;
      // Same rule as the view header's chooser: an identity cell navigates to the
      // account's start page and gets autofilled, otherwise the cell shows the
      // app's new-tab surface forever while the dock already says the account's
      // name.
      const resolvedUrl =
        options?.url ?? (identity ? embeddedStartUrl(identity.id) : undefined);
      const tab = await browser.createTab({
        viewId: String(viewId),
        origin: "manual",
        ...(resolvedUrl ? { url: resolvedUrl } : {}),
        ...(identity ? { identityId: identity.id, siteId: identity.siteId } : {}),
        ...(identity ? { label: identity.name, color: identity.color } : {}),
        ...(options?.clean ? { clean: true } : {}),
      });
      const pinned = browser.pinTab(String(viewId), Number(slotIndex), tab.id);
      if (identity) {
        void scheduleEmbeddedLogin(tab.id, identity.id, {
          ...(options?.url ? { returnUrl: options.url } : {}),
        });
      }
      browser.focusPage();
      return pinned;
    },
  );

  /**
   * "+" in a slot's tab strip: one more page in the same instance.
   *
   * The strip shows the pages a single browser window has, so its "+" must not
   * create a second window — that would double the session and split the cookies
   * a login just produced.
   */
  handle(IPC.embeddedOpenInInstance, async (instanceId: string) => {
    const browser = ensureEmbeddedBrowser();
    const next = await browser.openInInstance(String(instanceId));
    browser.focusPage();
    return next;
  });

  handle(IPC.embeddedDuplicate, async (tabId: string) => {
    const browser = ensureEmbeddedBrowser();
    const next = await browser.duplicateTab(String(tabId));
    browser.focusPage();
    return next;
  });

  handle(IPC.embeddedCloseOthers, (tabId: string) =>
    ensureEmbeddedBrowser().closeOtherTabs(String(tabId)),
  );

  /**
   * Opens an account as a new page in the flat tab strip.
   *
   * This is the accounts page's meaning: "give me this account's page". It is
   * deliberately not a placement rule any more. When a view is on stage, adding
   * the page into a cell (or swapping it in) silently rearranges a screen the
   * user did not point at. The stable behaviour is a new tab in the default
   * group: the stage stays as it is, and moving the page into a view is the
   * drag gesture or the view's own "add tab".
   *
   * It also always creates a page, even for an account that is already open:
   * clicking launch is a request for a page, not for "bring me back to the last
   * place this account appeared". Raising an external window is a different
   * action and is handled by the caller.
   */
  handle(IPC.embeddedOpenIdentity, async (identityId: string) => {
    if (!ctx.service) throw new Error("工作区尚未就绪");
    const identity = ctx.service.findIdentity(String(identityId));
    if (!identity) throw new Error("账号不存在");
    const browser = ensureEmbeddedBrowser();
    const url = embeddedStartUrl(identity.id);
    // Switch to the browser page before the page exists: createTab waits out the
    // carrier attaching and the page's first load, and a click must feel
    // answered before that. The tab's own record is broadcast as soon as it is
    // created, so the strip shows a loading tab right behind the switch.
    browser.focusPage();
    const tab = await browser.createTab({
      ...(url ? { url } : {}),
      identityId: identity.id,
      siteId: identity.siteId,
      label: identity.name,
      ...(identity.color ? { color: identity.color } : {}),
      origin: "manual",
    });
    void scheduleEmbeddedLogin(tab.id, identity.id, { ...(url ? { returnUrl: url } : {}) });
    return browser.state();
  });

  handle(IPC.embeddedOpenView, (viewId: string) => openEmbeddedView(String(viewId)));

  /**
   * Declining a capture drops the secret immediately.
   *
   * Nothing is written until the user says yes, so this is the whole cleanup:
   * no password ever touched disk or the renderer.
   */
  handle(IPC.embeddedLoginDismiss, (token: string) => {
    loginCaptures.discard(String(token));
    sendPendingLogins();
  });
  /** Everything still waiting to be saved; the renderer's list view calls this. */
  handle(IPC.embeddedLoginPending, () => loginCaptures.list());

  /*
   * The message centre.
   *
   * `listMessages` is the one place staleness is decided: a capture token only
   * lives in this process, a tab only exists while it is open, so "can this row
   * still do anything" is a question about right now, not about the message.
   * Answering it on read keeps the stored list honest — history from last week
   * still shows what happened, and simply stops offering the action.
   */

  handle(IPC.messagesList, () => messageViews());
  handle(IPC.messagesAdd, (input: AddMessageInput) => {
    messageStore().add({
      kind: input.kind,
      tone: input.tone,
      titleKey: String(input.titleKey),
      ...(input.titleParams ? { titleParams: input.titleParams } : {}),
      ...(input.detail ? { detail: String(input.detail).slice(0, 500) } : {}),
      ...(input.action ? { action: input.action } : {}),
    });
    return broadcastMessages();
  });
  handle(IPC.messagesRead, (id: string) => {
    messageStore().markRead(String(id));
    return broadcastMessages();
  });
  handle(IPC.messagesReadAll, () => {
    messageStore().markAllRead();
    return broadcastMessages();
  });
  handle(IPC.messagesRemove, (id: string) => {
    // Dropping the row also drops the secret it pointed at: leaving an
    // unreachable password in memory until the process exits is the exact shape
    // of leak a "delete" is supposed to avoid.
    const removed = messageStore().remove(String(id));
    if (removed?.action?.type === "login-capture") {
      loginCaptures.discard(removed.action.token);
      sendPendingLogins();
    }
    return broadcastMessages();
  });
  handle(IPC.messagesClear, () => {
    for (const message of messageStore().list()) {
      if (message.action?.type === "login-capture") {
        loginCaptures.discard(message.action.token);
      }
    }
    messageStore().clear();
    sendPendingLogins();
    return broadcastMessages();
  });

  handle(IPC.aiActivityList, () => aiActivityStore().list());
  handle(IPC.aiActivityClear, () => {
    aiActivityStore().clear();
    return broadcastAiActivity();
  });
  /*
   * The two answer channels read `event`, so they are registered directly rather
   * than through `handle()`: every window shares one preload, and a decision in a
   * window the user is not looking at must not be able to lift a permission. The
   * check is the only authority question here, and it needs a sender.
   */
  ipcMain.handle(IPC.approvalRespond, (event, id: string, decision: AiApprovalDecision) => {
    if (!approvalSender(event)) return;
    void answerApproval(String(id), decision);
  });
  ipcMain.handle(IPC.approvalCancel, (event, id: string) => {
    if (!approvalSender(event)) return;
    void cancelApproval(String(id));
  });
  /*
   * The card asks what to show when it mounts instead of relying on the push
   * alone. The push is sent on `did-finish-load`, which can land before Vue has
   * subscribed — the very first question of a run would then be invisible while
   * the AI sat waiting for an answer nobody could see.
   */
  ipcMain.handle(IPC.approvalCurrent, (event) => {
    if (!approvalSender(event)) return null;
    return ctx.approvalPayload;
  });

  handle(IPC.embeddedClose, (tabId: string, options?: { keepInstance?: boolean }) =>
    options?.keepInstance
      ? ensureEmbeddedBrowser().closeTabKeepingInstance(String(tabId))
      : ensureEmbeddedBrowser().closeTab(String(tabId)),
  );
  /**
   * Activating a page means "show me this page".
   *
   * The dock is reachable from every rail page, so a click on one of its rows has
   * to bring the browser page forward as well as switch the tab. Only this channel
   * does that: the AI surface calls `activate` directly, and a tool switching tabs
   * must not pull the window in front of whatever the user is doing.
   */
  handle(IPC.embeddedActivate, (tabId: string) => {
    const browser = ensureEmbeddedBrowser();
    const state = browser.activate(String(tabId));
    browser.focusPage();
    return state;
  });
  handle(IPC.embeddedNavigate, (tabId: string, url: string) =>
    ensureEmbeddedBrowser().navigate(String(tabId), String(url)),
  );
  handle(IPC.embeddedBack, (tabId: string) => {
    ensureEmbeddedBrowser().back(String(tabId));
  });
  handle(IPC.embeddedForward, (tabId: string) => {
    ensureEmbeddedBrowser().forward(String(tabId));
  });
  handle(IPC.embeddedReload, (tabId: string) => {
    ensureEmbeddedBrowser().reload(String(tabId));
  });
  handle(IPC.embeddedClearCacheReload, (tabId: string) =>
    ensureEmbeddedBrowser().clearCacheAndReload(String(tabId)),
  );
  /** Same rule as a page click: picking a container shows it. */
  handle(IPC.embeddedViewActivate, (viewId: string | null) => {
    const browser = ensureEmbeddedBrowser();
    const state = browser.activateView(viewId ? String(viewId) : null);
    browser.focusPage();
    return state;
  });
  handle(IPC.embeddedViewCreate, (input?: { name?: string; layoutId?: LayoutId }) => {
    const browser = ensureEmbeddedBrowser();
    const state = browser.createView({
      ...(input?.name ? { name: String(input.name) } : {}),
      ...(input?.layoutId ? { layoutId: String(input.layoutId) } : {}),
    });
    // The dock is reachable from every page; a new empty view is invisible
    // until the browser page is in front.
    browser.focusPage();
    return state;
  });
  handle(IPC.embeddedDevtoolsPark, (parked: boolean) => {
    ensureEmbeddedBrowser().setDevtoolsParked(Boolean(parked));
  });

  handle(IPC.embeddedLaunchBatch, async (identityIds: string[]) => {    const browser = ensureEmbeddedBrowser();
    if (!ctx.service) throw new Error("工作区未就绪");
    const members = (Array.isArray(identityIds) ? identityIds : [])
      .map((id) => ctx.service?.findIdentity(String(id)))
      .filter((identity) => identity !== undefined);
    if (members.length === 0) throw new Error(t("error.viewMembers"));
    const siteId = members[0]?.siteId;
    // Same rule as the external batch: one layout describes one screen, so a
    // batch spanning two sites has no sensible tiling.
    if (members.some((identity) => identity.siteId !== siteId)) {
      throw new Error(t("error.batchMixedSites"));
    }
    // A batch is the one launch that is about a layout: one scratch container,
    // gone from the workspace when closed. The whole run — creation, pinning,
    // rollback — lives in the main process so a renderer navigation cannot
    // interrupt it halfway.
    //
    // The stage is single-cell (ADR 0012): the container is always the one-slot
    // Free layout, the first member takes the stage, and the rest stay alive
    // off stage — their logins keep running and the MCP tools keep driving
    // them; only the pixels wait. An out-of-range slot is a skip, not an
    // error, so the members beyond slot 0 simply never get pinned.
    //
    // The container is broadcast ahead of the pages and outside the hold:
    // the switch below lands on a stage that already shows the batch taking
    // shape instead of whatever was on stage before.
    const state = browser.createView({ layoutId: "free" });
    const viewId = state.activeViewId;
    if (!viewId) throw new Error("批量启动容器创建失败");
    browser.focusPage();
    return browser.launchIdentityBatch(
      members.map((identity) => ({
        identityId: identity.id,
        ...(identity.siteId ? { siteId: identity.siteId } : {}),
        label: identity.name,
        ...(identity.color ? { color: identity.color } : {}),
        url: embeddedStartUrl(identity.id),
      })),
      viewId,
      (tab, index) => {
        const identityId = members[index]?.id;
        if (identityId) void scheduleEmbeddedLogin(tab.id, identityId);
      },
    );
  });
  handle(IPC.embeddedViewLayout, (viewId: string, layoutId: LayoutId) =>
    ensureEmbeddedBrowser().setViewLayout(String(viewId), String(layoutId)),
  );
  /**
   * Layout for the flat list: no container exists yet, so this creates one.
   *
   * The dock offers a layout picker on the "tabs" block even though those pages
   * are not in any view — choosing a grid there is the honest way to say "I want
   * these side by side", and it goes through the same grouping the AI tool uses.
   */
  handle(IPC.embeddedGroupLoose, (layoutId: LayoutId) => {
    const browser = ensureEmbeddedBrowser();
    const viewId = browser.layoutTargetView(String(layoutId));
    if (viewId) browser.focusPage();
    return viewId;
  });
  handle(IPC.embeddedViewSlots, (viewId: string, rects: SlotRect[]) =>
    ensureEmbeddedBrowser().setViewSlotRects(String(viewId), rects),
  );
  handle(IPC.embeddedViewPin, (viewId: string, slotIndex: number, tabId: string | null) =>
    ensureEmbeddedBrowser().pinTab(String(viewId), Number(slotIndex), tabId ? String(tabId) : null),
  );
  handle(IPC.embeddedViewSplit, (viewId: string, slotIndex: number, pageId: string) =>
    ensureEmbeddedBrowser().splitTabIntoSlot(String(viewId), Number(slotIndex), String(pageId)),
  );
  handle(IPC.embeddedViewUnsplit, (viewId: string, slotIndex: number) =>
    ensureEmbeddedBrowser().unsplitSlot(String(viewId), Number(slotIndex)),
  );
  handle(IPC.embeddedViewRename, (viewId: string, name: string) =>
    ensureEmbeddedBrowser().renameView(String(viewId), String(name ?? "")),
  );
  handle(IPC.embeddedViewColor, (viewId: string, color: string | null) =>
    ensureEmbeddedBrowser().setViewColor(
      String(viewId),
      color ? (String(color) as RoleColor) : null,
    ),
  );
  handle(IPC.embeddedViewCollapse, (viewId: string, collapsed: boolean) =>
    ensureEmbeddedBrowser().setViewCollapsed(String(viewId), Boolean(collapsed)),
  );
  handle(IPC.embeddedViewClose, (viewId: string, mode: "all" | "opened") =>
    ensureEmbeddedBrowser().closeView(String(viewId), mode === "opened" ? "opened" : "all"),
  );
  handle(IPC.embeddedDropTab, (tabId: string, target: EmbeddedDropTarget) =>
    ensureEmbeddedBrowser().dropTab(String(tabId), target),
  );
  handle(
    IPC.embeddedDropInstance,
    (sourceInstanceId: string, targetInstanceId: string, edge: "before" | "after") =>
      ensureEmbeddedBrowser().dropInstance(String(sourceInstanceId), String(targetInstanceId), edge),
  );
  handle(IPC.embeddedFill, (tabId: string) => ensureEmbeddedBrowser().fillLogin(String(tabId)));
  handle(IPC.embeddedDevTools, (tabId: string) => {
    ensureEmbeddedBrowser().openDevTools(String(tabId));
  });
  handle(IPC.embeddedDevToolsClose, (tabId: string) => {
    ensureEmbeddedBrowser().closeDevTools(String(tabId));
  });
  handle(IPC.embeddedDevToolsResize, (tabId: string) => {
    ensureEmbeddedBrowser().beginDevToolsResize(String(tabId));
  });
  handle(IPC.embeddedDevToolsResizeEnd, () => {
    ensureEmbeddedBrowser().endDevToolsResize();
  });
  handle(IPC.embeddedZoom, (tabId: string, direction: "in" | "out" | "reset") =>
    ensureEmbeddedBrowser().zoomBy(
      String(tabId),
      direction === "out" ? "out" : direction === "reset" ? "reset" : "in",
    ),
  );
  handle(
    IPC.embeddedViewport,
    (
      tabId: string,
      mode: "adaptive" | "inherit" | { width: number; height: number } | null,
    ) => {
      // Three answers, not two: pin this page, explicitly opt out of the
      // workspace default, or go back to following it. `null` used to mean both
      // "adaptive" and "inherit", which is why a global default could not exist.
      if (mode === "inherit") return ensureEmbeddedBrowser().setViewport(String(tabId), undefined);
      if (mode === null || mode === "adaptive") {
        return ensureEmbeddedBrowser().setViewport(String(tabId), null);
      }
      // Round-tripped through the renderer as plain data; re-validate here
      // rather than trusting whatever shape arrived over IPC.
      const viewport = normalizeViewportSize(Number(mode.width), Number(mode.height));
      if (!viewport) {
        throw new Error(
          `分辨率必须在 ${VIEWPORT_MIN}–${VIEWPORT_MAX_WIDTH} × ${VIEWPORT_MIN}–${VIEWPORT_MAX_HEIGHT} 之间`,
        );
      }
      return ensureEmbeddedBrowser().setViewport(String(tabId), viewport);
    },
  );
  /*
   * Device emulation. Separate from the viewport channel because it is a
   * different claim: not "lay out this wide" but "believe you are this phone".
   * `null` clears it and keeps the size as a plain viewport.
   */
  handle(IPC.embeddedDevice, async (tabId: string, device: unknown) => {
    if (device === null || device === undefined) {
      return ensureEmbeddedBrowser().setDevice(String(tabId), null);
    }
    const parsed = normalizeDevice(device as never);
    if (!parsed) {
      throw new Error(
        `设备尺寸必须在 ${VIEWPORT_MIN}–${VIEWPORT_MAX_WIDTH} × ${VIEWPORT_MIN}–${VIEWPORT_MAX_HEIGHT} 之间，像素比 ${DEVICE_DPR_MIN}–${DEVICE_DPR_MAX}`,
      );
    }
    return ensureEmbeddedBrowser().setDevice(String(tabId), parsed);
  });
  /*
   * Per-tab sleep policy. Only "never" is a policy a user can set; returning to
   * the default is a separate value so a cleared policy is distinguishable from
   * a tab that simply has none yet.
   */
  handle(IPC.embeddedSleep, (tabId: string, policy: "auto" | "never") =>
    ensureEmbeddedBrowser().setSleepPolicy(
      String(tabId),
      policy === "never" ? "never" : "auto",
    ),
  );
  // A renderer mute toggle is a user action: it also records that the user
  // wants sound, so a later AI operation does not silently re-mute the tab.
  handle(IPC.embeddedMuted, (tabId: string, muted: boolean) =>
    ensureEmbeddedBrowser().setMuted(String(tabId), muted === true, { byUser: true }),
  );
  handle(IPC.embeddedPerf, (tabId: string) => ensureEmbeddedBrowser().perfHistory(String(tabId)));
  handle(
    IPC.embeddedThreads,
    (tabId: string, enabled: boolean) =>
      ensureEmbeddedBrowser().setThreadSampling(String(tabId), enabled === true),
  );
  handle(IPC.embeddedThreadSnapshot, (tabId: string) =>
    ensureEmbeddedBrowser().threadSnapshot(String(tabId)),
  );
  handle(
    IPC.embeddedDevtoolsTab,
    (tabId: string, tab: string) => {
      const wanted =
        tab === "device" || tab === "performance" ? tab : ("front-end" as const);
      ensureEmbeddedBrowser().showDevtoolsTab(String(tabId), wanted);
    },
  );
  handle(
    IPC.embeddedFind,
    (tabId: string, text: string, options?: { forward?: boolean; findNext?: boolean }) =>
      ensureEmbeddedBrowser().findInTab(String(tabId), String(text ?? ""), options ?? {}),
  );
  handle(IPC.embeddedStopFind, (tabId: string) => {
    ensureEmbeddedBrowser().stopFind(String(tabId));
  });

  /**
   * A `<webview>` node attached and can be driven.
   *
   * Main cannot discover guests on its own: the renderer creates the nodes. The
   * report is what turns an attached guest into something the surface can talk
   * to, and it is idempotent so a reload of the embedder does not double-drive.
   */
  handle(IPC.embeddedGuestRegister, (guestId: number, tabId?: string, partition?: string) => {
    const id = Number(guestId);
    if (!Number.isInteger(id) || id <= 0) throw new Error("无效的页面标识");
    const contents = webContents.fromId(id);
    if (!contents) throw new Error("页面已关闭");
    // 承载窗口以 guest 的宿主为准，不硬编码主窗口：拆出的页面挂在弹窗里，
    // 上报来自弹窗渲染层。对不上就拒绝——guest 必须属于上报它的窗口。
    const host = contents.hostWebContents && !contents.hostWebContents.isDestroyed()
      ? contents.hostWebContents
      : ctx.mainWindow?.webContents ?? undefined;
    const handle =
      typeof tabId === "string" && tabId
        ? ctx.guestManager.attachByKey(tabId, contents, host)
        : ctx.guestManager.register(contents, host);
    ctx.guestManager.describe(handle.guestId, typeof partition === "string" ? partition : undefined);
  });

  /**
   * Close the CDP session before the renderer removes the node.
   *
   * The reply is the signal that detaching finished: unmounting earlier would
   * take the native target out from under an in-flight command, which crashes
   * the process rather than failing the call.
   */
  handle(IPC.embeddedGuestTeardown, async (guestId: number) => {
    const id = Number(guestId);
    if (!Number.isInteger(id) || id <= 0) return;
    await ctx.guestManager.teardown(String(id));
  });

  /**
   * The renderer finished (or failed) a presentation request.
   *
   * Resolving the waiting screenshot here — rather than sleeping a guessed
   * number of frames — is what keeps a capture of a background tab to tens of
   * milliseconds instead of a timeout.
   */
  handle(IPC.embeddedGuestPresented, (requestId: number, shown: boolean) => {
    const done = presentWaiters.get(Number(requestId));
    if (!done) return;
    presentWaiters.delete(Number(requestId));
    done({ requestId: Number(requestId), shown: Boolean(shown) });
  });

  /**
   * The renderer laid a node out.
   *
   * Until this arrives the page's viewport is 0×0, and every visibility check
   * inside it answers false — so commands that read the page wait for it rather
   * than reporting "element not found".
   */
  handle(IPC.embeddedGuestLaidOut, (tabId: string) => {
    if (typeof tabId !== "string" || !tabId) return;
    ctx.guestManager.confirmLaidOut(tabId);
  });

  /*
   * 拆出与收回。toggle 语义：已拆出的页面再次调用即收回，返回当前状态——
   * 调用方（UI 与 MCP）都不需要先查再动。
   */
  handle(IPC.embeddedTabPopOut, async (tabId: string) => {
    if (typeof tabId !== "string" || !tabId) throw new Error("需要标签页 id");
    if (ctx.popouts?.has(tabId)) {
      await dockBrowserTab(tabId);
      return { docked: true as const };
    }
    return popOutBrowserTab(tabId);
  });
  handle(IPC.embeddedTabDock, async (tabId: string) => {
    if (typeof tabId !== "string" || !tabId) throw new Error("需要标签页 id");
    await dockBrowserTab(tabId);
    return { docked: true as const };
  });

  // The chrome reports the content area it reserves for native views. `send`
  // rather than `invoke`: it fires on every resize and needs no reply.
  ipcMain.on(IPC.embeddedStage, (_event, stage: StageRect | null) => {
    if (!ctx.embedded) return;
    if (!stage || typeof stage !== "object") {
      ctx.embedded.setStage(null);
      return;
    }
    const width = Number(stage.width);
    const height = Number(stage.height);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      ctx.embedded.setStage(null);
      return;
    }
    ctx.embedded.setStage({
      x: Number(stage.x) || 0,
      y: Number(stage.y) || 0,
      width,
      height,
    });
  });
}
