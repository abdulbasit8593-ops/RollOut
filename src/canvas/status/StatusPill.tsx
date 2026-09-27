/**
 * The one status pill (the node status standard, S4): a node's status drawn
 * from ONE presentation table (presentation.ts) — the Inspector's header
 * wears the `inline` variant today, the node shell hosts the `card` variant
 * once cards move onto it. A pill subscribes to its ONE node's run
 * (useNodeStatus) and renders nothing when the mode hides the state (a
 * healthy card: zero status DOM).
 *
 * Static by rule (R7): the progress glyph is a still ring, the progress bar
 * is a determinate width that changes only when the registry notifies —
 * no infinite animation, will-change or backdrop-filter. Cancel dispatches
 * `run.cancel` (I18) with the run's id when the view knows it, else the node.
 */
import type { Icon } from "@phosphor-icons/react/dist/lib/types";
import { CheckCircleIcon } from "@phosphor-icons/react/dist/csr/CheckCircle";
import { CircleNotchIcon } from "@phosphor-icons/react/dist/csr/CircleNotch";
import { ClockIcon } from "@phosphor-icons/react/dist/csr/Clock";
import { PlugsIcon } from "@phosphor-icons/react/dist/csr/Plugs";
import { ProhibitIcon } from "@phosphor-icons/react/dist/csr/Prohibit";
import { WarningIcon } from "@phosphor-icons/react/dist/csr/Warning";
import { WarningCircleIcon } from "@phosphor-icons/react/dist/csr/WarningCircle";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import { run } from "../../commands/ui";
import { nodeStatusPresentation, type StatusGlyph, type StatusMode } from "./presentation";
import { useNodeStatus, type LegacyRead } from "./useNodeStatus";

const GLYPHS: Record<Exclude<StatusGlyph, null>, Icon> = {
  clock: ClockIcon,
  progress: CircleNotchIcon,
  check: CheckCircleIcon,
  alert: WarningCircleIcon,
  ban: ProhibitIcon,
  plug: PlugsIcon,
  stall: WarningIcon,
};
const FILLED: ReadonlySet<StatusGlyph> = new Set(["check", "alert", "stall"]);

/** A presentation glyph as an icon. `spin` is for off-canvas chrome only (the Processes tab's running row). */
export function StatusGlyphIcon({ glyph, size = 11, spin = false }: { glyph: StatusGlyph; size?: number; spin?: boolean }) {
  if (!glyph) return null;
  const Glyph = GLYPHS[glyph];
  return <Glyph size={size} weight={FILLED.has(glyph) ? "fill" : "regular"} className={spin && glyph === "progress" ? "ico-spin" : undefined} aria-hidden />;
}

export interface StatusPillProps {
  nodeId: string;
  /** the node's `data.lastRun` as the caller already holds it */
  lastRun?: unknown;
  /** what the legacy read adapter read from the node's old status word (until S8) */
  legacy?: LegacyRead;
  hasMedia: boolean;
  mode: StatusMode;
  orphan?: "interrupted";
  variant: "card" | "inline";
}

export function StatusPill(p: StatusPillProps) {
  const view = useNodeStatus(p.nodeId, p.lastRun, { hasMedia: p.hasMedia, ...(p.orphan ? { orphan: p.orphan } : {}), ...(p.legacy ? { legacy: p.legacy } : {}) });
  const s = nodeStatusPresentation(view, p.mode);
  if (!s.show) return null;
  const title = s.detail ? `${s.label} — ${s.detail}` : s.label;
  return (
    <span className={`status-pill status-pill-${p.variant}`} data-tone={s.tone} title={title} role="status">
      <StatusGlyphIcon glyph={s.glyph} />
      <span className="status-pill-label ell">{s.label}</span>
      {s.progressPct !== undefined && (
        <span className="status-pill-bar" aria-hidden>
          <i style={{ width: `${s.progressPct}%` }} />
        </span>
      )}
      {s.showCancel && <CancelRunButton nodeId={p.nodeId} runId={view.runId} className="status-pill-cancel" size={10} />}
    </span>
  );
}

/** Cancel a node's live run (`run.cancel` — I18): by the run's id when the view knows it, else by the node. The pill and the card's status plate share it. */
export function CancelRunButton({ nodeId, runId, className, size = 10, label }: { nodeId: string; runId?: string; className: string; size?: number; label?: string }) {
  return (
    <button
      className={`${className} nodrag`}
      title="Cancel this run"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        void run("run.cancel", runId ? { runId } : { nodeId });
      }}
    >
      <XIcon size={size} weight="bold" />
      {label}
    </button>
  );
}
