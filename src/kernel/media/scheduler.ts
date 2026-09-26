/**
 * The media scheduler (the media standard R3): ONE prioritised, bounded,
 * cancellable queue for every piece of derived media a surface needs —
 * picture URLs, card thumbnails, graded pictures, waveform peaks, poster
 * repairs. Components never start async media work themselves; they DECLARE
 * what they need (`declare(owner, jobs, priority)`) and read results with
 * `peek` / `subscribe`.
 *
 * Pure: no DOM, no React, no zustand. The app hands in `raf`, `idle` and
 * `isBusy` (src/media/mediaWiring.ts); tests hand in fakes.
 *
 * The rules:
 * - Order: the lowest priority number first; FIFO by creation inside one
 *   priority. A job's priority is the minimum over all its owners.
 * - Lanes bound the work (`LANE_LIMITS`): at most 6 io reads, 2 encodes,
 *   1 GPU render, 1 in-page decode, 1 worker call at a time.
 * - One key = one job = one result: two owners declaring the same key share
 *   it. A result (success or failure) is kept for the session; declaring a
 *   key that has one starts nothing. `invalidate(prefix)` forgets results
 *   (a replaced picture) and the current owners re-run them.
 * - A job no owner needs any more is dropped (queued) or aborted (running:
 *   its AbortSignal fires). Its late completion is ignored.
 * - Busy (a gesture, the transport playing): a job whose handler
 *   `holdWhileBusy` is not STARTED, except io at priority <= visible; a
 *   background job is always held. Held work resumes when `deps.watchBusy`
 *   reports the end of the busy spell (or on `wake()`).
 * - Background jobs start only inside `deps.idle`.
 * - Completions wait in a pending list; ONE `raf` flush per frame moves
 *   them into the results and calls the per-key listeners, so React batches
 *   them into at most one commit per frame. No frame is requested while
 *   nothing has completed (idle means idle, R5).
 */

export type NeedPriority = 0 | 1 | 2 | 3;
export const PRIORITY = { interactive: 0, visible: 1, near: 2, background: 3 } as const;

export type Lane = "io" | "encode" | "gpu" | "decode" | "worker";
export const LANES: readonly Lane[] = ["io", "encode", "gpu", "decode", "worker"];
export const LANE_LIMITS: Readonly<Record<Lane, number>> = { io: 6, encode: 2, gpu: 1, decode: 1, worker: 1 };

/** `key` is the dedupe key AND the result key (opaque; never split) */
export interface JobSpec<P = unknown> {
  kind: string;
  key: string;
  params: P;
}
export type JobResult<R> = { ok: true; value: R } | { ok: false; code: string; message: string };

export interface JobCtx {
  signal: AbortSignal;
  priority: NeedPriority;
  /** a dependent job: it inherits this job's owners (releasing them cancels both) and, by default, its priority */
  need<R>(spec: JobSpec, priority?: NeedPriority): Promise<JobResult<R>>;
}

export interface JobHandler<P = unknown, R = unknown> {
  kind: string;
  lane: Lane;
  /** not STARTED while deps.isBusy() (gesture, transport playing); io at priority <= visible is never held */
  holdWhileBusy: boolean;
  run(params: P, ctx: JobCtx): Promise<R>;
}

export interface SchedulerDeps {
  /** requestAnimationFrame in the app, a fake in tests — asked for ONLY when a completion waits */
  raf(cb: () => void): void;
  /** requestIdleCallback({ timeout: 2000 }) in the app — background jobs start only here */
  idle(cb: () => void): void;
  /** useApp.interacting || isGestureActive() || the transport playing */
  isBusy(): boolean;
  /** subscribe to "isBusy() may have turned false"; the scheduler listens only while it holds a job */
  watchBusy?(cb: () => void): () => void;
  /** a clock for the spans (default Date.now) */
  now?(): number;
  /** perf.span("media.<kind>", ms) for jobs >= SPAN_MIN_MS */
  onSpan?(label: string, ms: number): void;
  /** perf.count(...) per flush, with the number of keys it delivered */
  onFlush?(keys: number): void;
  /** perf.count("mediaQueued") per job created */
  onQueued?(): void;
}

export interface SchedulerStats {
  queued: Record<Lane, number>;
  running: Record<Lane, number>;
  /** jobs whose kind has no registered handler yet (they start when it registers) */
  parked: number;
  done: number;
  failed: number;
  cancelled: number;
  flushes: number;
}

export interface MediaScheduler {
  /** returns the unregister function (queued jobs of that kind park again; running ones finish) */
  register<P, R>(h: JobHandler<P, R>): () => void;
  /** REPLACE everything `owner` needs at `priority`; a job no owner needs any more is dropped (queued) or aborted (running) */
  declare(owner: string, jobs: readonly JobSpec[], priority: NeedPriority): void;
  reprioritize(owner: string, priority: NeedPriority): void;
  release(owner: string): void;
  /** O(1), synchronous: the committed result (after the frame flush) */
  peek<R>(key: string): JobResult<R> | undefined;
  /** per-key listeners, called ONLY inside the frame flush */
  subscribe(key: string, cb: () => void): () => void;
  /** forget results (a replaced picture) — current owners re-run them; a running job for the key restarts */
  invalidate(keyPrefix: string): void;
  /** re-check held jobs now (the busy spell may be over) */
  wake(): void;
  stats(): SchedulerStats;
}

/** a job shorter than this gets no span (the HUD's "slowest 10 s" is for heavy phases) */
export const SPAN_MIN_MS = 4;

const NEED_OWNER = "\u0000need:";

interface Job {
  spec: JobSpec;
  seq: number;
  priority: NeedPriority;
  owners: Map<string, NeedPriority>;
  handler: JobHandler | undefined;
  state: "queued" | "running";
  ctrl: AbortController | null;
  waiters: ((r: JobResult<unknown>) => void)[];
  /** the synthetic owner name its ctx.need children are declared under */
  childOwner: string | null;
}

interface Need {
  spec: JobSpec;
  priority: NeedPriority;
}

function emptyLanes(): Record<Lane, number> {
  return { io: 0, encode: 0, gpu: 0, decode: 0, worker: 0 };
}

function errorResult(e: unknown): JobResult<never> {
  const code = typeof (e as { code?: unknown })?.code === "string" ? (e as { code: string }).code : "FAILED";
  const message = e instanceof Error ? e.message : String(e);
  return { ok: false, code, message };
}

export function createMediaScheduler(deps: SchedulerDeps): MediaScheduler {
  const now = deps.now ?? (() => Date.now());
  const handlers = new Map<string, JobHandler>();
  const jobs = new Map<string, Job>();
  /** owner → key → need (what each owner asked for; survives results, so invalidate can re-run) */
  const needs = new Map<string, Map<string, Need>>();
  const results = new Map<string, JobResult<unknown>>();
  /** completed, not yet flushed (declare treats them as results; peek does not see them yet) */
  const pending = new Map<string, JobResult<unknown>>();
  const listeners = new Map<string, Set<() => void>>();
  const running = emptyLanes();
  let seq = 0;
  let needSeq = 0;
  let rafRequested = false;
  let idleRequested = false;
  let inIdle = false;
  let unwatchBusy: (() => void) | null = null;
  const counts = { done: 0, failed: 0, cancelled: 0, flushes: 0 };

  function hasResult(key: string): boolean {
    return results.has(key) || pending.has(key);
  }

  function minPriority(owners: Map<string, NeedPriority>): NeedPriority {
    let p: NeedPriority = 3;
    for (const v of owners.values()) if (v < p) p = v;
    return p;
  }

  function setJobPriority(job: Job): void {
    const p = minPriority(job.owners);
    if (p === job.priority) return;
    job.priority = p;
    if (job.childOwner && needs.has(job.childOwner)) reprioritizeOwner(job.childOwner, p);
  }

  /** the one place a job leaves `jobs` without a result: nobody needs it */
  function dropJob(job: Job): void {
    if (jobs.get(job.spec.key) === job) jobs.delete(job.spec.key);
    if (job.state === "running") job.ctrl?.abort();
    counts.cancelled++;
    const cancelled: JobResult<never> = { ok: false, code: "CANCELLED", message: `${job.spec.key} is no longer needed` };
    for (const w of job.waiters.splice(0)) w(cancelled);
    if (job.childOwner) releaseOwner(job.childOwner);
  }

  function ensureJob(spec: JobSpec, owner: string, priority: NeedPriority): void {
    if (hasResult(spec.key)) return;
    const existing = jobs.get(spec.key);
    if (existing) {
      existing.owners.set(owner, priority);
      setJobPriority(existing);
      return;
    }
    const job: Job = {
      spec,
      seq: seq++,
      priority,
      owners: new Map([[owner, priority]]),
      handler: handlers.get(spec.kind),
      state: "queued",
      ctrl: null,
      waiters: [],
      childOwner: null,
    };
    jobs.set(spec.key, job);
    deps.onQueued?.();
  }

  function detachOwner(owner: string, key: string): void {
    const job = jobs.get(key);
    if (!job || !job.owners.delete(owner)) return;
    if (job.owners.size === 0) dropJob(job);
    else setJobPriority(job);
  }

  function addNeed(owner: string, spec: JobSpec, priority: NeedPriority): void {
    let mine = needs.get(owner);
    if (!mine) needs.set(owner, (mine = new Map()));
    mine.set(spec.key, { spec, priority });
    ensureJob(spec, owner, priority);
  }

  function releaseOwner(owner: string): void {
    const mine = needs.get(owner);
    if (!mine) return;
    needs.delete(owner);
    for (const key of mine.keys()) detachOwner(owner, key);
  }

  function reprioritizeOwner(owner: string, priority: NeedPriority): void {
    const mine = needs.get(owner);
    if (!mine) return;
    for (const [key, need] of mine) {
      need.priority = priority;
      const job = jobs.get(key);
      if (job && job.owners.has(owner)) {
        job.owners.set(owner, priority);
        setJobPriority(job);
      }
    }
  }

  function isHeld(job: Job, busy: boolean): boolean {
    if (!busy) return false;
    if (job.priority === PRIORITY.background) return true;
    if (!job.handler!.holdWhileBusy) return false;
    return !(job.handler!.lane === "io" && job.priority <= PRIORITY.visible);
  }

  function requestFlush(): void {
    if (rafRequested) return;
    rafRequested = true;
    deps.raf(flush);
  }

  function requestIdle(): void {
    if (idleRequested) return;
    idleRequested = true;
    deps.idle(() => {
      idleRequested = false;
      inIdle = true;
      try {
        pump();
      } finally {
        inIdle = false;
      }
    });
  }

  function flush(): void {
    rafRequested = false;
    if (pending.size === 0) return;
    const keys = [...pending.keys()];
    for (const [k, r] of pending) results.set(k, r);
    pending.clear();
    counts.flushes++;
    deps.onFlush?.(keys.length);
    for (const k of keys) {
      const set = listeners.get(k);
      if (!set) continue;
      for (const cb of [...set]) {
        try {
          cb();
        } catch (e) {
          // one broken listener never starves the others; the error still surfaces (window error → the Terminal)
          queueMicrotask(() => {
            throw e;
          });
        }
      }
    }
  }

  function complete(job: Job, result: JobResult<unknown>, startedAt: number): void {
    running[job.handler!.lane]--;
    const current = jobs.get(job.spec.key) === job;
    if (current) {
      jobs.delete(job.spec.key);
      if (result.ok) counts.done++;
      else counts.failed++;
      pending.set(job.spec.key, result);
      for (const w of job.waiters.splice(0)) w(result);
      const ms = now() - startedAt;
      if (ms >= SPAN_MIN_MS) deps.onSpan?.(`media.${job.spec.kind}`, ms);
      requestFlush();
    }
    if (job.childOwner) releaseOwner(job.childOwner);
    pump();
  }

  function start(job: Job): void {
    const h = job.handler!;
    job.state = "running";
    job.ctrl = new AbortController();
    running[h.lane]++;
    const signal = job.ctrl.signal;
    const ctx: JobCtx = {
      signal,
      priority: job.priority,
      need<R>(spec: JobSpec, priority?: NeedPriority): Promise<JobResult<R>> {
        if (results.has(spec.key)) return Promise.resolve(results.get(spec.key) as JobResult<R>);
        if (pending.has(spec.key)) return Promise.resolve(pending.get(spec.key) as JobResult<R>);
        if (signal.aborted || jobs.get(job.spec.key) !== job) {
          return Promise.resolve({ ok: false, code: "CANCELLED", message: `${job.spec.key} is no longer needed` });
        }
        if (!job.childOwner) job.childOwner = `${NEED_OWNER}${needSeq++}:${job.spec.key}`;
        const p = new Promise<JobResult<R>>((resolve) => {
          addNeed(job.childOwner!, spec, priority ?? job.priority);
          const child = jobs.get(spec.key);
          if (child) child.waiters.push(resolve as (r: JobResult<unknown>) => void);
          else resolve((pending.get(spec.key) ?? results.get(spec.key)) as JobResult<R>);
        });
        pump();
        return p;
      },
    };
    const startedAt = now();
    let p: Promise<unknown>;
    try {
      p = Promise.resolve(h.run(job.spec.params, ctx));
    } catch (e) {
      p = Promise.reject(e);
    }
    p.then(
      (value) => complete(job, { ok: true, value }, startedAt),
      (e) => complete(job, errorResult(e), startedAt),
    );
  }

  /** start whatever may start now; the only place a job leaves "queued" */
  function pump(): void {
    const busy = deps.isBusy();
    let held = 0;
    let wantIdle = false;
    const queued = [...jobs.values()]
      .filter((j) => j.state === "queued")
      .sort((a, b) => a.priority - b.priority || a.seq - b.seq);
    for (const job of queued) {
      // a job started (or dropped) by a nested pump — a handler's synchronous ctx.need — is no longer ours to start
      if (job.state !== "queued" || jobs.get(job.spec.key) !== job) continue;
      const h = job.handler;
      if (!h) continue;
      if (running[h.lane] >= LANE_LIMITS[h.lane]) continue;
      if (isHeld(job, busy)) {
        held++;
        continue;
      }
      if (job.priority === PRIORITY.background && !inIdle) {
        wantIdle = true;
        continue;
      }
      start(job);
    }
    if (wantIdle) requestIdle();
    if (held > 0 && !unwatchBusy && deps.watchBusy) unwatchBusy = deps.watchBusy(wake);
    else if (held === 0 && unwatchBusy) {
      const u = unwatchBusy;
      unwatchBusy = null;
      u();
    }
  }

  function wake(): void {
    pump();
  }

  return {
    register<P, R>(h: JobHandler<P, R>): () => void {
      const handler = h as unknown as JobHandler;
      handlers.set(h.kind, handler);
      for (const job of jobs.values()) if (job.spec.kind === h.kind && job.state === "queued") job.handler = handler;
      pump();
      return () => {
        if (handlers.get(h.kind) !== handler) return;
        handlers.delete(h.kind);
        for (const job of jobs.values()) if (job.handler === handler && job.state === "queued") job.handler = undefined;
      };
    },

    declare(owner, specs, priority) {
      const before = needs.get(owner);
      const nextKeys = new Set(specs.map((s) => s.key));
      if (before) {
        for (const key of [...before.keys()]) {
          if (nextKeys.has(key)) continue;
          before.delete(key);
          detachOwner(owner, key);
        }
        if (before.size === 0 && specs.length === 0) needs.delete(owner);
      }
      for (const spec of specs) addNeed(owner, spec, priority);
      pump();
    },

    reprioritize(owner, priority) {
      reprioritizeOwner(owner, priority);
      pump();
    },

    release(owner) {
      releaseOwner(owner);
      pump();
    },

    peek<R>(key: string) {
      return results.get(key) as JobResult<R> | undefined;
    },

    subscribe(key, cb) {
      let set = listeners.get(key);
      if (!set) listeners.set(key, (set = new Set()));
      set.add(cb);
      return () => {
        const s = listeners.get(key);
        if (!s) return;
        s.delete(cb);
        if (s.size === 0) listeners.delete(key);
      };
    },

    invalidate(keyPrefix) {
      for (const k of [...results.keys()]) if (k.startsWith(keyPrefix)) results.delete(k);
      for (const k of [...pending.keys()]) if (k.startsWith(keyPrefix)) pending.delete(k);
      // a running job for a replaced source would deliver the OLD picture: abort it and queue a fresh one
      for (const job of [...jobs.values()]) {
        if (job.state !== "running" || !job.spec.key.startsWith(keyPrefix)) continue;
        jobs.delete(job.spec.key);
        job.ctrl?.abort();
        counts.cancelled++;
        const fresh: Job = { ...job, seq: seq++, state: "queued", ctrl: null, waiters: job.waiters.splice(0), childOwner: null, owners: new Map(job.owners) };
        fresh.handler = handlers.get(job.spec.kind);
        jobs.set(job.spec.key, fresh);
        if (job.childOwner) releaseOwner(job.childOwner);
      }
      for (const [owner, mine] of needs) {
        for (const need of mine.values()) if (need.spec.key.startsWith(keyPrefix)) ensureJob(need.spec, owner, need.priority);
      }
      pump();
    },

    wake,

    stats() {
      const queued = emptyLanes();
      let parked = 0;
      for (const job of jobs.values()) {
        if (job.state !== "queued") continue;
        if (job.handler) queued[job.handler.lane]++;
        else parked++;
      }
      return { queued, running: { ...running }, parked, ...counts };
    },
  };
}
