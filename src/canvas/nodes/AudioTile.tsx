/**
 * An audio asset's picture on the canvas (2026-09-17): the waveform of its
 * bytes (the app's own peaks) on a dark stage — what a sound file dropped
 * from the Library, or any `kind: "audio"` asset card, shows in place of a
 * poster. The played part lights while the Inspector plays this card.
 */
import { useEffect, useRef, useState } from "react";
import { WaveformIcon } from "@phosphor-icons/react/dist/csr/Waveform";
import { useMediaUrl } from "../../media/useMediaUrl";
import { getPeaks } from "../../media/waveform";
import { drawWave } from "../../media/AudioView";
import { handleOf } from "../../kernel/media/pool";
import { usePlayhead } from "../../inspector/liveEdit";
import { useApp } from "../../state/appStore";
import { useNodeFacts } from "../../state/useCanvasIndex";
import { clipDuration } from "../../media/editSchema";

export function AudioTile({ nodeId, data }: { nodeId: string; data: Record<string, unknown> }) {
  const d = data as { blobKey?: string; path?: string; ephemeral?: boolean; durationSec?: number; mediaDurationSec?: number; trim?: { inSec: number; outSec: number } };
  const url = useMediaUrl(handleOf(d));
  const duration = clipDuration(d) ?? 0;
  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  const ref = useRef<HTMLCanvasElement | null>(null);
  const selected = useNodeFacts(nodeId).selected; // the graph index (rebuild step C2a): no scan of every card per store write
  const inspected = useApp((s) => s.inspectorOpen) && selected;
  const t = usePlayhead((s) => (inspected ? Math.round(s.t * 10) / 10 : 0)); // ten redraws a second at most
  useEffect(() => {
    if (!url) return;
    let alive = true;
    void getPeaks(`node:${nodeId}`, url, duration, 0, !d.blobKey && d.path && !d.ephemeral ? d.path : undefined).then((p) => alive && setPeaks(p));
    return () => {
      alive = false;
    };
  }, [url, duration, nodeId, d.blobKey, d.path, d.ephemeral]);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const cs = getComputedStyle(c);
    const base = cs.getPropertyValue("--wave").trim() || "#8a8a8a";
    const lit = cs.getPropertyValue("--accent").trim() || "#ffffff";
    const dim = cs.getPropertyValue("--border").trim() || "#333";
    const total = duration || 1;
    drawWave(c, peaks, inspected ? t / total : 0, { base, lit, dim }, d.trim ? { a: d.trim.inSec / total, b: d.trim.outSec / total } : undefined);
  }, [peaks, t, inspected, duration, d.trim]);
  return (
    <div className="audio-tile">
      <canvas ref={ref} className="audio-tile-wave" />
      <span className="audio-tile-mark">
        <WaveformIcon size={12} weight="bold" /> AUDIO
      </span>
    </div>
  );
}
