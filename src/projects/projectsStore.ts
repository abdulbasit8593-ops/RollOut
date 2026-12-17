/**
 * Projects: their own IndexedDB, an active-project pointer, and the one-time
 * migration that folds pre-project data (canvases, documents) into an
 * auto-created "My project" so nothing anyone made is ever lost.
 */
import { create } from "zustand";
import { openDB, type IDBPDatabase } from "idb";
import { onCanvasLane } from "../state/canvasLane";
import { getStorage } from "../storage/storage";
import { newId } from "../utils/ids";
import { log } from "../plugins/terminal/store";
import { registerDbCloser } from "../kernel/services/databases";
import { enabledCategories } from "./categorySource";
import type { Project, ProjectCategory } from "./types";

let db: Promise<IDBPDatabase> | null = null;
function getDb(): Promise<IDBPDatabase> {
  if (!db) {
    db = openDB("broll-projects", 1, {
      upgrade(d) {
        d.createObjectStore("projects", { keyPath: "id" });
      },
    });
  }
  return db;
}
registerDbCloser("broll-projects", async () => {
  const p = db;
  db = null;
  if (p) (await p).close();
});

/** Oldest project = the adoption target for anything unstamped. */
export function oldestProjectId(projects: Record<string, Project>): string | null {
  const list = Object.values(projects).sort((a, b) => a.createdAt - b.createdAt);
  return list[0]?.id ?? null;
}

interface ProjectsState {
  ready: boolean;
  projects: Record<string, Project>;
  activeId: string | null;

  init: () => Promise<void>;
  createProject: (name: string, category: ProjectCategory) => Promise<string | null>;
  openProject: (id: string) => void;
  closeProject: () => void;
  renameProject: (id: string, name: string) => void;
  deleteProject: (id: string) => Promise<void>;
}

export const useProjects = create<ProjectsState>((set, get) => {
  const persist = (id: string) => {
    const p = get().projects[id];
    if (p) void getDb().then((d) => d.put("projects", p));
  };

  return {
    ready: false,
    projects: {},
    activeId: null,

    init: async () => {
      if (get().ready) return;
      const d = await getDb();
      const all = (await d.getAll("projects")) as Project[];
      const map: Record<string, Project> = {};
      for (const p of all) map[p.id] = p;

      // One-time migration: pre-project data gets a home.
      if (all.length === 0) {
        const canvases = await getStorage().listCanvases();
        let docCount = 0;
        try {
          const { openDocsDb } = await import("../docs/docsStore"); // the docs module owns the schema (dynamic: it imports this store)
          const docsDb = await openDocsDb();
          docCount = (await docsDb.getAll("docs")).length;
        } catch {
          docCount = 0;
        }
        if (canvases.length > 0 || docCount > 0) {
          const project: Project = {
            id: newId("proj"),
            name: "My project",
            category: "Ai UGC",
            createdAt: Date.now(),
            lastOpenedAt: 0,
          };
          await d.put("projects", project);
          map[project.id] = project;
          // stamp every orphan canvas
          for (const meta of canvases) {
            if (meta.projectId) continue;
            // C6: the canvas lane orders this load + save with every other canvas write
            await onCanvasLane(async () => {
              const doc = await getStorage().loadCanvas(meta.id);
              if (doc && !doc.projectId) await getStorage().saveCanvas({ ...doc, projectId: project.id });
            });
          }
          log("project", `migrated ${canvases.length} canvas(es) and ${docCount} document(s) into "My project"`);
        }
      }

      set({ ready: true, projects: map });
    },

    createProject: async (name, category) => {
      if (!enabledCategories().has(category)) return null; // the other lanes open later
      const project: Project = {
        id: newId("proj"),
        name: name.trim() || "Untitled project",
        category,
        createdAt: Date.now(),
        lastOpenedAt: Date.now(),
      };
      await getDb().then((d) => d.put("projects", project));
      set((s) => ({ projects: { ...s.projects, [project.id]: project } }));
      log("project", `created "${project.name}" (${category})`);
      return project.id;
    },

    openProject: (id) => {
      const p = get().projects[id];
      if (!p) return;
      set((s) => ({
        activeId: id,
        projects: { ...s.projects, [id]: { ...p, lastOpenedAt: Date.now() } },
      }));
      persist(id);
      log("project", `opened "${p.name}"`);
    },

    closeProject: () => set({ activeId: null }),

    renameProject: (id, name) => {
      const p = get().projects[id];
      if (!p) return;
      set((s) => ({ projects: { ...s.projects, [id]: { ...p, name: name.trim() || p.name } } }));
      persist(id);
    },

    deleteProject: async (id) => {
      const p = get().projects[id];
      if (!p) return;
      // cascade: this project's canvases…
      const storage = getStorage();
      const metas = await storage.listCanvases();
      for (const m of metas) if (m.projectId === id) await storage.deleteCanvas(m.id);
      const index = await storage.getIndex();
      await storage.setIndex({
        order: index.order.filter((cid) => !metas.some((m) => m.id === cid && m.projectId === id)),
        activeId: index.activeId && metas.some((m) => m.id === index.activeId && m.projectId === id) ? null : index.activeId,
      });
      // …and its documents
      try {
        const { openDocsDb } = await import("../docs/docsStore");
        const docsDb = await openDocsDb();
        const docs = (await docsDb.getAll("docs")) as { id: string; projectId?: string }[];
        for (const doc of docs) if (doc.projectId === id) await docsDb.delete("docs", doc.id);
      } catch {
        /* docs db may not exist yet */
      }
      // …and its Studio sequences (Phase 9, L5 — same dynamic-import pattern as the docs cascade)
      try {
        const { deleteSequencesForProject } = await import("../plugins/studio/store");
        await deleteSequencesForProject(id);
      } catch {
        /* the studio db may not exist yet */
      }
      await getDb().then((d) => d.delete("projects", id));
      set((s) => {
        const projects = { ...s.projects };
        delete projects[id];
        return { projects, activeId: s.activeId === id ? null : s.activeId };
      });
      log("project", `deleted "${p.name}" and its canvases/documents/sequences`);
    },
  };
});
