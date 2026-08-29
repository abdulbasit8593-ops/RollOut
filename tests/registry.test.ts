/**
 * Phase 6 — the node-type & data-type registries (P6.2/P6.3): manifests are
 * plain JSON, predicates/resolvers are code by id, and `connectionVerdict`
 * reproduces the rulebook's cells (the characterization is the full proof).
 */
import { describe, expect, it } from "vitest";
import "../src/canvas/nodeManifests";
import { CORE_NODE_TYPES } from "../src/canvas/nodeManifests";
import { CORE_DATA_TYPES } from "../src/canvas/dataTypes";
import { compatible, getDataType, listDataTypes, registerDataType } from "../src/kernel/registry/dataTypes";
import { capacityConflicts, connectionVerdict, defaultsFor, getNodeType, listNodeTypes, minimapColorFor, portOf, registerNodeType, resolvePortType } from "../src/kernel/registry/nodeTypes";
import { NodeTypeManifestSchema, PortSpecSchema } from "../src/kernel/protocol/manifests";
import { defaultGenData } from "../src/state/canvasStore";

const N = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, data });

describe("data types (P6.2, H2)", () => {
  it("the four core types are registered; media is the union of image and video; colours are docs/minimap only", () => {
    expect(listDataTypes().map((t) => t.id).sort()).toEqual(["annotation", "image", "media", "video"]);
    expect(getDataType("media")?.accepts).toEqual(["image", "video"]);
    expect(compatible("image", "image")).toBe(true);
    expect(compatible("media", "video")).toBe(true);
    expect(compatible("image", "video")).toBe(false);
    expect(compatible("annotation", "image")).toBe(false);
    expect(compatible("image", "media")).toBe(true); // an unresolved union source is accepted by one of its members
    expect(CORE_DATA_TYPES.every((t) => t.color)).toBe(true);
  });

  it("a bad data-type manifest is refused with BAD_MANIFEST naming the field", () => {
    expect(() => registerDataType({ id: "Bad Id", name: "x" } as never)).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST" }));
  });
});

describe("node types (P6.3, H1/H3/H4/H6/H7)", () => {
  it("the six core manifests are registered, valid, and carry the note anchor / system in-port / defaults the code writes today", () => {
    expect(listNodeTypes().map((m) => m.id).sort()).toEqual(["asset", "genImage", "genVideo", "imageGen", "text", "videoGen"]);
    for (const m of CORE_NODE_TYPES) expect(NodeTypeManifestSchema.safeParse(m).success, m.id).toBe(true);
    for (const id of ["asset", "genImage", "genVideo", "imageGen", "videoGen"]) expect(portOf(id, "note", "in")).toMatchObject({ dataType: "annotation", capacity: "many" });
    expect(portOf("text", "note", "in")).toBeUndefined();
    expect(portOf("text", "note-out", "out")).toMatchObject({ dataType: "annotation" });
    expect(portOf("genImage", "in", "in")?.system).toBe(true);
    expect(portOf("genVideo", "in", "in")?.system).toBe(true);
    // a generator's out port is kernel-owned too: only resultEdge writes from it, so a generator is never a user-drawn source
    expect(portOf("imageGen", "out", "out")?.system).toBe(true);
    expect(portOf("videoGen", "out", "out")?.system).toBe(true);
    expect(portOf("asset", "out", "out")?.system).toBeUndefined();
    expect(portOf("videoGen", "frameFirst", "in")).toMatchObject({ dataType: "image", capacity: 1 });
    expect(portOf("videoGen", "ref", "in")).toMatchObject({ dataType: "media", predicate: "videoRefsAllowed" });
    expect(getNodeType("videoGen")?.defaultInPort).toBe("ref");
    expect(getNodeType("imageGen")?.defaultInPort).toBeUndefined();
    // defaults = exactly what defaultGenData wrote before Phase 6 (values unchanged until P6.3b)
    expect(defaultsFor("imageGen")).toEqual({ prompt: "", model: "nano-banana-2", aspect: "9:16", batch: 1 });
    expect(defaultsFor("videoGen")).toEqual({ prompt: "", videoModel: "omni-flash", mode: "frames", durationSec: 8, batch: 1 });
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

  it("resolvePortType reads node data for union ports; minimap colours are static or data-driven; unknown types are neutral grey", () => {
    const out = portOf("asset", "out", "out")!;
    expect(resolvePortType(out, { kind: "image" })).toBe("image");
    expect(resolvePortType(out, { kind: "video" })).toBe("video");
    expect(resolvePortType(out, {})).toBe("media");
    expect(minimapColorFor("asset", { avgColor: "#123456" })).toBe("#123456");
    expect(minimapColorFor("genVideo", {})).toBe("#4a4a55");
    expect(minimapColorFor("imageGen", {})).toBe("#a78bfa");
    expect(minimapColorFor("videoGen", {})).toBe("#2dd4bf");
    expect(minimapColorFor("text", {})).toBe("#2dd4bf");
    expect(minimapColorFor("weatherGen", { avgColor: "#fff" })).toBe("#4a4a55");
  });
});

describe("connectionVerdict — the rulebook's cells, by registry (P6.4)", () => {
  const img = N("i", "asset", { kind: "image", status: "ready" });
  const vid = N("v", "asset", { kind: "video", status: "ready" });
  const imageGen = N("ig", "imageGen", { prompt: "" });
  const omniIngredients = N("vg", "videoGen", { videoModel: "omni-flash", mode: "ingredients" });
  const omniFrames = N("vg2", "videoGen", { videoModel: "omni-flash", mode: "frames" });
  const bare = N("vg3", "videoGen", {}); // no model, no mode → the constants (veo-3-1 + frames today)
  const note = N("t", "text", { text: "hi" });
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

  it("notes: an annotation lands on any node with a note anchor, always at `note`; never on another note, itself, or nothing", () => {
    for (const t of [img, imageGen, omniFrames, result]) expect(connectionVerdict(note, t, "ref")).toMatchObject({ valid: true, kind: "note", targetHandle: "note" });
    expect(connectionVerdict(note, N("t2", "text"), "note").valid).toBe(false);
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
  });
});
