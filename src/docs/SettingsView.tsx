/**
 * Settings: the two extra-word menus (left / right) that line blocks offer.
 */
import { useState } from "react";
import { KEY_ACTIONS, comboFromEvent, useKeymap } from "../shortcuts/keymap";
import { Plus, X } from "lucide-react";
import { useDocs } from "./docsStore";
import { deleteAllDatabases } from "../kernel/services/databases";

function WordList({ side, title, hint }: { side: "left" | "right"; title: string; hint: string }) {
  const words = useDocs((s) => s.extras[side]);
  const [draft, setDraft] = useState("");
  const commit = (next: string[]) => {
    const extras = useDocs.getState().extras;
    useDocs.getState().setExtrasSettings({ ...extras, [side]: next });
  };
  const add = () => {
    const w = draft.trim();
    if (w && !words.includes(w)) commit([...words, w]);
    setDraft("");
  };
  return (
    <div className="set-card">
      <div className="panel-title">{title}</div>
      <div className="lib-note">{hint}</div>
      <div className="tag-row">
        <input
          className="meta-input grow"
          placeholder="Add words, press Enter"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
        />
        <button className="icon-btn" title="Add" onClick={add}>
          <Plus size={14} />
        </button>
      </div>
      <div className="tag-chips">
        {words.map((w) => (
          <span key={w} className="tag-chip">
            {w}
            <button title="Remove" onClick={() => commit(words.filter((x) => x !== w))}>
              <X size={10} />
            </button>
          </span>
        ))}
      </div>
    </div>
  );
}

export function SettingsView() {
  return (
    <div className="settings-view">
      <WordList
        side="left"
        title="Left extra words"
        hint="Bridging words the character can say BEFORE a line — the + menu on every line's left side offers these."
      />
      <WordList
        side="right"
        title="Right extra words"
        hint="Bridging words AFTER a line — offered by the + menu on the right side."
      />
          <div className="set-block">
        <div className="set-title">Danger zone</div>
        <div className="lib-note">Wipes EVERY project, canvas, document, and the whole B-Roll library. Cannot be undone.</div>
        <button
          className="panel-btn danger"
          onClick={() => {
            if (!window.confirm("Factory reset: delete ALL projects and the entire library?")) return;
            if (!window.confirm("Absolutely sure? Everything goes.")) return;
            for (const k of Object.keys(localStorage)) if (k.startsWith("bcv:")) localStorage.removeItem(k);
            // the ONE list of databases (kernel/services/databases.ts) — connections are closed first, and
            // "blocked" is reported instead of being mistaken for done (Phase 5, G5)
            void deleteAllDatabases().then((r) => {
              const left = [...r.blocked, ...r.failed];
              if (left.length > 0) window.alert(`Not everything could be deleted (${left.join(", ")}) — another window may still be open. Reloading; run the reset again if data remains.`);
              location.reload();
            });
          }}
        >
          Factory reset — wipe projects + library
        </button>
      </div>
      <div className="set-block">
        <div className="set-title">Shortcuts</div>
        <div className="lib-note">Click a field, press the new combo. Backspace resets to default.</div>
        <div className="keys-grid">
          {KEY_ACTIONS.map((a) => (
            <KeyRow key={a.id} id={a.id} label={a.label} def={a.def} />
          ))}
        </div>
      </div>
      <div className="set-block">
        <div className="set-title">Library hygiene</div>
        <div className="set-row">
          <button className="panel-btn" onClick={() => { void import("../library/libraryStore").then(({ useLibrary }) => useLibrary.getState().purgeOffline()); }}>
            Remove offline items
          </button>
          <button className="panel-btn danger" onClick={() => { if (confirm("Reset the entire library? Items and directories are removed (files on disk are untouched).")) void import("../library/libraryStore").then(({ useLibrary }) => useLibrary.getState().resetLibrary()); }}>
            Reset library
          </button>
          <button className="panel-btn" title="Dev: prove the grid at scale" onClick={() => { void import("../library/libraryStore").then(({ useLibrary }) => useLibrary.getState().seedFake(5000)); }}>
            Seed 5,000 test items
          </button>
        </div>
        <div className="lib-note">Offline items are files the library once knew that are no longer on disk. Removing a directory already purges its items.</div>
      </div>
</div>
  );
}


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
