/**
 * Press ? on the canvas tab. Renders straight from the SHORTCUTS table in
 * keymap.ts, so it can never drift out of date (every row dispatches a command
 * since Phase 2; Ctrl+K lists ALL commands, on every tab).
 */
import { KeyboardIcon } from "@phosphor-icons/react/dist/csr/Keyboard";
import { useApp } from "../state/appStore";
import { SHORTCUTS } from "./keymap";

const GROUPS = ["Tools", "View", "Edit", "Canvases", "Help"] as const;

export function Cheatsheet() {
  const open = useApp((s) => s.cheatsheetOpen);
  const toggle = useApp((s) => s.toggleCheatsheet);
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={() => toggle(false)}>
      <div className="cheatsheet" onClick={(e) => e.stopPropagation()}>
        <h2 className="with-glyph">
          <KeyboardIcon size={17} /> Keyboard shortcuts
        </h2>
        <div className="hint">
          Wheel zooms · middle/right drag pans · Shift-click multi-selects. Ctrl+W is deliberately unbound —
          delete canvases from the tab strip. Ctrl+K opens the command palette on every tab.
        </div>
        {GROUPS.map((g) => (
          <div key={g}>
            <h3>{g}</h3>
            {SHORTCUTS.filter((s) => s.group === g).map((s) => (
              <div className="row" key={s.keys}>
                <span>{s.label}</span>
                <kbd>{s.keys}</kbd>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
