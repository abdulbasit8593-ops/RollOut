/**
 * The Library tab. Minimal, keyboard-first:
 *
 *   grid       big compact tiles, no names — hover plays (poster cross-fades
 *              to video, no blink), single click = ring, DOUBLE CLICK opens
 *              the editor panel
 *   editor     aspect-aware player (panel width scales to the clip) with a
 *              waveform timeline: drag the bright edges for In/Out, click to
 *              seek. Keys: Space play · W/S speed ±0.01× · A/D pull In/Out
 *              inward · Shift+A/D push them outward · type = rename · Esc
 *              closes. Trim + speed save as metadata (non-destructive).
 *   search     just start typing anywhere; `@word` filters a category,
 *              `#word` filters a tag, everything autocompletes
 *   export     Export B-Rolls renders every edited clip (trim + speed
 *              applied, library name as filename) into a folder you pick;
 *              untouched clips are byte-copied losslessly
 */
import React, { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  PanelLeft,
  Download,
  FolderPlus,
  FileJson,
  Film,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
// FP2-0: the filter icons + the card retry — per-icon paths, never the barrel: the barrel re-exports every icon and costs vitest seconds of transform per file
import { ArrowsClockwise } from "@phosphor-icons/react/dist/csr/ArrowsClockwise";
import { FilmStrip } from "@phosphor-icons/react/dist/csr/FilmStrip";
import { ImageSquare } from "@phosphor-icons/react/dist/csr/ImageSquare";
import { SquaresFour } from "@phosphor-icons/react/dist/csr/SquaresFour";
import { Waveform } from "@phosphor-icons/react/dist/csr/Waveform";
import { useFacets, useFilteredItems, useLibrary, useVisibleItems } from "./libraryStore";
import { visibleLibraryItems, visibleLibraryRoots } from "./libraryCore";
import { dispatch } from "../../kernel/commands/bus";
import { itemSrc } from "./libraryFs";
import { getPosterUrl } from "../../media/posterUrls";
import { useItemSrc } from "./useItemSrc";
import { CardMedia } from "../../media/card/CardMedia";
import { cardMediaFrom } from "../../media/card/cardMediaOf";
import { PRIORITY, type NeedPriority } from "../../kernel/media/scheduler";
import { urlCache } from "../../kernel/media/urlCache";
import { acquireVideoSlot } from "../../kernel/media/videoSlots";
import { formatDuration } from "../../utils/format";
import { isTauri } from "../../platform/platform";
import { SizeCtl, useTileSize } from "../../media/SizeCtl";
import { useApp } from "../../state/appStore";
import { useProjects } from "../../projects/projectsStore";
import { StarRow } from "./StarRow";
import { ItemPreview } from "./ItemPreview";
import { AutoInput } from "./AutoInput";
import {
  LIBRARY_COLORS,
  type LibraryColor,
  type LibraryItem,
  type LibrarySort,
  type LibraryEmbed,
} from "./types";

export const LibraryEmbedCtx = createContext<LibraryEmbed | null>(null);

/** the search input, reachable by the type-anywhere key (keys.ts typeaheadBinding) */
let searchEl: HTMLInputElement | null = null;

/** the Library tab's type-anywhere search: a typed character lands in the search box, which takes the focus */
export function typeIntoSearch(ch: string): void {
  useLibrary.getState().setFilters({ query: useLibrary.getState().filters.query + ch });
  searchEl?.focus();
}

/* --------------------------------- sidebar --------------------------------- */

function Sidebar() {
  const embed = useContext(LibraryEmbedCtx);
  const activeProject = useProjects((sp) => sp.activeId);
  const roots = useLibrary((s) => s.roots);
  const items = useLibrary((s) => s.items);
  const filters = useLibrary((s) => s.filters);
  const scanProgress = useLibrary((s) => s.scanProgress);
  const scanning = useLibrary((s) => s.scanning);
  const s = useLibrary.getState;

  const visibleRoots = useMemo(() => visibleLibraryRoots(roots, activeProject), [roots, activeProject]);
  const scopedItems = useMemo(() => visibleLibraryItems(items, roots, activeProject), [items, roots, activeProject]);
  const countFor = (rootId: string | null) =>
    scopedItems.filter((it) =>
      rootId === null ? !it.missing : it.locations.some((l) => l.rootId === rootId),
    ).length;

  return (
    <aside className="lib-sidebar">
      <div className="view-switch lib-kind">
        {/* FP2-0: icons, not words — the same three filters */}
        {(["all", "video", "image", "audio"] as const).map((k) => (
          <button key={k} className={`lib-kind-btn ${filters.mediaKind === k ? "on" : ""}`} title={k === "all" ? "Everything" : k === "video" ? "Videos only" : k === "image" ? "Images only" : "Audio only"} aria-label={k === "all" ? "All" : k === "video" ? "Videos" : k === "image" ? "Images" : "Audio"} onClick={() => s().setFilters({ mediaKind: k })}>
            {k === "all" ? <SquaresFour size={15} weight={filters.mediaKind === k ? "fill" : "regular"} /> : k === "video" ? <FilmStrip size={15} weight={filters.mediaKind === k ? "fill" : "regular"} /> : k === "image" ? <ImageSquare size={15} weight={filters.mediaKind === k ? "fill" : "regular"} /> : <Waveform size={15} weight={filters.mediaKind === k ? "fill" : "regular"} />}
          </button>
        ))}
      </div>
      {!embed && (
      <button
        className={`facet-chip offline-chip ${filters.showOffline ? "on" : ""}`}
        title="Offline items are files the library once knew that are no longer on disk"
        onClick={() => s().setFilters({ showOffline: !filters.showOffline })}
      >
        Show offline
      </button>
      )}
      <div className="lib-side-head">Directories</div>
      <button
        className={`lib-root-row ${filters.rootId === null ? "on" : ""}`}
        onClick={() => s().setFilters({ rootId: null })}
      >
        <Film size={13} />
        <span className="grow">All directories</span>
        <em>{countFor(null)}</em>
      </button>
      {visibleRoots.map((root) => (
        <div key={root.id} className={`lib-root-row ${filters.rootId === root.id ? "on" : ""}`}>
          <button className="lib-root-main" title={root.path} onClick={() => s().setFilters({ rootId: root.id })}>
            <span className="grow ell">{root.name}</span>
            {scanning[root.id] ? (
              <em className="scanning">
                <Loader2 size={11} className="spin" /> {scanning[root.id]}
              </em>
            ) : (
              <em>{countFor(root.id)}</em>
            )}
          </button>
          {root.kind !== "canvas" && !embed && (
            <button className="lib-mini" title="Rescan this directory" onClick={() => void s().rescanRoot(root.id)}>
              <RefreshCw size={12} />
            </button>
          )}
          {!embed && (
          <button
            className="lib-mini danger"
            title="Remove from library (files stay on disk)"
            onClick={() => void s().removeRoot(root.id)}
          >
            <Trash2 size={12} />
          </button>
          )}
          {scanProgress[root.id] && !scanProgress[root.id].done && (
            <span className="scan-pct">{scanProgress[root.id].found}…</span>
          )}
        </div>
      ))}
      {!embed && (

      <button className="lib-add" onClick={() => void s().addDirectory()}>
        <FolderPlus size={14} /> Add directory
      </button>
      )}

      <div className="grow" />
      <button
        className="lib-add ghost"
        title={
          isTauri
            ? "Write .broll-library.json into every directory — any program (or another device) can read it"
            : "Download the library as JSON"
        }
        onClick={() => void s().exportManifests()}
      >
        <FileJson size={14} /> Export JSON
      </button>
      {!isTauri && <div className="lib-note">Browser demo: folders last for this session only.</div>}
    </aside>
  );
}

/* ------------------------------ the embed head ------------------------------ */

/** FP3-3: the canvas dock panel's own head — the title, the search, and the videos / images toggles
 *  (the dock hides its generic head for this panel; the inner directory panel is gone from the
 *  embed — roots are picked in the Library TAB). A pressed toggle clicked again means everything. */
function EmbedHead() {
  const filters = useLibrary((s) => s.filters);
  const setFilters = useLibrary((s) => s.setFilters);
  const items = useVisibleItems();
  const { tags, categories } = useFacets();
  const names = useMemo(() => [...new Set(items.map((i) => i.name))].sort(), [items]);
  const token = filters.query.split(/\s+/).pop() ?? "";
  const suggestions = token.startsWith("@") ? categories : token.startsWith("#") ? tags : names;
  const kind = (k: "video" | "image" | "audio") => setFilters({ mediaKind: filters.mediaKind === k ? "all" : k });
  return (
    <div className="lib-embed-head">
      <span className="dock-panel-title">Library</span>
      <div className="lib-search">
        <AutoInput
          value={filters.query}
          onChange={(query) => setFilters({ query })}
          suggestions={suggestions}
          tokenMode
          placeholder="Search · @category · #tag"
          inputRef={{
            get current() {
              return searchEl;
            },
            set current(el) {
              searchEl = el as HTMLInputElement | null;
            },
          }}
        />
      </div>
      <div className="view-switch lib-kind" role="group" aria-label="Media kind">
        <button className={`lib-kind-btn ${filters.mediaKind === "video" ? "on" : ""}`} title={filters.mediaKind === "video" ? "Videos only — click again for everything" : "Videos only"} aria-label="Videos" aria-pressed={filters.mediaKind === "video"} onClick={() => kind("video")}>
          <FilmStrip size={15} weight={filters.mediaKind === "video" ? "fill" : "regular"} />
        </button>
        <button className={`lib-kind-btn ${filters.mediaKind === "image" ? "on" : ""}`} title={filters.mediaKind === "image" ? "Images only — click again for everything" : "Images only"} aria-label="Images" aria-pressed={filters.mediaKind === "image"} onClick={() => kind("image")}>
          <ImageSquare size={15} weight={filters.mediaKind === "image" ? "fill" : "regular"} />
        </button>
        <button className={`lib-kind-btn ${filters.mediaKind === "audio" ? "on" : ""}`} title={filters.mediaKind === "audio" ? "Audio only — click again for everything" : "Audio only"} aria-label="Audio" aria-pressed={filters.mediaKind === "audio"} onClick={() => kind("audio")}>
          <Waveform size={15} weight={filters.mediaKind === "audio" ? "fill" : "regular"} />
        </button>
      </div>
    </div>
  );
}

/* --------------------------------- toolbar --------------------------------- */

function Toolbar({ search = true }: { search?: boolean } = {}) {
  const filters = useLibrary((s) => s.filters);
  const setFilters = useLibrary((s) => s.setFilters);
  const clearFilters = useLibrary((s) => s.clearFilters);
  const exporting = useLibrary((s) => s.exporting);
  const bucketIds = useLibrary((s) => s.bucketIds);
  const items = useVisibleItems();
  const { tags, categories } = useFacets();

  // Suggestions follow the token being typed: @→categories, #→tags, else names.
  const names = useMemo(
    () => [...new Set(items.map((i) => i.name))].sort(),
    [items],
  );
  const token = filters.query.split(/\s+/).pop() ?? "";
  const suggestions = token.startsWith("@") ? categories : token.startsWith("#") ? tags : names;

  const active =
    filters.query || filters.tags.length > 0 || filters.categories.length > 0 || filters.minStars > 0 || filters.colors.length > 0;

  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  return (
    <div className="lib-toolbar">
      <div className="lib-toolbar-row">
        {search && (
          <div className="lib-search">
            <AutoInput
              value={filters.query}
              onChange={(query) => setFilters({ query })}
              suggestions={suggestions}
              tokenMode
              placeholder="Type to search · @category · #tag"
              inputRef={{
                get current() {
                  return searchEl;
                },
                set current(el) {
                  searchEl = el as HTMLInputElement | null;
                },
              }}
            />
          </div>
        )}
        <select
          className="lib-sort"
          value={filters.sort}
          onChange={(e) => setFilters({ sort: e.target.value as LibrarySort })}
          title="Sort"
        >
          <option value="added">Newest</option>
          <option value="name">Name</option>
          <option value="stars">Stars</option>
          <option value="duration">Duration</option>
        </select>
        <StarRow value={filters.minStars} onChange={(v) => setFilters({ minStars: v })} />
        <span className="lib-colors">
          {LIBRARY_COLORS.map((c) => (
            <button
              key={c}
              className={`color-dot ${c} ${filters.colors.includes(c) ? "on" : ""}`}
              title={`Filter: ${c}`}
              onClick={() => setFilters({ colors: toggle(filters.colors, c) as LibraryColor[] })}
            />
          ))}
        </span>
        {active && (
          <button className="chip-btn" onClick={clearFilters}>
            Clear
          </button>
        )}
        <span className="grow" />
        <button
          className="panel-btn accent"
          disabled={Boolean(exporting) || bucketIds.length === 0}
          title={
            bucketIds.length === 0
              ? "Right-click clips → Add to export bucket, then export the bucket here"
              : "Render every edited clip in the bucket (trim + speed) and copy the rest, named by their library names, into a folder you pick"
          }
          onClick={() => void useLibrary.getState().exportBrolls()}
        >
          {exporting ? (
            <>
              <Loader2 size={13} className="spin" /> {exporting.done}/{exporting.total} {exporting.current && `· ${exporting.current}`}
            </>
          ) : (
            <>
              <Download size={13} /> Export bucket ({bucketIds.length})
            </>
          )}
        </button>
      </div>
      {(categories.length > 0 || tags.length > 0) && (
        <div className="lib-toolbar-row chips">
          {categories.map((c) => (
            <button
              key={`c-${c}`}
              className={`facet-chip cat ${filters.categories.includes(c) ? "on" : ""}`}
              onClick={() => setFilters({ categories: toggle(filters.categories, c) })}
            >
              @{c}
            </button>
          ))}
          {tags.map((t) => (
            <button
              key={`t-${t}`}
              className={`facet-chip ${filters.tags.includes(t) ? "on" : ""}`}
              onClick={() => setFilters({ tags: toggle(filters.tags, t) })}
            >
              #{t}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------- cards ---------------------------------- */

const Card = React.memo(function Card({ item, longEdge, priority }: { item: LibraryItem; longEdge: number; priority: NeedPriority }) {
  const embed = useContext(LibraryEmbedCtx);
  const roots = useLibrary((s) => s.roots);
  const selected = useLibrary((s) => s.selectedId === item.id);
  const hovered = useLibrary((s) => s.hoveredId === item.id);
  const inBucket = useLibrary((s) => s.bucketIds.includes(item.id));
  const kind = item.mediaKind ?? "video";
  // the card media standard: the item's STORED picture (its poster, or an image's own stored bytes) at the tier its tile
  // needs, decoded before it shows; the clip plays on hover over the kept picture in the Library's own video slot
  const video = kind === "video" && !item.missing;
  const liveSrc = useItemSrc(hovered && video ? item : undefined, roots); // blob-backed clips resolve lazily, and only while hovered (G9 / rule 5)
  const source = useMemo(
    () => cardMediaFrom({ kind, handle: liveSrc ? { src: "ephemeral", url: liveSrc } : null, posterKey: item.posterKey, blobKey: kind === "image" ? item.mediaBlobKey : null, avgColor: "var(--bg-deep)", width: item.width, height: item.height }),
    [kind, liveSrc, item.posterKey, item.mediaBlobKey, item.width, item.height],
  );
  // FP2-0: a poster key whose blob is gone used to spin for ever — the store answers "missing" once, and the card asks for a new poster
  const onPictureMissing = useCallback(() => {
    if (item.posterKey) useLibrary.getState().posterMissing(item.id);
  }, [item.id, item.posterKey]);
  const owner = `library.card:${item.id}:${useId()}`; // the Library tab and the canvas dock's embed may show the same item
  useEffect(
    () => () => {
      if (useLibrary.getState().hoveredId === item.id) useLibrary.getState().setHovered(null);
    },
    [item.id],
  );

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    useApp.getState().openCtxMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        {
          label: inBucket ? "Remove from export bucket" : "Add to export bucket",
          run: () => useLibrary.getState().toggleBucket(item.id),
        },
        { label: "Open in editor", run: () => useLibrary.getState().openEditor(item.id) },
        ...(embed?.menuExtras?.(item) ?? []),
      ],
    });
  };

  // Each tile takes the clip's OWN aspect — no letterboxing anywhere; a sound file is a wide dark tile with its waveform mark
  const ratio = item.mediaKind === "audio" ? "16 / 7" : item.width && item.height ? `${item.width} / ${item.height}` : "9 / 16";

  return (
    <div
      className={`lib-card ${selected ? "on" : ""} ${item.missing ? "missing" : ""}`}
      onClick={() => {
        const st = useLibrary.getState();
        st.select(item.id);
        if (!embed && st.editingId && st.editingId !== item.id && !item.missing) st.openEditor(item.id);
        embed?.onPick?.(item);
      }}
      onDoubleClick={() => {
        if (item.missing) return;
        if (embed?.onDouble) embed.onDouble(item);
        else useLibrary.getState().openEditor(item.id);
      }}
      onContextMenu={onContextMenu}
      onMouseEnter={() => {
        if (!item.missing && useLibrary.getState().hoveredId !== item.id) useLibrary.getState().setHovered(item.id);
      }}
      onMouseLeave={() => {
        if (useLibrary.getState().hoveredId === item.id) useLibrary.getState().setHovered(null);
      }}
    >
      <div className="lib-thumb" style={{ aspectRatio: ratio }}>
        {item.mediaKind === "audio" ? (
          <div className="lib-audio-tile" title="a sound file">
            <Waveform size={22} weight="bold" />
            <span className="lib-audio-bars" aria-hidden>
              {Array.from({ length: 24 }, (_, i) => (
                <i key={i} style={{ height: `${18 + Math.abs(Math.sin(i * 1.7 + item.name.length)) * 60}%` }} />
              ))}
            </span>
            {item.durationSec !== undefined && <span className="dur">{formatDuration(item.durationSec)}</span>}
          </div>
        ) : kind === "image" && !source.pictureKey ? (
          <ImageThumb item={item} />
        ) : (
          <CardMedia nodeId={item.id} owner={owner} source={source} cssLongEdge={longEdge} zoomAware={false} priority={priority} hovered={hovered && video} surface="library.hover" onPictureMissing={onPictureMissing}>
            {source.pictureKey ? null : item.missing ? (
              <div className="lib-thumb-empty lib-thumb-over">missing</div>
            ) : item.probeQueued ? (
              <div className="lib-thumb-empty lib-thumb-over">
                <Loader2 size={15} className="spin" />
              </div>
            ) : (
              // FP2-0: a card with no poster and no probe running is not "loading" — it offers to make one
              <button
                className="lib-thumb-empty lib-thumb-retry lib-thumb-over"
                title="No preview yet — make one"
                onClick={(e) => {
                  e.stopPropagation();
                  useLibrary.getState().reprobe(item.id);
                }}
              >
                <ArrowsClockwise size={15} />
              </button>
            )}
          </CardMedia>
        )}
        {item.color && <span className={`color-dot small ${item.color}`} />}
        {item.durationSec != null && <span className="dur">{formatDuration(item.durationSec)}</span>}
        {item.edit && <span className="edit-badge" title="Has a saved trim / speed edit">✂</span>}
        {item.locations.length > 1 && (
          <span className="loc-badge" title={`This exact file exists in ${item.locations.length} places`}>
            ×{item.locations.length}
          </span>
        )}
        {inBucket && (
          <span className="bucket-badge" title="In the export bucket">
            <Download size={9} />
          </span>
        )}
        {item.missing && <span className="missing-overlay">file offline</span>}
        <span className="card-stars">
          <StarRow value={item.stars} size={12} onChange={(v) => useLibrary.getState().updateItem(item.id, { stars: v })} />
        </span>
      </div>
    </div>
  );
});

/** an image the Library has no stored picture of yet (a disk image scanned before image posters, or one whose probe is pending): the file itself */
function ImageThumb({ item }: { item: LibraryItem }) {
  const roots = useLibrary((s) => s.roots);
  const src = useItemSrc(item, roots);
  return src ? <img src={src} alt="" loading="lazy" decoding="async" /> : <div className="lib-thumb-empty"><Loader2 size={15} className="spin" /></div>;
}


/** Copy an image item to the OS clipboard as PNG (works in Chrome/Explorer). */
export async function copyItemImage(item: LibraryItem, roots: import("./types").LibraryRoot[]): Promise<void> {
  const src = item.mediaBlobKey ? await getPosterUrl(item.mediaBlobKey) : itemSrc(item, roots);
  if (!src) return;
  try {
    const blob: Blob = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas");
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        c.getContext("2d")!.drawImage(img, 0, 0);
        c.toBlob((b) => (b ? resolve(b) : reject(new Error("encode failed"))), "image/png");
      };
      img.onerror = () => reject(new Error("load failed"));
      img.src = src;
    });
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    useApp.getState().toast("Image copied — paste anywhere");
  } catch (err) {
    useApp.getState().toast(`Copy failed: ${String(err)}`);
  }
}

const shotVidCache = new Map<string, HTMLVideoElement>(); // bounded to ONE element (Phase 5, G2) — see takeScreenshotInner
let shotSlotRelease: (() => void) | null = null;

/** Flash a small preview of the EXACT captured pixels — ground truth. */
function showShotProof(blob: Blob, label: string): void {
  const url = URL.createObjectURL(blob);
  const el = document.createElement("div");
  el.className = "shot-proof";
  // Phase 10 review: label is a user-typed name — build DOM, never innerHTML
  // (the app's no-innerHTML stance; this was the one remaining sink).
  const img = document.createElement("img");
  img.src = url;
  img.alt = "";
  const span = document.createElement("span");
  span.textContent = label;
  el.append(img, span);
  document.body.appendChild(el);
  setTimeout(() => {
    el.classList.add("out");
    setTimeout(() => {
      el.remove();
      URL.revokeObjectURL(url);
    }, 300);
  }, 2200);
}

/** Grab the video's CURRENT frame at full native resolution: PNG into the
 *  library (category "screenshot", under this canvas) and — when the video
 *  lives on the canvas — an image node placed right beside it. */
export async function takeScreenshot(item: LibraryItem | null, video: HTMLVideoElement | null): Promise<void> {
  if (!item) return;
  let stage = "start";
  const crumb = (st: string) => {
    stage = st;
    console.log(`[shot] ${st}`);
  };
  const watchdog = setTimeout(() => console.error(`[shot] STUCK at stage: ${stage}`), 5000);
  try {
    await takeScreenshotInner(item, video, crumb);
  } catch (err) {
    console.error(`[shot] FAILED at stage ${stage}:`, err);
    useApp.getState().toast(`Screenshot error at ${stage}: ${String(err)}`);
  } finally {
    clearTimeout(watchdog);
  }
}

async function takeScreenshotInner(
  item: LibraryItem,
  video: HTMLVideoElement | null,
  crumb: (s: string) => void,
): Promise<void> {
  crumb("guard");
  if (!video || video.videoWidth === 0 || video.readyState < 2) {
    useApp.getState().toast("Player still loading — try again in a second");
    return;
  }
  const grab = (el: HTMLVideoElement): Promise<Blob | null> =>
    new Promise((resolve) => {
      const c = document.createElement("canvas");
      c.width = el.videoWidth;
      c.height = el.videoHeight;
      c.getContext("2d")!.drawImage(el, 0, 0);
      try {
        c.toBlob(resolve, "image/png");
      } catch {
        resolve(null); // tainted canvas (file-served media without CORS)
      }
    });

  const targetT = video.currentTime;
  let capturePath = "live";
  crumb("grab-live");
  let blob = await grab(video);
  if (!blob) {
    if ((item.size ?? 0) > 150 * 1024 * 1024 || (item.durationSec ?? 0) > 240) {
      useApp.getState().toast("This video is too large for frame capture (for now)");
      return;
    }
    crumb("grab-refetch");
    capturePath = "refetch";
    // Tainted source (file-served media): capture from a same-origin blob
    // URL with a canonical, EVENT-driven seek — wait for readiness, seek,
    // await `seeked`, verify we landed, retry once, settle two frames.
    try {
      let off = shotVidCache.get(video.currentSrc);
      if (!off) {
        // one offscreen <video> at a time: release the previous decoder + revoke its URL (Phase 5, G2)
        for (const [k, prev] of shotVidCache) {
          const prevUrl = prev.src;
          prev.removeAttribute("src");
          prev.load();
          urlCache.releaseForeign("library.screenshot", prevUrl);
          shotVidCache.delete(k);
        }
        shotSlotRelease?.();
        const resp = await fetch(video.currentSrc);
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        urlCache.registerForeign("library.screenshot", url, blob.size);
        shotSlotRelease = acquireVideoSlot("library.screenshot");
        off = document.createElement("video");
        off.muted = true;
        off.preload = "auto";
        off.src = url;
        shotVidCache.set(video.currentSrc, off);
      }
      const ev = (name: string, ms: number) =>
        new Promise<boolean>((res) => {
          const t = setTimeout(() => res(false), ms);
          off.addEventListener(
            name,
            () => {
              clearTimeout(t);
              res(true);
            },
            { once: true },
          );
        });
      if (off.readyState < 1) await ev("loadedmetadata", 6000);
      if (off.readyState < 2) await ev("canplay", 6000);
      const want = Math.min(targetT, Math.max(0, (off.duration || targetT + 1) - 0.05));
      type RVFC = (cb: (now: number, meta: { mediaTime: number }) => void) => number;
      const rvfc = (off as HTMLVideoElement & { requestVideoFrameCallback?: RVFC }).requestVideoFrameCallback?.bind(off);
      if (rvfc) {
        // the only real guarantee: wait until a frame AT the target time has
        // actually been PRESENTED — `seeked` alone reports decoder position,
        // and drawImage before presentation returns the stale frame (the
        // identical-screenshots bug, final form)
        const presented = await new Promise<boolean>((res) => {
          const deadline = setTimeout(() => res(false), 5000);
          const onFrame = (_now: number, meta: { mediaTime: number }) => {
            if (Math.abs(meta.mediaTime - want) < 0.15) {
              clearTimeout(deadline);
              res(true);
            } else rvfc(onFrame);
          };
          rvfc(onFrame);
          off.currentTime = want;
        });
        if (!presented) {
          // the frame provably never presented — refuse to emit a stale grab
          useApp.getState().toast(`Screenshot failed to land @ ${want.toFixed(1)}s — try pausing there first`);
          return;
        }
      } else {
        for (let attempt = 0; attempt < 2; attempt++) {
          off.currentTime = want;
          await ev("seeked", 4000);
          if (Math.abs(off.currentTime - want) < 0.3) break;
        }
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      blob = await grab(off);
    } catch {
      blob = null;
    }
  }
  if (!blob) {
    useApp.getState().toast("Screenshot failed — the video source couldn't be captured");
    return;
  }
  crumb("ingest-prep");
  const t = video.currentTime;
  const name = `${item.name} · ${t.toFixed(1)}s`;
  const { canvasStore } = await import("../../state/canvasStore");
  const cs = canvasStore.getState();
  const lib = useLibrary.getState();
  crumb("ingest");
  const id = await lib.ingestExternal(
    {
      hash: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`,
      size: blob.size,
      name,
      relKey: `shot:${item.id}:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
      width: video.videoWidth,
      height: video.videoHeight,
      mediaBlob: blob,
    },
    { canvasId: cs.id ?? "canvas", canvasName: cs.name },
  );
  crumb("update-item");
  lib.updateItem(id, {
    mediaKind: "image",
    categories: [...new Set([...(lib.items[id]?.categories ?? []), "screenshot"])],
    origin: { ...(item.origin ?? {}), createdAt: Date.now() },
  });
  // beside its source node, when this video lives on the open canvas
  crumb("node-place");
  const shot = await dispatch("library.screenshotToCanvas", { itemId: id, sourceItemId: item.id, name, width: video.videoWidth, height: video.videoHeight });
  const placed = shot.ok && (shot.value as { nodeId: string | null }).nodeId;
  crumb("toast");
  useApp.getState().toast(
    `${placed ? "Screenshot beside the video" : "Screenshot in the library"} · frame @ ${targetT.toFixed(1)}s (${capturePath})`,
  );
  showShotProof(blob, `${targetT.toFixed(1)}s`);
}

const COL_GAP = 10;

function aspectOf(item: LibraryItem): number {
  return item.width && item.height ? item.width / item.height : 9 / 16;
}

function Grid({ items }: { items: LibraryItem[] }) {
  const [tileW, setTileW] = useTileSize("library", 150);
  const roots = useLibrary((s) => s.roots);
  const gridRef = useRef<HTMLDivElement>(null);
  const [containerW, setContainerW] = useState(0);
  const [win, setWin] = useState({ top: 0, height: 800 });

  // Column count follows the AVAILABLE width — measured on the grid but
  // never influenced by its own content (min-width:0 + width:100% in CSS
  // break the feedback loop that once locked the first mount at 4 columns).
  // A next-frame re-measure catches the first paint; window resize and a
  // ResizeObserver catch everything after.
  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 40) setContainerW(w);
      setWin((prev) => ({ ...prev, height: el.clientHeight }));
    };
    measure();
    const raf = requestAnimationFrame(measure);
    const late = setTimeout(measure, 150); // panels that animate/settle late
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    const onScroll = () => setWin({ top: el.scrollTop, height: el.clientHeight });
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(late);
      ro.disconnect();
      window.removeEventListener("resize", measure);
      el.removeEventListener("scroll", onScroll);
    };
  }, [tileW]);

  // JUSTIFIED masonry: the slider sets density (how many columns fit), but
  // the real column width is computed to consume the container exactly —
  // edge to edge, no leftover strip, at every slider value. Layout stays
  // pure math, so only viewport tiles (± overscan) ever render.
  const inner = Math.max(0, containerW - 24);
  const colCount = Math.max(1, Math.floor((inner + COL_GAP) / (tileW + COL_GAP)));
  // never let a zero/early measurement produce invisible zero-width cards
  const colW = Math.max(60, colCount > 0 ? (inner - (colCount - 1) * COL_GAP) / colCount : tileW);
  const layout = useMemo(() => {
    const heights = new Array<number>(colCount).fill(0);
    const cells: { item: LibraryItem; x: number; y: number; h: number }[] = [];
    for (const item of items) {
      let best = 0;
      for (let c = 1; c < colCount; c++) if (heights[c] < heights[best] - 0.5) best = c;
      const h = colW / aspectOf(item);
      cells.push({ item, x: Math.round(best * (colW + COL_GAP)), y: heights[best], h });
      heights[best] += h + COL_GAP;
    }
    return { cells, total: Math.max(0, ...heights) };
  }, [items, colCount, colW]);

  const OVERSCAN = 900;
  const visible = layout.cells.filter((c) => c.y + c.h > win.top - OVERSCAN && c.y < win.top + win.height + OVERSCAN);

  const roots0 = roots.length === 0;
  if (roots0 && items.length === 0) {
    return (
      <div className="lib-empty">
        <div className="big">Point the library at your media folders</div>
        <div>Add a directory on the left — every video and image inside gets scanned and cataloged. Files never move.</div>
      </div>
    );
  }

  return (
    <div className="lib-grid" ref={gridRef}>
      <div className="lib-size-float">
        <SizeCtl value={tileW} onChange={setTileW} />
      </div>
      <div className="lib-abs" style={{ height: layout.total, width: inner }}>
        {visible.map((c) => (
          <div key={c.item.id} className="lib-abs-cell" style={{ transform: `translate(${c.x}px, ${c.y}px)`, width: Math.floor(colW) }}>
            <Card item={c.item} longEdge={Math.round(Math.max(colW, c.h))} priority={c.y + c.h > win.top && c.y < win.top + win.height ? PRIORITY.visible : PRIORITY.near} />
          </div>
        ))}
      </div>
      {items.length === 0 && <div className="lib-note">Nothing matches these filters.</div>}
    </div>
  );
}

/* ------------------------------ chips (editor) ------------------------------ */

export function ChipEditor({
  label,
  values,
  pool,
  placeholder,
  onChange,
}: {
  label: string;
  values: string[];
  pool: string[];
  placeholder: string;
  onChange: (next: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const add = (v: string) => {
    const clean = v.trim();
    if (clean && !values.includes(clean)) onChange([...values, clean]);
    setDraft("");
  };
  const quick = pool.filter((p) => !values.includes(p)).slice(0, 10);
  return (
    <>
      <label className="meta-label">{label}</label>
      <div className="tag-row">
        <AutoInput
          className="grow"
          value={draft}
          onChange={setDraft}
          suggestions={pool}
          placeholder={placeholder}
          onEnter={() => add(draft)}
        />
        <button className="icon-btn" title={`Add ${label.toLowerCase()}`} onClick={() => add(draft)}>
          <Plus size={14} />
        </button>
      </div>
      {values.length > 0 && (
        <div className="tag-chips">
          {values.map((v) => (
            <span key={v} className="tag-chip">
              {v}
              <button title="Remove" onClick={() => onChange(values.filter((x) => x !== v))}>
                <X size={10} />
              </button>
            </span>
          ))}
        </div>
      )}
      {quick.length > 0 && (
        <div className="tag-chips quick">
          {quick.map((v) => (
            <button key={v} className="facet-chip" onClick={() => add(v)}>
              + {v}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/* ---------------------------------- shell ---------------------------------- */

export function LibraryView({ embed }: { embed?: LibraryEmbed } = {}) {
  const init = useLibrary((s) => s.init);
  // an embed opens fresh: whatever pills/search the main tab (or the other
  // embed) left behind must not silently empty this view
  const canvasEmbed = embed?.mode === "canvas"; // FP3-3: the dock panel — its own head, no inner directory panel, no toggle
  const [sideOpen, setSideOpen] = useState(!embed);
  useEffect(() => {
    if (embed) {
      useLibrary.getState().setFilters({
        mediaKind: embed.mode === "docs" ? "video" : "image",
        query: "",
        rootId: null,
        showOffline: false,
      });
      useLibrary.setState({ embedOwnsFilters: true });
    } else if (useLibrary.getState().embedOwnsFilters) {
      // FP2-0: the canvas panel had left "images only" behind — the tab then showed "Nothing matches" over a directory of videos
      useLibrary.getState().setFilters({ mediaKind: "all", query: "", showOffline: false });
      useLibrary.setState({ embedOwnsFilters: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const items = useFilteredItems();
  useEffect(() => {
    // posters are probed when the tab mounts, never at boot (Phase 5, G9); FP2-0: an init another caller already saw fail is retried here, so the mount can still reach probeMissing
    const go = () => useLibrary.getState().probeMissing();
    void init()
      .then(go)
      .catch(() => useLibrary.getState().init().then(go).catch(() => {}));
  }, [init]);

  return (
    <LibraryEmbedCtx.Provider value={embed ?? null}>
      <div className={`library-view ${embed ? `embed embed-${embed.mode}` : ""}`}>
        {sideOpen && !canvasEmbed && <Sidebar />}
        <div className="lib-main">
          {canvasEmbed && <EmbedHead />}
          <div className="lib-topline">
            {embed && !canvasEmbed && (
              <button
                className={`icon-btn side-toggle ${sideOpen ? "on" : ""}`}
                title={sideOpen ? "Hide filters" : "Show filters"}
                onClick={() => setSideOpen((v) => !v)}
              >
                <PanelLeft size={14} />
              </button>
            )}
            <Toolbar search={!canvasEmbed} />
          </div>
          <Grid items={items} />
        </div>
        {(!embed || embed.mode === "docs") && <ItemPreview />}
      </div>
    </LibraryEmbedCtx.Provider>
  );
}
