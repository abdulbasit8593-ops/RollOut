---
name: bcv-handbook-events
description: The B-Roll Canvas event hub — the catalog with payloads and delivery modes, how to subscribe (patterns, microtask semantics, containment) and emit (plain data only, throttling), and the canvas.changed warning; use when emitting or subscribing to kernel events.
---

# Events — the only door out

An **event** is a plain-data envelope announcing something that already happened. Anyone may subscribe; nobody may mutate through an event. The hub is `src/kernel/events/hub.ts` (Phase 3); the shapes are `src/kernel/protocol/events.ts` (Phase 1).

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
- Exception: `work.pendingChanged` is delivered **synchronously** (its consumer is a counter read right after awaits).
- A throwing listener is contained (`console.warn`) and never stops the others (C29). `off()` unsubscribes (idempotent).
- `listenerCount(pattern)` counts registrations under that exact pattern key — `listenerCount("canvas.saved")` is 0 even while a `canvas.*` subscriber would receive it.
- **Never bridge `"*"` into the Terminal** — it would evict real errors from the 600-entry ring (C17).

## Emitting

```ts
import { emit, emitThrottled } from "src/kernel/events/hub";
emit("canvas.saved", { canvasId, rev }, { canvasId });                     // plain data only
emitThrottled(`canvas.changed:${id}`, "canvas.changed", payload, ctx, 100); // bursts: keep-last, ≤1 per window per key
```

Payloads carry ids, keys and `MediaHandle`s — never bytes, Dates, Maps, class instances, or React Flow node/edge objects (`assertPayloadSerializable` runs on every emit in DEV — `emitThrottled` validates at CALL time, so the blame lands on the call site — and fails the test that tried). Anything that fires per pointer move MUST go through `emitThrottled` (C9). Throttle keys are a global caller-owned namespace and keep-last replaces the *name* too — never reuse one key for two event names; follow the `canvas.changed:${canvasId}` convention. Register app-side sources at module evaluation in a module tests already import — there is no kernel bootstrap in vitest.

## Catalog (live events — Phases 3–5; `tests/eventsCatalog.test.ts` fails when an `EVENT_NAMES` entry is missing here)

| Name | Fires when | Payload | Delivery |
| --- | --- | --- | --- |
| `command.dispatched` / `command.completed` / `command.failed` | the bus starts / finishes / rejects a command | id, name, source, undo, durationMs, error? | microtask |
| `canvas.changed` | **the store's `rev` moved** (throttled ~10/s per canvas, `reason:"store"`), or a canvas was edited in storage (`"safe-delete"`, `"docs-build"`) | canvasId, rev?, reason | throttled (store) / microtask (handlers) |
| `canvas.saved` | autosave wrote — after the IndexedDB put | canvasId, rev, nodes, edges, ms | microtask |
| `canvas.opened` | `openCanvas` loaded a document into the store | canvasId, name, nodes | microtask |
| `canvas.edgeCreated` | a user drew a connection (after the legacy `onEdgeCreated` listeners) | canvasId, edgeId, source, target, kind, slot | microtask |
| `node.statusChanged` | a result card or asset moved in its lifecycle | nodeId, status, genId?, batchId? | microtask |
| `work.pendingChanged` | pending work (+/−) — feeds the status-bar counter | delta, reason: ingest/gen | **sync** |
| `ingest.dropped` / `ingest.probed` | files entered the pipeline / one probe finished | count · nodeId, ok, ms, error? | microtask |
| `terminal.entry` | a line was written to the Terminal | id, level, tag (never the text) | microtask |
| `run.created` | the registry opened a run (`createRun`) | runId, kind, label, pluginId?, nodeId?, canvasId? | microtask |
| `run.statusChanged` | a legal transition happened (`transition`) | runId, status, error? (plain `{code, message}`) | microtask |
| `run.progress` | the owner/transport enriched a run (`progress`) — also the heartbeat behind `stalled` | runId, pct?, note? | throttled 100 ms per run, flushed before `run.finished` |
| `run.finished` | a run reached a terminal status | runId, kind, status, waitedMs, durationMs, error? | microtask |
| `engine.modeChanged` | `setEngineMode` switched placeholder ⇄ flow | mode | microtask |
| `studio.poolChanged` | the set of READY videos on the open canvas changed (the Studio pool, Phase 5; first consumer: the Studio plugin since Phase 9 — it re-reads `ctx.media.pool()`; a plugin must NEVER emit this event itself) | canvasId, nodeIds (sorted) | throttled 100 ms per canvas, flushed on switch |
| `media.urlMinted` | the URL cache minted the FIRST object URL for a blob-store key (Phase 5) | key, bytes | microtask |
| `media.probeCached` | a dropped file was hydrated from the probe cache — no decoder touched (Phase 5) | cacheKey, posterKey, nodeId? | microtask |
| `media.urlReplaced` | `primePosterUrl(key, blob, replace=true)` swapped (and revoked) the URL of a key — mounted consumers re-resolve (Phase 5) | key | microtask |
| `plugin.activated` | `kernel/plugins/host.ts` — a plugin's `activate(ctx)` returned (Phase 7) | microtask | `{ pluginId, version }`; ctx `pluginId` |
| `plugin.failed` | `kernel/plugins/host.ts` — `activate(ctx)` threw: the plugin is marked `failed`, its partial registrations are cleaned, boot continues (Phase 7) | microtask | `{ pluginId, error: { code, message, detail? } }`; ctx `pluginId` |
| `plugin.deactivated` | `kernel/plugins/host.ts` — after the author's Deactivate and every tracked disposer ran (Phase 7) | microtask | `{ pluginId }`; ctx `pluginId` |
| `settings.changed` | `kernel/services/settings.ts` — a setting was set (Phase 7); the VALUE is never in the payload (C30) | microtask | `{ pluginId, key }` |
| `theme.changed` | the theme registry applied a theme (`theme.set`, Phase 7) | microtask | `{ id }` |
| `plugin.installed` | `kernel/plugins/installed.ts` — an installed plugin was discovered for the first time, installed/replaced via `plugins.install`, or reloaded (Phase 8) | microtask | `{ pluginId, version, origin: "appData" }`; ctx `pluginId` |
| `plugin.disabled` | `kernel/plugins/host.ts` — `setEnabled(id, false)` marked the plugin `disabled` (reached via the toggle, a consent decline, a changed-code replace, and at the end of every uninstall) (Phase 8) | microtask | `{ pluginId }`; ctx `pluginId` |
| `docsHub.indexed` | the docs-hub plugin — the documentation index was (re)built: at activation and on every `plugin.*` change (Phase 8) | microtask | `{ count, groups: [{ id, title, pages }] }` — counts and titles only, never markdown bodies; ctx `pluginId: "docs-hub"` |
| `worker.statusChanged` | the worker wiring — an OS worker's lifecycle moved; `state` is one of starting (spawned, no hello yet), running (hello / heartbeats resumed), unresponsive, crashed, dead, unavailable (Phase 11). The raw supervisor traffic rides the TAURI events `worker://event` / `worker://metrics`, never the hub — this is the one hub-visible summary, and the scan run wears its unresponsive verdict as the RunRecord flag | microtask | `{ workerId, state }` |

## The log bridge (FP3-2)

`src/state/logBridge.ts` subscribes ONCE to `*` and to the kernel action log on the app's behalf and writes every event and every successful command into the Terminal at debug level (see the Terminal plugin's docs for the full list and the skipped chatter). Two consequences for event authors: a plugin's own event shows up in the Terminal with its payload (bounded to 2 KB) — keep secrets out of payloads, as C30 already demands — and a high-frequency event should be throttled or listed in `SKIPPED_EVENTS`, or it floods the log.

## The `canvas.changed` warning

`canvas.changed` means "**rev moved**", not "content changed": selection clicks, rename, viewport pans, the `refreshEdges` rAF and hydration all bump `rev` (and `selectAll`/`clearSelection` do NOT — C6 asymmetry). Phase 5 consumers must not treat it as a content signal. It is gated on a stable id, so the `createCanvasStore()` test factory and `loadDoc`'s rev reset never emit; a pending throttled change is flushed the moment the canvas switches, so it always arrives before the next canvas's `canvas.opened`. Still: always key on `payload.canvasId`, never on "the current canvas".

## Correlation

`dispatch → handler ctx → generateImages/Videos({ctx}) → GenerateRequest.ctx → engine openRun (adds runId) → JobOptions.ctx → term.withCtx(ctx)` — every queue narration line carries `{commandId, nodeId, runId}`, and `formatEntry` appends the ids. The `run.*` events carry the same ctx, so a run, its command and its card can be joined from any side (see `runs-and-processes.md`). One connection has TWO delivery paths by design: `onEdgeCreated` (legacy, genFeature's slot logic) runs before hub subscribers of `canvas.edgeCreated` — pinned by `tests/canvasEvents.test.ts`.
