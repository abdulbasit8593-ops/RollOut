/**
 * The text note on the node shell (the node standard S4 — rebuild step F1).
 *
 * - The note declares `auto` {w 220, minH 72, maxH 480}: EVERY path that makes
 *   or brings back a note (canvas.addTextNote, a legacy load, a stored height,
 *   duplicate, copy / paste, the canvas JSON file, undo / redo) ends with
 *   width / height / measured from the size rule and handles from its port
 *   layout (one `note-out` on the right edge).
 * - The one measured size: the shell's measurement is clamped into
 *   [minH, maxH], committed as a background patch (no undo snapshot) and
 *   never during a gesture.
 * - Typing commits through `canvas.setNodeParams` once per pause (useDraft):
 *   one pause = one undo step; a settings patch still takes none.
 * - The still tier draws the text (no textarea); the live tier the textarea.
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
import { commitAutoHeight, withAutoHeight } from "../src/canvas/shell/autoHeight";
import { copySelection, pasteGraph } from "../src/canvas/clipboard";
import { packCanvasJson, parseCanvasJson } from "../src/canvas/canvasJson";
import { noteLines } from "../src/canvas/nodes/NoteStill";
import { noteMaxBodyH } from "../src/canvas/nodes/TextNode";
import { canvasStore } from "../src/state/canvasStore";
import { useApp } from "../src/state/appStore";
import { migrateDoc } from "../src/storage/migrations";
import { createDraftCommitter } from "../src/ui/useDraft";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";

const bus = createCommandBus();
registerCoreCommands(bus);
bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });

const doc = (nodes: Node[] = []): CanvasDoc => ({ schemaVersion: SCHEMA_VERSION, id: "c-note", name: "Notes", projectId: "p", viewport: { x: 0, y: 0, zoom: 1 }, nodes, edges: [], updatedAt: 0 });
const st = () => canvasStore.getState();
const byId = (id: string) => st().nodes.find((n) => n.id === id)!;
const legacyNote = (id: string, text: string, over: Partial<Node> = {}): Node => ({ id, type: "text", position: { x: 0, y: 0 }, data: { text }, ...over });

/** The node standard's size check (copied from tests/nodeStandard.sizes.test.ts): the manifest's box, the mirrored measurement, the port layout's handles. */
function expectDerived(n: Node): void {
  const m = getNodeType(n.type)!;
  const box = sizeFor(m, n.data, { h: n.height ?? 0 })!;
  expect(box, `${n.type} declares ui.size`).not.toBeNull();
  expect([n.width, n.height], `${n.id} box`).toEqual([box.w, box.h]);
  expect(n.measured, `${n.id} measured`).toEqual({ width: box.w, height: box.h });
  expect(rendersOnShell(m)).toBe(true);
  expect(n.handles, `${n.id} handles`).toEqual(handlesFor(portLayout(m, n.data, box)));
}

beforeEach(() => st().loadDoc(doc()));

describe("the text note declares its card", () => {
  it("auto {w 220, minH 72, maxH 480}, a bar header, no status pill; the table routes it to the shell", () => {
    const m = getNodeType("text")!;
    expect(m.ui.size).toEqual({ mode: "auto", w: 220, minH: 72, maxH: 480 });
    expect(m.ui.header).toMatchObject({ variant: "bar", title: "typeName", tone: "note" });
    expect(m.ui.status).toEqual({ pill: "none" });
    expect(m.ui.still).toBe("NoteStill");
    expect(nodeTypesTable().text).toBe(NodeShell);
  });

  it("one port: note-out on the right edge, in the body's middle", () => {
    const n = createNode("text", { x: 0, y: 0 });
    expect(n.handles).toEqual([expect.objectContaining({ id: "note-out", type: "source", x: 220 - 6 })]);
    const [h] = n.handles!;
    expect(h.y).toBe(28 + (72 - 28) / 2 - 6);
  });
});

describe("every text creator derives the note's geometry", () => {
  it("canvas.addTextNote: 220 x 72 (minH until the shell measures it), selected, the rest deselected, one undo step", async () => {
    st().loadDoc(doc([{ ...createNode("text", { x: 500, y: 500 }, { text: "old" }, { id: "t0" }), selected: true }]));
    const past = st().past.length;
    const r = await bus.dispatch("canvas.addTextNote", { pos: { x: 10, y: 10 } });
    expect(r.ok).toBe(true);
    const id = (r as { value: { nodeId: string } }).value.nodeId;
    expect(id).toMatch(/^text/);
    expectDerived(byId(id));
    expect([byId(id).width, byId(id).height]).toEqual([220, 72]);
    expect(byId(id).data).toEqual({ text: "" });
    expect(byId(id).selected).toBe(true);
    expect(byId("t0").selected).toBe(false);
    expect(st().past.length).toBe(past + 1);
    st().undo();
    expect(st().nodes.some((n) => n.id === id)).toBe(false);
    st().redo();
    expectDerived(byId(id));
  });

  it("a load: a legacy note (no size) takes minH; a stored height is kept, clamped into [72, 480]; a stored width is the declared 220", () => {
    st().loadDoc(migrateDoc(doc([legacyNote("a", "hi"), legacyNote("b", "kept", { width: 220, height: 140 }), legacyNote("c", "tall", { width: 300, height: 900 }), legacyNote("d", "tiny", { height: 10 })])));
    for (const id of ["a", "b", "c", "d"]) expectDerived(byId(id));
    expect(["a", "b", "c", "d"].map((id) => [byId(id).width, byId(id).height])).toEqual([[220, 72], [220, 140], [220, 480], [220, 72]]);
    expect(byId("b").data).toEqual({ text: "kept" });
  });

  it("duplicate and copy / paste keep the note's committed height", () => {
    st().loadDoc(doc([{ ...createNode("text", { x: 0, y: 0 }, { text: "x" }, { id: "n" }), height: 160, selected: true }]));
    expect(byId("n").height).toBe(160);
    st().duplicateSelected();
    const dup = st().nodes.find((n) => n.id !== "n")!;
    expectDerived(dup);
    expect(dup.height).toBe(160);
    st().loadDoc(doc([{ ...byId("n"), selected: true }]));
    copySelection("nodes");
    pasteGraph("selection", { x: 400, y: 400 });
    const pasted = st().nodes.find((n) => n.id !== "n")!;
    expectDerived(pasted);
    expect([pasted.height, pasted.data]).toEqual([160, { text: "x" }]);
  });

  it("the canvas JSON file round trip: the height travels, measured / handles never do, the load re-derives", () => {
    st().loadDoc(doc([{ ...createNode("text", { x: 0, y: 0 }, { text: "a\nb\nc" }, { id: "j" }), height: 130 }]));
    const saved = st().serialize();
    const [sn] = saved.nodes;
    expect("measured" in sn || "handles" in sn).toBe(false);
    expect([sn.width, sn.height]).toEqual([220, 130]);
    const parsed = parseCanvasJson(packCanvasJson(saved));
    st().loadDoc(migrateDoc(parsed.canvas));
    expectDerived(byId("j"));
    expect(byId("j").height).toBe(130);
  });
});

describe("the one measured size", () => {
  afterEach(() => useApp.setState({ interacting: false }));

  it("withAutoHeight clamps into [minH, maxH] and hands the same node back when nothing moves", () => {
    const n = createNode("text", { x: 0, y: 0 }, { text: "x" });
    expect(withAutoHeight(n, 30).height).toBe(72);
    expect(withAutoHeight(n, 199.2).height).toBe(200);
    expect(withAutoHeight(n, 2000).height).toBe(480);
    expect(withAutoHeight(n, Number.NaN)).toBe(n);
    expect(withAutoHeight(n, 72)).toBe(n);
    expectDerived(withAutoHeight(n, 250));
  });

  it("a commit is a background patch: the box and its port move, no undo snapshot", () => {
    st().loadDoc(doc([createNode("text", { x: 0, y: 0 }, { text: "x" }, { id: "m" })]));
    const past = st().past.length;
    const y0 = byId("m").handles![0].y;
    commitAutoHeight("m", 300);
    expect(byId("m").height).toBe(300);
    expectDerived(byId("m"));
    expect(byId("m").handles![0].y).toBeGreaterThan(y0);
    expect(st().past.length).toBe(past);
    commitAutoHeight("m", 5000);
    expect(byId("m").height).toBe(480);
    expect(st().past.length).toBe(past);
  });

  it("never during a gesture: a height measured mid-gesture waits for it to end (only the newest counts)", () => {
    st().loadDoc(doc([createNode("text", { x: 0, y: 0 }, { text: "x" }, { id: "g" })]));
    useApp.setState({ interacting: true });
    commitAutoHeight("g", 150);
    commitAutoHeight("g", 180);
    expect(byId("g").height).toBe(72);
    useApp.setState({ interacting: false });
    expect(byId("g").height).toBe(180);
  });

  it("the live textarea stops growing at maxH minus the header (it scrolls inside the box)", () => {
    const m = getNodeType("text")!;
    expect(noteMaxBodyH(m, {}, 28)).toBe(452);
    expect(noteMaxBodyH(undefined, {}, 28)).toBe(Number.POSITIVE_INFINITY);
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

describe("the two tiers", () => {
  const props = (n: Node, over: Partial<NodeProps> = {}): NodeProps =>
    ({ id: n.id, type: n.type, data: n.data, selected: false, dragging: false, draggable: true, selectable: true, deletable: true, isConnectable: true, zIndex: 0, positionAbsoluteX: 0, positionAbsoluteY: 0, width: n.width, height: n.height, ...over }) as NodeProps;
  const render = (n: Node, over: Partial<NodeProps> = {}) => renderToStaticMarkup(createElement(ReactFlowProvider, null, createElement(NodeShell as never, props(n, over) as never)));

  it("still: the text in the note metrics, clamped to the lines the box holds, no textarea; the header names the type", () => {
    st().loadDoc(doc([createNode("text", { x: 0, y: 0 }, { text: "remember the rain" }, { id: "r" })]));
    const html = render(byId("r"));
    expect(html).toContain("remember the rain");
    expect(html).toContain("note-text");
    expect(html).toContain(`-webkit-line-clamp:${noteLines(72 - 28)}`);
    expect(html).toContain("Text note");
    expect(html).toContain('data-tone="note"');
    expect(html).toMatch(/data-handleid="note-out"[^>]*class="[^"]*\bport-out\b[^"]*\bconnectable\b/); // a note's arrow starts here
    expect(html).not.toContain("<textarea");
    expect(noteLines(44)).toBe(2);
  });

  it("an empty still shows the prompt, muted; a selected note is live: the textarea, with the note's text", () => {
    st().loadDoc(doc([createNode("text", { x: 0, y: 0 }, {}, { id: "e" }), createNode("text", { x: 0, y: 200 }, { text: "typed" }, { id: "l" })]));
    expect(render(byId("e"))).toMatch(/ns-still-text is-muted note-text[^>]*>Write the note/);
    const live = render(byId("l"), { selected: true });
    expect(live).toMatch(/<textarea[^>]*class="note-text note-input nodrag nowheel"[^>]*>typed<\/textarea>/);
    expect(live).toContain("is-live");
  });
});
