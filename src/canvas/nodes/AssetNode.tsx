/**
 * A dropped video/image on the canvas — the "preview node" for uploads.
 * Three states:
 *   processing — spinner while the probe queue works on it
 *   ready      — poster thumbnail + duration badge (videos) + uploaded flag
 *   error      — red card with the reason in the tooltip
 *
 * Scale rules (do not break these): a card only mounts a <video> while it is
 * THE hovered card (muted, inline — this is the video hover preview). Images
 * never preview on hover. Single/double clicks are handled centrally in
 * FlowCanvas (metadata / preview panel). When zoomed far out (LOD), the card
 * is just a colored rectangle.
 */
import { memo, useContext } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { NoteAnchor, NoteBadge } from "./noteBits";
import { AudioTile } from "./AudioTile";
import { AlertTriangle, Heart, Loader2 } from "lucide-react";
import type { AssetNodeData } from "../../types";
import { useApp } from "../../state/appStore";
import { usePosterUrl } from "../../media/posterUrls";
import { PosterImg } from "./PosterImg";
import { useGradedPoster } from "../../media/grade/useGradedPoster";
import { useVideoSlot } from "../../media/useVideoSlot";
import { toMediaSrc } from "../../platform/platform";
import { formatDuration } from "../../utils/format";
import { LodContext } from "../LodContext";
import { run } from "../../commands/ui";
import { useStackInfo } from "../stackInfo";

function AssetNodeInner({ id, data, selected }: NodeProps) {
  const d = data as AssetNodeData;
  const lowDetail = useContext(LodContext);
  const posterUrl = usePosterUrl(d.status === "ready" ? (d.posterKey ?? (d as { blobKey?: string }).blobKey) : undefined);
  // FP1-3: the poster (or a disk image itself) through the node's grade — an in-memory LRU, never the store (I16)
  const graded = useGradedPoster(posterUrl ?? (d.kind === "image" && d.path ? toMediaSrc(d.path, d.ephemeral) : null), d.adjust);
  const stack = useStackInfo(id);
  const hovered = useApp((s) => s.hover?.nodeId === id);
  useVideoSlot("canvas.hover", hovered && d.kind === "video" && d.status === "ready" && !lowDetail); // rule 6: the hovered card's <video>

  if (lowDetail) {
    return <div className="asset-lod" style={{ background: d.avgColor ?? "#3a3a3a" }} />;
  }

  // Only VIDEOS report hover (they play inline); images do nothing on hover.
  const onEnter = () => {
    const app = useApp.getState();
    if (d.kind !== "video" || d.status !== "ready" || d.stacked || app.interacting) return;
    app.setHover({ nodeId: id });
  };
  const onLeave = () => {
    const app = useApp.getState();
    if (app.hover?.nodeId === id) app.setHover(null);
  };

  return (
    <div
      className={`${selected ? "rf-selected" : ""} asset-${d.kind}`}
      style={{ width: "100%", height: "100%" }}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
    >
      <NoteAnchor />
      {d.status === "processing" && (
        <div className="asset-card pending" title={d.name}>
          <Loader2 size={18} className="spin" />
          <div className="small-name">{d.name}</div>
        </div>
      )}

      {d.status === "error" && (
        <div className="asset-card broken" title={d.error ?? "Failed to read this file"}>
          <AlertTriangle size={18} />
          <div className="small-name">{d.name}</div>
        </div>
      )}

      {d.status === "ready" && (
        <div className="asset-card" title={`${d.name}${d.width ? ` — ${d.width}×${d.height}` : ""}`}>
          <div className="card-badges">
            <NoteBadge nodeId={id} />
            {!d.stacked && (
            <button
              className={`like-btn nodrag ${d.liked ? "on" : ""}`}
              title={d.liked ? "Unlike" : "Like — liked cards never pile up on Rearrange"}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                void run("gen.toggleLike", { nodeId: id });
              }}
            >
              <Heart size={12} fill={d.liked ? "currentColor" : "none"} />
            </button>
          )}
          </div>
          {d.kind === "audio" ? (
            <AudioTile nodeId={id} data={d as unknown as Record<string, unknown>} />
          ) : hovered && d.kind === "video" ? (
            <video className="poster" src={toMediaSrc(d.path, d.ephemeral)} muted autoPlay loop playsInline />
          ) : graded ? (
            <PosterImg src={graded} fallback={d.avgColor} />
          ) : d.kind === "image" && d.path && !d.blobKey ? (
            // FP2-0: a disk image shows ITSELF, never its thumbnail — the poster is only the placeholder while the file decodes
            <img className="poster" src={toMediaSrc(d.path, d.ephemeral)} alt="" draggable={false} loading="lazy" decoding="async" style={posterUrl ? { backgroundImage: `url("${posterUrl}")`, backgroundSize: "cover" } : undefined} />
          ) : posterUrl ? (
            <PosterImg src={posterUrl} fallback={d.avgColor} />
          ) : (
            <div className="asset-lod" style={{ background: d.avgColor ?? "#3a3a3a" }} />
          )}
          {d.origin === "uploaded" && <span className="flag">uploaded</span>}
          {d.ephemeral && <span className="flag session">session</span>}
          {d.dup && <span className="flag dup">dup</span>}
          {(d.kind === "video" || d.kind === "audio") && <span className="dur">{formatDuration(d.durationSec)}</span>}
          <div className="name">{d.name}</div>
          {stack?.isTop && <span className="stack-count">{stack.count}</span>}
        </div>
      )}

      {/* Media can feed generators (references / frame slots / ingredients). */}
      <Handle type="source" position={Position.Right} id="out" className="media-out-handle" title="Drag to connect this into a generator" />
    </div>
  );
}

export const AssetNode = memo(AssetNodeInner);
