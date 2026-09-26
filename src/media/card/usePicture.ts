/**
 * The React doors to the media scheduler (the card media standard R3): a
 * component DECLARES what it needs and reads the result — it never starts
 * async media work in its own effect.
 *
 * - `usePicture(sourceKey, {tier, owner, priority, adjust})` — a stored
 *   tier's object URL (`picture` job: the 480 px `thumb:` or the 1280
 *   poster), and, when `adjust` changes pixels, the same tier through the
 *   grade (`graded` job, in-memory only — I16) once it is rendered. The plain
 *   picture shows until the graded one lands. The colour tier needs nothing.
 * - `usePeaks(handle, {owner, allowInPageDecode, …})` — a clip's persisted
 *   waveform (`peaks` job). A card passes `allowInPageDecode: false`, so its
 *   need never decodes a whole file in the page; the result is null while
 *   pending or when the waveform is deferred (the card draws a dotted line).
 *
 * One owner per component: `declare` REPLACES what the owner needs, the
 * priority follows `reprioritize` (never a re-declare, which would abort a
 * running job), and the unmount releases it. Results arrive in the
 * scheduler's one flush per frame, so a screen of cards commits once.
 */
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import "../mediaWiring";
import { mediaScheduler } from "../mediaWiring";
import { PRIORITY, type JobResult, type JobSpec, type MediaScheduler, type NeedPriority } from "../../kernel/media/scheduler";
import { thumbKeyOf } from "../../kernel/media/pictureKeys";
import { urlCache } from "../../kernel/media/urlCache";
import { handleId, type MediaHandle } from "../../kernel/protocol/media";
import type { PictureTier } from "../tiers";
import { pictureJob, pictureJobKey, type StoredTier } from "../jobs/pictureJobs";
import { gradedJob, gradedJobKey } from "../jobs/gradedJob";
import { pinGradedPoster } from "../grade/thumbs";
import type { AdjustParams } from "../grade/schema";

export type PictureState = "pending" | "ready" | "missing" | "failed";

export interface PictureAnswer {
  /** the URL to show (the graded one when it is there, else the plain tier's); null = the colour */
  url: string | null;
  /** the plain tier's state: pending, ready, missing (no bytes under the key) or failed (undecodable / an error) */
  state: PictureState;
}

const PENDING: PictureAnswer = Object.freeze({ url: null, state: "pending" });

/** what one plain + graded result pair means for a card (pure); `fallbackUrl` = a URL the cache holds for the key already */
export function pictureAnswer(plain: JobResult<string | null> | undefined, graded: JobResult<string | null> | undefined, fallbackUrl: string | null): PictureAnswer {
  const gradedUrl = graded?.ok && graded.value ? graded.value : null;
  if (plain === undefined) return gradedUrl || fallbackUrl ? { url: gradedUrl ?? fallbackUrl, state: "pending" } : PENDING;
  if (plain.ok) return plain.value ? { url: gradedUrl ?? plain.value, state: "ready" } : fallbackUrl ? { url: fallbackUrl, state: "ready" } : { url: null, state: "missing" };
  return { url: null, state: plain.code === "MISSING" ? "missing" : "failed" };
}

/** the stored tier a picture tier reads (the colour tier reads none) */
export const storedTierOf = (tier: PictureTier): StoredTier | null => (tier === "color" ? null : tier);

/**
 * One owner's needs over the app scheduler: declare on key change, reprioritise on priority change,
 * release on unmount / owner change. `specs` is keyed by `keysKey` (a stable string of the job keys).
 */
export function useNeeds(owner: string, specs: readonly JobSpec[], keysKey: string, priority: NeedPriority, sched: MediaScheduler = mediaScheduler): void {
  const prio = useRef(priority);
  prio.current = priority;
  const specsRef = useRef(specs);
  specsRef.current = specs;
  useEffect(() => () => sched.release(owner), [owner, sched]);
  useEffect(() => {
    sched.declare(owner, specsRef.current, prio.current);
  }, [owner, keysKey, sched]);
  useEffect(() => {
    sched.reprioritize(owner, priority);
  }, [owner, priority, sched]);
}

/** subscribe a component to a set of result keys (the scheduler calls listeners only inside its frame flush) */
function useResults<T>(keys: readonly (string | null)[], read: () => T, sched: MediaScheduler): T {
  const joined = keys.filter(Boolean).join("\n");
  const subscribe = useCallback(
    (cb: () => void) => {
      const offs = joined ? joined.split("\n").map((k) => sched.subscribe(k, cb)) : [];
      return () => offs.forEach((o) => o());
    },
    [joined, sched],
  );
  return useSyncExternalStore(subscribe, read, read);
}

export interface UsePictureOptions {
  tier: PictureTier;
  owner: string;
  priority?: NeedPriority;
  /** an effective grade: the tier is also rendered through it (graded job) */
  adjust?: AdjustParams | null;
  /** tests: another scheduler */
  scheduler?: MediaScheduler;
}

export function usePicture(sourceKey: string | null, o: UsePictureOptions): PictureAnswer {
  const sched = o.scheduler ?? mediaScheduler;
  const tier = storedTierOf(o.tier);
  const key = sourceKey && tier ? sourceKey : null;
  const plainKey = key && tier ? pictureJobKey(key, tier) : null;
  const gradedKey = key && tier && o.adjust ? gradedJobKey(key, tier, o.adjust) : null;
  const specs: JobSpec[] = [];
  if (key && tier) {
    specs.push(pictureJob(key, tier));
    if (o.adjust) specs.push(gradedJob(key, tier, o.adjust));
  }
  useNeeds(o.owner, specs, `${plainKey ?? ""}\n${gradedKey ?? ""}`, o.priority ?? PRIORITY.visible, sched);

  // a mounted card pins its graded picture, so the LRU never revokes a URL it shows
  useEffect(() => (gradedKey ? pinGradedPoster(gradedKey) : undefined), [gradedKey]);

  const cache = useRef<{ plain: unknown; graded: unknown; fb: string | null; out: PictureAnswer } | null>(null);
  const read = (): PictureAnswer => {
    if (!plainKey || !key || !tier) return PENDING;
    const plain = sched.peek<string | null>(plainKey);
    const graded = gradedKey ? sched.peek<string | null>(gradedKey) : undefined;
    // before the first result, a URL the cache already minted (a remount never flashes); after a "missing" answer, bytes
    // primed since (a writer that has not moved onto storePicture yet) — a peek, never a read
    const fb = plain === undefined || (plain.ok && !plain.value) ? urlCache.peek(tier === "thumb" ? thumbKeyOf(key) : key) : null;
    const c = cache.current;
    if (c && c.plain === plain && c.graded === graded && c.fb === fb) return c.out;
    const out = pictureAnswer(plain, graded, fb);
    cache.current = { plain, graded, fb, out };
    return out;
  };
  return useResults([plainKey, gradedKey], read, sched);
}

/* ------------------------------------------------------------ waveform peaks */

export const PEAKS_KIND = "peaks";

export interface PeaksParams {
  handle: MediaHandle;
  durationSec: number;
  /** the Inspector / timeline / Library may decode a whole file in the page ONCE (persisted); a card never */
  allowInPageDecode: boolean;
}

/** a card's need and an inspector's need are different jobs (a deferred card result must not block the inspect decode) */
export const peaksJobKey = (h: MediaHandle, allowInPageDecode: boolean): string => `${PEAKS_KIND}${allowInPageDecode ? ".decode" : ""}(${handleId(h)})`;

export function peaksJob(h: MediaHandle, durationSec: number, allowInPageDecode: boolean): JobSpec<PeaksParams> {
  return { kind: PEAKS_KIND, key: peaksJobKey(h, allowInPageDecode), params: { handle: h, durationSec, allowInPageDecode } };
}

export interface UsePeaksOptions {
  owner: string;
  durationSec?: number;
  allowInPageDecode: boolean;
  priority?: NeedPriority;
  scheduler?: MediaScheduler;
}

export function usePeaks(handle: MediaHandle | null, o: UsePeaksOptions): Float32Array | null {
  const sched = o.scheduler ?? mediaScheduler;
  const key = handle ? peaksJobKey(handle, o.allowInPageDecode) : null;
  const specs = handle ? [peaksJob(handle, o.durationSec ?? 0, o.allowInPageDecode)] : [];
  useNeeds(o.owner, specs, key ?? "", o.priority ?? PRIORITY.visible, sched);
  const read = (): Float32Array | null => {
    if (!key) return null;
    const r = sched.peek<Float32Array>(key);
    return r?.ok ? r.value : null;
  };
  return useResults([key], read, sched);
}
