#!/usr/bin/env node
/**
 * Calls every MCP tool once, against a real app.
 *
 * The suite checks that each tool *works*, not merely that it is listed. A tool
 * that throws, returns the wrong shape, or silently does nothing is a failure:
 * these are the calls an AI makes, and one broken tool turns into a wrong
 * conclusion about the app under test rather than an error message.
 *
 * Order is dependency order — a site before an identity, an identity before a
 * view, a page before anything that acts on one — so that a failure is a real
 * failure instead of a missing prerequisite.
 *
 * Deliberately headless: the tools are the contract, and nothing here is about
 * what the window looks like.
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { freePort, waitForDebugPort } from "./lib/e2e-ports.mjs";
import { electronPlatformArgs, resolveElectronBinary } from "./lib/e2e-electron.mjs";
import { GUIDE_SEEN } from "./lib/guide-version.mjs";

const PAGE_PORT = await freePort();
const DEBUG_PORT = "0";
const MCP_PORT = await freePort();
const TOKEN = "mcp-smoke-token-0123456789";
const userData = mkdtempSync(join(tmpdir(), "ensemble-e2e-mcp-"));

const page = createServer((req, res) => {
  const url = req.url ?? "/";
  // A slow endpoint the page can call, so "wait for network idle" has something
  // that is genuinely busy for a while.
  if (url.startsWith("/slow")) {
    const ms = Number(new URL(url, "http://x").searchParams.get("ms") ?? 400);
    setTimeout(() => {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      res.end("ok");
    }, ms);
    return;
  }
  // A page that really works: layout thrash on a timer, so the performance tool
  // has something to measure. Without it every metric reads as a flat zero and
  // the assertion would pass on a sampler that never sampled.
  if (url.startsWith("/busy")) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html><head><meta charset="utf-8"><title>busy</title>
<style>body{margin:0;font-family:system-ui}i{display:block}</style></head>
<body><h1 id="head">busy</h1><div id="box"></div>
<script>
  // Forced synchronous layout plus restyles, continuously. This is the shape of
  // work that shows up as CPU and as layouts/s — measuring an idle page would
  // prove nothing.
  //
  // A timer, not requestAnimationFrame: this page is opened by the tool into the
  // background, where rAF is throttled to almost nothing and a measurement
  // window can end up with no non-warmup sample at all (which reads as "the page
  // is idle" — the exact false negative this page exists to prevent). A 40ms
  // timer keeps thrashting at a steady rate regardless of visibility.
  var box = document.getElementById("box");
  setInterval(function () {
    for (var i = 0; i < 250; i += 1) {
      var node = document.createElement("i");
      node.textContent = "x" + i;
      node.style.height = (i % 9) + "px";
      box.appendChild(node);
      box.getBoundingClientRect();
    }
    while (box.childElementCount > 300) box.firstElementChild.remove();
  }, 40);
</script></body></html>`);
    return;
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><html><head><meta charset="utf-8"><title>应用 ${url}</title>
<style>body{margin:0;font-family:system-ui}h1{padding:10px;background:#2563eb;color:#fff;margin:0}
label{display:block;font-size:12px;margin:12px 16px 4px}input{margin:0 16px;padding:6px;width:240px}
button{padding:8px 14px;margin:16px}</style></head><body>
<h1>应用 ${url}</h1>
<div class="n-form-item"><div class="n-form-item-label">用户名</div><input id="user" aria-label="用户名" autocomplete="username" /></div>
<div class="n-form-item"><div class="n-form-item-label">密码</div><input id="pass" type="password" aria-label="密码" autocomplete="current-password" /></div>
<div class="n-form-item"><div class="n-form-item-label">备注</div><input id="note" aria-label="备注" /></div>
<button id="go" onclick="document.getElementById('done').textContent='已提交'">提交</button>
<span id="done"></span>
<div role="dialog" aria-label="确认删除">
  <p>这个操作不可撤销</p>
  <button id="ok">确定</button>
  <button id="cancel">取消</button>
</div>
<script>
  // Just enough to prove the page-side collector sees what a page really does:
  // a console line, an uncaught error, and a request that keeps the page busy.
  console.error("smoke: 保存失败");
  setTimeout(function () { throw new Error("smoke: 临时故障"); }, 0);
  document.getElementById("ok").addEventListener("click", function () {
    window.__smokeStarted = Date.now();
    fetch("/slow?ms=900").then(function (r) { return r.text(); }).then(function () {
      window.__smokeDone = Date.now();
    });
  });
</script>
</body></html>`);
});
await new Promise((done) => page.listen(PAGE_PORT, "127.0.0.1", done));
const BASE = `http://127.0.0.1:${PAGE_PORT}`;

mkdirSync(join(userData, "profiles"), { recursive: true });
writeFileSync(
  join(userData, "workspace.json"),
  JSON.stringify({
    version: 2,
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
    allowDelete: true,
  }),
  { mode: 0o600 },
);

const electron = resolveElectronBinary();
const app = spawn(
  electron,
  [".", ...electronPlatformArgs(), `--user-data-dir=${userData}`, `--remote-debugging-port=0`],
  { env: { ...process.env, ENSEMBLE_HEADLESS: "1" }, stdio: ["ignore", "pipe", "pipe"] },
);
let appLog = "";
app.stdout.on("data", (c) => (appLog += c));
app.stderr.on("data", (c) => (appLog += c));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
  if (!ok && detail !== undefined) console.log(`      ${JSON.stringify(detail).slice(0, 400)}`);
}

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

/** One tool, one check. A throw is a failure with the message attached. */
async function tool(name, args, assert) {
  try {
    const value = await call(name, args);
    const ok = assert ? assert(value) : value !== undefined;
    record(`${name}${args && Object.keys(args).length ? " " + JSON.stringify(args).slice(0, 60) : ""}`, ok, value);
    return { ok, value };
  } catch (error) {
    record(name, false, String(error));
    return { ok: false, error: String(error) };
  }
}

try {
  let ready = false;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    await wait(250);
    try {
      const response = await fetch(`http://127.0.0.1:${MCP_PORT}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 0, method: "ping" }),
      });
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      /* 启动中 */
    }
  }
  if (!ready) throw new Error(`MCP endpoint never came up\n${appLog.slice(-900)}`);
  await wait(1200);

  // ---- workspace ----
  await tool("get_workspace_summary", {}, (v) => typeof v === "object" && v !== null);
  // 列表类只有一种形状：以集合名包装的对象，不再是裸数组。
  await tool("list_sites", {}, (v) => Array.isArray(v?.sites));
  await tool("list_identities", {}, (v) => Array.isArray(v?.identities));
  await tool("list_views", {}, (v) => Array.isArray(v?.views));
  await tool("list_flows", {}, (v) => Array.isArray(v?.flows));
  await tool("list_bookmarks", {}, (v) => Array.isArray(v?.bookmarks));
  await tool("list_layouts", {}, (v) => Array.isArray(v?.builtin));
  await tool("list_browser_engines", {}, (v) => Array.isArray(v?.engines));

  // ---- settings ----
  await tool("update_settings", { theme: "light" }, (v) => v !== undefined);
  await tool("update_settings", { theme: "dark" }, (v) => v !== undefined);

  // ---- sites ----
  const site = await tool(
    "create_site",
    { name: "冒烟站点", baseUrl: BASE, loginPath: "/" },
    (v) => Boolean(v),
  );
  const snapshotAfterSite = await call("list_sites");
  const siteId =
    site.value?.id ??
    (snapshotAfterSite.sites ?? snapshotAfterSite).find((item) => item.name === "冒烟站点")?.id;
  record("create_site returned a usable id", Boolean(siteId), { siteId, site: site.value });
  if (!siteId) throw new Error("no site id");
  await tool("update_site", { siteId, name: "冒烟站点·改" }, (v) => v?.id === siteId);

  // ---- identities ----
  const identity = await tool(
    "create_identity",
    { siteId, name: "管理员 · 主账号", username: "admin", password: "secret-123" },
    (v) => Boolean(v),
  );
  const listAfterIdentity = await call("list_identities", { siteId });
  const identityId =
    identity.value?.id ??
    (listAfterIdentity.identities ?? listAfterIdentity).find((item) => item.username === "admin")?.id;
  record("create_identity returned a usable id", Boolean(identityId), identityId);
  if (!identityId) throw new Error("no identity id");

  await tool(
    "create_identities",
    {
      siteId,
      identities: [{ name: "审核 · 次账号", username: "reviewer" }],
    },
    (v) => v !== undefined,
  );
  await tool("update_identity", { id: identityId, role: "admin" }, (v) => v !== undefined);
  await tool("set_password", { ownerKind: "site", ownerId: siteId, password: "site-secret" }, (v) => v !== undefined);
  await tool("check_identity_auth", { identityId }, (v) => typeof v === "object" && v !== null);

  // ---- views ----
  const view = await tool(
    "create_view",
    { siteId, name: "冒烟视图", identityIds: [identityId], layoutId: "1x1" },
    (v) => Boolean(v),
  );
  const viewsAfter = await call("list_views", { siteId });
  const viewId =
    view.value?.id ?? (viewsAfter.views ?? viewsAfter).find((item) => item.name === "冒烟视图")?.id;
  record("create_view returned a usable id", Boolean(viewId), viewId);
  if (!viewId) throw new Error("no view id");
  await tool("update_view", { viewId, name: "冒烟视图·改" }, (v) => v?.id === viewId);
  await tool("update_view", { viewId, layoutId: "2x2" }, (v) => v !== undefined);
  // Opening the view is what makes a *runtime* container exist; the definition
  // id from create_view is not what layout calls take, and passing it is the
  // mistake this suite exists to catch.
  await tool("open_browser_view", { viewId }, (v) => v !== undefined);
  const browserState = await call("list_browser_tabs");
  const runtimeViewId = browserState?.activeViewId ?? null;
  record("the opened view has a runtime container", Boolean(runtimeViewId), {
    runtimeViewId,
    activeViewId: browserState?.activeViewId,
  });

  await tool(
    "create_layout_preset",
    {
      name: "冒烟布局",
      slots: [
        { x: 0, y: 0, width: 0.6, height: 1 },
        { x: 0.6, y: 0, width: 0.4, height: 1 },
      ],
    },
    (v) => Boolean(v?.id),
  );

  // ---- flows ----
  const flow = await tool(
    "save_flow",
    {
      siteId,
      name: "冒烟流程",
      steps: [{ action: "navigate", url: BASE + "/flow" }],
    },
    (v) => Boolean(v?.id),
  );
  const flowId =
    flow.value?.id ?? (await call("list_flows", { siteId })).flows?.find((f) => f.name === "冒烟流程")?.id;
  record("save_flow returned a usable id", Boolean(flowId), flowId);

  // ---- bookmarks ----
  const bookmark = await tool(
    "save_bookmark",
    { name: "冒烟书签", url: BASE + "/bookmark" },
    (v) => v !== undefined,
  );
  const bookmarks = await call("list_bookmarks");
  const bookmarkId =
    bookmark.value?.id ??
    (bookmarks.bookmarks ?? bookmarks).find((item) => item.name === "冒烟书签")?.id;
  record("save_bookmark returned a usable id", Boolean(bookmarkId), bookmarkId);
  if (bookmarkId) {
    await tool("delete_bookmark", { bookmarkId, confirm: true }, (v) => v?.ok === true && v.deleted === bookmarkId);
  }

  // ---- browser: pages ----
  await tool("list_browser_tabs", {}, (v) => v !== undefined);
  const opened = await tool(
    "open_browser_tab",
    { url: BASE + "/page-a", siteId, identityId },
    (v) => Boolean(v),
  );
  const tabId = opened.value?.tabId ?? opened.value?.id ?? opened.value?.activeTabId;
  record("open_browser_tab returned a usable id", Boolean(tabId), opened.value);
  if (!tabId) throw new Error("no tab id");
  await wait(1500);

  await tool("navigate_browser_tab", { tabId, url: BASE + "/page-b" }, (v) => v !== undefined);
  await wait(1200);
  await tool("read_browser_page", { tabId }, (v) => (v?.nodes?.length ?? 0) > 0);

  // ---- snapshot shape: the list carries enough structure to say what owns what
  const nested = await tool(
    "read_browser_page",
    { tabId },
    (v) =>
      // The dialog's buttons must point at the dialog, not sit as roots: that
      // parent link is the whole reason the snapshot stopped being a flat list.
      (v?.nodes ?? []).some(
        (node) =>
          node.role === "button" &&
          node.name === "确定" &&
          typeof node.parent === "number" &&
          v.nodes[node.parent]?.name === "确认删除",
      ),
  );
  record(
    "snapshot nodes carry a parent index for the container they sit in",
    nested.ok,
    nested.value?.nodes?.filter((n) => n.role === "button").slice(0, 4),
  );

  // ---- console history: what the page logged, read on demand
  const consoleRead = await tool(
    "read_browser_console",
    { tabId },
    (v) =>
      (v?.logs ?? []).some((line) => String(line.text).includes("smoke: 保存失败")) &&
      (v?.logs ?? []).some((line) => String(line.text).includes("smoke: 临时故障")),
  );
  record("console lines and uncaught errors reach the reader", consoleRead.ok, consoleRead.value?.logs?.slice(0, 4));
  // Reading clears: a second read must not repeat the same lines.
  const consoleSecond = await tool("read_browser_console", { tabId }, (v) => (v?.logs ?? []).length === 0);
  record("a second console read reports only what is new", consoleSecond.ok, consoleSecond.value?.logs);

  // ---- network idle: busy while a request is open, idle once it settles
  const busy = await tool(
    "evaluate_browser_page",
    { tabId, expression: "document.getElementById('ok').click(); 'clicked'" },
    (v) => v === "clicked",
  );
  record("the slow request was started", busy.ok, busy.value);
  const idle = await tool(
    "wait_browser_condition",
    { tabId, condition: "network-idle", quietMs: 300, timeoutMs: 6000 },
    (v) => v?.ok === true,
  );
  // It must have actually waited out the request: answering "idle" instantly
  // would mean the in-flight request was invisible to the collector.
  record(
    "network-idle waits for the request in flight instead of answering at once",
    idle.ok && (idle.value?.waitedMs ?? 0) >= 500,
    idle.value,
  );
  const settled = await tool(
    "evaluate_browser_page",
    {
      tabId,
      expression:
        "(() => ({ done: Boolean(window.__smokeDone), spent: (window.__smokeDone || 0) - (window.__smokeStarted || 0) }))()",
    },
    (v) => v?.done === true && v.spent >= 800,
  );
  record("idle landed after the request finished, not before", settled.ok, settled.value);

  // ---- performance: the page's real cost, as a summary a model can act on
  const busyTab = await call("open_browser_tab", { url: `${BASE}/busy` });
  const busyTabId = busyTab?.id;
  record("a page that really works was opened for measurement", Boolean(busyTabId), busyTab?.url);
  const measured = await tool(
    "measure_browser_performance",
    { tabId: busyTabId, durationMs: 1600 },
    (v) =>
      v?.samples >= 3 &&
      v?.metrics?.cpu?.max > 0 &&
      // The page thrashes layout on purpose: if layouts/s stays at zero, the
      // sampler is reporting a real page as idle.
      v?.metrics?.layouts?.max > 0 &&
      // `maxAt` is the peak's offset from this window's own start, so the
      // property worth asserting is that it lands inside the interval the
      // caller asked for — not that it lands early. This used to be a literal
      // 1200 against a 1600ms window, and failed one run in three on busy
      // pages (peaks at 1394 and 1202) while CPU sat at 89–95%.
      typeof v?.metrics.cpu.maxAt === "number" &&
      v.metrics.cpu.maxAt <= v.durationMs,
  );
  record("the measurement reports real CPU and layout work", measured.ok, measured.value?.metrics);

  // The second call gets its own interval as the top-level numbers, while
  // `recent` keeps the whole buffer — the load the first call measured must
  // still be visible in `recent` even though this call's window never saw it.
  await wait(700);
  const remeasured = await tool(
    "measure_browser_performance",
    { tabId: busyTabId, durationMs: 900 },
    (v) => v?.samples >= 2 && v?.recent?.samples >= 2 && v?.recent?.metrics?.cpu?.max > 0,
  );
  record("a second measurement keeps its own window and the buffer separate", remeasured.ok, {
    window: { samples: remeasured.value?.samples, avg: remeasured.value?.metrics?.cpu?.avg },
    recent: { samples: remeasured.value?.recent?.samples, max: remeasured.value?.recent?.metrics?.cpu?.max },
  });
  const series = await tool(
    "read_browser_performance",
    { tabId: busyTabId },
    (v) => Array.isArray(v) && v.length >= 2 && v.every((s) => typeof s.cpu === "number"),
  );
  record("the raw series is readable for a caller that wants the points", series.ok, {
    points: series.value?.length,
  });
  await tool("close_browser_tab", { tabId: busyTabId }, (v) => v !== undefined);

  await tool("check_browser_element_visible", { tabId, label: "备注" }, (v) => typeof v === "object");
  await tool("evaluate_browser_page", { tabId, expression: "document.title" }, (v) => typeof v === "string");
  await tool("wait_browser_condition", { tabId, condition: "text", expect: "应用", timeoutMs: 5000 }, (v) => v !== undefined);
  await tool("type_browser_text", { tabId, label: "备注", text: "冒烟" }, (v) => v?.ok === true);
  await tool(
    "fill_browser_form",
    {
      tabId,
      fields: [
        { label: "用户名", value: "tester" },
        { label: "密码", value: "pw-123456" },
      ],
    },
    (v) => v?.ok === true,
  );
  await tool("click_browser_element", { tabId, text: "提交" }, (v) => v?.ok === true);
  await tool("fill_browser_login", { tabId }, (v) => v !== undefined);
  await tool("screenshot_browser_tab", { tabId }, (v) => (v?.bytes ?? 0) > 1000);

  /*
   * The image itself, when asked for. `call` only parses the text block, so this
   * one is a raw request: what matters is that a second block of type `image`
   * exists and holds actual data. Without it, a client that cannot open a local
   * path has no way to see the page at all.
   */
  {
    const response = await fetch(`http://127.0.0.1:${MCP_PORT}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: ++seq,
        method: "tools/call",
        params: {
          name: "screenshot_browser_tab",
          arguments: { tabId, inline: true, format: "jpeg" },
        },
      }),
    });
    const json = await response.json();
    const blocks = json.result?.content ?? [];
    const image = blocks.find((block) => block.type === "image");
    record(
      "an inline screenshot returns the image itself",
      image?.mimeType === "image/jpeg" && typeof image.data === "string" && image.data.length > 500,
      image ? { mimeType: image.mimeType, chars: image.data.length } : blocks.map((b) => b.type),
    );
    const meta = blocks.find((block) => block.type === "text");
    record(
      "the inline result still names the file on disk",
      Boolean(meta) && JSON.parse(meta.text).path !== undefined,
      meta ? JSON.parse(meta.text) : undefined,
    );
  }

  // ---- browser: layout and tabs ----
  // Omitting viewId is the documented way to mean "the view on stage", and it is
  // also the only form that works: the definition id is not a runtime view.
  await tool("set_browser_layout", { layoutId: "2x2" }, (v) => v !== undefined);
  await tool("set_browser_layout", { layoutId: "1x1" }, (v) => v !== undefined);

  /*
   * The viewport tool is checked by what the page reports, not by its return
   * value. It used to answer `{width, height}` while `innerWidth` never moved,
   * and a check on the return value passed anyway.
   */
  const pageWidth = async () => {
    const value = await call("evaluate_browser_page", { tabId, expression: "innerWidth" });
    return typeof value === "number" ? value : Number.NaN;
  };
  await tool("set_browser_viewport", { tabId, width: 390, height: 844 }, (v) => v !== undefined);
  await wait(500);
  record("set_browser_viewport changes innerWidth", (await pageWidth()) === 390, {
    measured: await pageWidth(),
  });
  await tool("reset_browser_viewport", { tabId }, (v) => v !== undefined);
  await wait(500);
  {
    const restored = await pageWidth();
    record("reset_browser_viewport restores the adaptive width", restored > 390, {
      measured: restored,
    });
  }

  const second = await call("open_browser_tab", { url: BASE + "/page-c", siteId, identityId });
  const secondId = second?.tabId ?? second?.id;
  record("a second page opens", Boolean(secondId), second);

  /*
   * A viewport set on a page that is NOT the one on stage.
   *
   * This is the shape the bug was reported in, and it stayed invisible to the
   * checks above because those ran while the page was alone on stage. The second
   * page now holds the stage; `tabId` is parked. Reading `innerWidth` goes
   * through the presentation path, which is exactly the one that used to stretch
   * the parked page to the whole window and lose the requested size.
   */
  await wait(600);
  await tool("set_browser_viewport", { tabId, width: 390, height: 844 }, (v) => v !== undefined);
  await wait(600);
  {
    const measured = await pageWidth();
    record("a viewport applies to a page that is off stage", measured === 390, { measured });
  }
  await tool("reset_browser_viewport", { tabId }, (v) => v !== undefined);

  await tool("activate_browser_tab", { tabId: secondId }, (v) => v !== undefined);
  /*
   * `activate_browser_tab` 把一个 loose 页摆上单舞台——新放置语义下那是 flat 模式，
   * 台上没有容器，「省略 viewId = 台上视图」此刻没有目标。pin 用例先把之前
   * 打开的容器摆回台上，再验证省略 viewId 的语义本身。
   */
  await tool("open_browser_view", { viewId }, (v) => v !== undefined);
  await tool("pin_browser_tab", { slotIndex: 0, tabId }, (v) => v !== undefined);

  // Two tabs of one identity cannot share a view: a view records members by
  // identity, so composing needs a second account. That rule is the app's, and
  // the check below proves it is enforced rather than silently broken.
  const rejected = await call("compose_view", {
    name: "冒烟组合·应被拒绝",
    tabIds: [tabId, secondId],
    layoutId: "2x1",
  }).then(
    () => ({ rejected: false }),
    (error) => ({ rejected: true, message: String(error) }),
  );
  record("compose_view refuses two tabs of the same identity", rejected.rejected === true, rejected);

  const secondIdentity = await call("create_identity", {
    siteId,
    name: "审核 · 次账号",
    username: "reviewer-2",
  });
  const secondIdentityId = secondIdentity?.id ??
    (await call("list_identities", { siteId })).identities?.find((i) => i.username === "reviewer-2")?.id;
  const thirdPage = await call("open_browser_tab", {
    url: BASE + "/page-e",
    siteId,
    identityId: secondIdentityId,
  });
  const thirdPageId = thirdPage?.tabId ?? thirdPage?.id;
  await wait(1200);
  await tool(
    "compose_view",
    { name: "冒烟组合", tabIds: [tabId, thirdPageId], layoutId: "2x1" },
    (v) => v !== undefined,
  );
  if (thirdPageId) await call("close_browser_tab", { tabId: thirdPageId });
  if (secondIdentityId) await call("delete_identity", { id: secondIdentityId, confirm: true });
  await tool("move_browser_tab", { tabId: secondId, loose: true }, (v) => v !== undefined);
  const third = await call("open_browser_tab", { url: BASE + "/page-d" });
  const thirdId = third?.tabId ?? third?.id;
  await tool("move_browser_tab", { tabId: thirdId, anchorTabId: tabId, edge: "after" }, (v) => v !== undefined);
  await tool("close_browser_tab", { tabId: thirdId }, (v) => v !== undefined);
  if (secondId) await tool("close_browser_tab", { tabId: secondId }, (v) => v !== undefined);

  // ---- flows that need a live page ----
  if (flowId) {
    await tool(
      "run_flow",
      { id: flowId, tabId, params: {} },
      (v) => v !== undefined,
    );
  }

  // ---- launch / external instances ----
  // 外部系统浏览器由 launch_external_browser 一个工具负责；它会真的拉起系统浏览器，
  // 这个套件无头运行，所以只用一组自相矛盾的入参验证「调用有答复」，真正的启动在
  // e2e-external-launch 里验证。
  const refused = await call("launch_external_browser", {
    identityId,
    viewId,
  }).then(() => ({ refused: false }), (error) => ({ refused: true, message: String(error) }));
  record("launch_external_browser refuses two targets at once", refused.refused === true, refused);
  record("the refusal names the conflict", /只能给一个/.test(refused.message ?? ""), refused);
  // 默认渐进式模式下 tools/list 只广播 describe_tools 与 call_tool，
  // 且 describe_tools 速览里只列 launch_external_browser，不列已退居兼容别名的旧名字。
  const listed = await fetch(`http://127.0.0.1:${MCP_PORT}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++seq, method: "tools/list" }),
  })
    .then((response) => response.json())
    .catch(() => undefined);
  const advertisedTools = Array.isArray(listed?.result?.tools) ? listed.result.tools : [];
  const advertisedNames = advertisedTools.map((item) => item.name);
  record(
    "tools/list answers in progressive mode",
    advertisedNames.includes("describe_tools") && advertisedNames.includes("call_tool"),
    advertisedNames,
  );
  const catalog = await call("describe_tools", {});
  const catalogNames = Array.isArray(catalog?.tools) ? catalog.tools.map((item) => item.name) : [];
  for (const legacy of ["launch_view", "launch_identity", "launch_clean_session"]) {
    record(
      `${legacy} is no longer advertised`,
      catalogNames.length > 0 && !catalogNames.includes(legacy),
      catalogNames.filter((name) => name.startsWith("launch_")),
    );
  }
  record(
    "launch_external_browser is the one advertised launch tool",
    catalogNames.includes("launch_external_browser"),
  );
  await tool("launch_view", { viewId }, (v) => typeof v === "object");
  await tool("launch_identity", { identityId }, (v) => typeof v === "object" && v.tabId);
  await tool("launch_clean_session", { siteId }, (v) => typeof v === "object" && v.clean === true);
  const instances = await call("get_workspace_summary");
  record("launch calls leave the app answering", typeof instances === "object");
  await tool("stop_all_external_browsers", {}, (v) => v?.ok === true);

  // ---- accounts transfer ----
  await tool("export_identities", { siteIds: [siteId], note: "冒烟" }, (v) => typeof v === "object");
  const exported = await call("export_identities", { siteIds: [siteId] });
  const path = exported?.path;
  record("export_identities returned a path", Boolean(path), exported);
  if (path) {
    await tool("preview_identities", { path }, (v) => typeof v === "object");
    await tool("import_identities", { path }, (v) => typeof v === "object");
  }

  // ---- views and sites: destructive, so last ----
  // Copying needs a *different* target site: copying a view onto its own site is
  // refused, which the check below pins.
  const refusedCopy = await call("copy_view_to_site", { viewId, targetSiteId: siteId }).then(
    () => ({ refused: false }),
    (error) => ({ refused: true, message: String(error) }),
  );
  record("copy_view_to_site refuses its own site", refusedCopy.refused === true, refusedCopy);
  // Copy before deleting: copying *moves* the member pages to the target site,
  // so the source view stops resolving afterwards and the delete has to come
  // last.
  const otherSite = await call("create_site", { name: "冒烟站点·目标", baseUrl: BASE });
  const otherSiteId = otherSite?.id ??
    (await call("list_sites")).sites?.find((item) => item.name === "冒烟站点·目标")?.id;
  if (otherSiteId) {
    await tool("copy_view_to_site", { viewId, targetSiteId: otherSiteId }, (v) => typeof v === "object");
    await call("delete_site", { id: otherSiteId, confirm: true });
  }
  const stillThere = (await call("list_views")).views?.some((item) => item.id === viewId) ?? false;
  if (stillThere) await tool("delete_view", { viewId, confirm: true }, (v) => v?.ok === true);
  else record("delete_view (source view moved by the copy)", true, { viewId });
  await tool("detach_identity_credentials", { identityId }, (v) => v !== undefined);
  await tool("link_identities_to_site", { siteId, identityIds: [identityId] }, (v) => v !== undefined);

  await tool("delete_flow", { id: flowId, confirm: true }, (v) => v !== undefined);
  await tool("delete_identity", { identityId, confirm: true }, (v) => v?.ok === true);
  await tool("delete_site", { siteId, confirm: true }, (v) => v?.ok === true);
} catch (error) {
  record("run completed", false, String(error));
  console.log(appLog.slice(-1500));
} finally {
  app.kill();
  page.close();
  await wait(1200);
  try {
    rmSync(userData, { recursive: true, force: true });
  } catch {
    console.log("note: temp dir left behind at", userData);
  }
  const failed = results.filter((item) => !item.ok);
  console.log(`\nSUMMARY ${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length === 0 ? 0 : 1);
}
