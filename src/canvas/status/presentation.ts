/**
 * The one status presentation (the node status standard, S4): how a node's
 * status LOOKS, for every surface that shows one — the Navigator's dot, the
 * Inspector's inline pill, the Processes table and (once the node shell hosts
 * it) the card pill. PURE and React-free: it takes the view `nodeRunView`
 * built (src/kernel/runs/nodeView.ts) and returns TOKENS — a label, a tone,
 * a glyph name, an optional detail and progress — never CSS classes, so any
 * renderer (the DOM today, a canvas painter later) draws the same table.
 *
 *   view                    label                         tone     glyph     problems
 *   idle                    Idle                          neutral  -         hidden
 *   queued                  Queued / Queued · N ahead     muted    clock     shown
 *   running                 {verb} / {verb} 42%           busy     progress  shown
 *   running + unresponsive  Not responding                warn     stall     shown
 *   running + stalled       Stalled                       warn     stall     shown
 *   done                    Done / Done · {note}          ok       check     hidden
 *   failed                  Failed                        danger   alert     shown
 *   cancelled               Cancelled                     muted    ban       shown
 *   interrupted             Interrupted                   warn     plug      shown
 *   unknown                 Unknown state                 muted    -         shown
 *
 * Nothing here animates: `progress` is a static ring and progress is a
 * determinate bar whose width changes only when the registry notifies (R7).
 * The switch is exhaustive over NODE_STATUSES plus "unknown" — a new word
 * without a branch fails the type-check, and nothing here throws (I20).
 */
import type { NodeStatus } from "../../kernel/protocol/status";
import { nodeRunView, type NodeRunView } from "../../kernel/runs/nodeView";
import type { RunView } from "../../kernel/runs/runRegistry";

export type StatusTone = "neutral" | "busy" | "ok" | "warn" | "danger" | "muted";
export type StatusGlyph = "clock" | "progress" | "check" | "alert" | "ban" | "plug" | "stall" | null;
/** problems = only live / failed / cancelled / interrupted / unknown (media cards); always = also idle and done (tool cards, the Inspector) */
export type StatusMode = "problems" | "always";

export interface StatusPresentation {
  /** false = draw nothing (a healthy card renders zero status DOM) */
  show: boolean;
  label: string;
  tone: StatusTone;
  glyph: StatusGlyph;
  /** the longer words for a tooltip or a second line: the error, the progress note, the stall advice */
  detail?: string;
  /** 0..100 while running with a known percent — a determinate bar */
  progressPct?: number;
  /** a live, cancellable run: the surface offers Cancel (run.cancel {nodeId}) */
  showCancel: boolean;
  /** a live run: Run is disabled until it ends (the kernel would answer BUSY) */
  blocksRun: boolean;
}

export const STALLED_DETAIL = "No word for 2 min — cancel or wait";
export const UNRESPONSIVE_DETAIL = "The worker missed its heartbeats — cancel or wait";

const clampPct = (pct: number): number => Math.max(0, Math.min(100, Math.round(pct)));

type Look = Pick<StatusPresentation, "label" | "tone" | "glyph" | "detail" | "progressPct">;

function lookOf(v: NodeRunView): Look {
  const status: NodeStatus | "unknown" = v.status;
  // the flags speak for a live run before its status does: a worker's verdict first, then the read-time stall
  if (v.live && v.unresponsive) return { label: "Not responding", tone: "warn", glyph: "stall", detail: UNRESPONSIVE_DETAIL };
  if (v.live && v.stalled) return { label: "Stalled", tone: "warn", glyph: "stall", detail: STALLED_DETAIL };
  switch (status) {
    case "idle":
      return { label: "Idle", tone: "neutral", glyph: null };
    case "queued":
      return { label: v.ahead ? `Queued · ${v.ahead} ahead` : "Queued", tone: "muted", glyph: "clock" };
    case "running": {
      const verb = v.verb ?? "Running";
      const pct = typeof v.progress?.pct === "number" && Number.isFinite(v.progress.pct) ? clampPct(v.progress.pct) : undefined;
      return {
        label: pct !== undefined ? `${verb} ${pct}%` : verb,
        tone: "busy",
        glyph: "progress",
        ...(v.progress?.note ? { detail: v.progress.note } : {}),
        ...(pct !== undefined ? { progressPct: pct } : {}),
      };
    }
    case "done":
      return { label: v.note ? `Done · ${v.note}` : "Done", tone: "ok", glyph: "check" };
    case "failed":
      return { label: "Failed", tone: "danger", glyph: "alert", ...(v.error ? { detail: v.error } : {}) };
    case "cancelled":
      return { label: "Cancelled", tone: "muted", glyph: "ban" };
    case "interrupted":
      return { label: "Interrupted", tone: "warn", glyph: "plug", ...(v.error ? { detail: v.error } : {}) };
    case "unknown":
      return { label: "Unknown state", tone: "muted", glyph: null };
    default: {
      // exhaustive: a NodeStatus added to the vocabulary without a branch fails the type-check here
      const never: never = status;
      void never;
      return { label: "Unknown state", tone: "muted", glyph: null };
    }
  }
}

/** The presentation of one node's view. `problems` hides idle and done; `always` shows every state. Never throws. */
export function nodeStatusPresentation(v: NodeRunView, mode: StatusMode): StatusPresentation {
  const look = lookOf(v);
  const quiet = v.status === "idle" || v.status === "done";
  return {
    show: mode === "always" || !quiet,
    ...look,
    showCancel: v.live && v.cancellable,
    blocksRun: v.live,
  };
}

/** A run's presentation (the Processes table): the same table, through the same view a card's run gets. */
export function runStatusPresentation(r: RunView): StatusPresentation {
  return nodeStatusPresentation(nodeRunView(r.nodeId ?? "", r, undefined, { hasMedia: true }), "always");
}
