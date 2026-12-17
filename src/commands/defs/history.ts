/**
 * history.undo / history.redo (FP2-4): Ctrl+Z for whichever surface owns the
 * keys — the canvas, the strip under it, the Studio timeline — through the
 * undo-provider registry. The key router passes the surface that owned the
 * key press; an agent's bare `{}` follows the active surface (the one last
 * clicked), else the focused tab. `canvas.undo` / `canvas.redo` stay as the
 * canvas's own doors. The provider hears who asked (`{ source }`): the plan's
 * history refuses everyone but a person (FORBIDDEN, nothing changes).
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { reg } from "../define";
import { focusedHistory } from "../../kernel/registry/history";

const Params = z.object({
  surface: z.string().optional().describe("whose history: a key surface id (canvas, studio.strip, studio.timeline …); omitted = the active surface, else the focused tab's"),
});
const Result = z.object({ applied: z.boolean().describe("false when there was nothing to undo / redo"), provider: z.string().nullable().describe("which history answered: canvas, studio … or null when the surface or view keeps none") });

export function registerHistoryCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "history.undo",
      risk: "change",
      title: "Undo",
      description: "Undo the last step of the active surface — the canvas, the strip under it or the Studio timeline, whichever was clicked last (Ctrl+Z). Pass surface to name one. A plan edit (the Storyboard's history) is undone only by a person: from an agent it is FORBIDDEN and nothing changes (change a plan with plan.patch).",
      params: Params,
      result: Result,
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    (p, cctx) => {
      const h = focusedHistory(p.surface);
      return { applied: h ? h.undo({ source: cctx.source }) : false, provider: h?.id ?? null };
    },
  );
  reg(
    bus,
    {
      name: "history.redo",
      risk: "change",
      title: "Redo",
      description: "Redo the last undone step of the active surface (Ctrl+Shift+Z / Ctrl+Y). Pass surface to name one. A plan edit (the Storyboard's history) is redone only by a person: from an agent it is FORBIDDEN and nothing changes.",
      params: Params,
      result: Result,
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    (p, cctx) => {
      const h = focusedHistory(p.surface);
      return { applied: h ? h.redo({ source: cctx.source }) : false, provider: h?.id ?? null };
    },
  );
}
