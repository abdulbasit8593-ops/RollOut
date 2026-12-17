/**
 * The engine switch as a command (Phase 7, P7.2.4; provider-agnostic since
 * FP1-1). Switching TO the provider while its test mode is OFF means the next
 * Run spends real credits, so it needs the provider's own confirm word (the
 * kit runtime seam answers it). Hidden from agents: a money path.
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { engineBanner, getEngineMode, setEngineMode } from "../../plugins/gen-kit/engine";
import { providerRuntime } from "../../plugins/gen-kit/runtime";

import { reg } from "../define";

export function registerEngineCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "engine.setMode",
      risk: "change",
      title: "Engine mode",
      description: "Choose where pixels come from: flow (the active generation provider — real jobs) or placeholder (fake local gradients, free). Switching to flow while the provider\u2019s test mode is OFF needs its confirm word.",
      params: z.object({
        mode: z.enum(["flow", "placeholder"]).describe("the engine"),
        confirm: z.string().optional().describe("the provider's confirm word — required only when switching to flow with test mode off"),
      }),
      result: z.object({ mode: z.enum(["flow", "placeholder"]), banner: z.string() }),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
    },
    ({ mode, confirm }, cctx) => {
      if (mode === "flow" && !providerRuntime().testMode()) {
        if (cctx.source !== "ui") throw new KernelError("REJECTED", "Switching to the provider with test mode OFF is a human decision.", "Only the Settings tab may do it; agents and plugins cannot.");
        if (confirm !== providerRuntime().spendWord) throw new KernelError("REJECTED", "Switching to the provider with test mode OFF spends real credits.", `Type ${providerRuntime().spendWord} to confirm, or turn test mode back on first (the provider\u2019s Settings section).`);
      }
      setEngineMode(mode);
      return { mode: getEngineMode(), banner: engineBanner() };
    },
  );
}
