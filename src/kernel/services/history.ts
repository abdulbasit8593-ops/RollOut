/**
 * Phase 12: the history service — what makes "the action log, run history"
 * survive a restart (the factory-reset description promised it; now it's true).
 *
 * Two subscriptions, one write queue:
 * - `run.finished` on the hub → read the FULL record via the injected getRun
 *   (the event payload is deliberately thin), strip the derived view flags,
 *   persist it — and when a DONE gen run carries a runKey, upsert the
 *   `${projectId}:${runKey}` duplicate index (count grows, newest card wins).
 * - the action log → entries buffer and flush ONCE per debounce window
 *   (autosave's 500 ms precedent) so dispatch's hot path never waits on IDB.
 *   A log clear() (factory reset) discards the buffer — ghosts are never
 *   re-persisted.
 *
 * Kernel file: everything app-shaped (the projectId, the persistence) arrives
 * injected or on the records themselves — no store imports here.
 */
import type { EventHub } from "../events/hub";
import { HISTORY_CAP, type HistoryPersistence, type RunKeyHit } from "./historyIdb";

/** A finished run at rest: the RunRecord shape minus `cancel` (functions) and
 *  minus the view-only `cancellable`/`stalled` (derived, meaningless at rest). */
export interface StoredRun {
  runId: string;
  kind: string;
  label: string;
  status: string;
  pluginId?: string;
  nodeId?: string;
  canvasId?: string;
  projectId?: string;
  commandId?: string;
  runKey?: string;
  error?: unknown;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  progress?: unknown;
}

interface ActionEntryLike {
  id: string;
  ts: number;
  ctx?: { projectId?: string };
}

export interface HistoryService {
  tailRuns(projectId: string | null, limit?: number): Promise<StoredRun[]>;
  tailActions(projectId: string | null, limit?: number): Promise<unknown[]>;
  /** Walks the tail (bounded by the cap) — for run.show on a reloaded card. */
  getRunById(runId: string): Promise<StoredRun | undefined>;
  findRunKey(projectId: string, runKey: string): Promise<RunKeyHit | undefined>;
  /** Awaits every write enqueued so far (tests, and the reset path). */
  flush(): Promise<void>;
  stop(): void;
}

export function createHistory(deps: {
  hub: Pick<EventHub, "on">;
  getRun(runId: string): (StoredRun & { cancellable?: boolean; stalled?: boolean }) | undefined;
  actionLog: { subscribe(fn: () => void): () => void; entries(): readonly unknown[] };
  persistence: HistoryPersistence;
  debounceMs?: number;
  cap?: number;
}): HistoryService {
  const { persistence } = deps;
  const debounceMs = deps.debounceMs ?? 500;
  const cap = deps.cap ?? HISTORY_CAP;
  let stopped = false;

  // One serialized write queue: appends, index upserts and trims never
  // interleave, and flush() is simply "await the chain".
  let chain: Promise<void> = Promise.resolve();
  const enqueue = (fn: () => Promise<void>): void => {
    chain = chain.then(fn).catch((e) => {
      // History must never break the app — a failed write is a console note.
      console.warn("[history] write failed:", e instanceof Error ? e.message : e);
    });
  };

  const offFinished = deps.hub.on("run.finished", (e) => {
    if (stopped) return;
    const runId = (e.payload as { runId?: string }).runId;
    if (!runId) return;
    const v = deps.getRun(runId);
    if (!v) return; // already rotated out of the ring — nothing trustworthy to store
    const { cancellable: _c, stalled: _s, ...rec } = v;
    enqueue(async () => {
      await persistence.append("runHistory", rec.endedAt ?? Date.now(), rec.runId, rec);
      await persistence.trim("runHistory", cap);
      if (rec.status === "done" && rec.runKey && rec.projectId) {
        const key = `${rec.projectId}:${rec.runKey}`;
        const prev = await persistence.getRunKey(key);
        await persistence.putRunKey(key, {
          nodeId: rec.nodeId,
          canvasId: rec.canvasId,
          ts: rec.endedAt ?? Date.now(),
          count: (prev?.count ?? 0) + 1,
        });
      }
    });
  });

  // ---- the action log: buffered + debounced ----
  let seen = deps.actionLog.entries().length;
  let buffer: ActionEntryLike[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flushBuffer = (): void => {
    timer = null;
    if (buffer.length === 0) return;
    const batch = buffer;
    buffer = [];
    enqueue(async () => {
      for (const e of batch) await persistence.append("actionHistory", e.ts, e.id, e);
      await persistence.trim("actionHistory", cap);
    });
  };

  const offLog = deps.actionLog.subscribe(() => {
    if (stopped) return;
    const list = deps.actionLog.entries() as readonly ActionEntryLike[];
    if (list.length < seen) {
      // clear() (factory reset): the pending buffer would re-persist ghosts
      seen = list.length;
      buffer = [];
      if (timer) clearTimeout(timer);
      timer = null;
      return;
    }
    buffer.push(...list.slice(seen));
    seen = list.length;
    if (!timer) timer = setTimeout(flushBuffer, debounceMs);
  });

  const projectMatch = (projectId: string | null) => (r: unknown): boolean => {
    if (projectId === null) return true;
    const rec = r as { projectId?: string; ctx?: { projectId?: string } };
    return rec.projectId === projectId || rec.ctx?.projectId === projectId;
  };

  return {
    tailRuns: async (projectId, limit = 50) => (await persistence.tail("runHistory", limit, projectMatch(projectId))) as StoredRun[],
    tailActions: (projectId, limit = 50) => persistence.tail("actionHistory", limit, projectMatch(projectId)),
    getRunById: async (runId) => {
      const hits = (await persistence.tail("runHistory", 1, (r) => (r as StoredRun).runId === runId)) as StoredRun[];
      return hits[0];
    },
    findRunKey: (projectId, runKey) => persistence.getRunKey(`${projectId}:${runKey}`),
    flush: async () => {
      if (timer) {
        clearTimeout(timer);
        flushBuffer();
      }
      await chain;
    },
    stop: () => {
      stopped = true;
      offFinished();
      offLog();
      if (timer) clearTimeout(timer);
      timer = null;
      buffer = [];
    },
  };
}
