/**
 * Secrets (Phase 7, P7.2.2, C30). A `SecretStore` keeps values that must NEVER
 * appear in events, logs, snapshots or `settings.get`. Two stores exist:
 *
 *   - the OS keychain through Tauri (`secret_*` commands, Windows Credential
 *     Manager) — `secure: true`; wired in src/state/settingsWiring.ts when the
 *     app runs inside Tauri;
 *   - the IndexedDB fallback (`broll-kernel` `secrets` store) — `secure: false`:
 *     the browser demo and any build without the keychain. Every secret field
 *     shows a "stored unencrypted — dev mode" warning while this one is active.
 *
 * Services are `bcv/<pluginId>`; keys are the setting keys. The kernel never
 * reads a secret except inside `settings.require` (and it never writes one
 * anywhere but the store).
 */
import type { IDBPDatabase } from "idb";

export interface SecretStore {
  /** true only when the OS keychain holds the values */
  readonly secure: boolean;
  has(service: string, key: string): Promise<boolean>;
  get(service: string, key: string): Promise<string | null>;
  set(service: string, key: string, value: string): Promise<void>;
  delete(service: string, key: string): Promise<void>;
  /** every key of a service (for clearAll) */
  keys(service: string): Promise<string[]>;
}

/** In-memory (tests, and the default before wiring). */
export function createMemorySecretStore(): SecretStore {
  const m = new Map<string, string>();
  const k = (s: string, key: string) => `${s}/${key}`;
  return {
    secure: false,
    has: async (s, key) => m.has(k(s, key)),
    get: async (s, key) => m.get(k(s, key)) ?? null,
    set: async (s, key, v) => void m.set(k(s, key), v),
    delete: async (s, key) => void m.delete(k(s, key)),
    keys: async (s) => [...m.keys()].filter((x) => x.startsWith(`${s}/`)).map((x) => x.slice(s.length + 1)),
  };
}

/** The IndexedDB fallback: plain values in the kernel database — visibly NOT secure. */
export function createIdbSecretStore(open: () => Promise<IDBPDatabase>, store: string): SecretStore {
  const k = (s: string, key: string) => `${s}/${key}`;
  return {
    secure: false,
    has: async (s, key) => (await (await open()).getKey(store, k(s, key))) !== undefined,
    get: async (s, key) => ((await (await open()).get(store, k(s, key))) as string | undefined) ?? null,
    set: async (s, key, v) => void (await (await open()).put(store, v, k(s, key))),
    delete: async (s, key) => void (await (await open()).delete(store, k(s, key))),
    keys: async (s) => ((await (await open()).getAllKeys(store)) as string[]).filter((x) => x.startsWith(`${s}/`)).map((x) => x.slice(s.length + 1)),
  };
}

/** What the Tauri adapter needs: `invoke` from @tauri-apps/api/core, injected by app wiring (the kernel imports no Tauri). */
export type InvokeFn = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

/**
 * The OS keychain through the Rust `secret_*` commands (Phase 7, Task 11):
 * Windows Credential Manager via the `keyring` crate. `keys()` cannot
 * enumerate a keychain service — the settings service clears secrets by
 * walking the registered specs instead, so it returns nothing here.
 */
export function createTauriSecretStore(invoke: InvokeFn): SecretStore {
  return {
    secure: true,
    has: (service, key) => invoke<boolean>("secret_has", { service, key }),
    get: async (service, key) => (await invoke<string | null>("secret_get", { service, key })) ?? null,
    set: (service, key, value) => invoke<void>("secret_set", { service, key, value }),
    delete: (service, key) => invoke<void>("secret_delete", { service, key }),
    keys: async () => [],
  };
}
