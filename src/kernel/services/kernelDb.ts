/**
 * The kernel's own IndexedDB (`broll-kernel`, Phase 5). Every database in the
 * app is `openDB(name, 1, {upgrade})` and stores can only be added on a
 * version bump, so this one is VERSIONED from day one: bump
 * KERNEL_DB_VERSION and add the store to `upgradeKernelDb`, which is
 * idempotent (it only creates what is missing — an existing store and its
 * records are never touched). Phases 7, 8, 10 and 12 add their stores here,
 * and the harness's ledger (v6). The connection is memoized and registered with the
 * database list so a factory reset can close it first.
 */
import { openDB, type IDBPDatabase } from "idb";
import { registerDbCloser } from "./databases";

export const KERNEL_DB_NAME = "broll-kernel";
export const KERNEL_DB_VERSION = 6;

/** Stores by version: 1 = probeCache (Phase 5); 2 = settings + secrets (Phase 7); 3 = plugins (Phase 8); 4 = recipes (Phase 10); 5 = runHistory + actionHistory + runKeys (Phase 12); 6 = ledger (the harness: the money path). */
export const KERNEL_STORES = {
  /** key: probe cache key (path|size|mtime hash) → { meta, posterKey } */
  probeCache: "probeCache",
  /** key: `<pluginId>.<key>` → the non-secret setting value (Phase 7) */
  settings: "settings",
  /** key: `bcv/<pluginId>/<key>` → a secret, ONLY in the unencrypted fallback (no keychain); the keychain adapter never writes here */
  secrets: "secrets",
  /** key: plugin id → InstalledRecord { enabled, consentedVersion, declinedVersion, installedAt, tombstone } (Phase 8) */
  plugins: "plugins",
  /** key: recipe id → Recipe { name, params, steps } — saved command sequences (Phase 10) */
  recipes: "recipes",
  /** key: `${ts16}:${runId}` (sortable) → a finished RunRecord minus `cancel` — the durable tail, FIFO-capped (Phase 12) */
  runHistory: "runHistory",
  /** key: `${ts16}:${entryId}` (sortable) → an ActionEntry — the durable action log, FIFO-capped (Phase 12) */
  actionHistory: "actionHistory",
  /** key: `${projectId}:${runKey}` → { nodeId?, canvasId?, ts, count } — the O(1) duplicate-request index (Phase 12) */
  runKeys: "runKeys",
  /** keyPath `seq` (auto-increment) → a LedgerLine — the append-only money ledger: no line is ever changed or removed (src/kernel/spend/ledger.ts) */
  ledger: "ledger",
} as const;

/** The stores created with options (the rest are keyPath-less, keyed by the writer). */
const STORE_OPTIONS: Partial<Record<keyof typeof KERNEL_STORES, { keyPath: string; autoIncrement: boolean }>> = {
  ledger: { keyPath: "seq", autoIncrement: true },
};

/** The minimal surface `upgradeKernelDb` needs — the real IDBPDatabase, or a fake in tests. */
export interface UpgradeTarget {
  objectStoreNames: { contains(name: string): boolean };
  createObjectStore(name: string, options?: { keyPath?: string; autoIncrement?: boolean }): unknown;
}

/** Idempotent: creates whatever is missing for KERNEL_DB_VERSION, whatever `oldVersion` was. */
export function upgradeKernelDb(db: UpgradeTarget, _oldVersion: number): void {
  for (const [id, store] of Object.entries(KERNEL_STORES) as [keyof typeof KERNEL_STORES, string][]) {
    if (db.objectStoreNames.contains(store)) continue;
    const options = STORE_OPTIONS[id];
    if (options) db.createObjectStore(store, options);
    else db.createObjectStore(store);
  }
}

let open: Promise<IDBPDatabase> | null = null;

export function openKernelDb(): Promise<IDBPDatabase> {
  if (!open) {
    open = openDB(KERNEL_DB_NAME, KERNEL_DB_VERSION, {
      upgrade: (d, oldVersion) => upgradeKernelDb(d as unknown as UpgradeTarget, oldVersion),
      blocking: () => {
        // a newer version wants to open elsewhere — let go of ours
        void closeKernelDb();
      },
    });
  }
  return open;
}

export async function closeKernelDb(): Promise<void> {
  const p = open;
  if (!p) return;
  open = null;
  try {
    (await p).close();
  } catch {
    /* an open that failed has nothing to close */
  }
}

registerDbCloser(KERNEL_DB_NAME, closeKernelDb);
