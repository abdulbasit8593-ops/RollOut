/**
 * The canvas veil (2026-09-20): a loading screen over the canvas while a
 * canvas opens — from the moment a switch starts until two frames after the
 * new cards are mounted. Opening a populated canvas is one long main-thread
 * task (reading the document, mounting every card, measuring them for the
 * arrows); the user asked for a loading screen rather than a frozen picture
 * ("take Blender for an example"). `useApp.canvasOpening` is set by the
 * controller's openCanvas and cleared by it.
 */
import { useApp } from "../state/appStore";

export function CanvasVeil() {
  const opening = useApp((s) => s.canvasOpening);
  if (!opening) return null;
  return (
    <div className="canvas-veil" role="status" aria-live="polite">
      <div className="canvas-veil-card">
        <div className="canvas-veil-text">Opening {opening}…</div>
        <div className="boot-bar">
          <span className="boot-bar-fill" />
        </div>
      </div>
    </div>
  );
}
