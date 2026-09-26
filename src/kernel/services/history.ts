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
 *   A log clear() discards the PENDING buffer; the factory reset additionally
 *   flushes-then-stops this service before deleting the database (the reset
 *   command's own success entry lands AFTER its handler's clear — only the
 *   stop keeps it from re-creating the database as a ghost).
 *
 * Kernel file: everything app-shaped (the projectId, the persistence) arrives
 * injected or on the records themselves — no store imports here.
 */
import type { EventHub } from "../events/hub";
import { HISTORY_CAP, type HistoryPersistence, type RunKeyHit } from "./historyIdb";

/** A finished run at rest: the RunRecord shape minus `cancel` (functions),
 *  minus the view-only `cancellable`/`stalled`/`ahead` (derived, meaningless at
 *  rest) and minus `settles` (a live contract with the owner). An IDB VALUE,
 *  not an index — new optional fields need no database version. */
export interface StoredRun {
  runId: string;
  kind: string;
  label: string;
  status: string;
  pluginId?: string;
  nodeId?: string;
  /** the node status standard: every card the run drove (absent on older rows and on runs about no card) */
  nodeIds?: string[];
  canvasId?: string;
  /** the queue it waited in ("gen", "ingest", `worker:<id>`) */
  lane?: string;
  /** the running word it showed ("Generating", "Transcribing") */
  verb?: string;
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
  getRun(runId: string): (StoredRun & { cancellable?: boolean; stalled?: boolean; ahead?: number; settles?: boolean }) | undefined;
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
    const { cancellable: _c, stalled: _s, ahead: _a, settles: _st, nodeIds, ...rest } = v;
    const rec: StoredRun = nodeIds && nodeIds.length > 0 ? { ...rest, nodeIds } : rest;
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
  // Tracked by IDENTITY, not length: the in-memory log is a RING (cap 200) —
  // once full its length never grows, so a length delta would silently stop
  // persisting after the 200th command of a session (review round M).
  let lastId: string | null = (deps.actionLog.entries() as readonly ActionEntryLike[]).at(-1)?.id ?? null;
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
    if (list.length === 0) {
      // clear() (factory reset): the pending buffer would re-persist ghosts
      lastId = null;
      buffer = [];
      if (timer) clearTimeout(timer);
      timer = null;
      return;
    }
    // -1 (lastId rotated out of the ring, or a clear+refill) = take the window
    const at = lastId === null ? -1 : list.findIndex((e) => e.id === lastId);
    buffer.push(...list.slice(at + 1));
    lastId = list[list.length - 1].id;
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
