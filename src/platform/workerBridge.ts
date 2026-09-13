// Phase 11: the Tauri half of the worker system (the agentBridge pattern) —
// the ONLY file where worker plumbing touches @tauri-apps. `worker://event`
// and `worker://metrics` are TAURI events (the hub's namespace.noun rule
// refuses `://` on purpose); the kernel client receives this transport
// injected and never knows.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

import type { WorkerMetrics } from "../kernel/protocol/worker";
import { SupervisorEventSchema, WorkerMetricsSchema } from "../kernel/protocol/worker";
import type { WorkerTransport } from "../kernel/workers/client";

/** listen() resolves async — the disposed flag covers a stop() landing first. */
function tauriListen<T>(name: string, cb: (payload: T) => void): () => void {
  let unlisten: (() => void) | null = null;
  let disposed = false;
  void listen<T>(name, (event) => cb(event.payload)).then((un) => {
    if (disposed) un();
    else unlisten = un;
  });
  return () => {
    disposed = true;
    unlisten?.();
  };
}

export function createTauriWorkerTransport(): WorkerTransport {
  return {
    // The zod schema is the wire authority — a Rust-side shape drift is
    // dropped with a console warning here, never handed to the client.
    onEvent: (cb) =>
      tauriListen<unknown>("worker://event", (raw) => {
        const parsed = SupervisorEventSchema.safeParse(raw);
        if (parsed.success) cb(parsed.data);
        else console.warn("worker://event dropped an off-protocol payload", raw);
      }),
    submit: (task) => invoke("worker_task", { taskId: task.taskId, kind: task.kind, payload: task.payload }),
    cancel: (taskId) => invoke<boolean>("worker_cancel", { taskId }),
  };
}

export function onWorkerMetrics(cb: (m: WorkerMetrics) => void): () => void {
  return tauriListen<unknown>("worker://metrics", (raw) => {
    const parsed = WorkerMetricsSchema.safeParse(raw);
    if (parsed.success) cb(parsed.data);
  });
}

/** The supervisor's process-table snapshot — the boot seed and the Processes
 *  Workers section's first paint (events may have fired before we listened). */
export interface WorkerInfoRow {
  workerId: string;
  pid: number;
  state: string;
  restarts: number;
  kinds: string[];
  version: string;
  uptimeMs: number;
  /** the honest sentence behind an unavailable/dead state ("" otherwise) */
  reason: string;
}

export interface WorkerInfo {
  /** "the supervisor is ENABLED" — false only under BCV_WORKER_DISABLE.
   *  A missing binary or a dead worker still serves its row (with reason). */
  running: boolean;
  workers: WorkerInfoRow[];
}

export function getWorkerInfo(): Promise<WorkerInfo> {
  return invoke<WorkerInfo>("get_worker_info");
}

export function killWorker(workerId: string): Promise<void> {
  return invoke("worker_kill", { workerId });
}
