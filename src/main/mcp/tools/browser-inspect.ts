// browser-inspect 工具：自 server.ts 原样搬出，工厂签名统一为 (ctx: ToolContext) => ToolDefinition[]。
import { boolean, findLocatorFrom, handleProps, integer, object, string, tabIdProp, targetFrom, targetProps, withTextShorthand } from "../schema-helpers";

import { type ToolContext, type ToolDefinition } from "../types";

import { isDeadlineError } from "@shared/async";

export function browserInspectTools(ctx: ToolContext): ToolDefinition[] {
  const { surface, tabId } = ctx;
  return [
    {
      name: "read_browser_page",
      description:
        "读取标签页当前渲染出来的内容：可见元素的角色 role、可访问名称 name、稳定选择器 selector、位置，以及页面地址和标题。隐藏元素不包含在内，所以这就是「这个账号实际能看到什么」。拿到这份快照后这样定位元素：表单控件的 field 是它旁边那行标签文字，回传给其他工具的 label；按钮、链接等的 name 回传给 text；最稳的是把 selector 原样回传；同名元素并列时加 role 或 nth 区分。读取前会先探测页面自己的事件循环（页内定时器是否还在跑）：循环已停摆（常见于页面脚本把主线程卡死）时调用报错并说明原因——这种页面读到的只是旧状态，无法继续驱动，建议关闭标签页重开。",
      kind: "read",
      inputSchema: object({
        tabId: tabIdProp(),
        maxNodes: integer("最多返回多少个元素，默认 400"),
      }),
      pageTarget: (args) => tabId(args),
      run: (args) => {
        const max = Number(args["maxNodes"]);
        return surface().snapshotDom(tabId(args), {
          ...(Number.isFinite(max) && max > 0 ? { maxNodes: Math.trunc(max) } : {}),
        });
      },
    },
    {
      name: "read_browser_console",
      description:
        "读取页面自己记下的报错、console 输出和网络请求，读完即清空——回答的是「上次读取之后发生了什么」。排查「点了保存却没反应」时先用它：能看到前端异常和失败的 fetch / XHR。宿主自身的开发警告（如 Electron 的安全提示）默认不收录，includeHost=true 才一并返回。看不到跨域 iframe 的请求，也看不到浏览器自身的警告。",
      kind: "read",
      inputSchema: object({
        tabId: tabIdProp(),
        includeHost: boolean("是否包含宿主自身的开发警告；默认排除"),
      }),
      pageTarget: (args) => tabId(args),
      run: (args) => {
        const read = surface().readPageActivity;
        if (!read) throw new Error("当前浏览器表面不支持读取控制台");
        return read.call(surface(), tabId(args), {
          includeHost: args["includeHost"] === true,
        });
      },
    },
    {
      name: "read_browser_requests",
      description:
        "读取该标签页已收集的 fetch / XHR 请求（地址、方法、状态码、耗时），只读不清空：同一批数据之后 read_browser_console 仍能读到。可按 url（子串）、method、status 过滤，limit 控制最多返回多少条。还带上 inflight（已发出还没回来的请求），所以「页面调了接口但还没回来」不会被读成安静。只看页面自己的 JavaScript 能看到的请求，跨域 iframe 与页面脚本启动前就完成的资源加载不在其中。",
      kind: "read",
      inputSchema: object({
        tabId: tabIdProp(),
        url: string("按 URL 子串过滤，不区分大小写"),
        method: string("按 HTTP 方法过滤，如 GET / POST"),
        status: integer("按状态码精确过滤，如 200"),
        limit: integer("最多返回多少条；超出时保留最新的"),
      }),
      pageTarget: (args) => tabId(args),
      run: (args) => {
        const read = surface().readRequests;
        if (!read) throw new Error("当前浏览器表面不支持读取请求");
        const status = Number(args["status"]);
        const limit = Number(args["limit"]);
        return read.call(surface(), tabId(args), {
          ...(typeof args["url"] === "string" && args["url"] ? { url: args["url"] } : {}),
          ...(typeof args["method"] === "string" && args["method"]
            ? { method: args["method"] }
            : {}),
          ...(Number.isFinite(status) ? { status: Math.trunc(status) } : {}),
          ...(Number.isFinite(limit) && limit > 0 ? { limit: Math.trunc(limit) } : {}),
        });
      },
    },
    {
      name: "measure_browser_performance",
      description:
        "测量页面当前的实际开销，回答「这个页面卡不卡」。指标与 Chrome 性能监视器同源。返回双口径：顶层 metrics/samples/from/to 是本次观察区间（durationMs）内的统计——负载被区间外的空闲稀释之前先看这里；recent.metrics 是缓冲区全窗口（默认约 20 秒）的统计，用来看趋势。每项给出均值、峰值与峰值时刻、最新值、样本数。默认观察 1 秒。采样在 AI 活动期间及结束后 15 秒内持续，之外没有数据。`cpu` 只算渲染主线程，`otherThreads` 是同一进程其余线程（worker、光栅、合成）——主线程看着闲却卡，看这一项。`script` / `styleTime` / `layoutTime` 把耗时拆成脚本、样式、排版的占比；`layouts` / `styleRecalcs` 是每秒次数。cpu 均值高＝持续重负载，峰值高但均值低＝某一下卡顿。samples 为 0 表示这段窗口还没有可用读数（刚开始采样，第一点无法差分），不是页面空闲。逐点数据用 read_browser_performance。",
      kind: "read",
      inputSchema: object({
        tabId: tabIdProp(),
        durationMs: integer("观察时长，默认 1000，范围 200–10000"),
      }),
      pageTarget: (args) => tabId(args),
      run: (args) => {
        const measure = surface().measurePerformance;
        if (!measure) throw new Error("当前浏览器表面不支持性能测量");
        const requested = Number(args["durationMs"]);
        const durationMs = Number.isFinite(requested)
          ? Math.min(10_000, Math.max(200, Math.trunc(requested)))
          : 1_000;
        return measure.call(surface(), tabId(args), { durationMs, idleMs: 15_000 });
      },
    },
    {
      name: "read_browser_performance",
      description:
        "读取这一页的逐点性能数据（缓冲区内的全部采样），用于自己算任意统计量或看趋势。采样在 AI 活动（任何作用于该页的工具调用）期间及结束后 15 秒内持续累积，缓冲区保留最近 20 秒、每 200ms 一个点；更早的时间段与无人活动的空档没有数据，历史不会无限回溯。只要汇总（均值、峰值、峰值时刻）用 measure_browser_performance，它还带本次观察区间与全窗口两个口径。",
      kind: "read",
      inputSchema: object({ tabId: tabIdProp() }),
      pageTarget: (args) => tabId(args),
      run: (args) => {
        const read = surface().readPerfHistory;
        if (!read) throw new Error("当前浏览器表面不支持读取性能数据");
        return read.call(surface(), tabId(args));
      },
    },
    {
      name: "read_browser_threads",
      description:
        "读取这一页各条线程的 CPU 占用，用来看「主线程不忙但页面卡」是谁在烧。需要先开始采集：传 durationMs 就采集这么久再返回，传 stop: true 停止并释放。不传则读已有快照。首次采集约需 3 秒出一个窗口。返回按进程分组（渲染 / Worker / GPU / 浏览器）的线程列表，每项含 Chromium 线程名（如 CrRendererMain、DedicatedWorker thread）、占用百分比、峰值与历史点。只覆盖这一页所在的进程组，不含其他标签页。",
      kind: "read",
      inputSchema: object({
        tabId: tabIdProp(),
        durationMs: integer("采集时长；省略则只读已有快照"),
        stop: boolean("停止采集并释放"),
      }),
      pageTarget: (args) => tabId(args),
      run: async (args) => {
        const host = surface();
        if (!host.setThreadSampling || !host.threadSnapshot) {
          throw new Error("当前浏览器表面不支持线程采样");
        }
        const id = tabId(args);
        if (args["stop"] === true) {
          host.setThreadSampling(id, false, { owner: "ai" });
          return { stopped: true };
        }
        if (args["durationMs"] !== undefined) {
          host.setThreadSampling(id, true, { owner: "ai" });
          const requested = Number(args["durationMs"]);
          const waitMs = Number.isFinite(requested)
            ? Math.min(15_000, Math.max(1_000, Math.trunc(requested)))
            : 3_000;
          await new Promise((resolve) => setTimeout(resolve, waitMs));
        }
        return host.threadSnapshot(id);
      },
    },
    {
      name: "check_browser_element_visible",
      description:
        "检查一个元素是否存在、是否可见。用于权限断言：同一个 label 在不同账号的标签页里应该有不同的可见性。可以给 selector，也可以给 label / text / role。也可以传 handle 复用 find_browser_element 的句柄（与定位字段二选一，可配 nth）：页面重渲染后句柄仍指向同一逻辑元素；句柄指向的元素已被移出 DOM 时会报找不到，此时改用 selector 检查（找不到会返回 exists: false）。",
      kind: "read",
      inputSchema: object({
        tabId: tabIdProp(),
        ...targetProps({ text: string("按钮或链接上的文字") }),
        ...handleProps(),
      }),
      pageTarget: (args) => tabId(args),
      run: (args) => {
        const target = targetFrom(args, { withText: true });
        return surface().visibility(tabId(args), target);
      },
    },
    {
      name: "find_browser_element",
      description:
        "按定位条件查找元素并返回可复用的句柄。定位给 selector / label / text / role 之一；可收窄：hasText / hasNotText（元素自身文本包含 / 不包含）、visible（只留可见 / 只留不可见）、nth（第几个，负数从尾数）。text / role 只匹配可交互元素与有自身文字的可见元素。返回 handleId、总数 count 与全部匹配预览。接受 handle 的工具：click_browser_element、hover_browser_element、type_browser_text、set_browser_checkbox、read_browser_element、check_browser_element_visible、wait_browser_condition——其余（滚动、上传、截图）不接受。页面重渲染后句柄仍指向同一元素。匹配多个且无法归属时报「匹配 N 个」。timeoutMs 内无匹配即报错（默认 5000）。",
      kind: "read",
      inputSchema: object({
        tabId: tabIdProp(),
        ...targetProps({ text: string("元素上的文字，例如「删除」") }),
        hasText: string("收窄：元素自身文本包含该子串"),
        hasNotText: string("收窄：元素自身文本不包含该子串"),
        visible: { type: "boolean", description: "收窄：true 只留可见元素，false 只留不可见元素" },
        nth: integer("收窄：匹配多个时取第几个（0 起，负数从尾数，-1 是最后一个）"),
        timeoutMs: integer("等待第一个匹配出现的毫秒数，默认 5000，上限 60000"),
      }),
      pageTarget: (args) => tabId(args),
      run: (args) => {
        const locator = findLocatorFrom(args);
        const raw = args["timeoutMs"];
        const timeoutMs =
          typeof raw === "number" && Number.isFinite(raw) ? Math.trunc(raw) : undefined;
        return surface().findElements(tabId(args), locator, {
          ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        });
      },
    },
    {
      name: "read_browser_dialog",
      description:
        "读当前挡在页面上的 JavaScript 弹窗（alert / confirm / prompt / beforeunload）。alert / confirm 打开期间页面是阻塞的：点击、截图全部不返回，所以「点了没反应」在这时就是有弹窗，而不是页面坏了。这个工具从主进程的事件记录回答，不走页面脚本，因此在弹窗打开时仍然可用。返回值里的 pageBlocked 区分两种状态：true 是真弹窗（页面阻塞，先答弹窗再继续）；false 是 beforeunload 拦截（页面还在原地且可继续操作，只是缺一个去留决定）。没有弹窗时返回 dialog: null。",
      kind: "read",
      inputSchema: object({ tabId: tabIdProp() }),
      run: (args) => surface().dialogStatus(tabId(args)),
    },
    {
      name: "read_browser_element",
      description:
        "读一个元素的全部已知信息：角色、可访问名称、文字、稳定选择器、位置、是否可见/可用/聚焦，以及 value、aria-*、data-*、type、name、href 这些能据以决策的属性（密码框的 value 不回传，只给 inputType 与 secret: true）。用于「这个按钮现在是不是禁用」「这个链接指向哪」「这个输入框里是什么」这类问题——比 read_browser_page 精确，比 evaluate_browser_page 稳定（不用写 DOM 代码，页面改结构后断言不会失效）。也可以传 handle 复用 find_browser_element 的句柄（与定位字段二选一，可配 nth）：页面重渲染后句柄仍指向同一逻辑元素。找不到元素会报错，并说明是选择器无效还是真的不存在。",
      kind: "read",
      inputSchema: object({
        tabId: tabIdProp(),
        ...targetProps({ text: string("元素上的文字") }),
        ...handleProps(),
      }),
      pageTarget: (args) => tabId(args),
      run: (args) => {
        const target = targetFrom(args, { withText: true });
        return surface().elementInfo(tabId(args), target);
      },
    },
    {
      name: "read_browser_attribute",
      description:
        "读元素的属性，或者（不给 names 时）读它的文字/当前值。names 传属性名数组，例如 [\"href\", \"aria-disabled\"]，一次可以读多个；属性不存在时返回 null，与「元素不存在」区分开——后者会报错。不给 names 时：输入框返回 value，其他元素返回可见文字；密码框只返回 secret: true，不回传内容。元素用 selector / label / text / role 定位。这是轮询某个状态变化最便宜的方式（比 read_browser_element 少传很多字段）。",
      kind: "read",
      inputSchema: object({
        tabId: tabIdProp(),
        ...targetProps({ text: string("元素上的文字") }),
        names: {
          type: "array",
          items: { type: "string" },
          description: "要读的属性名；省略则读文字或当前值",
        },
      }),
      pageTarget: (args) => tabId(args),
      run: (args) => {
        const target = targetFrom(args, { withText: true });
        const names = Array.isArray(args["names"])
          ? (args["names"] as unknown[]).filter((item): item is string => typeof item === "string")
          : undefined;
        return surface().attributes(tabId(args), target, names);
      },
    },
    {
      name: "wait_browser_condition",
      description:
        "在页面里等一个条件成立，最多等到 timeoutMs。条件：visible（元素出现且可见）、hidden（元素消失或被隐藏）、text（页面出现这段文字）、url（地址包含这段文字）、value（输入框的值变成这段文字）、network-idle（页面的 fetch / XHR 全部结束且安静了 quietMs）、load（document.readyState 变为 complete）、response（已收集的请求里出现 URL 含 expect 的响应，可配 status；只读不清空）。要比对的文字传 expect。visible / hidden 用 selector / label / elementText / role 定位（text 是 elementText 的简写），也可传 handle 复用句柄；value 用它们定位输入框。轮询在页面内完成，一次调用即可，不要自己 sleep 再 read。network-idle 与 response 看不到跨域 iframe，也管不了长轮询——那种页面改等具体元素。超时看 timedOutAt：page 表示条件确实没满足，bridge 表示页面没按时答复（被节流或卡住），后者重试通常无效。",
      kind: "read",
      inputSchema: object(
        {
          tabId: tabIdProp(),
          condition: {
            type: "string",
            enum: ["visible", "hidden", "text", "url", "value", "network-idle", "load", "response"],
            description: "要等的条件",
          },
          selector: string("CSS 选择器；可用 label / elementText / role 代替"),
          label: string("元素旁的标签文字"),
          elementText: string("元素上的文字，用来定位要等 visible / hidden / value 的那个元素"),
          role: { type: "string", description: "ARIA role，用于收窄候选元素" },
          exact: { type: "boolean", description: "要求文字完全相等" },
          ...handleProps(),
          expect: string("text / url / value / response 条件要比对的文字（response 时是 URL 子串）"),
          text: string(
            "简写：等 text / url / value / response 时等同 expect；等 visible / hidden 时等同 elementText",
          ),
          timeoutMs: integer("最多等多久，默认 5000 毫秒，上限 60000"),
          quietMs: integer("network-idle 专用：需要连续安静多久，默认 500 毫秒"),
          status: integer("response 专用：要求响应的状态码精确等于这个值"),
        },
        ["condition"],
      ),
      pageTarget: (args) => tabId(args),
      run: (args) => {
        const condition = String(args["condition"] ?? "");
        if (
          !["visible", "hidden", "text", "url", "value", "network-idle", "load", "response"].includes(
            condition,
          )
        ) {
          throw new Error(
            "condition 必须是 visible / hidden / text / url / value / network-idle / load / response 之一",
          );
        }
        const needsTarget =
          condition === "visible" || condition === "hidden" || condition === "value";
        /*
         * `text` 指什么跟着条件走：等元素出现/消失时，它是定位元素用的文字；
         * 其余条件下它是要比对的值。value 两样都要——元素由 selector / label /
         * elementText / role 定位，所以它的 text 归到「要比对的值」。
         */
        const raw = withTextShorthand(
          args,
          needsTarget && condition !== "value" ? "elementText" : "expect",
        );
        const target = needsTarget ? targetFrom(raw, { withText: false }) : undefined;
        const expect = typeof raw["expect"] === "string" ? raw["expect"] : "";
        // Only the DOM conditions and `response` need a value to compare
        // against; idle and load are states, and requiring a needle there
        // would be a trap.
        if (condition !== "network-idle" && condition !== "load" && !needsTarget && !expect) {
          throw new Error(`${condition} 条件需要 expect（或简写 text）给出要比对的文字`);
        }
        const timeout = Number(args["timeoutMs"]);
        const quiet = Number(args["quietMs"]);
        const status = Number(args["status"]);
        return surface().wait(tabId(args), {
          condition: condition as
            | "visible"
            | "hidden"
            | "text"
            | "url"
            | "value"
            | "network-idle"
            | "load"
            | "response",
          ...(target ? { target } : {}),
          ...(expect ? { text: expect } : {}),
          ...(Number.isFinite(quiet) && quiet >= 0 ? { quietMs: Math.trunc(quiet) } : {}),
          ...(Number.isFinite(status) ? { status: Math.trunc(status) } : {}),
          timeoutMs:
            Number.isFinite(timeout) && timeout > 0
              ? Math.min(Math.trunc(timeout), 60_000)
              : 5_000,
        });
      },
    },
    {
      name: "screenshot_browser_tab",
      description:
        "给标签页截图。默认写入磁盘并返回路径（文件仍在，人可以直接打开）。inline: true 时额外把图像本身随结果返回，供无法读取本机路径的客户端直接看；图像会占用较多上下文，只在需要看画面时开。给 selector / label / elementText（简写 text）/ role 时只截那个元素——截图会自动裁到元素范围，元素在视口外会先报错而不是给你一张整页图。窗口最小化时也能拿到画面；完全隐藏的窗口不行。timeoutMs 是等画面的上限（默认 15000，最大 60000）：拿不到画面时返回 page-busy 而不是一张假图——页面可能正忙、被节流或完全不显示，也可能是它还没绘制过，此时 timedOut 为 false 并说明原因。",
      // 截图不碰工作区也不动页面，是和读页面同一类的观察；归 run 会让一个
      // 只开了读取权限的调用方读得到文字、却看不到画面。
      kind: "read",
      inputSchema: object({
        tabId: tabIdProp(),
        format: { type: "string", enum: ["png", "jpeg"], description: "默认 png" },
        inline: boolean("是否把图像随结果返回，默认否；远程客户端需要它才能看到画面"),
        timeoutMs: integer("等画面的上限，默认 15000，最大 60000。超时返回 page-busy"),
        selector: string("只截这个元素；省略则截整个视口"),
        label: string("元素旁的标签文字；与 selector / elementText / role 任选其一"),
        elementText: string("要截的元素的文字；与 selector / label / role 任选其一"),
        text: string("elementText 的简写"),
        role: { type: "string", description: "ARIA role，用于收窄要截的元素" },
      }),
      pageTarget: (args) => tabId(args),
      run: async (args) => {
        const timeout = Number(args["timeoutMs"]);
        const timeoutMs =
          Number.isFinite(timeout) && timeout > 0
            ? Math.min(Math.max(Math.trunc(timeout), 1_000), 60_000)
            : undefined;
        // A target is optional here, unlike the action tools: "no target" is a
        // legitimate request for the whole viewport, so the empty target that
        // `targetFrom` refuses has to be allowed through.
        const hasTarget = Boolean(
          args["selector"] || args["label"] || args["elementText"] || args["text"] || args["role"],
        );
        const target = hasTarget
          ? targetFrom(withTextShorthand(args, "elementText"), { withText: false })
          : undefined;
        try {
          return await surface().screenshot(tabId(args), {
            format: args["format"] === "jpeg" ? "jpeg" : "png",
            // Only when asked: the argument's absence is what keeps the default
            // result small, and an explicit `false` would still read as a request
            // in a log.
            ...(args["inline"] === true ? { inline: true } : {}),
            ...(timeoutMs === undefined ? {} : { timeoutMs }),
            ...(target ? { target } : {}),
          });
        } catch (error) {
          /*
           * "No pixels in time" is not "the tool broke".
           *
           * A guest whose window is minimised, a compositor that stopped
           * producing frames and a page in a busy loop all look the same from
           * here — the capture simply does not answer. Naming that as
           * `page-busy` tells the caller to wait or try another route instead
           * of concluding screenshots are unavailable.
           *
           * A flat frame is the same conclusion with a quieter symptom: the
           * capture *did* answer, with a correctly sized single-colour image
           * for a page that never rastered. Handing that back as a successful
           * screenshot is the one outcome worse than a timeout.
           */
          if ((error as { flat?: unknown })?.flat === true) {
            return {
              ok: false,
              timedOut: false,
              reason: "page-busy",
              hint: "截出来的是一整片纯色，说明页面还没有产出过画面（窗口最小化之后打开的页面就是这样）。可以稍后重试，或先把窗口恢复一次再截。",
            };
          }
          if (!isDeadlineError(error)) throw error;
          return {
            ok: false,
            timedOut: true,
            reason: "page-busy",
            waitedMs: (error as { ms?: number }).ms ?? timeoutMs ?? 15_000,
            hint: "页面没有在时限内产出画面：可能正在忙、被节流或窗口完全隐藏。可以稍后重试，或先用 wait_browser_condition 等页面安静下来。",
          };
        }
      },
      content: (output) => {
        const shot = output as {
          path?: unknown;
          bytes?: unknown;
          data?: unknown;
          mimeType?: unknown;
          timedOut?: unknown;
          reason?: unknown;
          hint?: unknown;
        };
        // A timed-out capture has no path and no bytes. Formatting it as
        // though it did printed `"path": undefined` and read as a bug.
        if (shot?.timedOut === true) {
          return [
            {
              type: "text",
              text: JSON.stringify(
                {
                  ok: false,
                  timedOut: true,
                  reason: shot.reason,
                  hint: shot.hint,
                },
                null,
                2,
              ),
            },
          ];
        }
        // The metadata stays text as well as the image: a person reading the
        // transcript still wants the file path, and a client that renders only
        // text should not see an empty result.
        const summary = JSON.stringify(
          {
            path: shot?.path,
            bytes: shot?.bytes,
            ...(typeof shot?.data === "string" ? { inline: true } : {}),
          },
          null,
          2,
        );
        if (typeof shot?.data !== "string" || !shot.data) {
          return [{ type: "text", text: summary }];
        }
        return [
          { type: "text", text: summary },
          {
            type: "image",
            data: shot.data,
            mimeType:
              typeof shot.mimeType === "string" ? shot.mimeType : "image/png",
          },
        ];
      },
    },
  ];
}
