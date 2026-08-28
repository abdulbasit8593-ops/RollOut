/**
 * The video preview box for GENERATED videos. Same behaviors as the image
 * preview (select / + / dim / pile), with one video-specific rule: HOVERING
 * plays the clip inline, muted, right inside the card — no floating preview.
 * Only the hovered card ever mounts a <video>, so the one-decoder rule holds.
 */
import { memo, useContext } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { NoteAnchor, NoteBadge } from "./noteBits";
import { AlertTriangle, Check, Clock3, Heart, Loader2, Maximize2 } from "lucide-react";
import type { GenVideoData } from "../../types";
import { useApp } from "../../state/appStore";
import { usePosterUrl } from "../../media/posterUrls";
import { videoModelById } from "../../gen/models";
import { toggleLike, togglePick } from "../../gen/genFeature";
import { LodContext } from "../LodContext";
import { useStackInfo } from "../stackInfo";

function GenVideoNodeInner({ id, data, selected }: NodeProps) {
  const d = data as GenVideoData;
  const lowDetail = useContext(LodContext);
  const posterUrl = usePosterUrl(d.status === "ready" ? d.posterKey : undefined);
  const clipUrl = usePosterUrl(d.status === "ready" ? d.blobKey : undefined);
  const stack = useStackInfo(id);
  const hovered = useApp((s) => s.hover?.nodeId === id);

  if (lowDetail) {
    return <div className="asset-lod" style={{ background: d.avgColor ?? "#3a3a44" }} />;
  }

  const onEnter = (e: React.MouseEvent) => {
    const app = useApp.getState();
    if (d.status !== "ready" || d.stacked || app.interacting) return;
    app.setHover({ nodeId: id, x: e.clientX, y: e.clientY });
  };
  const onLeave = () => {
    const app = useApp.getState();
    if (app.hover?.nodeId === id) app.setHover(null);
  };

  return (
    <div
      className={`${selected ? "rf-selected" : ""} genimg-wrap ${d.dimmed ? "dimmed" : ""}`}
      style={{ width: "100%", height: "100%" }}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
    >
      <NoteAnchor />
      <NoteBadge nodeId={id} />
      {d.status === "queued" ? (
        <div className="asset-card genimg generating queued" title={d.prompt}>
          <Clock3 size={18} />
          <div>Queued</div>
          <div className="small-name">
            {videoModelById(d.videoModel).name} · {d.durationSec}s
          </div>
        </div>
      ) : d.status === "generating" ? (
        <div className="asset-card genimg generating" title={d.prompt}>
          <Loader2 size={18} className="spin" />
          <div>Generating…</div>
          <div className="small-name">
            {videoModelById(d.videoModel).name} · {d.durationSec}s
          </div>
        </div>
      ) : d.status === "failed" ? (
        <div className="asset-card genimg genfail" title={d.error ?? "Generation failed"}>
          <AlertTriangle size={18} />
          <div>Failed</div>
          <div className="small-name fail-reason">{d.error ?? "unknown error"}</div>
        </div>
      ) : (
        <div className="asset-card genimg" title={d.prompt || d.name}>
          {hovered && clipUrl ? (
            <video className="poster" src={clipUrl} muted autoPlay loop playsInline />
          ) : posterUrl ? (
            <img className="poster" src={posterUrl} alt="" draggable={false} loading="lazy" decoding="async" />
          ) : (
            <div className="asset-lod" style={{ background: d.avgColor ?? "#3a3a44" }} />
          )}
          <span className="flag">generated</span>
          <span className="dur">{d.durationSec}s</span>
          <div className="name">{d.name}</div>

          {!d.stacked && (
            <>
            <button
              className={`like-btn nodrag ${d.liked ? "on" : ""}`}
              title={d.liked ? "Unlike" : "Like — liked cards never pile up on Rearrange"}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                toggleLike(id);
              }}
            >
              <Heart size={12} fill={d.liked ? "currentColor" : "none"} />
            </button>
          <button
            className="fs-btn"
            title="Fullscreen"
            onClick={(e) => {
              e.stopPropagation();
              const media = ((d as { src?: string }).src ?? posterUrl) as string | null;
              if (media) useApp.getState().setFullscreen({ kind: "video", src: media, name: d.name });
            }}
          >
            <Maximize2 size={10} />
          </button>
            </>
          )}
          {!d.stacked && (
            <button
              className={`select-btn nodrag ${d.picked ? "picked" : ""}`}
              title={d.picked ? "Unselect" : "Select this video"}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                togglePick(id);
              }}
            >
              <Check size={13} />
            </button>
          )}
          {stack?.isTop && <span className="stack-count">{stack.count}</span>}
        </div>
      )}

      <Handle type="target" position={Position.Left} id="in" className="tiny-handle" />
      <Handle type="source" position={Position.Right} id="out" className="media-out-handle" title="Drag to connect this into a generator" />
    </div>
  );
}

export const GenVideoNode = memo(GenVideoNodeInner);
