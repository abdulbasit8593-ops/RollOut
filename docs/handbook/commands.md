---
name: bcv-handbook-commands
description: How B-Roll Canvas commands are declared, named, invoked, answered and described to agents (CommandSpec, CommandInvocation, CommandResult, CommandDescriptor), the bus pipeline, the spend gate for paid commands (risk, price, approvals), the registration rules, the error codes and the direct writes that stay outside the bus by design; use when registering or dispatching a command, when a command costs credits, or when an agent needs to call the app.
---

# Commands — the only door in

## Purpose

A **command** is a named function with a checked parameter shape that the kernel runs on someone's behalf. The *kernel* is the small core of the app (`src/kernel/`) that owns the rules; the canvas, the tabs and the plugins sit on top of it. Every change a person makes — from a button, a key, a menu or an external agent — is a command. There is no second way to change the app's state.

What we want from this: one place where every user action is named, validated, logged and undone the same way. A human and an *agent* (a program such as Claude Code that drives the app through the MCP gateway, see [agent-gateway.md](agent-gateway.md)) then have the same power and the same limits, and a bug report is a list of command names rather than a guess.

How we get it: the **command bus** (`src/kernel/commands/bus.ts`) keeps a registry of *specs* (a spec is the command's name, its description, its zod schemas and its flags). `dispatch(name, params)` looks the spec up, checks that the command may run right now, parses the parameters, runs the handler, checks the result, announces `command.dispatched` / `command.completed` / `command.failed` on the event hub and appends a row to the **action log** (a ring of the last 200 outcomes) — except for a command labelled `risk: "read"`, which leaves no audit line. A failure comes back as a value — `{ ok: false, error }` — never as a thrown exception across the bus.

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
| `risk` | the label of what the command may do to the world (`COMMAND_RISKS`) — every registered command declares one (`tests/commandRisk.test.ts` fails on a missing one; the agent door counts a missing one as `change`, for its roles and its project rule): `read` (only looks), `change` (changes the app's own state), `spend` (may cost credits at a provider), `outward` (sends something out of the app for free). The bus acts on two: `spend` — the **spend gate** (below) runs it only inside an amount a person approved — and `read` — the command leaves **no audit line**: no action-log row, so no durable-history row and no Terminal "cmd" line (a FAILED read still emits `command.failed`, so the Terminal still warns). A command labelled `read` must change nothing; registration refuses (`BAD_COMMAND`) one that declares an `undo` other than `none` or is `structural`. The reads, the `outward` and the `spend` commands are listed in the [command catalog](command-catalog.md); everything else is `change`. The descriptor carries the label, so `commands.list` tells an agent which commands spend and which only look. |
| `price` | a `spend` command's price for these params, `price(params, { projectId?, canvasId?, source })` → `PriceQuote { amount: number \| null, unit: "credits", items, simulated?, planId? }`, asked BEFORE the handler runs. `amount: null` (or no `price`, or a null quote) = the price is not known: only a person can run it. A throw fails the command and the handler never runs. |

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
   │ risk:"spend"      the spend gate: price → hold an approved amount / the paid parent's cover / a person's yes;
   │                   NEEDS_APPROVAL or REJECTED otherwise (the handler never runs)
   │ undo:"boundary"   → hooks.snapshot()
   │ handler(params, ctx)   ctx = { commandId, source, pluginId?, ctx: EventCtx, dispatch, emit, log }
   │ result schema     BAD_RESULT when a declared result does not parse
   │ events            command.dispatched / completed / failed on the hub (a throwing hook is contained)
   └ action log        ring of 200 — every outcome, success or failure, params summarized; a risk:"read" command
                       writes none (its failure still emits command.failed)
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
  undo: "internal", availableWhen: "canvasOpen", agentVisible: true, risk: "change",
}, ({ pos }) => {
  const nodeId = canvasStore.getState().addTextNode(pos ?? centerFlow());
  useApp.getState().setFocusPrompt(nodeId); // the label's live body takes the focus, so typing starts at once
  return { nodeId };
});
```

Rules: declare a `risk`; resolve ids first and throw `KernelError("NOT_FOUND", …)` for unknown ones (a fourth argument `{ next?, meaning?, charged? }` gives an agent its next step — see [errors.md](errors.md)); `undo:"internal"` when the body snapshots, `"none"` when it never does, `"boundary"` only for a handler that does not snapshot itself; `agentVisible:false` for anything that opens a native picker; `await` a lazily-initialised store before reading it. UI files call `run(name, params)` (`src/commands/ui.ts`) — dispatch plus a toast on failure — or `dispatch` directly when they need the value; `commandTitle(name)` and `hasCommand(name)` let core offer a plugin's command without importing it. `tests/commandGate.test.ts` fails if a `.tsx` file outside `src/commands/` calls a doorway function. A plugin registers its commands inside `activate(ctx)` through `ctx.commands.register` (see [plugins.md](plugins.md)); they leave with the plugin.

**Structure commands and a canvas drawn from a plan.** A canvas can be *drawn from a plan*: the plan builder writes the whole canvas (`upsertDerivedCanvas` in `src/state/controller.ts`) and its document carries `derivedFrom { planId, section?, builtAt }`. On such a canvas the person changes the PLAN and the app redraws the canvas, so every command that would add or remove a card or an arrow is refused. Such a command declares `structural: true`; the bus asks the injected `isDerivedCanvasOpen` hook right after the availability check and answers

```json
{ "ok": false, "error": { "code": "DERIVED_CANVAS", "message": "This canvas is drawn from the plan. Change the plan.", "detail": "Change the plan (plan.patch or the Storyboard); the app redraws this canvas." } }
```

before the parameters are parsed and before the handler runs, so a refused command takes no undo snapshot. Moving, selecting, renaming and every data edit (a prompt, a grade, a trim) are not structural and stay free. The canvas store backstops the rule: outside the builder's door `withDerivedWrite`, a write that changes the set of card ids or arrow ids throws the same error and writes nothing. The 33 structural commands: `canvas.ingestFiles`, `canvas.importViaPicker`, `canvas.addGenerator`, `canvas.addTextNote`, `canvas.deleteSelection`, `canvas.deleteNodes`, `canvas.duplicateSelection`, `canvas.connect`, `canvas.deleteEdge`, `canvas.pasteGraph`, `gen.run`, `gen.rerun`, `gen.newGeneratorFrom`, `gen.addReferenceUploads`, `gen.setFrameUpload`, `gen.assignFrame`, `gen.assignFrameFromSpec`, `gen.spawnFrameGenerators`, `gen.spawnIngredientGenerators`, `gen.deleteUnpicked`, `media.screenshot`, and the plugins' `library.addItemToCanvas`, `library.screenshotToCanvas`, `library.assignItemFrame`, `py.addNode`, `py.extractAudio`, `py.transcribeVideos`, `py.insertAudioNode`, `py.transcribe`, `seq.create`, `seq.new`, `prompts.sendImageToCanvas`, `flow.downloadMedia`. A new command that adds or removes cards or arrows declares `structural: true` too.

**Dispatching from a handler.** `ctx.dispatch(childName, params)` runs a child command with `ctx.commandId` = the parent id (correlation). `ctx.emit(name, payload)` stamps this command's ids on the event and goes through the real hub; `ctx.log(level, text, detail?)` writes a correlated Terminal line under the command's name as its tag.

## The spend gate (paid commands)

A **paid command** is one labelled `risk: "spend"` — today `gen.run`, `gen.rerun`, the provider's `flow.downloadMedia` and the plan's `plan.generate` and `plan.repair` (priced per slot, summed with the plan's id, so the plan's own approvals pay first). It costs money in one of two **units** (`PRICE_UNITS`): `credits` (a provider's own credits — the default) or `usd` (US dollars); a quote names its unit and so does every approval. The rule (FR-PAY-03): **no paid request goes out without an amount a person approved, shown as a sum before the yes.** The bus enforces it in one step, after the params parse and before the handler (`src/kernel/spend/gate.ts`; the amounts live in the **spend book**, `src/kernel/spend/spendBook.ts`, one per bus — `bus.spend`, also `kernel.spend`):

1. **Price.** The bus asks the spec's `price(params, ctx)` for a **quote** (`PriceQuote`): an `amount` in its `unit` (credits or usd), or `null` when the price is not known, and `items` — what is bought, in words. The price context (`PriceCtx`) carries the project, the canvas, the source and, for an agent, its `agent` (session and role) — the same caller the handler gets — so a price may refuse before anything is held (a slot another agent claimed, another brand's account).
2. **Free.** An amount of 0 runs as usual (the placeholder engine, a free image model, a download with no paid upscale).
3. **Covered by its parent.** A paid command dispatched by a paid command's own handler (`gen.rerun` dispatching `gen.run`) draws on its parent's approval — never asked or held twice.
4. **Held from an approval.** A number is **held** (reserved) from the approvals in scope **of the quote's unit** (a usd quote never draws on credits, and the other way round): the plan's own first (`quote.planId`), then the project-wide ones. Held → the handler runs; when it finishes the hold is **settled** (used), when it fails it is **released** (free again).
5. **Asked at the click.** Nothing covers it (or the price is not known): a person — `source` `ui` or `keyboard` — gets the **"Approve spending"** popup (`confirmSpend` hook, `confirmDialog`): "*items*. *N* credits?" (or "*items*. *0.30* USD?" for a dollar price — the popup always names the unit) or "*items*. The price is not known." Approve → an approval of exactly that amount, held for exactly that run (a price that moved while the popup was open is refused, never assumed). Cancel → `REJECTED` "Not approved.". **Anyone else** (an agent, a plugin, the system) → `NEEDS_APPROVAL`: "This costs *N* credits (*items*). A person must approve an amount first." or "The price of this is not known (*items*). Only a person can run it.", with the quote as JSON in `detail`.

Every move of the book announces `spend.changed { projectId }`. The person's side is three core commands: `spend.approve { amount, unit?, planId?, note? }` (a budget for the open project, or one plan of it, in credits by default or `usd`), `spend.list { planId?, unit? }` (approvals with what is used, held and remaining — the totals in one unit, credits by default — agents read it), `spend.revoke { approvalId }`. Approving and revoking are person-only: `agentVisible: false` **and** the handler refuses any `source` but `ui` / `keyboard` (`REJECTED`, "Only a person can approve spending in the app."). Approvals live in memory for the session. A hold settles when the paid command returns, so *used* in `spend.list` means held at that moment, not what the provider billed. A plugin labels its own paid command the same way (`risk: "spend"` + `price` on the spec it registers).

### The ledger (FR-PAY-05)

The book's approvals last the session, but its **ledger** (`src/kernel/spend/ledger.ts`) does not: every move is a line added to the `ledger` store of the `broll-kernel` database (v6, key `seq`), and a line is never changed or removed. The kinds (`LEDGER_KINDS`): `approve`, `revoke`, `hold`, `settle`, `release` (the book's moves, with the amount, unit, approval and hold ids) and `intent`, `sent`, `outcome` (a paid request — below). The book writes its lines in the background (one queue, a failed write is logged and never blocks a command). `spend.ledger { planId?, allProjects?, offset?, limit? }` reads it newest first, as a page. An agent reads only the open project's lines (none open = an empty page; `allProjects` is `REJECTED` for it), because an intent line holds the whole request — prompts, references, the plan; a person sees every project's lines when none is open, or with `allProjects`.

**Request numbers (FR-PAY-04).** A paid request that carries a request number (`GenRequest.requestKey`) is written in the ledger BEFORE it leaves: the kit's loop (`runProviderJob` / `runProviderBatch`) awaits an `intent` line (the number, the provider, the model, the quote's share, the project, the plan and the whole request — references as handles), then calls the provider; a `sent` line carries the provider's job id, and an `outcome` line (`done`, `failed`, `cancelled`, `unknown`) says how it ended. A ledger that cannot be written refuses the send: `NOT_AVAILABLE` "The ledger could not be written; nothing was sent." An ending the app cannot be sure of (the app closed, the wait timed out, the connection broke after the send) writes no outcome: the request stays **unfinished**.

**After a restart nothing is sent by itself.** `spend.unfinished` lists the unfinished requests (every project's; `can` says what the provider can do; a request this session is still running is not one); the Activity tab shows them with an **Ask the provider** button = `spend.resolve { requestKey }` (person-only, `risk: "spend"` at price 0). It asks the provider about the number (`lookup`): a job it has is followed to its end with no new send, one it never got is marked failed and nothing is sent again; a provider that answers the same job for the same number (`dedupesRequestKey`) gets the SAME request again with the SAME number; any other provider cannot tell: nothing is sent, and the Activity tab offers **I checked — close it** instead (the person looks in the provider, then the same command records `unknown`). A result that comes back is handed to the request's **resume handler** (`registerRequestResume(prefix, fn)` in gen-kit — a plan's takes, by the number's prefix).

**Reconcile.** `spend.reconcile { providerId }` compares the provider's balance with what the ledger says was paid it since the last reading — only when the provider can tell its balance AND the kernel setting `kernel.soleAccounts` (a comma list of provider ids, default empty) lists it: an account another app or a person also spends from makes a difference mean nothing, so the answer is `cannotCompare`. The first reading of a session is the starting point.

## Direct writes that stay outside the bus (I12 scope)

Everything a user *decides* is a command. What stays a direct store write is bookkeeping, per-frame motion or pure view state: a run's outcome through the one terminal writer (`settleNodeRun` / `settleNodeRuns` — a dropped file's probe filling in its card is one), every background patch through `queueNodePatch` (`src/state/patchQueue.ts`: one store commit per frame, captured for one canvas), status / progress `updateNodeData`, layout `mutate({ snapshot: false })`, `onNodesChange` / `onEdgesChange` / `setViewport` per pointer move, selection-only mutates, drag-start snapshots, the node shell's measured auto height (a background patch), the generation jobs' own writes, pure UI state (`setRenamingNode`, `setFullscreen`, `setPromptAppend`, `setLibOpen`, `setSpaceHeld`, `openCtxMenu`, the dock's `setSidebarW`), and the one `setView("canvas")` inside the `enterProject` doorway (`controller.ts`). A key binding of the key router (`src/shortcuts/router.ts`, `src/kernel/registry/surfaces.ts`) answers either `{ command, params }` — dispatched with `source: "keyboard"` — or `{ local, run }`, which is this same view-state class and nothing else (the rename bar, closing a view panel, the paste chooser, the Space hold, video transport); every key that changes the document is a command. The prompt picker opens through `prompts.openPicker`; the engine switches through `engine.setMode` (behind the credit-spend confirm — the engine chip is read-only).

## Error codes

| Where | Codes |
| --- | --- |
| the bus | `UNKNOWN_COMMAND`, `NOT_AVAILABLE`, `DERIVED_CANVAS` (a structural command on a canvas drawn from a plan), `BAD_PARAMS`, `BAD_RESULT`, `COMMAND_EXISTS`, `BAD_COMMAND_NAME`, `BAD_COMMAND` (at registration: a `risk: "read"` spec that declares an undo or is structural) |
| the spend gate (a `risk: "spend"` command) | `NEEDS_APPROVAL` (no approval covers it and no person can be asked — the quote is the detail), `REJECTED` ("Not approved." / "The price changed while the approval was open."), or whatever its `price` threw (`NOT_FOUND` for an unknown card) |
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
| Commands carry a `risk` label (`read` / `change` / `spend` / `outward`); the bus acts on `spend` (the gate) and `read` (no audit line) | money is the one risk that needs a gate (FR-PAY-03, O-14: an agent could spend once test mode was off); reads polled by the Storyboard and the briefing flooded the 200-row ring and the 2000-row durable history and pushed a person's decisions (the trust switch FR-REV-05 wants "in the history") out of them | a boolean `paid` flag; enforcing all four labels at once |
| A read (`risk: "read"`) leaves no audit line — no action-log row, so no durable history and no Terminal "cmd" narration — whatever its source; a failed read still emits `command.failed` | the audit trail must keep decisions, not the reads that poll for them; a failed read is still worth a warning | logging reads at a lower level (they would still evict decisions from the ring); a per-source rule |
| The spend gate lives in the bus, after the params parse and before the handler, and prices every call through the spec's `price` | every door — a click, a key, a recipe, a plugin, an agent — passes the one check; a refused call never reaches the handler, the undo stack or `command.dispatched` | checking inside each handler (one forgotten check spends); trusting the engine switch alone |
| A price that is not known (`amount: null`) is person-only | an approved budget cannot be measured against an unknown sum; a person can say yes to it knowingly | letting a budget pay for unknown prices; refusing unknown prices outright (the person could never run them) |
| A paid command dispatched by a paid parent's own handler draws on the parent's approval, up to the parent's amount | `gen.rerun` dispatches `gen.run`: one request must be asked and held once; a child dearer than its parent still meets the gate | skipping the gate for every child (a free parent could launder a paid child); holding twice |
| A yes in the popup is an approval of exactly that run, re-priced after the yes; it is revoked if the run fails | a click must never leave a budget behind for an agent, and the sum the person saw must be the sum spent | a click that tops up a budget; trusting the first quote after a seconds-long popup |
| Approve / revoke accept `source: "ui"` / `"keyboard"` only, and are hidden from agents | an approval is a person's decision (NFR-SAFE-02); hidden-but-dispatchable would leak through recipes and plugins | an agent-visible approve behind a confirm word |
| A hold is settled when the handler finishes, not when the provider bills | the bus sees the command, not the provider's account; `gen.run` returns once its job is queued, so a provider that refuses later does not give the hold back | waiting for the run's end (a second lifecycle for the book to follow) |
| A price names its unit (`credits` or `usd`) and a hold draws only on approvals of that unit | a provider that bills in dollars cannot be measured against a budget of another provider's credits; one number with two meanings would let one pay for the other | one currency converted at a rate (no honest rate between a provider's credits and dollars); a unit-less number |
| The spend book's moves are LINES in an append-only ledger in `broll-kernel` (v6), while the approvals themselves still last the session | an audit trail must survive a restart and never be edited (FR-PAY-05); keeping approvals per session keeps a forgotten budget from paying tomorrow | persisting the approvals (a budget left open overnight); a ledger that updates a hold's row when it settles |
| A paid request's intent is AWAITED before the provider is called, and a failed write refuses the send | after a crash the app must know what may have been bought; a request the ledger does not know of could be paid twice | writing the intent in the background (a send could beat it); sending anyway with a warning |
| An unsure ending writes no outcome: the request stays unfinished until a person asks the provider (`spend.resolve`) | a timeout or a closed app does not mean the request failed: marking it failed invites a second paid send | marking every timeout failed; re-sending unfinished requests on boot |
| An agent reads only the open project's ledger lines; reading every project's is a person's | An intent line carries the whole request — another project's prompts and plan must not reach an agent working in this one | A ledger read open to every project for everyone; dropping the request from the line (the resolve needs it) |
| A request the provider cannot be asked about and must not be re-sent is closed by a person as `unknown` (the same `spend.resolve`) | The person can look at the provider's own page; the app can only record what they decided, and a row nobody can close would sit there forever | Rows that never leave; closing them automatically at start-up |
| `spend.resolve` is person-only and priced 0 under `risk: "spend"` | asking may re-send the SAME request with the SAME number (the provider answers the job it already has), which is a money action a person should take — but it buys nothing new | an agent-visible resolve; asking automatically at start-up |
| `spend.reconcile` compares only for an account listed in `kernel.soleAccounts`, and keeps its last reading in memory | a balance another app or a person also spends from would make any difference meaningless; a read writes nothing, so the reading cannot be a ledger line | comparing every account; a reconcile line in the ledger (a read would write) |

## Where to look next

The full list of commands with parameters: [command-catalog.md](command-catalog.md). The queries agents call first: `graph.get` (the compact canvas), `workspace.list`, `system.status`, `system.snapshot`, `commands.list`, `nodes.describe`. How an agent reaches the bus: [agent-gateway.md](agent-gateway.md). The event side of every dispatch: [events.md](events.md).
