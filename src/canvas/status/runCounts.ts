/**
 * How many runs are live right now — the StatusBar's "N running" chip. An
 * external store over the run registry, re-counted only on the run
 * lifecycle events (run.created / run.statusChanged / run.finished), never
 * on a clock or a progress tick. It listens to the hub only while a
 * component is subscribed.
 */
import { useSyncExternalStore } from "react";
import { eventHub } from "../../kernel/events/hub";
import { runRegistry } from "../../kernel/runs/runRegistry";

export interface RunCounts {
  running: number;
  queued: number;
}

const ZERO: RunCounts = Object.freeze({ running: 0, queued: 0 });

/** pure: count the active runs by status */
export function countRuns(active: readonly { status: string }[]): RunCounts {
  let running = 0;
  let queued = 0;
  for (const r of active) {
    if (r.status === "running") running++;
    else if (r.status === "queued") queued++;
  }
  return running === 0 && queued === 0 ? ZERO : { running, queued };
}

let current: RunCounts = ZERO;
const listeners = new Set<() => void>();
let offs: (() => void)[] = [];

function recount(): void {
  const next = countRuns(runRegistry.getRuns().active);
  if (next.running === current.running && next.queued === current.queued) return;
  current = next;
  for (const l of [...listeners]) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  if (listeners.size === 1) {
    offs = (["run.created", "run.statusChanged", "run.finished"] as const).map((name) => eventHub.on(name, recount));
    recount();
  }
  return () => {
    listeners.delete(l);
    if (listeners.size === 0) {
      for (const off of offs) off();
      offs = [];
    }
  };
}

const read = (): RunCounts => current;

export function useRunCounts(): RunCounts {
  return useSyncExternalStore(subscribe, read, read);
}
