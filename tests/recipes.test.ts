/**
 * Recipes (Phase 10, P10.4): the broll-kernel v4 store, the {{param}} /
 * {{$N.path}} templating, and the four recipes.* commands — apply's
 * stop-on-failure and source pass-through, save's <secret> refusal, and the
 * undeletable built-in.
 */
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { createCommandBus } from "../src/kernel/commands/bus";
import { closeKernelDb, KERNEL_DB_VERSION, KERNEL_STORES, openKernelDb } from "../src/kernel/services/kernelDb";
import type { Recipe, RecipesPersistence } from "../src/kernel/services/recipesStore";
import {
  applyTemplate,
  BUILT_IN_RECIPES,
  createIdbRecipesPersistence,
  expandBuiltIn,
  templateParams,
} from "../src/kernel/services/recipesStore";
import { registerRecipesCommands } from "../src/commands/defs/recipes";
import { reg } from "../src/commands/define";

const fakePersistence = () => {
  const map = new Map<string, Recipe>();
  const p: RecipesPersistence = {
    getAll: async () => [...map.values()],
    put: async (r) => void map.set(r.id, r),
    delete: async (id) => void map.delete(id),
  };
  return { p, map };
};

/** A bus with everything available plus tiny target commands to replay. */
function makeBus(persistence: RecipesPersistence) {
  const bus = createCommandBus();
  bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });
  const used: unknown[] = [];
  let made = 0;
  reg(
    bus,
    { name: "t.make", title: "make", description: "makes a node", params: z.object({}), result: z.object({ nodeId: z.string() }), undo: "none", availableWhen: "always", agentVisible: true },
    () => ({ nodeId: `n${++made}` }),
  );
  reg(
    bus,
    { name: "t.use", title: "use", description: "uses a node", params: z.object({ id: z.string().optional(), p: z.string().optional() }), undo: "none", availableWhen: "always", agentVisible: true },
    (params) => void used.push(params),
  );
  reg(
    bus,
    { name: "t.boom", title: "boom", description: "always fails", params: z.object({}), undo: "none", availableWhen: "always", agentVisible: true },
    () => {
      throw new Error("boom");
    },
  );
  reg(
    bus,
    { name: "t.secretish", title: "secretish", description: "params carry a secret-named key", params: z.object({ token: z.string() }), undo: "none", availableWhen: "always", agentVisible: true },
    () => undefined,
  );
  const hiddenRan: unknown[] = [];
  reg(
    bus,
    { name: "t.hidden", title: "hidden", description: "a UI-only command", params: z.object({}), undo: "none", availableWhen: "always", agentVisible: false },
    () => void hiddenRan.push(1),
  );
  registerRecipesCommands(bus, persistence);
  return { bus, used, hiddenRan };
}

describe("recipes store (broll-kernel v4)", () => {
  it("bumps the kernel DB to v4 with a recipes store, and the adapter round-trips", async () => {
    expect(KERNEL_DB_VERSION).toBe(6); // Phase 12 bumped for the history stores, the harness for the ledger; recipes rode v4
    expect(KERNEL_STORES.recipes).toBe("recipes");
    const db = await openKernelDb();
    expect(db.objectStoreNames.contains("recipes")).toBe(true);
    const p = createIdbRecipesPersistence();
    const r: Recipe = { id: "recipe_x", name: "X", params: [], steps: [{ name: "t.make", params: {} }], createdAt: 1 };
    await p.put(r);
    expect(await p.getAll()).toEqual([r]);
    await p.delete("recipe_x");
    expect(await p.getAll()).toEqual([]);
    await closeKernelDb();
  });
});

describe("templating", () => {
  it("an exact placeholder substitutes the raw value of ANY type; embedded ones interpolate as text", () => {
    expect(applyTemplate({ n: "{{count}}" }, { count: 5 }, [])).toEqual({ n: 5 });
    expect(applyTemplate({ deep: { list: ["{{flag}}"] } }, { flag: true }, [])).toEqual({ deep: { list: [true] } });
    expect(applyTemplate("make {{thing}} now", { thing: "tea" }, [])).toBe("make tea now");
  });

  it("{{$N.path}} drills into an earlier step's result", () => {
    expect(applyTemplate({ id: "{{$1.nodeId}}" }, {}, [{ nodeId: "n7" }])).toEqual({ id: "n7" });
    expect(applyTemplate("node {{$2.a.b}}", {}, [{}, { a: { b: 9 } }])).toBe("node 9");
  });

  it("a missing param or a forward/bad $ref is MISSING_PARAM", () => {
    expect(() => applyTemplate("{{nope}}", {}, [])).toThrowError(expect.objectContaining({ code: "MISSING_PARAM" }));
    expect(() => applyTemplate("{{$1.x}}", {}, [])).toThrowError(expect.objectContaining({ code: "MISSING_PARAM" }));
    expect(() => applyTemplate("{{$1.missing}}", {}, [{ nodeId: "n1" }])).toThrowError(expect.objectContaining({ code: "MISSING_PARAM" }));
  });

  it("templateParams lists {{param}} names (sorted, unique) and ignores $refs", () => {
    const steps = [
      { name: "a.b", params: { x: "{{beta}}", y: ["{{alpha}} and {{beta}}", "{{$1.nodeId}}"] } },
    ];
    expect(templateParams(steps)).toEqual(["alpha", "beta"]);
  });

  it("expandBuiltIn(imageBatch) makes add/prompt/run triplets with correct $refs, clamped 1..8", () => {
    const six = expandBuiltIn("recipe.imageBatch", { prompt: "cat", count: 2 });
    expect(six.map((s) => s.name)).toEqual([
      "canvas.addGenerator", "canvas.commitPrompt", "gen.run",
      "canvas.addGenerator", "canvas.commitPrompt", "gen.run",
    ]);
    expect(six[1].params).toEqual({ nodeId: "{{$1.nodeId}}", prompt: "{{prompt}}" });
    expect(six[5].params).toEqual({ genId: "{{$4.nodeId}}" });
    expect(expandBuiltIn("recipe.imageBatch", { count: 0 })).toHaveLength(3);
    expect(expandBuiltIn("recipe.imageBatch", { count: 99 })).toHaveLength(24);
    expect(() => expandBuiltIn("recipe.ghost", {})).toThrowError(expect.objectContaining({ code: "NOT_FOUND" }));
  });
});

describe("recipes.* commands", () => {
  it("list merges built-ins with stored recipes", async () => {
    const { p, map } = fakePersistence();
    const { bus } = makeBus(p);
    map.set("recipe_a", { id: "recipe_a", name: "Mine", params: ["x"], steps: [{ name: "t.use", params: { p: "{{x}}" } }], createdAt: 2 });
    const r = await bus.dispatch("recipes.list", {});
    if (!r.ok) throw new Error("list failed");
    expect(r.value).toEqual([
      { id: "recipe.imageBatch", name: "Image batch", params: ["prompt", "count"], steps: 0, builtIn: true },
      { id: "recipe_a", name: "Mine", params: ["x"], steps: 1, builtIn: false },
    ]);
  });

  it("apply runs steps in order, feeds earlier results into later $refs, and inherits the caller's source", async () => {
    const { p, map } = fakePersistence();
    const { bus, used } = makeBus(p);
    map.set("recipe_chain", {
      id: "recipe_chain",
      name: "Chain",
      params: ["x"],
      steps: [
        { name: "t.make", params: {} },
        { name: "t.use", params: { id: "{{$1.nodeId}}", p: "{{x}}" } },
      ],
      createdAt: 1,
    });
    const r = await bus.dispatch("recipes.apply", { id: "recipe_chain", params: { x: "hi" } }, { source: "agent" });
    if (!r.ok) throw new Error(`apply failed: ${r.error.message}`);
    expect(r.value).toEqual({ completed: 2, total: 2 });
    expect(used).toEqual([{ id: "n1", p: "hi" }]);
    const stepEntries = bus.actionLog.entries().filter((e) => e.name.startsWith("t."));
    expect(stepEntries.map((e) => e.source)).toEqual(["agent", "agent"]);
  });

  it("apply stops on the first failing step and reports it without running the rest", async () => {
    const { p, map } = fakePersistence();
    const { bus, used } = makeBus(p);
    map.set("recipe_bad", {
      id: "recipe_bad",
      name: "Bad",
      params: [],
      steps: [{ name: "t.make", params: {} }, { name: "t.boom", params: {} }, { name: "t.use", params: {} }],
      createdAt: 1,
    });
    const r = await bus.dispatch("recipes.apply", { id: "recipe_bad" });
    if (!r.ok) throw new Error("the boundary itself should succeed");
    expect(r.value).toMatchObject({ completed: 1, total: 3, failed: { index: 2, name: "t.boom" } });
    expect(used).toEqual([]);
    const unknown = await bus.dispatch("recipes.apply", { id: "recipe_ghost" });
    expect(!unknown.ok && unknown.error.code).toBe("NOT_FOUND");
  });

  it("the built-in imageBatch applies end to end (expanded steps hit real-ish commands)", async () => {
    const { p } = fakePersistence();
    const { bus } = makeBus(p);
    // stand-ins for the canvas/gen commands the built-in names
    const prompts: unknown[] = [];
    reg(
      bus,
      { name: "canvas.addGenerator", title: "t", description: "t", params: z.object({ kind: z.string() }), result: z.object({ nodeId: z.string() }), undo: "none", availableWhen: "always", agentVisible: true },
      (() => {
        let n = 0;
        return () => ({ nodeId: `g${++n}` });
      })(),
    );
    reg(
      bus,
      { name: "canvas.commitPrompt", title: "t", description: "t", params: z.object({ nodeId: z.string(), prompt: z.string() }), undo: "none", availableWhen: "always", agentVisible: true },
      (params) => void prompts.push(params),
    );
    reg(
      bus,
      { name: "gen.run", title: "t", description: "t", params: z.object({ genId: z.string() }), undo: "none", availableWhen: "always", agentVisible: true },
      () => undefined,
    );
    const r = await bus.dispatch("recipes.apply", { id: "recipe.imageBatch", params: { prompt: "a red fox", count: 2 } });
    if (!r.ok) throw new Error(`imageBatch failed: ${r.error.message}`);
    expect(r.value).toEqual({ completed: 6, total: 6 });
    expect(prompts).toEqual([
      { nodeId: "g1", prompt: "a red fox" },
      { nodeId: "g2", prompt: "a red fox" },
    ]);
  });

  it("an agent-applied recipe may only replay agent-visible steps (the escalation guard); a UI apply may replay anything", async () => {
    const { p, map } = fakePersistence();
    const { bus, hiddenRan } = makeBus(p);
    map.set("recipe_mix", {
      id: "recipe_mix",
      name: "Mix",
      params: [],
      steps: [{ name: "t.make", params: {} }, { name: "t.hidden", params: {} }],
      createdAt: 1,
    });
    const asAgent = await bus.dispatch("recipes.apply", { id: "recipe_mix" }, { source: "agent" });
    if (!asAgent.ok) throw new Error("the boundary itself should succeed");
    expect(asAgent.value).toMatchObject({ completed: 1, total: 2, failed: { index: 2, name: "t.hidden", error: { code: "FORBIDDEN" } } });
    expect(hiddenRan).toHaveLength(0);
    const asUi = await bus.dispatch("recipes.apply", { id: "recipe_mix" }); // default source "ui"
    expect(asUi.ok && asUi.value).toEqual({ completed: 2, total: 2 });
    expect(hiddenRan).toHaveLength(1);
  });

  it("a missing template param mid-recipe reports the same partial-progress shape a failing step does", async () => {
    const { p, map } = fakePersistence();
    const { bus, used } = makeBus(p);
    map.set("recipe_gap", {
      id: "recipe_gap",
      name: "Gap",
      params: ["x"],
      steps: [{ name: "t.make", params: {} }, { name: "t.use", params: { p: "{{x}}" } }],
      createdAt: 1,
    });
    const r = await bus.dispatch("recipes.apply", { id: "recipe_gap", params: {} });
    if (!r.ok) throw new Error("the boundary must not throw — step 1 already ran");
    expect(r.value).toMatchObject({ completed: 1, total: 2, failed: { index: 2, name: "t.use", error: { code: "MISSING_PARAM" } } });
    expect(used).toEqual([]);
  });

  it("save captures the last N ok actions (never recipes.*), and refuses masked secrets", async () => {
    const { p, map } = fakePersistence();
    const { bus } = makeBus(p);
    await bus.dispatch("t.make", {});
    await bus.dispatch("t.boom", {}); // fails — must not be captured
    await bus.dispatch("t.use", { p: "hello" });
    await bus.dispatch("recipes.list", {}); // recipes.* — must not be captured
    const r = await bus.dispatch("recipes.save", { name: "Mine", count: 10 });
    if (!r.ok) throw new Error(`save failed: ${r.error.message}`);
    const saved = [...map.values()].find((x) => x.name === "Mine")!;
    expect(saved.steps.map((s) => s.name)).toEqual(["t.make", "t.use"]);
    expect(saved.steps[1].params).toEqual({ p: "hello" });

    await bus.dispatch("t.secretish", { token: "hunter2" }); // the log masks token → "<secret>"
    const refused = await bus.dispatch("recipes.save", { name: "Leaky", count: 1 });
    expect(!refused.ok && refused.error.code).toBe("SECRET_IN_PARAMS");

    // A >200-char param is TRUNCATED by the log (with a marker) — replaying it
    // would write the marker into real data, so save refuses that too.
    await bus.dispatch("t.use", { p: "y".repeat(250) });
    const truncated = await bus.dispatch("recipes.save", { name: "Longy", count: 1 });
    expect(!truncated.ok && truncated.error.code).toBe("SUMMARIZED_PARAMS");

    const emptyBus = makeBus(fakePersistence().p).bus;
    const empty = await emptyBus.dispatch("recipes.save", { name: "Nothing", count: 5 });
    expect(!empty.ok && empty.error.code).toBe("NOTHING_TO_SAVE");
  });

  it("FP1-1 review round: the built-in recipe against the REAL core registry (no stand-in schemas) — and a LEGACY saved recipe still replays", async () => {
    const { registerCoreCommands } = await import("../src/commands/registerCore");
    const { canvasStore } = await import("../src/state/canvasStore");
    const { useProjects } = await import("../src/projects/projectsStore");
    const { runRegistry } = await import("../src/kernel/runs/runRegistry");
    const { SCHEMA_VERSION } = await import("../src/types");
    const real = createCommandBus();
    registerCoreCommands(real);
    real.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });
    runRegistry.reset();
    useProjects.setState({ activeId: "p-recipes" });
    canvasStore.getState().loadDoc({ schemaVersion: SCHEMA_VERSION, id: "c-recipes", name: "r", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });

    // the stand-in test above proves the ENGINE; this proves the SCHEMAS — the
    // expanded v6 step params must parse against the real zod enums
    const r = await real.dispatch("recipes.apply", { id: "recipe.imageBatch", params: { prompt: "a real fox", count: 2 } });
    if (!r.ok) throw new Error(`real-bus imageBatch failed: ${r.error.code} ${r.error.message}`);
    expect(r.value).toEqual({ completed: 6, total: 6 });
    const gens = () => canvasStore.getState().nodes.filter((n) => n.type === "flow.imageGen");
    expect(gens()).toHaveLength(2);
    for (const g of gens()) expect((g.data as { prompt?: string }).prompt).toBe("a real fox");

    // a recipe saved BEFORE v6 carries kind "imageGen" — the enum accepts it and
    // the handler normalizes, so the created node is canonical flow.imageGen
    await createIdbRecipesPersistence().put({
      id: "recipe_legacy",
      name: "Legacy",
      params: [],
      steps: [{ name: "canvas.addGenerator", params: { kind: "imageGen", pos: { x: 900, y: 0 } } }],
      createdAt: 1,
    });
    const legacy = await real.dispatch("recipes.apply", { id: "recipe_legacy" });
    if (!legacy.ok) throw new Error(`legacy replay failed: ${legacy.error.code} ${legacy.error.message}`);
    expect(legacy.value).toEqual({ completed: 1, total: 1 });
    expect(gens()).toHaveLength(3); // normalized — no bare "imageGen" node exists
    expect(canvasStore.getState().nodes.some((n) => n.type === "imageGen")).toBe(false);

    // let the placeholder jobs the real gen.run started (2 generators × batch 1)
    // reach a terminal state before the file ends (no leaked timers/handles)
    const deadline = Date.now() + 15000;
    for (;;) {
      const cards = canvasStore.getState().nodes.filter((n) => n.type === "genImage");
      const settled = cards.length >= 2 && cards.every((c) => runRegistry.activeForNode(c.id) === undefined); // the batch run ended (the node status standard: live state is the registry's)
      if (settled) break;
      if (Date.now() > deadline) throw new Error("placeholder jobs never settled");
      await new Promise((res) => setTimeout(res, 50));
    }
  }, 20000);

  it("delete removes a saved recipe, reports a missing one, and refuses built-ins", async () => {
    const { p, map } = fakePersistence();
    const { bus } = makeBus(p);
    map.set("recipe_z", { id: "recipe_z", name: "Z", params: [], steps: [], createdAt: 1 });
    const gone = await bus.dispatch("recipes.delete", { id: "recipe_z" });
    expect(gone.ok && gone.value).toEqual({ removed: true });
    expect(map.size).toBe(0);
    const missing = await bus.dispatch("recipes.delete", { id: "recipe_z" });
    expect(missing.ok && missing.value).toEqual({ removed: false });
    const builtin = await bus.dispatch("recipes.delete", { id: "recipe.imageBatch" });
    expect(!builtin.ok && builtin.error.code).toBe("REJECTED");
    expect(BUILT_IN_RECIPES).toHaveLength(1);
  });
});
