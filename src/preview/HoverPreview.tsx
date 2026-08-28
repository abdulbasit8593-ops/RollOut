/**
 * The ONE hover preview in the whole app. Asset cards only report "the mouse
 * is on me"; this component waits 300ms, then shows a floating card near the
 * cursor playing the real file muted (videos) or the full image. Leaving the
 * node, starting a pan/drag, or opening the player hides it — and unmounting
 * the <video> releases the decoder immediately.
 */
import { useEffect, useState } from "react";
import { useApp, type HoverTarget } from "../state/appStore";
import { useCanvas } from "../state/canvasStore";
import { formatDuration } from "../utils/format";
import { useDisplayable } from "./displayable";

const SHOW_DELAY_MS = 300;
const CARD_W = 300;
const CARD_MAX_H = 430;

export function HoverPreview() {
  const hover = useApp((s) => s.hover);
  const interacting = useApp((s) => s.interacting);
  const [visible, setVisible] = useState<HoverTarget | null>(null);

  // Debounce: only show after the cursor has rested on a card briefly.
  useEffect(() => {
    if (!hover || interacting) {
      setVisible(null);
      return;
    }
    const t = setTimeout(() => setVisible(hover), SHOW_DELAY_MS);
    return () => clearTimeout(t);
  }, [hover, interacting]);

  const node = useCanvas((s) => (visible ? s.nodes.find((n) => n.id === visible.nodeId) : undefined));
  const item = useDisplayable(node);
  if (!visible || !node || !item || !item.src) return null;

  // Keep the card on screen.
  const x = Math.min(visible.x + 18, window.innerWidth - CARD_W - 12);
  const y = Math.min(visible.y + 18, window.innerHeight - CARD_MAX_H - 12);

  return (
    <div className="hover-preview" style={{ left: Math.max(8, x), top: Math.max(8, y) }}>
      {item.kind === "video" ? (
        <video key={node.id} src={item.src} muted autoPlay loop playsInline />
      ) : (
        <img key={node.id} src={item.src} alt="" />
      )}
      <div className="meta">
        <span className="n">{item.name}</span>
        {item.kind === "video" && <span>{formatDuration(item.durationSec)}</span>}
      </div>
    </div>
  );
}
