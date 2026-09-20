/**
 * The video preview box for GENERATED videos. Same behaviors as the image
 * preview (select / + / dim / pile), with one video-specific rule: HOVERING
 * plays the clip inline, muted, right inside the card — no floating preview.
 * Only the hovered card ever mounts a <video>, so the one-decoder rule holds.
 */
import { memo, useContext } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { NoteAnchor, NoteBadge } from "./noteBits";
import { Check, Heart, Maximize2, X } from "lucide-react";
import type { GenVideoData } from "../../types";
import { useApp } from "../../state/appStore";
import { usePosterUrl } from "../../media/posterUrls";
import { useMediaUrl } from "../../media/useMediaUrl";
import { useGradedPoster } from "../../media/grade/useGradedPoster";
import { useVideoSlot } from "../../media/useVideoSlot";
import { videoModelById } from "../../plugins/gen-kit/catalog";
import { run } from "../../commands/ui";
import { LodContext } from "../LodContext";
import { useStackInfo } from "../stackInfo";
import { genStatusPresentation } from "./genStatus";
import { GenStatusIcon } from "./GenStatusIcon";
import { PosterImg } from "./PosterImg";
import { repairVideoPoster } from "../../media/repairPoster";

function GenVideoNodeInner({ id, data, selected }: NodeProps) {
  const d = data as GenVideoData;
  const lowDetail = useContext(LodContext);
  const posterUrl = usePosterUrl(d.status === "ready" ? d.posterKey : undefined);
  const graded = useGradedPoster(posterUrl, d.adjust); // FP1-3: the poster through the node's grade; the hover <video> stays the raw clip
  const stack = useStackInfo(id);
  const hovered = useApp((s) => s.hover?.nodeId === id);
  // 2026-09-20 (perf): the clip's URL is resolved only while THIS card is hovered — a populated canvas used to open every card's blob at mount
  const clipUrl = useMediaUrl(hovered && d.status === "ready" && d.blobKey ? { src: "blob", key: d.blobKey } : null); // the handle idiom (Phase 9, L3)
  const p = genStatusPresentation(d.status);
  useVideoSlot("canvas.hover", hovered && !!clipUrl && p.kind === "ready" && !lowDetail); // rule 6

  if (lowDetail) {
    return <div className="asset-lod" style={{ background: d.avgColor ?? "#3a3a3a" }} />;
  }

  const onEnter = () => {
    const app = useApp.getState();
    if (d.status !== "ready" || d.stacked || app.interacting) return;
    app.setHover({ nodeId: id });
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
      {p.kind !== "ready" ? (
        <div className={p.className} title={p.isError ? (d.error ?? "Generation failed") : d.prompt}>
          {!d.stacked && (p.kind === "queued" || p.kind === "generating") && (
            <button
              className="gen-cancel-btn nodrag"
              title="Cancel this generation"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                void run("run.cancel", { nodeId: id }).then((r) => {
                  if (r.ok && (r.value as { cancelled: number }).cancelled > 0) useApp.getState().toast("Generation cancelled");
                });
              }}
            >
              <X size={12} />
            </button>
          )}
          <GenStatusIcon icon={p.icon} />
          <div>{p.label}</div>
          {p.isError ? (
            <div className="small-name fail-reason">{d.error ?? "unknown error"}</div>
          ) : p.kind === "cancelled" ? (
            <div className="small-name">stopped by you — no result</div>
          ) : (
            <div className="small-name">
              {videoModelById(d.videoModel).name} · {d.durationSec}s
            </div>
          )}
        </div>
      ) : (
        <div className="asset-card genimg" title={d.prompt || d.name}>
          {hovered && clipUrl ? (
            <video className="poster" src={clipUrl} muted autoPlay loop playsInline />
          ) : posterUrl ? (
            <PosterImg src={graded ?? posterUrl} fallback={d.avgColor} onFail={() => void (d.blobKey && d.posterKey && repairVideoPoster(id, d.blobKey, d.posterKey))} />
          ) : (
            <div className="asset-lod" style={{ background: d.avgColor ?? "#3a3a3a" }} />
          )}
          <span className="flag">generated</span>
          <span className="dur">{d.durationSec}s</span>
          <div className="name">{d.name}</div>

          {!d.stacked && (
            <>
            <button
              className={`like-btn nodrag ${d.liked ? "on" : ""}`}
              title={d.liked ? "Unlike" : "Like"}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                void run("gen.toggleLike", { nodeId: id });
              }}
            >
              <Heart size={12} fill={d.liked ? "currentColor" : "none"} />
            </button>
          <button
            className="fs-btn"
            title="Fullscreen"
            onClick={(e) => {
              e.stopPropagation();
              // FP1-2: the node form — MediaView resolves the clip (the Phase 9 L7 fix — never the poster JPEG as a <video> — now lives there)
              void run("media.fullscreen", { nodeId: id });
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
                void run("gen.togglePick", { nodeId: id });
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
