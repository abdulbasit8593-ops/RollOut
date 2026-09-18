/**
 * The global right-click menu: anything opens it via
 * useApp.openCtxMenu({x, y, items}) — cards, the Studio timeline, the
 * Documents editor, tabs. 2026-09-17: the box CLAMPS itself inside the
 * window (a menu opened near the bottom or the right edge used to run off
 * the screen with its last rows unreachable): after mount it measures itself
 * and moves up / left so every row is visible, and a menu taller than the
 * window scrolls. Flyouts do the same, opening to the left when the right
 * side has no room.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import gsap from "gsap";
import { useApp } from "../state/appStore";
import { splitHint } from "./menuHint";

const MARGIN = 8;

/** the top-left that keeps a box of w × h inside the window (pure, tested) */
export function clampToWindow(x: number, y: number, w: number, h: number, winW: number, winH: number, margin = MARGIN): { left: number; top: number } {
  const left = Math.max(margin, Math.min(x, winW - w - margin));
  const top = Math.max(margin, Math.min(y, winH - h - margin));
  return { left, top };
}


function useClamped(open: boolean, x: number, y: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos(clampToWindow(x, y, r.width, r.height, window.innerWidth, window.innerHeight));
  }, [open, x, y]);
  return { ref, pos };
}

function MenuRow({ item, close }: { item: import("../state/appStore").CtxMenuItem; close: () => void }) {
  const [open, setOpen] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const flyRef = useRef<HTMLDivElement>(null);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [flyStyle, setFlyStyle] = useState<React.CSSProperties | null>(null);
  // 2026-09-18: the flyout is a PORTAL fixed at the row's edge — inside the menu it was clipped by the menu's scroll box
  useLayoutEffect(() => {
    if (!open || !rowRef.current || !flyRef.current) return;
    const row = rowRef.current.getBoundingClientRect();
    const fly = flyRef.current.getBoundingClientRect();
    const rightRoom = window.innerWidth - row.right - MARGIN;
    const left = fly.width <= rightRoom ? row.right - 4 : Math.max(MARGIN, row.left - fly.width + 4); // to the right, else to the left of the row
    const top = Math.max(MARGIN, Math.min(row.top - 4, window.innerHeight - fly.height - MARGIN));
    setFlyStyle({ left, top });
  }, [open]);
  const enter = () => {
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
    leaveTimer.current = null;
    setOpen(true);
  };
  const leave = () => {
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
    leaveTimer.current = setTimeout(() => setOpen(false), 140);
  };
  useEffect(() => () => void (leaveTimer.current && clearTimeout(leaveTimer.current)), []);
  const { label, hint } = splitHint(item.label, item.hint);
  if (!item.children) {
    return (
      <button
        className={item.danger ? "danger" : ""}
        onClick={() => {
          close();
          item.run?.();
        }}
      >
        <span className="ctx-label">{label}</span>
        {hint && <kbd className="ctx-hint">{hint}</kbd>}
      </button>
    );
  }
  return (
    <div className="ctx-sub" ref={rowRef} onMouseEnter={enter} onMouseLeave={leave}>
      <button className="ctx-sub-label">
        <span className="ctx-label">{label}</span>
        <span className="ctx-caret">›</span>
      </button>
      {open &&
        createPortal(
          <div className="ctx-menu ctx-flyout" ref={flyRef} style={flyStyle ?? { left: 0, top: 0, visibility: "hidden" }} onMouseEnter={enter} onMouseLeave={leave} onPointerDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
            {item.children.map((child, i) => (
              <MenuRow key={i} item={child} close={close} />
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}

export function ContextMenu() {
  const menu = useApp((s) => s.ctxMenu);
  const close = useApp((s) => s.closeCtxMenu);
  const { ref: boxRef, pos } = useClamped(!!menu, menu?.x ?? 0, menu?.y ?? 0);
  useLayoutEffect(() => {
    if (!menu || !boxRef.current || !pos) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    gsap.fromTo(boxRef.current, { scale: 0.94, opacity: 0, transformOrigin: pos.top < menu.y ? "bottom left" : "top left" }, { scale: 1, opacity: 1, duration: 0.13, ease: "power2.out" });
  }, [menu, pos, boxRef]);
  if (!menu) return null;
  return (
    <div className="ctx-backdrop" onPointerDown={close} onContextMenu={(e) => e.preventDefault()}>
      <div ref={boxRef} className="ctx-menu" style={pos ? { left: pos.left, top: pos.top } : { left: menu.x, top: menu.y, visibility: "hidden" }} onPointerDown={(e) => e.stopPropagation()}>
        {menu.items.map((item, i) => (
          <MenuRow key={i} item={item} close={close} />
        ))}
      </div>
    </div>
  );
}
