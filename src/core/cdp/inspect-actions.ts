import { HELPERS } from "./inspect-helpers.ts";
import { type TargetInput, targetSource, type WaitCondition } from "./inspect-types.ts";

/**
 * Resolves an element to viewport coordinates so the caller can click it with
 * real input events. A synthetic `el.click()` does not carry `isTrusted`, and
 * some frameworks ignore untrusted clicks.
 */
export function buildElementPointExpression(target: TargetInput): string {
  return `(() => {${HELPERS}
    const found = resolveTarget(${targetSource(target)});
    if (!found.el) return { ok: false, reason: found.reason };
    const el = found.el;
    if (!isVisible(el)) return { ok: false, reason: "not-visible" };
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { ok: false, reason: "no-area" };
    // Coordinates are dispatched at the TOP page's viewport, but an element
    // inside an iframe reports rects in its own viewport. Sum the iframe
    // offsets up the ownership chain so the point lands where the element is.
    let offsetX = 0;
    let offsetY = 0;
    let doc = el.ownerDocument;
    while (doc && doc !== document) {
      const frame = doc.defaultView ? doc.defaultView.frameElement : null;
      if (!frame) break;
      const fr = frame.getBoundingClientRect();
      offsetX += fr.x;
      offsetY += fr.y;
      doc = frame.ownerDocument;
    }
    // Marked so the caller can ask, after dispatching the click, whether the
    // events actually landed on this element: an overlay or a scroll shift can
    // redirect them elsewhere, and without the marker that failure looks like
    // "the site ignored the click".
    el.setAttribute("data-ens-click", "1");
    return {
      ok: true,
      x: rect.x + offsetX + rect.width / 2,
      y: rect.y + offsetY + rect.height / 2,
      width: rect.width,
      height: rect.height,
      tag: el.tagName.toLowerCase(),
      text: nameOf(el).slice(0, 80),
      selector: scriptPath(el),
      matchedBy: found.matchedBy,
      matchCount: found.matchCount,
    };
  })()`;
}

/**
 * The shared body of the two hit reads: what `elementFromPoint` answers at one
 * instant, walked through open shadow roots, matched against the target marker.
 *
 * `clearMarker` splits the two callers. The press-time read must keep the
 * marker, because the post-release read still needs it; the post-release read
 * clears it, so a page whose DOM survives the click does not accumulate
 * attributes.
 */
function hitProbeBody(x: number, y: number, clearMarker: boolean): string {
  const px = JSON.stringify(x);
  const py = JSON.stringify(y);
  return `(() => {
    // elementFromPoint stops at a shadow host; descend through open roots so a
    // click that reached a shadow-internal element reads as on-target.
    let el = document.elementFromPoint(${px}, ${py});
    for (let depth = 0; el && el.shadowRoot && depth < 8; depth += 1) {
      const inner = el.shadowRoot.elementFromPoint(${px}, ${py});
      if (!inner || inner === el) break;
      el = inner;
    }
    const marked = el ? el.closest("[data-ens-click]") : null;
    ${clearMarker ? 'document.querySelectorAll("[data-ens-click]").forEach((n) => n.removeAttribute("data-ens-click"));' : ""}
    return {
      onTarget: Boolean(marked),
      ...(el ? { tag: el.tagName.toLowerCase(), text: (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 80) } : {}),
    };
  })()`;
}

/**
 * Reads where the press is *about to* land, before it is dispatched.
 *
 * Runs between the pointer move and `mousePressed`, so what `elementFromPoint`
 * answers at this instant is what Chromium's own hit test will resolve the press
 * to. A page that swaps its DOM inside the click's handler changes what a
 * read-back after `mouseReleased` sees — the replacement element — while the
 * click still went to the old one and worked. The press-time read is therefore
 * the trusted baseline for `onTarget`, and the post-release read only
 * corroborates it.
 *
 * Leaves the marker in place; `buildClickHitExpression` clears it.
 */
export function buildPressHitExpression(x: number, y: number): string {
  return hitProbeBody(x, y, false);
}

/**
 * Reads back where a click landed and clears the target marker.
 *
 * This is the *post-release* corroboration: `onTarget` is false when something
 * else received the events after the press — an overlay raised in between, a
 * re-render that replaced the element the press went to. That fact is useful
 * (the page's DOM moved under the pointer) but it is not evidence the click
 * failed; the press-time read is the baseline. The caller reports both so the
 * model can react to facts instead of guessing whether a silent page means a
 * broken handler or a missed click.
 */
export function buildClickHitExpression(x: number, y: number): string {
  return hitProbeBody(x, y, true);
}

/**
 * Focuses a field so the caller can type into it with `Input.insertText`.
 *
 * Deliberately does NOT call `el.select()`: a selection set from page script is
 * invisible to the IME commit that `Input.insertText` performs, so typing then
 * appended after the old value instead of replacing it — including when the
 * caller had just pressed Ctrl+A and the field had a real, working selection
 * that this would have clobbered into an append. Clearing is `selectAll()`'s job
 * (an editing command the IME commit does respect); insertion at a caret needs
 * no selection at all.
 */
export function buildFocusExpression(target: TargetInput): string {
  return `(() => {${HELPERS}
    const found = resolveTarget(${targetSource(target)});
    if (!found.el) return { ok: false, reason: found.reason };
    const el = found.el;
    if (!isVisible(el)) return { ok: false, reason: "not-visible" };
    // Focus is replayed even when the field is already focused, on purpose: the
    // focus pass is what re-syncs the input pipeline's selection state with the
    // DOM selection. After a scripted Ctrl+A the pipeline holds a stale caret
    // while the DOM holds the selection (measured on Electron 45); skipping the
    // replay leaves the pipeline stale, and the IME commit that follows appends
    // after the old value instead of replacing it.
    if (typeof el.focus === "function") el.focus();
    if (el.disabled || el.readOnly) return { ok: false, reason: "disabled" };
    const tag = el.tagName.toLowerCase();
    // The caller needs to know a field is a password before typing into it, so
    // the audit log can mask a value whose parameter name does not say "secret".
    const inputType = tag === "input" ? (el.getAttribute("type") || "text").toLowerCase() : undefined;
    return {
      ok: true,
      tag,
      selector: scriptPath(el),
      matchedBy: found.matchedBy,
      matchCount: found.matchCount,
      ...(inputType ? { inputType } : {}),
    };
  })()`;
}

/**
 * Polls inside the page until a condition holds.
 *
 * This exists because the alternative costs a full MCP round trip per attempt:
 * a click that triggers an async render needs "sleep, read, sleep, read", and
 * every read is a request. One call that waits page-side turns a dozen round
 * trips into one, and it also removes the gap in which the page state drifts
 * between two calls (a menu closing on blur, an option appearing one frame late).
 */
export function buildWaitExpression(input: {
  condition: WaitCondition;
  target?: TargetInput;
  text?: string;
  timeoutMs: number;
  intervalMs?: number;
}): string {
  const interval = input.intervalMs ?? 150;
  const target = input.target === undefined ? "null" : targetSource(input.target);
  const text = JSON.stringify(input.text ?? "");
  return `(async () => {
    ${HELPERS}
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const wanted = ${text};
    const needle = norm(wanted);
    const target = ${target};
    const condition = ${JSON.stringify(input.condition)};
    const deadline = Date.now() + ${Math.max(100, Math.trunc(input.timeoutMs))};
    const started = Date.now();
    let lastReason = "not-yet";
    while (Date.now() < deadline) {
      if (condition === "text") {
        const body = document.body ? textOf(document.body) : "";
        if (!needle || norm(body).includes(needle)) return { ok: true, waitedMs: Date.now() - started };
        lastReason = "text-absent";
      } else if (condition === "url") {
        if (!needle || norm(location.href).includes(needle)) {
          return { ok: true, waitedMs: Date.now() - started, matched: location.href };
        }
        lastReason = "url-mismatch";
      } else if (condition === "load") {
        // "complete" covers everything the load event means: subresources
        // settled and the event fired. Pages that keep loading data afterwards
        // stay complete — data fetching is not document loading. matched
        // carries the readyState rather than the URL so a caller can tell a
        // load hit from a url hit, which both return the same shape otherwise.
        if (document.readyState === "complete") {
          return { ok: true, waitedMs: Date.now() - started, matched: document.readyState };
        }
        lastReason = "still-loading";
      } else {
        const found = resolveTarget(target);
        if (condition === "visible") {
          if (found.el && isVisible(found.el)) {
            return {
              ok: true,
              waitedMs: Date.now() - started,
              matched: found.matchedBy,
            };
          }
          lastReason = found.reason || "not-visible";
        } else if (condition === "hidden") {
          // "No longer there" is success: a toast disappears from the DOM as
          // often as it fades out.
          if (!found.el) return { ok: true, waitedMs: Date.now() - started };
          if (!isVisible(found.el)) return { ok: true, waitedMs: Date.now() - started };
          lastReason = "still-visible";
        } else if (condition === "value") {
          if (!found.el) {
            lastReason = found.reason || "not-found";
          } else {
            const value = String(found.el.value ?? found.el.textContent ?? "");
            if (norm(value).includes(needle)) {
              return { ok: true, waitedMs: Date.now() - started, matched: found.matchedBy };
            }
            lastReason = "value-mismatch";
          }
        } else {
          return { ok: false, waitedMs: 0, reason: "unknown-condition" };
        }
      }
      await wait(${interval});
    }
    return { ok: false, waitedMs: Date.now() - started, timedOut: true, timedOutAt: "page", reason: lastReason };
  })()`;
}

/**
 * Sets the value of a `<select>` (or a combobox that exposes one) by option
 * text, and reports what actually landed.
 *
 * Using the native setter plus `input`/`change` is what makes React, Vue and
 * Naive UI update: assigning `el.value` alone leaves their internal state stale,
 * so the visible box shows the new option while the form submits the old one.
 */
export function buildSelectExpression(target: TargetInput, option: string): string {
  return `(() => {${HELPERS}
    const found = resolveTarget(${targetSource(target)});
    if (!found.el) return { ok: false, reason: found.reason };
    let el = found.el;
    if (el.tagName.toLowerCase() !== "select") {
      el = el.querySelector ? el.querySelector("select") : null;
    }
    if (!el) return { ok: false, reason: "not-a-select" };
    // Trim + whitespace-fold, no case folding, no substring: option values are
    // enumerations where case can be meaningful, and "广州" must not match
    // "广州市" — an approximate hit here picks the wrong row of real data.
    const clean = (s) => String(s ?? "").replace(/\\s+/g, " ").trim();
    const wanted = clean(${JSON.stringify(option)});
    const options = Array.from(el.options || []);
    const match =
      options.find((item) => clean(item.textContent) === wanted) ??
      options.find((item) => clean(item.value) === wanted);
    if (!match) {
      return {
        ok: false,
        reason: "option-not-found",
        available: options.slice(0, 20).map((item) => clean(item.textContent)).filter(Boolean),
      };
    }
    const view = el.ownerDocument.defaultView;
    const proto = view ? view.HTMLSelectElement.prototype : HTMLSelectElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
    if (descriptor && descriptor.set) descriptor.set.call(el, match.value);
    else el.value = match.value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return {
      ok: true,
      matchedBy: found.matchedBy,
      value: match.value,
      text: clean(match.textContent),
      selector: scriptPath(el),
      matchCount: found.matchCount,
    };
  })()`;
}

/** Scrolls a tab to the top; used to compare pages from a known position. */
export const RESET_SCROLL_EXPRESSION = "(() => { window.scrollTo(0, 0); return true; })()";

/** Waits for the document to reach a stable size, then reports it. */
export function buildStabilityExpression(): string {
  return `(async () => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    let last = -1;
    let stable = 0;
    for (let round = 0; round < 30; round += 1) {
      const height = document.documentElement.scrollHeight;
      if (height === last) stable += 1;
      else { stable = 0; last = height; }
      if (stable >= 2) return { stable: true, height };
      await wait(120);
    }
    return { stable: false, height: last };
  })()`;
}

/**
 * Resolves a target to the file input it names, for `DOM.setFileInputFiles`.
 *
 * Two things the caller needs back and cannot get from a bare point: whether the
 * element really is a file input (a click on some other element would do
 * nothing), and whether it accepts multiple files. Both are reported so the
 * caller can be told to fix its target instead of watching an upload silently
 * do nothing.
 */
export function buildFileInputExpression(target: TargetInput): string {
  return `(() => {${HELPERS}
    const spec = ${targetSource(target)};
    const found = resolveTarget(spec);
    if (!found.el) {
      // A file input is often hidden behind a styled button, so a text match on
      // the visible button is a legitimate way to ask for it. Try the label path
      // before giving up.
      if (typeof spec === "object" && (spec.text || spec.label)) {
        const wanted = spec.text || spec.label;
        const all = [];
        eachRoot((root) => { try { root.querySelectorAll('input[type=file]').forEach((el) => all.push(el)); } catch {} });
        const scopeText = (el) => {
          let node = el;
          for (let depth = 0; node && depth < 6; depth += 1, node = node.parentElement) {
            if (scoreName(textOf(node), wanted, spec.exact === true) > 0) return node;
          }
          return null;
        };
        const hit = all.find((el) => scopeText(el));
        if (hit) return { ok: true, multiple: hit.multiple === true, accept: (hit.getAttribute("accept") || "").slice(0, 200), disabled: hit.disabled === true, matchedBy: "nearby-text" };
      }
      return { ok: false, reason: found.reason === "invalid-selector" ? "invalid-selector" : "not-found" };
    }
    const el = found.el;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (tag !== "input" || type !== "file") {
      return { ok: false, reason: "not-a-file-input", tag, matchedBy: found.matchedBy };
    }
    if (el.disabled) return { ok: false, reason: "disabled", tag, matchedBy: found.matchedBy };
    return {
      ok: true,
      multiple: el.multiple === true,
      accept: (el.getAttribute("accept") || "").slice(0, 200),
      matchedBy: found.matchedBy,
      matchCount: found.matchCount,
      selector: scriptPath(el),
    };
  })()`;
}

/**
 * Resolves both ends of a drag to viewport points.
 *
 * Resolved together rather than one call per end so the two points describe the
 * same layout: a re-render between two round trips could move the target and the
 * press would start from a stale coordinate.
 */
export function buildDragPointsExpression(from: TargetInput, to: TargetInput): string {
  return `(() => {${HELPERS}
    const start = resolveTarget(${targetSource(from)});
    if (!start.el) return { ok: false, reason: "from-" + (start.reason || "not-found") };
    if (!isVisible(start.el)) return { ok: false, reason: "from-hidden" };
    const end = resolveTarget(${targetSource(to)});
    if (!end.el) return { ok: false, reason: "to-" + (end.reason || "not-found") };
    if (!isVisible(end.el)) return { ok: false, reason: "to-hidden" };
    const centre = (el) => {
      const rect = el.getBoundingClientRect();
      return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
    };
    const a = centre(start.el);
    const b = centre(end.el);
    return {
      ok: true,
      from: a,
      to: b,
      fromTag: start.el.tagName.toLowerCase(),
      toTag: end.el.tagName.toLowerCase(),
      fromText: textOf(start.el).slice(0, 60),
      toText: textOf(end.el).slice(0, 60),
      // Where the dragged element sits inside its parent, so the caller can
      // compare after the drop and hint "the page reordered itself". A hint, not
      // a contract: libraries that rebuild nodes on drop resolve to a fresh
      // element, and an index that moved still says the right thing.
      fromIndex: start.el.parentElement
        ? Array.from(start.el.parentElement.children).indexOf(start.el)
        : -1,
      fromMatchCount: start.matchCount,
      toMatchCount: end.matchCount,
    };
  })()`;
}

/**
 * Installs document-level drag observers and resets their counts.
 *
 * The dispatch sequence succeeding means nothing by itself: a drop the page
 * never receives looks identical to one its handler ignored. Capture-phase
 * listeners on `document` see every drag event the page gets, including ones
 * nothing else handles, so the caller can later answer "did a drop with real
 * coordinates arrive" as a fact. Idempotent — a second install just clears the
 * previous counts rather than stacking listeners.
 */
export function buildDragProbeExpression(): string {
  return `(() => {
    const existing = window.__ensembleDragProbe;
    if (existing) {
      existing.started = 0;
      existing.over = 0;
      existing.drops.length = 0;
      return true;
    }
    const probe = { started: 0, over: 0, drops: [] };
    window.__ensembleDragProbe = probe;
    document.addEventListener("dragstart", () => { probe.started += 1; }, true);
    document.addEventListener("dragover", (event) => {
      probe.over += 1;
      probe.last = { x: event.clientX, y: event.clientY };
    }, true);
    document.addEventListener("drop", (event) => {
      event.preventDefault();
      probe.drops.push({ x: event.clientX, y: event.clientY });
    }, true);
    return true;
  })()`;
}

/**
 * Reads the drag observers back after the dispatch.
 *
 * `drops` is capped at five — one drag produces one drop, and more than that
 * means the page synthesized extras; five rows are plenty to see that. The
 * last `dragover` point is read too: a drag whose drop never fires but whose
 * `dragover` reached the target is a different failure (release not delivered)
 * from one whose events never started (the drag threshold never crossed).
 */
export function buildDragResultExpression(): string {
  return `(() => {
    const probe = window.__ensembleDragProbe;
    if (!probe) return { ok: false, reason: "no-probe" };
    return {
      ok: true,
      started: probe.started,
      over: probe.over,
      last: probe.last,
      drops: probe.drops.slice(0, 5),
    };
  })()`;
}

/**
 * Re-resolves the dragged element and reports whether it changed places.
 *
 * Compared against the parent index recorded before the drag. Best-effort: the
 * element (or its replacement, matched by the same locator) must still resolve,
 * otherwise the caller gets no `reordered` hint rather than an error — a drag
 * that removed the node entirely is not a failed tool call.
 */
export function buildDragReorderExpression(from: TargetInput, fromIndexBefore: number): string {
  return `(() => {${HELPERS}
    const found = resolveTarget(${targetSource(from)});
    if (!found.el || !found.el.parentElement) return { ok: false };
    const index = Array.from(found.el.parentElement.children).indexOf(found.el);
    return { ok: true, index, reordered: index !== ${fromIndexBefore} };
  })()`;
}

/**
 * Reads a checkbox's or radio's state, and flips it when asked.
 *
 * Clicking a checkbox to toggle it is not the same as setting it: the click
 * routes through the label, the wrapper, the framework's own handler, and any
 * one of them can prevent the default. So the state is read in the page, and only
 * a mismatch is clicked — which is what makes `check` idempotent, and what stops
 * a second call from unchecking what the first one set.
 */
export function buildCheckExpression(target: TargetInput, desired: boolean): string {
  return `(() => {${HELPERS}
    const found = resolveTarget(${targetSource(target)});
    if (!found.el) return { ok: false, reason: found.reason === "invalid-selector" ? "invalid-selector" : "not-found" };
    const el = found.el;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (tag !== "input" || (type !== "checkbox" && type !== "radio")) {
      return { ok: false, reason: "not-a-toggle", tag, type: type || undefined, matchedBy: found.matchedBy };
    }
    if (el.disabled) return { ok: false, reason: "disabled" };
    if (!isVisible(el)) return { ok: false, reason: "not-visible" };
    const before = el.checked === true;
    const desired = ${desired ? "true" : "false"};
    if (before === desired) return { ok: true, changed: false, checked: before, tag, type, selector: scriptPath(el), matchCount: found.matchCount };
    el.click();
    const after = el.checked === true;
    return {
      ok: true,
      changed: after !== before,
      checked: after,
      tag,
      type,
      selector: scriptPath(el),
      matchCount: found.matchCount,
      // A click that did not change the box is a fact worth reporting: a
      // disabled label wrapper or a handler calling preventDefault is exactly the
      // case where the caller otherwise assumes it worked.
      ...(after === desired ? {} : { stuckAt: before }),
    };
  })()`;
}
