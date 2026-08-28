/**
 * A tiny global right-click menu (used on collapsed piles: Expand / Delete
 * unselected). Anything can open it via useApp.openCtxMenu({x, y, items}).
 */
import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { useApp } from "../state/appStore";

function MenuRow({ item, close }: { item: import("../state/appStore").CtxMenuItem; close: () => void }) {
  const [open, setOpen] = useState(false);
  if (!item.children) {
    return (
      <button
        className={item.danger ? "danger" : ""}
        onClick={() => {
          close();
          item.run?.();
        }}
      >
        {item.label}
      </button>
    );
  }
  return (
    <div className="ctx-sub" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button className="ctx-sub-label">
        {item.label}
        <span className="ctx-caret">›</span>
      </button>
      {open && (
        <div className="ctx-menu ctx-flyout">
          {item.children.map((child, i) => (
            <MenuRow key={i} item={child} close={close} />
          ))}
        </div>
      )}
    </div>
  );
}

export function ContextMenu() {
  const menu = useApp((s) => s.ctxMenu);
  const close = useApp((s) => s.closeCtxMenu);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu || !boxRef.current) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    gsap.fromTo(
      boxRef.current,
      { scale: 0.94, opacity: 0, transformOrigin: "top left" },
      { scale: 1, opacity: 1, duration: 0.13, ease: "power2.out" },
    );
  }, [menu]);
  if (!menu) return null;
  return (
    <div className="ctx-backdrop" onPointerDown={close} onContextMenu={(e) => e.preventDefault()}>
      <div
        ref={boxRef}
        className="ctx-menu"
        style={{ left: menu.x, top: menu.y }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {menu.items.map((item, i) => (
          <MenuRow key={i} item={item} close={close} />
        ))}
      </div>
    </div>
  );
}
