# 5. State, the controller and storage

## Purpose

This part is the app's memory. It answers three questions: *what is on screen right now* (the stores and the graph index derived from them), *who is allowed to move things between the screen and the disk* (the controller, the save scheduler and the canvas lane), and *where the bytes sleep when the app is closed* (storage, projects and the preference keys).

What we want: the user never loses work, the picture never freezes while something is saved or opened, Ctrl+Z always means "the last thing I did", and an agent driving the app through commands sees exactly the same doors a human does. Performance is the core requirement, so nothing on the save or open path may block a gesture, nothing may write the store once per card when a whole frame's worth can be written once, and nothing may read media bytes it does not need.

How we get there. Two *zustand* stores (a store is a plain object with a `set` function and subscribers) hold the truth: `appStore` for UI state that survives a canvas switch, `canvasStore` for the one canvas being edited. The canvas store counts *content* changes only (`rev`: a selection, a measurement or a pan is not content), and a *graph index* derived from it answers every "what is connected to this card" question by id, so a drag frame wakes only the moved cards. Background writers (a probe result, a poster repair) never write the store per card: they queue patches that land in ONE write per frame. How a card's last run ended is written by ONE function (`settleNodeRun`) on the canvas the run started on, open or closed. A *save scheduler* decides when the open canvas is written — never during a gesture, in idle time, bounded in time, flushed when the window hides or closes — and every load and save runs on one ordered *canvas lane*, so a settle and a canvas switch never overtake each other. Opening a canvas is one store write. Storage is an interface (`StorageAdapter`) with one IndexedDB implementation; every saved canvas carries a `schemaVersion` and loads through one migration funnel that never rejects and never invents data. Projects are the outer shell. Undo is one snapshot per user action, with a registry of *history providers* so the surface the user works in answers Ctrl+Z.

## Words you need

| Term | Meaning |
| --- | --- |
| store | a zustand object holding state; `getState()` reads it, `set()` writes it, `subscribe()` watches it; a React component reads it through a *selector* (a function picking one value) and re-renders only when that value changes |
| `appStore` / `useApp` | the UI store: which tab shows, which tool, panels, toasts, the boot stage |
| `canvasStore` / `useCanvas` | the content store: the nodes, edges and viewport of the open canvas plus its undo stacks |
| graph index | `canvasIndex` (`src/state/canvasIndex.ts`): facts derived from the whole graph (pile, references, ports in use, source card), computed once per change and read by id |
| controller | `src/state/controller.ts` — the functions that move canvases between the stores and storage |
| `rev` | the content counter of `canvasStore`; it bumps once per write whose CONTENT changed |
| content | what is saved: nodes and edges without React Flow's session keys (selection, drag state, measurement, handles) |
| transient keys | `selected`, `dragging`, `resizing`, `measured`, `internals`, `positionAbsolute`, `handles` on a node; `selected` on an edge — never saved (`TRANSIENT_NODE_KEYS`) |
| snapshot (`Snap`) | a deep copy of `{ nodes, edges }` pushed on the `past` stack before a user action, so Undo can restore it |
| background patch | a store write that is not a user decision (a poster arriving, a probe's facts); it goes through the patch queue and never snapshots |
| patch queue | `src/state/patchQueue.ts`: background patches merged per frame into ONE store write |
| settle | writing how a card's run ENDED (`lastRun`) — `settleNodeRun`, the one writer ([chapter 04](04-the-kernel.md)) |
| canvas lane | `onCanvasLane` (`src/state/canvasLane.ts`): one promise chain every canvas load and save runs on |
| save scheduler | `src/state/saveScheduler.ts`: WHEN the open canvas is written |
| `StorageAdapter` | the storage interface; `IdbStorage` is its IndexedDB implementation |
| IndexedDB | the browser's built-in database; the app opens several *databases*, each with named *object stores* |
| `CanvasDoc` | the saved shape of one canvas: `schemaVersion`, `id`, `name`, `viewport`, `nodes`, `edges`, `updatedAt`, `projectId`, and `derivedFrom?` on a canvas drawn from a plan |
| `CanvasMeta` | the light listing row of a canvas: `id`, `name`, `updatedAt`, `projectId?`, `nodeCount`, `derivedFrom?` (`{ planId, section? }`) |
| canvas drawn from a plan (derived canvas) | a canvas the plan builder writes whole (`upsertDerivedCanvas`); its document carries `derivedFrom { planId, section?, builtAt }` (the plan, the script section it shows, when it was last drawn). Every structure command refuses it; moving, selecting and data edits stay free. Every other canvas is a *free canvas* |
| `WorkspaceIndex` | `{ order, activeId }` — the tab order of every canvas of every project and the last opened one |
| `SCHEMA_VERSION` | the number stamped on every saved canvas; a shape change bumps it |
| stamp-only version | a version bump that declares new optional fields but rewrites nothing |
| migration funnel | `migrateDoc`: every loaded document passes through it, whatever its version |
| blob store | the `posters` object store of `broll-canvas`, the app's one place for bytes, keyed by prefix |
| project | the outer shell; every canvas, document and Studio sequence belongs to one; the gate screen picks it |
| adoption | stamping a canvas that has no `projectId` with the oldest project's id |
| history provider | a surface that keeps its own `past` / `future`; `history.undo` asks the one of the active surface |
| undo mode | a command's declared relation to snapshots: `none`, `boundary` (the bus snapshots) or `internal` (the handler snapshots) |
| seam | `libraryAccess()`: an interface core owns with an empty default that the Library plugin fills |
| veil | `CanvasVeil`, the loading screen over the canvas while a canvas opens |
| factory reset | `settings.factoryReset`: deletes every app database and every `bcv:*` preference, keeps secrets |
| FIFO cap | a store that keeps only the newest N records and deletes the oldest when full |

## How it works

### The boot sequence

```text
index.html (static splash)
   └─ src/main.tsx            createRoot(...).render(<BrollCanvasApp/>)   (StrictMode)
        └─ BrollCanvasApp     module evaluation, once: installLogBridge(), armCoreSurfaces(),
                              installKeyRouter() (before React mounts), installZoomGuard(),
                              armPosterRepair(), armMediaJobs(), import "./state/historyWiring"
             └─ useEffect (guarded by a `booted` ref — StrictMode runs effects twice)
                  setStorage(storage?)        registerCoreCommands()        registerCorePlugins(pluginHost)
                  remove the static splash → <BootSplash/> takes over (same classes)
                  step "settings"           loadSettingsAndApply         values in memory before any job
                  step "theme"              applyStoredTheme             the remembered token map
                  step "installed plugins"  discoverInstalledPlugins     <appData>/plugins, behind consent
                  step "plugins"            activatePlugins              tabs, panels, commands, node types, surfaces
                  step "app"                initApp                      (below)
                  step "agent bridge"       startAgentBridge             the MCP gateway's webview half
                  step "worker bridge"      startWorkerBridge            the OS-worker client
                  setReady(true)
```

Each step runs inside `step(name, fn)`, which sets `useApp.bootStage` (the splash reads it) and catches any error: a Terminal error line, a toast, and the chain continues with defaults. The app can therefore always reach the gate.

`initApp` (in the controller) is the "app" step:

1. `settingsService.load()` — the store is read once.
2. `armUiScale()` — the interface scale is applied before anything is drawn.
3. `armSaveFlushes()` — the open canvas is saved when the page hides, on `pagehide` and on the Tauri close handshake.
4. `armNodeOutcomeSink()` — `settleNodeRun` writes through the app (the open canvas's patch queue, or a closed canvas's stored document in the lane).
5. A warning line if secrets are stored unencrypted.
6. `useProjects.getState().init()` — the projects database, plus the one-time adoption.
7. `Promise.allSettled` over three slice inits: the Library (through the seam), Documents, Prompts. A rejected init is logged and stays retryable.
8. `setReady(true)`. Boot reads zero media bytes.

With no project open `BrollCanvasApp` renders the gate, the Terminal drawer, the shell bar, the palette and the toasts. With a project open it renders the HUD, the top bar and a `.view-host` holding the canvas view (its tab strip, always mounted, and `.canvas-wrap` with the left dock, `FlowCanvas`, the veil, the zoom pill, the dock, the status bar and the `canvas-bottom` strip) beside the plugin tabs; plus the `canvas-right` panels, the overlays, the fullscreen viewer, the Terminal drawer, the shell bar, the cheatsheet, the palette, the toasts, the context menu and the dialog host.

**The canvas is hidden, never unmounted.** On another tab the canvas view carries `is-hidden`: `position: absolute; inset: 0; visibility: hidden; pointer-events: none; contain: strict; content-visibility: hidden` — never `display: none`. The React Flow pane keeps its size, so a return re-measures nothing (the bench's `g_tab_return` counts 0 re-measures). `content-visibility: hidden` is load-bearing: React Flow writes an inline `visibility: visible` on its cards, which would otherwise paint over and take clicks from every other tab. A canvas component that goes away off the canvas keeps its BOX (the strip renders an empty placeholder of its height); "am I on the canvas" is `useApp.view`, never element visibility.

### `appStore` field by field

`src/state/appStore.ts`, `useApp = create<AppState>(...)`. Every setter is a one-line `set`.

| Field | Initial | What it means |
| --- | --- | --- |
| `ready` | `false` | boot finished; the shell renders |
| `bootStage` | `null` | `{ label, index, total }` of the running boot step |
| `canvases` | `[]` | the `CanvasMeta[]` of the active project, in tab order |
| `activeId` | `null` | the open canvas id |
| `tool` | `"select"` | `select`, `hand`, `zoom` or `text` (the T tool: a click places a text label) |
| `spaceHeld` | `false` | the canvas surface's Space hold is down (the key router sets it) |
| `interacting` | `false` | a drag or a pan is in progress; turning it on ends the hover; the media scheduler and the save scheduler hold while it is on |
| `view` | `"canvas"` | the showing tab, a tab id from the registry |
| `hover` | `null` | `{ nodeId }` of the one card the hover intent chose |
| `cheatsheetOpen` / `paletteOpen` | `false` | the shortcut cheatsheet; the Ctrl+K command palette |
| `focusPromptId` | `null` | a generator whose prompt box, or a text label whose textarea, should grab focus (it makes that card live as edited; `canvas.addTextNote` sets it so typing starts at once) |
| `ctxMenu` | `null` | `{ x, y, items }` of the open right-click menu |
| `pendingFocus` | `null` | `{ key: "id" \| "lineId" \| "markId", value }` — after a canvas switch, centre on the node carrying this stamp |
| `pendingRunReveal` | `null` | a run id `run.show` stamps; the Processes tab consumes it |
| `promptAppend` | `null` | `{ ids }` — the target of the batch "Append to prompts…" modal |
| `inspectorW` | from `bcv:inspectorW` | a JSON map of manual sizes by key |
| `inspectorOpen` | from `bcv:inspectorOpen` (default true) | the Inspector panel is open |
| `canvasOpening` | `null` | the name of the canvas being opened; the veil shows, the save scheduler holds |
| `debugHud` | from `bcv:debugHud` | the performance overlay (F8) |
| `inspectorTab`, `adjustTab`, `inspectorSub`, `adjustOpen` | — | the Inspector's view state |
| `fullscreen` | `null` | what the fullscreen viewer shows |
| `libOpen` | `{ canvas: derived, docs: true }` | the Library panel per host; `canvas` is DERIVED from `sidebarPanel === "library"` |
| `sidebarPanel`, `sidebarLast`, `sidebarW` | from `bcv:*` | the left dock |
| `renamingNode` | `null` | the node under F2 inline rename |
| `queuePending` | `0` | probes running + waiting; fed by `work.pendingChanged`, clamped at 0 |
| `toasts` | `[]` | at most four; 2.6 s, or 6 s with its ONE action button |

The persisted fields write `localStorage` inside `try/catch`.

### `canvasStore`: content, `rev` and the actions

`src/state/canvasStore.ts`. `createCanvasStore()` is a factory over a vanilla zustand store; the app keeps one instance, `canvasStore`, and wraps it in `useCanvas(selector)`. Tests build their own instances; an instance with `id === null` emits nothing on the hub.

| Field | What it holds |
| --- | --- |
| `id`, `name`, `projectId` | the canvas identity; `id === null` = no canvas (the autosave gate is closed) |
| `derivedFrom` | set when the canvas is drawn from a plan (copied by `loadDoc`, cleared by `reset` and by loading a free canvas) |
| `nodes` / `edges` | the React Flow arrays |
| `viewport` | `{ x, y, zoom }` |
| `past` / `future` | the undo stacks of `Snap`s; `past` is capped at `HISTORY_LIMIT = 50` |
| `rev` | the content counter |

**`rev` counts content only.** The store installs ONE `setState` — the `withContentRev` middleware — through which both the actions and `canvasStore.setState` pass. It compares the write against a committed baseline with `contentDiff` ([contentRev.ts](../../src/state/contentRev.ts)): every node and edge key except the transient ones, `data` by identity, `position` by x / y, plus additions, removals and order. One bump per write whose content moved; none for a selection, a React Flow measurement, a drag FRAME (a node with `dragging: true` keeps its pre-drag baseline, so the drag END is the one bump), or a viewport move. A write that itself carries `rev` (`loadDoc`, `reset`) is a new baseline. A changed `derivedFrom` is content too (compared by value). No action writes `rev` by hand. `serialize()` writes `persistedNode` / `persistedEdge` (the transient keys stripped, the same object when there is nothing to strip), and `migrateDoc` strips them on every load. An equal view (same x, y, zoom) is no write at all (`sameViewport`).

| Action | Snapshot? | Notes |
| --- | --- | --- |
| `onNodesChange` / `onEdgesChange` | no | React Flow's per-pointer-move stream; a position is content at the drag's end |
| `onConnect` | yes | `buildEdgeForConnection` decides the edge; `capacityConflicts` refuses a duplicate; `onEdgeCreated` listeners in a microtask; `canvas.edgeCreated` |
| `commitDrag` | no | releases any card React Flow left `dragging` (a pointer lost mid-drag still saves); both drag-stop handlers call it |
| `setViewport` | no | session state; an equal view is no write |
| `mutate(fn, { snapshot })` | default yes | the generic graph edit; every added or changed node of a declared type is re-derived (`rederiveChanged`); `{ snapshot: false }` is the background form |
| `updateNodeData` | no | a user-intent patch of one node's data (typing, a command handler): one lookup and one array copy, an unknown id writes nothing; re-derives the box when a size field changed |
| `applyNodePatches(map)` | no | the patch queue's one write (below) |
| `snapshot` | — | flushes the patch queue, `noteSnapshot()`, `structuredClone` of `{ nodes, edges }` onto `past`, `future` cleared |
| `undo` / `redo` | — | flush the queue, swap the stacks, normalize the restored nodes, carry run outcomes (`carrySettled`, I5) |
| `rename` | no | trims; an empty name keeps the old one |
| `addGenNode`, `addTextNode` | yes | through `createNode` (the declared box) |
| `addAssetPlaceholders` | yes | through `createNode("asset")`: `kind` from the file name (else video), `needsProbe: true`, `dup` when the path is already on the canvas — never a status word |
| `commitPrompt` | yes (only if changed) | an unchanged prompt takes no snapshot |
| `deleteSelected`, `duplicateSelected` | yes | the edges touching a doomed node go too; clones are normalized |
| `selectAll` / `clearSelection` | no | selection is session state |
| `loadDoc` | — | ONE write: `normalizeNodes(doc.nodes)` (the declared boxes), the document's `derivedFrom` (or none), stacks cleared, rev 0, the outcome ledger cleared |
| `serialize` | — | a `CanvasDoc` without transient keys, stamped `SCHEMA_VERSION` and `updatedAt: now`; `derivedFrom` only when set (a free canvas keeps its eight keys) |
| `reset` | — | back to the pristine store; `id: null` closes the autosave gate (C3) |

**A canvas drawn from a plan refuses structure writes.** While the open document carries `derivedFrom`, the bus refuses every `structural` command ([chapter 08](08-how-a-node-gets-onto-the-canvas.md)), and this store's one `setState` is the backstop: a write that would change the set of node ids or edge ids throws `KernelError("DERIVED_CANVAS", DERIVED_CANVAS_MESSAGE, …)` and writes nothing — unless it runs inside `withDerivedWrite(fn)`, the plan builder's door (synchronous, re-entrant: a counter that drops when `fn` returns or throws). A reorder is not a structure change; positions, selection, measurements, node data and edge data are never refused. `loadDoc` and `reset` (a baseline) and `undo` / `redo` (a restore — they open the door themselves) are exempt. A refused store action that snapshots first (`addTextNode`) keeps that snapshot — the bus refuses the commands before their bodies, so the store only ever sees a write the flags missed. `isDerivedCanvasOpen()` answers the bus's `isDerivedCanvasOpen` hook (`src/commands/hooks.ts`).

Three module-level subscriptions hang off the live instance, in this order: the **graph index** (bound FIRST, so every later subscriber and handler reads a current index); `perf.count("storeUpdates")` for the HUD (and `contentRevs` when `rev` moves); and the throttled `canvas.changed` announcement (100 ms per canvas id, flushed the moment the id changes). `canvas.changed` is therefore a content signal. `subscribeViewport` is the view's door for code outside src/state.

### The graph index

A card needs facts about the rest of the graph: whether it sits in a pile and on top, the names of its references, which of its ports carry edges, which card it takes its media from. [canvasIndex.ts](../../src/state/canvasIndex.ts) computes them ONCE per change and serves them by id. Its one subscription sorts every store write into a class by comparing node and edge objects key by key:

```text
 store write
   ├─ geometry   only position / measured / dragging / resizing / width / height / handles moved (a drag frame)
   │             → swap the moved entries in nodeById; notify only those ids; build nothing
   ├─ selection  a `selected` flag flipped
   │             → selectedIds, the flipped cards' facts.selected, their edges' neighborSelected, the selection keys
   ├─ structure  anything else (data, type, zIndex, add, remove, reorder, another canvas)
   │             → buildCanvasIndex (O(N + E)) REUSING every equal facts / content / keys object;
   │               notify only the ids whose node, content or facts changed
   └─ none       an edge array with equal content → nothing
```

What it holds: `NodeFacts` per id (`selected`, `stack { count, isTop }`, `refs { names, ingredientCount, firstFilled, lastFilled }`, `inputConnected`, `inPorts`, `handlesUsed`, `source { id, name, handle, durationSec }`, and `ext` — plugin facts), `EdgeFacts` per edge (`neighborSelected`), `NodeContent { id, type, data }`, the maps `nodeById`, `edgeById`, `edgesByNode`, `batchCountById`, `selectedIds`, and scalar keys (`nodeCount`, `empty`, `idsKey`, `selectedKey`, `selectedCount`, `poolKey`, `facetKey`). A plugin adds its own per-node facts with `registerNodeFacts(provider)` (`ctx.nodeFacts.register` in the SDK; the id must be namespaced) — the generator's "2 running" (`gen.runs`) and the sequence card's summary (`seq.summary`) are such facts. The index is also the ONE announcer of `studio.poolChanged` (when the ready-media id set changes) and feeds the `indexBuilds` counter and the `canvasIndex.build` span.

Readers use the hooks in [useCanvasIndex.ts](../../src/state/useCanvasIndex.ts): `useNodeFacts(id)`, `useEdgeFacts(id)`, `useNodeContent(id)`, `useNodeData(id)`, `useCanvasKey(key)`, `useStructureDerived(fn, deps)` (a panel's own fold, returning a PRIMITIVE), `useNavigatorModel()`. A handler reads `canvasIndex.current()`. [canvasSelectors.gate.test.ts](../../tests/canvasSelectors.gate.test.ts) is the gate with no allowlist: no `useCanvas(` selector names `nodes` or `edges` except FlowCanvas's React Flow binding, only src/state subscribes to the store, and no card, edge, node-shell or sequence-node file reads `getState().nodes`. [canvasIndex.test.ts](../../tests/canvasIndex.test.ts) holds the facts equal to the *oracles* (verbatim copies of per-card graph selectors, in `tests/fixtures/canvasOracles.ts`) on 200 seeded random graphs.

### Background patches: the patch queue

```text
 a probe result ─┐
 a poster repair ├─► queueNodePatch({ canvasId, nodeId, data?, size? })   canvasId captured when the work STARTED
 a duration stamp┘            │ merged per canvas + node, last write wins per key
                              ▼ next animation frame (setTimeout 16 while hidden; at once as the page hides;
                              │ synchronous in Node)
                 canvasId === the open canvas?
                    yes → applyNodePatches(map): ONE set, one rev bump; a value already there writes nothing
                          (the node object is kept); declared geometry re-derives; `undefined` deletes a key
                    no  → the app queue FORWARDS it to that canvas's stored document (the settle sink, in the lane)
```

[patchQueue.ts](../../src/state/patchQueue.ts) gives every canvas store its own queue (`patchQueueOf(store)`); the module functions act on the app store's queue. A flush clears the queue before it writes and counts `patchFlushes`. The store forces a flush before `snapshot()` (so before a drag start), `undo()` / `redo()`, `serialize()`, `loadDoc()`, `reset()` and its own `updateNodeData` / `mutate`, so the order of writes to one key is kept; the save flushes it before comparing `rev`. `queueMany` hands several patches over as ONE arrival (a batch settle is one commit even under the synchronous Node rule). User-intent writes stay synchronous `updateNodeData`. A patch never announces a status: a card's status is its run's or its `lastRun`.

### Settling a run on its canvas

How a card's run ENDED is `node.data.lastRun`, written only by `settleNodeRun` / `settleNodeRuns` (kernel, [chapter 04](04-the-kernel.md)) on the canvas CAPTURED when the run started. The app side is [nodeOutcomeSink.ts](../../src/state/nodeOutcomeSink.ts), installed by `initApp`:

- **The open canvas** (`applyOpen`): the settle becomes patches handed to the patch queue as one arrival and flushed at once — ONE store commit, no undo snapshot, before the run leaves the registry, so a card goes from "running" straight to its outcome. The outcome is also recorded in the store's *outcome ledger* (below).
- **A closed canvas** (`applyClosed`): inside the canvas lane, it checks again whether the canvas opened meanwhile (then `applyOpen`), else loads the stored document, migrates, patches and saves it (only when at least one of its nodes is still there).
- A missing canvas or node answers "missing" and never throws.

`placeOnCanvas` puts a run's result card (the transcriber's Captions card) on the canvas the run started on, open or closed. [settleBatch.ts](../../src/state/settleBatch.ts) collects a frame's ingest settles into one `settleNodeRuns` call per canvas.

### The canvas lane

[canvasLane.ts](../../src/state/canvasLane.ts) is ONE promise chain. Every `storage.loadCanvas` / `saveCanvas` in the app runs inside an `onCanvasLane(fn)` callback: the autosave, the open, create / duplicate / import / the delete merge, the Documents canvas builder, the projects adoption and the closed-canvas settle ([canvasLane.test.ts](../../tests/canvasLane.test.ts) lists every call site). So a settle for a closed canvas and a switch onto that canvas are totally ordered: a settle never patches a stored document that an open is replacing, and an open never loads a half-written one. THE ONE RULE: a lane callback never awaits another lane call — directly or through `saveNow`, `switchToCanvas` or a settle — or the two wait for each other forever.

### The save scheduler

WHEN the open canvas is written is [saveScheduler.ts](../../src/state/saveScheduler.ts) (pure; its clock, timers, idle slice and busy signal injected). The controller feeds it from one subscription:

```text
canvasStore.subscribe((s, prev) => {
  if (s.id !== prev.id || s.rev < prev.rev) { saves.reset(); markLoaded(s); return; }  // a new document owes nothing
  if (!s.id) return;                                                                    // the gate: no canvas, no save
  if (s.rev > prev.rev) saves.contentChanged();                                        // content
  else if (!sameViewport(s.viewport, prev.viewport)) saves.viewportChanged();          // a view move
});
```

| Rule | Value |
| --- | --- |
| content is saved after the LAST change | `QUIET_MS` = 1500 |
| ... but never later than the FIRST unsaved change + | `MAX_WAIT_MS` = 10 000 |
| a view-only move is saved after the LAST move (a content save carries the view) | `VIEWPORT_MS` = 8000 |
| never while busy (`useApp.interacting`, `isGestureActive()`, `useApp.canvasOpening`): a due save waits for the end, then | `BUSY_RETRY_MS` = 250 |
| the write runs inside `requestIdleCallback` (busy checked again) with a timeout of | `IDLE_TIMEOUT_MS` = 500 |

One save runs at a time (a change made during a save re-arms after it; an epoch guard keeps a save of the previous canvas from re-arming or overwriting the new baseline); a failed save is logged (tag `storage`) and retried `QUIET_MS` later. With nothing changed nothing is scheduled — no timer, no idle callback, no busy listener. `saveNow()` is the scheduler's FLUSH: at once, busy or not, after any save in flight — a canvas switch / create / duplicate / import / delete, leaving the project, a rename, the page hiding (`visibilitychange` → hidden), `pagehide`, and the Tauri close handshake (`onAppCloseRequested`; `src-tauri/src/closing.rs` holds the main window's close, emits `app://close-requested`, and destroys the window when the webview answers `app_close_ready` or after a 4 s grace).

The write (`writeCanvas`) flushes the settle batch and the patch queue, returns when `!s.id` or when the id, `rev` and view equal what was last saved, otherwise — inside the lane — serializes (`takeUnsaved`: serializing inside the lane means an older queued copy can never overwrite a newer one), stamps a missing `projectId`, writes with `getStorage().saveCanvas`, counts `saves` and the spans `canvas.serialize` / `canvas.save (idb)`, and emits `canvas.saved` once IndexedDB has finished, with `dirtyNodes` / `removedNodes` from `contentDiff` against the content as last saved. The tab strip's `setCanvases` runs only when the saved name differs; `workspace.list` reads `lastSavedAt(id)` for `updatedAt`.

**Life of one edit → autosave.** The user drags a card.

1. The drag-start handler calls `snapshot()` (the patch queue flushes first; one undo step per drag) and sets `interacting`.
2. React Flow streams position changes with `dragging: true`; the graph index swaps the moved entries (no rebuild); `rev` does not move.
3. The user lets go: `commitDrag()` — the new position is content, `rev` moves once, the scheduler arms for 1.5 s later.
4. 1.5 s of quiet, in an idle slice: `writeCanvas()` writes the whole `CanvasDoc` as one record and emits `canvas.saved` naming the moved card.
5. A pan alone changes only the view: the save lands 8 s after the last move, never while the pan runs.

### The controller: opening, switching, creating

`src/state/controller.ts`. Components never call storage; they dispatch commands whose bodies call these functions.

**Opening a canvas** is ONE store write. `openCanvas(id)` sets `canvasOpening` (the veil shows), runs `openCanvasInner`, and in a `finally` clears the veil two frames later and records `perf.span("canvas.open (wall)")`. `openCanvasInner`:

1. flush this frame's settles and the patch queue (they land on the canvas that leaves);
2. inside the lane, read the document, the workspace index and the canvas metas IN PARALLEL;
3. migrate the document (or an empty "Canvas 1"); adopt a missing `projectId`;
4. `loadDoc` — the ONE canvasStore write, rev 0, the declared boxes derived inside it; in the same synchronous step take the leaving canvas's unsaved content (`takeLeaving`) and write it after — so a settle that lands on the leaving canvas while the next one loads is never lost; a re-open of the open canvas keeps its newest content;
5. reset the save scheduler (`saves.reset()` + `markLoaded`, stated explicitly so a re-open at rev 0 is covered);
6. set the view (`getRf()?.setViewport`);
7. remember the active canvas (`setIndex`) fire-and-forget — nothing on screen waits on it; a failure is a Terminal warning;
8. build the tab strip from the metas already read (`tabListOf(metas, index)`) — one `setCanvases`;
9. emit `canvas.opened`;
10. `sweepUnprobed`: a card still marked `needsProbe` that no run is reading is re-read (a disk file through the probe cache) or settles failed (a session file that is gone).

Listeners of `canvas.opened` do little: the poster repair sweeps KEYS only in an idle slice ([chapter 09](09-the-media-pipeline.md)), the Studio reloads its sequences only when the project changed ([chapter 11](11-the-studio.md)), and nothing reads a poster. A warm open paints in about 55 ms with zero poster reads and zero saves after it.

**Life of a tab switch.** `switchToCanvas(id)`: return if already active; `await saveNow()`; `await openCanvas(id)`. Undo history does not carry across: `loadDoc` clears both stacks (C4). `jumpToCanvas(n)` (Ctrl+1…9) and `cycleCanvas(±1)` (Ctrl+Tab) call the same function.

**Creating, duplicating, importing.** `createCanvas` saves first, writes an empty `Canvas N` in the lane, appends it to the index and opens it. `duplicateActiveCanvas` serializes INSIDE the lane (the copy carries every outcome settled up to the put) under a new id named `<name> copy` and opens it (posters are shared by key — C13); the copy is a FREE canvas (it never carries `derivedFrom`). `importCanvasDoc(doc)` gives an imported document a NEW id, the active project, a fresh `updatedAt`, drops any `derivedFrom`, runs `migrateDoc`, seats it after the open canvas and opens it (the file format is `src/canvas/canvasJson.ts`, whose parse never reads the flag back either).

**The plan builder's door: `upsertDerivedCanvas(doc)`.** Its caller is the production plugin's writer (`src/plugins/production/canvas/write.ts`, [chapter 19](19-the-harness.md)). It writes a canvas drawn from a plan and answers `{ canvasId, created }`. `doc.derivedFrom` is required (`BAD_PARAMS`). Inside the lane: an empty, unknown or deleted `doc.id` makes a NEW canvas (a new id, appended to the workspace index, `created: true`); a stored canvas drawn from a plan is replaced in place (`created: false`); a FREE canvas is never overwritten (`REJECTED`). The document is stamped `SCHEMA_VERSION` and its project (its own, else the open one), and saved without derived geometry or session keys. When it is the OPEN canvas, the store takes it live in ONE write through `withDerivedWrite` — the cards, the arrows, the name and the flag; the view stays, a card or an arrow that stays keeps its selection, no undo snapshot is taken and both undo stacks are cleared — and the save scheduler's flush (`saveNow`, outside the lane) writes exactly what the store holds. Then the tab strip is rebuilt from the stored metas.

**Life of "delete this canvas".** `workspace.deleteCanvas` takes a REQUIRED `mode`.

1. The siblings are ordered like the tab strip, and only the active project's.
2. `safe` with a sibling: the target is the nearest sibling that is NOT drawn from a plan (the left neighbour first, then the right one, one step further out each side — `nearestFree`, read from the metas' `derivedFrom`); when every sibling is a plan's canvas the delete is refused before anything changes (`REJECTED`, "No free canvas to move the cards to."). In the lane, the target is loaded, the doomed canvas's nodes and edges are appended 140 px right of its right-most node, and the target is saved; the Library's canvas root is re-filed onto it. `safe` on a single-canvas project is refused (`SINGLE_CANVAS`).
3. `purge` (or `safe` with no sibling): `purgeCanvasRoot` forgets the Library items that lived only on this canvas.
4. `storage.deleteCanvas`; the index loses the id; a project left with no canvas gets a fresh "Canvas 1"; the canvas that took the cards opens (else the left neighbour). A deleted canvas is never written again (`deletedCanvases`), even when a settle or a scheduled save touches the store before the next open. Nothing here is undoable, and no poster is deleted.

`renameActiveCanvas` renames and saves at once (not undoable). `enterProject` picks the project's last active canvas (else the first, else creates one), opens it, then initialises the Library and prunes its virtual canvas roots. `leaveProject` saves, takes the unsaved content around `reset()` (the gate must not sit over a live canvas — C3) and closes the project.

**Ingest.** `ingestFiles(files, origin)` filters non-media, emits `ingest.dropped`, calls `addAssetPlaceholders` (one snapshot; cards born with `kind` + `needsProbe: true`), announces `workPending(+n)` and calls `enqueueProbe(created, { canvasId? })`. Each card becomes its own run — `createRun({ kind: "ingest.probe", nodeIds: [nodeId], canvasId, lane: "ingest", verb: "Reading", projectId })`, the canvas captured NOW — queued in an `IngestQueue(2)`; `runRegistry.started()` fires when its slot opens. The job is cache-first (`identify` → `probeCache.lookup` → a hit whose shared poster still exists needs no decoder; otherwise probe and store the poster and its thumbnail through `storePicture`). It ends in a batched `settleNodeRuns` on the captured canvas, open or closed, and only then leaves the registry: done = the facts (width, height, duration, posterKey, avgColor), `needsProbe` deleted and the box from `withGeometry`; failed = `unreadable: true` + `lastRun` failed. The media side is [chapter 09](09-the-media-pipeline.md).

### Storage

`src/storage/storage.ts`. The interface:

```text
StorageAdapter
  listCanvases()          → CanvasMeta[]        getIndex()  → WorkspaceIndex
  loadCanvas(id)          → CanvasDoc | null    setIndex(ix)
  saveCanvas(doc)                               getPoster(key) → Blob | null
  deleteCanvas(id)                              setPoster(key, blob)
                                                deletePoster(key)
  optional, key-only or batched (a backend without them gets per-key fallbacks):
  listKeys(prefix) → string[]    hasKeys(keys) → boolean[]
  getMany(keys) → (Blob | null)[]    listPosterKeys() → string[]
```

`IdbStorage` implements it over one IndexedDB database:

```text
"broll-canvas" (version 2)
 ├─ "canvases"   key = canvas id     value = CanvasDoc (the whole document as one record)
 ├─ "canvasMeta" key = canvas id     value = CanvasMeta { id, name, updatedAt, projectId?, nodeCount, derivedFrom? }
 ├─ "meta"       key = "index"       value = WorkspaceIndex { order, activeId }
 └─ "posters"    key = blob key      value = PosterRecord { buf: ArrayBuffer, type }
```

`canvasMeta` is the list row of each document, built by the pure `canvasMetaOf(doc)` (a canvas drawn from a plan carries `derivedFrom { planId, section? }` there, so the tab strip and safe delete know it without loading the document). `saveCanvas` and `deleteCanvas` write `canvases` and `canvasMeta` in ONE readwrite transaction. `listCanvases` reads `canvasMeta` only: it compares `count()` of both stores (no values read) and, only when they differ, rebuilds the missing metas and drops orphan metas. The version 1 → 2 upgrade creates `canvasMeta` and backfills it with ONE cursor pass inside the upgrade transaction. The key-only reads never read a value; `getMany` reads several records in one readonly transaction and counts `posterReads` per record.

One connection per adapter, memoized; `blocking` closes it; `close()` lets a factory reset delete the database. `PosterRecord` stores an `ArrayBuffer` plus the MIME type so the record survives structured clone everywhere. `setStorage(adapter)` installs an alternate backend; `getStorage()` lazily builds `IdbStorage`.

The `posters` store is the app's generic blob store, keyed by prefix: `poster:<nodeId>`, `poster:h:<hash>` (a dropped file's content-keyed poster), `genimg:` / `genvid:` / `poster:genvid:`, `libposter:` / `libmedia:`, `promptimg:`, `studio:freeze:`, `shot:`, and the derived `thumb:<sourceKey>` (480 px card thumbnails) and `peaks:<mediaKey>` (waveforms). A plugin gets a namespaced handle through `ctx.storageBlobs(prefix)`. Nothing garbage-collects the store — posters, thumbnails and peaks are shared, so any future GC must ref-count first (C13); a factory reset clears it.

**Migrations.** `src/storage/migrations.ts`, `migrateDoc(doc)`, runs on every loaded or imported document:

1. The generator type rename: a document that does not POSITIVELY declare `schemaVersion >= 6` gets `imageGen` → `flow.imageGen` and `videoGen` → `flow.videoGen`. Gated on the ORIGINAL version, before the stamp.
2. The status-word rewrite (`rewriteStatusWords`): a document that does not declare `schemaVersion >= 13` has every saved status word moved out of its nodes' data — TYPE-BLIND (by the word, never a type id), before the stamp:

   | Old word | Becomes |
   | --- | --- |
   | queued, generating, running | `lastRun` interrupted ("The app closed before this finished.") |
   | processing | `needsProbe: true` (the open sweep re-reads it) |
   | failed, error | `lastRun` failed with the error text MOVED; `error` also sets `unreadable` |
   | cancelled | `lastRun` cancelled |
   | done | `lastRun` done with its note / resultNodeId |
   | ready, idle | nothing |
   | an unknown word | untouched (I20) |

   A recognised word takes all five retired keys with it (`status`, `progressPct`, `progressNote`, `lastRunAt`, `lastResultNodeId`); `at` = `lastRunAt`, else the document's `updatedAt`; a stored `lastRun` is never overwritten (only its empty slots take moved text when it ended the same way), so it is idempotent.
3. The note arrows dropped: a document that does not declare `schemaVersion >= 14` loses every edge whose `data.kind` is `"note"`, whose `sourceHandle` is `"note-out"` or whose `targetHandle` is `"note"` — the arrows an older save drew from a sticky note to a card. The text label attaches to nothing now (it has no ports), so such an edge would name a port no manifest declares. The texts stay; dropping an edge is idempotent. The same inverted gate as the two rewrites above, before the stamp.
4. The stamp: any version that differs from `SCHEMA_VERSION` is restamped and loads best-effort. The funnel never rejects. It also covers version 15 (`derivedFrom`), which has nothing to rewrite: every step spreads the document, so a stored flag passes through byte for byte and none is ever invented.
5. The unconditional normalizations: the transient keys stripped from every node and edge; `zIndex` stripped (edges inherit a node's `zIndex` and vanish); result cards without a `seq` get one; every edge gets `type: "flow"`, the default `data`, a normalized `slot`, and a target handle decided by its target's MANIFEST (`repairTargetHandle`: a declared or absent handle stays; an undeclared `in` becomes `ref` only on a type that declares `ref` and no `in`; any other undeclared handle goes back to `in` on a type that declares `in`; an unregistered target type is left alone).

Sizes are not migrated: `loadDoc`'s `normalizeNodes` gives every declared card its declared box on every load.

`SCHEMA_VERSION` is `15`. What each number declares (stamp-only unless marked): 1 the first shape · 2 the `seq` fill · 3 `cancelled` · 4 the edge `slot` · 5 provenance (`runId`, `aspect`, `mode`) · 6 the generator rename (rewriting) · 7 the Inspector fields (`name`, `trim`, `speed`, `mediaDurationSec`) · 8 the colour grade (`adjust`) · 9 the provider media ref · 10 the edge repair (runs on every load) · 11 the transient keys never saved (stripped on every load) · 12 the run outcome fields (`lastRun`, `needsProbe`, `unreadable`) · 13 the status-word rewrite (rewriting) · 14 the note arrows dropped (rewriting: the text label has no ports) · 15 a canvas drawn from a plan (`derivedFrom`). `tests/migrations.test.ts` pins every one.

### Projects

`src/projects/projectsStore.ts`, `useProjects`, over its own database `broll-projects`. A `Project` is `{ id, name, category, createdAt, lastOpenedAt }`; only `Ai UGC` is enabled. `init()` reads every project; when none exists but canvases or documents do, it creates "My project" and stamps every unstamped canvas with it (in the lane). `deleteProject` cascades the project's canvases, index entries, documents (through `openDocsDb`) and Studio sequences; `project.delete` refuses the open project.

| Per project | Global |
| --- | --- |
| canvases and the tab strip | the Library (items, roots) |
| documents | prompts |
| Studio sequences | settings and secrets |
| the persisted run history, action log and `runKeys` | installed-plugin state, recipes, the probe cache |
| | every `bcv:*` preference |

### Everything the app saves, and where

| Database | Version | Object stores | Owner |
| --- | --- | --- | --- |
| `broll-canvas` | 2 | `canvases`, `canvasMeta`, `meta`, `posters` | `IdbStorage` |
| `broll-projects` | 1 | `projects` | `projectsStore` |
| `broll-docs` | 1 | `docs`, `settings` | `docsStore` |
| `broll-library` | 1 | `items`, `roots` | the Library plugin |
| `broll-prompts` | 1 | `prompts` | the Prompts plugin |
| `broll-gallery` | — | legacy; deleted by the Library's one-time migration | — |
| `broll-kernel` | 5 | `probeCache`, `settings`, `secrets` (fallback only), `plugins`, `recipes`, `runHistory`, `actionHistory`, `runKeys` | `kernelDb.ts` and its adapters |
| `broll-studio` | 2 | `sequences` (transient documents never written) | the Studio plugin |
| `broll-<pluginId>…` | the plugin's | through `ctx.databases.open(name, schema)` | any plugin |

`broll-kernel` is versioned from day one with an idempotent upgrade. `runHistory` and `actionHistory` are capped at 2000 each, FIFO; their keys pad the timestamp to 16 digits so key order IS time order. The history service writes through one serialized promise chain with swallowed errors: dispatch never waits on IndexedDB.

`localStorage` — per-machine preferences, every key starting with `bcv:`, read defensively (a `try/catch`, or a `typeof localStorage` check where Node tests run the code; the Library's tile-size slider, `useTileSize`, reads its key bare): `bcv:sidebarPanel`, `bcv:sidebarW`, `bcv:inspectorOpen`, `bcv:inspectorW`, `bcv:debugHud`, `bcv:keys` (keyboard rebinds), `bcv:terminal-open`, `bcv:engine-mode`, `bcv:galleryMigrated`, `bcv:studio-layout`, `bcv:studio-closed-sequences`, `bcv:canvas-timeline`, `bcv:tiles:library`.

Outside the browser profile: secrets in the OS keychain (Tauri); installed plugins under `<appData>/plugins/<id>/`; a generated clip handed to the Python worker under `<appData>/python-models/`; exports wherever the user points.

Memory only, gone on reload: the Terminal ring, the action log ring, the run registry (its durable tail is `runHistory`), the URL cache, the media scheduler's results, graded pictures, both undo stacks and the outcome ledger, the transient Studio documents.

**Factory reset.** `settings.factoryReset { confirm: "RESET" }`: every `bcv:*` key is removed; the action log is cleared and the run registry reset; the history service is flushed and STOPPED for the session; settings are cleared (secrets kept); every registered connection is closed and every name in `APP_DATABASES` plus the plugin-registered ones deleted, reporting `deleted` / `blocked` / `failed`. Secrets have their own door, `settings.clearSecrets { confirm: "FORGET" }`.

### Undo

The rule: **one user action = one snapshot; background patches never snapshot** (I5). Every command declares an undo mode: `none`, `boundary` (the bus calls `hooks.snapshot()` before the handler) or `internal` (the handler snapshots itself). `canvasStore.snapshot()` calls `noteSnapshot()`, which counts snapshots inside the handler's synchronous window — the action log records `snapshotted`, and in dev a `boundary` command whose body also snapshots gets a warning.

What never snapshots: `applyNodePatches` and the patch queue, a settle, `updateNodeData`, `mutate({ snapshot: false })`, `onNodesChange` / `onEdgesChange`, `setViewport`, `rename`, selection, `loadDoc`, an auto-size commit (a text label's measured box, `commitAutoSize`). A drag snapshots once at drag start. A slider's live value lives in `useLiveEdit`; the commit command snapshots once (I19). A text label's typing commits `canvas.setNodeParams` once per pause (one snapshot when the text changed). Arrow nudges within 600 ms share a step; `adjust.paste` takes one snapshot for any number of nodes.

**A run's outcome is not a user edit.** Undo and redo keep every restored card's CURRENT `lastRun` and, when a settle happened in between, the keys that settle `wrote` (`@box` = the node's box): `carrySettled` in [outcomeCarry.ts](../../src/state/outcomeCarry.ts). A card that undo removed while its run was live takes its outcome from the store's outcome ledger (256 per canvas, cleared on a load) when redo brings it back. Undo restores user edits, never a "working" picture.

**History providers and surfaces.** [history.ts](../../src/kernel/registry/history.ts) is a pure registry of providers (`id`, the views they own, `canUndo` / `canRedo` / `undo` / `redo` — the last two told who asked, `{ source }`, so a provider may refuse an agent). `history.undo` / `history.redo` take `{ surface? }`: `focusedHistory` asks the ACTIVE surface's declared history first (the key router's surface registry, [chapter 16](16-shortcuts-tests-and-styling.md)) — a click in the strip makes Ctrl+Z undo the Studio document, a click on a card makes it undo the canvas; a surface that names a provider that is absent answers null, never another surface's history — and falls back to the provider of the tab being shown when no surface is named. `installBusHooks` registers the canvas provider; the Studio registers `"studio"`.

**Life of Ctrl+Z on the canvas.**

1. The key router gives the key to the active surface (`canvas`); its binding dispatches `history.undo { surface: "canvas" }` (a focused slider or checkbox is not "typing").
2. `focusedHistory("canvas")` finds the `canvas` provider.
3. `canvasStore.undo()`: the patch queue flushes; the last `Snap` leaves `past`, the present is cloned onto `future`, the snapshot becomes the present, normalized, with every card's current outcome carried; `rev` bumps.
4. The bump schedules an autosave.

```text
            past (max 50)              present         future
before:    [S0][S1][S2]                  P               []
undo  →    [S0][S1]                      S2              [P]
undo  →    [S0]                          S1              [P][S2]
redo  →    [S0][S1]                      S2              [P]
new edit → snapshot(): [S0][S1][S2']     P'              []     ← future thrown away
```

A `Snap` holds nodes and edges only; the name and the viewport are not undone.

## Decisions

### Boot

| Decision | Why | What we rejected |
| --- | --- | --- |
| The whole app is one mountable component, `BrollCanvasApp`, with an optional `storage` prop. | Tests and a future host shell mount it with another `StorageAdapter`. | A global bootstrap in `main.tsx`. |
| Every boot step runs contained: a failure logs, toasts, and the chain continues. | A blocked store or a throwing plugin must never leave the app on the splash. | Failing loud and stopping. |
| Settings, theme, installed plugins, plugins, the app, the agent bridge, the worker bridge — in that order. | Every plugin's values must be in memory before its first job. | Activating plugins before the settings. |
| Slice inits run under `Promise.allSettled`; a rejected init is retryable. | A store that fails to load must not brick the app. | `Promise.all`. |
| The key router, the log bridge, the zoom guard, the poster repair and the media jobs install at module evaluation, once; the router before React mounts. | Listeners on one target run in registration order, so the router's capture listener must precede every component's; one installation whatever React does with renders. | Installing inside effects. |
| The save flushes and the outcome sink are armed in `initApp`. | A canvas can open only after them. | Arming lazily on the first save or settle. |

### The stores and the graph index

| Decision | Why | What we rejected |
| --- | --- | --- |
| Two stores: `appStore` for UI state, `canvasStore` for the content of the open canvas. | Content is swapped on a tab switch; UI state survives it. | One store. |
| `rev` is derived inside ONE `setState` (the `withContentRev` middleware) from `contentDiff`; a write carrying `rev` is a baseline. | Outside writes (tests, plugins) cannot bypass the rule; no action can forget a bump; `loadDoc` / `reset` need no separate call. | Wrapping only the creator's `set`; a per-action bump list. |
| Content compares `data` by identity; a node with `dragging: true` keeps its pre-drag baseline. | Conservative (an in-place change wrapped in a new object still counts); a drag frame costs one lookup per node and the drag END is the one bump. | A shallow compare of `data`; rebuilding a baseline string per write. |
| React Flow's transient keys are never saved, and `migrateDoc` strips them (including `measured`) on every load. | One transient list for save and load; a selection never autosaves; the declared geometry re-derives `measured` in memory. | Keeping an old `measured`; saving what React Flow writes. |
| `persistedNode` returns the same object when nothing is transient. | `serialize` and `migrateDoc` copy nothing when there is nothing to strip. | Always copying. |
| A canvas drawn from a plan is a FLAG on its document (`derivedFrom`), and the store's one `setState` refuses a write that changes the set of node or edge ids unless it runs inside `withDerivedWrite`. | The bus refuses the structural commands, but a door the flags missed (a new command, a plugin) must still not draw on the plan's canvas; one check in the one funnel covers every writer, and a set comparison (not an order one) lets the piles reorder cards. | A second store for plan canvases; a check in every store action; a read-only canvas (moving, selecting and editing a prompt must stay free). |
| `withDerivedWrite` is a synchronous, re-entrant counter; `undo` / `redo` open it themselves, `loadDoc` / `reset` are exempt as baselines. | The builder's write is one synchronous store write; a restore never makes a new structure. | An async door (a write after an `await` would slip outside); refusing undo (a moved card must still move back). |
| `RF_NODE_ONLY_KEYS` (kernel) stays separate from `TRANSIENT_NODE_KEYS` (state). | The kernel may not import src/state, and that list answers another question. | Moving the transient list into the kernel. |
| An equal view is no store write; a drag end calls `commitDrag()`. | React Flow's `onMoveEnd` after an open hands back a new equal object; a pointer lost mid-drag must still save. | Relying on React Flow alone. |
| ONE graph index module merges the index, keys and hooks with the node facts. | One subscription answers every card; there is one place to test against the oracles. | A separate graph-facts module. |
| The index is the store's FIRST subscriber and never imports the store (the store binds it). | Every later subscriber and render-time read sees a current index; the other import direction is a module cycle that reads state in the temporal dead zone. | Arming from FlowCanvas's mount (the pool announcer and handlers need it with no canvas mounted). |
| Classification is key by key: geometry keys, a flipped `selected`, everything else structure; an equal-content edge array is "none". | Safe for unknown keys; a drag frame builds nothing. | A fixed list of structure keys. |
| Geometry and selection patch the maps in place and make a new shallow index; only structure rebuilds, reusing every equal object. | A drag frame costs O(N) identity checks, no Map copies. | Copying `nodeById` per frame. |
| Absent handles count as `in` / `out` in `inPorts` and `handlesUsed`. | This matches what React Flow anchors a null handle to; a placeholder gets a port for such an edge. | Leaving absent handles out. |
| `registerNodeFacts` compares values structurally, catches a throwing provider, refuses a duplicate or empty id, and notifies only the ids whose value changed. | Providers need not cache their objects; one broken provider cannot break the canvas. | Identity comparison. |
| A test service can bind any `createCanvasStore()` instance; only the app's live binding announces `studio.poolChanged`. | The index is tested against the oracles on isolated stores without hub events. | A singleton-only index. |
| Geometry and selection patch the index's maps in place, so readers call `canvasIndex.current()` each time rather than keep an index object. | No Map copy per drag frame. | Immutable maps copied per write. |
| The selector gate has no allowlist; the React Flow binding is its own pinned rule; it forbids `getState().nodes` in card, edge, shell and sequence-node files. | An empty allowlist cannot grow; one-shot handler reads elsewhere run once per gesture. | An allowlist with one row. |
| A panel's own fold returns a PRIMITIVE (`useStructureDerived`); the captions fold returns WHICH card holds the words. | A primitive keeps identity; the words stay the card's own object. | Widening the hook to objects. |
| The index is the one announcer of `studio.poolChanged`. | A pool scan per store write would cost O(N) on every drag frame; the index already knows the ready-media ids and owns the throttle and the switch flush. | A store subscription per consumer. |
| `setInteracting(true)` ends the hover. | No hover video during a drag or pan (I9). | Leaving the hover slot alone. |
| `queuePending` is fed by `work.pendingChanged` and clamped at 0. | The counter never goes negative (C27). | Manual bumps. |

### Background patches and settles

| Decision | Why | What we rejected |
| --- | --- | --- |
| Background writers queue patches merged per canvas + node (last write wins per key) and flushed once per frame into ONE `applyNodePatches` set. | Fifty probe results landing in one frame make ONE store commit, not fifty (the HUD's `patchFlushes` counter shows at most one flush per frame). | Writing the store per card; a single module queue for every store. |
| A patch carries the canvas captured when its work STARTED; the app queue forwards a patch for a closed canvas to its stored document. | A result never lands on the wrong canvas and is never lost; the canvas can switch between the queue and the flush. | Checking before queueing; dropping it. |
| A patch's `canvasId` may be `null` (a store with no canvas open) and applies only when it equals the open id. | Pristine and test stores still take background patches; any real mismatch never lands on the wrong canvas. | A required string (every Node test seeding path would drop its patches). |
| A patch value already there writes nothing and keeps the node object; `undefined` deletes a key. | Equal-value background writes must not bump `rev`; a settle can retract a fact (a probe's settle deletes `needsProbe`). | A separate delete field. |
| Hidden pages flush on `setTimeout(16)` and at the moment the page hides. | A rAF requested while visible never fires once the view hides. | A backup timer on every frame. |
| The store flushes before `snapshot`, undo / redo, `serialize`, `loadDoc`, `reset` and its own `updateNodeData` / `mutate`; the save flushes before comparing `rev`. | Per-key write order is kept; an undo step and a save never miss a frame's patches. | Flushing only on the four lifecycle points. |
| `queueMany` hands a settle over as one arrival. | A batch settle is one commit in every environment, including Node's synchronous rule. | Flushing first, then writing directly (two commits). |
| The open-canvas settle flushes at once, before the run leaves the registry. | The card goes from its live run straight to its outcome, with no frame showing neither. | Waiting for the next frame's flush; finishing the run first. |
| Ingest settles are batched per frame (`settleBatch.ts`), flushed by the save and the open before the patch queue. | One writer call per canvas per frame; a swap counts this frame's results on the canvas that leaves. | A settle per probe; routing them to the closed-canvas path after the swap. |
| Undo / redo carry the current `lastRun` and the keys a settle wrote; an outcome ledger (256 per canvas) serves a card undone while its run was live. | A run's outcome is not a user edit (I5); redo must not resurrect "working". | Undoing outcomes with the graph; recording only missing ids. |

### The lane, the scheduler and the controller

| Decision | Why | What we rejected |
| --- | --- | --- |
| Every canvas load and save runs on ONE promise chain; a lane callback never awaits another lane call. | A settle for a closed canvas and a switch onto it are totally ordered. | A lock per canvas; retry on conflict. |
| The lane's call-site test is a lexical scan that also accepts a helper whose every use sits in a lane callback. | The call sites are listed by file, never by line number. | An allowlist by line. |
| The autosave serializes INSIDE the lane (`takeUnsaved`). | A queued older copy can never overwrite a newer one. | Serializing before entering the lane. |
| An open takes the leaving canvas's unsaved content in the same synchronous step as `loadDoc`, then writes it; `leaveProject` does the same around `reset()`. | A settle landing on the leaving canvas between the save and the swap is saved, not lost. | Saving before the load's await. |
| A deleted canvas is never written again. | A settle or scheduled save after the delete must not resurrect it. | Resetting the store before the next open (a flash of an empty canvas). |
| The save scheduler is pure with its clock, timers, idle slice and busy signal injected; the controller wires it. | Every rule is a fake-clock test. | Timers inline in the controller. |
| Content saves 1.5 s after the last change and never later than 10 s after the first unsaved one; never mid-gesture; in an idle slice; one at a time; a failed scheduled save is logged and retried 1.5 s later, and a failed flush rejects to its caller with what it owed still owed. | Never lose an edit, never hitch a gesture, never a hot retry loop; the caller of a flush learns it failed. | Saving immediately; a fixed interval; the 10 s bound overriding a gesture. |
| A view-only move saves 8 s after the LAST move. | Under a first-move rule a zoom sweep with short pauses gets a save between two pinches (the bench's double sweep shows one); the view is cheap to lose and every flush writes it anyway. | Saving 8 s after the first unsaved move. |
| Busy = `interacting` or the gesture engine or a canvas opening. | No save while the user moves or the canvas loads. | Checking only `interacting`. |
| `saveNow()` is the scheduler's flush: after any save in flight, busy or not. | One door, one save at a time, even for switch, leave and rename. | A second, unsynchronised direct-save path. |
| A new document (an id change or a lower `rev`) resets the scheduler inside the store subscription; the open also resets explicitly. | A `loadDoc` from anywhere owes nothing; a re-open at rev 0 is neither. | Resetting only in the open path. |
| `canvas.saved` carries `dirtyNodes` / `removedNodes` from `contentDiff` against the content as last saved (advanced only after a successful put). | Listeners learn what changed; a failed put keeps the old baseline. | A dirty accumulator in the store; a count only. |
| The Tauri window close is a Rust handshake (`closing.rs`: hold the close, emit, destroy on `app_close_ready` or after 4 s). | WebView2 does not reliably finish an async IndexedDB put on close; an app command needs no capability entry. | A JS close handler (a capability change); relying on `pagehide`. |
| `setCanvases` runs only when the saved name differs; `workspace.list` reads `lastSavedAt`. | A plain save re-renders nothing in the tab strip; the tab list changes only when a name does. | Refreshing the tab list on every save. |
| An open is ONE store write: document, index and metas read in parallel inside the lane, then `loadDoc`, the scheduler reset, the view, a fire-and-forget `setIndex`, the tab list from the metas already read, `canvas.opened`. | Awaiting `setIndex` and re-reading the metas puts two IndexedDB round trips and a second store write on the open's critical path; without them a warm open paints in about 55 ms (the release bench at 400 cards: 60 ms, 0 poster reads, 0 saves after it). | Awaiting `setIndex`; re-reading the metas after the load. |
| The tab list is built from metas only (`tabListOf`). | A canvas made just before an open was saved first, so it is listed. | Pushing a synthetic meta for an unsaved document. |
| After each open, `sweepUnprobed` re-reads a `needsProbe` card no run is reading; a session file that is gone settles failed. | A re-open must re-probe exactly once, never start a second probe (BUSY); a card waiting for a file that is gone must say so. | Sweeping inside the lane. |
| `enqueueProbe` captures the canvas when the run is created and accepts `{ canvasId }`; with no canvas it warns. | A run with nodes needs a canvas; the sweep passes the id it just opened. | Throwing out of `ingestFiles`. |
| Each probe is its own run (`nodeIds: [nodeId]`, lane `ingest`, verb Reading), started when its queue slot opens; at most two decoders run. | Each card shows Queued, then Reading; a decoder is expensive. | One run per drop. |
| No save while `id === null`; `leaveProject` calls `reset()`. | The gate must not sit over a live, autosaving canvas (C3). | Trusting the gate. |
| Components never touch storage; commands call the controller. | One place knows the persistence order. | `getStorage()` in components. |
| Safe delete chooses neighbours inside the active project and refuses on a single-canvas project; `mode` is required. | A silent purge is data loss; a destructive command must never run from a bare Enter. | A default mode. |
| Deleting a canvas never deletes posters. | They are shared (C13). | Deleting them with the canvas. |
| An imported canvas gets a NEW id and runs `migrateDoc`. | Never overwrite its origin; one funnel. | Keeping the exported id. |
| An imported or duplicated canvas is always FREE (`derivedFrom` stays behind). | The plan draws only its own canvas; a copy the plan does not know about would refuse every edit with nobody to redraw it. | Copying the flag. |
| `upsertDerivedCanvas` writes inside the lane: an empty, unknown or deleted id makes a new canvas, a plan's canvas is replaced in place, a free canvas is never overwritten (`REJECTED`). | The builder can always draw (a canvas the person deleted comes back under a new id); a deleted id is never written again; a person's own canvas is never lost to a plan. | Reusing a deleted id; overwriting whatever id the plan names. |
| On the OPEN canvas the builder's drawing lands in ONE store write without a snapshot, keeps the view and the selection of what stays, and clears both undo stacks; `saveNow` writes what the store holds. | The person keeps looking where they were; an undo must never bring back cards the plan no longer has; one save path (the scheduler's) writes the open canvas. | `loadDoc` (it moves the view and drops the selection); keeping the old history; writing the document beside the store. |
| Safe delete moves the cards to the nearest FREE canvas (left first) and opens it; with none free it is refused before anything changes. | A plan's canvas never takes cards the plan did not draw; the person sees where their cards went. | Merging into the left neighbour whatever it is; deleting anyway. |

### Storage and migrations

| Decision | Why | What we rejected |
| --- | --- | --- |
| Storage is an interface with one IndexedDB implementation. | Another backend swaps in without touching the app. | `idb` calls scattered through the app. |
| One memoized connection per adapter; a closer is registered for the reset. | A 500-file drop must not open 500 connections; a reset must not be blocked. | A connection per call. |
| A `canvasMeta` store holds each document's list row, written in the same transaction as the document; `listCanvases` reads it only, with a `count()`-based self-heal that drops orphan metas. | Deriving the list from the documents deserializes every whole document; the list must never disagree with the store. | Deriving the list from every document; a second transaction. |
| `canvasMetaOf` omits `projectId` when absent and counts nodes (0 for a malformed record). | A derived row never invents a field; adoption reads "unstamped" as absent. | Always writing `projectId`. |
| `canvasMetaOf` copies a plan canvas's `derivedFrom` as `{ planId, section? }` (no build time). | The tab strip and safe delete tell a plan's canvas from a free one by the row alone; the build time changes on every draw and the list does not need it. | Loading every document to find the plan canvases. |
| Version 15 (`derivedFrom`) is stamp-only. | Every canvas saved before it is free; there is nothing to rewrite, and the generic stamp keeps a stored flag byte for byte. | A rewriting step that adds `derivedFrom: null` to every document. |
| The upgrade gates stores on `oldVersion` and backfills metas with a cursor inside the upgrade transaction. | The open resolves after the last meta is written; a fresh and an old profile take the same path. | A lazy backfill on the first list; `getAll` in the upgrade. |
| Key-only and batched reads are OPTIONAL adapter methods with per-key fallbacks; `getMany` counts `posterReads` per record. | A thumb index and a poster sweep need keys, not bytes; an alternate backend stays valid; the bench's "no poster read after an open" keeps its meaning. | Making them required; one count per batch. |
| Posters are `{ buf: ArrayBuffer, type }` records. | Structured clone works everywhere, including Node. | `Blob` values. |
| Every `CanvasDoc` carries `schemaVersion`; a mismatch restamps and normalizes, never rejects; a migration never invents fields. | Old data loads (I7, C21). | Refusing unknown versions; filling defaults on load. |
| The rewriting migrations (the generator rename, the status words, the note arrows) are gated on the ORIGINAL version with an inverted gate, before the stamp. | The stamp would otherwise hide the gate; from v13 on a status key in a card's data is a plugin's own data (I20). | Gating on one version; an unconditional rewrite (it would rewrite a plugin's own words forever). |
| Version 14 drops every note edge of an older save (`data.kind === "note"`, `sourceHandle === "note-out"` or `targetHandle === "note"`) and keeps the text cards. | The text label attaches to nothing (no ports), so such an edge would name a port no manifest declares and React Flow would draw a dangling arrow; the user's words are data and are never deleted. | Keeping the edges for `repairTargetHandle` to heal (there is no port to heal onto); deleting the old note cards with their arrows. |
| The status-word rewrite is type-blind, moves the error text, removes all five retired keys per recognised word, and never overwrites a stored `lastRun`. | Never lose text; a card that carries both an outcome and old words keeps the outcome and gains only the missing note. | A type check; partial removal sets; skipping nodes with a `lastRun`. |
| The word `error` also sets `unreadable`; `failed` does not. | The table keys on the word; only the media card ever wrote `error`. | A type check on `asset`. |
| An edge's target handle is decided on every load by the target type's manifest; an unregistered target keeps its handle. | A blanket rule (every undeclared `in` becomes `ref`) puts the Audio card's, the transcriber's and the sequence card's edges on a missing port; running on every load heals a save whose plugin is off at one load and on at the next; version 10 marks the builds whose loads repair edges (the saved shape is the same). | A whitelist of plugin type ids (I15); a one-shot version-gated rewrite. |
| Sizes are derived on load, never migrated. | Size is a function of the manifest and the data. | A migration rewriting widths. |
| `zIndex` is stripped; piles order by array position. | Edges inherit a node's `zIndex` and vanish (C8). | Keeping `zIndex`. |
| Every `openDB` literal under `src/` must be in `APP_DATABASES`. | The reset must wipe exactly everything. | Hand-typed reset arrays. |
| History writes ride one serialized promise chain with swallowed errors. | Dispatch never waits on IndexedDB. | Per-entry awaited writes. |
| The blob store's derived entries (thumbnails, peaks) are never collected. | About 30-50 KB of thumbnail and 2.5 KB of peaks per media item is cheap, and any GC must ref-count across every owner first; a factory reset clears them. | Deleting per writer. |

### Projects

| Decision | Why | What we rejected |
| --- | --- | --- |
| Every canvas and document lives in exactly one project; projects have their own database. | The outer shell. | A flat workspace. |
| Unstamped data is adopted by the oldest project. | Nothing anyone made is lost. | Dropping orphans. |
| `project.delete` cascades and refuses the open project; the gate's delete needs a second click. | Orphan rows are a leak (I10); one click must never delete a project. | Leaving orphans; a single click. |
| The Library, prompts, settings, secrets, plugin state, recipes and preferences are global. | A library is a reusable pool. | Scoping everything per project. |

### Undo

| Decision | Why | What we rejected |
| --- | --- | --- |
| One user action = one snapshot; background patches and settles never snapshot (I5). | Ctrl+Z means "the last thing I did". | Snapshots on hydration and status. |
| Commands declare an undo mode; the dev guard warns on a double inside the synchronous window. | One doorway rule, visible in the action log. | Snapshots by convention. |
| A drag snapshots at drag start; live slider values live in `useLiveEdit`. | One undo step per gesture (I19). | A snapshot per move. |
| Undo follows the active surface (`history.undo { surface? }`); a named provider that is absent answers null. | The panel the user clicked last answers Ctrl+Z; an agent's `history.undo {}` follows it too. | Undo by the tab being shown only; answering with another surface's history. |
| A `Snap` holds nodes and edges only, `structuredClone`d, capped at 50. | A pan or a rename is not a graph edit; memory stays bounded. | Including the viewport and the name. |
| `loadDoc` wipes history (C4). | A snapshot of another canvas must never be applied. | A per-canvas history cache. |
| Rename and selection never snapshot. | Known and kept; a name is not part of a `Snap`, a selection is session state. | "Fixing" them. |

### Preferences and reset

| Decision | Why | What we rejected |
| --- | --- | --- |
| Preferences are `bcv:*` `localStorage` keys, each read defensively (`try/catch` or a `typeof localStorage` guard). | Per machine; a private window forgets them without throwing. | The settings store. |
| The factory reset asks for `RESET` twice and never touches secrets. | A reset that forgot API keys would be a trap. | One confirm for everything. |
| The reset stops the history writer, closes every connection, then deletes, and reports `blocked`. | A debounced write would re-create the kernel database as a ghost. | Deleting with open handles. |

## Rules that must hold

- **I5** — one user action = one snapshot at the doorway; background patches and settles never snapshot; undo keeps the current run outcome (`carrySettled`, the ledger).
- **I6** — only content bumps `rev`; the save scheduler writes content 1.5 s after the last change and within 10 s of the first unsaved one, a view-only move 8 s after the last move, never during a gesture or an open, in an idle slice, one save at a time, and flushes on a switch, leaving the project, the page hiding and the window closing; nothing changed = nothing scheduled; no save before a canvas is open.
- **I7 / C21** — every `CanvasDoc` shape change bumps `SCHEMA_VERSION` (15) with a migration and a test in the same commit; a mismatch restamps and normalizes, never rejects; a migration never invents fields.
- **Derived canvases** — on a canvas drawn from a plan, only `withDerivedWrite` (the plan builder through `upsertDerivedCanvas`), a baseline (`loadDoc` / `reset`) or a restore (`undo` / `redo`) may change the set of node or edge ids; every structure command declares `structural: true`; an imported or duplicated canvas never carries `derivedFrom`; the builder never overwrites a free canvas; a plan's canvas never receives a safe delete's cards.
- **S** — a card's live run state lives only in the run registry, never in node data, a snapshot or a save; its outcome is written only by `settleNodeRun(s)` on the captured canvas (or by the load-time migration); every canvas load and save runs on the lane; a lane callback never awaits another lane call.
- **I10** — canvases, documents and sequences are per project; the `deleteProject` cascade stays intact.
- **I11 / C24** — storage holds bytes once; posters are referenced by key.
- **I12** — every user-initiated mutation dispatches; the exempt direct writes are `settleNodeRun` / `settleNodeRuns` / `patchNodeAnywhere` / `placeOnCanvas` (through the sink), the patch queue, `mutate({ snapshot: false })`, `onNodesChange` / `setViewport` per pointer move, selection-only writes and pure UI setters.
- **I19** — one drag = one snapshot; live values never enter the store.
- **C3** — `canvasOpen` is `activeId !== null && canvasStore.id !== null`; `leaveProject` resets the store; `getRf()` is always optional-chained.
- **C4** — `loadDoc` wipes undo.
- **C6** — rename is not undoable; selection never bumps `rev`.
- **C9** — `onNodesChange` fires per pointer move; `canvas.changed` is throttled.
- **C13** — posters are shared; deleting a canvas never deletes posters.
- **C22** — vitest is Node: `fake-indexeddb/auto`, the `createCanvasStore()` factory, an injectable frame for the patch queue.
- **C27** — `queuePending` never goes below 0.
- The selector gate has no allowlist; only src/state subscribes to the canvas store.
- Every `openDB` literal under `src/` is in `APP_DATABASES`.

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src/BrollCanvasApp.tsx](../../src/BrollCanvasApp.tsx) | the one mountable component, the boot chain, the gate branch, the `.view-host` shell tree |
| [src/BootSplash.tsx](../../src/BootSplash.tsx) | the splash driven by `bootStage` |
| [src/state/appStore.ts](../../src/state/appStore.ts) | `useApp`: UI state, preferences, toasts |
| [src/state/canvasStore.ts](../../src/state/canvasStore.ts) | `createCanvasStore`, `canvasStore`, `useCanvas`, `withContentRev`, `applyNodePatches`, the undo stacks, `subscribeViewport`, `sameViewport`, the derived-canvas backstop, `withDerivedWrite`, `isDerivedCanvasOpen` |
| [src/state/contentRev.ts](../../src/state/contentRev.ts) | `TRANSIENT_NODE_KEYS`, `contentDiff`, `persistedNode` / `persistedEdge` |
| [src/state/canvasIndex.ts](../../src/state/canvasIndex.ts), [useCanvasIndex.ts](../../src/state/useCanvasIndex.ts) | the graph index, `registerNodeFacts`, the hooks |
| [src/state/patchQueue.ts](../../src/state/patchQueue.ts) | `queueNodePatch`, `patchQueueOf`, `queueMany`, the flush rules |
| [src/state/nodeOutcomeSink.ts](../../src/state/nodeOutcomeSink.ts), [outcomeCarry.ts](../../src/state/outcomeCarry.ts), [settleBatch.ts](../../src/state/settleBatch.ts) | the settle sink (open / closed canvas, `placeOnCanvas`), the undo carry and the ledger, the per-frame ingest batch |
| [src/state/canvasLane.ts](../../src/state/canvasLane.ts) | `onCanvasLane` |
| [src/state/saveScheduler.ts](../../src/state/saveScheduler.ts) | the pure save scheduler |
| [src/state/controller.ts](../../src/state/controller.ts) | `initApp`, `writeCanvas`, the open path, switching, create / duplicate / import / delete, `upsertDerivedCanvas`, projects entry / leave, ingest, `sweepUnprobed` |
| [src/storage/storage.ts](../../src/storage/storage.ts) | `StorageAdapter`, `IdbStorage`, `canvasMetaOf` |
| [src/storage/migrations.ts](../../src/storage/migrations.ts) | `migrateDoc`, `rewriteStatusWords`, `repairTargetHandle` |
| [src/types.ts](../../src/types.ts) | `SCHEMA_VERSION`, `CanvasDoc`, `CanvasMeta`, `DerivedFrom`, `RunOutcomeFields` |
| [src/platform/platform.ts](../../src/platform/platform.ts), [src-tauri/src/closing.rs](../../src-tauri/src/closing.rs) | `onAppCloseRequested`; the Rust close handshake |
| [src/projects/](../../src/projects/) | `useProjects`, the gate, the categories |
| [src/commands/hooks.ts](../../src/commands/hooks.ts), [src/commands/defs/history.ts](../../src/commands/defs/history.ts) | the snapshot hook, the canvas history provider; `history.undo` / `redo` |
| [src/kernel/registry/history.ts](../../src/kernel/registry/history.ts) | the undo-provider registry |
| [src/kernel/services/](../../src/kernel/services/) | `databases.ts` (`APP_DATABASES`), `kernelDb.ts`, the history service |
| [tests/canvasRev.test.ts](../../tests/canvasRev.test.ts), [canvasIndex.test.ts](../../tests/canvasIndex.test.ts), [canvasSelectors.gate.test.ts](../../tests/canvasSelectors.gate.test.ts), [patchQueue.test.ts](../../tests/patchQueue.test.ts), [saveScheduler.test.ts](../../tests/saveScheduler.test.ts), [canvasLane.test.ts](../../tests/canvasLane.test.ts), [nodeOutcome.test.ts](../../tests/nodeOutcome.test.ts), [canvasHistory.test.ts](../../tests/canvasHistory.test.ts), [controller.test.ts](../../tests/controller.test.ts), [storage.test.ts](../../tests/storage.test.ts), [migrations.test.ts](../../tests/migrations.test.ts), [canvasHidden.test.ts](../../tests/canvasHidden.test.ts), [undoProviders.test.ts](../../tests/undoProviders.test.ts) | the pins |

## Things that trip people up

- **`rev` counts content only.** A selection, a drag frame, a measurement or a pan never moves it; do not use `rev` to detect selection — read the graph index's `selectedKey`.
- **Never write `rev` by hand.** The middleware derives it; a write carrying `rev` is treated as a new baseline.
- **Never deadlock the lane.** Inside an `onCanvasLane` callback, never call `saveNow`, `switchToCanvas`, a settle or anything else that enters the lane; return a sentinel and act after.
- **A queued patch is visible one frame later in the browser** (Node flushes synchronously, which hides this in tests). A test of a new background writer injects a frame (`patchQueueOf(store).configure(...)`).
- **A background writer never writes the store per card.** Queue a patch with the canvas captured when the work started; a user-intent write stays `updateNodeData`.
- **Never write a status word into node data.** A run's live state is the registry's; its end is `settleNodeRun`'s.
- **Three different `activeId`s.** `useApp.activeId` is the open canvas; `useProjects.activeId` the open project; `WorkspaceIndex.activeId` the persisted last-opened canvas.
- **The `WorkspaceIndex` is global.** Never pick a neighbour from the raw index.
- **`getRf()` can be `null`** on the gate and before `FlowCanvas` mounts.
- **A selector returning a new array re-renders on every write.** Read the graph index.
- **Do not add a second store write or an awaited read to the open path.**
- **The canvas is hidden, not unmounted, on other tabs** — and laid out: a `getBoundingClientRect` inside it returns the real pane size. Do not poll canvas rects while another tab shows; keys there go to the tab's own surfaces.
- **Do not `openDB` a database somewhere new.** Plugins use `ctx.databases.open`.
- **A migration must not repair or default.** Absent means the default at read time.
- **Your write threw `DERIVED_CANVAS`.** The open canvas is drawn from a plan and your write adds or removes a card or an arrow. Change the plan instead; only the plan builder writes such a canvas (`upsertDerivedCanvas`, through `withDerivedWrite`). A new command that adds or removes cards declares `structural: true`, so the bus refuses it before its body runs.
- **`withDerivedWrite` is synchronous.** A store write after an `await` inside it runs with the door closed again.
- **A settings change logs the key only** (C30).

## Terms for the glossary

- **appStore (`useApp`)** — the UI store: tab, tool, panels, toasts, boot stage; survives a canvas switch.
- **canvasStore (`useCanvas`)** — the content store of the open canvas: nodes, edges, viewport, undo stacks, `rev`.
- **graph index** — `canvasIndex`: facts derived from the whole graph, computed once per change, read by id.
- **node facts** — a card's derived facts (stack, refs, ports in use, source, plugin `ext`).
- **controller** — `src/state/controller.ts`; the code that moves canvases between the stores and storage.
- **rev** — the content counter; derived from `contentDiff`, never written by hand.
- **content / transient keys** — what is saved vs React Flow's session keys (selection, drag, measurement, handles).
- **snapshot (Snap)** — a deep copy of nodes and edges pushed on `past` before a user action.
- **background patch** — a write that is not a user decision, through the patch queue; never snapshots.
- **patch queue** — merges a frame's background patches into one store write.
- **settle** — writing a run's outcome (`lastRun`) on the canvas it started on.
- **outcome ledger** — the store's memory of recent settles, so redo restores a card's outcome.
- **canvas lane** — the one promise chain every canvas load and save runs on.
- **save scheduler** — decides when the open canvas is written.
- **StorageAdapter** — the storage interface; `IdbStorage` implements it.
- **CanvasDoc / CanvasMeta** — the saved shape of one canvas / its listing row.
- **WorkspaceIndex** — `{ order, activeId }`.
- **SCHEMA_VERSION** — the number every saved canvas carries (15).
- **canvas drawn from a plan (derived canvas)** — a canvas the plan builder writes whole; its document carries `derivedFrom { planId, section?, builtAt }` and every structure command refuses it. Every other canvas is a free canvas.
- **`withDerivedWrite`** — the plan builder's door: inside it, a store write may add or remove cards and arrows on a canvas drawn from a plan.
- **stamp-only version** — a version that declares optional fields and rewrites nothing.
- **migration funnel** — `migrateDoc`; restamps and normalizes, never rejects.
- **blob store** — the `posters` object store; the app's one place for bytes.
- **project** — the outer shell.
- **history provider** — a surface with its own undo stacks; `history.undo` asks the active surface's.
- **undo mode** — a command's `none` / `boundary` / `internal` declaration.
- **seam** — an interface core owns with an empty default a plugin fills.
- **veil** — the loading screen over an opening canvas.
- **factory reset** — deletes every app database and `bcv:*` key, keeps secrets.
- **FIFO cap** — keep the newest N records.
