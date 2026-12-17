# 4. The kernel: commands, events, runs and card status, media handles, registries and the plugin host

## Purpose

The kernel is the small core of B-Roll Canvas that every other part talks through. It lives in `src/kernel/` and it does seven jobs:

1. It is the **one door in**: every user action is a *command* on one bus.
2. It is the **one door out**: every change is an *event* on one hub.
3. It is the **one bookkeeper for slow work**: every generation, probe, transcription or scan is a *run* whose lifecycle the kernel guarantees.
4. It holds **the one truth about a card's status**: while a card works, its live state is its run in the run registry (memory only); how its last run ended is one field, `lastRun`, with exactly one writer (`settleNodeRun`).
5. It is the **one way to point at media**: a *handle* is a small record that says where the bytes live, never the bytes. Beside it sit the media plane's pure contracts (the job scheduler, the playback clocks, the picture keys).
6. It keeps the **registries** that hold what plugins contribute: node types (with the card UI and geometry their manifest declares), key surfaces, tabs, panels, themes, settings, Inspector sections…
7. It is the **plugin host** that hands each plugin its one context object and cleans up after it.

What we are trying to achieve:

- Agents must be able to drive the whole app, so every action has a name and a schema.
- Plugins, including our own tabs, must be able to extend the app without editing core, so the core reads registries, never literals.
- Nothing may lag, so events are plain data, bursts are throttled, no byte ever rides an event, and a run's progress never writes the canvas document.
- A card's status must be honest after a reload, an undo or a canvas switch, so live state never sits in saved data and the outcome has one writer that knows which canvas the card lives on.
- A key press must have exactly one owner, so key tables are registered *surfaces* walked by one rule.
- The canvas must draw hundreds of cards smoothly, so a card's size and its port positions are pure maths over its manifest, known before React Flow ever renders it.
- A plugin author must not be able to forget the basics, so the SDK stamps the plugin id on every log line, gives every unit of work a run, and removes every registration on deactivate.

How we achieved it: **schema first**. Every command, event, run, status, handle and manifest is a zod schema with a `.describe()` on every field, and the UI, the command palette, the agent tools and the Docs Hub all read those schemas. The kernel modules are pure TypeScript with no React, no Tauri and no store imports. Everything app-shaped (the undo snapshot, the availability probes, the blob store, the file system, the canvas store a settle writes into, the DOM half of the key router) is **injected** by small wiring files in the app folders. Registries hand back a *disposer* for every registration; the host keeps them and runs them in reverse on deactivate. The result runs unchanged in Node (vitest) and in the WebView.

## Words you need

| Term | Meaning |
| --- | --- |
| kernel | the `src/kernel/` folder: the protocol, the bus, the hub, the run registry, the card-status writer, the media contracts, the registries, the host and the services |
| protocol | `src/kernel/protocol/`: the zod schemas and tiny helpers every wire shape is built from |
| schema (zod) | a runtime description of a value's shape; `.describe()` strings on every field are what agents and forms read |
| command | a named, schema-checked function the kernel runs for someone: `namespace.verbObject` (`canvas.connect`) |
| command bus | `src/kernel/commands/bus.ts`: looks a command up, checks it may run, validates params, runs the handler, logs the outcome |
| dispatch | the one call that runs a command: `dispatch(name, params, { source })` |
| invocation / result | the two envelopes of one call: what went in (`CommandInvocation`) and what came out (`CommandResult`) |
| undo mode | what a command promises about undo: `none` (never snapshots), `internal` (its body snapshots once), `boundary` (the bus snapshots first) |
| snapshot | one entry on the canvas undo stack; one user action = one snapshot |
| availability | `always` / `projectOpen` / `canvasOpen` — whether a command may run right now, answered by injected probes |
| risk label | what a command may do to the world: `read` (it only looks — it leaves no audit line), `change`, `spend` (it may cost credits — the spend gate) or `outward` |
| credits | the provider's money: what a paid request costs |
| quote | a paid command's price for one call, worked out before it runs: `PriceQuote { amount (null = not known), unit: "credits" \| "usd", items, simulated?, planId? }` |
| price unit | what an amount is counted in (`PRICE_UNITS`): `credits` (a provider's own credits, the default) or `usd` (US dollars); a quote draws only on approvals of its unit |
| spend gate | the bus step that runs a `spend` command only inside an amount a person approved |
| spend book | `src/kernel/spend/spendBook.ts`: the session's approvals and what is used and held from them; one per bus (`bus.spend`, `kernel.spend`) |
| approval | an amount (in credits or usd) a person approved for the open project (or one plan of it); a budget an agent's paid commands draw on |
| ledger | `src/kernel/spend/ledger.ts`: the append-only record of money moves (approve, revoke, hold, settle, release) and paid requests (intent, sent, outcome), in the `ledger` store of `broll-kernel`; it survives a restart |
| request number | a paid request's own key (`GenRequest.requestKey`); its intent is written in the ledger before the request leaves |
| unfinished request | an intent with no outcome line: the app does not know how it ended; a person asks the provider (`spend.resolve`) |
| hold | the part of an approval a running paid command reserved: settled (used) when it finishes, released (free again) when it fails |
| source tag | who dispatched: `ui`, `keyboard`, `agent`, `plugin`, `system`; `agent` is what the ⚡ badge keys off |
| action log | the kernel's ring of the last 200 command outcomes, successes and failures, with a bounded summary of the params |
| event | a plain-data envelope announcing something that already happened; nobody mutates through an event |
| event hub | `src/kernel/events/hub.ts`: `emit` (microtask), `emitSync`, `emitThrottled`, `on(pattern)` |
| throttle | at most one delivery per window per key, the last payload wins — how bursts stay cheap |
| pending work | the synchronous counter stream `work.pendingChanged` behind the shell bar's busy number |
| run | one unit of slow work with a guaranteed lifecycle: `queued → running → done / failed / cancelled / interrupted` |
| run registry | `src/kernel/runs/runRegistry.ts`: creates runs, enforces transitions, emits `run.*`, answers "which run is this card's?", keeps the last 100 finished |
| RunRecord / RunView | the record the registry keeps (ids and strings, plus a `cancel` function) / the plain copy it hands out (with `cancellable`, `stalled` and, for a queued run, `ahead`) |
| heartbeat / stalled | any transition or progress call is a heartbeat; `stalled` = running with no beat for two minutes — a flag, never a status |
| unresponsive | a stored FLAG on an active run that rides an OS worker whose heartbeats stopped; the run's owner sets and clears it |
| runKey | the fingerprint of a generation request (app model id + test mode + engine mode + prompt + refs…) that powers the "you generated this before" hint |
| node status | a card's one status word: its active run's status, else its `lastRun`'s, else `idle`. `NODE_STATUSES` = `idle` + the six run statuses; anything else reads `unknown` |
| live (run) | a card is live while an active run names it; its live state (queued, running, progress, queue position, flags) exists only in the run registry |
| `nodeIds` | every card whose live status a run IS (a ×4 generation names its four result cards; a generator is never in it) |
| captured canvas | the `canvasId` a run on cards records when it starts; the outcome is written there even if the user switched canvases |
| BUSY | the error a second run on a card that already has an active run gets ("This card is already working.") |
| lane | a queue whose members wait on each other (`gen`, `ingest`, `worker:python-worker`); a queued run's `ahead` is the number of earlier active runs in its lane |
| verb | the running word a card shows ("Generating", "Reading", "Transcribing"); absent = "Running" |
| `started()` | the owner's call that moves a queued run to running when the work really begins (a worker's `started` line, a queue slot opening) |
| `lastRun` | the terminal outcome a card keeps: `{ status, at, runId?, kind?, error?, code?, note?, resultNodeId?, wrote? }` (`LastRunSchema`) |
| settle | writing a card's outcome: `settleNodeRun` / `settleNodeRuns` — the one terminal writer (`src/kernel/runs/nodeOutcome.ts`) |
| sink | the app object the settle writes through (`src/state/nodeOutcomeSink.ts`): the open canvas's store, or a closed canvas's stored document |
| canvas lane | `onCanvasLane` (`src/state/canvasLane.ts`): one promise chain every canvas load / save in the app runs on |
| run-owned keys | `lastRun`, `needsProbe`, `unreadable` (`RUN_OWNED_KEYS`): node-data keys only the settle writes |
| retired keys | `status`, `progressPct`, `progressNote`, `lastRunAt`, `lastResultNodeId` (`RETIRED_NODE_KEYS`): keys no card carries |
| orphan rule | a manifest's `ui.status.orphan: "interrupted"`: a card born for a run, with no media, no run and no outcome, reads Interrupted |
| `nodeRunView` | the pure fold (`src/kernel/runs/nodeView.ts`) of a card's run and `lastRun` into the one view every surface reads |
| executor | the code that runs a plugin-contributed node type inside a kernel run; it returns a `NodeRunResult` |
| `NodeRunResult` | what an executor hands back: `{ note?, resultNodeId?, patch?, value? }` — the host writes the first three into the outcome and returns `value` to the caller |
| media handle | `{ src: "blob", key }`, `{ src: "file", path }` or `{ src: "ephemeral", url }` — where bytes live, never the bytes |
| media ready | `isMediaReady(node)`: the card names its bytes, its metadata has been read (no `needsProbe`) and it is not broken (no `unreadable`) — a fact, not a status word |
| blob store | the IndexedDB store of media bytes and pictures; keys are opaque strings that nest (`poster:genvid:<id>`, `thumb:poster:…`) |
| URL cache | one object URL per blob key per session, never revoked — why tab switches feel instant |
| probe cache | facts about a dropped file (duration, size, poster) keyed on `path + size + mtime`, so a re-drop never decodes |
| media scheduler | `src/kernel/media/scheduler.ts`: the one prioritised, bounded queue of derived-media jobs (thumbnails, waveforms, graded pictures); surfaces *declare needs*, never start work |
| need / owner | what a component asks the scheduler for, under a name (its owner) that declaring again replaces and releasing drops |
| play clock | `src/kernel/media/playClock.ts`: a playhead as a plain signal with one driver at a time (`clocks.inspector`, `transport`, `hover`) |
| video slot | a mounted `<video>`; every mount site reports one, so `activeVideoSlots` is a real instrument |
| pool | every ready video, image and audio card of the open canvas as handles + facts — the Studio's feed |
| MediaService | the one door to media for plugins and agents: handle in, URL / poster / facts / stats out |
| registry | a kernel map with `register` (returns a disposer), `list`, `subscribe`; the shell renders registries, never literals |
| manifest | plain JSON describing a plugin, a node type, a data type or a setting; strict — a typo is an error |
| node type / data type / port | what a card is / what flows through a handle / one handle with a data type, a direction and a capacity |
| capacity | how many edges a port keeps: `1` (a new edge evicts the old one) or `"many"` |
| verdict | `connectionVerdict(...)`: the one legality rule for a new edge — `{ valid, reason, kind, targetHandle, slot }` |
| predicate | a code rule a manifest refers to by id (a JSON manifest cannot hold a function) |
| alias | an old node-type id that resolves to a current manifest for one release, invisible to listings |
| node UI contract | the `ui` section of a node-type manifest (`src/kernel/protocol/nodeUi.ts`): size, header, status, media, ports, badges, tags, the still and live bodies |
| size policy | `ui.size`: how big the card's box is — `fixed`, `media` (equal area), `buckets`, `width`, `auto` or `switch` |
| still body / live body | the pure, cheap drawing of a card (`ui.still`) / the interactive one shown while the card is selected, hovered or edited (`ui.component`) |
| node geometry | `src/kernel/registry/nodeGeometry.ts`: the pure maths of a card's box (`sizeFor`), its body (`bodyRect`) and its ports (`portLayout`) |
| ghost port | a port whose `activeWhen` condition is false: it keeps its slot and anchor but is invisible and not connectable |
| chips function | a pure function registered in code by id (`registerChipsFn`) that returns a card header's chips; a manifest names it in `ui.header.chipsFn` |
| node facts / `ext` | per-card facts the canvas graph index derives; a plugin adds its own under `facts.ext[<id>]` through `ctx.nodeFacts.register` |
| key surface | a region of the app with its own key table (the canvas, the Studio strip, the Library preview…); its DOM root carries `data-surface="<id>"` |
| binding | one row of a surface's key table: a match, a repeat policy and exactly one of `run` / `hold` |
| active surface | the surface of the last pointerdown or focusin; every key that is not pointer-routed belongs to it |
| modal (keys) | a key table pushed on top of every surface while a dialog, palette or viewer is open |
| chain | the walk a key takes: the owner surface, the parents it declared (`extends`), the tab root, `app` — never a sibling |
| contribution | something a plugin adds through its context: a tab, a panel, a node type, a theme, a command, a key surface… |
| plugin host | `src/kernel/plugins/host.ts`: registers plugins, activates them in order, builds each context, contains failures |
| PluginContext (`ctx`) | the one object a plugin receives; there is no other door into the app |
| disposer | a function that undoes one registration; the host runs every disposer on deactivate |
| citizenship contract | the three things the SDK guarantees for every plugin: attributed Terminal lines, kernel-owned runs, docs from the manifest |
| core plugin | a plugin compiled into the app (Processes, Prompts, Settings, Terminal, Docs Hub, Studio, Library, Google Flow, Python models, Sequence node) |
| installed plugin | a folder under `<appData>/plugins/<id>/` with `plugin.json`, one `ui/bundle.js`, `docs/` — behind a per-version consent screen |
| consent | the user's explicit yes for one plugin version; no plugin code runs before it |
| `globalThis.BCV` | the frozen SDK global a bundle uses for React, the media URL hook, the per-card status read and the card media layer |
| settings service | declarative settings: a manifest's `SettingSpec[]` drives the form, the storage, `get` / `set` / `require` and the `CONFIG_MISSING` error |
| secret store | where secret values live: the OS keychain in Tauri, an unencrypted fallback that warns everywhere else |
| dangerous setting | a setting whose one value needs a typed confirm word (`SPEND`), and only the Settings tab may set it |
| KernelApi | `{ dispatch, on, getRuns, cancelRun, getSnapshot }` — the one object a gateway or a tool layer talks to |
| kernel snapshot | `getSnapshot()`: the one JSON that says where the app is (project, graph with derived card status, runs, engine, queue, media stats) |
| kernel database | `broll-kernel`, a versioned IndexedDB with the probe cache, settings, the fallback secrets, plugin state, recipes and history |
| factory reset | close every registered database connection, then delete every database on the one list; "blocked" is reported, never mistaken for done |
| folder rule | nothing under `src/kernel/` may import React, React Flow, Tauri, zustand or an app folder — a test greps every kernel file |
| injection / adapter | the kernel receives app behaviour as functions (`BusHooks`, `HostDeps`, `NodeOutcomeSink`, `PluginFs`, `AgentTransport`, `WorkerTransport`…) instead of importing it |
| history provider | a surface that keeps its own past / future (the canvas, the Studio timeline); `history.undo` asks the provider of the active key surface |
| key action | a rebindable keyboard action with a namespaced id and a default combo; plugins register theirs through `ctx.keys` |

## How it works

### The shape of the kernel

```text
src/kernel/
  protocol/   ids · errors · status · events · media · commands · manifests · nodeUi · worker · libraryTypes   (schemas, no logic)
  commands/   bus.ts (dispatch)  actionLog.ts (ring of 200)
  events/     hub.ts (emit / on / throttle)  work.ts (pending-work stream)
  runs/       runRegistry.ts (the lifecycle)  nodeView.ts (a card's status, pure)  nodeOutcome.ts (the one terminal writer)
  media/      urlCache · probeCache · videoSlots · pool · mediaService · scheduler · playClock · pictureKeys
  registry/   nodeTypes · nodeGeometry · dataTypes · executors · ui · settingsSections · inspectorSections
              themes · history · surfaces · keyActions
  plugins/    context.ts (PluginContext)  host.ts (the host)  installed.ts (installed plugins)
  services/   settings · secrets · settingsIdb · kernelDb · databases · pluginDb · pluginStateIdb · history · historyIdb · recipesStore
  agent/      bridge.ts (the MCP router, transport injected)
  workers/    client.ts (the OS-worker task client, transport injected)
  docs/       docsIndex.ts (frontmatter, headings, search — pure)
  kernel.ts   createKernel → KernelApi (providers injected)

app-side wiring (the only files that hand the kernel its adapters):
  src/commands/registerCore.ts + hooks.ts + kernelWiring.ts        src/plugins/hostWiring.ts + installedWiring.ts + sdkGlobal.ts
  src/state/settingsWiring.ts + historyWiring.ts + nodeOutcomeSink.ts + canvasLane.ts
  src/media/mediaWiring.ts      src/shortcuts/coreSurfaces.ts + router.ts      src/agent/wiring.ts      src/worker/wiring.ts
```

Every kernel module exports a factory (`createCommandBus`, `createEventHub`, `createRunRegistry`, `createPluginHost`, `createMediaScheduler`, `createSettingsService`…) **and** an app singleton built from it (`commandBus`, `eventHub`, `runRegistry`, `pluginHost`…). Tests build their own instances; the app uses the singletons. That is why the whole kernel runs under vitest's Node environment without a DOM (I4, C22).

### The protocol package — schema first

[src/kernel/protocol/](../../src/kernel/protocol/index.ts) holds the shapes and nothing else:

| File | What it defines |
| --- | --- |
| `ids.ts` | `newId(prefix)` (the app's one id factory) and the kernel's prefixes `cmd`, `run`, `evt`, `plg` |
| `errors.ts` | `KernelError { code, message, detail?, next?, meaning?, charged? }` — `code` is SCREAMING_CASE, `message` is short and never contains the code, `detail` says what to do next; the optional fourth argument `{ next?, meaning?, charged? }` is the agent's guidance (chapter 17's one error shape) and rides `toJSON()` only when set; `toKernelError` adopts anything with a string `code` by duck-typing, so a transport keeps its own error class |
| `status.ts` | the whole status vocabulary of the app: `RUN_STATUSES`, `LEGAL_TRANSITIONS`, `assertTransition` (throws `BAD_TRANSITION`), `isTerminal`, `TERMINAL_RUN_STATUSES`, `NODE_STATUSES` (`idle` + the six run statuses), `LastRunSchema`, `RUN_OWNED_KEYS`, `RETIRED_NODE_KEYS` |
| `events.ts` | `EVENT_NAMES` (the catalog of thirty core events), `EventCtx` (correlation ids), `EventEnvelope`, `makeEvent`, the payload schemas `NodeStatusChangedPayloadSchema` and `CanvasSavedPayloadSchema`, `assertPayloadSerializable` and `SECRET_KEY_RE` |
| `media.ts` | `MediaHandleSchema` (three variants), `MediaMetaSchema` (kind, duration, size, average colour, poster key, content hash, tags, categories), `handleId` |
| `commands.ts` | `CommandSpec`, `CommandInvocation`, `CommandResult` (a discriminated union — `ok: true` with an optional `value`, or `ok: false` with an `error`), `describeCommand` → `CommandDescriptor` with the params as JSON Schema |
| `manifests.ts` | `PluginManifestSchema`, `NodeTypeManifestSchema` (whose `defaults` refuse any run-owned or retired key), `PortSpecSchema`, `DataTypeManifestSchema`, `SettingSpecSchema`, `DocsManifestSchema`, `parsePluginManifest` (every bad field named with its fix) |
| `nodeUi.ts` | the node UI contract `NodeUiSchema` (size, header, status, media, ports, badges, tags, `liveOn`, `frame`, `still`, `component`, `minimapColor`, `dock`), `DataCond` + `matchesCond`, the `Chip` type (with its `tile`), `NOTE_IN` — the annotation in-port an installed plugin's card may declare (no bundled manifest does) |
| `worker.ts` | the NDJSON worker wire (`hello`, `heartbeat`, `task`, `started`, `progress`, `result`, `log`, `shutdown`, `cancel`) and the supervisor events the WebView receives; the Rust structs mirror these and the cross-language hash fixtures are the drift gate |
| `libraryTypes.ts` | the Library's data model (`LibraryItem`, `LibraryRoot`, the sidecar manifest, filters, the embed contract) — protocol because core's seam and the Documents tab need the shape without importing the plugin |

Every object schema is `strictObject`, so a typo'd key is an error, not a silent drop. Every field has a `.describe()` because four readers depend on those strings: the command palette, `commands.list`, the MCP `describe_command` tool and the Settings form. A command's `params` must stay JSON-Schema-representable (no `z.instanceof`, no `z.custom`, no un-annotated transform) because `describeCommand` exports it with `z.toJSONSchema` in **input** mode, where a field with a `.default()` is optional for the caller.

### The command bus

`CommandSpec` is what a module registers: `name`, `title`, `description`, `params`, an optional `result`, `undo`, `availableWhen`, `agentVisible` and its `risk` (every registered command declares one — `tests/commandRisk.test.ts`). Registration throws `BAD_COMMAND_NAME` for anything but `namespace.verbObject`, `COMMAND_EXISTS` for a taken name and `BAD_COMMAND` for a spec labelled `risk: "read"` that declares an `undo` other than `none` or is `structural` (a read must change nothing, and its calls leave no audit line); it returns an unregister function.

**Life of a command** — the user clicks a card, then presses Ctrl+Z:

```text
keydown (capture) → src/shortcuts/router.ts, the ONLY key listener
  → the active surface is "canvas" (the last pointerdown) → its chain: canvas → tab:canvas → app
  → the app surface's binding app.undo answers { command: "history.undo", params: { surface: "canvas" } }
  → dispatch("history.undo", { surface: "canvas" }, { source: "keyboard" })
  1. lookup            unknown name → UNKNOWN_COMMAND, detail = the three closest names (closestNames, edit distance)
  2. availableWhen     hooks.availability() — projectOpen / canvasOpen answered by INJECTED probes (the kernel reads no store)
  3. params            spec.params.safeParse → BAD_PARAMS with z.prettifyError in the detail
  3b. risk: "spend"    the spend gate (only for a paid command — see below); a refusal ends here, before any event or snapshot
  4. command.dispatched on the hub (payload: id, name, source, pluginId?, undo)
  5. undo: "boundary"  → hooks.snapshot() first (the bus supports it; no core command declares it — see Decisions)
  6. handler(params, cctx)   cctx = { commandId, source, pluginId?, agent?, ctx, dispatch, emit, log }
                        a handler throw after a spend ticket with a price above 0 → the error says charged: "unknown"
                        the ACTIVE-command slot holds this command for the handler's SYNCHRONOUS window only
  7. result            spec.result.safeParse → BAD_RESULT when a declared result does not parse
  8. command.completed / command.failed on the hub; one ActionEntry appended to the action log — none for a
     risk: "read" command (a read leaves no audit line; a failed read still emits command.failed)
→ CommandResult { id, ok: true, value?, durationMs } | { id, ok: false, error, durationMs }   (never a throw)
```

The `history.undo` handler asks `focusedHistory(surface)` which undo provider owns that surface and undoes there — the canvas for the canvas surface, the Studio's history for the strip under the canvas or the Studio timeline — and tells the provider who asked (`undo({ source })`, the dispatch's source); a provider may refuse a source by throwing (the plan's history answers a person only). A failure anywhere becomes a value: hooks are wrapped so a throwing hook still yields a `CommandResult`, and a handler throw is normalised by `toKernelError` (a plain `Error` becomes `INTERNAL` with its stack as detail).

A key binding never changes anything itself. It answers a **command** (dispatched with `source: "keyboard"`, so it is logged and agent-reachable like a click) or a `local` action that touches view state only (video transport, focusing a field, closing a view panel — the exempt class in [commands.md](../handbook/commands.md)).

**The handler's context.** `cctx.dispatch(child, params)` runs a child command with `ctx.commandId` set to the parent's id, so every event and log line of the child correlates to the parent. `cctx.agent` is `{ session, role }` when an agent session dispatched the command (the agent door passes it in `DispatchOptions.agent`); a child inherits it. `cctx.emit(name, payload)` stamps the command's ids on the event. `cctx.log(level, text, detail)` writes a correlated Terminal line under the command's name.

**Undo modes and one snapshot per user action (I5).** `none` never snapshots — queries, view state, run control. `internal` means the body takes exactly one snapshot, and only when it really changed something (an unchanged prompt commit snapshots nothing). `boundary` makes the bus snapshot ahead of the handler; the machinery exists, but the roster test forbids it for core commands — bodies snapshot themselves. `noteSnapshot()` is the guard: `canvasStore.snapshot()` calls it, the bus counts snapshots taken inside the active command's synchronous window (the action log's `snapshotted` flag comes from that count, so the Actions chip offers Undo only for entries that really snapshotted), and in DEV it warns when a `boundary` command's handler snapshots on its own. The window is synchronous on purpose: an async handler that snapshots after an `await` (pickers, generation) is outside it, so nothing false-positives across overlapping commands.

**Source tags and the ⚡ badge.** `dispatch` defaults `source` to `ui`; the key router passes `keyboard`; a plugin's `ctx.commands.dispatch` stamps `plugin` plus its id; the agent tool layer ([src/agent/tools.ts](../../src/agent/tools.ts)) passes `agent`. The action log keeps the tag, and the Actions panel of the Terminal and the Processes tab render `⚡ agent` for it — a human can always see what an agent did. `agentVisible` is tool-layer metadata: `commands.list` filters on it and the agent's `dispatch` tool refuses a non-visible command; the bus itself never enforces it. A handler that must stay human-only checks `cctx.source === "ui"` itself (the `plugins.*` management commands, a dangerous setting's dangerous value, `engine.setMode` with test mode off, the Studio's `deleteSequence`, `export` and `play`; `spend.approve` / `spend.revoke` accept `ui` or `keyboard`). Money is the one place the bus itself looks at the source: the spend gate below asks a person only when the source is `ui` or `keyboard`.

**The action log.** [actionLog.ts](../../src/kernel/commands/actionLog.ts) is a ring of `ACTION_LOG_LIMIT` (200) entries: id, name, source, pluginId, timestamp, duration, ok / error, undo mode, `snapshotted`, the correlation ctx and a **bounded summary** of the params — `summarizeParams` cuts strings at 200 characters, arrays at 5 items and objects at depth 3, and replaces any string under a key matching `SECRET_KEY_RE` with `<secret>`. `entries()` returns the same array reference until the next change, so React reads it with `useSyncExternalStore`. `terminal.clear` never clears it: audit data lives in the kernel, not only in the Terminal (C17). A command labelled `risk: "read"` writes NO entry, success or failure (`isRead` in the bus): the ring, the durable history and the Terminal's "cmd" narration keep a person's decisions — a trust switch, a spend approval, a gate — instead of the reads the Storyboard, the briefing and agents poll with; a failed read still emits `command.failed`, so the Terminal still warns. The harness's reads and the core queries an agent polls are labelled (`plan.list` / `get` / `playbooks` / `stage` / `briefing` / `takeChain` / `validate`, `knowledge.list` / `get` / `stats` / `rulesFor` / `ruleKinds`, `check.list` / `verdicts` / `examples`, `spend.list`, `replay.status`, `graph.get`, `system.snapshot`, `commands.list`, `library.list` / `get`, `terminal.read`); a read is a promise that the command changes nothing, and registration holds it to the part the bus can see: a spec labelled `read` that declares an `undo` other than `none` or is `structural` is refused (`BAD_COMMAND`).

**Persistence.** The history service ([services/history.ts](../../src/kernel/services/history.ts), wired in [historyWiring.ts](../../src/state/historyWiring.ts)) subscribes to the action log and buffers new entries — tracked by entry **identity**, because a full ring never grows in length — then flushes once per 500 ms window into `broll-kernel`'s `actionHistory` store, capped at `HISTORY_CAP` (2000, FIFO). All writes ride one serialised promise chain with swallowed errors: dispatch never waits on IndexedDB and a failed write is a console note, never an exception. A `clear()` of the log discards the pending buffer, so a factory reset cannot re-persist ghosts.

**The duplicate-request rule.** Every Run click computes a `runKey` ([runKey.ts](../../src/plugins/gen-kit/runKey.ts): kind, the APP model id, `testMode`, `engineMode`, aspect, duration, mode, prompt and the sorted reference identities — never the wire model string). The key is stamped on the `RunRecord`; when a `done` run carries one, the history service upserts `${projectId}:${runKey}` into the `runKeys` store. The next identical request asks the injected seam (`configureGenHistory`) once, fire-and-forget, and shows a non-blocking toast with one **Show it** button — and generation proceeds either way, because generation is non-deterministic and skipping would be a lie.

**Registering core commands.** [registerCore.ts](../../src/commands/registerCore.ts) installs the bus hooks and calls one `register<Namespace>Commands(bus)` per file in [src/commands/defs/](../../src/commands/defs/canvas.ts); it is idempotent per bus (a `WeakSet`), because StrictMode runs effects twice (C2). `reg(bus, spec, handler)` ([define.ts](../../src/commands/define.ts)) infers the typed params from the zod schema. `run(name, params)` ([ui.ts](../../src/commands/ui.ts)) is what `.tsx` files call — dispatch plus a toast of the short message on failure; `hasCommand` / `commandTitle` let core offer a plugin's command without spelling its words. `src/commands/` is an app folder, not kernel: the definitions import stores, the controller and generation.

**The catalog is drift-tested.** [docs/handbook/command-catalog.md](../handbook/command-catalog.md) is generated from `commands.list`; [tests/commandCatalog.test.ts](../../tests/commandCatalog.test.ts) registers every core command on a fresh bus and fails when a name is missing from the page or the trailing count line is wrong, then activates every core plugin on a bare host and checks each plugin command appears marked `*(plugin: id)*` (I14). The events page has the same guard: [tests/eventsCatalog.test.ts](../../tests/eventsCatalog.test.ts) fails when an `EVENT_NAMES` entry is missing from [events.md](../handbook/events.md).

### The spend gate and the spend book

Some commands cost money: a generation sends a paid request to the provider, a 4K video download may be a priced upscale. Such a command is labelled `risk: "spend"` on its spec and carries a `price(params, ctx)` function; the rule it must obey (FR-PAY-03, NFR-SAFE-02) is that **no paid request goes out without an amount a person approved, shown to them as a sum before the yes**. Before this gate an agent could spend as soon as test mode was off (the open fault O-14).

The bus enforces it in one block, after the params parse and before `command.dispatched` ([gate.ts](../../src/kernel/spend/gate.ts), called from [bus.ts](../../src/kernel/commands/bus.ts)):

```text
quote = await spec.price(params, { projectId, canvasId, source, agent? })   no price / null / amount null = not known
  amount 0                         → run as usual (nothing is spent)
  dispatched by a paid parent       → draw on the parent's cover (gen.rerun → gen.run): one approval, one request
  a number the book can hold        → hold it → run → settle when the handler finishes / release when it fails
  else, source ui | keyboard        → hooks.confirmSpend(quote) — the "Approve spending" popup
        yes → re-price (a moved price is REJECTED) → approve exactly that amount → hold it for this run → run
        no  → REJECTED "Not approved."
  else (agent, plugin, system)      → NEEDS_APPROVAL, the quote as JSON in the detail
every approve / hold / settle / release / revoke → spend.changed { projectId }
```

The **spend book** ([spendBook.ts](../../src/kernel/spend/spendBook.ts)) keeps its approvals in memory: `approve`, `list`, `revoke`, `hold`, `settle`, `release`, `totals`. Every amount has a **unit** (`PRICE_UNITS`: `credits`, the default, or `usd`); a hold draws only on approvals of its quote's unit, and `totals(projectId, planId?, unit?)` counts one unit. A hold draws on the plan's own approvals first (`quote.planId`), then the project-wide ones, oldest first, split across approvals when one is not enough — so `remaining` is exactly what an agent can still spend. Each bus owns one (`createCommandBus(hooks, { spend? })`, `bus.spend`), the kernel object exposes the app bus's as `kernel.spend`, and tests build their own. A revoked approval keeps its record (used, held) but nothing more can be held from it. *Used* means held when the paid command returned, not what the provider billed.

The person's side is three core commands ([defs/spend.ts](../../src/commands/defs/spend.ts)): `spend.approve { amount, unit?, planId?, note? }` and `spend.revoke { approvalId }` are person-only (`agentVisible: false` and the handler refuses every source but `ui` / `keyboard`), `spend.list { planId?, unit? }` is agent-visible. The app's `confirmSpend` hook ([hooks.ts](../../src/commands/hooks.ts)) opens the one popup system's `confirmDialog`: title "Approve spending", the message "*items*. *N* credits?" or "*items*. *0.30* USD?" — always with the unit (`formatPrice`) — (plus "(simulated: nothing is spent)" for a simulated quote) or "*items*. The price is not known.", buttons Approve / Cancel. The paid commands today are `gen.run` / `gen.rerun` (the generator's model × batch × seconds from the provider's catalog, 0 on the placeholder engine and for a local executor card — [chapter 10](10-generation.md)) the provider's `flow.downloadMedia` (unknown only for an upscale with `allowPaid`) and the plan's `plan.generate` (every slot's request priced by `quoteFor`, summed and naming the plan, so its own approvals pay first; a replayed plan's quote is simulated — [chapter 19](19-the-harness.md)).

### The ledger

The book forgets its approvals at a restart; the **ledger** ([ledger.ts](../../src/kernel/spend/ledger.ts)) does not. It is an append-only list of `LedgerLine`s (`LEDGER_KINDS`: `approve`, `revoke`, `hold`, `settle`, `release`, `intent`, `sent`, `outcome`) in the `ledger` store of `broll-kernel` (autoIncrement key `seq`). A line is added, never changed or removed: a hold that settles is a `hold` line and a later `settle` line naming the same `holdId`. One promise chain orders every write and read. The book calls `append` (background: a failed write is logged and never blocks a command); the gen-kit's request loop calls `write`, which rejects when the store refused — so a paid request whose intent could not be written is never sent ([chapter 10](10-generation.md)). The app's one ledger (`ledger`) starts in memory and `armHistoryPersistence` points it at the database at boot (`persistTo(createIdbLedgerPersistence())`); tests use the memory persistence or their own.

```text
book move      approve · revoke · hold · settle · release        amount, unit, approvalId / holdId, project, plan
paid request   intent (BEFORE the send: number, provider, model, quote share, project, plan, the whole request)
               sent (the provider's job id) · outcome (done | failed | cancelled | unknown)
unfinished     an intent with no outcome — unfinishedRequests(); nothing is re-sent at start-up
```

Four core commands read and act on it: `spend.ledger { planId?, allProjects?, offset?, limit? }` (newest first, a page; an agent reads only the open project's lines — none open = an empty page — because an intent holds the whole request; `allProjects` is a person's), `spend.unfinished` (the requests with no outcome, each with what its provider can do; one this session is still running is not listed), `spend.resolve { requestKey }` (person-only, `risk: "spend"` at price 0: ask the provider how the request ended — [chapter 10](10-generation.md)) and `spend.reconcile { providerId }` (the provider's balance against what the ledger says was paid it since the last reading — `cannotCompare` unless the provider tells its balance AND the kernel setting `kernel.soleAccounts` lists it). The Activity tab shows the unfinished requests with an **Ask the provider** button (or **I checked — close it** for a provider the app cannot ask: recorded `unknown`, nothing sent) and the ledger's last lines.

### The event hub

[hub.ts](../../src/kernel/events/hub.ts) delivers plain-data envelopes `{ id: "evt_…", name, ts, ctx?, payload }`:

- `emit(name, payload, ctx?)` delivers in a **microtask** — listeners always see the store already updated.
- `emitSync` delivers in the same tick; only `work.pendingChanged` uses it, because the counter it feeds is read synchronously right after an `await`.
- `emitThrottled(key, name, payload, ctx?, ms = 100)` coalesces a burst: one timer per key, trailing edge, the **last** payload wins. Validation happens at call time, so a bad payload blames the call site, not a later timer. `flushThrottledKey(key)` delivers a pending key now (the canvas store flushes `canvas.changed:<oldId>` the moment the canvas switches, so it lands before the next `canvas.opened`); `dropThrottledKey` forgets one without delivering (a run reset).
- `on(pattern, cb)` accepts an exact name, a `namespace.*` prefix or `*`; the disposer is idempotent, so a stale double-call cannot tear down a later subscription. A throwing listener is contained with a `console.warn` and never stops the others (C29).

`assertPayloadSerializable` runs on every emit in DEV: primitives, arrays and plain objects only — no `Blob`, `ArrayBuffer`, typed array, `Date`, `Map`, `Set`, class instance, function, bigint or cycle, and no React Flow node or edge object (detected by their private keys / string endpoints). A **poisoned key** rule sits inside it: a string value under a key matching `SECRET_KEY_RE` (`secret`, `apiKey`, `api_key`, `token`, `password`, `passphrase`) throws `BAD_PAYLOAD` — a secret never rides an event (C30), which is also why the gateway's bearer token travels as an invoke result and an HTTP header, never through the hub, and why `agent://request` and `worker://event` are Tauri events (the hub's name rule refuses `://`). In DEV the hub also warns when an unknown name lands in a core namespace (`canvas.change` is almost certainly a typo).

`canvas.changed` is a **content** signal. The canvas store derives its `rev` from a content diff: one bump per write that changed content (add, remove, reorder, a drag's end, data, type, size, a rename, undo / redo), never for session state (a selection, a React Flow measurement, a drag frame, a viewport move). The store emits `canvas.changed { canvasId, rev, reason: "store" }` throttled per canvas on each bump, and two handlers that edit a canvas in storage emit it too (`"safe-delete"`, `"docs-build"`). Consumers key on `payload.canvasId`, never on "the current canvas". A click or a pan therefore wakes no autosave ([chapter 5](05-state-controller-and-storage.md) owns `rev` and the save scheduler).

`node.statusChanged { nodeId, status, runId?, recorded? }` has exactly two emitters: the run registry (a card's live moves, `recorded: false`) and the settle (its outcome, `recorded: true`, after the write). The runs section below explains both. `studio.poolChanged` has exactly one: the canvas graph index ([src/state/canvasIndex.ts](../../src/state/canvasIndex.ts)) announces it when the set of ready media on the open canvas changes; a plugin never emits it.

The log bridge ([logBridge.ts](../../src/state/logBridge.ts)) subscribes once to `*` and to the action log and narrates every event and every successful command into the Terminal at debug level, except `SKIPPED_EVENTS` (the chatter with its own narrator: `terminal.entry`, `command.*`, `run.progress`, `canvas.changed`, `media.urlMinted`, `work.pendingChanged`, `worker.statusChanged`). A `node.statusChanged` reads `nodeId → status (runId, recorded)`. The Terminal ring holds 2500 lines and evicts the oldest non-error first, so this chatter can never push a real error out (C17). A `settings.changed` line carries the key only.

### The pending-work stream

[work.ts](../../src/kernel/events/work.ts): `workPending(delta, reason)` emits `work.pendingChanged { delta, reason: "ingest" | "gen" }` synchronously; one adapter in the app store folds the deltas into the `queuePending` counter the shell bar reads, clamped so it never goes below zero (C27). Ingest probes and generation jobs announce here; nothing else bumps the counter by hand.

### The run registry

[runRegistry.ts](../../src/kernel/runs/runRegistry.ts) is the guarantee / enrich split. **The kernel guarantees:** every run starts `queued`, every move goes through `LEGAL_TRANSITIONS` (anything else throws `BAD_TRANSITION` — a finished run included, looked up in the ring), `run.created` / `run.statusChanged` / `run.progress` / `run.finished` are emitted as plain data, and the last `RECENT_LIMIT` (100) finished runs stay readable. **A plugin or transport only enriches:** `started(runId)` when the work really begins, `progress(runId, pct?, note?)` (throttled `run.progress`, also the heartbeat), a `label`, a `kind`, a `lane` and a `verb` of its own, and a `cancel` it attaches — without one the run simply is not cancellable (ingest probes).

```text
queued ──▶ running ──▶ done
  │           ├──────▶ failed
  │           ├──────▶ cancelled
  │           └──────▶ interrupted
  ├──────────────────▶ cancelled     (cancelled while waiting)
  ├──────────────────▶ failed        (rejected before it ever started)
  └──────────────────▶ interrupted
```

`interrupted` means "the app closed before this finished". No running app moves a run there — the registry lives in memory and dies with the page. The word reaches a card as a `lastRun` the load-time migration wrote, or through the manifest's orphan rule (below); the table keeps the target so the vocabulary has one list.

`RunRecord` holds ids and strings only — `runId, kind, label, pluginId?, nodeId?, nodeIds, canvasId?, projectId?, commandId?, runKey?, lane?, verb?, settles, unresponsive?, status, error?, createdAt, startedAt?, endedAt?, progress?` — plus the owner's `cancel` function; `error` is the plain wire shape, so a snapshot of the registry is always serialisable. `getRuns()` hands out `RunView`s: a `structuredClone` of the record without `cancel`, plus `cancellable`, `stalled` (running with no heartbeat for `STALE_AFTER_MS`, 120 s — computed at read time, no timer in the kernel) and, for a queued run, `ahead`. A terminal transition drops `cancel` (releasing the owner's `AbortController`), flushes a pending `run.progress` so no note lands after `run.finished`, moves the record to the ring and emits `run.finished { waitedMs, durationMs }`. Owners use `safeTransition` (logs instead of throwing) so a bookkeeping slip — a double settle, a late transport — never breaks the real work.

### Runs on cards: the node status standard

Most runs work **for cards**: a generation fills result cards, a probe reads a dropped file's card, a transcription works on a Transcribe card. The kernel holds the one rule for how such a card's status is known:

```text
         LIVE STATE (memory only)                                    OUTCOME (saved with the card)
  ┌────────────────────────────────────────────┐             ┌────────────────────────────────────────┐
  │ run registry · activeForNode(cardId)       │   settle    │ node.data.lastRun { status, at, runId, │
  │ queued · running · progress · ahead        │ ──────────▶ │   kind, error, code, note, … wrote }   │
  │ stalled · unresponsive · cancellable       │  (the ONE   │ + media facts (needsProbe, unreadable) │
  │ never in node data, a snapshot or a save   │   writer)   │ written ONLY by settleNodeRun(s)       │
  └────────────────────────────────────────────┘             └────────────────────────────────────────┘
                     │                                                         │
                     └──────────── nodeRunView(cardId, run, lastRun, …) ───────┘
                          the run, else lastRun, else the orphan rule, else idle
                                                │
          the node shell's pill · the Navigator dot · the Inspector pill · Processes · graph.get
```

**The vocabulary** ([status.ts](../../src/kernel/protocol/status.ts)) is the whole list: `NODE_STATUSES` = `idle`, `queued`, `running`, `done`, `failed`, `cancelled`, `interrupted`, plus two flags (`stalled`, `unresponsive`). Anything else renders `unknown` (I20). A card's data carries no status word at all; the load-time migration moves any old card word a saved document carries into `lastRun` or the media facts, once ([chapter 5](05-state-controller-and-storage.md), SCHEMA_VERSION 13 — `src/storage/migrations.ts` is the only file that still knows them). A manifest's `defaults` refuse any `RUN_OWNED_KEYS` or `RETIRED_NODE_KEYS` key with `BAD_MANIFEST` naming the key, so a new card never starts with an outcome or a word.

**A run names its cards and its canvas.** `createRun({ nodeIds, canvasId })`: a ×N batch names its N result cards; a bare `nodeId` means `nodeIds: [nodeId]`; an explicit `nodeIds: []` is a run *about* a card that drives no card's status. `canvasId` is REQUIRED whenever the run has cards (`BAD_PARAMS` otherwise) — it is captured at start, so the outcome lands on that canvas even after a canvas switch. A generator is never in `nodeIds` (a generation's cards are its fresh result cards), so Run stays clickable on a generator while its batches work.

**One active run per card.** A second run naming a card that already has one is refused with `BUSY` ("This card is already working."; the detail names `run.cancel {nodeId: …}` and the run). The Terminal writes `BUSY` as a warning, not an error: a busy card is not a crash.

**Runs begin queued.** `createRun` and `ctx.runs.start` never start themselves; the owner calls `started()` when the work really begins — the worker's `started` line, an ingest slot opening, the provider's `generating` phase. Through the SDK, the first `progress()` also starts the run, and `done()` on a still-queued run goes running → done in 0 ms. While it waits, a run in a **lane** reports `ahead`, the number of earlier active runs in that lane (exact for the serial Python worker, approximate for the multi-slot generation queue), so a card and the Processes row read "Queued · 1 ahead". The **verb** is the running word the card shows.

**Per-card reads, for 400 cards at once.** `activeForNode(nodeId)` returns a frozen view that stays the SAME object until that card's run changes, so `useSyncExternalStore` re-renders nothing on a read. `subscribeNode(nodeId, cb)` tells exactly that card (synchronously, inside the registry change, a throwing listener contained); `subscribeNodes(cb)` is the batch form. A `progress()` with the same rounded percent and the same note notifies nobody; `attachCancel` and `setUnresponsive` notify only when their flag flips. When a run finishes, only the later queued runs of its lane are told (their `ahead` moved). The per-card `stalled` flag is what `refreshStale()` last computed; the app's stale ticker calls it every 15 s and exists only while runs do, so an idle app holds no timer. `reset()` (the factory reset) tells every card that had a live run, then clears.

**`node.statusChanged`.** The registry announces the live moves of every card a run names — `queued` at creation, `running` at start — with `recorded: false` and ctx `{ canvasId, nodeId, runId }`. A terminal move it announces only for a run created with `settles: false` (the Flow upload / download, whose outcome stays a toast). A settling owner announces the outcome itself, after it wrote `lastRun`, so a listener never hears "done" before the outcome exists.

**The one terminal writer** ([nodeOutcome.ts](../../src/kernel/runs/nodeOutcome.ts)):

```ts
settleNodeRun({ canvasId, nodeId, outcome: { status, runId?, kind?, error?, note?, resultNodeId? }, patch?, box? })
settleNodeRuns(canvasId, items)                        // a ×N batch: ONE store commit, or ONE load + save
patchNodeAnywhere({ canvasId, nodeId, patch })         // a non-terminal background fact (no outcome, no event)
  → Promise<"open" | "closed" | "missing">             // never throws
```

`buildLastRun` makes the outcome: `status`, `at`, the run's id and kind, the error's **message** (and its **code** when failed — the message never contains the code), the note, the result card, and `wrote` — the keys of `patch` (plus `@box` for the node's width / height). The patch is written atomically with the outcome; a value `undefined` deletes the key ("this fact is false now", such as `needsProbe` after a successful probe). The kernel file is store-free: the app injects a `NodeOutcomeSink` ([nodeOutcomeSink.ts](../../src/state/nodeOutcomeSink.ts), `armNodeOutcomeSink()` in initApp), the way the agent bridge gets its transport:

```text
settleNodeRuns(capturedCanvasId, items)
  ├─ the sink's openCanvasId() === capturedCanvasId
  │     applyOpen: every item through the canvas store's background patch queue as ONE arrival (queueMany),
  │     flushed at once → ONE store commit, NO undo snapshot (the autosave follows from rev);
  │     each outcome noted in the store's ledger (undo / redo keep it — chapter 5)
  ├─ another canvas
  │     applyClosed, inside the canvas lane: is it open now? → applyOpen; else load → migrateDoc → patch → save
  ├─ the canvas or the card is gone → "missing", a debug line (tag runs), never a throw
  └─ then, for every card written: node.statusChanged { nodeId, status, runId, recorded: true }
```

Every `storage.loadCanvas` / `saveCanvas` in the app runs on the canvas lane, so a closed-canvas settle and an open of that canvas are totally ordered. A lane callback never awaits another lane call — that would deadlock — so nothing calls a settle, `saveNow` or a canvas switch inside one ([tests/canvasLane.test.ts](../../tests/canvasLane.test.ts) lists every call site). The same sink receives the patch queue's patches captured for a canvas that is not the open one and writes them into that canvas's stored document; `placeOnCanvas` puts a run's result card on its start canvas the same way.

**Executors settle through the host.** `host.executeNode(node, { canvasId?, commandId?, rethrow? })` opens the card's run (`kind` `<namespace>.execute`, the lane and verb the executor registered with, the canvas captured now — the caller's, else the open one), awaits the executor and settles the card BEFORE the run leaves the registry: `done` with the executor's `NodeRunResult` (its `note`, `resultNodeId` and `patch`), `failed` with the error's message and code, `cancelled` when the run was cancelled (an executor that returns normally after a cancel still settles `cancelled`). It resolves to the result, whose `value` is for the caller; `rethrow` rethrows after the settle. An executor never writes status, progress or an outcome into node data. `gen.run` passes the open canvas; `py.transcribe` goes through the same `runExecutor` seam with `rethrow: true` and returns `value`, so `BUSY` covers both doors.

**Readiness is a fact.** "Can this card's media be used?" is `isMediaReady(node)` ([pool.ts](../../src/kernel/media/pool.ts)): a handle, no `needsProbe`, not `unreadable`. `isMediaSettled(data)` is the same facts without the handle (a mirrored Audio card may draw its source's bytes). `isReadyVideo / Audio / Image` add their kind test. A word in a card's data neither vetoes nor grants readiness.

**Reading.** `nodeRunView(nodeId, run, lastRun, { hasMedia, orphan? })` ([nodeView.ts](../../src/kernel/runs/nodeView.ts), pure) folds a card into the one view: the live run (status, verb, progress, `ahead`, flags), else the `lastRun` (a malformed one reads `unknown`, never a throw), else `interrupted` with `ORPHAN_ERROR` ("The app closed before this finished.") when the manifest declares the orphan rule and the card has no media, else `idle`. The app reads it through one hook and one presentation table (`src/canvas/status/`: `useNodeStatus`, `nodeStatusPresentation` — [chapter 6](06-the-canvas.md) and [chapter 15](15-settings-terminal-processes-docs-hub-and-the-debug-hud.md) show the surfaces); which types show a status comes from the manifest's `ui.status`.

**Life of a Transcribe run** — the user presses Run on a Transcribe card while another transcription holds the Python worker:

```text
gen.run → hasExecutor(py.transcribe) → runExecutor(node, { canvasId: the open canvas NOW, commandId })
  → host.executeNode → ctx.runs.start("py.execute", …, { nodeId, canvasId, lane: "worker:python-worker", verb: "Transcribing" })
      createRun: nodeIds [card], canvas captured → QUEUED · node.statusChanged {queued, recorded:false}
      (a second Run on this card → BUSY "This card is already working." — nothing reaches the worker)
  → the executor: workerClient.request("transcribe", …, { onStarted, onProgress, signal })
      the other task holds the worker → ahead = 1 → the card's pill and Processes read "Queued · 1 ahead"
      the worker's started line → onStarted → run.started() → RUNNING · node.statusChanged {running}
      progress lines → run.progress(pct, note), at most 5 a second → only this card's pill re-renders, no store write
      worker.statusChanged (python-worker, unresponsive) → run.setUnresponsive(true) → "Not responding" (a flag)
      the result → the word card placed on the CAPTURED canvas (the executor's one canvas write; one undo step when that canvas is open)
      returns { note: "812 words · en", resultNodeId, value }
  → the host settles FIRST: settleNodeRun({ canvasId: captured, nodeId, outcome: done + note + resultNodeId })
      → node.statusChanged {done, recorded:true}
  → then run.done() → run.finished → the history service stores the run (nodeIds, lane, verb kept)
```

**Life of a generation as a run** — the user clicks Run on a ×2 image generator:

```text
gen.run (source ui) → genFeature: computeRunKey → warnIfDuplicate (fire-and-forget)
  → runCanvasId = the open canvas, captured now (none open → a Terminal warning, nothing inserted)
  → insertBatch: two result cards, born with NO status (ONE snapshot)
  → engine generateImageBatch({ target: { nodeIds: [c1, c2], canvasId, generatorId }, runKey, settle })   src/plugins/gen-kit/engine.ts
      openRun: createRun({ kind, label, nodeIds, canvasId, lane "gen", verb "Generating", projectId, commandId, runKey })
               → queued; node.statusChanged {queued} for c1 and c2
      ctrl = new AbortController(); attachCancel(runId, () => ctrl.abort())   the OWNER holds the controller
      noteGeneratorRun(runId, generatorId)                                   the generator's "1 queued" chip
  → submitJob({ signal, onPhase })   "generating" → runRegistry.started(runId) → running
  → resolve → the caller's settle: store the bytes, then ONE settleNodeRuns(runCanvasId, [c1, c2])
                → media + runId + lastRun done on each filled card (a slot the provider did not fill: failed,
                  JOB_FAILED with its reason) — one store commit, or the closed canvas's stored document
            → safeTransition(done) → run.finished → the history service stores the record (+ the runKey index)
  → reject  → settle: cancelled on every card, or failed with the error's code and message
            → safeTransition(cancelled | failed)
```

Nothing writes the canvas store between the insert and the settle — no `runId` stamp, no "generating" word. The engine awaits the caller's settle BEFORE the terminal move, so a card always has either its live run or its `lastRun`, never a gap in which the orphan rule would read Interrupted.

**Cancellation.** `run.cancel { runId }` (the Processes tab) or `run.cancel { nodeId }` (the ✕ on a live card — `cancelByNode` finds the active run whose `nodeIds` include the card, so card 3 of a ×4 batch reaches the batch's one run; node data is never consulted) or `run.cancelAll`. All three are commands, `undo: "none"`, agent-visible. The registry invokes the owner's `cancel`; the owner aborts its controller; the queue rejects `CANCELLED`; the owner settles every card `cancelled` (a calm grey state, no error text, no snapshot) and moves the run to `cancelled`. A card that already finished answers `cancelled: 0` — clicking ✕ as a job settles is a harmless race, not an error. A provider may still finish server-side; the Terminal says so.

**Unresponsive is a flag.** `setUnresponsive(runId, flag)` sets or clears `RunRecord.unresponsive` on an active run. The run's **owner** wears the verdict: a library scan that rides the media worker, and the Transcribe executor for the Python worker (filtered on its own worker id, for the run's whole life, queued included), subscribe to `worker.statusChanged` and flip their run's flag on the supervisor's missed-heartbeat verdict (three beats of `WORKER_HEARTBEAT_MS`, 500 ms). A worker crash never becomes `interrupted`: the scan falls back per file to in-page hashing and ends `done`.

**Persistence per project.** `RunRecord.projectId` is stamped at creation (the host wiring adds the open project to every plugin run; the engine takes it from the command's ctx). The history service subscribes to `run.finished`, reads the full record through the injected `getRun` (the event payload is deliberately thin), keeps `nodeIds` (when not empty), `lane` and `verb`, drops `cancellable`, `stalled`, `ahead` and `settles` (derived or live contracts, meaningless at rest), and appends it to `runHistory` under the sortable key `historyKey(ts, id)` — a 16-digit zero-padded timestamp plus the id, so plain key order is time order and "newest first" is a backwards cursor, never a 2000-record `getAll`. `run.show { runId }` deep-links the Processes tab at a live or historical run; every settled result card carries its `runId` for it.

### The media plane in the kernel — the contracts

[Chapter 9](09-the-media-pipeline.md) covers the pipeline (ingest, probe, pictures, playback, waveforms); the kernel holds the contracts and the instruments:

- **`MediaHandle`** is how every layer outside the media plane refers to bytes. `blob` handles carry an opaque key; `file` handles carry a canonical absolute path (`canonicalPath`: forward slashes, lower-cased drive letter — one file, one id); `ephemeral` handles carry a session `blob:` URL that dies on reload and is never persisted. Events and commands carry handles, never `Blob`s (I11, C24).
- **The URL cache** ([urlCache.ts](../../src/kernel/media/urlCache.ts)) mints one object URL per blob key per session from an injected `readBlob`, de-duplicates concurrent reads, remembers absent keys (one miss, not one per tab switch) and **never revokes** (C25) — except `prime(key, blob, replace = true)`, which revokes the orphaned URL and emits `media.urlReplaced` so mounted consumers re-resolve. Foreign minters register their URLs so they are counted. `media.urlMinted` fires on the first mint of a key.
- **The probe cache** ([probeCache.ts](../../src/kernel/media/probeCache.ts)) keys a file's facts on `hashString(canonicalPath|size|mtime)` in `broll-kernel`'s `probeCache` store, with a path index so `meta(fileHandle)` answers across sessions; a hit emits `media.probeCached` and touches no decoder. Posters of dropped files are content-keyed (`poster:h:<hash>`), so every node of the same file shares one poster.
- **Video slots** ([videoSlots.ts](../../src/kernel/media/videoSlots.ts)): every mounted `<video>` calls `acquireVideoSlot(surface)` and releases it (idempotent); `videoSlotStats()` gives `active`, `peak` and the count per surface.
- **The pool** ([pool.ts](../../src/kernel/media/pool.ts)): `readyVideoPool(nodes)` is the one selector for "ready media on the canvas", built on `isMediaReady` — `isReadyVideo` (`genVideo`, or an `asset` of kind video), `isReadyAudio` (any card that says `kind: "audio"` — duck-typed, so the Python models' Audio card joins without the kernel naming the plugin) and `isReadyImage`; `handleOf(data)` resolves `blobKey` → blob, `ephemeral` → session URL, else the disk path; piled cards are included (a pile is a layout fact). `poolIds` is the identity the graph index compares before it announces `studio.poolChanged`.
- **The media scheduler** ([scheduler.ts](../../src/kernel/media/scheduler.ts)): components never start derived-media work themselves; they *declare* needs (`declare(owner, jobs, priority)`) and read results with `peek` / `subscribe`. Priorities run interactive 0 → background 3, FIFO inside one; lanes bound the work (io 6, encode 2, gpu 1, decode 1, worker 1); one key = one job = one result kept for the session; a job no owner needs is dropped or aborted; while the app is busy (a gesture, the transport playing) held work waits and background work starts only in idle time; completions land in ONE flush per animation frame, and no frame is requested while nothing completed. It is pure: the app injects `raf`, `idle`, `isBusy`, `watchBusy` and the counting hooks (`onQueued` → the HUD's `mediaQueued` counter) from [mediaWiring.ts](../../src/media/mediaWiring.ts) — the kernel never reads `performance` or the perf sampler.
- **The play clocks** ([playClock.ts](../../src/kernel/media/playClock.ts)): a playhead is a plain signal, never React state. `clocks.inspector`, `transport` and `hover` each have ONE driver (the newest `drive()` wins; the old driver reads `active === false` and pauses its media); readers draw imperatively from `subscribe`, take at most `subscribeEvery(step)` into React, and sync across surfaces through discrete events (`play`, `pause`, `ended`, `seek`, `seekRequest`).
- **The picture keys** ([pictureKeys.ts](../../src/kernel/media/pictureKeys.ts)): derived media is persisted by content key — `thumb:<sourceKey>` (the 480 px card thumbnail) and `peaks:<mediaKey>` (a waveform) — opaque, nested, never split on `:`; a changed format is a new prefix, never a rewrite.
- **`MediaService`** ([mediaService.ts](../../src/kernel/media/mediaService.ts)): `url(handle)`, `posterUrl(handle)` (a `poster:` key as-is, the nested `poster:<key>` convention for stored clips, the probe cache for files), `meta(handle)`, `pool()` over an injected nodes provider, and `stats()` — the `MediaStats` that `system.snapshot.media` and the Processes Media card show: live URLs, byte estimate, foreign URLs, probe and URL cache hits / misses, active and peak video slots, the colour-grade budgets (`gradeContexts` must read at most 1, I17) and the scheduler's queue (queued / running per lane, parked, done / failed / cancelled, flushes). [mediaWiring.ts](../../src/media/mediaWiring.ts) injects `readBlob`, `fileUrl` (the Tauri asset protocol), the probe cache, the canvas nodes, the grade stats and the app's `mediaScheduler` at module evaluation. Plugins see `PluginMedia` — `url`, `posterUrl`, `meta`, `stats`, `pool` and the React hooks `useUrl`, `usePicture` and `usePeaks` — never `configure`.

### The registries

Every registry follows one shape: a `Map`, a `register…` that validates and returns a disposer, a `list…` that returns a **stable array until something changes** (so `useSyncExternalStore` sees a stable reference), a `subscribe…`, and a `reset…` for tests. React components cross into the kernel as opaque `unknown` values — the kernel never imports React; the host app casts when it renders.

**Node types and data types** ([nodeTypes.ts](../../src/kernel/registry/nodeTypes.ts), [dataTypes.ts](../../src/kernel/registry/dataTypes.ts)). A node type is a JSON manifest: ports (`id`, `dataType`, `direction`, `capacity`, `label`, `system?`, `predicate?`, `resolveType?`, `slot?`), `defaultInPort?`, `defaults`, `models?` (a generator's selectable models, app ids only), `agent { description, paramsHint?, dataKeys? }` (`dataKeys` = the node-data keys `graph.get` shows for a plugin type; the core types keep their whitelist in `graphView.ts`) and `ui` (the node UI contract, next section). `registerNodeType` validates the shape **and the references**: every port's data type exists, `defaultInPort` names an in-port, no port id repeats per direction, every `ui.ports` key names a declared port, and a `ui.header.chipsFn` is already registered. The same manifest twice is a no-op (HMR), a different manifest for a taken id is refused unless `{ replace: true }`, and a manifest may not claim an id that is someone's alias. Aliases (`opts.aliases`) resolve old ids through every door — rendering, verdicts, defaults, capacity — but are invisible to `listNodeTypes` / `describeNodeTypes`, and they die with their type. `onNodeTypesChanged` is what the host-side component table subscribes to ([nodeComponents.ts](../../src/canvas/nodeComponents.ts)), so a type registered from any path reaches React Flow: a type whose manifest declares `ui.size` and `ui.header` renders on the one node shell, an installed apiVersion-1 type renders its own component inside the legacy frame, and `default` serves the shell's placeholder path for any type without a manifest (I20). The core manifests (`asset`, `genImage`, `genVideo`, `text`) register at module evaluation in [nodeManifests.ts](../../src/canvas/nodeManifests.ts), right after the core chips function `gen.modelChip`; the generator types come from the gen-kit factory and register inside the provider plugin's `activate`. Data types are manifests too: `image`, `video`, `audio`, the unions `media` (image | video) and `asset` (image | video | audio), and `annotation`; `compatible(target, source)` is "equal, or the target union lists it"; `isUnion` says whether a source must resolve further.

`connectionVerdict(source, target, targetHandle, sourceHandle?)` is the **one legality rule** for a new edge, consulted by the canvas rulebook ([edgeRules.ts](../../src/canvas/edgeRules.ts)): both ends exist, not the same node, both types registered; the out port is the named handle or the first non-system out port; a system port is refused on either side; the source's effective type is `resolvePortType` (an asset's `out` reads `data.kind`, and the value counts only when it names the port's type or one of its union members); an unresolved union source is refused; an `annotation` source docks at any `annotation` in-port as a `note` edge; otherwise the target port (the named handle or `defaultInPort`) must be `compatible`, and its `predicate` — a function registered by id with `registerConnectionPredicate` (a provider's `flow.videoRefsAllowed`) — must say yes. Mode gating (which handles glow) is a UI affordance and is not applied here, so programmatic wiring keeps working. `capacityConflicts(edge, edges, targetType)` answers `{ duplicate, evict }` from the resolved target port (`targetPortOf`: `data.slot` → `targetHandle` → `defaultInPort`) — a capacity-1 port keeps one edge, so the previous occupant leaves. `describeNodeTypes(query?)` is the teaching card behind `nodes.describe`: the agent text, the port tables without system ports, the data types and `CONNECTION_RULES` in plain words. `minimapColorFor` and `defaultsFor` read the manifest for the canvas.

### The node UI contract and the geometry

A card says, in JSON, how it is drawn, and the kernel turns that into numbers. [nodeUi.ts](../../src/kernel/protocol/nodeUi.ts) is the one schema for a manifest's `ui`:

| Field | What it declares |
| --- | --- |
| `component` / `still` | the names of the LIVE body (interactive: shown while the card is selected, hovered or edited) and the STILL body (pure, cheap — every other card on screen); the host resolves the names |
| `size` | the box: `fixed {w, h}` (the whole box), `media` (the picture's area stays about `area` at the media's ratio, capped by `maxLong` / `minShort`), `buckets` (the picture takes a table's box by ratio), `width` (fixed width, height from the ratio), `auto` (the height from the content between `minH` and `maxH`, and the width too between `minW` and `maxW` when both are given — the text label), or `switch` (a rule picked by a data field such as `kind`); a ratio comes from `fromData` (two pixel fields), else `aspectField` ("9:16"), else a `pending` box or the `fallback` |
| `header` | `bar` (a 28 px row above the body), `overlay` (over the picture) or `none`; an icon NAME and its `iconSize` (`small` 13 px, or `large` — the 22 px filled kind icon of a generator), the title source (`displayName`, `typeName` or `none` — a generator shows its icon and chips only), declarative chips (static text or a formatted data field, shown `when` a `DataCond` holds) and a `chipsFn` id; a chip may carry a one-letter `tile` and the tone `model` |
| `status` | which pill the shell draws: `pill` (`problems` = only live / failed / cancelled / interrupted / unknown; `always`; `none`), the `orphan` rule, the running `verb`, the media `plate` — never a map of words |
| `media` | where the picture comes from (`poster`, `self`, `deck`, `none`), the hover video, `wave`, `fit`, `grade`, `sourceFallback` (a card that mirrors another card's media draws the source's bytes while it has none), `kindMark` (the shell draws the card's kind — image / video / audio — as an icon in the picture's corner: the one mark a media card wears) |
| `ports` | presentation of declared ports only: a caption or an `icon` (a Phosphor NAME drawn outside the card beside the port), a click command, an `activeWhen` ghost rule, `showFilled` |
| `badges`, `tags`, `liveOn`, `frame` | the corner badges, the tags on a picture, what makes the card live (`select`, `hover`, `edit` — default all three; a generator names `select` and `edit` only), and `frame` (`card`, the box's hairline and background, or `none` — the text label shows only its selection ring) |
| `minimapColor`, `dock` | the colour role and the bottom-dock button (its command and params) |

Every field is optional in the schema, so an installed apiVersion-1 plugin whose manifest names only `component` keeps loading (it renders in the legacy frame). Every bundled type must declare `size`, `header` and `status`; [tests/nodeStandard.manifest.test.ts](../../tests/nodeStandard.manifest.test.ts) enforces it. The only logic a manifest may hold is a `DataCond` — one test (`equals`, `oneOf` or `truthy`) on a data field. Anything that needs code is registered in code by id, beside the manifest: a connection predicate, or a **chips function** (`registerChipsFn(id, fn)` before the manifest that names it). A `ChipsFn(node, ext)` is pure; `ext` is the card's plugin facts from the graph index, which is how a generator's header shows "2 running" without reading the run registry inside the header.

[nodeGeometry.ts](../../src/kernel/registry/nodeGeometry.ts) is the pure maths (no DOM, no React, no React Flow):

```text
sizeFor(manifest, data, content?)  → { w, h }  or null (no ui.size: keep the stored size)
bodyRect(manifest, box, data)      → the box minus a bar header and the size rule's chrome rows
portLayout(manifest, data, box)    → every declared port: side, x, y (integers, node-relative), data type, active
portLayoutForHandles(handles, box) → an unknown type's ports, from the handles its stored edges use (I20)
sizeDeps(manifest)                 → the data fields sizeFor reads (a patch touching one re-derives the box)

  the box rule:   fixed / auto  = the WHOLE box (a bar header inside it)
                  media / buckets = the PICTURE; chrome rows and a bar header are ADDED
                  width = fixed w, height = w / ratio (+ chrome rows; a bar header inside)
  equal area:     W = round(w), H = round(max(h, W·h/w))   → 9:16 = 177×316, 16:9 = 316×178, 1:1 = 237×237
  ports:          annotation in-port → TOP centre · other in-ports → LEFT · out-ports → RIGHT
                  stacked PORT_GAP (28) apart around the body's middle, clamped PORT_INSET (4) inside;
                  a ghost (activeWhen false) KEEPS its slot, so a mode toggle never moves an anchor
```

The app's [createNode.ts](../../src/canvas/createNode.ts) is the ONE writer of a node's `width`, `height`, `measured` and `handles` from these numbers ([chapter 6](06-the-canvas.md)), so React Flow can draw every arrow on the first frame without measuring a card, mounted or culled.

### The other registries

**UI contributions** ([ui.ts](../../src/kernel/registry/ui.ts)): `registerTab` (kebab id, `order`, `scope: global | project`, a lucide icon name the host resolves, `iconOnly`, the component) — `listTabs()` sorts project-scoped first, then by order; `registerOverlay` (mounted once at the app shell — pickers, modals); `registerPanel` with a `PanelSlot` of `canvas-right` (a flex sibling of the canvas: the Inspector), `shell-bottom` (a drawer above the shell bar on every tab: the Terminal) or `canvas-bottom` (a strip under the canvas on the Canvas tab: the Studio's canvas timeline); `registerSidebarPanel` (the left dock: Navigator 0, Lines 10, Library 20, plugins after); `registerNodeMenu` (rows for a card's right-click menu, computed from the clicked card and the selection — `nodeMenuItems` calls every contribution in order, a throwing one adds nothing, and [canvasMenus.ts](../../src/canvas/canvasMenus.ts) appends them). Contribution ids are global; a taken id names its owner in the error. [PluginSurfaces.tsx](../../src/canvas/PluginSurfaces.tsx) and the shell render exactly these lists.

**Settings sections** ([settingsSections.ts](../../src/kernel/registry/settingsSections.ts)): a card in the Settings tab from any code — a plugin through `ctx.settingsSections.add`, a core slice directly (the Documents extras, Shortcuts, Dock items, Canvas navigation, Interface). The tab draws the card and its title; the component renders only the body.

**Inspector sections and previews** ([inspectorSections.ts](../../src/kernel/registry/inspectorSections.ts)): "sections, not branches" — anything that varies by node type in the Inspector is a contribution with an `appliesTo` rule (`nodeTypes` with aliases resolved, `dataTypes` decided from the **manifest** by `mediaTypeOf` — the resolved type of a non-system out port, so a generator is not media and `media` still means image | video, never audio — or a code `predicate`), a `tab` (`edit`, `details`, `adjust`), an `order` and an optional `enableToggle`. `sectionsFor(node, tab)` is what the panel renders. `registerAdjustTab` holds the grading tabs; `registerInspectorPreview` lets a plugin take the preview aside for the nodes it matches (`previewFor` — the sequence card's player wins over MediaView). A throwing predicate hides its own section, never the panel.

**Themes** ([themes.ts](../../src/kernel/registry/themes.ts)): a theme is a token map (`--token: value`) plus optional `fontFaces` and `css`; `registerTheme` checks every token starts with `--`; `applyTheme(id)` clears the previous theme's tokens that the new one does not set (so they fall back to the stylesheet) and calls the injected `ThemeApplier` — the DOM writer lives in [hostWiring.ts](../../src/plugins/hostWiring.ts). `unregisterTheme` of the **active** theme re-applies `default`, so the app is never painted in a theme that does not exist any more. The built-in maps (`DEFAULT_TOKENS` — Graphite — and the Forest theme) live in [src/theme/themes.ts](../../src/theme/themes.ts).

**Executors** ([executors.ts](../../src/kernel/registry/executors.ts)): `registerExecutor(typeId, fn, pluginId, runOpts?)` beside a plugin's node-type manifest; `runOpts { lane?, verb? }` is how the host opens the executor's run (a worker-riding executor waits in `worker:<workerId>`). `gen.run` asks `hasExecutor(node.type)` and hands such a node to `runExecutor(node, opts)`, which the host wiring points at `pluginHost.executeNode` (`configureExecutorRunner`) — the executor runs inside a kernel run under the owning plugin's id and the host settles the card whatever the executor does. Core generators keep the engine path.

**History providers** ([history.ts](../../src/kernel/registry/history.ts)): `registerHistoryProvider({ id, views, canUndo, canRedo, undo, redo })`. `undo` / `redo` receive `{ source }` (a `HistoryAsk`, filled by `history.undo` / `history.redo` from the dispatch); the canvas and the Studio ignore it, and the production plugin's `plan` history throws `FORBIDDEN` for anyone but a person (`ui` / `keyboard`) before anything moves — its write goes straight to the plan store, past the checks and gates an agent's `plan.patch` meets. The app injects how to learn where the user is — `configureHistoryFocus({ view, surface })`: the tab shown and the active key surface. `focusedHistory(surfaceId?)` takes the named surface, else the active one, and walks its chain for the first declared `history` (`historyOf`); a surface whose chain names a provider gets that provider or nothing, never another surface's history. Only when no surface names one does it fall back to the provider that owns the shown tab. The canvas registers itself in [hooks.ts](../../src/commands/hooks.ts); the Studio registers `studio`, which both of its surfaces (the timeline and the strip under the canvas) name. Ctrl+Z, the palette and the agent's `undo` tool all dispatch `history.undo` — never `canvas.undo` directly.

**Key surfaces** ([surfaces.ts](../../src/kernel/registry/surfaces.ts)): the pure registry behind the one key rule — every key event has ONE owner, chosen by where the user is, never by who registered first ([chapter 16](16-shortcuts-tests-and-styling.md) covers the router itself):

```text
SurfaceSpec  { id, label, extends?, history?, defaultFor?, bindings[], pluginId? }
Binding      { id, label, match: {action} | {combo} | {test, display}, repeat: "ignore" | "allow",
               route?: "active" | "pointer", inEditable?, run?(k, at) → {command, params?} | {local, run} | null, hold? {down, up} }

registerSurface(spec)            a taken id throws BAD_MANIFEST; every binding is checked (checkBinding)
addBindings(surfaceId, rows)     rows on a surface someone else owns; they merge whenever that surface exists
chainOf(owner, view)             owner → its declared extends … → tab:<view> → app   (never a sibling, cycle-safe)
historyOf(surface, view)         the first `history` along the chain
defaultSurfaceFor(view)          the surface a tab starts on (a defaultFor match, else tab:<view>)
pushModal(spec)                  a key table above every surface; the disposer removes THAT entry wherever it sits
```

A binding must declare its repeat policy and exactly one of `run` / `hold` (`BAD_MANIFEST` otherwise). A `run` that answers `null` means "not mine right now": the key is not consumed and the walk continues. The DOM half — which root was clicked, what is under the pointer, the one keydown / keyup listener — is [router.ts](../../src/shortcuts/router.ts); the decision itself is the pure [route.ts](../../src/shortcuts/route.ts); the core surfaces (chrome, app, tab:canvas, canvas, inspector, navigator, tab:docs) are [coreSurfaces.ts](../../src/shortcuts/coreSurfaces.ts); a core modal pushes through `useModal` ([useSurface.ts](../../src/shortcuts/useSurface.ts)).

**Key actions** ([keyActions.ts](../../src/kernel/registry/keyActions.ts)): `registerKeyActions([{ id, label, def }])` with namespaced ids (`studio.split`); the keymap's `keyOf` / `listKeyActions` consult it, Settings → Shortcuts lists them, and they leave with the plugin. A binding refers to one by `{ action: id }`, so a rebind in Settings reaches every surface table that names it. The core's fixed table stays in [keymap.ts](../../src/shortcuts/keymap.ts).

### The plugin host and the PluginContext

[host.ts](../../src/kernel/plugins/host.ts) keeps one `Entry` per plugin (`record { manifest, trust, origin, enabled }`, the activate function, a status of `registered | activating | active | failed | disabled`, the live flag, the disposers, the author's deactivate). `register(manifest, activate, opts)` runs `parsePluginManifest` (which also checks every declared command starts with the manifest's namespace), refuses a taken id, and registers the manifest's settings specs at once — Settings can show a disabled plugin's form. `activateAll` activates every enabled plugin in registration order; a failure never stops the next one.

**Life of a plugin activation** — boot reaches the Studio plugin:

```text
activateEntry(e)
  status "activating"; live = { value: true }; ctx = buildContext(e)
  await e.activate(ctx)      the plugin's arm functions register tabs / commands / surfaces / panels / node types … through ctx
      each registration is `guarded`: assertLive() first, then the disposer is pushed on e.disposers
      ctx.tabs.add also registers the tab's key root tab:<id>
  returned a function?  → e.deactivateFn
  status "active"; hub.emit("plugin.activated", { pluginId, version })
  threw?  → status "failed", error stored, live = false, every disposer run in reverse, the plugin's active runs cancelled,
            one error line under the plugin's channel, hub.emit("plugin.failed") — and boot continues (C29)
deactivate(id)
  waits for a pending activation; runs the author's deactivate (contained); live = false; disposers in reverse (each contained);
  cancels the plugin's still-active runs; status "registered"; plugin.deactivated
  a ctx kept after this is refused: every member throws NOT_AVAILABLE
```

`setEnabled(id, false)` deactivates and marks `disabled` (+ `plugin.disabled`); the caller persists the choice. `unregister` deactivates, forgets the entry and its settings specs, so the id may register again (hot reload, uninstall).

**The context, member by member** ([context.ts](../../src/kernel/plugins/context.ts)):

| Member | What it does | What the SDK guarantees |
| --- | --- | --- |
| `id`, `namespace`, `manifest` | who you are | — |
| `log.debug / info / warn / error(text, detail?)` | a Terminal line | tag = your id, `ctx.pluginId` stamped; the Terminal's channel filter finds you |
| `commands.register(spec, handler)` | a command | a bare verb is namespaced (`openPicker` → `prompts.openPicker`); a foreign namespace throws `BAD_COMMAND_NAME`; a throw in the handler comes back as `{ ok: false, error }` |
| `commands.dispatch(name, params)` | call any command | `source: "plugin"` + your id on the log and on every event the command emits |
| `commands.has(name)` | feature detection | — |
| `events.on(pattern, cb)` | listen to anything | the disposer also runs on deactivate |
| `events.emit(name, payload)` | announce | only `<namespace>.*` (a bare noun is namespaced); `pluginId` stamped; DEV refuses a secret-looking value |
| `runs.start(kind, label, { nodeId?, canvasId?, verb?, lane?, settles?, commandId? })` → `RunHandle` | a unit of work | the kernel creates the record under your id as `queued` (with `nodeId`: that card's live status, the canvas captured from the open one when you name none, a second run on the card `BUSY`); `started()` when the work begins (the first `progress` also starts it), `progress`, `setUnresponsive`, `done()` or `fail(err)` (`fail` logs under your channel); `canvasId` on the handle is the captured canvas; the user's ✕ cancels it at once and aborts `signal`; a late `done` / `fail` is ignored; deactivation cancels your runs |
| `tabs.add({ id, title, order?, scope?, icon?, iconOnly?, component })` | a top-bar tab | rendered by the shell; `view.set` accepts its id; its key root `tab:<id>` is registered for you |
| `ui.toast(msg, level?)` | a toast | — |
| `ui.overlay(id, component)` | mounted once at the app shell | — |
| `ui.dialog(spec)` / `ui.prompt(p)` / `ui.confirm(p)` | the app's popup ([dialogs.tsx](../../src/ui/dialogs.tsx)) — the actions are yours | never a browser prompt; a bare test host answers a toast + `null` / `false` |
| `nodeMenus.add({ id, items({ clicked, nodes }), order? })` | rows in a card's right-click menu | removed on deactivate |
| `panels.add({ id, slot, component })` | `canvas-right`, `shell-bottom` or `canvas-bottom` | — |
| `nodeTypes.register(manifest, components, executor?, runOpts?)` | a node type + its named React bodies + how to run it (and the lane / verb its runs open with) | the components register in the host's table; the table is invalidated; everything leaves on deactivate |
| `dataTypes.register(m)` | a data type | removed on deactivate |
| `themes.register({ id, name, tokens, fontFaces?, css? })` | a theme | removing the active one restores `default` and emits `theme.changed` |
| `settings.get / set / require / onChange` | your declared settings | `require` throws `CONFIG_MISSING` naming the Settings path; `set` of a dangerous value needs its confirm word |
| `settingsSections.add({ id, title, order?, component })` | a card in Settings | — |
| `inspectorSections.add(spec)` / `inspector.registerSection(spec)` | an Inspector section with `appliesTo` | removed on deactivate |
| `inspector.registerPreview({ id, appliesTo, component, order? })` | the Inspector's preview aside for matching nodes | wins over MediaView |
| `sidebarPanels.add(spec)` / `sidebar.registerPanel(spec)` | a left-dock panel | one open at a time |
| `keys.register([{ id, label, def }])` | rebindable key actions | ids must start with your namespace (`BAD_MANIFEST` otherwise); removed on deactivate |
| `surfaces.register / addBindings / pushModal / activate` | your key surfaces, rows on another surface (a core one such as `tab:canvas`), a modal key table, "this surface takes the keys now" | surface, modal and binding ids must start with your namespace (a bare modal id is namespaced for you); `activate` only takes your own ids; open modals are popped and holds released on deactivate |
| `project.current()` / `project.onChange(cb)` | the open project id | the host injects the projects store; the kernel never reads it |
| `databases.open(name, { version, stores })` | a plugin-owned IndexedDB | the name must be `broll-<id>` or `broll-<id>-…` (`REJECTED` otherwise); joins the factory-reset list; closed on deactivate — even one whose open finished after deactivation |
| `media.url / posterUrl / meta / pool / stats / useUrl` | the media plane | handles only; `useUrl` is the app's `useMediaUrl` hook |
| `media.usePicture(sourceKey, { owner, tier?, priority? })` / `media.usePeaks(handle, { owner, … })` | a stored picture at a tier / a persisted waveform, as scheduler needs | the owner is prefixed with your id, so you never replace or release the app's or another plugin's need; a bare host answers pending / `null` |
| `nodeFacts.register({ id, types, subscribe, get })` | your per-card facts on the graph index (`facts.ext[id]`) | the id must be `<namespace>.*`; disposed on deactivate |
| `storageBlobs(prefix)` | the shared blob store under `<id>:…` keys | a foreign prefix is `REJECTED`; the host allow-lists legacy prefixes for core plugins (`prompts` → `promptimg:`) |
| `kernel.getRuns / getSnapshot` | read the kernel | — |
| `plugins.list()` | every plugin's status | — |
| `docs` | `never` — docs come from the manifest's `contributes.docs` | — |

**The citizenship contract (I13)** is wired here, not left to author diligence: every log line carries the plugin id (`log` is a pre-stamped channel; a throw anywhere is caught by the host and attributed); every unit of work is a `RunRecord` the kernel owns (`runs.start`); docs come from the manifest and appear in the Docs Hub while the plugin is enabled. **Register in `activate`, never at module evaluation**: a plugin exports arm functions that register and return disposers, `activate` calls them and returns the combined disposer — disabling must really disable ([google-flow-nodes/index.ts](../../src/plugins/google-flow-nodes/index.ts) is the model; [tests/setup.ts](../../tests/setup.ts) arms the provider the same way for the suites).

The host's dependencies (`HostDeps`) are injected by [hostWiring.ts](../../src/plugins/hostWiring.ts): the bus, the hub, the run registry (with `createRun` wrapped to stamp the open project), `openCanvasId` (the canvas store's open id, which `runs.start` captures), the media service plus `useMediaUrl`, `usePicture` and `usePeaks`, the graph index's `registerNodeFacts`, the projects store, the settings service, the `KernelApi` picks, the Terminal as the log sink, `useApp.toast`, the dialogs, the blob store, the legacy blob prefixes, the key router's `activateSurface` and the node-component registry. The same file arms the stale ticker and installs the executor runner.

### Core plugins and installed plugins

**Core plugins** ([registerCore.ts](../../src/plugins/registerCore.ts)): `CORE_PLUGINS` lists processes, prompts, settings, terminal, docs-hub, studio, library, google-flow-nodes, python-models and sequence-node; `registerCorePlugins(host)` registers each with `trust: "core"`, `origin: "bundled"`. `DISABLED_CORE_PLUGINS` is the code-level switch; the user-level switch is [corePluginSwitch.ts](../../src/plugins/corePluginSwitch.ts): `plugins.disable` / `plugins.enable` route a bundled id there, the choice persists in the kernel setting `disabledCorePlugins` and is applied at boot **before** activation, and `ESSENTIAL_CORE_PLUGINS` (the Settings plugin) refuses — switching it off would remove the only place to switch anything back on. A switched-off plugin registers (Settings shows its form) but never activates; its node types render as data-preserving placeholders. The Documents tab and the Canvas tab are registered in `hostWiring.ts` as `core` tab contributions — they are not plugins.

**Installed plugins** ([installed.ts](../../src/kernel/plugins/installed.ts), adapters from [installedWiring.ts](../../src/plugins/installedWiring.ts)): `discover()` reads every folder under `<appData>/plugins/`; each folder must be named after its manifest id, hold a valid `plugin.json` and one self-contained ES module `ui/bundle.js`. A broken folder becomes a listed entry with a `problem` and one Terminal error line — discovery never throws and the next folder still loads (C29). Trust is `trusted` with `origin: "appData"` — provenance the host decides, never a manifest field. **Consent is per version**: the persisted `InstalledRecord { enabled, consentedVersion, declinedVersion, installedAt, tombstone }` lives in `broll-kernel`'s `plugins` store; a version neither accepted nor declined is `needsConsent` and registers disabled; accepting persists and activates; declining keeps it inert and is not re-asked for that version; a same-version replace with different bundle bytes re-asks. **The bundle is imported lazily** inside the activate function through the injected `BundleImporter` — [blobImporter.ts](../../src/plugins/installed/blobImporter.ts) turns the source into a `Blob`, an object URL and a dynamic `import()`, a fresh URL every time (hot reload for free) — so no plugin code runs before consent (C23). `extractPluginZip` guards a `.zip` install: no `..` segments, no absolute paths or drive letters, `INSTALL_CAPS` of 20 MB per file, 50 MB total, 2000 entries, one wrapper folder stripped. The destination folder is named by the manifest id, never the source. Uninstall clears the plugin's settings first (secrets only when asked), unregisters, deletes the folder through the scoped `remove` — or tombstones it when removal fails and names the folder to delete by hand.

[sdkGlobal.ts](../../src/plugins/sdkGlobal.ts) installs `globalThis.BCV` — frozen, before any bundle can load — because hooks only work from the React the host mounted and a bare `import "react"` cannot resolve from a blob URL. It holds `apiVersion`, `React`, `h`, `Fragment`, `useMediaUrl`, `useNodeStatus` (one card's status view, re-rendering only when that card's run changes) and the card media layer: `CardPicture`, `CardMedia`, `CardWave`, `cardMediaOf` (a canvas node's media) and `cardMediaFrom` (anything else's). `docsEligible` decides whose `docs/` the Docs Hub indexes: enabled and the current version consented. The management commands (`plugins.consent / enable / disable / install / uninstall / reload`) accept `source: "ui"` only; `plugins.list` is agent-visible.

### Settings and secrets

[settings.ts](../../src/kernel/services/settings.ts): a plugin's `contributes.settings: SettingSpec[]` (`key`, `type: string | number | boolean | enum | secret`, `label`, `description`, `required?`, `default?`, `options?`, `dangerous?`) is registered the moment the plugin registers. Non-secret values are stored under `<pluginId>.<key>` in `broll-kernel`'s `settings` store and hydrated once by `load()`; secrets live in the `SecretStore` under service `bcv/<pluginId>` and are read into a private cache. `get` answers `undefined` for a secret; `describe` says only whether a secret is set; `has` answers set / unset; `require` returns the value — secrets included — or throws the canonical error:

```text
KernelError { code: "CONFIG_MISSING", message: 'Weather needs "API key" to be set.',
              detail: "Set it in Settings → Plugins → Weather → API key. The node cannot run without it. (setting: weather.apiKey)" }
```

`set` validates the value against the spec's type, refuses a **dangerous** value without its confirm word (`REJECTED`, the warning in the detail), writes to the right store and notifies listeners plus `settings.changed { pluginId, key }` — the key, never the value (C30). `rawStored` is for migrations only (a namespace move reads the old namespace, which has no specs any more). `clearPlugin`, `clearSecret`, `clearAll` and `withSecretsPreserved` (write the cached secrets back after a reset that deleted the fallback store) round it out. The app's own settings live under the pseudo-plugin `kernel` (theme, workerHash, dockItems, canvasInput, smoothZoom, zoomSpeed, uiScale, inspectorPlayback, disabledCorePlugins) and the Documents secret under `docs`, declared in [settingsWiring.ts](../../src/state/settingsWiring.ts), which also chooses the stores: [secrets.ts](../../src/kernel/services/secrets.ts)'s `createTauriSecretStore(invoke)` (the Rust `secret_*` commands over the OS keychain, `secure: true`) inside Tauri, `createIdbFallbackSecretStore()` (plain values in `broll-kernel`'s `secrets` store, `secure: false` — every secret field warns "stored unencrypted") elsewhere. Boot never blocks on the keychain: a failing secret read is treated as unset with a warning.

The commands: `settings.describe / get / set` and `secrets.has` are agent-visible; `secrets.set` (whose parameter is named `secret` so the action log masks it by name) and `secrets.clear` are UI-only; a dangerous value through `settings.set` is accepted from `source: "ui"` only — for a program the typed word is a lookup, not a decision (C15). `engine.setMode` to the provider with test mode off demands the provider's own confirm word through the gen-kit runtime seam, from the UI only.

### KernelApi and its wiring

[kernel.ts](../../src/kernel/kernel.ts): `createKernel({ bus, hub, runs, providers })` returns `{ dispatch, on, getRuns, cancelRun, getSnapshot, spend }` — `spend` is the bus's spend book (one per bus; the app has one bus). The snapshot is `{ project, canvas (the compact graph or null), runs (active), engineMode, testMode, queue, pending, ingest, media (MediaStats), schemaVersion, when }`. The kernel folder may not import the stores, so the readers are `KernelProviders` injected by [kernelWiring.ts](../../src/commands/kernelWiring.ts): the projects store, `compactGraph` ([graphView.ts](../../src/commands/graphView.ts) — whitelisted data fields per node type, never React Flow internals, never a disk path), the engine mode, the provider runtime's test mode, the queue stats, the busy counter, the ingest stats and the media stats. `compactGraph(nodes, edges, meta, runs)` takes the run registry injected (`GraphRuns`) and puts three DERIVED fields beside each node's data: `status` (the same resolution as the card's pill — its run, else its `lastRun`, else the orphan rule, else idle; only on types that show a status or on cards that ran), `lastRun` (the stored outcome with its failure text) and, on media cards, `mediaReady`. The raw `data.status` never appears — node data has none. `system.snapshot` serves the snapshot to agents; the MCP tool layer holds the same object ([chapter 17](17-agents-and-automation.md)).

### The kernel database and the factory reset

[kernelDb.ts](../../src/kernel/services/kernelDb.ts): `broll-kernel` at `KERNEL_DB_VERSION` 6 with the stores `probeCache`, `settings`, `secrets` (the fallback only), `plugins`, `recipes`, `runHistory`, `actionHistory`, `runKeys` and `ledger` (the spend ledger, autoIncrement key `seq` — `STORE_OPTIONS` names a store's key options). `upgradeKernelDb` is idempotent — it creates whatever is missing, whatever the old version was — so adding a store is one version bump plus one line. The connection is memoised and registers a closer.

[databases.ts](../../src/kernel/services/databases.ts) is the **one list**: `APP_DATABASES` (`broll-canvas`, `broll-projects`, `broll-docs`, `broll-library`, `broll-prompts`, the legacy `broll-gallery`, `broll-kernel`, `broll-studio`) plus every plugin database that `registerAppDatabase` added (`ctx.databases.open` does it for the plugin). `deleteAllDatabases()` closes every registered connection first, then deletes each name and reports `{ deleted, blocked, failed }` — a delete IndexedDB reports as "blocked" is returned as such, never mistaken for done. The Settings plugin's `settings.factoryReset { confirm: "RESET" }` clears the `bcv:*` preferences, the action log and the run registry (`reset()` tells every card that had a live run), flushes and **stops** the history writer (its enqueued writes would otherwise re-create the database mid-delete), clears every non-secret value, and runs the delete inside `withSecretsPreserved` — secrets survive a reset in both stores; `settings.clearSecrets { confirm: "FORGET" }` is the separate door.

### Three more kernel halves with injected transports

- **The agent bridge** ([agent/bridge.ts](../../src/kernel/agent/bridge.ts)) is a pure router: the Rust gateway forwards `{ reqId, method, params }` through an injected `AgentTransport`; the bridge answers `tools/list` itself, `METHOD_NOT_FOUND` for an unknown tool, `NO_PROJECT` for a guarded tool with no project open, and cuts a hung tool off after 25 s (under the Rust 30 s backstop) — every request gets exactly one response. The tools ([src/agent/tools.ts](../../src/agent/tools.ts)) read the kernel directly (no action-log spam from a polling agent) and mutate only through `dispatch({ source: "agent" })`.
- **The worker client** ([workers/client.ts](../../src/kernel/workers/client.ts)) is a per-worker availability state machine (`starting → available`, `crashed → starting | dead`, `unavailable`) fed by supervisor events over an injected `WorkerTransport`. `request(kind, payload, { timeoutMs, onProgress, onStarted, signal })` routes by the kinds each worker declared in its hello and rejects `WORKER_UNAVAILABLE / WORKER_BUSY / WORKER_GONE / TIMEOUT / CANCELLED` or the worker's own error; `cancel(taskId)` sends the wire's `cancel`. The wire's optional **`started` line** (the worker took the task off its queue) reaches the caller as `onStarted`, at most once per task — repeats, unknown ids and lines after the result are ignored, and the line never settles a task. A worker that never sends it (the media worker) simply never calls it; the caller's first progress is the fallback (`RunHandle.progress` starts a queued run), never the client. A task cancelled while still waiting in the Python worker's queue is answered `CANCELLED` and never started. A crash rejects only that worker's tasks; the caller falls back to the in-page path (I1).
- **The docs index** ([docs/docsIndex.ts](../../src/kernel/docs/docsIndex.ts)) is pure: a hand-rolled frontmatter reader (no YAML dependency), headings outside fenced code with GitHub-style slugs, a scored search (title 5, description 3, heading 2, name 2, body 1) and in-page link resolution. The Docs Hub plugin feeds it the handbook, the in-repo plugin docs and the enabled installed plugins' docs.

### Boot order

[BrollCanvasApp.tsx](../../src/BrollCanvasApp.tsx) does two things. **At module evaluation**, before React mounts: `installLogBridge()`, then `armCoreSurfaces()` and `installKeyRouter()` (so the router's capture listener is the first one on the window), then the zoom guard, the poster-repair sweep and the media jobs (`armMediaJobs()`). **In its boot effect**, each step contained so a failure never leaves the app on the splash: `registerCoreCommands()`; `registerCorePlugins(pluginHost)`; then the awaited steps **settings** (`loadSettingsAndApply` — values in memory before anything can run) → **theme** (`applyStoredTheme`) → **installed plugins** (`discoverInstalledPlugins`) → **plugins** (`activatePlugins`: apply the switched-off core plugins, `activateAll`, re-apply a stored theme an installed plugin owns) → **app** (`initApp`, which also arms the outcome sink before the first canvas opens) → **agent bridge** (last, so tools see a booted app) → **worker bridge**. The media wiring, the history wiring and the host wiring run at module evaluation when first imported.

### The folder rule

[tests/kernelImports.test.ts](../../tests/kernelImports.test.ts) reads every file under `src/kernel/` through Vite's raw glob and fails on any runtime import of `react`, `react-dom`, `@xyflow/*`, `@tauri-apps/*`, `zustand`, or a relative import that resolves into an app folder (`state`, `canvas`, `gen`, `media`, `library`, `docs`, `prompts`, `terminal`, `projects`, `platform`, `storage`, `commands`, `plugins`, `agent`, `worker`…). Type-only imports are erased and allowed. No `.tsx` file may live under `src/kernel/`. The test also asserts the kernel files it must keep covering exist, so deleting a folder cannot silently shrink the rule. The platform globals (`indexedDB`, `URL.createObjectURL`, `Blob`) are allowed — they are the platform, not a slice.

## Decisions

### The protocol

| Decision | Why | What we rejected |
| --- | --- | --- |
| Every wire shape is a zod schema with a `.describe()` on every field; objects are `strictObject`. | Agents, the palette, the Settings form and the Docs Hub read the strings; a typo'd key must be an error, not a silent drop. | Hand-written TypeScript types with prose docs (they drift and nothing can serve them to an agent). |
| zod v4 is the schema library. | `z.toJSONSchema()` is what `describeCommand` and the MCP `describe_command` need; one package. | zod v3 plus `zod-to-json-schema`. |
| `describeCommand` exports params in JSON-Schema **input** mode. | A field with a `.default()` is optional for the caller; output mode lists it as required and misleads agents. | Output mode. |
| `KernelError` is `{ code, message, detail? }`; the message never contains the code; `toJSON()` keeps the stack out of the wire shape while `toKernelError(new Error())` puts it in `detail`. | Cards and agents show the message; the Terminal's copy button wants the stack. | Dropping the stack (loses debugging value); putting the code in the message (double text on cards). |
| `toKernelError` adopts anything with a string `code` by duck-typing. | Transports keep their own error classes; the kernel never imports a provider's error type. | A kernel base class every error must extend. |
| Two codes that look alike stay distinct: `CONFIG_MISSING` = a declared setting is unset; `NOT_CONFIGURED` = a transport has no endpoint. | One says "fix it in Settings", the other says "the client has no base URL"; both are soft codes the Terminal shows as warnings. | One code for both meanings. |
| Command names are `namespace.verbObject`; event names `namespace.nounPastTense`; both camelCase, one dot. | One rule for humans, agents and the hub's pattern matching; `://` names are refused on purpose so Tauri traffic never mixes with app events. | Free-form names. |
| Node-type ids are camelCase with at most one dotted namespace (`flow.imageGen`); core types stay bare (`asset`). | A provider plugin owns its types; the namespace is the plugin's manifest `namespace`. | Deriving the namespace from the kebab plugin id (cannot satisfy the regex). |
| Port ids may be kebab (`note-out`) as well as camelCase. | An installed plugin's handle may carry a kebab name; the v14 migration still names `note-out` to find an older save's note arrows. | Forcing camelCase. |
| `handleId` = `<src>:<locator>` with the locator untouched. | Blob keys nest (`poster:genvid:<id>`) and paths contain `:`; the variant prefix alone keeps them apart. | Hashing the locator (unreadable in logs); splitting on `:` (breaks nested keys). |
| `assertPayloadSerializable` is a plain-JSON whitelist plus React-Flow node / edge detection by private keys and string endpoints. | Catches bytes, Dates, Maps, class instances, cycles and whole graphs leaking into events, while a compact agent graph passes. | A structured-clone check (over-broad: Dates and Maps are fine there); a `{id, position, data}` shape sniff (rejected `graph.get`'s own output). |
| ONE status vocabulary lives in `status.ts`: `NODE_STATUSES` = `idle` + the six run statuses, plus the flags `stalled` and `unresponsive`; anything else reads `unknown`. | Every surface — the card pill, the Navigator, the Inspector, Processes, agents — speaks the same seven words; the one presentation table is exhaustive over the list, so a new word without a branch fails the type check. | Per-feature words (`generating`, `processing`, `ready`) with their own spinners and readers. |
| The run transition table lets `queued` go straight to `cancelled`, `failed` or `interrupted`. | A waiting job may be rejected or cancelled before it ever starts, and still ends honestly. | Forcing every run through `running` first. |
| `interrupted` is an outcome word, never a move the running app makes: a card reads it from a `lastRun` the load-time migration wrote, or from its manifest's orphan rule. | The registry lives in memory and dies with the page; what survives a closed app is the card's saved data and its manifest. | A status word in saved data; a sentinel prefix inside `data.error` that every reader has to parse. |
| `LastRunSchema` is strict and records `wrote` — the keys the settle's patch wrote (`@box` = the node's box). | Undo needs to know exactly which keys came from a settle so it can carry them across a restore. | Inferring the settled keys at undo time. |
| `RUN_OWNED_KEYS` and `RETIRED_NODE_KEYS` are exported constants that the manifest schema, the grep gate and the migration all read. | One list per rule; a new reader cannot drift from the writer's list. | Hand-copied key lists per file. |
| A manifest's `defaults` refuse a run-owned or retired key inside the zod schema (`BAD_MANIFEST` naming `defaults.<key>`). | A new card has no outcome and no word; an installed manifest is refused by the same schema as a bundled one. | Trusting authors; a check in the host alone. |
| `node.statusChanged`'s `status` is a `NodeStatusSchema`; `recorded` stays optional in the schema although every emitter sets it. | The schema refuses any word outside the vocabulary; making `recorded` required is a wire change no reader needs. | A free string; a required flag for its own sake. |
| Trust is host-decided provenance (`PluginRecord.trust`, `origin`), never a manifest field. | A `plugin.json` read off disk must not be able to claim `core`. | `trust` in the manifest. |
| The worker wire (`protocol/worker.ts`) is the authority; the Rust structs mirror it and the two-language hash fixtures are the drift gate. | One language-agnostic NDJSON contract lets any worker plug into the unchanged supervisor. | Rust as the authority (the tests live in vitest). |
| The Library's data model is protocol (`libraryTypes.ts`). | Core's seam and the Documents tab need the item shape without importing the plugin; the sidecar manifest is a documented format anyway. | Duplicating the shape in the seam. |

### Commands and the bus

| Decision | Why | What we rejected |
| --- | --- | --- |
| Commands are the only door in: every user-initiated mutation goes through `dispatch()` (I12); the exempt classes are named in [commands.md](../handbook/commands.md). | Agents and humans must have the same power; the action log must be complete. | Direct store calls from views (invisible to agents, no log). |
| A key binding answers a command (dispatched with `source: "keyboard"`) or a `local` view-state action — never a store write. | A key does exactly what the matching click or agent call does, logged the same way (I12, I18). | Key handlers that change stores directly. |
| Failures are values (`CommandResult ok: false`), never throws across the bus; hooks are wrapped so a throwing hook still yields a value. | A UI or an agent handles one shape; a throwing availability probe must not crash a keypress. | Throwing `KernelError`s out of `dispatch`. |
| `UNKNOWN_COMMAND` names the three closest registered names (edit distance). | An agent's typo gets a fix in the detail instead of a dead end. | A bare "unknown". |
| Availability is answered by injected probes; `canvasOpen` = `projectOpen && canvasStore.id !== null`. | The kernel reads no store; the project gate can sit over a store that still holds a canvas (C3). | Trusting `canvasStore.id` alone. |
| The bus validates a declared `result` schema (`BAD_RESULT`). | A wrong query shape fails in a test, not in an agent's lap. | Trusting handlers. |
| One user action = one snapshot (I5): `internal` bodies snapshot once and only on a real change; the bus supports `boundary` but the roster test forbids it for core commands. | Every existing doorway snapshots itself; a second bus-side snapshot would double undo steps. | `boundary` for every new handler (two paths to audit). |
| The double-snapshot guard covers only the handler's synchronous window, in one module-level slot. | Async handlers snapshot after an `await` (pickers, generation); JS is single-threaded, so one slot is exact on any bus. | A Set of active ids (false positives across overlapping commands). |
| The action log records every command but a read, selection-only ones too, and `terminal.clear` never clears it. | Audit data lives in the kernel (C17); filtering is the Terminal's job. | A `logged` flag on `CommandSpec`. |
| A read (`risk: "read"`) leaves no audit line: no action-log entry, so no durable-history row and no Terminal "cmd" line, whatever its source; a failed read still emits `command.failed`. | The Storyboard, the briefing and agents re-read plans, verdicts and budgets on every change: those reads filled the 200-row ring and the 2000-row history and evicted a person's decisions (FR-REV-05 wants the trust switch in the history). The label already said what a command may do; the risk is a mislabelled read hiding its calls, so `read` is a promise the command changes nothing. | Logging reads at debug level (they still evict decisions); a separate `audit: false` flag; dropping the failure warning too. |
| Registration refuses (`BAD_COMMAND`) a spec labelled `risk: "read"` that declares an `undo` other than `none` or is `structural`. | A read's calls leave no audit line, so a plugin that put the label on a mutating command would hide its changes; `undo` and `structural` are what the bus can see of a change, so it checks them once, where the command enters. | Trusting the label; checking at every dispatch; auditing a read's effects at run time. |
| The action log stores a bounded summary of the params and masks secret-named keys. | 500 dropped files must not become 500 entries of paths; a value under `secret` / `token` must never sit in a log. | Raw params; a per-command redaction list. |
| `snapshotted` is counted from real `noteSnapshot()` calls. | The Actions chip offers Undo only for entries that really snapshotted (an unchanged prompt commit does not). | Inferring it from the undo mode. |
| Source tags: `dispatch` defaults to `ui`; the key router says `keyboard`; plugins are stamped `plugin`; the tool layer stamps `agent`, which drives the ⚡ badge. | A human must always see what an agent did. | One anonymous source. |
| `agentVisible` is enforced at the tool layer, not the bus; human-only handlers check `source === "ui"` themselves. | The bus would need to know who is asking; the two agent doors (the dispatch tool, `recipes.apply`) both gate on it. | A bus-side visibility check. |
| The `plugins.*` management commands, `secrets.set / clear`, a dangerous setting's dangerous value and `engine.setMode` with test mode off accept `source: "ui"` only. | Enabling arbitrary code and spending money are human decisions; for a program a confirm word is a lookup, not a decision (C15, C23). | Agent-visible switches behind confirm words. |
| Destructive commands (`workspace.deleteCanvas`, `project.delete`, `plugins.uninstall`) keep a required parameter. | The palette never runs them from a bare Enter. | A `destructive` flag on `CommandSpec`. |
| `canvas.setNodeParams` takes a strict whitelist (`model, aspect, batch, videoModel, mode, durationSec, text, name`) — never a status, `genId`, `batchId` or `picked`. | Agents must not forge card status or provenance. | An open `patch: record`. |
| `src/commands/` is an app folder and `keymap.ts` never imports it. | The definitions pull the whole app (the controller, generation, Tauri dialogs); the keymap test runs in Node. | Registering from inside each feature module. |
| Handlers that read a lazily initialised store `await` its `init()` first; heavy modules are loaded with a dynamic `import()` inside the handler. | An agent may dispatch before a tab ever mounted; the boot bundle must not grow. | Static imports in the definitions. |
| `history.undo / redo` take `{ surface? }` and ask `focusedHistory`: the named or active surface's history first, the shown tab's provider only when no surface names one; Ctrl+Z, the palette and the agent's `undo` tool all dispatch them. | Ctrl+Z after an edit in the strip under the canvas must undo the strip, not the canvas behind it; a plugin document needs a way into Ctrl+Z; an agent's bare `{}` follows the panel the user clicked last. | Routing undo by the tab alone (a strip edit on the Canvas tab would undo the canvas); the timeline listening for Ctrl+Z itself (the agent tool would still undo the canvas). |
| A history provider's `undo` / `redo` take an optional `{ source }` that `history.undo` / `redo` fill from the dispatch; a provider refuses a source by throwing (nothing moves). | The plan's history writes straight to the plan store, past the person's-yes rules an agent's `plan.patch` meets; it must tell a person's Ctrl+Z (`keyboard`) from an agent's call. The other providers ignore it, so the canvas and the Studio are unchanged. | A person-only `history.*` command (it would take the agent's undo of the canvas too); a provider reading the bus's active command. |
| The catalog page and the events page are generated from the live registry and drift-tested (I14). | Docs that lie are worse than none; the test names the missing row. | Hand-maintained lists. |
| The duplicate-request hint hashes the app model id + `testMode` + `engineMode`, never the wire string; refs join by their best stable identity; generation always proceeds. | The wire mapping is private to the provider's client; test mode collapses every model to the free tier; skipping a non-deterministic generation would be a lie; the hint under-firing is the safe direction. | Hashing the wire model (collisions, keys flipping on a toggle); skipping the request. |
| The duplicate check fires once per Run click, fire-and-forget, through the injected `configureGenHistory` seam. | Card insertion stays synchronous; a batch of four must not toast four times; IndexedDB stays out of the generation tests. | Awaiting IndexedDB before inserting cards. |
| A recipe replays each step through the child dispatch, so a recipe = N snapshots and each step wears the caller's source. | The steps are separate user actions; collapsing them needs batch-snapshot machinery no other command has. | One snapshot per recipe. |
| `recipes.save` refuses a step whose summarised params carry `<secret>` or a truncation marker. | A replayed masked secret would corrupt data. | Saving raw params (the log holds none). |

### Spending

| Decision | Why | What we rejected |
| --- | --- | --- |
| Approvals live in memory and last the session; nothing persists them. | A budget is a person's decision for today's work, not a standing permission an agent finds next week; a restart returns to "ask a person". | Approvals in `broll-kernel` (a forgotten budget would keep paying). |
| A click is an approval of exactly that run: the yes creates an approval of exactly the quoted amount, holds it for that run alone, re-prices after the yes, and revokes it if the run fails. | The sum the person saw must be the sum spent, and a click must never leave a budget behind for an agent. | A click that tops up the project budget; trusting the first quote after a popup that may stay open for seconds. |
| Agents need a budget a person set: an agent's (or a plugin's, or the system's) paid command runs only when a held approval covers its quote; an unknown price never runs for them. | Closes O-14 ("an agent can spend once test mode is off"); FR-PAY-03 wants an amount a person approved before any paid request. | Trusting test mode alone; a confirm word an agent can read from `describe`. |
| The gate is ONE bus step (`passSpendGate`), keyed on `spec.risk === "spend"` and priced by the spec's `price`; non-paid commands never await anything new. | Every door — a click, a key, a recipe, a plugin, an agent — passes one check; the synchronous path of every other command is unchanged. | A check in each paid handler; a separate "paid" dispatch function. |
| The price context carries the calling agent (`PriceCtx.agent`, the same `{ session, role }` the handler gets). | A price may refuse for WHO is asking — a slot another agent claimed — before anything is held; a refusal from the handler would come after the hold. | Refusing only in the handler; a second gate step for claims. |
| A paid command dispatched by a paid parent's own handler draws on the parent's approval (its cover), up to the parent's amount; the cover closes when the parent ends and rides only on the options the bus's own `cctx.dispatch` makes. | `gen.rerun` dispatches `gen.run`: one request must be asked and held once; a free parent cannot launder a paid child; a forged option object carries nothing. | Skipping the gate for every child; matching parents by `ctx.commandId` (a caller can write that). |
| A hold draws on the plan's own approvals first, then the project-wide ones, oldest first, split across approvals. | `remaining` is then exactly what can still be spent; a plan's budget is not eaten by canvas work. | One approval per hold (a refusal while the total remaining would cover it). |
| A hold settles when the handler finishes and releases when it throws; a failed click run also revokes its own approval. | The bus sees the command, not the provider's bill (NFR-SAFE-02: a failed paid command must not keep money reserved). | Settling on the run's end (a second lifecycle for the book to follow). |
| A revoked approval keeps its record (amount, used, held) and has nothing left to hold. | The session's history of what a person approved and what it paid for stays readable; nothing is deleted. | Deleting the approval (its used credits would vanish from the totals). |
| Every amount names its unit (`credits` or `usd`) and a hold draws only on approvals of the quote's unit. | A provider that bills in dollars cannot be measured against another provider's credits; one number with two meanings lets one pay for the other. | Converting at a rate (there is no honest rate between a provider's credits and dollars); unit-less numbers. |
| The book's moves are also LINES of an append-only ledger in `broll-kernel`; the approvals themselves still last the session. | The audit trail must survive a restart and never be edited (FR-PAY-05); a forgotten budget must still not pay tomorrow. | Persisting the approvals; updating a hold's row when it settles. |
| The book writes in the background (`append`, never rejects); a paid request's intent is AWAITED (`write`, rejects) and a failed write refuses the send. | A command must not fail because a log line failed; but a request the ledger does not know of could be paid twice after a crash (FR-PAY-04). | One rule for both (either a book move blocked on the disk, or a send that can beat its own record). |
| ONE app ledger (a module singleton, memory until boot points it at the database); a bus may take its own through `createSpendBook({ ledger })`. | The gen-kit's request loop and the spend book must write the same record without the kit reaching into the bus; Node tests stay off the database by default. | A ledger per bus (the kit would need the bus); opening the database at module load (the kernel must run in Node). |
| An agent's `spend.ledger` reads only the open project's lines (none open = an empty page); every project's is a person's read. | An intent line carries the whole request — prompts, references, the plan — and an agent in one project must not read another's. | One scope for every reader; stripping the request from the line (a resolve re-sends it). |
| An unsure ending (timeout, broken connection, a provider error after the send, the app closing) writes no outcome; the request stays unfinished until a person asks the provider. | A timeout does not mean the provider did not charge; marking it failed invites a second paid send. | Marking every timeout failed; re-sending unfinished requests at start-up. |
| The sole-account switch is ONE kernel setting, `kernel.soleAccounts`, a comma list of provider ids (default empty = compare nothing). | Setting keys are camelCase words (`kernel.soleAccount.<providerId>` cannot be a key) and a provider can be added later without a new setting. | One setting per provider declared by the kernel (it cannot know the providers); a setting in each provider plugin (reconcile is a kernel concern). |
| `spend.reconcile` keeps its last reading per provider in memory, and "paid" = the quoted shares of the provider's requests that ended done since then. | A read writes nothing (`risk: "read"`), so a reading cannot be a ledger line; the ledger knows quotes, not the provider's bill. | A reconcile line in the ledger; comparing against settles (a settle does not name a provider). |

### Events

| Decision | Why | What we rejected |
| --- | --- | --- |
| Events are the only door out; listeners run in a microtask. | Listeners always see the store already updated. | Synchronous delivery (listeners read half-applied state). |
| `work.pendingChanged` alone is synchronous. | The counter it feeds is read right after an `await` in tests and in the shell bar. | Making every event synchronous. |
| Bursts go through `emitThrottled`: one timer per key, trailing edge, last payload wins; a pending key is flushed on a canvas switch and dropped on a run reset. | Anything firing per pointer move must coalesce (C9); a stale change must land before the next `canvas.opened`; a reset must leave no ghost progress. | Cancelling the pending change on switch (drops a real notification). |
| Payload validation runs at call time for throttled emits and in DEV only. | A bad payload must blame its call site and fail a test — not cost a user a deep object walk per event. | Always-on validation. |
| A string under a key named `secret` / `apiKey` / `token` / `password` / `passphrase` is refused outright (`BAD_PAYLOAD`). | A secret never rides an event (C30); the gateway's bearer token is therefore a Tauri invoke result, never a hub payload. | Renaming the token field to smuggle it past the guard. |
| `agent://request`, `worker://event` and `worker://metrics` are Tauri events, not hub events; the one hub summary is `worker.statusChanged`. | Gateway and supervisor traffic is not app state; the hub's name rule refuses `://` by design. | Renaming them to fit the hub. |
| A throwing listener is contained and never stops the others; unsubscribe is idempotent. | One bad plugin listener must not break the app (C29); a double-called disposer must not tear down a later subscription. | Letting the exception propagate. |
| `canvas.changed` is a content signal: `rev` bumps only for a content change, and the event carries `{ canvasId, rev?, reason }`, keyed on a stable id. | A selection click, a React Flow measurement, a drag frame or a pan must never wake an autosave; consumers key on the payload's canvas; factory stores stay silent. | A bump per store write (every selection click would schedule a save); keying on "the current canvas". |
| `node.statusChanged` has exactly two emitters: the run registry (live moves, `recorded: false`) and the settle (`recorded: true`, after the write). | A listener can tell a live move from a recorded outcome; nothing else may speak a card's status, so a node-data patch announces nothing. | Node-data writers announcing their own words; one undifferentiated event. |
| `studio.poolChanged` is announced only by the canvas graph index; a plugin never emits it. | The index already classifies every store write, so the pool is recomputed on a structure change, never on a drag frame; one announcer cannot double-fire. | A canvas-store subscription that recomputes the pool on every write (an O(N) scan per drag frame); plugins announcing it. |
| `terminal.entry` carries ids only, never the text. | A wildcard listener must not become a second log. | Full-entry payloads. |
| `run.statusChanged` on a terminal status is followed by `run.finished`, with a pending `run.progress` flushed in between. | A trailing note must never land after the finish. | Leaving the throttle to fire late. |
| The log bridge subscribes once to `*` and to the action log; the Terminal service subscribes to `command.failed` only; the ring is 2500 and evicts non-errors first. | "Everything shows in the Terminal" must not depend on sixty call sites; failures are never narrated twice; chatter can never evict an error (C17). | Sprinkling `term.*` everywhere; a second ring. |
| Successful commands are narrated from the action log, not `command.completed`. | The log holds the bounded, secret-scrubbed params and the snapshot flag. | Subscribing to the event (double narration on failure). |
| An unknown event name inside a core namespace warns in DEV. | `canvas.change` is a typo, not a plugin event. | Refusing it (plugins may legitimately add names). |

### Runs

| Decision | Why | What we rejected |
| --- | --- | --- |
| The kernel guarantees the lifecycle; plugins and transports only enrich (started, progress, label, kind, lane, verb, an attached cancel). | Every run ends in exactly one terminal state even if the author does nothing (I13). | Plugins setting statuses by hand. |
| The engine owns the `AbortController` and the `RunRecord`; the queue only observes the signal. | The record needs `cancel` attached where it is created. | Queue-owned controllers. |
| A cancel is calm: an info line, no error text, no snapshot; every card of the run settles `cancelled`. | A cancel is not a failure and not an edit of the graph. | A red failed state. |
| `run.cancel { nodeId }` reaches a card's run through the registry alone (`cancelByNode` over the run's `nodeIds`); it answers `cancelled: 0` for a card that already finished; an unknown `runId` is `NOT_FOUND`. | Card 3 of a ×4 batch reaches the batch's one run; clicking ✕ as a job settles is a harmless race. | A fallback that read a stamped run id out of node data; a red toast for the race. |
| `stalled` is derived at read time from the last heartbeat (120 s), no kernel timer. | Same visibility for agents and the tab, zero background timers, testable with an injected clock. | A 15 s sweep inside the kernel. |
| `unresponsive` is a stored flag the run's owner sets from `worker.statusChanged`, never a status. | The wiring cannot know which runs ride a worker; the transition table stays honest. | A seventh status; flagging every active run from the wiring. |
| A worker crash mid-scan never ends the run `interrupted`; the scan falls back per file and ends `done`. | The digests are byte-identical either way (I1); calling a finished scan interrupted would lie to the history tail. | Failing the scan on worker loss. |
| A transition on a finished run throws `BAD_TRANSITION`, not `NOT_FOUND`; owners use `safeTransition`. | "No legal targets" is the honest message; a bookkeeping slip must never break a generation. | Letting `transition` throw into the engine. |
| A finished run drops its `cancel`; the recent ring holds 100. | A "Recently finished" row must not show a Cancel that can only fail; 100 controllers must not stay reachable. | Keeping the function on the record. |
| `RunRecord` holds ids and strings; `error` is the plain wire shape. | A snapshot of the registry is always serialisable. | Error class instances on records. |
| Runs carry `projectId` (stamped at creation) and gen runs carry `runKey`; every settled result card — done, failed or cancelled — carries `data.runId` from the settle patch. | History scopes per project; the duplicate index needs the key; `run.show` and the card's provenance need the id, and a failed card is the one whose run the user wants to open. | Looking the project up at write time; a `runId` stamp written mid-run (a store write while the run works); `runId` on done cards only. |
| Finished runs and the action log persist (2000 each, FIFO) under sortable `${ts16}:${id}` keys, written through one serialised chain with swallowed errors and a 500 ms debounce. | Dispatch never waits on IndexedDB; newest-first is a backwards cursor; history failing must never break the app. | Per-entry writes; a 2000-record `getAll`. |
| A stored run keeps `nodeIds` (when not empty), `lane` and `verb`, and drops `settles`, `ahead`, `cancellable` and `stalled`. | A stored run keeps facts, not live contracts or derived flags; it is an IndexedDB value, not an index, so no version bump. | Storing the raw view. |
| The action log is tracked by entry identity, not length. | A full ring never grows, so a length delta would silently stop persisting after the 200th command. | A length delta. |
| A factory reset flushes and permanently stops the history writer before deleting. | Its enqueued writes would re-create the database mid-delete, and the reset command's own success entry lands after its handler. | Letting it run (a ghost database). |
| A pasted result card keeps its `runId`. | The bytes really came from that run. | Remapping (points at a different node's run); dropping it. |
| Library scans create runs directly through the registry singleton. | The Library's store holds no `RunHandle`, and a handle cannot reach every status a scan needs. | Threading a handle through the scan. |

### Runs on cards (the node status standard)

| Decision | Why | What we rejected |
| --- | --- | --- |
| A card's live state lives only in the run registry, looked up by node id — never in `node.data`, an undo snapshot or a save. | Nothing stale survives a reload, an undo or a save; a progress tick costs no store write (a mid-run status write costs one canvas-store commit per card per phase, and a transcriber's progress at 5 a second would re-arm the autosave on every tick). | Status words and progress written into node data mid-run. |
| A run on cards names every card (`nodeIds`) and the canvas captured at start; `createRun` refuses cards without a `canvasId` (`BAD_PARAMS`). | The outcome must land on the canvas the card lives on even after a canvas switch. | Reading the open canvas at settle time; a soft fallback that would silently drop the requirement. |
| A bare `nodeId` means `nodeIds: [nodeId]`; an explicit `nodeIds: []` is a run about a card that drives no card's status. | `ctx.runs.start({ nodeId })` must make the run the card's live status; the primary-node pointer stays usable for history and the Processes card button without claiming the card. | Requiring an explicit `nodeIds`; making `nodeId` always imply `nodeIds`. |
| One active run per card; a second is `BUSY`, written to the Terminal as a warning; generators are never in `nodeIds`. | Two runs racing for one card's status cannot both be shown truthfully; the detail says how to cancel or wait; Run stays clickable on a generator. | Queueing the second run; last writer wins; logging BUSY as an error. |
| Runs begin `queued`; the owner calls `started()` when the work really begins; the SDK starts a run on its first `progress()`, and `done()` from queued is running → done in 0 ms. | A task waiting behind a busy worker or in a full queue must read "Queued · N ahead", not "Running"; an author who never calls `started()` still ends correctly. | Running at creation. |
| `ahead` is derived within a lane for queued runs; when a run finishes, only the later queued runs of that lane are notified. | The position changes whenever an earlier run leaves, so a derived number cannot drift; every other card's view keeps its identity. | A stored queue index; notifying the whole lane. |
| `activeForNode` returns a frozen view cached per card, the SAME object until that card's run changes; the per-card `stalled` flag is what `refreshStale` last computed, while `getRuns` keeps its read-time derivation. | `useSyncExternalStore` must see a stable identity — a clock tick must not change it; 400 cards subscribe with O(1) notifies. | Deriving `stalled` inside a cached view (stale or identity-breaking); a whole-registry subscription per card. |
| Card notifications are synchronous, fired inside the registry change, with listener throws contained. | A subscriber re-reads `activeForNode` at once and ordering stays simple; a DOM-free kernel file has no frame scheduler to batch with. | Batching notifies per animation frame. |
| A progress call notifies a card only when the rounded percent or the note changes; `attachCancel` and `setUnresponsive` only when their flag flips. | Zero re-renders for changes nobody can see. | Notifying on every call. |
| `reset()` notifies the cards that had live runs, then clears. | The factory reset calls it, and mounted pills must re-read. | A silent reset. |
| The registry announces `queued` and `running` per card with `recorded: false`, and a terminal move only for `settles: false` runs. | A settling owner announces the outcome after it wrote `lastRun`, so no listener hears "done" before the outcome exists. | The registry announcing every terminal move. |
| `run.created` carries `lane` and `verb`, not `nodeIds`. | Processes and agents learn them from the event; the per-card `node.statusChanged` events already name the cards. | `nodeIds` in the payload. |
| `settleNodeRun` / `settleNodeRuns` are the ONE writer of `lastRun`, `needsProbe` and `unreadable`; the kernel file is store-free and the app injects the sink. | One place decides where an outcome lands (the open store, a stored document, nowhere) and announces it once; the kernel still runs in Node. | Each owner patching the open canvas (an outcome is lost when the user switches canvases mid-run). |
| On the open canvas a settle is ONE store commit through the background patch queue (one arrival, `queueMany`), flushed at once, with no undo snapshot. | A ×4 batch is one commit, not four, in every environment; the card shows its outcome in the same frame the run leaves; an outcome is not a user edit. | Waiting for the next frame's flush (one frame of the old status); applying store patches card by card. |
| On a closed canvas a settle runs inside the canvas lane and re-checks whether the canvas opened meanwhile, else loads, migrates, patches and saves the stored document; a missing canvas or card is `"missing"` and a debug line, never a throw. | A settle and a switch onto its canvas are totally ordered; the run's owner must never fail because a user deleted a card. | Per-canvas locks; retrying on conflict; throwing to the owner. |
| A value `undefined` in a settle patch deletes the key, and the outcome records the keys it wrote (`wrote`, `@box`). | "This fact is false now" (`needsProbe` after a probe) travels in the same atomic write; undo carries exactly those keys across a restore. | A separate delete list on the public API. |
| Undo and redo keep a card's CURRENT `lastRun` and the keys a settle in between wrote (the store's ledger covers a card undo removed while its run was live — [chapter 5](05-state-controller-and-storage.md)). | An outcome is not a user edit: undo must never bring back a "working" picture or erase a result. | Snapshotting at settle; letting undo erase outcomes. |
| Every owner settles BEFORE the run's terminal move: the host for an executor, the engine (it awaits the caller's settle), the ingest probe. | A card always has either its live run or its outcome — never a frame in which the orphan rule reads Interrupted. | Finishing the run first and settling after. |
| `executeNode` returns the executor's `NodeRunResult { note?, resultNodeId?, patch?, value? }`, and an executor never writes status, progress or an outcome into node data. | The host owns the outcome; `value` lets a command return what the run produced (`py.transcribe`). | Executors patching their own card. |
| An executor that returns normally after its run was cancelled settles `cancelled` (and throws `CANCELLED` with `rethrow`). | The run already reads cancelled; the card must agree with it. | Settling `done` because the work finished anyway. |
| `py.transcribe` reaches the host through the same `runExecutor` seam as the card's Run. | One path, so `BUSY` covers both doors and both read the same in Processes. | A second `ctx.runs.start` path inside the command; a new `ctx.nodes.execute` API. |
| `runs.start` captures the canvas through the injected `HostDeps.openCanvasId`. | The kernel reads no store. | The host importing the canvas store. |
| `nodeRunView` is pure: the run, else `lastRun` (malformed → `unknown`), else the manifest's orphan rule (a card with no media → interrupted), else idle. | One reader for every surface, testable in Node, crash-free on bad data (I20). | A fold per surface; a word map in the manifest. |
| Readiness is a fact: `isMediaReady` = a handle + no `needsProbe` + not `unreadable`; `isMediaSettled` = the facts without the handle. | A word in a card's data neither vetoes nor grants usability; a mirrored Audio card can still draw its source's bytes. | Comparing a "ready" word. |
| `graph.get` puts the derived `status`, `lastRun` and `mediaReady` beside each node's data, with the run registry injected (`GraphRuns`); `status` appears only on types that show one or cards that ran, `mediaReady` only on media cards. | Data stays the whitelist of stored fields, so "no raw status" is checkable; `compactGraph` stays pure; generators and notes stay compact. | Overwriting `data.status` with the derived word; `status: idle` on every node; reading the registry inside `graphView.ts`. |
| The stale ticker that calls `refreshStale` every 15 s exists only while the registry has an active run. | An idle app holds no timer at all. | A permanent interval; a timer inside the kernel. |

### The worker wire and the client

| Decision | Why | What we rejected |
| --- | --- | --- |
| The wire has an optional `started` line (in both `WorkerMessageSchema` and `SupervisorEventSchema`); the supervisor forwards it with one match arm; the Python worker sends it the moment a task leaves its queue. | A task behind a busy worker must read Queued until the worker really takes it; a worker that never sends the line (the media worker) keeps working unchanged. | A required line (every worker changed at once). |
| `onStarted` fires at most once per task; repeats, unknown ids and lines after the result are ignored; the line never settles a task. | The run moves to running exactly once, and a late line is harmless. | Treating every `started` line as an event. |
| The client never infers `started` from the first progress line; that fallback lives in `RunHandle.progress`. | The wire contract stays crisp; the SDK rule covers a worker that never sends the line. | A client-level "progress implies started" rule. |
| A task cancelled while still waiting in the Python worker's queue is answered `CANCELLED` and never started. | The client already rejected it; running it would only keep the worker busy. | Emitting `started` and letting the handler's first cancel check stop it. |
| An executor's lane and verb ride its registration (`ctx.nodeTypes.register(…, executor, { lane, verb })`), stored on its `ExecutorEntry`. | `executeNode` is the only place an executor's run opens, and `ahead` needs the lane from the moment of creation. | A property hung on the executor function; a manifest field; setting the lane after creation (no such API). |
| A worker-riding executor mirrors `worker.statusChanged` for its OWN worker id onto `setUnresponsive` for the whole run, queued included. | A queued task waits on the same stuck worker; the media worker's verdict is not a transcription's. | Listening only while running; taking every worker's verdict. |

### Key surfaces and undo by surface

| Decision | Why | What we rejected |
| --- | --- | --- |
| Every key event has ONE owner, chosen by where the user is: a pure surface registry in the kernel, a pure decision (`route.ts`) and one DOM listener (`router.ts`). | Capture listeners that arbitrate by registration order let the strip under the canvas eat Space during a drag, fire Backspace and Escape twice, toggle play on every auto-repeat of a held Space, and send Ctrl+Z after a strip edit to the canvas; a pure registry is testable in Node. | Per-component capture listeners with `stopImmediatePropagation`; ordering-based arbitration. |
| A key walks the owner, the parents it DECLARED (`extends`), the tab root, then `app` — never a sibling; the walk is cycle-safe. | A parent is a deliberate statement, so a panel never borrows another panel's keys by accident. | Walking the DOM ancestry. |
| `addBindings` rows merge into their surface whenever it exists, even when it registers later. | A plugin adds Ctrl+R to `tab:canvas` without caring about boot order. | Requiring the surface to exist first. |
| `registerSurface` throws on a taken id; every binding declares `repeat` and exactly one of `run` / `hold` (`BAD_MANIFEST` otherwise). | Surface ids are global; a toggle, a delete or an open must say it fires once while a key is held. | A default repeat policy (a held toggle fires on every auto-repeat). |
| A binding whose `run` answers `null` is not consumed and the walk continues. | "Not mine right now" (Escape with nothing selected) must reach the next table, not vanish. | Consuming every matched key. |
| Modals are a stack; `pushModal` returns a disposer that removes THAT entry wherever it sits; the top modal pre-empts every surface, and a blocking one swallows the keys it does not bind. | React StrictMode's double mount leaves the stack right; a dialog over the fullscreen viewer owns Escape. | Popping by id; modals listening for keys themselves. |
| A surface whose chain names a history provider gets that provider or nothing; only a chain that names none falls back to the shown tab's provider. | A strip that names `studio` must never undo the canvas; an agent's bare `history.undo {}` still works with nothing active. | Falling through to the tab's provider when the named one is absent. |
| `ctx.surfaces` namespaces every surface, modal and binding id (a bare modal id is prefixed for you) and removes everything on deactivate, releasing holds. | The same guarantees as commands: a plugin cannot take a core id, and disabling really disables. | Plugins calling the kernel registry directly. |
| The host registers `tab:<id>` for every plugin tab; the core registers its own tab roots. | Every surface on a tab walks the tab root; core and plugin registrations never clash. | The host registering core tab roots too. |
| `ctx.surfaces.pushModal` reads the bindings live through a getter and tracks open modals in a Set with ONE deactivate disposer. | A modal's table follows its component's state; a picker opened a hundred times must not leave a hundred disposers in the host's list. | A tracked disposer per push; spreading the spec (which evaluates the getter once). |
| `ctx.surfaces.activate` only takes ids in the plugin's namespace and is injected as `HostDeps.surfaces.activate`. | A plugin must not steal the canvas's keys; the kernel never touches the router. | Activating any id; the host importing the router. |
| Rebindable actions stay their own registry (`ctx.keys.register`); a binding refers to one by `{ action: id }`. | A rebind in Settings reaches every surface table that names the action. | Fixed combos inside the tables only. |

### Declared card UI and geometry

| Decision | Why | What we rejected |
| --- | --- | --- |
| A manifest's whole `ui` is ONE schema in `nodeUi.ts` (size, header, status, media, ports, badges, tags, `liveOn`, `still`, `component`, `minimapColor`, `dock`). | The node shell, the geometry, the status pill and the media layer all read the same JSON from one file. | The contract split between `manifests.ts` and per-feature fields. |
| Every new field is optional in the schema; every bundled type must declare `size`, `header` and `status`, enforced by `tests/nodeStandard.manifest.test.ts`, not at runtime. | An installed apiVersion-1 manifest keeps loading (the legacy frame); the host treats every test-registered plugin as bundled, so a runtime refusal would break unrelated suites. | Required fields in the schema; a check inside `host.nodeTypes.register`. |
| The geometry is pure kernel maths (`nodeGeometry.ts`, no DOM, React or React Flow); the app's `createNode` is the only writer of a node's box and handles. | React Flow draws every arrow on the first frame without measuring a card, mounted or culled. Declared geometry is one of the pieces of the renderer (with culling, still cards, stable props and the settled level of detail), measured at 400 cards on the release build: pans 18–30 fps → 160–165 fps, cold open 6.2 s → about 0.2 s. | Measuring the DOM; a geometry seam per renderer. |
| Six size modes: `fixed`, `media` (equal area), `buckets`, `width`, `auto`, `switch`; a `buckets` table and a `pending` box reproduce the media cards' sizes (landscape 272×189, portrait 172×330, 170×236 until probed). | The cards keep their sizes, now from the manifest instead of creator code; a `switch` on `kind` gives one asset manifest for video, image and sound. | Forcing the equal-area rule on every card; size literals in creators. |
| `media` / `buckets` size the PICTURE (a bar header and chrome rows are added); `fixed` / `auto` size the whole box; `width` fixes the width and takes the height from the ratio. | A generator is 440×212 and a Captions card 300×200 including their headers; a media card keeps its picture's shape whatever chrome it carries. | One meaning for every mode. |
| An `auto` rule may give `minW` / `maxW` (together); the box then follows the content's width as well as its height, measured by the shell only while the card is live. | The text label's box fits its words both ways, as Excalidraw's; a still card is never measured. | A fixed width with wrapping; measuring every label on load. |
| A header may declare `title: "none"` and `iconSize: "large"`; a port an `icon`; the media section `kindMark: true`; a chip a `tile` and the tone `model`; the card `frame: "none"`. | A generator is its kind icon and its model chip (the provider's letter as the tile) with no title; a reference port's mark is an icon outside the card; a media card wears one kind mark and no header; a text label has no frame. All of it is declared, so the shell draws it one way. | Per-type header components; captions on the ports; a frame on the label. |
| Equal-area rounding is `W = round(w)`, `H = round(max(h, W·h/w))`. | It pins 9:16 → 177×316, 16:9 → 316×178 and 1:1 → 237×237, and rounding never takes picture height away. | Rounding both sides independently (16:9 gives 316×177). |
| `sizeFor` returns `null` when a manifest declares no `ui.size`; the stored size is kept. | An apiVersion-1 plugin's card must keep the box it saved. | Inventing a default box. |
| A port's side comes from its DECLARED data type (an annotation in-port on top, other ins left, outs right); coordinates are integers; a ghost keeps its slot. | A mode toggle or a data change never moves an anchor; integer handles render crisp. | Siding by the resolved type (a port could jump when data changes). |
| `portLayoutForHandles` places an unknown type's ports from the handles its stored edges use (a `note` handle on top). | A placeholder keeps every arrow on an anchor, the note arrow where a standard card has it (I20). | Guessing ports. |
| `ui.ports` presents declared ports only — a key naming none is `BAD_MANIFEST`; keys match a port id in either direction. | Presentation never adds a port; an in and an out port may share an id. | Direction-qualified keys; silently ignoring a typo. |
| A chips function is registered in code by id before the manifest that names it (`BAD_MANIFEST` otherwise); it receives the node and the card's plugin facts (`ext`). | A typo fails at registration, like an unknown data type; a chip can follow a registry (the generator's "2 running") and still be a pure function. | A lazy check at render time; a hook inside the header; a second manifest field. |
| Chips functions have no `ctx` door: bundled code registers them with `registerChipsFn` (core registers `gen.modelChip` once, for the result cards and the generators). | No installed plugin needs one, and refusing an unregistered id at registration is honest. | A `ctx.chips` door before a plugin asks for one; each user of `gen.modelChip` registering it again (the second disposer would remove it for everyone). |
| The status section carries no word map: `pill`, `orphan`, `verb`, `plate`. | Node data carries no status word, so there is nothing to map. | A `legacy {field, map}` entry. |
| A `DataCond` needs exactly one test (`equals`, `oneOf` or `truthy`). | An unambiguous JSON test is the only logic a manifest may hold. | Combined tests. |
| `NOTE_IN` stays an exported constant, and the annotation rule stays in `connectionVerdict`, although no bundled manifest declares the port. | An installed plugin's note card written against them keeps working; the text label itself has no ports — nothing attaches to it. | Deleting the constant and the rule with the note port; keeping the port on every bundled card. |
| `ui.media.sourceFallback` lets a card that mirrors another card's media draw the source's bytes while it carries none. | An Audio card that carries no bytes of its own keeps its waveform through the graph index's source facts, with no graph scan. | A migration copying bytes into old cards; a scan per card. |

### Media contracts

| Decision | Why | What we rejected |
| --- | --- | --- |
| Media moves as handles only; bytes are written once; nothing `fetch()`es whole media for display (I11, C24). | Events and commands stay plain data; disk video streams through the asset protocol. | Blobs on events. |
| One object URL per blob key per session, never revoked (C25); `prime(replace)` revokes its orphan and announces `media.urlReplaced`. | Revoking on unmount would force a storage re-read per re-mount; a replaced key must not orphan its URL. | Revoke on unmount; a GC pass (a measured future decision). |
| The URL cache remembers absent keys. | A tab switch must add hits only — one miss, not one per read. | Re-reading the store per read. |
| The probe cache keys on `canonicalPath \| size \| mtime`; posters of dropped files are content-keyed (`poster:h:<hash>`); session blobs never cache. | A re-dropped file has a new node id, so only a content key can hit; a `blob:` URL can never hit again. | Per-node posters; stat-ing every file before placeholders. |
| Every `<video>` mount reports a slot. | `activeVideoSlots` is the instrument behind "one hover, one fullscreen, one editor" (I17). | Trusting code review. |
| The pool is one kernel selector shared by the canvas menus, the Library guard and the Studio, built on `isMediaReady`; piled cards are included; audio and image cards join by duck-typed predicates. | One selector cannot drift the way three near-duplicate predicates do; a pile is a layout fact; the kernel must not name a plugin's card type. | Excluding piled cards; a type literal for the Audio card. |
| The pool lives on the SDK (`ctx.media.pool()`), and `studio.poolChanged` carries ids only; the agent graph whitelist omits asset paths. | The Studio must be buildable on the public ctx alone; file paths must not leak to agents. | A `media.pool` command. |
| The media scheduler, the play clocks and the picture keys are pure kernel modules; the app injects the frame, idle and busy signals and counts through hooks (`onQueued` → `mediaQueued`). | They run in Node tests; the kernel never reads `performance` or the perf sampler. | Calling the perf sampler from the kernel; the scheduler living in an app folder. |
| `ctx.media.usePicture` / `usePeaks` prefix the owner with the plugin id; a host without the hooks answers pending / `null`. | A scheduler declare REPLACES an owner's needs, so a plugin must never be able to replace or release a need of the app's (a card's owner is its node id) or of another plugin; small test hosts stay small. | Raw owner names. |
| `MediaService.url` answers `null` when the bytes are gone. | Honest for a card whose blob was reset away. | A throw. |
| `MediaStats` carries more counters than the minimum (foreign URLs, peak slots, cache hits / misses, grade budgets, the scheduler's lanes), all described and drift-tested. | An agent and the Processes card read the same numbers. | Five bare fields. |
| The kernel's `databases.ts` uses the `indexedDB` global directly. | The global is the platform, like `URL.createObjectURL`; the reset list is a kernel service by design. | An injected `deleteDatabase` for one call. |

### Registries

| Decision | Why | What we rejected |
| --- | --- | --- |
| Manifests are JSON; code (predicates, per-port type resolvers, chips functions, executors) is referenced by id and registered beside the manifest. | JSON is what `nodes.describe`, the Docs Hub and plugins exchange; a function cannot travel. | Functions inside manifests. |
| `media` is a union data type resolved per node from `data.kind`; an unresolved union source is refused; `resolvePortType` accepts `data.kind` only when it names a member. | A kind-less asset must not enter a generator's ref; `kind: "annotation"` must not make a note edge. | Separate `assetImage` / `assetVideo` types (a saved-document change). |
| `connectionVerdict` is the one legality rule; the canvas rulebook keeps its signatures and calls it; mode gating stays a UI affordance. | Twenty-six callers untouched; agents wire mode-agnostically. | Moving the callers to the registry. |
| Generator out ports and result-card in ports are `system` ports; a system port is refused on either side. | Only the kernel writes result edges; agents wire references, never results. | Special-casing generators in the verdict. |
| A named `sourceHandle` must be a real out port; a note onto an unregistered type is refused. | An agent must not draw from a phantom handle. | Silently falling back to the default out port. |
| `capacityConflicts` answers `{ duplicate, evict }` from the resolved target port (`data.slot` → `targetHandle` → `defaultInPort`); `slot` is a manifest field. | A handle-less edge and an explicit one on the same port must agree; the kernel hard-codes no handle names. | A kernel `SLOT_OF` table. |
| `registerNodeType` / `registerDataType` validate references, treat an identical re-registration as a no-op, and refuse a different manifest for a taken id unless `{ replace: true }`. | A typo in a data-type id, a port key or a chips id should fail at registration, not at render time; a plugin must not hijack `asset`; HMR re-evaluates the manifests. | Throwing on every re-registration. |
| Aliases resolve old node-type ids through every door, are invisible to listings, collide terminally, and die with their type; a manifest may not claim an alias id. | A half-migrated document or an old recipe keeps working for one release without a silent hijack in either direction. | Rewriting every consumer at once; letting a new type steal an alias. |
| `nodes.describe` omits system ports, filters by substring on id / name / category / description, and passes a generator's `models` block through (app ids only). | The manifest schema says system ports are agent-invisible; agents learn what a model can do; wire ids never reach an agent. | A field-by-field query language. |
| The host-side component table subscribes to `onNodeTypesChanged`: a type with `ui.size` + `ui.header` renders on the one node shell, an installed apiVersion-1 type inside the legacy frame, and `default` takes the shell's placeholder path (I20). | A provider armed from `activate` after the canvas built its table must reach React Flow; a node whose plugin is off renders a data-preserving placeholder, never a crash or a blank. | Invalidating only through the ctx path; a frozen table; a component route per type. |
| Contribution registries store React components as opaque values; the shell renders the lists and nothing else. | The kernel never imports React; a tab, panel, overlay or sidebar panel is always a contribution, never a literal in the shell. | A `TabId` brand type (the compiler still cannot check a plugin id). |
| Tab ids are read from the manifest and validated at runtime by `view.set`; never compared as literals (C20). | Widening the view union produces zero compiler errors, so the audit is a test. | A nominal type. |
| `PanelSlot` has exactly three slots: `canvas-right`, `shell-bottom`, `canvas-bottom`. | The Inspector, the Terminal drawer and the canvas timeline are the three real places. | A generic position string. |
| Node menus and Inspector previews are registries. | A plugin's row in a card menu or its player in the Inspector is a contribution, never a type literal in the canvas menus (`canvasMenus.ts`) or the panel. | `hasCommand` checks in core for every plugin. |
| `appliesTo.dataTypes` is manifest-driven through `mediaTypeOf`; `media` never matches audio. | "Sections, not branches"; the colour grade must never apply to sound. | `type === "asset"` lists; a separate sound registry. |
| A theme is a token map applied through an injected applier; removing the active theme restores `default`. | The kernel never touches `document`; an uninstalled plugin's theme must not leave the app painted in nothing. | A theme as a stylesheet URL. |
| `ctx.keys.register` is a registry with namespaced ids; the core's fixed table stays in the keymap. | Fifty-odd rebindable timeline keys cannot be a const in core; a plugin's keys must leave with it. | Editing `KEY_ACTIONS` by hand. |
| Undo providers are found by the active key surface first (`historyOf`), the shown tab second; the app injects both answers. | The kernel never reads which tab is up or which panel was clicked. | The kernel importing the app store or the router. |
| Executors run inside a kernel run under the owning plugin's id; the host installs the runner into the registry. | The registry must not import the host; the card settles whatever the executor does. | `gen.run` importing the host. |
| The dock renders only the manifests' `ui.dock` declarations, each carrying its own `command` and `params`. | Zero branching in the dock; a plugin's button runs the plugin's command. | A `canvas.addNode {type}` for everything. |

### The plugin host

| Decision | Why | What we rejected |
| --- | --- | --- |
| The host lives in the kernel with injected adapters (`HostDeps`); the ctx never exposes the bus or the hub raw. | Testable in Node; every registration is trackable. | A host in app code. |
| The three citizenship obligations are wired by the SDK: a pre-stamped log channel, kernel-owned runs, docs from the manifest (`docs?: never`). | An author cannot forget; every line, run and error is attributable (I13). | Guidelines in a README. |
| Every registration through a ctx is tracked; deactivate runs the author's function, then every disposer in reverse (each contained), then cancels the plugin's runs; a ctx used afterwards throws `NOT_AVAILABLE`; liveness is checked before a registration runs. | A retained reference cannot leak a command, a listener, a surface or a tab; a dead ctx must not register-then-throw. | Trusting `deactivate` to clean up. |
| A throw in `activate` marks the plugin `failed`, emits `plugin.failed`, logs under its channel, cleans its partial registrations and boot continues (C29). | The app never white-screens because of a plugin. | Aborting boot. |
| `activating` is a state; a deactivate during activation waits, then tears down. | A toggle mid-boot must not race. | Ignoring the toggle. |
| Commands and events are namespaced for the plugin (a bare name is prefixed; a foreign namespace throws). | One plugin cannot register `canvas.*` or emit core events. | Trusting the manifest declaration. |
| `runs.start` gives a `RunHandle` that begins queued, carries the captured `canvasId`, and whose `signal` aborts on the user's cancel; a late `done` / `fail` is ignored. | Processes, the card and the plugin always agree on whether a run waits, works or is cancelled. | Runs that start running at creation; a self-cancel on the handle. |
| `ctx.nodeFacts.register` puts a plugin's per-card facts on the graph index (`facts.ext[id]`), id namespaced, disposed on deactivate, injected as `HostDeps.nodeFacts`. | A card or a chips function reads its plugin's facts per card, never the whole graph; installed plugins get the same door the bundled ones use. | Plugins selecting over the canvas store (an O(N²) cost on a populated canvas). |
| `storageBlobs(prefix)` is namespaced to `<id>:`; the host allow-lists legacy prefixes for core plugins. | One plugin never touches another's bytes; the Prompts plugin keeps its users' `promptimg:` data. | Migrating existing keys. |
| `ctx.databases.open` accepts `broll-<id>` or `broll-<id>-…` exactly, joins the reset list at once, and closes a database whose open finished after deactivation. | One plugin never opens another's data; a reset must wipe plugin data too; a pending open must not leak a connection. | A looser prefix check. |
| `ctx.project`, `ctx.media.useUrl`, `usePicture` and `usePeaks` are injected by the host wiring; a bare test host answers `null` / pending. | The kernel never reads the projects store or imports a React hook; small test hosts stay small. | The plugin importing the app store. |
| `ctx.ui.dialog / prompt / confirm` are the app's one popup system; a bare host answers a toast and `null` / `false`. | Never a browser `prompt` / `confirm`; every popup in the app's own style. | Per-feature modals. |
| Settings specs are registered at plugin registration, before activation. | Settings shows a disabled plugin's form. | Registering in `activate`. |
| Register in `activate` through arm functions returning disposers, never at module evaluation. | Disabling must really disable — a module-evaluated provider keeps hitting the wire with its Settings section gone. | Module-level registration with a disable check inside. |
| The Studio is the reference plugin: every kernel interaction through the public ctx; the Library touches singletons directly — both say so in their docs. | The honesty of the claim matters more than the claim. | Pretending every core plugin is ctx-only. |
| The Settings plugin is essential and cannot be switched off. | It is the only place a plugin can be switched back on. | A hidden recovery key. |
| Core plugins are switched off through a persisted kernel setting applied before activation. | A switched-off spender must not re-arm on restart; a session-only switch would. | A session-only switch. |
| Documents and the Canvas are `core` tab contributions registered in the host wiring; the canvas has no component there (always mounted, hidden under other tabs). | The top bar renders every tab from one list; the canvas must keep its React Flow instance alive across tabs (I9). | Special-casing the two in the top bar. |

### Installed plugins

| Decision | Why | What we rejected |
| --- | --- | --- |
| A bundle is imported from a blob URL, lazily at first activation. | Origin-independent (dev, release, tests behave the same); a fresh URL per import is hot reload for free; top-level module code cannot run before consent (C23). | `import(convertFileSrc(...))` through the asset protocol (origin-dependent). |
| Consent is per version; the accepted and the declined version are both remembered; a same-version replace with different bytes re-asks. | A new version may request new contributions; a user who said no is not nagged; an old yes does not cover new code. | Consent once per id forever. |
| Installed plugins are full-trust behind consent, and the consent screen says so in plain words. | There is no sandbox in a WebView with disk access; honesty beats a false promise. | A capability system (not buildable this way). |
| The folder name must equal the manifest id; the install destination is named by the manifest, never the source. | Storage keys and the Terminal channel use the id; the source folder name proves nothing. | Trusting the folder name. |
| `.zip` install refuses `..`, absolute paths and drive letters, caps files at 20 MB, totals at 50 MB and entries at 2000, and strips one wrapper folder. | Zip-slip is the classic installer hole; a plugin is code plus a few assets, not a media library. | Unlimited sizes; trusting entry names. |
| Per-plugin state is one record in `broll-kernel`'s `plugins` store. | The settings service has no per-plugin record shape. | A JSON string under the kernel pseudo-plugin. |
| `fs:allow-remove` is granted scoped to the plugins folder only; uninstall tombstones when removal fails and names the folder. | The one ACL widening, purpose-bound (C23); uninstall must never strand half-removed state. | An unscoped grant; tombstone-only. |
| `globalThis.BCV` (frozen: `apiVersion`, `React`, `h`, `Fragment`, `useMediaUrl`, `useNodeStatus`, `CardPicture`, `CardMedia`, `CardWave`, `cardMediaOf`, `cardMediaFrom`) is the whole bundle SDK beside `ctx`. | Hooks only work from the React the host mounted; a bare `import "react"` cannot resolve from a blob URL; a node plugin needs the per-card status read and the card media layer without importing app paths. | An import map; React inside every bundle; bundles importing `src/` modules. |
| Every per-folder failure is contained: a listed entry with a `problem` plus one Terminal line. | Discovery never throws; the next folder still loads. | Aborting discovery. |
| An installed plugin's docs appear only while enabled and the current version is consented. | An upgrade awaiting re-consent shows nothing of its new code, docs included. | Indexing every folder. |
| The `plugins.*` management commands are UI-only; `plugins.list` is agent-visible. | Enabling arbitrary code is a human decision. | Agent-visible enable / disable. |
| A first install emits `plugin.installed` from discovery; a reload announces even when the plugin stays inert. | The Plugins card and the consent screen must refresh. | Emitting only on activation. |

### Settings, secrets and money paths

| Decision | Why | What we rejected |
| --- | --- | --- |
| One declared `SettingSpec[]` drives the form, the storage, the accessors and the error. | One source of truth; the Settings tab renders from it, never a hand-written form. | A hand-written form per plugin. |
| `require` throws `CONFIG_MISSING` naming the Settings path and the setting key — never a value. | The user can fix it; the detail must not leak a stored value (C30). | A generic "not configured". |
| A secret value never leaves the service except through `require`; `get` answers `undefined`; `describe` and `settings.get` say set / unset; `settings.changed` carries the key only. | Secrets never appear in events, logs, snapshots or "Copy for AI". | Returning masked strings. |
| Secrets go to the OS keychain inside Tauri (`secret_*` commands, service `bcv/<pluginId>`) and to an unencrypted fallback that warns everywhere else. | The browser demo has no keychain and must still work honestly (I1). | Refusing secrets in the browser. |
| `secrets.set` takes `{ secret }`, not `{ value }`. | The action log masks it by name. | A per-command redaction list. |
| The keychain cannot enumerate; secrets are cleared by walking the registered specs, so `clearPlugin` runs before `unregister`. | Without the specs the secret keys cannot be found. | A parallel key index. |
| A dangerous setting's dangerous value needs its confirm word **and** `source: "ui"`; the word stays in `describe` for the form. | For a human the word is a slip-guard; for an agent it is a lookup (C15). | Hiding the word; a confirm-token flow. |
| A legacy `testMode: false` is never carried into a provider's namespace. | Spending must never re-arm silently; one retype of `SPEND` is the cost. | Carrying every value blindly. |
| `rawStored` exists for namespace moves only. | The old namespace has no specs any more. | Registering ghost specs. |
| Boot never blocks on the settings store or the keychain; a failing secret read reads as unset with a warning. | A Credential Manager error or a blocked database must not leave the app on the splash. | Failing loud and stopping boot. |
| Secrets survive a factory reset in both stores (`withSecretsPreserved`); `settings.clearSecrets` is a separate door behind `FORGET`. | A reset that also forgot API keys would be a trap; the browser build keeps secrets in the database the reset deletes. | One confirm for everything. |
| The webview never reads the environment; the Documents key is a declared secret. | No plugin can either; one door for secrets. | An env fallback. |

### Persistence

| Decision | Why | What we rejected |
| --- | --- | --- |
| `broll-kernel` is versioned with an idempotent upgrade that creates whatever is missing. | Stores can only be added on a version bump; one line per new store. | One database per kernel concern. |
| One list of databases (`APP_DATABASES` + `registerAppDatabase`) is what the factory reset wipes; connections close first; "blocked" is reported. | A hand-typed array misses a database; a delete against an open handle is "blocked" and must never be mistaken for done. | Hand-typed arrays; treating blocked as success. |
| A core plugin's database goes in the const list; a third-party plugin's joins through `registerAppDatabase`. | The drift guards check the const; plugins cannot edit it. | One path for both. |
| The probe cache lives in the kernel database. | Probing is deterministic; the cache is kernel state, not a slice's. | A slice-owned cache. |
| Recipes are saved command sequences with `{{param}}` / `{{$N.path}}` templating; built-ins are code-backed and undeletable. | Agents replay what humans did; a later step needs an earlier step's node id. | A DSL. |

### Wiring and the folder rule

| Decision | Why | What we rejected |
| --- | --- | --- |
| Nothing under `src/kernel/` imports React, React Flow, Tauri, zustand or an app folder; no `.tsx` lives there; the test asserts the covered files exist. | The kernel runs in Node and in the WebView unchanged; deleting a folder cannot shrink the rule silently. | Lint comments. |
| The folder-rule test reads sources through Vite's raw glob, not `node:fs`. | The tsconfig has no `@types/node`; adding it would be an unnamed dependency. | `@types/node`. |
| Every kernel module exports a factory and an app singleton; wiring files inject adapters at module evaluation. | Tests isolate; the app shares; zero call-site churn. | A kernel bootstrap that imports the app. |
| `KernelApi` is assembled by injection in `kernelWiring.ts`; `system.snapshot` gives it a production caller. | The kernel-imports gate forbids slice imports. | A kernel that reads the stores. |
| The agent bridge, the worker client, the docs index and the card-outcome writer take their transports, sources and sinks injected. | The same rule: the only files touching `@tauri-apps` for them are under `src/platform/`, and the only file touching the canvas store for a settle is the app's sink. | Kernel files importing Tauri or a store. |
| The key router and the core surfaces install at module evaluation of the app shell, before React mounts. | Listeners on one target and phase run in registration order, and a child's effect runs before the shell's — a router installed from a hook could land after a component's own capture listener and lose Space. | A `useEffect` in the app shell. |
| Boot order: commands → core plugins → settings → theme → installed plugins → plugins → app → agent bridge → worker bridge; each step contained. | Settings must be in memory before any job; tabs must exist before the shell paints; the outcome sink is armed before the first canvas opens; tools must see a booted app; a failing step must not stop the rest. | Activating plugins inside `initApp` (an import cycle). |
| `registerCoreCommands` is idempotent per bus. | StrictMode runs effects twice (C2). | A module flag (breaks tests on fresh buses). |
| The theme applier, the executor runner, the history focus, the node-component table, the outcome sink and the open-canvas reader are configured from app code into kernel modules. | The kernel never touches `document`, the host, the app store, the router or React. | Kernel imports of any of them. |

## Rules that must hold

- **I12** — every user-initiated mutation goes through `dispatch()`; a new control dispatches a schema'd command (**I18**); a key binding answers a command or a view-state `local`; the exempt classes are the ones named in [commands.md](../handbook/commands.md), never new ones.
- **I5 / I19** — one user action = one snapshot; `internal` bodies snapshot once and only on a real change; background patches and settles never snapshot; a drag keeps its live value outside the store and commits once; no core command declares `boundary`; undo keeps a card's current `lastRun` and the keys a settle wrote.
- **S (live run state is never stored; one terminal writer)** — a card's live state lives only in the run registry; `lastRun`, `needsProbe` and `unreadable` are written only by `settleNodeRun` / `settleNodeRuns` on the canvas captured at run start (the load-time migration excepted); every canvas load / save runs on the canvas lane and a lane callback never awaits another lane call; no node data carries a status word, and a manifest's `defaults` may not hold a run-owned or retired key.
- A run on cards names `nodeIds` and its `canvasId`; a card has at most one active run (`BUSY`); runs begin `queued` and the owner calls `started()`; every owner settles before the run's terminal move; an executor writes no status into node data.
- **K (one key owner per event)** — every key event has one owner chosen by where the user is; only `src/shortcuts/router.ts` listens to keys; a plugin binds keys through `ctx.surfaces` (namespaced, disposed with the plugin); every modal pushes a key table; undo follows the active surface (`history.undo { surface? }`).
- **G (node geometry is declared)** — a bundled node type declares `ui.size`, `ui.header` and `ui.status`; the geometry is the pure maths of `nodeGeometry.ts`, and `src/canvas/createNode.ts` is the only writer of a node's box and handles.
- **I11 / C24 / C25** — events and commands carry handles, never bytes; one object URL per key per session, never revoked; nothing `fetch()`es whole media for display; the URL cache is the only minter for blob keys.
- **C30** — a secret never rides an event, a log line, a snapshot or `settings.get`; `SECRET_KEY_RE` keys are poisoned on the hub and masked in the action log; `CONFIG_MISSING` details name the key, never a value.
- **C17** — audit data lives in the action log and the run history, never only in the Terminal; the ring evicts non-errors first. A command labelled `risk: "read"` changes nothing: it declares `undo: "none"` and is never `structural` (registration refuses it otherwise, `BAD_COMMAND`).
- **C29** — a throwing plugin, listener, executor or installed folder is narrated and contained; the app never white-screens because of a plugin.
- **C23** — installed plugins are full-trust behind a per-version consent; no plugin code runs before it; the ACL never widens for convenience; the webview never names a program to run.
- **I13** — every log line, run and error is attributable by `pluginId` (and `nodeId` / `runId` / `commandId`) stamped by the SDK.
- **I20** — an unknown node type renders the data-preserving placeholder, never a crash; an unknown status word reads `unknown`.
- **I14** — the command catalog and the events page name every registered command and every `EVENT_NAMES` entry; regenerate, never trim.
- **I1 / I4 / C22** — the kernel is DOM-optional and Tauri-optional; every kernel module runs under vitest's Node environment with `fake-indexeddb`.
- **C3** — `canvasOpen` is `projectOpen && canvasStore.id !== null`, never the store id alone.
- **C9** — anything that fires per pointer move goes through `emitThrottled`; a throttle key is never reused for two event names.
- **C15** — a money-path setting is `dangerous`; its dangerous value and the engine switch with test mode off are accepted from `source: "ui"` with the confirm word only.
- **The spend gate (FR-PAY-03, NFR-SAFE-02)** — a command that may cost credits is labelled `risk: "spend"` with a `price`; the bus runs it only inside an amount a person approved (a held approval, its paid parent's cover, or a person's yes at the click); an unknown price runs only on a person's yes; `spend.approve` / `spend.revoke` accept `ui` / `keyboard` only; every move of the book emits `spend.changed`.
- **C20** — a tab id is read from the manifest and validated at runtime, never compared as a literal.
- The folder rule: nothing under `src/kernel/` imports React, React Flow, Tauri, zustand or an app folder.
- The transition table is the only way a run moves; `unresponsive` and `stalled` are flags, never statuses.
- A plugin registers in `activate` through arm functions returning disposers, never at module evaluation; a chips function is registered before the manifest that names it.
- `studio.poolChanged` is announced by the canvas graph index only — a plugin never emits it; `node.statusChanged` only by the run registry and the settle.

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src/kernel/protocol/](../../src/kernel/protocol/index.ts) | the schemas: ids, errors, status, events, media, commands, manifests, the node UI contract, the worker wire, the Library types |
| [src/kernel/protocol/status.ts](../../src/kernel/protocol/status.ts) · [nodeUi.ts](../../src/kernel/protocol/nodeUi.ts) | the status vocabulary (`NODE_STATUSES`, `LastRunSchema`, `RUN_OWNED_KEYS`, `RETIRED_NODE_KEYS`) · `NodeUiSchema`, `DataCond`, `NOTE_IN` |
| [src/kernel/commands/bus.ts](../../src/kernel/commands/bus.ts) | `createCommandBus`, `dispatch`, `registerCommand`, `listCommands`, `noteSnapshot`, `closestNames` |
| [src/kernel/commands/actionLog.ts](../../src/kernel/commands/actionLog.ts) | the ring of 200, `summarizeParams` |
| [src/kernel/spend/spendBook.ts](../../src/kernel/spend/spendBook.ts) · [gate.ts](../../src/kernel/spend/gate.ts) | the spend book (`createSpendBook`, `SpendApproval`, `spendQuestion`, `needsApprovalError`) · the bus's spend step (`passSpendGate`, `SpendTicket`, `SpendCover`, `withSpendCover`) |
| [src/kernel/spend/ledger.ts](../../src/kernel/spend/ledger.ts) | the ledger (`LEDGER_KINDS`, `LedgerLine`, `createLedger`, the app's `ledger`, `createIdbLedgerPersistence`, `unfinishedOf`, `paidSince`, `SOLE_ACCOUNTS_SETTING`) |
| [src/commands/defs/spend.ts](../../src/commands/defs/spend.ts) | `spend.approve`, `spend.list`, `spend.revoke`, `spend.ledger`, `spend.unfinished`, `spend.resolve`, `spend.reconcile` |
| [src/kernel/events/hub.ts](../../src/kernel/events/hub.ts) | `createEventHub`, `emit`, `emitSync`, `emitThrottled`, `on`, the flush / drop helpers |
| [src/kernel/events/work.ts](../../src/kernel/events/work.ts) | `workPending` — the synchronous pending-work stream |
| [src/kernel/runs/runRegistry.ts](../../src/kernel/runs/runRegistry.ts) | `createRunRegistry`, `createRun`, `transition`, `started`, `progress`, `getRuns`, `getRun`, `activeForNode`, `subscribeNode(s)`, `refreshStale`, `attachCancel`, `cancelRun`, `cancelByNode`, `cancelAll`, `setUnresponsive`, `safeTransition`, `runCtx` |
| [src/kernel/runs/nodeView.ts](../../src/kernel/runs/nodeView.ts) · [nodeOutcome.ts](../../src/kernel/runs/nodeOutcome.ts) | `nodeRunView`, `ORPHAN_ERROR` · `settleNodeRun`, `settleNodeRuns`, `patchNodeAnywhere`, `buildLastRun`, `NodeOutcomeSink`, `configureNodeOutcomeSink` |
| [src/kernel/media/](../../src/kernel/media/mediaService.ts) | `urlCache`, `probeCache`, `videoSlots`, `pool` (`isMediaReady`, `isMediaSettled`, `readyVideoPool`, `isReadyVideo / Audio / Image`, `handleOf`, `poolIds`), `mediaService`, `scheduler` (`createMediaScheduler`, `PRIORITY`, `LANE_LIMITS`), `playClock` (`clocks` and their `drive` / `requestSeek`, `mapClock`), `pictureKeys` |
| [src/kernel/registry/nodeTypes.ts](../../src/kernel/registry/nodeTypes.ts) | manifests, aliases, predicates, chips functions (`registerChipsFn`, `getChipsFn`), `connectionVerdict`, `capacityConflicts`, `targetPortOf`, `resolvePortType`, `describeNodeTypes`, `CONNECTION_RULES`, `minimapColorFor`, `defaultsFor`, `onNodeTypesChanged` |
| [src/kernel/registry/nodeGeometry.ts](../../src/kernel/registry/nodeGeometry.ts) | `sizeFor`, `sizeOfPolicy`, `equalAreaBox`, `bodyRect`, `portLayout`, `portLayoutForHandles`, `sizeDeps`, `PORT`, `PORT_GAP`, `HEADER_BAR_H`, `UNKNOWN_BOX` |
| [src/kernel/registry/dataTypes.ts](../../src/kernel/registry/dataTypes.ts) | `registerDataType`, `compatible`, `isUnion` |
| [src/kernel/registry/ui.ts](../../src/kernel/registry/ui.ts) | tabs, overlays, panels (`PanelSlot`), sidebar panels, node menus (`nodeMenuItems`), `subscribeUi` |
| [src/kernel/registry/inspectorSections.ts](../../src/kernel/registry/inspectorSections.ts) | sections, adjust tabs, previews, `mediaTypeOf`, `sectionsFor`, `previewFor` |
| [src/kernel/registry/settingsSections.ts](../../src/kernel/registry/settingsSections.ts) | the Settings cards from any code |
| [src/kernel/registry/themes.ts](../../src/kernel/registry/themes.ts) | token maps, `applyTheme`, `unregisterTheme`, `configureThemeApplier` |
| [src/kernel/registry/executors.ts](../../src/kernel/registry/executors.ts) | `registerExecutor` (with `runOpts`), `executorFor`, `hasExecutor`, `configureExecutorRunner`, `runExecutor` |
| [src/kernel/registry/history.ts](../../src/kernel/registry/history.ts) | undo providers, `configureHistoryFocus`, `focusedHistory` |
| [src/kernel/registry/surfaces.ts](../../src/kernel/registry/surfaces.ts) | `registerSurface`, `addBindings`, `getSurface`, `listSurfaces`, `chainOf`, `historyOf`, `defaultSurfaceFor`, `pushModal`, `topModal`, `checkBinding` |
| [src/kernel/registry/keyActions.ts](../../src/kernel/registry/keyActions.ts) | rebindable key actions from plugins |
| [src/kernel/plugins/context.ts](../../src/kernel/plugins/context.ts) | `PluginContext`, `RunHandle`, `NodeRunResult`, `NodeExecutor`, `ExecuteNodeOpts`, `ExecutorRunOpts`, `PluginMedia`, `PluginNodeFactsProvider`, `TermChannel`, `HostDeps` |
| [src/kernel/plugins/host.ts](../../src/kernel/plugins/host.ts) | `createPluginHost`: register / activateAll / activate / deactivate / setEnabled / unregister / list / contextOf / executeNode |
| [src/kernel/plugins/installed.ts](../../src/kernel/plugins/installed.ts) | discovery, consent, install / uninstall / reload, `extractPluginZip`, `INSTALL_CAPS`, `docsEligible` |
| [src/kernel/services/settings.ts](../../src/kernel/services/settings.ts) · [secrets.ts](../../src/kernel/services/secrets.ts) · [settingsIdb.ts](../../src/kernel/services/settingsIdb.ts) | the settings service, the three secret stores, the IndexedDB adapters |
| [src/kernel/services/kernelDb.ts](../../src/kernel/services/kernelDb.ts) · [databases.ts](../../src/kernel/services/databases.ts) · [pluginDb.ts](../../src/kernel/services/pluginDb.ts) · [pluginStateIdb.ts](../../src/kernel/services/pluginStateIdb.ts) | `broll-kernel`, the one database list and the reset, plugin databases, installed-plugin records |
| [src/kernel/services/history.ts](../../src/kernel/services/history.ts) · [historyIdb.ts](../../src/kernel/services/historyIdb.ts) | the durable run history + action log, the sortable-key adapter |
| [src/kernel/services/recipesStore.ts](../../src/kernel/services/recipesStore.ts) | recipes, templating, the built-in `imageBatch` |
| [src/kernel/agent/bridge.ts](../../src/kernel/agent/bridge.ts) · [src/kernel/workers/client.ts](../../src/kernel/workers/client.ts) · [src/kernel/docs/docsIndex.ts](../../src/kernel/docs/docsIndex.ts) | the injected-transport halves: the MCP router, the worker task client (`onStarted`), the pure docs index |
| [src/kernel/kernel.ts](../../src/kernel/kernel.ts) | `createKernel`, `KernelApi`, `KernelSnapshot` |
| [src/commands/registerCore.ts](../../src/commands/registerCore.ts) · [hooks.ts](../../src/commands/hooks.ts) · [define.ts](../../src/commands/define.ts) · [ui.ts](../../src/commands/ui.ts) · [kernelWiring.ts](../../src/commands/kernelWiring.ts) · [schemas.ts](../../src/commands/schemas.ts) · [graphView.ts](../../src/commands/graphView.ts) | registering the core commands, the bus hooks and the canvas history provider, `reg`, `run` / `hasCommand` / `commandTitle`, the assembled `kernel`, the shared schemas, `compactGraph` with the derived status |
| [src/commands/defs/](../../src/commands/defs/canvas.ts) | one file per namespace: canvas, gen, workspace, project, view, bridges, queries, run, nodes, settings, theme, engine, plugins, recipes, worker, inspector, adjust, sidebar, nav, docs, history, debug, spend |
| [src/state/nodeOutcomeSink.ts](../../src/state/nodeOutcomeSink.ts) · [canvasLane.ts](../../src/state/canvasLane.ts) · [canvasIndex.ts](../../src/state/canvasIndex.ts) | the app's settle sink (`armNodeOutcomeSink`, `placeOnCanvas`), the one load / save chain (`onCanvasLane`), the graph index (`registerNodeFacts`, the `studio.poolChanged` announcer) |
| [src/canvas/status/](../../src/canvas/status/useNodeStatus.ts) · [src/canvas/createNode.ts](../../src/canvas/createNode.ts) | the app's status read (`useNodeStatus`, the presentation, `statusUiFor`, the stale ticker) · the one writer of declared geometry |
| [src/shortcuts/router.ts](../../src/shortcuts/router.ts) · [route.ts](../../src/shortcuts/route.ts) · [coreSurfaces.ts](../../src/shortcuts/coreSurfaces.ts) · [useSurface.ts](../../src/shortcuts/useSurface.ts) | the key router's DOM half, the pure decision, the core surfaces, `useModal` |
| [src/plugins/registerCore.ts](../../src/plugins/registerCore.ts) · [hostWiring.ts](../../src/plugins/hostWiring.ts) · [corePluginSwitch.ts](../../src/plugins/corePluginSwitch.ts) | the core plugin list, the host's adapters, the user-level core switch |
| [src/plugins/installedWiring.ts](../../src/plugins/installedWiring.ts) · [sdkGlobal.ts](../../src/plugins/sdkGlobal.ts) · [installed/blobImporter.ts](../../src/plugins/installed/blobImporter.ts) · [installed/tauriFs.ts](../../src/plugins/installed/tauriFs.ts) | the installed service's adapters, `globalThis.BCV`, the blob-URL importer, the Tauri file system |
| [src/state/settingsWiring.ts](../../src/state/settingsWiring.ts) · [historyWiring.ts](../../src/state/historyWiring.ts) · [logBridge.ts](../../src/state/logBridge.ts) | the settings stores + the kernel pseudo-plugin's specs, the history service, the Terminal narrator |
| [src/media/mediaWiring.ts](../../src/media/mediaWiring.ts) | injects `readBlob`, `fileUrl`, the probe cache, the pool nodes, the grade stats and the app `mediaScheduler` |
| [src/canvas/nodeManifests.ts](../../src/canvas/nodeManifests.ts) · [dataTypes.ts](../../src/canvas/dataTypes.ts) · [nodeComponents.ts](../../src/canvas/nodeComponents.ts) | the core manifests and `gen.modelChip`, the core data types, the name → component table with the node-shell routing and the `default` placeholder path |
| [src/agent/wiring.ts](../../src/agent/wiring.ts) · [tools.ts](../../src/agent/tools.ts) · [src/worker/wiring.ts](../../src/worker/wiring.ts) | the app halves that hand the bridge and the client their Tauri transports |
| [src/plugins/settings/commands.ts](../../src/plugins/settings/commands.ts) · [ConsentOverlay.tsx](../../src/plugins/settings/ConsentOverlay.tsx) · [PluginsCard.tsx](../../src/plugins/settings/PluginsCard.tsx) | the factory reset and the secrets reset, the consent screen, the Plugins card |
| [docs/handbook/](../handbook/commands.md) | `commands.md`, `command-catalog.md`, `events.md`, `runs-and-processes.md`, `errors.md`, `node-types.md`, `workers.md`, `plugins.md`, `settings.md`, `installing-plugins.md`, `plugin-author-quickstart.md` |
| [.claude/skills/bcv-kernel/references/](../../.claude/skills/bcv-kernel/references/invariants.md) | the invariants (I1–I20, G, S and K) and the corner cases C1–C30, verbatim |
| Tests | [kernelImports](../../tests/kernelImports.test.ts), [commandBus](../../tests/commandBus.test.ts), [spend](../../tests/spend.test.ts), [coreCommands](../../tests/coreCommands.test.ts), [commandGate](../../tests/commandGate.test.ts), [commandCatalog](../../tests/commandCatalog.test.ts), [eventBus](../../tests/eventBus.test.ts), [eventsCatalog](../../tests/eventsCatalog.test.ts), [runs](../../tests/runs.test.ts), [nodeOutcome](../../tests/nodeOutcome.test.ts), [canvasLane](../../tests/canvasLane.test.ts), [nodeStatus.lifecycle](../../tests/nodeStatus.lifecycle.test.ts), [nodeStatus.characterization](../../tests/nodeStatus.characterization.test.ts), [nodeStatus.presentation](../../tests/nodeStatus.presentation.test.ts), [staleTicker](../../tests/staleTicker.test.ts), [pythonTranscribeQueue](../../tests/pythonTranscribeQueue.test.ts), [graphView](../../tests/graphView.test.ts), [history](../../tests/history.test.ts), [runKey](../../tests/runKey.test.ts), [mediaPlane](../../tests/mediaPlane.test.ts), [registry](../../tests/registry.test.ts), [nodesDescribe](../../tests/nodesDescribe.test.ts), [nodeUi.schema](../../tests/nodeUi.schema.test.ts), [nodeGeometry](../../tests/nodeGeometry.test.ts), [nodeGeometry.load](../../tests/nodeGeometry.load.test.ts), [nodeStandard.manifest](../../tests/nodeStandard.manifest.test.ts), [edgeRules.characterization](../../tests/edgeRules.characterization.test.ts), [unknownNodeType](../../tests/unknownNodeType.test.ts), [surfaces.registry](../../tests/surfaces.registry.test.ts), [keyRouter](../../tests/keyRouter.test.ts), [keyRouter.gate](../../tests/keyRouter.gate.test.ts), [undoProviders](../../tests/undoProviders.test.ts), [pluginHost](../../tests/pluginHost.test.ts), [pluginLoader](../../tests/pluginLoader.test.ts), [sdkGaps](../../tests/sdkGaps.test.ts), [corePluginSwitch](../../tests/corePluginSwitch.test.ts), [settingsService](../../tests/settingsService.test.ts), [secretsTauri](../../tests/secretsTauri.test.ts), [themes](../../tests/themes.test.ts), [agentBridge](../../tests/agentBridge.test.ts), [workerClient](../../tests/workerClient.test.ts), [workerRustShapes](../../tests/workerRustShapes.test.ts), [docsIndex](../../tests/docsIndex.test.ts), [recipes](../../tests/recipes.test.ts), [protocol](../../tests/protocol.test.ts) |

## Things that trip people up

- **Writing a store call from a `.tsx` file.** [tests/commandGate.test.ts](../../tests/commandGate.test.ts) fails: views call `run(name, params)` or `dispatch`. If no command exists for what you need, add one in `src/commands/defs/` with a zod schema and a `.describe()` on every field.
- **Declaring `undo: "boundary"`.** The roster test refuses it. Snapshot inside the body (`internal`) and only when something really changed, or declare `none`.
- **A paid command in a test that hangs.** `dispatch` defaults `source` to `ui`, and `registerCoreCommands` installs the real `confirmSpend` (the "Approve spending" popup): a priced `risk: "spend"` command then waits for a click nobody makes. In Node the engine is `placeholder` (every generation quotes 0); otherwise set your own hook (`bus.setHooks({ confirmSpend: async () => true })`), approve a budget with `spend.approve`, or dispatch as `agent` to see `NEEDS_APPROVAL`.
- **A new command that costs credits without `risk: "spend"`.** The gate only sees what is labelled: a paid request behind an unlabelled command goes out unapproved. Label it and give it a `price` (an unknown price is fine — it becomes person-only).
- **Writing a status word, a progress note or an outcome into node data.** The strict grep gate ([tests/nodeStatus.characterization.test.ts](../../tests/nodeStatus.characterization.test.ts)) fails. A live state is the run (`progress`, `started`); an outcome is a settle; a background fact goes through `queueNodePatch` or `patchNodeAnywhere` — never a snapshot.
- **Putting `status`, `lastRun` or `needsProbe` in a manifest's `defaults`.** `BAD_MANIFEST` naming the key. A new card has no outcome.
- **Starting a run on a card without a canvas.** `createRun` throws `BAD_PARAMS`. Pass `canvasId` (the host's `runs.start` captures the open one for you).
- **A second Run on a busy card.** `BUSY` — by design. Cancel the card's run (`run.cancel { nodeId }`) or wait.
- **Expecting `ctx.runs.start` to read Running.** It begins queued. Call `started()` when the work begins (or report progress); otherwise the card reads Queued until `done()`.
- **Moving a run to its terminal status before settling the card.** The card has no run and no outcome for a moment, and a result card with no media reads Interrupted. Settle first, then finish the run.
- **Calling a settle, `saveNow` or a canvas switch inside an `onCanvasLane` callback.** A deadlock: the lane waits for itself. Lane callbacks only load, migrate, patch and save.
- **Snapshotting a background write.** A probe result, a poster repair or a settle must never take an undo step; a snapshot there makes Ctrl+Z undo a fact instead of the user's edit (C5).
- **Putting a `Blob`, a `Date`, a `Map` or a React Flow node on an event.** The DEV guard throws `BAD_PAYLOAD` and the test goes red. Send the id, the key or the handle.
- **Naming a payload key `token` or `apiKey` with a string value.** Poisoned by design — even for something that is not a secret. Pick another name or send a boolean.
- **Reusing a throttle key for two event names.** Keep-last replaces the name too; the second event silently swallows the first. Follow the `canvas.changed:<canvasId>` convention.
- **Expecting `canvas.changed` for a click or a pan.** It is a content signal: a selection, a measurement, a drag frame and a viewport move never bump `rev`. Listen to the graph index for selection.
- **Importing a store, React or Tauri under `src/kernel/`.** The folder-rule test fails. Inject the behaviour through the module's deps (`BusHooks`, `HostDeps`, `NodeOutcomeSink`, `PluginFs`, a transport) from a wiring file.
- **Adding a keydown listener.** [tests/keyRouter.gate.test.ts](../../tests/keyRouter.gate.test.ts) fails (no allowlist). Bind the key on a surface (`ctx.surfaces.register` / `addBindings`), push a modal table, or read a held modifier with `useHeldModifier`.
- **A key binding without `repeat`, or with both `run` and `hold`.** `BAD_MANIFEST` at registration. A toggle, a delete or an open is `"ignore"`; a seek, a nudge or an undo is `"allow"`.
- **A surface, modal or binding id outside your namespace.** `BAD_MANIFEST`. A bare modal id is namespaced for you; surfaces and bindings are not.
- **Naming a chips function the registry does not know yet.** `registerNodeType` refuses it. Register the function first, and unregister it in your disposer.
- **A `ui.ports` key that names no port.** `BAD_MANIFEST`: `ui.ports` presents a declared port, it never adds one.
- **Expecting `sizeFor` to answer for an apiVersion-1 manifest.** It returns `null`: no `ui.size`, so the stored box is kept.
- **Reusing one `owner` name for two mounted components in `ctx.media.usePicture`.** A declare replaces the owner's needs, so one component releases the other's picture. Make the owner unique per mount.
- **Registering a contribution at module evaluation inside a plugin.** Disabling the plugin will not remove it. Register inside `activate` through arm functions that return disposers.
- **Keeping a `ctx` after deactivation.** Every member throws `NOT_AVAILABLE`; nothing registered through it is kept.
- **Calling `ctx.events.on`'s disposer early and expecting the host to forget it.** It is safe (a second call is a no-op), but the host keeps the small entry until deactivate.
- **Registering `play` twice, or a command outside your namespace.** `COMMAND_EXISTS` / `BAD_COMMAND_NAME` fail the activation; the plugin lands `failed` in Settings with the detail. So does `BAD_COMMAND`: a command labelled `risk: "read"` that declares an undo or is `structural` — label it `change`.
- **Expecting `settings.get` to return a secret.** It answers `undefined`; only `require` returns a secret, and only the Settings tab can set one.
- **Setting a dangerous value from an agent or a plugin.** `REJECTED`, even with the right word — a human at the Settings tab is the only door.
- **Expecting `run.cancel { nodeId }` to throw for a finished card.** It answers `cancelled: 0`; only an unknown `runId` is `NOT_FOUND`.
- **Calling `transition` on a finished run.** `BAD_TRANSITION`; owners use `safeTransition` so a late transport report never breaks the real work.
- **Building a media handle from a raw Windows path.** Canonicalise first (`canonicalPath`) so one file has one id; never split a blob key on `:`.
- **Adding an object store to `broll-kernel` without a version bump.** IndexedDB only creates stores in `upgrade`; bump `KERNEL_DB_VERSION` and add the name to `KERNEL_STORES`.
- **Opening a database from a plugin under a name that is not `broll-<id>…`.** `REJECTED` — and a database not on the reset list survives a factory reset.
- **Forgetting the catalog.** A new command or event fails `commandCatalog` / `eventsCatalog`; regenerate the row — never delete the command to make the test pass.
- **Comparing a tab id as a literal.** The compiler will not catch a plugin's id; read it from the manifest and let `view.set` validate.
- **Bundling an installed plugin with relative or bare imports.** A blob URL has nothing to resolve them against; bundle to one file and take React and the card media layer from `globalThis.BCV`.

## Terms for the glossary

- **command bus** — the kernel object that looks a command up, validates its params, runs the handler and logs the outcome; the only door in
- **dispatch** — the one call that runs a command by name with a source tag
- **CommandSpec** — what a command registers: name, title, description, zod params, optional result, undo mode, availability, agent visibility
- **undo mode** — a command's promise about undo: `none`, `internal` (the body snapshots once) or `boundary` (the bus snapshots first; unused by core)
- **action log** — the kernel's ring of the last 200 command outcomes with bounded, secret-masked params; persisted to `actionHistory`
- **source tag** — who dispatched a command: `ui`, `keyboard`, `agent`, `plugin` or `system`; `agent` shows the ⚡ badge
- **risk label** — what a command may do to the world: `read`, `change`, `spend` or `outward`; `spend` puts it behind the spend gate
- **spend gate** — the bus step that runs a paid command only inside an amount a person approved
- **quote** — a paid command's price for one call (`PriceQuote`): an amount in credits or usd, or "not known", and what is bought
- **approval** — an amount of credits a person approved for the open project or one plan; agents' paid commands draw on it
- **hold** — the part of an approval a running paid command reserves; used when it finishes, freed when it fails
- **ledger** — the append-only, persisted record of every money move and paid request; lines are added, never edited
- **request number** — a paid request's own key; its intent is in the ledger before the request leaves
- **unfinished request** — an intent with no outcome; a person asks the provider about it (`spend.resolve`)
- **NEEDS_APPROVAL** — the refusal of a paid command that no approval covers when no person can be asked
- **event hub** — the kernel object that delivers plain-data event envelopes in a microtask, with throttling per key; the only door out
- **poisoned key** — a payload key (`secret`, `apiKey`, `token`, `password`, `passphrase`) that may never carry a string on the hub
- **run** — one unit of slow work with a kernel-guaranteed lifecycle from `queued` to a terminal status
- **run registry** — the kernel object that creates runs, enforces the transition table, emits `run.*`, answers each card's live run and keeps the last 100 finished
- **stalled** — a flag on a running run with no heartbeat for two minutes; not a status
- **unresponsive** — a stored flag on an active run whose worker missed three heartbeats; not a status
- **runKey** — the fingerprint of a generation request that powers the non-blocking "you generated this before" hint
- **node status** — a card's one status word: its active run's status, else its `lastRun`'s, else `idle`; seven words, anything else `unknown`
- **live (run)** — a card is live while an active run names it; its live state exists only in the run registry
- **nodeIds** — every card whose live status a run is; a generator is never in it
- **captured canvas** — the canvas a run on cards records at start; its outcome is written there
- **BUSY** — the refusal of a second run on a card that already has an active one
- **lane** — a queue whose runs wait on each other; a queued run's `ahead` is counted within it
- **verb** — the running word a card shows ("Generating", "Reading", "Transcribing")
- **lastRun** — the terminal outcome a card keeps, undo-transparent, written only by the settle
- **settle** — writing a card's outcome with `settleNodeRun` / `settleNodeRuns`, the one terminal writer
- **outcome sink** — the app object a settle writes through: the open canvas's store or a closed canvas's stored document
- **canvas lane** — the one promise chain every canvas load and save runs on
- **run-owned keys** — `lastRun`, `needsProbe`, `unreadable`: node-data keys only the settle writes
- **retired keys** — `status`, `progressPct`, `progressNote`, `lastRunAt`, `lastResultNodeId`: keys no card carries
- **orphan rule** — a manifest's rule that a card born for a run, with no media, no run and no outcome, reads Interrupted
- **nodeRunView** — the pure fold of a card's run and outcome into the one status view every surface reads
- **NodeRunResult** — what an executor returns: a note, a result card, a patch and a value for the caller
- **media ready** — `isMediaReady`: a handle, metadata read, not broken — a fact, not a status word
- **media handle** — a small record (`blob` key, `file` path or `ephemeral` URL) that says where bytes live; never the bytes
- **URL cache** — one object URL per blob key per session, never revoked
- **probe cache** — cached facts and poster key for a file, keyed on path, size and mtime
- **media scheduler** — the one prioritised, bounded queue of derived-media jobs that components declare needs on
- **play clock** — a playhead as a plain signal with one driver at a time
- **video slot** — one mounted `<video>`, counted so the app can prove how many decoders are live
- **pool** — every ready video, image and audio card of the open canvas as handles plus facts; the Studio's feed
- **MediaService** — the kernel's one door to media: handle in, URL, poster, facts, pool and stats out
- **manifest** — the strict JSON description of a plugin, a node type, a data type or a setting
- **node UI contract** — the `ui` section of a node-type manifest: size, header, status, media, ports, badges and the still / live bodies
- **size policy** — a node type's declared box rule: fixed, media, buckets, width, auto or switch
- **still body / live body** — a card's pure cheap drawing / its interactive one while selected, hovered or edited
- **node geometry** — the pure kernel maths of a card's box, body and ports
- **ghost port** — a declared port whose condition is false: it keeps its anchor but is invisible and not connectable
- **chips function** — a pure function registered by id that returns a card header's chips
- **node facts** — per-card facts the graph index derives; plugins add theirs under `ext`
- **connection verdict** — the one legality rule for a new edge, computed from the manifests
- **capacity** — how many edges a port keeps: one (the new edge evicts the old) or many
- **alias** — an old node-type id resolving to a current manifest for one release
- **registry** — a kernel map of contributions with `register` (returns a disposer), a stable `list` and `subscribe`
- **key surface** — a region of the app with its own key table and a `data-surface` root
- **binding** — one row of a surface's key table: a match, a repeat policy, and a run or a hold
- **active surface** — the surface of the last pointerdown or focusin; it owns every key that is not pointer-routed
- **chain (keys)** — the walk a key takes: the owner, its declared parents, the tab root, `app`
- **modal key table** — a key table pushed above every surface while a dialog, palette or viewer is open
- **contribution** — anything a plugin adds through its context: tab, panel, overlay, node type, data type, theme, section, surface, key action, command
- **plugin host** — the kernel object that registers plugins, activates them, builds each context and contains failures
- **PluginContext** — the one object a plugin receives; every registration through it is tracked and removed on deactivate
- **disposer** — a function that undoes one registration
- **citizenship contract** — attributed Terminal lines, kernel-owned runs and manifest docs, guaranteed by the SDK for every plugin
- **core plugin** — a plugin compiled into the app and registered from `CORE_PLUGINS`
- **installed plugin** — a folder under `<appData>/plugins/<id>/` loaded behind a per-version consent screen
- **consent** — the user's explicit yes for one plugin version; no plugin code runs before it
- **BCV global** — `globalThis.BCV`, the frozen SDK object that hands a bundle the host's React, the status read and the card media layer
- **settings service** — declarative settings: manifest specs drive the form, the storage and `require`'s `CONFIG_MISSING`
- **secret store** — the OS keychain in Tauri, an unencrypted warning fallback elsewhere
- **dangerous setting** — a setting whose one value needs a typed confirm word and a human at the Settings tab
- **KernelApi** — `dispatch`, `on`, `getRuns`, `cancelRun`, `getSnapshot`; the object a gateway talks to
- **kernel snapshot** — the one JSON that says where the app is: project, graph with derived card status, runs, engine, queue, media stats
- **kernel database** — `broll-kernel`, the versioned IndexedDB of the probe cache, settings, plugin state, recipes and history
- **factory reset** — close every registered connection, delete every database on the one list, keep the secrets
- **folder rule** — `src/kernel/` imports no React, React Flow, Tauri, zustand or app folder; enforced by a test
- **history provider** — a surface with its own undo stack that `history.undo` reaches through the active key surface
- **key action** — a rebindable keyboard action with a namespaced id and a default combo
- **executor** — the code that runs a plugin node type inside a kernel run
- **recipe** — a saved sequence of commands with `{{param}}` and `{{$N.path}}` placeholders, replayed by `recipes.apply`
