/**
 * `itemSrc` as a React hook (Phase 5, G9): a clip whose bytes live in the
 * blob store (`mediaBlobKey`) resolves LAZILY through the kernel URL cache —
 * the library no longer warms every clip URL at boot, so the first tile or
 * preview that needs one asks for it and re-renders when it lands. Disk and
 * browser-demo locations resolve synchronously as before.
 *
 * FP1-6: posters and blob-backed clips resolve through `ctx.media.useUrl`
 * (the SDK's media URL hook) once the plugin is activated — the same
 * function the app's own components use, so React sees one hook either way.
 */
import { useMediaUrl } from "../../media/useMediaUrl";
import { itemSrc } from "./libraryFs";
import { getLibraryCtx } from "./libraryStore";
import type { LibraryItem, LibraryRoot } from "./types";

/** a blob-store key → its URL, through the SDK hook when the plugin is live */
export function useLibraryPoster(key: string | undefined): string | null {
  const useUrl = getLibraryCtx()?.media.useUrl ?? useMediaUrl;
  return useUrl(key ? { src: "blob", key } : null);
}

export function useItemSrc(item: LibraryItem | undefined, roots: LibraryRoot[]): string | null {
  const blobUrl = useLibraryPoster(item?.mediaBlobKey);
  if (!item) return null;
  if (item.mediaBlobKey) return blobUrl ?? itemSrc(item, roots); // a blob-backed item with a disk location still plays from disk while the URL resolves
  return itemSrc(item, roots);
}
