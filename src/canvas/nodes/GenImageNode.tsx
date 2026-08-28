/**
 * The image preview box for GENERATED images. States:
 *   generating — shimmer + spinner while the (placeholder) render runs
 *   ready      — the image, a "generated" badge, the Select check (top-right),
 *                and the + button (middle-right)
 *   dimmed     — greyed because a sibling was picked instead
 *   stacked    — sitting in a collapsed pile; the top card wears the ×N badge
 *
 * Click rules: a stacked card expands its pile; a dimmed expanded card
 * re-collapses the pile; double-click opens the player.
 */
import { memo, useContext } from "react";
import { useApp } from "../../state/appStore";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { NoteAnchor, NoteBadge } from "./noteBits";
import { AlertTriangle, Check, Clock3, Heart, Loader2, Maximize2 } from "lucide-react";
import type { GenImageData } from "../../types";
import { usePosterUrl } from "../../media/posterUrls";
import { modelById } from "../../gen/models";
import { toggleLike, togglePick } from "../../gen/genFeature";
import { LodContext } from "../LodContext";
import { useStackInfo } from "../stackInfo";

function GenImageNodeInner({ id, data, selected }: NodeProps) {
  const d = data as GenImageData;
  const lowDetail = useContext(LodContext);
  const url = usePosterUrl(d.status === "ready" ? d.blobKey : undefined);
  const stack = useStackInfo(id);

  if (lowDetail) {
    return <div className="asset-lod" style={{ background: d.avgColor ?? "#3a3a44" }} />;
  }

  // No hover preview for images (spec) — and clicks are handled centrally in
  // FlowCanvas (single click = metadata panel, double click = preview panel,
  // stacked/dimmed cards expand/re-pile).
  return (
    <div
      className={`${selected ? "rf-selected" : ""} genimg-wrap ${d.dimmed ? "dimmed" : ""}`}
      style={{ width: "100%", height: "100%" }}
    >
      <NoteAnchor />
      <NoteBadge nodeId={id} />
      {d.status === "queued" ? (
        <div className="asset-card genimg generating queued" title={d.prompt}>
          <Clock3 size={18} />
          <div>Queued</div>
          <div className="small-name">{modelById(d.model).name}</div>
        </div>
      ) : d.status === "generating" ? (
        <div className="asset-card genimg generating" title={d.prompt}>
          <Loader2 size={18} className="spin" />
          <div>Generating…</div>
          <div className="small-name">{modelById(d.model).name}</div>
        </div>
      ) : d.status === "failed" ? (
        <div className="asset-card genimg genfail" title={d.error ?? "Generation failed"}>
          <AlertTriangle size={18} />
          <div>Failed</div>
          <div className="small-name fail-reason">{d.error ?? "unknown error"}</div>
        </div>
      ) : (
        <div className="asset-card genimg" title={d.prompt || d.name}>
          {url ? (
            <img className="poster" src={url} alt="" draggable={false} loading="lazy" decoding="async" />
          ) : (
            <div className="asset-lod" style={{ background: d.avgColor ?? "#3a3a44" }} />
          )}
          <span className="flag">generated</span>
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
              const media = url;
              if (media) useApp.getState().setFullscreen({ kind: "image", src: media, name: d.name });
            }}
          >
            <Maximize2 size={10} />
          </button>
            </>
          )}
          {!d.stacked && (
            <button
              className={`select-btn nodrag ${d.picked ? "picked" : ""}`}
              title={d.picked ? "Unselect" : "Select this image"}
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

export const GenImageNode = memo(GenImageNodeInner);
