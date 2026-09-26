/**
 * An invalidation-driven draw loop (the media standard R4/R5): the Studio
 * Preview draws through it instead of a requestAnimationFrame that re-arms
 * itself forever.
 *
 * `invalidate()` asks for ONE frame. `frame(now)` answers "again" (keep
 * drawing — the transport plays) or "done" (drawn; sleep until the next
 * invalidation). An invalidation that arrives while a frame is being drawn
 * earns one more frame. A paused Preview therefore requests no frame at all.
 *
 * Pure with injected `raf` / `caf`.
 */

export interface DrawLoopOptions {
  raf(cb: (now: number) => void): number;
  caf(h: number): void;
  frame(now: number): "again" | "done";
}

export interface DrawLoop {
  invalidate(): void;
  dispose(): void;
  /** a frame is requested */
  running(): boolean;
}

export function createDrawLoop(o: DrawLoopOptions): DrawLoop {
  let handle: number | null = null;
  let inFrame = false;
  let dirty = false;
  let disposed = false;

  const tick = (now: number) => {
    handle = null;
    if (disposed) return;
    inFrame = true;
    dirty = false;
    let r: "again" | "done";
    try {
      r = o.frame(now);
    } finally {
      inFrame = false;
    }
    if ((r === "again" || dirty) && !disposed) handle = o.raf(tick);
  };

  return {
    invalidate() {
      if (disposed) return;
      if (inFrame) {
        dirty = true;
        return;
      }
      if (handle === null) handle = o.raf(tick);
    },
    dispose() {
      disposed = true;
      if (handle !== null) o.caf(handle);
      handle = null;
    },
    running: () => handle !== null,
  };
}
