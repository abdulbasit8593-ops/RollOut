/**
 * Phase 12: the IDB adapter under the history service — three keyPath-less
 * stores in `broll-kernel` (v5). Keys are `${16-digit ts}:${id}` so plain key
 * order IS time order (an unpadded "999" would sort after "1000"), which makes
 * "newest first" a backwards cursor and the FIFO trim a forwards cursor —
 * never a 2 000-record getAll.
 */
import type { IDBPDatabase } from "idb";
import { KERNEL_STORES, openKernelDb } from "./kernelDb";

/** The durable cap per store (spec: 2 000 each, FIFO). */
export const HISTORY_CAP = 2000;

export type HistoryStoreName = "runHistory" | "actionHistory";

export function historyKey(ts: number, id: string): string {
  return `${String(ts).padStart(16, "0")}:${id}`;
}

/** What the runKeys index stores per `${projectId}:${runKey}`. */
export interface RunKeyHit {
  nodeId?: string;
  canvasId?: string;
  ts: number;
  count: number;
}

export interface HistoryPersistence {
  append(store: HistoryStoreName, ts: number, id: string, record: unknown): Promise<void>;
  /** Newest first; `match` filters (e.g. by projectId) while walking backwards. */
  tail(store: HistoryStoreName, limit: number, match?: (record: unknown) => boolean): Promise<unknown[]>;
  count(store: HistoryStoreName): Promise<number>;
  /** Deletes the OLDEST records past `cap`; returns how many went. */
  trim(store: HistoryStoreName, cap: number): Promise<number>;
  getRunKey(key: string): Promise<RunKeyHit | undefined>;
  putRunKey(key: string, hit: RunKeyHit): Promise<void>;
}

export function createIdbHistoryPersistence(open: () => Promise<IDBPDatabase> = openKernelDb): HistoryPersistence {
  return {
    append: async (store, ts, id, record) => {
      await (await open()).put(store, record, historyKey(ts, id));
    },
    tail: async (store, limit, match) => {
      const db = await open();
      const out: unknown[] = [];
      let cursor = await db.transaction(store).store.openCursor(null, "prev");
      while (cursor && out.length < limit) {
        const v = cursor.value as unknown;
        if (!match || match(v)) out.push(v);
        cursor = await cursor.continue();
      }
      return out;
    },
    count: async (store) => (await open()).count(store),
    trim: async (store, cap) => {
      const db = await open();
      const excess = (await db.count(store)) - cap;
      if (excess <= 0) return 0;
      let removed = 0;
      let cursor = await db.transaction(store, "readwrite").store.openCursor();
      while (cursor && removed < excess) {
        await cursor.delete();
        removed++;
        cursor = await cursor.continue();
      }
      return removed;
    },
    getRunKey: async (key) => (await (await open()).get(KERNEL_STORES.runKeys, key)) as RunKeyHit | undefined,
    putRunKey: async (key, hit) => {
      await (await open()).put(KERNEL_STORES.runKeys, hit, key);
    },
  };
}
