/**
 * The Studio tab (Phase 9 → FP2-4): CapCut's layout — the POOL (the ready
 * videos of the open canvas) top left, the PREVIEW window top right with the
 * selected clip's properties under it, and the TIMELINE across the bottom.
 * Every mutation goes through run("studio.*" | "view.revealNode" |
 * "history.*"); the stores hold only UI state, so everything survives tab
 * switches.
 */
import { useEffect, useState, type MouseEvent } from "react";
import { Crosshair } from "@phosphor-icons/react/dist/csr/Crosshair";
import { FilmSlate } from "@phosphor-icons/react/dist/csr/FilmSlate";
import { PencilSimple } from "@phosphor-icons/react/dist/csr/PencilSimple";
import { Play } from "@phosphor-icons/react/dist/csr/Play";
import { Plus } from "@phosphor-icons/react/dist/csr/Plus";
import { TrashSimple } from "@phosphor-icons/react/dist/csr/TrashSimple";
import { X } from "@phosphor-icons/react/dist/csr/X";
import { run } from "../../commands/ui";
import { usePosterUrl } from "../../media/posterUrls";
import { useMediaUrl } from "../../media/useMediaUrl";
import { useVideoSlot } from "../../media/useVideoSlot";
import { formatDuration } from "../../utils/format";
import type { PoolEntry } from "../../kernel/media/pool";
import { useStudio } from "./store";
import { useTimeline } from "./timeline/store";
import { docDuration } from "./timeline/model";
import { Preview } from "./timeline/Preview";
import { Properties } from "./timeline/Properties";
import { TimelineEditor } from "./timeline/TimelineEditor";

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
    <div className={`studio-card ${selected ? "on" : ""}`} onClick={onClick} onDoubleClick={() => void run("studio.addClips", { nodeIds: [e.nodeId] })} onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)} title="Click to select · double-click to add to the end of the main track">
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

export function StudioView() {
  const pool = useStudio((s) => s.pool);
  const selected = useStudio((s) => s.selected);
  const playing = useStudio((s) => s.playing);
  const docs = useTimeline((s) => s.docs);
  const activeId = useTimeline((s) => s.activeId);
  const active = docs.find((d) => d.id === activeId) ?? null;
  const playhead = useTimeline((s) => s.transport.playheadSec);

  // the first sequence opens itself; a deleted active one falls back
  useEffect(() => {
    if (!active && docs.length > 0) useTimeline.getState().setActive(docs[0].id);
  }, [active, docs]);

  const addSelected = () => {
    if (!active) return create();
    void run("studio.addClips", { sequenceId: active.id, nodeIds: selected, atSec: playhead }).then((r) => r.ok && useStudio.getState().clearSelection());
  };
  const create = () => {
    const name = window.prompt("Name the sequence", `Sequence ${docs.length + 1}`);
    if (!name) return;
    void run("studio.createSequence", { name, nodeIds: selected }).then((r) => r.ok && useStudio.getState().clearSelection());
  };

  return (
    <div className="studio-view tl-layout">
      <div className="tl-top">
        <section className="tl-pool">
          <div className="panel-head">
            <span className="grow">Pool — ready videos of the open canvas</span>
            <em>{pool.length}</em>
          </div>
          {pool.length === 0 ? (
            <div className="lib-note">Generate or import a video on the canvas — it appears here when it is ready.</div>
          ) : (
            <div className="studio-grid">
              {pool.map((e) => (
                <PoolCard key={e.nodeId} e={e} />
              ))}
            </div>
          )}
          <div className="studio-bar">
            <span className="grow">{selected.length ? `${selected.length} selected` : "click cards · Ctrl toggles · Shift ranges · double-click adds"}</span>
            {selected.length > 0 && (
              <>
                <button className="panel-btn" onClick={() => useStudio.getState().clearSelection()}>
                  <X size={12} /> Clear
                </button>
                <button className="panel-btn accent" title={active ? "Add the selected cards to the timeline at the playhead" : "Create a sequence from the selected cards"} onClick={addSelected}>
                  <Plus size={12} /> {active ? "Add at the playhead" : "New sequence"}
                </button>
              </>
            )}
          </div>
        </section>
        <section className="tl-right">
          <div className="panel-head tl-seq-head">
            <FilmSlate size={14} />
            <select className="meta-input tl-seq-pick" value={activeId ?? ""} onChange={(e) => e.target.value && void run("studio.openSequence", { sequenceId: e.target.value })} title="Sequences of this project">
              {docs.length === 0 && <option value="">No sequence yet</option>}
              {docs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} · {formatDuration(docDuration(d))}
                </option>
              ))}
            </select>
            <button className="icon-btn" title="New sequence" onClick={create}>
              <Plus size={13} />
            </button>
            {active && (
              <>
                <button
                  className="icon-btn"
                  title="Rename"
                  onClick={() => {
                    const name = window.prompt("Rename the sequence", active.name);
                    if (name) void run("studio.renameSequence", { sequenceId: active.id, name });
                  }}
                >
                  <PencilSimple size={13} />
                </button>
                <button className="icon-btn" title="Play the main track fullscreen — cancel in Processes or close the player" disabled={playing !== null || docDuration(active) === 0} onClick={() => void run("studio.play", { sequenceId: active.id })}>
                  <Play size={13} />
                </button>
                <button
                  className="icon-btn"
                  title="Delete this sequence"
                  onClick={() => {
                    if (window.confirm(`Delete the sequence "${active.name}"? The clips themselves are untouched.`)) void run("studio.deleteSequence", { sequenceId: active.id });
                  }}
                >
                  <TrashSimple size={13} />
                </button>
              </>
            )}
          </div>
          {active ? (
            <>
              <Preview doc={active} />
              <Properties doc={active} />
            </>
          ) : (
            <div className="lib-empty tl-empty">
              <div className="big">No sequence yet</div>
              <div>Select cards in the pool and press New sequence — or make an empty one and add clips at the playhead.</div>
              <button className="panel-btn accent" style={{ margin: "14px auto 0" }} onClick={create}>
                <Plus size={13} /> New sequence
              </button>
            </div>
          )}
        </section>
      </div>
      {active && <TimelineEditor doc={active} />}
    </div>
  );
}
