/**
 * plan.importKit: read a finished kit folder (folder standard project/1),
 * import it as a read-only plan of record and store the plan, its takes and
 * its marks through the one plan repository.
 */
import { z } from "zod";
import type { PluginContext } from "../../../kernel/plugins/context";
import { KernelError } from "../../../kernel/protocol/errors";
import { newId } from "../../../kernel/protocol/ids";
import type { PlanRepo } from "../repo";
import { importKit } from "./importKit";
import { readKit } from "./readKit";

const ReportSchema = z.object({
  mediaRecords: z.number().int().describe("media records the kit lists (media.json)"),
  takes: z.number().int().describe("takes made — one for every media record"),
  missingFiles: z.number().int().describe("takes whose file the kit says is missing (kept, status missing)"),
  marks: z.number().int().describe("decisions in the kit's marks.json (each key is one; their history becomes more marks)"),
  slots: z.record(z.string(), z.number().int()).describe("slots made, by kind"),
  references: z.number().int().describe("references made from the kit's @names"),
  warnings: z.array(z.string()).describe("what the importer guessed or could not place"),
});

export function registerKitCommands(ctx: PluginContext, repo: PlanRepo): void {
  ctx.commands.register(
    {
      name: "plan.importKit",
      risk: "change",
      title: "Import a finished kit",
      description: "Read a finished kit folder (folder standard project/1: project.json, media.json, plan/, review/) and import it as a READ-ONLY plan of record in the open project: every media record becomes a take (a missing file a missing take), the kit's marks keep their history and notes, its script counts as confirmed and every gate is passed. Returns the plan id and a report of what was found and guessed.",
      params: z.object({ path: z.string().min(1).describe("the kit folder, an absolute path (it is only read, never changed)") }),
      result: z.object({ planId: z.string().describe("the imported plan's id"), report: ReportSchema }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ path }) => {
      const projectId = ctx.project.current();
      if (!projectId) throw new KernelError("NOT_AVAILABLE", "Open a project first.", "Plans belong to a project: open one (project.enter), then retry.");
      const files = await readKit(path);
      const now = Date.now();
      const imported = importKit(files, { planId: newId("plan"), projectId, root: path, now, newId: () => newId("id") });
      const stored = await repo.putPlan(imported.plan);
      await repo.putTakes(imported.takes);
      await repo.putMarks(imported.marks);
      return { planId: stored.id, report: imported.report };
    },
  );
}
