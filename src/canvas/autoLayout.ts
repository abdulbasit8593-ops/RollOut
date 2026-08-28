/**
 * Pure position math for the self-managing layout. No store access here —
 * the feature module (gen/genFeature.ts) decides WHAT to lay out and
 * calls these to compute WHERE. Pure = easy to unit test.
 */
import type { XYPosition } from "@xyflow/react";

export const REF_GAP_X = 96; // gap between a reference column and the generator
export const RESULT_GAP_X = 120; // gap between a generator and its results
export const COLUMN_GAP_Y = 26; // vertical gap between cards in a column
export const STACK_OFFSET = 14; // cascade offset of collapsed piles
export const BATCH_GAP_X = 96; // horizontal gap between result batches

export interface Sized {
  w: number;
  h: number;
}

/**
 * A vertical column of cards, centered on `centerY`.
 * `rightEdgeX` fixes the column's RIGHT edge (used for reference columns that
 * hug the generator's left side); pass `leftEdgeX` instead for result columns.
 */
export function columnLayout(
  items: Sized[],
  centerY: number,
  edge: { rightEdgeX: number } | { leftEdgeX: number },
): XYPosition[] {
  const total = items.reduce((sum, it) => sum + it.h, 0) + COLUMN_GAP_Y * Math.max(0, items.length - 1);
  let y = centerY - total / 2;
  return items.map((it) => {
    const x = "rightEdgeX" in edge ? edge.rightEdgeX - it.w : edge.leftEdgeX;
    const pos = { x, y };
    y += it.h + COLUMN_GAP_Y;
    return pos;
  });
}

/** A cascade pile: each card offset down-right from the previous. */
export function stackLayout(count: number, anchor: XYPosition, offset = STACK_OFFSET): XYPosition[] {
  return Array.from({ length: count }, (_v, i) => ({
    x: anchor.x + i * offset,
    y: anchor.y + i * offset,
  }));
}

/** Where the k-th result batch column starts, given the generator's right edge. */
export function batchColumnX(genRightX: number, batchIndex: number, columnW: number): number {
  return genRightX + RESULT_GAP_X + batchIndex * (columnW + BATCH_GAP_X);
}

/**
 * A column of "keep" cards with the pile occupying ONE real slot at the end
 * (instead of floating below), so kept cards and the pile can never overlap.
 * Returns positions for the keeps plus the pile's anchor slot.
 */
export function keepPileColumn(
  keeps: Sized[],
  pileTop: Sized | null,
  centerY: number,
  edge: { rightEdgeX: number } | { leftEdgeX: number },
): { keepPositions: XYPosition[]; pileAnchor: XYPosition | null } {
  const slots: Sized[] = pileTop ? [...keeps, pileTop] : [...keeps];
  const positions = columnLayout(slots, centerY, edge);
  return {
    keepPositions: positions.slice(0, keeps.length),
    pileAnchor: pileTop ? positions[positions.length - 1] : null,
  };
}
