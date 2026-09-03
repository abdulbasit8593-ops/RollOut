/**
 * Recipes (Phase 10, P10.4): a recipe is a SAVED SEQUENCE of commands —
 * `steps: [{name, params}]` — replayed by `recipes.apply`. Params may contain
 * placeholders:
 *
 *   "{{prompt}}"       → the caller's params.prompt. A string that IS exactly
 *                        one placeholder substitutes the raw value (any JSON
 *                        type); inside a longer string it interpolates as text.
 *   "{{$2.nodeId}}"    → step 2's RESULT drilled by path — how a later step
 *                        uses the node id an earlier step created.
 *
 * Storage: the `recipes` store in `broll-kernel` (v4). Built-in recipes are
 * code-backed (expanded at apply time) and never persisted or deletable.
 * Kernel file: pure logic + the kernel's own DB opener, nothing app-side.
 */
import type { IDBPDatabase } from "idb";
import { KernelError } from "../protocol/errors";
import { KERNEL_STORES, openKernelDb } from "./kernelDb";

export interface RecipeStep {
  name: string;
  params: unknown;
}

export interface Recipe {
  id: string;
  name: string;
  /** Placeholder names the steps reference (informational, shown by recipes.list). */
  params: string[];
  steps: RecipeStep[];
  createdAt: number;
  /** Code-backed (imageBatch): merged into list, expanded at apply, undeletable. */
  builtIn?: boolean;
}

export interface RecipesPersistence {
  getAll(): Promise<Recipe[]>;
  put(r: Recipe): Promise<void>;
  delete(id: string): Promise<void>;
}

export function createIdbRecipesPersistence(
  open: () => Promise<IDBPDatabase> = openKernelDb,
  store: string = KERNEL_STORES.recipes,
): RecipesPersistence {
  return {
    getAll: async () => (await (await open()).getAll(store)) as Recipe[],
    put: async (r) => void (await (await open()).put(store, r, r.id)),
    delete: async (id) => void (await (await open()).delete(store, id)),
  };
}

// ---------------------------------------------------------------------------
// Templating
// ---------------------------------------------------------------------------

const TOKEN_RE = /\{\{\s*([$\w.]+)\s*\}\}/g;
const EXACT_TOKEN_RE = /^\{\{\s*([$\w.]+)\s*\}\}$/;

function resolveToken(token: string, params: Record<string, unknown>, results: readonly unknown[]): unknown {
  if (token.startsWith("$")) {
    const [idxStr, ...path] = token.slice(1).split(".");
    const idx = Number(idxStr);
    if (!Number.isInteger(idx) || idx < 1 || idx > results.length) {
      throw new KernelError(
        "MISSING_PARAM",
        `"{{${token}}}" refers to step ${idxStr}, which has no result yet.`,
        "A $N reference may only point at an EARLIER step of the same recipe.",
      );
    }
    let v: unknown = results[idx - 1];
    for (const key of path) {
      if (v !== null && typeof v === "object" && key in (v as Record<string, unknown>)) {
        v = (v as Record<string, unknown>)[key];
      } else {
        throw new KernelError("MISSING_PARAM", `"{{${token}}}" — step ${idx}'s result has no "${key}".`);
      }
    }
    return v;
  }
  if (!(token in params)) {
    throw new KernelError("MISSING_PARAM", `The recipe needs a "${token}" param.`, `Pass { params: { ${token}: ... } } to recipes.apply.`);
  }
  return params[token];
}

/** Substitute placeholders through a whole params value (recursing into arrays/objects). */
export function applyTemplate(value: unknown, params: Record<string, unknown>, results: readonly unknown[]): unknown {
  if (typeof value === "string") {
    const exact = EXACT_TOKEN_RE.exec(value);
    if (exact) return resolveToken(exact[1], params, results);
    return value.replace(TOKEN_RE, (_m, token: string) => String(resolveToken(token, params, results)));
  }
  if (Array.isArray(value)) return value.map((v) => applyTemplate(v, params, results));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = applyTemplate(v, params, results);
    return out;
  }
  return value;
}

/** The {{param}} names (not $N result refs) a step list references — for recipes.list. */
export function templateParams(steps: readonly RecipeStep[]): string[] {
  const found = new Set<string>();
  const scan = (v: unknown): void => {
    if (typeof v === "string") {
      for (const m of v.matchAll(TOKEN_RE)) if (!m[1].startsWith("$")) found.add(m[1]);
    } else if (Array.isArray(v)) {
      v.forEach(scan);
    } else if (v !== null && typeof v === "object") {
      Object.values(v as Record<string, unknown>).forEach(scan);
    }
  };
  for (const s of steps) scan(s.params);
  return [...found].sort();
}

// ---------------------------------------------------------------------------
// Built-ins
// ---------------------------------------------------------------------------

/** Shown by recipes.list; expanded by expandBuiltIn at apply time. */
export const BUILT_IN_RECIPES: Recipe[] = [
  {
    id: "recipe.imageBatch",
    name: "Image batch",
    params: ["prompt", "count"],
    steps: [],
    createdAt: 0,
    builtIn: true,
  },
];

/**
 * imageBatch: N image generators, each given the prompt and run. Every item is
 * three steps — add, set prompt (via the $N result ref to the fresh nodeId),
 * run — so `count: 2` expands to 6 steps.
 */
export function expandBuiltIn(id: string, params: Record<string, unknown>): RecipeStep[] {
  if (id !== "recipe.imageBatch") {
    throw new KernelError("NOT_FOUND", `No built-in recipe "${id}".`);
  }
  const raw = Number(params.count ?? 3);
  const count = Math.max(1, Math.min(Number.isFinite(raw) ? Math.floor(raw) : 3, 8));
  const steps: RecipeStep[] = [];
  for (let i = 0; i < count; i++) {
    const addIndex = i * 3 + 1; // 1-based index of this item's addGenerator step
    steps.push({ name: "canvas.addGenerator", params: { kind: "flow.imageGen" } });
    steps.push({ name: "canvas.commitPrompt", params: { nodeId: `{{$${addIndex}.nodeId}}`, prompt: "{{prompt}}" } });
    steps.push({ name: "gen.run", params: { genId: `{{$${addIndex}.nodeId}}` } });
  }
  return steps;
}
