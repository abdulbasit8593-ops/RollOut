/**
 * Adjust / Audio (2026-09-17): the Audio card's own settings in the
 * Inspector — In and Out (the window that plays and exports; `trim.set`),
 * Speed (`speed.set`), Volume and Mute (`py.setAudioProps`). Every slider
 * keeps its live value in useLiveEdit while dragged (the AudioView follows,
 * no store write) and commits ONE command on release (I19).
 */
import { useEffect } from "react";
import { run } from "../../commands/ui";
import { useCanvas } from "../../state/canvasStore";
import { useLiveEdit } from "../../inspector/liveEdit";
import { SliderRow } from "../../inspector/SliderRow";
import { SPEED_MAX, SPEED_MIN, SPEED_PRESETS, clipDuration, effectiveTrim } from "../../media/editSchema";
import { fmtTime } from "../../inspector/format";

const round = (v: number, places = 2) => Number(v.toFixed(places));

export function AudioSection({ nodeId }: { nodeId: string }) {
  const d = useCanvas((s) => s.nodes.find((n) => n.id === nodeId)?.data as { trim?: { inSec: number; outSec: number }; speed?: number; volume?: number; muted?: boolean; durationSec?: number; mediaDurationSec?: number } | undefined) ?? {};
  const live = useLiveEdit((s) => (s.live?.nodeId === nodeId ? s.live : null));
  useEffect(() => () => useLiveEdit.getState().clearLive(nodeId), [nodeId]);
  const duration = clipDuration(d) ?? 0;
  const trim = live?.trim ?? effectiveTrim(d, duration || null);
  const inSec = Number.isFinite(trim.inSec) ? trim.inSec : 0;
  const outSec = Number.isFinite(trim.outSec) ? trim.outSec : duration;
  const speed = live?.speed ?? d.speed ?? 1;
  const volume = live?.volume ?? (typeof d.volume === "number" ? d.volume : 1);
  const setTrimLive = (next: { inSec: number; outSec: number }) => useLiveEdit.getState().setLive(nodeId, { trim: next });
  const commitTrim = (next: { inSec: number; outSec: number }) => void run("trim.set", { nodeId, inSec: round(next.inSec, 3), outSec: round(next.outSec, 3) });
  return (
    <div className="audio-section">
      <SliderRow label="In" value={inSec} min={0} max={Math.max(0.1, duration)} step={0.05} bigStep={1} defaultValue={0} format={(v) => fmtTime(v)} onInput={(v) => setTrimLive({ inSec: Math.min(v, outSec - 0.1), outSec })} onCommit={(v) => commitTrim({ inSec: Math.min(v, outSec - 0.1), outSec })} />
      <SliderRow label="Out" value={outSec} min={0} max={Math.max(0.1, duration)} step={0.05} bigStep={1} defaultValue={duration} format={(v) => fmtTime(v)} onInput={(v) => setTrimLive({ inSec, outSec: Math.max(v, inSec + 0.1) })} onCommit={(v) => commitTrim({ inSec, outSec: Math.max(v, inSec + 0.1) })} />
      <SliderRow label="Speed" value={speed} min={SPEED_MIN} max={SPEED_MAX} step={0.05} bigStep={0.5} defaultValue={1} scale="log" snapPoints={SPEED_PRESETS} format={(v) => `${Number(v.toFixed(2))}×`} onInput={(v) => useLiveEdit.getState().setLive(nodeId, { speed: v })} onCommit={(v) => void run("speed.set", { nodeId, speed: round(v) })} />
      <SliderRow label="Volume" value={volume} min={0} max={2} step={0.01} bigStep={0.1} defaultValue={1} format={(v) => `${Math.round(v * 100)}%`} onInput={(v) => useLiveEdit.getState().setLive(nodeId, { volume: v })} onCommit={(v) => void run("py.setAudioProps", { nodeId, volume: round(v) })} />
      <label className="audio-mute">
        <input type="checkbox" checked={!!d.muted} onChange={(e) => void run("py.setAudioProps", { nodeId, muted: e.target.checked })} />
        <span>Mute</span>
      </label>
      <div className="audio-facts">
        {duration ? `${fmtTime(Math.max(0, outSec - inSec) / speed)} plays of ${fmtTime(duration)}` : "length unknown until it plays once"}
      </div>
    </div>
  );
}
