/**
 * The app's own hover label, for controls whose text is an icon.
 *
 * A native `title` was the cheap answer, and it looked like one: it waits about
 * a second before appearing, it cannot be styled, it ignores the app's own
 * scale, and on Windows it renders in the system font at a position the window
 * does not control. The reason it survived is historical — pages used to be
 * native views painted above the renderer, so a flyout drawn in our own layer
 * would have been hidden behind them. Pages now live in the renderer's DOM, so
 * that constraint is gone and the only thing left was the habit.
 *
 * It is a directive rather than a wrapper component on purpose: wrapping every
 * icon button in a span would insert a flex item where a button used to be, and
 * properties like `margin-left: auto` on the button would silently stop working.
 * `v-tooltip` attaches to the element that is already there.
 *
 * One host element is shared by every tooltip. Two cannot be visible at once —
 * the pointer is on one control — so a singleton is not a shortcut, it is the
 * accurate model, and it keeps the document from collecting empty nodes.
 */
import type { ObjectDirective } from "vue";

type Placement = "bottom" | "top";

export interface TooltipOptions {
  text: string;
  placement?: Placement;
  /**
   * A leading status dot, painted in this colour.
   *
   * Some labels exist to explain a mark rather than a control: the AI state dot
   * on an avatar says "something about this row" and the sentence on hover says
   * what. Repeating the dot inside the label is what ties the two together —
   * without it the reader has to guess which of the row's marks is being
   * explained.
   */
  dot?: string;
  /**
   * Quieter lines under the main sentence: the untruncated name behind the
   * label, and any second mark the row is carrying.
   *
   * Rows truncate names to fit a narrow column, and the label is where the rest
   * of the name can live without costing the column any width. More than one
   * line is normal: a row can be "AI acted here" and "two of three pages asleep"
   * at the same time, and both are about the row's own corner marks.
   */
  detail?: string | string[];
}

/** Long enough that sweeping the toolbar does not flash a trail of labels. */
const SHOW_DELAY = 380;
const GAP = 6;
const EDGE = 8;

interface Bound {
  options: TooltipOptions;
  onEnter: () => void;
  onLeave: () => void;
  onFocus: () => void;
  onBlur: () => void;
  onPress: () => void;
}

const bound = new WeakMap<HTMLElement, Bound>();

let host: HTMLDivElement | null = null;
let active: HTMLElement | null = null;
let pending: HTMLElement | null = null;
let showTimer: ReturnType<typeof setTimeout> | undefined;
let globalListenersAttached = false;

function onGlobalKeyDown(event: KeyboardEvent): void {
  if (event.key === "Escape") hide();
}

function onVisibilityChange(): void {
  if (document.hidden) hide();
}

function ensureGlobalListeners(): void {
  if (globalListenersAttached) return;
  globalListenersAttached = true;
  // Moving straight into a `<webview>` guest, dragging a tab (`draggable`),
  // scrolling a strip, or switching windows can bypass the anchor's own
  // `pointerleave`. Any of these signals means the pointer context has moved on.
  window.addEventListener("blur", hide);
  window.addEventListener("scroll", hide, true);
  document.documentElement?.addEventListener("pointerleave", hide);
  document.addEventListener("dragstart", hide, true);
  document.addEventListener("keydown", onGlobalKeyDown, true);
  document.addEventListener("visibilitychange", onVisibilityChange);
}

function isFocusVisible(element: HTMLElement): boolean {
  try {
    return typeof element.matches === "function" && element.matches(":focus-visible");
  } catch {
    return false;
  }
}

function hasVisibleBox(rect: DOMRect): boolean {
  return rect.width > 0 || rect.height > 0;
}

function ensureHost(): HTMLDivElement {
  if (host?.isConnected) return host;
  const node = document.createElement("div");
  node.className = "app-tooltip";
  node.setAttribute("role", "tooltip");
  // The host is always in the tree so its size can be measured before the first
  // paint; `visibility` keeps it out of sight while still contributing layout,
  // which `display: none` would not.
  document.body.appendChild(node);
  host = node;
  return node;
}

function clearTimers(): void {
  if (showTimer !== undefined) clearTimeout(showTimer);
  showTimer = undefined;
  pending = null;
}

/**
 * Places the label under its control, then resolves the two cases where that
 * would put it somewhere unreadable: past a window edge, or over the control's
 * own row of neighbours.
 */
function place(element: HTMLElement, placement: Placement = "bottom"): boolean {
  const anchor = element.getBoundingClientRect();
  // Detached or `display: none` elements report a 0×0 rect at (0, 0), which
  // would otherwise pin a ghost label to the window's top-left corner.
  if (!hasVisibleBox(anchor)) return false;

  const node = ensureHost();
  const width = node.offsetWidth;
  const height = node.offsetHeight;

  const left = Math.min(
    Math.max(EDGE, anchor.left + anchor.width / 2 - width / 2),
    window.innerWidth - width - EDGE,
  );

  const below = anchor.bottom + GAP;
  const above = anchor.top - GAP - height;
  // Flip only when the preferred side genuinely has no room: a label that
  // jumps sides on a well-placed control reads as the control moving.
  let top = placement === "top" ? above : below;
  if (top < EDGE) top = below;
  if (top + height > window.innerHeight - EDGE) top = above;

  node.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  return true;
}

function show(element: HTMLElement, options: TooltipOptions): void {
  // Text can be empty now: a control whose visible label is hidden in a narrow
  // layout has a tooltip, and the same control in a wide layout does not. An
  // empty label would paint an empty box, so it is treated as "no tooltip".
  if (!options.text || !element.isConnected) {
    if (active === element || pending === element) hide();
    return;
  }
  ensureGlobalListeners();
  const node = ensureHost();
  render(node, options);
  if (!place(element, options.placement)) {
    hide();
    return;
  }
  active = element;
  // A frame between writing the text and revealing it lets the browser lay the
  // label out first; without it the first tooltip of a session appears at the
  // previous label's width for one frame.
  requestAnimationFrame(() => {
    if (active !== element || !element.isConnected) {
      if (active === element) hide();
      return;
    }
    if (!place(element, options.placement)) {
      hide();
      return;
    }
    node.classList.add("visible");
  });
}

function hide(): void {
  clearTimers();
  active = null;
  host?.classList.remove("visible");
}

export const vTooltip: ObjectDirective<HTMLElement, string | TooltipOptions> = {
  mounted(element, binding) {
    ensureGlobalListeners();
    // Listeners are attached even when the text is empty: the text can be
    // filled in later (a label that only appears when its button is icon-only),
    // and a directive that skipped binding would never pick that up.
    const options = normalize(binding.value);

    const entry: Bound = {
      options,
      onEnter: () => {
        clearTimers();
        pending = element;
        showTimer = setTimeout(() => {
          if (pending !== element) return;
          pending = null;
          show(element, entry.options);
        }, SHOW_DELAY);
      },
      onLeave: () => {
        if (pending === element) clearTimers();
        // Deliberately not delayed: a label that lingers after the pointer has
        // left sits on top of whatever the user moved on to.
        if (active === element) hide();
      },
      onFocus: () => {
        // Mouse clicks and window-refocus restore DOM focus without moving the
        // pointer onto the control; only keyboard focus should open a hover label.
        if (!isFocusVisible(element)) return;
        clearTimers();
        show(element, entry.options);
      },
      onBlur: () => {
        if (active === element || pending === element) hide();
      },
      // The control's own action usually opens a menu or closes the tab; cancel
      // any pending timer as well as an already-visible label so it never pops
      // after the press.
      onPress: () => {
        if (active === element || pending === element) hide();
      },
    };

    bound.set(element, entry);
    element.addEventListener("pointerenter", entry.onEnter);
    element.addEventListener("pointerleave", entry.onLeave);
    element.addEventListener("focus", entry.onFocus);
    element.addEventListener("blur", entry.onBlur);
    element.addEventListener("pointerdown", entry.onPress);
  },

  updated(element, binding) {
    const entry = bound.get(element);
    if (!entry) return;
    const next = normalize(binding.value);
    entry.options = next;
    // A label can be showing while its text changes (a locale switch, a count
    // that updates). Writing the new text into the shared host keeps it honest
    // instead of leaving the old words up until the pointer moves.
    if (active === element) {
      show(element, next);
    }
  },

  unmounted(element) {
    const entry = bound.get(element);
    if (!entry) return;
    element.removeEventListener("pointerenter", entry.onEnter);
    element.removeEventListener("pointerleave", entry.onLeave);
    element.removeEventListener("focus", entry.onFocus);
    element.removeEventListener("blur", entry.onBlur);
    element.removeEventListener("pointerdown", entry.onPress);
    bound.delete(element);
    if (active === element || pending === element) hide();
  },
};

function normalize(value: string | TooltipOptions | undefined): TooltipOptions {
  if (typeof value === "string") return { text: value };
  return value ?? { text: "" };
}

/**
 * Writes a label into the shared host.
 *
 * Built as a tree rather than as `textContent`, because two of the labels are
 * not one string: the dot has to carry the colour of the state it stands for,
 * and the detail line has to be quieter than the line it explains. `textContent`
 * is still the right model for the plain case — it never parses markup, so a
 * page title containing `<` cannot become an element.
 */
function render(node: HTMLElement, options: TooltipOptions): void {
  node.replaceChildren();
  if (options.dot) {
    const dot = document.createElement("span");
    dot.className = "app-tooltip-dot";
    dot.style.background = options.dot;
    node.append(dot);
  }
  const text = document.createElement("span");
  text.textContent = options.text;
  node.append(text);
  const details = options.detail === undefined ? [] : Array.isArray(options.detail) ? options.detail : [options.detail];
  for (const line of details) {
    if (!line) continue;
    const detail = document.createElement("span");
    detail.className = "app-tooltip-detail";
    detail.textContent = line;
    node.append(detail);
  }
}

/**
 * Hides the label immediately.
 *
 * Called from the views that unmount a control while the pointer is still over
 * it — closing a view, switching a page. Without it the label stays up over the
 * surface that replaced the control, because no `pointerleave` ever fires for an
 * element that is gone.
 */
export function hideTooltip(): void {
  hide();
}
