/**
 * The canvas tools rail — a slim vertical strip of icon tools on the right
 * edge: the Inspector on the canvas host; on the Documents host, the Library
 * (click a clip to assign it to the armed b-roll). FP3-2 moved the Terminal
 * to the shell bar at the bottom (every tab). FP1-4
 * moved the canvas's Library panel into the LEFT dock (`src/sidebar/`), so
 * the canvas host has no Library button here any more. Glyphs come from the
 * host's one resolver (FP2-1b) — filled while the panel is open.
 */
import { SidebarSimpleIcon } from "@phosphor-icons/react/dist/csr/SidebarSimple";
import { useApp } from "../state/appStore";
import { run } from "../commands/ui";
import { resolveIcon } from "../sidebar/icons";

const LibraryBig = resolveIcon("LibraryBig");

/** The slim tools strip — a REAL flex column at its host view's right edge,
 *  part of the layout skeleton (nothing floats, nothing overlaps). */
export function ToolsRail({ host }: { host: "canvas" | "docs" }) {
  const open = useApp((s) => s.libOpen[host]);
  const inspectorOpen = useApp((s) => s.inspectorOpen);
  return (
    <div className="tools-rail">
      {host === "canvas" && (
        <button className={`rail-btn ico-btn ${inspectorOpen ? "on" : ""}`} title="Inspector — the selected node's preview, trim & speed, details" onClick={() => void run("inspector.toggle")}>
          <SidebarSimpleIcon size={16} mirrored weight={inspectorOpen ? "fill" : "regular"} />
        </button>
      )}
      {host === "docs" && (
        <button className={`rail-btn ico-btn ${open ? "on" : ""}`} title="Library — click a clip to assign it to the armed b-roll" onClick={() => useApp.getState().setLibOpen(host, !open)}>
          <LibraryBig size={16} weight={open ? "fill" : "regular"} />
        </button>
      )}
    </div>
  );
}
