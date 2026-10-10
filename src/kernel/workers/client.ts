/**
 * Phase 11: the webview half of the OS-worker system — a pure task client.
 * The transport (Tauri listen + the worker_task invoke) is INJECTED, exactly
 * like the Phase 10 agent bridge: this file may import neither @tauri-apps nor
 * src/platform (tests/kernelImports.test.ts), and tests drive it with fakes.
 *
 * Availability is a small state machine PER WORKER (PY-1: the supervisor runs
 * a table of them — media-worker, python-worker), fed by supervisor events:
 * hello → available; crashed → every in-flight task of THAT worker rejects
 * WORKER_GONE and the client waits for the restart's hello; dead (three
 * strikes) / unavailable (no binary, disabled) → callers fall back to the
 * webview path (I1) — the library asks `available()` before every hash.
 * A task is routed by its KIND (the Rust side finds the worker that declared
 * it); the client remembers which worker declared which kind so a crash
 * rejects only that worker's tasks. PY-1 also gives a request its own
 * timeout, its progress (`onProgress`), and `cancel(taskId)` (the wire's
 * `cancel` line — the worker answers CANCELLED). The optional `started` line
 * (the worker took the task off its queue) reaches the caller as
 * `onStarted`, at most once per task; a worker that never sends it (the
 * media-worker) simply never calls it — the caller's first progress is the
 * fallback.
 */
import type { SupervisorEvent } from "../protocol/worker";
import { MEDIA_WORKER_ID, WORKER_KINDS } from "../protocol/worker";

export type WorkerClientState = "starting" | "available" | "unavailable" | "dead";

export interface WorkerTransport {
  /** Subscribe to worker://event payloads; returns an unsubscribe function. */
  onEvent(cb: (evt: SupervisorEvent) => void): () => void;
  /** Hand one task to the supervisor (the worker_task invoke). */
  submit(task: { taskId: string; kind: string; payload: unknown }): Promise<void>;
  /** PY-1: ask the worker holding a task to stop it (the worker_cancel invoke); optional for old transports */
  cancel?(taskId: string): Promise<boolean>;
}

export interface RequestOptions {
  /** overrides the client's default (a transcription runs minutes, not 30 s) */
  timeoutMs?: number;
  /** the worker's progress lines for THIS task */
  onProgress?: (p: { pct?: number; note?: string }) => void;
  /** the worker's `started` line for THIS task (it left the worker's queue) — at most once; never for a worker that does not send it */
  onStarted?: () => void;
  /** aborting the signal cancels the task on the worker and rejects CANCELLED */
  signal?: AbortSignal;
}

export interface WorkerClient {
  /** the state of one worker (the media worker when unnamed — the Phase 11 callers) */
  state(workerId?: string): WorkerClientState;
  available(workerId?: string): boolean;
  /** which worker answers a kind, from the hellos seen so far (null = none yet) */
  workerFor(kind: string): string | null;
  /** Run one task; rejects WORKER_UNAVAILABLE / WORKER_BUSY / WORKER_GONE / TIMEOUT / CANCELLED or the worker's own error. */
  request<T = unknown>(kind: string, payload: unknown, opts?: RequestOptions): Promise<T>;
  /** stop a running task: true when the supervisor knew it */
  cancel(taskId: string): Promise<boolean>;
  /** The first real job: the library fingerprint, byte-for-byte (the worker trusts the caller's size, like fingerprintPath). */
  hashFile(path: string, size: number): Promise<string>;
  /** Every supervisor event, for narration/UI. */
  onStatus(cb: (evt: SupervisorEvent) => void): () => void;
  stop(): void;
}

const DEFAULT_TASK_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_IN_FLIGHT = 64;

interface Pending {
  kind: string;
  workerId: string | null;
  /** the task as handed over — re-submitted after a restart when the worker never started it (2026-10-11) */
  task: { taskId: string; kind: string; payload: unknown };
  limitMs: number;
  /** the worker's `started` line was seen: the work is in progress and dies with the process */
  started: boolean;
  /** parked while the worker restarts (no timer runs); the restart's hello re-submits it */
  parked: boolean;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  onProgress?: (p: { pct?: number; note?: string }) => void;
  onStarted?: () => void;
  cleanup?: () => void;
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
  const states = new Map<string, WorkerClientState>();
  const kinds = new Map<string, string>(); // kind → workerId, from the hellos
  let seq = 0;
  const pending = new Map<string, Pending>();
  const statusSubs = new Set<(evt: SupervisorEvent) => void>();
  let stopped = false;

  const stateOf = (workerId: string): WorkerClientState => states.get(workerId) ?? "starting";
  const settle = (taskId: string, p: Pending): void => {
    pending.delete(taskId);
    clearTimeout(p.timer);
    p.cleanup?.();
  };
  const rejectWorker = (workerId: string | null, code: string, message: string, only?: (p: Pending) => boolean): void => {
    for (const [id, p] of [...pending]) {
      // a task whose worker is unknown (no hello seen) dies with any worker — it cannot be attributed
      if ((workerId === null || p.workerId === null || p.workerId === workerId) && (!only || only(p))) {
        settle(id, p);
        p.reject(kerr(code, message));
      }
    }
  };
  const armTimer = (taskId: string, p: Pending): void => {
    clearTimeout(p.timer);
    p.timer = setTimeout(() => {
      const cur = pending.get(taskId);
      if (cur) settle(taskId, cur);
      void opts.transport.cancel?.(taskId).catch(() => false); // a timed-out task must not keep the worker busy
      p.reject(kerr("TIMEOUT", `the worker did not answer "${p.kind}" within ${p.limitMs}ms`));
    }, p.limitMs);
  };
  const submit = (taskId: string, p: Pending): void => {
    opts.transport.submit(p.task).catch((e) => {
      const cur = pending.get(taskId);
      if (!cur) return;
      settle(taskId, cur);
      p.reject(kerr("WORKER_UNAVAILABLE", `could not hand the task over: ${e instanceof Error ? e.message : String(e)}`));
    });
  };
  /** a worker that will restart: its STARTED tasks are gone with it; the ones still waiting in its queue park (no timer) until its hello re-submits them
   *  (the owner's MCP test, 2026-10-11: five transcriptions queued behind a killed worker all failed "crashed mid-task" although four had never begun) */
  const parkWaiting = (workerId: string): void => {
    for (const p of pending.values()) {
      if (p.workerId === workerId && !p.started && !p.parked) {
        p.parked = true;
        clearTimeout(p.timer);
      }
    }
  };
  const resubmitParked = (workerId: string): void => {
    for (const [id, p] of pending) {
      if (p.workerId !== workerId || !p.parked) continue;
      p.parked = false;
      armTimer(id, p);
      submit(id, p);
    }
  };

  const offEvents = opts.transport.onEvent((evt) => {
    if (stopped) return;
    switch (evt.type) {
      case "hello":
        states.set(evt.workerId, "available");
        for (const k of evt.kinds) kinds.set(k, evt.workerId);
        for (const p of pending.values()) if (p.workerId === null && kinds.get(p.kind) === evt.workerId) p.workerId = evt.workerId;
        resubmitParked(evt.workerId); // the restart: the tasks that were still waiting go in again, in order
        break;
      case "crashed": {
        // the process is gone — so is every task it had STARTED; a restart re-hellos and takes the waiting ones again
        states.set(evt.workerId, evt.willRestart ? "starting" : "dead");
        const why = evt.manual ? `${evt.workerId} was killed mid-task (Processes → Kill)` : `${evt.workerId} crashed mid-task — the caller should fall back`;
        if (evt.willRestart) {
          rejectWorker(evt.workerId, "WORKER_GONE", why, (p) => p.started);
          parkWaiting(evt.workerId);
        } else rejectWorker(evt.workerId, "WORKER_GONE", why);
        break;
      }
      case "dead":
        states.set(evt.workerId, "dead");
        rejectWorker(evt.workerId, "WORKER_GONE", `${evt.workerId} gave up after three restarts`);
        break;
      case "unavailable":
        states.set(evt.workerId ?? MEDIA_WORKER_ID, "unavailable");
        rejectWorker(evt.workerId ?? null, "WORKER_UNAVAILABLE", evt.workerId ? `${evt.workerId} is not running` : "no worker is running");
        break;
      case "started": {
        const p = pending.get(evt.taskId);
        if (p) p.started = true; // from here the work dies with the process
        const cb = p?.onStarted;
        if (p && cb) {
          p.onStarted = undefined; // exactly once, even if a worker repeats the line
          cb();
        }
        break;
      }
      case "progress": {
        const p = pending.get(evt.taskId);
        p?.onProgress?.({ pct: evt.pct, note: evt.note });
        break;
      }
      case "result": {
        const p = pending.get(evt.taskId);
        if (!p) break; // a late result after timeout/crash — benign
        settle(evt.taskId, p);
        if (evt.ok) p.resolve(evt.value);
        else p.reject(kerr(evt.error?.code ?? "WORKER_ERROR", evt.error?.message ?? "the worker reported a failure", evt.error?.detail));
        break;
      }
      default:
        break; // spawned/responsive/unresponsive/log: narration only
    }
    for (const cb of statusSubs) {
      try {
        cb(evt);
      } catch {
        /* a status listener must never break the client */
      }
    }
  });

  const cancel = async (taskId: string): Promise<boolean> => {
    const p = pending.get(taskId);
    let known = false;
    try {
      known = (await opts.transport.cancel?.(taskId)) ?? false;
    } catch {
      known = false;
    }
    if (p) {
      settle(taskId, p);
      p.reject(kerr("CANCELLED", "the task was cancelled"));
    }
    return known;
  };

  const request = async <T>(kind: string, payload: unknown, o: RequestOptions = {}): Promise<T> => {
    // the worker that declared the kind; the media worker's own kinds route there before its hello too (the Phase 11 callers)
    const workerId = kinds.get(kind) ?? ((WORKER_KINDS as readonly string[]).includes(kind) ? MEDIA_WORKER_ID : null);
    if (!workerId) throw kerr("WORKER_UNAVAILABLE", `no worker has declared "${kind}" — is its process running? (the Processes tab lists the workers)`);
    const st = stateOf(workerId);
    if (st !== "available") throw kerr("WORKER_UNAVAILABLE", `${workerId} is ${st} — use the webview fallback`);
    if (pending.size >= maxInFlight) throw kerr("WORKER_BUSY", `over ${maxInFlight} tasks in flight — retry shortly`);
    if (o.signal?.aborted) throw kerr("CANCELLED", "the task was cancelled before it started");
    const taskId = `task_${Date.now().toString(36)}_${++seq}`;
    const limit = o.timeoutMs ?? timeoutMs;
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => void cancel(taskId);
      o.signal?.addEventListener("abort", onAbort, { once: true });
      const p: Pending = {
        kind,
        workerId,
        task: { taskId, kind, payload },
        limitMs: limit,
        started: false,
        parked: false,
        resolve: resolve as (v: unknown) => void,
        reject,
        timer: 0 as unknown as ReturnType<typeof setTimeout>,
        onProgress: o.onProgress,
        onStarted: o.onStarted,
        cleanup: () => o.signal?.removeEventListener("abort", onAbort),
      };
      pending.set(taskId, p);
      armTimer(taskId, p);
      submit(taskId, p);
    });
  };

  return {
    state: (workerId = MEDIA_WORKER_ID) => stateOf(workerId),
    available: (workerId = MEDIA_WORKER_ID) => stateOf(workerId) === "available",
    workerFor: (kind) => kinds.get(kind) ?? null,
    request,
    cancel,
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
      rejectWorker(null, "STOPPED", "the worker client stopped");
      statusSubs.clear();
    },
  };
}
