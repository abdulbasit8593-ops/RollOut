/** Resolve a gallery item (or canvas image) to a displayable URL. */
import { convertFileSrc } from "@tauri-apps/api/core";
import { peekPosterUrl } from "../media/posterUrls";
import type { GalleryItem } from "./galleryStore";

const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function gallerySrc(item: GalleryItem): string | null {
  if (item.source.kind === "fs") return isTauri ? convertFileSrc(item.source.absPath) : null;
  const k=item.source.blobKey ?? item.source.posterKey; return k ? peekPosterUrl(k) : null;
}

export function canvasImageSrc(img: { blobKey?: string; posterKey?: string; path?: string }): string | null {
  const k=img.blobKey ?? img.posterKey; const blob = k ? peekPosterUrl(k) : null;
  if (blob) return blob;
  if (img.path) return isTauri ? convertFileSrc(img.path) : img.path;
  return null;
}

/** Load an image just enough to learn its natural size. */
export function probeImageDims(src: string): Promise<{ w: number; h: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Canvas node size for an image: fixed 300px height, width by ratio. */
export function nodeSizeFor(w?: number, h?: number): { w: number; h: number } {
  if (!w || !h) return { w: 176, h: 300 };
  const width = Math.round((300 * w) / h);
  return { w: Math.min(560, Math.max(110, width)), h: 300 };
}
