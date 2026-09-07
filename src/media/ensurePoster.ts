/**
 * A poster is PROVEN before it is stored (FP3-0). A provider's thumbnail is
 * best-effort: an empty or undecodable blob used to be primed as the card's
 * picture, and the browser painted its broken-image glyph until the mouse
 * hovered and the real clip played. Now the kit decodes the poster; when it
 * fails, the clip's first frame is decoded locally (the same probe a dropped
 * file goes through), so a generated video always has a real picture.
 */
import { probeAndPoster } from "./probe";
import { term } from "../plugins/terminal/store";

/** true when the bytes decode as an image (headless environments trust non-empty bytes) */
export async function posterDecodes(poster: Blob | null | undefined): Promise<boolean> {
  if (!poster || poster.size === 0) return false;
  if (typeof createImageBitmap === "undefined") return true;
  try {
    const bmp = await createImageBitmap(poster);
    bmp.close();
    return true;
  } catch {
    return false;
  }
}

export interface ProvenPoster {
  poster: Blob;
  avgColor?: string;
  width?: number;
  height?: number;
  /** where the picture came from: the provider's thumbnail, a local first-frame decode, or nothing (headless) */
  source: "provider" | "decoded" | "empty";
}

/** The provider's poster when it decodes; else the clip's first frame; else the empty placeholder (only headless). */
export async function proveVideoPoster(poster: Blob | null | undefined, clipUrl: string | null | undefined): Promise<ProvenPoster> {
  if (await posterDecodes(poster)) return { poster: poster!, source: "provider" };
  if (clipUrl && typeof document !== "undefined") {
    try {
      const p = await probeAndPoster(clipUrl, "video");
      return { poster: p.poster, avgColor: p.avgColor, width: p.width, height: p.height, source: "decoded" };
    } catch (e) {
      term.warn("media", "the clip's first frame could not be decoded for its poster — the card shows its average colour", e instanceof Error ? e.message : String(e));
    }
  }
  return { poster: poster && poster.size > 0 ? poster : new Blob([], { type: "image/jpeg" }), source: "empty" };
}
