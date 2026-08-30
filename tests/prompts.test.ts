import { describe, expect, it } from "vitest";
import { coverImages, nextVersionName, searchPrompts } from "../src/plugins/prompts/core";
import type { PromptEntry } from "../src/plugins/prompts/types";

const mk = (over: Partial<PromptEntry>): PromptEntry => ({
  id: "p1",
  title: "Muted iPhone realism",
  kind: "image",
  versions: [
    { id: "v1", name: "Human", text: "overcast light, film grain, off-center", images: [] },
    { id: "v2", name: "Objects", text: "desaturated product on linen", images: [] },
  ],
  createdAt: 0,
  updatedAt: 0,
  ...over,
});

describe("version naming", () => {
  it("walks Human → Objects → Version N", () => {
    expect(nextVersionName([])).toBe("Human");
    expect(nextVersionName(["Human"])).toBe("Objects");
    expect(nextVersionName(["Human", "Objects"])).toBe("Version 3");
    expect(nextVersionName(["Human", "Objects", "Version 3"])).toBe("Version 4");
  });
});

describe("search", () => {
  const prompts = [
    mk({ id: "a", updatedAt: 2 }),
    mk({
      id: "b",
      title: "Claymation mascot",
      kind: "video",
      updatedAt: 5,
      versions: [{ id: "v1", name: "Human", text: "pixar-style clay, soft studio light", images: [] }],
    }),
  ];
  it("filters by kind and matches text inside versions", () => {
    expect(searchPrompts(prompts, { query: "", kind: "video" }).map((p) => p.id)).toEqual(["b"]);
    expect(searchPrompts(prompts, { query: "linen", kind: "all" }).map((p) => p.id)).toEqual(["a"]);
    expect(searchPrompts(prompts, { query: "", kind: "all" }).map((p) => p.id)).toEqual(["b", "a"]);
  });
  it("collects cover images across versions", () => {
    const p = mk({
      versions: [
        { id: "v1", name: "Human", text: "", images: [{ id: "i1", blobKey: "k1", addedAt: 0 }] },
        { id: "v2", name: "Objects", text: "", images: [{ id: "i2", blobKey: "k2", addedAt: 0 }] },
      ],
    });
    expect(coverImages(p, 4).map((i) => i.id)).toEqual(["i1", "i2"]);
  });
});
