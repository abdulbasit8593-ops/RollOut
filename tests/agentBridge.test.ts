// Phase 10: the kernel half of the agent bridge. The transport is INJECTED
// (the kernel may not import @tauri-apps or src/platform — kernelImports rule),
// so these tests drive the router with a hand-rolled fake transport and assert
// the three gate behaviours the spec names: reqId correlation, the 25s timeout,
// and the NO_PROJECT guard — plus the always-respond-exactly-once invariant.
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentRequest, AgentResponseBody, AgentTool, AgentTransport } from "../src/kernel/agent/bridge";
import { createAgentBridge } from "../src/kernel/agent/bridge";
import type { AgentToolDeps } from "../src/agent/tools";
import { buildAgentTools } from "../src/agent/tools";
import { createTauriAgentTransport } from "../src/platform/agentBridge";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";

// The platform transport is testable because the Tauri modules are mocked —
// nothing else in this file touches them.
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined) }));

function makeFakeTransport() {
  let handler: ((msg: AgentRequest) => void) | null = null;
  // kept even after unsubscribe — lets a test call the bridge's handler
  // directly, proving the BRIDGE (not the fake) drops post-stop requests
  let captured: ((msg: AgentRequest) => void) | null = null;
  const responses: Array<{ reqId: string; body: AgentResponseBody }> = [];
  let unsubscribed = false;
  const transport: AgentTransport = {
    onRequest(cb) {
      handler = cb;
      captured = cb;
      return () => {
        unsubscribed = true;
        handler = null;
      };
    },
    respond(reqId, body) {
      responses.push({ reqId, body });
    },
  };
  return {
    transport,
    send: (msg: AgentRequest) => handler?.(msg),
    sendRaw: (msg: AgentRequest) => captured?.(msg),
    responses,
    isUnsubscribed: () => unsubscribed,
  };
}

function tool(name: string, run: AgentTool["run"], guarded = true): AgentTool {
  return { name, description: `the ${name} tool`, inputSchema: { type: "object", properties: {} }, guarded, run };
}

/** Let queued microtasks (awaits inside the bridge) run to completion. */
const settle = () => new Promise<void>((r) => setTimeout(r, 0));

describe("agent bridge (kernel router)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("answers tools/list with every tool's metadata, even with no project", async () => {
    const f = makeFakeTransport();
    createAgentBridge({
      transport: f.transport,
      tools: [tool("get_state", () => ({}), false), tool("dispatch", () => ({}))],
      projectOpen: () => false,
    });
    f.send({ reqId: "r1", method: "tools/list", params: {} });
    await settle();
    expect(f.responses).toHaveLength(1);
    expect(f.responses[0].reqId).toBe("r1");
    const body = f.responses[0].body;
    if (!body.ok) throw new Error("tools/list should succeed");
    const listed = (body.value as { tools: Array<{ name: string; description: string; inputSchema: unknown }> }).tools;
    expect(listed.map((t) => t.name)).toEqual(["get_state", "dispatch"]);
    expect(listed[0].description).toContain("get_state");
    expect(listed[0].inputSchema).toEqual({ type: "object", properties: {} });
  });

  it("correlates concurrent requests answered out of order by reqId", async () => {
    const f = makeFakeTransport();
    let releaseSlow: (v: unknown) => void = () => {};
    const slow = new Promise((r) => {
      releaseSlow = r;
    });
    createAgentBridge({
      transport: f.transport,
      tools: [tool("slow", () => slow), tool("fast", () => "quick")],
      projectOpen: () => true,
    });
    f.send({ reqId: "A", method: "slow", params: {} });
    f.send({ reqId: "B", method: "fast", params: {} });
    await settle();
    expect(f.responses.map((r) => r.reqId)).toEqual(["B"]);
    releaseSlow("done at last");
    await settle();
    expect(f.responses.map((r) => r.reqId)).toEqual(["B", "A"]);
    const a = f.responses[1].body;
    expect(a.ok && a.value).toBe("done at last");
  });

  it("answers an unknown tool with METHOD_NOT_FOUND", async () => {
    const f = makeFakeTransport();
    createAgentBridge({ transport: f.transport, tools: [], projectOpen: () => true });
    f.send({ reqId: "r1", method: "no_such_tool", params: {} });
    await settle();
    const body = f.responses[0].body;
    expect(!body.ok && body.error.code).toBe("METHOD_NOT_FOUND");
    expect(!body.ok && body.error.message).toContain("no_such_tool");
  });

  it("guards every guarded tool behind NO_PROJECT and exempts the status tool", async () => {
    const f = makeFakeTransport();
    const ran: string[] = [];
    createAgentBridge({
      transport: f.transport,
      tools: [
        tool("get_state", () => {
          ran.push("get_state");
          return { project: null };
        }, false),
        tool("docs_search", () => {
          ran.push("docs_search");
          return [];
        }),
      ],
      projectOpen: () => false,
    });
    f.send({ reqId: "g1", method: "docs_search", params: { query: "x" } });
    f.send({ reqId: "g2", method: "get_state", params: {} });
    await settle();
    const guarded = f.responses.find((r) => r.reqId === "g1")!.body;
    expect(!guarded.ok && guarded.error.code).toBe("NO_PROJECT");
    const status = f.responses.find((r) => r.reqId === "g2")!.body;
    expect(status.ok).toBe(true);
    expect(ran).toEqual(["get_state"]);
  });

  it("turns a plain throw into TOOL_ERROR and passes KernelError-like codes through", async () => {
    const f = makeFakeTransport();
    createAgentBridge({
      transport: f.transport,
      tools: [
        tool("boom", () => {
          throw new Error("kaput");
        }),
        tool("kernelish", () => {
          throw Object.assign(new Error("not there"), { code: "NOT_FOUND", detail: "check the id" });
        }),
      ],
      projectOpen: () => true,
    });
    f.send({ reqId: "e1", method: "boom", params: {} });
    f.send({ reqId: "e2", method: "kernelish", params: {} });
    await settle();
    const plain = f.responses.find((r) => r.reqId === "e1")!.body;
    expect(!plain.ok && plain.error.code).toBe("TOOL_ERROR");
    expect(!plain.ok && plain.error.message).toBe("kaput");
    const kernelish = f.responses.find((r) => r.reqId === "e2")!.body;
    expect(!kernelish.ok && kernelish.error.code).toBe("NOT_FOUND");
    expect(!kernelish.ok && kernelish.error.detail).toBe("check the id");
  });

  it("times out a hung tool after 25s and never responds twice", async () => {
    vi.useFakeTimers();
    const f = makeFakeTransport();
    let releaseHung: (v: unknown) => void = () => {};
    const hung = new Promise((r) => {
      releaseHung = r;
    });
    createAgentBridge({
      transport: f.transport,
      tools: [tool("hung", () => hung)],
      projectOpen: () => true,
    });
    f.send({ reqId: "t1", method: "hung", params: {} });
    await vi.advanceTimersByTimeAsync(24_999);
    expect(f.responses).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.responses).toHaveLength(1);
    const body = f.responses[0].body;
    expect(!body.ok && body.error.code).toBe("TIMEOUT");
    // The tool finishing late must NOT produce a second response.
    releaseHung("too late");
    await vi.advanceTimersByTimeAsync(0);
    expect(f.responses).toHaveLength(1);
  });

  it("stop() unsubscribes AND the bridge itself drops a request that still reaches it", () => {
    const f = makeFakeTransport();
    const bridge = createAgentBridge({ transport: f.transport, tools: [], projectOpen: () => true });
    bridge.stop();
    expect(f.isUnsubscribed()).toBe(true);
    // A late Tauri listener could still hold the handler — call it directly:
    // the bridge's own stopped flag (not the fake's nulling) must drop it.
    f.sendRaw({ reqId: "x", method: "tools/list", params: {} });
    expect(f.responses).toHaveLength(0);
  });

  it("an in-flight tool finishing after stop() responds nothing, and its timer dies with stop()", async () => {
    vi.useFakeTimers();
    const f = makeFakeTransport();
    let release: (v: unknown) => void = () => {};
    const pending = new Promise((r) => {
      release = r;
    });
    const bridge = createAgentBridge({ transport: f.transport, tools: [tool("slow", () => pending)], projectOpen: () => true });
    f.send({ reqId: "s1", method: "slow", params: {} });
    bridge.stop();
    release("late");
    await vi.advanceTimersByTimeAsync(30_000); // past the tool timeout too
    expect(f.responses).toHaveLength(0);
  });

  it("reports every call to the log hook with method, outcome and error code", async () => {
    const f = makeFakeTransport();
    const logged: Array<{ method: string; ok: boolean; code?: string }> = [];
    createAgentBridge({
      transport: f.transport,
      tools: [tool("fine", () => 1)],
      projectOpen: () => false,
      log: (e) => logged.push({ method: e.method, ok: e.ok, code: e.code }),
    });
    f.send({ reqId: "l1", method: "fine", params: {} });
    await settle();
    expect(logged).toEqual([{ method: "fine", ok: false, code: "NO_PROJECT" }]);
  });
});

// ---------------------------------------------------------------------------
// The 14 tools (P10.3) over fake deps: the read/write split, the FORBIDDEN
// gate on dispatch, and the derived views (recentErrors, terminal filters).
// ---------------------------------------------------------------------------

function makeFakeDeps() {
  const dispatched: Array<{ name: string; params: unknown; opts: unknown }> = [];
  const deps: AgentToolDeps = {
    getSnapshot: () => ({ project: { id: "p1" }, canvas: { canvasId: "c1", nodes: [], edges: [] } }),
    getRuns: () => ({ active: [{ runId: "r1" }], recent: [] }),
    runHistory: async () => [],
    dispatch: async (name, params, opts) => {
      dispatched.push({ name, params, opts });
      return { id: "cmd1", ok: true, value: { done: true }, durationMs: 1 };
    },
    projectOpen: () => true,
    openProject: () => ({ id: "p1", name: "Project One" }),
    listCommands: () => [
      { name: "canvas.undo", agentVisible: true, availableWhen: "canvasOpen" },
      { name: "plugins.install", agentVisible: false, availableWhen: "always" },
      { name: "project.enter", agentVisible: true, availableWhen: "always" },
    ],
    actionLog: () => [
      { name: "a.one", source: "ui", ok: true, ts: 1, durationMs: 1, params: {} },
      { name: "a.bad1", source: "ui", ok: false, ts: 2, durationMs: 1, params: {}, error: { code: "E1" } },
      { name: "a.bad2", source: "agent", ok: false, ts: 3, durationMs: 1, params: {}, error: { code: "E2" } },
      { name: "a.two", source: "ui", ok: true, ts: 4, durationMs: 1, params: {} },
      { name: "a.bad3", source: "ui", ok: false, ts: 5, durationMs: 1, params: {}, error: { code: "E3" } },
      { name: "a.bad4", source: "ui", ok: false, ts: 6, durationMs: 1, params: {}, error: { code: "E4" } },
    ],
    actionHistory: async () => [],
    terminal: () => [
      { time: "10:00", level: "info", tag: "gen", text: "one", pluginId: "core" },
      { time: "10:01", level: "error", tag: "gen", text: "two", pluginId: "core" },
      { time: "10:02", level: "error", tag: "studio", text: "three", pluginId: "broll-studio" },
      { time: "10:03", level: "warn", tag: "gen", text: "four", pluginId: "core" },
    ],
    docs: () => ({
      groups: [{ id: "kernel", title: "Kernel handbook" }],
      entries: [
        { id: "d1", title: "Doc One", body: "# secret body one" },
        { id: "d2", title: "Doc Two", body: "# body two" },
      ],
    }),
    searchDocs: (entries, query, limit) => [{ id: entries[0]?.id, query, limit }],
    describeNodeTypes: (query) => ({ query: query ?? null, nodeTypes: [] }),
  };
  return { deps, dispatched };
}

const toolByName = (tools: AgentTool[], name: string) => {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`missing tool ${name}`);
  return t;
};

describe("the 16 agent tools", () => {
  it("builds exactly the spec's tool list; get_state, list_commands, describe_command and dispatch are unguarded", () => {
    const { deps } = makeFakeDeps();
    const tools = buildAgentTools(deps);
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        "get_state", "get_graph", "list_commands", "describe_command", "dispatch", "describe_node_types",
        "get_runs", "cancel_run", "get_terminal", "get_action_log", "undo", "docs_list", "docs_get", "docs_search", "briefing", "notices",
      ].sort(),
    );
    // the catalogue and the dispatch door work on the project gate: an agent must be able to open a project (the bridge's
    // NO_PROJECT once refused `dispatch project.enter`, the very command its advice named — the owner's MCP test, 2026-10-11)
    expect(tools.filter((t) => !t.guarded).map((t) => t.name)).toEqual(["get_state", "list_commands", "describe_command", "dispatch"]);
    for (const t of tools) expect(t.description.length, t.name).toBeGreaterThan(10);
  });

  it("dispatch with no project open runs an 'always' command and answers NO_PROJECT for the rest (the bus is never reached for those)", async () => {
    const { deps, dispatched } = makeFakeDeps();
    const gate: AgentToolDeps = { ...deps, projectOpen: () => false };
    const dispatchTool = toolByName(buildAgentTools(gate), "dispatch");
    await expect(dispatchTool.run({ name: "canvas.undo", params: {} })).rejects.toMatchObject({ code: "NO_PROJECT" });
    expect(dispatched).toEqual([]);
    await dispatchTool.run({ name: "project.enter", params: { projectId: "p1" } });
    expect(dispatched).toEqual([{ name: "project.enter", params: { projectId: "p1" }, opts: { source: "agent" } }]);
    // FORBIDDEN still comes before the project rule: a hidden command is hidden on the gate too
    await expect(dispatchTool.run({ name: "plugins.install", params: {} })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("dispatch tells a hidden command (FORBIDDEN) from a typo (UNKNOWN_COMMAND) and reaches the bus for neither", async () => {
    const { deps, dispatched } = makeFakeDeps();
    const dispatchTool = toolByName(buildAgentTools(deps), "dispatch");
    await expect(dispatchTool.run({ name: "plugins.install", params: {} })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(dispatchTool.run({ name: "does.notExist" })).rejects.toMatchObject({ code: "UNKNOWN_COMMAND" });
    expect(dispatched).toHaveLength(0);
  });

  it("list_commands hides non-agent-visible commands; describe_command names them FORBIDDEN", async () => {
    const { deps } = makeFakeDeps();
    const tools = buildAgentTools(deps);
    const listed = (await toolByName(tools, "list_commands").run({})) as { commands: Array<{ name: string }> };
    expect(listed.commands.map((c) => c.name)).toEqual(["canvas.undo", "project.enter"]);
    await expect(async () => toolByName(tools, "describe_command").run({ name: "plugins.install" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("dispatch, cancel_run and undo all go through the bus with source agent", async () => {
    const { deps, dispatched } = makeFakeDeps();
    const tools = buildAgentTools(deps);
    await toolByName(tools, "dispatch").run({ name: "canvas.undo", params: { a: 1 }, project: "p1" });
    await toolByName(tools, "cancel_run").run({ runId: "r1" });
    await toolByName(tools, "undo").run({});
    expect(dispatched.map((d) => d.name)).toEqual(["canvas.undo", "run.cancel", "history.undo"]); // FP2-4: the undo tool asks the focused surface
    expect(dispatched.every((d) => (d.opts as { source: string }).source === "agent")).toBe(true);
    expect(dispatched[0].params).toEqual({ a: 1 });
    expect(dispatched[1].params).toEqual({ runId: "r1" });
  });

  it("read tools never touch the bus", async () => {
    const { deps, dispatched } = makeFakeDeps();
    const tools = buildAgentTools(deps);
    for (const name of ["get_state", "get_graph", "list_commands", "describe_node_types", "get_runs", "get_terminal", "get_action_log", "docs_list", "docs_get", "docs_search", "briefing"]) {
      const params = name === "docs_get" ? { id: "d1" } : name === "docs_search" ? { query: "x" } : {};
      await Promise.resolve(toolByName(tools, name).run(params)).catch(() => {}); // briefing answers NOT_AVAILABLE with no plan source
    }
    expect(dispatched).toHaveLength(0);
  });

  it("get_state derives the last 3 failures from the action log", async () => {
    const { deps } = makeFakeDeps();
    const out = (await toolByName(buildAgentTools(deps), "get_state").run({})) as {
      snapshot: unknown;
      recentErrors: Array<{ name: string }>;
    };
    expect(out.recentErrors.map((e) => e.name)).toEqual(["a.bad2", "a.bad3", "a.bad4"]);
    expect(out.snapshot).toMatchObject({ project: { id: "p1" } });
  });

  it("get_terminal filters by level and pluginId and applies the limit newest-last", async () => {
    const { deps } = makeFakeDeps();
    const t = toolByName(buildAgentTools(deps), "get_terminal");
    const errors = (await t.run({ level: "error" })) as { lines: { items: Array<{ text: string; pluginId: string }> } };
    expect(errors.lines.items.map((l) => l.text)).toEqual(["two", "three"]);
    const studio = (await t.run({ pluginId: "broll-studio" })) as { lines: { items: Array<{ text: string }> } };
    expect(studio.lines.items.map((l) => l.text)).toEqual(["three"]);
    const limited = (await t.run({ limit: 2 })) as { lines: { items: Array<{ text: string }>; total: number; next: { offset: number; limit: number } | null } };
    expect(limited.lines.items.map((l) => l.text)).toEqual(["three", "four"]);
    expect(limited.lines.total).toBe(4);
    expect(limited.lines.next).toEqual({ offset: 2, limit: 2 });
  });

  it("docs_list strips bodies, docs_get returns one, unknown ids are NOT_FOUND", async () => {
    const { deps } = makeFakeDeps();
    const tools = buildAgentTools(deps);
    const listed = (await toolByName(tools, "docs_list").run({})) as { docs: { items: Array<Record<string, unknown>> } };
    expect(listed.docs.items).toHaveLength(2);
    for (const d of listed.docs.items) expect(d.body).toBeUndefined();
    const got = (await toolByName(tools, "docs_get").run({ id: "d1" })) as { body: string };
    expect(got.body).toContain("secret body one");
    await expect(async () => toolByName(tools, "docs_get").run({ id: "nope" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("describe_command finds a descriptor and rejects unknown names", async () => {
    const { deps } = makeFakeDeps();
    const t = toolByName(buildAgentTools(deps), "describe_command");
    expect(await t.run({ name: "canvas.undo" })).toMatchObject({ name: "canvas.undo" });
    await expect(async () => t.run({ name: "ghost.cmd" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

// ---------------------------------------------------------------------------
// The Tauri transport (src/platform/agentBridge.ts) over mocked Tauri modules:
// the listen wiring, the respond invoke, and the dispose-before-resolve race.
// ---------------------------------------------------------------------------

describe("the Tauri agent transport", () => {
  it("forwards agent://request payloads and unsubscribes through the resolved unlisten", async () => {
    const un = vi.fn();
    let eventCb: ((e: { payload: AgentRequest }) => void) | null = null;
    vi.mocked(listen).mockImplementation(((name: string, cb: (e: { payload: AgentRequest }) => void) => {
      expect(name).toBe("agent://request");
      eventCb = cb;
      return Promise.resolve(un);
    }) as never);
    const transport = createTauriAgentTransport();
    const seen: AgentRequest[] = [];
    const stop = transport.onRequest((m) => seen.push(m));
    await Promise.resolve(); // let listen()'s promise hand over the unlisten
    eventCb!({ payload: { reqId: "r1", method: "get_state", params: {}, session: "s1" } });
    eventCb!({ payload: { reqId: "r2", method: "get_state", params: {} } }); // an older gateway (or /rpc without the header): no session
    expect(seen).toEqual([
      { reqId: "r1", method: "get_state", params: {}, session: "s1" },
      { reqId: "r2", method: "get_state", params: {}, session: null },
    ]);
    stop();
    expect(un).toHaveBeenCalledTimes(1);
  });

  it("a stop() landing BEFORE listen resolves still detaches the listener (the disposed race)", async () => {
    const un = vi.fn();
    let resolveListen: (u: () => void) => void = () => {};
    vi.mocked(listen).mockImplementation((() => new Promise((r) => (resolveListen = r))) as never);
    const transport = createTauriAgentTransport();
    const stop = transport.onRequest(() => {});
    stop(); // before the promise resolves
    resolveListen(un);
    await Promise.resolve();
    expect(un).toHaveBeenCalledTimes(1);
  });

  it("respond rides the agent_response invoke with the reqId and body", async () => {
    const transport = createTauriAgentTransport();
    await transport.respond("r9", { ok: true, value: 1 });
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("agent_response", { reqId: "r9", result: { ok: true, value: 1 } });
  });
});
