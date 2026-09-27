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
 * Both forms are the key router's blocking "fullscreen" MODAL: their keys
 * (fullscreenBindings) run, every other key goes nowhere — nothing under the
 * viewer (the canvas, the Inspector's fields) acts while it is up, and a
 * dialog opened over it owns its keys.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { X } from "lucide-react";
import { useApp } from "../state/appStore";
import { canvasIndex } from "../state/canvasIndex";
import { useNodeContent } from "../state/useCanvasIndex";
import { useModal } from "../shortcuts/useSurface";
import type { Binding, KeyResult } from "../kernel/registry/surfaces";
import { displayName } from "../canvas/displayName";
import { useVideoSlot } from "./useVideoSlot";
import { MediaView } from "./MediaView";
import { stepFullscreen } from "./fullscreenNav";
import { libraryAccess } from "../state/libraryAccess";

const plainArrow = (key: string) => ({ test: (k: { key: string; ctrl: boolean; shift: boolean; alt: boolean }) => k.key === key && !k.ctrl && !k.shift && !k.alt, display: key === "ArrowLeft" ? "←" : "→" });
const FRAME_STEP = 3 / 30;

/** the video transport both forms share (the rebindable editor.* keys); null while there is no video (the key goes nowhere — the viewer blocks) */
function transportBindings(videoRef: RefObject<HTMLVideoElement | null>, restartAt: () => number, frames: boolean): Binding[] {
  const on = (label: string, fn: (v: HTMLVideoElement) => void) => (): KeyResult => {
    const v = videoRef.current;
    return v ? { local: label, run: () => fn(v) } : null;
  };
  const seek = (v: HTMLVideoElement, d: number) => (v.currentTime = Math.min(v.duration || 1e9, Math.max(0, v.currentTime + d)));
  const rows: Binding[] = [
    { id: "fs.restart", label: "Video · restart", match: { action: "editor.restart" }, repeat: "ignore", run: on("restart", (v) => ((v.currentTime = restartAt()), void v.play())) },
    { id: "fs.playPause", label: "Video · play / pause", match: { action: "editor.playPause" }, repeat: "ignore", run: on("play / pause", (v) => void (v.paused ? v.play() : v.pause())) },
    { id: "fs.back5s", label: "Video · back 5 seconds", match: { action: "editor.seekBack5s" }, repeat: "allow", run: on("back 5 s", (v) => seek(v, -5)) },
    { id: "fs.fwd5s", label: "Video · forward 5 seconds", match: { action: "editor.seekFwd5s" }, repeat: "allow", run: on("forward 5 s", (v) => seek(v, 5)) },
  ];
  if (frames) {
    rows.push(
      { id: "fs.backFrames", label: "Video · back 3 frames", match: { action: "editor.seekBackFrames" }, repeat: "allow", run: on("back 3 frames", (v) => seek(v, -FRAME_STEP)) },
      { id: "fs.fwdFrames", label: "Video · forward 3 frames", match: { action: "editor.seekFwdFrames" }, repeat: "allow", run: on("forward 3 frames", (v) => seek(v, FRAME_STEP)) },
    );
  }
  return rows;
}

/**
 * The node form's key table: Escape (even from a field under the viewer) and
 * the fullscreen toggle close it; PLAIN ← / → walk the siblings (the frame-step
 * editor.* defaults on the same keys yield here); Shift+S is the screenshot of
 * this frame; the rest is the video transport.
 */
export function nodeFullscreenBindings(nodeId: string, videoRef: RefObject<HTMLVideoElement | null>, close: () => void): Binding[] {
  const step = (dir: 1 | -1) => (): KeyResult => {
    const next = stepFullscreen(canvasIndex.current().nodes, nodeId, dir);
    return { local: dir === 1 ? "next sibling" : "previous sibling", run: () => next && useApp.getState().setFullscreen({ nodeId: next }) };
  };
  return [
    { id: "fs.close", label: "Close the viewer", match: { combo: "Escape" }, repeat: "ignore", inEditable: true, run: () => ({ local: "close fullscreen", run: close }) },
    { id: "fs.toggle", label: "Close the viewer", match: { action: "media.fullscreen" }, repeat: "ignore", inEditable: true, run: () => ({ local: "close fullscreen", run: close }) },
    { id: "fs.prev", label: "Previous card", match: plainArrow("ArrowLeft"), repeat: "allow", run: step(-1) },
    { id: "fs.next", label: "Next card", match: plainArrow("ArrowRight"), repeat: "allow", run: step(1) },
    // FP3-1: the frame this viewer shows, as a card beside the clip
    { id: "fs.screenshot", label: "Screenshot this frame", match: { action: "editor.screenshot" }, repeat: "ignore", run: () => (videoRef.current ? { command: "media.screenshot", params: { nodeId } } : null) },
    ...transportBindings(videoRef, () => 0, false), // restart: 0 — MediaView pulls it back to the trim's In point
  ];
}

/** The node form: one canvas node through MediaView, siblings on the arrow keys. */
function NodeFullscreen({ nodeId }: { nodeId: string }) {
  const node = useNodeContent(nodeId); // type + data only: nothing re-renders the viewer while a card is dragged
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const close = () => useApp.getState().setFullscreen(null);

  useEffect(() => {
    if (!node) close(); // deleted (or the canvas switched) while open
  }, [node]);

  useModal({ id: "fullscreen", block: true, bindings: nodeFullscreenBindings(nodeId, videoRef, close) });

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

type SrcTarget = { kind: "video" | "image"; libraryItemId?: string };

/** the legacy src form's key table: Escape (and Space on an image) close it; a video gets the whole transport, frame steps and the Library screenshot included */
export function srcFullscreenBindings(fs: SrcTarget, videoRef: RefObject<HTMLVideoElement | null>): Binding[] {
  const close = () => useApp.getState().setFullscreen(null);
  const rows: Binding[] = [
    { id: "fs.close", label: "Close the viewer", match: { combo: "Escape" }, repeat: "ignore", inEditable: true, run: () => ({ local: "close fullscreen", run: close }) },
    { id: "fs.closeImage", label: "Close the image", match: { combo: "Space" }, repeat: "ignore", run: () => (fs.kind === "image" ? { local: "close fullscreen", run: close } : null) },
  ];
  if (fs.kind !== "video") return rows;
  return [
    ...rows,
    ...transportBindings(videoRef, () => 0, true),
    {
      id: "fs.screenshot",
      label: "Screenshot this frame",
      match: { action: "editor.screenshot" },
      repeat: "ignore",
      run: () => {
        const v = videoRef.current;
        const libId = fs.libraryItemId;
        if (!v || !libId) return null;
        return {
          local: "library screenshot",
          run: () => {
            const lib = libraryAccess(); // FP1-6: the Library is a plugin — core reaches it through the seam
            void lib.takeScreenshot(lib.store.getState().items[libId] ?? null, v);
          },
        };
      },
    },
  ];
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
  }, [fs]);
  useModal(fs ? { id: "fullscreen", block: true, bindings: srcFullscreenBindings(fs, vidRef) } : null);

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
