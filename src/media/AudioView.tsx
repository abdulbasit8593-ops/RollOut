/**
 * AudioView (2026-09-17): what MediaView shows for a card whose media is
 * SOUND — an Audio card, an audio asset. In place of the picture: a dark
 * stage with the clip's waveform drawn large (the persisted peaks — a
 * `peaks` need that MAY decode the file in the page once, because the
 * Inspector is where a clip is opened; the answer is stored), the
 * played part lit, a playhead line, and a play / pause button. The `<audio>`
 * element underneath is a decoder like a `<video>` (the single video slot,
 * rule 6); it loops inside the trim window at the card's speed and volume,
 * and reports its time to the Inspector's playhead like a video does, so
 * the timeline strip under the canvas follows it. Click the stage to seek.
 * A view that reports its time also drives the Inspector play clock
 * (`clocks.inspector`), which the sound cards' lit waveform reads.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { PauseIcon } from "@phosphor-icons/react/dist/csr/Pause";
import { PlayIcon } from "@phosphor-icons/react/dist/csr/Play";
import { WaveformIcon } from "@phosphor-icons/react/dist/csr/Waveform";
import { useMediaUrl } from "./useMediaUrl";
import { useVideoSlot } from "./useVideoSlot";
import { handleOf } from "../kernel/media/pool";
import { usePeaks } from "./card/usePicture";
import { PRIORITY } from "../kernel/media/scheduler";
import { useLiveEdit, usePlayhead } from "../inspector/liveEdit";
import { clipDuration, effectiveSpeed, effectiveTrim, type ClipEditData } from "./editSchema";
import { fmtTime } from "../inspector/format";
import { canvasStore } from "../state/canvasStore";
import { clocks, type ClockDriver } from "../kernel/media/playClock";

const EPS = 0.02;

export interface AudioViewProps {
  node: { id: string; type?: string; data: Record<string, unknown> };
  surface: string;
  yieldSlot?: boolean;
  autoPlay?: boolean;
  loop?: boolean;
  stampDuration?: boolean;
  followSeek?: boolean;
  onTime?: (sec: number) => void;
  onDoubleClick?: () => void;
  className?: string;
}

type AudioData = ClipEditData & { name?: string; volume?: number; muted?: boolean; blobKey?: string; path?: string; ephemeral?: boolean };

/** the waveform on a canvas: mirrored bars, the played part in the accent colour */
export function drawWave(c: HTMLCanvasElement, peaks: Float32Array | null, progress: number, colors: { base: string; lit: string; dim: string }, range?: { a: number; b: number }): void {
  const w = c.clientWidth || 300;
  const h = c.clientHeight || 120;
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  const ctx = c.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, w, h);
  const mid = h / 2;
  const n = peaks?.length ?? 0;
  const px = Math.max(1, Math.floor(w / 220));
  for (let x = 0; x < w; x += px + 1) {
    const f = x / w;
    let v = 0.06;
    if (n) {
      const i0 = Math.floor(f * n);
      const i1 = Math.max(i0 + 1, Math.floor(((x + px) / w) * n));
      for (let i = i0; i < Math.min(n, i1); i++) v = Math.max(v, peaks![i]);
    }
    const bh = Math.max(2, v * (h * 0.86));
    const inRange = !range || (f >= range.a && f <= range.b);
    ctx.fillStyle = !inRange ? colors.dim : f <= progress ? colors.lit : colors.base;
    ctx.fillRect(x, mid - bh / 2, px, bh);
  }
}

export function AudioView(p: AudioViewProps) {
  const d = p.node.data as AudioData;
  const url = useMediaUrl(handleOf(d));
  const live = useLiveEdit((s) => (s.live && s.live.nodeId === p.node.id ? s.live : null));
  const edit: ClipEditData = { ...d, ...(live?.trim ? { trim: live.trim } : {}), ...(live?.speed !== undefined ? { speed: live.speed } : {}) };
  const duration = clipDuration(d) ?? 0;
  const trim = effectiveTrim(edit, duration || null);
  const speed = effectiveSpeed(edit);
  const volume = live?.volume ?? (typeof d.volume === "number" ? d.volume : 1);
  const muted = !!d.muted;
  const mounted = !!url && !p.yieldSlot;
  useVideoSlot(p.surface, mounted); // rule 6: a decoder is a decoder
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  // the waveform: a need, never an effect of its own; the Inspector may decode in the page (once — the job persists it)
  const peaks = usePeaks(handleOf(d), { owner: `audioview:${p.surface}:${p.node.id}`, durationSec: duration, allowInPageDecode: true, priority: PRIORITY.interactive });
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const loop = p.loop ?? true;

  // the playhead loop (like MediaView's): wrap at the trim's Out, report the time
  const trimRef = useRef(trim);
  trimRef.current = trim;
  const onTimeRef = useRef(p.onTime);
  onTimeRef.current = p.onTime;
  // the Inspector clock: a view that reports its time drives it (the newest one wins; a fullscreen viewer does not)
  const drivesClock = mounted && !!p.onTime;
  const clock = useRef<{ driver: ClockDriver; wrapping: boolean } | null>(null);
  useEffect(() => {
    const el = audioRef.current;
    if (!drivesClock || !el) return;
    const c = { driver: clocks.inspector.drive(`audioview:${p.surface}`, p.node.id), wrapping: false };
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
    if (!mounted) return;
    let raf = 0;
    let published = Number.NaN;
    const tick = () => {
      const a = audioRef.current;
      if (a) {
        const tr = trimRef.current;
        if (!a.paused && Number.isFinite(tr.outSec) && a.currentTime >= tr.outSec - EPS) {
          if (loop) {
            if (clock.current) clock.current.wrapping = true;
            a.currentTime = tr.inSec;
          } else a.pause();
        }
        setT((prev) => (Math.abs(prev - a.currentTime) < 0.05 ? prev : a.currentTime)); // the stage redraws ~20× a second, not 60
        setPlaying((prev) => (prev === !a.paused ? prev : !a.paused));
        onTimeRef.current?.(a.currentTime);
        if (clock.current && a.currentTime !== published) {
          published = a.currentTime;
          clock.current.driver.publish(published);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [mounted, loop]);

  // a seek asked for by the timeline strip / the trim range
  const seek = usePlayhead((s) => (p.followSeek ? s.seek : null));
  const seen = useRef<number | null>(null);
  useEffect(() => {
    if (!p.followSeek) return;
    usePlayhead.getState().reset();
    seen.current = null;
  }, [p.node.id, p.followSeek]);
  useEffect(() => {
    const a = audioRef.current;
    if (!seek || !a || seek.seq === seen.current) return;
    seen.current = seek.seq;
    a.currentTime = Math.min(Math.max(seek.t, trim.inSec), Number.isFinite(trim.outSec) ? trim.outSec : seek.t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seek?.seq]);

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    a.playbackRate = speed;
    a.volume = Math.max(0, Math.min(1, volume));
    a.muted = muted;
    if (a.currentTime < trim.inSec - EPS || (Number.isFinite(trim.outSec) && a.currentTime > trim.outSec + EPS)) a.currentTime = trim.inSec;
  }, [speed, volume, muted, trim.inSec, trim.outSec, url]);

  // the picture
  const total = duration || (audioRef.current?.duration ?? 0) || 1;
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const cs = getComputedStyle(c);
    const base = cs.getPropertyValue("--wave").trim() || "#8a8a8a";
    const lit = cs.getPropertyValue("--accent").trim() || "#ffffff";
    const dim = cs.getPropertyValue("--border").trim() || "#333";
    const range = { a: trim.inSec / total, b: (Number.isFinite(trim.outSec) ? trim.outSec : total) / total };
    drawWave(c, peaks, t / total, { base, lit, dim }, range);
  }, [peaks, t, total, trim.inSec, trim.outSec]);

  const onLoaded = useCallback(
    (e: React.SyntheticEvent<HTMLAudioElement>) => {
      const a = e.currentTarget;
      a.playbackRate = speed;
      a.currentTime = trim.inSec;
      if (!Number.isFinite(a.duration) || a.duration <= 0) return;
      const real = Math.round(a.duration * 1000) / 1000;
      if (p.stampDuration && (d.mediaDurationSec === undefined || Math.abs(d.mediaDurationSec - real) > 0.01)) {
        canvasStore.getState().updateNodeData(p.node.id, { mediaDurationSec: real }); // a background patch — never a snapshot
      }
    },
    [speed, trim.inSec, p.stampDuration, p.node.id, d.mediaDurationSec],
  );

  const toggle = () => {
    const a = audioRef.current;
    if (!a) return;
    void (a.paused ? a.play() : a.pause());
  };
  const seekAt = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const a = audioRef.current;
    if (!a) return;
    const r = e.currentTarget.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    a.currentTime = Math.min(Math.max(f * total, trim.inSec), Number.isFinite(trim.outSec) ? trim.outSec : total);
  };

  const cls = `media-view audio-view${p.className ? ` ${p.className}` : ""}`;
  return (
    <div className={cls} onDoubleClick={p.onDoubleClick}>
      <div className="audio-stage">
        <div className="audio-glow" />
        <div className="audio-mark">
          <WaveformIcon size={18} weight="bold" />
          <span>AUDIO</span>
        </div>
        <canvas ref={canvasRef} className="audio-wave" onClick={seekAt} title="Click to go there" />
        {mounted && (
          <button className={`audio-play${playing ? " on" : ""}`} title={playing ? "Pause" : "Play"} onClick={toggle}>
            {playing ? <PauseIcon size={20} weight="fill" /> : <PlayIcon size={20} weight="fill" />}
          </button>
        )}
        <div className="audio-time">
          <span>{fmtTime(t)}</span>
          <span className="audio-time-total">/ {fmtTime(total)}</span>
          {speed !== 1 && <span className="audio-time-speed">{Number(speed.toFixed(2))}×</span>}
        </div>
        {!url && <div className="audio-note">This card has no sound to play — its source video is gone.</div>}
      </div>
      {mounted && <audio key={url} ref={audioRef} src={url} autoPlay={p.autoPlay ?? false} preload="auto" onLoadedMetadata={onLoaded} />}
    </div>
  );
}
