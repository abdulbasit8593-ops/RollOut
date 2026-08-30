/**
 * The IndexedDB adapters for the settings service (Phase 7): non-secret values
 * in `broll-kernel` `settings`, the fallback secret store in `secrets`.
 * Kernel code: it uses the kernel's own database opener and nothing app-side.
 */
import type { IDBPDatabase } from "idb";
import { KERNEL_STORES, openKernelDb } from "./kernelDb";
import { createIdbSecretStore, type SecretStore } from "./secrets";
import type { SettingsPersistence } from "./settings";

export function createIdbSettingsPersistence(open: () => Promise<IDBPDatabase> = openKernelDb, store: string = KERNEL_STORES.settings): SettingsPersistence {
  return {
    async load() {
      const db = await open();
      const keys = (await db.getAllKeys(store)) as string[];
      const vals = await db.getAll(store);
      const out: Record<string, unknown> = {};
      keys.forEach((k, i) => (out[k] = vals[i]));
      return out;
    },
    put: async (k, v) => void (await (await open()).put(store, v, k)),
    delete: async (k) => void (await (await open()).delete(store, k)),
    clear: async () => (await open()).clear(store),
  };
}

export function createIdbFallbackSecretStore(open: () => Promise<IDBPDatabase> = openKernelDb): SecretStore {
  return createIdbSecretStore(open, KERNEL_STORES.secrets);
}
