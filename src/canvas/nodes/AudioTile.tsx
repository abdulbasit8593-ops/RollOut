/**
 * An audio asset's picture on the canvas (2026-09-17): its PERSISTED
 * waveform (a `peaks` need with allowInPageDecode false — a card never reads
 * or decodes its file; a dotted line until the clip is opened once) on a
 * dark stage — what a sound file dropped from the Library, or any `kind: "audio"` asset card, shows in place of a
 * poster. The played part lights while the Inspector plays this card.
 */
import { useEffect, useRef } from "react";
import { WaveformIcon } from "@phosphor-icons/react/dist/csr/Waveform";
import { usePeaks } from "../../media/card/usePicture";
import { drawDotted } from "../../media/card/CardWave";
import { isFlatPeaks } from "../../media/waveform";
import { drawWave } from "../../media/AudioView";
import { handleOf } from "../../kernel/media/pool";
import { usePlayhead } from "../../inspector/liveEdit";
import { useApp } from "../../state/appStore";
import { useNodeFacts } from "../../state/useCanvasIndex";
import { clipDuration } from "../../media/editSchema";

export function AudioTile({ nodeId, data }: { nodeId: string; data: Record<string, unknown> }) {
  const d = data as { blobKey?: string; path?: string; ephemeral?: boolean; durationSec?: number; mediaDurationSec?: number; trim?: { inSec: number; outSec: number } };
  const duration = clipDuration(d) ?? 0;
  const peaks = usePeaks(handleOf(d), { owner: `${nodeId}#wave`, durationSec: duration, allowInPageDecode: false });
  const ref = useRef<HTMLCanvasElement | null>(null);
  const selected = useNodeFacts(nodeId).selected; // the graph index (rebuild step C2a): no scan of every card per store write
  const inspected = useApp((s) => s.inspectorOpen) && selected;
  const t = usePlayhead((s) => (inspected ? Math.round(s.t * 10) / 10 : 0)); // ten redraws a second at most
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const cs = getComputedStyle(c);
    const base = cs.getPropertyValue("--wave").trim() || "#8a8a8a";
    const lit = cs.getPropertyValue("--accent").trim() || "#ffffff";
    const dim = cs.getPropertyValue("--border").trim() || "#333";
    if (!peaks || peaks.length === 0 || isFlatPeaks(peaks)) {
      drawDotted(c, base); // deferred until the clip is opened, over the cap, or no audio
      return;
    }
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
