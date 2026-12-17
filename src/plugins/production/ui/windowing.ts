/**
 * The Storyboard's in-house windowing (NFR-PERF-03): rows have known heights
 * (the slot kind decides: 196 px or 150 px, a group header 30 px), so "which
 * rows are on screen" is arithmetic over their PREFIX SUMS — the top of row i
 * is the sum of the heights before it — and a binary search finds the first
 * and last row a viewport touches. Only those rows (plus an overscan band of
 * four on each side) are mounted; a 400-slot plan mounts at most 14.
 *
 * Pure: no DOM, no React. The prefix sums of one heights array are computed
 * once and kept beside it (a WeakMap keyed by the array), so a scroll event
 * costs two binary searches, not a pass over every row.
 */

export const OVERSCAN = 4;

const prefixCache = new WeakMap<readonly number[], number[]>();

/** offsets[i] = the top of row i; offsets[n] = the total height (one more entry than rows) */
export function prefixSums(rowHeights: readonly number[]): number[] {
  const hit = prefixCache.get(rowHeights);
  if (hit) return hit;
  const out = new Array<number>(rowHeights.length + 1);
  out[0] = 0;
  for (let i = 0; i < rowHeights.length; i++) out[i + 1] = out[i] + Math.max(0, rowHeights[i]);
  prefixCache.set(rowHeights, out);
  return out;
}

/** the row that holds pixel `y` (0 ≤ y < total): the last i with offsets[i] ≤ y */
function rowAt(offsets: readonly number[], y: number): number {
  let lo = 0;
  let hi = offsets.length - 2; // the last row
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid] <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * The rows to mount: [start, end) — every row the viewport touches, plus
 * `overscan` rows before and after. An empty list mounts nothing.
 */
export function visibleRange(scrollTop: number, viewportHeight: number, rowHeights: readonly number[], overscan = OVERSCAN): [number, number] {
  const n = rowHeights.length;
  if (n === 0) return [0, 0];
  const offsets = prefixSums(rowHeights);
  const total = offsets[n];
  if (total <= 0) return [0, Math.min(n, 1 + overscan)];
  const top = Math.min(Math.max(0, scrollTop), Math.max(0, total - 1));
  const bottom = Math.min(total - 1, top + Math.max(1, viewportHeight) - 1);
  const first = rowAt(offsets, top);
  const last = rowAt(offsets, bottom);
  return [Math.max(0, first - overscan), Math.min(n, last + 1 + overscan)];
}

/**
 * The scrollTop that shows a row whole, moving as little as possible; null when
 * it is already in view (a row taller than the viewport shows its top).
 */
export function revealScroll(rowTop: number, rowHeight: number, scrollTop: number, viewportHeight: number): number | null {
  if (rowTop < scrollTop) return rowTop;
  if (rowTop + rowHeight > scrollTop + viewportHeight) return Math.max(0, rowHeight > viewportHeight ? rowTop : rowTop + rowHeight - viewportHeight);
  return null;
}
