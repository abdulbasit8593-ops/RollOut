/**
 * worker.* (Phase 11): the OS-worker surface. One command — killing a worker
 * process. It is a RESTART button, not a funeral: the supervisor revives the
 * worker with the strike counter reset (three CRASHES give up; a human kill
 * never counts against it). The platform module is imported lazily so
 * registering core commands never touches Tauri (browser + tests).
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { isTauri } from "../../platform/platform";
import { reg } from "../define";

export function registerWorkerCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "worker.kill",
      risk: "change",
      title: "Kill worker",
      description:
        "Terminate an OS worker process (the Activity Workers section's Kill). The supervisor restarts it fresh — the crash strike counter resets, a kill is a restart button. Desktop only.",
      params: z.object({ workerId: z.string().describe('worker id from the Activity Workers section ("media-worker", "python-worker")') }),
      result: z.object({ killed: z.boolean().describe("true — the terminate signal was sent") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async ({ workerId }) => {
      if (!isTauri) {
        throw new KernelError("NOT_AVAILABLE", "Workers need the desktop app.", "The browser build runs no OS workers — hashing happens in the page.");
      }
      const { killWorker } = await import("../../platform/workerBridge");
      try {
        await killWorker(workerId);
      } catch (e) {
        throw new KernelError("NOT_FOUND", `Could not kill "${workerId}": ${e instanceof Error ? e.message : String(e)}`, "get_worker_info / the Workers section lists what runs.");
      }
      return { killed: true };
    },
  );
}
