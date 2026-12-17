// The agent door v2 (task 1 of the harness's second increment): sessions and roles, one error shape, the project named
// on every change, and notices. The bridge and the tools run over a REAL command bus with a fake transport, so what an
// agent sees is what the app would answer.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";

import { createAgentBridge, type AgentRequest, type AgentResponseBody, type AgentTransport } from "../src/kernel/agent/bridge";
import { registerBriefingSource } from "../src/kernel/agent/briefing";
import { ERROR_GUIDE, guideFor } from "../src/kernel/agent/errorGuide";
import { createNoticeBoard, type NoticeBoard } from "../src/kernel/agent/notices";
import { createCommandBus, type CommandBus } from "../src/kernel/commands/bus";
import type { AgentCall } from "../src/kernel/protocol/agentRoles";
import { KernelError } from "../src/kernel/protocol/errors";
import { buildAgentTools, NAME_THE_PROJECT, type AgentToolDeps } from "../src/agent/tools";
import { SOFT_CODES } from "../src/plugins/terminal/store";
import { registerRecipesCommands } from "../src/commands/defs/recipes";
import type { Recipe } from "../src/kernel/services/recipesStore";

const settle = () => new Promise<void>((r) => setTimeout(r, 0));

interface Door {
  bus: CommandBus;
  board: NoticeBoard;
  /** one agent call through the bridge, as the gateway forwards it */
  call(session: string | null, method: string, params?: unknown): Promise<AgentResponseBody>;
  /** what the handlers saw of their caller */
  seen: Array<{ name: string; agent: AgentCall | undefined }>;
  setOpenProject(p: { id: string; name: string } | null): void;
}

function door(): Door {
  let open: { id: string; name: string } | null = { id: "p1", name: "Project One" };
  const bus = createCommandBus({
    availability: () => ({ canvasOpen: open !== null, projectOpen: open !== null }),
    context: () => (open ? { projectId: open.id } : {}),
  });
  const seen: Door["seen"] = [];
  const note = (name: string, agent: AgentCall | undefined) => void seen.push({ name, agent });
  const base = { title: "a test command", params: z.object({}).passthrough(), undo: "none" as const, availableWhen: "projectOpen" as const, agentVisible: true };
  bus.registerCommand({ ...base, name: "plan.get", description: "reads a plan for the door test", risk: "read" }, (_p, c) => void note("plan.get", c.agent));
  bus.registerCommand({ ...base, name: "plan.patch", description: "edits a plan for the door test", risk: "change" }, (_p, c) => void note("plan.patch", c.agent));
  bus.registerCommand(
    { ...base, name: "plan.generate", description: "spends for the door test and then fails", risk: "spend", price: () => ({ amount: 5, unit: "credits", items: "two test videos" }) },
    () => {
      throw new Error("the provider hung up mid-request");
    },
  );
  bus.registerCommand({ ...base, name: "spend.approve", description: "a person's approval for the door test", risk: "change", agentVisible: false }, () => undefined);
  bus.registerCommand({ ...base, name: "demo.missing", description: "fails with NOT_FOUND for the door test", risk: "change" }, () => {
    throw new KernelError("NOT_FOUND", "No take t9.");
  });
  bus.registerCommand({ ...base, name: "check.answerLook", description: "a checker's answer for the door test", risk: "change" }, async (_p, c) => {
    note("check.answerLook", c.agent);
    await c.dispatch("check.store", {});
  });
  bus.registerCommand({ ...base, name: "check.store", description: "the child a handler dispatches", risk: "change", agentVisible: false }, (_p, c) => void note("check.store", c.agent));
  bus.registerCommand({ ...base, name: "project.enter", description: "opens a project for the door test", risk: "change", availableWhen: "always" }, () => void note("project.enter", undefined));
  bus.registerCommand({ ...base, name: "run.cancel", description: "cancels a run for the door test", risk: "change" }, () => undefined);
  bus.registerCommand({ ...base, name: "history.undo", description: "undoes for the door test", risk: "change" }, () => undefined);
  // a saved recipe holding a step a planner may not run (a person's generate, captured from the action log)
  const recipes: Recipe[] = [{ id: "rec-gen", name: "look, then generate", params: [], steps: [{ name: "plan.get", params: {} }, { name: "plan.generate", params: {} }], createdAt: 1 }];
  registerRecipesCommands(bus, { getAll: async () => recipes, put: async () => {}, delete: async () => {} });

  const board = createNoticeBoard({ projectId: () => open?.id ?? null });
  const deps: AgentToolDeps = {
    getSnapshot: () => ({ canvas: null }),
    getRuns: () => ({ active: [], recent: [] }),
    runHistory: async () => [],
    dispatch: (name, params, opts) => bus.dispatch(name, params, opts),
    projectOpen: () => open !== null,
    openProject: () => open,
    notices: board,
    listCommands: () => bus.listCommands(),
    actionLog: () => bus.actionLog.entries(),
    actionHistory: async () => [],
    terminal: () => [],
    docs: () => ({ groups: [], entries: [] }),
    searchDocs: () => [],
    describeNodeTypes: () => ({}),
  };
  let handler: ((m: AgentRequest) => void) | null = null;
  const answers = new Map<string, AgentResponseBody>();
  const transport: AgentTransport = {
    onRequest: (cb) => {
      handler = cb;
      return () => void (handler = null);
    },
    respond: (reqId, body) => void answers.set(reqId, body),
  };
  createAgentBridge({ transport, tools: buildAgentTools(deps), projectOpen: () => open !== null, notices: board });
  let n = 0;
  return {
    bus,
    board,
    seen,
    setOpenProject: (p) => void (open = p),
    async call(session, method, params = {}) {
      const reqId = `r${++n}`;
      handler!({ reqId, method, params, session });
      for (let i = 0; i < 200 && !answers.has(reqId); i++) await settle();
      const a = answers.get(reqId);
      if (!a) throw new Error(`no answer for ${method}`);
      return a;
    },
  };
}

const valueOf = (b: AgentResponseBody) => {
  if (!b.ok) throw new Error(`expected ok, got ${b.error.code}: ${b.error.message}`);
  return b.value;
};
const errorOf = (b: AgentResponseBody) => {
  if (b.ok) throw new Error("expected a failure");
  return b.error;
};

describe("the agent door v2", () => {
  let off: (() => void)[] = [];
  afterEach(() => {
    for (const f of off) f();
    off = [];
  });

  it("FR-AGT-07: a failed dispatch answers what happened, what it means, what to do next and charged", async () => {
    const d = door();
    d.bus.spend.approve({ projectId: "p1", amount: 10, note: "a person's budget for the test" });

    // a paid command whose handler started and failed: the money may be gone — charged "unknown"
    const paid = valueOf(await d.call("s1", "dispatch", { name: "plan.generate", params: {}, project: "p1" })) as { ok: boolean; error: Record<string, unknown> };
    expect(paid.ok).toBe(false);
    expect(paid.error).toMatchObject({ code: "INTERNAL", message: "the provider hung up mid-request", charged: "unknown" });
    expect(paid.error.meaning).toEqual(expect.any(String));
    expect(paid.error.next).toEqual(expect.any(String));

    // a free command that failed: the guide fills meaning / next, charged "no"
    const free = valueOf(await d.call("s1", "dispatch", { name: "demo.missing", params: {}, project: "p1" })) as { ok: boolean; error: Record<string, unknown> };
    expect(free.error).toMatchObject({ code: "NOT_FOUND", message: "No take t9.", meaning: guideFor("NOT_FOUND").meaning, next: guideFor("NOT_FOUND").next, charged: "no" });

    // the door's own refusal has the same shape
    const unknown = errorOf(await d.call("s1", "dispatch", { name: "nope.nothing", project: "p1" }));
    expect(unknown).toMatchObject({ code: "UNKNOWN_COMMAND", meaning: guideFor("UNKNOWN_COMMAND").meaning, charged: "no" });
    expect(unknown.next).toMatch(/list_commands/);

    // a thrower that knows the next step says it; the guide never overrides it
    expect(new KernelError("BUSY", "Claimed.", undefined, { next: "Wait for plan.claims to free it." }).toJSON()).toMatchObject({ code: "BUSY", next: "Wait for plan.claims to free it." });

    // the guide answers every soft code, the door's codes, and a fallback for the rest
    for (const code of [...SOFT_CODES, "FORBIDDEN", "NO_PROJECT", "WRONG_PROJECT", "UNKNOWN_COMMAND", "INTERNAL", "TIMEOUT", "TOOL_ERROR"]) expect(ERROR_GUIDE[code], code).toBeDefined();
    expect(guideFor("SOMETHING_NEW").next.length).toBeGreaterThan(10);
  });

  it("FR-AGT-08: a change without a project is refused with the next step; a wrong project runs nothing", async () => {
    const d = door();
    const missing = errorOf(await d.call("s1", "dispatch", { name: "plan.patch", params: {} }));
    expect(missing.code).toBe("BAD_PARAMS");
    expect(missing.next).toBe(NAME_THE_PROJECT);

    const wrong = errorOf(await d.call("s1", "dispatch", { name: "plan.patch", params: {}, project: "p2" }));
    expect(wrong.code).toBe("WRONG_PROJECT");
    expect(wrong.message).toContain("Project One");
    expect(d.seen.filter((s) => s.name === "plan.patch")).toEqual([]); // nothing ran

    // the open project by id or by its exact name runs; a read may leave it out
    valueOf(await d.call("s1", "dispatch", { name: "plan.patch", params: {}, project: "p1" }));
    valueOf(await d.call("s1", "dispatch", { name: "plan.patch", params: {}, project: "Project One" }));
    valueOf(await d.call("s1", "dispatch", { name: "plan.get", params: {} }));
    expect(errorOf(await d.call("s1", "dispatch", { name: "plan.get", params: {}, project: "p2" })).code).toBe("WRONG_PROJECT"); // a read that names one is checked
    expect(d.seen.map((s) => s.name)).toEqual(["plan.patch", "plan.patch", "plan.get"]);

    // the project gate's "always" commands choose a project: they are not asked for one
    d.setOpenProject(null);
    valueOf(await d.call("s1", "dispatch", { name: "project.enter", params: {} }));
    expect(d.seen.at(-1)?.name).toBe("project.enter");
  });

  it("FR-AGT-09: notices count what happened since the last call, per session, and wait returns early", async () => {
    const d = door();
    await d.call("a", "get_state");
    await d.call("b", "get_state"); // both sessions start at the newest notice
    d.board.push("plan.changed", { planId: "pl1", what: "takes" });
    d.board.push("check.verdict", { planId: "pl1", takeId: "t1", checkId: "noSpeech", answer: "PASS" });
    d.board.push("spend.changed", { projectId: "p2" }); // another project's: never shown here
    d.board.push("node.statusChanged", { nodeId: "n1", status: "running", recorded: false }); // a live move is not news
    d.board.push("plan.changed", { planId: "pl1", what: "plan" }); // a plain edit is not a notice

    const a1 = await d.call("a", "get_state");
    expect(a1.notices).toBe(2);
    const read = valueOf(await d.call("a", "notices", {})) as { items: Array<{ seq: number; type: string; summary: string; takeId?: string }>; total: number; returned: number; next: unknown };
    expect(read).toMatchObject({ total: 2, returned: 2, next: null });
    expect(read.items.map((n) => n.type)).toEqual(["plan.changed", "check.verdict"]);
    expect(read.items[1].takeId).toBe("t1");
    expect((await d.call("a", "get_state")).notices).toBe(0); // a's cursor moved
    expect((await d.call("b", "get_state")).notices).toBe(2); // b's did not

    // a page smaller than what is new: next says there is more, and the cursor stops at the page
    const page = valueOf(await d.call("b", "notices", { max: 1 })) as { returned: number; next: unknown };
    expect(page).toMatchObject({ returned: 1, next: { max: 1 } });
    expect((await d.call("b", "get_state")).notices).toBe(1);

    // wait: answers as soon as a notice arrives, long before the wait ends
    const t0 = Date.now();
    const waiting = d.call("a", "notices", { wait: 15 });
    setTimeout(() => d.board.push("worker.statusChanged", { workerId: "python-worker", state: "crashed" }), 30);
    const woke = valueOf(await waiting) as { items: Array<{ type: string }> };
    expect(woke.items.map((n) => n.type)).toEqual(["worker.statusChanged"]);
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(errorOf(await d.call("a", "notices", { wait: 21 })).code).toBe("BAD_PARAMS");
  });

  it("FR-CHK-09: a checker session cannot generate, edit the plan or approve; its role cannot be changed", async () => {
    const d = door();
    d.bus.spend.approve({ projectId: "p1", amount: 100, note: "a budget the checker must not reach" });
    off.push(registerBriefingSource(async () => ({ who: "default" })));
    off.push(registerBriefingSource(async (p) => ({ who: "checker", role: p.role }), { role: "checker" }));

    expect(valueOf(await d.call("chk", "briefing", { role: "checker" }))).toEqual({ who: "checker", role: "checker" });
    expect(valueOf(await d.call("chk", "get_state"))).toMatchObject({ agent: { session: "chk", role: "checker" } });

    for (const name of ["plan.generate", "plan.patch", "spend.approve"]) {
      const e = errorOf(await d.call("chk", "dispatch", { name, params: {}, project: "p1" }));
      expect(e.code, name).toBe("FORBIDDEN");
      expect(e.message, name).toContain("checker"); // the role comes first, even before "a person's step"
    }
    expect(errorOf(await d.call("chk", "undo")).code).toBe("FORBIDDEN");
    expect(errorOf(await d.call("chk", "cancel_run", { runId: "r1" })).code).toBe("FORBIDDEN");
    expect(d.bus.spend.totals("p1")).toMatchObject({ used: 0, held: 0 }); // the refused generate never reached the spend gate

    // it may read, and answer a look; the handler (and its child) see who called
    valueOf(await d.call("chk", "dispatch", { name: "plan.get", params: {} }));
    valueOf(await d.call("chk", "dispatch", { name: "check.answerLook", params: {}, project: "p1" }));
    expect(d.seen.filter((s) => s.name.startsWith("check.") || s.name === "plan.get")).toEqual([
      { name: "plan.get", agent: { session: "chk", role: "checker" } },
      { name: "check.answerLook", agent: { session: "chk", role: "checker" } },
      { name: "check.store", agent: { session: "chk", role: "checker" } },
    ]);

    // a role is taken once
    const again = errorOf(await d.call("chk", "briefing", { role: "maker" }));
    expect(again.code).toBe("FORBIDDEN");
    expect(again.message).toBe("This connection is the checker; open a new connection for another role.");
    expect(valueOf(await d.call("chk", "get_state"))).toMatchObject({ agent: { role: "checker" } });

    // a recipe obeys the caller's role: a planner replaying a generate stops at that step, the step before it ran
    valueOf(await d.call("pln", "briefing", { role: "planner" }));
    const replay = valueOf(await d.call("pln", "dispatch", { name: "recipes.apply", params: { id: "rec-gen" }, project: "p1" })) as { value: { completed: number; failed: { index: number; name: string; error: Record<string, unknown> } } };
    expect(replay.value).toMatchObject({ completed: 1, failed: { index: 2, name: "plan.generate", error: { code: "FORBIDDEN", message: "This connection is the planner; a planner may not run plan.generate (spend)." } } });
    expect(d.bus.spend.totals("p1")).toMatchObject({ used: 0, held: 0 });

    // another connection is its own session: no role = unrestricted, and it gets the default briefing
    expect(valueOf(await d.call("other", "briefing", {}))).toEqual({ who: "default" });
    valueOf(await d.call("other", "dispatch", { name: "plan.patch", params: {}, project: "p1" }));
  });
});
