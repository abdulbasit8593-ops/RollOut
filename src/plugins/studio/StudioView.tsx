/**
 * The Studio tab (Phase 9 → FP2-4 → the dock layout of 2026-09-13): CapCut's
 * layout by default — the MEDIA pane (the ready videos of the open canvas),
 * the DETAILS pane (the selected clip's properties) and the PLAYER across the
 * top, the TIMELINE across the bottom — drawn by the dock renderer from the
 * layout tree in `layout/store.ts`. A top bar holds the sequence picker on the
 * left and the LAYOUT picker on the right (presets; every pane can also be
 * dragged onto another to swap, and every divider resized). Every mutation
 * goes through run("studio.*" | "view.revealNode" | "history.*"); the stores
 * hold only UI state, so everything survives tab switches.
 */
import { useEffect, type MouseEvent } from "react";
import { FilmSlate } from "@phosphor-icons/react/dist/csr/FilmSlate";
import { LayoutIcon } from "@phosphor-icons/react/dist/csr/Layout";
import { ExportIcon } from "@phosphor-icons/react/dist/csr/Export";
import { PencilSimple } from "@phosphor-icons/react/dist/csr/PencilSimple";
import { Play } from "@phosphor-icons/react/dist/csr/Play";
import { Plus } from "@phosphor-icons/react/dist/csr/Plus";
import { TrashSimple } from "@phosphor-icons/react/dist/csr/TrashSimple";
import { run } from "../../commands/ui";
import { useApp } from "../../state/appStore";
import { formatDuration } from "../../utils/format";
import { useStudio } from "./store";
import { MediaPane } from "./mediaPane/MediaPane";
import { useTimeline } from "./timeline/store";
import { docDuration, type TimelineDoc } from "./timeline/model";
import { Preview } from "./timeline/Preview";
import { Properties } from "./timeline/Properties";
import { TimelineEditor } from "./timeline/TimelineEditor";
import { DockLayout } from "./layout/DockLayout";
import { useStudioLayout } from "./layout/store";
import { LAYOUT_PRESETS, type PaneId } from "./layout/model";

function NoSequence({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="lib-empty tl-empty">
      <div className="big">No sequence yet</div>
      <div>Select cards in Media and press New sequence — or make an empty one and add clips at the playhead.</div>
      <button className="panel-btn accent" style={{ margin: "14px auto 0" }} onClick={onCreate}>
        <Plus size={13} /> New sequence
      </button>
    </div>
  );
}

/** the top bar: the sequence picker (left) and the layout picker (right) */
function StudioTopBar({ active, docs, activeId, playing, onCreate }: { active: TimelineDoc | null; docs: TimelineDoc[]; activeId: string | null; playing: boolean; onCreate: () => void }) {
  const presetId = useStudioLayout((s) => s.presetId);
  const selection = useTimeline((s) => s.selection);
  // 2026-09-16: the export menu — the whole timeline or the selected clips; video + audio, video only, audio only
  const pickExport = (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const opts = (what: "timeline" | "selection") => [
      { label: "Video + audio", run: () => void run("studio.export", { what, include: "video+audio" }) },
      { label: "Video only", run: () => void run("studio.export", { what, include: "video" }) },
      { label: "Audio only (WAV)", run: () => void run("studio.export", { what, include: "audio" }) },
    ];
    useApp.getState().openCtxMenu({
      x: Math.round(r.right - 240),
      y: Math.round(r.bottom + 4),
      items: [
        { label: `Export the timeline${active?.inSec !== undefined && active?.outSec !== undefined ? " (In → Out)" : ""}`, children: opts("timeline") },
        ...(selection.length > 0 ? [{ label: `Export the selection (${selection.length} clip${selection.length === 1 ? "" : "s"})`, children: opts("selection") }] : []),
      ],
    });
  };
  const pickLayout = (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    useApp.getState().openCtxMenu({
      x: Math.round(r.right - 240),
      y: Math.round(r.bottom + 4),
      items: [
        ...LAYOUT_PRESETS.map((p) => ({ label: `${p.id === presetId ? "● " : ""}${p.name} — ${p.hint}`, run: () => void run("studio.setLayout", { preset: p.id }) })),
        { label: "Reset to the default layout", run: () => void run("studio.setLayout", { preset: "capcut" }) },
      ],
    });
  };
  return (
    <div className="studio-topbar">
      <FilmSlate size={14} />
      <select className="meta-input tl-seq-pick" value={activeId ?? ""} onChange={(e) => e.target.value && void run("studio.openSequence", { sequenceId: e.target.value })} title="Sequences of this project">
        {docs.length === 0 && <option value="">No sequence yet</option>}
        {docs.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name} · {formatDuration(docDuration(d))}
          </option>
        ))}
      </select>
      <button className="icon-btn" title="New sequence" onClick={onCreate}>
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
          <button className="icon-btn" title="Play the main track fullscreen — cancel in Processes or close the player" disabled={playing || docDuration(active) === 0} onClick={() => void run("studio.play", { sequenceId: active.id })}>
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
      <span className="grow" />
      {active && (
        <button className="panel-btn mini accent studio-export-btn" title="Export — the whole timeline or the selected clips; video + audio, video only, or audio only" disabled={docDuration(active) === 0} onClick={pickExport}>
          <ExportIcon size={13} /> Export
        </button>
      )}
      <button className="panel-btn mini studio-layout-btn" title="Layout — pick a preset; drag a panel's title onto another to swap, drag a divider to resize" onClick={pickLayout}>
        <LayoutIcon size={13} /> Layout{presetId ? ` · ${LAYOUT_PRESETS.find((p) => p.id === presetId)?.name ?? presetId}` : " · custom"}
      </button>
    </div>
  );
}

export function StudioView() {
  const selected = useStudio((s) => s.selected);
  const playing = useStudio((s) => s.playing);
  const docs = useTimeline((s) => s.docs);
  const activeId = useTimeline((s) => s.activeId);
  const active = docs.find((d) => d.id === activeId) ?? null;
  const root = useStudioLayout((s) => s.root);

  // the first sequence opens itself; a deleted active one falls back
  useEffect(() => {
    if (!active && docs.length > 0) useTimeline.getState().setActive(docs[0].id);
  }, [active, docs]);

  const create = () => {
    const name = window.prompt("Name the sequence", `Sequence ${docs.length + 1}`);
    if (!name) return;
    void run("studio.createSequence", { name, nodeIds: selected }).then((r) => r.ok && useStudio.getState().clearSelection());
  };

  const body = (pane: PaneId) => {
    switch (pane) {
      case "media":
        return <MediaPane active={active} onCreate={create} />;
      case "details":
        return active ? <Properties doc={active} /> : <div className="lib-note">No sequence — the selected clip's properties show here.</div>;
      case "player":
        return active ? <Preview doc={active} /> : <NoSequence onCreate={create} />;
      case "timeline":
        return active ? <TimelineEditor doc={active} /> : <div className="lib-note">No sequence yet.</div>;
    }
  };

  return (
    <div className="studio-view tl-layout">
      <StudioTopBar active={active} docs={docs} activeId={activeId} playing={playing !== null} onCreate={create} />
      <DockLayout root={root} panes={{ body }} />
    </div>
  );
}
