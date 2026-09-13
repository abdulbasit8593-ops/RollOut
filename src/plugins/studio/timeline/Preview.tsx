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
 */
import { useEffect, useRef, useState } from "react";
import { acquireVideoSlot } from "../../../kernel/media/videoSlots";
import { handleId, type MediaHandle } from "../../../kernel/protocol/media";
import { cssToken } from "../../../theme/cssToken";
import { fmtTime } from "../../../inspector/format";
import { getStudioCtx } from "../store";
import { clipDuration, docDuration, resolveAt, type ActiveClip, type TimelineDoc } from "./model";
import { tickTransport, useTimeline } from "./store";

interface Slot {
  el: HTMLVideoElement | HTMLImageElement;
  kind: "video" | "image" | "audio";
  url: string;
  release: () => void;
  ready: boolean;
}

const DRIFT_SEC = 0.12;

/** the clip fitted INSIDE the frame (2026-09-13: the whole picture, black bars where the ratios differ — never a crop) */
function containRect(sw: number, sh: number, W: number, H: number): [number, number, number, number] {
  const s = Math.min(W / sw, H / sh);
  const dw = sw * s;
  const dh = sh * s;
  return [(W - dw) / 2, (H - dh) / 2, dw, dh];
}

function drawActive(ctx: CanvasRenderingContext2D, a: ActiveClip, slot: Slot | null, W: number, H: number): void {
  const { clip, props } = a;
  const alpha = Math.max(0, Math.min(1, props.opacity)) * a.transitionIn;
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(W / 2 + props.x * W, H / 2 + props.y * H);
  ctx.rotate((props.rotation * Math.PI) / 180);
  ctx.scale(props.scale * (clip.transform.flipH ? -1 : 1), props.scale * (clip.transform.flipV ? -1 : 1));
  ctx.translate(-W / 2, -H / 2);
  if (clip.kind === "text" && clip.text) {
    const t = clip.text;
    ctx.font = `${t.bold ? "700" : "400"} ${t.size}px ${cssToken("--font-head") || "sans-serif"}`;
    ctx.textAlign = t.align;
    ctx.textBaseline = "middle";
    const x = t.align === "left" ? t.x * W - W * 0.4 : t.align === "right" ? t.x * W + W * 0.4 : t.x * W;
    const lines = t.content.split("\n");
    const lh = t.size * 1.2;
    const y0 = t.y * H - ((lines.length - 1) * lh) / 2;
    if (t.background) {
      ctx.fillStyle = t.background;
      const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
      const bx = t.align === "left" ? x - 16 : t.align === "right" ? x - widest - 16 : x - widest / 2 - 16;
      ctx.fillRect(bx, y0 - lh / 2 - 8, widest + 32, lines.length * lh + 16);
    }
    ctx.fillStyle = t.color;
    lines.forEach((line, i) => ctx.fillText(line, x, y0 + i * lh));
  } else if (slot && slot.ready) {
    const el = slot.el;
    const sw = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth;
    const sh = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight;
    if (sw && sh) {
      const c = clip.crop;
      const sx = c ? c.left * sw : 0;
      const sy = c ? c.top * sh : 0;
      const sww = c ? Math.max(1, sw * (1 - c.left - c.right)) : sw;
      const shh = c ? Math.max(1, sh * (1 - c.top - c.bottom)) : sh;
      const [dx, dy, dw, dh] = containRect(sww, shh, W, H);
      try {
        ctx.drawImage(el, sx, sy, sww, shh, dx, dy, dw, dh);
      } catch {
        /* a frame not yet decodable — skip this paint */
      }
    }
  }
  ctx.restore();
}

export function Preview({ doc }: { doc: TimelineDoc }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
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
      canvas.style.width = `${Math.max(1, Math.floor(d.width * s))}px`;
      canvas.style.height = `${Math.max(1, Math.floor(d.height * s))}px`;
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
  const slots = useRef(new Map<string, Slot>());
  const urls = useRef(new Map<string, string | null>());
  const docRef = useRef(doc);
  docRef.current = doc;
  const [, bump] = useState(0);
  const playhead = useTimeline((s) => s.transport.playheadSec);
  const hoverSec = useTimeline((s) => s.transport.hoverSec);
  const playing = useTimeline((s) => s.transport.playing);
  const rate = useTimeline((s) => s.transport.rate);
  const shown = doc.settings.previewAxis && hoverSec !== null ? hoverSec : playhead;

  // the render + transport loop
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let lastDrawKey = "";
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.25, (now - last) / 1000);
      last = now;
      const s = useTimeline.getState();
      if (s.transport.playing) tickTransport(dt);
      const t = s.transport;
      const d = docRef.current;
      const at = d.settings.previewAxis && t.hoverSec !== null ? t.hoverSec : t.playheadSec;
      const actives = resolveAt(d, at);
      const canvas = canvasRef.current;
      if (!canvas) return;
      if (canvas.width !== d.width || canvas.height !== d.height) {
        canvas.width = d.width;
        canvas.height = d.height;
      }
      // keep the media elements in step
      const liveIds = new Set<string>();
      let readyAll = true;
      for (const a of actives) {
        if (a.clip.kind === "text" || !a.clip.handle) continue;
        liveIds.add(a.clip.id);
        const slot = ensureSlot(a.clip.id, a.clip.handle, a.clip.kind, a.clip.posterKey);
        if (!slot) {
          readyAll = false;
          continue;
        }
        if (!slot.ready) readyAll = false;
        if (slot.el instanceof HTMLVideoElement) {
          const v = slot.el;
          const audible = t.playing && t.rate > 0 && !a.clip.muted && !a.track.muted;
          v.muted = !audible;
          v.volume = Math.max(0, Math.min(1, a.props.volume));
          const want = a.sourceSec;
          if (t.playing && t.rate > 0) {
            v.playbackRate = Math.min(16, Math.max(0.0625, a.clip.speed * t.rate));
            if (Math.abs(v.currentTime - want) > DRIFT_SEC) v.currentTime = want;
            if (v.paused) void v.play().catch(() => {});
          } else {
            if (!v.paused) v.pause();
            if (Math.abs(v.currentTime - want) > 1 / Math.max(1, d.fps)) v.currentTime = want;
          }
        }
      }
      // pause everything that left the playhead
      for (const [id, slot] of slots.current) {
        if (!liveIds.has(id) && slot.el instanceof HTMLVideoElement && !slot.el.paused) slot.el.pause();
      }
      const key = `${at.toFixed(3)}|${d.updatedAt}|${actives.map((a) => a.clip.id).join(",")}|${readyAll}`;
      if (!t.playing && key === lastDrawKey && readyAll) return;
      lastDrawKey = key;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      for (const a of actives) {
        if (a.track.kind === "audio" || a.clip.kind === "audio") continue; // an audio clip on a video track: black picture, sound only (2026-09-13)
        drawActive(ctx, a, a.clip.handle ? (slots.current.get(a.clip.id) ?? null) : null, canvas.width, canvas.height);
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
    const ids = new Set(doc.tracks.flatMap((t) => t.clips.map((c) => c.id)));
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
        <span className="mono">{fmtTime(shown)}</span>
        <em>/ {fmtTime(total)}</em>
        {playing && <span className="tl-rate">{rate === 1 ? "▶" : `${rate < 0 ? "◀" : "▶"} ${Math.abs(rate)}×`}</span>}
        {doc.settings.previewAxis && hoverSec !== null && <span className="tl-axis">preview axis</span>}
        <span className="grow" />
        <span className="tl-under">{under.filter((a) => a.track.kind !== "audio").map((a) => `${a.clip.name}${a.clip.speed !== 1 ? ` ${a.clip.speed}×` : ""} (${fmtTime(a.sourceSec)} of ${fmtTime(a.clip.sourceDurationSec ?? clipDuration(a.clip))})`).join(" · ")}</span>
      </div>
    </div>
  );
}
