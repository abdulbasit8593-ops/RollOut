---
name: bcv-handbook-commands
description: How B-Roll Canvas commands are declared, named, invoked, answered and described to agents (CommandSpec, CommandInvocation, CommandResult, CommandDescriptor); use when registering or dispatching a command or when an agent needs to call the app.
---

# Commands — the only door in

A **command** is a named, schema-checked function the kernel runs on someone's behalf. Humans reach commands through buttons and keys; agents reach the same commands through the gateway. Nothing else may mutate the app once the bus exists (Phase 2).

## `CommandSpec` (what you register)

| Field | Meaning |
| --- | --- |
| `name` | `namespace.verbObject` in camelCase — `canvas.ingestFiles`, `run.cancel` (`COMMAND_NAME_RE`; `assertCommandName` throws `BAD_COMMAND_NAME`). Plugins use their manifest `namespace`. |
| `title` | short human title for the command palette |
| `description` | agent-facing: what it does and when to use it |
| `params` | a zod schema; every field `.describe()`d — agents read those strings; bad input → `BAD_PARAMS`. Must be JSON-Schema-representable (no `z.instanceof`, `z.custom`, un-annotated transforms) because `describeCommand` exports it. |
| `result` | optional zod schema for the value (same rule) |
| `undo` | `none` = never snapshots (queries, status patches) · `boundary` = the bus takes one undo snapshot before the handler (new handlers only) · `internal` = the handler snapshots itself (every doorway that exists today) — one user action = one snapshot |
| `availableWhen` | `always` · `canvasOpen` · `projectOpen` — checked by injected probes, so the kernel never reads a store |
| `agentVisible` | whether `commands.list` / the gateway expose it |

## Invocation and result (the wire shapes)

```json
{ "id": "cmd_…", "name": "canvas.undo", "params": {}, "source": "keyboard", "ts": 1756400000000, "ctx": { "nodeId": "…" } }
{ "id": "cmd_…", "ok": true,  "value": { … }, "durationMs": 3 }
{ "id": "cmd_…", "ok": false, "error": { "code": "BAD_PARAMS", "message": "…", "detail": "…" }, "durationMs": 3 }
```

`source` ∈ `ui | keyboard | agent | plugin | system`; `pluginId` is set when a plugin dispatches; `ctx` carries correlation ids (a handler that re-dispatches puts its own id in `ctx.commandId`). **A result is either `ok: true` with an optional `value` or `ok: false` with an `error`** — the type is a discriminated union and `CommandResultSchema` is strict, so `{ ok: true, error }` does not parse. Command failures are values, never throws across the bus.

## Describing commands to humans and agents

`describeCommand(spec)` projects a spec to a `CommandDescriptor` — the same fields plus `paramsSchema`/`resultSchema` as JSON Schema (`z.toJSONSchema`). The palette, `commands.list` (Phase 2) and the MCP `describe_command` tool (Phase 10) all serve this projection.
