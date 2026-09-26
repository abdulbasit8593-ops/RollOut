/**
 * The media scheduler (the media standard R3, step L2): priorities, lane
 * limits, one job per key, cancellation, busy holds, idle-only background
 * work, ONE flush per frame and no frame requested while idle — all with
 * fake raf / idle / busy and hand-resolved jobs.
 */
import { describe, expect, it } from "vitest";
import {
  createMediaScheduler,
  LANE_LIMITS,
  PRIORITY,
  type JobCtx,
  type JobHandler,
  type JobResult,
  type Lane,
  type SchedulerDeps,
} from "../src/kernel/media/scheduler";

interface Started {
  key: string;
  ctx: JobCtx;
  resolve(v: unknown): void;
  reject(e: unknown): void;
}

function harness(opts: { busy?: boolean; watch?: boolean } = {}) {
  const rafs: (() => void)[] = [];
  const idles: (() => void)[] = [];
  const spans: [string, number][] = [];
  let busy = opts.busy ?? false;
  const busyWatchers = new Set<() => void>();
  let clock = 0;
  let queuedCount = 0;
  const deps: SchedulerDeps = {
    raf: (cb) => void rafs.push(cb),
    idle: (cb) => void idles.push(cb),
    isBusy: () => busy,
    now: () => clock,
    onSpan: (label, ms) => void spans.push([label, ms]),
    onQueued: () => void queuedCount++,
  };
  if (opts.watch !== false) deps.watchBusy = (cb) => (busyWatchers.add(cb), () => void busyWatchers.delete(cb));
  const s = createMediaScheduler(deps);
  const started: Started[] = [];
  const handler = (kind: string, lane: Lane, holdWhileBusy: boolean, run?: JobHandler["run"]): JobHandler => ({
    kind,
    lane,
    holdWhileBusy,
    run:
      run ??
      ((params, ctx) =>
        new Promise((resolve, reject) => {
          started.push({ key: (params as { key: string }).key, ctx, resolve, reject });
        })),
  });
  const spec = (kind: string, key: string) => ({ kind, key, params: { key } });
  const tick = async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  };
  const runFrame = () => {
    const cbs = rafs.splice(0);
    for (const cb of cbs) cb();
    return cbs.length;
  };
  const runIdle = () => {
    const cbs = idles.splice(0);
    for (const cb of cbs) cb();
    return cbs.length;
  };
  return {
    s,
    started,
    handler,
    spec,
    tick,
    runFrame,
    runIdle,
    rafs,
    idles,
    spans,
    busyWatchers,
    setBusy(b: boolean) {
      busy = b;
      if (!b) for (const cb of [...busyWatchers]) cb();
    },
    advance(ms: number) {
      clock += ms;
    },
    queued: () => queuedCount,
    find: (key: string) => started.find((x) => x.key === key)!,
  };
}

describe("order", () => {
  it("(a) interactive < visible < near < background; FIFO inside one priority", async () => {
    const h = harness();
    h.s.register(h.handler("k", "gpu", false)); // gpu: 1 at a time, so the start order IS the queue order
    h.s.declare("bg", [h.spec("k", "bg1")], PRIORITY.background);
    h.s.declare("near", [h.spec("k", "near1")], PRIORITY.near);
    h.s.declare("vis", [h.spec("k", "vis1"), h.spec("k", "vis2")], PRIORITY.visible);
    h.s.declare("int", [h.spec("k", "int1")], PRIORITY.interactive);
    // the first declare started at once (the lane was free); the rest wait by priority
    expect(h.started.map((x) => x.key)).toEqual(["near1"]);
    const order: string[] = [];
    for (let i = 0; i < 4; i++) {
      const last = h.started[h.started.length - 1];
      last.resolve(1);
      await h.tick();
      h.runIdle();
      order.push(h.started[h.started.length - 1].key);
    }
    expect(order).toEqual(["int1", "vis1", "vis2", "bg1"]);
  });

  it("a job's priority is the minimum over its owners (a visible owner lifts a background job)", async () => {
    const h = harness();
    h.s.register(h.handler("k", "gpu", false));
    h.s.declare("a", [h.spec("k", "block")], PRIORITY.interactive);
    h.s.declare("near", [h.spec("k", "n")], PRIORITY.near);
    h.s.declare("bg", [h.spec("k", "shared")], PRIORITY.background);
    h.s.declare("vis", [h.spec("k", "shared")], PRIORITY.visible);
    h.find("block").resolve(1);
    await h.tick();
    expect(h.started.map((x) => x.key)).toEqual(["block", "shared"]);
    expect(h.find("shared").ctx.priority).toBe(PRIORITY.visible);
  });

  it("reprioritize moves an owner's queued jobs", async () => {
    const h = harness();
    h.s.register(h.handler("k", "gpu", false));
    h.s.declare("x", [h.spec("k", "block")], PRIORITY.interactive);
    h.s.declare("a", [h.spec("k", "a")], PRIORITY.near);
    h.s.declare("b", [h.spec("k", "b")], PRIORITY.near);
    h.s.reprioritize("b", PRIORITY.interactive);
    h.find("block").resolve(1);
    await h.tick();
    expect(h.started.map((x) => x.key)).toEqual(["block", "b"]);
  });
});

describe("lanes", () => {
  it("(b) LANE_LIMITS: 7 io jobs → 6 running, the 7th starts when one finishes", async () => {
    const h = harness();
    h.s.register(h.handler("pic", "io", false));
    h.s.declare("o", Array.from({ length: 7 }, (_, i) => h.spec("pic", `p${i}`)), PRIORITY.visible);
    expect(LANE_LIMITS.io).toBe(6);
    expect(h.started).toHaveLength(6);
    expect(h.s.stats().running.io).toBe(6);
    expect(h.s.stats().queued.io).toBe(1);
    h.started[0].resolve("url");
    await h.tick();
    expect(h.started).toHaveLength(7);
    expect(h.s.stats().running.io).toBe(6);
  });

  it("lanes are independent: a full encode lane does not block io", () => {
    const h = harness();
    h.s.register(h.handler("enc", "encode", false));
    h.s.register(h.handler("pic", "io", false));
    h.s.declare("o", [h.spec("enc", "e1"), h.spec("enc", "e2"), h.spec("enc", "e3"), h.spec("pic", "p1")], PRIORITY.visible);
    expect(h.started.map((x) => x.key).sort()).toEqual(["e1", "e2", "p1"]);
    expect(h.s.stats()).toMatchObject({ running: { encode: 2, io: 1 }, queued: { encode: 1 } });
  });
});

describe("dedupe and results", () => {
  it("(c) two owners declaring one key run it once and share the result", async () => {
    const h = harness();
    h.s.register(h.handler("pic", "io", false));
    h.s.declare("card:1", [h.spec("pic", "thumb:a")], PRIORITY.visible);
    h.s.declare("card:2", [h.spec("pic", "thumb:a")], PRIORITY.near);
    expect(h.started).toHaveLength(1);
    expect(h.queued()).toBe(1);
    h.started[0].resolve("blob:url-a");
    await h.tick();
    h.runFrame();
    expect(h.s.peek("thumb:a")).toEqual({ ok: true, value: "blob:url-a" });
    // a later declare of a key with a result starts nothing
    h.s.declare("card:3", [h.spec("pic", "thumb:a")], PRIORITY.interactive);
    expect(h.started).toHaveLength(1);
    expect(h.s.stats().done).toBe(1);
  });

  it("a key completed but not yet flushed is not started again", async () => {
    const h = harness();
    h.s.register(h.handler("pic", "io", false));
    h.s.declare("a", [h.spec("pic", "k")], PRIORITY.visible);
    h.started[0].resolve(1);
    await h.tick();
    expect(h.s.peek("k")).toBeUndefined(); // peek sees only flushed results
    h.s.declare("b", [h.spec("pic", "k")], PRIORITY.visible);
    expect(h.started).toHaveLength(1);
  });

  it("a thrown error is a kept failure result with the error's code", async () => {
    const h = harness();
    h.s.register(h.handler("pic", "io", false));
    h.s.declare("a", [h.spec("pic", "bad")], PRIORITY.visible);
    h.started[0].reject(Object.assign(new Error("cannot decode"), { code: "UNDECODABLE" }));
    await h.tick();
    h.runFrame();
    expect(h.s.peek("bad")).toEqual({ ok: false, code: "UNDECODABLE", message: "cannot decode" });
    expect(h.s.stats().failed).toBe(1);
    h.s.declare("b", [h.spec("pic", "bad")], PRIORITY.visible);
    expect(h.started).toHaveLength(1);
  });

  it("a job declared before its handler registers parks, then starts on register", () => {
    const h = harness();
    h.s.declare("a", [h.spec("later", "k")], PRIORITY.visible);
    expect(h.s.stats().parked).toBe(1);
    expect(h.started).toHaveLength(0);
    const off = h.s.register(h.handler("later", "io", false));
    expect(h.started).toHaveLength(1);
    expect(h.s.stats().parked).toBe(0);
    off();
  });

  it("declare REPLACES an owner's needs: a key it no longer names is dropped", () => {
    const h = harness();
    h.s.register(h.handler("k", "gpu", false));
    h.s.declare("o", [h.spec("k", "a"), h.spec("k", "b"), h.spec("k", "c")], PRIORITY.visible);
    h.s.declare("o", [h.spec("k", "a"), h.spec("k", "c")], PRIORITY.visible);
    expect(h.s.stats().queued.gpu).toBe(1); // "a" runs, "c" waits, "b" is gone
    expect(h.s.stats().cancelled).toBe(1);
  });
});

describe("cancellation", () => {
  it("(d) release of the last owner drops a queued job and aborts a running one", async () => {
    const h = harness();
    h.s.register(h.handler("k", "gpu", false));
    h.s.declare("o", [h.spec("k", "run"), h.spec("k", "wait")], PRIORITY.visible);
    h.s.declare("other", [h.spec("k", "run")], PRIORITY.visible);
    const running = h.find("run");
    h.s.release("o");
    expect(running.ctx.signal.aborted).toBe(false); // "other" still needs it
    expect(h.s.stats().queued.gpu).toBe(0); // "wait" had one owner: dropped
    h.s.release("other");
    expect(running.ctx.signal.aborted).toBe(true);
    // its late completion is ignored: no result, no flush
    running.resolve("late");
    await h.tick();
    expect(h.rafs).toHaveLength(0);
    expect(h.s.peek("run")).toBeUndefined();
    expect(h.s.stats()).toMatchObject({ cancelled: 2, done: 0, running: { gpu: 0 } });
  });

  it("the lane slot of an aborted job frees when its run settles; a re-declare gets a fresh job", async () => {
    const h = harness();
    h.s.register(h.handler("k", "gpu", false));
    h.s.declare("o", [h.spec("k", "x")], PRIORITY.visible);
    const first = h.find("x");
    h.s.release("o");
    h.s.declare("o", [h.spec("k", "x")], PRIORITY.visible);
    expect(h.started).toHaveLength(1); // the gpu lane is still held by the aborted run
    first.reject(new DOMException("aborted", "AbortError"));
    await h.tick();
    expect(h.started).toHaveLength(2);
    h.started[1].resolve("fresh");
    await h.tick();
    h.runFrame();
    expect(h.s.peek("x")).toEqual({ ok: true, value: "fresh" });
  });
});

describe("busy holds", () => {
  it("(e) busy holds encode / gpu / decode / worker and background io, but not visible io", async () => {
    const h = harness({ busy: true });
    h.s.register(h.handler("pic", "io", false));
    h.s.register(h.handler("thumb", "encode", true));
    h.s.register(h.handler("graded", "gpu", true));
    h.s.register(h.handler("repair", "decode", true));
    h.s.register(h.handler("peaks", "worker", true));
    h.s.declare("vis", [h.spec("pic", "p-vis"), h.spec("thumb", "t"), h.spec("graded", "g"), h.spec("repair", "r"), h.spec("peaks", "w")], PRIORITY.visible);
    h.s.declare("bg", [h.spec("pic", "p-bg")], PRIORITY.background);
    h.runIdle();
    expect(h.started.map((x) => x.key)).toEqual(["p-vis"]);
    expect(h.busyWatchers.size).toBe(1);
    // the busy spell ends: everything held starts (background still waits for idle)
    h.setBusy(false);
    expect(h.started.map((x) => x.key).sort()).toEqual(["g", "p-vis", "r", "t", "w"]);
    expect(h.busyWatchers.size).toBe(0); // nothing held → no longer listening
    h.runIdle();
    expect(h.started.map((x) => x.key)).toContain("p-bg");
  });

  it("an io handler that holds is still never held at interactive / visible priority", () => {
    const h = harness({ busy: true });
    h.s.register(h.handler("readio", "io", true));
    h.s.declare("a", [h.spec("readio", "i")], PRIORITY.interactive);
    h.s.declare("b", [h.spec("readio", "v")], PRIORITY.visible);
    h.s.declare("c", [h.spec("readio", "n")], PRIORITY.near);
    expect(h.started.map((x) => x.key)).toEqual(["i", "v"]);
  });

  it("wake() re-checks held jobs when no busy watcher is wired", () => {
    const h = harness({ busy: true, watch: false });
    h.s.register(h.handler("thumb", "encode", true));
    h.s.declare("a", [h.spec("thumb", "t")], PRIORITY.near);
    expect(h.started).toHaveLength(0);
    h.setBusy(false);
    expect(h.started).toHaveLength(0);
    h.s.wake();
    expect(h.started).toHaveLength(1);
  });
});

describe("idle-only background work", () => {
  it("(f) background jobs start only inside deps.idle", () => {
    const h = harness();
    h.s.register(h.handler("thumb", "encode", true));
    h.s.declare("backfill", [h.spec("thumb", "a"), h.spec("thumb", "b"), h.spec("thumb", "c")], PRIORITY.background);
    expect(h.started).toHaveLength(0);
    expect(h.idles).toHaveLength(1);
    h.s.declare("backfill2", [h.spec("thumb", "d")], PRIORITY.background);
    expect(h.idles).toHaveLength(1); // one idle request at a time
    h.runIdle();
    expect(h.started.map((x) => x.key)).toEqual(["a", "b"]); // the encode lane's 2
  });

  it("a background job finishing outside idle asks for the next idle slice instead of starting more", async () => {
    const h = harness();
    h.s.register(h.handler("thumb", "encode", true));
    h.s.declare("backfill", ["a", "b", "c"].map((k) => h.spec("thumb", k)), PRIORITY.background);
    h.runIdle();
    h.find("a").resolve(1);
    await h.tick();
    expect(h.started).toHaveLength(2);
    expect(h.idles).toHaveLength(1);
    h.runIdle();
    expect(h.started.map((x) => x.key)).toEqual(["a", "b", "c"]);
  });
});

describe("the frame flush", () => {
  it("(g) 5 completions inside one frame → exactly ONE raf flush, each key's listener called once", async () => {
    const flushes: number[] = [];
    const h = harness();
    const s2 = createMediaScheduler({ raf: (cb) => void h.rafs.push(cb), idle: () => {}, isBusy: () => false, onFlush: (n) => void flushes.push(n) });
    s2.register(h.handler("pic", "io", false));
    const keys = ["a", "b", "c", "d", "e"];
    s2.declare("o", keys.map((k) => h.spec("pic", k)), PRIORITY.visible);
    const calls: Record<string, number> = {};
    const seen: Record<string, unknown> = {};
    for (const k of keys)
      s2.subscribe(k, () => {
        calls[k] = (calls[k] ?? 0) + 1;
        seen[k] = s2.peek(k);
      });
    for (const st of [...h.started]) st.resolve(`url-${st.key}`);
    await h.tick();
    expect(h.rafs).toHaveLength(1);
    expect(calls).toEqual({}); // listeners run ONLY inside the flush
    expect(h.runFrame()).toBe(1);
    expect(calls).toEqual({ a: 1, b: 1, c: 1, d: 1, e: 1 });
    expect(seen.c).toEqual({ ok: true, value: "url-c" });
    expect(flushes).toEqual([5]);
    expect(s2.stats().flushes).toBe(1);
  });

  it("(h) nothing completed → no raf requested (idle means idle)", async () => {
    const h = harness();
    h.s.register(h.handler("pic", "io", false));
    h.s.declare("o", [h.spec("pic", "a")], PRIORITY.visible);
    h.s.reprioritize("o", PRIORITY.interactive);
    h.s.declare("o", [h.spec("pic", "a")], PRIORITY.interactive);
    h.s.subscribe("a", () => {});
    await h.tick();
    expect(h.rafs).toHaveLength(0);
    // an empty scheduler asks for nothing at all
    const idleOnly = harness();
    idleOnly.s.declare("x", [], PRIORITY.visible);
    idleOnly.s.release("x");
    expect(idleOnly.rafs).toHaveLength(0);
    expect(idleOnly.idles).toHaveLength(0);
  });

  it("an unsubscribed listener is not called; a throwing listener does not starve the rest", async () => {
    const h = harness();
    h.s.register(h.handler("pic", "io", false));
    h.s.declare("o", [h.spec("pic", "a")], PRIORITY.visible);
    const calls: string[] = [];
    const off = h.s.subscribe("a", () => calls.push("gone"));
    h.s.subscribe("a", () => {
      throw new Error("boom");
    });
    h.s.subscribe("a", () => calls.push("kept"));
    off();
    h.started[0].resolve(1);
    await h.tick();
    const errors: unknown[] = [];
    const orig = globalThis.queueMicrotask;
    globalThis.queueMicrotask = (cb) => orig(() => {
      try {
        cb();
      } catch (e) {
        errors.push(e);
      }
    });
    try {
      h.runFrame();
      await h.tick();
    } finally {
      globalThis.queueMicrotask = orig;
    }
    expect(calls).toEqual(["kept"]);
    expect(errors).toHaveLength(1);
  });

  it("a job of 4 ms or more reports a media.<kind> span", async () => {
    const h = harness();
    h.s.register(h.handler("thumb", "encode", false));
    h.s.declare("o", [h.spec("thumb", "slow"), h.spec("thumb", "fast")], PRIORITY.visible);
    h.find("fast").resolve(1);
    await h.tick();
    h.advance(12);
    h.find("slow").resolve(1);
    await h.tick();
    expect(h.spans).toEqual([["media.thumb", 12]]);
  });
});

describe("invalidate", () => {
  it("(i) invalidate(prefix) forgets results and re-runs them for current owners", async () => {
    const h = harness();
    h.s.register(h.handler("pic", "io", false));
    h.s.declare("card", [h.spec("pic", "thumb:poster:1"), h.spec("pic", "thumb:poster:2")], PRIORITY.visible);
    for (const st of [...h.started]) st.resolve(`old-${st.key}`);
    await h.tick();
    h.runFrame();
    h.s.release("card");
    h.s.declare("card2", [h.spec("pic", "thumb:poster:1")], PRIORITY.visible);
    expect(h.started).toHaveLength(2); // results exist: nothing re-ran
    h.s.invalidate("thumb:poster:1");
    expect(h.s.peek("thumb:poster:1")).toBeUndefined();
    expect(h.s.peek("thumb:poster:2")).toEqual({ ok: true, value: "old-thumb:poster:2" }); // no current owner re-ran it, it stays
    expect(h.started.map((x) => x.key)).toEqual(["thumb:poster:1", "thumb:poster:2", "thumb:poster:1"]);
    h.started[2].resolve("new");
    await h.tick();
    h.runFrame();
    expect(h.s.peek("thumb:poster:1")).toEqual({ ok: true, value: "new" });
  });

  it("invalidate restarts a running job for the key (its old result would be the replaced picture)", async () => {
    const h = harness();
    h.s.register(h.handler("pic", "io", false));
    h.s.declare("card", [h.spec("pic", "thumb:k")], PRIORITY.visible);
    const old = h.started[0];
    h.s.invalidate("thumb:k");
    expect(old.ctx.signal.aborted).toBe(true);
    expect(h.started).toHaveLength(2);
    old.resolve("stale");
    h.started[1].resolve("fresh");
    await h.tick();
    h.runFrame();
    expect(h.s.peek("thumb:k")).toEqual({ ok: true, value: "fresh" });
  });
});

describe("ctx.need", () => {
  it("(j) resolves a dependent job, which inherits the owner", async () => {
    const h = harness();
    h.s.register(h.handler("thumb", "encode", false));
    let childResult: JobResult<unknown> | undefined;
    h.s.register(
      h.handler("pic", "io", false, async (params, ctx) => {
        childResult = await ctx.need({ kind: "thumb", key: `thumb:${(params as { key: string }).key}`, params: { key: "thumb" } });
        return childResult.ok ? `url(${String(childResult.value)})` : null;
      }),
    );
    h.s.declare("card", [h.spec("pic", "p1")], PRIORITY.visible);
    await h.tick();
    const child = h.find("thumb");
    expect(child.ctx.priority).toBe(PRIORITY.visible); // inherited
    child.resolve("bytes");
    await h.tick();
    await h.tick();
    h.runFrame();
    expect(childResult).toEqual({ ok: true, value: "bytes" });
    expect(h.s.peek("p1")).toEqual({ ok: true, value: "url(bytes)" });
    expect(h.s.peek("thumb:p1")).toEqual({ ok: true, value: "bytes" });
  });

  it("releasing the owner cancels the parent AND the dependent job", async () => {
    const h = harness();
    h.s.register(h.handler("thumb", "encode", false));
    let childResult: JobResult<unknown> | undefined;
    let parentSignal: AbortSignal | undefined;
    h.s.register(
      h.handler("pic", "io", false, async (_p, ctx) => {
        parentSignal = ctx.signal;
        childResult = await ctx.need({ kind: "thumb", key: "thumb:x", params: { key: "thumb" } });
        return null;
      }),
    );
    h.s.declare("card", [h.spec("pic", "x")], PRIORITY.visible);
    await h.tick();
    const child = h.find("thumb");
    h.s.release("card");
    expect(parentSignal?.aborted).toBe(true);
    expect(child.ctx.signal.aborted).toBe(true);
    await h.tick();
    expect(childResult).toMatchObject({ ok: false, code: "CANCELLED" });
  });

  it("a dependent key that already has a result resolves at once without a job", async () => {
    const h = harness();
    h.s.register(h.handler("thumb", "encode", false));
    h.s.declare("pre", [h.spec("thumb", "thumb:y")], PRIORITY.visible);
    h.find("thumb:y").resolve("cached");
    await h.tick();
    h.runFrame();
    let got: JobResult<unknown> | undefined;
    h.s.register(
      h.handler("pic", "io", false, async (_p, ctx) => {
        got = await ctx.need({ kind: "thumb", key: "thumb:y", params: { key: "thumb:y" } });
        return 1;
      }),
    );
    h.s.declare("card", [h.spec("pic", "y")], PRIORITY.visible);
    await h.tick();
    expect(got).toEqual({ ok: true, value: "cached" });
    expect(h.started.filter((x) => x.key === "thumb:y")).toHaveLength(1);
  });
});

describe("purity", () => {
  it("the scheduler imports no DOM, React or zustand and touches no browser global", () => {
    const src = (import.meta.glob("/src/kernel/media/scheduler.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>)["/src/kernel/media/scheduler.ts"];
    expect(src).toBeTruthy();
    const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(code).not.toMatch(/from\s+["'](react|zustand|@tauri-apps|@xyflow)/);
    expect(code).not.toMatch(/\b(window|document|requestAnimationFrame|requestIdleCallback|performance)\b/);
  });
});
