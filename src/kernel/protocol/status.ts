/**
 * Run lifecycle. The kernel guarantees these transitions for every unit of
 * work (Phase 4 RunRecord); plugins only enrich runs with progress text.
 *
 *   queued ──▶ running ──▶ done
 *     │           ├──────▶ failed
 *     │           ├──────▶ cancelled
 *     │           └──────▶ interrupted   (the app closed mid-run; derived on load)
 *     ├──────────────────▶ cancelled     (cancelled while waiting)
 *     ├──────────────────▶ failed        (rejected before it ever started)
 *     └──────────────────▶ interrupted   (the app closed while still queued)
 *
 * A node never stores a status WORD: its live state is its active run's (the
 * run registry), its outcome `lastRun` (written only by settleNodeRun). The
 * old card words ("generating", "ready", …) were moved into `lastRun` / the
 * media facts once, by SCHEMA_VERSION 13 (src/storage/migrations.ts — the
 * only file that still knows them).
 *
 * Phase 11 made "unresponsive" LIVE without a new status: it is a stored FLAG
 * on an active run (RunRecord.unresponsive). The run's OWNER sets it — a
 * worker-riding scan listens to the wiring's `worker.statusChanged` summary
 * and flips the flag on the supervisor's missed-heartbeat verdict, clearing
 * it when beats resume. A worker CRASH never maps to `interrupted`: the scan
 * falls back per file to in-page hashing (byte-identical digests, I1) and the
 * run still ends `done` — `interrupted` stays what it always was, the
 * load-time verdict on runs a closed app left behind (ch17 logs the call).
 */
import { z } from "zod";
import { KernelError } from "./errors";

export const RUN_STATUSES = ["queued", "running", "done", "failed", "cancelled", "interrupted"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export const RunStatusSchema = z.enum(RUN_STATUSES).describe("run lifecycle status");

export const LEGAL_TRANSITIONS: Record<RunStatus, readonly RunStatus[]> = {
  queued: ["running", "cancelled", "failed", "interrupted"],
  running: ["done", "failed", "cancelled", "interrupted"],
  done: [],
  failed: [],
  cancelled: [],
  interrupted: [],
};

export function isTerminal(s: RunStatus): boolean {
  return LEGAL_TRANSITIONS[s].length === 0;
}

/** The statuses a run ENDS in — what a node keeps as its outcome (`lastRun.status`). */
export const TERMINAL_RUN_STATUSES = ["done", "failed", "cancelled", "interrupted"] as const;
export type TerminalRunStatus = (typeof TERMINAL_RUN_STATUSES)[number];

/**
 * The node status standard: a node's status is its ACTIVE run's status (the
 * run registry, looked up by nodeId — never stored), else its `lastRun`'s,
 * else idle. ONE list for the whole app; anything else renders "unknown" (I20).
 */
export const NODE_STATUSES = ["idle", ...RUN_STATUSES] as const;
export type NodeStatus = (typeof NODE_STATUSES)[number];
export const NodeStatusSchema = z.enum(NODE_STATUSES).describe("a node's status: its active run's, else its lastRun's, else idle");

/** The terminal outcome a node keeps: undo-transparent, written ONLY by settleNodeRun. */
export const LastRunSchema = z.strictObject({
  status: z.enum(TERMINAL_RUN_STATUSES).describe("how the run ended"),
  at: z.number().describe("epoch ms the run ended (legacy migration: lastRunAt ?? doc.updatedAt)"),
  runId: z.string().optional().describe("absent on migrated legacy outcomes"),
  kind: z.string().optional().describe("the RunKind, e.g. gen.video, ingest.probe"),
  error: z.string().optional().describe("short card-safe message (KernelError.message) when failed/interrupted"),
  code: z.string().optional().describe("KernelError code when failed"),
  note: z.string().optional().describe("one-line summary, e.g. '812 words · en'"),
  resultNodeId: z.string().optional().describe("the card this run produced (may no longer exist)"),
  wrote: z.array(z.string()).optional().describe("data keys the settle patch wrote ('@box' = node width/height): what undo carries across a settle"),
});
export type LastRun = z.infer<typeof LastRunSchema>;

/** Node-data keys ONLY settleNodeRun may write (a manifest may not default them; the gate greps writers). */
export const RUN_OWNED_KEYS = ["lastRun", "needsProbe", "unreadable"] as const;
/** Keys that left node data with the rewriting migration (SCHEMA_VERSION 13): the status gate refuses them anywhere in src except migrations.ts, and a manifest may not default them. */
export const RETIRED_NODE_KEYS = ["status", "progressPct", "progressNote", "lastRunAt", "lastResultNodeId"] as const;

/** Throws KernelError("BAD_TRANSITION") when `from → to` is not in the table. */
export function assertTransition(from: RunStatus, to: RunStatus): void {
  if (!LEGAL_TRANSITIONS[from].includes(to)) {
    throw new KernelError(
      "BAD_TRANSITION",
      `Illegal run transition ${from} → ${to}.`,
      `Legal targets from "${from}": ${LEGAL_TRANSITIONS[from].join(", ") || "(none — terminal state)"}.`,
    );
  }
}
