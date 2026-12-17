/**
 * spend.* — the person's side of the spend gate (core change 3 of the harness). A command labelled `risk: "spend"`
 * runs only inside an amount a person approved: `spend.approve` is that approval (a budget for the open project, or
 * for one plan of it), `spend.list` shows what is approved, used, held and left, `spend.revoke` takes one back.
 * Approving and revoking are a person's decisions: agents, plugins and recipes run by them are refused.
 * The book itself is the bus's (`bus.spend`, src/kernel/spend/spendBook.ts) — in memory, for this session.
 */
import { z } from "zod";
import type { CommandBus, CommandCtx } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { reg } from "../define";

/** Only a person, in the app: a click or a key. */
function requirePerson(cctx: CommandCtx, what: string): void {
  if (cctx.source === "ui" || cctx.source === "keyboard") return;
  throw new KernelError(
    "REJECTED",
    `Only a person can ${what} in the app.`,
    "Spending approvals are a person's decision: an agent, a plugin or a recipe run by one cannot make them. Ask the person to approve an amount (Approve spending), then read spend.list.",
  );
}

const ApprovalSchema = z.object({
  id: z.string().describe("the approval's id (spend.revoke takes it)"),
  projectId: z.string().nullable().describe("the project it is for"),
  planId: z.string().optional().describe("set = only that plan's paid commands may draw on it"),
  amount: z.number().describe("credits approved"),
  used: z.number().describe("credits spent by paid commands that finished"),
  held: z.number().describe("credits reserved by paid commands still running"),
  remaining: z.number().describe("credits still free to spend (0 once revoked)"),
  note: z.string().describe("why, in the approver's words; a click's own approval reads 'approved at the click: …'"),
  at: z.number().describe("epoch ms of the approval"),
  revokedAt: z.number().optional().describe("epoch ms of the revoke, when revoked"),
});

export function registerSpendCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "spend.approve",
      risk: "change",
      title: "Approve spending",
      description:
        "Approve an amount of credits that paid commands (gen.run, a quality download, an agent's work) may spend in the open project — or only for one plan of it. A paid command draws on it instead of asking again; spend.list shows what is left. Approvals last this session. Only a person can approve, in the app.",
      params: z.object({
        amount: z.number().positive().describe("credits paid commands may spend from this approval"),
        planId: z.string().min(1).optional().describe("only this plan's paid commands may spend it; absent = any paid command in the open project"),
        note: z.string().max(500).optional().describe("why, in the person's words (shown in spend.list)"),
      }),
      result: z.object({ approvalId: z.string().describe("the new approval's id (spend.revoke takes it)") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: false,
    },
    ({ amount, planId, note }, cctx) => {
      requirePerson(cctx, "approve spending");
      const projectId = cctx.ctx.projectId ?? null;
      const a = bus.spend.approve({ projectId, ...(planId ? { planId } : {}), amount, note: note?.trim() || "approved in the app" });
      cctx.emit("spend.changed", { projectId });
      return { approvalId: a.id };
    },
  );

  reg(
    bus,
    {
      name: "spend.list",
      title: "Spending approvals",
      description:
        "What a person approved for paid commands in the open project this session, and what is used, held (paid commands still running) and remaining. Pass planId for what that plan can draw on (its own approvals and the project-wide ones). A paid command (risk: spend in commands.list) runs for an agent only when its price fits in what remains.",
      params: z.object({ planId: z.string().min(1).optional().describe("only what this plan can draw on; absent = every approval of the project") }),
      result: z.object({
        approvals: z.array(ApprovalSchema).describe("oldest first"),
        approved: z.number().describe("credits approved in total (revoked approvals included)"),
        used: z.number().describe("credits spent"),
        held: z.number().describe("credits reserved by paid commands still running"),
        remaining: z.number().describe("credits a paid command can still draw on"),
      }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    ({ planId }, cctx) => {
      const projectId = cctx.ctx.projectId ?? null;
      const approvals = bus.spend.list(projectId, planId).map((a) => ({ ...a, remaining: a.revokedAt !== undefined ? 0 : Math.max(0, a.amount - a.used - a.held) }));
      return { approvals, ...bus.spend.totals(projectId, planId) };
    },
  );

  reg(
    bus,
    {
      name: "spend.revoke",
      risk: "change",
      title: "Revoke a spending approval",
      description:
        "Take back an approval of the open project: nothing more can be spent from it. What it already paid for stays recorded (used); a paid command still running finishes on what it held. Only a person can revoke, in the app.",
      params: z.object({ approvalId: z.string().min(1).describe("the approval's id (spend.list)") }),
      result: z.object({ ok: z.literal(true) }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: false,
    },
    ({ approvalId }, cctx) => {
      requirePerson(cctx, "revoke a spending approval");
      const projectId = cctx.ctx.projectId ?? null;
      const a = bus.spend.list(projectId).find((x) => x.id === approvalId);
      if (!a || a.revokedAt !== undefined) {
        throw new KernelError("NOT_FOUND", a ? "That approval is already revoked." : `No approval "${approvalId}" in the open project.`, "spend.list shows this project's approvals.");
      }
      bus.spend.revoke(approvalId);
      cctx.emit("spend.changed", { projectId });
      return { ok: true as const };
    },
  );
}
