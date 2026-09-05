/**
 * The Studio's database (Phase 9 → FP2-4): ONE IndexedDB, `broll-studio`,
 * one object store `sequences` holding the timeline documents. Version 2
 * changes nothing structural — a v1 "sequence" record (a flat clip list)
 * is migrated on load into a timeline document with one main track
 * (`migrateV1`), and written back once. Opened here so the timeline store
 * and the plugin's compatibility layer share one connection.
 */
import { openDB, type IDBPDatabase } from "idb";
import { registerDbCloser } from "../../kernel/services/databases";

let db: Promise<IDBPDatabase> | null = null;

export function getStudioDb(): Promise<IDBPDatabase> {
  if (!db) {
    // the STRING LITERAL matters: the mediaPlane drift guards pin every "broll-…" literal
    // to APP_DATABASES and count const-opened databases — broll-studio is in the const list
    db = openDB("broll-studio", 2, {
      upgrade(d, oldVersion) {
        if (oldVersion < 1) d.createObjectStore("sequences", { keyPath: "id" });
        // v2 (FP2-4): records migrate lazily on load — see timeline/store.ts loadTimelines
      },
    });
  }
  return db;
}

registerDbCloser("broll-studio", async () => {
  const p = db;
  db = null;
  if (p) (await p).close();
});
