/**
 * Phase 11 (review): startWorkerBridge — the seed decision tree (disabled /
 * live / hollow-starting / dead / unavailable-with-reason), the tee that
 * replays pre-listen events into the client, the one-error-line-per-crash
 * narration, and the hub projection agreeing with the workers store. The
 * Tauri modules are mocked (the workerClient.test pattern); everything else
 * in the chain is real: workerBridge (with its zod gate), the client, the
 * store, the hub.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listen: vi.fn(),
  invoke: vi.fn(),
  term: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("../src/platform/platform", async (importOriginal) => ({ ...(await importOriginal<object>()), isTauri: true }));
vi.mock("../src/plugins/terminal/store", () => ({ term: mocks.term, log: vi.fn() }));

type Boot = {
  wiring: typeof import("../src/worker/wiring");
  store: typeof import("../src/worker/workersStore");
  hubStates: string[];
  emitRaw: (payload: unknown) => void;
};

const row = (over: Record<string, unknown> = {}) => ({
  workerId: "media-worker",
  pid: 7,
  state: "running",
  restarts: 0,
  kinds: ["hashFile", "probeMeta"],
  version: "0.1.0",
  uptimeMs: 5,
  reason: "",
  ...over,
});

/** Fresh module registry per scenario (the wiring has a `started` latch). */
async function boot(info: unknown): Promise<Boot> {
  vi.resetModules();
  Object.values(mocks.term).forEach((f) => f.mockReset());
  let eventCb: ((e: { payload: unknown }) => void) | null = null;
  mocks.listen.mockReset().mockImplementation((name: string, cb: (e: { payload: unknown }) => void) => {
    if (name === "worker://event") eventCb = cb;
    return Promise.resolve(vi.fn());
  });
  mocks.invoke.mockReset().mockImplementation(async (cmd: string) => {
    if (cmd === "get_worker_info") {
      if (info instanceof Error) throw info;
      return info;
    }
    return undefined;
  });
  const hub = await import("../src/kernel/events/hub");
  const hubStates: string[] = [];
  hub.eventHub.on("worker.statusChanged", (e) => hubStates.push((e.payload as { state: string }).state));
  const wiring = await import("../src/worker/wiring");
  const store = await import("../src/worker/workersStore");
  await wiring.startWorkerBridge();
  return { wiring, store, hubStates, emitRaw: (payload) => eventCb?.({ payload }) };
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0)); // hub delivery is a microtask

describe("the worker bridge wiring", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("running:false seeds the honest DISABLED story (BCV_WORKER_DISABLE only)", async () => {
    const b = await boot({ running: false, workers: [] });
    expect(b.store.workersDisabled()).toBe(true);
    expect(b.wiring.getWorkerClient()?.state()).toBe("unavailable");
    expect(mocks.term.info).toHaveBeenCalledWith("worker", expect.stringContaining("BCV_WORKER_DISABLE"));
    await tick();
    expect(b.hubStates).toContain("unavailable");
  });

  it("a live row becomes a synthetic hello — the client is available immediately", async () => {
    const b = await boot({ running: true, workers: [row()] });
    expect(b.wiring.getWorkerClient()?.available()).toBe(true);
    expect(mocks.term.debug).toHaveBeenCalledWith("worker", expect.stringContaining("v0.1.0"));
    await tick();
    expect(b.hubStates).toContain("running");
  });

  it("a HOLLOW row (spawned, no hello yet) injects nothing — the real hello arrives", async () => {
    const b = await boot({ running: true, workers: [row({ state: "starting", version: "", kinds: [] })] });
    expect(b.wiring.getWorkerClient()?.available()).toBe(false);
    expect(b.wiring.getWorkerClient()?.state()).toBe("starting");
    expect(mocks.term.debug).not.toHaveBeenCalled(); // no hollow "v answers:" line
  });

  it("a dead row seeds dead; an unavailable row seeds THE SUPERVISOR'S reason", async () => {
    const dead = await boot({ running: true, workers: [row({ state: "dead" })] });
    expect(dead.wiring.getWorkerClient()?.state()).toBe("dead");
    const gone = await boot({ running: true, workers: [row({ state: "unavailable", pid: 0, version: "", reason: "no media-worker binary found — run scripts/build-worker.mjs" })] });
    expect(gone.wiring.getWorkerClient()?.state()).toBe("unavailable");
    expect(mocks.term.info).toHaveBeenCalledWith("worker", expect.stringContaining("run scripts/build-worker.mjs"));
    expect(gone.store.workersDisabled()).toBe(false); // unavailable ≠ disabled
  });

  it("get_worker_info failing records unavailable instead of hanging the story", async () => {
    const b = await boot(new Error("ipc down"));
    expect(b.store.workerRows()[0]?.state).toBe("unavailable");
    await tick();
    expect(b.hubStates).toContain("unavailable");
  });

  it("a crash narrates ONE error line with the stderr tail; the hub projection matches the store", async () => {
    const b = await boot({ running: true, workers: [row()] });
    b.emitRaw({ type: "crashed", workerId: "media-worker", code: 9, stderrTail: "thread panicked", willRestart: true, restarts: 1 });
    expect(mocks.term.error).toHaveBeenCalledTimes(1);
    expect(mocks.term.error).toHaveBeenCalledWith("worker", expect.stringContaining("restarting"), "thread panicked");
    expect(b.store.workerRows()[0].state).toBe("crashed");
    // a Kill from Processes is a restart button: ONE warn line that says killed, never a crash error (2026-10-11)
    b.emitRaw({ type: "crashed", workerId: "media-worker", code: null, stderrTail: "", willRestart: true, restarts: 2, manual: true });
    expect(mocks.term.error).toHaveBeenCalledTimes(1);
    expect(mocks.term.warn).toHaveBeenCalledWith("worker", expect.stringContaining("was killed"), undefined);
    // the FINAL crash projects "dead" on the hub — the store says the same
    b.emitRaw({ type: "crashed", workerId: "media-worker", code: 9, stderrTail: "", willRestart: false, restarts: 4 });
    expect(b.store.workerRows()[0].state).toBe("dead");
    await tick();
    expect(b.hubStates.filter((s) => s === "dead")).toHaveLength(1);
    expect(b.hubStates).toContain("crashed");
  });

  it("spawned projects 'starting' on the hub (kinds/version unknown until hello)", async () => {
    const b = await boot({ running: true, workers: [] });
    b.emitRaw({ type: "spawned", workerId: "media-worker", pid: 12, restarts: 0 });
    expect(b.store.workerRows()[0].state).toBe("starting");
    await tick();
    expect(b.hubStates).toContain("starting");
  });

  it("an off-protocol payload is dropped by the zod gate before the client sees it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const b = await boot({ running: true, workers: [] });
    b.emitRaw({ type: "crashed", workerId: "media-worker", stderr_tail: "renamed!", willRestart: true, restarts: 1, code: 1 });
    expect(b.store.workerRows()).toHaveLength(0);
    expect(mocks.term.error).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  });
});
