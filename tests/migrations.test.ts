import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrateDoc, repairTargetHandle, rewriteStatusWords } from "../src/storage/migrations";
import { registerNodeType, unregisterNodeType } from "../src/kernel/registry/nodeTypes";
import "../src/canvas/nodeManifests";
import { SCHEMA_VERSION, type CanvasDoc, type GenImageData } from "../src/types";
import { RETIRED_NODE_KEYS } from "../src/kernel/protocol/status";
import { ORPHAN_ERROR } from "../src/kernel/runs/nodeView";
import { AdjustSchema, defaultAdjust, mergeAdjust } from "../src/media/grade/schema";

const base = (schemaVersion: number, nodes: unknown[] = []): CanvasDoc =>
  ({ schemaVersion, id: "c", name: "c", nodes, edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 }) as unknown as CanvasDoc;

describe("migrations: schema stamping", () => {
  it("SCHEMA_VERSION is 15", () => expect(SCHEMA_VERSION).toBe(15)); // 15: a canvas drawn from a plan (derivedFrom, stamp-only); 14: text is a free label (the note arrows leave); 13: the status words leave node data (the rewriting migration); 12: the status standard's fields declared (stamp-only); 11: transient React Flow state is never saved; 10: the edge repair (a target handle names a declared port); 9 the provider media ref (stamp-only); 8 the colour grade; 7 the Inspector fields; 6 the FP1-1 rename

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
    const card = { genId: "g", batchId: "b", seq: 1, name: "clip", durationSec: 8, mediaDurationSec: 8.04, trim: { inSec: 1, outSec: 4 }, speed: 2 };
    const out = migrateDoc(
      base(7, [
        { id: "v", type: "genVideo", position: { x: 0, y: 0 }, data: card },
        { id: "g", type: "flow.videoGen", position: { x: 0, y: 0 }, data: { prompt: "p", name: "Sea" } },
      ]),
    );
    expect(out.nodes[0].data).toEqual(card);
    expect(out.nodes[1].data).toEqual({ prompt: "p", name: "Sea" });
  });

  it("a v2 doc with a cancelled card loads stamped with the current version; its word became a cancelled lastRun (v13), a ready word nothing", () => {
    const out = migrateDoc(
      base(2, [
        { id: "a", type: "genImage", position: { x: 0, y: 0 }, data: { status: "cancelled", genId: "g", batchId: "b", seq: 1 } },
        { id: "b", type: "genImage", position: { x: 0, y: 0 }, data: { status: "ready", genId: "g", batchId: "b", seq: 2 } },
      ]),
    );
    expect(out.schemaVersion).toBe(SCHEMA_VERSION);
    const d = (id: string) => out.nodes.find((n) => n.id === id)!.data as GenImageData;
    expect(d("a")).toEqual({ genId: "g", batchId: "b", seq: 1, lastRun: { status: "cancelled", at: 0 } });
    expect(d("b")).toEqual({ genId: "g", batchId: "b", seq: 2 });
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

  it("an in-flight card a closed app left (queued / generating) loads with an INTERRUPTED lastRun and no word — the old v2 rule (failed + a sentinel) is folded into v13", () => {
    const out = migrateDoc(
      base(3, [
        { id: "a", type: "genVideo", position: { x: 0, y: 0 }, data: { status: "generating", genId: "g", batchId: "b" } },
        { id: "q", type: "genImage", position: { x: 0, y: 0 }, data: { status: "queued", genId: "g", batchId: "b" } },
      ]),
    );
    for (const id of ["a", "q"]) {
      const d = out.nodes.find((n) => n.id === id)!.data as GenImageData;
      expect(d).not.toHaveProperty("status");
      expect(d.lastRun).toEqual({ status: "interrupted", at: 0, error: ORPHAN_ERROR });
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
        edge("e8", "b", "note", "note"), // a note arrow of an old save: v14 drops it
      ],
    } as unknown as CanvasDoc;
    const input = structuredClone(doc);
    const out = migrateDoc(doc);
    expect(out.schemaVersion).toBe(SCHEMA_VERSION);
    const handles = Object.fromEntries(out.edges.map((e) => [e.id, e.targetHandle]));
    expect(handles).toEqual({ e1: "in", e2: "in", e3: "ref", e4: "frameFirst", e5: "in", e6: null, e7: "ref" });
    // only targetHandle can move: every other field of every edge is byte-identical (e8, a note arrow, left in v14)
    input.edges = input.edges.filter((e) => e.id !== "e8");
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
        { id: "a", type: "asset", position: { x: 400, y: 0 }, width: 272, height: 189, data: { kind: "video", name: "clip.mp4", path: "C:/clip.mp4" } },
        { id: "w", type: "weather.card", position: { x: 0, y: 500 }, selected: false, measured: { width: 1, height: 1 }, data: { anything: true } },
      ],
      edges: [
        { id: "e1", source: "a", sourceHandle: "out", target: "w", targetHandle: "in", type: "flow", selected: true, data: { kind: "ref", deletable: true, tone: "normal" } },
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
    const doc = migrateDoc(base(11, [{ id: "a", type: "asset", position: { x: 0, y: 0 }, data: { kind: "image", path: "C:/a.png" } }]));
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
      { id: "a1", type: "asset", position: { x: 0, y: 0 }, data: { path: "C:/a.mp4", name: "a.mp4", kind: "video" } },
      { id: "g1", type: "genVideo", position: { x: 400, y: 0 }, data: { genId: "gen1", seq: 1, blobKey: "k1" } },
      { id: "t1", type: "py.transcribe", position: { x: 800, y: 0 }, data: { model: "small" } },
    ],
    edges: [],
    updatedAt: 5,
  });

  it("a v11 doc with no status word gains no lastRun / needsProbe / unreadable (v12 is stamp-only; only an old word makes v13 write one)", () => {
    const input = v11();
    const out = migrateDoc(structuredClone(input));
    expect(out.schemaVersion).toBe(SCHEMA_VERSION);
    for (const n of out.nodes) {
      const d = n.data as Record<string, unknown>;
      expect(d).not.toHaveProperty("lastRun");
      expect(d).not.toHaveProperty("needsProbe");
      expect(d).not.toHaveProperty("unreadable");
    }
    expect(out.nodes.map((n) => n.data)).toEqual(input.nodes.map((n) => n.data));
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

describe("migrations: v15 declares the derived-canvas flag (stamp-only)", () => {
  it("a v14 doc gains no derivedFrom from the migration, and a stored derivedFrom survives byte for byte", () => {
    const free = migrateDoc(base(14, [{ id: "t", type: "text", position: { x: 0, y: 0 }, data: { text: "x" } }]));
    expect(free.schemaVersion).toBe(SCHEMA_VERSION);
    expect("derivedFrom" in free).toBe(false);
    const derivedFrom = { planId: "plan_1", section: "H1", builtAt: 1_700_000_000_000 };
    const drawn = migrateDoc({ ...base(15), derivedFrom });
    expect(JSON.stringify(drawn.derivedFrom)).toBe(JSON.stringify(derivedFrom));
    expect(migrateDoc(structuredClone(drawn))).toEqual(drawn); // idempotent
  });
});

describe("migrations: v13 moves the status words out of node data (the rewriting migration, type-blind)", () => {
  const AT = 1_700_000_000_000; // the doc's updatedAt: `at` when the card kept no lastRunAt
  const n = (id: string, type: string, data: Record<string, unknown>) => ({ id, type, position: { x: 0, y: 0 }, data });
  const doc12 = (nodes: unknown[], schemaVersion: unknown = 12): CanvasDoc =>
    ({ schemaVersion, id: "c13", name: "c13", nodes, edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: AT }) as unknown as CanvasDoc;
  const gen = { genId: "g", batchId: "b", seq: 1, prompt: "p", model: "m", aspect: "1:1", name: "x" };
  const FIXTURES = () => [
    // generated results
    n("gi-queued", "genImage", { ...gen, status: "queued" }),
    n("gi-generating", "genImage", { ...gen, status: "generating", progressPct: 40 }),
    n("gv-generating", "genVideo", { ...gen, status: "generating" }),
    n("gi-failed", "genImage", { ...gen, status: "failed", error: "The quota is used up." }),
    n("gi-v2", "genImage", { ...gen, status: "failed", error: "Interrupted — the app closed while this was generating." }),
    n("gi-cancelled", "genImage", { ...gen, status: "cancelled" }),
    n("gi-ready", "genImage", { ...gen, status: "ready", blobKey: "img1" }),
    // dropped files
    n("as-processing", "asset", { kind: "video", name: "a.mp4", path: "C:/a.mp4", status: "processing" }),
    n("as-error", "asset", { kind: "video", name: "b.mp4", path: "C:/b.mp4", status: "error", error: "Could not read the file." }),
    n("as-error-bare", "asset", { kind: "image", name: "c.png", path: "C:/c.png", status: "error" }),
    n("as-ready", "asset", { kind: "image", name: "d.png", path: "C:/d.png", status: "ready", width: 10, height: 10 }),
    n("as-ready-session", "asset", { kind: "video", name: "e.mp4", path: "blob:x", ephemeral: true, status: "ready" }),
    // the transcriber (every shape the old executor wrote)
    n("tr-idle", "py.transcribe", { model: "small", status: "idle", progressPct: null, progressNote: "cancelled" }),
    n("tr-running", "py.transcribe", { model: "small", status: "running", progressPct: 12, progressNote: "separating vocals" }),
    n("tr-done", "py.transcribe", { model: "small", status: "done", progressPct: 100, progressNote: "812 words · en", lastResultNodeId: "tx1", lastRunAt: 1234 }),
    n("tr-failed", "py.transcribe", { model: "small", status: "failed", progressPct: null, progressNote: "", error: "Whisper ran out of memory." }),
    // the constant-ready writers of old builds
    n("audio", "py.audio", { sourceNodeId: "v", kind: "audio", status: "ready" }),
    n("seq", "seq.sequence", { sequenceId: "s1", status: "ready" }),
    n("transcript", "py.transcript", { sourceNodeId: "v", words: [], status: "ready" }),
    n("lib", "asset", { kind: "video", name: "f.mp4", path: "C:/f.mp4", libraryItemId: "li1", status: "ready" }),
    // a word this table does not know (a plugin's own vocabulary) — I20
    n("unknown", "weather.card", { status: "raining", progressPct: 3, error: "keep me" }),
  ];
  const out = () => migrateDoc(doc12(FIXTURES()));
  const data = (d: CanvasDoc, id: string) => d.nodes.find((x) => x.id === id)!.data as Record<string, unknown>;

  it("maps every word exactly per the table, across types", () => {
    const d = out();
    const interrupted = { status: "interrupted", at: AT, error: ORPHAN_ERROR };
    expect(data(d, "gi-queued")).toEqual({ ...gen, lastRun: interrupted });
    expect(data(d, "gi-generating")).toEqual({ ...gen, lastRun: interrupted });
    expect(data(d, "gv-generating")).toEqual({ ...gen, lastRun: interrupted });
    expect(data(d, "gi-failed")).toEqual({ ...gen, lastRun: { status: "failed", at: AT, error: "The quota is used up." } });
    expect(data(d, "gi-v2")).toEqual({ ...gen, lastRun: { status: "interrupted", at: AT, error: "Interrupted — the app closed while this was generating." } });
    expect(data(d, "gi-cancelled")).toEqual({ ...gen, lastRun: { status: "cancelled", at: AT } });
    expect(data(d, "gi-ready")).toEqual({ ...gen, blobKey: "img1" });
    expect(data(d, "as-processing")).toEqual({ kind: "video", name: "a.mp4", path: "C:/a.mp4", needsProbe: true });
    expect(data(d, "as-error")).toEqual({ kind: "video", name: "b.mp4", path: "C:/b.mp4", unreadable: true, lastRun: { status: "failed", at: AT, error: "Could not read the file." } });
    expect(data(d, "as-error-bare")).toEqual({ kind: "image", name: "c.png", path: "C:/c.png", unreadable: true, lastRun: { status: "failed", at: AT, error: "failed" } });
    expect(data(d, "as-ready")).toEqual({ kind: "image", name: "d.png", path: "C:/d.png", width: 10, height: 10 });
    expect(data(d, "as-ready-session")).toEqual({ kind: "video", name: "e.mp4", path: "blob:x", ephemeral: true });
    expect(data(d, "tr-idle")).toEqual({ model: "small" });
    expect(data(d, "tr-running")).toEqual({ model: "small", lastRun: interrupted });
    expect(data(d, "tr-done")).toEqual({ model: "small", lastRun: { status: "done", at: 1234, note: "812 words · en", resultNodeId: "tx1" } });
    expect(data(d, "tr-failed")).toEqual({ model: "small", lastRun: { status: "failed", at: AT, error: "Whisper ran out of memory." } });
    expect(data(d, "audio")).toEqual({ sourceNodeId: "v", kind: "audio" });
    expect(data(d, "seq")).toEqual({ sequenceId: "s1" });
    expect(data(d, "transcript")).toEqual({ sourceNodeId: "v", words: [] });
    expect(data(d, "lib")).toEqual({ kind: "video", name: "f.mp4", path: "C:/f.mp4", libraryItemId: "li1" });
  });

  it("afterwards NO node carries a retired key — except the unknown word's node, which is byte for byte untouched (I20)", () => {
    const input = FIXTURES();
    const d = migrateDoc(doc12(structuredClone(input)));
    for (const node of d.nodes) {
      if (node.id === "unknown") continue;
      for (const k of RETIRED_NODE_KEYS) expect(node.data, `${node.id} carries ${k}`).not.toHaveProperty(k);
    }
    const unknown = d.nodes.find((x) => x.id === "unknown")!;
    expect(JSON.stringify(unknown)).toBe(JSON.stringify(input.find((x) => x.id === "unknown")));
    // the same data object: an unknown word is never even copied
    const raw = doc12([n("u", "weather.card", { status: "raining" })]);
    expect(migrateDoc(raw).nodes[0].data).toBe(raw.nodes[0].data);
  });

  it("error text is MOVED into lastRun.error, never lost", () => {
    const input = FIXTURES();
    const d = out();
    for (const src of input) {
      const err = src.data.error;
      if (typeof err !== "string" || src.id === "unknown") continue;
      const after = data(d, src.id);
      expect(after, `${src.id}: the text left data.error`).not.toHaveProperty("error");
      expect((after.lastRun as { error?: string }).error, `${src.id}: the text is in lastRun.error`).toBe(err);
    }
  });

  it("is idempotent: migrateDoc(migrateDoc(x)) deep-equals migrateDoc(x)", () => {
    const once = out();
    expect(migrateDoc(structuredClone(once))).toEqual(once);
    // and the rewrite itself: its output carries no word, so it is returned as is
    for (const node of once.nodes) if (node.id !== "unknown") expect(rewriteStatusWords(node.data as Record<string, unknown>, 1)).toBe(node.data);
  });

  it("v14: the note arrows of an older save leave (a text label attaches to nothing); the texts and every other edge stay; a v14 doc is untouched", () => {
    const edges = [
      { id: "n1", source: "t", sourceHandle: "note-out", target: "gi", targetHandle: "note", data: { kind: "note" } },
      { id: "n2", source: "t", target: "as", data: { kind: "note" } },
      { id: "r1", source: "as", sourceHandle: "out", target: "gi", targetHandle: "ref", data: { kind: "ref" } },
    ] as unknown as CanvasDoc["edges"];
    const input = { ...doc12([n("t", "text", { text: "keep me" }), n("gi", "genImage", { ...gen }), n("as", "asset", { kind: "image", name: "a.png", path: "C:/a.png" })], 13), edges };
    const d = migrateDoc(input);
    expect(d.edges.map((e) => e.id)).toEqual(["r1"]);
    expect(data(d, "t")).toEqual({ text: "keep me" });
    expect(d.schemaVersion).toBe(SCHEMA_VERSION);
    const already = { ...doc12([n("t", "text", { text: "x" })], 14), edges: [edges[2]] };
    expect(migrateDoc(already).edges.map((e) => e.id)).toEqual(["r1"]);
  });

  it("a v13 doc's nodes are untouched byte for byte — even a word in it is a plugin's own data now", () => {
    const input = doc12(
      [
        n("gi", "genImage", { ...gen, status: "failed", error: "x" }),
        n("as", "asset", { kind: "image", name: "a.png", path: "C:/a.png", status: "processing" }),
        n("tr", "py.transcribe", { model: "small", lastRun: { status: "done", at: 1, note: "3 words · en" } }),
      ],
      13,
    );
    const before = JSON.stringify(input);
    const d = migrateDoc(input);
    expect(JSON.stringify(d.nodes)).toBe(JSON.stringify(JSON.parse(before).nodes));
    expect(d.schemaVersion).toBe(SCHEMA_VERSION);
  });

  it("the gate is the ORIGINAL version, inverted: a v12 doc (the builds between v10 and v12 still wrote words), an absent or a string schemaVersion all migrate", () => {
    for (const v of [12, 10, undefined, "12", null]) {
      const d = migrateDoc(doc12([n("gi", "genImage", { ...gen, status: "generating" })], v));
      expect(data(d, "gi"), `schemaVersion=${String(v)}`).not.toHaveProperty("status");
      expect((data(d, "gi").lastRun as { status: string }).status).toBe("interrupted");
      expect(d.schemaVersion).toBe(SCHEMA_VERSION);
    }
  });

  it("a stored lastRun is never overwritten: its empty slots take the moved text only when it ended the way the word says; a differing error stays in data", () => {
    const settled = { status: "done", at: 50, runId: "run_1", kind: "py.execute" };
    const d = migrateDoc(
      doc12([
        // an S3-S7 build: the host settled lastRun AND the executor wrote its words for the same run
        n("same", "py.transcribe", { status: "done", progressPct: 100, progressNote: "9 words · en", lastResultNodeId: "tx9", lastRunAt: 49, lastRun: settled }),
        // the word disagrees with the stored outcome: the outcome wins untouched, the retired keys go, the error text stays
        n("disagree", "py.transcribe", { status: "failed", error: "old failure", progressNote: "", lastRun: settled }),
        // the stored outcome already has the text: nothing is duplicated
        n("dup", "genImage", { ...gen, status: "failed", error: "boom", lastRun: { status: "failed", at: 7, error: "boom" } }),
        // a malformed stored lastRun (I20): never overwritten, never filled; the word still leaves
        n("odd", "genImage", { ...gen, status: "failed", error: "why", lastRun: { status: "weird" } }),
      ]),
    );
    expect(data(d, "same")).toEqual({ lastRun: { ...settled, note: "9 words · en", resultNodeId: "tx9" } });
    expect(data(d, "disagree")).toEqual({ error: "old failure", lastRun: settled });
    expect(data(d, "dup")).toEqual({ ...gen, lastRun: { status: "failed", at: 7, error: "boom" } });
    expect(data(d, "odd")).toEqual({ ...gen, error: "why", lastRun: { status: "weird" } });
  });

  it("the at of an outcome is the card's own lastRunAt, else the doc's updatedAt, else 0", () => {
    expect(rewriteStatusWords({ status: "cancelled", lastRunAt: 9 }, 5)).toEqual({ lastRun: { status: "cancelled", at: 9 } });
    expect(rewriteStatusWords({ status: "cancelled", lastRunAt: "x" }, 5)).toEqual({ lastRun: { status: "cancelled", at: 5 } });
    expect(rewriteStatusWords({ status: "cancelled" }, Number.NaN)).toEqual({ lastRun: { status: "cancelled", at: 0 } });
  });

  it("a node that carries no word keeps its very data object", () => {
    const plain = n("t", "text", { text: "hello", status: undefined });
    const d = migrateDoc(doc12([plain]));
    expect(d.nodes[0].data).toBe(plain.data);
  });
});
