/**
 * Phase 6 — the node-type & data-type registries (P6.2/P6.3): manifests are
 * plain JSON, predicates/resolvers are code by id, and `connectionVerdict`
 * reproduces the rulebook's cells (the characterization is the full proof).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/canvas/nodeManifests";
import { CORE_NODE_TYPES } from "../src/canvas/nodeManifests";
import { CORE_DATA_TYPES } from "../src/canvas/dataTypes";
import { compatible, getDataType, listDataTypes, registerDataType } from "../src/kernel/registry/dataTypes";
import { capacityConflicts, connectionVerdict, defaultsFor, describeNodeTypes, getNodeType, listNodeTypes, minimapColorFor, portOf, registerConnectionPredicate, registerNodeType, resolveNodeTypeId, resolvePortType, targetPortOf, unregisterNodeType } from "../src/kernel/registry/nodeTypes";
import { isValidConnection } from "../src/canvas/edgeRules";
import { NodeTypeManifestSchema, PortSpecSchema } from "../src/kernel/protocol/manifests";
import { defaultGenData } from "../src/state/canvasStore";
import { defaultVideoModelId } from "../src/plugins/gen-kit/catalog";
import { RETIRED_NODE_KEYS, RUN_OWNED_KEYS } from "../src/kernel/protocol/status";
import { hasExecutor } from "../src/kernel/registry/executors";
import { armBundledNodeTypes, type ArmedBundle } from "./fixtures/bundledNodeTypes";

const N = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, data });

describe("data types (P6.2, H2)", () => {
  it("the six core types are registered; media is the union of image and video, asset adds audio (2026-09-17); colours are docs/minimap only", () => {
    expect(listDataTypes().map((t) => t.id).sort()).toEqual(["annotation", "asset", "audio", "image", "media", "video"]);
    expect(getDataType("media")?.accepts).toEqual(["image", "video"]);
    expect(getDataType("asset")?.accepts).toEqual(["image", "video", "audio"]);
    expect(compatible("audio", "media")).toBe(false); // sound never enters a generator's reference port
    expect(compatible("image", "image")).toBe(true);
    expect(compatible("media", "video")).toBe(true);
    expect(compatible("image", "video")).toBe(false);
    expect(compatible("annotation", "image")).toBe(false);
    expect(compatible("image", "media")).toBe(false); // an unresolved union SOURCE never enters a concrete port (review round)
    expect(CORE_DATA_TYPES.every((t) => t.color)).toBe(true);
  });

  it("a bad data-type manifest is refused with BAD_MANIFEST naming the field; the same manifest twice is a no-op, a different one for a taken id is refused unless replace", () => {
    expect(() => registerDataType({ id: "Bad Id", name: "x" } as never)).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST" }));
    expect(() => registerDataType(CORE_DATA_TYPES[0])).not.toThrow(); // HMR re-evaluation
    expect(() => registerDataType({ id: "image", name: "Hijacked" })).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST" }));
    expect(getDataType("image")?.name).toBe(CORE_DATA_TYPES[0].name);
    registerDataType({ ...CORE_DATA_TYPES[0], description: "replaced on purpose" }, { replace: true });
    expect(getDataType("image")?.description).toBe("replaced on purpose");
    registerDataType(CORE_DATA_TYPES[0], { replace: true }); // restore
  });
});

describe("node types (P6.3, H1/H3/H4/H6/H7)", () => {
  it("the six manifests are registered (4 core + the provider's 2 flow.* generators), valid, and carry the note anchor / system in-port / defaults the code writes today", () => {
    expect(listNodeTypes().map((m) => m.id).sort()).toEqual(["asset", "flow.imageGen", "flow.videoGen", "genImage", "genVideo", "text"]);
    for (const m of CORE_NODE_TYPES) expect(NodeTypeManifestSchema.safeParse(m).success, m.id).toBe(true);
    for (const id of ["asset", "genImage", "genVideo", "imageGen", "videoGen"]) expect(portOf(id, "note", "in")).toBeUndefined(); // a text label attaches to nothing
    expect(getNodeType("text")?.ports).toEqual([]);
    expect(portOf("genImage", "in", "in")?.system).toBe(true);
    expect(portOf("genVideo", "in", "in")?.system).toBe(true);
    // a generator's out port is kernel-owned too: only resultEdge writes from it, so a generator is never a user-drawn source
    expect(portOf("imageGen", "out", "out")?.system).toBe(true);
    expect(portOf("videoGen", "out", "out")?.system).toBe(true);
    expect(portOf("asset", "out", "out")?.system).toBeUndefined();
    expect(portOf("videoGen", "frameFirst", "in")).toMatchObject({ dataType: "image", capacity: 1 });
    expect(portOf("videoGen", "ref", "in")).toMatchObject({ dataType: "media", predicate: "flow.videoRefsAllowed" }); // namespaced by the factory (review N7)
    expect(getNodeType("videoGen")?.defaultInPort).toBe("ref");
    expect(getNodeType("imageGen")?.defaultInPort).toBeUndefined();
    // defaults = exactly what defaultGenData wrote before Phase 6 (values unchanged until P6.3b)
    expect(defaultsFor("imageGen")).toEqual({ prompt: "", model: "nano-banana-2", aspect: "9:16", batch: 1 });
    expect(defaultsFor("videoGen")).toEqual({ prompt: "", videoModel: defaultVideoModelId(), mode: "frames", durationSec: 8, batch: 1 }); // one default (P6.3b)
    expect(defaultGenData("videoGen")).toEqual(defaultsFor("videoGen"));
    expect(defaultsFor("imageGen")).not.toBe(defaultsFor("imageGen")); // a fresh copy every time
    expect(() => defaultsFor("nope")).toThrowError(expect.objectContaining({ code: "NOT_FOUND" }));
  });

  it("port ids may be kebab (note-out) but not spaces; predicate/resolveType are ids, never functions", () => {
    expect(PortSpecSchema.safeParse({ id: "note-out", dataType: "annotation", direction: "out", capacity: "many", label: "x" }).success).toBe(true);
    expect(PortSpecSchema.safeParse({ id: "Bad Id", dataType: "annotation", direction: "out", capacity: "many", label: "x" }).success).toBe(false);
    expect(PortSpecSchema.safeParse({ id: "ref", dataType: "media", direction: "in", capacity: "many", label: "x", predicate: () => true }).success).toBe(false);
    expect(PortSpecSchema.safeParse({ id: "out", dataType: "media", direction: "out", capacity: "many", label: "x", resolveType: { fromData: "kind" } }).success).toBe(true);
    expect(() => registerNodeType({ ...CORE_NODE_TYPES[0], ports: [{ id: "x", dataType: "image", direction: "in", capacity: 2 }] } as never)).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST" }));
  });

  it("a manifest must refer to things that exist: unknown data type, a defaultInPort that names no in-port, a port id declared twice (review round)", () => {
    const base = { ...getNodeType("flow.imageGen")!, id: "zzBad" };
    const err = (m: unknown) => {
      try { registerNodeType(m as never); return null; } catch (e) { return e as { code: string; detail?: string }; }
    };
    expect(err({ ...base, ports: [{ id: "ref", dataType: "imgae", direction: "in", capacity: "many", label: "x" }] })).toMatchObject({ code: "BAD_MANIFEST", detail: expect.stringContaining("imgae") });
    expect(err({ ...base, defaultInPort: "nope" })).toMatchObject({ code: "BAD_MANIFEST", detail: expect.stringContaining("defaultInPort") });
    expect(err({ ...base, ports: [...base.ports, { id: "ref", dataType: "image", direction: "in", capacity: 1, label: "again" }] })).toMatchObject({ code: "BAD_MANIFEST", detail: expect.stringContaining("twice") });
    expect(getNodeType("zzBad")).toBeUndefined();
  });

  it("re-registration: the same manifest is a no-op, a different one for a taken id is refused unless replace — a plugin cannot hijack asset", () => {
    const asset = CORE_NODE_TYPES.find((m) => m.id === "asset")!;
    expect(() => registerNodeType(asset)).not.toThrow();
    expect(() => registerNodeType({ ...asset, name: "Hijacked" })).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST" }));
    expect(getNodeType("asset")?.name).toBe(asset.name);
    registerNodeType({ ...asset, name: "Replaced on purpose" }, { replace: true });
    expect(getNodeType("asset")?.name).toBe("Replaced on purpose");
    registerNodeType(asset, { replace: true }); // restore
    expect(listNodeTypes()).toHaveLength(6);
  });

  it("frame slots name their slot in the manifest (no hard-coded handle ids in the kernel)", () => {
    expect(portOf("videoGen", "frameFirst", "in")?.slot).toBe("first");
    expect(portOf("videoGen", "frameLast", "in")?.slot).toBe("last");
    expect(portOf("videoGen", "ref", "in")?.slot).toBeUndefined();
  });

  it("resolvePortType reads node data for union ports; minimap colours are static or data-driven; unknown types are neutral grey", () => {
    const out = portOf("asset", "out", "out")!;
    expect(resolvePortType(out, { kind: "image" })).toBe("image");
    expect(resolvePortType(out, { kind: "video" })).toBe("video");
    expect(resolvePortType(out, {})).toBe("asset");
    expect(resolvePortType(out, { kind: "annotation" })).toBe("asset"); // only the union's own members count
    expect(resolvePortType(out, { kind: "audio" })).toBe("audio"); // 2026-09-17: a sound file is an asset too
    expect(minimapColorFor("asset", { avgColor: "#123456" })).toBe("#123456");
    expect(minimapColorFor("genVideo", {})).toBe("#4a4a4a");
    expect(minimapColorFor("imageGen", {})).toBe("#a78bfa");
    expect(minimapColorFor("videoGen", {})).toBe("#2dd4bf");
    expect(minimapColorFor("text", {})).toBe("#8a8a8a");
    expect(minimapColorFor("weatherGen", { avgColor: "#fff" })).toBe("#4a4a4a");
  });
});

describe("connectionVerdict — the rulebook's cells, by registry (P6.4)", () => {
  const img = N("i", "asset", { kind: "image", status: "ready" });
  const vid = N("v", "asset", { kind: "video", status: "ready" });
  const imageGen = N("ig", "imageGen", { prompt: "" });
  const omniIngredients = N("vg", "videoGen", { videoModel: "omni-flash", mode: "ingredients" });
  const omniFrames = N("vg2", "videoGen", { videoModel: "omni-flash", mode: "frames" });
  const bare = N("vg3", "videoGen", {}); // no model, no mode → the constants (veo-3-1 + frames today)
  // the annotation rules stay in the kernel for installed plugins: a test type with a note-out port stands in for the old sticky note
  beforeAll(() => {
    registerNodeType({ id: "zzNote", name: "Note", category: "notes", ports: [{ id: "note-out", dataType: "annotation", direction: "out", capacity: "many", label: "Attach" }], defaults: {}, agent: { description: "a test note" }, ui: { component: "ZzNote", minimapColor: "#000000" } });
  registerNodeType({ id: "zzNoted", name: "Noted", category: "media", ports: [{ id: "note", dataType: "annotation", direction: "in", capacity: "many", label: "Note" }, { id: "ref", dataType: "image", direction: "in", capacity: "many", label: "Ref" }, { id: "out", dataType: "image", direction: "out", capacity: "many", label: "Out" }], defaults: {}, agent: { description: "a test card with a note anchor" }, ui: { component: "ZzNoted", minimapColor: "#000000" } });
  });
  afterAll(() => {
    unregisterNodeType("zzNote");
    unregisterNodeType("zzNoted");
  });
  const note = N("t", "zzNote", { text: "hi" });
  const noted = N("nd", "zzNoted", {});
  const result = N("r", "genImage", { status: "ready" });

  it("media into generators", () => {
    expect(connectionVerdict(img, imageGen, "ref")).toMatchObject({ valid: true, kind: "ref", targetHandle: "ref", slot: undefined });
    expect(connectionVerdict(img, imageGen, null).valid).toBe(false); // imageGen has no default port: a handle is required
    expect(connectionVerdict(vid, imageGen, "ref").valid).toBe(false); // image only
    expect(connectionVerdict(img, omniFrames, null)).toMatchObject({ valid: true, targetHandle: undefined }); // videoGen defaults to ref; the edge keeps the missing handle
    expect(connectionVerdict(img, omniFrames, "frameFirst")).toMatchObject({ valid: true, slot: "first" });
    expect(connectionVerdict(vid, omniFrames, "frameLast").valid).toBe(false); // frames take images
    expect(connectionVerdict(vid, omniIngredients, "ref").valid).toBe(true); // the predicate: Omni + Ingredients
    expect(connectionVerdict(vid, omniFrames, "ref").valid).toBe(false);
    expect(connectionVerdict(vid, bare, "ref").valid).toBe(false); // the fallback constants say no (veo-3-1)
    expect(connectionVerdict(img, omniFrames, "ref").valid).toBe(true); // mode-gating is a UI affordance, not a rule
    expect(connectionVerdict(img, omniIngredients, "frameFirst").valid).toBe(true);
    expect(connectionVerdict(img, omniFrames, "in").valid).toBe(false);
    expect(connectionVerdict(img, omniFrames, "note").valid).toBe(false);
    expect(connectionVerdict(img, omniFrames, "out").valid).toBe(false);
  });

  it("system ports, results, self, missing, unknown", () => {
    expect(connectionVerdict(img, result, "in")).toMatchObject({ valid: false, reason: expect.stringContaining("kernel-owned") });
    expect(connectionVerdict(imageGen, result, "in").valid).toBe(false);
    expect(connectionVerdict(imageGen, N("ig2", "imageGen"), "ref")).toMatchObject({ valid: false, reason: expect.stringContaining("no output port") }); // generator → generator: never (no user-facing out port)
    expect(connectionVerdict(imageGen, omniFrames, "ref", "out")).toMatchObject({ valid: false, reason: expect.stringContaining("kernel-owned") }); // naming the system out port does not unlock it
    expect(connectionVerdict(img, img, "ref").valid).toBe(false);
    expect(connectionVerdict(undefined, imageGen, "ref").valid).toBe(false);
    expect(connectionVerdict(img, undefined, "ref").valid).toBe(false);
    expect(connectionVerdict(N("w", "weatherGen"), imageGen, "ref")).toMatchObject({ valid: false, reason: expect.stringContaining("unknown source") });
  });

  it("an unresolved or foreign data.kind is never a source (the old isImageSource said no; so does the registry) — review round", () => {
    for (const data of [{}, { kind: "" }, { kind: "audio" }, { kind: "annotation" }, { kind: "media" }, { kind: 7 }]) {
      const a = N("a", "asset", data as Record<string, unknown>);
      expect(connectionVerdict(a, imageGen, "ref").valid, JSON.stringify(data)).toBe(false);
      expect(connectionVerdict(a, omniIngredients, "ref").valid, JSON.stringify(data)).toBe(false); // even into the media port
      expect(connectionVerdict(a, omniFrames, "frameFirst").valid, JSON.stringify(data)).toBe(false);
      expect(connectionVerdict(a, img, "note").kind, JSON.stringify(data)).toBeNull(); // kind: "annotation" does not make a note
    }
    expect(connectionVerdict(N("a", "asset", {}), omniIngredients, "ref").reason).toContain("set data.kind");
  });

  it("a named sourceHandle must be a real out port; omitted = the default out port (review round)", () => {
    expect(connectionVerdict(img, imageGen, "ref", "out").valid).toBe(true);
    expect(connectionVerdict(img, imageGen, "ref", null).valid).toBe(true);
    expect(connectionVerdict(img, imageGen, "ref", "bogus")).toMatchObject({ valid: false, reason: expect.stringContaining("no output \"bogus\"") });
    expect(connectionVerdict(img, imageGen, "ref", "note").valid).toBe(false); // an in-port is not an out port
    expect(connectionVerdict(note, noted, "note", "out").valid).toBe(false); // a note has note-out, not out
    expect(isValidConnection({ source: "i", target: "ig", sourceHandle: "bogus", targetHandle: "ref" }, [img, imageGen] as never)).toBe(false);
  });

  it("a plugin node type goes through the same door: registered, wired, capacity-1 without a slot, described (review round)", () => {
    registerConnectionPredicate("zzAlways", () => true);
    registerNodeType({
      id: "zzWeather",
      name: "Weather",
      category: "generators",
      defaultInPort: "single",
      ports: [
        { id: "note", dataType: "annotation", direction: "in", capacity: "many", label: "Note" },
        { id: "sky", dataType: "image", direction: "in", capacity: 1, label: "Sky", predicate: "zzAlways" },
        { id: "single", dataType: "image", direction: "in", capacity: 1, label: "Single (default)" },
        { id: "a", dataType: "image", direction: "in", capacity: "many", label: "A" },
        { id: "b", dataType: "image", direction: "in", capacity: "many", label: "B" },
        { id: "out", dataType: "image", direction: "out", capacity: "many", label: "Out" },
      ],
      defaults: { city: "Lahore" },
      agent: { description: "Draws a weather card." },
      ui: { component: "WeatherNode", minimapColor: "#123456" },
    });
    const w = N("w", "zzWeather", {});
    expect(connectionVerdict(img, w, "sky")).toMatchObject({ valid: true, kind: "ref", targetHandle: "sky", slot: undefined });
    expect(connectionVerdict(vid, w, "sky").valid).toBe(false);
    expect(connectionVerdict(note, w, "sky")).toMatchObject({ valid: true, kind: "note", targetHandle: "note" });
    expect(isValidConnection({ source: "i", target: "w", sourceHandle: "out", targetHandle: "sky" }, [img, w] as never)).toBe(true);
    expect(connectionVerdict(w, imageGen, "ref").valid).toBe(true); // its out port is not kernel-owned: a weather card can feed an image generator
    expect(minimapColorFor("zzWeather", {})).toBe("#123456");
    const E = (id: string, source: string, targetHandle: string | undefined, data: Record<string, unknown> = { kind: "ref" }) => ({ id, source, target: "w", targetHandle, data });
    // capacity-1 without a slot keys on the port; a handle-less edge lands on the default port and agrees with an explicit one
    expect(capacityConflicts(E("n", "x", "sky"), [E("p", "y", "sky"), E("q", "y", "a")], "zzWeather").evict.map((e) => e.id)).toEqual(["p"]);
    expect(capacityConflicts(E("n", "x", undefined), [E("p", "y", "single")], "zzWeather").evict.map((e) => e.id)).toEqual(["p"]);
    expect(capacityConflicts(E("n", "x", "single"), [E("p", "y", undefined)], "zzWeather").evict.map((e) => e.id)).toEqual(["p"]);
    // two different many-ports are NOT duplicates of each other; the same port is
    expect(capacityConflicts(E("n", "y", "b"), [E("p", "y", "a")], "zzWeather").duplicate).toBe(false);
    expect(capacityConflicts(E("n", "y", "a"), [E("p", "y", "a")], "zzWeather").duplicate).toBe(true);
    expect(targetPortOf(E("n", "y", undefined), "zzWeather")?.id).toBe("single");
    const card = describeNodeTypes("weather").nodeTypes[0];
    expect(card.ports.map((p) => p.id)).toEqual(["note", "sky", "single", "a", "b", "out"]);
    expect(card.ports.find((p) => p.id === "sky")).toMatchObject({ predicate: "zzAlways", capacity: 1 });
    expect(card.ports.find((p) => p.id === "sky")).not.toHaveProperty("slot");
  });

  it("notes: an annotation lands on any node with a note anchor, always at `note`; never on another note, itself, or nothing", () => {
    expect(connectionVerdict(note, noted, "ref")).toMatchObject({ valid: true, kind: "note", targetHandle: "note" });
    for (const t of [img, imageGen, omniFrames, result]) expect(connectionVerdict(note, t, "ref").valid, t.id).toBe(false); // no bundled card takes a note any more
    expect(connectionVerdict(note, N("t2", "zzNote"), "note").valid).toBe(false);
    expect(connectionVerdict(note, note, "note").valid).toBe(false);
    expect(connectionVerdict(note, undefined, "note").valid).toBe(false);
  });
});

describe("capacityConflicts (P6.6, H8)", () => {
  const E = (id: string, source: string, target: string, data: Record<string, unknown>, targetHandle?: string) => ({ id, source, target, targetHandle, data });
  it("duplicate = the four-field match; evict = the previous occupant of a capacity-1 target port", () => {
    const edges = [E("e1", "a", "vg", { kind: "ref", slot: "first" }, "frameFirst"), E("e2", "b", "vg", { kind: "ref" }, "ref"), E("e3", "n", "vg", { kind: "note" }, "note")];
    expect(capacityConflicts(E("x", "a", "vg", { kind: "ref", slot: "first" }, "frameFirst"), edges, "videoGen")).toEqual({ duplicate: true, evict: [edges[0]] });
    expect(capacityConflicts(E("x", "c", "vg", { kind: "ref", slot: "first" }, "frameFirst"), edges, "videoGen")).toEqual({ duplicate: false, evict: [edges[0]] });
    expect(capacityConflicts(E("x", "c", "vg", { kind: "ref", slot: "last" }, "frameLast"), edges, "videoGen")).toEqual({ duplicate: false, evict: [] });
    expect(capacityConflicts(E("x", "c", "vg", { kind: "ref" }, "ref"), edges, "videoGen")).toEqual({ duplicate: false, evict: [] }); // many
    expect(capacityConflicts(E("x", "b", "vg", { kind: "ref" }, "ref"), edges, "videoGen").duplicate).toBe(true);
    expect(capacityConflicts(E("x", "n", "vg", { kind: "note" }, "note"), edges, "videoGen").duplicate).toBe(true);
    expect(capacityConflicts(E("x", "c", "vg", { kind: "ref" }), edges, "videoGen").evict).toEqual([]); // handle-less → the default port (many)
    // a slot names the port even when the handle disagrees or is missing (review round: slot wins)
    expect(capacityConflicts(E("x", "c", "vg", { kind: "ref", slot: "first" }), edges, "videoGen").evict).toEqual([edges[0]]);
    expect(capacityConflicts(E("x", "c", "vg", { kind: "ref", slot: "first" }, "ref"), edges, "videoGen").evict).toEqual([edges[0]]);
    // duplicate is keyed on the resolved port: a handle-less ref and an explicit ref from the same source are the same edge
    expect(capacityConflicts(E("x", "b", "vg", { kind: "ref" }), edges, "videoGen").duplicate).toBe(true);
    // an unknown target type: nothing to evict, duplicate still computed on raw handle + slot
    expect(capacityConflicts(E("x", "a", "vg", { kind: "ref", slot: "first" }, "frameFirst"), edges, "nope")).toEqual({ duplicate: true, evict: [] });
  });
});

describe("namespaced ids + aliases (FP1-1: the one-version rename bridge)", () => {
  // a namespaced clone of the image generator, registered under a retired-id alias
  const base = getNodeType("flow.imageGen")!;
  const namespaced = { ...base, id: "zztest.imageGen", name: "Namespaced test generator" };

  it("a dotted id registers and answers everywhere; an alias resolves to it WITHOUT appearing in listings", () => {
    registerNodeType(namespaced, { aliases: ["zzOldImageGen"] });
    try {
      // canonical answers
      expect(getNodeType("zztest.imageGen")?.name).toBe("Namespaced test generator");
      expect(defaultsFor("zztest.imageGen")).toEqual(defaultsFor("imageGen"));
      // the alias answers identically through EVERY registry door
      expect(getNodeType("zzOldImageGen")?.id).toBe("zztest.imageGen");
      expect(resolveNodeTypeId("zzOldImageGen")).toBe("zztest.imageGen");
      expect(resolveNodeTypeId("asset")).toBe("asset"); // non-aliases pass through
      expect(defaultsFor("zzOldImageGen")).toEqual(defaultsFor("imageGen"));
      expect(portOf("zzOldImageGen", "ref", "in")?.dataType).toBe(portOf("imageGen", "ref", "in")?.dataType);
      // connectionVerdict via the alias = via the canonical id (an old doc's edges stay legal)
      const asset = N("a", "asset", { kind: "image" });
      const viaAlias = connectionVerdict(asset, N("g", "zzOldImageGen"), "ref");
      const viaCanonical = connectionVerdict(asset, N("g", "zztest.imageGen"), "ref");
      expect(viaAlias.valid).toBe(true);
      expect(viaAlias).toEqual(viaCanonical);
      // invisible to listings and agents — only canonical ids are ever described
      expect(listNodeTypes().some((m) => m.id === "zzOldImageGen")).toBe(false);
      expect(describeNodeTypes().nodeTypes.some((c) => c.id === "zzOldImageGen")).toBe(false);
      expect(describeNodeTypes().nodeTypes.some((c) => c.id === "zztest.imageGen")).toBe(true);
    } finally {
      unregisterNodeType("zztest.imageGen");
    }
    // unregistering the type drops its aliases too
    expect(getNodeType("zzOldImageGen")).toBeUndefined();
    expect(resolveNodeTypeId("zzOldImageGen")).toBe("zzOldImageGen");
  });

  it("alias collisions are terminal: a live id can never be an alias, and two types cannot claim the same old id", () => {
    registerNodeType(namespaced, { aliases: ["zzOldImageGen"] });
    try {
      // an alias that names a REGISTERED type is refused
      expect(() => registerNodeType({ ...base, id: "zztest.other" }, { aliases: ["asset"] })).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST" }));
      expect(getNodeType("zztest.other")).toBeUndefined(); // nothing half-registered
      // a second type claiming the same alias is refused
      expect(() => registerNodeType({ ...base, id: "zztest.other" }, { aliases: ["zzOldImageGen"] })).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST" }));
      // re-registering the SAME manifest with the same alias stays a no-op (HMR)
      expect(() => registerNodeType(namespaced, { aliases: ["zzOldImageGen"] })).not.toThrow();
    } finally {
      unregisterNodeType("zztest.other");
      unregisterNodeType("zztest.imageGen");
    }
  });

  it("two dots, a trailing dot, or an uppercase namespace are refused by the protocol", () => {
    for (const bad of ["flow.image.gen", "flow.", ".imageGen", "Flow.imageGen", "flow.ImageGen"]) {
      expect(NodeTypeManifestSchema.safeParse({ ...base, id: bad }).success, bad).toBe(false);
    }
    expect(NodeTypeManifestSchema.safeParse({ ...base, id: "flow.imageGen" }).success).toBe(true);
  });
});

describe("manifest defaults never speak status (the node status standard, S8)", () => {
  const manifest = (defaults: Record<string, unknown>) => ({
    id: "s8.defaults",
    name: "Defaults",
    category: "test",
    ports: [],
    defaults,
    agent: { description: "a type whose defaults are under test" },
    ui: { component: "S8Defaults" },
  });

  it("a manifest whose defaults hold a run-owned key (lastRun / needsProbe / unreadable) or a retired key (status, progressPct, ...) is refused BAD_MANIFEST, naming the key and the fix", () => {
    for (const key of [...RUN_OWNED_KEYS, ...RETIRED_NODE_KEYS]) {
      const value = key === "lastRun" ? { status: "done", at: 1 } : key === "status" ? "ready" : true;
      let err: unknown;
      try {
        registerNodeType(manifest({ prompt: "", [key]: value }) as never);
      } catch (e) {
        err = e;
      }
      expect(err, key).toMatchObject({ code: "BAD_MANIFEST" });
      expect(String((err as { detail?: string }).detail), key).toContain(`defaults.${key}`);
      expect(getNodeType("s8.defaults"), `${key}: nothing was registered`).toBeUndefined();
    }
    // the same manifest without them registers
    registerNodeType(manifest({ prompt: "" }) as never);
    expect(getNodeType("s8.defaults")).toBeDefined();
    unregisterNodeType("s8.defaults");
  });

  it("the schema itself refuses them (an installed plugin's manifest is parsed by the same schema)", () => {
    expect(NodeTypeManifestSchema.safeParse(manifest({ status: "idle" })).success).toBe(false);
    expect(NodeTypeManifestSchema.safeParse(manifest({ needsProbe: true })).success).toBe(false);
    expect(NodeTypeManifestSchema.safeParse(manifest({ statusText: "fine: not a retired key" })).success).toBe(true);
  });
});

describe("every bundled node type that runs or ingests declares its status (S8)", () => {
  let bundle: ArmedBundle;
  beforeAll(async () => {
    bundle = await armBundledNodeTypes();
  });
  afterAll(async () => {
    await bundle.disarm();
  });

  it("a type with an executor, every result card (the generation batch) and the dropped-file card (the ingest probe) declares ui.status with a pill; no bundled default speaks status", () => {
    // the cards a run NAMES without an executor: the dropped file (ingest.probe) and the generated results (the batch's nodeIds);
    // a mirroring card (the Audio card, a word timeline, a sequence card) runs nothing, so its pill may be none
    const RUN_NAMED = new Set(["asset", "genImage", "genVideo"]);
    const runnable = bundle.manifests.filter((m) => hasExecutor(m.id) || RUN_NAMED.has(m.id));
    expect(runnable.map((m) => m.id)).toEqual(expect.arrayContaining(["asset", "genImage", "genVideo", "py.transcribe"])); // the gate sees the real runners
    for (const m of runnable) {
      expect(m.ui.status, `${m.id}: ui.status`).toBeDefined();
      expect(m.ui.status?.pill, `${m.id}: a runnable card shows its run`).not.toBe("none");
    }
    const forbidden = new Set<string>([...RUN_OWNED_KEYS, ...RETIRED_NODE_KEYS]);
    for (const m of bundle.manifests) expect(Object.keys(m.defaults).filter((k) => forbidden.has(k)), m.id).toEqual([]);
  });
});
