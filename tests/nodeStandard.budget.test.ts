/**
 * The node shell's DOM budget and markup (the node standard, S3 part 2 —
 * rebuild step N3). A culled canvas mounts every visible card at once, so a
 * STILL card must stay small: at most STILL_BUDGET elements per card
 * (renderToStaticMarkup of the whole shell), whatever its manifest declares.
 *
 * The budget is proven on three test manifests shaped like the families that
 * move next (a media card with every badge and a tag, a tool card with a
 * still body and chips, a generator with ghost frame slots and a chips
 * function), on the bundled text note with its arrows out, and it
 * automatically covers every bundled type the moment its manifest declares
 * ui.size + ui.header.
 *
 * It also pins the shell's markup rules: ports inline from portLayout with the
 * two port classes; a ghost or a system port mounted only while an edge uses it;
 * the ring is CSS (no selection class); a still card renders no live body;
 * a placeholder (I20) takes its ports from its stored edges.
 */
import "fake-indexeddb/auto";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlowProvider, type Edge, type Node, type NodeProps } from "@xyflow/react";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { NodeTypeManifest } from "../src/kernel/protocol/manifests";
import { NOTE_IN } from "../src/kernel/protocol/nodeUi";
import { listNodeTypes, registerChipsFn, registerNodeType, unregisterChipsFn, unregisterNodeType } from "../src/kernel/registry/nodeTypes";
import { portLayout, portLayoutForHandles, sizeFor } from "../src/kernel/registry/nodeGeometry";
import { createNode, rendersOnShell } from "../src/canvas/createNode";
import { registerNodeComponent } from "../src/canvas/nodeComponents";
import { NodeShell, shellBox } from "../src/canvas/shell/NodeShell";
import { StillRows, StillText } from "../src/canvas/shell/stillBodies";
import { mountedPorts, portColor } from "../src/canvas/shell/Ports";
import { chipsOf, chipText } from "../src/canvas/shell/Header";
import { popoverPlacement } from "../src/canvas/shell/NodePopover";
import { legacyFramed } from "../src/canvas/shell/LegacyFrame";
import { armCanvasRoot, canvasLod } from "../src/canvas/shell/lod";
import { canvasStore } from "../src/state/canvasStore";
import { canvasIndex } from "../src/state/canvasIndex";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";
import type { BodyProps } from "../src/canvas/shell/types";

/** the still-tier DOM budget per card (the decision's risk 1: a culled full-screen pane mounts ~2.5x more cards) */
export const STILL_BUDGET = 16;

const base = (id: string, ui: NodeTypeManifest["ui"], ports: NodeTypeManifest["ports"], defaults: Record<string, unknown> = {}, category = "test"): NodeTypeManifest => ({
  id,
  name: id,
  category,
  ports,
  defaults,
  agent: { description: `the ${id} shell test card` },
  ui,
});

const MEDIA = base(
  "shelltest.media",
  {
    component: "ShellTestLive",
    size: { mode: "buckets", ratio: { fromData: ["width", "height"], fallback: 0.5625 }, buckets: [{ minRatio: 0, w: 172, h: 330 }, { minRatio: 1, w: 272, h: 189 }] },
    header: { variant: "overlay", chips: [{ id: "duration", fromData: "durationSec", format: "duration" }] },
    status: { pill: "problems", plate: true },
    media: { picture: "poster", hover: "video" },
    badges: ["note", "stack", "like", "pick", "fullscreen"],
    tags: [{ id: "generated", label: "generated" }],
  },
  [NOTE_IN, { id: "out", dataType: "video", direction: "out", capacity: "many", label: "Output" }],
  {},
  "media",
);

const TOOL = base(
  "shelltest.tool",
  {
    component: "ShellTestLive",
    still: "ShellToolStill",
    size: { mode: "fixed", w: 300, h: 220 },
    header: { variant: "bar", icon: "Microphone", chips: [{ id: "engine", label: "Whisper" }, { id: "lang", fromData: "language", format: "upper" }] },
    status: { pill: "always", verb: "Transcribing" },
    badges: ["note"],
  },
  [NOTE_IN, { id: "in", dataType: "media", direction: "in", capacity: 1, label: "Audio or video" }, { id: "out", dataType: "image", direction: "out", capacity: "many", label: "Result", system: true }],
  { language: "en" },
);

const GEN = base(
  "shelltest.gen",
  {
    component: "ShellTestLive",
    still: "ShellGenStill",
    size: { mode: "fixed", w: 440, h: 212 },
    header: { variant: "bar", icon: "Image", chipsFn: "shelltest.chips" },
    status: { pill: "none" },
    badges: ["note"],
    ports: {
      ref: { caption: "Refs", activeWhen: { field: "mode", equals: "ingredients" } },
      frameFirst: { caption: "1", activeWhen: { field: "mode", equals: "frames" }, showFilled: true },
      frameLast: { caption: "2", activeWhen: { field: "mode", equals: "frames" }, showFilled: true },
    },
  },
  [
    NOTE_IN,
    { id: "ref", dataType: "media", direction: "in", capacity: "many", label: "References" },
    { id: "frameFirst", dataType: "image", direction: "in", capacity: 1, label: "First frame" },
    { id: "frameLast", dataType: "image", direction: "in", capacity: 1, label: "Last frame" },
    { id: "out", dataType: "image", direction: "out", capacity: "many", label: "Results", system: true },
  ],
  { prompt: "a quiet street at night", mode: "frames" },
  "generators",
);

const LEGACY = base("shelltest.legacy", { component: "ShellLegacyBody" }, [NOTE_IN, { id: "out", dataType: "image", direction: "out", capacity: "many", label: "Output" }]);

function ShellToolStill(p: BodyProps) {
  return createElement(StillRows, { rows: [["Model", String(p.data.model ?? "small")], ["Language", String(p.data.language ?? "auto")]] });
}
/** a lean still: two elements (the prompt, one settings line) — a still body spends the budget the shell leaves it */
function ShellGenStill(p: BodyProps) {
  return createElement(Fragment, null, createElement(StillText, { text: String(p.data.prompt ?? ""), lines: 4, className: "gen-still" }), createElement("span", null, "x2 · model · 16:9"));
}
function ShellTestLive() {
  return createElement("textarea", { defaultValue: "live" });
}
function ShellLegacyBody() {
  return createElement("div", { className: "legacy-body" }, "a plugin card");
}

const disposers: (() => void)[] = [];
beforeAll(() => {
  registerChipsFn("shelltest.chips", () => [{ id: "model", label: "Model A" }, { id: "count", label: "2 running", tone: "accent" }]);
  for (const m of [MEDIA, TOOL, GEN, LEGACY]) registerNodeType(m, { replace: true });
  disposers.push(registerNodeComponent("ShellToolStill", ShellToolStill), registerNodeComponent("ShellGenStill", ShellGenStill), registerNodeComponent("ShellTestLive", ShellTestLive), registerNodeComponent("ShellLegacyBody", ShellLegacyBody));
});
afterAll(() => {
  for (const off of disposers) off();
  for (const m of [MEDIA, TOOL, GEN, LEGACY]) unregisterNodeType(m.id);
  unregisterChipsFn("shelltest.chips");
});

const doc = (nodes: Node[], edges: Edge[] = []): CanvasDoc => ({ schemaVersion: SCHEMA_VERSION, id: "c-budget", name: "Budget", projectId: "p", viewport: { x: 0, y: 0, zoom: 1 }, nodes, edges, updatedAt: 0 });

function propsOf(n: Node, over: Partial<NodeProps> = {}): NodeProps {
  return {
    id: n.id,
    type: n.type ?? "default",
    data: n.data,
    selected: !!n.selected,
    dragging: false,
    draggable: true,
    selectable: true,
    deletable: true,
    isConnectable: true,
    zIndex: 0,
    positionAbsoluteX: n.position.x,
    positionAbsoluteY: n.position.y,
    width: n.width,
    height: n.height,
    ...over,
  } as NodeProps;
}

const renderCard = (component: unknown, n: Node, over: Partial<NodeProps> = {}) =>
  renderToStaticMarkup(createElement(ReactFlowProvider, null, createElement(component as never, propsOf(n, over) as never)));
const elements = (html: string) => (html.match(/<[a-zA-Z]/g) ?? []).length;

/** a worst-case canvas: every card carries a note, the media cards form a pile, liked and picked */
function worstCase(): { nodes: Node[]; edges: Edge[] } {
  const note = createNodeSafe("text", { x: 0, y: 0 }, { text: "remember the rain" }, "note1");
  const gen = createNode("shelltest.gen", { x: 400, y: 0 }, {}, { id: "gen1" });
  const tool = createNode("shelltest.tool", { x: 0, y: 400 }, {}, { id: "tool1" });
  const mediaA = { ...createNode("shelltest.media", { x: 0, y: 800 }, { width: 1920, height: 1080, durationSec: 83, posterKey: "poster:a", blobKey: "blob:a", avgColor: "#224466", liked: true, picked: true, stacked: true, status: "ready" }, { id: "mediaA" }), zIndex: 5 };
  const mediaB = { ...createNode("shelltest.media", { x: 20, y: 820 }, { width: 1920, height: 1080, stacked: true, status: "ready" }, { id: "mediaB" }), zIndex: 1 };
  const nodes = [note, gen, tool, mediaA, mediaB];
  const edges: Edge[] = [
    ...["gen1", "tool1", "mediaA"].map((t) => ({ id: `n-${t}`, source: "note1", sourceHandle: "note-out", target: t, targetHandle: "note", data: { kind: "note" } })),
    { id: "r1", source: "mediaA", sourceHandle: "out", target: "gen1", targetHandle: "frameFirst", data: { kind: "ref", slot: "first" } },
    { id: "r2", source: "mediaB", sourceHandle: "out", target: "gen1", targetHandle: "frameLast", data: { kind: "ref", slot: "last" } },
    { id: "t1", source: "mediaA", sourceHandle: "out", target: "tool1", targetHandle: "in" },
  ];
  return { nodes, edges };
}

function createNodeSafe(type: string, pos: { x: number; y: number }, data: Record<string, unknown>, id: string): Node {
  return { id, type, position: pos, data };
}

describe("the still tier's DOM budget", () => {
  it(`every still card on the shell is at most ${STILL_BUDGET} elements — the three family shapes at their worst`, () => {
    const { nodes, edges } = worstCase();
    canvasStore.getState().loadDoc(doc(nodes, edges));
    expect(canvasIndex.current().factsById.get("mediaA")?.notes).toEqual(["remember the rain"]);
    for (const id of ["note1", "gen1", "tool1", "mediaA", "mediaB"]) {
      const n = canvasStore.getState().nodes.find((x) => x.id === id)!;
      const html = renderCard(NodeShell, n);
      const count = elements(html);
      expect(count, `${id}: ${html}`).toBeLessThanOrEqual(STILL_BUDGET);
      expect(html).not.toContain("<textarea"); // a still card never mounts its live body
    }
  });

  it("every BUNDLED type on the shell stays in budget with its manifest's defaults (covers each family as it moves)", () => {
    const onShell = listNodeTypes().filter((m) => rendersOnShell(m) && !m.id.startsWith("shelltest."));
    for (const m of onShell) {
      const n = createNode(m.id, { x: 0, y: 0 }, {}, { id: `b-${m.id}` });
      canvasStore.getState().loadDoc(doc([n]));
      const html = renderCard(NodeShell, canvasStore.getState().nodes[0]);
      expect(elements(html), `${m.id}: ${html}`).toBeLessThanOrEqual(STILL_BUDGET);
    }
  });
});

describe("the shell's markup", () => {
  it("ports sit inline where portLayout puts them, with the two port classes; a ghost is never mounted, a system port only while connected", () => {
    const { nodes, edges } = worstCase();
    canvasStore.getState().loadDoc(doc(nodes, edges));
    const gen = canvasStore.getState().nodes.find((x) => x.id === "gen1")!;
    const html = renderCard(NodeShell, gen);
    const places = portLayout(GEN, gen.data, { w: 440, h: 212 });
    for (const p of mountedPorts(places, canvasIndex.current().factsById.get("gen1")!.handlesUsed)) {
      expect(html).toContain(`data-handleid="${p.id}"`);
      expect(html).toMatch(new RegExp(`data-handleid="${p.id}"[^>]*class="[^"]*\\bport-${p.direction}\\b`));
      expect(html).toContain(`left:${p.x}px;top:${p.y}px`);
    }
    expect(html).not.toContain('data-handleid="ref"'); // mode = frames: the ref port is a ghost (declared, not mounted)
    expect(html).not.toContain('data-handleid="out"'); // a system port with no edge
    expect(html).toMatch(/data-handleid="frameFirst"[^>]*class="[^"]*is-filled/); // a filled slot
    expect(html).not.toMatch(/rf-selected|react-flow__handle-(?!left|right|top)/);
    const tool = canvasStore.getState().nodes.find((x) => x.id === "tool1")!;
    expect(renderCard(NodeShell, tool)).toMatch(/data-handleid="in"[^>]*class="[^"]*is-connected/);
  });

  it("the header: the icon, the title, declarative chips and the chips function; the bar sits in the box; a still body renders", () => {
    const { nodes, edges } = worstCase();
    canvasStore.getState().loadDoc(doc(nodes, edges));
    const gen = canvasStore.getState().nodes.find((x) => x.id === "gen1")!;
    const html = renderCard(NodeShell, gen);
    expect(html).toContain("ns-head ns-head-bar");
    expect(html).toContain("<svg"); // the header icon
    expect(html).toContain("a quiet street at night"); // displayName: the prompt's first words
    expect(html).toContain("Model A");
    expect(html).toContain("2 running");
    expect(html).toContain("gen-still");
    const tool = renderCard(NodeShell, canvasStore.getState().nodes.find((x) => x.id === "tool1")!);
    expect(tool).toContain(">Whisper<");
    expect(tool).toContain(">EN<");
    expect(tool).toContain("Idle"); // pill: always
    const media = renderCard(NodeShell, canvasStore.getState().nodes.find((x) => x.id === "mediaA")!);
    expect(media).toContain("ns-head ns-head-overlay");
    expect(media).toContain(">1:23<");
    expect(media).toContain(">generated<");
    expect(media).toContain("ns-badge-note");
    expect(media).toContain("data-liked"); // still: a mark (a pseudo-element), never a button
    expect(media).not.toContain("<button");
    expect(media).toContain("--avg:#224466");
  });

  it("a selected card (a live trigger) renders its live body; the ring is CSS, never a class the shell sets", () => {
    const { nodes, edges } = worstCase();
    canvasStore.getState().loadDoc(doc(nodes, edges));
    const tool = canvasStore.getState().nodes.find((x) => x.id === "tool1")!;
    const html = renderCard(NodeShell, tool, { selected: true });
    expect(html).toContain("<textarea");
    expect(html).toContain("ns ns-h-bar is-live");
    expect(html).not.toMatch(/class="[^"]*\b(selected|rf-selected)\b/);
  });

  it("a placeholder (its type is not registered, I20): the stored box inline, ports from its stored edges, the placeholder still", () => {
    const ghost: Node = { id: "w1", type: "weather.card", position: { x: 0, y: 0 }, data: { city: "Oslo" }, width: 300, height: 200 };
    const src: Node = { id: "s1", type: "shelltest.tool", position: { x: 0, y: 0 }, data: {} };
    canvasStore.getState().loadDoc(doc([ghost, src], [{ id: "e1", source: "w1", sourceHandle: "forecast", target: "s1", targetHandle: "in" }]));
    const stored = canvasStore.getState().nodes.find((x) => x.id === "w1")!;
    expect(stored).toBe(canvasStore.getState().nodes[0]);
    const html = renderCard(NodeShell, stored);
    expect(html).toContain("width:300px;height:200px");
    expect(html).toContain("weather.card");
    expect(html).toContain('data-handleid="forecast"');
    const [p] = portLayoutForHandles([{ id: "forecast", direction: "out" }], { w: 300, h: 200 });
    expect(html).toContain(`left:${p.x}px;top:${p.y}px`);
    expect(html).toContain("is-placeholder");
    expect(elements(html)).toBeLessThanOrEqual(STILL_BUDGET);
  });

  it("the legacy frame: the stored box (else 240 x 132), the component inside, the manifest's ports", () => {
    const n: Node = { id: "l1", type: "shelltest.legacy", position: { x: 0, y: 0 }, data: {} };
    canvasStore.getState().loadDoc(doc([n]));
    const html = renderCard(legacyFramed(ShellLegacyBody as never), n);
    expect(html).toContain("ns ns-legacy");
    expect(html).toContain("width:240px;height:132px");
    expect(html).toContain("a plugin card");
    expect(html).toContain('data-handleid="note"');
    expect(html).toContain('data-handleid="out"');
    expect(legacyFramed(ShellLegacyBody as never)).toBe(legacyFramed(ShellLegacyBody as never));
  });

  it("shellBox: React Flow's dimensions, else the declared size, else UNKNOWN_BOX", () => {
    expect(shellBox(TOOL, {}, 300, 220)).toEqual({ w: 300, h: 220 });
    expect(shellBox(TOOL, {}, undefined, undefined)).toEqual(sizeFor(TOOL, {}));
    expect(shellBox(undefined, {}, undefined, undefined)).toEqual({ w: 240, h: 132 });
  });
});

describe("the shell's pure helpers", () => {
  it("chipText: a static label, a data field in each format, the label while the field is empty, the when test", () => {
    expect(chipText({ id: "a", label: "Whisper" }, {})).toBe("Whisper");
    expect(chipText({ id: "d", fromData: "t", format: "duration" }, { t: 83.9 })).toBe("1:24");
    expect(chipText({ id: "c", fromData: "w", format: "count" }, { w: [1, 2, 3] })).toBe("3");
    expect(chipText({ id: "s", fromData: "v", format: "speed" }, { v: 1.5 })).toBe("1.5\u00d7");
    expect(chipText({ id: "u", fromData: "l", format: "upper" }, { l: "en" })).toBe("EN");
    expect(chipText({ id: "e", fromData: "l", label: "auto" }, { l: "" })).toBe("auto");
    expect(chipText({ id: "e", fromData: "l" }, {})).toBeNull();
    expect(chipText({ id: "w", label: "vocals", when: { field: "v", truthy: true } }, { v: false })).toBeNull();
    expect(chipText({ id: "w", label: "vocals", when: { field: "v", truthy: true } }, { v: true })).toBe("vocals");
  });

  it("chipsOf: the declarative chips, then the chips function's", () => {
    expect(chipsOf(TOOL, { id: "t", type: TOOL.id, data: { language: "ur" } }).map((c) => c.label)).toEqual(["Whisper", "UR"]);
    expect(chipsOf(GEN, { id: "g", type: GEN.id, data: {} }).map((c) => c.label)).toEqual(["Model A", "2 running"]);
  });

  it("portColor: a core token, else the data type's colour, else the default token", () => {
    expect(portColor("video")).toBe("var(--port-video)");
    expect(portColor("annotation")).toBe("var(--port-annotation)");
    expect(portColor("no-such-type")).toBe("var(--port-default)");
  });

  it("popoverPlacement: under the anchor, in the host's coordinates, clamped inside it", () => {
    expect(popoverPlacement({ left: 150, bottom: 220 }, { left: 100, top: 50, width: 800 })).toEqual({ left: 50, top: 174 });
    expect(popoverPlacement({ left: 20, bottom: 60 }, { left: 100, top: 50, width: 800 }).left).toBe(0);
  });
});

describe("culling (rebuild step R): every handle an edge uses is in the DOM, and a card mounting zoomed out is a bare tile", () => {
  it("a ghost an edge still uses mounts as an invisible, never-connectable anchor (React Flow re-measures a mounting card and keeps only the handles it finds)", () => {
    const { nodes, edges } = worstCase();
    canvasStore.getState().loadDoc(doc(nodes, [...edges, { id: "g1", source: "mediaB", sourceHandle: "out", target: "gen1", targetHandle: "ref", data: { kind: "ref" } }]));
    const gen = canvasStore.getState().nodes.find((x) => x.id === "gen1")!;
    const html = renderCard(NodeShell, gen);
    const ref = /<div[^>]*data-handleid="ref"[^>]*>/.exec(html)?.[0] ?? "";
    expect(ref, html).toMatch(/class="[^"]*\bport-ghost\b/);
    expect(ref).not.toMatch(/\bconnectable\b/);
    expect(ref).not.toMatch(/is-clickable/);
    const places = portLayout(GEN, gen.data, { w: 440, h: 212 });
    const at = places.find((p) => p.id === "ref")!;
    expect(ref).toContain(`left:${at.x}px;top:${at.y}px`); // the declared anchor, so the measured handle is the declared one
    expect(mountedPorts(places, canvasIndex.current().factsById.get("gen1")!.handlesUsed).map((p) => p.id)).toContain("ref");
  });

  it("while the canvas is low, a mounting card renders its box, colour and ports only; the level going full is published", () => {
    const { nodes, edges } = worstCase();
    canvasStore.getState().loadDoc(doc(nodes, edges));
    const classes = new Set<string>();
    const root = { classList: { toggle: (c: string, on?: boolean) => (on ? classes.add(c) : classes.delete(c), !!on) } } as unknown as HTMLElement;
    canvasStore.getState().setViewport({ x: 0, y: 0, zoom: 0.1 });
    const off = armCanvasRoot(() => root);
    try {
      expect(canvasLod()).toBe("low");
      expect(classes.has("lod-low")).toBe(true);
      const media = canvasStore.getState().nodes.find((x) => x.id === "mediaA")!;
      const tile = renderCard(NodeShell, media);
      expect(tile).toContain("is-tile");
      expect(tile).not.toMatch(/card-media|ns-head|ns-badges|ns-content|<img|<textarea/);
      expect(tile).toMatch(/data-handleid="out"/); // its ports stay: they anchor its edges
      // as plain anchors (PortAnchors): what React Flow's re-measure reads, never a <Handle> (no store selector per port)
      const out = /<div[^>]*data-handleid="out"[^>]*>/.exec(tile)?.[0] ?? "";
      expect(out).toMatch(/data-handlepos="right"/);
      expect(out).toMatch(/class="react-flow__handle react-flow__handle-right nodrag nopan source port-out/);
      expect(out).not.toMatch(/\bconnectable\b|connectionindicator|data-id=/);
      expect(elements(tile)).toBeLessThanOrEqual(4);
      canvasStore.getState().setViewport({ x: 0, y: 0, zoom: 0.5 });
      expect(canvasLod()).toBe("full");
      expect(renderCard(NodeShell, media)).not.toContain("is-tile"); // a card mounting at full is the whole card
    } finally {
      off();
      canvasStore.getState().setViewport({ x: 0, y: 0, zoom: 1 });
    }
    expect(canvasLod()).toBe("full"); // no armed canvas: full
  });
});
