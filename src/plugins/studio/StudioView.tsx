/**
 * The Studio tab (Phase 9, P9.1/P9.2): left — the ready-video pool of the
 * open canvas as poster cards (multi-select: click, Ctrl toggles, Shift
 * ranges); right — the project's sequences and the active sequence's clips
 * (reorder by pointer drag or the arrows — both dispatch studio.moveClip).
 * Every mutation goes through run("studio.*" | "view.revealNode"); the store
 * holds only UI-local selection, so state survives tab switches.
 */
import { useState, type MouseEvent } from "react";
import { ArrowDown, ArrowUp, Clapperboard, Crosshair, GripVertical, Pencil, Play, Plus, Trash2, X } from "lucide-react";
import { run } from "../../commands/ui";
import { usePosterUrl } from "../../media/posterUrls";
import { useMediaUrl } from "../../media/useMediaUrl";
import { useVideoSlot } from "../../media/useVideoSlot";
import { formatDuration } from "../../utils/format";
import type { PoolEntry } from "../../kernel/media/pool";
import { startRowDrag } from "./rowDrag";
import { useStudio, sequenceDuration, type Sequence, type SequenceClip } from "./store";

const dur = (sec: number | undefined, requested: boolean): string => (sec == null ? "" : `${requested ? "~" : ""}${formatDuration(sec)}`);

function PoolCard({ e }: { e: PoolEntry }) {
  const selected = useStudio((s) => s.selected.includes(e.nodeId));
  const [hovered, setHovered] = useState(false);
  const posterUrl = usePosterUrl(e.meta.posterKey);
  const liveSrc = useMediaUrl(hovered ? e.handle : null); // resolves lazily, only while hovered (rule 5)
  useVideoSlot("studio.hover", hovered && !!liveSrc); // rule 6
  const ratio = e.meta.width && e.meta.height ? `${e.meta.width} / ${e.meta.height}` : "9 / 16";
  const onClick = (ev: MouseEvent) => useStudio.getState().select(e.nodeId, ev.ctrlKey || ev.metaKey ? "toggle" : ev.shiftKey ? "range" : "one");
  return (
    <div className={`studio-card ${selected ? "on" : ""}`} onClick={onClick} onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
      <div className="lib-thumb" style={{ aspectRatio: ratio }}>
        {posterUrl ? <img src={posterUrl} alt="" loading="lazy" decoding="async" draggable={false} /> : <div className="lib-thumb-empty" />}
        {hovered && liveSrc && <video className="hoverv on" src={liveSrc} muted autoPlay loop playsInline />}
        {e.meta.durationSec != null && (
          <span className="dur" title={e.nodeType === "genVideo" ? "~ the length you asked for — the generated file itself was not measured" : "measured from the file"}>
            {dur(e.meta.durationSec, e.nodeType === "genVideo")}
          </span>
        )}
        <button
          className="panel-btn studio-reveal"
          title="Reveal on canvas"
          onClick={(ev) => {
            ev.stopPropagation();
            void run("view.revealNode", { nodeId: e.nodeId });
          }}
        >
          <Crosshair size={11} />
        </button>
      </div>
      <div className="studio-card-name ell" title={e.name}>
        {e.name}
      </div>
    </div>
  );
}

function ClipRow({ seq, clip, index, count }: { seq: Sequence; clip: SequenceClip; index: number; count: number }) {
  const poster = usePosterUrl(clip.posterKey);
  const mv = (to: number) => void run("studio.moveClip", { sequenceId: seq.id, from: index, to });
  return (
    <div className="seq-clip" data-index={index}>
      <span className="grip" title="Drag to reorder" onPointerDown={(ev) => startRowDrag(ev, { from: index, label: clip.name, rowSelector: ".seq-clip", onDrop: (from, to) => void run("studio.moveClip", { sequenceId: seq.id, from, to }) })}>
        <GripVertical size={12} />
      </span>
      {poster ? <img src={poster} alt="" draggable={false} /> : <span className="seq-clip-noposter" />}
      <span className="ell" title={clip.name}>
        {clip.name}
      </span>
      <span className="lib-note">{dur(clip.durationSec, clip.requested)}</span>
      <span className="grow" />
      {clip.nodeId && (
        <button className="panel-btn mini" title="Reveal on canvas" onClick={() => void run("view.revealNode", { nodeId: clip.nodeId })}>
          <Crosshair size={10} />
        </button>
      )}
      <button className="panel-btn mini" title="Move up" disabled={index === 0} onClick={() => mv(index - 1)}>
        <ArrowUp size={10} />
      </button>
      <button className="panel-btn mini" title="Move down" disabled={index === count - 1} onClick={() => mv(index + 1)}>
        <ArrowDown size={10} />
      </button>
      <button className="panel-btn mini" title="Remove from the sequence (the clip's bytes stay)" onClick={() => void run("studio.removeClip", { sequenceId: seq.id, index })}>
        <X size={10} />
      </button>
    </div>
  );
}

export function StudioView() {
  const pool = useStudio((s) => s.pool);
  const selected = useStudio((s) => s.selected);
  const sequences = useStudio((s) => s.sequences);
  const activeId = useStudio((s) => s.activeSequenceId);
  const playing = useStudio((s) => s.playing);
  const active = sequences.find((x) => x.id === activeId) ?? null;

  const addSelection = (sequenceId: string) => {
    void run("studio.addToSequence", { sequenceId, nodeIds: selected }).then((r) => r.ok && useStudio.getState().clearSelection());
  };
  const createFromSelection = () => {
    const name = window.prompt("Name the new sequence:", `Cut ${sequences.length + 1}`);
    if (!name) return;
    void run("studio.createSequence", { name, nodeIds: selected }).then((r) => r.ok && useStudio.getState().clearSelection());
  };

  return (
    <div className="studio-view">
      <div className="studio-pool">
        <div className="studio-pool-head">
          <span className="panel-title">
            <Clapperboard size={13} /> Pool
          </span>
          <span className="lib-note">
            {pool.length} ready clip{pool.length === 1 ? "" : "s"} on this canvas — clips join a sequence in the order you click them
            {pool.some((x) => x.nodeType === "genVideo") && <> · ~ = the length you asked for (the video file itself was not measured)</>}
          </span>
          <span className="grow" />
          {selected.length > 0 && (
            <>
              <span className="lib-note">{selected.length} selected</span>
              <button className="panel-btn" onClick={createFromSelection}>
                <Plus size={11} /> New sequence
              </button>
              {active && (
                <button className="panel-btn" onClick={() => addSelection(active.id)}>
                  Add to "{active.name}"
                </button>
              )}
              <button className="panel-btn" onClick={() => useStudio.getState().clearSelection()}>
                Clear
              </button>
            </>
          )}
        </div>
        {pool.length === 0 ? (
          <div className="lib-note">No ready videos on the open canvas yet — generate one (or drop a clip), and it appears here by itself.</div>
        ) : (
          <div className="studio-grid">
            {pool.map((e) => (
              <PoolCard key={e.nodeId} e={e} />
            ))}
          </div>
        )}
      </div>
      <div className="studio-side">
        <div className="panel-title">Sequences</div>
        {sequences.length === 0 && <div className="lib-note">Select clips in the pool and click "New sequence" — a sequence is a named, ordered cut you can play as one piece.</div>}
        {sequences.map((s) => (
          <button key={s.id} className={`dh-row ${s.id === activeId ? "on" : ""}`} onClick={() => useStudio.getState().setActiveSequence(s.id === activeId ? null : s.id)}>
            {s.name} <span className="dh-hit-snippet">{s.clips.length} clip{s.clips.length === 1 ? "" : "s"} · {(s.clips.some((c) => c.requested) ? "~" : "") + formatDuration(sequenceDuration(s))}</span>
          </button>
        ))}
        {active && (
          <div className="seq-panel">
            <div className="studio-pool-head">
              <span className="panel-title ell" title={active.name}>
                {active.name}
              </span>
              <span className="grow" />
              <button
                className="panel-btn mini"
                title="Rename"
                onClick={() => {
                  const name = window.prompt("Rename the sequence:", active.name);
                  if (name) void run("studio.renameSequence", { sequenceId: active.id, name });
                }}
              >
                <Pencil size={10} />
              </button>
              <button className="panel-btn" title="Play the whole sequence fullscreen — cancel in Processes or close the player" disabled={playing !== null || active.clips.length === 0} onClick={() => void run("studio.play", { sequenceId: active.id })}>
                <Play size={11} /> Play
              </button>
              <button
                className="panel-btn danger mini"
                title="Delete the sequence (its clips' bytes stay)"
                onClick={() => {
                  if (window.confirm(`Delete the sequence "${active.name}"? The clips themselves are untouched.`)) void run("studio.deleteSequence", { sequenceId: active.id });
                }}
              >
                <Trash2 size={10} />
              </button>
            </div>
            {active.clips.length === 0 && <div className="lib-note">Empty — select pool clips and "Add to".</div>}
            {active.clips.map((c, i) => (
              <ClipRow key={`${i}-${c.name}`} seq={active} clip={c} index={i} count={active.clips.length} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
