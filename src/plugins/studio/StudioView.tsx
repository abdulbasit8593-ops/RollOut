/**
 * The Studio tab (Phase 9 → FP2-4 → the dock layout of 2026-09-13): CapCut's
 * layout by default — the MEDIA pane (the ready videos of the open canvas),
 * the DETAILS pane (the selected clip's properties) and the PLAYER across the
 * top, the TIMELINE across the bottom — drawn by the dock renderer from the
 * layout tree in `layout/store.ts`. 2026-09-17: the top bar is gone — the
 * sequence TABS sit at the top of the Timeline pane (CapCut's row), the + at
 * the toolbar's start makes a timeline, Export and Layout are icons at the
 * toolbar's tail. Every mutation
 * goes through run("studio.*" | "view.revealNode" | "history.*"); the stores
 * hold only UI state, so everything survives tab switches.
 */
import { useEffect, useMemo } from "react";
import { Plus } from "@phosphor-icons/react/dist/csr/Plus";
import { run } from "../../commands/ui";
import { useStudio } from "./store";
import { useApp } from "../../state/appStore";
import { manifest } from "./manifest";

const TAB_ID = manifest.contributes.tabs![0].id;
import { useCanvas } from "../../state/canvasStore";
import { MediaPane } from "./mediaPane/MediaPane";
import { SequenceTabs, nextSequenceName } from "./SequenceTabs";
import { listedCanvasSequences, studioSequencesOf } from "./canvasSequences";
import { orderWithSubs } from "./subCompositions";
import { useTimeline } from "./timeline/store";
import { Preview } from "./timeline/Preview";
import { Properties } from "./timeline/Properties";
import { TimelineEditor } from "./timeline/TimelineEditor";
import { DockLayout } from "./layout/DockLayout";
import { useStudioLayout } from "./layout/store";
import type { PaneId } from "./layout/model";

function NoSequence({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="lib-empty tl-empty">
      <div className="big">No timeline yet</div>
      <div>Press + at the start of the timeline's toolbar (or here) — a new timeline gets a name of its own; drag Media cards onto it.</div>
      <button className="panel-btn accent" style={{ margin: "14px auto 0" }} onClick={onCreate}>
        <Plus size={13} /> New timeline
      </button>
    </div>
  );
}

export function StudioView() {
  const selected = useStudio((s) => s.selected);
  const allDocs = useTimeline((s) => s.docs);
  // 2026-09-17: the Studio's own sequences first, then the canvas's (sequence cards, cards' own timelines) — every one editable here; the tab marks the canvas ones
  const canvasId = useCanvas((s) => s.id);
  const seqCardKey = useCanvas((s) => s.nodes.filter((n) => typeof (n.data as { sequenceId?: unknown }).sequenceId === "string").map((n) => `${n.id}:${(n.data as { sequenceId: string }).sequenceId}`).join(","));
  const closed = useStudio((s) => s.closedSeqIds);
  const onStudio = useApp((s) => s.view === TAB_ID); // 2026-09-18: this player drives the transport only while the Studio tab shows
  const docs = useMemo(() => {
    const nodes = (seqCardKey ? seqCardKey.split(",") : []).map((pair) => ({ id: pair.split(":")[0], data: { sequenceId: pair.split(":")[1] } }));
    // 2026-09-18: never a clip's transient preview, never junk, not a closed tab; 2026-09-20: an opened compound's tab right after its timeline's
    return orderWithSubs([...studioSequencesOf(allDocs), ...listedCanvasSequences(allDocs, { canvasId, nodes }).filter((d) => !closed.includes(d.id))]);
  }, [allDocs, canvasId, seqCardKey, closed]);
  const activeId = useTimeline((s) => s.activeId);
  const active = docs.find((d) => d.id === activeId) ?? null;
  const root = useStudioLayout((s) => s.root);

  // the first sequence opens itself; a deleted active one falls back
  useEffect(() => {
    if (active) {
      useStudio.setState({ lastStudioSeq: active.id });
      return;
    }
    const last = useStudio.getState().lastStudioSeq;
    const next = docs.find((d) => d.id === last) ?? docs[0];
    if (next) useTimeline.getState().setActive(next.id);
  }, [active, docs]);

  // 2026-09-17: CapCut's +: a new timeline named for the user ("Timeline 01" …), opened at once; the Media selection rides in
  const create = () => {
    const name = nextSequenceName(allDocs.map((d) => d.name));
    void run("studio.createSequence", { name, nodeIds: selected }).then((r) => {
      if (!r.ok) return;
      useStudio.getState().clearSelection();
      useTimeline.getState().setActive((r.value as { id: string }).id);
    });
  };

  const body = (pane: PaneId) => {
    switch (pane) {
      case "media":
        return <MediaPane />;
      case "details":
        return active ? <Properties doc={active} /> : <div className="lib-note">No sequence — the selected clip's properties show here.</div>;
      case "player":
        return active ? <Preview doc={active} active={onStudio} /> : <NoSequence onCreate={create} />;
      case "timeline":
        return (
          <div className="tl-pane">
            <SequenceTabs docs={docs} activeId={activeId} onCreate={create} />
            {active ? <TimelineEditor doc={active} variant="studio" onNewSequence={create} /> : <NoSequence onCreate={create} />}
          </div>
        );
    }
  };

  return (
    <div className="studio-view tl-layout">
      <DockLayout root={root} panes={{ body }} />
    </div>
  );
}
