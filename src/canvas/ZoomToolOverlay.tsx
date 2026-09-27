/**
 * Figma's zoom tool (Z, 2026-09-16): while the tool is on, a click zooms in
 * ×2 about the point, Alt + click zooms out, and a drag draws a box the view
 * then fits. The overlay sits above the pane and the cards (the tool acts on
 * the whole canvas, cards included) and dispatches `view.zoomAt` /
 * `view.zoomToRect` — commands, so an agent has the same reach (I18). The
 * zoom-out cursor follows the held Alt through the key router
 * (`useHeldModifier`); the click itself reads the event's own altKey.
 */
import { useRef, useState } from "react";
import { run } from "../commands/ui";
import { getRf } from "./rfInstance";
import { useHeldModifier } from "../shortcuts/router";

const DRAG_PX = 4;

export function ZoomToolOverlay() {
  const alt = useHeldModifier("alt"); // the key router's modifier state (it listens; this never does) — cleared on window blur
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  const local = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  return (
    <div
      ref={ref}
      className={`zoom-tool-overlay ${alt ? "out" : "in"}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        start.current = local(e);
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        const p = local(e);
        const w = p.x - start.current.x;
        const h = p.y - start.current.y;
        if (Math.abs(w) < DRAG_PX && Math.abs(h) < DRAG_PX) return;
        setBox({ x: Math.min(p.x, start.current.x), y: Math.min(p.y, start.current.y), w: Math.abs(w), h: Math.abs(h) });
      }}
      onPointerUp={(e) => {
        const s = start.current;
        start.current = null;
        const rf = getRf();
        if (!s || !rf) return setBox(null);
        const r = ref.current!.getBoundingClientRect();
        if (box && box.w >= DRAG_PX && box.h >= DRAG_PX) {
          const a = rf.screenToFlowPosition({ x: r.left + box.x, y: r.top + box.y });
          const b = rf.screenToFlowPosition({ x: r.left + box.x + box.w, y: r.top + box.y + box.h });
          void run("view.zoomToRect", { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y });
        } else {
          const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
          void run("view.zoomAt", { x: p.x, y: p.y, factor: e.altKey ? 0.5 : 2 });
        }
        setBox(null);
      }}
      onPointerCancel={() => {
        start.current = null;
        setBox(null);
      }}
    >
      {box && <div className="zoom-tool-box" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />}
    </div>
  );
}
