/**
 * Reading ONE node's status (the node status standard, S4): its active run
 * from the kernel run registry (per node — `subscribeNode` +
 * `activeForNode`, never a scan of the canvas store), folded with the
 * `lastRun` the caller ALREADY holds (a card's data, a Navigator row, the
 * Inspector's node) by the pure `nodeRunView`. A healthy card re-renders on
 * nothing: the registry tells exactly the node whose view changed.
 *
 * THE LEGACY READ ADAPTER (the one place the old words are read; S8 deletes
 * it together with the words). Until the writers convert, cards still carry
 * `data.status` words ("generating", "failed", "done", …). `readLegacyStatus`
 * maps such a word — only when the node has no `lastRun` — through the SAME
 * table the S8 migration writes:
 *
 *   queued / generating / running  → lastRun interrupted ("The app closed before this finished.")
 *   failed / error                 → lastRun failed (the error text; the v2 "Interrupted —" sentinel → interrupted)
 *   cancelled                      → lastRun cancelled
 *   done                           → lastRun done (note = progressNote, resultNodeId = lastResultNodeId)
 *   processing / ready / idle      → nothing (readiness is the media's business, not a status)
 *   any other word                 → nothing (I20: data preserved, never guessed)
 *
 * So a stale "running" saved by a closed app reads Interrupted. A LIVE word
 * of this session is honest, though: a generation batch names only its first
 * card in the registry until S6, so the other cards carry the batch's
 * `runId` stamp — the interrupted guess yields to that run while the
 * registry still knows it (`yieldsTo`), and a run always wins over a guess.
 */
import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { LastRun } from "../../kernel/protocol/status";
import { nodeRunView, ORPHAN_ERROR, type NodeRunView } from "../../kernel/runs/nodeView";
import { runRegistry, type RunView } from "../../kernel/runs/runRegistry";

/** What the legacy adapter read from an old status word (never the word itself). */
export interface LegacyRead {
  /** the outcome the word means (the S8 migration table) */
  lastRun?: LastRun;
  /** a live word's guess yields to this run while the registry still knows it (the batch stamp) */
  yieldsTo?: string;
}

/** the v2 migration's sentinel (the words "Interrupted —" at the start of a failed card's error) */
const V2_INTERRUPTED_PREFIX = "Interrupted —";
const LIVE_WORDS = new Set(["queued", "generating", "running"]);

const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);

/**
 * THE legacy read adapter: an old `data.status` word → what it means now.
 * undefined = nothing to read (the node has a lastRun, no word, or a word
 * that means nothing — ready / idle / processing / unknown).
 */
export function readLegacyStatus(data: Record<string, unknown> | null | undefined): LegacyRead | undefined {
  if (!data || data.lastRun !== undefined || typeof data.status !== "string") return undefined;
  const word = data.status;
  const at = typeof data.lastRunAt === "number" && Number.isFinite(data.lastRunAt) ? data.lastRunAt : 0;
  const error = str(data.error);
  if (LIVE_WORDS.has(word)) {
    const stamp = str(data.runId);
    return { lastRun: { status: "interrupted", at, error: ORPHAN_ERROR }, ...(stamp ? { yieldsTo: stamp } : {}) };
  }
  if (word === "failed" || word === "error") {
    if (error?.startsWith(V2_INTERRUPTED_PREFIX)) return { lastRun: { status: "interrupted", at, error } };
    return { lastRun: { status: "failed", at, error: error ?? "failed" } };
  }
  if (word === "cancelled") return { lastRun: { status: "cancelled", at } };
  if (word === "done") {
    const note = str(data.progressNote);
    const resultNodeId = str(data.lastResultNodeId);
    return { lastRun: { status: "done", at, ...(note ? { note } : {}), ...(resultNodeId ? { resultNodeId } : {}) } };
  }
  return undefined;
}

export interface NodeStatusOpts {
  /** the card shows usable media (the orphan rule only fires without it) */
  hasMedia?: boolean;
  /** the manifest's ui.status.orphan: a card born FOR a run reads interrupted with no media, run or outcome */
  orphan?: "interrupted";
  /** what readLegacyStatus read from the node's data (deleted with the adapter in S8) */
  legacy?: LegacyRead;
}

/**
 * PURE resolution (the hook's body, testable without React): the node's
 * active run, else a stamped run a legacy live word yields to, else the
 * lastRun the caller holds, else the legacy outcome, else orphan / idle.
 */
export function resolveNodeStatus(nodeId: string, run: RunView | undefined, lastRun: unknown, o: NodeStatusOpts = {}, getRun: (runId: string) => RunView | undefined = (id) => runRegistry.getRun(id)): NodeRunView {
  const base = { hasMedia: o.hasMedia ?? false, ...(o.orphan ? { orphan: o.orphan } : {}) };
  if (run) return nodeRunView(nodeId, run, undefined, base);
  if (lastRun !== undefined && lastRun !== null) return nodeRunView(nodeId, undefined, lastRun, base);
  const legacy = o.legacy;
  if (legacy?.yieldsTo) {
    const stamped = getRun(legacy.yieldsTo);
    if (stamped) return nodeRunView(nodeId, stamped, undefined, base);
  }
  return nodeRunView(nodeId, undefined, legacy?.lastRun, base);
}

/**
 * One node's status view, re-rendering only when THIS node's run changes (or
 * the lastRun / legacy read the caller passes). Hooks-safe with any id — an
 * empty id subscribes to nothing that ever fires.
 */
export function useNodeStatus(nodeId: string, lastRun?: unknown, o?: NodeStatusOpts): NodeRunView {
  const subscribe = useCallback((cb: () => void) => runRegistry.subscribeNode(nodeId, cb), [nodeId]);
  const read = useCallback(() => runRegistry.activeForNode(nodeId), [nodeId]);
  const run = useSyncExternalStore(subscribe, read, read);
  const hasMedia = o?.hasMedia ?? false;
  const orphan = o?.orphan;
  const legacy = o?.legacy;
  return useMemo(() => resolveNodeStatus(nodeId, run, lastRun, { hasMedia, ...(orphan ? { orphan } : {}), ...(legacy ? { legacy } : {}) }), [nodeId, run, lastRun, hasMedia, orphan, legacy]);
}
