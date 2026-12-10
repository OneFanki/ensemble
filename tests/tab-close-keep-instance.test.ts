import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  BrowserWindow: { fromWebContents: () => null },
  session: { fromPartition: () => ({}) },
}));

vi.mock("../src/main/embedded/session-scripts", () => ({
  configureSessionImpl: vi.fn(),
  ensureClientIdentityImpl: vi.fn(async () => undefined),
  installPageActivityImpl: vi.fn(async () => undefined),
  partitionOfImpl: () => "persist:test",
}));

import { createBrowserStore, type TabRecord } from "../src/main/embedded/browser-types";
import type { CdpExecutor } from "../src/main/embedded/cdp";
import type { PageSurface } from "../src/main/embedded/surface";
import {
  closeTabImpl,
  closeTabKeepingInstanceImpl,
  type TabLifecycleHost,
} from "../src/main/embedded/tab-lifecycle";

function fakeWebContents(url: string) {
  return {
    isDestroyed: () => false,
    getURL: () => url,
    getTitle: () => "",
    isLoading: () => false,
    canGoBack: () => false,
    canGoForward: () => false,
    focus: vi.fn(),
    loadURL: vi.fn(async () => undefined),
    setAudioMuted: vi.fn(),
    setZoomFactor: vi.fn(),
  };
}

function makeTab(overrides: Partial<TabRecord> & { id: string; instanceId: string }): TabRecord {
  const url = overrides.url ?? "https://app.example.com/dashboard";
  return {
    label: "Admin",
    origin: "manual",
    url,
    title: "Dashboard",
    loading: false,
    crashed: false,
    view: {
      webContents: fakeWebContents(url),
      setBounds: vi.fn(),
      getBounds: () => ({ x: 0, y: 0, width: 1000, height: 700 }),
      setVisible: vi.fn(),
      setBackgroundColor: vi.fn(),
    } as unknown as PageSurface,
    cdp: {
      detach: vi.fn(),
      send: vi.fn(async () => undefined),
      evaluate: vi.fn(async () => undefined),
    } as unknown as CdpExecutor,
    ...overrides,
  };
}

function createHost(tabs: TabRecord[], activeTabId?: string): TabLifecycleHost {
  const store = createBrowserStore({
    shotDir: "/tmp",
    guests: {
      mount: vi.fn(async ({ url }) => ({
        contents: fakeWebContents(url) as never,
        destroy: vi.fn(),
      })),
      release: vi.fn(async () => undefined),
      unmount: vi.fn(),
      present: vi.fn(async () => undefined),
      targetFor: vi.fn(() => ({
        send: vi.fn(async () => undefined),
        detach: vi.fn(),
      })) as never,
    },
  });
  store.tabs.push(...tabs);
  if (activeTabId) store.activeTabId = activeTabId;
  for (const tab of tabs) {
    store.instanceActive.set(tab.instanceId, tab.id);
  }

  const host: TabLifecycleHost = {
    store,
    state: () => ({
      tabs: store.tabs.map((tab) => host.describe(tab)),
      views: [],
      ...(store.activeTabId ? { activeTabId: store.activeTabId } : {}),
      defaultZoom: store.defaultZoom,
    }),
    describe: (tab) => ({
      id: tab.id,
      instanceId: tab.instanceId,
      ...(tab.identityId ? { identityId: tab.identityId } : {}),
      ...(tab.siteId ? { siteId: tab.siteId } : {}),
      label: tab.label,
      url: tab.url,
      title: tab.title,
      loading: tab.loading,
      canGoBack: false,
      canGoForward: false,
      origin: tab.origin,
      zoom: 100,
      partition: "persist:test",
      active: store.activeTabId === tab.id,
      devtoolsOpen: false,
    }),
    describeView: (v) => v,
    findTab: (id) => store.tabs.find((item) => item.id === id),
    requireTab: (id) => {
      const found = store.tabs.find((item) => item.id === id);
      if (!found) throw new Error(`missing ${id}`);
      return found;
    },
    findView: (id) => store.views.find((v) => v.id === id),
    instanceTabs: (instanceId) => store.tabs.filter((item) => item.instanceId === instanceId),
    instanceRoot: (instanceId) => store.tabs.find((item) => item.instanceId === instanceId),
    profileOfInstance: (instanceId) => store.instanceProfiles.get(instanceId),
    setActivePage: (tab) => {
      store.instanceActive.set(tab.instanceId, tab.id);
    },
    assignView: vi.fn(),
    detachFromView: vi.fn(),
    applyZoom: vi.fn(),
    wireTab: vi.fn(),
    applyLayout: vi.fn(),
    emitState: vi.fn(),
    markCdpActivity: vi.fn(async () => undefined),
    dropDevTools: vi.fn(),
    stopPerfSampling: vi.fn(),
    stopThreadSampling: vi.fn(),
    clearDialog: vi.fn(),
    stopTouchCursorPoller: vi.fn(),
  };
  return host;
}

describe("closeTabKeepingInstanceImpl", () => {
  it("replaces the last loaded tab with a blank tab in the same identity and preserves rail order", async () => {
    const first = makeTab({
      id: "tab-a",
      instanceId: "inst-a",
      identityId: "id-admin",
      siteId: "site-1",
      label: "Admin",
      url: "https://app.example.com/admin",
    });
    const second = makeTab({
      id: "tab-b",
      instanceId: "inst-b",
      identityId: "id-member",
      siteId: "site-1",
      label: "Member",
      url: "https://app.example.com/member",
    });
    const host = createHost([first, second], "tab-a");

    const next = await closeTabKeepingInstanceImpl(host, "tab-a");

    expect(next.tabs).toHaveLength(2);
    expect(next.tabs[0]?.instanceId).toBe("inst-a");
    expect(next.tabs[0]?.identityId).toBe("id-admin");
    expect(next.tabs[0]?.url).toBe("about:blank");
    expect(next.tabs[0]?.id).not.toBe("tab-a");
    expect(next.tabs[1]?.instanceId).toBe("inst-b");
    expect(next.activeTabId).toBe(next.tabs[0]?.id);
  });

  it("keeps the identity open as a no-op when its sole tab is already blank", async () => {
    const blank = makeTab({
      id: "tab-blank",
      instanceId: "inst-a",
      identityId: "id-admin",
      url: "about:blank",
      title: "",
    });
    const host = createHost([blank], "tab-blank");

    const next = await closeTabKeepingInstanceImpl(host, "tab-blank");

    expect(next.tabs).toHaveLength(1);
    expect(next.tabs[0]?.id).toBe("tab-blank");
    expect(next.tabs[0]?.instanceId).toBe("inst-a");
  });

  it("closes only the requested tab when the identity has sibling tabs", async () => {
    const first = makeTab({ id: "tab-1", instanceId: "inst-a", identityId: "id-admin" });
    const second = makeTab({ id: "tab-2", instanceId: "inst-a", identityId: "id-admin" });
    const host = createHost([first, second], "tab-2");

    const next = await closeTabKeepingInstanceImpl(host, "tab-2");

    expect(next.tabs).toHaveLength(1);
    expect(next.tabs[0]?.id).toBe("tab-1");
    expect(next.activeTabId).toBe("tab-1");
  });

  it("still tears down the identity when closeTabImpl is called directly (e.g. rail close / MCP)", () => {
    const sole = makeTab({ id: "tab-1", instanceId: "inst-a", identityId: "id-admin" });
    const host = createHost([sole], "tab-1");

    const next = closeTabImpl(host, "tab-1");

    expect(next.tabs).toHaveLength(0);
    expect(next.activeTabId).toBeUndefined();
  });
});
