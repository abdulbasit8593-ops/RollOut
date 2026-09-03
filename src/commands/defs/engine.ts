/**
 * The engine switch as a command (Phase 7, P7.2.4). Switching TO FlowPilot
 * while test mode is OFF means the next Run spends real credits, so it needs
 * the same confirm word as test mode itself. Hidden from agents: a money path.
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { engineBanner, getEngineMode, setEngineMode } from "../../plugins/gen-kit/engine";
import { getFlowConfig } from "../../gen/flow/flowConfig";
import { SPEND_WORD } from "../../gen/flow/flowSettings";
import { reg } from "../define";

export function registerEngineCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "engine.setMode",
      title: "Engine mode",
      description: "Choose where pixels come from: flow (FlowPilot — real Google Flow jobs) or placeholder (fake local gradients, free). Switching to flow while test mode is OFF needs the confirm word SPEND.",
      params: z.object({
        mode: z.enum(["flow", "placeholder"]).describe("the engine"),
        confirm: z.string().optional().describe(`"${SPEND_WORD}" — required only when switching to flow with test mode off`),
      }),
      result: z.object({ mode: z.enum(["flow", "placeholder"]), banner: z.string() }),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
    },
    ({ mode, confirm }, cctx) => {
      if (mode === "flow" && !getFlowConfig().testMode) {
        if (cctx.source !== "ui") throw new KernelError("REJECTED", "Switching to FlowPilot with test mode OFF is a human decision.", "Only the Settings tab may do it; agents and plugins cannot.");
        if (confirm !== SPEND_WORD) throw new KernelError("REJECTED", "Switching to FlowPilot with test mode OFF spends real credits.", `Type ${SPEND_WORD} to confirm, or turn test mode back on first (Settings → FlowPilot).`);
      }
      setEngineMode(mode);
      return { mode: getEngineMode(), banner: engineBanner() };
    },
  );
}
