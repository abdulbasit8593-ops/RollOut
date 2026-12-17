---
name: bcv-handbook-agent-gateway
description: The MCP agent gateway — the localhost HTTP server inside the desktop app that lets external agents read state and dispatch commands; connecting Claude Code or curl, the per-launch bearer token, the three routes, the 16 tools, sessions and roles, the one error shape, naming the project on every change, notices, the page shape every list answer uses, NO_PROJECT, recipes, and the security model; use when wiring an agent to the app, diagnosing the app from outside, or reasoning about what the token protects.
---

# The agent gateway

## Purpose

The **agent gateway** is how a program outside the app — an AI assistant such as Claude Code, or a plain `curl` — operates B-Roll Canvas. The product idea is that agents drive the app: every user action is a command on one command bus, so an external agent that can dispatch those commands and read the Terminal and the action log can operate and diagnose the app without a human at the keyboard.

The goal is a door that is easy to connect to (one command pasted into Claude Code), speaks a standard (MCP, the Model Context Protocol — a way for an AI tool to discover and call another program's *tools*), and is safe: reachable only from this computer, only with a fresh password per launch, and never able to do more than the command bus allows a program to do.

We achieve it with a tiny web server inside the app's Rust process (`src-tauri/src/gateway.rs`, the `axum` crate) bound to **127.0.0.1**. It answers nothing itself: each call is forwarded to the app window as a Tauri event and answered by the webview's tool router (`src/kernel/agent/bridge.ts`, a pure router whose transport is injected — the kernel imports no Tauri). The router knows 16 tools; reads bypass the command bus and leave no trace, mutations go through `dispatch` with `source: "agent"` so every one of them wears a ⚡ badge in the app.

The **bearer token** (a password sent in the `Authorization` header) is a fresh random value every launch, shown only in Settings → Agent, and never written to an event, a log line or disk.

## The pieces

- The server starts with the app on port **8517** (or the next free port, up to 8526; `BCV_AGENT_PORT` moves the base, `BCV_AGENT_DISABLE=1` turns the gateway off). The port is picked synchronously in `.setup()` so Settings can show it at once; the server runs on its own thread with its own tokio runtime.
- Every route except `GET /health` requires the **bearer token**. Settings → Agent reads it through the `get_agent_info` invoke — the ONLY place the token leaves Rust — and offers a **Check gateway** button (`agent_selftest`, a loopback probe that runs in Rust because a webview fetch to 127.0.0.1 is cross-origin and the gateway sends no CORS headers).
- Each call is forwarded to the window as the Tauri event `agent://request` `{ reqId, method, params, session }` (`session` = the connection's `Mcp-Session-Id`, `null` when the client sent none) and answered through the `agent_response` invoke; a "oneshot channel" (a single-use mailbox) per request connects the two. If the window does not answer within 30 s the caller gets `TIMEOUT`; the webview router cuts a hung tool off after 25 s, safely under that. At most 256 calls may be pending at once — more get `BUSY`.
- `agent://request` is a TAURI event, not a kernel-hub event: the hub's `namespace.noun` naming rule refuses `://` on purpose, so gateway traffic never mixes with app events.
- The browser build starts no server; Settings → Agent says so.
- Every forwarded call is narrated in the Terminal under the tag `agent` — the method name, the outcome and the duration only, never the params and never the token.

## Connecting

**Claude Code** — copy the ready-made command from Settings → Agent (it fills in your port and token):

```text
claude mcp add --transport http broll-canvas http://127.0.0.1:8517/mcp --header "Authorization: Bearer <token>"
```

**curl** — the `/rpc` route is plain JSON (`{method, params}` in, the raw `{ ok, value }` / `{ ok: false, error }` out — no MCP envelope):

```text
curl http://127.0.0.1:8517/health
curl -X POST http://127.0.0.1:8517/rpc -H "Authorization: Bearer <token>" -H "Content-Type: application/json" -d "{\"method\":\"get_state\",\"params\":{}}"
```

## The routes

| Route | Auth | What it does |
| --- | --- | --- |
| `GET /health` | none (origin-checked) | `{ ok, app: "b-roll-canvas", version, mcp: "/mcp" }` — never the token or any state |
| `POST /mcp` | bearer | the MCP streamable-HTTP endpoint: Rust answers `initialize` (protocol revisions `2024-11-05`, `2025-03-26`, `2025-06-18` — the client's own when known) with a fresh `Mcp-Session-Id` header — the name of this connection, which the client sends back on every later call — and `ping` itself; `tools/list` and `tools/call` are forwarded to the webview; a message without an `id` is a notification and gets `202 Accepted`; JSON-RPC batching is refused; a tool failure rides INSIDE the result with `isError: true` (MCP semantics) — only transport problems become JSON-RPC errors |
| `POST /rpc` | bearer | the plain-JSON sibling for scripts: any tool name as `method` |

## The 16 tools

Call `get_state` first. With no project open it, `list_commands`, `describe_command` and `dispatch` still work — and `dispatch` runs only the commands available `always` there: `project.list` (the projects and which one is open), `project.create`, `project.enter`. Every other tool, and every other command through `dispatch`, answers `{ code: "NO_PROJECT" }` until a project is open. `tools/list` itself is never guarded, so a client can always enumerate what exists.

| Tool | Params | What it returns |
| --- | --- | --- |
| `get_state` | — | `agent` — this connection's `{ session, role }` — then the kernel snapshot (project, canvas summary, active runs, queue, media stats) + the last 3 failed actions (`recentErrors`), `recentErrorsTotal` (how many failed in the ring) and a `note`: `get_action_log` gives the rest. Never guarded. |
| `get_graph` | — | The open canvas as a compact graph — nodes with whitelisted data (media as keys, never bytes) plus each node's derived `status`, its `lastRun` outcome and, on media cards, `mediaReady` (never the raw `data.status` word), edges with ids. Every node carries `omittedKeys`: the data keys it has that the view does not show (names only, never values). A canvas drawn from a plan carries `derivedFrom { planId, section, builtAt }` (see below). |
| `list_commands` | `namespace?` `offset?` `limit?` `brief?` | Every agent-visible command with its JSON-Schema params, its availability and its `risk` (`read` / `change` / `spend` / `outward`), plus `total`, `returned`, `offset` and `next`. With no `limit` you get every command; `brief: true` drops the schemas (`describe_command` gives one in full). Never guarded. |
| `describe_command` | `name` | One command's full descriptor (title, description, params schema, result schema, availability). Never guarded. |
| `dispatch` | `name` `params?` `project?` | Runs a command — the same path the UI uses. A command outside this connection's role is `FORBIDDEN`; non-agent-visible commands are `FORBIDDEN`; with no project open only an `always` command runs (`project.list` / `project.create` / `project.enter`), the rest are `NO_PROJECT`; a command that changes something names the open project in `project` (see below). A failed command comes back as a value `{ id, ok: false, error, durationMs }` with `error` in the one error shape. |
| `describe_node_types` | `query?` | The node-type catalogue: cards, ports, data types and connection rules. |
| `get_runs` | `scope?` `offset?` `limit?` | With no scope: `{ active, recent }`, each a page (the ring keeps the last 100 finished). `scope` = `active` / `recent` / `history` answers `{ scope, runs }`; `history` is the durable record of the open project (up to 2,000, newest first, survives restarts). |
| `cancel_run` | `runId` | Cancels one run (dispatches `run.cancel`; the connection's role is checked first). |
| `get_terminal` | `level?` `limit?` `offset?` `pluginId?` | `{ lines, dropped? }`: a page of log lines (the ring keeps 2,500), newest last, filterable (`pluginId: "core"` = the kernel); default 100 per page, at most 600; `offset` counts back from the newest line; `dropped` = lines the ring already evicted. |
| `get_action_log` | `source?` `limit?` `offset?` | `{ entries, note }`: a page of the action log — every dispatched command with source and outcome, except the reads (`risk: "read"`, which leave no audit line); default 100 per page, at most 500. `source: "ring"` (default) = this session's last 200; `"history"` = the durable tail of the open project (up to 2,000). Params are summarised when recorded (200 characters) and cannot be fetched whole. |
| `undo` | — | (The connection's role is checked first.) Undoes the last step of the active surface — the panel the user clicked last (the canvas, the strip under it, the Studio timeline), else the focused tab (dispatches `history.undo {}`, which routes to the surface's own provider — `canvas.undo` for the canvas). |
| `docs_list` | `offset?` `limit?` | `{ groups, docs }`: a page of indexed documents (this handbook + enabled plugin docs), each without its page text but with `bytes`; default 100 per page, at most 500. |
| `docs_get` | `id` `raw?` | One document: its markdown `body` once; `raw: true` also returns `markdown`, the page with its frontmatter. |
| `docs_search` | `query` `offset?` `limit?` | `{ hits }`: a page of scored matches; `total` is every match; `limit` 1 to 50, default 20. |
| `briefing` | `planId?` `stage?` `role?` | A briefing for one plan and stage: the state, the rules in scope, the budget, what is waiting for a person. `role` (`planner`, `maker` or `checker`) gives this connection that role, once (see below); the briefing is then the one written for that role, else the general one. A read: it never touches the command bus. Answers `NOT_AVAILABLE` ("No plan source: the production plugin is off.") while the production plugin is off. |
| `notices` | `wait?` `max?` | The notices this connection has not read yet, oldest first, as a page `{ items, total, returned, next }`; each item `{ seq, at, type, summary, planId?, takeId?, slotId?, projectId? }`. `wait` (0 to 20 seconds) holds the call until one arrives when none is waiting; `max` 1 to 200, default 50. |

### A canvas drawn from a plan says so

A **canvas drawn from a plan** is a canvas the production plugin's builder wrote from a plan of record (`plan.buildCanvas`, `plan.showTake`): every card and arrow on it comes from the plan, so a command that adds or removes a card or an arrow is refused there with `DERIVED_CANVAS` ("This canvas is drawn from the plan. Change the plan."). An agent can tell such a canvas BEFORE it acts:

- `get_graph` (and `graph.get`, and the `canvas` of `get_state`) carries `derivedFrom { planId, section, builtAt }` — the plan, the section it shows, when it was last drawn; a free canvas has no `derivedFrom`;
- `workspace.list` (through `dispatch`) marks each such canvas in its list with `derivedFrom { planId, section }`.

To change what such a canvas shows, change the plan (`plan.patch`) and draw it again (`plan.buildCanvas`). Moving cards, selecting, renaming and data edits stay free there.

### Every list says what it left out

A list answer is never cut silently. Each one is a **page**: `{ items, total, returned, offset, next }` (`get_runs`, `get_terminal`, `get_action_log`, `docs_list`, `docs_search` hold the page under `active` / `recent` / `runs`, `lines`, `entries`, `docs`, `hits`; `list_commands` carries the same four fields beside `commands`).

- `total` = how many exist after your filters; `returned` = how many are in this answer.
- `next` = `{ offset, limit }`: pass both back to get the rest. `null` means nothing is left.
- The newest-last logs (`get_terminal`, `get_action_log`) count `offset` **back from the newest** line; `next` asks for older ones.

| Tool | Page size (default / max) | The rest |
| --- | --- | --- |
| `get_runs` | 100 / 500 | `next`; `scope: "history"` reads past the 100-run ring |
| `get_terminal` | 100 / 600 | `next`; the ring itself keeps 2,500 (`dropped` counts the evicted) |
| `get_action_log` | 100 / 500 | `next`; `source: "history"` reads past the 200-entry ring |
| `docs_list` | 100 / 500 | `next`; `docs_get` for one page's text |
| `docs_search` | 20 / 50 | `next` |
| `list_commands` | every command / 500 when a `limit` is given | `next`; `namespace` filters, `brief` drops schemas |
| `get_state` | last 3 errors | `recentErrorsTotal`; `get_action_log` |

Reads (`get_*`, `docs_*`, `list_commands`, `describe_*`, `briefing`) touch nothing and leave no trace in the action log. Mutations (`dispatch`, `cancel_run`, `undo`) go through the command bus as `source: "agent"` — the Terminal's Actions view marks them **⚡ agent** so you always see what an agent did. A tool that throws answers `{ ok: false, error }` with the kernel error's own code when it has one, else `TOOL_ERROR` — always in the one error shape below; every request gets exactly one response.

### Sessions and roles

Every MCP connection is a **session**: `initialize` answers with an `Mcp-Session-Id` header and your client sends it back on every call (Claude Code does this on its own). A session may take one **role** — what this connection is for — by calling `briefing { role }` once:

| Role | May run | Never runs |
| --- | --- | --- |
| `planner` | commands that read or change | `plan.generate`, `plan.repair`, `plan.redoSame`, anything that spends or sends out |
| `maker` | commands that read, change or spend | `knowledge.propose`, `knowledge.proposeFrom`, `plan.patch`, `plan.propose`, anything that sends out |
| `checker` | commands that read, plus `check.answerLook` | everything else: it cannot generate, edit the plan or approve |

A command outside the role answers `FORBIDDEN` ("This connection is the checker; a checker may not run plan.generate (spend)."), checked before anything else. The role never changes: asking for another one answers `FORBIDDEN` — open a new connection. A call without a session (a curl without the header) has no role and cannot take one. `get_state` shows the connection's `{ session, role }`. The person-only rules (approving a take, passing a gate, approving spending) hold for every agent whatever its role.

The honest limit: a role stops an honest agent's mistakes, not a program that wants to cheat — every connection uses the same token, so such a program can open a new connection and take another role. A token per role would be a change to the gateway's security and is the owner's decision.

### When something is refused: the one error shape

Every refusal — the router's, a tool's, a failed command inside `dispatch`'s answer, the gateway's own timeout — looks the same:

```json
{ "code": "WRONG_PROJECT", "message": "…what happened", "detail": "…optional", "meaning": "…what it means", "next": "…what to do now", "charged": "no" }
```

`charged` says whether credits were spent: `no`, `yes` or `unknown`. It is `unknown` when a paid command failed after it started (the provider may have billed) or when a `dispatch` timed out; then check `spend.list` before trying again.

### Name the project on every change

A command you dispatch that changes something must name the project it is meant for: `dispatch { name, params, project }`, where `project` is the open project's id (or its exact name) from `get_state`. Without it the answer is `BAD_PARAMS` with next `Name the project: dispatch { name, params, project: <id from get_state> }.`; with another project it is `WRONG_PROJECT`. In both cases nothing runs. Reads (`risk: "read"`) and the `always` commands (`project.list`, `project.create`, `project.enter`) need no `project`.

### Notices: what happened since your last call

The app turns a few events into short **notices**: a plan's takes, marks, notes or gates changed, a check gave a verdict, spending changed, a worker started or stopped, a card's run ended, a run or the generation paused. It keeps the last 500. Every answer to a connection with a session carries `notices` — how many it has not read (over MCP in `_meta.notices` and as a second text line "notices: N new"). The `notices` tool reads them; a new connection starts with none (it sees what happens after it arrived), and it sees the open project's notices plus the ones that name no project.

## Recipes

A recipe is a saved sequence of commands (see `recipes.*` in the [command catalog](command-catalog.md)). Agents reach them through `dispatch`: `recipes.list`, `recipes.apply { id, params }`, `recipes.save { name, count }`, `recipes.delete { id }`. Placeholders: `"{{prompt}}"` fills from apply's params (a string that is exactly one placeholder keeps the value's type); `"{{$2.nodeId}}"` reads step 2's result — how a later step uses the node an earlier step created. The built-in `recipe.imageBatch { prompt, count }` adds N image generators, sets each prompt, and runs them. `apply` stops at the first failing step and reports how far it got.

`recipes.save` captures the **action log**, which stores summarized params: long strings are cut at 200 characters and secret-named keys are masked as `<secret>`. The save refuses any step carrying `<secret>` (`SECRET_IN_PARAMS`) **or a truncation marker** (`SUMMARIZED_PARAMS`) — replaying either would write the mask or the cut-off text into real data. And a recipe replayed **by an agent** may only contain agent-visible steps: `recipes.apply` refuses anything else with `FORBIDDEN`, so a saved recipe cannot smuggle UI-only commands past the dispatch tool's gate; a step outside the connection's role is `FORBIDDEN` the same way (a replay you trigger yourself in the app has no such limit).

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| The server lives inside the app's Rust process and binds 127.0.0.1 only | Nothing on the network can reach it; no second program to install | A separate server process; binding all interfaces |
| Rust owns the HTTP and MCP envelope; the webview owns the tools | Rust cannot see the stores; the webview cannot listen on a port; each side does what only it can | Tools in Rust over IPC |
| The kernel router gets its transport INJECTED (`src/platform/agentBridge.ts` is the only file touching Tauri) | `src/kernel` may import neither `@tauri-apps` nor `src/platform`; tests drive the router with fakes | Tauri calls inside the kernel |
| `agent://request` is a Tauri event, refused by the kernel hub's name rule | Gateway traffic never mixes with app events | A hub event per call |
| The token is a fresh UUID every launch, shown only in Settings → Agent through one invoke, never in an event, a log line or storage; `token` is a poisoned hub-event key | Anyone with the token acts as you inside the app, including file access; a stored token would outlive its secrecy | A token file; a token setting |
| Token comparison is constant time | Response timing must not leak how much of a guess matched | `==` on strings |
| A browser `Origin` from a foreign site is refused on every route, `/health` included, with EXACT host matching | DNS-rebinding hardening from the MCP spec; `http://localhost.evil.com` starts with `http://localhost` | Prefix matching; no origin check |
| `GET /health` is the one open route and reveals only the app name, version and the `/mcp` path | A client can find the endpoint; a hostile page learns nothing else | Health behind the token |
| Guarded tools answer `NO_PROJECT`; `get_state`, `list_commands`, `describe_command`, `dispatch` and `tools/list` are never guarded, and `dispatch` lets only an `always` command through on the gate | A client must be able to see status, enumerate tools AND open a project before one is open — a blanket guard refused `dispatch project.enter`, the very command the error named; the bus would only say `NOT_AVAILABLE` | Guarding everything; a hard-coded list of command names in the tool |
| A canvas drawn from a plan says so in `get_graph` / `graph.get` and in `workspace.list` (`derivedFrom`) | An agent must know a structure command will be refused before it tries one, not learn it from a `DERIVED_CANVAS` refusal | Only the refusal; a separate "is this a plan canvas" tool |
| Commands that create cards return the ids they made; `library.sendNodeToLibrary` returns the item id; a plugin type lists its agent-visible data keys in its manifest (`agent.dataKeys`) | An agent must never diff the graph to find what it just made, and a plugin's card must be readable without editing core | Void results; showing every key of an unknown type |
| Reads bypass the command bus; mutations dispatch with `source: "agent"` | Reads must not spam the action log; every mutation an agent makes must be visible (the ⚡ badge) | Reads as commands |
| Non-agent-visible commands are `FORBIDDEN` at the tool layer too | The bus gate and the tool gate must agree; a saved recipe cannot launder a UI-only command (`recipes.apply` refuses for an agent caller) | Trusting the bus alone |
| The webview cuts a tool off at 25 s, under Rust's 30 s oneshot | Every request gets exactly one response; the Rust side never waits on a hung tool | One timeout on one side |
| The pending map is bounded (256) and every entry is removed by a drop guard | An authenticated client cannot fan unbounded requests into the webview; a disconnected client must not leak a mailbox | Cleanup lines after the await (never run when the future is dropped) |
| Tool failures ride inside the MCP result with `isError` | MCP semantics: only transport problems are JSON-RPC errors | JSON-RPC errors for every failure |
| The Terminal line per call holds the method name, outcome and duration, capped and whitespace-collapsed | Params may hold data; the method string comes from the wire and must not forge terminal lines or flood the ring | Logging params; logging nothing |
| `recipes.save` refuses masked secrets and truncated params | The action log is summarized; replaying a mask or a cut string corrupts data | Saving whatever the log holds |
| `/rpc` exists beside `/mcp` | `curl` and scripts should not need an MCP envelope | MCP only |
| The gateway names each connection (`Mcp-Session-Id`); the page remembers its role; the token stays one per launch | Everything an agent may do is decided in the page; the auth is unchanged | A session table in Rust; a token per role (the owner's decision) |
| A role is taken once, through `briefing { role }`, and checked before every other rule | The briefing is the first call and depends on the role; the refusal names the real reason first | A role per call; a `set_role` tool |
| Every refusal has one shape with `meaning`, `next` and `charged` | A small model reads `next` and acts; after a paid failure `charged` is the one question that matters | A shape per tool; free-text hints |
| A change names its project; nothing runs without it or with another | An agent that lost track of the open project must not change the wrong one | Taking the open project silently |
| Notices are counted on every answer and read through one tool that can wait 20 s | An agent learns what changed without polling every list; the wait stays under the 25 s cut | Server-sent events; replaying every notice to a new connection |
| Every command declares a `risk` | The roles and the project rule need it; a test fails on a missing one | Guessing from the name |

## Security

Plain words: **anyone on this computer who has the token can act as you inside the app** — including dispatching commands that read and write files. The app's capability file grants the webview wide file access, so the token is the single gate. What protects you:

- The server binds 127.0.0.1 only — nothing on your network can reach it.
- `/mcp` and `/rpc` reject calls without the token (HTTP 401, `WWW-Authenticate: Bearer`); the token comparison is constant-time and the scheme is case-insensitive as the HTTP standard says.
- Only `GET /health` is open, and it reveals just the app name, version and the `/mcp` path.
- The token rotates on every launch, lives only in Settings → Agent, and is never written to logs, events or disk.
- Requests carrying a browser `Origin` header from a foreign site are refused on every route, `/health` included — the host is matched exactly (`127.0.0.1`, `localhost`, `::1`, `tauri.localhost`, `asset.localhost`, `tauri://`), never by prefix; command-line clients send no Origin and are unaffected.
- A recipe replayed by an agent may only contain agent-visible steps (see Recipes above) — saved recipes are not a side door.
- The session id is a name, never a password: every connection still needs the token, and a role is a seatbelt against an honest agent's mistakes, not a lock against someone holding the token.
- `BCV_AGENT_DISABLE=1` (set before launching) turns the whole gateway off.

Treat the token like a password: paste it into agents you trust, nothing else.
