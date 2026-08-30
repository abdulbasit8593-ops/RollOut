/**
 * The one list of IndexedDB databases the app owns (Phase 5). Two jobs:
 *   • the Settings "Factory reset" wipes exactly these — no more hand-typed
 *     arrays that miss one (broll-prompts was missing until Phase 5);
 *   • openers that memoize their connection register a closer here, so a
 *     reset can close them first — a deleteDatabase against an open handle
 *     is "blocked", and blocked must never be mistaken for done.
 * `tests/mediaPlane.test.ts` fails when a `openDB("…")` literal under src/ is
 * not listed. Phase 7: plugins append their own databases with
 * `registerAppDatabase(name, close?)` — a reset then covers them too.
 */
export const APP_DATABASES = [
  "broll-canvas", // canvases, workspace index, the shared blob store ("posters")
  "broll-projects",
  "broll-docs",
  "broll-library",
  "broll-prompts",
  "broll-gallery", // legacy; deleted by the library migration, listed so a reset never leaves it behind
  "broll-kernel", // Phase 5: the probe cache (and later kernel stores)
  "broll-studio", // Phase 9: Studio sequences (project-scoped by field)
] as const;
export type AppDatabase = (typeof APP_DATABASES)[number];

const closers = new Map<string, () => Promise<void>>();
const pluginDatabases = new Set<string>();

/** An opener that memoizes its connection registers how to close it (idempotent per name). */
export function registerDbCloser(name: AppDatabase | string, close: () => Promise<void>): void {
  closers.set(name, close);
}

/** A plugin-owned database joins the reset list (Phase 7); pass its closer when the connection is memoized. */
export function registerAppDatabase(name: string, close?: () => Promise<void>): () => void {
  pluginDatabases.add(name);
  if (close) closers.set(name, close);
  return () => {
    pluginDatabases.delete(name);
    closers.delete(name);
  };
}

/** Every database a reset deletes: the core list plus the plugin-owned ones. */
export function allDatabases(): string[] {
  return [...APP_DATABASES, ...pluginDatabases];
}

/** Close every registered connection (a reset calls this BEFORE deleteDatabase). Never throws. */
export async function closeAllDatabases(): Promise<void> {
  await Promise.allSettled([...closers.values()].map((c) => c()));
}

/** Tests / diagnostics: which names have a closer registered. */
export function registeredDbClosers(): string[] {
  return [...closers.keys()];
}

/**
 * The factory reset: close every registered connection, then delete every
 * database. A delete that IndexedDB reports as "blocked" (some handle is still
 * open) is returned as such — the old reset treated blocked as success and
 * reloaded over intact data.
 */
export async function deleteAllDatabases(): Promise<{ deleted: string[]; blocked: string[]; failed: string[] }> {
  await closeAllDatabases();
  const out = { deleted: [] as string[], blocked: [] as string[], failed: [] as string[] };
  await Promise.all(
    allDatabases().map(
      (name) =>
        new Promise<void>((resolve) => {
          const rq = indexedDB.deleteDatabase(name);
          let settled = false; // blocked may be followed by success once the handle closes — a name is reported ONCE
          const settle = (bucket: string[]) => {
            if (settled) return;
            settled = true;
            bucket.push(name);
            resolve();
          };
          rq.onsuccess = () => settle(out.deleted);
          rq.onerror = () => settle(out.failed);
          rq.onblocked = () => settle(out.blocked);
        }),
    ),
  );
  return out;
}
