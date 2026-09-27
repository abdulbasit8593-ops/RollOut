/**
 * The pending-work stream. Ingest probes and generation jobs announce
 * `work.pendingChanged { delta, reason }` here; ONE adapter (appStore.ts,
 * installed at module evaluation) folds the deltas into the `queuePending`
 * counter the shell bar and EmptyHint read. Delivery is SYNCHRONOUS on
 * purpose: the counter it replaced (`bumpQueue`) was synchronous, and tests
 * read `queuePending` right after an await (flowEngine.test.ts).
 */
import type { EventCtx } from "../protocol/events";
import { emitSync } from "./hub";

export type WorkReason = "ingest" | "gen";

export interface WorkPendingPayload {
  delta: number;
  reason: WorkReason;
}

export function workPending(delta: number, reason: WorkReason, ctx?: EventCtx): void {
  emitSync("work.pendingChanged", { delta, reason } satisfies WorkPendingPayload, ctx);
}
