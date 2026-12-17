/**
 * recipes.* (Phase 10, P10.4): saved command sequences. `apply` replays steps
 * through the CHILD dispatch (cctx.dispatch), so every step inherits the
 * caller's source — an agent-applied recipe shows each step with the ⚡ badge,
 * and each mutating step takes its own snapshot (recipe = N snapshots, an
 * accepted deviation logged in chapter 17).
 *
 * `save` captures the last N successful entries of the ACTION LOG. The log
 * stores SUMMARIZED params (strings cut at 200 chars, secret-named keys as
 * "<secret>"), so the save refuses any step that carries "<secret>" — a
 * replayed masked secret would corrupt data (C30-adjacent; handbook caveat).
 */
import { z } from "zod";
import { KernelError } from "../../kernel/protocol/errors";
import { roleAllows } from "../../kernel/protocol/agentRoles";
import type { Recipe, RecipesPersistence } from "../../kernel/services/recipesStore";
import { applyTemplate, BUILT_IN_RECIPES, createIdbRecipesPersistence, expandBuiltIn, templateParams } from "../../kernel/services/recipesStore";
import type { CommandBus } from "../../kernel/commands/bus";
import { newId } from "../../utils/ids";
import { reg } from "../define";

const RecipeCardSchema = z.object({
  id: z.string(),
  name: z.string(),
  params: z.array(z.string()).describe("placeholder names the steps reference"),
  steps: z.number().describe("step count (0 for a built-in — it expands at apply time)"),
  builtIn: z.boolean(),
});

const FailedStepSchema = z.object({
  index: z.number().describe("1-based step that failed"),
  name: z.string(),
  error: z.record(z.string(), z.unknown()),
});

/** The exact marker shapes summarizeParams (actionLog.ts) writes. */
const SUMMARY_MARK_RE = /… \(\+\d+ (?:chars|more)\)/;
function hasSummaryMarks(v: unknown): boolean {
  if (typeof v === "string") return SUMMARY_MARK_RE.test(v) || v === "{…}" || /^\[\d+ items\]$/.test(v);
  if (Array.isArray(v)) return v.some(hasSummaryMarks);
  if (v !== null && typeof v === "object") return Object.values(v as Record<string, unknown>).some(hasSummaryMarks);
  return false;
}

export function registerRecipesCommands(bus: CommandBus, persistence: RecipesPersistence = createIdbRecipesPersistence()): void {
  const findStored = async (id: string): Promise<Recipe | undefined> => (await persistence.getAll()).find((r) => r.id === id);

  reg(
    bus,
    {
      name: "recipes.list",
      risk: "read",
      title: "List recipes",
      description: "Every recipe — built-ins plus saved ones — with its placeholder params. Apply one with recipes.apply.",
      params: z.object({}),
      result: z.array(RecipeCardSchema),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async () => {
      const stored = (await persistence.getAll()).sort((a, b) => a.createdAt - b.createdAt);
      return [...BUILT_IN_RECIPES, ...stored].map((r) => ({
        id: r.id,
        name: r.name,
        params: r.params,
        steps: r.steps.length,
        builtIn: r.builtIn === true,
      }));
    },
  );

  reg(
    bus,
    {
      name: "recipes.apply",
      risk: "change",
      title: "Apply recipe",
      description:
        "Replay a recipe's steps in order, substituting {{param}} placeholders from params ({{$N.field}} reads step N's result). Stops on the first failing step and reports it. Steps needing an open canvas fail NOT_AVAILABLE when only a project is open; an agent caller may only replay agent-visible steps its role allows.",
      params: z.object({
        id: z.string().describe("recipe id from recipes.list"),
        params: z.record(z.string(), z.unknown()).optional().describe("values for the recipe's placeholders"),
      }),
      result: z.object({
        completed: z.number().describe("steps that succeeded"),
        total: z.number(),
        failed: FailedStepSchema.optional(),
      }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ id, params }, cctx) => {
      const values = params ?? {};
      const builtIn = BUILT_IN_RECIPES.find((r) => r.id === id);
      const steps = builtIn ? expandBuiltIn(id, values) : (await findStored(id))?.steps;
      if (!steps) throw new KernelError("NOT_FOUND", `No recipe "${id}".`, "recipes.list shows what exists.");
      const results: unknown[] = [];
      const failedAt = (i: number, name: string, error: Record<string, unknown>) => ({
        completed: i,
        total: steps.length,
        failed: { index: i + 1, name, error },
      });
      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        // THE escalation guard (review round): a recipe replayed by an agent may
        // only contain agent-visible commands — recipes.save captures the USER'S
        // action log, so without this check an agent could launder any UI-only
        // command (pickers, engine.setMode…) past the dispatch tool's gate.
        if (cctx.source === "agent" && bus.getSpec(step.name)?.agentVisible !== true) {
          return failedAt(i, step.name, { code: "FORBIDDEN", message: `"${step.name}" is not agent-dispatchable` });
        }
        // The same wall for the caller's ROLE (FR-CHK-09): a recipe may hold steps a person or another session ran, so a
        // planner must not replay plan.generate, nor a maker plan.patch, through it. The words are the agent door's own.
        const role = cctx.agent?.role ?? null;
        const risk = bus.getSpec(step.name)?.risk ?? "change";
        if (role !== null && !roleAllows(role, step.name, risk)) {
          return failedAt(i, step.name, {
            code: "FORBIDDEN",
            message: `This connection is the ${role}; a ${role} may not run ${step.name} (${risk}).`,
            detail: `Step ${i + 1} of ${steps.length} of the recipe; the steps before it ran.`,
            meaning: `The ${role} role limits what this connection may dispatch, inside a recipe too.`,
            next: `Leave ${step.name} to a person or to a connection with another role (open a new connection, then briefing { role }).`,
          });
        }
        // A missing param mid-recipe reports the SAME partial-progress shape a
        // failing step does — steps 1..i already ran and the caller must know.
        let resolved: unknown;
        try {
          resolved = applyTemplate(step.params, values, results);
        } catch (e) {
          const k = e instanceof KernelError ? { code: e.code, message: e.message, ...(e.detail ? { detail: e.detail } : {}) } : { code: "MISSING_PARAM", message: String(e) };
          return failedAt(i, step.name, k);
        }
        const r = await cctx.dispatch(step.name, resolved);
        if (!r.ok) {
          return failedAt(i, step.name, { ...r.error });
        }
        results.push(r.value);
      }
      return { completed: steps.length, total: steps.length };
    },
  );

  reg(
    bus,
    {
      name: "recipes.save",
      risk: "change",
      title: "Save recipe from log",
      description:
        "Save the last N successful actions (from the action log) as a replayable recipe. Refuses steps whose params carry a masked <secret> or were shortened by the log (strings over 200 chars) — replaying either would corrupt data.",
      params: z.object({
        name: z.string().min(1).describe("recipe name"),
        count: z.number().int().min(1).max(50).describe("how many recent actions to capture"),
      }),
      result: z.object({ id: z.string(), steps: z.number() }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ name, count }) => {
      const entries = bus.actionLog
        .entries()
        .filter((e) => e.ok && !e.name.startsWith("recipes."))
        .slice(-count);
      if (entries.length === 0) {
        throw new KernelError("NOTHING_TO_SAVE", "The action log has no successful actions to capture.", "Do the actions first, then save them as a recipe.");
      }
      const steps = entries.map((e) => ({ name: e.name, params: e.params ?? {} }));
      if (JSON.stringify(steps).includes('"<secret>"')) {
        throw new KernelError(
          "SECRET_IN_PARAMS",
          "A captured step carries a masked secret — replaying it would write the mask, not the secret.",
          "Save a shorter range that skips the secret-bearing action.",
        );
      }
      // The action log stores SUMMARIZED params (strings cut at 200 chars,
      // arrays at 5, depth at 3, each with a marker). Replaying a marker writes
      // the marker text into real data — refuse, like the secret mask above.
      if (steps.some((s) => hasSummaryMarks(s.params))) {
        throw new KernelError(
          "SUMMARIZED_PARAMS",
          "A captured step's params were shortened by the log — replaying them would write the shortened text, not the original.",
          "Save a range that skips the long-param action, or redo it with values under 200 characters.",
        );
      }
      const recipe: Recipe = { id: newId("recipe"), name, params: templateParams(steps), steps, createdAt: Date.now() };
      await persistence.put(recipe);
      return { id: recipe.id, steps: steps.length };
    },
  );

  reg(
    bus,
    {
      name: "recipes.delete",
      risk: "change",
      title: "Delete recipe",
      description: "Delete a saved recipe. Built-ins cannot be deleted.",
      params: z.object({ id: z.string().describe("recipe id from recipes.list") }),
      result: z.object({ removed: z.boolean() }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async ({ id }) => {
      if (BUILT_IN_RECIPES.some((r) => r.id === id)) {
        throw new KernelError("REJECTED", `"${id}" is built-in and cannot be deleted.`);
      }
      const existing = await findStored(id);
      if (!existing) return { removed: false };
      await persistence.delete(id);
      return { removed: true };
    },
  );
}
