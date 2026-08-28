import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { ENABLED_CATEGORIES, PROJECT_CATEGORIES } from "../src/projects/types";
import { oldestProjectId, useProjects } from "../src/projects/projectsStore";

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
