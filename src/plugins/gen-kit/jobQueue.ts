/**
 * The local generation queue. Every image/video job the engine runs goes
 * through here so that:
 *   • at most `concurrency` requests hit the API at once (like ingestQueue),
 *   • priority lanes are respected (high → normal → low, FIFO within a lane),
 *   • every lifecycle transition (queued → generating → ready/failed/cancelled)
 *     is reported to the caller AND narrated in the terminal with timings.
 *
 * The queue is transport-agnostic: `run(ctx)` is any async producer. Failures
 * are logged at error level with full detail (for the terminal's copy button)
 * and re-thrown — the caller owns marking its card failed.
 *
 * Cancellation (Phase 4, F1): the OWNER holds the AbortController (the engine,
 * which also owns the RunRecord); the queue only observes `opts.signal`.
 *   • abort while waiting  → the job leaves its lane, `run` is never called,
 *                            phase "cancelled", the promise rejects CANCELLED;
 *   • abort while running  → the job is raced against the abort: the slot is
 *                            freed and the promise rejects NOW; when the
 *                            transport settles later, that result is dropped
 *                            (a `settled` flag guards against a double
 *                            decrement or a second phase).
 * A cancel narrates at INFO — never error (one error line per FAILED job is a
 * pinned contract, tests/flowEngine.test.ts).
 */
import { cancelledError, errorParts, isCancellation, type JobPhase, type JobPriority } from "./transport";
import { providerRuntime } from "./runtime";
import { term } from "../terminal/store";
import type { EventCtx } from "../../kernel/protocol/events";

/** What the producer receives: the owner's signal and a progress reporter. */
export interface JobRunCtx {
  signal?: AbortSignal;
  /** enrich the run ("still queued at Google, 45 s"); forwarded to opts.onProgress */
  progress: (pct?: number, note?: string) => void;
  /** the correlation ids, so a transport can narrate with term.withCtx */
  ctx?: EventCtx;
}

export interface JobOptions<T> {
  /** short human label for the terminal, e.g. `image "castor oil hero" 1/3` */
  label: string;
  priority?: JobPriority;
  run: (ctx: JobRunCtx) => Promise<T>;
  /** called on every lifecycle step: "queued" (synchronously, before submit
   *  returns), "generating", and "ready" | "failed" | "cancelled" at settle */
  onPhase?: (phase: JobPhase) => void;
  /** the transport's progress notes, if the owner wants them */
  onProgress?: (pct?: number, note?: string) => void;
  /** correlation ids stamped on every narration entry (Phase 3; Phase 4 adds runId) */
  ctx?: EventCtx;
  /** the owner's abort signal — aborting it cancels the job (Phase 4) */
  signal?: AbortSignal;
}

interface QueuedJob {
  id: number;
  label: string;
  priority: JobPriority;
  enqueuedAt: number;
  start: () => void;
}

const LANES: JobPriority[] = ["high", "normal", "low"];
const lanes: Record<JobPriority, QueuedJob[]> = { high: [], normal: [], low: [] };
let running = 0;
let nextId = 1;

function depth(): number {
  return lanes.high.length + lanes.normal.length + lanes.low.length;
}

function pump(): void {
  const max = Math.max(1, providerRuntime().concurrency());
  while (running < max) {
    const lane = LANES.find((p) => lanes[p].length > 0);
    if (!lane) return;
    const job = lanes[lane].shift()!;
    running++;
    job.start();
  }
}

/** Submit a job; resolves/rejects with the producer's result. */
export function submitJob<T>(opts: JobOptions<T>): Promise<T> {
  const id = nextId++;
  const priority = opts.priority ?? "normal";
  const enqueuedAt = Date.now();
  const signal = opts.signal;

  const t = term.withCtx(opts.ctx);
  const jctx: JobRunCtx = { signal, progress: (pct, note) => opts.onProgress?.(pct, note), ctx: opts.ctx };

  return new Promise<T>((resolve, reject) => {
    const onAbortWhileQueued = () => {
      const lane = lanes[priority];
      const i = lane.findIndex((j) => j.id === id);
      if (i >= 0) lane.splice(i, 1);
      t.info("queue", `#${id} cancelled ${opts.label} while waiting (never started, waited ${Date.now() - enqueuedAt}ms)`);
      opts.onPhase?.("cancelled");
      reject(cancelledError("cancelled while waiting in the queue"));
    };

    const start = () => {
      signal?.removeEventListener("abort", onAbortWhileQueued);
      const waitedMs = Date.now() - enqueuedAt;
      t.debug("queue", `#${id} start ${opts.label} (waited ${waitedMs}ms, running ${running}, queued ${depth()})`);
      opts.onPhase?.("generating");
      const t0 = Date.now();
      let settled = false;
      const elapsed = () => ((Date.now() - t0) / 1000).toFixed(1);
      /** exactly-once settle: frees the slot, runs `fn`, pumps */
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        running--;
        signal?.removeEventListener("abort", onAbortWhileRunning);
        fn();
        pump();
      };
      const onAbortWhileRunning = () =>
        finish(() => {
          t.info("queue", `#${id} cancelled ${opts.label} after ${elapsed()}s — slot freed; the transport may still settle`);
          opts.onPhase?.("cancelled");
          reject(cancelledError("cancelled while running"));
        });
      signal?.addEventListener("abort", onAbortWhileRunning, { once: true });
      // a SYNCHRONOUS throw from the producer must settle like any rejection —
      // an unguarded call would unwind past finish() and leak the slot forever
      // (review round: transport() can throw NOT_CONFIGURED with no provider)
      Promise.resolve().then(() => opts.run(jctx)).then(
        (result) =>
          finish(() => {
            t.debug("queue", `#${id} done ${opts.label} in ${elapsed()}s`);
            opts.onPhase?.("ready");
            resolve(result);
          }),
        (err: unknown) =>
          finish(() => {
            if (isCancellation(err) || signal?.aborted) {
              t.info("queue", `#${id} cancelled ${opts.label} after ${elapsed()}s`);
              opts.onPhase?.("cancelled");
              // ONE predicate for everyone downstream (genFeature, the engine): the rejection IS a cancellation
              reject(isCancellation(err) && err instanceof Error ? err : cancelledError(`the transport said: ${errorParts(err).message}`));
              return;
            }
            const { message, detail } = errorParts(err);
            t.error("queue", `#${id} FAILED ${opts.label} — ${message}`, detail);
            opts.onPhase?.("failed");
            reject(err instanceof Error ? err : new Error(String(err)));
          }),
      );
    };

    lanes[priority].push({ id, label: opts.label, priority, enqueuedAt, start });
    t.debug("queue", `#${id} queued ${opts.label} [${priority}] (position ${depth()}, running ${running})`);
    opts.onPhase?.("queued");
    if (signal?.aborted) {
      onAbortWhileQueued(); // cancelled before it was even submitted
      pump(); // the lane may hold others (a concurrency bump while jobs waited)
      return;
    }
    signal?.addEventListener("abort", onAbortWhileQueued, { once: true });
    pump();
  });
}

/** Current queue pressure — the Processes tab and system.snapshot read it (Phase 4). */
export function queueStats(): { running: number; queued: number } {
  return { running, queued: depth() };
}
