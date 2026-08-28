/**
 * The media previewer: double-click any frame image or assigned b-roll to
 * open it big. Images zoom (wheel / buttons, drag to pan, double-click
 * resets); videos just play. Minimal on purpose — more tools later.
 */
import { useEffect, useRef, useState } from "react";
import { Minus, Plus, RotateCcw, X } from "lucide-react";
import { useDocs } from "./docsStore";

export function MediaPreview() {
  const p = useDocs((s) => s.preview);
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  }, [p?.src]);

  useEffect(() => {
    if (!p) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        useDocs.getState().closePreview();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [p]);

  if (!p) return null;
  const close = () => useDocs.getState().closePreview();
  const zoom = (factor: number) => setScale((s) => Math.min(8, Math.max(0.4, s * factor)));

  return (
    <div className="mp-overlay" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="mp-top">
        <span className="ell">{p.name}</span>
        {p.kind === "image" && (
          <>
            <button className="icon-btn" title="Zoom out" onClick={() => zoom(1 / 1.25)}>
              <Minus size={13} />
            </button>
            <span className="mp-zoom">{Math.round(scale * 100)}%</span>
            <button className="icon-btn" title="Zoom in" onClick={() => zoom(1.25)}>
              <Plus size={13} />
            </button>
            <button className="icon-btn" title="Reset" onClick={() => (setScale(1), setPan({ x: 0, y: 0 }))}>
              <RotateCcw size={13} />
            </button>
          </>
        )}
        <button className="icon-btn" title="Close (Esc)" onClick={close}>
          <X size={14} />
        </button>
      </div>
      <div
        className="mp-stage"
        onWheel={(e) => {
          if (p.kind !== "image") return;
          e.preventDefault();
          zoom(e.deltaY < 0 ? 1.12 : 1 / 1.12);
        }}
        onPointerDown={(e) => {
          if (p.kind !== "image" || e.target === e.currentTarget) return;
          drag.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (drag.current) setPan({ x: e.clientX - drag.current.x, y: e.clientY - drag.current.y });
        }}
        onPointerUp={() => (drag.current = null)}
        onDoubleClick={() => p.kind === "image" && (setScale(1), setPan({ x: 0, y: 0 }))}
      >
        {p.kind === "image" ? (
          <img
            src={p.src}
            alt={p.name}
            draggable={false}
            style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})` }}
          />
        ) : (
          <video src={p.src} controls autoPlay loop playsInline />
        )}
      </div>
    </div>
  );
}
