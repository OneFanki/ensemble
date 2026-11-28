#!/usr/bin/env node
/**
 * AI 活跃页必须满帧出图，端到端。
 *
 * 缺陷：停放页的 `<webview>` 节点被停在窗外，合成器不为窗外节点出帧，页内
 * rAF 被压到约 1fps；AI 命令（滚轮投递、动画后读取）依赖合成帧，宽限期内
 * 必须满帧。这个事实只能对真实合成器断言，但对合成器 cull 的断言在无头窗口
 * 下同样成立（实测 Electron 45：节点在窗外约 1fps，摆回窗口内约 60fps），所以
 * 本套件以 `ENSEMBLE_HEADLESS` 运行，进默认全量。窗口最小化或被遮挡时的节流
 * 不在这里的覆盖范围内——那需要真实可见的窗口。
 *
 * 时序（宽限与扫描由 `ENSEMBLE_SLEEP_TEST` 缩到秒级）：
 * 1. AI 打开一个无台页（必然停放），等 sweep 把它冻结；
 * 2. 一条 AI 命令装 rAF 采样器（唤醒页面并刷新宽限），随即返回；
 * 3. 宽限期内、无命令在飞时读采样：间隔必须是帧级，而不是约 1 秒；
 * 4. 同一时刻节点只露出窗口左缘的一条，不压在任何台上页上面；
 * 5. 宽限过后页面回到冻结（省资源行为不因修复而丢失）。
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { freePort, waitForDebugPort } from "./lib/e2e-ports.mjs";
import { GUIDE_SEEN } from "./lib/guide-version.mjs";
import { connectToWindow, waitForWindow } from "./lib/e2e-cdp.mjs";
import { openRail } from "./lib/e2e-nav.mjs";

const GRACE_MS = 1_500;
const SWEEP_MS = 200;
const MCP_PORT = await freePort();
const TOKEN = "ai-frames-check-token-0123456789";
const userData = mkdtempSync(join(tmpdir(), "ensemble-e2e-ai-frames-"));

const page = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(
    `<!doctype html><html><head><meta charset="utf-8"><title>frames${req.url}</title></head>` +
      `<body><h1 id="head">frames${req.url}</h1><p>a parked page with an animation loop</p></body></html>`,
  );
});
const pagePort = await freePort();
await new Promise((done) => page.listen(pagePort, "127.0.0.1", done));
const pageUrl = `http://127.0.0.1:${pagePort}/animated`;

mkdirSync(join(userData, "profiles"), { recursive: true });
writeFileSync(
  join(userData, "workspace.json"),
  JSON.stringify({
    version: 2,
    tags: [],
    sites: [],
    identities: [],
    views: [],
    flows: [],
    bookmarks: [],
    bookmarkFolders: [],
    instances: [],
    manualEngines: [],
    layoutPresets: [],
  }),
);
writeFileSync(
  join(userData, "settings.json"),
  JSON.stringify({ theme: "dark", locale: "zh", lastView: "browser", guideVersion: GUIDE_SEEN }),
);
writeFileSync(
  join(userData, "mcp.json"),
  JSON.stringify({
    enabled: true,
    port: MCP_PORT,
    token: TOKEN,
    allowWrite: true,
    allowRun: true,
    allowDelete: false,
    aiMode: "allow-all",
  }),
  { mode: 0o600 },
);

const electron =
  process.env.ENSEMBLE_ELECTRON_BIN ??
  (process.platform === "win32"
    ? resolve("node_modules/electron/dist/electron.exe")
    : resolve("node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"));
const app = spawn(electron, [".", `--user-data-dir=${userData}`, "--remote-debugging-port=0"], {
  env: {
    ...process.env,
    ENSEMBLE_HEADLESS: "1",
    ENSEMBLE_SLEEP_TEST: "1",
    ENSEMBLE_SLEEP_GRACE_MS: String(GRACE_MS),
    ENSEMBLE_SLEEP_SWEEP_MS: String(SWEEP_MS),
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let appLog = "";
app.stdout.on("data", (chunk) => (appLog += chunk));
app.stderr.on("data", (chunk) => (appLog += chunk));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let seq = 0;
async function callTool(name, args = {}) {
  const response = await fetch(`http://127.0.0.1:${MCP_PORT}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: ++seq,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const json = await response.json();
  if (json.error) throw new Error(`${name}: ${json.error.message}`);
  const result = json.result;
  if (result.isError) throw new Error(`${name}: ${result.content?.[0]?.text ?? "failed"}`);
  const text = result.content?.[0]?.text;
  return text ? JSON.parse(text) : undefined;
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log(ok ? "PASS" : "FAIL", name, detail === undefined ? "" : JSON.stringify(detail));
}

try {
  let client;
  try {
    client = await waitForWindow({ userData, waitForDebugPort });
  } catch (error) {
    check("app window appeared", false, appLog.slice(-600));
    throw error;
  }
  check("app window appeared", true);
  await client.evaluate(openRail());
  await wait(3000);

  let mcpReady = false;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    await wait(250);
    try {
      const response = await fetch(`http://127.0.0.1:${MCP_PORT}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 0, method: "ping" }),
      });
      if (response.ok) {
        mcpReady = true;
        break;
      }
    } catch {
      // 还在启动。
    }
  }
  check("MCP endpoint came up", mcpReady, mcpReady ? undefined : appLog.slice(-600));
  if (!mcpReady) throw new Error("no MCP endpoint");

  // AI 打开的页落在自己的实例里：没有台位、没有被选中，必然停放。
  const opened = await callTool("open_browser_tab", { url: pageUrl });
  const tabId = opened?.id ?? opened?.tabId;
  check("an AI-opened page returns its id", Boolean(opened), opened);
  if (!tabId) throw new Error("no tab id");

  /*
   * 出帧态期间，节点必须一直对合成器可见。
   *
   * 这是那个冷启动缺陷的**机制契约**，可以确定性断言：早先的实现是「透明度
   * 0 → 0.01，两帧 rAF 后收回 0」，在本进程的第一个页面上必然失效——合成器还
   * 没为这个节点建立图层，33ms 的抖动窗口赶不上登记，整段采样落在约 1fps 上；
   * 同一页面第二条命令、或先开过任何页面之后才满帧。于是缺陷时有时无，本套件
   * 原先的第一条命令是「等冻结再唤醒」，恰好把冷态消耗掉了，一直是绿的。
   *
   * 这里不去赌那个时序（采样本身是概率性的，1/8 左右），而是直接读节点样式：
   * 只要页面处于出帧态（`sleepExempt === "ai-active"`）且节点已在窗口内，透明度
   * 就不能是 0。「在窗口内 + 全透明」正是合成器不肯 raster 的充要条件，也是旧
   * 实现抖动结束后落回的状态。
   */
  let framesPlacement = null;
  for (let attempt = 0; attempt < 24; attempt += 1) {
    await wait(120);
    framesPlacement = await client.evaluate(`(() => {
      const node = document.querySelector('webview[data-tab-id="${tabId}"]');
      if (!node) return { found: false };
      const style = node.style;
      const rect = node.getBoundingClientRect();
      return {
        found: true,
        left: Number.parseFloat(style.left),
        opacity: style.opacity,
        intersects: rect.right > 0 && rect.left < innerWidth,
      };
    })()`);
    if (framesPlacement?.intersects) break;
  }
  check(
    "a page that needs frames is left visible to the compositor, not transparent",
    framesPlacement?.found === true &&
      framesPlacement.intersects === true &&
      framesPlacement.opacity !== "0",
    framesPlacement,
  );

  /*
   * 然后是语义断言：同一条命令里真跑出帧级间隔。
   *
   * 采样是概率性的，一次跑不出来不代表机制没生效（机制由上一条确定性地钉住）；
   * 但跑出来一次 1fps 就说明机制真的坏了，所以这个方向是可靠的。
   */
  const coldRaw = await callTool("evaluate_browser_page", {
    tabId,
    timeoutMs: 20_000,
    expression: `new Promise((resolve) => {
      let frames = 0;
      let last = 0;
      const gaps = [];
      const start = performance.now();
      const tick = (t) => {
        if (last) gaps.push(Math.round(t - last));
        last = t;
        frames += 1;
        if (performance.now() - start < 1_200) requestAnimationFrame(tick);
        else resolve(JSON.stringify({ frames, gaps }));
      };
      requestAnimationFrame(tick);
    })`,
  });
  const cold = JSON.parse(coldRaw);
  const coldSorted = [...(cold.gaps ?? [])].sort((a, b) => a - b);
  const coldMedian = coldSorted.length > 0 ? coldSorted[Math.floor(coldSorted.length / 2)] : Infinity;
  check(
    "the first command on a fresh page runs at frame rate",
    (cold.frames ?? 0) >= 8 && coldMedian < 250,
    { frames: cold.frames, median: coldMedian },
  );

  // 等 sweep 把它冻结：之后的第一条 AI 命令走的是「唤醒 + 刷宽限」全路径。
  let slept = null;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await wait(250);
    const state = await client.evaluate(`(async () => {
      const state = await window.ensemble.getEmbeddedState();
      const tab = state.tabs.find((item) => item.id === ${JSON.stringify(tabId)});
      return { sleeping: tab?.sleeping === true, sleepExempt: tab?.sleepExempt ?? null };
    })()`);
    slept = state;
    if (state?.sleeping) break;
  }
  check("the parked page falls asleep once idle", slept?.sleeping === true, slept);

  // 装 rAF 采样器：这条命令唤醒冻页并刷新宽限。采样器记录相邻两帧的间隔，
  // 立即返回，让「宽限期内、无命令在飞」的间隔留在样本里。
  const armed = await callTool("evaluate_browser_page", {
    tabId,
    expression: `(() => {
      window.__rafGaps = [];
      let last = performance.now();
      const tick = (t) => {
        window.__rafGaps.push(Math.round(t - last));
        last = t;
        if (window.__rafGaps.length < 8) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      return "armed";
    })()`,
    timeoutMs: 15_000,
  });
  check("the sampler armed on the woken page", armed === "armed", armed);

  // 轮询读采样：每条读数命令自己也会刷新宽限，所以轮询期间页面始终处于
  // 「AI 刚操作过」的状态——正是用户反馈里「AI 操作完还没到 60s」的持续形态。
  // 节点位置与休眠状态从宿主侧读（evaluate 在 guest 页里执行，看不到 webview
  // 节点）：间隔不对时，一眼能看出是页面被冻了（sleeping）还是节点停在窗外
  // （left 为负）。
  const readProbe = "JSON.stringify({ gaps: window.__rafGaps ?? [] })";
  let gaps = [];
  let probeDetail = null;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await wait(250);
    const probe = await callTool("evaluate_browser_page", {
      tabId,
      expression: readProbe,
      timeoutMs: 15_000,
    });
    gaps = JSON.parse(probe).gaps ?? [];
    probeDetail = await client.evaluate(`(() => {
      const node = document.querySelector('webview[data-tab-id="${tabId}"]');
      const style = node ? node.style : null;
      const rect = node ? node.getBoundingClientRect() : null;
      // 其它落在窗口内的页面节点：本页不能压在它们任何一页上面。
      const others = [...document.querySelectorAll('.guest-pool webview')]
        .filter((item) => item !== node)
        .map((item) => item.getBoundingClientRect())
        .filter((box) => box.width > 0 && box.right > 0 && box.left < innerWidth);
      const right = rect ? rect.x + rect.width : null;
      const overlap = rect
        ? Math.max(0, ...others.map((box) => Math.min(right, box.right) - Math.max(rect.x, box.left)))
        : null;
      const state = window.ensemble.getEmbeddedState();
      return state.then((next) => {
        const tab = next.tabs.find((item) => item.id === ${JSON.stringify(tabId)});
        return {
          gaps: ${JSON.stringify(gaps)},
          left: style ? Number.parseFloat(style.left) : null,
          width: style ? Number.parseFloat(style.width) : null,
          right: right === null ? null : Math.round(right * 100) / 100,
          overlap: overlap === null ? null : Math.round(overlap * 100) / 100,
          sleeping: tab?.sleeping === true,
          sleepExempt: tab?.sleepExempt ?? null,
        };
      });
    })()`);
    if (gaps.length >= 5) break;
  }
  // 满帧在 16-33ms 一帧；被窗外 cull 压制时一帧约 1016ms。阈值取 250ms，
  // 两种状态之间隔着四倍以上，不会互相误判。
  const sorted = [...gaps].sort((a, b) => a - b);
  const median = sorted.length > 0 ? sorted[Math.floor(sorted.length / 2)] : Infinity;
  check(
    "rAF runs at frame rate while the AI grace holds",
    gaps.length >= 5 && median < 250,
    { gaps, median, node: probeDetail },
  );
  /*
    满帧靠的是「节点与窗口相交」，不是「节点摆在舞台上」。出帧页若整页摆到
    舞台上，就与台上页同矩形，解锁帧调度用的透明度抖动会以 1% 盖在用户正在
    看的那一页上（批量启动时好几页同时如此）。4px 与 batch-launch 探针判定
    「两页重叠」的门槛同值。
  */
  check(
    "the AI-frames page only peeks in at the window edge, clear of every on-stage page",
    probeDetail?.right !== null &&
      probeDetail?.right !== undefined &&
      probeDetail.right <= 4 &&
      probeDetail.overlap <= 4,
    { right: probeDetail?.right, overlap: probeDetail?.overlap },
  );

  // 宽限一过，省资源行为必须照旧：页面回到冻结。
  //
  // 同时要断言**节点也退出了出帧态**。只查 `sleeping` 不够：修复把出帧期的
  // 透明度改成了「一直保持 0.01」，如果收尾时忘了翻回去，页面虽然冻着、节点却
  // 还露在窗口左缘且 1%，合成器照样为它 raster——JS 停了、GPU 没停，省资源就
  // 落空了一半。实测正常状态下：宽限内 left=-1318 / opacity=0.01，冻结后
  // left=-1320（完全在窗外）/ opacity=0。
  let backAsleep = null;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await wait(250);
    const state = await client.evaluate(`(async () => {
      const state = await window.ensemble.getEmbeddedState();
      const tab = state.tabs.find((item) => item.id === ${JSON.stringify(tabId)});
      const node = document.querySelector('webview[data-tab-id="${tabId}"]');
      const rect = node ? node.getBoundingClientRect() : null;
      return {
        sleeping: tab?.sleeping === true,
        sleepExempt: tab?.sleepExempt ?? null,
        left: node ? Number.parseFloat(node.style.left) : null,
        opacity: node ? node.style.opacity : null,
        intersectsWindow: rect ? rect.right > 0 && rect.left < innerWidth : null,
      };
    })()`);
    backAsleep = state;
    if (state?.sleeping) break;
  }
  check(
    "the page returns to sleep once the grace lapses",
    backAsleep?.sleeping === true && backAsleep?.sleepExempt === null,
    backAsleep,
  );
  check(
    "its node leaves the window and goes transparent again, so freezing also stops the raster",
    backAsleep?.intersectsWindow === false && backAsleep?.opacity === "0",
    { left: backAsleep?.left, opacity: backAsleep?.opacity, intersects: backAsleep?.intersectsWindow },
  );

  // 冻结后的页面仍要能被 AI 读回：唤醒路径不被本次改动破坏。
  const afterSleep = await callTool("evaluate_browser_page", {
    tabId,
    expression: "document.title",
    timeoutMs: 15_000,
  });
  check("a frozen page still answers after a wake", afterSleep === `frames/animated`, afterSleep);

  client.close();
} catch (error) {
  check("run completed", false, error?.stack ?? String(error));
} finally {
  app.kill();
  page.close();
  await wait(1_200);
  try {
    rmSync(userData, { recursive: true, force: true });
  } catch {
    console.log("note: temp dir left behind at", userData);
  }
  const failed = results.filter((item) => !item.ok);
  console.log(`\nSUMMARY ${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length === 0 ? 0 : 1);
}
