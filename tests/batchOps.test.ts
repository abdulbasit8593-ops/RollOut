import "fake-indexeddb/auto"; // the 500 ms autosave timer fires mid-suite under load; without this it crashed on indexedDB (pre-existing flake, fixed in the Phase 3 review)
import { describe, expect, it } from "vitest";
import type { Edge, Node } from "@xyflow/react";
import { appendedPrompt, collectNoteTexts, planDuration, planQuantity } from "../src/gen/batchOps";

const n = (id: string, type: string, data: Record<string, unknown> = {}): Node =>
  ({ id, type, position: { x: 0, y: 0 }, data }) as Node;

describe("batch planning", () => {
  it("quantity targets every generator, nothing else", () => {
    const ids = planQuantity([n("a", "imageGen"), n("b", "videoGen"), n("c", "asset"), n("t", "text")]);
    expect(ids).toEqual(["a", "b"]);
  });

  it("duration respects per-model legality (10s is Omni-only)", () => {
    const nodes = [
      n("veo", "videoGen", { videoModel: "veo-3-1" }),
      n("omni", "videoGen", { videoModel: "omni-flash" }),
      n("img", "imageGen", {}),
    ];
    expect(planDuration(nodes, 8)).toEqual({ apply: ["veo", "omni"], skipped: 0 });
    const ten = planDuration(nodes, 10);
    expect(ten.apply).toEqual(["omni"]);
    expect(ten.skipped).toBe(1);
  });
});

describe("note edges", () => {
  it("collects text from connected text nodes only, in edge order", () => {
    const nodes = [n("t1", "text", { text: "  Character lock  " }), n("t2", "text", { text: "" }), n("g", "videoGen")];
    const edges: Edge[] = [
      { id: "e1", source: "t1", target: "g", data: { kind: "note" } } as Edge,
      { id: "e2", source: "t2", target: "g", data: { kind: "note" } } as Edge,
      { id: "e3", source: "t1", target: "g", data: { kind: "ref" } } as Edge,
    ];
    expect(collectNoteTexts(nodes, edges, "g")).toEqual(["Character lock"]);
  });
});

describe("rearrange lays out attached notes", () => {
  it("stacks a text note above its target after rearrange", async () => {
    const { canvasStore } = await import("../src/state/canvasStore");
    const { rearrange } = await import("../src/gen/genFeature");
    canvasStore.getState().loadDoc({
      schemaVersion: 1,
      id: "c1",
      name: "t",
      viewport: { x: 0, y: 0, zoom: 1 },
      nodes: [],
      edges: [],
      updatedAt: 0,
    } as never);
    const genId = canvasStore.getState().addGenNode("videoGen", { x: 500, y: 500 });
    const textId = canvasStore.getState().addTextNode({ x: 0, y: 0 });
    canvasStore.getState().mutate((d) => ({
      nodes: d.nodes,
      edges: [
        ...d.edges,
        { id: "en", source: textId, target: genId, type: "flow", data: { kind: "note" } } as never,
      ],
    }));
    rearrange([genId]);
    const nodes = canvasStore.getState().nodes;
    const gen = nodes.find((n) => n.id === genId)!;
    const text = nodes.find((n) => n.id === textId)!;
    expect(text.position.y).toBeLessThan(gen.position.y);
    expect(Math.abs(text.position.x + 110 - (gen.position.x + 190))).toBeLessThan(2);
  });
});

describe("frame dock assignment", () => {
  it("duplicates the image per gen and reassignment swaps the duplicate", async () => {
    const { canvasStore } = await import("../src/state/canvasStore");
    canvasStore.getState().loadDoc({
      schemaVersion: 1, id: "cf", name: "t", viewport: { x: 0, y: 0, zoom: 1 },
      nodes: [], edges: [], updatedAt: 0,
    } as never);
    const g1 = canvasStore.getState().addGenNode("videoGen", { x: 500, y: 100 });
    const g2 = canvasStore.getState().addGenNode("videoGen", { x: 500, y: 600 });
    canvasStore.getState().mutate((d) => ({
      nodes: [
        ...d.nodes.map((n) => ({ ...n, selected: n.id === g1 || n.id === g2 })),
        { id: "img1", type: "genImage", position: { x: 0, y: 0 }, width: 176, height: 313,
          data: { status: "ready", name: "apple still", blobKey: "k1", liked: true } },
      ] as never,
      edges: d.edges,
    }), { snapshot: false });

    const { assignFrame } = await import("../src/canvas/frameAssign");
    assignFrame("img1", "first");
    let s = canvasStore.getState();
    const clones = s.nodes.filter((n) => (n.data as { frameClone?: boolean }).frameClone);
    expect(clones).toHaveLength(2);
    expect(s.edges.filter((e) => (e.data as { slot?: string }).slot === "first")).toHaveLength(2);

    assignFrame("img1", "first"); // reassign: swaps duplicates, no pile-up
    s = canvasStore.getState();
    expect(s.nodes.filter((n) => (n.data as { frameClone?: boolean }).frameClone)).toHaveLength(2);
    expect(s.edges.filter((e) => (e.data as { slot?: string }).slot === "first")).toHaveLength(2);

    // review round (H8): a slot that somehow holds TWO occupants (a legacy document) is emptied whole — both stale
    // edges and both stale clones go, and exactly one edge remains per generator
    canvasStore.getState().mutate((d) => ({
      nodes: [...d.nodes, { id: "stale", type: "genImage", position: { x: 0, y: 0 }, data: { status: "ready", name: "stale", frameClone: true } } as never],
      edges: [...d.edges, { id: "stale-e", source: "stale", target: g1, sourceHandle: "out", targetHandle: "frameFirst", type: "flow", data: { kind: "ref", slot: "first", deletable: true, tone: "normal" } } as never],
    }), { snapshot: false });
    expect(canvasStore.getState().edges.filter((e) => e.target === g1 && (e.data as { slot?: string }).slot === "first")).toHaveLength(2);
    assignFrame("img1", "first");
    s = canvasStore.getState();
    expect(s.edges.filter((e) => e.target === g1 && (e.data as { slot?: string }).slot === "first")).toHaveLength(1);
    expect(s.nodes.find((n) => n.id === "stale")).toBeUndefined();
    expect(s.nodes.filter((n) => (n.data as { frameClone?: boolean }).frameClone)).toHaveLength(2);
  });
});

describe("appendedPrompt", () => {
  it("joins with one space and handles empties", () => {
    expect(appendedPrompt("A woman in a kitchen.", "Warm morning light.")).toBe("A woman in a kitchen. Warm morning light.");
    expect(appendedPrompt("", "Warm light.")).toBe("Warm light.");
    expect(appendedPrompt("Keep me.", "  ")).toBe("Keep me.");
  });
});

describe("clipboard workflow closure", () => {
  it("expands a selection to its whole connected workflow", async () => {
    const { workflowClosure } = await import("../src/canvas/clipboard");
    const edges = [
      { id: "e1", source: "gen", target: "r1" },
      { id: "e2", source: "gen", target: "r2" },
      { id: "e3", source: "img", target: "gen" },
      { id: "e4", source: "a", target: "b" },
    ] as never;
    const closure = workflowClosure([] as never, edges, ["r1"]);
    expect([...closure].sort()).toEqual(["gen", "img", "r1", "r2"]);
    expect(closure.has("a")).toBe(false);
  });
});

describe("gallery canvas images", () => {
  it("dedupes by identity and counts start-frame uses", async () => {
    const { canvasImages } = await import("../src/gallery/galleryStore");
    const nodes = [
      { id: "a", type: "genImage", data: { name: "hero", blobKey: "b1", status: "ready" } },
      { id: "a2", type: "asset", data: { kind: "image", name: "hero copy", blobKey: "b1", frameClone: true } },
      { id: "b", type: "asset", data: { kind: "image", name: "alt", path: "C:/x.png" } },
      { id: "g1", type: "videoGen", data: {} },
      { id: "g2", type: "videoGen", data: {} },
    ] as never;
    const edges = [
      { source: "a2", target: "g1", data: { kind: "ref", slot: "first" } },
      { source: "a", target: "g2", data: { kind: "ref", slot: "first" } },
      { source: "b", target: "g2", data: { kind: "ref", slot: "last" } },
    ];
    const imgs = canvasImages(nodes, edges as never);
    expect(imgs).toHaveLength(2);
    const hero = imgs.find((i) => i.identity === "b1")!;
    expect(hero.startUses).toBe(2);
    expect(imgs.find((i) => i.identity === "C:/x.png")!.startUses).toBe(0);
  });
});
