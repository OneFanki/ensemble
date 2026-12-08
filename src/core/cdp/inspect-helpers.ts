/**
 * Shared helpers injected into every script: visibility, accessible name, a
 * stable selector path, and the semantic target resolver. Kept as a string so
 * it can be embedded in each expression without a build step.
 */
export const HELPERS = `
  // Walks every root the page actually renders into: the document, each open
  // shadow root (recursively), and each same-origin iframe's document. Admin
  // consoles increasingly mount controls inside web components or editor
  // iframes; a document-only query misses them, which reads to the caller as
  // "the control does not exist". Cross-origin iframes are separate processes
  // (OOPIF) and stay out of reach of page script — a known boundary, not a bug.
  const eachRoot = (visit) => {
    const walkDocument = (doc) => {
      visit(doc);
      doc.querySelectorAll("*").forEach((el) => {
        if (el.shadowRoot) walkDocument(el.shadowRoot);
        if (el.tagName === "IFRAME") {
          try {
            const inner = el.contentDocument;
            if (inner && inner.body) walkDocument(inner);
          } catch {}
        }
      });
    };
    walkDocument(document);
  };
  const deepQueryAll = (selector) => {
    const out = [];
    eachRoot((root) => {
      try { root.querySelectorAll(selector).forEach((el) => out.push(el)); } catch {}
    });
    return out;
  };
  const isVisible = (el) => {
    if (!el || el.nodeType !== 1) return false;
    const style = getComputedStyle(el);
    if (style.visibility === "hidden" || style.display === "none") return false;
    if (Number(style.opacity) === 0) return false;
    if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    // A fully transparent parent (common in "visibility toggles") still counts as
    // invisible: checkVisibility covers the ancestors in one call where supported.
    if (typeof el.checkVisibility === "function") {
      try {
        if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
      } catch {}
    }
    return true;
  };
  const textOf = (el) => {
    const raw = (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim();
    return raw;
  };
  // 元素自己的文字：只数直接挂在它下面的文本节点，不含子孙带进来的。「有自身
  // 文字」是 text 定位候选池的入池条件——容器（body、包着一串孩子的 div）因此
  // 天然落选，不会让整页陪着同一个词命中。
  const ownTextOf = (el) => {
    let out = "";
    for (const node of el.childNodes) {
      if (node.nodeType === 3) out += node.textContent || "";
    }
    return out.replace(/\\s+/g, " ").trim();
  };
  const labelOf = (el) => {
    const aria = el.getAttribute("aria-label");
    if (aria && aria.trim()) return aria.trim();
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const parts = [];
      for (const id of labelledBy.split(/\\s+/)) {
        const node = document.getElementById(id);
        if (node) parts.push(textOf(node));
      }
      const joined = parts.join(" ").trim();
      if (joined) return joined;
    }
    if (el.labels && el.labels.length) {
      const joined = Array.from(el.labels).map(textOf).join(" ").trim();
      if (joined) return joined;
    }
    return "";
  };
  const nameOf = (el) => {
    const label = labelOf(el);
    if (label) return label;
    const tag = el.tagName.toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") {
      // 按钮型 input 的名字是它的 value：<input type="submit" value="登录"> 叫「登录」。
      // 曾经先取 type，于是它叫「submit」，把快照里的名字回传成 text 就找不到它。
      const type = (el.getAttribute("type") || "").toLowerCase();
      if (tag === "input" && (type === "submit" || type === "button" || type === "reset")) {
        const caption = String(el.value == null ? "" : el.value).trim();
        if (caption) return caption;
      }
      return (
        el.getAttribute("placeholder") ||
        el.getAttribute("title") ||
        el.getAttribute("name") ||
        el.getAttribute("type") ||
        tag
      ).trim();
    }
    if (tag === "img") return (el.getAttribute("alt") || "").trim();
    // 只有图标的按钮没有文字，名字常放在 title 里；不取它，快照里这一行的
    // 名字就是空的，调用方无从回传。
    return textOf(el) || (el.getAttribute("title") || "").trim();
  };
  const roleOf = (el) => {
    const explicit = (el.getAttribute("role") || "").trim();
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === "a") return el.hasAttribute("href") ? "link" : "text";
    if (tag === "button") return "button";
    if (tag === "select") return "combobox";
    if (tag === "textarea") return "textbox";
    if (tag === "input") {
      const type = (el.getAttribute("type") || "text").toLowerCase();
      if (type === "checkbox" || type === "radio") return type;
      if (type === "submit" || type === "button" || type === "reset") return "button";
      return "textbox";
    }
    if (/^h[1-6]$/.test(tag)) return "heading";
    if (tag === "li") return "listitem";
    if (tag === "table") return "table";
    if (tag === "tr") return "row";
    if (tag === "td" || tag === "th") return "cell";
    return "text";
  };
  const INTERACTIVE = 'a[href],button,input,select,textarea,summary,[role],[onclick],[tabindex]:not([tabindex="-1"])';
  const CONTROLS = 'input:not([type=hidden]),textarea,select,[contenteditable="true"],[role=textbox],[role=combobox],[role=searchbox]';
  const LABELISH = 'label,legend,dt,th,[role=columnheader],[class*="label"],[class*="Label"],[class*="title"],[class*="Title"]';
  const norm = (value) => String(value || "").replace(/\\s+/g, " ").trim().toLowerCase();
  const scoreName = (candidate, wanted, exact) => {
    const a = norm(candidate);
    const b = norm(wanted);
    if (!a || !b) return 0;
    if (a === b) return 100;
    if (exact) return 0;
    if (a.startsWith(b)) return 70;
    if (a.includes(b)) return 40;
    return 0;
  };
  const scriptPath = (el) => {
    if (el.id) {
      try {
        if (document.querySelectorAll("#" + CSS.escape(el.id)).length === 1) {
          return "#" + CSS.escape(el.id);
        }
      } catch {}
    }
    // Attributes an application sets on purpose survive a re-render; generated
    // class names do not. Try those before falling back to a positional path.
    for (const attr of ["data-testid", "data-test", "data-cy"]) {
      const value = el.getAttribute(attr);
      if (value) {
        const selector = el.tagName.toLowerCase() + "[" + attr + '="' + CSS.escape(value) + '"]';
        try {
          if (document.querySelectorAll(selector).length === 1) return selector;
        } catch {}
      }
    }
    const name = el.getAttribute("name");
    if (name) {
      const selector = el.tagName.toLowerCase() + '[name="' + CSS.escape(name) + '"]';
      try {
        if (document.querySelectorAll(selector).length === 1) return selector;
      } catch {}
    }
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      let part = node.tagName.toLowerCase();
      const parent = node.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((child) => child.tagName === node.tagName);
        if (siblings.length > 1) part += ":nth-of-type(" + (siblings.indexOf(node) + 1) + ")";
      }
      parts.unshift(part);
      if (parts.length >= 7) break;
      node = parent;
    }
    return parts.join(" > ");
  };
  const rectOf = (el) => {
    const rect = el.getBoundingClientRect();
    return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
  };
  /**
   * DOM closeness between a label anchor and a candidate control, as three
   * ordered keys: tree distance first, then how far apart the two branches sit
   * under their common ancestor, then a preference for a control that comes
   * after the label (labels precede their fields in most forms, including
   * wrapper-less ones). A tie across all three means the DOM genuinely cannot
   * say which field the label names — the caller must decline rather than
   * guess, because a wrong guess writes one field's value into another.
   */
  const domRank = (a, b) => {
    if (a === b) return { dist: 0, spread: 0, after: 0 };
    const ancestors = new Map();
    let node = a;
    for (let d = 0; node; d += 1, node = node.parentElement) ancestors.set(node, d);
    let other = b;
    let steps = 0;
    let common = null;
    while (other) {
      if (ancestors.has(other)) { common = other; break; }
      steps += 1;
      other = other.parentElement;
    }
    if (!common) return null;
    const branch = (el) => {
      let n = el;
      while (n && n.parentElement !== common) n = n.parentElement;
      return n ? Array.prototype.indexOf.call(common.children, n) : -1;
    };
    return {
      dist: ancestors.get(common) + steps,
      spread: Math.abs(branch(a) - branch(b)),
      after: branch(b) - branch(a),
    };
  };
  const closerRank = (x, y) => {
    if (x.dist !== y.dist) return x.dist < y.dist;
    if (x.spread !== y.spread) return x.spread < y.spread;
    const tx = x.after >= 0 ? x.after : 100 - x.after;
    const ty = y.after >= 0 ? y.after : 100 - y.after;
    return tx < ty;
  };
  /**
   * Resolves a label to every control it could describe, best first.
   *
   * Three shapes cover the libraries in use: <label for>, a control wrapped by
   * its <label>, and a wrapper that holds both the label and the control (Naive
   * UI, Ant Design, Element Plus). The last one climbs from the label until it
   * reaches a scope with exactly one visible control; a scope with many controls
   * only wins while its own text still mentions the label, and then claims the
   * control closest to the label rather than the first in document order —
   * "closest" is what keeps a three-field bare form (label, input, label,
   * textarea, label, select, all siblings) from resolving every label to the
   * same first control and typing one field's value into another.
   *
   * The first entry is exactly what the single-target resolver has always taken;
   * the whole list is what the find tools need to report "this label names two
   * controls" instead of silently picking one. The same loop produces both.
   */
  const labelControls = (wanted, exact) => {
    const anchors = deepQueryAll(LABELISH).filter(isVisible);
    const ranked = [];
    for (const el of anchors) {
      const score = scoreName(textOf(el), wanted, exact);
      if (score > 0) ranked.push({ el, score });
    }
    ranked.sort((a, b) => b.score - a.score);
    const out = [];
    const seen = new Set();
    const push = (el) => {
      if (el && !seen.has(el)) { seen.add(el); out.push(el); }
    };
    for (const item of ranked.slice(0, 6)) {
      const anchor = item.el;
      const own = anchor.control || anchor.querySelector(CONTROLS);
      if (own && isVisible(own)) { push(own); continue; }
      let scope = anchor.parentElement;
      for (let depth = 0; scope && depth < 6; depth += 1, scope = scope.parentElement) {
        const controls = Array.from(scope.querySelectorAll(CONTROLS)).filter(isVisible);
        if (controls.length === 1) { push(controls[0]); break; }
        if (controls.length > 1 && scoreName(textOf(scope), wanted, exact) > 0) {
          let best = null;
          for (const control of controls) {
            const rank = domRank(anchor, control);
            if (rank && (!best || closerRank(rank, best.rank))) best = { control, rank };
          }
          if (best) push(best.control);
          break;
        }
      }
    }
    return out;
  };
  /**
   * Applies the narrowing fields (hasText / hasNotText / visible) to a candidate
   * list. Order is preserved; the caller decides which entry to take. A bare
   * candidate list passes through untouched, which is what keeps every existing
   * caller's behaviour byte-for-byte identical.
   */
  const filterNarrow = (els, spec) => {
    let out = els;
    if (spec.hasText) {
      const needle = norm(spec.hasText);
      if (needle) out = out.filter((el) => norm(textOf(el)).includes(needle));
    }
    if (spec.hasNotText) {
      const needle = norm(spec.hasNotText);
      if (needle) out = out.filter((el) => !norm(textOf(el)).includes(needle));
    }
    if (spec.visible === true) out = out.filter(isVisible);
    else if (spec.visible === false) out = out.filter((el) => !isVisible(el));
    return out;
  };
  /**
   * Resolves a locator to every element it names, best first, narrowing applied.
   *
   * resolveTarget below is "take one entry of this list"; the find tools are
   * "report the whole list". One implementation for both is what makes them
   * agree on which element a locator names — the historical failure mode was two
   * resolvers drifting apart, where the finder saw one element and the actor
   * clicked another.
   */
  const collectMatches = (target) => {
    if (typeof target === "string") target = { selector: target };
    if (!target) return { matches: [], reason: "no-target" };
    if (target.selector) {
      let els;
      try { els = deepQueryAll(target.selector); } catch { return { matches: [], reason: "invalid-selector" }; }
      return { matches: filterNarrow(els, target), matchedBy: "selector" };
    }
    if (target.label) {
      const matches = filterNarrow(labelControls(target.label, target.exact === true), target);
      if (matches.length) return { matches, matchedBy: "label" };
    }
    if (target.text || target.role) {
      // 候选池 = 可交互元素 ∪ 有非空自身文字的可见元素。text 要点的常常是按钮，
      // 但要读、要等的目标（一个会消失的盒子、一个 li）不一定是控件——只扫交互
      // 元素会让 text 定位对纯展示元素报「不存在」。保持文档序遍历：交互元素
      // 之间的相对顺序与只扫 INTERACTIVE 时完全一致。
      const pool = [];
      eachRoot((root) => {
        try {
          root.querySelectorAll("*").forEach((el) => {
            if (!isVisible(el)) return;
            if (el.matches(INTERACTIVE) || ownTextOf(el)) pool.push(el);
          });
        } catch {}
      });
      const ranked = [];
      for (const el of pool) {
        if (target.role && roleOf(el) !== target.role) continue;
        let score = 0;
        if (target.text) {
          score = Math.max(
            scoreName(nameOf(el), target.text, target.exact === true),
            scoreName(textOf(el), target.text, target.exact === true),
          );
        } else {
          score = 1;
        }
        if (score > 0) ranked.push({ el, score });
      }
      // 同分时控件优先。「<label>记住我 <input type=checkbox></label>」里标签和
      // 复选框的名称都是「记住我」，文档序在前的是标签：点它不要紧，往它里面
      // 输入就输不进去。Array#sort 是稳定的，同分同级的元素仍保持文档序。
      const controlFirst = (el) => (el.matches(INTERACTIVE) ? 0 : 1);
      ranked.sort(
        (a, b) => b.score - a.score || controlFirst(a.el) - controlFirst(b.el),
      );
      const matches = filterNarrow(ranked.map((item) => item.el), target);
      if (matches.length) return { matches, matchedBy: target.text ? "text" : "role" };
    }
    return { matches: [], reason: "not-found" };
  };
  /** Picks a position in a match list: nth (negative from the end) or first. */
  const pickFromMatches = (count, nth) => {
    if (typeof nth !== "number" || !Number.isFinite(nth)) return 0;
    const i = nth < 0 ? count + Math.trunc(nth) : Math.trunc(nth);
    return i >= 0 && i < count ? i : -1;
  };
  const resolveTarget = (target) => {
    const spec = typeof target === "string" ? { selector: target } : target;
    const found = collectMatches(spec);
    if (!found.matches.length) return { reason: found.reason || "not-found" };
    const index = pickFromMatches(found.matches.length, spec ? spec.nth : undefined);
    if (index < 0) return { reason: "nth-out-of-range" };
    // matchCount 随命中一起返回：直连动作保持「取排名第一个」的行为不变，但
    // 上层要据此给出非致命 warning（「匹配 N 个，已操作第 1 个」），没有这个数
    // 就编不出来。
    return {
      el: found.matches[index],
      matchedBy: found.matchedBy,
      matchCount: found.matches.length,
    };
  };
  /**
   * Finds the smallest visible element whose text matches.
   *
   * The regular resolver only searches interactive elements, which is right for
   * clicking and typing but wrong for reading: the order number somebody wants
   * captured lives in a paragraph, not a control. Deepest-first keeps a short
   * order number from resolving to the whole page, which also contains it.
   */
  const textElement = (wanted, exact) => {
    const all = [];
    eachRoot((root) => { try { root.querySelectorAll("*").forEach((el) => all.push(el)); } catch {} });
    let best = null;
    let bestScore = 0;
    for (const el of all) {
      if (!isVisible(el)) continue;
      const own = ownTextOf(el);
      const candidate = own ? own : el.children.length === 0 ? textOf(el) : "";
      if (!candidate) continue;
      const score = scoreName(candidate, wanted, exact);
      if (score === 0) continue;
      // Prefer a closer match, then the deeper element.
      const depth = (() => {
        let d = 0;
        let node = el;
        while (node && node.parentElement) {
          d += 1;
          node = node.parentElement;
        }
        return d;
      })();
      const weighted = score * 100 + depth;
      if (weighted > bestScore) {
        bestScore = weighted;
        best = el;
      }
    }
    return best;
  };
  /** The label a person reads next to this control, even without aria wiring. */
  const fieldLabelOf = (el) => {    const own = labelOf(el);
    if (own) return own;
    let scope = el.parentElement;
    for (let depth = 0; scope && depth < 5; depth += 1, scope = scope.parentElement) {
      const labels = Array.from(scope.querySelectorAll(LABELISH)).filter(isVisible);
      if (labels.length === 1) return textOf(labels[0]);
      if (labels.length > 1) return "";
    }
    return "";
  };
`;
