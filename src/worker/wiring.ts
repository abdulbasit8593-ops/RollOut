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
      // ONE line per exit, the stderr tail as the detail (the honest why): a Kill from Processes is a restart button, so it
      // reads as a kill at warn level, never as a crash (2026-10-11); the tasks still waiting in the queue go in again after the restart
      if (evt.manual) {
        term.warn("worker", `${evt.workerId} was killed${evt.willRestart ? ` — restarting (attempt ${evt.restarts}); the tasks it had not started wait for it` : " — giving up"}`, evt.stderrTail || undefined);
      } else {
        term.error(
          "worker",
          `${evt.workerId} crashed (code ${evt.code ?? "signal"})${evt.willRestart ? ` — restarting (attempt ${evt.restarts}); the tasks it had not started wait for it` : " — giving up"}`,
          evt.stderrTail || undefined,
        );
      }
      break;
    case "dead":
      term.error("worker", `${evt.workerId} gave up after 3 restarts — hashing falls back to the app until the next launch`);
      break;
    case "unavailable":
      term.info("worker", `${evt.workerId ? `${evt.workerId}: ` : "no worker process: "}${evt.reason}`);
      break;
    case "log":
      (term[evt.level] ?? term.info)("worker", evt.text);
      break;
    default:
      break; // result / started / progress: the client correlates (onStarted, onProgress); nothing to say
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
      // an abort or a timeout must reach the worker (the client calls transport.cancel?.)
      cancel: inner.cancel ? (taskId) => inner.cancel!(taskId) : undefined,
    },
    inject: (evt) => cb?.(evt),
  };
}

/** The hub projection of one supervisor event — MUST agree with what
 *  workersStore records for the same event (the Processes table and any hub
 *  listener must never tell two different stories). Exported for the tests. */
export function hubState(evt: SupervisorEvent): string {
  if (evt.type === "spawned") return "starting"; // kinds/version unknown until hello
  if (evt.type === "hello" || evt.type === "responsive") return "running";
  if (evt.type === "crashed") return evt.willRestart ? "crashed" : "dead";
  return evt.type;
}

export async function startWorkerBridge(): Promise<void> {
  if (!isTauri || started) return;
  started = true;
  try {
    const platform = await import("../platform/workerBridge");
    const { transport, inject } = teeable(platform.createTauriWorkerTransport());
    client = createWorkerClient({ transport });
    client.onStatus((evt) => {
      applyWorkerEvent(evt);
      narrate(evt);
      if (LIFECYCLE.has(evt.type)) {
        const workerId = ("workerId" in evt && evt.workerId) || "media-worker";
        eventHub.emit("worker.statusChanged", { workerId, state: hubState(evt) });
      }
    });
    platform.onWorkerMetrics(applyWorkerMetrics);
    // the seed: events that fired before this listener existed are re-synthesized
    const info = await platform.getWorkerInfo();
    seedWorkers(info);
    if (!info.running) {
      inject({ type: "unavailable", reason: "the worker supervisor is disabled (BCV_WORKER_DISABLE)" });
    } else {
      // a hollow row (spawned, no hello yet) must NOT become a synthetic
      // hello — the client would go available with zero kinds
      // PY-1: one seed per worker ROW (the supervisor runs a table of them)
      for (const w of info.workers) {
        if ((w.state === "running" || w.state === "unresponsive") && w.version !== "") inject({ type: "hello", workerId: w.workerId, kinds: w.kinds, pid: w.pid, version: w.version });
        else if (w.state === "dead") inject({ type: "dead", workerId: w.workerId });
        else if (w.state === "unavailable") inject({ type: "unavailable", workerId: w.workerId, reason: w.reason || "no worker binary — run scripts/build-worker.mjs" });
        // otherwise: still starting — the real hello arrives momentarily
      }
    }
  } catch {
    // the import or transport itself failed — record the honest state directly
    // (there may be no client to inject through)
    const evt = { type: "unavailable", reason: "could not reach the worker supervisor" } as const;
    applyWorkerEvent(evt);
    narrate(evt);
    eventHub.emit("worker.statusChanged", { workerId: "media-worker", state: "unavailable" });
  }
}
