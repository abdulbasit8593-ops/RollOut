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
import { libraryAccess } from "../state/libraryAccess";
import { MIN_TRIM_SPAN, SpeedSchema, TrimSchema, clipDuration, isDefaultSpeed, isWholeClip, type Trim } from "../media/editSchema";
import { AdjustPatchSchema, AdjustSchema, RANGE_NAMES, adjustKey, adjustOf, defaultAdjust, isDefaultAdjust, mergeAdjust, type AdjustParams, type AdjustPatch } from "../media/grade/schema";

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
  const kind = mediaTypeOf({ id: n.id, type: n.type, data: n.data as Record<string, unknown> });
  if (kind !== "video" && kind !== "audio") { // 2026-09-17: sound cards trim and speed too
    throw new KernelError("UNSUPPORTED_NODE", `"${nodeId}" is not a video or audio card.`, "Only video and audio cards have a trim window and a playback speed — graph.get shows each node's type and kind.");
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
  libraryAccess().store.getState().updateItem(libId, { name }); // FP1-6: through the seam — a no-op while the plugin is off
}

const cleanList = (v: unknown): string[] | undefined => (Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim()).filter(Boolean))] : undefined);

/** 2026-09-16: #tags and @categories on a node (media only); one snapshot when something changed */
export function setNodeTags(nodeId: string, patch: { tags?: string[]; categories?: string[] }, store: CanvasStoreLike = canvasStore): { tags: string[]; categories: string[]; changed: boolean } {
  const n = findNode(store, nodeId);
  if (!mediaTypeOf({ id: n.id, type: n.type, data: n.data as Record<string, unknown> })) throw new KernelError("UNSUPPORTED_NODE", "Tags and categories belong to media cards.", "");
  const d = n.data as { tags?: unknown; categories?: unknown };
  const tags = cleanList(patch.tags) ?? cleanList(d.tags) ?? [];
  const categories = cleanList(patch.categories) ?? cleanList(d.categories) ?? [];
  const same = JSON.stringify(tags) === JSON.stringify(cleanList(d.tags) ?? []) && JSON.stringify(categories) === JSON.stringify(cleanList(d.categories) ?? []);
  if (same) return { tags, categories, changed: false };
  write(store, nodeId, (data) => {
    const next = { ...data } as Record<string, unknown>;
    if (tags.length) next.tags = tags;
    else delete next.tags;
    if (categories.length) next.categories = categories;
    else delete next.categories;
    return next;
  });
  return { tags, categories, changed: true };
}

/** the Library twin follows the tags — the same mirror a rename has */
export function mirrorTagsToLibrary(nodeId: string, tags: string[], categories: string[], store: CanvasStoreLike = canvasStore): void {
  const n = store.getState().nodes.find((x) => x.id === nodeId);
  const libId = (n?.data as { libraryItemId?: string } | undefined)?.libraryItemId;
  if (!libId) return;
  libraryAccess().store.getState().updateItem(libId, { tags, categories });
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

/* ------------------------------ the colour grade (FP1-3) ------------------------------ */

function requireMedia(store: CanvasStoreLike, nodeId: string) {
  const n = findNode(store, nodeId);
  if (mediaTypeOf({ id: n.id, type: n.type, data: n.data as Record<string, unknown> }) === null) {
    throw new KernelError("UNSUPPORTED_NODE", `"${nodeId}" carries no media.`, "Only image and video cards and assets take a colour grade — graph.get shows each node's type and kind.");
  }
  return n;
}

/** value equality in schema order (never the 32-bit hash — a cache key must not decide a write) */
const sameGrade = (a: AdjustParams, b: AdjustParams) => adjustKey(a) === adjustKey(b);

/** store the grade, or clear the key when it equals the default (absent = identity) */
function writeGrade(store: CanvasStoreLike, nodeId: string, next: AdjustParams): { adjust: AdjustParams | null; changed: boolean } {
  const n = findNode(store, nodeId);
  const cur = adjustOf((n.data as { adjust?: unknown }).adjust);
  const isDefault = isDefaultAdjust(next);
  // a malformed stored grade reads as identity but is NOT identity bytes — writing the default over it must still clear the key
  const storedIsDefault = (n.data as { adjust?: unknown }).adjust === undefined;
  if (sameGrade(cur, next) && (!isDefault || storedIsDefault)) return { adjust: isDefault ? null : next, changed: false };
  write(store, nodeId, (d) => (isDefault ? without(d, "adjust") : { ...d, adjust: next }));
  return { adjust: isDefault ? null : next, changed: true };
}

/** `adjust.set`: a deep-partial patch over the stored grade, validated whole; one snapshot on a real change */
export function setAdjust(nodeId: string, patch: AdjustPatch, store: CanvasStoreLike = canvasStore): { adjust: AdjustParams | null; changed: boolean } {
  const n = requireMedia(store, nodeId);
  const p = AdjustPatchSchema.safeParse(patch);
  if (!p.success) throw new KernelError("BAD_PARAMS", "That grade patch is not valid.", p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const merged = AdjustSchema.safeParse(mergeAdjust(adjustOf((n.data as { adjust?: unknown }).adjust), p.data));
  if (!merged.success) throw new KernelError("BAD_PARAMS", "That grade is out of range.", merged.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return writeGrade(store, nodeId, merged.data);
}

export type AdjustGroup = "color" | "lightness" | "effects" | "hsl" | "all";

/** `adjust.reset`: a group's values back to identity (its enable flag kept), or everything */
export function resetAdjust(nodeId: string, group: AdjustGroup = "all", store: CanvasStoreLike = canvasStore): { adjust: AdjustParams | null; changed: boolean } {
  const n = requireMedia(store, nodeId);
  const cur = adjustOf((n.data as { adjust?: unknown }).adjust);
  const fresh = defaultAdjust();
  let next: AdjustParams;
  if (group === "all") next = fresh;
  else if (group === "hsl") next = { ...cur, hsl: { enabled: cur.hsl.enabled, ranges: fresh.hsl.ranges } };
  else next = { ...cur, [group]: fresh[group] };
  return writeGrade(store, nodeId, next);
}

/** `adjust.setEnabled`: the Adjust or HSL bypass */
export function setAdjustEnabled(nodeId: string, section: "adjust" | "hsl", enabled: boolean, store: CanvasStoreLike = canvasStore): { adjust: AdjustParams | null; changed: boolean } {
  const n = requireMedia(store, nodeId);
  const cur = adjustOf((n.data as { adjust?: unknown }).adjust);
  const next: AdjustParams = section === "adjust" ? { ...cur, enabled } : { ...cur, hsl: { ...cur.hsl, enabled } };
  return writeGrade(store, nodeId, next);
}

/** the grade clipboard (module state, session only) — `adjust.copy` / `adjust.paste`; 2026-09-17: a WHOLE grade, or a PARTIAL patch (copied parameters) */
let clipboard: { full: AdjustParams } | { patch: AdjustPatch; labels: string[] } | null = null;

/** "color.temp" / "hsl.ranges.blue.hue" → the patch carrying that one value of the grade */
export function pathPatch(a: AdjustParams, path: string): AdjustPatch {
  const parts = path.split(".");
  if (parts[0] === "hsl" && parts[1] === "ranges" && parts.length === 4) {
    const range = parts[2] as keyof AdjustParams["hsl"]["ranges"];
    const key = parts[3] as keyof AdjustParams["hsl"]["ranges"][typeof range];
    return { hsl: { ranges: { [range]: { [key]: a.hsl.ranges[range][key] } } } } as AdjustPatch;
  }
  const [group, key] = parts as [keyof AdjustParams, string];
  const g = a[group] as Record<string, number>;
  if (typeof g !== "object" || typeof g[key] !== "number") throw new KernelError("BAD_PARAMS", `No grade parameter "${path}".`, "Paths look like color.temp, lightness.exposure, effects.vignette or hsl.ranges.blue.hue.");
  return { [group]: { [key]: g[key] } } as AdjustPatch;
}

export function copyAdjust(nodeId: string, store: CanvasStoreLike = canvasStore, paths?: string[]): AdjustParams {
  const n = requireMedia(store, nodeId);
  const grade = structuredClone(adjustOf((n.data as { adjust?: unknown }).adjust));
  if (paths && paths.length) {
    // the named parameters only, merged into one patch (copies of several add up)
    const prev = clipboard && "patch" in clipboard ? clipboard : null;
    let patch: AdjustPatch = prev?.patch ?? {};
    for (const p of paths) patch = mergePatchesShallow(patch, pathPatch(grade, p));
    clipboard = { patch, labels: [...new Set([...(prev?.labels ?? []), ...paths])] };
  } else clipboard = { full: grade };
  return grade;
}

/** two deep-partial grade patches, the second over the first */
function mergePatchesShallow(a: AdjustPatch, b: AdjustPatch): AdjustPatch {
  const out = structuredClone(a) as Record<string, unknown>;
  for (const [k, v] of Object.entries(b)) {
    if (k === "hsl") {
      const hb = v as { enabled?: boolean; ranges?: Record<string, Record<string, number>> };
      const ha = (out.hsl ?? {}) as { enabled?: boolean; ranges?: Record<string, Record<string, number>> };
      out.hsl = { ...ha, ...(hb.enabled !== undefined ? { enabled: hb.enabled } : {}), ...(hb.ranges ? { ranges: Object.fromEntries(Object.entries({ ...ha.ranges, ...hb.ranges }).map(([r, vals]) => [r, { ...ha.ranges?.[r], ...vals }])) } : {}) };
    } else if (typeof v === "object" && v !== null) out[k] = { ...(out[k] as object), ...v };
    else out[k] = v;
  }
  return out as AdjustPatch;
}

/** what the clipboard holds, for the menus: null, the whole grade, or the copied parameter paths */
export function adjustClipboardLabels(): string[] | "grade" | null {
  if (!clipboard) return null;
  return "full" in clipboard ? "grade" : clipboard.labels;
}

export function hasAdjustClipboard(): boolean {
  return clipboard !== null;
}

/** tests only — the clipboard is module state */
export function clearAdjustClipboard(): void {
  clipboard = null;
}

/** paste onto every media node named — ONE snapshot for the whole paste (one user action) */
export function pasteAdjust(nodeIds: string[], store: CanvasStoreLike = canvasStore): { applied: number; adjust: AdjustParams | null } {
  if (!clipboard) throw new KernelError("EMPTY_CLIPBOARD", "No grade has been copied yet.", "Run adjust.copy on a graded node first.");
  if ("patch" in clipboard) {
    // copied parameters: each node's own grade with those values over it — one snapshot for the whole paste
    const patch = clipboard.patch;
    const targets = nodeIds.map((id) => requireMedia(store, id));
    const nexts = new Map<string, AdjustParams>();
    for (const n of targets) {
      const cur = adjustOf((n.data as { adjust?: unknown }).adjust);
      const merged = mergeAdjust(cur, patch);
      if (!sameGrade(cur, merged)) nexts.set(n.id, merged);
    }
    if (nexts.size === 0) return { applied: 0, adjust: null };
    store.getState().snapshot();
    store.getState().mutate(
      (d) => ({
        nodes: d.nodes.map((n) => {
          const next = nexts.get(n.id);
          if (!next) return n;
          return { ...n, data: isDefaultAdjust(next) ? without(n.data as Record<string, unknown>, "adjust") : { ...(n.data as Record<string, unknown>), adjust: next } };
        }),
        edges: d.edges,
      }),
      { snapshot: false },
    );
    return { applied: nexts.size, adjust: null };
  }
  const grade = structuredClone(clipboard.full);
  const isDefault = isDefaultAdjust(grade);
  const targets = nodeIds.map((id) => requireMedia(store, id)).filter((n) => !sameGrade(adjustOf((n.data as { adjust?: unknown }).adjust), grade));
  if (targets.length === 0) return { applied: 0, adjust: isDefault ? null : grade };
  const ids = new Set(targets.map((n) => n.id));
  store.getState().snapshot();
  store.getState().mutate(
    (d) => ({
      nodes: d.nodes.map((n) => (ids.has(n.id) ? { ...n, data: isDefault ? without(n.data as Record<string, unknown>, "adjust") : { ...(n.data as Record<string, unknown>), adjust: structuredClone(grade) } } : n)),
      edges: d.edges,
    }),
    { snapshot: false },
  );
  return { applied: targets.length, adjust: isDefault ? null : grade };
}

/** the HSL range names, for the commands' enum */
export const HSL_RANGE_NAMES = RANGE_NAMES;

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
