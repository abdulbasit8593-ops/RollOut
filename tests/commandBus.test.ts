import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { closestNames, commandBus, createCommandBus, noteSnapshot } from "../src/kernel/commands/bus";
import { createCanvasStore } from "../src/state/canvasStore";
import type { CommandSpec } from "../src/kernel/protocol/commands";

const spec = (name: string, extra: Partial<CommandSpec<unknown, unknown>> = {}): CommandSpec<unknown, unknown> => ({
  name,
  title: name,
  description: `test command ${name}`,
  params: z.object({}).describe("no params"),
  undo: "none",
  agentVisible: true,
  ...extra,
});

describe("command bus — registry", () => {
  it("rejects a bad name and a duplicate registration", () => {
    const bus = createCommandBus();
    expect(() => bus.registerCommand(spec("badname"), () => undefined)).toThrow(/namespace\.verbObject/);
    bus.registerCommand(spec("a.one"), () => undefined);
    expect(() => bus.registerCommand(spec("a.one"), () => undefined)).toThrowError(expect.objectContaining({ code: "COMMAND_EXISTS" }));
  });

  it("unregister removes the command", async () => {
    const bus = createCommandBus();
    const off = bus.registerCommand(spec("a.one"), () => 1);
    expect((await bus.dispatch("a.one")).ok).toBe(true);
    off();
    expect((await bus.dispatch("a.one")).ok).toBe(false);
  });

  it("lists descriptors and filters by availability / agentVisible / namespace", () => {
    const bus = createCommandBus({ availability: () => ({ canvasOpen: false, projectOpen: true }) });
    bus.registerCommand(spec("canvas.undo", { availableWhen: "canvasOpen" }), () => undefined);
    bus.registerCommand(spec("workspace.list", { availableWhen: "projectOpen", agentVisible: false }), () => undefined);
    bus.registerCommand(spec("system.status"), () => undefined);
    expect(bus.listCommands().map((d) => d.name).sort()).toEqual(["canvas.undo", "system.status", "workspace.list"]);
    expect(bus.listCommands({ available: true }).map((d) => d.name).sort()).toEqual(["system.status", "workspace.list"]);
    expect(bus.listCommands({ agentVisible: true }).map((d) => d.name).sort()).toEqual(["canvas.undo", "system.status"]);
    expect(bus.listCommands({ namespace: "canvas" }).map((d) => d.name)).toEqual(["canvas.undo"]);
    expect(bus.listCommands()[0]).toHaveProperty("paramsSchema");
    expect(bus.isAvailable("canvas.undo")).toBe(false);
    expect(bus.isAvailable("system.status")).toBe(true);
    expect(bus.isAvailable("nope.nope")).toBe(false);
  });
});

describe("command bus — dispatch pipeline", () => {
  it("unknown command → UNKNOWN_COMMAND naming the 3 closest matches", async () => {
    const bus = createCommandBus();
    for (const n of ["canvas.undo", "canvas.redo", "canvas.unite", "gen.run"]) bus.registerCommand(spec(n), () => undefined);
    const r = await bus.dispatch("canvas.und");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("UNKNOWN_COMMAND");
    expect(r.error.detail).toContain("canvas.undo");
    expect(r.error.detail).toContain("canvas.redo");
    expect(r.error.detail).toContain("canvas.unite");
    expect(r.error.detail).not.toContain("gen.run");
  });

  it("availableWhen gates on the injected probes — including canvasOpen after a project switch", async () => {
    const probe = { canvasOpen: true, projectOpen: true };
    const bus = createCommandBus({ availability: () => ({ ...probe }) });
    const handler = vi.fn();
    bus.registerCommand(spec("canvas.undo", { availableWhen: "canvasOpen" }), handler);
    bus.registerCommand(spec("project.enter", { availableWhen: "always" }), handler);
    expect((await bus.dispatch("canvas.undo")).ok).toBe(true);
    // the gate window: project closed while the store still holds a canvas (C3) — the probe says closed
    probe.projectOpen = false;
    probe.canvasOpen = false;
    const r = await bus.dispatch("canvas.undo");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("NOT_AVAILABLE");
    expect((await bus.dispatch("project.enter")).ok).toBe(true);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("BAD_PARAMS carries the flattened zod issues; params default to {}", async () => {
    const bus = createCommandBus();
    bus.registerCommand(spec("gen.run", { params: z.object({ genId: z.string().describe("generator id") }) }), (p) => (p as { genId: string }).genId);
    const bad = await bus.dispatch("gen.run", { genId: 5 });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.error.code).toBe("BAD_PARAMS");
      expect(bad.error.detail).toMatch(/genId/);
    }
    const ok = await bus.dispatch("gen.run", { genId: "g1" });
    expect(ok).toMatchObject({ ok: true, value: "g1" });
    const none = await bus.dispatch("gen.run");
    expect(none.ok).toBe(false); // {} is missing genId
  });

  it("boundary snapshot + undo round-trip through a real canvas store", async () => {
    const store = createCanvasStore();
    const bus = createCommandBus({ snapshot: () => store.getState().snapshot() });
    bus.registerCommand(spec("test.addNote", { undo: "boundary" }), () => {
      store.getState().mutate(
        (d) => ({ nodes: [...d.nodes, { id: "t1", type: "text", position: { x: 0, y: 0 }, data: { text: "" } }], edges: d.edges }),
        { snapshot: false },
      );
    });
    expect((await bus.dispatch("test.addNote")).ok).toBe(true);
    expect(store.getState().nodes).toHaveLength(1);
    expect(store.getState().past).toHaveLength(1);
    store.getState().undo();
    expect(store.getState().nodes).toHaveLength(0);
  });

  it("the double-snapshot guard warns only inside the synchronous window of a boundary command", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // the app singleton is what canvasStore.snapshot() consults
    const offB = commandBus.registerCommand(spec("test.boundary", { undo: "boundary" }), () => noteSnapshot());
    const offI = commandBus.registerCommand(spec("test.internal", { undo: "internal" }), () => noteSnapshot());
    await commandBus.dispatch("test.internal");
    expect(warn).not.toHaveBeenCalled();
    await commandBus.dispatch("test.boundary");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("test.boundary");
    noteSnapshot(); // outside any command: silent (the settle-time rearrange case, I5)
    expect(warn).toHaveBeenCalledTimes(1);
    expect(commandBus.getActiveCommand()).toBeNull();
    offB();
    offI();
    warn.mockRestore();
  });

  it("handler throws become ok:false values with the thrown code, and the action log records both outcomes", async () => {
    const bus = createCommandBus();
    bus.registerCommand(spec("a.fails"), () => {
      throw Object.assign(new Error("clip bytes missing"), { code: "NOT_FOUND" });
    });
    bus.registerCommand(spec("a.plain"), () => {
      throw new Error("boom");
    });
    bus.registerCommand(spec("a.works"), async () => "v");
    const f = await bus.dispatch("a.fails");
    expect(f.ok).toBe(false);
    if (!f.ok) expect(f.error).toMatchObject({ code: "NOT_FOUND", message: "clip bytes missing" });
    const p = await bus.dispatch("a.plain");
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.error.code).toBe("INTERNAL");
    const w = await bus.dispatch("a.works", {}, { source: "keyboard" });
    expect(w).toMatchObject({ ok: true, value: "v" });
    const names = bus.actionLog.entries().map((e) => [e.name, e.ok, e.source]);
    expect(names).toEqual([
      ["a.fails", false, "ui"],
      ["a.plain", false, "ui"],
      ["a.works", true, "keyboard"],
    ]);
    expect(bus.actionLog.entries()[0].error?.code).toBe("NOT_FOUND");
    expect(typeof bus.actionLog.latest()?.durationMs).toBe("number");
  });

  it("emits command.dispatched / completed / failed with ctx stamps, and child dispatches carry the parent id", async () => {
    const events: { name: string; payload: unknown; ctx?: unknown }[] = [];
    const bus = createCommandBus({
      emit: (name, payload, ctx) => events.push({ name, payload, ctx }),
      context: () => ({ canvasId: "c1" }),
    });
    bus.registerCommand(spec("a.child"), (_p, ctx) => ctx.ctx.commandId);
    bus.registerCommand(spec("a.parent"), async (_p, ctx) => {
      const r = await ctx.dispatch("a.child");
      return r.ok ? r.value : null;
    });
    const r = await bus.dispatch("a.parent", {}, { source: "agent" });
    const parentId = bus.actionLog.entries().find((e) => e.name === "a.parent")!.id;
    expect(r).toMatchObject({ ok: true, value: parentId }); // the child saw the parent id in ctx.commandId
    expect(events.map((e) => e.name)).toEqual(["command.dispatched", "command.dispatched", "command.completed", "command.completed"]);
    expect(events[0].ctx).toMatchObject({ canvasId: "c1", commandId: parentId });
    const failing = createCommandBus({ emit: (name) => events.push({ name, payload: null }) });
    await failing.dispatch("nope.nope");
    expect(events[events.length - 1].name).toBe("command.failed");
  });

  it("validates a declared result schema (BAD_RESULT)", async () => {
    const bus = createCommandBus();
    bus.registerCommand(spec("q.bad", { result: z.object({ n: z.number() }) }), () => ({ n: "x" }));
    const r = await bus.dispatch("q.bad");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("BAD_RESULT");
  });

  it("dispatch never throws: a synchronous handler exception is a value too, and getActiveCommand() is null afterwards", async () => {
    const bus = createCommandBus();
    bus.registerCommand(spec("a.sync"), () => {
      throw new Error("sync");
    });
    await expect(bus.dispatch("a.sync")).resolves.toMatchObject({ ok: false });
    expect(bus.getActiveCommand()).toBeNull();
  });

  it("results are canonical: no value key when the handler returned undefined", async () => {
    const bus = createCommandBus();
    bus.registerCommand(spec("a.void"), () => undefined);
    const r = await bus.dispatch("a.void");
    expect(r.ok).toBe(true);
    expect("value" in r).toBe(false);
  });
});

describe("closestNames", () => {
  it("ranks by edit distance", () => {
    expect(closestNames("canvas.und", ["gen.run", "canvas.undo", "canvas.redo", "view.set"], 2)).toEqual(["canvas.undo", "canvas.redo"]);
  });
});

describe("log hook correlation (Phase 3)", () => {
  it("ctx.log hands the event ctx to the hook (additive 5th argument)", async () => {
    const logs: unknown[] = [];
    const bus = createCommandBus({ log: (level, tag, text, detail, ctx) => logs.push([level, tag, text, detail, ctx]) });
    bus.registerCommand(spec("a.logs"), (_p, ctx) => ctx.log("info", "hello"));
    await bus.dispatch("a.logs");
    expect(logs[0]).toEqual(["info", "a.logs", "hello", undefined, expect.objectContaining({ commandId: expect.stringMatching(/^cmd_/) })]);
  });
});
