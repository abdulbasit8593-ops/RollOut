/**
 * The local generation queue. Every image/video job the engine runs goes
 * through here so that:
 *   • at most `concurrency` requests hit the API at once (like ingestQueue),
 *   • priority lanes are respected (high → normal → low, FIFO within a lane),
 *   • every lifecycle transition (queued → generating → ready/failed) is
 *     reported to the caller AND narrated in the terminal with timings.
 *
 * The queue is transport-agnostic: `run` is any async producer. Failures are
 * logged at error level with full detail (for the terminal's copy button)
 * and re-thrown — the caller owns marking its card failed.
 */
import { errorParts, type JobPhase, type JobPriority } from "./flow/flowTypes";
import { getFlowConfig } from "./flow/flowConfig";
import { term } from "../terminal/terminalStore";
import type { EventCtx } from "../kernel/protocol/events";

export interface JobOptions<T> {
  /** short human label for the terminal, e.g. `image "castor oil hero" 1/3` */
  label: string;
  priority?: JobPriority;
  run: () => Promise<T>;
  /** called on every lifecycle step: "queued" (synchronously, before submit
   *  returns), "generating", and "ready" or "failed" at settle */
  onPhase?: (phase: JobPhase) => void;
  /** correlation ids stamped on every narration entry (Phase 3); Phase 4 adds runId */
  ctx?: EventCtx;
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
  const max = Math.max(1, getFlowConfig().concurrency);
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

  const t = term.withCtx(opts.ctx);

  return new Promise<T>((resolve, reject) => {
    const start = () => {
      const waitedMs = Date.now() - enqueuedAt;
      t.debug("queue", `#${id} start ${opts.label} (waited ${waitedMs}ms, running ${running}, queued ${depth()})`);
      opts.onPhase?.("generating");
      const t0 = Date.now();
      opts.run().then(
        (result) => {
          running--;
          t.debug("queue", `#${id} done ${opts.label} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
          opts.onPhase?.("ready");
          resolve(result);
          pump();
        },
        (err: unknown) => {
          running--;
          const { message, detail } = errorParts(err);
          t.error("queue", `#${id} FAILED ${opts.label} — ${message}`, detail);
          opts.onPhase?.("failed");
          reject(err instanceof Error ? err : new Error(String(err)));
          pump();
        },
      );
    };

    lanes[priority].push({ id, label: opts.label, priority, enqueuedAt, start });
    t.debug("queue", `#${id} queued ${opts.label} [${priority}] (position ${depth()}, running ${running})`);
    opts.onPhase?.("queued");
    pump();
  });
}

/** Test/diagnostic helper: current queue pressure. */
export function queueStats(): { running: number; queued: number } {
  return { running, queued: depth() };
}
