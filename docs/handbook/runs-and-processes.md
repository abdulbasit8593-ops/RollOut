---
name: bcv-handbook-runs
description: The B-Roll Canvas run lifecycle (queued, running, done, failed, cancelled, interrupted), the run registry and its events, how cancellation travels from a card or the Processes tab into the HTTP layer, the guarantee/enrich split between kernel and plugins, and the NOT_CONFIGURED error story; use when starting, reporting, cancelling or displaying work.
---

# Runs and processes

A **run** is one unit of slow work with a guaranteed lifecycle: a generation (one per result card), an ingest probe (one per dropped file), later an OS worker (Phase 11). **The kernel guarantees the lifecycle; plugins only enrich it.** That split is the whole design:

| The kernel guarantees (`src/kernel/runs/runRegistry.ts`) | A plugin / transport may enrich |
| --- | --- |
| every run starts `queued` and ends in exactly one terminal state | `progress(runId, pct?, note?)` — "still queued at Google, 45 s" |
| every move goes through the transition table (anything else throws `BAD_TRANSITION`) | a `label` and a `kind` of its own (`"weatherGen.fetch"`) |
| `run.created` / `run.statusChanged` / `run.progress` / `run.finished` events, plain data only | a `cancel` it attaches (`attachCancel`) — without one the run simply is not cancellable |
| the last 100 finished runs stay readable (`getRuns().recent`) | nothing else: a plugin can never set a status by hand |

## The state machine

```text
queued ──▶ running ──▶ done
  │           ├──────▶ failed
  │           ├──────▶ cancelled
  │           └──────▶ interrupted   (the app closed mid-run; derived on load)
  ├──────────────────▶ cancelled     (cancelled while waiting)
  ├──────────────────▶ failed        (rejected before it ever started)
  └──────────────────▶ interrupted   (the app closed while still queued)
```

`LEGAL_TRANSITIONS` (`src/kernel/protocol/status.ts`) is the table above; `assertTransition(from, to)` throws `KernelError("BAD_TRANSITION")` for anything else; `isTerminal(s)` is true for the four end states; `RunStatusSchema` is the zod enum for the wire. Moving a run that already finished is also `BAD_TRANSITION` (not `NOT_FOUND`) — a finished run has no legal targets. Phase 11 made `unresponsive` live WITHOUT a new status: it is a stored FLAG on an active run (`RunRecord.unresponsive`), set/cleared through `setUnresponsive` by the run's OWNER — a worker-riding scan listens to `worker.statusChanged` and wears the supervisor's heartbeat verdict while it rides the worker (the Processes row shows "unresponsive" in the stalled style). A worker crash never becomes `interrupted`: the scan falls back per file to in-page hashing (byte-identical digests) and ends `done`; `interrupted` remains the load-time verdict on runs a closed app left behind. Library scans are runs too since Phase 11 (`library.scan` — cancellable, worker-hashed behind `kernel.workerHash`; see [workers.md](workers.md)). Since Phase 12 a run also carries `projectId?` (the open project at creation — how history scopes) and, for gen runs, `runKey?` (the duplicate-request fingerprint); finished runs PERSIST: the history service (`src/kernel/services/history.ts`, wired in `src/state/historyWiring.ts`) subscribes `run.finished`, stores the record (minus `cancel` and the derived view flags) in `broll-kernel`'s `runHistory` store (last 2000, FIFO), buffers the action log into `actionHistory` (500 ms debounce), and indexes done gen runs by `${projectId}:${runKey}` for the duplicate toast. `run.show {runId}` deep-links the Processes tab at a live OR historical run.

**Stalled is not a status.** `getRuns()` computes `stalled: true` for a `running` run whose last heartbeat (any transition or progress call) is older than `staleAfterMs` (default 120 s). It is a flag the Processes tab paints yellow, derived at read time — there is no timer in the kernel. Polling transports report every poll as progress, so a long Google queue never looks stalled; a run that really stopped talking does.

## The registry API

```ts
import { createRun, transition, progress, getRuns, attachCancel, cancelRun, safeTransition } from "src/kernel/runs/runRegistry";

const run = createRun({ kind: "gen.image", label, nodeId, canvasId, commandId }); // queued, emits run.created
attachCancel(run.runId, () => ctrl.abort());                                     // the OWNER holds the AbortController
transition(run.runId, "running");                                                // emits run.statusChanged
progress(run.runId, undefined, "still queued at Google, 45 s");                  // throttled run.progress + heartbeat
transition(run.runId, "done" | "failed" | "cancelled", err?);                    // + run.finished, moves to recent
getRuns({ staleAfterMs? }) // → { active: RunView[], recent: RunView[] } — plain copies with cancellable + stalled
```

`RunRecord` holds ids and strings only: `runId, kind, label, pluginId?, nodeId?, canvasId?, commandId?, status, error?, createdAt, startedAt?, endedAt?, progress?, cancel?`. `error` is the plain wire shape `{ code, message, detail? }` — never an error class instance, so a snapshot of the registry is always serializable. Owners use `safeTransition` (a transition that logs instead of throwing) so a bookkeeping slip can never break the real work. The registry is DOM-free and store-free like the bus and the hub; tests build their own with `createRunRegistry({ hub, now })`.

## How a generation becomes a run

```text
gen.run ──▶ genFeature ──▶ engine.generateImage/Video          (src/plugins/gen-kit/engine.ts openRun)
                              │  createRun(kind, label, ctx ids)
                              │  ctrl = new AbortController(); attachCancel(runId, () => ctrl.abort())
                              │  ctx = { ...ctx, runId }        → every queue line reads run=…
                              ▼
                          submitJob({ signal: ctrl.signal, onPhase, onProgress, run: (jc) => transport().generateX(req, jc) })
                              │  "generating" → transition running
                              │  resolve      → transition done
                              │  reject       → isCancellation ? cancelled : failed (with the plain error)
```

The card words map onto run statuses (`GEN_STATUS_TO_RUN_STATUS`): `queued → queued`, `generating → running`, `ready → done`, `failed → failed`, `cancelled → cancelled`. `interrupted` has no card word: when the app closes while a card is queued or generating, the load-time migration marks it `failed` with the exact text `INTERRUPTED_ERROR` ("Interrupted — the app closed while this was generating."), and `runStatusFromCard(status, error)` recognizes the `Interrupted —` prefix (note the em dash) as `interrupted` for the Phase 12 history. An ingest probe is an `ingest.probe` run created in `enqueueProbe` — visible in Processes, **not** cancellable (no `cancel` attached).

## Cancellation, end to end

The owner of the work owns the `AbortController`; everything below only **observes** the signal:

1. **Ask.** `run.cancel { nodeId }` (the ✕ on a queued/generating card — the registry finds the newest active run on that node; since Phase 12 result cards ALSO carry `data.runId`, stamped the moment their run opens) or `run.cancel { runId }` (the Processes tab) or `run.cancelAll {}`. All three are commands: logged, undo `none`, agent-visible.
2. **The queue** (`src/plugins/gen-kit/jobQueue.ts`): aborted while **waiting** → the job leaves its lane, `run()` is never called, phase `"cancelled"`, the promise rejects `CANCELLED`. Aborted while **running** → the job is raced against the abort: the concurrency slot is freed and the promise rejects **now**; when the transport settles later, that result is dropped (a settled guard — no double decrement, no second phase). Either way the narration is an **info** line — never an error (one error entry per *failed* job is a pinned contract).
3. **The provider** (since FP1-1: the kit's `runProviderJob` loop drives `submit → poll → download`; the provider's client passes the signal to every `fetch`): an abort mid-poll fires the courtesy `cancel()` once and checks `isCancellation(e)` **before** wrapping a throw into `NETWORK`; the honesty line survives verbatim: *"job J1 cancelled — FlowPilot may still finish it server-side; we stopped listening"* (there is no recall endpoint). The placeholder aborts its fake-latency sleep and its `MediaRecorder` capture loop.
4. **The card.** `genFeature`'s catch branches on `isCancellation(err)` → `updateNodeData({ status: "cancelled" })`: a calm gray state, no error text, **no undo snapshot** (a cancel is not a user edit of the graph; the batch insert stays the one undo step). It piles like a failed card.
5. **The run.** The engine sees the rejection, `transition(runId, "cancelled")` → `run.finished { status: "cancelled" }`.

What cancel does **not** do: recall a job Google already has (credits may still be spent — the terminal says so; a cancel during the media *download* prints a second honesty line, because then the job definitely finished), cancel an ingest probe, or touch a card that already finished (`run.cancel {nodeId}` answers `cancelled: 0` — clicking ✕ as a job settles is a harmless no-op; an unknown `runId` is `NOT_FOUND`). A finished run drops its `cancel`, so `getRuns().recent` rows are never cancellable.

## The Processes tab

`view: "processes"` (the `processes` core plugin, `src/plugins/processes/`, TopBar → **Processes**): active runs (label · kind · card link · status, stalled in yellow · waited · elapsed · progress note · Cancel), the recently finished ring, queue slots (`queueStats()` finally has a production caller), ingest depth (`ingestStats()`), the busy counter, the terminal line count, the last actions, and the ONE shared engine chip (`src/plugins/gen-kit/EngineChip.tsx`, re-rendered by `engine.modeChanged`). It reads the registry on every `run.*` event and on a 1-second tick; every button dispatches a command. It renders fine with zero runs. Since Phase 7 it is a tab contribution of the `processes` plugin (the first conversion), and the engine chip is read-only — the switch lives in Settings → FlowPilot.

## `KernelApi` and `system.snapshot`

`src/kernel/kernel.ts` defines `KernelApi = { dispatch, on, getRuns, cancelRun, getSnapshot }`; the app assembles the real one in `src/commands/kernelWiring.ts` (the kernel folder may not import slices, so project/graph/engine/queue readers are injected). `getSnapshot()` is the one JSON an agent reads to orient — `{ project, canvas (graph.get or null), runs (active), engineMode, testMode, queue, pending, ingest, schemaVersion, when }` — served by the `system.snapshot` command.

## The NOT_CONFIGURED error story

Every error that reaches a card or an agent has the house shape `{ code, message, detail? }` (`docs/handbook/errors.md` — the same story, told from the error side). The canonical example is a Run in flow mode with no FlowPilot base URL: `requireConfig()` throws `FlowApiError` with code `NOT_CONFIGURED` **before any network call**; the queue writes ONE error line with the detail ("Set baseUrl via setFlowConfig() … run.py"), the card shows `NOT_CONFIGURED: FlowPilot base URL is not configured.`, the run finishes `failed` with that plain error on the record and on `run.finished`, and `tests/flowEngine.test.ts` pins that no fetch happened. The spec's older name for this code, `CONFIG_MISSING`, does not exist in code — `NOT_CONFIGURED` is the word.
