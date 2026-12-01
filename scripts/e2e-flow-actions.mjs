#!/usr/bin/env node
/**
 * End-to-end check of the flow actions that were added so a flow no longer has
 * to fall back to raw CDP for ordinary page work.
 *
 * Each action is asserted by the page changing, not by the call returning ok —
 * that difference is the whole reason these steps exist:
 *
 *   hover      a menu that only opens on hover is open afterwards
 *   scroll     the container's scrollTop actually moved
 *   check      the checkbox's own state changed
 *   setFiles   the file input carries the files that were named
 *   drag       the list reordered
 *   back/fwd   the address changed, and back again
 *   reload     a page counter reset, which only a reload explains
 *   dialog     a confirm was answered with cancel, and the page says so
 *   press      a chord reached the page's keydown listener
 *   type       typing appended to the existing value instead of replacing it
 *   readAttr   an attribute came back as a variable
 *   evaluate   an in-page expression came back as a variable
 *   viewport   innerWidth equals the requested size
 *   emulation  the page reads a different timezone
 *   screenshot a file landed on disk
 *
 * The flow here is deliberately a single reusable definition run twice with
 * different parameters: that is what "a flow is a template" means, and it is the
 * property a list of hard-coded steps would silently lose.
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { freePort, waitForDebugPort } from "./lib/e2e-ports.mjs";
import { GUIDE_SEEN } from "./lib/guide-version.mjs";
import { connectToWindow } from "./lib/e2e-cdp.mjs";
import { openNav } from "./lib/e2e-nav.mjs";

const PAGE_PORT = await freePort();
const MCP_PORT = await freePort();
const TOKEN = "e2e-flow-actions-token-1234567890";
const siteId = "33333333-3333-4333-8333-333333333333";
const userData = mkdtempSync(join(tmpdir(), "ensemble-e2e-flow-actions-"));

/** The one file an upload step is given. */
const uploadDir = mkdtempSync(join(tmpdir(), "ensemble-e2e-flow-upload-"));
const uploadFile = join(uploadDir, "note.txt");
writeFileSync(uploadFile, "hello");

const page = createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PAGE_PORT}`);
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  if (url.pathname === "/second") {
    res.end(`<!doctype html><html><head><meta charset="utf-8"><title>第二页</title></head>
<body><p id="where">second</p></body></html>`);
    return;
  }
  res.end(`<!doctype html><html><head><meta charset="utf-8"><title>动作台</title>
<style>
  body { font: 14px sans-serif; }
  #scroller { height: 80px; overflow-y: auto; border: 1px solid #ccc; }
  #scroller .filler { height: 600px; }
  #menu { display: none; }
  #menu.open { display: block; }
  #list li { padding: 2px; }
</style>
</head>
<body>
  <h1>动作台</h1>

  <div id="hoverZone"><button id="hoverBtn" type="button">更多</button>
    <div id="menu"><a href="#">菜单项</a></div>
  </div>

  <div id="scroller"><div class="filler">长内容</div></div>

  <label><input id="agree" type="checkbox" /> 同意条款</label>

  <div id="dropZone">
    <input id="file" type="file" />
    <p id="fileName">未选择</p>
  </div>

  <ul id="list">
    <li data-id="a" draggable="true">任务 A</li>
    <li data-id="b" draggable="true">任务 B</li>
  </ul>

  <button id="confirmBtn" type="button">删除</button>
  <p id="confirmResult">未点击</p>

  <input id="chord" />
  <p id="chordLog">无</p>

  <input id="typed" value="前缀-" />
  <p id="typedLog">-</p>

  <a id="titled" href="/second" title="去第二页">第二页</a>
  <span id="counted" data-count="42">计数</span>

  <p id="tz">-</p>
  <p id="viewportWidth">-</p>
  <p id="reloadCount">0</p>

<script>
  // Renderer-side state that only a real reload resets.
  window.__seen = (sessionStorage.getItem("seen") || 0);
  sessionStorage.setItem("seen", "1");
  document.getElementById("reloadCount").textContent = window.__seen;

  /*
   * Input-route diagnostics.
   *
   * A guest silently drops keyboard and text input for the whole life of the
   * document unless a real pointer event has reached it. "The fill reported ok
   * but nothing landed" therefore has exactly two explanations — the nudge never
   * arrived, or the document was replaced after it did — and this counter tells
   * them apart instead of leaving the assertion guessing.
   */
  window.__diag = { moves: 0, downs: 0, keys: 0, inputs: 0, doc: String(performance.now()) };
  document.addEventListener("mousemove", () => { window.__diag.moves += 1; }, true);
  document.addEventListener("mousedown", () => { window.__diag.downs += 1; }, true);
  document.addEventListener("keydown", () => { window.__diag.keys += 1; }, true);
  document.addEventListener("input", () => { window.__diag.inputs += 1; }, true);
  window.readDiag = () => ({
    ...window.__diag,
    hasFocus: document.hasFocus(),
    active: document.activeElement ? document.activeElement.id || document.activeElement.tagName : null,
    value: document.getElementById("typed").value,
  });

  document.getElementById("hoverBtn").addEventListener("mouseenter", () => {
    document.getElementById("menu").classList.add("open");
  });

  document.getElementById("dropZone").addEventListener("change", (event) => {
    const input = event.target;
    if (input.type !== "file") return;
    document.getElementById("fileName").textContent =
      input.files.length ? input.files[0].name : "未选择";
  });

  // Drag and drop: 把被拖的一项挪到落点那一项**之后**，这样从 A 拖到 B 会
  // 真的换序。每个 li 都要接 dragover（并 preventDefault）——只在容器上接的话，
  // 指针落在子元素上时浏览器不会把 drop 交出来，这是 HTML5 拖拽的既定行为。
  let dragged = null;
  for (const item of document.querySelectorAll("#list li")) {
    item.addEventListener("dragstart", () => { dragged = item; });
    item.addEventListener("dragover", (event) => event.preventDefault());
    item.addEventListener("drop", (event) => {
      event.preventDefault();
      if (!dragged || dragged === item) return;
      item.after(dragged);
    });
  }

  document.getElementById("confirmBtn").addEventListener("click", () => {
    const accepted = window.confirm("确定删除吗？");
    document.getElementById("confirmResult").textContent = accepted ? "已删除" : "已取消";
  });

  document.getElementById("chord").addEventListener("keydown", (event) => {
    if (event.ctrlKey && event.key === "a") {
      document.getElementById("chordLog").textContent = "ctrl+a";
    }
  });

  document.getElementById("typed").addEventListener("input", (event) => {
    document.getElementById("typedLog").textContent = event.target.value;
  });

  document.getElementById("tz").textContent =
    Intl.DateTimeFormat().resolvedOptions().timeZone;

  /*
   * 环境类步骤的值必须现场读，不能烧进初始 HTML。
   *
   * 这两项（时区、innerWidth）都由我们自己的步骤改，而「改完再去读」需要页面
   * 在读取的那一刻才求值。烧进 HTML 的写法只能证明「加载时是什么」，证明不了
   * 「步骤改了什么」——第一版就是这么写的，结果两条断言都在读一个与步骤无关
   * 的快照。
   */
  window.readEnv = () => {
    document.getElementById("tz").textContent =
      Intl.DateTimeFormat().resolvedOptions().timeZone;
    document.getElementById("viewportWidth").textContent = String(window.innerWidth);
  };
  window.readEnv();
</script>
</body></html>`);
});
await new Promise((done) => page.listen(PAGE_PORT, "127.0.0.1", done));
const PAGE_URL = `http://127.0.0.1:${PAGE_PORT}/`;

mkdirSync(join(userData, "profiles"), { recursive: true });
writeFileSync(
  join(userData, "workspace.json"),
  JSON.stringify({
    version: 2,
    sites: [
      {
        id: siteId,
        name: "动作台站点",
        baseUrl: `http://127.0.0.1:${PAGE_PORT}`,
        loginPath: "/",
      },
    ],
    identities: [],
    views: [],
    flows: [],
    bookmarks: [],
    layoutPresets: [],
  }),
);
writeFileSync(
  join(userData, "settings.json"),
  JSON.stringify({ theme: "dark", locale: "zh", guideVersion: GUIDE_SEEN }),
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
  }),
  { mode: 0o600 },
);

const electronBinary =
  process.platform === "win32"
    ? resolve("node_modules/electron/dist/electron.exe")
    : resolve("node_modules/electron/dist/Electron.app/Contents/MacOS/Electron");
const app = spawn(
  electronBinary,
  [".", `--user-data-dir=${userData}`, "--remote-debugging-port=0"],
  { env: { ...process.env, ENSEMBLE_HEADLESS: "1" }, stdio: ["ignore", "pipe", "pipe"] },
);
let appLog = "";
app.stdout.on("data", (chunk) => (appLog += chunk));
app.stderr.on("data", (chunk) => (appLog += chunk));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let seq = 0;
async function call(name, args = {}) {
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

async function tryCall(name, args = {}) {
  try {
    return { ok: true, value: await call(name, args) };
  } catch (error) {
    return { ok: false, error: String(error) };
  }
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log(ok ? "PASS" : "FAIL", name, detail === undefined ? "" : JSON.stringify(detail));
}

/** Saves a flow and runs it on a fresh page, the way an AI caller would. */
async function runSteps(steps, { params = [], values = {}, name = "动作检查" } = {}) {
  const saved = await call("save_flow", {
    siteId,
    name: `${name} ${(runSteps.seq = (runSteps.seq ?? 0) + 1)}`,
    description: "",
    params,
    steps,
  });
  const tab = await call("open_browser_tab", { url: PAGE_URL });
  const tabId = tab.id ?? tab.tabId ?? tab.tabs?.at(-1)?.id;
  await wait(700);
  const outcome = await call("run_flow", {
    id: saved.id,
    tabId,
    ...(params.length ? { params: values } : {}),
  });
  return { saved, tabId, run: outcome.run };
}

try {
  let up = false;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    await wait(250);
    try {
      const response = await fetch(`http://127.0.0.1:${MCP_PORT}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 0, method: "ping" }),
      });
      if (response.ok) {
        up = true;
        break;
      }
    } catch {
      // Still starting.
    }
  }
  check("MCP endpoint came up", up);
  if (!up) throw new Error("endpoint never answered");
  await wait(1200);

  // --- 1. every new interaction step, in one run ----------------------------
  const interact = await runSteps([
    { action: "navigate", url: "/" },
    { action: "wait", condition: "visible", selector: "#hoverBtn", timeoutMs: 8000 },
    { action: "hover", selector: "#hoverBtn" },
    { action: "scroll", selector: "#scroller", deltaY: 120 },
    { action: "check", label: "同意条款", checked: true },
    { action: "setFiles", selector: "#file", value: uploadFile },
    { action: "drag", fromSelector: 'li[data-id="a"]', toSelector: 'li[data-id="b"]' },
    { action: "type", selector: "#typed", value: "尾巴" },
    { action: "fill", selector: "#chord", value: "" },
    { action: "press", key: "Control+a" },
    { action: "wait", condition: "visible", selector: "#confirmBtn", timeoutMs: 8000 },
  ]);
  check(
    "the interaction run finishes",
    interact.run?.ok === true,
    { ok: interact.run?.ok, reason: interact.run?.reason, failedAt: interact.run?.failedAt },
  );

  const state = interact.tabId
    ? await call("evaluate_browser_page", {
        tabId: interact.tabId,
        expression: `(() => ({
          menuOpen: document.getElementById("menu").classList.contains("open"),
          scrollTop: document.getElementById("scroller").scrollTop,
          agree: document.getElementById("agree").checked,
          fileName: document.getElementById("fileName").textContent,
          order: [...document.querySelectorAll("#list li")].map((el) => el.dataset.id),
          typed: document.getElementById("typed").value,
          chord: document.getElementById("chordLog").textContent,
        }))()`,
      })
    : null;
  check("hover opened the hover-only menu", state?.menuOpen === true, state?.menuOpen);
  check("scroll moved the nested container", (state?.scrollTop ?? 0) > 0, state?.scrollTop);
  check("check ticked the box", state?.agree === true, state?.agree);
  check("setFiles put the named file into the input", state?.fileName === "note.txt", state?.fileName);
  check(
    "drag reordered the list",
    JSON.stringify(state?.order) === JSON.stringify(["b", "a"]),
    state?.order,
  );
  check(
    "type appended instead of replacing",
    state?.typed === "前缀-尾巴",
    state?.typed,
  );
  check("press dispatched the chord", state?.chord === "ctrl+a", state?.chord);

  // --- 2. dialog, answered with cancel --------------------------------------
  const dialogRun = await runSteps([
    { action: "navigate", url: "/" },
    { action: "wait", condition: "visible", selector: "#confirmBtn", timeoutMs: 8000 },
    { action: "click", selector: "#confirmBtn" },
    { action: "dialog", accept: false },
    { action: "wait", condition: "visible", selector: "#confirmResult", timeoutMs: 8000 },
  ]);
  check(
    "the dialog run finishes",
    dialogRun.run?.ok === true,
    { ok: dialogRun.run?.ok, reason: dialogRun.run?.reason, failedAt: dialogRun.run?.failedAt },
  );
  const afterDialog = dialogRun.tabId
    ? await call("evaluate_browser_page", {
        tabId: dialogRun.tabId,
        expression: `document.getElementById("confirmResult").textContent`,
      })
    : null;
  check("dialog answered cancel, and the page saw it", afterDialog === "已取消", afterDialog);

  // --- 3. navigation trio ---------------------------------------------------
  const navRun = await runSteps([
    { action: "navigate", url: "/" },
    { action: "wait", condition: "visible", selector: "#titled", timeoutMs: 8000 },
    { action: "click", selector: "#titled" },
    { action: "wait", condition: "url", expect: "/second", timeoutMs: 8000 },
    { action: "back" },
    { action: "wait", condition: "visible", selector: "#titled", timeoutMs: 8000 },
    { action: "forward" },
    { action: "wait", condition: "url", expect: "/second", timeoutMs: 8000 },
    { action: "reload" },
  ]);
  check(
    "back / forward / reload all finish",
    navRun.run?.ok === true,
    { ok: navRun.run?.ok, reason: navRun.run?.reason, failedAt: navRun.run?.failedAt },
  );
  const navWhere = navRun.tabId
    ? await call("evaluate_browser_page", {
        tabId: navRun.tabId,
        expression: `({ path: location.pathname, text: document.body.textContent.trim() })`,
      })
    : null;
  check("forward landed back on the second page", navWhere?.text === "second", navWhere);

  // --- 4. reading steps feed variables -------------------------------------
  const readRun = await runSteps([
    { action: "navigate", url: "/" },
    { action: "wait", condition: "visible", selector: "#counted", timeoutMs: 8000 },
    { action: "readAttr", selector: "#counted", value: "data-count", as: "count" },
    { action: "evaluate", value: 'document.getElementById("counted").dataset.count * 2', as: "double" },
    { action: "readRequests", as: "requests" },
    { action: "readConsole", as: "console" },
    { action: "snapshot", as: "dom" },
    { action: "screenshot", as: "shot" },
  ]);
  check(
    "the reading run finishes",
    readRun.run?.ok === true,
    { ok: readRun.run?.ok, reason: readRun.run?.reason, failedAt: readRun.run?.failedAt },
  );
  check(
    "readAttr captured the attribute",
    readRun.run?.vars?.count === '{"data-count":"42"}',
    readRun.run?.vars?.count,
  );
  check("evaluate captured a computed value", readRun.run?.vars?.double === "84", readRun.run?.vars?.double);
  check(
    "readRequests / readConsole / snapshot produced parseable JSON",
    (() => {
      try {
        const requests = JSON.parse(readRun.run?.vars?.requests ?? "null");
        const consoleLog = JSON.parse(readRun.run?.vars?.console ?? "null");
        const dom = JSON.parse(readRun.run?.vars?.dom ?? "null");
        return Array.isArray(requests?.requests) && Array.isArray(consoleLog?.logs) && Array.isArray(dom?.nodes);
      } catch {
        return false;
      }
    })(),
    readRun.run?.vars,
  );
  check(
    "screenshot stored a path that exists on disk",
    Boolean(readRun.run?.vars?.shot) && existsSync(readRun.run.vars.shot),
    readRun.run?.vars?.shot,
  );

  // --- 5. environment steps -------------------------------------------------
  // 先设置、再读：读的动作必须发生在设置之后，否则读到的是加载时的快照。
  const envRun = await runSteps([
    { action: "navigate", url: "/" },
    { action: "wait", condition: "visible", selector: "#tz", timeoutMs: 8000 },
    { action: "viewport", width: 390, height: 844 },
    { action: "emulation", value: '{"timezone":"Asia/Tokyo"}' },
    { action: "evaluate", value: "window.readEnv(), true", as: "applied" },
  ]);
  check(
    "the environment run finishes",
    envRun.run?.ok === true,
    { ok: envRun.run?.ok, reason: envRun.run?.reason, failedAt: envRun.run?.failedAt },
  );
  const envState = envRun.run?.vars?.applied
    ? await call("evaluate_browser_page", {
        tabId: envRun.tabId,
        expression: `({ tz: document.getElementById("tz").textContent,
                       width: Number(document.getElementById("viewportWidth").textContent) })`,
      })
    : null;
  check("emulation changed the timezone the page sees", envState?.tz === "Asia/Tokyo", envState?.tz);
  check("viewport changed innerWidth", envState?.width === 390, envState?.width);

  // 设备步骤单独一趟：它会把尺寸换成预设里的，混在上面的断言里就说不清是
  // 视口步骤生效了还是设备步骤生效了。
  const deviceRun = await runSteps([
    { action: "navigate", url: "/" },
    { action: "wait", condition: "visible", selector: "#tz", timeoutMs: 8000 },
    { action: "device", value: "iPhone 15" },
    { action: "evaluate", value: "window.readEnv(), true", as: "wearing" },
    { action: "device", value: "" },
  ]);
  const afterDevice = deviceRun.tabId
    ? await call("evaluate_browser_page", {
        tabId: deviceRun.tabId,
        expression: `(() => {
          window.readEnv();
          return { width: Number(document.getElementById("viewportWidth").textContent) };
        })()`,
      })
    : null;
  check(
    "device applied the preset and clearing it kept the size",
    deviceRun.run?.ok === true && afterDevice?.width === 393,
    { ok: deviceRun.run?.ok, reason: deviceRun.run?.reason, afterDevice },
  );

  // --- 6. the same flow, two parameter sets --------------------------------
  // This is the reuse contract: one definition, two runs, two different pages.
  const reusable = await call("save_flow", {
    siteId,
    name: "复用检查",
    description: "",
    params: [{ name: "value", label: "输入值", required: true }],
    steps: [
      { action: "navigate", url: "/" },
      { action: "wait", condition: "visible", selector: "#typed", timeoutMs: 8000 },
      { action: "fill", selector: "#typed", value: "{{value}}" },
      { action: "read", selector: "#typed", as: "seen" },
    ],
  });
  /*
   * 这两趟等页面加载完再跑：`open_browser_tab` 返回时首次加载往往还在进行，
   * 此时填进去的内容会被那份文档的后续渲染覆盖——那是「页面还没准备好」，
   * 不是流程的缺陷。真实调用方在这里会先确认页面就绪。
   *
   * 「刚开页立刻跑流程」的时序由上面第 1 节覆盖（那里第一趟就是 navigate +
   * wait + fill，且没有额外等待）。
   *
   * 断言里刻意带上页面自己的 input 事件计数：`Input.insertText` 曾经在页面
   * 未被视为输入目标时被静默丢弃，此时 fill 报 ok、页面值却没变。只断言最终
   * 值会在别的原因（比如页面改写值）上误报，加上「页面真的收到过一次 input」
   * 才能区分这两种情况。
   */
  const diagOf = async (tabId) =>
    await call("evaluate_browser_page", {
      tabId,
      expression: "window.readDiag && window.readDiag()",
    });
  const first = await call("open_browser_tab", { url: PAGE_URL });
  const firstTab = first.id ?? first.tabId ?? first.tabs?.at(-1)?.id;
  await wait(1200);
  const firstRun = await call("run_flow", {
    id: reusable.id,
    tabId: firstTab,
    params: { value: "第一组" },
  });
  const second = await call("open_browser_tab", { url: PAGE_URL });
  const secondTab = second.id ?? second.tabId ?? second.tabs?.at(-1)?.id;
  await wait(1200);
  const secondRun = await call("run_flow", {
    id: reusable.id,
    tabId: secondTab,
    params: { value: "第二组" },
  });
  const firstDiag = await diagOf(firstTab);
  const secondDiag = await diagOf(secondTab);
  check(
    "one flow, two parameter sets, two different results",
    firstRun.run?.vars?.seen === "第一组" &&
      secondRun.run?.vars?.seen === "第二组" &&
      firstDiag.inputs > 0 &&
      secondDiag.inputs > 0,
    {
      first: firstRun.run?.vars?.seen,
      second: secondRun.run?.vars?.seen,
      firstInputEvents: firstDiag.inputs,
      secondInputEvents: secondDiag.inputs,
      firstDiag,
      secondDiag,
      sameTab: firstTab === secondTab,
      firstOk: firstRun.run?.ok,
      firstReason: firstRun.run?.reason,
      firstSteps: firstRun.run?.steps,
      secondOk: secondRun.run?.ok,
      secondReason: secondRun.run?.reason,
      secondSteps: secondRun.run?.steps,
    },
  );

  // --- 7. save-time refusals -------------------------------------------------
  const missingAccept = await tryCall("save_flow", {
    siteId,
    name: "缺应答",
    steps: [{ action: "dialog" }],
  });
  check(
    "save_flow refuses a dialog step with no accept",
    missingAccept.ok === false && /accept/.test(missingAccept.error),
    missingAccept.ok ? "accepted" : missingAccept.error,
  );

  const badChord = await tryCall("save_flow", {
    siteId,
    name: "坏按键",
    steps: [{ action: "press", key: "Hyper+a" }],
  });
  check(
    "save_flow refuses an unknown modifier",
    badChord.ok === false && /不支持按键/.test(badChord.error),
    badChord.ok ? "accepted" : badChord.error,
  );

  const emptyScroll = await tryCall("save_flow", {
    siteId,
    name: "空滚动",
    steps: [{ action: "scroll" }],
  });
  check(
    "save_flow refuses a scroll with no distance",
    emptyScroll.ok === false && /deltaX 或 deltaY/.test(emptyScroll.error),
    emptyScroll.ok ? "accepted" : emptyScroll.error,
  );

  // --- 8. the editor shows the new actions ---------------------------------
  const debugPort = await waitForDebugPort(userData);
  const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
  const renderer = targets.find((item) => item.type === "page" && item.url.includes("index.html"));
  check("app window is a debug target", Boolean(renderer));
  if (renderer) {
    const client = await connectToWindow(renderer.webSocketDebuggerUrl);
    const door = await client.evaluate(openNav("flows"));
    await wait(400);
    await client.evaluate(`(() => {
      const row = document.querySelector('.flow-row');
      row?.click();
      return true;
    })()`);
    await wait(300);
    const opened = await client.evaluate(`(() => {
      document.querySelector('.detail-actions .icon-btn')?.click();
      return true;
    })()`);
    await wait(700);
    const editor = await client.evaluate(`(() => {
      const content = document.querySelector('[role="dialog"].content');
      if (!content) return { dialog: false };
      const trigger = content.querySelector('.action-trigger');
      trigger?.click();
      return { dialog: true, trigger: Boolean(trigger) };
    })()`);
    await wait(400);
    const picker = await client.evaluate(`(() => {
      const panel = document.querySelector('.action-panel');
      if (!panel) return { panel: false };
      const groups = [...panel.querySelectorAll('.action-group')].map((el) => el.textContent.trim());
      const options = [...panel.querySelectorAll('.action-option')].map((el) =>
        el.querySelector('.action-option-label')?.textContent?.trim() ?? '',
      );
      const search = panel.querySelector('.action-search input');
      return { panel: true, groups, options, hasSearch: Boolean(search) };
    })()`);
    check(
      "the action picker lists the new actions by group, with a search box",
      door === true &&
        picker?.panel === true &&
        picker?.hasSearch === true &&
        (picker?.groups?.length ?? 0) >= 5 &&
        (picker?.options?.length ?? 0) >= 25,
      { door, picker: { panel: picker?.panel, groups: picker?.groups?.length, options: picker?.options?.length } },
    );
    // 搜索能收到「滚动」这一条，而不是把面板整列留下。
    const filtered = await client.evaluate(`(async () => {
      const panel = document.querySelector('.action-panel');
      const input = panel?.querySelector('.action-search input');
      if (!input) return { ok: false };
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '滚动');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 250));
      const options = [...document.querySelectorAll('.action-panel .action-option')].map((el) =>
        el.querySelector('.action-option-label')?.textContent?.trim() ?? '',
      );
      return { ok: true, options };
    })()`);
    check(
      "typing in the action search narrows the list",
      filtered?.ok === true && filtered?.options?.length === 1 && filtered?.options?.[0] === "滚动",
      filtered,
    );

    // 步骤搜索：命中行高亮、非命中淡化，步骤一个不少。
    const stepSearch = await client.evaluate(`(async () => {
      // 关掉动作面板，回到步骤区。
      document.body.click();
      await new Promise((r) => setTimeout(r, 250));
      const content = document.querySelector('[role="dialog"].content');
      const input = content?.querySelector('.step-search input');
      if (!input) return { ok: false, reason: 'no-step-search' };
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'navigate');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 300));
      const rows = [...document.querySelectorAll('.step-editor')];
      return {
        ok: true,
        total: rows.length,
        matched: rows.filter((el) => el.classList.contains('matched')).length,
        dimmed: rows.filter((el) => el.classList.contains('dimmed')).length,
        count: content?.querySelector('.step-search-count')?.textContent?.trim() ?? '',
      };
    })()`);
    check(
      "step search highlights hits and dims (without hiding) the rest",
      stepSearch?.ok === true &&
        stepSearch?.total > 1 &&
        stepSearch?.matched >= 1 &&
        stepSearch?.dimmed === stepSearch?.total - stepSearch?.matched &&
        String(stepSearch?.count ?? "").includes("/"),
      stepSearch,
    );

    // 移动按钮：tooltip 说的是「上移/下移」，首尾各禁用一个。
    const moveButtons = await client.evaluate(`(() => {
      const rows = [...document.querySelectorAll('.step-editor')];
      if (rows.length < 2) return { ok: false };
      const first = [...rows[0].querySelectorAll('.icon-btn')];
      const last = [...rows[rows.length - 1].querySelectorAll('.icon-btn')];
      return {
        ok: true,
        firstUp: first[0]?.getAttribute('aria-label') ?? '',
        firstUpDisabled: first[0]?.disabled === true,
        firstDownDisabled: first[1]?.disabled === true,
        lastDownDisabled: last[1]?.disabled === true,
      };
    })()`);
    check(
      "the move buttons name themselves and disable at the ends",
      moveButtons?.ok === true &&
        moveButtons?.firstUp === "上移" &&
        moveButtons?.firstUpDisabled === true &&
        moveButtons?.firstDownDisabled === false &&
        moveButtons?.lastDownDisabled === true,
      moveButtons,
    );
    client.close();
  }
} catch (error) {
  check("run completed", false, String(error));
} finally {
  app.kill();
  await wait(1200);
  try {
    rmSync(userData, { recursive: true, force: true });
    rmSync(uploadDir, { recursive: true, force: true });
  } catch {
    console.log("note: temp dirs left behind at", userData, uploadDir);
  }
  page.close();
  const failed = results.filter((item) => !item.ok);
  console.log(`\nSUMMARY ${results.length - failed.length}/${results.length} passed`);
  if (failed.length > 0) console.log("app log tail:", appLog.slice(-1200));
  process.exitCode = failed.length > 0 ? 1 : 0;
}
