/**
 * Runs — stop work the kernel is tracking (Phase 4). A cancel is a calm state,
 * not a failure: the queue drops a waiting job or aborts a running one, the
 * card turns "cancelled" with no error text, nothing is snapshotted, and the
 * terminal narrates at info. The provider may still finish a job server-side; we
 * only stop listening (the honesty line in the terminal says so).
 */
import { canvasStore } from "../../state/canvasStore";
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { isTerminal, type RunStatus } from "../../kernel/protocol/status";
import { runRegistry } from "../../kernel/runs/runRegistry";
import { useApp } from "../../state/appStore";
import { reg } from "../define";

// lazy: the history service opens IndexedDB — never at registration time (the plugins.ts svc() precedent)
const hist = async () => (await import("../../state/historyWiring")).history;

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
        "Stop one queued or running job: by runId (Processes tab, getRuns) or by nodeId (any card whose live status the run is — card 3 of a x4 batch reaches the batch's one run; answers cancelled: 0 when the card already finished). The card turns cancelled (calm, not an error); the provider may still finish server-side.",
      params: z
        .object({
          runId: z.string().optional().describe("run id (from run.* events or the Processes tab)"),
          nodeId: z.string().optional().describe("card id — cancels the active run that card belongs to"),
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
      if (hit) return { cancelled: 1, runIds: [hit.runId] };
      // cancelByNode matches every card a run names (nodeIds); a gen batch still names only its first card
      // until gen-kit passes all of them — the others reach the job through the runId stamped on them
      const stamped = (canvasStore.getState().nodes.find((n) => n.id === nodeId)?.data as { runId?: string } | undefined)?.runId;
      return stamped && runRegistry.cancelRun(stamped) ? { cancelled: 1, runIds: [stamped] } : { cancelled: 0, runIds: [] };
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

  reg(
    bus,
    {
      name: "run.show",
      title: "Show run",
      description:
        "Open the Processes tab pointed at one run — live (active/recent) or from the durable history tail (the last 2000 finished runs of this project). Cards carry their runId (the card menu's Show run).",
      params: z.object({ runId: z.string().describe("run id (a card's data.runId, run.* events, get_runs)") }),
      result: z.object({ where: z.enum(["active", "recent", "history"]).describe("where the run was found") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ runId }, cctx) => {
      const live = runRegistry.getRun(runId);
      let where: "active" | "recent" | "history";
      if (live) {
        where = isTerminal(live.status as RunStatus) ? "recent" : "active";
      } else {
        const stored = await (await hist()).getRunById(runId);
        if (!stored) {
          throw new KernelError("NOT_FOUND", `No run "${runId}" in the registry or the history tail.`, "History keeps the last 2000 finished runs per store; older ones have rotated out.");
        }
        where = "history";
      }
      const v = await cctx.dispatch("view.set", { view: "processes" });
      if (!v.ok) throw new KernelError(v.error.code, v.error.message, v.error.detail);
      useApp.getState().setPendingRunReveal(runId);
      return { where };
    },
  );
}
