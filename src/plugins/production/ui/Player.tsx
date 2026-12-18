/**
 * The Storyboard's right-hand inspector & player: one MediaView displaying the
 * selected take in its full 9:16 (or plan) aspect ratio without cropping,
 * review actions, the slot's "Built from" references with thumbnails (moved
 * from the storyboard rows), and prompt/metadata details.
 */
import { useId, useMemo, useState } from "react";
import { hasCommand, run } from "../../../commands/ui";
import { PRIORITY } from "../../../kernel/media/scheduler";
import type { Plan, Reference, Take } from "../../../kernel/protocol/harness";
import { usePicture } from "../../../media/card/usePicture";
import { MediaView } from "../../../media/MediaView";
import { toMediaSrc } from "../../../platform/platform";
import { useApp } from "../../../state/appStore";
import { redoWithNote } from "./actions";
import { aspectOf, PART_LABEL, selectedCell, type RefCell, type Selection, type SlotRow } from "./derive";
import { setMuted, useStoryboard } from "./storyboardStore";

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;

/** Fallback pixel dimensions matching an aspect ratio so MediaView never defaults an unprobed 9:16 image to 3:4. */
function dimsForAspect(ar: number): { width: number; height: number } {
  const safe = Number.isFinite(ar) && ar > 0.1 && ar < 10 ? ar : 9 / 16;
  if (safe < 1) return { width: Math.round(1600 * safe), height: 1600 };
  if (safe > 1) return { width: 1600, height: Math.round(1600 / safe) };
  return { width: 1200, height: 1200 };
}

/** the take as MediaView sees it: an asset-like node whose media is the take's handle */
function nodeOf(take: Take, planAspect: number) {
  const h = take.handle;
  const media = !h ? {} : h.src === "blob" ? { blobKey: h.key } : h.src === "file" ? { path: h.path } : { path: h.url, ephemeral: true };
  const posterKey = typeof take.settings.posterKey === "string" ? take.settings.posterKey : undefined;
  const settingAspect = typeof take.settings.aspect === "string" ? aspectOf(take.settings.aspect) : planAspect;
  const hasDims = Boolean(take.width && take.height && take.width > 0 && take.height > 0);
  const dims = hasDims ? { width: take.width, height: take.height } : dimsForAspect(settingAspect);
  return {
    id: take.id,
    type: "asset",
    data: {
      kind: take.kind,
      name: `${take.slotId} ${take.part} t${take.n}`,
      ...media,
      ...(posterKey ? { posterKey } : {}),
      ...dims,
      durationSec: take.durationSec,
    },
  };
}

const valueText = (v: unknown): string => (v === null || v === undefined ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));

function settingsText(s: Record<string, unknown>): string {
  const rows = Object.entries(s).filter(([k, v]) => k !== "posterKey" && v !== null && v !== undefined && v !== "");
  return rows.length ? rows.map(([k, v]) => `${k}: ${valueText(v)}`).join(" · ") : "";
}

function costText(take: Take): string {
  const c = take.cost;
  if (!c) return "";
  if (c.amount === null) return `not priced${c.simulated ? " (simulated)" : ""}`;
  return `${c.amount} ${c.unit}${c.simulated ? " (simulated)" : ""}`;
}

function refsUsedText(plan: Plan, take: Take, takesById: ReadonlyMap<string, Take>): string {
  if (take.refsUsed.length === 0) return "";
  return take.refsUsed
    .map((id) => {
      const ref = plan.references.find((r) => r.id === id);
      if (ref) return `${ref.name} (${ref.role})`;
      const t = takesById.get(id);
      return t ? `${PART_LABEL[t.part].toLowerCase()} t${t.n} of ${t.slotId}` : id;
    })
    .join(", ");
}

function RefThumb({ reference, name }: { reference: Reference | undefined; name: string }) {
  const uid = useId();
  const h = reference?.handle;
  const blobKey = h?.src === "blob" ? h.key : null;
  const pic = usePicture(blobKey, { tier: "thumb", owner: `storyboard.ref:${reference?.id ?? uid}:${uid}`, priority: PRIORITY.visible });
  const fileUrl = useMemo(() => {
    if (!h) return null;
    if (h.src === "file" && IMAGE_EXT.test(h.path)) return toMediaSrc(h.path);
    if (h.src === "ephemeral" && IMAGE_EXT.test(h.url)) return h.url;
    return null;
  }, [h]);
  const [failed, setFailed] = useState<string | null>(null);
  const src = pic.url ?? fileUrl;
  const initials = name.replace(/^@/, "").slice(0, 2).toUpperCase() || "RF";

  return (
    <div className="sb-built-thumb">
      {src && src !== failed ? (
        <img src={src} alt={name} loading="lazy" draggable={false} onError={() => setFailed(src)} />
      ) : (
        <span>{initials}</span>
      )}
    </div>
  );
}

function BuiltFromSection({ plan, refs }: { plan: Plan; refs: readonly RefCell[] }) {
  return (
    <section className="sb-section sb-built">
      <div className="sb-sec-head">
        <span>Built from</span>
        <em>{refs.length}</em>
      </div>
      {refs.length === 0 ? (
        <div className="sb-none">No references attached to this slot.</div>
      ) : (
        <div className="sb-built-list">
          {refs.map((r, i) => {
            const full = plan.references.find((x) => x.id === r.refId);
            return (
              <div
                key={`${r.refId}:${i}`}
                className={`sb-built-item${r.missing ? " is-missing" : ""}`}
                title={r.missing ? `${r.refId}: missing from plan` : `${r.name} (${r.role})`}
              >
                <RefThumb reference={full} name={r.name} />
                <div className="sb-built-copy">
                  <span className="sb-built-name">{r.name}</span>
                  <div className="sb-built-meta">
                    <span className="sb-role-pill">{r.role}</span>
                    {r.missing ? <span className="sb-role-pill is-missing">missing</span> : null}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function Btn({
  name,
  label,
  keyHint,
  tone,
  readOnly,
  onClick,
}: {
  name: string;
  label: string;
  keyHint: string;
  tone?: "ok" | "danger";
  readOnly: boolean;
  onClick: () => void;
}) {
  const known = hasCommand(name);
  const why = !known ? "Not available in this build." : readOnly ? "This plan is read-only." : `${label} (${keyHint})`;
  return (
    <button type="button" className={`sb-btn${tone ? ` tone-${tone}` : ""}`} disabled={!known || readOnly} title={why} onClick={onClick}>
      {label} <kbd>{keyHint}</kbd>
    </button>
  );
}

export function Player({ plan, row, selection, onTab }: { plan: Plan; row: SlotRow | null; selection: Selection | null; onTab: boolean }) {
  const fsOpen = useApp((s) => s.fullscreen !== null);
  const muted = useStoryboard((s) => s.muted);
  const takes = useStoryboard((s) => s.takes);
  const takesById = useMemo(() => new Map(takes.map((t) => [t.id, t])), [takes]);
  const planAspect = useMemo(() => aspectOf(plan.playbook.frozen.format.aspect), [plan]);
  const picked = row ? selectedCell(row, selection) : null;
  const take = picked?.cell.take ?? null;
  const node = useMemo(() => (take?.handle ? nodeOf(take, planAspect) : null), [take, planAspect]);

  const keys = <div className="sb-keys">A approve · R redo · P pick · G open on canvas · ↑↓ slots · ←→ takes</div>;

  if (!row) {
    return (
      <aside className="sb-player">
        <div className="sb-player-empty">Select a scene to inspect its full 9:16 preview and references.</div>
        {keys}
      </aside>
    );
  }

  if (!picked || !take) {
    return (
      <aside className="sb-player">
        <div className="sb-player-head">
          <span className="sb-id">{row.id}</span>
          <span className="sb-player-sub">{row.kindLabel}</span>
        </div>
        <div className="sb-player-empty">{row.parts.some((p) => p.takes.length > 0) ? "Select a take to preview it here." : "This slot has no takes yet."}</div>
        <BuiltFromSection plan={plan} refs={row.refs} />
        {keys}
      </aside>
    );
  }

  const label = `${PART_LABEL[picked.part.part].toLowerCase()} take ${take.n} of ${row.id}`;
  const prompt = take.prompt ?? row.slot.prompts[take.part] ?? "";
  const model = take.model ?? row.slot.models[take.part] ?? "";
  const settings = settingsText(take.settings);
  const refsUsed = refsUsedText(plan, take, takesById);
  const cost = costText(take);

  return (
    <aside className="sb-player">
      <div className="sb-player-head">
        <span className="sb-id">{row.id}</span>
        <span className="sb-player-sub">{`${PART_LABEL[picked.part.part]} · Take ${take.n}`}</span>
        <span className="sb-grow" />
        {picked.cell.badge ? (
          <span className="sb-player-badge" data-tone={picked.cell.badge.kind} title={picked.cell.badge.title}>
            {picked.cell.badge.text}
          </span>
        ) : null}
      </div>

      <div className="sb-player-media">
        {node ? (
          <MediaView node={node} surface="storyboard.player" yieldSlot={fsOpen || !onTab} muted={muted} controls className="sb-media" />
        ) : (
          <div className="sb-player-empty">
            {take.status === "missing" ? "This take's file is missing on disk." : take.status === "failed" ? "This take failed to generate." : "This take has no file attached."}
          </div>
        )}
      </div>

      <div className="sb-acts">
        <Btn name="plan.approve" label="Approve" keyHint="A" tone="ok" readOnly={plan.readOnly} onClick={() => void run("plan.approve", { takeId: take.id })} />
        <Btn name="plan.redo" label="Redo…" keyHint="R" tone="danger" readOnly={plan.readOnly} onClick={() => void redoWithNote(take.id, "ui", label)} />
        <Btn name="plan.pick" label="Pick" keyHint="P" readOnly={plan.readOnly} onClick={() => void run("plan.pick", { takeId: take.id })} />
        <Btn name="plan.showTake" label="Canvas" keyHint="G" readOnly={false} onClick={() => void run("plan.showTake", { takeId: take.id })} />
        {take.kind !== "image" ? (
          <button type="button" className="sb-btn" title={muted ? "Play with sound" : "Mute"} onClick={() => setMuted(!muted)}>
            {muted ? "Sound off" : "Sound on"}
          </button>
        ) : null}
      </div>

      <BuiltFromSection plan={plan} refs={row.refs} />

      {prompt ? (
        <section className="sb-section">
          <div className="sb-sec-head">
            <span>Prompt</span>
          </div>
          <div className="sb-prompt">{prompt}</div>
        </section>
      ) : null}

      <section className="sb-section">
        <div className="sb-sec-head">
          <span>Details</span>
        </div>
        <dl className="sb-facts">
          {model ? (
            <>
              <dt>Model</dt>
              <dd>{model}</dd>
            </>
          ) : null}
          {settings ? (
            <>
              <dt>Settings</dt>
              <dd>{settings}</dd>
            </>
          ) : null}
          {refsUsed ? (
            <>
              <dt>Refs used</dt>
              <dd>{refsUsed}</dd>
            </>
          ) : null}
          {cost ? (
            <>
              <dt>Cost</dt>
              <dd>{cost}</dd>
            </>
          ) : null}
          <dt>Created</dt>
          <dd>{`${take.source}${take.provider ? ` · ${take.provider.id}` : ""} · ${new Date(take.createdAt).toLocaleString()}`}</dd>
          {picked.cell.notes.length > 0 ? (
            <>
              <dt>Notes</dt>
              <dd>{picked.cell.notes.join(" · ")}</dd>
            </>
          ) : null}
        </dl>
      </section>

      {keys}
    </aside>
  );
}
