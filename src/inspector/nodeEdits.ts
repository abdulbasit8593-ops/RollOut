/**
 * The Inspector's node-data edits (FP1-2), as store-level bodies the commands
 * call — `node.rename`, `trim.set`, `speed.set` — and that the I19 test drives
 * on a `createCanvasStore()` of its own. Each one snapshots ONCE and only
 * when the value actually changes (one user action = one undo step), and
 * writes through `mutate` so a cleared value really leaves the data (absent
 * = whole clip / 1× / derived name — never an `undefined` key).
 */
import { KernelError } from "../kernel/protocol/errors";
import { getNodeType } from "../kernel/registry/nodeTypes";
import { mediaTypeOf } from "../kernel/registry/inspectorSections";
import { canvasStore, createCanvasStore } from "../state/canvasStore";
import { MIN_TRIM_SPAN, SpeedSchema, TrimSchema, clipDuration, isDefaultSpeed, isWholeClip, type Trim } from "../media/editSchema";

export type CanvasStoreLike = ReturnType<typeof createCanvasStore>;

const findNode = (store: CanvasStoreLike, nodeId: string) => {
  const n = store.getState().nodes.find((x) => x.id === nodeId);
  if (!n) throw new KernelError("NOT_FOUND", `No node "${nodeId}" on the open canvas.`, "graph.get lists the node ids.");
  return n;
};

/** one snapshot, then the patch — `mutate` without its own snapshot keeps I5 (never two for one action) */
function write(store: CanvasStoreLike, nodeId: string, fn: (data: Record<string, unknown>) => Record<string, unknown>): void {
  store.getState().snapshot();
  store.getState().mutate((d) => ({ nodes: d.nodes.map((n) => (n.id === nodeId ? { ...n, data: fn(n.data as Record<string, unknown>) } : n)), edges: d.edges }), { snapshot: false });
}

const without = (data: Record<string, unknown>, key: string): Record<string, unknown> => {
  const { [key]: _dropped, ...rest } = data;
  return rest;
};

function requireVideo(store: CanvasStoreLike, nodeId: string) {
  const n = findNode(store, nodeId);
  if (mediaTypeOf({ id: n.id, type: n.type, data: n.data as Record<string, unknown> }) !== "video") {
    throw new KernelError("UNSUPPORTED_NODE", `"${nodeId}" is not a video.`, "Only video cards and video assets have a trim window and a playback speed — graph.get shows each node's type and kind.");
  }
  return n;
}

/**
 * Rename: the user-set display name (`data.name`). An EMPTY name clears the
 * override on node kinds whose name is derived (generators, notes — the
 * Inspector then shows the prompt / first line again); media and result cards
 * always show a name, so an empty one is refused there.
 */
export function renameNode(nodeId: string, name: string, store: CanvasStoreLike = canvasStore): { name: string | null; changed: boolean } {
  const n = findNode(store, nodeId);
  const clean = name.trim();
  const cat = getNodeType(n.type)?.category;
  const derivable = cat === "generators" || cat === "notes";
  if (!clean && !derivable) throw new KernelError("BAD_PARAMS", "A card needs a name.", "Media and result cards always show one; only generators and notes may clear their override (an empty name shows the derived one again).");
  const raw = (n.data as { name?: unknown }).name;
  const current = typeof raw === "string" ? raw.trim() : "";
  const junk = raw !== undefined && typeof raw !== "string"; // a non-string name is never "the same" — clearing must really remove it (review N12)
  if (current === clean && !junk) return { name: clean || null, changed: false };
  write(store, nodeId, (data) => (clean ? { ...data, name: clean } : without(data, "name")));
  return { name: clean || null, changed: true };
}

/** After a rename that stuck: the Library twin (libraryItemId) follows — the same mirror canvas.renameNode always had. */
export async function mirrorNameToLibrary(nodeId: string, name: string, store: CanvasStoreLike = canvasStore): Promise<void> {
  const n = store.getState().nodes.find((x) => x.id === nodeId);
  const libId = (n?.data as { libraryItemId?: string } | undefined)?.libraryItemId;
  if (!libId || !name) return;
  const { useLibrary } = await import("../library/libraryStore");
  useLibrary.getState().updateItem(libId, { name });
}

/**
 * Trim: validated by TrimSchema, clamped into the clip's known length; a
 * window covering the whole clip is stored as NO trim. Returns what is stored.
 */
export function setTrim(nodeId: string, trim: Trim, store: CanvasStoreLike = canvasStore): { trim: Trim | null; changed: boolean } {
  const n = requireVideo(store, nodeId);
  const parsed = TrimSchema.safeParse(trim);
  if (!parsed.success) throw new KernelError("BAD_PARAMS", "That trim window is not valid.", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  // a clip whose length is still unknown stores the window verbatim — so it must be a real number (review: Infinity would persist)
  if (!Number.isFinite(parsed.data.inSec) || !Number.isFinite(parsed.data.outSec)) throw new KernelError("BAD_PARAMS", "That trim window is not valid.", "inSec and outSec must be finite seconds.");
  const data = n.data as Record<string, unknown>;
  const duration = clipDuration(data as { durationSec?: number; mediaDurationSec?: number });
  let next: Trim = { inSec: parsed.data.inSec, outSec: parsed.data.outSec };
  if (duration) {
    // In may not sit at the end — unless it is 0 on a clip shorter than the minimum span (that one can still be "whole", review S9)
    if (next.inSec > 0 && next.inSec > duration - MIN_TRIM_SPAN) throw new KernelError("BAD_PARAMS", `inSec ${next.inSec}s is at or past the clip's end (${duration}s).`, "The In point must leave room before the end of the clip.");
    next = { inSec: next.inSec, outSec: Math.min(next.outSec, duration) };
  }
  const whole = duration !== null && isWholeClip(next, duration);
  const cur = data.trim as Trim | undefined;
  const same = whole ? cur === undefined : cur !== undefined && Math.abs(cur.inSec - next.inSec) < 1e-6 && Math.abs(cur.outSec - next.outSec) < 1e-6;
  if (same) return { trim: whole ? null : next, changed: false };
  write(store, nodeId, (d) => (whole ? without(d, "trim") : { ...d, trim: next }));
  return { trim: whole ? null : next, changed: true };
}

/** Speed: validated by SpeedSchema; 1× is stored as NO speed. */
export function setSpeed(nodeId: string, speed: number, store: CanvasStoreLike = canvasStore): { speed: number; changed: boolean } {
  const n = requireVideo(store, nodeId);
  const parsed = SpeedSchema.safeParse(speed);
  if (!parsed.success) throw new KernelError("BAD_PARAMS", "That speed is not valid.", parsed.error.issues.map((i) => i.message).join("; "));
  const data = n.data as Record<string, unknown>;
  const cur = typeof data.speed === "number" ? data.speed : undefined;
  const def = isDefaultSpeed(parsed.data);
  const same = def ? cur === undefined : cur !== undefined && Math.abs(cur - parsed.data) < 1e-9;
  if (same) return { speed: parsed.data, changed: false };
  write(store, nodeId, (d) => (def ? without(d, "speed") : { ...d, speed: parsed.data }));
  return { speed: parsed.data, changed: true };
}
