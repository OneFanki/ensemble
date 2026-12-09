import type { Identity, IdentityDraft, LoginCaptureNotice, Site, SiteDraft } from "@shared/types";
import { ref } from "vue";
import { tr } from "../i18n";
import type { useConfirmStore } from "../stores/confirm";
import type { useEmbeddedStore } from "../stores/embedded";
import type { useWorkspaceStore } from "../stores/workspace";

/**
 * 判断一个捕获字段是不是「租户」。
 *
 * 与主进程 `hasSavedLogin` 用的是同一组词：租户是多租户站点上「这是哪个账号」
 * 的一部分，两边判定不一致会让同一份登录被当成两个账号（或反过来被覆盖）。
 */
const TENANT_LABEL = /tenant|租户|org|企业/i;

/**
 * 已存账号是否就是这次捕获的那个登录。
 *
 * 同名不同租户是两个账号。捕获里没有租户信息时按「可能是同一个」处理——那通常
 * 是开启了租户捕获之前存下的条目，此时更新密码仍然是更合理的选择。
 */
function identityMatchesTenant(identity: Identity, notice: LoginCaptureNotice): boolean {
  const captured = (notice.extraFields ?? []).find((field) => TENANT_LABEL.test(field.label));
  if (!captured?.value.trim()) return true;
  const stored = (identity.extraFields ?? []).find((field) => TENANT_LABEL.test(field.label));
  if (!stored?.value.trim()) return true;
  return stored.value.trim().toLowerCase() === captured.value.trim().toLowerCase();
}

export interface AppDraftsContext {
  store: ReturnType<typeof useWorkspaceStore>;
  embedded: ReturnType<typeof useEmbeddedStore>;
  confirm: ReturnType<typeof useConfirmStore>;
  onShowBrowser: () => void;
}

/**
 * Site & identity dialog drafts and login-capture saving for the app shell.
 */
export function useAppDrafts(ctx: AppDraftsContext) {
  const { store, embedded, confirm, onShowBrowser } = ctx;

  const siteDraft = ref<SiteDraft | null>(null);
  const identityDraft = ref<IdentityDraft | null>(null);

  function openNewSite(seed?: Partial<SiteDraft>) {
    siteDraft.value = {
      name: "",
      baseUrl: "http://localhost:3000",
      loginPath: "/login",
      authCheckPath: "",
      authCheckSignedOut: "",
      // No opinion: follow the global setting until someone decides otherwise.
      autoSubmit: undefined,
      ...seed,
    };
  }

  /** Opens a site's login page in the built-in browser as a fresh page. */
  async function openSite(siteId: string) {
    const site = store.sites.find((item) => item.id === siteId);
    if (!site) return;
    let url: string;
    try {
      url = new URL(site.loginPath || "/", site.baseUrl).toString();
    } catch {
      store.notify(tr("app.errSiteUrl"), "error");
      return;
    }
    store.markSiteUsed(site.id);
    await embedded.openTabWith(url);
    onShowBrowser();
  }

  function openEditSite(siteId?: string) {
    const env = siteId ? store.sites.find((item) => item.id === siteId) : store.defaultSite;
    if (!env) return;
    siteDraft.value = {
      id: env.id,
      name: env.name,
      baseUrl: env.baseUrl,
      loginPath: env.loginPath,
      authCheckPath: env.authCheckPath ?? "",
      authCheckSignedOut: env.authCheckSignedOut ?? "",
      authTokenKey: env.authTokenKey ?? "",
      authTokenHeader: env.authTokenHeader ?? "",
      autoSubmit: env.autoSubmit,
    };
  }

  /**
   * New identity starts on the most recently used site.
   *
   * The form can create a site inline, so having no sites is no longer a dead end
   * that sends the user to another page first.
   */
  function openNewIdentity(siteId?: string) {
    const site = siteId ? store.sites.find((item) => item.id === siteId) : store.defaultSite;
    identityDraft.value = {
      siteId: site?.id ?? "",
      name: "",
      username: "",
      role: "admin",
      color: "amber",
      passwordMode: "inherit",
      startPath: "/",
      extraFields: [],
    };
  }

  function openEditIdentity(identityId: string) {
    const identity = store.identities.find((item) => item.id === identityId);
    if (!identity) return;
    identityDraft.value = {
      id: identity.id,
      // An account with no site opens the form on "pick a site", which is the
      // first thing that has to be fixed before it can log in anywhere.
      siteId: identity.siteId ?? "",
      name: identity.name,
      username: identity.username,
      role: identity.role,
      color: identity.color,
      engineId: identity.engineId,
      startPath: identity.startPath,
      passwordMode: identity.passwordMode,
      ...(identity.credentialFrom ? { credentialFrom: identity.credentialFrom } : {}),
      extraFields: identity.extraFields ? identity.extraFields.map((field) => ({ ...field })) : [],
      note: identity.note,
    };
  }

  async function saveSite(draft: SiteDraft) {
    const result = await store.saveSite(draft);
    if (!result) return;
    siteDraft.value = null;
    const saved = draft.id
      ? result.sites.find((item) => item.id === draft.id)
      : result.sites.find((item) => item.name === draft.name);
    if (!saved) return;
    store.markSiteUsed(saved.id);
  }

  /**
   * Creates the site a captured login belongs to.
   *
   * Returning undefined means the site could not be written (the workspace store
   * has already reported why); the capture stays pending in the main process so a
   * retry is possible rather than silently dropping the password.
   */
  async function createSiteFromCapture(notice: LoginCaptureNotice): Promise<Site | undefined> {
    let host: string;
    try {
      host = new URL(notice.origin).hostname;
    } catch {
      host = notice.origin;
    }
    const result = await store.saveSite({
      name: host,
      baseUrl: notice.origin,
      loginPath: notice.path || "/",
      // Omitted rather than empty: the schema rejects a present-but-blank check
      // field, and the site dialog has always dropped blanks for that reason. This
      // path went around the dialog and passed `""`, which failed validation and
      // made "save this login" the one save that never worked.
      autoSubmit: undefined,
    });
    if (!result) return undefined;
    const saved = result.sites.find(
      (item) => item.name === host && item.baseUrl === notice.origin.replace(/\/$/, ""),
    );
    if (saved) store.markSiteUsed(saved.id);
    return saved;
  }

  /**
   * Saves a login seen in the daily profile directly as a full identity.
   *
   * The whole point of this path is that nobody had to fill in a site first: a
   * bookmark, a typed address and a login are enough to end up with a real account.
   * So when no site matches the origin, one is created here rather than asking the
   * user to describe a site they just used — its name comes from the host, and its
   * login path is the page the form was on. Everything else stays at its default
   * and can be refined later from the site's own dialog.
   *
   * The account itself is a full identity: saving it gives the login its own
   * profile, which is what makes the next launch isolated from the daily profile
   * the password was first typed into.
   */
  async function saveCapturedLogin(notice: LoginCaptureNotice): Promise<void> {
    let site = notice.siteId ? store.sites.find((item) => item.id === notice.siteId) : undefined;
    if (!site) {
      site = await createSiteFromCapture(notice);
      if (!site) return;
    }
    const origin = site.id;
    /*
     * 点一下提示就存完，不再弹表单。
     *
     * 站点本来就是静默按域名建的，账号却要过一遍预填表单——而那张表单里没有一个
     * 字段是必须由人当场决定的：名字取用户名、角色 member、颜色随机、起始路径就是
     * 刚才那一页，租户从捕获里带过来。全部可以事后在账号弹窗里改。让用户在一个
     * 已经全是正确答案的表单上再点一次「保存」，只是把「确认」说了两遍。
     */
    const existing = store.identities.find(
      (identity) =>
        identity.username.toLowerCase() === notice.username.toLowerCase() &&
        identity.siteId === origin &&
        identityMatchesTenant(identity, notice),
    );
    const draft: IdentityDraft = existing
      ? {
          // 同一个账号又登录了一次：只更新密码，不动其它字段。重复建一个身份
          // 会把同一份登录态拆成两半。
          id: existing.id,
          siteId: existing.siteId ?? origin,
          name: existing.name,
          username: existing.username,
          role: existing.role,
          color: existing.color,
          engineId: existing.engineId,
          startPath: existing.startPath,
          passwordMode: "custom",
          extraFields: [
            ...(existing.extraFields ? existing.extraFields.map((field) => ({ ...field })) : []),
            // 捕获里有、已存账号里没有的字段：可能是租户这类后来才开始记的信息。
            ...(notice.extraFields ?? [])
              .filter(
                (field) =>
                  field.value.trim() &&
                  !(existing.extraFields ?? []).some(
                    (have) => have.label.trim().toLowerCase() === field.label.trim().toLowerCase(),
                  ),
              )
              .map((field) => ({ ...field })),
          ],
          note: existing.note,
          captureToken: notice.token,
        }
      : {
          siteId: origin,
          name: notice.username,
          username: notice.username,
          role: "member",
          color: "teal",
          passwordMode: "custom",
          startPath: notice.path || "/",
          // 多租户站点的租户是「这是哪个账号」的一部分，而它正是刚才登录时输入的。
          extraFields: (notice.extraFields ?? []).map((field) => ({ ...field })),
          captureToken: notice.token,
        };
    const result = await store.saveIdentity(draft);
    if (!result) return;
    // 保存成功才让提示条消失；失败时捕获仍留在主进程里，可以重试。
    store.clearLoginCapture(notice.token);
  }

  /**
   * Creates a site from inside the identity form and keeps the draft.
   *
   * The dialog asks the shell because saving a site is a workspace action; the
   * account form should not submit a half-filled site on its own. Everything the
   * user already typed stays, only the site id changes.
   */
  async function createSiteFromIdentity(input: { name: string; baseUrl: string }) {
    const draft = identityDraft.value;
    if (!draft) return;
    const result = await store.saveSite({
      name: input.name,
      baseUrl: input.baseUrl,
      loginPath: "/login",
      autoSubmit: undefined,
    });
    if (!result) return;
    const saved = result.sites.find((item) => item.name === input.name);
    if (!saved) return;
    store.markSiteUsed(saved.id);
    identityDraft.value = { ...draft, siteId: saved.id };
  }

  /**
   * Deletes a site after asking.
   *
   * The confirmation is not optional: this write takes every account under the
   * site, their saved passwords, their flows and their running windows with it.
   * The site dialog's delete button is one click; without this, one stray press
   * inside a form the user opened to *edit* would destroy a whole environment.
   */
  async function deleteSite(siteId: string) {
    const site = store.sites.find((item) => item.id === siteId);
    const accepted = await confirm.ask({
      title: tr("app.delete"),
      body: tr("app.deleteSiteConfirm", { name: site?.name ?? "" }),
      confirmLabel: tr("app.delete"),
      tone: "danger",
    });
    if (!accepted) return;
    await store.deleteSite(siteId);
    siteDraft.value = null;
  }

  return {
    siteDraft,
    identityDraft,
    openNewSite,
    openSite,
    openEditSite,
    openNewIdentity,
    openEditIdentity,
    saveSite,
    saveCapturedLogin,
    createSiteFromIdentity,
    deleteSite,
  };
}
