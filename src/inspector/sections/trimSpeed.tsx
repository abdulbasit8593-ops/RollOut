/**
 * Edit / Trim & speed (video only, order 0): the dual-handle range with In/Out
 * timecodes and numeric boxes, and the speed slider with its presets. Live
 * values go to useLiveEdit (the preview follows, no store write); the commit
 * dispatches `trim.set` / `speed.set` (one undo step each — I19).
 */
import { useEffect, useState } from "react";
import { RotateCcw } from "lucide-react";
import { run } from "../../commands/ui";
import { useCanvas } from "../../state/canvasStore";
import { useLiveEdit, usePlayhead } from "../liveEdit";
import { MIN_TRIM_SPAN, SPEED_MAX, SPEED_MIN, SPEED_PRESETS, clipDuration, type ClipEditData } from "../../media/editSchema";
import { RangeDual } from "../RangeDual";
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

export function TrimSpeedSection({ nodeId }: { nodeId: string }) {
  const data = useCanvas((s) => s.nodes.find((n) => n.id === nodeId)?.data as (ClipEditData & Record<string, unknown>) | undefined);
  const live = useLiveEdit((s) => (s.live?.nodeId === nodeId ? s.live : null));
  const playhead = usePlayhead((s) => s.t);
  // a gesture abandoned mid-way (focus lost while a key is held, the node deselected or deleted) must not
  // outlive this section: the override dies with it (review M1)
  useEffect(() => () => useLiveEdit.getState().clearLive(nodeId), [nodeId]);
  if (!data) return null;
  const duration = clipDuration(data);
  if (!duration) return <div className="lib-note">Reading the clip's length from the preview…</div>;
  const stored = data.trim ?? { inSec: 0, outSec: duration };
  const trim = live?.trim ?? stored;
  const speed = live?.speed ?? data.speed ?? 1;
  const setLive = useLiveEdit.getState().setLive;
  const commitTrim = (t: { inSec: number; outSec: number }) => void run("trim.set", { nodeId, inSec: round(t.inSec), outSec: round(Math.min(t.outSec, duration)) });
  const trimmed = data.trim !== undefined;
  return (
    <div className="trim-speed">
      <RangeDual
        duration={duration}
        inSec={trim.inSec}
        outSec={trim.outSec}
        playhead={playhead}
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
        step={0.1}
        bigStep={1}
        defaultValue={1}
        format={(v) => `${Number(v.toFixed(2))}×`}
        presets={SPEED_PRESETS}
        onInput={(v) => setLive(nodeId, { speed: v })}
        onCommit={(v) => void run("speed.set", { nodeId, speed: round(v, 2) })}
      />
    </div>
  );
}
