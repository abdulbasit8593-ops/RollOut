/**
 * The Inspector's LIVE edit (FP1-2, I19 — one drag = one snapshot). While a
 * slider is being dragged its value lives HERE, a transient override the
 * preview (MediaView) reads on top of node data; the canvas store is not
 * touched, so fifty pointer moves make zero undo entries. On commit the
 * slider dispatches `trim.set` / `speed.set`, whose handler snapshots once
 * and writes the store, and the override clears. Undo therefore restores the
 * value from BEFORE the gesture — a live store patch plus a snapshot at
 * commit would capture the post-drag state and undo would be a no-op.
 * One node at a time: a new gesture on another node replaces the override.
 *
 * The PLAYHEAD is not here: it is the Inspector clock (`clocks.inspector`,
 * src/kernel/media/playClock.ts) — a signal, never a store written per frame.
 */
import { create } from "zustand";
import type { Trim } from "../media/editSchema";
import type { AdjustParams } from "../media/grade/schema";

export interface LiveEdit {
  nodeId: string;
  trim?: Trim;
  speed?: number;
  /** FP1-3: the WHOLE grade while a slider moves (the renderer re-bakes from it) */
  adjust?: AdjustParams;
  /** 2026-09-17: an audio card's volume while its slider moves */
  volume?: number;
}

interface LiveEditState {
  live: LiveEdit | null;
  /** onInput: merge a partial edit for this node (replaces another node's override) */
  setLive: (nodeId: string, patch: Partial<Omit<LiveEdit, "nodeId">>) => void;
  /** onCommit / cancel: forget the override (the store now carries the value, or the gesture was abandoned) */
  clearLive: (nodeId?: string) => void;
}

export const useLiveEdit = create<LiveEditState>((set) => ({
  live: null,
  setLive: (nodeId, patch) => set((s) => ({ live: { ...(s.live?.nodeId === nodeId ? s.live : { nodeId }), ...patch, nodeId } })),
  clearLive: (nodeId) => set((s) => (nodeId === undefined || s.live?.nodeId === nodeId ? { live: null } : {})),
}));

/** The override for one node, if a gesture is in flight on it. */
export function liveEditOf(nodeId: string): LiveEdit | null {
  const l = useLiveEdit.getState().live;
  return l && l.nodeId === nodeId ? l : null;
}
