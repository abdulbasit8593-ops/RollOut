/**
 * The app's side of the one terminal writer (the node status standard, rebuild step C6): the
 * `NodeOutcomeSink` the kernel's `settleNodeRun` / `settleNodeRuns` / `patchNodeAnywhere` write through
 * (src/kernel/runs/nodeOutcome.ts — the kernel never touches a store or storage itself).
 *
 *   applyOpen    the canvas is open: every item goes through the store's background patch queue and the
 *                queue is flushed at once — ONE store commit, no undo snapshot (the autosave follows from
 *                `rev`); every outcome is also noted in the store's ledger, which undo / redo consult for
 *                a card that was not on the canvas when its run settled.
 *   applyClosed  the canvas is not open: inside the canvas lane (src/state/canvasLane.ts) the canvas is
 *                checked AGAIN (an open may have run first — then applyOpen), else its stored document is
 *                loaded, migrated, patched and saved. null = the canvas does not exist (any more).
 *
 * The app's patch queue forwards a background patch captured for a canvas that is no longer open to the
 * same closed-canvas write (`forwardDropped`), so a late fact lands in the document it belongs to.
 * `armNodeOutcomeSink()` installs both; initApp calls it once.
 */
import type { Node } from "@xyflow/react";
import type { StoreApi } from "zustand/vanilla";
import { configureNodeOutcomeSink, type ClosedApplyResult, type NodeOutcomeSink, type SinkItem } from "../kernel/runs/nodeOutcome";
import { LastRunSchema } from "../kernel/protocol/status";
import { canvasStore, type CanvasState } from "./canvasStore";
import { onCanvasLane } from "./canvasLane";
import { logDropped, patchQueueOf, type NodePatch } from "./patchQueue";
import { getStorage, type StorageAdapter } from "../storage/storage";
import { migrateDoc } from "../storage/migrations";
import type { CanvasDoc } from "../types";
import { term } from "../plugins/terminal/store";

export interface OutcomeSinkDeps {
  store: StoreApi<CanvasState>;
  storage: () => StorageAdapter;
  /** the load-time funnel a stored document passes before it is patched (default: migrateDoc) */
  migrate?: (doc: CanvasDoc) => CanvasDoc;
  log?: (text: string, detail?: string) => void;
}

export interface AppOutcomeSink extends NodeOutcomeSink {
  /** the patch queue's drop handler: patches captured for a canvas that is not open go to its stored document */
  forwardDropped(dropped: readonly NodePatch[], openId: string | null): void;
}

/** a sink item as a patch-queue body (`undefined` = delete, the queue's rule) */
function patchData(it: SinkItem): Record<string, unknown> {
  const data: Record<string, unknown> = { ...it.set };
  for (const k of it.del) data[k] = undefined;
  return data;
}

/** a stored node with an item applied (a plain object: the stored document has no store around it) */
function applyToStored(n: Node, it: SinkItem): Node {
  const data: Record<string, unknown> = { ...((n.data ?? {}) as Record<string, unknown>), ...it.set };
  for (const k of it.del) delete data[k];
  return { ...n, data, ...(it.box ? { width: it.box.width, height: it.box.height } : {}) };
}

export function createNodeOutcomeSink(deps: OutcomeSinkDeps): AppOutcomeSink {
  const migrate = deps.migrate ?? migrateDoc;
  const log = deps.log ?? (() => {});

  const applyOpen = (items: SinkItem[]): string[] => {
    const st = deps.store.getState();
    const q = patchQueueOf(deps.store);
    const present = new Set(st.nodes.map((n) => n.id));
    const missing: string[] = [];
    const patches: NodePatch[] = [];
    for (const it of items) {
      const lr = LastRunSchema.safeParse(it.set.lastRun);
      if (lr.success) st.recordOutcome(it.nodeId, { lastRun: lr.data, set: it.set, del: it.del, ...(it.box ? { box: it.box } : {}) });
      if (!present.has(it.nodeId)) {
        missing.push(it.nodeId);
        continue;
      }
      patches.push({ canvasId: st.id, nodeId: it.nodeId, data: patchData(it), ...(it.box ? { size: it.box } : {}) });
    }
    if (q) {
      q.queueMany(patches); // one arrival: never a commit per card, even under the synchronous (Node) rule
      q.flush(); // ONE commit for the whole settle (with whatever else this frame queued)
    } else if (patches.length) st.applyNodePatches(new Map(patches.map((p) => [p.nodeId, { data: p.data, ...(p.size ? { size: p.size } : {}) }])));
    return missing;
  };

  const applyClosed = (canvasId: string, items: SinkItem[]): Promise<ClosedApplyResult | null> =>
    onCanvasLane(async () => {
      // an open of this canvas may have run while the settle waited for the lane: then it is the store's
      if (deps.store.getState().id === canvasId) return { where: "open" as const, missing: applyOpen(items) };
      const storage = deps.storage();
      const raw = await storage.loadCanvas(canvasId);
      if (!raw) return null;
      const doc = migrate(raw);
      const index = new Map(doc.nodes.map((n, i) => [n.id, i]));
      const nodes = doc.nodes.slice();
      const missing: string[] = [];
      for (const it of items) {
        const i = index.get(it.nodeId);
        if (i === undefined) missing.push(it.nodeId);
        else nodes[i] = applyToStored(nodes[i], it);
      }
      if (missing.length < items.length) await storage.saveCanvas({ ...doc, nodes, updatedAt: Date.now() });
      return { where: "closed" as const, missing };
    });

  const forwardDropped = (dropped: readonly NodePatch[], openId: string | null): void => {
    const byCanvas = new Map<string, SinkItem[]>();
    const orphans: NodePatch[] = [];
    for (const p of dropped) {
      if (!p.canvasId) {
        orphans.push(p);
        continue;
      }
      const set: Record<string, unknown> = {};
      const del: string[] = [];
      for (const [k, v] of Object.entries(p.data ?? {})) {
        if (v === undefined) del.push(k);
        else set[k] = v;
      }
      const list = byCanvas.get(p.canvasId) ?? [];
      list.push({ nodeId: p.nodeId, set, del, ...(p.size ? { box: p.size } : {}) });
      byCanvas.set(p.canvasId, list);
    }
    if (orphans.length) logDropped(orphans, openId);
    for (const [canvasId, items] of byCanvas) {
      log(`${items.length} background patch(es) for canvas ${canvasId} go to its stored document — ${openId ? `canvas ${openId}` : "no canvas"} is open`, items.map((i) => `${i.nodeId}: ${[...Object.keys(i.set), ...i.del].join(", ")}${i.box ? " + size" : ""}`).join("\n"));
      applyClosed(canvasId, items).then(
        (r) => {
          if (!r) log(`canvas ${canvasId} is gone — ${items.length} background patch(es) not written`);
          else if (r.missing.length) log(`${r.missing.length} card(s) not on canvas ${canvasId} for a background patch`, r.missing.join(", "));
        },
        (err) => log(`could not write background patches to canvas ${canvasId}: ${err instanceof Error ? err.message : String(err)}`),
      );
    }
  };

  return { openCanvasId: () => deps.store.getState().id, applyOpen, applyClosed, forwardDropped, log };
}

/**
 * Add a run's result to a canvas that may no longer be open (C6 — the transcriber's word card after the
 * user switched away): inside the canvas lane, the open canvas takes `onOpen()` (the caller's own store
 * write, one undo step as usual), a closed one's stored document is loaded, migrated, handed to
 * `onClosed` and saved. null = the canvas is gone or `onClosed` declined (the card it needs is not there).
 * `onOpen` must not wait on the lane itself.
 */
export function placeOnCanvas<T>(canvasId: string, onOpen: () => T, onClosed: (doc: CanvasDoc) => { doc: CanvasDoc; value: T } | null): Promise<T | null> {
  return onCanvasLane(async () => {
    if (canvasStore.getState().id === canvasId) return onOpen();
    const storage = getStorage();
    const raw = await storage.loadCanvas(canvasId);
    if (!raw) return null;
    const out = onClosed(migrateDoc(raw));
    if (!out) return null;
    await storage.saveCanvas({ ...out.doc, updatedAt: Date.now() });
    return out.value;
  });
}

let appSink: AppOutcomeSink | null = null;

/** Install the app's sink (the kernel's settle writes through it) and the patch queue's forwarding — at boot; calling it again re-installs the same sink. */
export function armNodeOutcomeSink(): void {
  appSink ??= createNodeOutcomeSink({ store: canvasStore, storage: getStorage, log: (text, detail) => term.debug("run", text, detail) });
  const sink = appSink;
  configureNodeOutcomeSink(sink);
  patchQueueOf(canvasStore)?.setDropHandler((dropped, openId) => sink.forwardDropped(dropped, openId));
}
