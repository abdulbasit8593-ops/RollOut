---
name: bcv-handbook-commands
description: How B-Roll Canvas commands are declared, named, invoked, answered and described to agents (CommandSpec, CommandInvocation, CommandResult, CommandDescriptor), the bus pipeline, the registration rules, the error codes and the direct writes that stay outside the bus by design; use when registering or dispatching a command or when an agent needs to call the app.
---

# Commands — the only door in

## Purpose

A **command** is a named function with a checked parameter shape that the kernel runs on someone's behalf. The *kernel* is the small core of the app (`src/kernel/`) that owns the rules; the canvas, the tabs and the plugins sit on top of it. Every change a person makes — from a button, a key, a menu or an external agent — is a command. There is no second way to change the app's state.

What we want from this: one place where every user action is named, validated, logged and undone the same way. A human and an *agent* (a program such as Claude Code that drives the app through the MCP gateway, see [agent-gateway.md](agent-gateway.md)) then have the same power and the same limits, and a bug report is a list of command names rather than a guess.

How we get it: the **command bus** (`src/kernel/commands/bus.ts`) keeps a registry of *specs* (a spec is the command's name, its description, its zod schemas and its flags). `dispatch(name, params)` looks the spec up, checks that the command may run right now, parses the parameters, runs the handler, checks the result, announces `command.dispatched` / `command.completed` / `command.failed` on the event hub and appends a row to the **action log** (a ring of the last 200 outcomes). A failure comes back as a value — `{ ok: false, error }` — never as a thrown exception across the bus.

The bus is DOM-free and store-free: it runs unchanged in Node (vitest) and in the webview. The few things it needs from the app — "is a canvas open?", "take an undo snapshot", "write a Terminal line", "emit an event" — are *injected* as hooks by `src/commands/hooks.ts` (`installBusHooks`), so the kernel never reads a store.

## `CommandSpec` (what you register)

| Field | Meaning |
| --- | --- |
| `name` | `namespace.verbObject` in camelCase — `canvas.ingestFiles`, `run.cancel` (`COMMAND_NAME_RE`; `assertCommandName` throws `BAD_COMMAND_NAME`). A plugin uses its manifest `namespace`. |
| `title` | short human title for the command palette |
| `description` | agent-facing: what it does and when to use it |
| `params` | a zod schema; every field `.describe()`d — agents read those strings; bad input → `BAD_PARAMS`. Must be JSON-Schema-representable (no `z.instanceof`, `z.custom`, un-annotated transforms) because `describeCommand` exports it. |
| `result` | optional zod schema for the value (same rule); a value that does not parse → `BAD_RESULT` |
| `undo` | `none` = never snapshots (queries, status patches) · `internal` = the handler snapshots itself (every core doorway that snapshots) · `boundary` = the bus takes one undo snapshot before the handler — only for a handler that does NOT snapshot itself. One user action = one snapshot. |
| `availableWhen` | `always` · `canvasOpen` · `projectOpen` — answered by injected probes, so the kernel never reads a store |
| `structural` | optional, `true` for a **structure command** — one that adds or removes cards or arrows on the open canvas. While the open canvas is *drawn from a plan* (its document carries `derivedFrom`, see below) the bus refuses it with `DERIVED_CANVAS`. Absent = false. |
| `agentVisible` | whether `commands.list` and the gateway expose it |

## Invocation and result (the wire shapes)

```json
{ "id": "cmd_…", "name": "canvas.undo", "params": {}, "source": "keyboard", "ts": 1756400000000, "ctx": { "nodeId": "…" } }
{ "id": "cmd_…", "ok": true,  "value": { … }, "durationMs": 3 }
{ "id": "cmd_…", "ok": false, "error": { "code": "BAD_PARAMS", "message": "…", "detail": "…" }, "durationMs": 3 }
```

`source` ∈ `ui | keyboard | agent | plugin | system` (`COMMAND_SOURCES`); `pluginId` is set when a plugin dispatches; `ctx` carries correlation ids (a handler that re-dispatches puts its own id in `ctx.commandId`). **A result is either `ok: true` with an optional `value` or `ok: false` with an `error`** — the type is a discriminated union and `CommandResultSchema` is strict, so `{ ok: true, error }` does not parse. Command failures are values, never throws across the bus.

## Describing commands to humans and agents

`describeCommand(spec)` projects a spec to a `CommandDescriptor` — the same fields plus `paramsSchema` / `resultSchema` as JSON Schema (`z.toJSONSchema`; params in **input** mode, so a field with a `.default()` is optional for the caller). The palette, `commands.list` and the MCP `describe_command` tool all serve this projection.

## The bus

```text
dispatch(name, params, { source })            ← ui | keyboard | agent | plugin | system
   │ lookup            unknown → UNKNOWN_COMMAND ("Did you mean: canvas.undo, canvas.redo, …?" — the three closest names)
   │ availableWhen     canvasOpen / projectOpen answered by INJECTED probes (the kernel never reads a store)
   │ structural        on a canvas drawn from a plan (the injected isDerivedCanvasOpen probe) → DERIVED_CANVAS
   │ zod parse         BAD_PARAMS with the pretty-printed issues (z.prettifyError) in `detail`
   │ undo:"boundary"   → hooks.snapshot()
   │ handler(params, ctx)   ctx = { commandId, source, pluginId?, ctx: EventCtx, dispatch, emit, log }
   │ result schema     BAD_RESULT when a declared result does not parse
   │ events            command.dispatched / completed / failed on the hub (a throwing hook is contained)
   └ action log        ring of 200 — every outcome, success or failure, params summarized
→ CommandResult  { ok: true, value?, durationMs } | { ok: false, error: KernelErrorLike, durationMs }   (never throws)
```

The handler's *synchronous window* is tracked: `getActiveCommand()` names the command running right now, and `noteSnapshot()` (called by `canvasStore.snapshot()`) counts the snapshots it takes. The action-log row records `snapshotted: true` only when at least one was taken — that is what the Terminal's Actions chip reads to offer Undo. In dev, a `boundary` handler that snapshots itself gets one warning (the double-snapshot guard, I5).

**Registering.** From an app-side file (`src/commands/defs/<namespace>.ts`, collected by `src/commands/registerCore.ts`), never from `src/kernel/`; `reg(bus, spec, handler)` in `src/commands/define.ts` infers the typed params from the zod schema:

```ts
reg(bus, {
  name: "canvas.addTextNote", title: "Add text",
  description: "Place a text label (Excalidraw-style handwriting) on the canvas; it attaches to nothing. The label opens for typing at once; an empty one deletes itself when the typing ends.",
  params: z.object({ pos: PointSchema.optional().describe("flow position; default: the screen centre") }),
  result: z.object({ nodeId: z.string().describe("the new node id") }),
  undo: "internal", availableWhen: "canvasOpen", agentVisible: true,
}, ({ pos }) => {
  const nodeId = canvasStore.getState().addTextNode(pos ?? centerFlow());
  useApp.getState().setFocusPrompt(nodeId); // the label's live body takes the focus, so typing starts at once
  return { nodeId };
});
```

Rules: resolve ids first and throw `KernelError("NOT_FOUND", …)` for unknown ones; `undo:"internal"` when the body snapshots, `"none"` when it never does, `"boundary"` only for a handler that does not snapshot itself; `agentVisible:false` for anything that opens a native picker; `await` a lazily-initialised store before reading it. UI files call `run(name, params)` (`src/commands/ui.ts`) — dispatch plus a toast on failure — or `dispatch` directly when they need the value; `commandTitle(name)` and `hasCommand(name)` let core offer a plugin's command without importing it. `tests/commandGate.test.ts` fails if a `.tsx` file outside `src/commands/` calls a doorway function. A plugin registers its commands inside `activate(ctx)` through `ctx.commands.register` (see [plugins.md](plugins.md)); they leave with the plugin.

**Structure commands and a canvas drawn from a plan.** A canvas can be *drawn from a plan*: the plan builder writes the whole canvas (`upsertDerivedCanvas` in `src/state/controller.ts`) and its document carries `derivedFrom { planId, section?, builtAt }`. On such a canvas the person changes the PLAN and the app redraws the canvas, so every command that would add or remove a card or an arrow is refused. Such a command declares `structural: true`; the bus asks the injected `isDerivedCanvasOpen` hook right after the availability check and answers

```json
{ "ok": false, "error": { "code": "DERIVED_CANVAS", "message": "This canvas is drawn from the plan. Change the plan.", "detail": "Change the plan (plan.patch or the Storyboard); the app redraws this canvas." } }
```

before the parameters are parsed and before the handler runs, so a refused command takes no undo snapshot. Moving, selecting, renaming and every data edit (a prompt, a grade, a trim) are not structural and stay free. The canvas store backstops the rule: outside the builder's door `withDerivedWrite`, a write that changes the set of card ids or arrow ids throws the same error and writes nothing. The 33 structural commands: `canvas.ingestFiles`, `canvas.importViaPicker`, `canvas.addGenerator`, `canvas.addTextNote`, `canvas.deleteSelection`, `canvas.deleteNodes`, `canvas.duplicateSelection`, `canvas.connect`, `canvas.deleteEdge`, `canvas.pasteGraph`, `gen.run`, `gen.rerun`, `gen.newGeneratorFrom`, `gen.addReferenceUploads`, `gen.setFrameUpload`, `gen.assignFrame`, `gen.assignFrameFromSpec`, `gen.spawnFrameGenerators`, `gen.spawnIngredientGenerators`, `gen.deleteUnpicked`, `media.screenshot`, and the plugins' `library.addItemToCanvas`, `library.screenshotToCanvas`, `library.assignItemFrame`, `py.addNode`, `py.extractAudio`, `py.transcribeVideos`, `py.insertAudioNode`, `py.transcribe`, `seq.create`, `seq.new`, `prompts.sendImageToCanvas`, `flow.downloadMedia`. A new command that adds or removes cards or arrows declares `structural: true` too.

**Dispatching from a handler.** `ctx.dispatch(childName, params)` runs a child command with `ctx.commandId` = the parent id (correlation). `ctx.emit(name, payload)` stamps this command's ids on the event and goes through the real hub; `ctx.log(level, text, detail?)` writes a correlated Terminal line under the command's name as its tag.

## Direct writes that stay outside the bus (I12 scope)

Everything a user *decides* is a command. What stays a direct store write is bookkeeping, per-frame motion or pure view state: a run's outcome through the one terminal writer (`settleNodeRun` / `settleNodeRuns` — a dropped file's probe filling in its card is one), every background patch through `queueNodePatch` (`src/state/patchQueue.ts`: one store commit per frame, captured for one canvas), status / progress `updateNodeData`, layout `mutate({ snapshot: false })`, `onNodesChange` / `onEdgesChange` / `setViewport` per pointer move, selection-only mutates, drag-start snapshots, the node shell's measured auto height (a background patch), the generation jobs' own writes, pure UI state (`setRenamingNode`, `setFullscreen`, `setPromptAppend`, `setLibOpen`, `setSpaceHeld`, `openCtxMenu`, the dock's `setSidebarW`), and the one `setView("canvas")` inside the `enterProject` doorway (`controller.ts`). A key binding of the key router (`src/shortcuts/router.ts`, `src/kernel/registry/surfaces.ts`) answers either `{ command, params }` — dispatched with `source: "keyboard"` — or `{ local, run }`, which is this same view-state class and nothing else (the rename bar, closing a view panel, the paste chooser, the Space hold, video transport); every key that changes the document is a command. The prompt picker opens through `prompts.openPicker`; the engine switches through `engine.setMode` (behind the credit-spend confirm — the engine chip is read-only).

## Error codes

| Where | Codes |
| --- | --- |
| the bus | `UNKNOWN_COMMAND`, `NOT_AVAILABLE`, `DERIVED_CANVAS` (a structural command on a canvas drawn from a plan), `BAD_PARAMS`, `BAD_RESULT`, `COMMAND_EXISTS`, `BAD_COMMAND_NAME` |
| core handlers | `NOT_FOUND`, `REJECTED` (connect, engine, plugins), `NOT_A_GENERATOR`, `NOT_A_RESULT`, `EMPTY_CLIPBOARD`, `SINGLE_CANVAS`, `CATEGORY_DISABLED`, `NO_CANVAS_VIEW`, `NO_SELECTION`, `EMPTY_DOC`, `WRONG_PROJECT`, `PROJECT_OPEN`, `UNSUPPORTED_NODE`, `EXISTS` (docs), `NOTHING_TO_SAVE` / `MISSING_PARAM` / `FORBIDDEN` (recipes) |
| plugin commands | `UNSUPPORTED_ITEM`, `NOT_READY` (the Library, the provider's media commands, the screenshot) |
| the run registry (any command that starts a run on a card) | `BUSY` — the card already has an active run (`run.cancel {nodeId}` or wait) |
| anything thrown without a code | `INTERNAL` (`toKernelError`, see [errors.md](errors.md)) |

The Terminal shows the caller-mistake codes (`SOFT_CODES` in the Terminal store) as `warn` and everything else as `error`.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| Failures are values (`{ ok: false, error }`), never throws across the bus | every caller — a button, an agent, the gateway — handles one shape; a throw would skip the log and the `command.failed` event | try/catch at every call site |
| The kernel never reads a store: availability, snapshot, context, log and emit are injected hooks | the bus runs unchanged in Node tests and in the webview; slices stay replaceable | importing `canvasStore` from the kernel |
| One user action = one snapshot: a handler that snapshots registers `internal`; `boundary` only for one that does not | Ctrl+Z steps match what the user did (I5); the guard warns on a double snapshot | letting the bus always snapshot (a second snapshot on every handler that already does) |
| `availableWhen: "canvasOpen"` means a project AND a canvas | the project gate can sit over a store that still holds a canvas (C3) | trusting `canvasStore.id` alone |
| A structure command declares `structural: true`, and the bus refuses it on a canvas drawn from a plan (`DERIVED_CANVAS`) right after the availability check — before the params parse and the handler | the plan is the record: an agent never wires a production canvas by hand (FR-CMP-02); one flag on the spec covers the button, the key, the palette and the agent alike, and a refused command takes no empty undo step | a check inside each handler (33 places to forget); hiding the commands from `commands.list` (an agent would not learn why) |
| Params and result schemas are JSON-Schema-representable | `describeCommand` exports them to the palette, `commands.list` and the MCP `describe_command` tool | `z.instanceof` / `z.custom` |
| Params are exported in JSON-Schema input mode | a field with a `.default()` is optional for the caller | output mode (it lists defaulted fields as required) |
| Every params field carries a `.describe()` string | agents read those strings before they call | undocumented fields |
| `UNKNOWN_COMMAND` names the three closest registered names | an agent's typo is answered with a fix | a bare "not found" |
| The action log is a kernel ring of 200 bounded rows (strings cut to 200 chars, arrays to 5 items, depth 3, secret keys masked) | audit data must not live only in the Terminal (C17); a raw prompt in the log would be a copy | logging full params |
| The action log records whether a command really snapshotted | the Actions chip offers Undo only for rows that took a snapshot | offering Undo on every row |
| `agentVisible: false` for anything that opens a native picker | an agent has no screen to pick in; the same work has a path-taking twin (`canvas.ingestFiles`) | exposing pickers and letting them hang |
| Destructive commands (`workspace.deleteCanvas`, `project.delete`) keep a required parameter | the palette never runs them from a bare Enter | a confirm dialog only |
| UI files call `run()` and never a doorway function (`tests/commandGate.test.ts` greps) | I12: the bus is the only door | trusting review |
| Registration lives in `src/commands/defs/<namespace>.ts` (core) or a plugin's `activate()` | the kernel registers nothing itself; disabling a plugin removes its commands | registering at module evaluation in plugins (disabling did not disable) |
| A child dispatch carries the parent's `commandId` | a run, its command and its card can be joined from any side | flat, uncorrelated dispatches |
| Pure view state (the rename box, the fullscreen flag, held Space, the context menu, the dock width) writes the store directly | it has no agent meaning and no undo meaning; every state an agent could want is behind a command | a command per view flag |
| Per-pointer-move writes (`onNodesChange`, `setViewport`) stay direct; the gesture's END is the command | a command per frame would flood the log and the undo stack (I19) | dispatching per frame |
| `engine.setMode` is the only way to switch engines; the engine chip is read-only | a money path needs the credit-spend confirm | a toggle in the chip |
| Core offers a plugin's command by `commandTitle()` / `hasCommand()` only | I15: nothing provider-specific in core; a missing plugin hides the button | importing the plugin's command def |
| The Terminal levels a failure by its code (`SOFT_CODES` → warn) | a caller's mistake must not read like a crash | every failure at error level |

## Where to look next

The full list of commands with parameters: [command-catalog.md](command-catalog.md). The queries agents call first: `graph.get` (the compact canvas), `workspace.list`, `system.status`, `system.snapshot`, `commands.list`, `nodes.describe`. How an agent reaches the bus: [agent-gateway.md](agent-gateway.md). The event side of every dispatch: [events.md](events.md).
