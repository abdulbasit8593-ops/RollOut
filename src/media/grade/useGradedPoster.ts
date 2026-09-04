/**
 * A card's graded poster (FP1-3): null while the node has no effective grade
 * (show the plain poster), else the LRU's URL for `poster + grade` — kicking
 * off the offscreen render when it is missing, and re-rendering only when the
 * STORED grade changes (a commit), never per slider input: the live override
 * lives in useLiveEdit and cards do not read it. A malformed stored grade
 * reads as identity (`adjustOf`). While mounted the card PINS its key so the
 * LRU never evicts (and revokes) a thumbnail that is on screen.
 */
import { useEffect, useSyncExternalStore } from "react";
import { adjustOf, isEffective } from "./schema";
import { peekGradedPoster, pinGradedPoster, renderGradedPoster, subscribeGradedPosters, thumbKey } from "./thumbs";

export function useGradedPoster(posterUrl: string | null | undefined, adjust: unknown): string | null {
  const a = adjust === undefined ? null : adjustOf(adjust);
  const key = posterUrl && a && isEffective(a) ? thumbKey(posterUrl, a) : null;
  const url = useSyncExternalStore(
    subscribeGradedPosters,
    () => (key ? peekGradedPoster(key) : null),
    () => null,
  );
  useEffect(() => {
    if (!key || !posterUrl || !a) return;
    const unpin = pinGradedPoster(key);
    if (!peekGradedPoster(key)) void renderGradedPoster(posterUrl, a);
    return unpin;
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return key ? url : null;
}
