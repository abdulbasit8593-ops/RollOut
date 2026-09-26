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
 */
import { create } from "zustand";
import type { Trim } from "../media/editSchema";
import type { AdjustParams } from "../media/grade/schema";
import { perf } from "../debug/perf";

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

/**
 * The Inspector's playhead: MediaView reports the current time every frame
 * (`setT`), the trim range draws it and asks to seek (`requestSeek` — a
 * sequence number so the same second can be requested twice).
 */
interface PlayheadState {
  t: number;
  seek: { t: number; seq: number } | null;
  setT: (t: number) => void;
  requestSeek: (t: number) => void;
  /** a new clip mounted: forget the old clip's time and any pending seek (review S5) */
  reset: () => void;
}

export const usePlayhead = create<PlayheadState>((set) => ({
  t: 0,
  seek: null,
  setT: (t) => set((s) => (Math.abs(s.t - t) < 0.005 ? s : { t })), // returning the SAME state skips the update entirely (zustand: Object.is)
  requestSeek: (t) => set((s) => ({ seek: { t, seq: (s.seek?.seq ?? 0) + 1 } })),
  reset: () => set({ t: 0, seek: null }),
}));
usePlayhead.subscribe(() => perf.count("storeUpdates")); // a playhead write is a store write (the HUD's store/s, the bench's Inspector-playing probe)
