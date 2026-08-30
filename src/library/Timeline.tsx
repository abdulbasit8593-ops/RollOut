/**
 * The minimal editing timeline under the player: the WHOLE clip's waveform,
 * the region outside [in, out] dimmed, two draggable handles, a playhead,
 * and click-to-seek. Pure pointer math — commit happens on release.
 */
import { cssToken } from "../theme/cssToken";
import { useThemeVersion } from "../theme/useThemeVersion";
import { useEffect, useRef } from "react";
import { getPeaks } from "./waveform";

interface TimelineProps {
  itemId: string;
  src: string;
  duration: number;
  inSec: number;
  outSec: number;
  currentTime: number;
  onScrub: (t: number) => void;
  onEditLive: (inSec: number, outSec: number) => void;
  onEditCommit: () => void;
}

const H = 64;
const HANDLE_HIT = 8;

export function Timeline({
  itemId,
  src,
  duration,
  inSec,
  outSec,
  currentTime,
  onScrub,
  onEditLive,
  onEditCommit,
  durationSec = 0,
  sizeBytes = 0,
}: TimelineProps & { durationSec?: number; sizeBytes?: number }) {
  useThemeVersion(); // the waveform, handles and playhead read theme tokens — repaint when a theme is applied (Phase 7)
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const peaksRef = useRef<Float32Array | null>(null);
  const dragRef = useRef<null | "in" | "out" | "seek">(null);

  // Load peaks once per item.
  useEffect(() => {
    peaksRef.current = null;
    let dead = false;
    void getPeaks(itemId, src, durationSec, sizeBytes).then((p) => {
      if (!dead) {
        peaksRef.current = p;
        draw();
      }
    });
    return () => {
      dead = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId, src]);

  const draw = () => {
    const canvas = canvasRef.current;
    if (!canvas || duration <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    if (canvas.width !== w * dpr) {
      canvas.width = w * dpr;
      canvas.height = H * dpr;
    }
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, H);

    const xOf = (t: number) => (t / duration) * w;
    const peaks = peaksRef.current;
    const mid = H / 2;

    // waveform bars (brighter inside the active region)
    const inX = xOf(inSec);
    const outX = xOf(outSec);
    if (peaks) {
      for (let x = 0; x < w; x += 2) {
        const p = peaks[Math.floor((x / w) * peaks.length)] ?? 0;
        const bar = Math.max(1.5, p * (H * 0.42));
        ctx.fillStyle = x >= inX && x <= outX ? cssToken("--wave") : cssToken("--wave-dim");
        ctx.fillRect(x, mid - bar, 1.4, bar * 2);
      }
    } else {
      ctx.fillStyle = cssToken("--wave-dim");
      ctx.fillRect(0, mid - 1, w, 2);
    }

    // shade the unused ends
    ctx.fillStyle = cssToken("--timeline-shade");
    ctx.fillRect(0, 0, inX, H);
    ctx.fillRect(outX, 0, w - outX, H);

    // in/out handles
    for (const x of [inX, outX]) {
      ctx.fillStyle = cssToken("--handle");
      ctx.fillRect(x - 1, 0, 2, H);
      ctx.fillRect(x - 4, 0, 8, 4);
      ctx.fillRect(x - 4, H - 4, 8, 4);
    }

    // playhead
    const px = xOf(Math.min(Math.max(currentTime, 0), duration));
    ctx.fillStyle = cssToken("--accent");
    ctx.fillRect(px - 1, 0, 2, H);
  };

  // Redraw on every relevant change (cheap — one small canvas).
  useEffect(draw); // eslint-disable-line react-hooks/exhaustive-deps

  const timeAt = (clientX: number) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return frac * duration;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (duration <= 0) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const inX = (inSec / duration) * rect.width;
    const outX = (outSec / duration) * rect.width;
    dragRef.current =
      Math.abs(x - inX) <= HANDLE_HIT ? "in" : Math.abs(x - outX) <= HANDLE_HIT ? "out" : "seek";
    onPointerMove(e);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const mode = dragRef.current;
    if (!mode) return;
    const t = timeAt(e.clientX);
    if (mode === "seek") onScrub(t);
    else if (mode === "in") onEditLive(Math.min(t, outSec - 0.05), outSec);
    else onEditLive(inSec, Math.max(t, inSec + 0.05));
  };

  const onPointerUp = () => {
    if (dragRef.current === "in" || dragRef.current === "out") onEditCommit();
    dragRef.current = null;
  };

  return (
    <canvas
      ref={canvasRef}
      className="edit-timeline"
      style={{ height: H }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      title="Click to seek · drag the bright edges to set In / Out"
    />
  );
}
