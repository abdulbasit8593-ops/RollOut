/**
 * The ONE engine chip (Phase 4, F7): shows where pixels come from — FlowPilot
 * (live Google Flow jobs) vs Placeholder (fake local gradients). Mounted by
 * the Terminal header and the Processes tab; both re-render from the
 * `engine.modeChanged` event. Since Phase 7 (P7.2.4) it is READ-ONLY: the
 * switch lives in Settings → FlowPilot behind the credit-spend confirm
 * (engine.setMode); clicking the chip opens that section.
 */
import { useSyncExternalStore } from "react";
import { engineBanner, getEngineMode, type EngineMode } from "./engine";
import { on } from "../../kernel/events/hub";
import { run } from "../../commands/ui";

const subscribe = (cb: () => void) => on("engine.modeChanged", cb);

/** The live engine mode as React state (re-renders on engine.modeChanged). */
export function useEngineMode(): EngineMode {
  return useSyncExternalStore(subscribe, getEngineMode, getEngineMode);
}

export function EngineChip() {
  const mode = useEngineMode();
  const flow = mode === "flow";
  return (
    <button className={`term-engine ${flow ? "flow" : "fake"}`} title={`${engineBanner()} — change it in Settings → FlowPilot`} onClick={() => void run("view.set", { view: "settings" })}>
      {flow ? "FlowPilot" : "Placeholder"} <span className="term-engine-go" aria-hidden>›</span>
    </button>
  );
}
