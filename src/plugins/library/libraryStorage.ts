/**
 * Library persistence — its own IndexedDB database ('broll-library'), kept
 * separate from the canvas DB so either system can evolve alone. Poster
 * blobs reuse the canvas posters store via getStorage() with 'libposter:'
 * keys (it's a generic blob store).
 */
import { openDB, type IDBPDatabase } from "idb";
import { registerDbCloser } from "../../kernel/services/databases";
import type { LibraryItem, LibraryRoot } from "./types";

let db: Promise<IDBPDatabase> | null = null;

function getDb(): Promise<IDBPDatabase> {
  if (!db) {
    db = openDB("broll-library", 1, {
      upgrade(d) {
        d.createObjectStore("items", { keyPath: "id" });
        d.createObjectStore("roots", { keyPath: "id" });
      },
    });
  }
  return db;
}
registerDbCloser("broll-library", async () => {
  const p = db;
  db = null;
  if (p) (await p).close();
});

export async function loadLibrary(): Promise<{ items: LibraryItem[]; roots: LibraryRoot[] }> {
  const d = await getDb();
  const [items, roots] = await Promise.all([d.getAll("items"), d.getAll("roots")]);
  return { items: items as LibraryItem[], roots: roots as LibraryRoot[] };
}

export async function saveItems(items: LibraryItem[]): Promise<void> {
  const d = await getDb();
  const tx = d.transaction("items", "readwrite");
  await Promise.all(items.map((it) => tx.store.put(it)));
  await tx.done;
}

export async function deleteItems(ids: string[]): Promise<void> {
  const d = await getDb();
  const tx = d.transaction("items", "readwrite");
  await Promise.all(ids.map((id) => tx.store.delete(id)));
  await tx.done;
}

export async function saveRoot(root: LibraryRoot): Promise<void> {
  const d = await getDb();
  await d.put("roots", root);
}

export async function deleteRoot(id: string): Promise<void> {
  const d = await getDb();
  await d.delete("roots", id);
}
