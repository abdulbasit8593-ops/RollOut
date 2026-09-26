/**
 * One node's status as every surface reads it (the node status standard) —
 * PURE: the caller hands in the node's active run (`runRegistry.activeForNode`)
 * and the `lastRun` it already holds (NodeProps.data, a Navigator row, the
 * Inspector's node); nothing here reads a store or the clock.
 *
 *   a run          → the live view (queued / running + progress, ahead, flags)
 *   else lastRun   → the terminal view (done / failed / cancelled / interrupted);
 *                    a malformed lastRun reads "unknown", never a throw (I20)
 *   else orphan    → a card born FOR a run with no media, no run and no outcome
 *                    reads "interrupted" (the app closed before it finished)
 *   else           → idle
 *
 * The same view feeds the canvas pill, the Navigator, the Inspector and the
 * Processes tab (a finished RunView passed in reads as its terminal status).
 */
import { isTerminal, LastRunSchema, type NodeStatus } from "../protocol/status";
import type { RunView } from "./runRegistry";

export interface NodeRunView {
  nodeId: string;
  status: NodeStatus | "unknown";
  /** an active run exists for the node */
  live: boolean;
  runId?: string;
  kind?: string;
  verb?: string;
  progress?: { pct?: number; note?: string };
  /** queued only: earlier active runs in the same lane */
  ahead?: number;
  stalled: boolean;
  unresponsive: boolean;
  cancellable: boolean;
  error?: string;
  code?: string;
  note?: string;
  /** epoch ms the outcome was recorded */
  at?: number;
  /** true = "interrupted" was derived by the manifest's orphan rule, not recorded */
  orphaned?: boolean;
}

export const ORPHAN_ERROR = "The app closed before this finished.";

export function nodeRunView(nodeId: string, run: RunView | undefined, lastRun: unknown, o: { hasMedia: boolean; orphan?: "interrupted" }): NodeRunView {
  const quiet = { stalled: false, unresponsive: false, cancellable: false };
  if (run) {
    const live = !isTerminal(run.status);
    return {
      nodeId,
      status: run.status,
      live,
      runId: run.runId,
      kind: run.kind,
      ...(run.verb ? { verb: run.verb } : {}),
      ...(run.progress ? { progress: { ...run.progress } } : {}),
      ...(run.ahead !== undefined ? { ahead: run.ahead } : {}),
      stalled: live && run.stalled,
      unresponsive: live && run.unresponsive === true,
      cancellable: live && run.cancellable,
      ...(run.error ? { error: run.error.message, code: run.error.code } : {}),
      ...(!live && run.endedAt !== undefined ? { at: run.endedAt } : {}),
    };
  }
  if (lastRun !== undefined && lastRun !== null) {
    const parsed = LastRunSchema.safeParse(lastRun);
    if (!parsed.success) return { nodeId, status: "unknown", live: false, ...quiet };
    const l = parsed.data;
    return {
      nodeId,
      status: l.status,
      live: false,
      ...quiet,
      ...(l.runId ? { runId: l.runId } : {}),
      ...(l.kind ? { kind: l.kind } : {}),
      ...(l.error ? { error: l.error } : {}),
      ...(l.code ? { code: l.code } : {}),
      ...(l.note ? { note: l.note } : {}),
      at: l.at,
    };
  }
  if (o.orphan === "interrupted" && !o.hasMedia) return { nodeId, status: "interrupted", live: false, ...quiet, error: ORPHAN_ERROR, orphaned: true };
  return { nodeId, status: "idle", live: false, ...quiet };
}
