/**
 * The picture key of a file on disk (FR-PLN-05): `filepic:<hash of the
 * canonical path>`. The same file has the same key in every plan, so two plans
 * that name it share one picture. The hash is two cyrb53 passes (106 bits of
 * hex), over the canonical path (`canonicalPath`: slashes forward, a drive
 * letter lower-cased).
 */
import { canonicalPath, hashString } from "../kernel/media/probeCache";

export const FILE_PICTURE_PREFIX = "filepic:";

export function filePictureKey(path: string): string {
  const c = canonicalPath(path);
  return `${FILE_PICTURE_PREFIX}${hashString(c)}${hashString(c, 1)}`;
}
