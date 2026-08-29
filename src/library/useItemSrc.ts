/**
 * `itemSrc` as a React hook (Phase 5, G9): a clip whose bytes live in the
 * blob store (`mediaBlobKey`) resolves LAZILY through the kernel URL cache —
 * the library no longer warms every clip URL at boot, so the first tile or
 * editor that needs one asks for it and re-renders when it lands. Disk and
 * browser-demo locations resolve synchronously as before.
 */
import { usePosterUrl } from "../media/posterUrls";
import { itemSrc } from "./libraryFs";
import type { LibraryItem, LibraryRoot } from "./types";

export function useItemSrc(item: LibraryItem | undefined, roots: LibraryRoot[]): string | null {
  const blobUrl = usePosterUrl(item?.mediaBlobKey);
  if (!item) return null;
  if (item.mediaBlobKey) return blobUrl ?? itemSrc(item, roots); // a blob-backed item with a disk location still plays from disk while the URL resolves
  return itemSrc(item, roots);
}
