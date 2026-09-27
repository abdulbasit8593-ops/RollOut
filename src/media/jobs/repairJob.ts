/**
 * The `posterRepair` job of the media scheduler (the card media standard
 * R3): a video card whose picture could not be shown — its poster is gone,
 * empty or undecodable — gets the clip's first frame decoded into its
 * poster key, once.
 *
 * - lane `decode` (one in-page decode at a time), held while a gesture or
 *   playback is busy;
 * - the body is the one poster repair (`repair` — repairPoster.ts: a stored
 *   poster that decodes is kept and only its derived pictures are remade;
 *   otherwise the clip's first frame is decoded and written through the one
 *   picture writer, storePicture replace — the thumbnail is made again, the
 *   scheduler forgets every picture / graded result of the poster key — plus
 *   the no-snapshot avgColor patch);
 * - a repair that fails is kept as the session's answer (`UNREPAIRABLE`) —
 *   never a retry loop.
 *
 * Declared by CardPicture's error path and by the keys-only sweep on a canvas
 * open (`posterRepairJob`; the sweep marks the key `missing`); the key is the
 * poster key, so every card showing one poster shares one repair.
 */
import type { JobHandler, JobSpec } from "../../kernel/media/scheduler";
import { MediaJobError } from "../thumbs/encodeThumb";

export const POSTER_REPAIR_KIND = "posterRepair";

export interface PosterRepairParams {
  nodeId: string;
  blobKey: string;
  posterKey: string;
  /** the sweep found no stored poster: skip the stored-poster check */
  missing?: boolean;
  /** the canvas the need came from (the sweep's); a drawn card's is the open canvas */
  canvasId?: string | null;
}

export const posterRepairJobKey = (posterKey: string): string => `${POSTER_REPAIR_KIND}(${posterKey})`;

export function posterRepairJob(p: PosterRepairParams): JobSpec<PosterRepairParams> {
  return { kind: POSTER_REPAIR_KIND, key: posterRepairJobKey(p.posterKey), params: p };
}

export interface PosterRepairDeps {
  /** make the poster key showable again (its derived pictures remade through the one writer); false when it could not */
  repair(p: PosterRepairParams): Promise<boolean>;
}

export function posterRepairHandler(deps: PosterRepairDeps): JobHandler<PosterRepairParams, true> {
  return {
    kind: POSTER_REPAIR_KIND,
    lane: "decode",
    holdWhileBusy: true,
    async run(p) {
      const ok = await deps.repair(p);
      if (!ok) throw new MediaJobError("UNREPAIRABLE", `the first frame of ${p.blobKey} could not be decoded`);
      return true;
    },
  };
}
