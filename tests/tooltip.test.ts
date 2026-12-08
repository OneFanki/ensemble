import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Listener = (event: unknown) => void;

interface RectLike {
  x: number;
  y: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  toJSON: () => Record<string, never>;
}

interface TooltipDirectiveLike {
  mounted?: (el: unknown, binding: { value: unknown }) => void;
  updated?: (el: unknown, binding: { value: unknown }) => void;
  unmounted?: (el: unknown) => void;
}

class FakeTarget {
  private listeners = new Map<string, Set<Listener>>();

  addEventListener(type: string, fn: Listener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  removeEventListener(type: string, fn: Listener): void {
    this.listeners.get(type)?.delete(fn);
  }

  emit(type: string, event: unknown = {}): void {
    for (const fn of [...(this.listeners.get(type) ?? [])]) {
      fn(event);
    }
  }
}

class FakeElement extends FakeTarget {
  className = "";
  textContent = "";
  isConnected = true;
  offsetWidth = 120;
  offsetHeight = 28;
  style: Record<string, string> = {};
  children: FakeElement[] = [];
  attrs = new Map<string, string>();
  rect: RectLike = {
    x: 200,
    y: 12,
    left: 200,
    top: 12,
    right: 320,
    bottom: 36,
    width: 120,
    height: 24,
    toJSON: () => ({}),
  };
  focusVisible = false;

  classList = {
    set: new Set<string>(),
    add: (name: string) => {
      this.classList.set.add(name);
    },
    remove: (name: string) => {
      this.classList.set.delete(name);
    },
    contains: (name: string) => this.classList.set.has(name),
  };

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }

  appendChild(child: FakeElement): FakeElement {
    child.isConnected = true;
    this.children.push(child);
    return child;
  }

  append(...nodes: FakeElement[]): void {
    for (const node of nodes) this.appendChild(node);
  }

  replaceChildren(): void {
    this.children = [];
  }

  getBoundingClientRect(): RectLike {
    return this.isConnected
      ? this.rect
      : {
          x: 0,
          y: 0,
          left: 0,
          top: 0,
          right: 0,
          bottom: 0,
          width: 0,
          height: 0,
          toJSON: () => ({}),
        };
  }

  matches(selector: string): boolean {
    if (selector === ":focus-visible") return this.focusVisible;
    return false;
  }
}

/** Dynamic path keeps `tsconfig.node.json` (no DOM lib) from pulling renderer files into Node typecheck. */
const TOOLTIP_MODULE = "../src/renderer/src/directives/tooltip.ts";

async function loadDirective(): Promise<TooltipDirectiveLike> {
  const mod = (await import(/* @vite-ignore */ TOOLTIP_MODULE)) as {
    vTooltip: TooltipDirectiveLike;
  };
  return mod.vTooltip;
}

describe("vTooltip lifecycle", () => {
  let fakeWindow: FakeTarget & { innerWidth: number; innerHeight: number };
  let fakeDocument: FakeTarget & {
    hidden: boolean;
    body: FakeElement;
    documentElement: FakeElement;
    createElement: (tag: string) => FakeElement;
  };
  let rafQueue: Array<() => void>;

  function flushRaf(): void {
    const queue = rafQueue.splice(0, rafQueue.length);
    for (const fn of queue) fn();
  }

  function hostNode(): FakeElement | undefined {
    return fakeDocument.body.children.find((node) => node.className === "app-tooltip");
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    rafQueue = [];
    fakeWindow = Object.assign(new FakeTarget(), { innerWidth: 1280, innerHeight: 800 });
    const body = new FakeElement();
    const documentElement = new FakeElement();
    fakeDocument = Object.assign(new FakeTarget(), {
      hidden: false,
      body,
      documentElement,
      createElement: () => new FakeElement(),
    });
    vi.stubGlobal("window", fakeWindow);
    vi.stubGlobal("document", fakeDocument);
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("cancels a pending hover timer when the element unmounts before 380ms", async () => {
    const vTooltip = await loadDirective();
    const el = new FakeElement();
    vTooltip.mounted?.(el, { value: { text: "Tab", detail: "https://example.com" } });

    el.emit("pointerenter");
    vi.advanceTimersByTime(200);
    el.isConnected = false;
    vTooltip.unmounted?.(el);

    vi.advanceTimersByTime(400);
    flushRaf();
    expect(hostNode()?.classList.contains("visible") ?? false).toBe(false);
  });

  it("cancels a pending hover timer on pointerdown so clicking a tab does not pop a tooltip afterwards", async () => {
    const vTooltip = await loadDirective();
    const el = new FakeElement();
    vTooltip.mounted?.(el, { value: "Tab" });

    el.emit("pointerenter");
    vi.advanceTimersByTime(150);
    el.emit("pointerdown");
    vi.advanceTimersByTime(500);
    flushRaf();

    expect(hostNode()?.classList.contains("visible") ?? false).toBe(false);
  });

  it("ignores non-keyboard focus (mouse click / window refocus) and opens only on :focus-visible", async () => {
    const vTooltip = await loadDirective();
    const el = new FakeElement();
    vTooltip.mounted?.(el, { value: "Tab" });

    el.focusVisible = false;
    el.emit("focus");
    flushRaf();
    expect(hostNode()?.classList.contains("visible") ?? false).toBe(false);

    el.focusVisible = true;
    el.emit("focus");
    flushRaf();
    expect(hostNode()?.classList.contains("visible")).toBe(true);
  });

  it("refuses to paint a ghost tooltip when the anchor has a zero-size rect", async () => {
    const vTooltip = await loadDirective();
    const el = new FakeElement();
    el.rect = {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
      width: 0,
      height: 0,
      toJSON: () => ({}),
    };
    vTooltip.mounted?.(el, { value: "Hidden" });

    el.emit("pointerenter");
    vi.advanceTimersByTime(400);
    flushRaf();
    expect(hostNode()?.classList.contains("visible") ?? false).toBe(false);
  });

  it("hides an active tooltip on window blur, dragstart, scroll, and Escape", async () => {
    const vTooltip = await loadDirective();
    const el = new FakeElement();
    vTooltip.mounted?.(el, { value: "Tab" });

    const open = () => {
      el.emit("pointerenter");
      vi.advanceTimersByTime(400);
      flushRaf();
      expect(hostNode()?.classList.contains("visible")).toBe(true);
    };

    open();
    fakeWindow.emit("blur");
    expect(hostNode()?.classList.contains("visible")).toBe(false);

    open();
    fakeDocument.emit("dragstart");
    expect(hostNode()?.classList.contains("visible")).toBe(false);

    open();
    fakeWindow.emit("scroll");
    expect(hostNode()?.classList.contains("visible")).toBe(false);

    open();
    fakeDocument.emit("keydown", { key: "Escape" });
    expect(hostNode()?.classList.contains("visible")).toBe(false);
  });
});
