import { describe, expect, it } from "vitest";
import {
  aggregateThreads,
  classifyProcess,
  mergeThreadWindows,
  threadLabel,
  type ThreadOccupancy,
  type TraceEvent,
} from "@core/cdp/tracing";

/** 一次 `thread_name` 元事件，Chromium 用它给线程命名。 */
function named(pid: number, tid: number, name: string): TraceEvent {
  return { name: "thread_name", pid, tid, args: { name } };
}

/** 一段完整切片，`ts` 与 `dur` 均按毫秒输入、转微秒存储。 */
function slice(pid: number, tid: number, durMs: number, tsMs?: number): TraceEvent {
  return {
    ph: "X",
    pid,
    tid,
    dur: durMs * 1000,
    ...(tsMs === undefined ? {} : { ts: tsMs * 1000 }),
  };
}

describe("classifyProcess", () => {
  it("recognises the named main threads and renderer pipeline threads", () => {
    expect(classifyProcess("CrRendererMain")).toBe("renderer");
    expect(classifyProcess("CrBrowserMain")).toBe("browser");
    expect(classifyProcess("GpuVSyncThread")).toBe("gpu");
    expect(classifyProcess("Compositor")).toBe("renderer");
    // Chromium 渲染管线线程不得误归进页面 Worker 分组。
    expect(classifyProcess("CompositorTileWorker1")).toBe("renderer");
    expect(classifyProcess("RasterWorker")).toBe("renderer");
  });

  it("recognises dedicated, shared, and named workers in the renderer process", () => {
    expect(classifyProcess("DedicatedWorker thread")).toBe("worker");
    expect(classifyProcess("SharedWorker")).toBe("worker");
    // 脱离进程上下文的陌生线程归 other；确认在当前渲染进程内则识别为用户命名 Worker。
    expect(classifyProcess("my-image-decoder")).toBe("other");
    expect(classifyProcess("my-image-decoder", { inRendererProcess: true })).toBe("worker");
    expect(classifyProcess("Chrome_ChildIOThread", { inRendererProcess: true })).toBe("other");
  });

  it("does not count the browser's own thread pool as a page worker", () => {
    expect(classifyProcess("ThreadPoolForegroundWorker")).toBe("other");
    expect(classifyProcess("ThreadPoolBackgroundWorker")).toBe("other");
    expect(classifyProcess("ThreadPoolServiceThread")).toBe("other");
  });
});

describe("threadLabel", () => {
  it("gives readable labels including numbered sibling workers", () => {
    expect(threadLabel("CrRendererMain")).toBe("渲染主线程");
    expect(threadLabel("DedicatedWorker thread")).toBe("Worker");
    expect(threadLabel("DedicatedWorker thread #2")).toBe("Worker #2");
    expect(threadLabel("Compositor")).toBe("合成器");
    expect(threadLabel("Chrome_ChildIOThread")).toBe("子进程 IO");
    expect(threadLabel("ThreadPoolServiceThread")).toBe("线程池（服务）");
  });

  it("passes an unknown name through unchanged", () => {
    expect(threadLabel("my-image-decoder")).toBe("my-image-decoder");
  });
});

describe("aggregateThreads", () => {
  it("sums slice durations per thread and divides by the window", () => {
    const events = [
      named(1, 10, "CrRendererMain"),
      named(1, 11, "DedicatedWorker thread"),
      slice(1, 10, 30, 0),
      slice(1, 11, 150, 0),
    ];
    const { threads } = aggregateThreads(events, 300);
    const byName = Object.fromEntries(threads.map((thread) => [thread.name, thread]));
    expect(byName["CrRendererMain"]?.percent).toBe(10);
    expect(byName["CrRendererMain"]?.busyMs).toBe(30);
    expect(byName["DedicatedWorker thread"]?.percent).toBe(50);
    expect(byName["DedicatedWorker thread"]?.process).toBe("worker");
  });

  it("merges overlapping nested X slices so nested tasks are not double-counted", () => {
    const events = [
      named(1, 10, "CrRendererMain"),
      // 外层 RunTask [0, 40ms] 包住两个内层子切片 [5, 25ms] 与 [20, 35ms]；
      // 真实忙碌是 40ms，不合并会被重复算成 75ms。
      slice(1, 10, 40, 0),
      slice(1, 10, 20, 5),
      slice(1, 10, 15, 20),
      // 另一段独立切片 [60, 70ms]
      slice(1, 10, 10, 60),
    ];
    const { threads } = aggregateThreads(events, 100);
    expect(threads[0]?.busyMs).toBe(50);
    expect(threads[0]?.percent).toBe(50);
  });

  it("keeps multiple unnamed DedicatedWorkers as distinct numbered rows", () => {
    const events = [
      named(100, 10, "CrRendererMain"),
      named(100, 11, "DedicatedWorker thread"),
      named(100, 12, "DedicatedWorker thread"),
      named(100, 13, "DedicatedWorker thread"),
      slice(100, 10, 10, 0),
      slice(100, 11, 80, 0),
      slice(100, 12, 20, 0),
      // tid 13 这一窗安静，但它仍占 #3 位次，不能把 #2 挤变号。
    ];
    const { threads } = aggregateThreads(events, 100, { rendererPid: 100 });
    const workers = threads.filter((thread) => thread.process === "worker");
    expect(workers.map((w) => [w.name, w.percent])).toEqual([
      ["DedicatedWorker thread #1", 80],
      ["DedicatedWorker thread #2", 20],
    ]);
  });

  it("isolates renderer and worker threads to rendererPid while keeping GPU and browser", () => {
    const events = [
      // 被测标签页（pid 100）
      named(100, 10, "CrRendererMain"),
      named(100, 11, "audio-dsp"),
      slice(100, 10, 15, 0),
      slice(100, 11, 60, 0),
      // 其他标签页 / 管理台宿主进程（pid 200）——必须被过滤掉
      named(200, 20, "CrRendererMain"),
      named(200, 21, "DedicatedWorker thread"),
      slice(200, 20, 90, 0),
      slice(200, 21, 95, 0),
      // 共享的 GPU 与浏览器主进程——保留
      named(300, 30, "GpuVSyncThread"),
      named(400, 40, "CrBrowserMain"),
      slice(300, 30, 80, 0),
      slice(400, 40, 12, 0),
    ];
    const { threads } = aggregateThreads(events, 100, { rendererPid: 100 });
    const byName = Object.fromEntries(threads.map((thread) => [thread.name, thread]));
    expect(byName["CrRendererMain"]?.percent).toBe(15);
    expect(byName["audio-dsp"]?.process).toBe("worker");
    expect(byName["audio-dsp"]?.percent).toBe(60);
    expect(byName["DedicatedWorker thread"]).toBeUndefined();
    expect(byName["GpuVSyncThread"]?.percent).toBe(80);
    expect(byName["CrBrowserMain"]?.percent).toBe(12);
  });

  it("orders by occupancy, with fixed-overhead threads last", () => {
    const events = [
      named(1, 10, "CrRendererMain"),
      named(2, 20, "GpuVSyncThread"),
      named(3, 30, "DedicatedWorker thread"),
      slice(1, 10, 10),
      slice(2, 20, 80),
      slice(3, 30, 40),
    ];
    const threads = aggregateThreads(events, 100).threads;
    expect(threads.map((thread) => thread.name)).toEqual([
      "DedicatedWorker thread",
      "CrRendererMain",
      "GpuVSyncThread",
    ]);
    expect(threads.find((thread) => thread.name === "GpuVSyncThread")?.housekeeping).toBe(true);
    expect(threads.find((thread) => thread.name === "CrRendererMain")?.housekeeping).toBeUndefined();
  });

  it("hides the tracing machinery's own threads", () => {
    const events = [
      named(1, 10, "CrRendererMain"),
      named(9, 90, "PerfettoTrace"),
      named(9, 91, "Chrome_IOThread"),
      slice(1, 10, 10),
      slice(9, 90, 90),
      slice(9, 91, 90),
    ];
    const names = aggregateThreads(events, 100).threads.map((thread) => thread.name);
    expect(names).not.toContain("PerfettoTrace");
    expect(names).not.toContain("Chrome_IOThread");
  });

  it("keeps an idle main thread even when Compositor is active", () => {
    const events = [
      named(1, 10, "CrRendererMain"),
      named(1, 11, "Compositor"),
      slice(1, 11, 35, 0),
    ];
    const { threads } = aggregateThreads(events, 100, { rendererPid: 1 });
    expect(threads.map((thread) => thread.name)).toEqual(["Compositor", "CrRendererMain"]);
    expect(threads.find((thread) => thread.name === "CrRendererMain")?.percent).toBe(0);
  });

  it("clamps a share that overruns the window", () => {
    const events = [named(1, 10, "CrRendererMain"), slice(1, 10, 200)];
    expect(aggregateThreads(events, 100).threads[0]?.percent).toBe(100);
    expect(aggregateThreads(events, 100).threads[0]?.busyMs).toBe(200);
  });

  it("merges Chromium pool threads that share one name", () => {
    const events = [
      named(1, 10, "CrRendererMain"),
      ...Array.from({ length: 3 }, (_, index) => named(1, 20 + index, "ThreadPoolForegroundWorker")),
      slice(1, 10, 5),
      slice(1, 20, 10),
      slice(1, 21, 15),
      slice(1, 22, 20),
    ];
    const { threads } = aggregateThreads(events, 100);
    const pool = threads.filter((thread) => thread.name === "ThreadPoolForegroundWorker");
    expect(pool).toHaveLength(1);
    expect(pool[0]?.busyMs).toBe(45);
    expect(pool[0]?.percent).toBe(45);
  });

  it("survives an empty trace", () => {
    const result = aggregateThreads([], 500);
    expect(result.totalEvents).toBe(0);
    expect(result.threads.map((thread) => thread.name)).toEqual(["CrRendererMain"]);
  });

  it("ignores slices whose thread was never named", () => {
    const events = [slice(1, 99, 50)];
    expect(aggregateThreads(events, 100).threads.map((thread) => thread.name)).toEqual([
      "CrRendererMain",
    ]);
  });

  it("counts events for the caller's own reporting", () => {
    const events = [named(1, 10, "CrRendererMain"), slice(1, 10, 1), slice(1, 10, 1)];
    expect(aggregateThreads(events, 100).totalEvents).toBe(3);
  });
});

describe("mergeThreadWindows", () => {
  const thread = (name: string, percent: number, idleWindows?: number): ThreadOccupancy => ({
    name,
    process: classifyProcess(name),
    busyMs: percent * 3,
    percent,
    ...(idleWindows === undefined ? {} : { idleWindows }),
  });

  it("keeps a thread that just went quiet, at zero", () => {
    const merged = mergeThreadWindows(
      [thread("DedicatedWorker thread", 40)],
      [thread("CrRendererMain", 5)],
    );
    expect(merged.map((item) => item.name)).toEqual(["CrRendererMain", "DedicatedWorker thread"]);
    expect(merged.find((item) => item.name === "DedicatedWorker thread")?.percent).toBe(0);
  });

  it("drops a thread that has been idle long enough", () => {
    const merged = mergeThreadWindows(
      [thread("DedicatedWorker thread", 0, 3)],
      [thread("CrRendererMain", 5)],
      { maxIdleWindows: 3 },
    );
    expect(merged.map((item) => item.name)).toEqual(["CrRendererMain"]);
  });

  it("keeps active threads ordered by occupancy", () => {
    const merged = mergeThreadWindows(
      [],
      [thread("CrRendererMain", 5), thread("DedicatedWorker thread", 40)],
    );
    expect(merged.map((item) => item.name)).toEqual(["DedicatedWorker thread", "CrRendererMain"]);
  });

  it("re-arms the idle counter when a thread comes back", () => {
    const merged = mergeThreadWindows(
      [thread("DedicatedWorker thread", 0, 2)],
      [thread("DedicatedWorker thread", 30)],
    );
    expect(merged[0]?.idleWindows).toBe(0);
    expect(merged[0]?.percent).toBe(30);
  });
});
