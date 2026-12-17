/**
 * The spend book (core change 3 of the harness): the amounts of credits a person approved for paid work, in memory,
 * for this session. The command bus draws on it before it runs a command labelled `risk: "spend"`:
 *
 *   approve   a person approves an amount for the open project (or for one plan of it)
 *   hold      the bus reserves a run's quoted amount before the handler runs: the plan's own approvals first, then the
 *             project-wide ones (oldest first, split across approvals when one is not enough); null = none covers it
 *   settle    the handler finished: what it held becomes used
 *   release   the handler failed: what it held is free again
 *   revoke    a person takes an approval back: nothing more can be held from it; its record (used, held) stays
 *
 * Every approval and every hold names its UNIT (credits or usd): a hold draws only on approvals of its quote's unit.
 * No store, no event, no clock but the injected one; the bus emits `spend.changed` around it. Every move is also a
 * line in the LEDGER (./ledger.ts — approve / revoke / hold / settle / release, appended and never edited; the writes
 * are queued and never awaited here, so a paid command never waits on IndexedDB).
 * An approval never outlives the session (in memory on purpose: a budget is a decision for today's work, not a
 * standing permission an agent could find next week); the ledger keeps the record of it.
 */
import type { PriceQuote, PriceUnit } from "../protocol/commands";
import { KernelError } from "../protocol/errors";
import { newId } from "../protocol/ids";
import { ledger as appLedger, type Ledger } from "./ledger";

export interface SpendApproval {
  id: string;
  /** the project the approval is for (null = made with no project open; it covers only work with no project open) */
  projectId: string | null;
  /** set = only that plan's paid commands may draw on it */
  planId?: string;
  /** approved, in `unit` */
  amount: number;
  /** what the amounts are counted in: only a quote of the same unit draws on it */
  unit: PriceUnit;
  /** spent by runs that finished */
  used: number;
  /** reserved by runs in flight */
  held: number;
  /** why, in the approver's words ("approved at the click: …" for a click's own approval) */
  note: string;
  /** epoch ms of the approval */
  at: number;
  /** epoch ms of the revoke; a revoked approval has nothing left to hold */
  revokedAt?: number;
}

export interface SpendTotals {
  approved: number;
  used: number;
  held: number;
  /** what can still be held: the live approvals' amount minus used minus held */
  remaining: number;
}

export interface SpendBook {
  /** `unit` defaults to credits */
  approve(a: { projectId: string | null; planId?: string; amount: number; unit?: PriceUnit; note: string }): SpendApproval;
  /** a project's approvals, oldest first: with a planId, the ones that can pay for that plan (its own and the project-wide ones) */
  list(projectId: string | null, planId?: string): SpendApproval[];
  /** true when a live approval was revoked */
  revoke(id: string): boolean;
  /** reserve quote.amount (a number) from the best approval in scope and of the quote's unit: the plan's own first, then the
   *  project-wide ones; null when none covers it. `approvalId` holds from that one approval only (the bus's click path: a
   *  click is an approval of exactly that run). */
  hold(q: PriceQuote, scope: { projectId: string | null; approvalId?: string }): string | null;
  settle(holdId: string): void; // held → used
  release(holdId: string): void; // held → free again
  /** the totals of one unit (default credits) */
  totals(projectId: string | null, planId?: string, unit?: PriceUnit): SpendTotals;
  /** where every move is written (the app's one ledger unless the book was made with another) */
  readonly ledger: Ledger;
}

/** credits are compared with a hair of slack, so 0.1 + 0.2 approved covers 0.3 asked */
const EPS = 1e-9;

interface Hold {
  parts: { approvalId: string; amount: number }[];
  projectId: string | null;
  planId?: string;
  unit: PriceUnit;
  amount: number;
}

export function createSpendBook(deps: { now?: () => number; newId?: () => string; ledger?: Ledger } = {}): SpendBook {
  const now = deps.now ?? (() => Date.now());
  const ledger = deps.ledger ?? appLedger;
  const approvalId = deps.newId ?? (() => newId("spend"));
  const holdId = deps.newId ?? (() => newId("hold"));
  const approvals = new Map<string, SpendApproval>();
  const holds = new Map<string, Hold>();

  const remainingOf = (a: SpendApproval): number => (a.revokedAt !== undefined ? 0 : Math.max(0, a.amount - a.used - a.held));
  const copy = (a: SpendApproval): SpendApproval => ({ ...a });
  const inScope = (projectId: string | null, planId?: string) => (a: SpendApproval) => a.projectId === projectId && (planId === undefined || a.planId === undefined || a.planId === planId);

  /** the approvals a hold may draw on, in the order it draws: the plan's own, then the project-wide ones, oldest first —
   *  only of the quote's unit (credits never pay for dollars) */
  const pool = (q: PriceQuote, scope: { projectId: string | null; approvalId?: string }): SpendApproval[] => {
    const unit = q.unit ?? "credits";
    if (scope.approvalId !== undefined) {
      const a = approvals.get(scope.approvalId);
      return a && a.projectId === scope.projectId && a.revokedAt === undefined && a.unit === unit ? [a] : [];
    }
    const live = [...approvals.values()].filter((a) => a.projectId === scope.projectId && a.revokedAt === undefined && a.unit === unit);
    const own = q.planId === undefined ? [] : live.filter((a) => a.planId === q.planId);
    return [...own, ...live.filter((a) => a.planId === undefined)];
  };

  /** the fields every hold / settle / release line of one hold carries */
  const lineOf = (h: Hold, id: string) => ({ at: now(), projectId: h.projectId, ...(h.planId !== undefined ? { planId: h.planId } : {}), amount: h.amount, unit: h.unit, holdId: id });
  /** the hold's line words: which approvals it rests on */
  const fromWords = (parts: Hold["parts"]): string => parts.map((p) => `${p.amount} from ${p.approvalId}`).join(", ");

  return {
    ledger,
    approve({ projectId, planId, amount, unit = "credits", note }) {
      if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) {
        throw new KernelError("BAD_PARAMS", "An approval is an amount, zero or more.", `Got ${String(amount)}.`);
      }
      const a: SpendApproval = { id: approvalId(), projectId, ...(planId !== undefined ? { planId } : {}), amount, unit, used: 0, held: 0, note, at: now() };
      approvals.set(a.id, a);
      void ledger.append({ kind: "approve", at: a.at, projectId, ...(planId !== undefined ? { planId } : {}), amount, unit, approvalId: a.id, note });
      return copy(a);
    },
    list(projectId, planId) {
      return [...approvals.values()].filter(inScope(projectId, planId)).map(copy);
    },
    revoke(id) {
      const a = approvals.get(id);
      if (!a || a.revokedAt !== undefined) return false;
      a.revokedAt = now();
      void ledger.append({
        kind: "revoke",
        at: a.revokedAt,
        projectId: a.projectId,
        ...(a.planId !== undefined ? { planId: a.planId } : {}),
        amount: a.amount,
        unit: a.unit,
        approvalId: id,
        note: `used ${a.used}, held ${a.held} when revoked`,
      });
      return true;
    },
    hold(q, scope) {
      const amount = q.amount;
      if (amount === null || typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) return null; // an unknown price is never held
      const from = pool(q, scope);
      if (from.length === 0) return null;
      const free = from.reduce((s, a) => s + remainingOf(a), 0);
      if (free + EPS < amount) return null;
      const parts: Hold["parts"] = [];
      let need = amount;
      for (const a of from) {
        if (need <= EPS) break;
        const take = Math.min(need, remainingOf(a));
        if (take <= 0) continue;
        a.held += take;
        parts.push({ approvalId: a.id, amount: take });
        need -= take;
      }
      if (parts.length === 0) parts.push({ approvalId: from[0].id, amount: 0 }); // a zero hold still names the approval it rests on
      const id = holdId();
      const unit = q.unit ?? "credits";
      const h: Hold = { parts, projectId: scope.projectId, ...(q.planId !== undefined ? { planId: q.planId } : {}), unit, amount };
      holds.set(id, h);
      void ledger.append({ kind: "hold", ...lineOf(h, id), ...(parts.length === 1 ? { approvalId: parts[0].approvalId } : {}), note: `${q.items} (${fromWords(parts)})` });
      return id;
    },
    settle(id) {
      const h = holds.get(id);
      if (!h) return;
      holds.delete(id);
      for (const p of h.parts) {
        const a = approvals.get(p.approvalId);
        if (!a) continue;
        a.held = Math.max(0, a.held - p.amount);
        a.used += p.amount;
      }
      void ledger.append({ kind: "settle", ...lineOf(h, id) });
    },
    release(id) {
      const h = holds.get(id);
      if (!h) return;
      holds.delete(id);
      for (const p of h.parts) {
        const a = approvals.get(p.approvalId);
        if (a) a.held = Math.max(0, a.held - p.amount);
      }
      void ledger.append({ kind: "release", ...lineOf(h, id) });
    },
    totals(projectId, planId, unit = "credits") {
      const t: SpendTotals = { approved: 0, used: 0, held: 0, remaining: 0 };
      for (const a of approvals.values()) {
        if (a.unit !== unit || !inScope(projectId, planId)(a)) continue;
        t.approved += a.amount;
        t.used += a.used;
        t.held += a.held;
        t.remaining += remainingOf(a);
      }
      return t;
    },
  };
}

/* ------------------------------ the words ------------------------------ */

/** an amount as a person reads it: "48 credits" · "0.35 USD" (dollars to the cent, finer when the price is finer) */
export function formatPrice(amount: number, unit: PriceUnit = "credits"): string {
  if (unit === "usd") {
    const cents = Math.abs(amount - Math.round(amount * 100) / 100) < 1e-9;
    return `${cents ? amount.toFixed(2) : String(Number(amount.toFixed(4)))} USD`;
  }
  return `${amount} credits`;
}

/** "48 credits" · "0.35 USD" · "48 credits (simulated: nothing is spent)" — a quote's sum as a person reads it */
function sumOf(q: PriceQuote): string {
  return `${formatPrice(q.amount ?? 0, q.unit)}${q.simulated ? " (simulated: nothing is spent)" : ""}`;
}

/** The "Approve spending" popup's question: the sum before the yes. */
export function spendQuestion(q: PriceQuote): string {
  return q.amount === null ? `${q.items}. The price is not known.` : `${q.items}. ${sumOf(q)}?`;
}

/** The refusal a caller that is not a person gets when no approval covers a paid command. */
export function needsApprovalError(q: PriceQuote): KernelError {
  const message =
    q.amount === null
      ? `The price of this is not known (${q.items}). Only a person can run it.`
      : `This costs ${formatPrice(q.amount, q.unit)} (${q.items}). A person must approve an amount first.`;
  return new KernelError("NEEDS_APPROVAL", message, JSON.stringify(q));
}
