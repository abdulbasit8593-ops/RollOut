/**
 * The canvas tools rail — a slim vertical strip of icon tools on the right
 * edge. Its first tool is the Library: click to open the full embedded
 * library (search, filters, editors, everything), click again to collapse.
 * The panel is resizable and remembers its width. Double-clicking a library
 * item drops it onto the canvas at true dimensions; right-click offers the
 * frame/ingredient assignments for the selected video generators.
 */
import { useRef } from "react";
import { LibraryBig, PanelRight, SquareTerminal } from "lucide-react";
import { useApp } from "../state/appStore";
import { useTerminal } from "../plugins/terminal/store";
import { LibraryView } from "../library/LibraryView";
import { hasCommand, run } from "../commands/ui";

/** The slim tools strip — a REAL flex column at its host view's right edge,
 *  part of the layout skeleton (nothing floats, nothing overlaps). */
export function ToolsRail({ host }: { host: "canvas" | "docs" }) {
  const open = useApp((s) => s.libOpen[host]);
  const inspectorOpen = useApp((s) => s.inspectorOpen);
  const termOpen = useTerminal((s) => s.open);
  const unseen = useTerminal((s) => s.unseenErrors);
  return (
    <div className="tools-rail">
      {host === "canvas" && (
        <button className={`rail-btn ${inspectorOpen ? "on" : ""}`} title="Inspector — the selected node's preview, trim & speed, details" onClick={() => useApp.getState().setInspectorOpen(!inspectorOpen)}>
          <PanelRight size={16} />
        </button>
      )}
      <button
        className={`rail-btn ${open ? "on" : ""}`}
        title={host === "canvas" ? "Library — double-click adds to canvas, right-click assigns frames" : "Library — click a clip to assign it to the armed b-roll"}
        onClick={() => useApp.getState().setLibOpen(host, !open)}
      >
        <LibraryBig size={16} />
      </button>
      {hasCommand("terminal.toggle") && ( // the Terminal panel is a plugin (Phase 7): no plugin, no button
        <button
          className={`rail-btn rail-term ${termOpen ? "on" : ""}`}
          title="Terminal — live narration of every generation, poll and error"
          onClick={() => void run("terminal.toggle")}
        >
          <SquareTerminal size={16} />
          {!termOpen && unseen > 0 && <span className="rail-badge">{unseen}</span>}
        </button>
      )}
    </div>
  );
}

/** The canvas's embedded library — an in-flow flex sibling: opening it
 *  shrinks the canvas beside it, exactly like the lines navigator does on
 *  the left. */
export function CanvasLibPanel() {
  const open = useApp((s) => s.libOpen.canvas);
  const projectKey = "canvaslib";
  const manualW = useApp((s) => s.inspectorW[projectKey] ?? null);
  const drag = useRef<{ x: number; w: number } | null>(null);
  const panelW = manualW != null ? Math.min(Math.round(window.innerWidth * 0.7), Math.max(340, manualW)) : 520;
  if (!open) return null;
  return (
        <aside className="canvas-lib" style={{ width: panelW }}>
          <div
            className="panel-resize"
            title="Drag to resize"
            onPointerDown={(e) => {
              e.preventDefault();
              drag.current = { x: e.clientX, w: panelW };
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (d) useApp.getState().setInspectorW(projectKey, d.w + (d.x - e.clientX));
            }}
            onPointerUp={(e) => {
              drag.current = null;
              (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
            }}
          />
          <LibraryView
            embed={{
              mode: "canvas",
              onDouble: (item) => void run("library.addItemToCanvas", { itemId: item.id }),
              menuExtras: (item) => [
                { label: "Add to canvas", run: () => void run("library.addItemToCanvas", { itemId: item.id }) },
                ...((item.mediaKind ?? "video") === "image"
                  ? [
                      { label: "Set as START frame (selected gens)", run: () => void run("library.assignItemFrame", { itemId: item.id, slot: "first" }) },
                      { label: "Set as END frame (selected gens)", run: () => void run("library.assignItemFrame", { itemId: item.id, slot: "last" }) },
                      { label: "Add as ingredient (selected gens)", run: () => void run("library.assignItemFrame", { itemId: item.id, slot: "ingredient" }) },
                    ]
                  : []),
              ],
            }}
          />
        </aside>
  );
}
