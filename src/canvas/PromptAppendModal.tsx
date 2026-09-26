/**
 * The "Append to prompts…" modal: one textarea, applied to every selected
 * generator with a clean single-space join (canvas.appendPrompts). Opened by the
 * batch menu (canvasMenus.ts) through appStore.promptAppend.
 */
import { useState } from "react";
import { useApp } from "../state/appStore";
import { run } from "../commands/ui";
import { log } from "../plugins/terminal/store";

export function PromptAppendModal() {
  const target = useApp((s) => s.promptAppend);
  const [text, setText] = useState("");
  if (!target) return null;
  const close = () => {
    useApp.getState().setPromptAppend(null);
    setText("");
  };
  const apply = () => {
    const add = text.trim();
    if (add) {
      void run("canvas.appendPrompts", { genIds: target.ids, text: add });
      log("batch", `appended to ${target.ids.length} prompt(s)`);
    }
    close();
  };
  return (
    <div className="prp-overlay" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="prp-box append-box">
        <div className="prp-head">
          <span className="panel-title">Append to {target.ids.length} prompt{target.ids.length === 1 ? "" : "s"}</span>
        </div>
        <textarea
          className="meta-input mp-text"
          autoFocus
          placeholder="Text to add to the end of every selected prompt…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) apply();
            if (e.key === "Escape") close();
          }}
        />
        <div className="se-foot">
          <span className="lib-note">Ctrl+Enter applies · Esc cancels</span>
          <button className="panel-btn accent" onClick={apply}>Append</button>
        </div>
      </div>
    </div>
  );
}
