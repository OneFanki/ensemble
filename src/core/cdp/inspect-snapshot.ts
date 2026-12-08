import { HELPERS } from "./inspect-helpers.ts";
import { type FindLocatorOptions, type TargetInput, targetSource } from "./inspect-types.ts";

/**
 * Visible element inventory: interactive controls, headings and text blocks.
 *
 * Only what a user can see is reported, because the questions this answers are
 * "does this account see the delete button" and "what can this account do here".
 * Hidden markup is deliberately excluded — including it would make every account
 * look identical.
 */
export function buildDomSnapshotExpression(
  options: { maxNodes?: number; maxNameLength?: number } = {},
): string {
  const maxNodes = options.maxNodes ?? 400;
  const maxName = options.maxNameLength ?? 120;
  return `(() => {${HELPERS}
    const seen = new Set();
    const nodes = [];
    // Reported element to its index in "nodes", for resolving the parent link.
    const indexOf = new WeakMap();
    let total = 0;
    const all = [];
    eachRoot((root) => { try { root.querySelectorAll("*").forEach((el) => all.push(el)); } catch {} });
    // Elements are collected host-first (the outer document, then each shadow
    // root, then each iframe), so an ancestor that was reported is always
    // already indexed when its descendant arrives.
    const reportedParent = (el) => {
      let node = el.parentElement;
      let cur = el;
      for (let guard = 0; guard < 64; guard += 1) {
        if (node) return node;
        // Leave a shadow root through its host, and an iframe document through
        // the frame element: parentElement stops at both boundaries.
        const root = cur && typeof cur.getRootNode === "function" ? cur.getRootNode() : null;
        if (root && root.host) { cur = root.host; node = cur.parentElement; continue; }
        const doc = cur && cur.ownerDocument;
        const frame = doc && doc.defaultView ? doc.defaultView.frameElement : null;
        if (frame) { cur = frame; node = frame.parentElement; continue; }
        break;
      }
      return null;
    };
    for (const el of all) {
      if (!isVisible(el)) continue;
      const role = roleOf(el);
      const interactive = el.matches(INTERACTIVE);
      const heading = /^h[1-6]$/.test(el.tagName.toLowerCase());
      const ownText = Array.from(el.childNodes)
        .filter((node) => node.nodeType === 3)
        .map((node) => node.textContent || "")
        .join(" ")
        .replace(/\\s+/g, " ")
        .trim();
      // Text containers with thousands of children produce noise; keep leaves and
      // elements that own text directly.
      const isTextLeaf = ownText.length > 0 && el.children.length <= 2;
      if (!interactive && !heading && !isTextLeaf) continue;
      const name = nameOf(el).slice(0, ${maxName});
      if (!name && !interactive) continue;
      const selector = scriptPath(el);
      if (seen.has(selector)) continue;
      seen.add(selector);
      total += 1;
      if (nodes.length >= ${maxNodes}) continue;
      const field = interactive ? fieldLabelOf(el).slice(0, ${maxName}) : "";
      // Nearest reported ancestor, skipping levels that carried no name, role or
      // text worth reporting. Bounded so an unusual tree cannot walk forever.
      let parent;
      let ancestor = reportedParent(el);
      for (let guard = 0; ancestor && guard < 64; guard += 1) {
        const index = indexOf.get(ancestor);
        if (index !== undefined) { parent = index; break; }
        ancestor = reportedParent(ancestor);
      }
      indexOf.set(el, nodes.length);
      nodes.push({
        role,
        name,
        tag: el.tagName.toLowerCase(),
        selector,
        ...(field && field !== name ? { field } : {}),
        ...(parent === undefined ? {} : { parent }),
        depth: parent === undefined ? 0 : nodes[parent].depth + 1,
        bounds: rectOf(el),
      });
    }
    return {
      url: location.href,
      title: document.title,
      viewport: { width: innerWidth, height: innerHeight },
      nodes,
      total,
      truncated: total > nodes.length,
    };
  })()`;
}

/** Reports whether an element exists and is visible, for assertions. */
export function buildVisibilityExpression(target: TargetInput): string {
  return `(() => {${HELPERS}
    const found = resolveTarget(${targetSource(target)});
    if (!found.el) {
      return { exists: false, visible: false, reason: found.reason === "invalid-selector" ? "invalid-selector" : "not-found" };
    }
    const el = found.el;
    if (!isVisible(el)) {
      return {
        exists: true,
        visible: false,
        reason: "hidden",
        bounds: rectOf(el),
        selector: scriptPath(el),
        name: nameOf(el).slice(0, 80),
      };
    }
    return {
      exists: true,
      visible: true,
      bounds: rectOf(el),
      selector: scriptPath(el),
      name: nameOf(el).slice(0, 80),
    };
  })()`;
}

/**
 * Finds every element a locator names and picks one, all inside the page.
 *
 * Two modes answer two different questions. `first: true` is the find/registration
 * pass — it must not fail on multiple matches, because "I see three buttons" is
 * exactly the fact the caller asked for; it picks positionally (nth or 0) so the
 * preview can say which entry a handle would act on. The default mode is the
 * handle-use pass — it must not guess: an explicit nth wins, a single match is
 * taken as-is, and otherwise a recorded text trait aligns the one element the
 * handle has been acting on across re-renders; anything still ambiguous reports
 * `ambiguous` instead of picking.
 */
export function buildFindByLocatorExpression(
  locator: TargetInput,
  options: FindLocatorOptions = {},
): string {
  const mode = options.first === true ? "first" : "use";
  const trait = typeof options.trait === "string" ? options.trait : null;
  const useNth =
    typeof options.nth === "number" && Number.isFinite(options.nth)
      ? Math.trunc(options.nth)
      : null;
  return `(() => {${HELPERS}
    const spec = ${targetSource(locator)};
    const mode = ${JSON.stringify(mode)};
    const trait = ${JSON.stringify(trait)};
    const useNth = ${useNth === null ? "null" : String(useNth)};
    const found = collectMatches(spec);
    const preview = found.matches.slice(0, 50).map((el) => ({
      tag: el.tagName.toLowerCase(),
      text: textOf(el).slice(0, 80),
      visible: isVisible(el),
      rect: rectOf(el),
    }));
    const count = found.matches.length;
    const fail = (reason) => ({
      ok: false,
      reason,
      count,
      matches: preview,
      ...(found.matchedBy ? { matchedBy: found.matchedBy } : {}),
    });
    if (found.reason === "invalid-selector") return fail("invalid-selector");
    if (found.reason === "no-target") return fail("no-target");
    if (!count) return fail("not-found");
    let index = null;
    if (mode === "first") {
      const n = useNth !== null ? useNth : 0;
      const i = n < 0 ? count + n : n;
      if (i < 0 || i >= count) return fail("nth-out-of-range");
      index = i;
    } else {
      if (useNth !== null) {
        const i = useNth < 0 ? count + useNth : useNth;
        if (i < 0 || i >= count) return fail("nth-out-of-range");
        index = i;
      } else if (count === 1) {
        index = 0;
      } else if (trait) {
        // 只有一个命中与登记/上次命中的文本相同才对齐：两个同文本的命中说明
        // 特征失去区分度，宁可让调用方收窄，也不猜。
        const hits = [];
        found.matches.forEach((el, i) => {
          if (textOf(el).slice(0, 80) === trait) hits.push(i);
        });
        if (hits.length === 1) index = hits[0];
      }
      if (index === null) return fail("ambiguous");
    }
    return {
      ok: true,
      count,
      index,
      matches: preview,
      picked: preview[index],
      ...(found.matchedBy ? { matchedBy: found.matchedBy } : {}),
    };
  })()`;
}

/**
 * Reports a control's current value, for verifying a write actually landed.
 *
 * Deliberately not `buildReadExpression`: that one refuses password fields
 * because its answer reaches the caller. Here the answer never leaves the main
 * process — it is compared against what was just typed — so a password field
 * can be verified without its contents escaping.
 */
export function buildInputValueExpression(target: TargetInput): string {
  return `(() => {${HELPERS}
    const found = resolveTarget(${targetSource(target)});
    if (!found.el) return { ok: false, reason: found.reason };
    const el = found.el;
    const tag = el.tagName.toLowerCase();
    if (tag !== "input" && tag !== "textarea") return { ok: false, reason: "not-a-field" };
    return { ok: true, value: String(el.value ?? "") };
  })()`;
}

/**
 * Reads a value out of the page for a flow's `read` step.
 *
 * It returns the text a person would see, not `outerHTML`: a flow substitutes
 * this into later steps (an order number, a generated account name), and markup
 * would poison the next field.
 */
export function buildReadExpression(target: TargetInput): string {
  return `(() => {${HELPERS}
    let found = resolveTarget(${targetSource(target)});
    if (!found.el) {
      // Reading is not limited to controls: capture an order number out of a
      // paragraph is the common case, and that element is not interactive.
      const spec = ${targetSource(target)};
      if (typeof spec === "object" && spec.text) {
        const el = textElement(spec.text, spec.exact === true);
        if (el) found = { el, matchedBy: "text" };
      }
    }
    if (!found.el) return { ok: false, reason: found.reason };
    const el = found.el;
    const tag = el.tagName.toLowerCase();
    // 密码框的内容是凭据：流程的变量与每步结果都会随 run_flow 返回给调用方，
    // 读它就等于把密码回传。与读取类工具同一条规则，这里直接让这一步失败。
    if (tag === "input" && (el.getAttribute("type") || "").toLowerCase() === "password") {
      return { ok: false, reason: "这是一个密码框，它的内容不会被读取" };
    }
    const value =
      tag === "input" || tag === "textarea" || tag === "select"
        ? String(el.value ?? "")
        : textOf(el);
    return {
      ok: true,
      value: value.trim().slice(0, 500),
      matchedBy: found.matchedBy,
      selector: scriptPath(el),
    };
  })()`;
}

/**
 * Everything about one element that a caller can act on.
 *
 * This exists because the alternatives are both bad: `read` gives one string and
 * no way to ask about an attribute, and `evaluate_browser_page` makes the caller
 * write DOM code — the part that goes stale the moment the page changes shape.
 * One call that answers "what is this element, really" replaces a dozen ad-hoc
 * scripts.
 *
 * `attributes` is capped deliberately: a styled element can carry hundreds of
 * generated class names, and shipping them all costs tokens without answering
 * anything. The ones a caller needs to *act* are kept even when the cap is hit.
 */
export function buildElementInfoExpression(target: TargetInput): string {
  return `(() => {${HELPERS}
    const found = resolveTarget(${targetSource(target)});
    if (!found.el) return { ok: false, reason: found.reason === "invalid-selector" ? "invalid-selector" : "not-found" };
    const el = found.el;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute("type") || "").toLowerCase();
    const KEEP = ["type", "name", "value", "placeholder", "href", "src", "alt", "title", "role", "aria-label", "aria-checked", "aria-expanded", "aria-disabled", "aria-selected", "data-testid", "data-test", "data-cy", "for", "disabled", "readonly", "required", "multiple", "checked", "selected", "maxlength", "min", "max", "step", "pattern", "target", "rel", "lang", "dir"];
    const attributes = {};
    for (const attr of Array.from(el.attributes || [])) {
      if (KEEP.includes(attr.name) || attr.name.startsWith("aria-") || attr.name.startsWith("data-")) {
        attributes[attr.name] = String(attr.value).slice(0, 200);
      }
    }
    const isFormControl = tag === "input" || tag === "textarea" || tag === "select";
    // 密码框的内容是凭据：主进程刚填进去的，或用户亲手输的。读取类工具把它
    // 回传出去，等于把凭据库里的密码交给一个只开了读取权限的调用方。如实
    // 说明「这里有一个密码」（inputType 与 secret），不说它是什么。
    const isPassword = tag === "input" && type === "password";
    if (isPassword) delete attributes.value;
    const state = {
      visible: isVisible(el),
      enabled: el.disabled !== true && el.getAttribute("aria-disabled") !== "true",
      focused: el === document.activeElement,
      checked: typeof el.checked === "boolean" ? el.checked : undefined,
      selected: typeof el.selected === "boolean" ? el.selected : undefined,
      expanded: el.getAttribute("aria-expanded") === null ? undefined : el.getAttribute("aria-expanded") === "true",
      readOnly: el.readOnly === true,
      // One meaning for "editable": a form control that accepts input, or
      // contenteditable text. Reporting contenteditable alone would call a plain
      // <input type=text> not-editable while readOnly:false — a contradiction.
      editable: (isFormControl && el.disabled !== true && el.readOnly !== true) || el.isContentEditable === true,
    };
    return {
      ok: true,
      tag,
      role: roleOf(el),
      name: nameOf(el).slice(0, 160),
      text: textOf(el).slice(0, 200),
      selector: scriptPath(el),
      matchedBy: found.matchedBy,
      bounds: rectOf(el),
      state,
      attributes,
      // The value of a control, which is what "what is in this field" means.
      ...(isFormControl
        ? isPassword
          ? { secret: true }
          : { value: String(el.value ?? "").slice(0, 500) }
        : {}),
      ...(tag === "input" || tag === "textarea" || tag === "select" ? { inputType: type || "text" } : {}),
      ...(el.parentElement ? { parentTag: el.parentElement.tagName.toLowerCase() } : {}),
      ...(el.children.length ? { childCount: el.children.length } : {}),
    };
  })()`;
}

/**
 * Reads one attribute, a list of them, or the element's whole value.
 *
 * Separate from `buildElementInfoExpression` on purpose. The common use is "did
 * this class or aria attribute change" — a question asked in a loop, and paying
 * for the full info payload every time would make polling expensive. `name`
 * omitted means "give me the text/value", which is the other common question.
 */
export function buildAttributeExpression(target: TargetInput, names: string[] | undefined): string {
  const wanted = names === undefined ? "null" : JSON.stringify(names.slice(0, 40));
  return `(() => {${HELPERS}
    const found = resolveTarget(${targetSource(target)});
    if (!found.el) return { ok: false, reason: found.reason === "invalid-selector" ? "invalid-selector" : "not-found" };
    const el = found.el;
    const names = ${wanted};
    const tag = el.tagName.toLowerCase();
    if (names === null) {
      // No attribute named: answer the question people usually mean instead,
      // which is "what does this element say".
      const isControl = tag === "input" || tag === "textarea" || tag === "select";
      // 与元素全貌同一条规则：密码框只说明它是密码，不回传内容。
      const isPassword =
        tag === "input" && (el.getAttribute("type") || "").toLowerCase() === "password";
      return {
        ok: true,
        selector: scriptPath(el),
        ...(isPassword
          ? { secret: true }
          : isControl
            ? { value: String(el.value ?? "").slice(0, 500) }
            : { text: textOf(el).slice(0, 2000) }),
      };
    }
    const values = {};
    for (const name of names) {
      const value = el.getAttribute(name);
      values[name] = value === null ? null : String(value).slice(0, 1000);
    }
    return { ok: true, selector: scriptPath(el), attributes: values };
  })()`;
}

/**
 * The resolved element's box, or null when it does not exist.
 *
 * Separate from `buildElementPointExpression` because the point is what an input
 * event needs and the box is what a screenshot needs: a clipped capture has to
 * know all four edges, and deriving the size from a centre point is not possible.
 */
export function buildElementRectExpression(target: TargetInput): string {
  return `(() => {
    ${HELPERS}
    const found = resolveTarget(${targetSource(target)});
    if (!found.el) return null;
    const rect = found.el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    /*
     * The intersection is computed here rather than in main.
     *
     * getBoundingClientRect() returns viewport-relative coordinates that stay
     * numerically valid far outside the viewport — an element 3000px down a page
     * reports y = 3000, not "not visible". Intersecting against the viewport is
     * what turns that into an answer, and the ratio the page needs
     * (devicePixelRatio) is only knowable from inside the page.
     */
    const left = Math.max(0, Math.round(rect.x));
    const top = Math.max(0, Math.round(rect.y));
    const right = Math.min(vw, Math.round(rect.x + rect.width));
    const bottom = Math.min(vh, Math.round(rect.y + rect.height));
    return {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      viewportWidth: vw,
      viewportHeight: vh,
      devicePixelRatio: window.devicePixelRatio || 1,
      clip: right - left >= 1 && bottom - top >= 1 ? { x: left, y: top, width: right - left, height: bottom - top } : null,
    };
  })()`;
}
