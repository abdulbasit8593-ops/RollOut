/**
 * Phase 12: the Processes tab's durable-history feed. A tiny module store (the
 * useRuns pattern) holding the persisted run tail for the OPEN project —
 * loaded on canvas.opened (deduped by projectId: canvas switches within a
 * project fire it too), fed live by run.finished, and able to surface one
 * specific run for run.show even when it sits beyond the loaded tail.
 */
import type { StoredRun } from "../../kernel/services/history";

const LOAD_LIMIT = 200;

interface TailState {
  projectId: string | null;
  rows: StoredRun[];
  loaded: boolean;
}

let state: TailState = { projectId: null, rows: [], loaded: false };
let version = 0;
const listeners = new Set<() => void>();

function notify(): void {
  version++;
  for (const l of listeners) l();
}

export function subscribeHistoryTail(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function historyTailVersion(): number {
  return version;
}

export function historyTail(): TailState {
  return state;
}

// lazy: the wiring opens IndexedDB — only when a project actually enters
const hist = async () => (await import("../../state/historyWiring")).history;

/** Runs that finish WHILE the tail is loading would vanish (the load snapshot
 *  predates them, appendFinished bailed) — buffer and merge them (review round). */
let pendingLive: StoredRun[] = [];

/** Load (once per project) the persisted tail. `force` reloads. */
export async function loadHistoryTail(projectId: string | undefined, force = false): Promise<void> {
  if (!projectId) return;
  if (!force && state.projectId === projectId && state.loaded) return; // a canvas switch, not a project entry
  state = { projectId, rows: [], loaded: false };
  pendingLive = [];
  notify();
  let rows: StoredRun[] = [];
  try {
    rows = await (await hist()).tailRuns(projectId, LOAD_LIMIT);
  } catch {
    /* history down ≠ Processes down */
  }
  if (state.projectId !== projectId) return; // another project entered while loading
  const live = pendingLive.filter((r) => r.projectId === projectId);
  pendingLive = [];
  const seen = new Set(live.map((r) => r.runId));
  state = { projectId, rows: [...live, ...rows.filter((r) => !seen.has(r.runId))], loaded: true };
  notify();
}

/** A run just finished live — keep the loaded tail current without re-reading IDB. */
export function appendFinished(run: StoredRun): void {
  if (!state.projectId || run.projectId !== state.projectId) return;
  if (!state.loaded) {
    pendingLive.push(run);
    return;
  }
  state = { ...state, rows: [run, ...state.rows.filter((r) => r.runId !== run.runId)] };
  notify();
}

/** run.show targets a run beyond the tail: fetch and surface it at the top —
 *  but never a FOREIGN project's run inside this project's history. */
export async function ensureRunVisible(runId: string): Promise<boolean> {
  if (state.rows.some((r) => r.runId === runId)) return true;
  try {
    const hit = await (await hist()).getRunById(runId);
    if (!hit || !state.projectId || hit.projectId !== state.projectId) return false;
    state = { ...state, rows: [hit, ...state.rows.filter((r) => r.runId !== hit.runId)] };
    notify();
    return true;
  } catch {
    return false;
  }
}

/** Tests / project leave. */
export function resetHistoryTail(): void {
  state = { projectId: null, rows: [], loaded: false };
  notify();
}
