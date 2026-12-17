// FR-AGT-06 / FR-KNW-07: the agent door's answers are complete or say exactly
// what they left out, and the briefing tool answers from a registered source.
import { afterEach, describe, expect, it } from "vitest";
import { buildAgentTools, type AgentToolDeps } from "../src/agent/tools";
import { pageOf, tailPageOf } from "../src/agent/paging";
import { getBriefingSource, registerBriefingSource } from "../src/kernel/agent/briefing";
import { compactGraph } from "../src/commands/graphView";
import type { AgentTool } from "../src/kernel/agent/bridge";

const N_RUNS = 1000;
const N_TERM = 3000;
const N_ACTIONS = 500;
const N_DOCS = 300;
const N_COMMANDS = 400;

function bigDeps(): AgentToolDeps {
  const runs = Array.from({ length: N_RUNS }, (_, i) => ({ runId: `r${i}` }));
  const docs = Array.from({ length: N_DOCS }, (_, i) => ({
    id: `d${i}`,
    title: `Doc ${i}`,
    body: `# Doc ${i}\n${"word ".repeat(2000)}`,
    markdown: `---\ntitle: Doc ${i}\n---\n# Doc ${i}\n${"word ".repeat(2000)}`,
    group: "g",
    groupTitle: "G",
    path: `d${i}.md`,
  }));
  return {
    getSnapshot: () => ({ canvas: null }),
    getRuns: () => ({ active: [{ runId: "live" }], recent: runs.slice(0, 100) }),
    runHistory: async () => runs, // newest first, as tailRuns answers
    dispatch: async () => ({ ok: true }),
    projectOpen: () => true,
    listCommands: () =>
      Array.from({ length: N_COMMANDS }, (_, i) => ({ name: `ns${i % 10}.cmd${i}`, agentVisible: true, availableWhen: "always", paramsSchema: { type: "object", big: "x".repeat(300) } })),
    actionLog: () => Array.from({ length: 200 }, (_, i) => ({ name: `a${i}`, source: "ui", ok: i % 2 === 0, ts: i, durationMs: 1, params: {} })),
    actionHistory: async () => Array.from({ length: N_ACTIONS }, (_, i) => ({ name: `h${N_ACTIONS - i}`, source: "ui", ok: true, ts: N_ACTIONS - i, durationMs: 1, params: {} })),
    terminal: () => Array.from({ length: N_TERM }, (_, i) => ({ id: i + 1000, time: "t", level: "info", tag: "x", text: `line ${i}`, pluginId: "core" })),
    docs: () => ({ groups: [], entries: docs }),
    searchDocs: (entries, query, limit = 20) => entries.filter((e) => e.title.includes(query.replace("x", ""))).slice(0, limit),
    describeNodeTypes: () => ({}),
  };
}

const tool = (tools: AgentTool[], name: string) => {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`missing tool ${name}`);
  return t;
};
interface Info { total: number; returned: number; next: { offset: number; limit: number } | null }
const infoOf = (v: unknown): Info => v as Info;

describe("the agent door's complete answers", () => {
  it("FR-AGT-06: every list-shaped tool answer says total, returned and next", async () => {
    const tools = buildAgentTools(bigDeps());
    const lists: Array<[string, unknown, Info]> = [];
    const runsAll = (await tool(tools, "get_runs").run({})) as { active: Info; recent: Info };
    lists.push(["get_runs.active", runsAll.active, runsAll.active], ["get_runs.recent", runsAll.recent, runsAll.recent]);
    const hist = (await tool(tools, "get_runs").run({ scope: "history" })) as { runs: Info };
    lists.push(["get_runs history", hist.runs, hist.runs]);
    const term = (await tool(tools, "get_terminal").run({})) as { lines: Info };
    lists.push(["get_terminal", term.lines, term.lines]);
    const ring = (await tool(tools, "get_action_log").run({})) as { entries: Info };
    lists.push(["get_action_log ring", ring.entries, ring.entries]);
    const disk = (await tool(tools, "get_action_log").run({ source: "history" })) as { entries: Info };
    lists.push(["get_action_log history", disk.entries, disk.entries]);
    const dl = (await tool(tools, "docs_list").run({})) as { docs: Info };
    lists.push(["docs_list", dl.docs, dl.docs]);
    const ds = (await tool(tools, "docs_search").run({ query: "Doc" })) as { hits: Info };
    lists.push(["docs_search", ds.hits, ds.hits]);
    const lc = (await tool(tools, "list_commands").run({ limit: 50 })) as Info & { commands: unknown[] };
    lists.push(["list_commands", lc, lc]);
    const lcAll = (await tool(tools, "list_commands").run({})) as Info & { commands: unknown[] };
    expect(lcAll.commands).toHaveLength(N_COMMANDS); // the default stays every command
    expect(lcAll.next).toBeNull();
    for (const [name, , i] of lists) {
      expect(i.total, name).toBeGreaterThanOrEqual(i.returned);
      if (i.returned < i.total) expect(i.next, name).not.toBeNull();
      else expect(i.next, name).toBeNull();
    }
    expect(infoOf(runsAll.recent).total).toBe(100);
    expect(hist.runs.total).toBe(N_RUNS); // the durable history is readable past the 100-run ring
    expect(term.lines.total).toBe(N_TERM);
    expect(disk.entries.total).toBe(N_ACTIONS);
    expect(lc.returned).toBe(50);
    expect(lc.next).toEqual({ offset: 50, limit: 50 });
  });

  it("FR-AGT-06: following next returns the rest without overlap", async () => {
    const tools = buildAgentTools(bigDeps());
    // get_terminal: offset counts back from the newest line
    const seen: string[] = [];
    let params: Record<string, unknown> = { limit: 600 };
    for (let guard = 0; guard < 20; guard++) {
      const a = (await tool(tools, "get_terminal").run(params)) as { lines: { items: Array<{ text: string }>; next: { offset: number; limit: number } | null } };
      seen.unshift(...a.lines.items.map((l) => l.text));
      if (!a.lines.next) break;
      params = { ...a.lines.next };
    }
    expect(seen).toHaveLength(N_TERM);
    expect(new Set(seen).size).toBe(N_TERM);
    expect(seen[0]).toBe("line 0");
    expect(seen[N_TERM - 1]).toBe(`line ${N_TERM - 1}`);
    // docs_search: pages of 7 cover the full hit list
    const full = (await tool(tools, "docs_search").run({ query: "Doc", limit: 50 })) as { hits: { total: number } };
    const ids: string[] = [];
    let p: Record<string, unknown> = { query: "Doc", limit: 7 };
    for (let guard = 0; guard < 100; guard++) {
      const a = (await tool(tools, "docs_search").run(p)) as { hits: { items: Array<{ id: string }>; next: { offset: number; limit: number } | null } };
      ids.push(...a.hits.items.map((h) => h.id));
      if (!a.hits.next) break;
      p = { query: "Doc", ...a.hits.next };
    }
    expect(ids).toHaveLength(full.hits.total);
    expect(new Set(ids).size).toBe(ids.length);
    // the pure helpers agree
    expect(pageOf([1, 2, 3], { offset: 1, limit: 1, max: 5, defaultLimit: 2 }).next).toEqual({ offset: 2, limit: 1 });
    expect(tailPageOf([1, 2, 3], { offset: 1, limit: 1, max: 5, defaultLimit: 2 }).items).toEqual([2]);
  });

  it("FR-AGT-06: docs_list carries no page bodies", async () => {
    const tools = buildAgentTools(bigDeps());
    const out = (await tool(tools, "docs_list").run({ limit: 500 })) as { docs: { items: Array<Record<string, unknown>>; total: number } };
    expect(out.docs.total).toBe(N_DOCS);
    for (const d of out.docs.items) {
      expect(d).not.toHaveProperty("markdown");
      expect(d).not.toHaveProperty("body");
      expect(typeof d.bytes).toBe("number");
    }
    expect(JSON.stringify(out).length).toBeLessThan(64 * 1024 * 2); // 300 docs of 10 KB each cost metadata only
    const one = (await tool(tools, "docs_get").run({ id: "d1" })) as Record<string, unknown>;
    expect(typeof one.body).toBe("string");
    expect(one).not.toHaveProperty("markdown"); // the page once
    const raw = (await tool(tools, "docs_get").run({ id: "d1", raw: true })) as Record<string, unknown>;
    expect(typeof raw.markdown).toBe("string");
  });

  it("FR-AGT-06: get_state counts the errors it did not list, get_graph names the data keys it leaves out", async () => {
    const d = bigDeps();
    const state = (await tool(buildAgentTools(d), "get_state").run({})) as { recentErrors: unknown[]; recentErrorsTotal: number; note: string };
    expect(state.recentErrors).toHaveLength(3);
    expect(state.recentErrorsTotal).toBe(100);
    expect(state.note).toContain("get_action_log");
    const g = compactGraph(
      [{ id: "n1", type: "text", position: { x: 0, y: 0 }, data: { text: "hi", secretThing: 1, other: 2 } }],
      [],
      { canvasId: "c", name: "c", rev: 1 },
    );
    expect(g.nodes[0].data).toEqual({ text: "hi" });
    expect(g.nodes[0].omittedKeys).toEqual(["secretThing", "other"]);
    expect(g.note).toMatch(/omittedKeys/);
    expect(JSON.stringify(g)).not.toContain('"secretThing":1'); // names only, never values
  });

  describe("the briefing tool", () => {
    let off: (() => void) | null = null;
    afterEach(() => {
      off?.();
      off = null;
    });
    it("FR-KNW-07: the briefing tool answers from the registered source, and NOT_AVAILABLE without one", async () => {
      const t = tool(buildAgentTools(bigDeps()), "briefing");
      expect(t.guarded).toBe(true);
      expect(getBriefingSource()).toBeNull();
      await expect(Promise.resolve().then(() => t.run({ planId: "p" }))).rejects.toMatchObject({ code: "NOT_AVAILABLE", message: "No plan source: the production plugin is off." });
      off = registerBriefingSource(async (p) => ({ got: p }));
      expect(await t.run({ planId: "p1", stage: "frames" })).toEqual({ got: { planId: "p1", stage: "frames" } });
      off();
      off = null;
      await expect(Promise.resolve().then(() => t.run({}))).rejects.toMatchObject({ code: "NOT_AVAILABLE" });
    });
  });
});
