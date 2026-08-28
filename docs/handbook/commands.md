---
name: bcv-handbook-commands
description: How B-Roll Canvas commands are declared, named, invoked and answered (CommandSpec, CommandInvocation, CommandResult); use when registering or dispatching a command or when an agent needs to call the app.
---

# Commands — the only door in

A **command** is a named, schema-checked function the kernel runs on someone's behalf. Humans reach commands through buttons and keys; agents reach the same commands through the gateway. Nothing else may mutate the app once the bus exists (Phase 2).

## `CommandSpec` (what you register)

| Field | Meaning |
| --- | --- |
| `name` | `namespace.verbObject` in camelCase — `canvas.ingestFiles`, `run.cancel`. `assertCommandName` rejects anything else. |
| `title` | short human title for the command palette |
| `description` | agent-facing: what it does and when to use it |
| `params` | a zod schema; every field `.describe()`d — agents read those strings; bad input → `BAD_PARAMS` |
| `result` | optional zod schema for the value |
| `undo` | `none` = never snapshots (queries, status patches) · `boundary` = the bus takes one undo snapshot before the handler (new handlers only) · `internal` = the handler snapshots itself (every doorway that exists today) — one user action = one snapshot |
| `availableWhen` | `always` · `canvasOpen` · `projectOpen` — checked by injected probes, so the kernel never reads a store |
| `agentVisible` | whether `commands.list` / the gateway expose it |

## Invocation and result (the wire shapes)

```json
{ "id": "cmd_…", "name": "canvas.undo", "params": {}, "source": "keyboard", "ts": 1756400000000 }
{ "id": "cmd_…", "ok": false, "error": { "code": "BAD_PARAMS", "message": "…", "detail": "…" }, "durationMs": 3 }
```

`source` ∈ `ui | keyboard | agent | plugin | system`; `pluginId` is set when a plugin dispatches. **Command failures are values** (`{ ok: false, error }`), never throws across the bus. Both envelopes have zod schemas (`CommandInvocationSchema`, `CommandResultSchema`) because Phase 10 sends them across a process boundary.
