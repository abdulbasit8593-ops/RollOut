/**
 * MediaView (FP1-2, spec 2.1) — the ONE preview surface. The canvas
 * Inspector, the fullscreen overlay and (FP1-6) the Library all show media
 * through it: a fixed-aspect box on a neutral ground, the media
 * `object-fit: contain`, NO border radius, NO bezel (ref-01). A video is the
 * media plane's URL mounted through the single video slot (rule 6), looping
 * inside the trim window at `playbackRate = speed`; while a slider is being
 * dragged the live override (useLiveEdit) wins over node data, so the
 * preview follows the thumb without a store write (I19). When another
 * surface needs the decoder (a hover preview, the fullscreen overlay above
 * the Inspector) the owner passes `yieldSlot` and the box shows the poster —
 * `activeVideoSlots` stays ≤ 1 while previewing (I17). Unprobed clips report
 * their real length on loadedmetadata; with `stampDuration` it lands on the
 * node as `mediaDurationSec` through the background patch queue (C4).
 *
 * FP1-3: when the effective grade (the live override over `data.adjust`)
 * changes pixels, the ONE grade renderer's canvas is parked in the overlay
 * slot and painted per frame through `useGradeOverlay` — the media element
 * underneath keeps decoding, no second decoder, no second GL context. Without
 * WebGL2 the box says so and shows the ungraded media.
 *
 * The poster is a scheduler need like every card picture (`usePicture`,
 * the 1280 poster tier at interactive priority: the same URL, one read
 * path).
 *
 * PLAYBACK (the media standard S8): the one loop is `attachPlaybackLoop` —
 * paced by the video's own frames (rVFC), running only between play and
 * pause, with the trim wrap inside; no per-frame React render and no store
 * write. A box with `clock="inspector"` (the Inspector, the Library pane)
 * drives the Inspector clock (`clocks.inspector`, newest driver wins): the
 * sound cards' lit waveform, the Library's marker and the canvas strip's
 * playhead read it, and a `seekRequest` on it (the strip's ruler, the
 * Library's range) moves this video. A box without a clock (the fullscreen
 * viewer) loops the same way and publishes nothing. Playback pauses while
 * the document is hidden and resumes when it shows again.
 */
import { registerPreviewVideo } from "./previewVideos";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type MutableRefObject, type RefObject } from "react";
import type { Node } from "@xyflow/react";
import { useMediaUrl } from "./useMediaUrl";
import { usePicture } from "./card/usePicture";
import { PRIORITY } from "../kernel/media/scheduler";
import { clocks } from "../kernel/media/playClock";
import { attachPlaybackLoop, browserFrames, pauseWhileHidden } from "./playbackLoop";
import { useVideoSlot } from "./useVideoSlot";
import { handleOf } from "../kernel/media/pool";
import { mediaTypeOf } from "../kernel/registry/inspectorSections";
import { useLiveEdit } from "../inspector/liveEdit";
import { effectiveSpeed, effectiveTrim, type ClipEditData } from "./editSchema";
import { adjustOf, isEffective, type AdjustParams } from "./grade/schema";
import { useGradeOverlay } from "./grade/useGradeOverlay";
import { crossOriginFor } from "./grade/renderer";
import { canvasStore } from "../state/canvasStore";
import { queueNodePatch } from "../state/patchQueue";
import { term } from "../plugins/terminal/store";
import { AudioView } from "./AudioView";

export interface MediaViewProps {
  node: Pick<Node, "id" | "type" | "data">;
  /** the video-slot surface this box reports as, e.g. "canvas.inspector" */
  surface: string;
  /** true = another surface holds the decoder — show the poster only */
  yieldSlot?: boolean;
  autoPlay?: boolean;
  controls?: boolean;
  muted?: boolean;
  /** loop inside the trim window (default) or pause at its end */
  loop?: boolean;
  /** write the clip's real length to node.data.mediaDurationSec when it differs (no undo entry) */
  stampDuration?: boolean;
  /** the clip's real length once known (loadedmetadata) — for owners whose "node" is not in the canvas store (the Library pane) */
  onDuration?: (sec: number) => void;
  /** the owner's handle on the <video> (transport keys) */
  videoRef?: RefObject<HTMLVideoElement | null>;
  onDoubleClick?: () => void;
  /** drive this clock with the playhead (and honour its seek requests); null / absent = drive none (the fullscreen viewer) */
  clock?: MediaClockName | null;
  className?: string;
}

const EPS = 0.02;

function describeMediaError(err: MediaError | null): string {
  const code = err?.code ?? 0;
  const base =
    code === 2
      ? "network error loading video"
      : code === 3
        ? "video decode failed (unsupported or corrupt stream)"
        : code === 4
          ? "video format unsupported or file unreadable"
          : "video could not play";
  return err?.message ? `${base} — ${err.message}` : `${base} (code ${code})`;
}

/** the clocks a preview box may drive: only the Inspector's (the hover clock is the cards', the transport the Studio's) */
export type MediaClockName = "inspector";

type MediaData = ClipEditData & { posterKey?: string; width?: number; height?: number; blobKey?: string; path?: string; ephemeral?: boolean; adjust?: AdjustParams };

export function MediaView(p: MediaViewProps) {
  const d = p.node.data as Record<string, unknown> & MediaData;
  const kind = mediaTypeOf({ id: p.node.id, type: p.node.type, data: d });
  // 2026-09-17: SOUND has its own stage (the waveform, a play button) — same slot rules, same playhead
  if (kind === "audio") return <AudioView node={{ id: p.node.id, type: p.node.type, data: d }} surface={p.surface} yieldSlot={p.yieldSlot} autoPlay={p.autoPlay} loop={p.loop} stampDuration={p.stampDuration} clock={p.clock} onDoubleClick={p.onDoubleClick} className={p.className} />;
  return <MediaViewInner {...p} kind={kind} />;
}

function MediaViewInner(p: MediaViewProps & { kind: "image" | "video" | null }) {
  const d = p.node.data as Record<string, unknown> & MediaData;
  const kind = p.kind;
  const url = useMediaUrl(kind ? handleOf(d) : null);
  const posterUrl = usePicture(kind === "video" ? (d.posterKey ?? null) : null, { tier: "poster", owner: `mediaview:${p.surface}:${p.node.id}`, priority: PRIORITY.interactive }).url;
  const live = useLiveEdit((s) => (s.live && s.live.nodeId === p.node.id ? s.live : null));
  const edit: ClipEditData = { ...d, ...(live?.trim ? { trim: live.trim } : {}), ...(live?.speed !== undefined ? { speed: live.speed } : {}) };
  const trim = effectiveTrim(edit);
  const speed = effectiveSpeed(edit);
  const grade: AdjustParams = live?.adjust ?? adjustOf(d.adjust); // a malformed stored grade reads as identity
  const graded = isEffective(grade);
  const showVideo = kind === "video" && !!url && !p.yieldSlot;
  const showImage = kind === "image" && !!url;
  useVideoSlot(p.surface, showVideo); // rule 6
  const innerRef = useRef<HTMLVideoElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const slotRef = useRef<HTMLDivElement | null>(null);
  const userPausedRef = useRef(false);
  const [noCorsUrl, setNoCorsUrl] = useState<string | null>(null);
  const [mediaErr, setMediaErr] = useState<{ url: string; message: string } | null>(null);
  const noCors = !!url && noCorsUrl === url && !graded;
  const errorMessage = url && mediaErr?.url === url ? mediaErr.message : null;
  const wantAutoPlay = p.autoPlay ?? true;
  const muted = p.muted ?? true;
  const setRef = useCallback(
    (el: HTMLVideoElement | null) => {
      innerRef.current = el;
      if (p.videoRef) (p.videoRef as MutableRefObject<HTMLVideoElement | null>).current = el;
      registerPreviewVideo(p.node.id, p.surface, el); // FP3-1: media.screenshot takes the frame this element shows
    },
    [p.videoRef, p.node.id, p.surface],
  );

  // FP1-3: the grade overlay leases the one renderer while the grade changes pixels. A yielding box (the
  // fullscreen viewer above it) keeps its <img> but gives up the LEASE too — otherwise a re-run of the
  // Inspector's lease effect would steal the canvas from the visible viewer (review R4)
  const overlayOn = graded && (showVideo || (showImage && !p.yieldSlot));
  const overlay = useGradeOverlay({ slot: slotRef, source: showVideo ? innerRef : imgRef, grade, active: overlayOn, sourceKey: overlayOn ? url : null });

  // THE loop (attachPlaybackLoop): wrap (or stop) at the trim's Out point, publish the time to the clock — only while
  // the video plays, one tick per video frame. It stays mounted across a drag: the window and the loop flag are read
  // through refs, so sixty window changes a second do not tear it down and rebuild it (review N10)
  const loop = p.loop ?? true;
  const trimRef = useRef(trim);
  trimRef.current = trim;
  const loopRef = useRef(loop);
  loopRef.current = loop;
  const drives = showVideo && p.clock === "inspector";
  useEffect(() => {
    const el = innerRef.current;
    if (!showVideo || !el) return;
    // the Inspector clock: the newest box that drives it wins (a new mount takes over — no pending seek survives it)
    const driver = drives ? clocks.inspector.drive(`mediaview:${p.surface}`, p.node.id) : null;
    const detach = attachPlaybackLoop(el, { ...browserFrames, window: () => trimRef.current, loop: () => loopRef.current, driver });
    // a seek asked for by someone else (the strip's ruler, the Library's range): only the driving box acts on it
    const offSeek = driver
      ? clocks.inspector.on((e) => {
          if (e.type !== "seekRequest" || !driver.active) return;
          const w = trimRef.current;
          el.currentTime = Math.min(Math.max(e.t, w.inSec), Number.isFinite(w.outSec) ? w.outSec : e.t);
        })
      : null;
    const offHidden = typeof document !== "undefined" ? pauseWhileHidden(el, document) : null;
    return () => {
      offHidden?.();
      offSeek?.();
      detach();
      driver?.release();
    };
  }, [showVideo, drives, p.surface, p.node.id, url, noCors]);

  // keep the DOM muted property in sync and explicitly start playback when autoPlay is enabled (the HTML attribute alone can stay paused on range streams or remounts)
  useEffect(() => {
    const el = innerRef.current;
    if (!showVideo || !el) return;
    el.muted = muted;
  }, [showVideo, url, noCors, muted]);

  useEffect(() => {
    const el = innerRef.current;
    if (!showVideo || !el) return;
    userPausedRef.current = false;
    if (!wantAutoPlay) return;
    let alive = true;
    const tryPlay = () => {
      if (!alive || userPausedRef.current || !el.paused) return;
      el.muted = muted;
      try {
        void Promise.resolve(el.play()).catch((err: unknown) => {
          if (!alive || (err instanceof DOMException && err.name === "AbortError")) return;
          term.warn("media", `preview video play blocked on ${p.surface}: ${err instanceof Error ? err.message : String(err)}`);
        });
      } catch (err) {
        term.warn("media", `preview video play failed on ${p.surface}: ${err instanceof Error ? err.message : String(err)}`);
      }
    };
    const onPause = () => {
      if (!el.ended && (typeof document === "undefined" || !document.hidden)) userPausedRef.current = true;
    };
    const onPlay = () => {
      userPausedRef.current = false;
      setMediaErr((prev) => (prev?.url === url ? null : prev));
    };
    el.addEventListener("pause", onPause);
    el.addEventListener("play", onPlay);
    el.addEventListener("loadeddata", tryPlay, { once: true });
    el.addEventListener("canplay", tryPlay, { once: true });
    if (el.readyState >= 2) tryPlay();
    return () => {
      alive = false;
      el.removeEventListener("pause", onPause);
      el.removeEventListener("play", onPlay);
      el.removeEventListener("loadeddata", tryPlay);
      el.removeEventListener("canplay", tryPlay);
    };
    // muted is synced by the effect above without resetting userPausedRef
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showVideo, url, noCors, wantAutoPlay, p.node.id, p.surface]);

  // speed and the window apply at once (a drag moves the thumb, the preview follows)
  useEffect(() => {
    const v = innerRef.current;
    if (!v) return;
    v.playbackRate = speed;
    if (v.currentTime < trim.inSec - EPS || (Number.isFinite(trim.outSec) && v.currentTime > trim.outSec + EPS)) v.currentTime = trim.inSec;
  }, [speed, trim.inSec, trim.outSec, url, noCors]);

  const onLoadedMetadata = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const v = e.currentTarget;
    v.playbackRate = speed;
    if (Math.abs(v.currentTime - trim.inSec) > EPS) v.currentTime = trim.inSec;
    if (!Number.isFinite(v.duration) || v.duration <= 0) return;
    const real = Math.round(v.duration * 1000) / 1000;
    if (p.stampDuration && (d.mediaDurationSec === undefined || Math.abs(d.mediaDurationSec - real) > 0.01)) {
      queueNodePatch({ canvasId: canvasStore.getState().id, nodeId: p.node.id, data: { mediaDurationSec: real } }); // a background patch (C4: one commit per frame) — never a snapshot
    }
    p.onDuration?.(real);
  };

  const onVideoError = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    if (!url) return;
    const v = e.currentTarget;
    const reason = describeMediaError(v.error);
    if (!noCors && !graded && crossOriginFor(url)) {
      term.warn("media", `${p.surface}: retrying without CORS after ${reason}`, url);
      setNoCorsUrl(url);
      return;
    }
    term.warn("media", `${p.surface}: ${reason}`, url);
    setMediaErr({ url, message: reason });
  };

  const ar = d.width && d.height ? d.width / d.height : kind === "video" ? 9 / 16 : 3 / 4;
  const style = { aspectRatio: `${ar}`, "--ar": ar } as CSSProperties;
  const cls = `media-view${p.className ? ` ${p.className}` : ""}`;
  // the browser's own control bar is painted INSIDE the <video>, under the opaque graded canvas — invisible but
  // clickable there (review R3). While the overlay paints, the box falls back to click-to-toggle + the owner's
  // transport keys; the bar returns the moment the grade is off (or WebGL is missing)
  const nativeControls = (p.controls ?? false) && overlay !== "on";

  if (!kind) return <div className={`${cls} empty`}>No media to show</div>;
  return (
    <div className={`${cls}${overlay === "on" ? " graded" : ""}`} style={style} onDoubleClick={p.onDoubleClick}>
      {showVideo ? (
        <video
          key={`${url}|${noCors ? "nc" : "co"}`}
          ref={setRef}
          crossOrigin={noCors ? undefined : crossOriginFor(url)} // FP1-3: WebGL may only read a foreign-origin frame through CORS
          src={url}
          poster={posterUrl ?? undefined}
          muted={muted}
          playsInline
          autoPlay={wantAutoPlay}
          preload="auto"
          controls={nativeControls}
          onLoadedMetadata={onLoadedMetadata}
          onError={onVideoError}
          onClick={
            nativeControls
              ? undefined
              : (e) => {
                  const v = e.currentTarget;
                  if (v.paused) {
                    userPausedRef.current = false;
                    void Promise.resolve(v.play()).catch((err: unknown) => {
                      term.warn("media", `${p.surface}: play failed — ${err instanceof Error ? err.message : String(err)}`);
                    });
                  } else {
                    userPausedRef.current = true;
                    v.pause();
                  }
                }
          }
        />
      ) : kind === "video" ? (
        posterUrl ? <img src={posterUrl} alt="" draggable={false} /> : <div className="media-view-blank" />
      ) : url ? (
        <img key={url} ref={imgRef} crossOrigin={crossOriginFor(url)} src={url} alt="" draggable={false} />
      ) : (
        <div className="media-view-blank" />
      )}
      <div className="grade-slot" ref={slotRef} />
      {graded && overlay === "unavailable" && <div className="media-view-notice">Colour preview needs WebGL2 — the grade is kept, the media shows ungraded</div>}
      {graded && overlay === "lost" && <div className="media-view-notice">Colour preview paused — the graphics context was lost; it resumes when the browser restores it</div>}
      {errorMessage && <div className="media-view-notice">{errorMessage}</div>}
    </div>
  );
}
