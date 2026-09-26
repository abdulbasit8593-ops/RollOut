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
 * node as `mediaDurationSec` through the no-snapshot patch path.
 *
 * FP1-3: when the effective grade (the live override over `data.adjust`)
 * changes pixels, the ONE grade renderer's canvas is parked in the overlay
 * slot and painted per frame through `useGradeOverlay` — the media element
 * underneath keeps decoding, no second decoder, no second GL context. Without
 * WebGL2 the box says so and shows the ungraded media.
 *
 * The poster is a scheduler need like every card picture (`usePicture`,
 * the 1280 poster tier at interactive priority: the same URL, one read
 * path). A box that reports its time (`onTime`: the Inspector, the Library
 * pane) also drives the Inspector play clock (`clocks.inspector`): play,
 * pause, ended and a real seek as events, the time only when it moved. The
 * sound cards' lit waveform reads it.
 */
import { registerPreviewVideo } from "./previewVideos";
import { useCallback, useEffect, useRef, type CSSProperties, type MutableRefObject, type RefObject } from "react";
import type { Node } from "@xyflow/react";
import { useMediaUrl } from "./useMediaUrl";
import { usePicture } from "./card/usePicture";
import { PRIORITY } from "../kernel/media/scheduler";
import { clocks, type ClockDriver } from "../kernel/media/playClock";
import { useVideoSlot } from "./useVideoSlot";
import { handleOf } from "../kernel/media/pool";
import { mediaTypeOf } from "../kernel/registry/inspectorSections";
import { useLiveEdit, usePlayhead } from "../inspector/liveEdit";
import { effectiveSpeed, effectiveTrim, type ClipEditData } from "./editSchema";
import { adjustOf, isEffective, type AdjustParams } from "./grade/schema";
import { useGradeOverlay } from "./grade/useGradeOverlay";
import { crossOriginFor } from "./grade/renderer";
import { canvasStore } from "../state/canvasStore";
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
  /** the playhead, every animation frame while a video is mounted */
  onTime?: (sec: number) => void;
  /** honour usePlayhead.requestSeek (the Inspector's trim range clicks) */
  followSeek?: boolean;
  className?: string;
}

const EPS = 0.02;

type MediaData = ClipEditData & { posterKey?: string; width?: number; height?: number; blobKey?: string; path?: string; ephemeral?: boolean; adjust?: AdjustParams };

export function MediaView(p: MediaViewProps) {
  const d = p.node.data as Record<string, unknown> & MediaData;
  const kind = mediaTypeOf({ id: p.node.id, type: p.node.type, data: d });
  // 2026-09-17: SOUND has its own stage (the waveform, a play button) — same slot rules, same playhead
  if (kind === "audio") return <AudioView node={{ id: p.node.id, type: p.node.type, data: d }} surface={p.surface} yieldSlot={p.yieldSlot} autoPlay={p.autoPlay} loop={p.loop} stampDuration={p.stampDuration} followSeek={p.followSeek} onTime={p.onTime} onDoubleClick={p.onDoubleClick} className={p.className} />;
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

  // the playhead loop: wrap (or stop) at the trim's Out point, report the time. The loop stays mounted
  // across a drag — trim and the reporter are read through refs, so sixty window changes a second do not
  // tear it down and rebuild it (review N10)
  const loop = p.loop ?? true;
  const trimRef = useRef(trim);
  trimRef.current = trim;
  const onTimeRef = useRef(p.onTime);
  onTimeRef.current = p.onTime;
  // the Inspector clock: a box that reports its time drives it (the newest one wins; a fullscreen viewer does not)
  const drivesClock = showVideo && !!p.onTime;
  const clock = useRef<{ driver: ClockDriver; wrapping: boolean } | null>(null);
  useEffect(() => {
    const el = innerRef.current;
    if (!drivesClock || !el) return;
    const c = { driver: clocks.inspector.drive(`mediaview:${p.surface}`, p.node.id), wrapping: false };
    clock.current = c;
    const onPlay = () => c.driver.play();
    const onPause = () => c.driver.pause();
    const onEnded = () => c.driver.ended();
    const onSeeked = () => {
      if (c.wrapping) c.wrapping = false; // our own loop back to In: a publish, never a seek
      else c.driver.seeked(el.currentTime);
    };
    el.addEventListener("play", onPlay);
    el.addEventListener("pause", onPause);
    el.addEventListener("ended", onEnded);
    el.addEventListener("seeked", onSeeked);
    if (!el.paused) c.driver.play();
    return () => {
      el.removeEventListener("play", onPlay);
      el.removeEventListener("pause", onPause);
      el.removeEventListener("ended", onEnded);
      el.removeEventListener("seeked", onSeeked);
      if (clock.current === c) clock.current = null;
      c.driver.release();
    };
  }, [drivesClock, p.surface, p.node.id, url]);
  useEffect(() => {
    if (!showVideo) return;
    let raf = 0;
    let published = Number.NaN;
    const tick = () => {
      const v = innerRef.current;
      if (v) {
        const t = trimRef.current;
        if (!v.paused && Number.isFinite(t.outSec) && v.currentTime >= t.outSec - EPS) {
          if (loop) {
            if (clock.current) clock.current.wrapping = true;
            v.currentTime = t.inSec;
          } else v.pause();
        }
        onTimeRef.current?.(v.currentTime);
        if (clock.current && v.currentTime !== published) {
          published = v.currentTime;
          clock.current.driver.publish(published);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [showVideo, loop]);

  // a seek asked for by the trim range (click on the track). The request is global, so a clip that mounts
  // later must not replay the previous clip's seek: the mount forgets whatever was pending, and only
  // requests made AFTER the mount are honoured (review S5)
  const seek = usePlayhead((s) => (p.followSeek ? s.seek : null));
  const seenSeek = useRef<number | null>(null);
  useEffect(() => {
    if (!p.followSeek) return;
    usePlayhead.getState().reset();
    seenSeek.current = null;
  }, [p.node.id, p.followSeek]);
  useEffect(() => {
    const v = innerRef.current;
    if (!seek || !v || seek.seq === seenSeek.current) return;
    seenSeek.current = seek.seq;
    v.currentTime = Math.min(Math.max(seek.t, trim.inSec), Number.isFinite(trim.outSec) ? trim.outSec : seek.t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seek?.seq]);

  // speed and the window apply at once (a drag moves the thumb, the preview follows)
  useEffect(() => {
    const v = innerRef.current;
    if (!v) return;
    v.playbackRate = speed;
    if (v.currentTime < trim.inSec - EPS || (Number.isFinite(trim.outSec) && v.currentTime > trim.outSec + EPS)) v.currentTime = trim.inSec;
  }, [speed, trim.inSec, trim.outSec, url]);

  const onLoadedMetadata = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const v = e.currentTarget;
    v.playbackRate = speed;
    v.currentTime = trim.inSec;
    if (!Number.isFinite(v.duration) || v.duration <= 0) return;
    const real = Math.round(v.duration * 1000) / 1000;
    if (p.stampDuration && (d.mediaDurationSec === undefined || Math.abs(d.mediaDurationSec - real) > 0.01)) {
      canvasStore.getState().updateNodeData(p.node.id, { mediaDurationSec: real }); // a background patch — never a snapshot
    }
    p.onDuration?.(real);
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
          key={url}
          ref={setRef}
          crossOrigin={crossOriginFor(url)} // FP1-3: WebGL may only read a foreign-origin frame through CORS
          src={url}
          poster={posterUrl ?? undefined}
          muted={p.muted ?? true}
          playsInline
          autoPlay={p.autoPlay ?? true}
          controls={nativeControls}
          onLoadedMetadata={onLoadedMetadata}
          onClick={nativeControls ? undefined : (e) => void (e.currentTarget.paused ? e.currentTarget.play() : e.currentTarget.pause())}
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
    </div>
  );
}
