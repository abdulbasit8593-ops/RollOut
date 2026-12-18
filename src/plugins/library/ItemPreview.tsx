/**
 * The Library's preview pane (FP1-6) — what replaced the clip EDITOR (F18):
 * the right pane of the Library tab and of the Documents embed for the item
 * opened by a double-click. It is the Inspector's pieces on a library ITEM:
 * **MediaView** (the one preview box — a node-like view of the item, so the
 * trim window, the speed and the live override work exactly as on the
 * canvas), the trim range (zoom / scroll / the on-demand waveform) and the
 * snapping speed slider, Take screenshot / Fullscreen / Copy image, then the
 * ref-02 metadata form. Trim + speed commit through `library.setItemEdit`
 * (the live values ride `useLiveEdit` under the item id — I19's contract,
 * even though the Library keeps no undo history). Keys kept from the editor
 * (the key router's `library.preview` surface, keys.ts — the pane claims the
 * keys when it opens and hands its handle to them, previewHandle.ts): Esc
 * closes, Ctrl+C copies an image, the `editor.*` transport keys, Ctrl+A/D
 * (+Shift) nudge In/Out.
 *
 * The pane's video drives the Inspector clock (`clock="inspector"` — the
 * newest driver wins, and the canvas Inspector yields while the Library
 * shows); the time readout and the range's playhead marker are written
 * from that clock straight to the DOM (no React render per frame), and a
 * click on the range asks the video to seek (`requestSeek`, "library").
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { AudioLines, Camera, Copy, Maximize, Maximize2, RotateCcw, X, ZoomIn, ZoomOut, Volume2, VolumeX } from "lucide-react";
import { getLibraryCtx, useLibrary } from "./libraryStore";
import { setPreviewHandle } from "./previewHandle";
import { PREVIEW_SURFACE } from "./keys";
import { useItemSrc } from "./useItemSrc";
import { copyItemImage, takeScreenshot } from "./LibraryView";
import { ItemMetaForm } from "./ItemMetaForm";
import type { ClipEdit, LibraryItem } from "./types";
import { MediaView } from "../../media/MediaView";
import { useLiveEdit } from "../../inspector/liveEdit";
import { clocks } from "../../kernel/media/playClock";
import { useClockDom } from "../../media/useClock";
import { MAX_ZOOM, MIN_ZOOM, RangeDual, ZOOM_STEP } from "../../inspector/RangeDual";
import { SliderRow } from "../../inspector/SliderRow";
import { fmtTime } from "../../inspector/format";
import { usePeaks } from "../../media/card/usePicture";
import { PRIORITY } from "../../kernel/media/scheduler";
import { itemHandle } from "./libraryFs";
import { MIN_TRIM_SPAN, SPEED_MAX, SPEED_MIN, SPEED_PRESETS } from "../../media/editSchema";
import { useApp } from "../../state/appStore";
import { run } from "../../commands/ui";

const NUDGE = 0.05;
const zoomLabel = (z: number) => (z >= 10 ? `${Math.round(z)}×` : `${Number(z.toFixed(1))}×`);

/** the item as MediaView sees it: an asset-like node whose media is the item's, trim + speed = the item's edit */
function nodeLikeOf(item: LibraryItem, src: string | null, isVideo: boolean) {
  // useItemSrc already prefers the resolved blob URL and falls back to the disk file if the blob is missing/pending
  const media = src ? { path: src, ephemeral: true } : item.mediaBlobKey ? { blobKey: item.mediaBlobKey } : {};
  return {
    id: item.id,
    type: "asset",
    data: {
      kind: item.mediaKind ?? (isVideo ? "video" : "image"),
      name: item.name,
      ...media,
      posterKey: item.posterKey,
      width: item.width,
      height: item.height,
      durationSec: item.durationSec,
      ...(item.edit ? { trim: { inSec: item.edit.inSec, outSec: item.edit.outSec }, speed: item.edit.speed } : {}),
    },
  };
}

export function ItemPreview() {
  const editingId = useLibrary((s) => s.editingId);
  const item = useLibrary((s) => (s.editingId ? s.items[s.editingId] : undefined));
  const roots = useLibrary((s) => s.roots);
  const src = useItemSrc(item, roots);
  const live = useLiveEdit((s) => (item && s.live?.nodeId === item.id ? s.live : null));
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [wantWave, setWantWave] = useState(false);
  const [muted, setMuted] = useState(true); // the editor's mute toggle, kept (review round)
  const fsOpen = useApp((s) => s.fullscreen !== null); // the pane yields its decoder to the fullscreen viewer (I17)
  const nudgeTimer = useRef<number | null>(null);
  const manualW = useApp((s) => s.inspectorW["lib-editor"] ?? null);
  const drag = useRef<{ x: number; w: number } | null>(null);

  const isVideo = (item?.mediaKind ?? "video") === "video";
  const duration = item?.durationSec ?? 0;
  const stored: ClipEdit = item?.edit ?? { inSec: 0, outSec: duration, speed: 1 };
  const edit: ClipEdit = { inSec: live?.trim?.inSec ?? stored.inSec, outSec: live?.trim?.outSec ?? stored.outSec, speed: live?.speed ?? stored.speed };
  const editRef = useRef(edit);
  editRef.current = edit;

  useEffect(() => {
    setZoom(1);
    setWantWave(false);
    return () => {
      if (nudgeTimer.current) {
        // a pending nudge commit flushes rather than dying with the pane
        window.clearTimeout(nudgeTimer.current);
        nudgeTimer.current = null;
        const live = useLiveEdit.getState().live;
        if (editingId && live?.nodeId === editingId && live.trim) void run("library.setItemEdit", { itemId: editingId, inSec: live.trim.inSec, outSec: live.trim.outSec, speed: live.speed ?? editRef.current.speed });
      }
      if (editingId) useLiveEdit.getState().clearLive(editingId); // an abandoned gesture never outlives the pane
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId]);

  // the on-demand waveform: a peaks need on the item's bytes — the pane may decode in the page once (the job stores it)
  const waveHandle = useMemo(() => (wantWave && item && isVideo ? itemHandle(item, roots) : null), [wantWave, item, isVideo, roots]);
  const peaks = usePeaks(waveHandle, { owner: `library.preview:${item?.id ?? ""}#wave`, durationSec: duration, allowInPageDecode: true, priority: PRIORITY.interactive });

  const commit = (next: ClipEdit) => {
    if (!item) return;
    void run("library.setItemEdit", { itemId: item.id, inSec: next.inSec, outSec: next.outSec, speed: next.speed }).finally(() => useLiveEdit.getState().clearLive(item.id));
  };
  const liveTrim = (inSec: number, outSec: number) => item && useLiveEdit.getState().setLive(item.id, { trim: { inSec, outSec } });
  // a held Ctrl+A/D repeats many times a second: each press moves the LIVE value (the preview follows) and one commit
  // lands 350 ms after the last press — as the old editor's debounce did — instead of a store write + action-log row per repeat
  const nudge = (which: "in" | "out", dir: -1 | 1) => {
    const e = editRef.current;
    const next =
      which === "in"
        ? { ...e, inSec: Math.max(0, Math.min(e.outSec - MIN_TRIM_SPAN, e.inSec + dir * NUDGE)) }
        : { ...e, outSec: Math.min(duration || Infinity, Math.max(e.inSec + MIN_TRIM_SPAN, e.outSec + dir * NUDGE)) };
    liveTrim(next.inSec, next.outSec);
    if (nudgeTimer.current) window.clearTimeout(nudgeTimer.current);
    nudgeTimer.current = window.setTimeout(() => {
      nudgeTimer.current = null;
      commit({ ...editRef.current });
    }, 350);
  };

  const nudgeRef = useRef(nudge);
  nudgeRef.current = nudge;
  // the pane's keys are the key router's library.preview surface (keys.ts): it hands them its handle and claims the keys on open
  useEffect(() => {
    if (!editingId) return;
    const itemNow = () => useLibrary.getState().items[editingId];
    const off = setPreviewHandle({
      itemId: editingId,
      video: () => videoRef.current,
      inSec: () => editRef.current.inSec,
      nudge: (which, dir) => nudgeRef.current(which, dir),
      copyImage: () => {
        const it = itemNow();
        if (!it || (it.mediaKind ?? "video") !== "image") return false;
        void copyItemImage(it, useLibrary.getState().roots);
        return true;
      },
      screenshot: () => {
        const it = itemNow();
        if (it) setTimeout(() => void takeScreenshot(it, videoRef.current), 0);
      },
      close: () => useLibrary.getState().openEditor(null),
    });
    getLibraryCtx()?.surfaces.activate(PREVIEW_SURFACE); // opened by a double-click: the pane takes the keys
    return off;
  }, [editingId]);

  // the time readout: written from the Inspector clock while it names this item (the element mounts with the transport row)
  const timeRef = useRef<HTMLSpanElement | null>(null);
  useClockDom(
    clocks.inspector,
    timeRef,
    (el, f) => {
      const text = fmtTime(f.sourceId === editingId ? f.t : 0);
      if (el.textContent !== text) el.textContent = text;
    },
    [editingId, isVideo, !!src],
  );

  const nodeLike = useMemo(() => (item ? nodeLikeOf(item, src, isVideo) : null), [item, src, isVideo]);
  if (!item || !nodeLike) return null;

  const aspect = item.width && item.height ? item.width / item.height : 9 / 16;
  const targetH = Math.min(Math.round(window.innerHeight * 0.56), 660);
  const autoW = Math.min(760, Math.max(370, Math.round(targetH * aspect) + 26));
  const panelW = manualW != null ? Math.min(Math.round(window.innerWidth * 0.85), Math.max(340, manualW)) : autoW;
  const fullscreen = () => src && useApp.getState().setFullscreen({ kind: isVideo ? "video" : "image", src, name: item.name, libraryItemId: item.id });

  return (
    <aside className="side-panel lib-details" data-surface="library.preview" style={{ width: panelW }}>
      <div
        className="panel-resize"
        title="Drag to resize"
        onPointerDown={(e) => {
          e.preventDefault();
          drag.current = { x: e.clientX, w: panelW };
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d) useApp.getState().setInspectorW("lib-editor", d.w + (d.x - e.clientX));
        }}
        onPointerUp={(e) => {
          drag.current = null;
          (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
        }}
      />
      <div className="panel-head">
        <div className="grow ell" title={item.name}>
          {item.name}
        </div>
        <button className="icon-btn" title="Close (Esc)" onClick={() => useLibrary.getState().openEditor(null)}>
          <X size={15} />
        </button>
      </div>
      <div className="meta-tab">
        {src ? (
          <MediaView
            node={nodeLike}
            surface="library.preview"
            yieldSlot={fsOpen}
            muted={muted}
            videoRef={videoRef}
            clock="inspector"
            onDuration={(sec) => {
              // an item whose probe never ran (or failed) learns its length from the decoder — a background patch, as the probe's is
              if (item.durationSec === undefined || Math.abs(item.durationSec - sec) > 0.05) useLibrary.getState().updateItem(item.id, { durationSec: sec });
            }}
            onDoubleClick={fullscreen}
            className="lib-preview"
          />
        ) : (
          <div className="lib-note">{item.missing ? "This file is offline — its metadata is kept." : "Resolving the media…"}</div>
        )}
        {isVideo && src && (
          <>
            <div className="edit-transport">
              <span className="edit-time">
                <span ref={timeRef} /> <em>/ {fmtTime(duration)}</em>
              </span>
              <span className="edit-io">In {fmtTime(edit.inSec)}</span>
              <span className="edit-io">Out {fmtTime(edit.outSec)}</span>
              <span className="edit-speed">{edit.speed.toFixed(2)}×</span>
              <span className="grow" />
              <button className={`icon-btn${muted ? "" : " on"}`} title={muted ? "Unmute" : "Mute"} onClick={() => setMuted((m) => !m)}>
                {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
              </button>
              <button className={`icon-btn${wantWave ? " on" : ""}`} title={wantWave ? "Hide the waveform" : "Show the waveform (made once and kept)"} onClick={() => setWantWave((w) => !w)}>
                <AudioLines size={13} />
              </button>
              <button className="icon-btn" title="Zoom out" disabled={zoom <= MIN_ZOOM} onClick={() => setZoom((z) => Math.max(MIN_ZOOM, z / ZOOM_STEP))}>
                <ZoomOut size={13} />
              </button>
              <span className="trim-zoom">{zoomLabel(zoom)}</span>
              <button className="icon-btn" title="Zoom in" disabled={zoom >= MAX_ZOOM} onClick={() => setZoom((z) => Math.min(MAX_ZOOM, z * ZOOM_STEP))}>
                <ZoomIn size={13} />
              </button>
              <button className="icon-btn" title="Fit the whole clip" disabled={zoom === MIN_ZOOM} onClick={() => setZoom(MIN_ZOOM)}>
                <Maximize size={13} />
              </button>
              {item.edit && (
                <button className="icon-btn" title="Reset trim & speed" onClick={() => commit({ inSec: 0, outSec: duration, speed: 1 })}>
                  <RotateCcw size={13} />
                </button>
              )}
            </div>
            <RangeDual
              duration={duration}
              inSec={edit.inSec}
              outSec={edit.outSec}
              playhead={{ clock: clocks.inspector, sourceId: item.id }}
              peaks={wantWave ? peaks : null}
              zoom={zoom}
              onZoomChange={setZoom}
              follow
              onInput={({ inSec, outSec }) => liveTrim(inSec, outSec)}
              onCommit={() => commit({ ...editRef.current, ...(useLiveEdit.getState().live?.nodeId === item.id ? { inSec: useLiveEdit.getState().live!.trim?.inSec ?? editRef.current.inSec, outSec: useLiveEdit.getState().live!.trim?.outSec ?? editRef.current.outSec } : {}) })}
              onScrub={(sec) => clocks.inspector.requestSeek(sec, "library")}
            />
            <SliderRow
              label="Speed"
              value={edit.speed}
              min={SPEED_MIN}
              max={SPEED_MAX}
              step={0.05}
              bigStep={0.5}
              defaultValue={1}
              scale="log"
              snapPoints={SPEED_PRESETS}
              format={(v) => `${v.toFixed(2)}×`}
              onInput={(v) => useLiveEdit.getState().setLive(item.id, { speed: v })}
              onCommit={(v) => commit({ inSec: editRef.current.inSec, outSec: editRef.current.outSec, speed: v })}
            />
          </>
        )}
        <div className="panel-actions-row">
          {isVideo && src && (
            <button className="panel-btn" title="Save the CURRENT frame as a full-resolution PNG — into the library (category: screenshot) and beside the video on the canvas" onClick={() => void takeScreenshot(item, videoRef.current)}>
              <Camera size={13} /> Take screenshot
            </button>
          )}
          {src && (
            <button className="panel-btn" title="Watch fullscreen — the transport keys keep working" onClick={fullscreen}>
              <Maximize2 size={13} /> Fullscreen
            </button>
          )}
          {!isVideo && src && (
            <button className="panel-btn" title="Copy this image to the clipboard — paste it in Chrome, Explorer, anywhere (Ctrl+C)" onClick={() => void copyItemImage(item, roots)}>
              <Copy size={13} /> Copy image
            </button>
          )}
        </div>
        {isVideo && src && <div className="edit-hints">Ctrl+Space play · Ctrl+A/D trim in · Ctrl+Shift+A/D trim out · Shift+S screenshot · Esc close</div>}
        <ItemMetaForm item={item} withName />
      </div>
    </aside>
  );
}
