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

/** Load (once per project) the persisted tail. `force` reloads. */
export async function loadHistoryTail(projectId: string | undefined, force = false): Promise<void> {
  if (!projectId) return;
  if (!force && state.projectId === projectId && state.loaded) return; // a canvas switch, not a project entry
  state = { projectId, rows: [], loaded: false };
  notify();
  try {
    const rows = await (await hist()).tailRuns(projectId, LOAD_LIMIT);
    if (state.projectId !== projectId) return; // another project entered while loading
    state = { projectId, rows, loaded: true };
  } catch {
    state = { projectId, rows: [], loaded: true }; // history down ≠ Processes down
  }
  notify();
}

/** A run just finished live — keep the loaded tail current without re-reading IDB. */
export function appendFinished(run: StoredRun): void {
  if (!state.loaded || !state.projectId || run.projectId !== state.projectId) return;
  state = { ...state, rows: [run, ...state.rows.filter((r) => r.runId !== run.runId)] };
  notify();
}

/** run.show targets a run beyond the tail: fetch and surface it at the top. */
export async function ensureRunVisible(runId: string): Promise<boolean> {
  if (state.rows.some((r) => r.runId === runId)) return true;
  try {
    const hit = await (await hist()).getRunById(runId);
    if (!hit) return false;
    state = { ...state, rows: [hit, ...state.rows] };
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
