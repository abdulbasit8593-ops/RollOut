/**
 * The Storyboard's ONE player: one MediaView (src/media/MediaView.tsx, the
 * app's one preview box — I17) for the selected take, a file on disk or a
 * stored blob, and under it what made the take: the prompt, the model, the
 * settings, the references used and the cost. Like the Library pane, it yields
 * its video slot to the fullscreen viewer and whenever the Storyboard is not
 * the tab on show (the tab also unmounts then, which releases the slot). It
 * drives no clock: nothing else follows the Storyboard's playhead.
 *
 * Its buttons do what the keys do, as the person: `run` (source "ui", a
 * refusal toasts). A button whose command is not registered yet (a later part
 * of the harness) is disabled and says so.
 */
import { useMemo } from "react";
import { MediaView } from "../../../media/MediaView";
import { hasCommand, run } from "../../../commands/ui";
import { useApp } from "../../../state/appStore";
import type { Plan, Take } from "../../../kernel/protocol/harness";
import { PART_LABEL, selectedCell, type Selection, type SlotRow } from "./derive";
import { setMuted, useStoryboard } from "./storyboardStore";
import { redoWithNote } from "./actions";

/** the take as MediaView sees it: an asset-like node whose media is the take's handle */
function nodeOf(take: Take) {
  const h = take.handle;
  const media = !h ? {} : h.src === "blob" ? { blobKey: h.key } : h.src === "file" ? { path: h.path } : { path: h.url, ephemeral: true };
  const posterKey = typeof take.settings.posterKey === "string" ? take.settings.posterKey : undefined;
  return {
    id: take.id,
    type: "asset",
    data: { kind: take.kind, name: `${take.slotId} ${take.part} t${take.n}`, ...media, ...(posterKey ? { posterKey } : {}), width: take.width, height: take.height, durationSec: take.durationSec },
  };
}

const valueText = (v: unknown): string => (v === null || v === undefined ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));

function settingsText(s: Record<string, unknown>): string {
  const rows = Object.entries(s).filter(([k, v]) => k !== "posterKey" && v !== null && v !== undefined && v !== "");
  return rows.length ? rows.map(([k, v]) => `${k}: ${valueText(v)}`).join(" · ") : "—";
}

function costText(take: Take): string {
  const c = take.cost;
  if (!c) return "not recorded";
  if (c.amount === null) return `not priced${c.simulated ? " (simulated)" : ""}`;
  return `${c.amount} ${c.unit}${c.simulated ? " (simulated)" : ""}`;
}

function refsUsedText(plan: Plan, take: Take, takesById: ReadonlyMap<string, Take>): string {
  if (take.refsUsed.length === 0) return "none recorded";
  return take.refsUsed
    .map((id) => {
      const ref = plan.references.find((r) => r.id === id);
      if (ref) return `${ref.name} (${ref.role})`;
      const t = takesById.get(id);
      return t ? `${PART_LABEL[t.part].toLowerCase()} t${t.n} of ${t.slotId}` : id;
    })
    .join(", ");
}

function Btn({ name, label, keyHint, readOnly, onClick }: { name: string; label: string; keyHint: string; readOnly: boolean; onClick: () => void }) {
  const known = hasCommand(name);
  const why = !known ? "Arrives with the review commands (not in this build yet)." : readOnly ? "This plan is read-only: an imported kit is never changed." : `${label} (${keyHint})`;
  return (
    <button type="button" className="sb-btn" disabled={!known || readOnly} title={why} onClick={onClick}>
      {label} <kbd>{keyHint}</kbd>
    </button>
  );
}

export function Player({ plan, row, selection, onTab }: { plan: Plan; row: SlotRow | null; selection: Selection | null; onTab: boolean }) {
  const fsOpen = useApp((s) => s.fullscreen !== null);
  const muted = useStoryboard((s) => s.muted);
  const takes = useStoryboard((s) => s.takes);
  const takesById = useMemo(() => new Map(takes.map((t) => [t.id, t])), [takes]);
  const picked = row ? selectedCell(row, selection) : null;
  const take = picked?.cell.take ?? null;
  const node = useMemo(() => (take?.handle ? nodeOf(take) : null), [take]);

  const keys = <div className="sb-keys">A approve · R redo with a note · P pick · G open on canvas · ↑↓ slots · ←→ takes</div>;
  if (!row) {
    return (
      <aside className="sb-player">
        <div className="sb-none sb-player-empty">Select a slot (↓ or a click) to see its takes here.</div>
        {keys}
      </aside>
    );
  }
  if (!picked || !take) {
    return (
      <aside className="sb-player">
        <div className="sb-player-head">{row.id}</div>
        <div className="sb-none sb-player-empty">{row.parts.some((p) => p.takes.length > 0) ? "Pick a take (→ or a click)." : "This slot has no takes yet."}</div>
        {keys}
      </aside>
    );
  }
  const label = `${PART_LABEL[picked.part.part].toLowerCase()} take ${take.n} of ${row.id}`;
  return (
    <aside className="sb-player">
      <div className="sb-player-head">
        <b>{row.id}</b>
        {` · ${PART_LABEL[picked.part.part]} t${take.n}`}
        {picked.cell.badge ? <span className="sb-player-badge" data-tone={picked.cell.badge.kind} title={picked.cell.badge.title}>{picked.cell.badge.text}</span> : null}
      </div>
      <div className="sb-player-media">
        {node ? (
          <MediaView node={node} surface="storyboard.player" yieldSlot={fsOpen || !onTab} muted={muted} controls className="sb-media" />
        ) : (
          <div className="sb-none sb-player-empty">{take.status === "missing" ? "This take's file is missing — the kit says it is gone." : take.status === "failed" ? "This take failed: there is nothing to play." : "This take names no file."}</div>
        )}
      </div>
      <div className="sb-acts">
        <Btn name="plan.approve" label="Approve" keyHint="A" readOnly={plan.readOnly} onClick={() => void run("plan.approve", { takeId: take.id })} />
        <Btn name="plan.redo" label="Redo…" keyHint="R" readOnly={plan.readOnly} onClick={() => void redoWithNote(take.id, "ui", label)} />
        <Btn name="plan.pick" label="Pick" keyHint="P" readOnly={plan.readOnly} onClick={() => void run("plan.pick", { takeId: take.id })} />
        <Btn name="plan.showTake" label="Open on canvas" keyHint="G" readOnly={false} onClick={() => void run("plan.showTake", { takeId: take.id })} />
        {take.kind !== "image" ? (
          <button type="button" className="sb-btn" title={muted ? "Play with sound" : "Mute"} onClick={() => setMuted(!muted)}>
            {muted ? "Sound off" : "Sound on"}
          </button>
        ) : null}
      </div>
      <dl className="sb-facts">
        <dt>Prompt</dt>
        <dd className="sb-prompt">{take.prompt ?? row.slot.prompts[take.part] ?? "—"}</dd>
        <dt>Model</dt>
        <dd>{take.model ?? row.slot.models[take.part] ?? "—"}</dd>
        <dt>Settings</dt>
        <dd>{settingsText(take.settings)}</dd>
        <dt>References used</dt>
        <dd>{refsUsedText(plan, take, takesById)}</dd>
        <dt>Cost</dt>
        <dd>{costText(take)}</dd>
        <dt>Made</dt>
        <dd>{`${take.source}${take.provider ? ` · ${take.provider.id}` : ""} · ${new Date(take.createdAt).toLocaleString()}${take.runId ? ` · run ${take.runId}` : ""}`}</dd>
        {picked.cell.notes.length > 0 ? (
          <>
            <dt>Notes</dt>
            <dd>{picked.cell.notes.join(" · ")}</dd>
          </>
        ) : null}
      </dl>
      {keys}
    </aside>
  );
}
