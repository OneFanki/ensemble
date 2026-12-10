<div align="center">

# Ensemble · 同台

**面向开发与测试的多账号浏览器——测多角色权限，不用反复退出重登。**

[项目介绍页](https://onefanki.github.io/ensemble/) · [下载安装包](https://github.com/OneFanki/ensemble/releases/latest) · [English](README.en.md) · [安全策略](SECURITY.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![CI](https://github.com/OneFanki/ensemble/actions/workflows/ci.yml/badge.svg)](https://github.com/OneFanki/ensemble/actions/workflows/ci.yml)
[![Electron](https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![Vue](https://img.shields.io/badge/Vue-3.5-42B883?logo=vue.js&logoColor=white)](https://vuejs.org/)

<img src="docs/screenshots/hero-demo.gif" alt="同台演示：一键切身份、拆出独立窗口对照、渐进式 MCP 驱动并导出 Playwright .spec.ts" width="900" />

</div>

---

同一个页面，管理员看得到删除按钮，成员看不到，试用版还多了配额提示——平时要确认这些，得反复退出登录、清 Cookie、重输密码。

**Ensemble 把窗口第一行做成了身份条。** 每个账号自带独立的浏览器 Profile，点一下顶栏芯片直接切换视角，密码自动填好、互不干扰；也可以直接把已登录页面交给 AI 跑 Playwright 风格脚本，跑通后一键导出标准 `.spec.ts` 进 CI。

---

## 核心亮点

### 1. 每个身份都是独立浏览器，切账号就像切标签
- 站点记录地址和登录方式，每个账号独享一套 Cookie、Storage 与凭据，支持一键自动填表登录（不经剪贴板）。
- 点顶栏身份芯片在「管理员 / 成员 / 试用」之间秒切，其余身份在后台保持在线。
- 需要左右并排对照时，把任意页面**拆出成独立窗口**，或者直接多开一个 Ensemble 窗口。

### 2. 渐进式 MCP 接入 AI，省下 80%+ 上下文
- 支持 Claude Code、Cursor、Codex、ZCode 等任何 Streamable HTTP MCP 客户端。
- 默认开启**渐进式工具发现**，只暴露 `describe_tools`（附带分组一句话索引）与 `call_tool`，AI 用到哪个工具再按需读取完整参数定义，避免 70+ 工具 schema 一开场就吃掉上万 token。需要全量工具列表时，在设置页随时切回即可。
- AI 操作的页面就在你眼前的主窗口里，随时看得见、随时直接接手操作。

### 3. 内置跑 Playwright 风格脚本，一键导出标准 `.spec.ts`
- AI 可通过 `run_browser_script` 在已登录标签页里一次串联多步操作与断言，内置受控的单页 Playwright 常用 `page` / `expect` 子集（含自动重试断言、`.filter()` 与纯 CSS `.locator()` 链式定位；不含 `page.route`、`frameLocator` 与多页 `context`）。
- 走通的流程可保存复用，随时在流程页或用 `export_flow_playwright` 导出为标准 `@playwright/test` 的 `.spec.ts` 文件，敏感参数与登录凭据自动转为读取环境变量，直接放进仓库跑 CI。

### 4. 为日常开发与安全打底
- **F12 开发者工具**：原生 DevTools、设备模拟、实时性能曲线，以及渲染 / Worker / GPU 线程级 CPU 采样。
- **会话健康与批量开号**：一键巡检全站点登录状态、掉线一键补登、手动登录自动捕获、加密备份与账号包分享。
- **默认安全边界**：密码进系统密钥环（可选主密码），MCP 下**只写不读**；默认身份里 AI 只读，写操作按站点弹卡片审批；所有调用记入本机脱敏审计日志；页面里写的网址不能指挥 AI 导航。

---

## 为什么换掉旧办法

| 对比项 | Chrome 多 Profile | Playwright / Cypress | 指纹 / 养号浏览器 | **Ensemble · 同台** |
| --- | --- | --- | --- | --- |
| 多角色切号对照 | 要管一堆窗口，账号和站点没关联 | 跑完即毁，不适合日常点开排查 | 偏营销防封，多为闭源付费订阅 | 顶栏一键切身份，随时拆窗并排对照 |
| 凭据与自动登录 | 混在个人密码管理器里 | 要在 `.env` 或脚本里手写登录 | 常托管在第三方云端 | 本机系统密钥环加密，只写不读 |
| AI 浏览器协作 | 无原生 MCP 协议 | 跑在后台，人中途难直观接手 | 无 AI 协作与审批闸门 | 渐进式 MCP 省 80%+ token，人机同台随时接手 |
| 沉淀回归测试 | 不支持 | 全程手写定位与用例 | 不支持 | 内置跑 Playwright 风格脚本，一键导出 `.spec.ts` |

---

## 真实界面

<p align="center">
  <img src="docs/screenshots/browser.png" alt="工作台实拍：顶部第一行是身份条与页面标签，第二行是地址栏" width="445" />
  <img src="docs/screenshots/identities.png" alt="账号面板实拍：按站点归类账号，一键进站点与会话健康巡检" width="445" />
</p>

---

## 30 秒接入 AI MCP

打开「设置 → AI 接入」，复制配置粘进你的 MCP 客户端：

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

典型一句话闭环：给 AI 一个测试环境地址和超管账号，它会按需查阅工具、建齐测试租户与角色账号、在已登录标签页跑通权限校验，最后把流程导出成 `.spec.ts` 交给 CI。

---

## 安装与引擎支持

从 [GitHub Releases](https://github.com/OneFanki/ensemble/releases/latest) 下载对应安装包，支持应用内自动更新：

- **Windows**：`Ensemble-x.y.z-win-x64-setup.exe`（个人开源项目未购签名证书，SmartScreen 点「更多信息 → 仍要运行」）
- **macOS**：`mac-arm64.dmg` / `mac-x64.dmg`（首次右键点「打开」，或执行 `xattr -dr com.apple.quarantine /Applications/Ensemble.app`）
- **Linux**：`AppImage` / `amd64.deb`

主界面使用内置 Chromium；需要核对真实浏览器表现时，可一键拉起本机已装的 Chrome、Edge、Brave、Vivaldi、Chromium（完整 CDP 支持）或 Firefox（外部模式）。

---

## 本地开发

要求 Node.js >= 22.12、pnpm 12：

```bash
pnpm install
pnpm dev          # 开发模式
pnpm verify       # 全量校验：类型 + 单测 + 契约守护 + 构建
pnpm e2e:all      # 端到端回归（串行无头运行）
pnpm site         # 本地预览介绍页
pnpm demo:record  # 无头重录首屏中英双版动图（加 -- --mp4 可同时导出视频）
pnpm dist         # 打包安装程序到 release/
```

## 非目标

- 不做指纹伪装、反检测或自动化养号
- 不做 Chrome 替代品（不内置扩展商店、个人密码同步）
- 不做用例管理平台或 CI 托管服务
- 不支持 Safari 多开（Safari 无独立 Profile 目录模型）
