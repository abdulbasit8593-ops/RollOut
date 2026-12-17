/**
 * Slot claims (FR-AGT-08): an agent says "I am working on these slots", so two
 * agents never work on the same one. A claim belongs to an agent SESSION (one
 * MCP connection, `cctx.agent.session`), lives IN MEMORY only (a session fact,
 * like live slots) and ends by itself after its time to live (default 600 s);
 * the session may release it sooner, and claiming again extends it.
 *
 * `checkClaims(planId, slotIds, caller)` is the one refusal: work on a slot that
 * ANOTHER session claimed — `plan.generate`, `plan.repair`, and `plan.patch` /
 * `plan.propose` changing it — answers BUSY "Claimed by another agent until
 * <time>.". A person is never blocked, and neither is the app itself (a plugin
 * or the system dispatching on nobody's behalf). An agent call with no session
 * id (source "agent", no session) is no person: it is "another agent" to every
 * claim, and it cannot claim.
 *
 * The commands: `plan.claim`, `plan.release`, `plan.claims` (registered here).
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import type { AgentCall } from "../../kernel/protocol/agentRoles";
import { KernelError } from "../../kernel/protocol/errors";
import { pageOf, pageSchema, type Plan } from "../../kernel/protocol/harness";
import { openProjectOf, planOf } from "./planOf";
import type { PlanRepo } from "./repo";

export const CLAIM_TTL_SEC = 600;
export const CLAIM_TTL_MAX_SEC = 3600;

interface Claim {
  session: string;
  until: number;
}

/** planId → slotId → the claim on it (an expired one is dropped when it is next read) */
const claims = new Map<string, Map<string, Claim>>();

let clock: () => number = () => Date.now();

/** the live claim on a slot, or undefined (an expired one is forgotten here) */
function liveClaim(planId: string, slotId: string, now: number): Claim | undefined {
  const byPlan = claims.get(planId);
  const c = byPlan?.get(slotId);
  if (!c) return undefined;
  if (c.until > now) return c;
  byPlan!.delete(slotId);
  if (byPlan!.size === 0) claims.delete(planId);
  return undefined;
}

/** "Claimed by another agent until <time>." — the time as an ISO stamp */
export const claimedMessage = (until: number): string => `Claimed by another agent until ${new Date(until).toISOString()}.`;

/** who asks, as a claim sees it: the command's source and, for an agent, its session */
export interface ClaimCaller {
  source: string;
  agent?: AgentCall | undefined;
}

/**
 * The session a claim is held against: null = a person or the app (no claim blocks them); "" = an agent call with no
 * session id (another agent to every claim; it cannot hold one); else the agent's session.
 */
function claimantOf(caller: ClaimCaller): string | null {
  if (caller.agent) return caller.agent.session ?? "";
  return caller.source === "agent" ? "" : null;
}

/** BUSY when one of the slots is claimed by another session than the caller's; a person or the app is never blocked */
export function checkClaims(planId: string, slotIds: readonly string[], caller: ClaimCaller): void {
  const me = claimantOf(caller);
  if (me === null) return;
  const now = clock();
  for (const slotId of slotIds) {
    const c = liveClaim(planId, slotId, now);
    if (c && c.session !== me) {
      throw new KernelError("BUSY", claimedMessage(c.until), `Slot ${slotId} is another agent's until then. plan.claims shows the claims; work on another slot, or wait.`, {
        meaning: "Another agent is working on this slot.",
        next: "Work on another slot (plan.claims lists the claimed ones), or ask again after the time it names.",
      });
    }
  }
}

/** the slots of a plan another session holds now (the caller's own are not in it); empty for a person or the app, whom no claim blocks */
export function claimedByOthers(planId: string, caller: ClaimCaller): Set<string> {
  const out = new Set<string>();
  const me = claimantOf(caller);
  if (me === null) return out;
  const now = clock();
  for (const slotId of [...(claims.get(planId)?.keys() ?? [])]) {
    const c = liveClaim(planId, slotId, now);
    if (c && c.session !== me) out.add(slotId);
  }
  return out;
}

/** tests: forget every claim; `now` sets the clock (undefined = the real one) */
export function resetClaims(now?: () => number): void {
  claims.clear();
  clock = now ?? (() => Date.now());
}

const ClaimRowSchema = z.object({
  slotId: z.string().describe("the claimed slot"),
  until: z.number().describe("when the claim ends by itself (ms since 1970)"),
  mine: z.boolean().describe("true = this connection holds it"),
});

export function registerClaimCommands(ctx: PluginContext, repo: PlanRepo): () => void {
  type Cctx = { source: string; agent?: AgentCall; ctx?: { projectId?: string } };
  const planHere = (planId: string, cctx: Cctx): Promise<Plan> => planOf(repo, planId, openProjectOf(ctx, cctx));
  const knownSlots = (plan: Plan, slotIds: readonly string[]): void => {
    const missing = slotIds.filter((id) => !plan.slots.some((s) => s.id === id));
    if (missing.length) throw new KernelError("NOT_FOUND", `No slot ${missing.join(", ")} in plan "${plan.id}".`, "plan.get shows the plan's slots.");
  };
  /** the caller's session, or the refusal: only an agent connection with a session id holds claims */
  const sessionOf = (cctx: Cctx): string => {
    const me = claimantOf(cctx);
    if (me === null) throw new KernelError("REJECTED", "Only an agent's connection claims slots; a person is never blocked by a claim.", "Claims keep two agents off the same slot.");
    if (me === "") {
      throw new KernelError("BAD_PARAMS", "This connection has no session id, so it cannot hold a claim.", "Connect through the agent gateway's MCP door (each connection gets a session id).");
    }
    return me;
  };

  ctx.commands.register(
    {
      name: "plan.claim",
      risk: "change",
      title: "Claim slots",
      description:
        "Say this connection is working on these slots of a plan, so another agent's plan.generate, plan.repair or plan.patch on them is refused (BUSY) until the claim ends. A claim lives in memory for ttlSec (default 600 s, claiming again extends it) or until plan.release. All or nothing: a slot another agent holds refuses the whole call with BUSY. A person is never blocked by a claim.",
      params: z.object({
        planId: z.string().min(1).describe("the plan id (plan.list)"),
        slotIds: z.array(z.string().min(1)).min(1).describe("the slots to claim (plan.get lists them)"),
        ttlSec: z.number().int().min(10).max(CLAIM_TTL_MAX_SEC).default(CLAIM_TTL_SEC).describe("how long the claim lasts, in seconds (default 600, at most 3600)"),
      }),
      result: z.object({ slotIds: z.array(z.string()).describe("the slots this connection now holds"), until: z.number().describe("when the claims end by themselves (ms since 1970)") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ planId, slotIds, ttlSec }, cctx) => {
      const session = sessionOf(cctx);
      const plan = await planHere(planId, cctx);
      const ids = [...new Set(slotIds)];
      knownSlots(plan, ids);
      checkClaims(planId, ids, cctx); // all or nothing
      const until = clock() + ttlSec * 1000;
      const byPlan = claims.get(planId) ?? new Map<string, Claim>();
      for (const id of ids) byPlan.set(id, { session, until });
      claims.set(planId, byPlan);
      return { slotIds: ids, until };
    },
  );

  ctx.commands.register(
    {
      name: "plan.release",
      risk: "change",
      title: "Release claimed slots",
      description: "End this connection's claims on a plan's slots (all of them without slotIds). Another agent's claim is left alone; a person may release any claim.",
      params: z.object({
        planId: z.string().min(1).describe("the plan id (plan.list)"),
        slotIds: z.array(z.string().min(1)).min(1).optional().describe("only these slots; default every slot this connection claimed on the plan"),
      }),
      result: z.object({ released: z.array(z.string()).describe("the slots whose claim ended") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ planId, slotIds }, cctx) => {
      await planHere(planId, cctx);
      const byPlan = claims.get(planId);
      const released: string[] = [];
      const now = clock();
      const me = claimantOf(cctx);
      for (const id of slotIds ?? [...(byPlan?.keys() ?? [])]) {
        const c = liveClaim(planId, id, now);
        if (!c) continue;
        if (me !== null && c.session !== me) continue; // an agent ends only its own (one with no session, none)
        claims.get(planId)?.delete(id);
        released.push(id);
      }
      if (claims.get(planId)?.size === 0) claims.delete(planId);
      return { released };
    },
  );

  ctx.commands.register(
    {
      name: "plan.claims",
      title: "List claimed slots",
      description: "The live claims on a plan's slots, as one page: which slot, until when, and whether this connection holds it. A claim another agent holds refuses this connection's work on that slot (BUSY).",
      params: z.object({ planId: z.string().min(1).describe("the plan id (plan.list)") }),
      result: pageSchema(ClaimRowSchema).describe("every live claim, in slot order, in ONE page (a plan has few slots)"),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
      risk: "read",
    },
    async ({ planId }, cctx) => {
      const plan = await planHere(planId, cctx);
      const now = clock();
      const me = claimantOf(cctx);
      const order = new Map(plan.slots.map((s) => [s.id, s.order]));
      const items = [...(claims.get(planId)?.keys() ?? [])]
        .flatMap((slotId) => {
          const c = liveClaim(planId, slotId, now);
          return c ? [{ slotId, until: c.until, mine: !!me && c.session === me }] : [];
        })
        .sort((a, b) => (order.get(a.slotId) ?? 0) - (order.get(b.slotId) ?? 0) || a.slotId.localeCompare(b.slotId));
      return pageOf(items, 0, Math.max(1, items.length), Math.max(1, items.length));
    },
  );

  return () => claims.clear();
}
