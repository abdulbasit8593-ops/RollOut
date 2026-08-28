import { describe, expect, it } from "vitest";
import { batchColumnX, columnLayout, keepPileColumn, stackLayout, COLUMN_GAP_Y, RESULT_GAP_X, BATCH_GAP_X } from "../src/canvas/autoLayout";

describe("columnLayout", () => {
  it("centers the column on centerY", () => {
    const items = [{ w: 100, h: 100 }, { w: 100, h: 100 }];
    const pos = columnLayout(items, 500, { leftEdgeX: 0 });
    const top = pos[0].y;
    const bottom = pos[1].y + 100;
    expect((top + bottom) / 2).toBe(500);
    expect(pos[1].y - pos[0].y).toBe(100 + COLUMN_GAP_Y);
  });

  it("right-aligns items of different widths when given a right edge", () => {
    const items = [{ w: 100, h: 50 }, { w: 200, h: 50 }];
    const pos = columnLayout(items, 0, { rightEdgeX: 300 });
    expect(pos[0].x + 100).toBe(300);
    expect(pos[1].x + 200).toBe(300);
  });

  it("left-aligns items when given a left edge", () => {
    const items = [{ w: 100, h: 50 }, { w: 200, h: 50 }];
    const pos = columnLayout(items, 0, { leftEdgeX: 40 });
    expect(pos[0].x).toBe(40);
    expect(pos[1].x).toBe(40);
  });
});

describe("stackLayout", () => {
  it("cascades each card by the offset", () => {
    const pos = stackLayout(3, { x: 10, y: 20 }, 14);
    expect(pos).toEqual([
      { x: 10, y: 20 },
      { x: 24, y: 34 },
      { x: 38, y: 48 },
    ]);
  });
});

describe("batchColumnX", () => {
  it("places later batches further right", () => {
    const first = batchColumnX(1000, 0, 200);
    const second = batchColumnX(1000, 1, 200);
    expect(first).toBe(1000 + RESULT_GAP_X);
    expect(second - first).toBe(200 + BATCH_GAP_X);
  });
});

describe("keepPileColumn", () => {
  it("gives the pile a real slot so keeps and pile can never overlap", () => {
    const keeps = [{ w: 100, h: 200 }, { w: 100, h: 200 }];
    const { keepPositions, pileAnchor } = keepPileColumn(keeps, { w: 100, h: 200 }, 0, { leftEdgeX: 50 });
    expect(keepPositions).toHaveLength(2);
    expect(pileAnchor).not.toBeNull();
    // pile slot starts strictly below the last keep card
    expect(pileAnchor!.y).toBe(keepPositions[1].y + 200 + COLUMN_GAP_Y);
    // no pile → just the keeps
    const solo = keepPileColumn(keeps, null, 0, { leftEdgeX: 50 });
    expect(solo.pileAnchor).toBeNull();
  });
});
