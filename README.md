# Ensemble · 同台

**面向开发与测试的多账号浏览器。**
一套系统里的多个账号同时在线——测多角色权限，不用反复退出登录。

窗口第一行就是身份。每个身份一套独立的登录数据，点账号直接进到已登录的页面；
AI 通过 MCP 驱动这些页面，你随时看得见、随时接手。

[English](README.en.md) · [安全策略](SECURITY.md) · [贡献指南](CONTRIBUTING.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![CI](https://github.com/OneFanki/ensemble/actions/workflows/ci.yml/badge.svg)](https://github.com/OneFanki/ensemble/actions/workflows/ci.yml)
[![Electron](https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![Vue](https://img.shields.io/badge/Vue-3.5-42B883?logo=vue.js&logoColor=white)](https://vuejs.org/)

<p align="center">
  <img src="docs/screenshots/hero-demo.gif" alt="同台演示：一键同台切身份、拆出独立窗口并排对照、渐进式 MCP 驱动并导出 Playwright .spec.ts" width="900" />
</p>

## 为什么

同一个页面，管理员看得到删除按钮，成员看不到——你怎么确认？换个账号登录看一眼就有答案。
但要确认的往往不止一处：租户隔离、灰度开关、套餐边界，都得拿几个账号对照着看。每换一次
账号就退出重登一遍，慢，还容易漏掉切换之后才出现的问题。

Ensemble 把每个身份变成一套独立的登录数据：账号一键进站点，密码自动填好，几个账号同时
在线，互不干扰。需要并排看时，把页面拆出成独立窗口，或者多开几个 Ensemble 窗口。

## 与常见方案的差别

| 对比维度 | Chrome 多 Profile | Playwright / Cypress | 指纹 / 养号浏览器 | **Ensemble · 同台** |
| --- | --- | --- | --- | --- |
| 多账号同台对照 | 需要维护多个窗口与书签，账号与站点没有结构化关联 | 偏向无头脚本跑完即毁，不适合日常点开排查 | 偏营销/防封场景，常伴随闭源云同步与付费订阅 | 站点、身份、账号一等公民，单窗口切换或拆出并排对照 |
| 自动登录与凭据安全 | 密码留在浏览器内置管理器，无法按测试账号隔离复用 | 通常要自己在 `.env` 或脚本里手写登录步骤 | 多为云端托管或明文配置 | 系统密钥环加密 + 可选主密码；MCP 下密码只写不读 |
| AI 浏览器协作 | 无原生协议，需要额外装扩展或开调试口 | 脚本可控，但人在中途很难直观接手 | 无 AI 协作设计 | 内置渐进式 MCP 与站点级授权闸门，AI 操作时人随时看得见、接得手 |
| 测试资产沉淀 | 无法导出脚本 | 需全程手写定位与脚本 | 无 | 内置浏览器支持 Playwright 风格脚本，沉淀的流程可一键导出标准 `.spec.ts` |

## 三个概念

| | |
| --- | --- |
| **站点** | 被测系统的地址和登录方式 |
| **身份** | 一套独立的登录数据，有自己的浏览器 Profile；窗口第一行就是身份条 |
| **账号** | 你在某个站点里的一个用户，点一下就开出已登录的页面 |

<p align="center">
  <img src="docs/screenshots/browser.png" alt="工作台实拍：第一行是身份条与页面标签，舞台上是一个已登录的页面" width="900" />
</p>

<p align="center">
  <img src="docs/screenshots/identities.png" alt="账号面板：左栏是站点与身份，右栏是选中站点的账号表格" width="440" />
  <img src="docs/screenshots/new-tab.png" alt="空白页：搜索框与书签栏" width="440" />
</p>

## 多窗口

- 应用菜单、再次启动、任务栏图标右键都能**新开窗口**：站点、账号、书签和保存的密码都带着走
- 任意页面可**拆出独立窗口**，把两个账号的画面摆在一起对照；切回时目标窗口会浮出账号名，
  页面长得一样也分得清谁是谁
- **托盘列出所有窗口**，点谁把谁提到最前。主窗口可设置关闭进托盘，浏览器和 AI 端点继续
  运行；其余窗口关闭即退出
- 桌面角落的**运行悬浮条**（可关）列出所有开着的账号窗口，点一下切过去，最小化的也能拉回来

## AI 接入与 Playwright 兼容

设置里打开「AI 接入」，把端点配置粘进任何支持 Streamable HTTP MCP 的客户端（Claude Code、Cursor、Codex、ZCode 等）：

```json
{
  "mcpServers": {
    "ensemble": {
      "url": "http://127.0.0.1:47821/mcp",
      "headers": {
        "Authorization": "Bearer <在设置页复制的本地令牌>"
      }
    }
  }
}
```

- **渐进式工具发现（默认开启）**：面对 70+ 个工作区与浏览器工具，默认只向 AI 暴露 `describe_tools`（附带一句话分组速览，类似 Skills 索引）与 `call_tool`，用到哪个工具才按需读取它的完整参数 schema，大幅降低每次对话的上下文开销。需要客户端逐项列出所有工具时，可在设置页切回「完整列表」。
- **Playwright 风格脚本与一键导出**：AI 可通过 `run_browser_script` 在已登录的内置标签页里直接运行单页 Playwright 常用 `page` / `expect` 子集（含自动重试断言、`.filter()` 与 CSS 链式定位，不含 `page.route` / `frameLocator` / 多页 `context`）；走通后用 `save_flow` 存成流程，随时在流程页或用 `export_flow_playwright` 导出为标准 `@playwright/test` 的 `.spec.ts` 文件，明文密码自动转为读取环境变量，直接放进仓库和 CI 跑。
- **人机同台协作**：给 AI 一个测试环境地址和超管账号，它能建齐站点与租户账号并打开页面，你在主窗口里随时看得见、随时接手。

几条硬边界：

- 密码只写不读，进系统密钥环加密存储，可再加应用主密码
- 删除类工具要显式传 `confirm: true`
- 每次调用写一行审计日志，密码、口令、Token 一律脱敏
- 默认身份里 AI 只能读：点击、输入、执行脚本都要按站点授权，没授权过的会弹卡片问你
- 页面里写的地址指挥不了 AI 导航，防提示注入
- 本地优先、零遥测，所有数据与审计日志只留在你的本机目录

<p align="center">
  <img src="docs/screenshots/ai-policy.png" alt="AI 权限：四个档位与地址名单" width="900" />
</p>

## 其他能力

- **会话健康**：一键检测所有账号的登录态，掉线的一键打开登录页并填好凭据
- **批量启动**：勾几个账号一次全开；**登录捕获**：手动登录后提示保存
- **开发者工具**：F12 打开当前页的 DevTools，含设备模拟、实时性能监视器与线程/Worker 级 CPU 采样
- **书签**：文件夹树，可从本机 Edge / Chrome / Firefox 导入；空白页就是搜索框
- **数据**：配置导出导入（密码可选，口令加密后一起带走）；账号包把几个账号的登录交给别人
- **细节**：页面缩放、标签静音、深浅色跟随系统、应用内自动更新、`ENSEMBLE_HEADLESS=1`
  无窗运行、首次打开有八页使用指南

## 引擎支持

| 平台 | 完整支持（CDP） | 外部模式 | 检测但不支持 |
| --- | --- | --- | --- |
| Windows | Edge / Chrome / Brave / Vivaldi / Chromium | Firefox | — |
| macOS | Chrome / Edge / Brave / Vivaldi / Chromium | Firefox | Safari |
| Linux | Chrome / Chromium / Edge / Brave / Vivaldi（含 Flatpak、Snap） | Firefox | — |

内置浏览器是主界面；外部真实浏览器用来确认「在真人环境里也一样」，两边的登录态各自独立。
浏览器由系统安装和更新，Ensemble 不打包浏览器内核。

## 安装

从 [Releases](https://github.com/OneFanki/ensemble/releases) 下载，或访问展示页
<https://onefanki.github.io/ensemble/>。

发布产物**没有代码签名**（个人开源项目不购买证书），首次运行的告警属于预期：

- **Windows**：SmartScreen 点「更多信息 → 仍要运行」
- **macOS**：右键应用 →「打开」，或 `xattr -dr com.apple.quarantine /Applications/Ensemble.app`

## 开发

要求 Node.js >= 22.12、pnpm 12。

```bash
pnpm install
pnpm dev         # 开发模式
pnpm verify      # 全量校验：类型 + 单测 + 结构契约 + 构建
pnpm e2e:all     # 全部端到端套件（串行，无头运行）
pnpm dist        # 打包安装程序到 release/
```

首次安装 Electron 需要访问外网，国内网络可先配置代理：

```bash
export HTTPS_PROXY=http://127.0.0.1:7890
export HTTP_PROXY=http://127.0.0.1:7890
pnpm install
```

## 非目标

- 不做指纹伪装、反检测或自动化养号
- 不做 Chrome 平替：没有扩展商店、密码管理器与跨设备同步
- 不做用例管理、测试报告或 CI 平台
- 不支持 Safari 多开（Safari 没有独立的 profile 目录模型）

## License

[MIT](LICENSE) © 2026 OneFanki
