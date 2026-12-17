/**
 * project.* — the outer shell. Bodies live in projects/projectsStore.ts and
 * state/controller.ts (enterProject / leaveProject).
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { useProjects } from "../../projects/projectsStore";
import { enabledCategories } from "../../projects/categorySource";
import { PROJECT_CATEGORIES } from "../../projects/types";
import { enterProject, leaveProject } from "../../state/controller";
import { reg } from "../define";

const projectId = z.string().describe("project id (proj_…)");

function requireProject(id: string) {
  const p = useProjects.getState().projects[id];
  if (!p) throw new KernelError("NOT_FOUND", `No project "${id}".`, "The project gate lists the projects; ids start with proj_.");
  return p;
}

export function registerProjectCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "project.list",
      risk: "read",
      title: "List projects",
      description: "Every project on this computer (newest opened first) and which one is open. Works on the project gate — an agent calls it before project.enter.",
      params: z.object({}),
      result: z.object({
        projects: z.array(z.object({ id: z.string(), name: z.string(), category: z.string(), createdAt: z.number(), lastOpenedAt: z.number() })),
        activeId: z.string().nullable().describe("the open project, or null on the gate"),
      }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    () => {
      const st = useProjects.getState();
      const projects = Object.values(st.projects)
        .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
        .map((p) => ({ id: p.id, name: p.name, category: p.category, createdAt: p.createdAt, lastOpenedAt: p.lastOpenedAt }));
      return { projects, activeId: st.activeId };
    },
  );

  reg(
    bus,
    {
      name: "project.enter",
      risk: "change",
      title: "Open project",
      description: "Open a project: its last canvas loads (or a first one is created) and the Canvas tab shows.",
      params: z.object({ projectId }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async ({ projectId }) => {
      requireProject(projectId);
      if (useProjects.getState().activeId !== null) await leaveProject(); // autosave the open canvas and reset the store first
      useProjects.getState().openProject(projectId); // sets activeId — enterProject alone leaves the gate showing
      await enterProject(projectId);
    },
  );

  reg(
    bus,
    {
      name: "project.create",
      risk: "change",
      title: "New project",
      description: "Create a project (does not open it — call project.enter next). Only the enabled categories are accepted.",
      params: z.object({ name: z.string().describe("project name; empty becomes Untitled project"), category: z.enum(PROJECT_CATEGORIES).describe("project category") }),
      result: z.object({ projectId: z.string().describe("the new project id") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async ({ name, category }) => {
      const id = await useProjects.getState().createProject(name, category);
      if (id === null) {
        throw new KernelError("CATEGORY_DISABLED", `The "${category}" lane is not open yet.`, `Enabled categories: ${[...enabledCategories()].join(", ")}.`);
      }
      return { projectId: id };
    },
  );

  reg(
    bus,
    {
      name: "project.delete",
      risk: "change",
      title: "Delete project",
      description: "Delete a project AND its canvases and documents. Destructive; not undoable.",
      params: z.object({ projectId }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async ({ projectId }) => {
      requireProject(projectId);
      if (useProjects.getState().activeId === projectId) {
        throw new KernelError("PROJECT_OPEN", "That project is open right now.", "Run project.leave first, then delete it from the gate.");
      }
      await useProjects.getState().deleteProject(projectId);
    },
  );

  reg(
    bus,
    { name: "project.leave", risk: "change", title: "Back to projects", description: "Autosave and return to the project gate.", params: z.object({}), undo: "none", availableWhen: "projectOpen", agentVisible: true },
    () => leaveProject(),
  );
}
