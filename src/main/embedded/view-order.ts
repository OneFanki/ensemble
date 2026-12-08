// 嵌入式浏览器的侧栏拖拽排序、实例块重排与视图归属调整（从 browser.ts 抽离）。
import { type EmbeddedState, embeddedSlotRects, resolveSlotTabs } from "@shared/embedded";
import type { BrowserStore, TabRecord, ViewRecord } from "./browser-types";
import { viewHasSplitImpl } from "./stage-layout";

export interface ViewOrderHost {
  readonly store: BrowserStore;
  state(): EmbeddedState;
  requireTab(tabId: string): TabRecord;
  findView(viewId: string): ViewRecord | undefined;
  requireView(viewId: string): ViewRecord;
  instanceTabs(instanceId: string): TabRecord[];
  instanceRoot(instanceId: string): TabRecord | undefined;
  viewRoots(viewId: string): TabRecord[];
  applyLayout(): void;
  emitState(): void;
}

/**
 * Moves one instance's whole page block before/after another instance's block.
 *
 * The tab array is the global order every list reads: the account bar takes the
 * first page per instance, the strip filters per instance, so moving the block
 * reorders the rail without disturbing any per-instance page order. Returns
 * `null` when nothing should change — dragging an instance onto itself, or onto
 * a target that does not exist.
 *
 * Instances can interleave in this array (open A, open B, open another tab in A),
 * and that is fine: both readers derive their orders per instance, so inserting
 * the block beside the anchor's first (or last) page keeps every view honest.
 * Exported for tests — the surrounding class carries a real window, and this
 * logic is pure.
 */
export function reorderInstanceBlock<T extends { id: string; instanceId: string }>(
  tabs: T[],
  sourceInstanceId: string,
  targetInstanceId: string,
  edge: "before" | "after",
): T[] | null {
  if (sourceInstanceId === targetInstanceId) return null;
  const block = tabs.filter((tab) => tab.instanceId === sourceInstanceId);
  if (!block.length) return null;
  if (!tabs.some((tab) => tab.instanceId === targetInstanceId)) return null;
  const sourceIds = new Set(block.map((tab) => tab.id));
  const rest = tabs.filter((tab) => !sourceIds.has(tab.id));
  let insertAt: number;
  if (edge === "before") {
    insertAt = rest.findIndex((tab) => tab.instanceId === targetInstanceId);
  } else {
    insertAt = 0;
    for (const [index, tab] of rest.entries()) {
      if (tab.instanceId === targetInstanceId) insertAt = index + 1;
    }
  }
  const next = [...rest];
  next.splice(insertAt, 0, ...block);
  return next;
}

/**
 * Drop handling for the sidebar.
 *
 * Rows reorder the flat tab list; the middle band of a row that belongs to a
 * view joins that view. Dropping onto a view block joins it regardless of the
 * band. Nothing here creates a view: containers come from the explicit button,
 * which is the only way an empty one can survive long enough to be filled.
 */
export function dropTabImpl(
  host: ViewOrderHost,
  tabId: string,
  target:
    | { kind: "tab"; tabId: string; edge: "before" | "after" | "middle" }
    | { kind: "view"; viewId: string }
    | { kind: "loose" },
): EmbeddedState {
  const { store } = host;
  const tab = host.requireTab(tabId);
  if (target.kind === "loose") {
    detachFromViewImpl(host, tab);
    const from = store.tabs.indexOf(tab);
    if (from >= 0 && from !== store.tabs.length - 1) {
      store.tabs.splice(from, 1);
      store.tabs.push(tab);
    }
    store.activeViewId = undefined;
    store.activeTabId = tab.id;
    host.applyLayout();
    host.emitState();
    return host.state();
  }
  if (target.kind === "view") {
    const view = host.requireView(target.viewId);
    assignViewImpl(host, tab, view.id);
    store.activeViewId = view.id;
    store.activeTabId = tab.id;
    view.focusedTabId = tab.id;
    host.applyLayout();
    host.emitState();
    return host.state();
  }
  const targetTab = host.requireTab(target.tabId);
  if (targetTab.id === tab.id) return host.state();
  const targetView = targetTab.viewId ? host.findView(targetTab.viewId) : undefined;
  const joining = target.edge === "middle" && targetView;
  if (joining && targetView) {
    assignViewImpl(host, tab, targetView.id);
    store.activeViewId = targetView.id;
    store.activeTabId = tab.id;
    targetView.focusedTabId = tab.id;
  } else {
    if (!targetView && tab.viewId) detachFromViewImpl(host, tab);
    if (targetView && tab.viewId !== targetView.id) assignViewImpl(host, tab, targetView.id);
    const after = target.edge === "after" || (target.edge === "middle" && !targetView);
    reorderImpl(store, tab, targetTab, after);
    if (targetView) resequenceViewImpl(host, targetView);
  }
  host.applyLayout();
  host.emitState();
  return host.state();
}

/**
 * Reorders instances on the account bar; the geometry is `reorderInstanceBlock`'s.
 *
 * Active ids travel with their pages: dragging a running instance, even the
 * one on stage, changes where its block sits, not which page is showing.
 */
export function dropInstanceImpl(
  host: ViewOrderHost,
  sourceInstanceId: string,
  targetInstanceId: string,
  edge: "before" | "after",
): EmbeddedState {
  const next = reorderInstanceBlock(host.store.tabs, sourceInstanceId, targetInstanceId, edge);
  if (!next) return host.state();
  host.store.tabs = next;
  host.applyLayout();
  host.emitState();
  return host.state();
}

/**
 * Rebuilds the slot order from the tab order.
 *
 * Called after a reorder inside a view: the sidebar order is the layout order,
 * so keeping old pins would make dragging look like it did nothing. A split view
 * is exempt because refilling from the tab order would collapse its duplicate
 * cell and drop the pins.
 */
export function resequenceViewImpl(host: ViewOrderHost, view: ViewRecord): void {
  if (viewHasSplitImpl(view)) return;
  const slotCount = embeddedSlotRects(
    view.layoutId,
    { x: 0, y: 0, width: 1, height: 1 },
    view.slotRects,
  ).length;
  view.slotTabs = resolveSlotTabs(
    host.viewRoots(view.id).map((item) => item.id),
    undefined,
    slotCount,
  );
}

export function reorderImpl(
  store: BrowserStore,
  tab: TabRecord,
  anchor: TabRecord,
  after = false,
): void {
  const from = store.tabs.indexOf(tab);
  if (from < 0 || tab === anchor) return;
  store.tabs.splice(from, 1);
  let to = store.tabs.indexOf(anchor);
  if (to < 0) to = store.tabs.length;
  else if (after) to += 1;
  store.tabs.splice(to, 0, tab);
}

/** Puts a browser instance into a view, swapping it into a free or focused slot. */
export function assignViewImpl(host: ViewOrderHost, tab: TabRecord, viewId: string): void {
  const view = host.findView(viewId);
  if (!view) return;
  const root = host.instanceRoot(tab.instanceId) ?? tab;
  if (root.viewId && root.viewId !== view.id) detachFromViewImpl(host, root);
  for (const page of host.instanceTabs(root.instanceId)) page.viewId = view.id;
  const slotCount = embeddedSlotRects(
    view.layoutId,
    { x: 0, y: 0, width: 1, height: 1 },
    view.slotRects,
  ).length;
  view.slotTabs = resolveSlotTabs(
    host.viewRoots(view.id).map((item) => item.id),
    view.slotTabs,
    slotCount,
  );
}

/**
 * Removes a browser instance from its view, leaving the container in place.
 *
 * An emptied container is deliberately kept: it was created on purpose, and
 * closing it automatically would make it impossible to drag a second page in.
 */
export function detachFromViewImpl(host: ViewOrderHost, tab: TabRecord): void {
  const root = host.instanceRoot(tab.instanceId) ?? tab;
  if (!root.viewId) return;
  const viewId = root.viewId;
  for (const page of host.instanceTabs(root.instanceId)) delete page.viewId;
  const view = host.findView(viewId);
  if (!view) return;
  view.slotTabs = view.slotTabs.map((id) => (id === root.id ? null : id));
  if (view.focusedTabId === root.id) delete view.focusedTabId;
}
