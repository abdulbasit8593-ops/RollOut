# Chapter 14 — How the tabs (Canvas, Library, Prompts, Documents, Settings, Terminal, Projects) talk to each other

> **Files covered:** [src/BrollCanvasApp.tsx](../../src/BrollCanvasApp.tsx) · [src/state/appStore.ts](../../src/state/appStore.ts) · [src/canvas/TopBar.tsx](../../src/canvas/TopBar.tsx) · [src/projects/projectsStore.ts](../../src/projects/projectsStore.ts) · [src/state/controller.ts](../../src/state/controller.ts) · [src/library/canvasBridge.ts](../../src/library/canvasBridge.ts) · [src/prompts/canvasOut.ts](../../src/prompts/canvasOut.ts) · [src/prompts/PromptPicker.tsx](../../src/prompts/PromptPicker.tsx) · [src/docs/canvasBuilder.ts](../../src/docs/canvasBuilder.ts) · [src/canvas/LinesNav.tsx](../../src/canvas/LinesNav.tsx) · [src/canvas/frameAssign.ts](../../src/canvas/frameAssign.ts) · [src/canvas/ToolsRail.tsx](../../src/canvas/ToolsRail.tsx) · [src/canvas/openMediaEditor.ts](../../src/canvas/openMediaEditor.ts) · [src/library/LibraryView.tsx](../../src/library/LibraryView.tsx) (the `LibraryEditor` export and the `embed` prop) · [src/terminal/terminalStore.ts](../../src/terminal/terminalStore.ts) · [src/state/canvasStore.ts](../../src/state/canvasStore.ts) (`onEdgeCreated`) · [src/docs/docsStore.ts](../../src/docs/docsStore.ts) (project scoping, `selectedId`) · [src/media/posterUrls.ts](../../src/media/posterUrls.ts) · [src/storage/storage.ts](../../src/storage/storage.ts) · plus the cross-folder import map of every folder under `src/`
>
> **Read this after:** chapters 01, 04 (stores, controller, storage), 11 (Library), 12 (Documents), 13 (Prompts)   **Time to read:** ~60 min

---

## 1. What this part is for (plain words)

You asked: *"how are we contacting with different tabs within the application?"*

**Short answer: there is no messaging system between tabs, because there are no real tabs.** The whole app is ONE web page. "Canvas", "Library", "Prompts", "Documents" and "Settings" are five React components. A single string in one store — `view` in [appStore.ts:43](../../src/state/appStore.ts#L43) — says which one is showing. The buttons in [TopBar.tsx](../../src/canvas/TopBar.tsx) change that string, and [BrollCanvasApp.tsx:69-88](../../src/BrollCanvasApp.tsx#L69) decides what to draw.

Because everything lives in one page, the tabs do not need to *send messages* to each other. They **share memory**. Each tab keeps its data in a zustand store (a small JavaScript object that any file can import, read, and write). The Library tab can read the Documents store. The Documents tab can write into the canvas store. The Terminal is just a store that every other part writes lines into. That is the main way the tabs "talk".

On top of that shared memory there are a handful of **named bridge functions** — one file in folder A that deliberately reaches into folder B's store to do one job (for example: "double-click a prompt image → put it on the canvas", or "Build canvases → turn a document into two canvases"). This chapter lists every one of those bridges, with a trace.

Finally there are **indirect channels**: the one shared IndexedDB blob store (posters, generated images, library media and prompt images all go through the same `setPoster`/`getPoster` door), a few `localStorage` keys, one tiny publish/subscribe hook (`onEdgeCreated`), and `dynamic import()` calls. We cover all of them, plus the **project** boundary — which data is per-project and which is global.

---

## 2. Words you need to know first

- **Tab / view** — in this app, just a string (`"canvas" | "library" | "prompts" | "docs" | "settings"`) stored in `appStore.view`. Not a browser tab. Not a separate page.
- **Component** — a React function that returns some HTML-like markup (JSX). React calls it again ("re-renders" it) whenever data it reads changes.
- **Mounted / unmounted** — a component is *mounted* when React has created it and it is part of the page (even if hidden with CSS). It is *unmounted* when React removed it. When a component unmounts, all its *local* state (`useState`) is thrown away. Store data is NOT thrown away — it lives outside React.
- **`display: none`** — a CSS rule that hides an element but keeps it in the page. The component stays mounted. This is what hides the canvas when you are on another tab.
- **zustand store** — a tiny library that keeps data in one JavaScript object and lets React components "subscribe" to just the piece they need. Created with `create(...)` (see [appStore.ts:99](../../src/state/appStore.ts#L99)). Two ways to use it: as a hook inside a component (`useApp((s) => s.view)`) or anywhere else via `useApp.getState()`.
- **Selector** — the little function you pass to a store hook (`(s) => s.view`). The component re-renders only when what the selector returns changes.
- **Subscribe** — ask a store to call you back whenever it changes. React components do this automatically through the hook; plain code uses `.subscribe(...)` (see [controller.ts:66](../../src/state/controller.ts#L66)).
- **Store "owner"** — the folder that defines the store. Example: `useLibrary` is owned by `src/library/`. Ownership is a convention, not a rule — any file can import and write any store.
- **Bridge** — my word for a function whose whole job is to move data from one tab's store into another tab's store (e.g. `sendPromptImageToCanvas`).
- **Import** — one file loading another with `import { x } from "./y"`. A *static* import happens when the app loads. A *dynamic* import (`import("./y")`) happens later, only when that line runs; it returns a Promise.
- **Import cycle** — A imports B and B imports A. JavaScript allows it but it causes subtle "undefined at load time" bugs, so people avoid it.
- **Dependency map / graph** — a drawing where each folder is a box and an arrow means "this folder imports from that folder".
- **Leaf / hub** — a *leaf* folder imports nothing from the other tab folders; a *hub* folder is imported by many.
- **Pub/sub (publish/subscribe)** — a pattern where one place keeps a list of callback functions; others add themselves to the list; when something happens the first place calls everyone on the list. Used once here: `onEdgeCreated`.
- **Vertical slice** — a folder that holds everything one feature needs (its store, its screens, its persistence). `src/library`, `src/docs`, `src/prompts` are slices.
- **Project** — a named folder of work in this app (`Project` type). Canvases and documents belong to a project; the library and prompts do not.
- **Project-scoped vs global** — *project-scoped* data carries a `projectId` and the UI shows only the active project's rows; *global* data is the same no matter which project is open.
- **IndexedDB** — the browser's built-in database. This app opens SIX separate databases (table in §6).
- **Blob store / poster store** — the `posters` table inside the `broll-canvas` database. Despite its name it holds *any* bytes: thumbnails, generated images, generated videos, library media, prompt images. Every caller picks a key prefix (like `genimg:`) to stay out of each other's way.
- **Object URL** — a temporary `blob:…` address that lets an `<img>` or `<video>` show bytes that live in memory. Made by `URL.createObjectURL`. [posterUrls.ts](../../src/media/posterUrls.ts) caches these so the same bytes are not re-read.
- **`localStorage`** — a tiny key→string box the browser keeps per site. Used here for small preferences (panel widths, toggles). All keys start with `bcv:`.
- **StorageAdapter** — the interface in [storage.ts:15](../../src/storage/storage.ts#L15) (nine methods) that is the only door to canvas persistence and to the blob store.
- **Stamp** — a small id written into a canvas node's `data` so that another part of the app can find that node later (`lineId`, `markId`, `libraryItemId`).
- **Canvas root** — a virtual "directory" in the Library whose path is `canvas://<canvasId>`. Clips sent from a canvas file under it.
- **Embed** — the Library screen can be mounted inside another screen (the canvas or the Documents tab) with an `embed` prop that changes what clicks do.
- **Toast** — the small message that pops up at the bottom for 2.6 seconds (`appStore.toast`).
- **Terminal** — the app's own log panel (not the OS terminal). A store of lines with a level (`debug/info/warn/error`).
- **Microtask** — a tiny "do this right after the current code finishes" queue in JavaScript (`queueMicrotask`).
- **Dead code / unmounted component** — a file that still exists and compiles (or not!) but nothing imports it, so the user can never see it. The ones this guide found were removed in Phase 0 (§8).

---

## 3. The big picture

```
                                ┌─────────────────────────────────────────────┐
                                │  ONE WEB PAGE  (index.html → main.tsx)       │
                                │  <BrollCanvasApp/>   BrollCanvasApp.tsx      │
                                └──────────────┬──────────────────────────────┘
                                               │ reads appStore.view (a string)
        ┌──────────────────────────────────────┼──────────────────────────────────────┐
        │                                      │                                      │
  view==="canvas"                      view==="library"  "prompts"  "docs"  "settings"
        │                                      │
  ┌─────▼──────────────────────────────┐  ┌────▼──────────┐ ┌───────────┐ ┌──────────┐ ┌────────────┐
  │ .canvas-wrap  ALWAYS MOUNTED       │  │ LibraryView   │ │PromptsView│ │ DocsView │ │SettingsView│
  │ (hidden with display:none when     │  │ (mounted only │ │ (only     │ │ (only    │ │ (only      │
  │  another view is showing)          │  │  while shown) │ │  shown)   │ │  shown)  │ │  shown)    │
  │  LeftRail · LinesNav · FlowCanvas  │  └───────────────┘ └───────────┘ └──────────┘ └────────────┘
  │  LibraryEditor · DockBar ·         │
  │  CanvasLibPanel · TerminalPanel ·  │          (+ always: PromptPicker, FullscreenOverlay,
  │  ToolsRail                         │             Cheatsheet, Toasts, ContextMenu)
  └────────────────────────────────────┘

                      ALL of the boxes above read and write the SAME shared memory:

  ┌────────────────────────────────────────────────────────────────────────────────────────────┐
  │                       zustand stores  (one JavaScript object each)                         │
  │  useApp        canvasStore     useProjects   useLibrary   useDocs   usePrompts   useGallery │
  │  (state/)      (state/)        (projects/)   (library/)   (docs/)   (prompts/)   (gallery/) │
  │  useTerminal   useKeymap                                                                   │
  │  (terminal/)   (shortcuts/)                                                                │
  └───────────────────────────────────────┬────────────────────────────────────────────────────┘
                                          │ each store saves itself
  ┌───────────────────────────────────────▼────────────────────────────────────────────────────┐
  │   IndexedDB  (6 databases)                 localStorage (bcv:* keys)                         │
  │   broll-canvas   {canvases, meta, POSTERS ← the shared blob store, everyone uses it}         │
  │   broll-projects broll-docs broll-library broll-prompts broll-gallery                        │
  └────────────────────────────────────────────────────────────────────────────────────────────┘
```

**How to read it.** The top box is the one page. The string `appStore.view` picks which middle box is visible. The canvas box is special: it is *always* mounted and only hidden (so React Flow keeps its zoom, selection, and measured node sizes), while the other four are created when you open them and destroyed when you leave. All the boxes reach down into the same row of stores — that row is the "shared memory" and it is the main way the tabs talk. Under the stores sit six IndexedDB databases and a few `localStorage` keys; the `posters` table in `broll-canvas` is a shared bytes-bucket that the canvas, the library, the generation features and the prompts all write into with different key prefixes.

**The everyday analogy.** Think of an office with one big shared whiteboard wall (the stores). Each team (Canvas team, Library team, Documents team, Prompts team) has its own board on that wall, but *any* team can walk up and write on *any* board. There is no internal mail system; when the Documents team wants new canvases, a member of that team (`canvasBuilder.ts`) walks over and writes directly on the Canvas team's board and in the filing cabinet. The Terminal is the office logbook on a stand by the door — everyone scribbles a line in it as they pass. The Project is the *drawer* of the filing cabinet that is currently open: canvases and documents are filed per drawer; the Library and Prompts sit on an open shelf that every drawer shares.

---

## 4. Step by step: what happens when… (the traces)

### 4.1 Life of a tab click: Canvas → Library → Canvas

1. You click **Library** in the top bar. That button is [TopBar.tsx:41](../../src/canvas/TopBar.tsx#L41): `onClick={() => setView("library")}`.
2. `setView` is [appStore.ts:137](../../src/state/appStore.ts#L137): `set({ view, hover: null })`. The store now holds `view === "library"`. (It also clears `hover`, so no card thinks the mouse is still on it.)
3. Every component that selected `view` re-renders. The important one is `BrollCanvasApp` ([BrollCanvasApp.tsx:44](../../src/BrollCanvasApp.tsx#L44) reads it).
4. In its JSX:
   - [line 69](../../src/BrollCanvasApp.tsx#L69): `{view === "canvas" && <TabsBar />}` — the canvas tab strip **unmounts**.
   - [line 70](../../src/BrollCanvasApp.tsx#L70): the `.canvas-wrap` div gets `style={{ display: "none" }}` — the whole canvas (React Flow, rails, terminal, embedded library) **stays mounted but is hidden**.
   - [line 85](../../src/BrollCanvasApp.tsx#L85): `{view === "library" && <LibraryView />}` — the Library screen **mounts** for the first time in this session (or again, if you were there before).
5. `LibraryView` mounting runs its effects: [LibraryView.tsx:1306-1351](../../src/library/LibraryView.tsx#L1306) calls `useLibrary.getState().init()` (loads the library database — a no-op if already loaded, see [libraryStore.ts:220](../../src/library/libraryStore.ts#L220) `if (get().ready) return;`). It also installs the "type anywhere to search" key listener, which checks `useApp.getState().view !== "library"` before acting ([LibraryView.tsx:1316](../../src/library/LibraryView.tsx#L1316)).
6. Keyboard shortcuts for the canvas stop firing because [useShortcuts.ts:64](../../src/shortcuts/useShortcuts.ts#L64) says `if (app.view !== "canvas") return;`.
7. You click **Canvas**. `setView("canvas")`. `LibraryView` **unmounts** — its local `useState` values (e.g. `sideOpen`) are gone. But `useLibrary` still holds items, roots, filters, `editingId`; the next mount shows the same data. `.canvas-wrap` loses `display:none` and is visible again with the same zoom and selection, because it never unmounted.

**What is async:** nothing in the switch itself; `init()` is async but is a no-op after the first time. **What is saved:** nothing; `view` is not persisted (reload always starts on `"canvas"`, [appStore.ts:108](../../src/state/appStore.ts#L108)). **Undo:** not involved.

### 4.2 Life of "Build canvases": Documents → Canvas

1. On the Documents tab you press **Build canvases** ([DocsView.tsx:816-827](../../src/docs/DocsView.tsx#L816)). The handler dynamically imports the builder: `import("./canvasBuilder").then(({ buildDocCanvases }) => …)` ([line 820](../../src/docs/DocsView.tsx#L821)).
2. [`buildDocCanvases(doc)`](../../src/docs/canvasBuilder.ts#L269) reads the Library store directly — `useLibrary.getState().items` ([line 270](../../src/docs/canvasBuilder.ts#L304)) and `.roots` ([line 272](../../src/docs/canvasBuilder.ts#L306)) — so that assigned clips can become asset nodes.
3. It calls `upsertCanvas` twice ([lines 271, 273](../../src/docs/canvasBuilder.ts#L271)): once for `"{doc} · UGC"`, once for `"{doc} · B-Rolls"`.
4. `upsertCanvas` ([line 229](../../src/docs/canvasBuilder.ts#L229)) talks to **storage directly** (`getStorage().listCanvases()`, [line 236](../../src/docs/canvasBuilder.ts#L236)) and finds the canvas by `projectId + name` ([line 237](../../src/docs/canvasBuilder.ts#L237)).
   - If that canvas is the one open right now ([line 241](../../src/docs/canvasBuilder.ts#L241)), it edits the **live canvas store**: `canvasStore.getState().mutate(...)` then `await saveNow()` ([lines 243-244](../../src/docs/canvasBuilder.ts#L243)). `mutate` takes an undo snapshot by default ([canvasStore.ts:164](../../src/state/canvasStore.ts#L164)), so this is undoable.
   - Otherwise it loads or creates the `CanvasDoc` ([lines 248-259](../../src/docs/canvasBuilder.ts#L248)), reconciles nodes, writes it back with `storage.saveCanvas` ([line 261](../../src/docs/canvasBuilder.ts#L261)) and appends the id to the tab order ([lines 262-265](../../src/docs/canvasBuilder.ts#L303)). This path **bypasses the canvas store and the controller entirely** — it writes the file on disk behind the UI's back.
5. Because the tab strip only knows what the controller told it, the builder calls `refreshTabs()` ([line 274](../../src/docs/canvasBuilder.ts#L289), comment: *"without this the new canvases exist but stay invisible"*). That is [controller.ts:136](../../src/state/controller.ts#L136) → `refreshTabList` ([line 91](../../src/state/controller.ts#L91)) → `useApp.getState().setCanvases(...)` filtered to the active project ([line 98](../../src/state/controller.ts#L98)). `TabsBar` re-renders with the new tabs.
6. It writes one line into the Terminal: `log("build", …)` ([line 278](../../src/docs/canvasBuilder.ts#L278)) and the Documents screen shows a toast with the summary ([DocsView.tsx:822](../../src/docs/DocsView.tsx#L822)).

**Async:** everything (storage reads/writes). **Saved:** yes, directly to IndexedDB. **Undoable:** only the live-canvas branch.

### 4.3 Life of a click in the Lines navigator: Docs data → jump to a canvas node

1. `LinesNav` ([LinesNav.tsx:44](../../src/canvas/LinesNav.tsx#L44)) is a canvas-side panel that shows **the Documents store's data**: it selects the one document whose `projectId` matches the active project ([lines 50-53](../../src/canvas/LinesNav.tsx#L50)) and makes sure the docs store is loaded ([lines 47-49](../../src/canvas/LinesNav.tsx#L47)).
2. You click a line row ([line 167](../../src/canvas/LinesNav.tsx#L167)) → `jumpToStamp("lineId", line.id, doc.name, projectId)` ([line 33](../../src/canvas/LinesNav.tsx#L33)).
3. It looks for a node on the **current** canvas whose `data.lineId` equals the id ([line 34](../../src/canvas/LinesNav.tsx#L34)). If found → `centerOn` ([line 21](../../src/canvas/LinesNav.tsx#L21)): select it with `mutate(..., { snapshot: false })` (no undo step) and `fitView` over 420 ms.
4. If not found, the node must live on the document's "UGC" canvas. It reads storage directly to find that canvas by name ([lines 36-38](../../src/canvas/LinesNav.tsx#L36)); if missing → toast *"Build the canvases first"* ([line 39](../../src/canvas/LinesNav.tsx#L39)).
5. Otherwise it leaves a **note for later** in the app store: `useApp.getState().setPendingFocus({ key, value })` ([line 40](../../src/canvas/LinesNav.tsx#L40)), then asks the controller to switch canvas: `await switchToCanvas(meta.id)` ([line 41](../../src/canvas/LinesNav.tsx#L41)).
6. The controller saves the old canvas, loads the new doc into `canvasStore` ([controller.ts:161-166](../../src/state/controller.ts#L161) → [openCanvas:147](../../src/state/controller.ts#L147)).
7. `FlowCanvas` has an effect watching `pendingFocus` AND the canvas id ([FlowCanvas.tsx:249-274](../../src/canvas/FlowCanvas.tsx#L249)). When the new canvas is in the store it finds the stamped node, clears `pendingFocus` ([line 268](../../src/canvas/FlowCanvas.tsx#L256)), glides to it ([line 269](../../src/canvas/FlowCanvas.tsx#L257)) and selects it without an undo snapshot ([lines 270-273](../../src/canvas/FlowCanvas.tsx#L258)). If the node is not there yet ("still on the wrong canvas"), it simply waits for the next run ([line 267](../../src/canvas/FlowCanvas.tsx#L255)).

This is the app's one example of a **"leave a note, someone else will pick it up"** hand-off: `LinesNav` cannot center a node that is not loaded yet, so it stores the intent in `appStore.pendingFocus` and `FlowCanvas` consumes it after the switch.

### 4.4 Life of a prompt image double-click: Prompts → Canvas

1. In the Prompts tab you double-click an output image. [PromptsView.tsx:184](../../src/prompts/PromptsView.tsx#L184): `onDoubleClick={() => sendPromptImageToCanvas(img, title)}`.
2. [`sendPromptImageToCanvas`](../../src/prompts/canvasOut.ts#L12) asks React Flow (through `getRf()`, chapter 04) where the screen center is in canvas coordinates ([lines 13-16](../../src/prompts/canvasOut.ts#L13)). The canvas is hidden with `display:none` at this moment but the React Flow instance still exists, so this works.
3. It calls `canvasStore.getState().mutate(...)` ([lines 18-40](../../src/prompts/canvasOut.ts#L18)) — default options, so it **takes an undo snapshot** — and appends one `asset` node: `kind: "image"`, `status: "ready"`, `blobKey: img.blobKey`, `posterKey: img.blobKey`, `origin: "uploaded"`, selected, centred (`center.x - 88, center.y - 155`).
   Note that no bytes are copied: the new node points at the **same** `promptimg:<id>` key the Prompts tab already stored in the shared blob store ([promptsStore.ts:237](../../src/prompts/promptsStore.ts#L237)).
4. `useApp.getState().setView("canvas")` ([line 41](../../src/prompts/canvasOut.ts#L41)) flips the page to the canvas. Toast *"Copied to canvas"* ([line 42](../../src/prompts/canvasOut.ts#L42)).
5. `rev` bumped → the controller's autosave subscription ([controller.ts:66-68](../../src/state/controller.ts#L66)) saves the canvas 500 ms later.

### 4.5 Life of the 📖 button: Generator ↔ Prompts picker (and Docs ↔ picker)

1. A generator card's 📖 button calls `useApp.getState().openPromptPicker({ genId: id, kind: "image" })` ([ImageGenNode.tsx:165](../../src/canvas/nodes/ImageGenNode.tsx#L165); video: [VideoGenNode.tsx:219](../../src/canvas/nodes/VideoGenNode.tsx#L219)). A document's master-prompt editor calls the same with a different shape: `{ mp: { docId, mpId }, kind: "video" }` ([DocsView.tsx:752](../../src/docs/DocsView.tsx#L752)).
2. `appStore.promptPicker` ([appStore.ts:45-48](../../src/state/appStore.ts#L45)) is a **union**: either `{genId, kind}` or `{mp:{docId,mpId}, kind}` or `null`.
3. `PromptPicker` ([PromptPicker.tsx:60](../../src/prompts/PromptPicker.tsx#L60)) is mounted all the time ([BrollCanvasApp.tsx:89](../../src/BrollCanvasApp.tsx#L89)). It selects `promptPicker` ([line 61](../../src/prompts/PromptPicker.tsx#L61)) and renders nothing while it is `null` ([line 80](../../src/prompts/PromptPicker.tsx#L80)). When it becomes non-null it loads prompts (`usePrompts.getState().init()`, [line 71](../../src/prompts/PromptPicker.tsx#L71)), pre-filters to the generator's medium ([line 74](../../src/prompts/PromptPicker.tsx#L74)) and animates in with GSAP.
4. You click a version. `pick(text)` ([lines 91-102](../../src/prompts/PromptPicker.tsx#L91)):
   - `"mp" in picker` → dynamic `import("../docs/docsStore")` then `useDocs.getState().patchMasterPrompt(docId, mpId, { text })` ([lines 92-96](../../src/prompts/PromptPicker.tsx#L92)). The Prompts folder writes into the Documents store.
   - else → `canvasStore.getState().updateNodeData(picker.genId, { prompt: text })` ([line 98](../../src/prompts/PromptPicker.tsx#L98)). **No undo snapshot** — `updateNodeData` is the snapshot-free patch ([canvasStore.ts:85](../../src/state/canvasStore.ts#L85)).
   - Toast *"Prompt applied"*, `closePromptPicker()`.

### 4.6 Life of the embedded Library panel: Library → Canvas

1. On the canvas, the right-hand tools rail ([ToolsRail.tsx:18](../../src/canvas/ToolsRail.tsx#L18)) has a Library button: `useApp.getState().setLibOpen(host, !open)` ([line 93](../../src/canvas/ToolsRail.tsx#L27)). `host` is `"canvas"` here and `"docs"` when the same rail is mounted inside the Documents tab ([DocsView.tsx:917](../../src/docs/DocsView.tsx#L917)). The store keeps both flags: `libOpen: { canvas: false, docs: true }` ([appStore.ts:117](../../src/state/appStore.ts#L117)) — the docs one starts open.
2. `CanvasLibPanel` ([ToolsRail.tsx:46](../../src/canvas/ToolsRail.tsx#L46)) reads `libOpen.canvas`, returns `null` when closed, else mounts `<LibraryView embed={{ mode: "canvas", onDouble: addItemToCanvas, menuExtras: … }} />` ([lines 138-153](../../src/canvas/ToolsRail.tsx#L72)).
3. `LibraryView` puts the `embed` object in a React context ([LibraryView.tsx:1329](../../src/library/LibraryView.tsx#L1329)) and, on mount, resets the filters to images for the canvas host and videos for the docs host ([lines 1337-1346](../../src/library/LibraryView.tsx#L1294)).
4. Each `Card` reads that context: click → `select` + `embed.onPick`; double-click → `embed.onDouble` if given, else open the editor ([lines 352-360](../../src/library/LibraryView.tsx#L353)); right-click → the normal items plus `embed.menuExtras(item)` ([lines 340-341](../../src/library/LibraryView.tsx#L341)).
5. Double-clicking on the canvas host therefore runs `addItemToCanvas(item)` ([canvasIn.ts:36](../../src/library/canvasIn.ts#L36)): builds a `FrameSpec` with the absolute path (via `absolutePath(root, relPath)`, [lines 25-32](../../src/canvas/ToolsRail.tsx#L25)), sizes the node to a 300 px height at the clip's aspect ([lines 43-45](../../src/canvas/ToolsRail.tsx#L43)), finds the screen center ([line 47](../../src/canvas/ToolsRail.tsx#L47)), nudges with `cascadeFrom` ([line 49](../../src/canvas/ToolsRail.tsx#L49)), takes an explicit `snapshot()` ([line 50](../../src/canvas/ToolsRail.tsx#L50)) and then `mutate(..., { snapshot: false })` ([lines 51-79](../../src/canvas/ToolsRail.tsx#L51)) to append an `asset` node **stamped with `libraryItemId: item.id`** ([line 65](../../src/canvas/ToolsRail.tsx#L65)) plus `blobKey`/`posterKey`/`path`. Undoable (one step). Autosaved.
6. On the docs host the embed's `onPick` instead assigns the clicked clip to the armed b-roll: `useDocs.getState().assignClip(active, { itemId, name, posterKey })` ([DocsView.tsx:907-912](../../src/docs/DocsView.tsx#L907)).

### 4.7 Life of "Send to Library" and of a media double-click: Canvas → Library

1. Right-click a ready video node on the canvas. [FlowCanvas.tsx:323-342](../../src/canvas/FlowCanvas.tsx#L323) adds **Send to Library** → `sendToLibrary(node.id)` from [canvasBridge.ts:17](../../src/library/canvasBridge.ts#L17).
2. For a generated video (`genVideo`) it pulls the bytes out of the shared blob store (`getStorage().getPoster(d.blobKey)`, [line 28](../../src/library/canvasBridge.ts#L28)), fingerprints them (`fingerprintBlob`, [line 31](../../src/library/canvasBridge.ts#L31)) and calls `useLibrary.getState().ingestExternal(entry, { canvasId, canvasName })` ([lines 32-45](../../src/library/canvasBridge.ts#L32)). For an uploaded asset on Tauri it `stat`s the file and fingerprints the path ([lines 50-67](../../src/library/canvasBridge.ts#L50)); in the browser it fetches the blob URL ([lines 68-86](../../src/library/canvasBridge.ts#L68)).
3. `ingestExternal` ([libraryStore.ts:466](../../src/library/libraryStore.ts#L466)) finds-or-creates the **canvas root** `canvas://<canvasId>` named `Canvas · <name>` ([lines 468-481](../../src/library/libraryStore.ts#L468)) — stamped with the active project id via a dynamic import of the projects store ([line 477](../../src/library/libraryStore.ts#L477)) — then stores bytes under `libmedia:<itemId>` and the poster under `libposter:<itemId>` ([lines 485-496](../../src/library/libraryStore.ts#L485)).
4. Toast *"Sent to Library · <canvas name>"* ([canvasBridge.ts:90](../../src/library/canvasBridge.ts#L90)).
5. Separately, **double-clicking** any displayable node runs `openMediaEditor(node)` ([FlowCanvas.tsx:305-320](../../src/canvas/FlowCanvas.tsx#L305), dynamic import). [openMediaEditor.ts:28](../../src/canvas/openMediaEditor.ts#L28): if the node already carries `libraryItemId` and the item exists → `lib.openEditor(id)` ([lines 45-48](../../src/canvas/openMediaEditor.ts#L45)); otherwise it "librarifies" the node on the spot with `ingestExternal` ([line 77](../../src/canvas/openMediaEditor.ts#L77)), pointing the library item at the node's **existing** `blobKey`/`posterKey` (no duplicate bytes, [lines 64-74, 84-91](../../src/canvas/openMediaEditor.ts#L64)), records provenance (the generator's prompt, the project — [lines 80-91](../../src/canvas/openMediaEditor.ts#L80)), writes the new id back into the node (`updateNodeData(node.id, { libraryItemId })`, [line 94](../../src/canvas/openMediaEditor.ts#L94)) and opens the editor ([line 95](../../src/canvas/openMediaEditor.ts#L95)).
6. `openEditor` only sets `editingId` in the library store ([libraryStore.ts:348](../../src/library/libraryStore.ts#L348)). Who shows it? `LibraryEditor` ([LibraryView.tsx:823-868](../../src/library/LibraryView.tsx#L823)) — a one-line wrapper around the internal `Editor` — is mounted **inside the canvas stage** by [BrollCanvasApp.tsx:76](../../src/BrollCanvasApp.tsx#L76). So the Library's clip editor opens on top of the canvas without leaving the canvas view.

### 4.8 Life of a log line: Everything → Terminal

1. Any file calls `log("tag", "text")` ([terminalStore.ts:96](../../src/terminal/terminalStore.ts#L96)) or `term.info/warn/error/debug(tag, text, detail?)` ([lines 101-106](../../src/terminal/terminalStore.ts#L101)).
2. Both call `useTerminal.getState().push(...)` ([line 88](../../src/terminal/terminalStore.ts#L88)): append to `entries` (capped at `MAX = 600`, [line 41](../../src/terminal/terminalStore.ts#L41)) and, if the level is `error` and the panel is closed, bump `unseenErrors` ([line 91](../../src/terminal/terminalStore.ts#L91)).
3. `TerminalPanel` ([TerminalPanel.tsx](../../src/terminal/TerminalPanel.tsx)) subscribes and re-renders. The tools rail button shows the red badge from `unseenErrors` ([ToolsRail.tsx:21, 103](../../src/canvas/ToolsRail.tsx#L21)).
4. Where is the panel? Only inside `.canvas-wrap` ([BrollCanvasApp.tsx:82](../../src/BrollCanvasApp.tsx#L82)). So the Terminal is visible **only on the Canvas view** — even though the Documents tab also mounts a `ToolsRail` with a Terminal button ([DocsView.tsx:917](../../src/docs/DocsView.tsx#L917)). Pressing it there flips `useTerminal.open` ([ToolsRail.tsx:34](../../src/canvas/ToolsRail.tsx#L34)), but you see the result only after going back to Canvas. (See §8.)

### 4.9 Life of the project chip: Projects ↔ everything

1. Top bar chip → `leaveProject()` ([TopBar.tsx:14](../../src/canvas/TopBar.tsx#L14) → [controller.ts:141](../../src/state/controller.ts#L141)): `await saveNow()` then `useProjects.getState().closeProject()` (sets `activeId: null`, [projectsStore.ts:121](../../src/projects/projectsStore.ts#L121)).
2. `BrollCanvasApp` selects `projectOpen = activeId !== null` ([BrollCanvasApp.tsx:45](../../src/BrollCanvasApp.tsx#L45)). With `ready && !projectOpen` it returns **only** `<ProjectGate/>` + `<Toasts/>` ([lines 56-63](../../src/BrollCanvasApp.tsx#L56)) — the entire canvas tree, including React Flow, **unmounts**.
3. You open a project in the gate ([ProjectGate.tsx:29-32](../../src/projects/ProjectGate.tsx#L29)): `openProject(id)` (store) then `enterProject(id)` (controller, [controller.ts:108](../../src/state/controller.ts#L108)).
4. `enterProject` lists canvases filtered by `projectId` ([line 110](../../src/state/controller.ts#L110)), creates "Canvas 1" if none ([lines 118-123](../../src/state/controller.ts#L118)), **clears a document selection that belongs to another project** (`useDocs` — [lines 125-126](../../src/state/controller.ts#L125), comment: *"a document selected in another project must not leak across"*), forces `setView("canvas")` ([line 127](../../src/state/controller.ts#L127)), opens the canvas, and finally dynamically imports the library store to `pruneCanvasRoots(order, projectId)` ([lines 129-131](../../src/state/controller.ts#L129)) so canvas roots whose canvas is gone disappear.
5. Meanwhile `DocsView`, when it mounts later, auto-selects the one document of this project ([DocsView.tsx:880-883](../../src/docs/DocsView.tsx#L880)), and `LinesNav` selects by `projectId` too.

### 4.10 Life of a canvas delete: Canvas → Library clean-up

`deleteActiveCanvas(mode)` ([controller.ts:195](../../src/state/controller.ts#L195)) dynamically imports the library store ([line 201](../../src/state/controller.ts#L208)). In `"safe"` mode the nodes move to a neighbour canvas and the library is told `retargetCanvasRoot(id, targetId, target.name)` ([line 214](../../src/state/controller.ts#L221)) so the `Canvas · X` directory follows; in `"purge"` mode `purgeCanvasRoot(id)` ([line 217](../../src/state/controller.ts#L224)) deletes that directory and any item that lived only there ([libraryStore.ts:351-369](../../src/library/libraryStore.ts#L351)).

---

## 5. File by file

### 5.1 `src/BrollCanvasApp.tsx` — the one page and its switch

**Purpose:** the single React component that mounts everything; built as one mountable unit so tests (or a future host shell / alternate backend) can mount it with their own `StorageAdapter` ([lines 1-5](../../src/BrollCanvasApp.tsx#L1)).

| Export | What | Who uses it |
|---|---|---|
| `BrollCanvasAppProps` ([line 36](../../src/BrollCanvasApp.tsx#L36)) | `{ storage?: StorageAdapter }` | `main.tsx` (passes nothing) |
| `default BrollCanvasApp` ([line 41](../../src/BrollCanvasApp.tsx#L41)) | the app | [main.tsx:16](../../src/main.tsx#L16) |

**Logic that matters for this chapter:**
- Reads four things: `linesOpen`, `ready`, `view` from `useApp` ([lines 42-44](../../src/BrollCanvasApp.tsx#L42)) and `projectOpen` from `useProjects` ([line 45](../../src/BrollCanvasApp.tsx#L45)). Installs the global keyboard listener `useShortcuts()` ([line 46](../../src/BrollCanvasApp.tsx#L46)).
- Gate: `ready && !projectOpen` → only the project gate ([lines 56-63](../../src/BrollCanvasApp.tsx#L56)).
- The switch ([lines 65-97](../../src/BrollCanvasApp.tsx#L65)):
  - **always mounted:** `TopBar`, the `.canvas-wrap` subtree (`LeftRail`, `LinesNav` when `linesOpen`, `FlowCanvas`, `CanvasActions`, `LibraryEditor`, `RenameBar`, `DockBar`, `StatusBar`, `CanvasLibPanel`, `TerminalPanel`, `ToolsRail host="canvas"`), `PromptPicker`, `FullscreenOverlay`, `Cheatsheet`, `Toasts`, `ContextMenu`.
  - **mounted only for their view:** `TabsBar` (canvas), `LibraryView`, `PromptsView`, `DocsView`, `SettingsView`.
  - **hidden, not removed:** `.canvas-wrap` gets `display:none` when `view !== "canvas"` ([line 70](../../src/BrollCanvasApp.tsx#L70)).

**Why hide instead of unmount? (my reading, supported by how React Flow works)** React Flow keeps measured node sizes, the viewport and selection inside its own internal store, tied to the mounted component. Unmounting would throw that away and force a re-measure/re-layout flash on every return to the canvas. The code comment in [FlowCanvas.tsx:99-99 of canvasStore.ts](../../src/state/canvasStore.ts#L99) about React Flow v12 dropping edges "added in the same tick as their nodes" shows the authors already fight React Flow timing issues; keeping it mounted avoids a whole class of them.

**Gotcha (historical):** until Phase 0 the `view` type also allowed `"gallery"`, but this switch never rendered a Gallery view and nobody called `setView("gallery")` (only the five calls in `TopBar` plus two `setView("canvas")` calls exist). The dead member was removed from the union ([appStore.ts:43](../../src/state/appStore.ts#L43)).

### 5.2 `src/state/appStore.ts` — the cross-tab notice board

**Purpose:** UI state shared by every tab. Full field table is in chapter 04; here is the subset that carries **cross-tab** meaning.

| Field / action | Lines | Written by | Read by | Cross-tab role |
|---|---|---|---|---|
| `view`, `setView` | [43](../../src/state/appStore.ts#L43), [137](../../src/state/appStore.ts#L137) | `TopBar` (5 buttons), `controller.enterProject` ([127](../../src/state/controller.ts#L127)), `canvasOut` ([41](../../src/prompts/canvasOut.ts#L41)) | `BrollCanvasApp`, `useShortcuts` ([64](../../src/shortcuts/useShortcuts.ts#L64)), `LibraryView` ([1316](../../src/library/LibraryView.tsx#L1316)) | **the tab switch itself** |
| `canvases`, `activeId`, `setCanvases` | [34-35](../../src/state/appStore.ts#L34), [132](../../src/state/appStore.ts#L132) | `controller` only | `TabsBar`, `controller.jumpToCanvas/cycleCanvas` | the tab strip's list, project-filtered |
| `promptPicker`, `openPromptPicker`, `closePromptPicker` | [45-48](../../src/state/appStore.ts#L45), [138-139](../../src/state/appStore.ts#L138) | `ImageGenNode`, `VideoGenNode`, `DocsView` | `PromptPicker` | Generator/Docs → Prompts |
| `pendingFocus`, `setPendingFocus` | [55](../../src/state/appStore.ts#L55), [140](../../src/state/appStore.ts#L140) | `LinesNav` (set), `FlowCanvas` (clear) | `FlowCanvas` | Docs list → canvas camera |
| `libOpen`, `setLibOpen` | [62](../../src/state/appStore.ts#L62), [143](../../src/state/appStore.ts#L143) | `ToolsRail`, `VideoGenNode` ([210](../../src/canvas/nodes/VideoGenNode.tsx#L210)), `useShortcuts` (Esc) | `ToolsRail`, `CanvasLibPanel`, `DocsView` ([879](../../src/docs/DocsView.tsx#L879)) | embedded Library on/off, per host |
| `inspectorW`, `setInspectorW` | [59](../../src/state/appStore.ts#L59), [146-153](../../src/state/appStore.ts#L146) | `CanvasLibPanel` (key `"canvaslib"`), `TerminalPanel` (key `"terminal"`), the Library editor (key `"lib-editor"`) | same | persisted panel widths, `localStorage` `bcv:inspectorW` |
| `fullscreen`, `setFullscreen` | [60](../../src/state/appStore.ts#L60), [142](../../src/state/appStore.ts#L142) | `LibraryView` ([1064](../../src/library/LibraryView.tsx#L1064), [1188](../../src/library/LibraryView.tsx#L1188)), the media cards' fullscreen buttons | `FullscreenOverlay` | Library → the global overlay |
| `toast`, `toasts`, `dismissToast` | [159-165](../../src/state/appStore.ts#L159) | every slice (`docsStore` 8 uses, `canvasBridge`, `canvasOut`, `PromptPicker`, `frameAssign`…) | `Toasts` | the universal "tell the user" channel |
| `ctxMenu`, `openCtxMenu` | [53](../../src/state/appStore.ts#L53), [156](../../src/state/appStore.ts#L156) | `FlowCanvas`, `LibraryView`, `TextEditor` | `ContextMenu` | one right-click menu for all tabs |
| `linesOpen`, `setLinesOpen` | [65](../../src/state/appStore.ts#L65), [145](../../src/state/appStore.ts#L145) | `LeftRail` | `BrollCanvasApp` | shows the Docs-driven navigator on the canvas |
| `hover`, `setHover`, `interacting` | [49](../../src/state/appStore.ts#L49), [135-136](../../src/state/appStore.ts#L135) | `AssetNode`, `GenVideoNode`, `FlowCanvas` | the same nodes (for their own hover UI) | inline hover video (`HoverTarget` is just `{ nodeId }` since Phase 0 — the floating preview that used pointer coordinates was removed) |

*(Removed in Phase 0: `galleryDockOpen`/`setGalleryDockOpen`, `inspectorNodeId`, `rightOpen`, `rightTab`, `leftOpen`, `openInspector`, `setInspectorNode`, `setRightTab`, `toggleLeft`, `toggleRight` — their only users were the unmounted `GalleryDock`, `LeftPanel`, `RightPanel`; with them went FlowCanvas's `onPaneClick` and the keymap's Esc `rightOpen` branch. See the Migration log in chapter 17.)*

**Gotcha:** `toast` auto-dismisses after 2600 ms and keeps at most four ([lines 162-163](../../src/state/appStore.ts#L162)). `setView` also clears `hover` ([line 137](../../src/state/appStore.ts#L137)).

### 5.3 `src/canvas/TopBar.tsx` — the switch's buttons

**Purpose:** the thin bar with the project chip and the five view buttons.

| Export | What | Who uses it |
|---|---|---|
| `TopBar` ([line 21](../../src/canvas/TopBar.tsx#L21)) | reads `view`/`setView`; Documents ([29](../../src/canvas/TopBar.tsx#L29)), Canvas ([32](../../src/canvas/TopBar.tsx#L32)), Prompts ([38](../../src/canvas/TopBar.tsx#L38)), Library ([41](../../src/canvas/TopBar.tsx#L41)), Settings ([44](../../src/canvas/TopBar.tsx#L44)) | `BrollCanvasApp` |

Internal `ProjectChip` ([lines 10-19](../../src/canvas/TopBar.tsx#L10)) reads the active project from `useProjects` and calls the controller's `leaveProject()` — the only place (besides project deletion) that closes a project. Note the bar groups Documents+Canvas on the left (project work) and Prompts+Library+Settings on the right with the CSS class `global` ([line 37](../../src/canvas/TopBar.tsx#L37)) — the layout itself tells you what is project-scoped and what is global.

**Stale comment:** the file header ([lines 1-4](../../src/canvas/TopBar.tsx#L1)) still says "breadcrumb (app name / editable canvas name) + live zoom readout"; none of that is in the component any more (canvas rename lives in `TabsBar`, the zoom badge in `FlowCanvas`).

### 5.4 `src/projects/projectsStore.ts` — the drawer that is open

**Purpose:** the projects list, the active project pointer, and the one-time migration.

| Export | What | Who uses it |
|---|---|---|
| `oldestProjectId(projects)` ([line 26](../../src/projects/projectsStore.ts#L26)) | the adoption target for unstamped rows | `controller` ([47](../../src/state/controller.ts#L47), [152](../../src/state/controller.ts#L152)), `docsStore` ([213](../../src/docs/docsStore.ts#L213)) |
| `useProjects` ([line 44](../../src/projects/projectsStore.ts#L44)) | the store | 11 files read `activeId`/`projects`; writers are `ProjectGate` (create/open/delete) and `controller.leaveProject` (close) |

**Cross-tab logic:**
- Its own database `broll-projects`, one table `projects` ([lines 16-18](../../src/projects/projectsStore.ts#L16)).
- `init` ([lines 55-93](../../src/projects/projectsStore.ts#L55)) — when there are no projects yet, it looks at the canvas storage (`getStorage().listCanvases()`, [line 64](../../src/projects/projectsStore.ts#L64)) **and opens the Documents database directly** (`openDB("broll-docs", 1)`, [line 67](../../src/projects/projectsStore.ts#L67)) to count documents, then creates "My project" and stamps every unstamped canvas ([lines 82-87](../../src/projects/projectsStore.ts#L82)). This is a case of one slice reading another slice's database without going through its store.
- `deleteProject` ([lines 130-157](../../src/projects/projectsStore.ts#L130)) cascades: deletes this project's canvases through the `StorageAdapter` ([lines 134-141](../../src/projects/projectsStore.ts#L134)) and this project's documents by again opening `broll-docs` directly ([lines 143-149](../../src/projects/projectsStore.ts#L143)). It does **not** touch the library, prompts or gallery — those are global.
- `closeProject` ([line 121](../../src/projects/projectsStore.ts#L121)) just sets `activeId: null`; everything else (autosave, the gate) follows from subscribers.

### 5.5 `src/state/controller.ts` — the only place that changes "which canvas" (cross-tab parts)

Chapter 04 covers the controller fully. The parts that connect tabs:

| Export | Cross-tab role | Called from |
|---|---|---|
| `saveNow` ([39](../../src/state/controller.ts#L39)) | flush the canvas to storage; stamps `projectId` ([47](../../src/state/controller.ts#L47)); refreshes the tab strip names ([58-62](../../src/state/controller.ts#L58)) | `canvasBuilder` ([244](../../src/docs/canvasBuilder.ts#L244)), `TabsBar`, `leaveProject` |
| `initApp` ([101](../../src/state/controller.ts#L101)) | boot: projects only, then `setReady` | `BrollCanvasApp` |
| `enterProject` ([108](../../src/state/controller.ts#L108)) | pick a canvas, guard docs selection ([125-126](../../src/state/controller.ts#L125)), `setView("canvas")` ([127](../../src/state/controller.ts#L127)), prune library canvas roots ([129-131](../../src/state/controller.ts#L129)) | `ProjectGate` |
| `refreshTabs` ([136](../../src/state/controller.ts#L136)) | re-read canvas metas into `appStore.canvases` after someone created canvases "behind the UI's back" | `canvasBuilder` ([289](../../src/docs/canvasBuilder.ts#L289)) |
| `leaveProject` ([141](../../src/state/controller.ts#L141)) | save, then close the project | `TopBar` |
| `switchToCanvas` ([161](../../src/state/controller.ts#L161)) | save current, load another | `TabsBar`, `LinesNav`, `jumpToCanvas`, `cycleCanvas` |
| `deleteActiveCanvas` ([195](../../src/state/controller.ts#L195)) | also retargets/purges library canvas roots ([201-217](../../src/state/controller.ts#L208)) | `TabsBar` |
| `enqueueProbe` ([271](../../src/state/controller.ts#L271)) | the one media probe queue, reused by generation features for reference uploads | `genFeature` |

**Its imports show the coupling:** the "core" file statically imports `useProjects` ([line 25](../../src/state/controller.ts#L25)) and `useDocs` ([line 26](../../src/state/controller.ts#L26)), and dynamically imports `useLibrary` twice ([lines 130, 201](../../src/state/controller.ts#L130)). So the core knows about three slices. The folder-level arrows `state → projects`, `state → docs` exist because of this file.

### 5.6 `src/library/canvasBridge.ts` — Canvas → Library ("Send to Library")

**Purpose (from its own header, [lines 1-7](../../src/library/canvasBridge.ts#L1)):** *"Canvas → Library bridge. Right-click a video on the canvas → 'Send to Library' lands it here"*. Note the direction: the brief for this chapter guessed "Library→Canvas: drop a library clip onto the canvas" — the code is the other way round. Library→Canvas is done by `ToolsRail.addItemToCanvas` (§5.12), not by this file.

| Export | What | Who uses it |
|---|---|---|
| `sendToLibrary(nodeId)` ([line 17](../../src/library/canvasBridge.ts#L17)) | fingerprint + `ingestExternal` a ready video node under a `Canvas · <name>` root | [FlowCanvas.tsx:361](../../src/canvas/FlowCanvas.tsx#L361) |

**Logic:** three branches — generated video (bytes from the blob store, [25-45](../../src/library/canvasBridge.ts#L25)), uploaded file on Tauri (`stat` + `fingerprintPath`, [50-67](../../src/library/canvasBridge.ts#L50)), uploaded file in browser/session mode (fetch the blob URL, [68-86](../../src/library/canvasBridge.ts#L68)). Identical bytes dedupe because the library's id is content-based (chapter 11). Errors become a toast ([93](../../src/library/canvasBridge.ts#L93)).

**Gotcha:** it imports `canvasStore` and `useApp` from `state/` — so `library/` reaches into the core, but never into `canvas/` (it uses no React Flow code). Only ready videos are accepted ([27, 48](../../src/library/canvasBridge.ts#L27)); images are ignored silently (`return`, [88](../../src/library/canvasBridge.ts#L88)). Images go to the library by double-click (`openMediaEditor`) instead.

### 5.7 `src/prompts/canvasOut.ts` — Prompts → Canvas

| Export | What | Who uses it |
|---|---|---|
| `sendPromptImageToCanvas(img, promptTitle)` ([line 12](../../src/prompts/canvasOut.ts#L12)) | add a blob-backed image card at the viewport centre, select it, flip to the canvas | [PromptsView.tsx:184](../../src/prompts/PromptsView.tsx#L184) |

Traced in §4.4. The exact node: `id: newId("asset")`, `type: "asset"`, `position: {center.x-88, center.y-155}`, `selected: true`, `data: { path: "", blobKey, posterKey: blobKey, name: promptTitle, kind: "image", status: "ready", width, height, origin: "uploaded" }` ([lines 21-37](../../src/prompts/canvasOut.ts#L21)). Undoable (default `mutate`). It imports `getRf` from `canvas/rfInstance` — the only static arrow `prompts → canvas`.

### 5.8 `src/prompts/PromptPicker.tsx` — Prompts → Generator or Docs

| Export | What | Who uses it |
|---|---|---|
| `PromptPicker` ([line 60](../../src/prompts/PromptPicker.tsx#L60)) | the overlay; renders `null` unless `appStore.promptPicker` is set | [BrollCanvasApp.tsx:89](../../src/BrollCanvasApp.tsx#L89) and [DocsView.tsx:894](../../src/docs/DocsView.tsx#L894) |

Traced in §4.5. Internals: `Cover` shows an image through `usePosterUrl(blobKey)` ([lines 17-20](../../src/prompts/PromptPicker.tsx#L17)); `Row` lists versions ([lines 22-58](../../src/prompts/PromptPicker.tsx#L22)); `pick` routes to docs or canvas ([lines 91-102](../../src/prompts/PromptPicker.tsx#L91)).

**Gotcha — double mount:** `BrollCanvasApp` always mounts one `PromptPicker`, and `DocsView` mounts a second one. Both read the same `promptPicker` field, so while you are on the Documents tab **two** pickers render the same overlay at once. I could not find any code that hides one of them; the visible result is simply two identical stacked overlays (the second covers the first). It works, but it is an accident, not a design.

**Gotcha — no undo:** applying a prompt to a generator uses `updateNodeData` ([line 98](../../src/prompts/PromptPicker.tsx#L98)), which by design does not snapshot ([canvasStore.ts:84-84](../../src/state/canvasStore.ts#L84)). Ctrl+Z will not bring the old prompt back.

### 5.9 `src/docs/canvasBuilder.ts` — Documents → Canvas (and reads Library)

| Export | What | Who uses it |
|---|---|---|
| `docVideoModel(m)` ([29](../../src/docs/canvasBuilder.ts#L29)) | `"omni"` → `"omni-flash"`, else `"veo-3-1"` | `ugcSpecs` |
| `UgcSpec` ([33](../../src/docs/canvasBuilder.ts#L33)), `ugcSpecs(doc)` ([43](../../src/docs/canvasBuilder.ts#L43)) | one spec per line: `lineId`, label `H1-L2`, prompt built by `linePrompt`, duration, model | `buildDocCanvases` |
| `BrollSpec` ([64](../../src/docs/canvasBuilder.ts#L64)), `brollSpecs(doc, items, roots)` ([76](../../src/docs/canvasBuilder.ts#L76)) | one spec per b-roll mark: a `clip` (from the **library item** — path, `mediaBlobKey`, `posterKey`, dims) or a `gen` (image generator seeded with the mark text) | `buildDocCanvases` |
| `buildDocCanvases(doc)` ([269](../../src/docs/canvasBuilder.ts#L269)) | upsert both canvases, `refreshTabs`, log | [DocsView.tsx:821](../../src/docs/DocsView.tsx#L821) (dynamic import) |

**Internal logic:** `reconcileUgc` ([115](../../src/docs/canvasBuilder.ts#L115)) and `reconcileBroll` ([154](../../src/docs/canvasBuilder.ts#L154)) match existing nodes by their **stamp** (`data.lineId` / `data.markId`), update only what changed (so untouched lines stay "byte-identical", [line 135](../../src/docs/canvasBuilder.ts#L135)), add nodes for new lines at formula positions `x: 90, y: 90 + i*360` (UGC) / `90 + i*380` (B-Rolls) nudged by `freeSpot` ([104-111](../../src/docs/canvasBuilder.ts#L104)), and remove nodes whose line is gone. `upsertCanvas` ([229](../../src/docs/canvasBuilder.ts#L229)) decides between "edit the live store" and "write the file" (§4.2).

**This file is the clearest example of the "write on another team's board" style:** it imports `getStorage` (storage), `canvasStore` (state), `refreshTabs`/`saveNow` (controller), `useLibrary` (library), `log` (terminal) — five folders from one docs file ([lines 17-25](../../src/docs/canvasBuilder.ts#L17)).

### 5.10 `src/canvas/LinesNav.tsx` — Documents data drawn on the canvas

| Export | What | Who uses it |
|---|---|---|
| `LinesNav` ([44](../../src/canvas/LinesNav.tsx#L44)) | right-docked (per the header comment; it is rendered left of the stage in `BrollCanvasApp`) resizable list of lines / b-rolls / "Other" | [BrollCanvasApp.tsx:72](../../src/BrollCanvasApp.tsx#L72) when `linesOpen` |

**What it reads:** `useProjects.activeId` ([45](../../src/canvas/LinesNav.tsx#L45)); the project's document from `useDocs` ([50-53](../../src/canvas/LinesNav.tsx#L50)); live canvas nodes from `useCanvas` to compute per-stamp "done/liked" flags ([65-91](../../src/canvas/LinesNav.tsx#L65)) and the "Other" list ([94-112](../../src/canvas/LinesNav.tsx#L94)). Both canvas selectors return a **joined string** (separator `␞`) rather than an object — a trick so zustand's equality check sees "same string → no re-render" (comment *"primitive selector"*, [line 64](../../src/canvas/LinesNav.tsx#L64)).
**What it writes:** `appStore.pendingFocus` ([40](../../src/canvas/LinesNav.tsx#L40)); canvas selection via `mutate(..., {snapshot:false})` ([22-25](../../src/canvas/LinesNav.tsx#L22)); `localStorage` `bcv:linesnav:<projectId>` for its width (default 264, [57-61, 146](../../src/canvas/LinesNav.tsx#L57)).
**Who it calls:** `switchToCanvas` (controller), `getStorage().listCanvases()` directly ([37](../../src/canvas/LinesNav.tsx#L37)), `getRf().fitView`.

**Gotcha:** the header comment says "right-docked" but `BrollCanvasApp` renders it before `.canvas-stage`, i.e. on the left, next to `LeftRail` (whose comment calls it "the Lines navigator", [LeftRail.tsx:1-2](../../src/canvas/LeftRail.tsx#L1)). Trust the JSX.

### 5.11 `src/canvas/GalleryDock.tsx` — the old canvas image dock (removed in Phase 0)

*Removed in Phase 0 (unmounted leftover). See the Migration log in chapter 17 ([17-kernel-and-plugins.md](17-kernel-and-plugins.md)).* (Nothing imported it; its `galleryDockOpen` flag left `appStore` with it. The embedded Library panel of §5.12 is the layout that replaced it.)

### 5.12 `src/canvas/ToolsRail.tsx` — the rail, the embedded Library, and Library → Canvas

| Export | What | Who uses it |
|---|---|---|
| `ToolsRail({ host })` ([18](../../src/canvas/ToolsRail.tsx#L18)) | two buttons: Library (toggles `libOpen[host]`) and Terminal (toggles `useTerminal.open`, shows `unseenErrors` badge) | [BrollCanvasApp.tsx:83](../../src/BrollCanvasApp.tsx#L83) (`host="canvas"`), [DocsView.tsx:917](../../src/docs/DocsView.tsx#L917) (`host="docs"`) |
| `CanvasLibPanel` ([46](../../src/canvas/ToolsRail.tsx#L46)) | the resizable aside holding `<LibraryView embed={{mode:"canvas", …}}/>` | [BrollCanvasApp.tsx:81](../../src/BrollCanvasApp.tsx#L81) |

**The `host` parameter** means: "which screen is this rail sitting in?" It picks which flag in `libOpen` the Library button toggles ([85, 93](../../src/canvas/ToolsRail.tsx#L19)) and which tooltip to show ([26](../../src/canvas/ToolsRail.tsx#L26)). The docs host does **not** get a `CanvasLibPanel`; `DocsView` renders its own `<LibraryView embed={{mode:"docs", onPick}}/>` ([DocsView.tsx:902-916](../../src/docs/DocsView.tsx#L902)) reading `libOpen.docs` ([879](../../src/docs/DocsView.tsx#L879)).

**Internals:** `specOf(item)` ([22-38](../../src/library/canvasIn.ts#L17)) resolves a library item to a `FrameSpec` (absolute path from the first root that still exists); `addItemToCanvas` ([40-80](../../src/library/canvasIn.ts#L36)) is the real Library → Canvas bridge (§4.6). The right-click extras ([142-151](../../src/canvas/ToolsRail.tsx#L76)) wire library images into the selected video generators through `assignFrameFromSpec` from [canvas/frameAssign.ts](../../src/canvas/frameAssign.ts) — the helpers that used to live inside the unmounted `LeftPanel.tsx` and were moved out in Phase 0 when that component was deleted.

**Width persistence:** the panel reuses `appStore.inspectorW` under the fake "project id" `"canvaslib"` ([114-117, 131](../../src/canvas/ToolsRail.tsx#L48)); the Terminal panel does the same under `"terminal"` ([TerminalPanel.tsx:123](../../src/terminal/TerminalPanel.tsx#L123)). So the `inspectorW` map holds both real project ids and these two magic strings.

### 5.13 `src/canvas/openMediaEditor.ts` — Canvas → Library editor

| Export | What | Who uses it |
|---|---|---|
| `openMediaEditor(node)` ([28](../../src/canvas/openMediaEditor.ts#L28)) | open THE library editor for any ready media node, librarifying it first if needed | [FlowCanvas.tsx:307](../../src/canvas/FlowCanvas.tsx#L307) (node double-click, dynamic import) |

Traced in §4.7. Internal `hashIdentity` ([17-26](../../src/canvas/openMediaEditor.ts#L17)) makes a cheap 16-hex id from the node's `blobKey ?? path ?? id`, prefixed `c` ([55](../../src/canvas/openMediaEditor.ts#L55)), so the same node never creates two library items. It touches four stores/folders: `canvasStore`, `useLibrary`, `useProjects`, `getStorage`, `primePosterUrl`.

**Gotcha:** renaming a node later (F2) also renames its library twin: [RenameBar.tsx:23](../../src/canvas/RenameBar.tsx#L23) dynamically imports the library store and calls `updateItem(libId, { name })` when the node has `libraryItemId`. Two-way consistency is done by hand, one case at a time.

### 5.14 `src/library/LibraryView.tsx` — `LibraryEmbed`, `LibraryEditor`, and the three mounting places

Chapter 11 covers the whole file (1,394 lines). The cross-tab surface:

| Export | Lines | What | Who uses it |
|---|---|---|---|
| `LibraryEmbed` (interface) | [84-89](../../src/library/LibraryView.tsx#L85) | `{ mode: "docs"|"canvas"; onPick?; onDouble?; menuExtras? }` | `ToolsRail`, `DocsView` |
| `LibraryEmbedCtx` | [91](../../src/library/LibraryView.tsx#L91) | React context carrying the embed | `Sidebar`, `Card` |
| `takeScreenshot(item, video)` | [505](../../src/library/LibraryView.tsx#L505) | grab a frame, `ingestExternal` it as an image item, and place it next to the source node on the open canvas | the editor's keyboard; `Fullscreen.tsx` ([44-48](../../src/media/Fullscreen.tsx#L44), dynamic import) |
| `LibraryEditor` | [866-868](../../src/library/LibraryView.tsx#L823) | `<Editor/>` wrapper so the canvas can mount the clip editor on its own | [BrollCanvasApp.tsx:76](../../src/BrollCanvasApp.tsx#L76) |
| `LibraryView({ embed })` | [1289](../../src/library/LibraryView.tsx#L1289) | the screen | tab ([BrollCanvasApp.tsx:85](../../src/BrollCanvasApp.tsx#L85)), canvas embed ([ToolsRail.tsx:72](../../src/canvas/ToolsRail.tsx#L72)), docs embed ([DocsView.tsx:904](../../src/docs/DocsView.tsx#L904)) |

**Embed behaviour:** `Sidebar` hides the offline chip, rescan and remove buttons when embedded ([121, 153, 158](../../src/library/LibraryView.tsx#L122)); it also hides canvas roots of *other* projects ([139-140](../../src/library/LibraryView.tsx#L140)) using `useProjects.activeId` ([100](../../src/library/LibraryView.tsx#L100)). `Editor` is rendered inside `LibraryView` only for the tab and the docs embed ([1347](../../src/library/LibraryView.tsx#L1347)); the canvas embed relies on the separately mounted `LibraryEditor`.

**Its cross-store moves:** `takeScreenshot` dynamically imports `canvasStore` ([629](../../src/library/LibraryView.tsx#L629)) to find the node with this `libraryItemId` ([653](../../src/library/LibraryView.tsx#L653)) and place the screenshot beside it. The editor's Fullscreen buttons write `appStore.fullscreen` ([1107, 1231](../../src/library/LibraryView.tsx#L1064)).

**Gotcha — two Editors:** on the Library tab or Documents tab, the screen's own `<Editor/>` AND the hidden `LibraryEditor` in `.canvas-wrap` are both mounted and both read `editingId`. The hidden one sits under `display:none` so you do not see it, but it is a second live React subtree. I could not confirm from the code whether the hidden copy creates a second `<video>` element; if it does, it would also load the clip.

### 5.15 `src/terminal/terminalStore.ts` — the logbook everyone writes in

| Export | Lines | What | Who uses it |
|---|---|---|---|
| `TermLevel`, `TermEntry`, `TermFilter` | [14-26](../../src/terminal/terminalStore.ts#L14) | types | panel/drawer |
| `useTerminal` | [67](../../src/terminal/terminalStore.ts#L67) | `open`, `entries`, `filter`, `unseenErrors`; `toggle`, `setOpen`, `clear`, `setFilter`, `push` | `TerminalPanel`, `ToolsRail` |
| `log(tag, text)` | [96](../../src/terminal/terminalStore.ts#L96) | legacy → `info` | 12 files |
| `term.debug/info/warn/error` | [101-106](../../src/terminal/terminalStore.ts#L101) | the level API | `engine`, `jobQueue`, `flowClient`, `genFeature` |
| `formatEntry(e)` | [109](../../src/terminal/terminalStore.ts#L109) | one line for the copy button | panel |

**Who narrates how much** (count of `log(`/`term.*(` calls per file, from grep): `docsStore` 13 · `flowClient` 11 · `libraryStore` 8 · `FlowCanvas` 7 · `projectsStore` 4 · `jobQueue` 4 · `engine` 3 · `frameAssign` 2 · `genFeature` 2 · `galleryStore` 2 · `clipboard` 2 · `LibraryView` 1 · `canvasBuilder` 1 · `DocsView` 1 (re-counted after Phase 0). Fifteen files import the store. The comment at [line 9](../../src/terminal/terminalStore.ts#L9) says "9 modules" — it is out of date.

**Persistence:** only the open/closed flag, in `localStorage` `bcv:terminal-open` ([50-65](../../src/terminal/terminalStore.ts#L50)); entries are in-memory and vanish on reload. Default is **open** ([48-57](../../src/terminal/terminalStore.ts#L48)).

**The panel reads other tabs too:** `TerminalPanel` imports the engine toggle ([TerminalPanel.tsx:19](../../src/terminal/TerminalPanel.tsx#L19)) and `useDocs` + `documentJson` ([21-22](../../src/terminal/TerminalPanel.tsx#L21)) for its "Doc JSON" button ([148-153](../../src/terminal/TerminalPanel.tsx#L148)). That is why the folder map has `terminal → docs` and `terminal → gen` arrows. (`TerminalDrawer.tsx`, an older bottom-drawer version with the same imports, was never mounted and was removed in Phase 0.)

### 5.16 `src/state/canvasStore.ts` — `onEdgeCreated`, the one pub/sub

Chapter 04 explains the store. The cross-module piece:

| Export | Lines | What | Who uses it |
|---|---|---|---|
| `onEdgeCreated(fn)` | [35-37](../../src/state/canvasStore.ts#L36) | add a listener to a module-level array | [genFeature.ts:789](../../src/gen/genFeature.ts#L789) — the only listener since `imageGenFeature.ts` was removed in Phase 0 |
| (internal) `notifyEdgeCreated` | [38-40](../../src/state/canvasStore.ts#L39) | `queueMicrotask` → call every listener | `onConnect` ([159](../../src/state/canvasStore.ts#L159)) |

The comment at [lines 29-32](../../src/state/canvasStore.ts#L30) gives the reason: *"Feature modules can subscribe to 'a user just drew a connection' without the store importing them (avoids an import cycle)."* `genFeature.ts` imports `canvasStore` ([genFeature.ts:20](../../src/gen/genFeature.ts#L20)); if `canvasStore` imported `genFeature` back, that would be a cycle. So the store exposes a hook and stays ignorant of who listens. This is the **only** publish/subscribe list in `src/` — every other communication is a direct store read/write. There is also no `dispatchEvent`/`CustomEvent` anywhere (grepped).

Also relevant: `mutate` ([152-157](../../src/state/canvasStore.ts#L163)) vs `updateNodeData` ([158-162](../../src/state/canvasStore.ts#L169)) — the bridges pick one or the other, which decides whether a cross-tab action is undoable (table in §6).

### 5.17 `src/docs/docsStore.ts` — project scoping and `selectedId`

Chapter 12 covers every action. The cross-tab facts:

- Own database `broll-docs` with two tables `docs` and `settings` ([43-49](../../src/docs/docsStore.ts#L43)). The `settings` table holds the **extras** word lists edited on the Settings tab ([735-738](../../src/docs/docsStore.ts#L735)); they are global (no `projectId`).
- `init` ([208-224](../../src/docs/docsStore.ts#L208)) stamps legacy documents with `oldestProjectId(useProjects…)` ([213](../../src/docs/docsStore.ts#L213)) — the docs slice reads the projects store.
- **One document per project:** `uploadDocument` replaces an existing doc of the same project, keeping its id and master prompts ([258-263](../../src/docs/docsStore.ts#L258)); `createBlankDocument` refuses if the project already has one ([617-618](../../src/docs/docsStore.ts#L617)).
- `selectedId` ([75](../../src/docs/docsStore.ts#L75)) is what the Documents tab shows and what the Terminal's "Doc JSON" prints. It is guarded by the controller on project entry ([controller.ts:125-126](../../src/state/controller.ts#L125)) and auto-set by `DocsView` on mount ([DocsView.tsx:880-883](../../src/docs/DocsView.tsx#L880)). `assignClip` uses `selectedId` to find the document ([590, 594](../../src/docs/docsStore.ts#L590)) — so the Library→Docs hand-off only works for the selected document.
- It writes into `useApp` (toasts, [247, 286, 414, 452…](../../src/docs/docsStore.ts#L247)) and into the Terminal (13 `log` calls); it never touches the canvas store — the canvas side of Documents is entirely in `canvasBuilder.ts` and `LinesNav.tsx`.
- `aiStructure` ([299-360](../../src/docs/docsStore.ts#L299)) reaches outside the page: `invoke("env_var")` to Rust for `OPENROUTER_API_KEY` ([306](../../src/docs/docsStore.ts#L306)) and `fetch` to OpenRouter ([318](../../src/docs/docsStore.ts#L318)).

### 5.18 `src/media/posterUrls.ts` + `src/storage/storage.ts` — the shared bytes bucket

**`storage.ts`:** `StorageAdapter` ([15-26](../../src/storage/storage.ts#L15)) — six canvas/index methods plus `getPoster/setPoster/deletePoster`. The IndexedDB implementation opens `broll-canvas` with tables `canvases`, `meta`, `posters` ([37-46](../../src/storage/storage.ts#L37)). `getStorage()` ([107](../../src/storage/storage.ts#L107)) lazily creates the default adapter; `setStorage()` ([103](../../src/storage/storage.ts#L103)) lets a host (tests, an alternate backend) swap it.

**`posterUrls.ts`:** a module-level `Map` key → object URL ([9](../../src/media/posterUrls.ts#L9)); `getPosterUrl` (async, de-duplicates in-flight reads, [19-33](../../src/media/posterUrls.ts#L19)); `peekPosterUrl` (sync, [36](../../src/media/posterUrls.ts#L36)); `primePosterUrl` (register bytes you already have, [41](../../src/media/posterUrls.ts#L41)); `usePosterUrl` hook ([48](../../src/media/posterUrls.ts#L48)).

**Why this is a cross-tab channel:** the `posters` table is a generic blob store (the comment in [libraryStorage.ts:3-5](../../src/library/libraryStorage.ts#L3) says so: *"Poster blobs reuse the canvas posters store via getStorage() with 'libposter:' keys (it's a generic blob store)"*). Every slice writes bytes under its own prefix and every slice's `<img>`/`<video>` reads through the same `usePosterUrl` cache. A prompt image dropped on the canvas, a generated take sent to the library, a library clip shown in a docs b-roll card — none of them copy bytes; they **share keys**. Full prefix table in §6.

**Who calls `getStorage()`:** 11 modules (`controller`, `canvasBuilder`, `LinesNav`, `openMediaEditor`, `canvasBridge`, `exporter`, `libraryStore`, `posterUrls`, `projectsStore`, `promptsStore`, `genFeature`). The original rule "components never touch storage directly — only `state/controller.ts` does" was true once and is **no longer true**.

### 5.19 Other files that matter for the map (brief)

- [`src/canvas/frameAssign.ts`](../../src/canvas/frameAssign.ts): `assignFrame` ([16](../../src/canvas/frameAssign.ts#L16)), `FrameSpec` ([61](../../src/canvas/frameAssign.ts#L61)), `assignFrameFromSpec` ([73](../../src/canvas/frameAssign.ts#L73)) — used by `FlowCanvas`, `ToolsRail`, `spawnGens` (type only) and `tests/batchOps.test.ts`. Until Phase 0 these lived inside the unmounted `panels/LeftPanel.tsx`; moving them out is why the `panels` folder (and its arrows on the map) is gone.
- [`src/canvas/FlowCanvas.tsx`](../../src/canvas/FlowCanvas.tsx): besides React Flow, it is a bridge hub: "Send to Library" ([329](../../src/canvas/FlowCanvas.tsx#L329)), double-click → `openMediaEditor` ([307](../../src/canvas/FlowCanvas.tsx#L307)), OS drop → `ingestFiles` ([392-398](../../src/canvas/FlowCanvas.tsx#L376)), `pendingFocus` consumer ([261-274](../../src/canvas/FlowCanvas.tsx#L249)), and the "Append to prompts…" modal driven by `appStore.promptAppend` ([180-226](../../src/canvas/FlowCanvas.tsx#L173)). (The "Make available globally" item that published images to the gallery store was removed in Phase 0.)
- [`src/shortcuts/useShortcuts.ts`](../../src/shortcuts/useShortcuts.ts): the one `window` keydown listener ([93-95](../../src/shortcuts/useShortcuts.ts#L113)). Cross-tab rules: Esc closes the library editor first, then the embedded library of the current host ([24-41](../../src/shortcuts/useShortcuts.ts#L39)); all canvas shortcuts are skipped unless `view === "canvas"` ([64](../../src/shortcuts/useShortcuts.ts#L64)). It imports `useLibrary` — `shortcuts → library`.
- [`src/shortcuts/keymap.ts`](../../src/shortcuts/keymap.ts): canvas-tab shortcuts `Ctrl+T`, `Ctrl+Tab`, `Ctrl+Shift+Tab`, `Ctrl+1…9` call the controller ([153-180, 204-209](../../src/shortcuts/keymap.ts#L180)). It also hosts a 9th store, `useKeymap` ([281](../../src/shortcuts/keymap.ts#L281)), persisted to `localStorage` `bcv:keys` and edited on the Settings tab ([SettingsView.tsx:5](../../src/docs/SettingsView.tsx#L5)).
- [`src/gallery/galleryStore.ts`](../../src/gallery/galleryStore.ts): own database `broll-gallery` ([44-49](../../src/gallery/galleryStore.ts#L44)); `publish` ([187-215](../../src/gallery/galleryStore.ts#L187)) is **deprecated** — its last caller, the "Make available globally" menu item, was removed in Phase 0, and `GalleryView`/`GalleryDock` (the only readers) were deleted. `libraryStore.migrateGalleryData` ([241-300](../../src/library/libraryStore.ts#L241)) copied the gallery's published images into the Library **once** (flag `bcv:galleryMigrated`). The file survives because `tests/batchOps.test.ts` imports its pure helper `canvasImages`.
- [`src/docs/SettingsView.tsx`](../../src/docs/SettingsView.tsx): edits `useDocs.extras` ([7-15](../../src/docs/SettingsView.tsx#L7)), `useKeymap`, and offers "Factory reset" which removes every `bcv:*` key and deletes five databases ([72-80](../../src/docs/SettingsView.tsx#L72)) — `broll-prompts` is **not** in that list ([74](../../src/docs/SettingsView.tsx#L74)); the prompt *images* live in `broll-canvas/posters` (which is deleted), so after a reset prompts keep their text but lose their pictures. Library hygiene buttons dynamically import the library store ([98-104](../../src/docs/SettingsView.tsx#L98)).
- [`src/main.tsx`](../../src/main.tsx) installs two `window` listeners for uncaught errors ([12-13](../../src/main.tsx#L12)); [`src/canvas/mouseTracker.ts`](../../src/canvas/mouseTracker.ts) installs one `pointermove` listener at import time ([3-6](../../src/canvas/mouseTracker.ts#L3)) so paste knows where the mouse is.

---

## 6. How this part talks to the rest of the app

### 6.1 The stores: who owns, who reads, who writes

(From `grep` of `useX(`/`X.getState()` across `src/`; "outside" = files not in the owner folder. Re-counted after Phase 0, which deleted every unmounted file this table used to mark with †.)

| Store | Owner file | Outside readers | Outside writers | Persisted where |
|---|---|---|---|---|
| `useApp` | [state/appStore.ts](../../src/state/appStore.ts) | 39 files — practically everything | `TopBar` (view), `controller` (view, canvases, queue), `canvasOut` (view), gen nodes + `DocsView` (promptPicker), `LinesNav` + `FlowCanvas` (pendingFocus), `ToolsRail`/`VideoGenNode`/`useShortcuts` (libOpen), `LibraryView` + the media cards (fullscreen), every slice (toast, ctxMenu) | only `inspectorW` → `localStorage bcv:inspectorW` |
| `canvasStore` / `useCanvas` | [state/canvasStore.ts](../../src/state/canvasStore.ts) | `LinesNav`, `canvasBridge`, `LibraryView` (dyn), `StatusBar`, `EmptyHint`, nodes, edges | `genFeature` (36 refs), `controller` (13), `FlowCanvas` (36), `canvasOut`, `PromptPicker`, `canvasBuilder`, `ToolsRail`, `frameAssign`, `openMediaEditor`, `clipboard`, `keymap`, `spawnGens`, `RenameBar`, nodes | `broll-canvas/canvases` via the controller's autosave |
| `useProjects` | [projects/projectsStore.ts](../../src/projects/projectsStore.ts) | `BrollCanvasApp`, `TopBar`, `controller`, `LinesNav`, `DocsView`, `docsStore`, `LibraryView`, `libraryStore` (dyn), `openMediaEditor`, `ToolsRail` | `ProjectGate` (create/open/delete), `controller.leaveProject` (close) | `broll-projects/projects` |
| `useLibrary` | [library/libraryStore.ts](../../src/library/libraryStore.ts) | `canvasBuilder` (items, roots), `DocsView` (items, roots), `ToolsRail` (roots) | `ToolsRail`/`DocsView` via embed callbacks, `openMediaEditor` (ingestExternal, updateItem, openEditor), `canvasBridge` (same folder), `controller` (prune/retarget/purge, dyn), `RenameBar` (updateItem, dyn), `SettingsView` (hygiene, dyn), `useShortcuts` (openEditor(null)), `Fullscreen` (takeScreenshot, dyn) | `broll-library/{items,roots}` + blobs `libmedia:`/`libposter:` + on-disk sidecar manifests |
| `useDocs` | [docs/docsStore.ts](../../src/docs/docsStore.ts) | `LinesNav`, `controller` (selectedId guard), `TerminalPanel` (Doc JSON) | `PromptPicker` (patchMasterPrompt, dyn), `controller` (select(null)), `LinesNav` (init) | `broll-docs/{docs,settings}` |
| `usePrompts` | [prompts/promptsStore.ts](../../src/prompts/promptsStore.ts) | **none outside `prompts/`** | none | `broll-prompts/prompts` + blobs `promptimg:` |
| `useGallery` | [gallery/galleryStore.ts](../../src/gallery/galleryStore.ts) | **none** since Phase 0 (a test imports the pure `canvasImages`) | **none** since Phase 0 (`publish` is deprecated; the menu item that called it is gone) | `broll-gallery/{items,roots}` |
| `useTerminal` | [terminal/terminalStore.ts](../../src/terminal/terminalStore.ts) | `ToolsRail` (open, unseenErrors) | everyone via `log`/`term.*`; `ToolsRail` (toggle) | `localStorage bcv:terminal-open` (open flag only) |
| `useKeymap` | [shortcuts/keymap.ts](../../src/shortcuts/keymap.ts) | `LibraryView`, `Fullscreen`, `useShortcuts` (via `matchesKey`) | `SettingsView` | `localStorage bcv:keys` |

**One sentence to remember:** `useApp` and `canvasStore` are the two boards everyone writes on; `usePrompts` is the only board nobody else touches (and `useGallery` is a board nobody touches at all any more).

### 6.2 The explicit bridges (this part → other part: via what)

| From | To | Via | Undo? | Saved? |
|---|---|---|---|---|
| TopBar | every view | `appStore.setView` | – | no (resets to canvas on reload) |
| Prompts tab | Canvas | `canvasOut.sendPromptImageToCanvas` → `canvasStore.mutate` + `setView("canvas")` | yes | autosave |
| Prompts picker | a generator node | `PromptPicker.pick` → `canvasStore.updateNodeData` | **no** | autosave |
| Prompts picker | a document's master prompt | dynamic `import("../docs/docsStore")` → `patchMasterPrompt` | n/a | `broll-docs` |
| Generator 📖 / Docs master prompt | Prompts picker | `appStore.openPromptPicker({genId}|{mp})` | – | – |
| Documents tab | Canvas (files + tab strip) | `canvasBuilder.buildDocCanvases` → storage writes or live `mutate` → `controller.refreshTabs` | only live branch | yes, directly |
| Documents tab | Library | `LibraryView embed mode:"docs"` → `onPick` → `docsStore.assignClip`; `canvasBuilder.brollSpecs` reads `useLibrary.items/roots` | n/a | `broll-docs` |
| Docs data | Canvas camera | `LinesNav.jumpToStamp` → `appStore.setPendingFocus` + `controller.switchToCanvas` → `FlowCanvas` effect | no (selection only) | – |
| Canvas | Library (catalog) | `canvasBridge.sendToLibrary` → `useLibrary.ingestExternal` (canvas root `canvas://id`) | n/a | `broll-library` + blobs |
| Canvas | Library editor | `openMediaEditor` → `ingestExternal` + `updateNodeData({libraryItemId})` + `openEditor` → `LibraryEditor` in `.canvas-stage` | no | both |
| Canvas rename | Library item name | `RenameBar` → dyn `useLibrary.updateItem` | – | `broll-library` |
| Library (embedded on canvas) | Canvas | `ToolsRail.addItemToCanvas` → `snapshot()` + `mutate(...,{snapshot:false})` (stamped `libraryItemId`) | yes | autosave |
| Library images | video generators | `assignFrameFromSpec` (from `canvas/frameAssign`) | yes | autosave |
| Library editor / fullscreen | Canvas | `takeScreenshot` → dyn `canvasStore` → places a node beside the source | no (`mutate` with snapshot? — it uses `ingestExternal` then a store write; see chapter 11) | both |
| Canvas context menu | Gallery | *(removed in Phase 0 — the "Make available globally" item is gone; `useGallery.publish` is deprecated)* | – | – |
| Canvas tab strip | Library canvas roots | `controller.deleteActiveCanvas` → `retargetCanvasRoot` / `purgeCanvasRoot`; `enterProject` → `pruneCanvasRoots` | – | `broll-library` |
| Everything | Terminal | `log` / `term.*` → `useTerminal.push` (Phase 3: entries carry `ctx` correlation ids and announce `terminal.entry`) | – | memory only |
| Everything | everything | **the event hub** (Phase 3): `eventHub.on("canvas.*" \| "*", cb)` — the catalog lives in chapter 17 and `docs/handbook/events.md`; `work.pendingChanged` → the `queuePending` adapter in `appStore.ts`; `command.failed` → the Terminal | – | memory only |
| Docs tab / Settings | Terminal | `TerminalPanel.printDocJson` reads `useDocs`; engine chip calls `setEngineMode` | – | `bcv:engine-mode` |
| Project chip / gate | everything | `leaveProject` → `closeProject` (unmounts the canvas tree); `enterProject` → view, docs guard, library prune | – | `broll-projects` |
| Esc key | Library editor / embedded library | `useShortcuts` → `useLibrary.openEditor(null)` / `appStore.setLibOpen` | – | – |

### 6.3 The indirect channels

**(a) The shared blob store — key prefixes.** All through `getStorage().setPoster(key, blob)`; all read back through `usePosterUrl` / `getPosterUrl`.

| Key shape | Written by | What it holds | Read by |
|---|---|---|---|
| `poster:h:<hash>` | [controller.ts:389](../../src/state/controller.ts#L389) via [probeCache.ts:55](../../src/kernel/media/probeCache.ts#L55) | the thumbnail of a dropped file, **content-keyed and shared** by every node of that file (Phase 5; hash of `path|size|mtime`) | `AssetNode`, `canvasBridge`, `openMediaEditor`, the probe cache |
| `poster:<nodeId>` | [controller.ts:389](../../src/state/controller.ts#L389) (browser-session files only since Phase 5) | thumbnail of a session-only upload | `AssetNode`, `displayable`, `canvasBridge`, `openMediaEditor` |
| `genimg:<nodeId>` | [genFeature.ts:230](../../src/gen/genFeature.ts#L230) | a generated image (the full bytes, also used as its poster) | `GenImageNode`, `PromptPicker`/prompts (if copied), `openMediaEditor` |
| `genvid:<nodeId>` + `poster:genvid:<nodeId>` | [genFeature.ts:299-302](../../src/gen/genFeature.ts#L299) | a generated video and its poster | `GenVideoNode`, `canvasBridge`, `openMediaEditor` |
| `libposter:<itemId>` | [libraryStore.ts:155](../../src/library/libraryStore.ts#L155), [496](../../src/library/libraryStore.ts#L496) (session-only sends; canvas-born items point at the canvas keys since Phase 5) | a library clip's poster | `LibraryView`, `DocsView` clip cards, `canvasBuilder` |
| `libmedia:<itemId>` | [libraryStore.ts:488](../../src/library/libraryStore.ts#L488) (session-only sends; canvas-born items reference `genvid:` since Phase 5) | a library item's own bytes (sent-from-canvas clips, screenshots) | `LibraryView` editor, `exporter`, `ToolsRail.addItemToCanvas` |
| `promptimg:<imgId>` | [promptsStore.ts:237](../../src/prompts/promptsStore.ts#L237) | a prompt's example image | `PromptsView`, `PromptPicker`, `canvasOut` (by reference) |

**(b) The seven IndexedDB databases** (the one list: [`src/kernel/services/databases.ts`](../../src/kernel/services/databases.ts) — a drift test fails when an `openDB("broll-…")` literal is missing from it).

| Database | Tables | Owner | Also opened directly by |
|---|---|---|---|
| `broll-canvas` | `canvases`, `meta`, `posters` | [storage.ts:37-46](../../src/storage/storage.ts#L37) | everyone through `getStorage()` |
| `broll-projects` | `projects` | [projectsStore.ts:16-18](../../src/projects/projectsStore.ts#L16) | – |
| `broll-docs` | `docs`, `settings` | [docsStore.ts:43-49](../../src/docs/docsStore.ts#L43) | `projectsStore` ([67](../../src/projects/projectsStore.ts#L67), [144](../../src/projects/projectsStore.ts#L144)) |
| `broll-library` | `items`, `roots` | [libraryStorage.ts:14-18](../../src/library/libraryStorage.ts#L14) | – |
| `broll-prompts` | `prompts` | [promptsStore.ts:22-26](../../src/prompts/promptsStore.ts#L22) | – |
| `broll-gallery` | `items`, `roots` | [galleryStore.ts:44-49](../../src/gallery/galleryStore.ts#L44) — written only by the deprecated `useGallery.publish` (no UI caller since Phase 0) | `libraryStore.migrateGalleryData` ([248](../../src/library/libraryStore.ts#L248)), which then deletes it |
| `broll-kernel` | `probeCache` (v1) · `settings`+`secrets` (v2) · `plugins` (v3) · `recipes` (v4) · `runHistory`+`actionHistory`+`runKeys` (v5, Phase 12) | [kernelDb.ts](../../src/kernel/services/kernelDb.ts) — VERSIONED (`KERNEL_DB_VERSION = 5`, idempotent upgrade) | – |

**(c) `localStorage` keys (all `bcv:`).**

| Key | Owner | Meaning |
|---|---|---|
| `bcv:inspectorW` | [appStore.ts:122, 151](../../src/state/appStore.ts#L122) | JSON map of panel widths: `"canvaslib"`, `"terminal"`, `"lib-editor"` (plus any `<projectId>` keys left behind by the inspector removed in Phase 0) |
| `bcv:linesnav:<projectId>` | [LinesNav.tsx:57](../../src/canvas/LinesNav.tsx#L57) | navigator width per project |
| `bcv:engine-mode` | [engine.ts:41, 59](../../src/gen/engine.ts#L41) | `"flow"` or `"placeholder"` |
| `bcv:terminal-open` | [terminalStore.ts:52, 61](../../src/terminal/terminalStore.ts#L52) | `"1"`/`"0"` |
| `bcv:galleryMigrated` | [libraryStore.ts:242-243](../../src/library/libraryStore.ts#L242) | one-time migration flag |
| `bcv:tiles:<surface>` | [SizeCtl.tsx:6](../../src/media/SizeCtl.tsx#L6) | tile size per grid |
| `bcv:keys` | [keymap.ts:276, 263](../../src/shortcuts/keymap.ts#L276) | shortcut overrides |

"Factory reset" clears them all through `deleteAllDatabases()` ([databases.ts:45](../../src/kernel/services/databases.ts#L45)): registered connections are closed first (`broll-canvas` self-closes on `blocking`), and a delete IndexedDB reports as **blocked** is shown to the user instead of being mistaken for success (Phase 5; the old hand-typed list missed `broll-prompts`).

**(d) Pub/sub.** Since Phase 3 the kernel event hub (`src/kernel/events/hub.ts`; handbook `events.md`) — `canvas.*`, `node.statusChanged`, `run.*`, `media.*`, `studio.poolChanged`… — plus the one legacy path `onEdgeCreated` (§5.16), which still runs before hub subscribers. No `CustomEvent`.

**(e) Dynamic `import()` — every value import in `src/`, and why.** I ran a small script over all imports in `src/` (static and dynamic) to check for cycles: **there are zero file-level import cycles**, and **none of the dynamic imports below would create a cycle if it were made static**. So, apart from `onEdgeCreated` (which really does avoid a cycle), the dynamic imports are about *not loading a slice until it is needed* and about keeping a file's import list from advertising a dependency — my reading; the code has no comments saying why.

| Where | Imports | Used for |
|---|---|---|
| [controller.ts:130](../../src/state/controller.ts#L130), [208](../../src/state/controller.ts#L208) | `library/libraryStore` | prune / retarget / purge canvas roots |
| [FlowCanvas.tsx:307](../../src/canvas/FlowCanvas.tsx#L307) | `./openMediaEditor` | node double-click |
| [RenameBar.tsx:23](../../src/canvas/RenameBar.tsx#L23) | `library/libraryStore` | rename the library twin |
| [DocsView.tsx:821](../../src/docs/DocsView.tsx#L821) | `./canvasBuilder` | Build canvases |
| [SettingsView.tsx:98-104](../../src/docs/SettingsView.tsx#L98) | `library/libraryStore` | purge offline / reset / seed |
| [PromptPicker.tsx:94](../../src/prompts/PromptPicker.tsx#L94) | `docs/docsStore` | master-prompt pick |
| [libraryStore.ts:247](../../src/library/libraryStore.ts#L247) | `idb` (npm) | gallery migration |
| [libraryStore.ts:477](../../src/library/libraryStore.ts#L477) | `projects/projectsStore` | stamp a canvas root with the project |
| [LibraryView.tsx:629](../../src/library/LibraryView.tsx#L629) | `state/canvasStore` | place a screenshot next to its node |
| [Fullscreen.tsx:46](../../src/media/Fullscreen.tsx#L46) | `library/LibraryView` + `library/libraryStore` | screenshot key in fullscreen |

**(f) `window` / `document` listeners** (grep `addEventListener`): errors ([main.tsx:12-13](../../src/main.tsx#L12)); `pointermove` for paste position ([mouseTracker.ts:3](../../src/canvas/mouseTracker.ts#L3)); `keydown/keyup/blur` shortcuts ([useShortcuts.ts:113-95](../../src/shortcuts/useShortcuts.ts#L113)); capture-phase `pointerdown` to close popups or remember selection ([FlowCanvas.tsx:270](../../src/canvas/FlowCanvas.tsx#L270), [ImageGenNode.tsx:64](../../src/canvas/nodes/ImageGenNode.tsx#L64), [VideoGenNode.tsx:92](../../src/canvas/nodes/VideoGenNode.tsx#L92), [DocsView.tsx:308](../../src/docs/DocsView.tsx#L308), [AutoInput.tsx:61](../../src/library/AutoInput.tsx#L61)); editor/fullscreen keyboards ([LibraryView.tsx:968, 1367](../../src/library/LibraryView.tsx#L968), [Fullscreen.tsx:60](../../src/media/Fullscreen.tsx#L60)); browser-mode `dragover/drop` ([platform.ts:115-116](../../src/platform/platform.ts#L115)); `resize` for the library grid ([LibraryView.tsx:693](../../src/library/LibraryView.tsx#L693)). (The listeners in the unmounted `NodeEditor`, `MediaPreview`, `RightPanel`, `PlayerModal` went with those files in Phase 0.) None of these carry data between tabs; they are input plumbing.

### 6.4 The folder-level dependency map

Arrows = static value imports (type-only imports left out). Numbers = how many file→file imports cross that edge (from my script, re-run after Phase 0 — the `panels` folder is gone and `preview` shrank to one file that imports only types).

```
                         ┌──────────┐      1 (ProjectGate→controller)
        ┌────────────────│ projects │◄────────────────────────┐
        │                └────┬─────┘                         │
        │  1 (terminal)       │ 1 (storage)  1 (state)        │
        ▼                     ▼                               │
   ┌──────────────────────┐                                   │
   │       state          │◄──── 45 canvas · 5 docs · 3 gen · 6 prompts
   │ appStore canvasStore │◄──── 6 shortcuts · 3 library · 1 media
   │ controller           │◄──── 1 terminal · 1 projects · 2 (root: BrollCanvasApp)
   └──┬───┬───┬───┬───┬───┘
      │   │   │   │   └── 1 → docs (controller imports useDocs)
      │   │   │   └────── 1 → projects
      │   │   └────────── 2 → canvas (rfInstance, edgeRules)
      │   └────────────── 4 → media, 2 → storage, 1 → platform, 3 → utils
      ▼
 ┌──────────┐ 18 ┌─────┐ 3
 │  canvas  │───►│ gen │───► canvas (autoLayout, edgeRules, rfInstance)
 │          │◄───└─────┘
 │          │──5──► library     ──1──► docs (LinesNav)     ──1──► preview (isDisplayable)
 │          │──3──► projects    ──4──► terminal            ──4──► media
 └──────────┘

 ┌──────────┐ 4 ┌─────────┐       ┌─────────┐ 1 (rfInstance)
 │   docs   │──►│ library │       │ prompts │──────────────► canvas
 │          │──1──► prompts (PromptPicker)   └─────────┘
 │          │──1──► canvas (ToolsRail)              ▲
 │          │──3──► terminal  ──2──► projects        │ 1
 └──────────┘              ┌──────────┐             │
                           │ terminal │──2──► docs ─┘ (TerminalPanel reads useDocs)
                           │          │──1──► gen   (engine toggle)
                           └──────────┘
 ┌─────────┐ 1 ► projects (LibraryView)   1 ► shortcuts (keymap)
 │ library │ 3 ► state   7 ► media   5 ► platform   3 ► storage   1 ► terminal
 └─────────┘
 ┌─────────┐
 │ gallery │ 1 ► terminal · 1 ► utils   (imports no other slice; since Phase 0 nothing imports it)
 └─────────┘
  utility folders everyone imports and that import almost nothing back:
   utils (imports nothing) · platform (→ utils) · storage (→ types only) · preview (→ types only) · media (→ state, storage, shortcuts)
```

**Leaves vs hubs.**
- **Hubs** (imported by many): `state` (10 folders point at it, counting the root), `terminal` (7), `media`, `storage`, `utils`, `platform`.
- **True leaves**: `utils` (imports nothing), `platform` (only utils), `storage` (only the root `types.ts`), `preview` (only the root `types.ts`, since Phase 0 cut it down to `isDisplayable`).
- **Among the tab slices:** `prompts` is the most self-contained — it imports only `state`, `media`, `storage`, `platform`, `utils` and one file from `canvas` (`rfInstance`); nothing imports `prompts` except `docs` (the picker) and the root app. `gallery` imports no other tab slice and, since Phase 0, nothing imports it. `library` imports `projects` and `shortcuts` but never `canvas`/`docs`/`prompts` statically. `docs` and `canvas` are the big cross-importers.
- **Folder-level cycles exist** (`canvas ⇄ gen`, `canvas ⇄ state`, `state ⇄ docs`, `docs ⇄ terminal`) but **file-level cycles do not** — the arrows in each direction come from different files.

### 6.5 Project-scoped vs global (with evidence)

| Thing | Scope | Evidence |
|---|---|---|
| Canvases (docs + tab strip) | **per project** | `CanvasDoc.projectId` ([types.ts:164](../../src/types.ts#L164)); tab strip filtered by `inActiveProject` ([controller.ts:86-98](../../src/state/controller.ts#L86)); `enterProject` lists by project ([110](../../src/state/controller.ts#L110)); `saveNow` stamps ([47](../../src/state/controller.ts#L47)) |
| Documents | **per project, one each** | `DocEntry.projectId`; replace-on-upload ([docsStore.ts:258-263](../../src/docs/docsStore.ts#L258)); `createBlankDocument` guard ([617-618](../../src/docs/docsStore.ts#L617)); `DocsView` auto-select ([880-883](../../src/docs/DocsView.tsx#L880)); delete cascade ([projectsStore.ts:143-149](../../src/projects/projectsStore.ts#L143)) |
| Library items + directories | **global** | no `projectId` on items (`origin.projectId` is provenance only, [library/types.ts:89](../../src/library/types.ts#L89)); not touched by `deleteProject` |
| Library **canvas roots** | **per project** (display + pruning) | root stamped with project ([libraryStore.ts:477](../../src/library/libraryStore.ts#L477)); sidebar hides other projects' canvas roots ([LibraryView.tsx:141](../../src/library/LibraryView.tsx#L141)); prune is per project ([393-401](../../src/library/libraryStore.ts#L393)) |
| Prompts | **global** | `grep projectId src/prompts` finds nothing; `TopBar` puts it in the `global` group |
| Gallery (deprecated store) | global, with published items stamped | `source.projectId` ([galleryStore.ts:29](../../src/gallery/galleryStore.ts#L29)); no UI since Phase 0 |
| Settings: extras | **global** | `broll-docs/settings` key `"extras"`, no project ([docsStore.ts:735-738](../../src/docs/docsStore.ts#L735)) |
| Settings: shortcuts, tile sizes, engine mode, terminal open | **global (per machine)** | all `localStorage` |
| Terminal lines | global, in-memory | [terminalStore.ts](../../src/terminal/terminalStore.ts) |
| Panel widths | mixed | `inspectorW` keys `"canvaslib"`/`"terminal"`/`"lib-editor"` are global (the per-project inspector keys died with the inspector in Phase 0); `bcv:linesnav:<projectId>` per project |
| `appStore.view` | global, not saved | reload → `"canvas"` |

README's statement ([README.md:93-95](../../README.md#L93)) — *"Canvases and documents are project-scoped … the Prompts library and the b-roll Library stay global"* — matches the code, with the small addition that library *canvas roots* are project-aware.

---

## 7. System design view

### 7.1 The pattern: one page, shared stores, a few couriers

**What it is.** A single-page app where "tabs" are conditional rendering on a string, and inter-feature communication is **shared mutable state** (zustand stores) rather than messages. Each feature is a vertical slice with its own store and its own database; cross-feature actions are plain functions that import the other slice's store and call its actions. In design-pattern words: *store/controller/view* for the core (chapter 04), *module-level singletons as shared memory* between slices, *dependency inversion* only in one spot (`onEdgeCreated`), and *content addressing* for the shared blob store (keys carry a prefix + an id).

**Why it is shaped this way (evidence).**
- The app is one mountable component so tests, alternate backends or a future host shell can mount it with their own `StorageAdapter` ([BrollCanvasApp.tsx:1-5](../../src/BrollCanvasApp.tsx#L1)). One component + stores that live outside React is the simplest shape that can be mounted anywhere.
- Slices own their own databases so "either system can evolve alone" ([libraryStorage.ts:1-5](../../src/library/libraryStorage.ts#L1)).
- The canvas stays mounted (hidden) because React Flow's internal state is expensive to rebuild — my reading, backed by the many React Flow timing work-arounds in `FlowCanvas.tsx` and `canvasStore.refreshEdges` ([canvasStore.ts:99-100](../../src/state/canvasStore.ts#L99)).
- No event bus: the comment on `onEdgeCreated` ([canvasStore.ts:30-32](../../src/state/canvasStore.ts#L30)) shows the authors add indirection only when an import cycle forces it.

**What it buys (pros).**
1. **Simplicity.** Any file can do anything with one import and one `getState()` call. There is no registration, no message schema, no serialization.
2. **Discoverability by grep.** Because every cross-tab action is a direct function call, "who can change X?" is answerable with `grep`. Example: who changes `view`? `grep -rn "setView(" src` → 7 lines (§6.1).
3. **Persistence for free.** Stores outlive components, so a tab's data survives leaving and returning even though the screen unmounts.
4. **Cheap features.** "Double-click a prompt image to put it on the canvas" is 43 lines ([canvasOut.ts](../../src/prompts/canvasOut.ts)).

**What it costs (cons).**
1. **Hidden coupling.** `docs/canvasBuilder.ts` imports five other folders. Nothing stops the Prompts slice from writing into the Documents store (it does, via dynamic import). The folder map shows cycles at folder level; only discipline keeps them out at file level.
2. **Anyone can write anything.** There is no guard that says "only the controller may change `appStore.canvases`". The convention is strong (only the controller does) but it is a convention.
3. **Invisible ordering rules.** `canvasBuilder` must call `refreshTabs()` or its canvases stay invisible ([canvasBuilder.ts:289](../../src/docs/canvasBuilder.ts#L289)); `LinesNav` must set `pendingFocus` *before* switching; `enterProject` must prune library roots *after* opening. These rules live in comments and in the order of lines, not in types.
4. **Lazy store init is a timing trap.** `useLibrary`, `useDocs`, `useGallery`, `usePrompts` load their databases the first time a screen calls `init()`. Code that reads those stores from somewhere else (e.g. `controller.enterProject` → `pruneCanvasRoots`, [controller.ts:129-131](../../src/state/controller.ts#L129)) may see an empty store if the Library screen was never opened in this session. I could not confirm from the code that this is handled; it looks like a latent ordering issue (my reading).
5. **Dead code is easy to leave behind.** Because nothing complains when a component is simply no longer rendered, the repo had accumulated 11 unmounted components by the time this guide was written — three of which no longer type-checked. Phase 0 deleted them (§8); the `npm run check` gate now catches the type-check half.
6. **Undo is per bridge.** Whether a cross-tab action is undoable depends on whether its author picked `mutate` or `updateNodeData` (§6.2). `PromptPicker` is not undoable; `canvasOut` is.

### 7.2 How to find "who changed this field"

1. Find the setter name in the store (`setLibOpen`, `openPromptPicker`, `pendingFocus`…).
2. `grep -rn "setLibOpen\|libOpen" src` — every reader and writer appears (see §6.1 tables, which were made exactly this way).
3. For the canvas store, the field is usually a node `data` key (`lineId`, `libraryItemId`, `liked`); grep the key, then follow `mutate`/`updateNodeData` callers.
4. For "who changed it at runtime", add a temporary `useApp.subscribe((s, prev) => { if (s.libOpen !== prev.libOpen) console.trace("libOpen", s.libOpen) })` — the same mechanism the controller uses for autosave ([controller.ts:66-68](../../src/state/controller.ts#L66)).

### 7.3 What the design protects

- **Offline / local-first:** every store persists to IndexedDB on its own; no server round-trip is needed for a tab switch.
- **Canvas integrity:** all canvas writes funnel into `canvasStore` actions, so `rev` bumps and autosave always fire — even for cross-tab writers (`canvasOut`, `canvasBuilder`'s live branch, `ToolsRail`).
- **Project isolation** for canvases and documents via `projectId` stamping at every entry point (`saveNow`, `openCanvas`, `uploadDocument`, `createBlankDocument`, `ingestExternal` for roots).
- **Bytes are shared, not copied:** one `posters` table with prefixes means a generated image referenced by a library item, a prompt and a canvas node is stored once.

### 7.4 How you would extend it

**Add a new tab (say "Audio") — Phase 7: it is a plugin.**
1. `node scripts/scaffold.mjs audio "Audio"` → `src/plugins/audio/{manifest.ts,index.ts,docs/index.md}`.
2. In the manifest declare `contributes.tabs: [{ id: "audio", title: "Audio", order: 35, scope: "global" | "project", icon: "AudioLines" }]` (and any commands/settings).
3. In `activate(ctx)`: `ctx.tabs.add({ ...tab, component: AudioView })`; register its commands with `ctx.commands.register`; its store is its own (`openDB("broll-audio", …)` + `registerAppDatabase("broll-audio", closer)` so Factory reset covers it).
4. Add it to `CORE_PLUGINS` in `src/plugins/registerCore.ts`. Nothing in `appStore`, `TopBar` or `BrollCanvasApp` changes — the registry renders it, `view.set` accepts it.
5. If the tab needs to put things on the canvas, dispatch `canvas.ingestFiles` / `canvas.addGenerator` (or add a command to the canvas slice) — never import `canvasStore`.
6. Narrate with `ctx.log`; run slow work with `ctx.runs.start`.

**Add a new cross-tab hand-off that must wait for a canvas switch:** copy the `pendingFocus` pattern — a small field in `appStore`, set by the sender, consumed-and-cleared by an effect in `FlowCanvas` keyed on the canvas id.

---

## 8. Things that trip people up

1. **The canvas is hidden, not gone.** On other tabs `.canvas-wrap` is `display:none` ([BrollCanvasApp.tsx:70](../../src/BrollCanvasApp.tsx#L70)). React Flow, the Terminal, the embedded Library panel and the `LibraryEditor` are all still alive. Effects keep running; `getRf()` still works (that is why `canvasOut` can compute a screen-center position from the Prompts tab).
2. **The other tabs are gone, not hidden.** `LibraryView`, `PromptsView`, `DocsView`, `SettingsView` unmount when you leave. Their `useState` resets (e.g. the library embed's `sideOpen`), their stores do not.
3. **`npm run build` failed before Phase 0.** `tsc --noEmit` ([package.json:8](../../package.json#L8)) reported 7 errors, all in **unmounted** files that referenced store fields that no longer existed: `NodeEditor.tsx` (`nodeEditor`, `setNodeEditor`), `PlayerModal.tsx` (`playerNodeId`, `openPlayer`), `SourceEditor.tsx` (`sourceEditorOpen`, `setSourceEditorOpen`). `npm run dev` still worked because Vite does not type-check. Phase 0 deleted the three files; `tsc` is green, and `npm run check` (= `tsc --noEmit && vitest run`, [package.json:11](../../package.json#L11)) is the gate every commit runs.
4. **Unmounted components — removed in Phase 0:** `GalleryView`, `GalleryDock`, `LeftPanel` (its helpers moved to `canvas/frameAssign.ts`), `RightPanel`, `NodeEditor`, `HoverPreview`, `PlayerModal`, `TerminalDrawer`, `FrameGallery`, `SourceEditor`, `MediaPreview` — plus `GenNode`, `PlusButton`, `galleryMedia.ts` and `imageGenFeature.ts`. Their store fields (`galleryDockOpen`, `rightOpen`, `leftOpen`, `inspectorNodeId`, `rightTab`, `openInspector` and friends) went with them; `hover` stayed but shrank to `{ nodeId }`. See the Migration log in chapter 17 ([17-kernel-and-plugins.md](17-kernel-and-plugins.md)).
5. **`view: "gallery"` was unreachable** — in the type, never set, never rendered — and was removed from the union in Phase 0.
6. **"Make available globally" wrote into a database nobody reads**, so Phase 0 removed the item; `useGallery.publish` is deprecated and `broll-gallery` is only touched by the one-time library migration ([libraryStore.ts:241-243](../../src/library/libraryStore.ts#L241)).
7. **`PromptPicker` is mounted twice on the Documents tab** ([BrollCanvasApp.tsx:89](../../src/BrollCanvasApp.tsx#L89) + [DocsView.tsx:894](../../src/docs/DocsView.tsx#L894)). Both show when `promptPicker` is set.
8. **Two `Editor`s on the Library/Docs tabs** — the screen's own plus the hidden `LibraryEditor` inside the canvas stage (§5.14).
9. **The Terminal button in the Documents tab flips a panel you cannot see there** (§4.8). The README still says the Terminal is a "drawer at the very bottom of the whole app" ([README.md:160](../../README.md#L160)) — that was `TerminalDrawer.tsx`, removed in Phase 0; today it is a right-docked panel inside the canvas only.
10. **`canvasBridge.ts` is Canvas → Library, not the other way.** The name alone does not tell you the direction; the header comment does ([canvasBridge.ts:2](../../src/library/canvasBridge.ts#L2)). Library → Canvas lives in `ToolsRail.addItemToCanvas`.
11. **Keyboard scope.** Canvas shortcuts are dead outside the canvas view ([useShortcuts.ts:64](../../src/shortcuts/useShortcuts.ts#L64)); the Library's type-anywhere search only works on the Library tab, not in the embeds ([LibraryView.tsx:1316](../../src/library/LibraryView.tsx#L1316)); Esc has a cascade (editor → embedded library → canvas things).
12. **`inspectorW` is not only per project.** It also holds `"canvaslib"` and `"terminal"` ([ToolsRail.tsx:48](../../src/canvas/ToolsRail.tsx#L48), [TerminalPanel.tsx:123](../../src/terminal/TerminalPanel.tsx#L123)).
13. **Stale comments.** `terminalStore.ts:9` ("9 modules") — 15 files import it. `TopBar.tsx` header — describes an older bar. `LinesNav.tsx` header says "right-docked" — it is on the left. `useShortcuts.ts:5` mentions a right-panel listener whose file was removed in Phase 0. (The stale tour/merge docs that used to be listed here were themselves removed before Phase 0.)
14. **Factory reset skips `broll-prompts`** ([SettingsView.tsx:74](../../src/docs/SettingsView.tsx#L74)) but deletes the posters table where prompt images live.
15. **Some bridges skip the controller and the store.** `canvasBuilder` (non-live branch), `LinesNav`, `projectsStore` read or write canvas files through `getStorage()` directly. If you add a canvas field that the controller must maintain, check these too.
16. **Dynamic imports are not cycle-breakers here.** My import scan found no file-level cycle and no dynamic import that would create one. Do not assume a dynamic import is "required"; it is a choice.
17. **Lazy `init()`.** Stores that read other stores before that store's screen ever mounted may see empty data (`pruneCanvasRoots` right after `enterProject`, `openMediaEditor` before the Library was opened). I could not confirm the exact behaviour; treat it as a thing to test.

---

## 9. Check yourself

1. **Q:** What is a "tab" in this app, technically?
   **A:** A string in `appStore.view`. `BrollCanvasApp` renders a different component for each value; `TopBar` buttons call `setView`.

2. **Q:** When you switch from Canvas to Library, which screen is unmounted and which is only hidden?
   **A:** `TabsBar` unmounts; `.canvas-wrap` (React Flow, terminal, embedded library, editor) stays mounted with `display:none`; `LibraryView` mounts.

3. **Q:** Name the nine zustand stores and the two that almost everything writes to.
   **A:** `useApp`, `canvasStore`, `useProjects`, `useLibrary`, `useDocs`, `usePrompts`, `useGallery`, `useTerminal`, `useKeymap`. The two shared boards are `useApp` and `canvasStore`.

4. **Q:** How does the Documents tab make new canvases appear in the tab strip?
   **A:** `canvasBuilder.upsertCanvas` writes `CanvasDoc`s through `getStorage()` (or mutates the live store if that canvas is open), then calls `controller.refreshTabs()` which re-reads metas into `appStore.canvases`.

5. **Q:** How does clicking a line in `LinesNav` centre a node that is on a different canvas?
   **A:** It writes `appStore.pendingFocus = {key, value}`, calls `switchToCanvas`; `FlowCanvas`'s effect (keyed on `pendingFocus` and the canvas id) finds the stamped node after the load, clears the field, selects the node and `fitView`s.

6. **Q:** Which bridge is **not** undoable and why?
   **A:** Applying a prompt from the picker to a generator — it uses `updateNodeData`, which never takes a history snapshot. (`canvasOut` and `addItemToCanvas` use `mutate`/`snapshot` and are undoable.)

7. **Q:** What is `canvas://<id>` in the Library?
   **A:** The path of a virtual "canvas root": a directory named `Canvas · <name>` under which clips sent from that canvas (or librarified by double-click) are filed; it is stamped with the project, hidden for other projects, and retargeted/purged when the canvas is deleted.

8. **Q:** Two different features need the same generated image's bytes. How many copies are stored?
   **A:** One. Everyone references the same key (e.g. `genimg:<nodeId>`) in the shared `posters` table and resolves it through `usePosterUrl`.

9. **Q:** Is there an event bus or custom DOM events between tabs?
   **A:** No. The only pub/sub is `onEdgeCreated` in `canvasStore`, used by `genFeature.ts` to avoid an import cycle.

10. **Q:** Why did `npm run build` fail before Phase 0 while `npm run dev` worked, and what changed?
    **A:** `tsc --noEmit` failed on three unmounted files (`NodeEditor`, `PlayerModal`, `SourceEditor`) that referenced store fields that no longer existed; Vite's dev server does not type-check and never bundles files nobody imports. Phase 0 deleted the files and added `npm run check` so the mismatch cannot come back unnoticed.

11. **Q:** Which data follows the project and which does not?
    **A:** Canvases and documents (and library canvas roots) are per project; library items/directories, prompts, settings, shortcuts, terminal, gallery are global.
