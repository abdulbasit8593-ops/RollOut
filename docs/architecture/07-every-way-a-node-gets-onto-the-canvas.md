# Chapter 07 — Every way a node gets onto the canvas (and what happens after)

> **FP1-4 note (2026-09-05):** the clipboard gained **copy scopes** — `canvas.copySelection {scope}` with `nodes` (the selection, today's Ctrl+C), `upstream` (plus its ancestors: a reverse walk over `ref` / `link` / `result` edges, never `note` — "copy with workflow") and `upstream+results` (plus the cards the set made), computed by the pure `src/canvas/copyScopes.ts`; `copySelection()` in `clipboard.ts` takes the scope and returns the counts. Paste is unchanged (fresh ids, shared media keys). The Navigator's context menu is the second door to the clipboard (`docs/handbook/navigator.md`).

> **FP1-2 note (2026-09-05):** the canvas no longer mounts the Library clip editor and node double-click no longer opens it — the **Inspector** panel (`src/inspector/`, `docs/handbook/inspector.md`) follows the selection with `MediaView` as the one preview box, and double-click goes fullscreen (`media.fullscreen`). The editor described here still exists for the Library tab and the Documents embed until FP1-6 replaces it. Paths and line anchors below are as-built history.


> **FP1-1 note (2026-09-05):** the `src/gen/` slice this chapter describes MOVED — provider-agnostic files now live in `src/plugins/gen-kit/` (`models.ts` became `catalog.ts`, `flowTypes.ts` became `transport.ts`), and everything Google-specific in `src/plugins/google-flow-nodes/` (`flowClient.ts` → `client.ts`, `flowConfig.ts` → `config.ts`, `flowSettings.ts` → `settings.ts`). File paths in this chapter have been remapped; module names in prose and `#L` line anchors are as-built history and may not match the moved files. The living reference is `docs/handbook/generation-providers.md` + chapter 17's FP1-1 entry.


> **Files covered:** [src/state/canvasStore.ts](../../src/state/canvasStore.ts) · [src/state/controller.ts](../../src/state/controller.ts) (the ingest half) · [src/canvas/DockBar.tsx](../../src/canvas/DockBar.tsx) · [src/canvas/dockDrag.ts](../../src/canvas/dockDrag.ts) · [src/canvas/FlowCanvas.tsx](../../src/canvas/FlowCanvas.tsx) (drop, right-click and connect handling) · [src/canvas/spawnGens.ts](../../src/canvas/spawnGens.ts) · [src/canvas/clipboard.ts](../../src/canvas/clipboard.ts) · [src/canvas/ContextMenu.tsx](../../src/canvas/ContextMenu.tsx) · [src/prompts/canvasOut.ts](../../src/prompts/canvasOut.ts) · [src/library/canvasBridge.ts](../../src/library/canvasBridge.ts) · [src/docs/canvasBuilder.ts](../../src/docs/canvasBuilder.ts) · the batch-creation parts of [src/plugins/gen-kit/genFeature.ts](../../src/plugins/gen-kit/genFeature.ts) · [src/canvas/nodes/ImageGenNode.tsx](../../src/canvas/nodes/ImageGenNode.tsx) and [VideoGenNode.tsx](../../src/canvas/nodes/VideoGenNode.tsx) (reference upload and Run) · [src/shortcuts/keymap.ts](../../src/shortcuts/keymap.ts) · [src/media/gridPlace.ts](../../src/media/gridPlace.ts) · plus the smaller files that also insert nodes: [src/canvas/ToolsRail.tsx](../../src/canvas/ToolsRail.tsx), [src/canvas/frameAssign.ts](../../src/canvas/frameAssign.ts), [src/library/LibraryView.tsx](../../src/library/LibraryView.tsx) (one function), [src/canvas/edgeRules.ts](../../src/canvas/edgeRules.ts), [src/canvas/autoLayout.ts](../../src/canvas/autoLayout.ts), [src/utils/ids.ts](../../src/utils/ids.ts), [src/platform/platform.ts](../../src/platform/platform.ts)
> **Read this after:** chapters 04 and 05   **Time to read:** ~60 min

---

## 1. What this part is for (plain words)

This chapter answers one question the student asked directly: **"how are we adding nodes to the canvas?"**

A *node* is one card on the canvas (an uploaded video, an image generator, a generated picture, a sticky note…). There are about fifteen different user actions that end with a new card appearing. They start in very different places — Windows Explorer, a dock button, a keyboard shortcut, the Prompts tab, the Documents tab, the Library panel — but **every single one of them ends in the same place: a function on `canvasStore` that appends new node objects to the `nodes` array and bumps `rev`**. After that, the same "common tail" always runs: React Flow redraws, the undo history may get a snapshot, and the autosave timer writes the canvas to IndexedDB.

So this chapter is a *cross-cutting trace*: it follows each doorway into the room, shows that they all meet at the same desk, and then explains what the desk does.

---

## 2. Words you need to know first

- **node** — one card on the canvas. In code it is a plain JavaScript object `{ id, type, position, data, width?, height?, selected? }` (the shape React Flow expects).
- **edge** — a line between two nodes. Also a plain object `{ id, source, target, sourceHandle?, targetHandle?, type, data }`.
- **handle** (React Flow word) — a small dot on a node where an edge may start or end. Each handle has an `id` (for example `"ref"`, `"frameFirst"`, `"out"`).
- **React Flow** — the library that draws nodes and edges and handles pan/zoom/drag. The app gives it the `nodes` and `edges` arrays and a map called `nodeTypes` that says "a node whose `type` is `"asset"` is drawn by the `AssetNode` component".
- **component** — a React function that returns what to draw on screen.
- **store** — one JavaScript object that holds app data; here made with **zustand** (a tiny library that keeps the app's data in one object and lets React components *subscribe* to just the piece they need). `canvasStore` holds the open canvas; `useApp` (in `appStore.ts`) holds UI state like toasts and the context menu.
- **subscribe** — "tell me when this value changes". Components subscribe via `useCanvas(selector)`; plain code subscribes via `canvasStore.subscribe(...)`.
- **selector** — a small function `(state) => state.something` that picks the part of the store a component cares about.
- **`rev`** — a counter in `canvasStore` that goes up by one on every change worth saving. The autosave watches it.
- **snapshot** — a deep copy of `{nodes, edges}` pushed onto the undo stack (`past`) *before* a change, so Ctrl+Z can bring the old state back.
- **mutation** — any function that changes the store. In this chapter the important ones are `addGenNode`, `addTextNode`, `addAssetPlaceholders`, `hydrateAsset`, `mutate`, `updateNodeData`, `duplicateSelected`, `loadDoc`, `undo`, `redo`.
- **placeholder** (asset) — a card that appears instantly with a spinner while the file is still being read. Its `status` is `"processing"`.
- **hydrate** — fill a placeholder with the real facts (size, duration, poster) once they are known; the card flips to `"ready"`.
- **probe** — open a media file off-screen just to read its duration and pixel size and grab one frame.
- **poster** — a small JPEG thumbnail of a video or image, stored under a *poster key* (a string like `poster:asset_abc`).
- **blob** — raw bytes of a file held in memory (`Blob` in the browser). A **blob key** is the name under which those bytes are stored in IndexedDB.
- **object URL** — a temporary `blob:` URL that lets an `<img>` or `<video>` show bytes from memory.
- **IndexedDB** — the browser's built-in database. The canvas JSON and all posters/blobs live there.
- **queue** — a waiting line. The **ingest queue** lets only two probe jobs run at the same time.
- **debounce** — wait until things have been quiet for N ms before acting. Autosave is debounced by 500 ms.
- **viewport** — the visible window onto the infinite canvas: `{x, y, zoom}`.
- **flow position vs screen position** — a node's `position` is in *canvas units* ("flow" coordinates). A mouse click is in *screen pixels*. `rf.screenToFlowPosition(p)` converts one to the other, taking pan and zoom into account.
- **`getRf()`** — a module-level handle to the React Flow instance so non-component code can call `screenToFlowPosition`, `setCenter`, `fitView` ([rfInstance.ts](../../src/canvas/rfInstance.ts)).
- **generator** — an `imageGen` or `videoGen` node: the machine with the prompt box and the Run button.
- **result** — a `genImage` or `genVideo` node: one output card of a Run.
- **batch** — all the result cards made by one Run click; they share a `batchId`.
- **reference (ref)** — an image or video wired *into* a generator as input. A **frame slot** is a special reference: the first or last frame of a video.
- **stamp** — a data field that remembers where a node came from, e.g. `lineId`, `markId`, `frameClone`, `libraryItemId`.
- **Tauri** — the desktop shell that wraps the web page in a native window. It is what gives the app real file *paths* on drop.
- **webview** — the embedded browser inside the Tauri window (WebView2 on Windows).
- **ephemeral** — a file that only exists for this session (browser-mode drops give `blob:` URLs, not paths).
- **dead code** — code that exists in the repo but that nothing calls. I grepped for callers before saying so.

---

## 3. The big picture

```text
                          THE DOORWAYS (user actions)                         THE ONE DESK                    THE COMMON TAIL
 ┌──────────────────────────────────────────────────────────┐     ┌────────────────────────────┐     ┌──────────────────────────────┐
 │ Explorer drop ── platform.listenForOsFileDrops           │     │        canvasStore         │     │ set({nodes, rev+1})          │
 │ browser drop  ── (same listener, HTML5 branch)           │     │                            │     │   │                          │
 │ Import button ── controller.importViaPicker              │──┐  │  addAssetPlaceholders()    │     │   ├─► React Flow re-renders   │
 │ blue ref input ─ genFeature.addRefUploads                │  │  │  addGenNode()              │     │   │   via nodeTypes          │
 │ frame slot ───── genFeature.setFrameUpload               │  ├─►│  addTextNode()             │────►│   ├─► controller autosave     │
 │ dock click/drag ─ DockBar / dockDrag                     │  │  │  mutate(fn, {snapshot})    │     │   │   (500 ms) → IndexedDB   │
 │ text note ────── DockBar / pane right-click              │  │  │  duplicateSelected()       │     │   └─► StatusBar / EmptyHint   │
 │ Run ──────────── genFeature.generateImages/Videos        │  │  │  loadDoc()  undo()  redo() │     │                              │
 │ Ctrl+V / Ctrl+D ─ clipboard.pasteGraph / duplicateSel.   │  │  │                            │     │ later, NOT snapshotted:       │
 │ Prompts dbl-click ─ canvasOut.sendPromptImageToCanvas    │  │  │  every one of these ends   │     │   hydrateAsset / updateNodeData│
 │ Library dbl-click ─ ToolsRail.addItemToCanvas            │  │  │  in:  set(s => ({ nodes:   │     │   flip processing → ready     │
 │ Library/ctx "frame" ─ frameAssign.assignFrame(FromSpec)  │  │  │      [...s.nodes, ...new], │     └──────────────────────────────┘
 │ image right-click ─ spawnGens.spawn*Gens                 │  │  │      rev: s.rev + 1 }))    │
 │ Docs "Build canvases" ─ canvasBuilder.buildDocCanvases   │──┘  │                            │
 │ open a canvas ── controller.openCanvas → loadDoc         │     └────────────────────────────┘
 └──────────────────────────────────────────────────────────┘
```

Walk through it left to right. On the left are the doorways — every place in the program where a user action means "a new card should exist". The middle box is the single desk they all report to: `canvasStore`, created in [canvasStore.ts:126](../../src/state/canvasStore.ts#L126). Some doorways call a *named* mutation (`addGenNode`, `addAssetPlaceholders`…). Others build the node object themselves and hand it in through the generic `mutate(fn)` at [canvasStore.ts:163](../../src/state/canvasStore.ts#L163). Either way the last line is always a `set(...)` that replaces the `nodes` array and adds one to `rev`. On the right is what happens after — the same for every doorway — which is why it is worth learning once.

**Analogy:** the canvas is a hotel lobby. Guests (nodes) arrive by taxi, by bus, by the airport shuttle, or on foot (the doorways). It does not matter how they arrived: **every guest must check in at the one front desk** (`canvasStore`), which writes them into the one guest book (`nodes`) and turns the page counter (`rev`). The night porter (autosave) copies the guest book to the safe (IndexedDB) half a second after the last change. The front desk also keeps carbon copies of the book before big changes (snapshots) so a mistake can be undone.

### 3.1 The master table

Read this table first; the rest of the chapter is the long version of each row. "Final store call" is the function that actually does the `set(...)`. "Undo" says whether a snapshot is taken (one Ctrl+Z removes the node). "Saved" is always yes when `rev` bumps, because of the autosave subscription at [controller.ts:66](../../src/state/controller.ts#L66) — I only mark the exceptions.

| # | User action (doorway) | Function chain | Final store call | Node type(s) made | Undo? | Saved? | Where it lands |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Drop files from Explorer onto the window | [`listenForOsFileDrops`](../../src/platform/platform.ts#L77) → [`FlowCanvas` effect](../../src/canvas/FlowCanvas.tsx#L376) → [`ingestFiles`](../../src/state/controller.ts#L405) → [`enqueueProbe`](../../src/state/controller.ts#L341) | [`addAssetPlaceholders`](../../src/state/canvasStore.ts#L239), later [`hydrateAsset`](../../src/state/canvasStore.ts#L268) | `asset` ("processing" → "ready") | yes, one snapshot for the whole drop; hydration not snapshotted | yes | grid centred on the drop point: [`gridPositions`](../../src/media/gridPlace.ts#L12) |
| 2 | Drop files in browser mode (`npm run dev` in Chrome) | same as 1 but the HTML5 `drop` branch of [`listenForOsFileDrops`](../../src/platform/platform.ts#L104) | same | `asset` with `ephemeral: true` | same | yes (but the `blob:` path dies with the session) | same |
| 3 | Dock **Import** button | [DockBar.tsx:57](../../src/canvas/DockBar.tsx#L57) → [`importViaPicker`](../../src/state/controller.ts#L324) → [`pickMediaFiles`](../../src/platform/platform.ts#L39) → `ingestFiles` | same as 1 | `asset` | same | yes | grid centred on the *screen centre* converted to flow coords |
| 4a | Dock **Image Gen** / **Video Gen** *click* | [DockBar.tsx:38/68](../../src/canvas/DockBar.tsx#L38) → [`startDockDrag`](../../src/canvas/dockDrag.ts#L15) (moved < 5 px) → `onClick` → [`addAtCenter`](../../src/canvas/DockBar.tsx#L14) | [`addGenNode`](../../src/state/canvasStore.ts#L209) | `imageGen` or `videoGen` | yes | yes | screen centre → [`cascadeFrom`](../../src/state/canvasStore.ts#L389) |
| 4b | Dock **Image Gen** / **Video Gen** *drag and release* | `startDockDrag` → ghost chip → [`onUp`](../../src/canvas/dockDrag.ts#L38) over `.react-flow` | `addGenNode` | same | yes | yes | release point → `screenToFlowPosition` → `cascadeFrom` |
| 5a | Dock **Text note** button | [DockBar.tsx:26](../../src/canvas/DockBar.tsx#L26) | [`addTextNode`](../../src/state/canvasStore.ts#L223) | `text` (selected) | yes | yes | screen centre → `cascadeFrom` |
| 5b | Right-click empty canvas → **Add text note** | [`onPaneContextMenu`](../../src/canvas/FlowCanvas.tsx#L448) → [`openCtxMenu`](../../src/state/appStore.ts#L156) → [`ContextMenu`](../../src/canvas/ContextMenu.tsx#L41) → item `run` | `addTextNode` | `text` | yes | yes | right-click point → `screenToFlowPosition` → `cascadeFrom` |
| 6 | ~~**+** button on a media card → *Generate image* / *Generate video*~~ **(removed in Phase 0)** | `PlusButton.tsx` was an unmounted leftover and was deleted; its targets [`newGenFromImage`](../../src/plugins/gen-kit/genFeature.ts#L751) / [`newVideoFromMedia`](../../src/plugins/gen-kit/genFeature.ts#L764) → [`placeGenAfter`](../../src/plugins/gen-kit/genFeature.ts#L735) still exist with no UI caller (Phase 2 exposes them as a command) | `addGenNode` + `mutate(…edges…, {snapshot:false})` | `imageGen`/`videoGen` + a `ref` edge | yes (one step) | yes | right of the card: `media.x + width + REF_GAP_X` — the live doorway for "spawn a generator from this image" is row 13 |
| 7 | **Run** on an image generator | [ImageGenNode.tsx:127](../../src/canvas/nodes/ImageGenNode.tsx#L127) → [`generateImages`](../../src/plugins/gen-kit/genFeature.ts#L190) → [`insertBatch`](../../src/plugins/gen-kit/genFeature.ts#L166) | `mutate` (default snapshot) | N × `genImage` (`queued`) + N `result` edges | yes, one step for all N | yes | column right of the generator: [`batchPositions`](../../src/plugins/gen-kit/genFeature.ts#L177) = [`batchColumnX`](../../src/canvas/autoLayout.ts#L48) + [`columnLayout`](../../src/canvas/autoLayout.ts#L24) |
| 8 | **Run** on a video generator | [VideoGenNode.tsx:170](../../src/canvas/nodes/VideoGenNode.tsx#L170) → [`generateVideos`](../../src/plugins/gen-kit/genFeature.ts#L256) → `insertBatch` | `mutate` | N × `genVideo` (`queued`) + N `result` edges | yes, one step | yes | same column math |
| 9a | Click the **blue ref input** of a generator | [ImageGenNode.tsx:214](../../src/canvas/nodes/ImageGenNode.tsx#L214) / [VideoGenNode.tsx:282](../../src/canvas/nodes/VideoGenNode.tsx#L282) → [`addRefUploads`](../../src/plugins/gen-kit/genFeature.ts#L473) → picker → `addAssetPlaceholders` + `mutate(edges)` + `enqueueProbe` | `addAssetPlaceholders` (+ `hydrateAsset` later) | `asset` + `ref` edges | yes (snapshot inside `addAssetPlaceholders`; see §8 for a subtlety) | yes | a column hugging the generator's left: `columnLayout(…, {rightEdgeX: gen.left − REF_GAP_X})` |
| 9b | Click frame slot **1** or **2** (frames mode) | [VideoGenNode.tsx:298/314](../../src/canvas/nodes/VideoGenNode.tsx#L298) → [`setFrameUpload`](../../src/plugins/gen-kit/genFeature.ts#L535) | `addAssetPlaceholders` + `mutate(edges,{snapshot:false})` | 1 `asset` + 1 slot `ref` edge | yes | yes | fixed two-slot column left of the generator |
| 10a | **Ctrl+C** then **Ctrl+V** | [useShortcuts.ts:86/51](../../src/shortcuts/useShortcuts.ts#L86) → [`copySelection`](../../src/canvas/clipboard.ts#L51) / [`pasteAt`](../../src/canvas/clipboard.ts#L113) → [`pasteGraph`](../../src/canvas/clipboard.ts#L64) | `snapshot()` + `mutate(…, {snapshot:false})` | clones of any types + internal edges | yes | yes | top-left of the copied group moved to the mouse ([`lastMouse`](../../src/canvas/mouseTracker.ts#L2)) |
| 10b | **Ctrl+D** | [keymap.ts:124](../../src/shortcuts/keymap.ts#L124) | [`duplicateSelected`](../../src/state/canvasStore.ts#L309) | clones | yes | yes | original + 28 px down-right ([`DUPLICATE_OFFSET`](../../src/state/canvasStore.ts#L45)) |
| 11 | Prompts tab: double-click an example image | [PromptsView.tsx:184](../../src/prompts/PromptsView.tsx#L184) → [`sendPromptImageToCanvas`](../../src/prompts/canvasOut.ts#L12) | `mutate` (default snapshot) | `asset` (image, `status:"ready"`, `blobKey` set, no path) | yes | yes | screen centre − (88, 155) |
| 12a | Library panel: double-click an item / **Add to canvas** | [ToolsRail.tsx:75-143](../../src/canvas/ToolsRail.tsx#L75) → [`addItemToCanvas`](../../src/library/canvasIn.ts#L36) | `snapshot()` + `mutate(…,{snapshot:false})` | `asset` (`status:"ready"`, `libraryItemId` set) | yes | yes | screen centre → `cascadeFrom` |
| 12b | Library panel right-click → **Set as START/END frame** / **Add as ingredient** | [ToolsRail.tsx:80-148](../../src/canvas/ToolsRail.tsx#L80) → [`assignFrameFromSpec`](../../src/canvas/frameAssign.ts#L73) | `snapshot()` + `mutate` | one `asset` **clone per selected video gen** (`frameClone: true`) + slot/ref edge | yes | yes | `gen.x − 216`, `gen.y − 4 / +156 / +316` |
| 12c | Canvas right-click (video gen selected) → **Set start frame** / **Set end frame** → pick an image | [FlowCanvas.tsx:150-164](../../src/canvas/FlowCanvas.tsx#L150) → [`assignFrame`](../../src/canvas/frameAssign.ts#L16) | `snapshot()` + `mutate` | a clone of an on-canvas image per selected gen (`frameClone`) | yes | yes | same formula |
| 12d | Take a screenshot of a clip that came from this canvas — the Library editor's **Take screenshot** button ([LibraryView.tsx:1181](../../src/library/LibraryView.tsx#L1181)), the editor's **F** key ([LibraryView.tsx:940](../../src/library/LibraryView.tsx#L940)) or the fullscreen overlay's **F** key ([Fullscreen.tsx:41-48](../../src/media/Fullscreen.tsx#L41)) | [`takeScreenshot`](../../src/library/LibraryView.tsx#L505) → node insert at [LibraryView.tsx:670-696](../../src/library/LibraryView.tsx#L670) | `snapshot()` + `mutate` | `asset` (image) | yes | yes | in a row to the right of the source video node |
| 13 | Right-click an image asset → **→ Video gen · START frame** etc. | [FlowCanvas.tsx:329-371](../../src/canvas/FlowCanvas.tsx#L329) → [`spawnFrameGens`](../../src/canvas/spawnGens.ts#L18) / [`spawnIngredientGens`](../../src/canvas/spawnGens.ts#L46) | `snapshot()` + `mutate` | `videoGen`/`imageGen` + `ref` edges | yes | yes | `image.x + width + 70`, same y |
| 14 | Documents tab → **Build canvases** | [DocsView.tsx:821](../../src/docs/DocsView.tsx#L821) → [`buildDocCanvases`](../../src/docs/canvasBuilder.ts#L269) → [`upsertCanvas`](../../src/docs/canvasBuilder.ts#L229) → `reconcileUgc` / `reconcileBroll` | if the target canvas is the open one: `mutate` (snapshot) then [`saveNow`](../../src/state/controller.ts#L39); otherwise `storage.saveCanvas` directly (no store call at all) | `videoGen` (UGC), `imageGen` or `asset` (B-Rolls), stamped `lineId` / `markId` | yes only on the live path | yes (direct write on the storage path) | one column at x = 90, y = 90 + i·360 (UGC) or i·380 (B-Rolls), nudged by [`freeSpot`](../../src/docs/canvasBuilder.ts#L104) |
| 15 | Open / switch to a canvas | [`openCanvas`](../../src/state/controller.ts#L147) → [`migrateDoc`](../../src/storage/migrations.ts#L20) → [`loadDoc`](../../src/state/canvasStore.ts#L353) | `set({nodes: doc.nodes, …, past: [], future: [], rev: 0})` | whatever was saved | **clears** the undo history | no save until the next change | positions come from the saved JSON; viewport restored via `getRf()?.setViewport` |
| 16 | **Ctrl+Z** / **Ctrl+Shift+Z** | [keymap.ts:131/138](../../src/shortcuts/keymap.ts#L131) → [`undo`](../../src/state/canvasStore.ts#L182) / [`redo`](../../src/state/canvasStore.ts#L194) | `set({nodes: prev.nodes, edges: prev.edges, rev+1})` | restores deleted nodes | moves between `past` and `future` | yes | positions from the snapshot |
| 17 | Tab strip → trash icon → **Safe delete — move nodes to the other canvas** | [TabsBar.tsx:77](../../src/canvas/TabsBar.tsx#L77) → [`deleteActiveCanvas("safe")`](../../src/state/controller.ts#L195) | **none** — the deleted canvas's nodes and edges are appended to the neighbouring canvas's saved JSON with `storage.saveCanvas(target)` ([controller.ts:214-213](../../src/state/controller.ts#L214)); the store is only touched afterwards by `openCanvas(nextId)` → `loadDoc` | whatever the deleted canvas held | no (and `loadDoc` clears history anyway) | yes (direct write) | every moved node shifted right by `tRight + 140 − mLeft` so it lands clear of the target's right edge ([controller.ts:215-211](../../src/state/controller.ts#L215)) |

(Doorway 17 is a cousin of 14's storage path: nodes "get onto a canvas" by editing that canvas's JSON in IndexedDB, not by calling the store. `duplicateActiveCanvas` ([controller.ts:180](../../src/state/controller.ts#L180)) is similar — it `serialize()`s the open canvas into a brand-new `CanvasDoc`, saves it, and opens it; the nodes appear on the copy through `loadDoc`, row 15.)

### 3.2 Doorway → command (Phase 2)

Since Phase 2 the UI never calls the functions in the table above directly: every button, menu row and key **dispatches a command** (`dispatch("gen.run", { genId })`) and the command's handler — one line in `src/commands/defs/*.ts` — calls the function. The functions did not change. Chapter 17 explains the bus; `docs/handbook/command-catalog.md` lists every command with its parameters. `tests/commandGate.test.ts` fails if a `.tsx` file calls a doorway function again.

| # | Doorway | Command(s) |
| --- | --- | --- |
| 1, 2 | OS / browser drop | `canvas.ingestFiles { files, origin? }` |
| 3 | Import button | `canvas.importViaPicker { originClient? }` (opens the native picker inside; hidden from agents) |
| 4a, 4b | Dock generator click / drag | `canvas.addGenerator { kind, pos? }` |
| 5a, 5b | Text note | `canvas.addTextNote { pos? }` |
| 6 | (removed + button) | `gen.newGeneratorFrom { sourceId, kind }` — the functions live on as a command |
| 7, 8 | Run | `gen.run { genId }` (returns as soon as the cards exist) |
| 9a | Blue ref input | `gen.addReferenceUploads { genId }` (picker inside; hidden from agents) |
| 9b | Frame slots 1 / 2 | `gen.setFrameUpload { genId, slot }` |
| 10a | Ctrl+C / Ctrl+V | `canvas.copySelection` / `canvas.pasteGraph { which, at? }` (the Ctrl+V chooser `pasteAt` stays keyboard-side) |
| 10b | Ctrl+D | `canvas.duplicateSelection { nodeIds? }` |
| 11 | Prompts double-click | `prompts.sendImageToCanvas { promptId, imageId, versionId? }` |
| 12a | Library "Add to canvas" | `library.addItemToCanvas { itemId }` |
| 12b | Library frame / ingredient rows | `library.assignItemFrame { itemId, slot }` (→ `assignFrameFromSpec`; also `gen.assignFrameFromSpec { spec, slot }` for any image) |
| 12c | Canvas "Set start/end frame" | `gen.assignFrame { sourceId, slot }` |
| 12d | Screenshot placement | `library.screenshotToCanvas { itemId, sourceItemId, name, width, height }` — the grab + ingest stays UI-side (needs a live `<video>`); only the node insert is a command |
| 13 | "→ Video gen …" rows | `gen.spawnFrameGenerators { imageIds, slot }` / `gen.spawnIngredientGenerators { imageIds, kind, mode }` |
| 14 | Build canvases | `docs.buildCanvases { docId }` — emits `canvas.changed` per canvas; refuses documents of another project |
| 15 | Open / switch canvas | `workspace.switchCanvas { canvasId }`, `workspace.createCanvas`, `workspace.duplicateCanvas`, `workspace.jumpToCanvas { index }`, `workspace.cycleCanvas { dir }` |
| 16 | Ctrl+Z / Ctrl+Shift+Z | `canvas.undo` / `canvas.redo` (`undo: "none"` — they ARE the undo) |
| 17 | Safe / purge delete | `workspace.deleteCanvas { mode }` — safe is refused on a single-canvas project (`SINGLE_CANVAS`) and picks its neighbour inside the project (decision D1) |
| — | Connect, delete edge, delete nodes, rename, settings pills, prompt commit, append to prompts, pile ops, rearrange | `canvas.connect`, `canvas.deleteEdge`, `canvas.deleteNodes`, `canvas.renameNode`, `canvas.setNodeParams`, `canvas.commitPrompt`, `canvas.appendPrompts`, `gen.togglePick/toggleLike/expandStack/expandBatch/recollapseBatch/deleteUnpicked/expandRefs/collapseRefs`, `gen.rearrange` |

Still direct by design (listed in `docs/handbook/commands.md` → *I12 scope*): background hydration and status patches, selection-only mutates, drag-start snapshots, per-keystroke text-note edits, and pure UI state (fullscreen, prompt picker open, rename bar open).

Two doorways that used to sit in the code but were **never reachable** — `GalleryDock.addToCanvas` (the `GalleryDock` component was never mounted) and everything in `imageGenFeature.ts` (no file in `src/` imported it) — were removed in Phase 0 together with the `PlusButton` of row 6. §8 has the details.

---

## 4. Step by step: what happens when… (the traces)

Every trace below ends at "the common tail" (§4.10), so I write the tail once and refer to it.

### 4.1 Life of an Explorer drop (doorway 1) — and the browser-mode drop (doorway 2)

You drag `clip_012.mp4` and `photo.png` from Explorer onto the app window.

1. **Tauri fires a drag-drop event.** [`listenForOsFileDrops`](../../src/platform/platform.ts#L77) was registered by `FlowCanvas` at mount ([FlowCanvas.tsx:376-398](../../src/canvas/FlowCanvas.tsx#L376)). In Tauri mode it calls `getCurrentWebview().onDragDropEvent(...)` ([platform.ts:81-82](../../src/platform/platform.ts#L81)); it ignores everything except `type === "drop"`. Tauri reports a *physical* pixel position, so the code divides by `devicePixelRatio` to get CSS pixels ([platform.ts:84-86](../../src/platform/platform.ts#L84)). Each path becomes a `DroppedFile` `{ path, name, ephemeral: false }` ([platform.ts:87-91](../../src/platform/platform.ts#L87); the type is at [types.ts:177-181](../../src/types.ts#L177)).
   *Browser mode:* there is no Tauri, so the same function instead listens to the window's HTML5 `dragover`/`drop` events ([platform.ts:104-120](../../src/platform/platform.ts#L104)) and makes `{ path: URL.createObjectURL(f), name, ephemeral: true }`. Everything after this step is identical; the only difference is `ephemeral: true`, which shows as a "session" badge on the card ([AssetNode.tsx:99](../../src/canvas/nodes/AssetNode.tsx#L99)).
2. **Screen point → canvas point.** The `FlowCanvas` callback calls `rf.screenToFlowPosition(client)` and passes the result as `origin` to [`ingestFiles(files, origin)`](../../src/state/controller.ts#L405) ([FlowCanvas.tsx:396](../../src/canvas/FlowCanvas.tsx#L396)).
3. **Filter non-media.** [`filterMedia`](../../src/platform/platform.ts#L33) keeps files whose extension is in `VIDEO_EXT`/`IMAGE_EXT` ([format.ts:11-12](../../src/utils/format.ts#L11)); if anything was dropped that is not media you get a toast "N non-media files ignored" ([controller.ts:314-306](../../src/state/controller.ts#L314)). If nothing is left, stop.
4. **Placeholders appear instantly.** [`addAssetPlaceholders(kept, origin)`](../../src/state/canvasStore.ts#L239) does, in order: take **one** undo snapshot ([line 231](../../src/state/canvasStore.ts#L241)); compute positions with [`gridPositions(files.length, origin)`](../../src/media/gridPlace.ts#L12) ([line 232](../../src/state/canvasStore.ts#L242)); collect the paths already on the canvas so repeats get `dup: true` ([lines 233-237, 249](../../src/state/canvasStore.ts#L243)); build one node per file ([lines 239-253](../../src/state/canvasStore.ts#L249)); `set({ nodes: [...s.nodes, ...nodes], rev: s.rev + 1 })` ([line 254](../../src/state/canvasStore.ts#L264)). The exact node object is:
   ```ts
   { id: newId("asset"),            // e.g. "asset_lx3k9q_a8b2c1"
     type: "asset",
     position: spots[i],            // from gridPositions
     data: { path, name, kind: "video" /* corrected in step 6 */, status: "processing",
             ephemeral, origin: "uploaded", dup: true|undefined },
     width: 170, height: 236 }
   ```
   It returns `[{ nodeId, file }]` so the caller can match jobs to cards. **What you see:** one grey card per file with a spinner and the file name ([AssetNode.tsx:57-62](../../src/canvas/nodes/AssetNode.tsx#L57)), laid out in a grid of up to 8 columns centred on where you let go.
5. **Busy counter.** `workPending(created.length, "ingest")` ([controller.ts:338](../../src/state/controller.ts#L338)) announces a synchronous `work.pendingChanged` event; the appStore adapter turns it into `queuePending`, which makes the status bar say "processing N…" ([StatusBar.tsx:14](../../src/canvas/StatusBar.tsx#L14)) and hides the empty-canvas hint ([EmptyHint.tsx:8](../../src/canvas/EmptyHint.tsx#L8)).
6. **Fix the kind, queue the probe.** [`enqueueProbe(created)`](../../src/state/controller.ts#L341): for each card it first calls `hydrateAsset(nodeId, { kind })` with the kind from the file name ([line 264-266](../../src/state/controller.ts#L273)) — the comment says why: "the grid was built kind-blind". Then it pushes a job onto `queue`, an [`IngestQueue(2)`](../../src/state/controller.ts#L261): at most two probes run at once ([ingestQueue.ts:31-45](../../src/media/ingestQueue.ts#L31), the `pump()` loop); the rest wait in `waiting`. Since Phase 4 each probe is also an `ingest.probe` run in the kernel registry ([controller.ts:301](../../src/state/controller.ts#L301)) — it shows in the Processes tab, it is not cancellable, and it finishes `done` or `failed` with the probe outcome.
7. **The probe job runs (async, off the main flow).** [controller.ts:341-400](../../src/state/controller.ts#L341): `toMediaSrc(path, ephemeral)` turns a Windows path into an `asset://`-style URL the webview can load ([platform.ts:22-25](../../src/platform/platform.ts#L22)); [`probeAndPoster(src, kind)`](../../src/media/probe.ts#L113) opens the file off-screen and returns width, height, duration, a poster JPEG and an average colour (chapter 08 explains the probe). The poster is saved under `poster:<nodeId>` with `getStorage().setPoster` and pre-registered as an object URL with `primePosterUrl` ([lines 273-275](../../src/state/controller.ts#L282)).
8. **Hydrate.** [`hydrateAsset(nodeId, { status: "ready", durationSec, width, height, posterKey, avgColor }, size)`](../../src/state/controller.ts#L287) where `size` is `{272×189}` for landscape or `{172×330}` for portrait ([lines 276-277](../../src/state/controller.ts#L285)). `hydrateAsset` ([canvasStore.ts:268-270](../../src/state/canvasStore.ts#L268)) merges the patch into `data`, sets the node's `width/height`, bumps `rev` — and takes **no snapshot** (the header comment at [canvasStore.ts:6-9](../../src/state/canvasStore.ts#L6) says why: hydration "is background data arriving, not a user action"). On failure the card gets `status: "error", error: message` ([line 293](../../src/state/controller.ts#L302)). Either way `bumpQueue(-1)` runs in `finally` ([line 296](../../src/state/controller.ts#L305)). **What you see:** the spinner card becomes a thumbnail with the duration badge and "uploaded" flag ([AssetNode.tsx:71-105](../../src/canvas/nodes/AssetNode.tsx#L71)), or a red card with the reason in the tooltip ([lines 64-69](../../src/canvas/nodes/AssetNode.tsx#L64)).
9. **Common tail** (§4.10): React Flow re-renders after step 4 and again after step 8; the autosave timer fires 500 ms after the last `rev` bump.

*What is async here:* steps 1-6 are synchronous (the cards exist before this function returns). Steps 7-8 are queued, two at a time. *What is undoable:* one Ctrl+Z removes all the placeholders from that drop (the snapshot in step 4); hydration never adds undo steps.

### 4.2 Life of the Import button (doorway 3)

1. Click the upload icon in the dock ([DockBar.tsx:56-86](../../src/canvas/DockBar.tsx#L56)). It calls [`importViaPicker(screenCenter(), p => rf.screenToFlowPosition(p))`](../../src/state/controller.ts#L324).
2. [`pickMediaFiles`](../../src/platform/platform.ts#L39) opens the native multi-file dialog (Tauri, [lines 40-50](../../src/platform/platform.ts#L40)) or a hidden `<input type=file>` (browser, [lines 52-66](../../src/platform/platform.ts#L52)). This is `await`ed — nothing happens until you confirm.
3. If you picked anything, `ingestFiles(files, screenToFlow(originClient))` ([controller.ts:326](../../src/state/controller.ts#L326)) — from here it is exactly §4.1 steps 3-9, with the grid centred on the middle of the screen instead of a drop point.

### 4.3 Life of a dock click and a dock drag (doorways 4a/4b) and the text note (5a/5b)

The dock buttons for generators do not use a normal `onClick`. They use `onPointerDown={(e) => startDockDrag(kind, e, () => addAtCenter(kind))}` ([DockBar.tsx:38, 68](../../src/canvas/DockBar.tsx#L38)). The reason is in the header of [dockDrag.ts:1-8](../../src/canvas/dockDrag.ts#L1): Tauri's OS-drop handler "swallows HTML5 drag events inside WebView2 on Windows", so the dock implements its own drag with plain pointer events and a ghost element.

1. [`startDockDrag`](../../src/canvas/dockDrag.ts#L15) captures the pointer (*pointer capture*: `setPointerCapture` makes the button keep receiving `pointermove`/`pointerup` events even after the cursor has left it, so the drag cannot be "lost" half-way across the screen) and remembers the start point ([lines 16-19](../../src/canvas/dockDrag.ts#L16)).
2. On every move past 5 px ([`CLICK_DISTANCE`](../../src/canvas/dockDrag.ts#L13)) it creates (once) a `div.dock-ghost` with the text "+ Image Gen"/"+ Video Gen" and moves it under the cursor ([lines 22-36](../../src/canvas/dockDrag.ts#L22)).
3. On pointer-up ([lines 38-55](../../src/canvas/dockDrag.ts#L38)): remove the ghost; if the total movement is under 5 px it was a *click* → call `onClick` → [`addAtCenter`](../../src/canvas/DockBar.tsx#L14) → `addGenNode(kind, rf.screenToFlowPosition(screenCenter()))`. Otherwise, only if the element under the cursor is inside `.react-flow` ([line 52](../../src/canvas/dockDrag.ts#L52)), → `addGenNode(kind, rf.screenToFlowPosition({x, y}))` at the release point ([line 53](../../src/canvas/dockDrag.ts#L53)). Dropping on a panel does nothing.
4. [`addGenNode`](../../src/state/canvasStore.ts#L209) takes a snapshot, builds the node, `set`s it, returns its id. The object:
   ```ts
   { id: newId(kind),                       // "imageGen_…" or "videoGen_…"
     type: kind,
     position: cascadeFrom(pos, get().nodes), // nudged 32 px down-right while a node's corner is within 24 px
     data: kind === "imageGen"
       ? { prompt: "", model: "nano-banana-2", aspect: "9:16", batch: 1 }
       : { prompt: "", videoModel: "omni-flash", mode: "frames", durationSec: 8, batch: 1 },
     width: 380 }
   ```
   The comment at [line 202](../../src/state/canvasStore.ts#L215) explains the defaults: "both generators carry their settings from birth". **What you see:** a generator card with an empty prompt box, Run button and the settings pill ([ImageGenNode.tsx:93-220](../../src/canvas/nodes/ImageGenNode.tsx#L93), [VideoGenNode.tsx:128-320](../../src/canvas/nodes/VideoGenNode.tsx#L128)).

The **text note** button ([DockBar.tsx:26-46](../../src/canvas/DockBar.tsx#L26)) and the pane right-click menu item "Add text note" ([FlowCanvas.tsx:448-474](../../src/canvas/FlowCanvas.tsx#L448)) both call [`addTextNode(pos)`](../../src/state/canvasStore.ts#L223): snapshot, then `{ id: newId("text"), type: "text", position: cascadeFrom(pos, nodes), data: { text: "" }, selected: true }` and every other node is deselected ([line 223](../../src/state/canvasStore.ts#L233)). The right-click path goes through the generic context menu: `useApp.getState().openCtxMenu({x, y, items})` ([appStore.ts:156](../../src/state/appStore.ts#L156)) stores the menu; [`ContextMenu`](../../src/canvas/ContextMenu.tsx#L41) renders it at `menu.x/menu.y`; clicking a row closes the menu and calls `item.run()` ([ContextMenu.tsx:15-18](../../src/canvas/ContextMenu.tsx#L15)). Typing into the note calls `updateNodeData(id, { text })` on every keystroke ([TextNode.tsx:35](../../src/canvas/nodes/TextNode.tsx#L35)) — no snapshot per keystroke.

### 4.4 Life of a Run click (doorways 7 and 8)

You type a prompt on an image generator, set 3×, press **Run** ([ImageGenNode.tsx:127](../../src/canvas/nodes/ImageGenNode.tsx#L127) → `generateImages(id)`).

1. [`generateImages(genId)`](../../src/plugins/gen-kit/genFeature.ts#L190) reads the generator's settings with defaults from [models.ts](../../src/plugins/gen-kit/catalog.ts#L41): `model`, `aspect`, `batch`, `prompt` ([lines 193-197](../../src/plugins/gen-kit/genFeature.ts#L193)).
2. **Where the cards go:** `card = ASPECT_CARD[aspect]` ([models.ts:52-58](../../src/plugins/gen-kit/catalog.ts#L52), e.g. 9:16 → 176×313) and [`batchPositions(gen, batch, card)`](../../src/plugins/gen-kit/genFeature.ts#L177): the column's x is [`batchColumnX(gen.right, batchIndex, card.w)`](../../src/canvas/autoLayout.ts#L48) = `genRight + RESULT_GAP_X + batchIndex·(columnW + BATCH_GAP_X)` — so a second Run lands one column further right — and the y's come from [`columnLayout`](../../src/canvas/autoLayout.ts#L24) centred on the generator's vertical centre.
3. **Build N nodes** ([lines 201-215](../../src/plugins/gen-kit/genFeature.ts#L201)), all sharing one `batchId = newId("batch")`:
   ```ts
   { id: newId("genimg"), type: "genImage", position: pos, width: card.w, height: card.h,
     data: { status: "queued", genId, batchId, prompt, model, aspect,
             name: resultName(gen, prompt, "image", i), picked: false } }
   ```
   (`resultName` at [line 151](../../src/plugins/gen-kit/genFeature.ts#L151) uses the document label "P1-L1 - …" if the generator carries one, else the first 26 chars of the prompt, else "image 1".) Videos are the same with `type: "genVideo"`, id prefix `genvid`, and `videoModel, durationSec` instead of `model, aspect` ([lines 270-282](../../src/plugins/gen-kit/genFeature.ts#L270)).
4. **Insert as ONE undo step.** [`insertBatch(genId, created)`](../../src/plugins/gen-kit/genFeature.ts#L166) stamps each node with a `seq` number (stable creation order — the comment at [lines 72-74](../../src/plugins/gen-kit/genFeature.ts#L72) explains piles reorder the array for paint order, so layout must never trust array position), builds one [`resultEdge(genId, n.id)`](../../src/canvas/edgeRules.ts#L90) per node (`{ kind: "result", deletable: false }`, from handle `out` to handle `in`), and calls `mutate(draft => ({ nodes: [...draft.nodes, ...stamped], edges: [...draft.edges, ...newEdges] }))` — the default `mutate` **takes a snapshot**, so one Ctrl+Z removes all N cards and their edges. Then `requestAnimationFrame(() => refreshEdges())` ([line 173](../../src/plugins/gen-kit/genFeature.ts#L173); `requestAnimationFrame` runs a callback right before the browser's next screen repaint, i.e. "one frame later") — see §8 for why — and `bumpQueue(N)`. **What you see:** N cards with a clock icon saying "Queued" and the model name ([GenImageNode.tsx:44-49](../../src/canvas/nodes/GenImageNode.tsx#L44)), each connected to the generator by a non-deletable line.
5. **Jobs run (async).** For each card ([lines 218-248](../../src/plugins/gen-kit/genFeature.ts#L218)) `generateImage(...)` from the engine is awaited (chapter 09). `onStatus("generating")` → `updateNodeData(n.id, { status: "generating" })` → the card shows a spinner "Generating…" ([GenImageNode.tsx:50-55](../../src/canvas/nodes/GenImageNode.tsx#L50)). On success the bytes go to `getStorage().setPoster("genimg:<id>", blob)`, the object URL is primed, and `updateNodeData(n.id, { status: "ready", blobKey, width, height, avgColor })` ([lines 230-239](../../src/plugins/gen-kit/genFeature.ts#L230)) → the picture appears with a "generated" flag, ♥ and the select check ([GenImageNode.tsx:62-113](../../src/canvas/nodes/GenImageNode.tsx#L62)). On failure `{ status: "failed", error }` ([line 244](../../src/plugins/gen-kit/genFeature.ts#L244)) → red "Failed" card with the reason. None of these `updateNodeData` calls snapshot ([canvasStore.ts:84-84](../../src/state/canvasStore.ts#L84)).
6. When **all** jobs settle, `rearrange([genId])` ([line 251](../../src/plugins/gen-kit/genFeature.ts#L251)) tidies the generator's section (chapter 10).
7. Common tail after steps 4, 5 and 6.

The test at [tests/genFeature.test.ts:42-65](../../tests/genFeature.test.ts#L42) checks exactly this: `batch` nodes, all `ready`, each with a `result` non-deletable edge, all to the right of the generator.

### 4.5 Life of a reference upload (doorways 9a/9b)

**9a — ingredients.** Click the blue input on a generator ([ImageGenNode.tsx:204-218](../../src/canvas/nodes/ImageGenNode.tsx#L204): the `Handle` with `id="ref"` has an `onClick` → `addRefUploads(id)`; the `e.stopPropagation()` keeps the click from bubbling up to the card, so FlowCanvas's `onNodeClick` does not also fire — my reading; the code has no comment. Dragging *from* the handle still starts a normal React Flow connection, because that begins on pointer-down, not on click).

1. [`addRefUploads(genId)`](../../src/plugins/gen-kit/genFeature.ts#L473) asks [`allowedRefKinds`](../../src/plugins/gen-kit/genFeature.ts#L464) what this generator accepts (images only, or images + videos when the video model is Omni Flash in Ingredients mode — [`videoRefsAllowed`](../../src/plugins/gen-kit/catalog.ts#L128)), opens the picker ([line 477](../../src/plugins/gen-kit/genFeature.ts#L477)), drops files of the wrong kind with a toast ([lines 478-485](../../src/plugins/gen-kit/genFeature.ts#L478)).
2. It computes the **whole** left column: existing references (frame slots first, then ingredients, via [`leftColumnNodes`](../../src/plugins/gen-kit/genFeature.ts#L329)) plus one 172×330 slot per new file, laid out with `columnLayout(sizes, geo.centerY, { rightEdgeX: geo.left − REF_GAP_X })` ([lines 488-495](../../src/plugins/gen-kit/genFeature.ts#L488)).
3. It moves the existing references to the top of that column with `mutate(…, { snapshot: false })` ([lines 497-508](../../src/plugins/gen-kit/genFeature.ts#L497)).
4. **New placeholders:** `addAssetPlaceholders(files, {x:0,y:0}, positions.slice(existing.length))` ([lines 511-513](../../src/plugins/gen-kit/genFeature.ts#L511)) — here the third argument supplies explicit positions, so `gridPositions` is skipped ([canvasStore.ts:242](../../src/state/canvasStore.ts#L242)). This is where the snapshot is taken.
5. **Wire them in:** one [`refEdge(c.nodeId, genId)`](../../src/canvas/edgeRules.ts#L104) per placeholder (`{ kind: "ref", deletable: true }`, `out` → `ref`), added with `mutate(…, { snapshot: false })` while also un-hiding any piled ref edges ([lines 514-528](../../src/plugins/gen-kit/genFeature.ts#L514)); then `updateNodeData(genId, { refsCollapsed: false })`, `bumpQueue`, and [`enqueueProbe(created)`](../../src/state/controller.ts#L341) — the *same* probe pipeline as a drop ([line 531](../../src/plugins/gen-kit/genFeature.ts#L531); the comment at [controller.ts:266-260](../../src/state/controller.ts#L266) says `enqueueProbe` is exported precisely so this reuse is possible).
6. **What you see:** spinner cards in a neat column to the left of the generator, each already wired with a deletable line; they hydrate one by one; the generator's chip changes to "N refs".

**9b — a frame slot.** Click slot **1** or **2** on a video generator in frames mode ([VideoGenNode.tsx:285-318](../../src/canvas/nodes/VideoGenNode.tsx#L285) → `setFrameUpload(id, "first"|"last")`). [`setFrameUpload`](../../src/plugins/gen-kit/genFeature.ts#L535) accepts only the first *image* picked ([line 539](../../src/plugins/gen-kit/genFeature.ts#L539)), computes two fixed 172×330 slots left of the generator ([lines 547-554](../../src/plugins/gen-kit/genFeature.ts#L547)), calls `addAssetPlaceholders([image], {x:0,y:0}, [pos])` (snapshot), then replaces any existing edge in that slot with `refEdge(nodeId, genId, slot)` whose target handle is `frameFirst`/`frameLast` ([lines 558-565](../../src/plugins/gen-kit/genFeature.ts#L558)), and queues the probe. **What you see:** a spinner card in slot 1 or 2, the slot handle turns "filled", the chip says "1✓ 2·".

### 4.6 Life of a paste and a duplicate (doorways 10a/10b)

**Ctrl+C.** [useShortcuts.ts:86-50](../../src/shortcuts/useShortcuts.ts#L86): when the key matches the rebindable action `canvas.copy` (default `Ctrl+C`, [keymap.ts:233](../../src/shortcuts/keymap.ts#L233), matched by [`matchesKey`](../../src/shortcuts/keymap.ts#L317)), call [`copySelection`](../../src/canvas/clipboard.ts#L51). It stores **two** readings in the module variable `clip` ([clipboard.ts:22](../../src/canvas/clipboard.ts#L22)): `selection` = exactly the selected nodes and the edges between them ([`subgraph`](../../src/canvas/clipboard.ts#L44)), and `workflow` = every node reachable from the selection through edges in any direction ([`workflowClosure`](../../src/canvas/clipboard.ts#L25)). Nothing is written to the OS clipboard; this is an in-memory, in-app clipboard.

**Ctrl+V.** [useShortcuts.ts:71-55](../../src/shortcuts/useShortcuts.ts#L71) → [`pasteAt({...lastMouse})`](../../src/canvas/clipboard.ts#L113) (`lastMouse` is kept up to date by [mouseTracker.ts](../../src/canvas/mouseTracker.ts#L2)):

1. Convert the mouse point to flow coordinates ([line 114](../../src/canvas/clipboard.ts#L115)).
2. If the workflow reading is not bigger than the selection, paste the selection directly; otherwise open a context menu with two rows "Paste selection (N)" / "Paste whole workflow (M)" ([lines 115-125](../../src/canvas/clipboard.ts#L116)).
3. [`pasteGraph(which, at)`](../../src/canvas/clipboard.ts#L64): make a fresh id for every node with `newId(n.type)` ([line 67](../../src/canvas/clipboard.ts#L68)); compute `dx, dy` so the group's top-left lands at the mouse ([lines 69-72](../../src/canvas/clipboard.ts#L70)); copy each node with the new id, shifted position, `selected: true`; **remap** `data.genId` / `data.batchId` to the new ids if their owner was copied too, otherwise delete those fields ([lines 77-83](../../src/canvas/clipboard.ts#L78) — so a pasted result card is not "owned" by a generator that did not come along); copy edges with new ids and remapped endpoints ([lines 92-97](../../src/canvas/clipboard.ts#L93)).
4. `store.snapshot()` then `mutate(…, { snapshot: false })` that deselects everything else and appends the clones ([lines 99-107](../../src/canvas/clipboard.ts#L100)). One undo step. A line is logged to the Terminal ([line 108](../../src/canvas/clipboard.ts#L109)).

**Ctrl+D.** [keymap.ts:150-125](../../src/shortcuts/keymap.ts#L150) → [`duplicateSelected`](../../src/state/canvasStore.ts#L309): snapshot; deep-copy each selected node with `structuredClone` (a built-in browser function that makes a full, independent copy of a plain object), a new id, `selected: true`, and position `+ DUPLICATE_OFFSET` (28 px) on both axes ([lines 305-314](../../src/state/canvasStore.ts#L315)); copy only edges whose both ends are in the selection, remapped ([lines 316-324](../../src/state/canvasStore.ts#L326)); `set` with originals deselected ([lines 325-329](../../src/state/canvasStore.ts#L335)). Unlike paste, duplicate does **not** remap `genId`/`batchId` inside `data` — the clone keeps pointing at the original generator. [tests/history.test.ts:41-66](../../tests/history.test.ts#L41) checks that the cloned edge connects the clones. I found **no "Duplicate" item in any context menu** ([FlowCanvas.tsx:312-389](../../src/canvas/FlowCanvas.tsx#L312) has Delete and Rearrange but not Duplicate); Ctrl+D is the only way.

### 4.7 Life of "send this image to the canvas" from the Prompts tab (doorway 11) and the Library panel (doorway 12a)

**Prompts.** Double-click an example image tile ([PromptsView.tsx:184](../../src/prompts/PromptsView.tsx#L184)) → [`sendPromptImageToCanvas(img, promptTitle)`](../../src/prompts/canvasOut.ts#L12): it reads the screen centre in flow coords ([lines 13-16](../../src/prompts/canvasOut.ts#L13)), then one `mutate` (default → snapshot) that deselects everything and appends:
```ts
{ id: newId("asset"), type: "asset", position: { x: center.x − 88, y: center.y − 155 }, selected: true,
  data: { path: "", blobKey: img.blobKey, posterKey: img.blobKey, name: promptTitle,
          kind: "image", status: "ready", width: img.width, height: img.height, origin: "uploaded" } }
```
Note: there is **no file path** — the image bytes already live in the poster store under the prompt image's `blobKey`, so the asset points at that key and is born `ready` (no probe needed). Then `setView("canvas")` and a toast "Copied to canvas" ([lines 41-42](../../src/prompts/canvasOut.ts#L41)). No width/height on the node itself, so React Flow measures it from the rendered card.

**Library panel (the rail on the right).** Double-click an item or pick "Add to canvas" in its menu ([ToolsRail.tsx:75-143](../../src/canvas/ToolsRail.tsx#L75)) → [`addItemToCanvas(item)`](../../src/library/canvasIn.ts#L36): builds a [`FrameSpec`](../../src/canvas/frameAssign.ts#L61) from the item ([`specOf`](../../src/library/canvasIn.ts#L17) — the absolute path is found by walking the item's `locations` against the library roots), sizes the card to 300 px tall with the item's aspect ratio ([lines 43-45](../../src/canvas/ToolsRail.tsx#L43)), positions it at the screen centre through `cascadeFrom` ([lines 46-49](../../src/canvas/ToolsRail.tsx#L46)), `snapshot()`, then `mutate(…, {snapshot:false})` appending:
```ts
{ id: newId("asset"), type: "asset", position: pos, width: w, height: 300, selected: true,
  data: { kind: "image"|"video", status: "ready", libraryItemId: item.id, name, path, blobKey: item.mediaBlobKey,
          posterKey: item.posterKey, width, height, durationSec } }
```
So the answer to "does the Library add a *root* node or an *asset*?" is: **an ordinary `asset` node, born `ready`, that remembers its Library twin in `data.libraryItemId`**. That stamp is what lets a later double-click open the Library editor directly ([openMediaEditor.ts:45-48](../../src/canvas/openMediaEditor.ts#L45)). (`canvasBridge.ts` is the *other* direction — see §5.)

### 4.8 Life of "Set start frame" / "Add as ingredient" (doorways 12b/12c) and "→ Video gen" from an image (doorway 13)

These three make *generators* or *clones* from existing media, and they do it with explicit position formulas instead of `cascadeFrom`.

**12b/12c — per-generator clones.** Both [`assignFrame(sourceId, slot)`](../../src/canvas/frameAssign.ts#L16) (source is a node already on the canvas; reached from the canvas right-click menu "Set start frame"/"Set end frame" at [FlowCanvas.tsx:150-164](../../src/canvas/FlowCanvas.tsx#L150)) and [`assignFrameFromSpec(spec, slot)`](../../src/canvas/frameAssign.ts#L73) (source may be a Library item; reached from the Library panel menu at [ToolsRail.tsx:80-148](../../src/canvas/ToolsRail.tsx#L80)) live in `src/canvas/frameAssign.ts` (moved there verbatim from the retired `LeftPanel.tsx` in Phase 0) and need **selected video generators** (toast otherwise, [lines 21-24](../../src/canvas/frameAssign.ts#L21)). For every selected gen they: remove the previous edge in that slot and, if its source was itself a dock-made clone (`data.frameClone`), remove that node too ([lines 31-40](../../src/canvas/frameAssign.ts#L31)); push a **new clone node** at `{ x: gen.x − 216, y: gen.y − 4 (first) / +156 (last) / +316 (ingredient) }` with `data.frameClone: true` ([lines 42-50](../../src/canvas/frameAssign.ts#L42), [97-118](../../src/canvas/frameAssign.ts#L97)); push a `refEdge(clone.id, gen.id, slot)` ([line 51](../../src/canvas/frameAssign.ts#L51), [119](../../src/canvas/frameAssign.ts#L119)). All inside one `snapshot()` + `mutate(…,{snapshot:false})`, followed by `refreshEdges()` on the next frame. The file header ([frameAssign.ts:1-7](../../src/canvas/frameAssign.ts#L1)) gives the reason for cloning: "one popular frame never fans a dozen edges across the canvas".

**13 — spawn generators from selected images.** Right-click an image asset; the menu offers "→ Video gen · START frame", "… END frame", "… ingredient", "→ Image gen · ingredient" (one image) or the "Each of N…/All → ONE…" family (several) ([FlowCanvas.tsx:329-371](../../src/canvas/FlowCanvas.tsx#L329)). [`spawnFrameGens(imageIds, slot)`](../../src/canvas/spawnGens.ts#L18) makes one `videoGen` per image at `{ x: img.x + width + 70, y: img.y }` plus a slot edge ([lines 31-40](../../src/canvas/spawnGens.ts#L27)); [`spawnIngredientGens(imageIds, kind, per)`](../../src/canvas/spawnGens.ts#L46) makes one generator per image or one for all, to the right of the group's right edge ([lines 58-70](../../src/canvas/spawnGens.ts#L55)), with a `ref` edge from each image. Both do `snapshot()` + `mutate(…,{snapshot:false})`, then `refreshEdges()` next frame and a toast. **Read §8 before trusting the `data` these nodes get** — the model ids written there do not match the rest of the app.

### 4.9 Life of "Build canvases" (doorway 14) and of opening a canvas (doorways 15/16)

**Build canvases.** The button in the Documents tab ([DocsView.tsx:816-827](../../src/docs/DocsView.tsx#L816)) lazy-imports `canvasBuilder` (a *lazy import*, `import("./canvasBuilder")`, loads that module only when the button is clicked instead of at start-up) and calls [`buildDocCanvases(doc)`](../../src/docs/canvasBuilder.ts#L269). It builds **two** canvases named `"{doc} · UGC"` and `"{doc} · B-Rolls"` in the document's project (header comment [lines 1-15](../../src/docs/canvasBuilder.ts#L1)):

1. [`ugcSpecs(doc)`](../../src/docs/canvasBuilder.ts#L43) turns every line into `{ lineId, label: "H1-L2", lineText, prompt, durationSec, videoModel }`; [`brollSpecs`](../../src/docs/canvasBuilder.ts#L76) turns every b-roll mark into either `{ kind: "clip", markId, path, blobKey, posterKey, … }` (a Library clip was assigned) or `{ kind: "gen", markId, prompt }`.
2. [`upsertCanvas(doc, suffix, reconcile)`](../../src/docs/canvasBuilder.ts#L229) finds the canvas by project + name. **Two paths:** if that canvas is the one open right now, it reconciles the *live* nodes and writes them with `canvasStore.getState().mutate(d => ({ nodes: r.nodes, edges: d.edges }))` (default → snapshot → undoable) then `await saveNow()` ([lines 240-246](../../src/docs/canvasBuilder.ts#L240)). Otherwise it loads (or creates) the `CanvasDoc`, reconciles `target.nodes`, and calls `storage.saveCanvas(...)` directly — **`canvasStore` is never touched**, so there is no snapshot and no `rev` bump ([lines 248-266](../../src/docs/canvasBuilder.ts#L248)). New canvases are appended to the index order ([lines 262-265](../../src/docs/canvasBuilder.ts#L303)).
3. [`reconcileUgc`](../../src/docs/canvasBuilder.ts#L115) keys existing `videoGen` nodes by `data.lineId`; removes gens whose line is gone; updates prompt/duration/model in place when changed (untouched lines stay "byte-identical", [line 135](../../src/docs/canvasBuilder.ts#L135)); and **adds** one node per new line ([lines 139-150](../../src/docs/canvasBuilder.ts#L167)):
   ```ts
   { id: newId("videoGen"), type: "videoGen", width: 380,
     position: freeSpot({ x: 90, y: 90 + i * 360 }, next),
     data: { prompt, videoModel, mode: "frames", durationSec, batch: 1, lineId, label, lineText } }
   ```
   [`reconcileBroll`](../../src/docs/canvasBuilder.ts#L154) does the same keyed by `data.markId`, adding either `{ type: "imageGen", width: 380, data: { prompt, model: "nano-banana-2", aspect: "9:16", batch: 1, markId } }` or `{ type: "asset", width: 176, height: 313, data: { kind, name, path, blobKey, posterKey, status: "ready", durationSec, width, height, markId } }` at `freeSpot({ x: 90, y: 90 + i * 380 })` ([lines 190-223](../../src/docs/canvasBuilder.ts#L190)). A mark that flips from clip to gen (or back) is dropped and re-added ([lines 184-186](../../src/docs/canvasBuilder.ts#L223)).
4. `await refreshTabs()` so the new canvases show in the tab strip ([line 274](../../src/docs/canvasBuilder.ts#L289); the comment says "without this the new canvases exist but stay invisible"), then a summary string "UGC: +a ~u −r · B-Rolls: …" goes to the Terminal and a toast.

The stamps (`lineId`, `markId`, `label`, `lineText`) are what make rebuilds *idempotent* (pressing the button twice gives the same canvas as pressing it once — nothing is duplicated) and what the lines navigator uses to jump to a node ([LinesNav.tsx:33-42](../../src/canvas/LinesNav.tsx#L33)) and what `resultName` uses to name takes ([genFeature.ts:151-155](../../src/plugins/gen-kit/genFeature.ts#L151)).

**Opening a canvas (15).** [`openCanvas(id)`](../../src/state/controller.ts#L147): `storage.loadCanvas(id)` → [`migrateDoc`](../../src/storage/migrations.ts#L20) (widens old generator widths, strips `zIndex`, marks results that were still `queued`/`generating` as `failed` with "Interrupted…" at [lines 38-45](../../src/storage/migrations.ts#L40), fills `seq`, normalises edges) → [`loadDoc(doc)`](../../src/state/canvasStore.ts#L353) which sets `nodes`, `edges`, `viewport`, **`past: [], future: [], rev: 0`** — so switching canvases throws away the undo history — then `lastSavedRev = 0` and `getRf()?.setViewport(doc.viewport)` ([controller.ts:154-154](../../src/state/controller.ts#L154)). This is not "adding" but it is how every saved node reappears: React Flow simply receives a new `nodes` array and draws each through `nodeTypes`. Because `rev` is 0 and `lastSavedRev` is 0, nothing is saved until the first real change.

**Undo/redo (16).** [`undo`](../../src/state/canvasStore.ts#L182) pops the last `Snap` from `past`, pushes the current `{nodes, edges}` onto `future`, and `set`s `nodes`/`edges` from the snapshot with `rev + 1`. [`redo`](../../src/state/canvasStore.ts#L194) is the mirror. A deleted node therefore "gets onto the canvas" again exactly the same way as any other: a new `nodes` array arrives at React Flow, and `rev` bumps so autosave writes it. `HISTORY_LIMIT = 50` snapshots ([canvasStore.ts:43](../../src/state/canvasStore.ts#L43)).

**Safe delete of a canvas (17).** The trash icon in the tab strip opens a two-row menu ([TabsBar.tsx:63-91](../../src/canvas/TabsBar.tsx#L63)). "Safe delete — move nodes to the other canvas" calls [`deleteActiveCanvas("safe")`](../../src/state/controller.ts#L195). If there is another canvas, it: picks the neighbour to the left in the tab order (or the first one) as `targetId` ([line 204](../../src/state/controller.ts#L204)); loads that canvas's JSON straight from storage; computes `dx = tRight + 140 − mLeft` where `tRight` is the right edge of the target's right-most node and `mLeft` the left edge of the moving nodes' left-most node ([lines 208-210](../../src/state/controller.ts#L215)); appends every current node (deselected, shifted by `dx`) and every current edge to the target doc and writes it with `storage.saveCanvas(target)` ([lines 211-213](../../src/state/controller.ts#L218)); then tells the Library to re-file that canvas's clips under the surviving canvas (`retargetCanvasRoot`, chapter 11); deletes the old canvas; and finally `openCanvas(nextId)` (row 15) so you see the merged result. **What to notice:** the moving nodes never pass through `canvasStore` — like doorway 14's storage path, this is a direct JSON edit, so there is no snapshot; and because `openCanvas` → `loadDoc` resets `past`/`future`, the merge cannot be undone. The "Delete canvas + its library items" row (`"purge"`) moves nothing.

### 4.10 The common tail — what every doorway shares

```text
   any doorway
       │
       ▼
   canvasStore.set(s => ({ nodes: [...], edges: [...], rev: s.rev + 1 }))        ← the ONE thing all paths do
       │
       ├──► zustand notifies subscribers
       │       ├── FlowCanvas: useCanvas(s => s.nodes) changed → <ReactFlow nodes={nodes}> re-renders
       │       │       └── for each node, nodeTypes[node.type] draws it   (FlowCanvas.tsx:286-296)
       │       │             asset→AssetNode · imageGen→ImageGenNode · videoGen→VideoGenNode
       │       │             genImage→GenImageNode · genVideo→GenVideoNode · text→TextNode
       │       │       └── when a node finishes measuring, measuredCount changes → refreshEdges() (FlowCanvas.tsx:250-253)
       │       ├── StatusBar: "N nodes" · EmptyHint hides when nodes.length > 0
       │       └── controller.ts:66  canvasStore.subscribe((s, prev) => { if (s.rev !== prev.rev && s.id) scheduleSave(); })
       │               └── scheduleSave(): clear old timer, setTimeout(saveNow, 500)   (debounce)
       │                       └── saveNow(): if rev !== lastSavedRev → doc = serialize() → getStorage().saveCanvas(doc)
       │                               → IndexedDB "canvases" store, key = canvas id   (storage.ts:59-62)
       │                               → console.info("canvas.saved", …) → tab strip updatedAt refreshed
       │
       └──► (only if the doorway took one) past = [...past, snapshot]; future = []   → Ctrl+Z works
```

Three facts to hold on to:

- **React never gets told "a node was added".** It gets a *new array* and redraws whatever is in it; React Flow keys by `node.id`. That is why every creation site must use a fresh id ([`newId`](../../src/utils/ids.ts#L2): prefix + base-36 timestamp + 6 random chars).
- **Autosave is one subscription for the whole app** ([controller.ts:65-68](../../src/state/controller.ts#L65)). It fires only when `rev` changed **and** the canvas has an `id` (a freshly created in-memory store has `id: null`). `setViewport` also bumps `rev` ([canvasStore.ts:161](../../src/state/canvasStore.ts#L161)), so even panning gets saved.
- **Undo is opt-in per doorway.** `mutate(fn)` snapshots by default; `mutate(fn, { snapshot: false })`, `updateNodeData` and `hydrateAsset` never do. Doorways that do several store calls in a row (paste, spawn, assign, ref uploads) take **one** explicit `snapshot()` first and pass `{ snapshot: false }` to everything after, so one Ctrl+Z undoes the whole action.

### 4.11 The edge side of the common tail

Nodes rarely arrive alone. The edges that come with them are made by three helpers in [edgeRules.ts](../../src/canvas/edgeRules.ts) and one store action:

| Edge maker | Used by | Shape |
| --- | --- | --- |
| [`buildEdgeForConnection(conn, nodes)`](../../src/canvas/edgeRules.ts#L60) | [`onConnect`](../../src/state/canvasStore.ts#L142) when **you drag** a connection; also `onConnectEnd` for forgiving note drops ([FlowCanvas.tsx:432-463](../../src/canvas/FlowCanvas.tsx#L432)) | text source → `{ kind: "note" }` to handle `note`; otherwise only if [`isValidConnection`](../../src/canvas/edgeRules.ts#L33) → `{ kind: "ref", slot: "first"/"last"/undefined, deletable: true }` |
| [`resultEdge(genId, resultId)`](../../src/canvas/edgeRules.ts#L90) | `insertBatch` (Run) | `out` → `in`, `{ kind: "result", deletable: false }` |
| [`refEdge(sourceId, genId, slot?)`](../../src/canvas/edgeRules.ts#L104) | `addRefUploads`, `setFrameUpload`, `newGenFromImage`, `newVideoFromMedia`, `assignFrame(FromSpec)` | `out` → `ref`/`frameFirst`/`frameLast`, `{ kind: "ref", deletable: true }` |
| `spawnGens`'s private [`refEdge`](../../src/canvas/spawnGens.ts#L18) | `spawnFrameGens`, `spawnIngredientGens` | same idea, id prefix `e`, no `deletable` flag |

`onConnect` ([canvasStore.ts:142-149](../../src/state/canvasStore.ts#L142)) refuses duplicates of the same (source, target, kind, slot), snapshots, appends, and then calls `notifyEdgeCreated(edge)` ([line 148](../../src/state/canvasStore.ts#L159)), which runs every listener registered with [`onEdgeCreated`](../../src/state/canvasStore.ts#L36) in a *microtask* (a tiny callback the browser runs as soon as the current function has finished, before it repaints or handles the next event — so the listeners see the edge already in the store). The comment at [lines 29-32](../../src/state/canvasStore.ts#L30) explains the design: feature modules can react to "a user just drew a connection" **without the store importing them**, which avoids an import cycle. The one listener is [genFeature.ts:789-814](../../src/plugins/gen-kit/genFeature.ts#L789): a new frame-slot edge replaces the old one in that slot, and a new ingredient joins the generator's column or pile. (The retired `imageGenFeature.ts` registered a second one that never loaded; it was removed in Phase 0.) **Programmatic** edges (result/ref edges added via `mutate`) do **not** go through `onConnect`, so they do not trigger the listener — the feature code lays them out itself. **Phase 3:** `onConnect` also announces `canvas.edgeCreated` on the event hub; its microtask is queued AFTER `notifyEdgeCreated`, so genFeature's slot logic always runs before any hub subscriber sees the edge (pinned by `tests/canvasEvents.test.ts`). New consumers use the hub only; `onEdgeCreated` stays for genFeature.

---

## 5. File by file

### 5.1 [src/state/canvasStore.ts](../../src/state/canvasStore.ts) — the front desk

**Purpose:** the one store for the open canvas: nodes, edges, name, viewport, undo history, `rev`. Every doorway ends here.

| Export | What it does | Who calls it |
| --- | --- | --- |
| [`onEdgeCreated(fn)`](../../src/state/canvasStore.ts#L36) | registers a listener for user-drawn edges | genFeature.ts:789 |
| [`DUPLICATE_OFFSET`](../../src/state/canvasStore.ts#L45) = 28 | offset for duplicates | `duplicateSelected` |
| [`CanvasState`](../../src/state/canvasStore.ts#L52) | the store's type | everyone |
| [`createCanvasStore()`](../../src/state/canvasStore.ts#L126) | factory, so tests get isolated stores | tests/history.test.ts |
| [`cascadeFrom(pos, nodes)`](../../src/state/canvasStore.ts#L389) | nudge a position 32 px down-right (up to 16 times) while another node's top-left is within 24 px | `addGenNode`, `addTextNode`, ToolsRail.addItemToCanvas |
| [`canvasStore`](../../src/state/canvasStore.ts#L399) | the single live instance | everyone |
| [`useCanvas(selector)`](../../src/state/canvasStore.ts#L402) | React hook over the vanilla store | components |

Store fields (all in [`CanvasState`](../../src/state/canvasStore.ts#L52)): `id` (canvas id, `null` before a doc is loaded), `name`, `projectId`, `nodes`, `edges`, `viewport`, `past`/`future` (arrays of `Snap = {nodes, edges}`, deep-copied by [`snap`](../../src/state/canvasStore.ts#L122) with `structuredClone`), `rev`.

Actions relevant to adding nodes (each with its undo behaviour):

- [`onNodesChange` / `onEdgesChange`](../../src/state/canvasStore.ts#L138) — React Flow's own change stream (drag, select, dimension measured). No snapshot; drags snapshot at `onNodeDragStart` in FlowCanvas instead ([FlowCanvas.tsx:480-500](../../src/canvas/FlowCanvas.tsx#L480)).
- [`onConnect`](../../src/state/canvasStore.ts#L142) — snapshot + append + notify (see §4.11).
- [`setViewport`](../../src/state/canvasStore.ts#L161) — bumps `rev` (pan/zoom is saved).
- [`mutate(fn, opts)`](../../src/state/canvasStore.ts#L163) — **the generic doorway**. Snapshot unless `opts.snapshot === false`; hands `fn` a shallow-copied `{nodes, edges}` draft; `fn` returns the new arrays (or mutates the draft and returns nothing — `out = fn(draft) ?? draft`); `set` + `rev+1`. The comment at [lines 74-78](../../src/state/canvasStore.ts#L75) says it is "used by feature code (gen/genFeature.ts)".
- [`updateNodeData(id, patch)`](../../src/state/canvasStore.ts#L169) — merge into one node's `data`, no snapshot ("status/progress").
- [`snapshot` / `undo` / `redo`](../../src/state/canvasStore.ts#L164) — history; `snapshot` keeps at most 50 and clears `future`.
- [`addGenNode(kind, pos)`](../../src/state/canvasStore.ts#L209), [`addTextNode(pos)`](../../src/state/canvasStore.ts#L223), [`addAssetPlaceholders(files, origin, positions?)`](../../src/state/canvasStore.ts#L239), [`hydrateAsset(id, patch, size?)`](../../src/state/canvasStore.ts#L268) — traced in §4.
- [`commitPrompt`](../../src/state/canvasStore.ts#L282) — snapshot only if the prompt really changed (called on textarea blur).
- [`refreshEdges`](../../src/state/canvasStore.ts#L292) — shallow-copies every edge so React Flow revalidates them; the type comment at [lines 98-99](../../src/state/canvasStore.ts#L99) names the React Flow v12 bug it works around.
- [`deleteSelected`](../../src/state/canvasStore.ts#L295), [`duplicateSelected`](../../src/state/canvasStore.ts#L309), [`selectAll`](../../src/state/canvasStore.ts#L342), [`clearSelection`](../../src/state/canvasStore.ts#L347).
- [`loadDoc`](../../src/state/canvasStore.ts#L353), [`serialize`](../../src/state/canvasStore.ts#L366) — the document boundary; `serialize` assigns a `newId("canvas")` if the store has no id yet.

**Gotchas.** `addAssetPlaceholders` returns `[]` without snapshotting when given no files ([line 230](../../src/state/canvasStore.ts#L240)). The initial `kind: "video"` ([line 245](../../src/state/canvasStore.ts#L255)) is a lie that `enqueueProbe` corrects immediately — if you ever call `addAssetPlaceholders` without `enqueueProbe`, images will be typed as videos.

### 5.2 [src/state/controller.ts](../../src/state/controller.ts) — the ingest half (and autosave)

**Purpose:** the traffic cop between stores and storage ([header, lines 1-11](../../src/state/controller.ts#L1) — it even contains the "Life of a file drop" trace). For this chapter: autosave and ingestion.

| Export | What it does | Who calls it |
| --- | --- | --- |
| [`saveNow()`](../../src/state/controller.ts#L39) | cancel the timer; if `id` set and `rev` moved, `serialize()` → `saveCanvas` → update tab strip | the autosave timer ([line 36](../../src/state/controller.ts#L36)), `switchToCanvas` / `createCanvas` / `duplicateActiveCanvas` / `leaveProject` / `renameActiveCanvas`, and `canvasBuilder.upsertCanvas`. (Note: `deleteActiveCanvas` does **not** call it — I checked [lines 194-230](../../src/state/controller.ts#L195).) |
| [`enqueueProbe(created)`](../../src/state/controller.ts#L341) | fix kind, open an `ingest.probe` run (Phase 4), queue probe+poster per placeholder, hydrate when done | `ingestFiles`, genFeature `addRefUploads`/`setFrameUpload` |
| [`ingestFiles(files, origin)`](../../src/state/controller.ts#L405) | filter → placeholders → bumpQueue → enqueueProbe | FlowCanvas drop listener, `importViaPicker` |
| [`importViaPicker(originClient, screenToFlow)`](../../src/state/controller.ts#L324) | picker → `ingestFiles` | DockBar Import |
| (others: `initApp`, `enterProject`, `openCanvas`, `switchToCanvas`, `createCanvas`, `duplicateActiveCanvas`, `deleteActiveCanvas`, `renameActiveCanvas`, `refreshTabs`, `leaveProject`, `jumpToCanvas`, `cycleCanvas`) | canvas lifecycle — chapter 04 | keymap, TabsBar, etc. |

Internal logic worth knowing: `AUTOSAVE_MS = 500` ([line 30](../../src/state/controller.ts#L30)); `lastSavedRev` is module state reset to 0 on every `openCanvas` ([line 153](../../src/state/controller.ts#L154)); the queue is `new IngestQueue(2)` ([line 252](../../src/state/controller.ts#L261)) and its `onPending` hook is deliberately a no-op because the counter is bumped explicitly ([lines 253-255](../../src/state/controller.ts#L262)).

### 5.3 [src/canvas/DockBar.tsx](../../src/canvas/DockBar.tsx) and [src/canvas/dockDrag.ts](../../src/canvas/dockDrag.ts)

**DockBar** exports one component, [`DockBar`](../../src/canvas/DockBar.tsx#L18), rendered in [BrollCanvasApp.tsx:78](../../src/BrollCanvasApp.tsx#L78). Private helpers: [`screenCenter`](../../src/canvas/DockBar.tsx#L14) and [`addAtCenter`](../../src/canvas/DockBar.tsx#L14). Buttons: Select tool, Text note (→ `addTextNode`), Hand tool, Image Gen and Video Gen (→ `startDockDrag`), Import (→ `importViaPicker`). The Select/Hand buttons change `useApp.tool`, not the canvas.

**dockDrag** exports [`startDockDrag(kind, e, onClick)`](../../src/canvas/dockDrag.ts#L15) only. Gotcha: it adds `pointermove`/`pointerup` listeners to the *button* (which has pointer capture), not to the window, and removes them on up ([lines 39-41, 57-58](../../src/canvas/dockDrag.ts#L39)).

### 5.4 [src/canvas/FlowCanvas.tsx](../../src/canvas/FlowCanvas.tsx) — the pieces that add nodes

The component is covered prop by prop in chapter 05. The node-adding pieces are:

- the **OS drop listener** effect ([lines 391-398](../../src/canvas/FlowCanvas.tsx#L375));
- **`nodeTypes`** ([lines 286-296](../../src/canvas/FlowCanvas.tsx#L274)) and `edgeTypes = { flow: FlowEdge }` ([line 297](../../src/canvas/FlowCanvas.tsx#L285)) — the table that turns a `type` string into a component; if you add a node type and forget this map, React Flow draws a default box;
- **`onConnect={onConnect}`** ([line 411](../../src/canvas/FlowCanvas.tsx#L411)) plus `isValidConnection` ([lines 44-46, 475](../../src/canvas/FlowCanvas.tsx#L41)) and the note-drop `onConnectEnd` ([lines 449-463](../../src/canvas/FlowCanvas.tsx#L432));
- the **node right-click menu** [`onNodeContextMenu`](../../src/canvas/FlowCanvas.tsx#L312) whose "→ Video gen …" rows call spawnGens ([lines 353-371](../../src/canvas/FlowCanvas.tsx#L329)) and whose batch section ([`batchItems`](../../src/canvas/FlowCanvas.tsx#L54)) has "Set start frame"/"Set end frame" → `assignFrame` ([lines 154-164](../../src/canvas/FlowCanvas.tsx#L150)) and "Run all" → `generateImages`/`generateVideos` ([lines 166-175](../../src/canvas/FlowCanvas.tsx#L151));
- the **pane right-click** "Add text note" ([lines 465-474](../../src/canvas/FlowCanvas.tsx#L448));
- the **`measuredCount` → `refreshEdges`** effect ([lines 247-253](../../src/canvas/FlowCanvas.tsx#L235)) that makes same-tick edges show up;
- `onInit` storing the instance with `setRf` and restoring the viewport ([lines 478-481](../../src/canvas/FlowCanvas.tsx#L461)).

There is **no paste handler and no HTML5 `onDrop` prop** in this file: paste lives in `useShortcuts`, drops in `platform.ts`.

### 5.5 [src/canvas/spawnGens.ts](../../src/canvas/spawnGens.ts)

Exports [`spawnFrameGens(imageIds, slot)`](../../src/canvas/spawnGens.ts#L18) and [`spawnIngredientGens(imageIds, kind, per)`](../../src/canvas/spawnGens.ts#L46); both called only from FlowCanvas's context menu. Private: [`specOf`](../../src/canvas/spawnGens.ts#L12) (copies name/path/blobKey/posterKey/size of the image into a `FrameSpec`), [`wOf`](../../src/canvas/spawnGens.ts#L16), [`refEdge`](../../src/canvas/spawnGens.ts#L18).

**Fixed in Phase 2.** Until Phase 2 this file wrote `model: "veo-3.1"` / `"nano-banana"` (ids that exist nowhere else), stuffed unread `frameFirst`/`frameLast`/`ingredients` objects into generator data, and used a private `refEdge` that stored the *handle id* (`"frameFirst"`, `"frameLast"`, `"ref"`) in `data.slot` — so `slotEdgeOf`/`refNodesOf` never matched those edges, frame chips stayed empty and spawned ingredient generators showed no refs. Now it writes exactly what `addGenNode` writes (`defaultGenData(kind)`, exported by `canvasStore.ts`), calls `edgeRules.refEdge`, and spawns ingredient video generators in `mode: "ingredients"` (decision D2). Saved canvases from before are repaired on load by the v4 migration (`migrations.ts`: `frameFirst→first`, `frameLast→last`, `ref→` removed). Proof: `tests/spawnGens.test.ts`, `tests/migrations.test.ts`.

### 5.6 [src/canvas/clipboard.ts](../../src/canvas/clipboard.ts)

| Export | What | Who calls |
| --- | --- | --- |
| [`workflowClosure(_nodes, edges, seedIds)`](../../src/canvas/clipboard.ts#L25) | set of every node connected to the seeds, any direction, any distance (the `_nodes` param is unused — note the underscore) | `copySelection` |
| [`copySelection()`](../../src/canvas/clipboard.ts#L51) | capture both readings into `clip` | useShortcuts Ctrl+C |
| [`pasteGraph(which, at)`](../../src/canvas/clipboard.ts#L64) | clone with fresh ids at a point | `pasteAt` menu rows |
| [`pasteAt(screen)`](../../src/canvas/clipboard.ts#L113) | Ctrl+V entry; direct paste or ask | useShortcuts Ctrl+V |
| [`hasClipboard()`](../../src/canvas/clipboard.ts#L129) | is there something to paste | I found no callers in `src/` |

### 5.7 `src/canvas/nodes/PlusButton.tsx` — removed in Phase 0

*Removed in Phase 0 (unmounted leftover). See the Migration log in chapter 17 ([17-kernel-and-plugins.md](17-kernel-and-plugins.md)).*

What it pointed at is still in the code: [`newGenFromImage`](../../src/plugins/gen-kit/genFeature.ts#L751) and [`newVideoFromMedia`](../../src/plugins/gen-kit/genFeature.ts#L764) → [`placeGenAfter`](../../src/plugins/gen-kit/genFeature.ts#L735) (`addGenNode` at `media.x + width + REF_GAP_X`, then `getRf().setCenter(...)` with a 380 ms glide and `setFocusPrompt(genId)`, which the generator picks up at [ImageGenNode.tsx:33-38](../../src/canvas/nodes/ImageGenNode.tsx#L33)). Today nothing in the UI calls them; Phase 2 exposes them as a command. The live doorway for "make a generator from this image" is the right-click menu of an image card — "→ Video gen · START/END frame / ingredient" and "→ Image gen · ingredient" → `spawnGens` (row 13, §4.8). The header comment of [GenImageNode.tsx:4-5](../../src/canvas/nodes/GenImageNode.tsx#L4) still mentions a + button; README line 46 still says "with the + button above it" — both stale.

### 5.8 [src/canvas/ContextMenu.tsx](../../src/canvas/ContextMenu.tsx)

Exports [`ContextMenu`](../../src/canvas/ContextMenu.tsx#L41) (mounted once in [BrollCanvasApp.tsx:94](../../src/BrollCanvasApp.tsx#L94)). It is not specific to adding nodes; it is the generic right-click menu. Anything opens it with `useApp.getState().openCtxMenu({ x, y, items })` ([appStore.ts:83, 156](../../src/state/appStore.ts#L83)); a [`CtxMenuItem`](../../src/state/appStore.ts#L10) is `{ label, danger?, run?, children? }`. [`MenuRow`](../../src/canvas/ContextMenu.tsx#L9) renders a button, or a hover-flyout when `children` exist. Clicking the backdrop closes it ([line 56](../../src/canvas/ContextMenu.tsx#L56)). Doorways 5b, 10a (paste choice), 12b, 12c, 13 all go through it. A tiny GSAP scale-in (GSAP is the animation library the app uses; this one just grows the menu from 94% to 100% in 130 ms) runs unless the OS asks for reduced motion ([lines 45-53](../../src/canvas/ContextMenu.tsx#L45)).

### 5.9 [src/prompts/canvasOut.ts](../../src/prompts/canvasOut.ts)

One export, [`sendPromptImageToCanvas(img, promptTitle)`](../../src/prompts/canvasOut.ts#L12), called from [PromptsView.tsx:184](../../src/prompts/PromptsView.tsx#L184). Traced in §4.7. Gotcha: it uses the image's `blobKey` as **both** `blobKey` and `posterKey` ([lines 28-29](../../src/prompts/canvasOut.ts#L28)) — the full image doubles as its own thumbnail.

### 5.10 [src/library/canvasBridge.ts](../../src/library/canvasBridge.ts) — the *other* direction

The task asked "Library → canvas (canvasBridge.ts)". **The file is canvas → Library.** Its header ([lines 1-7](../../src/library/canvasBridge.ts#L1)) says: right-click a video on the canvas → "Send to Library". The one export, [`sendToLibrary(nodeId)`](../../src/library/canvasBridge.ts#L17), is called from the canvas context menu ([FlowCanvas.tsx:328-342](../../src/canvas/FlowCanvas.tsx#L328)) for ready videos. It reads the node, fingerprints the bytes (`fingerprintBlob`/`fingerprintPath`), and calls `useLibrary.getState().ingestExternal(...)` with a `{ canvasId, canvasName }` tag so the clip files under a virtual "Canvas · <name>" root. **It adds no node to the canvas.** The real Library → canvas doorway is `ToolsRail.addItemToCanvas` (§4.7). Chapter 11 owns the Library side.

### 5.11 [src/docs/canvasBuilder.ts](../../src/docs/canvasBuilder.ts)

| Export | What | Who calls |
| --- | --- | --- |
| [`docVideoModel(m)`](../../src/docs/canvasBuilder.ts#L29) | `"omni"` → `"omni-flash"`, else `"veo-3-1"` | `ugcSpecs` only (exported, but I found no other caller in `src/`) |
| [`UgcSpec`](../../src/docs/canvasBuilder.ts#L33), [`ugcSpecs(doc)`](../../src/docs/canvasBuilder.ts#L43) | one spec per line | `buildDocCanvases`, tests/docs.test.ts |
| [`BrollSpec`](../../src/docs/canvasBuilder.ts#L64), [`brollSpecs(doc, items, roots)`](../../src/docs/canvasBuilder.ts#L76) | one spec per b-roll mark | same |
| [`buildDocCanvases(doc)`](../../src/docs/canvasBuilder.ts#L269) | the driver; returns the summary string | DocsView (lazy import) |

Private: [`itemAbsPath`](../../src/docs/canvasBuilder.ts#L68), [`freeSpot`](../../src/docs/canvasBuilder.ts#L104) (same idea as `cascadeFrom` but 30 px / 36 px), [`reconcileUgc`](../../src/docs/canvasBuilder.ts#L115), [`reconcileBroll`](../../src/docs/canvasBuilder.ts#L154), [`upsertCanvas`](../../src/docs/canvasBuilder.ts#L229). Gotcha: the imported-but-unused-looking `LibraryRoot`/`LibraryItem` types are used in signatures only; the file imports `canvasStore` solely for the live-canvas path.

### 5.12 The batch-creation parts of [src/plugins/gen-kit/genFeature.ts](../../src/plugins/gen-kit/genFeature.ts) (and `imageGenFeature.ts`, removed in Phase 0)

**genFeature.ts** (its header [lines 1-18](../../src/plugins/gen-kit/genFeature.ts#L1) lists every responsibility). Node-creating exports: [`generateImages`](../../src/plugins/gen-kit/genFeature.ts#L190), [`generateVideos`](../../src/plugins/gen-kit/genFeature.ts#L256), [`addRefUploads`](../../src/plugins/gen-kit/genFeature.ts#L473), [`setFrameUpload`](../../src/plugins/gen-kit/genFeature.ts#L535), [`newGenFromImage`](../../src/plugins/gen-kit/genFeature.ts#L751), [`newVideoFromMedia`](../../src/plugins/gen-kit/genFeature.ts#L764). Private helpers used by them: [`insertBatch`](../../src/plugins/gen-kit/genFeature.ts#L166), [`batchPositions`](../../src/plugins/gen-kit/genFeature.ts#L177), [`placeGenAfter`](../../src/plugins/gen-kit/genFeature.ts#L735), [`resultName`](../../src/plugins/gen-kit/genFeature.ts#L151), [`nextSeq`](../../src/plugins/gen-kit/genFeature.ts#L157), [`genGeometry`](../../src/plugins/gen-kit/genFeature.ts#L95) (`GEN_W = 380`, `GEN_H = 240` at [lines 92-93](../../src/plugins/gen-kit/genFeature.ts#L92)). Everything else (piles, curation, rearrange) is chapter 10.

**imageGenFeature.ts** — *Removed in Phase 0 (unmounted leftover). See the Migration log in chapter 17 ([17-kernel-and-plugins.md](17-kernel-and-plugins.md)).* It was the older, image-only version of the same module, imported by nothing under `src/` and kept alive only by `tests/imageGenFeature.test.ts` (whose five cases were verbatim duplicates of `genFeature.test.ts`); both files went.

### 5.13 [src/canvas/nodes/ImageGenNode.tsx](../../src/canvas/nodes/ImageGenNode.tsx) and [VideoGenNode.tsx](../../src/canvas/nodes/VideoGenNode.tsx) — the parts that add nodes

Both export a `memo`-wrapped component (`React.memo` — a wrapper that skips re-rendering the component when its props have not changed, which matters with hundreds of cards) registered in `nodeTypes`. The node-adding parts are the **Run** button ([ImageGenNode.tsx:127](../../src/canvas/nodes/ImageGenNode.tsx#L127), [VideoGenNode.tsx:165-173](../../src/canvas/nodes/VideoGenNode.tsx#L165)) and the **blue handles with `onClick`**: `ref` ([ImageGenNode.tsx:204-218](../../src/canvas/nodes/ImageGenNode.tsx#L204); [VideoGenNode.tsx:270-286](../../src/canvas/nodes/VideoGenNode.tsx#L270), active only in ingredients mode) and `frameFirst`/`frameLast` ([VideoGenNode.tsx:285-318](../../src/canvas/nodes/VideoGenNode.tsx#L285), active only in frames mode). The comment at [VideoGenNode.tsx:265-271](../../src/canvas/nodes/VideoGenNode.tsx#L265) explains that all handles stay mounted in both modes as "ghosts" so existing edges keep their anchor when you toggle. Both nodes also have a trash button that removes the node and its edges with a snapshotting `mutate` ([ImageGenNode.tsx:84-88](../../src/canvas/nodes/ImageGenNode.tsx#L84)). (The `PlusButton` these cards once rendered was removed in Phase 0.)

### 5.14 [src/shortcuts/keymap.ts](../../src/shortcuts/keymap.ts) — shortcuts that add (or re-add) nodes

The fixed table [`SHORTCUTS`](../../src/commands/defs/view.ts#L22): **Ctrl+D** duplicate ([119-125](../../src/shortcuts/keymap.ts#L150)), **Ctrl+Z** undo ([126-132](../../src/shortcuts/keymap.ts#L150)), **Ctrl+Shift+Z / Ctrl+Y** redo ([133-139](../../src/shortcuts/keymap.ts#L157)); also Delete ([105-111](../../src/shortcuts/keymap.ts#L129)) which is the reverse. The rebindable layer [`KEY_ACTIONS`](../../src/shortcuts/keymap.ts#L237): `canvas.copy` = Ctrl+C, `canvas.paste` = Ctrl+V, `canvas.delete` = D, checked with [`matchesKey`](../../src/shortcuts/keymap.ts#L317) from [useShortcuts.ts](../../src/shortcuts/useShortcuts.ts#L86). There is **no shortcut that adds a generator or a text note** — those are dock/menu only. Chapter 15 covers the rest of the keymap.

### 5.15 [src/media/gridPlace.ts](../../src/media/gridPlace.ts)

Exports `GRID_COLS = 8`, `CELL_W = 296`, `CELL_H = 344` and [`gridPositions(count, origin)`](../../src/media/gridPlace.ts#L12): up to 8 columns, rows as needed, the whole grid **centred** on `origin` ([lines 15-17](../../src/media/gridPlace.ts#L15)). The header ([lines 1-5](../../src/media/gridPlace.ts#L1)) gives the why: "Where do 500 dropped files go? In a tidy grid … Cells are sized for the larger card preset so hydrated landscape/portrait cards never overlap" (272×189 and 172×330 both fit in 296×344). Tested in [tests/gridPlace.test.ts](../../tests/gridPlace.test.ts). Called only from `addAssetPlaceholders` when no explicit positions are given.

### 5.16 The smaller files that also insert nodes

- [src/canvas/ToolsRail.tsx](../../src/canvas/ToolsRail.tsx) — exports [`ToolsRail`](../../src/canvas/ToolsRail.tsx#L18) and [`CanvasLibPanel`](../../src/canvas/ToolsRail.tsx#L46) (both mounted in BrollCanvasApp); private [`specOf`](../../src/library/canvasIn.ts#L17) and [`addItemToCanvas`](../../src/library/canvasIn.ts#L36) (§4.7).
- [src/canvas/frameAssign.ts](../../src/canvas/frameAssign.ts) — exports [`assignFrame`](../../src/canvas/frameAssign.ts#L16), [`assignFrameFromSpec`](../../src/canvas/frameAssign.ts#L73) and the [`FrameSpec`](../../src/canvas/frameAssign.ts#L61) type (§4.8). They were moved here verbatim in Phase 0 from `src/panels/LeftPanel.tsx`, whose `LeftPanel` component (a "Frame dock") was never mounted and was deleted; importers are FlowCanvas, ToolsRail, spawnGens and `tests/batchOps.test.ts`.
- `src/canvas/GalleryDock.tsx` — *removed in Phase 0* (an unmounted picker with a private `addToCanvas`; it also built ids by hand instead of with `newId`). The Library panel (12a/12b) is the live way to drop a Library image onto the canvas.
- [src/library/LibraryView.tsx](../../src/library/LibraryView.tsx) — [`takeScreenshot`](../../src/library/LibraryView.tsx#L505) (called from the editor's **Take screenshot** button at [line 1224](../../src/library/LibraryView.tsx#L1181), the editor's **F** key at [line 983](../../src/library/LibraryView.tsx#L940), and the fullscreen overlay's **F** key at [Fullscreen.tsx:41-48](../../src/media/Fullscreen.tsx#L41) — `F` is the rebindable `editor.screenshot` action at [keymap.ts:243](../../src/shortcuts/keymap.ts#L243)): after grabbing a frame from a clip and ingesting it into the Library, if a node on the open canvas carries `libraryItemId === item.id` ([line 653](../../src/library/LibraryView.tsx#L653)) it inserts an image asset in a row to the right of that node, scanning for the next free x ([lines 659-669](../../src/library/LibraryView.tsx#L659)), with `snapshot()` + `mutate` ([lines 670-696](../../src/library/LibraryView.tsx#L670)). Also a hand-made id ([line 676](../../src/library/LibraryView.tsx#L676)).
- [src/canvas/edgeRules.ts](../../src/canvas/edgeRules.ts), [src/canvas/autoLayout.ts](../../src/canvas/autoLayout.ts), [src/utils/ids.ts](../../src/utils/ids.ts), [src/platform/platform.ts](../../src/platform/platform.ts), [src/canvas/rfInstance.ts](../../src/canvas/rfInstance.ts), [src/media/ingestQueue.ts](../../src/media/ingestQueue.ts), [src/canvas/mouseTracker.ts](../../src/canvas/mouseTracker.ts) — helpers already described inline above; chapters 05, 08 and 03 own them.

---

## 6. How this part talks to the rest of the app

| This part → other part | Via what | Owned by |
| --- | --- | --- |
| Doorways → `canvasStore` | `addGenNode`, `addTextNode`, `addAssetPlaceholders`, `hydrateAsset`, `mutate`, `updateNodeData`, `duplicateSelected`, `snapshot`, `loadDoc`, `undo`/`redo` | chapter 04 (the store itself) |
| `canvasStore` → React Flow | `useCanvas(s => s.nodes/edges)` in FlowCanvas; `nodeTypes` map | chapter 05 |
| `canvasStore` → autosave → IndexedDB | `canvasStore.subscribe` in controller.ts:66 → `saveNow` → `getStorage().saveCanvas` | chapter 04 |
| Drop / picker → files | `platform.listenForOsFileDrops`, `pickMediaFiles`, `filterMedia`, `toMediaSrc` | chapter 03 (Tauri side), this chapter (usage) |
| Placeholders → probe → posters | `controller.enqueueProbe` → `IngestQueue` → `probeAndPoster` → `setPoster` + `primePosterUrl` | chapter 08 |
| Run → engine | `genFeature.generateImages/Videos` → `engine.generateImage/Video` | chapter 09 |
| Run → layout / piles / rearrange | `autoLayout.columnLayout/batchColumnX`, `rearrange`, `curateBatch`, `onEdgeCreated` listener | chapter 10 |
| Doorways → UI feedback | `workPending` (the `work.pendingChanged` stream → `queuePending`), `toast`, `openCtxMenu`, `setFocusPrompt`, `setView` | chapter 06 / 17 |
| Doorways → screen/flow coordinates and camera | `getRf().screenToFlowPosition`, `setCenter`, `fitView`, `setViewport` | chapter 05 |
| Prompts tab → canvas | `canvasOut.sendPromptImageToCanvas` (asset with `blobKey`) | chapter 13 |
| Library panel → canvas | `ToolsRail.addItemToCanvas` (asset with `libraryItemId`), `assignFrameFromSpec` | chapter 11 / 14 |
| Canvas → Library | `canvasBridge.sendToLibrary`, `openMediaEditor` (stamps `libraryItemId` back onto the node) | chapter 11 |
| Documents tab → canvases | `canvasBuilder.buildDocCanvases` (live `mutate` or direct `saveCanvas`, then `refreshTabs`) | chapter 12 |
| Tab strip → another canvas | `controller.deleteActiveCanvas("safe")` appends the nodes to the neighbour's JSON via `storage.saveCanvas`, then `openCanvas` | chapter 04 / 06 |
| Lines navigator → a node | stamps `lineId`/`markId` in `data`, `pendingFocus` in `useApp` | chapter 06 / 12 |
| Keyboard → doorways | `useShortcuts` + `keymap` (Ctrl+C/V/D/Z) | chapter 15 |
| Terminal | `log("clipboard"|"frames"|"build", …)`, `term.info("gen", …)` | chapter 09 |

---

## 7. System design view

**Pattern 1 — one store, many doorways (a "single writer" / store-controller-view split).** Nothing in the UI holds its own list of nodes. Every doorway writes to `canvasStore` and every viewer reads from it. The payoff is that React Flow, the status bar, the lines navigator, the frame dock, autosave and undo all agree by construction: they cannot drift, because there is only one `nodes` array. The cost is that every feature must import the store (or be handed a function that does), which is why feature files like genFeature.ts start with `const nodes = () => canvasStore.getState().nodes` ([genFeature.ts:82-84](../../src/plugins/gen-kit/genFeature.ts#L82)).

**Pattern 2 — placeholder first, hydrate later (optimistic UI + bounded worker pool).** ("Optimistic UI" = show the result on screen at once and fill in the real details later; a "bounded worker pool" = at most N jobs run at the same time, the rest wait in line.) A drop of 500 files puts 500 cards on screen *synchronously* and only then starts reading files, two at a time ([`IngestQueue(2)`](../../src/state/controller.ts#L261); header of [ingestQueue.ts:1-5](../../src/media/ingestQueue.ts#L1): "the UI stays responsive and cards hydrate as results land"). The same shape is used for Run: N `queued` cards first, then jobs. What it protects: the performance rule that decoders are expensive and must never stampede, and the UX rule that the app never shows a blank. What it costs: two-phase node data (`status` fields, `kind` guessed then corrected), and the need for `hydrateAsset`/`updateNodeData` to be *non-undoable* — otherwise a background job finishing would push undo steps under the user's feet. The store's header ([canvasStore.ts:6-9](../../src/state/canvasStore.ts#L6)) states this rule.

**Pattern 3 — opt-in, explicit undo boundaries.** A doorway decides what "one user action" means and takes exactly one snapshot for it. Multi-step doorways (`addRefUploads`, `pasteGraph`, `assignFrame`, `spawn*Gens`) call `snapshot()` once and then `mutate(…, { snapshot: false })`. This is why the store exposes both a snapshotting `mutate` and a non-snapshotting one instead of snapshotting inside `set`. Evidence: [tests/history.test.ts](../../tests/history.test.ts) and the comment "one undo step" at [genFeature.ts:165](../../src/plugins/gen-kit/genFeature.ts#L165), [genFeature.ts:840](../../src/plugins/gen-kit/genFeature.ts#L840).

**Pattern 4 — publish/subscribe for edges (dependency inversion).** ("Dependency inversion" = the low-level module — the store — does not import the high-level feature; the feature plugs *itself* into a hook the store offers.) The store does not know genFeature exists; genFeature subscribes with `onEdgeCreated` ([canvasStore.ts:30-37](../../src/state/canvasStore.ts#L30)). That keeps the import graph acyclic (no file imports a file that imports it back: store ← feature, never store → feature). The same inversion is used for autosave: controller subscribes to the store; the store never imports storage.

**Pattern 5 — the pure-math layer.** Where a node lands is computed by pure functions with no store access: [`gridPositions`](../../src/media/gridPlace.ts#L12), [`columnLayout`](../../src/canvas/autoLayout.ts#L24), [`batchColumnX`](../../src/canvas/autoLayout.ts#L48), [`cascadeFrom`](../../src/state/canvasStore.ts#L389), [`freeSpot`](../../src/docs/canvasBuilder.ts#L104). The header of autoLayout.ts ([lines 1-5](../../src/canvas/autoLayout.ts#L1)) says why: "Pure = easy to unit test". The trade-off is that *callers* must gather sizes (`w(n)`, `h(n)` with fallbacks because a node may not be measured yet).

**Pattern 6 — stamps instead of foreign keys.** Nodes carry provenance in `data` (`genId`, `batchId`, `seq`, `lineId`, `markId`, `frameClone`, `libraryItemId`, `dup`) rather than in separate tables. That makes a canvas a self-contained JSON document (one `saveCanvas` call) and makes rebuilds/reconciliation possible (`canvasBuilder` keys on `lineId`/`markId`). The cost shows up in paste: `genId`/`batchId` must be remapped or dropped by hand ([clipboard.ts:78-83](../../src/canvas/clipboard.ts#L78)), and `duplicateSelected` does not do it (my reading: a duplicated result still claims the original generator as its parent, so `batchesOf` will count it in the original batch).

**What would break if you did it differently.** If a feature kept its own node list (say, genFeature holding results in a map), undo would not restore them and autosave would not save them. If `hydrateAsset` snapshotted, dropping 500 files would create up to 500 undo steps that fire while you work. If positions were computed inside the store, the store would need React Flow's measured sizes and become untestable. If `onConnect` imported genFeature directly, genFeature (which imports the store) would form a cycle.

**How to add a new way to add nodes (recipe).**

1. Decide the *type* (`asset`, `imageGen`, `videoGen`, `genImage`, `genVideo`, `text`) and build the node literal with `id: newId(prefix)` and a `data` shape from [types.ts](../../src/types.ts#L29) (generators: `defaultGenData(kind)` = the manifest's `defaults`). If it is a brand-new type (**Phase 6**): write a node-type manifest (ports with data types + capacities, `defaults`, `agent` text, `ui.component` name) and `registerNodeType` it, add the component to `NODE_COMPONENTS` in [FlowCanvas.tsx](../../src/canvas/FlowCanvas.tsx), add a data interface in `types.ts`; legality and the minimap colour follow from the manifest (`connectionVerdict`, `minimapColorFor`). Still hand-coded and worth a look: `isDisplayable`, piles/curation, Send-to-Library, the `graph.get` whitelist — see the honesty note in [node-types.md](../handbook/node-types.md).
2. Decide the *position*: a screen point → `getRf()?.screenToFlowPosition(p)`; a default → screen centre; avoid overlap with `cascadeFrom` or a column/grid helper.
3. Decide the *undo boundary*: one action = one `snapshot()`; then either a named store action (which snapshots itself) or `mutate(fn)` (snapshots by default) — and `{ snapshot: false }` for every follow-up write.
4. If the node needs bytes read from a file, create it with `addAssetPlaceholders(files, origin, positions?)` and hand the result to `enqueueProbe(created)` (plus `bumpQueue(n)`); never build `asset` placeholders by hand, so hydration, `dup` and kind correction stay consistent.
5. If edges come along, make them with `refEdge`/`resultEdge` from edgeRules.ts so `data.kind`/`deletable` are right, and call `requestAnimationFrame(() => canvasStore.getState().refreshEdges())` if the nodes and edges were added in the same tick.
6. Nothing else: autosave, React Flow redraw, status bar and empty-hint all follow from the `rev` bump.
7. **Phase 2:** register the doorway as a command in `src/commands/defs/<namespace>.ts` (`reg(bus, { name, title, description, params: z.object({…}), undo, availableWhen, agentVisible }, handler)`) and make the UI `dispatch` it — never call the function from a `.tsx` file (`tests/commandGate.test.ts` checks). `undo: "internal"` when the body snapshots, `"none"` when it never does.

---

## 8. Things that trip people up

1. **`imageGenFeature.ts` was dead and was removed in Phase 0.** The app imports `genFeature.ts` everywhere ([ImageGenNode.tsx:16](../../src/canvas/nodes/ImageGenNode.tsx#L16), [FlowCanvas.tsx:19](../../src/canvas/FlowCanvas.tsx#L19)); the README rows that pointed at the old module were rewritten in Phase 0. One behavioural difference worth remembering: the old module collapsed references right after a Run, while the live one calls `rearrange([genId])` after all jobs settle ([genFeature.ts:249-252](../../src/plugins/gen-kit/genFeature.ts#L249)).
2. **The + button was removed in Phase 0.** `newGenFromImage`/`newVideoFromMedia` still exist in `genFeature.ts` but nothing renders a trigger for them (Phase 2 exposes them as a command). The header comment of GenImageNode.tsx and README line 46 ("with the + button above it") are out of date on this point.
3. **`GalleryDock` and the `LeftPanel` component were removed in Phase 0.** The *functions* `assignFrame`/`assignFrameFromSpec`/`FrameSpec` survived by moving to `src/canvas/frameAssign.ts`.
4. **`canvasBridge.ts` goes canvas → Library**, not the other way. Library → canvas is `ToolsRail.addItemToCanvas`.
5. **`spawnGens.ts` used to write the wrong model field/ids** and edges whose `data.slot` held a handle id. Fixed in Phase 2 (it now writes `defaultGenData(kind)` and `edgeRules.refEdge`; `SCHEMA_VERSION` 4 repairs old saves) — see §5.5.
6. **`addGenNode` makes both generators 380 wide, but `migrateDoc` widens a `videoGen` to 440 on load** ([migrations.ts:12-15](../../src/storage/migrations.ts#L12)). So a freshly added video generator is narrower than the same node after a reload. My reading: the widening was added after `addGenNode` and the default was never updated.
7. **The last hand-rolled id is gone.** The screenshot node-insert moved to `library/canvasIn.ts` (`placeScreenshotNode`) in Phase 2 and uses `newId("asset")` like everything else (C18).
8. **The ref-upload snapshot is taken *after* existing references are moved.** In `addRefUploads` the repositioning `mutate(…, {snapshot:false})` at [genFeature.ts:499-508](../../src/plugins/gen-kit/genFeature.ts#L499) runs *before* `addAssetPlaceholders` takes the snapshot at [line 511](../../src/plugins/gen-kit/genFeature.ts#L511). So Ctrl+Z removes the new cards but leaves the old references where the column put them (my reading of the order; I did not find a test covering it).
9. **React Flow v12 drops edges created in the same tick as their nodes** (a "tick" = one uninterrupted run of JavaScript, before the browser gets to repaint). That is why `insertBatch`, `spawn*Gens`, `assignFrame(FromSpec)` all schedule `refreshEdges()` on the next animation frame, and why FlowCanvas refreshes edges whenever `measuredCount` changes ([FlowCanvas.tsx:235-253](../../src/canvas/FlowCanvas.tsx#L235)). If you add nodes+edges together and the arrows do not show, this is why.
10. **Windows/WebView2: HTML5 drag events are swallowed** when Tauri's `dragDropEnabled` is on ([platform.ts:6-10](../../src/platform/platform.ts#L6), [dockDrag.ts:4-7](../../src/canvas/dockDrag.ts#L4)). That is why dock drags are pointer-based and why nothing else may rely on HTML5 DnD. Tauri also reports *physical* pixels on drop — divide by `devicePixelRatio` ([platform.ts:84-86](../../src/platform/platform.ts#L84)).
11. **Placeholders are born `kind: "video"`** and corrected one line later in `enqueueProbe`. Skip `enqueueProbe` and your images are videos.
12. **`loadDoc` wipes undo history** and resets `rev`/`lastSavedRev` to 0 — you cannot Ctrl+Z across a tab switch, and a just-opened canvas is not re-saved until something changes.
13. **Autosave needs `s.id`.** The live `canvasStore` has `id: null` until the first `openCanvas` → `loadDoc`, so nothing is saved before a canvas is open. (Stores that tests make with `createCanvasStore()` never save for a second reason too: the controller subscribes only to the one live `canvasStore` instance, [controller.ts:66](../../src/state/controller.ts#L66).)
14. **Paste is in-app only.** `copySelection` writes to a module variable, not the OS clipboard; the OS-clipboard buttons elsewhere (`navigator.clipboard.writeText`) are unrelated.
15. **Paste vs duplicate differ on `genId`/`batchId`**: paste remaps or drops them; duplicate copies them verbatim.
16. **Build canvases has two code paths.** Editing the open canvas is undoable and goes through the store; editing another canvas writes straight to IndexedDB and bypasses the store, undo and `rev`.
17. **`platform.ts` is not "THE ONLY file that touches Tauri"**, whatever its own header says. In this chapter alone `canvasBridge.ts` imports `@tauri-apps/plugin-fs` ([line 8](../../src/library/canvasBridge.ts#L8)). Chapter 03 has the full list (seven files after Phase 0).
18. **The `_nodes` parameter of `workflowClosure`** is unused (hence the underscore) — the closure only needs edges.
19. **`hasClipboard()`** is exported but I found no callers in `src/`.
20. **Two different "default" video models.** [`DEFAULT_VIDEO_MODEL`](../../src/plugins/gen-kit/catalog.ts#L109) in models.ts is `"veo-3-1"`, but [`addGenNode`](../../src/state/canvasStore.ts#L206) writes `videoModel: "omni-flash"` into every dock-made video generator. So a fresh dock generator *is* Omni Flash, while any video generator whose `data` lacks `videoModel` (the ones from `spawnGens.ts`) is *shown* as Omni Flash (`videoModelById(undefined)` → `VIDEO_MODELS[1]`) but *runs* as Veo 3.1 (`generateVideos` uses `DEFAULT_VIDEO_MODEL`). Document-built generators avoid the question because `canvasBuilder` always writes `videoModel` (§4.9). **Phase 6:** the manifests' `defaults` carry today's dock value (`omni-flash`) on purpose, so nothing changed yet; unifying `DEFAULT_VIDEO_MODEL`, `videoModelById`'s fallback and the five fallback sites is P6.3b, an ask-first money-path decision that waits for the user's answer (chapter 17, H12). **Resolved 2026-08-30 (P6.3b):** the user chose `veo-3-1` as the ONE default — the video-generator manifest's `defaults`, `videoModelById`'s fallback (by id, no longer `VIDEO_MODELS[1]`), `batchOps.planDuration` and `canvasBuilder.docVideoModel` all read `DEFAULT_VIDEO_MODEL`; `tests/videoModelDefault.test.ts` pins the decision and grep-gates the two model-id literals to the model list, the wire map, the type/enum, the picker labels, the document-mention mapping and the one rule (`newVideoFromMedia`: a video ingredient needs Omni Flash).
21. **"Safe delete" moves nodes without the store.** Doorway 17 appends the deleted canvas's nodes to the neighbouring canvas by editing that canvas's JSON in IndexedDB ([controller.ts:214-213](../../src/state/controller.ts#L214)). No snapshot, no `rev`, and `openCanvas` then wipes history — so the merge cannot be undone. It is the only doorway besides Build-canvases' storage path that puts nodes on a canvas without `canvasStore`. Phase 2: the neighbour is chosen *inside the active project* (it used to be the global index neighbour, which could belong to another project), and `workspace.deleteCanvas { mode: "safe" }` refuses when the project has only one canvas instead of silently purging (decision D1, `tests/controller.test.ts`).

---

## 9. Check yourself

1. **Name the one function every doorway ends in, and the two fields it always changes.** — A `set(...)` on `canvasStore` (via `addGenNode`, `addAssetPlaceholders`, `mutate`, …) that replaces `nodes` (and often `edges`) and bumps `rev`.
2. **Why does a drop of 500 files feel instant?** — `addAssetPlaceholders` inserts 500 "processing" cards synchronously; the expensive probes run later through `IngestQueue(2)`, two at a time, and each card hydrates on its own.
3. **Why is `hydrateAsset` not undoable, and what would go wrong if it were?** — It is background data arriving, not a user action; snapshotting it would push undo steps while the user works (and one drop could create hundreds).
4. **Where does a Run's second batch land, and why is `seq` stamped on each result?** — One column further right (`batchColumnX` with `batchIndex`); `seq` gives a stable creation order because piles reorder the `nodes` array for paint order.
5. **How does the Library "add to canvas" node remember where it came from, and who uses that later?** — `data.libraryItemId`; `openMediaEditor` opens the Library editor directly, and `takeScreenshot` places screenshots beside that node.
6. **What does Ctrl+V do when the selection and its workflow differ in size?** — Opens a context menu at the mouse with "Paste selection (N)" / "Paste whole workflow (M)"; either way `pasteGraph` remaps ids and `genId`/`batchId`.
7. **Why do `insertBatch`, `spawnFrameGens` and `assignFrame` call `refreshEdges()` inside `requestAnimationFrame`?** — React Flow v12 drops edges created in the same tick as their nodes; remapping the edges array one frame later makes it revalidate them.
8. **How does the store learn that a user drew a reference edge without importing genFeature?** — `onConnect` calls `notifyEdgeCreated`, which runs listeners registered via `onEdgeCreated`; genFeature registers one at import time.
9. **True or false: double-clicking an image in the Prompts tab starts a probe job.** — False. `sendPromptImageToCanvas` inserts an asset born `ready` whose `blobKey`/`posterKey` already point at stored bytes.
10. **Which doorway in the master table was removed in Phase 0, and what is the live way to do the same thing?** — Doorway 6 (the + button; `PlusButton.tsx` was never rendered). Its functions `newGenFromImage`/`newVideoFromMedia` still exist in `genFeature.ts` with no UI caller (Phase 2 exposes them as a command); today you right-click an image card and pick "→ Video gen …" / "→ Image gen …" (doorway 13, `spawnGens.ts`).
11. **After "Build canvases" edits a canvas that is *not* open, can you Ctrl+Z it?** — No; that path calls `storage.saveCanvas` directly and never touches `canvasStore`.
12. **You "safe delete" a canvas and its nodes show up on the neighbouring canvas. Which store function inserted them?** — None. `deleteActiveCanvas("safe")` appended them to the neighbour's saved JSON with `storage.saveCanvas`, then `openCanvas` → `loadDoc` replaced the whole `nodes` array (so, like any `loadDoc`, the undo history is empty afterwards).
