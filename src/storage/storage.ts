/**
 * Storage lives behind one small interface. The standalone app uses the
 * IndexedDB adapter below; an alternate backend (project folders on disk,
 * a server) implements the same nine methods and is passed to
 * <BrollCanvasApp storage={…}/> — nothing else changes. The four key-only /
 * batched reads (`listKeys`, `hasKeys`, `getMany`, `listPosterKeys`) are
 * OPTIONAL: a backend without them gets per-key fallbacks from the callers.
 *
 * `broll-canvas` v2 keeps a `canvasMeta` store beside `canvases`: the tab
 * strip, the project gate and the builder list canvases from it, so a list
 * never deserializes a whole document. Every save and delete writes both in
 * ONE transaction; the v1 → v2 upgrade backfills it with one cursor pass.
 */
import { openDB, type IDBPDatabase } from "idb";
import type { CanvasDoc, CanvasMeta } from "../types";
import { registerDbCloser } from "../kernel/services/databases";
import { perf } from "../debug/perf";

export interface WorkspaceIndex {
  order: string[];
  activeId: string | null;
}

export interface StorageAdapter {
  listCanvases(): Promise<CanvasMeta[]>;
  loadCanvas(id: string): Promise<CanvasDoc | null>;
  saveCanvas(doc: CanvasDoc): Promise<void>;
  deleteCanvas(id: string): Promise<void>;
  getIndex(): Promise<WorkspaceIndex>;
  setIndex(ix: WorkspaceIndex): Promise<void>;
  /** Poster thumbnails, stored as raw bytes so any backend can hold them. */
  getPoster(key: string): Promise<Blob | null>;
  setPoster(key: string, blob: Blob): Promise<void>;
  deletePoster(key: string): Promise<void>;
  /** blob-store keys starting with `prefix`, no values read (e.g. every `thumb:` key, once per session) */
  listKeys?(prefix: string): Promise<string[]>;
  /** per key: is it in the blob store? One read, no values read. */
  hasKeys?(keys: readonly string[]): Promise<boolean[]>;
  /** the bytes of several blob-store keys in ONE read, in order; null for a missing key */
  getMany?(keys: readonly string[]): Promise<(Blob | null)[]>;
  /** every blob-store key, no values read (the poster repair's keys-only sweep) */
  listPosterKeys?(): Promise<string[]>;
}

/* ------------------------------------------------------------------ */
/* IndexedDB implementation (standalone default)                       */
/* ------------------------------------------------------------------ */

interface PosterRecord {
  buf: ArrayBuffer;
  type: string;
}

const DB_NAME = "broll-canvas";
/** v1: canvases / meta / posters. v2: + canvasMeta (id → CanvasMeta), backfilled at the upgrade. */
export const CANVAS_DB_VERSION = 2;

/**
 * The list row of a document — what `canvasMeta` holds. Defensive: an odd old record still lists. A canvas
 * drawn from a plan says which plan (and section) in its row, so the tab strip and safe delete know it
 * without loading the document.
 */
export function canvasMetaOf(doc: CanvasDoc): CanvasMeta {
  const m: CanvasMeta = {
    id: doc.id,
    name: doc.name,
    updatedAt: doc.updatedAt,
    nodeCount: Array.isArray(doc.nodes) ? doc.nodes.length : 0,
  };
  if (doc.projectId !== undefined) m.projectId = doc.projectId;
  if (doc.derivedFrom) m.derivedFrom = doc.derivedFrom.section !== undefined ? { planId: doc.derivedFrom.planId, section: doc.derivedFrom.section } : { planId: doc.derivedFrom.planId };
  return m;
}

const toBlob = (rec: PosterRecord | undefined): Blob | null => (rec ? new Blob([rec.buf], { type: rec.type }) : null);

export class IdbStorage implements StorageAdapter {
  /** ONE connection per adapter (Phase 5, G13) — a 500-file drop used to open a connection per setPoster. */
  private open: Promise<IDBPDatabase> | null = null;
  private db(): Promise<IDBPDatabase> {
    if (!this.open) {
      this.open = openDB(DB_NAME, CANVAS_DB_VERSION, {
        upgrade(d, oldVersion, _newVersion, tx) {
          if (oldVersion < 1) {
            d.createObjectStore("canvases"); // key: canvas id -> CanvasDoc
            d.createObjectStore("meta"); //     key: "index"   -> WorkspaceIndex
            d.createObjectStore("posters"); //  key: posterKey -> PosterRecord
          }
          if (oldVersion < 2) {
            // key: canvas id -> CanvasMeta. The backfill is ONE cursor pass inside the upgrade
            // transaction; only requests on `tx` are awaited, so the transaction lives to the end
            // and the open resolves after the last meta is written.
            const metas = d.createObjectStore("canvasMeta");
            void (async () => {
              let cur = await tx.objectStore("canvases").openCursor();
              while (cur) {
                void metas.put(canvasMetaOf(cur.value as CanvasDoc), cur.key);
                cur = await cur.continue();
              }
            })();
          }
        },
        blocking: () => void this.close(), // a newer version wants in elsewhere — let go
      });
    }
    return this.open;
  }
  /** Release the connection (a factory reset must delete the database without being "blocked"). */
  async close(): Promise<void> {
    const p = this.open;
    if (!p) return;
    this.open = null;
    try {
      (await p).close();
    } catch {
      /* a failed open has nothing to close */
    }
  }
  /**
   * The metas only — never a document, unless the two stores disagree: the
   * self-heal compares `count()` of both (no values read) and, on a mismatch,
   * rebuilds the missing metas from their documents and drops orphans.
   */
  async listCanvases(): Promise<CanvasMeta[]> {
    const d = await this.db();
    const tx = d.transaction(["canvases", "canvasMeta"], "readonly");
    const [docCount, metaCount] = await Promise.all([tx.objectStore("canvases").count(), tx.objectStore("canvasMeta").count()]);
    if (docCount === metaCount) {
      const metas = (await tx.objectStore("canvasMeta").getAll()) as CanvasMeta[];
      await tx.done;
      return metas;
    }
    await tx.done;
    return this.healMetas(d);
  }
  /** Rebuild `canvasMeta` against `canvases` by keys (one readwrite transaction; only the missing documents are read). */
  private async healMetas(d: IDBPDatabase): Promise<CanvasMeta[]> {
    const tx = d.transaction(["canvases", "canvasMeta"], "readwrite");
    const docs = tx.objectStore("canvases");
    const metas = tx.objectStore("canvasMeta");
    const [docKeys, metaKeys] = await Promise.all([docs.getAllKeys(), metas.getAllKeys()]);
    const haveDoc = new Set(docKeys.map(String));
    const haveMeta = new Set(metaKeys.map(String));
    for (const k of metaKeys) if (!haveDoc.has(String(k))) await metas.delete(k); // a meta without its document is derived junk
    for (const k of docKeys) {
      if (haveMeta.has(String(k))) continue;
      const doc = (await docs.get(k)) as CanvasDoc | undefined;
      if (doc) await metas.put(canvasMetaOf(doc), k);
    }
    const out = (await metas.getAll()) as CanvasMeta[];
    await tx.done;
    return out;
  }
  async loadCanvas(id: string): Promise<CanvasDoc | null> {
    const d = await this.db();
    return ((await d.get("canvases", id)) as CanvasDoc | undefined) ?? null;
  }
  /** The document and its meta in ONE transaction — the list can never disagree with what is stored. */
  async saveCanvas(doc: CanvasDoc): Promise<void> {
    const d = await this.db();
    const tx = d.transaction(["canvases", "canvasMeta"], "readwrite");
    await Promise.all([tx.objectStore("canvases").put(doc, doc.id), tx.objectStore("canvasMeta").put(canvasMetaOf(doc), doc.id), tx.done]);
  }
  async deleteCanvas(id: string): Promise<void> {
    const d = await this.db();
    const tx = d.transaction(["canvases", "canvasMeta"], "readwrite");
    await Promise.all([tx.objectStore("canvases").delete(id), tx.objectStore("canvasMeta").delete(id), tx.done]);
  }
  async getIndex(): Promise<WorkspaceIndex> {
    const d = await this.db();
    return (
      ((await d.get("meta", "index")) as WorkspaceIndex | undefined) ?? {
        order: [],
        activeId: null,
      }
    );
  }
  async setIndex(ix: WorkspaceIndex): Promise<void> {
    const d = await this.db();
    await d.put("meta", ix, "index");
  }
  async getPoster(key: string): Promise<Blob | null> {
    perf.count("posterReads"); // the bench's open probe: a healthy open reads no poster it already knows
    const d = await this.db();
    return toBlob((await d.get("posters", key)) as PosterRecord | undefined);
  }
  async setPoster(key: string, blob: Blob): Promise<void> {
    const d = await this.db();
    const rec: PosterRecord = { buf: await blob.arrayBuffer(), type: blob.type };
    await d.put("posters", rec, key);
  }
  async deletePoster(key: string): Promise<void> {
    const d = await this.db();
    await d.delete("posters", key);
  }
  async listKeys(prefix: string): Promise<string[]> {
    const d = await this.db();
    const keys = await d.getAllKeys("posters", IDBKeyRange.bound(prefix, prefix + "\uffff"));
    return keys.map(String);
  }
  async hasKeys(keys: readonly string[]): Promise<boolean[]> {
    if (keys.length === 0) return [];
    const d = await this.db();
    const tx = d.transaction("posters", "readonly");
    const store = tx.objectStore("posters");
    const found = await Promise.all(keys.map((k) => store.getKey(k)));
    await tx.done;
    return found.map((k) => k !== undefined);
  }
  async getMany(keys: readonly string[]): Promise<(Blob | null)[]> {
    if (keys.length === 0) return [];
    perf.count("posterReads", keys.length); // one per record read, as getPoster counts
    const d = await this.db();
    const tx = d.transaction("posters", "readonly");
    const store = tx.objectStore("posters");
    const recs = await Promise.all(keys.map((k) => store.get(k) as Promise<PosterRecord | undefined>));
    await tx.done;
    return recs.map(toBlob);
  }
  async listPosterKeys(): Promise<string[]> {
    const d = await this.db();
    return (await d.getAllKeys("posters")).map(String);
  }
}

/* ------------------------------------------------------------------ */
/* Swappable singleton                                                  */
/* ------------------------------------------------------------------ */

let current: StorageAdapter | null = null;

/** Called once at startup (or by a host that supplies its own adapter). */
export function setStorage(adapter: StorageAdapter): void {
  current = adapter;
}

export function getStorage(): StorageAdapter {
  if (!current) {
    current = new IdbStorage();
  }
  return current;
}

registerDbCloser("broll-canvas", async () => {
  if (current instanceof IdbStorage) await current.close();
});
