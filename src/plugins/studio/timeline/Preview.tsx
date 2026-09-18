/**
 * The preview window (FP2-4): the timeline COMPOSITED at the playhead (or at
 * the hovered time when the preview axis is on). One <canvas> the size of the
 * timeline's frame; per visible track (bottom to top) the active clip's media
 * element is drawn with its transform, opacity, crop and incoming transition;
 * text clips are drawn as text. Playback: a requestAnimationFrame loop
 * advances the transport (`tickTransport`) and keeps each <video> element in
 * step with its source time (seek when it drifts, playbackRate = clip speed ×
 * |rate|); backwards shuttling seeks frame by frame. Media elements are made
 * on demand per clip and dropped when the clip leaves the document; each one
 * reports a decoder slot (rule 6 — the timeline may hold two during a
 * transition, the FP2-4 amendment to I17). The elements' own audio IS the
 * mix: volume from the clip (keyframed), muted while scrubbing.
 *
 * THE PLAYBACK MODEL (2026-09-18, rewritten after the double-play and the
 * cut-boundary stalls):
 *   1. ONE DRIVER. The transport is one object for the whole app, and exactly
 *      one mounted Preview drives it: the one whose `active` prop is true
 *      (its tab is the visible one) and that claimed the driver token first.
 *      Every other Preview is a still: it pauses and mutes its elements,
 *      never ticks, and only repaints when the playhead moves. The Studio's
 *      player is active on the Studio tab, the sequence card's player on the
 *      canvas — never both.
 *   2. THE VIDEO IS THE CLOCK. While a video plays, the playhead is read back
 *      from its currentTime; the wall clock runs only across gaps, images and
 *      text, and waits (up to 1.5 s) for a clip that is still buffering.
 *   3. LOOK-AHEAD. The clips that start within the next two seconds get their
 *      element made and seeked to their first frame while the current clip
 *      still plays, so a cut boundary is a frame, not a stall. Elements far
 *      from the playhead are released (at most eight live).
 */
import { useEffect, useRef, useState } from "react";
import { PauseIcon } from "@phosphor-icons/react/dist/csr/Pause";
import { PlayIcon } from "@phosphor-icons/react/dist/csr/Play";
import { SkipBackIcon } from "@phosphor-icons/react/dist/csr/SkipBack";
import { SkipForwardIcon } from "@phosphor-icons/react/dist/csr/SkipForward";
import { run } from "../../../commands/ui";
import { acquireVideoSlot } from "../../../kernel/media/videoSlots";
import { handleId, type MediaHandle } from "../../../kernel/protocol/media";
import { fmtTime } from "../../../inspector/format";
import { getStudioCtx } from "../store";
import { allClipsDeep, clipDuration, docDuration, resolveAt, type TimelineDoc } from "./model";
import { drawActive, type DrawSource } from "./draw";
import { getGradeRenderer } from "../../../media/grade/renderer";
import { tickTransport, useTimeline } from "./store";

interface Slot extends DrawSource {
  kind: "video" | "image" | "audio";
  url: string;
  release: () => void;
}

const PLAY_DRIFT_SEC = 0.35;
const LOOKAHEAD_SEC = 2;
const MAX_SLOTS = 8;

/** the one Preview that drives the transport (module-wide) */
let driver: symbol | null = null;

export function Preview({ doc, active = true }: { doc: TimelineDoc; active?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const me = useRef(Symbol("preview")).current;
  const activeRef = useRef(active);
  activeRef.current = active;
  useEffect(() => {
    if (!active) return;
    if (driver === null) driver = me;
    return () => {
      if (driver === me) driver = null;
    };
  }, [active, me]);
  const frameRef = useRef<HTMLDivElement | null>(null);
  // 2026-09-13: the whole frame, always — the canvas gets the largest box of the DOCUMENT's ratio that fits the frame,
  // measured (CSS alone let the frame's box crop it); the observer's state lands on the next frame (no RO loop errors)
  useEffect(() => {
    const frame = frameRef.current;
    const canvas = canvasRef.current;
    if (!frame || !canvas || typeof ResizeObserver === "undefined") return;
    let raf = 0;
    const fit = () => {
      raf = 0;
      const W = frame.clientWidth;
      const H = frame.clientHeight;
      const d = docRef.current;
      if (W <= 0 || H <= 0 || !d.width || !d.height) return;
      const s = Math.min(W / d.width, H / d.height);
      const cssW = Math.max(1, Math.floor(d.width * s));
      const cssH = Math.max(1, Math.floor(d.height * s));
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
      // 2026-09-17 (fps): the backing store matches the pixels on SCREEN (never more than the document) — compositing
      // 1080×1920 to show 300×530 cost every frame for nothing; the export keeps the document's full size
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      backing.current = { w: Math.min(d.width, Math.round(cssW * dpr)), h: Math.min(d.height, Math.round(cssH * dpr)) };
    };
    const ro = new ResizeObserver(() => {
      if (!raf) raf = requestAnimationFrame(fit);
    });
    ro.observe(frame);
    fit();
    return () => {
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [doc.width, doc.height]);
  const backing = useRef<{ w: number; h: number } | null>(null);
  const slots = useRef(new Map<string, Slot>());
  const urls = useRef(new Map<string, string | null>());
  const docRef = useRef(doc);
  docRef.current = doc;
  const [, bump] = useState(0);
  // 2026-09-18 (fps): the frame loop reads the store directly; React re-renders this component at most FOUR times a second
  // (a coarse playhead for the "what is under it" line) — the time readout is written by hand every frame
  const playhead = useTimeline((s) => Math.round(s.transport.playheadSec * 4) / 4);
  const hoverSec = useTimeline((s) => (s.transport.hoverSec === null ? null : Math.round(s.transport.hoverSec * 4) / 4));
  const playing = useTimeline((s) => s.transport.playing);
  const rate = useTimeline((s) => s.transport.rate);
  const shown = doc.settings.previewAxis && hoverSec !== null ? hoverSec : playhead;
  const timeRef = useRef<HTMLSpanElement | null>(null);
  useEffect(
    () =>
      useTimeline.subscribe((s) => {
        const el = timeRef.current;
        if (!el) return;
        const t = docRef.current.settings.previewAxis && s.transport.hoverSec !== null ? s.transport.hoverSec : s.transport.playheadSec;
        const text = fmtTime(t);
        if (el.textContent !== text) el.textContent = text;
      }),
    [],
  );

  // the render + transport loop — the app's one WebGL renderer is leased to the compositor while it is mounted (the clips' grades, 2026-09-17)
  useEffect(() => {
    const grader = getGradeRenderer();
    const lease = "studio.preview";
    grader?.claim(lease);
    let raf = 0;
    let last = performance.now();
    let lastDrawKey = "";
    // 2026-09-18: while a video plays, THAT VIDEO IS THE CLOCK — the playhead is read back from its currentTime, so it never drifts
    // from it and never needs a mid-play seek (the seeks were the jerks). The wall clock only runs across gaps, images and text,
    // and while a video is still buffering the clock waits for it (up to 1.5 s).
    let master: { el: HTMLVideoElement; at: number; sourceSec: number; speed: number; endTl: number } | null = null;
    let waitSince = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.25, (now - last) / 1000);
      last = now;
      const s = useTimeline.getState();
      const driving = activeRef.current && driver === me;
      if (driving && s.transport.playing) {
        const v = master?.el;
        if (master && v && s.transport.rate > 0 && !v.paused) {
          if (!v.seeking && v.readyState >= 2) {
            waitSince = 0;
            const tl = master.at + (v.currentTime - master.sourceSec) / master.speed;
            if (tl >= master.endTl - 0.001 || tl < master.at - 0.5) tickTransport(dt); // the clip ran out: the transport steps on to what is next
            else if (Math.abs(tl - s.transport.playheadSec) > 0.0005) s.setTransport({ playheadSec: Math.round(tl * 1000) / 1000 });
          } else {
            if (!waitSince) waitSince = now;
            if (now - waitSince > 1500) tickTransport(dt); // a clip that never gets ready must not freeze the sequence
          }
        } else tickTransport(dt);
      } else waitSince = 0;
      const t = useTimeline.getState().transport;
      const playing = driving && t.playing; // a still Preview never plays its elements
      const d = docRef.current;
      const at = d.settings.previewAxis && t.hoverSec !== null ? t.hoverSec : t.playheadSec;
      const actives = resolveAt(d, at);
      const canvas = canvasRef.current;
      if (!canvas) return;
      const bw = backing.current?.w ?? d.width;
      const bh = backing.current?.h ?? d.height;
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
      }
      // keep the media elements in step
      const liveIds = new Set<string>();
      let readyAll = true;
      for (const a of actives) {
        if (a.clip.kind === "text" || a.clip.kind === "compound" || !a.clip.handle) continue;
        liveIds.add(a.clip.id);
        const slot = ensureSlot(a.clip.id, a.clip.handle, a.clip.kind, a.clip.posterKey);
        if (!slot) {
          readyAll = false;
          continue;
        }
        if (!slot.ready) readyAll = false;
        if (slot.el instanceof HTMLVideoElement) {
          const v = slot.el;
          const audible = playing && t.rate > 0 && !a.clip.muted && !a.track.muted;
          v.muted = !audible;
          v.volume = Math.max(0, Math.min(1, a.props.volume));
          const want = a.sourceSec;
          if (playing && t.rate > 0) {
            v.playbackRate = Math.min(16, Math.max(0.0625, a.clip.speed * t.rate));
            if (Math.abs(v.currentTime - want) > PLAY_DRIFT_SEC) v.currentTime = want; // a seek mid-play stalls the decoder: only when really adrift
            if (v.paused) void v.play().catch(() => {});
          } else {
            if (!v.paused) v.pause();
            if (Math.abs(v.currentTime - want) > 1 / Math.max(1, d.fps)) v.currentTime = want;
          }
        }
      }
      // the clock for the next frame: the first playing video under the playhead (the main track first — resolveAt lists it first)
      master = null;
      for (const a of actives) {
        if (a.clip.kind !== "video" || !a.clip.handle) continue;
        const slot = slots.current.get(a.clip.id);
        if (!slot || !(slot.el instanceof HTMLVideoElement)) continue;
        master = { el: slot.el, at, sourceSec: a.sourceSec, speed: Math.max(0.0625, a.clip.speed), endTl: at + (a.clip.outSec - a.sourceSec) / Math.max(0.0625, a.clip.speed) };
        break;
      }
      // LOOK-AHEAD: the clips that start within the next seconds get an element now, parked on their first frame
      const soonIds = new Set<string>();
      if (playing && t.rate > 0) {
        for (const a of resolveAt(d, at + LOOKAHEAD_SEC)) {
          if (liveIds.has(a.clip.id) || a.clip.kind === "text" || a.clip.kind === "compound" || !a.clip.handle) continue;
          soonIds.add(a.clip.id);
          const slot = ensureSlot(a.clip.id, a.clip.handle, a.clip.kind, a.clip.posterKey);
          if (slot && slot.el instanceof HTMLVideoElement && slot.ready && slot.el.paused && !slot.el.seeking) {
            const first = a.clip.startSec > at ? a.clip.inSec : a.sourceSec;
            if (Math.abs(slot.el.currentTime - first) > 0.3) slot.el.currentTime = first;
          }
        }
      }
      // pause everything that left the playhead; release what is far from it (a cut into many pieces must not keep a decoder each)
      for (const [id, slot] of slots.current) {
        if (!liveIds.has(id) && slot.el instanceof HTMLVideoElement && !slot.el.paused) slot.el.pause();
      }
      if (slots.current.size > MAX_SLOTS) {
        for (const [id, slot] of slots.current) {
          if (liveIds.has(id) || soonIds.has(id)) continue;
          if (slot.el instanceof HTMLVideoElement) {
            slot.el.pause();
            slot.el.removeAttribute("src");
            slot.el.load();
          }
          slot.release();
          slots.current.delete(id);
          if (slots.current.size <= MAX_SLOTS) break;
        }
      }
      const key = `${at.toFixed(3)}|${d.updatedAt}|${actives.map((a) => a.clip.id).join(",")}|${readyAll}|${bw}x${bh}`;
      if (!playing && key === lastDrawKey && readyAll) return;
      lastDrawKey = key;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      for (const a of actives) {
        if (a.track.kind === "audio" || a.clip.kind === "audio") continue; // an audio clip on a video track: black picture, sound only (2026-09-13)
        drawActive(ctx, a, a.clip.handle ? (slots.current.get(a.clip.id) ?? null) : null, canvas.width, canvas.height, grader && grader.owner === lease ? grader : null);
      }
    };
    const ensureSlot = (clipId: string, handle: MediaHandle, kind: "video" | "image" | "audio", _posterKey?: string): Slot | null => {
      const have = slots.current.get(clipId);
      if (have) return have;
      const hid = handleId(handle);
      if (!urls.current.has(hid)) {
        urls.current.set(hid, null);
        const c = getStudioCtx();
        void c?.media
          .url(handle)
          .then((u) => {
            urls.current.set(hid, u);
            bump((n) => n + 1);
          })
          .catch(() => {});
        return null;
      }
      const url = urls.current.get(hid);
      if (!url) return null;
      const release = acquireVideoSlot("studio.preview"); // rule 6: every element here is a decoder
      let slot: Slot;
      if (kind === "image") {
        const img = new Image();
        img.decoding = "async";
        slot = { el: img, kind, url, release, ready: false };
        img.onload = () => {
          slot.ready = true;
          bump((n) => n + 1);
        };
        img.src = url;
      } else {
        const v = document.createElement("video");
        v.preload = "auto";
        v.muted = true;
        v.playsInline = true;
        slot = { el: v, kind, url, release, ready: false };
        v.onloadeddata = () => {
          slot.ready = true;
          bump((n) => n + 1);
        };
        v.onseeked = () => bump((n) => n + 1);
        v.src = url;
      }
      slots.current.set(clipId, slot);
      return slot;
    };
    raf = requestAnimationFrame(loop);
    const current = slots.current;
    return () => {
      cancelAnimationFrame(raf);
      grader?.release(lease);
      for (const slot of current.values()) {
        if (slot.el instanceof HTMLVideoElement) {
          slot.el.pause();
          slot.el.removeAttribute("src");
          slot.el.load();
        }
        slot.release();
      }
      current.clear();
    };
  }, []);

  // clips that left the document drop their elements
  useEffect(() => {
    const ids = new Set(allClipsDeep(doc).map((c) => c.id)); // nested (compound) clips keep their elements too
    for (const [id, slot] of slots.current) {
      if (ids.has(id)) continue;
      if (slot.el instanceof HTMLVideoElement) {
        slot.el.pause();
        slot.el.removeAttribute("src");
        slot.el.load();
      }
      slot.release();
      slots.current.delete(id);
    }
  }, [doc]);

  const total = docDuration(doc);
  const under = resolveAt(doc, shown);
  return (
    <div className="tl-preview">
      <div className="tl-preview-frame" ref={frameRef}>
        <canvas ref={canvasRef} className="tl-preview-canvas" />
        {under.length === 0 && <div className="tl-preview-empty">{total === 0 ? "Add clips from the pool to see them here" : "Nothing at the playhead"}</div>}
      </div>
      <div className="tl-preview-bar">
        <button className="icon-btn" title="To the start (Home)" onClick={() => void run("studio.seek", { to: "start" })}>
          <SkipBackIcon size={12} />
        </button>
        <button className="icon-btn" title={playing ? "Pause (Space)" : "Play (Space)"} onClick={() => void run("studio.togglePlay")}>
          {playing ? <PauseIcon size={12} weight="fill" /> : <PlayIcon size={12} weight="fill" />}
        </button>
        <button className="icon-btn" title="To the end (End)" onClick={() => void run("studio.seek", { to: "end" })}>
          <SkipForwardIcon size={12} />
        </button>
        <span className="mono" ref={timeRef}>{fmtTime(shown)}</span>
        <em>/ {fmtTime(total)}</em>
        {playing && <span className="tl-rate">{rate === 1 ? "▶" : `${rate < 0 ? "◀" : "▶"} ${Math.abs(rate)}×`}</span>}
        {doc.settings.previewAxis && hoverSec !== null && <span className="tl-axis">preview axis</span>}
        <span className="grow" />
        <span className="tl-under">{under.filter((a) => a.track.kind !== "audio").map((a) => `${a.clip.name}${a.clip.speed !== 1 ? ` ${a.clip.speed}×` : ""} (${fmtTime(a.sourceSec)} of ${fmtTime(a.clip.sourceDurationSec ?? clipDuration(a.clip))})`).join(" · ")}</span>
      </div>
    </div>
  );
}
