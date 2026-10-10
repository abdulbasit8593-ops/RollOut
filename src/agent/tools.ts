// Phase 10: the 14 agent tools (P10.3). This is the app layer — it may touch
// kernel singletons and plugin stores — but everything arrives INJECTED via
// `AgentToolDeps` so the tests can drive the tools with fakes (M8).
//
// The read/write split (M8, chapter 17): READ tools call the kernel and stores
// directly and leave NO action-log entries — an agent polling get_state must
// not flood the 200-entry ring. MUTATING tools (dispatch, cancel_run, undo) go
// through the command bus with `source: "agent"`, which is what makes the ⚡
// badge appear in the Actions panel.
import type { AgentTool } from "../kernel/agent/bridge";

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
}
export interface AgentDocEntry {
  id: string;
  title: string;
  body: string;
}

export interface AgentToolDeps {
  /** The kernel snapshot (KernelSnapshot; typed loosely so fakes stay light). */
  getSnapshot(): { canvas?: unknown };
  getRuns(): { active: unknown[]; recent: unknown[] };
  /** The ONLY door to mutations — the wiring binds this to kernel.dispatch. */
  dispatch(name: string, params: unknown, opts: { source: "agent" }): Promise<unknown>;
  /** Is a project open? The dispatch tool is unguarded so an agent can open one — it refuses everything but an "always" command until then. */
  projectOpen(): boolean;
  /** ALL command descriptors (bus.listCommands() unfiltered) — the tools filter
   *  by agentVisible themselves, so "unknown" and "forbidden" stay distinct. */
  listCommands(): AgentCommandDescriptor[];
  actionLog(): readonly AgentActionEntry[];
  terminal(): readonly AgentTermEntry[];
  docs(): { groups: unknown[]; entries: AgentDocEntry[] };
  searchDocs(entries: AgentDocEntry[], query: string, limit?: number): unknown;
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

const NO_PARAMS = { type: "object", properties: {}, additionalProperties: false } as const;

export function buildAgentTools(deps: AgentToolDeps): AgentTool[] {
  return [
    {
      name: "get_state",
      description:
        "The status tool (never guarded): the kernel snapshot (project, canvas summary, active runs, queue, media stats) plus the last 3 failed actions. Call this first.",
      inputSchema: NO_PARAMS,
      guarded: false,
      run: () => ({
        snapshot: deps.getSnapshot(),
        recentErrors: deps
          .actionLog()
          .filter((e) => !e.ok)
          .slice(-3)
          .map((e) => ({ name: e.name, source: e.source, ts: e.ts, error: e.error })),
      }),
    },
    {
      name: "get_graph",
      description:
        "The open canvas as a compact graph: nodes with whitelisted data (media as keys, never bytes), edges with ids. null when no canvas is open.",
      inputSchema: NO_PARAMS,
      guarded: true,
      run: () => ({ graph: deps.getSnapshot().canvas ?? null }),
    },
    {
      name: "list_commands",
      description: "Every agent-visible command with its JSON-Schema params and its availability (always | projectOpen | canvasOpen). Works with no project open. Dispatch them with the dispatch tool.",
      inputSchema: NO_PARAMS,
      guarded: false,
      run: () => ({ commands: deps.listCommands().filter((c) => c.agentVisible) }),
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
      description: "Active runs plus the recent ring (finished/cancelled, up to 100).",
      inputSchema: NO_PARAMS,
      guarded: true,
      run: () => deps.getRuns(),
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
      description: "Recent terminal log lines, filterable by level (debug|info|warn|error) and pluginId ('core' = the kernel).",
      inputSchema: {
        type: "object",
        properties: {
          level: { type: "string", enum: ["debug", "info", "warn", "error"], description: "only this level" },
          limit: { type: "number", description: "newest N lines (default 100, max 600)" },
          pluginId: { type: "string", description: "only this plugin's channel ('core' for the kernel)" },
        },
        additionalProperties: false,
      },
      guarded: true,
      run: (params) => {
        const level = optString(params, "level");
        const pluginId = optString(params, "pluginId");
        const limit = Math.max(1, Math.min(optNumber(params, "limit") ?? 100, 600));
        const lines = deps
          .terminal()
          .filter((e) => (!level || e.level === level) && (!pluginId || e.pluginId === pluginId))
          .slice(-limit)
          .map((e) => ({
            time: e.time,
            level: e.level,
            tag: e.tag,
            text: e.text,
            ...(e.detail ? { detail: e.detail } : {}),
            pluginId: e.pluginId,
          }));
        return { lines };
      },
    },
    {
      name: "get_action_log",
      description: "The action log (every dispatched command, newest last): name, source (⚡ = agent), ok, summarized params.",
      inputSchema: {
        type: "object",
        properties: { limit: { type: "number", description: "newest N entries (default 100, max 200)" } },
        additionalProperties: false,
      },
      guarded: true,
      run: (params) => {
        const limit = Math.max(1, Math.min(optNumber(params, "limit") ?? 100, 200));
        const entries = deps
          .actionLog()
          .slice(-limit)
          .map((e) => ({
            name: e.name,
            source: e.source,
            ok: e.ok,
            ts: e.ts,
            durationMs: e.durationMs,
            params: e.params,
            ...(e.error ? { error: e.error } : {}),
            ...(e.pluginId ? { pluginId: e.pluginId } : {}),
            ...(e.snapshotted ? { snapshotted: true } : {}),
          }));
        return { entries };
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
      description: "Every indexed document (handbook + enabled plugin docs): groups and entries without bodies. docs_get fetches one.",
      inputSchema: NO_PARAMS,
      guarded: true,
      run: () => {
        const { groups, entries } = deps.docs();
        return {
          groups,
          docs: entries.map((e) => {
            const { body: _body, ...rest } = e;
            return rest;
          }),
        };
      },
    },
    {
      name: "docs_get",
      description: "One document's full markdown body by id (ids come from docs_list or docs_search).",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string", description: "doc id from docs_list" } },
        required: ["id"],
        additionalProperties: false,
      },
      guarded: true,
      run: (params) => {
        const id = needString(params, "id");
        const entry = deps.docs().entries.find((e) => e.id === id);
        if (!entry) throw kerr("NOT_FOUND", `no doc "${id}"`, "docs_list shows what exists");
        return entry;
      },
    },
    {
      name: "docs_search",
      description: "Scored search over doc titles, descriptions, headings and bodies.",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "search text" },
          limit: { type: "number", description: "max hits (default 20)" },
        },
        required: ["query"],
        additionalProperties: false,
      },
      guarded: true,
      run: (params) => ({
        hits: deps.searchDocs(deps.docs().entries, needString(params, "query"), optNumber(params, "limit")),
      }),
    },
  ];
}
