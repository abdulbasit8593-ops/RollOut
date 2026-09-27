/**
 * Press ? on the canvas tab (or open it from the palette on any tab). It
 * lists the keys of the SURFACES the user is in right now, one group per
 * surface — the panel clicked last and its parents, the tab's default
 * surface, every other surface on screen, the tab, every tab, everywhere —
 * built from the key router's registered tables (shortcutGroups.ts), so it
 * can never drift: a row is a key that works there. A group whose table puts
 * two keys on one combo shows a warning (only the first would run). While
 * open it is a blocking MODAL of the key router: Escape or ? closes it,
 * nothing reaches the canvas under it.
 */
import { useMemo, useSyncExternalStore } from "react";
import { KeyboardIcon } from "@phosphor-icons/react/dist/csr/Keyboard";
import { WarningIcon } from "@phosphor-icons/react/dist/csr/Warning";
import { useApp } from "../state/appStore";
import { useKeymap } from "./keymap";
import { useModal } from "./useSurface";
import { activeSurface, isSurfaceLive } from "./router";
import { cheatsheetGroups } from "./shortcutGroups";
import { listSurfaces, onSurfacesChanged, type ModalSpec } from "../kernel/registry/surfaces";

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

function Sheet() {
  const view = useApp((s) => s.view);
  const toggle = useApp((s) => s.toggleCheatsheet);
  const surfaces = useSyncExternalStore(onSurfacesChanged, listSurfaces, listSurfaces);
  const overrides = useKeymap((s) => s.overrides);
  // the active surface is read when the sheet opens (the sheet is a modal: nothing changes the active surface under it)
  const groups = useMemo(() => cheatsheetGroups(view, activeSurface(), isSurfaceLive), [view, surfaces, overrides]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="modal-backdrop" onClick={() => toggle(false)}>
      <div className="cheatsheet" onClick={(e) => e.stopPropagation()}>
        <h2 className="with-glyph">
          <KeyboardIcon size={17} /> Keyboard shortcuts
        </h2>
        <div className="hint">
          Keys go to the panel you clicked last; Space goes to the panel under the pointer. Ctrl+W is deliberately
          unbound — delete canvases from the tab strip. Ctrl+K opens the command palette on every tab. Esc closes this sheet.
        </div>
        {groups.map((g) => (
          <div key={g.id} data-group={g.id}>
            <h3>{g.label}</h3>
            {g.clashes.map((c) => (
              <div className="keys-clash with-glyph" key={c.ids.join("|")} role="alert">
                <WarningIcon size={13} /> {c.keys} is on {c.labels.join(" and ")} here — only the first one runs.
              </div>
            ))}
            {g.rows.map((r) => (
              <div className="row" key={r.id}>
                <span>{r.label}</span>
                <kbd>{r.keys || "unbound"}</kbd>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function Cheatsheet() {
  const open = useApp((s) => s.cheatsheetOpen);
  useModal(open ? CHEATSHEET_MODAL : null);
  return open ? <Sheet /> : null;
}
