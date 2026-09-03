/**
 * Settings → Google Flow (moved from the settings plugin in FP1-1 — the
 * section travels WITH the provider): the ENGINE switch, which needs the
 * confirm word when it would make the next Run spend real credits. The four
 * persisted values (URL, project, concurrency, test mode) are NOT repeated
 * here — the Plugins card below renders this plugin's manifest-generated
 * form, and a form drawn twice was the first smoke's confusion.
 */
import { useEffect, useState } from "react";
import { on } from "../../kernel/events/hub";
import { useEngineMode } from "../gen-kit/EngineChip";
import { engineBanner } from "../gen-kit/engine";
import { getFlowConfig } from "./config";
import { SPEND_WORD } from "./settings";
import { run } from "../../commands/ui";

export function GoogleFlowSection() {
  const mode = useEngineMode();
  const [word, setWord] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [testMode, setTestMode] = useState(() => getFlowConfig().testMode);
  useEffect(() => on("settings.changed", () => setTestMode(getFlowConfig().testMode)), []); // the word box appears the moment test mode goes off
  const needsWord = mode !== "flow" && !testMode;
  const setMode = (next: "flow" | "placeholder") => {
    void run("engine.setMode", { mode: next, confirm: word || undefined }).then((r) => {
      setError(r.ok ? null : r.error.message);
      if (r.ok) setWord("");
    });
  };
  return (
    <div className="set-block">
      <div className="set-title">Google Flow (the generation engine)</div>
      <div className="lib-note">{engineBanner()}</div>
      <div className="set-row">
        <label className="key-label">
          <input type="radio" name="engine" checked={mode === "flow"} onChange={() => setMode("flow")} /> Google Flow — real generation jobs
        </label>
        <label className="key-label">
          <input type="radio" name="engine" checked={mode === "placeholder"} onChange={() => setMode("placeholder")} /> Placeholder — fake gradients, free
        </label>
      </div>
      {needsWord && (
        <div className="set-row">
          <small className="lib-note set-warn">Test mode is OFF: switching to Google Flow means the next Run spends real credits. Type {SPEND_WORD} first.</small>
          <input className="meta-input" placeholder={SPEND_WORD} value={word} onChange={(e) => setWord(e.target.value)} />
        </div>
      )}
      {error && <div className="fail-reason">{error}</div>}
      <div className="lib-note">The FlowPilot URL, project id, concurrency and test mode are in Plugins → Google Flow below (the form generated from the plugin's manifest).</div>
    </div>
  );
}
