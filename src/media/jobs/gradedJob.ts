/**
 * The `graded` job of the media scheduler (the card media standard S5, I16):
 * a card whose node carries an effective grade shows its TIER picture
 * through the grade — the 480 px thumbnail graded at 480, the 1280 poster
 * at 1280 (`GRADE_EDGE`) — never the 1280 for a thumbnail-sized card, never
 * the original of a disk image.
 *
 * - lane `gpu` (one at a time), held while a gesture or playback is busy
 *   (`holdWhileBusy`), and at most ONE render per animation frame (the job
 *   waits for a frame before it renders);
 * - the source is the plain tier's URL (`ctx.need(picture)` — the same job
 *   the card declared for its plain picture, so it is read once);
 * - the result is an object URL kept in the in-memory LRU of
 *   `grade/thumbs.ts` under the JOB key, with the card's pin — never the blob
 *   store (I16). An eviction invalidates the job key (mediaWiring), so the
 *   scheduler never hands out a revoked URL;
 * - null = show the plain picture (no WebGL2, headless, a tainted source).
 *
 * Keys: `graded(<sourceKey>)(<tier>:<adjustHash>)` — opaque, never split;
 * `gradedJobPrefix(sourceKey)` covers every tier and grade of one source,
 * which is what a replaced picture invalidates.
 */
import type { JobHandler, JobSpec } from "../../kernel/media/scheduler";
import { adjustHash, type AdjustParams } from "../grade/schema";
import { GRADE_EDGE } from "../grade/thumbs";
import { MediaJobError } from "../thumbs/encodeThumb";
import { gradedJobPrefix, pictureJob, type StoredTier } from "./pictureJobs";

export { gradedJobPrefix };

export const GRADED_KIND = "graded";

export interface GradedParams {
  sourceKey: string;
  tier: StoredTier;
  adjust: AdjustParams;
}

export const gradedJobKey = (sourceKey: string, tier: StoredTier, a: AdjustParams): string => `${gradedJobPrefix(sourceKey)}(${tier}:${adjustHash(a)})`;

export function gradedJob(sourceKey: string, tier: StoredTier, a: AdjustParams): JobSpec<GradedParams> {
  return { kind: GRADED_KIND, key: gradedJobKey(sourceKey, tier, a), params: { sourceKey, tier, adjust: a } };
}

export interface GradedJobDeps {
  /** resolves on the next animation frame (the one-render-per-frame pacing) */
  frame(): Promise<void>;
  /** the LRU's URL for a key, if still kept */
  peek(key: string): string | null;
  /** render `srcUrl` through the grade at `edge`; null = the plain picture */
  render(srcUrl: string, a: AdjustParams, edge: number): Promise<{ url: string; bytes: number } | null>;
  /** keep a rendered URL in the LRU under the job key */
  put(key: string, url: string, bytes: number): void;
  /** give back a URL that was rendered for a need that went away */
  release(url: string): void;
}

export function gradedHandler(deps: GradedJobDeps): JobHandler<GradedParams, string | null> {
  return {
    kind: GRADED_KIND,
    lane: "gpu",
    holdWhileBusy: true,
    async run(p, ctx) {
      const key = gradedJobKey(p.sourceKey, p.tier, p.adjust);
      const kept = deps.peek(key);
      if (kept) return kept;
      const src = await ctx.need<string | null>(pictureJob(p.sourceKey, p.tier));
      if (!src.ok) throw new MediaJobError(src.code, src.message);
      if (!src.value) return null;
      await deps.frame();
      if (ctx.signal.aborted) throw new MediaJobError("CANCELLED", "the graded picture is no longer needed");
      const out = await deps.render(src.value, p.adjust, GRADE_EDGE[p.tier]);
      if (!out) return null;
      if (ctx.signal.aborted) {
        deps.release(out.url);
        throw new MediaJobError("CANCELLED", "the graded picture is no longer needed");
      }
      deps.put(key, out.url, out.bytes);
      return out.url;
    },
  };
}
