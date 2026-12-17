/**
 * FR-AGT-09: notices — what happened since an agent's last call. The board keeps a ring of the last 500 NOTICES, each a
 * numbered one-line summary of a hub event an agent waits for: takes, marks, notes and gates of a plan, a check's
 * verdict, the approved / held money, a worker's state, a card's run that ended, a pause. Each agent SESSION has a
 * cursor (the last notice it read); every answer of the agent door says how many notices are new for it, and the
 * `notices` tool reads them (moving the cursor), optionally waiting up to 20 s for the next one.
 *
 * Projects: a notice takes its project from the event (payload `projectId`, else ctx `projectId`). A session sees only
 * the notices of the open project and the notices that name no project (shared). Pure: the app wiring feeds the hub's
 * events in (`push`) and injects the open project; no store, no timer while nobody waits.
 */
import type { EventCtx } from "../protocol/events";

export interface Notice {
  /** increases by one per notice, for the whole session of the app */
  seq: number;
  /** Date.now() when it was made */
  at: number;
  /** the hub event it came from, e.g. "plan.changed" */
  type: string;
  /** one sentence for the agent */
  summary: string;
  planId?: string;
  takeId?: string;
  slotId?: string;
  projectId?: string;
}

export const NOTICE_RING_SIZE = 500;
/** the longest `notices { wait }`, in seconds — under the door's 25 s tool timeout */
export const NOTICE_MAX_WAIT_SEC = 20;
export const NOTICE_DEFAULT_MAX = 50;
export const NOTICE_MAX_PAGE = 200;
/** how many sessions keep a cursor (the oldest is forgotten first) */
const MAX_SESSIONS = 1000;

/** The hub events that become notices (`plan.changed` only for takes / marks / notes / gates; `node.statusChanged` only recorded). */
export const NOTICE_EVENTS = ["plan.changed", "plan.noteAdded", "check.verdict", "spend.changed", "worker.statusChanged", "node.statusChanged", "run.paused", "gen.paused"] as const;

const PLAN_WHATS: Readonly<Record<string, string>> = {
  takes: "its takes changed (a take arrived, ended or was redone)",
  marks: "a take was marked (approved, picked or noted)",
  notes: "its notes changed",
  gates: "a gate moved (requested or passed)",
};

const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

/** One hub event as a notice (without seq / at), or null when the event is not one an agent waits for. */
export function noticeOf(name: string, payload: unknown, ctx?: EventCtx): Omit<Notice, "seq" | "at"> | null {
  const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  const projectId = str(p.projectId) ?? str(ctx?.projectId);
  const planId = str(p.planId);
  const takeId = str(p.takeId);
  const slotId = str(p.slotId);
  const ids = { ...(planId ? { planId } : {}), ...(takeId ? { takeId } : {}), ...(slotId ? { slotId } : {}), ...(projectId ? { projectId } : {}) };
  switch (name) {
    case "plan.changed": {
      const what = str(p.what);
      if (!what || !(what in PLAN_WHATS) || !planId) return null;
      return { type: name, summary: `Plan ${planId}: ${PLAN_WHATS[what]}. plan.get or plan.stage shows it.`, ...ids };
    }
    case "plan.noteAdded":
      return { type: name, summary: `A note arrived${planId ? ` on plan ${planId}` : ""}${str(p.noteId) ? ` (note ${str(p.noteId)})` : ""}. plan.notes shows it.`, ...ids };
    case "check.verdict":
      return { type: name, summary: `Check ${str(p.checkId) ?? "?"} answered ${str(p.answer) ?? "?"}${takeId ? ` for take ${takeId}` : ""}. check.verdicts shows it.`, ...ids };
    case "spend.changed":
      return { type: name, summary: "The approved, held or used money changed. spend.list shows what is left.", ...ids };
    case "worker.statusChanged":
      return { type: name, summary: `Worker ${str(p.workerId) ?? "?"} is ${str(p.state) ?? "?"}.`, ...ids };
    case "node.statusChanged": {
      if (p.recorded !== true) return null; // the live moves (queued / running) are not news; the settle is
      const nodeId = str(p.nodeId) ?? str(ctx?.nodeId);
      return { type: name, summary: `Card ${nodeId ?? "?"} finished: ${str(p.status) ?? "?"}. get_graph shows its lastRun.`, ...ids };
    }
    case "run.paused":
    case "gen.paused":
      return { type: name, summary: `A run paused${str(p.runId) ? ` (${str(p.runId)})` : ""}${str(p.reason) ? `: ${str(p.reason)}` : ""}. get_runs shows it.`, ...ids };
    default:
      return null;
  }
}

/** What the `notices` tool answers: a page of the session's new notices (`next` = call again with this max for the rest). */
export interface NoticePage {
  items: Notice[];
  /** how many notices were new for this session */
  total: number;
  returned: number;
  next: { max: number } | null;
}

export interface NoticeBoard {
  /** Feed one hub event; returns the notice it made, or null. */
  push(name: string, payload: unknown, ctx?: EventCtx): Notice | null;
  /** A session's first call puts its cursor at the newest notice (a new connection is not flooded with the past). */
  touch(session: string | null): void;
  /** How many notices are new for this session (its project's and the shared ones). */
  countNew(session: string | null): number;
  /** The session's new notices, oldest first; moves its cursor past what it returns. `waitSec` waits for one (0..20). */
  read(session: string | null, opts?: { max?: number; waitSec?: number }): Promise<NoticePage>;
  /** Ends every wait (they answer with what they have). */
  dispose(): void;
}

export interface NoticeBoardOptions {
  /** the open project (a notice that names another project is hidden); absent = every notice is shown */
  projectId?: () => string | null;
  size?: number;
  now?: () => number;
}

const keyOf = (session: string | null): string => session ?? "";

export function createNoticeBoard(opts: NoticeBoardOptions = {}): NoticeBoard {
  const size = Math.max(1, opts.size ?? NOTICE_RING_SIZE);
  const now = opts.now ?? Date.now;
  const ring: Notice[] = [];
  let seq = 0;
  const cursors = new Map<string, number>();
  const waiters = new Set<() => void>();

  const visible = (n: Notice): boolean => {
    if (n.projectId === undefined || !opts.projectId) return true;
    return n.projectId === opts.projectId();
  };
  const cursorOf = (session: string | null): number => {
    const k = keyOf(session);
    let c = cursors.get(k);
    if (c === undefined) {
      c = seq;
      cursors.set(k, c);
      if (cursors.size > MAX_SESSIONS) cursors.delete(cursors.keys().next().value as string);
    }
    return c;
  };
  const fresh = (session: string | null): Notice[] => {
    const c = cursorOf(session);
    return ring.filter((n) => n.seq > c && visible(n));
  };

  return {
    push(name, payload, ctx) {
      const made = noticeOf(name, payload, ctx);
      if (!made) return null;
      const n: Notice = { seq: ++seq, at: now(), ...made };
      ring.push(n);
      if (ring.length > size) ring.splice(0, ring.length - size);
      if (visible(n) && waiters.size) for (const wake of [...waiters]) wake();
      return n;
    },
    touch(session) {
      cursorOf(session);
    },
    countNew(session) {
      return fresh(session).length;
    },
    async read(session, o = {}) {
      const max = Math.max(1, Math.min(Math.floor(o.max ?? NOTICE_DEFAULT_MAX), NOTICE_MAX_PAGE));
      const waitMs = Math.max(0, Math.min(o.waitSec ?? 0, NOTICE_MAX_WAIT_SEC)) * 1000;
      let found = fresh(session);
      if (found.length === 0 && waitMs > 0) {
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            waiters.delete(done);
            resolve();
          };
          const timer = setTimeout(done, waitMs);
          waiters.add(done);
        });
        found = fresh(session);
      }
      const items = found.slice(0, max);
      const k = keyOf(session);
      // all read: the cursor moves to the newest notice (past the hidden ones too); a partial page stops at its last item
      cursors.set(k, items.length === found.length ? seq : items[items.length - 1].seq);
      return { items, total: found.length, returned: items.length, next: found.length > items.length ? { max } : null };
    },
    dispose() {
      for (const wake of [...waiters]) wake();
    },
  };
}
