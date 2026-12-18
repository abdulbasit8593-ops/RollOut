/**
 * The Media pane (2026-09-16, CapCut's layout): a top strip of tabs (Media ·
 * Audio · Text · Stickers · Effects · Transitions · Captions · Filters ·
 * Adjustment · Templates · AI avatar), each with its OWN left sidebar, and
 * the body — for Media › Import › Media the pool grid with a search box, a
 * sort menu (the funnel), the grid / list toggle (the old selection bar is gone — 2026-09-17); every
 * other item an honest "coming later" card. Every control dispatches ONE
 * `studio.setMediaView` (I18); the grid's card gestures are the Phase 9 ones.
 */
import { useEffect, useId, useMemo, useState, type MouseEvent } from "react";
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
import { useNodeContent, useStructureDerived } from "../../../state/useCanvasIndex";
import { formatDuration } from "../../../utils/format";
import type { PoolEntry } from "../../../kernel/media/pool";
import { libraryEntriesOf, useStudio } from "../store";
import { useLibraryAccess, visibleLibraryItems } from "../../../state/libraryAccess";
import { useProjects } from "../../../projects/projectsStore";
import { poolDropSink } from "../timeline/poolDrag";
import { startPointerDrag } from "../pointerDrag";
import { MEDIA_TABS, defaultSideOf, filterPool, isGroup, type MediaSort, type MediaTabId } from "./model";
import { useTimeline } from "../timeline/store";
import { docDuration, type TimelineDoc } from "../timeline/model";
import { SEQ_PREFIX, listedCanvasSequences, seqCardFold, seqCardsOf } from "../canvasSequences";
import { StackIcon } from "@phosphor-icons/react/dist/csr/Stack";
import { CardWave } from "../../../media/card/CardWave";
import { CardMedia } from "../../../media/card/CardMedia";
import { CardPictureView, useCardPicture } from "../../../media/card/CardPicture";
import { cardMediaFrom } from "../../../media/card/cardMediaOf";
import { peekPictureUrl } from "../../../media/card/usePicture";
import { PRIORITY } from "../../../kernel/media/scheduler";

/** a pool tile's long edge in CSS px (the grid's cards and the list's rows are small: the thumbnail tier) */
const TILE_EDGE = 220;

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

/** an audio entry's picture: its PERSISTED waveform (CardWave — a card's need, never an in-page decode; a dotted line until the clip is opened once) */
function AudioThumb({ e }: { e: PoolEntry }) {
  return <CardWave nodeId={e.nodeId} owner={`studio.pool:${e.nodeId}#wave`} handle={e.handle} durationSec={e.meta.durationSec ?? 0} />;
}

function PoolCard({ e, list }: { e: PoolEntry; list: boolean }) {
  const selected = useStudio((s) => s.selected.includes(e.nodeId));
  const [hovered, setHovered] = useState(false);
  const audio = e.meta.kind === "audio";
  // the card media standard: the thumbnail tier through CardMedia, the clip on hover over the kept picture (the pane's own slot)
  const source = useMemo(
    () => cardMediaFrom({ kind: e.meta.kind ?? "video", handle: e.handle, posterKey: e.meta.posterKey, avgColor: e.meta.avgColor, width: e.meta.width, height: e.meta.height, durationSec: e.meta.durationSec }),
    [e],
  );
  const owner = `studio.pool:${e.nodeId}:${useId()}`;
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
        const posterUrl = peekPictureUrl(source.pictureKey);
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
        {audio ? <AudioThumb e={e} /> : <CardMedia nodeId={e.nodeId} owner={owner} source={source} cssLongEdge={TILE_EDGE} zoomAware={false} priority={PRIORITY.visible} hovered={hovered} surface="studio.hover" />}
        {e.meta.durationSec != null && (
          <span className="dur" title={e.nodeType === "genVideo" ? "~ the length you asked for — the generated file itself was not measured" : "measured from the file"}>
            {dur(e.meta.durationSec, e.nodeType === "genVideo")}
          </span>
        )}
        {e.nodeType !== "library" && (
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
        )}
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

/** the pool: search · sort · view, the grid or the list, the selection bar — or, as `library`, the Library's items in the same body (2026-10-11) */
function PoolBody({ only, library }: { only?: "audio" | "video"; library?: boolean } = {}) {
  const poolAll = useStudio((s) => s.pool);
  const mv = useStudio((s) => s.mediaView);
  // the Library through the seam (the plugin fills it; an empty store while it is off): every item with bytes, as a pool entry
  const access = useLibraryAccess();
  const libItems = access.store((s) => s.items);
  const libRoots = access.store((s) => s.roots);
  const activeProject = useProjects((s) => s.activeId);
  useEffect(() => {
    if (library && access.present) void access.store.getState().init();
  }, [library, access]);
  const libEntries = useMemo(() => {
    if (!library) return [];
    const scoped = Object.fromEntries(visibleLibraryItems(libItems, libRoots, activeProject).map((it) => [it.id, it]));
    return libraryEntriesOf(scoped, access.itemHandle);
  }, [library, libItems, libRoots, activeProject, access]);
  const all = library ? libEntries : poolAll;
  // 2026-09-18: the sequences made on the canvas (sequence cards) sit FIRST in the Media grid, as the user expects to find them
  const allDocs = useTimeline((s) => s.docs);
  const canvasId = useCanvas((s) => s.id);
  const seqCardKey = useStructureDerived(seqCardFold, []); // the graph index: once per structure change, never per drag frame
  const sequences = useMemo(() => {
    if (only || library) return [];
    const nodes = seqCardsOf(seqCardKey);
    return listedCanvasSequences(allDocs, { canvasId, nodes });
  }, [only, library, allDocs, canvasId, seqCardKey]);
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
        {library ? (
          <button className="panel-btn mini mp-import" title="Open the Library tab — add a folder, tag and rate clips; right-click a card on the canvas → Send to Library" onClick={() => void run("view.set", { view: "library" })}>
            <UploadSimpleIcon size={12} /> Library
          </button>
        ) : (
          <button className="panel-btn mini mp-import" title="Import — drop files on the canvas, or generate them; they appear here when ready" onClick={() => void run("view.set", { view: "canvas" })}>
            <UploadSimpleIcon size={12} /> Import
          </button>
        )}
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
        {mv.query ? `${shown.length} of ${pool.length}` : library ? `Library · ${pool.length}` : "All"}
        <em>{SORT_LABEL[mv.sort]}</em>
      </div>
      {pool.length === 0 && sequences.length === 0 ? (
        <div className="lib-note mp-empty">
          {library
            ? access.present
              ? "Nothing in the Library yet — right-click a clip on any canvas → Send to Library, or add a folder in the Library tab. Every item lands here to drag onto the timeline."
              : "The Library plugin is off (Settings → Plugins)."
            : only === "audio"
              ? "Right-click a video on the canvas → Extract audio: its Audio card appears here."
              : "Generate or import a video on the canvas — it appears here when it is ready."}
        </div>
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
  // the first clip's poster at the thumbnail tier (decoded before it is shown; the colour until then)
  const picture = useCardPicture({ owner: `studio.seq:${doc.id}:${useId()}`, sourceKey: first?.posterKey ?? null, avgColor: "var(--bg-well)", cssLongEdge: TILE_EDGE, zoomAware: false, priority: PRIORITY.visible });
  const posterUrl = picture.shown;
  const clips = doc.tracks.reduce((n, t) => n + t.clips.length, 0);
  const id = `${SEQ_PREFIX}${doc.id}`;
  const originNode = useNodeContent(doc.origin?.nodeId); // type + data only: a drag frame never re-renders the card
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
        <CardPictureView model={picture} avgColor="var(--bg-well)" />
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
  const seqCardKey = useStructureDerived(seqCardFold, []); // the graph index: once per structure change, never per drag frame
  const mine = useMemo(() => {
    const nodes = seqCardsOf(seqCardKey);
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
        <div className="mp-main">
          {item?.id === "subprojects" && tab.id === "media" ? <SubprojectsBody /> : item?.id === "library" && tab.id === "media" ? <PoolBody library /> : item?.id === "extracted" && tab.id === "audio" ? <PoolBody only="audio" /> : item?.live ? <PoolBody /> : <Placeholder tab={tab.label} item={item?.label ?? ""} />}
        </div>
      </div>
    </div>
  );
}
