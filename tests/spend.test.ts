/**
 * The spend gate (core changes 2 and 3 of the harness): a command labelled `risk: "spend"` runs only inside an
 * amount a person approved — a budget it fits in, or a person's yes at the click, shown as a sum first
 * (FR-PAY-03, NFR-SAFE-02's approval part). It closes the open fault O-14: "an agent can spend once test mode is off".
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createCommandBus } from "../src/kernel/commands/bus";
import type { CommandSource, CommandSpec, PriceQuote } from "../src/kernel/protocol/commands";
import { registerSpendCommands } from "../src/commands/defs/spend";

interface SpendList {
  approvals: { id: string; amount: number; used: number; held: number; note: string }[];
  approved: number;
  used: number;
  held: number;
  remaining: number;
}

/** a bus with the spend commands and ONE paid test command, priced `amount` credits; `fail` makes its handler throw */
function setup(amount: number | null = 30, o: { fail?: boolean; noPrice?: boolean } = {}) {
  const events: string[] = [];
  const bus = createCommandBus({
    availability: () => ({ canvasOpen: true, projectOpen: true }),
    context: () => ({ projectId: "p1" }),
    emit: (name) => void events.push(name),
  });
  registerSpendCommands(bus);
  let ran = 0;
  const paid: CommandSpec<unknown, unknown> = {
    name: "test.buy",
    title: "Buy a test clip",
    description: "A paid test command: it costs what its price says.",
    params: z.object({}),
    undo: "none",
    agentVisible: true,
    risk: "spend",
    ...(o.noPrice ? {} : { price: (): PriceQuote => ({ amount, unit: "credits", items: "1 test clip" }) }),
  };
  bus.registerCommand(paid, () => {
    ran++;
    if (o.fail) throw new Error("the provider refused");
    return { ok: true };
  });
  const list = async () => {
    const r = await bus.dispatch("spend.list", {}, { source: "agent" });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.value as SpendList;
  };
  return { bus, events, list, ran: () => ran };
}

describe("the spend gate", () => {
  it("FR-PAY-03: a paid command without an approval is refused for an agent", async () => {
    const { bus, ran } = setup(30);
    const r = await bus.dispatch("test.buy", {}, { source: "agent" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("NEEDS_APPROVAL");
    expect(r.error.message).toBe("This costs 30 credits (1 test clip). A person must approve an amount first.");
    expect(JSON.parse(r.error.detail ?? "{}")).toMatchObject({ amount: 30, unit: "credits", items: "1 test clip" });
    expect(ran()).toBe(0); // the handler never ran
  });

  it("FR-PAY-03: a person's click shows the sum and runs once approved", async () => {
    const { bus, list, ran } = setup(30);
    const asked: PriceQuote[] = [];
    bus.setHooks({
      confirmSpend: async (q) => {
        asked.push(q);
        return true;
      },
    });
    const r = await bus.dispatch("test.buy", {}, { source: "ui" });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ amount: 30, unit: "credits", items: "1 test clip" }); // the sum, before the yes
    expect(ran()).toBe(1);
    const l = await list();
    expect(l).toMatchObject({ approved: 30, used: 30, held: 0, remaining: 0 });
    expect(l.approvals[0].note).toBe("approved at the click: 1 test clip");
    // a click is an approval of exactly that run: nothing is left for an agent to spend
    const agent = await bus.dispatch("test.buy", {}, { source: "agent" });
    expect(!agent.ok && agent.error.code).toBe("NEEDS_APPROVAL");
    expect(ran()).toBe(1);
    // a person who says no: nothing runs, nothing is approved
    bus.setHooks({ confirmSpend: async () => false });
    const no = await bus.dispatch("test.buy", {}, { source: "keyboard" });
    expect(no.ok).toBe(false);
    if (!no.ok) expect(no.error).toMatchObject({ code: "REJECTED", message: "Not approved." });
    expect(ran()).toBe(1);
    expect((await list()).approved).toBe(30);
  });

  it("FR-PAY-03: an approved budget lets an agent spend inside it and no further", async () => {
    const { bus, events, list, ran } = setup(30);
    const ok = await bus.dispatch("spend.approve", { amount: 50, note: "today's b-rolls" }, { source: "ui" });
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    const first = await bus.dispatch("test.buy", {}, { source: "agent" });
    expect(first.ok, JSON.stringify(first)).toBe(true);
    expect(await list()).toMatchObject({ approved: 50, used: 30, held: 0, remaining: 20 });
    const second = await bus.dispatch("test.buy", {}, { source: "agent" });
    expect(!second.ok && second.error.code).toBe("NEEDS_APPROVAL");
    expect(ran()).toBe(1);
    expect(await list()).toMatchObject({ used: 30, remaining: 20 });
    expect(events).toContain("spend.changed");
  });

  it("NFR-SAFE-02: a failed paid command releases its hold", async () => {
    const { bus, list, ran } = setup(30, { fail: true });
    await bus.dispatch("spend.approve", { amount: 50 }, { source: "ui" });
    const r = await bus.dispatch("test.buy", {}, { source: "agent" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toBe("the provider refused");
    expect(ran()).toBe(1);
    expect(await list()).toMatchObject({ approved: 50, used: 0, held: 0, remaining: 50 });
  });

  it("a free quote (0) needs no approval; an unknown price is refused for an agent", async () => {
    const free = setup(0);
    const r = await free.bus.dispatch("test.buy", {}, { source: "agent" });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(free.ran()).toBe(1);
    expect(await free.list()).toMatchObject({ approvals: [], approved: 0, used: 0 });

    const unknown = setup(null);
    await unknown.bus.dispatch("spend.approve", { amount: 500 }, { source: "ui" }); // a budget cannot pay for an unknown price
    const u = await unknown.bus.dispatch("test.buy", {}, { source: "agent" });
    expect(u.ok).toBe(false);
    if (!u.ok) expect(u.error).toMatchObject({ code: "NEEDS_APPROVAL", message: "The price of this is not known (1 test clip). Only a person can run it." });
    expect(unknown.ran()).toBe(0);

    const unpriced = setup(30, { noPrice: true }); // a spend command with no price function is an unknown price
    const n = await unpriced.bus.dispatch("test.buy", {}, { source: "plugin" });
    expect(!n.ok && n.error.code).toBe("NEEDS_APPROVAL");
    expect(unpriced.ran()).toBe(0);
  });

  it("spend.approve refuses every caller but a person", async () => {
    const { bus, list } = setup(30);
    expect(bus.getSpec("spend.approve")).toMatchObject({ agentVisible: false });
    for (const source of ["agent", "plugin", "system"] as CommandSource[]) {
      const r = await bus.dispatch("spend.approve", { amount: 10 }, { source });
      expect(r.ok, source).toBe(false);
      if (!r.ok) expect(r.error, source).toMatchObject({ code: "REJECTED", message: "Only a person can approve spending in the app." });
    }
    expect((await list()).approved).toBe(0);
    for (const source of ["ui", "keyboard"] as CommandSource[]) expect((await bus.dispatch("spend.approve", { amount: 10 }, { source })).ok, source).toBe(true);
    expect((await list()).approved).toBe(20);
  });
});
