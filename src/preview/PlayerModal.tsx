/**
 * The ONE real player in the app (double-click a card to open it).
 * ← / → step through ready assets AND generated images in spatial order —
 * left-to-right, top-to-bottom — which makes triaging fast. Esc closes.
 * While open, it owns the keyboard (useShortcuts backs off).
 */
import { useEffect, useMemo } from "react";
import { Copy, X } from "lucide-react";
import type { Node } from "@xyflow/react";
import { useApp } from "../state/appStore";
import { useCanvas } from "../state/canvasStore";
import { formatDuration } from "../utils/format";
import { isDisplayable, useDisplayable } from "./displayable";

/** Ready cards sorted roughly by rows (top-to-bottom), then x. */
function spatialOrder(nodes: Node[]): Node[] {
  return nodes.filter(isDisplayable).sort((a, b) => {
    const rowA = Math.round(a.position.y / 80);
    const rowB = Math.round(b.position.y / 80);
    return rowA === rowB ? a.position.x - b.position.x : rowA - rowB;
  });
}

export function PlayerModal() {
  const playerNodeId = useApp((s) => s.playerNodeId);
  const openPlayer = useApp((s) => s.openPlayer);
  const toast = useApp((s) => s.toast);
  const nodes = useCanvas((s) => s.nodes);

  const ordered = useMemo(() => spatialOrder(nodes), [nodes]);
  const node = ordered.find((n) => n.id === playerNodeId);
  const item = useDisplayable(node);

  useEffect(() => {
    if (!playerNodeId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") openPlayer(null);
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        const at = ordered.findIndex((n) => n.id === playerNodeId);
        if (at === -1) return;
        const dir = e.key === "ArrowRight" ? 1 : -1;
        const next = ordered[(at + dir + ordered.length) % ordered.length];
        openPlayer(next.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [playerNodeId, ordered, openPlayer]);

  if (!node || !item || !item.src) return null;

  return (
    <div className="modal-backdrop" onClick={() => openPlayer(null)}>
      <div className="player" onClick={(e) => e.stopPropagation()}>
        <div className="stage">
          {item.kind === "video" ? (
            <video key={node.id} src={item.src} controls autoPlay playsInline />
          ) : (
            <img key={node.id} src={item.src} alt={item.name} />
          )}
        </div>
        <div className="bar">
          <span className="fname" title={item.name}>{item.name}</span>
          <span className="dims">
            {item.width ? `${item.width}×${item.height}` : ""}
            {item.kind === "video" ? ` · ${formatDuration(item.durationSec)}` : ""}
            {" · "}
            {node.type === "genImage" ? "generated" : item.kind}
          </span>
          <span className="grow" />
          {item.path && (
            <button
              className="path-btn"
              title={item.path}
              onClick={() => {
                void navigator.clipboard.writeText(item.path!);
                toast("Path copied");
              }}
            >
              <Copy size={13} /> Copy path
            </button>
          )}
          <button className="icon-btn" title="Close (Esc)" onClick={() => openPlayer(null)}>
            <X size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}
