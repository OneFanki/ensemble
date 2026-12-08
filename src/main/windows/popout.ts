// 拆出窗口：独立 OS 窗口承载单个页面，与主窗口生命周期解耦。

import { BrowserWindow } from "electron";
import { join } from "node:path";
import { isBlankTab } from "@shared/embedded";
import { ctx } from "../app-context";

import { appDisplayName, headless, isDarkTheme, isDev } from "../config";
import { ensureEmbeddedBrowser } from "../embedded-bridge";
import { PopoutManager } from "../embedded/popout";
import { appIconPath } from "../tray-menu";

/**
 * 创建一个拆出窗口。
 *
 * 它只是页面容器：安全三件套与主窗口一致，`webviewTag` 供它承载 guest 节点，
 * preload 只暴露 guest 生命周期通道，没有任何其它能力。
 *
 * 不挂 `parent`。挂上之后弹窗是主窗口的 owned window：主窗口最小化或被收起时
 * 它跟着不可见，而拆窗的意义恰恰相反——主窗口收起来，这一页还要在。窗口生命
 * 周期因此彻底解耦，「不留孤儿」改由显式登记承担：主窗口销毁时
 * `popouts.dockAll()` 回收全部弹窗（见 `createWindow` 的 `closed` 钩子），退出
 * 路径上的同一句在 {@link shutdownAndQuit}。
 *
 * 底色按当前主题取，同时作为 query 参数传给页面：弹窗在页面加载出第一帧之前
 * 只有一层空底色，浅色主题下写死深色就是一块黑。
 */
export async function createPopoutWindow(tabId: string): Promise<BrowserWindow> {
  const theme = ctx.settingsCache?.theme ?? "system";
  const dark = isDarkTheme(theme);
  const win = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 420,
    minHeight: 320,
    show: !headless,
    backgroundColor: dark ? "#0b0d10" : "#f3efe6",
    title: appDisplayName,
    ...(appIconPath() ? { icon: appIconPath() } : {}),
    webPreferences: {
      preload: join(__dirname, "../preload/popout.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
      spellcheck: false,
    },
  });
  ctx.guestManager.install(win.webContents);
  // closed 事件到达时窗口已销毁，届时再读 win.webContents 会抛
  // "Object has been destroyed"；提前把引用拿好。
  const hostedContents = win.webContents;
  win.once("closed", () => {
    ctx.guestManager.uninstallHost(hostedContents);
  });
  const query = `theme=${dark ? "dark" : "light"}`;
  /*
   * The dev URL has no trailing slash ("http://localhost:5174"), so string
   * concatenation used to produce "http://localhost:5174popout.html" — an
   * invalid URL whose rejection this function then swallowed, leaving a window
   * that was only its background colour while the mount request waited on a
   * renderer that would never answer. `new URL` joins against the base the way
   * the main window's own dev load resolves, and a failed load now propagates:
   * a popout whose container did not load is a failed popout, and the caller
   * docks the window and reports it instead of leaving a black rectangle behind.
   */
  const loadPromise =
    isDev && process.env["ELECTRON_RENDERER_URL"]
      ? win.loadURL(new URL(`popout.html?${query}`, `${process.env["ELECTRON_RENDERER_URL"]}/`).toString())
      : win.loadFile(join(__dirname, "../renderer/popout.html"), { query: { theme: dark ? "dark" : "light" } });
  try {
    await loadPromise;
  } catch (error) {
    win.destroy();
    throw new Error(
      `拆出窗口容器加载失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  // 弹窗尺寸变化时重新记录页面 bounds（截图路径与在屏判断读它）。
  win.on("resize", () => {
    if (!ctx.embedded || win.isDestroyed()) return;
    ctx.embedded.syncPopoutBounds(tabId);
  });
  return win;
}

/**
 * 拆出编排：先登记弹窗（挂载路由按登记表走），再换代挂载；失败时把弹窗
 * 收掉，不留半套窗口（场景启动原子性约束同样适用于这里）。
 *
 * 空白页在这里直接拒绝。判定放在主进程而不是只做在菜单里：界面禁用只是
 * 提示，把动作从 AI 或任何别的入口送进来时，它就是唯一还站着的闸门。空白页
 * 没有可搬的像素，换代的唯一结果是多出一个空窗口，还占着该实例的唯一弹窗名额。
 */
export async function popOutBrowserTab(tabId: string): Promise<{ windowId: number }> {
  const browser = ensureEmbeddedBrowser();
  const manager = ctx.popouts;
  if (!manager) throw new Error("拆出窗口不可用");
  const info = browser.describeTab(tabId);
  if (isBlankTab(info)) throw new Error("空白页没有内容可以拆出");
  const win = await manager.popOut(tabId, info.instanceId);
  try {
    await browser.remountCarrier(tabId, "popout");
  } catch (error) {
    await manager.dock(tabId).catch(() => undefined);
    throw error;
  }
  return { windowId: win.id };
}

/** 收回编排：先换代回主窗口（登记已撤，挂载自然落在主窗口），再销毁弹窗。 */
export async function dockBrowserTab(tabId: string): Promise<void> {
  const manager = ctx.popouts;
  if (!manager?.has(tabId)) return;
  const browser = ensureEmbeddedBrowser();
  await manager.dock(tabId);
  await browser.remountCarrier(tabId, "stage");
}

/** 拆出窗口的装配。声明早、装配晚：路由先可用，环境知识在窗口创建时才需要。 */
export function installPopoutManager(): void {
  ctx.popouts = new PopoutManager({
    createWindow: (tabId) => createPopoutWindow(tabId),
    // 用户点了弹窗的 X：窗口已销毁，把页面换回主舞台。登记在 closed 钩子里
    // 已撤，挂载请求此刻指向主窗口。
    onWindowClosed: (tabId) => {
      const browser = ctx.embedded;
      if (!browser) return;
      void browser.remountCarrier(tabId, "stage").catch(() => undefined);
    },
  });
}

/** 挂载请求发往的窗口：该页拆出了弹窗就是弹窗，否则是主窗口。 */
export function mountTargetFor(tabId: string): BrowserWindow | undefined {
  const popped = ctx.popouts?.windowFor(tabId);
  if (popped && !popped.isDestroyed()) return popped;
  return ctx.mainWindow && !ctx.mainWindow.isDestroyed() ? ctx.mainWindow : undefined;
}
