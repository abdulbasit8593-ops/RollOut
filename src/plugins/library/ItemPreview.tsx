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
 * even though the Library keeps no undo history). Keys kept from the editor:
 * Esc closes, Ctrl+C copies an image, the `editor.*` transport keys, Ctrl+A/D
 * (+Shift) nudge In/Out.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { AudioLines, Camera, Copy, Maximize, Maximize2, RotateCcw, X, ZoomIn, ZoomOut, Volume2, VolumeX } from "lucide-react";
import { useLibrary } from "./libraryStore";
import { useItemSrc } from "./useItemSrc";
import { copyItemImage, takeScreenshot } from "./LibraryView";
import { ItemMetaForm } from "./ItemMetaForm";
import type { ClipEdit, LibraryItem } from "./types";
import { MediaView } from "../../media/MediaView";
import { useLiveEdit, usePlayhead } from "../../inspector/liveEdit";
import { MAX_ZOOM, MIN_ZOOM, RangeDual, ZOOM_STEP } from "../../inspector/RangeDual";
import { SliderRow } from "../../inspector/SliderRow";
import { fmtTime } from "../../inspector/format";
import { usePeaks } from "../../media/card/usePicture";
import { PRIORITY } from "../../kernel/media/scheduler";
import { itemHandle } from "./libraryFs";
import { MIN_TRIM_SPAN, SPEED_MAX, SPEED_MIN, SPEED_PRESETS } from "../../media/editSchema";
import { useApp } from "../../state/appStore";
import { run } from "../../commands/ui";
import { matchesKey } from "../../shortcuts/keymap";

const NUDGE = 0.05;
const zoomLabel = (z: number) => (z >= 10 ? `${Math.round(z)}×` : `${Number(z.toFixed(1))}×`);

/** the item as MediaView sees it: an asset-like node whose media is the item's, trim + speed = the item's edit */
function nodeLikeOf(item: LibraryItem, src: string | null, isVideo: boolean) {
  const media = item.mediaBlobKey ? { blobKey: item.mediaBlobKey } : src ? { path: src, ephemeral: true } : {};
  return {
    id: item.id,
    type: "asset",
    data: {
      kind: item.mediaKind ?? (isVideo ? "video" : "image"),
      status: "ready",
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
  const t = usePlayhead((s) => s.t);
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

  // the pane's keyboard (window capture, as the editor's was): Esc, Ctrl+C, the editor.* transport, Ctrl+A/D nudges
  useEffect(() => {
    if (!editingId) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
      if (e.key === "Escape") {
        if (useApp.getState().paletteOpen || useApp.getState().fullscreen) return; // they own Esc while up
        if (typing) el?.blur();
        else useLibrary.getState().openEditor(null);
        e.stopImmediatePropagation();
        e.preventDefault();
        return;
      }
      if (typing) return;
      const it = useLibrary.getState().items[editingId];
      if (!it) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === "c" && (it.mediaKind ?? "video") === "image") {
        e.preventDefault();
        e.stopImmediatePropagation();
        void copyItemImage(it, useLibrary.getState().roots);
        return;
      }
      const v = videoRef.current;
      if (matchesKey(e, "editor.restart")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (v) {
          v.currentTime = editRef.current.inSec;
          void v.play();
        }
      } else if (matchesKey(e, "editor.playPause")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (v) void (v.paused ? v.play() : v.pause());
      } else if (matchesKey(e, "editor.screenshot")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setTimeout(() => void takeScreenshot(it, v), 0);
      } else if (matchesKey(e, "editor.seekBack5s") || matchesKey(e, "editor.seekFwd5s")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (v) v.currentTime = Math.min(v.duration || 1e9, Math.max(0, v.currentTime + (matchesKey(e, "editor.seekFwd5s") ? 5 : -5)));
      } else if (matchesKey(e, "editor.seekBackFrames") || matchesKey(e, "editor.seekFwdFrames")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const step = 3 / 30;
        if (v) v.currentTime = Math.min(v.duration || 1e9, Math.max(0, v.currentTime + (matchesKey(e, "editor.seekFwdFrames") ? step : -step)));
      } else if ((e.ctrlKey || e.metaKey) && k === "a") {
        e.preventDefault();
        nudge("in", e.shiftKey ? -1 : 1);
      } else if ((e.ctrlKey || e.metaKey) && k === "d") {
        e.preventDefault();
        nudge("out", e.shiftKey ? 1 : -1);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId, duration]);

  const nodeLike = useMemo(() => (item ? nodeLikeOf(item, src, isVideo) : null), [item, src, isVideo]);
  if (!item || !nodeLike) return null;

  const aspect = item.width && item.height ? item.width / item.height : 9 / 16;
  const targetH = Math.min(Math.round(window.innerHeight * 0.56), 660);
  const autoW = Math.min(760, Math.max(370, Math.round(targetH * aspect) + 26));
  const panelW = manualW != null ? Math.min(Math.round(window.innerWidth * 0.85), Math.max(340, manualW)) : autoW;
  const fullscreen = () => src && useApp.getState().setFullscreen({ kind: isVideo ? "video" : "image", src, name: item.name, libraryItemId: item.id });

  return (
    <aside className="side-panel lib-details" style={{ width: panelW }}>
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
            followSeek
            onTime={usePlayhead.getState().setT}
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
                {fmtTime(t)} <em>/ {fmtTime(duration)}</em>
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
              playhead={t}
              peaks={wantWave ? peaks : null}
              zoom={zoom}
              onZoomChange={setZoom}
              follow
              onInput={({ inSec, outSec }) => liveTrim(inSec, outSec)}
              onCommit={() => commit({ ...editRef.current, ...(useLiveEdit.getState().live?.nodeId === item.id ? { inSec: useLiveEdit.getState().live!.trim?.inSec ?? editRef.current.inSec, outSec: useLiveEdit.getState().live!.trim?.outSec ?? editRef.current.outSec } : {}) })}
              onScrub={(sec) => usePlayhead.getState().requestSeek(sec)}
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
