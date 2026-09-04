# Chapter 06 — Around the canvas: dock, tabs strip, rails, context menu, clipboard, previews and fullscreen

> **FP1-2 note (2026-09-05):** the canvas no longer mounts the Library clip editor and node double-click no longer opens it — the **Inspector** panel (`src/inspector/`, `docs/handbook/inspector.md`) follows the selection with `MediaView` as the one preview box, and double-click goes fullscreen (`media.fullscreen`). The editor described here still exists for the Library tab and the Documents embed until FP1-6 replaces it. Paths and line anchors below are as-built history.
>
> **FP1-3 note (2026-09-05):** `MediaView` gained the colour-grade overlay — the ONE WebGL2 canvas (`src/media/grade/renderer.ts`, leased through `useGradeOverlay`) parked over the media element with the same `object-fit: contain`, painting each presented frame through the grade's LUT; the Inspector's Edit tab gained the real **Basic** and **HSL** adjust tabs (`src/inspector/grade/`). See `docs/handbook/color-pipeline.md`.
>
> **FP1-4 note (2026-09-05):** the left side of the canvas is the **left dock** now (`src/sidebar/LeftDock.tsx`): an icon strip + one panel from the `sidebarPanels` registry — Navigator (`src/navigator/`), Lines & B-Rolls (the `LinesNav` this chapter describes, moved in whole; `LeftRail.tsx` is deleted), and the canvas **Library** panel, which moved here from the right tools rail (`CanvasLibPanel` is gone; `ToolsRail` keeps Inspector + Terminal on the canvas host). `libOpen.canvas` is derived from the dock. See `docs/handbook/sidebar-and-dock.md` and `navigator.md`.


> **Files covered:** `src/BrollCanvasApp.tsx` (the layout), `src/canvas/DockBar.tsx`, `src/canvas/dockDrag.ts`, `src/canvas/TopBar.tsx`, `src/canvas/TabsBar.tsx`, `src/canvas/StatusBar.tsx`, `src/canvas/Toasts.tsx`, `src/canvas/ContextMenu.tsx`, `src/canvas/CanvasActions.tsx`, `src/canvas/ModelPicker.tsx`, `src/canvas/RenameBar.tsx`, `src/canvas/LeftRail.tsx`, `src/canvas/ToolsRail.tsx`, `src/canvas/LinesNav.tsx`, `src/canvas/clipboard.ts`, `src/canvas/openMediaEditor.ts`, `src/canvas/frameAssign.ts`, `src/preview/displayable.ts`, `src/media/Fullscreen.tsx`, `src/media/SizeCtl.tsx` (the retired `NodeEditor`, `GalleryDock`, `LeftPanel`, `RightPanel`, `HoverPreview` and `PlayerModal` files were removed in Phase 0 — see chapter 17)
> **Read this after:** chapters 04 and 05   **Time to read:** ~75 min

---

## 1. What this part is for (plain words)

Chapter 05 explained the big dotted drawing surface (React Flow) and the cards on it. This chapter is about **everything that sits around that surface**: the bar at the top, the strip of canvas tabs, the little dock at the bottom with the tool buttons, the thin rails on the left and right edges, the side panels that slide open (lines navigator, embedded library, terminal), the right-click menu, the tiny status readout, the pop-up toast messages, the rename bar, the fullscreen viewer, and the copy/paste logic.

People call this kind of UI the **"chrome"** (the frame around the main content, the way a web browser's address bar and tabs are the chrome around a web page). None of it *stores* canvas content; it only *shows* state and *triggers* actions. The content itself lives in the stores from chapter 04.

One piece of history you need: this area used to carry **six files that were not mounted anywhere** (leftovers from an older design — a right-hand inspector, a node editor, a frame dock, a gallery dock, a floating hover card and a player modal), and two of them did not even compile. **Phase 0 deleted all six** (see the Migration log in chapter 17); the one live thing that lived inside them — the frame-assignment helpers — moved to `src/canvas/frameAssign.ts`. This chapter now describes only what is on screen, and keeps a short "removed" stub where each old section was, so older notes still make sense.

---

## 2. Words you need to know first

- **chrome** — the frame of buttons, bars and panels around the main content area (here: around the React Flow canvas).
- **component** — a JavaScript function that returns what to draw (JSX). `DockBar`, `TopBar`, `Toasts` are components.
- **mount / unmount** — a component is *mounted* when React has put it on the page and *unmounted* when React removes it. An unmounted component's local state is thrown away. A file that no other file imports is **not mounted at all** — it is dead code.
- **prop** — an input to a component, like a function argument (`<ToolsRail host="canvas" />` passes the prop `host`).
- **hook** — a function named `use…` called inside a component to read state or set up behavior (`useState`, `useEffect`, `useRef`, `useApp`, `useCanvas`).
- **`useState`** — local state inside one component (for example the text being typed into the rename box).
- **`useEffect`** — code that runs *after* React draws, and again when listed inputs change; it may return a cleanup function that runs before the next run or on unmount.
- **`useRef`** — a small box (`ref.current`) that survives redraws without causing them (used for the live `<video>` element, or for drag bookkeeping).
- **`useMemo`** — a hook that recomputes a value only when its listed inputs change (used to parse a joined string back into rows without redoing it on every redraw).
- **`requestAnimationFrame` / "next animation frame"** — asks the browser to run a function right before it paints the next frame (about 16 ms later). Used here to let React Flow finish drawing a node before we glide the camera to it.
- **zustand store** — a tiny library that keeps app data in one JavaScript object and lets components **subscribe** to one piece of it. The two stores here are `useApp` (UI state — `src/state/appStore.ts`) and `canvasStore` / `useCanvas` (the open canvas's nodes and edges — `src/state/canvasStore.ts`). Chapter 04 explains both fully.
- **selector** — the little function you hand a store hook to pick one value: `useApp((s) => s.tool)`. The component redraws only when *that* value changes (compared with `===`).
- **primitive selector** — a selector that returns a string or number instead of a fresh array/object. Several files here build a joined string (using the odd separator `"␞"`) so the comparison stays cheap and stable. Section 7 explains why.
- **`getState()`** — reading a store *outside* React (inside a click handler): `useApp.getState().toast("Saved")`. It does not subscribe.
- **controller** — `src/state/controller.ts`: the only module that loads/saves canvases and ingests files (chapter 04). Chrome components call it; they never touch storage themselves.
- **React Flow instance / `getRf()`** — the object React Flow gives us to control the view (`fitView`, `setCenter`, `screenToFlowPosition`). `src/canvas/rfInstance.ts` keeps one module-level handle to it (chapter 05).
- **screen coordinates vs flow coordinates** — screen = pixels from the top-left of the window (`e.clientX/Y`); flow = the canvas's own coordinate system that moves with pan/zoom. `rf.screenToFlowPosition({x,y})` converts screen → flow.
- **viewport** — React Flow's `{x, y, zoom}`: where the camera is.
- **pointer events** — `pointerdown` / `pointermove` / `pointerup`, the modern unified mouse/touch/pen events. `setPointerCapture` tells the browser "send all further pointer events to this element until release, even if the pointer leaves it".
- **HTML5 drag-and-drop** — the browser's built-in `dragstart` / `drop` event system. This app deliberately does **not** use it for internal drags (see dockDrag).
- **ghost element** — a throwaway `<div>` that follows the pointer to show what is being dragged.
- **WebView2** — the Edge/Chromium engine that Tauri uses to draw the app on Windows (chapter 03).
- **Tauri plugin-fs / plugin-dialog** — the JavaScript APIs that let the web page ask the Rust side to open a native "Save as…" dialog and write/copy a file (chapter 03).
- **context menu** — the right-click menu. Here it is a data-driven React component: anything can open it by handing it a list of items.
- **flyout** — a sub-menu that opens to the side when you hover a parent item.
- **toast** — a small message that appears briefly and disappears by itself.
- **modal / overlay** — a full-window layer drawn on top of everything (fullscreen viewer, cheatsheet, prompt-append box).
- **z-index** — the CSS number that decides which overlapping element is on top.
- **absolute vs in-flow layout** — `position: absolute` elements float over their parent and do not push siblings around; **in-flow flex siblings** share the row and shrink each other. The chrome uses both, and the difference matters (section 7).
- **capture phase** — `addEventListener(type, fn, true)`: the listener fires *before* the normal (bubbling) listeners. Overlays use it to grab a key before the canvas shortcuts see it. `e.stopImmediatePropagation()` then stops every other listener.
- **`localStorage`** — a tiny key→string store in the browser that survives restarts. Panel widths and tile sizes are kept there under `bcv:*` keys.
- **IndexedDB / poster store** — the bigger browser database where image/video bytes (blobs) live (chapter 04 and 08). Chrome code reads blobs through `getStorage().getPoster(key)`.
- **blob / object URL** — a blob is a chunk of bytes in memory; an object URL (`blob:…`) is a temporary address a `<video>` or `<img>` can load it from. `src/media/posterUrls.ts` caches key → object URL (chapter 08).
- **`convertFileSrc` / `toMediaSrc`** — turns a real disk path into a URL the webview may load (chapter 03, 08).
- **undo snapshot** — `canvasStore.snapshot()` saves a copy of nodes+edges onto the undo stack. `mutate(fn)` snapshots by default; `mutate(fn, { snapshot: false })` and `updateNodeData(...)` do not (chapter 04).
- **`rev`** — a counter in `canvasStore` that goes up on every change; the autosave watches it (chapter 04).
- **stamp (`lineId` / `markId`)** — a field the Documents tab writes into a generator's `data` so the canvas knows which script line / b-roll mark it belongs to (chapter 12).
- **frame clone** — a copy of an image node made only to serve as a generator's start/end frame (`data.frameClone = true`) (chapter 10).
- **`tsc --noEmit` / type check** — running the TypeScript compiler only to find type errors, producing no files. `npm run build` does this first (chapter 02).
- **GSAP** — an animation library; a **tween** moves a value (here: opacity/scale/x) smoothly from A to B over a duration.
- **lucide-react** — the icon library (`<Hand />`, `<Trash2 />`, …).

---

## 3. The big picture

### 3.1 The layout skeleton (what mounts where)

Everything in this chapter is mounted from one place: [BrollCanvasApp.tsx:65-96](../../src/BrollCanvasApp.tsx#L65). Read it with the drawing below.

```text
window
└── <ReactFlowProvider>                                      BrollCanvasApp.tsx:66
    ├── div.app-shell  (flex column, full height)            :67   CSS styles.css:38
    │   ├── <TopBar/>                 42px                     :68
    │   ├── <TabsBar/>  (only when view === "canvas") 36px    :69
    │   ├── div.canvas-wrap  (flex ROW; display:none when      :70   CSS :39 + :1697
    │   │   │               view !== "canvas" — NOT unmounted)
    │   │   ├── <LeftRail/>                  38px              :71
    │   │   ├── <LinesNav/>   (if linesOpen) 200–520px         :72
    │   │   ├── div.canvas-stage (flex:1, position:relative)   :73   CSS :1696
    │   │   │   ├── <FlowCanvas/>   ← chapter 05               :74
    │   │   │   │     └── ZoomBadge (bottom-right, inside RF)   FlowCanvas.tsx:517
    │   │   │   ├── <CanvasActions/>   absolute top-center     :75
    │   │   │   ├── <LibraryEditor/>   absolute right edge     :76   (chapter 11)
    │   │   │   ├── <RenameBar/>       absolute top-center     :77
    │   │   │   ├── <DockBar/>         absolute bottom-center  :78
    │   │   │   └── <StatusBar/>       absolute bottom-left    :79
    │   │   ├── <CanvasLibPanel/> (if libOpen.canvas) 340px–70vw :81
    │   │   ├── <TerminalPanel/>  (if open) 280px–60vw, def 360 :82   (chapter 09)
    │   │   └── <ToolsRail host="canvas"/>   38px              :83
    │   ├── <LibraryView/>   (only when view === "library")    :85
    │   ├── <PromptsView/>   (view === "prompts")              :86
    │   ├── <DocsView/>      (view === "docs")                 :87
    │   ├── <SettingsView/>  (view === "settings")             :88
    │   ├── <ProcessesView/> (view === "processes")            Phase 4 — runs, queue, cancel
    │   ├── <PromptPicker/>  (overlay, chapter 13)             :89
    │   └── <FullscreenOverlay/>  (fixed, z 200)               :90
    ├── <Cheatsheet/>   (modal, chapter 15)                    :92
    ├── <Toasts/>       (fixed bottom-center)                  :93
    ├── <ContextMenu/>  (fixed, z 90)                          :94
    └── div.boot "Loading canvas…" while !ready                :95
```

Before a project is chosen, the component returns only `<ProjectGate/>` + `<Toasts/>` ([BrollCanvasApp.tsx:56-63](../../src/BrollCanvasApp.tsx#L56)); the whole shell above is not drawn.

**The key sentence: the canvas chrome is a flex row of in-flow panels (rail, navigator, stage, library, terminal, rail), plus a handful of absolutely-positioned overlays inside `canvas-stage`, plus three fixed overlays (toasts, context menu, fullscreen) that live outside the stage.**

### 3.2 Who reads what, who calls what

```text
           ┌───────────────────────────── appStore (useApp) ─────────────────────────────┐
           │ view · tool · spaceHeld · interacting · hover · toasts · ctxMenu · fullscreen │
           │ linesOpen · libOpen{canvas,docs} · renamingNode · inspectorW · pendingFocus    │
           │ queuePending · canvases · activeId · promptAppend · focusPromptId                │
           └────────────▲──────────────────────────────────────────────────▲──────────────┘
       subscribe/write  │                                                  │ write
   ┌────────────────────┴──────────────┐                 ┌─────────────────┴──────────────────┐
   │ TopBar  TabsBar  DockBar  LeftRail │                 │ FlowCanvas (chapter 05) opens menus,│
   │ ToolsRail  CanvasLibPanel  LinesNav│                 │ sets interacting; nodes set hover;  │
   │ RenameBar  StatusBar  Toasts       │                 │ useShortcuts (ch.15) sets renaming, │
   │ ContextMenu  FullscreenOverlay     │                 │ spaceHeld, calls clipboard          │
   └──────┬───────────┬────────┬────────┘                 └─────────────────────────────────────┘
          │           │        │
          ▼           ▼        ▼
   controller.ts   canvasStore   feature modules
   (switch/create/ (addGenNode,  (genFeature.rearrange / togglePick,
   delete/rename   addTextNode,  frameAssign.assignFrame*, clipboard.paste*,
   canvas, import, mutate,       openMediaEditor → libraryStore.openEditor,
   leaveProject)   updateNodeData) canvasBridge.sendToLibrary)
```

**Analogy.** Think of a TV studio. The canvas (chapter 05) is the stage where the show happens. This chapter is the *control room around the stage*: the light switches (dock), the channel list (tabs), the wall clock (status bar), the intercom (toasts), the clipboard on the desk (copy/paste), the monitors you can slide out (library panel, terminal, lines navigator), and the big screen you can throw a picture onto (fullscreen). The control room never *is* the show; it presses buttons that tell the stage (stores + controller) what to do, and it watches the stage (subscribes) to show what is going on.

### 3.3 Live vs leftover — the honest inventory

I grepped every file in `src/` for imports of each component. This is the result (mount sites are in [BrollCanvasApp.tsx](../../src/BrollCanvasApp.tsx), [FlowCanvas.tsx](../../src/canvas/FlowCanvas.tsx), [DocsView.tsx:917](../../src/docs/DocsView.tsx#L917), and the gen nodes):

| File | Status today | Evidence |
| --- | --- | --- |
| `DockBar.tsx`, `dockDrag.ts` | **live** | mounted at BrollCanvasApp:78 |
| `TopBar.tsx` | **live** | :68 |
| `TabsBar.tsx` | **live** (canvas view only) | :69 |
| `StatusBar.tsx` | **live** | :79 |
| `Toasts.tsx` | **live** (twice: gate + shell) | :60 and :93 |
| `ContextMenu.tsx` | **live** | :94 |
| `CanvasActions.tsx` | **live** | :75 |
| `RenameBar.tsx` | **live** | :77 |
| `LeftRail.tsx` | **live** | :71 |
| `LinesNav.tsx` | **live** (when `linesOpen`) | :72 |
| `ToolsRail.tsx` (`ToolsRail`, `CanvasLibPanel`) | **live** (canvas + docs host) | :81, :83, DocsView:917 |
| `ModelPicker.tsx` | **live** (inside generator cards) | ImageGenNode:180, VideoGenNode:233 |
| `clipboard.ts` | **live** (`copySelection`, `pasteAt`) | useShortcuts.ts:9,47,52 |
| `openMediaEditor.ts` | **live** (double-click a card) | FlowCanvas:319 |
| `Fullscreen.tsx` | **live** | BrollCanvasApp:90 |
| `SizeCtl.tsx` | **live** (Library view) | LibraryView:712 |
| `displayable.ts` | **live** — exports only `isDisplayable`, used by FlowCanvas:318 (the panel-facing `useDisplayable`/`spatialOrder` were pruned in Phase 0) | grep |
| `canvas/frameAssign.ts` | **live** — `assignFrame`, `assignFrameFromSpec`, `FrameSpec` (moved verbatim out of the retired `LeftPanel.tsx` in Phase 0); imported by FlowCanvas, ToolsRail, spawnGens, tests/batchOps.test.ts | grep |
| `panels/LeftPanel.tsx` (component) | **removed in Phase 0** | chapter 17 |
| `panels/RightPanel.tsx` | **removed in Phase 0** | chapter 17 |
| `canvas/NodeEditor.tsx` | **removed in Phase 0** (it also did not type-check — it used `nodeEditor`/`setNodeEditor`, which `AppState` never had) | chapter 17 |
| `preview/HoverPreview.tsx` | **removed in Phase 0**; hover playback happens *inside* the card (see 4.12) | AssetNode:89, GenVideoNode:74 |
| `preview/PlayerModal.tsx` | **removed in Phase 0** (it also did not type-check — `playerNodeId`/`openPlayer` were not in `AppState`) | chapter 17 |
| `canvas/GalleryDock.tsx` | **removed in Phase 0** | chapter 17 |

> **Why the dead files never broke the running app, and why they still had to go:** Vite only bundles files that are reachable from `main.tsx` by imports, so unmounted files never reached the browser. But `npm run build` runs `tsc --noEmit` over *all* of `src` and `tests` ([tsconfig.json](../../tsconfig.json) `"include": ["src", "tests"]`), so the two broken files (plus `src/docs/SourceEditor.tsx`, chapter 12) made the production build fail. Phase 0 deleted them; `tsc` is green and `npm run check` (typecheck + tests) is the gate every commit must pass.

---

## 4. Step by step: what happens when… (the traces)

### 4.1 Life of a dock **click** on "+ Image Gen"

1. You press the mouse on the Image Gen button. `onPointerDown` fires and calls `startDockDrag("imageGen", e, () => addAtCenter("imageGen"))` ([DockBar.tsx:38](../../src/canvas/DockBar.tsx#L38)).
2. `startDockDrag` captures the pointer on the button ([dockDrag.ts:17](../../src/canvas/dockDrag.ts#L17)), remembers the start position, and attaches `pointermove` / `pointerup` listeners ([dockDrag.ts:57-58](../../src/canvas/dockDrag.ts#L57)).
3. You release without moving (less than `CLICK_DISTANCE = 5` px, [dockDrag.ts:13](../../src/canvas/dockDrag.ts#L13)). `onUp` sees `dist < CLICK_DISTANCE` and calls the `onClick` fallback ([dockDrag.ts:45-48](../../src/canvas/dockDrag.ts#L45)).
4. `addAtCenter` asks React Flow to convert the middle of the window to flow coordinates and calls `canvasStore.getState().addGenNode("imageGen", pos)` ([DockBar.tsx:14-22](../../src/canvas/DockBar.tsx#L14)).
5. `addGenNode` takes an undo snapshot, builds a node `{ id: newId("imageGen"), type: "imageGen", position: cascadeFrom(pos, nodes), data: { prompt:"", model:"nano-banana-2", aspect:"9:16", batch:1 }, width: 380 }` and appends it, bumping `rev` ([canvasStore.ts:209-211](../../src/state/canvasStore.ts#L209)). `cascadeFrom` nudges the spot down-right by 32 px until no other node's top-left corner is within 24 px, giving up after 16 nudges ([canvasStore.ts:389-384](../../src/state/canvasStore.ts#L389)).
6. React Flow re-renders with the new node; the autosave (chapter 04) writes it ~500 ms later. **Undoable: yes. Persisted: yes.**

### 4.2 Life of a dock **drag** (pointer ghost)

1. Same start as 4.1. You move more than 5 px. `onMove` creates the ghost once (`ensureGhost`: a `div.dock-ghost` appended to `document.body` with the text "+ Image Gen") and moves it to the pointer ([dockDrag.ts:22-36](../../src/canvas/dockDrag.ts#L22)). The ghost is `position: fixed; z-index: 60; pointer-events: none; transform: translate(-50%,-50%)` ([styles.css:103-109](../../src/styles.css#L103)) — so it sits centered on the cursor and never steals the pointer.
2. You release. `onUp` releases capture, removes listeners, removes the ghost ([dockDrag.ts:39-42](../../src/canvas/dockDrag.ts#L39)).
3. It asks the browser what is under the pointer: `document.elementFromPoint(x, y)` and checks `el.closest(".react-flow")` ([dockDrag.ts:50-52](../../src/canvas/dockDrag.ts#L50)). Only if the drop landed on the React Flow pane does it call `addGenNode(kind, rf.screenToFlowPosition({x,y}))` ([dockDrag.ts:53](../../src/canvas/dockDrag.ts#L53)). Drop it on a side panel → nothing happens.
4. From here it is step 5-6 of 4.1.

**Why pointer events and a ghost, not HTML5 drag-and-drop?** The file header says it plainly: *"Tauri's OS file-drop handler (dragDropEnabled) swallows HTML5 drag events inside WebView2 on Windows — and we need that handler to receive real file paths. So dock dragging is done with plain pointer events + a ghost element instead."* ([dockDrag.ts:4-7](../../src/canvas/dockDrag.ts#L4)). Chapter 03 explains `dragDropEnabled`.

### 4.3 Life of a view switch (TopBar → Library and back)

**Phase 7:** the button dispatches `view.set { view: "library" }`; the handler looks the id up in the tab registry (`NOT_FOUND` names the registered tabs) and then sets `appStore.view`; `PluginTabs` mounts the tab's component. A plugin tab takes exactly the same path.

1. You click "Library" in the top bar → `setView("library")` ([TopBar.tsx:41](../../src/canvas/TopBar.tsx#L41)).
2. `setView` writes `{ view, hover: null }` ([appStore.ts:137](../../src/state/appStore.ts#L137)) — it also clears any hover so no card keeps playing.
3. `BrollCanvasApp` re-renders: `TabsBar` unmounts (`view === "canvas" &&` at [BrollCanvasApp.tsx:69](../../src/BrollCanvasApp.tsx#L69)); the whole `canvas-wrap` gets `style={{display:"none"}}` **but stays mounted** ([BrollCanvasApp.tsx:70](../../src/BrollCanvasApp.tsx#L70)) — so React Flow keeps its viewport and measured nodes; `<LibraryView/>` mounts ([BrollCanvasApp.tsx:85](../../src/BrollCanvasApp.tsx#L85)).
4. Click "Canvas" → the reverse: `LibraryView` unmounts (its local component state is gone; its zustand store keeps the data), `canvas-wrap` becomes visible again instantly.
5. Keyboard: while `view !== "canvas"`, `useShortcuts` ignores canvas shortcuts ([useShortcuts.ts:64](../../src/shortcuts/useShortcuts.ts#L64)).

### 4.4 Life of a canvas tab click / rename / delete

- **Click a tab:** `switchToCanvas(c.id)` ([TabsBar.tsx:36](../../src/canvas/TabsBar.tsx#L36)) → controller saves the current canvas first (`saveNow`), then `openCanvas(id)` loads the document into `canvasStore`, restores the viewport, updates the index and refreshes the tab list ([controller.ts:161-166](../../src/state/controller.ts#L161)). Async; nothing to undo (undo history is per open canvas).
- **Double-click the active tab:** only allowed when `c.id === activeId` ([TabsBar.tsx:31-41](../../src/canvas/TabsBar.tsx#L31)); an `<input autoFocus>` replaces the name; Enter or blur calls `commit` → `renameActiveCanvas(draft.trim())` ([TabsBar.tsx:18-27](../../src/canvas/TabsBar.tsx#L18)) → `canvasStore.rename` + `saveNow` ([controller.ts:241-235](../../src/state/controller.ts#L241)). Escape cancels.
- **"+" button:** `createCanvas()` ([TabsBar.tsx:60](../../src/canvas/TabsBar.tsx#L60)) → new empty doc `Canvas N`, saved, appended to the index, opened ([controller.ts:169-177](../../src/state/controller.ts#L169)).
- **Duplicate:** `duplicateActiveCanvas()` ([TabsBar.tsx:65](../../src/canvas/TabsBar.tsx#L65)) → serializes the current canvas under a new id named `"<name> copy"`, inserts it right after the current one ([controller.ts:180-192](../../src/state/controller.ts#L180)).
- **Trash:** toggles a tiny local `delMenu` ([TabsBar.tsx:63](../../src/canvas/TabsBar.tsx#L63)) with two choices: "Safe delete — move nodes to the other canvas" → `deleteActiveCanvas("safe")` ([TabsBar.tsx:77](../../src/canvas/TabsBar.tsx#L77)) and "Delete canvas + its library items" → `deleteActiveCanvas("purge")` ([TabsBar.tsx:86](../../src/canvas/TabsBar.tsx#L86)). Safe mode appends every node/edge onto the previous canvas, offset to the right of its right-most node, and retargets the library's "canvas root"; purge mode removes the library items that belonged to this canvas ([controller.ts:195-230](../../src/state/controller.ts#L195)). The menu closes when the mouse leaves it ([TabsBar.tsx:67](../../src/canvas/TabsBar.tsx#L67)).
- **Keyboard twins:** `Ctrl+T`, `Ctrl+Tab`, `Ctrl+Shift+Tab`, `Ctrl+1…9` live in [keymap.ts:180-180](../../src/shortcuts/keymap.ts#L180) and call `createCanvas` / `cycleCanvas` / `jumpToCanvas` (chapter 15). One detail: the `Ctrl+1…9` table entry has an empty `action` (the table cannot know which digit you pressed); the real call `jumpToCanvas(Number(e.key))` is special-cased at the top of `dispatchShortcut` ([keymap.ts:209-207](../../src/shortcuts/keymap.ts#L209)). The comment on that table entry saying it is "handled in useShortcuts" is stale — it is handled inside `keymap.ts` itself.

### 4.5 Life of a toast

1. Any module calls `useApp.getState().toast("Select one or more video generators first")` (for example [frameAssign.ts:22](../../src/canvas/frameAssign.ts#L22), [LinesNav.tsx:39](../../src/canvas/LinesNav.tsx#L39), [controller.ts:315](../../src/state/controller.ts#L315)).
2. `toast` appends `{ id, text }` to `toasts`, keeping at most the last 3 old ones plus the new one (`s.toasts.slice(-3)`), and schedules `dismissToast(id)` after **2600 ms** ([appStore.ts:159-164](../../src/state/appStore.ts#L159)).
3. `<Toasts/>` subscribes to `toasts` and draws one `div.toast` per entry inside `div.toasts` ([Toasts.tsx:4-16](../../src/canvas/Toasts.tsx#L4)) — fixed at bottom-center, 84 px up, z-index 70 ([styles.css:122-130](../../src/styles.css#L122)).
4. 2.6 s later the timer removes it. Nothing is saved; nothing is undoable.

### 4.6 Life of a right-click (context menu)

1. You right-click a card. React Flow calls `onNodeContextMenu` in FlowCanvas ([FlowCanvas.tsx:312-389](../../src/canvas/FlowCanvas.tsx#L312)). It builds an array of `CtxMenuItem` objects (pile actions, "Send to Library", batch items with flyout `children`, frame-spawn items, Delete, Rearrange) and calls `useApp.getState().openCtxMenu({ x: e.clientX, y: e.clientY, items })` ([FlowCanvas.tsx:369](../../src/canvas/FlowCanvas.tsx#L369)). Other openers: selection-box right-click ([FlowCanvas.tsx:400-428](../../src/canvas/FlowCanvas.tsx#L400)), edge right-click ("Delete connection", [FlowCanvas.tsx:413-443](../../src/canvas/FlowCanvas.tsx#L413)), empty pane right-click ("Add text note", [FlowCanvas.tsx:448-474](../../src/canvas/FlowCanvas.tsx#L448)), paste ambiguity ([clipboard.ts:119-125](../../src/canvas/clipboard.ts#L119)), Library tiles ([LibraryView.tsx:333](../../src/library/LibraryView.tsx#L333)) and the docs text editor ([TextEditor.tsx:151](../../src/docs/TextEditor.tsx#L151)).
2. `openCtxMenu` just stores the object in `ctxMenu` ([appStore.ts:156](../../src/state/appStore.ts#L156)).
3. `<ContextMenu/>` subscribes to `ctxMenu`; when it becomes non-null it draws a full-window `div.ctx-backdrop` (z 90) and a `div.ctx-menu` at `left: menu.x, top: menu.y` ([ContextMenu.tsx:55-67](../../src/canvas/ContextMenu.tsx#L55)), and tweens it in with GSAP (scale 0.94→1, 0.13 s) unless the OS asks for reduced motion ([ContextMenu.tsx:45-53](../../src/canvas/ContextMenu.tsx#L45)).
4. Each item is a `MenuRow`. A plain item is a `<button>`; clicking it first closes the menu, then runs `item.run()` ([ContextMenu.tsx:13-21](../../src/canvas/ContextMenu.tsx#L13)). An item with `children` renders a label with a `›` caret and opens a `div.ctx-menu.ctx-flyout` on hover ([ContextMenu.tsx:24-38](../../src/canvas/ContextMenu.tsx#L24)) — positioned just to the right ([styles.css:1542](../../src/styles.css#L1542)).
5. Pressing the pointer on the backdrop closes the menu ([ContextMenu.tsx:56](../../src/canvas/ContextMenu.tsx#L56)); the menu box stops that pointerdown from reaching the backdrop ([ContextMenu.tsx:61](../../src/canvas/ContextMenu.tsx#L61)). Whether the action is undoable depends entirely on what `run` does.

### 4.7 Life of Ctrl+C / Ctrl+V (the canvas clipboard)

1. `useShortcuts` sees a keydown matching the rebindable action `canvas.copy` (default `Ctrl+C`, [keymap.ts:233](../../src/shortcuts/keymap.ts#L233)) and calls `copySelection()` ([useShortcuts.ts:86-50](../../src/shortcuts/useShortcuts.ts#L86)).
2. `copySelection` reads the selected node ids and computes the **workflow closure** — every node reachable from the selection through any edge, in either direction, any distance ([clipboard.ts:25-41](../../src/canvas/clipboard.ts#L25)). It stores **two deep copies** in a module-level variable `clip`: `selection` (exactly the selected nodes + edges among them) and `workflow` (the whole connected group) ([clipboard.ts:51-60](../../src/canvas/clipboard.ts#L51)). It logs `clipboard · copied N node(s) · workflow of M` to the terminal. **This is not the OS clipboard** — nothing leaves the app.
3. `Ctrl+V` (`canvas.paste`) → `pasteAt({ ...lastMouse })` ([useShortcuts.ts:71-55](../../src/shortcuts/useShortcuts.ts#L71)); `lastMouse` is the last screen position seen by a window `pointermove` listener ([mouseTracker.ts](../../src/canvas/mouseTracker.ts)).
4. `pasteAt` converts the mouse to flow coordinates; if the workflow is not bigger than the selection it pastes the selection directly; otherwise it opens the context menu with two choices "Paste selection (N)" / "Paste whole workflow (M)" at the mouse ([clipboard.ts:113-126](../../src/canvas/clipboard.ts#L113)).
5. `pasteGraph(which, at)` builds an `idMap` old → `newId(type)`, shifts every node so the group's top-left lands at the paste point (`dx = at.x - minX`), re-points each node's `data.genId` / `data.batchId` to the new ids **or deletes the field if its owner was not copied**, re-creates internal edges with `newId("edge")`, then takes one snapshot and one `mutate` that deselects everything else and appends the pasted nodes selected ([clipboard.ts:64-109](../../src/canvas/clipboard.ts#L64)). **Undoable: one step. Persisted: yes.**

> Note: the `DUPLICATE_OFFSET = 28` constant lives in `canvasStore` and is used by `duplicateSelected` (`Ctrl+D`), not by the clipboard ([canvasStore.ts:45](../../src/state/canvasStore.ts#L45), [canvasStore.ts:309-330](../../src/state/canvasStore.ts#L309)). Paste lands at the mouse, not at an offset.

### 4.8 Life of F2 rename

1. With exactly one node selected, `F2` → `app.setRenamingNode(sel[0].id)` (or `null` if already renaming) ([useShortcuts.ts:77-64](../../src/shortcuts/useShortcuts.ts#L77)).
2. `<RenameBar/>` subscribes to `renamingNode`; when set it reads the node's current `data.name`, copies it into local `val`, focuses and selects the input ([RenameBar.tsx:9-19](../../src/canvas/RenameBar.tsx#L9)). It floats at the top-center of the stage ([styles.css:1951](../../src/styles.css#L1951)).
3. Enter → `commit`: `updateNodeData(nodeId, { name: val })` (no undo snapshot), and if the node has a `libraryItemId` it also renames the library twin via a dynamic `import("../library/libraryStore")` ([RenameBar.tsx:22-27](../../src/canvas/RenameBar.tsx#L22)). Escape or F2 closes without saving ([RenameBar.tsx:36](../../src/canvas/RenameBar.tsx#L36)). **Undoable: no (updateNodeData). Persisted: yes (rev bump).**

### 4.9 Life of a double-click on a card (what *really* opens)

1. React Flow fires `onNodeDoubleClick` ([FlowCanvas.tsx:305-320](../../src/canvas/FlowCanvas.tsx#L305)). If the node is not displayable (`isDisplayable`: an asset / genImage / genVideo with `status === "ready"`, [displayable.ts:11-16](../../src/preview/displayable.ts#L11)) nothing happens.
2. Otherwise it dynamically imports `./openMediaEditor` and calls `openMediaEditor(node)`.
3. `openMediaEditor`: if the node already has a `libraryItemId` that exists in the library store → `lib.openEditor(id)` straight away ([openMediaEditor.ts:45-48](../../src/canvas/openMediaEditor.ts#L45)). Otherwise it "librarifies" the node: computes an identity (`blobKey ?? path ?? node.id`), hashes it into a fake `hash: "c" + 16 hex` with a tiny DJB-style loop (a classic string-hash recipe: start from a magic number, and for each character multiply by 33 and add the character code — not cryptographic, just fast and stable) ([openMediaEditor.ts:17-26](../../src/canvas/openMediaEditor.ts#L17)), warms the object-URL cache for its blob/poster ([openMediaEditor.ts:67-74](../../src/canvas/openMediaEditor.ts#L67)), calls `lib.ingestExternal(entry, { canvasId, canvasName })` which finds-or-creates a virtual `canvas://<id>` root and upserts the item ([libraryStore.ts:466-500](../../src/library/libraryStore.ts#L466)), patches `mediaKind`, `mediaBlobKey`, `posterKey` and provenance `origin { prompt, projectId, projectName, createdAt }` ([openMediaEditor.ts:84-91](../../src/canvas/openMediaEditor.ts#L84)), stamps the node with `libraryItemId` ([openMediaEditor.ts:94](../../src/canvas/openMediaEditor.ts#L94)) and opens the editor.
4. `<LibraryEditor/>` — mounted inside `canvas-stage` ([BrollCanvasApp.tsx:76](../../src/BrollCanvasApp.tsx#L76)) — reads `editingId` and slides in as the right-hand editor (chapter 11 owns it).

So **double-click opens the Library clip editor, not a preview modal and not an inspector**. The comment at [FlowCanvas.tsx:287-300](../../src/canvas/FlowCanvas.tsx#L287) ("One click = metadata panel; double click = preview panel") is stale.

### 4.10 Life of a click in the Lines navigator

1. `LeftRail`'s only button toggles `linesOpen` ([LeftRail.tsx:10](../../src/canvas/LeftRail.tsx#L10)); `BrollCanvasApp` mounts `<LinesNav/>` when it is true ([BrollCanvasApp.tsx:72](../../src/BrollCanvasApp.tsx#L72)).
2. `LinesNav` makes sure the Documents store is loaded for the project ([LinesNav.tsx:47-49](../../src/canvas/LinesNav.tsx#L47)) and picks the one document whose `projectId` matches ([LinesNav.tsx:50-53](../../src/canvas/LinesNav.tsx#L50)).
3. You click a line row → `jumpToStamp("lineId", line.id, doc.name, projectId)` ([LinesNav.tsx:167](../../src/canvas/LinesNav.tsx#L167)).
4. If a node on the **current** canvas carries `data.lineId === value`, `centerOn(id)` selects it (no snapshot) and on the next animation frame calls `getRf().fitView({ nodes:[{id}], duration: 420, maxZoom: 1, padding: 0.4 })` ([LinesNav.tsx:21-29](../../src/canvas/LinesNav.tsx#L21)).
5. Otherwise it looks for a canvas in this project named `"<docName> · UGC"` (for `lineId`) or `"<docName> · B-Rolls"` (for `markId`) in the storage index ([LinesNav.tsx:36-38](../../src/canvas/LinesNav.tsx#L36)). Not found → toast "Build the canvases first" ([LinesNav.tsx:39](../../src/canvas/LinesNav.tsx#L39)). Found → `setPendingFocus({ key, value })` then `switchToCanvas(meta.id)` ([LinesNav.tsx:40-41](../../src/canvas/LinesNav.tsx#L40)).
6. After the switch, FlowCanvas's effect on `[pendingFocus, canvasId]` finds the stamped node, clears `pendingFocus`, selects it and glides to it ([FlowCanvas.tsx:249-274](../../src/canvas/FlowCanvas.tsx#L249)). If the node is not there yet (still the wrong canvas) the effect simply waits for the next run.

### 4.11 Life of "Fullscreen"

1. Something calls `useApp.getState().setFullscreen({ kind: "image"|"video", src, name?, libraryItemId? })` — the card's fullscreen button ([GenImageNode.tsx:91](../../src/canvas/nodes/GenImageNode.tsx#L91), [GenVideoNode.tsx:104](../../src/canvas/nodes/GenVideoNode.tsx#L104)), or the Library editor ([LibraryView.tsx:1188](../../src/library/LibraryView.tsx#L1188) — the only caller that passes `libraryItemId`). Those are the only live openers (grep `setFullscreen(`).
2. `<FullscreenOverlay/>` (mounted at [BrollCanvasApp.tsx:90](../../src/BrollCanvasApp.tsx#L90)) draws `div.fs-overlay` (fixed, z 200, [styles.css:1776](../../src/styles.css#L1776)) with an `<img>` or a `<video controls autoPlay loop>` ([Fullscreen.tsx:73-101](../../src/media/Fullscreen.tsx#L73)).
3. A **capture-phase** keydown listener handles: `Escape` (always) and `Space` (images only, no Ctrl) → close; for videos the rebindable editor keys `editor.restart`, `editor.playPause`, `editor.screenshot` (only when `libraryItemId` is set — it dynamically imports `takeScreenshot` from LibraryView), `editor.seekBack5s/Fwd5s`, `editor.seekBackFrames/FwdFrames` (3 frames at 30 fps = 0.1 s) ([Fullscreen.tsx:22-58](../../src/media/Fullscreen.tsx#L22), key defaults at [keymap.ts:241-241](../../src/shortcuts/keymap.ts#L241)). Each handled key calls `stopImmediatePropagation()` so nothing below reacts.
4. Images: wheel zooms ×1.15 per notch, clamped 1–6; when zoomed, dragging pans (pointer capture); double-click resets ([Fullscreen.tsx:80-98](../../src/media/Fullscreen.tsx#L80)). Clicking the dark backdrop itself (not the media) closes ([Fullscreen.tsx:68](../../src/media/Fullscreen.tsx#L68)).

### 4.12 Life of a hover (today) — and where `HoverPreview` went (removed in Phase 0)

1. You move the mouse onto a ready video card. `AssetNode` (videos only) or `GenVideoNode` calls `app.setHover({ nodeId })` unless the card is stacked or the user is panning/dragging (`app.interacting`) ([AssetNode.tsx:39-43](../../src/canvas/nodes/AssetNode.tsx#L39), [GenVideoNode.tsx:31-35](../../src/canvas/nodes/GenVideoNode.tsx#L31)).
2. The **same card** sees `hovered === true` and swaps its poster `<img>` for a `<video className="poster" muted autoPlay loop playsInline>` ([AssetNode.tsx:89-90](../../src/canvas/nodes/AssetNode.tsx#L89), [GenVideoNode.tsx:74-75](../../src/canvas/nodes/GenVideoNode.tsx#L74)). Leaving the card sets `hover` back to `null`, the `<video>` unmounts and the decoder is released.
3. `setInteracting(true)` (pan/drag start in FlowCanvas, [FlowCanvas.tsx:475-506](../../src/canvas/FlowCanvas.tsx#L475)) also clears `hover` ([appStore.ts:135](../../src/state/appStore.ts#L135)); `setView` clears it too ([appStore.ts:137](../../src/state/appStore.ts#L137)).

`HoverPreview.tsx` was the **older** design: one floating card near the cursor that appeared after a 300 ms delay and played the file, positioned by the `x`/`y` that `setHover` used to carry. It was never mounted, so Phase 0 deleted it, dropped `x`/`y` from `HoverTarget` (it is `{ nodeId }` now, [appStore.ts:23-25](../../src/state/appStore.ts#L23)), and rewrote the README row that still described it. Only a comment at [styles.css:152](../../src/styles.css#L152) still says "hover-preview videos"; it refers to the inline card video. README line 47 ("videos play inline, muted, in their own card (only the hovered card ever mounts a `<video>`)") describes the code as it is now.

### 4.13 Life of "double-click a clip in the embedded library"

1. Open the library panel with the rail button (`setLibOpen("canvas", true)`, [ToolsRail.tsx:27](../../src/canvas/ToolsRail.tsx#L27)) or by flipping a video generator's Frames/Ingredients pill ([VideoGenNode.tsx:210](../../src/canvas/nodes/VideoGenNode.tsx#L210)).
2. `<CanvasLibPanel/>` mounts `<LibraryView embed={{ mode:"canvas", onDouble: addItemToCanvas, menuExtras }} />` ([ToolsRail.tsx:72-153](../../src/canvas/ToolsRail.tsx#L72)).
3. Double-click a tile → LibraryView calls `embed.onDouble(item)` ([LibraryView.tsx:357-358](../../src/library/LibraryView.tsx#L357)) → `addItemToCanvas(item)`.
4. `addItemToCanvas` builds a `FrameSpec` (absolute path via the item's root + relPath, blob/poster keys, dimensions — [canvasIn.ts:17-38](../../src/library/canvasIn.ts#L17)), sizes the card to height 300 with width clamped 110–560 by aspect (default 9:16), places it at the window center (`cascadeFrom` to avoid stacking), takes a snapshot and appends one `asset` node with `data: { kind, status:"ready", libraryItemId, name, path, blobKey: item.mediaBlobKey, posterKey, width, height, durationSec }`, selected, everything else deselected ([canvasIn.ts:36-80](../../src/library/canvasIn.ts#L36)). **Undoable: yes. Persisted: yes.**
5. Right-click a tile instead → the Library's own context menu includes `menuExtras`: "Add to canvas", and for images "Set as START/END frame (selected gens)" / "Add as ingredient (selected gens)" → `assignFrameFromSpec(spec, slot)` ([ToolsRail.tsx:76-151](../../src/canvas/ToolsRail.tsx#L76)); see 5.19 for what that does.

### 4.14 Life of "Rearrange" (the floating button)

1. Click the top-center "Rearrange" button ([CanvasActions.tsx:24-29](../../src/canvas/CanvasActions.tsx#L24)).
2. `onRearrange` collects the selected node ids (or all ids if nothing is selected) and calls `rearrange(ids)` from `genFeature`, then toasts "Selection rearranged" / "Canvas rearranged" ([CanvasActions.tsx:15-19](../../src/canvas/CanvasActions.tsx#L15)). `rearrange` piles references and unused results, pushes overlapping sections apart, tweens with GSAP and lands as one undo step ([genFeature.ts:817-825](../../src/plugins/gen-kit/genFeature.ts#L817)) — chapter 10 owns the details.

---

## 5. File by file

### 5.1 `src/BrollCanvasApp.tsx` — the layout (who mounts where)

**Phase 7:** the shell renders `<PluginTabs/>` (the visible non-canvas tab from the registry — the canvas stays always-mounted-hidden), `<PluginOverlays/>` once at shell level (the prompt picker used to be mounted twice) and `<PluginPanels slot="canvas-right"/>` where the Terminal panel sits (`src/canvas/PluginSurfaces.tsx`). The boot effect is `registerCoreCommands → registerCorePlugins → loadSettingsAndApply → applyStoredTheme → activatePlugins → initApp`.

**Purpose.** "The whole app as ONE mountable component… tests and future alternate backends can pass their own StorageAdapter through the `storage` prop" ([BrollCanvasApp.tsx:1-5](../../src/BrollCanvasApp.tsx#L1)). Chapter 04 covers boot; here we care about the JSX.

| Export | What | Who uses |
| --- | --- | --- |
| `BrollCanvasApp` (default) | the root component; optional `storage` prop | `src/main.tsx` |
| `BrollCanvasAppProps` | `{ storage?: StorageAdapter }` | main.tsx; tests / a future host shell that injects its own adapter |

**Logic that matters here.**
- It subscribes to exactly three app fields (`linesOpen`, `ready`, `view`) and one projects field ([BrollCanvasApp.tsx:42-45](../../src/BrollCanvasApp.tsx#L42)), so only a view switch, lines toggle or boot flip re-renders the shell.
- `useShortcuts()` installs the global key listeners once ([BrollCanvasApp.tsx:46](../../src/BrollCanvasApp.tsx#L46)).
- The gate branch ([BrollCanvasApp.tsx:56-63](../../src/BrollCanvasApp.tsx#L56)) shows `ProjectGate` + `Toasts` only.
- The shell ([BrollCanvasApp.tsx:65-96](../../src/BrollCanvasApp.tsx#L65)) is drawn in section 3.1. `onContextMenu={(e) => e.preventDefault()}` on `canvas-wrap` ([BrollCanvasApp.tsx:70](../../src/BrollCanvasApp.tsx#L70)) stops the browser's own right-click menu anywhere in the canvas area, so our `ContextMenu` is the only one.
- `<ReactFlowProvider>` wraps *everything*, including the non-canvas views, so hooks like `useViewport` and the `getRf()` handle keep working even while the canvas is hidden.

**Gotchas.** `canvas-wrap` is hidden with `display:none`, not unmounted — its effects (OS drop listener, `pendingFocus` watcher) keep running while you are on another tab. `PromptPicker` is mounted here **and** inside `DocsView` (chapter 13). `TerminalPanel` is a flex sibling inside `canvas-wrap`, so the terminal is only visible on the Canvas view.

### 5.2 `src/canvas/DockBar.tsx` — the bottom dock

**Purpose.** The bottom-center pill of tools ([DockBar.tsx:1-5](../../src/canvas/DockBar.tsx#L1)). Positioned `absolute; left:50%; bottom:18px; z-index:20` ([styles.css:87-92](../../src/styles.css#L87)).

| Export | What | Who uses |
| --- | --- | --- |
| `DockBar` | the component | BrollCanvasApp:78 |

Internal helpers: `screenCenter()` = middle of the window in screen px ([DockBar.tsx:14-16](../../src/canvas/DockBar.tsx#L14)); `addAtCenter(kind)` → `canvasStore.addGenNode(kind, rf.screenToFlowPosition(center))` ([DockBar.tsx:14-22](../../src/canvas/DockBar.tsx#L14)).

Buttons, left to right ([DockBar.tsx:35-86](../../src/canvas/DockBar.tsx#L35)):

| Button | Title | Action | State read |
| --- | --- | --- | --- |
| pointer icon | "Select (V)" | `setTool("select")` | `tool` → `.active` class |
| sticky note | "Text note — attaches information to any node" | `canvasStore.addTextNode(center)` | — |
| hand | "Hand — pan the canvas (H, or hold Space)" | `setTool("hand")` | `tool` |
| image + "Image Gen" | "Add an Image Generation node (click, or drag onto the canvas)" | `startDockDrag("imageGen", e, addAtCenter)` on **pointerdown** | — |
| clapperboard + "Video Gen" | same for video | `startDockDrag("videoGen", …)` | — |
| upload + "Import" | "Import videos or images (you can also just drag files onto the canvas)" | `importViaPicker(center, rf.screenToFlowPosition)` → native file picker → `ingestFiles` ([controller.ts:324-318](../../src/state/controller.ts#L324)) | — |

**Gotchas.** The two Gen buttons have **no `onClick`** — clicks are detected inside `startDockDrag` by the 5 px rule. The dock button CSS sets `touch-action: none` ([styles.css:94-97](../../src/styles.css#L94)) so the browser does not turn the drag into a scroll. README's dock list does not mention the Text-note button; the code has it.

### 5.3 `src/canvas/dockDrag.ts` — pointer-ghost drag

**Purpose.** Drag a new generator from the dock and drop it where you release — without HTML5 drag-and-drop ([dockDrag.ts:1-8](../../src/canvas/dockDrag.ts#L1)).

| Export | What | Who uses |
| --- | --- | --- |
| `startDockDrag(kind, e, onClick)` | begins a pointer-captured drag; `onClick` is the fallback when movement < 5 px | DockBar:60, :68 |

Internal: `CLICK_DISTANCE = 5` ([dockDrag.ts:13](../../src/canvas/dockDrag.ts#L13)); `ensureGhost` lazily creates `div.dock-ghost` ([dockDrag.ts:22-29](../../src/canvas/dockDrag.ts#L22)); `onMove` ([dockDrag.ts:31-36](../../src/canvas/dockDrag.ts#L31)); `onUp` decides click vs drop and only adds when `elementFromPoint(...).closest(".react-flow")` is truthy ([dockDrag.ts:38-55](../../src/canvas/dockDrag.ts#L38)). Full trace in 4.1–4.2.

**Gotchas.** Listeners are attached to the *button* (`target.addEventListener`), which only works because of `setPointerCapture` — without capture the button would stop receiving `pointermove` the moment the pointer left it. The ghost is a raw DOM element, not React; if an exception happened between create and `onUp` it would be orphaned (I found no such path, but it is why `ghost?.remove()` runs before anything else in `onUp`).

### 5.4 `src/canvas/TopBar.tsx` — the top bar

**Phase 7:** the tab buttons are no longer literal JSX. `TopBar` renders `listTabs()` from the kernel UI registry (`src/kernel/registry/ui.ts`) through `useSyncExternalStore` — project-scoped tabs first, then the global group, sorted by `order`; icons are lucide NAMES a manifest gives (`ICONS` map), `iconOnly` keeps Settings icon-only. The unconverted core tabs (Documents, Canvas, Library) are registered by `src/plugins/hostWiring.ts`; Prompts, Processes and Settings come from their plugins. `appStore.view` is a plain string and `view.set` validates it against the registry.

**Purpose.** Project chip + view switcher ([TopBar.tsx:21-49](../../src/canvas/TopBar.tsx#L21)). Height 42 px ([styles.css:48-52](../../src/styles.css#L48)).

| Export | What | Who uses |
| --- | --- | --- |
| `TopBar` | the component | BrollCanvasApp:68 |

Internal `ProjectChip` ([TopBar.tsx:10-19](../../src/canvas/TopBar.tsx#L10)): reads the active project from `useProjects`; clicking it calls `leaveProject()` ("Back to projects (autosaves)") which runs `saveNow()` then `closeProject()` ([controller.ts:141-144](../../src/state/controller.ts#L141)) — `BrollCanvasApp` then falls back to the gate branch.

The switcher is two `span.view-switch` groups: **Documents | Canvas** on the left (project-scoped) and **Prompts | Library | Settings (gear)** on the right with class `global` ([TopBar.tsx:28-47](../../src/canvas/TopBar.tsx#L28)). Each button calls `setView(...)` and gets class `on` when `view` matches ([styles.css:611-622](../../src/styles.css#L611)).

**Gotchas.** The header comment promises a "breadcrumb (app name / editable canvas name) + live zoom readout" ([TopBar.tsx:1-4](../../src/canvas/TopBar.tsx#L1)). **Neither exists in this file any more.** Canvas renaming moved to the tabs strip, and the zoom percentage is `ZoomBadge` inside FlowCanvas ([FlowCanvas.tsx:217-231](../../src/canvas/FlowCanvas.tsx#L217), mounted at :517, CSS `.zoom-badge` [styles.css:1714](../../src/styles.css#L1714)). The CSS rules `.topbar .brand`, `.canvas-name`, `.zoom-readout` ([styles.css:53-61](../../src/styles.css#L53)) are orphans — no JSX uses those classes. (The `view` union used to allow a `"gallery"` value that no button ever set; Phase 0 removed it.)

### 5.5 `src/canvas/TabsBar.tsx` — one tab per canvas

**Purpose.** Tab strip; the right-hand buttons act on the **active** canvas ([TabsBar.tsx:1-5](../../src/canvas/TabsBar.tsx#L1)). Height 36 px ([styles.css:63-66](../../src/styles.css#L63)).

| Export | What | Who uses |
| --- | --- | --- |
| `TabsBar` | the component | BrollCanvasApp:69 (canvas view only) |

State read: `canvases` (list of `CanvasMeta { id, name, updatedAt, projectId? }`) and `activeId` from `useApp` ([TabsBar.tsx:13-20](../../src/canvas/TabsBar.tsx#L13)); local `editingId`, `draft`, `delMenu`. Actions: `switchToCanvas`, `renameActiveCanvas`, `createCanvas`, `duplicateActiveCanvas`, `deleteActiveCanvas("safe"|"purge")` — all from the controller. Full trace in 4.4.

**Gotchas.** Renaming via double-click works only on the active tab ([TabsBar.tsx:32](../../src/canvas/TabsBar.tsx#L32)); on another tab the double-click's first click already switched, so you double-click again. `commit` is also fired by `onBlur`, so clicking elsewhere saves the name. The delete menu (`.del-menu`, z 80, [styles.css:1947](../../src/styles.css#L1947)) hides itself on `onMouseLeave` — move the mouse out and it is gone.

### 5.6 `src/canvas/StatusBar.tsx` — tiny corner readout

**Purpose.** "node count, selection count, ingest queue depth" ([StatusBar.tsx:1](../../src/canvas/StatusBar.tsx#L1)). Bottom-left, `pointer-events: none` so it never blocks the canvas ([styles.css:114-120](../../src/styles.css#L114)).

| Export | What | Who uses |
| --- | --- | --- |
| `StatusBar` | the component | BrollCanvasApp:79 |

Three selectors: `nodes.length`, a `reduce` counting `node.selected`, and `queuePending` ([StatusBar.tsx:6-8](../../src/canvas/StatusBar.tsx#L6)). Shows "N nodes", "N selected" when > 0, and "processing N…" (class `busy`, accent color) when the ingest queue has work. `queuePending` is bumped by `bumpQueue(±n)` from the controller and the gen features (chapter 08/10).

**Gotchas.** The selectors return numbers, so the bar re-renders only when a count changes — cheap even with thousands of nodes.

### 5.7 `src/canvas/Toasts.tsx` — transient messages

| Export | What | Who uses |
| --- | --- | --- |
| `Toasts` | draws `appStore.toasts` | BrollCanvasApp:60 and :93 |

Renders nothing when the list is empty ([Toasts.tsx:6](../../src/canvas/Toasts.tsx#L6)). The timing and the 4-item cap are in the store, not here (4.5). Fixed, bottom 84 px (just above the dock), z 70.

### 5.8 `src/canvas/ContextMenu.tsx` — the right-click menu

**Purpose.** "A tiny global right-click menu … Anything can open it via `useApp.openCtxMenu({x, y, items})`" ([ContextMenu.tsx:1-4](../../src/canvas/ContextMenu.tsx#L1)).

| Export | What | Who uses |
| --- | --- | --- |
| `ContextMenu` | the component | BrollCanvasApp:94 |

Data shape (defined in appStore): `CtxMenuItem { label; danger?; run?; children? }`, `CtxMenu { x; y; items }` ([appStore.ts:10-21](../../src/state/appStore.ts#L10)). Internal `MenuRow` draws either a button or a hover flyout ([ContextMenu.tsx:9-39](../../src/canvas/ContextMenu.tsx#L9)). Full trace in 4.6. CSS: `.ctx-backdrop` fixed z 90, `.ctx-menu`, `.ctx-sub`, `.ctx-flyout` ([styles.css:457-469](../../src/styles.css#L457), [styles.css:1534-1542](../../src/styles.css#L1534)).

**Gotchas.** The menu is **positioned at the raw click point and never clamped** to the window — near the right/bottom edge a long menu can run off-screen. Items with `children` ignore `run`. Flyouts open on hover only (no keyboard).

### 5.9 `src/canvas/CanvasActions.tsx` — the floating "Rearrange" button

| Export | What | Who uses |
| --- | --- | --- |
| `CanvasActions` | one `panel-btn` "Rearrange" at top-center (`.canvas-actions`, z 25, [styles.css:581-585](../../src/styles.css#L581)) | BrollCanvasApp:75 |

Calls `rearrange(selectedIds or allIds)` and toasts ([CanvasActions.tsx:15-19](../../src/canvas/CanvasActions.tsx#L15)). "One button for now" ([CanvasActions.tsx:2](../../src/canvas/CanvasActions.tsx#L2)).

### 5.10 `src/canvas/NodeEditor.tsx` — removed in Phase 0

*Removed in Phase 0 (unmounted leftover). See the Migration log in chapter 17 ([17-kernel-and-plugins.md](17-kernel-and-plugins.md)).*

What replaced it long before Phase 0: double-click → `openMediaEditor` → the Library editor (4.9).

### 5.11 `src/canvas/ModelPicker.tsx` — the model dropdown

**Purpose.** Search box + filter chips + rows, rendered from `gen/models.ts` ([ModelPicker.tsx:1-5](../../src/canvas/ModelPicker.tsx#L1)).

| Export | What | Who uses |
| --- | --- | --- |
| `ModelPicker({ current, onPick, models = MODELS })` | the dropdown | ImageGenNode:180 (image models), VideoGenNode:233 (`models={VIDEO_MODELS}`) |

Logic: local `q` and `chip`; the list is `models.filter(name includes q && (!chip || tags includes chip))` ([ModelPicker.tsx:21-23](../../src/canvas/ModelPicker.tsx#L21)); chips come from `MODEL_FILTER_CHIPS = ["Realistic","Upscaling","Editing","Fast","Low Cost"]` ([models.ts:39](../../src/plugins/gen-kit/catalog.ts#L39)); each row shows `iconLetter`, `name`, optional `badge` ("New"/"Beta"/"Low priority"), `◎ credits`, `description`, and class `current` on the selected one ([ModelPicker.tsx:41-60](../../src/canvas/ModelPicker.tsx#L41)). The root div has classes `nodrag nowheel nopan` ([ModelPicker.tsx:26](../../src/canvas/ModelPicker.tsx#L26)) — React Flow's opt-out classes so typing/scrolling inside it does not drag the card or zoom the canvas.

**Gotchas.** The header says "only Nano Banana Pro / 2 for now" — true for images; the video list is passed in by VideoGenNode. The picker does not close itself; the parent node hides it after `onPick` (ImageGenNode:182-185 sets `menu` to null).

### 5.12 `src/canvas/RenameBar.tsx` — F2 inline rename

| Export | What | Who uses |
| --- | --- | --- |
| `RenameBar` | floating bar bound to `appStore.renamingNode` | BrollCanvasApp:77 |

Covered in 4.8. Extra: `onKeyDown` calls `e.stopPropagation()` ([RenameBar.tsx:34](../../src/canvas/RenameBar.tsx#L34)) so keys typed in the box never bubble to the window shortcuts (belt and braces — `isEditableTarget` would ignore an `<input>` anyway). The `useEffect` re-syncs `val` whenever `nodeId` **or** the stored `name` changes ([RenameBar.tsx:16-19](../../src/canvas/RenameBar.tsx#L16)), so an external rename while the bar is open overwrites what you typed.

### 5.13 `src/canvas/LeftRail.tsx` — the left tools rail

| Export | What | Who uses |
| --- | --- | --- |
| `LeftRail` | `div.tools-rail.left-rail` with one button toggling `linesOpen` | BrollCanvasApp:71 |

Fifteen lines; "mirror of the right one. First tool: the Lines navigator, collapsed by default" ([LeftRail.tsx:1-2](../../src/canvas/LeftRail.tsx#L1)). It shares the `.tools-rail` CSS (38 px flex column, [styles.css:1846-1850](../../src/styles.css#L1846)).

### 5.14 `src/canvas/ToolsRail.tsx` — right rail + embedded library panel

**Purpose.** "A slim vertical strip of icon tools on the right edge. Its first tool is the Library…" ([ToolsRail.tsx:1-8](../../src/canvas/ToolsRail.tsx#L1)).

| Export | What | Who uses |
| --- | --- | --- |
| `ToolsRail({ host })` | the rail: Library toggle + Terminal toggle with unseen-error badge | BrollCanvasApp:83 (`host="canvas"`), DocsView:917 (`host="docs"`) |
| `CanvasLibPanel` | the canvas's embedded `LibraryView` in `embed` mode | BrollCanvasApp:81 |

Internal: `specOf(item)` → `FrameSpec` (resolves the absolute path from the first root that matches one of the item's `locations`, [canvasIn.ts:17-38](../../src/library/canvasIn.ts#L17)); `addItemToCanvas(item)` (4.13).

**What `host` means.** `libOpen` is an object `{ canvas: boolean; docs: boolean }` ([appStore.ts:62](../../src/state/appStore.ts#L62)) — one flag per hosting view. The rail reads `libOpen[host]` ([ToolsRail.tsx:19](../../src/canvas/ToolsRail.tsx#L19)) and toggles `setLibOpen(host, !open)`. Defaults: canvas **closed**, docs **open** ([appStore.ts:117](../../src/state/appStore.ts#L117)). The docs host mounts its own `LibraryView embed={{ mode:"docs", onPick }}` ([DocsView.tsx:904-915](../../src/docs/DocsView.tsx#L904)) — so the same rail component drives two different panels. The title text also changes with host ([ToolsRail.tsx:26](../../src/canvas/ToolsRail.tsx#L26)).

**Terminal button.** Reads `useTerminal` `open` and `unseenErrors`; clicking calls `useTerminal.getState().toggle()` ([ToolsRail.tsx:31-104](../../src/canvas/ToolsRail.tsx#L31)), which also zeroes the badge when opening ([terminalStore.ts:72-80](../../src/terminal/terminalStore.ts#L72)). The red `.rail-badge` shows the count while closed ([styles.css:2062](../../src/styles.css#L2062)).

**CanvasLibPanel.** Only renders when `libOpen.canvas` ([ToolsRail.tsx:52](../../src/canvas/ToolsRail.tsx#L52)). Width: remembered under the **fixed** key `inspectorW["canvaslib"]` (not per project), default 520, clamped 340 px – 70 % of the window ([ToolsRail.tsx:48-117](../../src/canvas/ToolsRail.tsx#L48)); the `.panel-resize` handle on its left edge changes it with pointer capture ([ToolsRail.tsx:55-137](../../src/canvas/ToolsRail.tsx#L55)). It is an **in-flow** `aside.canvas-lib` flex sibling ([styles.css:1858-1862](../../src/styles.css#L1858)): "opening it shrinks the canvas beside it, exactly like the lines navigator does on the left" ([ToolsRail.tsx:43-111](../../src/canvas/ToolsRail.tsx#L43)).

**Gotchas.** `Esc` closes the open library panel before anything else (the cascade at [useShortcuts.ts:39-41](../../src/shortcuts/useShortcuts.ts#L39): library editor → canvas lib panel → docs lib panel). `addItemToCanvas` calls `store.snapshot()` and then `mutate(..., { snapshot: false })` — one explicit snapshot, same net effect as a default `mutate`.

### 5.15 `src/canvas/GalleryDock.tsx` — removed in Phase 0

*Removed in Phase 0 (unmounted leftover). See the Migration log in chapter 17 ([17-kernel-and-plugins.md](17-kernel-and-plugins.md)).*

The live way to put a Library image on the canvas or into a frame slot is the embedded library panel (4.13): double-click a tile, or right-click → "Set as START/END frame" / "Add as ingredient" → `assignFrameFromSpec` (5.19). (The old gallery's `canvasImages` helper, which had no UI reader, left with `galleryStore.ts` in the post-completion cleanup, 2026-08-31.)

### 5.16 `src/canvas/LinesNav.tsx` — the Lines & B-Rolls navigator

**Purpose.** A drag-resizable rail listing every script line (grouped H1/H2…/P1/P2…), every b-roll mark, and "Other" media not tied to a line ([LinesNav.tsx:1-8](../../src/canvas/LinesNav.tsx#L1)).

| Export | What | Who uses |
| --- | --- | --- |
| `LinesNav` | the component | BrollCanvasApp:72 (when `linesOpen`) |

Internal: `centerOn(nodeId)` ([LinesNav.tsx:21-29](../../src/canvas/LinesNav.tsx#L21)); `jumpToStamp(key, value, docName, projectId)` ([LinesNav.tsx:33-42](../../src/canvas/LinesNav.tsx#L33)). Trace in 4.10.

**State it reads.** `useProjects.activeId`; `useDocs` (the project's one document; `init()` on mount/project change); `useCanvas` twice with primitive selectors: (a) `statusJoined` — for every stamped generator, whether any of its results is `picked` (→ green "done" dot) or `liked` (→ heart) ([LinesNav.tsx:65-91](../../src/canvas/LinesNav.tsx#L65)); (b) `otherJoined` — assets, and results whose generator is unstamped ([LinesNav.tsx:94-112](../../src/canvas/LinesNav.tsx#L94)). Groups/brolls are `useMemo`s over the doc ([LinesNav.tsx:114-130](../../src/canvas/LinesNav.tsx#L114)).

**Width.** Local state seeded from `localStorage["bcv:linesnav:<projectId>"]`, default 264, clamped 200–520 while dragging, written back on every move ([LinesNav.tsx:57-61](../../src/canvas/LinesNav.tsx#L57), [LinesNav.tsx:144-146](../../src/canvas/LinesNav.tsx#L144)). This is the one panel that does **not** use `inspectorW`.

**Gotchas.** The header comment says "right-docked" ([LinesNav.tsx:2](../../src/canvas/LinesNav.tsx#L2)) but it is mounted on the **left** (between `LeftRail` and `canvas-stage`), its CSS has `border-right` and its resize handle sits on the right edge ([styles.css:1699-1704](../../src/styles.css#L1699)). The status map only counts *generators* stamped with `lineId`/`markId`; an asset stamped directly would not show a dot.

### 5.17 `src/canvas/clipboard.ts` — canvas copy/paste

| Export | What | Who uses |
| --- | --- | --- |
| `workflowClosure(_nodes, edges, seedIds)` | set of ids connected to the seeds through edges (first param unused) | `copySelection`; `tests/batchOps.test.ts:112-121` |
| `copySelection()` | snapshot selection + workflow into the module variable | useShortcuts:47 |
| `pasteGraph(which, at)` | paste one reading with fresh ids | `pasteAt` / its menu |
| `pasteAt(screen)` | Ctrl+V entry; asks when the readings differ | useShortcuts:52 |
| `hasClipboard()` | `clip !== null` | **no callers** (dead) |

Full trace in 4.7. The test proves the closure: seeds `["r1"]` with edges gen→r1, gen→r2, img→gen, a→b gives `{gen, img, r1, r2}` and not `a` ([tests/batchOps.test.ts:111-121](../../tests/batchOps.test.ts#L111)).

**Gotchas.** The clipboard is **in-memory per session** (module variable), not the OS clipboard, and not persisted. Pasted nodes keep `selected: true`; the previous selection is cleared. Only edges whose *both* ends were copied travel along ([clipboard.ts:47](../../src/canvas/clipboard.ts#L47)). Copy/paste only work while `view === "canvas"` and the focus is not in an input ([useShortcuts.ts:29,44](../../src/shortcuts/useShortcuts.ts#L29)).

### 5.18 `src/canvas/openMediaEditor.ts` — ONE editor everywhere

| Export | What | Who uses |
| --- | --- | --- |
| `openMediaEditor(node)` | librarify-if-needed, then open the Library editor | FlowCanvas:319 (dynamic import) |

Trace in 4.9. Internal `hashIdentity(str)` makes a 16-hex pseudo-hash so the library's dedupe-by-hash treats the same blob/path as the same item ([openMediaEditor.ts:17-26](../../src/canvas/openMediaEditor.ts#L17)). The library item **points at the same `blobKey`/`posterKey`** the take already uses — "no duplication" ([openMediaEditor.ts:64-66](../../src/canvas/openMediaEditor.ts#L64)).

**Gotchas.** `size: 0` is passed for the entry ([openMediaEditor.ts:56](../../src/canvas/openMediaEditor.ts#L56)). That is harmless for identity: the library id is `br_` + the first 16 characters of `entry.hash` (`buildId`, [libraryCore.ts:38-39](../../src/library/libraryCore.ts#L38)), so a canvas-librarified item gets `br_c` + the first 15 hex digits of the pseudo-hash (the 16th digit is cut off) — `size` is only metadata and never enters the id. (Chapter 11 explains how files scanned from disk get their real content hash.) The `libraryItemId` stamp is written with `updateNodeData` (not undoable), so Undo never "un-librarifies" a node.

### 5.19 `src/canvas/frameAssign.ts` — the frame-assignment helpers (moved out of the retired `LeftPanel.tsx` in Phase 0)

**Purpose.** "Frame assignment helpers (moved verbatim out of the retired LeftPanel.tsx in Phase 0). Each selected video generator gets its own duplicate of the chosen image, wired as the first/last frame slot — or as an ingredient — so one popular frame never fans a dozen edges across the canvas" ([frameAssign.ts:1-7](../../src/canvas/frameAssign.ts#L1)). The `LeftPanel` component that used to wrap these helpers (a "frame dock" with S/E buttons per tile) was never mounted and was deleted in Phase 0.

| Export | What | Who uses |
| --- | --- | --- |
| `assignFrame(sourceId, "first"\|"last")` ([frameAssign.ts:16](../../src/canvas/frameAssign.ts#L16)) | clone an on-canvas image once per selected video generator and wire it into the slot | FlowCanvas:160 (node menu "Set start/end frame"), tests/batchOps.test.ts:88-97 |
| `FrameSpec` (interface) ([frameAssign.ts:61-68](../../src/canvas/frameAssign.ts#L61)) | `{ name; path?; blobKey?; posterKey?; width?; height? }` — an image that may not be on the canvas | ToolsRail, spawnGens |
| `assignFrameFromSpec(spec, "first"\|"last"\|"ingredient")` ([frameAssign.ts:73](../../src/canvas/frameAssign.ts#L73)) | same, from a spec; `"ingredient"` = plain reference edge | ToolsRail:146-148 |

**`assignFrame` logic** ([frameAssign.ts:16-59](../../src/canvas/frameAssign.ts#L16)): needs ≥1 selected `videoGen` (else toast "Select one or more video generators first", [frameAssign.ts:21-24](../../src/canvas/frameAssign.ts#L21)); one snapshot; for each generator: remove the previous slot edge (`slotEdgeOf(gen.id, slot)`, [genFeature.ts:115-117](../../src/plugins/gen-kit/genFeature.ts#L115)) and, if its source was a `frameClone`, remove that clone and all its edges ([frameAssign.ts:31-40](../../src/canvas/frameAssign.ts#L31)); then push a clone `{ id: newId("genimg"|"asset"), type: source.type, position: { x: gen.x - 216, y: gen.y + (first ? -4 : 156) }, width/height from source or 176×313, data: { ...source.data, selected:false, stacked:false, dimmed:false, genId: undefined, frameClone: true } }` ([frameAssign.ts:42-50](../../src/canvas/frameAssign.ts#L42)) and `refEdge(clone.id, gen.id, slot)` ([frameAssign.ts:51](../../src/canvas/frameAssign.ts#L51)). Afterwards `refreshEdges()` on the next frame ([frameAssign.ts:57](../../src/canvas/frameAssign.ts#L57); React Flow v12 needs a nudge, see chapter 05) and a terminal log. The test checks that two generators get two clones and that re-assigning swaps instead of piling up ([tests/batchOps.test.ts:88-97](../../tests/batchOps.test.ts#L88)).

**`assignFrameFromSpec`** ([frameAssign.ts:73-127](../../src/canvas/frameAssign.ts#L73)) is the same idea with a fresh `asset` node: y offset `-4` / `156` / `316` for first/last/ingredient ([frameAssign.ts:100-103](../../src/canvas/frameAssign.ts#L100)), height 176 and width from the spec's aspect clamped 100–360 ([frameAssign.ts:104-105](../../src/canvas/frameAssign.ts#L104)), `frameClone: true`; for `"ingredient"` it does not remove anything and uses `refEdge(clone, gen)` with no slot ([frameAssign.ts:119](../../src/canvas/frameAssign.ts#L119)).

### 5.20 `src/panels/RightPanel.tsx` — removed in Phase 0

*Removed in Phase 0 (unmounted leftover). See the Migration log in chapter 17 ([17-kernel-and-plugins.md](17-kernel-and-plugins.md)).*

Everything that kept it half-alive went with it: the `onPaneClick` in FlowCanvas that cleared `inspectorNodeId`/`rightOpen`, the Esc check on `rightOpen` in `keymap.ts`, the `rf-right-open`/`rf-left-open` class fragments and their CSS, and the store fields `inspectorNodeId`, `rightOpen`, `leftOpen`, `rightTab`, `galleryDockOpen` with their setters (`openInspector`, `setInspectorNode`, `setRightTab`, `toggleLeft`, `toggleRight`, `setGalleryDockOpen`). The README row that described a "Right panel (Preview / Metadata)" was rewritten in Phase 0 too. Today: single click selects; double-click opens the Library editor (4.9).

### 5.21 `src/preview/HoverPreview.tsx` — removed in Phase 0

*Removed in Phase 0 (unmounted leftover). See the Migration log in chapter 17 ([17-kernel-and-plugins.md](17-kernel-and-plugins.md)).*

See 4.12 for the live mechanism (the hovered card's own inline `<video>`).

### 5.22 `src/preview/PlayerModal.tsx` — removed in Phase 0

*Removed in Phase 0 (unmounted leftover). See the Migration log in chapter 17 ([17-kernel-and-plugins.md](17-kernel-and-plugins.md)).*

The live "big view" of a card is `FullscreenOverlay` (5.24) and the Library editor opened by double-click (4.9). The modal's arrow-key "spatial walk" and "Copy path" have no live equivalent on the canvas.

### 5.23 `src/preview/displayable.ts` — "can this node be shown as media?"

**Purpose.** "'Can this node be shown as media?' — used by the canvas double-click path (openMediaEditor) and context menus. The panel-facing hook that used to live here (useDisplayable / spatialOrder) went with the retired right panel and player modal in Phase 0" ([displayable.ts:1-6](../../src/preview/displayable.ts#L1)).

| Export | What | Who uses |
| --- | --- | --- |
| `isDisplayable(node)` | ready asset / genImage / genVideo ([displayable.ts:11-16](../../src/preview/displayable.ts#L11)) | **FlowCanvas:318** (the double-click gate) |

**Gotchas.** This is now a one-function module; the `Displayable` shape, the `useDisplayable` hook and `spatialOrder` were pruned in Phase 0 because their only readers (`NodeEditor`, `RightPanel`, `HoverPreview`, `PlayerModal`) were deleted. If a future panel needs "one src for three node kinds" again, it will have to be written fresh (chapter 08 explains the poster-URL cache it would sit on).

### 5.24 `src/media/Fullscreen.tsx` — the fullscreen viewer

| Export | What | Who uses |
| --- | --- | --- |
| `FullscreenOverlay` | the overlay bound to `appStore.fullscreen` | BrollCanvasApp:90 |

Full trace in 4.11. Effect resets zoom/pan whenever `fs` changes ([Fullscreen.tsx:18-21](../../src/media/Fullscreen.tsx#L18)). The video transport keys reuse the rebindable `editor.*` actions via `matchesKey` ([Fullscreen.tsx:32-58](../../src/media/Fullscreen.tsx#L32)), so the same keys work here as in the Library editor (chapter 11/15).

**Gotchas.** `Space` only closes **images**; for videos the browser's `controls` handle Space. The screenshot key silently does nothing unless the opener passed `libraryItemId` (today only the Library editor does). `z-index: 200` beats everything in this chapter's stack, including the context menu (90) and the boot overlay (100). It does **not** beat a few overlays owned by other chapters: the prompt picker `.prp-overlay` (300, chapter 13) and the Library's screenshot thumbnail `.shot-proof` (300, chapter 11) — see the full list in section 8. (Two Documents-tab overlays that used to outrank it are gone: the frame gallery `.fg-overlay` (250) was pruned in Phase 0 with `FrameGallery.tsx`, and the media previewer's `.mp-overlay` (400) rule survives in `styles.css` but nothing renders it since `MediaPreview.tsx` was removed in Phase 0.)

### 5.25 `src/media/SizeCtl.tsx` — the shared tile-size slider

| Export | What | Who uses |
| --- | --- | --- |
| `useTileSize(surface, def)` | `[width, setWidth]` persisted in `localStorage["bcv:tiles:<surface>"]` ([SizeCtl.tsx:5-15](../../src/media/SizeCtl.tsx#L5)) | LibraryView:712 (`"library"`, 150) — the `"gallery"` and `"gallerydock"` consumers were removed in Phase 0 |
| `SizeCtl({ value, onChange })` | `<input type="range" min=72 max=320 step=4>` ([SizeCtl.tsx:17-23](../../src/media/SizeCtl.tsx#L17)) | same |

The width feeds a CSS variable (`--tile-w`) so "tiles keep their own aspect-ratio, so nothing distorts" ([SizeCtl.tsx:1-2](../../src/media/SizeCtl.tsx#L1)).

### 5.26 The `appStore` fields this chapter lives on (owner: chapter 04)

| Field | Type / default | Written by | Read by |
| --- | --- | --- | --- |
| `view` | `"canvas"\|"library"\|"prompts"\|"docs"\|"settings"\|"processes"`, `"canvas"` (the unused `"gallery"` value was removed in Phase 0; `"processes"` arrived in Phase 4) | TopBar (through `view.set`) | BrollCanvasApp, useShortcuts |
| `tool` | `"select"\|"hand"` | DockBar, keymap V/H | DockBar, FlowCanvas |
| `spaceHeld` | bool | useShortcuts | FlowCanvas |
| `interacting` | bool (also clears `hover`) | FlowCanvas | nodes |
| `hover` | `{ nodeId } \| null` | AssetNode, GenVideoNode, `setView`, `setInteracting` | the same nodes (inline video) |
| `toasts` | `{ id, text }[]` | `toast()` from many call sites across `src/` | Toasts |
| `ctxMenu` | `{ x, y, items } \| null` | FlowCanvas, clipboard, LibraryView, TextEditor | ContextMenu |
| `fullscreen` | `{ kind, src, name?, libraryItemId? } \| null` | cards, LibraryView | FullscreenOverlay |
| `linesOpen` | bool, false | LeftRail | BrollCanvasApp |
| `libOpen` | `{ canvas:false, docs:true }` | ToolsRail, VideoGenNode, useShortcuts Esc | ToolsRail, CanvasLibPanel, DocsView |
| `renamingNode` | id \| null | useShortcuts F2, RenameBar | RenameBar |
| `inspectorW` | `Record<string, number>` hydrated from `localStorage["bcv:inspectorW"]` ([appStore.ts:120-126](../../src/state/appStore.ts#L120)), written back on every change ([appStore.ts:146-153](../../src/state/appStore.ts#L146)) | CanvasLibPanel (`"canvaslib"`), TerminalPanel (`"terminal"`), LibraryView (`"lib-editor"`) | same |
| `pendingFocus` | `{ key, value } \| null` | LinesNav, FlowCanvas (clears) | FlowCanvas |
| `queuePending` | number | the `work.pendingChanged` adapter (Phase 3; the controller and gen features emit `workPending(±n)` — `bumpQueue` is gone) | StatusBar, EmptyHint |
| `canvases`, `activeId` | `CanvasMeta[]`, id | controller | TabsBar, keymap |
| `promptAppend` | `{ ids } \| null` | FlowCanvas batch menu | FlowCanvas's `PromptAppendModal` |
| `galleryDockOpen`, `inspectorNodeId`, `rightOpen`, `rightTab`, `leftOpen` | (removed in Phase 0 — their only readers were the deleted panels) | — | — |

---

## 6. How this part talks to the rest of the app

| This part → other part | Via what | Other end owned by |
| --- | --- | --- |
| TopBar → whole shell | `useApp.setView` | chapter 04 (store), 14 (tabs talking) |
| TopBar → projects | `leaveProject()` → `saveNow` + `useProjects.closeProject` | chapter 04 |
| TabsBar → canvases | `switchToCanvas` / `createCanvas` / `duplicateActiveCanvas` / `deleteActiveCanvas` / `renameActiveCanvas` | chapter 04 (controller) |
| DockBar/dockDrag → canvas content | `canvasStore.addGenNode`, `addTextNode`; `importViaPicker` → `ingestFiles` | chapters 04, 07, 08 |
| DockBar → tools | `useApp.setTool` | chapter 05 reads it in FlowCanvas |
| CanvasActions, ContextMenu items → layout/batches | `genFeature.rearrange`, `togglePick`, `expandStackFor`, `deleteUnpicked`, `spawnGens`, `sendToLibrary` | chapters 10, 11 |
| FlowCanvas, clipboard, LibraryView, TextEditor → ContextMenu | `useApp.openCtxMenu({x,y,items})` (data-driven) | this chapter draws it |
| clipboard → canvas | `canvasStore.snapshot` + `mutate`; `log("clipboard", …)` to the terminal | chapters 04, 09 |
| useShortcuts → clipboard / RenameBar / lib panel | `copySelection`, `pasteAt`, `setRenamingNode`, `setLibOpen` | chapter 15 |
| openMediaEditor → Library | `useLibrary.ingestExternal`, `updateItem`, `openEditor`; `getStorage().getPoster`; `primePosterUrl` | chapters 11, 04, 08 |
| ToolsRail/CanvasLibPanel → Library | `<LibraryView embed>`; `assignFrameFromSpec` | chapter 11 |
| ToolsRail → Terminal | `useTerminal.toggle`, `open`, `unseenErrors` | chapter 09 |
| LinesNav → Documents / canvases | `useDocs.init` + docs map; `getStorage().listCanvases`; `setPendingFocus` + `switchToCanvas` | chapters 12, 04 |
| frameAssign helpers → canvas | `slotEdgeOf` (genFeature), `refEdge` (edgeRules), `canvasStore.mutate/refreshEdges` | chapters 10, 05 |
| RightPanel/NodeEditor → Gallery, disk | (removed in Phase 0 — `useGallery.publish` is now marked DEPRECATED with no UI caller; the `@tauri-apps/plugin-dialog`/`plugin-fs` save path went with the panels) | chapters 13, 03 |
| Fullscreen → Library | dynamic import of `takeScreenshot` | chapter 11 |
| StatusBar/EmptyHint ← ingest | `queuePending` | chapter 08 |
| Everything → user feedback | `useApp.toast` | this chapter |
| Panels → persistence | `localStorage` keys `bcv:inspectorW`, `bcv:linesnav:<projectId>`, `bcv:tiles:<surface>` (plus `bcv:terminal-open`, chapter 09) | this chapter (see the master table in chapter 04) |

---

## 7. System design view

**1. UI state and content state are split on purpose.** `appStore` holds "what is open / which tool / which menu"; `canvasStore` holds "what is on the canvas". The appStore header says it: "Everything about the canvas *content* lives in canvasStore instead" ([appStore.ts:1-5](../../src/state/appStore.ts#L1)). Trade-off: two stores to look in; benefit: opening a panel never bumps `rev`, so it never triggers an autosave or pollutes undo.

**2. Chrome components are thin; they call the controller or a feature function.** TabsBar never touches IndexedDB — it calls `switchToCanvas`; CanvasActions never moves nodes — it calls `rearrange`. This is the store/controller/view split from chapter 04 applied to every button. What it protects: one place to change "what happens when you delete a canvas", and testability (`assignFrame` and `workflowClosure` have unit tests even though their UI does not).

**3. The context menu is a pub/sub data structure, not a component tree.** Any module builds `{ label, run, children, danger }` items and calls `openCtxMenu`. The menu component knows nothing about canvases, libraries or documents. To add a menu entry you touch the *opener* (for example FlowCanvas's `onNodeContextMenu`), never `ContextMenu.tsx`. Trade-off: no keyboard navigation and no clamping to the window edge (a menu opened near the bottom can run off-screen).

**4. Pointer events + ghost, never HTML5 DnD, for internal drags.** The reason is in the code ([dockDrag.ts:4-7](../../src/canvas/dockDrag.ts#L4)) and in README "Design notes" #1: on Windows/WebView2 the Tauri OS-drop handler swallows HTML5 drag events, and that handler is what gives us real file paths. What it protects: OS file drops keep working. What would break if you used `draggable="true"`: the drop would never arrive in WebView2.

**5. In-flow flex panels vs absolute overlays — two eras, one survivor.** The older panels (`RightPanel`, `LeftPanel`, `GalleryDock`, with their `panel-edge-tab`/`gdock`/`rf-right-open` CSS) floated over the canvas with `position: absolute` and needed CSS hacks to move React Flow's controls out from under them; Phase 0 deleted them and pruned that CSS (a `.side-panel` rule block still lingers at [styles.css:479-487](../../src/styles.css#L479), styling nothing). The live panels (LinesNav, CanvasLibPanel, TerminalPanel, ToolsRail) are **flex siblings** inside `canvas-wrap`: "a REAL flex column… part of the layout skeleton (nothing floats, nothing overlaps)" ([ToolsRail.tsx:16-83](../../src/canvas/ToolsRail.tsx#L16)) and "opening it shrinks the canvas beside it" ([ToolsRail.tsx:43-111](../../src/canvas/ToolsRail.tsx#L43)). If you add a panel, make it a flex sibling.

**6. Primitive selectors against re-render storms.** `useCanvas((s) => s.nodes.filter(...))` would return a *new array* on every store change, and zustand compares with `===`, so the component would redraw on every keystroke in any prompt box. LinesNav instead builds one **string** joined with `"␞"` (and `""` inside rows) and `useMemo`s the parse ([LinesNav.tsx:64-91](../../src/canvas/LinesNav.tsx#L64)); the GalleryDock/LeftPanel/NodeEditor/RightPanel retired in Phase 0 used the same trick. Two equal strings are `===`, so nothing redraws unless the *meaning* changed. Trade-off: the encode/decode dance is ugly and easy to get wrong (it relies on names never containing those control characters). Chapter 05 mentions `useShallow` as the alternative.

**7. Capture-phase key listeners layer the overlays.** `FullscreenOverlay` registers `keydown` with `capture = true` and calls `stopImmediatePropagation()`, so it wins over `useShortcuts` (a normal bubbling listener on `window`); `RenameBar` stops propagation on its input instead. Within `useShortcuts` there is then an explicit Esc cascade (library editor → lib panel canvas → lib panel docs → keymap: cheatsheet → clear selection; the retired inspector's step in that chain went in Phase 0). What it protects: pressing Esc closes the top-most thing only. What breaks if you add an overlay without a capture listener: Esc will clear the canvas selection *and* close your overlay at the same time.

**8. Remembered widths live in one map, badly named.** `inspectorW` started as "inspector width per project" and became the general "panel width" map: today's keys are `"canvaslib"`, `"lib-editor"`, `"terminal"` (the per-project keys of the RightPanel and the `"node-editor:<projectId>"` keys of the NodeEditor — both retired in Phase 0 — may still sit in a user's `localStorage`; nothing reads them). It is hydrated once from `localStorage["bcv:inspectorW"]` and written on every drag ([appStore.ts:120-153](../../src/state/appStore.ts#L120)). LinesNav does its own `bcv:linesnav:<projectId>` key, and SizeCtl its own `bcv:tiles:<surface>` keys. My reading: three mechanisms for one idea; if you add a resizable panel, use `inspectorW` with a clear key.

**9. Dynamic `import()` to avoid cycles and keep rarely-used code out of the hot path.** RenameBar → `libraryStore`, FlowCanvas → `openMediaEditor`, Fullscreen → `LibraryView` + `libraryStore`. Each of these would otherwise pull a whole tab's store into the canvas bundle or risk an import cycle (chapter 14 lists every dynamic import). (FlowCanvas's lazy import of `galleryStore` for "Make available globally" went in Phase 0 with that menu item.)

**10. Dead code was the main risk in this area — and Phase 0 executed the cleanup.** Six unmounted files and a handful of orphan store fields meant a newcomer could spend hours "improving the inspector" that nobody saw. How to check quickly whether a file is live: `grep -rn "from \"./canvas/X\"\|from \"../panels/X\"" src` — if the only hit is the file itself, it is dead. **The cleanup recipe this guide suggested was carried out in Phase 0:** `NodeEditor.tsx`, `PlayerModal.tsx`, `HoverPreview.tsx`, `GalleryDock.tsx`, `RightPanel.tsx` were deleted; `assignFrame`/`assignFrameFromSpec`/`FrameSpec` moved verbatim into `src/canvas/frameAssign.ts` and the rest of `LeftPanel.tsx` was deleted; `spatialOrder`/`useDisplayable` were dropped from `displayable.ts`; `inspectorNodeId`/`rightTab`/`rightOpen`/`leftOpen`/`galleryDockOpen` and their setters were removed from appStore, together with `onPaneClick`, the Esc check in keymap, the `rf-right-open`/`rf-left-open` classes and 68 orphan CSS rules. `npx tsc --noEmit` is clean and `npm run check` guards it (chapter 17 has the log).

**How to extend.**
- *Add a dock button:* one `<button className="dock-btn">` in `DockBar.tsx` calling a store/controller function; for a draggable one reuse `startDockDrag` (it only knows `GenKind` — you would widen that type).
- *Add a rail tool with a panel:* a flag in `appStore` (like `linesOpen`), a button in `ToolsRail`/`LeftRail`, a new `aside` component mounted in `BrollCanvasApp` as a flex sibling of `canvas-stage`, its width in `inspectorW["<key>"]`, and (if it should close on Esc) a line in the `useShortcuts` cascade.
- *Add a right-click action on nodes:* push an item in `onNodeContextMenu` (FlowCanvas) — the menu draws it; put the real work in a feature module so it stays undoable/testable.
- *Add a keyboard shortcut for chrome:* an entry in `keymap.ts` (chapter 15).

---

## 8. Things that trip people up

1. **`npm run build` used to fail** because `NodeEditor.tsx` and `PlayerModal.tsx` referenced `appStore` fields that did not exist (`nodeEditor`/`setNodeEditor`, `playerNodeId`/`openPlayer`) — and `tsconfig` includes all of `src`. Phase 0 deleted both files (and `src/docs/SourceEditor.tsx`, chapter 12); `tsc` is green and `npm run check` runs typecheck + tests. `npm run dev` never noticed because Vite only bundles imported files — which is why a green dev server is not proof of a green build.
2. **Older docs described panels that are gone:** "Right panel (Preview / Metadata)" with single-click/double-click tabs, "Left panel shell (library home)", "Hover a card ⇒ floating muted preview (HoverPreview.tsx)", "Double-click ⇒ player modal (PlayerModal.tsx)", TopBar "editable canvas name + zoom %". Phase 0 rewrote the README feature table to match the live UI and deleted the old `CODE_TOUR.md`. Trust the code: double-click → Library editor; hover → inline `<video>` in the card; rename → tabs strip / F2; zoom % → `ZoomBadge` in FlowCanvas.
3. **Stale comments inside live files:** [FlowCanvas.tsx:287-300](../../src/canvas/FlowCanvas.tsx#L287) ("One click = metadata panel; double click = preview panel"), [TopBar.tsx:1-4](../../src/canvas/TopBar.tsx#L1) (breadcrumb/zoom), [LinesNav.tsx:2](../../src/canvas/LinesNav.tsx#L2) ("right-docked" — it is on the left), [useShortcuts.ts:5](../../src/shortcuts/useShortcuts.ts#L5) ("The right panel's preview tab adds its own ←/→ listener" — that panel was removed in Phase 0), [keymap.ts:179](../../src/shortcuts/keymap.ts#L179) ("handled in useShortcuts" — Ctrl+1…9 is actually handled in `dispatchShortcut` in the same file). (The `displayable.ts` and `appStore.ts` headers were corrected in Phase 0 and now describe the inline card video.)
4. **`hover` still matters even though HoverPreview was removed in Phase 0** — the nodes themselves use it to decide which single card mounts a `<video>`. Do not delete the field.
5. **`canvas-wrap` is hidden, not unmounted, on other views.** Its listeners (OS drops, `pendingFocus`) stay alive; React Flow keeps its viewport. The other views *are* unmounted and lose local state (their stores keep data).
6. **Windows/WebView2:** internal drags must use pointer events (dockDrag header). Also, the dock button's `touch-action: none` is what stops touch/pen drags from scrolling.
7. **Click vs drag is a 5 px rule**, not a time rule. Press-hold-release without moving is a click.
8. **Drops only count inside `.react-flow`.** Dropping a dock ghost onto the lines navigator or library panel does nothing, silently.
9. **Esc order matters:** library editor → canvas lib panel → docs lib panel → (canvas only) cheatsheet → clear selection. Fullscreen/RenameBar grab Esc first via capture/stopPropagation. (The retired inspector's step in the keymap chain was removed in Phase 0.)
10. **Copy/paste is app-internal.** Ctrl+C does not put anything on the OS clipboard; pasting into another app gives nothing. Ctrl+C/V are *rebindable* (`canvas.copy`/`canvas.paste` in Settings) — so a user may have changed them.
11. **Paste can ask a question.** If the selection is part of a bigger connected workflow, Ctrl+V opens a two-item menu at the mouse; nothing is pasted until you pick.
12. **Not undoable:** F2 rename (`updateNodeData`), the `libraryItemId` stamp from double-click, Like (`updateNodeData`), tab rename (canvas name is not in the undo history). **Undoable:** dock add, paste, library-panel add, frame assignment, Rearrange, deletes via the context menu.
13. **Toasts cap at four** and vanish after 2.6 s; there is no "sticky" toast.
14. **`inspectorW` is misnamed** — it is the width map for several panels; keys differ per panel (see 5.26). The lines navigator uses its own localStorage key and the tile slider its own.
15. **`libOpen.docs` defaults to true**, `libOpen.canvas` to false — the docs tab opens with its library visible, the canvas does not.
16. **Two bugs that died with their files in Phase 0:** `LeftPanel`'s collapsed tab opened the wrong thing (`setGalleryDockOpen(true)`), and `GalleryDock.addToCanvas` used `Math.random()` ids instead of `newId`. Both were harmless only because both files were never mounted; both are gone. (`LibraryView.takeScreenshot` still hand-rolls an id the same way — chapter 07.)
17. **Context menu is not clamped** to the window; near edges it can overflow.
18. **z-index stack** (from `styles.css`, this chapter's elements only): fs-overlay 200 > boot 100 > ctx-backdrop 90 > modal-backdrop / del-menu 80 > toasts / rename-bar 70 > dock-ghost 60 > side-panel 30 (an orphan rule; the `panel-edge-tab` 30 and `gdock` 28 rules were pruned in Phase 0) > canvas-actions 25 > dock 20 > statusbar 15 > zoom-badge 6 > panel-resize 5. Overlays owned by other chapters sit even higher: `.prp-overlay` 300 (prompt picker, chapter 13), `.shot-proof` 300 (Library, chapter 11), `.doc-mark-ask` 120 (chapter 12); the `.mp-overlay` 400 rule is an orphan now that `MediaPreview.tsx` was removed in Phase 0. So "fullscreen is on top" is only true within the canvas chrome.
19. **`view` used to allow `"gallery"`** although TopBar had no button for it and BrollCanvasApp never rendered a Gallery view; Phase 0 removed the value (chapter 13 covers what the Gallery store is still for).
20. **Terminal is canvas-only**: `TerminalPanel` sits inside `canvas-wrap`, so on the Library/Docs tabs the rail's terminal button (docs host) toggles a panel you cannot see until you return to the canvas.

---

## 9. Check yourself

1. **Q:** Why does the dock use pointer events and a ghost `<div>` instead of HTML5 drag-and-drop?
   **A:** Because on Windows/WebView2 Tauri's OS file-drop handler (`dragDropEnabled`) swallows HTML5 drag events, and that handler is needed for real file paths ([dockDrag.ts:4-7](../../src/canvas/dockDrag.ts#L4)).

2. **Q:** What decides whether a dock button press was a click or a drag?
   **A:** Pointer movement: less than `CLICK_DISTANCE = 5` px on release = click (add at window center); otherwise a drop, which only adds a node if `elementFromPoint` is inside `.react-flow`.

3. **Q:** What happens on the screen when you press "Library" in the top bar, and what happens to the canvas?
   **A:** `setView("library")` (also clears `hover`); `TabsBar` unmounts; `canvas-wrap` gets `display:none` but stays mounted; `LibraryView` mounts.

4. **Q:** What really opens when you double-click a ready card?
   **A:** `openMediaEditor(node)`: the node is librarified if needed (virtual `canvas://` root, same blob keys), stamped with `libraryItemId`, and the Library editor (`LibraryEditor` in `canvas-stage`) opens. Not an inspector, not a modal.

5. **Q:** Which files that this chapter used to cover were removed in Phase 0, and what survived from them?
   **A:** Removed in Phase 0: `NodeEditor`, `RightPanel`, `LeftPanel`, `HoverPreview`, `PlayerModal`, `GalleryDock` (two of them, `NodeEditor` and `PlayerModal`, had also broken the type check). Survived: `assignFrame`/`assignFrameFromSpec`/`FrameSpec`, moved verbatim into `src/canvas/frameAssign.ts`.

6. **Q:** Ctrl+C then Ctrl+V — where does the data go and where do nodes land?
   **A:** Into a module-level variable in `clipboard.ts` (two readings: selection and connected workflow); paste lands at the last mouse position with fresh ids, `genId`/`batchId` remapped or dropped, one undo step.

7. **Q:** How does the Lines navigator jump to a node on another canvas?
   **A:** `jumpToStamp` finds the canvas named `"<doc> · UGC"` / `"<doc> · B-Rolls"`, sets `pendingFocus`, calls `switchToCanvas`; FlowCanvas's `[pendingFocus, canvasId]` effect then selects and `fitView`s the stamped node.

8. **Q:** Where is the only `<video>` that plays on hover today?
   **A:** Inside the hovered card itself (`AssetNode` for video assets, `GenVideoNode`), keyed by `appStore.hover` — the floating `HoverPreview` was removed in Phase 0.

9. **Q:** Why do LinesNav's selectors return a long string with odd characters?
   **A:** zustand compares selector results with `===`; a fresh array would re-render on every store change. A string with the same content is equal, so the component only redraws when the derived data actually changed.

10. **Q:** You add a new side panel. What are the four places to touch?
    **A:** A flag (and maybe a width key in `inspectorW`) in `appStore`; a toggle button in a rail; the panel component mounted in `BrollCanvasApp` as a flex sibling of `canvas-stage`; a line in the `useShortcuts` Esc cascade if Esc should close it.
