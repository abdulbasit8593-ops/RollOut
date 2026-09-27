/**
 * The save scheduler (rebuild step C5, data plane R4) on a fake clock, fake idle slices and a fake busy
 * signal: when a save runs, that it never runs mid-gesture, that it is bounded, and that nothing is
 * scheduled when nothing changed.
 */
import { describe, expect, it } from "vitest";
import { BUSY_RETRY_MS, IDLE_TIMEOUT_MS, MAX_WAIT_MS, QUIET_MS, VIEWPORT_MS, createSaveScheduler, type SaveScheduler } from "../src/state/saveScheduler";

interface Task {
  at: number;
  fn: () => void;
  kind: "timer" | "idle";
  id: number;
}

/** a deterministic world: a clock, timers, idle slices (they run IDLE_LAG ms after being asked), a busy flag */
function world(opts: { idleLag?: number; saveMs?: number; failTimes?: number } = {}) {
  let now = 0;
  let seq = 0;
  let tasks: Task[] = [];
  let busy = false;
  const busyWatchers = new Set<() => void>();
  const saves: number[] = [];
  const errors: unknown[] = [];
  let failures = opts.failTimes ?? 0;
  let idleAsks = 0;
  const idleLag = opts.idleLag ?? 5;
  const saveMs = opts.saveMs ?? 0;
  let running = 0;
  let mostRunning = 0;

  const add = (fn: () => void, ms: number, kind: Task["kind"]): Task => {
    const t = { at: now + ms, fn, kind, id: ++seq };
    tasks.push(t);
    return t;
  };
  const remove = (h: unknown): void => {
    tasks = tasks.filter((t) => t !== h);
  };

  const sched: SaveScheduler = createSaveScheduler({
    now: () => now,
    setTimer: (fn, ms) => add(fn, ms, "timer"),
    clearTimer: remove,
    requestIdle: (fn, timeoutMs) => {
      idleAsks++;
      expect(timeoutMs).toBe(IDLE_TIMEOUT_MS);
      return add(fn, Math.min(idleLag, timeoutMs), "idle");
    },
    cancelIdle: remove,
    isBusy: () => busy,
    onBusyEnd: (fn) => {
      busyWatchers.add(fn);
      return () => busyWatchers.delete(fn);
    },
    save: async () => {
      saves.push(now);
      running++;
      mostRunning = Math.max(mostRunning, running);
      try {
        if (saveMs > 0) await new Promise<void>((r) => add(r, saveMs, "timer"));
        if (failures > 0) {
          failures--;
          throw new Error("disk full");
        }
      } finally {
        running--;
      }
    },
    onError: (err) => errors.push(err),
  });

  const flushMicro = async (): Promise<void> => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };

  /** advance the clock to `until`, running every task that comes due, in order */
  async function advance(ms: number): Promise<void> {
    const until = now + ms;
    for (;;) {
      await flushMicro();
      tasks.sort((a, b) => a.at - b.at || a.id - b.id);
      const next = tasks[0];
      if (!next || next.at > until) break;
      tasks.shift();
      now = Math.max(now, next.at);
      next.fn();
    }
    now = until;
    await flushMicro();
  }

  return {
    sched,
    saves,
    errors,
    advance,
    get now() {
      return now;
    },
    get pendingTasks() {
      return tasks.length;
    },
    get busyWatchers() {
      return busyWatchers.size;
    },
    get idleAsks() {
      return idleAsks;
    },
    setBusy(v: boolean) {
      const was = busy;
      busy = v;
      if (was && !v) for (const w of [...busyWatchers]) w();
    },
    /** the busy watchers fire while isBusy() still reads true (one busy source ended, another is on) */
    fireBusyEndWhileBusy() {
      for (const w of [...busyWatchers]) w();
    },
    get mostRunning() {
      return mostRunning;
    },
  };
}

describe("the save scheduler (C5): quiet, bounded, idle, gesture-safe", () => {
  it("a change is saved QUIET_MS after the LAST change, inside an idle slice", async () => {
    const w = world();
    w.sched.contentChanged();
    await w.advance(1000);
    w.sched.contentChanged(); // pushes the quiet period
    await w.advance(QUIET_MS - 1);
    expect(w.saves).toEqual([]);
    await w.advance(1);
    expect(w.saves).toEqual([]); // due: an idle slice was asked, not a save
    expect(w.idleAsks).toBe(1);
    await w.advance(5);
    expect(w.saves).toEqual([1000 + QUIET_MS + 5]);
    expect(w.sched.pending()).toEqual({ dueAt: null, firstDirtyAt: null, saving: false, waitingForBusy: false });
    expect(w.pendingTasks).toBe(0);
  });

  it("changes every 200 ms for 30 s still save by MAX_WAIT_MS, and keep saving every MAX_WAIT_MS", async () => {
    const w = world();
    for (let t = 0; t < 30_000; t += 200) {
      w.sched.contentChanged();
      await w.advance(200);
    }
    expect(w.saves.length).toBeGreaterThanOrEqual(2);
    expect(w.saves[0]).toBeLessThanOrEqual(MAX_WAIT_MS + 10);
    for (let i = 1; i < w.saves.length; i++) expect(w.saves[i] - w.saves[i - 1]).toBeLessThanOrEqual(MAX_WAIT_MS + 210);
  });

  it("busy defers the save past MAX_WAIT_MS until the gesture ends + BUSY_RETRY_MS — never mid-gesture", async () => {
    const w = world();
    w.sched.contentChanged(); // a change, then a 12 s continuous pan
    w.setBusy(true);
    for (let t = 0; t < 12_000; t += 100) {
      await w.advance(100);
      if (t % 1000 === 0) w.sched.contentChanged(); // progress patches keep coming during the pan
    }
    expect(w.saves).toEqual([]);
    expect(w.sched.pending().waitingForBusy).toBe(true);
    w.setBusy(false);
    const ended = w.now;
    await w.advance(BUSY_RETRY_MS - 1);
    expect(w.saves).toEqual([]);
    await w.advance(20);
    expect(w.saves).toEqual([ended + BUSY_RETRY_MS + 5]);
  });

  it("a gesture that starts between the due time and the idle slice still defers the save", async () => {
    const w = world({ idleLag: 100 });
    w.sched.contentChanged();
    await w.advance(QUIET_MS + 10); // the idle slice was asked
    w.setBusy(true);
    await w.advance(500);
    expect(w.saves).toEqual([]);
    w.setBusy(false);
    await w.advance(BUSY_RETRY_MS + 100);
    expect(w.saves).toHaveLength(1);
  });

  it("a busy end while another source is still busy keeps waiting", async () => {
    const w = world();
    w.sched.contentChanged();
    w.setBusy(true);
    await w.advance(QUIET_MS + 10);
    w.fireBusyEndWhileBusy(); // e.g. the drag ended but the canvas is still opening
    await w.advance(1000);
    expect(w.saves).toEqual([]);
    expect(w.busyWatchers).toBe(1);
    w.setBusy(false);
    await w.advance(BUSY_RETRY_MS + 10);
    expect(w.saves).toHaveLength(1);
    expect(w.busyWatchers).toBe(0);
  });

  it("a viewport-only change saves VIEWPORT_MS after the LAST move (short gestures with pauses never save); a content save carries it", async () => {
    const w = world();
    // a zoom sweep: a move every 600 ms for 20 s (each gesture's end writes the view), idle in between
    for (let t = 0; t < 20_000; t += 600) {
      w.sched.viewportChanged();
      await w.advance(600);
    }
    expect(w.saves).toEqual([]);
    const last = w.now - 600;
    await w.advance(VIEWPORT_MS);
    expect(w.saves).toEqual([last + VIEWPORT_MS + 5]);

    const w2 = world();
    w2.sched.contentChanged();
    w2.sched.viewportChanged();
    await w2.advance(QUIET_MS + 10);
    expect(w2.saves).toHaveLength(1);
    await w2.advance(VIEWPORT_MS * 2);
    expect(w2.saves).toHaveLength(1); // the view rode the content save
  });

  it("a content change after an armed view save brings the save forward", async () => {
    const w = world();
    w.sched.viewportChanged();
    await w.advance(100);
    w.sched.contentChanged();
    await w.advance(QUIET_MS + 10);
    expect(w.saves).toEqual([100 + QUIET_MS + 5]);
  });

  it("flush() saves at once even while busy, and nothing is left armed", async () => {
    const w = world();
    w.sched.contentChanged();
    w.setBusy(true);
    await w.sched.flush();
    expect(w.saves).toEqual([0]);
    expect(w.pendingTasks).toBe(0);
    expect(w.sched.pending()).toEqual({ dueAt: null, firstDirtyAt: null, saving: false, waitingForBusy: false });
    // with nothing owed it still asks the writer (the writer compares with the last save and writes nothing)
    await w.sched.flush();
    expect(w.saves).toEqual([0, 0]);
  });

  it("one save at a time: a flush during a save waits for it; a change during a save re-arms after it", async () => {
    const w = world({ saveMs: 300 });
    w.sched.contentChanged();
    await w.advance(QUIET_MS + 5 + 10); // the save started, 300 ms long
    expect(w.saves).toHaveLength(1);
    expect(w.sched.pending().saving).toBe(true);
    w.sched.contentChanged(); // the rev moved during the save
    expect(w.pendingTasks).toBe(1); // only the save's own in-flight wait: nothing armed while saving
    await w.advance(300);
    expect(w.sched.pending().saving).toBe(false);
    expect(w.sched.pending().dueAt).not.toBeNull(); // re-armed
    await w.advance(QUIET_MS + 10);
    expect(w.saves).toHaveLength(2);

    // a flush while a save runs: the flush's save starts only after it
    w.sched.contentChanged();
    await w.advance(QUIET_MS + 10); // save #3 in flight
    expect(w.saves).toHaveLength(3);
    const p = w.sched.flush();
    await w.advance(100);
    expect(w.saves).toHaveLength(3);
    await w.advance(250);
    expect(w.saves).toHaveLength(4);
    await w.advance(300);
    await p;
    expect(w.mostRunning).toBe(1);
  });

  it("with no changes nothing is ever scheduled (idle means idle)", async () => {
    const w = world();
    await w.advance(60_000);
    expect(w.pendingTasks).toBe(0);
    expect(w.busyWatchers).toBe(0);
    expect(w.idleAsks).toBe(0);
    expect(w.saves).toEqual([]);
    w.setBusy(true);
    w.setBusy(false);
    await w.advance(60_000);
    expect(w.saves).toEqual([]);
    expect(w.sched.pending().dueAt).toBeNull();
  });

  it("reset() (a canvas loaded) drops what was owed and every wait", async () => {
    const w = world();
    w.sched.contentChanged();
    w.setBusy(true);
    await w.advance(QUIET_MS + 10);
    expect(w.busyWatchers).toBe(1);
    w.sched.reset();
    expect(w.busyWatchers).toBe(0);
    expect(w.pendingTasks).toBe(0);
    w.setBusy(false);
    await w.advance(30_000);
    expect(w.saves).toEqual([]);
  });

  it("a failed save is reported and retried QUIET_MS later (never a hot loop); a failed flush rejects", async () => {
    const w = world({ failTimes: 1 });
    w.sched.contentChanged();
    await w.advance(QUIET_MS + 10);
    expect(w.saves).toHaveLength(1);
    expect(w.errors).toHaveLength(1);
    await w.advance(QUIET_MS - 100);
    expect(w.saves).toHaveLength(1);
    await w.advance(200);
    expect(w.saves).toHaveLength(2);
    expect(w.sched.pending().firstDirtyAt).toBeNull();

    const w2 = world({ failTimes: 1 });
    w2.sched.contentChanged();
    await expect(w2.sched.flush()).rejects.toThrow("disk full");
    expect(w2.sched.pending().firstDirtyAt).not.toBeNull(); // still owed
    await w2.advance(QUIET_MS + 10);
    expect(w2.saves).toHaveLength(2);
  });
});
