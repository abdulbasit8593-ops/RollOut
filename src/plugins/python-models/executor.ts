/**
 * The Transcribe card's executor (PY-3) — what `gen.run` runs for a
 * `py.transcribe` node, inside a kernel run:
 *
 *   1. find the source: the Audio card on `in` (or a video connected directly)
 *      → the video card it stands for → a FILE the Python worker can open
 *      (an asset's path as is; a generated clip's bytes written once to
 *      $APPDATA/python-models/<nodeId>.<ext>);
 *   2. ask the Python worker for `transcribe` (its progress feeds the run and
 *      the card; a cancelled run cancels the task on the worker). The run
 *      waits QUEUED in the lane `worker:python-worker` until the worker's
 *      `started` line (onStarted) — a transcription behind a busy worker
 *      reads "Queued · 1 ahead"; a worker that never sends the line is
 *      started by its first progress (the SDK's fallback);
 *   3. put the result on the canvas: a `py.transcript` card right of the
 *      transcriber, mirroring the video's media (a reference, I16) plus the
 *      words, joined by a result edge — one undo step.
 *
 * Off the desktop, or without the Python worker, it refuses with the
 * sentence the Processes tab shows for that worker.
 */
import type { Node } from "@xyflow/react";
import type { ExecutorRunOpts, NodeExecutor, NodeRunResult, PluginContext, RunHandle } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import { PYTHON_WORKER_ID } from "../../kernel/protocol/worker";
import { mediaTypeOf } from "../../kernel/registry/inspectorSections";
import { canvasStore } from "../../state/canvasStore";
import { getStorage } from "../../storage/storage";
import { isTauri } from "../../platform/platform";
import { getWorkerClient } from "../../worker/wiring";
import { workerRows } from "../../worker/workersStore";
import { resultEdge } from "../../canvas/edgeRules";
import { displayName } from "../../canvas/displayName";
import { createNode, stripDerived, withGeometry } from "../../canvas/createNode";
import { placeOnCanvas } from "../../state/nodeOutcomeSink";
import { NODE_AUDIO, NODE_TRANSCRIPT } from "./nodeTypes";
import { mirrorMedia, type TranscriptResult } from "./transcript";

const TRANSCRIBE_TIMEOUT_MS = 4 * 60 * 60 * 1000;
/** every transcription run waits in the Python worker's lane (one task at a time there — "N ahead" is exact) */
export const TRANSCRIBE_RUN: Required<ExecutorRunOpts> = { lane: `worker:${PYTHON_WORKER_ID}`, verb: "Transcribing" };
const PROGRESS_EVERY_MS = 200; // a long clip on a CPU can take an hour; the worker's cancel is the way out

const nodes = () => canvasStore.getState().nodes;
const byId = (id: string) => nodes().find((n) => n.id === id);
const like = (n: Node) => ({ id: n.id, type: n.type, data: n.data as Record<string, unknown> });

/** the video card a transcriber will read: through its Audio card, or a video connected directly */
export function sourceVideoOf(transcriberId: string): { video: Node; audio: Node | null } | null {
  const edge = canvasStore.getState().edges.find((e) => e.target === transcriberId && (e.targetHandle === "in" || e.targetHandle == null));
  if (!edge) return null;
  const src = byId(edge.source);
  if (!src) return null;
  if (src.type === NODE_AUDIO) {
    const v = byId(String((src.data as { sourceNodeId?: string }).sourceNodeId ?? ""));
    return v && mediaTypeOf(like(v)) === "video" ? { video: v, audio: src } : null;
  }
  return mediaTypeOf(like(src)) === "video" ? { video: src, audio: null } : null;
}

const EXT: Record<string, string> = { "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "video/x-matroska": "mkv" };

/** a path on disk the worker can open: the asset's own file, or the stored bytes written once under $APPDATA */
async function filePathFor(video: Node): Promise<string> {
  const d = video.data as { path?: string; blobKey?: string; ephemeral?: boolean };
  if (d.path && !d.ephemeral) return d.path;
  if (!d.blobKey) throw new KernelError("NOT_READY", "This video has no bytes on this computer (a session-only file) — save it first.", "");
  const blob = await getStorage().getPoster(d.blobKey);
  if (!blob) throw new KernelError("NOT_FOUND", "The video's bytes are gone from the store.", d.blobKey);
  const [{ appDataDir, join }, fs] = await Promise.all([import("@tauri-apps/api/path"), import("@tauri-apps/plugin-fs")]);
  const dir = await join(await appDataDir(), "python-models");
  if (!(await fs.exists(dir))) await fs.mkdir(dir, { recursive: true });
  const path = await join(dir, `${video.id.replace(/[^\w.-]+/g, "_")}.${EXT[blob.type] ?? "mp4"}`);
  if (!(await fs.exists(path))) await fs.writeFile(path, new Uint8Array(await blob.arrayBuffer()));
  return path;
}

function patch(nodeId: string, p: Record<string, unknown>): void {
  if (byId(nodeId)) canvasStore.getState().updateNodeData(nodeId, p); // a background patch — never a snapshot
}

/** the sentence behind a missing Python worker (the Processes tab shows the same one) */
export function pythonUnavailableReason(): string | null {
  const client = getWorkerClient();
  if (!client) return "Workers need the desktop app.";
  if (client.available(PYTHON_WORKER_ID)) return null;
  const row = workerRows().find((r) => r.workerId === PYTHON_WORKER_ID);
  return row?.reason || `The Python worker is ${row?.state ?? client.state(PYTHON_WORKER_ID)} — see Processes → Workers.`;
}

/** the word-timeline card for a transcriber (`gen`) on a canvas whose nodes `lookup` reads */
function transcriptCard(gen: Node, video: Node, result: TranscriptResult, lookup: (id: string) => Node | undefined): Node {
  const gw = (gen.measured?.width as number | undefined) ?? (typeof gen.width === "number" ? gen.width : 280);
  const name = `${displayName(like(video), (x) => lookup(x)).text} · words`;
  // the node factory: the manifest's box (320 wide, the picture's height from the video's ratio, the word strip under it)
  return createNode(
    NODE_TRANSCRIPT,
    { x: gen.position.x + gw + 60, y: gen.position.y },
    {
      ...mirrorMedia(video.data as Record<string, unknown>),
      name,
      status: "ready",
      sourceNodeId: video.id,
      transcriberId: gen.id,
      language: result.language,
      languageProb: result.languageProb,
      model: result.model,
      device: result.device,
      vocalsSeparated: result.vocalsSeparated ?? false,
      words: result.words,
      segments: result.segments,
      transcribedAt: Date.now(),
    },
  );
}

/** insert the word-timeline card right of the transcriber, joined by a result edge — one undo step */
export function placeTranscript(transcriberId: string, video: Node, result: TranscriptResult): string {
  const cs = canvasStore.getState();
  const gen = byId(transcriberId);
  if (!gen) throw new KernelError("NOT_FOUND", "The transcriber left the canvas while the model ran.", "");
  const node = transcriptCard(gen, video, result, byId);
  cs.snapshot();
  cs.mutate((d) => ({ nodes: [...d.nodes, node], edges: [...d.edges, resultEdge(transcriberId, node.id)] }), { snapshot: false });
  return node.id;
}

/**
 * The word card on the canvas the run STARTED on (the node status standard, C6): the open canvas as
 * above; a canvas the user switched away from gets the card in its stored document (the canvas lane),
 * so returning to it shows the words and the transcriber's Done.
 */
async function placeTranscriptOn(canvasId: string | undefined, transcriberId: string, video: Node, result: TranscriptResult): Promise<string> {
  if (!canvasId || canvasStore.getState().id === canvasId) return placeTranscript(transcriberId, video, result);
  const placed = await placeOnCanvas(
    canvasId,
    () => placeTranscript(transcriberId, video, result),
    (doc) => {
      const find = (id: string) => (doc.nodes as Node[]).find((n) => n.id === id);
      const gen = find(transcriberId);
      if (!gen) return null;
      // a stored node carries no derived box: re-derive it, so the card lands where the open canvas would put it
      const node = stripDerived(transcriptCard(withGeometry(gen), video, result, find));
      return { doc: { ...doc, nodes: [...doc.nodes, node], edges: [...doc.edges, resultEdge(transcriberId, node.id)] }, value: node.id };
    },
  );
  if (!placed) throw new KernelError("NOT_FOUND", "The transcriber left its canvas while the model ran.", `canvas ${canvasId}`);
  return placed;
}

/** the card's outcome: "Done · 812 words · en", the word card it made, and the command's result as `value` */
export const transcribeExecutor: NodeExecutor = async ({ node, run, ctx }): Promise<NodeRunResult> => {
  const out = await transcribeNode(node.id, run, ctx);
  return { note: `${out.words} words · ${out.language}`, resultNodeId: out.transcriptNodeId, value: out };
};

export async function transcribeNode(nodeId: string, run: RunHandle, ctx: PluginContext): Promise<{ transcriptNodeId: string; words: number; language: string }> {
  const gen = byId(nodeId);
  if (!gen) throw new KernelError("NOT_FOUND", `No node "${nodeId}" on the open canvas.`, "");
  const src = sourceVideoOf(nodeId);
  if (!src) throw new KernelError("NOT_READY", "Connect a video (or an Audio card) to the transcriber first.", "");
  // the card says why it cannot run (the docs promise it), the command refuses honestly
  const why = isTauri ? pythonUnavailableReason() : "Transcription needs the desktop app — the Python worker runs there.";
  if (why) {
    patch(nodeId, { status: "failed", progressPct: null, progressNote: "", error: why });
    throw new KernelError("NOT_AVAILABLE", why, "node scripts/setup-python.mjs makes the Python environment; the Processes tab lists the workers.");
  }
  const client = getWorkerClient()!;
  const d = gen.data as { model?: string; language?: string; separateVocals?: string };
  const settingOr = (v: string | undefined, key: string) => (v && v !== "auto" ? v : (ctx.settings.get<string>(key) ?? "auto"));
  const params = { model: settingOr(d.model, "model"), language: d.language ?? "auto", separateVocals: settingOr(d.separateVocals, "separateVocals") };
  // the run stays QUEUED until the worker takes the task (its `started` line below); the card keeps its legacy "running" word meanwhile
  patch(nodeId, { status: "running", progressPct: 1, progressNote: "preparing the audio source", error: undefined });
  try {
    const path = await filePathFor(src.video);
    patch(nodeId, { progressNote: "waiting for the Python worker" });
    const ac = new AbortController();
    run.onCancel(() => ac.abort());
    ctx.log.info(`transcribing "${displayName(like(src.video), (x) => byId(x)).text}" — model ${params.model}, vocals ${params.separateVocals}`);
    // the worker may report many segments a second on a GPU: the run and the card take at most five a second (the last one always lands)
    let lastPatch = 0;
    let pendingPatch: ReturnType<typeof setTimeout> | null = null;
    let latest: { pct?: number; note?: string } | null = null;
    const flush = () => {
      pendingPatch = null;
      if (!latest) return;
      lastPatch = Date.now();
      run.progress(latest.pct, latest.note);
      patch(nodeId, { progressPct: latest.pct ?? null, progressNote: latest.note ?? "" });
      latest = null;
    };
    const result = await client.request<TranscriptResult>("transcribe", { path, ...params }, {
      timeoutMs: TRANSCRIBE_TIMEOUT_MS,
      signal: ac.signal,
      // the worker took the task off its queue: Queued → Running (a worker without the line is started by its first progress)
      onStarted: () => {
        run.started();
        patch(nodeId, { progressNote: "starting" });
      },
      onProgress: (p) => {
        latest = p;
        const wait = PROGRESS_EVERY_MS - (Date.now() - lastPatch);
        if (wait <= 0) flush();
        else if (!pendingPatch) pendingPatch = setTimeout(flush, wait);
      },
    });
    if (pendingPatch) clearTimeout(pendingPatch);
    if (!result || !Array.isArray(result.words)) throw new KernelError("BAD_RESPONSE", "The worker's transcription had no words.", JSON.stringify(result).slice(0, 400));
    const transcriptNodeId = await placeTranscriptOn(run.canvasId, nodeId, src.video, result);
    patch(nodeId, { status: "done", progressPct: 100, progressNote: `${result.words.length} words · ${result.language}`, lastResultNodeId: transcriptNodeId, lastRunAt: Date.now() });
    ctx.log.info(`transcribed ${result.words.length} words (${result.language}, ${result.model} on ${result.device ?? "?"}${result.vocalsSeparated ? ", vocals separated" : ""})`);
    ctx.ui.toast(`Transcribed ${result.words.length} words`);
    return { transcriptNodeId, words: result.words.length, language: result.language };
  } catch (e) {
    const code = (e as { code?: string }).code;
    const msg = e instanceof Error ? e.message : String(e);
    patch(nodeId, { status: code === "CANCELLED" ? "idle" : "failed", progressPct: null, progressNote: code === "CANCELLED" ? "cancelled" : "", error: code === "CANCELLED" ? undefined : msg });
    throw e;
  }
}
