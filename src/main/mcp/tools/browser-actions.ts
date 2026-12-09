// browser-actions 工具：自 server.ts 原样搬出，工厂签名统一为 (ctx: ToolContext) => ToolDefinition[]。
import { FILL_LOGIN_NOTES, handleProps, integer, object, prefixedTarget, string, tabIdProp, targetFrom, targetProps } from "../schema-helpers";
import { EVALUATE_RESULT_MAX_BYTES } from "../settings-audit";

import { type ToolContext, type ToolDefinition } from "../types";

import { isDeadlineError } from "@shared/async";

export function browserActionsTools(ctx: ToolContext): ToolDefinition[] {
  const { surface, tabId } = ctx;
  return [
    {
      name: "click_browser_element",
      description:
        "点击标签页里的一个元素。发真实鼠标事件（不是脚本 click），会先滚到可见区域。定位优先用 text（按钮上的字）或 label（表单项旁的标签），selector 只作兜底，nth 取同名命中里的第几个。也可传 handle 复用 find_browser_element 的句柄。命中多个时仍点第一个，返回值 warning 会写明匹配数。返回值 hit 是按下瞬间的命中（onTarget 为 false 说明没点到目标）；hitAfter 与 hit 不同只表示点击处理里换过 DOM，不代表没生效——先看 hit 再决定是否重试。点击触发 alert/confirm 时返回 dialog 与 hint：点击已生效，先应答弹窗，不要重试点击。",
      kind: "run",
      inputSchema: object({
        tabId: tabIdProp(),
        ...targetProps({ text: string("要点击的元素上的文字，例如「创建租户」") }),
        ...handleProps(),
      }),
      // Validate the target before resolving the tab: an empty call should say
      // what is missing, not complain that no tab is open.
      inputTarget: (args) => tabId(args),
      run: (args) => {
        const target = targetFrom(args, { withText: true });
        return surface().click(tabId(args), target);
      },
    },
    {
      name: "hover_browser_element",
      description:
        "把鼠标移到元素上但不点击。用于打开只在悬停时出现的东西：下拉菜单、tooltip、行内操作按钮、hover 才展开的子菜单。发的是真实鼠标移动事件，所以页面的 mouseenter / mouseover 与 CSS :hover 都会生效。也可以传 handle 复用 find_browser_element 的句柄（与定位字段二选一，可配 nth）：页面重渲染后句柄仍指向同一逻辑元素。直连定位命中多个时仍悬停排名第一个，返回值里的 warning 会写明匹配数。返回值里带上找到的元素，可以据此确认悬停的是不是想要的那个。",
      kind: "run",
      inputSchema: object({
        tabId: tabIdProp(),
        ...targetProps({ text: string("要悬停的元素上的文字") }),
        ...handleProps(),
      }),
      inputTarget: (args) => tabId(args),
      run: (args) => {
        const target = targetFrom(args, { withText: true });
        return surface().hover(tabId(args), target);
      },
    },
    {
      name: "scroll_browser_page",
      description:
        "滚动页面或某个容器。给 target 时滚轮落在那个元素中心，所以嵌套的滚动容器（虚拟列表、弹窗正文）会滚动而不是整个页面；不给 target 则滚动整个视口。deltaY 正数向下、负数向上，单位是像素；一屏大约是 500-800。target 的定位命中多个时滚轮仍落在排名第一个元素处，返回值里的 warning 会写明匹配数。返回里的 scrolled 是这次滚动的真实位移（动作后回读容器位置的差值），moved 为 false 表示没滚——已经到底再滚就是 false，此时不该继续等新内容出现。",
      kind: "run",
      inputSchema: object({
        tabId: tabIdProp(),
        ...targetProps({ text: string("要滚动其容器的元素上的文字；省略则滚动整个页面") }),
        deltaX: integer("横向滚动像素，正数向右"),
        deltaY: integer("纵向滚动像素，正数向下，一屏约 500-800"),
      }),
      inputTarget: (args) => tabId(args),
      run: (args) => {
        const dx = Number(args["deltaX"]);
        const dy = Number(args["deltaY"]);
        const hasTarget = Boolean(
          args["selector"] || args["label"] || args["text"] || args["role"],
        );
        const target = hasTarget ? targetFrom(args, { withText: true }) : undefined;
        return surface().scroll(tabId(args), {
          ...(target ? { target } : {}),
          ...(Number.isFinite(dx) ? { deltaX: Math.trunc(dx) } : {}),
          ...(Number.isFinite(dy) ? { deltaY: Math.trunc(dy) } : {}),
        });
      },
    },
    {
      name: "press_browser_keys",
      description:
        "按一个组合键或快捷键。写法跟快捷键一样：Control+a 全选、Control+Shift+s、Meta+Enter、Enter 单独按。修饰键放在前面用 + 连接，最后一段是主键。发送的是真实键盘事件，所以页面的 keydown 处理器、框架的快捷键绑定和浏览器自身的编辑命令都会响应。单个按键用 press（在流程里）或 type_browser_text 的 submit。",
      kind: "run",
      inputSchema: object(
        {
          tabId: tabIdProp(),
          keys: string("按键组合，例如 Control+a、Shift+Tab、Meta+Enter"),
        },
        ["keys"],
      ),
      inputTarget: (args) => tabId(args),
      run: (args) => surface().pressKeys(tabId(args), String(args["keys"] ?? "")),
    },
    {
      name: "handle_browser_dialog",
      description:
        "回答挡在页面上的 JavaScript 弹窗，把页面解开。accept 是必填的：true 是「确定」（confirm 返回 true、alert 关闭），false 是「取消」（confirm 返回 false）——不写默认值，因为对一个 confirm 来说省略就是「确定」。prompt 用 promptText 填内容，省略则保留输入框里的默认值。beforeunload 拦截也在这里答：accept: true 离开（会重新发起被拦的那次导航并等它完成），accept: false 留下。必须先用 read_browser_dialog 确认弹窗的类型与内容——对一个 confirm 点错方向可能删掉数据。没有弹窗可处理时返回 handled: false，不报错。",
      kind: "run",
      inputTarget: (args) => tabId(args),
      inputSchema: object(
        {
          tabId: tabIdProp(),
          // 必填：省略「确定」是最危险的方向——对一个 confirm 少写一个参数
          // 就等于点了确定。拿不准的调用方应该被迫停下来想一下。
          accept: { type: "boolean", description: "必填。true 为确定，false 为取消" },
          promptText: string("prompt 弹窗要填入的内容；省略则用默认值"),
        },
        ["accept"],
      ),
      run: (args) => {
        if (typeof args["accept"] !== "boolean") {
          throw new Error("accept 必须是布尔值：true 为确定，false 为取消");
        }
        const promptText = args["promptText"];
        const accept = args["accept"];
        return surface().handleDialog(tabId(args), {
          accept,
          ...(typeof promptText === "string" ? { promptText } : {}),
        });
      },
    },
    {
      name: "upload_browser_files",
      description:
        "把本机文件塞进页面的文件输入框，等价于用户点了「选择文件」并选好。files 是绝对路径，多个文件要在同一个数组里一次给——分多次调用只有最后一次生效，因为每次都会替换输入框的内容。返回的 count 是实际放进去的数量，multiple 说明这个输入框收不收多个。只能收一个却给了多个会直接报错，不会静默截断（截断会让调用方以为上传成功了）。定位命中多个文件框时仍选排名第一个，返回值里的 warning 会写明匹配数。目标是隐藏的 file input 时可以给它旁边的按钮文字，工具会顺着找到那个 input。",
      kind: "run",
      inputTarget: (args) => tabId(args),
      inputSchema: object(
        {
          tabId: tabIdProp(),
          ...targetProps({ text: string("文件框旁边的按钮或标签上的文字") }),
          files: {
            type: "array",
            items: { type: "string" },
            description: "要上传的文件绝对路径，按选择顺序排列",
          },
        },
        ["files"],
      ),
      run: (args) => {
        const target = targetFrom(args, { withText: true });
        const files = Array.isArray(args["files"])
          ? (args["files"] as unknown[]).filter((item): item is string => typeof item === "string")
          : [];
        return surface().setFiles(tabId(args), target, files);
      },
    },
    {
      name: "drag_browser_element",
      description:
        "把一个元素拖到另一个元素上。发真实鼠标事件（按下、六次中间移动、松开）——一次跳到终点会被排序逻辑当成点空。起点终点各一对参数：fromSelector + fromText、toSelector + toText，每对二选一。用于拖拽排序、看板移动、滑块。任一端命中多个时取第一个并在 warning 写明。返回两端元素的标签与文字；dropped 说明页面真收到了 drop，为 false 或 droppedAtTarget 为 false 时 warning 会说明原因（目标不接受放置、元素不可拖拽），此时别当成成功。reordered 为 true 表示起点在父容器里的位置变了，是排序类页面的成功信号。",
      kind: "run",
      inputTarget: (args) => tabId(args),
      inputSchema: object(
        {
          tabId: tabIdProp(),
          fromSelector: string("起点元素的 CSS 选择器；与 fromText 二选一"),
          fromText: string("起点元素上的文字；与 fromSelector 二选一"),
          toSelector: string("终点元素的 CSS 选择器；与 toText 二选一"),
          toText: string("终点元素上的文字；与 toSelector 二选一"),
        },
        [],
      ),
      run: (args) => {
        // Both ends are built from their own prefixed keys; targetFrom reads the
        // unprefixed ones, so it would see an empty target and refuse.
        const from = prefixedTarget(args, "from", "起点");
        const to = prefixedTarget(args, "to", "终点");
        return surface().drag(tabId(args), from, to);
      },
    },
    {
      name: "set_browser_checkbox",
      description:
        "把复选框或单选框设成指定状态。checked: true 为勾上，false 为取消。幂等：已经在目标状态时什么也不点，所以重复调用不会把勾好的又取消掉。也可以传 handle 复用 find_browser_element 的句柄（与定位字段二选一，可配 nth）：页面重渲染后句柄仍指向同一逻辑元素。直连定位命中多个时仍设置排名第一个，返回值里的 warning 会写明匹配数。返回的 changed 说明这次是否真的点了；stuckAt 出现表示点了但状态没变（外层 label 被禁用、或有处理器拦了默认行为），此时重试也没用。",
      kind: "run",
      inputTarget: (args) => tabId(args),
      inputSchema: object(
        {
          tabId: tabIdProp(),
          ...targetProps({ text: string("复选框或单选框旁的标签文字") }),
          ...handleProps(),
          checked: { type: "boolean", description: "true 为勾上，false 为取消" },
        },
        ["checked"],
      ),
      run: (args) => {
        const target = targetFrom(args, { withText: true });
        return surface().setChecked(tabId(args), target, args["checked"] === true);
      },
    },
    {
      name: "type_browser_text",
      description:
        "向一个输入框输入文本：先聚焦，清空原内容（除非 clear: false），再逐字输入，submit: true 则随后回车。目标是 select 下拉框时会直接报错——select 请用 fill_browser_form（按 option 文字或值）。定位用 label，不必知道 CSS 选择器。也可以传 handle 复用 find_browser_element 的句柄（与定位字段二选一，可配 nth）：页面重渲染后句柄仍指向同一逻辑元素。直连定位命中多个时仍输入排名第一个，返回值里的 warning 会写明匹配数。一次填多个字段用 fill_browser_form；填已保存的账号密码用 fill_browser_login。",
      kind: "run",
      inputSchema: object(
        {
          tabId: tabIdProp(),
          selector: string("CSS 选择器；能用 label 时优先用 label"),
          label: string("字段旁的标签文字，例如「用户名」"),
          role: { type: "string", description: "ARIA role，用于收窄候选元素" },
          exact: { type: "boolean", description: "要求标签文字完全相等" },
          ...handleProps(),
          text: string("要输入的文本"),
          submit: { type: "boolean", description: "输入后按回车" },
          clear: { type: "boolean", description: "先清空原有内容，默认 true" },
        },
        ["text"],
      ),
      inputTarget: (args) => tabId(args),
      run: (args) => {
        const target = targetFrom(args, { withText: false });
        return surface().type(tabId(args), target, String(args["text"] ?? ""), {
          submit: args["submit"] === true,
          clear: args["clear"] !== false,
        });
      },
    },
    {
      name: "fill_browser_form",
      description:
        "一次填完一个表单：每个字段给 label（或 selector）和要输入的值。按顺序逐个填、每个都走真实输入事件，最后一个字段可以带 submit: true 提交。比逐个字段调 type_browser_text 少几十次往返，也不会因为中间某次调用超时让页面停在半填状态。目标是 select 时按 option 的文字或值精确匹配（trim 后全等，不做子串），匹配不到该字段进 failed 并给出可选项；其余字段照常填写。两个不同定位解析到同一控件时第二个进 failed，不会把值写进另一个字段。某字段的定位命中多个时仍填排名第一个，该字段的返回条目里带 warning 说明匹配数。",
      kind: "run",
      inputSchema: object(
        {
          tabId: tabIdProp(),
          fields: {
            type: "array",
            description: "要填的字段，按顺序执行",
            items: object(
              {
                selector: string("CSS 选择器；能用 label 时优先用 label"),
                label: string("字段旁的标签文字"),
                role: { type: "string", description: "ARIA role，用于收窄候选元素" },
                exact: { type: "boolean", description: "要求标签文字完全相等" },
                value: string("要填入的文本"),
                submit: { type: "boolean", description: "填完这个字段后按回车" },
                clear: { type: "boolean", description: "先清空，默认 true" },
              },
              ["value"],
            ),
          },
        },
        ["fields"],
      ),
      inputTarget: (args) => tabId(args),
      run: (args) => {
        const raw = Array.isArray(args["fields"]) ? (args["fields"] as unknown[]) : [];
        if (raw.length === 0) throw new Error("fields 不能为空");
        const fields = raw.map((item, index) => {
          if (typeof item !== "object" || item === null) {
            throw new Error(`fields[${index}] 必须是对象`);
          }
          const record = item as Record<string, unknown>;
          return {
            target: targetFrom(record, { withText: false }),
            value: String(record["value"] ?? ""),
            submit: record["submit"] === true,
            clear: record["clear"] !== false,
          };
        });
        return surface().fillForm(tabId(args), fields);
      },
    },
    {
      name: "fill_browser_login",
      description:
        "用该标签页所属账号保存的账号密码填充登录表单。密码始终留在主进程，不会出现在返回值里。跨域页面会被拒绝。失败不报错：返回 ok: false，reason 是原因码，note 说明原因与下一步。",
      kind: "run",
      inputSchema: object({ tabId: tabIdProp() }),
      inputTarget: (args) => tabId(args),
      run: async (args) => {
        // 表面接口把返回声明成 unknown；这里只认 ok 与 reason 两个字段，其余原样带回。
        const outcome = (await surface().fillLogin(tabId(args))) as { ok: boolean; reason?: string };
        const note = outcome.ok ? undefined : FILL_LOGIN_NOTES[outcome.reason ?? ""];
        return note ? { ...outcome, note } : outcome;
      },
    },
    {
      name: "evaluate_browser_page",
      description:
        "在标签页里执行一段 JavaScript 表达式并返回结果。用于读取页面数据或做快照/对比脚本；表达式必须自己返回可序列化的值。返回值超过 64KB 会被拒绝（报错并说明），请在表达式里先聚合或分页，不要把整页数据原样带出。timeoutMs 是你给这段脚本的预算（默认 30000，最大 300000）：到点后调用会返回 timedOut 而不是报错，页里的脚本可能仍在运行——可以继续用 wait_browser_condition 观察结果，或用 cancel_browser_script 尝试中止。",
      kind: "run",
      inputSchema: object(
        {
          tabId: tabIdProp(),
          expression: string("要执行的表达式"),
          timeoutMs: integer("等这段脚本多久，默认 30000，最大 300000。到点返回 timedOut 而不是报错"),
        },
        ["expression"],
      ),
      // Arbitrary script in the page is the widest input there is — it can
      // submit a form the page never showed — so it is gated like a click.
      inputTarget: (args) => tabId(args),
      run: async (args) => {
        const timeout = Number(args["timeoutMs"]);
        const timeoutMs =
          Number.isFinite(timeout) && timeout > 0
            ? Math.min(Math.max(Math.trunc(timeout), 1_000), 300_000)
            : undefined;
        const started = Date.now();
        try {
          const result = await surface().evaluate(
            tabId(args),
            String(args["expression"] ?? ""),
            timeoutMs === undefined ? {} : { timeoutMs },
          );
          /*
           * 尺寸护栏。表达式的返回值原样进上下文：一句没聚合的脚本可以带出
           * 一兆字节的行数据，把整个会话的上下文吞掉。超过上限时拒绝返回并
           * 指出缩法——脚本还在，收窄表达式重跑就行。
           */
          const serialized = JSON.stringify(result ?? null);
          const bytes = serialized === undefined ? 0 : Buffer.byteLength(serialized, "utf8");
          if (bytes > EVALUATE_RESULT_MAX_BYTES) {
            throw new Error(
              `返回值约 ${Math.round(bytes / 1000)}KB，超过 ${EVALUATE_RESULT_MAX_BYTES / 1000}KB 上限，本次结果已丢弃。` +
                "请在表达式里先聚合或分页（只取需要的字段、用 slice/length/过滤收窄），再返回小结果。",
            );
          }
          return result;
        } catch (error) {
          /*
           * A deadline is not a failure, and reporting it as one is what made
           * a client retry a scrape that was still running. The work may still
           * be in flight, so this is a normal result that says so — the caller
           * decides whether to wait, look, or stop it.
           */
          if (!isDeadlineError(error)) throw error;
          return {
            ok: false,
            timedOut: true,
            stillRunning: true,
            waitedMs: Date.now() - started,
            hint: "已停止等待，页面里的脚本可能仍在运行。可以再用 wait_browser_condition 等它的结果出现，或用 cancel_browser_script 尝试中止。",
          };
        }
      },
    },
    {
      name: "run_browser_script",
      description:
        "在单个标签页里运行一段 Playwright 风格异步脚本，一次调用完成多步定位、交互、等待与 web-first 自动重试断言。内置 page（goto/goBack/goForward/reload/url/title/locator/getByRole/getByLabel/getByText/getByPlaceholder/getByTestId/dblclick/keyboard/mouse/waitForSelector/waitForURL/waitForLoadState/waitForResponse/waitForTimeout/evaluate/screenshot，locator 支持纯 CSS .locator()、.filter({ hasText, hasNotText, visible })、.first/.last/.nth、.count/.clear/.dblclick/.isChecked/.isDisabled/.isEnabled/.isEditable）与 expect（toBeVisible/toBeHidden/toHaveText/toContainText/toHaveValue/toHaveAttribute/toHaveCount/toBeChecked/toBeDisabled/toBeEnabled/toBeEditable/toHaveURL/toHaveTitle 及 .not）。边界：这是受控单页子集，不支持 import/test()/page.route/frameLocator/跨源 iframe/多页 context；完整测试套件请用 export_flow_playwright 导出 .spec.ts。返回值上限 64KB；timeoutMs 默认 30000，上限 300000。",
      kind: "run",
      inputSchema: object(
        {
          tabId: tabIdProp(),
          script: string("要执行的异步脚本源码，可直接使用 await page... 与 await expect(...) 并 return 结果"),
          vars: {
            type: "object",
            description: "传给脚本的初始变量表（键值均为字符串），脚本内通过 vars 与 params 访问",
            additionalProperties: { type: "string" },
          },
          timeoutMs: integer("整段脚本的预算（毫秒），默认 30000，最大 300000"),
        },
        ["script"],
      ),
      inputTarget: (args) => tabId(args),
      run: async (args) => {
        const targetTab = tabId(args);
        const script = String(args["script"] ?? "");
        const rawTimeout = Number(args["timeoutMs"]);
        const timeoutMs =
          Number.isFinite(rawTimeout) && rawTimeout > 0
            ? Math.min(Math.max(Math.trunc(rawTimeout), 1_000), 300_000)
            : 30_000;
        const rawVars = args["vars"];
        const vars =
          typeof rawVars === "object" && rawVars !== null && !Array.isArray(rawVars)
            ? Object.fromEntries(
                Object.entries(rawVars as Record<string, unknown>).map(([key, value]) => [
                  key,
                  String(value ?? ""),
                ]),
              )
            : {};
        const tabInfo = surface()
          .state()
          .tabs.find((item) => item.id === targetTab);
        let baseUrl = "http://localhost";
        if (tabInfo?.url) {
          try {
            const parsed = new URL(tabInfo.url);
            if (parsed.protocol === "http:" || parsed.protocol === "https:") {
              baseUrl = parsed.origin;
            }
          } catch {
            // Keep default origin fallback when the current tab has no http(s) URL.
          }
        }
        const started = Date.now();
        const run = await surface().runFlow(
          targetTab,
          [{ action: "script", value: script, as: "result", timeoutMs }],
          { baseUrl, vars, timeoutMs },
        );
        if (!run.ok) {
          throw new Error(run.reason || run.steps[0]?.detail || "脚本执行失败");
        }
        const outVars = run.vars ?? {};
        const resultValue = outVars["result"];
        const serialized = JSON.stringify(resultValue ?? null);
        const bytes = serialized === undefined ? 0 : Buffer.byteLength(serialized, "utf8");
        if (bytes > EVALUATE_RESULT_MAX_BYTES) {
          throw new Error(
            `返回值约 ${Math.round(bytes / 1000)}KB，超过 ${EVALUATE_RESULT_MAX_BYTES / 1000}KB 上限，本次结果已丢弃。请在脚本里先聚合或截断后再返回。`,
          );
        }
        return {
          ok: true,
          tabId: targetTab,
          ...(resultValue !== undefined ? { result: resultValue } : {}),
          ...(run.steps[0]?.detail ? { detail: run.steps[0].detail } : {}),
          vars: outVars,
          durationMs: Date.now() - started,
        };
      },
    },
    {
      name: "cancel_browser_script",
      description:
        "中止页面里当前正在执行的脚本（Runtime.terminateExecution）。用在你已经不等结果、而页面还在忙的时候，比如 evaluate_browser_page 超时之后。边界：它只能打断正在跑的代码；脚本如果正停在一个 Promise 上，那一刻并没有执行，之后仍会继续。所以这是尽力而为的刹车，不保证页面立刻空闲。",
      kind: "run",
      inputSchema: object({ tabId: tabIdProp() }, []),
      // Stopping a script is a write to the page's state, so it passes the
      // same origin gate as running one.
      inputTarget: (args) => tabId(args),
      run: async (args) => {
        const cancel = surface().cancelScript;
        if (!cancel) throw new Error("当前表面不支持中止页面脚本");
        await cancel(tabId(args));
        return { ok: true, note: "已请求中止当前脚本；停在 Promise 上的代码不会被它打断。" };
      },
    },
    {
      name: "add_browser_init_script",
      description:
        "注册一段在「每个新文档加载前」执行的脚本，用来在页面自己的 JS 之前安装钩子——例如包装 VideoDecoder、改写某个 window 属性，或装一个立刻启动的定时器。关键：它对当前文档不生效，从下一次导航开始才生效；调用后需要刷新或重新导航才能看到效果。脚本随标签页存在，标签页关闭即失效。",
      kind: "run",
      inputSchema: object(
        {
          tabId: tabIdProp(),
          script: string("要在新文档加载前执行的脚本源码"),
        },
        ["script"],
      ),
      // Arbitrary code in every future document of this page: the same weight
      // as evaluate, so the same gate.
      inputTarget: (args) => tabId(args),
      run: async (args) => {
        const add = surface().addInitScript;
        if (!add) throw new Error("当前表面不支持文档级脚本注入");
        const result = await add(tabId(args), String(args["script"] ?? ""));
        return {
          ok: true,
          scriptId: result.scriptId,
          affects: "next-navigation",
          note: "当前文档不受影响。刷新或重新导航后，这段脚本会在页面自己的代码之前执行。",
        };
      },
    },
    {
      name: "list_browser_init_scripts",
      description:
        "列出这个标签页上注册的文档级脚本，按执行顺序排列。只返回 id、注册时间与开头一小段预览，不返回完整源码。",
      kind: "read",
      inputSchema: object({ tabId: tabIdProp() }, []),
      run: (args) => {
        const list = surface().listInitScripts;
        if (!list) return { scripts: [], note: "当前表面不支持文档级脚本注入" };
        return { scripts: list(tabId(args)) };
      },
    },
    {
      name: "remove_browser_init_script",
      description:
        "移除一个文档级脚本（用 add_browser_init_script 或 list_browser_init_scripts 拿到的 scriptId）。下一次导航起不再执行；当前文档里已经跑过的那次不受影响。",
      kind: "run",
      inputSchema: object({ tabId: tabIdProp(), scriptId: string("脚本 id") }, ["scriptId"]),
      inputTarget: (args) => tabId(args),
      run: async (args) => {
        const remove = surface().removeInitScript;
        if (!remove) throw new Error("当前表面不支持文档级脚本注入");
        await remove(tabId(args), String(args["scriptId"] ?? ""));
        return { ok: true };
      },
    },
  ];
}
