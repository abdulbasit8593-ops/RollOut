# Chapter 01 — The big picture: what this program is, and how it is put together

> **FP1-2 note (2026-09-05):** node double-click no longer opens the Library editor — it goes fullscreen (`media.fullscreen`), and the **Inspector** panel (`src/inspector/`, a new folder this chapter predates; `docs/handbook/inspector.md`) follows the selection with `MediaView` as the one preview box. `src/canvas/openMediaEditor.ts` now exports only `librarifyNode()` (the Send-to-Library body for images); `src/preview/displayable.ts` gates `media.fullscreen`. F2 / `canvas.renameNode` IS undoable since FP1-2 (it delegates to `node.rename`). Paths and line anchors below are as-built history.
>
> **FP1-3 note (2026-09-05):** the app has a colour pipeline now — `src/media/grade/` (a zod `AdjustSchema`, the per-pixel maths baked into one 33³ LUT, ONE WebGL2 renderer, graded thumbnails in memory) and `src/inspector/grade/` (the Basic + HSL tabs), driven by the five `adjust.*` commands (107 core commands). `docs/handbook/color-pipeline.md` is the reference.


> **FP1-1 note (2026-09-05):** the `src/gen/` slice this chapter describes MOVED — provider-agnostic files now live in `src/plugins/gen-kit/` (`models.ts` became `catalog.ts`, `flowTypes.ts` became `transport.ts`), and everything Google-specific in `src/plugins/google-flow-nodes/` (`flowClient.ts` → `client.ts`, `flowConfig.ts` → `config.ts`, `flowSettings.ts` → `settings.ts`). File paths in this chapter have been remapped; module names in prose and `#L` line anchors are as-built history and may not match the moved files. The living reference is `docs/handbook/generation-providers.md` + chapter 17's FP1-1 entry.


> **Files covered:** the whole project at a bird's-eye level — [package.json](../../package.json), [index.html](../../index.html), [src/main.tsx](../../src/main.tsx), [src/BrollCanvasApp.tsx](../../src/BrollCanvasApp.tsx), [src/state/](../../src/state/), [src/storage/](../../src/storage/), [src-tauri/](../../src-tauri/)
> **Read this after:** chapter 00   **Time to read:** ~35 min

---

## 1. What this program is (plain words)

B-Roll Canvas is a **desktop program for Windows** that helps you make and organize short video clips ("b-roll" — the extra footage you cut into a video to illustrate what is being said).

It gives you:

- an **infinite canvas** (a surface you can pan and zoom forever) where you drop video/image files, add "generator" boxes, connect them with lines, press **Run**, and get generated images and videos back as cards;
- a **Library** that catalogs every clip in folders you choose, without moving the files;
- a **Documents** tab that turns a video script into a tree of hooks, paragraphs, lines and b-roll marks, and can build canvases from it;
- a **Prompts** tab (a recipe book of prompts and their example outputs);
- **Projects** that group canvases and documents;
- a **Terminal** drawer that narrates what the app is doing.

Technically, it is **a web page** (written in TypeScript with React) that is **wrapped in a native window** by a tool called Tauri. The window is a real `.exe`, but everything you see inside it is HTML/CSS/JavaScript, exactly like a web site. That one fact explains most of the architecture.

---

## 2. Words you need to know first

Read these once; every chapter uses them.

- **Frontend** — the part of a program that draws the screen and reacts to clicks. Here: everything in `src/` (TypeScript + React).
- **Desktop shell** — the small native program that opens a window and puts the frontend inside it. Here: `src-tauri/` (Rust).
- **Webview** — a browser engine embedded inside a native window, with no address bar. On Windows it is **WebView2** (the engine of Microsoft Edge, already installed on Windows 10/11).
- **Tauri** — a framework that builds the desktop shell for you: window, webview, file dialogs, file access, and a way for the web page to call small Rust functions. Chapter 03 explains it.
- **Rust / cargo** — Rust is the programming language of the shell; cargo is Rust's build tool (like npm for JavaScript).
- **TypeScript (TS)** — JavaScript plus type annotations (`name: string`). The types are checked at build time and then erased.
- **React** — a library for building user interfaces out of **components** (functions that return a piece of screen). When the data a component uses changes, React re-runs that function and updates the screen. This is called a **re-render**.
- **Component** — a function like `function TopBar() { return <div>…</div> }`. The `<div>…</div>` syntax inside TypeScript is called **JSX/TSX**.
- **Hook** — a React function whose name starts with `use` (e.g. `useEffect`, `useState`). Hooks let a component remember things and run code at specific moments.
- **State** — data that can change while the program runs (which tab is open, the list of nodes, the zoom level).
- **Store** — one object that holds a group of related state plus the functions that change it. The app uses the library **zustand** for stores. A component "subscribes" to one field of a store and re-renders only when that field changes.
- **Action** — a function inside a store that changes the store's data (e.g. `setView("library")`).
- **React Flow** (`@xyflow/react`) — a library that draws a zoomable canvas with draggable boxes (**nodes**) and lines between them (**edges**). The app gives it arrays of nodes and edges; it handles dragging, zooming, selecting, the minimap. Chapter 05.
- **Node** — one box on the canvas (a video card, an image generator, a generated image…). Every node has an `id`, a `type`, a `position {x,y}` and a `data` object.
- **Edge** — one line connecting two nodes (e.g. "this image is a reference for that generator").
- **IndexedDB** — a small database built into every browser (and into WebView2). It stores JavaScript objects and binary blobs on disk, per app. The app keeps canvases, thumbnails, library, documents, prompts and projects there. The helper library used is `idb`.
- **localStorage** — a simpler browser storage for small strings (used for little preferences like "is the terminal open").
- **Blob** — a chunk of binary bytes in memory (an image, a video). Can be saved in IndexedDB and shown with an **object URL** (`URL.createObjectURL(blob)` → `blob:…` string that `<img>`/`<video>` can load).
- **Vite** — the build tool for the frontend. In development it serves the page at `http://localhost:5173` with instant reload; for release it bundles everything into `dist/`. Chapter 02.
- **Bundle** — the final set of optimized JS/CSS files Vite produces.
- **IPC** (inter-process communication) — messages between two programs/processes. Here: between the web page (webview) and the Rust shell.
- **Adapter** — a small interface ("these 9 functions") with swappable implementations behind it. Here: `StorageAdapter`.
- **Queue / worker pool** — a list of waiting jobs plus a rule "only N run at once". The app has two: `IngestQueue` (thumbnails, 2 at a time) and `jobQueue` (generation jobs, 2 at a time with priorities).
- **Persist / persistence** — saving data so it survives closing the app.
- **Schema** — the exact shape of saved data (which fields exist). `SCHEMA_VERSION` is a number bumped when the shape changes, so old saves can be **migrated** (converted).

---

## 3. The big picture

### 3.1 The layer cake

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ YOUR WINDOWS PC                                                          │
│                                                                          │
│  ┌────────────────────────────────────────────────────────────────────┐  │
│  │ "B-Roll Canvas.exe"  — the DESKTOP SHELL (Rust, built by cargo)    │  │
│  │   • opens one 1500×940 window                                      │  │
│  │   • hosts WebView2 and loads the web page into it                  │  │
│  │   • serves local files to the page over a special URL              │  │
│  │     (the "asset protocol", used by convertFileSrc)                 │  │
│  │   • plugins: dialog (open/save pickers), fs (read/write files)     │  │
│  │   • exactly ONE custom command: env_var(name)                      │  │
│  │                                                                    │  │
│  │  ┌──────────────────────────────────────────────────────────────┐  │  │
│  │  │ THE WEBVIEW = one web page (index.html + bundled JS + CSS)   │  │  │
│  │  │                                                              │  │  │
│  │  │  ┌─ React components (what you SEE) ───────────────────────┐ │  │  │
│  │  │  │ ProjectGate │ TopBar (view switch) │ TabsBar            │ │  │  │
│  │  │  │ Canvas view = FlowCanvas (React Flow) + node components │ │  │  │
│  │  │  │ Library view · Prompts view · Documents view · Settings │ │  │  │
│  │  │  │ ToolsRail · LibraryEditor · Terminal · Toasts · CtxMenu │ │  │  │
│  │  │  └───────────▲───────────────────────────┬─────────────────┘ │  │  │
│  │  │      read (subscribe)              write (call actions)      │  │  │
│  │  │  ┌───────────┴───────────────────────────▼─────────────────┐ │  │  │
│  │  │  │ zustand STORES (the app's working memory)               │ │  │  │
│  │  │  │ appStore · canvasStore · projectsStore · libraryStore   │ │  │  │
│  │  │  │ docsStore · promptsStore · terminalStore                │ │  │  │
│  │  │  └───────────▲───────────────────────────┬─────────────────┘ │  │  │
│  │  │  ┌───────────┴───────────────────────────▼─────────────────┐ │  │  │
│  │  │  │ FEATURE / CONTROLLER code (what the app DOES)           │ │  │  │
│  │  │  │ state/controller.ts (load/save/switch canvases, ingest) │ │  │  │
│  │  │  │ gen/genFeature + gen/engine + gen/jobQueue (generation) │ │  │  │
│  │  │  │ media/probe + media/ingestQueue (thumbnails)            │ │  │  │
│  │  │  │ library/*, docs/docsCore, prompts/*, projects/*         │ │  │  │
│  │  │  └───────────┬───────────────────────────┬─────────────────┘ │  │  │
│  │  │              ▼                           ▼                   │  │  │
│  │  │  ┌─────────────────────┐   ┌──────────────────────────────┐ │  │  │
│  │  │  │ PERSISTENCE         │   │ PLATFORM BRIDGE (IPC)        │ │  │  │
│  │  │  │ StorageAdapter →    │   │ platform.ts + @tauri-apps/*  │ │  │  │
│  │  │  │ IndexedDB (6 DBs)   │   │ → file dialogs, fs, asset    │ │  │  │
│  │  │  │ + localStorage      │   │   URLs, env_var              │ │  │  │
│  │  │  └─────────────────────┘   └──────────────┬───────────────┘ │  │  │
│  │  └───────────────────────────────────────────┼─────────────────┘  │  │
│  └──────────────────────────────────────────────┼────────────────────┘  │
│                                                 │ network (HTTP)         │
│  ┌──────────────────────────────────────────────▼────────────────────┐  │
│  │ EXTERNAL PROGRAMS (not in this repo)                              │  │
│  │  • FlowPilot service at http://127.0.0.1:8001 — drives Google     │  │
│  │    Flow to really generate images/videos (chapter 09)             │  │
│  │  • OpenRouter (https) — optional AI script structuring (ch. 12)   │  │
│  └───────────────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────────────────┘
```

**The one sentence to remember: the Rust shell is a thin picture frame; the whole program lives inside the web page, organized as components → stores → feature code → storage.**

Walk the diagram from the outside in:

1. **The shell** ([src-tauri/src/main.rs](../../src-tauri/src/main.rs)) is 20 lines of Rust. It registers two plugins (dialog, fs), one command (`env_var`), and runs. The comment at the top says it plainly: *"the Rust side is deliberately minimal. Everything (probing, thumbnails, storage) happens in the webview"* ([main.rs:1-3](../../src-tauri/src/main.rs#L1-L3)).
2. **The web page** starts at [index.html](../../index.html), which loads [src/main.tsx](../../src/main.tsx). That file renders one React component, `<BrollCanvasApp/>` ([main.tsx:16-20](../../src/main.tsx#L16-L20)). Everything else hangs off that component.
3. **Components** draw the screen. They *read* from stores with hooks like `useApp((s) => s.view)` and *write* by calling store actions or feature functions. They do not hold important data themselves.
4. **Stores** are the app's working memory. There are eight; each "tab" owns one, and any module may read or write any store (chapter 14 covers the consequences).
5. **Feature/controller code** does the real work: loading and saving canvases, ingesting files, running generators, scanning folders, parsing scripts. It changes stores; React notices and re-renders.
6. **Persistence** is IndexedDB (through the `StorageAdapter` for canvases/posters; directly for the other tabs) plus a handful of `localStorage` keys.
7. **The platform bridge** is how the page reaches outside the browser sandbox: show a file dialog, read a folder, play a file from `C:\`, ask Rust for an environment variable. Those calls cross the IPC boundary into the shell.

**Analogy.** Think of a modern car. The Rust shell is the chassis and the doors — it makes it a "car" you can sit in, but it contains no intelligence. The web page is the entire electronics + dashboard + engine control. Inside that, components are the dashboard displays, stores are the sensors' shared memory, feature code is the engine control unit making decisions, and IndexedDB is the trip computer's memory card.

### 3.2 "Are we using a kernel on top of which everything has been added?"

Short, honest answer: **no — there is no kernel, micro-kernel, plugin host or event bus.** Nothing in the code loads "modules" at runtime or dispatches messages between them. The program is an ordinary **layered, modular monolith**: one TypeScript program, one bundle, where modules import each other directly.

What *does* play the role people usually mean by "the core" is this small set of files, which everything else plugs into:

| "Core" piece | File | What it is |
| --- | --- | --- |
| The UI engine | React + [BrollCanvasApp.tsx](../../src/BrollCanvasApp.tsx) | decides which tab's components are on screen |
| UI memory | [appStore.ts](../../src/state/appStore.ts) | which view, which tool, which panels are open, toasts |
| The canvas memory | [canvasStore.ts](../../src/state/canvasStore.ts) | the ONE open canvas: nodes, edges, viewport, undo/redo |
| The traffic cop | [controller.ts](../../src/state/controller.ts) | the only module that loads/saves canvases and ingests files |
| The storage door | [storage.ts](../../src/storage/storage.ts) | `StorageAdapter` interface + IndexedDB implementation |
| The drawing engine | React Flow inside [FlowCanvas.tsx](../../src/canvas/FlowCanvas.tsx) | turns the node/edge arrays into a zoomable picture |
| Projects | [projectsStore.ts](../../src/projects/projectsStore.ts) | which project is open; scopes canvases and documents |

Chapter 04 is entirely about that core. The other tabs (Library, Documents, Prompts — and, until Phase 0, a Gallery) were added later as **vertical slices**: each has its own folder, its own store, and its own IndexedDB database, and each plugs into the core through (a) `appStore.view` to be shown, (b) a few explicit "bridge" files to put things onto the canvas, and (c) the shared thumbnail store. That is why the program *feels* like "a core plus things added on top" — it grew that way — but the mechanism is plain imports, not a kernel.

### 3.3 The five sentences that explain 80% of the code

1. **Components read stores and call actions; they never keep important data or talk to storage themselves.**
2. **`canvasStore` *is* the canvas.** Every change bumps its `rev` counter; a subscription in `controller.ts` saves the canvas to IndexedDB 500 ms later ([controller.ts:30-68](../../src/state/controller.ts#L30-L68)).
3. **Every way of adding nodes ends in a `canvasStore` mutation** (`addAssetPlaceholders`, `addGenNode`, `addTextNode`, `mutate`, `duplicateSelected`, `loadDoc`) — chapter 07 lists all fifteen entry points.
4. **Generation goes `genFeature → engine.ts → jobQueue → a transport`**, where the transport is either a fake local painter (free) or the FlowPilot HTTP service (real Google Flow) — chapter 09.
5. **Rust does almost nothing.** Window, file dialogs, file system access, local-file URLs, and one environment-variable read. Everything else — thumbnails, hashing, parsing `.docx`, the databases — runs inside the webview.

---

## 4. Step by step: what happens when…

These are the high-level traces. Later chapters zoom into each step.

### 4.1 …you start the app

```text
 Windows         Rust shell            WebView2 (the page)
 ───────         ──────────            ───────────────────
 double-click ─▶ main() runs
                 builds Tauri app
                 opens window ───────▶ loads index.html
                                       ├ main.tsx: createRoot(...).render(<BrollCanvasApp/>)
                                       ├ BrollCanvasApp: useEffect → initApp()
                                       │   └ useProjects.init()  (open IndexedDB "broll-projects",
                                       │       one-time migration of old canvases/docs into "My project")
                                       │   └ useApp.setReady(true)
                                       ├ ready && no active project → render <ProjectGate/>
                                       ├ user clicks a project → enterProject(id)
                                       │   └ list canvases of that project → openCanvas(id)
                                       │       └ storage.loadCanvas → migrateDoc → canvasStore.loadDoc
                                       │       └ getRf()?.setViewport(doc.viewport)   (restore camera)
                                       │       └ refreshTabList → appStore.setCanvases(...)
                                       └ React renders TopBar + TabsBar + FlowCanvas + …
```

Code: [main.rs:13-19](../../src-tauri/src/main.rs#L13-L19) → [main.tsx:16-20](../../src/main.tsx#L16-L20) → [BrollCanvasApp.tsx:48-54](../../src/BrollCanvasApp.tsx#L48-L54) → [controller.ts:101-105](../../src/state/controller.ts#L101-L105) (`initApp`) → [projectsStore.ts:55-93](../../src/projects/projectsStore.ts#L55-L93) (`init`) → [BrollCanvasApp.tsx:56-63](../../src/BrollCanvasApp.tsx#L56-L63) (the gate) → [controller.ts:108-138](../../src/state/controller.ts#L108-L138) (`enterProject`) → [controller.ts:147-167](../../src/state/controller.ts#L147-L167) (`openCanvas`).

Two details worth knowing now:

- `booted` is a `useRef` guard ([BrollCanvasApp.tsx:48-51](../../src/BrollCanvasApp.tsx#L48-L51)) because React's **StrictMode** runs effects twice in development; without the guard, `initApp()` would run twice.
- `BrollCanvasApp` accepts an optional `storage` prop ([BrollCanvasApp.tsx:36-39](../../src/BrollCanvasApp.tsx#L36-L39)). Its comment says what it is for: "test injection / future alternate backends" — a test, or one day a different host shell, can mount the whole app and hand it a different `StorageAdapter` (chapter 04).

### 4.2 …you drop a video file from Explorer onto the window

```text
 Explorer ─drop─▶ Tauri (Rust) ─IPC event "drag-drop"──▶ platform.listenForOsFileDrops
                                                           │ converts physical px → CSS px
                                                           ▼
                                                  FlowCanvas useEffect callback
                                                           │ rf.screenToFlowPosition(client)
                                                           ▼
                                                  controller.ingestFiles(files, pos)
                                                           │ filterMedia → toast if non-media
                                                           ▼
                                                  canvasStore.addAssetPlaceholders  ← undo snapshot
                                                           │ grid positions, "processing" cards
                                                           │ rev++  → autosave in 500 ms
                                                           ▼
                                                  controller.enqueueProbe → IngestQueue (2 at a time)
                                                           │ probeAndPoster: offscreen <video>, seek,
                                                           │ draw poster JPEG, avg color
                                                           ▼
                                                  storage.setPoster("poster:<nodeId>", blob)
                                                  primePosterUrl(...)
                                                  canvasStore.hydrateAsset(nodeId, {status:"ready", …})
                                                           │ rev++ → autosave
                                                           ▼
                                                  AssetNode re-renders with the thumbnail
```

Code: [platform.ts:77-102](../../src/platform/platform.ts#L77-L102) → [FlowCanvas.tsx:376-382](../../src/canvas/FlowCanvas.tsx#L376-L382) → [controller.ts:312-322](../../src/state/controller.ts#L405) → [canvasStore.ts:239-266](../../src/state/canvasStore.ts#L239-L266) → [controller.ts:271-310](../../src/state/controller.ts#L341). Full detail in chapters 07 and 08.

### 4.3 …you press Run on an Image Generator

```text
 ImageGenNode (Run button) ─▶ genFeature.generateImages(genId)
   │ reads node data: prompt, model, aspect, batch (1-4)
   │ ONE canvasStore.mutate(): inserts N "genImage" nodes (status "queued")
   │   in a column next to the generator + non-deletable "result" edges
   ▼
 for each card: engine.generateImage({prompt, model, aspect, seed, onStatus})
   │ → jobQueue.submitJob (lane normal, max 2 running) — terminal: "#7 queued …"
   │ → transport().generateImage(...)
   │       mode "flow":        HTTP POST to FlowPilot → poll → download bytes
   │       mode "placeholder": paint a gradient on a <canvas> → JPEG blob
   ▼
 blob saved as "genimg:<nodeId>" in the posters store; primePosterUrl
 canvasStore.updateNodeData(nodeId, {status:"ready", blobKey, width, height, avgColor})
   │ rev++ → autosave;   card flips from spinner to the image
```

Code: [genFeature.ts](../../src/plugins/gen-kit/genFeature.ts) → [engine.ts:97-116](../../src/plugins/gen-kit/engine.ts#L97-L116) → [jobQueue.ts:55-90](../../src/plugins/gen-kit/jobQueue.ts#L55-L90). Chapters 09 and 10.

### 4.4 …you click "Library" in the top bar

Nothing is loaded from the network and no page navigation happens. `TopBar` calls `setView("library")` ([TopBar.tsx:41](../../src/canvas/TopBar.tsx#L41)); `BrollCanvasApp` re-renders: the canvas wrapper gets `display:none` (it stays mounted, so React Flow keeps its state) and `<LibraryView/>` is mounted ([BrollCanvasApp.tsx:69-88](../../src/BrollCanvasApp.tsx#L69-L88)). That is the whole "tab" mechanism — chapter 14.

---

## 5. File by file — the folder map

The project is about 16,000 lines of TypeScript/TSX plus 20 lines of Rust (Phase 0 removed roughly 4,000 lines of unmounted leftovers — chapter 17 lists them). Here is where everything lives and which chapter explains it.

| Path | What lives there | Chapter |
| --- | --- | --- |
| [package.json](../../package.json), [vite.config.ts](../../vite.config.ts), [tsconfig.json](../../tsconfig.json), [index.html](../../index.html) | build configuration and the HTML entry | 02 |
| [src-tauri/](../../src-tauri/) | the Rust desktop shell: `main.rs`, `tauri.conf.json`, `Cargo.toml`, `capabilities/` | 02, 03 |
| [src/main.tsx](../../src/main.tsx), [src/BrollCanvasApp.tsx](../../src/BrollCanvasApp.tsx) | entry point and the one root component (layout of all views) | 04, 14 |
| [src/types.ts](../../src/types.ts) | the shared vocabulary: node data shapes, `CanvasDoc`, `SCHEMA_VERSION` | 04, 05 |
| [src/state/](../../src/state/) | `appStore`, `canvasStore`, `controller` — the core | 04 |
| [src/storage/](../../src/storage/) | `StorageAdapter` + IndexedDB implementation, migrations | 04 |
| [src/projects/](../../src/projects/) | projects store, gate screen, types | 04, 14 |
| [src/platform/platform.ts](../../src/platform/platform.ts) | Tauri vs browser: file drops, pickers, media URLs | 03, 08 |
| [src/canvas/](../../src/canvas/) | React Flow wiring, node & edge components, dock, tabs strip, rails, context menu, clipboard, layout math, frame-slot assignment ([frameAssign.ts](../../src/canvas/frameAssign.ts)), the double-click bridge to the media editor ([openMediaEditor.ts](../../src/canvas/openMediaEditor.ts)) | 05, 06, 07 |
| [src/preview/](../../src/preview/) | one file, `displayable.ts`, one function, `isDisplayable` — "can this node be shown as media?" (used by the double-click → `openMediaEditor` path and the context menu). The unmounted `HoverPreview.tsx` / `PlayerModal.tsx` that lived here were removed in Phase 0 | 06, 08 |
| [src/media/](../../src/media/) | probing files for thumbnails, the ingest queue, the poster-URL hook + shims over the kernel URL cache (`posterUrls.ts`), the media-plane wiring (`mediaWiring.ts`), `useVideoSlot`, grid placement, fullscreen | 08 |
| [src/gen/](../../src/gen/) | generation: engine seam, job queue, placeholder painter, FlowPilot client, models catalog, the feature brain | 09, 10 |
| [src/library/](../../src/library/) | the Library tab (scan, hash, manifests, editor, export, canvas bridge); `useItemSrc.ts` — a library item's playable source as a hook (blob-backed items resolve lazily, Phase 5) | 11 |
| [src/docs/](../../src/docs/) | the Documents tab (parse scripts, marks, frames, canvas builder, settings); `completeness.ts` — the documents completeness index (pure, Phase 5) | 12 |
| `src/gallery/` (GONE) | held `galleryStore.ts`, the Gallery store Phase 0 had already orphaned — removed in the post-completion cleanup (2026-08-31); chapter 13 keeps the history (the Prompts tab, picker and store are the `prompts` plugin under `src/plugins/` since Phase 7) | 13 |
| [src/shortcuts/](../../src/shortcuts/) | keymap (data), the key listener, the `?` cheatsheet | 15 |
| [src/kernel/](../../src/kernel/) | the kernel: `protocol/` (the shared vocabulary — zod schemas for commands, events, runs, media, manifests), `commands/` (the command bus + action log), `events/` (the event hub + the pending-work stream), `runs/` (the run registry — every slow job's guaranteed lifecycle, Phase 4), `media/` (the media plane, Phase 5: the URL cache, the probe cache, video slots, the Studio pool selector, `MediaService`), `services/` (`kernelDb` — the versioned `broll-kernel` database; the one list of app databases behind Factory reset), `registry/` (Phase 6: the node-type and data-type registries — JSON manifests, `connectionVerdict`, `capacityConflicts`, `describeNodeTypes`; Phase 7: `ui.ts` tabs/overlays/panels, `settingsSections.ts`, `themes.ts`, `executors.ts`), `plugins/` (Phase 7: the plugin host and the `PluginContext`), `services/settings.ts` + `secrets.ts` (Phase 7: declarative settings, the keychain adapter and the warned fallback) and `kernel.ts` (`KernelApi`: dispatch/on/getRuns/cancelRun/getSnapshot, assembled by injection). Imports no React, React Flow, Tauri, zustand or app folder | 17 |
| [src/plugins/](../../src/plugins/) | **the plugins layer**: the core plugins `processes/`, `prompts/`, `settings/`, `terminal/`, `docs-hub/` (Phase 8), `studio/` (Phase 9 — THE reference plugin) — each `manifest.ts` + `index.ts` (`activate(ctx)`) + `docs/index.md`; `hostWiring.ts` (adapters + the unconverted core tabs), `installedWiring.ts` + `installed/` (Phase 8: the Tauri fs adapter and the blob-URL bundle importer for INSTALLED plugins), `sdkGlobal.ts` (`globalThis.BCV` for bundles), `registerCore.ts` (`CORE_PLUGINS`, `DISABLED_CORE_PLUGINS`) | 17 |
| [examples/plugins/](../../examples/plugins/) | shippable third-party plugin examples — `storm-theme/` is the install acceptance demo AND the loader test fixture (Phase 8) | 17 |
| [src/commands/](../../src/commands/) | app-side registration of every core command over the existing functions (`defs/*.ts`), the bus hooks, the `Ctrl+K` palette | 17 |
| [src/styles.css](../../src/styles.css) | ALL styling (theme tokens at the top) | 15 |
| [src/utils/](../../src/utils/) | `newId`, file-name/format helpers | 04 |
| [tests/](../../tests/) | vitest unit tests (14 files, 103 cases) | 15 |
| [docs/](../) | this guide plus [the handbook](../handbook/index.md) — the platform reference the app's Docs tab renders (the conversion's spec + plans were removed after completion; ch17 + CHANGELOG hold the history) | 00, 17 |

---

## 6. How the parts talk to each other (overview)

```text
                 ┌───────────────┐
                 │   appStore    │◀──── every view reads .view, .tool, panels, toasts
                 └───────▲───────┘
                         │ setView / openCtxMenu / toast / openPromptPicker …
   ┌──────────┐   ┌──────┴──────┐   ┌───────────┐   ┌───────────┐   ┌──────────┐
   │ Library  │   │   Canvas    │   │ Documents │   │  Prompts  │   │ Projects │
   │ store+UI │   │ store+UI    │   │ store+UI  │   │ store+UI  │   │ store+UI │
   └────┬─────┘   └──────▲──────┘   └─────┬─────┘   └─────┬─────┘   └────┬─────┘
        │ canvasBridge   │  canvasBuilder │               │ canvasOut    │ scopes canvases
        └───────────────▶│◀───────────────┘               │ PromptPicker │ and documents
                         │◀───────────────────────────────┘              │ by projectId
                         │◀──────────────────────────────────────────────┘
        ┌────────────────┴──────────────────┐
        │ shared: StorageAdapter (IndexedDB "broll-canvas": canvases + posters/blobs),
        │         posterUrls cache, terminalStore (everyone logs), platform.ts
        └───────────────────────────────────┘
```

Three channels exist, and only three:

1. **Shared stores** — any module can `import { useLibrary } from "../library/libraryStore"` and read/write it. This is the main channel.
2. **Explicit bridge files** — `library/canvasBridge.ts`, `prompts/canvasOut.ts`, `docs/canvasBuilder.ts`, `prompts/PromptPicker.tsx`, `canvas/LinesNav.tsx` — each moves data from one tab into the canvas.
3. **Shared storage** — the posters/blob store in IndexedDB is used by every tab with different key prefixes (`poster:`, `genimg:`, `libposter:`, `promptimg:` …), and the `terminalStore` is written by everyone.

Chapter 14 has the full dependency map and the table of who writes which store.

---

## 7. System design view

### 7.1 The patterns, named

| Pattern | Where | Why it is used here |
| --- | --- | --- |
| **Layered architecture** (shell → page → components → stores → features → storage) | whole app | each layer only knows the one below it; you can replace the bottom (storage, Tauri) without touching the top |
| **Store / Controller / View** (a cousin of MVC) | `state/` | components never save or load; `controller.ts` is the single place that does, so autosave/undo rules live in one file ([controller.ts:2-3](../../src/state/controller.ts#L2-L3)) |
| **Adapter** | `StorageAdapter` in [storage.ts:15-26](../../src/storage/storage.ts#L15-L26) | an alternate backend (files on disk, a server, a future host shell) swaps IndexedDB out by passing one object ([storage.ts:1-6](../../src/storage/storage.ts#L1-L6)) |
| **Controlled component** | React Flow in [FlowCanvas.tsx:420-426](../../src/canvas/FlowCanvas.tsx#L420-L426) | our store owns the node/edge arrays; React Flow only *asks* to change them (`onNodesChange`), so undo/autosave see every change |
| **Snapshot undo** | [canvasStore.ts:164-192](../../src/state/canvasStore.ts#L164-L192) | before each user action a deep copy of `{nodes, edges}` is pushed; background updates (thumbnails arriving) deliberately do **not** snapshot so Undo never undoes "data arriving" |
| **Bounded worker pool** | [ingestQueue.ts](../../src/media/ingestQueue.ts), [jobQueue.ts](../../src/plugins/gen-kit/jobQueue.ts) | dropping 500 files or running 4 generators must not start 500 decoders / 4 HTTP jobs at once; "2 at a time" protects the machine and the external API |
| **Strategy / pluggable transport** | [engine.ts:73-75](../../src/plugins/gen-kit/engine.ts#L73-L75) | the same `generateImage()` call can paint a fake or call Google Flow; callers do not care |
| **Publish/subscribe** | `onEdgeCreated` in [canvasStore.ts:30-50](../../src/state/canvasStore.ts#L30-L50); `canvasStore.subscribe` for autosave | lets the generation feature react to "a connection was drawn" without the store importing the feature (which would be a circular import) |
| **Dynamic `import()`** | e.g. [controller.ts:130](../../src/state/controller.ts#L130), [FlowCanvas.tsx:307](../../src/canvas/FlowCanvas.tsx#L307) | same reason — break import cycles; also loads code only when needed |
| **Content-addressed identity** | Library ids `br_…` = hash of file bytes | identical files anywhere collapse into one entry; renames/moves do not break identity (chapter 11) |
| **Schema versioning + migration funnel** | `SCHEMA_VERSION`, [migrations.ts](../../src/storage/migrations.ts) | old saved canvases keep loading after the data shape changes |
| **Data, not code** | [keymap.ts](../../src/shortcuts/keymap.ts) | the shortcut list is a table; the cheatsheet and the listener both read it, so they can never disagree |
| **Vertical slices** | `library/`, `docs/`, `prompts/`, `gallery/`, `projects/` | each tab is self-contained (own store, own DB), so one can change without touching the others |

### 7.2 What the design protects (the "house rules")

The README states four performance rules ([README.md:188](../../README.md#L188)); chapter 08 checks each one against today's code:

1. asset cards never contain a `<video>` element (only posters) — still true;
2. "only the hovered card mounts one, plus one fullscreen player" — true: only the one *hovered* `AssetNode`/`GenVideoNode` mounts a `<video>`, and fullscreen playback uses `FullscreenOverlay` (the older `HoverPreview`/`PlayerModal` components that once did this job had been unmounted for a long time and were removed in Phase 0);
3. imports go through a small queue (`IngestQueue`, 2 at a time) — still true;
4. when zoomed far out, cards draw as flat colored rectangles (LOD — level of detail) — still true.

Plus two correctness rules: every persisted change goes through `canvasStore` (so `rev` bumps → autosave) and every user action that should be undoable calls `snapshot()` first.

### 7.3 Trade-offs you should be aware of

- **Stores as shared memory are simple but invisible.** Any file can change any store; to find out who changed a field you grep for its setter. There is no event log. (Chapter 14.)
- **Everything in the webview** keeps Rust trivial and lets the app run in a plain browser for development, but it means heavy work (hashing gigabytes, decoding videos for thumbnails) runs in the page's JavaScript, bounded only by the queues.
- **Six separate IndexedDB databases** (`broll-canvas`, `broll-projects`, `broll-library`, `broll-docs`, `broll-prompts`, `broll-gallery`) plus five fixed `localStorage` keys (`bcv:engine-mode`, `bcv:galleryMigrated`, `bcv:keys`, `bcv:inspectorW`, `bcv:terminal-open`) and two key families (`bcv:linesnav:<projectId>`, `bcv:tiles:<surface>`) — chapter 04 has the master table. Simple per-slice, but there is no single "export everything" and no cross-DB transactions.
- **One code comment is stale.** The header at [platform.ts:2](../../src/platform/platform.ts#L2) says `platform.ts` is the only file that touches Tauri; today seven files import `@tauri-apps/*` directly (chapter 03 lists them). The older prose docs that repeated the claim (the old tour and merge notes) no longer exist; this guide was written from the code.

### 7.4 How you would extend it (preview)

- New node type → `types.ts` (data shape) + a component in `canvas/nodes/` + the `nodeTypes` map in `FlowCanvas.tsx` + `edgeRules.ts` if it connects + a migration if persisted shape changes (chapter 05).
- New tab → a folder with its own store + a view component, a button in `TopBar`, a new value in `appStore.view`, a branch in `BrollCanvasApp` (chapter 14).
- New storage backend → implement the nine `StorageAdapter` methods and pass it to `<BrollCanvasApp storage={…}/>` (chapter 04).
- Real generation provider → implement the `FlowTransport` interface and switch it in `engine.ts` (chapter 09).

---

## 8. Things that trip people up

- **The release build was broken until Phase 0 fixed it (28 Aug 2026); the dev build never was.** `npm run build` runs `tsc --noEmit` first (a type check). As of 22 Aug 2026 that failed with 7 errors in three files that nothing imported any more — `NodeEditor.tsx`, `SourceEditor.tsx`, `PlayerModal.tsx` — because they referenced store fields (`nodeEditor`, `sourceEditorOpen`, `playerNodeId`) that had been removed. `npm run tauri dev` kept working because Vite's dev server does not type-check and never loaded those files. Phase 0 deleted the three files (and ten more unmounted leftovers); `npm run check` (`tsc --noEmit && vitest run`) is now green and a pre-commit hook runs it before every commit. Chapters 02 and 17 say more.
- **"Where is the backend?"** There is no server of our own. The "backend-like" work is in the page; the only network calls go to FlowPilot (a separate local program) and, optionally, OpenRouter.
- **Browser mode vs desktop mode.** `npm run dev` in Chrome runs the same code; `isTauri` is false, so dropped files become temporary `blob:` URLs marked `ephemeral` (they vanish on reload) and native dialogs become `<input type=file>`. Many features degrade gracefully; some (writing manifests, exporting) are desktop-only.
- **Generation is real by default in the app.** `engine.ts` resolves to `"flow"` mode whenever a window exists ([engine.ts:38-47](../../src/plugins/gen-kit/engine.ts#L38-L47)); only tests default to the placeholder. But `flowConfig.testMode` is `true`, which forces the cheapest models on the wire ([flowConfig.ts:41-48](../../src/plugins/google-flow-nodes/config.ts#L41-L48)). If FlowPilot is not running you get a loud failure card, by design.
- **Two queues, same idea.** `IngestQueue` (thumbnails) and `jobQueue` (generation) are both "N at a time" pools; the second adds priority lanes and terminal narration.
- **The canvas never unmounts while you visit other tabs**, but the Library/Prompts/Docs/Settings views do (their stores keep the data; their local UI state resets).
- **Undo is per canvas and in memory only.** Switching canvases calls `loadDoc`, which resets `past`/`future` ([canvasStore.ts:353-364](../../src/state/canvasStore.ts#L353-L364)).

---

## 9. Check yourself

1. **Is there a Rust "backend" that processes videos?** — No. Rust only opens the window, exposes dialogs/fs/asset URLs, and one `env_var` command. Thumbnails, hashing and parsing all run in the webview.
2. **What is the single root React component, and why does it exist as one piece?** — `BrollCanvasApp`; so a test (or, one day, a different host shell) can mount the whole app in one line and pass its own storage adapter.
3. **Name the two core stores and what each holds.** — `appStore` (UI state: view, tool, panels, toasts, tab list) and `canvasStore` (the open canvas: nodes, edges, viewport, undo history, `rev`).
4. **How does a change on the canvas get saved?** — every mutation bumps `rev`; a `canvasStore.subscribe` in `controller.ts` debounces 500 ms and calls `saveNow()` → `StorageAdapter.saveCanvas` → IndexedDB.
5. **What is "a tab" technically?** — a string in `appStore.view`; `BrollCanvasApp` shows the matching component (canvas is hidden with `display:none`, the others mount/unmount).
6. **Where is the one place a prompt becomes pixels?** — `gen/engine.ts` (`generateImage`/`generateVideo`) → `jobQueue` → a transport (`placeholder.ts` or `flow/flowClient.ts`).
7. **Is there a kernel/plugin system?** — No. A layered modular monolith; tabs are vertical slices sharing zustand stores and a blob store.
8. **Why does `BrollCanvasApp` guard `initApp()` with a ref?** — React StrictMode runs effects twice in development.
