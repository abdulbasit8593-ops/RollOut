/**
 * THE one terminal writer of a card's run outcome (the node status standard, rebuild step C6).
 *
 * `settleNodeRun` writes `node.data.lastRun` — how the card's last run ended — together with the media
 * facts the run produced (`patch`, written atomically WITH the outcome; a value `undefined` DELETES the
 * key) and, for an ingest card, its box. The canvas is the one CAPTURED when the run started, never the
 * one open at settle time:
 *   - the canvas is open  → the app sink commits it in one store write (no undo snapshot);
 *   - it is not           → the sink loads the stored document, migrates it, patches it and saves it,
 *                           inside the canvas lane (so an open of that canvas cannot interleave);
 *   - the canvas or the node is gone → "missing", a debug line, never a throw.
 * After the write it announces `node.statusChanged { nodeId, status, runId, recorded:true }` with ctx
 * `{ canvasId, nodeId, runId }` (the run registry announces only the live moves of a settling run).
 *
 * `lastRun`, `needsProbe` and `unreadable` (RUN_OWNED_KEYS) have no other writer — the load-time
 * migration excepted. `patchNodeAnywhere` is the non-terminal sibling (a background fact for a card that
 * may sit on a closed canvas): the same routing, no outcome, no event.
 *
 * Kernel rule: DOM-free and store-free — the app injects the sink (src/state/nodeOutcomeSink.ts), the way
 * the agent bridge gets its transport.
 */
import { eventHub } from "../events/hub";
import type { NodeStatusChangedPayload } from "../protocol/events";
import { toKernelError } from "../protocol/errors";
import type { LastRun, TerminalRunStatus } from "../protocol/status";

/** How a run on a card ended, as its owner reports it. */
export interface NodeOutcome {
  status: TerminalRunStatus;
  runId?: string;
  kind?: string;
  /** anything thrown (a KernelError keeps its code) — the card shows its message */
  error?: unknown;
  /** one-line summary, e.g. "812 words · en" */
  note?: string;
  /** the card this run produced */
  resultNodeId?: string;
}

export interface SettleNodeRunArgs {
  /** the canvas CAPTURED at run start (RunHandle.canvasId / the run record's canvasId) */
  canvasId: string;
  nodeId: string;
  outcome: NodeOutcome;
  /** media facts written atomically WITH the outcome; a value `undefined` deletes the key */
  patch?: Record<string, unknown>;
  /** node.width / node.height (an ingest card's size) */
  box?: { width: number; height: number };
}

/** where the write landed: the open canvas's store, a stored (closed) document, or nowhere */
export type SettleResult = "open" | "closed" | "missing";

/** One node's write as the sink applies it: keys to set, keys to delete, the box. */
export interface SinkItem {
  nodeId: string;
  set: Record<string, unknown>;
  del: string[];
  box?: { width: number; height: number };
}

/** What `applyClosed` did: the lane found the canvas open by then (`open`) or wrote its stored document (`closed`). */
export interface ClosedApplyResult {
  where: "open" | "closed";
  /** node ids the canvas does not have */
  missing: string[];
}

/** The app's side (src/state/nodeOutcomeSink.ts), injected like the agent transport. */
export interface NodeOutcomeSink {
  /** the canvas open right now (null = none) */
  openCanvasId(): string | null;
  /** the open canvas: ONE store commit, no undo snapshot; returns the ids NOT on the canvas */
  applyOpen(items: SinkItem[]): string[];
  /** a closed canvas: lane-guarded load → migrate → patch → save (or applyOpen when it opened meanwhile); null = no such canvas */
  applyClosed(canvasId: string, items: SinkItem[]): Promise<ClosedApplyResult | null>;
  /** a debug line (Terminal tag `runs`) — a missing canvas / node */
  log?(text: string, detail?: string): void;
}

let sink: NodeOutcomeSink | null = null;

/** The app installs its sink at boot (null = none: a settle then reports "missing" and writes nothing). */
export function configureNodeOutcomeSink(s: NodeOutcomeSink | null): void {
  sink = s;
}

/** true when an app sink is installed (tests, the boot check) */
export function hasNodeOutcomeSink(): boolean {
  return sink !== null;
}

/** The `lastRun` a settle writes (pure; `now` injectable for tests). */
export function buildLastRun(a: Omit<SettleNodeRunArgs, "canvasId" | "nodeId">, now: number = Date.now()): LastRun {
  const o = a.outcome;
  const wrote = [...Object.keys(a.patch ?? {}), ...(a.box ? ["@box"] : [])];
  const lr: LastRun = { status: o.status, at: now };
  if (o.runId) lr.runId = o.runId;
  if (o.kind) lr.kind = o.kind;
  if (o.error !== undefined && o.error !== null && (o.status === "failed" || o.status === "interrupted")) {
    const ke = toKernelError(o.error);
    lr.error = ke.message;
    if (o.status === "failed") lr.code = ke.code;
  }
  if (o.note) lr.note = o.note;
  if (o.resultNodeId) lr.resultNodeId = o.resultNodeId;
  if (wrote.length) lr.wrote = wrote;
  return lr;
}

/** a patch as set / delete lists (a value `undefined` deletes) */
function splitPatch(patch: Record<string, unknown> | undefined): { set: Record<string, unknown>; del: string[] } {
  const set: Record<string, unknown> = {};
  const del: string[] = [];
  for (const [k, v] of Object.entries(patch ?? {})) {
    if (v === undefined) del.push(k);
    else set[k] = v;
  }
  return { set, del };
}

async function route(canvasId: string, items: SinkItem[]): Promise<SettleResult[]> {
  const s = sink;
  if (!s || items.length === 0) return items.map(() => "missing");
  let where: "open" | "closed";
  let missing: string[];
  try {
    if (s.openCanvasId() === canvasId) {
      where = "open";
      missing = s.applyOpen(items);
    } else {
      const r = await s.applyClosed(canvasId, items);
      if (!r) {
        s.log?.(`canvas ${canvasId} is gone — ${items.length} card outcome(s) not written`, items.map((i) => i.nodeId).join(", "));
        return items.map(() => "missing");
      }
      where = r.where;
      missing = r.missing;
    }
  } catch (err) {
    // never throws to the run's owner: the outcome is lost, loudly
    const ke = toKernelError(err);
    s.log?.(`could not write ${items.length} card outcome(s) on canvas ${canvasId}: ${ke.message}`, ke.detail);
    return items.map(() => "missing");
  }
  const gone = new Set(missing);
  if (gone.size) s.log?.(`${gone.size} card(s) not on canvas ${canvasId} when their run settled`, [...gone].join(", "));
  return items.map((i) => (gone.has(i.nodeId) ? "missing" : where));
}

/**
 * Settle several cards of ONE canvas at once (a ×N batch): one store commit on the open canvas, one
 * load + save of a closed one. Never throws.
 */
export async function settleNodeRuns(canvasId: string, items: Omit<SettleNodeRunArgs, "canvasId">[]): Promise<SettleResult[]> {
  const now = Date.now();
  const lastRuns = items.map((it) => buildLastRun(it, now));
  const sinkItems: SinkItem[] = items.map((it, i) => {
    const { set, del } = splitPatch(it.patch);
    return { nodeId: it.nodeId, set: { ...set, lastRun: lastRuns[i] }, del, ...(it.box ? { box: it.box } : {}) };
  });
  const results = await route(canvasId, sinkItems);
  items.forEach((it, i) => {
    if (results[i] === "missing") return;
    const runId = it.outcome.runId;
    eventHub.emit<NodeStatusChangedPayload>(
      "node.statusChanged",
      { nodeId: it.nodeId, status: it.outcome.status, ...(runId ? { runId } : {}), recorded: true },
      { canvasId, nodeId: it.nodeId, ...(runId ? { runId } : {}) },
    );
  });
  return results;
}

/** Settle one card's run: write its `lastRun` (+ the patch, + the box) on the canvas captured at start. Never throws. */
export async function settleNodeRun(a: SettleNodeRunArgs): Promise<SettleResult> {
  const [r] = await settleNodeRuns(a.canvasId, [{ nodeId: a.nodeId, outcome: a.outcome, ...(a.patch ? { patch: a.patch } : {}), ...(a.box ? { box: a.box } : {}) }]);
  return r;
}

/**
 * A non-terminal background fact for a card that may sit on a closed canvas (a provider ref arriving
 * after the switch): the settle's routing without an outcome or an event. Never throws.
 */
export async function patchNodeAnywhere(a: { canvasId: string; nodeId: string; patch: Record<string, unknown> }): Promise<SettleResult> {
  const { set, del } = splitPatch(a.patch);
  const [r] = await route(a.canvasId, [{ nodeId: a.nodeId, set, del }]);
  return r;
}
