/**
 * AudioView (2026-09-17): what MediaView shows for a card whose media is
 * SOUND — an Audio card, an audio asset. In place of the picture: a dark
 * stage with the clip's waveform drawn large (the persisted peaks — a
 * `peaks` need that MAY decode the file in the page once, because the
 * Inspector is where a clip is opened; the answer is stored), the
 * played part lit, a playhead line, and a play / pause button. The `<audio>`
 * element underneath is a decoder like a `<video>` (the single video slot,
 * rule 6); it loops inside the trim window at the card's speed and volume,
 * and, with `clock="inspector"`, drives the Inspector clock like a video
 * does, so the timeline strip under the canvas and the sound cards' lit
 * waveform follow it. Click the stage to seek.
 *
 * No per-frame React (the media standard S8): the one loop is
 * `attachPlaybackLoop` (rAF, only while the sound plays, the trim wrap
 * inside); `playing` is React state set only by the play / pause / ended
 * events; the time readout and the lit part of the waveform are drawn from
 * the clock by `useClockDom`. A view without the Inspector clock (the
 * fullscreen viewer) drives a private clock of its own for the same
 * drawing. Playback pauses while the document is hidden.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PauseIcon } from "@phosphor-icons/react/dist/csr/Pause";
import { PlayIcon } from "@phosphor-icons/react/dist/csr/Play";
import { WaveformIcon } from "@phosphor-icons/react/dist/csr/Waveform";
import { useMediaUrl } from "./useMediaUrl";
import { useVideoSlot } from "./useVideoSlot";
import { handleOf } from "../kernel/media/pool";
import { usePeaks } from "./card/usePicture";
import { PRIORITY } from "../kernel/media/scheduler";
import { useLiveEdit } from "../inspector/liveEdit";
import { clipDuration, effectiveSpeed, effectiveTrim, type ClipEditData } from "./editSchema";
import { fmtTime } from "../inspector/format";
import { canvasStore } from "../state/canvasStore";
import { queueNodePatch } from "../state/patchQueue";
import { clocks, createPlayClock, type ClockFrame } from "../kernel/media/playClock";
import { attachPlaybackLoop, browserFrames, pauseWhileHidden } from "./playbackLoop";
import { useClockDom } from "./useClock";
import { useThemeVersion } from "../theme/useThemeVersion";

const EPS = 0.02;

export interface AudioViewProps {
  node: { id: string; type?: string; data: Record<string, unknown> };
  surface: string;
  yieldSlot?: boolean;
  autoPlay?: boolean;
  loop?: boolean;
  stampDuration?: boolean;
  /** drive the Inspector clock (and honour its seek requests); absent = a private clock (the fullscreen viewer) */
  clock?: "inspector" | null;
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
  const loop = p.loop ?? true;
  // the clock this view draws from: the Inspector's when it drives it, else a private one (nobody else reads it)
  const own = useMemo(() => createPlayClock("inspector"), []);
  const clock = p.clock === "inspector" ? clocks.inspector : own;

  // THE loop (attachPlaybackLoop): wrap (or stop) at the trim's Out, publish the time — only while the sound plays.
  // The window and the loop flag are read through refs (a trim drag never rebuilds it)
  const trimRef = useRef(trim);
  trimRef.current = trim;
  const loopRef = useRef(loop);
  loopRef.current = loop;
  useEffect(() => {
    const el = audioRef.current;
    if (!mounted || !el) return;
    const driver = clock.drive(`audioview:${p.surface}`, p.node.id); // the newest view that drives the clock wins
    const detach = attachPlaybackLoop(el, { ...browserFrames, window: () => trimRef.current, loop: () => loopRef.current, driver });
    // `playing` follows the element's events — never a per-frame read
    const sync = () => setPlaying(!el.paused);
    el.addEventListener("play", sync);
    el.addEventListener("pause", sync);
    el.addEventListener("ended", sync);
    sync();
    // a seek asked for by the timeline strip / the Library's range: only the driving view acts on it
    const offSeek = clock.on((e) => {
      if (e.type !== "seekRequest" || !driver.active) return;
      const w = trimRef.current;
      el.currentTime = Math.min(Math.max(e.t, w.inSec), Number.isFinite(w.outSec) ? w.outSec : e.t);
    });
    const offHidden = typeof document !== "undefined" ? pauseWhileHidden(el, document) : null;
    return () => {
      offHidden?.();
      offSeek();
      el.removeEventListener("play", sync);
      el.removeEventListener("pause", sync);
      el.removeEventListener("ended", sync);
      detach();
      driver.release();
      setPlaying(false);
    };
  }, [mounted, clock, p.surface, p.node.id, url]);

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    a.playbackRate = speed;
    a.volume = Math.max(0, Math.min(1, volume));
    a.muted = muted;
    if (a.currentTime < trim.inSec - EPS || (Number.isFinite(trim.outSec) && a.currentTime > trim.outSec + EPS)) a.currentTime = trim.inSec;
  }, [speed, volume, muted, trim.inSec, trim.outSec, url]);

  // the picture: the waveform redrawn from the clock (the lit part), never through React state. The colours are read
  // once per peaks / window / theme change, not per frame
  const total = duration || (audioRef.current?.duration ?? 0) || 1;
  const nodeId = p.node.id;
  const paint = useRef<{ colors: { base: string; lit: string; dim: string } | null; lastT: number }>({ colors: null, lastT: -1 });
  const timeOf = (f: Readonly<ClockFrame>) => (f.sourceId === nodeId ? f.t : trimRef.current.inSec);
  const drawAt = useCallback(
    (c: HTMLCanvasElement, t: number) => {
      let colors = paint.current.colors;
      if (!colors) {
        const cs = getComputedStyle(c);
        colors = { base: cs.getPropertyValue("--wave").trim() || "#8a8a8a", lit: cs.getPropertyValue("--accent").trim() || "#ffffff", dim: cs.getPropertyValue("--border").trim() || "#333" };
        paint.current.colors = colors;
      }
      const range = { a: trim.inSec / total, b: (Number.isFinite(trim.outSec) ? trim.outSec : total) / total };
      drawWave(c, peaks, t / total, colors, range);
    },
    [peaks, total, trim.inSec, trim.outSec],
  );
  // a full redraw whenever what the waveform shows changes (peaks, window, length, the theme's colours)
  const themeVersion = useThemeVersion();
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    paint.current.colors = null;
    const t = timeOf(clock.get());
    paint.current.lastT = t;
    drawAt(c, t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawAt, clock, themeVersion]);
  // the lit part per clock publish: a redraw only once the lit edge moved a pixel or more
  useClockDom(clock, canvasRef, (c, f) => {
    const t = timeOf(f);
    if (Math.abs(t - paint.current.lastT) * (c.clientWidth || 300) < total) return;
    paint.current.lastT = t;
    drawAt(c, t);
  });
  // the time readout: a text write only when the shown text changes
  const timeRef = useRef<HTMLSpanElement | null>(null);
  useClockDom(clock, timeRef, (el, f) => {
    const text = fmtTime(timeOf(f));
    if (el.textContent !== text) el.textContent = text;
  });

  const onLoaded = useCallback(
    (e: React.SyntheticEvent<HTMLAudioElement>) => {
      const a = e.currentTarget;
      a.playbackRate = speed;
      a.currentTime = trim.inSec;
      if (!Number.isFinite(a.duration) || a.duration <= 0) return;
      const real = Math.round(a.duration * 1000) / 1000;
      if (p.stampDuration && (d.mediaDurationSec === undefined || Math.abs(d.mediaDurationSec - real) > 0.01)) {
        queueNodePatch({ canvasId: canvasStore.getState().id, nodeId: p.node.id, data: { mediaDurationSec: real } }); // a background patch (C4: one commit per frame) — never a snapshot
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
          <span ref={timeRef} />
          <span className="audio-time-total">/ {fmtTime(total)}</span>
          {speed !== 1 && <span className="audio-time-speed">{Number(speed.toFixed(2))}×</span>}
        </div>
        {!url && <div className="audio-note">This card has no sound to play — its source video is gone.</div>}
      </div>
      {mounted && <audio key={url} ref={audioRef} src={url} autoPlay={p.autoPlay ?? false} preload="auto" onLoadedMetadata={onLoaded} />}
    </div>
  );
}
