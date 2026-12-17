/**
 * PY-3 — the python-models plugin: activation through the REAL host (data
 * types, node types with the Transcribe executor, the eight commands, the
 * Words section), the automatic Audio card when a video is wired into a
 * transcriber, the SRT / word helpers, the transcript card placement, and the
 * honest refusals off the desktop.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { createPluginHost } from "../src/kernel/plugins/host";
import { createEventHub, eventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { getDataType } from "../src/kernel/registry/dataTypes";
import { connectionVerdict, getNodeType } from "../src/kernel/registry/nodeTypes";
import { configureExecutorRunner, executorFor } from "../src/kernel/registry/executors";
import { configureNodeOutcomeSink } from "../src/kernel/runs/nodeOutcome";
import { armNodeOutcomeSink } from "../src/state/nodeOutcomeSink";
import { listInspectorSections } from "../src/kernel/registry/inspectorSections";
import { canvasStore } from "../src/state/canvasStore";
import { isReadyAudio } from "../src/kernel/media/pool";
import { audioCardData } from "../src/plugins/python-models/commands";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";
import { manifest, activate } from "../src/plugins/python-models";
import { CORE_PLUGINS } from "../src/plugins/registerCore";
import { cuesFromWords, fmtSrtTime, linesFromWords, mirrorMedia, toSrt, wordCues, wordIndexAt, type Word } from "../src/plugins/python-models/transcript";
import { placeTranscript, sourceVideoOf } from "../src/plugins/python-models/executor";
import "../src/canvas/nodeManifests";
import { PYTHON_LIGHT_KINDS, PYTHON_WORKER_KINDS } from "../src/kernel/protocol/worker";

// the worker script itself (a root-relative raw glob reaches outside /src)
const WORKER_PY = Object.values(import.meta.glob("/src-tauri/python/worker/broll_worker.py", { query: "?raw", import: "default", eager: true }) as Record<string, string>)[0];
/** the python list / set literal assigned to NAME, as strings */
const pyStrings = (name: string): string[] => {
  const m = new RegExp(`^${name}(?:: [^=]+)? = [\\[{]([^\\]}]*)[\\]}]`, "m").exec(WORKER_PY);
  return m ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]) : [];
};

const doc = (): CanvasDoc => ({ schemaVersion: SCHEMA_VERSION, id: "c-py", name: "py", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });

let live: ReturnType<typeof createPluginHost> | null = null;

function makeHost() {
  const bus = createCommandBus();
  registerCoreCommands(bus);
  bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }), emit: (name, payload, ctx) => void eventHub.emit(name as never, payload, ctx) });
  const hub = createEventHub();
  const runs = createRunRegistry({ hub });
  const host = createPluginHost({
    bus,
    hub: eventHub, // the plugin listens for canvas.edgeCreated on the app hub the canvas store emits on
    runs,
    media: createMediaService(),
    settings: createSettingsService(),
    kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
    log: () => {},
    toast: () => {},
    blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
    nodeComponents: { register: () => () => {} },
    openCanvasId: () => canvasStore.getState().id, // a run on a card captures the open canvas (the node status standard)
  });
  live = host;
  configureExecutorRunner((node, opts) => host.executeNode(node, opts)); // what hostWiring installs in the app: py.transcribe runs the card through the host
  return { bus, host, runs };
}

const WORDS: Word[] = [
  { text: "Hello", start: 0.1, end: 0.5, prob: 0.9 },
  { text: "there", start: 0.55, end: 0.9, prob: 0.8 },
  { text: "friend", start: 2.2, end: 2.7, prob: 0.95 },
];

beforeEach(() => canvasStore.getState().loadDoc(doc()));
afterEach(async () => {
  await live?.deactivate("python-models"); // the registries are global: a failed assertion must not leak the plugin into the next test
  live = null;
  configureExecutorRunner(null);
  configureNodeOutcomeSink(null); // disarmed like the other settle tests (initApp arms it in the app)
});

describe("the pure helpers", () => {
  it("wordIndexAt finds the spoken word (with a small grace), SRT time formats, cues break on sentence ends / pauses / length, toSrt renders the stored cues or one cue per word", () => {
    expect(wordIndexAt(WORDS, 0.3)).toBe(0);
    expect(wordIndexAt(WORDS, 0.7)).toBe(1);
    expect(wordIndexAt(WORDS, 1.5)).toBe(-1); // a pause
    expect(wordIndexAt(WORDS, 2.72)).toBe(2); // 50 ms of grace after a word
    expect(wordIndexAt([], 1)).toBe(-1);
    expect(fmtSrtTime(3661.5)).toBe("01:01:01,500");
    const lines = linesFromWords(WORDS, { gapSec: 0.8 });
    expect(lines.map((l) => l.text)).toEqual(["Hello there", "friend"]); // the 1.3 s pause breaks the line
    expect(toSrt({ words: WORDS })).toContain("1\n00:00:00,100 --> 00:00:00,900\nHello there\n");
    expect(toSrt({ words: WORDS, segments: [{ start: 0, end: 3, text: "Hello there friend" }] })).toBe("1\n00:00:00,000 --> 00:00:03,000\nHello there friend\n");
    // the cues: a sentence end breaks a cue (the Parakeet pieces were 25 s walls of text), a pause and the line length still do
    const talk: Word[] = [
      { text: "For", start: 0, end: 0.2 }, { text: "three", start: 0.2, end: 0.5 }, { text: "years.", start: 0.5, end: 0.9 },
      { text: "The", start: 1.0, end: 1.2 }, { text: "folder", start: 1.2, end: 1.6 }, { text: "helped?", start: 1.6, end: 2.0 },
      { text: "No.", start: 2.1, end: 2.4 }, { text: "Never", start: 2.5, end: 2.9 },
    ];
    expect(cuesFromWords(talk).map((c) => c.text)).toEqual(["For three years.", "The folder helped?", "No.", "Never"]);
    expect(cuesFromWords(talk, { sentences: false }).map((c) => c.text)).toEqual(["For three years. The folder helped? No.", "Never"]); // only the 42-character rule left
    const long = Array.from({ length: 30 }, (_, i) => ({ text: "word" + i, start: i * 0.3, end: i * 0.3 + 0.25 }));
    expect(cuesFromWords(long).every((c) => c.text.length <= 42 && c.end - c.start <= 5.01)).toBe(true);
    // word by word: one cue per word, its own start and end
    expect(wordCues(WORDS)).toEqual([{ start: 0.1, end: 0.5, text: "Hello" }, { start: 0.55, end: 0.9, text: "there" }, { start: 2.2, end: 2.7, text: "friend" }]);
    expect(toSrt({ words: WORDS, segments: [{ start: 0, end: 3, text: "Hello there friend" }] }, { words: true })).toBe("1\n00:00:00,100 --> 00:00:00,500\nHello\n\n2\n00:00:00,550 --> 00:00:00,900\nthere\n\n3\n00:00:02,200 --> 00:00:02,700\nfriend\n");
    expect(mirrorMedia({ blobKey: "genvid:v", posterKey: "poster:genvid:v", width: 1080, height: 1920, name: "x", words: [] })).toEqual({ blobKey: "genvid:v", posterKey: "poster:genvid:v", width: 1080, height: 1920 });
  });

  it("S7: the Audio card's data carries no status word; it is ready exactly when its video's mirrored bytes are (isReadyAudio)", () => {
    const withBytes = audioCardData({ id: "v", type: "genVideo", position: { x: 0, y: 0 }, data: { blobKey: "genvid:v", posterKey: "poster:genvid:v", durationSec: 4 } }, "clip · audio");
    expect(withBytes).not.toHaveProperty("status");
    expect(isReadyAudio({ id: "a", type: "py.audio", data: withBytes })).toBe(true);
    // a generated clip whose bytes have not landed yet: the Audio card is honestly not ready (the old constant word said it was)
    const noBytes = audioCardData({ id: "v2", type: "genVideo", position: { x: 0, y: 0 }, data: {} }, "pending · audio");
    expect(noBytes).not.toHaveProperty("status");
    expect(isReadyAudio({ id: "a2", type: "py.audio", data: noBytes })).toBe(false);
  });
});

describe("the plugin through the host", () => {
  it("is a core plugin; activation contributes 3 data types, 3 node types (the transcriber with an executor), 11 commands and the Audio section; a video connects straight into the transcriber through the sound union", async () => {
    expect(CORE_PLUGINS.map((p) => p.manifest.id)).toContain("python-models");
    const { bus, host } = makeHost();
    host.register(manifest, activate, { trust: "core", origin: "bundled" });
    await host.activateAll();
    for (const id of ["audio", "sound", "transcript"]) expect(getDataType(id), id).toBeDefined();
    expect(getDataType("sound")?.accepts).toEqual(["audio", "video"]);
    for (const id of ["py.audio", "py.transcribe", "py.transcript"]) expect(getNodeType(id), id).toBeDefined();
    expect(executorFor("py.transcribe")?.pluginId).toBe("python-models");
    expect(executorFor("py.audio")).toBeUndefined();
    for (const c of manifest.contributes.commands!) expect(bus.getSpec(c), c).toBeDefined();
    expect(bus.getSpec("py.exportSrt")?.agentVisible).toBe(false);
    expect(listInspectorSections().find((s) => s.id === "py-audio")).toMatchObject({ pluginId: "python-models", tab: "adjust" }); // 2026-09-17: the Words section retired; the Audio section stands
    const video = { id: "v", type: "asset", data: { kind: "video", status: "ready" } };
    const tr = { id: "t", type: "py.transcribe", data: {} };
    expect(connectionVerdict(video, tr, "in").valid).toBe(true); // video → sound
    expect(connectionVerdict({ id: "a", type: "py.audio", data: {} }, tr, "in").valid).toBe(true); // audio → sound
    expect(connectionVerdict({ id: "i", type: "asset", data: { kind: "image", status: "ready" } }, tr, "in").valid).toBe(false); // an image is not sound
    expect(connectionVerdict(video, { id: "a", type: "py.audio", data: {} }, "in").valid).toBe(true);
    expect(getNodeType("py.transcript")?.ports.find((p) => p.id === "out")?.dataType).toBe("transcript"); // the captions card is NOT a video
    expect(connectionVerdict({ id: "x", type: "py.transcript", data: {} }, { id: "a2", type: "py.audio", data: {} }, "in").valid).toBe(false);
    await host.deactivate("python-models");
    expect(getNodeType("py.transcribe")).toBeUndefined();
    expect(getDataType("sound")).toBeUndefined();
    expect(bus.getSpec("py.addNode")).toBeUndefined();
  });

  it("wiring a video into a transcriber inserts the Audio card between them (one command, one undo step); the executor resolves the video through it", async () => {
    const { bus, host, runs } = makeHost();
    host.register(manifest, activate, { trust: "core", origin: "bundled" });
    await host.activateAll();
    const cs = canvasStore.getState();
    cs.mutate((d) => ({ edges: d.edges, nodes: [...d.nodes, { id: "v", type: "asset", position: { x: 0, y: 0 }, width: 200, height: 300, data: { kind: "video", status: "ready", name: "clip", path: "C:/clip.mp4" } } as never] }), { snapshot: false });
    const add = await bus.dispatch("py.addNode", { type: "py.transcribe", pos: { x: 600, y: 0 } });
    expect(add.ok, JSON.stringify(add)).toBe(true);
    const trId = (add.ok ? (add.value as { nodeId: string }) : { nodeId: "" }).nodeId;
    const born = canvasStore.getState().nodes.find((n) => n.id === trId)!.data as Record<string, unknown>;
    expect(born).toEqual({ model: "auto", language: "auto", separateVocals: "auto" }); // S7: no status word in the defaults
    const pastBefore = canvasStore.getState().past.length;
    // the user draws the edge — the store emits canvas.edgeCreated and the plugin inserts the Audio card
    canvasStore.getState().mutate((d) => ({ nodes: d.nodes, edges: [...d.edges, { id: "e1", type: "flow", source: "v", sourceHandle: "out", target: trId, targetHandle: "in", data: { kind: "ref", deletable: true, tone: "normal" } } as never] }), { snapshot: false });
    const ins = await bus.dispatch("py.insertAudioNode", { edgeId: "e1" });
    expect(ins.ok, JSON.stringify(ins)).toBe(true);
    const audioId = (ins.ok ? (ins.value as { audioNodeId: string }) : { audioNodeId: "" }).audioNodeId;
    const s = canvasStore.getState();
    expect(s.nodes.find((n) => n.id === audioId)).toMatchObject({ type: "py.audio", data: { sourceNodeId: "v", name: "clip · audio" } });
    expect(s.nodes.find((n) => n.id === audioId)!.data).not.toHaveProperty("status"); // S7: its readiness is the mirrored handle (isReadyAudio), never a word
    expect(s.edges.some((e) => e.id === "e1")).toBe(false);
    expect(s.edges.map((e) => [e.source, e.target])).toEqual([["v", audioId], [audioId, trId]]);
    expect(s.past.length).toBe(pastBefore + 1);
    expect(sourceVideoOf(trId)).toMatchObject({ video: { id: "v" }, audio: { id: audioId } });
    expect((await bus.dispatch("py.insertAudioNode", { edgeId: s.edges[1].id })).ok).toBe(false); // already through an Audio card
    // off the desktop the run refuses honestly, and the card says so: the host settles its lastRun failed with the
    // executor's sentence (S7 — the executor wrote nothing into the card's data)
    armNodeOutcomeSink();
    const r = await bus.dispatch("py.transcribe", { nodeId: trId });
    expect(!r.ok && r.error.code).toBe("NOT_AVAILABLE");
    const failed = canvasStore.getState().nodes.find((n) => n.id === trId)!.data as Record<string, unknown>;
    expect(failed.lastRun).toMatchObject({ status: "failed", code: "NOT_AVAILABLE", kind: "py.execute", error: expect.stringContaining("desktop app") });
    for (const k of ["status", "progressPct", "progressNote", "error"]) expect(failed, k).not.toHaveProperty(k);
    expect(runs.activeForNode(trId)).toBeUndefined();
    // the node status standard: while the card has a live run, a second transcribe is refused with BUSY — the command and the card's Run (executeNode) alike
    const held = runs.createRun({ kind: "py.transcribe", label: "held", nodeId: trId, canvasId: canvasStore.getState().id! });
    const busy = await bus.dispatch("py.transcribe", { nodeId: trId });
    expect(!busy.ok && busy.error.code).toBe("BUSY");
    await expect(host.executeNode({ id: trId, type: "py.transcribe", data: {} })).rejects.toMatchObject({ code: "BUSY" });
    runs.transition(held.runId, "cancelled");
    expect(!(await bus.dispatch("py.info", {})).ok).toBe(true);
    const params = await bus.dispatch("py.setParams", { nodeId: trId, patch: { model: "large-v3-turbo", separateVocals: "off" } });
    expect(params.ok).toBe(true);
    expect(canvasStore.getState().nodes.find((n) => n.id === trId)?.data).toMatchObject({ model: "large-v3-turbo", separateVocals: "off" });
    expect((await bus.dispatch("py.setParams", { nodeId: trId, patch: { model: "gpt" } })).ok).toBe(false);
  });

  it("placeTranscript puts a Captions card right of the transcriber — the words, the cues, the .srt path, NONE of the video's media; getTranscript / transcriptSrt read it", async () => {
    const { bus, host } = makeHost();
    host.register(manifest, activate, { trust: "core", origin: "bundled" });
    await host.activateAll();
    canvasStore.getState().mutate(
      (d) => ({
        edges: d.edges,
        nodes: [
          ...d.nodes,
          { id: "v", type: "genVideo", position: { x: 0, y: 0 }, width: 200, height: 300, data: { status: "ready", genId: "g", batchId: "b", seq: 1, name: "clip", blobKey: "genvid:v", posterKey: "poster:genvid:v", width: 1080, height: 1920, durationSec: 8, avgColor: "#123456" } } as never,
          { id: "t", type: "py.transcribe", position: { x: 400, y: 10 }, width: 280, height: 170, data: { model: "auto" } } as never,
        ],
      }),
      { snapshot: false },
    );
    const video = canvasStore.getState().nodes.find((n) => n.id === "v")!;
    const id = placeTranscript("t", video, { language: "en", languageProb: 0.98, durationSec: 8, model: "parakeet", device: "cuda", vocalsSeparated: true, words: WORDS, segments: [] }, { srtPath: "C:/clips/clip.srt", wordsSrtPath: "C:/clips/clip.words.srt" });
    const card = canvasStore.getState().nodes.find((n) => n.id === id)!;
    expect(card.type).toBe("py.transcript");
    expect(card.position).toEqual({ x: 400 + 320 + 60, y: 10 }); // the transcriber's declared 320 px box (the store re-derived the stored 280)
    expect(card.data).not.toHaveProperty("status"); // S7: never a status word
    for (const k of ["blobKey", "posterKey", "path", "avgColor"]) expect(card.data, k).not.toHaveProperty(k); // the video's media stays on the video
    expect(card.data).toMatchObject({ name: "clip · captions", sourceNodeId: "v", language: "en", model: "parakeet", vocalsSeparated: true, srtPath: "C:/clips/clip.srt", wordsSrtPath: "C:/clips/clip.words.srt", durationSec: 8 });
    expect([card.width, card.height]).toEqual([320, 200]);
    expect((card.data as { words: Word[] }).words).toHaveLength(3);
    expect(canvasStore.getState().edges.find((e) => e.target === id)).toMatchObject({ source: "t", sourceHandle: "out", targetHandle: "in", data: { kind: "result", deletable: false } });
    const got = await bus.dispatch("py.getTranscript", { nodeId: id });
    expect(got.ok && (got.value as { words: Word[]; language: string }).language).toBe("en");
    const srt = await bus.dispatch("py.transcriptSrt", { nodeId: id });
    expect(srt.ok && (srt.value as { srt: string }).srt).toContain("Hello there");
    const perWord = await bus.dispatch("py.transcriptSrt", { nodeId: id, words: true });
    expect(perWord.ok && (perWord.value as { srt: string }).srt).toContain("2\n00:00:00,550 --> 00:00:00,900\nthere\n"); // word by word
    expect(!(await bus.dispatch("py.getTranscript", { nodeId: "t" })).ok).toBe(true); // not a transcript card
  });
});

describe("the python worker script (media standard S6)", () => {
  it("declares exactly the protocol's kinds, answers peaks, and runs peaks on the LIGHT lane", () => {
    expect(WORKER_PY).toBeTruthy();
    expect([...pyStrings("KINDS")].sort()).toEqual([...PYTHON_WORKER_KINDS].sort());
    expect([...pyStrings("LIGHT_KINDS")].sort()).toEqual([...PYTHON_LIGHT_KINDS].sort());
    expect(pyStrings("LIGHT_KINDS")).toContain("peaks");
    expect(WORKER_PY).toMatch(/HANDLERS[^\n]*"peaks": kind_peaks/);
    expect(WORKER_PY).toMatch(/HANDLERS[^\n]*"frameSheet": kind_frame_sheet/);
    expect(WORKER_PY).toMatch(/HANDLERS[^\n]*"compareImages": kind_compare_images/);
    expect(WORKER_PY).toMatch(/HANDLERS[^\n]*"scanVideo": kind_scan_video/);
    expect(WORKER_PY).toMatch(/HANDLERS[^\n]*"seedFault": kind_seed_fault/);
    for (const [k, fn] of [["loudness", "kind_loudness"], ["shots", "kind_shots"], ["voiceActivity", "kind_voice_activity"], ["cropFrame", "kind_crop_frame"]] as const) {
      expect(WORKER_PY).toMatch(new RegExp(`HANDLERS[^\\n]*"${k}": ${fn}`));
    }
    expect(WORKER_PY).toContain("def kind_peaks(task: Task)");
    // a light task goes to its own runner thread
    expect(WORKER_PY).toContain("(light if task.kind in LIGHT_KINDS else heavy).put(task)");
    expect(WORKER_PY).toContain("AudioResampler(format=\"flt\", layout=\"mono\", rate=PEAKS_RATE)");
  });

  it("FR-LOC-04: the worker protocol pins loudness, shots, voiceActivity and cropFrame as light kinds", () => {
    for (const k of ["loudness", "shots", "voiceActivity", "cropFrame"]) {
      expect(PYTHON_WORKER_KINDS).toContain(k);
      expect(PYTHON_LIGHT_KINDS).toContain(k);
      expect(pyStrings("LIGHT_KINDS")).toContain(k);
    }
  });
});
