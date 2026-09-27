# 5. State, the controller and storage

## Purpose

This part is the app's memory. It answers three questions: *what is on screen right now* (the two stores), *who is allowed to move things between the screen and the disk* (the controller), and *where the bytes sleep when the app is closed* (storage, projects and the preference keys).

What we want: the user never loses work, the picture never freezes while something is saved or opened, Ctrl+Z always means "the last thing I did", and an agent driving the app through commands sees exactly the same doors a human does. Performance is the core requirement, so nothing on the save path may block the main thread and nothing may read media bytes it does not need.

How we get there. Two *zustand* stores (a store is a plain object with a `set` function and subscribers; React components subscribe to a slice of it) hold the truth: `appStore` for UI state that survives a canvas switch, `canvasStore` for the one canvas being edited. A *controller* (`src/state/controller.ts`) is the only code that talks to storage: it opens, saves, creates, duplicates, imports and deletes canvases, and it autosaves on a debounce keyed on a change counter called `rev`. Storage is a nine-method interface (`StorageAdapter`) with one IndexedDB implementation, so a disk or server backend could replace it without touching the app. Every saved canvas carries a `schemaVersion` and loads through one migration funnel that never rejects and never invents data. Projects are the outer shell: every canvas and document lives in exactly one, and a gate screen chooses the project before anything else shows. Undo is one snapshot per user action, taken at the command doorway, with a registry of *history providers* so that surfaces with their own history (the Studio timeline) answer the same Ctrl+Z.

## Words you need

| Term | Meaning |
| --- | --- |
| store | a zustand object holding state; `getState()` reads it, `set()` writes it, `subscribe()` watches it; a React component reads it through a *selector* (a function picking one value) and re-renders only when that value changes |
| `appStore` / `useApp` | the UI store: which tab shows, which tool, panels, toasts, the boot stage |
| `canvasStore` / `useCanvas` | the content store: the nodes, edges and viewport of the open canvas plus its undo stacks |
| controller | `src/state/controller.ts` — the functions that move canvases between the stores and storage |
| `rev` | a counter in `canvasStore` that bumps on every change worth saving; the controller autosaves when it moves |
| snapshot (`Snap`) | a deep copy of `{ nodes, edges }` pushed on the `past` stack before a user action, so Undo can restore it |
| background patch | a store write that is not a user decision (a poster arriving, a status flip, a layout nudge); it bumps `rev` but never snapshots |
| autosave | the controller's timer: 1.5 s of quiet after a content change, 8 s after a viewport-only move, then one write |
| `StorageAdapter` | the nine-method interface storage sits behind; `IdbStorage` is its IndexedDB implementation |
| IndexedDB | the browser's built-in database; the app opens several *databases*, each with named *object stores* (tables keyed by a string) |
| `idb` | the small library the app uses to talk to IndexedDB with promises |
| `CanvasDoc` | the saved shape of one canvas: `schemaVersion`, `id`, `name`, `viewport`, `nodes`, `edges`, `updatedAt`, `projectId` |
| `CanvasMeta` | the light listing shape for the tab strip: `id`, `name`, `updatedAt`, `projectId` |
| `WorkspaceIndex` | `{ order, activeId }` — the tab order of every canvas of every project and the last opened one |
| `SCHEMA_VERSION` | the number stamped on every saved canvas; a shape change bumps it |
| stamp-only version | a version bump that declares new optional fields but rewrites nothing; old documents simply lack the fields |
| migration funnel | `migrateDoc`: every loaded document passes through it, whatever its version |
| blob store | the `posters` object store of `broll-canvas`, used as the app's one place for bytes (posters, generated images and clips, library media, prompt images, freeze frames, screenshots) under key prefixes |
| project | the outer shell; every canvas, document and Studio sequence belongs to one; the gate screen picks it |
| the gate | `ProjectGate`, the first screen: open a project or create one |
| adoption | stamping a canvas that has no `projectId` with the oldest project's id |
| history provider | a surface that keeps its own `past` / `future` and says which tab it owns; `history.undo` asks the provider of the focused tab |
| undo mode | a command's declared relation to snapshots: `none`, `boundary` (the bus snapshots) or `internal` (the handler snapshots) |
| seam | `libraryAccess()`: an interface core owns with an empty default that the Library plugin fills, so core never imports the plugin |
| veil | `CanvasVeil`, the loading screen over the canvas while a canvas opens |
| splash | the boot overlay; `index.html` paints a static one, `BootSplash` continues it with the same classes |
| factory reset | `settings.factoryReset`: deletes every app database and every `bcv:*` preference, keeps secrets |
| FIFO cap | a store that keeps only the newest N records and deletes the oldest when full |

## How it works

### The boot sequence

```text
index.html (static splash)
   └─ src/main.tsx            createRoot(...).render(<BrollCanvasApp/>)   (StrictMode)
        └─ BrollCanvasApp     module evaluation: installLogBridge(), installZoomGuard(), armPosterRepair(),
                              import "./state/historyWiring" (the durable history service)
             └─ useEffect (guarded by a `booted` ref — StrictMode runs effects twice)
                  setStorage(storage?)        registerCoreCommands()        registerCorePlugins(pluginHost)
                  remove the static splash → <BootSplash/> takes over (same classes)
                  step "settings"           loadSettingsAndApply         values in memory before any job
                  step "theme"              applyStoredTheme             the remembered token map
                  step "installed plugins"  discoverInstalledPlugins     <appData>/plugins, behind consent
                  step "plugins"            activatePlugins              tabs, panels, commands, node types
                  step "app"                initApp                      (below)
                  step "agent bridge"       startAgentBridge             the MCP gateway's webview half
                  step "worker bridge"      startWorkerBridge            the OS-worker client
                  setReady(true)
```

Each step runs inside `step(name, fn)`, which sets `useApp.bootStage` (the splash bar and label read it) and catches any error: a Terminal error line, a toast, and the chain continues with defaults. The app can therefore always reach the gate, even with a blocked settings store or a plugin that throws.

`initApp` (in the controller) is the "app" step:

1. `settingsService.load()` — the store is read once.
2. `armUiScale()` — the interface scale (`kernel.uiScale`) is applied before anything is drawn, and followed on `settings.changed`.
3. A warning line if secrets are stored unencrypted (no OS keychain in this build).
4. `useProjects.getState().init()` — the projects database, plus the one-time adoption described under *Projects*.
5. `Promise.allSettled` over three slice inits: the Library (through the seam — an empty no-op store while the plugin is off), Documents, Prompts. A rejected init is logged and stays retryable; the others boot.
6. `setReady(true)`. Boot reads zero media bytes; clip URLs resolve lazily through the kernel URL cache.

Then `BrollCanvasApp` renders one of two trees. With no project open: the gate, the Terminal drawer (`shell-bottom`), the shell bar, the command palette and the toasts. With a project open: the HUD, the top bar, the canvas tab strip, the canvas stage (left dock, `FlowCanvas`, the veil, the rename bar, the dock bar, the status bar, the `canvas-bottom` strip), the `canvas-right` panels, the plugin tabs, the overlays, the fullscreen viewer, the Terminal drawer and the shell bar; plus the cheatsheet, palette, toasts, context menu and dialog host. The canvas is hidden with `display: none` on other tabs, not unmounted.

### `appStore` field by field

`src/state/appStore.ts`, `useApp = create<AppState>(...)`. Every setter is a one-line `set`.

| Field | Initial | What it means |
| --- | --- | --- |
| `ready` | `false` | boot finished; the shell renders |
| `bootStage` | `null` | `{ label, index, total }` of the running boot step, for the splash |
| `canvases` | `[]` | the `CanvasMeta[]` of the active project, in tab order |
| `activeId` | `null` | the open canvas id (the tab strip's highlight) |
| `tool` | `"select"` | `select`, `hand` or `zoom` |
| `spaceHeld` | `false` | Space is down (hold-to-pan) |
| `interacting` | `false` | a drag or pan is in progress; setting it true clears `hover` |
| `view` | `"canvas"` | the showing tab, a tab id from the registry (a string, validated by `view.set`) |
| `hover` | `null` | `{ nodeId }` of the one card showing its inline hover video |
| `cheatsheetOpen` / `paletteOpen` | `false` | the shortcut cheatsheet; the Ctrl+K command palette |
| `focusPromptId` | `null` | a generator whose prompt box should grab focus |
| `ctxMenu` | `null` | `{ x, y, items }` of the open right-click menu; items carry `label`, `hint`, `danger`, `run`, `children` |
| `pendingFocus` | `null` | `{ key: "id" \| "lineId" \| "markId", value }` — after a canvas switch, centre on the node carrying this stamp |
| `pendingRunReveal` | `null` | a run id `run.show` stamps; the Processes tab consumes and clears it |
| `promptAppend` | `null` | `{ ids }` — the target of the batch "Append to prompts…" modal |
| `inspectorW` | from `bcv:inspectorW` | a JSON map of manual sizes by key: `inspector-v2` (the Inspector), `lib-editor` (the Library preview), `terminal-h` (the Terminal drawer height) |
| `inspectorOpen` | from `bcv:inspectorOpen` (default true) | the Inspector panel is open |
| `canvasOpening` | `null` | the name of the canvas being opened; the veil shows while set |
| `debugHud` | from `bcv:debugHud` | the performance overlay (F8) |
| `inspectorTab` | `"details"` | the Inspector subpanel tab (`edit` \| `details`) |
| `adjustTab` | `null` | the chosen grading tab |
| `inspectorSub` | `true` | the Details block under the preview is expanded |
| `adjustOpen` | `false` | the Adjust aside is open |
| `fullscreen` | `null` | what the fullscreen viewer shows: `{ nodeId }` for a card, or `{ kind, src, name?, loop?, onEnded?, onError? }` for a raw source |
| `libOpen` | `{ canvas: derived, docs: true }` | the Library panel per host; `canvas` is DERIVED from `sidebarPanel === "library"` |
| `sidebarPanel` | from `bcv:sidebarPanel` (default `navigator`; `""` = collapsed) | the open left-dock panel id, or `null` |
| `sidebarLast` | the same | the panel to restore when the dock expands |
| `sidebarW` | from `bcv:sidebarW` (default 280) | the dock width, clamped to `[220, 60 % of the window]` |
| `renamingNode` | `null` | the node under F2 inline rename |
| `queuePending` | `0` | probes running + waiting; fed by the hub event `work.pendingChanged`, clamped at 0 |
| `toasts` | `[]` | at most four; a toast dismisses itself after 2.6 s, or 6 s when it carries its ONE action button |

The persisted fields write `localStorage` inside `try/catch`: a private window simply forgets them. `setLibOpen("canvas", open)` drives the dock (opening the Library opens the panel; closing collapses the dock only when it was showing the Library), so one state carries two names without ever disagreeing.

### `canvasStore` field by field

`src/state/canvasStore.ts`. `createCanvasStore()` is a factory over a vanilla zustand store; the app keeps one instance, `canvasStore`, and wraps it in the `useCanvas(selector)` hook. Tests build their own isolated instances, and an instance with `id === null` (a factory store) emits nothing on the hub.

| Field | What it holds |
| --- | --- |
| `id` | the canvas id; `null` = no canvas (the autosave gate is closed) |
| `name` | the canvas name |
| `projectId` | the owning project |
| `nodes` / `edges` | the React Flow arrays — the content |
| `viewport` | `{ x, y, zoom }` |
| `past` / `future` | the undo stacks of `Snap`s; `past` is capped at `HISTORY_LIMIT = 50` |
| `rev` | the change counter; every persisted-worthy write bumps it |

The actions, grouped by what they do to `rev` and to history:

| Action | Snapshot? | `rev`? | Notes |
| --- | --- | --- | --- |
| `onNodesChange` / `onEdgesChange` | no | yes | React Flow's per-pointer-move stream (positions, selection) |
| `onConnect` | yes | yes | `buildEdgeForConnection` decides the edge; `capacityConflicts` refuses a duplicate; `onEdgeCreated` listeners run in a microtask; `canvas.edgeCreated` on the hub |
| `setViewport` | no | **no** | a pan or zoom is not a content change — no `canvas.changed`, no save burst |
| `mutate(fn, { snapshot })` | default yes | yes | the generic graph edit; `{ snapshot: false }` is the background form (34 call sites) |
| `updateNodeData` | no | yes | patch one node's data — status, progress |
| `hydrateAsset` | no | yes | the probe result lands; emits `node.statusChanged` only on a real status change |
| `snapshot` | — | no | `noteSnapshot()` (the double-snapshot guard), `structuredClone` of `{ nodes, edges }` onto `past`, `future` cleared |
| `undo` / `redo` | — | yes | pop one stack, push the present on the other; `rev` moves so the result is autosaved |
| `rename` | no | yes | trims; an empty name keeps the old one |
| `addGenNode` | yes | yes | `resolveNodeTypeId` (an alias normalises), `defaultsFor` the manifest's defaults, `cascadeFrom` nudges 32 px until the spot is free, width 380 |
| `addTextNode` | yes | yes | selected on birth, everything else deselected |
| `addAssetPlaceholders` | yes (if any files) | yes | cards born `kind: "video"`, `status: "processing"`, 170 × 236, `dup` when the path already exists on the canvas |
| `commitPrompt` | yes (only if changed) | yes | an unchanged prompt takes no snapshot |
| `refreshEdges` | no | yes | shallow-remaps every edge so React Flow revalidates them |
| `deleteSelected` | yes (if anything is doomed) | yes | the edges touching a doomed node go too |
| `duplicateSelected` | yes | yes | clones offset by `DUPLICATE_OFFSET = 28`; only edges fully inside the selection travel |
| `selectAll` / `clearSelection` | no | no | selection through `onNodesChange` bumps `rev`; these two do not (a known, kept inconsistency — C6) |
| `loadDoc` | — | reset to 0 | replaces everything, clears both stacks |
| `serialize` | — | — | builds a `CanvasDoc` stamped `SCHEMA_VERSION` and `updatedAt: now` |
| `reset` | — | reset to 0 | back to the pristine store; `id: null` closes the autosave gate (C3) |

Three module-level subscriptions hang off the live instance: `perf.count("storeUpdates")` for the HUD; the throttled `canvas.changed` announcement (100 ms per canvas id, flushed the moment the id changes so a pending change of the old canvas lands before the next `canvas.opened`); and the throttled `studio.poolChanged` (the ids of the ready videos, announced only when the id set changes; an empty pool after a switch still announces).

### The controller

`src/state/controller.ts`. Components never call storage; they dispatch commands whose bodies call these functions.

**Autosave.** WHEN the open canvas is written is the save scheduler's job (`src/state/saveScheduler.ts`, pure, its clock / timers / idle slice / busy signal / write injected). One subscription feeds it for the whole app:

```text
canvasStore.subscribe((s, prev) => {
  if (s.id !== prev.id || s.rev < prev.rev) { saves.reset(); markLoaded(s); return; }  // a new document owes nothing
  if (!s.id) return;                                                                    // the gate: no canvas, no save
  if (s.rev > prev.rev) saves.contentChanged();                                        // content
  else if (!sameViewport(s.viewport, prev.viewport)) saves.viewportChanged();          // a view move
});
```

The scheduler's rules:

| Rule | Value |
| --- | --- |
| content is saved after the LAST change | `QUIET_MS` = 1500 |
| ... but never later than the FIRST unsaved change + | `MAX_WAIT_MS` = 10 000 |
| a view-only move is saved after the LAST move (a content save carries the view; navigating in short gestures never saves) | `VIEWPORT_MS` = 8000 |
| never mid-gesture: a due save waits for `useApp.interacting`, `isGestureActive()` and `useApp.canvasOpening` to end, then | `BUSY_RETRY_MS` = 250 |
| the write runs inside `requestIdleCallback` (it checks busy again) with a timeout of | `IDLE_TIMEOUT_MS` = 500 |

One save runs at a time; a change made during a save re-arms after it; a failed save is logged (tag `storage`) and retried `QUIET_MS` later. With nothing changed nothing is scheduled at all. `saveNow()` is the scheduler's FLUSH: it saves at once, busy or not, after any save in flight — a canvas switch / create / duplicate / import / delete, leaving the project, a rename, and `armSaveFlushes()` (armed by `initApp`): the page hiding (`visibilitychange` → hidden), `pagehide`, and the Tauri close handshake (`onAppCloseRequested` in `src/platform/platform.ts`; `src-tauri/src/closing.rs` holds the main window's close, emits `app://close-requested`, and destroys the window when the webview answers `app_close_ready` or after a 4 s grace).

The write (`writeCanvas`) flushes the patch queue, returns when `!s.id` or when the id, `rev` and `viewport` equal what was last saved (or loaded), otherwise serializes, stamps a missing `projectId` (the active project, else the oldest), writes with `getStorage().saveCanvas`, counts `perf.count("saves")` and the spans `canvas.serialize` / `canvas.save (idb)`, and emits `canvas.saved` only once the IndexedDB write has finished (a listener may rely on the bytes being there), with `dirtyNodes` / `removedNodes` from `contentDiff` against the content as last saved. The tab strip's `setCanvases` runs only when the saved name differs from the tab's; `workspace.list` reads `lastSavedAt(id)` for `updatedAt`.

**Life of one edit → autosave.** The user drags a card.

1. `FlowCanvas`'s drag-start handler calls `canvasStore.getState().snapshot()` — one undo step per drag — and sets `useApp.interacting`.
2. React Flow streams `onNodesChange` position changes with `dragging: true`; none bumps `rev` (a drag frame is not content), none snapshots.
3. The user lets go: `interacting` clears and `commitDrag()` makes the new position content — `rev` moves once and the scheduler arms for 1.5 s later.
4. 1.5 s of quiet, in an idle slice: `writeCanvas()` writes the whole `CanvasDoc` as one record and emits `canvas.saved` naming the moved card.
5. A pan alone changes only `viewport`: the save lands 8 s after the last move (never while the pan runs) and the Terminal sees one line, not a burst.

**Opening a canvas.** `openCanvas(id)` sets `canvasOpening` to the canvas name (the veil shows), runs `openCanvasInner`, and in a `finally` clears the veil two frames later (`afterFrames(2)`) and records `perf.span("canvas.open (wall)")`. Opening a populated canvas is one long main-thread task — reading the document, mounting every card, measuring them for the arrows — and the veil is the loading screen instead of a frozen picture.

`openCanvasInner`: `storage.loadCanvas(id)` → `migrateDoc` (or an empty "Canvas 1" when nothing is stored) → adopt a missing `projectId` → `loadDoc` (timed as `canvas.loadDoc`) → `lastSavedRev = 0` and `lastSavedViewport = the loaded viewport` (a viewport-only save is owed only after a real move; without this every open would re-save) → `getRf()?.setViewport` restores where the user left off → the index's `activeId` is written → `refreshTabList` → `canvas.opened` on the hub.

**Life of a tab switch.** `switchToCanvas(id)`: return if already active; `await saveNow()` (the pending timer is cancelled too, so the old canvas can never be saved after the store was swapped); `await openCanvas(id)`. Undo history does not carry across: `loadDoc` clears both stacks (C4). `jumpToCanvas(n)` (Ctrl+1…9) and `cycleCanvas(±1)` (Ctrl+Tab) pick from `useApp.canvases` and call the same function.

**Creating, duplicating, importing.** `createCanvas` saves first, writes an empty `Canvas N` stamped with the project, appends it to the index and opens it. `duplicateActiveCanvas` copies the serialized document under a new id named `<name> copy`, seats it right after the original, opens it (posters are shared by key, never copied — C13). `importCanvasDoc(doc)` gives an imported document a NEW id (never overwrite the canvas it was exported from), the active project, a fresh `updatedAt`, runs `migrateDoc`, seats it after the open canvas and opens it. The JSON file itself is `src/canvas/canvasJson.ts`: `packCanvasJson` wraps a `CanvasDoc` as `{ format: "bcv-canvas", version: 1, exportedAt, app, canvas }`, `parseCanvasJson` shape-checks it and refuses a document saved by a newer schema. The bytes of blob-backed cards are not in the file; on the same machine they play, elsewhere the cards show with their bytes missing.

**Life of "delete this canvas".** The tab's right-click menu offers two rows, both `workspace.deleteCanvas` with a REQUIRED `mode` (a bare Enter in the palette must never purge).

1. The siblings are ordered exactly like the tab strip: index order first, then canvases the index does not know — and only the active project's (the index is global across projects; nodes must never merge into, and the app must never open, another project's canvas).
2. `safe` with a sibling: the left neighbour (else the first) is loaded from storage; the doomed canvas's nodes are appended 140 px right of the neighbour's right-most node, its edges too; the neighbour is saved; the Library's canvas root is re-filed onto it (`retargetCanvasRoot`) even when the doomed canvas was empty. `safe` on a single-canvas project is refused at the command layer (`SINGLE_CANVAS`).
3. `purge` (or `safe` with no sibling): `purgeCanvasRoot` forgets the Library items that lived only on this canvas.
4. `storage.deleteCanvas`; the index loses the id; if the project has no canvas left a fresh "Canvas 1" stamped with the project is created; the previous neighbour opens. The command emits `canvas.changed { reason: "safe-delete" }` for the neighbour that received nodes. Nothing here is undoable, and no poster is deleted.

`renameActiveCanvas` renames and saves at once (not undoable — a name is not part of a `Snap`). `enterProject` picks the project's last active canvas (else the first in index order, else creates one), drops a document selection that belongs to another project, sets the view to the canvas tab, opens the canvas, then initialises the Library and prunes its virtual canvas roots to the project's live canvases. `leaveProject` saves, `reset()`s the canvas store (the gate must not sit over a live, autosaving canvas — C3) and closes the project. `refreshTabs` re-reads the metas for code that creates canvases behind the UI's back (the Documents builder).

**Ingest, at a high level.** `ingestFiles(files, origin)` filters non-media (a toast counts the ignored), emits `ingest.dropped`, calls `addAssetPlaceholders` (one snapshot, cards appear at once), announces `workPending(+n)` and calls `enqueueProbe`. Each card becomes a kernel run of kind `ingest.probe` (visible in Processes, not cancellable, stamped with `projectId`) queued in an `IngestQueue(2)` — at most two decoders at once. The job is cache-first: `identify` (size + mtime; a session blob never caches) → `probeCache.lookup` → a hit whose shared poster still exists hydrates the card without a decoder → otherwise probe, store the poster under a content key (`poster:h:<hash>`, shared by every node of the same file; two nodes of one file dropped together share ONE in-flight decode), remember the result → `hydrateAsset(ready)`; on error `hydrateAsset(error)`; `finally workPending(-1)`. `probeDeps` / `configureProbe` let tests swap the decoder and the `stat`. The media side of this — posters, handles, the URL cache — is [chapter 9](09-the-media-pipeline.md).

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
 ├─ "canvasMeta" key = canvas id     value = CanvasMeta { id, name, updatedAt, projectId?, nodeCount }
 ├─ "meta"       key = "index"       value = WorkspaceIndex { order, activeId }
 └─ "posters"    key = blob key      value = PosterRecord { buf: ArrayBuffer, type }
```

`canvasMeta` is the list row of each document. `saveCanvas` and `deleteCanvas` write `canvases` and `canvasMeta` in ONE readwrite transaction, so the list can never disagree with what is stored. `listCanvases` reads `canvasMeta` only: it compares `count()` of both stores (no values read) and, only when they differ, rebuilds the missing metas from their documents and drops orphan metas (a self-heal). The version 1 → 2 upgrade creates `canvasMeta` and backfills it with ONE cursor pass over `canvases` inside the upgrade transaction. The key-only reads (`listKeys` with an `IDBKeyRange` over the prefix, `hasKeys` with `getKey`, `listPosterKeys` with `getAllKeys`) never read a value; `getMany` reads several records in one readonly transaction and counts `posterReads` per record, as `getPoster` does.

One connection per adapter, memoized in `db()`; `blocking` (another tab wants a newer version) closes it; `close()` exists so a factory reset can delete the database without being "blocked"; the adapter registers that closer with the database list. `PosterRecord` stores an `ArrayBuffer` plus the MIME type rather than a `Blob` so the record survives structured clone everywhere, including the Node test runner. `setStorage(adapter)` installs an alternate backend (the `storage` prop of `BrollCanvasApp`); `getStorage()` lazily builds `IdbStorage` when nothing was set.

The `posters` store is the app's generic blob store. Keys carry a prefix that says who owns them: `poster:<nodeId>` (a session blob's poster), `poster:h:<hash>` (a dropped file's content-keyed poster), `genimg:` / `genvid:` / `poster:genvid:` (generated results and their posters), `libposter:` / `libmedia:` (the Library's copies), `promptimg:` (prompt example images), `studio:freeze:` (freeze frames), `shot:` (screenshots). A plugin gets a namespaced handle through `ctx.storageBlobs(prefix)` and cannot write outside its prefix. `deletePoster` has one caller (the plugin host's blob handle); nothing garbage-collects posters — they are shared across duplicates, the Library, prompts and the Studio, so any future GC must ref-count first (C13).

**Migrations.** `src/storage/migrations.ts`, `migrateDoc(doc)`, runs on every loaded or imported document:

1. The generator type rename — the ONE rewriting migration. A document that does not POSITIVELY declare `schemaVersion >= 6` (the gate is inverted on purpose: a missing, string or old version all qualify) gets `imageGen` → `flow.imageGen` and `videoGen` → `flow.videoGen` on its generator nodes; result cards keep their types; every other field is untouched. It runs BEFORE the stamp below, gated on the ORIGINAL version, because the stamp would otherwise hide the gate and freeze the old ids in permanently.
2. The stamp: any version that differs from `SCHEMA_VERSION` — older or newer — is restamped and loads best-effort. The funnel never rejects.
3. The unconditional normalizations: generator widths (`widenGens`); `zIndex` stripped to 0 (piles order by array position; a React Flow quirk makes edges inherit a node's `zIndex` and vanish); a result card found `queued` or `generating` becomes `failed` with the kernel's `INTERRUPTED_ERROR` sentinel (the job died with the app; the run status derives `interrupted` from the text); result cards without a `seq` get one by array order; every edge gets `type: "flow"`, a target handle decided by its target's MANIFEST (`repairTargetHandle`: a declared or absent handle stays; an undeclared `in` becomes `ref` only on a type that declares `ref` and no `in` — the legacy video generator; any other undeclared handle goes back to `in` on a type that declares `in`; a target type that is not registered is left alone), the default `data` (`kind: "link"`, `deletable`, `tone`), and a normalized `slot` (`frameFirst` → `first`, `frameLast` → `last`, `ref` → absent).

`SCHEMA_VERSION` is `10`. What each number declares, all stamp-only except 6 and 10: 1 the first shape · 2 the interrupted-card rule and the `seq` fill · 3 `GenStatus` gains `cancelled` · 4 the edge `slot` normalization · 5 provenance (`runId` on result cards, `aspect` / `mode` on video cards) · 6 the generator rename (rewriting) · 7 the Inspector fields (`name`, `trim`, `speed`, `mediaDurationSec`) · 8 the colour grade (`adjust`) · 9 the provider media ref (`provider { id, mediaId, projectId?, tileId? }`) · 10 the edge repair (a target handle names a port the target declares; it runs on every load, so a canvas the older blanket `in` → `ref` rule damaged heals on its next open). A stamp-only version never invents a value: absent means the default (whole clip, 1×, identity grade, a derived name, "the provider does not know this media"). `tests/migrations.test.ts` pins every one of these.

### Projects

`src/projects/projectsStore.ts`, `useProjects`, over its own database `broll-projects` (one store `projects`, `keyPath: "id"`). A `Project` is `{ id, name, category, createdAt, lastOpenedAt }`. Nine categories exist; only `Ai UGC` is enabled (`ENABLED_CATEGORIES`), the others are visible on the gate but locked, and `createProject` refuses them.

`init()` reads every project. When none exists but canvases or documents do, it creates "My project" and stamps every unstamped canvas with it — nothing anyone made is ever lost. `oldestProjectId` is the adoption target everywhere else (the controller, the Documents store). `openProject` sets `activeId` and `lastOpenedAt`; `closeProject` clears `activeId`; `deleteProject` cascades: the project's canvases and their index entries, its documents (through `openDocsDb`, the ONE opener — an `openDB` without the upgrade callback would create an empty database and brick the Documents store), its Studio sequences (a dynamic import, the same pattern), then the record. `project.delete` refuses the open project (`PROJECT_OPEN`).

The gate (`ProjectGate.tsx`) lists projects by last opened, opens one with `project.enter` (which runs `leaveProject` first when another is open, then `openProject`, then `enterProject`), creates one with `project.create` followed by `project.enter`, and deletes one with an armed button (a second click within 2.6 s). The shortcuts are off while no project is open.

What is scoped how:

| Per project | Global |
| --- | --- |
| canvases (`projectId` on the document) and the tab strip | the Library (items, roots) |
| documents | prompts |
| Studio sequences (`projectId` on the record) | settings and secrets |
| the persisted run history and action log (filtered by `projectId` on read) and the `runKeys` duplicate index | installed-plugin state, recipes, the probe cache |
| | every `bcv:*` preference |

### Everything the app saves, and where

IndexedDB, all inside the WebView profile of the app's origin (uninstalling or clearing WebView2 data deletes them; the app never writes canvases to the Documents folder):

| Database | Version | Object stores | Owner |
| --- | --- | --- | --- |
| `broll-canvas` | 2 | `canvases` (id → `CanvasDoc`), `canvasMeta` (id → `CanvasMeta`), `meta` (`"index"` → `WorkspaceIndex`), `posters` (blob key → `{ buf, type }`) | `IdbStorage` |
| `broll-projects` | 1 | `projects` (keyPath `id`) | `projectsStore` |
| `broll-docs` | 1 | `docs` (keyPath `id`), `settings` (`"extras"` → the left/right extra-word menus) | `docsStore` |
| `broll-library` | 1 | `items`, `roots` (keyPath `id`) | the Library plugin |
| `broll-prompts` | 1 | `prompts` (keyPath `id`) | the Prompts plugin |
| `broll-gallery` | — | legacy; the Library's one-time migration deletes it; listed so a reset never leaves it behind | — |
| `broll-kernel` | 5 | `probeCache` (cache key → `{ meta, posterKey }`), `settings` (`<pluginId>.<key>` → value), `secrets` (fallback only, never with a keychain), `plugins` (id → `InstalledRecord`), `recipes` (id → `Recipe`), `runHistory` (`${ts16}:${runId}` → a finished run), `actionHistory` (`${ts16}:${entryId}` → an action entry), `runKeys` (`${projectId}:${runKey}` → `{ nodeId?, canvasId?, ts, count }`) | `kernelDb.ts` and its adapters |
| `broll-studio` | 2 | `sequences` (keyPath `id`; a `TimelineDoc` with `schemaVersion: 2`; a v1 record migrates on load and is written back once; transient documents tagged `origin.preview` or `sub` are never written) | the Studio plugin |
| `broll-<pluginId>…` | the plugin's | whatever the plugin declares through `ctx.databases.open(name, schema)`; the name must start with `broll-<pluginId>`; it joins the reset list | any plugin |

`broll-kernel` is versioned from day one: a new store means bumping `KERNEL_DB_VERSION` and adding it to `KERNEL_STORES`; `upgradeKernelDb` is idempotent (it creates only what is missing). `runHistory` and `actionHistory` are capped at `HISTORY_CAP = 2000` each, FIFO; their keys pad the timestamp to 16 digits so plain key order IS time order — "newest first" is a backwards cursor, the trim a forwards cursor, never a 2 000-record `getAll`. The history service (`createHistory`) subscribes to `run.finished` and to the action log, buffers action entries and flushes once per 500 ms, and pushes every write through one serialized promise chain with swallowed errors: dispatch never waits on IndexedDB, and history failing never breaks the app.

`localStorage` — per-machine preferences, every read wrapped in `try/catch` with a default; every key starts with `bcv:` so the reset can find them:

| Key | Holds | Written by |
| --- | --- | --- |
| `bcv:sidebarPanel` | the open left-dock panel id (`""` = collapsed; absent = Navigator) | `appStore` |
| `bcv:sidebarW` | the dock width | `appStore` |
| `bcv:inspectorOpen` | `"1"` / `"0"` | `appStore` |
| `bcv:inspectorW` | JSON `{ "inspector-v2": px, "lib-editor": px, "terminal-h": px }` | `appStore` |
| `bcv:debugHud` | `"1"` when the HUD is on | `appStore` |
| `bcv:keys` | JSON of keyboard rebinds by action id (renamed ids migrate on load) | `src/shortcuts/keymap.ts` |
| `bcv:terminal-open` | the Terminal drawer's open flag (default open) | `src/plugins/terminal/store.ts` |
| `bcv:engine-mode` | `"flow"` \| `"placeholder"` | `src/plugins/gen-kit/engine.ts` |
| `bcv:galleryMigrated` | `"1"` once the legacy gallery was folded into the Library | `src/plugins/library/libraryStore.ts` |
| `bcv:studio-layout` | JSON `{ presetId, root }` — the Studio dock tree (a preset id re-reads the preset's current tree) | `src/plugins/studio/layout/store.ts` |
| `bcv:studio-closed-sequences` | JSON list of sequence ids whose Studio tab is closed (closing a tab never deletes) | `src/plugins/studio/store.ts` |
| `bcv:canvas-timeline` | `"open"` / `"closed"` — the strip under the canvas (Ctrl+R) | `src/plugins/studio/canvasSequences.ts` |
| `bcv:tiles:library` | the Library grid's tile width | `src/media/SizeCtl.tsx` |

Outside the browser profile: secrets, in the Tauri build, live in the OS keychain (Windows Credential Manager, service `bcv/<pluginId>`) and never in an event, log or snapshot; installed plugins live under `<appData>/plugins/<id>/`; a generated clip handed to the Python worker is written once under `<appData>/python-models/`; exports (a canvas JSON, a Studio render, an SRT) go through save dialogs to wherever the user points.

Memory only, gone on reload: the Terminal ring, the in-memory action log ring (200 — its durable tail is `actionHistory`), the run registry's ring (its durable tail is `runHistory`), the URL cache, graded thumbnails, both undo stacks, the transient preview sequences and open compound documents of the Studio.

**Factory reset.** `settings.factoryReset { confirm: "RESET" }` (the Danger Zone asks twice with `confirmDialog`, then sends the word): every `bcv:*` key is removed; the action log is cleared and the run registry reset; the history service is flushed and then STOPPED for the session (its next debounced write would otherwise re-create `broll-kernel` as a ghost right after the delete); `settingsService.clearAll({ secrets: false })`; then, inside `withSecretsPreserved` (the browser build keeps its fallback secrets in the database being deleted — they are written back), `deleteAllDatabases()`: close every registered connection, delete every name in `APP_DATABASES` plus the plugin-registered ones, and report `deleted` / `blocked` / `failed` — a blocked delete is never mistaken for done. The UI reloads afterwards. Secrets have their own door, `settings.clearSecrets { confirm: "FORGET" }`.

### Undo

The rule: **one user action = one snapshot; background patches never snapshot** (I5). The command bus enforces it at the doorway. Every command declares an undo mode: `none` never snapshots (queries, status patches, everything not undoable); `boundary` means the bus calls `hooks.snapshot()` before the handler; `internal` means the handler's body snapshots itself. `canvasStore.snapshot()` calls `noteSnapshot()`, which counts snapshots inside the handler's synchronous window — the action log records `snapshotted`, and in dev a `boundary` command whose body also snapshots gets a warning. The guard covers only the synchronous window, so an async handler that snapshots after an `await` (a picker, a generation) is legitimate.

What never snapshots: `hydrateAsset`, `updateNodeData`, `mutate({ snapshot: false })`, `onNodesChange` / `onEdgesChange`, `setViewport`, `refreshEdges`, `rename`, selection-only changes, `loadDoc`. A drag snapshots once at drag start. A slider's live value lives in `useLiveEdit`, never in the store; the commit command snapshots once, so undo restores the pre-gesture value (I19). Arrow nudges within 600 ms share a step; `adjust.paste` takes one snapshot for any number of nodes; a recipe takes one snapshot per mutating step, because the steps ARE separate user actions.

**History providers.** `src/kernel/registry/history.ts` is a pure registry: a `HistoryProvider` has an `id`, the `views` (tab ids) it owns, and `canUndo` / `canRedo` / `undo` / `redo`. `configureHistoryFocus(fn)` injects "which view is focused" — the kernel never reads a store. `installBusHooks` (`src/commands/hooks.ts`) registers the canvas provider (`id: "canvas"`, `views: ["canvas"]`, over `canvasStore`'s stacks) and points the focus at `useApp.view`. The Studio's `armTimelineHistory` registers `"studio"` for the Studio tab over its per-document stacks. The commands `history.undo` / `history.redo` ask `focusedHistory()` and answer `{ applied, provider }`; the keymap's Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y, the agent's undo tool and the off-canvas router all go through them. `canvas.undo` / `canvas.redo` stay as the canvas's own doors.

**Life of Ctrl+Z on the canvas.**

1. The keymap dispatches `history.undo` with `source: "keyboard"` (unless an editable element has focus — a focused slider or checkbox is not "typing", so undo works after a drag).
2. `focusedHistory()` finds the provider owning `useApp.view` — `"canvas"`.
3. `canvasStore.undo()`: the last `Snap` leaves `past`, the present `{ nodes, edges }` is cloned onto `future`, the snapshot's nodes and edges become the present, `rev` bumps.
4. The bump schedules an autosave: an undone state is persisted like any edit.

```text
            past (max 50)              present         future
before:    [S0][S1][S2]                  P               []
undo  →    [S0][S1]                      S2              [P]
undo  →    [S0]                          S1              [P][S2]
redo  →    [S0][S1]                      S2              [P]
new edit → snapshot(): [S0][S1][S2']     P'              []     ← future thrown away
```

A `Snap` holds nodes and edges only; the name and the viewport are not undone. On the Studio tab the same key reaches `undoTimeline(activeId)`: the Studio's documents are immutable objects, its history keeps references (never clones), `applyEdit` pushes the previous document once per command (`HISTORY_LIMIT = 50`), and an undo persists the restored document to `broll-studio`.

## Decisions

### Boot

| Decision | Why | What we rejected |
| --- | --- | --- |
| The whole app is one mountable component, `BrollCanvasApp`, with an optional `storage` prop; `main.tsx` stays tiny. | Tests and a future host shell mount it with another `StorageAdapter` and nothing else changes. | A global bootstrap in `main.tsx`. |
| Every boot step runs contained: a failure logs an error line, toasts, and the chain continues with defaults. | A blocked settings store or a throwing plugin must never leave the app on the splash. | Failing loud and stopping the boot. |
| Settings load first, then the theme, installed plugins, plugins, the app, the agent bridge, the worker bridge — in that order. | Every plugin's values must be in memory before its first job; the agent tools must see a fully booted app. | Activating plugins before the settings; starting the bridge early. |
| `initApp` initialises every slice store once, before the gate; each init memoizes its promise. | Agents, bridges and project entry must never see an empty Library; a view mounting later just joins. | Lazy init when a tab first mounts. |
| Slice inits run under `Promise.allSettled`; a rejected init is logged, retryable, and the rest boots. | A store that fails to load must not brick the app. | `Promise.all`. |
| Boot reads zero media bytes; clip URLs resolve lazily. | A fast start; the URL cache is the one minter. | Warming clip URLs at boot. |
| `index.html` paints a static splash with the same classes as `BootSplash`, which takes over when React mounts. | Something shows before the bundle loads; the handoff is invisible. | A blank page until React mounts. |
| The boot effect is guarded by a `booted` ref. | React StrictMode runs effects twice in dev (C2). | Relying on every init being idempotent. |
| The interface scale is applied right after the settings load. | Nothing is drawn at the wrong size first. | Applying it when the Settings tab mounts. |
| The log bridge, the zoom guard and the poster repair install at module evaluation, once. | One installation whatever React does with renders. | Installing inside the effect. |

### The stores

| Decision | Why | What we rejected |
| --- | --- | --- |
| Two stores: `appStore` for UI state, `canvasStore` for the content of the open canvas. | Content is swapped on a tab switch; UI state survives it. | One store. |
| `canvasStore` is a vanilla store from a factory; the app wraps one instance in `useCanvas`. | Tests build isolated instances; a factory store (`id === null`) stays silent on the hub. | `create()` only. |
| `view` is a string tab id validated by `view.set`. | Tabs are plugin contributions; a literal union would need core to know every tab. | A union of literals. |
| `rev` bumps on every persisted-worthy write; `setViewport` does not bump it. | Autosave keys on `rev`; a pan must not cause save bursts or `canvas.changed` chatter. | Saving the viewport with every change. |
| `canvas.changed` is throttled per canvas id (100 ms) and flushed when the id changes. | Drags fire per pointer move (C9); a pending change of the old canvas must land before the next `canvas.opened`. | Cancelling the pending change; an emit per change. |
| `libOpen.canvas` is derived from `sidebarPanel`. | One state, two names; the Inspector's yield rule and the Escape shortcut keep reading what they read. | Two flags that could disagree. |
| The dock's panel and width, the Inspector's open flag and widths, the HUD flag persist in `localStorage` inside `try/catch`. | Preferences are per machine, not per project; a private window must not throw. | The settings store; failing on a blocked `localStorage`. |
| `queuePending` is fed by `work.pendingChanged` at module evaluation and clamped at 0. | Every test that ingests imports this store and has no kernel bootstrap; the counter never goes negative (C27). | Manual bumps from feature code. |
| Toasts keep at most four; a toast with an action lives 6 s instead of 2.6 s and carries ONE button. | The button must be reachable; no pile of toasts. | An unbounded list; several buttons. |
| `setInteracting(true)` clears the hover. | No hover video during a drag or pan (I9). | Leaving the hover slot alone. |
| Heavy components never subscribe to `s.nodes`; they select ids as a joined string or one card's `data`. | A drag replaces the array every frame. | Array selectors. |
| The React Flow instance is a module-level handle (`rfInstance`), cleared at the gate. | The controller restores the viewport without React; a stale instance must not answer (C3). | Threading the instance through props. |
| `hydrateAsset` emits `node.statusChanged` only on a real status change. | No duplicate events for a size-only patch. | Emitting on every patch. |
| `onConnect` refuses a duplicate `(source, target, kind, slot)` through `capacityConflicts`. | One connection per slot is the registry's rule. | Letting React Flow add duplicates. |

### Autosave and the controller

| Decision | Why | What we rejected |
| --- | --- | --- |
| Autosave is a 1.5 s debounce on `rev` and an 8 s timer for a viewport-only move. | Never lose an edit; never burst while the user moves around. | Saving immediately; a fixed interval. |
| No save while `id === null`; `leaveProject` calls `reset()`. | The gate must not sit over a live, autosaving canvas (C3). | Trusting the gate over a hidden canvas. |
| `canvas.saved` is emitted only once the IndexedDB write has finished. | A listener may rely on the bytes being there. | Emitting when the save is scheduled. |
| Every switch, create, duplicate, import and project leave calls `saveNow()` first, which also cancels the timer. | A fast tab switch must not lose the last edit; the old canvas can never be saved after the store was swapped. | Fire and forget. |
| `openCanvas` sets `lastSavedRev = 0` and remembers the loaded viewport as saved. | No re-save of every canvas on open; a viewport save is owed only after a real move. | Comparing `rev` alone. |
| A canvas open shows the veil until two frames past `loadDoc`. | A loading screen, never a frozen picture (the Blender rule). | A spinner in the tab; nothing. |
| Components never touch storage; the controller does, and commands call the controller. | One place knows the persistence order. | `getStorage()` in components. |
| The tab strip shows only the active project's canvases, in index order then stragglers. | The index is global; nothing crosses projects. | A per-project index (a migration of every index reader). |
| Safe delete chooses neighbours inside the active project and refuses on a single-canvas project. | A silent purge is data loss; a global index once let nodes merge into another project's canvas. | Documenting the degrade. |
| `workspace.deleteCanvas.mode` is required, with no default. | A destructive command must never run from a bare Enter in the palette. | A default of `safe`. |
| Deleting a canvas never deletes posters. | Posters are shared across duplicates, the Library, prompts and the Studio; a GC must ref-count first (C13). | Deleting posters with the canvas. |
| Deleting the last canvas of a project creates a fresh one stamped with the project. | A project always has a canvas; the empty-order fallback must not open a foreign one. | Opening whatever the index lists next. |
| Rename saves at once and is not undoable. | A name is not part of a `Snap`; the tab strip must show it now. | Snapshotting rename. |
| An imported JSON canvas gets a NEW id and lands right of the open one. | Never overwrite the canvas it was exported from. | Keeping the exported id. |
| The exported JSON carries no blob bytes. | The file stays small; the bytes live in this machine's store. | Embedding base64. |
| `importCanvasDoc` runs `migrateDoc`. | Any saved document loads through the one funnel. | Trusting the file's shape. |
| Each probe is a kernel run (`ingest.probe`) with a `projectId`, not cancellable; at most two decoders run at once. | Visible in Processes; decoders are expensive; history scopes per project. | Unbounded parallel probes. |
| The probe is cache-first; session blobs never cache; two nodes of one file share one decode; posters are content-keyed. | A re-drop of 500 files is near-instant; a blob URL can never hit again; bytes are written once. | Probing every drop. |
| A probe-cache hit counts only while its shared poster still exists. | A partial reset can wipe posters but not the cache. | Trusting the cache blindly. |
| The Library is reached through the `libraryAccess()` seam. | Core must not import the plugin; an empty default keeps hooks callable while the plugin is off. | A direct import. |
| The documents and Studio cascades use dynamic imports and the docs store's own opener. | Import cycles; an `openDB` without the upgrade callback creates an EMPTY database that bricks the Documents store. | Catching the error and recreating the database. |

### Storage and migrations

| Decision | Why | What we rejected |
| --- | --- | --- |
| Storage is a nine-method interface with one IndexedDB implementation. | A disk or server backend swaps in without touching the app. | `idb` calls scattered through the app. |
| One memoized connection per adapter; `blocking` closes it; a closer is registered for the reset. | A 500-file drop must not open 500 connections; a reset must not be "blocked" by an open handle. | A connection per call. |
| A `canvasMeta` store holds each document's list row (`id`, `name`, `updatedAt`, `projectId?`, `nodeCount`), written in the same transaction as the document; `listCanvases` reads it only, with a `count()`-based self-heal. | Opening the app, switching tabs and entering a project listed canvases by deserializing every whole document; the list row is a few bytes. | Deriving the list from `getAll("canvases")`; a separate write after the document (two transactions can disagree after a crash). |
| The blob store answers key-only and batched reads (`listKeys`, `hasKeys`, `listPosterKeys`, `getMany`) as OPTIONAL adapter methods. | A thumb index, a poster sweep and a batch of card pictures need keys or one transaction, never N full reads; an alternate backend stays valid without them. | Making them required; a `get` per key to test presence. |
| Posters are `{ buf: ArrayBuffer, type }` records, not `Blob`s. | Structured clone works everywhere, including the Node test runner. | `Blob` values. |
| The `posters` store is the one blob store, keyed by prefix; plugins get `storageBlobs(prefix)`. | One store, one URL cache; a plugin cannot touch another's keys. | A database per plugin for bytes. |
| Every `CanvasDoc` carries `schemaVersion`; a mismatch — older or newer — restamps and normalizes, never rejects. | Old data loads; even a document from a newer app loads best-effort (I7, C21). | Refusing unknown versions. |
| A migration never invents fields; most versions are stamp-only. | Absent means the default; a migration must not write a grade or a name the user never set. | Filling defaults on load. |
| The generator rename is the one rewriting migration, gated on the ORIGINAL version with an inverted gate, run before the stamp. | A document that does not positively declare v6+ would otherwise be stamped and freeze the old ids forever (a one-way trapdoor). | Gating on `=== 5`; running it after the stamp. |
| The old generator ids stay registry aliases for one release cycle; the zod enums accept both. | Saved recipes and fixtures replay; a half-migrated surface cannot crash. | Removing the aliases at the next version. |
| An edge's target handle is decided on every load by the target type's MANIFEST (`repairTargetHandle`), unconditionally and idempotently; an unregistered target type keeps its handle. | A blanket "non-result `in` → `ref`" rule meant for the legacy video generator also moved the Audio card's, the transcriber's and the sequence card's edges onto a port that does not exist; running every load heals those saves, including ones whose plugin was off at the last open. | A whitelist of plugin type ids in core (I15); a one-shot rewrite gated on the version (it would freeze the damage in for a canvas opened while its plugin was off). |
| Interrupted result cards load as `failed` with the kernel's sentinel text. | A job that died with the app must not spin forever; the run status derives `interrupted` from the sentinel. | A different text for queued cards. |
| `zIndex` is stripped; piles order by array position. | A React Flow quirk makes edges inherit a node's `zIndex` and vanish (C8). | Keeping `zIndex`. |
| A malformed stored grade reads as identity; the bytes stay until the next write. | The renderer must never see half a shape; a migration must not "repair". | Throwing; rewriting on load. |
| A shape change bumps `SCHEMA_VERSION` with a migration and a test in the same commit; user data is never deleted. | I7. | Silent shape changes. |
| Every `openDB` literal under `src/` must be in `APP_DATABASES`; every memoized opener registers a closer (a drift test enforces it). | The reset must wipe exactly everything; a blocked delete is reported, never mistaken for done. | Hand-typed reset arrays. |
| `broll-kernel` is versioned from day one with an idempotent upgrade. | Stores can only be added on a version bump. | A database per kernel service. |
| History writes ride one serialized promise chain with swallowed errors; the action log flushes on a 500 ms debounce; 2 000 records FIFO per store; keys are `${ts16}:${id}`. | Dispatch never waits on IndexedDB; history failing never breaks the app; key order is time order so tails are cursors. | Per-entry writes; a `getAll` to find the oldest. |
| The kernel opens no database in its services; persistence and the secret store are injected. | Node tests use memory adapters (C22); the kernel never reads a store. | Direct opens inside the services. |
| Secrets live in the OS keychain inside Tauri and in the `secrets` store only as a warned fallback. | A key must never sit in plain IndexedDB when a keychain exists; the browser demo must still work honestly. | Refusing secrets in the browser. |

### Projects

| Decision | Why | What we rejected |
| --- | --- | --- |
| Every canvas and document lives in exactly one project; projects have their own database. | The outer shell, like documents in an image editor. | A flat workspace. |
| Unstamped data is adopted by the oldest project; a first run with data but no projects creates "My project". | Nothing anyone made is lost. | Dropping orphans. |
| Only `Ai UGC` is enabled; the other categories are visible but locked. | The lanes open later; the shape is ready. | Hiding the locked lanes. |
| `project.delete` cascades canvases, index entries, documents and Studio sequences, and refuses the open project. | Orphan rows are a leak (I10); deleting under one's own feet is a trap. | Leaving orphans; deleting the open project. |
| The gate's delete button needs a second click within 2.6 s. | One click must never delete a whole project. | A single click. |
| The Library, prompts, settings, secrets, plugin state, recipes and preferences are global; canvases, documents, sequences and the run / action history are per project. | A library is a reusable pool of assets; the rest is one project's work. | Scoping everything per project. |
| `project.enter` runs `leaveProject` first when another project is open. | The open canvas autosaves and the store resets before the switch. | Switching over a live canvas. |

### Undo

| Decision | Why | What we rejected |
| --- | --- | --- |
| One user action = one snapshot; background patches never snapshot (I5). | Ctrl+Z means "the last thing I did". | Snapshots on hydration and status flips. |
| Commands declare an undo mode; `internal` bodies snapshot themselves, `boundary` lets the bus snapshot, and the dev guard warns on a double. | One doorway rule, visible in the action log's `snapshotted` flag. | Snapshots by convention. |
| The double-snapshot guard covers only the handler's synchronous window. | Async handlers snapshot after an `await` legitimately; a Set of active ids would false-positive across overlapping commands. | Tracking async handlers. |
| A drag snapshots at drag start; per-move changes bump `rev` only. | One undo step per drag, not sixty. | A snapshot per move. |
| Live slider values live in `useLiveEdit`, never in the store; the commit snapshots once (I19). | Undo restores the pre-gesture value; fifty moves make zero entries. | Live store patches plus a gesture-start snapshot. |
| A `Snap` holds nodes and edges only. | A pan or a rename is not an edit of the graph. | Including the viewport and the name. |
| Undo and redo bump `rev`. | An undone state is persisted like any edit. | Leaving it unsaved until the next edit. |
| Snapshots are `structuredClone`d and capped at 50. | Memory stays bounded; React Flow data is plain JSON. | Keeping references. |
| `loadDoc` wipes history (C4). | A snapshot of another canvas must never be applied. | A per-canvas history cache. |
| Ctrl+Z goes through `history.undo` and the undo-provider registry; the canvas is one provider, the Studio another; the focused view is injected. | A plugin document needs a way in; the kernel never reads a store. | A key wired straight to `canvas.undo`; the timeline listening for Ctrl+Z on its own. |
| The Studio keeps immutable documents, so its history holds references and takes one step per command. | Undo is free; a drag never calls an op until release. | Cloning documents. |
| A recipe takes N snapshots, one per mutating step. | The steps are separate user actions; one honest undo per mutation matches the action log. | One snapshot per recipe. |
| Rename, selection-only changes and `selectAll` do not snapshot; selection through `onNodesChange` bumps `rev` while `selectAll` does not (C6). | Known and kept on purpose; changing it is a behaviour change. | "Fixing" them. |
| Arrow nudges within 600 ms share one undo step. | Holding an arrow is one gesture. | A snapshot per press. |
| `adjust.paste` takes one snapshot for any number of nodes. | One action, one step, whatever the selection size. | A snapshot per node. |
| A seeded re-run takes two undo steps (the cards, then the generator). | It mirrors the manual add-then-run flow; merging would make the generator un-undoable. | Suppressing the generator's snapshot. |

### Preferences and reset

| Decision | Why | What we rejected |
| --- | --- | --- |
| Preferences are `bcv:*` `localStorage` keys, each read in `try/catch` with a default. | Per machine; a private window forgets them without throwing. | The settings store. |
| The Studio layout is a per-user preference, never in a project or `broll-studio`. | A workspace habit, like the dock width; a project must look the same on any layout. | A project setting; a kernel setting. |
| The factory reset is a command behind the word `RESET`, asked twice; it never touches secrets, which have their own `FORGET` door. | A reset that also forgot API keys would be a trap. | An inline `onClick`; one confirm for everything. |
| The reset flushes and STOPS the history writer, closes every connection, then deletes, and reports `blocked`. | A debounced write would re-create the kernel database as a ghost; a blocked delete over intact data must not report success. | Deleting with open handles. |
| Fallback secrets are written back after the reset. | The browser build keeps them in the database being deleted. | Losing them. |
| `bcv:keys` rebinds migrate when action ids are renamed. | A rebind must survive a rename. | Aliasing two names forever. |
| A closed Studio tab is remembered in `bcv:studio-closed-sequences`; closing never deletes. | Deleting a sequence emptied its canvas card. | Deleting on close. |

## Rules that must hold

- **I5** — one user action = one snapshot at the doorway; background hydration and status patches never snapshot. `tests/canvasHistory.test.ts`, `tests/history.test.ts`.
- **I6** — persisted-worthy canvas changes bump `rev`; the save is debounced; no save before a canvas is open (the `s.id` gate). A viewport move does not bump `rev`.
- **I7 / C21** — existing IndexedDB data loads; every `CanvasDoc` shape change bumps `SCHEMA_VERSION` with a migration and a test in the same commit; a version mismatch restamps and normalizes, never rejects; a migration never invents fields.
- **I10** — canvases, documents and sequences are per project; the Library and prompts are global; the `deleteProject` cascade stays intact (`tests/projects.test.ts`).
- **I11 / C24** — storage holds bytes once; nothing here copies media; posters are referenced by key.
- **I12** — every user-initiated mutation dispatches; the exempt direct writes are `hydrateAsset`, status `updateNodeData`, `mutate({ snapshot: false })`, `onNodesChange` / `setViewport` per pointer move, selection-only writes and pure UI setters.
- **I19** — one drag = one snapshot; live values never enter the store.
- **C2** — boot registrations are idempotent or ref-guarded.
- **C3** — `canvasOpen` is `activeId !== null && canvasStore.id !== null`; `leaveProject` resets the store; `getRf()` is always optional-chained.
- **C4** — `loadDoc` wipes undo; commands never assume history across a switch.
- **C5 / C6** — never snapshot hydration; the known inconsistencies (rename not undoable, `selectAll` not bumping `rev`) stay unless asked.
- **C9** — `onNodesChange` fires per pointer move; hub subscribers throttle.
- **C13** — posters are shared; deleting a canvas never deletes posters.
- **C22** — vitest is Node: `fake-indexeddb/auto`, the `createCanvasStore()` factory, guarded `localStorage`.
- **C27** — `queuePending` never goes below 0.
- Every `openDB` literal under `src/` is in `APP_DATABASES`; every memoized opener registers a closer (`tests/mediaPlane.test.ts`).
- A plugin database name starts with `broll-<pluginId>`.
- The kernel never imports a store; app code injects hooks (`installBusHooks`) and persistence.

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src/main.tsx](../../src/main.tsx) | the entry point: renders `BrollCanvasApp` in StrictMode |
| [src/BrollCanvasApp.tsx](../../src/BrollCanvasApp.tsx) | the one mountable component, the boot chain, the gate branch and the shell tree |
| [src/BootSplash.tsx](../../src/BootSplash.tsx) | `BOOT_STEPS`, `bootLabel`, the splash driven by `bootStage` |
| [src/state/appStore.ts](../../src/state/appStore.ts) | `useApp`: UI state, the persisted preferences, toasts, the `work.pendingChanged` adapter |
| [src/state/canvasStore.ts](../../src/state/canvasStore.ts) | `createCanvasStore`, `canvasStore`, `useCanvas`, the undo stacks, the hub announcements |
| [src/state/controller.ts](../../src/state/controller.ts) | autosave, `initApp`, the canvas lifecycle, projects entry / leave, the ingest queue |
| [src/state/settingsWiring.ts](../../src/state/settingsWiring.ts) | the settings service's persistence and secret store, the kernel's own settings |
| [src/state/historyWiring.ts](../../src/state/historyWiring.ts) | the durable history service wired to the real singletons |
| [src/state/logBridge.ts](../../src/state/logBridge.ts) | the log bridge: action log, hub events and window errors into the Terminal |
| [src/state/libraryAccess.ts](../../src/state/libraryAccess.ts) | the Library seam with its empty default |
| [src/storage/storage.ts](../../src/storage/storage.ts) | `StorageAdapter`, `IdbStorage`, `WorkspaceIndex`, `setStorage` / `getStorage` |
| [src/storage/migrations.ts](../../src/storage/migrations.ts) | `migrateDoc`, the one funnel |
| [src/types.ts](../../src/types.ts) | `SCHEMA_VERSION`, `CanvasDoc`, `CanvasMeta`, the node data shapes |
| [src/canvas/canvasJson.ts](../../src/canvas/canvasJson.ts) | `packCanvasJson` / `parseCanvasJson`, the export file format |
| [src/canvas/CanvasVeil.tsx](../../src/canvas/CanvasVeil.tsx) | the loading screen over an opening canvas |
| [src/canvas/rfInstance.ts](../../src/canvas/rfInstance.ts) | the module-level React Flow handle (`setRf` / `getRf` / `clearRf`) |
| [src/shell/uiScale.ts](../../src/shell/uiScale.ts) | `armUiScale`, the interface scale |
| [src/projects/projectsStore.ts](../../src/projects/projectsStore.ts) | `useProjects`, `broll-projects`, the adoption, the delete cascade |
| [src/projects/types.ts](../../src/projects/types.ts) | `Project`, the categories, `ENABLED_CATEGORIES` |
| [src/projects/ProjectGate.tsx](../../src/projects/ProjectGate.tsx) | the gate screen |
| [src/commands/hooks.ts](../../src/commands/hooks.ts) | `installBusHooks`: availability probes, the snapshot hook, the canvas history provider |
| [src/commands/defs/history.ts](../../src/commands/defs/history.ts) | `history.undo` / `history.redo` |
| [src/commands/defs/workspace.ts](../../src/commands/defs/workspace.ts) | the `workspace.*` commands over the controller |
| [src/commands/defs/project.ts](../../src/commands/defs/project.ts) | the `project.*` commands |
| [src/commands/defs/canvas.ts](../../src/commands/defs/canvas.ts) | the `canvas.*` commands, including `canvas.undo` / `canvas.redo` |
| [src/kernel/commands/bus.ts](../../src/kernel/commands/bus.ts) | the undo modes, `noteSnapshot`, the action log |
| [src/kernel/registry/history.ts](../../src/kernel/registry/history.ts) | the undo-provider registry |
| [src/kernel/services/databases.ts](../../src/kernel/services/databases.ts) | `APP_DATABASES`, closers, `deleteAllDatabases` |
| [src/kernel/services/kernelDb.ts](../../src/kernel/services/kernelDb.ts) | `broll-kernel`, `KERNEL_STORES`, the idempotent upgrade |
| [src/kernel/services/historyIdb.ts](../../src/kernel/services/historyIdb.ts) | the `runHistory` / `actionHistory` / `runKeys` adapter, `HISTORY_CAP` |
| [src/kernel/services/history.ts](../../src/kernel/services/history.ts) | `createHistory`: the serialized write chain |
| [src/kernel/services/settingsIdb.ts](../../src/kernel/services/settingsIdb.ts) | settings and fallback secrets in `broll-kernel` |
| [src/kernel/services/pluginStateIdb.ts](../../src/kernel/services/pluginStateIdb.ts) | `InstalledRecord` in the `plugins` store |
| [src/kernel/services/recipesStore.ts](../../src/kernel/services/recipesStore.ts) | recipes in the `recipes` store |
| [src/kernel/services/pluginDb.ts](../../src/kernel/services/pluginDb.ts) | `openPluginDatabase` behind `ctx.databases.open` |
| [src/kernel/services/secrets.ts](../../src/kernel/services/secrets.ts) | the secret store adapters |
| [src/kernel/media/probeCache.ts](../../src/kernel/media/probeCache.ts) | the probe cache in `broll-kernel` |
| [src/media/ingestQueue.ts](../../src/media/ingestQueue.ts) | the bounded async pool |
| [src/plugins/settings/commands.ts](../../src/plugins/settings/commands.ts) | `settings.factoryReset`, `settings.clearSecrets` |
| [src/plugins/settings/DangerZone.tsx](../../src/plugins/settings/DangerZone.tsx) | the two dialogs and the reload |
| [src/plugins/studio/db.ts](../../src/plugins/studio/db.ts) | `broll-studio` |
| [src/plugins/studio/timeline/store.ts](../../src/plugins/studio/timeline/store.ts) | the Studio's per-document history and its provider |
| [src/plugins/studio/layout/store.ts](../../src/plugins/studio/layout/store.ts) | `bcv:studio-layout` |
| [src/plugins/library/libraryStorage.ts](../../src/plugins/library/libraryStorage.ts) | `broll-library` |
| [src/docs/docsStore.ts](../../src/docs/docsStore.ts) | `broll-docs`, `openDocsDb` |
| [src/plugins/prompts/store.ts](../../src/plugins/prompts/store.ts) | `broll-prompts` |
| [src/shortcuts/keymap.ts](../../src/shortcuts/keymap.ts) | `bcv:keys` and the rebind migration |
| [src/utils/ids.ts](../../src/utils/ids.ts) | `newId(prefix)` |
| [src/utils/format.ts](../../src/utils/format.ts) | `formatDuration`, `kindFromName` |
| [src/utils/download.ts](../../src/utils/download.ts) | `downloadJson` |
| [tests/canvasHistory.test.ts](../../tests/canvasHistory.test.ts) | canvas undo / redo, `reset()` closing the gate |
| [tests/history.test.ts](../../tests/history.test.ts) | the durable history service |
| [tests/undoProviders.test.ts](../../tests/undoProviders.test.ts) | the provider registry and `history.*` |
| [tests/storage.test.ts](../../tests/storage.test.ts) | `IdbStorage` round trips |
| [tests/migrations.test.ts](../../tests/migrations.test.ts) | every version's rule |
| [tests/controller.test.ts](../../tests/controller.test.ts) | safe delete inside the project, `canvas.saved` after the write |
| [tests/projects.test.ts](../../tests/projects.test.ts) | the delete cascade, categories, adoption |
| [.claude/skills/bcv-kernel/references/invariants.md](../../.claude/skills/bcv-kernel/references/invariants.md) | I1–I14 verbatim |
| [.claude/skills/bcv-kernel/references/corner-cases.md](../../.claude/skills/bcv-kernel/references/corner-cases.md) | C1–C30 verbatim |

## Things that trip people up

- **`rev` is not a save counter.** It bumps on selection clicks and hydration too. `lastSavedRev` is what was last written; they are compared for equality only.
- **`loadDoc` sets `rev` to 0 and the subscription still fires.** `openCanvasInner` then sets `lastSavedRev = 0` and remembers the viewport; reorder those lines and every canvas re-saves on open.
- **Three different `activeId`s.** `useApp.activeId` is the open canvas; `useProjects.activeId` the open project; `WorkspaceIndex.activeId` the persisted last-opened canvas.
- **The `WorkspaceIndex` is global.** `order` lists every canvas of every project; `refreshTabList` filters. Never pick a neighbour from the raw index.
- **`getRf()` can be `null`** on the gate and before `FlowCanvas` mounts; always `getRf()?.`.
- **`canvasStore.getState()` inside render never updates.** Use `useCanvas(selector)` in components; use `getState()` in plain functions.
- **A selector returning a new array re-renders on every write.** Select primitives or a joined string of ids.
- **`snapshot: false` is the background form of `mutate`.** A user decision must never use it; a poster arriving must always use it.
- **A `boundary` command whose body snapshots warns in dev.** Register it `internal`; the action log's `snapshotted` flag tells you which really happened.
- **A focused slider is not "typing".** `isEditableTarget` ignores range inputs and checkboxes so Ctrl+Z works after a drag; a new text field must be a real editable element to keep its native undo.
- **Do not `openDB` a database somewhere new.** The drift test refuses a literal missing from `APP_DATABASES`; plugins use `ctx.databases.open`, and the Documents database is opened only through `openDocsDb` (an open without the upgrade creates an empty database).
- **A migration must not repair or default.** Absent means the default at read time; write the reader to tolerate absence instead.
- **Posters are never garbage-collected.** Deleting a canvas or a project leaves its posters; do not add a delete without ref-counting across the canvas, the Library, prompts and the Studio.
- **Everything lives inside the WebView profile.** Clearing WebView2 data deletes every database; the factory reset is the in-app equivalent and keeps secrets.
- **A settings change logs the key only.** Never put a value in `settings.changed` or a log line (C30).
- **The canvas is hidden, not unmounted, on other tabs.** Shortcuts are blocked by `useShortcuts`, not by the canvas going away.

## Terms for the glossary

- **appStore (`useApp`)** — the UI store: tab, tool, panels, toasts, boot stage; survives a canvas switch.
- **canvasStore (`useCanvas`)** — the content store of the open canvas: nodes, edges, viewport, undo stacks, `rev`.
- **controller** — `src/state/controller.ts`; the only code that moves canvases between the stores and storage.
- **rev** — the canvas change counter; autosave keys on it; viewport moves do not bump it.
- **snapshot (Snap)** — a deep copy of nodes and edges pushed on `past` before a user action.
- **background patch** — a store write that is not a user decision; bumps `rev`, never snapshots.
- **autosave** — a 1.5 s debounced save on content changes; 8 s for a viewport-only move.
- **StorageAdapter** — the nine-method storage interface; `IdbStorage` implements it over IndexedDB.
- **CanvasDoc** — the saved shape of one canvas, stamped with `schemaVersion`.
- **WorkspaceIndex** — `{ order, activeId }`: the global tab order and the last opened canvas.
- **SCHEMA_VERSION** — the number every saved canvas carries; bumped with a migration and a test.
- **stamp-only version** — a version that declares optional fields and rewrites nothing.
- **migration funnel** — `migrateDoc`; every loaded document passes through; restamps and normalizes, never rejects.
- **blob store** — the `posters` object store; the app's one place for bytes, keyed by prefix.
- **project** — the outer shell; every canvas, document and sequence belongs to exactly one.
- **the gate** — `ProjectGate`, the first screen.
- **adoption** — stamping unstamped data with the oldest project.
- **history provider** — a surface with its own undo stacks that owns a tab; `history.undo` asks the focused one.
- **undo mode** — a command's `none` / `boundary` / `internal` declaration.
- **seam** — an interface core owns with an empty default that a plugin fills (`libraryAccess`).
- **veil** — the loading screen over an opening canvas.
- **factory reset** — `settings.factoryReset`: deletes every app database and `bcv:*` key, keeps secrets.
- **broll-kernel** — the kernel's versioned database: probe cache, settings, fallback secrets, plugin state, recipes, run and action history, run keys.
- **FIFO cap** — keep the newest N records, delete the oldest.
