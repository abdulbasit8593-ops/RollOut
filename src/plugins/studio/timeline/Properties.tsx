/**
 * The properties panel (FP2-4): the selected clip's speed, volume, opacity,
 * transform, text and transition — CapCut's top-right panel. Every slider
 * keeps its live value locally while it moves and dispatches ONE
 * studio.setClip on release (I19); every checkbox / button is a command.
 */
import { useEffect, useState } from "react";
import { run } from "../../../commands/ui";
import { SliderRow, parsePercent } from "../../../inspector/SliderRow";
import { fmtTime } from "../../../inspector/format";
import { SPEED_MAX, SPEED_MIN, clipDuration, clipEnd, type Clip, type TimelineDoc } from "./model";
import { useTimeline } from "./store";

function useDraft(value: string, commit: (v: string) => void) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return { draft, setDraft, flush: () => draft !== value && commit(draft) };
}

function Live({ label, value, min, max, step, defaultValue, scale, snapPoints, format, parse, onCommit, onContextMenu }: { label: string; value: number; min: number; max: number; step: number; defaultValue: number; scale?: "linear" | "log"; snapPoints?: readonly number[]; format?: (v: number) => string; parse?: (t: string) => number; onCommit: (v: number) => void; onContextMenu?: (e: React.MouseEvent) => void }) {
  const [live, setLive] = useState<number | null>(null);
  useEffect(() => setLive(null), [value]);
  return <SliderRow label={label} value={live ?? value} min={min} max={max} step={step} defaultValue={defaultValue} scale={scale} snapPoints={snapPoints} format={format} parse={parse} onInput={setLive} onCommit={(v) => { setLive(null); if (v !== value) onCommit(v); }} onContextMenu={onContextMenu} />;
}
const pct = (v: number) => `${Math.round(v * 100)}%`;

export function Properties({ doc }: { doc: TimelineDoc }) {
  const selection = useTimeline((s) => s.selection);
  const hit = selection.length === 1 ? doc.tracks.flatMap((t) => t.clips.map((c) => ({ track: t, clip: c }))).find((x) => x.clip.id === selection[0]) : undefined;
  if (!hit) {
    return (
      <div className="tl-props">
        <div className="lib-note">{selection.length > 1 ? `${selection.length} clips selected — group them (Ctrl+G), make a compound clip (Alt+G), or edit one at a time.` : "Select a clip to edit its speed, volume, position and more. Right-click a clip for the cutting menu."}</div>
        <TimelineFacts doc={doc} />
      </div>
    );
  }
  const { clip, track } = hit;
  return <ClipProps key={clip.id} clip={clip} trackName={track.name} doc={doc} />;
}

function ClipProps({ clip, trackName, doc }: { clip: Clip; trackName: string; doc: TimelineDoc }) {
  const set = (patch: Record<string, unknown>) => void run("studio.setClip", { clipId: clip.id, patch });
  const name = useDraft(clip.name, (v) => v.trim() && set({ name: v.trim() }));
  const text = useDraft(clip.text?.content ?? "", (v) => set({ text: { content: v } }));
  const t = clip.transform;
  return (
    <div className="tl-props">
      <div className="tl-props-head">
        <input className="meta-input edit-name" value={name.draft} onChange={(e) => name.setDraft(e.target.value)} onBlur={name.flush} onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()} />
        <span className="dock-setting-meta">{clip.kind} · {trackName}</span>
      </div>
      <div className="meta-facts">
        <div>
          <em>Timeline</em>
          {fmtTime(clip.startSec)} → {fmtTime(clipEnd(clip))} · {clipDuration(clip).toFixed(2)} s
        </div>
        {clip.kind !== "text" && (
          <div>
            <em>Source</em>
            {fmtTime(clip.inSec)} → {fmtTime(clip.outSec)}
            {clip.sourceDurationSec !== undefined ? ` of ${fmtTime(clip.sourceDurationSec)}` : ""}
            {clip.requested ? " (requested length)" : ""}
          </div>
        )}
      </div>
      <label className="adjust-enable">
        <input type="checkbox" checked={clip.enabled} onChange={(e) => void run("studio.setClipsEnabled", { clipIds: [clip.id], enabled: e.target.checked })} /> Active (V) — a deactivated clip stays but does not play
      </label>
      {clip.kind === "text" && clip.text && (
        <>
          <label className="meta-label">Text</label>
          <textarea className="meta-input mp-text tl-text" value={text.draft} onChange={(e) => text.setDraft(e.target.value)} onBlur={text.flush} rows={3} />
          <Live label="Size" value={clip.text.size} min={8} max={300} step={1} defaultValue={72} onCommit={(v) => set({ text: { size: v } })} />
          <Live label="Position X" value={clip.text.x} min={0} max={1} step={0.01} defaultValue={0.5} onCommit={(v) => set({ text: { x: v } })} />
          <Live label="Position Y" value={clip.text.y} min={0} max={1} step={0.01} defaultValue={0.8} onCommit={(v) => set({ text: { y: v } })} />
          <div className="tl-row">
            <label className="meta-label">Colour</label>
            <input type="color" value={clip.text.color.length === 7 ? clip.text.color : "#ffffff"} onChange={(e) => set({ text: { color: e.target.value } })} />
            <label className="adjust-enable">
              <input type="checkbox" checked={clip.text.bold} onChange={(e) => set({ text: { bold: e.target.checked } })} /> Bold
            </label>
            <div className="view-switch">
              {(["left", "center", "right"] as const).map((a) => (
                <button key={a} className={clip.text?.align === a ? "on" : ""} onClick={() => set({ text: { align: a } })}>
                  {a}
                </button>
              ))}
            </div>
          </div>
        </>
      )}
      {clip.kind !== "text" && clip.kind !== "image" && (
        <Live label="Speed" value={clip.speed} min={SPEED_MIN} max={Math.min(SPEED_MAX, 8)} step={0.05} defaultValue={1} scale="log" snapPoints={[0.5, 1, 2, 4]} format={(v) => `${v.toFixed(2)}×`} onCommit={(v) => set({ speed: v })} />
      )}
      {clip.kind !== "text" && clip.kind !== "image" && (
        <>
          <Live label="Volume" value={clip.volume} min={0} max={2} step={0.01} defaultValue={1} format={pct} parse={parsePercent} onCommit={(v) => set({ volume: v })} />
          <label className="adjust-enable">
            <input type="checkbox" checked={clip.muted} onChange={(e) => set({ muted: e.target.checked })} /> Muted (Ctrl+M)
          </label>
        </>
      )}
      {clip.kind !== "audio" && (
        <>
          <Live label="Opacity" value={clip.opacity} min={0} max={1} step={0.01} defaultValue={1} format={pct} parse={parsePercent} onCommit={(v) => set({ opacity: v })} />
          <div className="meta-label">Transform</div>
          {/* 2026-09-17: X / Y in PIXELS of the frame (the document stores fractions; ±one frame is the slider's reach) */}
          <Live label="X" value={Math.round(t.x * doc.width)} min={-doc.width} max={doc.width} step={1} defaultValue={0} format={(v) => `${Math.round(v)} px`} onCommit={(v) => set({ transform: { x: Number((v / doc.width).toFixed(4)) } })} />
          <Live label="Y" value={Math.round(t.y * doc.height)} min={-doc.height} max={doc.height} step={1} defaultValue={0} format={(v) => `${Math.round(v)} px`} onCommit={(v) => set({ transform: { y: Number((v / doc.height).toFixed(4)) } })} />
          <Live label="Scale" value={t.scale} min={0.1} max={4} step={0.01} defaultValue={1} scale="log" snapPoints={[0.5, 1, 2]} format={pct} parse={parsePercent} onCommit={(v) => set({ transform: { scale: v } })} />
          <Live label="Rotation" value={t.rotation} min={-180} max={180} step={1} defaultValue={0} format={(v) => `${Math.round(v)}°`} onCommit={(v) => set({ transform: { rotation: v } })} />
          <div className="tl-row">
            <button className="chip-btn" onClick={() => void run("studio.flipClips", { clipIds: [clip.id], axis: "h" })}>
              Flip ↔{t.flipH ? " ✓" : ""}
            </button>
            <button className="chip-btn" onClick={() => void run("studio.flipClips", { clipIds: [clip.id], axis: "v" })}>
              Flip ↕{t.flipV ? " ✓" : ""}
            </button>
            <button className="chip-btn" onClick={() => void run("studio.rotateClips", { clipIds: [clip.id], degrees: 90 })}>
              Rotate 90°
            </button>
            <button className="chip-btn" onClick={() => set({ transform: { x: 0, y: 0, scale: 1, rotation: 0, flipH: false, flipV: false } })}>
              Reset
            </button>
          </div>
          <div className="meta-label">Transition in</div>
          <div className="tl-row">
            <div className="view-switch">
              {([null, "crossfade", "fade-black"] as const).map((k) => (
                <button key={String(k)} className={(clip.transitionIn?.kind ?? null) === k ? "on" : ""} onClick={() => set({ transitionIn: k ? { kind: k, durationSec: clip.transitionIn?.durationSec ?? 0.5 } : null })}>
                  {k === null ? "none" : k === "crossfade" ? "crossfade" : "from black"}
                </button>
              ))}
            </div>
          </div>
          {clip.transitionIn && <Live label="Length" value={clip.transitionIn.durationSec} min={0.1} max={3} step={0.05} defaultValue={0.5} format={(v) => `${v.toFixed(2)} s`} onCommit={(v) => set({ transitionIn: { kind: clip.transitionIn!.kind, durationSec: v } })} />}
        </>
      )}
      <div className="meta-label">Keyframes ({clip.keyframes.length})</div>
      <div className="tl-row wrap">
        <button className="chip-btn" onClick={() => void run("studio.keyframeHere", { clipId: clip.id })}>
          + at the playhead (Alt+K)
        </button>
        {[...clip.keyframes]
          .sort((a, b) => a.atSec - b.atSec)
          .map((k) => (
            <button key={k.id} className="chip-btn" title={`${Object.entries(k.props).map(([p, v]) => `${p} ${typeof v === "number" ? v.toFixed(2) : v}`).join(", ")} — click to go there, right-click to remove`} onClick={() => void run("studio.seek", { sec: clip.startSec + k.atSec })} onContextMenu={(e) => { e.preventDefault(); void run("studio.removeKeyframe", { clipId: clip.id, keyframeId: k.id }); }}>
              ◆ {fmtTime(k.atSec)}
            </button>
          ))}
      </div>
      <TimelineFacts doc={doc} />
    </div>
  );
}

function TimelineFacts({ doc }: { doc: TimelineDoc }) {
  return (
    <div className="meta-facts tl-facts">
      <div>
        <em>Frame</em>
        {doc.width}×{doc.height} · {doc.fps} fps
        <button className="icon-btn inline" title="Frame size and rate" onClick={() => { const v = window.prompt("width x height @ fps", `${doc.width}x${doc.height}@${doc.fps}`); const m = v?.match(/(\d+)\s*x\s*(\d+)\s*@\s*(\d+)/); if (m) void run("studio.setTimelineProps", { patch: { width: Number(m[1]), height: Number(m[2]), fps: Number(m[3]) } }); }}>
          ✎
        </button>
      </div>
      <div>
        <em>Tracks</em>
        {doc.tracks.length} · {doc.tracks.reduce((n, t) => n + t.clips.length, 0)} clips · {doc.markers.length} markers
      </div>
    </div>
  );
}
