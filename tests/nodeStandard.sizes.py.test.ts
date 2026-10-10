/**
 * The python-models cards on the node shell (the node standard S7 — rebuild
 * step F4).
 *
 * - `py.audio` declares a fixed 300x150 card: a bar header (Waveform, the
 *   derived name, the `py.audioChips` chips), no status pill, its persisted
 *   waveform through the shell's media layer (CardWave — `sourceFallback`
 *   draws its video's bytes while it carries none), no badge.
 * - `py.transcribe` declares a fixed 320x156 card: a bar header, the ALWAYS
 *   status pill with the verb "Transcribing", a status block, an actions row, the settings bar and a
 *   TranscribeLive whose Run / Cancel follow the run registry
 *   (`status.live`); a transcriber saved mid-run reads Interrupted with Run
 *   enabled.
 * - `py.transcript` is the CAPTIONS card: a fixed 320x200 box, no media layer
 *   (never the video again), the first subtitle lines in its still, Copy /
 *   Save in its live foot; its chip is ONE
 *   cached `<canvas>` bitmap (no span per word), the lit word moves from the
 *   hover clock imperatively.
 * - Every py creator ends with the derived box and handles (py.addNode,
 *   py.extractAudio, py.transcribeVideos, py.insertAudioNode, placeTranscript,
 *   duplicate / paste, a legacy load); SIZES is gone.
 */
import "fake-indexeddb/auto";
import { rewriteStatusWords } from "../src/storage/migrations";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlowProvider, type Node, type NodeProps } from "@xyflow/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { createPluginHost } from "../src/kernel/plugins/host";
import { eventHub } from "../src/kernel/events/hub";
import { runRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { getNodeType } from "../src/kernel/registry/nodeTypes";
import { bodyRect, portLayout, sizeDeps, sizeFor, sizeOfPolicy } from "../src/kernel/registry/nodeGeometry";
import { SizePolicySchema } from "../src/kernel/protocol/nodeUi";
import { createNode, handlesFor, rendersOnShell } from "../src/canvas/createNode";
import { nodeTypesTable, registerNodeComponent } from "../src/canvas/nodeComponents";
import { NodeShell } from "../src/canvas/shell/NodeShell";
import { displayName } from "../src/canvas/displayName";
import { copySelection, pasteGraph } from "../src/canvas/clipboard";
import { canvasStore } from "../src/state/canvasStore";
import { useProjects } from "../src/projects/projectsStore";
import { migrateDoc } from "../src/storage/migrations";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";
import { manifest, activate } from "../src/plugins/python-models";
import { placeTranscript } from "../src/plugins/python-models/executor";
import { audioChips, transcriptChips } from "../src/plugins/python-models/chips";
import { captionsFoot, captionsView, cueTime } from "../src/plugins/python-models/nodes/CaptionsStill";
import { transcribeStatusLine } from "../src/plugins/python-models/nodes/TranscribeStill";
import type { NodeRunView } from "../src/kernel/runs/nodeView";
import type { Word } from "../src/plugins/python-models/transcript";
import "../src/canvas/nodeManifests";

const RAW = import.meta.glob(["/src/**/*.{ts,tsx}"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const code = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

const doc = (nodes: Node[] = [], edges: CanvasDoc["edges"] = []): CanvasDoc => ({ schemaVersion: SCHEMA_VERSION, id: "c-py-sizes", name: "py", projectId: "p", viewport: { x: 0, y: 0, zoom: 1 }, nodes, edges, updatedAt: 0 });
const st = () => canvasStore.getState();
const byId = (id: string) => st().nodes.find((n) => n.id === id)!;
const ofType = (t: string) => st().nodes.filter((n) => n.type === t);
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

const bus = createCommandBus();
registerCoreCommands(bus);
bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }), emit: (name, payload, ctx) => void eventHub.emit(name as never, payload, ctx) });
const host = createPluginHost({
  bus,
  hub: eventHub,
  runs: runRegistry,
  media: createMediaService(),
  settings: createSettingsService(),
  kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
  log: () => {},
  toast: () => {},
  blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
  nodeComponents: { register: (name, comp) => registerNodeComponent(name, comp) },
  openCanvasId: () => canvasStore.getState().id,
});

beforeAll(async () => {
  host.register(manifest, activate, { trust: "core", origin: "bundled", enabled: true });
  await host.activateAll();
});
afterAll(async () => {
  await host.deactivate("python-models");
});
beforeEach(() => {
  runRegistry.reset();
  useProjects.setState({ activeId: "p-py" });
  st().loadDoc(doc());
});
afterEach(() => runRegistry.reset());

function propsOf(n: Node, over: Partial<NodeProps> = {}): NodeProps {
  return { id: n.id, type: n.type ?? "default", data: n.data, selected: !!n.selected, dragging: false, draggable: true, selectable: true, deletable: true, isConnectable: true, zIndex: 0, positionAbsoluteX: 0, positionAbsoluteY: 0, width: n.width, height: n.height, ...over } as NodeProps;
}
const renderCard = (n: Node, over: Partial<NodeProps> = {}) => renderToStaticMarkup(createElement(ReactFlowProvider, null, createElement(NodeShell as never, propsOf(n, over) as never)));
const elements = (html: string) => (html.match(/<[a-zA-Z]/g) ?? []).length;
/** tests/nodeStandard.budget.test.ts STILL_BUDGET (copied: importing a test file runs its tests) */
const STILL_BUDGET = 16;

const video = (id: string, data: Record<string, unknown> = {}, pos = { x: 0, y: 0 }): Node => createNode("asset", pos, { kind: "video", name: `${id}.mp4`, path: `C:/${id}.mp4`, width: 1920, height: 1080, durationSec: 12, ...data }, { id });
const words = (n: number): Word[] => Array.from({ length: n }, (_, i) => ({ text: `w${i}`, start: i * 0.4, end: i * 0.4 + 0.3 }));

describe("the python cards declare their card", () => {
  it("py.audio: fixed 300x150, a bar header with the chips function, no pill, the waveform (with the source fallback), the note badge, still + live bodies", () => {
    const m = getNodeType("py.audio")!;
    expect(m.ui.size).toEqual({ mode: "fixed", w: 300, h: 150 });
    expect(m.ui.header).toEqual({ variant: "bar", icon: "Waveform", title: "displayName", chipsFn: "py.audioChips" });
    expect(m.ui.status).toEqual({ pill: "none" });
    expect(m.ui.media).toEqual({ picture: "none", hover: "none", wave: true, sourceFallback: true });
    expect(m.ui.badges).toBeUndefined(); // nothing attaches to a card
    expect([m.ui.component, m.ui.still]).toEqual(["AudioLive", "AudioStill"]);
  });

  it("py.transcribe: fixed 320x156, a bar header, the ALWAYS pill with the verb Transcribing, no badge", () => {
    const m = getNodeType("py.transcribe")!;
    expect(m.ui.size).toEqual({ mode: "fixed", w: 320, h: 156 });
    expect(m.ui.header).toEqual({ variant: "bar", icon: "Microphone", title: "displayName" });
    expect(m.ui.status).toEqual({ pill: "always", verb: "Transcribing" });
    expect(m.ui.badges).toBeUndefined(); // nothing attaches to a card
    expect([m.ui.component, m.ui.still]).toEqual(["TranscribeLive", "TranscribeStill"]);
    // its title: an empty generator that puts out neither image nor video names its type (never "Untitled image generator")
    expect(displayName({ id: "t", type: "py.transcribe", data: {} })).toEqual({ text: "Transcribe", derived: true });
  });

  it("py.transcript: the Captions card — a fixed 320x200 box, the bar header with the words chip, NO media layer, out port transcript (never the video again)", () => {
    const m = getNodeType("py.transcript")!;
    expect(m.name).toBe("Captions");
    expect(m.ui.size).toEqual({ mode: "fixed", w: 320, h: 200 });
    expect(m.ui.header).toEqual({ variant: "bar", icon: "ClosedCaptioning", title: "displayName", chipsFn: "py.transcriptChips" });
    expect(m.ui.status).toEqual({ pill: "none" });
    expect(m.ui.media).toBeUndefined();
    expect(m.ui.badges).toBeUndefined(); // nothing attaches to a card
    expect(m.ports.find((x) => x.id === "out")).toMatchObject({ dataType: "transcript", direction: "out" });
    for (const [w, h] of [[1920, 1080], [1080, 1920]] as const) expect(sizeFor(m, { width: w, height: h }), `${w}x${h}`).toEqual({ w: 320, h: 200 }); // an old card's mirrored size changes nothing
    expect(bodyRect(m, { w: 320, h: 200 }, {})).toEqual({ x: 0, y: 28, w: 320, h: 172 });
    expect([...sizeDeps(m)]).toEqual([]);
  });

  it("the width rule: a fixed width, the height from the clamped ratio plus the chrome rows (a bar header is inside it); the schema refuses a bad one", () => {
    const rule = { mode: "width" as const, w: 200, ratio: { fromData: ["w", "h"] as [string, string], fallback: 1, clamp: [0.5, 2] as [number, number] }, chrome: { top: 10, bottom: 20 } };
    expect(sizeOfPolicy(rule, { w: 400, h: 200 })).toEqual({ w: 200, h: 100 + 30 });
    expect(sizeOfPolicy(rule, { w: 100, h: 900 })).toEqual({ w: 200, h: 400 + 30 }); // clamped at 0.5
    expect(sizeOfPolicy(rule, {}, { headerBar: true })).toEqual({ w: 200, h: 200 + 30 }); // the bar does not add
    expect(SizePolicySchema.safeParse(rule).success).toBe(true);
    expect(SizePolicySchema.safeParse({ ...rule, w: 0 }).success).toBe(false);
    expect(SizePolicySchema.safeParse({ mode: "width", w: 200 }).success).toBe(false); // a ratio is required
  });

  it("the React Flow table routes all three to the one NodeShell", () => {
    const t = nodeTypesTable();
    for (const id of ["py.audio", "py.transcribe", "py.transcript"]) expect(t[id], id).toBe(NodeShell);
  });

  it("the chips functions: the Audio card's muted / speed / volume / length, the transcript's language / words / vocals (pure)", () => {
    expect(audioChips({ id: "a", type: "py.audio", data: { durationSec: 83 } }).map((c) => c.label)).toEqual(["1:23"]);
    expect(audioChips({ id: "a", type: "py.audio", data: { muted: true, speed: 1.5, volume: 0.7, mediaDurationSec: 10 } }).map((c) => [c.id, c.label])).toEqual([
      ["muted", "muted"],
      ["speed", "1.5×"],
      ["volume", "70%"],
      ["duration", "0:10"],
    ]);
    expect(audioChips({ id: "a", type: "py.audio", data: {} })).toEqual([]);
    expect(transcriptChips({ id: "t", type: "py.transcript", data: { language: "en", words: words(3), vocalsSeparated: true } }).map((c) => c.label)).toEqual(["EN · 3 words · vocals"]); // ONE chip: the still tier is budgeted
    expect(transcriptChips({ id: "t", type: "py.transcript", data: { words: words(1) } }).map((c) => c.label)).toEqual(["1 word"]);
  });
});

describe("every py creator ends with the derived box", () => {
  it("py.addNode (both types, selected), py.extractAudio and py.transcribeVideos: createNode's boxes, the chain placed from them", async () => {
    const a = await bus.dispatch("py.addNode", { type: "py.transcribe", pos: { x: 0, y: 0 } });
    const b = await bus.dispatch("py.addNode", { type: "py.audio", pos: { x: 0, y: 400 } });
    expect(a.ok && b.ok, JSON.stringify([a, b])).toBe(true);
    const tr = byId((a as { value: { nodeId: string } }).value.nodeId);
    expectDerived(tr);
    expect(box(tr)).toEqual([320, 156]);
    expect(tr.data).toEqual({ model: "auto", language: "auto", separateVocals: "auto" }); // S7: no status word in the defaults
    const au = byId((b as { value: { nodeId: string } }).value.nodeId);
    expectDerived(au);
    expect(box(au)).toEqual([300, 150]);
    expect(au.selected).toBe(true);
    expect(tr.selected).toBe(false);

    st().mutate((d) => ({ nodes: [...d.nodes, video("v1", {}, { x: 1000, y: 0 }), video("v2", {}, { x: 1000, y: 800 })], edges: d.edges }), { snapshot: false });
    const ex = await bus.dispatch("py.extractAudio", { nodeIds: ["v1"] });
    expect(ex.ok, JSON.stringify(ex)).toBe(true);
    const tv = await bus.dispatch("py.transcribeVideos", { nodeIds: ["v2"], run: false });
    expect(tv.ok, JSON.stringify(tv)).toBe(true);
    for (const n of [...ofType("py.audio"), ...ofType("py.transcribe")]) expectDerived(n);
    const { audioNodeIds, transcriberIds } = (tv as { value: { audioNodeIds: string[]; transcriberIds: string[] } }).value;
    const v2 = byId("v2");
    expect(byId(audioNodeIds[0]).position).toEqual({ x: v2.position.x + (v2.width ?? 0) + 60, y: v2.position.y });
    expect(byId(transcriberIds[0]).position).toEqual({ x: byId(audioNodeIds[0]).position.x + 300 + 60, y: v2.position.y }); // right of the 300 px Audio card
    expect(byId(audioNodeIds[0]).data).toMatchObject({ kind: "audio", sourceNodeId: "v2", path: "C:/v2.mp4" });
    expect(byId(audioNodeIds[0]).data).not.toHaveProperty("status"); // S7: ready = the mirrored handle
  });

  it("py.insertAudioNode (the automatic Audio card) and placeTranscript (the Word-timeline card) end with the derived box", async () => {
    st().loadDoc(doc([video("v", {}, { x: 0, y: 0 }), createNode("py.transcribe", { x: 900, y: 0 }, {}, { id: "t" })]));
    st().mutate((d) => ({ nodes: d.nodes, edges: [...d.edges, { id: "e1", type: "flow", source: "v", sourceHandle: "out", target: "t", targetHandle: "in", data: { kind: "ref", deletable: true, tone: "normal" } } as never] }), { snapshot: false });
    const ins = await bus.dispatch("py.insertAudioNode", { edgeId: "e1" });
    expect(ins.ok, JSON.stringify(ins)).toBe(true);
    const audio = byId((ins as { value: { audioNodeId: string } }).value.audioNodeId);
    expectDerived(audio);
    const v = byId("v");
    expect(audio.position.x).toBe(Math.round((v.position.x + (v.width ?? 0) + 900) / 2 - 150)); // centred between the two, from its declared width
    const id = placeTranscript("t", byId("v"), { language: "en", languageProb: 1, durationSec: 12, model: "base", words: words(5), segments: [] });
    const card = byId(id);
    expectDerived(card);
    expect(box(card)).toEqual([320, 200]); // the captions card's fixed box, whatever the video's ratio
    expect(card.position).toEqual({ x: 900 + 320 + 60, y: 0 }); // right of the transcriber's declared 320 px box
  });

  it("duplicate, copy / paste and a legacy load (the old SIZES boxes, the old transcript formula, a stored measurement) end with the derived box; data untouched", () => {
    const legacy = (id: string, type: string, data: Record<string, unknown>, size: Partial<Node>): Node => ({ id, type, position: { x: 0, y: 0 }, data, ...size });
    const nodes = [
      legacy("tr", "py.transcribe", { model: "auto" }, { width: 290, height: 214 }),
      legacy("au", "py.audio", { name: "a · audio", sourceNodeId: "gone", kind: "audio" }, { width: 300, height: 150, measured: { width: 302, height: 151 } }),
      legacy("tx", "py.transcript", { width: 1080, height: 1920, words: [] }, { width: 320, height: 448 }),
      legacy("tx2", "py.transcript", { words: [] }, {}),
    ];
    const before = nodes.map((n) => n.data);
    st().loadDoc(migrateDoc(doc(nodes)));
    for (const n of st().nodes) expectDerived(n);
    expect(st().nodes.map(box)).toEqual([[320, 156], [300, 150], [320, 200], [320, 200]]); // an old transcriber / word-timeline box loads as the declared box
    expect(st().nodes.map((n) => n.data)).toEqual(before);
    st().mutate((d) => ({ nodes: d.nodes.map((n) => ({ ...n, selected: n.id === "tx" || n.id === "tr" })), edges: d.edges }), { snapshot: false });
    st().duplicateSelected();
    copySelection("nodes");
    pasteGraph("selection", { x: 900, y: 900 });
    expect(st().nodes.length).toBeGreaterThanOrEqual(8);
    for (const n of st().nodes) expectDerived(n);
    for (const n of st().serialize().nodes) expect("measured" in n || "handles" in n).toBe(false);
  });
});

describe("the tiers", () => {
  const connected = (tr: Node): CanvasDoc => doc([video("v"), createNode("py.audio", { x: 300, y: 0 }, { sourceNodeId: "v", path: "C:/v.mp4" }, { id: "a" }), tr], [{ id: "e", type: "flow", source: "a", sourceHandle: "out", target: tr.id, targetHandle: "in", data: { kind: "ref" } } as never]);

  it("a transcriber saved mid-run by an old build (its 'running' word migrated into an interrupted lastRun, no run) reads Interrupted — the pill and the status line — and Run is ENABLED", () => {
    const saved = rewriteStatusWords({ status: "running", progressPct: 40, progressNote: "segment 3" }, 1); // what the v13 migration loads
    st().loadDoc(connected(createNode("py.transcribe", { x: 700, y: 0 }, saved, { id: "t" })));
    const still = renderCard(byId("t"));
    expect(still).toContain("Interrupted");
    expect(still).not.toContain("Transcribing");
    expect(still).toContain("The app closed before this finished. Run again.");
    expect(still).toContain('class="py-tx-main" data-tone="warn"');
    expect(still).not.toContain("py-tx-run"); // a resting card has no Run (nor has a resting generator)
    const live = renderCard(byId("t"), { selected: true });
    expect(live.match(/py-tx-choice nodrag"(?![^>]*disabled)/g)).toHaveLength(3); // three popover fields (never a native select), unlocked
    expect(live).toMatch(/<button class="py-tx-run nodrag"(?![^>]*disabled)/);
    expect(live).not.toContain("py-tx-cancel");
  });

  it("a LIVE run on the transcriber (the registry): the pill says Transcribing, Run is disabled, Cancel shows, the fields are locked", () => {
    st().loadDoc(connected(createNode("py.transcribe", { x: 700, y: 0 }, {}, { id: "t" })));
    const r = runRegistry.createRun({ kind: "py.transcribe", label: "t", nodeId: "t", canvasId: st().id!, verb: "Transcribing" });
    runRegistry.attachCancel(r.runId, () => {});
    runRegistry.started(r.runId);
    runRegistry.progress(r.runId, 42, "segment 12");
    const live = renderCard(byId("t"), { selected: true });
    expect(live).toContain("Transcribing 42%"); // the pill
    expect(live).toContain("Transcribing · 42%"); // the status block's headline
    expect(live).toContain("segment 12");
    expect(live).toMatch(/class="py-tx-main"[^>]*data-pct=""[^>]*style="--pct:42"/); // the determinate track along the block's bottom
    expect(live).toMatch(/class="status-ring" style="--pct:42"/); // the pill's determinate ring in the glyph's place
    expect(live).toMatch(/<button class="py-tx-run nodrag"[^>]*disabled/);
    expect(live).toContain("py-tx-cancel");
    expect(live.match(/py-tx-choice nodrag" disabled/g)).toHaveLength(3); // the three fields locked while the run is live
    expect(live).not.toContain("<select");
    expect(renderCard(byId("t"))).not.toContain("py-tx-run");
  });

  it("an idle transcriber with no source: Idle, the hint; the still is the status block and the bar as static pills (no button, no track); the live adds Run, off", () => {
    st().loadDoc(doc([createNode("py.transcribe", { x: 0, y: 0 }, {}, { id: "t" })]));
    const still = renderCard(byId("t"));
    expect(still).toContain("Idle");
    expect(still).toContain("Connect a video");
    expect(still).toContain("Its Audio card appears between them; then press Run");
    expect(still).toContain('class="gen-bar py-tx-bar"><span class="gen-pill strong has-chev">Auto model</span><span class="gen-pill has-chev">Auto-detect</span><span class="gen-pill has-chev">Vocals: auto</span>');
    expect(still).not.toMatch(/<select|<button|data-pct|py-tx-run/);
    expect(elements(still), still).toBeLessThanOrEqual(STILL_BUDGET);
    const live = renderCard(byId("t"), { selected: true });
    expect(live).toMatch(/<button class="py-tx-run nodrag"[^>]*disabled/); // Run is a live-only button, off without a source
    expect(live).toContain(">Auto model</button>"); // the bar's pills are buttons on a live card, the long words in the menu
    expect(live).not.toContain("Auto — Parakeet");
  });

  it("the captions card's still tier stays inside the DOM budget with 1,500 words: three subtitle lines, the chip, the foot; no picture, no canvas, no span per word", () => {
    st().loadDoc(doc([createNode("py.transcript", { x: 0, y: 0 }, { durationSec: 600, language: "en", vocalsSeparated: true, words: words(1500), srtPath: "C:/clips/take 1.srt" }, { id: "x" })]));
    const html = renderCard(byId("x"));
    expect(elements(html), html).toBeLessThanOrEqual(STILL_BUDGET);
    expect(html).not.toMatch(/<canvas|<img|<video|card-media/);
    expect(html).toContain(">EN · 1500 words · vocals<");
    expect(html.match(/<li /g)).toHaveLength(3); // the preview lines, never one per word
    expect(html).toContain('data-t="0:00"');
    expect(html).toContain("take 1.srt");
    expect(html).not.toMatch(/<button/);
    const live = renderCard(byId("x"), { selected: true });
    expect(live).toContain("py-cap-btn"); // Copy (Save joins it when py.exportSrt is registered — the plugin's commands are not, in this render)
    expect(live).toContain("Copy the subtitles as SRT");
    expect(live).not.toMatch(/<canvas|<img|<video/);
  });

  it("captionsView / captionsFoot (pure): the worker's cues, else lines from the words; the foot names the count and the file", () => {
    const ws = words(3);
    expect(captionsView({ words: ws, segments: [{ start: 0, end: 1, text: "w0 w1 w2" }] }).cues).toHaveLength(1);
    expect(captionsView({ words: ws }).cues.length).toBeGreaterThan(0); // built from the words
    expect(captionsView({})).toEqual({ cues: [], words: [], srtPath: null, wordsSrtPath: null });
    expect(captionsFoot(captionsView({ words: ws, segments: [{ start: 0, end: 1, text: "a" }, { start: 1, end: 2, text: "b" }] }))).toBe("2 cues · SRT");
    expect(captionsFoot(captionsView({ words: ws, segments: [{ start: 0, end: 1, text: "a" }], srtPath: "C:\\v\\clip.srt" }))).toBe("1 cue · clip.srt");
    expect(captionsFoot(captionsView({}))).toBe("no words");
    expect([cueTime(0), cueTime(65.9), cueTime(3725)]).toEqual(["0:00", "1:05", "1:02:05"]);
  });

  it("the Audio card: the waveform layer, the footer from its source, the gone source said plainly", () => {
    st().loadDoc(doc([video("v"), createNode("py.audio", { x: 300, y: 0 }, { sourceNodeId: "v", path: "C:/v.mp4", durationSec: 12, muted: true }, { id: "a" }), createNode("py.audio", { x: 300, y: 300 }, { sourceNodeId: "nothing" }, { id: "g" })]));
    const a = renderCard(byId("a"));
    expect(a).toContain('data-kind="audio"');
    expect(a).toContain("card-wave-canvas");
    expect(a).toContain(">muted<");
    expect(a).toContain(">0:12<");
    expect(elements(a), a).toBeLessThanOrEqual(STILL_BUDGET);
    expect(a).not.toContain("card-wave-mark"); // the header names the card
    expect(renderCard(byId("g"))).toContain("The video this audio came from is gone.");
  });
});

describe("the status block (pure)", () => {
  it("the headline, the detail and the percent follow the status view", () => {
    const v = (o: Partial<NodeRunView>) => ({ nodeId: "t", status: "idle", live: false, stalled: false, unresponsive: false, cancellable: false, ...o }) as NodeRunView;
    expect(transcribeStatusLine(v({ status: "queued", live: true, ahead: 1 }), true)).toEqual({ title: "Waiting for the Python worker", detail: "1 ahead of it — it starts when they finish", tone: "busy" });
    expect(transcribeStatusLine(v({ status: "running", live: true, progress: { pct: 3.4, note: "loading the model" } }), true)).toEqual({ title: "Transcribing · 3%", detail: "loading the model", tone: "busy", pct: 3 });
    expect(transcribeStatusLine(v({ status: "running", live: true }), true)).toEqual({ title: "Transcribing", detail: "working…", tone: "busy" }); // no percent yet: no track
    expect(transcribeStatusLine(v({ status: "done", note: "812 words · en" }), true)).toEqual({ title: "Done · 812 words · en", detail: "The Captions card is to the right — Run again to redo", tone: "ok" });
    expect(transcribeStatusLine(v({ status: "failed", error: "no audio" }), true)).toEqual({ title: "Failed", detail: "no audio", tone: "danger" });
    expect(transcribeStatusLine(v({}), true)).toMatchObject({ title: "Ready to transcribe", tone: "idle" });
    expect(transcribeStatusLine(v({}), false)).toMatchObject({ title: "Connect a video", tone: "idle" });
  });
});

describe("the retired pieces stay gone", () => {
  it("SIZES, the per-card canvases and spans, the 15 Hz state loop and the per-type status CSS are gone", () => {
    const files = Object.keys(RAW).filter((f) => f.startsWith("/src/plugins/python-models/"));
    expect(files.some((f) => /\/(PyAudioNode|PyTranscribeNode|PyTranscriptNode|WordTimeline|TranscriptLive|TranscriptStill|wordStrip)\.tsx?$/.test(f))).toBe(false);
    for (const f of files) {
      const c = code(RAW[f]);
      expect(c, f).not.toMatch(/\bSIZES\b|\bnewId\("(audio|transcribe|transcript)"\)|width: size\.w|py-status\b|py-word\b|py-strip|setT\(|usePlayhead|drawWave|getPeaks/);
    }
    expect(code(RAW["/src/plugins/python-models/nodes/CaptionsLive.tsx"])).not.toMatch(/requestAnimationFrame|setInterval|mirrorMedia/); // the Cues | Words switch is a click's state, never a loop
    const css = Object.values(import.meta.glob("/src/styles.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>)[0];
    expect(css).not.toMatch(/py-pulse|\.py-status\b|\.py-word\b|tiny-handle|\.py-node\b/);
  });
});
