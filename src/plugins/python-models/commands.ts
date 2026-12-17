/**
 * The py.* commands (PY-3). Every gesture on the cards is one of these:
 *   py.addNode          a Transcribe / Audio card at a position (the dock button)
 *   py.setParams        a Transcribe card's model / language / vocals
 *   py.insertAudioNode  replace a video → transcriber edge with video → Audio → transcriber
 *                       (dispatched automatically when a video is connected)
 *   py.transcribe       run a Transcribe card (= gen.run: the host's executeNode, one path —
 *                       BUSY covers the card's Run and the agent alike)
 *   py.getTranscript    the words of a Captions card
 *   py.transcriptSrt    the same as SubRip text
 *   py.exportSrt        UI: save the SubRip file through a dialog
 *   py.info             what the Python environment can do (versions, CUDA, cached models)
 */
import { z } from "zod";
import type { Node } from "@xyflow/react";
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import { runExecutor } from "../../kernel/registry/executors";
import { mediaTypeOf } from "../../kernel/registry/inspectorSections";
import { isMediaReady } from "../../kernel/media/pool";
import { getNodeType } from "../../kernel/registry/nodeTypes";
import { canvasStore } from "../../state/canvasStore";
import { isTauri } from "../../platform/platform";
import { getWorkerClient } from "../../worker/wiring";
import { displayName } from "../../canvas/displayName";
import { createNode } from "../../canvas/createNode";
import { getRf } from "../../canvas/rfInstance";
import { newId } from "../../utils/ids";
import type { FlowEdgeData } from "../../types";
import { LANGUAGES, NODE_AUDIO, NODE_TRANSCRIBE, NODE_TRANSCRIPT, VOCALS, WHISPER_MODELS } from "./nodeTypes";
import { pythonUnavailableReason } from "./executor";
import { mirrorMedia, toSrt, type Segment, type Word } from "./transcript";

/**
 * What an Audio card carries — its video's bytes mirrored (a reference), the pool's kind, its length. No
 * status word: the card is usable media exactly when the mirrored handle is (isReadyAudio — a handle, no
 * needsProbe, not unreadable), so an Audio card whose video has no bytes yet is honestly not ready.
 */
export function audioCardData(src: Node, name: string): Record<string, unknown> {
  const sd = src.data as Record<string, unknown>;
  const m = mirrorMedia(sd);
  return { ...m, name, sourceNodeId: src.id, kind: "audio", durationSec: (sd.mediaDurationSec as number | undefined) ?? (sd.durationSec as number | undefined) };
}

const nodeId = z.string().describe("node id (graph.get lists them)");
const nodes = () => canvasStore.getState().nodes;
const byId = (id: string) => nodes().find((n) => n.id === id);
const like = (n: Node) => ({ id: n.id, type: n.type, data: n.data as Record<string, unknown> });

function requireNode(id: string, type?: string): Node {
  const n = byId(id);
  if (!n) throw new KernelError("NOT_FOUND", `No node "${id}" on the open canvas.`, "");
  if (type && n.type !== type) throw new KernelError("UNSUPPORTED_NODE", `"${id}" is a ${n.type}, not a ${type}.`, "");
  return n;
}

/** a video source for the transcriber: any card whose manifest says its output is video */
const isVideoSource = (n: Node) => mediaTypeOf(like(n)) === "video";

const GAP = 60;

const nodeWidth = (n: Node, fallback: number) => (n.measured?.width as number | undefined) ?? (typeof n.width === "number" ? n.width : fallback);
const refEdgeOf = (source: string, target: string): { id: string; type: string; source: string; sourceHandle: string; target: string; targetHandle: string; data: FlowEdgeData } => ({ id: newId("edge"), type: "flow", source, sourceHandle: "out", target, targetHandle: "in", data: { kind: "ref", deletable: true, tone: "normal" } });

/** the video cards with usable media among some ids (isMediaReady, R5 — a batch keeps its order; other nodes are skipped, not refused) */
function readyVideos(ids: string[]): Node[] {
  return ids.map((i) => byId(i)).filter((n): n is Node => !!n && isVideoSource(n) && isMediaReady(n));
}

/**
 * The right-click chain (2026-09-16): for every video, an Audio card to its
 * right (video → audio), and — when `withTranscriber` — a Transcribe card
 * after it (audio → transcriber). One snapshot for the whole batch.
 */
function chainFromVideos(videos: Node[], withTranscriber: boolean): { audioIds: string[]; transcriberIds: string[] } {
  const cs = canvasStore.getState();
  const audioIds: string[] = [];
  const transcriberIds: string[] = [];
  const newNodes: Node[] = [];
  const newEdges: ReturnType<typeof refEdgeOf>[] = [];
  for (const v of videos) {
    const x0 = v.position.x + nodeWidth(v, 200) + GAP;
    // the node factory: the manifest's defaults and the declared box (fixed 300x150 / 320x156)
    const audio = createNode(NODE_AUDIO, { x: x0, y: v.position.y }, audioCardData(v, `${displayName(like(v), (i) => byId(i)).text} · audio`));
    audioIds.push(audio.id);
    newNodes.push(audio);
    newEdges.push(refEdgeOf(v.id, audio.id));
    if (withTranscriber) {
      const tr = createNode(NODE_TRANSCRIBE, { x: x0 + (audio.width ?? 0) + GAP, y: v.position.y });
      transcriberIds.push(tr.id);
      newNodes.push(tr);
      newEdges.push(refEdgeOf(audio.id, tr.id));
    }
  }
  cs.snapshot();
  cs.mutate((d) => ({ nodes: [...d.nodes, ...newNodes], edges: [...d.edges, ...newEdges] }), { snapshot: false });
  return { audioIds, transcriberIds };
}

export function registerPyCommands(ctx: PluginContext): void {
  ctx.commands.register(
    {
      name: "addNode",
      risk: "change",
      title: "Add a model card",
      description: "Add a Transcribe card or an Audio card at a flow position (the dock's Transcribe button; a drag drops it where released).",
      params: z.object({ type: z.enum([NODE_TRANSCRIBE, NODE_AUDIO]).describe("py.transcribe | py.audio"), pos: z.object({ x: z.number(), y: z.number() }).optional().describe("flow position; default: the screen centre (as the generators)") }),
      result: z.object({ nodeId: z.string() }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    ({ type, pos }) => {
      if (!getNodeType(type)) throw new KernelError("NOT_FOUND", `The node type ${type} is not registered.`, "");
      const cs = canvasStore.getState();
      // the dock's click lands the card where the generators land: the middle of the screen (a drag passes its own pos)
      const at = pos ?? getRf()?.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }) ?? { x: 0, y: 0 };
      const node = createNode(type, at, {}, { selected: true }); // the manifest's defaults and its declared box
      cs.snapshot();
      cs.mutate((d) => ({ nodes: [...d.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)), node], edges: d.edges }), { snapshot: false });
      return { nodeId: node.id };
    },
  );

  ctx.commands.register(
    {
      name: "setParams",
      risk: "change",
      title: "Transcribe settings",
      description: "Set a Transcribe card's model, language or vocal separation. Not undoable — matches the settings pills.",
      params: z.object({ nodeId, patch: z.object({ model: z.enum(WHISPER_MODELS), language: z.enum(LANGUAGES), separateVocals: z.enum(VOCALS) }).partial().strict() }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ nodeId: id, patch }) => {
      requireNode(id, NODE_TRANSCRIBE);
      canvasStore.getState().updateNodeData(id, patch);
    },
  );

  ctx.commands.register(
    {
      name: "insertAudioNode",
      risk: "change",
      title: "Insert the Audio card",
      description: "Replace a video → transcriber connection with video → Audio card → transcriber: the Audio card stands for the video's sound (its waveform) and is what the model reads. Dispatched automatically when a video is connected to a Transcribe card.",
      params: z.object({ edgeId: z.string().describe("the edge from the video card into the transcriber's `in`") }),
      result: z.object({ audioNodeId: z.string() }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    ({ edgeId }) => {
      const cs = canvasStore.getState();
      const edge = cs.edges.find((e) => e.id === edgeId);
      if (!edge) throw new KernelError("NOT_FOUND", `No edge "${edgeId}".`, "");
      const src = requireNode(edge.source);
      const dst = requireNode(edge.target, NODE_TRANSCRIBE);
      if (src.type === NODE_AUDIO) throw new KernelError("REJECTED", "That connection already goes through an Audio card.", "");
      if (!isVideoSource(src)) throw new KernelError("UNSUPPORTED_NODE", "Only a video card gets an Audio card inserted.", "");
      const sw = (src.measured?.width as number | undefined) ?? (typeof src.width === "number" ? src.width : 200);
      const name = `${displayName(like(src), (i) => byId(i)).text} · audio`;
      const made = createNode(NODE_AUDIO, { x: 0, y: src.position.y }, audioCardData(src, name));
      const audio = { ...made, position: { x: Math.round((src.position.x + sw + dst.position.x) / 2 - (made.width ?? 0) / 2), y: src.position.y } };
      const audioId = audio.id;
      const ref = (source: string, target: string): { id: string; type: string; source: string; sourceHandle: string; target: string; targetHandle: string; data: FlowEdgeData } => ({ id: newId("edge"), type: "flow", source, sourceHandle: "out", target, targetHandle: "in", data: { kind: "ref", deletable: true, tone: "normal" } });
      cs.snapshot();
      cs.mutate(
        (d) => ({
          nodes: [...d.nodes, audio],
          edges: [...d.edges.filter((e) => e.id !== edgeId), ref(src.id, audioId), ref(audioId, dst.id)],
        }),
        { snapshot: false },
      );
      return { audioNodeId: audioId };
    },
  );

  ctx.commands.register(
    {
      name: "setAudioProps",
      risk: "change",
      title: "Set an audio card's volume / mute",
      description: "An Audio card's own volume (0 … 2, 1 = as recorded) and mute — what the Inspector's Audio section commits; the canvas sequence made from the card carries them. One undo step.",
      params: z.object({ nodeId: z.string().describe("an Audio card"), volume: z.number().min(0).max(2).optional(), muted: z.boolean().optional() }),
      result: z.object({ volume: z.number(), muted: z.boolean() }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ nodeId, volume, muted }) => {
      const n = requireNode(nodeId);
      if (mediaTypeOf(like(n)) !== "audio") throw new KernelError("UNSUPPORTED_NODE", `"${nodeId}" is not a sound card.`, "Volume and mute belong to Audio cards and audio assets.");
      const d = n.data as { volume?: number; muted?: boolean };
      const next = { volume: volume ?? d.volume ?? 1, muted: muted ?? d.muted ?? false };
      const cs = canvasStore.getState();
      if ((d.volume ?? 1) !== next.volume || (d.muted ?? false) !== next.muted) {
        cs.snapshot();
        cs.updateNodeData(nodeId, { volume: next.volume === 1 ? undefined : next.volume, muted: next.muted || undefined });
      }
      return next;
    },
  );

  ctx.commands.register(
    {
      name: "extractAudio",
      risk: "change",
      title: "Extract audio",
      description: "Give each ready video card an Audio card to its right (video → audio): the video's sound, drawn as a waveform, ready for a Transcribe card. The right-click menu of a video or a batch of videos.",
      params: z.object({ nodeIds: z.array(z.string()).min(1).describe("video cards; other nodes are skipped") }),
      result: z.object({ audioNodeIds: z.array(z.string()) }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    ({ nodeIds }) => {
      const videos = readyVideos(nodeIds);
      if (videos.length === 0) throw new KernelError("UNSUPPORTED_NODE", "No ready video among those nodes.", "");
      return { audioNodeIds: chainFromVideos(videos, false).audioIds };
    },
  );

  ctx.commands.register(
    {
      name: "transcribeVideos",
      risk: "change",
      title: "Extract audio & transcribe",
      description: "For each ready video: an Audio card, then a Transcribe card (video → audio → transcriber), and — unless run is false — the transcription starts at once; each Captions card lands right of its transcriber (the words, the cues, the .srt written beside a disk video). The right-click menu of a video or a batch.",
      params: z.object({ nodeIds: z.array(z.string()).min(1).describe("video cards; other nodes are skipped"), run: z.boolean().default(true).describe("start the transcriptions now (default true)") }),
      result: z.object({ audioNodeIds: z.array(z.string()), transcriberIds: z.array(z.string()) }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    ({ nodeIds, run: start }) => {
      const videos = readyVideos(nodeIds);
      if (videos.length === 0) throw new KernelError("UNSUPPORTED_NODE", "No ready video among those nodes.", "");
      const out = chainFromVideos(videos, true);
      if (start) for (const id of out.transcriberIds) void ctx.commands.dispatch("py.transcribe", { nodeId: id }); // each its own run; the worker queues them
      return { audioNodeIds: out.audioIds, transcriberIds: out.transcriberIds };
    },
  );

  ctx.commands.register(
    {
      name: "transcribe",
      risk: "change",
      title: "Transcribe",
      description: "Run a Transcribe card now: the connected video's audio goes to the Python worker (Parakeet or Whisper, word timestamps; Demucs for songs) and a Captions card appears to its right (the .srt is written beside a video that lives on disk). The same as gen.run on the card. Desktop only; NOT_AVAILABLE names what is missing.",
      params: z.object({ nodeId }),
      result: z.object({ transcriptNodeId: z.string(), words: z.number(), language: z.string() }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    async ({ nodeId: id }, cmd) => {
      const n = requireNode(id, NODE_TRANSCRIBE);
      // ONE path with the card's Run (gen.run): the host's executeNode opens the run in the worker's lane on the
      // canvas captured now, settles the card's lastRun (done / failed / cancelled) and rethrows for the command
      const canvasId = canvasStore.getState().id ?? undefined;
      const result = await runExecutor({ id: n.id, type: NODE_TRANSCRIBE, data: n.data as Record<string, unknown> }, { ...(canvasId ? { canvasId } : {}), commandId: cmd.commandId, rethrow: true });
      return result?.value as { transcriptNodeId: string; words: number; language: string };
    },
  );

  ctx.commands.register(
    {
      name: "getTranscript",
      risk: "read",
      title: "Read a transcript",
      description: "The words (text, start, end, probability — the exact moment each was spoken), the subtitle cues (segments) and the language of a Captions card.",
      params: z.object({ nodeId }),
      result: z.object({ language: z.string(), durationSec: z.number().optional(), words: z.array(z.object({ text: z.string(), start: z.number(), end: z.number(), prob: z.number().optional() })), segments: z.array(z.object({ start: z.number(), end: z.number(), text: z.string() })) }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ nodeId: id }) => {
      const d = requireNode(id, NODE_TRANSCRIPT).data as { language?: string; durationSec?: number; words?: Word[]; segments?: Segment[] };
      return { language: d.language ?? "", ...(d.durationSec !== undefined ? { durationSec: d.durationSec } : {}), words: d.words ?? [], segments: d.segments ?? [] };
    },
  );

  ctx.commands.register(
    {
      name: "transcriptSrt",
      risk: "read",
      title: "Transcript as SRT",
      description: "The Captions card's transcription as SubRip subtitle text: the cues (a sentence, a pause, 42 characters or 5 s each), or with words: true one cue per WORD with its start and end.",
      params: z.object({ nodeId, words: z.boolean().optional().describe("true = one cue per word (the word-by-word file); default the captions") }),
      result: z.object({ srt: z.string() }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ nodeId: id, words }) => {
      const d = requireNode(id, NODE_TRANSCRIPT).data as { words?: Word[]; segments?: Segment[] };
      return { srt: toSrt({ words: d.words ?? [], segments: d.segments }, { words: words === true }) };
    },
  );

  ctx.commands.register(
    {
      name: "exportSrt",
      risk: "change",
      title: "Export subtitles (.srt)…",
      description: "Save the Captions card's subtitles as a .srt file through a save dialog — the captions, or with words: true one cue per word (UI only — an agent reads py.transcriptSrt; the run already wrote both, data.srtPath / data.wordsSrtPath).",
      params: z.object({ nodeId, words: z.boolean().optional().describe("true = the word-by-word file") }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: false,
    },
    async ({ nodeId: id, words }) => {
      const n = requireNode(id, NODE_TRANSCRIPT);
      const d = n.data as { words?: Word[]; segments?: Segment[]; name?: string };
      if (!isTauri) throw new KernelError("NOT_AVAILABLE", "Saving a file needs the desktop app.", "Copy the text with py.transcriptSrt instead.");
      const { save } = await import("@tauri-apps/plugin-dialog");
      const { writeTextFile } = await import("@tauri-apps/plugin-fs");
      const perWord = words === true;
      const path = await save({ defaultPath: `${(d.name ?? "subtitles").replace(/[^\w.-]+/g, "_")}${perWord ? ".words" : ""}.srt`, filters: [{ name: "SubRip subtitles", extensions: ["srt"] }] });
      if (!path) return;
      await writeTextFile(path, toSrt({ words: d.words ?? [], segments: d.segments }, { words: perWord }));
      ctx.ui.toast(`Saved ${path}`);
    },
  );

  ctx.commands.register(
    {
      name: "info",
      risk: "read",
      title: "Python environment",
      description: "What the Python worker can do: its Python, whether faster-whisper / Demucs import, CUDA, the Whisper models already downloaded. NOT_AVAILABLE with the reason when the worker is not running.",
      params: z.object({}),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async () => {
      if (!isTauri) throw new KernelError("NOT_AVAILABLE", "Workers need the desktop app.", "");
      const why = pythonUnavailableReason();
      if (why) throw new KernelError("NOT_AVAILABLE", why, "node scripts/setup-python.mjs makes the Python environment.");
      return (await getWorkerClient()!.request("pyInfo", {}, { timeoutMs: 30_000 })) as Record<string, unknown>;
    },
  );
}
