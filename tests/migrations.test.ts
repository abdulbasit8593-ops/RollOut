import { describe, expect, it } from "vitest";
import { migrateDoc } from "../src/storage/migrations";
import { SCHEMA_VERSION, type CanvasDoc, type GenImageData } from "../src/types";
import { INTERRUPTED_ERROR, runStatusFromCard } from "../src/kernel/protocol/status";

const base = (schemaVersion: number, nodes: unknown[] = []): CanvasDoc =>
  ({ schemaVersion, id: "c", name: "c", nodes, edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 }) as unknown as CanvasDoc;

describe("migrations: schema stamping (v3)", () => {
  it("SCHEMA_VERSION is 3", () => expect(SCHEMA_VERSION).toBe(3));

  it("a v2 doc with a cancelled card loads stamped 3 with the cards untouched", () => {
    const out = migrateDoc(
      base(2, [
        { id: "a", type: "genImage", position: { x: 0, y: 0 }, data: { status: "cancelled", genId: "g", batchId: "b", seq: 1 } },
        { id: "b", type: "genImage", position: { x: 0, y: 0 }, data: { status: "ready", genId: "g", batchId: "b", seq: 2 } },
      ]),
    );
    expect(out.schemaVersion).toBe(3);
    const d = (id: string) => out.nodes.find((n) => n.id === id)!.data as GenImageData;
    expect(d("a")).toEqual({ status: "cancelled", genId: "g", batchId: "b", seq: 1 });
    expect(d("b")).toEqual({ status: "ready", genId: "g", batchId: "b", seq: 2 });
  });

  it("v1 and v99 docs load without throwing and come out stamped with the current version", () => {
    expect(migrateDoc(base(1)).schemaVersion).toBe(SCHEMA_VERSION);
    expect(migrateDoc(base(99)).schemaVersion).toBe(SCHEMA_VERSION);
  });

  it("still turns interrupted in-flight cards into failed with the kernel's sentinel, which derives to run status interrupted", () => {
    const out = migrateDoc(
      base(3, [
        { id: "a", type: "genVideo", position: { x: 0, y: 0 }, data: { status: "generating", genId: "g", batchId: "b" } },
        { id: "q", type: "genImage", position: { x: 0, y: 0 }, data: { status: "queued", genId: "g", batchId: "b" } },
      ]),
    );
    for (const id of ["a", "q"]) {
      const d = out.nodes.find((n) => n.id === id)!.data as GenImageData;
      expect(d.status).toBe("failed");
      expect(d.error).toBe(INTERRUPTED_ERROR);
      expect(runStatusFromCard(d.status, d.error)).toBe("interrupted");
    }
  });
});
