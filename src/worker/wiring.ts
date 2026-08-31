/**
 * Phase 11: boots the worker bridge (the agent-wiring pattern). Marries the
 * Tauri transport to the kernel client, feeds the Processes workers store,
 * narrates lifecycle to the Terminal (tag `worker` — one error line per crash,
 * the jobQueue contract), emits the ONE hub event `worker.statusChanged`, and
 * seeds initial state from get_worker_info — synthesizing a hello/unavailable
 * through a tee'd transport when the real event fired before we listened.
 * Browser: no-op (I1); the library hashes in the webview as before.
 */
import { eventHub } from "../kernel/events/hub";
import type { SupervisorEvent } from "../kernel/protocol/worker";
import { createWorkerClient, type WorkerClient, type WorkerTransport } from "../kernel/workers/client";
import { term } from "../plugins/terminal/store";
import { isTauri } from "../platform/platform";
import { applyWorkerEvent, applyWorkerMetrics, seedWorkers } from "./workersStore";

let started = false;
let client: WorkerClient | null = null;

/** The library's hashing branch asks here (null = browser / not booted / disabled). */
export function getWorkerClient(): WorkerClient | null {
  return client;
}

function narrate(evt: SupervisorEvent): void {
  switch (evt.type) {
    case "spawned":
      term.info("worker", `${evt.workerId} spawned (pid ${evt.pid}${evt.restarts > 0 ? `, restart ${evt.restarts}` : ""})`);
      break;
    case "hello":
      term.debug("worker", `${evt.workerId} v${evt.version} answers: ${evt.kinds.join(", ")}`);
      break;
    case "unresponsive":
      term.warn("worker", `${evt.workerId} missed 3 heartbeats (${Math.round(evt.missedMs)}ms silent) — flagged, not killed`);
      break;
    case "responsive":
      term.info("worker", `${evt.workerId} heartbeats resumed`);
      break;
    case "crashed":
      // ONE error line per crash, the stderr tail as the detail (the honest why)
      term.error(
        "worker",
        `${evt.workerId} crashed (code ${evt.code ?? "signal"})${evt.willRestart ? ` — restarting (attempt ${evt.restarts})` : " — giving up"}`,
        evt.stderrTail || undefined,
      );
      break;
    case "dead":
      term.error("worker", `${evt.workerId} gave up after 3 crashes — hashing falls back to the app until the next launch`);
      break;
    case "unavailable":
      term.info("worker", `no worker process: ${evt.reason}`);
      break;
    case "log":
      term[evt.level]("worker", evt.text);
      break;
    default:
      break; // result/progress: the client correlates; nothing to say
  }
}

const LIFECYCLE = new Set(["spawned", "hello", "unresponsive", "responsive", "crashed", "dead", "unavailable"]);

/** Tee the transport so seed-time synthetic events reach the client too. */
function teeable(inner: WorkerTransport): { transport: WorkerTransport; inject: (evt: SupervisorEvent) => void } {
  let cb: ((evt: SupervisorEvent) => void) | null = null;
  return {
    transport: {
      onEvent(fn) {
        cb = fn;
        const off = inner.onEvent(fn);
        return () => {
          cb = null;
          off();
        };
      },
      submit: (task) => inner.submit(task),
    },
    inject: (evt) => cb?.(evt),
  };
}

export async function startWorkerBridge(): Promise<void> {
  if (!isTauri || started) return;
  started = true;
  const platform = await import("../platform/workerBridge");
  const { transport, inject } = teeable(platform.createTauriWorkerTransport());
  client = createWorkerClient({ transport });
  client.onStatus((evt) => {
    applyWorkerEvent(evt);
    narrate(evt);
    if (LIFECYCLE.has(evt.type)) {
      const workerId = "workerId" in evt ? evt.workerId : "media-worker";
      eventHub.emit("worker.statusChanged", {
        workerId,
        state: evt.type === "hello" || evt.type === "responsive" ? "running" : evt.type === "spawned" ? "running" : evt.type,
      });
    }
  });
  platform.onWorkerMetrics(applyWorkerMetrics);
  // the seed: events that fired before this listener existed are re-synthesized
  try {
    const info = await platform.getWorkerInfo();
    seedWorkers(info);
    if (!info.running) {
      inject({ type: "unavailable", reason: "the worker supervisor is disabled (BCV_WORKER_DISABLE)" });
    } else {
      const live = info.workers.find((w) => w.state === "running" || w.state === "unresponsive");
      const dead = info.workers.find((w) => w.state === "dead" || w.state === "unavailable");
      if (live) inject({ type: "hello", workerId: live.workerId, kinds: live.kinds, pid: live.pid, version: live.version });
      else if (dead) inject(dead.state === "dead" ? { type: "dead", workerId: dead.workerId } : { type: "unavailable", reason: "no worker binary" });
      // otherwise: still starting — the real hello arrives momentarily
    }
  } catch {
    inject({ type: "unavailable", reason: "could not reach the worker supervisor" });
  }
}
