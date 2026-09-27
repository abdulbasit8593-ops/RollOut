/**
 * The card popover (the node standard, S3 part 2): the ONE way a card shows
 * floating chrome — a model picker, an aspect or duration menu, an @ mention
 * list — without growing its box. A live body opens it with
 * `popover.open(anchorEl, render)`; it renders through a PORTAL into
 * `.canvas-stage-main`, positioned under the anchor from its DOMRect, so the
 * card's `contain: strict` box never clips it.
 *
 * At most one popover is open app-wide. It closes:
 * - when a gesture starts (a pan, a zoom, a drag — `useApp.interacting` turns on);
 * - on a press outside it and outside its anchor (one capture listener on the
 *   document, installed only while it is open — never per card);
 * - when its card unmounts or its body calls `close()`.
 * While it is open, the card stays live (nodeLive's `popover` trigger).
 */
import { useCallback, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useApp } from "../../state/appStore";
import { nodeLive } from "./nodeLive";
import type { NodePopoverApi } from "./types";

export interface PopoverState {
  nodeId: string;
  anchor: HTMLElement;
  host: HTMLElement;
  /** top-left in the host's coordinates */
  left: number;
  top: number;
  render: (close: () => void) => ReactNode;
}

/** the popover's gap under its anchor, CSS px */
export const POPOVER_GAP = 4;

let state: PopoverState | null = null;
const listeners = new Set<() => void>();
let teardown: (() => void) | null = null;

function emit(): void {
  for (const cb of [...listeners]) cb();
}

/** Where the popover sits: under the anchor, clamped inside the host (pure). */
export function popoverPlacement(anchor: { left: number; bottom: number }, host: { left: number; top: number; width: number }): { left: number; top: number } {
  const left = Math.max(0, Math.min(anchor.left - host.left, Math.max(0, host.width - 8)));
  return { left: Math.round(left), top: Math.round(anchor.bottom - host.top + POPOVER_GAP) };
}

export function closeNodePopover(nodeId?: string): void {
  if (!state || (nodeId !== undefined && state.nodeId !== nodeId)) return;
  const id = state.nodeId;
  state = null;
  teardown?.();
  teardown = null;
  nodeLive().update(id, { popover: false });
  emit();
}

export function openNodePopover(nodeId: string, anchor: HTMLElement, render: (close: () => void) => ReactNode): void {
  const host = (anchor.closest(".canvas-stage-main") as HTMLElement | null) ?? (document.querySelector(".canvas-stage-main") as HTMLElement | null);
  if (!host) return;
  closeNodePopover();
  const a = anchor.getBoundingClientRect();
  const h = host.getBoundingClientRect();
  const at = popoverPlacement({ left: a.left, bottom: a.bottom }, { left: h.left, top: h.top, width: h.width });
  state = { nodeId, anchor, host, left: at.left, top: at.top, render };
  nodeLive().update(nodeId, { popover: true });
  // an outside press closes it (capture: before React Flow turns the press into a pane click or a drag)
  const onDown = (e: PointerEvent) => {
    const t = e.target as Node | null;
    const pop = host.querySelector(".ns-popover");
    if (t && (anchor.contains(t) || pop?.contains(t))) return;
    closeNodePopover(nodeId);
  };
  document.addEventListener("pointerdown", onDown, true);
  // a gesture (pan / zoom / drag) closes it: the anchor is about to move
  const offGesture = useApp.subscribe((s, prev) => {
    if (s.interacting && !prev.interacting) closeNodePopover(nodeId);
  });
  teardown = () => {
    document.removeEventListener("pointerdown", onDown, true);
    offGesture();
  };
  emit();
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};

/** The popover door a live body receives (stable per node). */
export function useNodePopover(nodeId: string): NodePopoverApi {
  const isOpen = useSyncExternalStore(
    subscribe,
    () => state?.nodeId === nodeId,
    () => false,
  );
  const open = useCallback((anchor: HTMLElement, render: (close: () => void) => ReactNode) => openNodePopover(nodeId, anchor, render), [nodeId]);
  const close = useCallback(() => closeNodePopover(nodeId), [nodeId]);
  return useMemo(() => ({ open, close, isOpen }), [open, close, isOpen]);
}

/** The shell mounts this for its card: the portal while THIS card's popover is open; it closes the popover when the card unmounts. */
export function NodePopoverPortal({ nodeId }: { nodeId: string }) {
  const mine = useCallback(() => (state?.nodeId === nodeId ? state : null), [nodeId]);
  const s = useSyncExternalStore(subscribe, mine, () => null);
  useEffect(() => () => closeNodePopover(nodeId), [nodeId]);
  if (!s) return null;
  return createPortal(
    <div className="ns-popover nodrag nowheel" style={{ left: s.left, top: s.top }}>
      {s.render(() => closeNodePopover(nodeId))}
    </div>,
    s.host,
  );
}
