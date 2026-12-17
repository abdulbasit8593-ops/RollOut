/**
 * The canvas drawn from the plan (FR-CMP-02) and the chain of a take (FR-CMP-04).
 *
 * - The pure builder (`production/canvas/build.ts`): one canvas per script section, one row per slot, every
 *   arrow from a slot's typed references and its approved frame, deterministic ids, kept media never drawn.
 * - The writer and the commands through the REAL host and controller (fake IndexedDB): `plan.buildCanvas`
 *   creates and redraws a derived canvas, a person's moves and the takes survive a rebuild, a canvas with a
 *   live run is never redrawn (BUSY), `plan.showTake` opens the take's card, `workspace.list` / `graph.get`
 *   say a canvas is drawn from a plan.
 * - The pure chain (`production/chain.ts`): references, prompt, model, the rules in force, the checks that
 *   ran and did not run, the notes.
 * The real EL WK 41 kit (read only) is drawn when this PC has it.
 */
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import type { Edge, Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import "../src/canvas/nodeManifests";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { createPluginHost } from "../src/kernel/plugins/host";
import { openPluginDatabase } from "../src/kernel/services/pluginDb";
import { resetUi } from "../src/kernel/registry/ui";
import { resetSurfaces } from "../src/kernel/registry/surfaces";
import { getNodeType } from "../src/kernel/registry/nodeTypes";
import { registerCoreCommands } from "../src/commands/registerCore";
import { PlanSchema, type KnowledgeRecord, type Mark, type Plan, type Take, type Verdict } from "../src/kernel/protocol/harness";
import { generatorTypeId } from "../src/plugins/gen-kit/nodeTypes";
import * as production from "../src/plugins/production";
import { latestPlaybook } from "../src/plugins/production/playbooks";
import { PRODUCTION_DB, PRODUCTION_DB_SCHEMA } from "../src/plugins/production/repo";
import { buildSectionGraph, drawnSections, movedPositions } from "../src/plugins/production/canvas/build";
import { takeChain } from "../src/plugins/production/chain";
import { importKit, type KitFiles } from "../src/plugins/production/kit/importKit";
import { canvasStore, isDerivedCanvasOpen } from "../src/state/canvasStore";
import { useProjects } from "../src/projects/projectsStore";
import { useApp } from "../src/state/appStore";
import { getStorage } from "../src/storage/storage";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";

// ── a plan (the avatar + b-rolls playbook: sheets, lines, b-rolls, kept media) ──
const pb = latestPlaybook("avatar-broll")!;
let seq = 0;

const slot = (id: string, section: string, kind: string, order: number, over: Record<string, unknown> = {}) => ({ id, section, kind, order, words: `words of ${id}`, idea: `idea of ${id}`, why: `why ${id}`, product: false, refs: [], prompts: {}, models: {}, ...over });

function planOf(over: Partial<Plan> = {}): Plan {
  return PlanSchema.parse({
    schema: "plan/1",
    id: `plan_c${++seq}`,
    projectId: "proj_c",
    title: "Test ad",
    category: pb.category,
    playbook: { id: pb.id, version: pb.version, frozen: structuredClone(pb) },
    source: { kind: "new", at: 1 },
    script: { source: "brief.txt", firstLine: "Hook 1:", confirmedAt: 2, sections: [{ id: "H1", label: "Hook 1", kind: "hook" }, { id: "B", label: "Body", kind: "body" }], lines: [] },
    references: [
      { id: "R-PROD", name: "@Bottle", role: "product", handle: { src: "file", path: "c:/kit/refs/bottle.png" } },
      { id: "R-HOST", name: "@Host", role: "cast", handle: { src: "blob", key: "ref:host" } },
      { id: "R-MASTER", name: "@Master", role: "master", handle: { src: "file", path: "c:/kit/refs/master.jpg" } },
      { id: "R-ROOM", name: "@Room", role: "place", handle: { src: "blob", key: "ref:room" } },
    ],
    slots: [
      slot("H1-B01", "H1", "broll", 0, { refs: [{ refId: "R-PROD", role: "product" }], product: true, prompts: { frame: "A bottle on a table", video: "The bottle turns slowly" } }),
      slot("H1/B 02", "H1", "broll", 1, { refs: [{ refId: "R-ROOM", role: "place" }] }),
      slot("B-L01", "B", "line", 2, { refs: [{ refId: "R-MASTER", role: "master" }, { refId: "R-HOST", role: "cast" }], prompts: { line: "Hello there" } }),
      slot("B-B01", "B", "broll", 3, { refs: [{ refId: "R-HOST", role: "cast" }, { refId: "R-ROOM", role: "place" }] }),
      slot("S-01", "cast", "sheet", 4, { refs: [{ refId: "R-HOST", role: "cast" }], prompts: { image: "The host, front and side" } }),
      slot("A-01", "assets", "asset", 5),
    ],
    gates: { brief: { state: "passed", at: 2 }, plan: { state: "passed", at: 3 } },
    createdAt: 1,
    updatedAt: 1,
    ...over,
  });
}

const take = (plan: Plan, id: string, slotId: string, part: Take["part"], n: number, over: Partial<Take> = {}): Take => ({
  id,
  planId: plan.id,
  slotId,
  part,
  n,
  kind: part === "video" || part === "line" ? "video" : "image",
  status: "arrived",
  handle: { src: "blob", key: `bytes:${id}` },
  width: 1080,
  height: 1920,
  settings: {},
  refsUsed: [],
  source: "upload",
  createdAt: 10 + n,
  ...over,
});
const mark = (plan: Plan, slotId: string, part: Mark["part"], kind: Mark["kind"], at: number, over: Partial<Mark> = {}): Mark => ({ id: `mark_${++seq}`, planId: plan.id, slotId, part, kind, by: "person", at, ...over });

/** the takes of the fixture plan: two frames and a video on H1-B01 (and a 4K copy and a missing frame that are never drawn), a line, a sheet image, kept media */
function takesOf(plan: Plan): Take[] {
  return [
    take(plan, "f1", "H1-B01", "frame", 1, { handle: { src: "file", path: "c:/kit/frames/H1-B01_t1.png" }, width: undefined, height: undefined }),
    take(plan, "f2", "H1-B01", "frame", 2),
    take(plan, "v1", "H1-B01", "video", 1, { settings: { posterKey: "poster:v1" } }),
    take(plan, "x1", "H1-B01", "extra", 1, { settings: { kitPart: "4k" } }),
    take(plan, "m3", "H1-B01", "frame", 3, { status: "missing", handle: undefined }),
    take(plan, "l1", "B-L01", "line", 1),
    take(plan, "s1", "S-01", "image", 1),
    take(plan, "a1", "A-01", "extra", 1),
  ];
}

const ids = (xs: readonly { id: string }[]) => xs.map((x) => x.id);
const byId = (nodes: readonly Node[], id: string) => nodes.find((n) => n.id === id)!;
const edgeShape = (edges: readonly Edge[]) => edges.map((e) => [e.source, e.target, e.targetHandle, (e.data as { kind?: string }).kind, (e.data as { slot?: string }).slot ?? null]);

describe("FR-CMP-02: the canvas drawn from the plan (the builder)", () => {
  it("FR-CMP-02: the same plan always gives the same graph", () => {
    const plan = planOf();
    const takes = takesOf(plan);
    const marks = [mark(plan, "H1-B01", "frame", "approve", 20, { takeId: "f2" })];
    for (const section of ["H1", "B", "cast"]) {
      const a = buildSectionGraph({ plan, takes, marks, section });
      const b = buildSectionGraph({ plan: structuredClone(plan), takes: structuredClone(takes), marks: structuredClone(marks), section });
      expect(JSON.stringify(b), section).toBe(JSON.stringify(a)); // ids, types, positions, edges, data — byte for byte
    }
    const h1 = buildSectionGraph({ plan, takes, marks, section: "H1" });
    // deterministic ids; an id React Flow dislikes is made safe ("H1/B 02" → "H1_B_02")
    expect(ids(h1.nodes)).toEqual([
      "pc-H1-B01-ref-R-PROD",
      "pc-H1-B01-gen-image",
      "pc-H1-B01-take-f1",
      "pc-H1-B01-take-f2",
      "pc-H1-B01-gen-video",
      "pc-H1-B01-take-v1",
      "pc-H1_B_02-ref-R-ROOM",
      "pc-H1_B_02-gen-image",
      "pc-H1_B_02-gen-video",
    ]); // the 4K copy (extra) and the missing frame are not drawn
    expect(h1.nodes.map((n) => n.type)).toEqual(["asset", generatorTypeId("image"), "asset", "asset", generatorTypeId("video"), "asset", "asset", generatorTypeId("image"), generatorTypeId("video")]);
    // the decided layout: references at 0, the image generator at 360, frames from 900 every 200, the video generator after max(frames, 2) columns + 160, its takes after it
    expect(byId(h1.nodes, "pc-H1-B01-ref-R-PROD").position).toEqual({ x: 0, y: 0 });
    expect(byId(h1.nodes, "pc-H1-B01-gen-image").position).toEqual({ x: 360, y: 0 });
    expect(byId(h1.nodes, "pc-H1-B01-take-f1").position).toEqual({ x: 900, y: 0 });
    expect(byId(h1.nodes, "pc-H1-B01-take-f2").position).toEqual({ x: 1100, y: 0 });
    expect(byId(h1.nodes, "pc-H1-B01-gen-video").position).toEqual({ x: 1460, y: 0 });
    expect(byId(h1.nodes, "pc-H1-B01-take-v1").position).toEqual({ x: 2000, y: 0 });
    expect(byId(h1.nodes, "pc-H1_B_02-gen-image").position).toEqual({ x: 360, y: 460 }); // row 2 = 380 + 80 below
    // every card says where in the plan it comes from
    expect(byId(h1.nodes, "pc-H1-B01-take-f1").data).toMatchObject({ planId: plan.id, slotId: "H1-B01", takeId: "f1", part: "frame", kind: "image", path: "c:/kit/frames/H1-B01_t1.png", name: "H1-B01 · frame 1 · H1-B01_t1.png", needsProbe: true }); // a file not read yet: the app's probe makes its poster (the name carries the file's extension for it)
    expect(byId(h1.nodes, "pc-H1-B01-take-v1").data).toMatchObject({ planId: plan.id, takeId: "v1", kind: "video", blobKey: "bytes:v1", posterKey: "poster:v1", width: 1080, height: 1920 });
    expect(byId(h1.nodes, "pc-H1-B01-take-v1").data).not.toHaveProperty("needsProbe"); // stored bytes: nothing to read
    expect(byId(h1.nodes, "pc-H1-B01-ref-R-PROD").data).toMatchObject({ planId: plan.id, slotId: "H1-B01", refId: "R-PROD", role: "product", path: "c:/kit/refs/bottle.png" });
    expect(byId(h1.nodes, "pc-H1-B01-gen-image").data).toMatchObject({ planId: plan.id, slotId: "H1-B01", part: "frame", prompt: "A bottle on a table", aspect: "9:16" });
    expect(byId(h1.nodes, "pc-H1-B01-gen-video").data).toMatchObject({ planId: plan.id, slotId: "H1-B01", part: "video", prompt: "The bottle turns slowly", mode: "frames" });
    // kept media never reaches a canvas: the assets section is not a section to draw; the sheets' section is
    expect(drawnSections(plan).map((s) => s.id)).toEqual(["H1", "B", "cast"]);
    expect(buildSectionGraph({ plan, takes, marks, section: "assets" })).toEqual({ nodes: [], edges: [] });
  });

  it("FR-CMP-02: every arrow comes from a slot's typed references and its approved frame", () => {
    const plan = planOf();
    const takes = takesOf(plan);
    const approved = [mark(plan, "H1-B01", "frame", "pick", 19, { takeId: "f1", by: "agent" }), mark(plan, "H1-B01", "frame", "approve", 20, { takeId: "f2" })];
    const h1 = buildSectionGraph({ plan, takes, marks: approved, section: "H1" });
    // the product reference → the image generator's ref port; the APPROVED frame → the video generator's first frame; nothing else
    expect(edgeShape(h1.edges)).toEqual([
      ["pc-H1-B01-ref-R-PROD", "pc-H1-B01-gen-image", "ref", "ref", null],
      ["pc-H1-B01-take-f2", "pc-H1-B01-gen-video", "frameFirst", "ref", "first"],
      ["pc-H1_B_02-ref-R-ROOM", "pc-H1_B_02-gen-image", "ref", "ref", null],
    ]);
    expect(ids(h1.edges)).toEqual(["pe-pc-H1-B01-ref-R-PROD-pc-H1-B01-gen-image-ref", "pe-pc-H1-B01-take-f2-pc-H1-B01-gen-video-frameFirst", "pe-pc-H1_B_02-ref-R-ROOM-pc-H1_B_02-gen-image-ref"]);
    for (const e of h1.edges) expect(e.data).toMatchObject({ kind: "ref", planId: plan.id, slotId: expect.any(String), deletable: false });
    // every arrow ends on a port its target declares
    for (const e of h1.edges) {
      const target = byId(h1.nodes, e.target);
      expect(getNodeType(target.type)!.ports.some((p) => p.id === e.targetHandle && p.direction === "in"), e.id).toBe(true);
    }
    // only a pick: the picked frame feeds the video; no decision: no frame arrow at all
    const picked = buildSectionGraph({ plan, takes, marks: [approved[0]], section: "H1" });
    expect(edgeShape(picked.edges)[1]).toEqual(["pc-H1-B01-take-f1", "pc-H1-B01-gen-video", "frameFirst", "ref", "first"]);
    expect(buildSectionGraph({ plan, takes, marks: [], section: "H1" }).edges.map((e) => e.targetHandle)).toEqual(["ref", "ref"]);
    // a cleared pick feeds nothing
    expect(buildSectionGraph({ plan, takes, marks: [approved[0], mark(plan, "H1-B01", "frame", "clear", 21)], section: "H1" }).edges).toHaveLength(2);
    // the body: an avatar line's MASTER reference → the video generator's first frame (no image generator); a b-roll's references → its image generator
    const body = buildSectionGraph({ plan, takes, marks: [], section: "B" });
    expect(edgeShape(body.edges)).toEqual([
      ["pc-B-L01-ref-R-MASTER", "pc-B-L01-gen-video", "frameFirst", "ref", "first"],
      ["pc-B-B01-ref-R-HOST", "pc-B-B01-gen-image", "ref", "ref", null],
      ["pc-B-B01-ref-R-ROOM", "pc-B-B01-gen-image", "ref", "ref", null],
    ]);
    expect(body.nodes.some((n) => n.id === "pc-B-L01-gen-image")).toBe(false);
    expect(byId(body.nodes, "pc-B-L01-gen-video").position).toEqual({ x: 1460, y: 0 }); // the same column as a b-roll's video generator
    expect(byId(body.nodes, "pc-B-L01-ref-R-HOST").position).toEqual({ x: 0, y: 220 }); // references stack 220 apart
    expect(byId(body.nodes, "pc-B-B01-gen-image").position).toEqual({ x: 360, y: 520 }); // row 1 is max(380, 2 × 220) = 440 high
    // a line slot with only a cast reference: the cast feeds the first frame
    const castOnly = planOf({ slots: [slot("L2", "B", "line", 0, { refs: [{ refId: "R-HOST", role: "cast" }] })] });
    expect(edgeShape(buildSectionGraph({ plan: castOnly, takes: [], marks: [], section: "B" }).edges)).toEqual([["pc-L2-ref-R-HOST", "pc-L2-gen-video", "frameFirst", "ref", "first"]]);
  });

  it("FR-CMP-02: a rebuild keeps moved positions and the takes", async () => {
    const h = await harness();
    const plan = planOf({ projectId: h.projectId, slots: [slot("H1-B01", "H1", "broll", 0, { refs: [{ refId: "R-PROD", role: "product" }] })] });
    const takes = [take(plan, "t1", "H1-B01", "frame", 1), take(plan, "t2", "H1-B01", "frame", 2), take(plan, "v1", "H1-B01", "video", 1)];
    await h.seed(plan, takes);
    await h.activate();
    const T1 = "pc-H1-B01-take-t1";

    // the first drawing: a NEW canvas, drawn closed (the free canvas stays open), recorded in the plan
    const first = ok(await h.call("plan.buildCanvas", { planId: plan.id, section: "H1" })) as { canvases: { section: string; canvasId: string; nodes: number; edges: number; created: boolean; redrawn: boolean; name: string }[] };
    expect(first.canvases).toEqual([{ section: "H1", name: "Test ad · Hook 1 (plan)", canvasId: expect.any(String), nodes: 6, edges: 1, created: true, redrawn: true }]);
    const canvasId = first.canvases[0].canvasId;
    expect(canvasStore.getState().id).toBe("free1");
    expect(((ok(await h.call("plan.get", { planId: plan.id })) as { plan: Plan }).plan.canvases)).toEqual({ H1: canvasId });
    const stored = (await getStorage().loadCanvas(canvasId))!;
    expect(stored).toMatchObject({ schemaVersion: SCHEMA_VERSION, projectId: h.projectId, derivedFrom: { planId: plan.id, section: "H1", builtAt: expect.any(Number) } });
    // nothing changed: nothing is written again
    expect((ok(await h.call("plan.buildCanvas", { planId: plan.id })) as typeof first).canvases).toEqual([{ ...first.canvases[0], created: false, redrawn: false }]);

    // the person opens it and moves a take; a person approves the second frame
    ok(await h.call("workspace.switchCanvas", { canvasId }, "ui"));
    expect(isDerivedCanvasOpen()).toBe(true);
    canvasStore.getState().onNodesChange([{ type: "position", id: T1, position: { x: 4000, y: 4000 }, dragging: false }]);
    ok(await h.call("node.rename", { nodeId: T1, name: "the good one" }, "ui")); // data edits stay free on a derived canvas
    canvasStore.getState().updateNodeData("pc-H1-B01-take-t2", { avgColor: "#203040" }); // what the canvas learned about the file (a probe's colour)
    ok(await h.call("plan.approve", { takeId: "t2" }, "ui"));

    // the redraw lands on the OPEN canvas: the moved card stays where the person put it, the arrow from the approved frame appears
    const second = ok(await h.call("plan.buildCanvas", { planId: plan.id })) as typeof first;
    expect(second.canvases[0]).toMatchObject({ canvasId, created: false, redrawn: true, nodes: 6, edges: 2 });
    let s = canvasStore.getState();
    expect(s.id).toBe(canvasId);
    expect(byId(s.nodes, T1).position).toEqual({ x: 4000, y: 4000 });
    expect(byId(s.nodes, "pc-H1-B01-take-t2").position).toEqual({ x: 1100, y: 0 });
    expect(edgeShape(s.edges)).toContainEqual(["pc-H1-B01-take-t2", "pc-H1-B01-gen-video", "frameFirst", "ref", "first"]);
    expect(byId(s.nodes, T1).data).toMatchObject({ name: "the good one", takeId: "t1" }); // the person's rename survives the redraw…
    expect(byId(s.nodes, "pc-H1-B01-take-t2").data).toMatchObject({ avgColor: "#203040", name: "H1-B01 · frame 2" }); // …and so does what the canvas learned about the same file
    const rev = s.rev;
    expect((ok(await h.call("plan.buildCanvas", { planId: plan.id })) as typeof first).canvases[0].redrawn).toBe(false); // the open canvas already is the drawing: nothing written
    expect(canvasStore.getState().rev).toBe(rev);

    // a third frame arrives (written by another session: the plugin reads its store again)
    const raw = await openPluginDatabase(PRODUCTION_DB, PRODUCTION_DB_SCHEMA);
    await raw.put("takes", take(plan, "t3", "H1-B01", "frame", 3));
    await h.host.setEnabled("production", false);
    await h.host.setEnabled("production", true);
    ok(await h.call("plan.buildCanvas", { planId: plan.id, section: "H1" }));
    s = canvasStore.getState();
    expect(ids(s.nodes).filter((id) => id.includes("-take-"))).toEqual([T1, "pc-H1-B01-take-t2", "pc-H1-B01-take-t3", "pc-H1-B01-take-v1"]); // every take is still there
    expect(byId(s.nodes, T1).position).toEqual({ x: 4000, y: 4000 }); // still where the person put it
    expect(byId(s.nodes, "pc-H1-B01-take-t3").position).toEqual({ x: 1300, y: 0 });
    expect(byId(s.nodes, "pc-H1-B01-gen-video").position).toEqual({ x: 1660, y: 0 }); // not moved by anyone: it follows the layout (three frame columns now)

    // a canvas with a live run on one of its cards is never redrawn
    const held = h.runs.createRun({ kind: "ingest.probe", label: "reading", nodeIds: [T1], canvasId });
    expect(await h.call("plan.buildCanvas", { planId: plan.id })).toMatchObject({ ok: false, error: { code: "BUSY" } });
    h.runs.transition(held.runId, "cancelled");

    // closed again: the redraw reads the STORED canvas (in the canvas lane) and still keeps the move
    ok(await h.call("workspace.switchCanvas", { canvasId: "free1" }, "ui"));
    ok(await h.call("plan.approve", { takeId: "t3" }, "ui"));
    const closed = ok(await h.call("plan.buildCanvas", { planId: plan.id })) as typeof first;
    expect(closed.canvases[0]).toMatchObject({ canvasId, redrawn: true, created: false });
    const again = (await getStorage().loadCanvas(canvasId))!;
    expect(byId(again.nodes, T1).position).toEqual({ x: 4000, y: 4000 });
    expect(edgeShape(again.edges)).toContainEqual(["pc-H1-B01-take-t3", "pc-H1-B01-gen-video", "frameFirst", "ref", "first"]);
    expect(movedPositions(again.nodes as Node[])).toEqual(new Map([[T1, { x: 4000, y: 4000 }]]));
    await h.close();
  });

  it("FR-CMP-02: workspace.list and graph.get say a canvas is drawn from a plan (an agent knows before it acts)", async () => {
    const h = await harness();
    const plan = planOf({ projectId: h.projectId });
    await h.seed(plan, takesOf(plan));
    await h.activate();
    const built = ok(await h.call("plan.buildCanvas", { planId: plan.id })) as { canvases: { section: string; canvasId: string }[]; skipped: { section: string; why: string }[] };
    expect(built.canvases.map((c) => c.section)).toEqual(["H1", "B", "cast"]);
    expect(built.skipped).toEqual([{ section: "assets", why: expect.stringContaining("kept media") }]);
    const list = ok(await h.call("workspace.list", {})) as { canvases: { id: string; derivedFrom?: unknown }[] };
    expect(list.canvases.find((c) => c.id === "free1")).not.toHaveProperty("derivedFrom");
    for (const c of built.canvases) expect(list.canvases.find((x) => x.id === c.canvasId)?.derivedFrom).toEqual({ planId: plan.id, section: c.section });
    expect(ok(await h.call("graph.get", {}))).not.toHaveProperty("derivedFrom"); // the free canvas
    ok(await h.call("workspace.switchCanvas", { canvasId: built.canvases[0].canvasId }, "ui"));
    expect(ok(await h.call("graph.get", {}))).toMatchObject({ derivedFrom: { planId: plan.id, section: "H1", builtAt: expect.any(Number) } });
    expect((ok(await h.call("system.snapshot", {})) as { canvas: unknown }).canvas).toMatchObject({ derivedFrom: { planId: plan.id, section: "H1" } }); // what the agent's get_graph returns
    // and a structure command there is refused, as the flag says
    expect(await h.call("canvas.addTextNote", { pos: { x: 0, y: 0 } })).toMatchObject({ ok: false, error: { code: "DERIVED_CANVAS" } });
    // asked for the kept media alone: refused, with the sentence
    expect(await h.call("plan.buildCanvas", { planId: plan.id, section: "assets" })).toMatchObject({ ok: false, error: { code: "REJECTED" } });
    await h.close();
  });
});

describe("FR-CMP-04: the chain of a take", () => {
  it("FR-CMP-04: a take's chain lists references, prompt, model, rules, checks ran and not run, and notes", () => {
    const plan = planOf();
    const takes = [
      take(plan, "f1", "H1-B01", "frame", 1),
      take(plan, "f2", "H1-B01", "frame", 2),
      take(plan, "v1", "H1-B01", "video", 1, { prompt: "The bottle turns slowly", model: "video-model-a", settings: { durationSec: 4 }, cost: { amount: 10, unit: "credits", simulated: true }, runId: "run_v1", source: "replay", refsUsed: ["R-PROD", "f2"] }),
    ];
    const v1 = takes[2];
    const marks = [
      mark(plan, "H1-B01", "frame", "approve", 20, { takeId: "f2", stage: "frames" }),
      mark(plan, "H1-B01", "video", "redo", 30, { takeId: "v1", note: "the bottle turns too fast", stage: "videos" }),
      mark(plan, "H1-B01", "video", "note", 31, { takeId: "v1", by: "agent", note: "made again at half speed" }),
      mark(plan, "H1_B 02", "video", "approve", 32, { takeId: "other" }), // another slot's
    ];
    const verdict = (checkId: string, answer: Verdict["answer"], at: number, over: Partial<Verdict> = {}): Verdict => ({ id: `vd_${++seq}`, planId: plan.id, takeId: "v1", checkId, checkVersion: 1, answer, summary: `${checkId} said ${answer}`, evidence: [], notCovered: [], measured: {}, at, ...over });
    const verdicts = [
      verdict("mediaShape", "FAIL", 40),
      verdict("mediaShape", "PASS", 41), // the newer verdict wins
      verdict("noSpeech", "NOT_CHECKED", 42, { summary: "the worker was not running" }),
      verdict("mediaShape", "FAIL", 43, { takeId: "f2" }), // another take's
      verdict("noSpeech", "PASS", 44, { exampleId: "ex_1" }), // a known example, not a take
    ];
    const rule = (id: string, over: Partial<KnowledgeRecord>): KnowledgeRecord => ({ id, kind: "rule", title: `rule ${id}`, text: `text ${id}`, words: [], status: "active", scope: { level: "global" }, binding: { kind: "refusal", blanks: {} }, source: { codes: [] }, createdAt: 1, updatedAt: 1, ...over });
    const rules = [
      rule("r1", { binding: { kind: "refusal", ruleKind: "prompt.forbids", blanks: { words: ["talks"], parts: ["video"] } } }),
      rule("r2", { binding: { kind: "refusal", ruleKind: "prompt.forbids", blanks: { words: ["blurry"], parts: ["frame"] } } }), // another part's
      rule("r3", { binding: { kind: "guidance", blanks: {}, stage: "videos" } }),
      rule("r4", { binding: { kind: "guidance", blanks: {}, stage: "frames" } }), // another stage's
      rule("r5", { status: "dropped" }),
      rule("r6", { binding: { kind: "refusal", ruleKind: "slot.requiresRole", blanks: { slotKind: "line", role: "master" } } }), // another slot kind's
      rule("r7", { kind: "lesson" }),
    ];
    const chain = takeChain({ plan, take: v1, takes, marks, verdicts, rules, checksKnown: ["startFrame", "mediaShape", "noSpeech", "lineWords"] });
    expect(chain.slot).toEqual({ id: "H1-B01", words: "words of H1-B01", idea: "idea of H1-B01", why: "why H1-B01", kind: "broll" });
    expect(chain.part).toBe("video");
    expect(chain.take).toEqual({ id: "v1", n: 1, prompt: "The bottle turns slowly", model: "video-model-a", settings: { durationSec: 4 }, cost: { amount: 10, unit: "credits", simulated: true }, runId: "run_v1", source: "replay" });
    expect(chain.references).toEqual([{ id: "R-PROD", name: "@Bottle", role: "product", used: true }]);
    expect(chain.startFrame).toEqual({ takeId: "f2", approved: true });
    expect(chain.rulesInForce).toEqual([
      { id: "r1", title: "rule r1", binding: "refusal" },
      { id: "r3", title: "rule r3", binding: "guidance" },
    ]);
    expect(chain.checksRan).toEqual([{ checkId: "mediaShape", answer: "PASS", summary: "mediaShape said PASS" }]);
    expect(chain.checksNotRun).toEqual([
      { checkId: "startFrame", why: "It has not run on this take yet." },
      { checkId: "noSpeech", why: "NOT CHECKED: the worker was not running" },
    ]);
    expect(chain.notes).toEqual([
      { kind: "redo", by: "person", note: "the bottle turns too fast", at: 30 },
      { kind: "note", by: "agent", note: "made again at half speed", at: 31 },
    ]);
    // a reference the take used that the slot does not list still shows; the frame it was made from is read from refsUsed first
    const other = takeChain({ plan, take: { ...v1, refsUsed: ["R-HOST", "f1"] }, takes, marks, verdicts: [], rules: [], checksKnown: null });
    expect(other.references).toEqual([
      { id: "R-PROD", name: "@Bottle", role: "product", used: false },
      { id: "R-HOST", name: "@Host", role: "cast", used: true },
    ]);
    expect(other.startFrame).toEqual({ takeId: "f1", approved: false });
    expect(other.checksNotRun.map((c) => c.why)).toEqual(Array(3).fill("The checks plugin (verify) is off."));
    // a take with no file: its checks could not run
    expect(takeChain({ plan, take: { ...v1, status: "missing", handle: undefined }, takes, marks, verdicts: [], rules: [], checksKnown: ["mediaShape"] }).checksNotRun[0]).toEqual({ checkId: "startFrame", why: "The take has no file (missing)." });
  });

  it("FR-CMP-04: plan.showTake opens the take's section canvas on its card; kept media stays in the Storyboard", async () => {
    const h = await harness();
    const plan = planOf({ projectId: h.projectId });
    await h.seed(plan, takesOf(plan));
    await h.activate();
    const shown = ok(await h.call("plan.showTake", { takeId: "f2" }, "keyboard")) as { canvasId: string; nodeId: string };
    expect(shown.nodeId).toBe("pc-H1-B01-take-f2");
    expect(canvasStore.getState().id).toBe(shown.canvasId);
    expect(canvasStore.getState().derivedFrom).toMatchObject({ planId: plan.id, section: "H1" });
    expect(useApp.getState().view).toBe("canvas");
    expect(useApp.getState().pendingFocus).toEqual({ key: "id", value: "pc-H1-B01-take-f2" });
    // a sheet's take opens its own section's canvas
    const sheet = ok(await h.call("plan.showTake", { takeId: "s1" })) as { canvasId: string; nodeId: string };
    expect(sheet.canvasId).not.toBe(shown.canvasId);
    expect(canvasStore.getState().derivedFrom).toMatchObject({ section: "cast" });
    // kept media and a take with no file are refused, with the sentence
    for (const takeId of ["a1", "x1"]) {
      expect(await h.call("plan.showTake", { takeId })).toMatchObject({ ok: false, error: { code: "REJECTED", message: "This take is kept media, not part of the plan's drawing; it stays in the Storyboard." } });
    }
    expect(await h.call("plan.showTake", { takeId: "m3" })).toMatchObject({ ok: false, error: { code: "REJECTED" } });
    expect(await h.call("plan.showTake", { takeId: "nope" })).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    // the chain through the command: the knowledge and verify plugins are off here, and the answer says so
    const chain = ok(await h.call("plan.takeChain", { takeId: "v1" })) as { take: { id: string }; checksNotRun: { checkId: string }[]; unavailable: string[] };
    expect(chain.take.id).toBe("v1");
    expect(chain.checksNotRun.map((c) => c.checkId)).toEqual(["startFrame", "mediaShape", "noSpeech"]);
    expect(chain.unavailable.join(" ")).toMatch(/knowledge/);
    expect(chain.unavailable.join(" ")).toMatch(/verify/);
    await h.close();
  });

  it.skipIf(!exists("D:/Studio/Projects/elwk41/media.json"))("FR-CMP-02: an EL WK 41 section is drawn from the imported kit (read only)", () => {
    const root = "D:/Studio/Projects/elwk41";
    const read = (p: string): unknown => (exists(`${root}/${p}`) ? JSON.parse(readFileSync(`${root}/${p}`, "utf8")) : undefined);
    const files: KitFiles = { project: read("project.json"), plan: read("plan/plan.json"), slots: read("plan/broll/plan_slots.json"), media: read("media.json"), marks: read("review/marks.json"), checks: read("review/checks.json") };
    let n = 0;
    const { plan, takes, marks } = importKit(files, { planId: "plan_elwk41", projectId: "proj_x", root, now: 1_800_000_000_000, newId: () => `id_${++n}` });
    const sections = drawnSections(plan);
    expect(sections.some((s) => s.id === "assets")).toBe(false); // the kept media (asset slots) is never drawn
    const counts = sections.map((s) => {
      const g = buildSectionGraph({ plan, takes, marks, section: s.id });
      expect(new Set(ids(g.nodes)).size, s.id).toBe(g.nodes.length);
      for (const e of g.edges) expect(g.nodes.some((x) => x.id === e.source) && g.nodes.some((x) => x.id === e.target), e.id).toBe(true);
      return `${s.id}: ${g.nodes.length} cards, ${g.edges.length} arrows`;
    });
    const p1 = buildSectionGraph({ plan, takes, marks, section: "P1" });
    expect(JSON.stringify(buildSectionGraph({ plan, takes, marks, section: "P1" }))).toBe(JSON.stringify(p1));
    console.log(`EL WK 41 drawn: ${counts.join(" · ")}`);
    expect(p1.nodes.length).toBeGreaterThan(0);
  });
});

// ── the real host, the core commands and the controller (fake IndexedDB) ──
function exists(p: string): boolean {
  try {
    readFileSync(p, "utf8");
    return true;
  } catch {
    return false;
  }
}

const ok = (r: { ok: boolean; value?: unknown; error?: unknown }): unknown => {
  if (!r.ok) throw new Error(`command failed: ${JSON.stringify(r.error)}`);
  return r.value;
};

async function harness() {
  resetUi();
  resetSurfaces();
  const p = useProjects.getState();
  const projectId = (await p.createProject(`Plan canvas ${++seq}`, "Ai UGC"))!;
  p.openProject(projectId);
  const storage = getStorage();
  const free: CanvasDoc = { schemaVersion: SCHEMA_VERSION, id: "free1", name: "Free", projectId, viewport: { x: 0, y: 0, zoom: 1 }, nodes: [], edges: [], updatedAt: 1 };
  await storage.saveCanvas(free);
  await storage.setIndex({ order: ["free1"], activeId: "free1" });
  useApp.getState().setCanvases((await storage.listCanvases()).filter((m) => m.projectId === projectId), "free1");
  canvasStore.getState().loadDoc(free);
  useApp.getState().setView(production.manifest.contributes.tabs![0].id); // the person is on the Storyboard

  const bus = createCommandBus();
  registerCoreCommands(bus);
  bus.setHooks({ availability: () => ({ canvasOpen: canvasStore.getState().id !== null, projectOpen: true }), isDerivedCanvasOpen });
  const hub = createEventHub();
  const runs = createRunRegistry({ hub });
  const host = createPluginHost({
    bus,
    hub,
    runs,
    media: createMediaService(),
    settings: createSettingsService(),
    kernel: { getRuns: () => runs.getRuns(), getSnapshot: () => ({}) as never },
    log: () => {},
    toast: () => {},
    blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
    nodeComponents: { register: () => () => {} },
    project: { current: () => useProjects.getState().activeId, subscribe: () => () => {} },
  });
  return {
    bus,
    host,
    runs,
    projectId,
    async seed(plan: Plan, takes: Take[], marks: Mark[] = []) {
      const raw = await openPluginDatabase(PRODUCTION_DB, PRODUCTION_DB_SCHEMA);
      await raw.put("plans", plan);
      for (const t of takes) await raw.put("takes", t);
      for (const m of marks) await raw.put("marks", m);
    },
    async activate() {
      host.register(production.manifest, production.activate, { trust: "core", origin: "bundled" });
      await host.activateAll();
      expect(host.list().find((x) => x.manifest.id === "production")?.status).toBe("active");
    },
    call: (name: string, params: unknown, source: "ui" | "agent" | "keyboard" = "agent") => bus.dispatch(name, params, { source }),
    async close() {
      await host.deactivate("production"); // the registries are global: leave nothing for the next host in this file
      useProjects.getState().closeProject();
    },
  };
}
