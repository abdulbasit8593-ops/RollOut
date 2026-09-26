/**
 * The Terminal drawer's windowing arithmetic (pure; the canvas rebuild, R6).
 *
 * Every row's height is COUNTED, never measured: the body is monospace with a
 * fixed line height (`TERM_LINE_H`) and wraps character by character
 * (`white-space: pre-wrap; word-break: break-all`), so a line of `n`
 * characters in a body `cols` characters wide takes `ceil(n / cols)` lines.
 * `layoutRows` folds the heights into prefix offsets, `windowAt` picks the rows
 * a scroll position shows (plus an overscan) and the two spacers around them.
 * The drawer renders only those rows — a 2500-line ring costs what fits on
 * the screen — and pins to the bottom by writing `scrollTop = totalH`.
 *
 * Wide characters (CJK, emoji) may take more columns than counted; the row's
 * explicit height then clips its last line, never the scroll. Copy and Copy
 * for AI always carry the full text.
 */
import type { TermEntry } from "./log";

/** px; the body sets its line-height from this constant */
export const TERM_LINE_H = 18;
/** a detail longer than this many lines shows them and a "… N more lines" line */
export const DETAIL_MAX_LINES = 12;
/** a detail line longer than this many characters is cut (the copy keeps it whole) */
export const DETAIL_LINE_MAX_CHARS = 1000;
/** the columns before the text with a 12-character time: `hh:mm:ss.mmm │ LEVEL │ tag        │ ` (headText counts the real time string) */
export const PREFIX_COLS = 36;
/** the bar a detail line hangs under: 13 spaces, "│", 6 spaces */
export const DETAIL_INDENT = "             │      ";

/** the level, padded to the column */
export function levelCol(level: string): string {
  return level.toUpperCase().padEnd(5, " ");
}
/** the tag, cut / padded to the column */
export function tagCol(tag: string, width = 10): string {
  return (tag.length > width ? tag.slice(0, width - 1) + "…" : tag).padEnd(width, " ");
}

/** the detail's printed lines: trimmed, capped at DETAIL_MAX_LINES (+ one "more" line), each cut at DETAIL_LINE_MAX_CHARS, every one under the bar */
export function detailLines(detail: string): string[] {
  const all = detail.replace(/\s+$/, "").split("\n");
  const shown = all.length > DETAIL_MAX_LINES ? all.slice(0, DETAIL_MAX_LINES) : all;
  const out = shown.map((l) => DETAIL_INDENT + (l.length > DETAIL_LINE_MAX_CHARS ? `${l.slice(0, DETAIL_LINE_MAX_CHARS)}… (copy the entry)` : l));
  if (all.length > DETAIL_MAX_LINES) out.push(`${DETAIL_INDENT}… ${all.length - DETAIL_MAX_LINES} more lines (copy the entry)`);
  return out;
}

/** the head line's text exactly as printed (the plugin chip included) */
export function headText(e: TermEntry): string {
  return `${e.time} │ ${levelCol(e.level)} │ ${tagCol(e.tag)} │ ${e.ctx?.pluginId ? `${e.ctx.pluginId} · ` : ""}${e.text}`;
}

/** how many visual lines a string takes at `cols` characters per line (hard newlines kept) */
export function wrapLines(s: string, cols: number): number {
  const c = Math.max(1, Math.floor(cols));
  let n = 0;
  let start = 0;
  for (;;) {
    const nl = s.indexOf("\n", start);
    const len = (nl < 0 ? s.length : nl) - start;
    n += Math.max(1, Math.ceil(len / c));
    if (nl < 0) return n;
    start = nl + 1;
  }
}

/** a row's lines: the wrapped head plus every wrapped detail line (capped) */
export function rowLines(e: TermEntry, cols: number): number {
  let n = wrapLines(headText(e), cols);
  if (e.detail) for (const l of detailLines(e.detail)) n += wrapLines(l, cols);
  return n;
}

// rowLines per (entry, cols), remembered: a ring of 2500 is laid out again on every new line
const lineCache = new WeakMap<TermEntry, { cols: number; lines: number }>();
function cachedLines(e: TermEntry, cols: number): number {
  const hit = lineCache.get(e);
  if (hit && hit.cols === cols) return hit.lines;
  const lines = rowLines(e, cols);
  lineCache.set(e, { cols, lines });
  return lines;
}

/** prefix offsets in px: offsets[i] = the top of row i, offsets[n] = the total height */
export function layoutRows(rows: readonly TermEntry[], cols: number): Float64Array {
  const off = new Float64Array(rows.length + 1);
  for (let i = 0; i < rows.length; i++) off[i + 1] = off[i] + cachedLines(rows[i], cols) * TERM_LINE_H;
  return off;
}

export interface TermWindow {
  /** the first row rendered */
  start: number;
  /** one past the last row rendered */
  end: number;
  /** the spacer above: offsets[start] */
  padTop: number;
  /** the spacer below: totalH - offsets[end] */
  padBottom: number;
  totalH: number;
}

/** the first index i with offsets[i] > y (0..n) */
function firstAbove(off: Float64Array, y: number): number {
  let lo = 0;
  let hi = off.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (off[mid] > y) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** a scrolled-up view's anchor: the row its top edge is in and how far into that row */
export interface TermAnchor {
  id: number;
  dy: number;
}

/** the anchor of a scroll position (null for an empty list) */
export function anchorAt(rows: readonly TermEntry[], offsets: Float64Array, scrollTop: number): TermAnchor | null {
  if (rows.length === 0) return null;
  const i = Math.min(rows.length - 1, Math.max(0, firstAbove(offsets, scrollTop) - 1));
  return { id: rows[i].id, dy: scrollTop - offsets[i] };
}

/**
 * Where a scrolled-up view must be after the rows changed (older lines left
 * the full ring, the width changed) so its anchor row stays put — the
 * browser's own scroll anchoring cannot do it, the spacers move. The rows are
 * in id order; null when the anchor row is gone.
 */
export function anchoredScrollTop(rows: readonly TermEntry[], offsets: Float64Array, anchor: TermAnchor): number | null {
  let lo = 0;
  let hi = rows.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const id = rows[mid].id;
    if (id === anchor.id) return offsets[mid] + anchor.dy;
    if (id < anchor.id) lo = mid + 1;
    else hi = mid - 1;
  }
  return null;
}

/** the rows a scroll position shows, with `overscanPx` more on both sides, and the spacers (padTop + rows + padBottom = totalH) */
export function windowAt(offsets: Float64Array, scrollTop: number, viewportH: number, overscanPx = 360): TermWindow {
  const n = offsets.length - 1;
  const totalH = offsets[n];
  if (n <= 0) return { start: 0, end: 0, padTop: 0, padBottom: 0, totalH };
  const top = Math.max(0, scrollTop - overscanPx);
  const bottom = Math.max(top, scrollTop + Math.max(0, viewportH) + overscanPx);
  // start: the row whose bottom is below `top`; end: the first row whose top is at or below `bottom`
  const start = Math.min(n - 1, Math.max(0, firstAbove(offsets, top) - 1));
  const end = Math.max(start + 1, Math.min(n, firstAbove(offsets, bottom - 1e-9)));
  return { start, end, padTop: offsets[start], padBottom: totalH - offsets[end], totalH };
}
