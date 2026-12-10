/**
 * Interactive DOM + SVG Ensemble browser showcase.
 *
 * Drives both:
 * 1. Live visitors on `site/index.html` (auto-looping 3-act demo + click-to-try
 *    identities/pop-out/acts, synchronized with ZH/EN language switching).
 * 2. Deterministic frame-by-frame recording (`?record=1&lang=zh|en`) via
 *    `window.__ensembleDemo.seek(seconds)` for zero-drift GIF/MP4 generation.
 */
(() => {
  const mount = document.getElementById("ensemble-demo");
  if (!mount) return;

  const params = new URLSearchParams(window.location.search);
  const recordMode = params.get("record") === "1";
  if (recordMode) document.documentElement.classList.add("record-mode");

  const ACT_DURATION = 4.5;
  const TOTAL_DURATION = ACT_DURATION * 3; // 13.5s seamless 3-act loop

  const COPY = {
    zh: {
      acts: [
        { num: "01", label: "同台切身份" },
        { num: "02", label: "拆出并排对照" },
        { num: "03", label: "AI 协作与导出" },
      ],
      hint: "可直接点击身份或场景切换",
      chips: {
        admin: { initial: "管", name: "管理员 · admin", pill: "admin@example.test · 管理员" },
        member: { initial: "成", name: "成员 · member", pill: "member@example.test · 成员" },
        trial: { initial: "试", name: "试用 · trial", pill: "trial@example.test · 试用版" },
      },
      tabTitle: "成员与权限 · 控制台",
      popoutTitle: "独立窗口 · 成员与权限",
      brand: "Acme 控制台",
      nav: ["概览", "成员与权限", "配额与套餐", "审计日志"],
      heading: "租户与角色权限",
      subheading: "同一地址，按当前身份的独立 Profile 自动保持登录态",
      trialBanner: "当前身份为试用版套餐：仅可查看前 3 个租户，删除与配额调整已锁定",
      trialUpgrade: "升级解锁",
      cols: ["租户", "套餐", "操作权限"],
      rows: [
        { name: "租户 A", sub: "tenant-a.example.test", plan: "标准版" },
        { name: "租户 B", sub: "tenant-b.example.test", plan: "专业版" },
        { name: "租户 C", sub: "tenant-c.example.test", plan: "试用版" },
      ],
      btnQuota: "配额",
      btnDelete: "删除",
      readOnly: "仅查看",
      diff: {
        admin: {
          lead: "管理员身份",
          detail: "可见「删除」与「配额」操作——无需退出即可切到成员核对",
          badge: "可删除 · Profile #1",
        },
        member: {
          lead: "成员身份",
          detail: "同一页面「删除」按钮已隐藏，管理员后台仍保持在线",
          badge: "仅查看 · Profile #2",
        },
        trial: {
          lead: "试用身份",
          detail: "直接验证套餐边界提示，三套登录态互不干扰",
          badge: "试用限制 · Profile #3",
        },
        split: {
          lead: "并排对照中",
          detail: "左窗管理员可见「删除」，右窗成员仅查看——拆出窗口标明身份不混淆",
          badge: "双身份同屏对照",
        },
        ai: {
          lead: "AI 渐进式 MCP 校验完成",
          detail: "已在成员身份确认「删除」按钮隐藏，并一键导出标准 .spec.ts",
          badge: "省 80%+ schema token",
        },
      },
      mcpTitle: "Ensemble MCP · 渐进式工具发现",
      mcpTag: "toolDiscovery: progressive",
      mcpSteps: [
        { cmd: "describe_tools", desc: "按需加载 schema · 省 80%+ token" },
        { cmd: "run_browser_script", desc: "expect(deleteBtn).toBeHidden() ✓" },
        { cmd: "export_flow_playwright", desc: "导出 roles-check.spec.ts（无明文）" },
      ],
      caption: [
        "窗口第一行就是身份：点账号直接进已登录页面，其余身份在后台保持在线。",
        "点一下拆出独立窗口，同一页面两个角色左右并排，左上角浮出身份名不混淆。",
        "AI 经渐进式 MCP 驱动已登录标签页，跑通后一键导出标准 Playwright .spec.ts。",
      ],
    },
    en: {
      acts: [
        { num: "01", label: "Switch identities" },
        { num: "02", label: "Side-by-side pop-out" },
        { num: "03", label: "AI MCP + Playwright" },
      ],
      hint: "Click any identity or scene to explore",
      chips: {
        admin: { initial: "A", name: "Admin · admin", pill: "admin@example.test · Admin" },
        member: { initial: "M", name: "Member · member", pill: "member@example.test · Member" },
        trial: { initial: "T", name: "Trial · trial", pill: "trial@example.test · Trial" },
      },
      tabTitle: "Roles & Access · Console",
      popoutTitle: "Pop-out · Roles & Access",
      brand: "Acme Console",
      nav: ["Overview", "Roles & Access", "Plans & Quota", "Audit Log"],
      heading: "Tenants & Role Permissions",
      subheading: "Same URL, each identity stays signed in inside its own isolated profile",
      trialBanner: "Trial plan active: read-only preview of first 3 tenants; delete & quota locked",
      trialUpgrade: "Upgrade",
      cols: ["Tenant", "Plan", "Actions"],
      rows: [
        { name: "Tenant A", sub: "tenant-a.example.test", plan: "Standard" },
        { name: "Tenant B", sub: "tenant-b.example.test", plan: "Pro" },
        { name: "Tenant C", sub: "tenant-c.example.test", plan: "Trial" },
      ],
      btnQuota: "Quota",
      btnDelete: "Delete",
      readOnly: "View only",
      diff: {
        admin: {
          lead: "Admin identity",
          detail: "Sees Delete & Quota controls — switch to Member without signing out",
          badge: "Can delete · Profile #1",
        },
        member: {
          lead: "Member identity",
          detail: "Delete button is hidden on the same page while Admin stays signed in",
          badge: "View only · Profile #2",
        },
        trial: {
          lead: "Trial identity",
          detail: "Verify plan limits directly with three isolated sessions online at once",
          badge: "Trial limit · Profile #3",
        },
        split: {
          lead: "Side-by-side comparison",
          detail: "Admin sees Delete on the left, Member is view-only on the right",
          badge: "2 roles side by side",
        },
        ai: {
          lead: "Verified via Progressive MCP",
          detail: "Asserted Delete is hidden for Member & exported standard .spec.ts",
          badge: "80%+ fewer schema tokens",
        },
      },
      mcpTitle: "Ensemble MCP · Progressive Discovery",
      mcpTag: "toolDiscovery: progressive",
      mcpSteps: [
        { cmd: "describe_tools", desc: "Load schemas on demand · 80%+ less" },
        { cmd: "run_browser_script", desc: "expect(deleteBtn).toBeHidden() ✓" },
        { cmd: "export_flow_playwright", desc: "Exported roles-check.spec.ts (env)" },
      ],
      caption: [
        "The first row is the identity bar: click an account to view its signed-in page while others stay online.",
        "Pop any page out into its own window to compare two roles side by side with floating identity labels.",
        "Drive signed-in tabs through Progressive MCP, then export working flows as standard Playwright .spec.ts.",
      ],
    },
  };

  function getLang() {
    const q = params.get("lang");
    if (q === "en" || q === "zh") return q;
    return document.documentElement.dataset.lang === "en" ? "en" : "zh";
  }

  function clamp01(v) {
    return Math.max(0, Math.min(1, v));
  }

  function easeInOutCubic(t) {
    const x = clamp01(t);
    return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
  }

  function easeOutCubic(t) {
    const x = clamp01(t);
    return 1 - (1 - x) ** 3;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  // Build static DOM skeleton once; render() updates text/classes/transforms smoothly.
  mount.innerHTML = `
    <div class="demo-bar">
      <div class="demo-acts" role="tablist">
        <button type="button" class="demo-act-btn" data-act="0"><span class="demo-act-num">01</span><span class="demo-act-label"></span><span class="demo-act-progress"></span></button>
        <button type="button" class="demo-act-btn" data-act="1"><span class="demo-act-num">02</span><span class="demo-act-label"></span><span class="demo-act-progress"></span></button>
        <button type="button" class="demo-act-btn" data-act="2"><span class="demo-act-num">03</span><span class="demo-act-label"></span><span class="demo-act-progress"></span></button>
      </div>
      <div class="demo-controls">
        <span class="demo-hint"></span>
        <button type="button" class="demo-play-btn" aria-label="Play / Pause"></button>
      </div>
    </div>

    <div class="demo-canvas">
      <div class="demo-windows">
        <div class="ens-float-id" data-float-main><span class="dot"></span><span data-float-main-text></span></div>
        <div class="ens-float-id emerald" data-float-pop><span class="dot"></span><span data-float-pop-text></span></div>

        <div class="ens-win" data-main-win>

          <div class="ens-top-row">
            <div class="ens-rail">
              <span class="ens-door" aria-hidden="true">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
              </span>
              <span class="ens-sep"></span>
              <button type="button" class="ens-chip" data-chip="admin">
                <span class="ens-avatar amber" data-av="admin"></span>
                <span data-chip-name="admin"></span>
                <span class="ens-ai-dot" data-chip-ai="admin"></span>
              </button>
              <button type="button" class="ens-chip" data-chip="member">
                <span class="ens-avatar emerald" data-av="member"></span>
                <span data-chip-name="member"></span>
                <span class="ens-ai-dot" data-chip-ai="member"></span>
              </button>
              <button type="button" class="ens-chip" data-chip="trial">
                <span class="ens-avatar violet" data-av="trial"></span>
                <span data-chip-name="trial"></span>
                <span class="ens-ai-dot" data-chip-ai="trial"></span>
              </button>
            </div>
            <span class="ens-sep tabs-sep"></span>
            <div class="ens-tabs">
              <div class="ens-tab">
                <span class="ens-tab-fav"></span>
                <span data-tab-title></span>
                <span class="ens-ai-dot" data-tab-ai></span>
              </div>
              <span class="ens-tab-plus" aria-hidden="true">+</span>
            </div>
            <div class="ens-win-btns" aria-hidden="true">
              <span><svg width="10" height="10" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.3"><line x1="2" y1="6" x2="10" y2="6"/></svg></span>
              <span><svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="2.5" y="2.5" width="7" height="7" rx="1"/></svg></span>
              <span><svg width="10" height="10" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.3"><line x1="2.5" y1="2.5" x2="9.5" y2="9.5"/><line x1="9.5" y1="2.5" x2="2.5" y2="9.5"/></svg></span>
            </div>
          </div>

          <div class="ens-toolbar">
            <span class="ens-icon-btn" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m15 18-6-6 6-6"/></svg></span>
            <span class="ens-icon-btn" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M21 12a9 9 0 1 1-2.6-6.3M21 3v6h-6"/></svg></span>
            <div class="ens-omnibox">
              <svg class="lock" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
              <span class="url-host">console.example.test</span><span class="url-path">/roles</span>
            </div>
            <button type="button" class="ens-icon-btn" data-popout-btn aria-label="Pop out">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
            </button>
            <button type="button" class="ens-icon-btn" data-ai-btn aria-label="AI MCP">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m12 3 1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3Z"/></svg>
            </button>
          </div>

          <div class="ens-stage">
            <aside class="saas-side">
              <div class="saas-brand"><span class="saas-brand-mark"></span><span data-brand></span></div>
              <div class="saas-nav-item" data-nav="0"></div>
              <div class="saas-nav-item on" data-nav="1"></div>
              <div class="saas-nav-item" data-nav="2"></div>
              <div class="saas-nav-item" data-nav="3"></div>
            </aside>

            <div class="saas-main">
              <div class="saas-head">
                <div class="saas-title-group">
                  <h4 data-heading></h4>
                  <p class="saas-subheading" data-subheading></p>
                </div>
                <span class="saas-session-pill" data-session-pill></span>
              </div>

              <div class="saas-trial-banner" data-trial-banner hidden>
                <span data-trial-text></span>
                <span class="upgrade-chip" data-trial-upgrade></span>
              </div>

              <div class="saas-table" data-main-table></div>

              <div class="saas-diff-callout">
                <div><strong data-diff-lead></strong> · <span data-diff-detail></span></div>
                <span class="saas-diff-badge" data-diff-badge></span>
              </div>
            </div>

            <div class="ens-mcp-dock" data-mcp-dock>
              <div class="ens-mcp-head">
                <span class="ens-mcp-title">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m12 3 1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3Z"/></svg>
                  <span data-mcp-title></span>
                </span>
                <span class="ens-mcp-tag" data-mcp-tag></span>
              </div>
              <div class="ens-mcp-steps" data-mcp-steps></div>
            </div>
          </div>
        </div>

        <div class="ens-popout" data-popout-win>
          <div class="ens-popout-head">
            <span class="ens-popout-title">
              <span class="ens-avatar emerald" data-pop-av></span>
              <span data-popout-title></span>
            </span>
            <span class="ens-win-btns" aria-hidden="true">
              <span><svg width="10" height="10" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.3"><line x1="2.5" y1="2.5" x2="9.5" y2="9.5"/><line x1="9.5" y1="2.5" x2="2.5" y2="9.5"/></svg></span>
            </span>
          </div>
          <div class="ens-popout-body">
            <div class="saas-head">
              <div class="saas-title-group">
                <h4 data-pop-heading></h4>
              </div>
              <span class="saas-session-pill emerald" data-pop-pill></span>
            </div>
            <div class="saas-table" data-pop-table></div>
            <div class="saas-diff-callout">
              <div data-pop-callout></div>
            </div>
          </div>
        </div>

        <div class="demo-ripple" data-ripple></div>
        <svg class="demo-cursor" data-cursor viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M5 3l14 9.5-6.4 1.6-3.2 5.9L5 3z" fill="#eef0f3" stroke="#0b0d10" stroke-width="1.8" stroke-linejoin="round"/>
        </svg>
      </div>
    </div>

    <div class="demo-caption">
      <span data-caption></span>
    </div>
  `;

  const el = {
    actBtns: Array.from(mount.querySelectorAll("[data-act]")),
    hint: mount.querySelector(".demo-hint"),
    playBtn: mount.querySelector(".demo-play-btn"),
    canvas: mount.querySelector(".demo-canvas"),
    windows: mount.querySelector(".demo-windows"),
    mainWin: mount.querySelector("[data-main-win]"),
    popoutWin: mount.querySelector("[data-popout-win]"),
    floatMain: mount.querySelector("[data-float-main]"),
    floatMainText: mount.querySelector("[data-float-main-text]"),
    floatPop: mount.querySelector("[data-float-pop]"),
    floatPopText: mount.querySelector("[data-float-pop-text]"),
    chips: {
      admin: mount.querySelector('[data-chip="admin"]'),
      member: mount.querySelector('[data-chip="member"]'),
      trial: mount.querySelector('[data-chip="trial"]'),
    },
    chipAi: {
      admin: mount.querySelector('[data-chip-ai="admin"]'),
      member: mount.querySelector('[data-chip-ai="member"]'),
      trial: mount.querySelector('[data-chip-ai="trial"]'),
    },
    tabAi: mount.querySelector("[data-tab-ai]"),
    popoutBtn: mount.querySelector("[data-popout-btn]"),
    aiBtn: mount.querySelector("[data-ai-btn]"),
    sessionPill: mount.querySelector("[data-session-pill]"),
    trialBanner: mount.querySelector("[data-trial-banner]"),
    mainTable: mount.querySelector("[data-main-table]"),
    diffLead: mount.querySelector("[data-diff-lead]"),
    diffDetail: mount.querySelector("[data-diff-detail]"),
    diffBadge: mount.querySelector("[data-diff-badge]"),
    mcpDock: mount.querySelector("[data-mcp-dock]"),
    mcpSteps: mount.querySelector("[data-mcp-steps]"),
    popTable: mount.querySelector("[data-pop-table]"),
    popPill: mount.querySelector("[data-pop-pill]"),
    popCallout: mount.querySelector("[data-pop-callout]"),
    cursor: mount.querySelector("[data-cursor]"),
    ripple: mount.querySelector("[data-ripple]"),
    caption: mount.querySelector("[data-caption]"),
  };

  function renderTableHtml(c, role, opts = {}) {
    const head = `<div class="saas-row head"><span>${c.cols[0]}</span><span>${c.cols[1]}</span><span>${c.cols[2]}</span></div>`;
    const rows = c.rows
      .map((row, idx) => {
        const verified = opts.verifiedRow === idx ? " verified" : "";
        let actionsHtml;
        if (role === "admin") {
          const pulse = opts.highlightActions && idx === 0 ? " pulse" : "";
          actionsHtml = `<span class="saas-btn">${c.btnQuota}</span><span class="saas-btn danger${pulse}">${c.btnDelete}</span>`;
        } else {
          const pulse = opts.highlightActions && idx === 0 ? " pulse" : "";
          actionsHtml = `<span class="saas-readonly${pulse}">${c.readOnly}</span>`;
        }
        return `<div class="saas-row${verified}"><div><span class="saas-tenant-name">${row.name}</span><span class="saas-tenant-sub">${row.sub}</span></div><span class="saas-plan">${row.plan}</span><div class="saas-actions">${actionsHtml}</div></div>`;
      })
      .join("");
    return head + rows;
  }

  let currentLang = "";
  let currentRoleKey = "";

  function applyStaticCopy(lang) {
    const c = COPY[lang];
    el.actBtns.forEach((btn, i) => {
      btn.querySelector(".demo-act-label").textContent = c.acts[i].label;
    });
    el.hint.textContent = c.hint;
    for (const id of ["admin", "member", "trial"]) {
      mount.querySelector(`[data-av="${id}"]`).textContent = c.chips[id].initial;
      mount.querySelector(`[data-chip-name="${id}"]`).textContent = c.chips[id].name;
    }
    mount.querySelector("[data-tab-title]").textContent = c.tabTitle;
    mount.querySelector("[data-popout-title]").textContent = c.popoutTitle;
    mount.querySelector("[data-pop-av]").textContent = c.chips.member.initial;
    mount.querySelector("[data-brand]").textContent = c.brand;
    c.nav.forEach((label, i) => {
      mount.querySelector(`[data-nav="${i}"]`).textContent = label;
    });
    mount.querySelector("[data-heading]").textContent = c.heading;
    mount.querySelector("[data-subheading]").textContent = c.subheading;
    mount.querySelector("[data-pop-heading]").textContent = c.heading;
    mount.querySelector("[data-trial-text]").textContent = c.trialBanner;
    mount.querySelector("[data-trial-upgrade]").textContent = c.trialUpgrade;
    mount.querySelector("[data-mcp-title]").textContent = c.mcpTitle;
    mount.querySelector("[data-mcp-tag]").textContent = c.mcpTag;
    el.floatMainText.textContent = c.chips.admin.name;
    el.floatPopText.textContent = c.chips.member.name;
    el.popPill.textContent = c.chips.member.pill;
    el.popCallout.textContent = `${c.diff.member.lead} · ${c.diff.member.badge}`;
    el.popTable.innerHTML = renderTableHtml(c, "member", { highlightActions: true });
    currentLang = lang;
    currentRoleKey = "";
  }

  function centerOf(node) {
    const base = el.windows.getBoundingClientRect();
    const rect = node.getBoundingClientRect();
    return {
      x: rect.left - base.left + rect.width * 0.5,
      y: rect.top - base.top + rect.height * 0.55,
    };
  }

  // Deterministic timeline renderer for any timestamp t in [0, TOTAL_DURATION)
  let playing = !recordMode && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let manualOverride = null; // { role, act, split } when visitor clicks directly
  let timeSec = 0;

  function updatePlayButton() {
    el.playBtn.innerHTML = playing
      ? '<svg width="11" height="11" viewBox="0 0 12 12" fill="currentColor"><rect x="2" y="2" width="3" height="8" rx="0.8"/><rect x="7" y="2" width="3" height="8" rx="0.8"/></svg>'
      : '<svg width="11" height="11" viewBox="0 0 12 12" fill="currentColor"><path d="M3 2.2v7.6L10 6 3 2.2z"/></svg>';
  }

  function renderAt(rawT) {
    const lang = getLang();
    if (lang !== currentLang) applyStaticCopy(lang);
    const c = COPY[lang];

    const t = ((rawT % TOTAL_DURATION) + TOTAL_DURATION) % TOTAL_DURATION;
    let act = Math.min(2, Math.floor(t / ACT_DURATION));
    let local = t - act * ACT_DURATION; // [0, 4.5)

    let role = "admin";
    let splitP = 0;
    let aiP = 0;
    let mcpStepIndex = -1;
    let highlightActions = false;
    let verifiedRow = -1;

    // Cursor & click ripple state
    let cursorOpacity = 0;
    let cursorX = 120;
    let cursorY = 120;
    let rippleP = -1;
    let rippleX = 0;
    let rippleY = 0;

    if (manualOverride) {
      act = manualOverride.act;
      role = manualOverride.role;
      splitP = manualOverride.act === 1 ? 1 : 0;
      aiP = manualOverride.act === 2 ? 1 : 0;
      mcpStepIndex = manualOverride.act === 2 ? 2 : -1;
      highlightActions = true;
      verifiedRow = manualOverride.act === 2 ? 0 : -1;
    } else if (act === 0) {
      // Act 1: Admin -> click Member (t=1.25) -> click Trial (t=3.05)
      const pAdmin = centerOf(el.chips.admin);
      const pMember = centerOf(el.chips.member);
      const pTrial = centerOf(el.chips.trial);

      if (local < 1.25) {
        role = "admin";
        highlightActions = local > 0.25;
        const m = easeInOutCubic((local - 0.35) / 0.8);
        cursorX = lerp(pAdmin.x + 140, pMember.x, m);
        cursorY = lerp(pAdmin.y + 110, pMember.y, m);
        cursorOpacity = clamp01((local - 0.15) / 0.25);
      } else if (local < 3.05) {
        role = "member";
        highlightActions = true;
        rippleP = (local - 1.25) / 0.42;
        rippleX = pMember.x;
        rippleY = pMember.y;
        const m = easeInOutCubic((local - 2.15) / 0.8);
        cursorX = lerp(pMember.x, pTrial.x, m);
        cursorY = lerp(pMember.y, pTrial.y, m);
        cursorOpacity = 1;
      } else {
        role = "trial";
        highlightActions = true;
        rippleP = (local - 3.05) / 0.42;
        rippleX = pTrial.x;
        rippleY = pTrial.y;
        cursorX = pTrial.x;
        cursorY = pTrial.y;
        cursorOpacity = clamp01((4.4 - local) / 0.35);
      }
    } else if (act === 1) {
      // Act 2: Admin on main window, click pop-out icon at local=0.8 -> side-by-side split
      role = "admin";
      highlightActions = local > 0.9;
      const pPop = centerOf(el.popoutBtn);
      if (local < 0.8) {
        const m = easeInOutCubic(local / 0.72);
        cursorX = lerp(pPop.x - 120, pPop.x, m);
        cursorY = lerp(pPop.y + 90, pPop.y, m);
        cursorOpacity = clamp01(local / 0.2);
        splitP = 0;
      } else if (local < 3.85) {
        rippleP = (local - 0.8) / 0.42;
        rippleX = pPop.x;
        rippleY = pPop.y;
        cursorX = pPop.x;
        cursorY = pPop.y;
        cursorOpacity = clamp01((1.5 - local) / 0.35);
        splitP = easeOutCubic((local - 0.85) / 0.65);
      } else {
        splitP = 1 - easeInOutCubic((local - 3.85) / 0.55);
      }
    } else {
      // Act 3: Member identity driven by Progressive MCP + exported to Playwright .spec.ts
      role = "member";
      aiP = easeOutCubic(clamp01(local / 0.55)) * clamp01((4.48 - local) / 0.25);
      if (local < 1.35) mcpStepIndex = 0;
      else if (local < 2.8) mcpStepIndex = 1;
      else mcpStepIndex = 2;
      highlightActions = mcpStepIndex >= 1;
      verifiedRow = mcpStepIndex >= 1 ? 0 : -1;
    }

    // Update Act bar & progress underlines
    el.actBtns.forEach((btn, idx) => {
      const isAct = idx === act;
      btn.classList.toggle("active", isAct);
      const bar = btn.querySelector(".demo-act-progress");
      const progress = manualOverride ? 1 : isAct ? clamp01(local / ACT_DURATION) : 0;
      bar.style.transform = `scaleX(${progress.toFixed(4)})`;
    });

    // Update identity chips & AI indicators
    for (const id of ["admin", "member", "trial"]) {
      el.chips[id].classList.toggle("active", id === role);
      el.chipAi[id].classList.toggle("on", aiP > 0.25 && id === role);
    }
    el.tabAi.classList.toggle("on", aiP > 0.25);
    el.popoutBtn.classList.toggle("lit-accent", splitP > 0.2);
    el.aiBtn.classList.toggle("lit-green", aiP > 0.2);

    // Update stage content only when role / highlight / verification changes
    const roleStateKey = `${lang}:${role}:${highlightActions ? 1 : 0}:${verifiedRow}`;
    if (roleStateKey !== currentRoleKey) {
      const pillTone = role === "admin" ? "amber" : role === "member" ? "emerald" : "violet";
      el.sessionPill.className = `saas-session-pill ${pillTone}`;
      el.sessionPill.textContent = c.chips[role].pill;
      el.trialBanner.hidden = role !== "trial";
      el.mainTable.innerHTML = renderTableHtml(c, role, { highlightActions, verifiedRow });
      currentRoleKey = roleStateKey;
    }

    // Update diff callout
    const diffKey = aiP > 0.35 ? "ai" : splitP > 0.35 ? "split" : role;
    const diff = c.diff[diffKey];
    el.diffLead.textContent = diff.lead;
    el.diffDetail.textContent = diff.detail;
    el.diffBadge.textContent = diff.badge;
    el.diffBadge.classList.toggle("emerald", diffKey === "member" || diffKey === "ai");

    // Layout geometry for main window + popout window (Act 2)
    const mainWidthPct = lerp(100, 50.5, splitP);
    el.mainWin.classList.toggle("compact", splitP > 0.25);
    el.mainWin.style.width = `${mainWidthPct.toFixed(2)}%`;

    el.popoutWin.style.opacity = splitP.toFixed(3);
    el.popoutWin.style.transform = `translateX(${lerp(34, 0, splitP).toFixed(1)}px) scale(${lerp(0.96, 1, splitP).toFixed(3)})`;

    // Floating identity badges cleanly above both windows when side-by-side
    const floatP = clamp01((splitP - 0.35) / 0.65);
    el.floatMain.style.opacity = floatP.toFixed(3);
    el.floatMain.style.transform = `translateY(${lerp(4, 0, floatP).toFixed(1)}px)`;
    el.floatPop.style.opacity = floatP.toFixed(3);
    el.floatPop.style.transform = `translateY(${lerp(4, 0, floatP).toFixed(1)}px)`;

    // AI MCP Dock (Act 3)
    el.mcpDock.style.opacity = aiP.toFixed(3);
    el.mcpDock.style.transform = `translateY(${lerp(18, 0, aiP).toFixed(1)}px)`;
    el.mcpSteps.innerHTML = c.mcpSteps
      .map((step, i) => {
        const cls =
          mcpStepIndex > i ? "done" : mcpStepIndex === i ? "active" : "";
        const tick = mcpStepIndex >= i ? '<span class="ok">✓</span>' : "";
        return `<div class="ens-mcp-step ${cls}"><div class="ens-mcp-cmd"><span>${step.cmd}</span>${tick}</div><div class="ens-mcp-desc">${step.desc}</div></div>`;
      })
      .join("");

    // Animated pointer cursor & click ripple
    el.cursor.style.opacity = cursorOpacity.toFixed(3);
    el.cursor.style.transform = `translate(${cursorX.toFixed(1)}px, ${cursorY.toFixed(1)}px)`;

    if (rippleP >= 0 && rippleP <= 1) {
      const rp = easeOutCubic(rippleP);
      el.ripple.style.opacity = (1 - rp).toFixed(3);
      el.ripple.style.transform = `translate(${rippleX.toFixed(1)}px, ${rippleY.toFixed(1)}px) scale(${lerp(0.45, 1.55, rp).toFixed(3)})`;
    } else {
      el.ripple.style.opacity = "0";
    }

    el.caption.textContent = c.caption[act];
  }

  // Interactive handlers for landing page visitors
  el.actBtns.forEach((btn, idx) => {
    btn.addEventListener("click", () => {
      manualOverride = null;
      timeSec = idx * ACT_DURATION + 0.05;
      playing = true;
      updatePlayButton();
      renderAt(timeSec);
    });
  });

  for (const id of ["admin", "member", "trial"]) {
    el.chips[id].addEventListener("click", () => {
      playing = false;
      manualOverride = { act: 0, role: id };
      updatePlayButton();
      renderAt(0);
    });
  }

  el.popoutBtn.addEventListener("click", () => {
    playing = false;
    manualOverride =
      manualOverride?.act === 1 ? { act: 0, role: "admin" } : { act: 1, role: "admin" };
    updatePlayButton();
    renderAt(ACT_DURATION);
  });

  el.aiBtn.addEventListener("click", () => {
    playing = false;
    manualOverride =
      manualOverride?.act === 2 ? { act: 0, role: "admin" } : { act: 2, role: "member" };
    updatePlayButton();
    renderAt(ACT_DURATION * 2);
  });

  el.playBtn.addEventListener("click", () => {
    manualOverride = null;
    playing = !playing;
    updatePlayButton();
    renderAt(timeSec);
  });

  // Re-render immediately when site/index.html switches ZH <-> EN
  new MutationObserver(() => renderAt(timeSec)).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-lang"],
  });

  // Expose deterministic control for automated frame-by-frame recording
  window.__ensembleDemo = {
    duration: TOTAL_DURATION,
    seek(sec) {
      playing = false;
      manualOverride = null;
      timeSec = Number(sec) || 0;
      renderAt(timeSec);
    },
    setLang(lang) {
      document.documentElement.dataset.lang = lang;
      renderAt(timeSec);
    },
  };

  updatePlayButton();
  renderAt(0);

  if (!recordMode) {
    let last = performance.now();
    function tick(now) {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (playing) {
        timeSec = (timeSec + dt) % TOTAL_DURATION;
        renderAt(timeSec);
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }
})();
