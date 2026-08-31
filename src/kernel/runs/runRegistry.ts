/**
 * The run registry — every unit of slow work (a generation, an ingest probe,
 * later an OS worker) is a RunRecord whose lifecycle the KERNEL guarantees:
 *
 *   createRun → queued ─▶ running ─▶ done | failed | cancelled | interrupted
 *
 * `transition` goes through the protocol matrix (assertTransition) and emits
 * `run.statusChanged`; a terminal status also emits `run.finished` and moves
 * the record into a ring of the last RECENT_LIMIT finished runs. Plugins and
 * transports only ENRICH a run (`progress(runId, pct, note)` → throttled
 * `run.progress`). "Stalled" is not a status: it is derived at read time from
 * the last heartbeat (any transition or progress call) — no timer lives here.
 *
 * Records hold ids and strings only — never Blobs, nodes, or error class
 * instances (`error` is the plain wire shape, so a snapshot of the registry is
 * always serializable). DOM-free, store-free, like the bus and the hub.
 */
import { eventHub, type EventHub } from "../events/hub";
import { KernelError, toKernelError, type KernelErrorLike } from "../protocol/errors";
import type { EventCtx } from "../protocol/events";
import { assertTransition, isTerminal, type RunStatus } from "../protocol/status";
import { newId } from "../../utils/ids";

export type RunKind = "gen.image" | "gen.video" | "ingest.probe" | (string & {});

export interface RunRecord {
  runId: string;
  kind: RunKind;
  label: string;
  pluginId?: string;
  nodeId?: string;
  canvasId?: string;
  /** Phase 12: the open project at creation time — how run HISTORY scopes per project. */
  projectId?: string;
  commandId?: string;
  /** Phase 12: the duplicate-request fingerprint a gen run carries (see genFeature). */
  runKey?: string;
  /** Phase 11: STORED worker verdict (3 missed heartbeats) — unlike `stalled`,
   *  which is derived at read time; heartbeats resuming clear it. A flag, never
   *  a status (the reserved word went live exactly as status.ts promised). */
  unresponsive?: boolean;
  status: RunStatus;
  error?: KernelErrorLike;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  /** plugin-enriched */
  progress?: { pct?: number; note?: string };
  /** attached by the owner (the engine); undefined = not cancellable (ingest probes) */
  cancel?: () => void;
}

/** What `getRuns()` hands out: a plain copy (no function), plus the two derived flags. */
export interface RunView extends Omit<RunRecord, "cancel"> {
  cancellable: boolean;
  /** running with no heartbeat for `staleAfterMs` — yellow in the UI, NOT a status change */
  stalled: boolean;
}

export interface CreateRunInit {
  kind: RunKind;
  label: string;
  pluginId?: string;
  nodeId?: string;
  canvasId?: string;
  projectId?: string;
  commandId?: string;
  runKey?: string;
}

export interface RunRegistry {
  createRun(init: CreateRunInit): RunRecord;
  /** Legal moves only (BAD_TRANSITION otherwise). `error` may be anything thrown — it is normalized to the plain wire shape. */
  transition(runId: string, to: RunStatus, error?: unknown): void;
  /** Enrich + heartbeat. Unknown or finished runs are ignored (a transport may report after a cancel). */
  progress(runId: string, pct?: number, note?: string): void;
  getRuns(opts?: { staleAfterMs?: number }): { active: RunView[]; recent: RunView[] };
  getRun(runId: string): RunView | undefined;
  attachCancel(runId: string, cancel: () => void): void;
  /** Invoke the owner's cancel. false when the run is unknown, finished, or has no cancel. */
  cancelRun(runId: string): boolean;
  /** The newest active, cancellable run on a node (cards carry no runId until Phase 12). */
  cancelByNode(nodeId: string): RunView | undefined;
  /** Cancel every active cancellable run; returns how many were asked to stop. */
  cancelAll(): number;
  /** Phase 11: set/clear the stored unresponsive flag on an ACTIVE run (the
   *  worker supervisor's verdict). Unknown or finished runs are ignored. */
  setUnresponsive(runId: string, flag: boolean): void;
  /** Tests only. */
  reset(): void;
}

export const RECENT_LIMIT = 100;
export const STALE_AFTER_MS = 120_000;

/** The correlation ctx a run stamps on its events and narration. */
export function runCtx(r: Pick<RunRecord, "runId" | "nodeId" | "canvasId" | "projectId" | "commandId" | "pluginId">): EventCtx {
  return compact({ runId: r.runId, nodeId: r.nodeId, canvasId: r.canvasId, projectId: r.projectId, commandId: r.commandId, pluginId: r.pluginId });
}

/** Drop undefined members so payloads stay tidy and toEqual-friendly. */
function compact<T extends Record<string, unknown>>(o: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out as T;
}

const progressKey = (runId: string) => `run.progress:${runId}`;

export function createRunRegistry(opts: { hub?: EventHub; now?: () => number } = {}): RunRegistry {
  const hub = opts.hub ?? eventHub;
  const now = opts.now ?? (() => Date.now());
  const active = new Map<string, RunRecord>();
  const recent: RunRecord[] = []; // oldest first; read newest first
  const beats = new Map<string, number>();

  const view = (r: RunRecord, staleAfterMs: number): RunView => {
    const { cancel, ...plain } = r;
    const beat = beats.get(r.runId) ?? r.createdAt;
    return {
      ...structuredClone(plain),
      cancellable: typeof cancel === "function",
      stalled: r.status === "running" && now() - beat > staleAfterMs,
    };
  };

  const require = (runId: string): RunRecord => {
    const r = active.get(runId);
    if (!r) throw new KernelError("NOT_FOUND", `No active run "${runId}".`, "It may have finished already — look in getRuns().recent.");
    return r;
  };

  const reg: RunRegistry = {
    createRun(init) {
      const r: RunRecord = compact({
        runId: newId("run"),
        kind: init.kind,
        label: init.label,
        pluginId: init.pluginId,
        nodeId: init.nodeId,
        canvasId: init.canvasId,
        projectId: init.projectId,
        commandId: init.commandId,
        runKey: init.runKey,
        status: "queued" as RunStatus,
        createdAt: now(),
      }) as RunRecord;
      active.set(r.runId, r);
      beats.set(r.runId, r.createdAt);
      hub.emit("run.created", compact({ runId: r.runId, kind: r.kind, label: r.label, pluginId: r.pluginId, nodeId: r.nodeId, canvasId: r.canvasId, commandId: r.commandId }), runCtx(r));
      return r;
    },

    transition(runId, to, error) {
      const finished = recent.find((x) => x.runId === runId);
      if (finished) assertTransition(finished.status, to); // always throws: a finished run has no legal targets — BAD_TRANSITION, not NOT_FOUND
      const r = require(runId);
      assertTransition(r.status, to);
      const t = now();
      r.status = to;
      if (to === "running") r.startedAt = t;
      if (error !== undefined) r.error = toKernelError(error).toJSON();
      beats.set(runId, t);
      const ctx = runCtx(r);
      if (!isTerminal(to)) {
        hub.emit("run.statusChanged", compact({ runId, status: to, error: r.error }), ctx);
        return;
      }
      r.endedAt = t;
      delete r.cancel; // a finished run is not cancellable — and this releases the owner's AbortController (review M1)
      hub.flushThrottledKey(progressKey(runId)); // a trailing progress note must never land after run.finished (F12)
      hub.emit("run.statusChanged", compact({ runId, status: to, error: r.error }), ctx);
      active.delete(runId);
      beats.delete(runId);
      recent.push(r);
      while (recent.length > RECENT_LIMIT) recent.shift();
      const waitedMs = (r.startedAt ?? t) - r.createdAt;
      const durationMs = r.startedAt === undefined ? 0 : t - r.startedAt;
      hub.emit("run.finished", compact({ runId, kind: r.kind, status: to, waitedMs, durationMs, error: r.error }), ctx);
    },

    progress(runId, pct, note) {
      const r = active.get(runId);
      if (!r) return;
      r.progress = compact({ pct, note });
      beats.set(runId, now());
      hub.emitThrottled(progressKey(runId), "run.progress", compact({ runId, pct, note }), runCtx(r));
    },

    getRuns(o) {
      const stale = o?.staleAfterMs ?? STALE_AFTER_MS;
      return {
        active: [...active.values()].map((r) => view(r, stale)),
        recent: [...recent].reverse().map((r) => view(r, stale)),
      };
    },

    getRun(runId) {
      const r = active.get(runId) ?? recent.find((x) => x.runId === runId);
      return r ? view(r, STALE_AFTER_MS) : undefined;
    },

    attachCancel(runId, cancel) {
      require(runId).cancel = cancel;
    },

    cancelRun(runId) {
      const r = active.get(runId);
      if (!r?.cancel) return false;
      r.cancel();
      return true;
    },

    cancelByNode(nodeId) {
      let hit: RunRecord | undefined;
      for (const r of active.values()) if (r.nodeId === nodeId && r.cancel) hit = r; // Map order = creation order → the last hit is the newest
      if (!hit) return undefined;
      hit.cancel!();
      return view(hit, STALE_AFTER_MS);
    },

    cancelAll() {
      let n = 0;
      for (const r of [...active.values()]) {
        if (!r.cancel) continue;
        r.cancel();
        n++;
      }
      return n;
    },

    setUnresponsive(runId, flag) {
      const r = active.get(runId);
      if (!r) return; // finished or unknown — the verdict arrived too late
      if (flag) r.unresponsive = true;
      else delete r.unresponsive; // compact stays toEqual-friendly
    },

    reset() {
      for (const id of active.keys()) hub.dropThrottledKey(progressKey(id)); // no ghost run.progress after a reset
      active.clear();
      recent.length = 0;
      beats.clear();
    },
  };
  return reg;
}

/** The app singleton. Tests build their own with createRunRegistry() when they need isolation. */
export const runRegistry: RunRegistry = createRunRegistry();

/**
 * For owners (the engine, the ingest controller): move a run but never let a
 * bookkeeping bug (a double settle, a late transport) break the real work —
 * the illegal move is logged, the generation result still flows.
 */
export function safeTransition(runId: string, to: RunStatus, error?: unknown): void {
  try {
    runRegistry.transition(runId, to, error);
  } catch (e) {
    console.warn(`[runs] ${runId} → ${to} ignored:`, e instanceof Error ? e.message : e);
  }
}
export const createRun: RunRegistry["createRun"] = (init) => runRegistry.createRun(init);
export const transition: RunRegistry["transition"] = (id, to, err) => runRegistry.transition(id, to, err);
export const progress: RunRegistry["progress"] = (id, pct, note) => runRegistry.progress(id, pct, note);
export const getRuns: RunRegistry["getRuns"] = (o) => runRegistry.getRuns(o);
export const attachCancel: RunRegistry["attachCancel"] = (id, fn) => runRegistry.attachCancel(id, fn);
export const cancelRun: RunRegistry["cancelRun"] = (id) => runRegistry.cancelRun(id);
export const setUnresponsive: RunRegistry["setUnresponsive"] = (id, flag) => runRegistry.setUnresponsive(id, flag);
