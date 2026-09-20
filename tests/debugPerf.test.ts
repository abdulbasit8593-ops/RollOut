/**
 * The debug HUD's sampler (2026-09-18) and the canvas JSON file — headless:
 * frames fold into fps / average / worst / slow counts, counters reset each
 * tick, long tasks are reported; a canvas packs to JSON and parses back with
 * its nodes, a foreign or newer file is refused with a plain sentence.
 */
import { describe, expect, it } from "vitest";
import { PerfSampler, foldFrames } from "../src/debug/perf";
import { CANVAS_JSON_FORMAT, canvasJsonFileName, looksLikeCanvasJson, packCanvasJson, parseCanvasJson } from "../src/canvas/canvasJson";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";

describe("PerfSampler heartbeat (2026-09-20)", () => {
  it("folds the worst lateness of the last second into busyMs and starts over", () => {
    const s = new PerfSampler();
    s.late(4);
    s.late(38);
    s.late(-2); // early is not late
    expect(s.tick(1000).busyMs).toBe(38);
    expect(s.tick(2000).busyMs).toBe(0);
  });
});

describe("the frame sampler", () => {
  it("folds one second of frames into fps, average, worst and slow counts", () => {
    expect(foldFrames([])).toEqual({ fps: 0, avgMs: 0, maxMs: 0, slow: 0 });
    const f = foldFrames([16, 16, 17, 40, 16, 120]);
    expect(f.fps).toBe(6);
    expect(f.avgMs).toBeCloseTo(37.5, 5);
    expect(f.maxMs).toBe(120);
    expect(f.slow).toBe(2);
  });
  it("frames and counters fold at each tick and reset after it; listeners get the snapshot", () => {
    const s = new PerfSampler();
    const seen: number[] = [];
    const off = s.subscribe((snap) => seen.push(snap.fps));
    s.frame(0);
    s.frame(16);
    s.frame(32);
    s.frame(132); // a 100 ms hitch
    s.count("storeUpdates", 60);
    s.count("hubEvents");
    s.count("saves");
    const snap = s.tick(1000, { heapMb: 120, domNodes: 2500, mediaElements: 2 });
    expect(snap).toMatchObject({ fps: 3, maxMs: 100, slow: 1, storeUpdates: 60, hubEvents: 1, saves: 1, heapMb: 120, domNodes: 2500, mediaElements: 2, at: 1000 });
    expect(seen).toEqual([3]);
    const next = s.tick(2000);
    expect(next).toMatchObject({ fps: 0, storeUpdates: 0, hubEvents: 0, saves: 0 });
    off();
    expect(s.running).toBe(false); // start() needs a window — headless it never runs
  });
});

describe("a canvas as one JSON file", () => {
  const doc: CanvasDoc = { schemaVersion: SCHEMA_VERSION, id: "c1", name: "My cut / v2", viewport: { x: 1, y: 2, zoom: 0.5 }, nodes: [{ id: "n1", type: "asset", position: { x: 0, y: 0 }, data: { kind: "video" } } as never], edges: [], updatedAt: 5 };
  it("packs with the format marker and parses back; a plain saved document parses too", () => {
    const text = packCanvasJson(doc, 99);
    const file = JSON.parse(text) as { format: string; exportedAt: number; canvas: CanvasDoc };
    expect(file.format).toBe(CANVAS_JSON_FORMAT);
    expect(file.exportedAt).toBe(99);
    const back = parseCanvasJson(text);
    expect(back.exportedAt).toBe(99);
    expect(back.canvas.nodes).toHaveLength(1);
    expect(back.canvas.name).toBe("My cut / v2");
    expect(parseCanvasJson(JSON.stringify(doc)).canvas.id).toBe("c1"); // the bare document form
  });
  it("refuses what is not a canvas, and a file from a newer app", () => {
    expect(() => parseCanvasJson("nope")).toThrow(/not JSON/);
    expect(() => parseCanvasJson(JSON.stringify({ hello: 1 }))).toThrow(/not a B-Roll Canvas file/);
    expect(() => parseCanvasJson(JSON.stringify({ ...doc, schemaVersion: SCHEMA_VERSION + 5 }))).toThrow(/newer version/);
  });
  it("the file name is safe and recognisable", () => {
    expect(canvasJsonFileName("My cut / v2")).toBe("My cut - v2.bcv-canvas.json");
    expect(canvasJsonFileName("   ")).toBe("canvas.bcv-canvas.json");
    expect(looksLikeCanvasJson("a.bcv-canvas.json")).toBe(true);
    expect(looksLikeCanvasJson("a.JSON")).toBe(true);
    expect(looksLikeCanvasJson("clip.mp4")).toBe(false);
  });
});
