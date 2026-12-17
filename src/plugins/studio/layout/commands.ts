/**
 * The Studio layout commands (2026-09-13) — the dock is agent-visible like
 * everything else: read it, pick a preset, resize a split, swap two panes.
 * A divider drag commits ONE `studio.setSplit` on release (I19).
 */
import { z } from "zod";
import type { PluginContext } from "../../../kernel/plugins/context";
import { KernelError } from "../../../kernel/protocol/errors";
import { LAYOUT_PRESETS, PANE_IDS, panesOf, presetById, type PaneId } from "./model";
import { useStudioLayout } from "./store";

export const LAYOUT_COMMAND_NAMES = ["studio.getLayout", "studio.setLayout", "studio.setSplit", "studio.swapPanes"] as const;

const paneId = z.enum(PANE_IDS as [PaneId, ...PaneId[]]);
const LayoutNodeSchema: z.ZodType<unknown> = z.lazy(() => z.union([z.object({ kind: z.literal("pane"), pane: paneId }), z.object({ kind: z.literal("split"), dir: z.enum(["row", "column"]), children: z.array(LayoutNodeSchema), sizes: z.array(z.number()) })]));

export function registerLayoutCommands(ctx: PluginContext): void {
  const viewing = { undo: "none" as const, availableWhen: "projectOpen" as const, agentVisible: true };

  ctx.commands.register(
    {
      name: "getLayout",
      risk: "read",
      title: "Read the Studio layout",
      description: "The Studio's dock layout: the preset it came from (null once customised), the tree of splits (row / column with the fraction each child takes) and panes (media, details, player, timeline), the panes in reading order, and the presets on offer.",
      params: z.object({}),
      result: z.object({ presetId: z.string().nullable(), root: LayoutNodeSchema, panes: z.array(paneId), presets: z.array(z.object({ id: z.string(), name: z.string(), hint: z.string() })) }),
      ...viewing,
    },
    () => {
      const s = useStudioLayout.getState();
      return { presetId: s.presetId, root: s.root, panes: panesOf(s.root), presets: LAYOUT_PRESETS.map((p) => ({ id: p.id, name: p.name, hint: p.hint })) };
    },
  );

  ctx.commands.register(
    {
      name: "setLayout",
      risk: "change",
      title: "Studio layout preset",
      description: "Arrange the Studio's panes by a preset: capcut (the default — media, details and player across the top, the timeline below), timeline (a tall timeline), player (a big player), classic (the pool left, the player over the details right, the timeline below). The layout picker button at the top right of the Studio tab lists the same presets.",
      params: z.object({ preset: z.enum(LAYOUT_PRESETS.map((p) => p.id) as [string, ...string[]]).describe("a preset id from studio.getLayout") }),
      ...viewing,
    },
    ({ preset }) => {
      if (!presetById(preset)) throw new KernelError("NOT_FOUND", `No layout preset "${preset}".`, `Presets: ${LAYOUT_PRESETS.map((p) => p.id).join(", ")}.`);
      useStudioLayout.getState().setPreset(preset);
    },
  );

  ctx.commands.register(
    {
      name: "setSplit",
      risk: "change",
      title: "Resize a Studio split",
      description: "Set the fractions of one split of the layout tree (path = child indexes from the root; sizes = one fraction per child, normalised to sum 1, none below 0.1). A divider drag commits this once on release.",
      params: z.object({ path: z.array(z.number().int().min(0)).describe("child indexes from the root to the split; [] = the root split"), sizes: z.array(z.number().positive()).min(2).describe("one fraction per child") }),
      ...viewing,
    },
    ({ path, sizes }) => {
      try {
        useStudioLayout.getState().setSplit(path, sizes);
      } catch (e) {
        throw new KernelError("BAD_PARAMS", e instanceof Error ? e.message : String(e), "studio.getLayout shows the tree.");
      }
    },
  );

  ctx.commands.register(
    {
      name: "swapPanes",
      risk: "change",
      title: "Swap two Studio panes",
      description: "The two panes trade places in the layout (dragging a pane's title onto another pane does this).",
      params: z.object({ a: paneId, b: paneId }),
      ...viewing,
    },
    ({ a, b }) => useStudioLayout.getState().swap(a, b),
  );
}
