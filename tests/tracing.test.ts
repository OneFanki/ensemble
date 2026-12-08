import { describe, expect, it } from "vitest";
import {
  aggregateThreads,
  classifyProcess,
  mergeThreadWindows,
  threadLabel,
  type ThreadOccupancy,
  type TraceEvent,
} from "@core/cdp/tracing";

/** 一次 `thread_name` 元事件，Chromium 用它给线索命名。 */
function named(pid: number, tid: number, name: string): TraceEvent {
  return { name: "thread_name", pid, tid, args: { name } };
}

/** 一段完整切片，`dur` 是微秒。 */
function slice(pid: number, tid: number, durMs: number): TraceEvent {
  return { ph: "X", pid, tid, dur: durMs * 1000 };
}

/**
 * 这些断言守的是「线程占用是算出来的、不是猜出来的」。
 *
 * 数据源是 Chromium 的 trace：线程名来自 `thread_name` 元事件，占用来自
 * `ph: "X"` 切片的 `dur` 之和除以窗口。任何一步用错单位（微秒当毫秒）或
 * 除错基数（用实际耗时而不是请求窗口），面板上的百分比就会系统性偏移，
 * 而这种偏差看起来永远「像那么回事」，不会自己报错。
 */
describe("classifyProcess", () => {
  it("recognises the named main threads", () => {
    expect(classifyProcess("CrRendererMain")).toBe("renderer");
    expect(classifyProcess("CrBrowserMain")).toBe("browser");
    expect(classifyProcess("GpuVSyncThread")).toBe("gpu");
  });

  it("treats anything worker-shaped as a worker", () => {
    expect(classifyProcess("DedicatedWorker thread")).toBe("worker");
    // 用户给 worker 起名后，线程名就是那个名字。
    expect(classifyProcess("my-image-decoder")).toBe("other");
    expect(classifyProcess("SharedWorker")).toBe("worker");
  });

  it("does not count the browser's own thread pool as a page worker", () => {
    // ThreadPoolForegroundWorker 是 Chromium 的实现细节；把它算成 Worker 会让
    // 「这个页面起了几个 worker」得到假答案。
    expect(classifyProcess("ThreadPoolForegroundWorker")).toBe("other");
    expect(classifyProcess("ThreadPoolBackgroundWorker")).toBe("other");
    expect(classifyProcess("ThreadPoolServiceThread")).toBe("other");
  });
});

describe("threadLabel", () => {
  it("gives a readable label for the threads the panel shows", () => {
    expect(threadLabel("CrRendererMain")).toBe("渲染主线程");
    expect(threadLabel("DedicatedWorker thread")).toBe("Worker");
    expect(threadLabel("Compositor")).toBe("合成器");
    expect(threadLabel("Chrome_ChildIOThread")).toBe("子进程 IO");
    expect(threadLabel("ThreadPoolServiceThread")).toBe("线程池（服务）");
  });

  it("passes an unknown name through unchanged", () => {
    // 编一个可能错的中文名，比原样显示更糟。
    expect(threadLabel("my-image-decoder")).toBe("my-image-decoder");
  });
});

describe("aggregateThreads", () => {
  it("sums slice durations per thread and divides by the window", () => {
    const events = [
      named(1, 10, "CrRendererMain"),
      named(1, 11, "DedicatedWorker thread"),
      // 主线程：30ms 切片，窗口 300ms → 10%
      slice(1, 10, 30),
      // worker：150ms → 50%
      slice(1, 11, 150),
    ];
    const { threads } = aggregateThreads(events, 300);
    const byName = Object.fromEntries(threads.map((thread) => [thread.name, thread]));
    expect(byName["CrRendererMain"]?.percent).toBe(10);
    expect(byName["CrRendererMain"]?.busyMs).toBe(30);
    expect(byName["DedicatedWorker thread"]?.percent).toBe(50);
    expect(byName["DedicatedWorker thread"]?.process).toBe("worker");
  });

  it("adds up several slices on the same thread", () => {
    const events = [
      named(1, 10, "CrRendererMain"),
      slice(1, 10, 20),
      slice(1, 10, 25),
      slice(1, 10, 5),
    ];
    expect(aggregateThreads(events, 100).threads[0]?.busyMs).toBe(50);
  });

  it("orders by occupancy, with fixed-overhead threads last", () => {
    /*
     * GPU 垂直同步在空闲页面上就报 ~100%——那是真实读数，但不回答「这个页面
     * 哪里慢」。让它排在第一行，等于每次都要跳过一行噪音；但它也不能被丢掉，
     * 那样又会把「GPU 进程是不是在忙」这个问题变成无解。
     */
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
    // 观察者出现在自己的数据里，读数就没有意义了。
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

  it("keeps an idle main thread and drops idle others", () => {
    /*
     * 「主线程闲着」本身是答案——它正好是「别的线程在烧」的另一半。但一个
     * 完全不动的线程池线程列出来只是噪音。
     */
    const events = [
      named(1, 10, "CrRendererMain"),
      named(1, 11, "DedicatedWorker thread"),
      slice(1, 11, 60),
    ];
    const { threads } = aggregateThreads(events, 100);
    expect(threads.map((thread) => thread.name)).toEqual(["DedicatedWorker thread", "CrRendererMain"]);
    expect(threads.find((thread) => thread.name === "CrRendererMain")?.percent).toBe(0);
  });

  it("clamps a share that overruns the window", () => {
    // 切片可以跨窗口边界；超过 100% 的刻度在图上画不出，也会读成错误信息。
    const events = [named(1, 10, "CrRendererMain"), slice(1, 10, 200)];
    expect(aggregateThreads(events, 100).threads[0]?.percent).toBe(100);
    // 但原始忙碌毫秒仍是事实，不能被掐掉。
    expect(aggregateThreads(events, 100).threads[0]?.busyMs).toBe(200);
  });

  it("merges several threads that share one name", () => {
    /*
     * Chromium 的线程池同时有多个同名线程，各占一点点。按 tid 分行会得到
     * 八行同名条目，读者既分不出也无从比较；合并成一行才是可用信息。
     */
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
    // 仍有主线程一行，这样面板不会突然少一行又加回来。
    expect(result.threads.map((thread) => thread.name)).toEqual(["CrRendererMain"]);
  });

  it("ignores slices whose thread was never named", () => {
    // 没有名字就无法归因；编一个名字会让「哪个线程」这个问题得到假答案。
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
    // 直接删掉会让下面那一行跳上去，读起来像数据错位。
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
    // 一个 worker 干了活→闲着→又干活，不能因为之前计过闲置就提前消失。
    const merged = mergeThreadWindows(
      [thread("DedicatedWorker thread", 0, 2)],
      [thread("DedicatedWorker thread", 30)],
    );
    expect(merged[0]?.idleWindows).toBe(0);
    expect(merged[0]?.percent).toBe(30);
  });
});
