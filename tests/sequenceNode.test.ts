/**
 * The sequence-node plugin (2026-09-17), headless through the plugin host
 * with the Studio plugin beside it: seq.create makes a sequence card beside
 * the first video with the videos as clips (its document tagged with the
 * card), seq.addTo appends to the current one (audio to the audio track),
 * seq.setCurrent opens the strip under the canvas on it, seq.new makes an
 * empty card, the right-click rows come from the node-menu registry, and a
 * video wired into the card joins it. The pure helpers are checked first.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { createPluginHost } from "../src/kernel/plugins/host";
import { eventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { nodeMenuItems, resetUi } from "../src/kernel/registry/ui";
import { mediaTypeOf, previewFor, resetInspectorSections } from "../src/kernel/registry/inspectorSections";
import { getNodeType } from "../src/kernel/registry/nodeTypes";
import { isDisplayable } from "../src/preview/displayable";
import { isMediaReady } from "../src/kernel/media/pool";
import { canvasStore } from "../src/state/canvasStore";
import { useProjects } from "../src/projects/projectsStore";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";
import { CORE_PLUGINS } from "../src/plugins/registerCore";
import * as studio from "../src/plugins/studio";
import * as sequenceNode from "../src/plugins/sequence-node";
import { NODE_SEQUENCE } from "../src/plugins/sequence-node/manifest";
import { currentSequenceNode, nextSequenceNodeName, sequenceIdOfNode, useSequenceNodes } from "../src/plugins/sequence-node/store";
import { resetStudioForTests } from "../src/plugins/studio/store";
import { useTimeline } from "../src/plugins/studio/timeline/store";
import { useCanvasTimeline } from "../src/plugins/studio/canvasSequences";
import { mainTrack } from "../src/plugins/studio/timeline/model";
import "../src/canvas/nodeManifests";

const video = (id: string, x: number) => ({ id, type: "genVideo", position: { x, y: 0 }, width: 200, height: 300, data: { name: `Video ${id}`, blobKey: `genvid:${id}`, durationSec: 5, posterKey: `p:${id}` } });
const audio = (id: string) => ({ id, type: "py.audio", position: { x: 0, y: 400 }, width: 300, height: 150, data: { name: `Audio ${id}`, kind: "audio", blobKey: "genvid:v1", sourceNodeId: "v1", durationSec: 5 } });
const doc = (): CanvasDoc => ({ schemaVersion: SCHEMA_VERSION, id: "c-seq", name: "seq", nodes: [video("v1", 0), video("v2", 300), audio("a1")] as never, edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });

let live: ReturnType<typeof createPluginHost> | null = null;

async function makeHost() {
  resetUi();
  resetInspectorSections();
  resetStudioForTests();
  useProjects.setState({ activeId: "p-seq" });
  const bus = createCommandBus();
  registerCoreCommands(bus);
  bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }), emit: (name, payload, ctx) => void eventHub.emit(name as never, payload, ctx) });
  const host = createPluginHost({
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
  host.register(studio.manifest, studio.activate, { trust: "core", origin: "bundled", enabled: true });
  host.register(sequenceNode.manifest, sequenceNode.activate, { trust: "core", origin: "bundled", enabled: true });
  await host.activateAll();
  live = host;
  return { bus, host };
}

beforeEach(() => canvasStore.getState().loadDoc(doc()));
afterEach(async () => {
  await live?.deactivate("sequence-node");
  await live?.deactivate("studio");
  live = null;
});

describe("the pure helpers", () => {
  it("names, the current card, the document of a card", () => {
    expect(nextSequenceNodeName([])).toBe("Sequence 01");
    expect(nextSequenceNodeName(["Sequence 01", "sequence 02"])).toBe("Sequence 03");
    const cards = [{ id: "s1", type: NODE_SEQUENCE, data: { sequenceId: "d1" } }, { id: "s2", type: NODE_SEQUENCE, data: { sequenceId: "d2" } }, { id: "v", type: "genVideo", data: {} }];
    expect(currentSequenceNode(cards, "s2", NODE_SEQUENCE)?.id).toBe("s2");
    expect(currentSequenceNode(cards, "gone", NODE_SEQUENCE)).toBeNull(); // two cards, none remembered: no guess
    expect(currentSequenceNode(cards.slice(0, 1), null, NODE_SEQUENCE)?.id).toBe("s1"); // the only one
    expect(sequenceIdOfNode(cards[0])).toBe("d1");
    expect(sequenceIdOfNode(cards[2])).toBeNull();
  });
  it("the plugin is a core plugin", () => {
    expect(CORE_PLUGINS.some((p) => p.manifest.id === "sequence-node")).toBe(true);
  });
});

describe("the commands", () => {
  it("seq.create: a sequence card beside the first video, its document tagged with the card, the videos as main-track clips, current at once; the Inspector preview registry knows the card", async () => {
    const { bus } = await makeHost();
    const r = await bus.dispatch("seq.create", { nodeIds: ["v1", "v2", "not-a-node"] });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const { nodeId, sequenceId } = (r as { value: { nodeId: string; sequenceId: string } }).value;
    const card = canvasStore.getState().nodes.find((n) => n.id === nodeId)!;
    expect(card.type).toBe(NODE_SEQUENCE);
    expect(card.position.x).toBeGreaterThan(200); // right of v1
    expect(card.data).toMatchObject({ sequenceId, name: "Sequence 01" });
    expect(card.data).not.toHaveProperty("status"); // S7: no constant status word (the manifest's defaults carry none either)
    expect([card.width, card.height]).toEqual([280, 360]); // F5: the declared box (createNode), never a literal
    const d = useTimeline.getState().docs.find((x) => x.id === sequenceId)!;
    expect(d.origin).toEqual({ canvasId: "c-seq", nodeId });
    expect(mainTrack(d)!.clips.map((c) => c.nodeId)).toEqual(["v1", "v2"]);
    expect(useSequenceNodes.getState().currentId).toBe(nodeId);
    expect(useCanvasTimeline.getState()).toMatchObject({ open: true, activeId: sequenceId });
    expect(previewFor({ id: card.id, type: card.type, data: card.data as Record<string, unknown> })?.id).toBe("sequence-player");
    expect((await bus.dispatch("seq.create", { nodeIds: ["nothing"] })).ok).toBe(false);
  });
  it("seq.addTo appends to the current card (audio on the audio track); seq.setCurrent opens the strip on a card; seq.new makes an empty card without the popup", async () => {
    const { bus } = await makeHost();
    const first = ((await bus.dispatch("seq.create", { nodeIds: ["v1"] })) as { value: { nodeId: string; sequenceId: string } }).value;
    const add = await bus.dispatch("seq.addTo", { nodeIds: ["v2", "a1"] });
    expect(add.ok, JSON.stringify(add)).toBe(true);
    expect((add as { value: unknown }).value).toEqual({ sequenceId: first.sequenceId, added: 2 });
    const d = useTimeline.getState().docs.find((x) => x.id === first.sequenceId)!;
    expect(mainTrack(d)!.clips.map((c) => c.nodeId)).toEqual(["v1", "v2"]);
    expect(d.tracks.find((t) => t.kind === "audio")!.clips.map((c) => [c.nodeId, c.kind])).toEqual([["a1", "audio"]]);
    const empty = await bus.dispatch("seq.new", { pos: { x: 900, y: 0 }, pick: false });
    expect(empty.ok, JSON.stringify(empty)).toBe(true);
    const e = (empty as { value: { nodeId: string; sequenceId: string } }).value;
    expect((canvasStore.getState().nodes.find((n) => n.id === e.nodeId)!.data as { name: string }).name).toBe("Sequence 02");
    expect(useSequenceNodes.getState().currentId).toBe(e.nodeId);
    // back to the first card
    const cur = await bus.dispatch("seq.setCurrent", { nodeId: first.nodeId });
    expect(cur.ok).toBe(true);
    expect(useSequenceNodes.getState().currentId).toBe(first.nodeId);
    expect(useCanvasTimeline.getState().activeId).toBe(first.sequenceId);
    expect(useTimeline.getState().activeId).toBe(first.sequenceId);
    expect((await bus.dispatch("seq.setCurrent", { nodeId: "v1" })).ok).toBe(false); // not a sequence card
  });
  it("a sequence card is not displayable media (isDisplayable is false): its out port carries a 'sequence', not an image / video / audio — fullscreen and the sibling ring skip it (pinned before the canvas rebuild)", async () => {
    const { bus } = await makeHost();
    expect(getNodeType(NODE_SEQUENCE)?.ports.find((p) => p.direction === "out")?.dataType).toBe("sequence");
    const r = await bus.dispatch("seq.create", { nodeIds: ["v1"] });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const card = canvasStore.getState().nodes.find((n) => n.id === (r as { value: { nodeId: string } }).value.nodeId)!;
    expect(card.data).not.toHaveProperty("status"); // S7: the constant word is gone — the answer below did not ride it
    expect(mediaTypeOf({ id: card.id, type: card.type, data: card.data as Record<string, unknown> })).toBeNull();
    expect(isDisplayable(card)).toBe(false);
    expect(isDisplayable({ id: "s", type: NODE_SEQUENCE, data: {} })).toBe(false);
    // S4b / S7: readiness is a fact, not a word — dropping the card's old constant word changed no answer
    expect(isMediaReady(card)).toBe(false); // it names no bytes of its own
    expect(isDisplayable({ ...card, data: { ...(card.data as Record<string, unknown>), status: undefined } })).toBe(false);
    expect(previewFor({ id: card.id, type: card.type, data: card.data as Record<string, unknown> })).not.toBeNull(); // its player is a registered preview, which still does not make it displayable media
    // the cards it is made of stay displayable
    expect(isDisplayable(canvasStore.getState().nodes.find((n) => n.id === "v1")!)).toBe(true);
  });
  it("the right-click rows come from the registry, and a video wired into the card joins it", async () => {
    const { bus } = await makeHost();
    const like = (id: string) => {
      const n = canvasStore.getState().nodes.find((x) => x.id === id)!;
      return { id: n.id, type: n.type, data: n.data as Record<string, unknown> };
    };
    // before any card: one row, "Edit in sequence ▸", with only "New sequence" inside
    const before = nodeMenuItems({ clicked: like("v1"), nodes: [like("v1"), like("v2")] });
    expect(before.map((i) => i.label)).toEqual(["Edit in sequence (2)"]);
    expect(before[0].children!.map((i) => i.label)).toEqual(["New sequence"]);
    const first = ((await bus.dispatch("seq.create", { nodeIds: ["v1"] })) as { value: { nodeId: string; sequenceId: string } }).value;
    const rows = nodeMenuItems({ clicked: like("v2"), nodes: [like("v2")] });
    expect(rows.map((i) => i.label)).toEqual(["Edit in sequence"]);
    expect(rows[0].children!.map((i) => i.label)).toEqual(["New sequence", "● Sequence 01"]); // the current card is marked
    expect(nodeMenuItems({ clicked: like(first.nodeId), nodes: [like(first.nodeId)] }).map((i) => i.label)).toEqual(["Open this sequence", "Add videos…", "Open in the Studio"]);
    // a wire into the card
    eventHub.emit("canvas.edgeCreated", { edgeId: "e1", source: "v2", target: first.nodeId, kind: "ref" }, { canvasId: "c-seq" });
    await new Promise((r) => setTimeout(r, 20));
    const d = useTimeline.getState().docs.find((x) => x.id === first.sequenceId)!;
    expect(mainTrack(d)!.clips.map((c) => c.nodeId)).toEqual(["v1", "v2"]);
  });

  it("a card saved with an older name takes its sequence's name when its canvas opens (C7: the Studio no longer re-reads its documents on every open)", async () => {
    const { bus } = await makeHost();
    const r = await bus.dispatch("seq.create", { nodeIds: ["v1"] });
    const { nodeId } = (r as { value: { nodeId: string } }).value;
    canvasStore.getState().updateNodeData(nodeId, { name: "Old name" }); // as saved before a rename made while another canvas was open
    eventHub.emit("canvas.opened", { canvasId: "c-seq", name: "seq", nodes: 4 }, { canvasId: "c-seq", projectId: "p-seq" });
    await new Promise((res) => setTimeout(res, 0));
    expect((canvasStore.getState().nodes.find((n) => n.id === nodeId)!.data as { name?: string }).name).toBe("Sequence 01");
  });
});
