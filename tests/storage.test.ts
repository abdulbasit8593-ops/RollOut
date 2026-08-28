/**
 * Storage roundtrip against fake-indexeddb — proves the adapter contract
 * without a browser. Posters travel as ArrayBuffer records precisely so this
 * works in any structured-clone environment.
 */
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { IdbStorage } from "../src/storage/storage";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";

function doc(id: string, name: string): CanvasDoc {
  return {
    schemaVersion: SCHEMA_VERSION,
    id,
    name,
    viewport: { x: 10, y: -20, zoom: 0.8 },
    nodes: [{ id: "n1", type: "imageGen", position: { x: 1, y: 2 }, data: { prompt: "hello" } }],
    edges: [],
    updatedAt: 123,
  };
}

describe("IdbStorage", () => {
  it("saves, lists, loads and deletes canvases + index", async () => {
    const s = new IdbStorage();
    await s.saveCanvas(doc("a", "Canvas A"));
    await s.saveCanvas(doc("b", "Canvas B"));
    await s.setIndex({ order: ["a", "b"], activeId: "b" });

    const metas = await s.listCanvases();
    expect(metas.map((m) => m.id).sort()).toEqual(["a", "b"]);

    const loaded = await s.loadCanvas("a");
    expect(loaded?.name).toBe("Canvas A");
    expect(loaded?.nodes[0].data.prompt).toBe("hello");

    expect(await s.getIndex()).toEqual({ order: ["a", "b"], activeId: "b" });

    await s.deleteCanvas("a");
    expect(await s.loadCanvas("a")).toBeNull();
  });

  it("round-trips poster blobs", async () => {
    const s = new IdbStorage();
    const bytes = new Uint8Array([1, 2, 3, 4, 5]);
    await s.setPoster("poster:x", new Blob([bytes], { type: "image/jpeg" }));
    const back = await s.getPoster("poster:x");
    expect(back).not.toBeNull();
    expect(back!.type).toBe("image/jpeg");
    expect(new Uint8Array(await back!.arrayBuffer())).toEqual(bytes);
    await s.deletePoster("poster:x");
    expect(await s.getPoster("poster:x")).toBeNull();
  });
});
