/**
 * The Transcribe card's executor (PY-3) — what `gen.run` runs for a
 * `py.transcribe` node, inside a kernel run:
 *
 *   1. find the source: the Audio card on `in` (or a video connected directly)
 *      → the video card it stands for → a FILE the Python worker can open
 *      (an asset's path as is; a generated clip's bytes written once to
 *      $APPDATA/python-models/<nodeId>.<ext>);
 *   2. ask the Python worker for `transcribe` (its progress feeds the RUN —
 *      the card's pill and status line read it from the run registry; a
 *      cancelled run cancels the task on the worker). The run waits QUEUED in
 *      the lane `worker:python-worker` until the worker's `started` line
 *      (onStarted) — a transcription behind a busy worker reads "Queued · 1
 *      ahead"; a worker that never sends the line is started by its first
 *      progress (the SDK's fallback); the worker's heartbeat verdict
 *      (`worker.statusChanged`) is mirrored onto the run's unresponsive flag;
 *   3. write the `.srt` file: beside the video when it lives on disk, else
 *      under $APPDATA/python-models/ (a failure is logged, never fatal: the
 *      card still carries the text);
 *   4. put the result on the canvas: a CAPTIONS card (`py.transcript`) right
 *      of the transcriber — the words, the cues, the file path; never the
 *      video's media again — joined by a result edge, one undo step.
 *
 * Off the desktop, or without the Python worker, it throws NOT_AVAILABLE with
 * the sentence the Processes tab shows for that worker; the host settles the
 * card failed with it. The executor never writes status, progress or an
 * outcome into node data (the node status standard, S7) — `py.transcribe`
 * and the card's Run both reach it through the host's executeNode.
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
import { cuesFromWords, toSrt, type TranscriptResult } from "./transcript";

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

/** the sentence behind a missing Python worker (the Processes tab shows the same one) */
export function pythonUnavailableReason(): string | null {
  const client = getWorkerClient();
  if (!client) return "Workers need the desktop app.";
  if (client.available(PYTHON_WORKER_ID)) return null;
  const row = workerRows().find((r) => r.workerId === PYTHON_WORKER_ID);
  return row?.reason || `The Python worker is ${row?.state ?? client.state(PYTHON_WORKER_ID)} — see Processes → Workers.`;
}

/** the two files a run writes: the captions (`clip.srt`) and the word-by-word cues (`clip.words.srt`); null = could not be written */
export interface SrtFiles {
  srtPath?: string | null;
  wordsSrtPath?: string | null;
}

/** the `.srt` beside a video that lives on disk (`clip.mp4` → `clip.srt` / `clip.words.srt`); a stored clip's goes under the app's data folder */
export async function srtPathFor(video: Node, kind: "cues" | "words" = "cues"): Promise<string> {
  const ext = kind === "words" ? ".words.srt" : ".srt";
  const d = video.data as { path?: string; ephemeral?: boolean };
  if (d.path && !d.ephemeral) return d.path.replace(/\.[^.\\/]+$/, "") + ext;
  const { appDataDir, join } = await import("@tauri-apps/api/path");
  return join(await appDataDir(), "python-models", `${video.id.replace(/[^\w.-]+/g, "_")}${ext}`);
}

async function writeOne(video: Node, kind: "cues" | "words", text: string, logWarn: (msg: string) => void): Promise<string | null> {
  try {
    const path = await srtPathFor(video, kind);
    const fs = await import("@tauri-apps/plugin-fs");
    const dir = path.replace(/[\\/][^\\/]*$/, "");
    if (dir && !(await fs.exists(dir))) await fs.mkdir(dir, { recursive: true });
    await fs.writeTextFile(path, text);
    return path;
  } catch (e) {
    logWarn(`could not write the ${kind === "words" ? ".words.srt" : ".srt"} file (${e instanceof Error ? e.message : String(e)}) — the captions card still holds the text`);
    return null;
  }
}

/**
 * Write the subtitle files beside the video: the captions (the cues) and the word-by-word file (one cue per
 * word — the exact moment each word was spoken). A file that could not be written (the browser build, a
 * read-only folder) is null — the card still has the text and Save works.
 */
export async function writeSrtFiles(video: Node, result: TranscriptResult, logWarn: (msg: string) => void): Promise<SrtFiles> {
  if (!isTauri) return {};
  const srtPath = await writeOne(video, "cues", toSrt({ words: result.words, segments: result.segments }), logWarn);
  const wordsSrtPath = result.words.length ? await writeOne(video, "words", toSrt({ words: result.words }, { words: true }), logWarn) : null;
  return { srtPath, wordsSrtPath };
}

/** the worker's result with the subtitle cues built from its words (`cuesFromWords`, the one rule for every model); a result with no words keeps the worker's segments */
export function withCues(result: TranscriptResult): TranscriptResult {
  return result.words.length ? { ...result, segments: cuesFromWords(result.words) } : result;
}

/** the captions card for a transcriber (`gen`) on a canvas whose nodes `lookup` reads */
function transcriptCard(gen: Node, video: Node, result: TranscriptResult, lookup: (id: string) => Node | undefined, files: SrtFiles): Node {
  const gw = (gen.measured?.width as number | undefined) ?? (typeof gen.width === "number" ? gen.width : 280);
  const name = `${displayName(like(video), (x) => lookup(x)).text} · captions`;
  // the node factory: the manifest's fixed box; no media field — the card is the captions, the video stays its own card
  return createNode(
    NODE_TRANSCRIPT,
    { x: gen.position.x + gw + 60, y: gen.position.y },
    {
      name,
      sourceNodeId: video.id,
      transcriberId: gen.id,
      language: result.language,
      languageProb: result.languageProb,
      durationSec: result.durationSec,
      model: result.model,
      device: result.device,
      vocalsSeparated: result.vocalsSeparated ?? false,
      words: result.words,
      segments: result.segments,
      ...(files.srtPath ? { srtPath: files.srtPath } : {}),
      ...(files.wordsSrtPath ? { wordsSrtPath: files.wordsSrtPath } : {}),
      transcribedAt: Date.now(),
    },
  );
}

/** insert the captions card right of the transcriber, joined by a result edge — one undo step */
export function placeTranscript(transcriberId: string, video: Node, result: TranscriptResult, files: SrtFiles = {}): string {
  const cs = canvasStore.getState();
  const gen = byId(transcriberId);
  if (!gen) throw new KernelError("NOT_FOUND", "The transcriber left the canvas while the model ran.", "");
  const node = transcriptCard(gen, video, result, byId, files);
  cs.snapshot();
  cs.mutate((d) => ({ nodes: [...d.nodes, node], edges: [...d.edges, resultEdge(transcriberId, node.id)] }), { snapshot: false });
  return node.id;
}

/**
 * The captions card on the canvas the run STARTED on (the node status standard, C6): the open canvas as
 * above; a canvas the user switched away from gets the card in its stored document (the canvas lane),
 * so returning to it shows the captions and the transcriber's Done.
 */
async function placeTranscriptOn(canvasId: string | undefined, transcriberId: string, video: Node, result: TranscriptResult, files: SrtFiles): Promise<string> {
  if (!canvasId || canvasStore.getState().id === canvasId) return placeTranscript(transcriberId, video, result, files);
  const placed = await placeOnCanvas(
    canvasId,
    () => placeTranscript(transcriberId, video, result, files),
    (doc) => {
      const find = (id: string) => (doc.nodes as Node[]).find((n) => n.id === id);
      const gen = find(transcriberId);
      if (!gen) return null;
      // a stored node carries no derived box: re-derive it, so the card lands where the open canvas would put it
      const node = stripDerived(transcriptCard(withGeometry(gen), video, result, find, files));
      return { doc: { ...doc, nodes: [...doc.nodes, node], edges: [...doc.edges, resultEdge(transcriberId, node.id)] }, value: node.id };
    },
  );
  if (!placed) throw new KernelError("NOT_FOUND", "The transcriber left its canvas while the model ran.", `canvas ${canvasId}`);
  return placed;
}

/**
 * The card's outcome: "Done · 812 words · en", the captions card it made, and the command's result as `value`.
 * The node status standard (S7): the executor writes NOTHING into the card's data - its live state is the run
 * (queued until the worker's `started` line, progress through `run.progress`, the worker's heartbeat verdict
 * as the run's unresponsive flag) and its outcome is the host's settle (`lastRun`). The only canvas write is
 * the captions card itself (placeTranscript, one undo step).
 */
export const transcribeExecutor: NodeExecutor = async ({ node, run, ctx }): Promise<NodeRunResult> => {
  const out = await transcribeNode(node.id, run, ctx);
  return { note: `${out.words} words · ${out.language}`, resultNodeId: out.transcriptNodeId, value: out };
};

async function transcribeNode(nodeId: string, run: RunHandle, ctx: PluginContext): Promise<{ transcriptNodeId: string; words: number; language: string }> {
  const gen = byId(nodeId);
  if (!gen) throw new KernelError("NOT_FOUND", `No node "${nodeId}" on the open canvas.`, "");
  const src = sourceVideoOf(nodeId);
  if (!src) throw new KernelError("NOT_READY", "Connect a video (or an Audio card) to the transcriber first.", "");
  // no worker: the host settles the card failed with this sentence (its lastRun), the command refuses with it
  const why = isTauri ? pythonUnavailableReason() : "Transcription needs the desktop app — the Python worker runs there.";
  if (why) throw new KernelError("NOT_AVAILABLE", why, "node scripts/setup-python.mjs makes the Python environment; the Processes tab lists the workers.");
  const client = getWorkerClient()!;
  const d = gen.data as { model?: string; language?: string; separateVocals?: string };
  const settingOr = (v: string | undefined, key: string) => (v && v !== "auto" ? v : (ctx.settings.get<string>(key) ?? "auto"));
  const params = { model: settingOr(d.model, "model"), language: d.language ?? "auto", separateVocals: settingOr(d.separateVocals, "separateVocals") };
  // R9: while this run rides the worker, the supervisor's heartbeat verdict is the run's flag (never a status)
  const offWorkerStatus = ctx.events.on("worker.statusChanged", (e) => {
    const p = e.payload as { workerId?: string; state?: string };
    if (p.workerId === PYTHON_WORKER_ID) run.setUnresponsive(p.state === "unresponsive");
  });
  // the worker may report many segments a second on a GPU: the run takes at most five a second (the last one always lands)
  let lastProgress = 0;
  let pendingProgress: ReturnType<typeof setTimeout> | null = null;
  let latest: { pct?: number; note?: string } | null = null;
  const flush = () => {
    pendingProgress = null;
    if (!latest) return;
    lastProgress = Date.now();
    run.progress(latest.pct, latest.note);
    latest = null;
  };
  try {
    const path = await filePathFor(src.video);
    const ac = new AbortController();
    run.onCancel(() => ac.abort());
    ctx.log.info(`transcribing "${displayName(like(src.video), (x) => byId(x)).text}" — model ${params.model}, vocals ${params.separateVocals}`);
    // the run stays QUEUED in the lane worker:python-worker until the worker takes the task (its `started` line);
    // a worker without the line is started by its first progress (the SDK's fallback)
    const raw = await client.request<TranscriptResult>("transcribe", { path, ...params }, {
      timeoutMs: TRANSCRIBE_TIMEOUT_MS,
      signal: ac.signal,
      onStarted: () => run.started(),
      onProgress: (p) => {
        latest = p;
        const wait = PROGRESS_EVERY_MS - (Date.now() - lastProgress);
        if (wait <= 0) flush();
        else if (!pendingProgress) pendingProgress = setTimeout(flush, wait);
      },
    });
    if (!raw || !Array.isArray(raw.words)) throw new KernelError("BAD_RESPONSE", "The worker's transcription had no words.", JSON.stringify(raw).slice(0, 400));
    // the cues come from the WORDS (sentence ends, pauses, 42 characters, 5 s), never from the worker's pieces: Parakeet's
    // pieces are the 25 s cuts of the voice detector, which read as one wall of text per cue
    const result = withCues(raw);
    const files = await writeSrtFiles(src.video, result, (m) => ctx.log.warn(m));
    const transcriptNodeId = await placeTranscriptOn(run.canvasId, nodeId, src.video, result, files);
    ctx.log.info(`transcribed ${result.words.length} words in ${result.segments.length} cues (${result.language}, ${result.model} on ${result.device ?? "?"}${result.vocalsSeparated ? ", vocals separated" : ""})${files.srtPath ? ` — ${files.srtPath}` : ""}${files.wordsSrtPath ? ` + ${files.wordsSrtPath.split(/[\\/]/).pop()}` : ""}`);
    ctx.ui.toast(`Transcribed ${result.words.length} words`);
    return { transcriptNodeId, words: result.words.length, language: result.language };
  } finally {
    if (pendingProgress) clearTimeout(pendingProgress);
    offWorkerStatus();
  }
}
