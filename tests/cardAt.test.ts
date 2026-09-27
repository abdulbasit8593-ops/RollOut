/**
 * The store hit test (rebuild step R): with culling a card's element exists
 * only while it is in view, so "which card is under this point" is answered
 * from the declared boxes — the sequence-card drop (flowHandlers
 * onNodeDragStop → seq.addTo) uses it.
 */
import type { Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { cardAt } from "../src/canvas/cardAt";

const card = (id: string, x: number, y: number, w: number, h: number, extra: Partial<Node> = {}): Node =>
  ({ id, type: "asset", position: { x, y }, width: w, height: h, measured: { width: w, height: h }, data: {}, ...extra }) as Node;

describe("cardAt", () => {
  const seq = card("seq", 0, 0, 280, 360, { type: "seq.sequence" });
  const clip = card("clip", 100, 100, 272, 189);

  it("finds the card whose declared box holds the point, edges included; nothing outside every box", () => {
    expect(cardAt([seq], { x: 10, y: 10 })?.id).toBe("seq");
    expect(cardAt([seq], { x: 280, y: 360 })?.id).toBe("seq");
    expect(cardAt([seq], { x: 281, y: 10 })).toBeUndefined();
    expect(cardAt([], { x: 0, y: 0 })).toBeUndefined();
  });

  it("the top card wins: a later card over an earlier one, a selected card over both, a higher zIndex first", () => {
    expect(cardAt([seq, clip], { x: 150, y: 150 })?.id).toBe("clip");
    expect(cardAt([clip, seq], { x: 150, y: 150 })?.id).toBe("seq");
    expect(cardAt([seq, { ...clip, zIndex: -1 }], { x: 150, y: 150 })?.id).toBe("seq");
    expect(cardAt([{ ...seq, selected: true }, clip], { x: 150, y: 150 })?.id).toBe("seq");
  });

  it("skips the dragged cards and cards with no box or hidden", () => {
    expect(cardAt([seq, clip], { x: 150, y: 150 }, new Set(["clip"]))?.id).toBe("seq");
    const unsized = { ...clip, width: undefined, height: undefined, measured: undefined } as Node;
    expect(cardAt([seq, unsized], { x: 150, y: 150 })?.id).toBe("seq");
    expect(cardAt([seq, { ...clip, hidden: true }], { x: 150, y: 150 })?.id).toBe("seq");
  });

  it("reads the declared size when React Flow has not mirrored it (width / height only)", () => {
    const declared = { ...clip, measured: undefined } as Node;
    expect(cardAt([declared], { x: 370, y: 280 })?.id).toBe("clip");
  });
});
