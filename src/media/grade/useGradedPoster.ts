/**
 * A card's graded poster (FP1-3): null while the node has no effective grade
 * (show the plain poster), else the LRU's URL for `poster + grade` — kicking
 * off the offscreen render when it is missing, and re-rendering only when the
 * STORED grade changes (a commit), never per slider input: the live override
 * lives in useLiveEdit and cards do not read it.
 */
import { useEffect, useSyncExternalStore } from "react";
import { isEffective, type AdjustParams } from "./schema";
import { peekGradedPoster, renderGradedPoster, subscribeGradedPosters, thumbKey } from "./thumbs";

export function useGradedPoster(posterUrl: string | null | undefined, adjust: AdjustParams | undefined): string | null {
  const key = posterUrl && adjust && isEffective(adjust) ? thumbKey(posterUrl, adjust) : null;
  const url = useSyncExternalStore(
    subscribeGradedPosters,
    () => (key ? peekGradedPoster(key) : null),
    () => null,
  );
  useEffect(() => {
    if (key && posterUrl && adjust && !peekGradedPoster(key)) void renderGradedPoster(posterUrl, adjust);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return key ? url : null;
}
