// Phase 10: the 15 agent tools (P10.3; `briefing` joined with the harness). This is the app layer — it may touch
// kernel singletons and plugin stores — but everything arrives INJECTED via
// `AgentToolDeps` so the tests can drive the tools with fakes (M8).
//
// The read/write split (M8, chapter 17): READ tools call the kernel and stores
// directly and leave NO action-log entries — an agent polling get_state must
// not flood the 200-entry ring. MUTATING tools (dispatch, cancel_run, undo) go
// through the command bus with `source: "agent"`, which is what makes the ⚡
// badge appear in the Actions panel.
import type { AgentTool } from "../kernel/agent/bridge";
import { getBriefingSource } from "../kernel/agent/briefing";
import { pageOf, tailPageOf } from "./paging";

/**
 * Structural mirrors of the real types (subsets, no index signatures) so the
 * real interfaces assign cleanly AND tests can hand in plain objects. At
 * runtime the full objects flow through — the types just name what tools read.
 */
export interface AgentCommandDescriptor {
  name: string;
  agentVisible: boolean;
  /** The bus's availability word ("always" | "projectOpen" | "canvasOpen"); the dispatch tool lets an "always" command through with no project open. */
  availableWhen?: string;
}
export interface AgentActionEntry {
  name: string;
  source: string;
  ok: boolean;
  ts: number;
  durationMs: number;
  params: unknown;
  error?: unknown;
  pluginId?: string;
  snapshotted?: boolean;
}
export interface AgentTermEntry {
  time: string;
  level: string;
  tag: string;
  text: string;
  detail?: string;
  /** Precomputed by the wiring via channelOf ("core" = the kernel). */
  pluginId: string;
  /** The ring's monotonic line id (when known): lastId - lines kept = lines the ring already evicted. */
  id?: number;
}
export interface AgentDocEntry {
  id: string;
  title: string;
  body: string;
  /** The page with its frontmatter — only docs_get { raw: true } returns it. */
  markdown?: string;
}

export interface AgentToolDeps {
  /** The kernel snapshot (KernelSnapshot; typed loosely so fakes stay light). */
  getSnapshot(): { canvas?: unknown };
  getRuns(): { active: unknown[]; recent: unknown[] };
  /** The durable run history of the open project (newest first, at most 2,000) — get_runs { scope: "history" }. */
  runHistory(): Promise<readonly unknown[]>;
  /** The ONLY door to mutations — the wiring binds this to kernel.dispatch. */
  dispatch(name: string, params: unknown, opts: { source: "agent" }): Promise<unknown>;
  /** Is a project open? The dispatch tool is unguarded so an agent can open one — it refuses everything but an "always" command until then. */
  projectOpen(): boolean;
  /** ALL command descriptors (bus.listCommands() unfiltered) — the tools filter
   *  by agentVisible themselves, so "unknown" and "forbidden" stay distinct. */
  listCommands(): AgentCommandDescriptor[];
  actionLog(): readonly AgentActionEntry[];
  /** The durable action tail of the open project (newest first, at most 2,000) — get_action_log { source: "history" }. */
  actionHistory(): Promise<readonly AgentActionEntry[]>;
  terminal(): readonly AgentTermEntry[];
  docs(): { groups: unknown[]; entries: AgentDocEntry[] };
  searchDocs(entries: AgentDocEntry[], query: string, limit?: number): readonly unknown[];
  describeNodeTypes(query?: string): unknown;
}

/** KernelError-shaped throw — the bridge passes `code` through to the caller. */
function kerr(code: string, message: string, detail?: string): Error {
  return Object.assign(new Error(message), { code, ...(detail ? { detail } : {}) });
}

function asObj(params: unknown): Record<string, unknown> {
  return params && typeof params === "object" ? (params as Record<string, unknown>) : {};
}

function needString(params: unknown, key: string): string {
  const v = asObj(params)[key];
  if (typeof v !== "string" || v.length === 0) throw kerr("BAD_PARAMS", `"${key}" must be a non-empty string`);
  return v;
}

function optNumber(params: unknown, key: string): number | undefined {
  const v = asObj(params)[key];
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v)) throw kerr("BAD_PARAMS", `"${key}" must be a number`);
  return v;
}

function optString(params: unknown, key: string): string | undefined {
  const v = asObj(params)[key];
  if (v === undefined) return undefined;
  if (typeof v !== "string") throw kerr("BAD_PARAMS", `"${key}" must be a string`);
  return v;
}

function optBool(params: unknown, key: string): boolean | undefined {
  const v = asObj(params)[key];
  if (v === undefined) return undefined;
  if (typeof v !== "boolean") throw kerr("BAD_PARAMS", `"${key}" must be true or false`);
  return v;
}

/** offset + limit, the same two words on every list tool (FR-AGT-06). */
const PAGE_PROPS = {
  offset: { type: "number", description: "skip this many (paging: pass the answer's `next` back)" },
  limit: { type: "number", description: "page size (the answer's `next` says how to get the rest)" },
} as const;
const pageOpts = (params: unknown, max: number, defaultLimit: number) => ({ offset: optNumber(params, "offset"), limit: optNumber(params, "limit"), max, defaultLimit });

const byteLength = (text: string): number => new TextEncoder().encode(text).length;

const NO_PARAMS = { type: "object", properties: {}, additionalProperties: false } as const;

/** The short form of a command descriptor: no schemas (brief:true on list_commands). */
function briefCommand(c: AgentCommandDescriptor): Record<string, unknown> {
  const d = c as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = { name: c.name };
  for (const k of ["title", "availableWhen", "risk"]) if (d[k] !== undefined) out[k] = d[k];
  return out;
}

export function buildAgentTools(deps: AgentToolDeps): AgentTool[] {
  return [
    {
      name: "get_state",
      description:
        "The status tool (never guarded): the kernel snapshot (project, canvas summary, active runs, queue, media stats) plus the last 3 failed actions (recentErrorsTotal says how many failed in the ring; get_action_log gives the rest). Call this first.",
      inputSchema: NO_PARAMS,
      guarded: false,
      run: () => {
        const failed = deps.actionLog().filter((e) => !e.ok);
        return {
          snapshot: deps.getSnapshot(),
          recentErrors: failed.slice(-3).map((e) => ({ name: e.name, source: e.source, ts: e.ts, error: e.error })),
          recentErrorsTotal: failed.length,
          note: "get_action_log gives the rest",
        };
      },
    },
    {
      name: "get_graph",
      description:
        "The open canvas as a compact graph: nodes with whitelisted data (media as keys, never bytes), edges with ids. Each node's omittedKeys names the data keys the view leaves out (names only). null when no canvas is open.",
      inputSchema: NO_PARAMS,
      guarded: true,
      run: () => ({ graph: deps.getSnapshot().canvas ?? null }),
    },
    {
      name: "list_commands",
      description:
        "Every agent-visible command with its JSON-Schema params and its availability (always | projectOpen | canvasOpen). Works with no project open. Dispatch them with the dispatch tool. Optional: namespace (e.g. \"canvas\"), offset + limit (the answer's total, returned and next say what is left), brief:true (no schemas; describe_command gives one in full).",
      inputSchema: {
        type: "object",
        properties: {
          namespace: { type: "string", description: "only commands named <namespace>.<verb>" },
          ...PAGE_PROPS,
          brief: { type: "boolean", description: "name, title and availability only; describe_command gives one in full" },
        },
        additionalProperties: false,
      },
      guarded: false,
      run: (params) => {
        const ns = optString(params, "namespace");
        const brief = optBool(params, "brief") === true;
        const all = deps.listCommands().filter((c) => c.agentVisible && (!ns || c.name.startsWith(`${ns}.`)));
        const shaped: unknown[] = brief ? all.map((c) => briefCommand(c)) : all;
        // no limit given = every command (the default stays complete); a limit pages
        const limit = optNumber(params, "limit");
        const p = pageOf(shaped, { offset: optNumber(params, "offset"), limit: limit ?? Math.max(1, shaped.length), max: Math.max(500, shaped.length), defaultLimit: Math.max(1, shaped.length) });
        return { commands: p.items, total: p.total, returned: p.returned, offset: p.offset, next: p.next };
      },
    },
    {
      name: "describe_command",
      description: "One command's full descriptor (title, description, params schema, result schema, availability). Works with no project open.",
      inputSchema: {
        type: "object",
        properties: { name: { type: "string", description: "command name, e.g. canvas.addNode" } },
        required: ["name"],
        additionalProperties: false,
      },
      guarded: false,
      run: (params) => {
        const name = needString(params, "name");
        const d = deps.listCommands().find((c) => c.name === name);
        // distinct codes so a small model retries the RIGHT thing (typo vs. off-limits)
        if (!d) throw kerr("NOT_FOUND", `no command named "${name}"`, "list_commands shows what exists");
        if (!d.agentVisible) throw kerr("FORBIDDEN", `"${name}" exists but is not agent-visible`);
        return d;
      },
    },
    {
      name: "dispatch",
      description:
        "Run a command (the same path the UI uses). Only agent-visible commands are allowed; the result carries ok/error and durationMs. With no project open only the commands available 'always' run (project.list, project.create, project.enter); the rest answer NO_PROJECT.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "command name from list_commands" },
          params: { type: "object", description: "the command's params (see its paramsSchema)" },
        },
        required: ["name"],
        additionalProperties: false,
      },
      // unguarded on purpose: the bridge's NO_PROJECT guard used to refuse `dispatch project.enter`, the very command its
      // own advice named (the owner's MCP test, 2026-10-11) — the tool decides by the command's availability instead
      guarded: false,
      run: async (params) => {
        const name = needString(params, "name");
        const d = deps.listCommands().find((c) => c.name === name);
        if (!d) throw kerr("UNKNOWN_COMMAND", `no command named "${name}"`, "list_commands shows what exists");
        if (!d.agentVisible) throw kerr("FORBIDDEN", `"${name}" is not agent-dispatchable`, "list_commands shows what is");
        if (!deps.projectOpen() && d.availableWhen !== "always") {
          throw kerr("NO_PROJECT", "Open a project in the app first.", "dispatch project.list to see the projects, project.create to make one, project.enter to open it.");
        }
        return await deps.dispatch(name, asObj(params).params ?? {}, { source: "agent" });
      },
    },
    {
      name: "describe_node_types",
      description: "The canvas node-type catalogue: cards, ports, data types and connection rules (optionally filtered).",
      inputSchema: {
        type: "object",
        properties: { query: { type: "string", description: "case-insensitive filter on id/name/category" } },
        additionalProperties: false,
      },
      guarded: true,
      run: (params) => deps.describeNodeTypes(optString(params, "query")),
    },
    {
      name: "get_runs",
      description:
        "Runs. With no scope: { active, recent } — each a page { items, total, returned, offset, next } (recent = the ring of the last 100 finished). scope \"active\" | \"recent\" | \"history\" answers { scope, runs: page }; history is the durable record of the open project (up to 2,000, newest first, survives restarts). offset + limit page through `next`.",
      inputSchema: {
        type: "object",
        properties: {
          scope: { type: "string", enum: ["active", "recent", "history"], description: "which runs (omit for active + recent)" },
          ...PAGE_PROPS,
        },
        additionalProperties: false,
      },
      guarded: true,
      run: async (params) => {
        const scope = optString(params, "scope");
        if (scope !== undefined && scope !== "active" && scope !== "recent" && scope !== "history") throw kerr("BAD_PARAMS", `"scope" must be active, recent or history`);
        const o = pageOpts(params, 500, 100);
        const { active, recent } = deps.getRuns();
        if (scope === undefined) return { active: pageOf(active, { max: 500, defaultLimit: 500 }), recent: pageOf(recent, o) };
        if (scope === "history") return { scope, runs: pageOf(await deps.runHistory(), o) };
        return { scope, runs: pageOf(scope === "active" ? active : recent, o) };
      },
    },
    {
      name: "cancel_run",
      description: "Cancel one active run by id (dispatches run.cancel).",
      inputSchema: {
        type: "object",
        properties: { runId: { type: "string", description: "run id from get_runs" } },
        required: ["runId"],
        additionalProperties: false,
      },
      guarded: true,
      run: async (params) => await deps.dispatch("run.cancel", { runId: needString(params, "runId") }, { source: "agent" }),
    },
    {
      name: "get_terminal",
      description:
        "Terminal log lines (the ring keeps 2,500), filterable by level (debug|info|warn|error) and pluginId ('core' = the kernel). Answer { lines: page, dropped? }: the page holds the newest `limit` lines (default 100, max 600); offset counts back from the newest line, and `next` asks for the older ones; dropped = lines the ring already evicted.",
      inputSchema: {
        type: "object",
        properties: {
          level: { type: "string", enum: ["debug", "info", "warn", "error"], description: "only this level" },
          limit: { type: "number", description: "lines per page (default 100, max 600)" },
          offset: { type: "number", description: "skip the newest N matching lines (pass the answer's `next` back for older ones)" },
          pluginId: { type: "string", description: "only this plugin's channel ('core' for the kernel)" },
        },
        additionalProperties: false,
      },
      guarded: true,
      run: (params) => {
        const level = optString(params, "level");
        const pluginId = optString(params, "pluginId");
        const ring = deps.terminal();
        const matching = ring.filter((e) => (!level || e.level === level) && (!pluginId || e.pluginId === pluginId));
        const page = tailPageOf(matching, pageOpts(params, 600, 100));
        const lines = {
          ...page,
          items: page.items.map((e) => ({
            time: e.time,
            level: e.level,
            tag: e.tag,
            text: e.text,
            ...(e.detail ? { detail: e.detail } : {}),
            pluginId: e.pluginId,
          })),
        };
        const lastId = ring.length > 0 ? ring[ring.length - 1].id : undefined;
        const dropped = lastId !== undefined ? Math.max(0, lastId - ring.length) : undefined;
        return { lines, ...(dropped !== undefined ? { dropped } : {}) };
      },
    },
    {
      name: "get_action_log",
      description:
        "The action log (every dispatched command, newest last): name, source (⚡ = agent), ok, summarized params. Answer { entries: page, note }. source \"ring\" (default) = this session's last 200; \"history\" = the durable tail of the open project (up to 2,000, survives restarts). offset counts back from the newest; `next` asks for older ones. Params are summarised when recorded (200 characters, 5 items, 3 levels) and cannot be fetched whole.",
      inputSchema: {
        type: "object",
        properties: {
          source: { type: "string", enum: ["ring", "history"], description: "this session's ring (default) or the durable history" },
          limit: { type: "number", description: "entries per page (default 100, max 500)" },
          offset: { type: "number", description: "skip the newest N entries (pass the answer's `next` back)" },
        },
        additionalProperties: false,
      },
      guarded: true,
      run: async (params) => {
        const source = optString(params, "source");
        if (source !== undefined && source !== "ring" && source !== "history") throw kerr("BAD_PARAMS", `"source" must be ring or history`);
        // the durable tail comes newest first; both pages read oldest → newest like the log
        const all = source === "history" ? [...(await deps.actionHistory())].reverse() : deps.actionLog();
        const page = tailPageOf(all, pageOpts(params, 500, 100));
        return {
          entries: {
            ...page,
            items: page.items.map((e) => ({
              name: e.name,
              source: e.source,
              ok: e.ok,
              ts: e.ts,
              durationMs: e.durationMs,
              params: e.params,
              ...(e.error ? { error: e.error } : {}),
              ...(e.pluginId ? { pluginId: e.pluginId } : {}),
              ...(e.snapshotted ? { snapshotted: true } : {}),
            })),
          },
          note: "params are summarised at 200 characters (5 items, 3 levels) when recorded and cannot be fetched whole; use the command's own read (get_graph, library.get, ...) for full values",
        };
      },
    },
    {
      name: "undo",
      description: "Undo the last step of the active surface — the panel the user clicked last (the canvas, the strip under it, the Studio timeline), else the focused tab (dispatches history.undo).",
      inputSchema: NO_PARAMS,
      guarded: true,
      run: async () => await deps.dispatch("history.undo", {}, { source: "agent" }),
    },
    {
      name: "docs_list",
      description: "Every indexed document (handbook + enabled plugin docs): groups, plus docs = a page of entries without bodies (each says its size in bytes). offset + limit page through `next`; docs_get fetches one.",
      inputSchema: { type: "object", properties: { ...PAGE_PROPS }, additionalProperties: false },
      guarded: true,
      run: (params) => {
        const { groups, entries } = deps.docs();
        const page = pageOf(entries, pageOpts(params, 500, 100));
        return {
          groups,
          docs: {
            ...page,
            items: page.items.map((e) => {
              const { body, markdown, ...rest } = e;
              return { ...rest, bytes: byteLength(markdown ?? body) };
            }),
          },
        };
      },
    },
    {
      name: "docs_get",
      description: "One document by id (ids come from docs_list or docs_search): its markdown body without the frontmatter. { raw: true } also returns the page as written, frontmatter included (`markdown`).",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "doc id from docs_list" },
          raw: { type: "boolean", description: "also return `markdown`, the page with its frontmatter" },
        },
        required: ["id"],
        additionalProperties: false,
      },
      guarded: true,
      run: (params) => {
        const id = needString(params, "id");
        const entry = deps.docs().entries.find((e) => e.id === id);
        if (!entry) throw kerr("NOT_FOUND", `no doc "${id}"`, "docs_list shows what exists");
        if (optBool(params, "raw") === true) return entry;
        const { markdown: _markdown, ...once } = entry;
        return once;
      },
    },
    {
      name: "docs_search",
      description: "Scored search over doc titles, descriptions, headings and bodies. Answer { hits: page }: total = every match, offset + limit (1..50, default 20) page through `next`.",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "search text" },
          offset: PAGE_PROPS.offset,
          limit: { type: "number", description: "hits per page (1..50, default 20)" },
        },
        required: ["query"],
        additionalProperties: false,
      },
      guarded: true,
      run: (params) => {
        const entries = deps.docs().entries;
        // the index answers every match; the page says how many there were
        const all = deps.searchDocs(entries, needString(params, "query"), Math.max(1, entries.length));
        return { hits: pageOf(all, pageOpts(params, 50, 20)) };
      },
    },
    {
      name: "briefing",
      description:
        "A briefing for one plan and stage: the state, the rules in scope, the budget and what is waiting for a person. A read — it never touches the command bus. Answers NOT_AVAILABLE while the production plugin is off.",
      inputSchema: {
        type: "object",
        properties: {
          planId: { type: "string", description: "the plan (plan.list shows them); omit for the open project's current plan" },
          stage: { type: "string", description: "a stage id of the plan's playbook; omit for the current stage" },
        },
        additionalProperties: false,
      },
      guarded: true,
      run: async (params) => {
        const source = getBriefingSource();
        if (!source) throw kerr("NOT_AVAILABLE", "No plan source: the production plugin is off.");
        const planId = optString(params, "planId");
        const stage = optString(params, "stage");
        return await source({ ...(planId ? { planId } : {}), ...(stage ? { stage } : {}) });
      },
    },
  ];
}
