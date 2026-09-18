/**
 * The Sequence card (2026-09-17): a stack of the sequence's clips' posters
 * fanned like a deck, its name, length, clip and track counts, and a
 * "CURRENT" ring when the strip under the canvas shows it. Double-click →
 * the current sequence (the strip and the Inspector show it); right-click
 * → its rows (Open · Add videos… · Rename · Open in the Studio). Videos
 * wired into its left port join it.
 */
import { memo, useMemo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { StackIcon } from "@phosphor-icons/react/dist/csr/Stack";
import { FilmStripIcon } from "@phosphor-icons/react/dist/csr/FilmStrip";
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus";
import { NoteAnchor, NoteBadge } from "../../canvas/nodes/noteBits";
import { usePosterUrl } from "../../media/posterUrls";
import { run } from "../../commands/ui";
import { formatDuration } from "../../utils/format";
import { useTimeline } from "../studio/timeline/store";
import { allClipsDeep, docDuration, type TimelineDoc } from "../studio/timeline/model";
import { useSequenceNodes } from "./store";

function Card({ posterKey, i, n }: { posterKey?: string; i: number; n: number }) {
  const url = usePosterUrl(posterKey);
  const spread = Math.min(26, 96 / Math.max(1, n));
  const x = (i - (n - 1) / 2) * spread;
  const rot = (i - (n - 1) / 2) * Math.min(5, 14 / Math.max(1, n));
  return (
    <div className="seq-card-poster" style={{ transform: `translateX(${x}px) rotate(${rot}deg)`, zIndex: i }}>
      {url ? <img src={url} alt="" draggable={false} loading="lazy" decoding="async" /> : <div className="seq-card-poster-empty" />}
    </div>
  );
}

function SequenceNodeInner({ id, data, selected }: NodeProps) {
  const d = data as { name?: string; sequenceId?: string };
  const doc: TimelineDoc | undefined = useTimeline((s) => s.docs.find((x) => x.id === d.sequenceId));
  const current = useSequenceNodes((s) => s.currentId === id);
  const clips = useMemo(() => (doc ? allClipsDeep(doc) : []), [doc]);
  const posters = useMemo(() => clips.filter((c) => c.posterKey).slice(0, 5), [clips]);
  const tracks = doc?.tracks.length ?? 0;
  const name = doc?.name ?? d.name ?? "Sequence";
  return (
    <div className={`${selected ? "rf-selected" : ""} seq-node-wrap`} style={{ width: "100%", height: "100%" }}>
      <NoteAnchor />
      <NoteBadge nodeId={id} />
      <div className={`seq-node${current ? " current" : ""}${!doc ? " gone" : ""}`} title={`${name} — double-click to edit it under the canvas; right-click for more`} onDoubleClick={() => void run("seq.setCurrent", { nodeId: id })}>
        <div className="seq-node-head">
          <span className="seq-node-icon">
            <StackIcon size={13} weight="fill" />
          </span>
          <span className="ell">{name}</span>
          <span className="grow" />
          {current && <span className="seq-node-current">current</span>}
        </div>
        <div className="seq-node-stage">
          {!doc ? (
            <button
              className="seq-node-add nodrag"
              title="Its timeline was deleted — make a fresh one for this card"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                void run("seq.setCurrent", { nodeId: id });
              }}
            >
              <PlusIcon size={16} weight="bold" />
              <span>Rebuild the timeline</span>
            </button>
          ) : clips.length === 0 ? (
            <button
              className="seq-node-add nodrag"
              title="Add videos of this canvas to the sequence"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                void run("seq.pickVideos", { sequenceNodeId: id });
              }}
            >
              <PlusIcon size={16} weight="bold" />
              <span>Add videos</span>
            </button>
          ) : (
            <div className="seq-node-deck">
              {posters.length === 0 ? <FilmStripIcon size={28} /> : posters.map((c, i) => <Card key={c.id} posterKey={c.posterKey} i={i} n={posters.length} />)}
            </div>
          )}
          {doc && (
            <div className="seq-node-lanes" aria-hidden>
              {doc.tracks.slice(0, 5).map((t) => (
                <i key={t.id} className={t.kind} style={{ opacity: t.clips.length ? 1 : 0.35 }} />
              ))}
            </div>
          )}
        </div>
        <div className="seq-node-foot">
          <span className="seq-node-fact">{doc ? formatDuration(docDuration(doc)) : "—"}</span>
          <span className="seq-node-dot" />
          <span className="seq-node-fact">
            {clips.length} clip{clips.length === 1 ? "" : "s"}
          </span>
          <span className="seq-node-dot" />
          <span className="seq-node-fact">
            {tracks} track{tracks === 1 ? "" : "s"}
          </span>
          <span className="grow" />
          <span className="seq-node-kind">SEQUENCE</span>
        </div>
      </div>
      <Handle type="target" position={Position.Left} id="in" className="media-out-handle" title="Wire a video here to add it to the sequence" />
      <Handle type="source" position={Position.Right} id="out" className="media-out-handle" title="The sequence" />
    </div>
  );
}

export const SequenceNode = memo(SequenceNodeInner);
