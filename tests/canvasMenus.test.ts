/**
 * The canvas's right-click menus, pinned (rebuild step C1). The builders moved
 * verbatim out of FlowCanvas into src/canvas/canvasMenus.ts; this file pins what
 * they offer for each kind of selection: every row's label, danger flag and
 * submenu, and the command (name + params) each row dispatches when chosen.
 * A deliberate menu change updates the snapshot in the same commit and says why.
 *
 * The plugins that add rows or commands are armed through a real plugin host on
 * the app's own command bus (python-models, studio, sequence-node, the Flow
 * media doors). Choosing a row never runs a handler: the bus's dispatch is
 * replaced by a recorder. When the move was made, every case here (and 63 more
 * selection x clipboard combinations) was compared row by row with the menus the
 * old inline FlowCanvas code opened: identical.
 */
import "fake-indexeddb/auto";
import type { Edge, Node } from "@xyflow/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { commandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { createPluginHost } from "../src/kernel/plugins/host";
import { eventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { resetUi } from "../src/kernel/registry/ui";
import { resetInspectorSections } from "../src/kernel/registry/inspectorSections";
import { canvasStore } from "../src/state/canvasStore";
import { useApp, type CtxMenuItem } from "../src/state/appStore";
import { useProjects } from "../src/projects/projectsStore";
import { clearAdjustClipboard, copyAdjust } from "../src/inspector/nodeEdits";
import * as studio from "../src/plugins/studio";
import * as sequenceNode from "../src/plugins/sequence-node";
import * as pythonModels from "../src/plugins/python-models";
import { manifest as flowManifest } from "../src/plugins/google-flow-nodes/manifest";
import { registerFlowMediaCommands } from "../src/plugins/google-flow-nodes/media";
import { resetStudioForTests } from "../src/plugins/studio/store";
import { edgeMenu, nodeMenu, paneMenu, selectionMenu } from "../src/canvas/canvasMenus";
import { imageModelViews, videoModelViews } from "../src/plugins/gen-kit/catalog";
import "../src/canvas/nodeManifests";

let host: ReturnType<typeof createPluginHost> | null = null;
const calls: unknown[] = [];

beforeAll(async () => {
  resetUi();
  resetInspectorSections();
  resetStudioForTests();
  useProjects.setState({ activeId: "p-menus" });
  registerCoreCommands(commandBus);
  commandBus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });
  host = createPluginHost({
    bus: commandBus,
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
  host.register(pythonModels.manifest, pythonModels.activate, { trust: "core", origin: "bundled", enabled: true });
  host.register(studio.manifest, studio.activate, { trust: "core", origin: "bundled", enabled: true });
  host.register(sequenceNode.manifest, sequenceNode.activate, { trust: "core", origin: "bundled", enabled: true });
  host.register(flowManifest, async (ctx) => { registerFlowMediaCommands(ctx); return () => {}; }, { trust: "core", origin: "bundled" }); // the provider itself is armed by tests/setup.ts
  await host.activateAll();
  // choosing a row records the command instead of running it
  vi.spyOn(commandBus, "dispatch").mockImplementation(async (name: string, params?: unknown, opts?: { source?: string }) => {
    calls.push([name, params ?? null, opts?.source ?? null]);
    return { ok: true, value: undefined } as never;
  });
});

afterAll(async () => {
  vi.restoreAllMocks();
  await host?.deactivate("google-flow-nodes");
  await host?.deactivate("sequence-node");
  await host?.deactivate("studio");
  await host?.deactivate("python-models");
  host = null;
});

/* ------------------------------------------------------------------ the fixture canvas */

const at = (x: number, y: number) => ({ x, y });
function card(id: string, type: string, data: Record<string, unknown>, extra: Partial<Node> = {}): Node {
  return { id, type, position: at(0, 0), data, ...extra } as Node;
}
const BASE: Node[] = [
  card("v1", "asset", { kind: "video", status: "ready", name: "Clip one", blobKey: "k-v1", width: 1920, height: 1080 }),
  card("v2", "asset", { kind: "video", status: "ready", name: "Clip two", path: "C:/media/two.mp4", width: 1080, height: 1920 }),
  card("a1", "asset", { kind: "audio", status: "ready", name: "Song", blobKey: "k-a1" }),
  card("i1", "asset", { kind: "image", status: "ready", name: "Still one", blobKey: "k-i1" }),
  card("i2", "asset", { kind: "image", status: "ready", name: "Still two with a very long name that is cut", blobKey: "k-i2", liked: true }),
  card("gi", "genImage", { status: "ready", genId: "g1", batchId: "b1", seq: 0, name: "Hero", blobKey: "k-gi", runId: "run-7", provider: { id: "google-flow", mediaId: "m-1", projectId: "p1" } }),
  card("gp", "genImage", { status: "ready", genId: "g1", batchId: "b2", seq: 1, name: "Pile", blobKey: "k-gp", stacked: true, dimmed: true }),
  card("gv", "genVideo", { status: "ready", genId: "g2", batchId: "b3", seq: 0, name: "Made clip", blobKey: "k-gv" }),
  card("gx", "genImage", { status: "error", genId: "g1", batchId: "b4", seq: 0, name: "Failed" }),
  card("ig", "flow.imageGen", { prompt: "a cat", batch: 1 }),
  card("vg", "flow.videoGen", { prompt: "a dog", batch: 2, durationSec: 8 }),
  card("t1", "text", { text: "a note" }),
  card("s1", "seq.sequence", { name: "Cut A", sequenceId: "seq-a" }),
  card("u1", "bench.retiredPlugin", { anything: 1 }),
];

function load(selected: string[]): void {
  const nodes = BASE.map((n) => ({ ...n, selected: selected.includes(n.id) }));
  canvasStore.getState().mutate(() => ({ nodes, edges: [] }), { snapshot: false });
}
const byId = (id: string) => canvasStore.getState().nodes.find((n) => n.id === id)!;

/** a menu as data: each row's label, danger, submenu, and what choosing it dispatches */
async function shape(items: CtxMenuItem[]): Promise<unknown[]> {
  const out: unknown[] = [];
  for (const it of items) {
    const row: Record<string, unknown> = { label: it.label };
    if (it.danger) row.danger = true;
    if (it.hint) row.hint = it.hint;
    if (it.children) row.children = await shape(it.children);
    else if (it.run) {
      calls.length = 0;
      useApp.getState().setPromptAppend(null);
      it.run();
      for (let i = 0; i < 4; i++) await Promise.resolve(); // a row may chain a second command (.then)
      row.dispatches = [...calls];
      const append = useApp.getState().promptAppend;
      if (append) row.promptAppend = append.ids;
    }
    out.push(row);
  }
  return out;
}

/**
 * The model rows come from the ACTIVE provider's catalog (models.json): their names
 * and ids become placeholders, so a new model does not churn the pins (the rows'
 * count and order still follow the catalog, as the menu does).
 */
async function pinned(items: CtxMenuItem[]): Promise<unknown> {
  let json = JSON.stringify(await shape(items));
  const models = [...videoModelViews().map((m, i) => [m, `video model ${i + 1}`] as const), ...imageModelViews().map((m, i) => [m, `image model ${i + 1}`] as const)];
  for (const [m, token] of models) {
    json = json.split(JSON.stringify(m.name)).join(JSON.stringify(`<${token}>`));
    json = json.split(JSON.stringify(m.id)).join(JSON.stringify(`<${token} id>`));
  }
  return JSON.parse(json);
}

beforeEach(() => {
  clearAdjustClipboard();
  useApp.getState().setPromptAppend(null);
});

/* ------------------------------------------------------------------ the pins */

describe("a card's right-click menu (nodeMenu)", () => {
  const CASES: [name: string, clicked: string, selected: string[]][] = [
    ["a ready video, nothing selected", "v1", []],
    ["a ready video inside a selection of two videos", "v1", ["v1", "v2"]],
    ["a ready video with an unselected click beside a selection", "v2", ["v1"]],
    ["a ready audio card", "a1", []],
    ["one image", "i1", []],
    ["two images selected", "i1", ["i1", "i2"]],
    ["a generated image with a run and a provider media id", "gi", []],
    ["a dimmed pile", "gp", []],
    ["a generated video", "gv", []],
    ["a failed generated image", "gx", []],
    ["an image generator alone", "ig", []],
    ["an image generator, not selected, beside a selected video generator", "ig", ["vg"]],
    ["both generators and an image selected", "vg", ["ig", "vg", "i1"]],
    ["a text note", "t1", []],
    ["a sequence card", "s1", []],
    ["an unknown (placeholder) card", "u1", []],
    ["a mixed selection of everything", "v1", BASE.map((n) => n.id)],
  ];
  for (const [name, clicked, selected] of CASES) {
    it(name, async () => {
      load(selected);
      expect(await pinned(nodeMenu(byId(clicked), at(120, 340)))).toMatchSnapshot();
    });
  }

  it("with a grade on the clipboard, a media selection offers the paste (a whole grade, then two copied parameters)", async () => {
    load(["v1", "v2", "t1"]);
    copyAdjust("v1");
    expect(await pinned(nodeMenu(byId("v2"), at(10, 10)))).toMatchSnapshot();
    clearAdjustClipboard();
    copyAdjust("v1", canvasStore, ["lightness.exposure", "color.temp"]);
    expect(await pinned(nodeMenu(byId("v2"), at(10, 10)))).toMatchSnapshot();
  });

  it("literal rows a person relies on", async () => {
    load([]);
    const video = nodeMenu(byId("v1"), at(0, 0)).map((i) => i.label);
    expect(video.slice(0, 3)).toEqual(["Like", "Fullscreen", "Send to Library"]); // the card wears no heart / fullscreen button: the menu offers them first
    expect(video.at(-1)).toBe("Delete");
    load(["v1", "v2"]);
    expect(nodeMenu(byId("v1"), at(0, 0)).at(-1)).toMatchObject({ label: "Delete 2 node(s)", danger: true });
    load([]);
    const pile = nodeMenu(byId("gp"), at(0, 0)).map((i) => i.label);
    expect(pile.slice(0, 2)).toEqual(["Expand pile", "Delete unselected"]);
    const gen = nodeMenu(byId("gi"), at(0, 0)).map((i) => i.label);
    expect(gen).toContain("Show run");
    expect(gen).toContain("Re-run with same settings");
  });
});

describe("the selection box's right-click menu (selectionMenu)", () => {
  const CASES: [name: string, boxed: string[]][] = [
    ["two videos", ["v1", "v2"]],
    ["two generators and an image", ["ig", "vg", "i1"]],
    ["a video generator and two images (frames offered)", ["vg", "i1", "i2"]],
    ["a text note alone", ["t1"]],
    ["a mixed selection of everything", BASE.map((n) => n.id)],
  ];
  for (const [name, boxed] of CASES) {
    it(name, async () => {
      load(boxed);
      expect(await pinned(selectionMenu(boxed.map(byId)))).toMatchSnapshot();
    });
  }
});

describe("the arrow's and the pane's right-click menus", () => {
  it("an arrow offers Delete connection", async () => {
    const edge = { id: "e1", source: "v1", target: "vg" } as Edge;
    expect(await shape(edgeMenu(edge))).toEqual([{ label: "Delete connection", danger: true, dispatches: [["canvas.deleteEdge", { edgeId: "e1" }, "ui"]] }]);
  });
  it("the pane offers a text label at the clicked flow position", async () => {
    expect(await shape(paneMenu({ x: 40, y: -12 }))).toEqual([{ label: "Add text", dispatches: [["canvas.addTextNote", { pos: { x: 40, y: -12 } }, "ui"]] }]);
  });
});
