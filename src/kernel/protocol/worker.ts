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
export const PYTHON_WORKER_KINDS = ["pyInfo", "probeAudio", "transcribe"] as const;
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
      type: z.literal("crashed").describe("the process exited; every in-flight task is gone"),
      workerId: z.string().describe("which worker"),
      code: z.number().nullable().describe("the exit code (null = killed by signal)"),
      stderrTail: z.string().describe("the last stderr lines — the honest why"),
      willRestart: z.boolean().describe("false after the third strike"),
      restarts: z.number().describe("restarts so far this session"),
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
