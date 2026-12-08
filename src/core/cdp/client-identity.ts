/**
 * 让内置页面看到一个**正常 Chromium**，而不是一个 `window.chrome` 为空的残件。
 *
 * ## 补的是什么
 *
 * Electron 的 `window.chrome` 是一个**空对象**：`chrome.csi`、`chrome.loadTimes`、
 * `chrome.app` 一个都没有。真实 Chromium 三者都在——它们是浏览器层在渲染进程里
 * 挂上的绑定，页面脚本无法凭空造出，所以「有没有」本身就是身份判据。
 *
 * 实测（本项目，2026-12）：裸 Electron 提交 Google 登录时稳定落到
 * 「此浏览器或应用可能不安全」拒绝页；**只补这三个成员**、且在页面脚本之前执行，
 * 同一账号改为返回「找不到此账号」——与真实 Edge 一致。只补 Client Hints、
 * 只补 `navigator.userAgentData.brands`、只补通知权限都不解锁。
 *
 * ## 为什么废弃的 API 还能当判据
 *
 * 这三个 API 已被 Chrome 标记废弃（性能测量职责交给 Navigation Timing L2 /
 * Paint Timing / Resource Timing），但**废弃不等于移除**：Chrome 因兼容策略一直
 * 留着它们，实测 Edge 158 仍在。对风控方来说，废弃与否无关紧要——它们看中的是
 * 「真实 Chrome 一定有、别的运行时造不出」，一个稳定、专有、无法由页面伪造的
 * 出处标记。所以这里是**恢复出厂形状**，不是伪装。
 *
 * ## 边界（这条要守住，别顺着往下补）
 *
 * **只补「正常 Chromium 本来就有、被 Electron 裁掉」的东西，并且形状要对得上。**
 * 不做指纹伪造：canvas / WebGL / 字体列表 / 时区 / 语言 / 硬件特征一律不动。
 *
 * 判据一句话：**是在补一个正常浏览器本来就有的东西，还是在造一个用户没有的
 * 特征？** 前者做，后者不做。
 *
 * 由此推出**不做**：`navigator.userAgentData` 与 `navigator.deviceMemory`
 * 在真实 Chromium 的 `about:blank` 上同样不存在（实测 Edge），它们不是缺口。
 *
 * ## 形状以实测为准
 *
 * 键集合、键顺序、返回值语义都对照真实 Edge 量过（见 `tests/client-identity.test.ts`）：
 *
 * - `Object.keys(chrome)` 是 `["loadTimes","csi","app"]`，按这个顺序挂。
 * - `loadTimes()` 13 个字段；`navigationType` 随导航类型变（`Other` / `Reload` /
 *   `BackForward`），不是常量。
 * - `csi()` 4 个字段；`tran` 同样是变值（实测链接 15、刷新 16、后退 6）。
 * - `chrome.app.runningState()` 在非应用页面上**同步抛错**，不是安静地不回调。
 * - `connectionInfo` 跟着协议走：本地 http 页面报 `h2` 就是自报一个不存在的
 *   加密连接，反而成了新破绽。
 *
 * ## 时机
 *
 * 必须在页面自己的脚本之前执行。站点在首屏就检查 `window.chrome`，晚一步
 * 只能看到一个已经做出判定的页面（实测：加载完成后再注入无效）。
 * `Page.addScriptToEvaluateOnNewDocument` 是目前唯一能做到这一点的通道。
 *
 * ## 复查点
 *
 * 这三个 API 已被标记废弃。若将来某个 Chromium 版本真的删掉了它们，而页面
 * 不再需要这条判据，这个补丁也应当一并撤掉——按本文件的判据，那时它就不再是
 * 「补一个真实浏览器本来就有的东西」了。
 */

/**
 * 页面脚本：补齐被 Electron 裁掉的 `window.chrome` 成员。
 *
 * 每一条都先判空。将来 Electron 补上了这些成员，这里会自动让位，不会把
 * 更好的原生实现盖掉。返回值取自页面自己的计时数据，不写死时间戳。
 */
export function clientIdentityScript(): string {
  return `(() => {
  if (!window.chrome) return;

  /** 本次导航的类型，来自 Navigation Timing；取不到就按普通导航处理。 */
  const navigationKind = () => {
    try {
      const entries = typeof performance.getEntriesByType === "function"
        ? performance.getEntriesByType("navigation")
        : [];
      const entry = entries && entries[0];
      return (entry && entry.type) || "navigate";
    } catch {
      return "navigate";
    }
  };

  // 顺序与真实 Chrome 一致：loadTimes、csi、app。
  if (!window.chrome.loadTimes) {
    window.chrome.loadTimes = function loadTimes() {
      const timing = performance.timing || {};
      const seconds = (value) => (value ? value / 1000 : 0);
      const kind = navigationKind();
      /*
       * 连接信息只能从协议推断：页面 JS 观察不到实际协商结果。本地 http 页面
       * 必须报 http/1.1——报 h2 等于自报一个不存在的加密连接。
       */
      const secure = location && location.protocol === "https:";
      let firstPaint = 0;
      try {
        const paints = typeof performance.getEntriesByType === "function"
          ? performance.getEntriesByType("paint")
          : [];
        const first = paints && paints.find ? paints.find((item) => item.name === "first-paint") : null;
        if (first) {
          const origin = performance.timeOrigin || timing.navigationStart || 0;
          firstPaint = (origin + first.startTime) / 1000;
        }
      } catch {
        firstPaint = 0;
      }
      return {
        requestTime: seconds(timing.navigationStart),
        startLoadTime: seconds(timing.navigationStart),
        commitLoadTime: seconds(timing.responseStart),
        finishDocumentLoadTime: seconds(timing.domContentLoadedEventEnd),
        finishLoadTime: seconds(timing.loadEventEnd),
        // 没有绘制记录时是 0，与真实浏览器「还没画」的回答一致。
        firstPaintTime: firstPaint,
        firstPaintAfterLoadTime: 0,
        navigationType:
          kind === "reload" ? "Reload" : kind === "back_forward" ? "BackForward" : "Other",
        wasFetchedViaSpdy: Boolean(secure),
        wasNpnNegotiated: Boolean(secure),
        npnNegotiatedProtocol: secure ? "h2" : "unknown",
        wasAlternateProtocolAvailable: false,
        connectionInfo: secure ? "h2" : "http/1.1",
      };
    };
  }

  if (!window.chrome.csi) {
    window.chrome.csi = function csi() {
      const timing = performance.timing || {};
      const start = timing.navigationStart || 0;
      const kind = navigationKind();
      return {
        startE: start,
        onloadT: timing.loadEventStart || 0,
        pageT: start ? Date.now() - start : 0,
        // PageTransition 编码；实测链接 15、刷新 16、后退 6。页面 API 区分不了
        // 地址栏输入与链接点击，都按 15 处理。
        tran: kind === "reload" ? 16 : kind === "back_forward" ? 6 : 15,
      };
    };
  }

  if (!window.chrome.app) {
    window.chrome.app = {
      isInstalled: false,
      getDetails: () => null,
      getIsInstalled: () => false,
      // 真实 Chrome 异步回调；不是应用页面时答 not_installed。
      installState: (callback) => {
        if (typeof callback === "function") {
          Promise.resolve().then(() => callback("not_installed"));
        }
      },
      // 实测：非应用页面上真实 Chrome 同步抛错，而不是安静地不回调。
      runningState: () => {
        throw new Error("Error in invocation of app.runningState(): ");
      },
      InstallState: { DISABLED: "disabled", INSTALLED: "installed", NOT_INSTALLED: "not_installed" },
      RunningState: { CANNOT_RUN: "cannot_run", READY_TO_RUN: "ready_to_run", RUNNING: "running" },
    };
  }
})();`;
}
