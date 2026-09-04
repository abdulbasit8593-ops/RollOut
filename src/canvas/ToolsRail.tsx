/**
 * The canvas tools rail — a slim vertical strip of icon tools on the right
 * edge: the Inspector and the Terminal on the canvas host; on the Documents
 * host, the Library (click a clip to assign it to the armed b-roll). FP1-4
 * moved the canvas's Library panel into the LEFT dock (`src/sidebar/`), so
 * the canvas host has no Library button here any more.
 */
import { LibraryBig, PanelRight, SquareTerminal } from "lucide-react";
import { useApp } from "../state/appStore";
import { useTerminal } from "../plugins/terminal/store";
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
      {host === "docs" && (
        <button className={`rail-btn ${open ? "on" : ""}`} title="Library — click a clip to assign it to the armed b-roll" onClick={() => useApp.getState().setLibOpen(host, !open)}>
          <LibraryBig size={16} />
        </button>
      )}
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
