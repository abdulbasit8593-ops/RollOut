/**
 * The background patch queue (rebuild step C4, data plane R3): BACKGROUND writers (a probe hydrating a
 * dropped file, the poster repair, a preview learning a clip's real length) never write the canvas store
 * one card at a time. They queue a patch; the queue merges every patch of a frame (last write wins per
 * key per node) and commits them in ONE store write (`applyNodePatches`: one set, one `rev` bump, the
 * declared geometry re-derived; no status event — a card's status is its run's or its lastRun's).
 *
 * - A patch carries the canvas it was captured for. A patch whose canvas is not the open one when the
 *   queue flushes is never applied to another canvas: the app's queue FORWARDS it to that canvas's stored
 *   document (the settle sink's closed-canvas write, src/state/nodeOutcomeSink.ts — rebuild step C6); a
 *   queue without a drop handler drops it with a Terminal debug line (tag `canvas`).
 * - Flush timing: the next animation frame; `setTimeout(16)` while the page is hidden (a hidden view runs
 *   no frames — and a page that hides with a frame pending flushes at once); synchronous where there is
 *   no `requestAnimationFrame` at all (Node / vitest), so a read right after a write still sees it.
 * - The store forces a flush before `snapshot()` (an undo step never loses a status; a drag start is a
 *   snapshot), `undo()` / `redo()` (the present they push carries the frame's patches), `serialize()`,
 *   `loadDoc()`, `reset()`, and before its own direct data writes
 *   (`updateNodeData`, `mutate`) so the order of writes to one key is kept. `saveNow` flushes first too.
 *
 * User-intent writes (typing, like / pick, command handlers) stay synchronous `updateNodeData` — only
 * background data arriving goes through here. Every canvas store owns one queue (`patchQueueOf`); the
 * module functions (`queueNodePatch` …) act on the app's store's queue, bound by canvasStore.ts.
 */
import type { StoreApi } from "zustand/vanilla";
import type { CanvasState, NodePatchBody } from "./canvasStore";
import { perf } from "../debug/perf";
import { term } from "../plugins/terminal/store";

export interface NodePatch {
  /** the canvas the patch was captured for — `canvasStore.getState().id` when the work STARTED; null = no canvas open (a pristine store) */
  canvasId: string | null;
  nodeId: string;
  /** shallow-merged into node.data; last write wins per key */
  data?: Record<string, unknown>;
  /** the node's box (a declared type re-derives its own — createNode's rules win) */
  size?: { width: number; height: number };
}

/** when a flush runs: `request(fn)` calls fn later (tests inject a frame); "sync" flushes at every queue; "auto" is the browser rule */
export type PatchScheduler = { request(fn: () => void): unknown } | "sync" | "auto";

export interface PatchQueue {
  queue(p: NodePatch): void;
  /** several patches that arrived together (a batch settle): merged like `queue`, ONE flush request — so even the
   *  synchronous Node rule commits them in one store write */
  queueMany(ps: readonly NodePatch[]): void;
  /** apply everything pending now — synchronous, idempotent (an empty queue is a no-op) */
  flush(): void;
  /** patches waiting (merged per canvas + node) */
  pending(): number;
  configure(s: PatchScheduler): void;
  /** who receives the patches captured for another canvas than the open one (C6: the app forwards them to the stored document) */
  setDropHandler(fn: DropReporter): void;
}

/** a flush found patches captured for another canvas than the open one */
export type DropReporter = (dropped: readonly NodePatch[], openId: string | null) => void;

const queues = new WeakMap<StoreApi<CanvasState>, PatchQueue>();

export function logDropped(dropped: readonly NodePatch[], openId: string | null): void {
  const canvases = [...new Set(dropped.map((p) => p.canvasId ?? "(none)"))].join(", ");
  term.debug(
    "canvas",
    `${dropped.length} background patch(es) for canvas ${canvases} dropped — ${openId ? `canvas ${openId}` : "no canvas"} is open`,
    dropped.map((p) => `${p.nodeId}: ${Object.keys(p.data ?? {}).join(", ")}${p.size ? " + size" : ""}`).join("\n"),
  );
}

/** The queue of one canvas store (canvasStore.ts creates one per store). */
export function createPatchQueue(store: StoreApi<CanvasState>, opts: { onDrop?: DropReporter } = {}): PatchQueue {
  const pending = new Map<string, NodePatch>();
  let scheduler: PatchScheduler = "auto";
  let scheduled = false;
  let hideArmed = false;
  let onDrop = opts.onDrop ?? logDropped;

  const flush = (): void => {
    scheduled = false;
    if (pending.size === 0) return;
    const batch = [...pending.values()];
    pending.clear(); // cleared BEFORE the write: a subscriber that flushes again (a snapshot, a serialize) finds nothing
    perf.count("patchFlushes");
    const openId = store.getState().id;
    const apply = new Map<string, NodePatchBody>();
    const dropped: NodePatch[] = [];
    for (const p of batch) {
      if (p.canvasId !== openId) dropped.push(p);
      else apply.set(p.nodeId, { data: p.data, size: p.size });
    }
    if (dropped.length) onDrop(dropped, openId);
    if (apply.size) store.getState().applyNodePatches(apply);
  };

  /** the browser rule: a frame; a timer while hidden (a hidden view runs no frames); at once without rAF (Node) */
  const request = (): void => {
    if (scheduler === "sync") return flush();
    if (scheduler !== "auto") {
      scheduler.request(flush);
      return;
    }
    if (typeof requestAnimationFrame !== "function") return flush();
    const doc = typeof document === "undefined" ? undefined : document;
    if (doc?.hidden) {
      setTimeout(flush, 16);
      return;
    }
    if (doc && !hideArmed) {
      hideArmed = true; // a page that hides with a frame pending would wait for its next show: flush as it hides
      doc.addEventListener("visibilitychange", () => {
        if (doc.hidden) flush();
      });
    }
    requestAnimationFrame(flush);
  };

  const merge = (p: NodePatch): void => {
    const key = `${p.canvasId ?? ""}\u0000${p.nodeId}`;
    const cur = pending.get(key);
    if (cur) {
      if (p.data) cur.data = { ...cur.data, ...p.data };
      if (p.size) cur.size = p.size;
    } else {
      pending.set(key, { canvasId: p.canvasId, nodeId: p.nodeId, data: p.data ? { ...p.data } : undefined, size: p.size });
    }
  };
  const schedule = (): void => {
    if (scheduled || pending.size === 0) return;
    scheduled = true;
    request();
  };

  const q: PatchQueue = {
    queue: (p) => {
      merge(p);
      schedule();
    },
    queueMany: (ps) => {
      for (const p of ps) merge(p);
      schedule();
    },
    flush,
    pending: () => pending.size,
    configure: (s) => {
      scheduler = s;
    },
    setDropHandler: (fn) => {
      onDrop = fn;
    },
  };
  queues.set(store, q);
  return q;
}

/** the queue a canvas store owns (tests reach a factory store's queue through this) */
export function patchQueueOf(store: StoreApi<CanvasState>): PatchQueue | undefined {
  return queues.get(store);
}

let appQueue: PatchQueue | null = null;

/** canvasStore.ts binds the app's store's queue once, at module evaluation */
export function bindAppPatchQueue(q: PatchQueue): void {
  appQueue = q;
}

/** Queue a background patch for the app's canvas store (merged per frame; see the module header). */
export function queueNodePatch(p: NodePatch): void {
  if (!appQueue) throw new Error("patchQueue: the app canvas store is not loaded (import ../state/canvasStore first)");
  appQueue.queue(p);
}

/** Apply every pending background patch of the app's canvas store now (synchronous, idempotent). */
export function flushNodePatches(): void {
  appQueue?.flush();
}

/** Tests: how the app's queue flushes ("sync", "auto", or an injected frame). */
export function configurePatchScheduler(s: PatchScheduler): void {
  appQueue?.configure(s);
}
