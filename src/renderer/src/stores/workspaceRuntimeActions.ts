import type {
  AuthBatchResult,
  AuthCheckResult,
  AutoFillReport,
  PasswordOwner,
  ReloginBatchResult,
  Site,
  WorkspaceSnapshot,
} from "@shared/types";
import type { ComputedRef } from "vue";
import { tr } from "../i18n";
import type { useConfirmStore } from "./confirm";
import type { ToastMessage } from "./workspace";

export type RunTask = <T>(
  key: string,
  task: () => Promise<T>,
  success?: string,
) => Promise<T | undefined>;

export interface WorkspaceRuntimeContext {
  run: RunTask;
  apply: (next: WorkspaceSnapshot) => void;
  notify: (text: string, tone?: ToastMessage["tone"]) => void;
  sites: ComputedRef<Site[]>;
  acceptSiteOrigin: (siteId: string) => Promise<unknown>;
  confirm: ReturnType<typeof useConfirmStore>;
}

export function createWorkspaceRuntimeActions(ctx: WorkspaceRuntimeContext) {
  const { run, apply, notify, sites, acceptSiteOrigin, confirm } = ctx;

  function announceAutoFill(report: AutoFillReport) {
    if (report.skipped === "cross-origin") {
      notify(tr("app.toastCrossOrigin", { name: report.label }), "error");
      return;
    }
    if (report.skipped === "origin-changed") {
      void confirmChangedOrigin(report);
      return;
    }
    if (report.skipped === "login-failed") {
      notify(tr("app.toastLoginFailed", { name: report.label }), "warning");
      return;
    }
    // A missing password is a configuration problem, not a failed login: the
    // window opened, the page is fine, and nothing was typed. Saying so once —
    // and saying *which* password — is what stops "why is this account not
    // logged in?" from turning into a bug report. Naming the specific case
    // matters because an inheriting account is fixed at the site, not the account.
    if (report.skipped === "no-password") {
      const key =
        report.missingCredential === "site-empty"
          ? "app.toastAutoFillSiteEmpty"
          : report.missingCredential === "no-site"
            ? "app.toastAutoFillNoSite"
            : report.missingCredential === "reference-broken"
              ? "app.toastAutoFillReferenceBroken"
              : "app.toastAutoFillNoPassword";
      notify(tr(key, { name: report.label }), "info");
      return;
    }
    // A confirmed session with nothing to fill is the expected quiet outcome —
    // announcing every already-signed-in launch would be six toasts for one view.
    if (report.filled && report.loggedIn) {
      notify(tr("app.toastAutoLoggedIn", { name: report.label }), "success");
      return;
    }
    if (!report.filled) return;
    const separator = tr("app.listSeparator");
    const notes = [tr("app.toastAutoFilled", { name: report.label })];
    if (report.missingFields.length > 0) {
      notes.push(tr("app.toastMissingFields", { fields: report.missingFields.join(separator) }));
    }
    if (report.unmatchedFields.length > 0) {
      notes.push(
        tr("app.toastUnmatchedFields", { fields: report.unmatchedFields.join(separator) }),
      );
    }
    notify(notes.join(" · "), report.missingFields.length > 0 ? "info" : "success");
  }

  /**
   * The site's address changed since the last successful fill.
   *
   * The password is not sent until the user says "yes, this origin is still the
   * intended site". Accepting records the new origin, so this asks once per real
   * change rather than on every launch.
   */
  async function confirmChangedOrigin(report: AutoFillReport): Promise<void> {
    const notice = await window.ensemble.takeOriginNotice();
    if (!notice) {
      notify(tr("app.toastOriginChanged", { name: report.label }), "error");
      return;
    }
    const accepted = await confirm.ask({
      title: tr("app.confirmOriginTitle"),
      body: tr("app.confirmOriginChange", {
        site: notice.siteName,
        expected: notice.expectedOrigin,
        current: notice.currentOrigin,
      }),
      confirmLabel: tr("app.confirmOriginAccept"),
      tone: "danger",
    });
    if (!accepted) {
      notify(tr("app.toastOriginRejected", { name: notice.siteName }), "error");
      return;
    }
    const site = sites.value.find((item) => item.id === notice.siteId);
    if (!site) return;
    await acceptSiteOrigin(site.id);
    notify(tr("app.toastOriginAccepted", { site: notice.siteName }), "success");
  }

  /*
   * External launches.
   *
   * Every one takes the browser the user picked in that launch point's menu;
   * omitting it means the workspace default. There is no global mode any more:
   * the choice is made at the moment of launching, which is the only place it
   * means anything.
   */
  async function launchIdentity(identityId: string, pathOverride?: string, engineId?: string) {
    return run("launch", () => window.ensemble.launchIdentity(identityId, pathOverride, engineId));
  }

  /** Opens several identities at once, tiled with the default layout. */
  async function launchIdentities(identityIds: string[], engineId?: string) {
    return run("launch", async () => {
      const result = await window.ensemble.launchIdentities(identityIds, engineId);
      notify(tr("app.toastBatchStarted"), "success");
      return result;
    });
  }

  async function launchView(viewId: string, engineId?: string) {
    return run(
      "launch",
      () => window.ensemble.launchView(viewId, engineId),
      tr("app.toastViewStarted"),
    );
  }

  async function launchViewMember(viewId: string, identityId: string, engineId?: string) {
    return run("launch", () => window.ensemble.launchViewMember(viewId, identityId, engineId));
  }

  /**
   * Opens an external browser window in a named profile.
   *
   * The external counterpart of the built-in surface's profile tab: same jar by
   * name, its own directory on this surface. The two surfaces have never shared
   * cookie storage (different Chromium builds, different roots), so "work
   * profile" means one jar on each side — never a silently empty one.
   */
  async function launchProfile(profileId: string, options?: { url?: string; engineId?: string }) {
    return run("launch", () => window.ensemble.launchProfile(profileId, options));
  }

  /**
   * Pass an site id for a clean window on that login page; omit it for a
   * blank tab that belongs to no site.
   *
   * Always an external browser window. `openCleanSession` is the built-in equivalent.
   */
  async function launchCleanSession(siteId?: string, engineId?: string) {
    return run("launch", async () => {
      const result = await window.ensemble.launchCleanSession(siteId, engineId);
      notify(tr("app.toastCleanOpened"), "success");
      return result;
    });
  }

  /**
   * Opens a clean session on the built-in surface.
   *
   * A throwaway page, not a window: the app-menu entry is the one place that
   * answers "give me somewhere to poke at a site without touching my logins",
   * and the built-in surface is where that happens silently.
   */
  async function openCleanSession(): Promise<void> {
    // A loose tab, so it does not silently join whatever view is on stage: a
    // throwaway page is not part of the comparison being arranged there.
    await window.ensemble.openEmbeddedTab({ viewId: null, clean: true });
    notify(tr("app.toastCleanOpened"), "success");
  }

  /** Opens a clean session on the most recently used site's login page. */
  async function stopInstance(id: string) {
    return run("stop", () => window.ensemble.stopInstance(id));
  }

  /** Raises the browser window behind an instance; no relaunch, no reload. */
  async function focusInstance(id: string): Promise<boolean> {
    return window.ensemble.focusInstance(id);
  }

  async function stopAll() {
    return run("stop", async () => {
      await window.ensemble.stopAll();
      notify(tr("app.toastAllClosed"), "success");
    });
  }

  /** Closes only the windows this view opened. */
  async function stopView(viewId: string) {
    return run("stop", async () => {
      await window.ensemble.stopView(viewId);
      notify(tr("app.toastViewClosed"), "success");
    });
  }

  async function checkAuth(identityId: string): Promise<AuthCheckResult | undefined> {
    return run("auth", async () => {
      const result = await window.ensemble.checkAuth(identityId);
      notify(result.detail ?? "", result.status === "expired" ? "error" : "info");
      return result;
    });
  }

  async function fillLogin(identityId: string): Promise<AuthCheckResult | undefined> {
    return run("auth", async () => {
      const result = await window.ensemble.fillLogin(identityId);
      notify(result.detail ?? tr("app.toastFilled"), "success");
      return result;
    });
  }

  async function checkAllAuth(siteId?: string): Promise<AuthBatchResult | undefined> {
    return run("auth-check-all", async () => {
      const result = await window.ensemble.checkAllAuth(siteId);
      notify(
        tr("app.toastCheckedAll", {
          signedIn: result.totals.signedIn,
          expired: result.totals.expired,
          unknown: result.totals.unknown,
        }),
        result.totals.expired > 0 ? "error" : "success",
      );
      return result;
    });
  }

  async function reloginExpired(siteId?: string): Promise<ReloginBatchResult | undefined> {
    return run("auth-relogin", async () => {
      const result = await window.ensemble.reloginExpired(siteId);
      notify(
        tr("app.toastReloginDone", {
          succeeded: result.succeeded,
          attempted: result.attempted,
        }),
        result.succeeded === result.attempted ? "success" : "info",
      );
      return result;
    });
  }

  async function setPassword(owner: PasswordOwner, password: string) {
    return run(
      "password",
      () => window.ensemble.setPassword(owner, password),
      tr("app.toastPasswordSaved"),
    );
  }

  async function clearPassword(owner: PasswordOwner) {
    return run("password", () => window.ensemble.clearPassword(owner));
  }

  async function copyPassword(owner: PasswordOwner) {
    const copied = await window.ensemble.copyPassword(owner);
    notify(
      copied ? tr("app.toastCopied") : tr("app.toastNothingToCopy"),
      copied ? "success" : "error",
    );
  }

  async function unlockVault(password: string): Promise<boolean> {
    const unlocked = await window.ensemble.unlockVault(password);
    notify(
      unlocked ? tr("app.toastVaultUnlocked") : tr("app.toastWrongMaster"),
      unlocked ? "success" : "error",
    );
    return unlocked;
  }

  async function lockVault() {
    return run("password", async () => {
      apply(await window.ensemble.lockVault());
      notify(tr("app.toastVaultLocked"), "success");
    });
  }

  async function setMasterPassword(password: string) {
    return run("password", async () => {
      const next = await window.ensemble.setMasterPassword(password);
      apply(next);
      notify(tr("app.toastMasterEnabled"), "success");
    });
  }

  async function removeMasterPassword() {
    return run("password", async () => {
      const next = await window.ensemble.removeMasterPassword();
      apply(next);
      notify(tr("app.toastMasterRemoved"), "success");
    });
  }

  async function changeMasterPassword(current: string, next: string): Promise<boolean> {
    const changed = await window.ensemble.changeMasterPassword(current, next);
    notify(
      changed ? tr("app.toastMasterChanged") : tr("app.toastWrongMaster"),
      changed ? "success" : "error",
    );
    return changed;
  }

  return {
    announceAutoFill,
    launchIdentity,
    launchIdentities,
    launchView,
    launchViewMember,
    launchProfile,
    launchCleanSession,
    openCleanSession,
    stopInstance,
    focusInstance,
    stopAll,
    stopView,
    checkAuth,
    fillLogin,
    checkAllAuth,
    reloginExpired,
    setPassword,
    clearPassword,
    copyPassword,
    unlockVault,
    lockVault,
    setMasterPassword,
    removeMasterPassword,
    changeMasterPassword,
  };
}
