/**
 * The `filePicture` job (FR-PLN-05): a take that is a file on disk gets its
 * picture — an image its thumbnail, a video its first frame — made ONCE per
 * file, lazily (only a take somebody can see declares the need), in the
 * background, never while a gesture or playback is busy.
 *
 * - key `filePicture(<path>)`; the picture key is `filepic:<hash>`
 *   (filePictureKey) so two plans naming one file share it;
 * - the body decodes `toMediaSrc(path)` (`probeAndPoster`) and writes through
 *   THE picture writer (`storePicture`, with the probe's thumbnail) — the
 *   pictures live in the app's blob store and NEVER next to the file or in
 *   the kit folder;
 * - a picture already stored is not made again; a failure (a missing or
 *   undecodable file) is remembered for the session — no retry storm — and
 *   logged once at debug level; without file access (Node, the plain
 *   browser) the job answers "unavailable" and the colour box stays.
 */
import type { JobHandler, JobSpec } from "../../kernel/media/scheduler";
import { canonicalPath } from "../../kernel/media/probeCache";
import { filePictureKey } from "../filePictureKey";
import { MediaJobError } from "../thumbs/encodeThumb";
import type { PictureWrite } from "../pictures";
import type { ProbeResult } from "../probe";

export const FILE_PICTURE_KIND = "filePicture";

export interface FilePictureParams {
  path: string;
  kind: "image" | "video";
}

export const filePictureJobKey = (path: string): string => `${FILE_PICTURE_KIND}(${canonicalPath(path)})`;

export function filePictureJob(p: FilePictureParams): JobSpec<FilePictureParams> {
  return { kind: FILE_PICTURE_KIND, key: filePictureJobKey(p.path), params: p };
}

export interface FilePictureDeps {
  /** a file can be read here (Tauri: the asset protocol) */
  available(): boolean;
  srcOf(path: string): string;
  probe(src: string, kind: "image" | "video"): Promise<ProbeResult>;
  /** the picture key is in the blob store already */
  has(key: string): Promise<boolean>;
  store(w: PictureWrite): Promise<void>;
  log(message: string): void;
}

export function filePictureHandler(deps: FilePictureDeps): JobHandler<FilePictureParams, true> {
  const done = new Set<string>();
  const failed = new Map<string, string>();
  return {
    kind: FILE_PICTURE_KIND,
    lane: "decode",
    holdWhileBusy: true,
    async run(p) {
      if (!deps.available()) throw new MediaJobError("UNAVAILABLE", "file pictures are unavailable here (no file access)");
      const key = filePictureKey(p.path);
      if (done.has(key)) return true;
      const before = failed.get(key);
      if (before !== undefined) throw new MediaJobError("UNREADABLE", before);
      try {
        if (!(await deps.has(key))) {
          const r = await deps.probe(deps.srcOf(p.path), p.kind);
          // replace: a card that read "missing" before this write reads the new bytes
          await deps.store({ sourceKey: key, bytes: r.poster, thumb: r.thumb, replace: true });
        }
        done.add(key);
        return true;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        failed.set(key, msg);
        deps.log(`no picture for ${p.path}: ${msg}`);
        throw new MediaJobError("UNREADABLE", msg);
      }
    },
  };
}
