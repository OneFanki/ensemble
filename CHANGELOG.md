# 更新日志 / Changelog

每个版本的更新内容写在这里，GitHub Release 的正文由 `.github/workflows/release.yml`
按版本号从这个文件抽取，所以发版时只需要改 `package.json` 和这里。

- 准备发版时，把 `package.json` 的 `version` 改掉，并在本文件顶部加一节 `## [x.y.z] - YYYY-MM-DD`；`scripts/release-notes.mjs` 会按版本号抽出这一节当作 Release 正文。

## [2.5.0] - 2026-12-13

流程动作补齐到 29 种并支持可搜索分组选择与步骤搜索；新增渐进式 MCP 工具发现以大幅节省模型上下文；新增 Playwright 兼容脚本门面（`run_browser_script` 与流程 `script` 步骤，含自动重试断言）及流程一键导出标准 `.spec.ts`；性能监视器升级为可勾选的左列表右曲线布局并支持展开查看线程级占用；同时补齐主窗口沙箱隔离与多项交互、采样及启动稳定性修复。

### 中文

#### 新增

- **渐进式 MCP 工具发现（Progressive MCP）。** MCP 端点默认仅对外广播 `describe_tools` 与 `call_tool` 两个入口工具，AI 按需拉取指定工具说明与参数定义后再委派调用，避免会话启动时为 70+ 个完整 Schema 消耗大量上下文；直接按规范名调用业务工具照常兼容，需要按单工具授权或展示全量列表时，可在设置页「AI 接入」切回「完整列表」。
- **Playwright 兼容脚本工具与流程一键导出 `.spec.ts`。** 新增 `run_browser_script` 工具，流程 `script` 步骤同步接入 Playwright 风格的 `page` 与 `expect` 门面，支持 `getByRole` / `getByLabel` / `getByText` / `getByPlaceholder` / `getByTestId`、`.filter()`、`.first()` / `.last()` / `.nth()` 等定位器，以及 Web-first 自动重试断言（`toBeVisible`、`toHaveText`、`toHaveValue`、`toHaveURL` 等），一次调用串联多步交互与验证；新增 `export_flow_playwright` 工具及流程详情栏一键导出按钮，可将流程导出为标准 `@playwright/test` `.spec.ts` 文件，登录凭据与敏感参数自动转为环境变量，不落盘明文。
- **流程动作补齐到 29 种。** 之前只能表达打开地址、填写、点击、选择、按键、登录、等待、读取，其余操作只能写成「原始 CDP」或脚本——可读性最差的两条路。现在按用途分成六组：导航（打开 / 后退 / 前进 / 刷新）、交互（点击 / 填写 / 逐字输入 / 选择 / 按键 / 悬停 / 滚动 / 勾选 / 拖拽 / 上传文件 / 应答弹窗）、读取（文字 / 属性 / 控制台 / 接口请求 / 页面快照 / 截图 / 页面内表达式）、编排（等待 / 登录 / 脚本）、环境（固定分辨率 / 设备模拟 / 时区与离线）、以及仍保留的原始 CDP。按键支持组合键（`Control+a`、`Control+Shift+s`）。
- **动作选择器可搜索、按组排列**，每个动作同时显示中文名与动作名。
- **步骤搜索**：编辑器和详情页都能按关键词找步骤，命中行描边、其余淡化（不隐藏，保住上下文），显示「第 n / m 个」，回车跳下一个、Shift+回车跳上一个。
- **流程的复用更完整**：参数插值覆盖了所有能填文字的字段（含拖拽的两端定位），同一个流程换一组参数就是另一次操作。
- **AI 会主动把走通的步骤存成流程。** 同一串操作在多个页面或账号上跑过、或预期还要再跑时，它会自己整理成一条带参数的流程并存下来，不必每次都要求它存；保存前先查已有流程，能覆盖就更新而不是再存一份近似的。
- **AI 会收拾自己开的临时页面。** 为了看一眼而开的标签页，用完就关，不再把标签条塞满；后续还要接着用的页面仍然保留。
- **登录后点一下就把站点和账号都存好了。** 以前点「保存」还要在一张已经填好所有字段的表单上再点一次；现在站点按域名自动建、账号按刚登录的用户名自动建，需要改的字段事后在账号里改。
- **性能监视器能看见主线程之外的线程了。** 之前只有一条「CPU」，而它只算渲染主线程——一个 worker 跑满的页面读出来和完全空闲一样。现在多两条：**其他线程 CPU**（同一渲染进程内的 worker、光栅、合成，由进程总耗时减主线程耗时得出）与**脚本执行**；另加**样式重算耗时**、**布局耗时**，与原有的每秒次数配对读：次数多而耗时低是便宜的重排，次数少而耗时高是单次昂贵的大重排。这些计数器来自同一次采样，开销不变。
- **性能面板改成左列表 + 右曲线，可以自己勾选看哪几条。** 之前是一堆曲线上下堆着，每条的数字挂在图上，读起来像「上面那个数字属于下面那条线」。现在左列是勾选框、名称、当前值，右列是曲线，两侧行高一致所以第 n 个名字必然对上第 n 条曲线；数字列固定宽度右对齐，竖着看就是一列整齐的数。峰值不单独占一列——曲线本身就是峰值，右轴刻度也标着它，多一列数字只会把名字挤窄。勾选状态会记住，下次打开还是你选的那几条。
- **每一行之间有一条分割线，数值和曲线同色。** 分割线正好是上一行的 0 轴和下一行的 100% 轴，所以每行只标上界与中点就够了，相邻两行不会再各标一个 0%/100% 挤在同一条线两侧。数字取它自己那条线的颜色，哪条曲线高了、当前多少，不用再读名字对号。
- **能展开看每条线程的占用了。** 固定指标下面多一个「线程明细」分组，展开才开始采集——它要真的录一段 trace，比读计数器贵得多。展开后按渲染 / Worker / GPU / 浏览器分组平铺，每行有独立曲线；页面起了几个 worker 就显示几行，始终可见不用勾选。线程会按占用排序，与页面无关的固定开销（GPU 垂直同步几乎每窗都满）排到后面并淡化。AI 侧对应新工具 `read_browser_threads`。

#### 修复

- **关闭最后一个标签页时保留当前身份并退回空白新标签页。** 关掉某个身份下的最后一页不再顺手结束整个身份，而是原地落回空白新标签页。
- **主窗口与悬浮窗启用 `sandbox` 隔离。** 收紧管理台窗口与悬浮窗的渲染进程沙箱边界。
- **身份条的休眠标识改用雪花图标**，与 AI 活动状态点在形态上区分开。
- **悬停提示不再残留。** 修复 `v-tooltip` 在目标元素卸载、点击聚焦或切换窗口后浮层仍停留在界面上的问题。
- **线程级性能采样多处计算与生命周期修复。** 修正多 Worker 线程被错误合并、跨进程样本混算、嵌套切片重复计费以及停止采样后的会话泄漏。
- **三个步骤按钮的提示都写着「添加步骤」。** 两个移动按钮的名称传错了，图标还是把「向右」旋转成「向上」得来的；现在它们分别叫「上移」「下移」，首行不能再上移、末行不能再下移。
- **等待条件下拉少了两个选项。** 界面里只有 6 种，实际支持 8 种——「等加载完成」和「等接口返回」选不到，后者还缺状态码输入框。
- **导航到当前地址时，后续步骤打在即将被替换的页面上。** 流程第一步通常是打开站点首页，而运行的页面往往已经在这个地址上；此时「地址对上了」在导航发生前就成立，于是等待立即通过、填写落在旧文档里，新文档加载完内容又回到初始值，表现是「填了没生效」。现在用文档自身的创建时间区分新旧文档。
- **填写偶发「报告成功、页面没变」。** 浏览器偶尔会把那一次文本提交丢掉，而命令本身不报错——同一个流程连跑几次，会有一两次读到旧值。现在写完会回读字段确认，对不上就换一条输入路径重试，仍不行则明确报错，不再把没写进去的结果当成成功。
- **内置浏览器里登录 Google 会被判为「可能不安全」。** 页面加载前补上了 Electron 裁掉的三个 Chromium 内置对象（`chrome.csi` / `chrome.loadTimes` / `chrome.app`），手动登录不再被拒。
- **线程名太长时不再把数值挤出左列。** 未映射的 Chromium 内部线程名（`Chrome_ChildIOThread`、`Window owner thread`）比别人长一截，会把这一行的百分比顶到右侧曲线上，两个数字叠在一起。现在名字放不下时省略，完整名字放在悬停提示里。
- **启动后不再是一扇空窗口。** 之前如果上一个实例还占着 MCP 端口，新窗口里的空白页要等端口重试走完（约九秒）才出现；现在建页不等端口。挂载失败时也不会再留下一条永远转圈的空标签，那种残留还会让「启动时补一个空白页」以为已经有页面而跳过。

### English

#### Added

- **Progressive MCP tool discovery.** The MCP endpoint now defaults to advertising just two compact entry tools — `describe_tools` and `call_tool` — so AI clients fetch full schemas on demand instead of paying thousands of tokens upfront for 70+ tools. Direct calls by canonical tool name remain compatible, and Settings → AI Access can switch back to the full tool list when per-tool client approval is needed.
- **Playwright-compatible scripting and one-click `.spec.ts` flow export.** Added `run_browser_script` and brought a Playwright-style `page` and `expect` facade to both `run_browser_script` and flow `script` steps — covering `getByRole` / `getByLabel` / `getByText` / `getByPlaceholder` / `getByTestId`, `.filter()`, `.first()` / `.last()` / `.nth()`, and auto-retrying web-first assertions (`toBeVisible`, `toHaveText`, `toHaveValue`, `toHaveURL`, and more). Added `export_flow_playwright` and an export button in the flow detail pane to generate standard `@playwright/test` `.spec.ts` files, converting login credentials and sensitive parameters to environment variables with no plaintext secrets on disk.
- **Flows now have 29 actions**, covering every wrapped page operation: navigation (navigate / back / forward / reload), interaction (click / fill / type / select / press / hover / scroll / check / drag / upload / answer dialog), reading (text / attribute / console / requests / snapshot / screenshot / in-page expression), orchestration (wait / sign in / script), environment (fixed viewport / device / timezone and offline), plus the raw CDP escape hatch. Key presses accept chords such as `Control+a`.
- **A searchable, grouped action picker**, showing each action's name and its identifier.
- **Step search** in both the editor and the detail pane: hits are outlined and the rest dimmed rather than hidden, with a match counter and Enter / Shift+Enter to walk them.
- **Parameter substitution covers every text field**, so one flow with different parameters is a different run.
- **The AI now saves sequences it worked out as flows on its own.** When the same steps have run against more than one page or account, or are expected to run again, it writes them down as a parameterized flow instead of repeating them by hand next time — checking existing flows first so it updates rather than saving a near-duplicate.
- **The AI cleans up tabs it opened for a quick look.** A page opened only to check something is closed once it is done, instead of filling the tab strip; pages later steps still need are kept.
- **One click after signing in now saves both the site and the account.** Saving used to open a form whose every field was already filled; the site is created from the host and the account from the username just used, and anything worth changing can be edited afterwards from the account.
- **The performance monitor now shows what runs off the main thread.** There was only one "CPU" line and it covered the renderer's main thread alone — a page with a saturated worker read the same as an idle one. Two lines are new: **other threads CPU** (workers, raster, compositor in the same renderer process, derived as process time minus main-thread time) and **script execution**; plus **style recalc time** and **layout time**, which pair with the existing per-second counts: many cheap recalcs read differently from one expensive one. All of it comes from the same sample, so the cost is unchanged.
- **The performance panel is now a list on the left and curves on the right, with per-row ticks.** It used to stack every chart vertically with its numbers on top of it, so a value read as belonging to the chart below. The left column carries the tick, name and current value; the right column carries the curve; both share one row height, so the nth name always lines up with the nth curve. The number column is fixed-width and right-aligned, which makes it a column of digits you can scan. There is no separate peak column: the curve is the peak, the right axis labels it, and a second number only squeezed the names. The ticks are remembered across restarts.
- **Rows are divided by rule lines, and each value wears its curve's colour.** A rule line is both the previous row's zero and the next row's 100%, so labelling the top and midpoint is enough per row — adjacent rows no longer print a 0% and a 100% on either side of the same line. The number takes its own curve's colour, so which line is high and by how much no longer requires reading the names.
- **Per-thread occupancy, behind a group you expand.** Under the fixed metrics there is a "Threads" group; expanding it starts the tracer — it records an actual trace, two orders of magnitude more expensive than reading counters. Rows are grouped by renderer / Worker / GPU / browser, each with its own curve, and they are always visible rather than ticked. Threads are sorted by occupancy; fixed-cost threads unrelated to the page (GPU vsync sits near 100% every window) go to the bottom, dimmed. The matching AI tool is `read_browser_threads`.

#### Fixed

- **Closing the last tab keeps its identity and returns to a blank new tab.** Closing the final page under an identity no longer tears down the identity itself.
- **Enabled `sandbox` isolation on the main window and popout window** to tighten renderer process boundaries.
- **The account rail's sleep indicator now uses a snowflake icon**, visually distinct from the AI activity dot.
- **Tooltips no longer linger on screen.** Fixed `v-tooltip` staying visible after its target element unmounts, receives click focus, or the window loses focus.
- **Per-thread performance tracing accuracy and cleanup fixes.** Fixed multiple Worker threads being merged together, cross-process sample mixing, double-counting nested trace slices, and session leaks after stopping a trace.
- **All three step buttons announced themselves as "Add step".** The two move buttons had the wrong label and used a rotated right arrow; they are now "Move up" / "Move down" and disable at the ends.
- **The wait-condition list was missing two entries** — "wait for load" and "wait for a response" could not be chosen, and the latter had no status-code field.
- **Navigating to the address a page was already on let the following steps run against the page being replaced.** The arrival check became true before the navigation started, so a wait passed instantly and a fill landed in the old document, which was then replaced — "I filled it and nothing happened". Arrival is now decided by the document's own creation time.
- **A fill could report success while the page kept its old value.** The browser occasionally drops the text commit itself without reporting an error — running the same flow a few times, one or two runs read back the old value. A fill now reads the field back, retries over a second input path when the value did not change, and reports a clear failure instead of silently claiming success.
- **Signing in to Google from the built-in browser was flagged as "this browser or app may not be secure".** Three Chromium built-ins that Electron drops (`chrome.csi` / `chrome.loadTimes` / `chrome.app`) are now restored before the page's own scripts run, and manual sign-in works.
- **Long thread names no longer push the value out of its column.** Unmapped Chromium-internal names (`Chrome_ChildIOThread`, `Window owner thread`) are wider than the rest and used to shove the percentage over the curve area, where it sat on top of the axis labels. A name that does not fit is now ellipsised, with the full text in its tooltip.
- **The app no longer opens onto an empty window.** When a previous instance still held the MCP port, the starter page waited out the port retry ladder — about nine seconds — before it appeared; creating the page no longer waits on the port. A failed mount also no longer leaves behind a blank tab that spins forever, a leftover that could convince the starter-page logic there was already something open.

## [2.4.1] - 2026-11-28

修掉两处让 AI 的页面在这里「看起来能用、实际测不准」的问题：页内动画与逐帧脚本在刚打开的页面上只有约 1fps，窗口最小化时的截图会返回一张空白图却说成功。

### 中文

#### 修复

- **AI 操作的页面从第一条命令起就是满帧。** 一个刚打开的页面在第一条 AI 命令里，页内 `requestAnimationFrame` 会停在约 1fps（实测中位 1016ms），之后才恢复正常——所以基于逐帧间隔的流畅度判断全部失真，而且换一台机器、换一次启动就未必复现。原因是解锁帧调度的那个动作只维持了两帧：合成器还没为这个页面建立过图层时，窗口早关上了。现在只要页面处于「AI 正在操作」或「正在加载」状态，它的画面就持续对合成器可见，第一条命令就能拿到正常帧率；停手之后照旧回到休眠。
- **窗口最小化时的截图不再交回空白图。** 窗口最小化之后再打开的页面从未绘制过，截图会返回一张尺寸完全正确、整张只有一个颜色的图，调用方拿到路径与字节数、没有报错；有时则直接卡满时限报「页面忙」。现在截图前会先让页面真正画出画面，实测从超时降到 220–320ms；万一仍然只有一片纯色，工具会如实说明拿不到画面，不再把它当成截图返回。
- **两个不同页面的截图不会互相冒充。** 上一条修复同时保证：连续截两个不同页面，拿到的是各自的画面，而不是同一张旧图。

### English

#### Fixed

- **A page an AI is driving runs at full frame rate from its very first command.** On a freshly opened page, the first AI command saw in-page `requestAnimationFrame` stuck at about 1fps (median 1016ms) before recovering — so any smoothness judgement built on frame intervals was wrong, and it did not always reproduce. The unlock only lasted two frames, which is not enough for the compositor to register a page it has never painted. While a page is being driven by an AI, or is loading, its surface now stays visible to the compositor for the whole time, so the first command gets normal frame timing; once the AI stops, the page goes back to sleep as before.
- **A minimised window no longer answers a screenshot with a blank picture.** A page opened after the window was minimised has never painted, and the capture came back correctly sized but a single flat colour — a path, a byte count and no error. Sometimes it instead waited out the deadline and reported the page as busy. The capture now makes the page paint first: measured from a full timeout down to 220–320ms. If the result is still one flat colour, the tool says the pixels could not be had instead of handing it over as a screenshot.
- **Two different pages cannot return each other's picture.** The fix above also guarantees that capturing two pages in a row yields each page's own image, not one stale copy.

## [2.4.0] - 2026-11-25

2.3.0 让 AI 能完整操作浏览器，但 AI 接入的这套工具（MCP）有不少地方会让它走错路：开完页面不带 id 继续操作，打到的是用户正在看的页面；同一件事有三个工具；描述里点名的参数其实不存在；名字猜错只会得到一句「没有」。这个版本把整套工具面逐个过了一遍并理顺，其中若干处改变了已发布的行为，所以按次版本号发布。

### 中文

#### 不兼容变更

旧名字与旧写法都保留为兼容：工具的旧名字不再出现在工具列表里，但直接调用照常可用；参数的旧名字作为别名仍然接受。真正需要改调用方的只有下面标出的几处。

- **外部浏览器与内置页面分成两族工具。** `launch_view`、`launch_identity`、`launch_clean_session` 并成一个 `launch_external_browser`，只在用户的系统浏览器里开窗口，供人查看或做保真校验；`stop_instance` / `stop_all` 相应改名 `stop_external_browser` / `stop_all_external_browsers`。页面工作全部在内置浏览器里，由 `open_browser_*` 与 `*_browser_*` 承担。三个旧名字照常可用：不传 `external` 时开在内置浏览器——2.3.0 里它们默认开的是系统浏览器窗口，依赖这一点的调用要补上 `external: true`；传了就转交给新工具，返回形状随它。
- **`handle_browser_dialog` 的 `accept` 改为必填。** 省略它原来等同「确定」，而对象是一个 confirm：少写一个参数就等于点了确定。现在不写会被拒绝。
- **`pop_out_browser_tab` 不再是开关。** 对已拆出的页面再调用不会把它收回去，只返回 `alreadyPoppedOut: true`；收回用新增的 `dock_browser_tab`。开关语义下，脚本里的第二次调用会撤销第一次。
- **`set_browser_layout` 不再把用户自己开的页面收进视图。** 没有台上视图时，它只把 AI 自己打开的、不在任何视图里的页面组成新视图；一个都没有时要求点名 `viewId`。原来会把所有不在视图里的页面（包括用户自己开的）一起收进来摆上台。
- **三个工具换了权限档位。** `screenshot_browser_tab` 从运行档改到只读档：截图是观察，不碰工作区也不动页面，原来只开读取权限的 AI 读得到文字却看不到画面。`set_browser_emulation` 从写入档改到运行档：它改的是页面所处的环境，与视口同族，不碰工作区数据。`reload_browser_tab` 现在和前进、后退一样要过来源闸门：刷新会丢掉页面上没保存的输入，也可能重发一次表单，原来默认身份里的页面读不得、退不得，却刷新得。
- **列表类工具统一返回以集合名包装的对象。** `list_sites`、`list_identities`、`list_views` 原来返回裸数组，现在是 `{ sites }`、`{ identities }`、`{ views }`，与其余列表工具一致。
- **动作类工具的返回统一带 `ok`。** 删除类返回 `{ ok: true, deleted }`（原 `{ deleted }`）；关闭外部窗口返回 `{ ok: true, instanceId }` / `{ ok: true, stopped }`（原 `{ stopped: true }`）；`set_password` 返回 `{ ok: true, siteId | identityId }`（原 `{ stored: true }`）；`link_identities_to_site` 也带上了 `ok`。
- **不带 `tabId` 的调用不再落到用户正在看的页面上。** AI 打开的页面不上台，原来「省略则用激活的标签页」意味着 AI 开完页面不带 id 继续操作，读、点、输的全是用户的页面。现在省略 `tabId` 表示 AI 最近打开的那个页面，AI 没有自己的页面时才是用户正在看的页面。依赖旧行为的调用需要显式传 `tabId`。
- **一批工具改了名，参数把对象写进了名字里。** 改名：`check_auth` → `check_identity_auth`，`set_tab_page` → `activate_browser_tab`，`wait_browser` → `wait_browser_condition`，`check_element_visible` → `check_browser_element_visible`，`export/import/preview_accounts` → `…_identities`，`detach_identity_reference` → `detach_identity_credentials`；`set_view_layout` 并入 `update_view`（两者改的本来就是同一份视图定义）。参数：`update_site` / `update_identity` / `update_view` / 各 `delete_*` / `save_flow` / `save_bookmark` / `run_flow` 的 `id` 改为 `siteId` / `identityId` / `viewId` / `flowId` / `bookmarkId`；`activate_browser_tab` 的 `pageId` 改为 `tabId`，`move_browser_tab` 的 `beforeOrAfter` 改为 `anchorTabId`（它装的本来就是参照标签页的 id）；`set_password` 用 `siteId` 或 `identityId` 代替 `ownerKind` + `ownerId`。旧参数名仍作为别名接受，别名与规范名同时给且都有值时会被拒绝。

#### 修复

- **带账号开页后，登录完成回到调用方点名的地址。** 账号未登录时页面会先被带到登录页，原来登录后落到账号起始页，调用方点名要的页面就这样丢了。界面与 AI 的各个入口都一样。
- **开页返回里说明登录这一步的状态。** 页面在 `open_browser_tab` 返回之后才被登录流程带走，调用方下一步读到的可能是一个自己没要求打开的页面。现在返回里的 `login` 说明状态：已登录、正在自动登录（之后回到点名的地址）、表单会填好但不提交（站点关着自动提交）、判断不了。
- **`check_identity_auth` 先在内置页面里检测。** 内置浏览器与外部窗口是两套互不相干的登录状态，而 AI 的页面都开在内置浏览器里；原来只去外部浏览器里问，内置页面明明已经掉线也可能回「已登录」。现在账号在内置浏览器里开着页面时就在那个页面里检测，返回里的 `surface` 说明查的是哪一套；页面开着但问不到时如实回 `unknown`，不换另一套登录状态作答。
- **开页返回里真的有 `tabId`。** `open_browser_tab` 的描述一直说「返回 tabId」，返回里却只有 `id`。现在它与 `navigate_browser_tab` 都在顶层带上 `tabId`。
- **关闭外部窗口不再对不存在的窗口回「已关闭」。** 窗口已经关了，或传进来的是内置标签页的 `instanceId`（这个工具只关外部浏览器窗口）时，原来一律回「已停止」，现在返回 `ok: false` 并说明原因。`launch_external_browser` 也带回每个窗口的 `instanceId`，之前拿不到能传给关闭工具的值。
- **给继承站点密码的账号写密码后，密码真的会被用到。** 账号处于「继承站点密码」或「引用别的账号的密码」时，登录时读不到自己的密码，`set_password` 写了等于没写。现在写完后改为使用自己的密码，并在返回里说明。
- **快照里的名字原样回传就能定位到元素。** 三种形态原来会断链：只有图标的按钮在快照里名字为空（名字在 `title` 里）；提交按钮型 `<input>` 的名字取成了它的 type（「submit」）；「`<label>` 记住我 `<input>`」这种标签包着控件的形态里，文字同时命中标签和控件，排在前面的是标签，往它里面输入输不进去。前两种取对了名字，第三种在同分时让控件优先。
- **`fill_browser_login` 失败时带一句说明。** 原因码 `reason` 保留，另加 `note` 说明原因与下一步。
- **读取类工具不回传密码框的内容。** 站点关着自动提交时，登录表单填好后停在页面上；这时 `read_browser_element` 与 `read_browser_attribute` 会把刚填进去的密码原样返回，流程的 `read` 步骤也会把它读进变量、随 `run_flow` 一起返回。现在两个读取工具对密码框只说明这里有一个密码（`inputType: "password"`、`secret: true`），流程的 `read` 步骤遇到密码框直接失败并说明原因。
- **AI 开页默认复用已录入的账号。** `open_browser_tab` 不带 `identityId` 时，会按地址找到同源站点的第一个账号，找不到再按 `siteId`；都不匹配才是一次性干净身份。返回值里的 `identityName` 和 `resolvedBy` 说明用了哪个账号、凭什么归的类。2.3.0 里不带 `identityId` 一律是干净身份，AI 得自己查出账号 id 再传进来。
- **AI 正在操作的页面和加载中的页面保持正常出帧。** 不在舞台上的页面平时停在窗口外来省资源，页面里的动画和 `requestAnimationFrame` 会降到约 1fps。AI 对它发命令期间、之后的一小段宽限里，以及页面正在加载时，这个页面的节点会贴回窗口边缘，滚动、动画结束后读取这类依赖画面的操作能拿到正常结果。
- **macOS 上窗口按钮不再压住账号条最左的入口。** 窗口左上角三颗按钮下面的留白挪到了首行的账号条上。

#### 新增

- **`launch_external_browser` / `stop_external_browser` / `stop_all_external_browsers`**。在用户的系统浏览器里为账号、为视图的每个成员、或为一次性干净身份开窗口，返回每个窗口的 `instanceId`；关闭一个或全部。这些窗口 AI 驱动不了，返回形状在三种开法下一致。
- **`close_browser_view`**。关闭内置浏览器里的一个视图：默认只关 AI 侧打开的页面，用户自己开的页面保留成独立页面；`mode: "all"` 连它们一起关。拆出到独立窗口的页面会先被收回。
- **`dock_browser_tab`**。把拆出到独立窗口的页面收回主舞台，见上文的不兼容变更。
- **`list_browser_engines`**。列出这台机器上可用的浏览器引擎，`launch_external_browser` 的 `engineId`、账号的 `engineId` 与设置项 `defaultEngineId` 都从这里取。
- **名字猜错了有指路。** 工具名对不上时，报错里给出最相近的几个名字；参数名对不上时，点名该工具真正的字段。
- **`get_workspace_summary` 带上内置浏览器里开着的页面与视图**，以及每个站点的账号列表。都不含密码；超过上限时截断并标注。
- **`open_browser_tab` 支持 `clean: true`**。地址属于已录入站点时默认会套用该站点的账号，之前没有办法在这样一个地址上看未登录的样子；传 `clean: true` 跳过账号解析，落在一次性干净身份里。它不能与 `identityId` 同给。
- **`resolve_browser_target`**（只读）。传一个地址，返回它属于哪个已录入的站点、这个站点下有哪些账号、建议用哪个 `identityId`。传入的账号不属于地址匹配到的站点时，换用该站点的账号、坚持用传入的账号两条路都列出来。
- **`wait_browser_condition` 与 `screenshot_browser_tab` 接受 `text` 简写**。其它定位工具都用 `text` 指元素上的文字，这两个工具的字段却叫 `elementText`。现在等文字、地址、值、响应时 `text` 等同 `expect`，等元素出现或消失时等同 `elementText`。截图还新增 `label` 定位。
- **要 `viewId` 的工具同时接受保存的视图定义 id。** 拿着 `list_views` 的结果去摆布局，原来会得到「视图不存在」。
- **`update_identity` 可以改额外登录字段 `extraFields`**，传空数组清空。

#### 变更

- **工具面的几条约定由测试守着**：对外广播的工具里只有 `launch_external_browser` 以 `launch_` 开头；操作单个页面的工具名字里都带 `browser`；`delete_*` 只用于删除工作区数据且必须 `confirm`；观察类工具都在只读档；描述里点到的名字必须是真实存在的工具。
- **描述与用词对齐了实际行为。** `move_browser_tab`、`drag_browser_element`、`read_browser_attribute` 的参数说明与真实参数一致；`find_browser_element` 列全了接受句柄的七个工具；用词与界面一致（账号、默认身份、干净身份、自建身份、登录状态）；设置项里枚举类的取值（布局、默认引擎、搜索引擎、新标签页背景）写进了参数说明。

### English

2.3.0 let an AI drive the browser end to end, but the tool surface it connects to (MCP) had a number of places that sent it down the wrong path: carrying on without a page id after opening one landed on the page the user was looking at, one job had three tools, descriptions named parameters that did not exist, and a guessed name got nothing but "no such tool". This release goes over the whole surface tool by tool and straightens it out. Some of it changes behaviour that was already released, so it ships as a minor version.

#### Breaking changes

Old names and old spellings keep working as compatibility: a tool's old name no longer appears in the tool list but can still be called, and old parameter names are still accepted as aliases. Only the items spelled out below need a change on the caller's side.

- **The external browser and in-app pages are two tool families.** `launch_view`, `launch_identity` and `launch_clean_session` are one tool, `launch_external_browser`, which opens windows in the user's system browser for a person to look at or for a fidelity check; `stop_instance` / `stop_all` follow as `stop_external_browser` / `stop_all_external_browsers`. All page work happens in the in-app browser with `open_browser_*` and `*_browser_*`. The three old names still work: without `external` they open in the in-app browser — in 2.3.0 they opened in the system browser by default, so calls that relied on that need `external: true`; with it they hand off to the new tool and return its shape.
- **`handle_browser_dialog` requires `accept`.** Leaving it out used to mean "OK", on a confirm: one missing argument was the same as pressing OK. It is refused now.
- **`pop_out_browser_tab` is no longer a toggle.** Calling it on a page that is already popped out does not bring it back; it returns `alreadyPoppedOut: true`, and the new `dock_browser_tab` docks it. Under toggle semantics the second call in a script undid the first.
- **`set_browser_layout` no longer sweeps the person's own pages into a view.** With no view on stage it groups only the pages the AI itself opened that sit in no view, and asks for a `viewId` when there are none. It used to group every page that was in no view, the person's included, and put them on stage.
- **Three tools change permission tier.** `screenshot_browser_tab` moves from run to read: a screenshot is an observation that touches neither the workspace nor the page, and an AI allowed only to read could read the text but not see the page. `set_browser_emulation` moves from write to run: it changes the page's environment, like the viewport does, not workspace data. `reload_browser_tab` now passes the origin gate like back and forward do: a reload drops unsaved input and can resend a form, while a page in the default identity could not be read out or gone back from, yet could be reloaded.
- **List tools return an object keyed by the collection.** `list_sites`, `list_identities` and `list_views` returned bare arrays; they return `{ sites }`, `{ identities }` and `{ views }` like the other list tools.
- **Action tools return `ok`.** Deletes return `{ ok: true, deleted }` (was `{ deleted }`); closing external windows returns `{ ok: true, instanceId }` / `{ ok: true, stopped }` (was `{ stopped: true }`); `set_password` returns `{ ok: true, siteId | identityId }` (was `{ stored: true }`); `link_identities_to_site` carries `ok` as well.
- **A call without `tabId` no longer lands on the page the user is looking at.** A page an AI opens stays off stage, and "omit it and the tool uses the active tab" meant an AI that opened a page and carried on without its id read, clicked and typed on the person's page. Omitting `tabId` now means the page the AI opened most recently; only an AI with no page of its own gets the person's page. Calls that relied on that need to pass `tabId`.
- **A batch of tools are renamed, and parameters name their object.** Renamed: `check_auth` → `check_identity_auth`, `set_tab_page` → `activate_browser_tab`, `wait_browser` → `wait_browser_condition`, `check_element_visible` → `check_browser_element_visible`, `export/import/preview_accounts` → `…_identities`, `detach_identity_reference` → `detach_identity_credentials`; `set_view_layout` is folded into `update_view` (they always edited the same view definition). Parameters: the `id` of `update_site` / `update_identity` / `update_view` / the `delete_*` tools / `save_flow` / `save_bookmark` / `run_flow` becomes `siteId` / `identityId` / `viewId` / `flowId` / `bookmarkId`; `activate_browser_tab` takes `tabId` instead of `pageId`, and `move_browser_tab` takes `anchorTabId` instead of `beforeOrAfter` (it always held the anchor tab's id); `set_password` takes `siteId` or `identityId` instead of `ownerKind` + `ownerId`. Old parameter names are still accepted as aliases; giving an alias and the canonical name with both set is refused.

#### Fixed

- **After signing in, a page opened for an account comes back to the address that was asked for.** A signed-out account's page is first taken to the login page; it used to land on the account's start page afterwards, and the address the caller named was lost. Every entry point, in the UI and for the AI, behaves the same way.
- **Opening a page says what the sign-in step is doing.** The login pipeline can take the page away only after `open_browser_tab` has returned, so the caller's next read could be of a page it never asked for. The result's `login` now says: signed in; signing in (and coming back to the address asked for); form filled but not submitted (the site has auto-submit off); or unknown.
- **`check_identity_auth` looks at the in-app page first.** The in-app browser and external windows keep separate sign-in states, and an AI's pages all live in the in-app browser; the check used to ask only the external browser, so an in-app page could be signed out while the answer said signed in. When the account has a page open in the in-app browser the check runs there, and the result's `surface` says which set was looked at. A page that is open but cannot be checked answers `unknown` instead of switching to the other set to produce an answer.
- **The page id is really in the result.** `open_browser_tab` always said it "returns tabId" while the result only carried `id`. It and `navigate_browser_tab` now carry `tabId` at the top level.
- **Closing an external window no longer reports a window it never closed.** When the window is already gone, or the id is an in-app tab's `instanceId` (the tool closes external browser windows only), it used to answer "stopped" regardless; it now returns `ok: false` with the reason. `launch_external_browser` also returns each window's `instanceId`, which was missing and left nothing to pass to the stop tool.
- **A password written for an account that inherits its site's password is actually used.** In inherit or reference mode an account's login never reads its own password, so `set_password` wrote something that was never used. It now switches the account to its own password and says so in the result.
- **A name in the page snapshot works as `text` when handed straight back.** Three shapes used to break that chain: an icon-only button came back with an empty name (it was in `title`); a submit input's name came back as its type, "submit"; and in "`<label>` Remember me `<input>`" the text matched both the label and the control, the label won, and there was nothing to type into. The first two get the right name; on a tie the control now wins.
- **`fill_browser_login` explains a failure.** The `reason` code stays, and a `note` says what happened and what to do next.
- **Read tools no longer return what is in a password field.** When a site has auto-submit off, the login form stays on the page after it has been filled; `read_browser_element` and `read_browser_attribute` would hand back the password that had just been typed, and a flow's `read` step would read it into a variable and return it with `run_flow`. Both read tools now say only that there is a password (`inputType: "password"`, `secret: true`), and a flow's `read` step fails on a password field with the reason.
- **`open_browser_tab` reuses a stored account by default.** Without `identityId` it picks the first account of the site whose origin matches the URL, then falls back to `siteId`; only when nothing matches does it open a throw-away clean identity. The result carries `identityName` and `resolvedBy`. In 2.3.0 a call without `identityId` was always clean, so an AI had to look up the account id itself.
- **A page an AI is driving, and a page that is still loading, keep rendering at full rate.** Pages off stage normally sit outside the window to save resources, which drops their animations and `requestAnimationFrame` to about 1fps. While an AI is sending commands to such a page, and for as long as the page is loading, the page's node is brought back to the window's edge, so reads taken after an animation return real results.
- **On macOS the window buttons no longer cover the leftmost entry of the account bar.**

#### Added

- **`launch_external_browser` / `stop_external_browser` / `stop_all_external_browsers`.** Open windows in the user's system browser for an account, for each member of a view, or as a throw-away clean identity, and get each window's `instanceId` back; close one or all. An AI cannot drive these windows. The result shape is the same for all three ways of opening.
- **`close_browser_view`.** Closes a view in the in-app browser: by default only the pages the AI side opened, leaving the person's own pages as loose pages; `mode: "all"` closes those too. A page popped out into its own window is brought back first.
- **`dock_browser_tab`.** Brings a popped-out page back to the stage; see the breaking change above.
- **`list_browser_engines`.** Lists the browser engines on this machine; the ids are what `launch_external_browser`'s `engineId`, an account's `engineId` and the `defaultEngineId` setting take.
- **A misspelled name gets a pointer.** An unknown tool name comes back with the closest real ones; an unknown parameter comes back naming the field the tool actually takes.
- **`get_workspace_summary` includes the pages and views open in the in-app browser**, along with each site's accounts. No passwords; long lists are truncated and flagged.
- **`open_browser_tab` takes `clean: true`.** An address that belongs to a recorded site adopts that site's account by default, so there was no way to see such a site signed out. `clean: true` skips the account lookup and opens in a throw-away clean identity. It cannot be combined with `identityId`.
- **`resolve_browser_target`** (read-only). Given a URL, it returns which stored site the URL belongs to, the accounts under that site, and the `identityId` it recommends. When the passed account belongs to a different site than the URL matches, it lists both options: the site's own account, and the one that was passed.
- **`wait_browser_condition` and `screenshot_browser_tab` take `text` as a shorthand.** Every other locating tool uses `text` for the words on an element; on these two the field was `elementText`. `text` now stands for `expect` when waiting for text, a URL, a value or a response, and for `elementText` when waiting for an element to appear or disappear. The screenshot also takes `label`.
- **Tools that take `viewId` also accept a saved view's definition id.** Laying out with a result from `list_views` used to answer "view not found".
- **`update_identity` can edit the extra login fields, `extraFields`**; an empty list clears them.

#### Changed

- **A few rules of the tool surface are guarded by tests**: among advertised tools only `launch_external_browser` starts with `launch_`; every tool that works on a page has `browser` in its name; `delete_*` is reserved for removing workspace data and always requires `confirm`; observation tools are all in the read tier; a name a description mentions has to be a tool that exists.
- **Descriptions and wording match what the tools do.** The parameter notes of `move_browser_tab`, `drag_browser_element` and `read_browser_attribute` match their real parameters; `find_browser_element` lists all seven tools that accept a handle; the wording follows the UI (account, default identity, clean identity, custom identity, sign-in state); and the settings whose values are enums (layout, default engine, search engine, new-tab background) state them in their parameter notes.

## [2.3.0] - 2026-11-22

这次更新做了两件大事：**AI 能完整操作浏览器了**；**产品整个简化了一遍**。

**一、AI 能完整操作浏览器了。** 之前 AI 只是「能读写页面」——读内容、点按钮、填表单，复杂一点的动作就得人接手。这一轮把动作层补齐：悬停、滚动、拖拽、文件上传、前进后退刷新、JS 弹窗的读取与应答、组合键；看得更多：网络请求、可读的控制台、性能统计；定位更稳：元素句柄跨页面重渲染复用、表单按字段精确填充、命中歧义如实告警；流程能编排：`script` 步骤写循环与条件，原始 CDP 留作三档白名单的逃生口，一个标签页能做什么一次查清。给 AI 一个测试环境和超管账号，它能把租户账号建齐存好——从头到尾不用人守着。

**二、产品整个简化了一遍。** 主窗口就是浏览器：首行是账号条与标签，第二行地址栏，下面整幅页面。账号按站点分组住进一个面板，打开是「启动」脸——点账号进站点；切到「编辑」脸才是管理。站点不再是独立的一页，标签退役成站点分组，书签、消息、流程这些内容页并入设置。视图、布局、运行栏、档案这些要学才能懂的概念全部退场，词表统一成「账号」与「身份」两个词。会用浏览器就会用它：开一个账号是点一下的事，几个账号并排靠多开窗口与拆出页面。

数据格式向后兼容：旧工作区直接打开，导入导出不受影响。

### 中文

#### 新增

- **补齐动作缺口**：悬停、滚动、组合键、前进/后退/刷新、JS 弹窗的读与答、文件上传、拖拽、复选框设值、元素信息读取、元素裁剪截图。每一项都配了 e2e，断言的是「页面真的变了」而不是「工具返回了 ok」。
- **网络观察**：`read_browser_requests` 读回页面已收集的 fetch / XHR（地址、方法、状态码、耗时），只读不清空，可按 URL 子串、方法、状态码过滤，并带出已发出还未返回的请求；`wait_browser` 与流程的 `wait` 步骤多了 `load`（文档加载完成）与 `response`（某个请求返回且状态码匹配）两个等待条件。
- **环境模拟**：`set_browser_emulation` 按键设置或清除时区、CSS 媒体类型、断网与地理位置，四项互相独立，返回当前生效的全部模拟项，标签页关闭即全部丢弃。geolocation 只提供坐标，不授予权限——页面没被用户授权时它的定位 API 仍会被权限检查拦下。
- **元素句柄**：`find_browser_element` 按语义条件（文字包含 / 文字排除 / 可见 / 第 N 个）定位并返回句柄，点击、悬停、输入等动作工具可以用句柄代替定位字段。页面重渲染后句柄经文本特征对齐仍指向同一元素，导航即失效；既有工具的定位方式保持不变。
- **流程的 `script` 步骤**：一段 JS 跑在 `node:vm` 里做循环、条件与计算，能调用的原语就是流程动作集（`login` 与原始 `cdp` 不在其中）。vm 是能力边界而非硬沙箱——构造器逃逸实测可达，这条边界写进了工具描述与文档，真正的防线在 MCP 权限档位。
- **能力查询**：`read_browser_capabilities`（read 档）一次读出当前标签页支持哪些动作，表面的可选能力是实测检查的结果。
- **流程的原始 CDP 步骤**：`cdp` 步骤可以跑协议层命令，但要先过三档白名单——只作用于当前页面的默认开放，改网络与设备模拟的需要在设置里开启，跨身份与影响整个进程的一律拒绝且不可解锁。一趟流程用超过两次会提示可能缺一个封装动作。
- **`run_flow` 的 `timeoutMs`**：默认 120 秒、上限 10 分钟，由调用方指定。
- **再启动一次 Ensemble，就是「新开窗口」。** 单例锁被一个活实例持有时，第二个进程不再是报错退场：它把当前工作区种子化成一个新的窗口目录——站点、账号、书签与保存的密码都带着走，指南已读标记同步过去，新窗口不重播使用指南——然后拉起独立进程、自己退出。应用菜单的「新开窗口」、再次启动、Windows 任务栏右键的「新开窗口」三条入口走同一条路径。托盘属于第一个实例：子窗口不再各建一个托盘图标。托盘菜单在每次展示时现建——主窗口和所有新开窗口都在列表里，几个窗口就几项，选一个把它提到最前；右键弹出的也是这份实时列表，不再是启动时的快照。子窗口没有托盘可回，关窗即退出，「关闭进托盘」对它不生效。
- **实例拆出到独立窗口**。页面可从标签右键菜单拆到独立的 OS 窗口，配合系统分屏与多显示器并排观察；点击标签条里的它即唤到前台，右键菜单的「拆回」或直接关掉弹窗，页面自动回主舞台。同一实例同时只允许一个拆出窗口；空白页没有内容可搬，不提供拆出。拆出即页面重载：SPA 内存态不保留，登录态与存储随会话分区保留。MCP 侧新增 `pop_out_browser_tab`（run 档）。
- **顶层两行定形：账号与标签同排，地址行整宽在下**。窗口首行左半是账号条、右半是页面标签，地址行整宽占第二行，舞台拿到下面的整幅宽度。账号条按内容撑开、超出横向滚动；页面标签按标题撑开（上限 184px），放不下时整行横向滚动，而不是把每个标签一起压到只剩三个字。左栏与它的折叠开关一并撤除——它既长期占着页面一条像素，又只够显示十个字左右的名字。
- **账号栏默认收起，开关在标签行最左端**。开窗时没有任何账号在运行，而这一栏是「切换正在跑的账号」用的，所以它默认不占位置，窗口就是一个干净的浏览器。开关放在每款浏览器都放侧栏按钮的地方——标签行最左端；展开状态记住，常用的人不必每次重开。浮层的左偏移跟着一起变：栏收起时它从窗口左缘开始。
- **账号条目改右键关闭**。常驻的小叉在条目宽度下要占掉一段名字，而且很容易误点；关闭一个会话本来也不是随手动作，现在放在条目的右键菜单里，和浏览器里关标签同一个手势。系统浏览器实例的菜单项叫「停止」。
- **AI 状态点扩到页面标签，并改成「有动才显示」**。账号条回答「AI 在不在这份账号上」，标签要回答「在不在这一个页面上」——一个账号可以开三页而只有一页在被驱动，所以状态按页记录（日志本来就带 tabId）。标签静止时不画任何点：一个常亮的灰点等于让每个标签多长一颗天天要读的图标，却什么也没说。
- **状态点的悬停说明挂在整条上**。角标只有 6px，要求指针停在角上才能知道它什么意思，等于没解释。现在悬停给一层：同色小点、一句状态（「AI 正在操作」/「AI 最近操作 · 时间」）、完整账号名，以及冻结说明。标签的悬停同理由原生 `title` 换成应用自己的层，因为它要带那颗点、还要给出页面标题与地址。
- **账号自带独立登录态，身份统一管理**。每个账号的登录数据（Cookie、会话）各自独立保存，新建账号不再问隔离：说明与「清除会话数据」收进账号表单的高级折叠项，默认收起。没有账号的页面——新标签页、书签、地址栏输入——统一落在默认身份。身份的写操作（新建、改名、设为默认、删除）在账号面板编辑视图左栏的「全局」组里，每行的写操作悬停才出现；设置页的独立管理页撤除。检测到存量的自建档案时，设置页会出现一次性迁移向导：可合并（磁盘数据保留，已登录页面需重新登录），也可选择保留并不再提示。
- **站点成为账号的分组，站点页退役**。站点不再是独立的页面，而是账号页上的分组头：组头显示站点名、地址与所属分组，展开就是它的账号；「新建站点」按钮就在账号页上，站点与分组的编辑也在原地完成。账号归属于唯一的站点，不再需要先理解「站点」和「账号」两个并列概念。
- **标签改称站点分组，只作用于站点**。原来的标签现在叫站点分组，只用来给站点归类；账号与视图上的标签在读入时丢弃——它们本来就跟着站点走，账号页的分组也一直按站点划分。
- **账号页分启动与编辑两张脸**。打开账号面板看到的是启动视图：站点是分组标签，账号是瓦片（头像 + 名字 + 状态点），点一张就打开那个账号——这是打开这个面板几乎每次的目的。开关切到编辑视图，那里才是行列表：角色、密码状态、运行状态、每行操作、筛选、批量选择、会话健康，以及新建账号与新建站点的入口。所有写操作都留在编辑视图，因为一张既能启动又能编辑的瓦片，一半的点击会做错事。
- **账号页改成主从两栏（级联面板）**。左栏是「身份 + 站点」列表，右栏是选中站点的账号：启动视图里是瓦片，编辑视图里是表格。一个站点在左栏只占一行，与它有几个账号无关，所以站点变多只是列表变长，不会把整页推下去；两栏各自滚动。
- **账号页的搜索同时匹配站点**。账号名在不同站点上高度重复（每个系统都有一个「管理员」），只按名字搜等于问「这十二个管理员是哪个」。现在搜站点名或地址也会命中该站点下的账号，两件事一起做，用户不必先想「我在搜哪种东西」。
- **账号浮层顶部一行身份 chip，新建直达空白**。默认身份、干净身份与自建身份各占一枚 chip，点一下就在该身份里开一个空白页；干净身份排在最后、用虚线画，因为它是一次性的那个。新建页面的主按钮直接开一张空白页：不预选站点、不弹账号面板；要按站点或账号开页时，再从账号面板走明确的一步。
- **站点按名称排序**。站点曾经靠拖拽手柄排顺序，那是「两个站点谁在上」这种没人能预测的记忆负担；现在一律按名称排，重命名后立刻重排，列表对每个人都是同一个顺序。
- **更多退出舞台，内容页收进设置**。书签、消息、流程与站点分组都搬进设置页，设置页的 tab 分成「偏好」（通用、引擎、凭据、数据、MCP、关于）与「内容」两组。AI 记录留在地址栏旁的按钮里：面板只列最近几条，「查看全部」把同一份日志摊开在浮层里，看的地方还是浏览器上方。
- **词表统一为身份与账号**。隔离容器（一个独立 Cookie 罐子）在界面上叫**身份**：默认身份、干净身份、自建身份；站点下的条目叫**账号**。原来的「会话」「档案」两个词退役，包括工具栏与面板标题、服务端报错、MCP 工具描述。存储字段与 id 不变——那是磁盘上已有数据的键，改词不改数据。
- **地址栏的新建按钮撤除**。工具栏原有「+ ▾」两半按钮（主半开空白页、箭头半开账号选择窗）。页面、身份、站点账号是同一个问题的三个答案，而它们都住在首栏那条清单里：空白页走标签条自己的「+」，身份走账号条左侧的加号，站点与账号走账号面板。
- **批量启动两张脸都有**。启动视图右栏控制行最右是勾选入口，进入后原地换成操作条；勾选只属于当前站点与当前那张脸，切站点或切面时清空；已在运行的账号自动跳过。
- **打开页面即收起浮层**。点账号、点身份、批量启动之后浮层自动关闭，内置与外置两种表面一致——打开浮层是为了开一个页面，页面出来了就不该再多点一次关它。
- **浮层标题栏真正成了标题栏**。它原来只有一个「×」贴在右上角，整条带子空着——用户看不出这个浮层叫什么、为什么在那里结束。现在左侧是标题「多账号」，右侧依次是视图开关、编辑视图下的新建账号与新建站点、以及关闭。
- **浮层里的版式按浮层重排**。这个浮层原来套用的是整页的管理台版式：标题「账号」和副标题「4 个账号」在打开它的按钮已经写明名称、筛选标签已经带着数字的情况下，只是每次多读两行字，现在不再单独占一行（名称进了浮层标题栏）；筛选、搜索与列表级操作收进一行，搜索框吸收多余宽度，不再换行把某个按钮挤到第二排；站点分组之间改用留白分层——组头之上 28px、之下 6px——不再是一条下划线紧贴着下一张表的表头。分组筛选条只在一个以上分组时出现，一个分组不构成选择。
- **账号面板的模式开关加回文字**。只有两个图标时，网格与铅笔都是猜——铅笔可能是「编辑这个账号」也可能是「编辑这份清单」。现在写「启动视图」「编辑视图」，图标留作前导标记。
- **点击浮层外任何位置都能关闭**。遮罩原本只盖页面区域，左栏与地址栏留了活口；实际上浮层占 60% 宽，用户想关它时瞄的是「不在浮层上」，那两条边正好是点空失败最多的地方。现在遮罩铺满整窗。
- **多选条收成一行**。它原来有强调色的淡底、边框和圆角，一个模式提示读起来像警告，「⋯」与取消图标还沉进那层色里看不见。现在底色与边框回到中性灰，靠「已选 N」和强调色的启动按钮与列表区分。
- **使用指南按当前界面改写**。第 2 页从「两套体系」的词汇课换成「账号一键进站点」；隔离页按身份词表讲述——每个身份都是一个独立的浏览器；并排对比一页不再画四格网格（舞台已收成单页），图与文字都改成「拆出两个窗口并排摆放」。看过旧版指南的会看到新版。
- **README 与介绍页按当前界面重写，并收紧成一份快速上手**。视图、布局、运行栏、左侧导航这些已经不存在的说法全部退场；旧宣传语的「一屏同时在线」改成「同时在线」——并排靠多窗口与拆出页面承接。README 删去场景表与技术架构两节，能力一行一条；介绍页删去「适用场景」一节与平铺示意图（该能力已随布局退场），能力卡片从十三张收成八张，「更新说明」改回应用内自动更新的现状，导航里不再有指向已删区块的死链。
- **关闭和打开一样有动画了**。下拉框、应用菜单、AI 面板、消息铃铛、下载、视口菜单、地址建议、账号面板的锚定面板、书签夹飞层、右键菜单与 toast 之前都是「出现有动画、关闭瞬间消失」：入场动画挂在面板自己的样式上，关闭却是一帧卸载。现在入场与出场成对，出场用更快的令牌；身份浮层壳的出场是滑出整个窗宽。契约测试守护「每个入场都有配对出场」。
- **新标签页的引擎下拉、背景色板与书签建议，点击浮层外即收起**。工具栏菜单和各下拉早已如此，空白页自己的三处漏了网；三处互斥，开一个收另一个。

#### 修复

- **点击已拆出的标签现在会把弹窗唤到前台**。标签条点击已拆出的页面走「唤起弹窗」，之前只有 restore 和 show：最小化的能回来，但被压在主窗口后面的弹窗，show() 是空操作、focus() 在 Windows 上常被前台策略拒绝，点了像没点。现在补上 moveTop()，还原、显示、置顶、聚焦成套。
- **拆出窗口在开发模式下黑屏，十秒后自动收回**。dev 的 `ELECTRON_RENDERER_URL` 没有尾斜杠，弹窗容器页被拼成 `http://localhost:5174popout.html` 这样的非法地址，加载失败又被静默吞掉——窗口只剩背景色，挂载请求等一个永远不会应答的渲染层，超时后整窗回收，看起来就是「拆出失败、页面没动」。打包版走文件路径不经过这里，所以 e2e 一直是绿的。现在 URL 按基准解析，容器加载失败当场销毁窗口并把失败报给调用方。
- **一次 `confirm()` 让页面「死了」30 秒**。JS 弹窗打开期间页面完全阻塞，触发它的那条输入命令永远不会返回，之后的读页面全部超时——调用方看到的是「点了没反应、选择器写错了」。现在弹窗一出现就被记账，页面动作在发命令前就报错并点名弹窗类型与内容；无人回答时 30 秒自动取消。
- **流程超时被写死**。`run_flow` 之前无论调用方怎么给都用两分钟，慢操作必然失败而工作仍在后台跑；`wait` 步骤还会用一个 30 秒的等待吃掉整个流程预算，然后把错误报成「条件没满足」。
- **元素截图按设备像素而不是 CSS 像素输出**。1.5 倍屏上 200×80 的元素截出来是 300×120。
- **`wait_browser` 与 `check_element_visible` 可用元素句柄，失效的定位不再被静默吞掉**。之前观察类工具走的是与动作工具不同的定位路径：传进来的 `handle` 字段被当普通字段忽略，句柄在页面重渲染后失效会被降级成 `exists: false`、或被当成「条件未满足」磨到超时。现在两者与动作工具共用同一条句柄解析路径，句柄失效照常报错并点名原因。
- **定位命中多个时如实告警、未知参数在入口拒绝、`text` 定位覆盖有自身文字的非交互元素**。之前直连定位命中多个会静默点第一个，调用方无从知道页面里还有别的同款；schema 没声明的字段被静默忽略，写错字段名（例如把 `hasText` 传给动作工具）等于什么都没传，可能点错目标；`text` / `role` 只匹配可交互元素，文字写在容器上的按钮与可点击区块定位不到。现在多匹配仍点第一个但返回 `warning` 写明匹配数；未知字段报错并列出字段名，`find` 专属的收窄字段传错工具会被点名去处；`text` / `role` 同时匹配可交互元素与有自身文字的可见元素（纯容器不算）。
- **`select` 按 option 精确匹配且失败必报，label 绑定不再把值写进相邻字段**。之前 option 匹配是子串式的模糊命中，选错也不报错；裸表单里 label 按文档序取第一个控件，账号、密码、备注连排时值常被填串。现在 option 按文本精确匹配（折叠空白，不再子串），匹配不到报错并给出可选列表；label 绑定取离标签最近的控件而不是文档序第一个。
- **动作返回与页面真相对齐**。之前点击的 `hit` 在松开后回读，页面在点击处理里替换 DOM 时会误报 miss；`scrolled` 回报的是发出去的位移而不是容器实际滚动的差值；拖拽只说「做过了」，页内有没有收到 drop 无从知道；`Ctrl+A` 这类编辑组合键只派发了键盘事件，页面没有全选。现在 `hit` 以按下瞬间为准、另给松开后的 `hitAfter`；`scrolled` 等滚动稳定后回读容器位置取真实差值；拖拽返回 `dropped` / `dropAt` / `droppedAtTarget` / `reordered`，页内没收到 drop 或坐标异常时 `warning` 说明且不算成功；常见编辑组合（Ctrl+A/C/X/V/Z、Ctrl+Shift+Z）随 keyDown 派发 Chromium 编辑命令，效果对后续输入可见。
- **动作触发弹窗时毫秒级返回，无人再替调用方抢答**。之前一条输入命令触发 alert / confirm 会挂到命令上限才超时，超时与流程预算的清理路径还会顺手把弹窗答掉；被 beforeunload 拦下的导航让页面看起来卡死；弹窗挂起时 CDP 会话分离，弹窗以原生对话框漏到桌面。现在触发弹窗的动作在弹窗打开瞬间返回，`dialog` 带类型与内容、`hint` 指引先答；工具超时一律不动弹窗，自动取消只剩「超预算无人应答」一条路；被 beforeunload 拦下的导航快速返回 `cancelled: "beforeunload"`，页面留在原地可继续操作，`read_browser_dialog` 标出 `pageBlocked: false`，`handle_browser_dialog` 可答去留（接受即重发导航并等它完成）；弹窗挂起期间会话保持附加。
- **截图文字可读、元素裁剪不再出黑图**。headless 透明窗口下无背景页面的整页截图是垫黑的透明图，页面上的 label 与标题读不出来；fit 缩放页面的合成器只覆盖布局视口大小，元素截图底部落在透明带里直接出黑图；页面 zoom 不为 1 时裁剪范围还会把 zoom 烘进换算，截到的区域整体偏移。现在带 alpha 的 PNG 落盘前合成到白底（等价浏览器对无背景页面的呈现），zoom 不为 1 的裁剪在布局锁定期内测量并截图，fit 页面强制重光栅化后再读像素。
- **流程步骤的地址按站点根拼接、`login` 步骤报告做了什么、步骤枚举报错带步骤序号**。之前步骤里 `/list` 这样的路径按 URL 标准语义盖掉站点的路径前缀（baseUrl 是 `…/app` 时落到 `…/list` 而不是 `…/app/list`）；`login` 只返回 ok，填了有没有提交要自己猜；`action` 写错时 zod 原文既不指出第几步也不是业务语言。现在 `/` 开头的路径拼在站点根上，`login` 返回「已填入并提交，等待跳转」或「站点未开自动提交，需自行点击」这样的一行结果，枚举报错写成「第 N 步（action）只支持 …，收到 …」。
- **`read_browser_console` 的对象参数可读、宿主自身的警告默认不收录、性能统计不再被空闲稀释**。之前 console 打出来的对象永远是 `[object Object]`；Electron 未打包时的安全警告混进页面日志分不清来源；`measure_browser_performance` 的统计窗口在没人观察时也一直往前滚，一次短暂的满载被长段空闲摊平。现在对象参数在页内序列化成单行（一到两层属性、数组列元素、循环引用与超长截断标注）；宿主输出默认排除并报 `hostHidden` 计数（`includeHost: true` 可收回）；采样窗口随 AI 活动续期，返回本次观察区间与缓冲区全窗口两套统计。
- **实例锁在崩溃 / 强杀后自愈，被活进程持有时明确报因**。之前锁文件残留会让下一次启动反复失败，报错也不说锁在谁手里。现在锁文件独占打开，读到死进程的残留直接清掉再启动；锁被活进程持有时报出 PID，说明已有实例在跑并给出锁文件路径。
- **静音图标只在出过声的页面显示，AI 不再静音从未出声的页面**。之前标签条的声音图标只看当前的 `audible` 标志，页面一停声图标就消失——静音着的页面反而看不见图标；AI 操作页面会顺手静音，包括那些从来没出过声的页面。现在「出过声」作为页面一生的状态被记住并决定图标（静音与否都显示）；AI 的自动静音只落在正在出声的页面上。
- **登录捕获判定收紧，非登录表单不再提示保存账号**。之前页面上有一个密码框就可能触发保存提示，注册（双密码框确认）、改密、确认框旁重输密码这类形态都会弹出来，攒下半成品的账号。现在只有密码框自己的表单里带着账号字段、提交意图也来自同一表单时才捕获；空账号或空密码、金额确认框旁的密码框都被排除。

#### 优化

- **地址栏与搜索框的聚焦效果改为一笔画到底**。原来是描边绕外框跑一整圈（500ms）、再等 350ms 才淡入稳定态，点进去将近一秒才「亮好」。现在改成上下两条边同时从左端向右铺开，170ms 到位，铺满即是终态，没有第二段。竖边不再绘制——输入框本来就嵌在一行里，四面封口会读成第二个边框。
- **MCP 返回体瘦身**。列表返回封顶：`list_flows` 流程多于 50 条时返回前 50 条并标 `truncated`，步骤值截到前 200 字符、超 60 步截到 60（`run_flow` 用完整定义，不受预览截断影响）；书签只回 `hasFavicon` 标记，图标内容不再进上下文；浏览器状态类返回只保留决策字段，图标 data: URL、窗口几何、缩放等渲染层数据不出走；`evaluate_browser_page` 返回值超过 64KB 时拒绝返回并说明，先在表达式里聚合或分页再取小结果。
- **`run_flow` 的 `click` / `fill` 改为调用与工具相同的实现**。两份逐行相同的代码合并成一份，流程自动继承「点击落点」诊断。
- **e2e 的 CDP 客户端抽成一份**。43 个脚本曾各自内联一份约 27 行的 WebSocket 客户端，29 份字节级相同——现在统一在 `scripts/lib/e2e-cdp.mjs`，截图、解析与代理脚本里剩下的内联客户端也一并归并。
- **README 截图重出，设备度量覆盖首次真正生效**。截图脚本的 `Emulation.setDeviceMetricsOverride` 把参数名写成了 `deviceScale`（正确名是 `deviceScaleFactor`），这条命令一直被协议拒绝；旧内联客户端把协议错误吞成 `undefined`，脚本对失败毫无察觉。换用公共客户端后错误直接报出，修正参数名后全量重出 45 张，两张清单早有而文件缺失的引导页图一并补齐。
- **账号页收成一套表格，分组头与表头不再叠两层线，操作列也不再又宽又乱**。
  - **「列表 / 表格」两态合并为表格**。两者共用同一份行标记、同一条网格线，差别只有 6px 行距和一行列头——不是两种视图，是同一个表格少画一行字。切换按钮与两项设置随之删除。
  - **站点作为分组头，不再另起一页**。原先站点页与账号页各自画一遍表头，站点分组的分割线又叠在表头上；现在站点就是账号页上的分组头，一行承担站点名、地址、所属分组与「新建账号」入口，下面直接排它的账号，只有一层列头。
  - **操作列不再又宽又乱**。账号行的三个文字动作与站点行上的新建入口都改成了图标按钮，同一簇里不再混两种宽度和两种字号；整簇右对齐贴齐列尾，腾出来的宽度还给地址、角色与状态这些要读的列。

### English

This release does two big things: **the AI can now operate the browser end to end**, and **the product itself got a full simplification pass**.

**One — the AI can operate the browser completely.** Until now an AI could read a page and click around; anything more complex handed control back to a person. This wave fills in the action layer — hover, scroll, drag, file upload, back/forward/reload, reading and answering JS dialogs, key combinations. It sees more: network requests, readable console output, performance statistics. It aims more reliably: element handles that survive page re-renders, form fields filled by their labels exactly, honest warnings when a locator matches several elements. And flows compose: a `script` step for loops and conditions, raw CDP kept behind a three-tier whitelist, and one call that reports what a tab supports. Give it a test environment and a super-admin login, and it sets every tenant account up on its own.

**Two — the product got simpler.** The main window is just a browser: the first row holds the account bar and the tabs, the second the address bar, and the page fills everything below. Accounts live in one panel grouped by site, which opens on a launch face — click an account to open it — with an edit face for management. A site is no longer a page of its own, tags retired into site groups, and bookmarks, messages and flows moved into settings. Concepts that had to be learned — views, layouts, the running dock, profiles — are gone; the vocabulary is down to two words, "account" and "identity". If you can use a browser you can use it: opening an account is one click, and side-by-side comparison rides on extra windows and popped-out pages.

Workspace data stays backward compatible: old files open as-is, and import and export are unaffected.

#### Added

- **The missing actions**: hover, scroll, key combinations, back/forward/reload, reading and answering JS dialogs, file upload, drag, setting a checkbox, element info, and element-clipped screenshots. Each has an e2e that asserts the *page* changed rather than the tool returning `ok`.
- **Network observation**: `read_browser_requests` returns the page's collected fetch / XHR traffic (URL, method, status, duration) without clearing it — filterable by URL substring, method and status code, and including requests that are still in flight. `wait_browser` and a flow's `wait` step gain two conditions: `load` (the document finished loading) and `response` (a request came back, optionally with a matching status code).
- **Environment emulation**: `set_browser_emulation` sets or clears time zone, CSS media type, offline and geolocation per key, the four independent of each other; it reports everything currently in force, and closing the tab drops all of it. Geolocation supplies coordinates only, not permission — a page the user has not authorized still hits the permission check.
- **Element handles**: `find_browser_element` resolves an element by semantic filters (has text / excludes text / visible / nth) and returns a handle, and the action tools (click, hover, typing and so on) accept a handle in place of the targeting fields. After a re-render the handle follows the same logical element by matching its text; a navigation invalidates it. How the existing tools target elements is unchanged.
- **A flow's `script` step**: a piece of JS runs inside `node:vm` for loops, conditions and arithmetic, and the primitives it can call are exactly the flow actions (`login` and raw `cdp` are not among them). The vm boundary is a capability boundary, not a hard sandbox — the constructor escape is reachable in practice, and that limit is stated in the tool description and the docs; the real line of defence is the MCP permission tier.
- **Capability query**: `read_browser_capabilities` (read tier) reports in one call what the current tab supports; the optional capabilities of a surface come from live checks.
- **A flow's raw CDP step**: a `cdp` step can run protocol commands, but only through a three-tier list — commands that act on the current page are open, network and device emulation need a setting, and anything that crosses identities or affects the whole process is refused and cannot be unlocked. More than two raw commands in one flow produces a note that an action is probably missing.
- **`run_flow`'s `timeoutMs`**: defaults to two minutes, capped at ten, chosen by the caller.
- **Launching Ensemble again *is* "new window".** When the singleton lock is held by a live instance, the second process no longer exits with an error: it seeds the current workspace into a new window directory — sites, accounts, bookmarks and saved passwords come along, the guide-read flag travels with them so the tour never replays — then starts a detached child and quits. The app menu's "New window", a second launch, and the Windows taskbar's right-click "New window" all take the same path. The tray belongs to the first instance: spawned windows no longer build one each. The tray menu is built at the moment it is shown — the main window and every spawned window are in the list, one entry per window, pick one and it comes forward; the right-click menu is the same live list, not a startup snapshot. A spawned window has no tray to come back through, so closing it quits, and "close to tray" does not apply.
- **Pop a page out to its own window.** A page can move to its own OS window from the tab's context menu for side-by-side comparison via system split screen or multiple monitors; clicking its tab brings the window forward, and closing the popout docks the page back on stage. One popped-out window per instance. A blank page has nothing to move and is not offered. Popping out reloads the page: SPA in-memory state is not kept, but signed-in state and storage stay with the session partition. New MCP tool `pop_out_browser_tab` (run tier).
- **The top two rows are settled: account bar and tabs share the first row, the address row spans the full width below.** The account bar takes the left of the first row and the tab strip the right; the address row owns the second line whole, and the stage gets everything underneath. The account bar sizes to its content and scrolls horizontally when it runs out; page tabs size to their titles (capped at 184px), and when the row runs out it scrolls sideways instead of squeezing every tab down to three characters. The left column and its collapse toggle are gone — it held a permanent pixel of the page and still only fit about ten characters of a name.
- **The account bar starts collapsed, and its switch is the tab strip's leftmost control.** A fresh window has no running accounts, and the bar exists to switch between them — so by default it takes no room and the window is just a browser. The switch sits where every browser puts a sidebar toggle; the open state is remembered, so anyone who works with it does not reopen it every launch. The floating pane's left offset follows: with the bar hidden the pane starts at the window's left edge.
- **Closing an account entry moved to the right-click menu.** A permanent small cross cost the entry a stretch of its name and was easy to hit by accident; closing a running session was never a casual gesture, and it now lives in the entry's context menu — the same gesture as closing a browser tab. On a system-browser instance the item reads "Stop".
- **AI state dots extend to page tabs, and only show when there was motion.** The account bar answers "is the AI on this account"; a tab must answer "is it on this page" — one account can have three pages with only one being driven, so the state is per page (the log already carries tabId). A still tab draws nothing: a permanently grey dot would be an icon every tab grows and you read every day, saying nothing.
- **The dot's hover explanation hangs off the whole row.** A 6px corner badge asks you to park the pointer exactly on the corner to learn what it means — that is no explanation. Hovering now opens a layer: a dot in the same colour, one line of state ("AI is operating" / "AI last operated · time"), the full account name, and the freeze note. The tab's tooltip likewise moved from the native `title` to the app's own layer, because it carries the dot plus the page title and address.
- **Accounts carry their own sign-in state, and identities are managed in one place.** Every account keeps its own cookies and session data, so creating an account no longer asks about isolation: the note and "clear session data" live in a collapsed advanced fold of the account form. Account-less surfaces — new tabs, bookmarks, typed addresses — land in the default identity. Identity writes (create, rename, make default, delete) live in the accounts pane's edit face under a "global" group in its left column, with per-row actions appearing on hover; the separate management page in settings is gone. When pre-existing created profiles are detected, Settings offers a one-time merge wizard: merge them (data stays on disk; signed-in pages will need to sign in again), or keep them and never ask again.
- **A site is an account's group, and the sites page retires.** A site is no longer a page of its own but a group heading on the accounts page: the heading carries the site name, its address and its group, and expands to its accounts. "New site" sits on the accounts page too, and site and group editing happen in place. An account belongs to exactly one site, so there are no longer two parallel concepts to learn.
- **Tags become site groups and apply to sites only.** What used to be tags are now site groups, purely for sorting sites into groups; tags on accounts and views are dropped at read time — they follow the site anyway, and the accounts page has always grouped by site.
- **The accounts pane has a launch face and an edit face.** It opens on the launch face: sites are group labels, accounts are tiles (avatar, name, one status dot), and clicking a tile opens that account — which is what the pane is for almost every time. A switch turns to the edit face: rows with role, password state, running state, per-row actions, filters, batch selection, the session health check, and the entries for creating an account or a site. Every write lives on the edit face, because a tile that both launches and edits does the wrong thing half the time.
- **The accounts pane is a master–detail (cascading) layout.** The left column lists identities and sites; the right column shows the selected site's accounts — tiles on the launch face, a table on the edit face. A site takes one row in the left column no matter how many accounts it has, so more sites make the list longer, never taller; the two columns scroll independently.
- **The accounts search matches sites too.** Account names repeat across sites — every system has an "admin" — so a name-only search answered "which of these twelve admins". Searching a site's name or address now matches its accounts as well; both are tried together, so no one has to decide which kind of search they are doing.
- **A row of identity chips tops the accounts pane, and new pages start blank.** The default identity, the clean identity and any created identities each get a chip; one click opens a blank page inside it, and the clean identity is drawn last with a dashed outline because it is the throwaway one. The primary new-page button opens a blank page directly: no site preselected, no pane; picking a site or account is an explicit step from the accounts pane when wanted.
- **Sites are ordered by name.** Sites used to be ordered by a drag handle — "which of two sites goes above" is a memory burden nobody can predict; they now sort by name, re-sorting the moment a rename lands, so the list is the same order for everyone.
- **More leaves the stage and content pages move into settings.** Bookmarks, messages, flows and site groups all live in the settings page, whose tabs split into two groups, Preferences (general, engines, vault, data, MCP, about) and Content. AI activity stays on the button beside the address bar: the panel lists the newest entries, and "show all" lays the same log out in a layer above the browser.
- **The vocabulary is settled: identity and account.** An isolation container (one independent cookie jar) is called an **identity** in the UI: the default identity, the clean identity, created identities. An entry under a site is an **account**. The old "session" and "profile" words retire, including toolbar and pane titles, server error messages and MCP tool descriptions. Storage fields and ids are unchanged — they are the keys existing data lives under; the words changed, the data did not.
- **The address bar's new-page button is retired.** The toolbar carried a two-half "+ ▾" button (the main half opened a blank page, the arrow half opened the account chooser). Pages, identities, and site accounts are three answers to the same question, and all of them live in the first row's list: a blank page belongs to the tab strip's own "+", an identity to the account bar's plus, sites and accounts to the accounts pane.
- **Batch launch lives on both faces.** The rightmost control of the launch face's action row enters selection, which replaces the row in place; a selection belongs to the current site and face, and switching either clears it. Accounts already running are skipped.
- **Opening a page closes the pane.** Clicking an account, an identity or batch launch closes the pane automatically, on both the embedded and the external surface — the pane opened to start a page, and once the page is out nobody should have to dismiss it by hand.
- **The pane's head is finally a header.** It held a lone "×" in the top corner with the rest of the band empty, so the pane never said what it was or why it ended there. The title now sits on the left — "多账号" — and the right side carries, in order, the face switch, the edit face's new-account and new-site entries, and close.
- **The pane's layout is laid out for a pane.** It had been wearing the full-page admin layout and it showed. A title saying "Accounts" over a subtitle counting them restated what the button that opened the pane says and what the filter tabs already carry — the name lives in the pane's head now, and the body starts with filtering. Filter, search and list-wide actions share one row, with the search field absorbing the slack instead of letting an icon drop to a second line. Site groups are separated by air — 28px above a heading, 6px under it — instead of a rule that sat against the next table's cap. The site-group filter only appears from two groups up: one group is not a choice.
- **The pane's mode switch has words again.** With two icons only, both grid and pencil are guesses — the pencil might mean "edit this account" or "edit this list". It now reads "Launch view" / "Edit view", with the icons kept as leading marks.
- **Clicking anywhere outside the pane closes it.** The scrim used to cover the page area only, leaving the account bar and the address row live; in practice the pane is 60% of the window, so dismissal aims at "not the pane", and those two strips were exactly where a click landed and did nothing. The scrim covers the whole window now.
- **The multi-select bar is one row.** It used to carry the accent colour's tint, a border and rounded corners — a mode hint that read like a warning, with its "⋯" and cancel icons sinking into that colour. The tint and border are back to neutral grey; "N selected" and the accent launch button set it apart from the list.
- **The guide is rewritten for the interface that exists.** The second page swaps the two-systems vocabulary lesson for "accounts sign in with one click"; the isolation page speaks in the identity vocabulary — every identity is a browser of its own; the comparison page no longer draws the four-cell grid (the stage holds one page now) — diagram and prose both tell the popped-out-windows story. Anyone who read the old guide sees the new one.
- **The README and the showcase page are rewritten for the current interface and cut down to a quick read.** Views, layouts, the running dock and the left column — all gone — leave the prose; the old "one screen" tagline becomes "signed in at the same time", with side-by-side carried by extra windows and popped-out pages. The README drops the use-case table and the architecture section, one capability per line; the showcase drops the use-cases section and the tiling diagram (that capability left with layouts), trims the feature cards from thirteen to eight, and its update note now matches the in-app updater, leaving no nav links into removed sections.
- **Closing has the animation opening always had.** Dropdowns, the app menu, the AI panel, the message bell, downloads, the viewport menu, address suggestions, the accounts pane's anchored panels, bookmark flyouts, context menus and toasts used to appear with a motion and vanish in one frame: the entrance hung off the panel's own style while closing was an unmount. Enter and exit are a pair now, the exit at the faster token; the identity pane's exit slides the full window width. A contract test guards that every entrance has its exit.
- **The new tab's engine picker, backdrop swatches and bookmark suggestions close on an outside click.** The toolbar menus and every other dropdown already did; the blank page's own three had slipped through, and opening one now closes the other.

#### Fixed

- **Clicking a popped-out tab now raises its window.** The strip's click on a popped page goes through the activate channel, which only restored and showed: a minimized popout came back, but one sitting behind the main window saw show() do nothing and focus() denied by the Windows foreground policy, so the click read as dead. moveTop() joins the sequence — restore, show, move to top, focus.
- **The pop-out window went black in development mode and retracted itself after ten seconds.** The dev `ELECTRON_RENDERER_URL` has no trailing slash, so the popout container page was assembled into an invalid address like `http://localhost:5174popout.html`; the load failure was then swallowed, leaving a window that was only its background colour while the mount request waited on a renderer that would never answer — after the deadline the whole window was reclaimed and it looked like the pop-out had failed with the page untouched. Packaged builds load from files and never take this path, which is why the e2e suite stayed green. The URL is now resolved against its base, and a failed container load destroys the window on the spot and reports the failure.
- **One `confirm()` could freeze a page for 30 seconds.** While a JS dialog is up the page is fully blocked: the input command that opened it never returns, and every later read times out — so the caller saw "the click did nothing, the selector must be wrong". The dialog is now recorded the moment it opens, page actions refuse up front and name its type and message, and an unanswered dialog is dismissed after 30 seconds.
- **The flow timeout was hardcoded.** `run_flow` used two minutes regardless of what the caller asked, so slow operations always failed while the work carried on in the background. A `wait` step could also eat the whole flow budget and then report "the condition never held".
- **Element screenshots came out in device pixels.** A 200×80 element produced a 300×120 image on a 1.5× display.
- **`wait_browser` and `check_element_visible` accept element handles, and a broken targeting input is no longer swallowed.** The observation tools used a different resolution path from the action tools: a `handle` field was ignored as an unknown argument, and a handle a re-render had invalidated came back as `exists: false` or ground out as "the condition never held". Both now share the action tools' handle resolution, and a dead handle errors out with the reason.
- **Multi-match targeting reports a warning, unknown arguments are refused at the entrance, and `text` matching covers non-interactive elements that carry their own text.** A direct selector hitting several elements silently clicked the first, with no word that the page held more; a field the schema never declared was silently dropped, so a mistyped argument (say, `hasText` passed to an action tool) meant nothing was passed at all and the wrong target could take the input; `text` / `role` only ever matched interactive elements, so clickable blocks whose text lives on a wrapper were unreachable. The first match is still taken but a `warning` now names the match count; unknown fields are refused with the field name listed, and `find`-only narrowing fields passed to the wrong tool are pointed to their home; `text` / `role` also match visible elements with text of their own (bare containers excluded).
- **`select` matches options exactly and reports the miss, and label binding no longer writes into the neighbouring field.** Option matching was substring-fuzzy and could silently pick wrong; on bare forms a label took the first control in document order, so values drifted between side-by-side username, password and note fields. Options now match on text exactly (whitespace-folded, no substrings) and a miss errors with the available options listed; a label binds to the control nearest it rather than the first in the document.
- **Action results now agree with what the page actually did.** `hit` was read back after mouse-up, so a page that swapped DOM inside its click handler was misreported as a miss; `scrolled` reported the delta sent rather than what the container actually moved; drag only ever said "done", with no word on whether the page took the drop; and editing combos like Ctrl+A dispatched key events that no editor heeded. `hit` is now taken at the moment of press, with a post-release `hitAfter` alongside; `scrolled` reads the container back once scrolling settles and reports the real delta; drag returns `dropped` / `dropAt` / `droppedAtTarget` / `reordered`, with a `warning` — and no success — when the page never took the drop or the coordinates look wrong; and common editing combos (Ctrl+A/C/X/V/Z, Ctrl+Shift+Z) dispatch Chromium edit commands on keyDown so their effect is visible to later input.
- **An action that opens a dialog returns in milliseconds, and nothing answers the dialog on the caller's behalf any more.** An input command that triggered alert / confirm used to hang until the command ceiling, and the timeout and flow-budget cleanup paths would dismiss the dialog in passing; a navigation blocked by beforeunload made the page look wedged; while a dialog was up the CDP session detached and the dialog leaked to the desktop as a native window. An action that triggers a dialog now returns the instant it opens, with `dialog` carrying its type and message and `hint` pointing at answering it first; tool timeouts never touch the dialog — auto-dismiss has exactly one path left, unanswered past the budget; a beforeunload-blocked navigation returns quickly with `cancelled: "beforeunload"`, leaving the page in place and operable, `read_browser_dialog` marks `pageBlocked: false`, and `handle_browser_dialog` answers keep-or-leave (accepting re-issues the navigation and waits it out); and the CDP session stays attached for as long as the dialog hangs.
- **Screenshots come back readable, and element clips no longer come out black.** On the headless transparent window a full-page shot of a backgroundless page was a transparent image padded with black, its labels and headings unreadable; on a fit-scaled page the compositor surface only covered the layout viewport, so the bottom of an element clip fell into a transparent band and read as black; and with a page zoom other than 1 the clip's scale calculation baked the zoom in, shifting the captured region. PNGs with alpha are now composited onto white before hitting disk (what a browser shows for a backgroundless page), clips with zoom measure and capture inside the layout lock, and fit-scaled pages are forced through a re-rasterization before pixels are read.
- **A flow's addresses resolve against the site root, the `login` step reports what it did, and step-enum errors carry the step number.** A step path like `/list` used to clobber the site's own path prefix by URL-standard semantics (a site at `…/app` landed on `…/list` instead of `…/app/list`); `login` returned only `ok`, leaving "did it submit?" to guesswork; and a mistyped `action` produced zod's raw English with no step number. Paths starting with `/` now join onto the site root, `login` returns one line saying whether it submitted or that the site has no auto-submit, and enum errors read as "step N (action): only … is supported, got …".
- **Objects in `read_browser_console` come back readable, the host's own warnings are excluded by default, and performance stats are no longer diluted by idle time.** A logged object was forever `[object Object]`; Electron's unpacked-run security warnings mixed into the page log with no way to tell them apart; and `measure_browser_performance` kept rolling its window whether anyone was looking or not, so a short burst of load was flattened by long idle. Object arguments are now serialized in the page into one line (two levels of own properties, array elements listed, cycles and overlength marked); host output is excluded by default with a `hostHidden` count (`includeHost: true` takes it back); and the sampling window renews on AI activity, with the result carrying both windows — the observation interval and the full buffer.
- **The instance lock self-heals after a crash or a force-kill, and names its holder when a live process owns it.** A leftover lock file used to fail every subsequent start, without saying who held the lock. The lock is opened exclusively now; a lock naming a dead process is cleared on sight, and a lock held by a running process reports that PID, says an instance is already up, and gives the lock file path.
- **The speaker icon shows only on pages that have made sound, and AI no longer mutes pages that never sang.** The tab strip read only the momentary `audible` flag, so the icon vanished the moment the page went quiet — including while muted, exactly when it was wanted; AI operations muted whatever page they touched, including ones that had never produced audio. "Has produced audio at some point" is now remembered for the life of the page and gates the icon (muted or not), and AI's automatic muting lands only on pages that are currently audible.
- **Login capture is stricter, and forms that are not logins no longer prompt to save an account.** Any visible password box could trigger the save prompt before, so sign-ups (two password boxes for confirmation), password changes, and a confirmation re-asking for a password all offered to save half-made accounts. A capture now requires the identity fields to live in the password's own form, with the submit intent coming from that same form; an empty username or password, and a password box sitting next to an amount field, are excluded.

#### Improved

- **The address bar and search box now light up in one stroke.** The old focus state ran a border dash a full lap around the outline (500ms) and then waited another 350ms for the settled stroke to fade in — nearly a second before a click looked finished. Now the top and bottom edges fill from the left end at the same time, 170ms, and the filled state *is* the settled state: there is no second stage. The vertical edges are no longer drawn — the field already sits inside a row, and closing all four sides read as a second border.
- **Slimmer MCP payloads.** List returns are capped: `list_flows` returns the first 50 flows and marks `truncated` beyond that, with step values clipped to 200 characters and flows to 60 steps (`run_flow` keeps using the full definition, unaffected by the preview clipping); bookmarks come back as a `hasFavicon` flag instead of icon bytes; browser-state returns keep only decision fields — icon data: URLs, window geometry, zoom and other renderer-only data never leave the app; and `evaluate_browser_page` refuses results over 64 KB with a note — aggregate or paginate inside the expression and fetch a small result.
- **`run_flow`'s `click` and `fill` now call the same code as the tools.** Two line-for-line copies became one, and flows inherit the click's hit diagnostic.
- **The e2e CDP client is one file.** 43 scripts each inlined a ~27-line WebSocket client, 29 of them byte-identical; they now share `scripts/lib/e2e-cdp.mjs`, and the inlined copies left in the screenshot, resolver and proxy scripts joined them.
- **README screenshots re-shot, and the device-metrics override takes effect for the first time.** The screenshot script spelled `Emulation.setDeviceMetricsOverride`'s parameter `deviceScale` instead of `deviceScaleFactor`, so the protocol refused the command on every run; the old inline client turned protocol errors into `undefined` and the script never noticed. The shared client surfaces the error, and with the name fixed all 45 screenshots were re-shot, including the two guide pages that were listed but whose files were missing.
- **The accounts page becomes one table, its group headings stop doubling the header rule, and the actions column loses its wide gaps and mixed text-plus-icon clutter.**
  - **The list / table toggle is gone; the table stays**. Both modes shared the same row markup and the same grid line — the only differences were a 6px gap and a header row. That is not two views, it is one table with a line of text left out. The toggle and its two settings keys are removed.
  - **A site is a group heading, not a page of its own.** The sites page and the accounts page each drew a header row before, and a site group's rule stacked on top of it; now a site is a heading on the accounts page, carrying its name, address, group and new-account entry on one row, with its accounts directly beneath it and a single header row.
  - **The actions column is no longer wide and ragged**. The three text actions on an account row and the new-account entry on a site heading are icon buttons now, so no cluster mixes two widths and two type sizes; each cluster pins to the right edge of its column, and the freed width went back to the columns people actually read — address, role, status.

## [2.2.1] - 2026-11-16

修掉 2.2.0 的内置更新器：从 2.1.0 升级会卡住，且下载进度一直是 0。**2.2.0 的用户需要手动下载这个版本**，因为卡住的那次升级没有把应用换掉。

### 中文

#### 修复

- **内置更新器的进度条不再一直是 0**。Electron `net.request` 的响应头类型写的是字符串数组，但运行时单值头其实是普通字符串；代码按数组遍历，`content-length` 被拆成了 `"1, 0, 4, 1, 7, …"`，`Number()` 得到 `NaN`，下载器以为服务端没给总大小。下载本身一直在正常进行，所以看起来是「进度不动，然后突然可以安装了」。
- **从 2.1.0 升级不再卡在 cmd 窗口**。安装脚本用 `tasklist … | find "PID"` 判断应用是否退出，这条判断在装了 Git for Windows 的机器上会拿到 MSYS 的 `find`：它把 PID 当文件名，拿不到输入时还会阻塞在读 stdin——那个 cmd 窗口就是这么挂住的。同一段脚本里的 `timeout /t 1` 也被解析成 Unix 的 `timeout`，报参数错误后立即返回，于是循环空转。现在 `tasklist.exe` 与 `timeout.exe` 都用 `%SystemRoot%\System32\` 绝对路径调用，退出判断改为读输出第 2 列与目标 PID 精确比对——不再依赖 PATH，不再依赖系统语言，也不再用 `tasklist` 的退出码（它带 `/Filter` 时无论是否匹配都返回 0）。

### English

Fixes the built-in updater in 2.2.0: upgrading from 2.1.0 stalled, and the download progress never moved. **Anyone on 2.2.0 has to download this release by hand** — the stalled upgrade never replaced the app.

#### Fixed

- **The updater's progress bar no longer sits at 0%**. Electron's `net.request` types its response headers as arrays of strings, but a single-valued header is a plain string at runtime. The code iterated it as an array, so `content-length` became `"1, 0, 4, 1, 7, …"`, `Number()` produced `NaN`, and the downloader concluded the server had sent no total size. The download itself was fine the whole time, which is why it looked like "no progress, then suddenly ready to install".
- **Upgrading from 2.1.0 no longer wedges a cmd window**. The install script decided whether the app had exited with `tasklist … | find "PID"`. On a machine with Git for Windows that resolves to the MSYS `find`, which reads the PID as a file name and blocks on stdin when it gets no input — that is the window that hung. The same script's `timeout /t 1` resolved to the Unix `timeout`, failed on the interval, and returned immediately, spinning the loop. `tasklist.exe` and `timeout.exe` are now called by absolute path under `%SystemRoot%\System32\`, and the check compares the target PID against column 2 of the output — no PATH, no locale, and no reliance on `tasklist`'s exit code, which returns 0 with a filter whether or not anything matched.

## [2.2.0] - 2026-11-16

这个版本的重心是两件事：**档案**与 **AI 权限**。浏览器不再必须先绑一个账号；AI 在真实登录态页面上的操作范围，第一次有了四档可调的边界。另外使用指南整个重做成了八页的引导，浅色主题也重新配色。

### 中文

#### 新增

- **档案：一个浏览器不再必须先绑一个账号**。档案是「一套 Cookie 加一个名字」，存在设置里跟着走。新标签页、书签和地址栏输入的地址默认落在**默认档案**（登录一次长期有效），另有一个**干净会话**，退出即消失。自建档案与默认档案同构，靠分区隔离，不靠界面约定。没有身份的页面从此归档案，书签因此有了真正的去处。
- **AI 权限改成四档，名单可随时维护且切档不丢**。`allowlist`（默认，只在名单内可操作）、`denylist`（名单内只读）、`allow-all`、`deny-all`。档位与地址名单分开存，切到全允许或全拒绝时名单原样保留，切回来继续生效，否则「为了方便放开一小时」就等于把配置删了。档案页面是真实登录态，AI 在那里默认只能读：读页面、截图、切标签、等待放行，点击 / 输入 / 填表 / 填登录 / 执行表达式 / 跑流程一律拦在工具执行之前；账号页与干净会话不受此限。工具栏的面具图标和设置页共用同一个判定函数，图标不会声称一个闸门会拒绝的权限。名单支持手输地址与从书签一键加入。
- **新建面板先问「用哪个账号」，不再猜**。工具条、视图标题、运行栏扁平标签组三处「+」都先弹出同一个选择窗，两个 tab：「账号」（选站点再选人，自动落到起始地址并填充）和「档案」（列全部档案，点一行开一个空白浏览器）。站点自己的两条出口（默认档案、一次性会话）固定在右侧顶部，所以一个站点有三十个账号也压不掉它们。这里不放「新建档案」入口，那属于档案页。
- **AI 记录独立成页**。按站点分组，工具栏按钮里看最近，侧栏「AI 记录」页看全部。它不再占消息中心的名额，也不再点红点，一次自动化跑完不会再挤掉真正的登录问题。
- **标签页会休眠，且每个标签页可单独设**。切到后台的页面闲置 60 秒后挂起 JavaScript，DOM 与登录态不动，定时器、rAF 与 3D 场景随之停；切回、导航或 AI 操作会立刻唤醒。AI 的宽限期从最后一次命令结束算起，正在跑的脚本即使超过宽限期也算活动。右键可设「永不休眠」；休眠中的标签带蓝色雪花、永不休眠的带图钉。扫描间隔与宽限期仅供 e2e 通过 `ENSEMBLE_SLEEP_TEST` 缩短。
- **标签页静音**。页面发声时标签上出现喇叭，点击静音 / 取消，静音在刷新后保留。AI 操作页面默认静音，避免调试声音界面时突然外放；你手动取消静音后，后续 AI 操作不会自动再静音，AI 也可以显式调用 `set_browser_muted`。静音只影响 Ensemble 的输出，页面自己的音频逻辑不变。
- **页面边沿能看出可以拖**。设备或固定尺寸页面的右下角常驻一个斜纹手柄，悬停右、下边沿会亮起强调线，和 Edge 的设备模式一样；页面在格位内让出一点舞台边距，手柄落在页面外的宿主空间。拖动按起始适配比例换算，被拖的边跟指针走；宽高到装不下就停在边缘，不会反过来把页面缩小。拖动时徽标显示目标 `W × H`，松手提交，保留 DPR、触摸与 UA。
- **新增 `add_browser_init_script`**（配 `list` / `remove`）：在页面自己的 JS 之前装钩子，从下一次导航生效，用于包装 `VideoDecoder`、改写模块作用域读取的 `window` 属性这类必须在首行代码之前就位的场景。有注册的标签页会保持调试会话不释放，这是它能生效的前提，也是它的代价。
- **新增 `cancel_browser_script`**：配合新的超时语义，AI 可以主动中止还在跑的页面脚本。
- **站点与账号可以切换列表 / 表格**。两页右上角提供视图切换，默认列表；选择写进设置，重启后保持。列表更紧凑，表格带列头便于横向比较。
- **消息可以直接标已读**，不必先跳过去。

#### 修改

- **使用指南重做成一份八页的引导**。不再是一张滚动到底的长文档，改成一个居中的窗口，一页一件事，左半一张会动的示意图、右半最多三条要点；左右方向键翻页，底部八个圆点可以直接跳页，最后一页的按钮是「开始使用」。顺序按产品的介绍顺序排：先讲它就是个浏览器、特殊之处是每个浏览器各自隔离，再讲档案/书签与站点/账号是两套东西，然后是 AI 接入与 AI 能看能做什么，往后是「界面完全关掉、AI 照样后台干活且不弹窗」和开发者工具。原来首屏先讲「建站点 → 录账号 → 启动」，那是产品的配置成本，不是它是什么。
- **AI 入口回到工具栏**。一个按钮同时说明端点开没开（绿点）、提示还没接入（面板里一键开启）、并给出操作记录。原来的权限盾牌并进这个面板，它只能回答「这一页行不行」，而且自己抄了一份判定逻辑。
- **AI 撞到没授权的站点会先问你**。桌面右下角弹出授权卡片，写明要做什么、哪个站点、在哪个档案里；四个答案：本次允许 / 本次运行都允许 / 始终允许 / 拒绝，倒计时走完算拒绝。被拒绝后 AI 会停下来告诉你缺权限，不会换个工具再试。
- **设备页先分桌面与移动端**。选移动端就点一个机型，视口、像素比、触摸与移动端 UA 一次带上，翻页点链接都不掉；桌面端只钉视口尺寸，页面仍认为自己在桌面。混排的分辨率列表、预览框、预览手柄和独立的 DPR / 触摸 / UA 控件都去掉了。自定义成为列表里的一行，拖页面边沿或输入宽高会自动选中它；切回桌面恢复进入移动端之前的答案，不会把手机尺寸留成自定义桌面视口。
- **AI 调用的超时现在能被读懂**。`evaluate_browser_page` 与 `screenshot_browser_tab` 接受 `timeoutMs`（默认 30 秒 / 15 秒，上限 5 分钟 / 1 分钟）。到点不再当作调用失败，而是返回 `timedOut` 与 `stillRunning`，AI 可以继续观察、中止，或者去做别的。截图超时会明说 `page-busy`。`wait_browser` 的超时分成 `page`（条件没满足，给出原因）与 `bridge`（页面没按时答复）两种。
- **默认档案不再被 AI 当成一次性会话**。MCP 返回的标签列表不再暴露内部存储分区名，并明确给出 `profileId: "default"`。之前的分区名里带着 "clean"，AI 读完后会把长期保存登录的默认档案判断成干净会话。默认档案本身的登录态没有变化。

#### 修复

- **侧栏折叠成一条图标时，底部不再有那条灰带**。导航滚动区只纵向滚。只设了 `overflow-y: auto`，CSS 会把另一轴从 `visible` 提升成 `auto`，于是 46px 宽的折叠栏多出一条横向滚动条；项宽与滚动区内容盒都是 34px，任何一次亚像素舍入都能让内容多出 1px，这 1px 足够在竖排图标底部画出一道滚动条。
- **点地址栏不再把固定尺寸页面挤成左上角一条**。页面固定在 390×844 时，点地址栏会让它按整个分栏宽度重新排版，内容缩在左上角、右边留一大片空白，触摸光标也铺到空白区。停靠面板被浮层挡住时走的是另一条布局分支，那条分支把分栏矩形直接给了页面，绕过了按视口等比适配。现在两条分支共用同一个适配函数。
- **从固定尺寸切回自适应后文字不再变小**。固定视口按舞台等比缩放时会把页面缩放因子改小，离开该模式后这个因子以前会留在页面上，自适应页面于是按缩小的字号铺满格位。现在每次布局都会在无固定视口时把缩放还回去。
- **DevTools 不再询问语言，也不会打开成空壳**。语言与「不再提示」写进 Electron 的 DevTools 偏好，用一块离屏的临时前端写入并读回，再打开真正的面板；不再用预加载可见面板的方式（那会让 Elements 停在空壳上）。此前每次新开都会问一次，选「跟随系统语言」还会让面板白屏。
- **指南里两处指路错误修掉了**。AI 入口从「底栏右下角」改为工具栏右端的星形按钮；「先在工具栏的盾牌按钮里允许该来源」整句删除，那个按钮早已并入 AI 入口，指南在指一个不存在的东西。文案与界面的对应关系现在由契约测试盯着。
- **AI 记录不再失真**。同一页上换了工具会被合并成一行（工具名停在第一次那个），应用收在托盘里时的调用完全不记，这两处都修好了。记录页改成固定页头、历史可滚；每条可展开，看到脱敏后的参数、脚本全文与结果摘要，行摘要直接以脚本首行开头。输入的文字与密码不会写进记录。消息页同样保证长列表可滚。
- **普通落地页不再产生「登录失败」通知**，只有真正的登录表单才会。
- **收藏按钮只点亮星形**，不再连带整个按钮一起变色。
- **启动时不再闪一下错位的布局**。初始化完成前由一层覆盖整个窗口的启动画面占位，界面在背后完成首次排版，随后淡出显示。

#### 优化

- **浅色主题重做配色**。金色降为点缀，选中态转中性，页面不再整片泛黄。
- **性能监视器像 Edge 一样连续滚动**。曲线不再「一顿一顿」地跳格，而是每帧平滑左移。原先横轴的右端被钉在最后一个样本上，两次采样之间整条曲线完全静止，新样本一到就整体跳一格。现在采样与移动分开，路径按固定原点画一次，每帧只改一个位移。八项指标统一用折线画；当前值从最右侧挪到指标名旁边、颜色跟曲线一致；纵轴顶线加亮到能直接对上 100%，也不再随尖峰进出窗口而整体缩放。轮询改为跟随采样间隔。
- **设置页左边那张目录看得清当前停在哪一节了**。分节列改成窗口边框底色，当前行铺一格更亮的表面，左右都有留白。原先列没有自己的底，浅色里选中填充与页面底色都是纯白，当前分节等于一块白方块压在白底上；行又右侧贴死内容区，两块白连成一片。深色下同时把选中的那一格提亮一档。
- **设置页的卡片标题和内容分开了**。分组标题下有了一条分隔线，字号也提高到行标签之上。原先标题架在第一项上方 2px、中间没有线、字号只差一档，眼睛没有理由把它读成标题，于是每张卡片都像一张第一项碰巧加粗的列表。
- **页面标题下面不再有副标题**。AI 记录页那句「AI 在页面上的操作」删掉了，它是标题的另一种说法。`PageHeader` 的 `note` 属性一并移除，页面只能往 `#note` 插槽放数字，身份页的「12 账号 · 3 运行中」是别处没有的实时统计，保留。
- **新标签页与地址栏的观感**。聚焦搜索框和地址栏时，不再有扫过内容区的旋转光斑，改为沿轮廓跑一圈的描边；轮廓改由一层 SVG 从头画到尾，静止细线、聚焦高亮与扫光同宽，整圈用时从 800ms 收到 500ms。搜索框占位文字回到垂直居中；背景壁纸改成一整片连续的渐变；背景选择器的色块换成能看出区别的缩略预览。地址栏旁 AI 入口的悬停提示改为说明这是「AI 接入」。
- **标签页的关闭按钮常驻**。窗口标签条与实例内的页面标签都从「只悬停或当前显示」改为始终显示；静止时淡一点，快速关多个标签不用先逐个悬停。
- **AI 接入页两个小节标题的样子统一了**。「客户端连接信息」原来是段没有样式的段落，按浏览器默认字重渲染，夹在两条小字说明中间显得突兀；现在和「AI 在档案页面上的操作范围」用同一个次级小标题样式。
- **每页的示意图是真会动的**。围栏绕着各自的页面一笔画出、中线从上往下把两套东西分开、MCP 那条线上一直有数据包在跑、窗口向托盘折起时底下的活动曲线还在起伏。动效只在表示「持续发生」时循环，窗口折叠、围栏绘制、菜单展开都是一次性事件，播完停在终态。
- **新增 AI 工具能力矩阵文档**（`docs/engineering/ai-tools.md`）：每个工具的档位、是否过来源闸门、时限与返回形状写在一张表里，并由契约测试与源码比对，避免再出现「文档说 18 个工具、实际 24 个」这种没人发现的情况。

### English

This release is about two things: **profiles** and **AI permissions**. A browser no longer has to start as an account, and AI access to real signed-in pages finally has four adjustable tiers. The guide was rebuilt as an eight-page tour, and the light theme was recoloured.

#### Added

- **Profiles: a browser no longer has to start as an account**. A profile is a set of cookies with a name, stored in settings and carried along. New tabs, bookmarks and typed addresses land in the **default profile**, where a sign-in lasts; a **clean session** is also available and vanishes on exit. Profiles you create are built the same way as the default, isolated by partition rather than by UI convention. A page without an identity now belongs to a profile, which is what gives bookmarks somewhere to actually open.
- **AI permissions became four tiers, and the address list survives switching**. `allowlist` (the default: act only on listed origins), `denylist` (read-only on listed origins), `allow-all`, `deny-all`. The tier and the list are stored separately, so switching to allow-all or deny-all keeps the list intact and it takes effect again on the way back, otherwise "open it up for an hour" would mean deleting the configuration. A profile's real signed-in pages are read-only to the AI by default: reading, screenshots, switching tabs and waiting pass, while click / type / fill / fill-login / evaluate / run-flow are all stopped before the tool executes. Account pages and clean sessions are not restricted. The toolbar's mask icon and the settings page share one decision function, so the icon cannot claim a permission the gate will refuse. The list accepts typed origins and one-click adds from bookmarks.
- **The new-page panel asks which account, instead of guessing**. All three "+" entry points (toolbar, view header, running dock's tab strip) open the same chooser with two tabs. **Accounts** picks a site, then a person, and lands on the start path with the form filled in; **Profiles** lists every profile and opens a blank browser in the one you pick. The site's own two exits (default profile, one-off session) stay pinned at the top right, so a site with thirty accounts cannot push them off. Creating a profile is not offered here; that belongs on the profiles page.
- **AI activity is a page of its own**. Grouped by site, recent calls in the toolbar panel, everything on the sidebar page. It no longer takes a share of the message list or lights its badge, so one automation run cannot push the real sign-in problems out of view.
- **Background tabs sleep, and each tab can opt out**. A parked page suspends its JavaScript after 60 seconds idle (the DOM and session stay intact while timers, rAF loops and 3D scenes stop) and wakes on a tab click, a navigation or an AI command. The AI grace window starts when its last command finishes, and a script still running counts as activity however long it takes. A tab's context menu offers "Never sleep"; a sleeping tab shows a blue snowflake, a never-sleeping one a pin. `ENSEMBLE_SLEEP_TEST` shrinks the timings for e2e.
- **Tab muting**. A speaker appears on a tab that is making sound; click it to mute or unmute, and the mute survives a reload. AI page operations mute by default so debugging a sound UI does not suddenly play audio; once you unmute by hand, later AI operations no longer re-mute it, while the AI can still call `set_browser_muted` explicitly. Muting only affects what Ensemble outputs.
- **The page edge shows that it can be dragged**. Device and fixed-size pages keep a diagonal grip in the bottom-right corner and light up an accent line on the right or bottom edge on hover, the same cue Edge's device mode gives; the page keeps a small stage margin so the handles sit outside it, in host space. The drag is computed from the starting fit scale so the dragged edge follows the pointer, and a size the cell cannot hold stops at the edge instead of shrinking the page. A live `W × H` badge follows the drag and commits on release, keeping DPR, touch and UA.
- **`add_browser_init_script`** (with `list` / `remove`): hooks that run before the page's own JavaScript, effective from the next navigation, for wrapping `VideoDecoder` or rewriting a `window` property that module-scope code reads on its first line. A tab with registrations keeps its debugging session alive, which is what makes it work and also what it costs.
- **`cancel_browser_script`**: pairs with the new timeout semantics so the AI can stop a page script that is still running.
- **Sites and accounts switch between list and table**. Both pages offer the toggle at the top right, defaulting to list, and the choice is saved across restarts. Rows are tighter in list view; table view adds column headers for comparing across entries.
- **Messages can be marked read** without leaving the page.

#### Changed

- **The guide is now an eight-page tour**. Not one document that scrolls to the bottom, but a centred window with one idea per page: a moving diagram on the left, at most three bullets on the right. Left/right arrows turn pages, eight dots along the bottom jump straight to one, and the last page's button reads "Start using it". The order is the product's own order: that it is a browser and every browser is isolated, then that profiles/bookmarks and sites/identities are two separate things, then AI access and what the AI can see and do, then that the window can be closed entirely while the AI keeps working, and finally the developer panels. The old first screen opened on "create a site, add an account, launch", which is the product's setup cost rather than what it is.
- **The AI entry point is back in the toolbar**. One button shows whether the endpoint is running (green dot), offers to turn it on when it is not, and opens the activity history. The old permission shield folded into this panel; it could only answer "is this page allowed", and kept its own copy of the decision logic.
- **An AI reaching an unauthorised site asks first**. A card appears at the bottom right of the desktop naming the action, the site and the profile; four answers (allow once / allow for this run / always allow / deny), with the countdown ending in a denial. After a denial the AI stops and tells you what it lacks instead of retrying with another tool.
- **Device emulation starts with desktop or mobile**. Pick mobile and one preset applies the viewport, pixel ratio, touch and mobile UA together, kept across navigation; pick desktop and only the viewport is pinned. The old mixed resolution list, the preview box and the separate DPR / touch / UA controls are gone. Custom is now a row in the same list; dragging the page edge or typing a width/height selects it, and returning to desktop restores the desktop answer that was there before mobile mode rather than leaving the phone's size behind as a custom desktop viewport.
- **Timeouts in AI calls can now be read**. `evaluate_browser_page` and `screenshot_browser_tab` accept `timeoutMs` (30s / 15s by default, capped at 5min / 1min). Reaching the deadline is no longer reported as a failed call; the result carries `timedOut` and `stillRunning`, so the AI can keep watching, stop it, or move on. A screenshot timeout says `page-busy`. `wait_browser` timeouts split into `page` (the condition was not met, with a reason) and `bridge` (the page never answered in time).
- **The default profile is no longer mistaken for a throwaway session**. The tab list returned over MCP no longer exposes the internal storage partition name and states `profileId: "default"` instead. That legacy name contains "clean", which led an AI reader to conclude that a long-lived signed-in profile was a clean session. Nothing about the default profile's storage changed.

#### Fixed

- **The collapsed sidebar no longer shows a stray horizontal scrollbar along the bottom**. The nav's scroll box now scrolls vertically only. Setting just `overflow-y: auto` makes CSS promote the other axis from `visible` to `auto`, and at that point a 46px-wide icon column grows a horizontal scrollbar: the item width and the scroll box's content box are both 34px, so any sub-pixel rounding can make the content 1px wider, which is enough to draw a bar under the icon stack.
- **Clicking the address bar no longer squeezes a fixed-size page into the top-left**. With the page pinned at 390×844, focusing the address bar made it lay out at the whole split width, so content collapsed into the top-left corner, a large blank area remained, and the touch cursor covered that blank area too. When a floating layer covers the docked panel, a second layout branch gave the raw split rectangle to the page and skipped the viewport fit. Both branches now share the same fitting function.
- **Leaving a fixed viewport no longer shrinks the text**. Fitting a fixed-size page to the stage sets a small page zoom, and that factor used to stay on the page after switching back to adaptive, so the adaptive layout rendered at the tiny scale. Every layout pass now hands the zoom back when no fixed viewport is active.
- **DevTools no longer asks for a language, and no longer opens as an empty shell**. The language and "don't ask again" go into Electron's DevTools preferences, written and read back by an off-screen throwaway front-end before the real panel opens, instead of pre-loading the visible panel (which left Elements an empty shell). It used to ask on every new open, and choosing "match system language" blanked the front-end.
- **Two wrong signposts in the guide are gone**. The AI entry moved from "bottom right of the status bar" to the star at the right end of the toolbar, and the sentence pointing at a shield button in the toolbar is deleted, since that button had long since merged into the AI entry and the guide was pointing at nothing. The mapping between copy and UI is now held by contract tests.
- **The AI record no longer distorts what happened**. Switching tools on the same page used to merge into one row (keeping the first tool's name), and calls made while the app sat in the tray were not recorded at all; both are fixed. The page has a fixed header and a scrolling history; each call expands to show redacted arguments, the full script and a result summary, with the row summary starting from the script's first line. Typed text and passwords are never written to the record. The messages page is held to the same scrolling contract.
- **An ordinary landing page no longer raises a sign-in failure notice**; only a real sign-in form does.
- **The bookmark star lights up on its own** instead of tinting the whole button.
- **The first frame no longer flashes a mislaid layout**. A splash covering the whole window holds the frame until initialization finishes, with the shell laying itself out behind it, then fades away.

#### Improved

- **The light theme was rebuilt**. Gold is now an accent rather than a wash, selection is neutral, and pages no longer take on a yellow cast.
- **The performance monitor scrolls continuously like Edge**. The curve no longer jumps one slot at a time; it slides left every frame. The right edge used to be pinned to the last sample, so the whole curve stood still between samples and then jumped when the next one arrived. Sampling and movement are now separate: the path is drawn once against a fixed origin, and each frame only shifts it. All eight series are straight polylines; the current value sits after the metric's name in the curve's own colour; the top gridline is bright enough to read 100% against and the vertical axis no longer rescales as spikes enter and leave the window. Polling follows the sample interval.
- **The settings section column shows where you are**. The column now has the frame colour behind it and the current row gets a brighter surface with room on both sides. It previously had no background of its own, so in the light theme the selected fill and the page colour were both pure white, and the row ran flush against the content area, joining the two whites into one shape.
- **Settings card headings are separated from their rows**. Each group heading now has a divider under it and is set larger than the row labels. The heading used to sit 2px above the first row with no line and only one type step of difference, so every card looked like a list whose first row happened to be bold.
- **No more subtitles under page titles**. The AI activity page's "what the AI does to pages" is gone, since it restated the title. `PageHeader`'s `note` prop went with it, so pages can only put figures in the `#note` slot; the identities page's "12 accounts · 3 running" is live data found nowhere else and stays.
- **New-tab and address-bar polish**. Focusing the search box or the address bar no longer washes a rotating glow across the content: a stroke runs once around the outline, now drawn entirely in SVG, with the resting hairline, the settled highlight and the sweep all the same 2px line, and the lap takes 500ms instead of 800ms. The search placeholder is vertically centred again; the wallpaper is one continuous gradient; the backdrop picker's swatches are previews you can tell apart. The AI button beside the address bar now says "AI access" on hover.
- **Tab close buttons are always visible**. Both the window strip and a cell's page strip revealed the close button only on hover or on the current tab, which made closing several pages a hover-by-hover chore.
- **The two small headings on the AI access page now match**. "Client connection info" was a bare paragraph rendered at the browser's default weight, sitting between two small-print notes; it now uses the same secondary-heading style as "what the AI may do on profile pages".
- **Every diagram actually moves**. A fence draws itself around each page in turn, a divider draws down the middle between the two things, packets keep running along the MCP wire, and when the window folds toward the tray the activity trace underneath is still going. Motion loops only where it means "still happening"; the fold, the fences and the menu opening are one-off events that play once and hold.
- **New AI tool capability matrix** (`docs/engineering/ai-tools.md`): every tool's permission tier, whether it passes the origin gate, its deadlines and its return shape live in one table, checked against the source by a contract test, so "the docs say 18 tools, the code has 24" cannot go unnoticed again.

## [2.1.0] - 2026-11-11

### 中文

- 修好「保存账号」的三个连带问题：点保存后不再自动打开浏览器，提示条随保存立即消失，账号表单打开期间提示条不再压在遮罩上却点不动。首次启动的指南也不再挡住它。
- 修好启动账号后页面长时间空白、必须手动刷新才显示内容：新标签页自带的空白占位页被当成「正在显示」，盖在了真实页面上面。切页、开关视图时同一处逻辑都会犯。
- 修好启动账号时先闪出一个新建标签页、卡几秒才加载页面：标签一创建就立刻成为前台并带上目标地址，界面从第一帧起显示的就是正在加载的页面，而不是它的前一页。站点越慢，原先这段「卡住」越长。
- 性能监视器重排：指标名、当前值、峰值收成一行，曲线独占下一行并占满整个面板宽度。纵轴三个刻度（顶 / 半 / 底）挪到曲线左侧的窄槽里，不再和曲线抢横向空间；底部零点在窄面板下自动省略。
- 修好性能曲线「自己缩放」：刚打开时一秒的数据被拉满整个宽度，之后每来一批样本又被压窄一次。现在横轴固定为窗口长度、右端恒为当前时刻，曲线从右边缘按真实时间生长，满窗后旧样本从左边滑出，全程比例不变。
- **采集区间与采样间隔都在性能面板表头调**：区间 10 秒–2 分钟、间隔 100ms–1 秒，改完当场生效，不用离开正在测的页面；设置页里那两行已去掉。查一次卡顿用窄窗口配细间隔（每一秒占更多像素），看内存慢涨用长窗口配粗间隔。
- 曲线不再整行 hover 变暗：变暗会让曲线本身看起来在变，而 hover 提示的位置其实是左上角的指标名。
- 修好性能读数的一个系统性偏低：每次开始采样时的第一个读数没有上一个计数可差分，速率其实是「未知」，此前被当成 0 计入统计。窗口短的时候这个假 0 能占掉一半——两个样本的窗口会把繁忙页面的 CPU 报成只有真实值的一半。
- 消息铃铛常驻显示，未读时只标一个红点，不再显示数字——数字会把图标撑变形、和旁边图标错位。保存账号后这条通知同时标记为已读。
- **地址栏旁的消息铃铛改为原地展开浮层**：列出最近几条，点任一条在旁边再浮出一层详情——完整内容、时间，以及它能做的事（保存账号 / 重新登录 / 查看页面）或它为什么失效；底部还有「查看全部消息」进消息中心。两层都是浮层：展开一条不会把下面几条往下推，列表始终停在原处。消息中心页点行同样是浮层，行内不再堆按钮。消息中心与浮层每次呈现都重读历史，失效的行不再显示点了没用的按钮。此前点铃铛直接切到消息页，而消息页没有入口回到刚才那一页——只为瞥一眼消息就要丢掉正在看的页面。
- **管理页的页头按钮与内容重新对齐**：页头曾被多留了一整条窗口按钮的宽度，主按钮比下面的列表/卡片右缘左缩 100 多像素，右侧看上去空了一大块；页面也就显得歪。现在页头动作与内容共用同一条右边缘。
- **空列表只留一个新建按钮**：流程、站点、视图、身份、书签在没有内容时，页头和空状态各有一个同样的按钮。现在空状态下只在说明文字旁边留一个，有内容时回到页头。
- 标签页不再是缩在左上角的窄卡片：创建表单与列表都铺满内容宽度，名称、颜色、创建排成一行，创建按钮落在右缘。
- 性能监视器加上纵轴刻度、网格线与色块填充，指标里一眼能看出「到了百分之多少」而不只是「有波动」。指标顺序改为 Chrome 性能监视器的顺序：CPU → JS 堆 → DOM 节点 / 事件监听器 / 文档 / 文档帧 → 布局/秒 / 样式重算/秒；颜色按类别分组（CPU 暖色、内存紫、结构蓝、抖动粉）。
- **移动端模拟**：停靠面板新增「设备」页，可选 iPhone 15 / iPhone SE / Pixel 8 / Galaxy S24 / iPad mini，一次带上视口尺寸、像素比、触摸与移动端 UA。切换页面、跟随链接时模拟都保持，不会翻一页就变回桌面。
- **拖拽调尺寸**：设备页里有一个预览框，拖右下角直接改宽高，松手即应用。预览框里一格就是一 CSS 像素，数字会跟着指针走，不用猜比例。
- **设备与尺寸分开**：「应用设备」带全套移动端身份；「只改尺寸」只钉住视口大小，页面仍认为自己在桌面（无触摸、桌面 UA），用来验 768px 这类布局。清除设备时保留尺寸，只有「自适应」才回到铺满格位。
- **性能监视器**：新增「性能」页，指标与 Chrome/Edge 的性能监视器一致——CPU 使用率、DOM 节点、JS 事件监听器、文档、文档帧、JS 堆、布局/秒、样式重算/秒，每项配一条走势图；点指标名可以只看关心的几项。采样只在面板停在这一页时进行，切走即停。
- 性能监视器改为每秒采样 5 次，并按「距上一次的间隔」计算速率。原先每秒一次、且用「从开始到现在的总时长」当分母，把每次尖峰都摊平到整段历史里，页面上忙着布局时曲线照样是一条直线。现在 200ms 的卡顿也看得见，曲线按真实时间轴排布。
- 修好拖动面板分栏后原生 DevTools 盖回顶部：切到设备或性能页再拖分栏时，原生前端会被重新放回面板位置，而它是原生视图，必然盖住自绘面板。
- 缩放控件从工具栏移到两处：分辨率菜单与应用菜单，形状仍是 − 数值 +（点数值复位）。用 Ctrl + 加号/减号、Ctrl + 滚轮或 Ctrl + 0 缩放时，页面顶部会浮出当前百分比并自动消失。
- 开发者工具顶部控制条改为三个页签：前端（原生 DevTools）、设备、性能。页签窄到放不下文字时只留图标，悬停给出名称。
- 面板分栏改按格位计算，选手机尺寸后不会再把自己的面板挤成一百多像素宽。
- 书签或地址栏进入的网站登录后，提示「保存账号」会当场建好站点与独立身份，并直接以该身份启动。
- 修好「保存账号」点了报错：在还没建过站点的网站上登录时，点提示条里的保存会校验失败、账号存不进去。现在能正常建站点并打开账号表单；万一保存仍然失败，密码会留在待保存列表里，不会随着一次报错丢掉。
- 首次打开的使用指南重排：先讲这个窗口是什么——左边工作台、右边舞台，配一张结构示意——再说「建站点 → 录账号 → 启动」这条最短路径，最后才是 AI 能代做哪些事。
- 关掉存账号提示不再丢密码：捕获会记进消息中心，随时回去保存，不必退出重登。
- 多租户站点（租户名 + 用户名 + 密码）现在能正确识别账号：租户名随账号一起保存，同一用户名在不同租户下各算一个账号。
- 打开会跳转的站点不再白等 10 秒；普通表单提交、以及提交后清空输入框的登录页，也都能弹出存账号提示。
- 新增**消息中心**：登录捕获、账号问题、AI 操作三类记录统一留档，重启后仍在；每条都能直接处理——保存账号、重新登录、跳到 AI 动过的那一页。侧栏有入口，工具栏铃铛显示未读数。
- 工具栏收窄：开发者工具与 AI 接入移入右上角应用菜单，低频入口不再和常用控件挤在一行；菜单里开发者工具带勾选，AI 接入直接标出是否在跑。
- 页面内查找改为悬浮在页面右上角，不再占一行高度把页面往下压；Ctrl+F 在界面或页面里都能唤出，打开即聚焦并选中上次的查询词。
- 停靠的开发者工具在下拉菜单打开期间会自己让位。这次按「有没有浮层」统一判定，所有菜单都覆盖，嵌套菜单也正确——此前只有标签菜单会这样做，还传错了状态。让位时页面不再跟着长回整格宽度，所以打开下载面板或菜单时，分屏位置停在原处，不会再像是开发者工具消失了。
- 关掉标签页时它的开发者工具会一起关闭。此前面板前端仍在运行，标签条里却已经没有对应的页，也没有入口能关掉它。
- **AI 能看的东西补齐了**：新增 `read_browser_console`，一次读回页面的报错、控制台输出和网络请求，读完即清空，回答「上次读取之后发生了什么」；`wait_browser` 多了 `network-idle`，等页面所有请求发完并安静下来，不用再猜要等哪个元素；读页面时每个节点带上 `parent` 与 `depth`，能看出按钮属于哪个对话框；`screenshot_browser_tab` 加 `inline`，把图像本身随结果返回，供读不到本机路径的 AI 客户端使用。
- **AI 也能测性能了**：新增 `measure_browser_performance`，用与 Chrome 性能监视器同源的 CDP 计数器，给出八项指标在一段观察窗口里的均值、峰值、峰值时刻与最新值——回答「这个页面卡不卡」不再靠猜。连续调用会接着上一次继续、中间空档也在采样，所以「测一次 → 点一下 → 再测一次」能看见那次点击的开销；峰值时刻是相对毫秒，能与控制台日志的时间对上。另有 `read_browser_performance` 给需要逐点数据的调用方。面板正在采样时 AI 读取会接管而不重启，不会把用户正在看的图表清空。
- **修好 macOS 上 Dock 图标消失**：悬浮条和身份标签窗在创建时会把整个进程转成菜单栏型应用（accessory），而代码从不转回，于是 Dock 图标、应用菜单和 Cmd+Tab 一起消失。现在跨 Space 显示保留，进程类型不再被改动。
- **修好 macOS 应用菜单抢走页面快捷键**：Cmd+R / Cmd+Shift+R / Cmd+±/0 之前作用在应用外壳上——重载整个界面、缩放界面而不是当前页面；Cmd+W 更是直接关窗口或退出应用。现在这些都转发到当前页面，Cmd+W 先关标签页，没有标签页时才关窗口，关闭窗口改为 Cmd+Shift+W。
- **修好 macOS 上引擎版本读不到、孤儿浏览器回收失效、后台检测退出时刷错误日志**：`Info.plist` 路径少退了一层导致版本恒为空；`ps` 输出的 profile 路径含空格被截断，导致退出后残留的浏览器进程一个也认不出来；非 Windows 平台仍去调 `taskkill`，每次都会抛一个抓不到的异步错误。

### English

- Three fixes to "save account": saving no longer opens a browser on its own, the prompt disappears with the save, and it no longer sits over the dialog mask where it could be seen but not clicked. The first-run guide no longer hides it either.
- Fixed a launched account sitting on a blank page until a manual refresh: the empty placeholder page every new tab starts with was counted as "on screen" and covered the real page. The same comparison was used when switching pages and views.
- Fixed a launched account flashing a new tab for as long as the site takes to respond: the tab is now the foreground page from the moment it is created and already carries its destination, so the first frame shows a page that is loading rather than the one before it.
- The performance monitor was rearranged: name, current value and peak share one line, and the chart owns the line below at the panel's full width. The three axis labels (top / half / zero) moved into a narrow gutter left of the plot instead of competing with it for horizontal space; the zero label drops out in a narrow panel.
- Fixed the performance curve appearing to zoom by itself: a freshly opened panel stretched one second of data across the whole width and then squeezed it again with every batch of samples. The x axis is now a fixed window whose right edge is always "now" — the curve grows leftwards from the right edge in real time, and once full the oldest samples slide off the left, so the scale never changes.
- **The performance monitor now reads like Edge**: all eight series are straight polylines (the DOM, heap and layout lanes used to be stepped), the current value sits immediately after the metric's name in the curve's own colour instead of at the far right, and the top gridline is bright enough to read CPU's 100% against. The vertical axis still holds steady while spikes enter and leave the window.
- **Both the window and the interval are set in the performance panel's header**: a window of 10s–2min and an interval of 100ms–1s, applied on the spot, so you never leave the page being measured. The two Settings rows are gone. A narrow window with a fine interval is how you chase one stutter (more pixels per second); a long window with a coarse interval is how you watch memory creep.
- Row hover no longer darkens the whole lane: a curve that dims under the pointer reads as the data changing, and the hover hint belongs to the label line, which is the part that is actually a control.
- Fixed a systematic under-report in the performance readings: the first sample of a session has no previous counter to difference against, so its rate is unknown — it was being counted as zero. On a short window that fake zero could be half the answer: a two-sample window reported a busy page at half its real CPU.
- The message bell is always visible and marks unread news with a red dot instead of a number — a number widened the button and pushed it out of line with the icons beside it. Saving an account now also marks that notice read.
- **The bell beside the address bar now opens a popover in place**: it lists the newest few messages, and clicking one floats its detail beside the list — the full text, when it happened, and what it can still do (save the account / sign in again / show the page) or why it no longer has one. The foot of the panel opens the message centre for the full history. Both are layers: opening one message never pushes the others down, so the list stays exactly where it was. Rows on the message page itself work the same way. The bell used to switch straight to the message page, which had no way back — glancing at one message cost the page you were working on.
- **Management pages line up**: the page header reserved a whole caption-button band a second time, after the shell already reserved it, so every primary action sat 100-odd pixels left of the right edge of its own content and left a visibly empty strip beside it. Header actions and content now share the column's right edge.
- **One create button per empty page**: flows, sites, views, accounts and bookmarks drew the same action in the header and again in the empty state. While the list is empty the action now appears only next to the sentence explaining it, and returns to the header once there is something to list.
- The tags page is no longer a narrow card pinned to the top-left: its create form and list fill the content width, name / colour / create share one row, and the action closes that row on the right.
- The performance monitor gained a vertical scale, gridlines and a filled area, so a lane answers "at what percentage" instead of just "it moved". Metrics now follow Chrome's performance monitor order: CPU → JS heap → DOM nodes / listeners / documents / frames → layouts/s / style recalcs/s, with colour grouped by category (heat, memory, structure, churn).
- **Mobile emulation**: the docked panel gained a Device tab with iPhone 15, iPhone SE, Pixel 8, Galaxy S24 and iPad mini — viewport size, pixel ratio, touch and a mobile UA in one click. The emulation survives navigation, so following a link no longer drops the page back to desktop.
- **Drag to resize**: the Device tab has a preview box whose bottom-right corner drags the width and height, applying on release. One preview pixel is one CSS pixel, so the number tracks the pointer rather than a scale factor you have to guess.
- **Device and size are separate choices**: Apply device carries the full mobile identity; Size only pins the viewport while the page still believes it is a desktop (no touch, desktop UA), which is what checking a 768px layout needs. Clearing a device keeps its size — only adaptive goes back to filling the cell.
- **Performance monitor**: a new Performance tab with the same metrics as Chrome's and Edge's performance monitor — CPU usage, DOM nodes, JS event listeners, documents, document frames, JS heap, layouts/s and style recalcs/s — each with its own sparkline. Clicking a metric's name hides that metric. Sampling only runs while the tab is showing.
- The performance monitor now samples five times a second and derives each rate from the gap since the previous reading. At one sample a second, divided by the total elapsed time, every spike was averaged into the whole run and the chart was a flat line while the page was visibly busy. A 200ms stutter is now visible, and points are spaced by real time.
- Fixed the native DevTools panel reappearing over the Device and Performance tabs when the split was dragged: it is a native view, so being written back into place put it on top of our own panel.
- Zoom moved out of the toolbar into two places — the viewport menu and the app menu — keeping the − value + shape (click the number to reset). Ctrl + plus/minus, Ctrl + wheel and Ctrl + 0 raise a transient overlay with the new percentage, which fades on its own.
- The DevTools top strip is now three tabs: front-end (the native panel), device and performance. When the panel is too narrow for labels the tabs keep only their icons, with the name on hover.
- The panel's share of the split is now measured from the cell, so choosing a phone no longer squeezes the panel itself down to a hundred-odd pixels.
- Signing in on a site opened from a bookmark or the address bar now offers to save the account, creating the site and an isolated identity on the spot and launching it right away.
- Fixed "save this login" failing on a site the workspace had not seen yet: the capture path passed blank optional fields to the site schema, so the save was rejected. It now creates the site and opens the account form, and a save that still fails leaves the password in the pending list instead of consuming it.
- The first-run guide was reordered: it first explains what the window is — the workbench on the left, the stage on the right, with a layout diagram — then the three-step path, and only then what an AI can do instead.
- Closing the save prompt no longer loses the capture: it is recorded in the message centre, so you can go back and save it later instead of signing in again.
- Multi-tenant logins (tenant + user + password) are recognised properly: the tenant is saved with the account, and the same username under another tenant counts as a separate account.
- Sites that redirect no longer stall for ten seconds on open, and plain form logins — including pages that clear the fields after submitting — now offer to save the account too.
- Added a **message centre**: captured logins, account problems and AI actions are kept in one history that survives restarts, and each row can act — save the account, sign in again, or jump to the page the AI touched. Reachable from the rail, with an unread badge and a toolbar bell.
- The toolbar is down to the everyday controls: DevTools and AI access moved into the app menu at its right end, where the DevTools row shows a tick while it is open and the AI row states whether the endpoint is running.
- Find in page now floats over the page at the top right instead of taking a row of its own and pushing the page down. Ctrl+F works from the chrome and from inside the page, and opening it focuses and selects the previous query.
- A docked DevTools panel steps aside while any dropdown is open. That is now decided once, by whether a floating layer is open at all, so every menu is covered and nested menus keep the right state — before, only one menu did it, and it reported the wrong state.
- Stepping aside no longer widens the page back over the panel's half of the split, so opening the downloads panel or a menu leaves the seam where the user put it instead of looking like DevTools vanished.
- Closing a tab now closes its DevTools too. The front-end used to keep running with nothing in the strip naming it and no way left to close it.
- **The AI can now see more of a page**: `read_browser_console` returns the page's errors, console output and requests in one call and clears them, so it answers "what happened since I last looked"; `wait_browser` gained `network-idle`, which waits until every request has finished and the page has gone quiet instead of guessing which element to watch; page reads now carry `parent` and `depth` per node, so a button can be attributed to the dialog it sits in; and `screenshot_browser_tab` takes `inline` to return the image itself, for clients that cannot open a local path.
- **The AI can measure performance too**: `measure_browser_performance` reports, for a short observation window, each of the eight metrics' mean, peak, when the peak happened and the latest reading — from the same CDP counters Chrome's performance monitor uses, so "is this page slow" stops being a guess. Consecutive calls continue where the previous one left off and sampling keeps running in between, which is what lets "measure, click, measure again" show the cost of that click; the peak's offset pairs with the timestamps of console lines. `read_browser_performance` serves callers that want the points. When the panel is already sampling, an AI read takes it over instead of restarting it, so a user's chart is never wiped.
- **Fixed the Dock icon disappearing on macOS**: creating the floating strip or the identity label transformed the whole process into a menu-bar (accessory) app and nothing ever transformed it back, taking the Dock icon, the app menu and Cmd+Tab with it. Showing on every Space is kept; the process type is no longer touched.
- **Fixed the macOS app menu stealing page shortcuts**: Cmd+R / Cmd+Shift+R / Cmd+±/0 acted on the shell — reloading the whole UI and zooming the chrome instead of the page — and Cmd+W closed the window or quit the app outright. They now forward to the framed page; Cmd+W closes the tab first and only falls back to the window when there is none, and closing the window moved to Cmd+Shift+W.
- **Fixed macOS engine versions, orphan-browser sweeping and a spurious teardown error**: the `Info.plist` lookup walked one directory too far, so every engine reported no version; `ps` output holds an unquoted profile path with spaces, which was cut at the first space so no leftover browser was ever recognised; and `taskkill` was spawned on non-Windows platforms, raising an async error nothing could catch.

## [2.0.0] - 2026-11-08

### 中文

- **内置浏览器核心重写**：被测页面从「叠在界面之上的原生窗口」改为应用界面自身的一部分。菜单、弹窗、提示从此直接盖在页面上，不再有任何「被页面挡住」「先冻结再遮罩」的妥协。
- **界面全面翻新**：运行栏与页面导航合并为左侧一列，标签条贴边、动效统一；浅色主题换成明快的金黄主色。
- **书签并入浏览器**：新标签页顶部就是书签栏，悬停逐层展开、右键管理、拖拽排序；管理页支持多选批量删除。
- **启动更跟手**：点击账号立即切换过去；批量启动空格子先就位、逐格点亮并显示进度。
- **开发者工具停靠进页面格位**（分隔条可拖、页面实时跟随）；遇到 401 鉴权或代理认证会弹出登录框，凭据只存内存、退出即清。

#### 完整变更

**内置浏览器核心重写（webview 承载）**

- 旧方案里被测页面是系统级的原生窗口，永远叠在应用界面之上：菜单、toast、拖拽分屏的每个浮层都要先「冻结舞台 → 停放页面 → 盖 HTML → 回位」，仍然处处受限。2.0 把页面改成应用文档内的 webview 节点（ADR 0011），界面与页面同处一份 DOM——浮层天然盖住页面，冻结回路整套删除。
- **AI 与自动化能力原样保留**：控制面仍是 CDP，MCP 工具集不受影响；填充、截图、会话检测、语义定位全部照旧。CDP 空闲约 1.5 秒自动断开，Google 登录一类探测调试协议的风控页面看到的仍是干净 Chromium。
- **后台标签常驻**：切到账号页时页面继续活着，AI 截图、读页、开页照常工作，后台页截图毫秒级返回。
- **隔离与安全不降级**：每个身份仍是磁盘上独立的持久化分区——升级后所有登录态原样保留；页面进程无 Node、全沙箱、协议白名单，弹窗统一路由进应用的标签模型。
- 配套底座升级：Electron 45、凭据存储链路（safeStorage）全面异步化。
- 升级注意：页面节点随应用启动重建，若个别页面显示异常，重启应用即可；会话与凭据数据不受影响。

**界面与外壳**

- 外壳重做为扁平化平面风格：左侧一列上半是运行栏、下半是页面导航，设置改用侧边标签、整窗覆盖；顶部标签条贴边，选中态改用中性灰阶，浮层统一进出场动画。
- 收起侧栏后窗口就是普通浏览器；收起态为每个运行中的实例保留一个站点图标，点击切换。运行坞里不属于任何视图的分组更名为「实例」。
- 浅色主题主色重做：填充用明快金黄配深色文字，链接与彩色文字用专门的金色。
- 设置页常规选项按「外观 / 浏览 / 启动与填充 / 应用 / 工具」分节。
- 新建视图的默认布局为「无布局」，每个页面占满整块舞台，需要分格时再选布局。
- 首次打开改为弹出**使用指南**（一页讲清「建站点 → 录账号 → 启动」），取代逐个指控件的高亮教程。

**浏览器与开发者工具**

- DevTools 停靠进页面格位：分隔条可拖、拖动时页面实时跟随；支持绕过缓存的强制刷新。停靠面板在下拉菜单打开期间自动让位，菜单关闭后回到原位。
- 打开需要登录的网站（nginx 401、代理认证）弹出账号密码输入框；同一保护空间会话内只问一次，取消后短时间内安静。凭据只存内存，退出即清；服务器返回的中文保护区域说明自动还原。
- 点击账号或视图立即切换到浏览器页，页面后台继续加载；批量启动显示「正在启动 N/M」进度，页面逐格点亮，且不再闪现「实例」分组。
- 顶部标签条可拖动排序，中键点击关闭（格位内标签条同样支持）；把某一格正在显示的页拖到同一账号的另一格不再出现空白格。
- 新建页面选择器底部并排提供「空白页」与「干净会话」：一次性会话的空标签页用完即弃、不留登录状态。

**书签**

- 新标签页顶部书签栏：一层放平的书签与文件夹，悬停逐层展开、跨层级只保留一条路径；右键改名/删除，拖拽排序；放不下的收进右端溢出菜单。原有的书签瓦片网格移除。
- 书签并入左侧导航；站点页主操作改为「新建身份」。
- 管理页支持多选批量删除（文件夹连同其中全部内容一起移除）；行内操作按钮跟随行内容显示，宽窗口下不再出现在屏幕最右缘。
- 从 Edge / Chrome / Firefox 导入的书签直接合并到顶层，不再套一层浏览器根目录。
- 书签栏的文件夹面板限高滚动；二级及更深的面板贴视口定位，父面板滚动时自动收起，不再被裁切或悬错位置。

**其他修复**

- 侧栏收起态的运行数角标不再被窗口顶边裁掉一半。
- 英文界面下，应用自动生成的默认名称（新标签页、无身份页面的占位名、书签导入的「默认配置」「未命名文件夹」）跟随界面语言。

### English

- **The embedded browser core is rewritten**: pages move from native windows stacked above the UI into the app's own document. Menus, dialogs and toasts simply draw over pages — no more freezing, parking or burying.
- **A refreshed shell**: the running dock and page navigation merge into one left column; edge-attached tab strip, unified motion; the light theme moves to a crisp gold accent.
- **Bookmarks join the browser**: the new-tab page opens with a bookmark bar — hover to expand level by level, right-click to manage, drag to reorder; the management page supports multi-select delete.
- **Launches feel instant**: clicking an account switches right away; a batch launch seats its cells first, lights each page as it lands and shows progress.
- **DevTools dock into the page's cell** (draggable divider, the page follows in real time); HTTP 401 and proxy authentication now open a sign-in dialog — credentials live in memory only and die with the app.

#### Complete changes

**The embedded browser core is rewritten (webview carrier)**

- Pages used to be system-level native windows composited above the app UI: every floating layer — menus, toasts, split-view drags — had to freeze the stage, park the pages, draw HTML over the hole and restore. 2.0 hosts pages as webview nodes inside the app's own document (ADR 0011), so HTML simply stacks over them and the entire freeze loop is deleted.
- **AI and automation are unchanged**: the control plane is still CDP and the MCP tool set is unaffected; fill, screenshots, session checks and semantic targeting all work as before. CDP detaches after ~1.5s idle, so risk-control pages such as Google's sign-in still see a clean Chromium.
- **Background tabs stay alive**: switching to the accounts page keeps every page running — AI screenshots, reads and opens work as usual, and background-page screenshots come back in milliseconds.
- **Isolation and safety are not traded away**: each identity keeps its own persistent partition on disk — every login state survives the upgrade; page processes have no Node, run fully sandboxed behind a protocol allow-list, and popups are routed into the app's tab model.
- Underpinnings moved too: Electron 45 and a fully async credential chain (safeStorage).
- Upgrade note: page nodes are rebuilt on app start; if a page ever looks wrong, restarting the app fixes it. Session and credential data are unaffected.

**Shell & appearance**

- The shell is redrawn flat: one left column with the running dock above and page navigation below; settings covers the whole window with its own side tabs; the tab strip sits flush with the window edge, selection turned neutral grey, and floating layers share one entry/exit motion.
- With the sidebar hidden the window is a plain browser; each running instance keeps one site icon in the collapsed strip. The dock's group for instances outside any view is now called "Instances".
- The light theme's accent is redone: bright gold fills with dark text, and a dedicated deep gold for links and coloured text.
- The settings page's general options are grouped into sections (Appearance / Browsing / Launch & fill / Application / Tools).
- New views default to the "no layout" mode: each page fills the whole stage; pick a layout when you want cells.
- The first launch opens a **guide** (one page: create a site → add an account → launch), replacing the spotlight tour.

**Browser & DevTools**

- DevTools dock into the page's cell: draggable divider with the page following in real time; a cache-bypassing reload is available. A docked panel steps aside while a dropdown menu is open and returns when it closes.
- Websites requiring a sign-in (nginx 401, proxy auth) open a username-and-password dialog; each protection space is asked about once per session and dismissing it stays quiet for a while. Credentials are kept in memory only and die with the app; a server's non-ASCII realm is recovered automatically.
- Clicking an account or a view switches to the browser page right away while the page keeps loading; a batch launch shows "Starting N/M", lights each cell as its page lands, and no longer flashes through the loose "Instances" group.
- Tabs in the top strip can be dragged to reorder and closed with a middle-click (a cell's strip supports it too); dragging the page a cell was showing onto another cell of the same account no longer leaves a blank cell.
- The page chooser's footer offers "Blank page" and "Clean session" side by side: a blank tab in a throwaway session is a first-class choice, and nothing it picks up survives.

**Bookmarks**

- The new-tab page opens with a bookmark bar: one flat row of bookmarks and folders that expand level by level on hover, keeping a single hover path across levels; right-click to rename or delete, drag to reorder, overflow collected at the right end. The old tile grid is gone.
- Bookmarks join the left navigation; the sites page's primary action is now "New identity".
- The management page supports multi-select delete (a folder goes together with everything inside it); row actions follow the row's content instead of sitting at the screen's far edge.
- Bookmarks imported from Edge / Chrome / Firefox merge into the top level directly, without an extra browser root folder.
- Folder panels in the bookmark bar cap their height and scroll; panels below the root level pin to the viewport and collapse when their parent scrolls.

**Other fixes**

- The run-count badge on the collapsed sidebar is no longer clipped in half by the window's top edge.
- In the English UI, names the app generates automatically (the new-tab label, the placeholder for a page without an identity, and bookmark import's "Default profile" / "Untitled folder") follow the interface language.


---

1.x 及 0.x 的历史变更记录已归档至 [docs/changelog/archive-0x-1x.md](docs/changelog/archive-0x-1x.md)。
