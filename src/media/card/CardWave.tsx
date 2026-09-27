/**
 * CardWave (the card media standard R2/R3): a sound card's picture — the
 * clip's PERSISTED waveform (`usePeaks`, a scheduler need) drawn on a
 * canvas. A card never decodes a whole file in the page
 * (`allowInPageDecode: false` by construction): until the waveform exists —
 * or while it is deferred to the first inspect — the card draws a dotted
 * centre line.
 *
 * The played part lights while the Inspector plays THIS card: the Inspector
 * clock (`clocks.inspector`) is read imperatively — a redraw at most once
 * per animation frame, only while its source is this card — never through
 * React state.
 */
import { useCallback, useEffect, useRef } from "react";
import { WaveformIcon } from "@phosphor-icons/react/dist/csr/Waveform";
import type { MediaHandle } from "../../kernel/protocol/media";
import { clocks } from "../../kernel/media/playClock";
import { drawWave } from "../AudioView";
import { isFlatPeaks } from "../waveform";
import { usePeaks } from "./usePicture";

export interface CardWaveProps {
  nodeId: string;
  handle: MediaHandle | null;
  durationSec: number;
  trim?: { inSec: number; outSec: number };
  /** the scheduler owner (default `<nodeId>#wave`) — a surface off the canvas names its own, so two mounts never release each other's need */
  owner?: string;
  /** draw the "AUDIO" mark in the corner (default true); a card on the node shell names itself in its header */
  mark?: boolean;
}

/** the "no waveform yet" line: a dotted centre line in the wave colour */
export function drawDotted(c: HTMLCanvasElement, color: string): void {
  const w = c.clientWidth || 300;
  const h = c.clientHeight || 120;
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  const ctx = c.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.45;
  for (let x = 0; x < w; x += 4) ctx.fillRect(x, h / 2 - 0.5, 2, 1);
  ctx.globalAlpha = 1;
}

export function CardWave({ nodeId, handle, durationSec, trim, owner, mark = true }: CardWaveProps) {
  const peaks = usePeaks(handle, { owner: owner ?? `${nodeId}#wave`, durationSec, allowInPageDecode: false });
  const ref = useRef<HTMLCanvasElement | null>(null);
  const trimRef = useRef(trim);
  trimRef.current = trim;

  const draw = useCallback(() => {
    const c = ref.current;
    if (!c) return;
    const cs = getComputedStyle(c);
    const base = cs.getPropertyValue("--wave").trim() || "#8a8a8a";
    if (!peaks || peaks.length === 0 || isFlatPeaks(peaks)) {
      drawDotted(c, base);
      return;
    }
    const lit = cs.getPropertyValue("--accent").trim() || "#ffffff";
    const dim = cs.getPropertyValue("--border").trim() || "#333";
    const total = durationSec > 0 ? durationSec : 1;
    const f = clocks.inspector.get();
    const progress = f.sourceId === nodeId ? f.t / total : 0;
    const tr = trimRef.current;
    drawWave(c, peaks, progress, { base, lit, dim }, tr ? { a: tr.inSec / total, b: tr.outSec / total } : undefined);
  }, [peaks, durationSec, nodeId]);

  useEffect(() => {
    draw();
  }, [draw, trim?.inSec, trim?.outSec]);

  // the lit part follows the Inspector's clock — one redraw per frame at most, only while it names this card
  useEffect(() => {
    let pending = 0;
    let wasMine = clocks.inspector.get().sourceId === nodeId;
    const off = clocks.inspector.subscribe((f) => {
      const mine = f.sourceId === nodeId;
      if (!mine && !wasMine) return;
      wasMine = mine;
      if (pending) return;
      pending = requestAnimationFrame(() => {
        pending = 0;
        draw();
      });
    });
    return () => {
      off();
      if (pending) cancelAnimationFrame(pending);
    };
  }, [draw, nodeId]);

  return (
    <div className="card-wave">
      <canvas ref={ref} className="card-wave-canvas" />
      {mark && (
        <span className="card-wave-mark">
          <WaveformIcon size={12} weight="bold" /> AUDIO
        </span>
      )}
    </div>
  );
}
