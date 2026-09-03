# Chapter 04 — The core: app shell, the two stores, the controller, and storage (the closest thing to a "kernel")

> **Files covered:** [src/main.tsx](../../src/main.tsx) · [src/BrollCanvasApp.tsx](../../src/BrollCanvasApp.tsx) · [src/types.ts](../../src/types.ts) · [src/state/appStore.ts](../../src/state/appStore.ts) · [src/state/canvasStore.ts](../../src/state/canvasStore.ts) · [src/state/controller.ts](../../src/state/controller.ts) · [src/storage/storage.ts](../../src/storage/storage.ts) · [src/storage/migrations.ts](../../src/storage/migrations.ts) · [src/utils/ids.ts](../../src/utils/ids.ts) · [src/utils/format.ts](../../src/utils/format.ts) · [src/canvas/rfInstance.ts](../../src/canvas/rfInstance.ts) · [src/projects/projectsStore.ts](../../src/projects/projectsStore.ts) · [src/projects/types.ts](../../src/projects/types.ts) · [src/projects/ProjectGate.tsx](../../src/projects/ProjectGate.tsx) · [tests/history.test.ts](../../tests/history.test.ts) · [tests/storage.test.ts](../../tests/storage.test.ts) · [tests/projects.test.ts](../../tests/projects.test.ts)
>
> **Read this after:** chapters 01, 02, 03   **Time to read:** ~70 min

---

## 1. What this part is for (plain words)

You asked: *"how is the core execution happening — are we using a kernel on top of which everything has been added?"*

**Honest answer: there is no kernel.** There is no operating-system-style core, no plugin host, no message bus, no event loop of our own. Nothing in this codebase "boots modules" or "loads extensions". What *plays the role* of a core is a small set of ordinary JavaScript modules (files) that every other part of the app imports and calls. Those modules are:

1. **React** — the UI engine. It is a library we did not write. It re-draws parts of the screen whenever the data they show changes. (Think of it as the "screen driver".)
2. **Two zustand stores** — `useApp` in [appStore.ts](../../src/state/appStore.ts) holds *UI* state (which tab is open, which panel is open, toasts). `canvasStore` in [canvasStore.ts](../../src/state/canvasStore.ts) holds the *one open canvas*: its nodes, edges, viewport and undo history. (Think of these as the "RAM" of the app.)
3. **The controller** — [controller.ts](../../src/state/controller.ts) is the only module that loads and saves canvases, switches between canvases, and ingests dropped files. (Think of it as the "receptionist" — the UI never walks into the filing room itself.)
4. **The `StorageAdapter` interface** — [storage.ts](../../src/storage/storage.ts) is the one door to persistent storage (IndexedDB today; an alternate backend — files on disk, a server, a future host shell — implements the same nine methods later). (Think of it as the "filing room".)
5. **Projects** — [projectsStore.ts](../../src/projects/projectsStore.ts) + [ProjectGate.tsx](../../src/projects/ProjectGate.tsx) decide *which* canvases you can see. Every canvas belongs to exactly one project.

Everything else in the app — the Library tab (chapter 11), the Documents tab (chapter 12), Prompts (chapter 13), the generation engine (chapter 09) — is a separate "vertical slice": a folder with its own zustand store and its own IndexedDB database, that *plugs into* this spine by importing from it. They are not loaded by the core; they are simply imported by `BrollCanvasApp.tsx`, which lists them all by name.

So the picture is: **a spine, not a kernel.** This chapter explains every bone of that spine.

---

## 2. Words you need to know first

- **module** — one `.ts` / `.tsx` file. A module can `export` things (functions, values, types) and `import` things from other modules. Imports run once; the module becomes a shared **singleton** (one instance that everyone shares) in memory.
- **component** — a JavaScript function whose name starts with a capital letter and which returns JSX (HTML-looking markup). React calls it to know what to draw. Example: `BrollCanvasApp`, `ProjectGate`.
- **JSX** — the `<TopBar />` syntax inside `.tsx` files. It is compiled to ordinary function calls.
- **props** — the inputs of a component, passed like HTML attributes: `<BrollCanvasApp storage={x} />`. Here `storage` is a prop.
- **state (React)** — data that can change over time and that React watches. When it changes, React re-renders.
- **re-render** — React calls your component function again, compares the new JSX with the old, and updates only the changed parts of the real page (the DOM).
- **hook** — a special function whose name starts with `use…` that a component calls to get a power: `useState` (local state), `useEffect` (run code after the screen is drawn), `useRef` (a box whose value survives re-renders but does not cause them), and custom ones like `useApp`, `useCanvas`, `useShortcuts`.
- **`useEffect`** — "after React has drawn, run this function". Used for things that are not drawing: starting timers, loading data, adding window listeners.
- **`useRef`** — a small mutable box `{ current: ... }` kept across re-renders. Changing `.current` does NOT re-render. Used here as a "did we already boot?" flag.
- **callback** — a function you hand to someone else so they can call it later (the `upgrade` function given to `openDB`, or the listener given to `subscribe`).
- **factory** — a function whose only job is to build and return a brand-new object each time you call it. `createCanvasStore()` is a factory for canvas stores.
- **context (React)** — React's way of handing a shared value to every component below a "provider" without passing it through props by hand. `ReactFlowProvider` is such a provider; React Flow's hooks read from it, so they only work underneath it.
- **StrictMode** — a React development-only wrapper that intentionally runs effects twice (mount → unmount → mount) to catch bugs. In production it does nothing.
- **store (zustand)** — one JavaScript object that holds data plus functions that change that data. Components *subscribe* to a slice of it.
- **zustand** — a tiny library (`zustand` in `package.json`) that builds stores. `create(...)` makes a React hook that is also a store. `createStore(...)` (from `zustand/vanilla`) makes a plain store with no React attached.
- **selector** — the small function you pass to a store hook: `useApp((s) => s.view)`. It picks one piece. React re-renders that component **only when that piece changes** (compared with `Object.is`, JavaScript's strictest "is this the exact same value?" check — for objects and arrays that means the same object, not an equal-looking copy).
- **subscribe** — "call me whenever the store changes". `store.subscribe((state, prevState) => ...)`. The controller's autosave is one subscription.
- **`getState()` / `setState()`** — read or write the whole store from *outside* React (from plain functions). `useApp.getState().toast("hi")`.
- **controller** — here, a plain module of async functions (`enterProject`, `switchToCanvas`, `ingestFiles`…) that coordinate stores and storage. Not a class. Not React.
- **adapter** — an object that implements an *interface* (a list of method names and signatures) so that callers do not care which real technology sits behind it. `StorageAdapter` is the interface; `IdbStorage` is the adapter for IndexedDB.
- **interface (TypeScript)** — a description of the *shape* of an object: which properties and methods it must have. It disappears at run time.
- **IndexedDB** — a database that lives inside the browser / webview. It stores JavaScript objects (not just strings) under keys, grouped in **object stores** (like tables). Every call is asynchronous (returns later). Data survives restarts.
- **`idb`** — a small library (`idb` in `package.json`) that wraps IndexedDB's old callback API with Promises: `openDB`, `db.get`, `db.put`, `db.getAll`, `db.delete`.
- **object store** — a "table" inside an IndexedDB database. This app's main database `broll-canvas` has three: `canvases`, `meta`, `posters`.
- **`localStorage`** — a much simpler browser storage: string key → string value, synchronous, about 5 MB. Used here only for small preferences (keys start with `bcv:`).
- **webview** — the embedded browser window Tauri opens (WebView2 on Windows). Our React app runs inside it. IndexedDB and localStorage live inside the webview's profile folder on disk.
- **Promise / async / await** — a value that arrives later. `await` pauses the current function until it arrives; other code keeps running meanwhile.
- **microtask** — a tiny job queued to run right after the current function finishes but before the browser paints. `queueMicrotask(fn)`.
- **debounce** — "wait until the user has stopped for N ms, then act once". Autosave waits 500 ms after the last change.
- **rev** — short for revision: a counter that goes up by one on every change worth saving. The controller compares `rev` with `lastSavedRev` to know whether a save is needed.
- **deep copy / shallow copy** — a deep copy duplicates an object *and everything inside it* (nested objects and arrays too), so nothing is shared with the original. A shallow copy duplicates only the outer container (for example a new array) while the items inside are still the very same objects.
- **snapshot (history)** — a deep copy of `{nodes, edges}` taken *before* a change, pushed on a `past` stack so Undo can restore it.
- **cascade (delete)** — deleting a parent also deletes everything that belongs to it. Deleting a project deletes its canvases and documents.
- **`structuredClone`** — a built-in browser function that deep-copies plain data (objects, arrays, numbers, strings, Blobs, ArrayBuffers). It throws on functions.
- **ArrayBuffer** — a fixed-size chunk of raw bytes in memory, with no type label attached. The `posters` store keeps poster bytes in this form.
- **hydrate** — fill in a placeholder with real data that arrived later (e.g. a dropped video card gets its duration, size, poster). Hydration is NOT a user action so it is NOT undoable.
- **poster** — a small JPEG thumbnail of a video/image, stored as bytes in the `posters` object store under a string key like `poster:<nodeId>`.
- **blob** — a bag of raw bytes with a MIME type (a label like `image/jpeg` that says what kind of bytes they are). **object URL** — a fake `blob:` URL the browser makes from a blob so an `<img>` can show it (chapter 08).
- **probe** — open a media file off-screen to read its duration, width, height, and make a poster (chapter 08).
- **queue / worker pool** — a list of jobs where only N run at once. `IngestQueue(2)` runs two probes at a time.
- **node / edge (React Flow)** — a card on the canvas / a line between two cards. React Flow (`@xyflow/react`) is the canvas library (chapter 05).
- **viewport** — where the camera is: `{x, y, zoom}`. Saved per canvas.
- **handle (React Flow)** — a connection dot on a node; edges attach to handles (`sourceHandle`, `targetHandle`).
- **`CanvasDoc`** — the JSON shape of one saved canvas. **`CanvasMeta`** — the light version (id, name, updatedAt, projectId) for the tab strip.
- **schema / `SCHEMA_VERSION`** — the agreed shape of saved JSON and its version number. **migration** — code that turns an old saved shape into the current one on load.
- **`WorkspaceIndex`** — `{ order: string[], activeId }` — the tab order and the last active canvas id, stored once under key `"index"` in the `meta` store.
- **project** — the outer folder every canvas and document lives in. Only one project is open at a time (`useProjects.activeId`).
- **ProjectGate** — the first screen: pick or create a project.
- **pub/sub (publish / subscribe)** — "tell me when X happens" without the publisher importing the listener. `onEdgeCreated(fn)` is the one pub/sub hook in the core.
- **dynamic `import()`** — load a module *later*, on demand, returning a Promise. The usual reason to use it is to stop two modules importing each other in a circle. The core uses it once, for `libraryStore` inside `controller.ts` — see §7.2 for what I could and could not confirm about why.
- **import cycle** — A imports B and B imports A. JavaScript allows it but one side sees `undefined` at load time; the code avoids it on purpose.
- **seam** — a deliberately thin line in the code where one implementation can be swapped for another (the storage seam, the engine seam).
- **vertical slice** — a feature folder that owns its UI, its store, and its storage, and touches the core only through a few imports.
- **transport** — (chapter 09) the thing that actually sends a generation request; mentioned here only as a term.
- **LOD** — level of detail (chapter 05); `avgColor` on nodes exists for it.

---

## 3. The big picture

```text
 index.html ──► main.tsx ──► <StrictMode><BrollCanvasApp/></StrictMode>
                                   │
                                   │ useEffect (once): setStorage(prop?) ; initApp()
                                   ▼
 ┌───────────────────────────────────────────────────────────────────────────────┐
 │  THE SPINE (this chapter)                                                     │
 │                                                                               │
 │   ┌──────────────┐   selectors    ┌─────────────────┐   ┌──────────────────┐  │
 │   │  React tree  │◄──────────────►│  useApp         │   │  useProjects     │  │
 │   │  (TopBar,    │                │  (appStore.ts)  │   │ (projectsStore)  │  │
 │   │  TabsBar,    │   selectors    │  UI state only  │   │  which project   │  │
 │   │  FlowCanvas, │◄──────┐        └────────▲────────┘   └────────▲─────────┘  │
 │   │  panels…)    │       │                 │ getState/set        │            │
 │   └──────┬───────┘       │                 │                     │            │
 │          │ calls         ▼                 │                     │            │
 │          │        ┌──────────────┐   ┌─────┴─────────────────────┴───────┐    │
 │          │        │ canvasStore  │◄──┤  controller.ts                    │    │
 │          └───────►│ (vanilla     │   │  initApp / enterProject / open…   │    │
 │                   │  zustand)    │   │  autosave subscription (500 ms)   │    │
 │                   │ nodes, edges,│──►│  ingestFiles / enqueueProbe       │    │
 │                   │ past/future, │sub└───────────────┬───────────────────┘    │
 │                   │ rev          │                   │ getStorage()           │
 │                   └──────────────┘                   ▼                        │
 │                                           ┌────────────────────┐             │
 │                                           │  StorageAdapter    │  interface  │
 │                                           │  (storage.ts)      │             │
 │                                           └─────────┬──────────┘             │
 │                                                     │ implemented by         │
 │                                           ┌─────────▼──────────┐             │
 │                                           │  IdbStorage        │             │
 │                                           │  IndexedDB         │             │
 │                                           │  "broll-canvas"    │             │
 │                                           │  canvases/meta/    │             │
 │                                           │  posters           │             │
 │                                           └────────────────────┘             │
 └───────────────────────────────────────────────────────────────────────────────┘
          ▲ import + call                 ▲ import + call              ▲
          │                               │                            │
   ┌──────┴──────┐   ┌─────────────┐  ┌───┴─────────┐  ┌──────────┐ ┌─┴────────┐
   │ gen/        │   │ library/    │  │ docs/       │  │ prompts/ │ │ media/   │
   │ (ch 09-10)  │   │ (ch 11)     │  │ (ch 12)     │  │ (ch 13)  │ │ (ch 08)  │
   │ own store   │   │ own store + │  │ own store + │  │ own store│ │ probe,   │
   │ mutate()    │   │ own IDB db  │  │ own IDB db  │  │ + IDB db │ │ posters  │
   └─────────────┘   └─────────────┘  └─────────────┘  └──────────┘ └──────────┘
```

Walk through it from the top. The browser loads `index.html`, which loads `main.tsx`, which tells React to draw one component, `<BrollCanvasApp/>`. That component does two jobs: once, it runs `initApp()` (boot); always, it draws the whole screen — either the project gate or the full editor with its bars and panels.

Every component on screen reads its data with a **selector** from one of three stores: `useApp` (UI state), `useCanvas` (the open canvas), `useProjects` (projects). Components *never* open storage themselves. When they need something saved or loaded (open a canvas, create one, drop files), they call a function in **`controller.ts`**. The controller talks to the stores and to **`getStorage()`**, which returns whatever object currently implements `StorageAdapter` — by default an `IdbStorage` writing to the IndexedDB database named `broll-canvas`.

The controller also installs one **subscription** on `canvasStore`: each time `rev` changes, a 500 ms timer is (re)started; when it fires, the canvas is serialized and saved. That is autosave.

**The everyday analogy:** the app is an office. React is the display board. The stores are the whiteboards everyone reads from. The controller is the receptionist: if a visitor (a component) wants a file, they ask the receptionist, who goes to the filing room (the storage adapter). The filing room today is a set of IndexedDB drawers, but the receptionist only knows the drawer labels (`listCanvases`, `saveCanvas`…), so the drawers could be swapped for a real cabinet (disk files) without the receptionist noticing. The other tabs (Library, Documents, Prompts) are other departments, each with its own filing drawer, which visit the same receptionist when they need a canvas.

---

## 4. Step by step: what happens when… (the traces)

### 4.1 Life of app start (boot)

This is the exact boot order. Every step is a real line.

1. **`index.html`** has `<div id="root"></div>` and `<script type="module" src="/src/main.tsx">` ([index.html:16-17](../../index.html#L16)). Vite (chapter 02) serves that script.
2. **[main.tsx](../../src/main.tsx)** imports the React Flow CSS and `styles.css` ([main.tsx:8-9](../../src/main.tsx#L8)), logs `[boot] main.tsx` with a timestamp ([main.tsx:11](../../src/main.tsx#L11)), installs two window-level error loggers ([main.tsx:12-13](../../src/main.tsx#L12)), and calls `createRoot(...).render(<StrictMode><BrollCanvasApp /></StrictMode>)` ([main.tsx:16-20](../../src/main.tsx#L16)).
3. **`BrollCanvasApp`** ([BrollCanvasApp.tsx:41](../../src/BrollCanvasApp.tsx#L41)) runs. It reads `linesOpen`, `ready`, `view` from `useApp` and `projectOpen` from `useProjects` ([BrollCanvasApp.tsx:42-45](../../src/BrollCanvasApp.tsx#L42)). `ready` is `false` at first ([appStore.ts:100](../../src/state/appStore.ts#L100)), `activeId` is `null` ([projectsStore.ts:53](../../src/projects/projectsStore.ts#L53)).
4. It calls `useShortcuts()` ([BrollCanvasApp.tsx:46](../../src/BrollCanvasApp.tsx#L46)) — a hook that installs the global keyboard listeners (chapter 15).
5. Because `ready` is false, the gate branch is skipped and the full editor tree renders ([BrollCanvasApp.tsx:65-98](../../src/BrollCanvasApp.tsx#L65)) with a "Loading canvas…" overlay ([BrollCanvasApp.tsx:95](../../src/BrollCanvasApp.tsx#L95)) because `!ready`.
6. After the first draw, the `useEffect` runs ([BrollCanvasApp.tsx:49-54](../../src/BrollCanvasApp.tsx#L49)). The `booted` ref guard makes sure the body runs once even though StrictMode runs effects twice in dev ([BrollCanvasApp.tsx:50](../../src/BrollCanvasApp.tsx#L50)). If a `storage` prop was given (a test, or a future host shell), `setStorage(storage)` is called ([BrollCanvasApp.tsx:52](../../src/BrollCanvasApp.tsx#L52)). Then `void initApp()` ([BrollCanvasApp.tsx:53](../../src/BrollCanvasApp.tsx#L53)). (`void` just means "I know this returns a Promise and I am not waiting for it.")
7. **`initApp`** ([controller.ts:120](../../src/state/controller.ts#L120)) awaits `useProjects.init()`, then — since Phase 5 — the library, docs and prompts inits together (each memoizes its in-flight promise, so a view or a bridge that asks later joins the same load), writes one `[boot]` Terminal line per step with its milliseconds, and only then `setReady(true)`. Boot reads **no media bytes**: the old warm-ups (every clip URL, every prompt image) are gone — blob-backed items resolve lazily through the kernel URL cache. `enterProject` then awaits `pruneCanvasRoots` on the initialised Library store instead of firing it into the void.
8. **`useProjects.init`** ([projectsStore.ts:55-93](../../src/projects/projectsStore.ts#L55)) opens the `broll-projects` IndexedDB database, reads all projects. If there are **zero** projects but there are canvases or documents from an older version of the app, it creates a project called `"My project"` and stamps every unstamped canvas with its id ([projectsStore.ts:62-90](../../src/projects/projectsStore.ts#L62)) — the one-time migration. Then `set({ ready: true, projects: map })`.
9. `setReady(true)` ([appStore.ts:131](../../src/state/appStore.ts#L131)) changes `useApp.ready`. `BrollCanvasApp` selected `ready`, so it re-renders. Now `ready && !projectOpen` is true → it returns only `<ProjectGate />` and `<Toasts />` ([BrollCanvasApp.tsx:56-63](../../src/BrollCanvasApp.tsx#L56)). The whole editor tree unmounts.
10. The user clicks a project row → `open(id)` ([ProjectGate.tsx:29-32](../../src/projects/ProjectGate.tsx#L29)): first `useProjects.getState().openProject(id)` (sets `activeId`, bumps `lastOpenedAt`, persists — [projectsStore.ts:110-119](../../src/projects/projectsStore.ts#L110)), then `void enterProject(id)`.
11. Because `activeId` is now non-null, `BrollCanvasApp` re-renders and mounts the full editor (React Flow included). Meanwhile…
12. **`enterProject`** ([controller.ts:108-132](../../src/state/controller.ts#L108)) lists this project's canvas metas and reads the `WorkspaceIndex` ([controller.ts:110-111](../../src/state/controller.ts#L110)). It picks a target: the index's `activeId` if it belongs to this project; else the first id in `index.order` that belongs to this project; else the first meta; else `null` ([controller.ts:113-116](../../src/state/controller.ts#L113)). If `null` (a brand-new project), it creates an empty `"Canvas 1"` doc, saves it, appends it to the index ([controller.ts:118-123](../../src/state/controller.ts#L118)). It clears the Documents tab selection if that document belongs to another project ([controller.ts:125-126](../../src/state/controller.ts#L125)), sets `view` to `"canvas"` ([controller.ts:127](../../src/state/controller.ts#L127)), and calls `openCanvas(target)` ([controller.ts:128](../../src/state/controller.ts#L128)).
13. **`openCanvas`** ([controller.ts:147-158](../../src/state/controller.ts#L147)) loads the raw doc from storage ([controller.ts:149](../../src/state/controller.ts#L149)), runs `migrateDoc` on it ([controller.ts:150](../../src/state/controller.ts#L150)), stamps a `projectId` if somehow missing ([controller.ts:152](../../src/state/controller.ts#L152)), and calls `canvasStore.getState().loadDoc(doc)` ([controller.ts:153](../../src/state/controller.ts#L153)) — which replaces nodes/edges/viewport, empties `past`/`future`, and resets `rev` to 0 ([canvasStore.ts:353-354](../../src/state/canvasStore.ts#L353)). Then `lastSavedRev = 0` ([controller.ts:154](../../src/state/controller.ts#L154)) so the fresh load is not re-saved.
14. `getRf()?.setViewport(doc.viewport)` ([controller.ts:155](../../src/state/controller.ts#L155)) restores the camera *if* React Flow has already mounted. (My reading: at this moment it may not have — the gate was on screen a few milliseconds ago. That is why `FlowCanvas`'s `onInit` *also* does `rf.setViewport(canvasStore.getState().viewport)` ([FlowCanvas.tsx:461-481](../../src/canvas/FlowCanvas.tsx#L461)). Whichever side arrives last wins, so the viewport is restored either way.)
15. The index's `activeId` is updated ([controller.ts:156-156](../../src/state/controller.ts#L156)) and **`refreshTabList(doc.id)`** ([controller.ts:91-99](../../src/state/controller.ts#L91)) rebuilds the tab strip: metas ordered by `index.order`, unknown ones appended, then **filtered to the active project** ([controller.ts:98](../../src/state/controller.ts#L98)) and pushed into `useApp.setCanvases(list, activeId)`.
16. `TabsBar` selected `canvases` and `activeId` ([TabsBar.tsx:13-20](../../src/canvas/TabsBar.tsx#L13)), so it re-renders with the tabs. `FlowCanvas` selected `nodes`/`edges` ([FlowCanvas.tsx:223-235](../../src/canvas/FlowCanvas.tsx#L223)) so the cards appear. **The user sees their canvas.**
17. Last, back in `enterProject`, a dynamic `import("../library/libraryStore")` runs `pruneCanvasRoots(ix.order, projectId)` ([controller.ts:129-131](../../src/state/controller.ts#L129)) so the Library forgets "canvas roots" that point at canvases that no longer exist (chapter 11).

What is async: everything from step 7 on (IndexedDB calls). What is saved: a new `Canvas 1` doc + index (step 12) only for an empty project; the `activeId` in the index (step 15); the project's `lastOpenedAt` (step 10). What is undoable: nothing — `loadDoc` empties history.

### 4.2 Life of one edit → autosave

Say the user drags a card 40 px to the right.

1. React Flow fires `onNodeDragStart` → `canvasStore.getState().snapshot()` ([FlowCanvas.tsx:480-500](../../src/canvas/FlowCanvas.tsx#L480)). `snapshot` deep-copies `{nodes, edges}` onto `past` and empties `future` ([canvasStore.ts:164-168](../../src/state/canvasStore.ts#L164)). **One undo step per drag.**
2. While dragging, React Flow fires `onNodesChange` many times per second with "position" changes. `onNodesChange` applies them with `applyNodeChanges` and bumps `rev` each time ([canvasStore.ts:138-128](../../src/state/canvasStore.ts#L138)). No snapshot here — otherwise Undo would need 60 presses to undo one drag.
3. Each `set(...)` wakes every subscriber. The controller's subscription ([controller.ts:66-68](../../src/state/controller.ts#L66)) sees `s.rev !== prev.rev && s.id` and calls `scheduleSave()` ([controller.ts:34-37](../../src/state/controller.ts#L34)), which clears any pending timer and starts a new 500 ms one. **Debounce.**
4. The user lets go. 500 ms of quiet pass. The timer fires `saveNow()` ([controller.ts:39-63](../../src/state/controller.ts#L39)): it clears the timer, reads the store, returns early if `!s.id || s.rev === lastSavedRev` ([controller.ts:45](../../src/state/controller.ts#L45)), calls `s.serialize()` ([controller.ts:46](../../src/state/controller.ts#L46)) to build a `CanvasDoc` ([canvasStore.ts:366-368](../../src/state/canvasStore.ts#L366)), stamps `projectId` if missing ([controller.ts:47](../../src/state/controller.ts#L47)), `await getStorage().saveCanvas(doc)` ([controller.ts:49](../../src/state/controller.ts#L49)), then `lastSavedRev = s.rev` ([controller.ts:50](../../src/state/controller.ts#L50)), logs `canvas.saved` with node/edge counts and ms ([controller.ts:51-56](../../src/state/controller.ts#L51)), and updates the tab strip's `name`/`updatedAt` for that canvas ([controller.ts:58-62](../../src/state/controller.ts#L58)).
5. `IdbStorage.saveCanvas` does `d.put("canvases", doc, doc.id)` ([storage.ts:59-62](../../src/storage/storage.ts#L59)). The whole doc (all nodes and edges) is written as one record.

Timeline diagram:

```text
time (ms)   0      80     160    240  ... 600         740            1240
user        press  drag   drag   drag     release     (quiet)        (quiet)
store.rev   —      1      2      3        (no change)
snapshot    YES    no     no     no
timer       —     start  reset  reset     (still 500ms from 240) ─► FIRES at 740
saveNow                                                             serialize
                                                                    → IDB put
                                                                    lastSavedRev = 3
                                                                    console: canvas.saved
```

Important: `rev` counts *every* store write including selection clicks (React Flow sends selection through `onNodesChange` too), so clicking a card also schedules a save. Cheap, and keeps "what is selected" persisted with the doc.

### 4.3 Life of Undo (Ctrl+Z)

1. Key press → the keymap entry calls `canvasStore.getState().undo()` ([keymap.ts:131](../../src/shortcuts/keymap.ts#L131)).
2. `undo` ([canvasStore.ts:182-180](../../src/state/canvasStore.ts#L182)) takes the last `Snap` from `past`. If none, returns `s` unchanged (no re-render). Otherwise it pushes a snapshot of the *current* nodes/edges onto `future`, restores `nodes`/`edges` from the snapshot, and bumps `rev`.
3. Because `rev` moved, autosave fires 500 ms later — **undo is persisted like any edit.**
4. `redo` is the mirror ([canvasStore.ts:194-192](../../src/state/canvasStore.ts#L194)).

History model diagram:

```text
            past (max 50)                present         future
before:    [S0][S1][S2]                    P               []
undo  →    [S0][S1]                        S2              [P]
undo  →    [S0]                            S1              [P][S2]
redo  →    [S0][S1]                        S2              [P]
new edit → snapshot(): [S0][S1][S2']       P'              []   ← future is thrown away
```

The cap: `past.slice(-(HISTORY_LIMIT - 1))` keeps the newest 49, then the new one is added = 50 ([canvasStore.ts:43](../../src/state/canvasStore.ts#L43), [canvasStore.ts:178](../../src/state/canvasStore.ts#L178)).

**Which actions take a snapshot (are undoable)** — checked in the code:
- `onConnect` (a hand-drawn edge) — [canvasStore.ts:157](../../src/state/canvasStore.ts#L157)
- `mutate(fn)` by default — [canvasStore.ts:164](../../src/state/canvasStore.ts#L164)
- `addGenNode` — [canvasStore.ts:210](../../src/state/canvasStore.ts#L210)
- `addTextNode` — [canvasStore.ts:224](../../src/state/canvasStore.ts#L224)
- `addAssetPlaceholders` (only if `files.length > 0`) — [canvasStore.ts:241](../../src/state/canvasStore.ts#L241)
- `commitPrompt` (only if the prompt actually changed) — [canvasStore.ts:285](../../src/state/canvasStore.ts#L285)
- `deleteSelected` (only if something is doomed) — [canvasStore.ts:300](../../src/state/canvasStore.ts#L300)
- `duplicateSelected` — [canvasStore.ts:313](../../src/state/canvasStore.ts#L313)
- Plus explicit `snapshot()` calls from outside: drag start and selection-drag start in FlowCanvas ([FlowCanvas.tsx:481](../../src/canvas/FlowCanvas.tsx#L481), [FlowCanvas.tsx:486](../../src/canvas/FlowCanvas.tsx#L486)), the batch "append to prompts" modal ([FlowCanvas.tsx:486](../../src/canvas/FlowCanvas.tsx#L486)), and others (11 call sites in `src/`: three in `FlowCanvas`, two each in `frameAssign.ts` and `spawnGens.ts`, one each in `ToolsRail`, `clipboard`, `genFeature`, `LibraryView`).

**Which deliberately do NOT snapshot:**
- `onNodesChange` / `onEdgesChange` — continuous; would flood history.
- `setViewport` — panning is not an edit.
- `updateNodeData` — "Patch one node's data without an undo snapshot (status/progress)" ([canvasStore.ts:84](../../src/state/canvasStore.ts#L84)).
- `hydrateAsset` — background data arriving ([canvasStore.ts:6-9](../../src/state/canvasStore.ts#L6)).
- `refreshEdges`, `rename`, `selectAll`, `clearSelection`, `loadDoc`.
- `mutate(fn, { snapshot: false })` — used 27 times, mostly by the generation feature for layout nudges and status flips (grep `snapshot: false`).

Note that `undo` restores **only nodes and edges**. The canvas name and viewport are not part of a `Snap` ([canvasStore.ts:47-49](../../src/state/canvasStore.ts#L47)).

### 4.4 Life of a tab switch

1. Click a tab → `switchToCanvas(c.id)` ([TabsBar.tsx:36](../../src/canvas/TabsBar.tsx#L36)).
2. `switchToCanvas` ([controller.ts:161-166](../../src/state/controller.ts#L161)) returns if already active; else `await saveNow()` first — "never lose an edit to a fast tab switch" ([controller.ts:164](../../src/state/controller.ts#L164)). `saveNow` also cancels the pending timer, so the old canvas cannot be saved *after* the store has been swapped.
3. `await openCanvas(id)` — same as boot steps 13–16. `loadDoc` swaps the whole store contents; history resets.
4. Console: `canvas.switch` with ms ([controller.ts:166](../../src/state/controller.ts#L166)).

Keyboard versions: `Ctrl+Tab` / `Ctrl+Shift+Tab` → `cycleCanvas(±1)` ([keymap.ts:165](../../src/shortcuts/keymap.ts#L165), [keymap.ts:172](../../src/shortcuts/keymap.ts#L172)); `Ctrl+1…9` → `jumpToCanvas(n)` ([keymap.ts:207](../../src/shortcuts/keymap.ts#L207)). Both read `useApp.canvases` (already filtered to the project and ordered) and call `switchToCanvas`.

### 4.5 Life of a file drop (the core's part — media details are chapter 08)

1. OS drop lands in `FlowCanvas`, which converts the screen point to canvas coordinates and calls `ingestFiles(files, pos)` ([FlowCanvas.tsx:396](../../src/canvas/FlowCanvas.tsx#L396)).
2. `ingestFiles` ([controller.ts:312-313](../../src/state/controller.ts#L312)): `filterMedia` drops non-media files and toasts how many were ignored ([controller.ts:314-306](../../src/state/controller.ts#L314)); returns if nothing is left; logs `ingest.dropped`; calls `canvasStore.addAssetPlaceholders(kept, origin)` ([controller.ts:319](../../src/state/controller.ts#L319)) which takes ONE snapshot, lays the files out on a grid and inserts `"processing"` cards instantly ([canvasStore.ts:239-256](../../src/state/canvasStore.ts#L239)); then `app.bumpQueue(created.length)` ([controller.ts:320](../../src/state/controller.ts#L320)) so the status bar shows the count; then `enqueueProbe(created)`.
3. `enqueueProbe` ([controller.ts:341-400](../../src/state/controller.ts#L341)): for each new card, immediately corrects `kind` from the file name ([controller.ts:273-266](../../src/state/controller.ts#L273)) and pushes a job into `queue` — an `IngestQueue(2)` ([controller.ts:261](../../src/state/controller.ts#L302)), so **at most two probes run at once**. Since Phase 4 each probe is also an `ingest.probe` **run** in the kernel registry (visible in the Processes tab, not cancellable). Since Phase 5 the job is **cache-first** ([controller.ts:341](../../src/state/controller.ts#L341)): `identify(file)` (size + mtime — a session blob never caches; the browser `File` knows them; a disk path is `stat`-ed once) → `probeCache.lookup` → a **hit** whose shared poster still exists hydrates the card from `{meta, posterKey}` with no decoder (`ingest.probed {cached: true}`, a `cache hit` debug line) → otherwise `toMediaSrc` → `probeAndPoster` (two nodes of one file share ONE in-flight probe) → `setPoster("poster:h:<hash>")` (content-keyed, shared; a session blob keeps `poster:<nodeId>`) → `primePosterUrl` → `probeCache.remember` → `hydrateAsset(ready)` → run `done`; on error `hydrateAsset(error)` → run `failed`; `finally workPending(-1, "ingest")`. `ingestStats()` ([controller.ts:309](../../src/state/controller.ts#L309)) reports the queue depth to the Processes tab and `system.snapshot`.
4. Each `hydrateAsset` bumps `rev` (no snapshot) → autosave. The card flips from spinner to poster.

So: the snapshot (undo step) is taken once at step 2; the poster bytes are saved in the `posters` store; the node JSON (with `posterKey`) is saved by autosave.

### 4.6 Life of "delete this canvas"

Two buttons in the tab strip's delete menu ([TabsBar.tsx:68-90](../../src/canvas/TabsBar.tsx#L68)): **Safe delete** → `deleteActiveCanvas("safe")`, **Delete canvas + its library items** → `deleteActiveCanvas("purge")`.

`deleteActiveCanvas` ([controller.ts:195-230](../../src/state/controller.ts#L195)):
1. Reads the index; `others` = every other canvas id in the global order ([controller.ts:200-200](../../src/state/controller.ts#L200)).
2. Dynamically imports `libraryStore` ([controller.ts:208](../../src/state/controller.ts#L208)) — see §7 for why.
3. **safe** and there is another canvas: pick the target (the one just before it in order, else the first); load it; if the current canvas has nodes, append them to the target shifted right of the target's right-most node + 140 px, append all edges, save the target, and tell the library to `retargetCanvasRoot(id, targetId, target.name)` ([controller.ts:202-215](../../src/state/controller.ts#L202)).
4. **purge** (or safe with no other canvas): `useLibrary.getState().purgeCanvasRoot(id)` — forget library items that only lived on this canvas ([controller.ts:224](../../src/state/controller.ts#L224)).
5. `storage.deleteCanvas(id)`; rebuild `order` without it; if `order` is now empty, create a fresh `"Canvas 1"` ([controller.ts:226-226](../../src/state/controller.ts#L226)); pick `nextId` (the previous neighbour or the first); `setIndex`; `openCanvas(nextId)` ([controller.ts:227-229](../../src/state/controller.ts#L227)).

Nothing here is undoable. The poster blobs of the deleted canvas's nodes are **not** deleted from the `posters` store (I found no `deletePoster` call in this path).

### 4.7 Life of "back to projects"

`TopBar`'s project chip → `leaveProject()` ([TopBar.tsx:14](../../src/canvas/TopBar.tsx#L14)) → `await saveNow(); useProjects.getState().closeProject()` ([controller.ts:141-144](../../src/state/controller.ts#L141)) → `activeId = null` ([projectsStore.ts:121](../../src/projects/projectsStore.ts#L121)) → `BrollCanvasApp` re-renders the gate ([BrollCanvasApp.tsx:56](../../src/BrollCanvasApp.tsx#L56)). The canvas store still holds the old canvas in memory; it is simply not shown, and `enterProject` will `loadDoc` over it next time.

---

## 5. File by file

### 5.1 [src/main.tsx](../../src/main.tsx) — the 20-line entry point

**(a) Purpose.** Mount `<BrollCanvasApp/>` into `#root`. Nothing else. The header comment says why it is tiny: *"the whole app lives in `<BrollCanvasApp/>` so it can be mounted by tests (or a future host shell) with a different StorageAdapter"* ([main.tsx:1-5](../../src/main.tsx#L1)).

**(b) Exports.** None.

**(c) Logic.**
- Imports the React Flow stylesheet and the app stylesheet ([main.tsx:8-9](../../src/main.tsx#L8)) — CSS imports are how Vite bundles styles.
- Logs boot time ([main.tsx:11](../../src/main.tsx#L11)) and registers `window` `error` and `unhandledrejection` listeners that print to the console ([main.tsx:12-13](../../src/main.tsx#L12)). These are the only "global" handlers in the app; they make crashes visible in the WebView2 devtools.
- `createRoot(document.getElementById("root")!).render(<StrictMode><BrollCanvasApp /></StrictMode>)` ([main.tsx:16-20](../../src/main.tsx#L16)).

**(d) Gotchas.** `import BrollCanvasApp` appears *after* the `console.log` lines ([main.tsx:14](../../src/main.tsx#L14)), but ES module imports are **hoisted** (the JavaScript engine treats every `import` as if it were written at the top of the file, and loads them all first) — the module is loaded before any line runs. The log order you see in the console is still: module graph loads, then `[boot] main.tsx`.

### 5.2 [src/BrollCanvasApp.tsx](../../src/BrollCanvasApp.tsx) — the one mountable component

**(a) Purpose.** The whole UI as ONE component. The header says who mounts it: *"The standalone entry (main.tsx) renders it with defaults; tests and future alternate backends can pass their own StorageAdapter through the `storage` prop"* ([BrollCanvasApp.tsx:1-5](../../src/BrollCanvasApp.tsx#L1)).

**(b) Exports.**

| Export | What | Who uses it |
| --- | --- | --- |
| `BrollCanvasAppProps` (interface, [L36-39](../../src/BrollCanvasApp.tsx#L36)) | `{ storage?: StorageAdapter }` — the optional storage override ("test injection / future alternate backends") | tests, or a future host shell; `main.tsx` passes nothing |
| `default BrollCanvasApp` ([L41](../../src/BrollCanvasApp.tsx#L41)) | the component | `main.tsx` |

**(c) Logic, top to bottom.**
- Four selectors ([L42-45](../../src/BrollCanvasApp.tsx#L42)). Note `useProjects((s) => s.activeId !== null)` selects a *boolean*, so the component re-renders only when a project opens/closes, not on every project rename.
- `useShortcuts()` ([L46](../../src/BrollCanvasApp.tsx#L46)) — installs `keydown`/`keyup`/`blur` listeners on `window` once ([useShortcuts.ts:25-101](../../src/shortcuts/useShortcuts.ts#L25)).
- The boot effect ([L48-54](../../src/BrollCanvasApp.tsx#L48)): `booted` is a `useRef(false)`. StrictMode in dev mounts, unmounts, and mounts again, running the effect twice; the ref survives, so `initApp()` runs once. The dependency array is `[storage]`, so if a host ever passed a *different* adapter object later the effect would re-run — but the guard would still skip `initApp`. (So, in practice, `setStorage` is effectively called once.)
- **The gate branch** ([L56-63](../../src/BrollCanvasApp.tsx#L56)): when `ready` is true and no project is open, only `<ProjectGate/>` and `<Toasts/>` render. Everything else — including `ReactFlowProvider` — is unmounted.
- **The editor tree** ([L65-98](../../src/BrollCanvasApp.tsx#L65)): `ReactFlowProvider` (React Flow's context — must wrap anything that uses React Flow hooks) → `div.app-shell` → `TopBar` always; `TabsBar` only when `view === "canvas"` ([L69](../../src/BrollCanvasApp.tsx#L69)); `div.canvas-wrap` is **always mounted but hidden with `display:none`** when another view is active ([L70](../../src/BrollCanvasApp.tsx#L70)). Inside: `LeftRail`, optional `LinesNav`, `div.canvas-stage` with `FlowCanvas`, `CanvasActions`, `LibraryEditor`, `RenameBar`, `DockBar`, `StatusBar`; then `CanvasLibPanel`, `TerminalPanel`, `ToolsRail host="canvas"` ([L71-83](../../src/BrollCanvasApp.tsx#L71)). The other views mount only when selected: `LibraryView`, `PromptsView`, `DocsView`, `SettingsView` ([L85-88](../../src/BrollCanvasApp.tsx#L85)). Then global overlays: `PromptPicker`, `FullscreenOverlay`, `Cheatsheet`, `Toasts`, `ContextMenu`, and the `.boot` overlay while `!ready` ([L89-95](../../src/BrollCanvasApp.tsx#L89)).
- `onContextMenu={(e) => e.preventDefault()}` on `.canvas-wrap` ([L70](../../src/BrollCanvasApp.tsx#L70)) kills the browser's default right-click menu so the app's own `ContextMenu` can own right-click.

**(d) Gotchas.**
- Why hide the canvas with `display:none` instead of unmounting it? My reading: unmounting React Flow would destroy its internal viewport/measurement state and re-measure 2000 cards on every tab switch; hiding keeps it warm. The code has no comment stating this, so treat it as my reading.
- The `view` union ([appStore.ts:43](../../src/state/appStore.ts#L43)) has exactly the five values this file branches on: `canvas`, `library`, `prompts`, `docs`, `settings`. Until Phase 0 it also carried a dead `"gallery"` member that nothing set or rendered (the old Gallery was folded into the Library — see `migrateGalleryData` in [libraryStore.ts:241](../../src/library/libraryStore.ts#L241)); Phase 0 removed that member together with `GalleryView.tsx` / `GalleryDock.tsx` and the canvas's "Make available globally" menu item. `galleryStore.ts` stays (one test imports it) with its `publish` action marked DEPRECATED — see the master table in §6.
- The CSS classes used here (`app-shell`, `canvas-wrap`, `boot`, `gate`) are defined in [styles.css:38-40](../../src/styles.css#L38) and [styles.css:1418](../../src/styles.css#L1418) (chapter 15).

### 5.3 [src/types.ts](../../src/types.ts) — the vocabulary

**(a) Purpose.** Shared TypeScript types. *"every other module speaks in these words"* ([types.ts:2-3](../../src/types.ts#L2)).

**(b) Exports (every one):**

| Export | Line | What |
| --- | --- | --- |
| `SCHEMA_VERSION = 5` (2 before Phase 1; 4 after Phase 2's edge-slot rewrite; 5 after Phase 12 declared the provenance fields) | [L11](../../src/types.ts#L11) | version stamped into every saved `CanvasDoc`; "bumped whenever the saved canvas JSON shape changes" |
| `Tool` | [L11](../../src/types.ts#L11) | `"select" \| "hand"` — the two cursor tools |
| `GenKind` | [L14](../../src/types.ts#L14) | `"imageGen" \| "videoGen"` — generator node types |
| `ModelId` | [L17](../../src/types.ts#L17) | image models `"nano-banana-pro" \| "nano-banana-2"` |
| `VideoModelId` | [L19](../../src/types.ts#L19) | `"veo-3-1" \| "omni-flash"` |
| `VideoMode` | [L21](../../src/types.ts#L21) | `"frames" \| "ingredients"` |
| `Aspect` | [L22](../../src/types.ts#L22) | five aspect ratios |
| `Batch` | [L23](../../src/types.ts#L23) | `1 \| 2 \| 3 \| 4` |
| `AssetKind` / `AssetStatus` | [L25-26](../../src/types.ts#L25) | `"video" \| "image"` / `"processing" \| "ready" \| "error"` |
| `GenNodeData` | [L29-43](../../src/types.ts#L29) | data inside a generator node: `prompt`, `batch`, image settings (`model`, `aspect`), video settings (`videoModel`, `mode`, `durationSec`), `refsCollapsed`, plus `[key: string]: unknown` because React Flow requires node data to be an open record ([L41](../../src/types.ts#L41)) |
| `GenStatus` | [L51](../../src/types.ts#L51) | `"queued" \| "generating" \| "ready" \| "failed" \| "cancelled"` — `cancelled` added in Phase 1 |
| `GenImageData` | [L49-74](../../src/types.ts#L49) | a generated image card: `status`, `error`, `genId`, `batchId`, `blobKey` (key in the posters store), `prompt`, `model`, `aspect`, size, `name`, `avgColor`, curation flags (`picked`, `dimmed`, `stacked`, `liked`), `tags`, `category` |
| `GenVideoData` | [L77-100](../../src/types.ts#L77) | same idea for video: `blobKey` (webm) + `posterKey` (jpeg), `videoModel`, `durationSec` |
| `FlowEdgeData` | [L103-115](../../src/types.ts#L103) | every edge's data: `kind` (`ref` feeds a generator · `result` generator output · `link` misc · `note` text attachment), `slot` (`first`/`last` frame), `deletable`, `tone`, `countLabel` |
| `AssetNodeData` | [L118-153](../../src/types.ts#L118) | a dropped file card: `path` (absolute path in Tauri, `blob:` URL in browser), optional `blobKey`, `name`, `kind`, `status`, `ephemeral` (session-only blob), `dup`, `origin: "uploaded"`, `stacked`, `liked`, `tags`, `category`, `durationSec`, `width`, `height`, `posterKey`, `avgColor`, `contentHash` (**unused today** — its comment at [L149-150](../../src/types.ts#L149) says "Content hash for dedupe/provenance (Media Plane, Phase 5/12). Unused today."), `error` |
| `CanvasDoc` | [L156-165](../../src/types.ts#L156) | **the saved JSON shape**: `schemaVersion`, `id`, `name`, `viewport`, `nodes`, `edges`, `updatedAt`, `projectId?` |
| `CanvasMeta` | [L168-174](../../src/types.ts#L168) | tab-strip listing: `id`, `name`, `updatedAt`, `projectId?` ("unstamped = legacy, adopted on boot") |
| `DroppedFile` | [L177-181](../../src/types.ts#L177) | `{ path, name, ephemeral }` — a file arriving from OS drop, picker, or browser DnD |
| `TextNodeData` | [L185-188](../../src/types.ts#L185) | `{ text }` for sticky notes |

**(c) The `CanvasDoc` JSON, concretely.** This is literally what `IdbStorage.saveCanvas` writes:

```json
{
  "schemaVersion": 2,
  "id": "canvas_m0abc12_x9k2ql",
  "name": "Canvas 1",
  "projectId": "proj_m0aaa00_q1w2e3",
  "viewport": { "x": 120, "y": -40, "zoom": 0.8 },
  "nodes": [ { "id": "asset_…", "type": "asset", "position": {"x":0,"y":0}, "width":272, "height":189,
               "data": { "path":"D:\\clips\\a.mp4", "name":"a.mp4", "kind":"video", "status":"ready",
                         "posterKey":"poster:asset_…", "durationSec":7.3, "width":1920, "height":1080 } } ],
  "edges": [ { "id":"edge_…", "source":"asset_…", "target":"imageGen_…", "sourceHandle":"out",
               "targetHandle":"ref", "type":"flow", "data": { "kind":"ref", "deletable":true, "tone":"normal" } } ],
  "updatedAt": 1755860000000
}
```

`nodes` and `edges` are React Flow's own `Node` / `Edge` objects, saved as-is (including `selected`, `measured`, `width`, `height`).

**(d) Gotchas.** `Viewport`, `Node`, `Edge` are imported from `@xyflow/react` ([types.ts:5](../../src/types.ts#L5)), so the saved shape depends on React Flow's type — a React Flow upgrade that renames a field would be a schema change.

### 5.4 [src/state/appStore.ts](../../src/state/appStore.ts) — UI state

**(a) Purpose.** "App-level UI state: the tab strip, the active tool, which view is showing, the single hover slot (inline card video), the fullscreen slot, panel widths, toasts, and the ingest counter. Everything about the canvas *content* lives in canvasStore instead." ([appStore.ts:1-6](../../src/state/appStore.ts#L1)). Phase 0 rewrote this header when it removed the inspector / side-panel / frame-dock fields — see (d).

**(b) How it is built.** `export const useApp = create<AppState>((set) => ({ ... }))` ([appStore.ts:99](../../src/state/appStore.ts#L99)). `create` from `zustand` returns a **hook that is also the store**: call `useApp(selector)` inside a component to subscribe; call `useApp.getState()` / `useApp.setState()` / `useApp.subscribe()` anywhere. Every action is a tiny function that calls `set(partial)` — zustand **shallow-merges** the partial into the state object (it copies the top-level fields you passed over the old ones, leaving every other field untouched, like `{ ...old, ...partial }`) and notifies subscribers.

**(c) Exports.**

| Export | Line | What |
| --- | --- | --- |
| `CtxMenuItem` | [L10-16](../../src/state/appStore.ts#L10) | one right-click menu row: `label`, `danger?`, `run?`, `children?` (flyout) |
| `CtxMenu` | [L17-21](../../src/state/appStore.ts#L17) | `{ x, y, items }` |
| `HoverTarget` | [L23-25](../../src/state/appStore.ts#L23) | `{ nodeId }` — which card is showing its inline hover video (it also carried screen coords `x, y` until Phase 0; nothing used them) |
| `AppState` | [L32-95](../../src/state/appStore.ts#L32) | the full state + actions type |
| `useApp` | [L99](../../src/state/appStore.ts#L99) | the store/hook |

**Every field of `AppState`:**

| Field | Type / initial | Meaning | Written by | Read by (examples) |
| --- | --- | --- | --- | --- |
| `ready` | `false` | boot finished (projects loaded) | `setReady` ← `initApp` | `BrollCanvasApp` |
| `canvases` | `[]` | `CanvasMeta[]` for the tab strip — **only the active project's** | `setCanvases` ← `refreshTabList`, `saveNow` | `TabsBar`, `cycleCanvas`, `jumpToCanvas`, `createCanvas` (for the name number) |
| `activeId` | `null` | id of the open canvas | `setCanvases` | `TabsBar`, `switchToCanvas`, `deleteActiveCanvas` |
| `tool` | `"select"` | `Tool` | `setTool` (4 callers: two in `DockBar`, two in `keymap`) | `FlowCanvas`, `DockBar` |
| `spaceHeld` | `false` | Space is held → temporary hand tool | `setSpaceHeld` ← `useShortcuts` | `FlowCanvas` (`handActive`) |
| `interacting` | `false` | "true while panning / dragging nodes — hover preview stays away" | `setInteracting` ← `FlowCanvas` move/drag start/stop ([FlowCanvas.tsx:475-506](../../src/canvas/FlowCanvas.tsx#L475); also clears `hover`, [L135](../../src/state/appStore.ts#L135)) | `AssetNode` and `GenVideoNode` — their mouse-enter handler refuses to set `hover` while `app.interacting` is true ([AssetNode.tsx:41](../../src/canvas/nodes/AssetNode.tsx#L41), [GenVideoNode.tsx:33](../../src/canvas/nodes/GenVideoNode.tsx#L33)) |
| `view` | `"canvas"` | which top-level surface: canvas/library/prompts/docs/settings | `setView` (also clears `hover`, [L137](../../src/state/appStore.ts#L137)) | `BrollCanvasApp`, `TopBar`, `useShortcuts` |
| `promptPicker` | `null` | which generator (or master-prompt) is asking for a prompt | `openPromptPicker` / `closePromptPicker` | `PromptPicker` |
| `hover` | `null` | `HoverTarget` — the one card currently showing its inline hover video | `setHover` ← `AssetNode`, `GenVideoNode` | `AssetNode`, `GenVideoNode` (inline hover video) |
| `cheatsheetOpen` | `false` | `?` overlay | `toggleCheatsheet` | `Cheatsheet` |
| `focusPromptId` | `null` | a generator whose prompt box should grab focus (set by + button) | `setFocusPrompt` | generator nodes |
| `ctxMenu` | `null` | the open right-click menu | `openCtxMenu` (7 call sites: `clipboard.ts`, four in `FlowCanvas.tsx`, `TextEditor.tsx`, `LibraryView.tsx`) / `closeCtxMenu` | `ContextMenu` ([ContextMenu.tsx:42](../../src/canvas/ContextMenu.tsx#L42)) |
| `pendingFocus` | `null` | after a canvas switch, center on the node stamped `{lineId\|markId: value}` | `setPendingFocus` ← `LinesNav.jumpToStamp` | `FlowCanvas` effect ([FlowCanvas.tsx:249-274](../../src/canvas/FlowCanvas.tsx#L249)) |
| `promptAppend` | `null` | batch "Append to prompts…" modal target | `setPromptAppend` | `FlowCanvas` modal |
| `inspectorW` | read from `localStorage["bcv:inspectorW"]` ([L120-126](../../src/state/appStore.ts#L120)) | resizable panel widths, keyed by a string: `"canvaslib"` (the canvas's library tool panel in `ToolsRail`), `"terminal"`, `"lib-editor"` — **persisted**. (The setter's parameter is still called `projectId` because the removed right panel keyed by project id.) | `setInspectorW` writes localStorage ([L146-153](../../src/state/appStore.ts#L146)); called from `ToolsRail`, `TerminalPanel`, `LibraryView` | the same three files (`ToolsRail.tsx:115`, `TerminalPanel.tsx:123`, `LibraryView.tsx:1016`) |
| `fullscreen` | `null` | `{kind, src, name?, libraryItemId?}` for the fullscreen overlay | `setFullscreen` (6 call sites: `GenImageNode`, `GenVideoNode`, two in `LibraryView`, two in `Fullscreen.tsx` to close) | `FullscreenOverlay` |
| `libOpen` | `{ canvas: false, docs: true }` | the embedded library panel, per hosting view | `setLibOpen` ([L143](../../src/state/appStore.ts#L143)) | `CanvasLibPanel`, `DocsView`, `useShortcuts` (Esc cascade) |
| `renamingNode` | `null` | F2 inline rename target | `setRenamingNode` ← `useShortcuts.ts:60` (F2 toggles it), `RenameBar.tsx:26,38` (clears it on commit / Esc) | `RenameBar` |
| `linesOpen` | `false` | Lines & B-Rolls navigator | `setLinesOpen` ← `LeftRail` | `BrollCanvasApp`, `LeftRail` |
| `queuePending` | `0` | number of probe/generation jobs still running — never below 0 ([L158](../../src/state/appStore.ts#L158)) | `bumpQueue(±n)` (7 call sites: two in `controller.ts`, five in `genFeature.ts`) | `StatusBar` ([StatusBar.tsx:8](../../src/canvas/StatusBar.tsx#L8)), `EmptyHint` ([EmptyHint.tsx:7](../../src/canvas/EmptyHint.tsx#L7)) |
| `toasts` | `[]` | at most 4 `{id, text}`; each auto-dismisses after 2600 ms ([L159-164](../../src/state/appStore.ts#L159)) | `toast`, `dismissToast` | `Toasts` |

**(d) Gotchas.**
- **What Phase 0 removed from this store.** The leftovers of an older side-panel design — the fields `inspectorNodeId`, `rightTab`, `rightOpen`, `leftOpen`, `galleryDockOpen` and the actions `openInspector`, `setInspectorNode`, `setRightTab`, `toggleLeft`, `toggleRight`, `setGalleryDockOpen` — were removed in Phase 0. Their only readers were components that were never mounted (`RightPanel`, `LeftPanel`, `GalleryDock`, `HoverPreview`), deleted in the same phase; the frame-assignment helpers that used to live inside `LeftPanel.tsx` moved verbatim to [frameAssign.ts](../../src/canvas/frameAssign.ts). The live touches that went with the fields were `FlowCanvas`'s `onPaneClick` and its `rf-right-open`/`rf-left-open` CSS classes, and the keymap's Esc branch that checked `rightOpen`. `dismissToast` is still called only from inside `toast` itself ([L162](../../src/state/appStore.ts#L162)).
- `interacting` and `hover` **are** live: `FlowCanvas` sets `interacting` on move/drag, and `AssetNode`/`GenVideoNode` check it before starting a hover ([AssetNode.tsx:41](../../src/canvas/nodes/AssetNode.tsx#L41), [GenVideoNode.tsx:33](../../src/canvas/nodes/GenVideoNode.tsx#L33)). The hover video you see comes from those two node components reading `hover` directly (chapters 06 and 08); `HoverTarget` shrank to `{ nodeId }` in Phase 0 because nothing used its coordinates.
- `inspectorW` is the **only** field in this store that persists, and it uses `localStorage` directly rather than the `StorageAdapter`. So "every persisted byte flows through the adapter" is not literally true — see the master table in §6.
- `toast` uses `setTimeout` + `useApp.getState().dismissToast(id)` — a store action scheduling a later store action. Fine, but it means toasts cannot be tested without a timer.

### 5.5 [src/state/canvasStore.ts](../../src/state/canvasStore.ts) — the open canvas

**(a) Purpose.** "State of the ONE canvas currently on screen: its nodes, edges, name, viewport, and the undo/redo history. Switching tabs swaps this store's contents." ([canvasStore.ts:1-4](../../src/state/canvasStore.ts#L1)).

**(b) Why vanilla `createStore` + `useStore` instead of `create`.** Look at the imports: `createStore` from `zustand/vanilla` and `useStore as useZustand` from `zustand` ([canvasStore.ts:22-23](../../src/state/canvasStore.ts#L22)). The file exports a **factory**, `createCanvasStore()` ([L126](../../src/state/canvasStore.ts#L126)), builds the app's single live instance with it, `canvasStore = createCanvasStore()` ([L399](../../src/state/canvasStore.ts#L399)), and wraps that instance in a hook, `useCanvas(selector) = useZustand(canvasStore, selector)` ([L402-391](../../src/state/canvasStore.ts#L402)). The comment says why: *"The app's single live instance. Tests call createCanvasStore() themselves."* ([L385](../../src/state/canvasStore.ts#L385)). [tests/history.test.ts](../../tests/history.test.ts) calls `createCanvasStore()` three times ([history.test.ts:15](../../tests/history.test.ts#L15), [L42](../../tests/history.test.ts#L42), [L69](../../tests/history.test.ts#L69)) so each test gets a clean, isolated store with no React and no leftover state. With `create()` you get one global hook-store you cannot re-create.

**(c) Exports.**

| Export | Line | What | Who uses it |
| --- | --- | --- | --- |
| `onEdgeCreated(fn)` | [L36-37](../../src/state/canvasStore.ts#L36) | register a listener for "a user just drew a connection" | `genFeature.ts:789` |
| `DUPLICATE_OFFSET = 28` | [L45](../../src/state/canvasStore.ts#L45) | px offset for duplicates/pastes | `duplicateSelected`; no outside caller found |
| `CanvasState` | [L52-108](../../src/state/canvasStore.ts#L52) | the state type | everywhere via `useCanvas` |
| `createCanvasStore()` | [L126](../../src/state/canvasStore.ts#L126) | the factory | `canvasStore` here + tests |
| `cascadeFrom(pos, nodes)` | [L389-384](../../src/state/canvasStore.ts#L389) | nudge a position down-right (32 px steps, up to 16 times) until no node's top-left is within 24 px | `addGenNode`, `addTextNode`, `ToolsRail.tsx:49` |
| `canvasStore` | [L399](../../src/state/canvasStore.ts#L399) | the live vanilla store | controller, features, keymap — 28 files in `src/` import from `canvasStore.ts` |
| `useCanvas(selector)` | [L402-391](../../src/state/canvasStore.ts#L402) | the React hook | components |

**Every field and action of `CanvasState`:**

| Member | Line | Snapshot? | Bumps `rev`? | What it does |
| --- | --- | --- | --- | --- |
| `id` | [L53](../../src/state/canvasStore.ts#L53) | | | canvas id or `null` before anything is loaded |
| `name` | [L54](../../src/state/canvasStore.ts#L54) | | | canvas name (default `"Canvas 1"`) |
| `projectId` | [L55](../../src/state/canvasStore.ts#L55) | | | owning project; set by `loadDoc`, written out by `serialize` |
| `nodes` / `edges` | [L56-56](../../src/state/canvasStore.ts#L56) | | | React Flow arrays — **the document** |
| `viewport` | [L58](../../src/state/canvasStore.ts#L58) | | | `{x,y,zoom}` |
| `past` / `future` | [L59-59](../../src/state/canvasStore.ts#L59) | | | undo / redo stacks of `Snap` |
| `rev` | [L62](../../src/state/canvasStore.ts#L62) | | | "bumps on every persisted-worthy change; the controller autosaves on it" |
| `onNodesChange(changes)` | [L138-128](../../src/state/canvasStore.ts#L138) | no | yes | React Flow plumbing: `applyNodeChanges` (drag, select, resize, dimensions) |
| `onEdgesChange(changes)` | [L140-130](../../src/state/canvasStore.ts#L140) | no | yes | same for edges |
| `onConnect(conn)` | [L142-149](../../src/state/canvasStore.ts#L142) | **yes** | yes | builds the edge with `buildEdgeForConnection` (chapter 05 edge rules); refuses duplicates with same source/target/kind/slot ([L144-144](../../src/state/canvasStore.ts#L144)); adds it; then `notifyEdgeCreated(edge)` |
| `setViewport(v)` | [L161](../../src/state/canvasStore.ts#L161) | no | yes | camera moved (from `onMoveEnd`) |
| `snapshot()` | [L164-168](../../src/state/canvasStore.ts#L164) | — | no | push deep copy on `past` (cap 50), clear `future` |
| `undo()` / `redo()` | [L182-192](../../src/state/canvasStore.ts#L182) | — | yes | pop/push between stacks; restore `nodes`/`edges` only |
| `mutate(fn, opts)` | [L163-157](../../src/state/canvasStore.ts#L163) | default yes; `{snapshot:false}` no | yes | generic graph mutation: gives `fn` a shallow-copied draft `{nodes, edges}`; `fn` returns a new pair (or mutates and returns nothing); store takes the result. 34 call sites — the main door for feature code |
| `updateNodeData(id, patch)` | [L169-162](../../src/state/canvasStore.ts#L169) | no | yes | merge a patch into one node's `data` (status/progress) — 22 call sites |
| `rename(name)` | [L207](../../src/state/canvasStore.ts#L207) | no | yes | trims; empty keeps old name |
| `addGenNode(kind, pos)` | [L209-211](../../src/state/canvasStore.ts#L209) | yes | yes | new generator with default settings baked in (`imageGen`: nano-banana-2 / 9:16 / batch 1; `videoGen`: omni-flash / frames / 8 s / batch 1), width 380, cascaded position; returns the id |
| `addTextNode(pos)` | [L223-227](../../src/state/canvasStore.ts#L223) | yes | yes | new sticky note, selected; deselects the rest |
| `addAssetPlaceholders(files, origin, positions?)` | [L239-256](../../src/state/canvasStore.ts#L239) | yes (if any files) | yes | creates `"processing"` asset cards on `gridPositions` (or given positions); marks `dup` when the same `path` already exists on this canvas; returns `{nodeId, file}[]` |
| `hydrateAsset(id, patch, size?)` | [L268-270](../../src/state/canvasStore.ts#L268) | no | yes | merge data patch + optional width/height |
| `commitPrompt(id, prompt)` | [L282-280](../../src/state/canvasStore.ts#L282) | yes (only if changed) | yes | prompt box blur / commit |
| `refreshEdges()` | [L292-283](../../src/state/canvasStore.ts#L292) | no | yes | shallow-remap every edge so React Flow re-validates them — works around a React Flow v12 quirk where edges added in the same tick as their nodes get dropped ([L99-100](../../src/state/canvasStore.ts#L99)) |
| `deleteSelected()` | [L295-297](../../src/state/canvasStore.ts#L295) | yes (if anything) | yes | removes selected nodes, selected edges, and edges touching removed nodes |
| `duplicateSelected()` | [L309-330](../../src/state/canvasStore.ts#L309) | yes | yes | deep-clones selected nodes with new ids at +28/+28; clones only edges whose both ends are in the selection, remapped to the clone ids ([L325-324](../../src/state/canvasStore.ts#L325)); selects the clones |
| `selectAll()` / `clearSelection()` | [L342-341](../../src/state/canvasStore.ts#L342) | no | **no** | selection flags only |
| `loadDoc(doc)` | [L353-354](../../src/state/canvasStore.ts#L353) | — | resets to 0 | replace everything, empty history |
| `serialize()` | [L366-368](../../src/state/canvasStore.ts#L366) | — | — | build a `CanvasDoc` with `SCHEMA_VERSION`, fresh `updatedAt`, and a new id if none |

**(d) Internal logic worth knowing.**
- `snap(nodes, edges)` = `structuredClone({nodes, edges})` ([L122-113](../../src/state/canvasStore.ts#L122)). Deep copy matters: later code does `{ ...n, data: { ...n.data, ...patch } }` (new objects), but React Flow's `applyNodeChanges` may also hand back node objects that share sub-objects; cloning guarantees a snapshot can never be mutated from under you.
- `notifyEdgeCreated` runs listeners inside `queueMicrotask` ([L39-40](../../src/state/canvasStore.ts#L39)). The `set` that adds the edge has already run synchronously on the line before ([L158](../../src/state/canvasStore.ts#L158)); the microtask delays the listeners until `onConnect` *and* whatever called it (React Flow's own connect handler) have fully returned. The code has no comment saying why; my reading: it stops feature code from mutating the store again while React Flow is still in the middle of its connect handling.
- `mutate` builds `draft = { nodes: [...get().nodes], edges: [...get().edges] }` ([L165](../../src/state/canvasStore.ts#L165)) — **shallow** copies of the arrays. A feature may push/filter/map safely, but must not mutate node objects in place (the snapshot is separate, so undo is safe; but React would miss the change since object identity is unchanged). All callers I read use map/filter.

**(e) Gotchas.**
- `rename` bumps `rev` (so the new name is saved) but takes no snapshot, so **renaming a canvas is not undoable**.
- Selection via click goes through `onNodesChange` → bumps `rev` → autosave. `selectAll`/`clearSelection` do not bump `rev`. Harmless inconsistency; noting it so nobody "fixes" the wrong side.
- `addAssetPlaceholders` sets `kind: "video"` as a placeholder ("corrected below; placeholder until kind known" — [L255](../../src/state/canvasStore.ts#L255)); the *controller* corrects it immediately in `enqueueProbe` ([controller.ts:273-266](../../src/state/controller.ts#L273)).

### 5.6 [src/state/controller.ts](../../src/state/controller.ts) — the receptionist

**(a) Purpose.** "The controller is the traffic cop between the two stores and storage. Components never talk to storage directly — they call these functions." ([controller.ts:1-3](../../src/state/controller.ts#L1)). The header also carries the file-drop trace ([controller.ts:5-10](../../src/state/controller.ts#L5)).

**Phase 3 (2026-08-29).** The controller became an event source: `saveNow` announces `canvas.saved` (only AFTER the IndexedDB put), `openCanvas` announces `canvas.opened`, the ingest pipeline announces `ingest.dropped` / `ingest.probed` and counts through the synchronous `work.pendingChanged` stream (`bumpQueue` is gone — one adapter in `appStore.ts` keeps `queuePending` for the StatusBar). `canvas.switch` stays console-only (chapter 17, E2).

**Phase 2 (2026-08-29).** The UI no longer calls these functions directly — it dispatches `workspace.*` / `project.*` / `canvas.ingestFiles` / `canvas.importViaPicker` commands whose handlers (`src/commands/defs/workspace.ts`, `project.ts`, `canvas.ts`) call them; the "Called by" column below therefore names the *command* path for user actions (`TabsBar.tsx` → `workspace.switchCanvas` → `switchToCanvas`). Two bodies changed: `leaveProject` now calls `canvasStore.reset()` so the gate never sits over a live, autosaving canvas (C3), and `deleteActiveCanvas` chooses its neighbours inside the active project (decision D1, `tests/controller.test.ts`).

**(b) Exports and callers (all verified by grep):**

| Export | Line | Called by |
| --- | --- | --- |
| `saveNow()` | [L39](../../src/state/controller.ts#L39) | the autosave timer; `switchToCanvas`, `createCanvas`, `duplicateActiveCanvas`, `leaveProject`, `renameActiveCanvas` (inside this file); `docs/canvasBuilder.ts:244` |
| `initApp()` | [L101](../../src/state/controller.ts#L101) | `BrollCanvasApp.tsx:53` |
| `enterProject(projectId)` | [L108](../../src/state/controller.ts#L108) | `ProjectGate.tsx:31` |
| `refreshTabs()` | [L136](../../src/state/controller.ts#L136) | `docs/canvasBuilder.ts:274` (after building canvases behind the UI's back) |
| `leaveProject()` | [L141](../../src/state/controller.ts#L141) | `TopBar.tsx:14` |
| `switchToCanvas(id)` | [L161](../../src/state/controller.ts#L161) | `TabsBar.tsx:36`, `LinesNav.tsx:41`, and `jumpToCanvas`/`cycleCanvas` |
| `createCanvas()` | [L169](../../src/state/controller.ts#L169) | `TabsBar.tsx:60`, `keymap.ts:158` (Ctrl+T) |
| `duplicateActiveCanvas()` | [L180](../../src/state/controller.ts#L180) | `TabsBar.tsx:65` |
| `deleteActiveCanvas(mode)` | [L195](../../src/state/controller.ts#L195) | `TabsBar.tsx:77` (safe), `TabsBar.tsx:86` (purge) |
| `renameActiveCanvas(name)` | [L241](../../src/state/controller.ts#L241) | `TabsBar.tsx:25` |
| `jumpToCanvas(n)` | [L246](../../src/state/controller.ts#L246) | `keymap.ts:207` |
| `cycleCanvas(dir)` | [L251](../../src/state/controller.ts#L251) | `keymap.ts:165,172` |
| `enqueueProbe(created)` | [L271](../../src/state/controller.ts#L341) | `ingestFiles`; `gen/genFeature.ts:531,567` (reference uploads reuse the pipeline) |
| `ingestStats()` | [L285](../../src/state/controller.ts#L309) | `processes/ProcessesView.tsx`, `commands/kernelWiring.ts` (`system.snapshot`) — Phase 4 |
| `ingestFiles(files, origin)` | [L312](../../src/state/controller.ts#L312) | `FlowCanvas.tsx:396` (OS drop) and `importViaPicker` |
| `importViaPicker(originClient, screenToFlow)` | [L324](../../src/state/controller.ts#L324) | `DockBar.tsx:81` (Import button) |

**(c) Module-level state (the controller is a singleton by virtue of being a module):**
- `AUTOSAVE_MS = 500`, `saveTimer`, `lastSavedRev` ([L30-32](../../src/state/controller.ts#L30)).
- `canvasStore.subscribe(...)` ([L66-68](../../src/state/controller.ts#L66)) — runs at import time. "One subscription drives autosave for the whole app."
- `queue = new IngestQueue(2)` ([L261](../../src/state/controller.ts#L302)); its `onPending` is set to an empty function because the counter is bumped explicitly ([L262-255](../../src/state/controller.ts#L262)).

**(d) Private helpers.**
- `emptyDoc(name, projectId?)` ([L72-83](../../src/state/controller.ts#L72)) — a blank `CanvasDoc` with `newId("canvas")`.
- `inActiveProject(meta)` ([L86-89](../../src/state/controller.ts#L86)) — the tab-strip filter.
- `refreshTabList(activeId)` ([L91-99](../../src/state/controller.ts#L91)) — metas + index → ordered, project-filtered list → `useApp.setCanvases`.
- `openCanvas(id)` ([L147-158](../../src/state/controller.ts#L147)) — load + migrate + adopt + `loadDoc` + viewport + index + tabs (trace 4.1 steps 13–16).

**(e) Canvas lifecycle functions one by one.**
- `enterProject` — trace 4.1 steps 12–17. Note the odd formatting on [L128](../../src/state/controller.ts#L128): `await openCanvas(target);  {` followed by a block on L129-131. That `{ … }` is a bare block statement (valid JS, just a scoping brace), not a condition. It runs after `openCanvas` finishes.
- `switchToCanvas` — trace 4.4.
- `createCanvas` ([L169-177](../../src/state/controller.ts#L169)) — `saveNow()`; name = `Canvas ${visibleCount + 1}`; stamp the active project; save; append to `index.order`; set active; `openCanvas`.
- `duplicateActiveCanvas` ([L180-192](../../src/state/controller.ts#L180)) — `saveNow()`; `copy = { ...serialize(), id: newId("canvas"), name: "<name> copy", updatedAt }` (same `projectId` travels inside `serialize()`); save; insert right after the original in `index.order`; `openCanvas(copy.id)`. Note: the copy shares **the same `posterKey`/`blobKey` strings** as the original, so both canvases point at the same poster bytes. Deleting one canvas does not delete posters (see 4.6), so this is safe today.
- `deleteActiveCanvas` — trace 4.6.
- `renameActiveCanvas` ([L241-235](../../src/state/controller.ts#L241)) — `canvasStore.rename(name)` then `void saveNow()` (immediate, not debounced).
- `jumpToCanvas` / `cycleCanvas` ([L246-248](../../src/state/controller.ts#L246)) — index math over `useApp.canvases`, then `switchToCanvas`. `cycleCanvas` wraps around with `(at + dir + len) % len`.
- `leaveProject` — trace 4.7; since Phase 2 it also `reset()`s the canvas store (`id` back to `null`, so the autosave gate closes and the bus's `canvasOpen` probe turns false). `refreshTabs` — public wrapper over `refreshTabList` for the docs pipeline (still called by `buildDocCanvasesReport`).

**(f) Ingestion functions.** `ingestFiles`, `enqueueProbe`, `importViaPicker` — trace 4.5. `importViaPicker` ([L324-318](../../src/state/controller.ts#L324)) awaits `pickMediaFiles()` (native dialog in Tauri, `<input type=file>` in the browser — [platform.ts:39-67](../../src/platform/platform.ts#L39)), then calls `ingestFiles` at the converted screen point.

**(g) Gotchas.**
- `saveNow` captures `s = canvasStore.getState()` *before* its `await`, and sets `lastSavedRev = s.rev` after. Because zustand state objects are immutable snapshots, this is the rev of what was actually written, even if the store changed during the write. Good.
- `saveNow` is `void`-ed (not awaited) by the timer and by `renameActiveCanvas`. `switchToCanvas`/`createCanvas`/`duplicate`/`leaveProject` *do* await it, so the swap never races the write.
- `index.order` and `index.activeId` are **global across projects**, not per project. Project scoping is applied on read (`enterProject`, `refreshTabList`). Until Phase 2 `deleteActiveCanvas` chose the safe-delete target and the next canvas by *global* neighbour order, so a safe delete could move nodes onto a canvas of another project and then open it. Phase 2 filters the order through `useApp.canvases` (the active project's tabs) before picking neighbours, and the empty-order fallback stamps the fresh canvas with the active project (decision D1; `tests/controller.test.ts` proves both).
- The fallback `emptyDoc("Canvas 1")` at [L223](../../src/state/controller.ts#L223) has **no** `projectId`. `openCanvas` stamps it in memory ([L152](../../src/state/controller.ts#L152)) but the doc is saved unstamped first and only re-saved stamped once `rev` moves; until then `refreshTabList` filters it out (no `projectId`). My reading: only reachable when the *entire* index becomes empty, which means the deleted canvas was the last canvas of every project.

### 5.7 [src/storage/storage.ts](../../src/storage/storage.ts) — the filing room

**(a) Purpose.** "Storage lives behind one small interface. The standalone app uses the IndexedDB adapter below; an alternate backend (project folders on disk, a server) implements the same nine methods and is passed to `<BrollCanvasApp storage={…}/>` — nothing else changes." ([storage.ts:1-6](../../src/storage/storage.ts#L1)).

**(b) Exports.**

| Export | Line | What |
| --- | --- | --- |
| `WorkspaceIndex` | [L10-13](../../src/storage/storage.ts#L10) | `{ order: string[]; activeId: string \| null }` |
| `StorageAdapter` | [L15-26](../../src/storage/storage.ts#L15) | the 9-method interface |
| `IdbStorage` (class) | [L49-94](../../src/storage/storage.ts#L49) | the IndexedDB implementation |
| `setStorage(adapter)` | [L103-105](../../src/storage/storage.ts#L103) | install a different adapter (called by `BrollCanvasApp` if a `storage` prop is given) |
| `getStorage()` | [L107-112](../../src/storage/storage.ts#L107) | lazily creates an `IdbStorage` the first time if none was set; returns the current one |

**The 9 methods of `StorageAdapter`:**

| Method | Returns | IndexedDB implementation |
| --- | --- | --- |
| `listCanvases()` | `CanvasMeta[]` | `getAll("canvases")` then map to `{id, name, updatedAt, projectId}` ([L50-54](../../src/storage/storage.ts#L50)) — note: reads *whole docs* just to list them |
| `loadCanvas(id)` | `CanvasDoc \| null` | `get("canvases", id)` ([L55-58](../../src/storage/storage.ts#L55)) |
| `saveCanvas(doc)` | — | `put("canvases", doc, doc.id)` ([L59-62](../../src/storage/storage.ts#L59)) |
| `deleteCanvas(id)` | — | `delete("canvases", id)` ([L63-66](../../src/storage/storage.ts#L63)) |
| `getIndex()` | `WorkspaceIndex` | `get("meta", "index")` or `{order: [], activeId: null}` ([L67-75](../../src/storage/storage.ts#L67)) |
| `setIndex(ix)` | — | `put("meta", ix, "index")` ([L76-79](../../src/storage/storage.ts#L76)) |
| `getPoster(key)` | `Blob \| null` | `get("posters", key)` → rebuild `new Blob([rec.buf], {type})` ([L80-84](../../src/storage/storage.ts#L80)) |
| `setPoster(key, blob)` | — | `{ buf: await blob.arrayBuffer(), type: blob.type }` → `put("posters", rec, key)` ([L85-89](../../src/storage/storage.ts#L85)) |
| `deletePoster(key)` | — | `delete("posters", key)` ([L90-93](../../src/storage/storage.ts#L90)) |

**(c) The IndexedDB layout.** `db()` ([L39-47](../../src/storage/storage.ts#L39)) calls `openDB("broll-canvas", 1, { upgrade })`. The `upgrade` callback runs only when the database does not exist yet (or the version number rises) and creates three object stores with **out-of-line keys** (the key is passed separately to `put`):

```text
IndexedDB database "broll-canvas"  (version 1)
 ├─ object store "canvases"   key = canvas id        value = CanvasDoc (whole JSON)
 ├─ object store "meta"       key = "index"          value = WorkspaceIndex { order, activeId }
 └─ object store "posters"    key = poster key       value = PosterRecord { buf: ArrayBuffer, type: string }
                               keys seen in src/: "poster:<nodeId>", "genimg:<nodeId>", "genvid:<nodeId>",
                               "poster:genvid:<nodeId>", "libposter:<itemId>", "libmedia:<itemId>", "promptimg:<id>"
```

`db()` is called **on every method** — so every `saveCanvas`, `getPoster`, … opens a *new* connection to the same database (fast once the database exists, but the code does not **memoize** it — memoize = remember the result so the work is done only once — and the connections are never explicitly closed). Compare `projectsStore.getDb`, which caches the open Promise and reuses one connection ([projectsStore.ts:13-23](../../src/projects/projectsStore.ts#L13)). My reading: harmless in practice, but it is why the Settings "Factory reset" has to tolerate `onblocked` when deleting databases ([SettingsView.tsx:77](../../src/docs/SettingsView.tsx#L77)).

**(d) Why posters are stored as `{buf, type}` and not as `Blob`.** The test file says it: *"Posters travel as ArrayBuffer records precisely so this works in any structured-clone environment."* ([storage.test.ts:3-4](../../tests/storage.test.ts#L3)). IndexedDB stores values by structured clone; `ArrayBuffer` is supported everywhere including `fake-indexeddb` in Node, while `Blob` support varies.

**(e) What "swappable" buys.** An alternate backend — project folders on disk, a server, a future host shell — implements the same nine methods and is passed in through the `storage` prop; nothing above the adapter changes. This is **dependency inversion**: the high-level controller depends on an interface it owns, not on IndexedDB. (A test does exactly this today: [tests/storage.test.ts](../../tests/storage.test.ts) drives `IdbStorage` through the interface on top of `fake-indexeddb`.)

**(f) Gotchas.**
- **The controller is not the only consumer.** The original design note said only `state/controller.ts` touches storage. Grepping `getStorage(` in `src/` finds 12 files besides `storage.ts` itself: 11 real callers — controller, projectsStore, genFeature, libraryStore, canvasBridge, exporter, promptsStore, posterUrls, openMediaEditor, LinesNav, canvasBuilder — plus a mention in a comment in libraryStorage. (`BrollCanvasApp` calls `setStorage`, not `getStorage`. Two more callers, `imageGenFeature` and `RightPanel`, were removed in Phase 0.) Most of them only use the poster store as a generic blob store. The *contract* holds (everything goes through the interface), but "one consumer module" does not.
- `getStorage()` builds `IdbStorage` lazily. If a host ever called `getStorage()` before `setStorage(...)`, it would silently get IndexedDB. `BrollCanvasApp` calls `setStorage` inside the same effect before `initApp`, so order is correct today.

### 5.8 [src/storage/migrations.ts](../../src/storage/migrations.ts) — fixing old saves on load

**(a) Purpose.** One function, `migrateDoc(doc)`, that `openCanvas` runs on every loaded doc ([controller.ts:150](../../src/state/controller.ts#L150)). It is the "single migration funnel".

**(b) Exports.** `migrateDoc(doc: CanvasDoc): CanvasDoc` ([migrations.ts:20](../../src/storage/migrations.ts#L20)). Private: `widenGens(nodes)` ([L12-15](../../src/storage/migrations.ts#L12)).

**(c) What it does, in order:**
1. If `schemaVersion !== SCHEMA_VERSION`, stamp the current version and carry on — "Unknown future version — load best-effort rather than crashing" ([L22-23](../../src/storage/migrations.ts#L22)). There is a commented-out slot for a real `migrateV1toV2` ([L19](../../src/storage/migrations.ts#L19)).
2. `widenGens` ([L31](../../src/storage/migrations.ts#L31)): old `imageGen` nodes saved at width 320 become 380; old `videoGen` at 320 or 380 become 440. (Card widths grew over time.)
3. For every node ([L34-52](../../src/storage/migrations.ts#L34)):
   - strip `zIndex` to 0 — "piles now order by array position, and a React Flow v12 quirk makes edges inherit a node's zIndex and vanish" ([L28-27](../../src/storage/migrations.ts#L28), [L35](../../src/storage/migrations.ts#L35));
   - for result cards (`genImage`/`genVideo`) whose `status` is `"queued"` or `"generating"`: set `status: "failed"` with error `"Interrupted — the app closed while this was generating."` — "the job is gone, so the card loads as failed instead of spinning forever" ([L38-45](../../src/storage/migrations.ts#L38));
   - for result cards without a numeric `seq`: fill `seq` by array order so batch ordering is stable ([L48-50](../../src/storage/migrations.ts#L48)).
4. For every edge ([L55-63](../../src/storage/migrations.ts#L55)): default `type` to `"flow"`; rename `targetHandle` `"in"` → `"ref"` unless the edge is a `result` edge (the old videoGen single "in" handle became the ingredients input); default `data` to `{ kind: "link", deletable: true, tone: "normal", ...existing }`.

**(d) Gotchas.**
- The header comment ([migrations.ts:1-7](../../src/storage/migrations.ts#L1)) now describes exactly what the function does: *"any doc whose version differs is stamped to SCHEMA_VERSION, then the unconditional normalizations below run (generator widths, zIndex reset, interrupted generations → failed, result seq fill, edge defaults). Version-gated steps slot in at the marked line."* Phase 0 rewrote it — until then it claimed the function was "a no-op today", while `SCHEMA_VERSION` was already 2 ([types.ts:8](../../src/types.ts#L8)) and five real normalizations ran.
- Migration is applied **on load only**; the saved record stays old until the next autosave rewrites it. That is fine: every load goes through the same funnel.
- `widenGens` mutates `out.nodes` in place (it is the array returned by IndexedDB, not shared with anything).

### 5.9 [src/utils/ids.ts](../../src/utils/ids.ts) — `newId`

`newId(prefix)` returns `` `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}` `` ([ids.ts:2-4](../../src/utils/ids.ts#L2)) — e.g. `asset_m0k3z1a_7q2x9p`. Base-36 timestamp + 6 random base-36 characters. "unique enough for local docs" ([ids.ts:1](../../src/utils/ids.ts#L1)). Called in 17 files (`canvas`, `asset`, `imageGen`, `videoGen`, `text`, `edge`, `proj`, `line`, `item`, `root`, …). Because the prefix is the node/edge type, an id tells you what it is at a glance — useful in the console. Not a content hash; duplicates of the same file get different ids.

### 5.10 [src/utils/format.ts](../../src/utils/format.ts) — two tiny pure helpers

| Export | Line | What | Callers |
| --- | --- | --- | --- |
| `formatDuration(sec)` | [L2-8](../../src/utils/format.ts#L2) | `7.3 → "0:07"`, `83.9 → "1:24"`; `""` for `undefined`/`NaN`/`Infinity` | `AssetNode`, `LibraryView` |
| `kindFromName(name)` | [L13-18](../../src/utils/format.ts#L13) | by extension: `mp4 mov webm m4v mkv` → `"video"`; `jpg jpeg png webp gif bmp` → `"image"`; else `null` ([L11-12](../../src/utils/format.ts#L11)) | `controller.enqueueProbe`, `platform.filterMedia`, `genFeature` |

Tested in [tests/format.test.ts](../../tests/format.test.ts). These two sets of extensions are **the** definition of "media" for drops and the picker (the picker's filter list in [platform.ts:43-45](../../src/platform/platform.ts#L43) repeats them by hand — keep both in sync).

### 5.11 [src/canvas/rfInstance.ts](../../src/canvas/rfInstance.ts) — a module-level handle to React Flow

"A module-level handle to the React Flow instance so non-component code (controller, keymap) can call fitView / setViewport / screenToFlowPosition. Set once by FlowCanvas on init." ([rfInstance.ts:1-5](../../src/canvas/rfInstance.ts#L1)).

| Export | Line | Who |
| --- | --- | --- |
| `setRf(rf)` | [L10-12](../../src/canvas/rfInstance.ts#L10) | `FlowCanvas.tsx:479` in `onInit` |
| `getRf()` | [L13-15](../../src/canvas/rfInstance.ts#L13) | controller (`setViewport`), keymap (zoom/fit), FlowCanvas (OS drop → `screenToFlowPosition`), DockBar, dockDrag, clipboard, LinesNav, ToolsRail, genFeature, canvasOut — 10 files |

Why it exists: React Flow exposes its API through a React hook (`useReactFlow`) that only works inside components under `ReactFlowProvider`. The controller and the keymap are plain modules, so they need a side door. The trade-off: `getRf()` can return `null` (before `FlowCanvas` mounts, or while the gate is showing), so **every caller uses `getRf()?.`**.

### 5.12 [src/projects/types.ts](../../src/projects/types.ts) — the Project type

| Export | Line | What |
| --- | --- | --- |
| `PROJECT_CATEGORIES` | [L8-18](../../src/projects/types.ts#L8) | nine names: Ai UGC, Claymation, Ai Singing, Ai Podcast, Zack D Films, Skeleton, 2d Animation, VSL, Talking Objects |
| `ProjectCategory` | [L20](../../src/projects/types.ts#L20) | union of those strings |
| `ENABLED_CATEGORIES` | [L22](../../src/projects/types.ts#L22) | `Set(["Ai UGC"])` — only this one can be created today ("the other eight lanes are visible but locked") |
| `Project` | [L24-30](../../src/projects/types.ts#L24) | `{ id, name, category, createdAt, lastOpenedAt }` |

The header says projects are "the app's outer shell (think Photoshop documents): every canvas and every script document lives inside exactly one" ([projects/types.ts:1-5](../../src/projects/types.ts#L1)).

### 5.13 [src/projects/projectsStore.ts](../../src/projects/projectsStore.ts) — `useProjects`

**(a) Purpose.** "Projects: their own IndexedDB, an active-project pointer, and the one-time migration that folds pre-project data (canvases, documents) into an auto-created 'My project' so nothing anyone made is ever lost." ([projectsStore.ts:1-5](../../src/projects/projectsStore.ts#L1)).

**(b) Exports.**

| Export | Line | What |
| --- | --- | --- |
| `oldestProjectId(projects)` | [L26-29](../../src/projects/projectsStore.ts#L26) | the project with the smallest `createdAt` — "the adoption target for anything unstamped"; used by controller (`saveNow`, `openCanvas`) and `docsStore.init` |
| `useProjects` | [L44](../../src/projects/projectsStore.ts#L44) | the store/hook (built with `create`, like `useApp`) |

**State and actions (`ProjectsState`, [L31-42](../../src/projects/projectsStore.ts#L31)):**

| Member | Line | What |
| --- | --- | --- |
| `ready` | | `init` finished |
| `projects` | | `Record<id, Project>` |
| `activeId` | | the open project or `null` — **the gate switch** `BrollCanvasApp` watches |
| `init()` | [L55-93](../../src/projects/projectsStore.ts#L55) | open `broll-projects`; read all; if none exist but legacy canvases/documents do, create `"My project"` (category `"Ai UGC"`) and stamp every unstamped canvas by loading and re-saving it ([L83-87](../../src/projects/projectsStore.ts#L83)); count docs by opening `broll-docs` directly ([L66-71](../../src/projects/projectsStore.ts#L66)); log to the terminal ([L88](../../src/projects/projectsStore.ts#L88)); `set({ ready: true, projects })` |
| `createProject(name, category)` | [L95-108](../../src/projects/projectsStore.ts#L95) | returns `null` if the category is locked; else builds `Project` (trimmed name or `"Untitled project"`), `put`s it, adds to state, logs; returns the id |
| `openProject(id)` | [L110-119](../../src/projects/projectsStore.ts#L110) | sets `activeId`, bumps `lastOpenedAt`, persists that project, logs |
| `closeProject()` | [L121](../../src/projects/projectsStore.ts#L121) | `activeId = null` |
| `renameProject(id, name)` | [L123-128](../../src/projects/projectsStore.ts#L123) | trim, persist. (I found no UI caller in `src/` — looks unused today.) |
| `deleteProject(id)` | [L130-157](../../src/projects/projectsStore.ts#L130) | **cascade**: delete every canvas with this `projectId` via the StorageAdapter, drop them from `index.order`/`activeId` ([L134-141](../../src/projects/projectsStore.ts#L134)); delete this project's documents straight from `broll-docs` ([L143-149](../../src/projects/projectsStore.ts#L143)); delete the project record; clear `activeId` if it was this one |

**(c) Its own database:** `openDB("broll-projects", 1)` with one store `projects` using `keyPath: "id"` (in-line key — the record's own `id` field is the key) ([L16-20](../../src/projects/projectsStore.ts#L16)). `getDb()` caches the open Promise ([L13-15](../../src/projects/projectsStore.ts#L13)).

**(d) Scoping rule.** Canvases (`CanvasDoc.projectId`) and documents (`broll-docs` records carry `projectId`) are **project-scoped**. Library items, prompts, and shortcuts are **global** — they have no `projectId` filter (the Library's *canvas roots* do carry a `projectId`, see `pruneCanvasRoots` in [libraryStore.ts:393-401](../../src/library/libraryStore.ts#L393)). This is why `useProjects` is imported in 10 files across `src/` (grep `projectsStore"`): anything that writes a canvas or a doc reads `activeId` to stamp it.

**(e) Gotchas.** `deleteProject` (and `init`) reach into `broll-docs` directly with their own `openDB("broll-docs", 1)` instead of going through `docsStore`. The code has no comment saying why; my reading is that it keeps `projectsStore` from importing the (much bigger) docs module, which itself imports `projectsStore` ([docsStore.ts:27](../../src/docs/docsStore.ts#L27)) — a static import back would be an import cycle. It wraps the call in try/catch because the docs DB may not exist yet ([L147-149](../../src/projects/projectsStore.ts#L147)). The posters of deleted canvases are, again, not deleted.

### 5.14 [src/projects/ProjectGate.tsx](../../src/projects/ProjectGate.tsx) — the first screen

**(a) Purpose.** "what launches first, every time. Open an existing project or create a new one — name plus category, where only Ai UGC is selectable today" ([ProjectGate.tsx:1-5](../../src/projects/ProjectGate.tsx#L1)).

**(b) Exports.** `ProjectGate()` component ([L22](../../src/projects/ProjectGate.tsx#L22)). Private `relTime(t)` ([L12-20](../../src/projects/ProjectGate.tsx#L12)) formats "just now / 5m ago / 3h ago / 2d ago / never opened".

**(c) Logic.**
- Local React state with `useState`: `name`, `category` (default `"Ai UGC"`), `armed` (which delete button is in its "Sure?" state) ([L24-26](../../src/projects/ProjectGate.tsx#L24)).
- `list` = projects sorted by `lastOpenedAt` desc, then `createdAt` desc ([L27](../../src/projects/ProjectGate.tsx#L27)).
- `open(id)` = `openProject(id)` then `void enterProject(id)` ([L29-32](../../src/projects/ProjectGate.tsx#L29)). `create()` = `await createProject(name, category)` then `open(id)` if not null ([L31-37](../../src/projects/ProjectGate.tsx#L31)).
- Left column: rows (`.gate-row`) with a two-click delete: first click arms (`"Sure?"`) and auto-disarms after 2600 ms; second click calls `deleteProject` ([L54-72](../../src/projects/ProjectGate.tsx#L54)). `e.stopPropagation()` keeps the click from also opening the project.
- Right column: name input (`Enter` creates — [L83](../../src/projects/ProjectGate.tsx#L83)), nine category chips (`.facet-chip`, locked ones `disabled` with a "coming soon" title — [L85-103](../../src/projects/ProjectGate.tsx#L85)), and the Create button ([L101-106](../../src/projects/ProjectGate.tsx#L101)).

**(d) Gotchas.** The gate is a direct importer of `controller.enterProject` — the only place outside the editor that calls the controller. The gate does not render the editor's `ReactFlowProvider`, so `getRf()` is `null` while it is on screen.

### 5.15 The three tests

- [tests/history.test.ts](../../tests/history.test.ts) — "Undo/redo over a fresh store instance (the factory keeps tests isolated from the app singleton)". Three cases: add/duplicate/delete round-trips through undo/redo ([L14-39](../../tests/history.test.ts#L14)); a hand-drawn `ref` edge is undoable and `duplicateSelected` remaps internal edges to the clones ([L41-66](../../tests/history.test.ts#L41)); deleting a node removes its edges ([L68-83](../../tests/history.test.ts#L68)). Note how the second test first hydrates the asset to `kind:"image", status:"ready"` — because `buildEdgeForConnection` (chapter 05) only accepts a legal connection.
- [tests/storage.test.ts](../../tests/storage.test.ts) — imports `fake-indexeddb/auto` ([L6](../../tests/storage.test.ts#L6)) so IndexedDB exists in Node; proves the adapter contract: save/list/load/delete + index round-trip ([L24-41](../../tests/storage.test.ts#L24)), and poster bytes + MIME type survive the `{buf,type}` round-trip ([L43-53](../../tests/storage.test.ts#L43)).
- [tests/projects.test.ts](../../tests/projects.test.ts) — first (added in Phase 0) a characterization test of the `deleteProject` cascade: two projects, three canvases, one index; deleting project A removes only A's canvases and index entries and clears `activeId`, while B survives ([L8-39](../../tests/projects.test.ts#L8)). Then: nine categories with only Ai UGC enabled ([L42-47](../../tests/projects.test.ts#L42)); `createProject` refuses locked categories and trims names ([L49-54](../../tests/projects.test.ts#L49)); `oldestProjectId` picks the smallest `createdAt` ([L56-61](../../tests/projects.test.ts#L56)). This test uses the real `useProjects` singleton (not a factory) and the real `getStorage()` adapter, which works because `fake-indexeddb` starts empty per test file.

Vitest runs with `environment: "node"` ([vite.config.ts:23-27](../../vite.config.ts#L23)) — no DOM, which is why `posterUrls.makeObjectUrl` and `terminalStore` guard for missing browser APIs.

---

## 6. How this part talks to the rest of the app

**Contracts (this part → other part, via what):**

| From | To | Via | Owning chapter |
| --- | --- | --- | --- |
| every component | `useApp` | `useApp(selector)` reads; `useApp.getState().action()` writes | this chapter |
| every canvas component / feature | `canvasStore` | `useCanvas(selector)`; `canvasStore.getState().mutate/updateNodeData/...` | this chapter (API), 05/09/10 (callers) |
| `FlowCanvas` | `canvasStore` | passes `nodes`, `edges`, `onNodesChange`, `onEdgesChange`, `onConnect` as React Flow props ([FlowCanvas.tsx:388-411](../../src/canvas/FlowCanvas.tsx#L388)); calls `snapshot()` on drag start; `setViewport` on move end; `setRf` on init | 05 |
| `TabsBar`, `TopBar`, `LinesNav`, `keymap`, `DockBar`, `ProjectGate`, `canvasBuilder` | controller | the exported lifecycle functions (table in 5.6) | 06, 12, 15 |
| `gen/genFeature` | controller | `enqueueProbe(created)` for reference uploads | 09, 10 |
| `gen/*` | `canvasStore` | `onEdgeCreated(listener)` — reacts to hand-drawn `ref` edges (re-layout piles, one image per frame slot) | 09, 10 |
| controller | `library/libraryStore` | **dynamic** `import()` → `pruneCanvasRoots`, `retargetCanvasRoot`, `purgeCanvasRoot` | 11 |
| controller | `docs/docsStore` | static import: `useDocs.getState().select(null)` on project switch | 12 |
| controller | `media/*`, `platform/*` | `IngestQueue`, `probeAndPoster`, `primePosterUrl`, `filterMedia`, `pickMediaFiles`, `toMediaSrc` | 08, 03 |
| controller | `canvas/rfInstance` | `getRf()?.setViewport` | 05 |
| 11 files | `storage.getStorage()` | mostly `getPoster`/`setPoster` as a generic blob store; `listCanvases`/`loadCanvas` in LinesNav, canvasBuilder, projectsStore | 08, 11, 12, 13 |
| `projectsStore` | `terminal/terminalStore` | `log("project", …)` | 09 |
| anything writing a canvas/doc | `useProjects` | `useProjects.getState().activeId` to stamp `projectId` | this chapter |

**Everything this app saves, and where** (grepped `openDB(`, `localStorage`, `indexedDB` across `src/`):

| Where | Key / object store | What | Owning file |
| --- | --- | --- | --- |
| IndexedDB `broll-canvas` | `canvases` (key = canvas id) | `CanvasDoc` — nodes, edges, viewport, name, projectId | [storage.ts:42](../../src/storage/storage.ts#L42) |
| IndexedDB `broll-canvas` | `meta` (key `"index"`) | `WorkspaceIndex` — tab order + last active canvas (global) | [storage.ts:43](../../src/storage/storage.ts#L43) |
| IndexedDB `broll-canvas` | `posters` (key = string) | `{buf, type}` blobs: ingest posters `poster:*`, generated images `genimg:*`, generated videos `genvid:*` + `poster:genvid:*`, library `libposter:*` / `libmedia:*`, prompt images `promptimg:*` | [storage.ts:44](../../src/storage/storage.ts#L44); writers in controller, genFeature, libraryStore, promptsStore |
| IndexedDB `broll-projects` | `projects` (keyPath `id`) | `Project` records | [projectsStore.ts:16-20](../../src/projects/projectsStore.ts#L16) |
| IndexedDB `broll-docs` | `docs` (keyPath `id`), `settings` (key `"extras"`) | script documents (project-scoped), extras settings | [docsStore.ts:43-47](../../src/docs/docsStore.ts#L43) |
| IndexedDB `broll-library` | `items`, `roots` (keyPath `id`) | library items and roots (global) | [libraryStorage.ts:14-19](../../src/library/libraryStorage.ts#L14) |
| IndexedDB `broll-gallery` | `items` (keyPath `id`), `roots` (keyPath `id`) | the retired Gallery's images: scanned image folders (`roots`) and images "published" from a canvas. Written only by the deprecated `useGallery.publish` (no UI caller since Phase 0 removed the canvas's "Make available globally" menu item and the inspector); no reader UI; deleted once per machine by the library migration — `libraryStore.migrateGalleryData` copies it into the library and then drops the database ([libraryStore.ts:241-305](../../src/library/libraryStore.ts#L241)). On a machine where that migration already ran, the database simply no longer exists | [galleryStore.ts:44-49](../../src/gallery/galleryStore.ts#L44) |
| IndexedDB `broll-prompts` | `prompts` (keyPath `id`) | prompt entries (global) | [promptsStore.ts:22-26](../../src/prompts/promptsStore.ts#L22) |
| `localStorage` | `bcv:inspectorW` | resizable panel widths by key (`canvaslib`, `terminal`, `lib-editor`) as JSON | [appStore.ts:122](../../src/state/appStore.ts#L122), [L151](../../src/state/appStore.ts#L151) |
| `localStorage` | `bcv:keys` | shortcut overrides (JSON) | [keymap.ts:252](../../src/shortcuts/keymap.ts#L252), [L288](../../src/shortcuts/keymap.ts#L288) |
| `localStorage` | `bcv:engine-mode` | `"flow"` or `"placeholder"` | [engine.ts:41](../../src/plugins/gen-kit/engine.ts#L41), [L59](../../src/plugins/gen-kit/engine.ts#L59) |
| `localStorage` | `bcv:terminal-open` | `"1"`/`"0"` | [terminalStore.ts:52](../../src/terminal/terminalStore.ts#L52), [L61](../../src/terminal/terminalStore.ts#L61) |
| `localStorage` | `bcv:galleryMigrated` | `"1"` once the gallery→library migration ran | [libraryStore.ts:242-243](../../src/library/libraryStore.ts#L242) |
| `localStorage` | `bcv:linesnav:<projectId>` (one key per project) | Lines navigator width | [LinesNav.tsx:57](../../src/canvas/LinesNav.tsx#L57) |
| `localStorage` | `bcv:tiles:<surface>` (one key per grid surface) | tile size slider per grid surface | [SizeCtl.tsx:6](../../src/media/SizeCtl.tsx#L6) |

| Disk (Tauri fs plugin) | user-chosen folders/files | library scans, exports, prompt images — **not** via StorageAdapter | chapters 03, 11, 13 (7 files import `@tauri-apps`) |

So: **six IndexedDB databases** (`broll-canvas`, `broll-projects`, `broll-docs`, `broll-library`, `broll-prompts`, and the retired `broll-gallery`, which only the deprecated `useGallery.publish` could still create) and **five fixed `localStorage` keys** (`bcv:inspectorW`, `bcv:keys`, `bcv:engine-mode`, `bcv:terminal-open`, `bcv:galleryMigrated`) plus **two key families** (`bcv:linesnav:<projectId>`, `bcv:tiles:<surface>`). Verified by grepping `openDB(`, `indexedDB` and `localStorage` across `src/` — there are no other persistence calls. (The six `openDB` sites: `storage.ts:40`, `projectsStore.ts:16`, `docsStore.ts:43`, `libraryStorage.ts:14`, `galleryStore.ts:44`, `promptsStore.ts:22`; `projectsStore.ts:67,144` and `libraryStore.ts:248` open `broll-docs` / `broll-gallery` again by name without creating new databases.)

The Settings "Factory reset" button knows this list too: it removes every `bcv:*` localStorage key and deletes `broll-canvas`, `broll-library`, `broll-projects`, `broll-docs`, `broll-gallery` ([SettingsView.tsx:72-80](../../src/docs/SettingsView.tsx#L72)). **It does not delete `broll-prompts`** — I could not find it in that list, so prompts survive a factory reset.

Where is all this on disk? IndexedDB and localStorage live inside the WebView2 profile folder that Tauri creates for the app identifier `com.tavio.brollcanvas` ([src-tauri/tauri.conf.json:5](../../src-tauri/tauri.conf.json#L5)). I could not confirm the exact path from the code (it is decided by WebView2, typically under `%LOCALAPPDATA%`).

---

## 7. System design view

### 7.1 Straight answer to "is there a kernel?"

No. There is **no runtime that loads, starts, or isolates modules**. What you have is:

- **A module graph.** ES module imports form a tree with `BrollCanvasApp.tsx` at the root. Importing is the "plugging in". The stores and the controller are singletons simply because a module is evaluated once.
- **A spine of five modules** (`appStore`, `canvasStore`, `controller`, `storage`, `projectsStore`) that everything else depends on, and that depend on little else in `src/`. Checked against the import lines: `controller.ts` imports the spine plus `media/ingestQueue`, `media/probe`, `media/posterUrls`, `platform/platform`, `utils/format`, `utils/ids`, `types`, `storage/migrations`, `canvas/rfInstance`, `docs/docsStore`, and — lazily — `library/libraryStore` ([controller.ts:12-26](../../src/state/controller.ts#L12)); `canvasStore.ts` imports `utils/ids`, `media/gridPlace`, `canvas/edgeRules` ([canvasStore.ts:24-27](../../src/state/canvasStore.ts#L24)); `projectsStore.ts` imports `storage`, `utils/ids`, `terminal/terminalStore` ([projectsStore.ts:8-11](../../src/projects/projectsStore.ts#L8)); `appStore.ts` and `storage.ts` import nothing from other feature folders.
- **Vertical slices** that hang off the spine: `gen/`, `library/`, `docs/`, `prompts/`, `gallery/`, `terminal/`. Each has its own zustand store; four have their own IndexedDB database. They import the spine; the spine imports them as little as possible (see the dynamic import below).

If you wanted to call something "the kernel", it would be **React + zustand**: React decides *when* to redraw; zustand decides *who* is told about a change. Everything else is application code on top.

### 7.2 Patterns used, with evidence

| Pattern | Where | Evidence / why |
| --- | --- | --- |
| **Store / controller / view** | stores ↔ controller ↔ components | "Components never talk to storage directly — they call these functions" ([controller.ts:3](../../src/state/controller.ts#L3)). Trade-off: one more hop for every save; benefit: one place to change autosave, ordering, and logging. |
| **Adapter / dependency inversion** | `StorageAdapter` + `IdbStorage` + `setStorage` | "an alternate backend … implements the same nine methods and is passed to `<BrollCanvasApp storage={…}/>` — nothing else changes" ([storage.ts:3-5](../../src/storage/storage.ts#L3)). Protects the storage seam. What breaks without it: every `openDB` call would need rewriting to files. |
| **Factory + singleton** | `createCanvasStore()` + `canvasStore` | "Tests call createCanvasStore() themselves" ([canvasStore.ts:385](../../src/state/canvasStore.ts#L385)). Benefit: isolated tests. |
| **Memento (snapshot undo)** — "memento" is the classic name for "keep a full copy of the old state so you can go back to it" | `past`/`future`/`snapshot()` | header comment on the history model ([canvasStore.ts:6-9](../../src/state/canvasStore.ts#L6)). Trade-off: whole-document copies cost memory (50 × document size) but are trivially correct; a diff-based undo would be smaller and much more bug-prone. Protects: undo correctness — hydration and status flips never create "ghost" undo steps. |
| **Revision counter + debounce** | `rev`, `lastSavedRev`, `scheduleSave` | "bumps on every persisted-worthy change; the controller autosaves on it" ([canvasStore.ts:61](../../src/state/canvasStore.ts#L61)). Protects: IndexedDB is not hammered during a drag; nothing is lost on tab switch because `switchToCanvas` awaits `saveNow()`. |
| **Pub/sub to avoid import cycles** | `onEdgeCreated` | "Feature modules can subscribe to 'a user just drew a connection' without the store importing them (avoids an import cycle)" ([canvasStore.ts:30-32](../../src/state/canvasStore.ts#L30)). `genFeature` imports `canvasStore`; if `canvasStore` imported `genFeature` back, one of them would see `undefined` at load. |
| **Dynamic `import()` (lazy module load)** | `controller.ts` → `libraryStore` ([controller.ts:130](../../src/state/controller.ts#L130), [L208](../../src/state/controller.ts#L208)) | The textbook reason for `import()` is to break an import cycle. **I could not confirm a cycle here.** I traced `libraryStore.ts`'s imports ([libraryStore.ts:10-43](../../src/library/libraryStore.ts#L10)): `zustand`, `media/ingestQueue`, `media/probe`, `media/posterUrls`, `platform/platform`, `storage/storage`, `utils/ids`, `terminal/terminalStore`, `library/libraryCore`, `libraryFs`, `libraryStorage`, `exporter`, `types` — and none of those (nor their own imports) lead back to `controller.ts`, `appStore.ts` or `canvasStore.ts`. (`canvasBridge.ts` does import `canvasStore` and `useApp`, but `libraryStore` does not import `canvasBridge`; only `FlowCanvas` does.) The code has no comment. What the lazy import *does* do for sure: the whole library module is not evaluated until a project is entered or a canvas is deleted, and the controller gets a Promise instead of a direct call. My reading: either a cycle existed in an earlier version, or it was written defensively. |
| **Bounded worker pool** | `IngestQueue(2)` | "N probe jobs run at once (decoders are expensive), everything else waits its turn" ([ingestQueue.ts:1-4](../../src/media/ingestQueue.ts#L1)). Protects: dropping 500 files does not open 500 decoders. |
| **Schema versioning + migration funnel** | `SCHEMA_VERSION`, `migrateDoc` | "Bumped whenever the saved canvas JSON shape changes" ([types.ts:7](../../src/types.ts#L7)); best-effort load for unknown versions. Protects: old saves never crash the app. |
| **Module-level handle (service locator)** — "service locator" = a global place where you go to fetch an object someone else put there | `rfInstance.ts` | lets non-React code drive the camera; cost: nullable. |
| **One mountable root** | `BrollCanvasApp` with a `storage` prop | [BrollCanvasApp.tsx:1-5](../../src/BrollCanvasApp.tsx#L1): "The whole app as ONE mountable component … tests and future alternate backends can pass their own StorageAdapter". |
| **Project scoping on read** | `inActiveProject`, `enterProject` filter | keeps the storage layout flat (one `canvases` store, one global index) while the UI shows one project at a time. |

### 7.3 What the design protects

- **Performance rules**: selectors keep re-renders narrow (`useApp((s) => s.view)` only wakes on `view`); the canvas stays mounted (`display:none`) across tab changes; autosave is debounced; probes are pooled.
- **Undo correctness**: only *user* actions snapshot; background updates (`hydrateAsset`, `updateNodeData`, `mutate({snapshot:false})`) do not.
- **Offline / crash behavior**: everything is local (IndexedDB); the migration turns `queued/generating` into `failed` on load so a crash mid-generation never leaves a spinner forever.
- **Portability** (tests today; a different backend or host shell tomorrow): `main.tsx` tiny, `BrollCanvasApp` one component, `StorageAdapter` nine methods.

### 7.4 How to extend it

- **Add a new node type**: add its data interface in `types.ts`; add an `add…` action (with `snapshot()`) or use `mutate` in your feature; register the React component in `FlowCanvas`'s `nodeTypes` (chapter 05); if it carries a new persisted field, bump `SCHEMA_VERSION` and add normalization in `migrateDoc`.
- **Add a new UI flag**: add the field + a setter to `AppState`; read it with `useApp((s) => s.flag)`. If it must persist per machine, follow the `inspectorW` pattern (`localStorage` with a `bcv:` key) and add it to the factory-reset list implicitly (it already wipes `bcv:*`).
- **Add a new canvas operation that touches storage**: put it in `controller.ts`, `await saveNow()` first if it swaps the store, and end with `openCanvas`/`refreshTabList`.
- **Swap storage**: implement the nine methods and pass `<BrollCanvasApp storage={myAdapter} />`.
- **Add a new vertical slice**: a folder with its own store (and, if needed, its own `openDB("broll-<name>")`), render it from `BrollCanvasApp` behind a `view` value, stamp `projectId` from `useProjects` if its records are per-project, and add its DB name to the factory-reset list.

---

## 8. Things that trip people up

1. **`rev` is not a save counter.** It is bumped by *every* store write that matters, including selection changes from clicks. `lastSavedRev` is what was last written. They are compared for equality only.
2. **`loadDoc` resets `rev` to 0 and the subscription still fires** (0 ≠ old rev). `openCanvas` then sets `lastSavedRev = 0`, so the timer's `saveNow` finds `rev === lastSavedRev` and does nothing. If you reorder those two lines you will re-save every canvas on open.
3. **The `WorkspaceIndex` is global, not per project.** `order` holds every canvas id from every project. Filtering happens in `refreshTabList`/`enterProject`. `deleteActiveCanvas`'s "neighbour" is the *global* neighbour (my reading: possibly in another project).
4. **Two different `activeId`s.** `useApp.activeId` = active canvas. `useProjects.activeId` = active project. `WorkspaceIndex.activeId` = the persisted last-active canvas. Do not mix them.
5. **`getRf()` may be `null`** while the gate shows or before `FlowCanvas` mounts. Always `getRf()?.`.
6. **StrictMode runs effects twice in dev.** Without the `booted` ref, `initApp` would run twice and `useProjects.init` would race itself (it has its own `if (get().ready) return` guard too — [projectsStore.ts:56](../../src/projects/projectsStore.ts#L56)).
7. **`canvasStore` vs `useCanvas`.** Inside a component, use `useCanvas(selector)` so it re-renders. In plain functions (controller, features, keymap), use `canvasStore.getState()`. Calling `canvasStore.getState()` inside render gives you a value that never updates.
8. **Selecting arrays in selectors re-renders on every write.** `useCanvas((s) => s.nodes.filter(...))` returns a new array each time → re-render each time. The codebase avoids this by selecting primitives (e.g. the joined-ids string at [FlowCanvas.tsx:234](../../src/canvas/FlowCanvas.tsx#L234)).
9. **Posters are never garbage-collected.** Deleting a canvas/project does not call `deletePoster`. Duplicating a canvas shares poster keys. Over time the `posters` store only grows. The only `deletePoster` callers in all of `src/` are in the Prompts tab (`getStorage().deletePoster?.(img.blobKey)` at [promptsStore.ts:154](../../src/prompts/promptsStore.ts#L154), [L193](../../src/prompts/promptsStore.ts#L193), [L249](../../src/prompts/promptsStore.ts#L249)) — so prompt images are cleaned up; canvas posters, generated images/videos and library blobs are not.
10. **`display:none` canvas.** The canvas is hidden, not unmounted, on other tabs. Shortcuts are blocked on other views by `useShortcuts` ([useShortcuts.ts:64](../../src/shortcuts/useShortcuts.ts#L64)), not by unmounting.
11. **Stale docs — mostly fixed in Phase 0.** `migrations.ts`'s header used to say "no-op today" (rewritten, see 5.8); README used to say "15 tests" (now just "vitest unit tests"; today 14 files / 103 cases); the old design notes that claimed one `getStorage` consumer and one Tauri-touching file were deleted before Phase 0. What is still true and worth remembering: `getStorage()` has 11 callers (5.7) and 7 files import `@tauri-apps` (chapter 03); only [platform.ts:2](../../src/platform/platform.ts#L2) still makes the "only file" claim.
12. **Dead or unused bits.** Removed in Phase 0: `openInspector`, `setRightTab`, `rightTab`, `inspectorNodeId`, `rightOpen`, `leftOpen`, `galleryDockOpen` and their setters in appStore; the dead `view: "gallery"` member; the never-mounted components `HoverPreview`, `LeftPanel`, `GalleryDock`, `RightPanel`, `NodeEditor`, `PlayerModal` (and seven more, see chapter 17). Still present: `DUPLICATE_OFFSET` has no outside importer; `renameProject` has no UI caller; `AssetNodeData.contentHash` is unused (its comment says so); `galleryStore.ts` has no importer in `src/` (one test imports it) and its `publish` action is marked DEPRECATED, so the `broll-gallery` database is no longer written by anything the user can click.
13. **Windows / WebView2 realities.** All storage here is *inside the webview profile*; uninstalling or clearing WebView2 data deletes it. The app never writes canvases to your Documents folder — only library/export features write real files (chapter 11).
14. **The bare block after `await openCanvas(target);`** on [controller.ts:128-131](../../src/state/controller.ts#L128) is not a bug, just unusual formatting.
15. **`broll-prompts` is missing from the factory-reset list** ([SettingsView.tsx:74](../../src/docs/SettingsView.tsx#L74)) — prompts survive a "wipe everything".

---

## 9. Check yourself

1. **Q:** Is there a kernel or plugin host? **A:** No. React + two zustand stores + controller + `StorageAdapter` form a spine; other tabs are vertical slices that import it.
2. **Q:** What does `initApp()` do, exactly? **A:** `await useProjects.init()` then `setReady(true)`. It does not open a canvas — the gate does that via `enterProject`.
3. **Q:** Why does `canvasStore` use `createStore` from `zustand/vanilla` instead of `create`? **A:** So `createCanvasStore()` can build fresh isolated instances for tests, while the app wraps one instance in `useCanvas`.
4. **Q:** Why does `useApp((s) => s.view)` not re-render when a toast appears? **A:** zustand compares only the selected value (`view`) with `Object.is`; `toasts` changing leaves `view` identical.
5. **Q:** Which of these are undoable: dragging a node, a poster arriving, a hand-drawn edge, renaming the canvas? **A:** Drag (snapshot on drag start) and edge (`onConnect` snapshots) yes; poster arrival (`hydrateAsset`) no; canvas rename no.
6. **Q:** What stops a save from happening right after `loadDoc`? **A:** `loadDoc` sets `rev = 0` and `openCanvas` sets `lastSavedRev = 0`; `saveNow` returns when they are equal.
7. **Q:** Name the three object stores in `broll-canvas` and their keys. **A:** `canvases` (canvas id → `CanvasDoc`), `meta` (`"index"` → `WorkspaceIndex`), `posters` (poster key → `{buf, type}`).
8. **Q:** What does `migrateDoc` do to a `genImage` node saved with `status: "generating"`? **A:** Sets `status: "failed"` with the "Interrupted…" error, because the job died with the app.
9. **Q:** Where is the tab order stored, and is it per project? **A:** In `WorkspaceIndex.order` under key `"index"` in the `meta` store; it is global, filtered to the active project on read.
10. **Q:** Why is `libraryStore` imported with `import()` inside `controller.ts`? **A:** The code gives no reason. `import()` is the usual tool for breaking an import cycle, but tracing `libraryStore`'s imports today I found none that lead back to the controller or the two stores — so the "why" is unconfirmed. What it certainly does: the library module is loaded lazily (only when a project is entered or a canvas is deleted), and the controller waits on a Promise.
11. **Q:** What is the difference between `safe` and `purge` delete? **A:** `safe` moves the nodes/edges onto a neighbouring canvas and re-targets the library's canvas root; `purge` drops the library items that only lived on this canvas. Both delete the canvas record.
12. **Q:** Which persisted data does NOT go through `StorageAdapter`? **A:** The other slices' databases (`broll-projects`, `broll-docs`, `broll-library`, `broll-prompts`, legacy `broll-gallery`), every `bcv:*` localStorage key, and real files written via Tauri.
