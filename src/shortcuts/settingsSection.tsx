/** The shortcut editor as a settings section (Phase 7) — registered through the kernel service by the shortcuts slice. FP2-4: lists the plugins' key actions too (ctx.keys.register). */
import { useEffect, useState } from "react";
import { registerSettingsSection } from "../kernel/registry/settingsSections";
import { onKeyActionsChanged } from "../kernel/registry/keyActions";
import { comboFromEvent, listKeyActions, useKeymap } from "./keymap";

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

function ShortcutsSection() {
  const [, bump] = useState(0);
  useEffect(() => onKeyActionsChanged(() => bump((n) => n + 1)), []);
  return (
    <div className="set-block">
      <div className="lib-note">Click a field, press the new combo. Backspace resets to default.</div>
      <div className="keys-grid">
        {listKeyActions().map((a) => (
          <KeyRow key={a.id} id={a.id} label={a.label} def={a.def} />
        ))}
      </div>
    </div>
  );
}

registerSettingsSection({ id: "shortcuts", title: "Shortcuts", order: 30, component: ShortcutsSection });
