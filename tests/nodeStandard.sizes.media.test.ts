/**
 * The media card on the node shell (the node standard S5 for assets — rebuild
 * step F2a).
 *
 * - The asset declares its card: size `switch` on `kind` (video / image =
 *   today's buckets — landscape 272x189, portrait 172x330, 170x236 while the
 *   pixel size is unknown; audio = 300x150), an overlay header with a
 *   duration chip, a `problems` status pill, the media layer (poster, hover
 *   video, grade), the note / like / stack badges and the uploaded / session /
 *   dup tags; the React Flow table routes it to the shell.
 * - EVERY path that makes or brings back a media card ends with width /
 *   height / measured from the size rule and handles from its port layout:
 *   a drop (addAssetPlaceholders) and its probe (hydrateAsset, no caller
 *   size), a card placed beside its source (media.screenshot, a provider
 *   download), a frame slot's clone, the Documents builder's clip cards, the
 *   Library's "Add to canvas" and screenshot, the Prompts image, duplicate,
 *   copy / paste, the canvas JSON file, a legacy load, undo / redo.
 * - The retired size writers are gone from src/ (cardSizeFor, the per-creator
 *   literals) and every asset creator goes through createNode.
 */
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import type { Node } from "@xyflow/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getNodeType } from "../src/kernel/registry/nodeTypes";
import { portLayout, sizeFor } from "../src/kernel/registry/nodeGeometry";
import { createNode, handlesFor, rendersOnShell } from "../src/canvas/createNode";
import { nodeTypesTable } from "../src/canvas/nodeComponents";
import { NodeShell } from "../src/canvas/shell/NodeShell";
import { placeAssetBeside } from "../src/canvas/placeBeside";
import { assignFrame, assignFrameFromSpec } from "../src/canvas/frameAssign";
import { copySelection, pasteGraph } from "../src/canvas/clipboard";
import { packCanvasJson, parseCanvasJson } from "../src/canvas/canvasJson";
import { reconcileBroll } from "../src/docs/canvasBuilder";
import { addItemToCanvas, placeScreenshotNode } from "../src/plugins/library/canvasIn";
import { sendPromptImageToCanvas } from "../src/plugins/prompts/canvasOut";
import { canvasStore } from "../src/state/canvasStore";
import { configureProbe, ingestFiles, probeDeps } from "../src/state/controller";
import { probeCache } from "../src/kernel/media/probeCache";
import { runRegistry } from "../src/kernel/runs/runRegistry";
import { migrateDoc } from "../src/storage/migrations";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";
import type { LibraryItem } from "../src/plugins/library/types";

const doc = (nodes: Node[] = [], edges: CanvasDoc["edges"] = []): CanvasDoc => ({ schemaVersion: SCHEMA_VERSION, id: "c-media", name: "Media", projectId: "p", viewport: { x: 0, y: 0, zoom: 1 }, nodes, edges, updatedAt: 0 });
const st = () => canvasStore.getState();
const byId = (id: string) => st().nodes.find((n) => n.id === id)!;
const assets = () => st().nodes.filter((n) => n.type === "asset");
const box = (n: Node) => [n.width, n.height];

/** The node standard's size check (copied from tests/nodeStandard.sizes.test.ts): the manifest's box, the mirrored measurement, the port layout's handles. */
function expectDerived(n: Node): void {
  const m = getNodeType(n.type)!;
  const b = sizeFor(m, n.data)!;
  expect(b, `${n.type} declares ui.size`).not.toBeNull();
  expect([n.width, n.height], `${n.id} box`).toEqual([b.w, b.h]);
  expect(n.measured, `${n.id} measured`).toEqual({ width: b.w, height: b.h });
  expect(rendersOnShell(m), `${n.type} renders on the shell`).toBe(true);
  expect(n.handles, `${n.id} handles`).toEqual(handlesFor(portLayout(m, n.data, b)));
}

const video = (id: string, over: Record<string, unknown> = {}, pos = { x: 0, y: 0 }): Node =>
  createNode("asset", pos, { kind: "video", status: "ready", name: `${id}.mp4`, path: `C:/${id}.mp4`, posterKey: `poster:h:${id}`, width: 1920, height: 1080, durationSec: 4, ...over }, { id });

beforeEach(() => st().loadDoc(doc()));

describe("the media card declares its card", () => {
  it("size switch on kind: today's buckets for video / image, the pending box, 300x150 for audio", () => {
    const m = getNodeType("asset")!;
    const at = (data: Record<string, unknown>) => sizeFor(m, data);
    expect(at({ kind: "video", width: 1920, height: 1080 })).toEqual({ w: 272, h: 189 });
    expect(at({ kind: "video", width: 1080, height: 1920 })).toEqual({ w: 172, h: 330 });
    expect(at({ kind: "image", width: 1000, height: 1000 })).toEqual({ w: 272, h: 189 }); // square = landscape, as cardSizeFor did (w >= h)
    expect(at({ kind: "image", width: 900, height: 1200 })).toEqual({ w: 172, h: 330 });
    expect(at({ kind: "video" })).toEqual({ w: 170, h: 236 }); // a card being read
    expect(at({ kind: "audio", width: 1920, height: 1080 })).toEqual({ w: 300, h: 150 });
    expect(at({})).toEqual({ w: 170, h: 236 });
  });

  it("an overlay header (the file name + a duration for video / audio), a problems pill, the media layer, badges, tags; the table routes it to the shell", () => {
    const m = getNodeType("asset")!;
    expect(m.ui.component).toBe("AssetLive");
    expect(m.ui.still).toBeUndefined(); // a still card is its picture alone
    expect(m.ui.header).toMatchObject({ variant: "overlay", title: "displayName" });
    expect(m.ui.header?.chips).toEqual([{ id: "duration", fromData: "durationSec", format: "duration", when: { field: "kind", oneOf: ["video", "audio"] } }]);
    expect(m.ui.status).toEqual({ pill: "problems" });
    expect(m.ui.media).toEqual({ picture: "poster", hover: "video", grade: true });
    expect(m.ui.badges).toEqual(["note", "like", "stack"]);
    expect(m.ui.tags?.map((t) => t.id)).toEqual(["uploaded", "session", "dup"]);
    expect(nodeTypesTable().asset).toBe(NodeShell);
  });

  it("two ports: the note on the top centre, the media out on the right edge in the body's middle", () => {
    const n = video("v");
    expect(n.handles).toEqual([
      expect.objectContaining({ id: "note", type: "target", position: "top", x: 272 / 2 - 6, y: -6 }),
      expect.objectContaining({ id: "out", type: "source", position: "right", x: 272 - 6, y: Math.round(189 / 2 - 6) }),
    ]);
  });
});

describe("every media card creator derives the card's geometry", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    runRegistry.reset();
  });

  it("a drop: the placeholder takes the pending box, the probe's pixel size re-derives it (no caller size), one undo step for the drop", async () => {
    probeCache.reset();
    const before = { ...probeDeps };
    const probe = vi.fn(async (src: string, kind: "video" | "image" | "audio") => ({
      durationSec: kind === "image" ? undefined : 3,
      width: src.includes("tall") ? 1080 : 1920,
      height: src.includes("tall") ? 1920 : 1080,
      poster: new Blob(["jpeg"], { type: "image/jpeg" }),
      avgColor: "rgb(1, 2, 3)",
    }));
    configureProbe({ probe, stat: vi.fn(async () => null) });
    try {
      const past = st().past.length;
      const files = ["wide.mp4", "tall.mp4", "pic.png"].map((name, i) => ({ path: `C:/in/${name}`, name, ephemeral: false, size: 10 + i, lastModified: 1_700_000_000_000 }));
      ingestFiles(files, { x: 0, y: 0 });
      expect(st().past.length).toBe(past + 1);
      const placed = assets();
      expect(placed).toHaveLength(3); // a drop takes videos and images (a sound file comes in through the Library)
      for (const n of placed) expectDerived(n);
      expect(placed.map((n) => (n.data as { kind: string }).kind)).toEqual(["video", "video", "image"]); // the kind is corrected at once
      expect(placed.map(box)).toEqual([[170, 236], [170, 236], [170, 236]]);
      await vi.waitFor(() => expect(assets().filter((n) => (n.data as { status: string }).status === "ready")).toHaveLength(3), { timeout: 5000 });
      for (const n of assets()) expectDerived(n);
      expect(assets().map(box)).toEqual([[272, 189], [172, 330], [272, 189]]);
      expect(st().past.length).toBe(past + 1); // the probe is a background patch
    } finally {
      configureProbe(before);
    }
  });

  it("addAssetPlaceholders at given spots (a generator's reference upload): derived, marked dup when the file is already on the canvas", () => {
    st().loadDoc(doc([video("old", { path: "C:/in/a.mp4" })]));
    const made = st().addAssetPlaceholders([{ path: "C:/in/a.mp4", name: "a.mp4", ephemeral: true }], { x: 0, y: 0 }, [{ x: 40, y: 50 }]);
    const n = byId(made[0].nodeId);
    expectDerived(n);
    expect(n.position).toEqual({ x: 40, y: 50 });
    expect(n.data).toMatchObject({ dup: true, ephemeral: true, origin: "uploaded", status: "processing" });
  });

  it("placeAssetBeside (a screenshot, a provider download): derived, right of its source, selected, one undo step", () => {
    st().loadDoc(doc([video("src", {}, { x: 100, y: 100 })]));
    const past = st().past.length;
    const id = placeAssetBeside("src", { kind: "image", name: "shot.png", blobKey: "libmedia:shot", width: 1080, height: 1920 })!;
    expectDerived(byId(id));
    expect(box(byId(id))).toEqual([172, 330]);
    expect(byId(id).position).toEqual({ x: 100 + 272 + 28, y: 100 });
    expect(byId(id).selected).toBe(true);
    expect(st().past.length).toBe(past + 1);
    st().undo();
    expect(st().nodes.some((n) => n.id === id)).toBe(false);
    st().redo();
    expectDerived(byId(id));
  });

  it("a frame slot's clone of an image card, and a clone from a spec: derived (never the source's or a literal size)", () => {
    const gen = { ...createNode("flow.videoGen", { x: 600, y: 0 }, {}, { id: "g" }), selected: true };
    st().loadDoc(doc([{ ...video("pic", { kind: "image", width: 800, height: 1000 }), width: 999, height: 999 }, gen]));
    assignFrame("pic", "first");
    const clone = assets().find((n) => n.id !== "pic")!;
    expectDerived(clone);
    expect(box(clone)).toEqual([172, 330]);
    expect(st().edges.some((e) => e.source === clone.id && e.target === "g")).toBe(true);
    assignFrameFromSpec({ name: "wide.png", blobKey: "b:1", width: 1600, height: 900 }, "ingredient");
    const fromSpec = assets().find((n) => (n.data as { name?: string }).name === "wide.png")!;
    expectDerived(fromSpec);
    expect(box(fromSpec)).toEqual([272, 189]);
  });

  it("the Documents builder's clip cards", () => {
    const r = reconcileBroll([], [
      { kind: "clip", markId: "m1", mediaKind: "video", name: "a.mp4", path: "C:/a.mp4", width: 1080, height: 1920, durationSec: 5 },
      { kind: "clip", markId: "m2", mediaKind: "audio", name: "s.wav", path: "C:/s.wav", durationSec: 9 },
    ]);
    const cards = r.nodes.filter((n) => n.type === "asset");
    expect(cards).toHaveLength(2);
    for (const n of cards) expectDerived(n);
    expect(cards.map(box)).toEqual([[172, 330], [300, 150]]);
  });

  it("the Library: Add to canvas and a screenshot beside its clip", () => {
    const item = { id: "li1", name: "l.mp4", mediaKind: "video", width: 1920, height: 1080, durationSec: 7, locations: [], mediaBlobKey: undefined, posterKey: "poster:h:l" } as unknown as LibraryItem;
    const id = addItemToCanvas(item);
    expectDerived(byId(id));
    expect(box(byId(id))).toEqual([272, 189]); // no longer the Library's own 533x300
    expect(byId(id).data).toMatchObject({ libraryItemId: "li1", kind: "video", status: "ready" });
    const shot = placeScreenshotNode({ itemId: "li2", sourceItemId: "li1", name: "shot.png", width: 1080, height: 1920 })!;
    expectDerived(byId(shot));
    expect(byId(shot).position.x).toBeGreaterThanOrEqual(byId(id).position.x + 272 + 28);
  });

  it("the Prompts plugin's image", () => {
    sendPromptImageToCanvas({ blobKey: "promptimg:1", width: 1024, height: 1024 } as never, "A prompt");
    const [n] = assets();
    expectDerived(n);
    expect(box(n)).toEqual([272, 189]);
    expect(n.selected).toBe(true);
  });

  it("duplicate, copy / paste and the canvas JSON file carry the derived box; measured / handles never travel", () => {
    st().loadDoc(doc([{ ...video("d", { kind: "audio", width: undefined, height: undefined }), selected: true }]));
    st().duplicateSelected();
    for (const n of assets()) expectDerived(n);
    st().loadDoc(doc([{ ...video("p"), selected: true }]));
    copySelection("nodes");
    pasteGraph("selection", { x: 500, y: 500 });
    expect(assets()).toHaveLength(2);
    for (const n of assets()) expectDerived(n);
    const saved = st().serialize();
    for (const n of saved.nodes) expect("measured" in n || "handles" in n).toBe(false);
    st().loadDoc(migrateDoc(parseCanvasJson(packCanvasJson(saved)).canvas));
    for (const n of assets()) expectDerived(n);
  });

  it("a legacy load: any stored size becomes the manifest's (the Library's 533x300, the builder's 176x313, a missing size); data is untouched", () => {
    const legacy = (id: string, data: Record<string, unknown>, size?: { width: number; height: number }): Node => ({ id, type: "asset", position: { x: 0, y: 0 }, data, ...(size ?? {}) });
    const nodes = [
      legacy("lib", { kind: "video", status: "ready", path: "C:/l.mp4", width: 1920, height: 1080 }, { width: 533, height: 300 }),
      legacy("bld", { kind: "video", status: "ready", path: "C:/b.mp4", width: 1080, height: 1920 }, { width: 176, height: 313 }),
      legacy("snd", { kind: "audio", status: "ready", path: "C:/s.wav" }, { width: 300, height: 150 }),
      legacy("new", { kind: "image", status: "processing", path: "C:/p.png" }),
    ];
    st().loadDoc(migrateDoc(doc(nodes)));
    for (const n of assets()) expectDerived(n);
    expect(assets().map(box)).toEqual([[272, 189], [172, 330], [300, 150], [170, 236]]);
    for (const n of nodes) expect(byId(n.id).data).toEqual(n.data);
  });
});

describe("grep: the retired size writers", () => {
  const SRC = import.meta.glob("../src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  const code = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

  it("cardSizeFor and AudioTile are gone from src/", () => {
    const hits = Object.entries(SRC).filter(([, t]) => /\bcardSizeFor\b|\bAudioTile\b/.test(code(t))).map(([p]) => p);
    expect(hits).toEqual([]);
  });

  it("every media card creator goes through createNode(\"asset\", …) and writes no box of its own", () => {
    const creators = ["../src/state/canvasStore.ts", "../src/canvas/placeBeside.ts", "../src/canvas/frameAssign.ts", "../src/docs/canvasBuilder.ts", "../src/plugins/library/canvasIn.ts", "../src/plugins/prompts/canvasOut.ts"];
    for (const f of creators) {
      const c = code(SRC[f]);
      expect(c, f).toMatch(/createNode\(\s*"asset"/);
      expect(c, f).not.toMatch(/type:\s*"asset"/); // a hand-built asset node
    }
    // the probe passes no size: the box follows from width / height through the manifest
    expect(code(readFileSync("src/state/controller.ts", "utf8"))).not.toMatch(/hydrateAsset\([^;]*\{\s*width:\s*\d/);
  });
});
