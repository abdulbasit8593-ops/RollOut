/**
 * The timeline under the canvas (2026-09-17 — the Studio's `canvas-bottom`
 * panel): the selected card's sequence — a video card's OWN (its clip on the
 * main track, sound inside it), an audio card's (its clip on the audio
 * track), or a SEQUENCE CARD's multi-track document (duck-typed on
 * `data.sequenceId`, so this file never names that plugin) — with the card's
 * captions as a lane and a row of tabs for this canvas's sequences. The
 * INSPECTOR is the player: while a card's own sequence shows, the strip's
 * playhead line reads the Inspector clock (in timeline seconds), the
 * Inspector's pause / seek / ended each commit the strip's transport once,
 * and a seek on the strip asks the Inspector to seek (inspectorSync.ts).
 * Ctrl+R shows / hides the strip; while it shows, the dock toolbar makes
 * room (CSS). It renders only on the Canvas tab, and it sets the Studio
 * store's active document while it shows.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown";
import { CaretUpIcon } from "@phosphor-icons/react/dist/csr/CaretUp";
import { FilmStripIcon } from "@phosphor-icons/react/dist/csr/FilmStrip";
import { FilmSlateIcon } from "@phosphor-icons/react/dist/csr/FilmSlate";
import { StackIcon } from "@phosphor-icons/react/dist/csr/Stack";
import { WaveformIcon } from "@phosphor-icons/react/dist/csr/Waveform";
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus";
import { hasCommand, run } from "../../commands/ui";
import { useApp } from "../../state/appStore";
import { useCanvas } from "../../state/canvasStore";
import { canvasIndex } from "../../state/canvasIndex";
import { useCanvasKey, useNodeContent, useNodeData, useStructureDerived } from "../../state/useCanvasIndex";
import { mediaTypeOf } from "../../kernel/registry/inspectorSections";
import { displayName } from "../../canvas/displayName";
import { formatDuration } from "../../utils/format";
import { promptDialog } from "../../ui/dialogs";
import { clocks } from "../../kernel/media/playClock";
import { askInspectorSeek, followInspector, stripLineClock, stripMapping } from "./inspectorSync";
import { dropTransientDocs, seekTo, setLivePlayheadSource, useTimeline } from "./timeline/store";
import { docDuration, mainTrack, type Clip, type TimelineDoc } from "./timeline/model";
import { TimelineEditor } from "./timeline/TimelineEditor";
import { poolDropSink } from "./timeline/poolDrag";
import { seqCardFold, seqCardsOf, sequenceOfCard, stripSequences, useCanvasTimeline, wordsOwnerOf, type Word } from "./canvasSequences";
import { DeleteTick } from "./SequenceTabs";
import { keyOf } from "../../shortcuts/keymap";

type CardNode = { id: string; type?: string; data: Record<string, unknown> };
const NO_WORDS: Word[] = [];
const toLike = (n: { id: string; type?: string; data: unknown }): CardNode => ({ id: n.id, type: n.type, data: (n.data ?? {}) as Record<string, unknown> });

/** the card a canvas sequence stands for (its origin card), when it still exists */
function cardOf(doc: TimelineDoc) {
  return doc.origin?.nodeId ? canvasIndex.current().nodeById.get(doc.origin.nodeId) : undefined;
}
/** a sequence CARD (any node whose data names this document) */
const isSequenceCard = (n: CardNode | undefined, doc: TimelineDoc): boolean => !!n && n.data.sequenceId === doc.id;

/** the clip on the main / audio track that stands for the card itself (a card's own sequence) */
function ownClip(doc: TimelineDoc, nodeId: string): Clip | null {
  for (const t of doc.tracks) {
    const hit = t.clips.find((c) => c.nodeId === nodeId);
    if (hit) return hit;
  }
  return mainTrack(doc)?.clips[0] ?? null;
}

function Tab({ doc, active }: { doc: TimelineDoc; active: boolean }) {
  const [armed, setArmed] = useState(false);
  const card = cardOf(doc);
  const like = card ? toLike(card) : undefined;
  const seqCard = isSequenceCard(like, doc);
  const label = like && !seqCard ? displayName(like, (i) => canvasIndex.current().nodeById.get(i)).text : doc.name;
  const kind = like ? mediaTypeOf(like) : null;
  const menu = (e: React.MouseEvent) => {
    e.preventDefault();
    useApp.getState().openCtxMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        {
          label: "Rename",
          run: () => void promptDialog({ title: "Rename the timeline", label: "Name", value: doc.name }).then((name) => name && void run("studio.renameSequence", { sequenceId: doc.id, name })),
        },
        ...(seqCard ? [{ label: "Reveal the sequence card", run: () => void run("view.revealNode", { nodeId: card!.id }) }] : []),
        ...(card && !seqCard ? [{ label: "Rebuild from the card (its trim and speed again)", run: () => void run("studio.openCanvasSequence", { nodeId: card.id, rebuild: true }) }] : []),
        { label: "Open in the Studio", run: () => void run("studio.openSequence", { sequenceId: doc.id }).then(() => run("view.set", { view: "studio" })) },
        ...(seqCard ? [] : [{ label: "Delete", danger: true, run: () => void run("studio.deleteSequence", { sequenceId: doc.id }) }]),
      ],
    });
  };
  const preview = !!doc.origin?.preview;
  const icon = seqCard ? <StackIcon size={11} weight="fill" /> : kind === "audio" ? <WaveformIcon size={11} /> : card ? <FilmStripIcon size={11} /> : <FilmSlateIcon size={11} />;
  return (
    <div onMouseLeave={() => setArmed(false)} className={`seq-tab canvas-seq-tab${active ? " on" : ""}${seqCard ? " seq-card" : ""}${preview ? " preview" : ""}`} title={`${doc.name} · ${formatDuration(docDuration(doc))}${seqCard ? " — a sequence card" : preview ? " — the clip you are viewing (not kept: Edit in a new sequence keeps a cut)" : ""}; right-click for more`} onClick={() => !active && void run("studio.openCanvasSequence", { sequenceId: doc.id })} onContextMenu={menu}>
      {icon}
      <span className="ell">{label}</span>
      {!preview && !seqCard && <DeleteTick armed={armed} onArm={() => setArmed(true)} onConfirm={() => void run("studio.deleteSequence", { sequenceId: doc.id })} />}
    </div>
  );
}

export function CanvasTimelinePanel() {
  const onCanvas = useApp((s) => s.view === "canvas");
  const open = useCanvasTimeline((s) => s.open);
  const activeId = useCanvasTimeline((s) => s.activeId);
  const canvasId = useCanvas((s) => s.id);
  // perf: never subscribe to the nodes ARRAY here — a drag replaces it sixty times a second and the whole timeline
  // would re-render with it; the graph index's keys (strings) and the origin card's words (stable references) are enough
  const idsJoined = useCanvasKey("idsKey");
  const docs = useTimeline((s) => s.docs);
  const inspectorOpen = useApp((s) => s.inspectorOpen);
  // the one selected card: a media card (video / audio) gets its own sequence, a sequence card shows its document
  // the graph index's selection key + the ONE card's content, folded to a STABLE string (the effects below key on it)
  const selCount = useCanvasKey("selectedCount");
  const selKey = useCanvasKey("selectedKey");
  const one = useNodeContent(selCount === 1 ? selKey : null);
  const selectedKey = useMemo(() => {
    if (!one) return null;
    const like = toLike(one);
    if (typeof like.data.sequenceId === "string") return `${like.id}|seq|${like.data.sequenceId}`;
    const media = mediaTypeOf(like);
    return media === "video" || media === "audio" ? `${like.id}|media|${media}` : null;
  }, [one]);
  const selected = useMemo(() => {
    if (!selectedKey) return null;
    const [id, kind, rest] = selectedKey.split("|");
    return kind === "seq" ? { id, seq: rest, media: null } : { id, seq: null, media: rest };
  }, [selectedKey]);
  // 2026-09-18: the row = the sequence CARDS of this canvas first, free timelines, then the transient preview of the viewed clip
  const seqCardKey = useStructureDerived(seqCardFold, []);
  const mine = useMemo(() => {
    return stripSequences(docs, canvasId, seqCardsOf(seqCardKey));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docs, canvasId, seqCardKey, idsJoined]);
  const active = mine.find((d) => d.id === activeId) ?? null;
  const ownCard = active && selected && !selected.seq && active.origin?.nodeId === selected.id ? selected.id : null;
  const lanesRef = useRef<HTMLDivElement | null>(null);

  // a card clicked while the panel shows → its sequence (a media card's own is made on first use)
  useEffect(() => {
    if (!open || !onCanvas || !selected) return;
    if (selected.seq) {
      if (docs.some((d) => d.id === selected.seq) && selected.seq !== activeId) useCanvasTimeline.getState().setActive(selected.seq);
      return;
    }
    const have = sequenceOfCard(docs, canvasId, selected.id);
    if (have) {
      if (have.id !== activeId) useCanvasTimeline.getState().setActive(have.id);
      return;
    }
    void run("studio.openCanvasSequence", { nodeId: selected.id });
  }, [open, onCanvas, selected, docs, canvasId, activeId]);
  // 2026-09-18: nothing inspected (no single card selected) → the viewed clip's transient sequence leaves the strip
  useEffect(() => {
    if (!open || !onCanvas || selected) return;
    dropTransientDocs();
  }, [open, onCanvas, selected]);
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

  // THE INSPECTOR IS THE PLAYER: a card's own sequence follows the Inspector clock (source seconds → timeline seconds
  // through the card's clip). Events commit the transport once each; the line reads the clock; a strip seek asks back
  const syncOn = open && onCanvas && !!ownCard && !!active && inspectorOpen;
  const syncClip = syncOn && active && ownCard ? ownClip(active, ownCard) : null;
  const clipKey = syncClip ? `${syncClip.startSec}|${syncClip.inSec}|${syncClip.speed}` : null;
  const stripMap = useMemo(() => {
    if (!clipKey) return null;
    const [startSec, inSec, speed] = clipKey.split("|").map(Number);
    return stripMapping({ startSec, inSec, speed });
  }, [clipKey]);
  const activeDocId = active?.id ?? null;
  useEffect(() => {
    if (!stripMap || !ownCard || !activeDocId) return;
    return followInspector(clocks.inspector, ownCard, stripMap, (tl) => seekTo(tl, activeDocId));
  }, [stripMap, ownCard, activeDocId]);
  const lineClock = useMemo(() => (stripMap && ownCard ? stripLineClock(clocks.inspector, ownCard, stripMap) : null), [stripMap, ownCard]);
  // while the Inspector plays the card, "the playhead now" (a split, a snap, studio.getState) is the clock's, not the last commit
  useEffect(() => {
    if (!lineClock || !activeDocId) return;
    return setLivePlayheadSource({
      docId: activeDocId,
      read: () => {
        const f = lineClock.clock.get();
        return f.playing && f.sourceId === lineClock.sourceId ? f.t : null;
      },
    });
  }, [lineClock, activeDocId]);
  const onStripSeek = useCallback(
    (tl: number) => {
      if (stripMap && ownCard) askInspectorSeek(clocks.inspector, ownCard, stripMap, tl);
    },
    [stripMap, ownCard],
  );

  // the words come back as the SAME array object the transcript card holds — a stable subscription (EMPTY when none)
  const originId = active?.origin?.nodeId ?? null;
  // the timeline IS where In / Out are set (2026-09-17): a card's OWN sequence writes the card's trim when its clip's edges move
  const ownWindow = useTimeline((s) => {
    if (!ownCard) return null;
    const d = s.docs.find((x) => x.id === activeId);
    const c = d ? ownClip(d, ownCard) : null;
    return c ? `${c.inSec}|${c.outSec}` : null;
  });
  useEffect(() => {
    if (!ownCard || !ownWindow) return;
    const [inSec, outSec] = ownWindow.split("|").map(Number);
    const card = canvasIndex.current().nodeById.get(ownCard);
    if (!card) return;
    const d = card.data as { trim?: { inSec: number; outSec: number }; durationSec?: number; mediaDurationSec?: number };
    const dur = d.mediaDurationSec ?? d.durationSec ?? 0;
    const cur = d.trim ?? { inSec: 0, outSec: dur };
    if (Math.abs(cur.inSec - inSec) < 0.01 && Math.abs(cur.outSec - outSec) < 0.01) return;
    void run("trim.set", { nodeId: ownCard, inSec: Number(inSec.toFixed(3)), outSec: Number(outSec.toFixed(3)) });
  }, [ownCard, ownWindow]);

  // which card holds the origin card's words: folded once per structure change (a primitive); the words themselves are
  // that card's own array, read through its data
  const wordsOwner = useStructureDerived(
    (nodes) => {
      if (!originId || !activeDocId) return null;
      const card = nodes.find((n) => n.id === originId);
      if (!card || toLike(card).data.sequenceId === activeDocId) return null; // a sequence card shows no captions
      return wordsOwnerOf(toLike(card), nodes.map(toLike));
    },
    [originId, activeDocId],
  );
  const ownerWords = useNodeData<{ words?: Word[] }>(wordsOwner)?.words;
  const captions = wordsOwner && ownerWords?.length ? ownerWords : NO_WORDS;
  // the dock toolbar makes room while the strip shows (a body class — cheaper than a :has() selector)
  useEffect(() => {
    // `open` alone: the hidden canvas keeps its layout under another tab (C8), so its dock must not come back behind it
    document.body.classList.toggle("has-canvas-timeline", open); // never the strip's own class: `.canvas-tl-open { height: 300px }` would size the BODY
    return () => document.body.classList.remove("has-canvas-timeline");
  }, [open]);

  // another tab shows: the canvas stays laid out behind it (visibility, not display), so the strip keeps its BOX and
  // nothing else — no editor, no preview, no surface; the pane above it keeps its size and re-measures nothing on return
  if (!onCanvas) return <div className={`canvas-tl ${open ? "canvas-tl-open" : "canvas-tl-collapsed"}`} aria-hidden="true" />;
  const key = keyOf("studio.key.canvasTimeline") || "Ctrl+R";
  const newSequence = () => (hasCommand("seq.new") ? void run("seq.new", {}) : void run("studio.createCanvasSequence", {}));
  if (!open)
    return (
      <div className="canvas-tl canvas-tl-collapsed" data-surface="studio.strip">
        <button className="canvas-tl-reopen" title={`Show the timeline (${key})`} onClick={() => void run("studio.toggleCanvasTimeline", { open: true })}>
          <CaretUpIcon size={12} /> Timeline
        </button>
      </div>
    );
  return (
    <div className="canvas-tl canvas-tl-open" ref={lanesRef} data-surface="studio.strip">
      <div className="canvas-tl-tabs">
        <div className="seq-tabs canvas-seq-tabs">
          {mine.map((d) => (
            <Tab key={d.id} doc={d} active={d.id === active?.id} />
          ))}
          <button className="seq-tab-add" title="New sequence card on the canvas — it asks which videos to add; the Studio's Media › Subprojects lists it as a compound" onClick={newSequence}>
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
          <TimelineEditor doc={active} variant="canvas" captions={captions} onNewSequence={newSequence} lineClock={lineClock} onSeek={lineClock ? onStripSeek : undefined} />
        </div>
      ) : (
        <div className="lib-note canvas-tl-empty">Click a video or audio card — its timeline appears here and the Inspector plays it. Right-click a video → Edit in a new sequence, or press + for an empty sequence card.</div>
      )}
    </div>
  );
}
