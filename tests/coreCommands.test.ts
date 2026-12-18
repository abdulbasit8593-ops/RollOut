/**
 * The core command registry: every spec-named command exists, is describable,
 * and the handlers behave over the live canvasStore (Node, fake-indexeddb).
 */
import "fake-indexeddb/auto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { runRegistry } from "../src/kernel/runs/runRegistry";
import { registerTab } from "../src/kernel/registry/ui";
import { useApp } from "../src/state/appStore";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { canvasStore } from "../src/state/canvasStore";
import { useProjects } from "../src/projects/projectsStore";
import { COMMAND_NAME_RE, describeCommand } from "../src/kernel/protocol/commands";
import { expandBuiltIn } from "../src/kernel/services/recipesStore";
import { assertPayloadSerializable } from "../src/kernel/protocol/events";
import { SCHEMA_VERSION } from "../src/types";
import { KEY_ACTIONS } from "../src/shortcuts/keymap";

const bus = createCommandBus();
registerCoreCommands(bus);
const doc = () => ({ schemaVersion: SCHEMA_VERSION, id: "c-cmd", name: "cmd", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });

beforeEach(() => canvasStore.getState().loadDoc(doc()));

const EXPECTED = [
  "canvas.ingestFiles", "canvas.importViaPicker", "canvas.addGenerator", "canvas.addTextNote", "canvas.deleteSelection", "canvas.deleteNodes",
  "canvas.duplicateSelection", "canvas.selectAll", "canvas.clearSelection", "canvas.undo", "canvas.redo", "canvas.connect", "canvas.deleteEdge",
  "canvas.copySelection", "canvas.pasteGraph", "canvas.nudgeSelection", "canvas.setNodeParams", "canvas.commitPrompt", "canvas.renameNode", "canvas.appendPrompts",
  "gen.run", "gen.newGeneratorFrom", "gen.addReferenceUploads", "gen.setFrameUpload", "gen.assignFrame", "gen.assignFrameFromSpec",
  "gen.spawnFrameGenerators", "gen.spawnIngredientGenerators", "gen.togglePick", "debug.toggleHud", "debug.perf", "workspace.exportCanvasJson", "workspace.importCanvasJson", "gen.toggleLike", "gen.expandStack",
  "gen.expandBatch", "gen.recollapseBatch", "gen.deleteUnpicked", "gen.expandRefs", "gen.collapseRefs", "gen.rerun",
  "workspace.createCanvas", "workspace.switchCanvas", "workspace.duplicateCanvas", "workspace.deleteCanvas", "workspace.renameCanvas",
  "workspace.jumpToCanvas", "workspace.cycleCanvas", "workspace.list",
  "project.list", "project.enter", "project.create", "project.delete", "project.leave",
  "view.set", "view.revealNode", "tool.set", "view.fitAll", "view.focusWorkflow", "view.zoomToSelection", "view.zoomIn", "view.zoomOut", "view.zoomTo", "view.zoomAt", "view.zoomToRect",
  "help.toggleCheatsheet", "help.togglePalette",
  "docs.setMasterPromptText", "docs.printJson", "docs.buildCanvases",
  // FP2-2: the Documents tab as commands
  "docs.list", "docs.get", "docs.create", "docs.importText", "docs.importKitDoc", "docs.updateKitInstructions", "docs.rename", "docs.setWordRange", "docs.addGroup", "docs.deleteGroup",
  "docs.addLine", "docs.deleteLine", "docs.setLineText", "docs.splitLine", "docs.mergeLine", "docs.moveLine", "docs.splitGroup", "docs.markBroll", "docs.unmarkBroll", "docs.assignClip",
  "docs.setActiveBroll", "docs.setLineDuration", "docs.setLineModel", "docs.addExtra", "docs.removeExtra", "docs.addMasterPrompt", "docs.setMasterPrompt",
  "docs.deleteMasterPrompt", "docs.focusGroup", "docs.delete", "docs.aiStructure", "docs.exportJson",
  "history.undo", "history.redo", // FP2-4: the focused surface's undo
  "graph.get", "system.status", "commands.list",
  "run.cancel", "run.cancelAll", "run.show", "system.snapshot",
  "nodes.describe",
  "settings.describe", "settings.get", "settings.set", "secrets.set", "secrets.clear", "secrets.has",
  "theme.list", "theme.set", "engine.setMode",
  "plugins.list", "plugins.consent", "plugins.enable", "plugins.disable", "plugins.install", "plugins.uninstall", "plugins.reload",
  "recipes.list", "recipes.apply", "recipes.save", "recipes.delete",
  "worker.kill",
  "node.rename", "node.setTags", "trim.set", "speed.set", "inspector.toggle", "inspector.setTab", "inspector.toggleSub", "inspector.toggleAdjust", "inspector.reveal", "media.screenshot", "inspector.setAdjustTab", "media.fullscreen", "media.exitFullscreen", // FP1-2
  "adjust.set", "adjust.reset", "adjust.setEnabled", "adjust.copy", "adjust.paste", // FP1-3
  "sidebar.setPanel", "sidebar.toggle", "nav.search", "nav.select", "nav.focusNode", // FP1-4
  "spend.approve", "spend.list", "spend.revoke", // the harness's spend gate (core change 3)
  "spend.ledger", "spend.unfinished", "spend.resolve", "spend.reconcile", // the ledger and request numbers (increment 2)
];

describe("core command registry", () => {
  it("registers every command the spec names, with valid names and describable schemas", () => {
    const names = bus.listCommands().map((d) => d.name);
    expect([...names].sort()).toEqual([...EXPECTED].sort()); // set equality: a new command must be listed here too
    for (const n of names) expect(n).toMatch(COMMAND_NAME_RE);
    for (const n of names) expect(() => describeCommand(bus.getSpec(n)!)).not.toThrow();
  });

  it("queries are agentVisible and undo:none; picker commands are hidden from agents; undo/redo never snapshot", () => {
    for (const q of ["graph.get", "workspace.list", "system.status", "system.snapshot", "commands.list", "nodes.describe"]) expect(bus.getSpec(q)).toMatchObject({ undo: "none", agentVisible: true });
    for (const p of ["canvas.importViaPicker", "gen.addReferenceUploads", "gen.setFrameUpload"]) expect(bus.getSpec(p)!.agentVisible).toBe(false);
    expect(bus.getSpec("canvas.undo")!.undo).toBe("none");
    expect(bus.getSpec("canvas.redo")!.undo).toBe("none");
    expect(bus.getSpec("canvas.addGenerator")!.undo).toBe("internal");
  });

  it("Phase 12: run.show and gen.rerun posture — agent-visible provenance surfaces", () => {
    expect(bus.getSpec("run.show")).toMatchObject({ agentVisible: true, undo: "none", availableWhen: "projectOpen" });
    expect(bus.getSpec("gen.rerun")).toMatchObject({ agentVisible: true, undo: "internal", availableWhen: "canvasOpen" });
  });

  it("Phase 11: worker.kill posture, and the browser answers NOT_AVAILABLE instead of crashing", async () => {
    expect(bus.getSpec("worker.kill")).toMatchObject({ agentVisible: true, undo: "none", availableWhen: "always" });
    const r = await bus.dispatch("worker.kill", { workerId: "media-worker" }); // isTauri is false under vitest
    expect(!r.ok && r.error.code).toBe("NOT_AVAILABLE");
  });

  it("Phase 10: recipes.* posture — agent-visible, undo:none, apply/save need a project; the built-in names real commands", () => {
    for (const n of ["recipes.list", "recipes.apply", "recipes.save", "recipes.delete"]) {
      expect(bus.getSpec(n), n).toMatchObject({ agentVisible: true, undo: "none" });
    }
    expect(bus.getSpec("recipes.apply")!.availableWhen).toBe("projectOpen");
    expect(bus.getSpec("recipes.save")!.availableWhen).toBe("projectOpen");
    // the shipped recipe must not rot: every expanded step is a registered command
    for (const s of expandBuiltIn("recipe.imageBatch", { prompt: "x", count: 1 })) {
      expect(bus.getSpec(s.name), s.name).toBeDefined();
    }
  });

  it("Phase 8: plugins.* management is UI-only (K17) — a non-UI dispatch is REJECTED before anything loads; plugins.list stays agent-visible", async () => {
    for (const n of ["plugins.consent", "plugins.enable", "plugins.disable", "plugins.install", "plugins.uninstall", "plugins.reload"]) expect(bus.getSpec(n)!.agentVisible).toBe(false);
    expect(bus.getSpec("plugins.list")!.agentVisible).toBe(true);
    const r = await bus.dispatch("plugins.enable", { id: "x" }, { source: "plugin" });
    expect(r).toMatchObject({ ok: false, error: { code: "REJECTED", message: expect.stringContaining("human decision") } });
    // the uninstall confirm must be the plugin id — checked BEFORE the service loads (review round)
    const c = await bus.dispatch("plugins.uninstall", { id: "storm-theme", confirm: "wrong", forgetSecrets: false });
    expect(c).toMatchObject({ ok: false, error: { code: "REJECTED", detail: expect.stringContaining("storm-theme") } });
  });

  it("every KEY_ACTIONS id in the canvas namespace is a registered command (D4)", () => {
    const names = new Set(bus.listCommands().map((d) => d.name));
    for (const a of KEY_ACTIONS) if (a.id.startsWith("canvas.")) expect(names.has(a.id), a.id).toBe(true);
  });

  it("the app hooks route command events into the event hub (the Phase 2 terminal stub is gone)", async () => {
    const { eventHub } = await import("../src/kernel/events/hub");
    const seen: string[] = [];
    const off = eventHub.on("command.*", (e) => seen.push(e.name));
    const fresh = createCommandBus();
    registerCoreCommands(fresh);
    await fresh.dispatch("nope.nope");
    await Promise.resolve();
    expect(seen).toEqual(["command.failed"]);
    off();
  });

  it("registerCoreCommands is idempotent per bus (StrictMode, C2)", () => {
    expect(() => registerCoreCommands(bus)).not.toThrow();
  });

  it("every descriptor is plain data (assertPayloadSerializable) and lists defaulted params as optional (input-mode JSON Schema)", () => {
    for (const d of bus.listCommands()) expect(() => assertPayloadSerializable(d), d.name).not.toThrow();
    const connect = bus.listCommands().find((d) => d.name === "canvas.connect")!.paramsSchema as { required?: string[] };
    expect(connect.required).toEqual(["source", "target"]);
    const paste = bus.listCommands().find((d) => d.name === "canvas.pasteGraph")!.paramsSchema as { required?: string[] };
    expect(paste.required ?? []).toEqual([]);
  });

  it("every description is a real sentence and no command declares undo:boundary (bodies snapshot themselves)", () => {
    for (const d of bus.listCommands()) {
      expect(d.description.length, d.name).toBeGreaterThan(20);
      expect(d.undo, d.name).not.toBe("boundary");
    }
  });
});

describe("the real availability probes (C3)", () => {
  it("canvasOpen needs BOTH a project and a loaded canvas; closing the project gates commands even while the store still holds the canvas; leaveProject resets the store", async () => {
    const real = createCommandBus();
    registerCoreCommands(real); // installs the app probes
    const id = (await useProjects.getState().createProject("Probe", "Ai UGC"))!;
    useProjects.getState().closeProject();
    canvasStore.getState().loadDoc(doc());
    let r = await real.dispatch("canvas.selectAll");
    expect(r.ok).toBe(false); // store holds a canvas, but no project is open
    if (!r.ok) expect(r.error.code).toBe("NOT_AVAILABLE");
    useProjects.getState().openProject(id);
    expect((await real.dispatch("canvas.selectAll")).ok).toBe(true);
    useProjects.getState().closeProject(); // the gate window, C3
    r = await real.dispatch("canvas.selectAll");
    expect(r.ok).toBe(false);
    useProjects.getState().openProject(id);
    const { leaveProject } = await import("../src/state/controller");
    await leaveProject();
    expect(canvasStore.getState().id).toBeNull();
    expect(useProjects.getState().activeId).toBeNull();
    expect((await real.dispatch("system.status")).ok).toBe(true); // always-available commands still work on the gate
  });
});

describe("core commands behave (live canvasStore, probes forced open)", () => {
  const open = createCommandBus();
  registerCoreCommands(open);
  // the real probes would say "no project open" in Node — force them open for the handler tests
  open.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });

  it("canvas.addGenerator → commitPrompt → setNodeParams → undo round-trip; the params whitelist holds", async () => {
    const r = await open.dispatch("canvas.addGenerator", { kind: "imageGen", pos: { x: 10, y: 10 } });
    expect(r.ok).toBe(true);
    const nodeId = (r as { value: { nodeId: string } }).value.nodeId;
    expect((await open.dispatch("canvas.commitPrompt", { nodeId, prompt: "hello" })).ok).toBe(true);
    expect((await open.dispatch("canvas.setNodeParams", { nodeIds: [nodeId], patch: { batch: 3 } })).ok).toBe(true);
    const n = () => canvasStore.getState().nodes.find((x) => x.id === nodeId)!.data as { prompt: string; batch: number };
    expect(n()).toMatchObject({ prompt: "hello", batch: 3 });
    const u = await open.dispatch("canvas.undo"); // undoes the prompt commit (a settings patch never snapshots; only a changed note text does)
    expect(u).toMatchObject({ ok: true, value: { applied: true } });
    expect(n().prompt).toBe("");
    const bad = await open.dispatch("canvas.setNodeParams", { nodeIds: [nodeId], patch: { status: "ready" } });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.code).toBe("BAD_PARAMS");
  });

  it("canvas.deleteNodes / canvas.deleteEdge / canvas.connect report NOT_FOUND, REJECTED and edge ids", async () => {
    // a ready image feeding a video generator's first-frame slot — a legal connection
    canvasStore.getState().mutate(
      (d) => ({ nodes: [...d.nodes, { id: "imgA", type: "asset", position: { x: 0, y: 0 }, width: 200, data: { kind: "image", status: "ready", name: "a.png", path: "/a.png" } }], edges: d.edges }),
      { snapshot: false },
    );
    const a = { value: { nodeId: "imgA" } };
    const b = (await open.dispatch("canvas.addGenerator", { kind: "videoGen", pos: { x: 500, y: 0 } })) as { value: { nodeId: string } };
    const c = await open.dispatch("canvas.connect", { source: a.value.nodeId, target: b.value.nodeId, sourceHandle: "out", targetHandle: "frameFirst" });
    expect(c.ok).toBe(true);
    const edgeId = (c as { value: { edgeId: string } }).value.edgeId;
    expect(canvasStore.getState().edges.map((e) => e.id)).toEqual([edgeId]);
    const dup = await open.dispatch("canvas.connect", { source: a.value.nodeId, target: b.value.nodeId, sourceHandle: "out", targetHandle: "frameFirst" });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.error.code).toBe("REJECTED");
    const illegal = await open.dispatch("canvas.connect", { source: b.value.nodeId, target: a.value.nodeId, sourceHandle: "out", targetHandle: "ref" });
    expect(illegal.ok).toBe(false);
    if (!illegal.ok) expect(illegal.error.code).toBe("REJECTED");
    expect((await open.dispatch("canvas.deleteEdge", { edgeId: "nope" })).ok).toBe(false);
    expect((await open.dispatch("canvas.deleteEdge", { edgeId })).ok).toBe(true);
    expect(canvasStore.getState().edges).toHaveLength(0);
    const d = await open.dispatch("canvas.deleteNodes", { nodeIds: [a.value.nodeId, "ghost"] });
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.error.code).toBe("NOT_FOUND");
    expect((await open.dispatch("canvas.deleteNodes", { nodeIds: [a.value.nodeId] })).ok).toBe(true);
    expect(canvasStore.getState().nodes.map((n) => n.id)).toEqual([b.value.nodeId]);
  });

  it("gen.run refuses non-generators; gen.spawnFrameGenerators runs over the live store", async () => {
    const t = (await open.dispatch("canvas.addTextNote", { pos: { x: 0, y: 0 } })) as { value: { nodeId: string } };
    const r = await open.dispatch("gen.run", { genId: t.value.nodeId });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("NOT_A_GENERATOR");
    canvasStore.getState().mutate(
      (d) => ({ nodes: [...d.nodes, { id: "img", type: "asset", position: { x: 0, y: 300 }, width: 200, data: { kind: "image", status: "ready", name: "a.png", path: "/a.png" } }], edges: d.edges }),
      { snapshot: false },
    );
    expect((await open.dispatch("gen.spawnFrameGenerators", { imageIds: ["img"], slot: "last" })).ok).toBe(true);
    expect(canvasStore.getState().nodes.filter((n) => n.type === "flow.videoGen")).toHaveLength(1);
  });

  it("graph.get returns the compact, serializable view; commands.list only agent-visible ones", async () => {
    await open.dispatch("canvas.addTextNote", { pos: { x: 0, y: 0 } });
    const g = await open.dispatch("graph.get");
    expect(g.ok).toBe(true);
    const v = (g as { value: { nodes: unknown[]; canvasId: string } }).value;
    expect(v.canvasId).toBe("c-cmd");
    expect(v.nodes).toHaveLength(1);
    expect(() => assertPayloadSerializable(v)).not.toThrow();
    const l = (await open.dispatch("commands.list")) as { value: { name: string; agentVisible: boolean }[] };
    expect(l.value.length).toBeGreaterThan(40);
    expect(l.value.every((d) => d.agentVisible)).toBe(true);
  });

  it("project.create refuses disabled categories with CATEGORY_DISABLED; project.enter refuses unknown ids", async () => {
    const r = await open.dispatch("project.create", { name: "x", category: "Claymation" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("CATEGORY_DISABLED");
    const e = await open.dispatch("project.enter", { projectId: "proj_nope" });
    expect(e.ok).toBe(false);
    if (!e.ok) expect(e.error.code).toBe("NOT_FOUND");
    expect(useProjects.getState().activeId).toBeNull();
  });

  it("the action log records whether a command really snapshotted, and keeps params bounded", async () => {
    const g = (await open.dispatch("canvas.addGenerator", { kind: "imageGen", pos: { x: 0, y: 0 } })) as { value: { nodeId: string } };
    expect(open.actionLog.latest()).toMatchObject({ name: "canvas.addGenerator", snapshotted: true });
    await open.dispatch("canvas.commitPrompt", { nodeId: g.value.nodeId, prompt: "" }); // unchanged prompt → the body returns before snapshotting
    expect(open.actionLog.latest()).toMatchObject({ name: "canvas.commitPrompt", ok: true, snapshotted: false });
    await open.dispatch("canvas.selectAll");
    expect(open.actionLog.latest()).toMatchObject({ name: "canvas.selectAll", snapshotted: false });
    const files = Array.from({ length: 500 }, (_, i) => ({ path: `/x/${i}.png`, name: `${i}.png`, ephemeral: false }));
    await open.dispatch("canvas.ingestFiles", { files, origin: { x: 0, y: 0 } });
    const entry = open.actionLog.latest()!;
    expect(entry.name).toBe("canvas.ingestFiles");
    expect(JSON.stringify(entry.params).length).toBeLessThan(1500); // 500 files summarised, not stored
    expect(JSON.stringify(entry.params)).toContain("+495 more");
  });

  it("canvas.deleteNodes removes exactly those nodes and their edges — the selection and other selected edges survive", async () => {
    canvasStore.getState().mutate(
      (d) => ({
        nodes: [
          ...d.nodes,
          { id: "x1", type: "text", position: { x: 0, y: 0 }, data: { text: "" }, selected: true },
          { id: "x2", type: "text", position: { x: 0, y: 0 }, data: { text: "" } },
          { id: "x3", type: "text", position: { x: 0, y: 0 }, data: { text: "" } },
        ],
        edges: [
          ...d.edges,
          { id: "e12", source: "x1", target: "x2", type: "flow", data: { kind: "note" }, selected: true },
          { id: "e23", source: "x2", target: "x3", type: "flow", data: { kind: "note" } },
        ],
      }),
      { snapshot: false },
    );
    expect((await open.dispatch("canvas.deleteNodes", { nodeIds: ["x3"] })).ok).toBe(true);
    const s = canvasStore.getState();
    expect(s.nodes.map((n) => n.id).sort()).toEqual(["x1", "x2"]);
    expect(s.edges.map((e) => e.id)).toEqual(["e12"]); // the selected edge elsewhere survived
    expect(s.nodes.find((n) => n.id === "x1")!.selected).toBe(true); // the selection was not touched
    expect(s.past).toHaveLength(1); // one snapshot
  });

  it("canvas.setNodeParams clamps durationSec to what the video model allows (the wire sends it verbatim)", async () => {
    const v = (await open.dispatch("canvas.addGenerator", { kind: "videoGen", pos: { x: 0, y: 0 } })) as { value: { nodeId: string } };
    expect((await open.dispatch("canvas.setNodeParams", { nodeIds: [v.value.nodeId], patch: { videoModel: "veo-3-1", durationSec: 30 } })).ok).toBe(true);
    const d = canvasStore.getState().nodes.find((n) => n.id === v.value.nodeId)!.data as { durationSec: number };
    expect([4, 6, 8]).toContain(d.durationSec);
  });

  it("gen.assignFrame refuses with NO_SELECTION when no video generator is selected", async () => {
    canvasStore.getState().mutate(
      (d) => ({ nodes: [...d.nodes, { id: "imgF", type: "asset", position: { x: 0, y: 0 }, width: 200, data: { kind: "image", status: "ready", name: "f.png", path: "/f.png" } }], edges: d.edges }),
      { snapshot: false },
    );
    const r = await open.dispatch("gen.assignFrame", { sourceId: "imgF", slot: "first" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("NO_SELECTION");
    expect(canvasStore.getState().past).toHaveLength(0); // no empty undo step
  });

  it("workspace.deleteCanvas needs an explicit mode (a destructive command must not run from a bare Enter)", async () => {
    const r = await open.dispatch("workspace.deleteCanvas");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("BAD_PARAMS");
  });

  it("project.delete refuses the project that is open (PROJECT_OPEN)", async () => {
    const id = (await useProjects.getState().createProject("Open one", "Ai UGC"))!;
    useProjects.getState().openProject(id);
    const r = await open.dispatch("project.delete", { projectId: id });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("PROJECT_OPEN");
    useProjects.getState().closeProject();
    expect((await open.dispatch("project.delete", { projectId: id })).ok).toBe(true);
  });

  it("workspace.deleteCanvas safe on a single-canvas project is refused (D1)", async () => {
    const r = await open.dispatch("workspace.deleteCanvas", { mode: "safe" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("SINGLE_CANVAS");
  });

  it("system.status reads the engine mode and the test-mode flag without touching them", async () => {
    const s = (await open.dispatch("system.status")) as { ok: true; value: { engine: string; testMode: boolean; commands: number } };
    expect(s.ok).toBe(true);
    expect(["placeholder", "flow"]).toContain(s.value.engine);
    expect(s.value.testMode).toBe(true);
    expect(s.value.commands).toBeGreaterThan(40);
  });

  it("docs.setMasterPromptText / docs.buildCanvases report NOT_FOUND for unknown ids (library.* are the Library plugin's since FP1-6 — tests/library.plugin.test.ts)", async () => {
    for (const [name, params] of [
      ["docs.setMasterPromptText", { docId: "d_nope", mpId: "m_nope", text: "x" }],
      ["docs.buildCanvases", { docId: "doc_nope" }],
    ] as const) {
      const r = await open.dispatch(name, params);
      expect(r.ok, name).toBe(false);
      if (!r.ok) expect(r.error.code, name).toBe("NOT_FOUND");
    }
  });
});

// ---------------------------------------------------------------------------
// Phase 12 review round: the two provenance commands get BEHAVIOUR tests, not
// just posture — run.show (live ring, reveal stamp, NOT_FOUND) and gen.rerun
// (reuse-when-unchanged, seed-from-the-CARD, NOT_A_RESULT, the old-video-card
// fallback). Probes forced open, the placeholder engine answers instantly.
// ---------------------------------------------------------------------------

describe("Phase 12: run.show + gen.rerun behave (probes forced open)", () => {
  const open = createCommandBus();
  registerCoreCommands(open);
  open.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });
  // view.set validates against the tab registry — give the Node harness the tab
  const dropTab = registerTab({ id: "processes", title: "Processes", component: null, pluginId: "test" });
  afterAll(() => dropTab());
  const jobsSettle = () => new Promise((r) => setTimeout(r, 25));

  it("run.show finds a live run (active, then recent), stamps the reveal, and NOT_FOUNDs a ghost", async () => {
    runRegistry.reset();
    useApp.getState().setPendingRunReveal(null);
    const live = runRegistry.createRun({ kind: "gen.image", label: "live" });
    const active = await open.dispatch("run.show", { runId: live.runId });
    expect(active.ok && active.value).toEqual({ where: "active" });
    expect(useApp.getState().pendingRunReveal).toBe(live.runId);
    runRegistry.transition(live.runId, "failed", new Error("x"));
    const recent = await open.dispatch("run.show", { runId: live.runId });
    expect(recent.ok && recent.value).toEqual({ where: "recent" });
    const ghost = await open.dispatch("run.show", { runId: "run_ghost" });
    expect(!ghost.ok && ghost.error.code).toBe("NOT_FOUND");
    useApp.getState().setPendingRunReveal(null);
    runRegistry.reset();
  });

  it("gen.rerun reuses an UNCHANGED generator; a drifted one gets a fresh generator seeded from the CARD (batch 1)", async () => {
    const g = await open.dispatch("canvas.addGenerator", { kind: "imageGen", pos: { x: 0, y: 0 } });
    if (!g.ok) throw new Error("addGenerator failed");
    const genId = (g.value as { nodeId: string }).nodeId;
    await open.dispatch("canvas.commitPrompt", { nodeId: genId, prompt: "a red fox" });
    await open.dispatch("gen.run", { genId });
    await jobsSettle();
    const card = canvasStore.getState().nodes.find((n) => n.type === "genImage")!;
    expect(card).toBeTruthy();

    const reuse = await open.dispatch("gen.rerun", { nodeId: card.id });
    expect(reuse.ok && reuse.value).toMatchObject({ genId, created: false });
    await jobsSettle();

    await open.dispatch("canvas.commitPrompt", { nodeId: genId, prompt: "an owl instead" }); // drift
    const seeded = await open.dispatch("gen.rerun", { nodeId: card.id });
    if (!seeded.ok) throw new Error(`seeded rerun failed: ${seeded.error.message}`);
    const sv = seeded.value as { genId: string; created: boolean };
    expect(sv.created).toBe(true);
    expect(sv.genId).not.toBe(genId);
    const fresh = canvasStore.getState().nodes.find((n) => n.id === sv.genId)!;
    expect(fresh.type).toBe("flow.imageGen");
    expect(fresh.data).toMatchObject({ prompt: "a red fox", batch: 1 }); // the CARD's recording, not the drifted generator
    await jobsSettle();

    const bad = await open.dispatch("gen.rerun", { nodeId: genId }); // a generator is not a result card
    expect(!bad.ok && bad.error.code).toBe("NOT_A_RESULT");
  });

  it("gen.rerun on a pre-Phase-12 video card (no recorded aspect/mode) seeds with the narrated defaults", async () => {
    canvasStore.getState().mutate((s) => {
      s.nodes.push({
        id: "oldvid",
        type: "genVideo",
        position: { x: 0, y: 0 },
        data: { status: "ready", genId: "gone", batchId: "b", prompt: "sunset", videoModel: "veo-3-1", durationSec: 8, name: "v", seq: 1 },
      });
    });
    const r = await open.dispatch("gen.rerun", { nodeId: "oldvid" });
    if (!r.ok) throw new Error(`old-video rerun failed: ${r.error.message}`);
    const sv = r.value as { genId: string; created: boolean };
    expect(sv.created).toBe(true); // the original generator is gone
    const fresh = canvasStore.getState().nodes.find((n) => n.id === sv.genId)!;
    expect(fresh.type).toBe("flow.videoGen");
    expect(fresh.data).toMatchObject({ prompt: "sunset", videoModel: "veo-3-1", durationSec: 8, aspect: "9:16", mode: "frames", batch: 1 });
    await jobsSettle();
  });
});
