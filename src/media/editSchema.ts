/**
 * FP1-2 — the trim + speed parameters, schema FIRST (pack §4): the zod
 * schemas here are the single source of truth for ranges, defaults and the
 * agent-facing descriptions; the Inspector sliders, the `trim.set` /
 * `speed.set` commands, `describe_command` and the tests all derive from
 * them. The values live on `node.data` (`trim`, `speed`), persist with the
 * canvas, are undoable and copied with the node. The stored bytes never
 * change (I16) — trim and speed are how the clip is PLAYED (preview now,
 * export later), not what it is.
 */
import { z } from "zod";

export const SPEED_MIN = 0.1;
export const SPEED_MAX = 8;
export const SPEED_DEFAULT = 1;
/** the quick buttons beside the speed slider */
export const SPEED_PRESETS = [0.5, 1, 2, 4] as const;

export const SpeedSchema = z
  .number()
  .min(SPEED_MIN)
  .max(SPEED_MAX)
  .describe(`playback speed multiplier: ${SPEED_MIN}× (very slow) … ${SPEED_MAX}× (very fast); ${SPEED_DEFAULT} = normal. Preview and (later) export honour it; the stored clip never changes.`);

/** two handles may never sit closer than this (seconds) */
export const MIN_TRIM_SPAN = 0.05;

/** the two fields alone (a command's params extend this); TrimSchema adds the span rule */
export const TrimFieldsSchema = z.object({
  inSec: z.number().min(0).describe("where playback starts — seconds into the ORIGINAL clip"),
  outSec: z.number().min(0).describe("where playback stops and loops back — seconds into the ORIGINAL clip; must be later than inSec"),
});

export const TrimSchema = TrimFieldsSchema.refine((t) => t.outSec - t.inSec >= MIN_TRIM_SPAN, { message: `outSec must be at least ${MIN_TRIM_SPAN}s after inSec`, path: ["outSec"] }).describe(
  "the playable window of a clip; a node without one plays the whole clip",
);
export type Trim = z.infer<typeof TrimSchema>;

/** What a video-bearing node's data can say about its length and edits. */
export interface ClipEditData {
  trim?: Trim;
  speed?: number;
  /** the real length read from loadedmetadata (FP1-2); absent until first preview */
  mediaDurationSec?: number;
  /** an asset's probed length, or a generated clip's REQUESTED length */
  durationSec?: number;
}

/** The clip's length as far as anything knows it: the probed/real value first, the requested one second, else null. */
export function clipDuration(d: ClipEditData): number | null {
  if (typeof d.mediaDurationSec === "number" && d.mediaDurationSec > 0) return d.mediaDurationSec;
  if (typeof d.durationSec === "number" && d.durationSec > 0) return d.durationSec;
  return null;
}

/** The window playback actually uses: the stored trim clamped into the known duration, else the whole clip. */
export function effectiveTrim(d: ClipEditData, knownDuration?: number | null): { inSec: number; outSec: number } {
  const duration = knownDuration ?? clipDuration(d);
  const whole = { inSec: 0, outSec: duration ?? Number.POSITIVE_INFINITY };
  const t = d.trim;
  if (!t) return whole;
  const outSec = duration ? Math.min(t.outSec, duration) : t.outSec;
  const inSec = Math.min(Math.max(0, t.inSec), Math.max(0, outSec - MIN_TRIM_SPAN));
  return { inSec, outSec };
}

/** true when a trim covers the whole clip (the Inspector then stores NO trim — "absent = whole clip") */
export function isWholeClip(t: Trim, duration: number): boolean {
  return t.inSec <= 0.01 && t.outSec >= duration - 0.01;
}

export const effectiveSpeed = (d: { speed?: number }): number => (typeof d.speed === "number" ? d.speed : SPEED_DEFAULT);
export const isDefaultSpeed = (speed: number | undefined): boolean => speed === undefined || Math.abs(speed - SPEED_DEFAULT) < 1e-9;
