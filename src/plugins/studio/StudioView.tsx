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
import { hasCommand, run } from "../../commands/ui";
import { canonicalPath } from "../../kernel/media/probeCache";
import { useDocs } from "../../docs/docsStore";
import { useProjects } from "../../projects/projectsStore";
import { initStudio, loadSequences, useStudio } from "./store";
import { useApp } from "../../state/appStore";
import { manifest } from "./manifest";

const TAB_ID = manifest.contributes.tabs![0].id;
const seededKey = (projectId: string): string => `bcv:studio-fe-seeded:${projectId}`;

function frameOfAspect(aspect: string | undefined): { width: number; height: number } {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[:x/]\s*(\d+(?:\.\d+)?)\s*$/.exec(aspect ?? "");
  const w = m ? Number(m[1]) : 9;
  const h = m ? Number(m[2]) : 16;
  if (!(w > 0 && h > 0)) return { width: 1080, height: 1920 };
  if (w < h) return { width: 1080, height: Math.max(16, Math.round((1080 * h) / w)) };
  if (w > h) return { width: Math.max(16, Math.round((1080 * w) / h)), height: 1080 };
  return { width: 1080, height: 1080 };
}
import { useCanvas } from "../../state/canvasStore";
import { useStructureDerived } from "../../state/useCanvasIndex";
import { MediaPane } from "./mediaPane/MediaPane";
import { SequenceTabs, nextSequenceName } from "./SequenceTabs";
import { listedCanvasSequences, seqCardFold, seqCardsOf, studioSequencesOf } from "./canvasSequences";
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
  const seqCardKey = useStructureDerived(seqCardFold, []); // the graph index: once per structure change, never per drag frame
  const closed = useStudio((s) => s.closedSeqIds);
  const onStudio = useApp((s) => s.view === TAB_ID); // 2026-09-18: this player drives the transport only while the Studio tab shows
  const docs = useMemo(() => {
    const nodes = seqCardsOf(seqCardKey);
    // 2026-09-18: never a clip's transient preview, never junk, not a closed tab; 2026-09-20: an opened compound's tab right after its timeline's
    return orderWithSubs([...studioSequencesOf(allDocs), ...listedCanvasSequences(allDocs, { canvasId, nodes }).filter((d) => !closed.includes(d.id))]);
  }, [allDocs, canvasId, seqCardKey, closed]);
  const activeId = useTimeline((s) => s.activeId);
  const active = docs.find((d) => d.id === activeId) ?? null;
  const root = useStudioLayout((s) => s.root);

  const activeProject = useProjects((s) => s.activeId);
  const docsReady = useDocs((s) => s.ready);
  const projectDocs = useDocs((s) => s.docs);

  // If an already-imported project has a final edit and no Studio timeline yet, place it once automatically.
  useEffect(() => {
    if (!activeProject || !docsReady || !hasCommand("studio.createSequenceFromMedia")) return;
    try {
      if (typeof localStorage !== "undefined" && localStorage.getItem(seededKey(activeProject)) === "1") return;
    } catch {
      /* ignore storage errors */
    }
    const kit = Object.values(projectDocs).find((d) => d.projectId === activeProject && d.kit)?.kit;
    if (!kit) return;
    const fe = kit.finalEdit;
    const cutPath = fe.cutExists && fe.cutAbsPath ? fe.cutAbsPath : fe.externalCutExists && fe.externalCut ? fe.externalCut : null;
    const clips = cutPath
      ? [
          {
            handle: { src: "file" as const, path: canonicalPath(cutPath.replace(/\\/g, "/")) },
            kind: "video" as const,
            label: "Final edit",
            ...(fe.duration > 0 ? { durationSec: fe.duration } : {}),
          },
        ]
      : !fe.notCompletedHere
        ? fe.shots
            .filter((s) => Boolean(s.videoAbsPath))
            .map((s) => ({
              handle: { src: "file" as const, path: canonicalPath(s.videoAbsPath!.replace(/\\/g, "/")) },
              kind: "video" as const,
              label: s.id,
              ...(s.seconds > 0 ? { durationSec: s.seconds } : {}),
            }))
        : [];
    if (clips.length === 0) return;

    let cancelled = false;
    void (async () => {
      await initStudio();
      await loadSequences();
      if (cancelled || useProjects.getState().activeId !== activeProject) return;
      if (studioSequencesOf(useTimeline.getState().docs).length > 0) return;
      try {
        if (typeof localStorage !== "undefined") localStorage.setItem(seededKey(activeProject), "1");
      } catch {
        /* ignore */
      }
      const { width, height } = frameOfAspect(kit.aspect);
      const r = await run("studio.createSequenceFromMedia", { projectId: activeProject, name: "Final edit", width, height, clips, open: false });
      if (r.ok && !cancelled && useProjects.getState().activeId === activeProject) {
        useTimeline.getState().setActive((r.value as { sequenceId: string }).sequenceId);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeProject, docsReady, projectDocs]);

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
    <div className="studio-view tl-layout" data-surface="studio.timeline">
      <DockLayout root={root} panes={{ body }} />
    </div>
  );
}
