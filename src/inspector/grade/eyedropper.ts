/**
 * The HSL eyedropper (FP1-3, plan decision 10): a click on the preview reads
 * ONE pixel of the media element through a 2D canvas (no second WebGL
 * context) and picks the nearest of the eight hue ranges. The geometry
 * (where an `object-fit: contain` element actually draws its media inside
 * its box) and the hue maths are pure and unit-tested; `samplePixel` is the
 * thin DOM edge — null when the click fell in the letterbox or the element
 * is cross-origin tainted (a disk file through a foreign scheme).
 */
import { RANGE_HUES, RANGE_NAMES, type RangeName } from "../../media/grade/schema";
import { sourceSize } from "../../media/grade/renderer";

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** where an object-fit: contain media of sw × sh sits inside `box` (null for a degenerate size) */
export function containRect(box: Box, sw: number, sh: number): (Box & { scale: number }) | null {
  if (!(sw > 0) || !(sh > 0) || !(box.width > 0) || !(box.height > 0)) return null;
  const scale = Math.min(box.width / sw, box.height / sh);
  const width = sw * scale;
  const height = sh * scale;
  return { left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) / 2, width, height, scale };
}

/** a client point → the source pixel under it, or null in the letterbox */
export function sourcePoint(box: Box, sw: number, sh: number, clientX: number, clientY: number): [number, number] | null {
  const r = containRect(box, sw, sh);
  if (!r) return null;
  const x = (clientX - r.left) / r.scale;
  const y = (clientY - r.top) / r.scale;
  if (x < 0 || y < 0 || x >= sw || y >= sh) return null;
  return [Math.floor(x), Math.floor(y)];
}

/** hue (degrees) and saturation (0…1) of an 8-bit RGB pixel */
export function hueOf(r: number, g: number, b: number): { h: number; s: number } {
  const R = r / 255;
  const G = g / 255;
  const B = b / 255;
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const d = max - min;
  if (d < 1e-6) return { h: 0, s: 0 };
  let h = max === R ? 60 * (((G - B) / d) % 6) : max === G ? 60 * ((B - R) / d + 2) : 60 * ((R - G) / d + 4);
  if (h < 0) h += 360;
  return { h, s: max > 0 ? d / max : 0 };
}

/** the range whose centre hue is nearest (wrapping at 360°); null for gray */
export function nearestRange(h: number, s: number): RangeName | null {
  if (s < 0.08) return null;
  let best: RangeName = RANGE_NAMES[0];
  let bestD = Infinity;
  for (const n of RANGE_NAMES) {
    let d = Math.abs(((h - RANGE_HUES[n]) % 360) + 360) % 360;
    if (d > 180) d = 360 - d;
    if (d < bestD) {
      bestD = d;
      best = n;
    }
  }
  return best;
}

let scratch: HTMLCanvasElement | null = null;

/** one pixel of a media element under a client point (DOM) — null when unreadable */
export function samplePixel(el: HTMLVideoElement | HTMLImageElement, clientX: number, clientY: number): [number, number, number] | null {
  const [sw, sh] = sourceSize(el);
  const pt = sourcePoint(el.getBoundingClientRect(), sw, sh, clientX, clientY);
  if (!pt) return null;
  try {
    scratch ??= document.createElement("canvas");
    scratch.width = 1;
    scratch.height = 1;
    const ctx = scratch.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(el, pt[0], pt[1], 1, 1, 0, 0, 1, 1);
    const px = ctx.getImageData(0, 0, 1, 1).data;
    return [px[0], px[1], px[2]];
  } catch {
    return null; // a tainted canvas (cross-origin media) throws on read
  }
}
