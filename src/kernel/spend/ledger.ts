/**
 * The LEDGER (FR-PAY-04, FR-PAY-05): the money path written down, one line at a time, and never edited. A line is
 * only ever ADDED — no line is changed or removed, so what the app did with money can be read back after a restart:
 *
 *   approve · revoke          a person approved an amount (with its unit) or took an approval back (the spend book)
 *   hold · settle · release   the bus reserved a paid command's quote, then used it (the command finished) or freed it
 *                             (it failed) — the spend book
 *   intent                    a paid request is ABOUT to leave: its request number (`requestKey`), the whole request
 *                             (handles, never bytes), the provider, the quote's share, the project and the plan —
 *                             written and AWAITED before the provider is called (gen-kit's kit loop)
 *   sent                      the provider took it: its job id
 *   outcome                   how it ended: done, failed, cancelled — or unknown (a person asked and the provider could
 *                             not tell). An ending nobody can be sure of (a time-out, a lost connection) writes NO
 *                             outcome, so the request stays UNFINISHED and a person can ask the provider about it
 *
 * The approvals themselves still last the session (the spend book is in memory on purpose); the ledger is the record.
 * Writes are serialised through one promise chain: `append` never fails the caller (the spend book's lines — dispatch
 * never waits on IndexedDB to fail, like the history service), `write` resolves only once the line is stored and
 * rejects when it could not be (an intent: nothing is sent unless it is on disk).
 *
 * The app has ONE ledger (`ledger`, below): in memory until the boot wiring (src/state/historyWiring.ts) points it at
 * the `ledger` store of `broll-kernel` (v6, keyPath `seq`, auto-increment). Tests build their own with `createLedger`.
 */
import { z } from "zod";
import type { IDBPDatabase } from "idb";
import { PRICE_UNITS, type PriceUnit } from "../protocol/commands";
import type { SettingSpec } from "../protocol/manifests";
import { KERNEL_STORES, openKernelDb } from "../services/kernelDb";

export const LEDGER_KINDS = ["approve", "revoke", "hold", "settle", "release", "intent", "sent", "outcome"] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];

export const LEDGER_OUTCOMES = ["done", "failed", "cancelled", "unknown"] as const;
export type LedgerOutcome = (typeof LEDGER_OUTCOMES)[number];

export interface LedgerLine {
  /** the store's own increasing number (set when the line is stored) */
  seq?: number;
  /** epoch ms */
  at: number;
  kind: LedgerKind;
  projectId: string | null;
  planId?: string;
  amount?: number;
  unit?: PriceUnit;
  approvalId?: string;
  holdId?: string;
  requestKey?: string;
  providerId?: string;
  jobId?: string;
  outcome?: LedgerOutcome;
  /** an intent's full request (serialisable; handles, never Blobs) */
  request?: unknown;
  note?: string;
}

export const LedgerLineSchema = z.object({
  seq: z.number().int().optional().describe("the line's number in the ledger (it only grows)"),
  at: z.number().describe("epoch ms when the line was written"),
  kind: z.enum(LEDGER_KINDS).describe("approve / revoke (a person's approval), hold / settle / release (a paid command's quote), intent / sent / outcome (a paid request to a provider)"),
  projectId: z.string().nullable().describe("the project it belongs to (null = none was open)"),
  planId: z.string().optional().describe("the plan it is for, when it is for one"),
  amount: z.number().optional().describe("how much, in unit"),
  unit: z.enum(PRICE_UNITS).optional().describe("credits or usd"),
  approvalId: z.string().optional().describe("the approval it is about (approve, revoke, a hold from one approval)"),
  holdId: z.string().optional().describe("the hold it is about (hold, settle, release)"),
  requestKey: z.string().optional().describe("the paid request's own number (intent, sent, outcome)"),
  providerId: z.string().optional().describe("the provider the request went to"),
  jobId: z.string().optional().describe("the provider's job id (sent, outcome)"),
  outcome: z.enum(LEDGER_OUTCOMES).optional().describe("how the request ended (outcome lines)"),
  request: z.unknown().optional().describe("an intent's whole request: model, prompt, references as handles, count, extras"),
  note: z.string().optional().describe("words: what was bought, why it ended"),
});

/** What a writer hands the ledger: `at` defaults to now, `seq` is the store's. */
export type LedgerEntry = Omit<LedgerLine, "seq" | "at"> & { at?: number };

/* ------------------------------ the store ------------------------------ */

export interface LedgerPersistence {
  /** store one line; resolves with its seq */
  add(line: LedgerLine): Promise<number>;
  /** every line, oldest first */
  all(): Promise<LedgerLine[]>;
}

/** In memory (tests, and the app until the boot wiring points the ledger at IndexedDB). */
export function createMemoryLedgerPersistence(): LedgerPersistence {
  const lines: LedgerLine[] = [];
  return {
    add: async (line) => {
      const seq = lines.length + 1;
      lines.push({ ...line, seq });
      return seq;
    },
    all: async () => lines.map((l) => ({ ...l })),
  };
}

/** The `ledger` store of `broll-kernel` (keyPath `seq`, auto-increment): `add` only — nothing here can put or delete. */
export function createIdbLedgerPersistence(open: () => Promise<IDBPDatabase> = openKernelDb): LedgerPersistence {
  return {
    add: async (line) => {
      const { seq: _seq, ...rest } = line;
      return Number(await (await open()).add(KERNEL_STORES.ledger, rest));
    },
    all: async () => (await (await open()).getAll(KERNEL_STORES.ledger)) as LedgerLine[],
  };
}

/* ------------------------------ the ledger ------------------------------ */

/** A request whose intent has no outcome: the app does not know how it ended. */
export interface UnfinishedRequest {
  intent: LedgerLine;
  /** the provider's job id, when a `sent` line names one */
  jobId: string | null;
}

export interface Ledger {
  /** add a line; never rejects (a failed write is a console note) — the spend book's lines */
  append(entry: LedgerEntry): Promise<void>;
  /** add a line and resolve once it is stored; REJECTS when it could not be (an intent: nothing may be sent then) */
  write(entry: LedgerEntry): Promise<LedgerLine>;
  /** every line, oldest first, after every write queued so far */
  lines(): Promise<LedgerLine[]>;
  /** the intents with no outcome, oldest first */
  unfinishedRequests(): Promise<UnfinishedRequest[]>;
  /** await every write queued so far */
  flush(): Promise<void>;
  /** where the lines go from now on (the boot wiring: IndexedDB; a test: its own store) — in order with the writes */
  persistTo(p: LedgerPersistence): void;
}

const noop = (): void => undefined;

export function createLedger(persistence: LedgerPersistence = createMemoryLedgerPersistence(), deps: { now?: () => number } = {}): Ledger {
  const now = deps.now ?? (() => Date.now());
  let store = persistence;
  let chain: Promise<unknown> = Promise.resolve();
  const queue = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = chain.then(fn);
    chain = p.then(noop, noop);
    return p;
  };
  const make = (entry: LedgerEntry): LedgerLine => {
    const { at, request, ...rest } = entry;
    const line: LedgerLine = { ...rest, at: at ?? now() };
    // the request as plain data: a later change to the caller's object never reaches the ledger, and anything that is
    // not data (a function) never reaches the store
    if (request !== undefined) line.request = JSON.parse(JSON.stringify(request)) as unknown;
    return line;
  };
  const ledger: Ledger = {
    append(entry) {
      const line = make(entry);
      return queue(() => store.add(line)).then(noop, (e: unknown) => {
        console.warn("[ledger] a line could not be written:", e instanceof Error ? e.message : e, line.kind);
      });
    },
    write(entry) {
      const line = make(entry);
      return queue(async () => ({ ...line, seq: await store.add(line) }));
    },
    lines: () => queue(() => store.all()),
    async unfinishedRequests() {
      return unfinishedOf(await ledger.lines());
    },
    flush: () => queue(async () => undefined),
    persistTo(p) {
      void queue(async () => {
        store = p;
      });
    },
  };
  return ledger;
}

/** The app's ONE ledger: memory until src/state/historyWiring.ts points it at the kernel database. */
export const ledger: Ledger = createLedger();

/* ------------------------------ readings (pure) ------------------------------ */

/** The intents with no outcome line of their request number, oldest first; the latest intent of a number wins. */
export function unfinishedOf(lines: readonly LedgerLine[]): UnfinishedRequest[] {
  const open = new Map<string, UnfinishedRequest>();
  for (const l of lines) {
    if (!l.requestKey) continue;
    if (l.kind === "intent") open.set(l.requestKey, { intent: l, jobId: null });
    else if (l.kind === "sent") {
      const u = open.get(l.requestKey);
      if (u && l.jobId) u.jobId = l.jobId;
    } else if (l.kind === "outcome") open.delete(l.requestKey);
  }
  return [...open.values()];
}

/** The outcome line of a request number, if one was written. */
export function outcomeOf(lines: readonly LedgerLine[], requestKey: string): LedgerLine | undefined {
  return lines.find((l) => l.kind === "outcome" && l.requestKey === requestKey);
}

/**
 * What the ledger says a provider was paid since `since`: the quoted shares of its requests that ended `done` after
 * that moment, in `unit` (FR-PAY-05's comparison with the provider's balance). A request with no known price adds
 * nothing and is counted in `unpriced`.
 */
export function paidSince(lines: readonly LedgerLine[], providerId: string, since: number, unit: PriceUnit): { amount: number; requests: number; unpriced: number } {
  const intents = new Map<string, LedgerLine>();
  for (const l of lines) if (l.kind === "intent" && l.requestKey && l.providerId === providerId) intents.set(l.requestKey, l);
  let amount = 0;
  let requests = 0;
  let unpriced = 0;
  for (const l of lines) {
    if (l.kind !== "outcome" || l.outcome !== "done" || l.at <= since || !l.requestKey) continue;
    const intent = intents.get(l.requestKey);
    if (!intent) continue;
    requests++;
    if (typeof intent.amount === "number" && (intent.unit ?? "credits") === unit) amount += intent.amount;
    else unpriced++;
  }
  return { amount, requests, unpriced };
}

/* ------------------------------ the sole-account setting ------------------------------ */

/**
 * The kernel setting that says which providers' accounts THIS app alone spends from — only for those can the ledger
 * be compared with the provider's balance (another app or a person on the same account would make the difference
 * mean nothing). Setting keys are camelCase words, so the per-provider switch `kernel.soleAccount.<providerId>` is one
 * list: a provider is "on" when its id is in it.
 */
export const SOLE_ACCOUNTS_KEY = "soleAccounts";
export const SOLE_ACCOUNTS_SETTING: SettingSpec = {
  key: SOLE_ACCOUNTS_KEY,
  type: "string",
  label: "Provider accounts only this app spends from",
  description:
    "Comma-separated provider ids (spend.unfinished and the Activity tab show them) whose account nobody else spends from — no other app, no person on the provider's website. Only for these does spend.reconcile compare the provider's balance with the ledger. Unset = none (default): the comparison answers 'cannot compare'.",
  default: "",
};

/** Is a provider's account this app's alone (its id is in the setting's list)? */
export function isSoleAccount(settingValue: unknown, providerId: string): boolean {
  return typeof settingValue === "string" && settingValue.split(",").some((s) => s.trim() === providerId);
}
