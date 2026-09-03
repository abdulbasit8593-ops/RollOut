/**
 * The ONE engine chip (Phase 4, F7): shows where pixels come from — the
 * active provider (live generation jobs) vs Placeholder (fake gradients). Mounted by
 * the Terminal header and the Processes tab; both re-render from the
 * `engine.modeChanged` event. Since Phase 7 (P7.2.4) it is READ-ONLY: the
 * switch lives in the provider's Settings section behind the credit-spend confirm
 * (engine.setMode); clicking the chip opens that section.
 */
import { useSyncExternalStore } from "react";
import { engineBanner, getEngineMode, type EngineMode } from "./engine";
import { listGenerationProviders } from "./registry";
import { on } from "../../kernel/events/hub";
import { run } from "../../commands/ui";

const subscribe = (cb: () => void) => on("engine.modeChanged", cb);

/** The chip's short provider name — the label up to any parenthetical. */
const providerChipLabel = () => (listGenerationProviders()[0]?.label ?? "Provider").split(" (")[0];

/** The live engine mode as React state (re-renders on engine.modeChanged). */
export function useEngineMode(): EngineMode {
  return useSyncExternalStore(subscribe, getEngineMode, getEngineMode);
}

export function EngineChip() {
  const mode = useEngineMode();
  const flow = mode === "flow";
  return (
    <button className={`term-engine ${flow ? "flow" : "fake"}`} title={`${engineBanner()} — change it in Settings`} onClick={() => void run("view.set", { view: "settings" })}>
      {flow ? providerChipLabel() : "Placeholder"} <span className="term-engine-go" aria-hidden>›</span>
    </button>
  );
}
