/**
 * Picture and waveform keys in the blob store (the media standard R1/R3).
 * Derived media is persisted by CONTENT key, so no launch recomputes it:
 *
 * - `thumb:<sourceKey>` — the 480 px card thumbnail of a 1280 picture (a
 *   poster, or an image's own bytes). One per source, shared by every card.
 * - `peaks:<mediaKey>` — a clip's waveform (Float32Array(640) as a Blob).
 *
 * Keys are OPAQUE and they nest (`thumb:poster:genvid:<id>`): nothing here or
 * anywhere else splits a key on ":". A changed thumbnail format or bucket
 * count is a NEW prefix (`thumb2:`), never a rewrite of old records.
 *
 * Pure: no DOM, no React, no zustand.
 */
import type { MediaHandle } from "../protocol/media";
import { probeCacheKey } from "./probeCache";

export const THUMB_PREFIX = "thumb:";
export const PEAKS_PREFIX = "peaks:";

export const thumbKeyOf = (sourceKey: string): string => `${THUMB_PREFIX}${sourceKey}`;

/**
 * Where a card's still comes from (a node-type manifest's `ui.media.picture`):
 * `poster` = data.posterKey (a video's poster; an image falls back to its own
 * bytes), `self` = the image bytes themselves (a generated image), `deck` =
 * several clip posters (a sequence card picks them per clip), `none` = no
 * picture (a sound card).
 */
export type PictureFrom = "poster" | "self" | "deck" | "none";

/** which blob key holds the card's 1280 picture: the poster, or the image itself; null = colour (+ a repair for a video) */
export function pictureSourceKey(d: { kind?: unknown; posterKey?: unknown; blobKey?: unknown }, picture: PictureFrom): string | null {
  if (picture === "none" || picture === "deck") return null;
  if (typeof d.posterKey === "string" && d.posterKey) return d.posterKey;
  const blobKey = typeof d.blobKey === "string" && d.blobKey ? d.blobKey : null;
  if (picture === "self" || d.kind === "image") return blobKey;
  return null; // a video without a poster: colour + repair
}

/**
 * The persisted waveform's key: a blob → `peaks:<key>`; a file → `peaks:h:<probeCacheKey(path,size,mtime)>`
 * (the identity needs a stat, done inside the job — without it there is no key yet); an ephemeral URL → null
 * (memory only; it dies with the session).
 */
export function peaksKeyOf(h: MediaHandle, ident?: { size: number; mtime: number }): string | null {
  switch (h.src) {
    case "blob":
      return `${PEAKS_PREFIX}${h.key}`;
    case "file":
      return ident ? `${PEAKS_PREFIX}h:${probeCacheKey(h.path, ident.size, ident.mtime)}` : null;
    case "ephemeral":
      return null;
  }
}
