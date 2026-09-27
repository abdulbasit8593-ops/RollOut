/**
 * The background patch queue (rebuild step C4, data plane R3): a frame's background patches commit in ONE
 * store write, merged last-write-wins per key; the store flushes before snapshot / serialize / loadDoc /
 * reset and before its own direct data writes; a patch captured for another canvas is dropped and logged;
 * node.statusChanged fires once per real change; without requestAnimationFrame (Node) the queue is
 * synchronous. The async cases inject a frame scheduler — the Node fallback would hide ordering bugs.
 */
import { readFileSync } from "node:fs";
import type { Node } from "@xyflow/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { canvasStore, createCanvasStore } from "../src/state/canvasStore";
import { configurePatchScheduler, createPatchQueue, flushNodePatches, patchQueueOf, queueNodePatch } from "../src/state/patchQueue";
import { eventHub } from "../src/kernel/events/hub";
import { perf } from "../src/debug/perf";
import { termLog } from "../src/plugins/terminal/log";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";
import "../src/canvas/nodeManifests";

const text = (id: string, x = 0): Node => ({ id, type: "text", position: { x, y: 0 }, data: { text: id } });
const asset = (id: string, x = 0): Node => ({ id, type: "asset", position: { x, y: 0 }, data: { kind: "video", status: "processing", name: `${id}.mp4`, path: `C:/${id}.mp4` } });
const DOC = (id: string, nodes: Node[]): CanvasDoc => ({
  schemaVersion: SCHEMA_VERSION,
  id,
  name: id,
  projectId: "p",
  viewport: { x: 0, y: 0, zoom: 1 },
  nodes,
  edges: [],
  updatedAt: 0,
});

/** a factory store whose queue flushes only when the test runs the frame */
function framed(nodes: Node[], id = "c-a") {
  const store = createCanvasStore();
  store.getState().loadDoc(DOC(id, nodes));
  const frames: (() => void)[] = [];
  const q = patchQueueOf(store)!;
  q.configure({ request: (fn) => frames.push(fn) });
  let sets = 0;
  store.subscribe(() => sets++);
  const runFrame = () => frames.splice(0).forEach((fn) => fn());
  const node = (nid: string) => store.getState().nodes.find((n) => n.id === nid)!;
  return { store, q, frames, runFrame, node, sets: () => sets, st: () => store.getState() };
}

afterEach(() => {
  vi.unstubAllGlobals();
  configurePatchScheduler("auto");
});

describe("one commit per frame", () => {
  it("100 patches in one frame make exactly 1 store set and 1 rev bump", () => {
    const ids = Array.from({ length: 10 }, (_, i) => `t${i}`);
    const f = framed(ids.map((id, i) => text(id, i * 300)));
    const rev0 = f.st().rev;
    const flushes0 = perf.totals().patchFlushes;
    for (let i = 0; i < 100; i++) f.q.queue({ canvasId: "c-a", nodeId: ids[i % 10], data: { progress: i } });
    expect(f.sets()).toBe(0); // nothing lands before the frame
    expect(f.frames).toHaveLength(1); // one frame requested for the whole burst
    f.runFrame();
    expect(f.sets()).toBe(1);
    expect(f.st().rev).toBe(rev0 + 1);
    expect(perf.totals().patchFlushes).toBe(flushes0 + 1);
    for (let k = 0; k < 10; k++) expect((f.node(ids[k]).data as { progress: number }).progress).toBe(90 + k); // the last write per node
  });

  it("merges last-write-wins per key per node (earlier keys survive)", () => {
    const f = framed([text("a")]);
    f.q.queue({ canvasId: "c-a", nodeId: "a", data: { x1: 1, x2: 1 } });
    f.q.queue({ canvasId: "c-a", nodeId: "a", data: { x2: 2, x3: 3 } });
    expect(f.q.pending()).toBe(1);
    f.runFrame();
    expect(f.node("a").data).toMatchObject({ text: "a", x1: 1, x2: 2, x3: 3 });
  });

  it("a patch whose values are already there writes nothing: no set, no rev, the same node object", () => {
    const f = framed([text("a")]);
    const before = f.node("a");
    const rev0 = f.st().rev;
    f.q.queue({ canvasId: "c-a", nodeId: "a", data: { text: "a" } });
    f.runFrame();
    expect(f.sets()).toBe(0);
    expect(f.st().rev).toBe(rev0);
    expect(f.node("a")).toBe(before);
  });

  it("a probe's pixel size re-derives the declared box in the same commit (geometry follows the data)", () => {
    const f = framed([asset("v")]);
    const pending = { w: f.node("v").width, h: f.node("v").height };
    f.q.queue({ canvasId: "c-a", nodeId: "v", data: { kind: "video", width: 1920, height: 1080, status: "ready" } });
    f.runFrame();
    expect(f.sets()).toBe(1);
    expect({ w: f.node("v").width, h: f.node("v").height }).not.toEqual(pending);
    expect(f.node("v").measured).toEqual({ width: f.node("v").width, height: f.node("v").height });
  });
});

describe("flush ordering", () => {
  it("snapshot() flushes first: the undo step carries the patch, and undo keeps it", () => {
    const f = framed([text("a")]);
    f.q.queue({ canvasId: "c-a", nodeId: "a", data: { status: "ready" } });
    f.st().snapshot();
    expect(f.q.pending()).toBe(0);
    expect((f.st().past.at(-1)!.nodes[0].data as { status?: string }).status).toBe("ready");
    f.st().rename("changed");
    f.st().undo();
    expect((f.node("a").data as { status?: string }).status).toBe("ready");
  });

  it("serialize() carries the frame's patches", () => {
    const f = framed([text("a")]);
    f.q.queue({ canvasId: "c-a", nodeId: "a", data: { avgColor: "#123456" } });
    expect((f.st().serialize().nodes[0].data as { avgColor?: string }).avgColor).toBe("#123456");
  });

  it("loadDoc(B) lands A's queued patches on A first; reset() flushes too", () => {
    const f = framed([text("a")]);
    const seen: { id: string | null; v?: unknown }[] = [];
    f.store.subscribe((s) => seen.push({ id: s.id, v: (s.nodes.find((n) => n.id === "a")?.data as { v?: unknown } | undefined)?.v }));
    f.q.queue({ canvasId: "c-a", nodeId: "a", data: { v: 1 } });
    f.st().loadDoc(DOC("c-b", [text("a")]));
    expect(seen[0]).toEqual({ id: "c-a", v: 1 }); // applied to A, before B replaced it
    expect(seen.at(-1)).toEqual({ id: "c-b", v: undefined }); // B's own card was never patched
    f.q.queue({ canvasId: "c-b", nodeId: "a", data: { v: 2 } });
    f.st().reset();
    expect(seen.at(-2)).toEqual({ id: "c-b", v: 2 });
    expect(seen.at(-1)!.id).toBeNull();
  });

  it("a user write after a queued patch on the same key wins (updateNodeData / mutate flush first)", () => {
    const f = framed([text("a")]);
    f.q.queue({ canvasId: "c-a", nodeId: "a", data: { note: "background" } });
    f.st().updateNodeData("a", { note: "user" });
    f.runFrame();
    expect((f.node("a").data as { note?: string }).note).toBe("user");
    f.q.queue({ canvasId: "c-a", nodeId: "a", data: { note: "background 2" } });
    f.st().mutate((d) => ({ edges: d.edges, nodes: d.nodes.map((n) => ({ ...n, data: { ...n.data, note: "mutate" } })) }), { snapshot: false });
    f.runFrame();
    expect((f.node("a").data as { note?: string }).note).toBe("mutate");
  });

  it("undo() / redo() flush first: a status that arrived in the frame of an undo survives the redo (and back)", () => {
    const f = framed([text("a")]);
    f.st().rename("step"); // not a snapshot by itself
    f.st().mutate((d) => ({ edges: d.edges, nodes: d.nodes.map((n) => ({ ...n, data: { ...n.data, note: "edit" } })) })); // one undo step
    f.q.queue({ canvasId: "c-a", nodeId: "a", data: { status: "ready" } }); // arrives in the frame of the undo
    f.st().undo();
    expect(f.q.pending()).toBe(0);
    expect((f.node("a").data as { note?: string }).note).toBeUndefined();
    f.st().redo();
    expect(f.node("a").data).toMatchObject({ note: "edit", status: "ready" }); // the future snapshot carried the patch
    f.q.queue({ canvasId: "c-a", nodeId: "a", data: { progress: 1 } });
    f.st().undo();
    f.st().redo();
    expect(f.node("a").data).toMatchObject({ status: "ready", progress: 1 });
  });

  it("updateNodeData writes one node (the others keep identity) and an unknown id writes nothing", () => {
    const f = framed([text("a"), text("b", 300)]);
    const b = f.node("b");
    f.st().updateNodeData("a", { v: 1 });
    expect(f.sets()).toBe(1);
    expect(f.node("b")).toBe(b);
    expect((f.node("a").data as { v?: number }).v).toBe(1);
    const nodes = f.st().nodes;
    f.st().updateNodeData("nope", { v: 2 });
    expect(f.sets()).toBe(1);
    expect(f.st().nodes).toBe(nodes);
  });

  it("flush is idempotent: a stale frame after a forced flush does nothing", () => {
    const f = framed([text("a")]);
    f.q.queue({ canvasId: "c-a", nodeId: "a", data: { v: 1 } });
    f.q.flush();
    const sets = f.sets();
    f.runFrame();
    f.q.flush();
    expect(f.sets()).toBe(sets);
  });
});

describe("captured canvas", () => {
  it("a patch captured for canvas A is not applied after loadDoc(B) — dropped and reported", () => {
    const store = createCanvasStore();
    const dropped: { nodeId: string; canvasId: string | null }[][] = [];
    const frames: (() => void)[] = [];
    // a standalone queue on the same store, with a spy reporter (the store's own queue logs to the Terminal)
    const q = createPatchQueue(store, { onDrop: (d) => dropped.push(d.map((p) => ({ nodeId: p.nodeId, canvasId: p.canvasId }))) });
    q.configure({ request: (fn) => frames.push(fn) });
    store.getState().loadDoc(DOC("c-a", [text("a")]));
    const canvasId = store.getState().id; // the work starts on A…
    store.getState().loadDoc(DOC("c-b", [text("a")])); // …the user switches to B…
    q.queue({ canvasId, nodeId: "a", data: { avgColor: "#abcdef" } }); // …and A's result arrives
    frames.splice(0).forEach((fn) => fn());
    expect((store.getState().nodes[0].data as { avgColor?: string }).avgColor).toBeUndefined();
    expect(dropped).toEqual([[{ nodeId: "a", canvasId: "c-a" }]]);
  });

  it("the store's own queue logs the drop in the Terminal (tag canvas)", () => {
    const f = framed([text("a")], "c-a");
    f.st().loadDoc(DOC("c-b", [text("a")]));
    const n0 = termLog.entries().length;
    f.q.queue({ canvasId: "c-a", nodeId: "a", data: { avgColor: "#abcdef" } });
    f.runFrame();
    const line = termLog.entries().slice(n0).find((e) => e.tag === "canvas" && /dropped/.test(e.text));
    expect(line?.text).toMatch(/1 background patch\(es\) for canvas c-a dropped — canvas c-b is open/);
    expect((f.node("a").data as { avgColor?: string }).avgColor).toBeUndefined();
  });
});

describe("node.statusChanged", () => {
  it("fires once per REAL status change, after the write", async () => {
    const f = framed([asset("v"), asset("w", 400)]);
    const got: { nodeId: string; status: string; stored?: string }[] = [];
    const off = eventHub.on("node.statusChanged", (e) => {
      const p = e.payload as { nodeId: string; status: string };
      got.push({ ...p, stored: (f.node(p.nodeId).data as { status?: string }).status });
    });
    f.q.queue({ canvasId: "c-a", nodeId: "v", data: { status: "ready" } });
    f.q.queue({ canvasId: "c-a", nodeId: "v", data: { status: "ready" } });
    f.q.queue({ canvasId: "c-a", nodeId: "w", data: { status: "processing", avgColor: "#000" } }); // not a change
    f.runFrame();
    f.q.queue({ canvasId: "c-a", nodeId: "v", data: { status: "ready" } }); // already ready
    f.runFrame();
    await Promise.resolve(); // the hub delivers in a microtask
    off();
    expect(got).toEqual([{ nodeId: "v", status: "ready", stored: "ready" }]);
  });

  it("two patches of one card in a frame are one commit and announce a real change once", async () => {
    const f = framed([asset("v")]);
    const got: string[] = [];
    const off = eventHub.on("node.statusChanged", (e) => got.push((e.payload as { status: string }).status));
    f.q.queue({ canvasId: "c-a", nodeId: "v", data: { kind: "video" } });
    f.q.queue({ canvasId: "c-a", nodeId: "v", data: { status: "ready", width: 1280, height: 720 } });
    expect(f.sets()).toBe(0);
    f.runFrame();
    await Promise.resolve(); // the hub delivers in a microtask
    off();
    expect(f.sets()).toBe(1);
    expect(got).toEqual(["ready"]);
  });
});

describe("scheduling", () => {
  it("with no requestAnimationFrame (Node) the queue applies synchronously", () => {
    const store = createCanvasStore();
    store.getState().loadDoc(DOC("c-a", [text("a")]));
    patchQueueOf(store)!.queue({ canvasId: "c-a", nodeId: "a", data: { v: 1 } });
    expect((store.getState().nodes[0].data as { v?: number }).v).toBe(1);
  });

  it("the browser rule: a frame while visible, a 16 ms timer while hidden, a flush as the page hides", () => {
    const rafs: (() => void)[] = [];
    let onVisibility: (() => void) | null = null;
    const doc = { hidden: false, addEventListener: (_t: string, fn: () => void) => (onVisibility = fn) };
    vi.stubGlobal("requestAnimationFrame", (fn: () => void) => rafs.push(fn));
    vi.stubGlobal("document", doc);
    vi.useFakeTimers({ toFake: ["setTimeout"] }); // never the stubbed requestAnimationFrame
    try {
      const store = createCanvasStore();
      store.getState().loadDoc(DOC("c-a", [text("a")]));
      const q = patchQueueOf(store)!;
      const v = () => (store.getState().nodes[0].data as { v?: number }).v;
      q.queue({ canvasId: "c-a", nodeId: "a", data: { v: 1 } });
      expect(rafs).toHaveLength(1);
      expect(v()).toBeUndefined();
      rafs.shift()!();
      expect(v()).toBe(1);
      // a frame is pending when the page hides: the hide flushes (a hidden view runs no frames)
      q.queue({ canvasId: "c-a", nodeId: "a", data: { v: 2 } });
      doc.hidden = true;
      onVisibility!();
      expect(v()).toBe(2);
      rafs.length = 0;
      // hidden: a timer, never a frame
      q.queue({ canvasId: "c-a", nodeId: "a", data: { v: 3 } });
      expect(rafs).toHaveLength(0);
      vi.advanceTimersByTime(16);
      expect(v()).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the app's queue: queueNodePatch / flushNodePatches / configurePatchScheduler act on canvasStore", () => {
    canvasStore.getState().loadDoc(DOC("c-app", [text("a")]));
    const frames: (() => void)[] = [];
    configurePatchScheduler({ request: (fn) => frames.push(fn) });
    queueNodePatch({ canvasId: "c-app", nodeId: "a", data: { v: 7 } });
    expect((canvasStore.getState().nodes[0].data as { v?: number }).v).toBeUndefined();
    flushNodePatches();
    expect((canvasStore.getState().nodes[0].data as { v?: number }).v).toBe(7);
    expect(patchQueueOf(canvasStore)!.pending()).toBe(0);
  });
});

describe("the background writers use the queue", () => {
  const code = (p: string) => readFileSync(p, "utf8");
  it.each(["src/media/MediaView.tsx", "src/media/AudioView.tsx"])("%s queues its patch (never updateNodeData)", (p) => {
    expect(code(p)).toMatch(/queueNodePatch\(\{ canvasId/);
    expect(code(p)).not.toMatch(/updateNodeData\(/);
  });

  it("repairPoster queues its patch (never updateNodeData) with the canvas captured BEFORE the decode (C7: the sweep names it; a switched canvas gets the patch in its stored document)", () => {
    const src = code("src/media/repairPoster.ts");
    expect(src).toMatch(/patch: \(p\) => queueNodePatch\(p\)/);
    expect(src).not.toMatch(/updateNodeData\(/);
    const capture = src.indexOf("const canvasId = p.canvasId !== undefined ? p.canvasId : io.canvasId()");
    expect(capture).toBeGreaterThan(-1);
    expect(capture).toBeLessThan(src.indexOf("await io.clipUrl"));
  });

  it("the store flushes before snapshot, undo, redo, serialize, loadDoc and reset; saveNow flushes before comparing rev", () => {
    const store = code("src/state/canvasStore.ts");
    for (const action of ["snapshot: () => {", "undo: () => {", "redo: () => {", "serialize: () => {", "loadDoc: (doc) => {", "reset: () => {"]) {
      const at = store.indexOf(action);
      expect(at, action).toBeGreaterThan(-1);
      expect(store.slice(at, at + 400), action).toMatch(/flushPatches\(\)/);
    }
    const ctl = code("src/state/controller.ts");
    // C5: saveNow is the save scheduler's flush; the write it runs is writeCanvas, which (C6) takes the
    // unsaved content inside the canvas lane through takeUnsaved — the flush comes before the rev compare
    const write = ctl.slice(ctl.indexOf("async function writeCanvas"));
    expect(write.indexOf("takeUnsaved()")).toBeGreaterThan(-1);
    const take = ctl.slice(ctl.indexOf("function takeUnsaved"));
    expect(take.indexOf("flushNodePatches()")).toBeGreaterThan(-1);
    expect(take.indexOf("flushNodePatches()")).toBeLessThan(take.indexOf("lastSaved.rev === s.rev"));
  });
});
