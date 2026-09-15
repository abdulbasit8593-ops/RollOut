/**
 * The clip timeline's PURE half (2026-09-16): which words belong to a video
 * card, the ruler's ticks, the zoom that fits a clip, and the trim-handle
 * maths — nothing here touches the DOM (tests/clipTimeline.test.ts).
 */
export interface Word {
  text: string;
  start: number;
  end: number;
  prob?: number;
}

export interface NodeLike {
  id: string;
  type?: string;
  data: Record<string, unknown>;
}

const isWords = (v: unknown): v is Word[] => Array.isArray(v) && v.every((w) => w && typeof w === "object" && typeof (w as Word).start === "number" && typeof (w as Word).end === "number" && typeof (w as Word).text === "string");

/**
 * The words of a video card: its own (a Word-timeline card carries them), or
 * those of a card that transcribed it (any node whose data has `words` and
 * `sourceNodeId` = this card — duck-typed, no plugin literal). The newest
 * transcription wins when several exist.
 */
export function wordsFor(node: NodeLike, nodes: readonly NodeLike[]): Word[] {
  if (isWords(node.data.words)) return node.data.words;
  let best: { words: Word[]; at: number } | null = null;
  for (const n of nodes) {
    if (n.id === node.id || n.data.sourceNodeId !== node.id || !isWords(n.data.words)) continue;
    const at = typeof n.data.transcribedAt === "number" ? n.data.transcribedAt : 0;
    if (!best || at > best.at) best = { words: n.data.words, at };
  }
  return best?.words ?? [];
}

/** the ruler's tick step for a zoom, in seconds (a frame … five minutes); a label every `major`, a mark every `minor` */
export function tickStep(pxPerSec: number, fps = 30): { major: number; minor: number } {
  const candidates = [1 / fps, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  for (const c of candidates) if (c * pxPerSec >= 64) return { major: c, minor: c / (c >= 1 ? 5 : 2) };
  return { major: 300, minor: 60 };
}

export const MIN_PX_PER_SEC = 4;
export const MAX_PX_PER_SEC = 800;
export const CONTENT_PAD_PX = 24;

/** the zoom that shows the whole clip in `viewportPx` */
export function fitPxPerSec(viewportPx: number, durationSec: number): number {
  if (durationSec <= 0 || viewportPx <= 0) return 60;
  return clampZoom((viewportPx - CONTENT_PAD_PX) / durationSec);
}

export function clampZoom(pxPerSec: number): number {
  return Math.max(MIN_PX_PER_SEC, Math.min(MAX_PX_PER_SEC, pxPerSec));
}

/** zoom about a pixel: the second under the cursor stays under it (returns the new zoom and the scroll that keeps it) */
export function zoomAbout(pxPerSec: number, factor: number, cursorPx: number, scrollLeft: number): { pxPerSec: number; scrollLeft: number } {
  const next = clampZoom(pxPerSec * factor);
  const sec = (scrollLeft + cursorPx) / pxPerSec;
  return { pxPerSec: next, scrollLeft: Math.max(0, sec * next - cursorPx) };
}

export const MIN_TRIM_SPAN = 0.05;

/** a dragged trim edge: clamped inside the clip and never past the other edge */
export function dragTrim(trim: { inSec: number; outSec: number }, edge: "in" | "out", toSec: number, durationSec: number): { inSec: number; outSec: number } {
  if (edge === "in") return { inSec: Math.max(0, Math.min(toSec, trim.outSec - MIN_TRIM_SPAN)), outSec: trim.outSec };
  return { inSec: trim.inSec, outSec: Math.min(durationSec, Math.max(toSec, trim.inSec + MIN_TRIM_SPAN)) };
}

/** the index of the word spoken at t (a 50 ms grace after a word), or −1 */
export function wordAt(words: Word[], t: number): number {
  let lo = 0;
  let hi = words.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const w = words[mid];
    if (t < w.start) hi = mid - 1;
    else if (t > w.end + 0.05) lo = mid + 1;
    else return mid;
  }
  return -1;
}

/** the scroll that keeps the playhead visible while it runs (a third of the way in once it leaves the right edge) */
export function followScroll(playheadPx: number, scrollLeft: number, viewportPx: number): number | null {
  if (playheadPx < scrollLeft || playheadPx > scrollLeft + viewportPx - 8) return Math.max(0, playheadPx - viewportPx / 3);
  return null;
}
