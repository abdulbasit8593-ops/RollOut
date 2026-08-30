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

`describeCommand(spec)` projects a spec to a `CommandDescriptor` — the same fields plus `paramsSchema`/`resultSchema` as JSON Schema (`z.toJSONSchema`; params in **input** mode, so a field with a `.default()` is optional for the caller). The palette, `commands.list` (Phase 2) and the MCP `describe_command` tool (Phase 10) all serve this projection.

## The bus (Phase 2)

```text
dispatch(name, params, { source })            ← ui | keyboard | agent | plugin | system
   │ lookup            unknown → UNKNOWN_COMMAND ("Did you mean: canvas.undo, canvas.redo, …?")
   │ availableWhen     canvasOpen / projectOpen answered by INJECTED probes (the kernel never reads a store)
   │ zod parse         BAD_PARAMS with the flattened issues in `detail`
   │ undo:"boundary"   → hooks.snapshot() (brand-new handlers only)
   │ handler(params, ctx)   ctx = { commandId, source, pluginId?, ctx: EventCtx, dispatch, emit, log }
   │ result schema     BAD_RESULT when a declared result does not parse
   │ events            command.dispatched / completed / failed (stubbed to the Terminal until Phase 3)
   └ action log        ring of 200 — every outcome, success or failure
→ CommandResult  { ok: true, value?, durationMs } | { ok: false, error: KernelErrorLike, durationMs }   (never throws)
```

**Registering.** From an app-side file (`src/commands/defs/<namespace>.ts`), never from `src/kernel/`:

```ts
reg(bus, {
  name: "canvas.addTextNote", title: "Add text note",
  description: "Add a sticky note; connect it to any node to attach information.",
  params: z.object({ pos: PointSchema.optional().describe("flow position; default: the screen centre") }),
  result: z.object({ nodeId: z.string().describe("the new node id") }),
  undo: "internal", availableWhen: "canvasOpen", agentVisible: true,
}, ({ pos }) => ({ nodeId: canvasStore.getState().addTextNode(pos ?? centerFlow()) }));
```

Rules: resolve ids first and throw `KernelError("NOT_FOUND", …)` for unknown ones; `undo:"internal"` when the body snapshots, `"none"` when it never does, `"boundary"` only for a brand-new handler that does not snapshot itself (the guard warns in dev if it does); `agentVisible:false` for anything that opens a native picker; `await` a lazily-initialised store before reading it. UI files call `run(name, params)` (`src/commands/ui.ts`) — dispatch plus a toast on failure — or `dispatch` directly when they need the value. `tests/commandGate.test.ts` fails if a `.tsx` file calls a doorway function.

**Dispatching from a handler.** `ctx.dispatch(childName, params)` runs a child command with `ctx.commandId` = the parent id (correlation). `ctx.emit(name, payload)` stamps this command's ids on the event and goes through the real hub (Phase 3); `ctx.log(level, text, detail?)` writes a correlated Terminal line.

**I12 scope — what stays direct by design.** `hydrateAsset`, status/progress `updateNodeData`, layout `mutate({ snapshot: false })`, `onNodesChange` / `onEdgesChange` / `setViewport` per pointer move, selection-only mutates, drag-start snapshots, the `openMediaEditor` stamp, TextNode's per-keystroke patch, the generation jobs' own writes, pure UI state (`setRenamingNode`, `setFullscreen`, `setPromptAppend`, `setLibOpen`, `setSpaceHeld`, `openCtxMenu`), and the one `setView("canvas")` inside the `enterProject` doorway (`controller.ts`). Gone in Phase 7: `openPromptPicker` (now `prompts.openPicker`) and the EngineChip's `setEngineMode` toggle (now `engine.setMode`, behind the credit-spend confirm; the chip is read-only). Everything a user *decides* is a command.

**Error codes the core uses.** `UNKNOWN_COMMAND`, `NOT_AVAILABLE`, `BAD_PARAMS`, `BAD_RESULT`, `COMMAND_EXISTS`, `BAD_COMMAND_NAME` (the bus); `NOT_FOUND`, `NOT_A_GENERATOR`, `REJECTED` (connect), `EMPTY_CLIPBOARD`, `SINGLE_CANVAS`, `CATEGORY_DISABLED`, `NO_CANVAS_VIEW`, `UNSUPPORTED_ITEM`, `UNSUPPORTED_NODE`, `NOT_READY`, `EMPTY_DOC`, `WRONG_PROJECT`, `NO_SELECTION`, `PROJECT_OPEN` (handlers). Handler throws without a code become `INTERNAL`.

The full list of commands with parameters: [command-catalog.md](command-catalog.md). The queries agents call first: `graph.get` (the compact canvas), `workspace.list`, `system.status`, `commands.list`.
