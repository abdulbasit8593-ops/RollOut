import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { ENABLED_CATEGORIES, PROJECT_CATEGORIES } from "../src/projects/types";
import { oldestProjectId, useProjects } from "../src/projects/projectsStore";
import { getStorage } from "../src/storage/storage";
import { SCHEMA_VERSION } from "../src/types";

describe("deleteProject cascade (I10)", () => {
  it("deletes only the project's canvases and index entries; the other project survives", async () => {
    const p = useProjects.getState();
    const a = (await p.createProject("A", "Ai UGC"))!;
    const b = (await p.createProject("B", "Ai UGC"))!;
    const storage = getStorage();
    const mk = (id: string, projectId: string) => ({
      schemaVersion: SCHEMA_VERSION,
      id,
      name: id,
      projectId,
      viewport: { x: 0, y: 0, zoom: 1 },
      nodes: [],
      edges: [],
      updatedAt: 1,
    });
    await storage.saveCanvas(mk("cA1", a));
    await storage.saveCanvas(mk("cA2", a));
    await storage.saveCanvas(mk("cB1", b));
    await storage.setIndex({ order: ["cA1", "cA2", "cB1"], activeId: "cA1" });

    await p.deleteProject(a);

    const ids = (await storage.listCanvases()).map((m) => m.id).sort();
    expect(ids).toEqual(["cB1"]);
    const ix = await storage.getIndex();
    expect(ix.order).toEqual(["cB1"]);
    expect(ix.activeId).toBeNull();
    expect(useProjects.getState().projects[a]).toBeUndefined();
    expect(useProjects.getState().projects[b]).toBeDefined();
  });
});

describe("projects", () => {
  it("lists all nine categories with only Ai UGC enabled", () => {
    expect(PROJECT_CATEGORIES).toHaveLength(9);
    expect(PROJECT_CATEGORIES[0]).toBe("Ai UGC");
    expect(ENABLED_CATEGORIES.has("Ai UGC")).toBe(true);
    expect(ENABLED_CATEGORIES.has("Claymation")).toBe(false);
  });

  it("refuses to create projects in locked categories, creates Ai UGC ones", async () => {
    expect(await useProjects.getState().createProject("Nope", "Claymation")).toBeNull();
    const id = await useProjects.getState().createProject("  Tavio W25  ", "Ai UGC");
    expect(id).not.toBeNull();
    expect(useProjects.getState().projects[id!].name).toBe("Tavio W25");
  });

  it("adoption targets the oldest project", () => {
    const projects = {
      b: { id: "b", name: "B", category: "Ai UGC", createdAt: 5, lastOpenedAt: 0 },
      a: { id: "a", name: "A", category: "Ai UGC", createdAt: 1, lastOpenedAt: 0 },
    } as never;
    expect(oldestProjectId(projects)).toBe("a");
  });
});

describe("the project cascade never leaves an empty docs database behind (Phase 2 review)", () => {
  it("deleteProject before the docs store ever initialised keeps the docs DB usable", async () => {
    const p = useProjects.getState();
    const id = (await p.createProject("Cascade first", "Ai UGC"))!;
    await p.deleteProject(id); // used to openDB("broll-docs", 1) WITHOUT the upgrade → an empty DB with no object stores
    const { useDocs } = await import("../src/docs/docsStore");
    await useDocs.getState().init();
    expect(useDocs.getState().ready).toBe(true);
  });
});
