import { lastActionAtByTab } from "@shared/ai-dot";
import type { EmbeddedTab } from "@shared/embedded";
import { type InstanceFreezeState, instanceFreezeState } from "@shared/instance-freeze";
import type { RoleColor } from "@shared/types";
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useEmbeddedStore } from "../stores/embedded";
import { useWorkspaceStore } from "../stores/workspace";
import { useAiDotTip } from "./aiDotTip";
import { useNowMs } from "./useNowMs";

/**
 * 一个条目：一个浏览器实例，永远不是一页。
 *
 * 页面自己用 `target="_blank"` 打开的新页（OAuth 弹窗等）属于同一个实例，
 * 不新增条目。
 */
export interface RailItem {
  /** 根页面 id；同时是稳定 key。 */
  id: string;
  instanceId: string;
  /** 点这个条目时上台的页。 */
  pageId: string;
  account: string;
  /** 没有站点图标时的文字头像：站点名首字；默认会话固定「默」。 */
  initial: string;
  color: RoleColor;
  favicon?: string;
  onStage: boolean;
  /** AI 状态：呼吸 / 常亮 / 无标。 */
  dot: "active" | "recent" | "idle";
  /**
   * 状态点的悬停说明；没有点时为 undefined。
   *
   * 不是一句话，而是一层小结构：先一颗同色点说明说的是哪个标记，再一句
   * 状态。完整账号名不在这里，由 `labelOf` 拼上去——它回答的是另一个问题
   * （「这一行是谁」），没有点时也照样要给。
   */
  aiTip?: { text: string; color: string };
  /** 实例全部页面的冻结状态；映射在 `shared/instance-freeze`。 */
  freeze: InstanceFreezeState;
  /** 冻结标识的悬停说明；没有标识时为 undefined。 */
  freezeTip?: string;
  /** 系统浏览器实例：点击是提窗。 */
  external?: boolean;
  /** 该实例的页面全部拆到了独立窗口：点击只提窗，不占舞台。 */
  poppedOut?: boolean;
}

export function useAccountRailItems() {
  const workspace = useWorkspaceStore();
  const embedded = useEmbeddedStore();
  const { t } = useI18n();

  /** 实例在台上会显示的那一页：它自己的活跃页。 */
  function activePageOf(root: EmbeddedTab): EmbeddedTab {
    const pages = embedded.instancePages(root.instanceId);
    return pages.find((page) => page.active) ?? root;
  }

  /**
   * What a chip is called.
   *
   * Three cases, in order of specificity: it is an account, it is a throwaway, or
   * it is one of the named identities. The identity branch has to read the page's
   * own `profileId` rather than assume the default — a page opened in a
   * user-created identity was labelled "默认身份" here, which is not a cosmetic
   * slip: the chip's whole job is telling the user which jar a window belongs to,
   * and the one they created is exactly the one they cannot infer.
   */
  function accountOf(root: EmbeddedTab): string {
    const identity = workspace.identities.find((item) => item.id === root.identityId);
    if (identity) return identity.name;
    if (root.clean) return t("app.cleanSession");
    const profiles = workspace.settings.profiles ?? [];
    const profile =
      profiles.find((item) => item.id === root.profileId) ??
      profiles.find((item) => item.id === workspace.settings.defaultProfileId);
    // The built-in row's stored name is data, not copy: an install that predates a
    // vocabulary change still holds the old string, so the built-ins are labelled
    // from the message table and only user rows use their own name.
    if (!profile || profile.builtin) return t("app.dailyProfile");
    return profile.name;
  }

  /**
   * 条目的文字头像：站点名首字；没有账号的会话按类型给字。
   *
   * 默认会话固定「默」，干净会话「干」——两者都没有站点可借。
   */
  function avatarInitialOf(root: EmbeddedTab): string {
    const identity = workspace.identities.find((item) => item.id === root.identityId);
    if (!identity) {
      // The letter follows the same rule as the name: a user-created identity shows
      // its own first character, the two built-ins show theirs from the message
      // table. One source for both, or a chip could say 工 in an avatar above a name
      // that reads 默认身份.
      return accountOf(root).slice(0, 1);
    }
    const site = workspace.sites.find((item) => item.id === identity.siteId);
    return (site?.name ?? t("app.identityOrphanSite")).slice(0, 1);
  }

  /**
   * 一个实例的 AI 状态：它全部页面里最新的一次动作。
   *
   * 日志按页记录，而条目回答的是实例，所以取并集，不是「台上那一页」。
   */
  const aiLastActionByTab = computed(() => lastActionAtByTab(workspace.aiActivity));

  /** 驱动 active→recent 的降级，不必等一次状态推送。 */
  const now = useNowMs();
  const aiTip = useAiDotTip();

  function lastActionOf(root: EmbeddedTab): number | undefined {
    let latest: number | undefined;
    for (const page of embedded.instancePages(root.instanceId)) {
      const at = aiLastActionByTab.value.get(page.id);
      if (at !== undefined && (latest === undefined || at > latest)) latest = at;
    }
    return latest;
  }

  function dotOf(root: EmbeddedTab): {
    dot: "active" | "recent" | "idle";
    aiTip?: { text: string; color: string };
  } {
    const tip = aiTip.tipOf(lastActionOf(root), now.value);
    if (!tip) return { dot: "idle" };
    return { dot: tip.state, aiTip: { text: tip.text, color: tip.color } };
  }

  /** 一个实例的冻结标识：按它全部页面映射，并给出悬停说明。 */
  function freezeOf(root: EmbeddedTab): { freeze: InstanceFreezeState; tip?: string } {
    const pages = embedded.instancePages(root.instanceId);
    const freeze = instanceFreezeState(pages);
    if (freeze === "awake") return { freeze };
    return {
      freeze,
      tip:
        freeze === "full"
          ? t("app.freezeFullTip", { count: pages.length })
          : t("app.freezePartialTip", {
              frozen: pages.filter((page) => page.sleeping).length,
              count: pages.length,
            }),
    };
  }

  /** 内置实例，按标签顺序（也就是启动顺序）。 */
  const embeddedItems = computed<RailItem[]>(() => {
    const seen = new Set<string>();
    const items: RailItem[] = [];
    for (const tab of embedded.tabs) {
      if (seen.has(tab.instanceId)) continue;
      seen.add(tab.instanceId);
      const root = embedded.instanceRoot(tab);
      if (!root) continue;
      const page = activePageOf(root);
      const resolved = dotOf(root);
      const frozen = freezeOf(root);
      const pages = embedded.instancePages(root.instanceId);
      items.push({
        id: root.id,
        instanceId: root.instanceId,
        pageId: page.id,
        account: accountOf(root),
        initial: avatarInitialOf(root),
        color: root.color ?? "amber",
        ...(page.favicon ? { favicon: page.favicon } : {}),
        onStage: embedded.isOnStage(page),
        dot: resolved.dot,
        ...(resolved.aiTip ? { aiTip: resolved.aiTip } : {}),
        freeze: frozen.freeze,
        ...(frozen.tip ? { freezeTip: frozen.tip } : {}),
        ...(pages.length > 0 && pages.every((item) => item.popout) ? { poppedOut: true } : {}),
      });
    }
    return items;
  });

  /** 系统浏览器实例也进这一列：同一件事，不同的承载面。 */
  const externalItems = computed<RailItem[]>(() =>
    workspace.instances.map((instance) => ({
      id: instance.id,
      instanceId: instance.id,
      pageId: instance.id,
      account: instance.label,
      initial: instance.label.slice(0, 1),
      color: "amber" as RoleColor,
      onStage: false,
      dot: "idle" as const,
      freeze: "awake" as const,
      external: true,
    })),
  );

  const items = computed<RailItem[]>(() => [...embeddedItems.value, ...externalItems.value]);

  /** 关掉一个内置实例的全部页面 / 停掉一个外部实例。 */
  async function closeItem(item: RailItem): Promise<void> {
    if (item.external) {
      await workspace.stopInstance(item.instanceId);
      return;
    }
    for (const page of embedded.instancePages(item.instanceId)) {
      await embedded.closeTab(page.id);
    }
  }

  return {
    items,
    closeItem,
  };
}
