/**
 * The Media pane (2026-09-16, CapCut's layout): a top strip of tabs (Media ·
 * Audio · Text · Stickers · Effects · Transitions · Captions · Filters ·
 * Adjustment · Templates · AI avatar), each with its OWN left sidebar, and
 * the body — for Media › Import › Media the pool grid with a search box, a
 * sort menu (the funnel), the grid / list toggle (the old selection bar is gone — 2026-09-17); every
 * other item an honest "coming later" card. Every control dispatches ONE
 * `studio.setMediaView` (I18); the grid's card gestures are the Phase 9 ones.
 */
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { CrosshairIcon } from "@phosphor-icons/react/dist/csr/Crosshair";
import { VideoIcon } from "@phosphor-icons/react/dist/csr/Video";
import { MusicNotesIcon } from "@phosphor-icons/react/dist/csr/MusicNotes";
import { TextTIcon } from "@phosphor-icons/react/dist/csr/TextT";
import { StickerIcon } from "@phosphor-icons/react/dist/csr/Sticker";
import { SparkleIcon } from "@phosphor-icons/react/dist/csr/Sparkle";
import { ArrowsLeftRightIcon } from "@phosphor-icons/react/dist/csr/ArrowsLeftRight";
import { ClosedCaptioningIcon } from "@phosphor-icons/react/dist/csr/ClosedCaptioning";
import { PaletteIcon } from "@phosphor-icons/react/dist/csr/Palette";
import { SlidersIcon } from "@phosphor-icons/react/dist/csr/Sliders";
import { LayoutIcon } from "@phosphor-icons/react/dist/csr/Layout";
import { UserFocusIcon } from "@phosphor-icons/react/dist/csr/UserFocus";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/dist/csr/MagnifyingGlass";
import { FadersHorizontalIcon } from "@phosphor-icons/react/dist/csr/FadersHorizontal";
import { SquaresFourIcon } from "@phosphor-icons/react/dist/csr/SquaresFour";
import { ListBulletsIcon } from "@phosphor-icons/react/dist/csr/ListBullets";
import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown";
import { CaretUpIcon } from "@phosphor-icons/react/dist/csr/CaretUp";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import { UploadSimpleIcon } from "@phosphor-icons/react/dist/csr/UploadSimple";
import { run } from "../../../commands/ui";
import { useApp } from "../../../state/appStore";
import { useCanvas } from "../../../state/canvasStore";
import { usePosterUrl } from "../../../media/posterUrls";
import { useMediaUrl } from "../../../media/useMediaUrl";
import { useVideoSlot } from "../../../media/useVideoSlot";
import { formatDuration } from "../../../utils/format";
import type { PoolEntry } from "../../../kernel/media/pool";
import { useStudio } from "../store";
import { poolDropSink } from "../timeline/poolDrag";
import { startPointerDrag } from "../pointerDrag";
import { MEDIA_TABS, defaultSideOf, filterPool, isGroup, type MediaSort, type MediaTabId } from "./model";
import { useTimeline } from "../timeline/store";
import { docDuration, type TimelineDoc } from "../timeline/model";
import { SEQ_PREFIX, listedCanvasSequences } from "../canvasSequences";
import { StackIcon } from "@phosphor-icons/react/dist/csr/Stack";
import { WaveformIcon } from "@phosphor-icons/react/dist/csr/Waveform";
import { getPeaks } from "../../../media/waveform";
import { drawWave } from "../../../media/AudioView";

const TAB_ICONS: Record<MediaTabId, typeof VideoIcon> = {
  media: VideoIcon,
  audio: MusicNotesIcon,
  text: TextTIcon,
  stickers: StickerIcon,
  effects: SparkleIcon,
  transitions: ArrowsLeftRightIcon,
  captions: ClosedCaptioningIcon,
  filters: PaletteIcon,
  adjustment: SlidersIcon,
  templates: LayoutIcon,
  "ai-avatar": UserFocusIcon,
};
const SORT_LABEL: Record<MediaSort, string> = { added: "Order added", name: "Name", duration: "Length" };

const dur = (sec: number | undefined, requested: boolean): string => (sec == null ? "" : `${requested ? "~" : ""}${formatDuration(sec)}`);
const setView = (patch: Record<string, unknown>) => void run("studio.setMediaView", patch);

/** 2026-09-17: an audio entry's picture — its waveform on a dark stage */
function AudioThumb({ e }: { e: PoolEntry }) {
  const url = useMediaUrl(e.handle);
  const ref = useRef<HTMLCanvasElement | null>(null);
  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    void getPeaks(`node:${e.nodeId}`, url, e.meta.durationSec ?? 0, 0, e.handle.src === "file" ? e.handle.path : undefined).then((p) => alive && setPeaks(p));
    return () => {
      alive = false;
    };
  }, [url, e.nodeId, e.meta.durationSec]);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const cs = getComputedStyle(c);
    drawWave(c, peaks, 0, { base: cs.getPropertyValue("--wave").trim() || "#8a8a8a", lit: cs.getPropertyValue("--accent").trim() || "#fff", dim: cs.getPropertyValue("--border").trim() || "#333" });
  }, [peaks]);
  return (
    <div className="studio-audio-thumb">
      <canvas ref={ref} />
      <span className="studio-audio-mark">
        <WaveformIcon size={11} weight="bold" /> AUDIO
      </span>
    </div>
  );
}

function PoolCard({ e, list }: { e: PoolEntry; list: boolean }) {
  const selected = useStudio((s) => s.selected.includes(e.nodeId));
  const [hovered, setHovered] = useState(false);
  const audio = e.meta.kind === "audio";
  const image = e.meta.kind === "image";
  const posterKeyUrl = usePosterUrl(e.meta.posterKey);
  const imageUrl = useMediaUrl(image && !e.meta.posterKey ? e.handle : null); // an image without a poster shows itself
  const posterUrl = posterKeyUrl ?? (image ? imageUrl : null);
  const liveSrc = useMediaUrl(hovered && !audio && !image ? e.handle : null); // resolves lazily, only while hovered (rule 5)
  useVideoSlot("studio.hover", hovered && !audio && !!liveSrc); // rule 6
  const ratio = audio ? "16 / 7" : e.meta.width && e.meta.height ? `${e.meta.width} / ${e.meta.height}` : "9 / 16";
  const m = e.meta as { tags?: string[]; categories?: string[] };
  const onClick = (ev: MouseEvent) => useStudio.getState().select(e.nodeId, ev.ctrlKey || ev.metaKey ? "toggle" : ev.shiftKey ? "range" : "one");
  return (
    <div
      className={`studio-card ${list ? "list" : ""} ${selected ? "on" : ""}${audio ? " is-audio" : ""}`}
      onPointerDown={(ev) => {
        // a pointer drag onto the timeline (HTML5 drag events never arrive inside Tauri on Windows): the whole selection
        // travels when the dragged card is part of it, else this card alone; a plain click stays a click (2026-09-13)
        if (ev.button !== 0 || (ev.target as HTMLElement).closest("button")) return;
        const sel = useStudio.getState().selected;
        const ids = selected && sel.length > 0 ? sel : [e.nodeId];
        const preview = { posterUrl, durationSec: e.meta.durationSec ?? 5 };
        startPointerDrag(ev, {
          label: ids.length > 1 ? `${ids.length} clips` : e.name,
          image: posterUrl,
          onMove: (mv) => {
            setHovered(false);
            poolDropSink()?.hover(mv.clientX, mv.clientY, preview);
          },
          onDrop: (mv) => poolDropSink()?.drop(mv.clientX, mv.clientY, ids),
          onEnd: () => poolDropSink()?.leave(),
        });
      }}
      onClick={onClick}
      onDoubleClick={() => void run("studio.addClips", { nodeIds: [e.nodeId] })}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      title="Click to select · double-click adds to the end of the main track · drag onto the timeline to place it at a time"
    >
      <div className={`lib-thumb${audio ? " audio" : ""}`} style={list ? undefined : { aspectRatio: ratio }}>
        {audio ? <AudioThumb e={e} /> : posterUrl ? <img src={posterUrl} alt="" loading="lazy" decoding="async" draggable={false} /> : <div className="lib-thumb-empty" />}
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
          <CrosshairIcon size={11} />
        </button>
      </div>
      <div className="studio-card-text">
        <div className="studio-card-name ell" title={e.name}>
          {e.name}
        </div>
        {list && (
          <div className="studio-card-meta ell">
            {e.meta.width && e.meta.height ? `${e.meta.width}×${e.meta.height}` : ""}
            {(m.tags ?? []).map((t) => ` #${t}`).join("")}
            {(m.categories ?? []).map((c) => ` @${c}`).join("")}
          </div>
        )}
      </div>
    </div>
  );
}

/** the pool: search · sort · view, the grid or the list, the selection bar */
function PoolBody({ only }: { only?: "audio" | "video" } = {}) {
  const all = useStudio((s) => s.pool);
  const mv = useStudio((s) => s.mediaView);
  // 2026-09-18: the sequences made on the canvas (sequence cards) sit FIRST in the Media grid, as the user expects to find them
  const allDocs = useTimeline((s) => s.docs);
  const canvasId = useCanvas((s) => s.id);
  const seqCardKey = useCanvas((s) => s.nodes.filter((n) => typeof (n.data as { sequenceId?: unknown }).sequenceId === "string").map((n) => `${n.id}:${(n.data as { sequenceId: string }).sequenceId}`).join(","));
  const sequences = useMemo(() => {
    if (only) return [];
    const nodes = (seqCardKey ? seqCardKey.split(",") : []).map((pair) => ({ id: pair.split(":")[0], data: { sequenceId: pair.split(":")[1] } }));
    return listedCanvasSequences(allDocs, { canvasId, nodes });
  }, [only, allDocs, canvasId, seqCardKey]);
  const seqKey = sequences.map((d) => d.id).join(",");
  const pool = only ? all.filter((e) => (e.meta.kind === "audio") === (only === "audio")) : all; // 2026-09-17: the Audio tab's Extracted shows the sound cards alone
  const shown = filterPool(pool, mv);
  const sortMenu = (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    useApp.getState().openCtxMenu({
      x: Math.round(r.right - 200),
      y: Math.round(r.bottom + 4),
      items: [
        ...(["added", "name", "duration"] as MediaSort[]).map((s) => ({ label: `${mv.sort === s ? "● " : ""}Sort by ${SORT_LABEL[s].toLowerCase()}`, run: () => setView({ sort: s }) })),
        { label: `${mv.dir === "asc" ? "● " : ""}Ascending (A → Z, short → long)`, run: () => setView({ dir: "asc" }) },
        { label: `${mv.dir === "desc" ? "● " : ""}Descending (newest / Z → A first)`, run: () => setView({ dir: "desc" }) },
      ],
    });
  };
  return (
    <div className="tl-pool">
      <div className="mp-tools">
        <button className="panel-btn mini mp-import" title="Import — drop files on the canvas, or generate them; they appear here when ready" onClick={() => void run("view.set", { view: "canvas" })}>
          <UploadSimpleIcon size={12} /> Import
        </button>
        <label className="mp-search">
          <MagnifyingGlassIcon size={12} />
          <input value={mv.query} placeholder="Search media — name, #tag, @category, 12s…" onChange={(e) => setView({ query: e.target.value })} onKeyDown={(e) => e.stopPropagation()} />
          {mv.query && (
            <button className="icon-btn" title="Clear" onClick={() => setView({ query: "" })}>
              <XIcon size={11} />
            </button>
          )}
        </label>
        <span className="grow" />
        <button className={`icon-btn${mv.layout === "grid" ? " on" : ""}`} title="Grid" onClick={() => setView({ layout: "grid" })}>
          <SquaresFourIcon size={14} />
        </button>
        <button className={`icon-btn${mv.layout === "list" ? " on" : ""}`} title="List" onClick={() => setView({ layout: "list" })}>
          <ListBulletsIcon size={14} />
        </button>
        <button className="icon-btn mp-sort" title={`Sort: ${SORT_LABEL[mv.sort]}, ${mv.dir === "asc" ? "ascending" : "descending"} — filter by name or date`} onClick={sortMenu}>
          <FadersHorizontalIcon size={14} />
          {mv.dir === "asc" ? <CaretUpIcon size={9} /> : <CaretDownIcon size={9} />}
        </button>
      </div>
      <div className="mp-heading">
        {mv.query ? `${shown.length} of ${pool.length}` : "All"}
        <em>{SORT_LABEL[mv.sort]}</em>
      </div>
      {pool.length === 0 && sequences.length === 0 ? (
        <div className="lib-note mp-empty">{only === "audio" ? "Right-click a video on the canvas → Extract audio: its Audio card appears here." : "Generate or import a video on the canvas — it appears here when it is ready."}</div>
      ) : shown.length === 0 ? (
        <div className="lib-note mp-empty">Nothing matches “{mv.query}”.</div>
      ) : (
        <div className={`studio-grid${mv.layout === "list" ? " list" : ""}`} data-seqs={seqKey}>
          {!mv.query && sequences.map((d) => <SequenceCard key={d.id} doc={d} list={mv.layout === "list"} />)}
          {shown.map((e) => (
            <PoolCard key={e.nodeId} e={e} list={mv.layout === "list"} />
          ))}
        </div>
      )}
    </div>
  );
}

/** 2026-09-17: a canvas sequence in the Media pane — a COMPOUND entry: drag it onto the timeline (a compound clip), double-click adds it to the main track */
function SequenceCard({ doc, list }: { doc: TimelineDoc; list: boolean }) {
  const first = doc.tracks.flatMap((t) => t.clips).find((c) => c.posterKey);
  const posterUrl = usePosterUrl(first?.posterKey);
  const clips = doc.tracks.reduce((n, t) => n + t.clips.length, 0);
  const id = `${SEQ_PREFIX}${doc.id}`;
  const originNode = useCanvas((s) => (doc.origin?.nodeId ? s.nodes.find((n) => n.id === doc.origin!.nodeId) : undefined));
  const orphan = !!doc.origin?.nodeId && !originNode;
  const seqCard = !!originNode && (originNode.data as { sequenceId?: string }).sequenceId === doc.id;
  return (
    <div
      className={`studio-card compound sequence ${list ? "list" : ""}${orphan ? " orphan" : ""}`}
      onPointerDown={(ev) => {
        if (ev.button !== 0) return;
        startPointerDrag(ev, {
          label: `▣ ${doc.name}`,
          image: posterUrl,
          onMove: (mv) => poolDropSink()?.hover(mv.clientX, mv.clientY, { posterUrl, durationSec: docDuration(doc) }),
          onDrop: (mv) => poolDropSink()?.drop(mv.clientX, mv.clientY, [id]),
          onEnd: () => poolDropSink()?.leave(),
        });
      }}
      onDoubleClick={() => void run("studio.addClips", { nodeIds: [id] })}
      title={`${doc.name} — a SEQUENCE made on the canvas: ${clips} clip${clips === 1 ? "" : "s"}, ${doc.tracks.length} tracks, ${formatDuration(docDuration(doc))}. Drag it onto the timeline (a LINKED compound clip — edits on the canvas show here); double-click adds it to the main track${orphan ? ". Its card is gone from the canvas" : ""}`}
      onContextMenu={(ev) => {
        ev.preventDefault();
        useApp.getState().openCtxMenu({
          x: ev.clientX,
          y: ev.clientY,
          items: [
            { label: "Open this sequence here", run: () => void run("studio.openSequence", { sequenceId: doc.id }) },
            { label: "Add to the timeline (a linked compound)", run: () => void run("studio.addClips", { nodeIds: [id] }) },
            ...(originNode ? [{ label: "Reveal its card on the canvas", run: () => void run("view.revealNode", { nodeId: originNode.id }) }] : []),
          ],
        });
      }}
    >
      <div className="lib-thumb seq-thumb" style={list ? undefined : { aspectRatio: "9 / 16" }}>
        <span className="seq-thumb-back" />
        <span className="seq-thumb-back two" />
        {posterUrl ? <img src={posterUrl} alt="" loading="lazy" decoding="async" draggable={false} /> : <div className="lib-thumb-empty" />}
        <span className="studio-compound-badge" title="a sequence (a timeline made on the canvas)">
          <StackIcon size={11} weight="fill" /> {clips}
        </span>
        <span className="seq-ribbon">{seqCard ? "SEQUENCE" : orphan ? "CARD GONE" : "TIMELINE"}</span>
        <span className="dur">{formatDuration(docDuration(doc))}</span>
      </div>
      <div className="studio-card-text">
        <div className="studio-card-name ell">{doc.name}</div>
        {list && <div className="studio-card-meta ell">sequence · {clips} clips · {doc.tracks.length} tracks · made on the canvas</div>}
      </div>
    </div>
  );
}

function SubprojectsBody() {
  const docs = useTimeline((s) => s.docs);
  const mv = useStudio((s) => s.mediaView);
  const canvasId = useCanvas((s) => s.id);
  const seqCardKey = useCanvas((s) => s.nodes.filter((n) => typeof (n.data as { sequenceId?: unknown }).sequenceId === "string").map((n) => `${n.id}:${(n.data as { sequenceId: string }).sequenceId}`).join(","));
  const mine = useMemo(() => {
    const nodes = (seqCardKey ? seqCardKey.split(",") : []).map((pair) => ({ id: pair.split(":")[0], data: { sequenceId: pair.split(":")[1] } }));
    return listedCanvasSequences(docs, { canvasId, nodes });
  }, [docs, canvasId, seqCardKey]);
  return (
    <div className="tl-pool">
      <div className="mp-heading">
        Timelines made on the canvas <em>{mine.length}</em>
      </div>
      {mine.length === 0 ? (
        <div className="lib-note mp-empty">Press Ctrl+R on the canvas: every video card gets its own timeline there, and + makes free ones. They appear here as compound clips to drag onto a Studio timeline.</div>
      ) : (
        <div className={`studio-grid${mv.layout === "list" ? " list" : ""}`}>
          {mine.map((d) => (
            <SequenceCard key={d.id} doc={d} list={mv.layout === "list"} />
          ))}
        </div>
      )}
    </div>
  );
}

function Placeholder({ tab, item }: { tab: string; item: string }) {
  return (
    <div className="mp-placeholder">
      <div className="big">{item}</div>
      <div>{tab} › {item} is on the way — the panel and its place are here so the layout is final; the content lands in a later pack.</div>
    </div>
  );
}

export function MediaPane() {
  const mv = useStudio((s) => s.mediaView);
  const tab = MEDIA_TABS.find((t) => t.id === mv.tab) ?? MEDIA_TABS[0];
  const sideId = mv.side[tab.id] ?? defaultSideOf(tab.id);
  const items = tab.sidebar.flatMap((x) => (isGroup(x) ? x.items : [x]));
  const item = items.find((i) => i.id === sideId) ?? items[0];
  return (
    <div className="mp">
      <div className="mp-tabs" role="tablist">
        {MEDIA_TABS.map((t) => {
          const Icon = TAB_ICONS[t.id];
          const on = t.id === mv.tab;
          return (
            <button key={t.id} role="tab" aria-selected={on} className={`mp-tab${on ? " on" : ""}`} title={t.label} onClick={() => setView({ tab: t.id })}>
              <Icon size={18} weight={on ? "fill" : "regular"} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>
      <div className="mp-body">
        <div className="mp-side">
          {tab.sidebar.map((x) =>
            isGroup(x) ? (
              <div key={x.id} className="mp-side-group">
                <div className="mp-side-head">
                  {x.label} <CaretUpIcon size={10} />
                </div>
                {x.items.map((i) => (
                  <button key={i.id} className={`mp-side-item sub${i.id === item?.id ? " on" : ""}`} onClick={() => setView({ side: i.id })}>
                    {i.label}
                  </button>
                ))}
              </div>
            ) : (
              <button key={x.id} className={`mp-side-item${x.id === item?.id ? " on" : ""}`} onClick={() => setView({ side: x.id })}>
                {x.label}
                <CaretDownIcon size={10} />
              </button>
            ),
          )}
        </div>
        <div className="mp-main">{item?.id === "subprojects" && tab.id === "media" ? <SubprojectsBody /> : item?.id === "extracted" && tab.id === "audio" ? <PoolBody only="audio" /> : item?.live ? <PoolBody /> : <Placeholder tab={tab.label} item={item?.label ?? ""} />}</div>
      </div>
    </div>
  );
}
