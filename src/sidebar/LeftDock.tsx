/**
 * The left dock (FP1-4, spec 3.4, ref-05): a narrow icon strip + ONE open
 * panel, both from the `sidebarPanels` registry — never a literal panel in
 * the shell. Which panel is open (or none = collapsed) and the panel's width
 * live in appStore and persist per user. Every click is a command
 * (`sidebar.toggle` / `sidebar.setPanel`, I18); Ctrl+B collapses / expands,
 * and so does clicking the open panel's strip icon again (FP3-3: the head
 * lost its collapse icon).
 * Strip glyphs come from the host's one resolver (FP2-1b): filled when open.
 */
import { useRef, useSyncExternalStore, type ComponentType } from "react";
import { listSidebarPanels, subscribeUi } from "../kernel/registry/ui";
import { clampSidebarW, useApp } from "../state/appStore";
import { run } from "../commands/ui";
import { resolveIcon } from "./icons";

const asComponent = (c: unknown): ComponentType | null => (typeof c === "function" ? (c as ComponentType) : null);

export function LeftDock() {
  const panels = useSyncExternalStore(subscribeUi, listSidebarPanels, listSidebarPanels);
  const active = useApp((s) => s.sidebarPanel);
  const width = clampSidebarW(useApp((s) => s.sidebarW)); // a width stored on a larger window is clamped at render, like the Inspector's
  const drag = useRef<{ x: number; w: number } | null>(null);
  const panel = active ? (panels.find((p) => p.id === active) ?? null) : null;
  const Comp = panel ? asComponent(panel.component) : null;
  return (
    <div className="left-dock">
      <div className="dock-strip" role="tablist" aria-label="Sidebar panels">
        {panels.map((p) => {
          const Icon = resolveIcon(p.icon);
          const on = p.id === active;
          return (
            <button key={p.id} role="tab" aria-selected={on} className={`rail-btn ico-btn${on ? " on" : ""}`} title={`${p.title}${on ? " — click to collapse (Ctrl+B)" : ""}`} onClick={() => void run("sidebar.toggle", { id: p.id })}>
              <Icon size={16} weight={on ? "fill" : "regular"} />
            </button>
          );
        })}
      </div>
      {panel && Comp && (
        <aside className="dock-panel" style={{ width }} data-panel={panel.id}>
          <div className="dock-panel-head">
            {/* FP3-3: no collapse icon — the strip icon (click it again) and Ctrl+B collapse; a panel may hide this head and draw its own (the Library does, through data-panel) */}
            <span className="dock-panel-title">{panel.title}</span>
          </div>
          <div className="dock-panel-body">
            <Comp />
          </div>
          <div
            className="panel-resize"
            title="Drag to resize"
            onPointerDown={(e) => {
              e.preventDefault();
              drag.current = { x: e.clientX, w: width };
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (d) useApp.getState().setSidebarW(d.w + (e.clientX - d.x));
            }}
            onPointerUp={(e) => {
              drag.current = null;
              (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
            }}
          />
        </aside>
      )}
    </div>
  );
}
