/** Pure helpers for the Prompts library — unit-tested. */
import { DEFAULT_VERSION_NAMES, type PromptEntry, type PromptFilters } from "./types";

/** "Human", then "Objects", then "Version 3", "Version 4"… */
export function nextVersionName(existing: string[]): string {
  for (const name of DEFAULT_VERSION_NAMES) {
    if (!existing.includes(name)) return name;
  }
  let n = existing.length + 1;
  while (existing.includes(`Version ${n}`)) n++;
  return `Version ${n}`;
}

/** Filter by kind + free text across title, version names and prompt text. */
export function searchPrompts(prompts: PromptEntry[], f: PromptFilters): PromptEntry[] {
  const q = f.query.trim().toLowerCase();
  return prompts
    .filter((p) => {
      if (f.kind !== "all" && p.kind !== f.kind) return false;
      if (!q) return true;
      const hay = [p.title, ...p.versions.flatMap((v) => [v.name, v.text])].join(" ").toLowerCase();
      return hay.includes(q);
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** All images across a prompt's versions, newest version order preserved. */
export function coverImages(p: PromptEntry, max: number): PromptEntry["versions"][number]["images"] {
  return p.versions.flatMap((v) => v.images).slice(0, max);
}
