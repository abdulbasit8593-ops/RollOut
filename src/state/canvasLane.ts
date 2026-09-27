/**
 * The canvas lane (the node status standard, rebuild step C6): ONE promise chain that every
 * `storage.loadCanvas` / `storage.saveCanvas` call in the app runs on — the autosave (`writeCanvas`),
 * the canvas open, create / duplicate / import / the delete-merge, the Documents canvas builder, the
 * projects adoption and the closed-canvas settle (src/state/nodeOutcomeSink.ts). Because of it a settle
 * for a closed canvas and a switch onto (or away from) that canvas are totally ordered: a settle never
 * reads a stored document that an open is about to replace, and an open never loads a document a settle
 * is half-way through writing.
 *
 * THE ONE RULE: a lane callback may NEVER await another `onCanvasLane` call (directly or through
 * `saveNow`, `switchToCanvas`, `settleNodeRun` …) — the inner call waits for the outer one, which waits
 * for the inner one: a deadlock. Do the lane-free part outside, or return a sentinel and act after.
 *
 * A callback that throws rejects ITS caller only; the chain carries on with the next one.
 * tests/canvasLane.test.ts lists every load / save call site and checks each sits inside a lane call.
 */

let tail: Promise<unknown> = Promise.resolve();
let depth = 0;

/** Run `fn` after every lane callback queued before it, and before every one queued after it. */
export function onCanvasLane<T>(fn: () => Promise<T>): Promise<T> {
  const run = tail.then(async () => {
    depth++;
    try {
      return await fn();
    } finally {
      depth--;
    }
  });
  tail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** How many lane callbacks are running right now (0 or 1 — tests, and a debug check). */
export function laneDepth(): number {
  return depth;
}

/** A promise that settles once every lane callback queued so far has finished (tests). */
export function laneIdle(): Promise<void> {
  return tail.then(() => undefined);
}
