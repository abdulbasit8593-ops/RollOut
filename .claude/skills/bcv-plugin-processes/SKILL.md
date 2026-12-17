---
name: bcv-plugin-processes
description: Explains the Activity tab (the Processes plugin) of B-Roll Canvas — active and recently finished runs with Cancel, the durable per-project History section, the OS-worker table with Kill, the unfinished paid requests with Ask the provider and the ledger's last lines, the queue / ingest / busy counters, the Media and Terminal cards, the engine chip and the action-log tail — and how it is a plain plugin contribution; use when reading run status, cancelling work, or finding what ran in an earlier session.
---
<!-- AUTO-SYNCED from src/plugins/processes/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Activity

The tab is titled **Activity** (the plugin id and the tab id stay `processes`).

## Purpose

The Activity tab shows what the kernel is doing right now and what it did before. A *run* is a unit of slow work with a guaranteed lifecycle (queued → running → done / failed / cancelled / interrupted): a generation, a probe, a library scan, a transcription, an export. This tab lists every active run with a Cancel button, the runs that finished, the OS worker processes, and the counters that say how much pressure the app is under.

We want one honest place for "is something stuck?": a stalled run wears a badge (a run with no signal for two minutes), an unresponsive worker's run says so, a finished run can be found days later, and a card on the canvas can be reached from its run. And we want the tab to be a plain plugin — a contribution with zero coupling beyond the kernel and the bus — so it proves that contributions work.

We achieve this by reading kernel instruments only: the run registry (through one cached snapshot), the generation queue, the ingest counters, the media service's stats, the terminal's line count, the action log, the workers store and the durable history service. The tab owns no commands: every button dispatches a kernel command (`run.cancel`, `run.cancelAll`, `worker.kill`, `workspace.switchCanvas`, `view.set`, `spend.resolve`).

**In one sentence:** the tab that shows what the kernel is doing right now — every *run* with a Cancel button, plus the pressure counters, the workers and the history — and a plain plugin.

## What it contributes

- One global tab `processes` (order 30, icon `Activity`).
- No commands of its own: Cancel dispatches the kernel's `run.cancel` / `run.cancelAll`; "show node" dispatches `workspace.switchCanvas` + `view.set`; Kill dispatches `worker.kill`; **Ask the provider** dispatches `spend.resolve`.

## How it works

- **The cards** across the top: **Engine** (the one shared engine chip — a read-only badge naming the engine; a click opens Settings), **Generation queue** (running / waiting for a slot), **Ingest** (probes running + waiting; not cancellable), **Busy counter** (generations + ingests in flight — what the shell bar shows), **Media** (object URLs and their MB, video slots and their peak, probe-cache and URL-cache hits, foreign URLs, and the colour pipeline: GL contexts — must read 1 — bake and frame times, graded thumbnails), **Terminal** (lines in the log, actions logged).
- **Active runs**: label · kind (hover: the owning plugin, or `core`) · the card link (a crosshair that switches to the run's canvas and focuses the card) · status · waited · elapsed · the progress note · Cancel. A run starts **queued** and turns **running** when the work really begins (a worker's `started` line, a queue slot opening, the provider's generating phase); a queued run that waits in a lane behind others says how many, e.g. **Queued · 1 ahead** for a transcription behind a busy Python worker, and a running one says its verb (**Transcribing**, **Generating**). The words, tone and glyph come from the one status presentation every surface shares (`runStatusPresentation`, `src/canvas/status/presentation.ts`) — the Navigator's dot and the Inspector's pill read the same table; the running ring here is the one status glyph that spins (the tab is off the canvas). At most 50 rows show; **Cancel all** cancels every queued or running generation. A stalled run (no signal for 2 min) wears a yellow badge — stalled is a badge, not a status.
- **Recently finished**: the registry's ring (the last 100 in memory; 30 shown). A finished run has no Cancel.
- The run registry is read through one cached snapshot (`useSyncExternalStore`) that `run.*` events invalidate — the subscription is made with `ctx.events.on` in `activate`, so deactivating the plugin also unsubscribes. While a run is active a 1 s tick refreshes elapsed times and stall detection; idle, a slow 2 s tick keeps the Media card honest (video slots move without runs).
- **Workers**: the OS-worker process table — each worker with its task kinds on a sub-line, pid, state (starting / running / unresponsive / crashed / dead / unavailable — an unavailable row's tooltip carries the supervisor's reason), CPU, RSS, restarts, uptime (1 Hz metrics from the supervisor) and a **Kill** button dispatching the core `worker.kill` (the supervisor restarts the worker fresh; the crash strike counter resets). Fed by the `worker://event` / `worker://metrics` Tauri events through `src/worker/workersStore.ts`. Desktop only; the browser build shows the honest empty state. A run riding the worker reads "Not responding" on its own row when the supervisor's heartbeat verdict says so — a stored flag on the run, never a status.
- **Unfinished paid requests** and **Ledger** (`SpendSection.tsx`, fed by `spendFeed.ts`): the paid requests whose ending the app does not know — an intent in the money ledger with no outcome, because the app closed, the wait timed out or the connection broke after the request left (`spend.unfinished`) — each with its provider, what was asked, its price and an **Ask the provider** button (`spend.resolve`, a person's click: the provider is asked about the request's number, and asking never pays twice; the answer comes back as a toast). For a provider the app cannot ask (no lookup, and sending the request again could pay twice) the row says so and offers **I checked — close it** instead: the person looks in the provider's own page, then the same `spend.resolve` records the request as unknown and sends nothing. A row whose provider is switched off reads "provider off". A request this session is still running is not listed (its run records its own ending). Under it, the ledger's last 8 lines (`spend.ledger`): approvals, holds, settles, releases, revokes and each paid request's intent, sent and outcome — the lines survive a restart. Both are reads loaded when the tab shows and reloaded on `spend.changed` / `run.finished` (at most every 400 ms, only while the tab is shown). Nothing is ever re-sent by itself.
- **History**: finished runs persist in `broll-kernel` (the last 2000 per store, oldest dropped first) and the History section shows the OPEN project's tail — 200 rows loaded on `canvas.opened` (deduped by project: a canvas switch inside a project reloads nothing), appended live on `run.finished` (a run that finishes while the tail is loading is buffered and merged), filterable by status, 50 rows at a time with "Show more". `run.show {runId}` (a result card's "Show run" menu item) opens this tab and highlights the run — fetching it from history when it sits beyond the loaded tail, but never a foreign project's run.
- **Last actions**: the newest 12 entries of the kernel action log — time, source (⚡ for an agent), command, duration, outcome.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| The tab is a plugin contribution with zero coupling beyond the kernel and the bus | It is the proof that a contribution works: a tab, a subscription through ctx, nothing else | Keeping it a core tab |
| The registry is read through one cached snapshot invalidated by `run.*` events; a 1 s tick runs only while something is active | A render per registry write would be a render per progress message | Subscribing every row to the registry |
| Stalled is a BADGE (yellow), not a status; unresponsive is a stored FLAG on the run, worn by the run's owner | A stall is a derived observation the run may recover from; the status stays what the lifecycle says | A `stalled` status |
| A finished run drops its `cancel` | A Cancel button that could only fail, and an AbortController kept for every finished run | Keeping the button |
| The card link switches to the run's canvas first and focuses only after the view flipped | A focus stamped before the view settled self-cleared with a toast | Focusing at once |
| Active rows are capped at 50; recent rows at 30 | The tab must render fine with hundreds of runs | Rendering every row |
| The History section shows the open project's tail, loaded once per project and fed live by `run.finished` | Canvas switches inside a project fire `canvas.opened` too; reloading IndexedDB on each would be waste | Reloading on every open; a live subscription to the store |
| Runs that finish while the tail is loading are buffered and merged | The load snapshot predates them; without the buffer they would vanish until the next reload | Dropping them |
| `run.show` surfaces a run beyond the loaded tail, but never a foreign project's run | A "Show run" click must always find its run; another project's history must not leak into this one | Failing when the run is not in the tail |
| The Workers table reads `src/worker/workersStore.ts`, fed by the `worker://event` / `worker://metrics` Tauri events | Worker traffic never rides the hub; the store is the one reader | A hub event per metric |
| A manual `worker.kill` resets the crash strike counter | The user asking for a fresh process is not evidence of instability; counting kills would turn the restart button into a self-destruct | Counting kills as strikes |
| The engine chip is read-only and opens Settings | The only switch to real spending lives behind the Settings tab's confirm word | A toggle on the chip |
| The money section reloads only while it is shown, on `spend.changed` and `run.finished`, through the read commands `spend.unfinished` / `spend.ledger` | Reads leave no audit line and cost nothing hidden; a hidden tab reading the ledger after every probe would be waste | Reading the ledger store directly; reloading on a timer |
| A request the app cannot ask about is closed by the person (**I checked — close it**, recorded as unknown) | Without it such a row could never leave the list; the person can see the provider's own page, the app cannot | Rows that stay forever; closing them automatically |
| An unfinished request is resolved only by a person's **Ask the provider** click | Asking may send the same request again (with the same number, so the provider answers the job it has); a money action is a person's | Asking automatically when the tab opens |
| The Media card reads `mediaService.stats()` | The gate wants counters an agent (`system.snapshot.media`) and a person can both read | A separate counter |

## How to extend it

- A new card: add a `.proc-card` in `ProcessesView.tsx`; read kernel instruments only (`runRegistry`, `mediaService.stats()`, the action log) — never a slice store.
- A new section that follows the project: load it on `canvas.opened` (deduped by `projectId`) and keep it live from the matching `run.*` event, the way `historyTail.ts` does.

