/**
 * The one edge component for every connection. It reads FlowEdgeData:
 *   tone       normal / accent (picked results, blue) / dim (unselected, grey)
 *   deletable  user-made edges get the mid-point ✕ (auto result edges don't)
 *   countLabel when a pile is collapsed, its one visible edge shows "× N"
 */
import { BaseEdge, EdgeLabelRenderer, getBezierPath, getStraightPath, type EdgeProps } from "@xyflow/react";
import { X } from "lucide-react";
import type { FlowEdgeData } from "../../types";
import { canvasIndex } from "../../state/canvasIndex";
import { useEdgeFacts } from "../../state/useCanvasIndex";
import { run } from "../../commands/ui";
import { cssToken } from "../../theme/cssToken";
import { useThemeVersion } from "../../theme/useThemeVersion";

/** Edge colours come from the theme tokens (Phase 7): an SVG stroke cannot say var(--x), so cssToken reads :root. */
const toneStroke = (tone: string): string => (tone === "accent" ? cssToken("--accent") : tone === "dim" ? cssToken("--edge-dim") : cssToken("--edge"));

export function FlowEdge(props: EdgeProps) {
  const { id, source, target, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected } = props;
  useThemeVersion(); // repaint when a theme is applied
  const data = (props.data ?? {}) as FlowEdgeData;
  const tone = data.tone ?? "normal";

  // Clicking a node highlights every connection touching it (the graph index's edge facts, rebuild step C2a:
  // this edge re-renders only when one of ITS two cards is selected or deselected).
  const { neighborSelected } = useEdgeFacts(id);

  // Notes float: a straight line from the text card's border to the target's
  // border, wherever the two sit — no S-bends from fixed handle positions.
  const floating = (() => {
    const byId = canvasIndex.current().nodeById; // current after every store write (a drag frame swaps the moved entries)
    const a = byId.get(source);
    const b = byId.get(target);
    if (!a || !b) return null;
    const rect = (n: typeof a) => ({
      x: n.position.x,
      y: n.position.y,
      w: n.measured?.width ?? (typeof n.width === "number" ? n.width : 220),
      h: n.measured?.height ?? (typeof n.height === "number" ? n.height : 90),
    });
    const ra = rect(a);
    const rb = rect(b);
    const ca = { x: ra.x + ra.w / 2, y: ra.y + ra.h / 2 };
    const cb = { x: rb.x + rb.w / 2, y: rb.y + rb.h / 2 };
    const clip = (r: { x: number; y: number; w: number; h: number }, from: { x: number; y: number }, to: { x: number; y: number }) => {
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      let t = 1;
      if (dx !== 0) {
        const tx = (dx > 0 ? r.x + r.w - from.x : r.x - from.x) / dx;
        if (tx > 0) t = Math.min(t, tx);
      }
      if (dy !== 0) {
        const ty = (dy > 0 ? r.y + r.h - from.y : r.y - from.y) / dy;
        if (ty > 0) t = Math.min(t, ty);
      }
      return { x: from.x + dx * t, y: from.y + dy * t };
    };
    const p1 = clip(ra, ca, cb);
    const p2 = clip(rb, cb, ca);
    if (data.kind === "note") return getStraightPath({ sourceX: p1.x, sourceY: p1.y, targetX: p2.x, targetY: p2.y });
    // flow/ref/result: a bezier between the facing borders — immune to any
    // handle-coordinate resolution failure (the arrows-vanishing bug)
    return getBezierPath({
      sourceX: p1.x,
      sourceY: p1.y,
      targetX: p2.x,
      targetY: p2.y,
      sourcePosition: p2.x >= p1.x ? sourcePosition : targetPosition,
      targetPosition: p2.x >= p1.x ? targetPosition : sourcePosition,
    });
  })();

  const [path, labelX, labelY] = floating ?? getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
  });

  const lit = selected || neighborSelected;
  const isNote = data.kind === "note";
  const stroke = isNote ? cssToken("--note") : lit ? (tone === "dim" ? cssToken("--edge-dim-lit") : cssToken("--accent-lit")) : toneStroke(tone);
  const width = (tone === "accent" ? 3 : 2.4) + (lit ? 0.6 : 0);
  const slotLabel = data.slot === "first" ? "First frame" : data.slot === "last" ? "Last frame" : null;
  const showX = Boolean(data.deletable) && !data.countLabel && (!slotLabel || selected);
  const xOffsetY = slotLabel ? 19 : 0; // sit below the tag when both show

  const removeEdge = () => void run("canvas.deleteEdge", { edgeId: id });

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        style={{
          stroke,
          strokeWidth: isNote ? 1.4 : width,
          strokeDasharray: isNote ? "5 4" : undefined,
          opacity: tone === "dim" && !lit ? 0.8 : 1,
        }}
      />
      {(data.countLabel ?? 0) > 1 && (
        <EdgeLabelRenderer>
          <div
            className={`edge-count ${tone === "dim" ? "dim" : ""}`}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            × {data.countLabel}
          </div>
        </EdgeLabelRenderer>
      )}
      {slotLabel && (
        <EdgeLabelRenderer>
          <div
            className={`edge-tag ${tone === "dim" ? "dim" : ""}`}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            {slotLabel}
          </div>
        </EdgeLabelRenderer>
      )}
      {showX && (
        <EdgeLabelRenderer>
          <button
            className="edge-x nodrag nopan"
            title="Remove this connection"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY + xOffsetY}px)` }}
            onClick={(e) => {
              e.stopPropagation();
              removeEdge();
            }}
          >
            <X size={11} />
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
