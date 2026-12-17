/**
 * The Activity tab's money feed: the paid requests whose ending is not known (`spend.unfinished`) and the ledger's
 * last lines (`spend.ledger`). A tiny module store (the historyTail pattern): the section loads it when it mounts,
 * and `spend.changed` / `run.finished` reload it — at most once per RELOAD_MS, and only while the section is shown
 * (otherwise the next mount reads it fresh). Both are reads: no action-log line.
 */
import { dispatch } from "../../kernel/commands/bus";
import type { LedgerLine } from "../../kernel/spend/ledger";

/** one row of spend.unfinished, as the section draws it */
export interface UnfinishedRow {
  requestKey: string;
  providerId: string;
  projectId: string | null;
  planId?: string;
  at: number;
  amount?: number;
  unit?: "credits" | "usd";
  jobId: string | null;
  what: string;
  inFlight: boolean;
  can: "lookup" | "resend" | "cannotTell" | "providerOff";
  canSay: string;
}

interface SpendFeedState {
  unfinished: UnfinishedRow[];
  unfinishedTotal: number;
  lines: LedgerLine[];
  loaded: boolean;
}

/** how many ledger lines the section shows */
export const LEDGER_TAIL = 8;
const RELOAD_MS = 400;

let state: SpendFeedState = { unfinished: [], unfinishedTotal: 0, lines: [], loaded: false };
let version = 0;
let stale = true;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  version++;
  for (const l of listeners) l();
}

export function subscribeSpendFeed(fn: () => void): () => void {
  listeners.add(fn);
  if (stale) void loadSpendFeed();
  return () => listeners.delete(fn);
}

export const spendFeedVersion = (): number => version;
export const spendFeed = (): SpendFeedState => state;

/** read both lists now */
export async function loadSpendFeed(): Promise<void> {
  stale = false;
  const [u, l] = await Promise.all([dispatch("spend.unfinished", { limit: 50 }, { source: "ui" }), dispatch("spend.ledger", { limit: LEDGER_TAIL }, { source: "ui" })]);
  const page = <T>(r: typeof u) => (r.ok ? (r.value as { items: T[]; total: number }) : { items: [] as T[], total: 0 });
  const un = page<UnfinishedRow>(u);
  state = { unfinished: un.items, unfinishedTotal: un.total, lines: page<LedgerLine>(l).items, loaded: true };
  notify();
}

/** something moved money: reload soon while the section is shown, else on its next mount */
export function scheduleSpendFeed(): void {
  stale = true;
  if (listeners.size === 0 || timer) return;
  timer = setTimeout(() => {
    timer = null;
    void loadSpendFeed();
  }, RELOAD_MS);
}

/** the plugin is switched off: no timer outlives it */
export function stopSpendFeed(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  stale = true;
}
