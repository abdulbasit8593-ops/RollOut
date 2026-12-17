# 17. Agents and automation: the MCP gateway, recipes and the action log

## Purpose

B-Roll Canvas can be driven by a program instead of a person. An *agent* (an AI tool such as Claude Code, or a plain script) reads the app's state, runs its commands and reads its logs — so the app can be operated and diagnosed without a human at the keyboard. This works because of one design choice: every user action is a *command* on one command bus ([chapter 4](04-the-kernel.md)). If clicking a button is `dispatch("canvas.addTextNote")`, then an agent that can call `dispatch` can do what the button does, with the same validation, the same undo step and the same log entry.

The goal is three-fold. An agent should be able to **operate** the app (add cards, set prompts, run generators, cut a timeline). It should be able to **diagnose** it (read the Terminal, the action log, the performance sampler, the docs). And it should never be able to do something the user could not see or undo. Underneath all three: an agent sees the same truth the user sees — a card's status exactly as its pill shows it, derived from the card's run and its recorded outcome, never a raw word out of the card's data.

The shape of the solution: the desktop app runs a tiny HTTP server on `127.0.0.1` (your own computer only) that speaks *MCP* — the Model Context Protocol, a standard way for an AI tool to discover and call another program's *tools*. The server lives in the Rust process ([gateway.rs](../../src-tauri/src/gateway.rs)) and answers nothing itself: it forwards every call into the app window as a Tauri event and waits for the answer. Inside the window a pure *router* ([bridge.ts](../../src/kernel/agent/bridge.ts)) finds the tool and runs it; the sixteen tools ([tools.ts](../../src/agent/tools.ts)) either read kernel state directly or dispatch a command with `source: "agent"`, which is what makes the ⚡ badge appear in the Terminal. Every MCP connection is a *session* the gateway names; a session may take one *role* (planner, maker, checker) that limits which commands it may run, every refusal reads the same way (what happened, what it means, what to do next, whether credits were charged), every answer counts the *notices* waiting for that session, and a command that changes a project must name that project. Every route except `GET /health` needs a *bearer token* that is freshly generated on each launch and shown in exactly one place, Settings → Agent. Two more pieces complete the picture: *recipes* (saved command sequences an agent or a person can replay) and the *action log* (the record of every command the bus ran, in memory and on disk).

## Words you need

| Term | Meaning |
| --- | --- |
| agent | A program (Claude Code, any MCP client, a curl script) that drives the app through the gateway instead of the mouse. |
| MCP | Model Context Protocol — a JSON-RPC standard through which an AI tool lists and calls another program's *tools*. |
| tool | One named operation the gateway offers to agents (`get_state`, `dispatch`, …). Not a command: a tool may *call* commands. |
| JSON-RPC | A tiny request/response format over JSON: `{ "jsonrpc": "2.0", "id", "method", "params" }` in, `result` or `error` out. |
| gateway | The axum HTTP server inside the Rust process that accepts agent calls on `127.0.0.1`. |
| bearer token | A password sent in the `Authorization: Bearer <token>` header. Here: a random uuid made at every launch. |
| loopback | The `127.0.0.1` address — traffic that never leaves this computer. |
| Tauri event | A message from the Rust process to the web page (`emit` / `listen`). Distinct from a kernel *hub event*. |
| invoke | A call from the web page into a Rust `#[tauri::command]`. |
| oneshot channel | A single-use mailbox: one side waits for exactly one value, the other side drops it in. |
| transport | The object that carries requests into the router and answers back out. The Tauri transport is one implementation; tests use a fake. |
| router (bridge) | The kernel module that matches a request to a tool, guards it, runs it and answers exactly once. |
| guarded tool | A tool that needs an open project; it answers `NO_PROJECT` otherwise. `get_state`, `list_commands`, `describe_command` and `dispatch` are unguarded — `dispatch` applies its own rule: with no project open only a command whose `availableWhen` is `always` runs (`project.list`, `project.create`, `project.enter`). |
| agent-visible | A command whose spec says `agentVisible: true`. Only these may be dispatched, described or listed by an agent. |
| source | Who dispatched a command: `ui`, `keyboard`, `agent`, `plugin` or `system`. Stored on every log entry. |
| session | One MCP connection. The gateway answers `initialize` with a fresh `Mcp-Session-Id` header (32 lowercase hex characters); the client sends it back on every later call and the gateway forwards it to the page as `session` (`null` when a client sends none). |
| role | What a session is for — `planner`, `maker` or `checker` (`AGENT_ROLES`). Taken once, through the `briefing` tool's `role`; it limits which commands the session may run (`ROLE_LIMITS`). A session without a role is unrestricted. |
| notice | A short line about something that happened in the app (a take changed, a verdict landed, a spend changed, a worker restarted, a card's run ended). The app keeps the last 500; each session reads the ones it has not seen through the `notices` tool. |
| error shape | What every refusal an agent receives looks like: `{ code, message, detail?, meaning, next, charged }` — what happened, what it means, what to do next, and whether credits were spent (`no`, `yes` or `unknown`). |
| risk | What a command may do to the world: `read`, `change`, `spend` or `outward` (sends something out of the app for free). Every registered command declares one. |
| project rule | A dispatched command that changes something names its project (`dispatch { …, project }`); a missing one is `BAD_PARAMS`, a wrong one `WRONG_PROJECT`, and nothing runs. |
| action log | The kernel's record of every command the bus ran (name, source, outcome, duration, summarized params) — except the reads (`risk: "read"`), which leave no audit line. |
| ring | A fixed-size list that drops its oldest entry when full. The in-memory action log is a ring of 200. |
| FIFO | First in, first out — the persisted action log keeps the newest 2000 entries per store and trims the oldest. |
| debounce | Waiting a short quiet period (500 ms) and then doing one write for everything that piled up. |
| recipe | A saved list of steps `{ name, params }` that `recipes.apply` replays in order. |
| placeholder | A `{{name}}` inside a recipe's params, filled at apply time; `{{$2.nodeId}}` reads step 2's result. |
| snapshot | One undo step. One user action takes one snapshot; a recipe of N mutating steps takes N. |
| kernel snapshot | The one JSON `kernel.getSnapshot()` returns: project, compact graph, active runs, queue, media stats. |
| compact graph | The open canvas as data an agent can read: nodes with whitelisted fields plus their derived status, edges as ids. Media as keys, never bytes. |
| derived status | The `status`, `lastRun` and `mediaReady` fields `graph.get` puts beside each node's data — computed from the card's run and its recorded outcome, the way the card's pill computes them. |
| run view | One run as `get_runs` hands it out: status, the cards it works for (`nodeIds`), its `lane` and `verb`, `ahead` while queued, progress and the `stalled` / `unresponsive` flags. |
| active surface | The panel the user clicked last (the canvas, the strip under it, the Studio timeline…). `history.undo {}` follows it. |
| Origin header | What a browser page sends to say which site it came from. Command-line clients send none. |
| DNS rebinding | An attack where a hostile web page makes the browser talk to `127.0.0.1`. The gateway refuses foreign origins. |
| constant-time comparison | Comparing two strings in a way whose duration does not reveal how many leading bytes matched. |
| log bridge | The module that narrates every command, hub event and window error into the Terminal. |
| span | A named duration the performance sampler keeps (`perf.span(label, ms)`); `debug.perf` lists the slowest of the last ten seconds. |
| declared counter | One of the names in `COUNTERS` (`src/debug/perf.ts`) — store updates, hub events, saves, graph-index builds, patch flushes, content revisions, poster reads, React Flow re-measures, Terminal notifies, media jobs queued; `debug.perf` reports each per second and as a running total. |

## How it works

### The path of one call

```text
  Claude Code / curl                     the Rust process                         the web page
 ────────────────────                ─────────────────────────                ───────────────────────────────
  POST /mcp  (bearer) ──────────────▶ gateway.rs
                                       origin_ok? authorized?
                                       initialize ── answered here + Mcp-Session-Id
                                       ping ── answered here
                                       tools/list, tools/call:
                                       forward(method, params, session)
                                         reqId = uuid, oneshot (tx, rx)
                                         emit "agent://request" ───────────▶ platform/agentBridge.ts  listen()
                                         await rx  (30 s)                          │
                                                                                   ▼
                                                                          kernel/agent/bridge.ts  (the router)
                                                                            tools/list? unknown? guarded + no project?
                                                                            25 s timer, tool.run(params, call)
                                                                            call = { session, role }; answer + notices count
                                                                                   │
                                                                                   ▼
                                                                          agent/tools.ts  (the 16 tools)
                                                                            reads  → kernel.getSnapshot(), stores
                                                                            writes → role? project? then
                                                                                     kernel.dispatch(name, params,
                                                                                       { source: "agent", agent })
                                                                                   │
                                       agent_response(reqId, body) ◀───────── invoke  (transport.respond)
                                         tx.send(body) → rx resolves
  ◀──────── 200 { jsonrpc, id, result }  call_result(body)
```

Three layers, three folders, and each one only knows the next: Rust knows HTTP and the event name; the platform file knows Tauri; the router knows tools; the tools know the kernel.

### The gateway server (Rust)

[gateway.rs](../../src-tauri/src/gateway.rs) starts from the app's `.setup()` hook in [main.rs](../../src-tauri/src/main.rs). `start()` first reads two environment variables: `BCV_AGENT_DISABLE=1` means no server at all, and `BCV_AGENT_PORT` moves the base port (default `8517`). `pick_port` binds `127.0.0.1:base`, then `base+1` … `base+9` — ten tries — with a synchronous std bind, so the port is known the moment setup finishes. A dedicated thread then owns a tokio runtime and serves; `main()` stays synchronous. The `Shared` record (token, port, a `running` flag, the pending map) is managed by Tauri so the three invokes can see it.

Three routes:

| Route | Auth | What it does |
| --- | --- | --- |
| `GET /health` | none | `{ ok, app: "b-roll-canvas", version, mcp: "/mcp" }` — a reachability probe; still origin-checked. |
| `POST /mcp` | bearer | The MCP streamable-HTTP endpoint. Rust answers `initialize` and `ping` itself; `tools/list` and `tools/call` are forwarded. |
| `POST /rpc` | bearer | Plain JSON for curl and scripts: `{ method, params }` in, the page's raw `{ ok, value }` / `{ ok: false, error }` out. |

`forward()` is the heart. It refuses when 256 calls are already pending (`BUSY`), makes a `reqId`, inserts a oneshot sender into the pending map, emits `agent://request` with `{ reqId, method, params }`, and awaits the receiver for at most 30 s (`FORWARD_TIMEOUT_SECS`). A `PendingGuard` removes the map entry in its destructor — the only cleanup that still runs when an HTTP client disconnects and axum drops the handler future mid-await. The `agent_response` invoke finds the sender by `reqId` and drops the page's answer in; an unknown `reqId` means the timeout already fired, and the late reply is ignored.

On `/mcp`, `initialize` echoes the client's protocol version when it is one of `2024-11-05`, `2025-03-26`, `2025-06-18`, else answers the newest. A message without an `id` is a notification and gets `202 Accepted`. A JSON array is refused (batching is not part of the newest revision). A tool's failure rides *inside* the MCP result as `{ content: [{ type: "text", text }], isError: true }` — only a transport problem (timeout, emit failure, busy) becomes a JSON-RPC error.

**Sessions.** `initialize` answers with a new `Mcp-Session-Id` header (`uuid::Uuid::new_v4().simple()` — 32 lowercase hex characters). Every later `/mcp` or `/rpc` call reads that header back (`session_of`: at most 128 characters of letters, digits, `-` and `_`, else none) and `forward` puts it on the event as `session` — `{ reqId, method, params, session }`, `null` when the client sent none. Rust keeps no table of sessions; it only names them. The bearer check, the origin check and the token are the same for every session. When the page's answer counts notices, `call_result` puts the count in the MCP result's `_meta.notices` and adds a second text line, `notices: N new (the notices tool reads them)`.

**The gateway's own refusals** use the one error shape too: a timeout, a full pending map or a failed emit rides as the JSON-RPC error's `data` with `meaning`, `next` and `charged` (`unknown` after a timeout — the page may still be working on a paid command — else `no`); `/rpc`'s `BAD_JSON` / `BAD_REQUEST` answer the same fields.

Two more invokes serve Settings: `get_agent_info` returns `{ running, port, token }` — the only place the token leaves Rust — and `agent_selftest` runs the health probe *in Rust*, because a `fetch` from the page to `127.0.0.1` is cross-origin, the gateway sends no CORS headers, and the browser would report failure against a healthy server.

### The page side: transport, wiring, router

[platform/agentBridge.ts](../../src/platform/agentBridge.ts) is the only file in the agent plumbing that imports `@tauri-apps`. `createTauriAgentTransport()` returns an `AgentTransport`: `onRequest(cb)` calls `listen("agent://request", …)` and returns an unsubscribe that also covers the race where `stop()` lands before `listen` has resolved; `respond(reqId, body)` is `invoke("agent_response", { reqId, result: body })`.

[agent/wiring.ts](../../src/agent/wiring.ts) is the meeting point. `startAgentBridge()` does nothing in the browser build (`isTauri` false — Settings → Agent says the gateway needs the desktop app). In Tauri it builds the `AgentToolDeps` — `kernel.getSnapshot`, `kernel.getRuns`, `kernel.dispatch`, the bus's unfiltered `listCommands`, the action log, the Terminal entries with `channelOf` precomputed, the Docs Hub store and its `searchDocs`, `describeNodeTypes`, `openProject` (the open project's id and name, for the project rule) and the *notice board* (`createNoticeBoard` from [notices.ts](../../src/kernel/agent/notices.ts), fed by one hub subscription per event in `NOTICE_EVENTS`) — and calls `createAgentBridge` with the Tauri transport, `buildAgentTools(deps)`, a `projectOpen()` probe over the projects store, and a log hook. The hook writes one Terminal line per call under the tag `agent` (topic `api`): `get_state ok in 3ms` at info, `dispatch failed (FORBIDDEN) in 1ms` at warn — the method name whitespace-collapsed and cut at 80 characters, never the params, never the token. The boot shell ([BrollCanvasApp.tsx](../../src/BrollCanvasApp.tsx)) runs this as the `agent bridge` boot step following the `app` step, so the first tool call sees a fully booted app.

[kernel/agent/bridge.ts](../../src/kernel/agent/bridge.ts) is the router. It is pure: no Tauri, no stores, no DOM — the transport and the `projectOpen` probe are injected, and `tests/kernelImports.test.ts` pins that this file imports neither `@tauri-apps` nor `src/platform`. `handle(msg)` does, in order:

1. `tools/list` is the MCP protocol layer, not a tool: answer every tool's `name`, `description`, `inputSchema` — never guarded, so a client can enumerate tools with no project open.
2. Unknown method → `METHOD_NOT_FOUND`.
3. A guarded tool with `projectOpen()` false → `NO_PROJECT` ("Open a project in the app first.", detail: call `get_state`, dispatch `project.list`, then `project.enter` or `project.create` — those run with no project open).
4. Start a 25 s timer (`DEFAULT_TOOL_TIMEOUT_MS`, under Rust's 30 s so the page names the failure); run the tool with the *call* — `{ session, role, takeRole }`, the session's role remembered by the router (at most 1,000 sessions); answer `{ ok: true, value }` or `{ ok: false, error }`. Every error goes through `toAgentError` ([errorGuide.ts](../../src/kernel/agent/errorGuide.ts)), so it carries `meaning`, `next` and `charged`. A thrown value that already carries a string `code` keeps it; anything else becomes `TOOL_ERROR`. A `TIMEOUT` on a tool that may spend (`dispatch`) says `charged: "unknown"`.
5. Every answer of a call with a session carries `notices` — how many notices that session has not read yet (the board below).

`respond` runs at most once per request, wraps the transport call in a promise so a rejected invoke (the window is closing) never becomes an unhandled rejection, and calls the log hook inside a try — a throwing logger must not break the listener. `stop()` sets a flag, unsubscribes and sweeps every timer: a request that still reaches the handler is dropped, and an in-flight tool finishing later answers nothing.

### The sixteen tools

Every tool below is guarded (needs an open project) except `get_state`, `list_commands`, `describe_command` and `dispatch`. `dispatch` is unguarded so that an agent can OPEN a project: with no project open it runs only a command whose `availableWhen` is `always` (`project.list`, `project.create`, `project.enter`, the `system.*` reads) and answers `NO_PROJECT` for the rest — the bridge's blanket guard once refused `dispatch project.enter`, the very command its own advice named. Reads leave no trace in the action log — the tool reads bypass the bus, and a command labelled `risk: "read"` that an agent dispatches (`plan.get`, `check.verdicts`, `spend.list` …) writes no entry either ([chapter 4](04-the-kernel.md)); the three mutating tools go through the bus with `source: "agent"`.

| Tool | Params | Returns | Errors beyond `NO_PROJECT` |
| --- | --- | --- | --- |
| `get_state` | — | `{ agent, snapshot, recentErrors, recentErrorsTotal, note }` — `agent` is this call's `{ session, role }`; the kernel snapshot (project, compact graph with derived card status, active run views, engine mode, test mode, queue, pending, ingest, media stats, schema version, `when`) plus the last three failed actions from the action log; `recentErrorsTotal` counts every failure in the ring and the note points to `get_action_log`. **Never guarded — call it first.** | — |
| `get_graph` | — | `{ graph }` — the snapshot's compact graph: nodes with whitelisted data plus each node's derived `status`, its `lastRun` outcome and, on media cards, `mediaReady`; edges with ids; or `null` when no canvas is open. Each node carries `omittedKeys` (the data keys the view leaves out, names only) and the graph a `note` saying so. | — |
| `list_commands` | `namespace?`, `offset?`, `limit?`, `brief?` | `{ commands, total, returned, offset, next }` — every descriptor with `agentVisible: true` (title, description, JSON-Schema params and result, undo mode, availability, `risk`); no `limit` = every command; `brief: true` drops the schemas. Never guarded. | `BAD_PARAMS` |
| `describe_command` | `name` | That one descriptor. Never guarded. | `NOT_FOUND` (no such command), `FORBIDDEN` (exists but hidden) |
| `dispatch` | `name`, `params?`, `project?` | The bus's `CommandResult`: `{ id, ok: true, value?, durationMs }` or `{ id, ok: false, error, durationMs }` — a failed command's `error` in the one error shape. With no project open only an `availableWhen: "always"` command runs. A command that is not a `read` and not `always` must name the open project in `project` (its id or its exact name). | `UNKNOWN_COMMAND`, `FORBIDDEN` (the session's role, or not agent-visible), `NO_PROJECT` (a non-`always` command on the gate), `BAD_PARAMS` (no `project`), `WRONG_PROJECT`; inside the result: `BAD_PARAMS`, `NOT_AVAILABLE`, the handler's own codes |
| `describe_node_types` | `query?` | The node-type catalogue: cards, ports, data types, connection rules — filtered by a case-insensitive substring. | — |
| `get_runs` | `scope?` (`active` / `recent` / `history`), `offset?`, `limit?` | `{ active, recent }` (each a page) with no scope, else `{ scope, runs }` — run views of the live runs (queued and running, with `nodeIds`, `lane`, `verb`, `ahead`, progress, flags), the ring of finished ones (100) or the durable history of the open project (2,000, newest first). | `BAD_PARAMS` |
| `cancel_run` | `runId` | The result of `run.cancel { runId }`. A card's run is reached by card id through `dispatch run.cancel { nodeId }`. The session's role is checked first. | as `dispatch` |
| `get_terminal` | `level?`, `limit?` (≤ 600), `offset?`, `pluginId?` | `{ lines, dropped? }` — `lines` a page of `{ time, level, tag, text, detail?, pluginId }`, newest last, `offset` counting back from the newest; `pluginId: "core"` is the kernel; `dropped` = lines the 2,500-line ring evicted. | `BAD_PARAMS` |
| `get_action_log` | `source?` (`ring` / `history`), `limit?` (≤ 500), `offset?` | `{ entries, note }` — `entries` a page of `{ name, source, ok, ts, durationMs, params, error?, pluginId?, snapshotted? }`, newest last; `history` is the durable tail (2,000); the note says params were summarised when recorded. | `BAD_PARAMS` |
| `undo` | — | The session's role is checked first, then the result of `history.undo {}` — `{ applied, provider }`: one step back on the active surface (the panel the user clicked last — the canvas, the strip under it, the Studio timeline), else the shown tab's history; `provider` names the history that answered. | as `dispatch` |
| `docs_list` | `offset?`, `limit?` | `{ groups, docs }` — `docs` a page of indexed documents (handbook + enabled plugin docs) with `bytes` and no page text. | — |
| `docs_get` | `id`, `raw?` | One document with its markdown `body` once; `raw: true` adds `markdown` (frontmatter included). | `NOT_FOUND` |
| `docs_search` | `query`, `offset?`, `limit?` (1..50) | `{ hits }` — a page, scored over titles, descriptions, headings and bodies; `total` counts every match. | `BAD_PARAMS` |
| `briefing` | `planId?`, `stage?`, `role?` | What the briefing source answers (the production plugin's: state, rules in scope, budget, what waits for a person). `role` (`planner` / `maker` / `checker`) gives this session that role, once; the session's role picks the source registered for it, else the default one. A read; it never reaches the bus. | `NOT_AVAILABLE` (no source: the production plugin is off), `BAD_PARAMS` (a role without a session), `FORBIDDEN` (the session already has another role) |
| `notices` | `wait?` (0..20 s), `max?` (1..200, default 50) | A page of the notices this session has not read — `{ items, total, returned, next }`, each item `{ seq, at, type, summary, planId?, takeId?, slotId?, projectId? }` (`type` = the hub event it came from), oldest first. With none waiting it waits up to `wait` seconds and answers as soon as one lands. A full read moves the session's cursor to the newest notice; a cut page stops at its last item. | `BAD_PARAMS`, `NOT_AVAILABLE` (no board) |

Two distinctions matter for a small model retrying: `dispatch` answers `UNKNOWN_COMMAND` for a typo and `FORBIDDEN` for a real command that is not agent-visible; `describe_command` answers `NOT_FOUND` and `FORBIDDEN` the same way. Both are decided from the bus's *unfiltered* command list, which is why the wiring hands it in unfiltered.

Note the shape of a failed command through `dispatch`: the *tool* succeeds (`isError` absent) and its `value` is a `CommandResult` with `ok: false` and an error in the one error shape (`code`, `message`, `detail?`, `meaning`, `next`, `charged`). Only a tool-level refusal (`FORBIDDEN`, `UNKNOWN_COMMAND`, `NO_PROJECT`, `BAD_PARAMS` / `WRONG_PROJECT` of the project rule, `TIMEOUT`) sets `isError` — in the same shape.

### Reads bypass the bus; mutations dispatch as `agent`

The read tools call `kernel.getSnapshot()`, the run registry, the action log, the Terminal's log (`termLog`) and the Docs Hub store directly. They never dispatch, so an agent polling `get_state` every few seconds writes nothing into the 200-entry action log and the user's own actions stay visible. The three mutating tools — `dispatch`, `cancel_run`, `undo` — call `kernel.dispatch(name, params, { source: "agent" })`. The bus treats `agent` like any source: lookup, availability guard, zod parse, snapshot rule, handler, `command.completed` / `command.failed`, an `ActionEntry` with `source: "agent"`. That entry is what the Terminal's Actions chip and the Processes tab's "Last actions" render with the ⚡ badge.

`agentVisible` is *tool-layer* metadata. The bus never checks it — the UI dispatches hidden commands all day. The two agent doors check it: the `dispatch` tool, and `recipes.apply` when the caller's source is `agent` (see Recipes). A handler-side `uiOnly()` guard exists on top for the `plugins.*` commands and three Studio commands (delete sequence, export, play) — a second wall for the few commands where a wrong source would be worst.

### Sessions and roles

A *session* is one MCP connection; the gateway names it and the router remembers its *role*. A session takes a role once, by calling `briefing { role }`; asking again for the same role is fine, asking for another is `FORBIDDEN` ("This connection is the checker; open a new connection for another role."). A call without a session (an old client, a curl without the header) cannot take a role (`BAD_PARAMS`) and stays unrestricted. The role decides what the session may dispatch ([agentRoles.ts](../../src/kernel/protocol/agentRoles.ts), `ROLE_LIMITS`, `roleAllows`):

| Role | May run | Never runs |
| --- | --- | --- |
| `planner` | `read` and `change` commands | `plan.generate`, `plan.repair`, `plan.redoSame`, anything `spend` or `outward` |
| `maker` | `read`, `change` and `spend` commands | `knowledge.propose`, `knowledge.proposeFrom`, `plan.patch`, `plan.propose`, anything `outward` |
| `checker` | `read` commands, plus `check.answerLook` | everything else — it cannot generate, edit the plan or approve |

The role is checked in the tool layer — `dispatch`, `cancel_run` and `undo` — BEFORE the agent-visible check and the project rule, so a checker hears "a checker may not run plan.generate (spend)" instead of a lesson about projects. The bus learns who called too: the tools pass `{ source: "agent", agent: { session, role } }`, the bus puts it on the handler's context as `cctx.agent`, and a child command a handler dispatches inherits it. The person-only rules of chapter 19 still hold for every agent whatever its role.

### One error shape

Every refusal an agent receives — the router's, a tool's, a failed command inside `dispatch`'s result, the gateway's own — is `{ code, message, detail?, meaning, next, charged }` (`AgentErrorBody`). `message` says what happened, `meaning` what it means, `next` the one thing to do now, and `charged` whether credits were spent: `no`, `yes` or `unknown`. A thrower can set all three itself — `KernelError`'s fourth argument, `{ next?, meaning?, charged? }` — and its words win; otherwise `guideFor(code)` ([errorGuide.ts](../../src/kernel/agent/errorGuide.ts)) answers them from one table that covers every soft code and the door's own codes, with a fallback for any other. `charged` is `no` unless someone knows better: the bus marks a failed `spend` command whose handler started with a non-zero approved price `unknown` (the provider may have billed before the failure), and the router marks a `dispatch` that timed out `unknown`.

### The project on every change

A command an agent dispatches that is neither a `read` nor `availableWhen: "always"` must name the open project: `dispatch { name, params, project }`, where `project` is the project's id or its exact name (`get_state` shows both). No `project` → `BAD_PARAMS` with `next` `Name the project: dispatch { name, params, project: <id from get_state> }.`; a project that is not the open one → `WRONG_PROJECT`; in both cases nothing runs. An `always` command (`project.enter`, `project.list`, `project.create`) ignores `project` — it is how an agent reaches a project in the first place. A read needs none: looking at the wrong project changes nothing.

### Notices: what happened since the last call

The *notice board* ([notices.ts](../../src/kernel/agent/notices.ts)) turns a few hub events into one-sentence notices: `plan.changed` (only for takes, marks, notes and gates), `plan.noteAdded`, `check.verdict`, `spend.changed`, `worker.statusChanged`, `node.statusChanged` (only a recorded outcome), `run.paused`, `gen.paused`. It keeps the last 500 (a ring). Each session has a cursor; a new session starts at the newest notice, so it sees only what happens after it arrived. Every answer the router gives a session carries `notices` — the count it has not read — and the `notices` tool reads them as a page; with nothing waiting, `wait` (up to 20 s) holds the call until one lands. A notice names its project when its event does; a session sees the notices of the open project and those that name none. The board forgets the oldest of more than 1,000 sessions.

### Every command declares a risk

Every registered command declares `risk` (chapter 4): `read`, `change`, `spend` or `outward`. The bus acts on `read` (no audit line) and `spend` (the spend gate); the agent door acts on all four (the roles, the project rule). A command without a label would count as `change` at the door, but none exists: `tests/commandRisk.test.ts` registers every core command and every core plugin's and fails on a missing label. The `outward` commands send something out of the app for free — `flow.uploadMedia`, `flow.downloadOptions`, `flow.listProjects`, `flow.useProject`, `flow.pickDownload`, `docs.aiStructure`.

### What an agent sees of a card: the derived status

`graph.get` (and the `canvas` inside `get_state`) never shows a raw status word — a card's data holds none ([chapter 4](04-the-kernel.md), the node status standard). A card's live state is its run in the run registry; how its last run ended is `lastRun`, written by one writer. `compactGraph` ([graphView.ts](../../src/commands/graphView.ts)) gets the run registry injected and adds three DERIVED fields beside each node's whitelisted `data`:

| Field | When it appears | What it says |
| --- | --- | --- |
| `status` | on a type that shows a status (its manifest's `ui.status` pill is not `none`), and on any card that has a run or a recorded outcome | `idle`, `queued`, `running`, `done`, `failed`, `cancelled`, `interrupted` — or `unknown` for an unreadable outcome — resolved exactly as the card's pill resolves it (`resolveNodeStatus`): the active run, else the `lastRun`, else the manifest's orphan rule, else idle |
| `lastRun` | when the card holds a valid recorded outcome | `{ status, at, runId?, kind?, error?, code?, note?, resultNodeId?, wrote? }` — the failure text and the "812 words · en" note live here |
| `mediaReady` | on media cards | `isMediaReady`: the card names its bytes, its metadata has been read, it is not broken |

```text
{ "id": "n_7", "type": "genVideo", "displayName": "Video 2", "position": { … },
  "status": "running",                                   ← its batch run is generating; the data holds no word
  "data": { "prompt": "…", "videoModel": "…", "aspect": "9:16" } }

{ "id": "n_3", "type": "asset", "displayName": "clip_0004.mp4", "position": { … },
  "status": "failed", "mediaReady": false,
  "lastRun": { "status": "failed", "at": 1767000000000, "kind": "ingest.probe", "code": "NOT_FOUND",
               "error": "This session's file is gone — drop it again.", "wrote": ["needsProbe", "unreadable"] },
  "data": { "kind": "video", "name": "clip_0004.mp4" } }
```

What this means for an agent that waits on work:

- **Usable media is `mediaReady: true`.** Never wait for a word in `data`. A generating card reads `running`; when its run settles, the card carries its bytes, `mediaReady: true`, and `lastRun.status: "done"`.
- **A card works one run at a time.** A second run on a busy card fails `BUSY` ("This card is already working."; the detail names `run.cancel {nodeId}`) — cancel it or wait. A generator is never busy: each Run fills fresh result cards, and those cards are what the run names (`nodeIds`).
- **Queued means queued.** A run waits `queued` until the work really begins (the worker took the task, a queue slot opened). `get_runs` shows `ahead` (how many earlier runs wait in the same lane) and the `verb` the card shows while running; `stalled` and `unresponsive` are flags on a live run, never statuses.
- **The outcome lands where the card lives.** A run records its canvas when it starts; if the user switches canvases mid-run, the outcome is written into that canvas's stored document, and `graph.get` on the other canvas does not show it.

### Undo, keys and the active surface

The key router ([chapter 16](16-shortcuts-tests-and-styling.md)) never touches an agent. It decides which panel owns a key *press*, and an agent presses no keys: every key binding answers a command (or an action on view state only), so an agent dispatches that command itself and gets the same validation, undo step and log entry. The one place the router's knowledge reaches an agent is undo. `history.undo {}` and `history.redo {}` follow the **active surface** — the panel the user clicked last, exactly like Ctrl+Z: the strip under the canvas, the Studio timeline, else the canvas — and fall back to the shown tab's history when no surface names one. To be explicit, pass the surface (`dispatch history.undo { surface: "studio.timeline" }`). The result says which history answered (`provider`: `canvas`, `studio`, or `null`) and whether anything changed (`applied`); read it instead of assuming.

### Connecting Claude Code and curl

Settings → Agent ([AgentSection.tsx](../../src/plugins/settings/AgentSection.tsx), registered by the Settings plugin at order 55) shows the gateway's status, the token, a "Copy token" button, a "Check gateway" button (the Rust self-test) and a ready-made command with the real port and token filled in:

```text
claude mcp add --transport http broll-canvas http://127.0.0.1:8517/mcp --header "Authorization: Bearer <token>"
```

Run it in any terminal, then type `/mcp` inside Claude Code to see the server connected and its sixteen tools listed. The token rotates every launch, so the command is re-copied per session.

curl needs no MCP client — `/rpc` is plain JSON:

```text
curl http://127.0.0.1:8517/health
  → {"ok":true,"app":"b-roll-canvas","version":"…","mcp":"/mcp"}

curl -X POST http://127.0.0.1:8517/rpc \
     -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
     -d "{\"method\":\"get_state\",\"params\":{}}"
  → {"ok":true,"value":{"snapshot":{…},"recentErrors":[]}}

curl -X POST http://127.0.0.1:8517/rpc \
     -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
     -d "{\"method\":\"dispatch\",\"params\":{\"name\":\"canvas.addTextNote\",\"params\":{}}}"
  → {"ok":true,"value":{"id":"cmd_…","ok":true,"value":{"nodeId":"…"},"durationMs":4}}
```

Without the header both `/mcp` and `/rpc` answer `401` with `WWW-Authenticate: Bearer`. With a browser `Origin` from a foreign site every route answers `403`.

### The token

The token is a uuid v4 minted in `start()` and held in `Shared.token`. It travels on exactly two roads: the HTTP `Authorization` header (in) and the `get_agent_info` invoke result (out, to Settings → Agent). It is never a Tauri event payload, never a hub event, never a log line, never a setting, never on disk. Three mechanisms make "never" hold rather than hope:

- The hub's payload guard ([protocol/events.ts](../../src/kernel/protocol/events.ts) `SECRET_KEY_RE`, armed by [hub.ts](../../src/kernel/events/hub.ts) in dev and in tests) throws on any hub payload carrying a string under a key named `secret`, `apiKey`, `api_key`, `token`, `password` or `passphrase`. `token` is a *poisoned* key by design — gateway traffic therefore rides a Tauri event named `agent://request`, a name the hub's `namespace.noun` rule would refuse anyway.
- The action log's `summarizeParams` masks a string under any of those keys as `"<secret>"`, so even a command that took a token as a param logs a mask.
- The bridge's log hook receives only `{ method, ok, durationMs, code? }` — it cannot log a param by accident because it never sees one.

The Settings panel shows the token *unmasked* on purpose: it exists to be pasted into an agent, and it dies with the session.

### Recipes: saved command sequences

A recipe is a saved sequence of commands: `{ id, name, params: string[], steps: [{ name, params }], createdAt, builtIn? }` ([recipesStore.ts](../../src/kernel/services/recipesStore.ts)). Saved recipes live in the `recipes` store of the `broll-kernel` database ([kernelDb.ts](../../src/kernel/services/kernelDb.ts)); built-in ones are code-backed, listed with `steps: 0`, expanded at apply time and undeletable. The four commands are core and agent-visible ([defs/recipes.ts](../../src/commands/defs/recipes.ts)):

| Command | Params | Result | Refuses with |
| --- | --- | --- | --- |
| `recipes.list` | — | `[{ id, name, params, steps, builtIn }]` — built-ins first, then saved ones by creation time. | — |
| `recipes.apply` | `id`, `params?` | `{ completed, total, failed? { index, name, error } }` — always an OK result; the first failing step ends the run. | `NOT_FOUND` |
| `recipes.save` | `name`, `count` (1–50) | `{ id, steps }` — the last `count` successful action-log entries, never `recipes.*` entries. | `NOTHING_TO_SAVE`, `SECRET_IN_PARAMS`, `SUMMARIZED_PARAMS` |
| `recipes.delete` | `id` | `{ removed }` | `REJECTED` for a built-in |

**Placeholders.** `applyTemplate` walks a step's params. A string that *is* exactly one placeholder, `"{{count}}"`, substitutes the raw value of any JSON type; a placeholder inside a longer string interpolates as text. `"{{$2.nodeId}}"` reads step 2's *result* and drills by path — how a later step uses the node an earlier step created. A missing param or a reference to a later step is `MISSING_PARAM`, reported in the same `{ completed, failed }` shape as a failing step because the earlier steps already ran. `templateParams` lists the `{{name}}` placeholders a recipe needs, for `recipes.list`.

**The built-in.** `recipe.imageBatch { prompt, count }` (count clamped 1–8) expands to triplets: `canvas.addGenerator { kind: "flow.imageGen" }`, `canvas.commitPrompt { nodeId: "{{$N.nodeId}}", prompt: "{{prompt}}" }`, `gen.run { genId: "{{$N.nodeId}}" }` — so `count: 2` is six steps.

**Replay inherits the caller.** `recipes.apply` runs each step through the *child* dispatch (`cctx.dispatch`), so every step carries the caller's `source`: an agent-applied recipe is ⚡ all the way down, and each mutating step takes its own snapshot — a recipe of N mutations is N undo steps, and `recipes.apply` itself is `undo: "none"`.

**The escalation guard.** `recipes.save` captures the *user's* action log, which may contain UI-only commands. Without a check, an agent could save the user's `engine.setMode` and replay it — laundering a hidden command past the `dispatch` tool's gate. So `apply` refuses, with `FORBIDDEN` in the `failed` slot, any step whose spec is not `agentVisible` when `cctx.source === "agent"`. A replay the user triggers in the app has no such limit.

**What save refuses.** The action log stores *summarized* params: strings cut at 200 characters with a `… (+N chars)` marker, arrays cut at five items, depth cut at three, secret-named keys masked as `"<secret>"`. Replaying a mask writes the mask into real data; replaying a cut-off prompt writes the cut-off text. `save` therefore refuses any step carrying `"<secret>"` (`SECRET_IN_PARAMS`) or any summary marker (`SUMMARIZED_PARAMS`, matched by `hasSummaryMarks`), and tells the user to save a shorter range.

**Old ids keep replaying.** A saved recipe may name a node type by a retired id (`imageGen` for `flow.imageGen`). The node-type registry ([nodeTypes.ts](../../src/kernel/registry/nodeTypes.ts)) keeps *aliases* — old id → canonical id — that resolve through every door (rendering, verdicts, defaults) but stay invisible to listings and `describe_node_types`; the command enums accept both spellings and the handler normalizes, so the created card is canonical. An alias that collides with a registered id, or two types claiming one old id, is a `BAD_MANIFEST` error rather than a silent hijack.

The Terminal's Actions chip carries an inline "save as recipe" form (`SaveRecipeBar` in [ActionsPanel.tsx](../../src/plugins/terminal/ActionsPanel.tsx)) that asks for a name and a count and dispatches `recipes.save`.

### The action log: what the bus records

[actionLog.ts](../../src/kernel/commands/actionLog.ts) is a kernel structure: audit data lives in the kernel, never only in the Terminal (C17). The bus ([bus.ts](../../src/kernel/commands/bus.ts)) appends one `ActionEntry` per dispatch — successes *and* failures, every source, even selection-only commands:

```text
ActionEntry {
  id, name, source, pluginId?,
  ts            epoch ms
  durationMs
  ok, error?    (a KernelErrorLike on failure)
  undo          "none" | "boundary" | "internal"
  params        summarizeParams(parsed) — bounded, secrets masked
  snapshotted?  true when the handler took at least one undo snapshot
  ctx?          { projectId, canvasId, … } — the correlation context
}
```

The in-memory log is a ring of `ACTION_LOG_LIMIT = 200`, oldest dropped, and `entries()` returns the *same* array reference until the next change — the `useSyncExternalStore` contract the Actions chip and the Processes tail rely on. `terminal.clear` never clears it.

Three readers render it live:

- The Terminal's **Actions chip** ([ActionsPanel.tsx](../../src/plugins/terminal/ActionsPanel.tsx)): newest first, `source` (an `agent` entry reads "⚡ agent" in the `--warn` colour), duration, outcome, an Undo button on the most recent undoable entry of the open canvas, and the save-recipe form.
- The Processes tab's **Last actions** ([ProcessesView.tsx](../../src/plugins/processes/ProcessesView.tsx)): the same tail, the same badge.
- The **log bridge** ([logBridge.ts](../../src/state/logBridge.ts)) narrates every entry into the Terminal at debug level — `canvas.addTextNote · agent · 4 ms · snapshot · undo:internal` — and hands the duration to `perf.span(name, durationMs)` so the debug HUD and `debug.perf` can name slow commands.

**Persistence.** The history service ([history.ts](../../src/kernel/services/history.ts), wired once in [historyWiring.ts](../../src/state/historyWiring.ts)) subscribes to the log. New entries go into a buffer that flushes once per 500 ms debounce window (the autosave cadence) onto one serialized write chain whose errors are swallowed into a console warning — dispatch never waits on IndexedDB, and a failing history never breaks the app. Entries land in the `actionHistory` store of `broll-kernel` ([historyIdb.ts](../../src/kernel/services/historyIdb.ts)) under the key `${16-digit ts}:${id}`, so plain key order *is* time order: "newest first" is a backwards cursor and the FIFO trim to `HISTORY_CAP = 2000` a forwards one, never a 2000-row `getAll`. The service tracks the ring by entry *identity* (`lastId`), not length — a ring's length pins at 200, so a length delta would stop persisting there. `tailActions(projectId, limit)` filters by the entry's `ctx.projectId`, which is what "per project" means. A log `clear()` discards the pending buffer, and the factory reset flushes then stops the service, so nothing re-creates the database mid-delete.

The Actions chip reads the live ring of 200; `get_action_log { source: "history" }` reads `tailActions` (up to 2,000 per project), and `get_runs { scope: "history" }` reads `tailRuns` the same way.

### What an agent reads to diagnose

Everything below is an agent-visible command reached through `dispatch` (or its tool twin):

| Question | Command / tool | What comes back |
| --- | --- | --- |
| Where is the app? | `get_state`, `system.status`, `system.snapshot` | Project, canvas summary, engine/test mode, busy counters, the visible tab. |
| What is on the canvas? | `get_graph` / `graph.get` | Nodes with prompts, models, names, `runId` and the derived `status` / `lastRun` / `mediaReady`; edges with kind and slot; the camera; the revision. |
| What can I do? | `list_commands` / `commands.list`, `describe_command` | Descriptors with JSON-Schema params. |
| What is a card? | `describe_node_types` / `nodes.describe { query? }` | Purpose, how to fill `data`, ports with data type and capacity, a generator's models, the connection rules. |
| What went wrong? | `get_terminal { level: "error" }`, `terminal.read { limit, level, topic, query }` | Log lines; `terminal.read` honours the drawer's filters and adds topic and correlation ids. |
| What did anyone do? | `get_action_log`, the `recentErrors` of `get_state` | Every command with source, outcome, duration. |
| Is it slow? | `debug.perf` (turn the sampler on with `debug.toggleHud { open: true }` first for the per-second values) | fps, avg / max frame ms, slow frames, `busyMs` (main-thread lateness), long tasks, store updates, hub events, saves, heap, DOM and media counts, the `slowest` named spans of the last ten seconds, every declared counter per second (`counters`) and since the page loaded (`totals` — counted even with the HUD off), and the `build` (`dev` / `prod`). |
| What is running? | `get_runs`, `cancel_run`, `run.cancel { nodeId }` | Run views (status, the cards they work for, lane, verb, `ahead`, flags) and the finished ring; a card's run is stopped by card id. |
| What is in the timeline? | `studio.getTimeline { sequenceId }`, `studio.getTransport` | Tracks, clips with ids and ranges, markers, In / Out; the playhead, play state, selection. |
| What does the doc say? | `docs_search` / `docsHub.search`, `docs_get`, `docs_list` | The handbook and every enabled plugin's docs. |
| Which canvases exist? | `workspace.list` | Ids, names, the active one. |
| What can I replay? | `recipes.list` | Built-ins and saved recipes with their placeholders. |

The Library plugin registers no read command; an agent sees a Library item once it is a card on a canvas (`get_graph`).

### What an agent cannot do

- **See pixels.** No tool returns an image. The compact graph carries media as keys and handles (I11); `get_terminal` and `get_action_log` are text. `media.screenshot` places a frame *on the canvas* as a card — the agent still cannot look at it.
- **Run programs.** Workers are spawned from Rust, the webview cannot spawn anything (C23), and no tool runs a shell.
- **Press keys.** No tool sends a key event. Every key binding answers a command, so the agent dispatches the command; actions on view state only (video transport, focusing a field) have no agent door.
- **Touch secrets.** `secrets.set`, `secrets.clear`, the Settings plugin's `clearSecrets` and `factoryReset` are `agentVisible: false`; a secret never appears in a snapshot, a log line or an event (C30).
- **Cross the money path or plugin trust.** `engine.setMode`, every `plugins.*` management command, the OS pickers (`canvas.importViaPicker`, `prompts.openPicker` / `prompts.closePicker`, `seq.pickVideos`, `flow.pickDownload`), the exports (`workspace.exportCanvasJson`, `docs.exportJson`, `studio.export`, `py.exportSrt`), `docs.delete` and `docs.aiStructure`, `canvas.deleteSelection`, the reference uploads (`gen.addReferenceUploads`, `gen.setFrameUpload`), the help overlays (`help.togglePalette`, `help.toggleCheatsheet`), `library.screenshotToCanvas`, `studio.deleteSequence` and `studio.play` are hidden — `list_commands` omits them, `dispatch` answers `FORBIDDEN`, `recipes.apply` refuses them for an agent.
- **Spend without an amount a person approved.** A command labelled `risk: "spend"` in `list_commands` (`gen.run`, `gen.rerun`, `flow.downloadMedia`, `plan.generate`) is priced by the bus before it runs; for an agent it runs only when its price fits in a budget a person approved in the app (`spend.approve`, person-only — `spend.list` shows what remains, and every spend moves it). Otherwise the answer is `NEEDS_APPROVAL` with the quote as JSON in the detail ("This costs 48 credits (…). A person must approve an amount first."), and nothing was sent. A price the app does not know (a Veo video, a priced 4K download) never runs for an agent at all — only a person's click can approve it. A free quote (the placeholder engine, the image models, a transcription) runs as before.
- **Step outside its role, or change the wrong project.** A session that took a role runs only what the role allows (Sessions and roles above) and never takes a second role; a change names its project and runs only in that one.
- **Act with no project open.** Every tool but `get_state`, `list_commands`, `describe_command` and `dispatch` answers `NO_PROJECT`, and `dispatch` runs only the `always` commands there; `dispatch project.list` shows the projects, `project.enter` opens one, `project.create` makes one.
- **Hide.** Every mutation is an `ActionEntry` with `source: "agent"`, a ⚡ badge, a Terminal line and an undo step the user can take back.

### The security model

Plain words, as Settings → Agent says: anyone on *this* computer who holds the token can act as you inside the app, including commands that read and write files. The webview runs with `csp: null` and a wide file scope, so the token is the single gate. What protects you:

| Layer | Mechanism |
| --- | --- |
| Reach | The listener binds `127.0.0.1` only. Nothing on the network can connect. |
| Identity | A uuid v4 bearer minted per launch, compared with `ct_eq` (constant time), scheme case-insensitive (RFC 7235); `401` + `WWW-Authenticate: Bearer` otherwise. |
| Exposure | The token is shown only in Settings → Agent through the `get_agent_info` invoke; `token` is a masked key in the action log and a poisoned key in hub payloads. |
| Browsers | Any request with a foreign `Origin` is `403` on every route, `/health` included; the host is matched *exactly* (`127.0.0.1`, `localhost`, `::1`, `tauri.localhost`, `asset.localhost`) — never by prefix, so `localhost.evil.com` fails. |
| The one open door | `GET /health` reveals the app name, version and the `/mcp` path — nothing about state. |
| Scope | `FORBIDDEN` at the tool layer for every non-agent-visible command, and again inside `recipes.apply` for an agent caller. |
| Time | 25 s per tool in the page, 30 s per forwarded call in Rust; a late reply is ignored; at most 256 calls pending (`BUSY`). |
| Off switch | `BCV_AGENT_DISABLE=1` before launch; `BCV_AGENT_PORT` to move. |

One accepted gap: the listener is a plain std bind without an exclusive-address flag, so a local process that wins a rebind race could present a fake gateway to a client holding a copied token. Closing it needs the `socket2` crate — a new dependency, ask-first.

### Life of a tool call

What happens when Claude Code runs `dispatch { name: "canvas.addTextNote" }`:

1. Claude Code POSTs `{ "jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": { "name": "dispatch", "arguments": { "name": "canvas.addTextNote", "params": {} } } }` to `/mcp` with the bearer header.
2. `mcp()`: no `Origin` header → allowed; `authorized()` → `ct_eq` matches; JSON parses; `id` present; method `tools/call`; the name is not a protocol method.
3. `forward()`: pending < 256; `reqId = uuid`; `(tx, rx)` made and inserted; `PendingGuard` armed; `app.emit("agent://request", { reqId, method: "dispatch", params: { name, params } })`; `rx` awaited with the 30 s timeout.
4. The page's `listen("agent://request")` fires; the transport hands the payload to the router's `handle`.
5. The router: not `tools/list`; the `dispatch` tool exists; it is unguarded; a 25 s timer starts; `tool.run(params)` — the tool itself checks `projectOpen()` and lets a non-`always` command through only because a project is open.
6. The tool: `needString(params, "name")`; the unfiltered command list has `canvas.addTextNote` with `agentVisible: true`; `deps.dispatch("canvas.addTextNote", {}, { source: "agent" })`.
7. The bus: lookup; `availableWhen: "canvasOpen"` holds; zod parse; the handler snapshots once and inserts the note; `command.completed` is emitted; `actionLog.append({ name, source: "agent", ok: true, snapshotted: true, params: {}, durationMs: 4, … })`; the result `{ id, ok: true, value: { nodeId }, durationMs: 4 }` returns.
8. The router answers `{ ok: true, value: <that result> }` through `transport.respond` → `invoke("agent_response", { reqId, result })`; the log hook writes `dispatch ok in 5ms` under `agent`.
9. Rust's `agent_response` removes the `reqId`, `tx.send(result)`; `rx` resolves; `call_result` wraps it as `{ content: [{ type: "text", text: "{…}" }] }`; `rpc_ok(7, …)`; HTTP 200.
10. Meanwhile in the page: the Actions chip re-renders with a new "⚡ agent" row; the log bridge writes `canvas.addTextNote · agent · 4 ms · snapshot · undo:internal` and `perf.span("canvas.addTextNote", 4)`; the history service buffers the entry and flushes it into `actionHistory` within 500 ms; the user sees the note appear and can press Ctrl+Z.

### Worked example: an agent reproduces a canvas-switch hitch

The report: "switching canvases stutters." The agent has no eyes, so it makes the app measure itself. Numbers are illustrative.

```text
→ get_state
← { snapshot: { project: { id: "p_1", name: "Brand film" }, canvas: { canvasId: "c_a", … },
                runs: [], queue: { running: 0, queued: 0 }, … }, recentErrors: [] }

→ dispatch { name: "workspace.list" }
← { ok: true, value: { activeId: "c_a", canvases: [{ id: "c_a", name: "Shots" }, { id: "c_b", name: "B-roll" }] } }

→ dispatch { name: "debug.toggleHud", params: { open: true } }        # the per-second values need the sampler on
← { ok: true, value: { open: true } }

→ dispatch { name: "workspace.switchCanvas", params: { canvasId: "c_b" } }
← { ok: true, durationMs: 240 }

→ dispatch { name: "workspace.switchCanvas", params: { canvasId: "c_a" } }
← { ok: true, durationMs: 225 }

→ dispatch { name: "debug.perf" }
← { ok: true, value: { fps: 52, avgMs: 19.1, maxMs: 210, slow: 3, busyMs: 196, longTasks: 2, longestTaskMs: 182,
                       storeUpdates: 9, hubEvents: 14, saves: 0, heapMb: 380, domNodes: 2410, mediaElements: 0,
                       slowest: [ { label: "workspace.switchCanvas", ms: 240, count: 2 },
                                  { label: "canvas.open (wall)",     ms: 231, count: 2 },
                                  { label: "long task",              ms: 182, count: 2 },
                                  { label: "canvas.loadDoc",         ms: 118, count: 2 },
                                  { label: "canvasIndex.build",      ms: 41,  count: 2 },
                                  { label: "lod class: colour tiles -> cards", ms: 12, count: 1 } ],
                       counters: { storeUpdates: 9, hubEvents: 14, saves: 0, indexBuilds: 2, patchFlushes: 0, contentRevs: 0,
                                   posterReads: 0, rfDimensionChanges: 0, termNotifies: 6, mediaQueued: 38 },
                       totals:   { storeUpdates: 2210, hubEvents: 1904, saves: 31, indexBuilds: 57, … },
                       build: "prod", running: true } }

→ get_terminal { limit: 12 }
← { lines: [
     { time: "14:02:11.204", level: "info",  tag: "agent",  text: "dispatch ok in 243ms", pluginId: "core" },
     { time: "14:02:11.201", level: "debug", tag: "cmd",    text: "workspace.switchCanvas · agent · 240 ms", pluginId: "core" },
     { time: "14:02:11.198", level: "info",  tag: "canvas", text: "opened \"B-roll\" (212 nodes) · c_b", pluginId: "core" },
     … ] }

→ get_action_log { limit: 4 }
← { entries: [ { name: "workspace.switchCanvas", source: "agent", ok: true, durationMs: 240, params: { canvasId: "c_b" } },
               { name: "workspace.switchCanvas", source: "agent", ok: true, durationMs: 225, params: { canvasId: "c_a" } },
               { name: "debug.perf",             source: "agent", ok: true, durationMs: 1 }, … ] }
```

Reading it:

- `busyMs` high with two long tasks says the main thread is busy with JavaScript, not waiting on the GPU (the HUD's `busy` cell rule).
- `canvas.open (wall)` ≈ `workspace.switchCanvas` says the whole cost is the open, and `canvas.loadDoc` is half of it.
- The counters rule out the usual suspects: `indexBuilds: 2` is one graph-index build per open (as designed), `posterReads: 0` and `saves: 0` say the open read no stored picture and wrote nothing, `rfDimensionChanges: 0` says React Flow re-measured no card, and `mediaQueued` is the thumbnail jobs of the cards that came into view.
- `build: "prod"` means the numbers are worth judging (a dev build is slower by design).

The agent then reads `docs_search { query: "canvas open path" }` for the mechanism and reports a hypothesis with numbers — without a human touching the keyboard. Every step it took is in the Actions chip with a ⚡ badge; nothing needs undoing because switching canvases is `undo: "none"`.

## Decisions

### The gateway (Rust)

| Decision | Why | What we rejected |
| --- | --- | --- |
| The server binds `127.0.0.1` only. | Nothing on the network may reach an ingress that gates file read/write. | Binding all interfaces with authentication only. |
| The gateway ships on by default; `BCV_AGENT_DISABLE=1` turns it off, `BCV_AGENT_PORT` moves it. | Agents must plug in without a setup dance; a kill switch stays one env var away. | A default-off Settings toggle. |
| The port is `8517` with ten tries upward. | A taken port must not kill the gateway; Settings shows whichever port won. | Failing when 8517 is taken; a random port. |
| The port is picked with a synchronous std bind in `.setup()`; a dedicated thread owns the tokio runtime. | `get_agent_info` answers the moment the window exists; `main()` stays synchronous. | Binding inside the runtime (Settings could show nothing for a while). |
| Rust owns the JSON-RPC / MCP envelope and answers `initialize` and `ping` itself; `tools/list` and `tools/call` are forwarded. | The page owns tool semantics; protocol chatter must not wake it. | Forwarding everything; a tool registry in Rust. |
| `/rpc` is a plain-JSON sibling of `/mcp`. | curl and scripts need no MCP client to drive the app. | MCP only. |
| A tool failure rides inside the MCP result with `isError`; only transport problems become JSON-RPC errors. | MCP semantics: the agent reads the error code as content and retries the right thing. | JSON-RPC errors for every failure. |
| Each forwarded call waits on a oneshot with a 30 s timeout; a `PendingGuard` removes the pending entry in its destructor. | A disconnecting client makes axum drop the handler future mid-await — only destructors run. | Cleanup lines placed after the await. |
| At most 256 calls pend at once (`BUSY`). | An authenticated client must not fan unbounded requests into the webview. | No cap. |
| A `running` flag mirrors the server thread, not the start. | Settings must never show a port that answers nothing. | A "started" boolean. |
| A poisoned mutex yields its data instead of panicking. | A panic while the pending map is held must not kill the gateway for the session. | `unwrap()`. |
| The Settings health check runs in Rust (`agent_selftest`). | A page `fetch` to `127.0.0.1` is cross-origin, the gateway sends no CORS headers, so the browser always reports failure. | A `fetch` from the page. |
| JSON-RPC batching is refused; notifications get `202`. | The newest MCP revision dropped batching and defines the notification acknowledgement. | Accepting arrays. |
| Known protocol versions are echoed; unknown ones get the newest. | Older clients keep working; new ones are not lied to. | One fixed version string. |
| Nothing in the gateway logs to stdout. | Release builds have no console (`windows_subsystem = "windows"`). | `println!` diagnostics. |
| `axum` is the one direct crate; `tokio` and `uuid` are promoted from transitive with pinned features. | New dependencies are ask-first; the two were already compiled by Tauri's own stack. | A heavier MCP framework crate. |

### The bridge (page)

| Decision | Why | What we rejected |
| --- | --- | --- |
| The kernel router gets its transport injected; `src/kernel/agent/bridge.ts` imports neither `@tauri-apps` nor `src/platform`. | The kernel folder rule (`tests/kernelImports.test.ts`); tests drive the router with a fake transport in Node (I4). | Importing Tauri inside the kernel. |
| `agent://request` is a Tauri event, never a hub event, and appears in no event catalogue. | The hub's name rule refuses it and the payload guard throws on a `token` key — gateway traffic is not app state. | Renaming the event to fit the hub; renaming the token field to pass the guard. |
| Exactly one response per request — success, error, guard or timeout. | The Rust oneshot must always resolve; a second answer would hit a removed entry. | Relying on the Rust timeout alone. |
| A hung tool is cut off at 25 s, under Rust's 30 s. | The page names the failure (`TIMEOUT` with the tool's name) instead of Rust guessing. | One timeout in Rust. |
| Guarded tools answer `NO_PROJECT` when no project is open; `get_state`, `list_commands`, `describe_command`, `dispatch` and `tools/list` are exempt, and `dispatch` refuses by the command's own `availableWhen` (only `always` runs on the gate). | An agent can always orient and OPEN a project: the blanket guard refused `dispatch project.enter`, the very command its advice named — an agent facing the gate could do nothing (the owner's MCP test). The bus's `NOT_AVAILABLE` says less than "open a project". | A uniform guard over every tool; a special-cased list of command names inside the tool (the bus already knows each command's availability). |
| `respond` is promise-safe and the log hook is guarded. | A closing window must not raise an unhandled rejection; a throwing logger must not break the listener. | Bare calls. |
| `stop()` sets a flag and sweeps timers; a late request is dropped; an in-flight tool finishing later answers nothing. | The Rust side has already timed out or moved on; a stray answer has no receiver. | Answering anyway. |
| The bridge boots as the `agent bridge` step following the `app` step; the browser build is a no-op. | The first tool call must see a fully booted app; browser mode keeps working with no server (I1). | Booting it first. |
| Every bridge call is narrated as method, outcome and duration only; the method string is whitespace-collapsed and cut at 80 characters. | Never params, never the token; a wire-supplied string must not forge Terminal lines or flood the ring. | Logging params at debug level. |
| The `agent` folder is a slice the kernel may not import. | It pulls Tauri and stores. | Placing the tools in the kernel. |
| `src/agent/wiring.ts` imports two plugin stores (Terminal, Docs Hub) directly — a named exception to plugin citizenship. | The tools need the Terminal ring and the docs index and no seam exists for them. | A seam for two stores nothing else reads. |

### The tools

| Decision | Why | What we rejected |
| --- | --- | --- |
| Read tools bypass the bus and leave no action-log entries; only `dispatch`, `cancel_run` and `undo` dispatch, with `source: "agent"`. | A polling agent would flood the 200-entry ring and bury the user's actions; mutations must stay visible (⚡). | Routing reads through commands; a bus-side `agentVisible` check. |
| `agentVisible` is enforced at the tool layer and in `recipes.apply`, never by the bus. | The bus serves the UI, which dispatches hidden commands; the two agent doors are the places to gate. | Bus enforcement (a larger change to the dispatch invariant). |
| `dispatch` tells `UNKNOWN_COMMAND` from `FORBIDDEN`; `describe_command` tells `NOT_FOUND` from `FORBIDDEN`. | A small model must retry the right thing — fix a typo, or stop asking. | One error code. |
| A command that creates cards RETURNS their ids (`gen.newGeneratorFrom` → `genId`, `gen.spawnFrameGenerators` / `spawnIngredientGenerators` → `genIds`, `canvas.pasteGraph` → `nodeIds` + `edgeIds`, `library.sendNodeToLibrary` → `itemId`). | An agent that had to diff `get_graph` before and after each call to find what it made was slow and wrong under concurrent runs; a Library item id was not discoverable at all. | Void results ("look at the graph"). |
| `gen.run` on an executor-backed card waits `EXECUTOR_GRACE_MS` (250 ms) for an immediate refusal, then answers while the run goes on. | A transcription takes minutes and the gateway cuts a tool at 25 s — every agent Transcribe run timed out although the work continued; a refusal (BUSY, NOT_AVAILABLE, BAD_PARAMS) still has to reach the caller. | Awaiting the run (the timeout); never awaiting (a refusal lost into the card's lastRun only). |
| A plugin node type names its agent-visible data keys in its manifest (`agent.dataKeys`); `compactGraph` reads the core whitelist first, then the manifest. | A Captions card showed `{}` to agents: the whitelist in `graphView.ts` knew only the core types, and a plugin cannot edit core. The big arrays (words, cues) stay out — a read command serves them. | Showing every data key of an unknown type (bytes, secrets); a plugin-side registration call. |
| The wiring hands in the *unfiltered* command list. | Unknown and forbidden can only be told apart when the hidden commands are visible to the tool. | `listCommands({ agentVisible: true })`. |
| `get_state` derives `recentErrors` from the action log (the last three failures). | The log already records failures; a second error ring would drift. | A separate error ring. |
| `get_graph` rides the snapshot's compact graph: whitelisted fields, media as keys. | The agent needs ids, prompts and statuses, not pixels; bytes never ride an event or a wire (I11). | The raw canvas store. |
| The compact graph carries each card's DERIVED `status`, `lastRun` and `mediaReady` beside its data, resolved like the card's pill; `status` appears only on types that show one or cards that ran. | An agent must see what the user's pill shows; node data holds no status word to leak, so the derived fields are the only truth; generators and notes stay compact. | Whitelisting a stored status word; `status: idle` on every node. |
| An agent waits on `mediaReady` (or `status`), never on a ready word. | Usable media is a fact — a handle, metadata read, not broken — not a word anyone writes. | A compatibility `status: "ready"` field in the data. |
| `get_runs` hands out run views with `nodeIds`, `lane`, `verb` and, while queued, `ahead`. | An agent can find a card's run and see why it waits ("1 ahead" behind a busy worker) without a second call. | A bare status per run. |
| `get_terminal` filters by level and `pluginId` via `channelOf`; every list tool pages (`get_terminal` 600 a page, `get_action_log` 500, `get_runs` 500, `docs_list` 500, `docs_search` 50). | Bounded pages fit the timeout and an MCP payload; the page says what it left out, so nothing is cut silently. | Unbounded reads; a silent `slice`. |
| Every list answer says `total`, `returned` and `next` (a page, `src/agent/paging.ts`); a log's `offset` counts back from the newest line. | An agent that gets 100 of 3,000 must know it, and how to get the rest (FR-AGT-06); a log is read newest-first, so older pages are `next`. | A bare array capped at a number the agent cannot see. |
| `get_runs` and `get_action_log` take a `scope` / `source` of `history` that reads the durable tail through `AgentToolDeps`. | The rings (100 runs, 200 actions) are not all the app remembers; the history is persisted per project and had no reader. | Raising the ring sizes. |
| `docs_list` carries `bytes`, never a page body; `docs_get` returns the page once (`raw: true` for the frontmatter too). | 300 pages of 10 KB each would be 3 MB of answer for a catalogue. | Sending `markdown` and `body` both. |
| The compact graph names the data keys it leaves out (`omittedKeys`, names only). | A whitelist that hides a key silently makes an agent think it is not there. | Showing the values; a per-type opt-in. |
| `briefing` answers from a source the production plugin registers (`registerBriefingSource`); none = `NOT_AVAILABLE`. | The kernel owns the seam, the plan owns the content; the tool stays a read. | The kernel importing the plan. |
| `undo` dispatches `history.undo {}`, which follows the active surface like Ctrl+Z; the result names the `provider` that answered. | An agent working beside the user undoes what the user's Ctrl+Z would; the Studio timeline and the strip keep their own history; `provider` makes the effect checkable, and `{ surface }` is there for an explicit choice. | Dispatching `canvas.undo` directly; an agent-only undo. |
| No tool sends key events; the key router has no agent door. | Every key binding answers a command the agent can dispatch with the same validation and log; a synthetic key would depend on which panel the user clicked last. | A key-injection tool. |
| `cancel_run` dispatches `run.cancel { runId }`; a card's run is cancelled through `dispatch run.cancel { nodeId }`. | One cancellation path, visible in the log with the ⚡ badge; the command reaches a card's run through the registry (card 3 of a ×4 reaches the batch's one run). | Calling the run registry directly; a second tool with two parameter shapes. |
| Tool dependencies arrive as `AgentToolDeps`. | Tests drive the sixteen tools with plain objects; the real interfaces assign structurally. | Importing the singletons inside `tools.ts`. |
| The tool descriptions are written for a model: what it returns and what to call first. | The description is the agent's only manual before `docs_search`. | Terse names. |

### Sessions, roles, notices and the error shape

| Decision | Why | What we rejected |
| --- | --- | --- |
| The gateway names each MCP connection (`Mcp-Session-Id` on `initialize`, forwarded as `session`) and keeps no table of sessions; the page's router remembers each session's role. | Everything an agent may do is decided in the page; Rust stays a forwarder that knows HTTP. | A session table in Rust; a role sent on every call (an agent could claim any role per call). |
| A session takes its role once, through `briefing { role }`, and never changes it. | The briefing is the first call an agent makes and the one whose answer depends on the role; a fixed role makes "the checker generated" impossible by mistake. | A separate `set_role` tool; a role per call. |
| The honest limit: a role stops an honest agent's mistakes, not a program that wants to cheat. Every session enters with the same bearer token, so such a program can open a new connection and take another role. | A token per role changes the gateway's authentication, which is the owner's decision (an open question of the plan); until then a role is a seatbelt, not a lock. | A token per role (left to the owner); calling the role a security boundary. |
| The role is checked in the tool layer (`dispatch`, `cancel_run`, `undo`) before the agent-visible check and the project rule; the bus only carries `cctx.agent` to the handler and its children. | The refusal names the real reason first; a person's click has no role, so the bus has nothing to check. | Bus enforcement; checking the role after the project rule. |
| A recipe's steps obey the caller's role: `recipes.apply` refuses a step outside it (`FORBIDDEN` in the door's own words, naming the step) and the steps before it stay run, like its agent-visible guard. | `recipes.save` captures the action log, a person's and other sessions' steps included — without the check a planner could replay `plan.generate` and a maker `plan.patch`. | Checking the role only at the `dispatch` tool; refusing `recipes.apply` to every role. |
| A call without a session is unrestricted and cannot take a role (`BAD_PARAMS`). | Old clients and curl scripts keep working; a role needs a connection to belong to. | Refusing calls without a session. |
| Every refusal an agent receives has one shape, `{ code, message, detail?, meaning, next, charged }`, filled from one table (`guideFor`) unless the thrower says better (`KernelError`'s fourth argument). | A small model reads `next` and acts; `charged` answers the one question that matters after a paid failure. | Free-text hints per call site; a shape per tool. |
| `charged` is `unknown` for a failed `spend` command whose handler started under a price that is not zero, and for a `dispatch` that timed out; else `no`. | The provider may have billed before the failure; "no" would be a lie and "yes" a guess. | Always `no`; asking the provider (it has no such answer). |
| A dispatched command that is neither a `read` nor `always` names its project; none = `BAD_PARAMS` with the next step, another = `WRONG_PROJECT`, and nothing runs; an `always` command ignores `project`. | An agent that lost track of which project is open must not change the wrong one; the project commands are how it reaches one. | Taking the open project silently; asking for the project on reads too. |
| Notices: a few hub events become one-sentence notices in a ring of 500; each session has a cursor that starts at the newest notice; every answer counts the unread ones; the `notices` tool pages them and waits up to 20 s. | An agent learns what changed without polling every list; the longest wait stays inside the gateway's 25 s cut. | Server-sent events (MCP clients differ); replaying the whole ring to a new session. |
| A notice names its project only when its event does; a session sees the open project's notices and those that name none. | `plan.changed` and `check.verdict` carry no project; dropping them would hide what a checker waits for. | Stamping the open project on every notice (wrong after a switch). |
| Every command declares a `risk`; `tests/commandRisk.test.ts` fails on a missing one; the door treats a missing one as `change`. | The roles and the project rule need the label, so every new command must decide what it is. | Defaulting to `read` (a mislabelled write would skip the audit line and the project rule). |
| Over MCP the unread count rides the result's `_meta.notices` plus a second text line. | A client that shows only the text still sees it; `_meta` is MCP's place for side data. | Mixing a field into the tool's value. |

### Recipes

| Decision | Why | What we rejected |
| --- | --- | --- |
| A recipe is `steps: [{ name, params }]` in the `recipes` store of `broll-kernel`; built-ins are code-backed, expand at apply and cannot be deleted. | A built-in that lives in code never goes stale in the database. | Seeding built-ins into the store. |
| An exact-placeholder string substitutes the raw value of any type; embedded placeholders interpolate; `{{$N.path}}` reads step N's result. | `imageBatch`'s later steps need the `nodeId` its first step creates; a count must stay a number. | A fixed variable list; string-only substitution. |
| `apply` replays through the child dispatch so every step inherits the caller's source. | An agent-applied recipe is ⚡ all the way down; a UI-applied one reads as the user's. | Replaying as `system`. |
| `apply` stops at the first failing step and reports `{ completed, total, failed }` as an OK result; a missing param reports the same shape. | Earlier steps already ran — the caller must know how far it got. | Throwing (the progress is lost). |
| A recipe = N snapshots; `recipes.apply` is `undo: "none"`. | The steps are separate actions replayed; one honest undo per mutation matches the action log (I5). | One snapshot per recipe (needs batch-snapshot machinery no command has). |
| An agent-applied recipe may contain only agent-visible steps; a UI apply replays anything. | `save` captures the user's log — without the check an agent could launder a hidden command past the `dispatch` gate. | Trusting saved steps. |
| `save` takes the last N *successful* entries, skips `recipes.*` entries, and refuses `"<secret>"` masks and summary markers. | Replaying a mask or a cut-off string writes it into real data; a recipe that saves itself would recurse. | Storing raw params in the log. |
| Retired node-type ids are registry aliases and the command enums accept them; the handler normalizes. | A saved recipe naming an old generator kind must replay and create a canonical card. | A recipe migration; letting old ids fail. |
| An alias colliding with a registered id, or two types claiming one old id, is a `BAD_MANIFEST` error. | A silent hijack would steal every legacy resolution. | Last registration wins. |
| The built-in's param is `count` (1–8), not `batch`. | `batch` already means results per run on a generator; this is how many generators. | Reusing `batch`. |
| The Actions chip's save form is inline. | The app has one popup system; `window.prompt` is banned. | `window.prompt`. |

### The action log

| Decision | Why | What we rejected |
| --- | --- | --- |
| The log records every command, successes and failures, every source, selection-only ones included; `terminal.clear` never clears it. | Audit data lives in the kernel (C17); filtering is the Terminal's job. | A `logged` flag on `CommandSpec`. |
| Params are stored as a bounded summary (200 chars, 5 items, depth 3) with secret-named keys masked. | 500 dropped files must not bloat the ring; a secret never lands in a log (C30). | Raw params. |
| The ring holds 200 entries and returns a stable array reference between appends. | The `useSyncExternalStore` contract — three panels subscribe. | A fresh array per read. |
| Successful commands are narrated to the Terminal *from the action log*; failures stay with the Terminal service's `command.failed` subscription. | The log already holds bounded, secret-scrubbed params and the snapshot flag; narrating both events would double every failure. | Subscribing `command.completed`. |
| Every entry's duration becomes a `perf.span` under the command's name. | The HUD and `debug.perf` name the slow commands; nothing else needs a `console.time`. | Ad-hoc timers. |
| `debug.perf` returns every declared counter per second and as running totals since the page loaded, plus the build (`dev` / `prod`). | An agent can rule causes in or out (re-measures, poster reads, saves, graph-index builds) without seeing the HUD; the totals count even with the HUD off; a dev build is slower by design, so numbers are judged on `prod`. | The three fixed counters only; reading `window.__bcvPerf` (the perf bench's door, not the gateway's). |
| The log persists per project into `actionHistory` (2000, FIFO) through a 500 ms debounced buffer on one serialized, error-swallowed write chain. | Dispatch never waits on IndexedDB; a failing history never breaks the app. | Per-entry writes; throwing into the hub. |
| Keys are `${16-digit ts}:${id}` so key order is time order. | Newest-first is a backwards cursor and the trim a forwards one — never a 2000-row `getAll`. | Auto-increment keys plus a timestamp index. |
| Persistence tracks the ring by entry identity, not length. | The ring's length pins at 200, so a length delta would stop persisting at the 200th command. | Length tracking. |
| A `clear()` discards the pending buffer; the factory reset flushes then stops the service. | No ghosts re-persisted after the delete; the reset's own success entry must not re-create the database. | Letting the buffer drain. |
| The persisted tail is read by the agent tools (`get_action_log` / `get_runs` with `history`); the Actions chip reads the live ring. | The live ring answers every present question in the panel; an agent asks about the past. | Loading 2000 rows into a panel. |
| Agent entries wear the ⚡ badge in the Actions chip and the Processes tail, in the `--warn` colour. | The user must always see what an agent did, at a glance. | A plain `agent` label in the command's colour. |

### Security

| Decision | Why | What we rejected |
| --- | --- | --- |
| A uuid v4 bearer per launch, compared in constant time, scheme case-insensitive, `401` + `WWW-Authenticate` otherwise. | Timing must not leak how much of a guess matched; RFC 7235 says the scheme is case-insensitive. | A stored long-lived key; a plain `==`. |
| The token is shown only in Settings → Agent through `get_agent_info`, unmasked. | It exists to be pasted into an agent and dies with the session; every other road (events, logs, stores) is closed by guards. | Masking it; showing it in a toast or the Terminal. |
| `token` is a poisoned hub-payload key and a masked action-log key. | A guard that throws in tests catches the leak at the first `npm test`, not in a user's log. | Convention alone. |
| A foreign `Origin` is `403` on every route, `/health` included; hosts are matched exactly. | DNS rebinding; a prefix check lets `localhost.evil.com` through; a hostile page must not even fingerprint the port. | Prefix matching; CORS headers. |
| `GET /health` is open and reveals only name, version and the `/mcp` path. | Clients need a probe; the probe must say nothing about state. | Requiring the token on `/health`. |
| The token is stated plainly as the single gate to file read/write via commands. | The capability file widens nothing, but a webview with `csp: null` and a wide fs scope behind a localhost ingress is exactly that; the Settings text says so. | A softer description. |
| No exclusive-address flag on the listener. | The flag needs the `socket2` crate — a new dependency, ask-first; the gap needs a local process racing a launch. | Adding the crate silently. |
| Secrets, the money path, plugin trust, OS pickers, exports and destructive docs commands are `agentVisible: false`. | These stay human decisions: a wrong source would spend money, reveal a secret, open a dialog the agent cannot see, or delete. | Exposing everything with a confirm word. |
| An agent cannot spend without an approved amount: its `risk: "spend"` commands run only inside a budget a person set with `spend.approve` (person-only), a price that is not known never runs for it, and the refusal is `NEEDS_APPROVAL` with the quote. | Closes O-14 — with test mode off an agent could spend freely; FR-PAY-03 wants a sum a person approved before any paid request. The quote in the detail lets the agent ask the person for exactly that sum. | Hiding the paid commands from agents (an agent could not generate at all); a confirm word (a lookup for an agent, C15); trusting test mode alone. |
| `commands.list` and `describe_command` carry each command's `risk` label. | An agent sees which commands spend before it calls them, and can read `spend.list` first. | Prose hints in descriptions only. |
| Workers are spawned from Rust with zero capability entries. | The webview — and therefore an agent — must stay unable to run programs (C23). | A shell tool. |

## Rules that must hold

- Every agent mutation goes through `dispatch()` with `source: "agent"` — never a store write from a tool (I12). Reads never dispatch.
- `src/kernel/agent/bridge.ts` imports neither `@tauri-apps` nor `src/platform`; the transport is injected (`tests/kernelImports.test.ts`).
- Exactly one response per request; a guarded tool with no project answers `NO_PROJECT`; the page timeout (25 s) stays under the Rust one (30 s) (`tests/agentBridge.test.ts`).
- A non-agent-visible command is `FORBIDDEN` at the tool layer *and* inside `recipes.apply` for an agent caller (`tests/recipes.test.ts`).
- An agent's paid command (`risk: "spend"`) runs only inside an amount a person approved; otherwise `NEEDS_APPROVAL` before the handler runs, and an unknown price never runs for an agent (`tests/spend.test.ts`).
- The token rides only the `Authorization` header and the `get_agent_info` invoke. `token` stays in `SECRET_KEY_RE`; `agent://request` stays a Tauri event outside the hub.
- Bytes never cross the gateway: the compact graph carries keys and handles (I11).
- One user action = one snapshot; a recipe of N mutating steps = N snapshots; background patches never snapshot (I5).
- The action log records every command, in memory (200) and on disk (`actionHistory`, 2000 FIFO per store, project-scoped by `ctx.projectId`); audit data lives in the kernel, never only in the Terminal (C17). `terminal.clear` never touches it.
- The action log stores summarized params; `recipes.save` refuses masks and summary markers.
- Secrets never appear in a snapshot, an event, a log line or a recipe (C30, C23).
- The browser build starts no server and the bridge is a no-op there (I1); the kernel modules run in Node (I4).
- Every new user control dispatches a schema'd `agentVisible` command (I18) — that is what keeps "an agent can do what the UI does" true.
- Every agent line in the Terminal is attributable: tag `agent`, `pluginId` stamped by the SDK (I13).
- The docs an agent reads through `docs_*` are the same handbook and plugin docs the Docs Hub renders (I14).
- `graph.get` and `system.snapshot` never carry a raw `data.status`: a card's `status` is derived from its run and its `lastRun` (`compactGraph` with the run registry injected), the same resolution as the card's pill (`tests/graphView.test.ts`).
- A session takes one role, once; the role is checked before the agent-visible check and the project rule; a non-read, non-`always` command an agent dispatches runs only when it names the open project (`tests/agentDoor2.test.ts`).
- A recipe replayed by an agent session obeys its role: a step outside it is `FORBIDDEN` and nothing after it runs (`tests/agentDoor2.test.ts`).
- Every refusal an agent receives carries `meaning`, `next` and `charged`; a failed paid command whose handler started under a non-zero price says `charged: "unknown"` (`tests/agentDoor2.test.ts`).
- Every registered command declares a `risk` (`tests/commandRisk.test.ts`).
- The bearer check, the origin check and the token are the same for every session; the session id is a name, never a credential.
- An agent's `history.undo {}` follows the active surface exactly like Ctrl+Z; a surface that names a history gets that history or nothing (`tests/undoProviders.test.ts`).

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src-tauri/src/gateway.rs](../../src-tauri/src/gateway.rs) | The axum server: `start`, `pick_port`, the three routes, `forward` + `PendingGuard`, `authorized` / `ct_eq`, `origin_ok` / `allowed_origin`, the envelope helpers, the session helpers (`new_session_id`, `session_of`, `request_payload`, `initialize_response`), the gateway error shape (`GwErr::body`, `gw_error`), the `agent_response` / `get_agent_info` / `agent_selftest` invokes, nine Rust unit tests. |
| [src-tauri/src/main.rs](../../src-tauri/src/main.rs) | Calls `gateway::start` from `.setup()` and registers the three invokes. |
| [src-tauri/Cargo.toml](../../src-tauri/Cargo.toml) | `axum`, `tokio`, `uuid` — the gateway's crates. |
| [src/platform/agentBridge.ts](../../src/platform/agentBridge.ts) | `createTauriAgentTransport` (`listen` + `invoke`), `getAgentInfo`, `agentSelftest` — the only agent file that imports `@tauri-apps`. |
| [src/kernel/agent/bridge.ts](../../src/kernel/agent/bridge.ts) | `createAgentBridge` — the pure router; `AgentRequest`, `AgentResponseBody`, `AgentTransport`, `AgentTool` types. |
| [src/agent/tools.ts](../../src/agent/tools.ts) | `buildAgentTools(deps)` — the sixteen tools and `AgentToolDeps`. |
| [src/agent/paging.ts](../../src/agent/paging.ts) | `pageOf` / `tailPageOf` — the page every list answer is built with. |
| [src/kernel/agent/briefing.ts](../../src/kernel/agent/briefing.ts) | `registerBriefingSource(fn, { role? })` / `getBriefingSource(role)` — the seam behind the `briefing` tool; a role's own source, else the default one. |
| [src/kernel/agent/errorGuide.ts](../../src/kernel/agent/errorGuide.ts) | `AgentErrorBody`, `ERROR_GUIDE` / `guideFor(code)`, `toAgentError` — the one error shape. |
| [src/kernel/agent/notices.ts](../../src/kernel/agent/notices.ts) | `NOTICE_EVENTS`, `noticeOf`, `createNoticeBoard` — the ring of 500, the per-session cursors, the wait. |
| [src/kernel/protocol/agentRoles.ts](../../src/kernel/protocol/agentRoles.ts) | `AGENT_ROLES`, `AgentCall`, `ROLE_LIMITS`, `roleAllows`. |
| [src/agent/wiring.ts](../../src/agent/wiring.ts) | `startAgentBridge` — binds the real kernel, stores and transport; the Terminal log hook. |
| [src/BrollCanvasApp.tsx](../../src/BrollCanvasApp.tsx) | The boot steps; `agent bridge` runs following `app`. |
| [src/kernel/kernel.ts](../../src/kernel/kernel.ts) | `KernelSnapshot` and `getSnapshot()` — what `get_state` returns. |
| [src/commands/graphView.ts](../../src/commands/graphView.ts) | `compactGraph` — the whitelist behind `get_graph` and `graph.get`, plus the derived `status` / `lastRun` / `mediaReady` (`GraphRuns` injected). |
| [src/canvas/status/useNodeStatus.ts](../../src/canvas/status/useNodeStatus.ts) | `resolveNodeStatus` — the card pill's read, which `graph.get` reuses. |
| [src/kernel/runs/runRegistry.ts](../../src/kernel/runs/runRegistry.ts) | `RunView` (`nodeIds`, `lane`, `verb`, `ahead`), `getRuns`, `activeForNode`, `cancelByNode` — what `get_runs` and `run.cancel` read. |
| [src/commands/defs/queries.ts](../../src/commands/defs/queries.ts) | `graph.get`, `system.status`, `system.snapshot`, `commands.list`. |
| [src/commands/defs/recipes.ts](../../src/commands/defs/recipes.ts) | `recipes.list` / `apply` / `save` / `delete`, the escalation guard, `hasSummaryMarks`. |
| [src/kernel/services/recipesStore.ts](../../src/kernel/services/recipesStore.ts) | `Recipe`, the IDB persistence, `applyTemplate`, `templateParams`, `BUILT_IN_RECIPES`, `expandBuiltIn`. |
| [src/kernel/services/kernelDb.ts](../../src/kernel/services/kernelDb.ts) | `KERNEL_STORES` — `recipes`, `runHistory`, `actionHistory`, `runKeys` in `broll-kernel`. |
| [src/kernel/commands/actionLog.ts](../../src/kernel/commands/actionLog.ts) | `ActionEntry`, `ACTION_LOG_LIMIT`, `summarizeParams`, `createActionLog`. |
| [src/kernel/commands/bus.ts](../../src/kernel/commands/bus.ts) | The dispatch pipeline that appends every entry. |
| [src/kernel/services/history.ts](../../src/kernel/services/history.ts) | `createHistory` — the debounced, serialized persister; `tailActions`, `tailRuns`, `flush`, `stop`. |
| [src/kernel/services/historyIdb.ts](../../src/kernel/services/historyIdb.ts) | `HISTORY_CAP`, `historyKey`, the IDB adapter (append / tail / trim). |
| [src/state/historyWiring.ts](../../src/state/historyWiring.ts) | Wires the history service to the real bus, hub and registry. |
| [src/state/logBridge.ts](../../src/state/logBridge.ts) | Narrates the action log and hub events into the Terminal; `perf.span` per command. |
| [src/kernel/protocol/commands.ts](../../src/kernel/protocol/commands.ts) | `COMMAND_SOURCES`, `CommandSpec.agentVisible`, `CommandResult`. |
| [src/kernel/protocol/events.ts](../../src/kernel/protocol/events.ts) | `SECRET_KEY_RE` — the poisoned keys; `assertPayloadSerializable`. |
| [src/kernel/events/hub.ts](../../src/kernel/events/hub.ts) | Arms the payload guard. |
| [src/kernel/registry/nodeTypes.ts](../../src/kernel/registry/nodeTypes.ts) | Node-type aliases (old id → canonical) and `describeNodeTypes`. |
| [src/kernel/docs/docsIndex.ts](../../src/kernel/docs/docsIndex.ts) | `searchDocs` — the scorer behind `docs_search` and `docsHub.search`. |
| [src/plugins/docs-hub/store.ts](../../src/plugins/docs-hub/store.ts) | `getDocsHub` — the indexed groups and entries. |
| [src/plugins/terminal/ActionsPanel.tsx](../../src/plugins/terminal/ActionsPanel.tsx) | The Actions chip: the ⚡ badge, Undo, `SaveRecipeBar`. |
| [src/plugins/terminal/commands.ts](../../src/plugins/terminal/commands.ts) | `terminal.read` and the filter commands. |
| [src/plugins/terminal/store.ts](../../src/plugins/terminal/store.ts) · [log.ts](../../src/plugins/terminal/log.ts) | `termLog` and `channelOf` (re-exported by the store, which the wiring imports); `TOPIC_OF_TAG` (`agent` → `api`) in the log. |
| [src/plugins/processes/ProcessesView.tsx](../../src/plugins/processes/ProcessesView.tsx) | The "Last actions" tail with the same badge. |
| [src/plugins/settings/AgentSection.tsx](../../src/plugins/settings/AgentSection.tsx) | Settings → Agent: status, token, the `claude mcp add` snippet, the health check. |
| [src/plugins/settings/index.ts](../../src/plugins/settings/index.ts) | Registers the `agent` settings section. |
| [src/commands/defs/debug.ts](../../src/commands/defs/debug.ts) | `debug.toggleHud`, `debug.perf`. |
| [src/debug/perf.ts](../../src/debug/perf.ts) | `PerfSampler`, `COUNTERS` (the declared counters), `span`, `slowest`, `totals`, `BUILD`. |
| [src/commands/defs/history.ts](../../src/commands/defs/history.ts) | `history.undo` / `history.redo { surface? }` — the active-surface undo the `undo` tool calls; the result names the `provider`. |
| [src/kernel/registry/history.ts](../../src/kernel/registry/history.ts) · [surfaces.ts](../../src/kernel/registry/surfaces.ts) | `focusedHistory`, `historyOf` — how a surface finds its history. |
| [src/plugins/studio/timeline/commands.ts](../../src/plugins/studio/timeline/commands.ts) | `studio.getTimeline`, `studio.getTransport`. |
| [docs/handbook/agent-gateway.md](../handbook/agent-gateway.md) | The user-facing page: connecting, the tools, recipes, security. |
| [docs/handbook/command-catalog.md](../handbook/command-catalog.md) | Every command with its Agent column. |
| [docs/handbook/commands.md](../handbook/commands.md) | The `CommandSpec` rules, including when to set `agentVisible: false`. |
| [tests/agentBridge.test.ts](../../tests/agentBridge.test.ts) | The router, the sixteen tools and the Tauri transport over mocked modules. |
| [tests/agentAnswers.test.ts](../../tests/agentAnswers.test.ts) | FR-AGT-06: every list answer says total, returned and next, `next` returns the rest, `docs_list` has no bodies, `get_graph` names omitted keys; FR-KNW-07: the briefing tool. |
| [tests/agentDoor2.test.ts](../../tests/agentDoor2.test.ts) | FR-AGT-07 the error shape, FR-AGT-08 the project rule, FR-AGT-09 notices, FR-CHK-09 a checker session — a real bus and router over a fake transport. |
| [tests/commandRisk.test.ts](../../tests/commandRisk.test.ts) | Every core command and every core plugin's command declares a risk; every `spend` command has a price. |
| [tests/recipes.test.ts](../../tests/recipes.test.ts) | Templating, apply / save / delete, the escalation guard, a legacy recipe replaying through aliases. |
| [tests/actionLog.test.ts](../../tests/actionLog.test.ts) | The ring, the stable reference, `summarizeParams`. |
| [tests/history.test.ts](../../tests/history.test.ts) | The IDB adapter, the restart gate, the debounce, identity tracking, project scoping. |
| [tests/graphView.test.ts](../../tests/graphView.test.ts) · [tests/undoProviders.test.ts](../../tests/undoProviders.test.ts) · [tests/debugPerf.test.ts](../../tests/debugPerf.test.ts) | The derived status with no raw word; undo by surface; `debug.perf` and the declared counters. |
| [tests/kernelImports.test.ts](../../tests/kernelImports.test.ts) | Pins that the router imports no Tauri and no slice. |
| [corner-cases.md](../../.claude/skills/bcv-kernel/references/corner-cases.md) | C17, C23, C30. |

## Things that trip people up

- **"My tool call succeeded but the command failed."** `dispatch` returns the bus's `CommandResult`; look at `value.ok` and `value.error.code`, not at MCP's `isError`. Only tool-level refusals set `isError`.
- **Everything answers `NO_PROJECT`.** No project is open. `get_state`, `list_commands` and `describe_command` work regardless; `dispatch` runs `project.list`, `project.create` and `project.enter` there and nothing else. Read `snapshot.project`, then `dispatch project.enter`.
- **`FORBIDDEN` on a command that exists.** It is `agentVisible: false` on purpose (secrets, money path, pickers, plugin management). There is no flag to flip from the agent side; a person does it in the app.
- **The token from yesterday does not work.** It rotates every launch. Copy the new command from Settings → Agent and run `claude mcp add` again.
- **"Check gateway" from the page would always fail** — that is why the probe lives in Rust. Do not add a `fetch` to `127.0.0.1` from the webview.
- **The Rust side timed out at 30 s but the page never answered.** The page cuts a tool at 25 s; if you see a Rust `TIMEOUT` the page was not listening (still booting, or `stop()` ran). `get_state` again once the splash is gone.
- **A polling agent floods nothing** — reads bypass the bus. But every `dispatch` is an action-log entry and a Terminal line; do not loop mutations to "watch" state.
- **`debug.perf` returns zeros.** The per-second values need the sampler, which runs only while the HUD is on; dispatch `debug.toggleHud { open: true }` first and wait a second. The `totals` always count.
- **Waiting for `data.status === "ready"`.** Node data holds no status word, so the wait never ends. Read `mediaReady` (usable bytes) or the derived `status` beside the data.
- **`BUSY` on a Run or a transcription.** The card already has a live run. Cancel it (`run.cancel { nodeId }`) or wait; generators are never busy.
- **A run's result is missing from `get_graph`.** The run wrote its outcome on the canvas it started on; if the user switched canvases, look there (`workspace.list`, then `graph.get` after a switch).
- **`undo` undid the Studio, not the canvas.** It follows the panel the user clicked last. Pass `{ surface }` and read `provider` in the result; a surface's history is looked up through the tab being shown, so naming `canvas` while the Studio tab is up answers with the Studio's history.
- **`recipes.save` refuses with `SUMMARIZED_PARAMS`.** A captured prompt was longer than 200 characters; the log holds a cut-off copy. Save a range that skips it, or redo the action with a shorter value.
- **A recipe replayed by an agent stops with `FORBIDDEN` at step k.** The user's log contained a hidden command. Steps 1..k−1 already ran — read `completed`.
- **Putting a `token` field in a hub event or a snapshot** throws in tests. That is the guard working; route the value through an invoke or drop it.
- **Adding a tool means editing three places:** `tools.ts` (the tool), `tests/agentBridge.test.ts` (the exact tool list is asserted), and the handbook page. The `tools/list` answer derives from the array, so nothing else needs a change.
- **`BAD_PARAMS` "Name the project" on a command that worked yesterday.** A change now names its project: add `project` (the id from `get_state`) to the `dispatch` call. Reads and the `project.*` commands need none.
- **`FORBIDDEN` "This connection is the checker".** The session took a role and the command is outside it. Open a new connection for another role; the role of a connection never changes.
- **The notice count never drops.** Only the `notices` tool moves the cursor; read with a `max` large enough, or keep reading while `next` is not null.
- **Adding a command without `risk`** fails `tests/commandRisk.test.ts`. Decide: `read` (changes nothing), `change`, `spend` (needs a `price`) or `outward`.
- **Adding a Terminal tag** for agent-related lines needs a row in `TOPIC_OF_TAG`, else it files under `app` instead of `api`.
- **Never bind the gateway to anything but `127.0.0.1`,** never log the token, never add a route without the bearer check. Each of those turns "anyone on this computer with the token" into "anyone".

## Terms for the glossary

- **agent** — a program that drives the app through the MCP gateway instead of the mouse.
- **MCP (Model Context Protocol)** — the JSON-RPC standard through which an AI tool lists and calls another program's tools.
- **tool (MCP)** — one named operation the gateway offers; may read state or dispatch commands.
- **gateway** — the axum HTTP server on `127.0.0.1` inside the Rust process that forwards agent calls into the web page.
- **bearer token** — the per-launch uuid an agent must send in the `Authorization` header; shown only in Settings → Agent.
- **agent bridge (router)** — the pure kernel module that matches a forwarded request to a tool, guards it and answers exactly once.
- **transport (agent)** — the injected object that delivers requests to the router and answers back; Tauri in the app, a fake in tests.
- **guarded tool** — a tool that answers `NO_PROJECT` when no project is open; all but `get_state`.
- **agent-visible** — `agentVisible: true` on a command spec; the only commands an agent may list, describe or dispatch.
- **source (command)** — who dispatched: `ui`, `keyboard`, `agent`, `plugin`, `system`.
- **⚡ badge** — the mark on an action-log entry whose source is `agent`.
- **action log** — the kernel's record of every command the bus ran; a ring of 200 in memory, `actionHistory` (2000, FIFO) on disk.
- **summarized params** — the bounded copy of a command's params the action log stores: 200 chars, 5 items, depth 3, secrets masked.
- **poisoned key** — a payload key (`token`, `secret`, …) whose string value makes the hub's guard throw.
- **recipe** — a saved list of command steps replayed in order by `recipes.apply`.
- **placeholder** — `{{name}}` filled from apply's params, or `{{$N.path}}` read from step N's result.
- **escalation guard** — `recipes.apply`'s refusal to replay a non-agent-visible step for an agent caller.
- **compact graph** — the whitelisted view of the open canvas that `get_graph` / `graph.get` return.
- **kernel snapshot** — the one JSON `kernel.getSnapshot()` returns; the body of `get_state`.
- **oneshot channel** — a single-use mailbox the gateway uses to wait for one answer per forwarded call.
- **PendingGuard** — the destructor-driven cleanup that removes a pending call even when the HTTP client disconnects.
- **history service** — the debounced, serialized persister of the action log and finished runs.
- **span (perf)** — a named duration the sampler keeps; `debug.perf` lists the slowest of the last ten seconds.
- **derived status** — the `status`, `lastRun` and `mediaReady` fields `graph.get` adds beside each node's data, computed like the card's pill.
- **run view** — one run as `get_runs` returns it: status, cards, lane, verb, `ahead` and flags.
- **active surface** — the panel the user clicked last; `history.undo {}` follows it.
- **session (agent)** — one MCP connection, named by the `Mcp-Session-Id` the gateway gives on `initialize`.
- **role (agent)** — `planner`, `maker` or `checker`: what a session is for; taken once through `briefing { role }`, it limits which commands the session may run.
- **notice** — a one-sentence line about something that happened in the app, kept in a ring of 500 and read per session through the `notices` tool.
- **error shape (agent)** — `{ code, message, detail?, meaning, next, charged }`, what every refusal an agent receives looks like.
- **charged** — whether a failed call spent credits: `no`, `yes` or `unknown`.
- **risk (command)** — what a command may do to the world: `read`, `change`, `spend` or `outward`.
- **declared counter** — a name in `COUNTERS`; `debug.perf` reports it per second and as a running total.
