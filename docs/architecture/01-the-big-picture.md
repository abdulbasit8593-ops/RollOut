# 1. The big picture

## Purpose

B-Roll Canvas is a Windows desktop program for making and organising short video clips — *b-roll*, the extra footage you cut into a video to illustrate what is being said. It has one job: get from "I need a clip of X" to a finished cut as fast as possible, without ever freezing the picture.

The program has five kinds of surface, and each one has a clear role:

- **The Studio tab is the main video editor.** Its timeline is *the* main timeline: tracks, clips, trims, speed, keyframes, compound clips, export. Everything else feeds it.
- **The canvas is the thinking and generating brain.** Generators (Google Flow is the provider that ships; any other provider is a plugin of the same shape) are cards on an infinite surface. While clips are still generating, the user makes quick edits right there: a *sequence card* (a small multi-track timeline living among the clips it is made of) and the *strip under the canvas* (a timeline with a waveform, for In / Out / speed). Canvas sequences reach the Studio's Media pane as *compound clips*; a compound that is opened and edited inside the Studio becomes its own composition. A canvas holds hundreds of cards and still pans, zooms and drags at the display's refresh rate.
- **The Inspector** is for quick viewing, quick adjustments (colour grade, speed) and tagging / categorising clips for the b-roll library.
- **The Library, Brief, Activity, Terminal, Settings and Docs Hub tabs** catalogue clips, turn scripts into shot lists, show running work, narrate everything, hold settings and render the documentation (the Brief tab is the Documents tab, the Activity tab is Processes; the Prompts plugin is switched off by default and can be switched back on).
- **The harness** (the Storyboard and Knowledge tabs) keeps one *plan of record* per ad, checks every take, asks a person before money is spent and before a take counts as approved, and draws the plan on the canvas. Chapter [19](19-the-harness.md).
- **Agents drive the app.** Every user action is a command on one bus; a localhost MCP gateway lets an external agent dispatch those commands and read the terminal and the action log, so the app can be operated and diagnosed with nobody at the keyboard.

Two requirements shape every decision: **performance** (nothing may lag — precompute what can be precomputed, show a loading screen rather than a frozen frame, keep the desktop shell's IPC robust, and judge smoothness on the release build) and **operability by agents** (every action is a named, schema-checked command that a machine can call and a log can explain).

How we achieve it: the program is **one web page** (TypeScript + React) wrapped in a **thin native window** (Rust, through Tauri). Inside the page sits a small **kernel** — a command bus, an event hub, a run registry, a media plane that moves *handles* instead of bytes, a set of registries, and a plugin host. Everything the user sees is a **contribution** a plugin makes through one `PluginContext`; the built-in tabs are plugins too. On top of the kernel, the canvas is built from a handful of "exactly one" pieces: **one graph index** that computes every card's derived facts once per change, **one node shell** that draws every card, React Flow mounting **only the cards in view, each a cheap still picture** unless the user is touching it, **one status standard** (a card's live state lives in the run registry, never in its saved data), **one key router** that gives every key press exactly one owner, **one media scheduler** that makes thumbnails and waveforms once and keeps them, and **one save scheduler** that never writes in the middle of a gesture. The kernel imports nothing from React, Tauri, zustand or the app folders, so it runs unchanged in the desktop app, in a browser tab and in Node for tests. The rest of this guide zooms into each part; this chapter gives you the map.

## Words you need

| Term | Meaning |
| --- | --- |
| b-roll | Extra footage cut into a video to illustrate the narration. |
| Desktop shell | The small native program that opens a window and puts the web page inside it. Here: `src-tauri/` (Rust, built by Tauri). |
| Webview | A browser engine embedded in a native window with no address bar. On Windows it is **WebView2**, the engine of Microsoft Edge. |
| Tauri | The framework that builds the desktop shell: window, webview, file dialogs, file access, the asset protocol, and *commands* (small Rust functions the page can call). |
| IPC | Inter-process communication — messages between the web page and the Rust shell (Tauri commands and Tauri events). |
| React / component | The UI library; a component is a function that returns a piece of screen and re-runs when the data it reads changes. |
| zustand / store | A store is one object holding related state plus the functions that change it; components subscribe to one field and re-render only when it changes. |
| React Flow (`@xyflow/react`) | The library that draws the zoomable canvas of draggable boxes (*nodes*) and lines (*edges*). |
| Node / card | One box on the canvas: a video card, an image generator, a text label, a sequence card. Every node has `id`, `type`, `position` and `data`. |
| Kernel | The DOM-free core in `src/kernel/`: protocol, commands, events, runs, media plane, registries, plugin host, services. |
| Command | A named user action (`canvas.deleteSelection`) with a zod schema for its parameters, an undo mode and an agent-visibility flag. `dispatch()` is the only way to run one. |
| Command bus | The kernel object that validates a command, takes the undo snapshot, runs the handler, writes the action log and emits the completion event. |
| Event hub | The one typed publish/subscribe bus (`canvas.opened`, `run.finished`, …). Payloads must be plain JSON — never bytes, never secrets. |
| Run | One unit of work (a generation, a probe, a library scan, a transcription) as a `RunRecord` with a kernel-guaranteed lifecycle: queued → running → done / failed / cancelled. |
| Run registry | The kernel's list of runs. A card's *live* state (queued, running, progress) is read from it with `runRegistry.activeForNode(id)`, never from the card's data. |
| `lastRun` | The one field of a card's data that says how its last run ENDED (done, failed, cancelled, interrupted). Written only by `settleNodeRun` / `settleNodeRuns`. |
| Media handle | A small JSON value that says *where* bytes live (`{ src: "blob", key }`, `{ src: "file", path }`, `{ src: "ephemeral", url }`) — never the bytes themselves. |
| Blob store | The `posters` object store inside the `broll-canvas` IndexedDB database: every stored picture, thumbnail, waveform record and generated clip, addressed by an opaque key such as `genvid:<nodeId>` or `thumb:<sourceKey>`. |
| Registry | A kernel map of contributions: node types, data types, tabs, panels, overlays, themes, settings sections, Inspector sections, sidebar panels, key actions, key surfaces, history providers. |
| Plugin | A folder with a manifest (data), an `activate(ctx)` function (code) and `docs/index.md`. It exists only through what it registers via `ctx`. |
| PluginContext (`ctx`) | The one object a plugin receives at activation. There is no other door into the app for a plugin. |
| Contribution | Anything a plugin adds through `ctx`: a tab, a panel, a node type, a theme, a setting, a command, a key surface, a menu row. |
| Manifest | The plain JSON that says what a plugin (or a node type) is and what it contributes. Validated by zod. A node type's manifest also *declares its card*: size, header, ports, status rule. |
| zod | The schema library. Every shape the kernel exchanges is a zod schema with `.describe()` on each field; JSON Schema for agents is generated from it. |
| Snapshot | A copy of `{ nodes, edges }` pushed onto the undo stack *before* a user action. One user action = one snapshot. |
| `rev` | A counter in `canvasStore` that goes up by one for every write that changed the canvas's *content* (never for a selection, a measurement or a view move). The autosave listens to it. |
| Graph index | `src/state/canvasIndex.ts`: the one subscriber that computes every card's derived facts (its pile, its references, which ports are connected) once per change and hands each card its own facts by id. |
| Node shell | `src/canvas/shell/`: the one component that draws every card from its manifest — box, header, ports, badges, status pill, picture. |
| Still / live card | A *still* is the cheap picture of a card (no inputs, no players, at most 16 elements); a card becomes *live* (its full body) only while it is dragged, edited, selected, hovered or has a popover open. |
| Culling | Mounting only what is in view. React Flow's `onlyRenderVisibleElements` mounts only the cards and arrows inside the window. |
| LOD (level of detail) | Below 0.25 zoom (back above 0.32) every card becomes a flat coloured tile and React Flow gets no arrows. The class `lod-low` flips only when a gesture has settled. |
| Declared geometry | A card's box and port positions come from its manifest (`ui.size`, the port layout), computed by `createNode`, so nothing waits for the browser to measure a card. |
| Surface (keys) | A region of the UI that owns key bindings (`canvas`, `inspector`, `tab:docs`, `studio.timeline`, a modal). The key router gives each key press to one surface. |
| Media scheduler | The one app queue (`mediaScheduler`) that makes every derived picture and waveform, holds heavy jobs while the user is interacting, and runs background work in idle time. |
| Card media layer | `src/media/card/`: the one way any surface draws a clip's picture, its hover video and its waveform (`CardPicture`, `CardMedia`, `CardWave`). |
| Schema version | `SCHEMA_VERSION` in `src/types.ts`: the number stamped on every saved canvas; a change of shape bumps it and ships a migration. |
| Asset protocol | Tauri's special URL scheme that lets `<video>` stream a file from disk with range requests, so a clip never enters JavaScript memory to play. |
| MCP gateway | The tiny HTTP server inside the Rust shell (127.0.0.1, per-launch bearer token) through which an external agent calls the app's tools. |
| Worker | A separate OS process spawned by Rust (the `media-worker` binary, the Python worker) that does heavy work off the UI thread and talks NDJSON. |
| Release build / dev build | The installed app runs React's optimised production bundle; `npm run tauri dev` runs React's development bundle, which is much slower on a populated canvas. The debug HUD (F8) shows which one you are looking at (`PROD` / `DEV`). |
| Invariant | A rule that must stay true after every change. Numbered I1–I20 plus the canvas invariants G, S and K; corner cases are C1–C30. |

## How it works

### The layer cake

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ WINDOWS                                                                      │
│  ┌────────────────────────────────────────────────────────────────────────┐  │
│  │ "B-Roll Canvas.exe" — the DESKTOP SHELL (Rust, src-tauri/src/)         │  │
│  │  main.rs       window (maximised, dark), asset protocol, dialog + fs   │  │
│  │                plugins, the OS keychain (secret_* commands)            │  │
│  │  closing.rs    holds the window's close until the last save landed     │  │
│  │  gateway.rs    the MCP agent gateway on 127.0.0.1 (per-launch bearer)  │  │
│  │  supervisor.rs spawns + watches the workers (media-worker, python)     │  │
│  │                                                                        │  │
│  │  ┌──────────────────────────────────────────────────────────────────┐  │  │
│  │  │ WEBVIEW2 — one web page: index.html + the Vite bundle            │  │  │
│  │  │                                                                  │  │  │
│  │  │  React components (what you SEE)                                 │  │  │
│  │  │   app shell · TopBar · tabs · FlowCanvas + the NODE SHELL        │  │  │
│  │  │   (culled stills) · Inspector · left dock · strip · Terminal     │  │  │
│  │  │        │ read by id            ▲ render registries               │  │  │
│  │  │        ▼                       │                                 │  │  │
│  │  │  DERIVED READS: the graph index (facts per card) · the settled   │  │  │
│  │  │   view (LOD) · the run registry's per-card view · play clocks    │  │  │
│  │  │        ▲ one subscription each                                   │  │  │
│  │  │  zustand stores (working memory)                                 │  │  │
│  │  │   appStore · canvasStore (content rev) · projectsStore ·         │  │  │
│  │  │   docsStore · plugin stores (studio, library, prompts …)         │  │  │
│  │  │        ▲ handlers write          ▲ queued background patches     │  │  │
│  │  │  ═══ dispatch(name, params) — THE ONE DOOR FOR USER ACTIONS ═══  │  │  │
│  │  │        ▲ the KEY ROUTER (one owner per key) · clicks · agents    │  │  │
│  │  │                                                                  │  │  │
│  │  │  SCHEDULERS: save scheduler · canvas lane · patch queue ·        │  │  │
│  │  │   media scheduler (pictures, thumbnails, waveforms)              │  │  │
│  │  │                                                                  │  │  │
│  │  │  THE KERNEL (src/kernel/ — no React, no Tauri, no zustand)       │  │  │
│  │  │   protocol (zod) · command bus + action log · event hub          │  │  │
│  │  │   run registry + the one terminal writer · media plane (handles, │  │  │
│  │  │   URL cache, probe cache, video slots, scheduler) · registries   │  │  │
│  │  │   (incl. key surfaces, node geometry) · plugin host · services   │  │  │
│  │  │   (settings, secrets, history, databases, recipes) · worker      │  │  │
│  │  │   client · agent router                                          │  │  │
│  │  │        │ activate(ctx)                                           │  │  │
│  │  │        ▼                                                         │  │  │
│  │  │  PLUGINS (src/plugins/<id>/ and <appData>/plugins/<id>/)         │  │  │
│  │  │   studio · library · prompts · processes · settings · terminal · │  │  │
│  │  │   docs-hub · google-flow-nodes · python-models · sequence-node · │  │  │
│  │  │   knowledge · verify · production · replay (the harness)         │  │  │
│  │  │        │                                                         │  │  │
│  │  │        ▼                                                         │  │  │
│  │  │  STORAGE: IndexedDB (broll-canvas + the blob store, broll-kernel,│  │  │
│  │  │   broll-projects, broll-docs, broll-library, broll-prompts,      │  │  │
│  │  │   broll-studio, plugin databases) · a few localStorage keys      │  │  │
│  │  └──────────────────────────────────────────────────────────────────┘  │  │
│  │        ▲ Tauri commands / events (IPC)         ▲ NDJSON over stdio     │  │
│  └────────┼───────────────────────────────────────┼───────────────────────┘  │
│           │                                       │                          │
│  EXTERNAL │  FlowPilot (localhost HTTP → Google Flow)   workers (spawned)    │
│           │  an MCP client such as Claude Code → the gateway                 │
└──────────────────────────────────────────────────────────────────────────────┘
```

Walk it from the outside in:

1. **The shell** is four Rust files. `main.rs` opens the window, registers the dialog and fs plugins, exposes the keychain (`secret_set / secret_get / secret_has / secret_delete`), and starts the gateway and the worker supervisor. `closing.rs` holds the window's close for up to 4 s so the page can write its last save. The shell processes no media and holds no app logic — that is a decision, not an accident (see below). Chapter [03](03-the-desktop-shell.md).
2. **The page** starts at [index.html](../../index.html) (which paints a static splash before any JavaScript arrives) and [src/main.tsx](../../src/main.tsx), which renders the one root component [BrollCanvasApp.tsx](../../src/BrollCanvasApp.tsx). Chapter [02](02-build-run-and-ship.md).
3. **Components** draw the screen. They read small things by id (`useNodeFacts(id)`, `useCanvasKey("selectedCount")`, `useApp((s) => s.view)`) and they change the app by dispatching commands — never by calling a store's mutation directly for a user action. The shell renders *registries*: the tab strip is `listTabs()`, the left dock is the sidebar-panel registry, the bottom dock is the node-type manifests' `ui.dock` declarations, and every card is drawn by the node shell from its manifest.
4. **Derived reads** sit between the components and the stores. The graph index turns the node and edge arrays into per-card facts once per change; the settled view publishes the zoom only when a gesture ends; the run registry answers "what is this card doing right now"; the play clocks carry a playhead without a store write per frame. Each is computed once and read by many. Chapters [05](05-state-controller-and-storage.md) and [06](06-the-canvas.md).
5. **Stores** are the working memory. `canvasStore` *is* the open canvas (nodes, edges, viewport, undo stack, the content `rev`). `appStore` is UI state (view, tool, open panels, toasts). Plugins keep their own stores. Background writers never write the canvas store per card; they queue patches that land once per frame. Chapter [05](05-state-controller-and-storage.md).
6. **The kernel** is the part that would survive replacing React or Tauri. It is assembled by *injection*: `src/commands/kernelWiring.ts`, `src/plugins/hostWiring.ts`, `src/media/mediaWiring.ts` and `src/state/nodeOutcomeSink.ts` hand it the app-side readers and writers it may not import. Chapter [04](04-the-kernel.md).
7. **Plugins** register what they contribute inside `activate(ctx)` and get it all removed on deactivate. Fourteen plugins ship inside the bundle; installed ones live under the app-data folder behind a consent screen.
8. **Storage** is IndexedDB behind the `StorageAdapter` (nine methods plus four optional fast paths: canvases, their metas, the workspace index, the blob store) plus one database per slice or plugin. `APP_DATABASES` is the one list a factory reset deletes.

### The sentences that explain most of the code

The first five hold for the whole app; the last six are how the canvas stays at the display's refresh rate with hundreds of cards.

1. **Every user action is a command on one bus.** `dispatch("canvas.deleteSelection")` looks the command up, checks `availableWhen`, parses the params with zod, takes the undo snapshot, runs the handler, appends the action log and emits `command.completed` (or `command.failed` — a failure is a value, never a throw across the bus).
2. **`canvasStore` is the canvas, and `rev` counts content only.** Every write that changes content bumps `rev` once; the save scheduler writes the document 1.5 s after the last change, never later than 10 s after the first unsaved one, never during a gesture, inside an idle slice — and every load and save of a canvas runs on the one *canvas lane*, so two writes to the same document can never interleave.
3. **Media moves as handles, never bytes.** Bytes are written once (the blob store or the disk); everything else passes a `MediaHandle`; the kernel URL cache mints one object URL per key per session and never revokes it; a disk clip streams through the asset protocol; decoders are counted in the video-slot registry.
4. **Everything you see is a contribution.** A tab, panel, overlay, node type, data type, theme, setting, Inspector section, sidebar panel, key surface or menu row is registered by a plugin through `ctx`; the shell and the canvas render the registries and hold no literal list of tabs or node types.
5. **Rust is a picture frame with four jobs.** The window and file access, the keychain and the agent gateway, the worker supervisor, and the close handshake. Everything else — probing, posters, thumbnails, hashing (with an in-page fallback), the databases, the timeline compositor, the export — runs in the page, and the kernel half of it runs in Node for tests.
6. **One graph index.** `canvasIndex` is the first subscriber of `canvasStore`. It sorts every write into *geometry* (a drag frame: nothing is rebuilt, only the moved cards hear it), *selection* (only the flipped cards and their arrows), or *structure* (one O(N + E) rebuild that reuses every equal object). A card reads its own facts (`useNodeFacts(id)`); no component selects over the whole node array — a test refuses it.
7. **One node shell, culled stills.** Every card is drawn by `NodeShell` from its manifest. React Flow mounts only the cards and arrows in view; each mounted card is its *still* (a cheap, pure picture) unless it is live. Below the LOD threshold every card is a flat colour tile and React Flow gets no arrows; while the viewport moves it is one compositor layer.
8. **Geometry is declared.** A card's box and its ports come from its manifest through `createNode`, the only writer of a node's size, `measured` and `handles`. React Flow therefore draws every arrow on the first frame and never measures a card to find out where an arrow ends. Nothing may assume a card is in the DOM: hit tests read the store (`cardAt`).
9. **One status standard.** A card's live state (queued, running, 42 %) lives only in the run registry. How its last run ended is `node.data.lastRun`, written by one function on the canvas captured when the run started — open or closed. No card's data carries a status word, and every surface draws status through one presentation (`nodeStatusPresentation`).
10. **One key router.** `src/shortcuts/router.ts` is the only file that listens to keys. Each press has one owner: the surface you clicked last (Space: the surface under the pointer), then its declared parents, the tab, the app. Modals push their own key table on top.
11. **One media scheduler.** Thumbnails (480 px, made once and kept), graded pictures, waveforms (640 floats, made once and kept) and poster repairs are *jobs* of `mediaScheduler`; heavy jobs wait while you interact or play; background jobs run in idle time; a card asks for a picture through `usePicture` and draws it through the card media layer.

### Life of a boot

```text
 double-click the .exe
   └ main.rs: window, dialog + fs plugins, gateway::start, supervisor::start, the close hook
       └ WebView2 loads index.html   → the static splash paints at once
           └ main.tsx renders <BrollCanvasApp/>
               ├ module evaluation: installLogBridge(), armCoreSurfaces(), installKeyRouter(),
               │                    installZoomGuard(), armPosterRepair(), armMediaJobs()
               │                    (canvasStore binds the graph index as its first subscriber)
               ├ registerCoreCommands()        the bus learns every core command
               ├ registerCorePlugins(host)     the fourteen bundled plugins are REGISTERED (not run)
               └ the boot steps (each contained: a failure logs, toasts and continues)
                   1 settings           settings in memory → the provider's config is ready
                   2 theme              the remembered token map is applied
                   3 installed plugins  <appData>/plugins discovered, registered behind consent
                   4 plugins            host.activateAll(): activate(ctx) per enabled plugin
                   5 app                initApp(): armUiScale, armSaveFlushes, armNodeOutcomeSink,
                                        projects, then library / docs / prompts in parallel
                   6 agent bridge       the MCP gateway's webview half (browser: no-op)
                   7 worker bridge      the worker client (browser: no-op)
               └ ready → the project gate → enterProject → openCanvas → the veil lifts
```

The order matters: the key router is installed before React mounts, so its capture listener runs before anything a component could add; settings come before plugins (a provider's config must be in memory before any job); plugins before `initApp` (the Library store is reached through a seam the plugin fills); the agent bridge last (a tool must see a fully booted app). `BOOT_STEPS` in [BootSplash.tsx](../../src/BootSplash.tsx) is the list the splash shows. Opening a canvas is ONE store write (`loadDoc`, `rev` 0) behind the loading veil — never a frozen picture.

### Life of one keypress (Delete on the canvas)

```text
 keydown Delete                                  (you clicked an empty spot of the canvas before)
   └ router.ts — the ONLY key listener (window, capture phase)
       routeCapture: not composing, no chrome key, no modal open, a project is open,
                     not a text field, Delete is not pointer-routed → nothing here
   └ router.ts — bubble phase (no widget stopped the event)
       routeBubble: the ACTIVE surface = "canvas" (the [data-surface] root of the last pointerdown)
           walk: canvas → tab:canvas → app; the canvas table's row "canvas.delete" matches
           its run answers { command: "canvas.deleteSelection" } → the key is consumed
   └ dispatch("canvas.deleteSelection", {}, { source: "keyboard" })
       ├ lookup → availableWhen "canvasOpen" → zod parse of {}
       ├ undo: "internal" → the handler calls snapshot() ONCE, only when something is selected
       ├ handler → canvasStore mutation → content changed → rev + 1
       │     ├ the graph index: a structure change → rebuild, notify only the touched ids
       │     └ the save scheduler: content changed → write 1.5 s after the last change,
       │                           in an idle slice, on the canvas lane, never mid-gesture
       ├ action log entry (ring in memory; persisted per project by the history service)
       └ hub: command.completed { name, ms } → the log bridge → a Terminal line
             └ an agent reads it later with get_action_log / get_terminal
```

Had you clicked inside the Terminal drawer last, the active surface would be `terminal.drawer`, whose walk never reaches the canvas: Delete there deletes no cards. A `boundary` command differs in one line only: the bus takes the snapshot itself before the handler runs. An agent dispatches any agent-visible command through the same pipeline with the `dispatch` tool; the entry then carries `source: "agent"` and the ⚡ badge (`canvas.deleteSelection` itself is UI-only because it acts on the human's selection — an agent names its nodes with `canvas.deleteNodes`). Ctrl+Z is not wired to the canvas directly: `history.undo` asks the *history provider* of the active surface (the canvas, the strip, the Studio timeline), so each surface keeps its own past and future.

### Life of a pan over 400 cards

```text
 two fingers move on the touchpad
   └ useGestures — the ONE wheel owner (capture phase on .react-flow)
       ├ first event: interacting = true; the root gets `is-moving` (on a GPU, in a window
       │    up to 10 Mpx): the viewport becomes ONE compositor layer for the move
       ├ every frame: setViewport(x, y, zoom) → React Flow moves the layer
       │    • culling: cards entering the window mount as STILLS (or bare tiles when low)
       │    • canvasStore is NOT written per frame; the graph index builds nothing
       │    • the media scheduler holds its heavy jobs; the save scheduler waits
   └ the gesture ends (160 ms after the last event):
       ├ the viewport is written to the store once (no rev bump)
       ├ the settled view publishes the new zoom → lod-low flips if 0.25 / 0.32 was crossed
       │    (one class write on the root: no mounted card re-renders)
       ├ `is-moving` drops 150 ms after the move → the canvas re-rasters sharp at the new scale
       └ busy ends → the held media jobs run (a thumbnail a newly visible card still lacks);
                     a view-only move is saved 8 s after the last move
```

Measured at 400 cards in the release build: 165 fps with 1-3 ms of lag behind the fingers, where the same canvas with every card mounted and whole-graph selectors per card ran at 22.5 fps with 3 s of lag.

### Life of a contribution (how a tab appears)

```text
 src/plugins/library/manifest.ts   contributes.tabs: [{ id: "library", title, order: 20, scope: "global", icon }]
 src/plugins/library/index.ts      activate(ctx) → ctx.tabs.add({ ...tab, component: LibraryView })
 src/kernel/registry/ui.ts         registerTab(...) stores the OPAQUE component under the plugin's id
 src/kernel/plugins/host.ts        registers the key surface tab:library for it (bindings come from ctx.surfaces)
 src/canvas/TopBar.tsx             renders listTabs() in `order`; a click dispatches view.set { view: "library" }
 src/canvas/PluginSurfaces.tsx     PluginTabs mounts the registered component while it is the view
 deactivate                        the host runs every disposer → the tab, its commands, its surfaces vanish
```

The manifest is the promise (it is exactly what the consent screen lists for an installed plugin); `activate` keeps it. Registering at module evaluation is forbidden because disabling must disable.

### What is a plugin and what is core — honestly

| Part | Plugin or core | Where | Notes |
| --- | --- | --- | --- |
| Studio (timeline, preview, Media pane, export, the strip under the canvas) | **plugin** `studio` | [src/plugins/studio/](../../src/plugins/studio/) | The reference plugin: every kernel interaction through the public `ctx`; owns `broll-studio`. |
| Library (tab, dock panel, Inspector section, scans, sidecars) | **plugin** `library` | [src/plugins/library/](../../src/plugins/library/) | Core reaches it only through the seam [libraryAccess.ts](../../src/state/libraryAccess.ts); a test greps that nothing else imports it. |
| The harness: plan of record, Storyboard, checks, knowledge, replay | **plugins** `production`, `verify`, `knowledge`, `replay` | [src/plugins/production/](../../src/plugins/production/) and its three siblings | They talk only through commands and hub events; chapter [19](19-the-harness.md). |
| Prompts, Processes, Settings, Terminal drawer, Docs Hub | **plugins** | [src/plugins/](../../src/plugins/) | The Terminal's log *service* is always on; only its drawer is the plugin. Settings is essential and cannot be switched off. |
| Google Flow generation | **plugin** `google-flow-nodes` | [src/plugins/google-flow-nodes/](../../src/plugins/google-flow-nodes/) | The provider: wire client, `models.json`, money-path settings, four `flow.*` media commands. Any other provider copies this folder. |
| Local models (Transcribe, Audio, Captions cards) | **plugin** `python-models` | [src/plugins/python-models/](../../src/plugins/python-models/) | Runs through the Python worker the Rust supervisor spawns. |
| The sequence card | **plugin** `sequence-node` | [src/plugins/sequence-node/](../../src/plugins/sequence-node/) | Imports the Studio's stores on purpose — one timeline engine. |
| gen-kit (engine, job queue, provider contract, catalog, generator node-type factory) | **core library** under `src/plugins/` | [src/plugins/gen-kit/](../../src/plugins/gen-kit/) | Not a registered plugin: its `gen.*` commands sit on the core bus; provider plugins register their node types through its factory. |
| The canvas (React Flow binding, the node shell, status presentation, edges, dock, tabs strip, gestures, LOD) | **core** | [src/canvas/](../../src/canvas/) | Reads a live node-type table; the core node types are manifests like any plugin's, drawn by the same shell. |
| Documents tab | **core** | [src/docs/](../../src/docs/) | Registered as a `core` tab contribution by `hostWiring.ts`; every action is a `docs.*` command. |
| Inspector, left dock, Navigator, Lines panel, shell bar, popups, debug HUD, key router, theme tokens, projects gate | **core** | `src/inspector/`, `src/sidebar/`, `src/navigator/`, `src/shell/`, `src/ui/`, `src/debug/`, `src/shortcuts/`, `src/theme/`, `src/projects/` | Core panels register through the same registries plugins use (`inspector/register.ts`, `sidebar/register.ts`, `shortcuts/coreSurfaces.ts`). |
| Media plane (app half): probes, posters, pictures and thumbnails, the media jobs, the card media layer, MediaView, colour grade | **core** | [src/media/](../../src/media/) | The kernel half (URL cache, probe cache, video slots, pool, the scheduler, play clocks) is in `src/kernel/media/`. |
| Agent tools and the worker wiring | **core** | [src/agent/](../../src/agent/), [src/worker/](../../src/worker/) | The pure routers live in the kernel; these folders bind them to Tauri. |
| Installed third-party plugins | **plugin** (appData) | `<appData>/plugins/<id>/` | Full trust behind a per-version consent screen; bundles import lazily from a blob URL. [examples/plugins/storm-theme/](../../examples/plugins/storm-theme/) is the shippable example. |

The honest summary: the kernel is small and DOM-free; the fourteen bundled plugins are real plugins (each can be switched off in Settings and its contributions disappear); the canvas, the Documents tab and a handful of core panels are app code that uses the same registries but is not a plugin.

### The folder map

Every top-level folder, what lives there, and the chapter of this guide that explains it.

| Path | What lives there | Chapter |
| --- | --- | --- |
| [package.json](../../package.json), [vite.config.ts](../../vite.config.ts), [tsconfig.json](../../tsconfig.json), [index.html](../../index.html), [.husky/](../../.husky/) | build scripts, the Vite / TypeScript config, the HTML entry with the static splash, the pre-commit hook | [02](02-build-run-and-ship.md) |
| [README.md](../../README.md), [CHANGELOG.md](../../CHANGELOG.md), [CLAUDE.md](../../CLAUDE.md) | how to run it; the only place history lives; the standing rules for the AI assistant | [00](00-start-here.md) |
| [src/main.tsx](../../src/main.tsx), [src/BrollCanvasApp.tsx](../../src/BrollCanvasApp.tsx), [src/BootSplash.tsx](../../src/BootSplash.tsx) | the entry point, the one root component (boot steps, the app shell layout, the hidden canvas tab), the boot overlay | [02](02-build-run-and-ship.md), [07](07-around-the-canvas.md) |
| [src/types.ts](../../src/types.ts), [src/globals.d.ts](../../src/globals.d.ts) | the shared vocabulary: node data shapes, `CanvasDoc`, `SCHEMA_VERSION`, `RunOutcomeFields`, the provider reference on cards | [05](05-state-controller-and-storage.md), [06](06-the-canvas.md) |
| [src/kernel/](../../src/kernel/) | the kernel: `protocol/` (zod schemas for commands, events, manifests, the node UI contract, media, runs and the status words, workers, library types), `commands/` (the bus + action log), `events/` (the hub + pending work), `runs/` (the run registry, `nodeOutcome.ts` — the one terminal writer, `nodeView.ts` — the per-card run view), `media/` (URL cache, probe cache, video slots, pool, picture keys, the media scheduler, play clocks, `MediaService`), `registry/` (node types, `nodeGeometry.ts`, data types, ui, themes, settings sections, inspector sections, key actions, `surfaces.ts` — the key surfaces, history providers, executors), `plugins/` (host, context, installed loader), `services/` (settings, secrets, history, databases, plugin databases, recipes), `workers/client.ts`, `agent/bridge.ts`, `docs/docsIndex.ts`, `kernel.ts` (`KernelApi`) | [04](04-the-kernel.md), [09](09-the-media-pipeline.md) |
| [src/commands/](../../src/commands/) | the core commands (`defs/*.ts`, one file per namespace), `define.ts`, the bus hooks (`kernelWiring.ts`), `graphView.ts` (the agent-visible graph), the Ctrl+K palette | [04](04-the-kernel.md) |
| [src/state/](../../src/state/) | `appStore`, `canvasStore` (with its content-`rev` middleware), `canvasIndex.ts` + `useCanvasIndex.ts` (the graph index and its hooks), `contentRev.ts` (what counts as content), `patchQueue.ts` (background patches, once per frame), `saveScheduler.ts` (when the canvas is written), `canvasLane.ts` (every canvas load / save in one queue), `nodeOutcomeSink.ts` + `settleBatch.ts` + `outcomeCarry.ts` (where a run's outcome lands; undo keeps it), `controller.ts` (boot, open / save / switch canvases, ingest), `settingsWiring`, `historyWiring`, `logBridge.ts`, the Library seam | [05](05-state-controller-and-storage.md) |
| [src/storage/](../../src/storage/) | `StorageAdapter` + the IndexedDB implementation, `migrations.ts` | [05](05-state-controller-and-storage.md) |
| [src/projects/](../../src/projects/) | the projects store and the project gate | [05](05-state-controller-and-storage.md) |
| [src/platform/](../../src/platform/) | the Tauri bridge: `platform.ts` (drops, pickers, media URLs, the close handshake, `isTauri`), `agentBridge.ts`, `workerBridge.ts` | [03](03-the-desktop-shell.md) |
| [src/canvas/](../../src/canvas/) | the React Flow binding (`FlowCanvas.tsx`, `flowProps.ts` — the stable props, `flowHandlers.ts` — the module handlers), `createNode.ts` (the one geometry writer), `cardAt.ts` (store hit tests), `settledZoom.ts`, `cardVisibility.ts`, `compositing.ts`, `shell/` (the node shell: `NodeShell.tsx`, `Ports.tsx`, `Header.tsx`, `Badges.tsx`, `NodePopover.tsx`, `nodeLive.ts`, `lod.ts`, `movingHint.ts`, `LegacyFrame.tsx`), `status/` (the one status presentation, `useNodeStatus`, the status pill, the stale ticker), `nodes/` (the core cards' live and still bodies), `edges/`, node manifests, the node component table, the dock (`DockBar.tsx`, `dockItems.ts`), the zoom pill + cursor tools, the tabs strip, TopBar, the right-click rows (`canvasMenus.ts`), clipboard, copy scopes, gestures + zoom, placement helpers, the JSON export, `PluginSurfaces.tsx` | [06](06-the-canvas.md), [07](07-around-the-canvas.md), [08](08-how-a-node-gets-onto-the-canvas.md) |
| [src/inspector/](../../src/inspector/) | the Inspector panel, its sections, the grade tabs, live-edit and slider maths | [07](07-around-the-canvas.md) |
| [src/sidebar/](../../src/sidebar/), [src/navigator/](../../src/navigator/) | the left dock, the Lines panel, the Navigator (a derived tree with search and windowing) | [07](07-around-the-canvas.md) |
| [src/shell/](../../src/shell/), [src/ui/](../../src/ui/) | the shell bar, the error boundary, the interface scale, the one popup system (`dialogs.tsx`), `useDraft` | [07](07-around-the-canvas.md), [15](15-settings-terminal-processes-docs-hub-and-the-debug-hud.md) |
| [src/media/](../../src/media/) | probing, posters (`ensurePoster`, `repairPoster`), `pictures.ts` (`storePicture` — the one picture writer), `tiers.ts` (which picture size a card needs), `mediaWiring.ts` (the app's `mediaScheduler` and its jobs), `jobs/` (picture, thumbnail, graded, waveform peaks, poster repair, the idle back-fill), `card/` (the card media layer: `CardPicture`, `CardMedia`, `CardWave`, `cardMediaOf`, `usePicture`, the one hover intent), `thumbs/` (the module-worker thumbnail encoder), the ingest queue, `MediaView` / `AudioView` / fullscreen, `useMediaUrl`, video slots, the playback loop, screenshots, `grade/` (schema, bake, the one WebGL renderer, thumbs) | [09](09-the-media-pipeline.md) |
| [src/preview/](../../src/preview/) | `displayable.ts`: "can this node be shown as media?" | [09](09-the-media-pipeline.md) |
| [src/plugins/](../../src/plugins/) | the plugin layer: `registerCore.ts` (the fourteen bundled plugins in activation order), `corePluginSwitch.ts`, `hostWiring.ts` (the host's injected adapters), `installedWiring.ts` + `installed/` (the blob-URL bundle importer and the Tauri fs adapter; discovery and the zip extractor are kernel code in `kernel/plugins/installed.ts`), `sdkGlobal.ts` (`globalThis.BCV` for installed bundles), and one folder per plugin | [04](04-the-kernel.md) |
| [src/plugins/studio/](../../src/plugins/studio/) | the Studio: `timeline/` (model, ops, store, commands, Preview, TimelineEditor, draw, export, keys, key surfaces), `layout/` (the dock tree), `mediaPane/`, canvas sequences, sub-compositions, the strip under the canvas | [11](11-the-studio.md) |
| [src/plugins/sequence-node/](../../src/plugins/sequence-node/) | the sequence card (its still and live bodies, the deck layout, its facts) and its `seq.*` commands | [11](11-the-studio.md) |
| [src/plugins/gen-kit/](../../src/plugins/gen-kit/), [src/plugins/google-flow-nodes/](../../src/plugins/google-flow-nodes/) | the generation kit (engine, job queue, provider contract, catalog, runtime seam, node-type factory, batch feature, the "N running" chip) and the Google Flow provider (client, `models.json`, settings, media commands) | [10](10-generation.md) |
| [src/plugins/python-models/](../../src/plugins/python-models/) | the local model cards (still and live bodies) and their executor over the Python worker | [12](12-local-models.md) |
| [src/plugins/production/](../../src/plugins/production/), [src/plugins/knowledge/](../../src/plugins/knowledge/), [src/plugins/verify/](../../src/plugins/verify/), [src/plugins/replay/](../../src/plugins/replay/) | the harness: the plan store, the Storyboard, kit import, review / gates / trust, generation and the first cut from a plan, the canvas builder (`production/`); the rules and lessons (`knowledge/`); the four checks and their calibration (`verify/`); the replay provider (`replay/`) | [19](19-the-harness.md) |
| [src/kernel/protocol/harness.ts](../../src/kernel/protocol/harness.ts), [src/kernel/spend/](../../src/kernel/spend/) | the harness's shared shapes (plan, slot, take, mark, verdict, knowledge record, page); the spend book and the bus's spend step | [19](19-the-harness.md), [04](04-the-kernel.md) |
| [src/worker/pythonJobs.ts](../../src/worker/pythonJobs.ts), [src/media/jobs/filePictureJob.ts](../../src/media/jobs/filePictureJob.ts) | the typed Python worker jobs (frame sheets, picture comparison, black-and-frozen scan, seeded faults) and the `filePicture` job that gives a take that is a file its picture | [12](12-local-models.md), [19](19-the-harness.md) |
| [src/plugins/library/](../../src/plugins/library/) | the Library: store, scans + hashing (`libraryFs.ts`), sidecars, views, the dock panel, the preview's keys, the exporter | [13](13-the-library.md) |
| [src/docs/](../../src/docs/), [src/plugins/prompts/](../../src/plugins/prompts/) | the Documents tab (script parsing, structure, the canvas builder) and the Prompts plugin (library + picker) | [14](14-documents-and-prompts.md) |
| [src/plugins/settings/](../../src/plugins/settings/), [src/plugins/terminal/](../../src/plugins/terminal/), [src/plugins/processes/](../../src/plugins/processes/), [src/plugins/docs-hub/](../../src/plugins/docs-hub/), [src/debug/](../../src/debug/) | Settings (sections, the Plugins card, consent, danger zone), the Terminal (log service + drawer), Processes (runs, history, workers), the Docs Hub, the debug HUD (`perf.ts` — the counters and spans, `DebugHud.tsx`) | [15](15-settings-terminal-processes-docs-hub-and-the-debug-hud.md) |
| [src/shortcuts/](../../src/shortcuts/), [src/theme/](../../src/theme/), [src/styles.css](../../src/styles.css) | the key router (`router.ts` — the one listener, `route.ts` — the pure decision, `coreSurfaces.ts` — the core surfaces, `useSurface.ts` — modals, `keymap.ts` — the rows and the cheatsheet's source), the token maps and built-in themes, all styling | [16](16-shortcuts-tests-and-styling.md) |
| [src/agent/](../../src/agent/), [src/worker/](../../src/worker/) | the agent tools + wiring (the gateway's webview half) and the worker wiring + workers store | [17](17-agents-and-automation.md), [03](03-the-desktop-shell.md) |
| [src/utils/](../../src/utils/) | `newId`, file-name / format helpers, downloads | [05](05-state-controller-and-storage.md) |
| [src-tauri/src/](../../src-tauri/src/) | `main.rs` (window, plugins, keychain), `closing.rs` (the close handshake), `gateway.rs` (the MCP server), `supervisor.rs` (the worker table) | [03](03-the-desktop-shell.md), [17](17-agents-and-automation.md) |
| [src-tauri/tauri.conf.json](../../src-tauri/tauri.conf.json), [src-tauri/capabilities/default.json](../../src-tauri/capabilities/default.json), [src-tauri/Cargo.toml](../../src-tauri/Cargo.toml), [src-tauri/build.rs](../../src-tauri/build.rs) | the window and bundle config, what the webview may ask Rust for, the cargo workspace (app + media-worker) | [02](02-build-run-and-ship.md), [03](03-the-desktop-shell.md) |
| [src-tauri/workers/media-worker/](../../src-tauri/workers/media-worker/), `src-tauri/binaries/` | the Rust worker crate (file hashing, meta probes) and the built binary Tauri bundles as `externalBin` (git-ignored) | [03](03-the-desktop-shell.md), [13](13-the-library.md) |
| [src-tauri/python/](../../src-tauri/python/) | `worker/broll_worker.py` (the Python worker script, a bundle resource: two runner lanes, transcription, waveforms) and `requirements.txt`; the venv is made by a script, never committed | [12](12-local-models.md), [03](03-the-desktop-shell.md) |
| `src-tauri/gen/`, `src-tauri/target/`, `src-tauri/icons/` | files Tauri and cargo generate, and the app icons — not hand-edited | [02](02-build-run-and-ship.md) |
| [scripts/](../../scripts/) | `verify.sh` (the full gate), `build-worker.mjs`, `setup-python.mjs`, `check-theme-tokens.mjs` + `theme-literals.baseline.txt` (the theme gate), `sync-skills.mjs` (plugin docs → `.claude/skills/`), `scaffold.mjs` (a new plugin skeleton) | [02](02-build-run-and-ship.md), [16](16-shortcuts-tests-and-styling.md) |
| [scripts/perf/](../../scripts/perf/README.md) | the canvas gate: `canvas-bench.mjs` (the benchmark, `--assert` against `thresholds.json`), `smoke.mjs` (the click-level smoke), `zoom-glitch.mjs` (the GPU-memory probe), the shared harness and judge, the reference results `out/baseline-v2.json` and `out/release.json` | [02](02-build-run-and-ship.md), [16](16-shortcuts-tests-and-styling.md) |
| [tests/](../../tests/) | the vitest suites (Node, `fake-indexeddb`), `setup.ts` (arms the provider for every suite), `fixtures/`, the snapshot files, the gate tests named below | [16](16-shortcuts-tests-and-styling.md) |
| [examples/plugins/](../../examples/plugins/) | `storm-theme/` — a shippable third-party plugin (folder and .zip), also the loader's test fixture | [04](04-the-kernel.md) |
| [docs/architecture/](./) | this guide | [00](00-start-here.md) |
| [docs/handbook/](../handbook/index.md) | the platform reference the Docs Hub renders inside the app (commands, events, runs, media plane, node types, plugins, settings, theming, the gateway, workers, providers, Inspector, colour, Navigator, sidebar) | [15](15-settings-terminal-processes-docs-hub-and-the-debug-hud.md) |
| [docs/design/](../design/) | design notes; the Docs Hub indexes them as "Design notes" | [15](15-settings-terminal-processes-docs-hub-and-the-debug-hud.md) |
| [.claude/skills/](../../.claude/skills/) | the assistant's skills: hand-written ones (`bcv-kernel` holds the invariant ledgers, `bcv-plugin-author`, `bcv-docs`, `bcv-verify`) and the auto-mirrored plugin docs (`bcv-plugin-<id>`) | [15](15-settings-terminal-processes-docs-hub-and-the-debug-hud.md) |
| [a.json](../../a.json) | a sample Documents-tab line export (the `H1-L1` hook shape) kept for reading | [14](14-documents-and-prompts.md) |

### The invariant families

**Kernel invariants I1–I14** (verbatim ledger: [invariants.md](../../.claude/skills/bcv-kernel/references/invariants.md)):

- **I1** Browser mode keeps working: the kernel is DOM-optional and Tauri-optional; desktop-only features feature-detect, never crash.
- **I2** The desktop build works: OS file drop, the Import picker, asset-protocol playback.
- **I3** `tsc --noEmit` passes.
- **I4** Every vitest suite passes; assertions may move, never silently weaken; vitest runs in Node.
- **I5** Undo: one user action = one snapshot at the doorway; background patches never snapshot. A run's outcome is not a user edit: undo and redo keep every restored card's current `lastRun` and the keys its settle wrote (`carrySettled`).
- **I6** Autosave: only a content change bumps `rev`; the save scheduler writes 1.5 s after the last change and never later than 10 s after the first unsaved one, a view-only move 8 s after the last move, never during a gesture or a canvas opening, inside an idle slice, one save at a time; it flushes at once on a canvas switch, leaving the project, the page hiding and the window closing (the Tauri close handshake); nothing changed = nothing scheduled.
- **I7** Existing IndexedDB data loads; every `CanvasDoc` shape change bumps `SCHEMA_VERSION` with a migration and a test; a version mismatch restamps and normalises, never rejects.
- **I8** Generation works in both engine modes; the placeholder is the test default, the provider the app default; failures stay loud.
- **I9** Performance: at most one hover `<video>` per surface plus one editor and one fullscreen; a bounded ingest queue; every `<video>` mount reports to the slot registry. On the canvas only the cards and arrows in view are mounted, each its still unless live; the level of detail is one class (`lod-low`) entering below 0.25 and leaving above 0.32 of the *settled* zoom; the viewport is one compositor layer only while it moves; a card's hover video starts after a 150 ms hover intent and shows on its first decoded frame.
- **I10** Project scoping: canvases and documents per project; the Library and Prompts are global; deleting a project cascades.
- **I11** The media plane: bytes are written once and referenced by handle; one object URL per key per session; disk media streams and is never `fetch()`ed whole for display; events and commands carry handles, never Blobs; a tab switch does zero media work.
- **I12** All user-initiated mutations flow through `dispatch()`; the direct writers are named: a run's outcome (`settleNodeRun` / `settleNodeRuns` / `patchNodeAnywhere`, `placeOnCanvas`), background patches through `queueNodePatch`, layout writes without a snapshot, per-pointer-move changes, selection-only changes, the viewport.
- **I13** Citizenship: every log line, run and error is attributable — `pluginId` is stamped by the SDK, not by author diligence; the kernel guarantees a run's lifecycle even if the plugin does nothing.
- **I14** Docs currency: the Docs Hub, this guide and `.claude/skills/` reflect reality after every change.

**Feature invariants I15–I20** (standing rules in [CLAUDE.md](../../CLAUDE.md)):

- **I15** Nothing provider-specific outside the provider's plugin folder: no provider names, wire ids or model ids in core (`tests/providerIsolation.test.ts` is the gate; a whitelist row needs a written reason).
- **I16** Trim, speed and colour grade are parameters on `node.data`; stored bytes never change; graded pictures are an in-memory LRU, never the blob store.
- **I17** One decoder and one WebGL renderer app-wide (the Inspector, fullscreen and grading share the single video slot; the Studio preview may hold two decoders across a transition — the named amendment).
- **I18** Every new control dispatches a schema'd, agent-visible command.
- **I19** One drag = one snapshot: `onInput` is a no-snapshot live value, `onCommit` is the command.
- **I20** An unknown node type renders a data-preserving placeholder, never a crash.

**Harness rules** (standing rules in [CLAUDE.md](../../CLAUDE.md), listed with their reasons in [chapter 19](19-the-harness.md)): a canvas drawn from a plan refuses every `structural` command; a `risk: "spend"` command runs only inside an amount a person approved; only a person approves a take, passes a gate, confirms the script, switches trust or accepts knowledge; a check that did not run is NOT_CHECKED, never PASS; the harness plugins talk only through commands and hub events.

**Canvas invariants G, S and K** (the second table of [invariants.md](../../.claude/skills/bcv-kernel/references/invariants.md)):

- **G — node geometry is declared.** A node type's manifest declares its card (`ui.size`, `ui.header`, `ui.status`, required of every bundled type); `src/canvas/createNode.ts` is the only writer of a node's `width` / `height` / `measured` / `handles`; in memory `measured` mirrors the declared box and `handles` come from the same `portLayout` that places the DOM ports; neither is saved. No re-measure, no edge remap, no CSS card size, and nothing assumes a card is in the DOM.
- **S — live run state is never stored; one terminal writer.** A card's live state lives only in the run registry; how its last run ended is `node.data.lastRun`, written only by `settleNodeRun` / `settleNodeRuns` on the canvas captured when the run started; every canvas load and save runs on the canvas lane; no node data carries a status word.
- **K — one key owner per event.** A pointer-routed key (plain Space) belongs to the surface under the pointer; every other key to the active surface (the root of the last pointerdown or focusin); the walk is owner → its declared `extends` → the tab → `app`, never a sibling; only `src/shortcuts/router.ts` listens to keys; every modal pushes a key table.

Corner cases C1–C30 live in [corner-cases.md](../../.claude/skills/bcv-kernel/references/corner-cases.md); the ones every chapter meets are C1 (browser mode), C2 (StrictMode runs effects twice), C9 (event storms — throttle canvas subscribers), C11 (HTML5 drag-and-drop is dead inside the app on Windows), C22 (vitest is Node), C23 (agent and plugin security), C24 (the media golden rules), C29 (a throwing plugin is contained) and C30 (secrets hygiene).

## Decisions

### The shape of the program

| Decision | Why | What we rejected |
| --- | --- | --- |
| The program is one web page (TypeScript + React) inside a native window (Tauri on WebView2). | One codebase draws everything; the same page runs in Chrome for development and in Node for tests; WebView2 is already on every Windows 10/11 machine. | A native UI toolkit (two codebases, no browser dev loop); shipping a whole browser inside the installer. |
| The Rust shell is deliberately thin: window, asset protocol, dialog + fs plugins, the keychain, the gateway, the worker supervisor, the close handshake. | Everything else lives in the page so browser mode stays whole (I1) and the logic is testable without Rust; the shell changes rarely and is reviewed by hand (`cargo clippy -D warnings`). | Media processing in Rust (a second language for every feature); ffmpeg anywhere in the app. |
| A small kernel; everything else a plugin or a thin core layer. | One command bus, one event hub, one run registry and one plugin host give the app one action log, one undo rule, one Terminal, one Processes tab, one Docs Hub and one agent surface. | A modular monolith of shared stores (any file could change any store; nobody could say who did what). |
| The kernel imports nothing from React, React Flow, Tauri, zustand or an app folder; every app-side reader and writer is injected (`kernelWiring.ts`, `hostWiring.ts`, `mediaWiring.ts`, `historyWiring.ts`, `nodeOutcomeSink.ts`). | The kernel must run in Node and in a browser tab; the gateway and the plugin host talk to the same object. `tests/kernelImports.test.ts` greps every runtime import. | A kernel bootstrap that imports the app; kernel modules reading a store "just this once". |
| UI contributions are opaque values in kernel registries; `appStore.view` is a string validated by `view.set` at runtime; the literal audit is a test. | The kernel may not know React; the compiler cannot audit a plugin's string ids (C20), so a test does. | A branded `TabId` type (the compiler still could not check a plugin id). |
| `KernelApi` (`dispatch / on / getRuns / cancelRun / getSnapshot`) is assembled by injection; `system.snapshot` serves the same snapshot to agents. | One object for the agent router, the plugin host and the tools; a command gives the snapshot a production caller and a test. | A kernel that reads the stores itself. |
| Every shape the kernel exchanges is a zod schema in `src/kernel/protocol/` with `.describe()` on every field; the library is zod 4. | One source of truth for params, results, manifests, handles, the node UI contract and the wire; zod 4's `toJSONSchema()` produces what `describe_command` hands an agent. | zod 3 plus a JSON-Schema add-on; hand-written parameter docs. |
| Schema first: UI, commands, docs and tests derive from the schemas (`AdjustSchema` owns every slider range; `editSchema.ts` owns trim / speed; manifests own ports, card sizes, status rules and dock buttons). | A range or a size typed into UI code drifts from the schema that validates it; a grep test forbids it. | Ranges, enums and card sizes spelled in components. |
| Sections, not branches: the Inspector, the Settings tab, the left dock and the card menu are lists of registered sections with `appliesTo` rules. | A new node type or plugin adds a section without editing the panel; the panel never type-checks a node. | `if (node.type === …)` chains in panels. |
| Performance is the core requirement: precompute, show a loading veil rather than a frozen picture, never let heavy work touch the UI thread, and judge every claim with a measurement (the HUD, the canvas gate). | The product must feel like Blender — heavy work never freezes the picture; a guess about a lag is usually wrong. | Blocking work behind a spinner; optimising without a number. |

### The canvas engine

| Decision | Why | What we rejected |
| --- | --- | --- |
| Keep React Flow and draw every card as a culled still: React Flow mounts only the cards and arrows in view, each a cheap still picture unless it is live. | Measured at 400 cards, release build: pans 22.5 fps with 3 s of lag (every card mounted, a live component each) → 165 fps with 1-3 ms of lag; the cold open painted in 7.25 s → 0.13 s. Every React Flow behaviour (drag, snap, box select, connections, touch) keeps working. Culling alone fell to 48 fps with 330 ms stalls when zoomed out, and stills alone stopped near 100 fps, so both are built. | A single-canvas scene renderer: about 6-9 weeks, React Flow removed from 40 files, every node type drawn twice (a painter plus the live DOM), canvas text with no selection or accessibility, and under software raster at 2x it collapsed to 16-22 fps where the DOM stills hold 57-60 fps. |
| One graph index (`canvasIndex`) is the first subscriber of `canvasStore`; it classifies every write as geometry, selection or structure, rebuilds only on structure and notifies only the ids whose facts changed. Cards read `useNodeFacts(id)`; no component selects over `s.nodes`. | A whole-graph selector per card makes one drag frame cost O(N²) (each card scans every node or edge). Measured at 400 cards, release build: a 2 s drag's script time 1673 ms → 454 ms with the index, and 0 index builds during the drag. A selector gate test with no allowlist keeps it that way. | Memoised selectors per card (still O(N) each, N times); an allowlist for "just this panel". |
| Node geometry is declared by the manifest and written only by `createNode` / `withGeometry` / `normalizeNodes`; `measured` mirrors the declared box in memory and is never saved. | React Flow needs no measure to draw an edge, so every arrow draws on the first frame, culled card or not, and no code waits for a card to mount. | Re-measuring cards (`updateNodeInternals`) and remapping edges after every change; a size literal per creator (eight creators wrote eight sizes). |
| Far zoom shows flat colour tiles: `lod-low` enters below 0.25 and leaves above 0.32 of the settled zoom, written as one class on the React Flow root, and React Flow gets no arrows while low. | Measured: all 450 cards as colour tiles 152 fps against 126 fps with every picture decoded; a flip written by React re-rendered every card; arrows off at fit-all took the dev build 76 → 126 fps. | Pictures at far zoom (a future overview layer if ever wanted); a React context for the level. |
| The viewport is one compositor layer only while it moves (`is-moving`, with a plate around the whole graph), only on a GPU, and the layer is remade once a single gesture zooms out more than `driftFor(windowDevicePx())` times; windows denser than `HINT_MAX_DEVICE_PX` (10 Mpx) never get it. | Without it every zoom frame re-rastered the pane (worst frames 55-115 ms); with it zooms run at 164 fps. A permanent layer keeps its raster scale, so a long zoom-out asked the GPU for gigabytes of tiles: 197 out-of-memory signals in one sweep at 400 cards and 2x, and the Inspector and tab strip flashed black; with the bound, 0 signals at 2x, 2.5x and 3x for one heavier frame (60-97 ms) per deep zoom-out. | A permanent `will-change` on the viewport; the hint under software compositing (pans 57 → 24 fps there). |
| One status standard: live run state only in the run registry; `node.data.lastRun` written only by `settleNodeRun` / `settleNodeRuns` on the canvas captured at run start; every surface draws through one presentation. | A status word written into node data reached only the open canvas, was lost after a tab switch, rode undo snapshots back as a "working" card, and outlived the app as a card stuck at "generating"; a constant word stood in for "is this media usable". | Status words in node data; a per-surface reading of run state. |
| One key router with one owner per key event, chosen by where the user is (the surface clicked last; Space: under the pointer). | Two components listening to one key both fired (Backspace on the strip AND the cards); each modal checked the others by hand. A pure routing function makes every case a Node test. | Listeners per component ordered by `stopImmediatePropagation`; "the first registered wins". |
| One media scheduler and one card media layer: thumbnails (480 px) and waveforms (640 floats) are made once, kept in the blob store, and drawn by `CardPicture` / `CardMedia` / `CardWave` on every surface. | Every card decoded its 1280 px poster and every sound card fetched and decoded its whole file at mount; a hover swapped the poster for a video before its first frame (5-7 blank frames → 0). | A decode per card mount; a per-URL waveform cache thrown away at every launch. |
| The save scheduler writes 1.5 s after the last change, never later than 10 s, never mid-gesture, inside an idle slice; every canvas load and save runs on one canvas lane. | A debounce without an upper bound could delay a save forever; a save in the middle of a pan cost frames; an outcome settling a closed canvas could interleave with an open or a save of the same document. | A plain debounce; awaiting saves inside gestures; unordered IndexedDB writes. |
| The hidden canvas tab stays mounted and hides with `visibility`, never `display: none`. | A display flip sized every card 0 → real and React Flow re-measured all of them on the way back; with visibility the return re-measures nothing. | Unmounting the canvas per tab; `display: none`. |
| Smoothness is judged on the release build (the HUD's PROD badge) by the canvas gate in `scripts/perf/`, against `out/baseline-v2.json`. | React's development build is much slower on a populated canvas (measured at 400 cards: fit-all pan 126 fps in dev, 158 fps in the release build). | Judging from `tauri dev`; judging by eye. |

### Commands, events, runs, undo

| Decision | Why | What we rejected |
| --- | --- | --- |
| One command bus for every user action; each command is a zod-schema'd `CommandSpec` with an undo mode, an availability guard and an agent-visibility flag; failures are values (`ok: false`), never throws across the bus. | One door means one action log, one undo rule, one Terminal narration and one agent surface; a machine can call what a human clicks. `tests/commandGate.test.ts` forbids a `.tsx` file calling a doorway directly. | Components calling store actions for user actions (invisible, unloggable, unreachable by agents). |
| The named direct writers stay direct: a run's outcome through the one terminal writer, background patches through the patch queue, per-pointer-move node changes, `setViewport`, selection-only changes. | They are not user intentions; routing them through the bus would flood the log (C9) and snapshot data arriving. | "Everything through the bus". |
| Background writers (a probe, a poster repair, a preview's duration stamp) call `queueNodePatch` with the canvas captured when their work started; the queue lands a frame's patches in ONE store write; a patch for a canvas that is not open goes to its stored document. | Per-card writes from background work cost a store notification each and could land on the wrong canvas after a switch. | `updateNodeData` from background code; dropping a patch for a closed canvas. |
| Undo modes are `none`, `boundary` (the bus snapshots before the handler) and `internal` (the handler snapshots once, only on a real change); one user action = one snapshot; background patches never snapshot (I5). | Ctrl+Z must undo what the user did, never "a thumbnail arrived"; a multi-node paste is one step. | One snapshot per node; snapshotting hydration. |
| A drag is one snapshot: the live value lives in `useLiveEdit` (or the gesture's own local offset), the commit dispatches the command (I19). | Undo after a slider drag restores the pre-gesture value in one step. | A store patch per `onInput` (N undo steps per drag). |
| Ctrl+Z goes through `history.undo` and the history-provider registry, following the active key surface; the canvas and the Studio timeline each own their past / future. | Two surfaces with their own documents cannot share one undo stack; the surface you clicked last is the one you mean. | A key wired straight to `canvas.undo`. |
| The event hub is one typed bus with a catalogue of core names (`namespace.noun`); payloads must be plain JSON — no Blobs, no node arrays, no secret-looking keys (a non-empty `token` / `apiKey` / `password` value throws in dev). | Events are read by the Terminal, the log bridge, plugins and agents; bytes and secrets must not be able to ride them. | Ad-hoc callbacks between slices; a full structured-clone check. |
| Every unit of work is a run with a kernel-guaranteed lifecycle that begins queued and starts when the work really begins; cancel is an `AbortSignal`; "unresponsive" is a stored flag, never a status; finished runs and the action log persist per project (2000 each, FIFO) through an enqueue-serialised, error-swallowing service. | Runs are visible and cancellable in one place, and a task behind a busy worker reads "Queued · 1 ahead" instead of a false "Running"; dispatch never waits on IndexedDB; history failing never breaks the app. | Per-feature spinners; runs that start themselves; per-entry writes on the hot path. |
| Agent reads bypass the bus (no action-log spam); agent mutations dispatch with `source: "agent"` (the ⚡ badge); non-`agentVisible` commands are refused at the tool layer. | A polling agent must not bury the user's actions; deleting user data and seizing the screen stay human. | Reads through the bus; enforcing agent visibility inside the bus. |
| A recipe replays N commands as N snapshots; `recipes.save` refuses secret-masked steps. | Each step is a real user action with its own honest undo; a recipe must not carry a secret. | One snapshot per recipe (needs batch-snapshot machinery nothing else has). |

### Plugins versus core

| Decision | Why | What we rejected |
| --- | --- | --- |
| A plugin reaches the app only through one `PluginContext`; the host tracks every registration and removes it on deactivate; a throw in `activate`, a handler or an executor is narrated and contained (C29). | Disable must really disable; the app never white-screens because of a plugin. | A ctx that exposes the bus and hub raw; a host in app code (untestable in Node). |
| Registrations live in `activate()` via arm functions that return disposers — never at module evaluation. | A plugin registered at import time keeps working when it is switched off: its Settings section vanishes while its node types still run. | Module-evaluation registration with a disable check inside. |
| Manifests are JSON data; code (live and still bodies, predicates, executors) is referenced by id and registered beside the manifest. | `nodes.describe`, the Docs Hub and the consent screen exchange manifests; functions do not serialise. | Functions inside manifests. |
| Trust is host-decided provenance, never a manifest field; the camelCase `namespace` prefixes every command, event, key surface and node fact a plugin registers. | A `plugin.json` read off disk must not be able to claim `core`; names must fit `namespace.verbObject`. | `trust` in the manifest; deriving the namespace from the kebab id. |
| Tabs, panels (`canvas-right`, `shell-bottom`, `canvas-bottom`), overlays, node types, data types, themes, settings, settings sections, Inspector sections, sidebar panels, key surfaces and modals, node facts, card-menu rows and Inspector previews are registry contributions; `TopBar`, `BrollCanvasApp`, `FlowCanvas` and `appStore` hold no literal list. | The shell renders registries, so a plugin's tab or panel is a first-class citizen and a disabled plugin leaves no trace. | Literals in the shell for "our own" tabs. |
| The bottom dock renders only node-type manifests' `ui.dock` declarations; the cursor tools live in the zoom pill (`CursorTools.tsx`), which nothing hides. | Cursor tools are not node types; every node button comes from a manifest (the characterization test greps the dock file); the strip under the canvas may hide the dock but never the tools. | Hand-listed dock entries; tools inside the dock. |
| The bundled tabs are plugins too (dogfooding), switchable off in Settings; the Settings plugin is essential and refuses to switch off. | The host is proven on our own tabs before a third party uses it; someone must be able to switch a plugin back on. | A privileged core path beside the plugin path. |
| The Studio is the reference plugin: every kernel interaction through the public `ctx`, zero kernel singletons; the pool comes only from `ctx.media.pool()`; its app-layer imports are named in its docs. | A third-party bundle can only reach `ctx`, so the reference must prove `ctx` is enough — and say honestly where it is not. | Claiming "only the public context" while importing app code. |
| The Library is a core plugin behind a seam (`src/state/libraryAccess.ts`, an empty default filled on activate, cleared on deactivate); nothing outside its folder imports it. | Documents, the rename mirror and the fullscreen viewer need the Library without core depending on a plugin's files (`tests/library.plugin.test.ts` greps). | Core importing the plugin directly. |
| gen-kit is a library folder under `src/plugins/`, not a registered plugin; provider plugins register node types through its factory and its `gen.*` commands stay on the core bus. | The generation feature is shared by every provider; moving `gen.*` into a plugin brings no user-visible gain. | Plugin-ifying the kit. |
| Provider-specific code lives only in its provider plugin (I15): core spells no provider name, wire id or model id; every model question is answered by the catalog from the ACTIVE provider's `models.json`; core offers a provider's doors by `commandTitle()` / `hasCommand()`. | A second provider must be "copy the folder, swap the client and the catalog"; a disabled provider must leave no button. | A kit-side provider literal; provider fields on cards. |
| Installed plugins live under `<appData>/plugins/<id>/` behind a PER-VERSION consent screen (accepted and declined versions are both remembered); bundles import lazily from a blob URL. | No plugin code runs before consent; a new version may ask for more; a user who said no is not nagged. | Consent once per id forever; importing through the asset protocol at registration. |
| Installed plugins are full-trust behind consent, and the consent screen and handbook say so plainly (C23); an installed node type without a declared card renders inside the legacy frame. | A sandbox we do not have would be a false promise; an older plugin keeps working without the node-shell contract. | Pretending contributions are contained; refusing older node plugins. |
| A plugin's docs are `docs/index.md` in Agent-Skills format; the Docs Hub renders them from marked tokens (never `innerHTML`); the pre-commit hook mirrors them into `.claude/skills/` — edit the plugin's docs, never the mirror. | One file serves the plugin folder, the in-app Docs Hub and the AI assistant. | Hand-written skill copies; `dangerouslySetInnerHTML` plus a sanitiser. |
| A plugin-owned database is opened through `ctx.databases.open` and must be named `broll-<pluginId>…`; it joins the factory reset at once. | The reset must delete exactly every database; a name proves ownership. | Plugins opening IndexedDB by hand. |
| New plugins start from `scripts/scaffold.mjs` and sign the citizenship contract: pluginId-stamped logs, kernel-guaranteed run status, docs in the Hub. | The SDK stamps the id, so an author cannot forget it (I13). | Trusting author diligence. |

### Media

| Decision | Why | What we rejected |
| --- | --- | --- |
| Bytes are written once (the blob store or the disk); everything else passes a `MediaHandle` (`blob` / `file` / `ephemeral`); events and commands never carry Blobs. | Copies multiply memory and lose identity; a handle is a JSON value an event, a recipe and an agent can carry. | Blob copies between slices; bytes in event payloads. |
| One object URL per key per session, never revoked. | Revoking on unmount forces a storage re-read and a new URL every time a card leaves the view, a pile or a tab; never revoking is why the app feels instant. Size is instrumented. | Revoke on unmount; a URL per component. |
| Disk media streams through the asset protocol; nothing `fetch()`es whole media for display; the named exceptions (an upload's bytes, hashing, export) are logged decisions. | A gigabyte of clips must not enter JavaScript memory to be shown. | Reading files into blobs for playback. |
| Decoders are scarce: one hover `<video>` per surface, one fullscreen, one editor; `MediaView` is the one preview box and yields its `<video>` only to the fullscreen viewer and a hidden tab; the video-slot registry counts every mount (I9, I17). | WebView2 has a small decoder budget; a hover preview that takes the slot restarts the clip the user is watching. | A `<video>` per card; a second preview element. |
| One WebGL2 grade renderer app-wide, leased by `claim` / `release`; `stats().gradeContexts` must read 1. | Contexts are scarce and a second one duplicated the maths. | A canvas per preview. |
| Trim, speed and grade are `node.data` parameters; stored bytes never change; graded pictures are an in-memory LRU (I16). | Non-destructive editing keeps the source, the sequence and the export honest. | Re-encoding on edit; graded pictures in the blob store. |
| Preview = export by construction: the grade maths is baked into one 33³ LUT that the renderer and the export share; changing the maths is ask-first because a test pins it. | Two shaders would drift. | CSS filters (cannot be exported); a separate export shader. |
| No ffmpeg, ever: the Studio export records the preview's compositor in real time with `MediaRecorder` (MP4 else WebM) or mixes audio offline to WAV. | The app ships no native media toolchain and the export is what the user saw. | Bundling ffmpeg. |
| A generated video's poster is proven before it is stored; every picture is written through `storePicture` (the bytes, their URL, the 480 px thumbnail) and drawn through `CardPicture` (a failure paints the average colour); a poster sweep reads keys only on every canvas open. | A broken-image glyph or an endless spinner is a bug the user sees first; one writer keeps the thumbnail and the poster in step. | Trusting the provider's thumbnail; an empty poster; a writer per feature. |
| A playhead is a clock (`clocks.inspector`, `clocks.transport`, `clocks.hover`), never React state and never a store written per frame. | Measured: the Inspector playing a clip wrote the store about 165 times a second, so every subscriber woke per frame; as a clock it makes at most 2 writes a second. | A playhead in a store; a component re-render per frame. |

### Persistence, settings and data

| Decision | Why | What we rejected |
| --- | --- | --- |
| Storage is one `StorageAdapter` (nine methods plus optional fast paths: key listing, key checks, batched reads); the default is IndexedDB (`broll-canvas`: canvases, their metas, the workspace index, the `posters` blob store) with one memoised connection. | A test or an alternate backend swaps one object; a 500-file drop must not open a connection per write; the tab strip lists metas without reading a whole document. | Direct `idb` calls from components. |
| `APP_DATABASES` plus the plugin-registered names is the one list a factory reset deletes; every memoising opener registers a closer; "blocked" is reported, never mistaken for done. | A hand-typed reset array misses a database sooner or later; a delete against an open handle silently fails. | Hand-typed arrays; treating blocked as success. |
| A saved-shape change bumps `SCHEMA_VERSION` with a migration and a test in the same commit; a mismatch restamps and normalises, never rejects; a migration never invents fields (stamp-only where nothing changes); the one rewriting migration moves the old status words into `lastRun` and drops nothing. | Old canvases must keep loading forever (I7). | Refusing old documents; a migration that fills in guesses or drops error text. |
| What React Flow keeps for itself (`selected`, `dragging`, `measured`, `handles` …) is never document data: `serialize()` strips it and every load strips it again. | Session state in a save made every selection an autosave and carried stale measurements between sessions. | Saving React Flow's node objects as they are. |
| Never delete user data without asking; data deletion is ask-first. | The user's clips and canvases are the product. | Cleanup "for tidiness". |
| Canvases and documents are project-scoped; the Library and Prompts are global; deleting a project cascades (I10). | A library of clips outlives any one project; a project's canvases do not. | Everything global; everything per project. |
| Settings are declared in manifests and stored by the kernel service; secrets go only through `secrets.set` — the OS keychain in Tauri, a warned unencrypted fallback elsewhere; a secret never rides an event, a log, a snapshot or "Copy for AI"; the action log masks by key NAME (C30). | The browser demo has no keychain and must still work honestly; a parameter named `value` would land in the log in clear. | Secrets in the environment; a per-command redaction list. |
| The webview never reads the environment. | An environment reader is a generic secret leak. | An `env_var` command. |
| A money-path setting is `dangerous`: setting its dangerous value needs a typed confirm word and only the Settings tab may do it; test mode is on by default. | Spending credits by accident is the worst outcome a setting can have. | A plain toggle; a provider that defaults to live spending. |
| A viewport move does not bump `rev`; the save scheduler writes a view-only move 8 s after the last move, and a content save carries the view. | Panning must not count as a change; someone who navigates in short gestures is never interrupted by a save. | Autosave on every pan frame; a view save after the first move. |

### Safety and processes

| Decision | Why | What we rejected |
| --- | --- | --- |
| The webview can never run a program: workers are spawned FROM RUST (`tokio::process`), zero capability entries; the Python interpreter is discovered by Rust (a `python/.venv` next to the exe, in the resources, or the repo in debug — or `PYTHON_WORKER_EXE`), never a PATH python, never a path the webview names (C23). | A webview that can name an executable can run anything. | `tauri-plugin-shell`; a `python.interpreter` setting. |
| The worker wire is NDJSON whose authority is `src/kernel/protocol/worker.ts`; worker traffic rides Tauri events (`worker://event`, `worker://metrics`), never the hub; the one hub summary is `worker.statusChanged`; the media-worker hash must stay byte-identical to the in-page hash (pinned two-language fixtures). | The hub is app state, not a firehose; the browser build must produce the same ids as the desktop one (I1). | Worker chatter on the hub; two hash algorithms. |
| The gateway listens on 127.0.0.1 only with a bearer token minted per launch and shown only in Settings → Agent; gateway traffic rides Tauri events, never the hub; `token` is a poisoned hub-event key by design. | The token is the single gate to every agent-visible command; it must never land in a log, an event or a store. | A network address; a stored token; a hub event named for the gateway. |
| Closing the window waits for the last save: Rust holds the main window's close, the page flushes and answers, or the window closes after a 4 s grace. | WebView2 does not reliably finish an IndexedDB write while the window is closing; a hung page must still never keep the app open. | Relying on `pagehide`; a page-side close handler that needs a window-destroy permission. |
| Boot steps are contained; a plugin that throws is marked `failed` and the next one activates; a render crash lands in the Terminal through `ErrorBoundary` (canvas, tabs). | The app must reach a usable state with defaults and tell the user why something is missing. | Failing loud and stopping the boot. |
| HTML5 drag-and-drop is banned inside the app; every internal drag is a pointer-ghost drag (C11). | Tauri's OS drop handler — the source of real file paths — swallows HTML5 drag events on Windows. | HTML5 `draggable`; a drag-and-drop dependency. |
| The canvas stays mounted (hidden) across tabs; a tab switch performs zero media re-reads and zero re-probes (I11), and the hidden canvas paints nothing and takes no click. | React Flow keeps its state; the URL and probe caches make switching free. | Unmount and re-mount per tab. |
| Ingest, generation and media jobs run through bounded queues; the HUD's `busy` cell says JS-bound or GPU-bound before anyone guesses at a lag. | Dropping 500 files or running four generators must not start 500 decoders; twenty cards blurring the canvas on every pan frame ran at 8 fps, and only a measurement found it. | Unbounded fan-out; guessing at a lag. |

### Gates and documentation

| Decision | Why | What we rejected |
| --- | --- | --- |
| `npm run check` (type-check, vitest, the theme-token gate, the skills-mirror check) runs before every commit through the pre-commit hook; `npm run build` before ending a session; a Rust-touching commit runs `cargo check && cargo clippy -- -D warnings && cargo test` by hand (`verify.sh` runs them all). | The gate catches drift where it starts; cargo in the hook would make every commit minutes long. | cargo in the pre-commit hook; no Rust gate. |
| A change to the canvas runs the click-level smoke (`scripts/perf/smoke.mjs`, exit 0); a performance claim runs the release-build bench with `--assert`. | The bench and the smoke measure what a person notices (frames, lag, blank frames, a missing ring), which a unit test cannot see. | Performance claims without a run. |
| Vitest runs in Node: kernel code never touches the DOM or Tauri directly (C22). | The kernel's tests need no browser; a DOM dependency in the kernel is a design bug. | jsdom for kernel tests. |
| Every new colour is a token in `:root` + `DEFAULT_TOKENS`; the theme gate refuses a raw literal below `:root` beyond the ratcheted baseline. | Themes are token maps; a stray literal is a theme bug. | Raw colours in components. |
| Docs stay current with every change (I14): this guide, the handbook, the Docs Hub content, `.claude/skills/`, `CLAUDE.md`; code wins over docs; history lives only in `CHANGELOG.md`. | Stale docs are worse than none for a reader who trusts them. | A docs pass "later". |
| Ask-first: provider wire or test-mode changes, data deletion, security posture (ACL, gateway auth, secrets), new dependencies, changing an invariant, skipping a gate. Everything else is decided and recorded in a decisions table. | The money path, the user's data and the security model are the owner's calls. | Deciding everything autonomously. |
| Small commits `<area>: <what> (<why>)`. | The log must explain itself. | Batch commits. |

## Rules that must hold

- Every user-initiated mutation goes through `dispatch()` (I12); a new control is a schema'd, agent-visible command (I18).
- One user action = one snapshot; background patches never snapshot (I5, I19); a background writer calls `queueNodePatch`, never `updateNodeData`.
- `src/kernel/` imports nothing from React, React Flow, Tauri, zustand or an app folder (`tests/kernelImports.test.ts`).
- Media travels as handles; bytes are written once; events and commands never carry Blobs; nothing `fetch()`es whole media for display; one object URL per key per session (I11, C24).
- No component selects over `s.nodes` / `s.edges` except FlowCanvas's React Flow binding; cards read the graph index by id (`tests/canvasSelectors.gate.test.ts`).
- A card's box and ports are declared by its manifest and written only by `createNode.ts`; nothing assumes a card is in the DOM (G).
- No node data carries a status word; a card's live state is read from the run registry; `lastRun` is written only by the one terminal writer; every canvas load and save runs on the canvas lane (S).
- Only `src/shortcuts/router.ts` listens to keys; a new key is a binding on a surface; a modal pushes a key table (K).
- Tabs, panels, overlays, themes, settings, node types, data types, sections and key surfaces are contributions through `ctx`; a plugin registers in `activate()`, never at module evaluation; a throwing plugin is contained (C29).
- Nothing provider-specific outside the provider plugin (I15); the catalog answers every model question.
- Secrets never ride an event, a log, a snapshot or a store (C30); the gateway token is shown only in Settings → Agent.
- The webview never runs a program and never reads the environment; workers are spawned from Rust (C23).
- A saved-shape change bumps `SCHEMA_VERSION` with a migration and a test (I7); never delete user data unprompted.
- Browser mode keeps working (I1); vitest is Node (C22); `npm run check` is green before every commit (I3, I4).
- Docs reflect the code after every change (I14); a stale path in a doc is a bug.
- Performance rules hold: one hover `<video>` per surface, bounded queues, culling and the settled LOD, no per-frame store writes for a gesture or a playhead, one decoder + one renderer (I9, I17); smoothness is judged on the release build.

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src/BrollCanvasApp.tsx](../../src/BrollCanvasApp.tsx) | The root component: the module-load installs (log bridge, key router, zoom guard, media jobs), the boot steps, the app shell layout (top bar, the hidden-able canvas view, tab strip, left dock, canvas, plugin panels, shell bar, popups, HUD). |
| [src/BootSplash.tsx](../../src/BootSplash.tsx) | `BOOT_STEPS` and the boot overlay that takes over from the static splash in `index.html`. |
| [src/kernel/kernel.ts](../../src/kernel/kernel.ts) | `KernelApi` and `KernelSnapshot` — the one object agents, the host and the gateway talk to. |
| [src/kernel/commands/bus.ts](../../src/kernel/commands/bus.ts) | The command bus pipeline (lookup → availability → zod → snapshot → handler → result check → events → action log). |
| [src/kernel/protocol/](../../src/kernel/protocol/) | The zod schemas: commands, events (`EVENT_NAMES`, the secret-key guard), manifests, the node UI contract, media handles, ids, status words, the worker wire, library types. |
| [src/kernel/events/hub.ts](../../src/kernel/events/hub.ts) | The event hub (subscribe, emit, throttle). |
| [src/kernel/runs/runRegistry.ts](../../src/kernel/runs/runRegistry.ts), [src/kernel/runs/nodeOutcome.ts](../../src/kernel/runs/nodeOutcome.ts) | The run registry (`RunRecord`, the state machine, cancellation, `activeForNode`); the one terminal writer (`settleNodeRun`, `settleNodeRuns`, `patchNodeAnywhere`). |
| [src/kernel/media/](../../src/kernel/media/) | `MediaService`, the URL cache, the probe cache, video slots, the pool selector, picture keys, the media scheduler, the play clocks. |
| [src/kernel/registry/](../../src/kernel/registry/) | Node types and `nodeGeometry.ts`, data types, ui (tabs, overlays, panels, sidebar panels, node menus), themes, settings sections, Inspector sections, key actions, `surfaces.ts`, history providers, executors. |
| [src/kernel/plugins/host.ts](../../src/kernel/plugins/host.ts), [src/kernel/plugins/context.ts](../../src/kernel/plugins/context.ts), [src/kernel/plugins/installed.ts](../../src/kernel/plugins/installed.ts) | The plugin host, the `PluginContext` type and `HostDeps`, the installed-plugins loader. |
| [src/kernel/services/](../../src/kernel/services/) | Settings, secrets, history (runs + action log persistence), the database list and reset, plugin databases, recipes. |
| [src/commands/kernelWiring.ts](../../src/commands/kernelWiring.ts), [src/plugins/hostWiring.ts](../../src/plugins/hostWiring.ts), [src/media/mediaWiring.ts](../../src/media/mediaWiring.ts), [src/state/nodeOutcomeSink.ts](../../src/state/nodeOutcomeSink.ts) | Where the app injects its readers, writers and adapters into the kernel. |
| [src/commands/defs/](../../src/commands/defs/) | Every core command, one file per namespace; `registerCore.ts` registers them all. |
| [src/plugins/registerCore.ts](../../src/plugins/registerCore.ts) | `CORE_PLUGINS` — the fourteen bundled plugins in activation order. |
| [src/state/canvasStore.ts](../../src/state/canvasStore.ts), [src/state/canvasIndex.ts](../../src/state/canvasIndex.ts), [src/state/controller.ts](../../src/state/controller.ts), [src/state/appStore.ts](../../src/state/appStore.ts) | The open canvas with its undo stack and content `rev`; the graph index; boot, open / save / switch, ingest; UI state. |
| [src/state/saveScheduler.ts](../../src/state/saveScheduler.ts), [src/state/canvasLane.ts](../../src/state/canvasLane.ts), [src/state/patchQueue.ts](../../src/state/patchQueue.ts), [src/state/contentRev.ts](../../src/state/contentRev.ts) | When the canvas is written; the one queue for canvas loads and saves; background patches once per frame; what counts as content. |
| [src/canvas/shell/NodeShell.tsx](../../src/canvas/shell/NodeShell.tsx), [src/canvas/createNode.ts](../../src/canvas/createNode.ts), [src/canvas/flowProps.ts](../../src/canvas/flowProps.ts) | The one card renderer; the one geometry writer; React Flow's stable props (culling included). |
| [src/canvas/status/presentation.ts](../../src/canvas/status/presentation.ts) | The one status presentation every surface reads. |
| [src/shortcuts/router.ts](../../src/shortcuts/router.ts), [src/shortcuts/route.ts](../../src/shortcuts/route.ts), [src/shortcuts/coreSurfaces.ts](../../src/shortcuts/coreSurfaces.ts), [src/kernel/registry/surfaces.ts](../../src/kernel/registry/surfaces.ts) | The one key listener; the pure routing decision; the core key surfaces; the surface registry. |
| [src/media/mediaWiring.ts](../../src/media/mediaWiring.ts), [src/media/pictures.ts](../../src/media/pictures.ts), [src/media/card/](../../src/media/card/) | The app's media scheduler and jobs; the one picture writer; the card media layer. |
| [src/storage/storage.ts](../../src/storage/storage.ts), [src/kernel/services/databases.ts](../../src/kernel/services/databases.ts) | `StorageAdapter` and the IndexedDB implementation; `APP_DATABASES` and the reset. |
| [src/types.ts](../../src/types.ts) | `CanvasDoc`, node data shapes, `RunOutcomeFields`, `SCHEMA_VERSION`. |
| [src/debug/perf.ts](../../src/debug/perf.ts) | The declared counters (`COUNTERS`), spans, the HUD's DEV / PROD badge, `window.__bcvPerf` for the bench. |
| [src-tauri/src/main.rs](../../src-tauri/src/main.rs), [src-tauri/src/closing.rs](../../src-tauri/src/closing.rs), [src-tauri/src/gateway.rs](../../src-tauri/src/gateway.rs), [src-tauri/src/supervisor.rs](../../src-tauri/src/supervisor.rs) | The whole Rust shell. |
| [src-tauri/capabilities/default.json](../../src-tauri/capabilities/default.json) | What the webview may ask Rust for (dialog, fs, webview zoom — no shell). |
| [scripts/perf/README.md](../../scripts/perf/README.md) | The canvas gate: how to run the bench, the smoke and the zoom probe, and how a run is judged. |
| [tests/kernelImports.test.ts](../../tests/kernelImports.test.ts), [tests/commandGate.test.ts](../../tests/commandGate.test.ts), [tests/providerIsolation.test.ts](../../tests/providerIsolation.test.ts), [tests/mediaPlane.test.ts](../../tests/mediaPlane.test.ts), [tests/coreCommands.test.ts](../../tests/coreCommands.test.ts), [tests/library.plugin.test.ts](../../tests/library.plugin.test.ts), [tests/dock.characterization.test.ts](../../tests/dock.characterization.test.ts), [tests/tabsRegistry.test.ts](../../tests/tabsRegistry.test.ts) | The gate tests that pin the platform rules in this chapter: the folder rule, the one door, I15, the media golden rules, the command roster, the Library seam, the dock, the tab literal audit. |
| [tests/canvasSelectors.gate.test.ts](../../tests/canvasSelectors.gate.test.ts), [tests/nodeStandard.grep.test.ts](../../tests/nodeStandard.grep.test.ts), [tests/nodeStatus.characterization.test.ts](../../tests/nodeStatus.characterization.test.ts), [tests/keyRouter.gate.test.ts](../../tests/keyRouter.gate.test.ts), [tests/canvasLane.test.ts](../../tests/canvasLane.test.ts), [tests/flowCanvas.props.test.ts](../../tests/flowCanvas.props.test.ts), [tests/perfGate.test.ts](../../tests/perfGate.test.ts) | The gate tests that pin the canvas engine: no whole-graph selector, the card folders' rules, no status word, the one key listener, every canvas load / save on the lane, React Flow's stable props, the perf judge and thresholds. |
| [.claude/skills/bcv-kernel/references/](../../.claude/skills/bcv-kernel/references/) | The verbatim invariant ledger (I1–I14, G, S, K) and corner cases C1–C30. |
| [docs/handbook/index.md](../handbook/index.md) | The platform reference (rendered in the Docs Hub). |

## Things that trip people up

- **"Where is the backend?"** There is no server of ours. The page does the work; the only network calls are to FlowPilot (a separate local program that drives Google Flow) from the provider plugin, and to whatever an installed plugin talks to.
- **Browser mode is real but limited.** `npm run dev` in Chrome runs the same page with `isTauri === false`: dropped files become `ephemeral` handles (they die on reload), the keychain is a warned fallback, workers and the gateway are no-ops. Nothing may crash there (I1).
- **Calling a store action from a component is a bug, not a shortcut.** A user action that does not go through `dispatch()` has no snapshot, no log line, no agent path and no Terminal narration; `tests/commandGate.test.ts` catches the doorway functions, and a reviewer catches the rest.
- **`useCanvas((s) => s.nodes.find(…))` in a card is a performance bug.** A drag replaces the node array every frame, so every card that selects over it re-runs per frame. Read your own facts (`useNodeFacts(id)`, `useNodeData(id)`) or a key (`useCanvasKey`); in a handler use `canvasIndex.current()`. The selector gate refuses the rest.
- **Nothing on the canvas is guaranteed to be in the DOM.** A card outside the window is not mounted. Hit-test through the store (`cardAt`), read the graph index, and never `querySelector` a card to find out where it is.
- **Never write a status word into node data.** "Generating" is a run in the registry; "failed" is `lastRun`, written by the one terminal writer. A card with a handle and no `needsProbe` IS ready.
- **A key listener in a component is refused.** Bind the key on a surface (core: `coreSurfaces.ts`; a plugin: `ctx.surfaces`); a modal pushes its own key table; a held modifier is `useHeldModifier`.
- **Judge smoothness on PROD.** `npm run tauri dev` runs React's development build; on a populated canvas it is far slower than the installed app. Press F8: the HUD says DEV or PROD.
- **A plugin that registers at import time looks fine until you switch it off.** Its Settings section disappears while its node types keep running. Register in `activate()` and return the disposers.
- **`src/plugins/gen-kit/` is not a plugin.** It is the shared generation library that provider plugins use; do not look for its manifest.
- **Documents and the canvas are core.** They register through the same registries a plugin uses, but they may import stores directly and they have no `activate()`.
- **The kernel test greps runtime imports, not types.** `import type` from an app folder is fine inside `src/kernel/`; a runtime import is not.
- **Never handle bytes when you can handle a key.** If a function takes a `Blob`, ask whether it should take a `MediaHandle`. Events and commands refuse Blobs.
- **`SCHEMA_VERSION` is not a version number to bump casually.** Every bump ships a migration and a test in the same commit; a migration stamps and normalises, it never invents.
- **StrictMode runs effects twice in dev (C2).** Boot registrations are ref-guarded and idempotent; a new boot-time registration must be too.
- **Tauri's OS drop handler eats HTML5 drag events on Windows (C11).** Any new internal drag is a pointer-ghost drag; there is no `draggable`.
- **The WebView keeps the browser's own accelerator chords.** Ctrl+Shift+D never reaches the page; the debug HUD is F8. Do not bind an app shortcut to a Chromium accelerator.
- **Docs are part of the change.** A new tag needs a Terminal topic row, a new command needs its catalogue row, a new plugin doc needs the skills mirror (the hook does it), and this guide needs its paragraph.

## Terms for the glossary

- **b-roll** — extra footage cut into a video to illustrate what is being said.
- **desktop shell** — the Rust program (`src-tauri/`) that opens the window and hosts the webview.
- **WebView2** — the Edge browser engine embedded in the app window.
- **Tauri** — the framework that builds the desktop shell and bridges the page to Rust.
- **IPC** — messages between the web page and the Rust shell (Tauri commands and events).
- **kernel** — the DOM-free core in `src/kernel/`: protocol, bus, hub, runs, media plane, registries, host, services.
- **command** — a named, zod-schema'd user action run only through `dispatch()`.
- **command bus** — the kernel object that validates, snapshots, runs, logs and announces a command.
- **event hub** — the one typed publish/subscribe bus for app events.
- **run** — a unit of work with a kernel-guaranteed lifecycle (queued → running → done / failed / cancelled).
- **run registry** — the kernel's list of runs; the only place a card's live state lives.
- **`lastRun`** — the one node-data field that says how a card's last run ended; written only by the one terminal writer.
- **media handle** — a small JSON value naming where bytes live; never the bytes.
- **blob store** — the `posters` object store in `broll-canvas` holding every stored picture, thumbnail, waveform record and clip by opaque key.
- **registry** — a kernel map of contributions (node types, tabs, panels, themes, sections, key surfaces, history providers).
- **plugin** — a folder with a manifest, `activate(ctx)` and `docs/index.md`, present only through what it registers.
- **PluginContext** — the one object a plugin receives; its only door into the app.
- **contribution** — anything a plugin adds through `ctx` (tab, panel, node type, theme, setting, command, key surface, menu row).
- **manifest** — the plain JSON describing a plugin or a node type, validated by zod.
- **snapshot** — a copy of `{ nodes, edges }` pushed on the undo stack before a user action.
- **content `rev`** — the canvas store's counter of content changes; selections, measurements and view moves never bump it.
- **graph index** — `canvasIndex`: the one subscriber that computes every card's derived facts once per change and serves them by id.
- **node shell** — the one component that draws every card from its manifest.
- **still / live** — a card's cheap pure picture / its full body while it is touched.
- **culling** — mounting only the cards and arrows inside the window.
- **declared geometry** — a card's box and ports computed from its manifest by `createNode`, never measured.
- **surface (keys)** — a UI region that owns key bindings; the key router gives each press to one surface.
- **media scheduler** — the one app queue that makes pictures, thumbnails, graded pictures and waveforms, holding heavy jobs while you interact.
- **card media layer** — `CardPicture` / `CardMedia` / `CardWave`: the one way a surface draws a clip's picture, hover video and waveform.
- **save scheduler** — the rule for when the open canvas is written (1.5 s quiet, 10 s at most, never mid-gesture).
- **canvas lane** — the one promise chain every canvas load and save runs on.
- **history provider** — a surface (canvas, strip, Studio timeline) that owns its own undo past / future behind `history.undo`.
- **schema version** — `SCHEMA_VERSION`, stamped on every saved canvas; bumped with a migration when the shape changes.
- **asset protocol** — Tauri's URL scheme that streams a disk file into `<video>` with range requests.
- **MCP gateway** — the localhost HTTP server in the Rust shell through which an agent calls the app's tools with a per-launch bearer token.
- **worker** — an OS process spawned by the Rust supervisor (media-worker, python-worker) speaking NDJSON.
- **invariant** — a rule that must stay true after every change (I1–I20, G, S, K); a corner case (C1–C30) is a known trap.
- **seam** — a core-owned interface with an empty default that a plugin fills on activate (the Library's `libraryAccess`).
- **reference plugin** — the Studio: the plugin that proves the public `PluginContext` is enough.
- **provider** — a generation backend as a plugin of the Google Flow shape (client, `models.json`, settings, media commands).
- **LOD** — level of detail: below 0.25 zoom (back above 0.32) cards draw as flat coloured tiles and the canvas mounts no arrows.
- **release build / dev build** — the installed app's optimised bundle / `tauri dev`'s development bundle; the HUD's PROD / DEV badge tells them apart.
