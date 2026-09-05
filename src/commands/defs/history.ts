/**
 * history.undo / history.redo (FP2-4): Ctrl+Z for whichever surface is
 * focused — the canvas on the canvas tab, the Studio timeline on the Studio
 * tab — through the undo-provider registry. `canvas.undo` / `canvas.redo`
 * stay as the canvas's own doors.
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { reg } from "../define";
import { focusedHistory } from "../../kernel/registry/history";

const Result = z.object({ applied: z.boolean().describe("false when there was nothing to undo / redo"), provider: z.string().nullable().describe("which history answered: canvas, studio … or null when the focused view keeps none") });

export function registerHistoryCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "history.undo",
      title: "Undo",
      description: "Undo the last step of the focused surface — the canvas on the canvas tab, the timeline on the Studio tab (Ctrl+Z).",
      params: z.object({}),
      result: Result,
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    () => {
      const p = focusedHistory();
      return { applied: p ? p.undo() : false, provider: p?.id ?? null };
    },
  );
  reg(
    bus,
    {
      name: "history.redo",
      title: "Redo",
      description: "Redo the last undone step of the focused surface (Ctrl+Shift+Z / Ctrl+Y).",
      params: z.object({}),
      result: Result,
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    () => {
      const p = focusedHistory();
      return { applied: p ? p.redo() : false, provider: p?.id ?? null };
    },
  );
}
