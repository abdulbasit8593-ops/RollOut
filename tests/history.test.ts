/**
 * Phase 12: durable history. The broll-kernel v5 stores, the sortable-key FIFO
 * adapter, and the history service that subscribes run.finished + the action
 * log (debounced) — including the RESTART gate: what was written before a
 * close/reopen is still there after.
 */
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createActionLog } from "../src/kernel/commands/actionLog";
import { createEventHub } from "../src/kernel/events/hub";
import { closeKernelDb, KERNEL_DB_VERSION, KERNEL_STORES } from "../src/kernel/services/kernelDb";
import { createHistory, type StoredRun } from "../src/kernel/services/history";
import { createIdbHistoryPersistence, HISTORY_CAP, historyKey, type HistoryPersistence, type RunKeyHit } from "../src/kernel/services/historyIdb";

const settle = () => new Promise<void>((r) => setTimeout(r, 0));

/** An in-memory HistoryPersistence so service tests need no IDB. */
function memPersistence() {
  const stores: Record<string, Map<string, unknown>> = { runHistory: new Map(), actionHistory: new Map() };
  const runKeys = new Map<string, RunKeyHit>();
  const p: HistoryPersistence = {
    append: async (store, ts, id, record) => void stores[store].set(historyKey(ts, id), record),
    tail: async (store, limit, match) => {
      const keys = [...stores[store].keys()].sort().reverse();
      const out: unknown[] = [];
      for (const k of keys) {
        const v = stores[store].get(k);
        if (!match || match(v)) out.push(v);
        if (out.length >= limit) break;
      }
      return out;
    },
    count: async (store) => stores[store].size,
    trim: async (store, cap) => {
      const keys = [...stores[store].keys()].sort();
      let removed = 0;
      while (keys.length - removed > cap) {
        stores[store].delete(keys[removed]);
        removed++;
      }
      return removed;
    },
    getRunKey: async (key) => runKeys.get(key),
    putRunKey: async (key, hit) => void runKeys.set(key, hit),
  };
  return { p, stores, runKeys };
}

const finished = (over: Partial<StoredRun> = {}) => ({
  runId: "r1",
  kind: "gen.image",
  label: "image 1/1",
  status: "done",
  projectId: "p1",
  createdAt: 10,
  endedAt: 20,
  cancellable: false,
  stalled: false,
  ...over,
});

function makeService(over: { debounceMs?: number } = {}) {
  const hub = createEventHub({ guardPayloads: true });
  const log = createActionLog();
  const { p, stores, runKeys } = memPersistence();
  const runs = new Map<string, ReturnType<typeof finished>>();
  const svc = createHistory({
    hub,
    getRun: (id) => runs.get(id) as never,
    actionLog: log,
    persistence: p,
    debounceMs: over.debounceMs ?? 500,
  });
  return { hub, log, svc, stores, runKeys, runs };
}

const entry = (id: string, ts: number, projectId?: string) => ({
  id,
  name: "t.cmd",
  source: "ui" as const,
  ts,
  durationMs: 1,
  ok: true,
  undo: "none" as const,
  params: {},
  ...(projectId ? { ctx: { projectId } } : {}),
});

describe("broll-kernel v5 + the history key", () => {
  it("is version 6 (the ledger rode v6) with the three Phase 12 stores, and keys sort by time regardless of digit count", () => {
    expect(KERNEL_DB_VERSION).toBe(6);
    expect(KERNEL_STORES.runHistory).toBe("runHistory");
    expect(KERNEL_STORES.actionHistory).toBe("actionHistory");
    expect(KERNEL_STORES.runKeys).toBe("runKeys");
    expect(HISTORY_CAP).toBe(2000);
    // a plain `${ts}:` key would sort "999" AFTER "1000" — the pad fixes it
    expect(historyKey(999, "a") < historyKey(1000, "a")).toBe(true);
    expect(historyKey(1000, "a") < historyKey(1000, "b")).toBe(true);
  });
});

describe("the IDB adapter", () => {
  afterEach(async () => {
    await closeKernelDb();
  });

  it("appends, tails newest-first with a filter, counts and FIFO-trims", async () => {
    const p = createIdbHistoryPersistence();
    for (let i = 1; i <= 5; i++) await p.append("runHistory", i, `r${i}`, { runId: `r${i}`, projectId: i % 2 ? "odd" : "even" });
    expect(await p.count("runHistory")).toBe(5);
    const newest = (await p.tail("runHistory", 3)) as Array<{ runId: string }>;
    expect(newest.map((r) => r.runId)).toEqual(["r5", "r4", "r3"]);
    const odds = (await p.tail("runHistory", 10, (r) => (r as { projectId: string }).projectId === "odd")) as Array<{ runId: string }>;
    expect(odds.map((r) => r.runId)).toEqual(["r5", "r3", "r1"]);
    expect(await p.trim("runHistory", 3)).toBe(2); // the two OLDEST go
    const left = (await p.tail("runHistory", 10)) as Array<{ runId: string }>;
    expect(left.map((r) => r.runId)).toEqual(["r5", "r4", "r3"]);
  });

  it("runKey hits round-trip", async () => {
    const p = createIdbHistoryPersistence();
    expect(await p.getRunKey("p1:k1")).toBeUndefined();
    await p.putRunKey("p1:k1", { nodeId: "n1", canvasId: "c1", ts: 5, count: 1 });
    expect(await p.getRunKey("p1:k1")).toMatchObject({ nodeId: "n1", count: 1 });
  });

  it("THE RESTART GATE: history written before a close/reopen is still there after", async () => {
    const p = createIdbHistoryPersistence();
    await p.append("runHistory", 42, "r42", { runId: "r42", label: "survives" });
    await closeKernelDb();
    const p2 = createIdbHistoryPersistence();
    const back = (await p2.tail("runHistory", 5)) as Array<{ runId: string; label: string }>;
    expect(back.some((r) => r.runId === "r42" && r.label === "survives")).toBe(true);
  });

  it("trims at the REAL cap: 2010 appends → exactly 10 oldest gone, newest intact", async () => {
    const p = createIdbHistoryPersistence();
    for (let i = 1; i <= HISTORY_CAP + 10; i++) await p.append("actionHistory", 100_000 + i, `e${i}`, { id: `e${i}` });
    expect(await p.trim("actionHistory", HISTORY_CAP)).toBe(10);
    expect(await p.count("actionHistory")).toBe(HISTORY_CAP);
    const newest = (await p.tail("actionHistory", 1)) as Array<{ id: string }>;
    expect(newest[0].id).toBe(`e${HISTORY_CAP + 10}`);
    const survivors = (await p.tail("actionHistory", HISTORY_CAP)) as Array<{ id: string }>;
    expect(survivors.at(-1)!.id).toBe("e11"); // e1..e10 were the oldest — gone
  }, 30000);

  it("INTEGRATION: the service over the REAL adapter — runs + actions round-trip, per project, across a reopen", async () => {
    const hub = createEventHub({ guardPayloads: true });
    const log = createActionLog();
    const runs = new Map<string, ReturnType<typeof finished>>();
    const svc = createHistory({ hub, getRun: (id) => runs.get(id) as never, actionLog: log, persistence: createIdbHistoryPersistence(), debounceMs: 1 });
    runs.set("ri1", finished({ runId: "ri1", projectId: "pA", runKey: "kA", nodeId: "nA", endedAt: 501 }));
    runs.set("ri2", finished({ runId: "ri2", projectId: "pB", endedAt: 502 }));
    hub.emit("run.finished", { runId: "ri1", kind: "gen.image", status: "done", waitedMs: 0, durationMs: 0 });
    hub.emit("run.finished", { runId: "ri2", kind: "gen.image", status: "done", waitedMs: 0, durationMs: 0 });
    // ts must sort NEWEST here: the cap test above already filled actionHistory
    // in this shared fake-idb, and the service trims the oldest past the cap
    log.append(entry("ia1", 999_999, "pA"));
    await settle();
    await new Promise((r) => setTimeout(r, 10));
    await svc.flush();
    svc.stop();
    await closeKernelDb(); // the restart
    const svc2 = createHistory({ hub: createEventHub({ guardPayloads: true }), getRun: () => undefined, actionLog: createActionLog(), persistence: createIdbHistoryPersistence(), debounceMs: 1 });
    expect((await svc2.tailRuns("pA", 10)).map((r) => r.runId)).toEqual(["ri1"]);
    expect((await svc2.tailActions("pA", 10)).map((e) => (e as { id: string }).id)).toEqual(["ia1"]);
    expect(await svc2.findRunKey("pA", "kA")).toMatchObject({ nodeId: "nA", count: 1 });
    expect(await svc2.getRunById("ri2")).toMatchObject({ projectId: "pB" });
    svc2.stop();
  }, 20000);
});

describe("the history service", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("persists a finished run WITHOUT the derived view flags, and only real records", async () => {
    const { hub, svc, stores, runs } = makeService();
    runs.set("r1", finished());
    hub.emit("run.finished", { runId: "r1", kind: "gen.image", status: "done", waitedMs: 1, durationMs: 2 });
    hub.emit("run.finished", { runId: "ghost", kind: "gen.image", status: "done", waitedMs: 1, durationMs: 2 }); // unknown run — dropped
    await settle();
    await svc.flush();
    expect(stores.runHistory.size).toBe(1);
    const stored = [...stores.runHistory.values()][0] as Record<string, unknown>;
    expect(stored).toMatchObject({ runId: "r1", status: "done", projectId: "p1" });
    expect("cancellable" in stored).toBe(false);
    expect("stalled" in stored).toBe(false);
    svc.stop();
  });

  it("the node status standard: a stored run keeps nodeIds / lane / verb, drops the live-only settles / ahead, and an empty nodeIds is left out", async () => {
    const { hub, svc, stores, runs } = makeService();
    runs.set("r1", { ...finished({ nodeIds: ["g1", "g2"], lane: "gen", verb: "Generating" }), settles: true, ahead: 0 } as ReturnType<typeof finished>);
    runs.set("r2", { ...finished({ runId: "r2", nodeIds: [] }), settles: false } as ReturnType<typeof finished>);
    hub.emit("run.finished", { runId: "r1", kind: "gen.image", status: "done", waitedMs: 1, durationMs: 2 });
    hub.emit("run.finished", { runId: "r2", kind: "gen.image", status: "done", waitedMs: 1, durationMs: 2 });
    await settle();
    await svc.flush();
    const stored = [...stores.runHistory.values()] as Record<string, unknown>[];
    const r1 = stored.find((r) => r.runId === "r1")!;
    const r2 = stored.find((r) => r.runId === "r2")!;
    expect(r1).toMatchObject({ nodeIds: ["g1", "g2"], lane: "gen", verb: "Generating" });
    for (const k of ["settles", "ahead", "cancellable", "stalled"]) expect(k in r1).toBe(false);
    expect("nodeIds" in r2).toBe(false);
    svc.stop();
  });

  it("upserts the runKeys index only for DONE runs that carry a runKey and a project", async () => {
    const { hub, svc, runKeys, runs } = makeService();
    runs.set("r1", finished({ runId: "r1", runKey: "k1", nodeId: "n1", canvasId: "c1" }));
    runs.set("r2", finished({ runId: "r2", runKey: "k1", nodeId: "n2" }));
    runs.set("r3", finished({ runId: "r3", runKey: "k2", status: "failed" }));
    runs.set("r4", finished({ runId: "r4" })); // no runKey
    for (const runId of ["r1", "r2", "r3", "r4"]) hub.emit("run.finished", { runId, kind: "gen.image", status: "done", waitedMs: 0, durationMs: 0 });
    await settle();
    await svc.flush();
    expect(await svc.findRunKey("p1", "k1")).toMatchObject({ nodeId: "n2", count: 2 }); // newest wins, count grows
    expect(await svc.findRunKey("p1", "k2")).toBeUndefined(); // failed runs never index
    expect(runKeys.size).toBe(1);
    svc.stop();
  });

  it("buffers action entries and flushes them ONCE per debounce window", async () => {
    vi.useFakeTimers();
    const { log, svc, stores } = makeService();
    log.append(entry("a1", 1, "p1"));
    log.append(entry("a2", 2, "p1"));
    log.append(entry("a3", 3, "p2"));
    expect(stores.actionHistory.size).toBe(0); // nothing yet — debounced
    await vi.advanceTimersByTimeAsync(500);
    await svc.flush();
    expect(stores.actionHistory.size).toBe(3);
    svc.stop();
  });

  it("a log clear() discards the buffer instead of re-persisting ghosts", async () => {
    vi.useFakeTimers();
    const { log, svc, stores } = makeService();
    log.append(entry("a1", 1));
    log.clear(); // e.g. factory reset — the pending entry must NOT be written later
    log.append(entry("a2", 2));
    await vi.advanceTimersByTimeAsync(500);
    await svc.flush();
    const ids = [...stores.actionHistory.values()].map((e) => (e as { id: string }).id);
    expect(ids).toEqual(["a2"]);
    svc.stop();
  });

  it("tails runs and actions per project (null = everything)", async () => {
    const { hub, svc, runs, log } = makeService({ debounceMs: 1 });
    runs.set("r1", finished({ runId: "r1", projectId: "p1", endedAt: 1 }));
    runs.set("r2", finished({ runId: "r2", projectId: "p2", endedAt: 2 }));
    hub.emit("run.finished", { runId: "r1", kind: "gen.image", status: "done", waitedMs: 0, durationMs: 0 });
    hub.emit("run.finished", { runId: "r2", kind: "gen.image", status: "done", waitedMs: 0, durationMs: 0 });
    log.append(entry("a1", 1, "p1"));
    log.append(entry("a2", 2, "p2"));
    await settle();
    await new Promise((r) => setTimeout(r, 5)); // let the 1 ms debounce fire
    await svc.flush();
    expect((await svc.tailRuns("p1", 10)).map((r) => r.runId)).toEqual(["r1"]);
    expect((await svc.tailRuns(null, 10)).map((r) => r.runId)).toEqual(["r2", "r1"]);
    expect((await svc.tailActions("p2", 10)).map((e) => (e as { id: string }).id)).toEqual(["a2"]);
    svc.stop();
  });

  it("keeps persisting past the in-memory ring cap (the log length pins at 200 — identity tracking, not length)", async () => {
    vi.useFakeTimers();
    const { log, svc, stores } = makeService();
    const TOTAL = 205; // ACTION_LOG_LIMIT (200) + 5 — a length delta would stop at 200
    for (let i = 1; i <= TOTAL; i++) log.append(entry(`a${i}`, i));
    await vi.advanceTimersByTimeAsync(500);
    await svc.flush();
    expect(stores.actionHistory.size).toBe(TOTAL);
    const ids = [...stores.actionHistory.values()].map((e) => (e as { id: string }).id);
    expect(ids).toContain("a1");
    expect(ids).toContain(`a${TOTAL}`);
    svc.stop();
  });

  it("stop() detaches: later finishes and appends persist nothing", async () => {
    const { hub, svc, stores, runs, log } = makeService({ debounceMs: 1 });
    svc.stop();
    runs.set("r1", finished());
    hub.emit("run.finished", { runId: "r1", kind: "gen.image", status: "done", waitedMs: 0, durationMs: 0 });
    log.append(entry("a1", 1));
    await settle();
    await new Promise((r) => setTimeout(r, 5));
    await svc.flush();
    expect(stores.runHistory.size).toBe(0);
    expect(stores.actionHistory.size).toBe(0);
  });
});
