// Phase 10: the kernel half of the agent bridge. The transport is INJECTED
// (the kernel may not import @tauri-apps or src/platform — kernelImports rule),
// so these tests drive the router with a hand-rolled fake transport and assert
// the three gate behaviours the spec names: reqId correlation, the 25s timeout,
// and the NO_PROJECT guard — plus the always-respond-exactly-once invariant.
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentRequest, AgentResponseBody, AgentTool, AgentTransport } from "../src/kernel/agent/bridge";
import { createAgentBridge } from "../src/kernel/agent/bridge";

function makeFakeTransport() {
  let handler: ((msg: AgentRequest) => void) | null = null;
  const responses: Array<{ reqId: string; body: AgentResponseBody }> = [];
  let unsubscribed = false;
  const transport: AgentTransport = {
    onRequest(cb) {
      handler = cb;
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

  it("stop() unsubscribes from the transport", () => {
    const f = makeFakeTransport();
    const bridge = createAgentBridge({ transport: f.transport, tools: [], projectOpen: () => true });
    bridge.stop();
    expect(f.isUnsubscribed()).toBe(true);
    f.send({ reqId: "x", method: "tools/list", params: {} });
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
