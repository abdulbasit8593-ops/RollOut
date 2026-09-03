/**
 * Fullscreen viewer for images and videos. Images: wheel zooms (toward the
 * cursor, 1–6×), drag pans while zoomed, double-click resets. Exit with
 * Esc, Space, or a click anywhere off the media.
 */
import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useApp } from "../state/appStore";
import { matchesKey } from "../shortcuts/keymap";
import { useVideoSlot } from "./useVideoSlot";

export function FullscreenOverlay() {
  const target = useApp((s) => s.fullscreen);
  // FP1-2: the NODE form (media.fullscreen) is rendered through MediaView in Task 4; the src form is the Library/Studio contract
  const fs = target && "src" in target ? target : null;
  useVideoSlot("canvas.fullscreen", fs?.kind === "video"); // rule 6: the one fullscreen <video>
  const vidRef = useRef<HTMLVideoElement>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      const v = vidRef.current;
      if (e.key === "Escape" || (e.key === " " && fs?.kind === "image" && !e.ctrlKey && !e.metaKey)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        useApp.getState().setFullscreen(null);
        return;
      }
      if (fs?.kind !== "video" || !v) return;
      // the full video transport works here too
      if (matchesKey(e, "editor.restart")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        v.currentTime = 0;
        void v.play();
      } else if (matchesKey(e, "editor.playPause")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        void (v.paused ? v.play() : v.pause());
      } else if (matchesKey(e, "editor.screenshot")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const libId = fs.libraryItemId;
        if (libId)
          void Promise.all([import("../library/LibraryView"), import("../library/libraryStore")]).then(
            ([{ takeScreenshot }, { useLibrary }]) => takeScreenshot(useLibrary.getState().items[libId] ?? null, v),
          );
      } else if (matchesKey(e, "editor.seekBack5s") || matchesKey(e, "editor.seekFwd5s")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        v.currentTime = Math.min(v.duration || 1e9, Math.max(0, v.currentTime + (matchesKey(e, "editor.seekFwd5s") ? 5 : -5)));
      } else if (matchesKey(e, "editor.seekBackFrames") || matchesKey(e, "editor.seekFwdFrames")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const step = 3 / 30;
        v.currentTime = Math.min(v.duration || 1e9, Math.max(0, v.currentTime + (matchesKey(e, "editor.seekFwdFrames") ? step : -step)));
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [target, fs]);

  if (!target) return null;
  const close = () => useApp.getState().setFullscreen(null);
  if (!fs) {
    // the node form — MediaView arrives with Task 4; until then the overlay just names the node and closes
    const node = "nodeId" in target ? target.nodeId : "";
    return (
      <div className="fs-overlay" onPointerDown={(e) => e.target === e.currentTarget && close()}>
        <button className="fs-close" title="Close (Esc)" onClick={close}>
          <X size={16} />
        </button>
        <div className="fs-name ell">{node}</div>
      </div>
    );
  }

  return (
    <div className="fs-overlay" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <button className="fs-close" title="Close (Esc / Space)" onClick={close}>
        <X size={16} />
      </button>
      {fs.name && <div className="fs-name ell">{fs.name}</div>}
      {fs.kind === "image" ? (
        <img
          src={fs.src}
          alt={fs.name ?? ""}
          className="fs-media"
          draggable={false}
          style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, cursor: zoom > 1 ? "grab" : "zoom-in" }}
          onWheel={(e) => {
            const next = Math.min(6, Math.max(1, zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
            setZoom(next);
            if (next === 1) setPan({ x: 0, y: 0 });
          }}
          onDoubleClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
          onPointerDown={(e) => {
            if (zoom <= 1) return;
            drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (d) setPan({ x: d.px + (e.clientX - d.x), y: d.py + (e.clientY - d.y) });
          }}
          onPointerUp={() => (drag.current = null)}
        />
      ) : (
        <video ref={vidRef} src={fs.src} className="fs-media" controls autoPlay loop={fs.loop ?? true} onEnded={fs.onEnded} onError={fs.onError} />
      )}
    </div>
  );
}
