/**
 * The Audio card (PY-3): the sound of the video it stands for, drawn as a
 * waveform (the app's own peaks — no second copy of the bytes), with the
 * clip's length. Its source is `data.sourceNodeId`; when that card is gone
 * the waveform says so.
 */
import { memo, useEffect, useRef, useState } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { WaveformIcon } from "@phosphor-icons/react/dist/csr/Waveform";
import { NoteAnchor, NoteBadge } from "../../../canvas/nodes/noteBits";
import { useCanvas } from "../../../state/canvasStore";
import { useMediaUrl } from "../../../media/useMediaUrl";
import { getPeaks } from "../../../media/waveform";
import { handleOf } from "../../../kernel/media/pool";
import { fmtTime } from "../../../inspector/format";

function PyAudioNodeInner({ id, data, selected }: NodeProps) {
  const d = data as { name?: string; sourceNodeId?: string };
  const src = useCanvas((s) => s.nodes.find((n) => n.id === d.sourceNodeId));
  const sd = (src?.data ?? {}) as { blobKey?: string; path?: string; ephemeral?: boolean; durationSec?: number; mediaDurationSec?: number; name?: string };
  const url = useMediaUrl(src ? handleOf(sd) : null);
  const duration = sd.mediaDurationSec ?? sd.durationSec ?? 0;
  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    void getPeaks(`node:${d.sourceNodeId}`, url, duration, 0).then((p) => alive && setPeaks(p));
    return () => {
      alive = false;
    };
  }, [url, duration, d.sourceNodeId]);
  useEffect(() => {
    const c = ref.current;
    if (!c || !peaks) return;
    const w = c.clientWidth || 200;
    const h = c.clientHeight || 40;
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = getComputedStyle(c).getPropertyValue("--wave").trim() || getComputedStyle(c).color;
    const n = peaks.length;
    for (let x = 0; x < w; x++) {
      const i = Math.floor((x / w) * n);
      const v = n ? peaks[i] : 0;
      const bh = Math.max(1, v * h);
      ctx.fillRect(x, (h - bh) / 2, 1, bh);
    }
  }, [peaks]);
  return (
    <div className={`${selected ? "rf-selected" : ""} py-node-wrap`} style={{ width: "100%", height: "100%" }}>
      <NoteAnchor />
      <NoteBadge nodeId={id} />
      <div className="py-node py-audio" title={d.name}>
        <div className="py-head">
          <WaveformIcon size={13} />
          <span className="ell">{d.name || "Audio"}</span>
          <span className="grow" />
          <span className="py-chip">{src ? fmtTime(duration) : "no source"}</span>
        </div>
        <div className="py-wave-box">{src ? <canvas ref={ref} className="py-wave" /> : <div className="lib-note">The video this audio came from is gone.</div>}</div>
      </div>
      <Handle type="target" position={Position.Left} id="in" className="media-out-handle" title="The video whose sound this is" />
      <Handle type="source" position={Position.Right} id="out" className="media-out-handle" title="Drag into a Transcribe card" />
    </div>
  );
}

export const PyAudioNode = memo(PyAudioNodeInner);
