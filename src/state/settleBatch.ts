/**
 * The ingest settle batch (the node status standard S5): a dropped file's probe ends in ONE call of the
 * one terminal writer (`settleNodeRuns`, src/kernel/runs/nodeOutcome.ts) — but fifty probes finishing in
 * the same frame (a re-drop: every file a probe-cache hit) must not make fifty store commits. The batch
 * collects every settle of a frame, per canvas, and hands each canvas's items to `settleNodeRuns` at
 * once: the open canvas gets ONE store write per frame, a closed one ONE load + save.
 *
 * - `add` resolves once its item is written (the probe job moves its run to done / failed after that, so
 *   the card carries its `lastRun` before the run leaves the registry — the executor host's order).
 * - Flush timing is the patch queue's rule: the next animation frame; `setTimeout(16)` while the page is
 *   hidden (a hidden view runs no frames — and a page that hides with a frame pending flushes at once);
 *   a microtask where there is no `requestAnimationFrame` (Node / vitest).
 * - `flush()` hands everything pending over now. The open-canvas write happens synchronously inside it
 *   (the sink's `applyOpen`), so the controller calls it wherever it flushes the patch queue before
 *   reading the store (a save, an open).
 */
import type { SettleNodeRunArgs, SettleResult } from "../kernel/runs/nodeOutcome";

export type SettleItem = Omit<SettleNodeRunArgs, "canvasId">;

export interface SettleBatchDeps {
  /** the one terminal writer's batch form (injected: tests count the calls) */
  settle(canvasId: string, items: SettleItem[]): Promise<SettleResult[]>;
  /** when a flush runs; default: the frame rule above */
  request?(flush: () => void): void;
}

export interface SettleBatch {
  add(canvasId: string, item: SettleItem): Promise<SettleResult>;
  /** hand every pending item to the writer now (idempotent; an empty batch is a no-op) */
  flush(): void;
  /** items waiting for the next flush */
  pending(): number;
}

interface Waiting {
  item: SettleItem;
  resolve(r: SettleResult): void;
}

let hideArmed = false;
const hideFlushes = new Set<() => void>();

/** the frame rule: rAF; a timer while hidden; flush as the page hides; a microtask without rAF */
function frameRequest(flush: () => void): void {
  if (typeof requestAnimationFrame !== "function") {
    queueMicrotask(flush);
    return;
  }
  const doc = typeof document === "undefined" ? undefined : document;
  if (doc?.hidden) {
    setTimeout(flush, 16);
    return;
  }
  hideFlushes.add(flush);
  if (doc && !hideArmed) {
    hideArmed = true;
    doc.addEventListener("visibilitychange", () => {
      if (!doc.hidden) return;
      for (const f of [...hideFlushes]) f();
    });
  }
  requestAnimationFrame(flush);
}

export function createSettleBatch(deps: SettleBatchDeps): SettleBatch {
  const request = deps.request ?? frameRequest;
  const byCanvas = new Map<string, Waiting[]>();
  let scheduled = false;

  const flush = (): void => {
    scheduled = false;
    hideFlushes.delete(flush);
    if (byCanvas.size === 0) return;
    const groups = [...byCanvas];
    byCanvas.clear(); // cleared BEFORE the writes: a settle that flushes again finds nothing
    for (const [canvasId, waiting] of groups) {
      deps.settle(canvasId, waiting.map((w) => w.item)).then(
        (results) => waiting.forEach((w, i) => w.resolve(results[i] ?? "missing")),
        () => waiting.forEach((w) => w.resolve("missing")), // settleNodeRuns never rejects; a failed write is logged there
      );
    }
  };

  return {
    add(canvasId, item) {
      return new Promise<SettleResult>((resolve) => {
        const list = byCanvas.get(canvasId) ?? [];
        list.push({ item, resolve });
        byCanvas.set(canvasId, list);
        if (scheduled) return;
        scheduled = true;
        request(flush);
      });
    },
    flush,
    pending: () => {
      let n = 0;
      for (const l of byCanvas.values()) n += l.length;
      return n;
    },
  };
}
