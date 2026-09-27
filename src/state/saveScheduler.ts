/**
 * The save scheduler (rebuild step C5, data plane R4): WHEN the open canvas is written to storage.
 * Pure logic — the clock, the timers, the idle slice, the busy signal and the save itself are injected
 * (the controller hands in the app's; tests hand in fakes).
 *
 * The rules:
 * - A content change is saved QUIET_MS after the LAST change, and never later than MAX_WAIT_MS after the
 *   FIRST unsaved one (a stream of progress patches cannot postpone a save forever).
 * - A viewport-only move is saved VIEWPORT_MS after the LAST move (a content save carries the view): a user
 *   who keeps navigating in short gestures with pauses between them is never interrupted by a view save — the
 *   view is cheap to lose and every flush (switch, hide, close) still writes it.
 * - Never mid-gesture: a save that comes due while `isBusy()` waits for `onBusyEnd`, then BUSY_RETRY_MS more.
 *   MAX_WAIT_MS bounds the quiet period only — it never overrides a gesture.
 * - A due save runs inside `requestIdle`, whose callback checks busy again.
 * - One save at a time: a change during a save re-arms after it.
 * - `flush()` (a canvas switch, leaving the project, the page hiding, the window closing) saves at once,
 *   busy or not, after any save in flight.
 * - Nothing changed = nothing scheduled: no timer, no idle callback, no busy listener (idle means idle).
 */

export const QUIET_MS = 1500;
export const MAX_WAIT_MS = 10_000;
export const VIEWPORT_MS = 8000;
export const IDLE_TIMEOUT_MS = 500;
export const BUSY_RETRY_MS = 250;

export interface SaveSchedulerDeps {
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(h: unknown): void;
  /** requestIdleCallback with a timeout in the app; setTimeout(0) where there is none */
  requestIdle(fn: () => void, timeoutMs: number): unknown;
  cancelIdle(h: unknown): void;
  /** a gesture (drag / pan / zoom) or a canvas opening is in flight */
  isBusy(): boolean;
  /** calls back whenever the busy state may have ended; returns the unsubscribe */
  onBusyEnd(fn: () => void): () => void;
  /** the write (the controller's saveNow body); a no-op when nothing differs from the last save */
  save(): Promise<void>;
  /** a scheduled save failed (a flush rethrows to its caller instead) — it is retried QUIET_MS later */
  onError?(err: unknown): void;
}

export interface SaveSchedulerPending {
  /** when the armed save is due (ms on the deps clock); null = nothing armed */
  dueAt: number | null;
  /** when the oldest unsaved content change happened; null = no content owed */
  firstDirtyAt: number | null;
  /** a save is in flight */
  saving: boolean;
  /** a due save waits for a gesture to end */
  waitingForBusy: boolean;
}

export interface SaveScheduler {
  /** the content moved (the store's rev went up) */
  contentChanged(): void;
  /** the view moved (no content change) */
  viewportChanged(): void;
  /** save now, busy or not (after any save in flight); rejects when the write fails */
  flush(): Promise<void>;
  /** a canvas was just loaded (or closed): nothing is owed, every wait is dropped */
  reset(): void;
  pending(): SaveSchedulerPending;
}

export function createSaveScheduler(deps: SaveSchedulerDeps): SaveScheduler {
  let firstDirtyAt: number | null = null;
  let lastChangeAt = 0;
  let viewportDueAt: number | null = null;
  let dueAt: number | null = null;
  let timer: unknown = null;
  let idle: unknown = null;
  let offBusy: (() => void) | null = null;
  let inflight: Promise<void> | null = null;
  /** bumped by reset(): a save that finishes after it neither restores nor re-arms anything */
  let epoch = 0;

  const owed = (): boolean => firstDirtyAt !== null || viewportDueAt !== null;

  function due(): number | null {
    if (firstDirtyAt !== null) return Math.min(lastChangeAt + QUIET_MS, firstDirtyAt + MAX_WAIT_MS);
    return viewportDueAt;
  }

  function dropWaits(): void {
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
    if (idle !== null) deps.cancelIdle(idle);
    idle = null;
    if (offBusy) offBusy();
    offBusy = null;
  }

  function arm(): void {
    dropWaits();
    dueAt = due();
    if (dueAt === null || inflight) return; // a save in flight re-arms when it ends
    timer = deps.setTimer(onDue, Math.max(0, dueAt - deps.now()));
  }

  function waitForBusyEnd(): void {
    if (offBusy) return;
    offBusy = deps.onBusyEnd(() => {
      if (deps.isBusy()) return; // another gesture source is still on — keep listening
      if (offBusy) offBusy();
      offBusy = null;
      timer = deps.setTimer(onDue, BUSY_RETRY_MS);
    });
  }

  function onDue(): void {
    timer = null;
    if (inflight || !owed()) return;
    if (deps.isBusy()) return waitForBusyEnd();
    idle = deps.requestIdle(onIdle, IDLE_TIMEOUT_MS);
  }

  function onIdle(): void {
    idle = null;
    if (inflight || !owed()) return;
    if (deps.isBusy()) return waitForBusyEnd();
    void run(false);
  }

  /** One save. What it covers stops being owed as it starts; a change during it is owed again. */
  function run(rethrow: boolean): Promise<void> {
    dropWaits();
    const my = epoch;
    const hadContent = firstDirtyAt !== null;
    const hadView = viewportDueAt !== null;
    firstDirtyAt = null;
    viewportDueAt = null;
    dueAt = null;
    const settle = (): void => {
      if (inflight === p) inflight = null;
      if (my === epoch) arm();
    };
    // the save starts on a microtask, so `p` exists before any of its callbacks runs (even a save that throws at once)
    const p: Promise<void> = Promise.resolve()
      .then(() => deps.save())
      .then(settle, (err: unknown) => {
        if (my === epoch) {
          // retried QUIET_MS from now (never a hot loop), keeping any change made meanwhile
          const t = deps.now();
          if (hadContent) {
            firstDirtyAt = firstDirtyAt ?? t;
            lastChangeAt = Math.max(lastChangeAt, t);
          }
          if (hadView && viewportDueAt === null) viewportDueAt = t + QUIET_MS;
        }
        settle();
        if (rethrow) throw err;
        deps.onError?.(err);
      });
    inflight = p;
    return p;
  }

  return {
    contentChanged() {
      const t = deps.now();
      firstDirtyAt ??= t;
      lastChangeAt = t;
      arm();
    },

    viewportChanged() {
      if (firstDirtyAt !== null) return; // a content save carries the view
      viewportDueAt = deps.now() + VIEWPORT_MS; // after the LAST move
      arm();
    },

    async flush() {
      dropWaits();
      dueAt = null;
      while (inflight) {
        try {
          await inflight;
        } catch {
          /* the scheduled save reported its own failure; this flush tries again */
        }
      }
      await run(true);
    },

    reset() {
      epoch++;
      dropWaits();
      firstDirtyAt = null;
      viewportDueAt = null;
      dueAt = null;
    },

    pending() {
      return { dueAt, firstDirtyAt, saving: inflight !== null, waitingForBusy: offBusy !== null };
    },
  };
}
