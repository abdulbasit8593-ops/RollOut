---
name: bcv-handbook-agent-gateway
description: The MCP agent gateway (Phase 10) — the localhost HTTP server inside the desktop app that lets external agents read state and dispatch commands; connecting Claude Code or curl, the bearer token, the 14 tools, NO_PROJECT, recipes, and the security model.
---

# The agent gateway (Phase 10)

The desktop app runs a tiny web server on **127.0.0.1** (your own computer only — "localhost") so external agents can talk to B-Roll Canvas. "MCP" is the **Model Context Protocol** — a standard way for an AI tool such as Claude Code to discover and call another program's capabilities, which it calls *tools*.

- The server lives in the app's Rust process (`src-tauri/src/gateway.rs`) and starts with the app on port **8517** (or the next free port up to +9; `BCV_AGENT_PORT` moves it, `BCV_AGENT_DISABLE=1` turns it off).
- Every route except `GET /health` requires a **bearer token** — a password sent in the `Authorization` header. It is a fresh random value on every launch and is shown (copyable) in **Settings → Agent**, and nowhere else.
- The server answers nothing itself: each call is forwarded to the app window over a Tauri event and answered by the webview's tool router. If the window does not answer within 30 s, the caller gets `TIMEOUT`.
- The browser build starts no server; Settings → Agent says so.

## Connecting

**Claude Code** — copy the ready-made command from Settings → Agent (it fills in your port and token):

```
claude mcp add --transport http broll-canvas http://127.0.0.1:8517/mcp --header "Authorization: Bearer <token>"
```

**curl** — the `/rpc` route is plain JSON (`{method, params}` in, the raw result out — no MCP envelope):

```
curl http://127.0.0.1:8517/health
curl -X POST http://127.0.0.1:8517/rpc -H "Authorization: Bearer <token>" -H "Content-Type: application/json" -d "{\"method\":\"get_state\",\"params\":{}}"
```

## The 14 tools

Call `get_state` first — it is the only tool that works with no project open; every other tool answers `{code:"NO_PROJECT"}` until one is (dispatch `project.enter` to open one).

| Tool | Params | What it returns |
| --- | --- | --- |
| `get_state` | — | The kernel snapshot (project, canvas summary, active runs, queue, media stats) + the last 3 failed actions. Never guarded. |
| `get_graph` | — | The open canvas as a compact graph — nodes with whitelisted data (media as keys, never bytes), edges with ids. |
| `list_commands` | — | Every agent-visible command with its JSON-Schema params. |
| `describe_command` | `name` | One command's full descriptor. |
| `dispatch` | `name` `params?` | Runs a command — the same path the UI uses. Non-agent-visible commands are `FORBIDDEN`. |
| `describe_node_types` | `query?` | The node-type catalogue: cards, ports, connection rules. |
| `get_runs` | — | Active runs + the recent ring (up to 100 finished). |
| `cancel_run` | `runId` | Cancels one run (dispatches `run.cancel`). |
| `get_terminal` | `level?` `limit?` `pluginId?` | Recent log lines, filterable (`pluginId: "core"` = the kernel). |
| `get_action_log` | `limit?` | The action log — every dispatched command with source and outcome. |
| `undo` | — | Dispatches `canvas.undo` (needs an open canvas). |
| `docs_list` | — | Every indexed document (this handbook + enabled plugin docs), without bodies. |
| `docs_get` | `id` | One document's full markdown. |
| `docs_search` | `query` `limit?` | Scored search over the docs index. |

Reads (`get_*`, `docs_*`, `list_commands`, `describe_*`) touch nothing and leave no trace in the action log. Mutations (`dispatch`, `cancel_run`, `undo`) go through the command bus as `source: "agent"` — the Terminal's Actions chip marks them with a **⚡ badge** so you always see what an agent did.

## Recipes

A recipe is a saved sequence of commands (see `recipes.*` in the [command catalog](command-catalog.md)). Agents reach them through `dispatch`: `recipes.list`, `recipes.apply {id, params}`, `recipes.save {name, count}`, `recipes.delete {id}`. Placeholders: `"{{prompt}}"` fills from apply's params (a string that is exactly one placeholder keeps the value's type); `"{{$2.nodeId}}"` reads step 2's result — how a later step uses the node an earlier step created. The built-in `recipe.imageBatch {prompt, count}` adds N image generators, sets each prompt, and runs them.

`recipes.save` captures the **action log**, which stores summarized params: long strings are cut at 200 characters and secret-named keys are masked as `<secret>`. The save refuses any step carrying `<secret>` **or a truncation marker** — replaying either would write the mask or the cut-off text into real data. And a recipe replayed **by an agent** may only contain agent-visible steps: `recipes.apply` refuses anything else with `FORBIDDEN`, so a saved recipe cannot smuggle UI-only commands past the dispatch tool's gate (a replay you trigger yourself in the app has no such limit).

## Security

Plain words: **anyone on this computer who has the token can act as you inside the app** — including dispatching commands that read and write files. The app's capability file grants the webview wide file access, so the token is the single gate. What protects you:

- The server binds 127.0.0.1 only — nothing on your network can reach it.
- `/mcp` and `/rpc` reject calls without the token (HTTP 401); the token comparison is constant-time.
- Only `GET /health` is open, and it reveals just the app name, version and the `/mcp` path.
- The token rotates on every launch, lives only in Settings → Agent, and is never written to logs, events or disk.
- Requests carrying a browser `Origin` header from a foreign site are refused on every route, `/health` included — the host is matched exactly, never by prefix (DNS-rebinding protection); command-line clients send no Origin and are unaffected.
- A recipe replayed by an agent may only contain agent-visible steps (see Recipes above) — saved recipes are not a side door.
- `BCV_AGENT_DISABLE=1` (set before launching) turns the whole gateway off.

Treat the token like a password: paste it into agents you trust, nothing else.
