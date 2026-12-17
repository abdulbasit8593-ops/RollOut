/**
 * spend.* — the person's side of the spend gate (core change 3 of the harness). A command labelled `risk: "spend"`
 * runs only inside an amount a person approved: `spend.approve` is that approval (a budget for the open project, or
 * for one plan of it, in credits or usd), `spend.list` shows what is approved, used, held and left, `spend.revoke`
 * takes one back. Approving and revoking are a person's decisions: agents, plugins and recipes run by them are refused.
 * The book itself is the bus's (`bus.spend`, src/kernel/spend/spendBook.ts) — in memory, for this session.
 *
 * The LEDGER (src/kernel/spend/ledger.ts, the book's `ledger`) is the record that survives a restart (FR-PAY-04/05):
 * `spend.ledger` reads it, `spend.unfinished` lists the paid requests whose ending nobody knows, `spend.resolve` asks
 * the provider about one (a person's click — it never pays again), `spend.reconcile` compares a provider's balance
 * with what the ledger says it was paid, only when the account is this app's alone.
 */
import { z } from "zod";
import type { CommandBus, CommandCtx } from "../../kernel/commands/bus";
import { PRICE_UNITS, type PriceUnit } from "../../kernel/protocol/commands";
import { KernelError } from "../../kernel/protocol/errors";
import { pageOf, pageSchema } from "../../kernel/protocol/harness";
import { settingsService } from "../../kernel/services/settings";
import { isSoleAccount, LedgerLineSchema, LEDGER_OUTCOMES, outcomeOf, paidSince, SOLE_ACCOUNTS_KEY, unfinishedOf } from "../../kernel/spend/ledger";
import { formatPrice } from "../../kernel/spend/spendBook";
import { getGenerationProvider } from "../../plugins/gen-kit/registry";
import { isRequestInFlight, resolveRequest, resolveWayOf, RESOLVE_WAY_WORDS, type ResolveWay } from "../../plugins/gen-kit/provider";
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

/** a click or a key: a person in the app (anything else — an agent, a plugin, a recipe — is not) */
const isPerson = (cctx: CommandCtx): boolean => cctx.source === "ui" || cctx.source === "keyboard";

const ApprovalSchema = z.object({
  id: z.string().describe("the approval's id (spend.revoke takes it)"),
  projectId: z.string().nullable().describe("the project it is for"),
  planId: z.string().optional().describe("set = only that plan's paid commands may draw on it"),
  amount: z.number().describe("approved, in unit"),
  unit: z.enum(PRICE_UNITS).describe("what it is counted in: credits or usd — only a paid command priced in the same unit draws on it"),
  used: z.number().describe("spent by paid commands that finished"),
  held: z.number().describe("reserved by paid commands still running"),
  remaining: z.number().describe("still free to spend (0 once revoked)"),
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
        "Approve an amount that paid commands (gen.run, a quality download, an agent's work) may spend in the open project — or only for one plan of it — in credits (the default) or US dollars (unit: usd); a paid command draws only on approvals of its quote's unit. A paid command draws on it instead of asking again; spend.list shows what is left. Approvals last this session (the ledger keeps the line). Only a person can approve, in the app.",
      params: z.object({
        amount: z.number().positive().describe("how much paid commands may spend from this approval, in unit"),
        unit: z.enum(PRICE_UNITS).default("credits").describe("credits (default: a provider's own credits) or usd (US dollars) — a paid command priced in the other unit cannot draw on it"),
        planId: z.string().min(1).optional().describe("only this plan's paid commands may spend it; absent = any paid command in the open project"),
        note: z.string().max(500).optional().describe("why, in the person's words (shown in spend.list)"),
      }),
      result: z.object({ approvalId: z.string().describe("the new approval's id (spend.revoke takes it)") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: false,
    },
    ({ amount, unit, planId, note }, cctx) => {
      requirePerson(cctx, "approve spending");
      const projectId = cctx.ctx.projectId ?? null;
      const a = bus.spend.approve({ projectId, ...(planId ? { planId } : {}), amount, unit, note: note?.trim() || "approved in the app" });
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
      params: z.object({
        planId: z.string().min(1).optional().describe("only what this plan can draw on; absent = every approval of the project"),
        unit: z.enum(PRICE_UNITS).optional().describe("whose totals: credits (default) or usd; the approvals of both units are listed either way"),
      }),
      result: z.object({
        approvals: z.array(ApprovalSchema).describe("oldest first, every unit"),
        unit: z.enum(PRICE_UNITS).describe("the unit of the totals below"),
        approved: z.number().describe("approved in total in that unit (revoked approvals included)"),
        used: z.number().describe("spent"),
        held: z.number().describe("reserved by paid commands still running"),
        remaining: z.number().describe("what a paid command priced in that unit can still draw on"),
      }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    ({ planId, unit = "credits" }, cctx) => {
      const projectId = cctx.ctx.projectId ?? null;
      const approvals = bus.spend.list(projectId, planId).map((a) => ({ ...a, remaining: a.revokedAt !== undefined ? 0 : Math.max(0, a.amount - a.used - a.held) }));
      return { approvals, unit, ...bus.spend.totals(projectId, planId, unit) };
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

  /* ------------------------------ the ledger ------------------------------ */

  reg(
    bus,
    {
      name: "spend.ledger",
      title: "Spending ledger",
      description:
        "The money ledger, newest first: every approval and revoke, every hold, settle and release of a paid command's quote, and every paid request's intent (written BEFORE it left, with its request number and the whole request), sent (the provider's job id) and outcome. Lines are only ever added — none is changed or removed — and they survive a restart. An agent reads only the open project's lines (no project open = an empty page): an intent carries the whole request, prompts included. A person sees every project's lines when none is open, or with allProjects. planId keeps one plan's. A page: total, returned, next.",
      params: z.object({
        planId: z.string().min(1).optional().describe("only this plan's lines"),
        allProjects: z.boolean().optional().describe("every project's lines, not only the open project's — a person's read only (an agent gets REJECTED)"),
        offset: z.number().int().min(0).optional().describe("skip this many lines (newest first)"),
        limit: z.number().int().min(1).max(500).optional().describe("at most this many lines (default 50)"),
      }),
      result: pageSchema(LedgerLineSchema),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read",
    },
    async ({ planId, allProjects, offset, limit }, cctx) => {
      const person = isPerson(cctx);
      if (allProjects === true && !person) {
        throw new KernelError("REJECTED", "Only a person can read every project's ledger, in the app.", "Without allProjects an agent reads the open project's lines.");
      }
      const projectId = cctx.ctx.projectId ?? null;
      // an agent never reads another project's lines (an intent holds the whole request: prompts, references, the plan)
      const everyProject = person && (allProjects === true || projectId === null);
      const lines = (await bus.spend.ledger.lines()).filter((l) => (everyProject || (projectId !== null && l.projectId === projectId)) && (!planId || l.planId === planId));
      return pageOf(lines.reverse(), offset ?? 0, limit ?? 50, 500);
    },
  );

  reg(
    bus,
    {
      name: "spend.unfinished",
      title: "Unfinished paid requests",
      description:
        "The paid requests whose ending the app does not know — an intent in the ledger with no outcome: the app closed (or the connection broke, or the wait timed out) after the request may have left. Every project's, oldest first, each with what its provider can do about it (can: lookup = the provider can be asked about the request number; resend = the same request can be sent again with the same number and the provider answers the job it has; cannotTell = the app cannot ask, a person checks the provider and closes it as unknown; providerOff). A request this session is still running is not listed (its run records its own outcome). A person resolves one with spend.resolve (Ask the provider, or I checked — close it). Nothing is ever re-sent by itself. A page: total, returned, next.",
      params: z.object({
        offset: z.number().int().min(0).optional().describe("skip this many (oldest first)"),
        limit: z.number().int().min(1).max(500).optional().describe("at most this many (default 100)"),
      }),
      result: pageSchema(
        z.object({
          requestKey: z.string().describe("the request's own number (spend.resolve takes it)"),
          providerId: z.string().describe("the provider it went to"),
          projectId: z.string().nullable().describe("the project it was for"),
          planId: z.string().optional().describe("the plan it was for, when one"),
          at: z.number().describe("epoch ms the intent was written"),
          amount: z.number().optional().describe("the quote's share of this request, when the price was known"),
          unit: z.enum(PRICE_UNITS).optional().describe("credits or usd"),
          jobId: z.string().nullable().describe("the provider's job id, when the provider took it"),
          what: z.string().describe("what was asked, in the quote's words"),
          can: z.enum(["lookup", "resend", "cannotTell", "providerOff"]).describe("what its provider can do about it"),
          canSay: z.string().describe("the same, in words a person reads"),
        }),
      ),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read",
    },
    async ({ offset, limit }) => {
      const open = unfinishedOf(await bus.spend.ledger.lines()).filter(({ intent }) => !isRequestInFlight(intent.requestKey ?? "")); // still running here = not unfinished
      const items = open.map(({ intent, jobId }) => {
        const can: ResolveWay = resolveWayOf(intent.providerId ?? "");
        return {
          requestKey: intent.requestKey ?? "",
          providerId: intent.providerId ?? "",
          projectId: intent.projectId,
          ...(intent.planId ? { planId: intent.planId } : {}),
          at: intent.at,
          ...(intent.amount !== undefined ? { amount: intent.amount } : {}),
          ...(intent.unit ? { unit: intent.unit } : {}),
          jobId,
          what: intent.note ?? "a paid request",
          can,
          canSay: RESOLVE_WAY_WORDS[can],
        };
      });
      return pageOf(items, offset ?? 0, limit ?? 100, 500);
    },
  );

  reg(
    bus,
    {
      name: "spend.resolve",
      title: "Ask the provider about a paid request",
      description:
        "Find out how an unfinished paid request (spend.unfinished) ended, without paying for it again: the provider is asked about its request number (a job it has is followed to its end with no new send; one it never got is marked failed and nothing is sent again); a provider that answers the same job for the same number gets the SAME request again; any other provider cannot tell, and nothing is sent. The outcome is written in the ledger and a result that comes back is handed to whoever places that kind of request (a plan's takes). Only a person can ask, in the app.",
      params: z.object({ requestKey: z.string().min(1).describe("the unfinished request's number (spend.unfinished)") }),
      result: z.object({
        requestKey: z.string().describe("the request asked about"),
        asked: z.enum(["lookup", "resend", "nothing"]).describe("what the app did: asked the provider about the number, sent the same request again, or nothing"),
        outcome: z.enum(LEDGER_OUTCOMES).describe("how the request ended"),
        recorded: z.boolean().describe("an outcome line was written (false = the answer was not sure: it stays unfinished, ask again later)"),
        submits: z.number().int().describe("how many times the request was sent while asking (0 for a lookup)"),
        placed: z.boolean().describe("a result came back and was placed (takes, cards)"),
        note: z.string().describe("what happened, in words"),
      }),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
      risk: "spend",
      // asking costs nothing new: a provider that answers the same job for the same number never charges twice
      price: () => ({ amount: 0, unit: "credits", items: "asking the provider about a request already sent (nothing new is bought)" }),
    },
    async ({ requestKey }, cctx) => {
      requirePerson(cctx, "ask the provider about a paid request");
      const lines = await bus.spend.ledger.lines();
      const u = unfinishedOf(lines).find((x) => x.intent.requestKey === requestKey);
      if (!u) {
        const ended = outcomeOf(lines, requestKey);
        throw new KernelError(
          "NOT_FOUND",
          ended ? `That request already ended (${ended.outcome}).` : `No paid request "${requestKey}" in the ledger.`,
          "spend.unfinished lists the requests whose ending is not known.",
        );
      }
      const answer = await resolveRequest(u, { ledger: bus.spend.ledger });
      cctx.emit("spend.changed", { projectId: u.intent.projectId });
      return answer;
    },
  );

  /** the last balance read per provider this session: the next reconcile compares against it */
  const readings = new Map<string, { at: number; amount: number; unit: PriceUnit }>();

  reg(
    bus,
    {
      name: "spend.reconcile",
      title: "Compare the ledger with a provider's balance",
      description:
        "Compare what the provider says is left on its account with what the ledger says the app paid it since the last reconcile (the quoted shares of its requests that ended done). It answers cannotCompare unless the provider can tell its balance AND the account is marked as this app's alone (the kernel setting soleAccounts lists the provider's id — another app or a person spending from the same account would make any difference meaningless). The first reading of a session is the starting point (first); later ones answer matches or differs with the numbers. pending counts the provider's unfinished requests, which may still be charged.",
      params: z.object({ providerId: z.string().min(1).describe("the provider's id (spend.unfinished and the Activity tab show it)") }),
      result: z.object({
        providerId: z.string(),
        status: z.enum(["cannotCompare", "first", "matches", "differs"]).describe("cannotCompare (why says why), first (the starting point), matches, differs"),
        why: z.string().optional().describe("why it cannot compare"),
        account: z.string().nullable().describe("the account the provider uses now, as the person knows it"),
        balance: z.object({ amount: z.number(), unit: z.enum(PRICE_UNITS) }).optional().describe("what the provider says is left"),
        since: z.number().optional().describe("epoch ms of the previous reading"),
        previous: z.number().optional().describe("the balance at the previous reading"),
        paid: z.number().optional().describe("what the ledger says was paid to this provider since then, in the balance's unit"),
        expected: z.number().optional().describe("previous minus paid"),
        difference: z.number().optional().describe("balance minus expected: 0 = the ledger explains every change"),
        unpriced: z.number().optional().describe("requests since then whose price was not known (not in paid)"),
        pending: z.number().describe("the provider's unfinished requests (they may still be charged)"),
        note: z.string().describe("the answer in words"),
      }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read",
    },
    async ({ providerId }) => {
      const provider = getGenerationProvider(providerId);
      if (!provider) throw new KernelError("NOT_FOUND", `No provider "${providerId}" is switched on.`, "spend.unfinished and the Activity tab show the providers' ids; a provider's plugin must be on.");
      const account = provider.account?.() ?? null;
      const lines = await bus.spend.ledger.lines();
      const pending = unfinishedOf(lines).filter((u) => u.intent.providerId === providerId).length;
      const cannot = (why: string) => ({ providerId, status: "cannotCompare" as const, why, account, pending, note: `Cannot compare: ${why}` });
      if (!provider.balance) return cannot("this provider cannot tell its balance.");
      if (!soleAccountOn(providerId)) {
        return cannot("the account is not marked as this app's alone (Settings → B-Roll Canvas → Provider accounts only this app spends from); another app or a person may spend from it, so a difference would mean nothing.");
      }
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), BALANCE_TIMEOUT_MS);
      let balance: { amount: number; unit: PriceUnit } | null;
      try {
        balance = await provider.balance(ctrl.signal);
      } finally {
        clearTimeout(timer);
      }
      if (!balance) return cannot("the provider did not say its balance.");
      const prev = readings.get(providerId);
      const now = Date.now();
      readings.set(providerId, { at: now, amount: balance.amount, unit: balance.unit });
      if (!prev || prev.unit !== balance.unit) {
        return { providerId, status: "first" as const, account, balance, pending, note: `${formatPrice(balance.amount, balance.unit)} left — the first reading this session: the next reconcile compares the balance with what the ledger records after now.` };
      }
      const paid = paidSince(lines, providerId, prev.at, balance.unit);
      const expected = prev.amount - paid.amount;
      const difference = balance.amount - expected;
      const matches = Math.abs(difference) < 1e-6;
      return {
        providerId,
        status: matches ? ("matches" as const) : ("differs" as const),
        account,
        balance,
        since: prev.at,
        previous: prev.amount,
        paid: paid.amount,
        expected,
        difference,
        unpriced: paid.unpriced,
        pending,
        note: matches
          ? `The balance (${formatPrice(balance.amount, balance.unit)}) is what the ledger expects: ${formatPrice(paid.amount, balance.unit)} paid in ${paid.requests} request${paid.requests === 1 ? "" : "s"} since the last reading.`
          : `The balance is ${formatPrice(balance.amount, balance.unit)}, the ledger expects ${formatPrice(expected, balance.unit)} (${formatPrice(paid.amount, balance.unit)} paid in ${paid.requests} request${paid.requests === 1 ? "" : "s"} since the last reading)${pending ? `; ${pending} unfinished request${pending === 1 ? "" : "s"} may explain it` : ""}${paid.unpriced ? `; ${paid.unpriced} had no known price` : ""}.`,
      };
    },
  );
}

/** how long spend.reconcile waits for a provider's balance */
const BALANCE_TIMEOUT_MS = 20_000;

/** Is the provider's account marked as this app's alone (the kernel setting soleAccounts)? An unregistered setting reads as no. */
function soleAccountOn(providerId: string): boolean {
  try {
    return isSoleAccount(settingsService.get("kernel", SOLE_ACCOUNTS_KEY), providerId);
  } catch {
    return false;
  }
}
