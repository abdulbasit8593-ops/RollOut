/**
 * A plan request's number (its KEY): `plan:<plan>:<slot>:<part>:<run>:<first take>` — the provider's idempotency key
 * and the ledger's request number of every request plan.generate and plan.repair send. `planKey` writes it,
 * `parsePlanKey` reads it (resume.ts), and `slotsInDoubt` finds the slots of a part whose paid request has no known
 * ending: the ledger keeps its intent and no outcome (`spend.unfinished` — the app closed, the connection broke or the
 * wait timed out after the request may have left; a request this session is still running is not listed).
 *
 * A request in doubt blocks a re-send (`inDoubtError`): an agent's plan.repair, and an agent's plan.generate of that
 * part of that slot, answer NOT_READY until a person resolved the request in the Activity tab (spend.resolve) — the
 * provider may have made, and charged for, what was asked. A person is not blocked: they see the request there.
 */
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import type { PartKind } from "../../kernel/protocol/harness";

export const PLAN_KEY_PREFIX = "plan:";

/** the request number of one slot's request: the plan, the slot, the part, the run and its first take */
export const planKey = (planId: string, slotId: string, part: PartKind, runId: string, firstN: number): string => `${PLAN_KEY_PREFIX}${planId}:${slotId}:${part}:${runId}:${firstN}`;

/** the parts of a plan request key (the slot id may hold a colon; the plan id may not, unless `planId` names it) */
export function parsePlanKey(key: string, planId?: string): { planId: string; slotId: string; part: string; runId: string; firstN: number } | null {
  if (!key.startsWith(PLAN_KEY_PREFIX)) return null;
  const rest = key.slice(PLAN_KEY_PREFIX.length).split(":");
  if (rest.length < 5) return null;
  const firstN = Number(rest.pop());
  const runId = rest.pop()!;
  const part = rest.pop()!;
  let plan: string;
  if (planId && rest.join(":").startsWith(`${planId}:`)) {
    plan = planId;
    rest.splice(0, planId.split(":").length);
  } else plan = rest.shift()!;
  const slotId = rest.join(":");
  if (!plan || !slotId || !runId || !Number.isInteger(firstN)) return null;
  return { planId: plan, slotId, part, runId, firstN };
}

const UNFINISHED = "spend.unfinished";

/**
 * The slots of a plan whose request for `part` has no known ending (spend.unfinished, every page). Without the spend
 * commands, or when the read fails (a warning in the Terminal), it answers none: the read cannot tell.
 */
export async function slotsInDoubt(ctx: Pick<PluginContext, "commands" | "log">, planId: string, part: PartKind): Promise<Set<string>> {
  const out = new Set<string>();
  if (!ctx.commands.has(UNFINISHED)) return out;
  for (let offset = 0; ; ) {
    const r = await ctx.commands.dispatch(UNFINISHED, { offset, limit: 500 });
    if (!r.ok) {
      ctx.log.warn(`plan ${planId}: the unfinished paid requests could not be read, so none blocks this request`, r.error.message);
      return out;
    }
    const page = r.value as { items?: { requestKey?: unknown }[]; next?: { offset: number } | null } | undefined;
    for (const it of page?.items ?? []) {
      const k = typeof it.requestKey === "string" ? parsePlanKey(it.requestKey, planId) : null;
      if (k && k.planId === planId && k.part === part) out.add(k.slotId);
    }
    if (!page?.next) return out;
    offset = page.next.offset;
  }
}

/** "Slot B-001 has a paid request whose ending is not known; a person must resolve it in Activity first." */
export const inDoubtMessage = (slotIds: readonly string[]): string =>
  `Slot${slotIds.length === 1 ? "" : "s"} ${slotIds.join(", ")} ${slotIds.length === 1 ? "has a paid request" : "have paid requests"} whose ending is not known; a person must resolve ${slotIds.length === 1 ? "it" : "them"} in Activity first.`;

/** NOT_READY for an agent's re-send while a request of that part is in doubt */
export function inDoubtError(slotIds: readonly string[], part: PartKind): KernelError {
  return new KernelError("NOT_READY", inDoubtMessage(slotIds), `The last ${part} request of ${slotIds.join(", ")} may have been made, and paid for, at the provider; spend.unfinished lists it.`, {
    meaning: "Sending again could pay twice for the same work: the app does not know how the last request ended.",
    next: "Leave this part of the slot until a person has resolved the request in the Activity tab (spend.resolve); work on another slot meanwhile.",
  });
}
