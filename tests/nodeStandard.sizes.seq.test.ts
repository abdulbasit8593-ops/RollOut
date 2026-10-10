/**
 * The sequence card on the node shell (the node standard S8 — rebuild step
 * F5), through the plugin host with the Studio plugin beside it (the card's
 * document is a Studio document):
 *
 * - `seq.sequence` declares a fixed 280 x 360 card: a bar header (Stack, the
 *   card's name, the `seq.chips` "current" chip), no status pill, a deck the
 *   bodies draw (the shell's media layer draws no picture for it), the note
 *   badge; SequenceStill / SequenceLive.
 * - Every creator ends with the derived box and handles (seq.create, seq.new,
 *   duplicate / paste, a legacy load of the old 264 x 420 and 320 x 196
 *   cards); SEQ_SIZE is gone.
 * - The card's summary is a PLUGIN FACT (`facts.ext["seq.summary"]`, one
 *   subscription for every card): it follows the Studio's edits, the current
 *   card and a deleted document; a renamed sequence renames its card.
 * - The still tier: the fanned posters as ONE `<img>` each (the card media
 *   pipeline), the lanes, the facts row — inside the DOM budget with five
 *   posters, the "current" chip and a note; no player, no input; the live
 *   tier turns the empty / gone calls into buttons.
 */
import "fake-indexeddb/auto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlowProvider, type Node, type NodeProps } from "@xyflow/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { createPluginHost } from "../src/kernel/plugins/host";
import { eventHub } from "../src/kernel/events/hub";
import { runRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { getChipsFn, getNodeType } from "../src/kernel/registry/nodeTypes";
import { portLayout, sizeFor } from "../src/kernel/registry/nodeGeometry";
import { createNode, handlesFor, rendersOnShell } from "../src/canvas/createNode";
import { nodeTypesTable, registerNodeComponent } from "../src/canvas/nodeComponents";
import { NodeShell } from "../src/canvas/shell/NodeShell";
import { copySelection, pasteGraph } from "../src/canvas/clipboard";
import { canvasStore } from "../src/state/canvasStore";
import { canvasIndex } from "../src/state/canvasIndex";
import { useProjects } from "../src/projects/projectsStore";
import { migrateDoc } from "../src/storage/migrations";
import { cardMediaOf } from "../src/media/card/cardMediaOf";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";
import * as studio from "../src/plugins/studio";
import * as sequenceNode from "../src/plugins/sequence-node";
import { NODE_SEQUENCE } from "../src/plugins/sequence-node/manifest";
import { readSeqSummary, SEQ_CHIPS_ID, SEQ_FACTS } from "../src/plugins/sequence-node/summary";
import { useSequenceNodes } from "../src/plugins/sequence-node/store";
import { resetStudioForTests } from "../src/plugins/studio/store";
import { useTimeline } from "../src/plugins/studio/timeline/store";
import type { TimelineDoc } from "../src/plugins/studio/timeline/model";
import "../src/canvas/nodeManifests";

const RAW = import.meta.glob(["/src/**/*.{ts,tsx}"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const code = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

const doc = (nodes: Node[] = [], edges: CanvasDoc["edges"] = []): CanvasDoc => ({ schemaVersion: SCHEMA_VERSION, id: "c-seq-sizes", name: "seq", projectId: "p", viewport: { x: 0, y: 0, zoom: 1 }, nodes, edges, updatedAt: 0 });
const st = () => canvasStore.getState();
const byId = (id: string) => st().nodes.find((n) => n.id === id)!;
const ofType = (t: string) => st().nodes.filter((n) => n.type === t);
const box = (n: Node) => [n.width, n.height];
const summaryOf = (id: string) => readSeqSummary(canvasIndex.current().factsById.get(id)?.ext);
const tick = () => new Promise((r) => setTimeout(r, 0));

/** The node standard's size check (copied from tests/nodeStandard.sizes.test.ts): the manifest's box, the mirrored measurement, the port layout's handles. */
function expectDerived(n: Node): void {
  const m = getNodeType(n.type)!;
  const b = sizeFor(m, n.data)!;
  expect(b, `${n.type} declares ui.size`).not.toBeNull();
  expect([n.width, n.height], `${n.id} box`).toEqual([b.w, b.h]);
  expect(n.measured, `${n.id} measured`).toEqual({ width: b.w, height: b.h });
  expect(rendersOnShell(m), `${n.type} renders on the shell`).toBe(true);
  expect(n.handles, `${n.id} handles`).toEqual(handlesFor(portLayout(m, n.data, b)));
}

const bus = createCommandBus();
registerCoreCommands(bus);
bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }), emit: (name, payload, ctx) => void eventHub.emit(name as never, payload, ctx) });
const host = createPluginHost({
  bus,
  hub: eventHub,
  runs: runRegistry,
  media: createMediaService({ poolNodes: () => canvasStore.getState().nodes as never }),
  settings: createSettingsService(),
  kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
  log: () => {},
  toast: () => {},
  blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
  nodeComponents: { register: (name, comp) => registerNodeComponent(name, comp) },
  openCanvasId: () => canvasStore.getState().id,
});

beforeAll(async () => {
  resetStudioForTests();
  host.register(studio.manifest, studio.activate, { trust: "core", origin: "bundled", enabled: true });
  host.register(sequenceNode.manifest, sequenceNode.activate, { trust: "core", origin: "bundled", enabled: true });
  await host.activateAll();
});
afterAll(async () => {
  await host.deactivate("sequence-node");
  await host.deactivate("studio");
});
beforeEach(() => {
  useProjects.setState({ activeId: "p-seq" });
  useSequenceNodes.getState().setCurrent(null);
  st().loadDoc(doc([video("v1", 0), video("v2", 300)]));
});

function propsOf(n: Node, over: Partial<NodeProps> = {}): NodeProps {
  return { id: n.id, type: n.type ?? "default", data: n.data, selected: !!n.selected, dragging: false, draggable: true, selectable: true, deletable: true, isConnectable: true, zIndex: 0, positionAbsoluteX: 0, positionAbsoluteY: 0, width: n.width, height: n.height, ...over } as NodeProps;
}
const renderCard = (n: Node, over: Partial<NodeProps> = {}) => renderToStaticMarkup(createElement(ReactFlowProvider, null, createElement(NodeShell as never, propsOf(n, over) as never)));
const elements = (html: string) => (html.match(/<[a-zA-Z]/g) ?? []).length;
/** tests/nodeStandard.budget.test.ts STILL_BUDGET (copied: importing a test file runs its tests) */
const STILL_BUDGET = 16;

function video(id: string, x: number): Node {
  return createNode("genVideo", { x, y: 0 }, { name: `Video ${id}`, status: "ready", blobKey: `genvid:${id}`, durationSec: 5, posterKey: `p:${id}`, aspect: "9:16" }, { id });
}

async function create(nodeIds: string[]): Promise<{ nodeId: string; sequenceId: string }> {
  const r = await bus.dispatch("seq.create", { nodeIds });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return (r as { value: { nodeId: string; sequenceId: string } }).value;
}
const docOf = (id: string) => useTimeline.getState().docs.find((d) => d.id === id)!;
const setDocs = (fn: (docs: TimelineDoc[]) => TimelineDoc[]) => useTimeline.setState((s) => ({ docs: fn(s.docs) }));

describe("the sequence card declares its card", () => {
  it("fixed 280x360, a bar header with the Stack icon and the chips function, no pill, a deck the bodies draw, the note badge, still + live bodies", () => {
    const m = getNodeType(NODE_SEQUENCE)!;
    expect(m.ui.size).toEqual({ mode: "fixed", w: 280, h: 360 });
    expect(m.ui.header).toEqual({ variant: "bar", icon: "Stack", title: "displayName", chipsFn: SEQ_CHIPS_ID });
    expect(m.ui.status).toEqual({ pill: "none" });
    expect(m.ui.media).toEqual({ picture: "deck", hover: "none" });
    expect(m.ui.badges).toBeUndefined(); // nothing attaches to a card
    expect([m.ui.component, m.ui.still]).toEqual(["SequenceLive", "SequenceStill"]);
    expect(getChipsFn(SEQ_CHIPS_ID)).toBeDefined();
    expect(nodeTypesTable()[NODE_SEQUENCE]).toBe(NodeShell);
    // a deck is no card-media picture: the shell's media layer stays out, the bodies draw the posters
    expect(cardMediaOf({ id: "s", type: NODE_SEQUENCE, data: { sequenceId: "x", posterKey: "p:x" } })).toMatchObject({ picture: "deck", pictureKey: null, clip: null, hover: "none", wave: false });
  });

  it("seq.create and seq.new make the declared card (its id, its name, its document), selected", async () => {
    const a = await create(["v1", "v2"]);
    const card = byId(a.nodeId);
    expectDerived(card);
    expect(box(card)).toEqual([280, 360]);
    expect(card.selected).toBe(true);
    expect(card.data).toMatchObject({ name: "Sequence 01", sequenceId: a.sequenceId });
    expect(card.data).not.toHaveProperty("status"); // S7: no constant status word
    expect(card.position.x).toBe(byId("v1").width! + 60); // right of v1 (the first video), its declared width + the gap
    const r = await bus.dispatch("seq.new", { pos: { x: 900, y: 0 }, pick: false });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const empty = byId((r as { value: { nodeId: string } }).value.nodeId);
    expectDerived(empty);
    expect(empty.data).toMatchObject({ name: "Sequence 02" });
  });

  it("duplicate, copy / paste and a legacy load (the old 264x420 and 320x196 boxes, a stored measurement) end with 280x360; data untouched", () => {
    const legacy = (id: string, size: Partial<Node>): Node => ({ id, type: NODE_SEQUENCE, position: { x: 0, y: 0 }, data: { name: id, sequenceId: `gone-${id}`, status: "ready" }, ...size });
    const nodes = [legacy("tall", { width: 264, height: 420 }), legacy("flat", { width: 320, height: 196, measured: { width: 322, height: 198 } }), legacy("bare", {})];
    const before = nodes.map((n) => n.data);
    st().loadDoc(migrateDoc(doc(nodes)));
    for (const n of ofType(NODE_SEQUENCE)) expectDerived(n);
    expect(ofType(NODE_SEQUENCE).map(box)).toEqual([[280, 360], [280, 360], [280, 360]]);
    expect(ofType(NODE_SEQUENCE).map((n) => n.data)).toEqual(before);
    st().mutate((d) => ({ nodes: d.nodes.map((n) => ({ ...n, selected: n.id === "tall" })), edges: d.edges }), { snapshot: false });
    st().duplicateSelected();
    copySelection("nodes");
    pasteGraph("selection", { x: 900, y: 900 });
    expect(ofType(NODE_SEQUENCE).length).toBeGreaterThanOrEqual(5);
    for (const n of ofType(NODE_SEQUENCE)) expectDerived(n);
    for (const n of st().serialize().nodes) expect("measured" in n || "handles" in n).toBe(false);
  });
});

describe("the card's summary is a plugin fact", () => {
  it("it follows the document: clips, posters, tracks; the current card; an edit in the Studio; a deleted document", async () => {
    const a = await create(["v1", "v2"]);
    let s = summaryOf(a.nodeId)!;
    expect(s).toMatchObject({ gone: false, clipCount: 2, current: true, name: "Sequence 01" });
    expect(s.posters.map((p) => p.posterKey)).toEqual(["p:v1", "p:v2"]);
    expect(s.tracks.some((t) => t.filled)).toBe(true);
    const b = await create(["v2"]);
    expect(summaryOf(a.nodeId)!.current).toBe(false); // the new card became current: the old one heard it
    expect(summaryOf(b.nodeId)!.current).toBe(true);
    // a Studio edit reaches the card through the ONE documents subscription
    const r = await bus.dispatch("studio.removeClip", { sequenceId: a.sequenceId, index: 0 });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    s = summaryOf(a.nodeId)!;
    expect(s.clipCount).toBe(1);
    expect(s.posters.map((p) => p.posterKey)).toEqual(["p:v2"]);
    // a transport write (the playhead) is not a document change: the facts object stays
    const facts = canvasIndex.current().factsById.get(a.nodeId);
    useTimeline.getState().setTransport({ playheadSec: 3 });
    expect(canvasIndex.current().factsById.get(a.nodeId)).toBe(facts);
    // the document deleted: the card says so
    setDocs((docs) => docs.filter((d) => d.id !== a.sequenceId));
    expect(summaryOf(a.nodeId)!.gone).toBe(true);
  });

  it("a renamed sequence renames its card (a background patch: no canvas snapshot)", async () => {
    const a = await create(["v1"]);
    const past = st().past.length;
    setDocs((docs) => docs.map((d) => (d.id === a.sequenceId ? { ...d, name: "Opening" } : d)));
    await tick();
    expect(byId(a.nodeId).data).toMatchObject({ name: "Opening" });
    expect(st().past.length).toBe(past);
    expect(renderCard(byId(a.nodeId))).toContain(">Opening<");
  });

  it("a card saved with an older name takes its sequence's name when the documents reload (every canvas open does)", async () => {
    const a = await create(["v1"]);
    // the sequence renamed while this canvas was closed: the saved card still says "Sequence 01"
    setDocs((docs) => docs.map((d) => (d.id === a.sequenceId ? { ...d, name: "Closing" } : d)));
    await tick();
    st().loadDoc(doc(st().serialize().nodes.map((n) => (n.id === a.nodeId ? { ...n, data: { ...n.data, name: "Sequence 01" } } : n)), st().serialize().edges));
    expect(byId(a.nodeId).data).toMatchObject({ name: "Sequence 01" });
    const past = st().past.length;
    setDocs((docs) => docs.map((d) => ({ ...d }))); // the reload: fresh objects, same names
    await tick();
    expect(byId(a.nodeId).data).toMatchObject({ name: "Closing" });
    expect(st().past.length).toBe(past);
  });
});

describe("the tiers", () => {
  it("the still: one <img> per fanned poster through the media pipeline, the lanes, the facts row — no player, no input, no legacy markup", async () => {
    const a = await create(["v1", "v2"]);
    const html = renderCard(byId(a.nodeId), { selected: false });
    expect(html.match(/<img[^>]*class="card-pic-img seq-deck-card"/g)).toHaveLength(2);
    expect(html).toMatch(/transform:rotate\(-?\d/);
    expect(html).toMatch(/<div class="seq-foot"[^>]*background:linear-gradient\(var\(--video\)/);
    expect(html).toContain(`0:10 · 2 clips · ${docOf(a.sequenceId).tracks.length} tracks`);
    expect(html).toContain(">current<"); // the chip, not a glow ring
    expect(html).not.toMatch(/<video|<button|<textarea|seq-node|rf-selected|media-out-handle|note-anchor|loading="lazy"/);
  });

  it("the still: five posters fit the DOM budget; the current chip (a shell piece) adds at most three", async () => {
    const ids = ["v1", "v2", "v3", "v4", "v5", "v6"];
    st().loadDoc(doc(ids.map((id, i) => video(id, i * 300))));
    const a = await create(ids);
    const note: Node = { id: "n1", type: "text", position: { x: 0, y: -300 }, data: { text: "tighten the cut" } };
    st().mutate((d) => ({ nodes: [...d.nodes.map((n) => ({ ...n, selected: false })), note], edges: [...d.edges, { id: "ne", source: "n1", sourceHandle: "note-out", target: a.nodeId, targetHandle: "note", data: { kind: "note" } } as never] }), { snapshot: false });
    expect(summaryOf(a.nodeId)!.posters).toHaveLength(5);
    const html = renderCard(byId(a.nodeId));
    expect(html.match(/<img/g)).toHaveLength(5);
    expect(html).not.toContain("ns-badge-note"); // a text label attaches to nothing: no badge
    expect(html).toContain(">current<");
    // the worst case: the header chip (1) and the note badge (2) are the shell's; the body itself is the posters + ONE foot
    expect(elements(html), html).toBeLessThanOrEqual(STILL_BUDGET + 3);
    // not current, no note: the five-poster deck is inside the budget
    useSequenceNodes.getState().setCurrent(null);
    st().mutate((d) => ({ nodes: d.nodes.filter((n) => n.id !== "n1"), edges: d.edges.filter((e) => e.id !== "ne") }), { snapshot: false });
    const plain = renderCard(byId(a.nodeId));
    expect(plain).not.toContain(">current<");
    expect(elements(plain), plain).toBeLessThanOrEqual(STILL_BUDGET);
  });

  it("an empty sequence calls for videos, a gone one for a rebuild — a label while still, a button while live; live mounts no player", async () => {
    const r = await bus.dispatch("seq.new", { pos: { x: 0, y: 600 }, pick: false });
    const id = (r as { value: { nodeId: string; sequenceId: string } }).value.nodeId;
    const seqId = (r as { value: { nodeId: string; sequenceId: string } }).value.sequenceId;
    const still = renderCard(byId(id), { selected: false });
    expect(still).toMatch(/<span class="seq-call"[^>]*>Add videos<\/span>/);
    const live = renderCard(byId(id), { selected: true });
    expect(live).toMatch(/<button class="seq-call nodrag"[^>]*>Add videos<\/button>/);
    expect(live).toContain("double-click to edit it under the canvas");
    expect(live).not.toMatch(/<video|<canvas/);
    setDocs((docs) => docs.filter((d) => d.id !== seqId));
    expect(renderCard(byId(id), { selected: false })).toContain(">Rebuild the timeline<");
    expect(renderCard(byId(id), { selected: true })).toMatch(/<button class="seq-call nodrag"[^>]*>Rebuild the timeline<\/button>/);
  });

  it("deactivating the plugin removes the facts and the chips function", async () => {
    const a = await create(["v1"]);
    expect(canvasIndex.current().factsById.get(a.nodeId)?.ext[SEQ_FACTS]).toBeDefined();
    await host.deactivate("sequence-node");
    try {
      expect(canvasIndex.current().factsById.get(a.nodeId)?.ext[SEQ_FACTS]).toBeUndefined();
      expect(getChipsFn(SEQ_CHIPS_ID)).toBeUndefined();
    } finally {
      await host.activate("sequence-node");
    }
    expect(getChipsFn(SEQ_CHIPS_ID)).toBeDefined();
  });
});

describe("the retired pieces stay gone", () => {
  it("SEQ_SIZE, the legacy card, the per-card store selectors, the fixed poster widths and their CSS are gone", () => {
    const files = Object.keys(RAW).filter((f) => f.startsWith("/src/plugins/sequence-node/"));
    expect(files.some((f) => /\/SequenceNode\.tsx$/.test(f))).toBe(false);
    expect(Object.keys(RAW).some((f) => f.endsWith("/src/canvas/nodes/noteBits.tsx"))).toBe(false);
    for (const f of Object.keys(RAW)) expect(code(RAW[f]), f).not.toMatch(/\bSEQ_SIZE\b|\bNoteAnchor\b|\bNoteBadge\b/);
    for (const f of ["/src/plugins/sequence-node/SequenceStill.tsx", "/src/plugins/sequence-node/SequenceLive.tsx"]) {
      expect(code(RAW[f]), f).not.toMatch(/useTimeline|useSequenceNodes|usePosterUrl|<img|<Handle/);
    }
    const css = Object.values(import.meta.glob("/src/styles.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>)[0];
    expect(css).not.toMatch(/\.seq-node\b|\.seq-card-poster|media-out-handle|\.note-anchor|\.note-badge/);
  });
});
