/**
 * Phase 11: the OS-worker protocol. Two contracts live here:
 *
 * 1. WORKER WIRE (NDJSON over stdio, Rust supervisor ⇄ worker binary): one
 *    JSON object per line — hello · heartbeat (every 500 ms) · task ·
 *    started (optional: the worker took the task off its queue) · progress ·
 *    result · log · shutdown · cancel (PY-1: stop one task). The Rust sides mirror these with
 *    serde structs; THIS file is the authority, and the cross-language hash
 *    parity fixtures are the drift gate.
 *
 * 2. SUPERVISOR EVENTS (what the WEBVIEW receives as the Tauri event
 *    `worker://event`): the forwarded worker messages plus the supervisor's
 *    own lifecycle verdicts (spawned / unresponsive / responsive / crashed /
 *    dead / unavailable). `worker://event` is a TAURI event name — the kernel
 *    hub's `namespace.noun` rule refuses `://` on purpose (the Phase 10
 *    stance): supervisor traffic never mixes with app events.
 */
import { z } from "zod";

/** Task kinds the media worker answers today. */
export const WORKER_KINDS = ["hashFile", "probeMeta"] as const;
/** PY-1 (2026-09-13): the kinds the Python model worker answers (src-tauri/python/worker/broll_worker.py). */
export const PYTHON_WORKER_KINDS = ["pyInfo", "probeAudio", "peaks", "transcribe", "frameSheet", "compareImages", "scanVideo", "seedFault", "loudness", "shots", "voiceActivity", "cropFrame"] as const;
/**
 * The Python worker's LIGHT lane: these kinds run on their own runner thread,
 * never queued behind a transcription (a waveform must not wait hours).
 */
export const PYTHON_LIGHT_KINDS = ["pyInfo", "probeAudio", "peaks", "frameSheet", "compareImages", "scanVideo", "loudness", "shots", "voiceActivity", "cropFrame"] as const;

/** the waveform's bucket count on the wire (the app's WAVE_BUCKETS) */
export const PEAKS_WIRE_BUCKETS = 640;

export const PeaksTaskPayloadSchema = z
  .strictObject({
    path: z.string().min(1).describe("absolute path of the media file"),
    buckets: z.number().int().min(16).max(4096).optional().describe("how many peak buckets (default 640)"),
  })
  .describe("python-worker `peaks` task: stream the first audio track as mono at 2 kHz into N max-abs buckets");

export const PeaksResultSchema = z
  .strictObject({
    peaks: z.array(z.number()).describe("N bucket peaks normalised to 0..1 (empty when the file has no audio)"),
    durationSec: z.number().nullable().describe("the audio track's length, when known"),
    hasAudio: z.boolean().describe("false = the file has no audio track (the app draws the flat 'no audio' line)"),
  })
  .describe("python-worker `peaks` result value");
export type PeaksResult = z.infer<typeof PeaksResultSchema>;

// ── harness kinds (FR-LOC-03, FR-CHK-03, FR-CHK-11): paths are absolute disk paths ──
export const FrameSheetPayloadSchema = z.object({
  path: z.string().describe("absolute path of the video"),
  out: z.string().describe("absolute path of the JPEG sheet to write"),
  count: z.number().int().min(1).max(36).default(12).describe("how many frames, evenly spaced"),
  cols: z.number().int().min(1).max(8).default(4).describe("tiles per row"),
  width: z.number().int().min(64).max(640).default(240).describe("width of one tile in pixels"),
});
export type FrameSheetPayload = z.input<typeof FrameSheetPayloadSchema>;
export const FrameSheetResultSchema = z.object({
  out: z.string(),
  times: z.array(z.number()).describe("the second of each tile"),
  durationSec: z.number(),
  width: z.number(),
  height: z.number(),
});
export type FrameSheetResult = z.infer<typeof FrameSheetResultSchema>;
export const CompareImagesPayloadSchema = z.object({
  a: z.string().describe("a picture or video path"),
  b: z.string().describe("a picture or video path"),
  aAtSec: z.number().min(0).default(0).describe("the second of a's frame when a is a video"),
  bAtSec: z.number().min(0).default(0).describe("the second of b's frame when b is a video"),
  out: z.string().optional().describe("a side-by-side JPEG to write"),
});
export type CompareImagesPayload = z.input<typeof CompareImagesPayloadSchema>;
export const CompareImagesResultSchema = z.object({
  diff: z.number().describe("mean absolute difference of two 64x64 grayscale pictures, 0..1"),
  hamming: z.number().int().describe("Hamming distance of the two 64-bit difference hashes"),
  aSize: z.tuple([z.number(), z.number()]),
  bSize: z.tuple([z.number(), z.number()]),
  out: z.string().optional(),
});
export type CompareImagesResult = z.infer<typeof CompareImagesResultSchema>;
export const ScanVideoPayloadSchema = z.object({
  path: z.string(),
  sampleFps: z.number().positive().max(30).default(10),
  blackLuma: z.number().default(16),
  minBlackSec: z.number().default(0.25),
  freezeDiff: z.number().default(0.0015),
  minFreezeSec: z.number().default(0.5),
});
export type ScanVideoPayload = z.input<typeof ScanVideoPayloadSchema>;
const SpanSchema = z.object({ start: z.number(), end: z.number() });
export const ScanVideoResultSchema = z.object({
  durationSec: z.number(),
  width: z.number(),
  height: z.number(),
  fps: z.number(),
  sampled: z.number().int(),
  black: z.array(SpanSchema),
  frozen: z.array(SpanSchema),
  meanLuma: z.number(),
  hasAudio: z.boolean(),
});
export type ScanVideoResult = z.infer<typeof ScanVideoResultSchema>;
export const SeedFaultPayloadSchema = z.object({
  path: z.string(),
  out: z.string(),
  fault: z.enum(["black", "freeze", "cut"]),
  atSec: z.number().min(0).optional(),
  lenSec: z.number().positive().optional(),
});
export type SeedFaultPayload = z.input<typeof SeedFaultPayloadSchema>;
export const SeedFaultResultSchema = z.object({ out: z.string(), durationSec: z.number(), fault: z.enum(["black", "freeze", "cut"]) });
export type SeedFaultResult = z.infer<typeof SeedFaultResultSchema>;

// ── worker kinds v2 (FR-LOC-04, FR-BRF-04, FR-CHK-07/08): all four are LIGHT ──
export const LoudnessPayloadSchema = z.object({
  path: z.string().describe("absolute path of the audio or video file"),
  windowSec: z.number().min(0.4).max(60).default(3).describe("length of each short-term loudness window in seconds"),
});
export type LoudnessPayload = z.input<typeof LoudnessPayloadSchema>;
export const LoudnessResultSchema = z.object({
  integratedLufs: z.number().nullable().describe("BS.1770 integrated loudness; null when the file is silent"),
  peakDb: z.number().describe("the highest sample in dBFS (-120 for digital silence)"),
  windows: z.array(z.object({ start: z.number(), lufs: z.number() })),
  silences: z.array(SpanSchema).describe("runs of at least 0.25 s that sit 20 LU or more below the integrated loudness"),
});
export type LoudnessResult = z.infer<typeof LoudnessResultSchema>;
export const ShotsPayloadSchema = z.object({
  path: z.string().describe("absolute path of the video"),
  threshold: z.number().min(0).max(1).default(0.35).describe("luma-histogram difference (0..1) that counts as a cut"),
  minShotSec: z.number().min(0).default(0.4).describe("a shot shorter than this is merged into its neighbour"),
  keyframesDir: z.string().optional().describe("when given, the middle frame of every shot is written there as a JPEG"),
});
export type ShotsPayload = z.input<typeof ShotsPayloadSchema>;
export const ShotsResultSchema = z.object({
  durationSec: z.number(),
  shots: z.array(SpanSchema.extend({ keyframePath: z.string().optional() })),
});
export type ShotsResult = z.infer<typeof ShotsResultSchema>;
export const VoiceActivityPayloadSchema = z.object({ path: z.string().describe("absolute path of the audio or video file") });
export type VoiceActivityPayload = z.input<typeof VoiceActivityPayloadSchema>;
export const VoiceActivityResultSchema = z.object({
  engine: z.enum(["silero", "energy"]).describe("silero when its model loads, else an energy rule"),
  speech: z.array(SpanSchema),
});
export type VoiceActivityResult = z.infer<typeof VoiceActivityResultSchema>;
export const CropFramePayloadSchema = z.object({
  path: z.string().describe("absolute path of a video or picture"),
  timeSec: z.number().min(0).default(0).describe("the second of the frame when the file is a video"),
  box: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().gt(0).max(1), h: z.number().gt(0).max(1) }).optional().describe("the part to keep, as fractions 0..1 of the full frame; absent = the whole frame"),
  out: z.string().describe("absolute path of the JPEG to write"),
});
export type CropFramePayload = z.input<typeof CropFramePayloadSchema>;
export const CropFrameResultSchema = z.object({ path: z.string(), width: z.number().int(), height: z.number().int() });
export type CropFrameResult = z.infer<typeof CropFrameResultSchema>;

export const MEDIA_WORKER_ID = "media-worker";
export const PYTHON_WORKER_ID = "python-worker";

/** The worker beats every 500 ms; 3 missed beats flag it unresponsive. */
export const WORKER_HEARTBEAT_MS = 500;

export const WorkerErrorSchema = z
  .strictObject({
    code: z.string().describe("machine-readable error code"),
    message: z.string().describe("one plain sentence"),
    detail: z.string().optional().describe("extra context (a path, a hint)"),
  })
  .describe("a worker-side failure, KernelError-shaped");

export const WorkerHelloSchema = z
  .strictObject({
    type: z.literal("hello").describe("the first line a worker prints"),
    workerId: z.string().describe("the worker's stable id (e.g. media-worker)"),
    kinds: z.array(z.string()).describe("task kinds this worker answers"),
    pid: z.number().describe("the OS process id"),
    version: z.string().describe("the worker binary's version"),
  })
  .describe("worker → supervisor: I am alive and speak these kinds");

export const WorkerHeartbeatSchema = z
  .strictObject({
    type: z.literal("heartbeat").describe("liveness pulse, every 500 ms"),
    ts: z.number().describe("the worker's clock, ms"),
  })
  .describe("worker → supervisor: still here");

export const WorkerTaskSchema = z
  .strictObject({
    type: z.literal("task").describe("a unit of work"),
    taskId: z.string().describe("correlation id the result echoes"),
    kind: z.string().describe("one of the worker's declared kinds"),
    payload: z.unknown().describe("kind-specific input (hashFile: {path, size})"),
  })
  .describe("supervisor → worker: do this");

export const WorkerStartedSchema = z
  .strictObject({
    type: z.literal("started").describe("the worker took the task off its queue and began it"),
    taskId: z.string().describe("which task"),
  })
  .describe("worker → supervisor: this task really began (optional — a worker that never sends it is started by its first progress line)");

export const WorkerProgressSchema = z
  .strictObject({
    type: z.literal("progress").describe("optional mid-task note"),
    taskId: z.string().describe("which task"),
    pct: z.number().optional().describe("0–100 when known"),
    note: z.string().optional().describe("one short line"),
  })
  .describe("worker → supervisor: how far along a task is");

export const WorkerResultSchema = z
  .strictObject({
    type: z.literal("result").describe("a task settled"),
    taskId: z.string().describe("which task"),
    ok: z.boolean().describe("true = value holds the answer"),
    value: z.unknown().optional().describe("kind-specific output (hashFile: {hash})"),
    error: WorkerErrorSchema.optional().describe("present when ok is false"),
  })
  .describe("worker → supervisor: the task's answer, exactly once");

export const WorkerLogSchema = z
  .strictObject({
    type: z.literal("log").describe("a narration line"),
    level: z.enum(["debug", "info", "warn", "error"]).describe("terminal level"),
    text: z.string().describe("the line (workers have no console in release)"),
  })
  .describe("worker → supervisor: say this in the Terminal");

export const WorkerShutdownSchema = z
  .strictObject({
    type: z.literal("shutdown").describe("finish up and exit cleanly"),
  })
  .describe("supervisor → worker: the app is closing");

export const WorkerCancelSchema = z
  .strictObject({
    type: z.literal("cancel").describe("stop one task (PY-1)"),
    taskId: z.string().describe("which task — the worker answers it with a CANCELLED result"),
  })
  .describe("supervisor → worker: the caller gave up on this task");

export const WorkerMessageSchema = z
  .discriminatedUnion("type", [WorkerHelloSchema, WorkerHeartbeatSchema, WorkerTaskSchema, WorkerStartedSchema, WorkerProgressSchema, WorkerResultSchema, WorkerLogSchema, WorkerShutdownSchema, WorkerCancelSchema])
  .describe("one NDJSON line on the worker wire");
export type WorkerMessage = z.infer<typeof WorkerMessageSchema>;

/* ------------------- what the webview receives (worker://event) ------------------- */

export const SupervisorEventSchema = z
  .discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("spawned").describe("the supervisor started (or restarted) a worker"),
      workerId: z.string().describe("which worker"),
      pid: z.number().describe("its OS process id"),
      restarts: z.number().describe("restarts so far this session"),
    }),
    WorkerHelloSchema,
    z.strictObject({
      type: z.literal("unresponsive").describe("3 heartbeats missed — flagged, not killed"),
      workerId: z.string().describe("which worker"),
      missedMs: z.number().describe("silence length, ms"),
    }),
    z.strictObject({
      type: z.literal("responsive").describe("heartbeats resumed — the flag clears"),
      workerId: z.string().describe("which worker"),
    }),
    z.strictObject({
      type: z.literal("crashed").describe("the process exited; every task it had STARTED is gone (a task still waiting in its queue is re-submitted after the restart)"),
      workerId: z.string().describe("which worker"),
      code: z.number().nullable().describe("the exit code (null = killed by signal)"),
      stderrTail: z.string().describe("the last stderr lines — the honest why"),
      willRestart: z.boolean().describe("false after the third strike"),
      restarts: z.number().describe("restarts so far this session"),
      manual: z.boolean().optional().describe("true when Activity → Kill / worker.kill ended it — a restart button, not a failure (narrated as a kill, never a crash)"),
    }),
    z.strictObject({
      type: z.literal("dead").describe("three strikes — the supervisor gave up until the next launch"),
      workerId: z.string().describe("which worker"),
    }),
    z.strictObject({
      type: z.literal("unavailable").describe("no worker binary / disabled — the webview fallback carries on (I1)"),
      workerId: z.string().optional().describe("which worker (absent = the whole supervisor is disabled)"),
      reason: z.string().describe("one plain sentence"),
    }),
    WorkerResultSchema,
    WorkerStartedSchema,
    WorkerProgressSchema,
    WorkerLogSchema,
  ])
  .describe("one worker://event payload the webview receives");
export type SupervisorEvent = z.infer<typeof SupervisorEventSchema>;

/** worker://metrics payload (1 Hz, straight to the Processes store — never the hub). */
export const WorkerMetricsSchema = z
  .strictObject({
    workerId: z.string().describe("which worker"),
    pid: z.number().describe("its OS process id"),
    cpu: z.number().describe("percent of one core"),
    rssBytes: z.number().describe("resident memory, bytes"),
    uptimeMs: z.number().describe("since the last (re)spawn"),
  })
  .describe("one worker://metrics payload");
export type WorkerMetrics = z.infer<typeof WorkerMetricsSchema>;
