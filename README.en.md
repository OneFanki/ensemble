<div align="center">

# Ensemble · 同台

**The multi-account browser built for development and testing — stop signing out just to check another role.**

[Website](https://onefanki.github.io/ensemble/) · [Download](https://github.com/OneFanki/ensemble/releases/latest) · [中文](README.md) · [Security](SECURITY.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![CI](https://github.com/OneFanki/ensemble/actions/workflows/ci.yml/badge.svg)](https://github.com/OneFanki/ensemble/actions/workflows/ci.yml)
[![Electron](https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![Vue](https://img.shields.io/badge/Vue-3.5-42B883?logo=vue.js&logoColor=white)](https://vuejs.org/)

<img src="docs/screenshots/hero-demo-en.gif" alt="Ensemble demo: one-click identity switching, side-by-side pop-out windows, Progressive MCP, and Playwright .spec.ts export" width="900" />

</div>

---

On the same page, an admin sees the Delete button, a member does not, and a trial user sees a plan limit banner. Normally checking all three means signing out, clearing cookies, and retyping passwords over and over.

**Ensemble turns the top row of your browser into an identity switcher.** Every account runs in its own isolated browser profile with auto-filled credentials from your OS keychain. Switch roles in one click, pop pages out side by side, or hand signed-in tabs to your AI agent via Progressive MCP and export working flows as standard Playwright `.spec.ts` files.

---

## Highlights

### 1. Every identity is its own isolated browser
- Sites store URLs and login recipes; each account keeps isolated cookies, storage, and encrypted credentials (auto-filled without touching the clipboard).
- Click any identity chip in the top bar to switch between Admin, Member, and Trial instantly while the other sessions stay online.
- Need side-by-side comparison? **Pop any page out into its own window**, or open another Ensemble window.

### 2. Progressive MCP — 80%+ fewer tool-schema tokens
- Works with Claude Code, Cursor, Codex, ZCode, and any Streamable HTTP MCP client.
- Defaults to **progressive tool discovery**: advertises only `describe_tools` (carrying a grouped one-line catalog) and `call_tool`, loading full JSON schemas on demand instead of dumping 70+ tool definitions into every prompt. Switch back to full list anytime in Settings.
- Every page the AI drives stays right in your main window so you can watch and take over at any moment.

### 3. Run Playwright-style scripts & export standalone `.spec.ts`
- Call `run_browser_script` to run multi-step async interactions and assertions inside signed-in tabs using a guarded single-tab subset of Playwright's `page` and web-first retrying `expect` APIs (supports `.filter()` and CSS `.locator()` chaining; excludes `page.route`, `frameLocator`, and multi-page `context`).
- Save working runs as reusable flows, then export them from the Flows page or via `export_flow_playwright` as standard `@playwright/test` `.spec.ts` files — secrets automatically map to `process.env.*` for CI.

### 4. Built for real dev & security boundaries
- **F12 DevTools**: native DevTools, device emulation, live performance metrics, and per-thread/Worker CPU tracing.
- **Session health & batch launch**: check every account's login state in one click, capture manual logins, and share encrypted account bundles.
- **Hard local boundaries**: passwords live in the OS keychain (optional master password) and are write-only; in the default identity the AI is read-only until you approve a site; every call writes a redacted local audit line; untrusted URLs inside pages cannot steer navigation.

---

## How it compares

| Focus | Chrome Profiles | Playwright / Cypress | Antidetect browsers | **Ensemble** |
| --- | --- | --- | --- | --- |
| Multi-role switching | Many windows, no site/account model | Ephemeral runs, awkward for manual QA | Closed-source, paid cloud sync | One-click top bar switch + pop-out side-by-side |
| Credentials & login | Mixed with personal password manager | Manual login scripts & `.env` files | Often hosted in vendor cloud | Local OS keychain, write-only, clipboard-free autofill |
| AI collaboration | No native MCP protocol | Headless, hard to hand over mid-run | No AI protocol or approval gates | Progressive MCP (80%+ less tokens) + live human takeover |
| Reusable tests | None | Write every locator by hand | None | Run Playwright-style scripts & export CI-ready `.spec.ts` |

---

## Real app screenshots

<p align="center">
  <img src="docs/screenshots/browser-en.png" alt="Real workbench UI: identity bar and tabs on row one, address bar on row two" width="445" />
  <img src="docs/screenshots/identities-en.png" alt="Accounts panel: role accounts grouped by site with one-click launch and session health" width="445" />
</p>

---

## Connect your AI in 30 seconds

Enable **AI access** in Settings and paste this into your MCP client:

```json
{
  "mcpServers": {
    "ensemble": {
      "url": "http://127.0.0.1:47821/mcp",
      "headers": {
        "Authorization": "Bearer <local token copied from Settings>"
      }
    }
  }
}
```

---

## Download & browser engines

Grab an installer from [GitHub Releases](https://github.com/OneFanki/ensemble/releases/latest) (includes in-app auto-updates):

- **Windows**: `Ensemble-x.y.z-win-x64-setup.exe` (unsigned personal OSS build — click *More info → Run anyway* in SmartScreen)
- **macOS**: `mac-arm64.dmg` / `mac-x64.dmg` (right-click → *Open*, or run `xattr -dr com.apple.quarantine /Applications/Ensemble.app`)
- **Linux**: `AppImage` / `amd64.deb`

The embedded Chromium workbench is the primary surface; when you want to verify behavior in a real browser, launch your installed Chrome, Edge, Brave, Vivaldi, Chromium (full CDP), or Firefox (external mode) in one click.

---

## Development

Requires Node.js >= 22.12 and pnpm 12:

```bash
pnpm install
pnpm dev          # development mode
pnpm verify       # typecheck + unit & contract tests + build
pnpm e2e:all      # full headless E2E suite
pnpm site         # preview landing page locally
pnpm demo:record  # re-record ZH/EN hero GIFs offscreen (add -- --mp4 for video)
pnpm dist         # package installers into release/
```

## Non-goals

- No fingerprint spoofing, antidetect, or account farming
- Not a Chrome replacement (no extension store or cloud password sync)
- Not a test management platform or hosted CI runner
- No Safari multi-profile support (Safari has no independent profile directory model)
