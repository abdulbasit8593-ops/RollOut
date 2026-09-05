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
import { Check, Heart, Maximize2, X } from "lucide-react";
import type { GenImageData } from "../../types";
import { usePosterUrl } from "../../media/posterUrls";
import { useGradedPoster } from "../../media/grade/useGradedPoster";
import { modelById } from "../../plugins/gen-kit/catalog";
import { run } from "../../commands/ui";
import { LodContext } from "../LodContext";
import { useStackInfo } from "../stackInfo";
import { genStatusPresentation } from "./genStatus";
import { GenStatusIcon } from "./GenStatusIcon";

function GenImageNodeInner({ id, data, selected }: NodeProps) {
  const d = data as GenImageData;
  const lowDetail = useContext(LodContext);
  const url = usePosterUrl(d.status === "ready" ? d.blobKey : undefined);
  const graded = useGradedPoster(url, d.adjust); // FP1-3: the poster through the node's grade (an in-memory LRU, I16)
  const stack = useStackInfo(id);
  const p = genStatusPresentation(d.status);

  if (lowDetail) {
    return <div className="asset-lod" style={{ background: d.avgColor ?? "#3a3a3a" }} />;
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
            <div className="small-name">{modelById(d.model).name}</div>
          )}
        </div>
      ) : (
        <div className="asset-card genimg" title={d.prompt || d.name}>
          {url ? (
            <img className="poster" src={graded ?? url} alt="" draggable={false} loading="lazy" decoding="async" />
          ) : (
            <div className="asset-lod" style={{ background: d.avgColor ?? "#3a3a3a" }} />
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
              void run("media.fullscreen", { nodeId: id }); // FP1-2: the node form — MediaView, siblings on the arrow keys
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

export const GenImageNode = memo(GenImageNodeInner);
