/** The shortcut editor as a settings section (Phase 7) — registered through the kernel service by the shortcuts slice. */
import { registerSettingsSection } from "../kernel/registry/settingsSections";
import { KEY_ACTIONS, comboFromEvent, useKeymap } from "./keymap";

function KeyRow({ id, label, def }: { id: string; label: string; def: string }) {
  const combo = useKeymap((s) => s.overrides[id] ?? def);
  return (
    <label className="key-row">
      <span className="key-label">{label}</span>
      <input
        className="meta-input key-input"
        value={combo}
        readOnly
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
  return (
    <div className="set-block">
      <div className="set-title">Shortcuts</div>
      <div className="lib-note">Click a field, press the new combo. Backspace resets to default.</div>
      <div className="keys-grid">
        {KEY_ACTIONS.map((a) => (
          <KeyRow key={a.id} id={a.id} label={a.label} def={a.def} />
        ))}
      </div>
    </div>
  );
}

registerSettingsSection({ id: "shortcuts", title: "Shortcuts", order: 30, component: ShortcutsSection });
