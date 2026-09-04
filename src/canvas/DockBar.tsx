/**
 * The bottom-center dock (styled after the ElevenLabs Flows toolbar).
 * FP1-5: the two cursor TOOLS (select, hand) are the dock's own; every other
 * button is a node-type manifest's `ui.dock` declaration, rendered from the
 * registry in groups (tools · generate · import…) and reshaped by the user's
 * layout in Settings → Dock items — the dock holds no node entry of its own
 * (the characterization test greps for one). A click dispatches the item's
 * command; a draggable item drops where released (the ghost), dispatching the
 * same command with `pos`. Every button dispatches a command (Phase 2, I18).
 */
import { Hand, MousePointer2 } from "lucide-react";
import { useApp } from "../state/appStore";
import { run } from "../commands/ui";
import { resolveIcon } from "../sidebar/icons";
import { startDockDrag } from "./dockDrag";
import { useDockGroups } from "./dockItems";

export function DockBar() {
  const tool = useApp((s) => s.tool);
  const groups = useDockGroups();

  return (
    <div className="dock">
      <button className={`dock-btn ${tool === "select" ? "active" : ""}`} title="Select (V)" onClick={() => void run("tool.set", { tool: "select" })}>
        <MousePointer2 size={16} />
      </button>
      <button className={`dock-btn ${tool === "hand" ? "active" : ""}`} title="Hand — pan the canvas (H, or hold Space)" onClick={() => void run("tool.set", { tool: "hand" })}>
        <Hand size={16} />
      </button>
      {groups.map((group) => (
        <div className="dock-group" key={group[0].group}>
          <div className="divider" />
          {group.map((item) => {
            const Icon = resolveIcon(item.icon);
            const click = () => void run(item.command, item.params);
            return (
              <button
                key={item.typeId}
                className="dock-btn"
                data-dock-item={item.typeId}
                title={item.draggable ? `Add ${item.label} (click, or drag onto the canvas)` : item.label}
                onPointerDown={item.draggable ? (e) => startDockDrag(item, e, click) : undefined}
                onClick={item.draggable ? undefined : click}
              >
                <Icon size={16} />
                {item.group !== "tools" && <span className="lbl">{item.label}</span>}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
