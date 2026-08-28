---
name: bcv-handbook-events
description: The B-Roll Canvas event catalog, the EventCtx correlation ids, event-name rules for plugins, and the rule that payloads carry ids and handles but never bytes; use when emitting or subscribing to kernel events.
---

# Events — the only door out

An **event** is a plain-data envelope the kernel emits after something happened. Anyone may subscribe; nobody may mutate through an event.

```ts
EventEnvelope { id: "evt_…", name, ts, ctx?: EventCtx, payload }   // ctx is present only when given
EventCtx      { commandId?, runId?, nodeId?, canvasId?, projectId?, pluginId? }   // all optional strings
```

Both have zod schemas (`EventEnvelopeSchema`, `EventCtxSchema`) because Phase 10 sends them across a process boundary.

## Names

`namespace.nounPastTense` or `namespace.changed`, camelCase (`EVENT_NAME_RE`; `assertEventName` throws `BAD_EVENT_NAME`). The kernel's own names are the `EVENT_NAMES` tuple (`CoreEventName`, autocompleted); plugins emit under their manifest `namespace` (`weatherGen.fetched`) — `EventName` is open to any well-formed `a.b`, and `isKnownEventName` tells the hub whether to warn about an unknown one in dev. Subscriptions (Phase 3) accept an `EventPattern`: an exact name, `namespace.*`, or `*`.

## Catalog (Phase 1)

| Name | Fires when | Payload carries |
| --- | --- | --- |
| `command.dispatched` / `completed` / `failed` | the bus starts / finishes / rejects a command | command id, name, source, duration, error |
| `run.created` / `statusChanged` / `progress` / `finished` | a run is created / moves in the state machine / reports progress / ends | run id, kind, status, pct, note |
| `canvas.changed` | the canvas store's `rev` moved (throttled; includes selection and viewport moves — not "content changed") | canvas id, rev |
| `canvas.saved` / `opened` / `edgeCreated` | autosave wrote / a canvas was opened / a connection was drawn | canvas id, edge id |
| `node.statusChanged` | a result card's status changed | node id, status |
| `media.urlMinted` / `probeCached` | the media plane minted a URL / served a probe from cache | handle id, key |
| `plugin.activated` / `failed` / `installed` / `disabled` | plugin lifecycle | plugin id, error |
| `docsHub.indexed` | the Docs Hub rebuilt its index (the Documents tab owns the `docs` id) | counts |
| `work.pendingChanged` | the pending-work counter moved | delta |
| `terminal.entry` | a line was written to the Terminal | entry id, level, tag |

## The rule

**Payloads are plain JSON data: ids, keys and `MediaHandle`s.** `assertPayloadSerializable(payload)` throws `BAD_PAYLOAD` on bytes (Blob, ArrayBuffer, typed arrays), non-JSON values (Date, Map, Set, functions, bigint, class instances — call `toJSON()` first), React Flow node or edge objects (send the id), and circular references. A compact agent graph (`{ id, type, position, data }` with whitelisted data, `{ id, source, target }` edges) is plain data and passes. It is used in tests and as the hub's dev-mode guard (Phase 3).
