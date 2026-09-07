/**
 * Edit / Trim & speed (video only, order 0): the two-handle range with the
 * playhead — zoomable and scrollable for precise cuts, with a WAVEFORM
 * (on by default since FP3-1; the button turns it off — decoding the audio
 * costs a full read of the clip) — In/Out boxes, and the snapping speed
 * slider whose readout is editable. Live values go to useLiveEdit (the
 * preview follows, no store write); the commit dispatches `trim.set` /
 * `speed.set` (one undo step each — I19).
 */
import { useEffect, useState } from "react";
import { AudioLines, Maximize, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { run } from "../../commands/ui";
import { useCanvas } from "../../state/canvasStore";
import { useLiveEdit, usePlayhead } from "../liveEdit";
import { MIN_TRIM_SPAN, SPEED_MAX, SPEED_MIN, SPEED_PRESETS, clipDuration, type ClipEditData } from "../../media/editSchema";
import { useMediaUrl } from "../../media/useMediaUrl";
import { handleOf } from "../../kernel/media/pool";
import { getPeaks } from "../../media/waveform";
import { MAX_ZOOM, MIN_ZOOM, RangeDual, ZOOM_STEP } from "../RangeDual";
import { SliderRow } from "../SliderRow";
import { fmtTime } from "../format";

const round = (v: number, places = 3) => Number(v.toFixed(places));

/** a seconds box that commits on Enter / blur */
function TimeField({ label, value, onCommit }: { label: string; value: number; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const n = Number(draft);
    setDraft(null);
    if (Number.isFinite(n)) onCommit(n);
  };
  return (
    <label className="time-field">
      <span>{label}</span>
      <input
        className="meta-input"
        type="number"
        min={0}
        step={0.05}
        value={draft ?? String(round(value, 2))}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            commit();
            e.currentTarget.blur();
          } else if (e.key === "Escape") setDraft(null);
        }}
      />
      <em>{fmtTime(value)}</em>
    </label>
  );
}

const zoomLabel = (z: number) => (z >= 10 ? `${Math.round(z)}×` : `${Number(z.toFixed(1))}×`);

export function TrimSpeedSection({ nodeId }: { nodeId: string }) {
  const data = useCanvas((s) => s.nodes.find((n) => n.id === nodeId)?.data as (ClipEditData & Record<string, unknown> & { blobKey?: string; path?: string; ephemeral?: boolean }) | undefined);
  const live = useLiveEdit((s) => (s.live?.nodeId === nodeId ? s.live : null));
  const playhead = usePlayhead((s) => s.t);
  const url = useMediaUrl(data ? handleOf(data) : null);
  const [zoom, setZoom] = useState(1);
  const [wantWave, setWantWave] = useState(true); // FP3-1: pressed by default (the user asked); still one full read of the clip
  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  const [decoding, setDecoding] = useState(false);
  // a gesture abandoned mid-way (focus lost while a key is held, the node deselected or deleted) must not
  // outlive this section: the override dies with it (review M1)
  useEffect(() => () => useLiveEdit.getState().clearLive(nodeId), [nodeId]);
  // a different clip: its own zoom and its own waveform
  useEffect(() => {
    setZoom(1);
    setPeaks(null);
  }, [nodeId]);
  const duration = data ? clipDuration(data) : null;
  // decode the audio peaks only when asked — a full read of the clip's bytes
  useEffect(() => {
    if (!wantWave || peaks || !url || !duration) return;
    let alive = true;
    setDecoding(true);
    void getPeaks(`node:${nodeId}`, url, duration, 0).then((p) => {
      if (!alive) return;
      setPeaks(p);
      setDecoding(false);
    });
    return () => {
      alive = false;
    };
  }, [wantWave, peaks, url, duration, nodeId]);
  if (!data) return null;
  if (!duration) return <div className="lib-note">Reading the clip's length from the preview…</div>;
  const stored = data.trim ?? { inSec: 0, outSec: duration };
  const trim = live?.trim ?? stored;
  const speed = live?.speed ?? data.speed ?? 1;
  const setLive = useLiveEdit.getState().setLive;
  const commitTrim = (t: { inSec: number; outSec: number }) => void run("trim.set", { nodeId, inSec: round(t.inSec), outSec: round(Math.min(t.outSec, duration)) });
  const trimmed = data.trim !== undefined;
  const setZoomClamped = (z: number) => setZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)));
  return (
    <div className="trim-speed">
      <div className="trim-tools">
        <button className={`panel-btn mini${wantWave ? " on" : ""}`} title={wantWave ? "Hide the waveform" : "Show the audio waveform (reads the whole clip once)"} onClick={() => setWantWave((v) => !v)}>
          <AudioLines size={12} /> Waveform
        </button>
        {decoding && wantWave && <span className="lib-note">decoding audio…</span>}
        {wantWave && !decoding && peaks && peaks.length === 0 && <span className="lib-note">no audio track (or the clip is too long to decode)</span>}
        <span className="grow" />
        <button className="icon-btn" title="Zoom out (Ctrl+wheel)" disabled={zoom <= MIN_ZOOM} onClick={() => setZoomClamped(zoom / ZOOM_STEP)}>
          <ZoomOut size={13} />
        </button>
        <span className="trim-zoom" title="Zoom — the strip scrolls when zoomed">
          {zoomLabel(zoom)}
        </span>
        <button className="icon-btn" title="Zoom in (Ctrl+wheel)" disabled={zoom >= MAX_ZOOM} onClick={() => setZoomClamped(zoom * ZOOM_STEP)}>
          <ZoomIn size={13} />
        </button>
        <button className="icon-btn" title="Fit the whole clip" disabled={zoom === 1} onClick={() => setZoom(1)}>
          <Maximize size={13} />
        </button>
      </div>
      <RangeDual
        duration={duration}
        inSec={trim.inSec}
        outSec={trim.outSec}
        playhead={playhead}
        peaks={wantWave ? peaks : null}
        zoom={zoom}
        onZoomChange={setZoomClamped}
        follow
        onInput={(t) => setLive(nodeId, { trim: t })}
        onCommit={() => commitTrim(useLiveEdit.getState().live?.trim ?? trim)}
        onScrub={(t) => usePlayhead.getState().requestSeek(t)}
      />
      <div className="trim-fields">
        <TimeField label="In" value={trim.inSec} onCommit={(v) => commitTrim({ inSec: Math.max(0, Math.min(v, trim.outSec - MIN_TRIM_SPAN)), outSec: trim.outSec })} />
        <TimeField label="Out" value={trim.outSec} onCommit={(v) => commitTrim({ inSec: trim.inSec, outSec: Math.max(trim.inSec + MIN_TRIM_SPAN, Math.min(v, duration)) })} />
        <span className="trim-len">
          {fmtTime(Math.max(0, trim.outSec - trim.inSec))} of {fmtTime(duration)}
        </span>
        <span className="grow" />
        {trimmed && (
          <button className="icon-btn" title="Reset trim (whole clip)" onClick={() => commitTrim({ inSec: 0, outSec: duration })}>
            <RotateCcw size={13} />
          </button>
        )}
      </div>
      <SliderRow
        label="Speed"
        value={speed}
        min={SPEED_MIN}
        max={SPEED_MAX}
        step={0.05}
        bigStep={0.5}
        defaultValue={1}
        scale="log"
        snapPoints={SPEED_PRESETS}
        format={(v) => `${Number(v.toFixed(2))}×`}
        onInput={(v) => setLive(nodeId, { speed: v })}
        onCommit={(v) => void run("speed.set", { nodeId, speed: round(v, 2) })}
      />
    </div>
  );
}
