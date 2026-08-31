/**
 * Phase 11: the webview half of the OS-worker system — a pure task client.
 * The transport (Tauri listen + the worker_task invoke) is INJECTED, exactly
 * like the Phase 10 agent bridge: this file may import neither @tauri-apps nor
 * src/platform (tests/kernelImports.test.ts), and tests drive it with fakes.
 *
 * Availability is a small state machine fed by supervisor events: hello →
 * available; crashed → every in-flight task rejects WORKER_GONE and the client
 * waits for the restart's hello; dead (three strikes) / unavailable (no
 * binary, disabled) → callers fall back to the webview path (I1) — the
 * library asks `available()` before every hash.
 */
import type { SupervisorEvent } from "../protocol/worker";

export type WorkerClientState = "starting" | "available" | "unavailable" | "dead";

export interface WorkerTransport {
  /** Subscribe to worker://event payloads; returns an unsubscribe function. */
  onEvent(cb: (evt: SupervisorEvent) => void): () => void;
  /** Hand one task to the supervisor (the worker_task invoke). */
  submit(task: { taskId: string; kind: string; payload: unknown }): Promise<void>;
}

export interface WorkerClient {
  state(): WorkerClientState;
  available(): boolean;
  /** Run one task; rejects WORKER_UNAVAILABLE / WORKER_BUSY / WORKER_GONE / TIMEOUT or the worker's own error. */
  request<T = unknown>(kind: string, payload: unknown): Promise<T>;
  /** The first real job: the library fingerprint, byte-for-byte (the worker trusts the caller's size, like fingerprintPath). */
  hashFile(path: string, size: number): Promise<string>;
  /** Every supervisor event, for narration/UI. */
  onStatus(cb: (evt: SupervisorEvent) => void): () => void;
  stop(): void;
}

const DEFAULT_TASK_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_IN_FLIGHT = 64;

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

function kerr(code: string, message: string, detail?: string): Error {
  return Object.assign(new Error(message), { code, ...(detail ? { detail } : {}) });
}

export function createWorkerClient(opts: {
  transport: WorkerTransport;
  taskTimeoutMs?: number;
  maxInFlight?: number;
}): WorkerClient {
  const timeoutMs = opts.taskTimeoutMs ?? DEFAULT_TASK_TIMEOUT_MS;
  const maxInFlight = opts.maxInFlight ?? DEFAULT_MAX_IN_FLIGHT;
  let state: WorkerClientState = "starting";
  let seq = 0;
  const pending = new Map<string, Pending>();
  const statusSubs = new Set<(evt: SupervisorEvent) => void>();
  let stopped = false;

  const rejectAll = (code: string, message: string): void => {
    for (const [, p] of pending) {
      clearTimeout(p.timer);
      p.reject(kerr(code, message));
    }
    pending.clear();
  };

  const offEvents = opts.transport.onEvent((evt) => {
    if (stopped) return;
    switch (evt.type) {
      case "hello":
        state = "available";
        break;
      case "crashed":
        // the process is gone — so is every task it held; a restart re-hellos
        state = evt.willRestart ? "starting" : "dead";
        rejectAll("WORKER_GONE", "the worker crashed mid-task — the caller should fall back");
        break;
      case "dead":
        state = "dead";
        rejectAll("WORKER_GONE", "the worker gave up after three restarts");
        break;
      case "unavailable":
        state = "unavailable";
        rejectAll("WORKER_UNAVAILABLE", "no worker is running");
        break;
      case "result": {
        const p = pending.get(evt.taskId);
        if (!p) break; // a late result after timeout/crash — benign
        pending.delete(evt.taskId);
        clearTimeout(p.timer);
        if (evt.ok) p.resolve(evt.value);
        else p.reject(kerr(evt.error?.code ?? "WORKER_ERROR", evt.error?.message ?? "the worker reported a failure", evt.error?.detail));
        break;
      }
      default:
        break; // spawned/responsive/unresponsive/progress/log: narration only
    }
    for (const cb of statusSubs) {
      try {
        cb(evt);
      } catch {
        /* a status listener must never break the client */
      }
    }
  });

  const request = async <T>(kind: string, payload: unknown): Promise<T> => {
    if (state !== "available") throw kerr("WORKER_UNAVAILABLE", `the worker is ${state} — use the webview fallback`);
    if (pending.size >= maxInFlight) throw kerr("WORKER_BUSY", `over ${maxInFlight} tasks in flight — retry shortly`);
    const taskId = `task_${Date.now().toString(36)}_${++seq}`;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(taskId);
        reject(kerr("TIMEOUT", `the worker did not answer "${kind}" within ${timeoutMs}ms`));
      }, timeoutMs);
      pending.set(taskId, { resolve: resolve as (v: unknown) => void, reject, timer });
      opts.transport.submit({ taskId, kind, payload }).catch((e) => {
        if (!pending.has(taskId)) return;
        pending.delete(taskId);
        clearTimeout(timer);
        reject(kerr("WORKER_UNAVAILABLE", `could not hand the task over: ${e instanceof Error ? e.message : String(e)}`));
      });
    });
  };

  return {
    state: () => state,
    available: () => state === "available",
    request,
    hashFile: async (path, size) => {
      const out = (await request<{ hash?: unknown }>("hashFile", { path, size })) ?? {};
      if (typeof out.hash !== "string" || out.hash.length !== 64) {
        throw kerr("WORKER_ERROR", "the worker's hashFile answer was not a 64-hex digest");
      }
      return out.hash;
    },
    onStatus: (cb) => {
      statusSubs.add(cb);
      return () => statusSubs.delete(cb);
    },
    stop: () => {
      stopped = true;
      offEvents();
      rejectAll("STOPPED", "the worker client stopped");
      statusSubs.clear();
    },
  };
}
