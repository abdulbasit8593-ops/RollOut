/**
 * The ONE engine chip (Phase 4, F7): shows — and toggles — where pixels come
 * from: FlowPilot (live Google Flow jobs) vs Placeholder (fake local
 * gradients). Mounted by the Terminal header and the Processes tab; both
 * re-render from the `engine.modeChanged` event, so the mode can stay a plain
 * module variable in engine.ts. Behavior is unchanged from the Phase 0 chip
 * (toggle + toast); the credit-spend confirm is a Phase 7 deliverable.
 */
import { useSyncExternalStore } from "react";
import { engineBanner, getEngineMode, setEngineMode, type EngineMode } from "./engine";
import { on } from "../kernel/events/hub";
import { useApp } from "../state/appStore";

const subscribe = (cb: () => void) => on("engine.modeChanged", cb);

/** The live engine mode as React state (re-renders on engine.modeChanged). */
export function useEngineMode(): EngineMode {
  return useSyncExternalStore(subscribe, getEngineMode, getEngineMode);
}

export function EngineChip() {
  const mode = useEngineMode();
  const flow = mode === "flow";
  return (
    <button
      className={`term-engine ${flow ? "flow" : "fake"}`}
      title={engineBanner()}
      onClick={() => {
        const next: EngineMode = flow ? "placeholder" : "flow";
        setEngineMode(next);
        useApp.getState().toast(next === "flow" ? "Engine: FlowPilot (live)" : "Engine: placeholder (fake, free)");
      }}
    >
      {flow ? "FlowPilot" : "Placeholder"}
    </button>
  );
}
