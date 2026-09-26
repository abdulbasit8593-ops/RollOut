/**
 * THE picture writer (the media standard S3): every picture the app shows on
 * a card — a poster, an image's own bytes, a screenshot, a prompt example —
 * is written here, and so is its 480 px card thumbnail (`thumb:<sourceKey>`).
 * One writer means one set of rules:
 *
 * - the bytes go to the blob store once (unless `alreadyStored`: a generated
 *   image the engine already wrote, a poster read back to warm it);
 * - the source's object URL is primed (no store read for the first viewer);
 * - the thumbnail is stored beside it, primed and INDEXED — handed over by
 *   the caller (the probe makes it from the halving chain it already built)
 *   or made by the scheduler's `makeThumb` job (priority near, held while a
 *   gesture or playback is busy, encoded off the main thread);
 * - `replace` re-primes both keys (mounted consumers re-resolve through
 *   `media.urlReplaced`) and invalidates every scheduler result that was
 *   derived from the old bytes.
 *
 * `primePosterUrl(` appears only here plus a short, reasoned whitelist
 * (tests/pictureWriters.characterization.test.ts): clip bytes, and the
 * writers that move in later steps.
 */
import { getStorage } from "../storage/storage";
import { primePosterUrl } from "./posterUrls";
import { mediaScheduler } from "./mediaWiring";
import { thumbIndex, type ThumbIndex } from "./thumbs/thumbIndex";
import { thumbKeyOf } from "../kernel/media/pictureKeys";
import { PRIORITY, type MediaScheduler } from "../kernel/media/scheduler";
import { makeThumbJob, makeThumbJobKey, pictureDependentKeys } from "./jobs/pictureJobs";

export interface PictureWrite {
  /** the poster key, or an image's own blob key */
  sourceKey: string;
  /** the 1280 picture (or the image itself): written unless `alreadyStored`, primed either way */
  bytes?: Blob;
  /** the bytes are in the blob store under sourceKey already */
  alreadyStored?: boolean;
  /** made by the caller (the probe's halving chain); else the scheduler makes it (`makeThumb`, priority near) */
  thumb?: Blob;
  /** the key held other bytes before: re-prime both keys and forget every result derived from the old ones */
  replace?: boolean;
}

export interface PictureWriterDeps {
  write(key: string, blob: Blob): Promise<void>;
  prime(key: string, blob: Blob, replace: boolean): void;
  index: ThumbIndex;
  scheduler: Pick<MediaScheduler, "declare" | "release" | "peek" | "subscribe" | "invalidate">;
}

export interface PictureWriter {
  storePicture(w: PictureWrite): Promise<void>;
  /** write + prime + index one thumbnail (the `makeThumb` job's last step); returns the thumb key */
  storeThumb(sourceKey: string, thumb: Blob): Promise<string>;
  /** make the thumbnail unless the index has it (priority near; the owner lets go once the result lands) */
  ensureThumb(sourceKey: string): void;
}

/** the owner a write's makeThumb need is declared under — one per source, released when the thumb lands */
export const pictureOwner = (sourceKey: string): string => `picture-write(${sourceKey})`;

export function createPictureWriter(deps: () => PictureWriterDeps): PictureWriter {
  const watching = new Map<string, () => void>();

  function storeThumb(sourceKey: string, thumb: Blob): Promise<string> {
    const d = deps();
    const tk = thumbKeyOf(sourceKey);
    return d.write(tk, thumb).then(() => {
      d.prime(tk, thumb, true); // a thumb is only ever (re)made fresh: a URL of an older one must not survive
      d.index.add(tk);
      return tk;
    });
  }

  function ensureThumb(sourceKey: string): void {
    const d = deps();
    const owner = pictureOwner(sourceKey);
    const jobKey = makeThumbJobKey(sourceKey);
    d.scheduler.declare(owner, [makeThumbJob(sourceKey)], PRIORITY.near);
    const letGo = () => {
      watching.get(owner)?.();
      watching.delete(owner);
      d.scheduler.release(owner);
    };
    if (d.scheduler.peek(jobKey)) return letGo(); // a result already there: nothing starts
    if (watching.has(owner)) return;
    const off = d.scheduler.subscribe(jobKey, () => {
      if (d.scheduler.peek(jobKey)) letGo();
    });
    watching.set(owner, off);
  }

  async function storePicture(w: PictureWrite): Promise<void> {
    const d = deps();
    const { sourceKey } = w;
    const replace = w.replace === true;
    const tk = thumbKeyOf(sourceKey);
    if (w.bytes && !w.alreadyStored) await d.write(sourceKey, w.bytes);
    if (w.bytes) d.prime(sourceKey, w.bytes, replace);
    if (replace) {
      // the new bytes are stored: an encode of the OLD ones still running is aborted before it can write its thumb
      if (!w.thumb) d.index.delete(tk); // the old thumb shows the old picture: nothing may read it until the new one is made
      d.scheduler.invalidate(makeThumbJobKey(sourceKey));
    }
    if (w.thumb) {
      await storeThumb(sourceKey, w.thumb);
      if (replace) for (const k of pictureDependentKeys(sourceKey)) d.scheduler.invalidate(k); // results read before the new thumb landed
      return;
    }
    if (replace) {
      for (const k of pictureDependentKeys(sourceKey)) if (k !== makeThumbJobKey(sourceKey)) d.scheduler.invalidate(k); // makeThumb re-runs already (above)
      ensureThumb(sourceKey);
      return;
    }
    await d.index.ready();
    if (!d.index.has(tk)) ensureThumb(sourceKey);
  }

  return { storePicture, storeThumb, ensureThumb };
}

/** the app's deps, read at call time (the storage adapter may be swapped; mediaWiring and this file import each other) */
const appWriter = createPictureWriter(() => ({
  write: (key, blob) => getStorage().setPoster(key, blob),
  prime: primePosterUrl,
  index: thumbIndex,
  scheduler: mediaScheduler,
}));

/** THE picture writer: bytes + thumbnail + prime + index (+ invalidate on replace) */
export const storePicture = (w: PictureWrite): Promise<void> => appWriter.storePicture(w);
/** a finished thumbnail: write + prime + index (the makeThumb job) */
export const storeThumb = (sourceKey: string, thumb: Blob): Promise<string> => appWriter.storeThumb(sourceKey, thumb);
