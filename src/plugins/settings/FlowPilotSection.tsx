/**
 * Settings → FlowPilot (Phase 7, P7.2.4): the four persisted FlowPilot values
 * (the generated form of the kernel's flow* settings — turning test mode OFF
 * asks for the confirm word) and the engine switch, which needs the same word
 * when it would make the next Run spend real credits.
 */
import { useEffect, useState } from "react";
import { on } from "../../kernel/events/hub";
import { useEngineMode } from "../gen-kit/EngineChip";
import { engineBanner } from "../gen-kit/engine";
import { getFlowConfig } from "../../gen/flow/flowConfig";
import { FLOW_KEYS, SPEND_WORD } from "../../gen/flow/flowSettings";
import { run } from "../../commands/ui";
import { SettingsForm } from "./SettingsForm";

export function FlowPilotSection() {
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
      <div className="set-title">FlowPilot (the generation engine)</div>
      <div className="lib-note">{engineBanner()}</div>
      <div className="set-row">
        <label className="key-label">
          <input type="radio" name="engine" checked={mode === "flow"} onChange={() => setMode("flow")} /> FlowPilot — real Google Flow jobs
        </label>
        <label className="key-label">
          <input type="radio" name="engine" checked={mode === "placeholder"} onChange={() => setMode("placeholder")} /> Placeholder — fake gradients, free
        </label>
      </div>
      {needsWord && (
        <div className="set-row">
          <small className="lib-note set-warn">Test mode is OFF: switching to FlowPilot means the next Run spends real credits. Type {SPEND_WORD} first.</small>
          <input className="meta-input" placeholder={SPEND_WORD} value={word} onChange={(e) => setWord(e.target.value)} />
        </div>
      )}
      {error && <div className="fail-reason">{error}</div>}
      <SettingsForm pluginId="kernel" keys={[...FLOW_KEYS]} />
    </div>
  );
}
