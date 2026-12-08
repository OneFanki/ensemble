// bookmarks-flows 工具：自 server.ts 原样搬出，工厂签名统一为 (ctx: ToolContext) => ToolDefinition[]。
import { confirmProp, integer, object, parseFlowDraft, string } from "../schema-helpers";
import { FLOWS_LIST_MAX, bookmarkSummary, flowSummary } from "../settings-audit";

import { type ToolContext, type ToolDefinition } from "../types";

import {
  exportFlowToPlaywright,
  playwrightEnvVars,
  playwrightSpecFilename,
} from "@core/flows/playwright-export";
import { clampFlowTimeout, FLOW_ACTIONS, FLOW_TIMEOUT_DEFAULT_MS, FLOW_TIMEOUT_MAX_MS, resolveParams, WAIT_CONDITIONS } from "@shared/flows";

export function bookmarksFlowsTools(ctx: ToolContext): ToolDefinition[] {
  const { findSite, requireConfirm, service } = ctx;
  return [
    {
      name: "list_flows",
      description:
        "列出已保存的流程。可按 siteId 过滤。流程是一串可复用的操作步骤，属于某个站点；返回内容包含参数与步骤，便于判断能不能直接跑。步骤的超长值只保留前 200 字符（标注省略长度）；步骤多于 60 条时只返回前 60 条并标 stepsTruncated；流程多于 50 条时返回前 50 条并标 truncated。运行 run_flow 用的是保存的完整定义，不受这里的预览截断影响。",
      kind: "read",
      inputSchema: object({ siteId: string("只看该站点的流程") }),
      run: (args) => {
        const siteId = args["siteId"];
        const all = service.snapshot().flows.filter((flow) => !siteId || flow.siteId === siteId);
        return {
          flows: all.slice(0, FLOWS_LIST_MAX).map(flowSummary),
          total: all.length,
          ...(all.length > FLOWS_LIST_MAX ? { truncated: true } : {}),
        };
      },
    },
    {
      name: "save_flow",
      description:
        "保存一个流程：一串在某个站点里可重复执行的步骤。动作按用途分组：导航（navigate 打开地址 / back 后退 / forward 前进 / reload 刷新，可清缓存）、交互（click 点击 / fill 整段填写 / type 逐字输入可提交 / select 选下拉 / press 按键含组合键 / hover 悬停 / scroll 滚动 / check 勾选 / drag 拖拽 / setFiles 上传文件 / dialog 应答弹窗）、读取（read 取文字或值 / readAttr 取属性 / readConsole 读控制台与页面错误（读完清空）/ readRequests 读已收集的请求（只读不空）/ snapshot 语义快照 / screenshot 截图 / evaluate 页面内 JS）、编排（wait 等条件 / login 填账号密码 / script 用 JS 做循环与条件，只能调动作原语）、环境（viewport 固定分辨率 / device 设备预设 / emulation 时区·媒体·离线·地理）、cdp（原始协议命令，逃生口：只允许只作用于当前页面的那一档）。能用上面任一动作表达时不要用 cdp——它绕开命中回读与弹窗处理。定位用 label 或 text，selector 只作兜底，nth 取第几个。值里可用 {{参数名}} 引用参数（script 本体除外），read 家族的结果可给后续步骤用。保存时校验，错误信息点名第几步缺什么。",
      kind: "write",
      // 工具参数统一用带对象名的 id（flowId / bookmarkId / identityId / viewId /
      // siteId）：调用方手里同时有几种 id，裸 `id` 传错了对象只能得到一句
      // 「不存在」。`id` 作为别名保留，旧调用照常可用。
      argumentAliases: { id: "flowId" },
      inputSchema: object(
        {
          flowId: string("流程 id；省略表示新建，传已有 id 表示修改"),
          siteId: string("流程所属站点 id"),
          name: string("流程名称，例如「创建租户」"),
          description: string("这个流程做什么、什么时候用"),
          params: {
            type: "array",
            description: "运行时填写的参数",
            items: object(
              {
                name: string("变量名，步骤里用 {{这个}} 引用"),
                label: string("显示给人看的名字"),
                required: { type: "boolean", description: "运行时必须填" },
                secret: { type: "boolean", description: "密码类参数，审计日志会打码" },
                default: string("默认值"),
                description: string("参数说明"),
              },
              ["name", "label"],
            ),
          },
          steps: {
            type: "array",
            description: "按顺序执行的步骤",
            items: object({
              // 与 zod 层同一个来源：FLOW_ACTIONS 派生，加步骤类型不会漏这里。
              action: {
                type: "string",
                enum: [...FLOW_ACTIONS],
              },
              label: string("字段旁的标签文字"),
              text: string("按钮上的文字"),
              selector: string("CSS 选择器（兜底）"),
              role: string("ARIA role"),
              exact: { type: "boolean", description: "文字必须完全相等" },
              nth: integer(
                "元素匹配多个时取第几个（0 起，负数从尾数）。流程不复用跨步骤句柄，需要「第二个同名按钮」时用它",
              ),
              note: string("这一步在做什么，写给人看"),
              value: string(
                "文本载荷，含义随 action：fill / type 的输入内容、setFiles 的文件绝对路径（一行一个）、dialog 的 prompt 内容、evaluate 的页面内 JS 表达式、readAttr 的属性名（逗号分隔）、readRequests 的 URL 过滤（子串）、device 的预设名（留空表示清除）、emulation 的环境 JSON、script 的脚本本体。可用 {{参数}} 引用参数（script 本体除外，它直接读 vars 与 params）",
              ),
              url: string(
                "navigate 的地址。绝对 http(s) 地址原样；以 / 开头时按站点根路径拼接（站点 baseUrl 带路径前缀时不会丢失，例如站点是 …/app 则 /list 落在 …/app/list）；其余相对段按 URL 常规解析，支持 ../ 上溯",
              ),
              option: string("select 要选的选项文字"),
              key: string(
                "press 的按键：单个按键用 Enter / Escape / Tab / Backspace / Delete / ArrowUp / ArrowDown / ArrowLeft / ArrowRight / 空格；组合键写成 Control+a、Control+Shift+s（修饰键 Alt / Control / Shift / Meta，别名 ctrl / cmd / option，放在前面，主键写在最后）",
              ),
              condition: {
                type: "string",
                enum: [...WAIT_CONDITIONS],
                description: "wait 等什么",
              },
              expect: string("wait 要比对的文字（text / url / value / response）"),
              status: integer("wait response 要求的状态码；给了就精确匹配"),
              timeoutMs: integer("wait 最多等多久，默认 5000；evaluate / script 是整段的预算"),
              optional: { type: "boolean", description: "等待超时也继续" },
              as: string(
                "结果存到的变量名：read / readAttr / readConsole / readRequests / snapshot / screenshot（落盘路径）/ evaluate / script",
              ),
              deltaX: integer("scroll 的横向滚轮像素，正数向右"),
              deltaY: integer("scroll 的纵向滚轮像素，正数向下"),
              checked: { type: "boolean", description: "check 的目标状态；省略表示勾选，false 表示取消" },
              fromSelector: string("drag 起点的 CSS 选择器"),
              fromText: string("drag 起点元素上的文字"),
              toSelector: string("drag 终点的 CSS 选择器"),
              toText: string("drag 终点元素上的文字"),
              accept: {
                type: "boolean",
                description:
                  "dialog 必填：true 点确定，false 点取消。没有默认值——对一个 confirm 来说省略就是「确定」",
              },
              ignoreCache: { type: "boolean", description: "reload 时绕过 HTTP 缓存（Ctrl+Shift+R）" },
              width: integer("viewport 的目标宽度（CSS 像素，320–3840）"),
              height: integer("viewport 的目标高度（CSS 像素，320–2160）"),
              submit: { type: "boolean", description: "type 输入完按回车" },
              method: string("cdp 步骤的 CDP 命令名，例如 DOM.setFileInputFiles"),
              params: {
                type: "object",
                description: "cdp 步骤要传给协议命令的参数，原样透传",
              },
            }),
          },
        },
        ["siteId", "name", "steps"],
      ),
      run: (args) => {
        // 流程的数据模型里这个字段叫 `id`，映射发生在工具边界上。
        const { flowId, ...draft } = args;
        return flowSummary(
          service.saveFlow(parseFlowDraft(flowId ? { ...draft, id: flowId } : draft)),
        );
      },
    },
    {
      name: "delete_flow",
      description: "删除一个流程。只删步骤，不影响站点和账号。破坏性操作，必须传 confirm: true。",
      kind: "danger",
      argumentAliases: { id: "flowId" },
      inputSchema: object({ flowId: string("流程 id"), confirm: confirmProp() }, [
        "flowId",
        "confirm",
      ]),
      run: (args) => {
        requireConfirm(args);
        const flowId = String(args["flowId"] ?? "");
        service.deleteFlow(flowId);
        return { ok: true, deleted: flowId };
      },
    },
    {
      name: "export_flow_playwright",
      description:
        "把已保存的流程导出为可直接在标准 Playwright Test 中运行的 .spec.ts 脚本源码。不包含任何明文密码，敏感参数与登录步骤统一改为读取环境变量，可直接落盘进仓库或 CI 执行。",
      kind: "read",
      argumentAliases: { id: "flowId" },
      inputSchema: object({ flowId: string("流程 id") }, ["flowId"]),
      run: (args) => {
        const flowId = String(args["flowId"] ?? "");
        const flow = service.snapshot().flows.find((item) => item.id === flowId);
        if (!flow) throw new Error(`流程不存在：${flowId}`);
        const site = service.findSite(flow.siteId);
        const code = exportFlowToPlaywright(flow, {
          ...(site ? { baseUrl: site.baseUrl, siteName: site.name } : {}),
        });
        return {
          flowId: flow.id,
          flowName: flow.name,
          suggestedFilename: playwrightSpecFilename(flow.name),
          code,
          envVars: playwrightEnvVars(flow),
        };
      },
    },
    {
      name: "list_bookmarks",
      description:
        "列出新标签页上的书签和书签文件夹（多层目录）。书签只有名字和地址，没有站点、没有账号，也不带登录状态——点开用的是默认身份里已有的登录。图标内容不回传，只有 hasFavicon 标记是否存在。",
      kind: "read",
      inputSchema: object({}),
      run: () => {
        const snapshot = service.snapshot();
        return {
          bookmarks: snapshot.bookmarks.map(bookmarkSummary),
          folders: snapshot.bookmarkFolders,
        };
      },
    },
    {
      name: "save_bookmark",
      description:
        "收藏一个地址，或给已有书签改名、改地址。地址只接受 http(s)，省略协议时按 https 处理。书签与站点无关，不需要先建站点。folderId 从 list_bookmarks 的 folders 里取，省略则不分类。url 是必填：给已有书签改名时也要带上它当前的地址。",
      kind: "write",
      argumentAliases: { id: "bookmarkId" },
      inputSchema: object(
        {
          bookmarkId: string("书签 id；省略表示新建，传已有 id 表示改名或改地址"),
          name: string("显示名称；省略时用域名"),
          url: string("要打开的地址；必填——改名时也要带上书签当前的地址"),
          folderId: string("目标文件夹 id；省略表示不分类"),
        },
        ["url"],
      ),
      run: (args) =>
        bookmarkSummary(
          service.saveBookmark({
            ...(typeof args["bookmarkId"] === "string" && args["bookmarkId"]
              ? { id: args["bookmarkId"] }
              : {}),
            name: typeof args["name"] === "string" ? args["name"] : "",
            url: String(args["url"] ?? ""),
            ...(typeof args["folderId"] === "string" && args["folderId"]
              ? { folderId: args["folderId"] }
              : {}),
          }),
        ),
    },
    {
      name: "delete_bookmark",
      description:
        "删除一个书签。只删这一条，不影响站点、账号和打开的页面。破坏性操作，必须传 confirm: true。",
      kind: "danger",
      argumentAliases: { id: "bookmarkId" },
      inputSchema: object({ bookmarkId: string("书签 id"), confirm: confirmProp() }, [
        "bookmarkId",
        "confirm",
      ]),
      run: (args) => {
        requireConfirm(args);
        const bookmarkId = String(args["bookmarkId"] ?? "");
        service.deleteBookmark(bookmarkId);
        return { ok: true, deleted: bookmarkId };
      },
    },
    {
      name: "run_flow",
      description:
        "运行一个已保存的流程。给了 tabId 就在那个页面里跑；否则新开一个标签页（默认用该站点第一个账号，登录表单会自动填充），返回这个标签页 id，让你能看到它在做什么。params 填流程声明的参数。某一步失败会停在那一步并说明原因，不会带着半填的表单继续。script 步骤在沙箱里编排动作原语，整段受 timeoutMs 预算约束，超时报「脚本超时」。",
      kind: "run",
      argumentAliases: { id: "flowId" },
      inputSchema: object(
        {
          flowId: string("流程 id"),
          tabId: string("在哪个标签页里跑；省略表示新开一个"),
          identityId: string("新开标签页时用哪个账号；省略表示该站点第一个账号"),
          params: {
            type: "object",
            description: "参数值，键是流程声明的参数名",
            additionalProperties: { type: "string" },
          },
          timeoutMs: integer(
            `整趟流程最多等多久（毫秒），默认 ${FLOW_TIMEOUT_DEFAULT_MS}，最大 ${FLOW_TIMEOUT_MAX_MS}。慢操作（大文件上传、批量导入）要显式给大一点：超时只是不再等待，页面上的操作可能仍在继续`,
          ),
        },
        ["flowId"],
      ),
      // Without a tabId the run opens its own identity tab, which the gate
      // has nothing to protect; only a run aimed at an existing page can land
      // in the user's daily profile.
      inputTarget: (args) =>
        typeof args["tabId"] === "string" && args["tabId"] ? args["tabId"] : undefined,
      run: async (args) => {
        const flowId = String(args["flowId"] ?? "");
        const flow = service.snapshot().flows.find((item) => item.id === flowId);
        if (!flow) throw new Error(`流程不存在：${flowId}`);
        const site = service.findSite(flow.siteId);
        if (!site) throw new Error("流程所属站点不存在");
        const raw = args["params"];
        const provided =
          typeof raw === "object" && raw !== null
            ? Object.fromEntries(
                Object.entries(raw as Record<string, unknown>).map(([key, value]) => [
                  key,
                  String(value ?? ""),
                ]),
              )
            : {};
        const { values } = resolveParams(flow.params, provided);

        let tabId = typeof args["tabId"] === "string" ? args["tabId"] : "";
        let identityId = typeof args["identityId"] === "string" ? args["identityId"] : "";
        if (!ctx.createFlowTab) throw new Error("流程运行不可用");
        if (!tabId) {
          const opened = await ctx.createFlowTab(flow, identityId);
          tabId = opened.tabId;
          identityId = opened.identityId ?? identityId;
        }
        // `surface()` is defined in the browser-tool block below; this tool sits
        // with the workspace tools, so it reaches for the injected surface
        // directly instead of relying on ordering.
        const embeddedSurface = ctx.embedded;
        if (!embeddedSurface) throw new Error("内置浏览器不可用，请先打开内置浏览器页面");
        // A flow that opened its own page had no tab id when the dispatch-level
        // mute ran; mute it now, before the first step can make noise. Only a
        // page making sound right now is muted, and the mute is lifted when
        // the flow ends — a silent page is left exactly as it was.
        embeddedSurface.muteForAi?.(tabId);
        let run: Awaited<ReturnType<typeof embeddedSurface.runFlow>>;
        try {
          run = await embeddedSurface.runFlow(tabId, flow.steps, {
            baseUrl: site.baseUrl,
            vars: values,
            // The caller's budget, clamped. It used to be a hardcoded two
            // minutes here, which made every slow flow fail while the work it
            // started carried on in the background.
            timeoutMs: clampFlowTimeout(args["timeoutMs"]),
          });
        } finally {
          embeddedSurface.restoreAfterAi?.(tabId);
        }
        return {
          flowId: flow.id,
          tabId,
          ...(identityId ? { identityId } : {}),
          run,
        };
      },
    },
  ];
}
