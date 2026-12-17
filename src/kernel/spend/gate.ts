/**
 * The bus's spend step (core change 3 of the harness), kept beside the book so commands/bus.ts holds one block for it.
 * For a command labelled `risk: "spend"`, after its params parsed and before its handler runs:
 *
 *   1. price it: `spec.price(params, ctx)`; no price function, a null quote or an amount of null = the price is not known
 *   2. a quote of 0 runs as usual: nothing is spent, nothing is asked
 *   3. a paid command dispatched by a paid command's OWN handler (gen.rerun → gen.run) draws on its parent's approval
 *      first: one approval, one request — never asked or held twice
 *   4. a number → hold it from an approval in scope; held → run; settle when the handler finishes, release when it fails
 *   5. not held (or not known): a person at the click (source ui / keyboard, with a confirmSpend hook) is asked, the sum
 *      before the yes; yes → an approval of exactly that amount, held for exactly that run; no → REJECTED "Not approved."
 *      Any other caller (an agent, a plugin, the system) → NEEDS_APPROVAL with the quote as JSON in the detail.
 *
 * `changed(projectId)` follows every approve / hold / settle / release / revoke (the bus emits spend.changed); the book
 * writes each of them as a ledger line. A quote names its unit (credits or usd): it is held only from approvals of that
 * unit, a click approves in it, and a paid parent's cover reaches only children priced in the same unit.
 */
import { PRICE_UNITS, type CommandSource, type CommandSpec, type PriceCtx, type PriceQuote, type PriceUnit } from "../protocol/commands";
import type { AgentCall } from "../protocol/agentRoles";
import { KernelError } from "../protocol/errors";
import type { EventCtx } from "../protocol/events";
import { formatPrice, needsApprovalError, type SpendBook } from "./spendBook";

/** The app's question to a person: resolves true when they approve the sum (the "Approve spending" popup). */
export type ConfirmSpend = (q: PriceQuote, about: { name: string; title: string; source: CommandSource }) => Promise<boolean>;

/** What a running paid command's approval still covers for the paid commands its own handler dispatches. */
export interface SpendCover {
  /** still covered, in `unit` */
  left: number;
  /** the parent's unit: a child priced in another unit is not covered */
  unit: PriceUnit;
  /** a person approved an unknown price at the click: ONE child of unknown price rides on it */
  unknown: boolean;
  /** the parent finished: nothing more is covered */
  closed: boolean;
}

/** What the gate hands the bus: the quote, the cover for the handler's children, and the two endings. */
export interface SpendTicket {
  quote: PriceQuote;
  cover: SpendCover;
  /** the handler finished: what it held becomes used */
  settle(): void;
  /** the handler failed (or never ran): what it held is free again, and a click's own approval is revoked */
  release(): void;
}

export interface SpendGateArgs {
  name: string;
  spec: CommandSpec<unknown, unknown>;
  params: unknown;
  source: CommandSource;
  /** the calling agent, handed to the price function (a price may refuse what this caller may not do) */
  agent?: AgentCall;
  ctx: EventCtx;
  book: SpendBook;
  /** the cover of the paid command whose handler dispatched this one, if any */
  parent?: SpendCover;
  confirm?: ConfirmSpend;
  changed(projectId: string | null): void;
}

const EPS = 1e-9;

/** a price function's answer made safe: an amount that is not a finite number ≥ 0 reads as not known; a unit that is not
 *  one of PRICE_UNITS reads as credits */
function normalize(q: PriceQuote | null | undefined, title: string): PriceQuote {
  if (!q) return { amount: null, unit: "credits", items: title };
  const amount = typeof q.amount === "number" && Number.isFinite(q.amount) && q.amount >= 0 ? q.amount : null;
  const unit: PriceUnit = (PRICE_UNITS as readonly string[]).includes(q.unit) ? q.unit : "credits";
  return { ...q, amount, unit, items: typeof q.items === "string" && q.items.trim() ? q.items : title };
}

function sum(q: PriceQuote): string {
  return q.amount === null ? "a price that is not known" : formatPrice(q.amount, q.unit);
}

/** draw a child's quote from its parent's cover; false = the cover does not reach (the child goes through the gate itself) */
function draw(cover: SpendCover, q: PriceQuote): boolean {
  if (cover.closed) return false;
  if (q.amount !== null && q.amount > 0 && q.unit !== cover.unit) return false; // credits never cover dollars
  if (q.amount === null) {
    if (!cover.unknown) return false;
    cover.unknown = false;
    return true;
  }
  if (q.amount > cover.left + EPS) return false;
  cover.left = Math.max(0, cover.left - q.amount);
  return true;
}

/** Throws the refusal (NEEDS_APPROVAL, REJECTED, or the price function's own error); the bus turns it into a value. */
export async function passSpendGate(a: SpendGateArgs): Promise<SpendTicket> {
  const projectId = a.ctx.projectId ?? null;
  const priceCtx: PriceCtx = { ...(a.ctx.projectId ? { projectId: a.ctx.projectId } : {}), ...(a.ctx.canvasId ? { canvasId: a.ctx.canvasId } : {}), source: a.source, ...(a.agent ? { agent: a.agent } : {}) };
  const priceOf = async () => normalize(a.spec.price ? await a.spec.price(a.params, priceCtx) : null, a.spec.title);

  const ticket = (quote: PriceQuote, holdId: string | null, clickApprovalId?: string): SpendTicket => {
    const cover: SpendCover = { left: quote.amount ?? 0, unit: quote.unit, unknown: quote.amount === null, closed: false };
    let ended = false;
    const end = (ok: boolean) => {
      if (ended) return;
      ended = true;
      cover.closed = true;
      if (holdId === null) return;
      if (ok) a.book.settle(holdId);
      else {
        a.book.release(holdId);
        if (clickApprovalId) a.book.revoke(clickApprovalId); // a click approved exactly that run: it never becomes a budget
      }
      a.changed(projectId);
    };
    return { quote, cover, settle: () => end(true), release: () => end(false) };
  };

  const quote = await priceOf();
  if (quote.amount === 0) return ticket(quote, null);
  if (a.parent && draw(a.parent, quote)) return ticket(quote, null);
  if (quote.amount !== null) {
    const held = a.book.hold(quote, { projectId });
    if (held) {
      a.changed(projectId);
      return ticket(quote, held);
    }
  }
  if ((a.source === "ui" || a.source === "keyboard") && a.confirm) {
    const yes = await a.confirm(quote, { name: a.name, title: a.spec.title, source: a.source });
    if (!yes) throw new KernelError("REJECTED", "Not approved.", `Nothing was spent: the person said no to ${quote.items} (${sum(quote)}).`);
    // a click is an approval of exactly that run: a price that moved while the popup was open is asked again, never assumed
    const again = await priceOf();
    if (again.amount !== quote.amount) {
      throw new KernelError("REJECTED", "The price changed while the approval was open.", `It was ${sum(quote)}; it is ${sum(again)} now (${again.items}). Run it again to see the new sum.`);
    }
    const approval = a.book.approve({ projectId, ...(quote.planId !== undefined ? { planId: quote.planId } : {}), amount: quote.amount ?? 0, unit: quote.unit, note: `approved at the click: ${quote.items}` });
    const held = a.book.hold({ ...quote, amount: quote.amount ?? 0 }, { projectId, approvalId: approval.id });
    if (held === null) {
      a.book.revoke(approval.id); // never a loose budget: the click's approval exists only to be held by this run
      a.changed(projectId);
      throw new KernelError("INTERNAL", "The approval could not be held.", JSON.stringify(quote));
    }
    a.changed(projectId);
    return ticket(quote, held, approval.id);
  }
  throw needsApprovalError(quote);
}

/* ------------- the cover rides on the child's dispatch options, bus-private ------------- */

const covers = new WeakMap<object, SpendCover>();

/** the options a paid command's handler dispatches its children with: they carry its cover (only the bus's cctx.dispatch makes these) */
export function withSpendCover<T extends object>(opts: T, ticket: SpendTicket | null): T {
  if (ticket) covers.set(opts, ticket.cover);
  return opts;
}

/** the cover a dispatch's options carry, if a paid parent dispatched it */
export function spendCoverOf(opts: object): SpendCover | undefined {
  return covers.get(opts);
}
