// browser-layout 工具：自 server.ts 原样搬出，工厂签名统一为 (ctx: ToolContext) => ToolDefinition[]。
import { boolean, integer, object, string, tabIdProp } from "../schema-helpers";
import { projectState } from "../settings-audit";

import { type ToolContext, type ToolDefinition } from "../types";

import { embeddedSlotCount, isEmbeddedLayout, normalizeViewportSize, VIEWPORT_MAX_HEIGHT, VIEWPORT_MAX_WIDTH } from "@shared/embedded";

import { viewDraftSchema } from "@shared/schemas";

export function browserLayoutTools(ctx: ToolContext): ToolDefinition[] {
  const { service, surface, tabId } = ctx;
  return [
    {
      name: "set_browser_layout",
      description:
        "设置内置浏览器一个视图的分屏布局：free（单页，等价于 1x1）/ 2x1 / 1x2 / 2x2 / 3x1。viewId 既可以是 list_browser_tabs 的 views 里已打开视图的 id，也可以是 list_views 里保存的视图 id。省略 viewId 表示当前在台上的视图；没有台上视图时，把你打开的、还不在任何视图里的页面收进一个新视图并摆上台（用户自己开的页面不会被收进来）。要摆指定的几个页面用 pin_browser_tab 或 compose_view。返回设置后的标签页与视图布局。",
      kind: "run",
      inputSchema: object(
        {
          layoutId: string("布局 id：free（或等价的 1x1）/ 2x1 / 1x2 / 2x2 / 3x1"),
          viewId: string("视图 id（已打开的视图或保存的视图都行）；省略表示当前在台上的视图"),
        },
        ["layoutId"],
      ),
      run: (args) => {
        const layoutId = String(args["layoutId"] ?? "");
        const viewId =
          typeof args["viewId"] === "string" && args["viewId"]
            ? args["viewId"]
            : surface().layoutTargetView(layoutId);
        if (!viewId) {
          throw new Error(
            "没有台上的视图，也没有你打开的页面可以编排：请传 viewId（list_browser_tabs 的 views 或 list_views 里的 id）",
          );
        }
        return projectState(surface().setLayout(layoutId, viewId));
      },
    },
    {
      name: "set_browser_viewport",
      description:
        "把一个标签页固定到指定 CSS 分辨率（如 390×844 测移动端布局）：页面按这个尺寸排版并等比缩小到格位里，innerWidth 和媒体查询看到的都是目标尺寸。width 范围 320–3840，height 320–2160，整数。重置用 reset_browser_viewport。",
      kind: "run",
      inputSchema: object(
        {
          tabId: tabIdProp(),
          width: integer("目标宽度，320–3840"),
          height: integer("目标高度，320–2160"),
        },
        ["width", "height"],
      ),
      inputTarget: (args) => tabId(args),
      run: (args) => {
        const size = normalizeViewportSize(Number(args["width"]), Number(args["height"]));
        if (!size) {
          throw new Error(
            `分辨率必须是整数：width 320–${VIEWPORT_MAX_WIDTH}，height 320–${VIEWPORT_MAX_HEIGHT}`,
          );
        }
        return surface().setViewport(tabId(args), size);
      },
    },
    {
      name: "reset_browser_viewport",
      description:
        "撤销某个标签页的固定分辨率，恢复为铺满格位的自适应尺寸。没有固定分辨率时调用无害。",
      kind: "run",
      inputSchema: object({ tabId: tabIdProp() }, []),
      inputTarget: (args) => tabId(args),
      run: (args) => surface().setViewport(tabId(args), null),
    },
    {
      name: "set_browser_muted",
      description:
        "静音或取消静音一个标签页的输出。只影响 Ensemble 是否播放这个页面的声音，不改变页面自己的媒体状态、Web Audio 或任何音频逻辑——AI 仍然可以正常测试声音相关功能。",
      kind: "run",
      inputSchema: object(
        {
          tabId: tabIdProp(),
          muted: boolean("true 表示静音，false 表示取消静音"),
        },
        ["muted"],
      ),
      // Deliberately not `inputTarget`: muting is not page input, so it must
      // not require the origin to be writable. It still names a page, so the
      // activity log records who muted what.
      pageTarget: (args) => tabId(args),
      recordsPageAction: true,
      run: (args) => {
        if (typeof args["muted"] !== "boolean") throw new Error("muted 必须是布尔值");
        const id = tabId(args);
        const setMuted = surface().setMuted;
        if (!setMuted) throw new Error("当前表面不支持静音");
        setMuted.call(surface(), id, args["muted"], { byUser: false });
        return { tabId: id, muted: args["muted"] };
      },
    },
    {
      name: "set_browser_emulation",
      description:
        "设置或清除一个标签页的环境模拟，四项互相独立，按传入的键生效：timezone（IANA 时区名，如 Asia/Tokyo，null 清除）、mediaType（CSS 媒体类型，如 print / screen，null 恢复）、offline（true 断网、false 恢复）、geolocation（{latitude, longitude, accuracy?}，null 清除）。返回当前生效的全部模拟项；标签页关闭即全部丢弃。注意：geolocation 只提供坐标，不授予权限——页面没被用户授权时它的 geolocation API 仍然会被权限检查拦下。",
      // 模拟改的是页面所处的环境，与视口、设备模拟同族；工作区数据一个字节
      // 都不动，所以归 run 而不是 write。
      kind: "run",
      inputSchema: object(
        {
          tabId: tabIdProp(),
          timezone: { type: ["string", "null"], description: "IANA 时区名；null 清除模拟" },
          mediaType: {
            type: ["string", "null"],
            description: "CSS 媒体类型，如 print / screen；null 恢复真实类型",
          },
          offline: {
            type: ["boolean", "null"],
            description: "true 模拟断网，false 恢复联网",
          },
          geolocation: {
            type: ["object", "null"],
            description: "要模拟的坐标 {latitude, longitude, accuracy?}；null 清除",
            properties: {
              latitude: { type: "number", description: "纬度" },
              longitude: { type: "number", description: "经度" },
              accuracy: { type: "number", description: "精度半径（米），默认 1" },
            },
            required: ["latitude", "longitude"],
          },
        },
        ["tabId"],
      ),
      inputTarget: (args) => tabId(args),
      run: (args) => {
        const set = surface().setEmulation;
        if (!set) throw new Error("当前浏览器表面不支持环境模拟");
        const has = (...keys: string[]) => keys.some((key) => key in args);
        if (
          !has("timezone", "mediaType", "offline", "geolocation")
        ) {
          throw new Error("至少要给 timezone / mediaType / offline / geolocation 之一");
        }
        const patch: {
          timezone?: string | null;
          mediaType?: string | null;
          offline?: boolean | null;
          geolocation?: { latitude: number; longitude: number; accuracy?: number } | null;
        } = {};
        if (has("timezone")) {
          const value = args["timezone"];
          if (value !== null && typeof value !== "string") {
            throw new Error("timezone 必须是 IANA 时区名字符串或 null");
          }
          patch.timezone = (value ?? null) as string | null;
        }
        if (has("mediaType")) {
          const value = args["mediaType"];
          if (value !== null && typeof value !== "string") {
            throw new Error("mediaType 必须是字符串或 null");
          }
          patch.mediaType = (value ?? null) as string | null;
        }
        if (has("offline")) {
          const value = args["offline"];
          if (value !== null && typeof value !== "boolean") {
            throw new Error("offline 必须是布尔值或 null");
          }
          patch.offline = (value ?? null) as boolean | null;
        }
        if (has("geolocation")) {
          const value = args["geolocation"];
          if (value === null) {
            patch.geolocation = null;
          } else if (typeof value === "object") {
            const record = value as Record<string, unknown>;
            const latitude = Number(record["latitude"]);
            const longitude = Number(record["longitude"]);
            if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
              throw new Error("geolocation 需要 latitude 与 longitude（数字）");
            }
            const accuracy = Number(record["accuracy"]);
            patch.geolocation = {
              latitude,
              longitude,
              ...(Number.isFinite(accuracy) && accuracy > 0 ? { accuracy } : {}),
            };
          } else {
            throw new Error("geolocation 必须是 {latitude, longitude} 对象或 null");
          }
        }
        return set.call(surface(), tabId(args), patch);
      },
    },
    {
      name: "pin_browser_tab",
      description:
        "把某个标签页固定到视图的指定格位，或清空格位（tabId 传空）。省略 viewId 表示当前在台上的视图；没有台上视图时视图必须点名，viewId 可以是 list_browser_tabs 的 views 里已打开视图的 id，也可以是 list_views 里保存的视图 id。",
      kind: "run",
      inputSchema: object(
        {
          slotIndex: integer("格位序号，从 0 开始"),
          tabId: string("标签页 id；省略或空字符串表示清空该格位"),
          viewId: string("视图 id（已打开的视图或保存的视图都行）；省略表示当前在台上的视图"),
        },
        ["slotIndex"],
      ),
      run: (args) => {
        const index = Number(args["slotIndex"]);
        if (!Number.isInteger(index) || index < 0) throw new Error("slotIndex 必须是非负整数");
        const viewId =
          typeof args["viewId"] === "string" && args["viewId"]
            ? args["viewId"]
            : surface().defaultViewId();
        if (!viewId) throw new Error("当前没有打开的视图");
        const id = typeof args["tabId"] === "string" && args["tabId"] ? args["tabId"] : null;
        return projectState(surface().pinTab(index, id, viewId));
      },
    },
    {
      name: "compose_view",
      description:
        "把当前已经打开的若干标签页直接组合成一个视图（自由组合）：新建视图定义，并把这些页面按给定顺序摆进布局格位。标签页必须都已绑定账号；省略 siteId 时从标签页推断归属站点。组合后这些页面都归入新视图。",
      kind: "write",
      inputSchema: object(
        {
          name: string("视图名称"),
          tabIds: {
            type: "array",
            minItems: 2,
            maxItems: 8,
            items: { type: "string" },
            description: "要组合的标签页 id，按希望的格位顺序排列",
          },
          layoutId: string("布局 id：2x1 / 1x2 / 2x2 / 3x1 / 1x1 / free；省略时按数量选"),
          siteId: string("视图归属站点 id；省略时从标签页的 siteId 推断"),
        },
        ["name", "tabIds"],
      ),
      run: async (args) => {
        const browser = surface();
        const requestedIds = Array.isArray(args["tabIds"])
          ? (args["tabIds"] as unknown[])
          : [];
        const tabIds = requestedIds.map((id) => String(id ?? "").trim());
        if (tabIds.some((id) => !id)) throw new Error("tabIds 里不能有空 id");
        if (tabIds.length < 2) throw new Error("至少需要 2 个标签页才能组合成视图");
        if (tabIds.length > 8) throw new Error("一个视图最多 8 个成员，请减少 tabIds");
        if (new Set(tabIds).size !== tabIds.length) {
          throw new Error("tabIds 里有重复的标签页 id");
        }

        const state = browser.state();
        const byId = new Map(state.tabs.map((tab) => [tab.id, tab] as const));
        const missing = tabIds.filter((id) => !byId.has(id));
        if (missing.length > 0) {
          throw new Error(
            `标签页不存在：${missing.join(", ")}。先用 list_browser_tabs 确认当前打开的标签页。`,
          );
        }
        const picked = tabIds.map((id) => byId.get(id)!);

        // Everything below is checked before the first mutation. A view
        // definition is identity-based, so a page with no identity has nothing
        // to record; the container shows an instance's root page, so a popup
        // cannot own a cell; and one identity cannot hold two cells because
        // `slotAssignments` is keyed by identity.
        const identityless = picked.filter((tab) => !tab.identityId).map((tab) => tab.id);
        if (identityless.length > 0) {
          throw new Error(
            `这些标签页没有绑定账号，无法保存为视图定义（视图按账号记录成员）：${identityless.join(", ")}。` +
              "请用 open_browser_tab 带 identityId 重新打开。",
          );
        }
        const secondary = picked
          .filter((tab) => tab.instanceId && tab.instanceId !== tab.id)
          .map((tab) => tab.id);
        if (secondary.length > 0) {
          throw new Error(
            `这些标签页是某个浏览器里的次要页面（弹窗），格位显示的是该浏览器的根页面：${secondary.join(", ")}。` +
              "请改用根页面 id。",
          );
        }
        const identityIds = picked.map((tab) => tab.identityId!);
        if (new Set(identityIds).size !== identityIds.length) {
          throw new Error(
            "同一个账号有两个标签页，无法同时成为视图成员：视图定义按账号记录成员。请只保留一个。",
          );
        }
        // A page keeps its identity id in its tab record even after that
        // identity is deleted. `saveView` would silently drop the unknown
        // member, leaving a definition with fewer cells than the caller asked
        // for, so the mismatch is reported before anything is written.
        const knownIdentities = new Set(
          service.snapshot().identities.map((identity) => identity.id),
        );
        const gone = picked
          .filter((tab) => !knownIdentities.has(tab.identityId!))
          .map((tab) => tab.id);
        if (gone.length > 0) {
          throw new Error(
            `这些标签页所属的账号已被删除，无法保存为视图成员：${gone.join(", ")}。请先重新创建账号并打开页面。`,
          );
        }

        const sites = service.snapshot().sites;
        const explicitSiteId =
          typeof args["siteId"] === "string" && args["siteId"].trim()
            ? args["siteId"].trim()
            : undefined;
        let siteId: string;
        if (explicitSiteId) {
          if (!sites.some((site) => site.id === explicitSiteId)) {
            throw new Error(`站点不存在：${explicitSiteId}`);
          }
          siteId = explicitSiteId;
        } else {
          // Tabs carry the site they were opened for. A view has one home site,
          // so a mixed set has no honest answer — say so rather than pick one.
          const inferred = [
            ...new Set(
              picked
                .map((tab) => tab.siteId)
                .filter((id): id is string => typeof id === "string" && Boolean(id)),
            ),
          ];
          if (inferred.length === 0) {
            throw new Error("无法从这些标签页推断所属站点（都没有 siteId）。请显式传 siteId。");
          }
          if (inferred.length > 1) {
            throw new Error(
              `这些标签页来自多个站点：${inferred.join(", ")}。一个视图只能归属一个站点，请显式传 siteId。`,
            );
          }
          siteId = inferred[0]!;
          if (!sites.some((site) => site.id === siteId)) {
            throw new Error(`标签页所属站点不存在：${siteId}`);
          }
        }

        const requestedLayout =
          typeof args["layoutId"] === "string" && args["layoutId"].trim()
            ? args["layoutId"].trim()
            : undefined;
        // Two pages side by side is what "put these two together" means; three
        // or four fill a 2x2. Five or more cannot fit one grid — 2x2 is still
        // the best default, and the surplus pages are reported as off-stage
        // instead of being dropped silently.
        const layoutId = requestedLayout ?? (tabIds.length === 2 ? "2x1" : "2x2");
        if (!isEmbeddedLayout(layoutId)) {
          throw new Error(
            `不支持的布局：${layoutId}。可用：free / 1x1 / 2x1 / 1x2 / 2x2 / 3x1`,
          );
        }
        const slotCount = embeddedSlotCount(layoutId);

        const slotAssignments: Record<string, number> = {};
        picked.forEach((tab, index) => {
          if (index < slotCount) slotAssignments[tab.identityId!] = index;
        });
        if (!browser.openViewContainer) {
          throw new Error("这个版本的内置浏览器不支持把已经打开的标签页组合成视图。");
        }
        // Parsed before anything is written: a bad name or a conflicting
        // assignment fails here with the schema's message and no side effect.
        const view = service.saveView(
          viewDraftSchema.parse({
            siteId,
            name: String(args["name"] ?? ""),
            identityIds,
            layoutId,
            slotAssignments,
            paths: {},
          }),
        );

        let containerId: string;
        try {
          // A container, not `openView`: `openView` opens one tab per saved
          // member, and these pages are already open.
          containerId = await browser.openViewContainer(view.id);
        } catch (error) {
          // Nothing on the surface has moved yet; only the definition exists.
          service.deleteView(view.id);
          throw error;
        }

        // The definition is authoritative for the layout: if the service
        // normalized the id, the cells are sized from what it stored, not
        // from what was asked for.
        const placedLayoutId = view.layoutId;
        const placedSlotCount = embeddedSlotCount(placedLayoutId);

        // Where each page came from, so a failure halfway can put it back. The
        // saved slot of the old container is recorded too: moving a page back
        // would otherwise restore the view but lose the cell it sat in.
        const originalSlot = new Map<string, number>();
        for (const container of state.views ?? []) {
          container.slotTabs?.forEach((id, index) => {
            if (id) originalSlot.set(id, index);
          });
        }
        const placed: Array<{
          tabId: string;
          identityId: string;
          slotIndex: number | null;
        }> = [];
        const touched: Array<{ tabId: string; viewId?: string; slotIndex?: number }> = [];
        try {
          for (const [index, tab] of picked.entries()) {
            const rootId = tab.instanceId ?? tab.id;
            const priorSlot = tab.viewId ? originalSlot.get(rootId) : undefined;
            touched.push({
              tabId: tab.id,
              ...(tab.viewId ? { viewId: tab.viewId } : {}),
              ...(priorSlot === undefined ? {} : { slotIndex: priorSlot }),
            });
            if (index < placedSlotCount) {
              browser.pinTab(index, tab.id, containerId);
              placed.push({ tabId: tab.id, identityId: tab.identityId!, slotIndex: index });
            } else {
              browser.moveTab(tab.id, { kind: "view", viewId: containerId });
              placed.push({ tabId: tab.id, identityId: tab.identityId!, slotIndex: null });
            }
          }
        } catch (error) {
          // Best-effort rollback, in reverse order: put each page back in its
          // old container (and cell), then remove the definition. The empty
          // container may survive — there is no "remove container" primitive
          // that cannot also close pages — and an empty container holds
          // nothing. What must never survive is a definition that disagrees
          // with what is on screen.
          let restoreFailed = false;
          for (const item of [...touched].reverse()) {
            try {
              if (item.viewId) {
                browser.moveTab(item.tabId, { kind: "view", viewId: item.viewId });
                if (item.slotIndex !== undefined) {
                  browser.pinTab(item.slotIndex, item.tabId, item.viewId);
                }
              } else {
                browser.moveTab(item.tabId, { kind: "loose" });
              }
            } catch {
              restoreFailed = true;
            }
          }
          try {
            service.deleteView(view.id);
          } catch {
            restoreFailed = true;
          }
          const detail = (error as Error).message || "未知错误";
          throw new Error(
            `组合视图失败：${detail}。${
              restoreFailed
                ? "部分标签页可能仍停在新视图里，请用 list_browser_tabs 检查位置。"
                : "已回滚，标签页回到原来的位置。"
            }`,
          );
        }

        const note =
          picked.length > placedSlotCount
            ? `布局 ${placedLayoutId} 只有 ${placedSlotCount} 个格位：前 ${placedSlotCount} 个标签页在台上，` +
              `其余 ${picked.length - placedSlotCount} 个已加入视图但不上台。`
            : undefined;
        return {
          viewId: view.id,
          name: view.name,
          siteId: view.siteId,
          layoutId: placedLayoutId,
          slots: placed,
          ...(note ? { note } : {}),
        };
      },
    },
  ];
}
