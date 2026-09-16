/**
 * The timeline under the canvas (2026-09-17 — the Studio's `canvas-bottom`
 * panel, replacing the clip-timeline plugin): the selected video card's OWN
 * sequence (its clip on the main track, sound inside it; more tracks, drops,
 * every studio.* command) with the card's captions as a lane, a row of tabs
 * for this canvas's sequences (the cards' own, the free ones the + makes),
 * and a compact player. Ctrl+R shows / hides it; while it shows, the dock
 * toolbar makes room (CSS). It renders only on the Canvas tab, and it sets
 * the Studio store's active document while it shows — the Studio tab takes
 * it back when it shows.
 */
import { useEffect, useMemo, useRef } from "react";
import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown";
import { CaretUpIcon } from "@phosphor-icons/react/dist/csr/CaretUp";
import { FilmStripIcon } from "@phosphor-icons/react/dist/csr/FilmStrip";
import { StackIcon } from "@phosphor-icons/react/dist/csr/Stack";
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus";
import { run } from "../../commands/ui";
import { useApp } from "../../state/appStore";
import { canvasStore, useCanvas } from "../../state/canvasStore";
import { mediaTypeOf } from "../../kernel/registry/inspectorSections";
import { displayName } from "../../canvas/displayName";
import { formatDuration } from "../../utils/format";
import { useTimeline } from "./timeline/store";
import { docDuration, type TimelineDoc } from "./timeline/model";
import { TimelineEditor } from "./timeline/TimelineEditor";
import { Preview } from "./timeline/Preview";
import { poolDropSink } from "./timeline/poolDrag";
import { canvasSequencesOf, sequenceOfCard, useCanvasTimeline, wordsFor } from "./canvasSequences";
import { keyOf } from "../../shortcuts/keymap";

/** the card a canvas sequence stands for (its origin card), when it still exists */
function cardOf(doc: TimelineDoc) {
  return doc.origin?.nodeId ? canvasStore.getState().nodes.find((n) => n.id === doc.origin!.nodeId) : undefined;
}

function Tab({ doc, active }: { doc: TimelineDoc; active: boolean }) {
  const card = cardOf(doc);
  const label = card ? displayName({ id: card.id, type: card.type, data: card.data as Record<string, unknown> }, (i) => canvasStore.getState().nodes.find((n) => n.id === i)).text : doc.name;
  const menu = (e: React.MouseEvent) => {
    e.preventDefault();
    useApp.getState().openCtxMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        {
          label: "Rename",
          run: () => {
            const name = window.prompt("Rename the timeline", doc.name);
            if (name) void run("studio.renameSequence", { sequenceId: doc.id, name });
          },
        },
        ...(card ? [{ label: "Rebuild from the card (its trim and speed again)", run: () => void run("studio.openCanvasSequence", { nodeId: card.id, rebuild: true }) }] : []),
        { label: "Delete", danger: true, run: () => window.confirm(`Delete "${doc.name}"? The cards themselves are untouched.`) && void run("studio.deleteSequence", { sequenceId: doc.id }) },
      ],
    });
  };
  return (
    <div className={`seq-tab canvas-seq-tab${active ? " on" : ""}`} title={`${doc.name} · ${formatDuration(docDuration(doc))}${card ? " — this card's own timeline" : ""}; right-click for more`} onClick={() => !active && void run("studio.openCanvasSequence", { sequenceId: doc.id })} onContextMenu={menu}>
      {card ? <FilmStripIcon size={11} /> : <StackIcon size={11} />}
      <span className="ell">{label}</span>
    </div>
  );
}

export function CanvasTimelinePanel() {
  const onCanvas = useApp((s) => s.view === "canvas");
  const open = useCanvasTimeline((s) => s.open);
  const activeId = useCanvasTimeline((s) => s.activeId);
  const canvasId = useCanvas((s) => s.id);
  const nodes = useCanvas((s) => s.nodes);
  const docs = useTimeline((s) => s.docs);
  const selectedVideoId = useCanvas((s) => {
    const sel = s.nodes.filter((n) => n.selected);
    if (sel.length !== 1) return null;
    const n = sel[0];
    return mediaTypeOf({ id: n.id, type: n.type, data: n.data as Record<string, unknown> }) === "video" ? n.id : null;
  });
  const mine = useMemo(() => canvasSequencesOf(docs, canvasId), [docs, canvasId]);
  const active = mine.find((d) => d.id === activeId) ?? null;
  const lanesRef = useRef<HTMLDivElement | null>(null);

  // a video card clicked while the panel shows → its own sequence (made on first use)
  useEffect(() => {
    if (!open || !onCanvas || !selectedVideoId) return;
    const have = sequenceOfCard(docs, canvasId, selectedVideoId);
    if (have) {
      if (have.id !== activeId) useCanvasTimeline.getState().setActive(have.id);
      return;
    }
    void run("studio.openCanvasSequence", { nodeId: selectedVideoId });
  }, [open, onCanvas, selectedVideoId, docs, canvasId, activeId]);
  // nothing chosen yet: the first sequence of this canvas
  useEffect(() => {
    if (!open || !onCanvas || active || mine.length === 0) return;
    useCanvasTimeline.getState().setActive(mine[0].id);
  }, [open, onCanvas, active, mine]);
  // while the panel shows on the canvas, the Studio store edits THIS document (every studio.* command defaults to it)
  useEffect(() => {
    if (!open || !onCanvas || !active) return;
    if (useTimeline.getState().activeId !== active.id) useTimeline.getState().setActive(active.id);
  }, [open, onCanvas, active]);
  // a card dropped onto the lanes (FlowCanvas fires it after a node drag that ended over this panel)
  useEffect(() => {
    const el = lanesRef.current;
    if (!el) return;
    const onDrop = (e: Event) => {
      const d = (e as CustomEvent<{ nodeIds: string[]; x: number; y: number }>).detail;
      const sink = poolDropSink();
      if (!sink || !d) return;
      sink.hover(d.x, d.y);
      sink.drop(d.x, d.y, d.nodeIds);
      sink.leave();
    };
    el.addEventListener("bcv:card-drop", onDrop);
    return () => el.removeEventListener("bcv:card-drop", onDrop);
  }, [open, active]);

  const captions = useMemo(() => {
    const card = active ? cardOf(active) : undefined;
    return card ? wordsFor({ id: card.id, type: card.type, data: card.data as Record<string, unknown> }, nodes as never) : [];
  }, [active, nodes]);

  if (!onCanvas) return null;
  const key = keyOf("studio.key.canvasTimeline") || "Ctrl+R";
  if (!open)
    return (
      <div className="canvas-tl canvas-tl-collapsed">
        <button className="canvas-tl-reopen" title={`Show the timeline (${key})`} onClick={() => void run("studio.toggleCanvasTimeline", { open: true })}>
          <CaretUpIcon size={12} /> Timeline
        </button>
      </div>
    );
  return (
    <div className="canvas-tl canvas-tl-open" ref={lanesRef}>
      <div className="canvas-tl-tabs">
        <div className="seq-tabs canvas-seq-tabs">
          {mine.map((d) => (
            <Tab key={d.id} doc={d} active={d.id === active?.id} />
          ))}
          <button className="seq-tab-add" title="New timeline on this canvas — drop cards onto it; it appears in the Studio's Media › Subprojects as a compound clip" onClick={() => void run("studio.createCanvasSequence", {})}>
            <PlusIcon size={12} />
          </button>
        </div>
        <span className="grow" />
        <button className="icon-btn" title={`Hide the timeline (${key})`} onClick={() => void run("studio.toggleCanvasTimeline", { open: false })}>
          <CaretDownIcon size={13} />
        </button>
      </div>
      {active ? (
        <div className="canvas-tl-body">
          <TimelineEditor doc={active} variant="canvas" captions={captions} onNewSequence={() => void run("studio.createCanvasSequence", {})} />
          <div className="canvas-tl-player">
            <Preview doc={active} />
          </div>
        </div>
      ) : (
        <div className="lib-note canvas-tl-empty">Click a video card — its timeline appears here; + makes a free one to drop cards onto.</div>
      )}
    </div>
  );
}
