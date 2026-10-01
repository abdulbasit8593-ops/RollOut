---
name: bcv-handbook-runs
description: The B-Roll Canvas run lifecycle (queued, running, done, failed, cancelled, interrupted), the run registry and its events, runs on cards (one active run per card, BUSY, per-node views, lanes and queue position, the node status vocabulary), the unresponsive flag, persisted history, how cancellation travels from a card or the Processes tab into the HTTP layer, the guarantee/enrich split between kernel and plugins, the Processes tab, KernelApi and the NOT_CONFIGURED error story; use when starting, reporting, cancelling or displaying work.
---

# Runs and processes

## Purpose

A **run** is one unit of slow work with a guaranteed lifecycle: a generation (one per Run click), an ingest probe (one per dropped file), a Library scan, a plugin node's executor. Slow work is anything that outlives the click that started it — it waits in a queue, talks to a provider or a worker, and may fail, be cancelled, or be cut off when the app closes.

What we want from this: the user always sees what the app is doing, can stop it, and can find out later what happened — without every feature inventing its own status words. An agent reads the same truth through `system.status` and `system.snapshot`.

How we get it: the **run registry** (`src/kernel/runs/runRegistry.ts`) keeps a `RunRecord` per run and moves it only through a fixed *transition table*. **The kernel guarantees the lifecycle; plugins and transports only enrich it** — a progress note, a label, a cancel function. Every move emits an event, finished runs stay readable in memory and persist to the kernel database, and the Processes tab is a plain reader of the registry.

| The kernel guarantees (`src/kernel/runs/runRegistry.ts`) | A plugin / transport may enrich |
| --- | --- |
| every run starts `queued` and ends in exactly one terminal state | `started(runId)` — the work really began (a worker's "started" line, a queue slot opened) |
| a card has at most ONE active run (`BUSY` otherwise) | `progress(runId, pct?, note?)` — "still queued at Google, 45 s" |
| every move goes through the transition table (anything else throws `BAD_TRANSITION`) | a `label` and a `kind` of its own (`"weatherGen.fetch"`) |
| `run.created` / `run.statusChanged` / `run.progress` / `run.finished` events, plain data only | a `cancel` it attaches (`attachCancel`) — without one the run simply is not cancellable |
| the last 100 finished runs stay readable (`getRuns().recent`, `RECENT_LIMIT`); the last 2000 persist per store | nothing else: a plugin can never set a status by hand |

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

`LEGAL_TRANSITIONS` (`src/kernel/protocol/status.ts`) is the table above; `assertTransition(from, to)` throws `KernelError("BAD_TRANSITION")` for anything else; `isTerminal(s)` is true for the four end states; `RunStatusSchema` is the zod enum for the wire. Moving a run that already finished is also `BAD_TRANSITION` (not `NOT_FOUND`) — a finished run has no legal targets.

**Unresponsive is a flag, not a status.** `RunRecord.unresponsive` is a stored flag on an *active* run, set and cleared through `setUnresponsive` by the run's OWNER: a worker-riding Library scan listens to `worker.statusChanged` and wears the supervisor's missed-heartbeat verdict while it rides the worker; heartbeats resuming clear it (the Processes row reads "Not responding" in the stalled style). A worker crash never becomes `interrupted`: the scan falls back per file to in-page hashing (byte-identical digests, I1) and ends `done`. `interrupted` is only the load-time verdict on runs a closed app left behind.

**Stalled is not a status either.** `getRuns()` computes `stalled: true` for a `running` run whose last heartbeat (any transition or progress call) is older than `staleAfterMs` (`STALE_AFTER_MS`, 120 s). It is derived at read time — there is no timer in the kernel (the app's stale ticker refreshes the per-card flag every 15 s, only while runs exist). Polling transports report every poll as progress, so a long provider queue never looks stalled; a run that really stopped talking does.

**What a run carries.** `RunRecord` holds ids and strings only: `runId, kind, label, pluginId?, nodeId?, nodeIds, canvasId?, projectId?, commandId?, runKey?, lane?, verb?, settles, unresponsive?, status, error?, createdAt, startedAt?, endedAt?, progress?, cancel?`. `nodeIds` names every card whose live status the run is (see "Runs on cards" below); `lane` is the queue it waits in, `verb` the running word a card shows, `settles` whether the owner records each card's outcome. `projectId` is the open project at creation — how history scopes per project; `runKey` is the duplicate-request fingerprint a gen run carries (stamp both at every new `createRun` site). `error` is the plain wire shape `{ code, message, detail? }` — never an error class instance, so a snapshot of the registry is always serializable.

**History.** Finished runs PERSIST: the history service (`src/kernel/services/history.ts`, wired in `src/state/historyWiring.ts`) subscribes to `run.finished`, stores the record (minus `cancel`, the derived view flags `cancellable` / `stalled` / `ahead`, and the live-only `settles`; `nodeIds` / `lane` / `verb` are kept — IDB values, not indexes, so older rows read fine) in `broll-kernel`'s `runHistory` store (the last 2000, FIFO, `historyIdb.ts`), buffers the action log into `actionHistory` (a 500 ms debounce, so dispatch's hot path never waits on IndexedDB), and indexes done gen runs by `${projectId}:${runKey}` in `runKeys` for the duplicate-request toast. The service is enqueue-serialized and error-swallowed. `run.show { runId }` deep-links the Processes tab at a live OR historical run.

## The registry API

```ts
import { createRun, transition, progress, getRuns, attachCancel, cancelRun, safeTransition, setUnresponsive } from "src/kernel/runs/runRegistry";

const run = createRun({ kind: "gen.image", label, nodeIds, canvasId, lane, verb, projectId, commandId, runKey }); // queued, emits run.created
attachCancel(run.runId, () => ctrl.abort());                                     // the OWNER holds the AbortController
runRegistry.started(run.runId);                                                  // queued → running (a no-op once running); emits run.statusChanged
progress(run.runId, undefined, "still queued at Google, 45 s");                  // throttled run.progress + heartbeat
transition(run.runId, "done" | "failed" | "cancelled", err?);                    // + run.finished, moves to recent
getRuns({ staleAfterMs? }) // → { active: RunView[], recent: RunView[] } — plain copies with cancellable + stalled
getRun(runId)              // one view, active or recent
runRegistry.activeForNode(nodeId)            // a card's live run — cached + frozen, the SAME object until that card's run changes
runRegistry.subscribeNode(nodeId, cb)        // cb when THAT card's view changed; subscribeNodes(ids => …) for a batch reader
runRegistry.refreshStale()                   // recompute the per-card stalled flag (the app's ticker calls it while runs are active)
```

Owners use `safeTransition` (a transition that logs instead of throwing) so a bookkeeping slip can never break the real work. A finished run drops its `cancel` (this also releases the owner's `AbortController`) and flushes its pending `run.progress` before `run.finished`. `cancelByNode(nodeId)` cancels the active run whose `nodeIds` include that card (card 3 of a ×4 reaches the batch's one run); `cancelAll()` asks every active cancellable run to stop. The registry is DOM-free and store-free like the bus and the hub; tests build their own with `createRunRegistry({ hub, now })`.

## Runs on cards (the node status standard)

A card's **live** state (queued, running, progress, stalled, unresponsive, cancellable, queue position) lives ONLY in the registry, looked up by the card's id — never in `node.data`, a snapshot or a save, so after a reload nothing stale can remain. The rules:

- **A run on a card names its cards and its canvas.** `createRun({ nodeIds, canvasId })` — a ×N batch names its N cards; a bare `nodeId` means `nodeIds: [nodeId]`; an explicit `nodeIds: []` is a run *about* a card that drives no card's status. `canvasId` is REQUIRED whenever the run has cards (`BAD_PARAMS` otherwise): it is captured at start, so the outcome can land on that canvas even after a tab switch. `ctx.runs.start({ nodeId })` fills it from the canvas open at that moment.
- **One active run per card.** A second run naming a card that already has one is refused with `BUSY` ("This card is already working."; the detail names `run.cancel {nodeId}` and the run). Generators are never in `nodeIds` (a gen run's cards are its fresh result cards), so Run stays clickable on a generator.
- **Runs begin queued.** The owner calls `started()` when the work really begins — a worker's `started` line, a queue slot opening, the provider's `generating` phase. Through the SDK the first `progress()` also starts the run, and `done()` on a still-queued run goes running → done with a duration of 0.
- **Per-card reads.** `activeForNode(nodeId)` returns a frozen view that stays the SAME object until that card's run changes (safe for `useSyncExternalStore`); `subscribeNode(nodeId, cb)` tells exactly that card; a `progress()` with the same rounded percent and the same note notifies nobody (owners still report at most five times a second).
- **Lanes.** `lane` is a queue whose members wait on each other (`"gen"`, `"ingest"`, `worker:<workerId>`); a queued run's `ahead` is the number of earlier active runs in its lane (exact for the serial Python worker, approximate for the multi-slot gen queue).
- **`stalled` per card** is the flag `refreshStale()` last computed (running + no heartbeat for 120 s; only flipped cards are notified; a beat clears it at once). `getRuns()` still derives it at read time.
- **`node.statusChanged`.** The registry announces the live moves of every card a run names — `queued` at create, `running` at start — with `recorded:false` and ctx `{ canvasId, nodeId, runId }`; a terminal move only for a run created with `settles:false` (its outcome stays a toast — the Flow upload / download). A settling owner announces the outcome itself after it recorded `lastRun`.
- **The vocabulary** (`src/kernel/protocol/status.ts`): `NODE_STATUSES` = `idle` + the six run statuses; `TERMINAL_RUN_STATUSES`; `LastRunSchema` (the terminal outcome a card keeps: `status, at, runId?, kind?, error?, code?, note?, resultNodeId?, wrote?`); `RUN_OWNED_KEYS` (`lastRun`, `needsProbe`, `unreadable`) and `RETIRED_NODE_KEYS` (the old card words' keys). `nodeRunView(nodeId, run, lastRun, { hasMedia, orphan? })` (`src/kernel/runs/nodeView.ts`, pure) turns a card's run and outcome into the one view every surface reads: a live run, else the `lastRun` (a malformed one reads `unknown`, I20), else `interrupted` for an orphaned result card with no media, else `idle`.

### Settling a card: the one terminal writer

How a card's run ENDED is `node.data.lastRun`, and it has one writer: `settleNodeRun` (`src/kernel/runs/nodeOutcome.ts`, kernel, DOM-free):

```ts
settleNodeRun({ canvasId, nodeId, outcome: { status, runId?, kind?, error?, note?, resultNodeId? }, patch?, box? }): Promise<"open" | "closed" | "missing">
settleNodeRuns(canvasId, items)   // a xN batch: ONE store commit, or ONE load + save of a closed canvas
patchNodeAnywhere({ canvasId, nodeId, patch })   // a non-terminal background fact for a card that may sit on a closed canvas
```

- `canvasId` is the one **captured when the run started** (`RunHandle.canvasId`), never the one open at settle time. The canvas is open → one store commit through the background patch queue, **no undo snapshot**; it is not → its stored document is loaded, migrated, patched and saved inside the **canvas lane**; the canvas or the card is gone → `"missing"`, a debug line (tag `run`), never a throw.
- `lastRun = { status, at, runId?, kind?, error? (the KernelError's message), code? (failed), note?, resultNodeId?, wrote? }`; `wrote` lists the `patch` keys (`@box` = the node's width / height) — what undo carries. `patch` is written atomically with the outcome; a value `undefined` deletes the key.
- After the write it emits `node.statusChanged { nodeId, status, runId, recorded: true }` with ctx `{ canvasId, nodeId, runId }`.
- The app side is the sink `src/state/nodeOutcomeSink.ts` (`armNodeOutcomeSink()` in initApp — injected, like the agent transport). The same sink receives the patch queue's patches captured for a canvas that is not the open one and writes them into that canvas's stored document.
- **Undo keeps the current outcome** (I5): undo / redo restore user edits only — a restored card keeps the CURRENT `lastRun`, and when a settle happened in between (a different `runId` / `at`) the keys it `wrote` too (`src/state/outcomeCarry.ts`). A card the undo removed while its run was live gets its outcome from the store's ledger (256 per canvas, cleared on a load) when redo brings it back.
- **Executors settle through the host.** `host.executeNode(node, { canvasId?, commandId?, rethrow? })` (what `gen.run` calls for a plugin node type — it passes the open canvas as the captured one) awaits the executor and settles the card BEFORE the run leaves the registry, so the card never shows a gap: `done` with the executor's `NodeRunResult` (`{ note?, resultNodeId?, patch?, value? }` — the Transcribe card returns "812 words · en" and its word card), `failed` with the error's message and code, `cancelled` when the run was cancelled. It resolves to the result (`value` is for the caller; `rethrow` rethrows after the settle).

**The canvas lane** (`src/state/canvasLane.ts`, `onCanvasLane(fn)`) is ONE promise chain every `storage.loadCanvas` / `saveCanvas` in the app runs on — the autosave, the canvas open (whose swap also writes whatever settled onto the LEAVING canvas since its last save), create / duplicate / import / delete, the Documents canvas builder, the projects adoption, the closed-canvas settle. So a settle and a switch onto (or away from) its canvas are totally ordered. A lane callback may never await another lane call (a deadlock); `tests/canvasLane.test.ts` lists every call site and checks each sits inside a lane callback.

**Generation settles through the same writer.** A generator's Run makes N result cards that are born with **no status** at all: their live state is the batch run's (its `nodeIds` are exactly those cards, never the generator), and nothing writes the canvas store while it works — not a `runId` stamp, not a "generating" word. When the job ends, ONE `settleNodeRuns` call on the canvas captured at the click writes every card's media (bytes key, poster, size, colour, the provider's ref) + `runId` + `lastRun` — in one store commit on the open canvas, or into the stored document of a canvas the user left — and only then does the run leave the registry. The references the provider uploaded on the way reach their cards through `patchNodeAnywhere`.

**The Transcribe card writes nothing either.** Its executor (python-models) runs through `executeNode` whichever door started it — the card's Run (`gen.run`) or `py.transcribe` (which passes `rethrow` and returns the result's `value`) — so BUSY covers both. The run waits **queued** in the lane `worker:python-worker` until the worker's `started` line, its progress goes to `run.progress` only (at most five a second), and while it rides the worker the supervisor's heartbeat verdict (`worker.statusChanged` for `python-worker`) is mirrored onto the run's `unresponsive` flag. A missing worker is a thrown `NOT_AVAILABLE` the host settles as `failed`. The executor returns `{ note: "812 words · en", resultNodeId, value }`; its only canvas write is the word card itself (one undo step, on the canvas the run started on). No bundled writer puts a status word into node data: the constant "ready" the Audio card, the word card, the sequence card and the Library / prompts / frame-clone / place-beside / Documents media cards once carried is gone — a card with a handle and no `needsProbe` IS ready.

## Reading a card's status (one presentation, read per node)

Every surface that shows a card's status reads it the same way, from `src/canvas/status/`:

- **`useNodeStatus(nodeId, lastRun?, { hasMedia?, orphan? })`** — `useSyncExternalStore` on `subscribeNode(nodeId)` + `activeForNode(nodeId)`, folded by `nodeRunView` with the `lastRun` the caller already holds (a row, the Inspector's node). It re-renders only when THAT card's run changes; it never scans the canvas store. Installed plugins get it as `BCV.useNodeStatus`.
- **`nodeStatusPresentation(view, mode)`** (`presentation.ts`, pure) — the ONE table: a label, a tone (`neutral`, `busy`, `ok`, `warn`, `danger`, `muted`), a glyph NAME, a detail, a progress percent, `showCancel` (live and cancellable) and `blocksRun` (live). It returns tokens, never CSS, and is exhaustive over `NODE_STATUSES` plus `unknown`. `problems` mode hides idle and done (media cards); `always` shows every state (tool cards, the Inspector). Nothing in it animates: the running glyph is a still ring and progress is a determinate bar. `runStatusPresentation(runView)` is the same table for a run (the Processes tab).
- **`StatusPill`** — the pill drawn from that table (`inline` in the Inspector's header today; `card` once the node shell hosts it). It renders nothing when the mode hides the state, so a healthy card has zero status DOM; its Cancel dispatches `run.cancel`.
- **Which types show a status** comes from the manifest's `ui.status` (`statusUiFor(type)`, `statusUi.ts`); a type that declares nothing yet falls back by category — media and result cards, and types with an executor, show problems; notes and generators show nothing.
- **The stale ticker** (`staleTicker.ts`, armed once by `src/plugins/hostWiring.ts`) calls `refreshStale()` every 15 s — and exists only while the registry has an active run: it starts on `run.created` and stops when the last run finishes, so an idle app holds no timer.
- **The surfaces**: the Navigator row's dot (the tone, static — no pulse), the Inspector header's inline pill, the Processes table, and the canvas status bar's "N running · M queued" chip (re-counted on `run.created` / `run.statusChanged` / `run.finished` only).
- **No status word in node data.** A card's status is its run, else its `lastRun`, else the manifest's orphan rule (a card born for a run with no media reads Interrupted), else idle — nothing else is read. The old words that builds before the standard saved (`queued`, `generating`, `running`, `processing`, `failed`, `error`, `cancelled`, `done`, `ready`, `idle`) were moved ONCE by the load-time migration (SCHEMA_VERSION 13, `rewriteStatusWords` in `src/storage/migrations.ts` — the only file that still knows them; see below). A card's own active run always wins.
- **Media readiness is a fact, not a status** (`isMediaReady` in `src/kernel/media/pool.ts`): a card's media is usable when it names its bytes (a handle), its metadata has been read (no `needsProbe`) and it is not broken (no `unreadable`). The pool, the menus, fullscreen, the Library's *Send to Library*, the provider's upload, the transcriber and the poster sweep all ask it; nothing compares a status word, and a word in a card's data (a plugin's own) neither vetoes nor grants readiness.
- **Agents read derived status**: `graph.get` and `system.snapshot` never show the raw `data.status` word. Each node carries `status` (the same resolution as the pill — its run, else its `lastRun`, else the orphan rule, else idle; `unknown` for an unreadable outcome), `lastRun` (the stored outcome with its error text) and, on media cards, `mediaReady`. A generating card reads `running` (its run decides; a result a closed app left with no bytes reads `interrupted`); usable media is `mediaReady: true`.
- **The grep gate** (`tests/nodeStatus.characterization.test.ts`): no retired progress key, no node-data status word, no ready-word comparison, `lastRun` / `needsProbe` / `unreadable` written only by the one writer, no status widget or spinner in a node component, `StatusPill` imported only by the shell / Inspector / Navigator / Processes, no infinite animation on a canvas selector, no whole-graph read in `src/canvas/status`. It is STRICT: no legacy allowlist — the old vocabulary (`GenStatus`, `GEN_STATUSES`, `runStatusFromCard`, the interrupted sentinel, a read adapter) appears nowhere in `src` but the migration; the few listed files are not node data at all (a run record, a settle outcome, a wire type, a schema, a derived view), each with its reason, and an entry that stops matching fails.
- **Manifest defaults never speak status**: `NodeTypeManifestSchema.defaults` refuses any `RUN_OWNED_KEYS` (`lastRun`, `needsProbe`, `unreadable`) or `RETIRED_NODE_KEYS` (`status`, `progressPct`, `progressNote`, `lastRunAt`, `lastResultNodeId`) key — `BAD_MANIFEST` naming the key and the fix; a new card has no outcome.

### The one rewriting migration (SCHEMA_VERSION 13)

`migrateDoc` moves every old status word out of a saved card, once, before the version stamp. It is **type-blind** (driven by the word, never a type id, so a switched-off plugin's cards migrate too) and gated on the document's ORIGINAL version with the inverted gate the v6 rename uses (a doc that does not declare 13+ is rewritten — docs saved at 12 still carried words):

| Old word | Becomes |
|---|---|
| `queued`, `generating`, `running` | `lastRun { status: "interrupted", error: "The app closed before this finished." }` |
| `processing` | `needsProbe: true` (the open sweep re-reads the file) |
| `failed`, `error` | `lastRun { status: "failed", error }` — the error text MOVED out of `data.error` (`"failed"` when there was none); the v2 sentinel `"Interrupted —…"` → `interrupted`; `error` also sets `unreadable: true` (the dropped-file word) |
| `cancelled` | `lastRun { status: "cancelled" }` |
| `done` | `lastRun { status: "done", note: progressNote, resultNodeId: lastResultNodeId }` |
| `ready`, `idle` | nothing (readiness is the handle's) |
| any other word | untouched, byte for byte (I20) |

`at` is the card's `lastRunAt`, else the doc's `updatedAt`. A recognised word takes all five retired keys with it. A stored `lastRun` is never overwritten: when it ended the way the word says, its EMPTY `note` / `resultNodeId` / `error` take the moved text; a differing error stays in `data.error` (never lost). So the migration is idempotent.

## How a generation becomes a run

```text
gen.run ──▶ genFeature (insertBatch: the N status-free cards, ONE undo step)
              └─▶ engine.generateImageBatch / generateVideoBatch   (src/plugins/gen-kit/engine.ts openRun)
                              │  createRun(kind, label, nodeIds = the N cards, canvasId = captured at the click,
                              │            lane "gen", verb "Generating", runKey)  → the registry announces queued per card
                              │  noteGeneratorRun(runId, genId)   → the generator's "1 queued" chip
                              │  ctrl = new AbortController(); attachCancel(runId, () => ctrl.abort())
                              │  ctx = { ...ctx, runId }        → every queue line reads run=…
                              ▼
                          submitJob({ signal: ctrl.signal, onPhase, onProgress, run: (jc) => transport().generateX(req, jc) })
                              │  "generating" → runRegistry.started(runId)   (queued until its slot opens)
                              │  resolve      → settle(outcome) → transition done
                              │  reject       → settle(error)   → isCancellation ? cancelled : failed (with the plain error)
                              ▼
                          settle (genFeature): store each slot's bytes (storePicture for an image / a clip's proven poster;
                              a clip's bytes once + a background peaks need from the bytes in hand), then ONE
                              settleNodeRuns(runCanvasId, items) — done + media, or failed with the slot's reason, or cancelled
```

The engine awaits the caller's `settle` BEFORE the run's terminal move, so a card always has either its live run or its `lastRun` — never a gap in which it would read Interrupted. Cards saved before this carried the old words (`queued`, `generating`, `ready`, `failed`, `cancelled`); the SCHEMA_VERSION 13 migration moved them into `lastRun` on load. ONE Run click is ONE provider job whatever the quantity — `GenRequest.count` rides the request, never N requests for a ×N.

**Other run kinds.** An ingest probe is an `ingest.probe` run created in `enqueueProbe` (`src/state/controller.ts`) — one per dropped file, the card's run (`nodeIds`, the canvas captured at the drop, lane `ingest`, verb Reading: the card's pill reads Queued, then Reading when its slot in the two-at-a-time ingest queue opens), visible in Processes, **not** cancellable (no `cancel` attached). The card is born with `needsProbe: true` (no status word); the probe ends in `settleNodeRuns` — the facts (pixel size, duration, poster, colour) with `needsProbe` deleted and the box derived by the manifest, or `unreadable: true` with a failed `lastRun` — on the captured canvas even after a switch (a frame's settles are one writer call per canvas). After every open, a card still carrying `needsProbe` with no run reading it is read again: a disk file through the probe cache (no decoder when the file is unchanged), a session file settles failed "This session's file is gone — drop it again." A Library scan is a `library.scan` run (`src/plugins/library/libraryStore.ts`) — cancellable, worker-hashed behind the `kernel.workerHash` setting with the in-page fallback (see [workers.md](workers.md)). A plugin node type with an *executor* runs inside a kernel run under the plugin's id: `gen.run` hands the node to the host (`executeNode`), whose `run` handle offers `started / progress / setUnresponsive / done / fail`, the captured `canvasId` and `signal` for cancel ([node-types.md](node-types.md)); a second run on the same card is `BUSY`. The executor's registration may name the run's `lane` / `verb` (`ctx.nodeTypes.register(…, executor, { lane, verb })`): the Transcribe card's runs wait in `worker:python-worker` and start on the worker's `started` line ([workers.md](workers.md)), so the Processes row reads "queued · N ahead" behind a busy worker.

## Cancellation, end to end

The owner of the work owns the `AbortController`; everything below only **observes** the signal:

1. **Ask.** `run.cancel { nodeId }` (the ✕ on a live card — the registry finds the active run whose `nodeIds` include the card, so card 3 of a ×4 batch reaches the batch's one run; there is no other path, node data is never consulted) or `run.cancel { runId }` (the Processes tab) or `run.cancelAll {}`. All three are commands: logged, undo `none`, agent-visible.
2. **The queue** (`src/plugins/gen-kit/jobQueue.ts`): aborted while **waiting** → the job leaves its lane, `run()` is never called, phase `"cancelled"`, the promise rejects `CANCELLED`. Aborted while **running** → the job is raced against the abort: the concurrency slot is freed and the promise rejects **now**; when the transport settles later, that result is dropped (a `settled` guard — no double decrement, no second phase). Either way the narration is an **info** line — never an error (one error entry per *failed* job is a pinned contract).
3. **The provider.** The kit's `runProviderJob` / `runProviderBatch` loop (`src/plugins/gen-kit/provider.ts`) drives `submit → poll → download`; the provider's client passes the signal to every `fetch`. An abort mid-poll fires the courtesy `cancel()` once and checks `isCancellation(e)` **before** wrapping a throw into `NETWORK`; the honesty line is verbatim: *"job J1 cancelled — FlowPilot may still finish it server-side; we stopped listening"* (there is no recall endpoint). The placeholder engine aborts its fake-latency sleep (`abortableSleep`) and its `MediaRecorder` capture loop.
4. **The card.** The engine sees the rejection and hands it to genFeature's settle, which branches on `isCancellation(err)` → every card of the batch settles `lastRun { status: "cancelled" }` in ONE `settleNodeRuns` write: a calm gray state, no error text, **no undo snapshot** (a cancel is not a user edit of the graph; the batch insert stays the one undo step). It piles like a failed card.
5. **The run.** After the settle, `transition(runId, "cancelled")` → `run.finished { status: "cancelled" }`.

What cancel does **not** do: recall a job the provider already has (credits may still be spent — the terminal says so; a cancel during the media *download* prints a second honesty line, because then the job definitely finished), cancel an ingest probe, or touch a card that already finished (`run.cancel {nodeId}` answers `cancelled: 0` — clicking ✕ as a job settles is a harmless no-op; an unknown `runId` is `NOT_FOUND`). A finished run drops its `cancel`, so `getRuns().recent` rows are never cancellable.

## The Processes tab

The `processes` core plugin (`src/plugins/processes/`, a tab contribution — `view: "processes"`) shows: active runs (label · kind · card link · status from `runStatusPresentation` — the one table: "Queued · 1 ahead", the run's verb while running, "Stalled" / "Not responding" in yellow · waited · elapsed · progress note · Cancel), the recently finished ring (the last 100 in memory), the **History** section (the persisted tail, per project), queue slots (`queueStats()`), ingest depth (`ingestStats()`), the busy counter, the terminal line count, the last actions, the **Media** card (the media-plane instruments, [media-plane.md](media-plane.md)) and the ONE shared engine chip (`src/plugins/gen-kit/EngineChip.tsx`, re-rendered by `engine.modeChanged`; read-only — the switch is `engine.setMode` from Settings). It reads the registry as an external store, invalidated by every `run.*` event and by a tick (1 s while runs are active, 2 s idle so the Media card stays honest); every button dispatches a command. It renders fine with zero runs.

## `KernelApi` and `system.snapshot`

`src/kernel/kernel.ts` defines `KernelApi = { dispatch, on, getRuns, cancelRun, getSnapshot }`; the app assembles the real one in `src/commands/kernelWiring.ts` (the kernel folder may not import slices, so the project / graph / engine / queue / media readers are injected as `KernelProviders`). `getSnapshot()` is the one JSON an agent reads to orient — `{ project, canvas (graph.get or null), runs (active), engineMode, testMode, queue, pending, ingest, media, schemaVersion, when }` — served by the `system.snapshot` command (`src/commands/defs/queries.ts`, beside `system.status`, `graph.get` and `commands.list`).

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| The kernel guarantees the lifecycle; plugins only enrich | every run — a generation, a probe, a scan, a plugin executor — shows the same words in Processes and answers the same agent tool | per-feature status vocabularies |
| A fixed transition table; anything else throws `BAD_TRANSITION` | an impossible move (done → running) is a bug worth surfacing, not a state worth storing | free-form status writes |
| Moving a finished run is `BAD_TRANSITION`, not `NOT_FOUND` | the run exists; it simply has no legal targets | reporting it as unknown |
| `stalled` is derived at read time from the last heartbeat | no timer in the kernel; polling transports report every poll, so a long queue never looks stalled | a stall timer per run; a `stalled` status |
| A card's live state lives only in the registry, looked up by node id | nothing stale survives a reload, an undo or a save; one place answers every surface | status words in node data written mid-run |
| One active run per card; a second is `BUSY` | two runs racing for one card's status cannot both be shown truthfully; the caller learns how to cancel or wait | queueing the second run; last-writer-wins |
| Runs begin `queued`; the owner calls `started()` when work really begins (the SDK starts on the first progress) | a task waiting behind a busy worker must read "Queued · N ahead", not "Running" | running at creation |
| A run with cards needs its `canvasId`, captured at start | the outcome must land on the canvas the card lives on even after a tab switch | reading the open canvas at settle time |
| `settleNodeRun` is the ONE writer of `lastRun` (and of `needsProbe` / `unreadable`), injected with the app's sink | one place decides where an outcome lands (open store, stored document, nowhere) and announces it once; the kernel stays store-free | each owner patching the open canvas (lost after a switch) |
| Every canvas load / save runs on ONE lane | a closed-canvas settle and an open of that canvas can never interleave; the open writes what settled onto the leaving canvas in the same step as the swap | per-canvas locks; retries on conflict |
| Undo keeps the current `lastRun` and the keys it wrote | an outcome is not a user edit — undo must never bring back a "working" picture | snapshotting at settle; letting undo erase results |
| The host settles an executor's card before the run leaves the registry | the card goes from live straight to its outcome, with no frame of the old status | finishing the run first |
| `activeForNode` hands out a cached frozen view; progress notifies only on a change the card would show | 400 cards subscribe per node with O(1) notifies and zero re-renders for invisible changes | a whole-registry subscription per card |
| `ahead` is derived within a lane, never stored | the position changes whenever an earlier run leaves; deriving it cannot drift | a stored queue index |
| `unresponsive` is a stored FLAG the owner sets, never a status | the worker verdict must not add transitions; heartbeats resuming clear it | a seventh status |
| A worker crash never maps to `interrupted` | the scan falls back per file to in-page hashing and ends `done`; `interrupted` stays the load-time verdict | failing the scan on a crash |
| `interrupted` on a card is a `lastRun` the load-time migration writes for a word a closed app left (or the manifest's orphan rule reads) | a card holds outcomes, never live words; the old v2 sentinel text is kept as the error | a card status word; a sentinel in `data.error` |
| The old status words are rewritten ONCE, type-blind, gated on the ORIGINAL version (SCHEMA_VERSION 13) | a switched-off plugin's cards migrate too; docs stamped 12 still carried words; a v13 doc's word is a plugin's own data | a read adapter forever; a per-type table; an unconditional rewrite on every load |
| The migration MOVES error text and notes into `lastRun`, never drops them; a stored `lastRun` is never overwritten | never delete user data; re-running is a no-op on its own output | dropping the old fields; overwriting the settled outcome |
| Manifest defaults refuse run-owned and retired keys | only `settleNodeRun` writes an outcome; a default word would bring the old vocabulary back | trusting authors |
| `RunRecord` holds ids and strings only; `error` is the plain wire shape | a snapshot of the registry is always serializable; the registry stays DOM-free | error class instances on records |
| The owner holds the `AbortController`; the queue and the transport only observe the signal | one place decides to cancel; a finished run drops `cancel` and releases the controller | a cancel method per layer |
| `safeTransition` for owners | a double settle or a late transport must never break the real work | throwing into the generation path |
| A cancel is an info line and a calm card state with NO undo snapshot | a cancel is not an edit of the graph; the batch insert stays the one undo step | an error card; a snapshot per cancel |
| One error entry per failed job | the Terminal must not double-report | logging at every layer |
| A cancel mid-download prints a second honesty line | the job definitely finished server-side; credits were spent | staying silent |
| ONE Run click = ONE provider job whatever the quantity (`count`) | one job, one poll loop, one run row; N slots fill N cards | N requests for a ×N |
| Ingest probes are runs but not cancellable | they are visible and short; a cancel path would cost more than it saves | hiding probes from Processes |
| `run.progress` is throttled 100 ms per run and flushed before `run.finished` | polling narrates every poll; a trailing note must never land after the end (F12) | raw progress events |
| The last 100 finished runs stay in memory; 2000 persist per store, FIFO, per project | the tab answers instantly; history survives restarts without growing forever | unbounded memory; no persistence |
| History writes are enqueue-serialized, error-swallowed and debounced (500 ms for the action log) | dispatch never waits on IndexedDB; a storage failure never fails a command | awaiting IndexedDB in dispatch |
| `projectId` and `runKey` are stamped at creation | history scopes per project; the duplicate toast hashes the app model id + testMode + engineMode, never the wire string | deriving them later |
| Result cards carry `data.runId` | `run.show` finds the finished run a result came from (its provenance); a LIVE run is reached through the registry's `nodeIds` (`run.cancel { nodeId }` → `cancelByNode`), never through this stamp | scanning the stored runs for a node id |
| The Processes tab is a plain plugin tab that reads the registry and dispatches commands | zero coupling beyond the kernel and the bus; the first tab converted, the pattern every tab follows | a core view with store access |
| The engine chip is read-only; `engine.setMode` lives behind the credit-spend confirm | a money path needs a typed confirm | a toggle in the chip |
| `KernelApi` readers are injected providers | the kernel folder may not import slices | kernel imports of stores |

## The NOT_CONFIGURED error story

Every error that reaches a card or an agent has the house shape `{ code, message, detail? }` ([errors.md](errors.md) — the same story, told from the error side). The canonical example is a Run in flow mode that cannot start: the gen-kit engine's `transport()` throws `GenApiError` with code `NOT_CONFIGURED` when no generation-provider plugin is enabled, and the Google Flow client's `requireConfig()` throws the same code when no FlowPilot base URL is set — both **before any network call**. The queue writes ONE error line with the detail (which Settings page to open), the card shows the short message, the run finishes `failed` with that plain error on the record and on `run.finished`, and nothing was spent. The other configuration code, `CONFIG_MISSING`, is a declared plugin setting that is unset — see [errors.md](errors.md).
