import { describe, expect, it } from "vitest";
import { migrateDoc } from "../src/storage/migrations";
import { SCHEMA_VERSION, type CanvasDoc, type GenImageData } from "../src/types";
import { INTERRUPTED_ERROR, runStatusFromCard } from "../src/kernel/protocol/status";
import { AdjustSchema, defaultAdjust, mergeAdjust } from "../src/media/grade/schema";

const base = (schemaVersion: number, nodes: unknown[] = []): CanvasDoc =>
  ({ schemaVersion, id: "c", name: "c", nodes, edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 }) as unknown as CanvasDoc;

describe("migrations: schema stamping", () => {
  it("SCHEMA_VERSION is 9", () => expect(SCHEMA_VERSION).toBe(9)); // 9: the provider media ref declared (stamp-only); 8 the colour grade; 7 the Inspector fields; 6 the FP1-1 rename

  it("v8 is stamp-only: a v7 media card gains NO adjust from the migration, and a v8 grade it carries survives byte for byte", () => {
    const grade = mergeAdjust(defaultAdjust(), { color: { temp: 10 }, lightness: { contrast: 5 } });
    expect(AdjustSchema.safeParse(grade).success).toBe(true); // the fixture is a REAL grade (review N3: the old fixture was half a shape)
    const out = migrateDoc(
      base(7, [
        { id: "v", type: "genVideo", position: { x: 0, y: 0 }, data: { status: "ready", genId: "g", batchId: "b", seq: 1, name: "clip", durationSec: 8 } },
        { id: "a", type: "asset", position: { x: 0, y: 0 }, data: { kind: "image", status: "ready", name: "a.png", adjust: grade } },
      ]),
    );
    expect(out.schemaVersion).toBe(SCHEMA_VERSION);
    expect("adjust" in (out.nodes[0].data as object)).toBe(false);
    expect((out.nodes[1].data as { adjust: unknown }).adjust).toEqual(grade);
  });

  it("v7 is stamp-only: a v6 video card gains NO name override, trim, speed or mediaDurationSec from the migration", () => {
    const out = migrateDoc(
      base(6, [
        { id: "v", type: "genVideo", position: { x: 0, y: 0 }, data: { status: "ready", genId: "g", batchId: "b", seq: 1, name: "clip", durationSec: 8 } },
        { id: "g", type: "flow.videoGen", position: { x: 0, y: 0 }, data: { prompt: "p" } },
      ]),
    );
    expect(out.schemaVersion).toBe(SCHEMA_VERSION);
    const v = out.nodes[0].data as Record<string, unknown>;
    for (const k of ["trim", "speed", "mediaDurationSec"]) expect(k in v, k).toBe(false);
    expect(v.name).toBe("clip"); // the card's own name is untouched
    expect("name" in (out.nodes[1].data as object)).toBe(false); // a generator gets no invented override
    expect(out.nodes[1].type).toBe("flow.videoGen"); // and the v6 gate does not re-fire on a v6 doc
  });

  it("v7 PRESERVES the Inspector fields a doc carries (trim / speed / mediaDurationSec / a generator's name override) byte for byte", () => {
    const card = { status: "ready", genId: "g", batchId: "b", seq: 1, name: "clip", durationSec: 8, mediaDurationSec: 8.04, trim: { inSec: 1, outSec: 4 }, speed: 2 };
    const out = migrateDoc(
      base(7, [
        { id: "v", type: "genVideo", position: { x: 0, y: 0 }, data: card },
        { id: "g", type: "flow.videoGen", position: { x: 0, y: 0 }, data: { prompt: "p", name: "Sea" } },
      ]),
    );
    expect(out.nodes[0].data).toEqual(card);
    expect(out.nodes[1].data).toEqual({ prompt: "p", name: "Sea" });
  });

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

  it("v5 was stamp-only: a v4 card gains NO runId/aspect/mode from the migration", () => {
    const out = migrateDoc(base(4, [{ id: "a", type: "genVideo", position: { x: 0, y: 0 }, data: { status: "ready", genId: "g", batchId: "b", seq: 1 } }]));
    expect(out.schemaVersion).toBe(SCHEMA_VERSION);
    const d = out.nodes[0].data as Record<string, unknown>;
    expect("runId" in d).toBe(false);
    expect("aspect" in d).toBe(false);
    expect("mode" in d).toBe(false);
  });

  it("v6 renames GENERATOR types only, gated on the ORIGINAL version — every param survives, result cards untouched, a v6 doc is never rewritten again", () => {
    const v5 = base(5, [
      { id: "g1", type: "imageGen", position: { x: 0, y: 0 }, data: { prompt: "keep me", model: "nano-banana-pro", aspect: "1:1", batch: 3 } },
      { id: "g2", type: "videoGen", position: { x: 0, y: 0 }, data: { prompt: "clip", videoModel: "omni-flash", mode: "ingredients", durationSec: 10, batch: 2 } },
      { id: "r1", type: "genImage", position: { x: 0, y: 0 }, data: { status: "ready", genId: "g1", batchId: "b", seq: 1 } },
      { id: "a1", type: "asset", position: { x: 0, y: 0 }, data: { kind: "image", status: "ready" } },
    ]);
    (v5 as unknown as { edges: unknown[] }).edges = [
      { id: "e1", source: "a1", target: "g2", targetHandle: "frameFirst", type: "flow", data: { kind: "ref", slot: "first", deletable: true, tone: "normal" } },
      { id: "e2", source: "g1", target: "r1", targetHandle: "in", type: "flow", data: { kind: "result", deletable: false } },
      // a PLAIN reference edge too — the spec's fixture asks for refs AND frames
      { id: "e3", source: "r1", target: "g2", targetHandle: "ref", type: "flow", data: { kind: "ref", deletable: true, tone: "normal" } },
    ];
    const out = migrateDoc(v5);
    expect(out.schemaVersion).toBe(SCHEMA_VERSION);
    const byId = (id: string) => out.nodes.find((n) => n.id === id)!;
    expect(byId("g1").type).toBe("flow.imageGen");
    expect(byId("g2").type).toBe("flow.videoGen");
    expect(byId("g1").data).toEqual({ prompt: "keep me", model: "nano-banana-pro", aspect: "1:1", batch: 3 }); // every parameter survives
    expect(byId("g2").data).toEqual({ prompt: "clip", videoModel: "omni-flash", mode: "ingredients", durationSec: 10, batch: 2 });
    expect(byId("r1").type).toBe("genImage"); // result cards are NOT renamed
    expect(byId("a1").type).toBe("asset");
    expect(out.edges.map((e) => e.id).sort()).toEqual(["e1", "e2", "e3"]); // edges survive untouched
    // a doc ALREADY at v6 with a node someone hand-typed as the old id is left alone (the gate is the version, not the type)
    const already = migrateDoc(base(6, [{ id: "x", type: "imageGen", position: { x: 0, y: 0 }, data: {} }]));
    expect(already.nodes[0].type).toBe("imageGen");
    // review S1: a doc that does NOT positively declare v6+ gets the rewrite —
    // a missing or non-numeric schemaVersion must not fall through the gate and
    // then be stamped 6 (that would freeze the old ids in permanently)
    for (const weird of [undefined, "5", null]) {
      const doc = base(weird as never, [{ id: "g", type: "imageGen", position: { x: 0, y: 0 }, data: { prompt: "keep" } }]);
      const fixed = migrateDoc(doc);
      expect(fixed.nodes[0].type, `schemaVersion=${String(weird)}`).toBe("flow.imageGen");
      expect(fixed.schemaVersion).toBe(SCHEMA_VERSION);
    }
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
    expect(out.schemaVersion).toBe(SCHEMA_VERSION); // stamped current — the v4 REWRITE still runs unconditionally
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
