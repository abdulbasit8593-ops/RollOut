/**
 * Press ? on the canvas tab. Renders straight from the SHORTCUTS table in
 * keymap.ts, so it can never drift out of date (every row dispatches a command
 * since Phase 2; Ctrl+K lists ALL commands, on every tab). While open it is a
 * blocking MODAL of the key router: Escape or ? closes it, nothing reaches the
 * canvas under it.
 */
import { KeyboardIcon } from "@phosphor-icons/react/dist/csr/Keyboard";
import { useApp } from "../state/appStore";
import { SHORTCUTS } from "./keymap";
import { useModal } from "./useSurface";
import type { ModalSpec } from "../kernel/registry/surfaces";

const closeSheet = () => ({ command: "help.toggleCheatsheet", params: { open: false } });
/** the cheatsheet's key table: Escape and ? close it */
export const CHEATSHEET_MODAL: ModalSpec = {
  id: "cheatsheet",
  block: true,
  bindings: [
    { id: "cheatsheet.close", label: "Close the cheatsheet", match: { combo: "Escape" }, repeat: "ignore", inEditable: true, run: closeSheet },
    { id: "cheatsheet.toggle", label: "Close the cheatsheet", match: { test: (k) => k.key === "?", display: "?" }, repeat: "ignore", run: closeSheet },
  ],
};

const GROUPS = ["Tools", "View", "Edit", "Canvases", "Help"] as const;

export function Cheatsheet() {
  const open = useApp((s) => s.cheatsheetOpen);
  const toggle = useApp((s) => s.toggleCheatsheet);
  useModal(open ? CHEATSHEET_MODAL : null);
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={() => toggle(false)}>
      <div className="cheatsheet" onClick={(e) => e.stopPropagation()}>
        <h2 className="with-glyph">
          <KeyboardIcon size={17} /> Keyboard shortcuts
        </h2>
        <div className="hint">
          Wheel zooms · middle/right drag pans · Shift-click multi-selects. Ctrl+W is deliberately unbound —
          delete canvases from the tab strip. Ctrl+K opens the command palette on every tab. Esc closes this sheet.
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
