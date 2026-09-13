/**
 * A pointer-event drag with a ghost label (2026-09-13). HTML5 drag-and-drop
 * is BANNED app-wide: Tauri's OS file-drop handler (`dragDropEnabled`)
 * swallows every HTML5 drag event inside WebView2 on Windows, and the app
 * needs that handler for real file paths (platform.ts). So, like the dock's
 * buttons and the sequence rows, a Studio drag is pointer capture + a 5 px
 * click threshold + a ghost following the cursor + a hit-test on release.
 * The caller decides what a position means (`onMove` / `onDrop`); a click
 * that never crossed the threshold is reported as `onClick`; after a real
 * drag the browser's trailing `click` is swallowed once so the source's
 * click handler does not fire on top of the drop.
 */
import type { PointerEvent as ReactPointerEvent } from "react";

const CLICK_DISTANCE = 5;

export interface PointerDragArgs {
  label: string;
  /** a picture for the ghost (a card's poster) — the label goes under it */
  image?: string | null;
  /** every move past the threshold */
  onMove?: (e: PointerEvent) => void;
  /** release after a real drag */
  onDrop: (e: PointerEvent) => void;
  /** interrupted (pointercancel) or released without a drag */
  onEnd?: () => void;
  /** released without crossing the threshold */
  onClick?: (e: PointerEvent) => void;
}

export function startPointerDrag(ev: ReactPointerEvent, args: PointerDragArgs): void {
  if (ev.button !== 0) return;
  const start = { x: ev.clientX, y: ev.clientY };
  const target = ev.currentTarget as HTMLElement;
  try {
    target.setPointerCapture(ev.pointerId);
  } catch {
    /* a synthetic event — fine */
  }
  let ghost: HTMLDivElement | null = null;
  let dragging = false;
  const move = (e: PointerEvent): void => {
    if (!dragging && Math.hypot(e.clientX - start.x, e.clientY - start.y) < CLICK_DISTANCE) return;
    dragging = true;
    if (!ghost) {
      ghost = document.createElement("div");
      ghost.className = args.image ? "row-ghost with-image" : "row-ghost"; // pointer-events: none — it never blocks the hit-test
      if (args.image) {
        const img = document.createElement("img");
        img.src = args.image;
        img.alt = "";
        ghost.appendChild(img);
        const cap = document.createElement("span");
        cap.textContent = args.label;
        ghost.appendChild(cap);
      } else ghost.textContent = args.label;
      document.body.appendChild(ghost);
      document.body.classList.add("pointer-dragging");
    }
    ghost.style.left = `${e.clientX + 10}px`;
    ghost.style.top = `${e.clientY + 8}px`;
    args.onMove?.(e);
  };
  const finish = (e: PointerEvent, drop: boolean): void => {
    try {
      target.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    ghost?.remove();
    ghost = null;
    document.body.classList.remove("pointer-dragging");
    if (!dragging) {
      args.onEnd?.();
      if (drop) args.onClick?.(e);
      return;
    }
    // the browser fires a click after pointerup on the same element — swallow that ONE click
    const swallow = (c: MouseEvent) => {
      c.stopPropagation();
      c.preventDefault();
    };
    window.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 300);
    if (drop) args.onDrop(e);
    else args.onEnd?.();
  };
  const up = (e: PointerEvent): void => finish(e, true);
  const cancel = (e: PointerEvent): void => finish(e, false);
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
}
