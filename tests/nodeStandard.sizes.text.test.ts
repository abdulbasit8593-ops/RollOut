/**
 * The text label on the node shell (the node standard) — Excalidraw's free
 * text: no frame, no header, no ports, the handwriting font.
 *
 * - The label declares `auto` {w 60, minH 33, maxH 2000, minW 40, maxW 720}:
 *   the box follows the text BOTH ways. EVERY path that makes or brings back
 *   a label (canvas.addTextNote, a legacy note load, a stored size, duplicate,
 *   copy / paste, the canvas JSON file, undo / redo) ends with width / height /
 *   measured from the size rule and NO handles (it has no port).
 * - The one measured size: the shell's measurement is clamped into the rule,
 *   committed as a background patch (no undo snapshot) and never during a
 *   gesture.
 * - A legacy sticky note keeps its text; its arrows leave on load (v14).
 * - canvas.addTextNote asks for the focus (`useApp.focusPromptId`), so typing
 *   starts at once; an empty label deletes itself when the typing ends.
 * - Typing commits through `canvas.setNodeParams` once per pause (useDraft):
 *   one pause = one undo step; a settings patch still takes none.
 * - The still tier draws the text (no textarea); the live tier the text until
 *   a double-click, then the textarea.
 */
import "fake-indexeddb/auto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlowProvider, type Node, type NodeProps } from "@xyflow/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { getNodeType } from "../src/kernel/registry/nodeTypes";
import { portLayout, sizeFor } from "../src/kernel/registry/nodeGeometry";
import { createNode, handlesFor, rendersOnShell } from "../src/canvas/createNode";
import { nodeTypesTable } from "../src/canvas/nodeComponents";
import { NodeShell } from "../src/canvas/shell/NodeShell";
import { commitAutoHeight, commitAutoSize, isAutoWidth, withAutoHeight, withAutoSize } from "../src/canvas/shell/autoHeight";
import { copySelection, pasteGraph } from "../src/canvas/clipboard";
import { packCanvasJson, parseCanvasJson } from "../src/canvas/canvasJson";
import { TEXT_PLACEHOLDER } from "../src/canvas/nodes/TextStill";
import { canvasStore } from "../src/state/canvasStore";
import { useApp } from "../src/state/appStore";
import { migrateDoc } from "../src/storage/migrations";
import { createDraftCommitter } from "../src/ui/useDraft";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";

const bus = createCommandBus();
registerCoreCommands(bus);
bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });

const doc = (nodes: Node[] = [], edges: CanvasDoc["edges"] = []): CanvasDoc => ({ schemaVersion: SCHEMA_VERSION, id: "c-text", name: "Texts", projectId: "p", viewport: { x: 0, y: 0, zoom: 1 }, nodes, edges, updatedAt: 0 });
const st = () => canvasStore.getState();
const byId = (id: string) => st().nodes.find((n) => n.id === id)!;
const legacyNote = (id: string, text: string, over: Partial<Node> = {}): Node => ({ id, type: "text", position: { x: 0, y: 0 }, data: { text }, ...over });

/** The node standard's size check: the manifest's box, the mirrored measurement, the port layout's handles (none here). */
function expectDerived(n: Node): void {
  const m = getNodeType(n.type)!;
  const box = sizeFor(m, n.data, { h: n.height ?? 0, w: n.width ?? 0 })!;
  expect(box, `${n.type} declares ui.size`).not.toBeNull();
  expect([n.width, n.height], `${n.id} box`).toEqual([box.w, box.h]);
  expect(n.measured, `${n.id} measured`).toEqual({ width: box.w, height: box.h });
  expect(rendersOnShell(m)).toBe(true);
  expect(n.handles, `${n.id} handles`).toEqual(handlesFor(portLayout(m, n.data, box)));
  expect(n.handles).toEqual([]);
}

function propsOf(n: Node, over: Partial<NodeProps> = {}): NodeProps {
  return { id: n.id, type: n.type ?? "default", data: n.data, selected: !!n.selected, dragging: false, draggable: true, selectable: true, deletable: true, isConnectable: true, zIndex: 0, positionAbsoluteX: 0, positionAbsoluteY: 0, width: n.width, height: n.height, ...over } as NodeProps;
}
const renderCard = (n: Node, over: Partial<NodeProps> = {}) => renderToStaticMarkup(createElement(ReactFlowProvider, null, createElement(NodeShell as never, propsOf(n, over) as never)));

beforeEach(() => {
  st().loadDoc(doc());
  useApp.setState({ focusPromptId: null });
});

describe("the text label declares its card", () => {
  it("auto {w 60, minH 33, maxH 2000, minW 40, maxW 720}, no header, no status pill, no frame, no ports; the table routes it to the shell", () => {
    const m = getNodeType("text")!;
    expect(m.name).toBe("Text");
    expect(m.ui.size).toEqual({ mode: "auto", w: 60, minH: 33, maxH: 2000, minW: 40, maxW: 720 });
    expect(m.ui.header).toEqual({ variant: "none" });
    expect(m.ui.status).toEqual({ pill: "none" });
    expect(m.ui.frame).toBe("none");
    expect(m.ui.still).toBe("TextStill");
    expect(m.ui.component).toBe("TextLive");
    expect(m.ports).toEqual([]);
    expect(m.ui.badges).toBeUndefined();
    expect(nodeTypesTable().text).toBe(NodeShell);
    expect(isAutoWidth("text", {})).toBe(true);
    expect(isAutoWidth("py.transcribe", {})).toBe(false);
  });

  it("a new label is the rule's smallest box with no handles", () => {
    const n = createNode("text", { x: 0, y: 0 });
    expect([n.width, n.height]).toEqual([60, 33]);
    expect(n.handles).toEqual([]);
  });
});

describe("every text creator derives the label's geometry", () => {
  it("canvas.addTextNote: 60 x 33 (until the shell measures it), selected, the rest deselected, the focus asked for, one undo step", async () => {
    st().loadDoc(doc([{ ...createNode("text", { x: 500, y: 500 }, { text: "old" }, { id: "t0" }), selected: true }]));
    const past = st().past.length;
    const r = await bus.dispatch("canvas.addTextNote", { pos: { x: 10, y: 10 } });
    expect(r.ok).toBe(true);
    const id = (r as { value: { nodeId: string } }).value.nodeId;
    expect(id).toMatch(/^text/);
    expectDerived(byId(id));
    expect([byId(id).width, byId(id).height]).toEqual([60, 33]);
    expect(byId(id).data).toEqual({ text: "" });
    expect(byId(id).selected).toBe(true);
    expect(byId("t0").selected).toBe(false);
    expect(useApp.getState().focusPromptId).toBe(id); // typing starts at once
    expect(st().past.length).toBe(past + 1);
    st().undo();
    expect(st().nodes.some((n) => n.id === id)).toBe(false);
    st().redo();
    expectDerived(byId(id));
  });

  it("a load: a legacy note (no size) takes the smallest box; a stored size is kept, clamped into the rule; its arrows leave, its text stays", () => {
    const old = doc([legacyNote("a", "hi"), legacyNote("b", "kept", { width: 220, height: 140 }), legacyNote("c", "huge", { width: 3000, height: 9000 }), legacyNote("d", "tiny", { height: 10 }), { id: "g", type: "flow.imageGen", position: { x: 900, y: 0 }, data: { prompt: "" } }], [
      { id: "n1", source: "b", sourceHandle: "note-out", target: "g", targetHandle: "note", data: { kind: "note" } } as CanvasDoc["edges"][number],
      { id: "r1", source: "a", target: "g", targetHandle: "ref", data: { kind: "ref" } } as CanvasDoc["edges"][number],
    ]);
    const migrated = migrateDoc({ ...old, schemaVersion: 13 });
    expect(migrated.edges.map((e) => e.id)).toEqual(["r1"]); // v14: the note arrow is gone, the other edge stays
    st().loadDoc(migrated);
    for (const id of ["a", "b", "c", "d"]) expectDerived(byId(id));
    expect(["a", "b", "c", "d"].map((id) => [byId(id).width, byId(id).height])).toEqual([[60, 33], [220, 140], [720, 2000], [60, 33]]);
    expect(byId("b").data).toEqual({ text: "kept" });
  });

  it("duplicate and copy / paste keep the label's committed size", () => {
    st().loadDoc(doc([{ ...createNode("text", { x: 0, y: 0 }, { text: "x" }, { id: "n" }), width: 180, height: 160, selected: true }]));
    expect([byId("n").width, byId("n").height]).toEqual([180, 160]);
    st().duplicateSelected();
    const dup = st().nodes.find((n) => n.id !== "n")!;
    expectDerived(dup);
    expect([dup.width, dup.height]).toEqual([180, 160]);
    st().loadDoc(doc([{ ...byId("n"), selected: true }]));
    copySelection("nodes");
    pasteGraph("selection", { x: 400, y: 400 });
    const pasted = st().nodes.find((n) => n.id !== "n")!;
    expectDerived(pasted);
    expect([pasted.width, pasted.height, pasted.data]).toEqual([180, 160, { text: "x" }]);
  });

  it("the canvas JSON file round trip: the size travels, measured / handles never do, the load re-derives", () => {
    st().loadDoc(doc([{ ...createNode("text", { x: 0, y: 0 }, { text: "a\nb\nc" }, { id: "j" }), width: 140, height: 130 }]));
    const saved = st().serialize();
    const [sn] = saved.nodes;
    expect("measured" in sn || "handles" in sn).toBe(false);
    expect([sn.width, sn.height]).toEqual([140, 130]);
    const parsed = parseCanvasJson(packCanvasJson(saved));
    st().loadDoc(migrateDoc(parsed.canvas));
    expectDerived(byId("j"));
    expect([byId("j").width, byId("j").height]).toEqual([140, 130]);
  });
});

describe("the one measured size", () => {
  afterEach(() => useApp.setState({ interacting: false }));

  it("withAutoSize clamps both ways into the rule and hands the same node back when nothing moves; withAutoHeight keeps the width", () => {
    const n = createNode("text", { x: 0, y: 0 }, { text: "x" });
    expect([withAutoSize(n, { h: 30, w: 10 }).width, withAutoSize(n, { h: 30, w: 10 }).height]).toEqual([40, 33]);
    expect([withAutoSize(n, { h: 199.2, w: 300.4 }).width, withAutoSize(n, { h: 199.2, w: 300.4 }).height]).toEqual([301, 200]);
    expect([withAutoSize(n, { h: 9000, w: 9000 }).width, withAutoSize(n, { h: 9000, w: 9000 }).height]).toEqual([720, 2000]);
    expect(withAutoSize(n, { h: Number.NaN })).toBe(n);
    expect(withAutoSize(n, { h: 33, w: 60 })).toBe(n);
    expect(withAutoHeight(n, 250).width).toBe(60);
    expectDerived(withAutoSize(n, { h: 250, w: 200 }));
  });

  it("a commit is a background patch: the box changes, no undo snapshot", () => {
    st().loadDoc(doc([createNode("text", { x: 0, y: 0 }, { text: "x" }, { id: "m" })]));
    const past = st().past.length;
    commitAutoSize("m", { h: 300, w: 250 });
    expect([byId("m").width, byId("m").height]).toEqual([250, 300]);
    expectDerived(byId("m"));
    expect(st().past.length).toBe(past);
    commitAutoHeight("m", 5000);
    expect([byId("m").width, byId("m").height]).toEqual([250, 2000]);
    expect(st().past.length).toBe(past);
  });

  it("never during a gesture: a size measured mid-gesture waits for it to end (only the newest counts)", () => {
    st().loadDoc(doc([createNode("text", { x: 0, y: 0 }, { text: "x" }, { id: "g" })]));
    useApp.setState({ interacting: true });
    commitAutoSize("g", { h: 150, w: 100 });
    commitAutoSize("g", { h: 180, w: 120 });
    expect([byId("g").width, byId("g").height]).toEqual([60, 33]);
    useApp.setState({ interacting: false });
    expect([byId("g").width, byId("g").height]).toEqual([120, 180]);
  });
});

describe("the tiers", () => {
  it("the still is the text alone (one element, no textarea, no header, no ports); an empty label shows the placeholder", () => {
    st().loadDoc(doc([createNode("text", { x: 0, y: 0 }, { text: "hello\nworld" }, { id: "s" }), createNode("text", { x: 0, y: 100 }, {}, { id: "e" })]));
    const html = renderCard(byId("s"));
    expect(html).toContain("is-frameless");
    expect(html).toContain('class="txt-text txt-still"');
    expect(html).toContain("hello\nworld");
    expect(html).not.toMatch(/<textarea|ns-head|react-flow__handle|ns-badges/);
    expect(renderCard(byId("e"))).toContain(TEXT_PLACEHOLDER);
  });

  it("a selected label shows the same text until a double-click (no textarea on selection alone)", () => {
    st().loadDoc(doc([createNode("text", { x: 0, y: 0 }, { text: "hi" }, { id: "s" })]));
    const live = renderCard(byId("s"), { selected: true });
    expect(live).toContain("is-live");
    expect(live).toContain('class="txt-text txt-still"');
    expect(live).not.toContain("<textarea");
  });
});

describe("typing: one command per pause, one undo step per pause", () => {
  afterEach(() => vi.useRealTimers());

  it("keystrokes inside the pause commit once; two pauses are two undo steps; a blur flushes; nothing changed commits nothing", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    st().loadDoc(doc([createNode("text", { x: 0, y: 0 }, {}, { id: "k" })]));
    const sent: Promise<unknown>[] = [];
    const commits: string[] = [];
    const d = createDraftCommitter({
      base: "",
      delay: 400,
      commit: (v) => {
        commits.push(v);
        sent.push(bus.dispatch("canvas.setNodeParams", { nodeIds: ["k"], patch: { text: v } }));
      },
    });
    const past = st().past.length;
    for (const v of ["h", "he", "hel", "hell", "hello"]) {
      d.change(v);
      vi.advanceTimersByTime(120);
    }
    expect(commits).toEqual([]);
    vi.advanceTimersByTime(400);
    await Promise.all(sent);
    expect(commits).toEqual(["hello"]);
    expect(d.setBase(String(byId("k").data.text))).toBe("keep"); // our own commit came back
    d.change("hello world");
    d.flush(); // the blur
    await Promise.all(sent);
    expect(commits).toEqual(["hello", "hello world"]);
    d.setBase("hello world");
    d.change("hello world");
    d.flush();
    expect(commits).toHaveLength(2); // equal to the stored text: nothing to commit
    expect(st().past.length).toBe(past + 2);
    st().undo();
    expect(byId("k").data.text).toBe("hello");
    st().undo();
    expect(byId("k").data.text).toBe("");
  });

  it("an outside change (undo, an agent) is adopted and drops the pending commit; a redo of our own text is adopted too", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const commits: string[] = [];
    const d = createDraftCommitter({ base: "a", delay: 400, commit: (v) => commits.push(v) });
    d.change("ab");
    d.flush();
    expect(d.setBase("ab")).toBe("keep");
    expect(d.setBase("a")).toBe("adopt"); // undo
    expect(d.setBase("ab")).toBe("adopt"); // redo: the echo was consumed
    d.change("abc");
    expect(d.setBase("xyz")).toBe("adopt"); // an agent wrote meanwhile
    vi.advanceTimersByTime(1000);
    expect(commits).toEqual(["ab"]);
    d.change("xyz!");
    d.dispose(); // unmounted mid-pause: the pending text is not lost
    expect(commits).toEqual(["ab", "xyz!"]);
  });

  it("a note text that does not change takes no snapshot; a settings patch never does", async () => {
    st().loadDoc(doc([createNode("text", { x: 0, y: 0 }, { text: "same" }, { id: "s" }), createNode("flow.imageGen", { x: 400, y: 0 }, {}, { id: "g" })]));
    const past = st().past.length;
    expect((await bus.dispatch("canvas.setNodeParams", { nodeIds: ["s"], patch: { text: "same" } })).ok).toBe(true);
    expect((await bus.dispatch("canvas.setNodeParams", { nodeIds: ["g"], patch: { batch: 2 } })).ok).toBe(true);
    expect(st().past.length).toBe(past);
    expect(bus.getSpec("canvas.setNodeParams")!.undo).toBe("internal");
  });
});

