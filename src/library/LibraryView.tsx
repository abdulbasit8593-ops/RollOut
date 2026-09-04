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
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import gsap from "gsap";
import {
  Camera,
  PanelLeft,
  Maximize2,
  Copy,
  Download,
  FolderPlus,
  FileJson,
  Film,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useFacets, useFilteredItems, useLibrary } from "./libraryStore";
import { dispatch } from "../kernel/commands/bus";
import { matchesKey } from "../shortcuts/keymap";
import { itemSrc } from "./libraryFs";
import { absolutePath } from "./libraryCore";
import { getPosterUrl, usePosterUrl } from "../media/posterUrls";
import { useItemSrc } from "./useItemSrc";
import { useVideoSlot } from "../media/useVideoSlot";
import { urlCache } from "../kernel/media/urlCache";
import { acquireVideoSlot } from "../kernel/media/videoSlots";
import { formatDuration } from "../utils/format";
import { isTauri } from "../platform/platform";
import { SizeCtl, useTileSize } from "../media/SizeCtl";
import { useApp } from "../state/appStore";
import { useProjects } from "../projects/projectsStore";
import { StarRow } from "./StarRow";
import { AutoInput } from "./AutoInput";
import { Timeline } from "./Timeline";
import {
  LIBRARY_COLORS,
  type ClipEdit,
  type LibraryColor,
  type LibraryItem,
  type LibrarySort,
} from "./types";

const reducedMotion = () =>
  typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v.toFixed(v >= 10 ? 0 : 1)} ${units[u]}`;
}

function fmtT(t: number): string {
  const m = Math.floor(t / 60);
  const s = (t - m * 60).toFixed(1).padStart(4, "0");
  return `${m}:${s}`;
}

/** How the library is being hosted. The full tab passes nothing; the docs
 *  and canvas embeds override click/double-click and add menu items. */
export interface LibraryEmbed {
  mode: "docs" | "canvas";
  onPick?: (item: LibraryItem) => void;
  onDouble?: (item: LibraryItem) => void;
  menuExtras?: (item: LibraryItem) => { label: string; run: () => void }[];
}
export const LibraryEmbedCtx = createContext<LibraryEmbed | null>(null);

/** the search input, reachable by the type-anywhere listener */
let searchEl: HTMLInputElement | null = null;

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

  const countFor = (rootId: string | null) =>
    Object.values(items).filter((it) =>
      rootId === null ? !it.missing : it.locations.some((l) => l.rootId === rootId),
    ).length;

  return (
    <aside className="lib-sidebar">
      <div className="view-switch lib-kind">
        {(["all", "video", "image"] as const).map((k) => (
          <button key={k} className={filters.mediaKind === k ? "on" : ""} onClick={() => s().setFilters({ mediaKind: k })}>
            {k === "all" ? "All" : k === "video" ? "Videos" : "Images"}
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
      {roots
        .filter((r) => r.kind !== "canvas" || !r.projectId || r.projectId === activeProject)
        .map((root) => (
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
            title="Remove (files stay on disk; metadata is kept)"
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

/* --------------------------------- toolbar --------------------------------- */

function Toolbar() {
  const filters = useLibrary((s) => s.filters);
  const setFilters = useLibrary((s) => s.setFilters);
  const clearFilters = useLibrary((s) => s.clearFilters);
  const exporting = useLibrary((s) => s.exporting);
  const bucketIds = useLibrary((s) => s.bucketIds);
  const items = useLibrary((s) => s.items);
  const { tags, categories } = useFacets();

  // Suggestions follow the token being typed: @→categories, #→tags, else names.
  const names = useMemo(
    () => [...new Set(Object.values(items).map((i) => i.name))].sort(),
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

const Card = React.memo(function Card({ item }: { item: LibraryItem }) {
  const embed = useContext(LibraryEmbedCtx);
  const roots = useLibrary((s) => s.roots);
  const selected = useLibrary((s) => s.selectedId === item.id);
  const hovered = useLibrary((s) => s.hoveredId === item.id);
  const inBucket = useLibrary((s) => s.bucketIds.includes(item.id));
  const posterUrl = usePosterUrl(item.posterKey);
  const [videoOn, setVideoOn] = useState(false);
  const liveSrc = useItemSrc(hovered ? item : undefined, roots); // blob-backed clips resolve lazily, and only while hovered (G9 / rule 5)
  const src = hovered && !item.missing && (item.mediaKind ?? "video") === "video" ? liveSrc : null;
  useVideoSlot("library.hover", !!src); // rule 6
  useEffect(() => {
    if (!hovered) setVideoOn(false);
  }, [hovered]);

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

  // Each tile takes the clip's OWN aspect — no letterboxing anywhere.
  const ratio = item.width && item.height ? `${item.width} / ${item.height}` : "9 / 16";

  return (
    <div
      className={`lib-card ${selected ? "on" : ""} ${item.missing ? "missing" : ""}`}
      onClick={() => {
        useLibrary.getState().select(item.id);
        embed?.onPick?.(item);
      }}
      onDoubleClick={() => {
        if (item.missing) return;
        if (embed?.onDouble) embed.onDouble(item);
        else useLibrary.getState().openEditor(item.id);
      }}
      onContextMenu={onContextMenu}
      onMouseEnter={() => !item.missing && useLibrary.getState().setHovered(item.id)}
      onMouseLeave={() => {
        if (useLibrary.getState().hoveredId === item.id) useLibrary.getState().setHovered(null);
      }}
    >
      <div className="lib-thumb" style={{ aspectRatio: ratio }}>
        {(item.mediaKind ?? "video") === "image" ? (
          <ImageThumb item={item} />
        ) : posterUrl ? (
          <img src={posterUrl} alt="" loading="lazy" decoding="async" />
        ) : (
          <div className="lib-thumb-empty">
            {item.missing ? "missing" : <Loader2 size={15} className="spin" />}
          </div>
        )}
        {src && (
          <video
            className={`hoverv ${videoOn ? "on" : ""}`}
            src={src}
            muted
            autoPlay
            loop
            playsInline
            onPlaying={() => setVideoOn(true)}
          />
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

function ImageThumb({ item }: { item: LibraryItem }) {
  const roots = useLibrary((s) => s.roots);
  const src = useItemSrc(item, roots);
  return src ? <img src={src} alt="" loading="lazy" decoding="async" /> : <div className="lib-thumb-empty"><Loader2 size={15} className="spin" /></div>;
}


/** Copy an image item to the OS clipboard as PNG (works in Chrome/Explorer). */
async function copyItemImage(item: LibraryItem, roots: import("./types").LibraryRoot[]): Promise<void> {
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

const editorBlobCache = new Map<string, string>();
/** Same-origin playback source for the editor: file-served URLs are fetched
 *  once and replayed from a blob URL, which un-taints the canvas — the
 *  screenshot then grabs the LITERAL on-screen frame. */
function useSameOriginSrc(src: string | null, sizeHint = 0): string | null {
  const [out, setOut] = useState<string | null>(src);
  useEffect(() => {
    let alive = true;
    if (!src) {
      setOut(null);
      return;
    }
    if (src.startsWith("blob:") || src.startsWith("data:") || sizeHint > 80 * 1024 * 1024) {
      setOut(src); // big files play streamed — never buffered whole
      return;
    }
    const cached = editorBlobCache.get(src);
    if (cached) {
      setOut(cached);
      return;
    }
    setOut(src); // play immediately; swap when the bytes land
    void fetch(src)
      .then((r) => {
        if (!r.ok) throw new Error(`fetch ${r.status}`);
        return r.blob();
      })
      .then((b) => {
        if (b.size === 0) throw new Error("empty blob");
        const url = URL.createObjectURL(b);
        editorBlobCache.set(src, url);
        urlCache.registerForeign("library.editor", url, b.size); // counted by MediaService.stats (rule 7 exception: the un-taint copy)
        if (alive) setOut(url);
      })
      .catch(() => {}); // keep playing the direct source
    return () => {
      alive = false;
    };
  }, [src]);
  return out;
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
  const { canvasStore } = await import("../state/canvasStore");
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
            <Card item={c.item} />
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

/* --------------------------------- editor ---------------------------------- */

const NUDGE = 0.05;

// (FP1-2: the canvas no longer mounts this editor — the Inspector replaced it; the Library tab and the Documents embed mount <Editor /> themselves)

function Editor() {
  const editingId = useLibrary((s) => s.editingId);
  const item = useLibrary((s) => (s.editingId ? s.items[s.editingId] : undefined));
  const roots = useLibrary((s) => s.roots);
  const allItems = useLibrary((s) => s.items);
  const { tags, categories } = useFacets();
  const panelRef = useRef<HTMLElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const nameRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [duration, setDuration] = useState(0);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [edit, setEdit] = useState<ClipEdit>({ inSec: 0, outSec: 0, speed: 1 });
  const commitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pools = useMemo(() => {
    const list = Object.values(allItems);
    return {
      names: [...new Set(list.map((i) => i.name))].sort(),
      descs: [...new Set(list.map((i) => i.description).filter(Boolean))].sort(),
    };
  }, [allItems]);

  // Reset local state when a different clip opens.
  useEffect(() => {
    if (!item) return;
    setName(item.name);
    setDescription(item.description);
    const dur = item.durationSec ?? 0;
    setDuration(dur);
    setEdit(item.edit ?? { inSec: 0, outSec: dur, speed: 1 });
    setT(item.edit?.inSec ?? 0);
    setMuted(true);
    if (!reducedMotion() && panelRef.current) {
      gsap.fromTo(panelRef.current, { x: 36, opacity: 0 }, { x: 0, opacity: 1, duration: 0.26, ease: "power2.out", clearProps: "x,opacity" });
    }
  }, [editingId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Playhead follows the video; playback loops inside [in, out].
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const v = videoRef.current;
      if (v) {
        if (!v.paused && edit.outSec > 0.05 && v.currentTime >= edit.outSec - 0.02) v.currentTime = edit.inSec;
        setT(v.currentTime);
        setPlaying(!v.paused);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [edit.inSec, edit.outSec]);

  const commitEdit = (next?: ClipEdit) => {
    if (!item) return;
    const e = next ?? edit;
    const whole = e.inSec <= 0.01 && e.outSec >= duration - 0.01 && e.speed === 1;
    useLibrary.getState().updateItem(item.id, { edit: whole ? undefined : { ...e } });
  };
  const liveEdit = (patch: Partial<ClipEdit>) => {
    setEdit((prev) => {
      const next = { ...prev, ...patch };
      if (videoRef.current) videoRef.current.playbackRate = next.speed;
      if (commitTimer.current) clearTimeout(commitTimer.current);
      commitTimer.current = setTimeout(() => commitEdit(next), 350);
      return next;
    });
  };

  // The editor's keyboard: transport, trim nudges, type-to-rename, Esc.
  useEffect(() => {
    if (!editingId) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
      if (e.key === "Escape") {
        if (useApp.getState().paletteOpen) return; // the palette owns Esc while it is open
        if (typing) (el as HTMLElement).blur();
        else useLibrary.getState().openEditor(null);
        e.stopImmediatePropagation();
        e.preventDefault();
        return;
      }
      if (typing) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
        const it = useLibrary.getState().items[editingId ?? ""];
        if (it && (it.mediaKind ?? "video") === "image") {
          e.preventDefault();
          e.stopImmediatePropagation();
          void copyItemImage(it, useLibrary.getState().roots);
          return;
        }
      }
      const v = videoRef.current;
      const k = e.key.toLowerCase();
      if (matchesKey(e, "editor.restart")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (v) {
          v.currentTime = edit.inSec;
          void v.play();
        }
      } else if (matchesKey(e, "editor.playPause")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (v) void (v.paused ? v.play() : v.pause());
      } else if (matchesKey(e, "editor.screenshot")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setTimeout(() => void takeScreenshot(useLibrary.getState().items[editingId ?? ""] ?? null, v), 0);
      } else if (matchesKey(e, "editor.seekBack5s") || matchesKey(e, "editor.seekFwd5s")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (v) v.currentTime = Math.min(v.duration || 1e9, Math.max(0, v.currentTime + (matchesKey(e, "editor.seekFwd5s") ? 5 : -5)));
      } else if (matchesKey(e, "editor.seekBackFrames") || matchesKey(e, "editor.seekFwdFrames")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const step = 3 / 30; // three frames at 30fps
        if (v) v.currentTime = Math.min(v.duration || 1e9, Math.max(0, v.currentTime + (matchesKey(e, "editor.seekFwdFrames") ? step : -step)));
      } else if (k === "w" || k === "s") {
        e.preventDefault();
        const delta = k === "w" ? 0.01 : -0.01;
        liveEdit({ speed: Math.min(4, Math.max(0.25, Math.round((edit.speed + delta) * 100) / 100)) });
      } else if ((e.ctrlKey || e.metaKey) && k === "a") {
        e.preventDefault();
        const inSec = e.shiftKey
          ? Math.max(0, edit.inSec - NUDGE)
          : Math.min(edit.outSec - 0.1, edit.inSec + NUDGE);
        liveEdit({ inSec });
      } else if ((e.ctrlKey || e.metaKey) && k === "d") {
        e.preventDefault();
        const outSec = e.shiftKey
          ? Math.min(duration, edit.outSec + NUDGE)
          : Math.max(edit.inSec + 0.1, edit.outSec - NUDGE);
        liveEdit({ outSec });
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editingId, edit.inSec, edit.outSec, edit.speed, duration]); // eslint-disable-line react-hooks/exhaustive-deps

  // hooks MUST all precede this early return — see the ordering assert below
  const manualW = useApp((s2) => s2.inspectorW["lib-editor"] ?? null);
  const editDrag = useRef<{ x: number; w: number } | null>(null);
  const liveSrc = useItemSrc(item, roots); // blob-backed clips resolve lazily (G9)
  const rawSrc = item && !item.missing ? liveSrc : null;
  const heavy = (item?.durationSec ?? 0) > 240 || (item?.size ?? 0) > 80 * 1024 * 1024;
  const playSrc = useSameOriginSrc(rawSrc, heavy ? Number.MAX_SAFE_INTEGER : (item?.size ?? 0));
  useVideoSlot("library.editor", !!(playSrc ?? rawSrc) && !!item && (item.mediaKind ?? "video") === "video"); // rule 6
  // when the same-origin blob lands mid-viewing, the element remounts —
  // carry position and play-state across seamlessly
  const resumeRef = useRef<{ t: number; playing: boolean } | null>(null);
  useEffect(() => {
    const v = videoRef.current;
    return () => {
      if (v && v.currentTime > 0) resumeRef.current = { t: v.currentTime, playing: !v.paused };
    };
  }, [playSrc]);

  if (!item) return null;
  const src = playSrc ?? rawSrc;
  const update = (patch: Partial<LibraryItem>) => useLibrary.getState().updateItem(item.id, patch);

  // Panel width follows the clip's aspect so 4:5 / 3:4 / 9:16 all show big;
  // the stage itself is sized by aspect-ratio so there are ZERO bars.
  const aspect = item.width && item.height ? item.width / item.height : 9 / 16;
  const targetH = Math.min(Math.round(window.innerHeight * 0.56), 660);
  const autoW = Math.min(760, Math.max(370, Math.round(targetH * aspect) + 26));
  const panelW = manualW != null ? Math.min(Math.round(window.innerWidth * 0.85), Math.max(340, manualW)) : autoW;

  const onLoadedMetadata = () => {
    const v = videoRef.current!;
    const dur = v.duration || item.durationSec || 0;
    setDuration(dur);
    setEdit((prev) => (prev.outSec === 0 ? { ...prev, outSec: dur } : { ...prev, outSec: Math.min(prev.outSec, dur) }));
    v.currentTime = edit.inSec;
    v.playbackRate = edit.speed;
    void v.play().catch(() => undefined);
  };

  const togglePlay = () => {
    const v = videoRef.current;
    if (v) void (v.paused ? v.play() : v.pause());
  };
  const scrub = (time: number) => {
    const v = videoRef.current;
    if (v) v.currentTime = time;
    setT(time);
  };

  return (
    <aside className="side-panel lib-details" ref={panelRef} style={{ width: panelW }}>
      <div
        className="panel-resize"
        title="Drag to resize"
        onPointerDown={(e) => {
          e.preventDefault();
          editDrag.current = { x: e.clientX, w: panelW };
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = editDrag.current;
          if (d) useApp.getState().setInspectorW("lib-editor", d.w + (d.x - e.clientX));
        }}
        onPointerUp={(e) => {
          editDrag.current = null;
          (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
        }}
      />
      <div className="panel-head">
        <div className="grow">
          <AutoInput
            className="edit-name"
            value={name}
            onChange={setName}
            onCommit={() => name.trim() && name !== item.name && update({ name: name.trim() })}
            suggestions={pools.names}
            placeholder="Clip name"
            inputRef={nameRef}
          />
        </div>
        <button className="icon-btn" title="Close (Esc)" onClick={() => useLibrary.getState().openEditor(null)}>
          <X size={15} />
        </button>
      </div>

      <div className="meta-tab">
        {src && (item.mediaKind ?? "video") === "image" && (
          <>
            <div className="edit-stage" style={{ aspectRatio: `${item.width ?? 3} / ${item.height ?? 4}` }}>
              <img src={src} alt={item.name} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
            </div>
            <div className="panel-actions-row">
              <button
                className="panel-btn"
                onClick={() => useApp.getState().setFullscreen({ kind: "image", src, name: item.name })}
              >
                <Maximize2 size={13} /> Fullscreen
              </button>
              <button
                className="panel-btn"
                title="Copy this image to the clipboard — paste it in Chrome, Explorer, anywhere (Ctrl+C)"
                onClick={() => void copyItemImage(item, roots)}
              >
                <Copy size={13} /> Copy image
              </button>
            </div>
            {item.origin && (
              <div className="meta-facts">
                {item.origin.prompt && (
                  <div className="fact-prompt">
                    <em>Prompt</em>
                    <span>{item.origin.prompt}</span>
                  </div>
                )}
                {item.origin.projectName && (
                  <div>
                    <em>Project</em>
                    {item.origin.projectName}
                  </div>
                )}
                {item.origin.model && (
                  <div>
                    <em>Model</em>
                    {item.origin.model}
                  </div>
                )}
                {item.origin.createdAt && (
                  <div>
                    <em>Created</em>
                    {new Date(item.origin.createdAt).toLocaleString()}
                  </div>
                )}
              </div>
            )}
          </>
        )}
        {src && (item.mediaKind ?? "video") === "video" && (
          <>
            <div className="edit-stage" style={{ aspectRatio: `${item.width ?? 9} / ${item.height ?? 16}` }}>
              <video
                key={`${item.id}:${src}`}
                ref={videoRef}
                src={src ?? undefined}
                muted={muted}
                playsInline
                onLoadedMetadata={onLoadedMetadata}
                onError={() => {
                  if (playSrc && playSrc !== rawSrc && rawSrc) {
                    editorBlobCache.delete(rawSrc);
                    urlCache.releaseForeign("library.editor", playSrc); // revoke, do not leak
                    // the raw source always plays; the next open refetches
                  }
                }}
                onLoadedData={(e) => {
                  const r = resumeRef.current;
                  if (r) {
                    resumeRef.current = null;
                    e.currentTarget.currentTime = r.t;
                    if (r.playing) void e.currentTarget.play();
                  }
                }}
                onClick={togglePlay}
              />
              <button
                className="mute-btn nodrag"
                title={muted ? "Unmute" : "Mute"}
                onClick={(e) => {
                  e.stopPropagation();
                  setMuted((m) => !m);
                }}
              >
                {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
            </div>
            <div className="edit-transport">
              <span className="edit-time">
                {playing ? <Pause size={11} /> : <Play size={11} />} {fmtT(t)} <em>/ {fmtT(duration)}</em>
              </span>
              <span className="edit-io">In {fmtT(edit.inSec)}</span>
              <span className="edit-io">Out {fmtT(edit.outSec)}</span>
              <span className="edit-speed">{edit.speed.toFixed(2)}×</span>
              <span className="grow" />
              {item.edit && (
                <button
                  className="icon-btn"
                  title="Reset trim & speed"
                  onClick={() => {
                    setEdit({ inSec: 0, outSec: duration, speed: 1 });
                    commitEdit({ inSec: 0, outSec: duration, speed: 1 });
                  }}
                >
                  <RotateCcw size={13} />
                </button>
              )}
            </div>
            <Timeline
                durationSec={item.durationSec ?? 0}
                sizeBytes={item.size ?? 0}
              itemId={item.id}
              src={src}
              duration={duration}
              inSec={edit.inSec}
              outSec={edit.outSec}
              currentTime={t}
              onScrub={scrub}
              onEditLive={(inSec, outSec) => liveEdit({ inSec, outSec })}
              onEditCommit={() => commitEdit()}
            />
            <div className="panel-actions-row">
              <button
                className="panel-btn"
                title="Save the CURRENT frame as a full-resolution PNG — into the library (category: screenshot) and beside the video on the canvas"
                onClick={() => void takeScreenshot(item, videoRef.current)}
              >
                <Camera size={13} /> Take screenshot
              </button>
              <button
                className="panel-btn"
                title="Watch fullscreen — the whole transport keeps working (Space, arrows, F)"
                onClick={() => src && useApp.getState().setFullscreen({ kind: "video", src, name: item.name, libraryItemId: item.id })}
              >
                <Maximize2 size={13} /> Fullscreen
              </button>
            </div>
            <div className="edit-hints">
              Ctrl+Space play · Ctrl+A/D trim in · Ctrl+Shift+A/D trim out · F screenshot · Esc close
            </div>
          </>
        )}

        <label className="meta-label">Description</label>
        <AutoInput
          multiline
          className="lib-desc"
          value={description}
          onChange={setDescription}
          onCommit={() => description !== item.description && update({ description })}
          suggestions={pools.descs}
          placeholder="What's in this clip, how it's shot, where it works…"
        />

        <ChipEditor
          label="Categories"
          placeholder="e.g. product, lifestyle…"
          values={item.categories}
          pool={categories}
          onChange={(next) => update({ categories: next })}
        />
        <ChipEditor
          label="Tags"
          placeholder="Add a tag, press Enter"
          values={item.tags}
          pool={tags}
          onChange={(next) => update({ tags: next })}
        />

        <label className="meta-label">Stars</label>
        <StarRow value={item.stars} size={16} onChange={(stars) => update({ stars })} />

        <label className="meta-label">Color label</label>
        <div className="lib-colors">
          {LIBRARY_COLORS.map((c) => (
            <button
              key={c}
              className={`color-dot ${c} ${item.color === c ? "on" : ""}`}
              title={c}
              onClick={() => update({ color: item.color === c ? null : c })}
            />
          ))}
        </div>

        <div className="meta-facts">
          <div>
            <em>ID</em>
            <span className="mono">{item.id}</span>
            <button className="icon-btn inline" title="Copy id" onClick={() => void navigator.clipboard.writeText(item.id)}>
              <Copy size={11} />
            </button>
          </div>
          <div>
            <em>Size</em>
            {formatBytes(item.size)}
          </div>
          <div>
            <em>Video</em>
            {item.width ? `${item.width}×${item.height}` : "—"}
            {item.durationSec != null ? ` · ${formatDuration(item.durationSec)}` : ""}
          </div>
          <details className="fact-prompt loc-details">
            <summary>
              <em>Locations</em>
              <span className="loc-count">{item.locations.length === 0 ? "offline" : item.locations.length}</span>
            </summary>
            <span>
              {item.locations.length === 0 && "none (file offline — metadata kept)"}
              {item.locations.map((loc) => {
                const root = roots.find((r) => r.id === loc.rootId);
                const label = root ? `${root.name}/${loc.relPath}` : loc.relPath;
                const abs = root && isTauri ? absolutePath(root, loc.relPath) : null;
                return (
                  <span key={`${loc.rootId}-${loc.relPath}`} className="loc-line" title={abs ?? label}>
                    {label}
                    {abs && (
                      <button className="icon-btn inline" title="Copy full path" onClick={() => void navigator.clipboard.writeText(abs)}>
                        <Copy size={11} />
                      </button>
                    )}
                  </span>
                );
              })}
            </span>
          </details>
        </div>
      </div>
    </aside>
  );
}

/* ---------------------------------- shell ---------------------------------- */

export function LibraryView({ embed }: { embed?: LibraryEmbed } = {}) {
  const init = useLibrary((s) => s.init);
  // an embed opens fresh: whatever pills/search the main tab (or the other
  // embed) left behind must not silently empty this view
  const [sideOpen, setSideOpen] = useState(!embed);
  useEffect(() => {
    if (embed)
      useLibrary.getState().setFilters({
        mediaKind: embed.mode === "docs" ? "video" : "image",
        query: "",
        rootId: null,
        showOffline: false,
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const editingId = useLibrary((s) => s.editingId);
  const items = useFilteredItems();
  useEffect(() => {
    void init().then(() => useLibrary.getState().probeMissing()); // posters are probed when the tab mounts, never at boot (Phase 5, G9)
  }, [init]);

  // Type anywhere in the grid → it lands in the search box.
  useEffect(() => {
    if (editingId) return; // the editor owns the keyboard while open
    const onKey = (e: KeyboardEvent) => {
      // type-anywhere search belongs to the Library TAB only — never steal
      // keys from the canvas or docs (their embeds have the search box)
      if (useApp.getState().view !== "library") return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      useLibrary.getState().setFilters({ query: useLibrary.getState().filters.query + e.key });
      searchEl?.focus();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editingId]);

  return (
    <LibraryEmbedCtx.Provider value={embed ?? null}>
      <div className={`library-view ${embed ? `embed embed-${embed.mode}` : ""}`}>
        {sideOpen && <Sidebar />}
        <div className="lib-main">
          <div className="lib-topline">
            {embed && (
              <button
                className={`icon-btn side-toggle ${sideOpen ? "on" : ""}`}
                title={sideOpen ? "Hide filters" : "Show filters"}
                onClick={() => setSideOpen((v) => !v)}
              >
                <PanelLeft size={14} />
              </button>
            )}
            <Toolbar />
          </div>
          <Grid items={items} />
        </div>
        {(!embed || embed.mode === "docs") && <Editor />}
      </div>
    </LibraryEmbedCtx.Provider>
  );
}
