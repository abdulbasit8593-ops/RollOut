/**
 * The Studio timeline's DOCUMENT (FP2-4): what a CapCut-style editor edits.
 *
 * Words first — a *timeline* is a strip of time; *tracks* are its rows (top
 * to bottom: overlay video / image / text tracks, then the MAIN video track,
 * then audio tracks); a *clip* is one piece of media placed on a track at
 * `startSec`, playing its source from `inSec` to `outSec` at `speed`; the
 * *playhead* is the moment the preview shows; a *marker* is a labelled time
 * on the ruler; a *keyframe* is a stored value of a property at one moment
 * inside a clip — the editor interpolates between keyframes.
 *
 * This file is the schema + the pure derived helpers (durations, ends, the
 * "what plays at time t" resolver). No React, no store, no DOM — tests pin it
 * headless. Editing operations live in ops.ts; the store persists the doc
 * under `broll-studio` (schemaVersion 2 — v1 "sequences" are migrated into
 * a timeline with one main track).
 */
import { z } from "zod";
import type { MediaHandle } from "../../../kernel/protocol/media";
import { pictureSourceKey } from "../../../kernel/media/pictureKeys";
import { AdjustSchema, type AdjustParams } from "../../../media/grade/schema";

export const TIMELINE_SCHEMA_VERSION = 2 as const;
export const DEFAULT_FPS = 30;
export const DEFAULT_FRAME = { width: 1080, height: 1920 } as const; // 9:16 — the app's b-roll format
export const MIN_CLIP_SEC = 0.05;
export const SPEED_MIN = 0.1;
export const SPEED_MAX = 100;
export const IMAGE_DEFAULT_SEC = 3;
export const TEXT_DEFAULT_SEC = 3;

export type TrackKind = "video" | "audio" | "text";
/** 2026-09-16: `compound` = one clip that holds a nested timeline (CapCut's compound clip); its source is the nested content's own time */
export type ClipKind = "video" | "image" | "audio" | "text" | "compound";

export interface Transform {
  /** offset from the frame's centre, in fractions of the frame (0.5 = half the width) */
  x: number;
  y: number;
  scale: number;
  /** degrees, clockwise */
  rotation: number;
  flipH: boolean;
  flipV: boolean;
}

export const IDENTITY_TRANSFORM: Transform = { x: 0, y: 0, scale: 1, rotation: 0, flipH: false, flipV: false };

export interface Crop {
  /** fractions of the source, 0…1, left/top/right/bottom kept */
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface TextStyle {
  content: string;
  /** px at the frame's native size */
  size: number;
  color: string;
  align: "left" | "center" | "right";
  /** position of the text box centre, fractions of the frame (0.5, 0.85 = lower centre) */
  x: number;
  y: number;
  bold: boolean;
  background?: string;
}

/** the animatable properties a keyframe may carry */
export interface KeyProps {
  opacity?: number;
  x?: number;
  y?: number;
  scale?: number;
  rotation?: number;
  volume?: number;
}

export interface Keyframe {
  id: string;
  /** seconds into the CLIP (timeline time minus startSec), 0 … duration */
  atSec: number;
  props: KeyProps;
}

export interface Transition {
  kind: "crossfade" | "fade-black";
  durationSec: number;
}

export interface Clip {
  id: string;
  kind: ClipKind;
  name: string;
  /** where the bytes live (video / image / audio); a text clip has none */
  handle?: MediaHandle;
  /** the source canvas card, for "reveal" (may be gone) */
  nodeId?: string;
  posterKey?: string;
  /** the media file's full length, when known (video / audio) */
  sourceDurationSec?: number;
  /** a generated clip whose length is the REQUESTED one, not probed */
  requested?: boolean;
  /** timeline position of the clip's first frame */
  startSec: number;
  /** the source range that plays: outSec − inSec source seconds, divided by speed on the timeline */
  inSec: number;
  outSec: number;
  speed: number;
  volume: number;
  muted: boolean;
  opacity: number;
  transform: Transform;
  crop?: Crop;
  text?: TextStyle;
  /** a disabled clip stays but neither plays nor exports (CapCut's V) */
  enabled: boolean;
  /** clips that move together */
  groupId?: string;
  /** a video clip and the audio detached from it share a linkId (the linkage toggle moves them together) */
  linkId?: string;
  keyframes: Keyframe[];
  transitionIn?: Transition;
  /** a compound clip's nested tracks — clip starts relative to the compound's source second 0 (2026-09-16) */
  compound?: CompoundContent;
  /** 2026-09-17: the clip's colour grade — the canvas's AdjustSchema, baked into a LUT by the compositor; absent = identity */
  adjust?: AdjustParams;
  /** 2026-09-17: a compound that came from a canvas sequence stays LINKED to it — its nested tracks refresh when that sequence changes */
  linkedSequenceId?: string;
  /** the source sequence's updatedAt the nested tracks were last taken at */
  linkedAt?: number;
}

export interface CompoundContent {
  tracks: Track[];
}

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  /** the ONE main video track: gapless, the magnet closes gaps */
  main?: boolean;
  muted: boolean;
  hidden: boolean;
  locked: boolean;
  /** 2026-09-13: the lane's height in px (24–240); absent = the kind's default */
  height?: number;
  clips: Clip[];
}

export interface Marker {
  id: string;
  sec: number;
  color: string;
  label?: string;
}

export interface TimelineSettings {
  /** the main track closes gaps automatically */
  magnet: boolean;
  /** dragged edges snap to other edges, markers and the playhead */
  snapping: boolean;
  /** a video and its detached audio move together */
  linkage: boolean;
  /** hovering the timeline shows that frame in the preview */
  previewAxis: boolean;
}

export const DEFAULT_SETTINGS: TimelineSettings = { magnet: true, snapping: true, linkage: true, previewAxis: false };

export interface TimelineDoc {
  schemaVersion: typeof TIMELINE_SCHEMA_VERSION;
  id: string;
  projectId: string;
  name: string;
  fps: number;
  width: number;
  height: number;
  /** top to bottom as the timeline draws them: overlays, the main track, audio */
  tracks: Track[];
  markers: Marker[];
  settings: TimelineSettings;
  /** the In / Out points of the ruler (a playback / export range), when set */
  inSec?: number;
  outSec?: number;
  /** 2026-09-17: a CANVAS sequence — the timeline under the canvas of `canvasId`; `nodeId` = a sequence card (or, with `preview`, the media card being viewed);
   *  2026-09-18: `preview` = the transient sequence of a clip the user is just viewing — never persisted, never listed */
  origin?: { canvasId: string; nodeId?: string; preview?: boolean };
  /** 2026-09-20: an opened compound clip — this document IS the inside of clip `clipId` of document `docId`; transient (never persisted), its edits write back into the clip */
  sub?: { docId: string; clipId: string };
  createdAt: number;
  updatedAt: number;
}

/* ------------------------------------------------------------------ zod (the command surfaces) */

export const TransformSchema = z.object({
  x: z.number().min(-2).max(2).describe("offset from the centre, fractions of the frame width"),
  y: z.number().min(-2).max(2).describe("offset from the centre, fractions of the frame height"),
  scale: z.number().min(0.01).max(20),
  rotation: z.number().min(-360).max(360).describe("degrees, clockwise"),
  flipH: z.boolean(),
  flipV: z.boolean(),
});
export const CropSchema = z.object({ left: z.number().min(0).max(1), top: z.number().min(0).max(1), right: z.number().min(0).max(1), bottom: z.number().min(0).max(1) });
export const TextStyleSchema = z.object({
  content: z.string(),
  size: z.number().min(4).max(600).describe("px at the frame's native size"),
  color: z.string().describe("CSS colour"),
  align: z.enum(["left", "center", "right"]),
  x: z.number().min(0).max(1).describe("centre of the text box, fraction of the frame width"),
  y: z.number().min(0).max(1).describe("centre of the text box, fraction of the frame height"),
  bold: z.boolean(),
  background: z.string().optional().describe("CSS colour behind the text, or none"),
});
export const KeyPropsSchema = z
  .object({
    opacity: z.number().min(0).max(1),
    x: z.number().min(-2).max(2),
    y: z.number().min(-2).max(2),
    scale: z.number().min(0.01).max(20),
    rotation: z.number().min(-360).max(360),
    volume: z.number().min(0).max(2),
  })
  .partial()
  .strict();
export const TransitionSchema = z.object({ kind: z.enum(["crossfade", "fade-black"]), durationSec: z.number().min(0.1).max(5) });
export const SettingsSchema = z.object({ magnet: z.boolean(), snapping: z.boolean(), linkage: z.boolean(), previewAxis: z.boolean() }).partial().strict();

export const DEFAULT_TEXT: TextStyle = { content: "Text", size: 72, color: "#ffffff", align: "center", x: 0.5, y: 0.8, bold: true };

/* ------------------------------------------------------------------ derived helpers (pure) */

/** how long the clip occupies on the timeline */
export function clipDuration(c: Pick<Clip, "inSec" | "outSec" | "speed">): number {
  return Math.max(0, (c.outSec - c.inSec) / Math.max(SPEED_MIN, c.speed));
}

export function clipEnd(c: Pick<Clip, "startSec" | "inSec" | "outSec" | "speed">): number {
  return c.startSec + clipDuration(c);
}

/** the timeline's length = the last clip end on any track (0 when empty) */
export function docDuration(doc: TimelineDoc): number {
  let end = 0;
  for (const t of doc.tracks) for (const c of t.clips) end = Math.max(end, clipEnd(c));
  return end;
}

export function findClip(doc: TimelineDoc, clipId: string): { track: Track; clip: Clip; index: number } | null {
  for (const track of doc.tracks) {
    const index = track.clips.findIndex((c) => c.id === clipId);
    if (index !== -1) return { track, clip: track.clips[index], index };
  }
  return null;
}

export function findTrack(doc: TimelineDoc, trackId: string): Track | null {
  return doc.tracks.find((t) => t.id === trackId) ?? null;
}

export function mainTrack(doc: TimelineDoc): Track | null {
  return doc.tracks.find((t) => t.main) ?? null;
}

export function allClips(doc: TimelineDoc): Clip[] {
  return doc.tracks.flatMap((t) => t.clips);
}

/** clips sorted by start; the invariant every op keeps */
export function sortClips(clips: Clip[]): Clip[] {
  return [...clips].sort((a, b) => a.startSec - b.startSec || a.id.localeCompare(b.id));
}

/** the source second a clip shows at timeline second `sec` (undefined outside the clip) */
export function sourceTimeAt(c: Clip, sec: number): number | undefined {
  const local = sec - c.startSec;
  if (local < 0 || local > clipDuration(c) + 1e-9) return undefined;
  return c.inSec + local * c.speed;
}

/** linear interpolation of the clip's keyframed properties at `localSec`; base values from the clip itself */
export function propsAt(c: Clip, localSec: number): Required<KeyProps> {
  const base: Required<KeyProps> = { opacity: c.opacity, x: c.transform.x, y: c.transform.y, scale: c.transform.scale, rotation: c.transform.rotation, volume: c.volume };
  if (c.keyframes.length === 0) return base;
  const keys = [...c.keyframes].sort((a, b) => a.atSec - b.atSec);
  const out = { ...base };
  for (const prop of Object.keys(base) as (keyof KeyProps)[]) {
    const withProp = keys.filter((k) => k.props[prop] !== undefined);
    if (withProp.length === 0) continue;
    const before = [...withProp].reverse().find((k) => k.atSec <= localSec);
    const after = withProp.find((k) => k.atSec > localSec);
    if (before && after) {
      const span = after.atSec - before.atSec;
      const f = span <= 0 ? 1 : (localSec - before.atSec) / span;
      out[prop] = before.props[prop]! + (after.props[prop]! - before.props[prop]!) * f;
    } else if (before) out[prop] = before.props[prop]!;
    else if (after) out[prop] = after.props[prop]!;
  }
  return out;
}

export interface ActiveClip {
  track: Track;
  clip: Clip;
  /** the source second to show */
  sourceSec: number;
  /** seconds into the clip */
  localSec: number;
  props: Required<KeyProps>;
  /** 0…1 while inside the clip's incoming transition (1 = fully in) */
  transitionIn: number;
}

/** what plays at timeline second `sec`: one active clip per visible, enabled track — bottom (audio) first, top overlay last;
 *  a COMPOUND clip contributes its nested timeline's actives at the compound's source second (its opacity and transition multiply theirs) */
export function resolveAt(doc: TimelineDoc, sec: number): ActiveClip[] {
  return resolveTracks(doc.tracks, sec, 1);
}

function resolveTracks(tracks: Track[], sec: number, fade: number): ActiveClip[] {
  const out: ActiveClip[] = [];
  for (let i = tracks.length - 1; i >= 0; i--) {
    const track = tracks[i];
    if (track.hidden) continue;
    for (const clip of track.clips) {
      if (!clip.enabled) continue;
      const localSec = sec - clip.startSec;
      const dur = clipDuration(clip);
      if (localSec < 0 || localSec >= dur) continue;
      const sourceSec = clip.inSec + localSec * clip.speed;
      const t = clip.transitionIn;
      const transitionIn = t && t.durationSec > 0 ? Math.min(1, localSec / t.durationSec) : 1;
      const props = propsAt(clip, localSec);
      if (clip.kind === "compound" && clip.compound) {
        const inner = resolveTracks(clip.compound.tracks, sourceSec, fade * props.opacity * transitionIn);
        for (const a of inner) out.push(track.muted || clip.muted ? { ...a, track: { ...a.track, muted: true } } : a);
      } else out.push({ track, clip, sourceSec, localSec, props: fade === 1 ? props : { ...props, opacity: props.opacity * fade }, transitionIn });
      break; // one clip per track at a time (ops keep tracks non-overlapping)
    }
  }
  return out;
}

/** every clip, nested ones included (the preview keeps a media element per clip id) */
export function allClipsDeep(doc: Pick<TimelineDoc, "tracks">): Clip[] {
  const out: Clip[] = [];
  const walk = (tracks: Track[]) => {
    for (const t of tracks)
      for (const c of t.clips) {
        out.push(c);
        if (c.compound) walk(c.compound.tracks);
      }
  };
  walk(doc.tracks);
  return out;
}

/** every edge, marker and the In / Out points — what snapping and the cut-point keys jump to */
export function cutPoints(doc: TimelineDoc, opts: { excludeClipIds?: string[]; markers?: boolean } = {}): number[] {
  const ex = new Set(opts.excludeClipIds ?? []);
  const pts = new Set<number>([0]);
  for (const t of doc.tracks)
    for (const c of t.clips) {
      if (ex.has(c.id)) continue;
      pts.add(round(c.startSec));
      pts.add(round(clipEnd(c)));
    }
  if (opts.markers !== false) for (const m of doc.markers) pts.add(round(m.sec));
  if (doc.inSec !== undefined) pts.add(round(doc.inSec));
  if (doc.outSec !== undefined) pts.add(round(doc.outSec));
  return [...pts].sort((a, b) => a - b);
}

/** milliseconds precision keeps floating drift out of the document */
export function round(sec: number): number {
  return Math.round(sec * 1000) / 1000;
}

export function frameStep(doc: Pick<TimelineDoc, "fps">): number {
  return 1 / Math.max(1, doc.fps);
}

export function snapTo(sec: number, points: number[], thresholdSec: number): { sec: number; snapped: number | null } {
  let best: number | null = null;
  let bestD = thresholdSec;
  for (const p of points) {
    const d = Math.abs(p - sec);
    if (d <= bestD) {
      bestD = d;
      best = p;
    }
  }
  return best === null ? { sec, snapped: null } : { sec: best, snapped: best };
}

/** a strict read model for agents: no handles, no keys — ids, times and names */
export interface ClipView {
  id: string;
  trackId: string;
  kind: ClipKind;
  name: string;
  nodeId?: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  inSec: number;
  outSec: number;
  sourceDurationSec?: number;
  speed: number;
  volume: number;
  muted: boolean;
  opacity: number;
  transform: Transform;
  crop?: Crop;
  text?: TextStyle;
  enabled: boolean;
  groupId?: string;
  linkId?: string;
  keyframes: Keyframe[];
  transitionIn?: Transition;
  /** a compound clip: how many clips its nested timeline holds */
  compoundClips?: number;
  /** a linked compound: the canvas sequence it mirrors */
  linkedSequenceId?: string;
  adjust?: AdjustParams;
}

export interface TrackView {
  id: string;
  kind: TrackKind;
  name: string;
  main: boolean;
  muted: boolean;
  hidden: boolean;
  locked: boolean;
  height?: number;
  clips: ClipView[];
}

export interface TimelineView {
  id: string;
  projectId: string;
  name: string;
  fps: number;
  width: number;
  height: number;
  durationSec: number;
  tracks: TrackView[];
  markers: Marker[];
  settings: TimelineSettings;
  inSec?: number;
  outSec?: number;
  origin?: { canvasId: string; nodeId?: string; preview?: boolean };
  /** an opened compound clip: the document and the clip it is the inside of */
  sub?: { docId: string; clipId: string };
  createdAt: number;
  updatedAt: number;
}

export function clipView(track: Track, c: Clip): ClipView {
  const v: ClipView = {
    id: c.id,
    trackId: track.id,
    kind: c.kind,
    name: c.name,
    startSec: c.startSec,
    endSec: round(clipEnd(c)),
    durationSec: round(clipDuration(c)),
    inSec: c.inSec,
    outSec: c.outSec,
    speed: c.speed,
    volume: c.volume,
    muted: c.muted,
    opacity: c.opacity,
    transform: c.transform,
    enabled: c.enabled,
    keyframes: c.keyframes,
  };
  if (c.nodeId) v.nodeId = c.nodeId;
  if (c.sourceDurationSec !== undefined) v.sourceDurationSec = c.sourceDurationSec;
  if (c.crop) v.crop = c.crop;
  if (c.text) v.text = c.text;
  if (c.groupId) v.groupId = c.groupId;
  if (c.linkId) v.linkId = c.linkId;
  if (c.transitionIn) v.transitionIn = c.transitionIn;
  if (c.compound) v.compoundClips = c.compound.tracks.reduce((n, t) => n + t.clips.length, 0);
  if (c.linkedSequenceId) v.linkedSequenceId = c.linkedSequenceId;
  if (c.adjust) v.adjust = c.adjust;
  return v;
}

export function timelineView(doc: TimelineDoc): TimelineView {
  return {
    id: doc.id,
    projectId: doc.projectId,
    name: doc.name,
    fps: doc.fps,
    width: doc.width,
    height: doc.height,
    durationSec: round(docDuration(doc)),
    tracks: doc.tracks.map((t) => ({ id: t.id, kind: t.kind, name: t.name, main: !!t.main, muted: t.muted, hidden: t.hidden, locked: t.locked, ...(t.height !== undefined ? { height: t.height } : {}), clips: t.clips.map((c) => clipView(t, c)) })),
    markers: doc.markers,
    settings: doc.settings,
    ...(doc.inSec !== undefined ? { inSec: doc.inSec } : {}),
    ...(doc.outSec !== undefined ? { outSec: doc.outSec } : {}),
    ...(doc.origin ? { origin: doc.origin } : {}),
    ...(doc.sub ? { sub: doc.sub } : {}),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

/* ------------------------------------------------------------------ the read model as zod (what studio.getTimeline promises) */

export const KeyframeSchema = z.object({ id: z.string(), atSec: z.number(), props: KeyPropsSchema });
export const MarkerSchema = z.object({ id: z.string(), sec: z.number(), color: z.string(), label: z.string().optional() });
export const ClipViewSchema = z.object({
  id: z.string(),
  trackId: z.string(),
  kind: z.enum(["video", "image", "audio", "text", "compound"]),
  name: z.string(),
  nodeId: z.string().optional().describe("the source canvas card, when it came from the pool"),
  compoundClips: z.number().optional().describe("a compound clip: how many clips its nested timeline holds (studio.explodeCompound restores them)"),
  linkedSequenceId: z.string().optional().describe("a linked compound: the canvas sequence it mirrors (edits there refresh it)"),
  adjust: AdjustSchema.optional().describe("the clip's colour grade (the canvas's AdjustSchema); absent = identity"),
  startSec: z.number().describe("where the clip starts on the timeline"),
  endSec: z.number(),
  durationSec: z.number().describe("seconds on the timeline (source range ÷ speed)"),
  inSec: z.number().describe("the source second the clip starts from"),
  outSec: z.number().describe("the source second it ends at"),
  sourceDurationSec: z.number().optional().describe("the whole file's length, when known"),
  speed: z.number(),
  volume: z.number(),
  muted: z.boolean(),
  opacity: z.number(),
  transform: TransformSchema,
  crop: CropSchema.optional(),
  text: TextStyleSchema.optional(),
  enabled: z.boolean(),
  groupId: z.string().optional(),
  linkId: z.string().optional(),
  keyframes: z.array(KeyframeSchema),
  transitionIn: TransitionSchema.optional(),
});
export const TrackViewSchema = z.object({
  id: z.string(),
  kind: z.enum(["video", "audio", "text"]),
  name: z.string(),
  main: z.boolean().describe("the one gapless main video track"),
  muted: z.boolean(),
  hidden: z.boolean(),
  locked: z.boolean(),
  height: z.number().optional().describe("the lane's height in px, when the user resized it"),
  clips: z.array(ClipViewSchema),
});
export const TimelineViewSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  fps: z.number(),
  width: z.number(),
  height: z.number(),
  durationSec: z.number(),
  tracks: z.array(TrackViewSchema).describe("top to bottom: overlays, the main track, audio"),
  markers: z.array(MarkerSchema),
  settings: z.object({ magnet: z.boolean(), snapping: z.boolean(), linkage: z.boolean(), previewAxis: z.boolean() }),
  inSec: z.number().optional(),
  outSec: z.number().optional(),
  origin: z.object({ canvasId: z.string(), nodeId: z.string().optional(), preview: z.boolean().optional() }).optional().describe("a canvas sequence: the timeline under that canvas — nodeId = a sequence card, preview = the transient sequence of a clip being viewed"),
  sub: z.object({ docId: z.string(), clipId: z.string() }).optional().describe("an opened compound clip: this document is the inside of that clip (studio.openCompound); its edits write back into the clip"),
  createdAt: z.number(),
  updatedAt: z.number(),
});

/** which stored picture a clip tile shows: its poster, or an image clip's own STORED bytes — never a file read for a tile (null = the tile's colour) */
export function clipPictureKey(clip: Pick<Clip, "kind" | "posterKey" | "handle">): string | null {
  if (clip.kind !== "video" && clip.kind !== "image" && clip.kind !== "compound") return null;
  return pictureSourceKey({ kind: clip.kind, posterKey: clip.posterKey, blobKey: clip.handle?.src === "blob" ? clip.handle.key : undefined }, "poster");
}
