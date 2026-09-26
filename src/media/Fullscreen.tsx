/**
 * Fullscreen viewer. Two forms share the overlay:
 *   • the NODE form (FP1-2, `media.fullscreen {nodeId}`): MediaView for a
 *     canvas node — trim, speed and (FP1-3) grading apply; Left/Right step
 *     through the batch's siblings (else every displayable node); Esc, a
 *     double-click on the media, a click on the backdrop and the rebindable
 *     toggle key (Shift+F) close it;
 *   • the legacy SRC form: what the Library editor and Studio's sequence
 *     player hand over (`loop` / `onEnded` — their contract). Images: wheel
 *     zooms (toward the cursor, 1–6×), drag pans while zoomed, double-click
 *     resets. Exit with Esc, Space, or a click anywhere off the media.
 */
import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useApp } from "../state/appStore";
import { dispatch } from "../kernel/commands/bus";
import { canvasIndex } from "../state/canvasIndex";
import { useNodeContent } from "../state/useCanvasIndex";
import { isEditableTarget, matchesKey } from "../shortcuts/keymap";
import { displayName } from "../canvas/displayName";
import { useVideoSlot } from "./useVideoSlot";
import { MediaView } from "./MediaView";
import { stepFullscreen } from "./fullscreenNav";
import { libraryAccess } from "../state/libraryAccess";

/** The node form: one canvas node through MediaView, siblings on the arrow keys. */
function NodeFullscreen({ nodeId }: { nodeId: string }) {
  const node = useNodeContent(nodeId); // type + data only: nothing re-renders the viewer while a card is dragged
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const close = () => useApp.getState().setFullscreen(null);

  useEffect(() => {
    if (!node) close(); // deleted (or the canvas switched) while open
  }, [node]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || matchesKey(e, "media.fullscreen")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        close();
        return;
      }
      if (isEditableTarget(e)) return; // the Inspector's inputs stay mounted behind the overlay — their caret keeps the arrows (review M2)
      // PLAIN Left/Right walk the siblings (the frame-step editor.* defaults on the same keys yield here — decision 4);
      // a modified arrow (Ctrl+← = seek 5 s) falls through to the transport below
      if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const next = stepFullscreen(canvasIndex.current().nodes, nodeId, e.key === "ArrowRight" ? 1 : -1);
        if (next) useApp.getState().setFullscreen({ nodeId: next });
        return;
      }
      const v = videoRef.current;
      if (!v) return;
      if (matchesKey(e, "editor.screenshot")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        void dispatch("media.screenshot", { nodeId }, { source: "keyboard" }); // FP3-1: the frame this viewer shows, as a card beside the clip
        return;
      }
      if (matchesKey(e, "editor.playPause")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        void (v.paused ? v.play() : v.pause());
      } else if (matchesKey(e, "editor.restart")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        v.currentTime = 0; // MediaView pulls it back to the trim's In point
        void v.play();
      } else if (matchesKey(e, "editor.seekBack5s") || matchesKey(e, "editor.seekFwd5s")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        v.currentTime = Math.min(v.duration || 1e9, Math.max(0, v.currentTime + (matchesKey(e, "editor.seekFwd5s") ? 5 : -5)));
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [nodeId]);

  if (!node) return null;
  const name = displayName({ id: node.id, type: node.type, data: node.data }, (id) => canvasIndex.current().nodeById.get(id)).text;
  return (
    <div className="fs-overlay" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <button className="fs-close" title="Close (Esc)" onClick={close}>
        <X size={16} />
      </button>
      <div className="fs-name ell">{name}</div>
      <MediaView node={node} surface="canvas.fullscreen" autoPlay controls muted={false} stampDuration videoRef={videoRef} onDoubleClick={close} className="fs-node" />
      <div className="fs-hint">Esc / double-click / click outside to close · ← → siblings</div>
    </div>
  );
}

export function FullscreenOverlay() {
  const target = useApp((s) => s.fullscreen);
  const fs = target && "src" in target ? target : null;
  useVideoSlot("canvas.fullscreen", fs?.kind === "video"); // rule 6: the one fullscreen <video> (the node form's MediaView reports the same surface)
  const vidRef = useRef<HTMLVideoElement>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    if (!fs) return;
    const onKey = (e: KeyboardEvent) => {
      const v = vidRef.current;
      if (e.key === "Escape" || (e.key === " " && fs.kind === "image" && !e.ctrlKey && !e.metaKey)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        useApp.getState().setFullscreen(null);
        return;
      }
      if (fs.kind !== "video" || !v) return;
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
        if (libId) {
          const lib = libraryAccess(); // FP1-6: the Library is a plugin — core reaches it through the seam
          void lib.takeScreenshot(lib.store.getState().items[libId] ?? null, v);
        }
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
  }, [fs]);

  if (!target) return null;
  if (!fs) return <NodeFullscreen nodeId={(target as { nodeId: string }).nodeId} />;
  const close = () => useApp.getState().setFullscreen(null);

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
