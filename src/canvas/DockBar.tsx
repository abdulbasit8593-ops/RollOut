/**
 * The bottom-center dock (styled after the ElevenLabs Flows toolbar): ONLY
 * node-type manifests' `ui.dock` declarations, rendered from the registry in
 * groups (tools · generate · import…) and reshaped by the user's layout in
 * Settings → Dock items — the dock holds no entry of its own (the
 * characterization test greps for one; the cursor tools live in the zoom
 * pill, CursorTools.tsx, so the strip under the canvas can hide the dock
 * without hiding them). A click dispatches the item's command; a draggable
 * item drops where released (the ghost), dispatching the same command with
 * `pos`. Every button dispatches a command (Phase 2, I18). Icons come from the
 * host's one resolver (FP2-1b).
 */
import { run } from "../commands/ui";
import { resolveIcon } from "../sidebar/icons";
import { startDockDrag } from "./dockDrag";
import { useDockGroups } from "./dockItems";

export function DockBar() {
  const groups = useDockGroups();
  if (groups.length === 0) return null; // every item hidden in Settings → Dock items: no empty pill

  return (
    <div className="dock">
      {groups.map((group, gi) => (
        <div className="dock-group" key={group[0].group}>
          {gi > 0 && <div className="divider" />}
          {group.map((item) => {
            const Icon = resolveIcon(item.icon);
            const click = () => void run(item.command, item.params);
            return (
              <button
                key={item.typeId}
                className="dock-btn ico-btn"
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
