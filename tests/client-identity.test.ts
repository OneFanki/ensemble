import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { clientIdentityScript } from "@core/cdp/client-identity";

/**
 * 这段脚本守的是「补的是真实缺口、形状也对得上」这条契约。
 *
 * 缺口是实测出来的：Electron 的 `window.chrome` 是空对象，真实 Chromium 有
 * `csi` / `loadTimes` / `app` 三个成员；只补这三个、且在页面脚本之前执行，
 * Google 登录从「此浏览器或应用可能不安全」变为正常的账号校验。反过来，
 * `navigator.userAgentData` 与 `deviceMemory` 在真实 Chromium 的 about:blank
 * 上同样不存在，不是缺口——写进补丁就是把我们变得比真实浏览器更特殊。
 *
 * 下面这些键集合与键顺序不是推测：对照真实 Edge 158 的返回值逐项量过。
 * 「补了个形状不对的东西」比「没补」更容易被识别，所以形状本身是契约。
 */

const LOAD_TIMES_KEYS = [
  "requestTime",
  "startLoadTime",
  "commitLoadTime",
  "finishDocumentLoadTime",
  "finishLoadTime",
  "firstPaintTime",
  "firstPaintAfterLoadTime",
  "navigationType",
  "wasFetchedViaSpdy",
  "wasNpnNegotiated",
  "npnNegotiatedProtocol",
  "wasAlternateProtocolAvailable",
  "connectionInfo",
];

const CSI_KEYS = ["startE", "onloadT", "pageT", "tran"];

const APP_KEYS = [
  "isInstalled",
  "getDetails",
  "getIsInstalled",
  "installState",
  "runningState",
  "InstallState",
  "RunningState",
];

interface SandboxOptions {
  chrome?: Record<string, unknown>;
  navigationType?: string;
  protocol?: string;
  paintStartTime?: number;
}

/** 在假沙箱里真跑一遍脚本，返回它挂出来的 `window.chrome`。 */
function runScript(options: SandboxOptions = {}): Record<string, any> {
  const chrome = options.chrome ?? {};
  const window: Record<string, unknown> = { chrome };
  const timeOrigin = 1_700_000_000_000;
  const performance = {
    timeOrigin,
    timing: {
      navigationStart: timeOrigin,
      responseStart: timeOrigin + 120,
      domContentLoadedEventEnd: timeOrigin + 400,
      loadEventEnd: timeOrigin + 500,
      loadEventStart: timeOrigin + 480,
    },
    getEntriesByType: (kind: string) => {
      if (kind === "navigation") {
        return options.navigationType ? [{ type: options.navigationType }] : [];
      }
      if (kind === "paint") {
        return options.paintStartTime === undefined
          ? []
          : [{ name: "first-paint", startTime: options.paintStartTime }];
      }
      return [];
    },
  };
  vm.runInNewContext(clientIdentityScript(), {
    window,
    performance,
    location: { protocol: options.protocol ?? "https:" },
  });
  return chrome as Record<string, any>;
}

describe("clientIdentityScript", () => {
  const script = clientIdentityScript();

  it("patches exactly the window.chrome members Electron drops", () => {
    expect(script).toContain("window.chrome.csi");
    expect(script).toContain("window.chrome.loadTimes");
    expect(script).toContain("window.chrome.app");
  });

  it("does not fabricate APIs a real browser also lacks", () => {
    // 这两项在真实 Chromium 的 about:blank 上同样没有（实测 Edge），补它们
    // 属于指纹伪造，不是补齐。
    expect(script).not.toContain("userAgentData");
    expect(script).not.toContain("deviceMemory");
    // 更广的伪造面同样不允许出现。
    for (const forbidden of [
      "getImageData",
      "toDataURL",
      "WEBGL_debug_renderer_info",
      "resolvedOptions",
      "fonts",
      "hardwareConcurrency",
      "Notification",
    ]) {
      expect(script, `补丁不应触碰 ${forbidden}`).not.toContain(forbidden);
    }
  });

  it("only fills a gap and never overwrites an existing value", () => {
    const own = () => ({ tran: 1 });
    const chrome = runScript({ chrome: { csi: own } });
    expect(chrome.csi).toBe(own);
    // 其余缺口照常补上。
    expect(typeof chrome.loadTimes).toBe("function");
    expect(typeof chrome.app).toBe("object");
  });

  it("hooks chrome in the same order a real browser exposes it", () => {
    expect(Object.keys(runScript())).toEqual(["loadTimes", "csi", "app"]);
  });

  it("returns loadTimes with exactly the 13 fields real Chrome returns", () => {
    const loaded = runScript().loadTimes();
    expect(Object.keys(loaded)).toEqual(LOAD_TIMES_KEYS);
    // 单位是秒：真实浏览器给的是 epoch 秒，不是毫秒。
    expect(loaded.requestTime).toBeCloseTo(1_700_000_000, 3);
    expect(loaded.finishLoadTime).toBeCloseTo(1_700_000_000.5, 3);
  });

  it("returns csi with exactly the four fields real Chrome returns", () => {
    const csi = runScript().csi();
    expect(Object.keys(csi)).toEqual(CSI_KEYS);
    expect(csi.startE).toBe(1_700_000_000_000);
    expect(csi.onloadT).toBe(1_700_000_000_480);
    expect(csi.pageT).toBeGreaterThan(0);
  });

  it("reports the navigation type instead of a constant", () => {
    // 实测：链接点进 Other、刷新 Reload、后退 BackForward。
    expect(runScript().loadTimes().navigationType).toBe("Other");
    expect(runScript({ navigationType: "reload" }).loadTimes().navigationType).toBe("Reload");
    expect(runScript({ navigationType: "back_forward" }).loadTimes().navigationType).toBe("BackForward");
  });

  it("reports the transition code measured on each navigation kind", () => {
    expect(runScript().csi().tran).toBe(15);
    expect(runScript({ navigationType: "reload" }).csi().tran).toBe(16);
    expect(runScript({ navigationType: "back_forward" }).csi().tran).toBe(6);
  });

  it("does not claim an encrypted connection on a plain-http page", () => {
    // 本地开发站点几乎都是 http；在这里报 h2 会变成一个自造的破绽。
    const plain = runScript({ protocol: "http:" }).loadTimes();
    expect(plain.connectionInfo).toBe("http/1.1");
    expect(plain.npnNegotiatedProtocol).toBe("unknown");
    expect(plain.wasFetchedViaSpdy).toBe(false);
    expect(plain.wasNpnNegotiated).toBe(false);

    const secure = runScript({ protocol: "https:" }).loadTimes();
    expect(secure.connectionInfo).toBe("h2");
    expect(secure.npnNegotiatedProtocol).toBe("h2");
    expect(secure.wasFetchedViaSpdy).toBe(true);

    expect(plain.wasAlternateProtocolAvailable).toBe(false);
  });

  it("derives the first paint time from the paint timeline, not from a guess", () => {
    expect(runScript().loadTimes().firstPaintTime).toBe(0);
    expect(runScript({ paintStartTime: 250 }).loadTimes().firstPaintTime).toBeCloseTo(
      1_700_000_000.25,
      3,
    );
  });

  it("answers chrome.app the way a non-application page does", async () => {
    const app = runScript().app;
    expect(Object.keys(app)).toEqual(APP_KEYS);
    expect(app.isInstalled).toBe(false);
    expect(app.getDetails()).toBeNull();
    expect(app.getIsInstalled()).toBe(false);
    expect(app.InstallState.NOT_INSTALLED).toBe("not_installed");
    expect(app.RunningState.CANNOT_RUN).toBe("cannot_run");
    // 真实 Chrome 在非应用页面上是同步抛错，而不是安静地不回调。
    expect(() => app.runningState(() => undefined)).toThrow();

    const reported = await new Promise((resolve) => app.installState(resolve));
    expect(reported).toBe("not_installed");
  });

  it("leaves chrome.runtime alone", () => {
    // 普通网页上真实 Chrome 也没有 chrome.runtime（那是扩展上下文才有的）。
    expect(runScript().runtime).toBeUndefined();
  });
});
