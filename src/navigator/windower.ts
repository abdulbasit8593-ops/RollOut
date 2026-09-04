/**
 * The Navigator's in-house windower (FP1-4, plan decision 6): rows are a
 * fixed height, so "which rows are on screen" is arithmetic — render only
 * those (plus an overscan band) between two spacers, and the tree stays
 * flat at a thousand rows. `react-window` is pre-approved but a dependency
 * for one list is not worth its weight. Pure, unit-tested.
 */
export const ROW_H = 24;
/** below this many visible rows the tree renders everything (simpler DOM, match highlighting everywhere) */
export const WINDOW_THRESHOLD = 200;
export const OVERSCAN = 8;

export interface RowWindow {
  /** render rows[start, end) */
  start: number;
  end: number;
  /** spacer heights so the scrollbar reads the full list */
  padTop: number;
  padBottom: number;
}

export function windowRows(total: number, scrollTop: number, viewportH: number, rowH = ROW_H, overscan = OVERSCAN): RowWindow {
  if (total <= 0) return { start: 0, end: 0, padTop: 0, padBottom: 0 };
  const first = Math.max(0, Math.floor(Math.max(0, scrollTop) / rowH) - overscan);
  const count = Math.ceil(Math.max(0, viewportH) / rowH) + overscan * 2;
  const end = Math.min(total, first + count);
  return { start: first, end, padTop: first * rowH, padBottom: (total - end) * rowH };
}

/** the scrollTop that brings row `index` into a viewport of `viewportH`, moving as little as possible */
export function scrollToRow(index: number, scrollTop: number, viewportH: number, rowH = ROW_H): number {
  const top = index * rowH;
  const bottom = top + rowH;
  if (top < scrollTop) return top;
  if (bottom > scrollTop + viewportH) return bottom - viewportH;
  return scrollTop;
}
