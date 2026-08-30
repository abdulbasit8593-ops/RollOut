/**
 * The IndexedDB adapter for installed-plugin state (Phase 8): one record per
 * installed plugin id in `broll-kernel` → `plugins`. Consent is per VERSION —
 * a new version on disk re-asks; a declined version is never re-asked.
 * Kernel code: it uses the kernel's own database opener and nothing app-side.
 */
import type { IDBPDatabase } from "idb";
import { KERNEL_STORES, openKernelDb } from "./kernelDb";

/** What survives a restart about one installed plugin (store key: the plugin id). */
export interface InstalledRecord {
  id: string;
  /** the manifest version last seen on disk */
  version: string;
  enabled: boolean;
  /** the version the user accepted on the consent screen; null = never accepted */
  consentedVersion: string | null;
  /** the version the user declined ("Not now"); the SAME version is not asked again */
  declinedVersion: string | null;
  installedAt: number;
  /** uninstall without folder removal (fs remove not granted): hidden, never loaded, folder left on disk */
  tombstone: boolean;
}

export interface PluginStatePersistence {
  getAll(): Promise<InstalledRecord[]>;
  put(record: InstalledRecord): Promise<void>;
  delete(id: string): Promise<void>;
}

export function createIdbPluginStatePersistence(open: () => Promise<IDBPDatabase> = openKernelDb, store: string = KERNEL_STORES.plugins): PluginStatePersistence {
  return {
    getAll: async () => (await (await open()).getAll(store)) as InstalledRecord[],
    put: async (r) => void (await (await open()).put(store, r, r.id)),
    delete: async (id) => void (await (await open()).delete(store, id)),
  };
}
