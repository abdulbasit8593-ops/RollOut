/**
 * Reading ONE node's status (the node status standard, S4): its active run
 * from the kernel run registry (per node — `subscribeNode` +
 * `activeForNode`, never a scan of the canvas store), folded with the
 * `lastRun` the caller ALREADY holds (a card's data, a Navigator row, the
 * Inspector's node) by the pure `nodeRunView`. A healthy card re-renders on
 * nothing: the registry tells exactly the node whose view changed.
 *
 * There is no status WORD in node data: the rewriting migration (SCHEMA_VERSION
 * 13, src/storage/migrations.ts) moved every old word into `lastRun` or the
 * media facts, so a card reads its run, its lastRun or the orphan rule —
 * nothing else.
 */
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { nodeRunView, type NodeRunView } from "../../kernel/runs/nodeView";
import { runRegistry, type RunView } from "../../kernel/runs/runRegistry";

export interface NodeStatusOpts {
  /** the card shows usable media (the orphan rule only fires without it) */
  hasMedia?: boolean;
  /** the manifest's ui.status.orphan: a card born FOR a run reads interrupted with no media, run or outcome */
  orphan?: "interrupted";
}

/**
 * PURE resolution (the hook's body, testable without React): the node's
 * active run, else the lastRun the caller holds, else orphan / idle.
 */
export function resolveNodeStatus(nodeId: string, run: RunView | undefined, lastRun: unknown, o: NodeStatusOpts = {}): NodeRunView {
  const base = { hasMedia: o.hasMedia ?? false, ...(o.orphan ? { orphan: o.orphan } : {}) };
  if (run) return nodeRunView(nodeId, run, undefined, base);
  return nodeRunView(nodeId, undefined, lastRun, base);
}

/**
 * One node's status view, re-rendering only when THIS node's run changes (or
 * the lastRun the caller passes). Hooks-safe with any id — an
 * empty id subscribes to nothing that ever fires.
 */
export function useNodeStatus(nodeId: string, lastRun?: unknown, o?: NodeStatusOpts): NodeRunView {
  const subscribe = useCallback((cb: () => void) => runRegistry.subscribeNode(nodeId, cb), [nodeId]);
  const read = useCallback(() => runRegistry.activeForNode(nodeId), [nodeId]);
  const run = useSyncExternalStore(subscribe, read, read);
  const hasMedia = o?.hasMedia ?? false;
  const orphan = o?.orphan;
  return useMemo(() => resolveNodeStatus(nodeId, run, lastRun, { hasMedia, ...(orphan ? { orphan } : {}) }), [nodeId, run, lastRun, hasMedia, orphan]);
}
