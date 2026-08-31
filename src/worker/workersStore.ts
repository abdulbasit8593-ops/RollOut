/**
 * Phase 11: the Processes Workers section's feed — a tiny module store (the
 * historyTail pattern) holding the process table: one row per worker, patched
 * by supervisor events and 1 Hz metrics, seeded from get_worker_info at boot
 * (events fired before the webview listened are not lost that way).
 */
import type { SupervisorEvent, WorkerMetrics } from "../kernel/protocol/worker";
import type { WorkerInfo } from "../platform/workerBridge";

export interface WorkerRow {
  workerId: string;
  pid: number;
  state: string; // starting | running | unresponsive | crashed | dead | unavailable
  restarts: number;
  kinds: string[];
  version: string;
  uptimeMs: number;
  cpu?: number;
  rssBytes?: number;
}

let rows = new Map<string, WorkerRow>();
let disabled = false;
let version = 0;
const listeners = new Set<() => void>();

function notify(): void {
  version++;
  for (const l of listeners) l();
}

export function subscribeWorkers(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function workersVersion(): number {
  return version;
}

export function workerRows(): WorkerRow[] {
  return [...rows.values()];
}

export function workersDisabled(): boolean {
  return disabled;
}

function patch(workerId: string, f: (r: WorkerRow) => void): void {
  const r = rows.get(workerId) ?? { workerId, pid: 0, state: "starting", restarts: 0, kinds: [], version: "", uptimeMs: 0 };
  f(r);
  rows.set(workerId, r);
  notify();
}

export function seedWorkers(info: WorkerInfo): void {
  disabled = !info.running;
  rows = new Map(info.workers.map((w) => [w.workerId, { ...w }]));
  notify();
}

export function applyWorkerEvent(evt: SupervisorEvent): void {
  switch (evt.type) {
    case "spawned":
      patch(evt.workerId, (r) => {
        r.pid = evt.pid;
        r.state = "running";
        r.restarts = evt.restarts;
        r.uptimeMs = 0;
      });
      break;
    case "hello":
      patch(evt.workerId, (r) => {
        r.pid = evt.pid;
        r.state = "running";
        r.kinds = evt.kinds;
        r.version = evt.version;
      });
      break;
    case "unresponsive":
      patch(evt.workerId, (r) => {
        r.state = "unresponsive";
      });
      break;
    case "responsive":
      patch(evt.workerId, (r) => {
        r.state = "running";
      });
      break;
    case "crashed":
      patch(evt.workerId, (r) => {
        r.state = evt.willRestart ? "crashed" : "dead";
        r.restarts = evt.restarts;
      });
      break;
    case "dead":
      patch(evt.workerId, (r) => {
        r.state = "dead";
      });
      break;
    case "unavailable":
      disabled = true;
      notify();
      break;
    default:
      break; // result/progress/log never touch the table
  }
}

export function applyWorkerMetrics(m: WorkerMetrics): void {
  patch(m.workerId, (r) => {
    r.cpu = m.cpu;
    r.rssBytes = m.rssBytes;
    r.uptimeMs = m.uptimeMs;
    if (r.pid === 0) r.pid = m.pid;
  });
}

/** Tests. */
export function resetWorkers(): void {
  rows = new Map();
  disabled = false;
  notify();
}
