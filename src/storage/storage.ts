/**
 * Storage lives behind one small interface. The standalone app uses the
 * IndexedDB adapter below; when this becomes ClipPilot's B-Roll tab, ClipPilot
 * hands in its own adapter (project folders on disk) and nothing else changes.
 * That is the whole merge contract for persistence — see docs/MERGE_CONTRACT.md.
 */
import { openDB, type IDBPDatabase } from "idb";
import type { CanvasDoc, CanvasMeta } from "../types";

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

function db(): Promise<IDBPDatabase> {
  return openDB(DB_NAME, 1, {
    upgrade(d) {
      d.createObjectStore("canvases"); // key: canvas id -> CanvasDoc
      d.createObjectStore("meta"); //     key: "index"   -> WorkspaceIndex
      d.createObjectStore("posters"); //  key: posterKey -> PosterRecord
    },
  });
}

export class IdbStorage implements StorageAdapter {
  async listCanvases(): Promise<CanvasMeta[]> {
    const d = await db();
    const docs = (await d.getAll("canvases")) as CanvasDoc[];
    return docs.map((c) => ({ id: c.id, name: c.name, updatedAt: c.updatedAt, projectId: c.projectId }));
  }
  async loadCanvas(id: string): Promise<CanvasDoc | null> {
    const d = await db();
    return ((await d.get("canvases", id)) as CanvasDoc | undefined) ?? null;
  }
  async saveCanvas(doc: CanvasDoc): Promise<void> {
    const d = await db();
    await d.put("canvases", doc, doc.id);
  }
  async deleteCanvas(id: string): Promise<void> {
    const d = await db();
    await d.delete("canvases", id);
  }
  async getIndex(): Promise<WorkspaceIndex> {
    const d = await db();
    return (
      ((await d.get("meta", "index")) as WorkspaceIndex | undefined) ?? {
        order: [],
        activeId: null,
      }
    );
  }
  async setIndex(ix: WorkspaceIndex): Promise<void> {
    const d = await db();
    await d.put("meta", ix, "index");
  }
  async getPoster(key: string): Promise<Blob | null> {
    const d = await db();
    const rec = (await d.get("posters", key)) as PosterRecord | undefined;
    return rec ? new Blob([rec.buf], { type: rec.type }) : null;
  }
  async setPoster(key: string, blob: Blob): Promise<void> {
    const d = await db();
    const rec: PosterRecord = { buf: await blob.arrayBuffer(), type: blob.type };
    await d.put("posters", rec, key);
  }
  async deletePoster(key: string): Promise<void> {
    const d = await db();
    await d.delete("posters", key);
  }
}

/* ------------------------------------------------------------------ */
/* Swappable singleton                                                  */
/* ------------------------------------------------------------------ */

let current: StorageAdapter | null = null;

/** Called once at startup (or by ClipPilot with its own adapter later). */
export function setStorage(adapter: StorageAdapter): void {
  current = adapter;
}

export function getStorage(): StorageAdapter {
  if (!current) {
    current = new IdbStorage();
  }
  return current;
}
