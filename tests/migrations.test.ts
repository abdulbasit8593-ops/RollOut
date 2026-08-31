import { describe, expect, it } from "vitest";
import { migrateDoc } from "../src/storage/migrations";
import { SCHEMA_VERSION, type CanvasDoc, type GenImageData } from "../src/types";
import { INTERRUPTED_ERROR, runStatusFromCard } from "../src/kernel/protocol/status";

const base = (schemaVersion: number, nodes: unknown[] = []): CanvasDoc =>
  ({ schemaVersion, id: "c", name: "c", nodes, edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 }) as unknown as CanvasDoc;

describe("migrations: schema stamping (v5)", () => {
  it("SCHEMA_VERSION is 5", () => expect(SCHEMA_VERSION).toBe(5)); // Phase 12: provenance fields declared, stamp-only

  it("a v2 doc with a cancelled card loads stamped with the current version, cards untouched", () => {
    const out = migrateDoc(
      base(2, [
        { id: "a", type: "genImage", position: { x: 0, y: 0 }, data: { status: "cancelled", genId: "g", batchId: "b", seq: 1 } },
        { id: "b", type: "genImage", position: { x: 0, y: 0 }, data: { status: "ready", genId: "g", batchId: "b", seq: 2 } },
      ]),
    );
    expect(out.schemaVersion).toBe(SCHEMA_VERSION);
    const d = (id: string) => out.nodes.find((n) => n.id === id)!.data as GenImageData;
    expect(d("a")).toEqual({ status: "cancelled", genId: "g", batchId: "b", seq: 1 });
    expect(d("b")).toEqual({ status: "ready", genId: "g", batchId: "b", seq: 2 });
  });

  it("v1 and v99 docs load without throwing and come out stamped with the current version", () => {
    expect(migrateDoc(base(1)).schemaVersion).toBe(SCHEMA_VERSION);
    expect(migrateDoc(base(99)).schemaVersion).toBe(SCHEMA_VERSION);
  });

  it("v5 is stamp-only: a v4 card gains NO runId/aspect/mode from the migration", () => {
    const out = migrateDoc(base(4, [{ id: "a", type: "genVideo", position: { x: 0, y: 0 }, data: { status: "ready", genId: "g", batchId: "b", seq: 1 } }]));
    expect(out.schemaVersion).toBe(5);
    const d = out.nodes[0].data as Record<string, unknown>;
    expect("runId" in d).toBe(false);
    expect("aspect" in d).toBe(false);
    expect("mode" in d).toBe(false);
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

describe("migrations: v4 edge-slot normalization", () => {
  it("rewrites the handle-id slots spawnGens used to write and drops slot 'ref'", () => {
    const doc = {
      ...base(3),
      edges: [
        { id: "e1", source: "a", target: "g", targetHandle: "frameFirst", type: "flow", data: { kind: "ref", slot: "frameFirst" } },
        { id: "e2", source: "b", target: "g", targetHandle: "frameLast", type: "flow", data: { kind: "ref", slot: "frameLast" } },
        { id: "e3", source: "c", target: "g", targetHandle: "ref", type: "flow", data: { kind: "ref", slot: "ref" } },
        { id: "e4", source: "d", target: "g", targetHandle: "frameFirst", type: "flow", data: { kind: "ref", slot: "first", deletable: true, tone: "normal" } },
        { id: "e5", source: "g", target: "r", targetHandle: "in", type: "flow", data: { kind: "result", deletable: false } },
      ],
    } as unknown as CanvasDoc;
    const out = migrateDoc(doc);
    expect(out.schemaVersion).toBe(SCHEMA_VERSION); // stamped current (5) — the v4 REWRITE still runs unconditionally
    const edge = (id: string) => out.edges.find((e) => e.id === id)!;
    const slot = (id: string) => (edge(id).data as { slot?: unknown }).slot;
    expect(slot("e1")).toBe("first");
    expect(slot("e2")).toBe("last");
    expect("slot" in (edge("e3").data as object)).toBe(false);
    expect(slot("e4")).toBe("first");
    expect(edge("e1").data).toMatchObject({ kind: "ref", deletable: true, tone: "normal" });
    // untouched rules still hold: result edges keep their "in" handle and their own deletable flag
    expect(edge("e5")).toMatchObject({ targetHandle: "in", data: { kind: "result", deletable: false } });
  });
});
