// external 工具：自 server.ts 原样搬出，工厂签名统一为 (ctx: ToolContext) => ToolDefinition[]。
import { boolean, confirmProp, object, string } from "../schema-helpers";
import { projectState, projectTab } from "../settings-audit";
import type { ViewDraft } from "@shared/types";

import { type ToolContext, type ToolDefinition } from "../types";

import { layoutPresetDraftSchema, viewDraftSchema } from "@shared/schemas";

import { joinUrl } from "@core/util/url";

export function externalTools(ctx: ToolContext): ToolDefinition[] {
  const { embeddedIdentityStartUrl, findIdentity, findSite, findView, requireConfirm, service, surface, viewSummary, wantsExternal } = ctx;
  return [
    {
      name: "list_views",
      description: "列出视图。可按 siteId 过滤。返回 { views }。",
      kind: "read",
      inputSchema: object({ siteId: string("只看该站点的视图") }),
      run: (args) => {
        const siteId = args["siteId"];
        return {
          views: service
            .snapshot()
            .views.filter((view) => !siteId || view.siteId === siteId)
            .map(viewSummary),
        };
      },
    },
    {
      name: "list_layouts",
      description:
        "列出可用窗口布局：内置预设与用户自定义预设。free 与 1x1 等价（单页铺满），两个 id 在所有要 layoutId 的工具里都被接受；返回里只列 free。",
      kind: "read",
      inputSchema: object({}),
      run: () => {
        const snapshot = service.snapshot();
        return {
          builtin: [
            { id: "free", name: "Free / 单页铺满（等价于 1 × 1，两个 id 都接受）" },
            { id: "2x1", name: "2 × 1" },
            { id: "1x2", name: "1 × 2" },
            { id: "2x2", name: "2 × 2" },
            { id: "3x1", name: "3 × 1" },
          ],
          custom: snapshot.layoutPresets.map((preset) => ({
            id: preset.id,
            name: preset.name,
            slots: preset.slots,
          })),
        };
      },
    },
    {
      name: "list_browser_engines",
      description:
        "列出这台机器上可用的浏览器引擎。要选引擎的三处都从这里取 id：launch_external_browser 的 engineId、账号的 engineId（update_identity 可改）、以及设置项 defaultEngineId。status 为 ready 的才能用来启动，blocked 的看 blockReason。不指定引擎时自动选择。",
      kind: "read",
      inputSchema: object({}),
      run: () => {
        const snapshot = service.snapshot();
        return {
          engines: snapshot.engines.map((engine) => ({
            id: engine.id,
            brand: engine.brand,
            channel: engine.channel,
            ...(engine.version ? { version: engine.version } : {}),
            status: engine.status,
            ...(engine.blockReason ? { blockReason: engine.blockReason } : {}),
          })),
          // 探测尚未结束时列表还会变：说一声，免得调用方把「还没出现」当成「没有」。
          ...(snapshot.enginesReady ? {} : { note: "引擎还在探测中，稍后再查可能会多出几项" }),
        };
      },
    },
    {
      name: "create_view",
      description:
        "创建视图。identityIds 按启动顺序排列；layoutId 默认 2x2，可选 free/1x1/2x1/1x2/2x2/3x1 或自定义预设 id。",
      kind: "write",
      inputSchema: object(
        {
          siteId: string("所属站点 id"),
          name: string("视图名称"),
          identityIds: {
            type: "array",
            minItems: 1,
            items: { type: "string" },
            description: "成员账号 id，按启动顺序",
          },
          layoutId: string("布局 id，默认 2x2"),
          slotAssignments: {
            type: "object",
            description: "identityId → 槽位下标（从 0 开始）",
            additionalProperties: { type: "integer" },
          },
        },
        ["siteId", "name", "identityIds"],
      ),
      run: (args) => {
        const site = findSite(args["siteId"]);
        const draft: ViewDraft = viewDraftSchema.parse({
          siteId: site.id,
          name: args["name"],
          identityIds: args["identityIds"],
          layoutId: typeof args["layoutId"] === "string" ? args["layoutId"] : "2x2",
          slotAssignments: args["slotAssignments"] ?? {},
          paths: {},
        });
        return viewSummary(service.saveView(draft));
      },
    },
    {
      name: "update_view",
      description:
        "修改视图：名称、成员、布局（layoutId）或槽位分配。只传需要改的字段。layoutId 可选 free（与 1x1 等价）/ 2x1 / 1x2 / 2x2 / 3x1 或自定义预设 id。",
      kind: "write",
      argumentAliases: { id: "viewId" },
      inputSchema: object(
        {
          viewId: string("视图 id"),
          name: string("新名称"),
          identityIds: { type: "array", items: { type: "string" }, description: "新成员列表" },
          layoutId: string("新布局 id"),
          slotAssignments: {
            type: "object",
            additionalProperties: { type: "integer" },
            description: "identityId → 槽位下标",
          },
        },
        ["viewId"],
      ),
      run: (args) => {
        const existing = findView(args["viewId"]);
        const draft: ViewDraft = {
          id: existing.id,
          siteId: existing.siteId,
          name: typeof args["name"] === "string" ? args["name"] : existing.name,
          identityIds: Array.isArray(args["identityIds"])
            ? (args["identityIds"] as string[])
            : existing.identityIds,
          layoutId: typeof args["layoutId"] === "string" ? args["layoutId"] : existing.layoutId,
          slotAssignments:
            typeof args["slotAssignments"] === "object" && args["slotAssignments"] !== null
              ? (args["slotAssignments"] as Record<string, number>)
              : existing.slotAssignments,
          paths: existing.paths,
        };
        return viewSummary(service.saveView(viewDraftSchema.parse(draft)));
      },
    },
    {
      name: "delete_view",
      description: "删除视图（不影响账号）。破坏性操作，必须传 confirm: true。",
      kind: "danger",
      argumentAliases: { id: "viewId" },
      inputSchema: object({ viewId: string("视图 id"), confirm: confirmProp() }, [
        "viewId",
        "confirm",
      ]),
      run: (args) => {
        requireConfirm(args);
        const view = findView(args["viewId"]);
        service.deleteView(view.id);
        return { ok: true, deleted: view.id };
      },
    },
    {
      name: "create_layout_preset",
      description:
        "保存自定义窗口布局。slots 使用相对坐标（0–1），例如 [{x:0,y:0,width:0.6,height:1},{x:0.6,y:0,width:0.4,height:1}]。",
      kind: "write",
      inputSchema: object(
        {
          name: string("布局名称"),
          slots: {
            type: "array",
            minItems: 1,
            items: object(
              {
                x: { type: "number", description: "左边界比例 0–1" },
                y: { type: "number", description: "上边界比例 0–1" },
                width: { type: "number", description: "宽度比例" },
                height: { type: "number", description: "高度比例" },
              },
              ["x", "y", "width", "height"],
            ),
          },
        },
        ["name", "slots"],
      ),
      run: (args) =>
        service.saveLayoutPreset(
          layoutPresetDraftSchema.parse({ name: args["name"], slots: args["slots"] }),
        ),
    },
    {
      name: "copy_view_to_site",
      description:
        "把一个视图复制到另一个站点。成员按用户名匹配：目标站点已有同名账号就直接使用，没有就新建一个凭据引用自该账号的账号（登录状态各自独立）。副本与原视图独立，不会实时同步。",
      kind: "write",
      inputSchema: object(
        {
          viewId: string("要复制的视图 id"),
          targetSiteId: string("目标站点 id"),
        },
        ["viewId", "targetSiteId"],
      ),
      run: (args) =>
        service.copyViewToSite(String(args["viewId"] ?? ""), String(args["targetSiteId"] ?? "")),
    },
    /*
     * 外部系统浏览器一族。
     *
     * 这里的窗口 AI 读不到也点不动——它存在是为了给人看，或确认页面在真实
     * 浏览器里表现一致。要操作页面用内置浏览器（open_browser_tab 那一族）。
     * 两者分成两族名字，而不是一个工具靠 external 开关在两种表面之间切换：
     * 开关切过去之后连返回的东西都变了（标签页 id 变成窗口 id），同一个工具
     * 两种性格，调用方只能靠记。
     */
    {
      name: "launch_external_browser",
      description:
        "在用户的系统浏览器（Chrome / Edge 等）里打开窗口：给人查看，或确认页面在真实浏览器环境里表现一致。AI 读不到也操作不了这些窗口——要操作页面请用内置浏览器（open_browser_tab）。三选一：identityId 为这个账号开一个窗口（这个账号自己的浏览器资料，登录状态与其它账号隔离，自动填充登录）；viewId 让视图的每个成员各开一个窗口，按视图布局摆放；都不传则开一个一次性干净窗口（不登录、关闭即删除），给 siteId 时打开该站点登录页。engineId 选浏览器引擎，省略用默认，可选值用 list_browser_engines 查。启动即返回，不等登录完成；返回每个窗口的 instanceId，用 stop_external_browser 关闭。",
      kind: "run",
      inputSchema: object({
        identityId: string("账号 id：为它开一个窗口"),
        viewId: string("视图 id：每个成员各开一个窗口"),
        siteId: string("只开干净窗口时用：打开该站点的登录页；省略则打开浏览器自己的起始页"),
        engineId: string("浏览器引擎 id，省略用默认；可用 list_browser_engines 查"),
      }),
      run: async (args) => {
        const text = (key: string): string =>
          typeof args[key] === "string" && args[key] ? args[key] : "";
        const identityId = text("identityId");
        const viewId = text("viewId");
        const siteId = text("siteId");
        // 三选一是三选一：siteId 只在开干净窗口时有意义。不拦的话它与另外两个
        // 同给时会被静默丢掉，窗口开了，调用方却以为打开的是自己点名的登录页。
        if ([identityId, viewId, siteId].filter(Boolean).length > 1) {
          throw new Error(
            "identityId、viewId、siteId 只能给一个：分别为这个账号开一个窗口、给视图的每个成员各开一个窗口，或开一个一次性干净窗口（给 siteId 时打开该站点登录页）",
          );
        }
        const engineId = text("engineId") || undefined;
        // 显式点名的引擎必须真的存在。核心层对一个找不到的 id 会退回默认引擎
        // ——对「账号上存的偏好」这是对的，引擎被卸载后还能开；对调用方刚写下
        // 的参数不是：写错一个字母，窗口就开在它没有选的浏览器里，返回里还看不出来。
        if (engineId) {
          const snapshot = service.snapshot();
          if (!snapshot.engines.some((item) => item.id === engineId)) {
            throw new Error(
              `浏览器引擎不存在：${engineId}（可用引擎用 list_browser_engines 查${
                snapshot.enginesReady ? "" : "；引擎列表还在探测中，可稍后重试"
              }）`,
            );
          }
        }
        if (viewId) {
          findView(viewId);
          const result = await service.launchView(viewId, engineId);
          // 每个成员是一个独立的窗口。把窗口 id 一并带回：不带的话调用方
          // 只能全部关闭，没法只关其中一个。
          const live = service.snapshot().instances;
          return {
            instances: result.identities.map((identity) => {
              const instance = live.find((item) => item.identityId === identity.id);
              return {
                instanceId: instance?.id,
                identityId: identity.id,
                name: identity.name,
                ...(instance ? { label: instance.label } : {}),
              };
            }),
          };
        }
        if (identityId) {
          const identity = findIdentity(identityId);
          const result = await service.launchIdentity(identity.id, undefined, engineId);
          return {
            instances: [
              {
                instanceId: result.instance.id,
                identityId: identity.id,
                name: identity.name,
                label: result.instance.label,
              },
            ],
          };
        }
        const result = await service.launchCleanSession(siteId || undefined, engineId);
        return {
          instances: [
            {
              instanceId: result.instance.id,
              label: result.instance.label,
              ...(result.instance.siteId ? { siteId: result.instance.siteId } : {}),
            },
          ],
        };
      },
    },
    {
      name: "stop_external_browser",
      description:
        "关闭一个外部系统浏览器窗口；instanceId 来自 launch_external_browser 的返回或 get_workspace_summary 的 running。内置浏览器的标签页不归它管：传标签页的 instanceId 不会关掉任何东西，返回 ok: false 并说明，关标签页用 close_browser_tab。窗口已经不在了同样返回 ok: false，不报错。",
      kind: "run",
      inputSchema: object({ instanceId: string("外部浏览器窗口 id") }, ["instanceId"]),
      run: async (args) => {
        const instanceId = String(args["instanceId"] ?? "");
        if (!service.snapshot().instances.some((item) => item.id === instanceId)) {
          // 不抛错：重复关闭不该算失败。但也不能回「已关闭」——这个 id 多半
          // 是内置标签页的 instanceId，两种情况调用方要能分辨。
          return {
            ok: false,
            instanceId,
            reason: "not-running",
            note: "没有这个外部浏览器窗口：它已经关了，或者这是内置浏览器标签页的 instanceId。关标签页请用 close_browser_tab。",
          };
        }
        await service.stopInstance(instanceId);
        return { ok: true, instanceId };
      },
    },
    {
      name: "stop_all_external_browsers",
      description:
        "关闭全部由 launch_external_browser 打开的外部系统浏览器窗口，返回关掉的数量。内置浏览器里的标签页不受影响，关它们用 close_browser_tab。",
      kind: "run",
      inputSchema: object({}),
      run: async () => {
        const stopped = service.snapshot().instances.length;
        await service.stopAll();
        return { ok: true, stopped };
      },
    },
    /*
     * 以下三个是兼容别名，不再对外广播。
     *
     * 它们曾经身兼两种表面：不传 external 开在内置浏览器，传了才开外部窗口。
     * 与 open_browser_view / open_browser_tab 重复的那一半已经由后者承担，
     * 外部的那一半并进了 launch_external_browser。旧调用保持可用：内置路径
     * 的行为原样保留（其中「打开账号起始页」是 open_browser_tab 没有的），
     * 外部路径转交给 launch_external_browser。
     */
    {
      name: "launch_view",
      description:
        "兼容别名：不传 external 等同 open_browser_view（内置浏览器），传 external: true 等同 launch_external_browser。",
      kind: "run",
      hidden: true,
      inputSchema: object(
        {
          viewId: string("视图 id"),
          external: boolean("true 时用外部系统浏览器打开；不传则在内置浏览器打开"),
          engineId: string("外部浏览器引擎 id；仅 external: true 时生效"),
        },
        ["viewId"],
      ),
      run: async (args) => {
        const viewId = String(args["viewId"] ?? "");
        if (!wantsExternal(args)) {
          // 与 open_browser_view 同一条内置入口，成员页创建期预静音。
          return projectState(await surface().openView(findView(viewId).id, { muted: true }));
        }
        const engineId =
          typeof args["engineId"] === "string" && args["engineId"] ? args["engineId"] : undefined;
        return ctx.runNamed("launch_external_browser", { viewId, ...(engineId ? { engineId } : {}) });
      },
    },
    {
      name: "launch_identity",
      description:
        "兼容别名：不传 external 时在内置浏览器打开该账号的起始页（等同 open_browser_tab 传 identityId，只是地址取账号起始页）；传 external: true 等同 launch_external_browser。",
      kind: "run",
      hidden: true,
      inputSchema: object(
        {
          identityId: string("账号 id"),
          external: boolean("true 时用外部系统浏览器打开；不传则在内置浏览器打开"),
          engineId: string("外部浏览器引擎 id；仅 external: true 时生效"),
        },
        ["identityId"],
      ),
      run: async (args) => {
        const identity = findIdentity(args["identityId"]);
        if (!wantsExternal(args)) {
          // 显式传 identityId 开内置标签页；宿主会落账号分区并安排自动填充。
          // 没有可用起始地址时省略 url，页面停在空白页但分区仍正确。
          const startUrl = embeddedIdentityStartUrl(identity);
          const created = await surface().createTab({
            ...(startUrl ? { url: startUrl } : {}),
            identityId: identity.id,
            siteId: identity.siteId,
            label: identity.name,
            ...(identity.color ? { color: identity.color } : {}),
            // AI 开的页面创建期预静音，与其他浏览器工具一致。
            muted: true,
          });
          // 与 open_browser_tab 同一返回形状：顶层 tabId 是调用方后续要传的值。
          const tab = projectTab(created);
          return { ...tab, tabId: tab.id };
        }
        const engineId =
          typeof args["engineId"] === "string" && args["engineId"] ? args["engineId"] : undefined;
        return ctx.runNamed("launch_external_browser", {
          identityId: identity.id,
          ...(engineId ? { engineId } : {}),
        });
      },
    },
    {
      name: "launch_clean_session",
      description:
        "兼容别名：不传 external 时在内置浏览器打开一次性干净窗口（等同 open_browser_tab 传 clean: true；给 siteId 则打开该站点登录页）；传 external: true 等同 launch_external_browser。",
      kind: "run",
      hidden: true,
      inputSchema: object({
        siteId: string("站点 id；省略则打开空白页"),
        external: boolean("true 时用外部系统浏览器打开；不传则在内置浏览器打开"),
        engineId: string("外部浏览器引擎 id；仅 external: true 时生效"),
      }),
      run: async (args) => {
        const siteId =
          typeof args["siteId"] === "string" && args["siteId"] ? args["siteId"] : undefined;
        if (!wantsExternal(args)) {
          // 不带 identityId 的 AI 页面在内置表面固定是一次性干净窗口
          // （宿主实现保证），页面地址与外部路径同一推导（站点登录页）。
          const site = siteId ? findSite(siteId) : undefined;
          const startUrl = site ? joinUrl(site.baseUrl, site.loginPath || "/") : undefined;
          const created = await surface().createTab({
            ...(startUrl ? { url: startUrl } : {}),
            ...(site ? { siteId: site.id } : {}),
            muted: true,
          });
          // 与 open_browser_tab 同一返回形状：顶层 tabId 是调用方后续要传的值。
          const tab = projectTab(created);
          return { ...tab, tabId: tab.id };
        }
        const engineId =
          typeof args["engineId"] === "string" && args["engineId"] ? args["engineId"] : undefined;
        return ctx.runNamed("launch_external_browser", {
          ...(siteId ? { siteId } : {}),
          ...(engineId ? { engineId } : {}),
        });
      },
    },
  ];
}
