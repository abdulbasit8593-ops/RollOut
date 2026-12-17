/**
 * The category seam (FR-PLN-07). Which project categories a person may open is decided by the
 * playbooks: a playbook names the categories it makes ads for (`projectCategories`). Core may not import
 * the production plugin, so core owns THIS seam with an empty default; the plugin's `activate()` fills it
 * (`setPlaybookCategories`) and its disposer clears it. `ENABLED_CATEGORIES` (types.ts) stays the base
 * list that is always open; `enabledCategories()` is that list plus what the playbooks add.
 */
import { ENABLED_CATEGORIES, PROJECT_CATEGORIES, type ProjectCategory } from "./types";

let fromPlaybooks: readonly string[] = [];

/** Fill the seam with the category names of the shipped playbooks (names that are not project categories are ignored). Returns the disposer that clears it. */
export function setPlaybookCategories(names: readonly string[]): () => void {
  const mine = [...names];
  fromPlaybooks = mine;
  return () => {
    if (fromPlaybooks === mine) fromPlaybooks = [];
  };
}

/** The categories a project may be created in now: the base list and every category a playbook opens. */
export function enabledCategories(): ReadonlySet<ProjectCategory> {
  const out = new Set<ProjectCategory>(ENABLED_CATEGORIES);
  for (const c of PROJECT_CATEGORIES) if (fromPlaybooks.includes(c)) out.add(c);
  return out;
}
