# Chapter 05 — The canvas: React Flow, the node types, the edge types, coordinates, zoom/LOD, and layout math

> **FP1-2 note (2026-09-05):** node double-click no longer opens the Library editor — it goes fullscreen (`media.fullscreen`), and the **Inspector** panel (`src/inspector/`, a new folder this chapter predates; `docs/handbook/inspector.md`) follows the selection with `MediaView` as the one preview box. `src/canvas/openMediaEditor.ts` now exports only `librarifyNode()` (the Send-to-Library body for images); `src/preview/displayable.ts` gates `media.fullscreen`. F2 / `canvas.renameNode` IS undoable since FP1-2 (it delegates to `node.rename`). Paths and line anchors below are as-built history.
>
> **FP1-3 note (2026-09-05):** the three media cards (`GenImageNode`, `GenVideoNode`, `AssetNode`) show their poster THROUGH the node's colour grade when it carries one (`node.data.adjust`, `SCHEMA_VERSION` 8): `useGradedPoster` (`src/media/grade/useGradedPoster.ts`) answers a graded JPEG from an in-memory LRU rendered by the one WebGL2 renderer, and the card falls back to the plain poster. The hover `<video>` stays the raw clip. See `docs/handbook/color-pipeline.md`.


> **Files covered:** `src/canvas/FlowCanvas.tsx`, `src/canvas/LodContext.tsx`, `src/canvas/mouseTracker.ts`, `src/canvas/rfInstance.ts`, `src/canvas/EmptyHint.tsx`, `src/canvas/nodes/AssetNode.tsx`, `src/canvas/nodes/GenImageNode.tsx`, `src/canvas/nodes/GenVideoNode.tsx`, `src/canvas/nodes/ImageGenNode.tsx`, `src/canvas/nodes/VideoGenNode.tsx`, `src/canvas/nodes/TextNode.tsx`, `src/canvas/nodes/noteBits.tsx`, `src/canvas/edges/FlowEdge.tsx`, `src/canvas/edgeRules.ts`, `src/canvas/stackInfo.ts`, `src/canvas/autoLayout.ts`, `src/media/gridPlace.ts`, `src/types.ts` (node/edge data types), `src/styles.css` (canvas/node/edge sections), `tests/autoLayout.test.ts`, `tests/gridPlace.test.ts`
> **Read this after:** chapters 01, 02 and 04   **Time to read:** ~70 min

---

## 1. What this part is for (plain words)

This part draws the big dark dotted surface you see when the app opens, and everything that sits on it: the cards (videos, images, generators, notes) and the lines between them. It does not decide *what* the cards contain — that lives in the store (chapter 04) and in the feature modules (chapters 07–10). It decides *how each card looks*, *which lines are allowed*, *how zoom/pan/select/drag feel*, and *where cards go when the app lays them out for you*. Think of it as the drawing board plus the stencils: the store is the list of what is on the board; this chapter is the board, the stencils, and the ruler.

---

## 2. Words you need to know first

- **React** — the library that turns JavaScript functions ("components") into screen elements and re-runs them when their inputs change.
- **component** — a JavaScript function that returns what to draw (JSX, the HTML-looking syntax inside `.tsx` files).
- **prop** — an input passed to a component, like a function argument. `<ReactFlow nodes={nodes} />` passes the prop `nodes`.
- **state** — data that, when it changes, makes React redraw. Local state lives inside one component (`useState`); shared state lives in a **store**.
- **hook** — a function whose name starts with `use…` that a component calls to get state or behavior (`useState`, `useEffect`, `useContext`, `useCanvas`).
- **`useEffect`** — a hook that runs a piece of code *after* React draws, and again when listed inputs change; it can return a cleanup function.
- **`useMemo`** — a hook that computes a value once and keeps the same object between redraws (important for React Flow, see 5.1).
- **`useRef`** — a hook that gives a little box (`ref.current`) whose content survives redraws without causing them.
- **memo** (`React.memo`) — wraps a component so React skips redrawing it when its props did not change.
- **context** — a React way to pass one value down to many components without threading it through every prop. A **provider** sets the value; `useContext` reads it.
- **zustand** — a tiny library that keeps app data in one JavaScript object (a **store**) and lets components **subscribe** (ask to be redrawn) to just the piece they need using a **selector** (a small function `(s) => s.nodes`).
- **store** — here: `canvasStore` (nodes, edges, viewport, undo history — chapter 04) and `useApp` (UI state: tool, hover, menus — chapter 04).
- **selector** — the function you give a store hook to pick one value. If the picked value is the same as last time (by `===`), the component is not redrawn.
- **`useShallow`** — a zustand helper: compare the *contents* of a returned array/object instead of its identity, so a selector that builds a fresh array each time does not cause endless redraws.
- **React Flow (`@xyflow/react` v12)** — a library that draws an infinite, pannable, zoomable surface with draggable boxes (**nodes**) and lines between them (**edges**). We give it arrays of nodes and edges plus callbacks; it handles dragging, selection, zoom, minimap; we register our own components per node type and edge type.
- **node** — one box on the canvas. A plain object `{ id, type, position: {x, y}, data, width?, height?, selected?, zIndex?, hidden?, measured? }`. `type` is the string that picks which component draws it.
- **edge** — one line between two nodes: `{ id, source, target, sourceHandle?, targetHandle?, type, data, hidden?, selected? }`.
- **handle** — the small dot on a node where an edge starts (**source** handle) or ends (**target** handle). A node can have several; each has an `id` (ours: `"out"`, `"in"`, `"ref"`, `"frameFirst"`, `"frameLast"`, `"note"`, `"note-out"`).
- **connection** — what React Flow hands us while/after the user drags a line from one handle to another: `{ source, sourceHandle, target, targetHandle }`.
- **viewport** — where the camera is: `{ x, y, zoom }`. `x`/`y` are how far the surface is shifted in screen pixels; `zoom` is the scale (1 = 100%).
- **flow coordinates vs screen coordinates** — a node's `position` is in *flow* (world) units that never change when you pan/zoom. A mouse event gives *screen* pixels. `rf.screenToFlowPosition({x, y})` converts screen → flow.
- **`fitView`** — React Flow's "move the camera so these nodes fill the screen".
- **`onlyRenderVisibleElements`** — a React Flow option that skips drawing off-screen nodes ("culling"). **This app does not pass it** (see section 8).
- **`snapToGrid`** — while dragging, positions round to a grid (here 16 × 16).
- **selection box** — the rectangle you draw with the left button in select mode to pick many nodes; **`SelectionMode.Partial`** means a node only needs to be partly inside.
- **`panOnDrag`** — which mouse buttons move the camera when dragged on empty space.
- **`zoomOnScroll`** — React Flow's option (on by default) that zooms the camera with the mouse wheel. This app does not pass it, so the default applies; that is why it is missing from the prop table in 5.1.
- **SVG** — the browser's built-in vector-drawing format (shapes described by numbers, not pixels). An SVG **path** is a string of drawing commands like "move to x,y; curve to …"; React Flow draws every edge as one.
- **portal** — a React trick that lets a component draw its HTML somewhere else on the page than where it sits in the component tree (used so edge labels can be normal HTML on top of the SVG layer).
- **capture phase** — the first pass of a browser event, which runs from `window` down to the clicked element *before* the normal ("bubbling") handlers run. A listener registered with `addEventListener(type, fn, true)` runs in this phase, so it sees the event before React Flow does.
- **hit-test** — working out which element on the page sits under a given point (for example with `element.closest(".react-flow__node")`).
- **decoder** — the part of the browser that turns compressed video bytes into frames. Every playing `<video>` uses one, and they are expensive, which is why the code allows only one at a time.
- **DRY** — "don't repeat yourself": keep one copy of a rule so two copies can never disagree.
- **O(n) / "O(nodes)"** — shorthand for "the work grows in step with the number of items": a loop over all nodes costs twice as much with twice the nodes.
- **`NodeChange` / `EdgeChange`** — small "something changed" messages React Flow sends us (`position`, `select`, `dimensions`, `remove`, …). **`applyNodeChanges`** is the helper that applies them to our array. This is the **controlled pattern**: React Flow never owns the arrays; *our store does*.
- **`ReactFlowProvider`** — a wrapper that creates React Flow's internal store so hooks like `useStore`, `useViewport`, `useStoreApi` work, even for components that sit *outside* the `<ReactFlow>` element.
- **`ReactFlowInstance`** — the object with camera methods (`fitView`, `setViewport`, `screenToFlowPosition`, `zoomIn`, `setCenter`, `getZoom`).
- **LOD (level of detail)** — drawing less when zoomed far out: cards become flat colored rectangles.
- **poster** — the small JPEG thumbnail of a video/image, stored in IndexedDB (the browser's built-in database) and shown via an **object URL** (a temporary `blob:` address for bytes in memory).
- **probe** — the background job that opens a dropped file, reads size/duration, and makes the poster (chapter 08).
- **hydrate** — fill in a placeholder card's missing data once the probe finishes (`canvasStore.hydrateAsset`).
- **snapshot** — a saved copy of `{nodes, edges}` pushed onto the undo stack before a change.
- **pile / stack** — several cards cascaded on top of each other with a "× N" badge; `stacked: true` in data.
- **batch** — the set of result cards one "Run" click produced; `batchId` in data.
- **curate / pick / like** — choosing results (`picked`) or hearting them (`liked`) so layout keeps them full-size.
- **bezier path** — a smooth S-curve; **straight path** — a line. React Flow's `getBezierPath` / `getStraightPath` return an SVG path string plus the mid-point.
- **`EdgeLabelRenderer`** — React Flow's portal that lets an edge draw normal HTML (buttons, badges) on top of the SVG line.
- **microtask / `queueMicrotask`** — "run this right after the current code finishes, before anything else".
- **`requestAnimationFrame`** — "run this right before the next screen paint".
- **WebView2** — the Chromium-based browser engine Tauri uses on Windows; it renders this whole UI (chapter 03).
- **pub/sub (publish/subscribe)** — a pattern where one side announces an event and any number of listeners react, without the announcer importing the listeners (`onEdgeCreated`).

---

## 3. The big picture

```text
 BrollCanvasApp.tsx  ──<ReactFlowProvider>──────────────────────────────────────────────┐
 │                                                                                      │
 │   FlowCanvas.tsx ─── <LodProvider> (one zoom subscriber → boolean context)           │
 │     │                                                                                │
 │     └── <ReactFlow nodes={..} edges={..} nodeTypes edgeTypes onNodesChange ...>      │
 │           │                                                                          │
 │           │   nodeTypes registry (6 strings → 6 components)                          │
 │           │     "asset"    → AssetNode.tsx      (data: AssetNodeData)                │
 │           │     "genImage" → GenImageNode.tsx   (data: GenImageData)                 │
 │           │     "genVideo" → GenVideoNode.tsx   (data: GenVideoData)                 │
 │           │     "imageGen" → ImageGenNode.tsx   (data: GenNodeData)                  │
 │           │     "videoGen" → VideoGenNode.tsx   (data: GenNodeData)                  │
 │           │     "text"     → TextNode.tsx       (data: TextNodeData)                 │
 │           │        each card uses: noteBits.tsx (NoteAnchor/NoteBadge),              │
 │           │                        stackInfo.ts (useStackInfo), LodContext           │
 │           │                                                                          │
 │           │   edgeTypes registry: "flow" → FlowEdge.tsx (data: FlowEdgeData)         │
 │           │                                                                          │
 │           ├── <Background dots> <MiniMap> <Controls> <ZoomBadge>                     │
 │           └── isValidConnection ← edgeRules.ts (the rulebook)                        │
 │                                                                                      │
 │     <PromptAppendModal/>  <EmptyHint/>                                               │
 └──────────────────────────────────────────────────────────────────────────────────────┘
            ▲ reads nodes/edges/viewport          │ onNodesChange / onEdgesChange / onConnect
            │                                     ▼
        canvasStore.ts (chapter 04)  ◄── edgeRules.buildEdgeForConnection
            ▲                                    ▲
            │ mutate / updateNodeData            │ refEdge / resultEdge
        gen/genFeature.ts (chapters 09–10) ──► autoLayout.ts (pure math: where cards go)
        state/controller.ts (chapter 04)  ──► gridPlace.ts (pure math: drop grid)

        rfInstance.ts  ── getRf()/setRf() ── lets non-component code call the camera
        mouseTracker.ts ── lastMouse ──────── where Ctrl+V pastes
```

Walk through it: `BrollCanvasApp` wraps the whole app in `ReactFlowProvider` ([BrollCanvasApp.tsx:66](../../src/BrollCanvasApp.tsx#L66)) and mounts `<FlowCanvas />` inside `.canvas-stage` ([BrollCanvasApp.tsx:74](../../src/BrollCanvasApp.tsx#L74)). `FlowCanvas` reads `nodes` and `edges` from `canvasStore`, hands them to `<ReactFlow>`, and passes back the store's `onNodesChange`/`onEdgesChange`/`onConnect` so React Flow can *ask* for changes instead of making them. React Flow looks at each node's `type` string, finds the matching component in `nodeTypes`, and draws it; every edge is drawn by `FlowEdge`. When the user drags a line between handles, React Flow asks `isValidConnection` (which asks `edgeRules.ts`), and on drop calls `onConnect`, where the store again asks `edgeRules.ts` to build the typed edge. Layout math (`autoLayout.ts`, `gridPlace.ts`) is pure — no store, no React — and is called by the feature modules and the store.

**Analogy.** React Flow is a magnetic whiteboard that ships with magnets, a camera on rails, and a marker. We do not let the whiteboard keep the list of what is on it; the list is in our filing cabinet (`canvasStore`). When someone moves a magnet, the whiteboard phones the cabinet ("node X moved to 120,40") and the cabinet updates its list; the whiteboard then redraws from the list. The stencils (node components) decide what each magnet looks like; the rulebook (`edgeRules.ts`) decides which magnets may be tied together; the ruler (`autoLayout.ts`) decides where the app itself puts magnets when it tidies up.

---

## 4. Step by step: what happens when… (the traces)

### 4.1 Life of a node drag (and what re-renders)

1. The user presses on a card with the **select** tool active. `nodesDraggable={!handActive}` ([FlowCanvas.tsx:469](../../src/canvas/FlowCanvas.tsx#L469)) is true, so React Flow starts a drag.
2. React Flow fires `onNodeDragStart` ([FlowCanvas.tsx:480](../../src/canvas/FlowCanvas.tsx#L480)): we call `canvasStore.getState().snapshot()` — **one undo step for the whole drag** — and `setInteracting(true)`. `setInteracting(true)` also clears `hover` ([appStore.ts:135](../../src/state/appStore.ts#L135)), so no hovered `<video>` stays mounted while dragging.
3. On every pointer move React Flow computes the new position (rounded to the 16 px grid because of `snapToGrid` / `snapGrid={[16,16]}` at [FlowCanvas.tsx:459](../../src/canvas/FlowCanvas.tsx#L459)) and calls `onNodesChange([{ type: "position", id, position, dragging: true }])`.
4. `canvasStore.onNodesChange` ([canvasStore.ts:138](../../src/state/canvasStore.ts#L138)) runs `applyNodeChanges(changes, s.nodes)`. This returns a **new array**, but only the moved node gets a **new object**; untouched nodes keep their old object identity. `rev` is bumped.
5. zustand notifies subscribers. `FlowCanvas` re-renders because its `nodes` selector ([FlowCanvas.tsx:223](../../src/canvas/FlowCanvas.tsx#L223)) sees a new array. It passes the new array into `<ReactFlow>`.
6. React Flow syncs the array into its internal store and re-renders *only the node wrappers whose record changed* — the dragged card. Each card component is wrapped in `memo` (e.g. [AssetNode.tsx:113](../../src/canvas/nodes/AssetNode.tsx#L113)), so a card whose `data`, `selected`, position etc. did not change is skipped.
7. Edges touching the moved node get new `sourceX/sourceY/targetX/targetY` props, so those `FlowEdge` instances re-render and recompute their path (5.16). Edges not touching it do not get new props.
8. Not free, though: **every** `useCanvas(selector)` in every mounted card runs its selector on every store change (that is how zustand works). `useStackInfo` ([stackInfo.ts:16](../../src/canvas/stackInfo.ts#L16)), the `refNames` selectors in the generator nodes, `NoteBadge`'s `collectNoteTexts`, and `FlowEdge`'s `neighborSelected` loop all scan the `nodes`/`edges` arrays. They return the same primitive/shallow-equal value, so **no redraw happens**, but the scanning is O(nodes) per subscriber per store change. (My reading: this is why these selectors return booleans, numbers, or joined strings — cheap to compare — rather than objects.)
9. `rev` changed → the controller's autosave (chapter 04) will write the canvas ~500 ms after the last change.
10. Pointer up: React Flow sends a final `position` change with `dragging: false`, then `onNodeDragStop` → `setInteracting(false)` ([FlowCanvas.tsx:484](../../src/canvas/FlowCanvas.tsx#L484)). Ctrl+Z now restores the pre-drag snapshot.

A multi-node drag (dragging one of several selected cards) is the same, but the snapshot comes from `onSelectionDragStart` ([FlowCanvas.tsx:485](../../src/canvas/FlowCanvas.tsx#L485)).

### 4.2 Life of a hand-drawn connection (image card → video generator, first-frame slot)

1. The user hovers an image card; `.media-out-handle` becomes visible ([styles.css:589](../../src/styles.css#L589)). They press on it and drag.
2. React Flow fires `onConnectStart` ([FlowCanvas.tsx:427](../../src/canvas/FlowCanvas.tsx#L427)). The source is not a text node, so `connectFrom.current` stays `null` and nothing else happens.
3. While dragging over handles, React Flow calls our `isValidConnection` prop ([FlowCanvas.tsx](../../src/canvas/FlowCanvas.tsx)), which calls `edgeRules.isValidConnection(conn, canvasStore.getState().nodes)` → the registry's `connectionVerdict` ([nodeTypes.ts](../../src/kernel/registry/nodeTypes.ts)): the asset's `out` port resolves to `image` (`data.kind`), `videoGen.frameFirst` is an `image` port with capacity 1, no predicate — valid. So the handle lights up.
4. The user releases on the `frameFirst` handle. React Flow calls `onConnect(conn)` — this is `canvasStore.onConnect` ([canvasStore.ts:142](../../src/state/canvasStore.ts#L142)).
5. The store calls `buildEdgeForConnection(conn, nodes)` ([edgeRules.ts](../../src/canvas/edgeRules.ts)): the verdict is taken once more, `slot` is `"first"` because the port is `frameFirst`, and the edge gets `data: { kind: "ref", slot: "first", deletable: true, tone: "normal" }`, `type: "flow"`.
6. The store refuses duplicates (`capacityConflicts(edge, edges, "videoGen").duplicate` — same source, target, kind and slot; [canvasStore.ts](../../src/state/canvasStore.ts)), takes a **snapshot**, appends the edge, bumps `rev`, and calls `notifyEdgeCreated(edge)` which runs listeners in a **microtask**.
7. The listener in `genFeature.ts` ([genFeature.ts](../../src/plugins/gen-kit/genFeature.ts)) sees `kind === "ref"` with a `slot`: it asks `capacityConflicts(...).evict` for the previous occupant of that capacity-1 port ("Frame slots hold exactly ONE image — a new connection replaces the old") and removes it with `{ snapshot: false }`, so the replacement is part of the same undo step as the new edge.
8. React re-renders: `FlowEdge` draws the new line with a "First frame" tag ([FlowEdge.tsx:91](../../src/canvas/edges/FlowEdge.tsx#L91)); `VideoGenNode`'s `firstFilled` selector ([VideoGenNode.tsx:77](../../src/canvas/nodes/VideoGenNode.tsx#L77)) flips true, so slot 1 turns orange (`.ref-handle.slot.filled`, [styles.css:568](../../src/styles.css#L568)) and the chip reads `1✓ 2· frames`.
9. Saved by autosave; undoable as one step.

### 4.3 Life of an OS file drop onto the canvas

1. `FlowCanvas` registered `listenForOsFileDrops` in a `useEffect` ([FlowCanvas.tsx:376](../../src/canvas/FlowCanvas.tsx#L376)). In Tauri mode that listener uses the webview's drag-drop event and divides the physical position by `devicePixelRatio` to get CSS pixels ([platform.ts:84](../../src/platform/platform.ts#L84)); in browser mode it is a normal HTML5 `drop` ([platform.ts:104](../../src/platform/platform.ts#L104)). Chapter 03 owns that file.
2. The callback gets `(files, client)`. It calls `getRf()` ([rfInstance.ts:13](../../src/canvas/rfInstance.ts#L13)); if the canvas is not mounted yet it bails. Otherwise `rf.screenToFlowPosition(client)` converts the drop point from screen to flow coordinates.
3. `ingestFiles(files, flowPos)` ([controller.ts:312](../../src/state/controller.ts#L312)) filters non-media, then `canvasStore.addAssetPlaceholders(kept, origin)` ([canvasStore.ts:239](../../src/state/canvasStore.ts#L239)) takes one snapshot and asks `gridPositions(files.length, origin)` ([gridPlace.ts:12](../../src/media/gridPlace.ts#L12)) where each card goes — a grid centered on the drop point. Each placeholder is `{ type: "asset", width: 170, height: 236, data: { status: "processing", kind: "video", origin: "uploaded", dup } }` ([canvasStore.ts:262](../../src/state/canvasStore.ts#L262)).
4. `AssetNode` renders the `processing` spinner card ([AssetNode.tsx:57](../../src/canvas/nodes/AssetNode.tsx#L57)) immediately.
5. The probe queue (chapter 08) runs later; `hydrateAsset` flips the card to `ready` with a poster key, `avgColor`, real size (landscape 272×189 or portrait 172×330 — [controller.ts:286](../../src/state/controller.ts#L286)). `usePosterUrl` ([posterUrls.ts:48](../../src/media/posterUrls.ts#L48)) turns the poster key into an object URL, and the `<img className="poster">` appears.

### 4.4 Life of a zoom-out past the LOD threshold

1. The user scrolls the wheel. React Flow changes its internal `transform` (`[x, y, zoom]`) and fires `onMoveStart` → `setInteracting(true)` ([FlowCanvas.tsx:475](../../src/canvas/FlowCanvas.tsx#L475)).
2. `LodProvider` ([LodContext.tsx:14](../../src/canvas/LodContext.tsx#L14)) is the **only** component that subscribes to the zoom: `useStore((s) => s.transform[2] < LOD_THRESHOLD)`. The selector returns a boolean, so it re-renders only when the boolean flips (zoom crosses `0.28`, [LodContext.tsx:10](../../src/canvas/LodContext.tsx#L10)).
3. When it flips to `true`, the context value changes, and every card that called `useContext(LodContext)` (`AssetNode`, `GenImageNode`, `GenVideoNode`) re-renders once and returns `<div className="asset-lod" style={{ background: avgColor }} />` ([AssetNode.tsx:34](../../src/canvas/nodes/AssetNode.tsx#L34)). No `<img>`, no `<video>`, no badges.
4. `ZoomBadge` ([FlowCanvas.tsx:217](../../src/canvas/FlowCanvas.tsx#L217)) uses `useViewport()` and re-renders on every zoom tick — but it is one tiny div.
5. On release `onMoveEnd` → `setInteracting(false)` and `canvasStore.setViewport(viewport)` ([FlowCanvas.tsx:476](../../src/canvas/FlowCanvas.tsx#L476)) so the camera position is saved with the canvas.

### 4.5 Life of a right-click on a node

1. React Flow fires `onNodeContextMenu(e, node)` ([FlowCanvas.tsx:312](../../src/canvas/FlowCanvas.tsx#L312)). We `preventDefault()` the browser menu.
2. Items are assembled in order: "Expand pile" if `data.stacked`; "Delete unselected" if it is a dimmed stacked result; "Send to Library" if it is a ready video ([FlowCanvas.tsx:323](../../src/canvas/FlowCanvas.tsx#L323)); then the **batch** section from `batchItems(...)` ([FlowCanvas.tsx:54](../../src/canvas/FlowCanvas.tsx#L54)) when any generator is in scope; then "→ Video gen · START frame" etc. for selected image assets via `spawnFrameGens`/`spawnIngredientGens` ([FlowCanvas.tsx:329](../../src/canvas/FlowCanvas.tsx#L329)); then "Delete"; then "Rearrange".
3. **Scope rule:** if there is a selection, scope = selection ∪ clicked node; otherwise just the clicked node ([FlowCanvas.tsx:335](../../src/canvas/FlowCanvas.tsx#L335)).
4. `useApp.getState().openCtxMenu({ x, y, items })` stores the menu; the `ContextMenu` component (chapter 06) draws it and runs `item.run()` on click.

### 4.6 Life of a click, a shift-click, and a double-click on a card

- **Plain click.** React Flow itself sends a `select` node change → the store marks `selected: true` (that is why `nodes.filter(n => n.selected)` works everywhere). Then `onNodeClick` ([FlowCanvas.tsx:289](../../src/canvas/FlowCanvas.tsx#L289)) runs: a `stacked` card expands its pile (`expandStackFor`), a `dimmed` result re-collapses its batch (`recollapseBatch`), otherwise nothing — "single click selects only" ([FlowCanvas.tsx:303](../../src/canvas/FlowCanvas.tsx#L303)). `FlowEdge` lights up every edge touching a selected node ([FlowEdge.tsx:25](../../src/canvas/edges/FlowEdge.tsx#L25)).
- **Shift-click.** A window-level `pointerdown` listener in the capture phase ([FlowCanvas.tsx:266](../../src/canvas/FlowCanvas.tsx#L266)) records the selection *before* React Flow reacts. In `onNodeClick` with `shiftKey`, we set `selected = !was` ([FlowCanvas.tsx:290](../../src/canvas/FlowCanvas.tsx#L290)) — a true toggle, whatever React Flow did with `multiSelectionKeyCode="Shift"`.
- **Double-click.** `onNodeDoubleClick` ([FlowCanvas.tsx:305](../../src/canvas/FlowCanvas.tsx#L305)): only if `isDisplayable(node)` ([displayable.ts:11](../../src/preview/displayable.ts#L11)) — a *ready* asset/genImage/genVideo — it lazily imports `openMediaEditor` ([openMediaEditor.ts:28](../../src/canvas/openMediaEditor.ts#L28)), which opens the **library editor** (chapter 11), not a side inspector.

### 4.7 Life of a text note being attached

1. The user drags from the yellow dot on a note (`Handle id="note-out"`, [TextNode.tsx:39](../../src/canvas/nodes/TextNode.tsx#L39)).
2. `onConnectStart` sees the source is a `text` node, stores its id in `connectFrom`, and adds class `noting` to `<body>` ([FlowCanvas.tsx:429](../../src/canvas/FlowCanvas.tsx#L429)). CSS `body.noting .note-anchor { opacity: 1; background: #f2c14e }` ([styles.css:1519](../../src/styles.css#L1519)) makes every node's top anchor glow yellow so the user sees where notes can land.
3. If they release exactly on an anchor, React Flow's normal path runs: `isValidConnection` says any non-text target is fine ([edgeRules.ts:40](../../src/canvas/edgeRules.ts#L40)); `onConnect` → `buildEdgeForConnection` returns a `kind: "note"` edge whose `targetHandle` is forced to `"note"` ([edgeRules.ts:68](../../src/canvas/edgeRules.ts#L68)).
4. If they release anywhere **on** a node but not on a handle, `onConnectEnd` ([FlowCanvas.tsx:432](../../src/canvas/FlowCanvas.tsx#L432)) is "forgiving": it finds the nearest `.react-flow__node` under the pointer, reads its `data-id`, checks that no such note edge exists, and calls `canvasStore.onConnect({ source, sourceHandle: "note-out", target, targetHandle: "note" })` itself.
5. `NoteBadge` on the target ([noteBits.tsx:17](../../src/canvas/nodes/noteBits.tsx#L17)) now finds note text via `collectNoteTexts` and shows the yellow sticky badge; hovering it shows the text; editing the note updates the badge live because the selector re-runs on every store change.

### 4.8 Life of "show me this node" after a canvas switch

Other tabs (Documents, Lines navigator — chapters 12/14) set `useApp.pendingFocus = { key, value }` and switch canvases. `FlowCanvas`'s effect ([FlowCanvas.tsx:242](../../src/canvas/FlowCanvas.tsx#L242)) runs whenever `pendingFocus` or the canvas `id` changes: it looks for a node whose `data[key] === value`; if none (wrong canvas still loaded) it waits; if found, it clears `pendingFocus`, selects only that node (no snapshot), and on the next animation frame calls `getRf()?.fitView({ nodes: [{ id }], duration: 420, maxZoom: 1, padding: 0.4 })`.

---

## 5. File by file

### 5.1 `src/canvas/FlowCanvas.tsx` — the wiring between React Flow and the stores

**(a) Purpose.** One component that mounts `<ReactFlow>`, feeds it our arrays and callbacks, registers node/edge components, and hosts the per-canvas helpers (context menus, prompt-append modal, zoom badge, empty hint). Header comment: [FlowCanvas.tsx:1](../../src/canvas/FlowCanvas.tsx#L1).

**(b) Exports and module-level helpers.**

| Name | Lines | What it does | Who calls it |
| --- | --- | --- | --- |
| `FlowCanvas` (export) | [233–524](../../src/canvas/FlowCanvas.tsx#L222) | The canvas component | `BrollCanvasApp.tsx:74` |
| `isValidConnection` (local) | [44–46](../../src/canvas/FlowCanvas.tsx#L41) | Adapts `edgeRules.isValidConnection` to React Flow's one-argument shape by reading nodes from the store | the `isValidConnection` prop |
| `minimapColor` (local) | [48–53](../../src/canvas/FlowCanvas.tsx#L45) | Minimap color per node: `avgColor` for media cards, violet `#a78bfa` for `imageGen`, teal `#2dd4bf` for everything else | `<MiniMap nodeColor>` |
| `batchItems` (local) | [57–177](../../src/canvas/FlowCanvas.tsx#L54) | Builds the "batch" context-menu items for a set of selected nodes: Set quantity ×1–4, Set duration (video), Set video model, Set image model, Set aspect ratio, Append to prompts…, Set start/end frame (video), Run all (the "Make available globally" item that used to publish to the Gallery was removed in Phase 0 — see chapter 17) | `onNodeContextMenu`, `onSelectionContextMenu` |
| `PromptAppendModal` (local) | [182–226](../../src/canvas/FlowCanvas.tsx#L175) | The "Append to N prompts" overlay; on Apply takes one snapshot and `updateNodeData` per generator using `appendedPrompt` | rendered at line 520 |
| `ZoomBadge` (local) | [228–231](../../src/canvas/FlowCanvas.tsx#L217) | Shows `Math.round(zoom*100)%` via `useViewport()` | rendered at line 517 |

**(c) Hooks and effects inside `FlowCanvas`, top to bottom.**

| Lines | What | Why |
| --- | --- | --- |
| [234–238](../../src/canvas/FlowCanvas.tsx#L223) | `nodes`, `edges`, `onNodesChange`, `onEdgesChange`, `onConnect` from `useCanvas` | the controlled pattern: store owns the arrays |
| [240–243](../../src/canvas/FlowCanvas.tsx#L228) | `tool`, `spaceHeld`, `setInteracting` from `useApp`; `handActive = tool === "hand" \|\| spaceHeld` (the `rightOpen`/`leftOpen` reads for the retired side panels were removed in Phase 0) | decides pan-vs-select |
| [232](../../src/canvas/FlowCanvas.tsx#L232) | `connectFrom` ref | remembers the text node a note-drag started from |
| [233](../../src/canvas/FlowCanvas.tsx#L233) | `rfStore = useStoreApi()` | direct access to React Flow's internal store (to set `nodesSelectionActive`) |
| [246–259](../../src/canvas/FlowCanvas.tsx#L234) | `selIdsJoined` (string of selected ids) + effect setting `rfStore.setState({ nodesSelectionActive: count > 1 })` | React Flow clears its dashed group box on node clicks; we re-assert it on every selection change (comment at 255) |
| [250–253](../../src/canvas/FlowCanvas.tsx#L238) | `measuredCount` + effect calling `refreshEdges()` | "RF v12 drops edges created in the same tick as their nodes and never retries" (comment 247–249) — remapping the edges array forces revalidation |
| [260–274](../../src/canvas/FlowCanvas.tsx#L248) | `pendingFocus` effect | see trace 4.8 |
| [277–284](../../src/canvas/FlowCanvas.tsx#L265) | `preSel` + capture-phase `pointerdown` listener | see trace 4.6 (shift-click toggle) |
| [286–297](../../src/canvas/FlowCanvas.tsx#L274) | `nodeTypes` and `edgeTypes` in `useMemo(..., [])` | **must be stable objects**: if React Flow received a new `nodeTypes` object every render it would treat every node as a new type and remount all cards |
| [301–316](../../src/canvas/FlowCanvas.tsx#L289) | `onNodeClick` | shift toggle; pile expand; dimmed re-pile |
| [317–320](../../src/canvas/FlowCanvas.tsx#L305) | `onNodeDoubleClick` | open the library editor for displayable nodes |
| [324–389](../../src/canvas/FlowCanvas.tsx#L312) | `onNodeContextMenu` | trace 4.5 |
| [392–398](../../src/canvas/FlowCanvas.tsx#L376) | OS drop listener effect | trace 4.3 |

**(d) Every prop passed to `<ReactFlow>`** ([FlowCanvas.tsx:386–507](../../src/canvas/FlowCanvas.tsx#L386)):

| Prop | Value | Meaning |
| --- | --- | --- |
| `className` | `tool-hand` when hand active | CSS hook: grab cursor ([styles.css:204](../../src/styles.css#L204)). (The `rf-right-open` / `rf-left-open` fragments that moved the minimap out from under the retired side panels were removed in Phase 0.) |
| `nodes`, `edges` | from store | the controlled arrays |
| `nodeTypes`, `edgeTypes` | memoized registries | which component draws which `type` |
| `defaultEdgeOptions` | `{ type: "flow" }` | any edge without `type` uses `FlowEdge` |
| `onNodesChange`, `onEdgesChange` | store functions | React Flow asks; store applies with `applyNodeChanges`/`applyEdgeChanges` |
| `onConnect` | store function | builds a typed edge via `edgeRules` |
| `onNodeClick`, `onNodeDoubleClick`, `onNodeContextMenu` | local handlers | 4.5 / 4.6 |
| `selectionMode` | `SelectionMode.Partial` | box-select picks nodes partly inside the box |
| `onSelectionContextMenu` | inline ([400](../../src/canvas/FlowCanvas.tsx#L400)) | right-click on the dashed group box: batch items + Delete N + Rearrange selection |
| `onEdgeContextMenu` | inline ([413](../../src/canvas/FlowCanvas.tsx#L413)) | "Delete connection" → `mutate` removing the edge (with snapshot) |
| `onConnectStart` / `onConnectEnd` | inline ([444–463](../../src/canvas/FlowCanvas.tsx#L427)) | the forgiving note-drop (4.7) |
| `disableKeyboardA11y` | set | turns off React Flow's own keyboard handling (arrow-key nudging, focus rings) — our keymap owns keys |
| `onPaneClick` | — | (removed in Phase 0 — it only cleared the retired inspector's `inspectorNodeId`/`rightOpen` state; clicking empty space now does nothing beyond React Flow's own deselect) |
| `onPaneContextMenu` | inline ([448](../../src/canvas/FlowCanvas.tsx#L448)) | right-click on empty space: "Add text note" at the converted flow position → `canvasStore.addTextNode(pos)` |
| `isValidConnection` | local wrapper | the rulebook |
| `snapToGrid`, `snapGrid={[16,16]}` | set | drags land on a 16 px grid |
| `onInit` | inline ([461](../../src/canvas/FlowCanvas.tsx#L461)) | `setRf(rf)` publishes the instance; `rf.setViewport(store.viewport)` restores the saved camera |
| `panOnDrag` | `true` when hand active, else `[1, 2]` | hand/Space: left button pans; select: only middle (1) and right (2) buttons pan (comment at 482–483) |
| `selectionOnDrag` | `!handActive` | left-drag on empty space draws the selection box in select mode |
| `nodesDraggable` | `!handActive` | cards cannot be dragged while the hand tool is on |
| `deleteKeyCode` | `null` | React Flow will **not** delete on Delete/Backspace; our keymap does it through `deleteSelected` (one clean undo step — comment at 487) |
| `multiSelectionKeyCode` | `"Shift"` | hold Shift to add to the selection |
| `minZoom` / `maxZoom` | `0.05` / `2.5` | camera limits (5 %–250 %) |
| `proOptions` | `{ hideAttribution: false }` | keeps the small "React Flow" attribution visible |
| `onMoveStart` / `onMoveEnd` | inline | interacting flag; save viewport on end |
| `onNodeDragStart` / `onNodeDragStop` | inline | snapshot once per drag; interacting flag |
| `onSelectionDragStart` / `onSelectionDragStop` | inline | same for group drags |

Children: `<Background variant={Dots} gap={22} size={1.2} color="#26262e" />` ([491](../../src/canvas/FlowCanvas.tsx#L491)); `<MiniMap position="bottom-right" pannable zoomable nodeColor={minimapColor} nodeStrokeColor="transparent" maskColor="rgba(10,10,14,0.75)" />` ([492](../../src/canvas/FlowCanvas.tsx#L492)); `<ZoomBadge />`; `<Controls position="bottom-right" showInteractive={false} />` ([501](../../src/canvas/FlowCanvas.tsx#L501)) — `showInteractive={false}` hides the lock button. CSS pushes the controls up 168 px so they sit above the minimap ([styles.css:218](../../src/styles.css#L218)).

After `</ReactFlow>` but still inside `<LodProvider>`: `<PromptAppendModal />` and `<EmptyHint />`.

**(e) Keyboard handling that lives here.** Almost none, on purpose: `disableKeyboardA11y` and `deleteKeyCode={null}` hand keys to `useShortcuts` ([useShortcuts.ts:24](../../src/shortcuts/useShortcuts.ts#L24), chapter 15). Space-to-pan is implemented there: keydown sets `setSpaceHeld(true)` and blurs a focused element ([useShortcuts.ts:93](../../src/shortcuts/useShortcuts.ts#L93)); keyup/window blur clears it. `FlowCanvas` only *reads* `spaceHeld`. The only key code inside `FlowCanvas` is the modal's Ctrl+Enter/Escape ([FlowCanvas.tsx:203](../../src/canvas/FlowCanvas.tsx#L203)).

**(f) Gotchas.**
- `nodeTypes`/`edgeTypes` must stay memoized (see above).
- `batchItems` always re-reads `canvasStore.getState()` inside `run` (`fresh()`), never the captured `selNodes`, so menu actions use current data even if the store changed since the menu opened.
- `onPaneContextMenu` converts the click with `getRf()?.screenToFlowPosition` and falls back to `{0,0}` if the instance is missing.

### 5.2 `src/canvas/LodContext.tsx` — one zoom subscriber, one boolean for all cards

**(a)** Header: [LodContext.tsx:1](../../src/canvas/LodContext.tsx#L1): "ONE component subscribes to the zoom level; nodes just read the boolean from context, so 2,000 cards don't each watch the viewport."

**(b) Exports.**

| Export | Line | Meaning | Callers |
| --- | --- | --- | --- |
| `LOD_THRESHOLD = 0.28` | [10](../../src/canvas/LodContext.tsx#L10) | below 28 % zoom → low detail | `LodProvider` only |
| `LodContext` | [12](../../src/canvas/LodContext.tsx#L12) | `createContext(false)` | `AssetNode`, `GenImageNode`, `GenVideoNode` |
| `LodProvider` | [14–17](../../src/canvas/LodContext.tsx#L14) | `useStore((s) => s.transform[2] < LOD_THRESHOLD)` → `<LodContext.Provider value={low}>` | `FlowCanvas` wraps everything in it |

**(c) Why it works outside `<ReactFlow>`.** `useStore` is React Flow's hook over its *internal* zustand store, whose `transform` is `[x, y, zoom]`. That store is created by `ReactFlowProvider` at the app root ([BrollCanvasApp.tsx:66](../../src/BrollCanvasApp.tsx#L66)), so `LodProvider` can read zoom even though it wraps `<ReactFlow>` from the outside.

**(d) Gotcha.** `ImageGenNode`, `VideoGenNode` and `TextNode` do **not** read the context — generators and notes stay fully drawn at any zoom. Only media cards go flat.

### 5.3 `src/canvas/rfInstance.ts` — the module-level camera handle

**(a)** "A module-level handle to the React Flow instance so non-component code (controller, keymap) can call fitView / setViewport / screenToFlowPosition" ([rfInstance.ts:1](../../src/canvas/rfInstance.ts#L1)).

**(b)** The module variable `instance` starts as `null` ([rfInstance.ts:8](../../src/canvas/rfInstance.ts#L8)). `setRf(rf)` ([rfInstance.ts:10](../../src/canvas/rfInstance.ts#L10)) — called once from `onInit`. `getRf()` ([rfInstance.ts:13](../../src/canvas/rfInstance.ts#L13)) — returns the instance or `null`. Callers (grep): `FlowCanvas` (drops, pane menu, pendingFocus), `clipboard.ts` (paste position), `DockBar.tsx`/`dockDrag.ts` (add gen node at screen point), `LinesNav.tsx`, `ToolsRail.tsx`, `genFeature.ts` (`setCenter` in `placeGenAfter`), `prompts/canvasOut.ts`, `keymap.ts` (fit/zoom shortcuts), `controller.ts` (restore viewport after loading a doc, [controller.ts:155](../../src/state/controller.ts#L155)). (Four more callers — `GalleryDock`, `NodeEditor`, `RightPanel`, `imageGenFeature` — were removed in Phase 0.)

**(c) Pattern.** This is a tiny **service locator**: code that is not a React component cannot call hooks, so the instance is parked in a module variable. Every caller uses `getRf()?.` because it is `null` until the canvas mounts.

### 5.4 `src/canvas/mouseTracker.ts` — where the mouse last was

`lastMouse = { x: 300, y: 300 }` ([mouseTracker.ts:2](../../src/canvas/mouseTracker.ts#L2)) is updated by a `pointermove` listener on `window` installed at import time ([mouseTracker.ts:3](../../src/canvas/mouseTracker.ts#L3)). The only reader is `useShortcuts.ts:52`: Ctrl+V pastes at `lastMouse` (then `clipboard.pasteAt` converts with `screenToFlowPosition`, [clipboard.ts:115](../../src/canvas/clipboard.ts#L115)). Gotcha: the listener starts the moment any module imports this file and is never removed — fine for an app, surprising in tests.

### 5.5 `src/canvas/EmptyHint.tsx` — the invitation on a blank canvas

`EmptyHint` ([EmptyHint.tsx:5](../../src/canvas/EmptyHint.tsx#L5)) reads `nodes.length === 0` from `canvasStore` and `queuePending` from `useApp`; it returns `null` unless the canvas is empty **and** nothing is being ingested ([EmptyHint.tsx:8](../../src/canvas/EmptyHint.tsx#L8)). Text: "Drop videos or images here / or add a node from the dock below · press ? for shortcuts". CSS `.empty-hint` is an absolute overlay with `pointer-events: none` ([styles.css:131](../../src/styles.css#L131)) so it never blocks drops. Only `FlowCanvas` renders it.

### 5.6 The `nodeTypes` registry — the one table to memorize

**Phase 6:** this table is no longer typed by hand in `FlowCanvas.tsx`. Each row is a **node-type manifest** (plain JSON, `NodeTypeManifestSchema`) in [src/canvas/nodeManifests.ts](../../src/canvas/nodeManifests.ts), registered with the kernel registry ([src/kernel/registry/nodeTypes.ts](../../src/kernel/registry/nodeTypes.ts)). `FlowCanvas` builds React Flow's `nodeTypes` from `listNodeTypes()` through a name → component map (`NODE_COMPONENTS`; the kernel never sees React), and `minimapColor` is `minimapColorFor(type, data)` (an unknown type is neutral grey). The handbook page [node-types.md](../handbook/node-types.md) explains every manifest field. The columns below still describe what each component renders:

| `type` string | Component | `data` type (types.ts) | Handles (id · kind · side · CSS class) | Reads LOD? | Can mount `<video>`? |
| --- | --- | --- | --- | --- | --- |
| `"asset"` | `AssetNode` | `AssetNodeData` [118](../../src/types.ts#L118) | `note` target top `.note-anchor`; `out` source right `.media-out-handle` | yes | **yes, only while hovered and `kind === "video"`** |
| `"genImage"` | `GenImageNode` | `GenImageData` [49](../../src/types.ts#L49) | `note`; `in` target left `.tiny-handle`; `out` source right `.media-out-handle` | yes | no |
| `"genVideo"` | `GenVideoNode` | `GenVideoData` [77](../../src/types.ts#L77) | `note`; `in` target left `.tiny-handle`; `out` source right `.media-out-handle` | yes | **yes, only while hovered** |
| `"imageGen"` | `ImageGenNode` | `GenNodeData` [29](../../src/types.ts#L29) | `note`; `ref` target left `.ref-handle` (click = upload); `out` source right `.out-handle` | no | no |
| `"videoGen"` | `VideoGenNode` | `GenNodeData` | `note`; `ref` target left `.ref-handle` (ghost unless Ingredients); `frameFirst` target left 58 % `.ref-handle.slot`; `frameLast` target left 82 %; `out` source right `.out-handle` | no | no |
| `"text"` | `TextNode` | `TextNodeData` [185](../../src/types.ts#L185) | `note-out` source right `.text-node-handle` (no anchor of its own) | no | no |

The `"in"` handles on result cards are target handles, but for any *media* source `edgeRules.isValidConnection` never returns true for a `genImage`/`genVideo` target ([edgeRules.ts:42–56](../../src/canvas/edgeRules.ts#L42) only has branches for `imageGen` and `videoGen` targets), so no human can draw a media line into them; only `resultEdge` (generator → result) uses them. The one exception is a **text note**: `isValidConnection` accepts a text source on *any* non-text target ([edgeRules.ts:40](../../src/canvas/edgeRules.ts#L40)), so React Flow will let you drop a note line on the `in` dot — but `buildEdgeForConnection` then forces `targetHandle: "note"` ([edgeRules.ts:68](../../src/canvas/edgeRules.ts#L68)), so the stored edge still docks at the top anchor, never at `in`.

### 5.7 `src/canvas/nodes/AssetNode.tsx` — a dropped video or image

**(a)** Header ([AssetNode.tsx:1–13](../../src/canvas/nodes/AssetNode.tsx#L1)): three states (processing / ready / error) and the **scale rules**: "a card only mounts a `<video>` while it is THE hovered card (muted, inline). Images never preview on hover… When zoomed far out (LOD), the card is just a colored rectangle."

**(b) Export.** `AssetNode = memo(AssetNodeInner)` ([113](../../src/canvas/nodes/AssetNode.tsx#L113)); only the registry uses it.

**(c) Logic.**
1. Hooks ([29–32](../../src/canvas/nodes/AssetNode.tsx#L29)): `lowDetail` from `LodContext`; `posterUrl = usePosterUrl(status === "ready" ? posterKey ?? blobKey : undefined)`; `stack = useStackInfo(id)`; `hovered = useApp((s) => s.hover?.nodeId === id)` (a boolean selector, so only this card redraws when hover changes to/from it).
2. LOD early return ([34–36](../../src/canvas/nodes/AssetNode.tsx#L34)) — flat `.asset-lod` with `avgColor`.
3. `onEnter` ([39–43](../../src/canvas/nodes/AssetNode.tsx#L39)): only a ready, non-stacked **video**, and only when not `interacting`, sets `hover = { nodeId }` (the `x`/`y` fields that positioned the retired floating preview were dropped in Phase 0). `onLeave` clears it if it is ours.
4. Wrapper `div` ([50–55](../../src/canvas/nodes/AssetNode.tsx#L50)) with classes `rf-selected` (when selected) and `asset-image`/`asset-video` — CSS colors the selection ring violet for images, teal for videos ([styles.css:1467](../../src/styles.css#L1467)). `NoteAnchor` first ([56](../../src/canvas/nodes/AssetNode.tsx#L56)).
5. `processing` → spinner card ([57–62](../../src/canvas/nodes/AssetNode.tsx#L57)); `error` → red `.broken` card with the reason in `title` ([64–69](../../src/canvas/nodes/AssetNode.tsx#L64)).
6. `ready` ([71–105](../../src/canvas/nodes/AssetNode.tsx#L71)): `.card-badges` column with `NoteBadge` and the ♥ `like-btn` (hidden for stacked cards; `onPointerDown stopPropagation` so clicking it does not start a drag; calls `toggleLike`). Then the media ([89–97](../../src/canvas/nodes/AssetNode.tsx#L89)): **hovered video → `<video className="poster" src={toMediaSrc(path, ephemeral)} muted autoPlay loop playsInline>`**; else poster `<img>` if we have an object URL; else for images with a path, the file itself; else the flat `avgColor` rect. Flags: `uploaded` (origin), `session` (ephemeral blob URL), `dup`; `.dur` duration badge for videos via `formatDuration` ([format.ts:2](../../src/utils/format.ts#L2)); `.name`; `.stack-count` when `stack?.isTop`.
7. `Handle type="source" id="out" className="media-out-handle"` ([108](../../src/canvas/nodes/AssetNode.tsx#L108)) — the orange dot that appears on hover ([styles.css:589](../../src/styles.css#L589)).

**(d) Gotchas.** `AssetNode` *does* mount a `<video>` while hovered — the README's line "asset cards never contain `<video>` elements" is stale (section 8). The header's "Single/double clicks are handled centrally in FlowCanvas (metadata / preview panel)" is also stale: single click no longer opens a panel and double click opens the library editor.

### 5.8 `src/canvas/nodes/GenImageNode.tsx` — a generated image result

**(a)** Header ([1–11](../../src/canvas/nodes/GenImageNode.tsx#L1)): states generating / ready / dimmed / stacked, click rules.

**(b)** `GenImageNode = memo(GenImageNodeInner)` ([117](../../src/canvas/nodes/GenImageNode.tsx#L117)).

**(c) Logic.** Hooks ([26–28](../../src/canvas/nodes/GenImageNode.tsx#L26)): LOD, `url = usePosterUrl(status === "ready" ? blobKey : undefined)` (generated images store the full image under `blobKey` in the posters store), `useStackInfo`. No hover. Wrapper `genimg-wrap` + `dimmed` ([38–41](../../src/canvas/nodes/GenImageNode.tsx#L38)); CSS greys dimmed cards ([styles.css:406](../../src/styles.css#L406)). Status branches: `queued` (clock, calm — [44](../../src/canvas/nodes/GenImageNode.tsx#L44)), `generating` (spinner + shimmer sweep from CSS `::after`, [styles.css:397](../../src/styles.css#L397)), `failed` (`.genfail` with the error, [56](../../src/canvas/nodes/GenImageNode.tsx#L56)), else ready ([62–113](../../src/canvas/nodes/GenImageNode.tsx#L62)): `<img className="poster">` or flat color; `generated` flag; name; when not stacked: ♥ `like-btn` (`toggleLike`), `fs-btn` (sets `useApp.fullscreen` with the object URL — the fullscreen overlay is chapter 06), and the `select-btn` check (`togglePick`, which re-curates the batch in `genFeature`); `.stack-count` for the top pile card. Handles: `in` (`.tiny-handle`, visible on hover only — [styles.css:381](../../src/styles.css#L381)) and `out` (`.media-out-handle`).

**(d) Gotcha.** The model name shown while generating comes from `modelById(d.model).name` ([48](../../src/canvas/nodes/GenImageNode.tsx#L48)) — `modelById` falls back to `MODELS[1]` for unknown ids ([models.ts:45](../../src/plugins/gen-kit/catalog.ts#L45)).

**(e) Phase 1.** The status branches no longer compare `d.status` inline: both result cards call the pure helper [`genStatusPresentation`](../../src/canvas/nodes/genStatus.ts) (`{ kind, label, className, isError, spin }`) and branch on `p.kind` — `queued`, `generating` and the new gray `cancelled` state share one block, `failed` is red, `ready` shows the media. The helper is unit-tested in `tests/genStatus.test.ts` because the cards themselves cannot render in vitest's Node environment.

### 5.9 `src/canvas/nodes/GenVideoNode.tsx` — a generated video result
n> **Phase 9 (bug fix, L7):** the fullscreen button now plays the real clip when ready (the poster opens as an IMAGE otherwise) — see chapter 08 §5.14 and chapter 17.

**(a)** Header ([1–6](../../src/canvas/nodes/GenVideoNode.tsx#L1)): "HOVERING plays the clip inline, muted, right inside the card — no floating preview. Only the hovered card ever mounts a `<video>`, so the one-decoder rule holds."

**(b)** `GenVideoNode = memo(GenVideoNodeInner)` ([128](../../src/canvas/nodes/GenVideoNode.tsx#L128)).

**(c) Logic.** Two URL hooks: `posterUrl` from `posterKey` and `clipUrl` from `blobKey` ([22–23](../../src/canvas/nodes/GenVideoNode.tsx#L22)) — the clip bytes (webm) and the poster are both in the posters store. `hovered` boolean selector ([25](../../src/canvas/nodes/GenVideoNode.tsx#L25)). `onEnter` requires `status === "ready"`, not stacked, not interacting ([31–35](../../src/canvas/nodes/GenVideoNode.tsx#L31)). Render ([74–80](../../src/canvas/nodes/GenVideoNode.tsx#L74)): **`hovered && clipUrl` → `<video className="poster" src={clipUrl} muted autoPlay loop playsInline>`**, else poster `<img>`, else flat color. Badges: `generated`, `.dur` (`durationSec`s), name, ♥, fullscreen (uses `d.src ?? posterUrl` — [103](../../src/canvas/nodes/GenVideoNode.tsx#L103)), select check, stack count. Handles `in`/`out` like the image card.

**(d) Gotcha.** CSS rule `.asset-card video.poster { position: absolute; inset: 0 }` ([styles.css:154](../../src/styles.css#L154)) exists because "a bare `<video>` renders at natural pixels (2160px wide!)" (the comment sits just above it, [styles.css:152–153](../../src/styles.css#L152)).

### 5.10 `src/canvas/nodes/ImageGenNode.tsx` — the image generator ("the machine")

**(a)** Header ([1–6](../../src/canvas/nodes/ImageGenNode.tsx#L1)): prompt box with `@`-references, reference input on the left, output on the right, Run, floating settings pill.

**(b)** `ImageGenNode = memo(ImageGenNodeInner)` ([222](../../src/canvas/nodes/ImageGenNode.tsx#L222)).

**(c) Logic, in order.**
1. Settings with defaults ([21–23](../../src/canvas/nodes/ImageGenNode.tsx#L21)): `model = modelById(d.model)`, `aspect ?? DEFAULT_ASPECT`, `batch ?? DEFAULT_BATCH`.
2. **Local prompt state** ([27–28](../../src/canvas/nodes/ImageGenNode.tsx#L27)): the textarea edits `useState` locally and commits to the store on blur (`commitPrompt`, [69](../../src/canvas/nodes/ImageGenNode.tsx#L69)); the effect `useEffect(() => setPrompt(d.prompt), [d.prompt])` reflects undo/redo. `canvasStore.commitPrompt` takes one snapshot per editing session and skips no-op commits ([canvasStore.ts:282](../../src/state/canvasStore.ts#L282)).
3. `focusPromptId` effect ([33–38](../../src/canvas/nodes/ImageGenNode.tsx#L33)): when `useApp.focusPromptId === id` (set by `genFeature.newGenFromImage`, which has no UI caller since the + button was removed in Phase 0 — Phase 2 exposes it as a command), focus the textarea and clear the flag.
4. `refNames` ([44–53](../../src/canvas/nodes/ImageGenNode.tsx#L44)): names of nodes connected by `kind === "ref"` edges, via `useShallow` — the comment explains the infinite-render trap without it.
5. Click-outside closes menus ([56–66](../../src/canvas/nodes/ImageGenNode.tsx#L56)).
6. Helpers: `patch` → `updateNodeData` (no snapshot) ([68](../../src/canvas/nodes/ImageGenNode.tsx#L68)); `onPromptChange` opens the `@` popup when the text ends with `@` ([71–75](../../src/canvas/nodes/ImageGenNode.tsx#L73)); `insertMention` replaces the trailing `@` with `@N ` and commits ([76–82](../../src/canvas/nodes/ImageGenNode.tsx#L78)); `deleteNode` removes the node and its edges via `mutate` (snapshotted) ([84–88](../../src/canvas/nodes/ImageGenNode.tsx#L84)); `copyPrompt` → clipboard + toast.
7. Render: `NoteAnchor`/`NoteBadge`; `.node-float-head` (icon, "Image", model name); `.gen2-card` with the `textarea.gen2-prompt nodrag nowheel` ([106–114](../../src/canvas/nodes/ImageGenNode.tsx#L104)); `.gen2-actions` with the refs chip (`N refs ▾/▸` toggling `expandRefs`/`collapseRefs` when ≥ 2 refs; "1 ref" info) and **Run** → `generateImages(id)` ([127](../../src/canvas/nodes/ImageGenNode.tsx#L127)); the `.mention-pop`.
8. `.gen-pill nodrag` ([148–177](../../src/canvas/nodes/ImageGenNode.tsx#L146)): batch `Nx` (cycles 1→4 via `cycleBatch`), model dropdown, aspect dropdown, separator, 📖 prompt library (`openPromptPicker({ genId, kind: "image" })`), copy, delete.
9. `<ModelPicker>` when `menu === "model"` ([179–187](../../src/canvas/nodes/ImageGenNode.tsx#L177)) — `ModelPicker.tsx` is a sibling file not in this chapter's list (it is a plain dropdown over `gen/models.ts`; chapter 09 covers models). Aspect `.mini-menu` ([188–203](../../src/canvas/nodes/ImageGenNode.tsx#L186)).
10. Handles: `ref` target with a click handler → `addRefUploads(id)` (file picker → uploads become reference cards) ([206–218](../../src/canvas/nodes/ImageGenNode.tsx#L204)); `out` source ([217](../../src/canvas/nodes/ImageGenNode.tsx#L217)).

**(d) Gotchas.** The classes `nodrag`, `nowheel`, `nopan` are React Flow conventions: elements with them do not start a node drag / do not zoom on wheel / do not pan. Forgetting `nodrag` on a textarea makes typing-selection drag the card. The node object is created with `width: 380` ([canvasStore.ts:217](../../src/state/canvasStore.ts#L217)) and `.gen2-card` is 380 px ([styles.css:257](../../src/styles.css#L257)) — they match for image generators.

### 5.11 `src/canvas/nodes/VideoGenNode.tsx` — the video generator

**(a)** Header ([1–9](../../src/canvas/nodes/VideoGenNode.tsx#L1)): like the image generator plus model picker (Veo 3.1 / Omni Flash), duration, Frames ⇄ Ingredients toggle, two frame slots.

**(b)** `VideoGenNode = memo(VideoGenNodeInner)` ([322](../../src/canvas/nodes/VideoGenNode.tsx#L322)).

**(c) What is different from the image generator.**
1. Settings ([33–37](../../src/canvas/nodes/VideoGenNode.tsx#L33)): `videoModelById(d.videoModel)`, `mode ?? DEFAULT_VIDEO_MODE` (`"frames"`), `durationSec ?? DEFAULT_DURATION` (= 8, [models.ts:111](../../src/plugins/gen-kit/catalog.ts#L111)), aspect, batch. Note `videoModelById` falls back to `VIDEO_MODELS[1]` = Omni Flash when the id is unknown or missing ([models.ts:113–115](../../src/plugins/gen-kit/catalog.ts#L113)), even though `DEFAULT_VIDEO_MODEL` is `"veo-3-1"` ([models.ts:109](../../src/plugins/gen-kit/catalog.ts#L109)) — the store's `addGenNode` writes `videoModel: "omni-flash"` explicitly ([canvasStore.ts:206](../../src/state/canvasStore.ts#L206)), so a dock-made node shows Omni Flash either way.
2. **`useUpdateNodeInternals`** ([47–48](../../src/canvas/nodes/VideoGenNode.tsx#L47)): handles move/appear when the mode changes, so we tell React Flow to re-measure handle positions (`updateNodeInternals(id)` on every `mode` change). Without this, edges would point at stale handle coordinates.
3. Derived selectors: `refNames` (useShallow), `ingredientCount` (ref edges without a slot), `firstFilled`, `lastFilled` ([59–82](../../src/canvas/nodes/VideoGenNode.tsx#L59)) — all primitives or shallow arrays.
4. `pickModel` clamps the duration to what the model allows ([111–115](../../src/canvas/nodes/VideoGenNode.tsx#L113), `clampDuration` at [models.ts:118](../../src/plugins/gen-kit/catalog.ts#L118)).
5. `refsHint` ([126](../../src/canvas/nodes/VideoGenNode.tsx#L126)) uses `videoRefsAllowed(model, mode)` ([models.ts:128](../../src/plugins/gen-kit/catalog.ts#L128)): videos are allowed as references only on Omni Flash + Ingredients.
6. Chips ([151–165](../../src/canvas/nodes/VideoGenNode.tsx#L149)): in Ingredients mode the refs chip; in Frames mode `1✓ 2· frames`.
7. Pill ([192–231](../../src/canvas/nodes/VideoGenNode.tsx#L190)): batch, model, duration, aspect, **mode toggle** (also opens the canvas library panel: `setLibOpen("canvas", true)`, [210](../../src/canvas/nodes/VideoGenNode.tsx#L210)), 📖, copy, delete. Menus: `ModelPicker` with `VIDEO_MODELS`, duration `.mini-menu` from `model.durations`, aspect menu.
8. **Handles — all mounted in both modes** ([267–319](../../src/canvas/nodes/VideoGenNode.tsx#L265)): the comment explains "the inactive mode's handles become invisible 'ghosts' so edges made in the other mode keep their anchor when the user toggles back & forth." `ref` is `isConnectable` only in Ingredients and clicks `addRefUploads`; `frameFirst` (`top: 58%`) and `frameLast` (`top: 82%`) are connectable only in Frames and click `setFrameUpload(id, "first"|"last")`; `.ghost` is `opacity: 0; pointer-events: none` ([styles.css:576](../../src/styles.css#L576)); `.filled` slots turn orange.

**(d) Gotchas.** `.react-flow__node-videoGen .gen2-card { width: 440px }` ([styles.css:1754](../../src/styles.css#L1754)) while the node object says `width: 380` ([canvasStore.ts:217](../../src/state/canvasStore.ts#L217)). React Flow v12 applies `node.width` as an inline style on the wrapper, so — my reading — the wrapper is 380 px and the card overflows it by 60 px; layout math using `measured.width` would see 380. I could not confirm whether that is intended.

### 5.12 `src/canvas/nodes/TextNode.tsx` — the sticky note

`TextNode` ([TextNode.tsx:12](../../src/canvas/nodes/TextNode.tsx#L12), **not** memoized, exported as a plain function) draws `.text-node` with a header ("Note") and a `textarea.text-node-body nodrag` whose every keystroke calls `canvasStore.updateNodeData(id, { text })` ([TextNode.tsx:35](../../src/canvas/nodes/TextNode.tsx#L35)) — **no snapshot per keystroke**, unlike generator prompts (so note typing is not undoable step-by-step; my reading: a deliberate trade-off for live badges). `autosize` ([15–20](../../src/canvas/nodes/TextNode.tsx#L15)) grows the textarea to its content on focus/change. One handle: `source` `id="note-out"` on the right ([39](../../src/canvas/nodes/TextNode.tsx#L39)). Created by `canvasStore.addTextNode` ([canvasStore.ts:223](../../src/state/canvasStore.ts#L223)) from the pane context menu; it arrives already selected and deselects everything else.

### 5.13 `src/canvas/nodes/noteBits.tsx` — the two halves of the note system

- `NoteAnchor` ([noteBits.tsx:11](../../src/canvas/nodes/noteBits.tsx#L11)) — `<Handle type="target" position={Top} id="note" className="note-anchor" />`. Invisible until the node is hovered, a connection is in progress, or `body.noting` ([styles.css:1514–1522](../../src/styles.css#L1514)). Every card type except `text` renders it first in its wrapper.
- `NoteBadge({ nodeId })` ([noteBits.tsx:17](../../src/canvas/nodes/noteBits.tsx#L17)) — selector returns `collectNoteTexts(nodes, edges, nodeId).join("␞")` — **a primitive string**, with the comment "a fresh array every snapshot would loop React". If empty → `null`; else a yellow badge with the sticky icon, an `<em>N</em>` count when > 1, and all texts in `title` (hover tooltip). `collectNoteTexts` ([batchOps.ts:42](../../src/plugins/gen-kit/batchOps.ts#L42)) walks `kind === "note"` edges into the node and reads the source text nodes' `text`.

### 5.14 `src/canvas/nodes/GenNode.tsx` — **removed in Phase 0**

*Removed in Phase 0 (unmounted leftover). See the Migration log in chapter 17 ([17-kernel-and-plugins.md](17-kernel-and-plugins.md)).*

### 5.15 `src/canvas/nodes/PlusButton.tsx` — **removed in Phase 0**

*Removed in Phase 0 (unmounted leftover). See the Migration log in chapter 17 ([17-kernel-and-plugins.md](17-kernel-and-plugins.md)).*

The doorway it used to open lives on: right-click an image card and pick "→ Video gen · START frame / END frame / ingredient" or "→ Image gen · ingredient" — those items call `spawnFrameGens`/`spawnIngredientGens` in `spawnGens.ts` ([FlowCanvas.tsx:329–371](../../src/canvas/FlowCanvas.tsx#L329), chapter 07). `newGenFromImage`/`newVideoFromMedia` are still exported by `genFeature.ts` but have no UI caller today; Phase 2 exposes them as a command.

### 5.16 `src/canvas/edges/FlowEdge.tsx` — the one edge component

**(a)** Header ([1–6](../../src/canvas/edges/FlowEdge.tsx#L1)): reads `FlowEdgeData` — `tone` (normal / accent / dim), `deletable` (mid-point ✕), `countLabel` (× N on a collapsed pile's one visible edge).

**(b)** Export `FlowEdge(props: EdgeProps)` ([19](../../src/canvas/edges/FlowEdge.tsx#L19)) — registered as `"flow"`; `defaultEdgeOptions` makes it the default.

**(c) How a custom edge draws.** React Flow gives an edge component the two handle positions (`sourceX/Y`, `targetX/Y`) and sides (`sourcePosition/targetPosition`); the component returns `<BaseEdge path=...>` (an SVG path) plus optional HTML via `EdgeLabelRenderer`.
1. `neighborSelected` ([24–29](../../src/canvas/edges/FlowEdge.tsx#L25)): a `useCanvas` selector returning `true` if either end node is selected — so clicking a node highlights all its connections.
2. **Floating geometry** ([33–75](../../src/canvas/edges/FlowEdge.tsx#L34)): instead of trusting handle coordinates, it reads both node rectangles straight from `canvasStore.getState()` (position + `measured` size, falling back to `width/height` or 220×90), computes the two centers, and clips the center-to-center line to each rectangle's border (`clip`, [48–61](../../src/canvas/edges/FlowEdge.tsx#L49)): it walks from one center toward the other and stops at the first border it crosses (`t` is "how far along the line", from 0 at the start to 1 at the other center; the smallest `t` that hits a side wins). Notes get `getStraightPath` ([65](../../src/canvas/edges/FlowEdge.tsx#L65)); everything else gets `getBezierPath` between the facing borders ([67–74](../../src/canvas/edges/FlowEdge.tsx#L68)), swapping sides when the target is left of the source. The comment says this is "immune to any handle-coordinate resolution failure (the arrows-vanishing bug)". If a node is missing, it falls back to the handle-based bezier ([77–84](../../src/canvas/edges/FlowEdge.tsx#L78)).
3. Style ([86–92](../../src/canvas/edges/FlowEdge.tsx#L87)): `lit = selected || neighborSelected`; notes are yellow `#f2c14e`, dashed `5 4`, width 1.4; otherwise stroke = lit ? (`dim` ? `#5a6580` : `#ff9a52`) : `TONE_STROKE[tone]` where `normal=#5b6784`, `accent=#e8762c`, `dim=#363b49` ([12–16](../../src/canvas/edges/FlowEdge.tsx#L13)); width 3 for accent else 2.4, +0.6 when lit; dim-and-unlit edges get opacity 0.8.
4. Labels via `EdgeLabelRenderer` at the path's mid-point `(labelX, labelY)`: `.edge-count` "× N" when `countLabel > 1` ([112–121](../../src/canvas/edges/FlowEdge.tsx#L109)); `.edge-tag` "First frame"/"Last frame" when `slot` ([122–131](../../src/canvas/edges/FlowEdge.tsx#L119)); the ✕ `button.edge-x nodrag nopan` ([132–146](../../src/canvas/edges/FlowEdge.tsx#L129)) when `showX = deletable && !countLabel && (!slotLabel || selected)` — on slot edges the ✕ appears only once the edge is selected, and it sits 19 px below the tag (`xOffsetY`). Clicking ✕ runs `removeEdge` → `mutate` filtering the edge out (snapshotted).

**(d) Gotchas.** `FlowEdge` is **not** memoized, and its `floating` block re-reads the store on every render; it only renders when React Flow re-renders it (props changed) or `neighborSelected` flips. The header says accent is "blue" and the README says "blue edges" — the actual accent color is orange `#e8762c`.

### 5.17 `src/canvas/edgeRules.ts` — the rulebook

**(a) Header.** "Both React Flow (validation) and the store (edge creation) read from here, so the rules live once." **Phase 6:** the rules are no longer *written* here — they are **data**. The six manifests declare every port (data type, capacity, predicate), and the kernel registry's [`connectionVerdict`](../../src/kernel/registry/nodeTypes.ts) decides. The exported signatures did not change; the characterization snapshot (`tests/edgeRules.characterization.test.ts`, every source × target × handle × videoGen model/mode cell) proves the answers did not either — except the 15 cells listed under H5 in chapter 17.

**(b) Exports.**

| Export | What | Callers |
| --- | --- | --- |
| `isValidConnection(conn, nodes)` | `connectionVerdict(...).valid` | `FlowCanvas` (React Flow prop), tests |
| `buildEdgeForConnection(conn, nodes)` | a valid verdict → the typed edge (`{ kind: "note" }` docked at `note`, or `{ kind: "ref", slot, deletable: true, tone: "normal" }`), else `null` | `canvasStore.onConnect` |
| `resultEdge(genId, resultNodeId)` | generator `out` → result `in`, `kind: "result"`, `deletable: false` (both ends are **system** ports) | `genFeature.ts` |
| `refEdge(sourceId, genId, slot?)` | system-made reference edge (`out` → `ref`/`frameFirst`/`frameLast`), `deletable: true` | `genFeature.ts` (uploads, `newGenFromImage`/`newVideoFromMedia`), `frameAssign.ts` |

The old local helpers `isImageSource`/`isVideoSource` are gone: the asset's `out` port declares `resolveType: { fromData: "kind" }`, so its data type is `image` or `video` per node; `genImage.out` is `image`, `genVideo.out` is `video`.

**(c) The legal-connections table** (what the manifests say — the registry computes it):

| Source (resolved out type) | Target port | Extra condition |
| --- | --- | --- |
| `text` (`annotation`) | any node with a `note` in-port (all five media/generator types) | always docks at `note`; never another `text`, itself, or a missing node |
| `image` (image asset, `genImage`) | `imageGen.ref` | — |
| `image` | `videoGen.frameFirst` / `frameLast` (capacity 1) | — |
| `image` | `videoGen.ref` (or a missing handle → `defaultInPort` = `ref`) | — |
| `video` (video asset, `genVideo`) | `videoGen.ref` | predicate `videoRefsAllowed(model, mode)` = Omni Flash **and** Ingredients (a generator without `videoModel`/`mode` in its data is judged by the `models.ts` constants) |
| anything else | — | `false`: self-loops, missing nodes, unknown types, `video` into an `image` port, any media into `genImage.in`/`genVideo.in` (system), and a generator as a *source* (`imageGen.out`/`videoGen.out` are system) |

**(d) `buildEdgeForConnection` logic.** One call to `connectionVerdict` (exported app-side as `verdictFor`, whose `reason` `canvas.connect` throws); `kind: "note"` edges take `targetHandle` from the verdict (always `note`), `kind: "ref"` edges keep the handle the user dropped on (`undefined` for a handle-less drop) and the verdict's `slot` — the port's own `slot` field in the manifest (`frameFirst → "first"`, `frameLast → "last"`), no handle name is hard-coded in the kernel. Every edge gets `id: newId("edge")` and `type: "flow"`. **H5:** a text source is validated like everything else now — before Phase 6 the text branch skipped validation and built a dangling note edge for text → text / self / missing.

**(e) Capacity lives in ONE place:** [`capacityConflicts(edge, edges, targetType)`](../../src/kernel/registry/nodeTypes.ts) → `{ duplicate, evict }`, both keyed on the resolved target port (`targetPortOf`: the edge's `slot` names a port, else `targetHandle`, else `defaultInPort`). The store refuses a `duplicate` (same source/target/kind/port, `canvasStore.onConnect`; `canvas.connect` answers "Already wired"); the `onEdgeCreated` listener in `genFeature.ts` applies `evict` (the previous occupant of a capacity-1 slot) **inside its microtask** so the store's one snapshot covers both; `setFrameUpload` and `assignFrame`/`assignFrameFromSpec` apply `evict` synchronously (the `frameClone` delete cascade stays in `frameAssign.ts`, which made the clone).

**(f) `FlowEdgeData.kind` values** ([types.ts](../../src/types.ts)): `ref` (feeds a generator), `result` (generator output), `note` (text attached), `link` ("misc") — `link` is only produced by `migrations.ts` as a default for legacy edges lacking data. Nothing in `src/canvas/` creates `link` edges today.

**(g) Mode-gating is not a rule.** Which `videoGen` handles glow in Frames vs Ingredients mode is a UI affordance in `VideoGenNode`; the registry accepts a `ref` in Frames mode and a frame slot in Ingredients mode (the characterization pins it; agents wire mode-agnostically).

### 5.18 `src/canvas/stackInfo.ts` — "am I in a pile, how big, am I on top?"

`useStackInfo(nodeId): StackInfo | null` ([stackInfo.ts:16](../../src/canvas/stackInfo.ts#L16)), `StackInfo = { count, isTop }` ([11–14](../../src/canvas/stackInfo.ts#L11)). It is a `useCanvas` selector wrapped in `useShallow` ("this selector returns a fresh object… shallow-compare its fields so unchanged piles don't loop the render", [17–18](../../src/canvas/stackInfo.ts#L17)). Logic: not `stacked` → `null`. For `genImage` results, siblings = other stacked `genImage` nodes with the same `batchId` ([25–32](../../src/canvas/stackInfo.ts#L25)). Otherwise (reference piles) find my `kind === "ref"` edge, then all stacked nodes that also ref the same target ([33–43](../../src/canvas/stackInfo.ts#L33)). Fewer than 2 siblings → `null`; else `isTop` = my `zIndex` equals the max `zIndex` ([45–46](../../src/canvas/stackInfo.ts#L45)). Callers: `AssetNode`, `GenImageNode`, `GenVideoNode` (the `× N` badge).

Gotcha: the `genImage` branch keys on `batchId`; a stacked `genVideo` result falls into the *else* branch and is only recognized as piled if it has a `ref` edge out — my reading: generated-video result piles therefore do not show a `stack-count` unless they also feed something. Also, every pile-making function sets every pile member's `zIndex: 0` and orders the *array* instead — `collapseRefs` ("cascade order = array order (later paints on top); zIndex stays 0", [genFeature.ts:415](../../src/plugins/gen-kit/genFeature.ts#L415)) and the batch curation code ("pile cascade via array order — zIndex must stay 0 or RF hides edges", [genFeature.ts:652](../../src/plugins/gen-kit/genFeature.ts#L652)). The reason is given at [genFeature.ts:443–445](../../src/plugins/gen-kit/genFeature.ts#L443): "node zIndex leaks onto connected edges in RF v12 and hides them". So with all zIndex equal (max of zeros is zero), `isTop` is true for **every** member of **any** pile — reference piles *and* batch piles. I could not confirm this is intended; the CSS positions the badge at the card's top-right corner, so the cascaded cards (14 px apart) overlap most of each other's badges and the topmost one is what you see.

### 5.19 `src/canvas/autoLayout.ts` — pure position math

**(a)** Header ([autoLayout.ts:1–4](../../src/canvas/autoLayout.ts#L1)): "No store access here — the feature module (gen/genFeature.ts) decides WHAT to lay out and calls these to compute WHERE. Pure = easy to unit test."

**(b) Exports.**

| Export | Line | Meaning |
| --- | --- | --- |
| `REF_GAP_X = 96` | [8](../../src/canvas/autoLayout.ts#L8) | gap between a reference column and its generator |
| `RESULT_GAP_X = 120` | [9](../../src/canvas/autoLayout.ts#L9) | gap between a generator and its results |
| `COLUMN_GAP_Y = 26` | [10](../../src/canvas/autoLayout.ts#L10) | vertical gap between cards in a column |
| `STACK_OFFSET = 14` | [11](../../src/canvas/autoLayout.ts#L11) | cascade offset of piles |
| `BATCH_GAP_X = 96` | [12](../../src/canvas/autoLayout.ts#L12) | gap between result batch columns |
| `Sized = { w, h }` | [14–17](../../src/canvas/autoLayout.ts#L14) | a card's size |
| `columnLayout(items, centerY, edge)` | [24–37](../../src/canvas/autoLayout.ts#L24) | vertical column centered on `centerY`; `{ rightEdgeX }` right-aligns (reference columns hugging the generator's left), `{ leftEdgeX }` left-aligns (result columns) |
| `stackLayout(count, anchor, offset = 14)` | [40–45](../../src/canvas/autoLayout.ts#L40) | cascade: card *i* at `anchor + i·offset` in both x and y |
| `batchColumnX(genRightX, batchIndex, columnW)` | [48–50](../../src/canvas/autoLayout.ts#L48) | `genRightX + RESULT_GAP_X + batchIndex·(columnW + BATCH_GAP_X)` |
| `keepPileColumn(keeps, pileTop, centerY, edge)` | [57–69](../../src/canvas/autoLayout.ts#L57) | a column of kept cards with the pile occupying **one real slot** at the end — "so kept cards and the pile can never overlap" |

**(c) Worked examples (matching the tests).**

*`columnLayout`* — two cards 100×100, `centerY = 500`, `{ leftEdgeX: 0 }`:
`total = 100 + 100 + 26·(2−1) = 226` ([29](../../src/canvas/autoLayout.ts#L29)); start `y = 500 − 113 = 387`; card 1 at `(0, 387)`; then `y += 100 + 26 = 513`; card 2 at `(0, 513)`. Top 387, bottom 613, middle 500 — centered. With `{ rightEdgeX: 300 }` and widths 100 and 200, x = `300 − w` → 200 and 100: right edges line up ([32](../../src/canvas/autoLayout.ts#L32)).

*`stackLayout(3, {10, 20}, 14)`* → `(10,20), (24,34), (38,48)`.

*`batchColumnX(1000, 0, 200)`* = `1000 + 120 = 1120`; `batchColumnX(1000, 1, 200)` = `1000 + 120 + 1·(200 + 96) = 1416`; the second batch column starts `296` to the right.

*`keepPileColumn`* — keeps `[100×200, 100×200]`, `pileTop = 100×200`, `centerY = 0`, `{ leftEdgeX: 50 }`: slots are 3 cards → `total = 600 + 52 = 652`, `y0 = −326`; keep 1 at y `−326`, keep 2 at `−100`, pile anchor at `126` = `−100 + 200 + 26`. The pile then cascades from `(50, 126)` using `stackLayout`. With `pileTop = null` the anchor is `null`.

**(d) Who calls what** (from grep): `genFeature.ts` uses `batchColumnX` + `columnLayout` for result columns ([genFeature.ts:180](../../src/plugins/gen-kit/genFeature.ts#L180)), `columnLayout` with `{ rightEdgeX: geo.left − REF_GAP_X }` for reference columns ([349](../../src/plugins/gen-kit/genFeature.ts#L349)), `keepPileColumn` + `stackLayout` for piles ([394–397](../../src/plugins/gen-kit/genFeature.ts#L394)), and `REF_GAP_X` to place a generator spawned in front of a media card by `placeGenAfter` ([740](../../src/plugins/gen-kit/genFeature.ts#L740)). The generator's geometry (`left`, `right`, `centerY`) comes from `genGeometry` ([genFeature.ts:95](../../src/plugins/gen-kit/genFeature.ts#L95)) with `GEN_W = 380`, `GEN_H = 240` fallbacks ([genFeature.ts:92–93](../../src/plugins/gen-kit/genFeature.ts#L92)). Card sizes per aspect come from `ASPECT_CARD` ([models.ts:52](../../src/plugins/gen-kit/catalog.ts#L52)), e.g. 9:16 → 176×313. Chapter 10 explains the layout *decisions*; this file is only the ruler.

### 5.20 `src/media/gridPlace.ts` — where 500 dropped files go

`GRID_COLS = 8`, `CELL_W = 296`, `CELL_H = 344` ([gridPlace.ts:8–10](../../src/media/gridPlace.ts#L8)) — "cells are sized for the larger card preset so hydrated landscape/portrait cards never overlap" (the largest hydrated card is 272×189 landscape / 172×330 portrait, [controller.ts:286](../../src/state/controller.ts#L286)). `gridPositions(count, origin)` ([12–25](../../src/media/gridPlace.ts#L12)): `cols = min(8, max(1, count))`, `rows = ceil(count / cols)`, `left = origin.x − (cols−1)·296/2`, `top = origin.y − (rows−1)·344/2` (centers the grid on the drop point), then row-major cells.

Worked: `gridPositions(30, {0,0})` → `cols = 8`, `rows = 4`, `left = −1036`, `top = −516`; item 0 at `(−1036, −516)`, item 1 at `(−740, −516)`, item 8 (second row) at `(−1036, −172)`. `gridPositions(1, {100, 50})` → exactly `(100, 50)`. Only caller: `canvasStore.addAssetPlaceholders` when no explicit positions are given ([canvasStore.ts:242](../../src/state/canvasStore.ts#L242)).

### 5.21 `src/types.ts` — the node and edge data shapes

Header: "read this file first — every other module speaks in these words" ([types.ts:1](../../src/types.ts#L1)). The canvas-relevant exports:

| Export | Line | Used by |
| --- | --- | --- |
| `SCHEMA_VERSION = 5` (2 when this chapter was written) | [11](../../src/types.ts#L11) | storage/migrations (chapter 04) |
| `Tool = "select" \| "hand"` | [11](../../src/types.ts#L11) | `useApp.tool` |
| `GenKind` | [14](../../src/types.ts#L14) | `addGenNode` |
| `ModelId`, `VideoModelId`, `VideoMode`, `Aspect`, `Batch` | [17–23](../../src/types.ts#L17) | generator nodes, models.ts |
| `AssetKind`, `AssetStatus` | [25–26](../../src/types.ts#L25) | `AssetNode` |
| `GenNodeData` | [29–43](../../src/types.ts#L29) | `imageGen`/`videoGen` data: `prompt`, `batch?`, `model?`, `aspect?`, `videoModel?`, `mode?`, `durationSec?`, `refsCollapsed?`, plus `[key: string]: unknown` because "React Flow requires node data to be an open record" |
| `GenStatus` | [46](../../src/types.ts#L46) | `queued \| generating \| ready \| failed` |
| `GenImageData` | [49–74](../../src/types.ts#L49) | `status`, `error?`, `genId`, `batchId`, `blobKey?`, `prompt`, `model`, `aspect`, size, `name`, `avgColor?`, curation `picked/dimmed/stacked/liked`, `tags/category` |
| `GenVideoData` | [77–100](../../src/types.ts#L77) | same idea with `posterKey?`, `videoModel`, `durationSec` |
| `FlowEdgeData` | [103–115](../../src/types.ts#L103) | `kind`, `slot?`, `deletable?`, `tone?`, `countLabel?` |
| `AssetNodeData` | [118–153](../../src/types.ts#L118) | `path` (absolute path in Tauri, `blob:` URL in browser), `blobKey?`, `name`, `kind`, `status`, `ephemeral?`, `dup?`, `origin?: "uploaded"`, `stacked?`, `liked?`, `tags/category`, `durationSec?`, size, `posterKey?`, `avgColor?`, `contentHash?` ("Reserved… Unused"), `error?` |
| `CanvasDoc`, `CanvasMeta`, `DroppedFile` | [156–181](../../src/types.ts#L156) | chapter 04 / 08 |
| `TextNodeData = { text }` | [185–188](../../src/types.ts#L185) | `TextNode` |

Note that React Flow's own `Node`/`Edge` types are imported from `@xyflow/react` ([types.ts:5](../../src/types.ts#L5)); our data types are what goes in `node.data`.

### 5.22 `src/styles.css` — the canvas, node and edge sections

| Lines | What it styles |
| --- | --- |
| [39](../../src/styles.css#L39), [1696–1697](../../src/styles.css#L1696) | `.canvas-wrap` (flex row) and `.canvas-stage` (the React Flow host) |
| [131–136](../../src/styles.css#L131) | `.empty-hint` overlay |
| — | `.gen-node` family (the retired `GenNode` shell) — removed in Phase 0; only the `.rf-selected .gen-node` half of the combined selector on line 142 remains |
| [142](../../src/styles.css#L142) | `.rf-selected .asset-card` accent ring (base), overridden per type at [1459–1468](../../src/styles.css#L1459) (image family violet `--image`, video family teal `--video`) |
| [147–178](../../src/styles.css#L147) | `.asset-card`, `.poster`, `video.poster`, `.name`, `.dur`, `.flag`, `.pending/.broken`, `.small-name`, `.asset-lod`, `.spin` |
| [200–244](../../src/styles.css#L200) | **React Flow overrides**: `.react-flow` bg, `.tool-hand` grab cursors, `.react-flow__handle` default 9 px accent dot, `.react-flow__edge-path` defaults, minimap, controls (+168 px bottom margin), `.react-flow__selection` (the marquee), `.react-flow__nodesselection-rect` (the dashed group box, grown 14 px / later 18 px and `pointer-events: none` at [1476–1489](../../src/styles.css#L1476) "so shift-click can toggle nodes underneath"), attribution |
| [249–299](../../src/styles.css#L249) | generator: `.node-float-head`, `.gen2-card` (380 px), `.gen2-prompt`, `.gen2-actions`, `.run-btn`, `.chip-btn/.chip-info`, `.gen-pill`, `.pill-btn` |
| [341–366](../../src/styles.css#L341) | `.mini-menu`, `.mention-pop` |
| [369–387](../../src/styles.css#L369) | handles: `.ref-handle` (26 px orange circle at `left:-13px; top:72%`), `.out-handle`, `.tiny-handle` (hidden until hover / `connectionindicator`) |
| [390–425](../../src/styles.css#L390) | `.genimg.generating` shimmer, `.dimmed`, `.select-btn`, `.stack-count` |
| [427–439](../../src/styles.css#L427), [598](../../src/styles.css#L598) | `.plus-wrap` / `.plus-menu` — a remnant of the `PlusButton` removed in Phase 0 (the `.plus-btn` rules were pruned; these two survived the sweep and style nothing) |
| [442–454](../../src/styles.css#L442) | `.edge-x`, `.edge-count` |
| [457–469](../../src/styles.css#L457) | `.ctx-menu` (chapter 06) |
| [472](../../src/styles.css#L472), [475](../../src/styles.css#L475) | `.flag.session` offset; `.react-flow__connection-path` (the line while dragging a connection) |
| [565–577](../../src/styles.css#L565) | `.ref-handle.slot` (22 px, blue-grey, `.filled` orange), `.slot-label`, `.ghost` (the `.rf-right-open/.rf-left-open` panel shifts that followed were removed in Phase 0) |
| [589–595](../../src/styles.css#L589) | `.media-out-handle` (hover-only orange output dot) |
| [601–607](../../src/styles.css#L601) | `.edge-tag` |
| [848–858](../../src/styles.css#L848), [1722–1731](../../src/styles.css#L1722) | `.like-btn`, `.select-btn` (second block restyles them as glass squares, green pick, pink like) |
| [1471–1489](../../src/styles.css#L1471) | selection marquee/group box final look |
| [1492–1531](../../src/styles.css#L1492) | `.text-node*`, `.note-anchor` (+ `body.noting`), `.note-badge` |
| [1714–1719](../../src/styles.css#L1714) | `.zoom-badge` (above the minimap) |
| [1750–1754](../../src/styles.css#L1750) | `.append-box`; videoGen `.gen2-card` 440 px |
| [1787–1792](../../src/styles.css#L1787) | `.fs-btn` |
| [1893–1899](../../src/styles.css#L1893) | `.card-badges` (one right-aligned badge column) |
| [1957–1974](../../src/styles.css#L1957) | `.queued`, `.genfail` and (Phase 1) `.gencancel` result states |

Classes React Flow itself adds that we rely on: `.react-flow__node`, `.react-flow__node-<type>` (e.g. `.react-flow__node-videoGen`), `.react-flow__handle`, `.connectionindicator` (a handle that could accept the current drag), `.react-flow__pane`, `.react-flow__panel.right/left`, `.react-flow__selection`, `.react-flow__nodesselection-rect`.

### 5.23 The tests

- [tests/autoLayout.test.ts](../../tests/autoLayout.test.ts): `columnLayout` centers on `centerY` and spaces by `COLUMN_GAP_Y` ([5–12](../../tests/autoLayout.test.ts#L5)), right-aligns with `rightEdgeX` ([14–19](../../tests/autoLayout.test.ts#L14)), left-aligns with `leftEdgeX` ([21–26](../../tests/autoLayout.test.ts#L21)); `stackLayout` cascades by the offset ([29–38](../../tests/autoLayout.test.ts#L29)); `batchColumnX` places later batches further right ([40–47](../../tests/autoLayout.test.ts#L40)); `keepPileColumn` gives the pile a real slot strictly below the last keep ([49–61](../../tests/autoLayout.test.ts#L49)).
- [tests/gridPlace.test.ts](../../tests/gridPlace.test.ts): one item lands on the drop point ([5–8](../../tests/gridPlace.test.ts#L5)); 30 items give 30 unique cells one `CELL_W`/`CELL_H` apart ([10–17](../../tests/gridPlace.test.ts#L10)); rows wrap at `GRID_COLS` ([19–22](../../tests/gridPlace.test.ts#L19)).
- [tests/videoGen.test.ts](../../tests/videoGen.test.ts) imports `isValidConnection` from `edgeRules.ts` ([videoGen.test.ts:8](../../tests/videoGen.test.ts#L8)) to check the video-reference rules (chapter 10 covers that file). No test imports `stackInfo.ts`, `FlowEdge.tsx` or `FlowCanvas.tsx` directly (they need a browser/DOM; the tests run in a plain `node` environment). `tests/genFeature.test.ts` exercises `FlowEdgeData` through `genFeature.ts`: `result` edges are non-deletable ([genFeature.test.ts:60](../../tests/genFeature.test.ts#L60)), picked edges are `accent` ([101](../../tests/genFeature.test.ts#L101)), collapsed piles carry `countLabel` ([107](../../tests/genFeature.test.ts#L107)). Run with `npm test` (vitest, chapter 15).

---

## 6. How this part talks to the rest of the app

| This part → other part | Via what | Owner chapter |
| --- | --- | --- |
| FlowCanvas → canvasStore | `useCanvas` selectors (`nodes`, `edges`, `id`, selected ids, measured count); `onNodesChange`/`onEdgesChange`/`onConnect`; `snapshot`, `mutate`, `updateNodeData`, `deleteSelected`, `refreshEdges`, `setViewport`, `addTextNode` | 04 |
| FlowCanvas / nodes → useApp | reads `tool`, `spaceHeld`, `pendingFocus`, `hover`, `focusPromptId`, `promptAppend`, `queuePending`, `interacting`; writes `setInteracting`, `setHover`, `openCtxMenu`, `setPromptAppend`, `setPendingFocus`, `setFocusPrompt` (clears `focusPromptId` once the textarea has focus), `setFullscreen`, `openPromptPicker`, `setLibOpen`, `toast` | 04 (store), 06 (the chrome that draws menus/toasts/fullscreen) |
| FlowCanvas → controller | `ingestFiles(files, flowPos)` on OS drops | 04 / 08 |
| FlowCanvas → platform | `listenForOsFileDrops` | 03 |
| nodes → media | `usePosterUrl` (object URLs), `toMediaSrc` | 08 |
| nodes / FlowCanvas → genFeature | `toggleLike`, `togglePick`, `expandStackFor`, `recollapseBatch`, `deleteUnpicked`, `rearrange`, `expandRefs`, `collapseRefs`, `addRefUploads`, `setFrameUpload`, `generateImages`, `generateVideos` | 09 / 10 |
| FlowCanvas → batchOps, spawnGens, frameAssign.assignFrame, canvasBridge.sendToLibrary | context-menu actions | 10, 07, 11 |
| FlowCanvas → openMediaEditor → library | double-click opens the library editor | 11 |
| edgeRules ← canvasStore | `buildEdgeForConnection` inside `onConnect` | 04 |
| edgeRules → genFeature / frameAssign | `refEdge`, `resultEdge` | 09 / 10 / 07 |
| canvasStore → listeners | `onEdgeCreated` pub/sub (microtask) → `genFeature.ts:789` | 04 / 10 |
| autoLayout ← genFeature | pure functions | 10 |
| gridPlace ← canvasStore | `gridPositions` | 04 |
| rfInstance → everyone | `getRf()` for `fitView`/`setCenter`/`screenToFlowPosition`/`zoom*` | 04, 06, 07, 15 |
| mouseTracker → useShortcuts | `lastMouse` for paste | 15 |
| LodContext → media cards | `useContext(LodContext)` | (this chapter) |

Events/listeners this part installs: `window pointerdown` (capture) for shift-click pre-selection ([FlowCanvas.tsx:270](../../src/canvas/FlowCanvas.tsx#L270)), `window pointermove` in `mouseTracker.ts`, the OS drop listener, and per-generator `window pointerdown` listeners while a menu is open ([ImageGenNode.tsx:64](../../src/canvas/nodes/ImageGenNode.tsx#L64), [VideoGenNode.tsx:92](../../src/canvas/nodes/VideoGenNode.tsx#L92)).

---

## 7. System design view

**Pattern 1 — Controlled component / store-owned graph.** React Flow is used in *controlled* mode: `nodes`/`edges` come from `canvasStore`, and React Flow can only *request* changes through `onNodesChange`/`onEdgesChange`/`onConnect` ([FlowCanvas.tsx:388–411](../../src/canvas/FlowCanvas.tsx#L388)). Evidence: the header comment "nodes/edges + change handlers come from canvasStore" ([FlowCanvas.tsx:3](../../src/canvas/FlowCanvas.tsx#L3)) and `applyNodeChanges` in the store ([canvasStore.ts:139](../../src/state/canvasStore.ts#L139)). Why: one source of truth makes undo (`snapshot`), autosave (`rev`), tab switching (`loadDoc`) and feature code (`mutate`) trivial — they all touch one array. Trade-off: every drag frame flows through zustand and re-renders `FlowCanvas`; the code pays that back with `memo` on every card and cheap primitive selectors. If you instead let React Flow keep its own state (uncontrolled `defaultNodes`), undo and persistence would have to read React Flow's internals.

**Pattern 2 — Registry (strategy by type string).** `nodeTypes`/`edgeTypes` map a string in the data to a component ([FlowCanvas.tsx:274–297](../../src/canvas/FlowCanvas.tsx#L274)). Adding a card kind never touches the drawing loop.

**Pattern 3 — Single rulebook (DRY validation).** `edgeRules.ts` is read by React Flow (drag-time validity) and by the store (creation) — "so the rules live once" ([edgeRules.ts:4](../../src/canvas/edgeRules.ts#L4)). If you put the rules in `FlowCanvas`, system-made edges (uploads, spawned generators, frame assignment) could silently violate them.

**Pattern 4 — Pub/sub to avoid import cycles.** `canvasStore.onEdgeCreated` lets `genFeature.ts` react to hand-drawn edges "without the store importing them (avoids an import cycle)" ([canvasStore.ts:31–31](../../src/state/canvasStore.ts#L31)). The notify is a microtask so the listener sees the edge already in the store.

**Pattern 5 — One subscriber fan-out via context (LOD).** `LodProvider` turns a continuously changing number (zoom) into a rarely changing boolean and fans it out by context ([LodContext.tsx:2–5](../../src/canvas/LodContext.tsx#L2)). Without it, 2,000 cards would each subscribe to the viewport and re-render on every wheel tick.

**Pattern 6 — Pure math modules.** `autoLayout.ts` and `gridPlace.ts` have no imports beyond a type ("Pure = easy to unit test", [autoLayout.ts:4](../../src/canvas/autoLayout.ts#L4)); the tests prove formulas without a DOM.

**Pattern 7 — Service locator for the camera.** `rfInstance.ts` parks the instance so non-components can drive the camera ([rfInstance.ts:1–4](../../src/canvas/rfInstance.ts#L1)). Trade-off: a hidden global, always `null`-checked.

**Pattern 8 — Local state + commit-on-blur for text.** Generator prompts edit local state and commit on blur through `canvasStore.commitPrompt` ([ImageGenNode.tsx:69](../../src/canvas/nodes/ImageGenNode.tsx#L69), [ImageGenNode.tsx:111](../../src/canvas/nodes/ImageGenNode.tsx#L111); the same idea in `VideoGenNode`), which takes one snapshot per editing session and skips no-op commits ([canvasStore.ts:282](../../src/state/canvasStore.ts#L282)) — so undo gets one clean history entry per editing session and typing stays fast. Notes do the opposite (store on every keystroke) because badges must update live.

**What the design protects.**
- *Undo correctness*: snapshots at drag start, on connect, on delete, on prompt commit; never on hydration or layout nudges (`{ snapshot: false }`).
- *Performance rules* (stated in comments): one `<video>` at a time (only the hovered card, and never while `interacting`); images never hover-preview; far zoom → flat rects; cards are `memo`; selectors return primitives/shallow values.
- *Edge integrity*: typed edges, one-per-slot, non-deletable result edges, `refreshEdges` after same-tick node+edge inserts.
- *Offline behavior*: posters come from IndexedDB via object URLs; file paths go through `toMediaSrc` (chapter 03) — nothing here talks to the network.

**How you would extend it — "to add a new node type you would touch":**
1. `src/types.ts` — add its `data` interface (with `[key: string]: unknown`).
2. `src/canvas/nodes/<NewNode>.tsx` — the component: wrap in `memo`, render `NoteAnchor`/`NoteBadge` if notes should attach, add `Handle`s with ids, add `nodrag`/`nowheel`/`nopan` on inputs, read `LodContext` if it is a media card.
3. `src/canvas/FlowCanvas.tsx` — register it in `nodeTypes` ([274](../../src/canvas/FlowCanvas.tsx#L274)); extend `minimapColor` ([45](../../src/canvas/FlowCanvas.tsx#L45)); add context-menu items if needed.
4. `src/canvas/edgeRules.ts` — say which connections into/out of it are legal and what `buildEdgeForConnection` should produce.
5. `src/state/canvasStore.ts` — an `add<New>Node` mutation (with `snapshot` and `cascadeFrom`), or reuse `mutate`.
6. `src/styles.css` — its classes, plus a `.react-flow__node-<type> .rf-selected …` selection color.
7. If it is displayable media: `src/preview/displayable.ts` (`isDisplayable`) so double-click opens the editor; `storage/migrations.ts` if old docs need a default.
8. A way to create it (dock button, context menu, or feature code — chapter 07).

To add a new **edge kind**: extend `FlowEdgeData.kind` in `types.ts`, produce it in `edgeRules.ts`, and style/label it in `FlowEdge.tsx`.

---

## 8. Things that trip people up

1. **`onlyRenderVisibleElements` is not used.** README line 56 ("off-screen nodes unmount (`onlyRenderVisibleElements`)") is stale — the prop is not passed in [FlowCanvas.tsx:386–507](../../src/canvas/FlowCanvas.tsx#L386). All nodes are mounted; LOD is the only zoom-out saving.
2. **Asset cards *do* mount `<video>` when hovered** ([AssetNode.tsx:89–90](../../src/canvas/nodes/AssetNode.tsx#L89)). README line 188 still opens with "asset cards never contain `<video>` elements" before stating the real rule ("only the hovered card mounts one"); README line 47 is the current rule. The old floating preview (`src/preview/HoverPreview.tsx`) was removed in Phase 0.
3. **The "inspector" path was removed in Phase 0.** `FlowCanvas` used to carry an `onPaneClick` that cleared `inspectorNodeId`/`rightOpen` and `rf-right-open`/`rf-left-open` class fragments, all for a `RightPanel`/`NodeEditor` inspector that no file mounted. Phase 0 deleted those components, the store fields (`inspectorNodeId`, `rightOpen`, `leftOpen`, `rightTab`, `galleryDockOpen` and their setters) and the remnants in `FlowCanvas`, `keymap.ts` and `styles.css`. Double-click opens the **library editor** (4.6); a single click only selects.
4. **Dead files were removed in Phase 0:** `GenNode.tsx` (5.14), `PlusButton.tsx` (5.15) and most of their CSS; `imageGenFeature.ts` (an older image-only feature module that only tests imported) and its test. Its `onEdgeCreated` listener and `"link"` edges therefore no longer exist anywhere.
5. **`platform.ts` is not "THE ONLY file that touches Tauri"** (its own header claims so): six long-standing files import `@tauri-apps/*` (`docsStore`, `canvasBridge`, `exporter`, `libraryFs`, `platform`, the prompts store) plus the platform-slice bridges the conversion added; `galleryMedia` and `RightPanel` were removed in Phase 0, `galleryStore` in the post-completion cleanup.
6. **Colors in comments vs. CSS.** Comments say "blue reference input" and "accent (picked results, blue)"; the CSS/constants are orange (`#ff8a3c` handles, `#e8762c` accent edges). Do not hunt for a blue.
7. **Same-tick node+edge inserts lose edges in React Flow v12** — hence `refreshEdges` on measured-count change ([FlowCanvas.tsx:235–253](../../src/canvas/FlowCanvas.tsx#L235)) and the `requestAnimationFrame(() => refreshEdges())` calls in `spawnGens.ts` ([42](../../src/canvas/spawnGens.ts#L42), [69](../../src/canvas/spawnGens.ts#L69)), `genFeature.insertBatch` ([genFeature.ts:173](../../src/plugins/gen-kit/genFeature.ts#L173)) and `frameAssign.assignFrame` ([frameAssign.ts:57](../../src/canvas/frameAssign.ts#L57)). If you add code that inserts a node and an edge to it in one `mutate`, copy that pattern.
8. **`nodeTypes` must be memoized**; `useMemo(..., [])` is not decoration.
9. **Windows / WebView2 realities.** OS drops arrive as *physical* pixels and are divided by `devicePixelRatio` ([platform.ts:84–86](../../src/platform/platform.ts#L84)); the Tauri drop handler swallows HTML5 drag events inside the app (README note 1), which is why dock-drag uses pointer events (`dockDrag.ts`, chapter 07) and why `onConnectEnd` does its own hit-test with `closest(".react-flow__node")`.
10. **`panOnDrag={[1, 2]}`** means right-drag pans in select mode; right-*click* (no move) still opens our menus because React Flow only treats it as a pan after movement.
11. **`deleteKeyCode={null}` + `disableKeyboardA11y`** — if Delete "does nothing", look at `useShortcuts.ts`/`keymap.ts`, not here.
12. **Shift-click relies on a capture-phase listener** ([FlowCanvas.tsx:270](../../src/canvas/FlowCanvas.tsx#L270)); anything that stops `pointerdown` propagation before `window` (capture runs first, so this is rare) would break the toggle.
13. **`stackInfo.isTop` with all-zero zIndex** — see 5.18; every member of a reference pile reports `isTop`.
14. **`spawnGens.ts` writes fields the node components do not read** (`model: "veo-3.1"` on a *video* generator — the component reads `videoModel`; `ingredients`, `frameFirst`/`frameLast` specs; and `model: "nano-banana"` on image generators, which is not a real `ModelId` — [spawnGens.ts:37](../../src/canvas/spawnGens.ts#L37), [67](../../src/canvas/spawnGens.ts#L67)). It also builds edges with its **own** local `refEdge` ([spawnGens.ts:18](../../src/canvas/spawnGens.ts#L18)) whose data is just `{ kind: "ref", slot }` — no `deletable: true`, no `tone` — so those edges show no ✕. I could not confirm this is intended; the video node falls back to `videoModelById(undefined)` (= Omni Flash) and the image node to `modelById("nano-banana")` (= Nano Banana 2).
15. **Stale Run titles and comments.** The Run buttons in `ImageGenNode` ([127](../../src/canvas/nodes/ImageGenNode.tsx#L127)) and `VideoGenNode` ([167](../../src/canvas/nodes/VideoGenNode.tsx#L167)) still carry the tooltip "Generate (placeholder renders for now)" — whether generation is real now is chapter 09's question. Likewise the comment above `onNodeClick` ("One click = metadata panel; double click = preview panel", [FlowCanvas.tsx:287](../../src/canvas/FlowCanvas.tsx#L287)) and the `GenImageNode` header ("double-click opens the player", [GenImageNode.tsx:10](../../src/canvas/nodes/GenImageNode.tsx#L10)) describe the old panels; today a single click only selects and a double-click opens the library editor.
16. **`handActive` also disables node dragging**, not just box selection — with the hand tool you cannot move cards.
17. **Minimap colors** come from `avgColor` written by the probe; before hydration cards are grey `#4a4a55` ([FlowCanvas.tsx:46](../../src/canvas/FlowCanvas.tsx#L46)).

---

## 9. Check yourself

1. **Who owns the `nodes` array — React Flow or the app?** The app (`canvasStore`). React Flow only sends `NodeChange`s; `onNodesChange` applies them with `applyNodeChanges` ([canvasStore.ts:138](../../src/state/canvasStore.ts#L138)).
2. **Why is `nodeTypes` wrapped in `useMemo`?** So the object identity is stable; a new object each render would make React Flow remount every node.
3. **What converts a mouse position to a canvas position, and where is it used?** `rf.screenToFlowPosition` — OS drops ([FlowCanvas.tsx:396](../../src/canvas/FlowCanvas.tsx#L396)), pane context menu, dock drops, paste.
4. **Which node types react to zoom, and how many components subscribe to the zoom?** `asset`, `genImage`, `genVideo` read `LodContext`; exactly one (`LodProvider`) subscribes (plus the `ZoomBadge`).
5. **List the handle ids on a `videoGen` node.** `note` (top target), `ref`, `frameFirst`, `frameLast` (left targets), `out` (right source).
6. **Can a user draw a line into a `genImage` card's `in` handle?** Not with media — `isValidConnection` has no `true` branch for media sources aimed at `genImage`/`genVideo` targets; only `resultEdge` uses `in`. A text note *is* accepted on any non-text node, but `buildEdgeForConnection` re-docks it at the `note` anchor, so even then nothing ends up on `in`.
7. **When does a video reference into a video generator become legal?** Only when the generator runs Omni Flash in Ingredients mode (`videoRefsAllowed`).
8. **Why does `NoteBadge` join texts with `"␞"` instead of returning an array?** A selector must return a stable/equal value; a fresh array each time would re-render forever.
9. **`columnLayout([{w:100,h:50},{w:200,h:50}], 0, { rightEdgeX: 300 })` — what are the x values?** 200 and 100 (right edges aligned at 300).
10. **How many undo steps does a 3-second drag create, and where is the snapshot taken?** One, at `onNodeDragStart` ([FlowCanvas.tsx:481](../../src/canvas/FlowCanvas.tsx#L481)).
11. **What happens when you zoom out below 28 %?** `LodProvider`'s boolean flips; media cards render `.asset-lod` rectangles in their `avgColor`; no `<img>`/`<video>` exists.
12. **Where are the frame-slot "one image per slot" rules enforced?** Duplicate refusal in `canvasStore.onConnect`, replacement in the `onEdgeCreated` listener in `genFeature.ts`, and in `setFrameUpload`/`assignFrame`.
