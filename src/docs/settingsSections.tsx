/**
 * The Documents slice's settings sections (Phase 7): the two extra-word lists,
 * registered through the kernel settings-section service (any code may call
 * it — a slice does not need to be a plugin to appear in Settings).
 */
import { useState } from "react";
import { Plus, X } from "lucide-react";
import { registerSettingsSection } from "../kernel/registry/settingsSections";
import { useDocs } from "./docsStore";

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
        <input className="meta-input grow" placeholder="Add words, press Enter" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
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

const LeftWords = () => <WordList side="left" title="Left extra words" hint="Bridging words the character can say BEFORE a line — the + menu on every line's left side offers these." />;
const RightWords = () => <WordList side="right" title="Right extra words" hint="Bridging words AFTER a line — offered by the + menu on the right side." />;

registerSettingsSection({ id: "docs-extras-left", title: "Left extra words", order: 10, component: LeftWords });
registerSettingsSection({ id: "docs-extras-right", title: "Right extra words", order: 20, component: RightWords });
