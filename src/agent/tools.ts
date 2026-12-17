// Phase 10: the 16 agent tools (P10.3; `briefing` joined with the harness, `notices` with the door v2). This is the app layer — it may touch
// kernel singletons and plugin stores — but everything arrives INJECTED via
// `AgentToolDeps` so the tests can drive the tools with fakes (M8).
//
// The read/write split (M8, chapter 17): READ tools call the kernel and stores
// directly and leave NO action-log entries — an agent polling get_state must
// not flood the 200-entry ring. MUTATING tools (dispatch, cancel_run, undo) go
// through the command bus with `source: "agent"`, which is what makes the ⚡
// badge appear in the Actions panel.
//
// The door v2 (FR-AGT-07/08/09, FR-CHK-09): every mutating tool checks the
// session's ROLE first (roleAllows — "you are the checker" comes before the
// person-only and project rules), the dispatch tool asks every change to NAME
// its project (`project`), a failed command comes back in the one error shape,
// and the `notices` tool reads what happened since the session's last call.
import { NO_AGENT_CALL, type AgentTool, type AgentToolCall } from "../kernel/agent/bridge";
import { getBriefingSource } from "../kernel/agent/briefing";
import { toAgentError } from "../kernel/agent/errorGuide";
import { NOTICE_MAX_PAGE, NOTICE_MAX_WAIT_SEC, type NoticeBoard } from "../kernel/agent/notices";
import { AGENT_ROLES, isAgentRole, roleAllows, type AgentCall } from "../kernel/protocol/agentRoles";
import type { CommandRisk } from "../kernel/protocol/commands";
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
  /** read | change | spend | outward — a role decides by it; a command without one counts as "change" */
  risk?: string;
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
  /** The ONLY door to mutations — the wiring binds this to kernel.dispatch. `agent` = the calling session and its role (absent outside a session). */
  dispatch(name: string, params: unknown, opts: { source: "agent"; agent?: AgentCall }): Promise<unknown>;
  /** Is a project open? The dispatch tool is unguarded so an agent can open one — it refuses everything but an "always" command until then. */
  projectOpen(): boolean;
  /** The open project's id and name (the dispatch tool's `project` must name it); absent or null = none is open. */
  openProject?(): { id: string; name: string } | null;
  /** The notices board (FR-AGT-09); absent = the notices tool answers NOT_AVAILABLE. */
  notices?: NoticeBoard;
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

/** KernelError-shaped throw — the bridge passes `code` (and a `next` the thrower knows) through to the caller. */
function kerr(code: string, message: string, detail?: string, next?: string): Error {
  return Object.assign(new Error(message), { code, ...(detail ? { detail } : {}), ...(next ? { next } : {}) });
}

/** The risk a role check reads: the command's own, else "change" (a command without a label is not trusted as a read). */
function riskOf(d: AgentCommandDescriptor): CommandRisk {
  return d.risk === "read" || d.risk === "change" || d.risk === "spend" || d.risk === "outward" ? d.risk : "change";
}

/** FR-CHK-09: the session's role may not run this command — FORBIDDEN, naming the role, before any other rule. */
function guardRole(call: AgentToolCall, d: AgentCommandDescriptor): void {
  if (roleAllows(call.role, d.name, riskOf(d))) return;
  throw Object.assign(new Error(`This connection is the ${call.role}; a ${call.role} may not run ${d.name} (${riskOf(d)}).`), {
    code: "FORBIDDEN",
    meaning: `The ${call.role} role limits what this connection may dispatch.`,
    next: `Leave ${d.name} to a person or to a connection with another role (open a new connection, then briefing { role }).`,
  });
}

/** The descriptor of a command the agent door runs itself (cancel_run, undo); unknown = no extra rule. */
function guardRoleByName(deps: AgentToolDeps, call: AgentToolCall, name: string): void {
  const d = deps.listCommands().find((c) => c.name === name);
  if (d) guardRole(call, d);
}

/** The options of an agent's dispatch: the session and role ride along only when there is a session. */
function agentOpts(call: AgentToolCall): { source: "agent"; agent?: AgentCall } {
  return call.session === null ? { source: "agent" } : { source: "agent", agent: { session: call.session, role: call.role } };
}

/** A failed command result (a value, not a throw) gets the one error shape: meaning, next and charged. */
function shapedResult(r: unknown): unknown {
  if (!r || typeof r !== "object") return r;
  const res = r as { ok?: unknown; error?: unknown };
  if (res.ok !== false || !res.error || typeof res.error !== "object") return r;
  const e = res.error as { code?: unknown; message?: unknown; detail?: unknown; meaning?: unknown; next?: unknown; charged?: unknown };
  if (typeof e.code !== "string") return r;
  return { ...res, error: toAgentError({ code: e.code, message: typeof e.message === "string" ? e.message : e.code, ...(typeof e.detail === "string" ? { detail: e.detail } : {}), meaning: e.meaning, next: e.next, charged: e.charged }) };
}

/** S3: what the dispatch tool says when a change does not name its project. */
export const NAME_THE_PROJECT = "Name the project: dispatch { name, params, project: <id from get_state> }.";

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
        "The status tool (never guarded): who you are (agent: your session id and role), the kernel snapshot (project, canvas summary, active runs, queue, media stats) plus the last 3 failed actions (recentErrorsTotal says how many failed in the ring; get_action_log gives the rest). Call this first.",
      inputSchema: NO_PARAMS,
      guarded: false,
      run: (_params, call = NO_AGENT_CALL) => {
        const failed = deps.actionLog().filter((e) => !e.ok);
        return {
          agent: { session: call.session, role: call.role },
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
        "Run a command (the same path the UI uses). Only agent-visible commands are allowed, and only those your role allows (briefing { role }); the result carries ok/error and durationMs (a failed one: code, message, meaning, next, charged). Every command that is not a read must name its project (project = the id or exact name get_state shows; a wrong one runs nothing: WRONG_PROJECT). With no project open only the commands available 'always' run (project.list, project.create, project.enter); the rest answer NO_PROJECT.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "command name from list_commands" },
          params: { type: "object", description: "the command's params (see its paramsSchema)" },
          project: { type: "string", description: "the open project's id (or exact name) from get_state — required for every command that is not a read" },
        },
        required: ["name"],
        additionalProperties: false,
      },
      mayCharge: true,
      // unguarded on purpose: the bridge's NO_PROJECT guard used to refuse `dispatch project.enter`, the very command its
      // own advice named (the owner's MCP test, 2026-10-11) — the tool decides by the command's availability instead
      guarded: false,
      run: async (params, call = NO_AGENT_CALL) => {
        const name = needString(params, "name");
        const project = optString(params, "project");
        const d = deps.listCommands().find((c) => c.name === name);
        if (!d) throw kerr("UNKNOWN_COMMAND", `no command named "${name}"`, "list_commands shows what exists");
        guardRole(call, d); // the role first: a checker hears "you are the checker" before any other rule
        if (!d.agentVisible) throw kerr("FORBIDDEN", `"${name}" is not agent-dispatchable`, "list_commands shows what is", "Leave it to a person in the app; list_commands shows what an agent may dispatch.");
        if (!deps.projectOpen() && d.availableWhen !== "always") {
          throw kerr("NO_PROJECT", "Open a project in the app first.", "dispatch project.list to see the projects, project.create to make one, project.enter to open it.");
        }
        // S3: a change names its project; a project that is not the open one runs nothing. An "always" command (the
        // project gate's list / create / enter) is how an agent chooses a project, so it is not asked for one.
        if (d.availableWhen !== "always") {
          if (project === undefined || project.trim() === "") {
            if (riskOf(d) !== "read") throw kerr("BAD_PARAMS", `"${name}" changes something: name the project it is for.`, undefined, NAME_THE_PROJECT);
          } else {
            const open = deps.openProject?.() ?? null;
            if (!open || (project !== open.id && project !== open.name)) {
              throw kerr(
                "WRONG_PROJECT",
                open ? `The open project is "${open.name}" (${open.id}), not "${project}". Nothing ran.` : `No project is open, not "${project}". Nothing ran.`,
                undefined,
                "Call get_state for the open project; open the one you meant with dispatch project.enter, or name the open one.",
              );
            }
          }
        }
        return shapedResult(await deps.dispatch(name, asObj(params).params ?? {}, agentOpts(call)));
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
      run: async (params, call = NO_AGENT_CALL) => {
        const runId = needString(params, "runId");
        guardRoleByName(deps, call, "run.cancel");
        return shapedResult(await deps.dispatch("run.cancel", { runId }, agentOpts(call)));
      },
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
      run: async (_params, call = NO_AGENT_CALL) => {
        guardRoleByName(deps, call, "history.undo");
        return shapedResult(await deps.dispatch("history.undo", {}, agentOpts(call)));
      },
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
        "A briefing for one plan and stage: the state, the rules in scope, the budget and what is waiting for a person. A read — it never touches the command bus. Answers NOT_AVAILABLE while the production plugin is off. role (planner | maker | checker) makes this connection that role — ONCE: a planner never generates, a maker never edits the plan or its lessons, a checker only reads and answers looks; asking for another role later answers FORBIDDEN (open a new connection for it). A role's own briefing answers when one is registered.",
      inputSchema: {
        type: "object",
        properties: {
          planId: { type: "string", description: "the plan (plan.list shows them); omit for the open project's current plan" },
          stage: { type: "string", description: "a stage id of the plan's playbook; omit for the current stage" },
          role: { type: "string", enum: [...AGENT_ROLES], description: "take this role for this connection (once): planner, maker or checker" },
        },
        additionalProperties: false,
      },
      guarded: true,
      run: async (params, call = NO_AGENT_CALL) => {
        const role = optString(params, "role");
        if (role !== undefined) {
          if (!isAgentRole(role)) throw kerr("BAD_PARAMS", `"role" must be one of ${AGENT_ROLES.join(", ")}`);
          call.takeRole(role);
        }
        const source = getBriefingSource(call.role);
        if (!source) throw kerr("NOT_AVAILABLE", "No plan source: the production plugin is off.");
        const planId = optString(params, "planId");
        const stage = optString(params, "stage");
        return await source({ ...(planId ? { planId } : {}), ...(stage ? { stage } : {}), ...(call.role ? { role: call.role } : {}) });
      },
    },
    {
      name: "notices",
      description: `What happened since this connection last asked (FR-AGT-09): takes that arrived or ended, marks, notes, gates, check verdicts, money approved or held, worker states, cards whose run ended, pauses — of the open project and the shared ones. Every answer of every tool says notices: <how many are new>; this tool reads them (oldest first) and moves your cursor. wait (0..${NOTICE_MAX_WAIT_SEC} s) answers as soon as one arrives, or empty when the wait ends. Answer { items, total, returned, next }.`,
      inputSchema: {
        type: "object",
        properties: {
          wait: { type: "number", description: `seconds to wait for a notice when none is new (0..${NOTICE_MAX_WAIT_SEC}; default 0)` },
          max: { type: "number", description: `notices per answer (1..${NOTICE_MAX_PAGE}; default 50); next says when more are waiting` },
        },
        additionalProperties: false,
      },
      guarded: true,
      run: async (params, call = NO_AGENT_CALL) => {
        const wait = optNumber(params, "wait");
        const max = optNumber(params, "max");
        if (wait !== undefined && (wait < 0 || wait > NOTICE_MAX_WAIT_SEC)) throw kerr("BAD_PARAMS", `"wait" must be 0..${NOTICE_MAX_WAIT_SEC} seconds`);
        if (max !== undefined && (max < 1 || max > NOTICE_MAX_PAGE)) throw kerr("BAD_PARAMS", `"max" must be 1..${NOTICE_MAX_PAGE}`);
        if (!deps.notices) throw kerr("NOT_AVAILABLE", "Notices are not wired in this build.");
        return await deps.notices.read(call.session, { ...(max !== undefined ? { max } : {}), ...(wait !== undefined ? { waitSec: wait } : {}) });
      },
    },
  ];
}
