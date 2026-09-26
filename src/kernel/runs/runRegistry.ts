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
 * `run.progress`). "Stalled" is not a status: `getRuns` derives it at read
 * time from the last heartbeat (any transition or progress call); the per-node
 * views carry the flag `refreshStale` last computed — no timer lives here (the
 * app's stale ticker calls refreshStale while runs are active).
 *
 * The node status standard: a run names EVERY card whose live status it is
 * (`nodeIds`; a xN batch = N cards) and the canvas they live on (captured at
 * start — required whenever the run has nodes). A node has at most ONE active
 * run: a second one is refused with BUSY. `activeForNode` answers a card's
 * live run as a cached, frozen view that stays the SAME object until that
 * node's run changes (useSyncExternalStore-safe); `subscribeNode` /
 * `subscribeNodes` tell exactly the nodes whose view changed (a progress call
 * with the same rounded percent and note is silent); `ahead` is a queued run's
 * position within its lane. The registry emits `node.statusChanged
 * { recorded:false }` per node for the live moves (queued, running) and for a
 * terminal one only when the run does not settle (`settles:false`) — a
 * settling owner announces the terminal move after it wrote `lastRun`.
 *
 * Records hold ids and strings only — never Blobs, nodes, or error class
 * instances (`error` is the plain wire shape, so a snapshot of the registry is
 * always serializable). The registry never touches node data. DOM-free,
 * store-free, like the bus and the hub.
 */
import { eventHub, type EventHub } from "../events/hub";
import { KernelError, toKernelError, type KernelErrorLike } from "../protocol/errors";
import type { EventCtx, NodeStatusChangedPayload } from "../protocol/events";
import { assertTransition, isTerminal, type RunStatus } from "../protocol/status";
import { newId } from "../../utils/ids";

export type RunKind = "gen.image" | "gen.video" | "ingest.probe" | (string & {});

export interface RunRecord {
  runId: string;
  kind: RunKind;
  label: string;
  pluginId?: string;
  /** the PRIMARY node (history, Processes' "card" button) — defaults to nodeIds[0] */
  nodeId?: string;
  /** EVERY node whose live status IS this run (a xN batch = N cards); [] = a run about no card */
  nodeIds: string[];
  /** captured at start — where the nodes live (a settle writes this canvas even after a tab switch) */
  canvasId?: string;
  /** Phase 12: the open project at creation time — how run HISTORY scopes per project. */
  projectId?: string;
  commandId?: string;
  /** Phase 12: the duplicate-request fingerprint a gen run carries (see genFeature). */
  runKey?: string;
  /** a queue whose members wait on each other ("gen", "ingest", `worker:${workerId}`) — `ahead` is derived within it */
  lane?: string;
  /** the running word a card shows ("Generating", "Transcribing"); absent = "Running" */
  verb?: string;
  /** true = the owner WILL settle each node's outcome (lastRun) — the registry then stays silent on the terminal move */
  settles: boolean;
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

/** What `getRuns()` hands out: a plain copy (no function), plus the derived flags. */
export interface RunView extends Omit<RunRecord, "cancel"> {
  cancellable: boolean;
  /** running with no heartbeat for `staleAfterMs` — yellow in the UI, NOT a status change */
  stalled: boolean;
  /** queued only: the earlier active runs in the same lane */
  ahead?: number;
}

export interface CreateRunInit {
  kind: RunKind;
  label: string;
  pluginId?: string;
  /** the PRIMARY node — defaults to nodeIds[0]; given alone it IS the run's one node (nodeIds = [nodeId]) */
  nodeId?: string;
  /** every node whose live status is this run; an explicit [] = a run that drives no card's status */
  nodeIds?: readonly string[];
  /** REQUIRED when the run has nodes (BAD_PARAMS otherwise) — captured at start, never read at settle */
  canvasId?: string;
  projectId?: string;
  commandId?: string;
  runKey?: string;
  lane?: string;
  verb?: string;
  /** default: true when the run has nodes */
  settles?: boolean;
}

export interface RunRegistry {
  /** Throws BAD_PARAMS (nodes without a canvasId) or BUSY (a node already has an active run). */
  createRun(init: CreateRunInit): RunRecord;
  /** Legal moves only (BAD_TRANSITION otherwise). `error` may be anything thrown — it is normalized to the plain wire shape. */
  transition(runId: string, to: RunStatus, error?: unknown): void;
  /** queued → running: the work really began (a worker's "started" line, a queue slot opened). A no-op when already running, finished or unknown. */
  started(runId: string): void;
  /** Enrich + heartbeat. Unknown or finished runs are ignored (a transport may report after a cancel). */
  progress(runId: string, pct?: number, note?: string): void;
  getRuns(opts?: { staleAfterMs?: number }): { active: RunView[]; recent: RunView[] };
  getRun(runId: string): RunView | undefined;
  /** A node's active run — cached and frozen: the SAME object until that node's run changes. */
  activeForNode(nodeId: string): RunView | undefined;
  /** Called when THIS node's active-run view changed (created, started, a progress that shows, flags, finished). */
  subscribeNode(nodeId: string, cb: () => void): () => void;
  /** Batch listener: the ids whose view changed, once per registry change. */
  subscribeNodes(cb: (nodeIds: readonly string[]) => void): () => void;
  /** Recompute the per-node `stalled` flag (running + no heartbeat for STALE_AFTER_MS); notify only the nodes whose flag flipped. */
  refreshStale(now?: number): void;
  attachCancel(runId: string, cancel: () => void): void;
  /** Invoke the owner's cancel. false when the run is unknown, finished, or has no cancel. */
  cancelRun(runId: string): boolean;
  /** Cancel the active run whose nodeIds include this node (card 3 of a x4 reaches the batch's one run). */
  cancelByNode(nodeId: string): RunView | undefined;
  /** Cancel every active cancellable run; returns how many were asked to stop. */
  cancelAll(): number;
  /** Phase 11: set/clear the stored unresponsive flag on an ACTIVE run (the
   *  worker supervisor's verdict). Unknown or finished runs are ignored. */
  setUnresponsive(runId: string, flag: boolean): void;
  /** Tests only (and the factory reset). */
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
const roundPct = (pct: number | undefined) => (typeof pct === "number" && Number.isFinite(pct) ? Math.round(pct) : undefined);

export function createRunRegistry(opts: { hub?: EventHub; now?: () => number } = {}): RunRegistry {
  const hub = opts.hub ?? eventHub;
  const now = opts.now ?? (() => Date.now());
  const active = new Map<string, RunRecord>();
  const recent: RunRecord[] = []; // oldest first; read newest first
  const beats = new Map<string, number>();
  /** nodeId → the runId of its ONE active run (BUSY keeps it one) */
  const byNode = new Map<string, string>();
  /** nodeId → its frozen view, until that node's run changes */
  const viewCache = new Map<string, RunView>();
  /** the runs refreshStale last found stalled (the per-node views read this, never the clock) */
  const stalledRuns = new Set<string>();
  const nodeSubs = new Map<string, Set<() => void>>();
  const batchSubs = new Set<(ids: readonly string[]) => void>();

  /** a queued run's position in its lane: the earlier active runs of the same lane (Map order = creation order) */
  const aheadOf = (r: RunRecord): number | undefined => {
    if (r.status !== "queued" || !r.lane || !active.has(r.runId)) return undefined;
    let n = 0;
    for (const x of active.values()) {
      if (x === r) break;
      if (x.lane === r.lane) n++;
    }
    return n;
  };

  const view = (r: RunRecord, stalled: boolean): RunView => {
    const { cancel, ...plain } = r;
    const ahead = aheadOf(r);
    return {
      ...structuredClone(plain),
      cancellable: typeof cancel === "function",
      stalled,
      ...(ahead !== undefined ? { ahead } : {}),
    };
  };
  const readTimeStalled = (r: RunRecord, staleAfterMs: number) => r.status === "running" && now() - (beats.get(r.runId) ?? r.createdAt) > staleAfterMs;

  const safeCall = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      console.warn("[runs] a node listener threw:", e instanceof Error ? e.message : e);
    }
  };
  /** these nodes' views changed: drop their cache and tell their listeners (synchronously — a subscriber re-reads activeForNode) */
  const touch = (ids: readonly string[]) => {
    if (ids.length === 0) return;
    for (const id of ids) viewCache.delete(id);
    for (const id of ids) {
      const subs = nodeSubs.get(id);
      if (subs) for (const cb of [...subs]) safeCall(cb);
    }
    if (batchSubs.size) for (const cb of [...batchSubs]) safeCall(() => cb(ids));
  };
  /** the nodes of the queued runs of r's lane created AFTER r (their `ahead` moves when r leaves) — read before r leaves `active` */
  const laneFollowers = (r: RunRecord): string[] => {
    if (!r.lane) return [];
    const out: string[] = [];
    let after = false;
    for (const x of active.values()) {
      if (x === r) after = true;
      else if (after && x.lane === r.lane && x.status === "queued") out.push(...x.nodeIds);
    }
    return out;
  };
  const announce = (r: RunRecord, status: RunStatus) => {
    for (const nodeId of r.nodeIds) {
      const payload: NodeStatusChangedPayload = { nodeId, status, runId: r.runId, recorded: false };
      hub.emit("node.statusChanged", payload, { ...runCtx(r), nodeId });
    }
  };

  const require = (runId: string): RunRecord => {
    const r = active.get(runId);
    if (!r) throw new KernelError("NOT_FOUND", `No active run "${runId}".`, "It may have finished already — look in getRuns().recent.");
    return r;
  };

  const reg: RunRegistry = {
    createRun(init) {
      const nodeIds = [...new Set(init.nodeIds ?? (init.nodeId ? [init.nodeId] : []))];
      if (nodeIds.length > 0 && !init.canvasId) {
        throw new KernelError(
          "BAD_PARAMS",
          "A run on a card needs the canvas the card lives on.",
          `Pass canvasId with nodeId / nodeIds (${nodeIds.join(", ")}) — it is captured at start so the outcome lands on that canvas even after a tab switch.`,
        );
      }
      for (const id of nodeIds) {
        const busy = byNode.get(id);
        if (busy) throw new KernelError("BUSY", "This card is already working.", `Cancel it (run.cancel {nodeId: "${id}"}) or wait — run ${busy}.`);
      }
      const r: RunRecord = compact({
        runId: newId("run"),
        kind: init.kind,
        label: init.label,
        pluginId: init.pluginId,
        nodeId: init.nodeId ?? nodeIds[0],
        nodeIds,
        canvasId: init.canvasId,
        projectId: init.projectId,
        commandId: init.commandId,
        runKey: init.runKey,
        lane: init.lane,
        verb: init.verb,
        settles: init.settles ?? nodeIds.length > 0,
        status: "queued" as RunStatus,
        createdAt: now(),
      }) as RunRecord;
      active.set(r.runId, r);
      beats.set(r.runId, r.createdAt);
      for (const id of nodeIds) byNode.set(id, r.runId);
      hub.emit(
        "run.created",
        compact({ runId: r.runId, kind: r.kind, label: r.label, pluginId: r.pluginId, nodeId: r.nodeId, canvasId: r.canvasId, commandId: r.commandId, lane: r.lane, verb: r.verb }),
        runCtx(r),
      );
      announce(r, "queued");
      touch(nodeIds);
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
        if (to === "running") announce(r, "running");
        touch(r.nodeIds);
        return;
      }
      r.endedAt = t;
      delete r.cancel; // a finished run is not cancellable — and this releases the owner's AbortController (review M1)
      hub.flushThrottledKey(progressKey(runId)); // a trailing progress note must never land after run.finished (F12)
      hub.emit("run.statusChanged", compact({ runId, status: to, error: r.error }), ctx);
      if (!r.settles) announce(r, to); // a settling owner announces after it wrote lastRun
      const followers = laneFollowers(r);
      active.delete(runId);
      beats.delete(runId);
      stalledRuns.delete(runId);
      for (const id of r.nodeIds) if (byNode.get(id) === runId) byNode.delete(id);
      recent.push(r);
      while (recent.length > RECENT_LIMIT) recent.shift();
      const waitedMs = (r.startedAt ?? t) - r.createdAt;
      const durationMs = r.startedAt === undefined ? 0 : t - r.startedAt;
      hub.emit("run.finished", compact({ runId, kind: r.kind, status: to, waitedMs, durationMs, error: r.error }), ctx);
      touch([...r.nodeIds, ...followers]);
    },

    started(runId) {
      const r = active.get(runId);
      if (!r || r.status !== "queued") return; // already running, finished or unknown — a late "started" line is harmless
      reg.transition(runId, "running");
    },

    progress(runId, pct, note) {
      const r = active.get(runId);
      if (!r) return;
      const prev = r.progress;
      r.progress = compact({ pct, note });
      beats.set(runId, now());
      hub.emitThrottled(progressKey(runId), "run.progress", compact({ runId, pct, note }), runCtx(r));
      // a beat clears a stalled flag; otherwise a node hears only what it would SHOW (the rounded percent, the note)
      const unstalled = stalledRuns.delete(runId);
      if (unstalled || roundPct(prev?.pct) !== roundPct(pct) || prev?.note !== note) touch(r.nodeIds);
    },

    getRuns(o) {
      const stale = o?.staleAfterMs ?? STALE_AFTER_MS;
      return {
        active: [...active.values()].map((r) => view(r, readTimeStalled(r, stale))),
        recent: [...recent].reverse().map((r) => view(r, false)),
      };
    },

    getRun(runId) {
      const r = active.get(runId) ?? recent.find((x) => x.runId === runId);
      return r ? view(r, readTimeStalled(r, STALE_AFTER_MS)) : undefined;
    },

    activeForNode(nodeId) {
      const hit = viewCache.get(nodeId);
      if (hit) return hit;
      const runId = byNode.get(nodeId);
      const r = runId ? active.get(runId) : undefined;
      if (!r) return undefined;
      const v = Object.freeze(view(r, stalledRuns.has(r.runId)));
      viewCache.set(nodeId, v);
      return v;
    },

    subscribeNode(nodeId, cb) {
      let set = nodeSubs.get(nodeId);
      if (!set) nodeSubs.set(nodeId, (set = new Set()));
      set.add(cb);
      return () => {
        const s = nodeSubs.get(nodeId);
        if (!s) return;
        s.delete(cb);
        if (s.size === 0) nodeSubs.delete(nodeId);
      };
    },

    subscribeNodes(cb) {
      batchSubs.add(cb);
      return () => void batchSubs.delete(cb);
    },

    refreshStale(at) {
      const t = at ?? now();
      const flipped: string[] = [];
      for (const r of active.values()) {
        const s = r.status === "running" && t - (beats.get(r.runId) ?? r.createdAt) > STALE_AFTER_MS;
        if (s === stalledRuns.has(r.runId)) continue;
        if (s) stalledRuns.add(r.runId);
        else stalledRuns.delete(r.runId);
        flipped.push(...r.nodeIds);
      }
      touch(flipped);
    },

    attachCancel(runId, cancel) {
      const r = require(runId);
      const had = typeof r.cancel === "function";
      r.cancel = cancel;
      if (!had) touch(r.nodeIds); // cancellable flipped
    },

    cancelRun(runId) {
      const r = active.get(runId);
      if (!r?.cancel) return false;
      r.cancel();
      return true;
    },

    cancelByNode(nodeId) {
      const runId = byNode.get(nodeId);
      const hit = runId ? active.get(runId) : undefined;
      if (!hit?.cancel) return undefined;
      hit.cancel();
      return view(hit, false);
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
      if (Boolean(r.unresponsive) === flag) return;
      if (flag) r.unresponsive = true;
      else delete r.unresponsive; // compact stays toEqual-friendly
      touch(r.nodeIds);
    },

    reset() {
      for (const id of active.keys()) hub.dropThrottledKey(progressKey(id)); // no ghost run.progress after a reset
      const had = [...byNode.keys()];
      active.clear();
      recent.length = 0;
      beats.clear();
      byNode.clear();
      stalledRuns.clear();
      touch(had); // a card that showed a live run re-reads "none"
      viewCache.clear();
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
