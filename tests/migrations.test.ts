import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrateDoc, repairTargetHandle } from "../src/storage/migrations";
import { registerNodeType, unregisterNodeType } from "../src/kernel/registry/nodeTypes";
import "../src/canvas/nodeManifests";
import { SCHEMA_VERSION, type CanvasDoc, type GenImageData } from "../src/types";
import { INTERRUPTED_ERROR, runStatusFromCard } from "../src/kernel/protocol/status";
import { AdjustSchema, defaultAdjust, mergeAdjust } from "../src/media/grade/schema";

const base = (schemaVersion: number, nodes: unknown[] = []): CanvasDoc =>
  ({ schemaVersion, id: "c", name: "c", nodes, edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 }) as unknown as CanvasDoc;

describe("migrations: schema stamping", () => {
  it("SCHEMA_VERSION is 12", () => expect(SCHEMA_VERSION).toBe(12)); // 12: the status standard's fields declared (stamp-only); 11: transient React Flow state is never saved; 10: the edge repair (a target handle names a declared port); 9 the provider media ref (stamp-only); 8 the colour grade; 7 the Inspector fields; 6 the FP1-1 rename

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
      expect(runStatusFromCard(d.status!, d.error)).toBe("interrupted");
    }
  });

  it("never touches a card's size: the old generator widening (320 / 380 → 380 / 440) is gone — the manifest's declared box wins on load (tests/nodeStandard.sizes.gen.test.ts)", () => {
    const out = migrateDoc(
      base(9, [
        { id: "i", type: "flow.imageGen", position: { x: 0, y: 0 }, width: 320, data: { prompt: "" } },
        { id: "v", type: "flow.videoGen", position: { x: 0, y: 0 }, width: 380, height: 300, data: { prompt: "" } },
      ]),
    );
    expect(out.nodes.map((n) => [n.width, n.height])).toEqual([
      [320, undefined],
      [380, 300],
    ]);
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

describe("migrations: v10 the edge repair (a target handle names a port the target declares)", () => {
  // two plain test types, so the rule is shown by MANIFEST, never by a type id:
  // one whose single input is "in" (the Audio card / transcriber / sequence card shape),
  // one whose input is "ref" only (the generator shape)
  beforeAll(() => {
    registerNodeType({
      id: "mig.single",
      name: "One input",
      category: "test",
      defaultInPort: "in",
      ports: [
        { id: "note", dataType: "annotation", direction: "in", capacity: "many", label: "Note" },
        { id: "in", dataType: "video", direction: "in", capacity: 1, label: "In" },
        { id: "out", dataType: "video", direction: "out", capacity: "many", label: "Out" },
      ],
      defaults: {},
      agent: { description: "test type" },
      ui: { component: "MigSingle" },
    });
    registerNodeType({
      id: "mig.refonly",
      name: "Ref input",
      category: "test",
      ports: [{ id: "ref", dataType: "media", direction: "in", capacity: "many", label: "Ref" }],
      defaults: {},
      agent: { description: "test type" },
      ui: { component: "MigRefOnly" },
    });
  });
  afterAll(() => {
    unregisterNodeType("mig.single");
    unregisterNodeType("mig.refonly");
  });

  const node = (id: string, type: string) => ({ id, type, position: { x: 0, y: 0 }, data: { status: "ready", genId: "g", batchId: "b", seq: 1 } });
  const edge = (id: string, target: string, targetHandle: string | null, kind = "ref") => ({ id, source: "src", target, sourceHandle: "out", targetHandle, type: "flow", data: { kind, deletable: kind !== "result", tone: "normal" } });

  it("repairTargetHandle: keeps a declared handle and an absent one, maps a legacy 'in' to 'ref', a stray handle back to 'in', and leaves an unknown type alone", () => {
    expect(repairTargetHandle("in", "mig.single")).toBe("in"); // the bug: this used to become "ref"
    expect(repairTargetHandle("note", "mig.single")).toBe("note");
    expect(repairTargetHandle("ref", "mig.single")).toBe("in"); // the damage heals
    expect(repairTargetHandle("frameFirst", "mig.single")).toBe("in"); // any undeclared handle on an "in" card
    expect(repairTargetHandle("in", "mig.refonly")).toBe("ref"); // the legacy generator rule, decided by the manifest
    expect(repairTargetHandle("ref", "mig.refonly")).toBe("ref");
    expect(repairTargetHandle("elsewhere", "mig.refonly")).toBe("elsewhere"); // nothing to map it to
    expect(repairTargetHandle(null, "mig.single")).toBeNull(); // the default in-port
    expect(repairTargetHandle(undefined, "mig.single")).toBeUndefined();
    expect(repairTargetHandle("ref", "someone.elses")).toBe("ref"); // not registered (a plugin off): untouched, heals on a later load
    expect(repairTargetHandle("ref", undefined)).toBe("ref"); // the edge's target is not on the canvas
  });

  it("a v9 doc: an 'in' edge into an 'in' card survives the load, a damaged 'ref' goes back to 'in', the video generator still takes its legacy 'in' as 'ref'", () => {
    const doc = {
      ...base(9, [node("src", "genVideo"), node("a", "mig.single"), node("b", "mig.single"), node("g", "flow.videoGen"), node("r", "genImage"), node("x", "someone.elses")]),
      edges: [
        edge("e1", "a", "in"),
        edge("e2", "b", "ref"),
        edge("e3", "g", "in"),
        edge("e4", "g", "frameFirst"),
        edge("e5", "r", "in", "result"),
        edge("e6", "a", null),
        edge("e7", "x", "ref"),
        edge("e8", "b", "note", "note"),
      ],
    } as unknown as CanvasDoc;
    const input = structuredClone(doc);
    const out = migrateDoc(doc);
    expect(out.schemaVersion).toBe(SCHEMA_VERSION);
    const handles = Object.fromEntries(out.edges.map((e) => [e.id, e.targetHandle]));
    expect(handles).toEqual({ e1: "in", e2: "in", e3: "ref", e4: "frameFirst", e5: "in", e6: null, e7: "ref", e8: "note" });
    // only targetHandle can move: every other field of every edge is byte-identical
    const strip = (e: Record<string, unknown>) => JSON.stringify({ ...e, targetHandle: undefined });
    expect(out.edges.map((e) => strip(e as never))).toEqual(input.edges.map((e) => strip(e as never)));
    // idempotent: loading the loaded doc changes nothing
    expect(migrateDoc(structuredClone(out)).edges).toEqual(out.edges);
  });

  it("a pre-v6 video generator (the old id) still gets its single 'in' input as 'ref' after the rename", () => {
    const doc = { ...base(3, [node("src", "asset"), node("g", "videoGen")]), edges: [edge("e1", "g", "in")] } as unknown as CanvasDoc;
    const out = migrateDoc(doc);
    expect(out.nodes[1].type).toBe("flow.videoGen");
    expect(out.edges[0].targetHandle).toBe("ref");
  });
});

describe("migrations: v11 transient React Flow state is never document data", () => {
  // a v9 document as the old serialize() saved it: React Flow's session keys rode along
  const v9 = (): CanvasDoc =>
    ({
      schemaVersion: 9,
      id: "c11",
      name: "c11",
      projectId: "p",
      viewport: { x: 1, y: 2, zoom: 0.5 },
      updatedAt: 7,
      nodes: [
        {
          id: "t",
          type: "text",
          position: { x: 10, y: 20 },
          width: 220,
          selected: true,
          dragging: true,
          resizing: false,
          measured: { width: 220, height: 141 },
          internals: { z: 3 },
          positionAbsolute: { x: 10, y: 20 },
          handles: [{ id: "note-out", type: "source", position: "right", x: 1, y: 2, width: 6, height: 6 }],
          data: { text: "keep me", nested: { deep: [1, "two"] } },
        },
        { id: "a", type: "asset", position: { x: 400, y: 0 }, width: 272, height: 189, data: { kind: "video", status: "ready", name: "clip.mp4", path: "C:/clip.mp4" } },
        { id: "w", type: "weather.card", position: { x: 0, y: 500 }, selected: false, measured: { width: 1, height: 1 }, data: { anything: true } },
      ],
      edges: [
        { id: "e1", source: "t", sourceHandle: "note-out", target: "a", targetHandle: "note", type: "flow", selected: true, data: { kind: "note", deletable: true, tone: "normal" } },
        { id: "e2", source: "a", target: "w", targetHandle: "in", type: "flow", data: { kind: "ref", deletable: true, tone: "normal" } },
      ],
    }) as unknown as CanvasDoc;
  const NODE_KEYS = ["selected", "dragging", "resizing", "measured", "internals", "positionAbsolute", "handles"];

  it("strips the transient keys from every node and `selected` from every edge; every other field is byte-identical", () => {
    const input = v9();
    const out = migrateDoc(structuredClone(input));
    expect(out.schemaVersion).toBe(SCHEMA_VERSION);
    for (const n of out.nodes) for (const k of NODE_KEYS) expect(k in n, `${n.id}.${k}`).toBe(false);
    for (const e of out.edges) expect("selected" in e, e.id).toBe(false);
    // the input minus those keys, JSON-compared (JSON drops the undefined targetHandle the edge defaults add)
    const expected = structuredClone(input) as unknown as { nodes: Record<string, unknown>[]; edges: Record<string, unknown>[]; schemaVersion: number };
    for (const n of expected.nodes) for (const k of NODE_KEYS) delete n[k];
    for (const e of expected.edges) delete e.selected;
    expected.schemaVersion = SCHEMA_VERSION;
    expect(JSON.parse(JSON.stringify(out))).toEqual(JSON.parse(JSON.stringify(expected)));
    // the unknown type (I20) loses only its session keys; its data is the same object
    expect(out.nodes[2]).toEqual({ id: "w", type: "weather.card", position: { x: 0, y: 500 }, data: { anything: true } });
  });

  it("is idempotent (migrateDoc twice = once) and never adds a key", () => {
    const once = migrateDoc(v9());
    const twice = migrateDoc(structuredClone(once));
    expect(twice).toEqual(once);
    const input = v9();
    const out = migrateDoc(structuredClone(input));
    out.nodes.forEach((n, i) => {
      for (const k of Object.keys(n)) expect(k in (input.nodes[i] as object), `${n.id} gained ${k}`).toBe(true);
    });
  });

  it("a node without transient keys keeps its identity through the strip (no copy for nothing)", () => {
    const doc = migrateDoc(base(11, [{ id: "a", type: "asset", position: { x: 0, y: 0 }, data: { kind: "image", status: "ready" } }]));
    const again = migrateDoc(doc);
    expect(again.nodes[0]).toBe(doc.nodes[0]);
  });
});

describe("migrations: v12 declares the status standard's fields (stamp-only)", () => {
  const v11 = (): CanvasDoc => ({
    schemaVersion: 11,
    id: "c-v11",
    name: "v11",
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [
      { id: "a1", type: "asset", position: { x: 0, y: 0 }, data: { path: "C:/a.mp4", name: "a.mp4", kind: "video", status: "ready" } },
      { id: "g1", type: "genVideo", position: { x: 400, y: 0 }, data: { genId: "gen1", status: "failed", error: "boom", seq: 1 } },
      { id: "t1", type: "py.transcribe", position: { x: 800, y: 0 }, data: { status: "done", progressNote: "12 words · en" } },
    ],
    edges: [],
    updatedAt: 5,
  });

  it("a v11 doc gains no lastRun / needsProbe / unreadable — and keeps its old words (the rewrite is a later version)", () => {
    const out = migrateDoc(v11());
    expect(out.schemaVersion).toBe(12);
    for (const n of out.nodes) {
      const d = n.data as Record<string, unknown>;
      expect(d).not.toHaveProperty("lastRun");
      expect(d).not.toHaveProperty("needsProbe");
      expect(d).not.toHaveProperty("unreadable");
    }
    expect(out.nodes.map((n) => (n.data as { status?: string }).status)).toEqual(["ready", "failed", "done"]);
    expect((out.nodes[1].data as { error?: string }).error).toBe("boom");
  });

  it("a v12 lastRun (and the media facts) survive byte for byte", () => {
    const lastRun = { status: "done", at: 1700000000000, runId: "run_1", kind: "py.execute", note: "812 words · en", resultNodeId: "tx1", wrote: ["words", "@box"] };
    const doc: CanvasDoc = {
      ...v11(),
      schemaVersion: 12,
      nodes: [
        { id: "t1", type: "py.transcribe", position: { x: 0, y: 0 }, data: { lastRun } },
        { id: "a1", type: "asset", position: { x: 400, y: 0 }, data: { path: "C:/b.mp4", name: "b.mp4", kind: "video", needsProbe: true } },
        { id: "a2", type: "asset", position: { x: 800, y: 0 }, data: { path: "C:/c.mp4", name: "c.mp4", kind: "video", unreadable: true, lastRun: { status: "failed", at: 3, error: "bad file", code: "INTERNAL" } } },
      ],
    };
    const out = migrateDoc(structuredClone(doc));
    expect(out.nodes.map((n) => n.data)).toEqual(doc.nodes.map((n) => n.data));
    expect(JSON.stringify((out.nodes[0].data as { lastRun: unknown }).lastRun)).toBe(JSON.stringify(lastRun));
  });
});
