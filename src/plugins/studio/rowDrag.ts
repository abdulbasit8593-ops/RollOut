/**
 * Pointer-ghost row reorder (Phase 9, L8). HTML5 drag-and-drop is BANNED
 * app-wide (Tauri's dragDropEnabled swallows it on Windows — platform.ts), so
 * this mirrors the dock's pattern: pointer capture, a 5 px click threshold, a
 * ghost label following the cursor, a `drop-target` highlight on the row
 * under it, and an elementFromPoint hit-test on pointerup. `pointercancel`
 * (touch/pen interruptions) cleans up without dropping (review round, A6).
 * The DROP dispatches a command (studio.moveClip) — this file only figures
 * out from → to.
 */
import type { PointerEvent as ReactPointerEvent } from "react";

const CLICK_DISTANCE = 5;

export function startRowDrag(ev: ReactPointerEvent, args: { from: number; label: string; rowSelector: string; onDrop: (from: number, to: number) => void }): void {
  const start = { x: ev.clientX, y: ev.clientY };
  const target = ev.currentTarget as HTMLElement;
  target.setPointerCapture(ev.pointerId);
  let ghost: HTMLDivElement | null = null;
  let dragging = false;
  let lastRow: Element | null = null;
  const setRow = (row: Element | null): void => {
    if (row === lastRow) return;
    lastRow?.classList.remove("drop-target");
    lastRow = row;
    lastRow?.classList.add("drop-target");
  };
  const move = (e: PointerEvent): void => {
    if (!dragging && Math.hypot(e.clientX - start.x, e.clientY - start.y) < CLICK_DISTANCE) return;
    dragging = true;
    if (!ghost) {
      ghost = document.createElement("div");
      ghost.className = "row-ghost"; // pointer-events: none in CSS — it never blocks the hit-test
      ghost.textContent = args.label;
      document.body.appendChild(ghost);
    }
    ghost.style.left = `${e.clientX + 10}px`;
    ghost.style.top = `${e.clientY + 8}px`;
    setRow(document.elementFromPoint(e.clientX, e.clientY)?.closest(args.rowSelector) ?? null);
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
    const was = dragging;
    ghost?.remove();
    ghost = null;
    const row = lastRow;
    setRow(null);
    if (!was || !drop) return;
    const idx = row?.getAttribute("data-index");
    const to = idx == null ? null : Number(idx);
    if (to !== null && Number.isInteger(to) && to !== args.from) args.onDrop(args.from, to);
  };
  const up = (e: PointerEvent): void => finish(e, true);
  const cancel = (e: PointerEvent): void => finish(e, false);
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
}
