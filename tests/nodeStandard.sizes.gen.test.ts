/**
 * The generators on the node shell (the node standard S6 — rebuild step F3).
 *
 * - `flow.imageGen` / `flow.videoGen` (the gen-kit factory's manifests) declare
 *   ONE card: a fixed 480x212 box with the settings BAR along its bottom edge (every
 *   setting and the library / copy / delete icons), a bar header with no title —
 *   the large kind icon (Image / FilmSlate) and the `gen.modelChip` chips
 *   function, which says "2 running" and never the model (the bar's) —, no status pill (a generator stays re-runnable: its runs
 *   name the result cards), no badge, and the reference ports'
 *   presentation — icons, click commands, and the mode ghosts on the video
 *   kind (Refs in Ingredients mode, the two frame slots in Frames mode).
 * - The bodies are ONE GeneratorStill (the prompt clamped + the settings bar
 *   as static pills) and ONE GeneratorLive (the textarea, the actions row, the
 *   settings bar; its menus open in the shell's popover, never in the box).
 * - Every creator ends with the derived box and handles: the store's
 *   addGenNode (an alias too), canvas.addGenerator, the "+" menu's generator,
 *   the spawners, the Documents builder, duplicate / paste / the canvas JSON
 *   file, and a legacy load (the old 320 / 380 widths and a stored
 *   `measured` become 480x212; the data is untouched — widenGens is gone).
 * - A mode toggle moves no anchor: `node.handles` is the same in both modes.
 * - "2 running": a generator's in-flight runs reach its header chip through
 *   the plugin fact `gen.runs` (genRuns.ts), counted from the run registry.
 */
import "fake-indexeddb/auto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { ReactFlowProvider, type Node, type NodeProps } from "@xyflow/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getNodeType } from "../src/kernel/registry/nodeTypes";
import { portLayout, sizeFor } from "../src/kernel/registry/nodeGeometry";
import { runRegistry } from "../src/kernel/runs/runRegistry";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { createNode, handlesFor, rendersOnShell } from "../src/canvas/createNode";
import { nodeTypesTable } from "../src/canvas/nodeComponents";
import { NodeShell } from "../src/canvas/shell/NodeShell";
import { mountedPorts } from "../src/canvas/shell/Ports";
import { chipsOf } from "../src/canvas/shell/Header";
import { nodeLive } from "../src/canvas/shell/nodeLive";
import { GeneratorStill, promptLines } from "../src/canvas/nodes/GeneratorStill";
import { generatorSettings, referencesLabel } from "../src/canvas/nodes/generatorSettings";
import { spawnFrameGens, spawnIngredientGens } from "../src/canvas/spawnGens";
import { copySelection, pasteGraph } from "../src/canvas/clipboard";
import { packCanvasJson, parseCanvasJson } from "../src/canvas/canvasJson";
import { reconcileBroll, reconcileUgc } from "../src/docs/canvasBuilder";
import { newGenFromImage, newVideoFromMedia } from "../src/plugins/gen-kit/genFeature";
import { countGeneratorRuns, GEN_RUNS_FACTS, generatorRuns, noteGeneratorRun, resetGeneratorRuns, runCountLabel } from "../src/plugins/gen-kit/genRuns";
import { modelChips } from "../src/plugins/gen-kit/modelChip";
import { defaultVideoModelId, modelById, videoModelById } from "../src/plugins/gen-kit/catalog";
import { canvasStore } from "../src/state/canvasStore";
import { canvasIndex, EMPTY_FACTS } from "../src/state/canvasIndex";
import { useApp } from "../src/state/appStore";
import { useProjects } from "../src/projects/projectsStore";
import { migrateDoc } from "../src/storage/migrations";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";
import type { BodyProps } from "../src/canvas/shell/types";

const doc = (nodes: Node[] = [], edges: CanvasDoc["edges"] = []): CanvasDoc => ({ schemaVersion: SCHEMA_VERSION, id: "c-gen", name: "Gen", projectId: "p", viewport: { x: 0, y: 0, zoom: 1 }, nodes, edges, updatedAt: 0 });
const st = () => canvasStore.getState();
const byId = (id: string) => st().nodes.find((n) => n.id === id)!;
const gens = () => st().nodes.filter((n) => n.type === "flow.imageGen" || n.type === "flow.videoGen");
const box = (n: Node) => [n.width, n.height];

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

const image = (id: string, pos = { x: 0, y: 0 }): Node => createNode("asset", pos, { kind: "image", status: "ready", name: `${id}.png`, path: `C:/${id}.png`, width: 1000, height: 1000 }, { id });

const bus = createCommandBus();
registerCoreCommands(bus);

function propsOf(n: Node, over: Partial<NodeProps> = {}): NodeProps {
  return { id: n.id, type: n.type ?? "default", data: n.data, selected: !!n.selected, dragging: false, draggable: true, selectable: true, deletable: true, isConnectable: true, zIndex: 0, positionAbsoluteX: 0, positionAbsoluteY: 0, width: n.width, height: n.height, ...over } as NodeProps;
}
const renderCard = (n: Node, over: Partial<NodeProps> = {}) => renderToStaticMarkup(createElement(ReactFlowProvider, null, createElement(NodeShell as never, propsOf(n, over) as never)));

beforeEach(() => {
  runRegistry.reset();
  resetGeneratorRuns();
  useProjects.setState({ activeId: "p-gen" });
  st().loadDoc(doc());
});
afterEach(() => runRegistry.reset());

describe("the generators declare their card", () => {
  it("a fixed 480x212 box, a bar header with the large kind icon and the chips function (no title), no status pill, no badge, the shared bodies; the table routes both to the shell", () => {
    for (const [id, icon] of [["flow.imageGen", "Image"], ["flow.videoGen", "FilmSlate"]] as const) {
      const m = getNodeType(id)!;
      expect(m.ui.size).toEqual({ mode: "fixed", w: 480, h: 212 });
      expect(m.ui.header).toEqual({ variant: "bar", icon, title: "none", iconSize: "large", chipsFn: "gen.modelChip" }); // no name: the large kind icon left, "2 running" right, no model chip
      expect(m.ui.status).toEqual({ pill: "none" });
      expect(m.ui.badges).toBeUndefined(); // nothing attaches to a card
      expect([m.ui.component, m.ui.still]).toEqual(["GeneratorLive", "GeneratorStill"]);
      expect(m.ui.media).toBeUndefined();
      expect(nodeTypesTable()[id]).toBe(NodeShell);
      expect(sizeFor(m, { batch: 4, aspect: "16:9", mode: "ingredients" })).toEqual({ w: 480, h: 212 }); // nothing in the data moves it
    }
  });

  it("the reference ports: an icon (the references' stack, the start / end frame marks), a click command, and on the video kind the mode ghosts (the frame slots show filled)", () => {
    expect(getNodeType("flow.imageGen")!.ui.ports).toEqual({ ref: { icon: "Images", click: { command: "gen.addReferenceUploads", nodeParam: "genId" } } });
    expect(getNodeType("flow.videoGen")!.ui.ports).toEqual({
      ref: { icon: "Images", click: { command: "gen.addReferenceUploads", nodeParam: "genId" }, activeWhen: { field: "mode", equals: "ingredients" } },
      frameFirst: { icon: "SkipBack", click: { command: "gen.setFrameUpload", nodeParam: "genId", params: { slot: "first" } }, activeWhen: { field: "mode", equals: "frames" }, showFilled: true },
      frameLast: { icon: "SkipForward", click: { command: "gen.setFrameUpload", nodeParam: "genId", params: { slot: "last" } }, activeWhen: { field: "mode", equals: "frames" }, showFilled: true },
    });
  });

  it("a mode toggle moves no anchor: the declared handles are equal in both modes, only which ports are mounted changes", () => {
    const m = getNodeType("flow.videoGen")!;
    const frames = createNode("flow.videoGen", { x: 0, y: 0 }, { mode: "frames" });
    const ingredients = createNode("flow.videoGen", { x: 0, y: 0 }, { mode: "ingredients" });
    expect(ingredients.handles).toEqual(frames.handles);
    const mounted = (n: Node) => mountedPorts(portLayout(m, n.data, { w: 480, h: 212 })).map((p) => p.id);
    expect(mounted(frames)).toEqual(["frameFirst", "frameLast"]);
    expect(mounted(ingredients)).toEqual(["ref"]);
    // the three reference ports stacked on the left of the body (below the 28 px bar), the out on the right; no note anchor
    const at = Object.fromEntries(frames.handles!.map((h) => [h.id, [h.position, h.x, h.y]]));
    expect(at.note).toBeUndefined();
    expect(at.ref).toEqual(["left", -6, Math.round(28 + 184 / 2 - 28 - 6)]);
    expect(at.frameFirst).toEqual(["left", -6, Math.round(28 + 184 / 2 - 6)]);
    expect(at.frameLast).toEqual(["left", -6, Math.round(28 + 184 / 2 + 28 - 6)]);
    expect(at.out).toEqual(["right", 480 - 6, Math.round(28 + 184 / 2 - 6)]);
    // a mode patch through the store keeps the node's handles by identity
    st().loadDoc(doc([frames]));
    const before = byId(frames.id).handles;
    st().updateNodeData(frames.id, { mode: "ingredients" });
    expect(byId(frames.id).handles).toBe(before);
  });
});

describe("the bodies", () => {
  it("the still: the prompt clamped to the lines the prompt box holds, the settings bar as static pills with the actions sprite; at most ten elements, no input", () => {
    const n = createNode("flow.videoGen", { x: 0, y: 0 }, { prompt: "a red kite over the dunes", batch: 2, mode: "ingredients" }, { id: "v" });
    const facts = { ...EMPTY_FACTS, refs: { names: ["a", "b"], ingredientCount: 2, firstFilled: false, lastFilled: false } };
    const props = { id: "v", type: n.type!, data: n.data, manifest: getNodeType(n.type), box: { w: 480, h: 212 }, body: { x: 0, y: 28, w: 480, h: 184 }, facts, status: {} as BodyProps["status"], selected: false } as BodyProps;
    const html = renderToStaticMarkup(createElement(GeneratorStill, props));
    expect((html.match(/<[a-zA-Z]/g) ?? []).length).toBeLessThanOrEqual(10);
    expect(html).not.toMatch(/<textarea|<select|<button|<svg/); // the still's icons are ONE sprite image, never icon elements
    expect(html).toContain("a red kite over the dunes");
    expect(html).toContain(`-webkit-line-clamp:${promptLines(184)}`);
    const model = videoModelById(defaultVideoModelId()).name;
    expect(html).toContain('class="chip-info gen-still-refs">2 refs<');
    expect(html).toContain('class="gen-bar gen-bar-still"');
    expect(html).toContain(`class="gen-pill strong gen-model has-chev">${model}</span>`);
    expect(html).toContain('<span class="gen-pill">2x</span>');
    expect(html).toContain(`>${(n.data as { durationSec: number }).durationSec}s</span>`);
    expect(html).toContain(">9:16</span>");
    expect(html).toContain(">Ingredients</span>");
    expect(html).not.toContain("gen-bar-acts"); // the library / copy / delete icons are the bar's own background image (the still budget)
    expect(promptLines(184)).toBe(5);
  });

  it("the settings reading: the kind from the out port, the references line per kind and mode", () => {
    const refs = (names: number, ingredients: number, first = false, last = false) => ({ names: Array.from({ length: names }, () => "x"), ingredientCount: ingredients, firstFilled: first, lastFilled: last });
    const img = generatorSettings("image", { model: undefined });
    expect(img.modelName).toBe(modelById(undefined).name);
    expect(referencesLabel(img, refs(0, 0))).toBeNull();
    expect(referencesLabel(img, refs(1, 1))).toBe("1 ref");
    expect(referencesLabel(img, refs(3, 3))).toBe("3 refs");
    const frames = generatorSettings("video", { mode: "frames" });
    expect(referencesLabel(frames, refs(1, 0, true, false))).toBe("1✓ 2· frames");
    const ingr = generatorSettings("video", { mode: "ingredients" });
    expect(referencesLabel(ingr, refs(3, 2, true))).toBe("2 refs"); // ingredients only: a frame slot is not an ingredient
  });

  it("the live body (a selected card): the prompt box, the actions row, the settings BAR at the box's bottom edge; no menu until a popover opens", () => {
    st().loadDoc(doc([createNode("flow.videoGen", { x: 0, y: 0 }, { prompt: "dusk" }, { id: "v" })]));
    const html = renderCard(byId("v"), { selected: true });
    expect(html).toContain("ns ns-h-bar is-live");
    expect(html).toMatch(/<textarea[^>]*class="gen-prompt gen-input/);
    expect(html).toContain('class="gen-actions"');
    expect(html).toContain('class="gen-bar nodrag"');
    expect(html).toContain(">Run<");
    expect(html).toContain("Frames</button>");
    const bar = html.indexOf('class="gen-bar nodrag"');
    expect(html.indexOf('class="gen-bar-acts"')).toBeGreaterThan(bar); // the actions sit at the bar's right, after every setting…
    expect(html.indexOf('title="Copy prompt"')).toBeGreaterThan(html.indexOf('class="gen-bar-acts"'));
    expect(html.indexOf('class="pill-btn icon danger"')).toBeGreaterThan(html.indexOf('title="Copy prompt"'));
    expect(html.indexOf('title="Copy prompt"')).toBeGreaterThan(html.indexOf('class="gen-actions"')); // …and no longer in the actions row
    expect(html.indexOf('class="gen-actions"')).toBeLessThan(bar);
    expect(html).not.toMatch(/model-picker|mini-menu|mention-list|gen-float|node-float-head/); // menus live in the popover, never in the box
    expect(html).toMatch(/data-handleid="frameFirst"[^>]*>.*?class="port-ico"/); // the start-frame mark on a live card (an icon, never a "1")
    expect(html).not.toContain("port-cap");
  });

  it("the still card: no title, the large kind icon, NO model chip in the header (the model is the bar's), the still body with the settings bar as pills; within the DOM budget", () => {
    st().loadDoc(doc([createNode("flow.imageGen", { x: 0, y: 0 }, { prompt: "one two three four five six seven eight nine" }, { id: "g" })]));
    const html = renderCard(byId("g"));
    expect(html).toContain("ns ns-h-bar");
    expect(html).not.toContain("is-live");
    expect(html).toMatch(/class="ns-head ns-head-bar no-title"/);
    expect(html).not.toContain("ns-title"); // a generator has no name
    expect(html).toMatch(/class="ns-head-icon is-large"/); // the large kind icon in the corner
    expect(html).not.toMatch(/data-tone="model"|ns-chip-tile/); // no model chip in the header (the owner's call): the model is the bar's
    expect(html).toContain(`class="gen-pill strong gen-model has-chev">${modelById(undefined).name}</span>`);
    expect(html).toContain("gen-bar gen-bar-still");
    expect(html).not.toMatch(/<textarea|status-pill/);
    expect((html.match(/<[a-zA-Z]/g) ?? []).length).toBeLessThanOrEqual(16);
  });

  it("a prompt focus request (the + menu's new generator) makes that card live as edited", () => {
    const t = nodeLive();
    useApp.getState().setFocusPrompt("fresh-gen");
    expect(t.get("fresh-gen")).toEqual({ live: true, cause: "edit" });
    useApp.getState().setFocusPrompt(null);
    t.update("fresh-gen", { editing: false });
  });
});

describe("every generator creator derives the card's geometry", () => {
  it("the store's addGenNode (a canonical id and a v6 alias) and canvas.addGenerator: 480x212, the manifest's defaults, one undo step each", async () => {
    const past = st().past.length;
    const a = st().addGenNode("flow.imageGen", { x: 0, y: 0 });
    const b = st().addGenNode("videoGen", { x: 600, y: 0 });
    const r = await bus.dispatch("canvas.addGenerator", { kind: "flow.videoGen", pos: { x: 0, y: 600 } });
    expect(r.ok).toBe(true);
    const c = (r as { value: { nodeId: string } }).value.nodeId;
    for (const id of [a, b, c]) {
      expectDerived(byId(id));
      expect(box(byId(id))).toEqual([480, 212]);
    }
    expect(byId(b).type).toBe("flow.videoGen");
    expect(byId(b).id).toMatch(/^videoGen/);
    expect(byId(a).data).toEqual(getNodeType("flow.imageGen")!.defaults);
    expect(st().past.length).toBe(past + 3);
  });

  it("the + menu's generators sit right of their source, centred on it; the prompt box is asked for the focus", () => {
    st().loadDoc(doc([image("pic", { x: 100, y: 100 })]));
    newGenFromImage("pic");
    const [g] = gens();
    expectDerived(g);
    expect(g.position.y).toBe(100 + 189 / 2 - 212 / 2);
    expect(useApp.getState().focusPromptId).toBe(g.id);
    expect(st().edges.some((e) => e.source === "pic" && e.target === g.id)).toBe(true);
    useApp.getState().setFocusPrompt(null);
    newVideoFromMedia("pic");
    for (const n of gens()) expectDerived(n);
  });

  it("the spawners (frames, ingredients one / each)", () => {
    st().loadDoc(doc([image("i1"), image("i2", { x: 0, y: 400 })]));
    spawnFrameGens(["i1", "i2"], "first");
    spawnIngredientGens(["i1", "i2"], "flow.videoGen", "one");
    spawnIngredientGens(["i1", "i2"], "flow.imageGen", "each");
    expect(gens()).toHaveLength(5);
    for (const n of gens()) expectDerived(n);
    expect(gens().filter((n) => (n.data as { mode?: string }).mode === "ingredients")).toHaveLength(1);
  });

  it("the Documents builder: a script line's video generator and a b-roll mark's image generator", () => {
    const ugc = reconcileUgc([], [{ lineId: "l1", label: "H1-L1", lineText: "Hello.", prompt: "a hello", durationSec: 8, videoModel: defaultVideoModelId() as never }]);
    const broll = reconcileBroll([], [{ kind: "gen", markId: "m1", prompt: "a street" } as never]);
    const made = [...ugc.nodes, ...broll.nodes];
    expect(made).toHaveLength(2);
    for (const n of made) expectDerived(n);
    expect(ugc.nodes[0].data).toMatchObject({ prompt: "a hello", mode: "frames", lineId: "l1" });
    expect(broll.nodes[0].data).toMatchObject({ prompt: "a street", markId: "m1", aspect: "9:16" });
  });

  it("duplicate, copy / paste and the canvas JSON file carry the derived box; measured / handles never travel", () => {
    st().loadDoc(doc([{ ...createNode("flow.videoGen", { x: 0, y: 0 }, {}, { id: "d" }), selected: true }]));
    st().duplicateSelected();
    expect(gens()).toHaveLength(2);
    for (const n of gens()) expectDerived(n);
    copySelection("nodes");
    pasteGraph("selection", { x: 900, y: 900 });
    for (const n of gens()) expectDerived(n);
    const saved = st().serialize();
    for (const n of saved.nodes) expect("measured" in n || "handles" in n).toBe(false);
    st().loadDoc(migrateDoc(parseCanvasJson(packCanvasJson(saved)).canvas));
    for (const n of gens()) expectDerived(n);
  });

  it("a legacy load: the old 320 / 380 widths, a stored measurement and a missing size all become 480x212; the data is untouched (the old widening migration is gone)", () => {
    const legacy = (id: string, type: string, size: Partial<Node>): Node => ({ id, type, position: { x: 0, y: 0 }, data: { prompt: id, batch: 1 }, ...size });
    const nodes = [
      legacy("i320", "flow.imageGen", { width: 320 }),
      legacy("v380", "flow.videoGen", { width: 380, measured: { width: 480, height: 300 } }),
      legacy("v480", "flow.videoGen", { width: 480, height: 290 }),
      legacy("old", "imageGen", {}),
    ];
    const migrated = migrateDoc({ ...doc(nodes), schemaVersion: 5 }); // a pre-v6 save: the old id is renamed too
    expect(migrated.nodes.map((n) => n.width)).toEqual([320, 380, 480, undefined]); // migrateDoc no longer touches a size
    st().loadDoc(migrated);
    for (const n of gens()) expectDerived(n);
    expect(gens().map(box)).toEqual([[480, 212], [480, 212], [480, 212], [480, 212]]);
    for (const n of nodes) expect(byId(n.id).data).toEqual(n.data);
  });
});

describe("\"2 running\": a generator's in-flight runs, from the run registry", () => {
  it("countGeneratorRuns and runCountLabel are pure", () => {
    const owners = new Map([["r1", "g"], ["r2", "g"], ["r3", "h"], ["r4", "g"]]);
    const status: Record<string, string> = { r1: "running", r2: "queued", r3: "done", r4: "running" };
    expect(Object.fromEntries(countGeneratorRuns(owners, (id) => status[id]))).toEqual({ g: { running: 2, queued: 1 } });
    expect(runCountLabel({ running: 2, queued: 1 })).toBe("2 running · 1 queued");
    expect(runCountLabel({ running: 0, queued: 1 })).toBe("1 queued");
    expect(runCountLabel({ running: 0, queued: 0 })).toBeNull();
    expect(runCountLabel(undefined)).toBeNull();
  });

  it("a run the Run notes reaches its generator's facts and header chip, and leaves when it settles; a generator is never the run's node", () => {
    const gen = createNode("flow.imageGen", { x: 0, y: 0 }, {}, { id: "g" });
    st().loadDoc(doc([gen, { id: "r", type: "genImage", position: { x: 500, y: 0 }, data: { genId: "g", status: "queued" } }]));
    const run = runRegistry.createRun({ kind: "gen.image", label: "test", nodeIds: ["r"], canvasId: "c-gen" });
    noteGeneratorRun(run.runId, "g");
    expect(generatorRuns("g")).toEqual({ running: 0, queued: 1 });
    expect(canvasIndex.current().factsById.get("g")!.ext[GEN_RUNS_FACTS]).toEqual({ running: 0, queued: 1 });
    runRegistry.transition(run.runId, "running");
    const ext = canvasIndex.current().factsById.get("g")!.ext;
    expect(ext[GEN_RUNS_FACTS]).toEqual({ running: 1, queued: 0 });
    const labels = chipsOf(getNodeType("flow.imageGen")!, byId("g"), ext).map((c) => c.label);
    expect(labels).toEqual(["1 running"]); // the count alone: a generator's header carries no model chip
    expect(runRegistry.activeForNode("g")).toBeUndefined(); // Run stays clickable: the generator has no run of its own
    runRegistry.transition(run.runId, "done");
    expect(generatorRuns("g")).toEqual({ running: 0, queued: 0 });
    expect(canvasIndex.current().factsById.get("g")!.ext[GEN_RUNS_FACTS]).toBeUndefined();
    expect(modelChips(byId("g"), canvasIndex.current().factsById.get("g")!.ext)).toEqual([]);
  });
});

describe("grep: the retired generator size writers", () => {
  const SRC = import.meta.glob("../src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  const code = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

  it("GEN_W / GEN_H / widenGens and the old generator components are gone from src/", () => {
    const hits = Object.entries(SRC).filter(([, t]) => /\bGEN_W\b|\bGEN_H\b|\bwidenGens\b|\bImageGenNode\b|\bVideoGenNode\b/.test(code(t))).map(([p]) => p);
    expect(hits).toEqual([]);
  });

  it("every generator creator goes through createNode and writes no box of its own", () => {
    for (const f of ["../src/state/canvasStore.ts", "../src/canvas/spawnGens.ts", "../src/docs/canvasBuilder.ts"]) {
      const c = code(SRC[f]);
      expect(c, f).toMatch(/createNode\(/);
      expect(c, f).not.toMatch(/width:\s*380\b|width:\s*480\b/);
    }
    expect(code(readFileSync("src/storage/migrations.ts", "utf8"))).not.toMatch(/n\.width\s*=/);
  });

  it("the generator bodies: no window listener, no re-measure, no menu inside the box", () => {
    const live = code(readFileSync("src/canvas/nodes/GeneratorLive.tsx", "utf8"));
    expect(live).not.toMatch(/addEventListener|useUpdateNodeInternals|<Handle/);
    expect(live).toMatch(/popover\.open\(/);
  });
});
