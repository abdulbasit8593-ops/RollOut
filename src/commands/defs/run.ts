/**
 * Runs — stop work the kernel is tracking (Phase 4). A cancel is a calm state,
 * not a failure: the queue drops a waiting job or aborts a running one, the
 * card turns "cancelled" with no error text, nothing is snapshotted, and the
 * terminal narrates at info. FlowPilot may still finish a job server-side; we
 * only stop listening (the honesty line in the terminal says so).
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { runRegistry } from "../../kernel/runs/runRegistry";
import { reg } from "../define";

const CancelResultSchema = z
  .object({
    cancelled: z.number().describe("how many runs were asked to stop"),
    runIds: z.array(z.string()).describe("their run ids"),
  })
  .describe("what was cancelled");

export function registerRunCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "run.cancel",
      title: "Cancel run",
      description:
        "Stop one queued or running job: by runId (Processes tab, getRuns) or by nodeId (a result card — its newest active run; answers cancelled: 0 when the card already finished). The card turns cancelled (calm, not an error); FlowPilot may still finish server-side.",
      params: z
        .object({
          runId: z.string().optional().describe("run id (from run.* events or the Processes tab)"),
          nodeId: z.string().optional().describe("result card id — cancels its newest active run"),
        })
        .refine((p) => Boolean(p.runId) !== Boolean(p.nodeId), { message: "give exactly one of runId or nodeId" }),
      result: CancelResultSchema,
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    ({ runId, nodeId }) => {
      if (runId) {
        if (!runRegistry.cancelRun(runId)) {
          throw new KernelError("NOT_FOUND", `No cancellable active run "${runId}".`, "It may have finished, or it is an ingest probe (probes cannot be cancelled).");
        }
        return { cancelled: 1, runIds: [runId] };
      }
      // a card whose run just finished is a harmless race (the ✕ was clicked as the job settled) — not an error
      const hit = runRegistry.cancelByNode(nodeId!);
      return hit ? { cancelled: 1, runIds: [hit.runId] } : { cancelled: 0, runIds: [] };
    },
  );

  reg(
    bus,
    {
      name: "run.cancelAll",
      title: "Cancel all runs",
      description: "Stop every queued or running generation at once (ingest probes are not cancellable and are left alone). Returns the run ids asked to stop.",
      params: z.object({}),
      result: CancelResultSchema,
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    () => {
      const runIds = runRegistry.getRuns().active.filter((r) => r.cancellable).map((r) => r.runId);
      const cancelled = runRegistry.cancelAll();
      return { cancelled, runIds };
    },
  );
}
