/**
 * The strip under the canvas and the Inspector (the media standard S8):
 * THE INSPECTOR IS THE PLAYER. While a card's own sequence shows on the
 * strip, the two stay in step through the Inspector clock's discrete
 * events — never a per-frame mirror between two stores:
 *
 * - `followInspector`: the Inspector's `pause`, `seek` and `ended` for THIS
 *   card each commit the strip's transport once (source seconds → timeline
 *   seconds through the card's clip). `play` and every per-frame publish
 *   commit nothing: while it plays, the strip's playhead LINE reads the
 *   clock itself (`stripLineClock`, a `mapClock` view in timeline seconds).
 * - `askInspectorSeek`: a seek made on the strip (the ruler, a scrub, a
 *   caption, a key) asks the Inspector's video to move there
 *   (`requestSeek`, "strip") — unless the Inspector already stands there,
 *   which is what its own commit coming back looks like. No echo flag.
 *
 * Pure: a clock in, callbacks out (no React, no stores) — tested headless.
 */
import { mapClock, type PlayClock, type ReadClock } from "../../kernel/media/playClock";

/** the two directions of one card's clip on its own sequence */
export interface StripMapping {
  toTimeline(sourceSec: number): number;
  toSource(timelineSec: number): number;
}

/** closer than this (timeline seconds) counts as "already there" */
export const SYNC_EPS = 0.03;

/** the mapping through a clip placed at `startSec`, cut from `inSec`, played at `speed` (pure) */
export function stripMapping(clip: { startSec: number; inSec: number; speed: number }): StripMapping {
  const speed = Math.max(0.01, clip.speed);
  return {
    toTimeline: (src) => clip.startSec + Math.max(0, src - clip.inSec) / speed,
    toSource: (tl) => clip.inSec + Math.max(0, tl - clip.startSec) * speed,
  };
}

/** the Inspector's pause / seek / ended for `sourceId` → `commit(timelineSec)`, once each; returns the disposer */
export function followInspector(clock: ReadClock, sourceId: string, map: StripMapping, commit: (timelineSec: number) => void): () => void {
  return clock.on((e) => {
    if (e.type !== "pause" && e.type !== "seek" && e.type !== "ended") return;
    if (e.sourceId !== sourceId) return;
    commit(map.toTimeline(e.t));
  });
}

/** a seek on the strip → the Inspector's video, when it plays this card and is not already there; true = asked */
export function askInspectorSeek(clock: PlayClock, sourceId: string, map: StripMapping, timelineSec: number): boolean {
  const f = clock.get();
  if (f.sourceId !== sourceId) return false;
  if (Math.abs(map.toTimeline(f.t) - timelineSec) < SYNC_EPS) return false;
  clock.requestSeek(map.toSource(timelineSec), "strip");
  return true;
}

/** what the strip's playhead line reads while the Inspector plays this card: the clock in timeline seconds */
export function stripLineClock(clock: ReadClock, sourceId: string, map: StripMapping): { clock: ReadClock; sourceId: string } {
  return { clock: mapClock(clock, map.toTimeline), sourceId };
}
