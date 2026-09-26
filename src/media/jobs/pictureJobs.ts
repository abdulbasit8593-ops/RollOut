/**
 * The picture jobs of the media scheduler (the media standard S3):
 *
 * - `picture` (io lane, never held): `{sourceKey, tier}` → an object URL or
 *   null. The `thumb` tier reads `thumb:<sourceKey>` when the thumb index has
 *   it — the reads of one pump go to the blob store as ONE `getMany` (at most
 *   32 keys) — and otherwise needs `makeThumb` first. The `poster` tier is
 *   the 1280 picture itself (`urlCache.get(sourceKey)`).
 * - `makeThumb` (encode lane, held while busy): `{sourceKey}` → the thumb
 *   key. Reads the source picture, encodes the 480 px thumbnail off the main
 *   thread (`encodeThumb`) and stores it through `storeThumb` (write + prime +
 *   index). A source that is gone fails `MISSING`; one that cannot be decoded
 *   fails `UNDECODABLE` — a failure is kept for the session, never retried in
 *   a loop.
 *
 * Job keys are the source key wrapped in the job's name —
 * `picture.thumb(<sourceKey>)`, `makeThumb(<sourceKey>)` — opaque, never
 * split, and closed by ")" so one source's prefix never matches another's.
 */
import type { JobHandler, JobSpec } from "../../kernel/media/scheduler";
import type { UrlCache } from "../../kernel/media/urlCache";
import { thumbKeyOf } from "../../kernel/media/pictureKeys";
import type { ThumbIndex } from "../thumbs/thumbIndex";
import { MediaJobError } from "../thumbs/encodeThumb";

export const PICTURE_KIND = "picture";
export const MAKE_THUMB_KIND = "makeThumb";

/** the stored tiers a URL can come from (the colour tier needs no job) */
export type StoredTier = "thumb" | "poster";

export interface PictureParams {
  sourceKey: string;
  tier: StoredTier;
}
export interface MakeThumbParams {
  sourceKey: string;
}

export const pictureJobKey = (sourceKey: string, tier: StoredTier): string => `${PICTURE_KIND}.${tier}(${sourceKey})`;
export const makeThumbJobKey = (sourceKey: string): string => `${MAKE_THUMB_KIND}(${sourceKey})`;

export function pictureJob(sourceKey: string, tier: StoredTier): JobSpec<PictureParams> {
  return { kind: PICTURE_KIND, key: pictureJobKey(sourceKey, tier), params: { sourceKey, tier } };
}
export function makeThumbJob(sourceKey: string): JobSpec<MakeThumbParams> {
  return { kind: MAKE_THUMB_KIND, key: makeThumbJobKey(sourceKey), params: { sourceKey } };
}

/** the prefix of every `graded` result of one source (all tiers, all grades — gradedJob.ts builds the full keys) */
export const gradedJobPrefix = (sourceKey: string): string => `graded(${sourceKey})`;

/** every job result (or result prefix) that depends on a source's bytes — what a replaced picture invalidates */
export function pictureDependentKeys(sourceKey: string): string[] {
  return [pictureJobKey(sourceKey, "thumb"), pictureJobKey(sourceKey, "poster"), makeThumbJobKey(sourceKey), gradedJobPrefix(sourceKey)];
}

/** at most this many keys per batched blob-store read */
export const PICTURE_BATCH_MAX = 32;

/**
 * Collects the `get`s of one synchronous burst (a scheduler pump starts up to
 * six io jobs in a row) and reads them as ONE `getMany` in a microtask.
 */
export function createUrlBatcher(getMany: (keys: readonly string[]) => Promise<(string | null)[]>, max = PICTURE_BATCH_MAX) {
  let queue: { key: string; resolve(u: string | null): void; reject(e: unknown): void }[] = [];
  let scheduled = false;
  const run = () => {
    scheduled = false;
    const all = queue;
    queue = [];
    for (let i = 0; i < all.length; i += max) {
      const batch = all.slice(i, i + max);
      getMany(batch.map((b) => b.key)).then(
        (urls) => batch.forEach((b, j) => b.resolve(urls[j] ?? null)),
        (e) => batch.forEach((b) => b.reject(e)),
      );
    }
  };
  return {
    get(key: string): Promise<string | null> {
      return new Promise((resolve, reject) => {
        queue.push({ key, resolve, reject });
        if (!scheduled) {
          scheduled = true;
          queueMicrotask(run);
        }
      });
    },
  };
}

export interface PictureJobDeps {
  index: ThumbIndex;
  urls: Pick<UrlCache, "get" | "getMany" | "peek">;
  /** the blob store's read of one key */
  read(key: string): Promise<Blob | null>;
  encode(blob: Blob, signal: AbortSignal): Promise<Blob>;
  /** write + prime + index one thumbnail (pictures.ts — the one picture writer) */
  storeThumb(sourceKey: string, thumb: Blob): Promise<string>;
}

/** `picture`: a stored tier's object URL (null = the bytes are gone) */
export function pictureHandler(deps: PictureJobDeps): JobHandler<PictureParams, string | null> {
  const batch = createUrlBatcher((keys) => deps.urls.getMany(keys));
  const thumbUrl = async (sourceKey: string, ctx: Parameters<JobHandler["run"]>[1]): Promise<string | null> => {
    const tk = thumbKeyOf(sourceKey);
    // synchronous when the index is loaded, so every job of one pump joins the same batch
    if (!deps.index.loaded) await deps.index.ready();
    if (deps.index.has(tk) || !deps.index.authoritative) {
      const url = await batch.get(tk);
      if (url) return url;
    }
    const made = await ctx.need<string>(makeThumbJob(sourceKey));
    if (!made.ok) throw new MediaJobError(made.code, made.message);
    return deps.urls.peek(tk) ?? (await deps.urls.get(tk));
  };
  return {
    kind: PICTURE_KIND,
    lane: "io",
    holdWhileBusy: false,
    run: (p, ctx) => (p.tier === "poster" ? deps.urls.get(p.sourceKey) : thumbUrl(p.sourceKey, ctx)),
  };
}

/** `makeThumb`: the 480 px thumbnail of a stored picture, made once and kept */
export function makeThumbHandler(deps: PictureJobDeps): JobHandler<MakeThumbParams, string> {
  return {
    kind: MAKE_THUMB_KIND,
    lane: "encode",
    holdWhileBusy: true,
    async run({ sourceKey }, ctx) {
      const tk = thumbKeyOf(sourceKey);
      await deps.index.ready();
      if (deps.index.has(tk)) return tk; // made meanwhile (another writer, an earlier job) — never encode twice
      if (!deps.index.authoritative) {
        const there = await deps.read(tk); // an adapter without listKeys: ask the store itself
        if (there && there.size > 0) {
          deps.index.add(tk);
          return tk;
        }
      }
      const src = await deps.read(sourceKey);
      if (!src || src.size === 0) throw new MediaJobError("MISSING", `no picture bytes under ${sourceKey}`);
      if (ctx.signal.aborted) throw new MediaJobError("CANCELLED", "the thumbnail is no longer needed");
      const thumb = await deps.encode(src, ctx.signal);
      if (ctx.signal.aborted) throw new MediaJobError("CANCELLED", "the thumbnail is no longer needed");
      return deps.storeThumb(sourceKey, thumb);
    },
  };
}
