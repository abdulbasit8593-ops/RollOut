/**
 * A plugin-owned IndexedDB database (FP1-6, spec 6.1 — `ctx.databases.open`):
 * a THIN wrapper over `idb` with the plugin's stores declared once, and the
 * database registered with the factory reset (`registerAppDatabase`) so a
 * reset wipes it like the app's own. The host enforces the name: it must
 * start with `broll-<pluginId>` (one plugin cannot open another's data).
 * Closing is idempotent; the reset closes first, then deletes.
 */
import { openDB, type IDBPDatabase } from "idb";
import { registerAppDatabase } from "./databases";

export interface PluginDbStore {
  keyPath?: string;
  autoIncrement?: boolean;
  /** index name → key path */
  indexes?: Record<string, string | string[]>;
}

export interface PluginDbSchema {
  version: number;
  stores: Record<string, PluginDbStore>;
}

export interface PluginDatabase {
  readonly name: string;
  get<T = unknown>(store: string, key: IDBValidKey): Promise<T | undefined>;
  getAll<T = unknown>(store: string): Promise<T[]>;
  put(store: string, value: unknown, key?: IDBValidKey): Promise<void>;
  delete(store: string, key: IDBValidKey): Promise<void>;
  clear(store: string): Promise<void>;
  count(store: string): Promise<number>;
  close(): Promise<void>;
}

export async function openPluginDatabase(name: string, schema: PluginDbSchema): Promise<PluginDatabase> {
  const db: IDBPDatabase = await openDB(name, schema.version, {
    upgrade(d) {
      for (const [store, spec] of Object.entries(schema.stores)) {
        if (d.objectStoreNames.contains(store)) continue;
        const os = d.createObjectStore(store, { keyPath: spec.keyPath, autoIncrement: spec.autoIncrement });
        for (const [ix, path] of Object.entries(spec.indexes ?? {})) os.createIndex(ix, path);
      }
    },
  });
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    db.close();
  };
  // stays on the reset list for the session even after close(): a reset must still delete the database
  registerAppDatabase(name, close);
  return {
    name,
    get: (store, key) => db.get(store, key),
    getAll: (store) => db.getAll(store),
    put: async (store, value, key) => {
      await db.put(store, value, key);
    },
    delete: (store, key) => db.delete(store, key),
    clear: (store) => db.clear(store),
    count: (store) => db.count(store),
    close,
  };
}
