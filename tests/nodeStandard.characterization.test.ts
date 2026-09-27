/**
 * The node facts the canvas rebuild must KEEP, frozen before anything moves
 * (rebuild step P02; tests only). The node standard (one manifest-declared
 * shell per card) redraws every card, and nothing a saved canvas or an agent
 * relies on may change with it:
 *   A. every bundled node type's ports: ids, directions, data types,
 *      capacities, system / slot / predicate / resolveType, the default
 *      in-port, the category and the component the manifest names;
 *   B. the handles each legacy card component draws are exactly its
 *      manifest's ports (checked while the component still draws its own
 *      <Handle>s — the shell draws them from the manifest, which A pins);
 *   C. displayName for every kind of card;
 *   D. the handle ids the stored edges of a fixture canvas use, the canvas
 *      built through the app's own producers (canvas.connect, refEdge,
 *      resultEdge, py.insertAudioNode, placeTranscript, seq.create), how
 *      they resolve to ports, and what a load (migrateDoc) does to them;
 *   E. connectionVerdict for every source type x target type x handle.
 * A deliberate change to any of these updates this file in the same commit
 * and says why.
 */
import "fake-indexeddb/auto";
import type { Edge, Node } from "@xyflow/react";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { createPluginHost } from "../src/kernel/plugins/host";
import { eventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { resetUi } from "../src/kernel/registry/ui";
import { resetInspectorSections } from "../src/kernel/registry/inspectorSections";
import { connectionVerdict, getNodeType, listNodeTypes, portOf, targetPortOf, type NodeLike } from "../src/kernel/registry/nodeTypes";
import { canvasStore } from "../src/state/canvasStore";
import { useProjects } from "../src/projects/projectsStore";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";
import { displayName } from "../src/canvas/displayName";
import { createNode } from "../src/canvas/createNode";
import { refEdge, resultEdge } from "../src/canvas/edgeRules";
import { migrateDoc } from "../src/storage/migrations";
import * as studio from "../src/plugins/studio";
import * as sequenceNode from "../src/plugins/sequence-node";
import * as pythonModels from "../src/plugins/python-models";
import { placeTranscript } from "../src/plugins/python-models/executor";
import { resetStudioForTests } from "../src/plugins/studio/store";
import "../src/canvas/nodeManifests";

let host: ReturnType<typeof createPluginHost> | null = null;
let bus: ReturnType<typeof createCommandBus>;

beforeAll(async () => {
  resetUi();
  resetInspectorSections();
  resetStudioForTests();
  useProjects.setState({ activeId: "p-char" });
  bus = createCommandBus();
  registerCoreCommands(bus);
  bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }), emit: (name, payload, ctx) => void eventHub.emit(name as never, payload, ctx) });
  host = createPluginHost({
    bus,
    hub: eventHub,
    runs: createRunRegistry({ hub: eventHub }),
    media: createMediaService({ poolNodes: () => canvasStore.getState().nodes as never }),
    settings: createSettingsService(),
    kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
    log: () => {},
    toast: () => {},
    blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
    nodeComponents: { register: () => () => {} },
  });
  // the three bundled plugins that contribute node types (the generators are armed by tests/setup.ts, the core four by nodeManifests)
  host.register(pythonModels.manifest, pythonModels.activate, { trust: "core", origin: "bundled", enabled: true });
  host.register(studio.manifest, studio.activate, { trust: "core", origin: "bundled", enabled: true });
  host.register(sequenceNode.manifest, sequenceNode.activate, { trust: "core", origin: "bundled", enabled: true });
  await host.activateAll();
});

afterAll(async () => {
  await host?.deactivate("sequence-node");
  await host?.deactivate("studio");
  await host?.deactivate("python-models");
  host = null;
});

// ---------------------------------------------------------------------------
// A. the ports of every bundled node type

type PortRow = [id: string, direction: "in" | "out", dataType: string, capacity: 1 | "many", extra?: string];
interface TypeRow {
  category: string;
  component: string;
  defaultInPort?: string;
  ports: PortRow[];
}

/** extra = the port's system / slot / predicate / resolveType flags, space-separated */
const TYPES: Record<string, TypeRow> = {
  asset: { category: "media", component: "AssetLive", ports: [["note", "in", "annotation", "many"], ["out", "out", "asset", "many", "resolveType=kind"]] },
  genImage: { category: "results", component: "ResultLive", ports: [["note", "in", "annotation", "many"], ["in", "in", "image", 1, "system"], ["out", "out", "image", "many"]] },
  genVideo: { category: "results", component: "ResultLive", ports: [["note", "in", "annotation", "many"], ["in", "in", "video", 1, "system"], ["out", "out", "video", "many"]] },
  text: { category: "notes", component: "TextNode", ports: [["note-out", "out", "annotation", "many"]] },
  "flow.imageGen": { category: "generators", component: "GeneratorLive", ports: [["note", "in", "annotation", "many"], ["ref", "in", "image", "many"], ["out", "out", "image", "many", "system"]] },
  "flow.videoGen": {
    category: "generators",
    component: "GeneratorLive",
    defaultInPort: "ref",
    ports: [
      ["note", "in", "annotation", "many"],
      ["ref", "in", "media", "many", "predicate=flow.videoRefsAllowed"],
      ["frameFirst", "in", "image", 1, "slot=first"],
      ["frameLast", "in", "image", 1, "slot=last"],
      ["out", "out", "video", "many", "system"],
    ],
  },
  "py.audio": { category: "media", component: "PyAudioNode", defaultInPort: "in", ports: [["note", "in", "annotation", "many"], ["in", "in", "video", 1], ["out", "out", "audio", "many"]] },
  "py.transcribe": { category: "generators", component: "PyTranscribeNode", defaultInPort: "in", ports: [["note", "in", "annotation", "many"], ["in", "in", "sound", 1], ["out", "out", "transcript", "many", "system"]] },
  "py.transcript": { category: "results", component: "PyTranscriptNode", ports: [["note", "in", "annotation", "many"], ["in", "in", "transcript", 1, "system"], ["out", "out", "video", "many"]] },
  "seq.sequence": { category: "media", component: "SequenceNode", defaultInPort: "in", ports: [["note", "in", "annotation", "many"], ["in", "in", "video", "many"], ["out", "out", "sequence", "many"]] },
};

function rowOf(id: string): TypeRow {
  const m = getNodeType(id)!;
  const row: TypeRow = {
    category: m.category,
    component: String(m.ui.component),
    ports: m.ports.map((p) => {
      const extra = [
        p.system ? "system" : "",
        p.slot ? `slot=${p.slot}` : "",
        p.predicate ? `predicate=${p.predicate}` : "",
        p.resolveType ? `resolveType=${p.resolveType.fromData}` : "",
      ]
        .filter(Boolean)
        .join(" ");
      return (extra ? [p.id, p.direction, p.dataType, p.capacity, extra] : [p.id, p.direction, p.dataType, p.capacity]) as PortRow;
    }),
  };
  if (m.defaultInPort) row.defaultInPort = m.defaultInPort;
  return row;
}

describe("A. the ports of every bundled node type", () => {
  it("the bundled node types are exactly these ten", () => {
    expect(listNodeTypes().map((m) => m.id).sort()).toEqual(Object.keys(TYPES).sort());
  });

  it.each(Object.keys(TYPES))("%s: category, component, default in-port and every port (id, direction, data type, capacity, flags) in declaration order", (id) => {
    expect(rowOf(id)).toEqual(TYPES[id]);
  });

  it("every type but the text note has the note anchor 'note' (annotation in) FIRST; the text note has only 'note-out'", () => {
    for (const [id, row] of Object.entries(TYPES)) {
      if (id === "text") continue;
      expect(row.ports[0], id).toEqual(["note", "in", "annotation", "many"]);
    }
  });

  it("the retired generator ids still resolve (the v6 aliases) and never list", () => {
    expect(getNodeType("imageGen")?.id).toBe("flow.imageGen");
    expect(getNodeType("videoGen")?.id).toBe("flow.videoGen");
    expect(listNodeTypes().some((m) => m.id === "imageGen" || m.id === "videoGen")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// B. the handles the legacy card components draw

const COMPONENT_SOURCES = import.meta.glob(["/src/canvas/nodes/*.tsx", "/src/plugins/*/nodes/*.tsx", "/src/plugins/sequence-node/*.tsx"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;

function sourceOf(component: string): string | undefined {
  const hit = Object.entries(COMPONENT_SOURCES).find(([path]) => path.endsWith(`/${component}.tsx`));
  return hit?.[1];
}

/** "in:<id>" / "out:<id>" for every <Handle> (target = in, source = out) and every <NoteAnchor /> (the "note" target). */
function drawnHandles(src: string): string[] {
  const out: string[] = [];
  for (const chunk of src.split("<Handle").slice(1)) {
    const tag = chunk.slice(0, chunk.indexOf("/>"));
    const type = /\btype="(source|target)"/.exec(tag)?.[1];
    const id = /\bid="([^"]+)"/.exec(tag)?.[1];
    out.push(`${type === "source" ? "out" : type === "target" ? "in" : `?${type}`}:${id ?? "?"}`);
  }
  const anchors = src.split("<NoteAnchor").length - 1;
  for (let i = 0; i < anchors; i++) out.push("in:note");
  return out.sort();
}

const drawsOwnHandles = (src: string | undefined): src is string => !!src && (src.includes("<Handle") || src.includes("<NoteAnchor"));

describe("B. the handles each legacy card draws are its manifest's ports", () => {
  it.each(Object.keys(TYPES))("%s", (id) => {
    const src = sourceOf(TYPES[id].component);
    if (!drawsOwnHandles(src)) return; // on the shell: the ports come from the manifest (A)
    const declared = TYPES[id].ports.map(([pid, dir]) => `${dir}:${pid}`).sort();
    expect(drawnHandles(src)).toEqual(declared);
  });

  it("the placeholder for an unknown type (I20) draws every handle a stored edge may name", () => {
    const src = sourceOf("UnknownNode");
    if (!drawsOwnHandles(src)) return;
    expect(drawnHandles(src)).toEqual(["in:frameFirst", "in:frameLast", "in:in", "in:note", "in:ref", "out:out"]);
  });

  it("the video generator keeps ALL its input anchors in both modes (the other mode's are ghosts: declared in node.handles, never mounted), so an edge never loses its anchor on a mode toggle", () => {
    // F3: the generator is on the shell — its anchors are its declared handles (createNode), identical in both modes
    const frames = createNode("flow.videoGen", { x: 0, y: 0 }, { mode: "frames" });
    const ingredients = createNode("flow.videoGen", { x: 0, y: 0 }, { mode: "ingredients" });
    expect(frames.handles?.map((h) => h.id)).toEqual(["note", "ref", "frameFirst", "frameLast", "out"]);
    expect(ingredients.handles).toEqual(frames.handles);
  });
});

// ---------------------------------------------------------------------------
// C. displayName

const nodeLike = (id: string, type: string | undefined, data: Record<string, unknown>): NodeLike => ({ id, type, data });
const NAMED: NodeLike[] = [
  nodeLike("g1", "flow.imageGen", { prompt: "one two three four five six seven eight nine ten" }),
  nodeLike("g2", "flow.videoGen", { prompt: "  short   prompt here " }),
  nodeLike("g3", "flow.imageGen", { prompt: "" }),
  nodeLike("g4", "flow.videoGen", {}),
  nodeLike("g5", "imageGen", { prompt: "legacy alias" }),
  nodeLike("g6", "flow.videoGen", { name: "  My gen  ", prompt: "x" }),
  nodeLike("r1", "genImage", { genId: "g1", seq: 2 }),
  nodeLike("r2", "genVideo", { genId: "g4", seq: 1 }),
  nodeLike("r3", "genVideo", { genId: "gone", seq: 3 }),
  nodeLike("r4", "genImage", { genId: "r4", seq: 5 }),
  nodeLike("r5", "genImage", { genId: "r1" }),
  nodeLike("r6", "genVideo", { name: "Take A", genId: "g1", seq: 1 }),
  nodeLike("t1", "text", { text: "\n  \n  First line  \nsecond" }),
  nodeLike("t2", "text", { text: "   " }),
  nodeLike("t3", "text", {}),
  nodeLike("a1", "asset", { name: "clip.mp4", kind: "video" }),
  nodeLike("a2", "asset", { kind: "image" }),
  nodeLike("a3", "asset", { name: "   " }),
  nodeLike("p1", "py.audio", { name: "", sourceNodeId: "a1" }),
  nodeLike("p2", "py.transcribe", { model: "auto" }),
  nodeLike("p3", "py.transcript", { sourceNodeId: "a1" }),
  nodeLike("p4", "py.transcript", { name: "Words" }),
  nodeLike("s1", "seq.sequence", { name: "Sequence 01", sequenceId: "d" }),
  nodeLike("s2", "seq.sequence", { name: "", sequenceId: "d" }),
  nodeLike("u1", "weather.card", { name: "" }),
  nodeLike("u2", undefined, {}),
];

/** [with the canvas lookup, without one]; "~" marks derived (rendered muted) */
const NAMES: Record<string, [string, string]> = {
  g1: ["~one two three four five six seven eight\u2026", "~one two three four five six seven eight\u2026"],
  g2: ["~short prompt here", "~short prompt here"],
  g3: ["~Untitled image generator", "~Untitled image generator"],
  g4: ["~Untitled video generator", "~Untitled video generator"],
  g5: ["~legacy alias", "~legacy alias"],
  g6: ["My gen", "My gen"],
  r1: ["~one two three four five six seven eight\u2026 \u00b7 2", "~Result \u00b7 2"],
  r2: ["~Untitled video generator \u00b7 1", "~Result \u00b7 1"],
  r3: ["~Result \u00b7 3", "~Result \u00b7 3"],
  r4: ["~Result \u00b7 5", "~Result \u00b7 5"], // a card naming itself as its generator is never followed
  r5: ["~Result \u00b7 2", "~Result"], // one hop only: the parent is a result, so ITS parent is not looked up
  r6: ["Take A", "Take A"],
  t1: ["~First line", "~First line"],
  t2: ["~Untitled note", "~Untitled note"],
  t3: ["~Untitled note", "~Untitled note"],
  a1: ["clip.mp4", "clip.mp4"],
  a2: ["~Media card", "~Media card"],
  a3: ["~Media card", "~Media card"],
  p1: ["~Audio", "~Audio"],
  p2: ["~Untitled image generator", "~Untitled image generator"], // a generator whose out port is not video reads "image" (recorded, not endorsed)
  p3: ["~Result", "~Result"],
  p4: ["Words", "Words"],
  s1: ["Sequence 01", "Sequence 01"],
  s2: ["~Sequence", "~Sequence"],
  u1: ["~weather.card", "~weather.card"],
  u2: ["~u2", "~u2"],
};

describe("C. displayName", () => {
  it.each(NAMED.map((n) => n.id))("%s", (id) => {
    const byId = new Map(NAMED.map((n) => [n.id, n]));
    const show = (d: { text: string; derived: boolean }) => `${d.derived ? "~" : ""}${d.text}`;
    const node = byId.get(id)!;
    expect([show(displayName(node, (x) => byId.get(x))), show(displayName(node))]).toEqual(NAMES[id]);
  });
});

// ---------------------------------------------------------------------------
// D. the handle ids stored edges use (a fixture canvas made by the app's own producers)

const card = (id: string, type: string, data: Record<string, unknown>, x = 0, y = 0): Node => ({ id, type, position: { x, y }, width: 200, height: 200, data });
const CARDS: Node[] = [
  card("note", "text", { text: "brief" }),
  card("img", "asset", { name: "a.jpg", kind: "image", status: "ready", path: "C:/a.jpg" }, 0, 300),
  card("vid", "asset", { name: "a.mp4", kind: "video", status: "ready", path: "C:/a.mp4", durationSec: 4 }, 0, 600),
  card("igen", "flow.imageGen", { prompt: "p", model: "", aspect: "9:16", batch: 1 }, 400, 0),
  card("vgen", "flow.videoGen", { prompt: "p", mode: "frames", durationSec: 8, batch: 1 }, 400, 300),
  card("gimg", "genImage", { status: "ready", genId: "igen", batchId: "b", seq: 1, blobKey: "genimg:1" }, 800, 0),
  card("gvid", "genVideo", { status: "ready", genId: "vgen", batchId: "b", seq: 1, blobKey: "genvid:1", durationSec: 4, width: 720, height: 1280 }, 800, 300),
  card("gvid2", "genVideo", { status: "ready", genId: "vgen", batchId: "b", seq: 2, blobKey: "genvid:2", durationSec: 4 }, 800, 600),
  card("tr", "py.transcribe", { model: "auto", language: "auto", separateVocals: "auto", status: "idle" }, 1200, 300),
];

/** "<sourceType>.<sourceHandle> -> <targetType>.<targetHandle> [<kind>/<slot>]" — "-" for an absent handle or slot */
function describeStored(e: Edge, types: Map<string, string>): string {
  const d = (e.data ?? {}) as { kind?: string; slot?: string };
  return `${types.get(e.source)}.${e.sourceHandle ?? "-"} -> ${types.get(e.target)}.${e.targetHandle ?? "-"} [${d.kind ?? "-"}/${d.slot ?? "-"}]`;
}

async function buildFixtureCanvas(): Promise<CanvasDoc> {
  canvasStore.getState().loadDoc({ schemaVersion: SCHEMA_VERSION, id: "c-char", name: "char", nodes: structuredClone(CARDS), edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });
  const connect = async (source: string, target: string, targetHandle: string | null, sourceHandle: string | null = null) => {
    const r = await bus.dispatch("canvas.connect", { source, target, sourceHandle, targetHandle });
    expect(r.ok, `${source} -> ${target}@${targetHandle}: ${JSON.stringify(r)}`).toBe(true);
  };
  await connect("note", "img", "note", "note-out"); // a note drawn onto a card
  await connect("img", "igen", "ref", "out"); // a reference dragged onto the image generator's blue port (a drag names both handles)
  await connect("img", "vgen", "frameFirst", "out"); // the first-frame slot
  await connect("gimg", "vgen", "frameLast", "out"); // the last-frame slot
  await connect("gimg", "vgen", null); // an agent names no handle: no sourceHandle is stored, the target lands on the default in-port (ref)
  // the kernel's own edges: a generator's results and a system reference
  canvasStore.getState().mutate((d) => ({ nodes: d.nodes, edges: [...d.edges, resultEdge("igen", "gimg"), resultEdge("vgen", "gvid"), refEdge("gvid", "vgen")] }), { snapshot: false });
  // a video wired into the transcriber: the plugin inserts the Audio card between them (two "out" -> "in" edges)
  await connect("gvid", "tr", null, "out");
  await new Promise((r) => setTimeout(r, 20));
  // the transcriber's result card
  placeTranscript("tr", canvasStore.getState().nodes.find((n) => n.id === "gvid")!, { words: [], segments: [], language: "en", languageProb: 1, model: "base", device: "cpu" } as never);
  // a sequence card made from a video, and another video wired into it (no handle: its default in-port)
  const seq = await bus.dispatch("seq.create", { nodeIds: ["gvid"] });
  expect(seq.ok, JSON.stringify(seq)).toBe(true);
  await connect("gvid2", (seq as { value: { nodeId: string } }).value.nodeId, null); // an agent again: neither handle stored
  await connect("vid", (seq as { value: { nodeId: string } }).value.nodeId, "in", "out"); // a wire with its handle named: a separate stored shape
  await new Promise((r) => setTimeout(r, 20));
  return canvasStore.getState().serialize();
}

/** the fixture canvas's edges as saved, in creation order */
const STORED = [
  "text.note-out -> asset.note [note/-]",
  "asset.out -> flow.imageGen.ref [ref/-]",
  "asset.out -> flow.videoGen.frameFirst [ref/first]",
  "genImage.out -> flow.videoGen.frameLast [ref/last]",
  "genImage.- -> flow.videoGen.- [ref/-]",
  "flow.imageGen.out -> genImage.in [result/-]",
  "flow.videoGen.out -> genVideo.in [result/-]",
  "genVideo.out -> flow.videoGen.ref [ref/-]",
  "genVideo.out -> py.audio.in [ref/-]",
  "py.audio.out -> py.transcribe.in [ref/-]",
  "py.transcribe.out -> py.transcript.in [result/-]",
  "genVideo.- -> seq.sequence.- [ref/-]",
  "asset.out -> seq.sequence.in [ref/-]",
];

/**
 * What a LOAD does to them: nothing. migrateDoc runs on every canvas open and
 * keeps a target handle the target's manifest declares (SCHEMA_VERSION 10,
 * repairTargetHandle). Before v10 it rewrote every non-result "in" to "ref"
 * (a rule meant for the pre-v4 video generator alone), which left the Audio
 * card's, the transcriber's and the sequence card's edges on a port that does
 * not exist — the Transcribe card then read "no source" after a reload.
 */
const LOADED = STORED;

/** the three edges the pre-v10 rule damaged, as a v9 save carries them */
const DAMAGED_BY_OLD_RULE = ["genVideo.out -> py.audio.ref [ref/-]", "py.audio.out -> py.transcribe.ref [ref/-]", "asset.out -> seq.sequence.ref [ref/-]"];

describe("D. the handle ids stored edges use", () => {
  let saved: CanvasDoc;
  let types: Map<string, string>;
  beforeAll(async () => {
    saved = await buildFixtureCanvas();
    types = new Map(saved.nodes.map((n) => [n.id, String(n.type)]));
  });

  it("the fixture canvas's saved edges, as the app's producers write them", () => {
    expect(saved.edges.map((e) => describeStored(e, types))).toEqual(STORED);
    for (const e of saved.edges) expect(e.type, e.id).toBe("flow");
  });

  it("every saved edge resolves: its source handle (else the first user out port) names an out port, its target (slot, else handle, else the default in-port) an in port", () => {
    for (const e of saved.edges) {
      const label = describeStored(e, types);
      // no sourceHandle = the first out port that is not kernel-owned (connectionVerdict's rule)
      const out = e.sourceHandle ? portOf(types.get(e.source), e.sourceHandle, "out") : getNodeType(types.get(e.source))?.ports.find((p) => p.direction === "out" && !p.system);
      expect(out, label).toBeDefined();
      expect(targetPortOf(e as never, types.get(e.target)), label).toBeDefined();
    }
  });

  it("a load (migrateDoc) keeps every declared target handle — every edge still resolves to a port", () => {
    const loaded = migrateDoc(structuredClone(saved));
    expect(loaded.edges.map((e) => describeStored(e, types))).toEqual(LOADED);
    const unresolved = loaded.edges.filter((e) => !targetPortOf(e as never, types.get(e.target))).map((e) => describeStored(e, types));
    expect(unresolved).toEqual([]);
    // the ids and ends survive a load
    expect(loaded.edges.map((e) => [e.id, e.source, e.target, e.sourceHandle])).toEqual(saved.edges.map((e) => [e.id, e.source, e.target, e.sourceHandle]));
  });

  it("a v9 save the old rule damaged (a non-result 'in' rewritten to 'ref') heals on its next load: every edge goes back to its declared 'in'", () => {
    // the pre-v10 rule, applied the way every earlier load applied it
    const damaged: CanvasDoc = {
      ...structuredClone(saved),
      schemaVersion: 9,
      edges: structuredClone(saved.edges).map((e) => ({ ...e, targetHandle: e.targetHandle === "in" && (e.data as { kind?: string } | undefined)?.kind !== "result" ? "ref" : e.targetHandle })),
    };
    const unresolvedBefore = damaged.edges.filter((e) => !targetPortOf(e as never, types.get(e.target))).map((e) => describeStored(e, types));
    expect(unresolvedBefore).toEqual(DAMAGED_BY_OLD_RULE);
    const healed = migrateDoc(damaged);
    expect(healed.schemaVersion).toBe(SCHEMA_VERSION);
    expect(healed.edges.map((e) => describeStored(e, types))).toEqual(STORED);
    expect(healed.edges.filter((e) => !targetPortOf(e as never, types.get(e.target)))).toEqual([]);
    expect(migrateDoc(structuredClone(healed)).edges).toEqual(healed.edges); // idempotent
  });
});

// ---------------------------------------------------------------------------
// E. connectionVerdict

type Probe = { label: string; node: NodeLike };
const SOURCES: Probe[] = [
  { label: "text", node: nodeLike("S", "text", { text: "n" }) },
  { label: "asset:image", node: nodeLike("S", "asset", { kind: "image", status: "ready" }) },
  { label: "asset:video", node: nodeLike("S", "asset", { kind: "video", status: "ready" }) },
  { label: "asset:audio", node: nodeLike("S", "asset", { kind: "audio", status: "ready" }) },
  { label: "asset:none", node: nodeLike("S", "asset", { status: "ready" }) },
  { label: "genImage", node: nodeLike("S", "genImage", { status: "ready" }) },
  { label: "genVideo", node: nodeLike("S", "genVideo", { status: "ready" }) },
  { label: "flow.imageGen", node: nodeLike("S", "flow.imageGen", {}) },
  { label: "flow.videoGen", node: nodeLike("S", "flow.videoGen", {}) },
  { label: "py.audio", node: nodeLike("S", "py.audio", { kind: "audio", status: "ready" }) },
  { label: "py.transcribe", node: nodeLike("S", "py.transcribe", {}) },
  { label: "py.transcript", node: nodeLike("S", "py.transcript", { status: "ready" }) },
  { label: "seq.sequence", node: nodeLike("S", "seq.sequence", { status: "ready" }) },
  { label: "weather.card", node: nodeLike("S", "weather.card", {}) },
];

/** the video generator in both modes, on a model that takes video references and on one that does not (read from its catalog, never spelled) */
function targets(): Probe[] {
  const models = (getNodeType("flow.videoGen")!.models ?? []) as { id: string; capabilities: { refs?: { video?: boolean } } }[];
  const withVideo = models.find((m) => m.capabilities.refs?.video)?.id;
  const without = models.find((m) => !m.capabilities.refs?.video)?.id;
  expect(withVideo && without, "the catalog has a model with and one without video references").toBeTruthy();
  const out: Probe[] = [];
  for (const type of Object.keys(TYPES).concat("weather.card")) {
    if (type !== "flow.videoGen") {
      out.push({ label: type, node: nodeLike("T", type, {}) });
      continue;
    }
    for (const [tag, videoModel] of [["refs+video", withVideo], ["refs-video", without]] as const) {
      for (const mode of ["frames", "ingredients"]) out.push({ label: `flow.videoGen[${tag},${mode}]`, node: nodeLike("T", type, { videoModel, mode }) });
    }
  }
  return out;
}

const HANDLES: (string | null)[] = [null, "note", "ref", "frameFirst", "frameLast", "in", "out"];

/** the source handle a user drags from: the card's first out port that is not kernel-owned, else its first out port */
function sourceHandleOf(n: NodeLike): string | null {
  const m = getNodeType(n.type);
  if (!m) return "out";
  return (m.ports.find((p) => p.direction === "out" && !p.system) ?? m.ports.find((p) => p.direction === "out"))?.id ?? null;
}

function verdictLine(s: Probe, t: Probe, h: string | null): string {
  const v = connectionVerdict(s.node, t.node, h, sourceHandleOf(s.node));
  return `${s.label} -> ${t.label} @${h ?? "null"}: ${v.valid ? `ok ${v.kind} th=${v.targetHandle ?? "-"} slot=${v.slot ?? "-"}` : "no"}`;
}

describe("E. connectionVerdict", () => {
  it("every source type x target type (x the video generator's model and mode) x handle", () => {
    const lines: string[] = [];
    for (const s of SOURCES) for (const t of targets()) for (const h of HANDLES) lines.push(verdictLine(s, t, h));
    expect(lines.length).toBe(SOURCES.length * (Object.keys(TYPES).length + 1 + 3) * HANDLES.length);
    expect(lines).toMatchSnapshot();
  });

  it("the cells the node standard's ports must keep, literally", () => {
    const S = (label: string) => SOURCES.find((x) => x.label === label)!;
    const T = (label: string) => targets().find((x) => x.label === label)!;
    const cell = (s: string, t: string, h: string | null) => verdictLine(S(s), T(t), h).split(": ")[1];
    // a note docks at "note" whatever handle it was dropped on; never on another note
    expect(cell("text", "asset", null)).toBe("ok note th=note slot=-");
    expect(cell("text", "seq.sequence", "in")).toBe("ok note th=note slot=-");
    expect(cell("text", "text", "note")).toBe("no");
    // images: generator refs and frame slots; a handle-less drop keeps th=- (the stored edge has no targetHandle)
    expect(cell("asset:image", "flow.imageGen", "ref")).toBe("ok ref th=ref slot=-");
    expect(cell("asset:image", "flow.imageGen", null)).toBe("no");
    expect(cell("genImage", "flow.videoGen[refs-video,frames]", null)).toBe("ok ref th=- slot=-");
    expect(cell("genImage", "flow.videoGen[refs-video,frames]", "frameFirst")).toBe("ok ref th=frameFirst slot=first");
    expect(cell("genImage", "flow.videoGen[refs-video,ingredients]", "frameLast")).toBe("ok ref th=frameLast slot=last"); // mode-gating is the card's affordance, not a rule
    // a video ingredient only on a model that takes video references, in ingredients mode
    expect(cell("genVideo", "flow.videoGen[refs+video,ingredients]", "ref")).toBe("ok ref th=ref slot=-");
    expect(cell("genVideo", "flow.videoGen[refs+video,frames]", "ref")).toBe("no");
    expect(cell("genVideo", "flow.videoGen[refs-video,ingredients]", "ref")).toBe("no");
    // the python cards: a video into the Audio card; audio OR video into the transcriber (the sound union); never an image
    expect(cell("genVideo", "py.audio", null)).toBe("ok ref th=- slot=-");
    expect(cell("asset:video", "py.transcribe", "in")).toBe("ok ref th=in slot=-");
    expect(cell("py.audio", "py.transcribe", null)).toBe("ok ref th=- slot=-");
    expect(cell("asset:audio", "py.transcribe", "in")).toBe("ok ref th=in slot=-");
    expect(cell("asset:image", "py.transcribe", "in")).toBe("no");
    expect(cell("py.transcript", "py.audio", "in")).toBe("ok ref th=in slot=-"); // the word timeline is a video
    // the sequence card takes videos; a sequence feeds nothing today
    expect(cell("genVideo", "seq.sequence", null)).toBe("ok ref th=- slot=-");
    expect(cell("asset:audio", "seq.sequence", "in")).toBe("no");
    expect(cell("seq.sequence", "flow.videoGen[refs+video,ingredients]", "ref")).toBe("no");
    // kernel-owned ports refuse user edges both ways; unknown types refuse everything
    expect(cell("genImage", "genVideo", "in")).toBe("no");
    expect(cell("flow.imageGen", "flow.videoGen[refs-video,frames]", "frameFirst")).toBe("no");
    expect(cell("asset:image", "weather.card", "ref")).toBe("no");
    expect(cell("weather.card", "asset", "note")).toBe("no");
    // an asset without a kind has not resolved its type yet
    expect(cell("asset:none", "flow.imageGen", "ref")).toBe("no");
  });
});
