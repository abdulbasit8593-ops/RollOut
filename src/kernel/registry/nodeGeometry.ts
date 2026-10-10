/**
 * Node geometry (the node standard, S1): the PURE maths behind a card's box
 * and its ports. No DOM, no React, no @xyflow — the canvas's `createNode`
 * turns these numbers into React Flow's `width` / `height` / `handles`, and a
 * scene renderer could draw and hit-test from the same numbers.
 *
 * - `sizeFor(m, data, content?)` — the box, from the manifest's `ui.size`
 * - `bodyRect(m, box, data?)`    — the box minus a bar header and chrome rows
 * - `portLayout(m, data, box)`   — where every MANIFEST port sits (integers, node-relative)
 * - `portLayoutForHandles`       — the same rule for an I20 placeholder (ports from its stored edges)
 * - `sizeDeps(m)`                — the data fields `sizeFor` reads (a patch touching one re-derives)
 *
 * The rules, exactly:
 * - `fixed` / `auto` size the WHOLE box (a bar header is inside it); `media` /
 *   `buckets` size the PICTURE, and chrome rows plus a bar header are ADDED.
 * - `width`: a fixed width w; the height is w / r (the clamped ratio, rounded)
 *   with the chrome rows ADDED and a bar header INSIDE the ratio height (it is
 *   taken from the picture — today's word-timeline card: 320 wide, the
 *   picture at most 1.2 x its width, a 64 px word strip under it).
 * - `media` (equal area): r = the clamped ratio; w = sqrt(area*r), h = area/w;
 *   a long edge over maxLong scales both down; a short edge under minShort
 *   scales both up (then the long edge is re-capped). The width rounds to
 *   nearest; the height is the larger of the exact height and the height that
 *   keeps the ratio at the rounded width, rounded — rounding never takes
 *   picture height away. 9:16 -> 177x316, 16:9 -> 316x178, 1:1 -> 237x237.
 * - `buckets`: the bucket with the largest minRatio <= r (today's cards:
 *   landscape 272x189 from ratio 1, portrait 172x330 below it).
 * - A ratio comes from `fromData` (two positive numbers), else `aspectField`
 *   ("A:B"), else — `pending` box when declared, or the `fallback` ratio.
 * - Ports: an annotation in-port sits at the TOP centre, other in-ports on the
 *   LEFT edge, out-ports on the RIGHT edge; each side stacks in declaration
 *   order around the body's middle, PORT_GAP apart, clamped PORT_INSET inside
 *   the body. Ghost ports (activeWhen false) KEEP their slot, so a mode toggle
 *   never moves an anchor.
 */
import type { NodeTypeManifest, PortSpec } from "../protocol/manifests";
import { matchesCond, NOTE_IN, type RatioSource, type SimpleSize, type SizePolicy } from "../protocol/nodeUi";
import { resolvePortType } from "./nodeTypes";

/** One port size, canvas px (the hit area is larger in CSS). */
export const PORT = 12;
/** Centre-to-centre distance between stacked ports on one side. */
export const PORT_GAP = 28;
/** A stacked port never sits closer than this to the body's top or bottom edge. */
export const PORT_INSET = 4;
/** The bar header's height (a `bar` header on a picture-sized card is ADDED to the box). */
export const HEADER_BAR_H = 28;
/** The ratio clamp when a RatioSource declares none: panoramas and slivers stay readable. */
export const DEFAULT_RATIO_CLAMP: readonly [number, number] = [0.4, 2.5];
/** The box of a node whose type has no manifest and no stored size (I20). */
export const UNKNOWN_BOX: Readonly<Box> = Object.freeze({ w: 240, h: 132 });

export interface Box {
  w: number;
  h: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type PortSide = "left" | "right" | "top";
export interface PortPlace {
  id: string;
  direction: "in" | "out";
  side: PortSide;
  /** TOP-LEFT of the PORT box, node-relative, integers */
  x: number;
  y: number;
  /** the RESOLVED data type (an asset's out is image | video | audio); "unknown" for a placeholder's handle */
  dataType: string;
  /** kernel-owned (result edges only) */
  system: boolean;
  /** false = a ghost: mounted, invisible, not connectable; its slot is kept */
  active: boolean;
}

type Data = Readonly<Record<string, unknown>>;

const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/** The media's width / height from data, before any clamp; null when nothing resolves. */
export function ratioOf(src: RatioSource, data: Data): number | null {
  if (src.fromData) {
    const w = data[src.fromData[0]];
    const h = data[src.fromData[1]];
    if (positive(w) && positive(h)) return w / h;
  }
  if (src.aspectField) {
    const a = data[src.aspectField];
    if (typeof a === "string") {
      const m = /^\s*(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)\s*$/.exec(a);
      if (m && Number(m[1]) > 0 && Number(m[2]) > 0) return Number(m[1]) / Number(m[2]);
    }
  }
  return null;
}

function clampRatio(src: RatioSource, r: number): number {
  const [lo, hi] = src.clamp ?? DEFAULT_RATIO_CLAMP;
  return Math.min(hi, Math.max(lo, r));
}

/** The picture box of the equal-area rule at a (clamped) ratio. */
export function equalAreaBox(p: { area: number; maxLong: number; minShort: number }, r: number): Box {
  let w = Math.sqrt(p.area * r);
  let h = p.area / w;
  const long = Math.max(w, h);
  if (long > p.maxLong) {
    const k = p.maxLong / long;
    w *= k;
    h *= k;
  }
  const short = Math.min(w, h);
  if (short < p.minShort) {
    const k = p.minShort / short;
    w *= k;
    h *= k;
  }
  w = Math.min(w, p.maxLong);
  h = Math.min(h, p.maxLong);
  const W = Math.round(w);
  const H = Math.round(Math.min(p.maxLong, Math.max(h, (W * h) / w)));
  return { w: Math.max(1, W), h: Math.max(1, H) };
}

/** A switch policy resolved to the simple rule this node's data picks. */
export function resolveSize(policy: SizePolicy, data: Data): SimpleSize {
  if (policy.mode !== "switch") return policy;
  const v = data[policy.field];
  return (typeof v === "string" && Object.prototype.hasOwnProperty.call(policy.cases, v) ? policy.cases[v] : undefined) ?? policy.default;
}

function pictureBox(s: Extract<SimpleSize, { mode: "media" | "buckets" }>, data: Data): Box {
  const raw = ratioOf(s.ratio, data);
  if (raw === null && s.pending) return { w: s.pending.w, h: s.pending.h };
  const r = clampRatio(s.ratio, raw ?? s.ratio.fallback);
  if (s.mode === "media") return equalAreaBox(s, r);
  const sorted = [...s.buckets].sort((a, b) => a.minRatio - b.minRatio);
  let pick = sorted[0];
  for (const b of sorted) if (b.minRatio <= r) pick = b;
  return { w: pick.w, h: pick.h };
}

/**
 * The box of ONE size rule. `headerBar` = the card has a bar header (added to
 * a picture-sized box; inside a fixed / auto one). `content` = the auto rule's
 * measured height (the whole card's content), clamped into [minH, maxH].
 */
export function sizeOfPolicy(policy: SizePolicy, data: Data, opts: { headerBar?: boolean; content?: { h: number; w?: number } } = {}): Box {
  const s = resolveSize(policy, data);
  switch (s.mode) {
    case "fixed":
      return { w: s.w, h: s.h };
    case "auto": {
      const want = opts.content && Number.isFinite(opts.content.h) ? opts.content.h : s.minH;
      const h = Math.round(Math.min(s.maxH, Math.max(s.minH, want)));
      if (s.minW !== undefined && s.maxW !== undefined) {
        // the width follows the content too (a text label): the measured width, else the rule's starting width
        const wantW = opts.content && opts.content.w !== undefined && Number.isFinite(opts.content.w) ? opts.content.w : s.w;
        return { w: Math.round(Math.min(s.maxW, Math.max(s.minW, wantW))), h };
      }
      return { w: s.w, h };
    }
    case "width": {
      const r = clampRatio(s.ratio, ratioOf(s.ratio, data) ?? s.ratio.fallback);
      const extra = (s.chrome?.top ?? 0) + (s.chrome?.bottom ?? 0);
      return { w: s.w, h: Math.max(1, Math.round(s.w / r)) + extra };
    }
    case "media":
    case "buckets": {
      const pic = pictureBox(s, data);
      const extra = (s.chrome?.top ?? 0) + (s.chrome?.bottom ?? 0) + (opts.headerBar ? HEADER_BAR_H : 0);
      return { w: pic.w, h: pic.h + extra };
    }
  }
}

const hasBar = (m: NodeTypeManifest) => m.ui.header?.variant === "bar";

/**
 * The card's box from its manifest and data. `null` = the type declares no
 * `ui.size` (an apiVersion-1 plugin): its stored size is kept.
 */
export function sizeFor(m: NodeTypeManifest, data: Data, content?: { h: number; w?: number }): Box | null {
  const policy = m.ui.size;
  if (!policy) return null;
  return sizeOfPolicy(policy, data, { headerBar: hasBar(m), content });
}

/** The body: the box minus a bar header (top) and the size rule's chrome rows. */
export function bodyRect(m: NodeTypeManifest, box: Box, data: Data = {}): Rect {
  const s = m.ui.size ? resolveSize(m.ui.size, data) : undefined;
  const chrome = s && (s.mode === "media" || s.mode === "buckets" || s.mode === "width") ? s.chrome : undefined;
  const top = (hasBar(m) ? HEADER_BAR_H : 0) + (chrome?.top ?? 0);
  const bottom = chrome?.bottom ?? 0;
  return { x: 0, y: top, w: box.w, h: Math.max(0, box.h - top - bottom) };
}

/** The side a port sits on: an annotation in-port on top, other in-ports left, out-ports right. */
export function portSide(port: Pick<PortSpec, "direction" | "dataType">): PortSide {
  if (port.direction === "out") return "right";
  return port.dataType === "annotation" ? "top" : "left";
}

/** Offsets of k stacked ports around a centre line, PORT_GAP apart, clamped into [lo, hi]; top-left of the port box. */
function stack(k: number, centre: number, lo: number, hi: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < k; i++) {
    const at = centre + (i - (k - 1) / 2) * PORT_GAP - PORT / 2;
    out.push(Math.round(Math.max(lo, Math.min(hi, at))));
  }
  return out;
}

interface SidePort {
  id: string;
  direction: "in" | "out";
  side: PortSide;
  dataType: string;
  system: boolean;
  active: boolean;
}

function place(ports: readonly SidePort[], box: Box, body: Rect): PortPlace[] {
  const bySide: Record<PortSide, SidePort[]> = { left: [], right: [], top: [] };
  for (const p of ports) bySide[p.side].push(p);
  const at = new Map<SidePort, { x: number; y: number }>();
  const vLo = body.y + PORT_INSET;
  const vHi = body.y + body.h - PORT - PORT_INSET;
  const ys = (k: number) => stack(k, body.y + body.h / 2, vLo, vHi);
  ys(bySide.left.length).forEach((y, i) => at.set(bySide.left[i], { x: Math.round(-PORT / 2), y }));
  ys(bySide.right.length).forEach((y, i) => at.set(bySide.right[i], { x: Math.round(box.w - PORT / 2), y }));
  stack(bySide.top.length, box.w / 2, PORT_INSET, box.w - PORT - PORT_INSET).forEach((x, i) => at.set(bySide.top[i], { x, y: Math.round(-PORT / 2) }));
  return ports.map((p) => ({ ...p, ...at.get(p)! }));
}

/**
 * Where every port of the manifest sits on a box of this size — declaration
 * order, ghosts included (they keep their slot), integer coordinates.
 */
export function portLayout(m: NodeTypeManifest, data: Data, box: Box): PortPlace[] {
  const ui = m.ui.ports ?? {};
  const ports: SidePort[] = m.ports.map((p) => ({
    id: p.id,
    direction: p.direction,
    side: portSide(p),
    dataType: resolvePortType(p, data as Record<string, unknown>),
    system: p.system === true,
    active: matchesCond(ui[p.id]?.activeWhen, data),
  }));
  return place(ports, box, bodyRect(m, box, data));
}

/**
 * The ports of a node whose type has NO manifest (I20): exactly the handles
 * its stored edges name, sided by edge direction (a `note` in-handle on top,
 * like every standard card), stacked over the whole box.
 */
export function portLayoutForHandles(handles: readonly { id: string; direction: "in" | "out" }[], box: Box): PortPlace[] {
  const ports: SidePort[] = handles.map((h) => {
    const dataType = h.direction === "in" && h.id === NOTE_IN.id ? NOTE_IN.dataType : "unknown";
    return { id: h.id, direction: h.direction, side: portSide({ direction: h.direction, dataType }), dataType, system: false, active: true };
  });
  return place(ports, box, { x: 0, y: 0, w: box.w, h: box.h });
}

const depsCache = new WeakMap<NodeTypeManifest, readonly string[]>();

function simpleDeps(s: SimpleSize, into: Set<string>): void {
  if (s.mode !== "media" && s.mode !== "buckets" && s.mode !== "width") return;
  if (s.ratio.fromData) for (const f of s.ratio.fromData) into.add(f);
  if (s.ratio.aspectField) into.add(s.ratio.aspectField);
}

/** The node.data fields `sizeFor` reads (a patch touching one of them re-derives the box). */
export function sizeDeps(m: NodeTypeManifest): readonly string[] {
  const hit = depsCache.get(m);
  if (hit) return hit;
  const out = new Set<string>();
  const p = m.ui.size;
  if (p?.mode === "switch") {
    out.add(p.field);
    for (const c of Object.values(p.cases)) simpleDeps(c, out);
    simpleDeps(p.default, out);
  } else if (p) simpleDeps(p, out);
  const deps = Object.freeze([...out]);
  depsCache.set(m, deps);
  return deps;
}
