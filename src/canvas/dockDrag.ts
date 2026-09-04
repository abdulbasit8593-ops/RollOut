/**
 * Pointer-based drag from the dock onto the canvas.
 *
 * Why not HTML5 drag-and-drop? Because Tauri's OS file-drop handler
 * (dragDropEnabled) swallows HTML5 drag events inside WebView2 on Windows —
 * and we need that handler to receive real file paths. So dock dragging is
 * done with plain pointer events + a ghost element instead.
 *
 * FP1-5: generic over the dock item — the ghost shows its label and the drop
 * dispatches its command with `pos` added to its params (never a type
 * literal here; the manifest declared the button).
 */
import { dispatch } from "../kernel/commands/bus";
import { getRf } from "./rfInstance";

const CLICK_DISTANCE = 5; // px of movement below which a "drag" is a click

export interface DockDragItem {
  label: string;
  command: string;
  params: Record<string, unknown>;
}

export function startDockDrag(item: DockDragItem, e: React.PointerEvent, onClick: () => void): void {
  const target = e.currentTarget as HTMLElement;
  target.setPointerCapture(e.pointerId);
  const startX = e.clientX;
  const startY = e.clientY;
  let ghost: HTMLDivElement | null = null;

  const ensureGhost = () => {
    if (ghost) return ghost;
    ghost = document.createElement("div");
    ghost.className = "dock-ghost";
    ghost.textContent = `+ ${item.label}`;
    document.body.appendChild(ghost);
    return ghost;
  };

  const onMove = (ev: PointerEvent) => {
    if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < CLICK_DISTANCE) return;
    const g = ensureGhost();
    g.style.left = `${ev.clientX}px`;
    g.style.top = `${ev.clientY}px`;
  };

  const onUp = (ev: PointerEvent) => {
    target.releasePointerCapture(e.pointerId);
    target.removeEventListener("pointermove", onMove);
    target.removeEventListener("pointerup", onUp);
    ghost?.remove();

    const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
    if (dist < CLICK_DISTANCE) {
      onClick(); // treated as a plain click -> add at viewport center
      return;
    }
    // Dropped somewhere: only add if it landed on the canvas pane.
    const el = document.elementFromPoint(ev.clientX, ev.clientY);
    const rf = getRf();
    if (el?.closest(".react-flow") && rf) {
      void dispatch(item.command, { ...item.params, pos: rf.screenToFlowPosition({ x: ev.clientX, y: ev.clientY }) });
    }
  };

  target.addEventListener("pointermove", onMove);
  target.addEventListener("pointerup", onUp);
}
