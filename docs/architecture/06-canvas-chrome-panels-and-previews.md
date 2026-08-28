# Chapter 06 — Around the canvas: dock, tabs strip, rails, right panel (inspector), context menu, clipboard, previews and fullscreen

> **Files covered:** `src/BrollCanvasApp.tsx` (the layout), `src/canvas/DockBar.tsx`, `src/canvas/dockDrag.ts`, `src/canvas/TopBar.tsx`, `src/canvas/TabsBar.tsx`, `src/canvas/StatusBar.tsx`, `src/canvas/Toasts.tsx`, `src/canvas/ContextMenu.tsx`, `src/canvas/CanvasActions.tsx`, `src/canvas/NodeEditor.tsx`, `src/canvas/ModelPicker.tsx`, `src/canvas/RenameBar.tsx`, `src/canvas/LeftRail.tsx`, `src/canvas/ToolsRail.tsx`, `src/canvas/GalleryDock.tsx`, `src/canvas/LinesNav.tsx`, `src/canvas/clipboard.ts`, `src/canvas/openMediaEditor.ts`, `src/panels/LeftPanel.tsx`, `src/panels/RightPanel.tsx`, `src/preview/HoverPreview.tsx`, `src/preview/PlayerModal.tsx`, `src/preview/displayable.ts`, `src/media/Fullscreen.tsx`, `src/media/SizeCtl.tsx`
> **Read this after:** chapters 04 and 05   **Time to read:** ~75 min

---

## 1. What this part is for (plain words)

Chapter 05 explained the big dotted drawing surface (React Flow) and the cards on it. This chapter is about **everything that sits around that surface**: the bar at the top, the strip of canvas tabs, the little dock at the bottom with the tool buttons, the thin rails on the left and right edges, the side panels that slide open (lines navigator, embedded library, terminal), the right-click menu, the tiny status readout, the pop-up toast messages, the rename bar, the fullscreen viewer, and the copy/paste logic.

People call this kind of UI the **"chrome"** (the frame around the main content, the way a web browser's address bar and tabs are the chrome around a web page). None of it *stores* canvas content; it only *shows* state and *triggers* actions. The content itself lives in the stores from chapter 04.

One important thing this chapter must tell you honestly: **six of the files in the list are not mounted anywhere** (they are leftovers from an older design), and two of them do not even compile under the project's type checker. You will learn which ones are live and which are dead, so you never waste time "fixing" a panel the user cannot see.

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

Everything in this chapter is mounted from one place: [BrollCanvasApp.tsx:66-97](../../src/BrollCanvasApp.tsx#L66). Read it with the drawing below.

```text
window
└── <ReactFlowProvider>                                      BrollCanvasApp.tsx:67
    ├── div.app-shell  (flex column, full height)            :68   CSS styles.css:38
    │   ├── <TopBar/>                 42px                     :69
    │   ├── <TabsBar/>  (only when view === "canvas") 36px    :70
    │   ├── div.canvas-wrap  (flex ROW; display:none when      :71   CSS :39 + :1783
    │   │   │               view !== "canvas" — NOT unmounted)
    │   │   ├── <LeftRail/>                  38px              :72
    │   │   ├── <LinesNav/>   (if linesOpen) 200–520px         :73
    │   │   ├── div.canvas-stage (flex:1, position:relative)   :74   CSS :1782
    │   │   │   ├── <FlowCanvas/>   ← chapter 05               :75
    │   │   │   │     └── ZoomBadge (bottom-right, inside RF)   FlowCanvas.tsx:553
    │   │   │   ├── <CanvasActions/>   absolute top-center     :76
    │   │   │   ├── <LibraryEditor/>   absolute right edge     :77   (chapter 11)
    │   │   │   ├── <RenameBar/>       absolute top-center     :78
    │   │   │   ├── <DockBar/>         absolute bottom-center  :79
    │   │   │   └── <StatusBar/>       absolute bottom-left    :80
    │   │   ├── <CanvasLibPanel/> (if libOpen.canvas) 340px–70vw :82
    │   │   ├── <TerminalPanel/>  (if open) 280px–60vw, def 360 :83   (chapter 09)
    │   │   └── <ToolsRail host="canvas"/>   38px              :84
    │   ├── <LibraryView/>   (only when view === "library")    :86
    │   ├── <PromptsView/>   (view === "prompts")              :87
    │   ├── <DocsView/>      (view === "docs")                 :88
    │   ├── <SettingsView/>  (view === "settings")             :89
    │   ├── <PromptPicker/>  (overlay, chapter 13)             :90
    │   └── <FullscreenOverlay/>  (fixed, z 200)               :91
    ├── <Cheatsheet/>   (modal, chapter 15)                    :93
    ├── <Toasts/>       (fixed bottom-center)                  :94
    ├── <ContextMenu/>  (fixed, z 90)                          :95
    └── div.boot "Loading canvas…" while !ready                :96
```

Before a project is chosen, the component returns only `<ProjectGate/>` + `<Toasts/>` ([BrollCanvasApp.tsx:57-64](../../src/BrollCanvasApp.tsx#L57)); the whole shell above is not drawn.

**The key sentence: the canvas chrome is a flex row of in-flow panels (rail, navigator, stage, library, terminal, rail), plus a handful of absolutely-positioned overlays inside `canvas-stage`, plus three fixed overlays (toasts, context menu, fullscreen) that live outside the stage.**

### 3.2 Who reads what, who calls what

```text
           ┌───────────────────────────── appStore (useApp) ─────────────────────────────┐
           │ view · tool · spaceHeld · interacting · hover · toasts · ctxMenu · fullscreen │
           │ linesOpen · libOpen{canvas,docs} · renamingNode · inspectorW · pendingFocus    │
           │ queuePending · canvases · activeId · (dead: rightOpen/leftOpen/inspectorNodeId)│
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
   delete/rename   addTextNode,  LeftPanel.assignFrame*, clipboard.paste*,
   canvas, import, mutate,       openMediaEditor → libraryStore.openEditor,
   leaveProject)   updateNodeData) galleryStore.publish)
```

**Analogy.** Think of a TV studio. The canvas (chapter 05) is the stage where the show happens. This chapter is the *control room around the stage*: the light switches (dock), the channel list (tabs), the wall clock (status bar), the intercom (toasts), the clipboard on the desk (copy/paste), the monitors you can slide out (library panel, terminal, lines navigator), and the big screen you can throw a picture onto (fullscreen). The control room never *is* the show; it presses buttons that tell the stage (stores + controller) what to do, and it watches the stage (subscribes) to show what is going on.

### 3.3 Live vs leftover — the honest inventory

I grepped every file in `src/` for imports of each component. This is the result (mount sites are in [BrollCanvasApp.tsx](../../src/BrollCanvasApp.tsx), [FlowCanvas.tsx](../../src/canvas/FlowCanvas.tsx), [DocsView.tsx:917](../../src/docs/DocsView.tsx#L917), and the gen nodes):

| File | Status today | Evidence |
| --- | --- | --- |
| `DockBar.tsx`, `dockDrag.ts` | **live** | mounted at BrollCanvasApp:79 |
| `TopBar.tsx` | **live** | :69 |
| `TabsBar.tsx` | **live** (canvas view only) | :70 |
| `StatusBar.tsx` | **live** | :80 |
| `Toasts.tsx` | **live** (twice: gate + shell) | :61 and :94 |
| `ContextMenu.tsx` | **live** | :95 |
| `CanvasActions.tsx` | **live** | :76 |
| `RenameBar.tsx` | **live** | :78 |
| `LeftRail.tsx` | **live** | :72 |
| `LinesNav.tsx` | **live** (when `linesOpen`) | :73 |
| `ToolsRail.tsx` (`ToolsRail`, `CanvasLibPanel`) | **live** (canvas + docs host) | :82, :84, DocsView:917 |
| `ModelPicker.tsx` | **live** (inside generator cards) | ImageGenNode:180, VideoGenNode:233 |
| `clipboard.ts` | **live** (`copySelection`, `pasteAt`) | useShortcuts.ts:9,47,52 |
| `openMediaEditor.ts` | **live** (double-click a card) | FlowCanvas:351 |
| `Fullscreen.tsx` | **live** | BrollCanvasApp:91 |
| `SizeCtl.tsx` | **live** (Library, Gallery views) | LibraryView:712, GalleryView:30 |
| `displayable.ts` | **partly live** — `isDisplayable` used by FlowCanvas:350; `useDisplayable` only by dead panels; `spatialOrder` has **no callers** | grep |
| `panels/LeftPanel.tsx` | **component dead, helpers live** — `assignFrame`, `assignFrameFromSpec`, `FrameSpec` are imported by FlowCanvas, GalleryDock, ToolsRail, spawnGens; the `LeftPanel` component itself is never mounted | grep |
| `panels/RightPanel.tsx` | **dead** — never imported | grep |
| `canvas/NodeEditor.tsx` | **dead AND does not type-check** (uses `nodeEditor`/`setNodeEditor`, which `AppState` does not have) | `npx tsc --noEmit` errors TS2339 at NodeEditor.tsx:24,61,85 |
| `preview/HoverPreview.tsx` | **dead** — never imported; hover playback now happens *inside* the card (see 4.12) | grep; AssetNode:89, GenVideoNode:74 |
| `preview/PlayerModal.tsx` | **dead AND does not type-check** (uses `playerNodeId`/`openPlayer`, not in `AppState`) | tsc TS2339 at PlayerModal.tsx:25,26 |
| `canvas/GalleryDock.tsx` | **dead** — never imported | grep |

> **Why it still "works":** Vite only bundles files that are reachable from `main.tsx` by imports, so dead files never reach the browser. But `npm run build` runs `tsc --noEmit` over *all* of `src` and `tests` ([tsconfig.json](../../tsconfig.json) `"include": ["src", "tests"]`), so the two broken files make the production build fail until they are fixed or deleted. (A third broken file, `src/docs/SourceEditor.tsx`, belongs to chapter 12.) I ran the type check myself to confirm this; it was not a guess.

---

## 4. Step by step: what happens when… (the traces)

### 4.1 Life of a dock **click** on "+ Image Gen"

1. You press the mouse on the Image Gen button. `onPointerDown` fires and calls `startDockDrag("imageGen", e, () => addAtCenter("imageGen"))` ([DockBar.tsx:60](../../src/canvas/DockBar.tsx#L60)).
2. `startDockDrag` captures the pointer on the button ([dockDrag.ts:17](../../src/canvas/dockDrag.ts#L17)), remembers the start position, and attaches `pointermove` / `pointerup` listeners ([dockDrag.ts:57-58](../../src/canvas/dockDrag.ts#L57)).
3. You release without moving (less than `CLICK_DISTANCE = 5` px, [dockDrag.ts:13](../../src/canvas/dockDrag.ts#L13)). `onUp` sees `dist < CLICK_DISTANCE` and calls the `onClick` fallback ([dockDrag.ts:45-48](../../src/canvas/dockDrag.ts#L45)).
4. `addAtCenter` asks React Flow to convert the middle of the window to flow coordinates and calls `canvasStore.getState().addGenNode("imageGen", pos)` ([DockBar.tsx:18-22](../../src/canvas/DockBar.tsx#L18)).
5. `addGenNode` takes an undo snapshot, builds a node `{ id: newId("imageGen"), type: "imageGen", position: cascadeFrom(pos, nodes), data: { prompt:"", model:"nano-banana-2", aspect:"9:16", batch:1 }, width: 380 }` and appends it, bumping `rev` ([canvasStore.ts:196-211](../../src/state/canvasStore.ts#L196)). `cascadeFrom` nudges the spot down-right by 32 px until no other node's top-left corner is within 24 px, giving up after 16 nudges ([canvasStore.ts:376-384](../../src/state/canvasStore.ts#L376)).
6. React Flow re-renders with the new node; the autosave (chapter 04) writes it ~500 ms later. **Undoable: yes. Persisted: yes.**

### 4.2 Life of a dock **drag** (pointer ghost)

1. Same start as 4.1. You move more than 5 px. `onMove` creates the ghost once (`ensureGhost`: a `div.dock-ghost` appended to `document.body` with the text "+ Image Gen") and moves it to the pointer ([dockDrag.ts:22-36](../../src/canvas/dockDrag.ts#L22)). The ghost is `position: fixed; z-index: 60; pointer-events: none; transform: translate(-50%,-50%)` ([styles.css:103-109](../../src/styles.css#L103)) — so it sits centered on the cursor and never steals the pointer.
2. You release. `onUp` releases capture, removes listeners, removes the ghost ([dockDrag.ts:39-42](../../src/canvas/dockDrag.ts#L39)).
3. It asks the browser what is under the pointer: `document.elementFromPoint(x, y)` and checks `el.closest(".react-flow")` ([dockDrag.ts:50-52](../../src/canvas/dockDrag.ts#L50)). Only if the drop landed on the React Flow pane does it call `addGenNode(kind, rf.screenToFlowPosition({x,y}))` ([dockDrag.ts:53](../../src/canvas/dockDrag.ts#L53)). Drop it on a side panel → nothing happens.
4. From here it is step 5-6 of 4.1.

**Why pointer events and a ghost, not HTML5 drag-and-drop?** The file header says it plainly: *"Tauri's OS file-drop handler (dragDropEnabled) swallows HTML5 drag events inside WebView2 on Windows — and we need that handler to receive real file paths. So dock dragging is done with plain pointer events + a ghost element instead."* ([dockDrag.ts:4-7](../../src/canvas/dockDrag.ts#L4)). Chapter 03 explains `dragDropEnabled`.

### 4.3 Life of a view switch (TopBar → Library and back)

1. You click "Library" in the top bar → `setView("library")` ([TopBar.tsx:41](../../src/canvas/TopBar.tsx#L41)).
2. `setView` writes `{ view, hover: null }` ([appStore.ts:157](../../src/state/appStore.ts#L157)) — it also clears any hover so no card keeps playing.
3. `BrollCanvasApp` re-renders: `TabsBar` unmounts (`view === "canvas" &&` at [BrollCanvasApp.tsx:70](../../src/BrollCanvasApp.tsx#L70)); the whole `canvas-wrap` gets `style={{display:"none"}}` **but stays mounted** ([BrollCanvasApp.tsx:71](../../src/BrollCanvasApp.tsx#L71)) — so React Flow keeps its viewport and measured nodes; `<LibraryView/>` mounts ([BrollCanvasApp.tsx:86](../../src/BrollCanvasApp.tsx#L86)).
4. Click "Canvas" → the reverse: `LibraryView` unmounts (its local component state is gone; its zustand store keeps the data), `canvas-wrap` becomes visible again instantly.
5. Keyboard: while `view !== "canvas"`, `useShortcuts` ignores canvas shortcuts ([useShortcuts.ts:44](../../src/shortcuts/useShortcuts.ts#L44)).

### 4.4 Life of a canvas tab click / rename / delete

- **Click a tab:** `switchToCanvas(c.id)` ([TabsBar.tsx:36](../../src/canvas/TabsBar.tsx#L36)) → controller saves the current canvas first (`saveNow`), then `openCanvas(id)` loads the document into `canvasStore`, restores the viewport, updates the index and refreshes the tab list ([controller.ts:160-166](../../src/state/controller.ts#L160)). Async; nothing to undo (undo history is per open canvas).
- **Double-click the active tab:** only allowed when `c.id === activeId` ([TabsBar.tsx:37-41](../../src/canvas/TabsBar.tsx#L37)); an `<input autoFocus>` replaces the name; Enter or blur calls `commit` → `renameActiveCanvas(draft.trim())` ([TabsBar.tsx:24-27](../../src/canvas/TabsBar.tsx#L24)) → `canvasStore.rename` + `saveNow` ([controller.ts:232-235](../../src/state/controller.ts#L232)). Escape cancels.
- **"+" button:** `createCanvas()` ([TabsBar.tsx:60](../../src/canvas/TabsBar.tsx#L60)) → new empty doc `Canvas N`, saved, appended to the index, opened ([controller.ts:168-177](../../src/state/controller.ts#L168)).
- **Duplicate:** `duplicateActiveCanvas()` ([TabsBar.tsx:65](../../src/canvas/TabsBar.tsx#L65)) → serializes the current canvas under a new id named `"<name> copy"`, inserts it right after the current one ([controller.ts:179-192](../../src/state/controller.ts#L179)).
- **Trash:** toggles a tiny local `delMenu` ([TabsBar.tsx:69](../../src/canvas/TabsBar.tsx#L69)) with two choices: "Safe delete — move nodes to the other canvas" → `deleteActiveCanvas("safe")` ([TabsBar.tsx:77](../../src/canvas/TabsBar.tsx#L77)) and "Delete canvas + its library items" → `deleteActiveCanvas("purge")` ([TabsBar.tsx:86](../../src/canvas/TabsBar.tsx#L86)). Safe mode appends every node/edge onto the previous canvas, offset to the right of its right-most node, and retargets the library's "canvas root"; purge mode removes the library items that belonged to this canvas ([controller.ts:194-230](../../src/state/controller.ts#L194)). The menu closes when the mouse leaves it ([TabsBar.tsx:73](../../src/canvas/TabsBar.tsx#L73)).
- **Keyboard twins:** `Ctrl+T`, `Ctrl+Tab`, `Ctrl+Shift+Tab`, `Ctrl+1…9` live in [keymap.ts:154-181](../../src/shortcuts/keymap.ts#L154) and call `createCanvas` / `cycleCanvas` / `jumpToCanvas` (chapter 15). One detail: the `Ctrl+1…9` table entry has an empty `action` (the table cannot know which digit you pressed); the real call `jumpToCanvas(Number(e.key))` is special-cased at the top of `dispatchShortcut` ([keymap.ts:206-208](../../src/shortcuts/keymap.ts#L206)). The comment on that table entry saying it is "handled in useShortcuts" is stale — it is handled inside `keymap.ts` itself.

### 4.5 Life of a toast

1. Any module calls `useApp.getState().toast("Saved")` (for example [RightPanel.tsx:102](../../src/panels/RightPanel.tsx#L102), [LinesNav.tsx:39](../../src/canvas/LinesNav.tsx#L39), [controller.ts:306](../../src/state/controller.ts#L306)).
2. `toast` appends `{ id, text }` to `toasts`, keeping at most the last 3 old ones plus the new one (`s.toasts.slice(-3)`), and schedules `dismissToast(id)` after **2600 ms** ([appStore.ts:185-190](../../src/state/appStore.ts#L185)).
3. `<Toasts/>` subscribes to `toasts` and draws one `div.toast` per entry inside `div.toasts` ([Toasts.tsx:4-16](../../src/canvas/Toasts.tsx#L4)) — fixed at bottom-center, 84 px up, z-index 70 ([styles.css:122-130](../../src/styles.css#L122)).
4. 2.6 s later the timer removes it. Nothing is saved; nothing is undoable.

### 4.6 Life of a right-click (context menu)

1. You right-click a card. React Flow calls `onNodeContextMenu` in FlowCanvas ([FlowCanvas.tsx:356-421](../../src/canvas/FlowCanvas.tsx#L356)). It builds an array of `CtxMenuItem` objects (pile actions, "Send to Library", batch items with flyout `children`, frame-spawn items, Delete, Rearrange) and calls `useApp.getState().openCtxMenu({ x: e.clientX, y: e.clientY, items })` ([FlowCanvas.tsx:420](../../src/canvas/FlowCanvas.tsx#L420)). Other openers: selection-box right-click ([FlowCanvas.tsx:448-460](../../src/canvas/FlowCanvas.tsx#L448)), edge right-click ("Delete connection", [FlowCanvas.tsx:461-475](../../src/canvas/FlowCanvas.tsx#L461)), empty pane right-click ("Add text note", [FlowCanvas.tsx:501-510](../../src/canvas/FlowCanvas.tsx#L501)), paste ambiguity ([clipboard.ts:118-125](../../src/canvas/clipboard.ts#L118)), Library tiles ([LibraryView.tsx:332](../../src/library/LibraryView.tsx#L332)), the docs text editor ([TextEditor.tsx:151](../../src/docs/TextEditor.tsx#L151)), and GalleryDock tiles (dead).
2. `openCtxMenu` just stores the object in `ctxMenu` ([appStore.ts:182](../../src/state/appStore.ts#L182)).
3. `<ContextMenu/>` subscribes to `ctxMenu`; when it becomes non-null it draws a full-window `div.ctx-backdrop` (z 90) and a `div.ctx-menu` at `left: menu.x, top: menu.y` ([ContextMenu.tsx:55-67](../../src/canvas/ContextMenu.tsx#L55)), and tweens it in with GSAP (scale 0.94→1, 0.13 s) unless the OS asks for reduced motion ([ContextMenu.tsx:45-53](../../src/canvas/ContextMenu.tsx#L45)).
4. Each item is a `MenuRow`. A plain item is a `<button>`; clicking it first closes the menu, then runs `item.run()` ([ContextMenu.tsx:13-21](../../src/canvas/ContextMenu.tsx#L13)). An item with `children` renders a label with a `›` caret and opens a `div.ctx-menu.ctx-flyout` on hover ([ContextMenu.tsx:24-38](../../src/canvas/ContextMenu.tsx#L24)) — positioned just to the right ([styles.css:1624](../../src/styles.css#L1624)).
5. Pressing the pointer on the backdrop closes the menu ([ContextMenu.tsx:56](../../src/canvas/ContextMenu.tsx#L56)); the menu box stops that pointerdown from reaching the backdrop ([ContextMenu.tsx:61](../../src/canvas/ContextMenu.tsx#L61)). Whether the action is undoable depends entirely on what `run` does.

### 4.7 Life of Ctrl+C / Ctrl+V (the canvas clipboard)

1. `useShortcuts` sees a keydown matching the rebindable action `canvas.copy` (default `Ctrl+C`, [keymap.ts:234](../../src/shortcuts/keymap.ts#L234)) and calls `copySelection()` ([useShortcuts.ts:46-50](../../src/shortcuts/useShortcuts.ts#L46)).
2. `copySelection` reads the selected node ids and computes the **workflow closure** — every node reachable from the selection through any edge, in either direction, any distance ([clipboard.ts:24-41](../../src/canvas/clipboard.ts#L24)). It stores **two deep copies** in a module-level variable `clip`: `selection` (exactly the selected nodes + edges among them) and `workflow` (the whole connected group) ([clipboard.ts:50-60](../../src/canvas/clipboard.ts#L50)). It logs `clipboard · copied N node(s) · workflow of M` to the terminal. **This is not the OS clipboard** — nothing leaves the app.
3. `Ctrl+V` (`canvas.paste`) → `pasteAt({ ...lastMouse })` ([useShortcuts.ts:51-55](../../src/shortcuts/useShortcuts.ts#L51)); `lastMouse` is the last screen position seen by a window `pointermove` listener ([mouseTracker.ts](../../src/canvas/mouseTracker.ts)).
4. `pasteAt` converts the mouse to flow coordinates; if the workflow is not bigger than the selection it pastes the selection directly; otherwise it opens the context menu with two choices "Paste selection (N)" / "Paste whole workflow (M)" at the mouse ([clipboard.ts:112-126](../../src/canvas/clipboard.ts#L112)).
5. `pasteGraph(which, at)` builds an `idMap` old → `newId(type)`, shifts every node so the group's top-left lands at the paste point (`dx = at.x - minX`), re-points each node's `data.genId` / `data.batchId` to the new ids **or deletes the field if its owner was not copied**, re-creates internal edges with `newId("edge")`, then takes one snapshot and one `mutate` that deselects everything else and appends the pasted nodes selected ([clipboard.ts:63-109](../../src/canvas/clipboard.ts#L63)). **Undoable: one step. Persisted: yes.**

> Note: the `DUPLICATE_OFFSET = 28` constant lives in `canvasStore` and is used by `duplicateSelected` (`Ctrl+D`), not by the clipboard ([canvasStore.ts:44](../../src/state/canvasStore.ts#L44), [canvasStore.ts:299-330](../../src/state/canvasStore.ts#L299)). Paste lands at the mouse, not at an offset.

### 4.8 Life of F2 rename

1. With exactly one node selected, `F2` → `app.setRenamingNode(sel[0].id)` (or `null` if already renaming) ([useShortcuts.ts:57-64](../../src/shortcuts/useShortcuts.ts#L57)).
2. `<RenameBar/>` subscribes to `renamingNode`; when set it reads the node's current `data.name`, copies it into local `val`, focuses and selects the input ([RenameBar.tsx:8-19](../../src/canvas/RenameBar.tsx#L8)). It floats at the top-center of the stage ([styles.css:2115](../../src/styles.css#L2115)).
3. Enter → `commit`: `updateNodeData(nodeId, { name: val })` (no undo snapshot), and if the node has a `libraryItemId` it also renames the library twin via a dynamic `import("../library/libraryStore")` ([RenameBar.tsx:21-27](../../src/canvas/RenameBar.tsx#L21)). Escape or F2 closes without saving ([RenameBar.tsx:38](../../src/canvas/RenameBar.tsx#L38)). **Undoable: no (updateNodeData). Persisted: yes (rev bump).**

### 4.9 Life of a double-click on a card (what *really* opens)

1. React Flow fires `onNodeDoubleClick` ([FlowCanvas.tsx:349-352](../../src/canvas/FlowCanvas.tsx#L349)). If the node is not displayable (`isDisplayable`: an asset / genImage / genVideo with `status === "ready"`, [displayable.ts:62-67](../../src/preview/displayable.ts#L62)) nothing happens.
2. Otherwise it dynamically imports `./openMediaEditor` and calls `openMediaEditor(node)`.
3. `openMediaEditor`: if the node already has a `libraryItemId` that exists in the library store → `lib.openEditor(id)` straight away ([openMediaEditor.ts:45-48](../../src/canvas/openMediaEditor.ts#L45)). Otherwise it "librarifies" the node: computes an identity (`blobKey ?? path ?? node.id`), hashes it into a fake `hash: "c" + 16 hex` with a tiny DJB-style loop (a classic string-hash recipe: start from a magic number, and for each character multiply by 33 and add the character code — not cryptographic, just fast and stable) ([openMediaEditor.ts:17-26](../../src/canvas/openMediaEditor.ts#L17)), warms the object-URL cache for its blob/poster ([openMediaEditor.ts:67-74](../../src/canvas/openMediaEditor.ts#L67)), calls `lib.ingestExternal(entry, { canvasId, canvasName })` which finds-or-creates a virtual `canvas://<id>` root and upserts the item ([libraryStore.ts:466-500](../../src/library/libraryStore.ts#L466)), patches `mediaKind`, `mediaBlobKey`, `posterKey` and provenance `origin { prompt, projectId, projectName, createdAt }` ([openMediaEditor.ts:84-91](../../src/canvas/openMediaEditor.ts#L84)), stamps the node with `libraryItemId` ([openMediaEditor.ts:94](../../src/canvas/openMediaEditor.ts#L94)) and opens the editor.
4. `<LibraryEditor/>` — mounted inside `canvas-stage` ([BrollCanvasApp.tsx:77](../../src/BrollCanvasApp.tsx#L77)) — reads `editingId` and slides in as the right-hand editor (chapter 11 owns it).

So **double-click opens the Library clip editor, not a preview modal and not an inspector**. The comment at [FlowCanvas.tsx:331-332](../../src/canvas/FlowCanvas.tsx#L331) ("One click = metadata panel; double click = preview panel") is stale.

### 4.10 Life of a click in the Lines navigator

1. `LeftRail`'s only button toggles `linesOpen` ([LeftRail.tsx:10](../../src/canvas/LeftRail.tsx#L10)); `BrollCanvasApp` mounts `<LinesNav/>` when it is true ([BrollCanvasApp.tsx:73](../../src/BrollCanvasApp.tsx#L73)).
2. `LinesNav` makes sure the Documents store is loaded for the project ([LinesNav.tsx:47-49](../../src/canvas/LinesNav.tsx#L47)) and picks the one document whose `projectId` matches ([LinesNav.tsx:50-53](../../src/canvas/LinesNav.tsx#L50)).
3. You click a line row → `jumpToStamp("lineId", line.id, doc.name, projectId)` ([LinesNav.tsx:167](../../src/canvas/LinesNav.tsx#L167)).
4. If a node on the **current** canvas carries `data.lineId === value`, `centerOn(id)` selects it (no snapshot) and on the next animation frame calls `getRf().fitView({ nodes:[{id}], duration: 420, maxZoom: 1, padding: 0.4 })` ([LinesNav.tsx:21-29](../../src/canvas/LinesNav.tsx#L21)).
5. Otherwise it looks for a canvas in this project named `"<docName> · UGC"` (for `lineId`) or `"<docName> · B-Rolls"` (for `markId`) in the storage index ([LinesNav.tsx:36-38](../../src/canvas/LinesNav.tsx#L36)). Not found → toast "Build the canvases first" ([LinesNav.tsx:39](../../src/canvas/LinesNav.tsx#L39)). Found → `setPendingFocus({ key, value })` then `switchToCanvas(meta.id)` ([LinesNav.tsx:40-41](../../src/canvas/LinesNav.tsx#L40)).
6. After the switch, FlowCanvas's effect on `[pendingFocus, canvasId]` finds the stamped node, clears `pendingFocus`, selects it and glides to it ([FlowCanvas.tsx:293-306](../../src/canvas/FlowCanvas.tsx#L293)). If the node is not there yet (still the wrong canvas) the effect simply waits for the next run.

### 4.11 Life of "Fullscreen"

1. Something calls `useApp.getState().setFullscreen({ kind: "image"|"video", src, name?, libraryItemId? })` — the card's fullscreen button ([GenImageNode.tsx:91](../../src/canvas/nodes/GenImageNode.tsx#L91), [GenVideoNode.tsx:104](../../src/canvas/nodes/GenVideoNode.tsx#L104)), the Library editor ([LibraryView.tsx:1231](../../src/library/LibraryView.tsx#L1231) — the only caller that passes `libraryItemId`), Gallery tiles, and the dead panels.
2. `<FullscreenOverlay/>` (mounted at [BrollCanvasApp.tsx:91](../../src/BrollCanvasApp.tsx#L91)) draws `div.fs-overlay` (fixed, z 200, [styles.css:1931](../../src/styles.css#L1931)) with an `<img>` or a `<video controls autoPlay loop>` ([Fullscreen.tsx:73-101](../../src/media/Fullscreen.tsx#L73)).
3. A **capture-phase** keydown listener handles: `Escape` (always) and `Space` (images only, no Ctrl) → close; for videos the rebindable editor keys `editor.restart`, `editor.playPause`, `editor.screenshot` (only when `libraryItemId` is set — it dynamically imports `takeScreenshot` from LibraryView), `editor.seekBack5s/Fwd5s`, `editor.seekBackFrames/FwdFrames` (3 frames at 30 fps = 0.1 s) ([Fullscreen.tsx:22-58](../../src/media/Fullscreen.tsx#L22), key defaults at [keymap.ts:236-242](../../src/shortcuts/keymap.ts#L236)). Each handled key calls `stopImmediatePropagation()` so nothing below reacts.
4. Images: wheel zooms ×1.15 per notch, clamped 1–6; when zoomed, dragging pans (pointer capture); double-click resets ([Fullscreen.tsx:80-98](../../src/media/Fullscreen.tsx#L80)). Clicking the dark backdrop itself (not the media) closes ([Fullscreen.tsx:68](../../src/media/Fullscreen.tsx#L68)).

### 4.12 Life of a hover (today) — and where `HoverPreview` went

1. You move the mouse onto a ready video card. `AssetNode` (videos only) or `GenVideoNode` calls `app.setHover({ nodeId, x, y })` unless the card is stacked or the user is panning/dragging (`app.interacting`) ([AssetNode.tsx:39-43](../../src/canvas/nodes/AssetNode.tsx#L39), [GenVideoNode.tsx:31-35](../../src/canvas/nodes/GenVideoNode.tsx#L31)).
2. The **same card** sees `hovered === true` and swaps its poster `<img>` for a `<video className="poster" muted autoPlay loop playsInline>` ([AssetNode.tsx:89-90](../../src/canvas/nodes/AssetNode.tsx#L89), [GenVideoNode.tsx:74-75](../../src/canvas/nodes/GenVideoNode.tsx#L74)). Leaving the card sets `hover` back to `null`, the `<video>` unmounts and the decoder is released.
3. `setInteracting(true)` (pan/drag start in FlowCanvas, [FlowCanvas.tsx:528-542](../../src/canvas/FlowCanvas.tsx#L528)) also clears `hover` ([appStore.ts:155](../../src/state/appStore.ts#L155)); `setView` clears it too ([appStore.ts:157](../../src/state/appStore.ts#L157)).

`HoverPreview.tsx` was the **older** design: one floating card near the cursor that appears after `SHOW_DELAY_MS = 300` and plays the file ([HoverPreview.tsx:14-31](../../src/preview/HoverPreview.tsx#L14)). It still reads the same `hover` / `interacting` fields, so it *would* work if mounted — but it is not, and its CSS class `.hover-preview` has no rules in `styles.css` (only a comment at [styles.css:187](../../src/styles.css#L187) mentions it). The README line "Hover a card ⇒ floating muted preview (exactly one `<video>` element app-wide)" describes the old version; the README's *other* line "videos play inline, muted, in their own card (only the hovered card ever mounts a `<video>`)" describes the code as it is now.

### 4.13 Life of "double-click a clip in the embedded library"

1. Open the library panel with the rail button (`setLibOpen("canvas", true)`, [ToolsRail.tsx:93](../../src/canvas/ToolsRail.tsx#L93)) or by flipping a video generator's Frames/Ingredients pill ([VideoGenNode.tsx:212](../../src/canvas/nodes/VideoGenNode.tsx#L212)).
2. `<CanvasLibPanel/>` mounts `<LibraryView embed={{ mode:"canvas", onDouble: addItemToCanvas, menuExtras }} />` ([ToolsRail.tsx:138-153](../../src/canvas/ToolsRail.tsx#L138)).
3. Double-click a tile → LibraryView calls `embed.onDouble(item)` ([LibraryView.tsx:356-358](../../src/library/LibraryView.tsx#L356)) → `addItemToCanvas(item)`.
4. `addItemToCanvas` builds a `FrameSpec` (absolute path via the item's root + relPath, blob/poster keys, dimensions — [ToolsRail.tsx:22-38](../../src/canvas/ToolsRail.tsx#L22)), sizes the card to height 300 with width clamped 110–560 by aspect (default 9:16), places it at the window center (`cascadeFrom` to avoid stacking), takes a snapshot and appends one `asset` node with `data: { kind, status:"ready", libraryItemId, name, path, blobKey: item.mediaBlobKey, posterKey, width, height, durationSec }`, selected, everything else deselected ([ToolsRail.tsx:40-80](../../src/canvas/ToolsRail.tsx#L40)). **Undoable: yes. Persisted: yes.**
5. Right-click a tile instead → the Library's own context menu includes `menuExtras`: "Add to canvas", and for images "Set as START/END frame (selected gens)" / "Add as ingredient (selected gens)" → `assignFrameFromSpec(spec, slot)` ([ToolsRail.tsx:142-151](../../src/canvas/ToolsRail.tsx#L142)); see 5.19 for what that does.

### 4.14 Life of "Rearrange" (the floating button)

1. Click the top-center "Rearrange" button ([CanvasActions.tsx:23-29](../../src/canvas/CanvasActions.tsx#L23)).
2. `onRearrange` collects the selected node ids (or all ids if nothing is selected) and calls `rearrange(ids)` from `genFeature`, then toasts "Selection rearranged" / "Canvas rearranged" ([CanvasActions.tsx:14-19](../../src/canvas/CanvasActions.tsx#L14)). `rearrange` piles references and unused results, pushes overlapping sections apart, tweens with GSAP and lands as one undo step ([genFeature.ts:817-825](../../src/gen/genFeature.ts#L817)) — chapter 10 owns the details.

---

## 5. File by file

### 5.1 `src/BrollCanvasApp.tsx` — the layout (who mounts where)

**Purpose.** The whole app as one component — "the merge surface for ClipPilot" ([BrollCanvasApp.tsx:1-6](../../src/BrollCanvasApp.tsx#L1)). Chapter 04 covers boot; here we care about the JSX.

| Export | What | Who uses |
| --- | --- | --- |
| `BrollCanvasApp` (default) | the root component; optional `storage` prop | `src/main.tsx` |
| `BrollCanvasAppProps` | `{ storage?: StorageAdapter }` | main.tsx / ClipPilot |

**Logic that matters here.**
- It subscribes to exactly three app fields (`linesOpen`, `ready`, `view`) and one projects field ([BrollCanvasApp.tsx:43-46](../../src/BrollCanvasApp.tsx#L43)), so only a view switch, lines toggle or boot flip re-renders the shell.
- `useShortcuts()` installs the global key listeners once ([BrollCanvasApp.tsx:47](../../src/BrollCanvasApp.tsx#L47)).
- The gate branch ([BrollCanvasApp.tsx:57-64](../../src/BrollCanvasApp.tsx#L57)) shows `ProjectGate` + `Toasts` only.
- The shell ([BrollCanvasApp.tsx:66-97](../../src/BrollCanvasApp.tsx#L66)) is drawn in section 3.1. `onContextMenu={(e) => e.preventDefault()}` on `canvas-wrap` ([BrollCanvasApp.tsx:71](../../src/BrollCanvasApp.tsx#L71)) stops the browser's own right-click menu anywhere in the canvas area, so our `ContextMenu` is the only one.
- `<ReactFlowProvider>` wraps *everything*, including the non-canvas views, so hooks like `useViewport` and the `getRf()` handle keep working even while the canvas is hidden.

**Gotchas.** `canvas-wrap` is hidden with `display:none`, not unmounted — its effects (OS drop listener, `pendingFocus` watcher) keep running while you are on another tab. `PromptPicker` is mounted here **and** inside `DocsView` (chapter 13). `TerminalPanel` is a flex sibling inside `canvas-wrap`, so the terminal is only visible on the Canvas view.

### 5.2 `src/canvas/DockBar.tsx` — the bottom dock

**Purpose.** The bottom-center pill of tools ([DockBar.tsx:1-5](../../src/canvas/DockBar.tsx#L1)). Positioned `absolute; left:50%; bottom:18px; z-index:20` ([styles.css:87-92](../../src/styles.css#L87)).

| Export | What | Who uses |
| --- | --- | --- |
| `DockBar` | the component | BrollCanvasApp:79 |

Internal helpers: `screenCenter()` = middle of the window in screen px ([DockBar.tsx:14-16](../../src/canvas/DockBar.tsx#L14)); `addAtCenter(kind)` → `canvasStore.addGenNode(kind, rf.screenToFlowPosition(center))` ([DockBar.tsx:18-22](../../src/canvas/DockBar.tsx#L18)).

Buttons, left to right ([DockBar.tsx:30-86](../../src/canvas/DockBar.tsx#L30)):

| Button | Title | Action | State read |
| --- | --- | --- | --- |
| pointer icon | "Select (V)" | `setTool("select")` | `tool` → `.active` class |
| sticky note | "Text note — attaches information to any node" | `canvasStore.addTextNode(center)` | — |
| hand | "Hand — pan the canvas (H, or hold Space)" | `setTool("hand")` | `tool` |
| image + "Image Gen" | "Add an Image Generation node (click, or drag onto the canvas)" | `startDockDrag("imageGen", e, addAtCenter)` on **pointerdown** | — |
| clapperboard + "Video Gen" | same for video | `startDockDrag("videoGen", …)` | — |
| upload + "Import" | "Import videos or images (you can also just drag files onto the canvas)" | `importViaPicker(center, rf.screenToFlowPosition)` → native file picker → `ingestFiles` ([controller.ts:315-318](../../src/state/controller.ts#L315)) | — |

**Gotchas.** The two Gen buttons have **no `onClick`** — clicks are detected inside `startDockDrag` by the 5 px rule. The dock button CSS sets `touch-action: none` ([styles.css:94-97](../../src/styles.css#L94)) so the browser does not turn the drag into a scroll. README's dock list does not mention the Text-note button; the code has it.

### 5.3 `src/canvas/dockDrag.ts` — pointer-ghost drag

**Purpose.** Drag a new generator from the dock and drop it where you release — without HTML5 drag-and-drop ([dockDrag.ts:1-8](../../src/canvas/dockDrag.ts#L1)).

| Export | What | Who uses |
| --- | --- | --- |
| `startDockDrag(kind, e, onClick)` | begins a pointer-captured drag; `onClick` is the fallback when movement < 5 px | DockBar:60, :68 |

Internal: `CLICK_DISTANCE = 5` ([dockDrag.ts:13](../../src/canvas/dockDrag.ts#L13)); `ensureGhost` lazily creates `div.dock-ghost` ([dockDrag.ts:22-29](../../src/canvas/dockDrag.ts#L22)); `onMove` ([dockDrag.ts:31-36](../../src/canvas/dockDrag.ts#L31)); `onUp` decides click vs drop and only adds when `elementFromPoint(...).closest(".react-flow")` is truthy ([dockDrag.ts:38-55](../../src/canvas/dockDrag.ts#L38)). Full trace in 4.1–4.2.

**Gotchas.** Listeners are attached to the *button* (`target.addEventListener`), which only works because of `setPointerCapture` — without capture the button would stop receiving `pointermove` the moment the pointer left it. The ghost is a raw DOM element, not React; if an exception happened between create and `onUp` it would be orphaned (I found no such path, but it is why `ghost?.remove()` runs before anything else in `onUp`).

### 5.4 `src/canvas/TopBar.tsx` — the top bar

**Purpose.** Project chip + view switcher ([TopBar.tsx:21-49](../../src/canvas/TopBar.tsx#L21)). Height 42 px ([styles.css:48-52](../../src/styles.css#L48)).

| Export | What | Who uses |
| --- | --- | --- |
| `TopBar` | the component | BrollCanvasApp:69 |

Internal `ProjectChip` ([TopBar.tsx:10-19](../../src/canvas/TopBar.tsx#L10)): reads the active project from `useProjects`; clicking it calls `leaveProject()` ("Back to projects (autosaves)") which runs `saveNow()` then `closeProject()` ([controller.ts:141-144](../../src/state/controller.ts#L141)) — `BrollCanvasApp` then falls back to the gate branch.

The switcher is two `span.view-switch` groups: **Documents | Canvas** on the left (project-scoped) and **Prompts | Library | Settings (gear)** on the right with class `global` ([TopBar.tsx:28-47](../../src/canvas/TopBar.tsx#L28)). Each button calls `setView(...)` and gets class `on` when `view` matches ([styles.css:667-678](../../src/styles.css#L667)).

**Gotchas.** The header comment promises a "breadcrumb (app name / editable canvas name) + live zoom readout" ([TopBar.tsx:1-4](../../src/canvas/TopBar.tsx#L1)) and CODE_TOUR says "Breadcrumb + editable canvas name + zoom %". **Neither exists in this file any more.** Canvas renaming moved to the tabs strip, and the zoom percentage is `ZoomBadge` inside FlowCanvas ([FlowCanvas.tsx:258-261](../../src/canvas/FlowCanvas.tsx#L258), mounted at :553, CSS `.zoom-badge` [styles.css:1800](../../src/styles.css#L1800)). The CSS rules `.topbar .brand`, `.canvas-name`, `.zoom-readout` ([styles.css:53-61](../../src/styles.css#L53)) are orphans — no JSX uses those classes. There is no "gallery" button even though `view` allows `"gallery"` (chapter 13).

### 5.5 `src/canvas/TabsBar.tsx` — one tab per canvas

**Purpose.** Tab strip; the right-hand buttons act on the **active** canvas ([TabsBar.tsx:1-5](../../src/canvas/TabsBar.tsx#L1)). Height 36 px ([styles.css:63-66](../../src/styles.css#L63)).

| Export | What | Who uses |
| --- | --- | --- |
| `TabsBar` | the component | BrollCanvasApp:70 (canvas view only) |

State read: `canvases` (list of `CanvasMeta { id, name, updatedAt, projectId? }`) and `activeId` from `useApp` ([TabsBar.tsx:19-20](../../src/canvas/TabsBar.tsx#L19)); local `editingId`, `draft`, `delMenu`. Actions: `switchToCanvas`, `renameActiveCanvas`, `createCanvas`, `duplicateActiveCanvas`, `deleteActiveCanvas("safe"|"purge")` — all from the controller. Full trace in 4.4.

**Gotchas.** Renaming via double-click works only on the active tab ([TabsBar.tsx:38](../../src/canvas/TabsBar.tsx#L38)); on another tab the double-click's first click already switched, so you double-click again. `commit` is also fired by `onBlur`, so clicking elsewhere saves the name. The delete menu (`.del-menu`, z 80, [styles.css:2111](../../src/styles.css#L2111)) hides itself on `onMouseLeave` — move the mouse out and it is gone.

### 5.6 `src/canvas/StatusBar.tsx` — tiny corner readout

**Purpose.** "node count, selection count, ingest queue depth" ([StatusBar.tsx:1](../../src/canvas/StatusBar.tsx#L1)). Bottom-left, `pointer-events: none` so it never blocks the canvas ([styles.css:114-120](../../src/styles.css#L114)).

| Export | What | Who uses |
| --- | --- | --- |
| `StatusBar` | the component | BrollCanvasApp:80 |

Three selectors: `nodes.length`, a `reduce` counting `node.selected`, and `queuePending` ([StatusBar.tsx:6-8](../../src/canvas/StatusBar.tsx#L6)). Shows "N nodes", "N selected" when > 0, and "processing N…" (class `busy`, accent color) when the ingest queue has work. `queuePending` is bumped by `bumpQueue(±n)` from the controller and the gen features (chapter 08/10).

**Gotchas.** The selectors return numbers, so the bar re-renders only when a count changes — cheap even with thousands of nodes.

### 5.7 `src/canvas/Toasts.tsx` — transient messages

| Export | What | Who uses |
| --- | --- | --- |
| `Toasts` | draws `appStore.toasts` | BrollCanvasApp:61 and :94 |

Renders nothing when the list is empty ([Toasts.tsx:6](../../src/canvas/Toasts.tsx#L6)). The timing and the 4-item cap are in the store, not here (4.5). Fixed, bottom 84 px (just above the dock), z 70.

### 5.8 `src/canvas/ContextMenu.tsx` — the right-click menu

**Purpose.** "A tiny global right-click menu … Anything can open it via `useApp.openCtxMenu({x, y, items})`" ([ContextMenu.tsx:1-4](../../src/canvas/ContextMenu.tsx#L1)).

| Export | What | Who uses |
| --- | --- | --- |
| `ContextMenu` | the component | BrollCanvasApp:95 |

Data shape (defined in appStore): `CtxMenuItem { label; danger?; run?; children? }`, `CtxMenu { x; y; items }` ([appStore.ts:9-20](../../src/state/appStore.ts#L9)). Internal `MenuRow` draws either a button or a hover flyout ([ContextMenu.tsx:9-39](../../src/canvas/ContextMenu.tsx#L9)). Full trace in 4.6. CSS: `.ctx-backdrop` fixed z 90, `.ctx-menu`, `.ctx-sub`, `.ctx-flyout` ([styles.css:499-511](../../src/styles.css#L499), [styles.css:1616-1624](../../src/styles.css#L1616)).

**Gotchas.** The menu is **positioned at the raw click point and never clamped** to the window — near the right/bottom edge a long menu can run off-screen. Items with `children` ignore `run`. Flyouts open on hover only (no keyboard).

### 5.9 `src/canvas/CanvasActions.tsx` — the floating "Rearrange" button

| Export | What | Who uses |
| --- | --- | --- |
| `CanvasActions` | one `panel-btn` "Rearrange" at top-center (`.canvas-actions`, z 25, [styles.css:637-641](../../src/styles.css#L637)) | BrollCanvasApp:76 |

Calls `rearrange(selectedIds or allIds)` and toasts ([CanvasActions.tsx:14-19](../../src/canvas/CanvasActions.tsx#L14)). "One button for now" ([CanvasActions.tsx:2](../../src/canvas/CanvasActions.tsx#L2)).

### 5.10 `src/canvas/NodeEditor.tsx` — DEAD, does not compile

**Purpose (intended).** "The node editor — the inspector's replacement on the canvas. Double-click a ready video or image node and the matching editor opens as a full-height right rail…" ([NodeEditor.tsx:1-10](../../src/canvas/NodeEditor.tsx#L1)).

| Export | What | Who uses |
| --- | --- | --- |
| `NodeEditor` | the component | **nobody** |

What it would do: read `useApp((s) => s.nodeEditor)` ([NodeEditor.tsx:24](../../src/canvas/NodeEditor.tsx#L24)) — **a field that does not exist in `AppState`** — find the node, flatten it with `useDisplayable`, show an `<img>` or a muted auto-playing `<video>` in `.edit-stage` with a mute toggle ([NodeEditor.tsx:133-165](../../src/canvas/NodeEditor.tsx#L133)), buttons Play/Pause, Fullscreen (`setFullscreen`), Show on canvas (`fitView` on the node), Pick (`togglePick`), Like (`updateNodeData liked`), Global (publish to the Gallery via dynamic import of `galleryStore`) ([NodeEditor.tsx:167-225](../../src/canvas/NodeEditor.tsx#L167)), the generator's prompt, attached notes (`collectNoteTexts` of the node and of its generator, de-duplicated, [NodeEditor.tsx:35-41](../../src/canvas/NodeEditor.tsx#L35)), and size. Width: auto from aspect (`targetH = min(52% of window, 640)`, `autoW = clamp(400..820)`) or a remembered manual width under `inspectorW["node-editor:<projectId>"]` ([NodeEditor.tsx:31-33](../../src/canvas/NodeEditor.tsx#L31), [NodeEditor.tsx:78-83](../../src/canvas/NodeEditor.tsx#L78)) with a drag handle ([NodeEditor.tsx:107-123](../../src/canvas/NodeEditor.tsx#L107)). Esc closes via a capture-phase listener ([NodeEditor.tsx:56-66](../../src/canvas/NodeEditor.tsx#L56)).

**Status.** Not imported anywhere; `tsc` reports `Property 'nodeEditor' does not exist on type 'AppState'` at lines 24, 61, 85. It looks like a half-finished successor to `RightPanel` that was abandoned when double-click was wired to the Library editor instead (4.9). The CSS for it (`.node-editor .edit-stage video`, `.ne-notes`, `.ne-note`, [styles.css:2032-2036](../../src/styles.css#L2032)) is still present.

### 5.11 `src/canvas/ModelPicker.tsx` — the model dropdown

**Purpose.** Search box + filter chips + rows, rendered from `gen/models.ts` ([ModelPicker.tsx:1-5](../../src/canvas/ModelPicker.tsx#L1)).

| Export | What | Who uses |
| --- | --- | --- |
| `ModelPicker({ current, onPick, models = MODELS })` | the dropdown | ImageGenNode:180 (image models), VideoGenNode:233 (`models={VIDEO_MODELS}`) |

Logic: local `q` and `chip`; the list is `models.filter(name includes q && (!chip || tags includes chip))` ([ModelPicker.tsx:21-23](../../src/canvas/ModelPicker.tsx#L21)); chips come from `MODEL_FILTER_CHIPS = ["Realistic","Upscaling","Editing","Fast","Low Cost"]` ([models.ts:39](../../src/gen/models.ts#L39)); each row shows `iconLetter`, `name`, optional `badge` ("New"/"Beta"/"Low priority"), `◎ credits`, `description`, and class `current` on the selected one ([ModelPicker.tsx:41-60](../../src/canvas/ModelPicker.tsx#L41)). The root div has classes `nodrag nowheel nopan` ([ModelPicker.tsx:26](../../src/canvas/ModelPicker.tsx#L26)) — React Flow's opt-out classes so typing/scrolling inside it does not drag the card or zoom the canvas.

**Gotchas.** The header says "only Nano Banana Pro / 2 for now" — true for images; the video list is passed in by VideoGenNode. The picker does not close itself; the parent node hides it after `onPick` (ImageGenNode:182-185 sets `menu` to null).

### 5.12 `src/canvas/RenameBar.tsx` — F2 inline rename

| Export | What | Who uses |
| --- | --- | --- |
| `RenameBar` | floating bar bound to `appStore.renamingNode` | BrollCanvasApp:78 |

Covered in 4.8. Extra: `onKeyDown` calls `e.stopPropagation()` ([RenameBar.tsx:36](../../src/canvas/RenameBar.tsx#L36)) so keys typed in the box never bubble to the window shortcuts (belt and braces — `isEditableTarget` would ignore an `<input>` anyway). The `useEffect` re-syncs `val` whenever `nodeId` **or** the stored `name` changes ([RenameBar.tsx:15-19](../../src/canvas/RenameBar.tsx#L15)), so an external rename while the bar is open overwrites what you typed.

### 5.13 `src/canvas/LeftRail.tsx` — the left tools rail

| Export | What | Who uses |
| --- | --- | --- |
| `LeftRail` | `div.tools-rail.left-rail` with one button toggling `linesOpen` | BrollCanvasApp:72 |

Fifteen lines; "mirror of the right one. First tool: the Lines navigator, collapsed by default" ([LeftRail.tsx:1-2](../../src/canvas/LeftRail.tsx#L1)). It shares the `.tools-rail` CSS (38 px flex column, [styles.css:2005-2009](../../src/styles.css#L2005)).

### 5.14 `src/canvas/ToolsRail.tsx` — right rail + embedded library panel

**Purpose.** "A slim vertical strip of icon tools on the right edge. Its first tool is the Library…" ([ToolsRail.tsx:1-8](../../src/canvas/ToolsRail.tsx#L1)).

| Export | What | Who uses |
| --- | --- | --- |
| `ToolsRail({ host })` | the rail: Library toggle + Terminal toggle with unseen-error badge | BrollCanvasApp:84 (`host="canvas"`), DocsView:917 (`host="docs"`) |
| `CanvasLibPanel` | the canvas's embedded `LibraryView` in `embed` mode | BrollCanvasApp:82 |

Internal: `specOf(item)` → `FrameSpec` (resolves the absolute path from the first root that matches one of the item's `locations`, [ToolsRail.tsx:22-38](../../src/canvas/ToolsRail.tsx#L22)); `addItemToCanvas(item)` (4.13).

**What `host` means.** `libOpen` is an object `{ canvas: boolean; docs: boolean }` ([appStore.ts:71](../../src/state/appStore.ts#L71)) — one flag per hosting view. The rail reads `libOpen[host]` ([ToolsRail.tsx:85](../../src/canvas/ToolsRail.tsx#L85)) and toggles `setLibOpen(host, !open)`. Defaults: canvas **closed**, docs **open** ([appStore.ts:137](../../src/state/appStore.ts#L137)). The docs host mounts its own `LibraryView embed={{ mode:"docs", onPick }}` ([DocsView.tsx:904-915](../../src/docs/DocsView.tsx#L904)) — so the same rail component drives two different panels. The title text also changes with host ([ToolsRail.tsx:92](../../src/canvas/ToolsRail.tsx#L92)).

**Terminal button.** Reads `useTerminal` `open` and `unseenErrors`; clicking calls `useTerminal.getState().toggle()` ([ToolsRail.tsx:97-104](../../src/canvas/ToolsRail.tsx#L97)), which also zeroes the badge when opening ([terminalStore.ts:72-80](../../src/terminal/terminalStore.ts#L72)). The red `.rail-badge` shows the count while closed ([styles.css:2226](../../src/styles.css#L2226)).

**CanvasLibPanel.** Only renders when `libOpen.canvas` ([ToolsRail.tsx:118](../../src/canvas/ToolsRail.tsx#L118)). Width: remembered under the **fixed** key `inspectorW["canvaslib"]` (not per project), default 520, clamped 340 px – 70 % of the window ([ToolsRail.tsx:114-117](../../src/canvas/ToolsRail.tsx#L114)); the `.panel-resize` handle on its left edge changes it with pointer capture ([ToolsRail.tsx:121-137](../../src/canvas/ToolsRail.tsx#L121)). It is an **in-flow** `aside.canvas-lib` flex sibling ([styles.css:2017-2021](../../src/styles.css#L2017)): "opening it shrinks the canvas beside it, exactly like the lines navigator does on the left" ([ToolsRail.tsx:109-111](../../src/canvas/ToolsRail.tsx#L109)).

**Gotchas.** `Esc` closes the open library panel before anything else (the cascade at [useShortcuts.ts:24-41](../../src/shortcuts/useShortcuts.ts#L24): library editor → canvas lib panel → docs lib panel). `addItemToCanvas` calls `store.snapshot()` and then `mutate(..., { snapshot: false })` — one explicit snapshot, same net effect as a default `mutate`.

### 5.15 `src/canvas/GalleryDock.tsx` — DEAD (a right-docked image picker)

**Purpose (intended).** "The Gallery inspector — the canvas's image dock, docked on the RIGHT… every distinct image on this canvas… followed by the Gallery's images. Right-click a tile to set it as the start/end frame or add it as an ingredient… Double-click drops the image onto the canvas" ([GalleryDock.tsx:1-11](../../src/canvas/GalleryDock.tsx#L1)).

| Export | What | Who uses |
| --- | --- | --- |
| `GalleryDock` | the component | **nobody** |

What it would do: read `galleryDockOpen`; when closed, a `button.gdock-tab` on the right edge opens it ([GalleryDock.tsx:140-146](../../src/canvas/GalleryDock.tsx#L140)); when open, an `aside.gdock` (absolute, right, 320 px, [styles.css:1908](../../src/styles.css#L1908)) lists "On this canvas" tiles from `canvasImages(nodes, edges)` (distinct by identity, with START-frame usage counts — [galleryStore.ts:237-262](../../src/gallery/galleryStore.ts#L237)) via a primitive selector ([GalleryDock.tsx:110-133](../../src/canvas/GalleryDock.tsx#L110)), then Gallery items (liked first, newest first). Tile right-click → `tileMenu` opens the context menu with START/END/ingredient/Add-to-canvas ([GalleryDock.tsx:33-52](../../src/canvas/GalleryDock.tsx#L33)); double-click → `addToCanvas(spec)` which probes the real image size if unknown (`probeImageDims`), sizes via `nodeSizeFor` (height 300), and appends an `asset` node at the window center ([GalleryDock.tsx:54-98](../../src/canvas/GalleryDock.tsx#L54)). Tile size slider via `useTileSize("gallerydock", 108)`.

**Gotchas.** `addToCanvas` makes its id with `` `asset_${Math.random().toString(36).slice(2, 9)}` `` ([GalleryDock.tsx:76](../../src/canvas/GalleryDock.tsx#L76)) instead of `newId("asset")` — inconsistent with every other creator. It calls `useGallery.getState().init()` on mount. Since it is not mounted, `galleryDockOpen` / `setGalleryDockOpen` in the store are only touched by this file and by the dead `LeftPanel` collapsed button.

### 5.16 `src/canvas/LinesNav.tsx` — the Lines & B-Rolls navigator

**Purpose.** A drag-resizable rail listing every script line (grouped H1/H2…/P1/P2…), every b-roll mark, and "Other" media not tied to a line ([LinesNav.tsx:1-8](../../src/canvas/LinesNav.tsx#L1)).

| Export | What | Who uses |
| --- | --- | --- |
| `LinesNav` | the component | BrollCanvasApp:73 (when `linesOpen`) |

Internal: `centerOn(nodeId)` ([LinesNav.tsx:21-29](../../src/canvas/LinesNav.tsx#L21)); `jumpToStamp(key, value, docName, projectId)` ([LinesNav.tsx:33-42](../../src/canvas/LinesNav.tsx#L33)). Trace in 4.10.

**State it reads.** `useProjects.activeId`; `useDocs` (the project's one document; `init()` on mount/project change); `useCanvas` twice with primitive selectors: (a) `statusJoined` — for every stamped generator, whether any of its results is `picked` (→ green "done" dot) or `liked` (→ heart) ([LinesNav.tsx:65-91](../../src/canvas/LinesNav.tsx#L65)); (b) `otherJoined` — assets, and results whose generator is unstamped ([LinesNav.tsx:94-112](../../src/canvas/LinesNav.tsx#L94)). Groups/brolls are `useMemo`s over the doc ([LinesNav.tsx:114-130](../../src/canvas/LinesNav.tsx#L114)).

**Width.** Local state seeded from `localStorage["bcv:linesnav:<projectId>"]`, default 264, clamped 200–520 while dragging, written back on every move ([LinesNav.tsx:57-61](../../src/canvas/LinesNav.tsx#L57), [LinesNav.tsx:144-146](../../src/canvas/LinesNav.tsx#L144)). This is the one panel that does **not** use `inspectorW`.

**Gotchas.** The header comment says "right-docked" ([LinesNav.tsx:2](../../src/canvas/LinesNav.tsx#L2)) but it is mounted on the **left** (between `LeftRail` and `canvas-stage`), its CSS has `border-right` and its resize handle sits on the right edge ([styles.css:1785-1790](../../src/styles.css#L1785)). The status map only counts *generators* stamped with `lineId`/`markId`; an asset stamped directly would not show a dot.

### 5.17 `src/canvas/clipboard.ts` — canvas copy/paste

| Export | What | Who uses |
| --- | --- | --- |
| `workflowClosure(_nodes, edges, seedIds)` | set of ids connected to the seeds through edges (first param unused) | `copySelection`; `tests/batchOps.test.ts:112-121` |
| `copySelection()` | snapshot selection + workflow into the module variable | useShortcuts:47 |
| `pasteGraph(which, at)` | paste one reading with fresh ids | `pasteAt` / its menu |
| `pasteAt(screen)` | Ctrl+V entry; asks when the readings differ | useShortcuts:52 |
| `hasClipboard()` | `clip !== null` | **no callers** (dead) |

Full trace in 4.7. The test proves the closure: seeds `["r1"]` with edges gen→r1, gen→r2, img→gen, a→b gives `{gen, img, r1, r2}` and not `a` ([tests/batchOps.test.ts:111-121](../../tests/batchOps.test.ts#L111)).

**Gotchas.** The clipboard is **in-memory per session** (module variable), not the OS clipboard, and not persisted. Pasted nodes keep `selected: true`; the previous selection is cleared. Only edges whose *both* ends were copied travel along ([clipboard.ts:46](../../src/canvas/clipboard.ts#L46)). Copy/paste only work while `view === "canvas"` and the focus is not in an input ([useShortcuts.ts:21,44](../../src/shortcuts/useShortcuts.ts#L21)).

### 5.18 `src/canvas/openMediaEditor.ts` — ONE editor everywhere

| Export | What | Who uses |
| --- | --- | --- |
| `openMediaEditor(node)` | librarify-if-needed, then open the Library editor | FlowCanvas:351 (dynamic import) |

Trace in 4.9. Internal `hashIdentity(str)` makes a 16-hex pseudo-hash so the library's dedupe-by-hash treats the same blob/path as the same item ([openMediaEditor.ts:17-26](../../src/canvas/openMediaEditor.ts#L17)). The library item **points at the same `blobKey`/`posterKey`** the take already uses — "no duplication" ([openMediaEditor.ts:64-66](../../src/canvas/openMediaEditor.ts#L64)).

**Gotchas.** `size: 0` is passed for the entry ([openMediaEditor.ts:56](../../src/canvas/openMediaEditor.ts#L56)). That is harmless for identity: the library id is `br_` + the first 16 characters of `entry.hash` (`buildId`, [libraryCore.ts:38-39](../../src/library/libraryCore.ts#L38)), so a canvas-librarified item gets `br_c` + the first 15 hex digits of the pseudo-hash (the 16th digit is cut off) — `size` is only metadata and never enters the id. (Chapter 11 explains how files scanned from disk get their real content hash.) The `libraryItemId` stamp is written with `updateNodeData` (not undoable), so Undo never "un-librarifies" a node.

### 5.19 `src/panels/LeftPanel.tsx` — the frame dock (component dead, helpers live)

**Purpose (intended).** "The frame dock: every ready image on this canvas… Select video generators, hover a tile, hit S or E — the image becomes their start / end frame, with the image node DUPLICATED per generator…" ([LeftPanel.tsx:1-8](../../src/panels/LeftPanel.tsx#L1)).

| Export | What | Who uses |
| --- | --- | --- |
| `assignFrame(sourceId, "first"\|"last")` | clone an on-canvas image once per selected video generator and wire it into the slot | FlowCanvas:160 (node menu "Set start/end frame"), GalleryDock (dead), tests/batchOps.test.ts:88-97 |
| `FrameSpec` (interface) | `{ name; path?; blobKey?; posterKey?; width?; height? }` — an image that may not be on the canvas | ToolsRail, GalleryDock, spawnGens |
| `assignFrameFromSpec(spec, "first"\|"last"\|"ingredient")` | same, from a spec; `"ingredient"` = plain reference edge | ToolsRail:146-148, GalleryDock |
| `LeftPanel` | the component | **nobody** |

**`assignFrame` logic** ([LeftPanel.tsx:22-65](../../src/panels/LeftPanel.tsx#L22)): needs ≥1 selected `videoGen` (else toast "Select one or more video generators first"); one snapshot; for each generator: remove the previous slot edge (`slotEdgeOf(gen.id, slot)`, [genFeature.ts:115-117](../../src/gen/genFeature.ts#L115)) and, if its source was a `frameClone`, remove that clone and all its edges; then push a clone `{ id: newId("genimg"|"asset"), type: source.type, position: { x: gen.x - 216, y: gen.y + (first ? -4 : 156) }, width/height from source or 176×313, data: { ...source.data, selected:false, stacked:false, dimmed:false, genId: undefined, frameClone: true } }` and `refEdge(clone.id, gen.id, slot)`. Afterwards `refreshEdges()` on the next frame (React Flow v12 needs a nudge, see chapter 05) and a terminal log. The test checks that two generators get two clones and that re-assigning swaps instead of piling up ([tests/batchOps.test.ts:88-97](../../tests/batchOps.test.ts#L88)).

**`assignFrameFromSpec`** ([LeftPanel.tsx:166-220](../../src/panels/LeftPanel.tsx#L166)) is the same idea with a fresh `asset` node: y offset `-4` / `156` / `316` for first/last/ingredient, height 176 and width from the spec's aspect clamped 100–360, `frameClone: true`; for `"ingredient"` it does not remove anything and uses `refEdge(clone, gen)` with no slot.

**The dead component** reads `leftOpen`, lists ready images (primitive selector, liked first, searchable), shows `S`/`E` buttons per tile ([LeftPanel.tsx:67-84](../../src/panels/LeftPanel.tsx#L67)). Gotcha inside it: the collapsed edge tab is titled "Open the frame dock" but calls `setGalleryDockOpen(true)` ([LeftPanel.tsx:123](../../src/panels/LeftPanel.tsx#L123)) — it would open the (also dead) GalleryDock, not itself. README calls this file a "Left panel shell (library home, later phase)"; the code is a frame dock. Both are out of date.

### 5.20 `src/panels/RightPanel.tsx` — the inspector (DEAD)

**Purpose (intended).** "The canvas inspector — the Library editor's design, transplanted. One unified panel (no tabs)…" ([RightPanel.tsx:1-9](../../src/panels/RightPanel.tsx#L1)).

| Export | What | Who uses |
| --- | --- | --- |
| `RightPanel` | the component | **nobody** |

What it would do, because the student asked for it in depth:
- Reads `rightOpen`, `inspectorNodeId` ([RightPanel.tsx:158-160](../../src/panels/RightPanel.tsx#L158)); width under `inspectorW[projectId]` (per project) or auto from aspect (`targetH = min(62 % of window, 780)`, `autoW = empty ? 340 : clamp(530..840)`) ([RightPanel.tsx:163-167](../../src/panels/RightPanel.tsx#L163), [RightPanel.tsx:234-238](../../src/panels/RightPanel.tsx#L234)); drag handle ([RightPanel.tsx:245-263](../../src/panels/RightPanel.tsx#L245)).
- Collapsed: a `button.panel-edge-tab.right` that calls `toggleRight(true)` ([RightPanel.tsx:226-232](../../src/panels/RightPanel.tsx#L226)). Open: GSAP slide-in from x 32 ([RightPanel.tsx:192-198](../../src/panels/RightPanel.tsx#L192)).
- Media on top in `.edit-stage` (muted looping video with mute button, or image) ([RightPanel.tsx:288-318](../../src/panels/RightPanel.tsx#L288)); **Space** toggles play and a double-Space within 350 ms restarts, captured before the canvas's Space-to-pan ([RightPanel.tsx:202-224](../../src/panels/RightPanel.tsx#L202)).
- Name input committed on blur ([RightPanel.tsx:269-276](../../src/panels/RightPanel.tsx#L269)), **Download** ([RightPanel.tsx:321](../../src/panels/RightPanel.tsx#L321)), **Show on canvas** (`setCenter` on the node with zoom ≥ 0.9, 350 ms, [RightPanel.tsx:324-337](../../src/panels/RightPanel.tsx#L324)), **Global** (publish image to the Gallery, [RightPanel.tsx:338-363](../../src/panels/RightPanel.tsx#L338)), **Pick / Like** for results ([RightPanel.tsx:364-381](../../src/panels/RightPanel.tsx#L364)), Category + Tags chips ([RightPanel.tsx:384-398](../../src/panels/RightPanel.tsx#L384)), facts (Type/Model/Prompt/Size/Path with copy, [RightPanel.tsx:400-434](../../src/panels/RightPanel.tsx#L400)), attached notes ([RightPanel.tsx:436-447](../../src/panels/RightPanel.tsx#L436)).
- **Save to disk** (`downloadNode`, [RightPanel.tsx:72-107](../../src/panels/RightPanel.tsx#L72)): builds `name.ext` (jpg for genImage, webm for genVideo, else the path's extension), strips illegal filename chars; on desktop `save()` from `@tauri-apps/plugin-dialog` then either `writeFile(dest, bytes)` with the blob from `getStorage().getPoster(blobKey)` or `copyFile(path, dest)` from `@tauri-apps/plugin-fs`; in a browser it creates a temporary `<a download>` and clicks it, revoking the object URL after 8 s ([RightPanel.tsx:62-69](../../src/panels/RightPanel.tsx#L62)). Toasts "Saved" / "Couldn't save that file". This is one of the nine files that import `@tauri-apps` (chapter 03).
- `commitData` uses `mutate` **with** a snapshot ([RightPanel.tsx:55-60](../../src/panels/RightPanel.tsx#L55)), so name/category/tags edits would be undoable.

**Why I call it dead.** No file imports it. The only things still alive around it are remnants: `onPaneClick` in FlowCanvas still calls `setInspectorNode(null)` + `toggleRight(false)` ([FlowCanvas.tsx:497-500](../../src/canvas/FlowCanvas.tsx#L497)); the Esc shortcut still checks `rightOpen` ([keymap.ts:148](../../src/shortcuts/keymap.ts#L148)); FlowCanvas still adds `rf-right-open` / `rf-left-open` classes ([FlowCanvas.tsx:435](../../src/canvas/FlowCanvas.tsx#L435), CSS [styles.css:631-632](../../src/styles.css#L631)); and `openInspector`, `rightTab`, `setRightTab` in appStore have **no callers at all**. Nothing ever sets `inspectorNodeId` to a node, so even if you mounted the panel it would show "Click an image or video on the canvas to inspect it here." README's "Right panel (Preview / Metadata): single-click → Metadata, double-click → Preview" and CODE_TOUR's same claim describe two generations ago: the panel lost its tabs (the header says so), then lost its mount.

### 5.21 `src/preview/HoverPreview.tsx` — DEAD (the old floating hover card)

| Export | What | Who uses |
| --- | --- | --- |
| `HoverPreview` | floating card, 300 ms delay, one `<video>` | **nobody** |

Reads `hover` and `interacting`; debounces with `setTimeout(SHOW_DELAY_MS)` ([HoverPreview.tsx:24-31](../../src/preview/HoverPreview.tsx#L24)); `useDisplayable(node)` for the src; keeps the card on screen with `CARD_W = 300`, `CARD_MAX_H = 430` ([HoverPreview.tsx:37-39](../../src/preview/HoverPreview.tsx#L37)). See 4.12 for what replaced it. No CSS rules exist for `.hover-preview`.

### 5.22 `src/preview/PlayerModal.tsx` — DEAD, does not compile

| Export | What | Who uses |
| --- | --- | --- |
| `PlayerModal` | the player modal | **nobody** |

Reads `playerNodeId` and `openPlayer` ([PlayerModal.tsx:25-26](../../src/preview/PlayerModal.tsx#L25)) — **neither exists in `AppState`** (`tsc` TS2339). If they did: `spatialOrder(nodes)` sorts displayable nodes by row (`Math.round(y / 80)`) then x ([PlayerModal.tsx:16-22](../../src/preview/PlayerModal.tsx#L16)); `←`/`→` step through that order with wrap-around, `Esc` closes ([PlayerModal.tsx:34-48](../../src/preview/PlayerModal.tsx#L34)); a `<video controls autoPlay>` or `<img>` in `.player .stage`, name, dims, duration, "Copy path" ([PlayerModal.tsx:52-88](../../src/preview/PlayerModal.tsx#L52)). `.modal-backdrop` CSS exists (shared with the cheatsheet, [styles.css:221](../../src/styles.css#L221)) but `.player` has no rules. Its private `spatialOrder` duplicates the exported one in `displayable.ts`.

### 5.23 `src/preview/displayable.ts` — one shape for three kinds of media node

**Purpose.** "The right panel shows three species of node… This hook flattens all of them into one shape" ([displayable.ts:1-5](../../src/preview/displayable.ts#L1)).

| Export | What | Who uses |
| --- | --- | --- |
| `Displayable` (interface) | `{ kind; src; name; durationSec?; width?; height?; path? }` ([displayable.ts:12-21](../../src/preview/displayable.ts#L12)) | the panels |
| `useDisplayable(node)` | hook: `genImage`/`genVideo` (ready) → object URL of `blobKey` via `usePosterUrl`; `asset` (ready) → `peekPosterUrl(blobKey)` or `toMediaSrc(path, ephemeral)`; `path` only when not ephemeral ([displayable.ts:23-59](../../src/preview/displayable.ts#L23)) | NodeEditor, RightPanel, HoverPreview, PlayerModal — **all dead** |
| `isDisplayable(node)` | ready asset / genImage / genVideo ([displayable.ts:62-67](../../src/preview/displayable.ts#L62)) | **FlowCanvas:350 (live)**, RightPanel, PlayerModal |
| `spatialOrder(nodes)` | row-then-x sort ([displayable.ts:70-76](../../src/preview/displayable.ts#L70)) | **no callers** |

**Gotchas.** `useDisplayable` calls `usePosterUrl` twice unconditionally (hooks must run in the same order every render), so even for an asset node it "asks" for two undefined keys — harmless. For an asset with a `blobKey` it uses the *synchronous* `peekPosterUrl`, which returns `null` until something else has loaded that key (posterUrls cache, chapter 08).

### 5.24 `src/media/Fullscreen.tsx` — the fullscreen viewer

| Export | What | Who uses |
| --- | --- | --- |
| `FullscreenOverlay` | the overlay bound to `appStore.fullscreen` | BrollCanvasApp:91 |

Full trace in 4.11. Effect resets zoom/pan whenever `fs` changes ([Fullscreen.tsx:18-21](../../src/media/Fullscreen.tsx#L18)). The video transport keys reuse the rebindable `editor.*` actions via `matchesKey` ([Fullscreen.tsx:32-58](../../src/media/Fullscreen.tsx#L32)), so the same keys work here as in the Library editor (chapter 11/15).

**Gotchas.** `Space` only closes **images**; for videos the browser's `controls` handle Space. The screenshot key silently does nothing unless the opener passed `libraryItemId` (today only the Library editor does). `z-index: 200` beats everything in this chapter's stack, including the context menu (90) and the boot overlay (100). It does **not** beat a few overlays owned by other chapters: the prompt picker `.prp-overlay` (300, chapter 13), the Documents tab's media previewer `.mp-overlay` (400) and frame gallery `.fg-overlay` (250, chapter 12), and the Library's screenshot thumbnail `.shot-proof` (300, chapter 11) — see the full list in section 8.

### 5.25 `src/media/SizeCtl.tsx` — the shared tile-size slider

| Export | What | Who uses |
| --- | --- | --- |
| `useTileSize(surface, def)` | `[width, setWidth]` persisted in `localStorage["bcv:tiles:<surface>"]` ([SizeCtl.tsx:5-15](../../src/media/SizeCtl.tsx#L5)) | LibraryView:712 (`"library"`, 150), GalleryView:30 (`"gallery"`, 180), GalleryDock:102 (`"gallerydock"`, 108 — dead) |
| `SizeCtl({ value, onChange })` | `<input type="range" min=72 max=320 step=4>` ([SizeCtl.tsx:17-23](../../src/media/SizeCtl.tsx#L17)) | same three |

The width feeds a CSS variable (`--tile-w`) so "tiles keep their own aspect-ratio, so nothing distorts" ([SizeCtl.tsx:1-2](../../src/media/SizeCtl.tsx#L1)).

### 5.26 The `appStore` fields this chapter lives on (owner: chapter 04)

| Field | Type / default | Written by | Read by |
| --- | --- | --- | --- |
| `view` | `"canvas"\|"library"\|"prompts"\|"docs"\|"settings"\|"gallery"`, `"canvas"` | TopBar | BrollCanvasApp, useShortcuts |
| `tool` | `"select"\|"hand"` | DockBar, keymap V/H | DockBar, FlowCanvas |
| `spaceHeld` | bool | useShortcuts | FlowCanvas |
| `interacting` | bool (also clears `hover`) | FlowCanvas | nodes, HoverPreview (dead) |
| `hover` | `{ nodeId, x, y } \| null` | AssetNode, GenVideoNode, `setView`, `setInteracting` | the same nodes (inline video) |
| `toasts` | `{ id, text }[]` | `toast()` from ~50 call sites (I counted 53 `toast(` calls in `src/`) | Toasts |
| `ctxMenu` | `{ x, y, items } \| null` | FlowCanvas, clipboard, LibraryView, TextEditor, GalleryDock | ContextMenu |
| `fullscreen` | `{ kind, src, name?, libraryItemId? } \| null` | cards, LibraryView, GalleryView, dead panels | FullscreenOverlay |
| `linesOpen` | bool, false | LeftRail | BrollCanvasApp |
| `libOpen` | `{ canvas:false, docs:true }` | ToolsRail, VideoGenNode, useShortcuts Esc | ToolsRail, CanvasLibPanel, DocsView |
| `renamingNode` | id \| null | useShortcuts F2, RenameBar | RenameBar |
| `inspectorW` | `Record<string, number>` hydrated from `localStorage["bcv:inspectorW"]` ([appStore.ts:140-146](../../src/state/appStore.ts#L140)), written back on every change ([appStore.ts:167-174](../../src/state/appStore.ts#L167)) | CanvasLibPanel (`"canvaslib"`), TerminalPanel (`"terminal"`), LibraryView (`"lib-editor"`), RightPanel (projectId), NodeEditor (`"node-editor:<p>"`) | same |
| `pendingFocus` | `{ key, value } \| null` | LinesNav, FlowCanvas (clears) | FlowCanvas |
| `queuePending` | number | `bumpQueue` (controller, gen features) | StatusBar, EmptyHint |
| `canvases`, `activeId` | `CanvasMeta[]`, id | controller | TabsBar, keymap |
| `promptAppend` | `{ ids } \| null` | FlowCanvas batch menu | FlowCanvas's `PromptAppendModal` |
| `galleryDockOpen` | bool | GalleryDock, LeftPanel (both dead) | GalleryDock (dead) |
| `inspectorNodeId`, `rightOpen`, `rightTab`, `leftOpen` | remnants | FlowCanvas pane click, keymap Esc, dead panels | FlowCanvas classes, dead panels |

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
| LeftPanel helpers → canvas | `slotEdgeOf` (genFeature), `refEdge` (edgeRules), `canvasStore.mutate/refreshEdges` | chapters 10, 05 |
| RightPanel/NodeEditor (dead) → Gallery, disk | `useGallery.publish`; `@tauri-apps/plugin-dialog save`, `plugin-fs writeFile/copyFile` | chapters 13, 03 |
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

**5. In-flow flex panels vs absolute overlays — two eras side by side.** The older panels (`side-panel`, `panel-edge-tab`, `gdock`, `rf-right-open` margins) float over the canvas with `position: absolute` and need CSS hacks to move React Flow's controls out from under them. The newer panels (LinesNav, CanvasLibPanel, TerminalPanel, ToolsRail) are **flex siblings** inside `canvas-wrap`: "a REAL flex column… part of the layout skeleton (nothing floats, nothing overlaps)" ([ToolsRail.tsx:82-83](../../src/canvas/ToolsRail.tsx#L82)) and "opening it shrinks the canvas beside it" ([ToolsRail.tsx:109-111](../../src/canvas/ToolsRail.tsx#L109)). My reading: the dead panels in this chapter are the absolute-era survivors; the live ones are the flex era. If you add a panel, make it a flex sibling.

**6. Primitive selectors against re-render storms.** `useCanvas((s) => s.nodes.filter(...))` would return a *new array* on every store change, and zustand compares with `===`, so the component would redraw on every keystroke in any prompt box. LinesNav, GalleryDock, LeftPanel, NodeEditor and RightPanel instead build one **string** joined with `"␞"` (and `""` inside rows) and `useMemo` the parse ([LinesNav.tsx:64-91](../../src/canvas/LinesNav.tsx#L64), [GalleryDock.tsx:109-133](../../src/canvas/GalleryDock.tsx#L109), [LeftPanel.tsx:90-103](../../src/panels/LeftPanel.tsx#L90)). Two equal strings are `===`, so nothing redraws unless the *meaning* changed. Trade-off: the encode/decode dance is ugly and easy to get wrong (it relies on names never containing those control characters). Chapter 05 mentions `useShallow` as the alternative.

**7. Capture-phase key listeners layer the overlays.** Fullscreen, RightPanel and NodeEditor register `keydown` with `capture = true` and call `stopImmediatePropagation()`, so they win over `useShortcuts` (a normal bubbling listener on `window`). Within `useShortcuts` there is then an explicit Esc cascade (library editor → lib panel canvas → lib panel docs → keymap: cheatsheet → inspector → clear selection). What it protects: pressing Esc closes the top-most thing only. What breaks if you add an overlay without a capture listener: Esc will clear the canvas selection *and* close your overlay at the same time.

**8. Remembered widths live in one map, badly named.** `inspectorW` started as "inspector width per project" and became the general "panel width" map: keys are `projectId` (RightPanel), `"node-editor:<projectId>"`, `"canvaslib"`, `"lib-editor"`, `"terminal"`. It is hydrated once from `localStorage["bcv:inspectorW"]` and written on every drag ([appStore.ts:140-174](../../src/state/appStore.ts#L140)). LinesNav does its own `bcv:linesnav:<projectId>` key, and SizeCtl its own `bcv:tiles:<surface>` keys. My reading: three mechanisms for one idea; if you add a resizable panel, use `inspectorW` with a clear key.

**9. Dynamic `import()` to avoid cycles and keep rarely-used code out of the hot path.** RenameBar → `libraryStore`, NodeEditor/RightPanel/FlowCanvas → `galleryStore`, FlowCanvas → `openMediaEditor`, Fullscreen → `LibraryView` + `libraryStore`. Each of these would otherwise pull a whole tab's store into the canvas bundle or risk an import cycle (chapter 14 lists every dynamic import).

**10. Dead code is the main risk in this area.** Six unmounted files and a handful of orphan store fields mean a newcomer can spend hours "improving the inspector" that nobody sees. How to check quickly: `grep -rn "from \"./canvas/X\"\|from \"../panels/X\"" src` — if the only hit is the file itself, it is dead. **Safe cleanup order (my suggestion, not in the code):** delete `NodeEditor.tsx`, `PlayerModal.tsx`, `HoverPreview.tsx`, `GalleryDock.tsx`, `RightPanel.tsx`; move `assignFrame`/`assignFrameFromSpec`/`FrameSpec` out of `LeftPanel.tsx` (into `src/gen/` next to `slotEdgeOf`) and delete the rest of it; drop `spatialOrder`/`useDisplayable` from `displayable.ts` if nothing else adopts them; then remove `inspectorNodeId`/`rightTab`/`rightOpen`/`leftOpen`/`galleryDockOpen`/`openInspector`/`setRightTab`/`toggleLeft`/`toggleRight`/`setGalleryDockOpen` from appStore, the two calls in `onPaneClick`, the Esc check in keymap, and the `rf-right-open`/`rf-left-open` classes. After that `npx tsc --noEmit` should be clean except for chapter 12's `SourceEditor.tsx`.

**How to extend.**
- *Add a dock button:* one `<button className="dock-btn">` in `DockBar.tsx` calling a store/controller function; for a draggable one reuse `startDockDrag` (it only knows `GenKind` — you would widen that type).
- *Add a rail tool with a panel:* a flag in `appStore` (like `linesOpen`), a button in `ToolsRail`/`LeftRail`, a new `aside` component mounted in `BrollCanvasApp` as a flex sibling of `canvas-stage`, its width in `inspectorW["<key>"]`, and (if it should close on Esc) a line in the `useShortcuts` cascade.
- *Add a right-click action on nodes:* push an item in `onNodeContextMenu` (FlowCanvas) — the menu draws it; put the real work in a feature module so it stays undoable/testable.
- *Add a keyboard shortcut for chrome:* an entry in `keymap.ts` (chapter 15).

---

## 8. Things that trip people up

1. **`npm run build` fails today** because `NodeEditor.tsx` and `PlayerModal.tsx` reference `appStore` fields that do not exist (`nodeEditor`/`setNodeEditor`, `playerNodeId`/`openPlayer`) — and `tsconfig` includes all of `src`. `npm run dev` / `npm run tauri dev` still work because Vite only bundles imported files. (`src/docs/SourceEditor.tsx` has the same kind of error — chapter 12.)
2. **README and CODE_TOUR describe panels that are gone:** "Right panel (Preview / Metadata)" with single-click/double-click tabs, "Left panel shell (library home)", "Hover a card ⇒ floating muted preview (HoverPreview.tsx)", "Double-click ⇒ player modal (PlayerModal.tsx)", TopBar "editable canvas name + zoom %", appStore "hover/player/cheatsheet". Trust the code: double-click → Library editor; hover → inline `<video>` in the card; rename → tabs strip / F2; zoom % → `ZoomBadge` in FlowCanvas.
3. **Stale comments inside live files:** [FlowCanvas.tsx:331-332](../../src/canvas/FlowCanvas.tsx#L331) ("One click = metadata panel; double click = preview panel"), [TopBar.tsx:1-4](../../src/canvas/TopBar.tsx#L1) (breadcrumb/zoom), [LinesNav.tsx:2](../../src/canvas/LinesNav.tsx#L2) ("right-docked" — it is on the left), [displayable.ts:1-5](../../src/preview/displayable.ts#L1) ("The right panel shows…"), [useShortcuts.ts:5](../../src/shortcuts/useShortcuts.ts#L5) ("The right panel's preview tab adds its own ←/→ listener" — no such panel is mounted), [keymap.ts:180](../../src/shortcuts/keymap.ts#L180) ("handled in useShortcuts" — Ctrl+1…9 is actually handled in `dispatchShortcut` in the same file), [appStore.ts:1-5](../../src/state/appStore.ts#L1) ("hover preview / player modal" — both overlays are dead; `hover` now drives the inline card video).
4. **`hover` still matters even though HoverPreview is dead** — the nodes themselves use it to decide which single card mounts a `<video>`. Do not delete the field.
5. **`canvas-wrap` is hidden, not unmounted, on other views.** Its listeners (OS drops, `pendingFocus`) stay alive; React Flow keeps its viewport. The other views *are* unmounted and lose local state (their stores keep data).
6. **Windows/WebView2:** internal drags must use pointer events (dockDrag header). Also, the dock button's `touch-action: none` is what stops touch/pen drags from scrolling.
7. **Click vs drag is a 5 px rule**, not a time rule. Press-hold-release without moving is a click.
8. **Drops only count inside `.react-flow`.** Dropping a dock ghost onto the lines navigator or library panel does nothing, silently.
9. **Esc order matters:** library editor → canvas lib panel → docs lib panel → (canvas only) cheatsheet → (dead) inspector → clear selection. Fullscreen/RenameBar/NodeEditor grab Esc first via capture/stopPropagation.
10. **Copy/paste is app-internal.** Ctrl+C does not put anything on the OS clipboard; pasting into another app gives nothing. Ctrl+C/V are *rebindable* (`canvas.copy`/`canvas.paste` in Settings) — so a user may have changed them.
11. **Paste can ask a question.** If the selection is part of a bigger connected workflow, Ctrl+V opens a two-item menu at the mouse; nothing is pasted until you pick.
12. **Not undoable:** F2 rename (`updateNodeData`), the `libraryItemId` stamp from double-click, Like (`updateNodeData`), tab rename (canvas name is not in the undo history). **Undoable:** dock add, paste, library-panel add, frame assignment, Rearrange, deletes via the context menu.
13. **Toasts cap at four** and vanish after 2.6 s; there is no "sticky" toast.
14. **`inspectorW` is misnamed** — it is the width map for several panels; keys differ per panel (see 5.26). The lines navigator uses its own localStorage key and the tile slider its own.
15. **`libOpen.docs` defaults to true**, `libOpen.canvas` to false — the docs tab opens with its library visible, the canvas does not.
16. **`LeftPanel`'s collapsed tab opens the wrong thing** (`setGalleryDockOpen(true)`), and `GalleryDock.addToCanvas` uses `Math.random()` ids instead of `newId` — both harmless only because both files are dead.
17. **Context menu is not clamped** to the window; near edges it can overflow.
18. **z-index stack** (from `styles.css`, this chapter's elements only): fs-overlay 200 > boot 100 > ctx-backdrop 90 > modal-backdrop / del-menu 80 > toasts / rename-bar 70 > dock-ghost 60 > side-panel / panel-edge-tab 30 > gdock 28 > canvas-actions 25 > dock 20 > statusbar 15 > zoom-badge 6 > panel-resize 5. Overlays owned by other chapters sit even higher: `.mp-overlay` 400 and `.fg-overlay` 250 (Documents, chapter 12), `.prp-overlay` 300 (prompt picker, chapter 13), `.shot-proof` 300 (Library, chapter 11), `.doc-mark-ask` 120 (chapter 12). So "fullscreen is on top" is only true within the canvas chrome.
19. **`view` allows `"gallery"`** but TopBar has no button for it and BrollCanvasApp never renders a Gallery view (chapter 13 covers what the Gallery store is for).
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

5. **Q:** Which files in this chapter are dead, and which two break the type check?
   **A:** Dead: `NodeEditor`, `RightPanel`, `LeftPanel` (component only), `HoverPreview`, `PlayerModal`, `GalleryDock`. Broken under `tsc`: `NodeEditor.tsx` and `PlayerModal.tsx` (fields missing from `AppState`).

6. **Q:** Ctrl+C then Ctrl+V — where does the data go and where do nodes land?
   **A:** Into a module-level variable in `clipboard.ts` (two readings: selection and connected workflow); paste lands at the last mouse position with fresh ids, `genId`/`batchId` remapped or dropped, one undo step.

7. **Q:** How does the Lines navigator jump to a node on another canvas?
   **A:** `jumpToStamp` finds the canvas named `"<doc> · UGC"` / `"<doc> · B-Rolls"`, sets `pendingFocus`, calls `switchToCanvas`; FlowCanvas's `[pendingFocus, canvasId]` effect then selects and `fitView`s the stamped node.

8. **Q:** Where is the only `<video>` that plays on hover today?
   **A:** Inside the hovered card itself (`AssetNode` for video assets, `GenVideoNode`), keyed by `appStore.hover` — not in `HoverPreview`.

9. **Q:** Why do LinesNav/LeftPanel selectors return a long string with odd characters?
   **A:** zustand compares selector results with `===`; a fresh array would re-render on every store change. A string with the same content is equal, so the component only redraws when the derived data actually changed.

10. **Q:** You add a new side panel. What are the four places to touch?
    **A:** A flag (and maybe a width key in `inspectorW`) in `appStore`; a toggle button in a rail; the panel component mounted in `BrollCanvasApp` as a flex sibling of `canvas-stage`; a line in the `useShortcuts` Esc cascade if Esc should close it.
