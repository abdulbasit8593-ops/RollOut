/**
 * The Flow PROJECT door (2026-10-11, the owner's MCP test): a blank `projectId`
 * failed every generation with "Not inside a Flow project" while FlowPilot sat
 * on its home page, and nothing but Settings could pin one. `flow.listProjects`
 * reads FlowPilot's project list (`GET /api/project-list` — the current
 * account's projects); `flow.useProject` pins one through the plugin's own
 * setting (`google-flow-nodes.projectId`, not dangerous — the settings watcher
 * re-applies it at once), verified against the list when FlowPilot answers.
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import { GenApiError } from "../gen-kit/transport";
import { fetchJson, requireConfig } from "./client";
import { getFlowConfig, setFlowConfig } from "./config";

interface WireProject {
  projectId?: string;
  name?: string;
  archived?: boolean;
  stale?: boolean;
  generationCount?: number;
  updatedAt?: string | number;
}

const ProjectView = z.object({
  projectId: z.string(),
  name: z.string(),
  archived: z.boolean(),
  generationCount: z.number().optional(),
  updatedAt: z.union([z.string(), z.number()]).optional(),
});
export type FlowProjectView = z.infer<typeof ProjectView>;

/** FlowPilot's list as the app reads it (an envelope `{ success, projects }` or a bare array — the guide shows the rows, not the wrapper) */
export async function listFlowProjects(): Promise<FlowProjectView[]> {
  const { baseUrl } = requireConfig();
  const res = await fetchJson<{ success: boolean; error?: string; projects?: WireProject[] }>(`${baseUrl}/api/project-list`);
  const rows: WireProject[] = Array.isArray(res as unknown) ? (res as unknown as WireProject[]) : (res.projects ?? []);
  return rows
    .filter((p): p is WireProject & { projectId: string } => typeof p.projectId === "string" && p.projectId.length > 0)
    .map((p) => ({
      projectId: p.projectId,
      name: typeof p.name === "string" && p.name ? p.name : p.projectId,
      archived: p.archived === true,
      ...(typeof p.generationCount === "number" ? { generationCount: p.generationCount } : {}),
      ...(p.updatedAt !== undefined ? { updatedAt: p.updatedAt } : {}),
    }));
}

export function registerFlowProjectCommands(ctx: PluginContext): void {
  ctx.commands.register(
    {
      name: "listProjects",
      risk: "outward",
      title: "List Google Flow projects",
      description: "The Google Flow projects FlowPilot knows for the signed-in account (name, id, archived, generation count) and which one this app pins (google-flow-nodes.projectId; blank = whatever page FlowPilot is on — a generation fails with \"Not inside a Flow project\" when that is the home page). Pin one with flow.useProject.",
      params: z.object({}),
      result: z.object({ projects: z.array(ProjectView), pinned: z.string().nullable().describe("the pinned project id, or null") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async () => {
      const { projectId } = requireConfig();
      return { projects: await listFlowProjects(), pinned: projectId || null };
    },
  );

  ctx.commands.register(
    {
      name: "useProject",
      risk: "outward",
      title: "Use a Google Flow project",
      description: "Pin every generation, upload and download to ONE Google Flow project (the plugin's projectId setting; an empty id unpins — FlowPilot's open page decides again). Checked against flow.listProjects when FlowPilot answers; when it does not, the id is pinned unverified and the result says so.",
      params: z.object({ projectId: z.string().describe("a project id from flow.listProjects; empty = unpin") }),
      result: z.object({ projectId: z.string().nullable(), name: z.string().nullable().describe("the project's name when FlowPilot knew it"), verified: z.boolean().describe("false when FlowPilot could not be asked") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async ({ projectId }) => {
      const id = projectId.trim();
      if (!id) {
        await ctx.settings.set("projectId", "");
        setFlowConfig({ ...getFlowConfig(), projectId: "" }); // at once — the settings watcher says the same a tick later
        return { projectId: null, name: null, verified: true };
      }
      let name: string | null = null;
      let verified = false;
      try {
        const projects = await listFlowProjects();
        const hit = projects.find((p) => p.projectId === id);
        if (!hit) {
          throw new KernelError("NOT_FOUND", `FlowPilot knows no project "${id}".`, `Known: ${projects.map((p) => `${p.name} (${p.projectId})`).join(", ") || "none — sign in to Flow and run flow.listProjects again"}.`);
        }
        name = hit.name;
        verified = true;
      } catch (e) {
        if (e instanceof KernelError) throw e;
        if (!(e instanceof GenApiError)) throw e;
        ctx.log.warn(`flow.useProject: pinning "${id}" unverified — FlowPilot did not answer (${e.message})`);
      }
      await ctx.settings.set("projectId", id);
      setFlowConfig({ ...getFlowConfig(), projectId: id });
      return { projectId: id, name, verified };
    },
  );
}
