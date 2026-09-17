/**
 * The Audio card (PY-3, redesigned 2026-09-17): a clip's SOUND on the canvas.
 * Its bytes are its source video's (mirrored media fields, like the
 * Word-timeline card — a reference, never a copy), drawn as a large
 * mirrored waveform on a dark stage with the played part lit while the
 * Inspector plays it; the header names it and its length, the footer says
 * where it came from. Double-click plays it in the Inspector (the canvas's
 * double-click reveals the Inspector for any media card — this card IS
 * media: its out port is `audio`). Volume / mute badges show the card's own
 * settings (the Inspector's Audio section).
 */
import { memo, useEffect, useRef, useState } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { WaveformIcon } from "@phosphor-icons/react/dist/csr/Waveform";
import { SpeakerSimpleSlashIcon } from "@phosphor-icons/react/dist/csr/SpeakerSimpleSlash";
import { NoteAnchor, NoteBadge } from "../../../canvas/nodes/noteBits";
import { useCanvas } from "../../../state/canvasStore";
import { useMediaUrl } from "../../../media/useMediaUrl";
import { getPeaks } from "../../../media/waveform";
import { drawWave } from "../../../media/AudioView";
import { handleOf } from "../../../kernel/media/pool";
import { usePlayhead } from "../../../inspector/liveEdit";
import { useApp } from "../../../state/appStore";
import { fmtTime } from "../../../inspector/format";
import { clipDuration, effectiveSpeed } from "../../../media/editSchema";

function PyAudioNodeInner({ id, data, selected }: NodeProps) {
  const d = data as { name?: string; sourceNodeId?: string; blobKey?: string; path?: string; ephemeral?: boolean; durationSec?: number; mediaDurationSec?: number; volume?: number; muted?: boolean; speed?: number; trim?: { inSec: number; outSec: number } };
  const src = useCanvas((s) => s.nodes.find((n) => n.id === d.sourceNodeId));
  const sd = (src?.data ?? {}) as { blobKey?: string; path?: string; ephemeral?: boolean; durationSec?: number; mediaDurationSec?: number; name?: string };
  // its own mirrored bytes first (2026-09-17); an older card still reads its source
  const handle = handleOf(d) ?? (src ? handleOf(sd) : null);
  const url = useMediaUrl(handle);
  const peakPath = handle?.src === "file" ? handle.path : undefined; // a stable dep (handleOf makes a fresh object each render)
  const duration = clipDuration(d) ?? sd.mediaDurationSec ?? sd.durationSec ?? 0;
  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  const ref = useRef<HTMLCanvasElement | null>(null);
  // the played part lights while THIS card plays in the Inspector
  const inspected = useApp((s) => s.inspectorOpen) && selected;
  const t = usePlayhead((s) => (inspected ? Math.round(s.t * 10) / 10 : 0)); // ten redraws a second at most
  useEffect(() => {
    if (!url) return;
    let alive = true;
    void getPeaks(`node:${id}`, url, duration, 0, peakPath).then((p) => alive && setPeaks(p));
    return () => {
      alive = false;
    };
  }, [url, duration, id, peakPath]);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const cs = getComputedStyle(c);
    const base = cs.getPropertyValue("--wave").trim() || "#8a8a8a";
    const lit = cs.getPropertyValue("--accent").trim() || "#ffffff";
    const dim = cs.getPropertyValue("--border").trim() || "#333";
    const total = duration || 1;
    const range = d.trim ? { a: d.trim.inSec / total, b: d.trim.outSec / total } : undefined;
    drawWave(c, peaks, inspected ? t / total : 0, { base, lit, dim }, range);
  }, [peaks, t, inspected, duration, d.trim]);
  const speed = effectiveSpeed(d);
  const gone = !handle;
  return (
    <div className={`${selected ? "rf-selected" : ""} py-node-wrap`} style={{ width: "100%", height: "100%" }}>
      <NoteAnchor />
      <NoteBadge nodeId={id} />
      <div className={`py-node py-audio${gone ? " gone" : ""}`} title={`${d.name ?? "Audio"} — double-click to play it in the Inspector`}>
        <div className="py-head py-audio-head">
          <span className="py-audio-icon">
            <WaveformIcon size={13} weight="bold" />
          </span>
          <span className="ell">{d.name || "Audio"}</span>
          <span className="grow" />
          {d.muted && (
            <span className="py-chip muted" title="Muted (the Inspector's Audio section)">
              <SpeakerSimpleSlashIcon size={10} />
            </span>
          )}
          {speed !== 1 && <span className="py-chip">{Number(speed.toFixed(2))}×</span>}
          <span className="py-chip">{gone ? "no source" : fmtTime(duration)}</span>
        </div>
        <div className="py-audio-stage">
          {gone ? <div className="lib-note">The video this audio came from is gone.</div> : <canvas ref={ref} className="py-audio-wave" />}
          {!gone && <div className="py-audio-grid" />}
        </div>
        <div className="py-audio-foot">
          <span className="ell">{src ? `from ${sd.name ?? "its video"}` : "extracted audio"}</span>
          <span className="grow" />
          {typeof d.volume === "number" && d.volume !== 1 && <span className="py-audio-vol">{Math.round(d.volume * 100)}%</span>}
        </div>
      </div>
      <Handle type="target" position={Position.Left} id="in" className="media-out-handle" title="The video whose sound this is" />
      <Handle type="source" position={Position.Right} id="out" className="media-out-handle" title="Drag into a Transcribe card, or onto a timeline" />
    </div>
  );
}

export const PyAudioNode = memo(PyAudioNodeInner);
