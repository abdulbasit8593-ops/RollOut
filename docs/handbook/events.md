---
name: bcv-handbook-events
description: The B-Roll Canvas event hub — the catalog with payloads and delivery modes, how to subscribe (patterns, microtask semantics, containment) and emit (plain data only, throttling), the log bridge, correlation and the canvas.changed warning; use when emitting or subscribing to kernel events.
---

# Events — the only door out

## Purpose

An **event** is a plain-data envelope announcing something that already happened: a command finished, a run changed status, a canvas was saved. Anyone may subscribe; nobody may change the app through an event. Commands are the door in ([commands.md](commands.md)); events are the door out.

What we want from this: every part of the app — a tab, a plugin, the Terminal, an external agent — learns what happened without reaching into another part's store. A plugin that reads `run.finished` never imports the run registry; the Terminal narrates every command without being wired into the bus. That is what keeps plugins removable and the kernel testable in Node.

How we get it: the **event hub** (`src/kernel/events/hub.ts`) is a tiny publish/subscribe module. `emit(name, payload, ctx?)` builds an *envelope* (id, name, timestamp, correlation ids, payload) and delivers it to every listener whose pattern matches, in a *microtask* (a tiny job that runs right after the current code finishes, before the screen redraws). The shapes and the catalog of core names live in `src/kernel/protocol/events.ts` (`EVENT_NAMES`); in DEV every payload is checked for plain data, so a Blob or a React Flow object in a payload fails a test rather than a user.

```ts
EventEnvelope { id: "evt_…", name, ts, ctx?: EventCtx, payload }   // ctx present only when given
EventCtx      { commandId?, runId?, nodeId?, canvasId?, projectId?, pluginId? }
```

## Subscribing

```ts
import { on } from "src/kernel/events/hub";
const off = on("canvas.*", (e) => { … });   // exact name, "namespace.*", or "*"
```

- Listeners run in a **microtask** — right after the emitting code finishes, so they always see the store already updated. In tests: `await Promise.resolve()` after the action (fake timers leave microtasks real).
- Exception: `work.pendingChanged` is delivered **synchronously** (`emitSync`) — its consumer is a counter read right after awaits.
- A throwing listener is contained (`console.warn`) and never stops the others (C29). `off()` unsubscribes and is idempotent: a disposer called twice never tears down a later subscription under the same pattern.
- `listenerCount(pattern)` counts registrations under that exact pattern key — `listenerCount("canvas.saved")` is 0 even while a `canvas.*` subscriber would receive it.
- **Never bridge `"*"` into the Terminal at info level.** The log bridge (below) does it once, at debug level, and the Terminal ring (2500 lines) evicts the oldest NON-error line first, so chatter never pushes a real error out (C17).

## Emitting

```ts
import { emit, emitThrottled } from "src/kernel/events/hub";
emit("canvas.saved", { canvasId, rev }, { canvasId });                     // plain data only
emitThrottled(`canvas.changed:${id}`, "canvas.changed", payload, ctx, 100); // bursts: keep-last, ≤1 per window per key
```

Payloads carry ids, keys and `MediaHandle`s — never bytes, Dates, Maps, class instances, or React Flow node/edge objects (`assertPayloadSerializable` runs on every emit in DEV — `emitThrottled` validates at CALL time, so the blame lands on the call site — and fails the test that tried). A key that names a secret (`secret`, `apiKey`, `token`, `password`…, `SECRET_KEY_RE`) may not carry a string value (C30). Anything that fires per pointer move MUST go through `emitThrottled` (C9). Throttle keys are a global caller-owned namespace and keep-last replaces the *name* too — never reuse one key for two event names; follow the `canvas.changed:${canvasId}` convention. `flushThrottledKey(key)` delivers one pending key now (a canvas switch does this for the old canvas); `dropThrottledKey(key)` forgets one without delivering (a run reset). A name in a core namespace that is not in `EVENT_NAMES` warns in DEV — a typo, or extend the catalog. Register app-side sources at module evaluation in a module tests already import — there is no kernel bootstrap in vitest. Plugins emit through `ctx.events.emit`, which stamps `pluginId`.

## Catalog (`tests/eventsCatalog.test.ts` fails when an `EVENT_NAMES` entry is missing here)

| Name | Fires when | Payload | Delivery |
| --- | --- | --- | --- |
| `command.dispatched` / `command.completed` / `command.failed` | the bus starts / finishes / rejects a command | id, name, source, pluginId?, undo (+ durationMs on completed; + error, durationMs on failed) | microtask |
| `canvas.changed` | **the open canvas's content changed** — the store's `rev` moved (throttled 100 ms per canvas, `reason: "store"`), a safe-delete merged a canvas into another (`"safe-delete"`), or the Documents build edited canvases (`"docs-build"`, with `live / added / updated / removed` counts) | canvasId, rev?, reason | throttled (store) / microtask (handlers) |
| `canvas.saved` | the open canvas was written (the save scheduler's timer or a flush) — after the IndexedDB put | canvasId, rev, nodes, edges, ms, dirtyNodes?, removedNodes? (the ids added / changed / removed since the previous save; `CanvasSavedPayloadSchema`) | microtask |
| `canvas.opened` | `openCanvas` loaded a document into the store | canvasId, name, nodes | microtask |
| `canvas.edgeCreated` | a user drew a connection (after the `onEdgeCreated` listeners) | canvasId, edgeId, source, target, kind, slot | microtask |
| `node.statusChanged` | a card's status moved: the run registry announces the LIVE moves of every card a run names (`queued` at create, `running` at start; a terminal status only for a run created with `settles:false`) with `recorded:false`; a settle announces the outcome with `recorded:true` after `lastRun` is written (a generation batch: once per card, after the one `settleNodeRuns` write); nothing else announces a card's status (the canvas store's patch commit does not). Ctx `{ canvasId, nodeId, runId }` (`NodeStatusChangedPayloadSchema`; `status` is a NodeStatus - an old card word is refused) | nodeId, status, runId?, recorded? | microtask |
| `work.pendingChanged` | pending work (+/−) — feeds the status-bar counter (`appStore.queuePending`) | delta, reason: ingest / gen | **sync** |
| `ingest.dropped` / `ingest.probed` | files entered the pipeline / one probe finished | count · nodeId, ok, ms, cached?, error? | microtask |
| `terminal.entry` | a line was written to the Terminal | id, level, tag (never the text) | microtask |
| `run.created` | the registry opened a run (`createRun`) — always `queued` | runId, kind, label, pluginId?, nodeId?, canvasId?, commandId?, lane?, verb? | microtask |
| `run.statusChanged` | a legal transition happened (`transition`) | runId, status, error? (plain `{ code, message, detail? }`) | microtask |
| `run.progress` | the owner / transport enriched a run (`progress`) — also the heartbeat behind `stalled` | runId, pct?, note? | throttled 100 ms per run, flushed before `run.finished` |
| `run.finished` | a run reached a terminal status | runId, kind, status, waitedMs, durationMs, error? | microtask |
| `engine.modeChanged` | `setEngineMode` switched placeholder ⇄ flow | mode | microtask |
| `studio.poolChanged` | the set of READY media (videos, images, audio cards) on the open canvas changed — the pool; consumers re-read `ctx.media.pool()`; a plugin must NEVER emit this event itself | canvasId, nodeIds (sorted) | throttled 100 ms per canvas, flushed on switch |
| `media.urlMinted` | the URL cache minted the FIRST object URL for a blob-store key | key, bytes | microtask |
| `media.probeCached` | a dropped file was hydrated from the probe cache — no decoder touched | cacheKey, posterKey, nodeId? | microtask |
| `media.urlReplaced` | `prime(key, blob, replace=true)` swapped (and revoked) the URL of a key — mounted consumers re-resolve | key | microtask |
| `plugin.activated` | `kernel/plugins/host.ts` — a plugin's `activate(ctx)` returned | pluginId, version; ctx `pluginId` | microtask |
| `plugin.failed` | `kernel/plugins/host.ts` — `activate(ctx)` threw: the plugin is marked `failed`, its partial registrations are cleaned, boot continues | pluginId, error `{ code, message, detail? }`; ctx `pluginId` | microtask |
| `plugin.deactivated` | `kernel/plugins/host.ts` — after the author's Deactivate and every tracked disposer ran | pluginId; ctx `pluginId` | microtask |
| `plugin.installed` | `kernel/plugins/installed.ts` — an installed plugin was discovered for the first time, installed / replaced via `plugins.install`, or reloaded | pluginId, version, origin: "appData"; ctx `pluginId` | microtask |
| `plugin.disabled` | `setEnabled(id, false)` marked the plugin `disabled` (the toggle, a consent decline, a changed-code replace, and the end of every uninstall) | pluginId; ctx `pluginId` | microtask |
| `settings.changed` | `kernel/services/settings.ts` — a setting was set; the VALUE is never in the payload (C30) | pluginId, key | microtask |
| `theme.changed` | `theme.set` applied a theme, or the host fell back to the default theme because the plugin owning the active theme deactivated | id | microtask |
| `docsHub.indexed` | the docs-hub plugin (re)built the documentation index: at activation and on every `plugin.*` change | count, groups `[{ id, title, pages }]` — counts and titles only, never markdown bodies; ctx `pluginId: "docs-hub"` | microtask |
| `plan.changed` | the production plugin stored a write to a plan of record (`repo.ts`, after the IndexedDB put): the plan record, its takes, its marks, its gates, or one of its notes was answered or closed | planId, what: `plan` / `takes` / `marks` / `gates` / `notes`; ctx `pluginId: "production"` | microtask |
| `plan.noteAdded` | the production plugin stored a new note (`repo.ts` `addNotes`): a person's or a client's note, a redo mark's words, an agent's note, a faulty reference's check note — an agent's notice | projectId, planId?, slotId?, takeId?, noteId; ctx `pluginId: "production"` | microtask |
| `plan.noteChanged` | a note was answered or closed (`repo.ts` `updateNote`) | projectId, planId?, noteId, state: `open` / `answered` / `done`; ctx `pluginId: "production"` | microtask |
| `plan.briefChanged` | a person stored the project's brief, or a reference ad was added or filled in | projectId, what: `brief` / `refAds`; ctx `pluginId: "production"` | microtask |
| `check.verdict` | the verify plugin stored a verdict of a real take (`runner.ts`, after the IndexedDB put; examples never emit it) | planId, takeId, checkId, answer: `PASS` / `FAIL` / `UNSURE` / `NOT_CHECKED`; ctx `pluginId: "verify"` | microtask |
| `worker.statusChanged` | an OS worker's lifecycle moved; `state` is one of `starting` (spawned, no hello yet), `running` (hello / heartbeats resumed), `unresponsive`, `crashed` (restarting), `dead`, `unavailable`. The raw supervisor traffic rides the TAURI events `worker://event` / `worker://metrics`, never the hub — this is the one hub-visible summary; a scan run wears the unresponsive verdict as its RunRecord flag | workerId, state | microtask |
| `spend.changed` | the spend book moved for a project: a person approved (`spend.approve`, or a yes at the click) or revoked an amount, or the bus's spend gate held, settled or released a paid command's quote (`SpendChangedPayloadSchema`) — re-read `spend.list` | projectId (null = no project was open) | microtask |

## The log bridge

`src/state/logBridge.ts` subscribes ONCE to `*` and to the kernel action log on the app's behalf and writes every event and every command into the Terminal at debug level, except the names in `SKIPPED_EVENTS` (`terminal.entry`, `command.dispatched` / `completed` / `failed`, `run.progress`, `canvas.changed`, `media.urlMinted`, `work.pendingChanged`, `worker.statusChanged` — each has its own line elsewhere or fires too often). Two consequences for event authors: a plugin's own event shows up in the Terminal with its payload (bounded to 2000 characters) — keep secrets out of payloads, as C30 already demands — and a high-frequency event should be throttled or listed in `SKIPPED_EVENTS`, or it floods the log. Command failures reach the Terminal through the Terminal store's own `command.failed` subscription (warn for a caller's mistake, error otherwise). See the Terminal plugin's docs for the topics and filters.

## What `canvas.changed` means

`canvas.changed` (`reason: "store"`) means "**the open canvas's content changed**": the store's `rev` moved, and `rev` counts content only. The store's one `setState` derives it from `contentDiff` (`src/state/contentRev.ts`): one bump per write that changed a node's or an edge's content, the node order, the name or the project — an add, a remove, a reorder, a drag END, a data / type / size change, a rename, an undo or a redo. Session state never moves it: a selection click, `selectAll` / `clearSelection`, a React Flow measurement, a drag frame (`dragging: true`), an edge remap with equal content or a viewport pan or zoom (`setViewport` writes only the viewport — the controller saves it on its own slow timer). The payload names no nodes; read the graph for what changed. It is gated on a stable id, so the `createCanvasStore()` test factory and `loadDoc`'s rev reset never emit; a pending throttled change is flushed the moment the canvas switches, so it always arrives before the next canvas's `canvas.opened`. Still: always key on `payload.canvasId`, never on "the current canvas".

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| Listeners run in a microtask | they always see the store already updated; the emitter finishes first | synchronous delivery (a listener would see a half-updated store) |
| `work.pendingChanged` is synchronous | its consumer is a counter (`queuePending`) that the status bar and tests read right after an await | a microtask (stale counts) |
| Payloads are plain data: ids, keys, `MediaHandle`s | events cross the gateway and the Terminal; bytes would be copies (I4) | Blobs, Dates, class instances, React Flow objects |
| `assertPayloadSerializable` runs on every emit in DEV, at CALL time for throttled emits | a bad payload fails a test, not a user; the blame lands on the call site | production checks; checking inside the timer callback |
| Per-pointer-move sources use `emitThrottled` (trailing edge, keep-last, one timer per key) | a drag fires per frame (C9) | raw emits per frame |
| Throttle keys follow `name:<id>` and never carry two names | keep-last replaces the name too — a shared key would drop one event | shared keys |
| A throwing listener is contained | one bad plugin listener must not stop the rest (C29) | letting it propagate |
| `on()` disposers are idempotent | a double-called disposer must not tear down a LATER subscription under the same pattern | a plain delete |
| `canvas.changed` means "the content changed" (`rev` counts content only), is gated on a stable id and flushed on a canvas switch | the store diffs content per write in one O(N + E) identity scan, so a selection or a drag frame never announces or autosaves; the flush keeps attribution right and ordering before the next `canvas.opened` | "rev moved" on every selection click and measurement; letting the throttle fire after the next open |
| A viewport move does not bump `rev` | a pan is not a content change; no autosave burst, no `canvas.changed` per frame | rev on every pan |
| `canvas.saved` names the node ids the save carries (`dirtyNodes` / `removedNodes`, from `contentDiff` against the content as last saved) | a listener (an agent, a future per-node store) learns what changed without diffing the document itself; a view-only save carries empty lists | a bare count; the whole node list |
| Secret-looking keys with string values are refused (`SECRET_KEY_RE`) | a secret never rides an event, a log or a snapshot (C30) | trusting authors |
| `settings.changed` carries the key, never the value | a secret setting would otherwise leak through the hub | the value in the payload |
| A name in a core namespace that is not in `EVENT_NAMES` warns in DEV | typos surface; plugin namespaces stay free | a hard error (plugins add names) |
| The catalog is drift-tested against `EVENT_NAMES` | docs currency (I14) | trusting hand edits |
| The log bridge narrates every event once, at debug level, skipping `SKIPPED_EVENTS` | everything shows in the Terminal; the ring evicts non-errors first so chatter never evicts an error | bridging `*` at info level; ad-hoc logging per feature |
| `studio.poolChanged` is emitted by the canvas store's graph index only (`src/state/canvasIndex.ts`, compared on structure changes), ids only | one source of truth for the pool; a plugin re-emitting it would loop | plugins emitting it; handles in the payload |
| `run.progress` is flushed before `run.finished` | a trailing note must never land after the end (F12) | letting the timer fire late |
| The `onEdgeCreated` listeners run before hub subscribers of `canvas.edgeCreated` | the slot logic (evictions) must settle inside the same snapshot as the new edge (pinned by `tests/canvasEvents.test.ts`) | one delivery path |
| `worker.statusChanged` is the ONE hub summary of worker traffic | raw NDJSON traffic would flood the hub and the Terminal | bridging `worker://event` wholesale |
| `spend.changed` names the project only | approvals and holds are the book's (`spend.list` reads them); an event that carried amounts would be a second, stale copy | the approval list in the payload |

## Correlation

`dispatch → handler ctx → generateImages/Videos({ctx}) → GenerateRequest.ctx → engine openRun (adds runId) → JobOptions.ctx → term.withCtx(ctx)` — every queue narration line carries `{commandId, nodeId, runId}`, and `formatEntry` appends the ids. The `run.*` events carry the same ctx, so a run, its command and its card can be joined from any side (see [runs-and-processes.md](runs-and-processes.md)). One connection has TWO delivery paths by design: `onEdgeCreated` (genFeature's slot logic) runs before hub subscribers of `canvas.edgeCreated` — pinned by `tests/canvasEvents.test.ts`.
