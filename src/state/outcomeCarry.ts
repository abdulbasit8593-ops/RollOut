/**
 * Undo transparency for run outcomes (the node status standard, rebuild step C6; I5).
 *
 * A run's outcome is not a user edit: undo and redo restore what the USER did, never a card's pre-settle
 * "working" picture. When undo / redo restores a snapshot, `carrySettled` keeps, for every restored node:
 *   - `lastRun` := the CURRENT node's (current wins, always; deleted when the current node has none);
 *   - when the restored node's lastRun is not the current one (a settle happened in between — compared by
 *     runId + at), every key the current lastRun `wrote` is carried too (the media the run produced;
 *     deleted where the current node lacks it), and `@box` carries the node's width / height.
 * A user edit made AFTER the settle still undoes normally: both sides carry the same lastRun.
 *
 * A node the restore brings back that the current canvas does NOT have (undone before its run settled)
 * takes its outcome from the LEDGER: the open canvas's settles, kept per node id (an LRU of 256, cleared
 * when a document loads or the store resets). Live run state is never in a snapshot, so undo cannot
 * restore it at all.
 */
import type { Node } from "@xyflow/react";
import { LastRunSchema, type LastRun } from "../kernel/protocol/status";

/** one settle as the open canvas received it (the sink's item) */
export interface LedgerEntry {
  lastRun: LastRun;
  set: Record<string, unknown>;
  del: string[];
  box?: { width: number; height: number };
}

export const LEDGER_LIMIT = 256;

/** The open canvas's settles by node id — bounded, newest last. */
export class OutcomeLedger {
  private readonly map = new Map<string, LedgerEntry>();
  record(nodeId: string, e: LedgerEntry): void {
    this.map.delete(nodeId); // re-insert = newest
    this.map.set(nodeId, e);
    while (this.map.size > LEDGER_LIMIT) {
      const oldest = this.map.keys().next().value as string;
      this.map.delete(oldest);
    }
  }
  get(nodeId: string): LedgerEntry | undefined {
    return this.map.get(nodeId);
  }
  clear(): void {
    this.map.clear();
  }
  get size(): number {
    return this.map.size;
  }
}

function lastRunOf(data: unknown): LastRun | undefined {
  const lr = (data as { lastRun?: unknown } | undefined)?.lastRun;
  if (lr === undefined || lr === null) return undefined;
  const p = LastRunSchema.safeParse(lr);
  return p.success ? p.data : undefined;
}

function sameRun(a: LastRun | undefined, b: LastRun | undefined): boolean {
  if (!a || !b) return a === b;
  return a.runId === b.runId && a.at === b.at;
}

/** the restored node with the current outcome and the keys a settle in between wrote */
function carryFromCurrent(r: Node, c: Node): Node {
  const cd = c.data as Record<string, unknown>;
  const rd = r.data as Record<string, unknown>;
  const cur = lastRunOf(cd);
  const rawCur = cd.lastRun;
  const had = "lastRun" in rd;
  let data: Record<string, unknown> | null = null;
  // lastRun: current wins (byte for byte, even an unparsable one — I20), absent when the current has none
  if (rawCur === undefined) {
    if (had) {
      data = { ...rd };
      delete data.lastRun;
    }
  } else if (JSON.stringify(rd.lastRun) !== JSON.stringify(rawCur)) {
    // snapshots are deep copies: compared by value, so an equal outcome writes nothing
    data = { ...rd, lastRun: rawCur };
  }
  let out: Node = r;
  if (cur && !sameRun(lastRunOf(rd), cur)) {
    for (const k of cur.wrote ?? []) {
      if (k === "@box") {
        out = { ...out, ...(typeof c.width === "number" ? { width: c.width } : {}), ...(typeof c.height === "number" ? { height: c.height } : {}) };
        continue;
      }
      data ??= { ...rd };
      if (k in cd) data[k] = cd[k];
      else delete data[k];
    }
  }
  return data ? { ...out, data } : out;
}

/** the restored node with a ledger outcome (the node was absent from the current canvas when it settled) */
function carryFromLedger(r: Node, e: LedgerEntry): Node {
  const rd = r.data as Record<string, unknown>;
  if (sameRun(lastRunOf(rd), e.lastRun)) return r;
  const data: Record<string, unknown> = { ...rd, ...e.set, lastRun: e.lastRun };
  for (const k of e.del) delete data[k];
  const out: Node = { ...r, data };
  return e.box ? { ...out, width: e.box.width, height: e.box.height } : out;
}

/**
 * `restored` (a snapshot undo / redo brings back) with every run outcome that settled since carried in
 * (see the module header). Returns the SAME array when nothing needed carrying.
 */
export function carrySettled(restored: Node[], current: Node[], ledger?: OutcomeLedger): Node[] {
  const byId = new Map(current.map((n) => [n.id, n]));
  let out: Node[] | null = null;
  for (let i = 0; i < restored.length; i++) {
    const r = restored[i];
    const c = byId.get(r.id);
    let next = r;
    if (c) {
      if ((c.data as { lastRun?: unknown }).lastRun !== undefined || (r.data as { lastRun?: unknown }).lastRun !== undefined) next = carryFromCurrent(r, c);
    } else {
      const e = ledger?.get(r.id);
      if (e) next = carryFromLedger(r, e);
    }
    if (next !== r) (out ??= restored.slice())[i] = next;
  }
  return out ?? restored;
}
