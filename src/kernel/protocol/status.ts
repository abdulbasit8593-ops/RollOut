/**
 * Run lifecycle. The kernel guarantees these transitions for every unit of
 * work (Phase 4 RunRecord); plugins only enrich runs with progress text.
 *
 *   queued ──▶ running ──▶ done
 *     │           ├──────▶ failed
 *     │           ├──────▶ cancelled
 *     │           └──────▶ interrupted   (app closed mid-run; derived on load)
 *     ├──────────────────▶ cancelled     (cancelled while waiting)
 *     └──────────────────▶ failed        (rejected before it ever started)
 *
 * Reserved for Phase 11 OS workers (not statuses yet): "unresponsive" (missed
 * heartbeats — a flag on a running run) and "crashed" (maps to interrupted
 * with stderr detail).
 */
import { KernelError } from "./errors";
import type { GenStatus } from "../../types";

export const RUN_STATUSES = ["queued", "running", "done", "failed", "cancelled", "interrupted"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const LEGAL_TRANSITIONS: Record<RunStatus, readonly RunStatus[]> = {
  queued: ["running", "cancelled", "failed"],
  running: ["done", "failed", "cancelled", "interrupted"],
  done: [],
  failed: [],
  cancelled: [],
  interrupted: [],
};

export function isTerminal(s: RunStatus): boolean {
  return LEGAL_TRANSITIONS[s].length === 0;
}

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
 * The card words (GenStatus on genImage/genVideo nodes) → run status. Five
 * rows since Phase 1 added "cancelled". "interrupted" has no card word: it is
 * derived from the migration's `Interrupted —` error text (migrations.ts).
 */
export const GEN_STATUS_TO_RUN_STATUS: Record<GenStatus, RunStatus> = {
  queued: "queued",
  generating: "running",
  ready: "done",
  failed: "failed",
  cancelled: "cancelled",
};

export const INTERRUPTED_PREFIX = "Interrupted";

export function runStatusFromCard(status: GenStatus, error?: string): RunStatus {
  if (status === "failed" && error?.startsWith(INTERRUPTED_PREFIX)) return "interrupted";
  return GEN_STATUS_TO_RUN_STATUS[status];
}
