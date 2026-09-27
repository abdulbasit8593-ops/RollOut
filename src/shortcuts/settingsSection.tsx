/**
 * Settings → Shortcuts (a settings section registered through the kernel
 * service). The keys are grouped by SURFACE — the key router's regions (the
 * canvas, the canvas tab, the Studio timeline and the strip under the canvas,
 * the Library preview, every tab, everywhere), built from the registered
 * tables (shortcutGroups.ts), plugins' included. A rebindable key (KEY_ACTIONS
 * or a plugin's ctx.keys) is an editable field; a fixed key is printed. A
 * group whose table puts two keys on one combo — the same key, or a rebind
 * that a fixed key there also answers — shows a warning, since only the first
 * would run there (the same key on two different surfaces is fine: the panel
 * the user is in decides).
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { WarningIcon } from "@phosphor-icons/react/dist/csr/Warning";
import { registerSettingsSection } from "../kernel/registry/settingsSections";
import { onKeyActionsChanged } from "../kernel/registry/keyActions";
import { listSurfaces, onSurfacesChanged } from "../kernel/registry/surfaces";
import { comboFromEvent, listKeyActions, useKeymap } from "./keymap";
import { settingsGroups, type ShortcutRow } from "./shortcutGroups";

/** data-keys="all": the key router leaves EVERY key to the recorder (F8, Ctrl+K and Space can be recorded) */
function KeyRow({ id, label, def }: { id: string; label: string; def: string }) {
  const combo = useKeymap((s) => s.overrides[id] ?? def);
  return (
    <label className="key-row">
      <span className="key-label">{label}</span>
      <input
        className="meta-input key-input"
        value={combo}
        readOnly
        data-keys="all"
        onKeyDown={(e) => {
          e.preventDefault();
          if (e.key === "Backspace") {
            useKeymap.getState().setKey(id, null);
            return;
          }
          const next = comboFromEvent(e);
          if (next) useKeymap.getState().setKey(id, next);
        }}
      />
    </label>
  );
}

/** a fixed key: printed, not editable */
function FixedRow({ row }: { row: ShortcutRow }) {
  return (
    <div className="key-row">
      <span className="key-label">{row.label}</span>
      <kbd className="key-fixed" title="A fixed key">
        {row.keys}
      </kbd>
    </div>
  );
}

function ShortcutsSection() {
  const [actionsRev, bump] = useState(0);
  useEffect(() => onKeyActionsChanged(() => bump((n) => n + 1)), []);
  const surfaces = useSyncExternalStore(onSurfacesChanged, listSurfaces, listSurfaces);
  const overrides = useKeymap((s) => s.overrides); // a rebind can make (or clear) a clash
  const actions = useMemo(() => listKeyActions(), [actionsRev]); // eslint-disable-line react-hooks/exhaustive-deps
  const defs = useMemo(() => new Map(actions.map((a) => [a.id, a.def])), [actions]);
  const groups = useMemo(() => settingsGroups(surfaces, actions), [surfaces, actions, overrides]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="set-block">
      <div className="lib-note">
        Keys are grouped by the panel they work in: a key goes to the panel you clicked last (Space to the panel under the
        pointer). Click a field, press the new combo; Backspace resets it to the default.
      </div>
      {groups.map((g) => (
        <div className="keys-group" key={g.id} data-group={g.id}>
          <div className="keys-group-title">{g.label}</div>
          {g.clashes.map((c) => (
            <div className="keys-clash with-glyph" key={c.ids.join("|")} role="alert">
              <WarningIcon size={13} /> {c.keys} is on {c.labels.join(" and ")} here — only the first one runs. Pick another key for one of them.
            </div>
          ))}
          <div className="keys-grid">
            {g.rows.map((r) => (r.action ? <KeyRow key={r.id} id={r.action} label={r.label} def={defs.get(r.action) ?? r.keys} /> : <FixedRow key={r.id} row={r} />))}
          </div>
        </div>
      ))}
    </div>
  );
}

registerSettingsSection({ id: "shortcuts", title: "Shortcuts", order: 30, component: ShortcutsSection });
