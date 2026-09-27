/**
 * The Word-timeline card's word strip as a BITMAP (the node standard S7):
 * every word a block on the clip's time axis, drawn ONCE into an offscreen
 * canvas cached by what it shows (the card, its words, the strip's width, the
 * device scale and the colours) and copied into the card's `<canvas>` on
 * every mount — a still ↔ live swap, a culled card coming back, a canvas
 * reopened. No span per word (a long clip had 1,500 of them per card).
 *
 * The lit word, the played part and the cursor are NOT in the bitmap: the
 * live body moves three small layers over it from the hover clock
 * (`clocks.hover`, imperatively — no React render per frame), with
 * `stripFrame` saying where.
 *
 * The maths is pure (tested in Node); `paintWordStrip` is the one DOM writer.
 */
import { wordIndexAt, type Word } from "../transcript";

/** the axis's height inside the strip, CSS px (styles.css `.py-strip-axis`) */
export const STRIP_AXIS_H = 22;
/** the strip's side padding, CSS px (the axis is the card's width minus twice this) */
export const STRIP_PAD_X = 8;
/** a word block's top / bottom inset inside the axis, CSS px */
const BLOCK_INSET = 4;
/** the narrowest block, as a fraction of the axis (a very short word stays visible) */
const MIN_BLOCK = 0.004;
/** how many painted strips the cache keeps (a canvas rarely holds more transcripts than this) */
const CACHE_MAX = 48;

/** the axis's length in seconds: the clip's duration, else the last word's end (never 0) */
export function stripDuration(words: readonly Word[], durationSec: number | undefined): number {
  const last = words.length ? words[words.length - 1].end : 0;
  return Math.max(typeof durationSec === "number" && Number.isFinite(durationSec) ? durationSec : 0, last, 0.001);
}

/** each word's block as fractions of the axis: [left, width] (pure) */
export function wordBlocks(words: readonly Word[], dur: number): [number, number][] {
  return words.map((w) => [Math.max(0, Math.min(1, w.start / dur)), Math.max(MIN_BLOCK, (w.end - w.start) / dur)]);
}

/** what the lit layers show at `t` (pure): the played fraction, the active word's block, the readout */
export function stripFrame(words: readonly Word[], dur: number, t: number): { played: number; word: [number, number] | null; text: string } {
  const at = Math.max(0, Math.min(t, dur));
  const i = wordIndexAt(words as Word[], at);
  const w = i >= 0 ? words[i] : null;
  return {
    played: at / dur,
    word: w ? [Math.max(0, Math.min(1, w.start / dur)), Math.max(MIN_BLOCK, (w.end - w.start) / dur)] : null,
    text: w ? w.text : words.length ? "…" : "no words",
  };
}

/** a short fingerprint of a word list (the cache key's part that changes when the words do) */
const fingerprints = new WeakMap<readonly Word[], string>();
export function wordsFingerprint(words: readonly Word[]): string {
  const hit = fingerprints.get(words);
  if (hit !== undefined) return hit;
  let h = 2166136261;
  for (const w of words) {
    const s = `${w.start.toFixed(3)}:${w.end.toFixed(3)}`;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  }
  const out = `${words.length}:${(h >>> 0).toString(36)}`;
  fingerprints.set(words, out);
  return out;
}

const cache = new Map<string, HTMLCanvasElement>();

function remember(key: string, c: HTMLCanvasElement): void {
  cache.delete(key);
  cache.set(key, c);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
}

/** how many strips are painted and kept (the tests read it) */
export const paintedStrips = (): number => cache.size;

/**
 * Copy the card's strip into `target` (a `<canvas>` the card mounts), painting it
 * first when no cached bitmap matches. `cssW` is the axis width in CSS px.
 */
export function paintWordStrip(target: HTMLCanvasElement, nodeId: string, words: readonly Word[], durationSec: number | undefined, cssW: number): void {
  const w = Math.max(1, Math.round(cssW));
  const scale = Math.min(4, Math.max(1, (typeof window !== "undefined" && window.devicePixelRatio) || 1) * 2); // crisp when the canvas is zoomed in
  const color = getComputedStyle(target).getPropertyValue("--text-faint").trim() || "#777";
  const dur = stripDuration(words, durationSec);
  const key = `${nodeId}|${wordsFingerprint(words)}|${dur.toFixed(3)}|${w}|${scale}|${color}`;
  let bmp = cache.get(key);
  if (!bmp) {
    bmp = document.createElement("canvas");
    bmp.width = Math.round(w * scale);
    bmp.height = Math.round(STRIP_AXIS_H * scale);
    const ctx = bmp.getContext("2d");
    if (ctx) {
      ctx.scale(scale, scale);
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.55;
      for (const [x, bw] of wordBlocks(words, dur)) ctx.fillRect(x * w, BLOCK_INSET, Math.max(1, bw * w), STRIP_AXIS_H - 2 * BLOCK_INSET);
    }
  }
  remember(key, bmp);
  if (target.width !== bmp.width || target.height !== bmp.height) {
    target.width = bmp.width;
    target.height = bmp.height;
  }
  const out = target.getContext("2d");
  if (!out) return;
  out.clearRect(0, 0, target.width, target.height);
  out.drawImage(bmp, 0, 0);
}
