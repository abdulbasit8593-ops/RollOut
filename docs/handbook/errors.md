---
name: bcv-handbook-errors
description: The B-Roll Canvas KernelError house style (code, short message, long detail that says what to do next), toKernelError duck-typing, how the Terminal levels and prints an error, the code families, and the two configuration codes CONFIG_MISSING and NOT_CONFIGURED; use when raising or displaying an error.
---

# Errors

## Purpose

An **error** in this app is a small plain record — a *code* (a machine-readable word such as `NOT_FOUND`), a short *message* a card can show, and an optional long *detail* that says what to do next. Every error that crosses a kernel boundary — a failed command, a failed run, a rejected event payload, a bad manifest — has this one shape (`src/kernel/protocol/errors.ts`).

What we want from this: a person reads the message and knows what happened; an agent reads the code and knows what to do; a developer reads the detail (a stack, a response body, a checklist) and knows where to look. The card never fills with a stack trace, the Terminal never hides the stack, and no caller has to know which library threw.

How we get it: `KernelError` is the class, `KernelErrorSchema` the wire shape, and `toKernelError(err)` the normalizer that turns *anything* thrown into that shape — by duck-typing on a string `code`, so a transport keeps its own error class and the kernel never imports it. A command's failure travels as `{ ok: false, error }`; a run's failure sits on the record and on `run.finished`; the Terminal chooses its level from the code.

```ts
KernelError { code: "SCREAMING_CASE", message: "short, card-safe", detail?: "what to do next" }
```

## The shape

- `code` is machine-readable (`NOT_CONFIGURED`, `BAD_PARAMS`, `BAD_TRANSITION`, `BAD_PAYLOAD`, `BAD_MANIFEST`, `NETWORK`, `INTERNAL` …). The bus adds `UNKNOWN_COMMAND`, `NOT_AVAILABLE`, `DERIVED_CANVAS`, `BAD_RESULT`, `COMMAND_EXISTS`, `BAD_COMMAND_NAME`, `BAD_COMMAND` (registration: a read that declares an undo or is structural); handlers use `NOT_FOUND`, `REJECTED`, `SINGLE_CANVAS`, `NOT_READY` and friends (the list is in [commands.md](commands.md)).
- `message` is what a card or an agent shows — it **never** contains the code.
- `detail` is the long part: a stack, a response body, or a checklist that tells the user what to do next (the Google Flow provider's `NETWORK` checklist is the house style). The Terminal prints it under the line.
- `toJSON()` gives the plain wire shape (never the stack unless it was put in `detail`), so a snapshot of the action log or the run registry is always serializable.
- For agents, a fourth argument `{ next?, meaning?, charged? }` says what to do now, what the error means and whether credits were spent (`no` / `yes` / `unknown`); `toJSON()` carries them only when set. An agent always receives all three: the agent door fills what is missing from one table, `guideFor(code)` in `src/kernel/agent/errorGuide.ts`, which covers every soft code below — a new soft code gets a row there. The bus sets `charged: "unknown"` on a failed paid command whose handler started under a price above 0.

## Normalizing: `toKernelError(err)`

A `KernelError` passes through; any object with a string `code` is adopted by duck-typing (its `message` when it has one, else the code; its `detail`, else the stack of an `Error`) — so transports keep their own classes (`GenApiError` in gen-kit) and the kernel never imports them; a plain `Error` becomes `INTERNAL` with its stack as detail; anything else becomes a string message. `isKernelErrorLike(x)` is the strict guard (string code AND string message) for values that arrive from the wire.

## How the Terminal shows an error

The Terminal store subscribes to `command.failed` and writes one line per failure: `warn` when the code is in `SOFT_CODES` (a caller's mistake — `NOT_AVAILABLE`, `BAD_PARAMS`, `UNKNOWN_COMMAND`, `NOT_FOUND`, `REJECTED`, `SINGLE_CANVAS`, `EMPTY_CLIPBOARD`, `CATEGORY_DISABLED`, `NOT_A_GENERATOR`, `EMPTY_DOC`, `WRONG_PROJECT`, `UNSUPPORTED_ITEM`, `UNSUPPORTED_NODE`, `NOT_READY`, `NO_CANVAS_VIEW`, `NO_SELECTION`, `PROJECT_OPEN`, `BUSY`, `DERIVED_CANVAS`, `NEEDS_APPROVAL`), `error` otherwise. A failed run lands as `warn` through the log bridge (`run.statusChanged` / `run.finished` with `status: "failed"`). The line reads `time.ms │ LEVEL │ tag │ text` and the detail prints right under it, indented — no expander; every row offers a copy button, and warnings and errors offer "Copy for AI" (the entry plus its detail). The ring keeps 2500 lines and evicts the oldest NON-error line first, so an error is never pushed out by chatter (C17).

## Code families

| Family | Codes | Where they are raised |
| --- | --- | --- |
| the bus | `UNKNOWN_COMMAND`, `NOT_AVAILABLE`, `BAD_PARAMS`, `BAD_RESULT`, `COMMAND_EXISTS`, `BAD_COMMAND_NAME`, `BAD_COMMAND`, `INTERNAL` | `src/kernel/commands/bus.ts` |
| a canvas drawn from a plan | `DERIVED_CANVAS` — a `structural` command (one that adds or removes cards or arrows) on a canvas whose document carries `derivedFrom`; message `DERIVED_CANVAS_MESSAGE` ("This canvas is drawn from the plan. Change the plan."), detail `DERIVED_CANVAS_DETAIL` ("Change the plan (plan.patch or the Storyboard); the app redraws this canvas."). The bus refuses the command; the canvas store throws the same error for a structure write outside `withDerivedWrite` | `src/kernel/protocol/errors.ts`, `src/kernel/commands/bus.ts`, `src/state/canvasStore.ts` |
| the spend gate | `NEEDS_APPROVAL` (see below), `REJECTED` ("Not approved." — the person said no in the "Approve spending" popup; "The price changed while the approval was open.") | `src/kernel/spend/gate.ts` |
| runs | `BAD_TRANSITION`, `NOT_FOUND`, `BUSY` (a card that already has an active run — "This card is already working."; the detail names `run.cancel {nodeId}` and the run), `BAD_PARAMS` (a run on a card without its `canvasId`) | `src/kernel/protocol/status.ts`, `src/kernel/runs/runRegistry.ts` |
| events | `BAD_PAYLOAD`, `BAD_EVENT_NAME` | `src/kernel/protocol/events.ts` |
| manifests and registries | `BAD_MANIFEST`, `NOT_FOUND` | `src/kernel/protocol/manifests.ts`, `src/kernel/registry/` |
| settings | `CONFIG_MISSING` | `src/kernel/services/settings.ts` (`require`) |
| plugins | `ALREADY_INSTALLED`, `BAD_MANIFEST`, `NOT_AVAILABLE` | `src/kernel/plugins/` |
| generation (the kit and the providers) | `NOT_CONFIGURED`, `NETWORK`, `HTTP`, `BAD_RESPONSE`, `JOB_FAILED`, `TIMEOUT`, `CANCELLED` | `src/plugins/gen-kit/`, `src/plugins/google-flow-nodes/` |
| workers | `WORKER_GONE`, `TIMEOUT`, `CANCELLED` | `src/kernel/workers/client.ts` |
| the agent gateway | `NO_PROJECT`, `METHOD_NOT_FOUND`, `TOOL_ERROR`, `FORBIDDEN` | `src/kernel/agent/bridge.ts`, `src/agent/tools.ts` |
| the Library | `SCAN_CANCELLED`, `UNSUPPORTED_ITEM`, `NOT_READY` | `src/plugins/library/` |
| the canvas drawn from a plan | `BUSY` (`plan.buildCanvas` / `plan.showTake`: a card on that canvas has a live run, so it is not drawn again — nothing written), `REJECTED` (kept media is never drawn: "This take is kept media, not part of the plan's drawing; it stays in the Storyboard."; a take with no file) | `src/plugins/production/canvas/write.ts`, `src/plugins/production/canvasCommands.ts` |
| core handlers | see the table in [commands.md](commands.md) | `src/commands/defs/` |

## The two configuration codes

They look alike; they are not:

- **`CONFIG_MISSING`** = a *declared setting* is unset — the user can fix it in Settings. `ctx.settings.require(key)` throws exactly the canonical error below; a manifest setting marked `required` is what an executor asks for ([settings.md](settings.md)). `secrets.clear` describes itself the same way: the plugin sees `CONFIG_MISSING` until the secret is set again.
- **`NOT_CONFIGURED`** = a *transport* cannot start: the Google Flow client's `requireConfig()` throws it when no FlowPilot base URL is set (detail: set it in Settings → Google Flow), and the gen-kit engine's `transport()` throws it when the engine is in flow mode with no generation-provider plugin enabled (detail: check Settings → Plugins). Both throw **before any network call**.

Both are soft codes in spirit — the Terminal shows the failed run as a warning, the card shows the short message, and nothing was spent.

## `NEEDS_APPROVAL` — a paid command that nobody approved

A command labelled `risk: "spend"` (it costs credits: `gen.run`, `gen.rerun`, `flow.downloadMedia`, `plan.generate`) runs only inside an amount a person approved ([commands.md](commands.md), the spend gate). When no approval covers its price and the caller is not a person at the app (an agent, a plugin, the system), the bus refuses it **before the handler runs**, so nothing was sent and nothing changed:

```text
KernelError {
  code: "NEEDS_APPROVAL",
  message: "This costs 48 credits (2 Omni Flash videos, 8 s each). A person must approve an amount first.",
  detail: "{\"amount\":48,\"unit\":\"credits\",\"items\":\"2 Omni Flash videos, 8 s each\"}"
}
```

When the price is not known the message reads "The price of this is not known (*items*). Only a person can run it." The detail is the **quote** as JSON, so an agent can tell the person exactly what to approve; the fix is a person's `spend.approve { amount }` in the app (then `spend.list` shows the budget), or a person running the command themselves. It is a soft code: nothing broke.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| One error shape `{ code, message, detail? }` crosses every kernel boundary | a card, an agent and the Terminal each read the part they need; nothing is lost between layers | per-module error classes on the wire |
| `message` never contains the code | the card shows the message alone; the code is a separate field an agent reads | `"NOT_FOUND: no such node"` strings |
| `detail` says what to do next | an error that names its fix saves a support round; the house style is the provider's `NETWORK` checklist | a bare stack |
| `toKernelError` duck-types on a string `code` | a transport keeps its own error class; the kernel never imports a feature module | importing every error class into the kernel |
| A code without a message falls back to the code | a transport error may carry a code alone; the message must never be empty | throwing on a missing message |
| Anything thrown without a code becomes `INTERNAL` with its stack as detail | no thrown value is ever lost; the stack stays readable in the Terminal | swallowing unknown throws |
| The Terminal levels a failure by `SOFT_CODES` (warn) versus everything else (error) | a caller's mistake must not read like a crash; a crash must not hide among warnings | every failure at error level |
| The detail prints under its line, no expander | a terminal reads top to bottom; a click per detail cost time in every debugging session | a toggle per row |
| `toJSON()` never includes the stack unless it is in `detail` | the action log and the run registry stay small and serializable | stacks in every log row |
| `BUSY` is a soft code: a second run on a working card is refused, not crashed | the card is busy, nothing broke; the detail tells the caller (a person or an agent) how to cancel or wait | queueing a second run behind the first; letting two runs race for one card's status |
| `DERIVED_CANVAS` is its own code, a soft one, with ONE message and ONE detail (constants in `errors.ts`) | the canvas did not break: the caller asked the wrong place — the fix is always the same (change the plan), so a person, an agent and a test all read the same words | `REJECTED` with a free-text reason (an agent could not tell "drawn from a plan" from any other refusal) |
| `NEEDS_APPROVAL` is its own soft code, and its detail is the quote as JSON | the caller did nothing wrong and nothing broke — a person's yes is missing; an agent reads the exact sum to ask for instead of parsing prose | `REJECTED` (it says "no", not "ask a person"); `FORBIDDEN` (the command is allowed, the money is not) |
| `CONFIG_MISSING` and `NOT_CONFIGURED` stay two codes | one names a setting the user can fill in; the other names a transport that cannot start — different fixes, different owners | merging them |
| A failed run never throws across the bus: the plain error sits on the record and on `run.finished` | a bookkeeping error must not break the work (`safeTransition`) | exceptions from the registry |

## The canonical story

A node needs an API key the user never set. The executor's config check throws:

```text
KernelError {
  code: "CONFIG_MISSING",
  message: 'WeatherGen needs "API key" to be set.',
  detail: "Set it in Settings → Plugins → WeatherGen → API key. The node cannot run without it. (setting: weather-gen.apiKey)"
}
```

The card shows the short message; the Terminal shows the line with the full detail under it, under the plugin's channel, with a copy button; the Processes row shows the failed run; clicking the entry focuses the node. Build every error like this. `ctx.settings.require(key)` throws exactly it ([settings.md](settings.md)); the run side of the same story, told for `NOT_CONFIGURED`, is in [runs-and-processes.md](runs-and-processes.md).
