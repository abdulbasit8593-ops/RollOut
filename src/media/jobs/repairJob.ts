/**
 * The `posterRepair` job of the media scheduler (the card media standard
 * R3): a video card whose picture could not be shown — its poster is gone,
 * empty or undecodable — gets the clip's first frame decoded into its
 * poster key, once.
 *
 * - lane `decode` (one in-page decode at a time), held while a gesture or
 *   playback is busy;
 * - the body is the one poster repair (`repair` — repairPoster.ts's decode,
 *   store, prime-replace and no-snapshot avgColor patch); on success the
 *   derived pictures of the old bytes are thrown away through the one picture
 *   writer (`refresh` = storePicture replace: the thumbnail is made again, the
 *   scheduler forgets every picture / graded result of the poster key);
 * - a repair that fails is kept as the session's answer (`UNREPAIRABLE`) —
 *   never a retry loop.
 *
 * Declared by CardPicture's error path (`posterRepairJob`); the key is the
 * poster key, so every card showing one poster shares one repair.
 */
import type { JobHandler, JobSpec } from "../../kernel/media/scheduler";
import { MediaJobError } from "../thumbs/encodeThumb";

export const POSTER_REPAIR_KIND = "posterRepair";

export interface PosterRepairParams {
  nodeId: string;
  blobKey: string;
  posterKey: string;
}

export const posterRepairJobKey = (posterKey: string): string => `${POSTER_REPAIR_KIND}(${posterKey})`;

export function posterRepairJob(p: PosterRepairParams): JobSpec<PosterRepairParams> {
  return { kind: POSTER_REPAIR_KIND, key: posterRepairJobKey(p.posterKey), params: p };
}

export interface PosterRepairDeps {
  /** decode the clip's first frame into the poster key; false when it could not */
  repair(nodeId: string, blobKey: string, posterKey: string): Promise<boolean>;
  /** the poster key holds new bytes: remake what was derived from the old ones */
  refresh(posterKey: string): Promise<void>;
}

export function posterRepairHandler(deps: PosterRepairDeps): JobHandler<PosterRepairParams, true> {
  return {
    kind: POSTER_REPAIR_KIND,
    lane: "decode",
    holdWhileBusy: true,
    async run(p) {
      const ok = await deps.repair(p.nodeId, p.blobKey, p.posterKey);
      if (!ok) throw new MediaJobError("UNREPAIRABLE", `the first frame of ${p.blobKey} could not be decoded`);
      await deps.refresh(p.posterKey);
      return true;
    },
  };
}
