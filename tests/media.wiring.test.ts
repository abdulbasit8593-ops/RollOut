/**
 * The app media scheduler (the media standard S2, step M2): mediaWiring
 * builds ONE scheduler from the browser's frame / idle callbacks, the app's
 * busy signal (an interaction, a wheel / pinch gesture, the transport clock
 * playing) and the perf hooks; the media service reports its lanes; the
 * HUD's `media q` cell reads 0/0 while idle and nothing asks for a frame
 * while the queue is empty.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMediaScheduler, PRIORITY, type JobHandler, type SchedulerStats } from "../src/kernel/media/scheduler";
import { createPlayClock, clocks, type PlayClock } from "../src/kernel/media/playClock";
import { createMediaService, describeMediaQueue, emptySchedulerStats, mediaQueueTotals, mediaService } from "../src/kernel/media/mediaService";
import { appSchedulerEnv, browserIdle, browserRaf, IDLE_FALLBACK_MS, mediaScheduler, schedulerDeps, type SchedulerEnv } from "../src/media/mediaWiring";
import { useApp } from "../src/state/appStore";
import { perf } from "../src/debug/perf";

function fakeEnv(transport: PlayClock = createPlayClock("transport")) {
  const rafs: (() => void)[] = [];
  const idles: (() => void)[] = [];
  const spans: [string, number][] = [];
  const watchers = new Set<(v: boolean) => void>();
  const state = { interacting: false, gesture: false, clock: 0, queued: 0 };
  const env: SchedulerEnv = {
    raf: (cb) => void rafs.push(cb),
    idle: (cb) => void idles.push(cb),
    now: () => state.clock,
    interacting: () => state.interacting,
    watchInteracting: (cb) => (watchers.add(cb), () => void watchers.delete(cb)),
    gestureActive: () => state.gesture,
    transport,
    span: (label, ms) => void spans.push([label, ms]),
    queued: () => void state.queued++,
  };
  const setInteracting = (v: boolean) => {
    state.interacting = v;
    for (const w of [...watchers]) w(v);
  };
  return { env, rafs, idles, spans, watchers, state, setInteracting, transport };
}

const settle = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

function deferredHandler(kind: string, lane: JobHandler["lane"], holdWhileBusy: boolean) {
  const started: { key: string; resolve: (v: unknown) => void }[] = [];
  const handler: JobHandler = {
    kind,
    lane,
    holdWhileBusy,
    run: (params) => new Promise((resolve) => void started.push({ key: (params as { key: string }).key, resolve })),
  };
  return { handler, started };
}

describe("schedulerDeps: the busy signal", () => {
  it("busy = an interaction OR a gesture OR the transport playing", () => {
    const f = fakeEnv();
    const deps = schedulerDeps(f.env);
    expect(deps.isBusy()).toBe(false);
    f.state.interacting = true;
    expect(deps.isBusy()).toBe(true);
    f.state.interacting = false;
    f.state.gesture = true;
    expect(deps.isBusy()).toBe(true);
    f.state.gesture = false;
    const driver = f.transport.drive("studio", "doc-1");
    driver.play();
    expect(deps.isBusy()).toBe(true);
    driver.pause();
    expect(deps.isBusy()).toBe(false);
  });

  it("watchBusy reports an interaction ending and the transport pausing / ending — not their start — and unsubscribes both", () => {
    const f = fakeEnv();
    const deps = schedulerDeps(f.env);
    const seen: number[] = [];
    const off = deps.watchBusy!(() => void seen.push(1));
    f.setInteracting(true);
    expect(seen).toHaveLength(0);
    f.setInteracting(false);
    expect(seen).toHaveLength(1);
    const driver = f.transport.drive("studio", "doc-1");
    driver.play();
    expect(seen).toHaveLength(1);
    driver.pause();
    expect(seen).toHaveLength(2);
    driver.play();
    driver.ended();
    expect(seen).toHaveLength(3);
    off();
    expect(f.watchers.size).toBe(0);
    driver.play();
    driver.pause();
    f.setInteracting(true);
    f.setInteracting(false);
    expect(seen).toHaveLength(3);
  });

  it("a held encode job starts when the interaction ends; the scheduler listens only while it holds one", async () => {
    const f = fakeEnv();
    const s = createMediaScheduler(schedulerDeps(f.env));
    const { handler, started } = deferredHandler("enc", "encode", true);
    s.register(handler);
    expect(f.watchers.size).toBe(0);
    f.setInteracting(true);
    s.declare("card-1", [{ kind: "enc", key: "k1", params: { key: "k1" } }], PRIORITY.visible);
    expect(started).toHaveLength(0);
    expect(f.watchers.size).toBe(1); // held → watching
    f.setInteracting(false);
    expect(started.map((j) => j.key)).toEqual(["k1"]);
    expect(f.watchers.size).toBe(0); // nothing held → not watching
  });

  it("a held job stays held while the transport still plays, and starts on its pause", () => {
    const f = fakeEnv();
    const s = createMediaScheduler(schedulerDeps(f.env));
    const { handler, started } = deferredHandler("gpu", "gpu", true);
    s.register(handler);
    const driver = f.transport.drive("studio", "doc-1");
    driver.play();
    f.setInteracting(true);
    s.declare("card-1", [{ kind: "gpu", key: "g1", params: { key: "g1" } }], PRIORITY.visible);
    f.setInteracting(false); // the pan ended, but the transport still plays
    expect(started).toHaveLength(0);
    driver.pause();
    expect(started.map((j) => j.key)).toEqual(["g1"]);
  });
});

describe("schedulerDeps: idle means idle, and the perf hooks", () => {
  it("nothing declared, or only parked jobs (no handler yet): no frame and no idle slice is requested", () => {
    const f = fakeEnv();
    const s = createMediaScheduler(schedulerDeps(f.env));
    expect(f.rafs).toHaveLength(0);
    expect(f.idles).toHaveLength(0);
    s.declare("card-1", [{ kind: "picture", key: "thumb:a", params: {} }], PRIORITY.visible);
    s.declare("backfill", [{ kind: "makeThumb", key: "thumb:b", params: {} }], PRIORITY.background);
    expect(f.rafs).toHaveLength(0);
    expect(f.idles).toHaveLength(0);
    expect(s.stats().parked).toBe(2);
    expect(f.state.queued).toBe(2); // onQueued → perf.count("mediaQueued") in the app
    s.release("card-1");
    s.release("backfill");
    expect(s.stats()).toMatchObject({ parked: 0, cancelled: 2 });
    expect(mediaQueueTotals(s.stats())).toEqual({ queued: 0, running: 0 });
    expect(f.rafs).toHaveLength(0);
  });

  it("a job of 4 ms or more reports a media.<kind> span; a quicker one does not; one completion asks for ONE frame", async () => {
    const f = fakeEnv();
    const s = createMediaScheduler(schedulerDeps(f.env));
    const { handler, started } = deferredHandler("picture", "io", false);
    s.register(handler);
    s.declare("card-1", [{ kind: "picture", key: "p1", params: { key: "p1" } }, { kind: "picture", key: "p2", params: { key: "p2" } }], PRIORITY.visible);
    expect(started).toHaveLength(2);
    f.state.clock = 3;
    started[0].resolve("url-1");
    await settle();
    f.state.clock = 12;
    started[1].resolve("url-2");
    await settle();
    expect(f.spans).toEqual([["media.picture", 12]]);
    expect(f.rafs).toHaveLength(1);
    f.rafs.shift()!();
    expect(s.peek("p1")).toEqual({ ok: true, value: "url-1" });
    expect(s.stats()).toMatchObject({ done: 2, flushes: 1 });
    expect(f.rafs).toHaveLength(0);
  });

  it("a background job starts only inside the idle slice", () => {
    const f = fakeEnv();
    const s = createMediaScheduler(schedulerDeps(f.env));
    const { handler, started } = deferredHandler("makeThumb", "encode", true);
    s.register(handler);
    s.declare("backfill", [{ kind: "makeThumb", key: "t1", params: { key: "t1" } }], PRIORITY.background);
    expect(started).toHaveLength(0);
    expect(f.idles).toHaveLength(1);
    f.idles.shift()!();
    expect(started.map((j) => j.key)).toEqual(["t1"]);
  });
});

describe("the browser callbacks", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  it("fall back to timers where requestAnimationFrame / requestIdleCallback are missing", () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", undefined);
    vi.stubGlobal("requestIdleCallback", undefined);
    const calls: string[] = [];
    browserRaf(() => calls.push("raf"));
    browserIdle(() => calls.push("idle"));
    vi.advanceTimersByTime(IDLE_FALLBACK_MS - 1);
    expect(calls).toEqual(["raf"]);
    vi.advanceTimersByTime(1);
    expect(calls).toEqual(["raf", "idle"]);
  });
  it("use requestAnimationFrame and requestIdleCallback (with the 2 s deadline) when the browser has them", () => {
    const raf = vi.fn((cb: FrameRequestCallback) => (cb(16), 1));
    const ric = vi.fn((cb: () => void, _o?: { timeout: number }) => (cb(), 1));
    vi.stubGlobal("requestAnimationFrame", raf);
    vi.stubGlobal("requestIdleCallback", ric);
    const calls: string[] = [];
    browserRaf(() => calls.push("raf"));
    browserIdle(() => calls.push("idle"));
    expect(calls).toEqual(["raf", "idle"]);
    expect(ric.mock.calls[0][1]).toEqual({ timeout: 2000 });
  });
});

describe("the app singleton", () => {
  afterEach(() => {
    useApp.getState().setInteracting(false);
  });
  it("is wired into the media service; with no handler registered it reads 0/0 and holds nothing", () => {
    const s: SchedulerStats = mediaScheduler.stats();
    expect(mediaQueueTotals(s)).toEqual({ queued: 0, running: 0 });
    expect(s.parked).toBe(0);
    expect(mediaService.stats().scheduler).toEqual(s);
  });
  it("counts mediaQueued per job it creates, and a release empties it again", () => {
    const before = perf.totals().mediaQueued;
    mediaScheduler.declare("test:wiring", [{ kind: "test.none", key: "test:wiring:1", params: {} }], PRIORITY.visible);
    expect(perf.totals().mediaQueued).toBe(before + 1);
    expect(mediaQueueTotals(mediaService.stats().scheduler)).toEqual({ queued: 1, running: 0 }); // parked counts as waiting
    mediaScheduler.release("test:wiring");
    expect(mediaQueueTotals(mediaScheduler.stats())).toEqual({ queued: 0, running: 0 });
  });
  it("the live env reads useApp.interacting and the transport clock", () => {
    const deps = schedulerDeps(appSchedulerEnv);
    expect(deps.isBusy()).toBe(false);
    const seen: boolean[] = [];
    const off = appSchedulerEnv.watchInteracting((v) => void seen.push(v));
    useApp.getState().setInteracting(true);
    expect(deps.isBusy()).toBe(true);
    useApp.getState().setInteracting(false);
    expect(seen).toEqual([true, false]);
    off();
    const driver = clocks.transport.drive("test:wiring", "doc-x");
    driver.play();
    expect(deps.isBusy()).toBe(true);
    driver.release();
    expect(deps.isBusy()).toBe(false);
  });
});

describe("the service's queue numbers", () => {
  it("an unwired service reports an empty queue; a wired one reports its scheduler", () => {
    expect(createMediaService().stats().scheduler).toEqual(emptySchedulerStats());
    const f = fakeEnv();
    const s = createMediaScheduler(schedulerDeps(f.env));
    s.declare("x", [{ kind: "none", key: "k", params: {} }], PRIORITY.near);
    const svc = createMediaService({ scheduler: s });
    expect(svc.stats().scheduler.parked).toBe(1);
  });
  it("totals and the per-lane line (the HUD's media q and its tooltip)", () => {
    const st = emptySchedulerStats();
    st.queued.io = 3;
    st.queued.encode = 1;
    st.running.io = 6;
    st.running.gpu = 1;
    st.parked = 2;
    expect(mediaQueueTotals(st)).toEqual({ queued: 6, running: 7 });
    expect(describeMediaQueue(st)).toBe("io 3/6 · encode 1/0 · gpu 0/1 · decode 0/0 · worker 0/0 · parked 2 · done 0 · failed 0 · cancelled 0");
  });
});
