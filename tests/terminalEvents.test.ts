import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { formatEntry, term, useTerminal } from "../src/plugins/terminal/store";
import { eventHub } from "../src/kernel/events/hub";
import { createCommandBus } from "../src/kernel/commands/bus";
import { installBusHooks } from "../src/commands/hooks";

beforeEach(() => useTerminal.getState().clear());

describe("structured terminal", () => {
  it("entries carry ts and ctx; formatEntry appends the correlation ids; withCtx pre-binds", () => {
    term.withCtx({ commandId: "cmd_1", nodeId: "n1" }).info("gen", "hello", "detail");
    const e = useTerminal.getState().entries[0];
    expect(e).toMatchObject({ level: "info", tag: "gen", text: "hello", ctx: { commandId: "cmd_1", nodeId: "n1" } });
    expect(typeof e.ts).toBe("number");
    expect(formatEntry(e)).toMatch(/\[INFO\] \[gen\] hello · node=n1 cmd=cmd_1\ndetail$/);
    term.info("plain", "no ctx");
    expect(formatEntry(useTerminal.getState().entries[1])).not.toContain("·");
    expect(term.withCtx(undefined)).toBe(term); // no ctx → the plain term, entries unchanged
  });

  it("every push announces terminal.entry (id, level, tag — never the text)", async () => {
    const got: unknown[] = [];
    const off = eventHub.on("terminal.entry", (e) => got.push(e.payload));
    term.warn("x", "careful");
    await Promise.resolve();
    expect(got).toEqual([{ id: expect.any(Number), level: "warn", tag: "x" }]);
    off();
  });

  it("subscribes to command.failed — soft codes warn, the rest error — and never to *", async () => {
    const bus = createCommandBus();
    installBusHooks(bus);
    bus.registerCommand(
      { name: "t.boom", title: "t", description: "throws for the test", params: z.object({}), undo: "none", agentVisible: false },
      () => {
        throw new Error("kaboom");
      },
    );
    await bus.dispatch("nope.nope");
    await bus.dispatch("t.boom");
    await Promise.resolve();
    const entries = useTerminal.getState().entries.filter((e) => e.tag === "cmd");
    expect(entries.map((e) => e.level)).toEqual(["warn", "error"]);
    expect(entries[0].text).toContain("nope.nope");
    expect(entries[1].text).toContain("t.boom failed: kaboom");
    expect(entries[1].ctx?.commandId).toMatch(/^cmd_/);
    expect(eventHub.listenerCount("*")).toBe(0);
  });

  it("command.completed is NOT narrated (the Actions chip is the audit view, E1)", async () => {
    const bus = createCommandBus();
    installBusHooks(bus);
    bus.registerCommand({ name: "t.fine", title: "t", description: "succeeds for the test", params: z.object({}), undo: "none", agentVisible: false }, () => undefined);
    await bus.dispatch("t.fine");
    await Promise.resolve();
    expect(useTerminal.getState().entries.filter((e) => e.tag === "cmd")).toHaveLength(0);
  });
});
