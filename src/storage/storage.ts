/**
 * Storage lives behind one small interface. The standalone app uses the
 * IndexedDB adapter below; an alternate backend (project folders on disk,
 * a server) implements the same nine methods and is passed to
 * <BrollCanvasApp storage={…}/> — nothing else changes.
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
}

/* ------------------------------------------------------------------ */
/* IndexedDB implementation (standalone default)                       */
/* ------------------------------------------------------------------ */

interface PosterRecord {
  buf: ArrayBuffer;
  type: string;
}

const DB_NAME = "broll-canvas";

export class IdbStorage implements StorageAdapter {
  /** ONE connection per adapter (Phase 5, G13) — a 500-file drop used to open a connection per setPoster. */
  private open: Promise<IDBPDatabase> | null = null;
  private db(): Promise<IDBPDatabase> {
    if (!this.open) {
      this.open = openDB(DB_NAME, 1, {
        upgrade(d) {
          d.createObjectStore("canvases"); // key: canvas id -> CanvasDoc
          d.createObjectStore("meta"); //     key: "index"   -> WorkspaceIndex
          d.createObjectStore("posters"); //  key: posterKey -> PosterRecord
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
  async listCanvases(): Promise<CanvasMeta[]> {
    const d = await this.db();
    const docs = (await d.getAll("canvases")) as CanvasDoc[];
    return docs.map((c) => ({ id: c.id, name: c.name, updatedAt: c.updatedAt, projectId: c.projectId }));
  }
  async loadCanvas(id: string): Promise<CanvasDoc | null> {
    const d = await this.db();
    return ((await d.get("canvases", id)) as CanvasDoc | undefined) ?? null;
  }
  async saveCanvas(doc: CanvasDoc): Promise<void> {
    const d = await this.db();
    await d.put("canvases", doc, doc.id);
  }
  async deleteCanvas(id: string): Promise<void> {
    const d = await this.db();
    await d.delete("canvases", id);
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
    const rec = (await d.get("posters", key)) as PosterRecord | undefined;
    return rec ? new Blob([rec.buf], { type: rec.type }) : null;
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
