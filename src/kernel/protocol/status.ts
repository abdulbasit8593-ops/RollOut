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
 *     └──────────────────▶ interrupted   (the app closed while still queued — the
 *                                          load-time migration marks queued AND
 *                                          generating cards the same way)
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
/** Keys that leave node data with the rewriting migration (the gate refuses them anywhere in src except migrations.ts, once it is armed). */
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

/**
 * The card words (data.status on genImage/genVideo nodes). The kernel owns
 * this vocabulary; src/types.ts re-exports the type for the app. Five words
 * since Phase 1 added "cancelled".
 */
export const GEN_STATUSES = ["queued", "generating", "ready", "failed", "cancelled"] as const;
export type GenStatus = (typeof GEN_STATUSES)[number];

export const GEN_STATUS_TO_RUN_STATUS: Record<GenStatus, RunStatus> = {
  queued: "queued",
  generating: "running",
  ready: "done",
  failed: "failed",
  cancelled: "cancelled",
};

/**
 * "interrupted" has no card word. The load-time migration writes this exact
 * error text on cards that were queued/generating when the app closed;
 * `runStatusFromCard` recognizes it by the `Interrupted —` sentinel prefix.
 * Both live here so storage/migrations.ts and the kernel cannot drift.
 */
export const INTERRUPTED_PREFIX = "Interrupted —";
export const INTERRUPTED_ERROR = `${INTERRUPTED_PREFIX} the app closed while this was generating.`;

export function runStatusFromCard(status: GenStatus, error?: string): RunStatus {
  if (status === "failed" && error?.startsWith(INTERRUPTED_PREFIX)) return "interrupted";
  return GEN_STATUS_TO_RUN_STATUS[status];
}
