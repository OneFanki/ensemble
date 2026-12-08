# Ensemble 项目约束

> 本文件只保留每次任务都必须看到的约束。详细规范按任务读取，不一次性加载全部文档。
> 通用工程纪律（提交规范、文档纪律、踩坑升级机制）在本文件；项目特有的业务规则在
> `docs/architecture.md` 与 `docs/engineering/` 下。

## 定位

本地多身份浏览器工作台，用于验证权限系统与多人协作。Electron + Vue 3 + 纯 Node 核心层。

## 规则优先级

1. 用户当前明确要求
2. 数据正确性、账号隔离、凭据安全
3. 现有架构边界（`core` 不依赖 Electron、被测页面不进管理台 `BrowserWindow` 的特权上下文）
4. 局部便利

本文件中的「必须 / 禁止」是硬约束；「默认 / 优先」是一般策略，偏离时必须说明理由。

## 开发命令

```bash
pnpm install          # 安装依赖（Node >= 22.12，pnpm 12）
pnpm dev              # 开发模式（工作区在 %APPDATA%/ensemble-dev，与安装版互不干扰）
pnpm verify           # 全量校验：类型 + 单测 + 结构契约 + 构建（非 fail-fast）
pnpm test             # 核心层单元测试
pnpm typecheck        # Node 侧 + 渲染层类型检查
pnpm build            # 构建 out/
pnpm screenshots      # 重新生成 README 截图（需先 build）
pnpm e2e:all          # 串行跑全部 e2e 套件（每套自建 user-data-dir；并发会偶发假失败）
pnpm dist             # 打包三平台产物到 release/
```

单跑某个测试文件：`pnpm test tests/grid.test.ts`。单跑某个 e2e：`pnpm e2e:<名字>`。

## 强制约束

1. **浏览器有两种表面：内置为默认，外部为保真校验**（ADR `0006-embedded-browser-first`）。内置页面的宿主是主窗口渲染进程里的 `<webview>` guest（ADR `0011-webview-cdp-on-guest-pivot`），控制面走主进程 `webContents.debugger` 的 CDP，服务 AI 驱动、静默运行、录制与并排对比；外部驱动系统真实浏览器，用于确认「在用户真实环境里也一样」。两种表面共用身份/凭据/场景模型，**切换必须由用户显式触发**，不得静默重建登录态。guest 在 `will-attach-webview` 里强制 `nodeIntegration: false`、`contextIsolation: true`、`sandbox: true`、`nodeIntegrationInSubFrames: false`，不挂带权限的 preload；被测页面不得进入管理台自己的 `BrowserWindow` 渲染进程的特权上下文。
2. **`src/core/` 不允许 import `electron`。** 核心层要能在纯 Node 下测试，并为未来 CLI/CI 复用保留可能性。系统能力（safeStorage、screen、clipboard）由主进程注入。由 `tests/contracts/core-isolation.test.ts` 守护。
3. **每个身份一个独立 profile 目录**，路径 `<userData>/profiles/<envId>/<identityId>`。禁止两个身份共用 profile，禁止指向用户日常浏览器的 profile。
4. **凭据绝不进入渲染进程。** IPC 不返回明文密码；填充在主进程通过 CDP 完成；日志不打印密码或页面内容。
5. **进程清理只按 profile 路径归属。** 只清理命令行 `--user-data-dir` 指向自有 `profiles/` 根目录的进程，禁止按进程名批量杀浏览器。由 `tests/contracts/process-ownership.test.ts` 守护关键解析函数。
6. **场景启动必须原子。** 中途失败要回收本次已拉起的窗口，不能留下半套实例。
7. **不打包浏览器。** 引擎来自系统安装，版本由厂商更新；不要把 Playwright 自带浏览器或 Chromium 二进制放进安装包。由 `tests/contracts/no-bundled-browser.test.ts` 守护。
8. **主链路不用 Playwright 驱动人工窗口。** Playwright 会默认接管对话框与下载，会改变被测环境。AI 控制内置表面走进程内 `webContents.debugger`；Playwright 只允许通过显式开启的调试端口接管内置表面，或用于管理台自身的 E2E 测试。
9. **渲染层传给主进程的参数必须是可结构化克隆的纯数据。** Vue `reactive` 对象里的嵌套结构仍是 Proxy，IPC 会抛 `An object could not be cloned`。发 IPC 前先转换。
10. **浮层层级统一编号**：遮罩 70、弹窗内容 71、toast 100。新增浮层先对齐，不要各自取号。
11. **字体栈不得以泛型 `monospace` 结尾。** Windows 会把中文回退成宋体；等宽栈必须显式列出 CJK 无衬线字体。
12. **等宽字体只用于技术数据**（账号、路径、版本、时间戳）。含中文的标签用正文字体。
13. **界面文案与占位不得出现具体业务名或真实人名。** 用「本地开发环境」「管理员 · 主账号」这类中性示例。
14. **界面文案只回答「这是什么、点了会怎样」，不得出现设计决策或历史对比。** 禁止「不再…」「以前…」「原来是…」「而不是…」「（已废弃）」「迁移自…」这类句式，也禁止解释「为什么这样设计」。用户看到的应当是功能本身；看到「它不再限定你能看到哪些账号」只会觉得莫名其妙——他不认识那个旧的自己。版本变更写 CHANGELOG，设计理由写 ADR，代码注释留给自己。
15. **不写不必要的说明子标题、说明标签与解释性文案。** 判据只有一条：没这句话用户是否就不知道这是什么、或不知道点了会怎样；答案是「知道」就删掉。需要补充说明时，优先用图标 + hover tooltip（`v-tooltip`）承载，不占版面；只有影响安全、不可逆操作或会导致数据丢失的说明才允许常驻显示。设置项、表单字段、列表行一律默认只留「名称 + 控件」，不要每行配一句解释。
16. **启动参数必须包含 `--disable-sync`。** 浏览器会自动用 Windows 账户登录并把同步数据（书签、扩展、密码）灌进新 profile，导致每个测试实例都带着操作者的账号和扩展。禁止改用 `--disable-extensions` 来规避——那会禁掉被测站点需要的扩展。
17. **MCP 工具永远不返回明文密码。** 可以写密码（`password` 参数进加密凭据库），但不得提供读密码、复制密码或任何回显明文的工具与字段。删除类工具必须要求 `confirm: true`；启动类只受「运行」权限控制，不得按环境名字或其它启发式额外加确认。
18. **MCP 端点只绑 `127.0.0.1`，并且必须校验 Bearer Token、`Host` 与 `Origin`。** 新增工具时按 read / write / run / danger 定档，权限开关在设置页控制；审计日志写入前对 `password|passphrase|token|secret` 递归脱敏。
19. **退出顺序固定**：先停 MCP → 销毁托盘 → 回收浏览器。由 `tests/contracts/tray-mcp-lifecycle.test.ts` 守护，禁止在 `before-quit` 里提前置 `quitting` 绕过。
20. **本仓库是公开仓库，任何地方都不得出现开发者私有业务的内容。** 包括代码、注释、文档、测试数据、截图、commit message、CHANGELOG。
    - **禁止出现的**：私有产品名、公司名、内部系统代号、真实客户或同事姓名、内网地址与主机名、真实的账号密码与 Token、私有业务术语（某个内部模块的专有叫法）。
    - **判断标准**：换一个从没接触过这些项目的人来看，这段内容是否**只有在知道那件事的前提下才成立**。是，就属于要脱敏的内容。
    - **正确做法**：把学到的东西写成**通用情形**。「某个三字段登录（租户名/用户名/密码）的后台」而不是「某某系统的登录」；「被测服务端」而不是「某某服务的后端」。通用写法信息量不减，反而更容易被后来的人用上。
    - **不要试图用拼接字符串、编码、缩写等方式把私有名词藏起来**——那只是让检查失效，同时让泄漏更难被发现。
21. **提交前必须对照本文件与相关规范做一次自查。** 检查项至少包括：私有业务内容（第 20 条）、凭据与密码（第 4、17 条）、身份隔离（第 3 条）、界面文案（第 13–15 条）、`git add` 范围（本文件 Git 规范）。
    - 发现违规时**终止提交**，把命中的文件、行号与原因告诉用户，等用户决定怎么处理。
    - 不因为「只是注释」「只是测试数据」「马上会改」而放行。
22. **所有写操作的表单都在 `Modal` 里。** 页面正文只留列表与筛选，新建、编辑、改名一律开弹窗；只有本身就是界面的一块（地址栏、搜索框、地址列表的添加行）可以例外。表单提交成功才关闭弹窗，失败保留输入。不要为了「少弹窗」把表单改成页面正文里的内联表单或就地编辑——那会把列表挤下去、把行重排，这两件事都真出过。非表单的选择（新建什么、选哪个账号）用浮层；由 `tests/contracts/forms-are-dialogs.test.ts` 与 `docs/architecture.md` 的界面组件表共同约束。
## 质量要求

- TypeScript 保持 strict，不用 `any` 绕过类型（第三方边界处允许 `any`，但必须局部收口）。
- 修复缺陷时补回归测试；测试断言行为契约（输入→输出、边界约束），禁止写「变更检测器」式测试。
- 碰到报错或诡异行为，先查 `docs/engineering/踩坑库.md`；解决后当场追加条目（含日期）。
- 公共接口、目录结构或核心模式变化后，同步更新 `docs/architecture.md`；重大架构决策写 ADR 到 `docs/architecture/adr/`，**被否方案必填**。
- 修改看似冗余的代码前，先 `git log -p -S <符号>` 查原始意图；确认是防御性设计就保留并注释原因。
- 内置浏览器表面的改动（视图、分区、CDP 门面）必须在实机里用真实页面验证，不能只靠单测：分区是否真的隔离、截图在最小化后是否还能出图，都只能靠跑起来看。
- 单文件膨胀到难以阅读时主动拆分，不在失衡结构上无限追加补丁；新文件硬上限 800 行，存量巨石文件天花板由 `tests/contracts/file-size.test.ts` 棘轮守护（只许降不许涨）。
- 文档改一次压缩一次：过时信息当场删除、重复合并、同一结论只留一个详细版本。

## 进上下文的文本

工具描述与 `SERVER_INSTRUCTIONS` 会被拼进**每一个** AI 会话，一次会话读一次、每次都要付 token。写这类文本只有一条判据：

> 这句话是 AI 用它的时候需要知道的，还是我们实现时想过的？

- **只写「怎么用、什么时候用」。** 不写设计理由、不写历史对比、不写「为什么做成这样」——那是代码注释与 ADR 的活儿。
- **不重复已有前提。** 指令里说过一遍的规则（定位用 label / text、凭据只写不读、开页如何归属账号），工具描述里不要再各说一遍。
- **不写实现细节。** 字段从哪来、失败分支有几种都省略，只留调用方能据以行动的结论。
- **`SERVER_INSTRUCTIONS` 有 2000 字符硬预算**（`tests/mcp-server.test.ts` 钉住）。加一条规则就要从别处省出等量的字，禁止放宽上限。
- **加指令同时加契约。** 「AI 不写就会做错」的行为写进 `tests/contracts/ai-guidance.test.ts`；只改文案不加断言，下次重写就会把它顺手删掉，而那一刻没有任何测试会变红。

细节与三类冗余的展开见 `docs/engineering/ai-tools.md` §5。

## Git 规范

- 未得到当次明确指令，不提交、不推送；提交与推送是两个独立授权。
- **提交前自查，违规就停下。** 按强制约束第 21 条逐项对照本文件；发现私有业务内容、明文凭据或越界的 `git add` 时终止提交并报告，不自行判断「这条不算」。
- 提交格式 `type(scope): 中文描述`，`type` 只用 feat/fix/refactor/docs/test/chore，`scope` 必填（core/main/renderer/preload/docs/build/root），header ≤ 100 字符。commit message 同样适用第 20 条。
- 多 AI 并发是常态：`git add` / `git commit` 只包含当前任务文件，禁止 `git add -A`、`git add .`、`git commit -a`。
- 禁止对全项目执行自动修复（`lint --fix`、`format --write`）；检查只针对本次改动文件。

## 按任务读取

| 任务 | 必读 |
| --- | --- |
| 任何代码改动 | 本文件 + `docs/architecture.md` |
| 改动浏览器启动、CDP、窗口定位 | `docs/engineering/cdp-playbook.md` |
| 改动凭据、自动填充、启动与 MCP 权限 | `docs/architecture.md` 的安全边界一节 |
| 增删 MCP 工具、改动 AI 调用的时限或返回形状 | `docs/engineering/ai-tools.md`（契约测试会检查工具集合一致） |
| 新增浏览器动作（点击/滚轮/拖拽/上传/弹窗等） | `docs/engineering/browser-action-coverage.md`（先查清单里是否已有、是否标了不做） |
| 接手正在推进的功能改造 | `docs/plans/`（已决定要做的事项、顺序与验收；做完就移出） |
| 遇到报错或反常行为 | `docs/engineering/踩坑库.md` |
| 做架构取舍 | `docs/architecture/adr/` 现有决策，先看是否已被否 |
| 打包、发布、升级 Electron | `docs/engineering/release.md` |
| 改动管理台界面、更新 README 截图 | `.agents/skills/screenshot-refresh/SKILL.md` |
| 新增依赖 | 先确认是否真需要；UI 层禁止引入 Element Plus 一类带视觉主张的组件库 |

## 文档落点

| 内容 | 位置 |
| --- | --- |
| 当前架构与数据模型 | `docs/architecture.md` |
| 架构决策记录 | `docs/architecture/adr/` |
| 工程规范与操作手册 | `docs/engineering/` |
| 已决定的改造计划（有顺序与验收，做完移出） | `docs/plans/` |
| 方向判断（未必会做） | `docs/roadmap.md` |
| AI 工具能力矩阵（档位 / 闸门 / 时限 / 返回形状） | `docs/engineering/ai-tools.md` |
| 经验型踩坑 | `docs/engineering/踩坑库.md` |
| 用户可见说明 | `README.md` |
| 安全策略 | `SECURITY.md` |

## 标识

- 产品名：Ensemble / 同台
- GitHub：`OneFanki/ensemble`
- appId：`io.github.onefanki.ensemble`
- 环境变量前缀：`ENSEMBLE_`

## 验证清单

交付代码前至少：

```bash
pnpm verify
pnpm e2e:all
```

涉及浏览器启动、登录填充、窗口定位的改动，还必须在真实浏览器上手工验证，并确认退出后无残留进程：

```powershell
Get-CimInstance Win32_Process |
  Where-Object { $_.Name -match "msedge|chrome" -and $_.CommandLine -like "*Ensemble*" }
```
