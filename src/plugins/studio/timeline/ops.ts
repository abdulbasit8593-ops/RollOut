/**
 * The Studio timeline's EDITING OPERATIONS (FP2-4): every way a document
 * changes, as PURE functions `(doc, ...args) => newDoc`.
 *
 * Words first — an *op* takes a document and returns a NEW one (the input is
 * never touched; unchanged tracks and clips are shared by reference, which is
 * cheap and safe because nothing mutates). The *main track* is the one video
 * track that is gapless under the *magnet* (`doc.settings.magnet`): after any
 * change to it `layoutMain` lays its clips out again, contiguously from 0, in
 * order of start. Every other track — overlays above, audio below — is free
 * placement where clips may never overlap: a placement that would collide is
 * an OVERLAP error, except for the "drop something new" ops (`addClip`,
 * `pasteClips`, `duplicateClips`, `detachAudio`), which look for the nearest
 * free slot at or after the requested time (`freeSlotAfter`). A *locked* track
 * refuses every edit to its clips with LOCKED. *Companions* — clips sharing a
 * `groupId` (always) or a `linkId` (while `settings.linkage` is on) — move
 * together, each on its own track, and the whole move fails if any of them
 * cannot go.
 *
 * Times are seconds rounded to the millisecond (`round`), and a clip's end for
 * collision purposes is the ROUNDED end (`endOf`), so ms-precise starts and
 * float-length durations never disagree by a hair. The store stamps
 * `updatedAt`; ops leave it alone. No React, no store, no DOM — tests pin every
 * op headless (tests/timeline.ops.test.ts).
 */
import type { z } from "zod";
import type { MediaHandle } from "../../../kernel/protocol/media";
import { AdjustPatchSchema, AdjustSchema, adjustOf, isDefaultAdjust, isIdentity, mergeAdjust, type AdjustParams, type AdjustPatch } from "../../../media/grade/schema";
import { newId } from "../../../utils/ids";
import {
  CropSchema,
  DEFAULT_FPS,
  DEFAULT_FRAME,
  DEFAULT_SETTINGS,
  DEFAULT_TEXT,
  IDENTITY_TRANSFORM,
  IMAGE_DEFAULT_SEC,
  KeyPropsSchema,
  MIN_CLIP_SEC,
  SPEED_MAX,
  SPEED_MIN,
  SettingsSchema,
  TEXT_DEFAULT_SEC,
  TIMELINE_SCHEMA_VERSION,
  TextStyleSchema,
  TransformSchema,
  TransitionSchema,
  clipDuration,
  clipEnd,
  findClip,
  findTrack,
  mainTrack,
  round,
  sortClips,
} from "./model";
import type { Clip, ClipKind, CompoundContent, Crop, KeyProps, Keyframe, TextStyle, TimelineDoc, TimelineSettings, Track, TrackKind, Transform, Transition } from "./model";

/* ------------------------------------------------------------------ errors */

export type TimelineOpCode = "NOT_FOUND" | "BAD_PARAMS" | "OVERLAP" | "LOCKED";

export class TimelineOpError extends Error {
  readonly code: TimelineOpCode;
  readonly detail?: string;
  constructor(code: TimelineOpCode, message: string, detail?: string) {
    super(message);
    this.name = "TimelineOpError";
    this.code = code;
    if (detail !== undefined) this.detail = detail;
  }
}

function fail(code: TimelineOpCode, message: string, detail?: string): never {
  throw new TimelineOpError(code, message, detail);
}

/* ------------------------------------------------------------------ constants + small helpers */

/** float slack for comparing millisecond-rounded times (never a tolerance for real overlaps) */
const EPS = 1e-9;
/** the default marker colours, cycled by count */
export const MARKER_COLORS = ["#e6e6e6", "#e57373", "#f2c14e", "#6fbf8a", "#5fd3c4", "#b39ddb"] as const;

const TRACK_KIND_FOR: Record<ClipKind, TrackKind> = { video: "video", image: "video", audio: "audio", text: "text", compound: "video" };
const TRACK_LABEL: Record<TrackKind, string> = { video: "Video", text: "Text", audio: "Audio" };
const KINDS: ClipKind[] = ["video", "image", "audio", "text", "compound"];

/** an image or text clip has no source time: inSec stays 0, outSec IS its duration, speed 1 */
const isFixed = (kind: ClipKind) => kind === "image" || kind === "text";
/** 2026-09-13: an AUDIO clip may also sit on a video track (the picture is black there, the sound plays) */
export const kindFits = (track: TrackKind, clip: ClipKind) => TRACK_KIND_FOR[clip] === track || (clip === "audio" && track === "video");
export const TRACK_MIN_H = 24;
export const TRACK_MAX_H = 240;
const isMagnetMain = (doc: TimelineDoc, track: Track) => !!track.main && doc.settings.magnet;
/** the rounded end — the value every collision test uses */
const endOf = (c: Clip) => round(clipEnd(c));
const midpoint = (c: Clip) => c.startSec + clipDuration(c) / 2;
const byAt = (a: Keyframe, b: Keyframe) => a.atSec - b.atSec;
const unique = (ids: string[]) => [...new Set(ids)];
const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** a shallow copy without the keys whose value is undefined (keeps persisted docs tidy) */
function compact<T extends object>(o: T): T {
  const out = { ...o } as Record<string, unknown>;
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out as T;
}

function without<T extends object, K extends keyof T>(o: T, ...keys: K[]): Omit<T, K> {
  const out = { ...o } as Record<string, unknown>;
  for (const k of keys) delete out[k as string];
  return out as Omit<T, K>;
}

function parse<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const r = schema.safeParse(value);
  if (!r.success) fail("BAD_PARAMS", `${what}: ${r.error.issues.map((i) => `${i.path.join(".") || "value"} ${i.message}`).join("; ")}`);
  return r.data;
}

function inRange(n: unknown, lo: number, hi: number, what: string): number {
  if (!finite(n) || n < lo || n > hi) fail("BAD_PARAMS", `${what} must be between ${lo} and ${hi}`, String(n));
  return n;
}

function cleanName(name: unknown, what: string): string {
  const n = typeof name === "string" ? name.trim() : "";
  if (!n) fail("BAD_PARAMS", `${what} needs a name`);
  return n;
}

function getTrack(doc: TimelineDoc, trackId: string): Track {
  const t = findTrack(doc, trackId);
  if (!t) fail("NOT_FOUND", `no track ${trackId}`, trackId);
  return t;
}

function getClip(doc: TimelineDoc, clipId: string): { track: Track; clip: Clip; index: number } {
  const hit = findClip(doc, clipId);
  if (!hit) fail("NOT_FOUND", `no clip ${clipId}`, clipId);
  return hit;
}

function assertUnlocked(track: Track): void {
  if (track.locked) fail("LOCKED", `track "${track.name}" is locked`, track.id);
}

/** the doc with one track replaced (clips re-sorted — the invariant every op keeps) */
function withTrack(doc: TimelineDoc, track: Track): TimelineDoc {
  const sorted = { ...track, clips: sortClips(track.clips) };
  return { ...doc, tracks: doc.tracks.map((t) => (t.id === track.id ? sorted : t)) };
}

function replaceClip(track: Track, next: Clip): Track {
  return { ...track, clips: track.clips.map((c) => (c.id === next.id ? next : c)) };
}

/** map every clip; tracks whose clips all came back identical are shared, not copied */
function mapClips(doc: TimelineDoc, fn: (clip: Clip, track: Track) => Clip): TimelineDoc {
  return {
    ...doc,
    tracks: doc.tracks.map((t) => {
      let changed = false;
      const clips = t.clips.map((c) => {
        const n = fn(c, t);
        if (n !== c) changed = true;
        return n;
      });
      return changed ? { ...t, clips: sortClips(clips) } : t;
    }),
  };
}

function trackEnd(track: Track): number {
  let end = 0;
  for (const c of track.clips) end = Math.max(end, endOf(c));
  return end;
}

/** lay an ORDERED list out contiguously from 0 (the magnet's rule) — accumulating on rounded starts so each end equals the next start exactly */
function layoutOrdered(clips: Clip[]): Clip[] {
  let cursor = 0;
  return clips.map((c) => {
    const startSec = cursor;
    cursor = round(cursor + clipDuration(c));
    return c.startSec === startSec ? c : { ...c, startSec };
  });
}

/**
 * where dropped clips land on the main track: each incoming clip goes after
 * every existing clip whose MIDPOINT is before the incoming start (CapCut's
 * drop rule — the dragged clip's left edge past the neighbour's middle swaps
 * them); incoming clips keep their mutual order by start
 */
function mergeByPosition(others: Clip[], incoming: Clip[]): Clip[] {
  const rest = [...others].sort((a, b) => a.startSec - b.startSec);
  const movers = [...incoming].sort((a, b) => a.startSec - b.startSec);
  const out: Clip[] = [];
  let m = 0;
  for (const o of rest) {
    const mid = midpoint(o);
    while (m < movers.length && movers[m].startSec <= mid + EPS) out.push(movers[m++]);
    out.push(o);
  }
  while (m < movers.length) out.push(movers[m++]);
  return out;
}

/**
 * put `incoming` clips (carrying their wanted startSec) on `track`, dropping
 * `removeIds` first: main + magnet → by position then relaid; otherwise each
 * clip must fit (`free`: slide to the nearest free slot at or after its start;
 * else the exact start or OVERLAP)
 */
function placeClips(doc: TimelineDoc, track: Track, incoming: Clip[], opts: { removeIds?: string[]; free?: boolean } = {}): TimelineDoc {
  const gone = new Set([...(opts.removeIds ?? []), ...incoming.map((c) => c.id)]);
  const others = track.clips.filter((c) => !gone.has(c.id));
  if (isMagnetMain(doc, track)) return withTrack(doc, { ...track, clips: layoutOrdered(mergeByPosition(others, incoming)) });
  const clips = [...others];
  for (const c of sortClips(incoming)) {
    const dur = clipDuration(c);
    const probe = { ...track, clips };
    const startSec = opts.free ? freeSlotAfter(probe, c.startSec, dur) : c.startSec;
    if (overlapsTrack(probe, startSec, round(startSec + dur))) fail("OVERLAP", `"${c.name}" would overlap a clip on "${track.name}"`, c.id);
    clips.push(startSec === c.startSec ? c : { ...c, startSec });
  }
  return withTrack(doc, { ...track, clips });
}

/** every clip ≠ `clip` that moves with it: its group (always) and its link (while linkage is on) */
function companionsOf(doc: TimelineDoc, clip: Clip): { track: Track; clip: Clip }[] {
  const out: { track: Track; clip: Clip }[] = [];
  for (const track of doc.tracks)
    for (const c of track.clips) {
      if (c.id === clip.id) continue;
      const grouped = !!clip.groupId && c.groupId === clip.groupId;
      const linked = doc.settings.linkage && !!clip.linkId && c.linkId === clip.linkId;
      if (grouped || linked) out.push({ track, clip: c });
    }
  return out;
}

/** the clips an "at the playhead" op touches: the given ids (NOT_FOUND / LOCKED) or every clip on every unlocked track */
function targetClips(doc: TimelineDoc, clipIds?: string[]): { track: Track; clip: Clip }[] {
  if (clipIds)
    return unique(clipIds).map((id) => {
      const hit = getClip(doc, id);
      assertUnlocked(hit.track);
      return hit;
    });
  return doc.tracks.filter((t) => !t.locked).flatMap((t) => t.clips.map((clip) => ({ track: t, clip })));
}

/** sec is strictly inside the clip with at least a minimum clip on both sides (a split can happen there) */
function containsStrictly(c: Clip, sec: number): boolean {
  return sec > c.startSec + MIN_CLIP_SEC - EPS && sec < endOf(c) - MIN_CLIP_SEC + EPS;
}

/** cut one clip at timeline second `sec`: the head keeps the id / name / transitionIn, the tail is new; keyframes are divided and the tail's re-based */
function splitClip(clip: Clip, sec: number): { head: Clip; tail: Clip } {
  const local = sec - clip.startSec;
  const cut = round(clip.inSec + local * clip.speed);
  const fixed = isFixed(clip.kind);
  const head: Clip = { ...clip, outSec: cut, keyframes: clip.keyframes.filter((k) => k.atSec < local - EPS) };
  const tail: Clip = {
    ...without(clip, "transitionIn"),
    id: newId("clip"),
    startSec: sec,
    inSec: fixed ? 0 : cut,
    outSec: fixed ? round(clip.outSec - cut) : clip.outSec,
    keyframes: clip.keyframes.filter((k) => k.atSec >= local - EPS).map((k) => ({ ...k, atSec: round(Math.max(0, k.atSec - local)) })),
  };
  return { head, tail };
}

/** a fresh copy: new id, new keyframe ids, no group / link; a compound clip's nested clips get fresh ids too (they must stay unique) */
function cloneClip(clip: Omit<Clip, "id" | "groupId" | "linkId">): Clip {
  const base = without(clip as Clip, "id", "groupId", "linkId");
  const out: Clip = { ...base, id: newId("clip"), keyframes: clip.keyframes.map((k) => ({ ...k, id: newId("kf"), props: { ...k.props } })) };
  if (clip.compound) out.compound = { tracks: clip.compound.tracks.map((t) => ({ ...t, id: newId("trk"), clips: t.clips.map((c) => cloneClip(c)) })) };
  return out;
}

function newTrack(kind: TrackKind, name: string, main = false): Track {
  const t: Track = { id: newId("trk"), kind, name, muted: false, hidden: false, locked: false, clips: [] };
  return main ? { ...t, main: true } : t;
}

/* ------------------------------------------------------------------ exported geometry helpers */

/** true when [startSec, endSec) collides with any clip on the track other than `exceptIds` */
export function overlapsTrack(track: Track, startSec: number, endSec: number, exceptIds: string[] = []): boolean {
  const ex = new Set(exceptIds);
  for (const c of track.clips) {
    if (ex.has(c.id)) continue;
    if (c.startSec < endSec - EPS && startSec < endOf(c) - EPS) return true;
  }
  return false;
}

/** the first start ≥ sec where a clip of durationSec fits before the next clip (the end of the track always fits) */
export function freeSlotAfter(track: Track, sec: number, durationSec: number, exceptIds: string[] = []): number {
  const ex = new Set(exceptIds);
  let start = round(Math.max(0, sec));
  if (durationSec <= 0) return start;
  const clips = sortClips(track.clips.filter((c) => !ex.has(c.id)));
  for (const c of clips) {
    const cEnd = endOf(c);
    if (cEnd <= start + EPS) continue; // wholly before the candidate
    if (c.startSec >= round(start + durationSec) - EPS) break; // the candidate fits before this clip
    start = cEnd; // slide past it and keep looking
  }
  return start;
}

/* ------------------------------------------------------------------ documents */

export function createDoc(p: { id: string; projectId: string; name: string; now: number; fps?: number; width?: number; height?: number; origin?: { canvasId: string; nodeId?: string; preview?: boolean } }): TimelineDoc {
  return {
    ...(p.origin ? { origin: p.origin } : {}),
    schemaVersion: TIMELINE_SCHEMA_VERSION,
    id: p.id,
    projectId: p.projectId,
    name: cleanName(p.name, "a timeline"),
    fps: p.fps === undefined ? DEFAULT_FPS : inRange(p.fps, 1, 120, "fps"),
    width: p.width === undefined ? DEFAULT_FRAME.width : inRange(p.width, 16, 8192, "width"),
    height: p.height === undefined ? DEFAULT_FRAME.height : inRange(p.height, 16, 8192, "height"),
    tracks: [newTrack("video", "Main", true), newTrack("audio", "Audio 1")],
    markers: [],
    settings: { ...DEFAULT_SETTINGS },
    createdAt: p.now,
    updatedAt: p.now,
  };
}

/** a v1 Studio "sequence" (an ordered list of clips) becomes a timeline: one main track laid out contiguously + an empty audio track; never throws — odd ranges are sanitised, never dropped */
export function migrateV1(seq: {
  id: string;
  projectId: string;
  name: string;
  clips: { handle: MediaHandle; nodeId?: string; name: string; posterKey?: string; durationSec?: number; requested: boolean; in?: number; out?: number }[];
  createdAt: number;
  updatedAt: number;
}): TimelineDoc {
  const clips: Clip[] = seq.clips.map((c) => {
    const src = finite(c.durationSec) && c.durationSec > 0 ? round(c.durationSec) : undefined;
    let inSec = finite(c.in) ? round(Math.max(0, c.in)) : 0;
    let outSec = finite(c.out) ? round(c.out) : (src ?? 5);
    if (src !== undefined) outSec = Math.min(outSec, src);
    if (outSec - inSec < MIN_CLIP_SEC) {
      inSec = 0;
      outSec = Math.max(src ?? outSec, MIN_CLIP_SEC);
    }
    return compact({
      id: newId("clip"),
      kind: "video" as const,
      name: typeof c.name === "string" && c.name.trim() ? c.name.trim() : "Clip",
      handle: c.handle,
      nodeId: c.nodeId,
      posterKey: c.posterKey,
      sourceDurationSec: src,
      requested: c.requested ? true : undefined,
      startSec: 0,
      inSec,
      outSec,
      speed: 1,
      volume: 1,
      muted: false,
      opacity: 1,
      transform: { ...IDENTITY_TRANSFORM },
      enabled: true,
      keyframes: [],
    });
  });
  const main = { ...newTrack("video", "Main", true), clips: layoutOrdered(clips) };
  return {
    schemaVersion: TIMELINE_SCHEMA_VERSION,
    id: seq.id,
    projectId: seq.projectId,
    name: seq.name,
    fps: DEFAULT_FPS,
    width: DEFAULT_FRAME.width,
    height: DEFAULT_FRAME.height,
    tracks: [main, newTrack("audio", "Audio 1")],
    markers: [],
    settings: { ...DEFAULT_SETTINGS },
    createdAt: seq.createdAt,
    updatedAt: seq.updatedAt,
  };
}

export function setDocProps(doc: TimelineDoc, patch: { name?: string; fps?: number; width?: number; height?: number }): TimelineDoc {
  const out: TimelineDoc = { ...doc };
  if (patch.name !== undefined) out.name = cleanName(patch.name, "a timeline");
  if (patch.fps !== undefined) out.fps = inRange(patch.fps, 1, 120, "fps");
  if (patch.width !== undefined) out.width = Math.round(inRange(patch.width, 16, 8192, "width"));
  if (patch.height !== undefined) out.height = Math.round(inRange(patch.height, 16, 8192, "height"));
  return out;
}

export function setSettings(doc: TimelineDoc, patch: Partial<TimelineSettings>): TimelineDoc {
  const p = compact(parse(SettingsSchema, patch, "settings"));
  const out: TimelineDoc = { ...doc, settings: { ...doc.settings, ...p } };
  return p.magnet === true ? layoutMain(out) : out;
}

/** the ruler's In / Out range; null clears a point, undefined leaves it */
export function setInOut(doc: TimelineDoc, range: { inSec?: number | null; outSec?: number | null }): TimelineDoc {
  const out: TimelineDoc = { ...doc };
  if (range.inSec === null) delete out.inSec;
  else if (range.inSec !== undefined) out.inSec = round(inRange(range.inSec, 0, Number.MAX_SAFE_INTEGER, "inSec"));
  if (range.outSec === null) delete out.outSec;
  else if (range.outSec !== undefined) out.outSec = round(inRange(range.outSec, 0, Number.MAX_SAFE_INTEGER, "outSec"));
  if (out.inSec !== undefined && out.outSec !== undefined && out.inSec >= out.outSec) fail("BAD_PARAMS", "the In point must be before the Out point");
  return out;
}

/* ------------------------------------------------------------------ tracks */

/** the index of the main track (the boundary between overlays above and audio below); the first audio track when a doc has none */
function boundaryIndex(doc: TimelineDoc): number {
  const mi = doc.tracks.findIndex((t) => t.main);
  if (mi !== -1) return mi;
  const ai = doc.tracks.findIndex((t) => t.kind === "audio");
  return ai === -1 ? doc.tracks.length : ai;
}

export function addTrack(doc: TimelineDoc, kind: TrackKind, opts: { name?: string; index?: number } = {}): { doc: TimelineDoc; trackId: string } {
  if (!(kind in TRACK_LABEL)) fail("BAD_PARAMS", `unknown track kind ${String(kind)}`);
  const hasMain = doc.tracks.some((t) => t.main);
  const boundary = boundaryIndex(doc);
  const count = doc.tracks.filter((t) => t.kind === kind).length;
  const name = opts.name !== undefined ? cleanName(opts.name, "a track") : `${TRACK_LABEL[kind]} ${count + 1}`;
  const lo = kind === "audio" ? (hasMain ? boundary + 1 : boundary) : 0;
  const hi = kind === "audio" ? doc.tracks.length : boundary;
  const index = opts.index === undefined ? (kind === "audio" ? doc.tracks.length : 0) : opts.index;
  if (!Number.isInteger(index) || index < lo || index > hi)
    fail("BAD_PARAMS", kind === "audio" ? `an audio track goes below the main track (index ${lo}…${hi})` : `a ${kind} track goes above the main track (index ${lo}…${hi})`, String(index));
  const track = newTrack(kind, name);
  const tracks = [...doc.tracks];
  tracks.splice(index, 0, track);
  return { doc: { ...doc, tracks }, trackId: track.id };
}

/** 2026-09-13: a Media drop — a NEW track of the kind at the index, the clips on it from `atSec` one after another;
 *  a video dropped as audio becomes an audio clip of the same media (what detachAudio makes) */
export function addTrackWithClips(doc: TimelineDoc, kind: "video" | "audio", inputs: ClipInput[], atSec: number, opts: { index?: number } = {}): { doc: TimelineDoc; trackId: string; clipIds: string[] } {
  if (inputs.length === 0) fail("BAD_PARAMS", "nothing to drop");
  const t = addTrack(doc, kind, { index: opts.index });
  let out = t.doc;
  let at = round(inRange(atSec, 0, Number.MAX_SAFE_INTEGER, "atSec"));
  const clipIds: string[] = [];
  for (const input of inputs) {
    const r = addClip(out, t.trackId, kind === "audio" && input.kind === "video" ? { ...input, kind: "audio", name: `${input.name} · audio` } : input, at);
    out = r.doc;
    clipIds.push(r.clipId);
    const placed = getClip(out, r.clipId).clip;
    at = round(clipEnd(placed));
  }
  return { doc: out, trackId: t.trackId, clipIds };
}

/** the first non-main track of the kind, or a new one (video → "Video 2" on top, text → "Text 1" on top, audio → "Audio 1" at the bottom) */
export function ensureTrack(doc: TimelineDoc, kind: TrackKind): { doc: TimelineDoc; trackId: string } {
  const hit = doc.tracks.find((t) => t.kind === kind && !t.main);
  if (hit) return { doc: { ...doc }, trackId: hit.id };
  return addTrack(doc, kind);
}

export function removeTrack(doc: TimelineDoc, trackId: string): TimelineDoc {
  const track = getTrack(doc, trackId);
  if (track.main) fail("BAD_PARAMS", "the main track cannot be removed", trackId);
  assertUnlocked(track);
  return { ...doc, tracks: doc.tracks.filter((t) => t.id !== trackId) };
}

export function setTrackProps(doc: TimelineDoc, trackId: string, patch: { name?: string; muted?: boolean; hidden?: boolean; locked?: boolean; height?: number }): TimelineDoc {
  const track = getTrack(doc, trackId);
  const next: Track = { ...track };
  if (patch.name !== undefined) next.name = cleanName(patch.name, "a track");
  if (patch.height !== undefined) next.height = Math.round(inRange(patch.height, TRACK_MIN_H, TRACK_MAX_H, "height")); // 2026-09-13: the lane's height in px (resizable headers)
  for (const key of ["muted", "hidden", "locked"] as const) {
    const v = patch[key];
    if (v === undefined) continue;
    if (typeof v !== "boolean") fail("BAD_PARAMS", `${key} must be a boolean`);
    next[key] = v;
  }
  return { ...doc, tracks: doc.tracks.map((t) => (t.id === trackId ? next : t)) };
}

/** reorder a track; video / text stay above the main track, audio below; the main track itself stays put */
export function moveTrack(doc: TimelineDoc, trackId: string, toIndex: number): TimelineDoc {
  const track = getTrack(doc, trackId);
  if (track.main) fail("BAD_PARAMS", "the main track stays where it is", trackId);
  const rest = doc.tracks.filter((t) => t.id !== trackId);
  if (!Number.isInteger(toIndex) || toIndex < 0 || toIndex > rest.length) fail("BAD_PARAMS", `index must be 0…${rest.length}`, String(toIndex));
  const mi = rest.findIndex((t) => t.main);
  if (mi !== -1) {
    const above = toIndex <= mi;
    if (track.kind === "audio" ? above : !above) fail("BAD_PARAMS", track.kind === "audio" ? "audio tracks stay below the main track" : `${track.kind} tracks stay above the main track`, String(toIndex));
  }
  rest.splice(toIndex, 0, track);
  return { ...doc, tracks: rest };
}

/* ------------------------------------------------------------------ the magnet */

/** re-lay the main track's clips contiguously from 0 in order of start (ties keep their order); a no-op without a main track */
export function layoutMain(doc: TimelineDoc): TimelineDoc {
  const main = mainTrack(doc);
  if (!main) return { ...doc };
  const ordered = [...main.clips].sort((a, b) => a.startSec - b.startSec);
  return withTrack(doc, { ...main, clips: layoutOrdered(ordered) });
}

/* ------------------------------------------------------------------ clips */

export interface ClipInput {
  kind: ClipKind;
  name: string;
  handle?: MediaHandle;
  nodeId?: string;
  posterKey?: string;
  sourceDurationSec?: number;
  requested?: boolean;
  inSec?: number;
  outSec?: number;
  speed?: number;
  volume?: number;
  muted?: boolean;
  opacity?: number;
  transform?: Partial<Transform>;
  text?: Partial<TextStyle>;
  /** 2026-10-11: the clip's colour grade from the start (a graded card joins a cut graded); identity = none */
  adjust?: AdjustParams;
  /** 2026-09-17: a compound clip's nested tracks (a canvas sequence dropped onto a timeline) */
  compound?: CompoundContent;
  /** the canvas sequence a compound came from, for "reveal" */
  sequenceId?: string;
  /** 2026-09-17: a LINKED compound (refreshes from that sequence) */
  linkedSequenceId?: string;
  linkedAt?: number;
}

/** a clip with every default filled and its ranges validated; startSec 0 — the placing op sets it */
export function buildClip(input: ClipInput): Clip {
  const kind = input.kind;
  if (!KINDS.includes(kind)) fail("BAD_PARAMS", `unknown clip kind ${String(kind)}`);
  const name = cleanName(input.name, "a clip");
  const fixed = isFixed(kind);
  if (kind === "compound" && !input.compound) fail("BAD_PARAMS", "a compound clip needs its nested tracks");
  if (kind !== "text" && kind !== "compound" && !input.handle) fail("BAD_PARAMS", `a ${kind} clip needs a media handle`);
  const speed = fixed ? 1 : input.speed === undefined ? 1 : inRange(input.speed, SPEED_MIN, SPEED_MAX, "speed");
  const volume = input.volume === undefined ? 1 : inRange(input.volume, 0, 2, "volume");
  const opacity = input.opacity === undefined ? 1 : inRange(input.opacity, 0, 1, "opacity");
  const transform: Transform = { ...IDENTITY_TRANSFORM, ...compact(parse(TransformSchema.partial(), input.transform ?? {}, "transform")) };
  let inSec = 0;
  let outSec: number;
  let src: number | undefined;
  if (fixed) {
    outSec = round(input.outSec === undefined ? (kind === "image" ? IMAGE_DEFAULT_SEC : TEXT_DEFAULT_SEC) : inRange(input.outSec, 0, Number.MAX_SAFE_INTEGER, "outSec"));
  } else {
    if (input.sourceDurationSec !== undefined) src = round(inRange(input.sourceDurationSec, MIN_CLIP_SEC, Number.MAX_SAFE_INTEGER, "sourceDurationSec"));
    inSec = round(input.inSec === undefined ? 0 : inRange(input.inSec, 0, Number.MAX_SAFE_INTEGER, "inSec"));
    outSec = round(input.outSec === undefined ? (src ?? 5) : inRange(input.outSec, 0, Number.MAX_SAFE_INTEGER, "outSec"));
    if (src !== undefined) outSec = Math.min(outSec, src);
  }
  if (outSec - inSec < MIN_CLIP_SEC - EPS) fail("BAD_PARAMS", `a clip plays at least ${MIN_CLIP_SEC}s of its source`, `${inSec}…${outSec}`);
  const text = kind === "text" ? { ...DEFAULT_TEXT, ...compact(parse(TextStyleSchema.partial(), input.text ?? {}, "text")) } : undefined;
  return compact({
    id: newId("clip"),
    kind,
    name,
    handle: input.handle,
    nodeId: input.nodeId,
    posterKey: input.posterKey,
    sourceDurationSec: src,
    requested: input.requested ? true : undefined,
    startSec: 0,
    inSec,
    outSec,
    speed,
    volume,
    muted: input.muted === true,
    opacity,
    transform,
    text,
    enabled: true,
    keyframes: [],
    adjust: input.adjust && !isIdentity(input.adjust) ? input.adjust : undefined,
    compound: input.compound,
    ...(input.linkedSequenceId ? { linkedSequenceId: input.linkedSequenceId, linkedAt: input.linkedAt ?? 0 } : {}),
  });
}

/** a new clip on a track: main + magnet inserts by position and relays; other tracks take the nearest free slot at or after `atSec` (default: the track's end) */
export function addClip(doc: TimelineDoc, trackId: string, input: ClipInput, atSec?: number): { doc: TimelineDoc; clipId: string } {
  const track = getTrack(doc, trackId);
  assertUnlocked(track);
  const clip = buildClip(input);
  if (!kindFits(track.kind, clip.kind)) fail("BAD_PARAMS", `a ${clip.kind} clip does not go on a ${track.kind} track`, track.id);
  const startSec = atSec === undefined ? trackEnd(track) : round(inRange(atSec, 0, Number.MAX_SAFE_INTEGER, "atSec"));
  return { doc: placeClips(doc, track, [{ ...clip, startSec }], { free: true }), clipId: clip.id };
}

/** 2026-09-13: a move that would overlap on an overlay track goes UP instead — the nearest track above of the same kind
 *  with room at that time, else a NEW track inserted right above the target. The main track keeps its magnet / refusal. */
function trackWithRoom(doc: TimelineDoc, target: Track, clip: Clip, startSec: number): { doc: TimelineDoc; track: Track } {
  const end = round(startSec + clipDuration(clip));
  if (target.main || !overlapsTrack(target, startSec, end, [clip.id])) return { doc, track: target };
  const idx = doc.tracks.findIndex((t) => t.id === target.id);
  for (let i = idx - 1; i >= 0; i--) {
    const t = doc.tracks[i];
    if (t.kind !== target.kind || t.main) break;
    if (t.locked) continue;
    if (!overlapsTrack(t, startSec, end, [clip.id])) return { doc, track: t };
  }
  const added = addTrack(doc, target.kind, { index: idx });
  return { doc: added.doc, track: getTrack(added.doc, added.trackId) };
}

/**
 * move a clip; its companions move by the same delta on their own tracks.
 * Main + magnet reorders by position — and because the layout decides where
 * the clip REALLY lands, that track is placed first and the companions follow
 * the actual delta (a clip that snaps back leaves its detached audio alone).
 * Other tracks refuse a collision; the whole move fails if any part cannot go.
 */
export function moveClip(doc0: TimelineDoc, clipId: string, to: { trackId?: string; startSec: number }): TimelineDoc {
  const { track: fromTrack, clip } = getClip(doc0, clipId);
  assertUnlocked(fromTrack);
  const startSec = round(inRange(to.startSec, 0, Number.MAX_SAFE_INTEGER, "startSec"));
  const wanted = to.trackId === undefined ? fromTrack : getTrack(doc0, to.trackId);
  if (wanted.id !== fromTrack.id) {
    assertUnlocked(wanted);
    if (!kindFits(wanted.kind, clip.kind)) fail("BAD_PARAMS", `a ${clip.kind} clip does not go on a ${wanted.kind} track`, wanted.id);
  }
  const room = trackWithRoom(doc0, wanted, clip, startSec);
  const doc = room.doc;
  const toTrack = room.track;
  const companions = companionsOf(doc, clip);
  for (const hit of companions) assertUnlocked(hit.track);
  const moverIds = [clip.id, ...companions.map((h) => h.clip.id)];
  const magnet = doc.settings.magnet ? mainTrack(doc) : null;
  let delta = round(startSec - clip.startSec);
  let out = doc;
  const done = new Set<string>();
  if (magnet) {
    const incoming: Clip[] = [];
    if (toTrack.id === magnet.id) incoming.push({ ...clip, startSec });
    for (const hit of companions) if (hit.track.id === magnet.id) incoming.push({ ...hit.clip, startSec: round(hit.clip.startSec + delta) });
    if (incoming.length > 0 || fromTrack.id === magnet.id) {
      out = placeClips(out, getTrack(out, magnet.id), incoming, { removeIds: moverIds });
      done.add(magnet.id);
      if (toTrack.id === magnet.id) delta = round(findClip(out, clip.id)!.clip.startSec - clip.startSec);
    }
  }
  for (const tid of unique([fromTrack.id, toTrack.id, ...companions.map((h) => h.track.id)])) {
    if (done.has(tid)) continue;
    const incoming: Clip[] = [];
    if (toTrack.id === tid) incoming.push({ ...clip, startSec });
    for (const hit of companions) {
      if (hit.track.id !== tid) continue;
      const s = round(hit.clip.startSec + delta);
      if (s < 0) fail("BAD_PARAMS", `"${hit.clip.name}" would start before 0`, hit.clip.id);
      incoming.push({ ...hit.clip, startSec: s });
    }
    out = placeClips(out, getTrack(out, tid), incoming, { removeIds: moverIds });
  }
  return out;
}

/**
 * change a clip's source range. An in-point change keeps the clip's END on the
 * timeline (the start slides by the trimmed amount) except on the magnet main
 * track, where the layout decides; an out-point change keeps the start. Values
 * clamp to [0, sourceDurationSec] and to the minimum clip length. An image or
 * text clip has no source: its in-edit is a left-edge drag (negative = extend
 * left) that keeps inSec at 0. Keyframes outside the new range are dropped, the
 * rest re-based so atSec stays relative to the new in point.
 */
export function trimClip(doc: TimelineDoc, clipId: string, edit: { inSec?: number; outSec?: number }): TimelineDoc {
  const { track, clip } = getClip(doc, clipId);
  assertUnlocked(track);
  if (edit.inSec === undefined && edit.outSec === undefined) fail("BAD_PARAMS", "nothing to trim");
  const fixed = isFixed(clip.kind);
  const magnet = isMagnetMain(doc, track);
  const src = fixed ? undefined : clip.sourceDurationSec;
  let inSec = clip.inSec;
  let outSec = clip.outSec;
  if (edit.outSec !== undefined) {
    if (!finite(edit.outSec)) fail("BAD_PARAMS", "outSec must be a number");
    outSec = round(edit.outSec);
    if (src !== undefined) outSec = Math.min(outSec, src);
  }
  if (edit.inSec !== undefined) {
    if (!finite(edit.inSec)) fail("BAD_PARAMS", "inSec must be a number");
    let v = round(edit.inSec);
    if (!fixed) v = Math.max(0, v);
    if (src !== undefined) v = Math.min(v, src);
    // the clip's end stays, so the start may not slide below 0 (the magnet re-lays anyway)
    if (!magnet) v = Math.max(v, round(clip.inSec - clip.startSec * clip.speed));
    inSec = v;
  }
  const minLen = round(MIN_CLIP_SEC);
  if (edit.inSec !== undefined && edit.outSec !== undefined) {
    if (outSec - inSec < minLen - EPS) fail("BAD_PARAMS", `a clip plays at least ${MIN_CLIP_SEC}s of its source`, `${inSec}…${outSec}`);
  } else if (edit.inSec !== undefined) inSec = Math.min(inSec, round(outSec - minLen));
  else outSec = Math.max(outSec, round(inSec + minLen));
  const shift = round((inSec - clip.inSec) / clip.speed);
  if (fixed) {
    outSec = round(outSec - inSec);
    inSec = 0;
  }
  const startSec = magnet || shift === 0 ? clip.startSec : round(clip.startSec + shift);
  const dur = clipDuration({ inSec, outSec, speed: clip.speed });
  const keyframes = clip.keyframes.flatMap((k) => {
    const at = round(k.atSec - shift);
    return at < -EPS || at > dur + EPS ? [] : [{ ...k, atSec: Math.max(0, at) }];
  });
  const next: Clip = { ...clip, startSec, inSec, outSec, keyframes };
  if (magnet) return layoutMain(withTrack(doc, replaceClip(track, next)));
  if (overlapsTrack(track, startSec, round(startSec + dur), [clip.id])) fail("OVERLAP", `"${clip.name}" would overlap a clip on "${track.name}"`, clip.id);
  return withTrack(doc, replaceClip(track, next));
}

/** cut every clip that contains `sec` strictly inside (the given ids, else every clip on every unlocked track) */
export function splitAt(doc: TimelineDoc, sec: number, clipIds?: string[]): { doc: TimelineDoc; splits: { headId: string; tailId: string }[] } {
  const at = round(inRange(sec, 0, Number.MAX_SAFE_INTEGER, "sec"));
  const splits: { headId: string; tailId: string }[] = [];
  let out: TimelineDoc = { ...doc };
  for (const { track, clip } of targetClips(doc, clipIds)) {
    if (!containsStrictly(clip, at)) continue;
    const { head, tail } = splitClip(clip, at);
    splits.push({ headId: head.id, tailId: tail.id });
    const t = getTrack(out, track.id);
    out = withTrack(out, { ...t, clips: t.clips.flatMap((c) => (c.id === clip.id ? [head, tail] : [c])) });
  }
  return { doc: out, splits };
}

/** delete clips; main + magnet closes the gap by layout; `ripple` on any other track shifts that track's later clips left by each removed clip's length */
export function removeClips(doc: TimelineDoc, clipIds: string[], opts: { ripple?: boolean } = {}): TimelineDoc {
  const hits = unique(clipIds).map((id) => getClip(doc, id));
  for (const h of hits) assertUnlocked(h.track);
  let out: TimelineDoc = { ...doc };
  let touchedMain = false;
  for (const track of doc.tracks) {
    const removed = hits.filter((h) => h.track.id === track.id).map((h) => h.clip);
    if (removed.length === 0) continue;
    const gone = new Set(removed.map((c) => c.id));
    let clips = track.clips.filter((c) => !gone.has(c.id));
    if (isMagnetMain(doc, track)) touchedMain = true;
    else if (opts.ripple)
      clips = clips.map((c) => {
        const shift = removed.filter((r) => r.startSec < c.startSec).reduce((sum, r) => sum + clipDuration(r), 0);
        return shift === 0 ? c : { ...c, startSec: round(c.startSec - shift) };
      });
    out = withTrack(out, { ...track, clips });
  }
  return touchedMain ? layoutMain(out) : out;
}

/** CapCut's Q / W: for every clip containing `sec`, cut there and drop the left or the right part */
export function deleteSide(doc: TimelineDoc, sec: number, side: "left" | "right", clipIds?: string[]): TimelineDoc {
  if (side !== "left" && side !== "right") fail("BAD_PARAMS", `side must be "left" or "right"`, String(side));
  const { doc: split, splits } = splitAt(doc, sec, clipIds);
  const ids = splits.map((s) => (side === "left" ? s.headId : s.tailId));
  return ids.length === 0 ? split : removeClips(split, ids);
}

/** a copy of each clip right after its original (main + magnet: inserted after it; other tracks: the free slot after its end); group and link are dropped */
export function duplicateClips(doc: TimelineDoc, clipIds: string[]): { doc: TimelineDoc; clipIds: string[] } {
  let out: TimelineDoc = { ...doc };
  const ids: string[] = [];
  for (const id of unique(clipIds)) {
    const { track, clip, index } = getClip(out, id);
    assertUnlocked(track);
    const copy = cloneClip(clip);
    ids.push(copy.id);
    if (isMagnetMain(out, track)) {
      const ordered = [...track.clips];
      ordered.splice(index + 1, 0, { ...copy, startSec: clip.startSec });
      out = withTrack(out, { ...track, clips: layoutOrdered(ordered) });
    } else out = placeClips(out, track, [{ ...copy, startSec: endOf(clip) }], { free: true });
  }
  return { doc: out, clipIds: ids };
}

export interface ClipboardClip {
  clip: Omit<Clip, "id" | "groupId" | "linkId">;
  trackKind: TrackKind;
  trackId: string;
  /** startSec minus the earliest copied start — pasting keeps the arrangement */
  relStartSec: number;
}

export function copyClips(doc: TimelineDoc, clipIds: string[]): ClipboardClip[] {
  const hits = unique(clipIds).map((id) => getClip(doc, id));
  if (hits.length === 0) return [];
  const origin = Math.min(...hits.map((h) => h.clip.startSec));
  return hits
    .sort((a, b) => a.clip.startSec - b.clip.startSec)
    .map((h) => ({ clip: without(h.clip, "id", "groupId", "linkId"), trackKind: h.track.kind, trackId: h.track.id, relStartSec: round(h.clip.startSec - origin) }));
}

/** paste at a time: each clip goes to its original track when it still exists and fits, else the given track, else `ensureTrack(kind)`; every clip takes the free slot at or after `at.sec + relStartSec` */
export function pasteClips(doc: TimelineDoc, clipboard: ClipboardClip[], at: { sec: number; trackId?: string }): { doc: TimelineDoc; clipIds: string[] } {
  const sec = round(inRange(at.sec, 0, Number.MAX_SAFE_INTEGER, "sec"));
  if (at.trackId !== undefined) getTrack(doc, at.trackId);
  let out: TimelineDoc = { ...doc };
  const ids: string[] = [];
  for (const entry of [...clipboard].sort((a, b) => a.relStartSec - b.relStartSec)) {
    if (!KINDS.includes(entry.clip.kind)) fail("BAD_PARAMS", `unknown clip kind ${String(entry.clip.kind)}`);
    const need = TRACK_KIND_FOR[entry.clip.kind];
    const original = findTrack(out, entry.trackId);
    const given = at.trackId === undefined ? null : findTrack(out, at.trackId);
    let trackId: string;
    if (original && original.kind === need) trackId = original.id;
    else if (given && given.kind === need) trackId = given.id;
    else {
      const e = ensureTrack(out, need);
      out = e.doc;
      trackId = e.trackId;
    }
    const track = getTrack(out, trackId);
    assertUnlocked(track);
    const clip: Clip = { ...cloneClip(entry.clip), startSec: round(sec + Math.max(0, entry.relStartSec)) };
    ids.push(clip.id);
    out = placeClips(out, track, [clip], { free: true });
  }
  return { doc: out, clipIds: ids };
}

/** a clip's plain properties; a speed change re-lays the magnet main track or must still fit its overlay slot */
export function setClipProps(
  doc: TimelineDoc,
  clipId: string,
  patch: {
    name?: string;
    speed?: number;
    volume?: number;
    muted?: boolean;
    opacity?: number;
    enabled?: boolean;
    transform?: Partial<Transform>;
    crop?: Crop | null;
    text?: Partial<TextStyle>;
    transitionIn?: Transition | null;
    /** 2026-09-17: a deep-partial grade over the clip's (null clears it) */
    adjust?: AdjustPatch | null;
  },
): TimelineDoc {
  const { track, clip } = getClip(doc, clipId);
  assertUnlocked(track);
  const next: Clip = { ...clip };
  if (patch.adjust === null) delete next.adjust;
  else if (patch.adjust !== undefined) {
    if (clip.kind === "audio") fail("BAD_PARAMS", "an audio clip has no picture to grade", clip.id);
    const merged = parse(AdjustSchema, mergeAdjust(adjustOf(clip.adjust), parse(AdjustPatchSchema, patch.adjust, "adjust")), "adjust");
    if (isDefaultAdjust(merged)) delete next.adjust;
    else next.adjust = merged;
  }
  if (patch.name !== undefined) next.name = cleanName(patch.name, "a clip");
  if (patch.speed !== undefined) {
    const speed = inRange(patch.speed, SPEED_MIN, SPEED_MAX, "speed");
    if (isFixed(clip.kind) && speed !== clip.speed) fail("BAD_PARAMS", `speed applies to video and audio clips, not ${clip.kind}`, clip.id);
    next.speed = speed;
  }
  if (patch.volume !== undefined) next.volume = inRange(patch.volume, 0, 2, "volume");
  if (patch.opacity !== undefined) next.opacity = inRange(patch.opacity, 0, 1, "opacity");
  for (const key of ["muted", "enabled"] as const) {
    const v = patch[key];
    if (v === undefined) continue;
    if (typeof v !== "boolean") fail("BAD_PARAMS", `${key} must be a boolean`);
    next[key] = v;
  }
  if (patch.transform !== undefined) next.transform = { ...clip.transform, ...compact(parse(TransformSchema.partial(), patch.transform, "transform")) };
  if (patch.crop === null) delete next.crop;
  else if (patch.crop !== undefined) next.crop = parse(CropSchema, patch.crop, "crop");
  if (patch.text !== undefined) {
    if (clip.kind !== "text") fail("BAD_PARAMS", `only a text clip has text, not ${clip.kind}`, clip.id);
    next.text = { ...DEFAULT_TEXT, ...clip.text, ...compact(parse(TextStyleSchema.partial(), patch.text, "text")) };
  }
  if (patch.transitionIn === null) delete next.transitionIn;
  else if (patch.transitionIn !== undefined) next.transitionIn = parse(TransitionSchema, patch.transitionIn, "transitionIn");
  if (next.speed !== clip.speed) {
    // keyframes stay on their source frame: timeline-relative times scale with the speed
    const f = clip.speed / next.speed;
    next.keyframes = clip.keyframes.map((k) => ({ ...k, atSec: round(k.atSec * f) }));
    if (isMagnetMain(doc, track)) return layoutMain(withTrack(doc, replaceClip(track, next)));
    if (overlapsTrack(track, clip.startSec, round(clip.startSec + clipDuration(next)), [clip.id]))
      fail("OVERLAP", `"${clip.name}" at ${next.speed}× would overlap a clip on "${track.name}"`, clip.id);
  }
  return withTrack(doc, replaceClip(track, next));
}

/* ------------------------------------------------------------------ markers */

export function addMarker(doc: TimelineDoc, sec: number, opts: { color?: string; label?: string } = {}): { doc: TimelineDoc; markerId: string } {
  const at = round(inRange(sec, 0, Number.MAX_SAFE_INTEGER, "sec"));
  const color = opts.color !== undefined ? cleanName(opts.color, "a colour") : MARKER_COLORS[doc.markers.length % MARKER_COLORS.length];
  const marker = compact({ id: newId("mk"), sec: at, color, label: opts.label?.trim() || undefined });
  const markers = [...doc.markers, marker].sort((a, b) => a.sec - b.sec);
  return { doc: { ...doc, markers }, markerId: marker.id };
}

export function setMarker(doc: TimelineDoc, markerId: string, patch: { sec?: number; color?: string; label?: string }): TimelineDoc {
  const marker = doc.markers.find((m) => m.id === markerId);
  if (!marker) fail("NOT_FOUND", `no marker ${markerId}`, markerId);
  const next = { ...marker };
  if (patch.sec !== undefined) next.sec = round(inRange(patch.sec, 0, Number.MAX_SAFE_INTEGER, "sec"));
  if (patch.color !== undefined) next.color = cleanName(patch.color, "a colour");
  if (patch.label !== undefined) {
    const label = patch.label.trim();
    if (label) next.label = label;
    else delete next.label;
  }
  const markers = doc.markers.map((m) => (m.id === markerId ? next : m)).sort((a, b) => a.sec - b.sec);
  return { ...doc, markers };
}

export function removeMarker(doc: TimelineDoc, markerId: string): TimelineDoc {
  if (!doc.markers.some((m) => m.id === markerId)) fail("NOT_FOUND", `no marker ${markerId}`, markerId);
  return { ...doc, markers: doc.markers.filter((m) => m.id !== markerId) };
}

/* ------------------------------------------------------------------ groups + links */

function tagClips(doc: TimelineDoc, clipIds: string[], key: "groupId" | "linkId", value: string | undefined, min: number): TimelineDoc {
  const ids = unique(clipIds);
  if (ids.length < min) fail("BAD_PARAMS", `${key === "groupId" ? "a group" : "a link"} needs at least ${min} clips`);
  for (const id of ids) assertUnlocked(getClip(doc, id).track);
  const set = new Set(ids);
  return mapClips(doc, (c) => {
    if (!set.has(c.id)) return c;
    if (value === undefined) return c[key] === undefined ? c : (without(c, key) as Clip);
    return { ...c, [key]: value };
  });
}

/* ------------------------------------------------------------------ compound clips (2026-09-16, CapCut's) */

let compoundSeq = 0;

/**
 * the selected clips become ONE clip holding a nested timeline: their tracks
 * (ids and names kept, so an explode can put them back) with the clips'
 * starts relative to the earliest start; the compound sits on the topmost
 * involved video track at that start (the main track keeps its magnet), with
 * the span as its source (in 0, out = span). Group / link tags are dropped
 * inside; a locked track refuses.
 */
export function makeCompound(doc: TimelineDoc, clipIds: string[], name?: string): { doc: TimelineDoc; clipId: string } {
  const ids = unique(clipIds);
  if (ids.length < 1) fail("BAD_PARAMS", "a compound clip needs at least one clip");
  const hits = ids.map((id) => getClip(doc, id));
  for (const h of hits) assertUnlocked(h.track);
  const t0 = round(Math.min(...hits.map((h) => h.clip.startSec)));
  const t1 = round(Math.max(...hits.map((h) => endOf(h.clip))));
  const span = round(t1 - t0);
  if (span < MIN_CLIP_SEC) fail("BAD_PARAMS", "the clips are too short to compound");
  const tracks: Track[] = [];
  for (const track of doc.tracks) {
    const mine = hits.filter((h) => h.track.id === track.id).map((h) => ({ ...without(h.clip, "groupId", "linkId"), startSec: round(h.clip.startSec - t0) }) as Clip);
    if (mine.length) tracks.push({ ...track, main: undefined, locked: false, hidden: false, clips: sortClips(mine) });
  }
  const host = doc.tracks.find((t) => hits.some((h) => h.track.id === t.id) && t.kind === "video") ?? mainTrack(doc) ?? doc.tracks.find((t) => t.kind === "video");
  if (!host) fail("BAD_PARAMS", "a compound clip needs a video track to sit on");
  const first = hits.find((h) => h.clip.posterKey)?.clip;
  compoundSeq += 1;
  const compound: Clip = compact({
    id: newId("cmp"),
    kind: "compound" as const,
    name: name ? cleanName(name, "a compound clip") : `Compound ${compoundSeq}`,
    posterKey: first?.posterKey,
    sourceDurationSec: span,
    startSec: t0,
    inSec: 0,
    outSec: span,
    speed: 1,
    volume: 1,
    muted: false,
    opacity: 1,
    transform: { ...IDENTITY_TRANSFORM },
    enabled: true,
    keyframes: [],
    compound: { tracks: tracks.map((t) => ({ ...compact(t) })) },
  });
  const cleared = removeClips(doc, ids);
  const hostNow = getTrack(cleared, host.id);
  return { doc: placeClips(cleared, hostNow, [compound]), clipId: compound.id };
}

/**
 * the nested clips come back onto the timeline at the compound's place:
 * each on its original track when it still exists (else a new track of that
 * kind), at compound.start + (their relative start − the compound's In) ÷ its
 * speed, sliding to the nearest free slot. The compound's trim and speed are
 * NOT applied to the clips themselves (they return whole).
 */
export function explodeCompound(doc: TimelineDoc, clipId: string): { doc: TimelineDoc; clipIds: string[] } {
  const { track, clip } = getClip(doc, clipId);
  assertUnlocked(track);
  if (clip.kind !== "compound" || !clip.compound) fail("BAD_PARAMS", `"${clip.name}" is not a compound clip`, clip.id);
  let out = removeClips(doc, [clip.id]);
  const clipIds: string[] = [];
  for (const nested of clip.compound.tracks) {
    let target = out.tracks.find((t) => t.id === nested.id && t.kind === nested.kind && !t.locked);
    if (!target) {
      const added = addTrack(out, nested.kind, { name: nested.name });
      out = added.doc;
      target = getTrack(out, added.trackId);
    }
    const restored = nested.clips.map((c) => ({ ...c, startSec: round(Math.max(0, clip.startSec + (c.startSec - clip.inSec) / clip.speed)) }));
    out = placeClips(out, getTrack(out, target.id), restored, { free: true });
    clipIds.push(...restored.map((c) => c.id));
  }
  return { doc: out, clipIds };
}

/** clips that always move together */
export function groupClips(doc: TimelineDoc, clipIds: string[]): { doc: TimelineDoc; groupId: string } {
  const groupId = newId("grp");
  return { doc: tagClips(doc, clipIds, "groupId", groupId, 2), groupId };
}

export function ungroupClips(doc: TimelineDoc, clipIds: string[]): TimelineDoc {
  return tagClips(doc, clipIds, "groupId", undefined, 1);
}

/** clips that move together while the linkage toggle is on (a video and its detached audio) */
export function linkClips(doc: TimelineDoc, clipIds: string[]): { doc: TimelineDoc; linkId: string } {
  const linkId = newId("lnk");
  return { doc: tagClips(doc, clipIds, "linkId", linkId, 2), linkId };
}

export function unlinkClips(doc: TimelineDoc, clipIds: string[]): TimelineDoc {
  return tagClips(doc, clipIds, "linkId", undefined, 1);
}

/** the video clip's sound becomes its own audio clip (same media / range / speed / volume / start) on the first audio track; the video is muted and the two are linked */
export function detachAudio(doc: TimelineDoc, clipId: string): { doc: TimelineDoc; audioClipId: string } {
  const { track, clip } = getClip(doc, clipId);
  assertUnlocked(track);
  if (clip.kind !== "video") fail("BAD_PARAMS", `only a video clip has audio to detach, not ${clip.kind}`, clip.id);
  if (!clip.handle) fail("BAD_PARAMS", "the clip has no media", clip.id);
  if (clip.muted && clip.linkId) fail("BAD_PARAMS", "the audio is already detached", clip.id);
  const ensured = ensureTrack(doc, "audio");
  let out = ensured.doc;
  const audioTrack = getTrack(out, ensured.trackId);
  assertUnlocked(audioTrack);
  const linkId = clip.linkId ?? newId("lnk");
  const audio: Clip = compact({
    id: newId("clip"),
    kind: "audio" as const,
    name: `${clip.name} · audio`,
    handle: clip.handle,
    nodeId: clip.nodeId,
    sourceDurationSec: clip.sourceDurationSec,
    requested: clip.requested,
    startSec: clip.startSec,
    inSec: clip.inSec,
    outSec: clip.outSec,
    speed: clip.speed,
    volume: clip.volume,
    muted: false,
    opacity: 1,
    transform: { ...IDENTITY_TRANSFORM },
    enabled: clip.enabled,
    linkId,
    keyframes: clip.keyframes.filter((k) => k.props.volume !== undefined).map((k) => ({ id: newId("kf"), atSec: k.atSec, props: { volume: k.props.volume } })),
  });
  out = withTrack(out, replaceClip(getTrack(out, track.id), { ...clip, muted: true, linkId }));
  out = placeClips(out, audioTrack, [audio], { free: true });
  return { doc: out, audioClipId: audio.id };
}

/* ------------------------------------------------------------------ keyframes */

function keyAt(clip: Clip, atSec: number): number {
  const at = round(inRange(atSec, -EPS, Number.MAX_SAFE_INTEGER, "atSec"));
  if (at > clipDuration(clip) + EPS) fail("BAD_PARAMS", `atSec must be within the clip (0…${round(clipDuration(clip))}s)`, String(atSec));
  return Math.max(0, at);
}

/** a keyframe at `atSec` seconds into the clip; one already within half a frame (1 / (2·fps)) is merged (the new props over it) and its id returned */
export function addKeyframe(doc: TimelineDoc, clipId: string, atSec: number, props: KeyProps): { doc: TimelineDoc; keyframeId: string } {
  const { track, clip } = getClip(doc, clipId);
  assertUnlocked(track);
  const at = keyAt(clip, atSec);
  const p = compact(parse(KeyPropsSchema, props, "keyframe"));
  const half = 1 / (2 * Math.max(1, doc.fps));
  const hit = clip.keyframes.find((k) => Math.abs(k.atSec - at) <= half + EPS);
  let keyframes: Keyframe[];
  let keyframeId: string;
  if (hit) {
    keyframeId = hit.id;
    keyframes = clip.keyframes.map((k) => (k.id === hit.id ? { ...k, props: { ...k.props, ...p } } : k));
  } else {
    keyframeId = newId("kf");
    keyframes = [...clip.keyframes, { id: keyframeId, atSec: at, props: p }];
  }
  return { doc: withTrack(doc, replaceClip(track, { ...clip, keyframes: keyframes.sort(byAt) })), keyframeId };
}

export function setKeyframe(doc: TimelineDoc, clipId: string, keyframeId: string, patch: { atSec?: number; props?: KeyProps }): TimelineDoc {
  const { track, clip } = getClip(doc, clipId);
  assertUnlocked(track);
  const key = clip.keyframes.find((k) => k.id === keyframeId);
  if (!key) fail("NOT_FOUND", `no keyframe ${keyframeId} on "${clip.name}"`, keyframeId);
  const next: Keyframe = { ...key };
  if (patch.atSec !== undefined) next.atSec = keyAt(clip, patch.atSec);
  if (patch.props !== undefined) next.props = compact(parse(KeyPropsSchema, patch.props, "keyframe"));
  const keyframes = clip.keyframes.map((k) => (k.id === keyframeId ? next : k)).sort(byAt);
  return withTrack(doc, replaceClip(track, { ...clip, keyframes }));
}

export function removeKeyframe(doc: TimelineDoc, clipId: string, keyframeId: string): TimelineDoc {
  const { track, clip } = getClip(doc, clipId);
  assertUnlocked(track);
  if (!clip.keyframes.some((k) => k.id === keyframeId)) fail("NOT_FOUND", `no keyframe ${keyframeId} on "${clip.name}"`, keyframeId);
  return withTrack(doc, replaceClip(track, { ...clip, keyframes: clip.keyframes.filter((k) => k.id !== keyframeId) }));
}

/* ------------------------------------------------------------------ freeze frame */

/**
 * hold one frame: the video clip is cut at `atSec` and an IMAGE clip of the
 * captured frame ("<name> · freeze") goes between head and tail (at the very
 * start or end of the clip: before or after it). Main + magnet re-lays; on any
 * other track the tail and every later clip shift right by the freeze length.
 */
export function freezeFrame(doc: TimelineDoc, clipId: string, atSec: number, frame: { handle: MediaHandle; posterKey?: string; durationSec?: number }): { doc: TimelineDoc; imageClipId: string } {
  const { track, clip, index } = getClip(doc, clipId);
  assertUnlocked(track);
  if (clip.kind !== "video") fail("BAD_PARAMS", `only a video clip freezes, not ${clip.kind}`, clip.id);
  if (!frame?.handle) fail("BAD_PARAMS", "the freeze needs the captured frame's handle");
  const sec = round(inRange(atSec, 0, Number.MAX_SAFE_INTEGER, "atSec"));
  const end = endOf(clip);
  if (sec < clip.startSec - EPS || sec > end + EPS) fail("BAD_PARAMS", `atSec is outside "${clip.name}" (${clip.startSec}…${end}s)`, String(atSec));
  const durationSec = round(frame.durationSec === undefined ? IMAGE_DEFAULT_SEC : inRange(frame.durationSec, MIN_CLIP_SEC, Number.MAX_SAFE_INTEGER, "durationSec"));
  const image: Clip = compact({
    id: newId("clip"),
    kind: "image" as const,
    name: `${clip.name} · freeze`,
    handle: frame.handle,
    nodeId: clip.nodeId,
    posterKey: frame.posterKey,
    startSec: 0,
    inSec: 0,
    outSec: durationSec,
    speed: 1,
    volume: 1,
    muted: false,
    opacity: clip.opacity,
    transform: { ...clip.transform },
    crop: clip.crop ? { ...clip.crop } : undefined,
    enabled: true,
    keyframes: [],
  });
  let ordered: Clip[];
  let insertAt: number;
  let startSec: number;
  if (containsStrictly(clip, sec)) {
    const { head, tail } = splitClip(clip, sec);
    ordered = track.clips.flatMap((c) => (c.id === clip.id ? [head, tail] : [c]));
    insertAt = index + 1;
    startSec = sec;
  } else if (sec <= clip.startSec + MIN_CLIP_SEC) {
    ordered = [...track.clips];
    insertAt = index;
    startSec = clip.startSec;
  } else {
    ordered = [...track.clips];
    insertAt = index + 1;
    startSec = end;
  }
  ordered.splice(insertAt, 0, { ...image, startSec });
  const clips = isMagnetMain(doc, track) ? layoutOrdered(ordered) : ordered.map((c, i) => (i > insertAt ? { ...c, startSec: round(c.startSec + durationSec) } : c));
  return { doc: withTrack(doc, { ...track, clips }), imageClipId: image.id };
}
