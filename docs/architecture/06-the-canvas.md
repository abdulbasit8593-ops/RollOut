# 6. The canvas: React Flow, the node shell, arrows, gestures and performance

## Purpose

**What the canvas is for.** The canvas is the thinking and generating brain of the app. The user drops videos and images on it, adds generators (a *generator* is a card that asks a provider such as Google Flow for new images or clips), wires media into generators with arrows, runs them, and watches the results appear as new cards next to the generator. While clips are still generating, the user makes quick on-the-spot edits right there: a *sequence card* (a small multi-track timeline living on the canvas) and the *strip* under the canvas (the selected clip's own timeline). Every serious cut happens in the Studio ([chapter 11](11-the-studio.md)); the canvas is where ideas are laid out and material is made. A working canvas holds hundreds of cards, most of them video.

**What we are trying to achieve.** The canvas must feel *smooth like water*: with 400 cards on it, a two-finger pan, a pinch zoom, a zoom out to see everything, a drag and a hover all run at the display's own refresh rate. On the reference laptop that is 165 frames a second, so each frame has about 6 ms (on a 60 Hz screen, 16.7 ms). Performance is the core requirement, and two more rules sit beside it. Everything the user can do is a *command* (one named action with a checked parameter schema), so an agent can do it too. And a plugin can add its own kind of card without the canvas learning its name.

**How we achieved it.** The canvas keeps *React Flow* (the `@xyflow/react` library) for everything it is good at — dragging, snapping, box selection, drawing arrows, connecting ports, touch input — and removes every source of per-frame work around it:

1. **One owner of the data.** `canvasStore` owns the nodes, edges and viewport; React Flow only *asks* for changes. A derived *graph index* answers "what is connected to this card" once per change, so a card never scans the whole graph.
2. **Stable props.** React Flow receives the same constant objects on every render, so a store write never re-renders what did not change.
3. **Culling.** React Flow mounts only the cards and arrows inside the view; the rest exist only as data.
4. **One way to draw a card.** One component, the *node shell*, draws every card from its *manifest* (a small JSON description of the type's ports, size and look). Almost every card shows a cheap, pure *still* body; only the few cards the user is working on show their interactive *live* body.
5. **Declared geometry.** Every card's size and port positions are *computed* from its manifest, never measured from the screen, so arrows draw on the first frame whether their cards are mounted or not.
6. **The smallest picture.** A card draws a 480 px thumbnail, its average colour when far away, and plays its clip only after the pointer has rested on it for 150 ms — revealed on its first decoded frame, so it never blanks.
7. **A level of detail.** Zoomed out below 25 %, cards become flat colour tiles and the arrows go away; the switch happens only when a gesture has ended.
8. **One GPU layer while moving.** While the view pans or zooms, the whole canvas becomes one picture the GPU moves and scales, within a fixed GPU memory budget; at rest it is drawn once, sharp.
9. **One gesture engine and one key router** own every wheel, pinch and key.

Measured on the release build at 400 cards, every pan, pinch zoom and zoom sweep runs at 164–165 fps, the densest zoomed-out views at 153–162 fps, a canvas opens in 130 ms, and a hover shows zero blank frames; the same scenes measure 7–24 fps on the reference build without these mechanisms (the table is under [How the design was chosen](#how-the-design-was-chosen)).

## Words you need

| Term | Meaning |
| --- | --- |
| React Flow | The library (`@xyflow/react`) that draws nodes and edges on a pannable, zoomable surface and reports pointer gestures back to us. |
| node / card | One box on the canvas. "Node" is React Flow's word (`{ id, type, position, data, width, height }`); "card" is what the user sees. |
| edge / arrow | A line between two ports. "Edge" is React Flow's word; the user sees an arrow. |
| handle / port | A dot on a card's border that arrows attach to. "Handle" is React Flow's DOM element; "port" is its description in a manifest (id, data type, direction, capacity). |
| data type | What flows through a port: `image`, `video`, `audio`, `annotation`, and unions such as `media` (image or video). |
| manifest | A plain JSON description of a node type: ports, starting data, agent text, and its `ui` contract (size, header, status, media, ports, badges, bodies). |
| registry | The kernel module that holds manifests and answers questions about them (`src/kernel/registry/`). It never imports React. |
| node shell | `NodeShell` (`src/canvas/shell/`), the ONE component that draws every card from its manifest. |
| body | The part of a card its own type draws inside the shell. The *still* body is pure; the *live* body is interactive. |
| still / live tier | Which body a card shows. A card is *live* while it is dragged, edited, has a popover open, is selected (up to 8 cards) or is hovered; otherwise it is *still*. A manifest's `ui.liveOn` can drop a trigger: a generator goes live on select or edit only, never on hover. |
| kind mark | `.ns-kind`: the one mark a media card wears — its kind's glyph (image / video / audio) in the picture's top-left corner, drawn by the shell from `ui.media.kindMark`. |
| card kind | `cardKind(manifest, data)`: the word the stylesheet gets as `data-kind` on `.ns-card` — `gen-image` / `gen-video` for a generator, else `data.kind`, else what the out port puts out. |
| settings bar | `.gen-bar`: the generator's bottom row (batch, model, duration, aspect, mode), full width at the box's bottom edge. |
| text label | The `text` card: free handwritten text with no frame, no header and no ports, placed by the T tool, a double-click on the empty pane, the dock's Text button or the pane menu. |
| declared geometry | A card's `width`, `height`, `measured` and `handles` computed from its manifest by `createNode.ts` — never measured from the DOM. |
| mount / culling | *Mounting* is React putting a component's elements into the page. *Culling* is React Flow mounting only the cards and arrows inside the view (`onlyRenderVisibleElements`). |
| frame / fps / p95 | One picture the screen shows; frames per second; the 95th-percentile frame time (95 % of frames were at least this fast). |
| raster / re-raster | Turning the page's boxes, text and pictures into pixels. A re-raster draws those pixels again (for example at a new zoom). |
| compositor layer | A finished picture of part of the page that the GPU can move, scale and blend without drawing it again. `will-change: transform` asks the browser for one. |
| GPU tiles | A layer's pixels live in GPU memory as tiles. Their count grows with the layer's area at the scale it was rastered. |
| device pixels / DPR | Real screen pixels. The device pixel ratio (DPR) is device pixels per CSS pixel: 1 on a plain screen, 2 on a 4K screen at 200 %. |
| software compositing | The browser blends layers on the CPU because no GPU is available (a GPU-blocklisted WebView2, a remote desktop). |
| LOD | Level of detail. Below zoom 0.25 (and until above 0.32) the canvas is *low*: cards are flat tiles in their average colour, no arrows, no dot grid. |
| settled zoom | The zoom after a gesture ends. The LOD and the picture tiers read it, so nothing flips mid-gesture. |
| tile | What a card that mounts while the canvas is low renders: its box, its colour, its port anchors — nothing else. |
| port anchor | A plain element carrying a handle's classes and data attributes, drawn on tiles instead of a React Flow `<Handle>` component. |
| ghost port | A declared port that is not active right now (a generator's frame slots in Ingredients mode). It keeps its place; it mounts only while an edge uses it. |
| moving hint | The `is-moving` class on the React Flow root while the view moves: the viewport becomes one GPU layer for the move. |
| plate | A hairline box around the whole graph, painted while the view moves, so every card and arrow joins that one layer. |
| tile budget / drift bound | The most GPU tiles the moving layer may need (`TILE_BUDGET_PX`, four 4K screens), and the zoom-out factor from the layer's own zoom at which the layer is made again (`driftFor`). |
| graph index | `canvasIndex` ([chapter 05](05-state-controller-and-storage.md)): the derived facts of the open canvas per node id — pile, references, ports in use, the source card. Cards read it, never the node array. |
| viewport | Where the camera is: `{ x, y, zoom }`. `zoom` 1 = 100 %. |
| flow coordinates | Positions in the canvas's own space (a node's `position`). Screen pixels become flow coordinates through `screenToFlowPosition`. |
| gesture engine | The one wheel / pinch listener (`useGestures.ts`) plus the pure maths (`gestures.ts`) that turn a scroll into a pan and a pinch into a smoothed zoom. |
| smoother | `ViewportSmoother`: zoom requests move a target; each frame the shown viewport eases toward it by the clock. |
| snapshot | An undo checkpoint of `{ nodes, edges }`. One user action = one snapshot. |
| capacity | How many arrows a port holds: `1` (a frame slot) or `"many"`. |
| predicate | A small yes/no function a port names by id when JSON cannot express its rule. |
| system port | A kernel-owned port (`system: true`): a generator's `out`, a result card's `in`. Only the kernel writes result edges on it. |
| pile | Several cards collapsed on top of each other with a "× N" badge — a reference pile beside a generator, or a result batch. |
| average colour | `data.avgColor`, computed by the probe; the tile's colour and the fallback when a picture fails. |
| hover intent | The one app-wide rule for "the pointer rests on this card": 150 ms of stillness after a real move, never during a gesture (`cardHover()`). |
| hover slot | `useApp.hover` — the ONE card allowed to play its clip inline right now. |
| veil | The loading screen over the canvas while a canvas opens (`CanvasVeil`). |
| HUD | The debug overlay (F8) with fps, `busy`, the counters and named slow spans. |
| context menu | The right-click menu (`ContextMenu.tsx`); a *flyout* is a submenu; a *hint* is the dimmed shortcut at a row's right edge. |
| copy scope | What Ctrl+C takes along: the nodes only, plus their ancestors (upstream), or plus the results they made. |
| MediaHandle | A small record saying where bytes live (`{ src: "blob", key }` or a path). Cards and events carry handles, never bytes. |
| strip | The Studio's timeline panel under the canvas (`canvas-bottom` slot), showing the selected clip's own sequence. |
| dispatch / command | `dispatch("canvas.connect", params)` — the one door for a user-initiated change; the bus validates the params. |

## How it works

### The pipeline, from data to pixels

Every frame the canvas shows comes through the same stages. Each stage exists to remove one kind of work from the frame:

```text
  canvasStore  (src/state/canvasStore.ts)
  │  the ONE owner of nodes, edges and viewport; `rev` counts content changes only
  │  every write goes first to …
  ▼
  canvasIndex  (src/state/canvasIndex.ts)                                         [1 READING THE GRAPH]
  │  facts per id (pile, refs, ports in use, source, plugin ext); a drag frame
  │  builds nothing and wakes only the moved ids; cards read their own facts
  ▼
  FlowCanvas → <ReactFlow nodes edges nodeTypes {...RF_STATIC} {...tool}>             [2 STABLE PROPS]
  │  the only whole-array read; every other prop is a module constant
  ▼
  culling: onlyRenderVisibleElements                                                [3 CULLING]
  │  only cards and arrows inside the view are mounted; the rest is data with a declared box
  ▼
  nodeTypesTable → NodeShell (every bundled type)                                    [4 THE TABLE]
  │
  NodeShell: box · ring · header · ports · badges · kind mark · status · media layer [5 THE SHELL]
  ├─ still body  (pure, ≤ 16 elements with the shell)   ← almost every card          [6 STILL / LIVE]
  └─ live body   (inputs, menus, players)               ← dragged / edited / popover / selected ≤ 8 / hovered
  │
  declared geometry: createNode / withGeometry → width, height, measured, handles     [7 GEOMETRY]
  │  React Flow draws every arrow on frame 1; nothing is ever measured to place an arrow
  ▼
  card media layer (src/media/card): colour → 480 px thumb → 1280 poster;            [8 MEDIA]
  │  the hover clip after a 150 ms intent, revealed on its first decoded frame
  ▼
  level of detail: settled zoom < 0.25 → `lod-low` → colour tiles, NO_EDGES, no grid   [9 LOD]
  ▼
  moving hint: while the view moves the viewport is ONE GPU layer (+ the plate),       [10 MOVING]
  │  remade past the drift bound; off on software compositing and windows > 10 Mpx
  ▼
  pixels: the GPU translates / scales the layer; at rest the pane is rastered once, sharp

  input → the gesture engine (useGestures.ts): wheel / pinch → ViewportSmoother → rf.setViewport per frame   [11 GESTURES]
          → canvasStore.setViewport ONCE at the end → the settled view → the LOD and the picture tiers
```

The sections below follow these stages in order.

### The component tree

```text
 BrollCanvasApp.tsx ── <ReactFlowProvider> ──────────────────────────────────────────────┐
 │  .canvas-stage (a column)                                                               │
 │    .canvas-stage-main  [data-surface="canvas"]                                          │
 │      FlowCanvas.tsx                                                                     │
 │        <ReactFlow nodes edges(or NO_EDGES when low) nodeTypes {...RF_STATIC} {...tool}> │
 │           nodeTypes = nodeTypesTable()            ◄── kernel node-type registry         │
 │             every bundled type → NodeShell (its still / live bodies by name)            │
 │             an installed apiVersion-1 type → legacyFramed(its component)                │
 │             default → NodeShell's placeholder path (I20)                                │
 │           RF_STATIC: edgeTypes { flow: FlowEdge }, every handler, onlyRenderVisibleElements│
 │           <CanvasBackground dots> <ZoomToolOverlay when Z> <TextToolOverlay when T>     │
 │        <PromptAppendModal/> <EmptyHint/>                                                │
 │      ZoomControls (the zoom pill + CursorTools)   DockBar (manifest dock buttons)        │
 │      CanvasVeil (while a canvas opens)            NodePopover portal                    │
 │    PluginPanels slot="canvas-bottom" (the Studio's strip)                               │
 │  ContextMenu (one for the whole app)                                                    │
 └─────────────────────────────────────────────────────────────────────────────────────────┘
        ▲ nodes / edges (the ONE whole-array read)     │ onNodesChange / onEdgesChange
        │                                               ▼ dispatch("canvas.connect") → store.onConnect
    canvasStore.ts ── bound first ──► canvasIndex.ts (facts per id; cards read these)
        ▲ createNode / withGeometry (declared boxes and handles)
        ▲ queueNodePatch → applyNodePatches (background writers), settleNodeRun (run outcomes)
    rfInstance.ts: getRf() lets commands call fitView / setViewport / screenToFlowPosition
```

React Flow is a magnetic whiteboard with a camera on rails. We do not let the whiteboard keep the list of what is on it: the list lives in `canvasStore`. When the user moves a card, React Flow phones the store ("node X moved"), the store updates its array, and the whiteboard redraws from the array. Only the magnets inside the camera's frame are actually on the board (culling); the rest are still in the list with their exact sizes, so nothing needs to be measured to know where an arrow ends.

Off the Canvas tab the whole canvas view stays mounted and laid out, hidden by the class `is-hidden` ([chapter 07](07-around-the-canvas.md)): a return to the canvas re-measures nothing.

### 1. Reading the graph: the index, never the array

FlowCanvas's `(s) => s.nodes` and `(s) => s.edges` are the only whole-array reads in the app ([canvasSelectors.gate.test.ts](../../tests/canvasSelectors.gate.test.ts) refuses any other). A drag replaces the node array on every pointer move; a card that selected over it would re-render every frame, and 400 cards each scanning 400 nodes is 160 000 steps per frame. Everything else reads the *graph index* ([chapter 05](05-state-controller-and-storage.md)):

- a card reads its own facts with `useNodeFacts(id)` (pile position, reference names, which ports carry edges, its source card, plugin facts such as a generator's "2 running");
- an edge reads `useEdgeFacts(id)` (is a neighbour selected);
- a panel reads a key (`useCanvasKey("nodeCount")`) or one card's content;
- a handler reads `canvasIndex.current()` (`nodeById`, `edgeById`, `edgesByNode`, `selectedIds`) once, when it runs.

The index sorts every store write into geometry (a drag frame: it swaps the moved entries and builds nothing), selection, or structure (it rebuilds in O(N + E) and reuses every equal object), and notifies only the ids whose facts changed.

### 2. The React Flow binding: stable props only

[FlowCanvas.tsx](../../src/canvas/FlowCanvas.tsx) hands `<ReactFlow>` exactly five things: `nodes`, `edges` (or the frozen empty `NO_EDGES` while the canvas is low), `nodeTypes`, the spread `RF_STATIC` and one tool-props object memoised on `[tool, spaceHeld]`. Nothing is created per render, so a store write never hands React Flow a changed prop and never re-renders what did not change ([flowCanvas.props.test.ts](../../tests/flowCanvas.props.test.ts) greps the element for `=>`, `={{` and `={[`).

[flowProps.ts](../../src/canvas/flowProps.ts) holds `RF_STATIC`, a frozen object of constants and handlers:

| Setting | Value | Why |
| --- | --- | --- |
| `onlyRenderVisibleElements` | `true` | culling: only the cards and arrows in view are mounted |
| `edgeTypes`, `defaultEdgeOptions` | `{ flow: FlowEdge }`, `{ type: "flow" }` | one edge component for every arrow |
| `selectionMode` | `Partial` | a box select takes cards it touches, not only cards it contains |
| `snapToGrid`, `snapGrid` | `true`, `[16, 16]` | cards land on a grid |
| `disableKeyboardA11y`, `deleteKeyCode: null`, `panActivationKeyCode: null` | — | every key is the key router's ([chapter 16](16-shortcuts-tests-and-styling.md)): Delete goes through the canvas surface, Space is the surface's pan hold |
| `multiSelectionKeyCode` | `"Shift"` | Shift-click adds to the selection |
| `selectionKeyCode` | `null` | Shift is NOT React Flow's rubber-band key (its default): with it, a Shift press on a card started a box, and the box's first pointer move cleared the selection |
| `nodesFocusable` | `false` | a focused card's `:focus { outline: none }` would hide the selection ring |
| `panOnScroll`, `zoomOnScroll` | `false` | the gesture engine owns every wheel |
| `zoomOnPinch` | `true` | touch-screen pinches go through d3's touch path, not wheels |
| `zoomOnDoubleClick` | `false` | a card's double click opens the Inspector; a double click on the EMPTY pane places a text label (`onDoubleClick` → `onPaneDoubleClick`, only with the Select tool) |
| `minZoom`, `maxZoom` | `MIN_ZOOM` 0.05, `MAX_ZOOM` 4 | shared with the view commands |
| every `on…` handler | a module function of [flowHandlers.ts](../../src/canvas/flowHandlers.ts) | it reads the stores when called, so its identity never changes |

`toolProps(tool, spaceHeld)` gives the one object that changes with the tool: the hand tool (or a held Space) pans with the left button (`panOnDrag: true`); otherwise the left button box-selects and the middle and right buttons pan (`[1, 2]`); the hand, zoom and text tools switch off box selection and node dragging (`tool-hand` / `tool-zoom` / `tool-text` on the root), and the zoom and text tools put an overlay above the pane that takes the left button (`zoomToolActive`, `textToolActive`).

The handlers share a little gesture state as module variables (the card a drag started on, the selection before a Shift-click), which is why only one FlowCanvas may be mounted (a second one warns in development). `bindFlowStore(rfStore)` gives the handlers React Flow's own store for one job: the dashed group box around a selection shows only around MORE than one card (`correctSelectionBox`, re-run synchronously by the graph index's subscription on every change of the selected ids, and a microtask after `onSelectionEnd`, because React Flow turns the box on right after that callback returns).

### 3. Culling: only the cards in view are mounted

With `onlyRenderVisibleElements`, React Flow mounts only the cards and arrows that intersect the view. A full-screen pane at zoom 0.35 shows about 130 cards; with the side panels open, zoom 0.3 shows about 50. Every other card keeps its declared box in the store, so box selection, fit-view and the arrows need no DOM.

```text
            the canvas (400 cards, all in the store with their declared boxes)
   ┌────────────────────────────────────────────────────────────────────────┐
   │  ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢     │
   │  ▢ ▢ ▢ ▢ ▢ ┌───────────────── the view ───────────┐ ▢ ▢ ▢ ▢ ▢ ▢ ▢      │
   │  ▢ ▢ ▢ ▢ ▢ │ ■ ■ ■ ■ ■ ■   mounted: in the DOM    │ ▢ ▢ ▢ ▢ ▢ ▢ ▢      │
   │  ▢ ▢ ▢ ▢ ▢ │ ■ ■ ■ ■ ■ ■   (each a still, a few   │ ▢ ▢ ▢ ▢ ▢ ▢ ▢      │
   │  ▢ ▢ ▢ ▢ ▢ │ ■ ■ ■ ■ ■ ■   live)                  │ ▢ ▢ ▢ ▢ ▢ ▢ ▢      │
   │  ▢ ▢ ▢ ▢ ▢ └──────────────────────────────────────┘ ▢ ▢ ▢ ▢ ▢ ▢ ▢      │
   │  ▢ = culled: data only (position, declared box, declared handles)      │
   └────────────────────────────────────────────────────────────────────────┘
   an arrow from ■ to ▢ still draws: both ends come from the store's declared handles
```

Nothing in the app may assume a card is in the DOM:

- a hit test reads the store — [cardAt.ts](../../src/canvas/cardAt.ts) takes the top card under a flow point by `zIndex` (plus 1000 when selected, like React Flow's `elevateNodesOnSelect`) and then array order;
- `FlowEdge` reads both ends from the graph index's `nodeById`, so a culled card still anchors its arrow;
- the React Flow root carries `data-node-count` (how many cards the canvas holds), which the perf bench reads.

One read of the DOM stays, because the element is under the pointer and therefore always mounted: the gesture engine's `.nowheel` check. (`onConnectEnd` only clears the root's `connecting` flag.)

### 4. The component table: the shell, the legacy frame, the placeholder

The kernel registry ([nodeTypes.ts](../../src/kernel/registry/nodeTypes.ts)) holds manifests; [nodeComponents.ts](../../src/canvas/nodeComponents.ts) maps the component NAMES a manifest gives (`ui.component`, `ui.still`) to React components, because the kernel never sees React. `nodeTypesTable()` rebuilds only when a manifest or a component changes (it keeps its identity otherwise — a new table object would remount every card) and routes:

```text
 manifest declares ui.size AND ui.header   ──► NodeShell       (every bundled type)
 registered, but no ui.size / ui.header    ──► legacyFramed(component)  (an installed apiVersion-1 plugin)
 not registered at all                     ──► default = NodeShell's placeholder path (I20)
```

`rendersOnShell(manifest)` (in [createNode.ts](../../src/canvas/createNode.ts)) is the one test, and it is the same test that decides whether a node carries declared `handles` — so the ports the shell draws and the handles React Flow reads always agree. Every bundled manifest must declare `ui.size`, `ui.header` and `ui.status` ([nodeStandard.manifest.test.ts](../../tests/nodeStandard.manifest.test.ts)); the fields stay optional in the schema only so an installed apiVersion-1 plugin still loads, drawn inside the *legacy frame* (its stored box, the shell's ring, its manifest's ports, its own component inside; a deprecation line in the Terminal once per type). `legacyFramed` is memoised per component, so a table rebuild never remounts a legacy card. React Flow renders a legacy card once to measure it (its forced first render), then culls it like any card.

A node whose type has no manifest (its plugin is disabled) renders the placeholder: its stored box byte for byte (else 240 × 132), a bar header naming the STORED type (React Flow hands its unknown-type lane `type: "default"`, so the shell reads the real id from the graph index, `storedTypeOf`), the sentence that its data and connections are preserved, and — while live — a button that dispatches `view.set { view: "settings" }`. Its ports are exactly the handles its stored edges use (`facts.handlesUsed`), and none is connectable. Re-enabling the plugin restores the real card at the next table build.

`registerNodeType` validates hard: every port's data type must be registered, port ids must be unique per direction, `defaultInPort` must name an in-port, a `ui.ports` key must name a declared port, a `ui.header.chipsFn` must already be registered, and `defaults` may not hold a run-owned or retired key (`lastRun`, `status`, …). The same manifest twice is a no-op (hot reload); a different manifest under a taken id is refused unless `{ replace: true }`.

### 5. The node shell

```text
 .react-flow__node  (React Flow's wrapper: width / height = the DECLARED box; contain: layout style)
 └─ .ns  (100 % of the box; `::after` is the selection ring when selected)
    └─ .ns-card  (contain: strict; the average colour; its 1 px border is the hairline)
       ├─ CardMedia       picture / hover video / waveform on the body rect   (stage 8, chapter 09)
       ├─ Header          bar (28 px), overlay, or none: icon · title · chips · StatusPill
       ├─ .ns-content     the STILL body, or the LIVE body while the card is live
       ├─ plate           status words over an empty picture (result cards)
       ├─ .ns-kind        the kind mark of a media card (image / video / audio)
       ├─ tags, Badges    stack (· like · pick · fullscreen where a manifest declares them)
       └─ Ports           the ONLY <Handle> renderer, inline from portLayout (+ .port-ico)
```

[NodeShell.tsx](../../src/canvas/shell/NodeShell.tsx) draws everything that is the same for every card; a body never draws a header, a name, a handle, a badge or a status word:

- **The box and the ring.** `.ns` fills React Flow's box, which IS the declared size. `.ns-card` clips (`contain: strict`) over the average colour; its hairline is its own border, painted before its layers, and the layers are pulled out by the border's width (`.ns-card > * { margin: -1px }`) so they keep the box's coordinates. The selection ring is ONE rule, `.react-flow__node.selected > .ns::after` (a gap of `--ring-gap`, then 2 px of `--accent`), for every card — the legacy frame and the placeholder included.
- **The header** ([Header.tsx](../../src/canvas/shell/Header.tsx)): a `bar` row, an `overlay` over the bottom of the picture, or `none` (the media and result cards: the picture is the card, and the name, the length and the origin are the Inspector's). The icon is a Phosphor name resolved per icon by [icons.ts](../../src/canvas/shell/icons.ts) — `iconSize: "large"` draws it at 22 px in the fill weight (a generator's kind icon). The title is `displayName(node)`, or nothing when the manifest says `title: "none"` (a generator needs no name: the bar is the kind icon on the left and the chips flush in the right corner — `.ns-head.no-title`, `justify-content: flex-end`, the icon kept left by `margin-right: auto`). Chips come from the manifest's declarative `chips`, then from its chips function (`chipsFn`, which receives the node and the card's plugin facts — how a generator shows "2 running"); a chip may carry a one-letter `tile` before its label (`.ns-chip-tile`: the model chip's provider letter) and the `model` tone pushes it to the bar's right edge. The status pill (`StatusPill`, card variant, `ui.status.pill`) sits at its end. A bar header whose type declares badges leaves one 24 px slot per badge (`has-badges`, decided once per type from the manifest).
- **The ports** ([Ports.tsx](../../src/canvas/shell/Ports.tsx)): stage 7.
- **Badges** ([Badges.tsx](../../src/canvas/shell/Badges.tsx)): `stack` from the graph facts (the media and result cards declare it and nothing else); `like` / `pick` / `fullscreen` are buttons on live cards only where a manifest declares them (`gen.toggleLike`, `gen.togglePick`, `media.fullscreen`), and a still card that is liked or picked shows a mark drawn by CSS at zero elements. No bundled card declares them today: the like, pick and fullscreen commands live in the right-click menu and the Inspector, so a card wears no buttons.
- **The kind mark**: a media card with `ui.media.kindMark` gets ONE element, `<span class="ns-kind" data-kind="video|image|audio">`, in the picture's top-left corner — its glyph is a CSS mask (`--kind-glyph`), never an SVG per card — and the status pill moves right of it (`.ns-kind ~ .status-pill`). The same `data-kind` word sits on `.ns-card` for every card (`cardKind`: `gen-image` / `gen-video` for a generator, else `data.kind`, else the out port's type — `transcript`, `sequence`), which is what the zoomed-out tile draws (stage 9).
- **Media**: `CardMedia` from `cardMediaOf(node)` whenever `ui.media` shows something (stage 8). It is a shell layer, so a still ↔ live swap never remounts the picture.
- **The frame**: `ui.frame: "none"` (the text label) makes `.ns.is-frameless` — a transparent card with no hairline; only the selection ring shows.
- **The status plate** (result cards, `ui.status.plate`): while a take has no picture yet, the plate covers the body with a static glyph, the status word, a failure's reason (danger and warning tones only, at most 4 lines) and, on a live unstacked card, Cancel (`run.cancel`). While it shows, the header pill steps aside and the like / pick / fullscreen buttons are off.
- **Popovers** ([NodePopover.tsx](../../src/canvas/shell/NodePopover.tsx)): floating card chrome (a model picker, a menu) opens through `popover.open(anchor, render)` — one at a time, a portal into `.canvas-stage-main`, closed by a gesture or an outside press. It keeps its card live. The outside-press listener exists only while a popover is open.
- **The one measured size**: a card declared `auto` (the text label) reports its live body's content box — the shell's `ResizeObserver` reads the root's `scrollHeight` and, when the rule fits its width too (`minW` / `maxW` declared, `isAutoWidth`), `scrollWidth + 2`; `commitAutoSize` clamps both through `withGeometry(node, { h, w? })` as a background patch, never mid-gesture (a height-only commit keeps the committed width). A still card is never measured.

### 6. Still and live

[nodeLive.ts](../../src/canvas/shell/nodeLive.ts) decides the tier. A card is LIVE while one of these holds: it is the card being dragged; its popover is open; a field of its live body has focus (or a prompt focus request names it); it is selected while at most `LIVE_SELECT_MAX` (8) cards are selected (Ctrl+A over 400 cards never makes 400 live bodies); or the ONE hover intent chose it. A manifest's `ui.liveOn` can switch the select / hover / edit triggers off: the generators declare `["select", "edit"]`, so a hovered generator stays a still card and a pointer passing over it never meets a textarea's typing cursor or any other control. Entering live is immediate (a selected card renders its live body on that very render); leaving waits `LIVE_LINGER_MS` (300 ms), so brushing past an edge never swaps the body back and forth.

A STILL body is pure: it lives in a still-only file (`*Still.tsx`), imports no store, uses no hook but `useMemo`, and holds no `<textarea>`, `<select>` or `<video>` ([nodeStandard.still.test.ts](../../tests/nodeStandard.still.test.ts)). A whole still card — shell included — is at most 16 elements ([nodeStandard.budget.test.ts](../../tests/nodeStandard.budget.test.ts)): a full-screen pane at zoom 0.35 mounts about 130 cards at once, and every element is style, layout and paint work. A card with no `ui.still` shows its picture or its header alone while still.

The bundled cards on the shell:

| Type | Box | What its bodies draw |
| --- | --- | --- |
| `text` | `auto`: 60 wide to start, then the TEXT's own size, 40–720 wide and 33–2000 high | A free label, as Excalidraw's: the Virgil handwriting (`.txt-text`, 20 px on a 25 px line), `frame: "none"`, `header: { variant: "none" }`, `ports: []`, no badges, no status. `TextStill`: the text (`TEXT_PLACEHOLDER` "Type…" while empty). `TextLive`: the same text until a double-click, then a textarea that sizes itself to its content (`field-sizing: content`); typing commits `canvas.setNodeParams { patch: { text } }` once per pause or on blur (`useDraft`) — one pause, one undo step; Escape ends the edit; an EMPTY label deletes itself (`canvas.deleteNodes`). Zoomed out it is nothing, not a tile. |
| `asset` | size `switch` on `kind`: 272 × 189 (landscape), 172 × 330 (portrait), 170 × 236 until probed; sound 300 × 150 | No still body (the picture is the card). `AssetLive` is its tooltip. No header (`variant: "none"`), no tags: the kind mark in the picture's corner and a `problems` pill (a probe in flight, an unreadable file); the only badge is `stack`. The name, the length and where it came from are the Inspector's. |
| `genImage`, `genVideo` | by the REQUESTED aspect (16:9 276 × 155 … 9:16 176 × 313) | `ResultLive` (the prompt as tooltip). No header, the kind mark, the `stack` badge. The shell's plate covers the empty picture while the take is queued, generating, failed, cancelled or interrupted. |
| `flow.imageGen`, `flow.videoGen` | fixed 480 × 212, the settings bar at the bottom edge | A bar header with no title: the 22 px filled kind icon (`Image` / `FilmSlate`, `iconSize: "large"`) on the left and "2 running" flush at the right — no model chip (the model is the settings bar's). `GeneratorStill` (the prompt clamped, the references chip, the settings bar as static pills — the same pills as the live bar, with the library / copy / delete icons as the bar's own background sprite, `.gen-bar.gen-bar-still`) / `GeneratorLive` (the textarea from the card's left padding, "@" references, the actions row with the references chip and Run, the live `.gen-bar`: batch, model, duration, aspect, mode and, at its right, the prompt library, Copy and Delete — every control a command, every menu a NodePopover with a `ChoiceMenu`). The reference ports carry icons outside the card (`Images`, `SkipBack`, `SkipForward`). No status pill: a generator is never a run's node. Live on select or edit only. |
| `py.audio` | fixed 300 × 150 | the shell's CardWave draws the waveform; `AudioStill` / `AudioLive` draw only the "from (the video's name)" footer |
| `py.transcribe` | fixed 320 × 156 | `TranscribeStill` / `TranscribeLive`: the status block (a headline, the detail, a determinate track while a run reports), the settings bar with model / language / vocals pills (each opening a `ChoiceMenu` in the popover on a live card), and on a live card the actions row — the source chip, Cancel, Run (`gen.run`) |
| `py.transcript` | fixed 320 × 200 (`CAPTIONS_BOX`) | The Captions card ([chapter 12](12-local-models.md)): a bar header (`ClosedCaptioning`, the `py.transcriptChips` chip), no media layer, no pill, out port `transcript`. `CaptionsStill`: three subtitle lines and a foot ("36 cues · clip.srt"); `CaptionsLive`: the whole list, scrollable, a Cues \| Words switch (every word with the moment it was spoken), and Copy / Save menus (the captions SRT or the word-by-word SRT). |
| `seq.sequence` | fixed 280 × 360 | `SequenceStill` / `SequenceLive` fan up to five posters with `deckLayout` from the box |

The generator manifests are built by [gen-kit/nodeTypes.ts](../../src/plugins/gen-kit/nodeTypes.ts) from the provider's `models.json` — a `ref` port only when some model takes references, frame slots only when some model takes frames, the ports' presentation (an icon per port drawn outside the card — `Images` for the references, `SkipBack` / `SkipForward` for the first / last frame — and the other mode's ports as ghosts, so a Frames ⇄ Ingredients toggle moves no anchor and opens no panel), and the dock button. Core code names generator types through `generatorTypeId()`, never a literal. [Chapter 08](08-how-a-node-gets-onto-the-canvas.md) lists every way a card is created; all of them go through `createNode`.

### 7. Declared geometry: sizes and ports are computed, never measured

```text
 manifest.ui.size + node.data ──► sizeFor()  ──► { w, h }            (kernel, pure)
 manifest ports + box         ──► portLayout() ──► [{ id, side, x, y }]
                                        │
 createNode / withGeometry / normalizeNodes (src/canvas/createNode.ts — the ONE writer)
   node.width / height = the box
   node.measured       = the same box   (in memory only)
   node.handles        = handlesFor(portLayout)   (shell types only; in memory only)
                                        │
   React Flow: the wrapper takes width / height inline; edges read node.handles
   Ports.tsx:  every DOM port placed at the same portLayout numbers
```

A manifest's `ui.size` picks one of six rules ([nodeUi.ts](../../src/kernel/protocol/nodeUi.ts), maths in [nodeGeometry.ts](../../src/kernel/registry/nodeGeometry.ts)): `fixed` (the whole box), `media` (equal visual area at the media's ratio), `buckets` (the box of the ratio bucket — the media card's landscape / portrait sizes), `width` (a fixed width, the height from the media's ratio), `auto` (a fixed width, the height measured from the live body and clamped) and `switch` (pick a rule by a data field). `media`, `buckets` and `width` size the PICTURE; a 28 px bar header and chrome rows are added. `fixed` and `auto` size the whole box.

[createNode.ts](../../src/canvas/createNode.ts) is the ONE writer of a node's `width`, `height`, `measured` and `handles` for every type whose manifest declares `ui.size` (a grep in [nodeStandard.sizes.test.ts](../../tests/nodeStandard.sizes.test.ts) refuses any other). `createNode(type, pos, data?)` makes a card from the manifest's defaults; `withGeometry(node, content?)` re-derives after a change and hands back the same object when nothing moved; `normalizeNodes` runs it over a whole canvas. The store calls them on every path: `loadDoc` (one write, rev 0), a patch that touches a field the size depends on (`sizeDeps`), after `mutate` (`rederiveChanged`: one identity check per unchanged node), on duplicate, on undo / redo, and when a node type is registered or removed while a canvas is open (a background patch, no snapshot). `serialize()` saves neither `measured` nor `handles` (`stripDerived`) — they are recomputed on every load. A type without `ui.size` (the legacy frame) and an unknown type (I20) are never touched; a node whose type stops declaring its size drops its in-memory `handles` and `measured`, so React Flow measures it again.

**The ports.** `portLayout` places an annotation in-port at the top centre (an installed plugin's note anchor, `NOTE_IN` — no bundled type declares one), other in-ports on the left, out-ports on the right, 28 px apart (`PORT_GAP`), all on whole pixels; the side comes from the port's DECLARED data type, so a port never moves when data changes. [Ports.tsx](../../src/canvas/shell/Ports.tsx) is the only `<Handle>` renderer in the app; it places each one with inline `left` / `top` from the same `portLayout` numbers that fill `node.handles`, coloured by the resolved data type (`--port-<type>` tokens: the media family's ports are the blue `--port-active`, the arrows stay orange). A port click with `ui.ports.<id>.click` dispatches its command. On a live card a port's declared `icon` (`PortUi.icon`, a Phosphor name) is drawn OUTSIDE the card, 24 px left of the dot, in the port's colour (`.port-ico`; an empty frame slot's icon is dim) — the generator's references and frame slots; a port with a `caption` instead shows the text (`.port-cap`). Ports show when connected, on a live card, or while an arrow is dragged (`.react-flow.connecting`, written by the connect handlers on the root without a React render).

**Why every used handle is mounted.** React Flow re-measures a card each time it MOUNTS (its ResizeObserver passes `force`) and then keeps only the handles it finds in the DOM. With culling a card mounts every time it scrolls into view. A handle an edge uses that is not in the DOM would therefore vanish from React Flow's view, and its arrow with it. So `mountedPorts` mounts every declared port that is active, plus every ghost or system port an edge uses — a ghost as an invisible, never-connectable anchor (`port-ghost`), a system port never connectable — and nothing else (the DOM budget).

Because `measured` equals the declared box and `handles` come from the same layout the DOM ports use, React Flow draws every arrow on the first frame whether its cards are mounted or culled, and nothing in the app waits for a card to be measured, re-measures it or remaps the edges to make React Flow look again.

### 8. The card media layer: the smallest picture, a hover that never blanks

Pictures are the heaviest thing a card draws. [Chapter 09](09-the-media-pipeline.md) owns the media pipeline; this is what the canvas sees of it ([src/media/card/](../../src/media/card/)):

```text
 cardMediaOf(node)      the ONE description of a card's media, from its data + manifest ui.media
       │
 CardPicture            ONE persistent <img>, never lazy; a new picture shows only after decode()
       │  tier = pictureTier(box size × SETTLED zoom × device pixels)            (src/media/tiers.ts)
       │    color   below zoom 0.25 (back above 0.32): the <img> hidden, the average colour shows
       │    thumb   the 480 px WebP `thumb:<sourceKey>` — every on-card still
       │    poster  the 1280 px poster, only when the card's long edge is drawn over 720 device px
       │  needs go to the ONE media scheduler: visible cards first, near next, the rest in idle time
       │
 CardMedia              the picture + the hover <video> on top (or CardWave for sound)
          hover: cardHover() → 150 ms of rest after a REAL move → useApp.hover = this card
                 → the clip URL resolves → <video> at opacity 0, poster = the shown picture
                 → revealed on its FIRST decoded frame (requestVideoFrameCallback) → never blank
```

`cardHover()` ([cardHover.ts](../../src/media/card/cardHover.ts)) is the ONE hover intent of the canvas. A card counts as hovered after 150 ms of stillness following a REAL pointer move (the coordinates changed) made after the last wheel event; a card sliding under a still pointer during a pan never counts, and the first move after a gesture is ignored. It writes `useApp.hover`; turning `interacting` on ends it. That one decision feeds both the live tier and the hover video. The clip's URL is resolved only while hovered. Each mounted `<video>` reports to the slot registry ([useVideoSlot.ts](../../src/media/useVideoSlot.ts)); the rule-6 list in [mediaPlane.test.ts](../../tests/mediaPlane.test.ts) names every file allowed to mount one.

Which cards are visible, near or far is [cardVisibility.ts](../../src/canvas/cardVisibility.ts), recomputed when the view settles, a drag ends or the card ids change — never per frame; it feeds each card's media priority.

### 9. The level of detail: colour tiles, no arrows

The level of detail is ONE class on the React Flow root, written imperatively by [lod.ts](../../src/canvas/shell/lod.ts), never by React:

```text
 settledView() (a gesture ended) ──► isLowZoom(zoom, wasLow)     (src/media/tiers.ts)
                                        low below 0.25, stays low up to 0.32
                                 ──► createLodWriter: root.classList.toggle("lod-low")
                                 ──► canvasLod() / onCanvasLod(): the published level
 CSS under .react-flow.lod-low: header, badges, tags, body, plate, pill, ports hidden;
                                the picture layer display:none (still mounted); the dot grid hidden;
                                .ns-card[data-kind]::after draws the card's KIND GLYPH over its colour;
                                a frameless card (a text label) is hidden outright
 FlowCanvas: useCanvasLod() === "low" → edges = NO_EDGES (React Flow draws no arrow)
 NodeShell:  a card that MOUNTS while low renders a TILE (box, colour, data-kind, PortAnchors)
             and becomes the whole card once when the level goes full
```

A tile is not only a colour: `.ns-card[data-kind]::after` draws the kind's glyph (46 % of the box, at most 120 px, Phosphor's fill weight as a ready-coloured SVG on `--kind-bg`, a plain background image) over the average colour, so from afar a generator says image or video and a media card says what it holds — the graph reads without zooming in. It is one pseudo-element paint per tile, no element, one decoded bitmap shared by every card of a kind; measured at 400 cards (release build, an A/B against the same rule switched off, back to back on a busy machine) the two zoomed-out pans draw 10–17 % fewer frames with it (116 vs 140 fps at zoom 0.3, 113 vs 126 fps on the fit-all pan) and every other scenario is unchanged; the same glyph as a CSS mask cost a quarter of the frames, and a translucent pseudo-element (an `opacity`) is a save-layer per tile — the colour is baked into the SVG instead. A text label is unreadable at that zoom and draws nothing at all (`.react-flow.lod-low .ns.is-frameless > .ns-card` is hidden), not a tile.

The *settled* view ([settledZoom.ts](../../src/canvas/settledZoom.ts)) is the store's viewport, which is written only when a move ends; it is published only when no gesture runs. So a pinch never flips the level mid-gesture, and the picture tiers use the same hysteresis pair: one rule, two readers. The gap between 0.25 and 0.32 (*hysteresis*) stops a zoom that rests near the boundary from flipping back and forth.

A flip re-renders no mounted card (a card that had its picture keeps it; the CSS does the rest) and re-renders FlowCanvas once (the arrows). Panning a zoomed-out canvas mounts cards at the pane edge every frame; mounting them as tiles skips a header, picture and body nobody can see at that zoom. A tile's ports are `PortAnchors`: plain elements carrying the handle classes and `data-handleid` / `data-handlepos` at the same places — what React Flow's mount-time re-measure reads — without a `<Handle>` component and its per-frame store selector. Below the threshold React Flow holds NO edges; code that needs them reads the store or the graph index.

### 10. The moving hint: one GPU layer while the view moves

**The problem.** Normally the browser rasters the canvas pane into pixels, and a pan or zoom asks it to raster again. At a new zoom every card, arrow and picture is drawn again at the new scale — 28–49 ms of GPU work per frame at 400 cards, a 55–115 ms worst frame per pinch.

**The layer.** While the view moves, the React Flow root carries `is-moving` ([movingHint.ts](../../src/canvas/shell/movingHint.ts)), and the CSS puts `will-change: transform` on `.react-flow__viewport`: the browser rasters the viewport ONCE into a compositor layer, and each gesture frame the GPU only moves and scales that finished picture. The class is added by the gesture engine's first event and by React Flow's `onMoveStart` (a drag-pan, a touch pinch, `fitView`, an open's `setViewport`) — both call `viewportMoveStarted()` in lod.ts — and dropped `MOVING_HOLD_MS` (150 ms) after the move ends; the pane is then rastered once, sharp, at its settled scale. While the layer is scaled the content can look slightly soft; that is the price of not drawing it again.

**The plate.** A layer alone is not enough: Chrome keeps a paint chunk out of a composited layer when merging it would make the layer *sparse* (far larger than what it paints), so each card and each arrow's own `<svg>` becomes its own "Overlap" layer (21–27 of them, measured in the DevTools layer tree). The *plate* fixes that: while moving, the viewport's `::before` is a hairline box (in the `--bg` colour) around the whole graph — `--plate-x/y/w/h`, computed from the declared boxes plus `PLATE_MARGIN` (2000 px) when the move starts — painted first, so everything merges into the one layer.

**The GPU gate.** The hint runs only when a GPU composites the page. [compositing.ts](../../src/canvas/compositing.ts) asks WebGPU's `requestAdapter` once (no device, no GL context — a second GL context would break I17): a hardware adapter or no WebGPU at all counts as a GPU; a null or fallback adapter means software compositing, where blending a layer that size every frame costs more than re-rasterising (pans 57 → 24 fps with the hint), and the hint stays off. The answer is logged once in the Terminal under the `canvas` tag.

**The tile budget.** A `will-change` layer keeps the raster scale it was made at. Zooming out by a factor *d* from that zoom makes the layer cover *d*² screens of the world at the old, full resolution, and GPU memory holds all of it as tiles. One long pinch — deep in to 160 %, then out to 25 % without lifting the fingers — drifts more than 6× from the layer's zoom (6.2× measured): gigabytes of tiles on a 4K screen. Chromium's tile manager then runs out of GPU memory (measured by [zoom-glitch.mjs](../../scripts/perf/zoom-glitch.mjs) at 400 cards, 2× scale: 197 out-of-memory signals in one sweep) and drops the tiles of OTHER layers too — the Inspector, the tab strip and the docks flash black. So the hint keeps a budget:

```text
 TILE_BUDGET_PX = 4 × 3840 × 2160 device px  (four 4K screens, about 133 MB of RGBA tiles)
 window device px = innerWidth × innerHeight × DPR²                   (windowDevicePx)
 driftFor(window) = √(TILE_BUDGET_PX / window), clamped to [1.25, 2]   → 2 on a 4K window

 one long pinch out on a 4K window (bound 2):
   zoom 1.60  begin: is-moving, base = 1.60 ──────────── the layer, rastered at 1.60
        ↓     each frame the watch compares base / zoom now
   zoom 0.79  1.60 / 0.79 > 2 → class off for ONE frame (that frame re-rasters at 0.79)
              → class back on, base = 0.79 ──────────── a new layer, rastered at 0.79
   zoom 0.39  0.79 / 0.39 > 2 → one frame off, base = 0.39 ─ a new layer
   zoom 0.25  fingers lift → 160 ms: the gesture ends → 150 ms: class off, one sharp raster
 zooming IN never remakes the layer: a layer made at a smaller zoom needs FEWER tiles as it grows
```

While the class is on, a watch runs once per animation frame (and only then), reading React Flow's live zoom (`getRf().getZoom()`). Once the zoom is `driftFor(windowDevicePx())` times SMALLER than the layer's own zoom (`driftedTooFar`), the class goes for one frame — the layer is released and that frame re-rasters at the current zoom — and comes back with the current zoom as its base. Each remake costs one heavier frame (42–61 ms per remake in the probe at 2× scale; 97 ms against 36 ms in the A/B sweep), paid only when one gesture zooms out past the bound. And on a window denser than `HINT_MAX_DEVICE_PX` (10 million device pixels, more than a 4K screen) the hint does not run at all (`hintFits`): there the layer itself outgrows the budget even with the drift bounded (13 Mpx: 28 signals; 18.7 Mpx: 212 signals with the hint, 0 without), so a denser window re-rasters while it moves, as a software-composited one does. Because the hint never runs above 10 Mpx, the bound in use lies between about 1.8 and 2; the 1.25 floor guards the pure function. With the budget, the probe measures 0 out-of-memory signals at 2×, 2.5× and 3× scale.

### 11. The gesture engine

```text
 wheel / WebKit gesturechange on .react-flow (capture phase)
   │  a .nowheel box keeps its scroll only for a floating picker, or a SELECTED card's box
   ▼
 wheelIntent(e, wheelMode(), speed)          gestures.ts (pure)
   Ctrl / Cmd + wheel, or a pinch  → { zoom, factor }   about the cursor
   plain wheel, mode "mouse"       → { zoom, factor }   (only the explicit setting)
   plain wheel otherwise           → { pan, dx, dy }    Shift turns one axis sideways
   │
   ▼
 begin(): interacting on, viewportMoveStarted() (the moving hint), hover intent ends
 ViewportSmoother.zoomBy / panBy  → requestAnimationFrame(frame)
   frame(dt): zoom eases in log space by 1 − e^(−dt/τ), τ = 70 ms; pans are instant
   rf.setViewport(vp) per frame
 finish() 160 ms past the last event: the store's viewport written ONCE, viewportMoveEnded()
```

[useGestures.ts](../../src/canvas/useGestures.ts) is the DOM half; [gestures.ts](../../src/canvas/gestures.ts) is the pure half that [gestures.test.ts](../../tests/gestures.test.ts) pins. A trackpad pinch arrives in Chromium as a `wheel` event with `ctrlKey` set and a small fractional `deltaY`; the capture-phase listener sees it before d3-zoom. What a plain wheel does comes from the SETTING (`kernel.canvasInput`): `auto` and `trackpad` pan; only an explicit `mouse` makes a plain wheel zoom. The device classifier in [canvasInput.ts](../../src/canvas/canvasInput.ts) only labels the Settings card — it never decides the wheel's meaning. `kernel.smoothZoom` switches the easing off; `kernel.zoomSpeed` is slow / normal / fast. `useGestureDiag` records the last gesture in words for Settings → Canvas navigation.

The zoom eases in *log space* (×2 and ×½ take the same time) by the clock, not the frame count, so it feels the same at 30 Hz and 165 Hz; the flow point under the cursor stays under the cursor. While the engine runs (`isGestureActive()`), React Flow's own `onMoveStart` / `onMoveEnd` (which `setViewport` fires per call) are ignored by the handlers.

Two settings stay together: `zoomHotkeysEnabled: true` in [tauri.conf.json](../../src-tauri/tauri.conf.json) (WebView2 swallows touchpad pinches otherwise) and the zoom guard — `installZoomGuard()` prevents Ctrl + wheel outside the canvas, and the key router's capture step C2 (route.ts) prevents Ctrl + = / − / 0 — so the UI itself never zooms.

### Coordinates, the viewport and zoom

```text
 screen pixel (clientX, clientY)                     flow point (x, y)
        │  screenToFlowPosition                             ▲
        ▼                                                    │
   pane pixel = client − pane's bounding rect               │
        │   flow = (pane − viewport.xy) / viewport.zoom      │
        └────────────────────────────────────────────────────┘
 zoomAround(vp, factor, at): the flow point under `at` stays under `at`
   k = clamp(vp.zoom × factor);  x' = at.x − (at.x − vp.x) × k / vp.zoom
```

The viewport is `{ x, y, zoom }`. Writing it to the store (`setViewport`) is not a content change: it bumps no `rev`, fires no `canvas.changed`, and an equal view (same x, y and zoom in a new object) is no write at all. The save scheduler saves a view-only move 8 s after the last move, never mid-gesture ([chapter 05](05-state-controller-and-storage.md)). `canvasStore`'s `subscribeViewport` is the view's door for code outside src/state; the settled view, the LOD, the picture tiers and the card visibility all read it.

### Data types, ports and the one connection rule

Core data types live in [dataTypes.ts](../../src/canvas/dataTypes.ts): `image`, `video`, `media` (accepts image, video), `audio`, `asset` (accepts image, video, audio — a media card's `out` port resolves to one of them from `data.kind`), `annotation`. Plugins add theirs through `ctx.dataTypes.register`: `sound` (audio or video) and `transcript` from python-models, `sequence` from sequence-node. `compatible(target, source)` is true when the ids are equal or the target's union lists the source.

`connectionVerdict(source, target, targetHandle, sourceHandle?)` in the registry is the ONE rule. Read top to bottom; the first "no" wins:

1. Both nodes exist and differ.
2. Both types are registered.
3. The source's out port: the named handle (which must exist) or the first non-system out port. A system out port is refused.
4. The source type resolves (`resolveType`); a union that did not resolve is refused ("set data.kind").
5. An `annotation` source attaches to any target with an annotation in-port and always docks at `note`. Kind `note`.
6. Otherwise the handle is `targetHandle ?? defaultInPort`; none → "needs a target handle".
7. The port exists, is not `system`, accepts the source type, and its predicate (if any) says yes.
8. Kind `ref`; the edge carries the port's `slot` (`frameFirst` → `first`).

`capacityConflicts(edge, edges, targetType)` answers `{ duplicate, evict }` keyed on the RESOLVED target port. Callers decide when: the gen-kit's `onEdgeCreated` listener evicts inside its microtask so the store's one snapshot covers the new arrow and the eviction; `frameAssign` evicts synchronously and deletes the clone it made. Mode-gating (which generator ports are active in Frames vs Ingredients) is a UI affordance of the manifest's `activeWhen` ghosts, never a rule. The full grid is pinned in [edgeRules.characterization.test.ts](../../tests/edgeRules.characterization.test.ts); an agent reads the same rules through `nodes.describe`.

### Edges and arrows

[edgeRules.ts](../../src/canvas/edgeRules.ts) turns a verdict into an edge: `buildEdgeForConnection` (a user's arrow: `{ kind: "ref", slot, deletable: true, tone: "normal" }` or `{ kind: "note" }`), `refEdge` (a system-made reference) and `resultEdge` (generator `out` → result `in`, `kind: "result"`, not deletable). `FlowEdgeData.kind` is one of:

| Kind | Who writes it | Drawn as |
| --- | --- | --- |
| `ref` | the user, `refEdge` | a bezier; a "First frame" / "Last frame" tag when it has a slot; a mid-point ✕ (`canvas.deleteEdge`) |
| `result` | the kernel when a run finishes | a bezier; no ✕; `tone` accent for a picked take, dim for an unpicked one; "× N" while its batch is a pile |
| `note` | an installed plugin's annotation port only (`connectionVerdict`'s annotation rule stays in the kernel); no bundled card declares one, and the text label has no ports — the note arrows of older saves leave on load (schema 14) | a straight dashed line in the note colour |
| `link` | the migration of documents from an early schema | a bezier; copy scopes walk it as ancestry |

[FlowEdge.tsx](../../src/canvas/edges/FlowEdge.tsx) draws a *floating* path between the two cards' facing borders from their positions and declared sizes (read from the graph index's `nodeById`, so a culled card still anchors its arrow). Colours come from theme tokens through `cssToken()` because an SVG stroke cannot read `var(--x)`. Every edge touching a selected card lights up (`useEdgeFacts(id).neighborSelected`). Node `zIndex` stays 0: a node's z-index leaks onto its edges and hides them, so piles order by array position instead. On load, `migrateDoc` repairs each edge's `targetHandle` from its target type's manifest ([chapter 05](05-state-controller-and-storage.md)).

**Copy scopes.** [copyScopes.ts](../../src/canvas/copyScopes.ts) is pure set arithmetic: `nodes` = the selection; `upstream` = plus every ancestor by a reverse walk over `ref`, `link` and `result` edges; `upstream+results` = plus every result reachable forward. `note` edges (an older save's, or an installed plugin's) are never followed. [clipboard.ts](../../src/canvas/clipboard.ts) pastes at the mouse and, when the scoped selection and the whole connected workflow differ, asks which one. Ids are regenerated, a `genId` link is remapped when its generator came along (and dropped when it did not), a `batchId` is always dropped (it names a generation batch, never a card, so it can never be remapped), handles are shared — bytes are never copied. A paste goes through `mutate`, so every pasted card's box is re-derived.

### Tools, selection and keys

The tool is `useApp.tool`: `select` (V), `hand` (H, or hold Space), `zoom` (Z), `text` (T). The four cursor tools are [CursorTools.tsx](../../src/canvas/CursorTools.tsx), the left group of the zoom pill ([ZoomControls.tsx](../../src/canvas/ZoomControls.tsx), rendered in `.canvas-stage-main` next to the dock, never hidden). The pill reads only the zoom (`useStore` on `transform[2]`), so a pan does not re-render it; it dispatches `view.zoomOut`, `view.zoomTo { zoom: 1 }`, `view.zoomIn`, `view.fitAll`, and each tool button dispatches `tool.set`. [ZoomToolOverlay.tsx](../../src/canvas/ZoomToolOverlay.tsx) sits above the cards while Z is on: a click dispatches `view.zoomAt { factor: 2 }`, Alt + click `0.5` (the Alt cursor reads the router's `useHeldModifier("alt")`), a drag of at least 4 px dispatches `view.zoomToRect`. [TextToolOverlay.tsx](../../src/canvas/TextToolOverlay.tsx) sits there while T is on: a click dispatches `canvas.addTextNote { pos }` at the flow point under it and then `tool.set { tool: "select" }` — one label per press of T, as in Excalidraw. The same command answers a double-click on the empty pane whatever tool is on (`onPaneDoubleClick`), the dock's **Text** button and the pane menu's "Add text"; it also sets `useApp.focusPromptId`, so the label opens for typing at once.

Selection is React Flow's: a click sends a `select` change through `onNodesChange`; selection is session state — it never bumps `rev` and never snapshots. Shift-click is a true toggle: a capture-phase `pointerdown` listener records the selection before React Flow handles the click, and `onNodeClick` sets `selected = !was`. Shift is not React Flow's *selection key* (`selectionKeyCode: null`): with React Flow's default, holding Shift turns a press ANYWHERE — on a card too — into the start of a rubber band, and the band's first pointer move (0 px allowed while the key is down) clears the selection and keeps only what the tiny band touches. A hand always moves a pixel or two during a click, so the selection seemed to vanish at random. The rubber band is the left drag on the empty pane (`selectionOnDrag`). A single click on a media card dispatches `inspector.reveal { sub: false }`; a double click `inspector.reveal { sub: true }` and opens the strip. A click on a stacked card expands its pile (`gen.expandStack`); a click on a dimmed result re-collapses its batch (`gen.recollapseBatch`).

`view.revealNode { nodeId }` (and `nav.focusNode` from the Navigator) set `useApp.pendingFocus`; FlowCanvas finds the node in the graph index, selects it without a snapshot and glides the camera to it (`fitView` with `maxZoom: 1`).

Every key goes through the key router ([chapter 16](16-shortcuts-tests-and-styling.md)). The canvas is the `canvas` surface (`.canvas-stage-main`): F / Shift+1 fit, Shift+2 zoom to selection, + / − zoom steps, arrows nudge through `canvas.nudgeSelection` (presses within 600 ms share one undo step), Delete, Ctrl+A, Ctrl+D, Ctrl+C / Ctrl+V, Ctrl+Z through `history.undo { surface }`, Shift+F fullscreen, Shift+S screenshot, Ctrl+Space `view.focusWorkflow`, and the Space hold (`canvas.panHold`, plain Space only) — the one pointer-routed binding, so Space pans only while the pointer is over the canvas, even with the strip open; over the Inspector or the Navigator it is theirs. `tab:canvas` holds the keys that work from any surface on the Canvas tab (`/` focuses the Navigator search; the Studio adds Ctrl+R there).

### The context menu and the plugins' rows

Anything opens the menu with `useApp.openCtxMenu({ x, y, items })`; [ContextMenu.tsx](../../src/canvas/ContextMenu.tsx) draws it, clamped inside the window (`clampToWindow`, 8 px margin); a flyout is a portal at its row's edge, opening left when the right side has no room. [menuHint.ts](../../src/canvas/menuHint.ts) splits a trailing "(Ctrl+B)" into a dimmed hint.

The rows are pure builders in [canvasMenus.ts](../../src/canvas/canvasMenus.ts) (`nodeMenu(node, at)`, `selectionMenu`, `edgeMenu`, `paneMenu`), pinned by a snapshot in [canvasMenus.test.ts](../../tests/canvasMenus.test.ts); the handlers only prevent the browser menu and open ours. A card's right-click assembles: pile rows; Send to Library for a ready video or audio card (`isReadyVideo` / `isReadyAudio` — readiness is a fact, [chapter 09](09-the-media-pipeline.md)); the active provider's doors by `hasCommand` / `commandTitle` only; the python-models rows by `hasCommand`; the grade rows; every plugin's rows through `nodeMenuItems` (`ctx.nodeMenus.add`); the batch rows when a generator is in scope; the "→ Video gen" rows for ready image assets (`isReadyImage`); Show run and Re-run for result cards; Delete. The dashed selection box lets clicks through (`pointer-events: none`), so a selection's menu is reached by right-clicking a selected card.

### Drops: OS files, JSON, the dock, the strip, sequence cards

OS file drops arrive through `listenForOsFileDrops` (in Tauri the coordinates are physical pixels divided by `devicePixelRatio`). A `.json` file is dispatched as `workspace.importCanvasJson` (the canvas loads under a NEW id); every other file goes to `canvas.ingestFiles` at the drop point, which places cards in a grid ([gridPlace.ts](../../src/media/gridPlace.ts)) — each born with the kind its file name suggests and `needsProbe: true` — and lets the probe queue read them ([chapter 08](08-how-a-node-gets-onto-the-canvas.md)).

Dock buttons are pointer drags with a ghost ([dockDrag.ts](../../src/canvas/dockDrag.ts)), because Tauri's OS drop handler swallows HTML5 drag events inside WebView2 on Windows. The dock ([DockBar.tsx](../../src/canvas/DockBar.tsx), [dockItems.ts](../../src/canvas/dockItems.ts)) renders ONLY the manifests' `ui.dock` declarations, reshaped by the user's `kernel.dockItems`; it draws a divider only between groups and renders nothing when every item is hidden. The strip under the canvas hides the dock's buttons (body class `has-canvas-timeline`), never the zoom pill.

A card released over the strip: `onNodeDragStop` tests the pointer against the lanes' BOX (`.canvas-tl-open .tl-lanes`), restores the card's position without a snapshot and fires the DOM `CustomEvent` `bcv:card-drop { nodeIds, x, y }`; the Studio's [CanvasTimelinePanel.tsx](../../src/plugins/studio/CanvasTimelinePanel.tsx) listens. A card released over another card that carries `data.sequenceId` (duck-typed; found by `cardAt` on the store's boxes, never the DOM) is restored and joins that sequence through `seq.addTo` — offered only while `hasCommand("seq.addTo")`.

### Piles, placeBeside, frameAssign, spawnGens

A *pile* is a set of cards collapsed on top of each other: result cards of one batch (`data.batchId`) or reference cards feeding one generator. The graph index answers each card "am I in a pile, how big, am I on top" (`facts.stack`); the top card wears the "× N" badge. Which cards pile, dim and where columns go is [chapter 10](10-generation.md)'s (the pure maths in [autoLayout.ts](../../src/canvas/autoLayout.ts)). No automatic layout pass runs when a generation settles.

[placeBeside.ts](../../src/canvas/placeBeside.ts) puts a new media card right of an existing one, past anything already in its band, as one undo step. [frameAssign.ts](../../src/canvas/frameAssign.ts) gives each selected video generator its own `frameClone` of the chosen image wired into `frameFirst` / `frameLast` (or as an ingredient), evicts the slot's previous occupant and deletes the clone it made. [spawnGens.ts](../../src/canvas/spawnGens.ts) creates generators FROM images. All of them create cards through `createNode`.

### Performance rules and the counters

- **No component selects over `s.nodes`** except the binding. Cards read their facts, panels a key or one card's content ([canvasSelectors.gate.test.ts](../../tests/canvasSelectors.gate.test.ts)).
- **React Flow gets stable props only**, and `nodeTypes` keeps its identity until a registration changes.
- **Cards are culled and mostly still.** A still body is pure and at most 16 elements with its shell; live bodies exist only for the few cards the user is working on.
- **Nothing is measured.** Boxes and handles are declared; never call `updateNodeInternals` or remap the edges.
- **The LOD is a class, not a render**; below it there are no arrows and new cards are tiles.
- **The viewport is one layer only while it moves**, never permanently, only on a GPU, only on a window of at most 10 Mpx, and remade past the drift bound.
- **No `backdrop-filter` on anything a card repeats**; `.react-flow__node` has `contain: layout style`, `.ns-card` has `contain: strict`. **An opaque background a card paints outside a clipped box carries `overflow: hidden`** (the still's references chip): Chrome refused to merge an unclipped opaque chunk into the moving viewport layer and made it an "Overlap" layer that pulled the bar's pills and the text labels out with it (bisected with the LayerTree protocol; the smoke's `moving:one-layer` row guards it).
- **A card resolves its clip's URL only while hovered**, and its picture is the smallest tier its drawn size needs.
- **The veil.** The controller sets `useApp.canvasOpening` at a switch and clears it two frames past `loadDoc`; [CanvasVeil.tsx](../../src/canvas/CanvasVeil.tsx) draws a loading screen instead of a frozen picture.
- **Never give `document.body` a class a component uses for itself** (the body class is `has-canvas-timeline`, the strip's own is `canvas-tl-open`).
- **Read the HUD before guessing at a lag** ([chapter 15](15-settings-terminal-processes-docs-hub-and-the-debug-hud.md)): `busy` tells JavaScript-bound from GPU-bound; the counters row says what the stores, the hub, the saves, the index and React Flow did (`rfDimensionChanges` counts React Flow's re-measures, `indexBuilds` the graph index's rebuilds, `patchFlushes` the background-patch flushes).
- **Judge on the release build.** The bench ([scripts/perf/README.md](../../scripts/perf/README.md)) measures the release build in four modes at 100 and 400 cards; dev mode pays React's development checks on every mount.

### The canvas as one JSON file

[canvasJson.ts](../../src/canvas/canvasJson.ts) is pure. `packCanvasJson(doc)` writes `{ format: "bcv-canvas", version: 1, exportedAt, app, canvas }`; `parseCanvasJson(text)` shape-checks and refuses a document saved by a newer schema. `workspace.exportCanvasJson` and `workspace.importCanvasJson` are the commands; an import gives the canvas a NEW id and loads through `normalizeNodes`, so every card gets its declared box. Blob bytes are NOT in the file.

### Life of a pinch on a trackpad

1. Chromium delivers the pinch as a `wheel` event with `ctrlKey` set and a small fractional `deltaY`. The capture-phase listener on `.react-flow` sees it first; d3-zoom never runs.
2. `wheelIntent` → `{ kind: "zoom", factor: exp(−dy × 0.01 × speed) }`.
3. `begin()`: `interacting` turns on (the hover intent ends; the media scheduler holds heavy jobs; the save scheduler waits), and `viewportMoveStarted()` starts the moving hint. If a GPU composites the page and the window is at most 10 Mpx, it writes `--plate-*` from the declared boxes, adds `is-moving`, records the layer's zoom (`base`) and the bound (`driftFor(windowDevicePx())`, 2 on a 4K window), and starts the per-frame watch. The viewport is now one layer, the plate around the graph.
4. `frame(dt)`: the shown zoom eases toward the target; `rf.setViewport(vp)` per frame. The GPU scales the layer; no card re-renders, no picture tier changes, the LOD does not flip.
5. The fingers keep pinching out, from 160 % toward 25 %. When the zoom falls below half the layer's zoom (below 0.8), the watch removes `is-moving` for one frame — that frame re-rasters the pane at 0.79, a heavier frame — and puts it back with 0.79 as the new base. The same happens below 0.39. GPU memory never holds more than four 4K screens of tiles for the layer, so the Inspector and the chrome never flash black. Pinching back in never remakes the layer.
6. 160 ms past the last event, `finish()` writes the viewport to the store once (no `rev`) and releases `interacting`. The settled view publishes: if the zoom crossed 0.25 the LOD writer toggles `lod-low` and FlowCanvas swaps the arrows for `NO_EDGES`; pictures that need another tier are declared. 150 ms later the moving hint drops the layer and the pane is rasterised once, sharp.

### Life of a hover

1. The pointer enters a video card. `CardMedia`'s `onPointerEnter` calls `cardHover().enter(id, x, y)`. If the card slides under a still pointer (a pan), the coordinates do not change and nothing arms.
2. The pointer moves (new coordinates, after the last wheel): the intent arms a 150 ms timer. Another move restarts it.
3. The timer fires; the intent checks again that no gesture runs and no wheel came, then writes `useApp.hover = { nodeId }`.
4. Two readers react. The shell's live tracker makes the card live (its live body mounts on that render). `CardMedia` sees the hover: the clip's URL resolves (`useMediaUrl`), the `canvas.hover` video slot is claimed, and a `<video>` mounts OVER the picture at opacity 0 with `poster` = the picture already shown.
5. On the video's first decoded frame (`requestVideoFrameCallback`) it is revealed and drives `clocks.hover`. The picture underneath stays mounted the whole time, so no frame is blank (the release bench: 0 blank frames, first video frame about 250 ms after the pointer came to rest, intent included).
6. The pointer leaves: the hover clears, the video unmounts, and the card lingers live 300 ms before it turns still. A wheel or drag at any moment turns `interacting` on, which ends the hover at once and ignores the next real move.

### Life of a hand-drawn arrow (image card → video generator, first frame)

1. The user drags from the image card's `out` port. `onConnectStart` sets `connecting` on the root, so every card shows its in-ports.
2. Over each port React Flow asks `isValidConnection` → `connectionVerdict`: `frameFirst` is an `image` port, capacity 1 — valid, the port lights.
3. On release React Flow calls `onConnect` → `dispatch("canvas.connect", conn)`. The command re-checks the verdict and `duplicate`, then calls the store's `onConnect`: ONE snapshot, the edge appended, `rev` bumped, `onEdgeCreated` listeners in a microtask, then `canvas.edgeCreated`.
4. The gen-kit listener evicts the slot's previous occupant with `{ snapshot: false }` — one Ctrl+Z undoes both.
5. `FlowEdge` draws the arrow at once: both ends come from declared handles.

### Life of a card that appears (an Audio card inserted by a plugin)

1. A plugin's command adds a node through `createNode("py.audio", pos, data)` and its edge in one `mutate`: the node already carries its box, `measured` and `handles`.
2. The graph index rebuilds its structure and notifies the new id; React Flow mounts the card if it is in view (as a tile when the canvas is low) and draws the edge on the same frame — mounted or culled, nothing waits for a measure.

### Life of a canvas open

1. `openCanvas(id)` sets `canvasOpening`; `CanvasVeil` covers `.canvas-stage-main`.
2. Inside the canvas lane, the document, the index and the canvas metas are read in parallel; the document is migrated; `loadDoc` is the ONE store write (`normalizeNodes` derives every declared box, rev 0); the view is set — its `setViewport` fires `onMoveStart`, so the viewport is promoted to a layer once while the veil is up, and the first zoom pays nothing for it; `canvas.opened` is emitted ([chapter 05](05-state-controller-and-storage.md)).
3. React Flow mounts only the cards in view, each a still (or a tile when the view is zoomed out); their pictures come from the stored thumbnails through the media scheduler, visible cards first.
4. Two frames later the veil clears; `perf.span("canvas.open (wall)")` records the cost. The release bench measures 130 ms from the click until every card in view is painted at 400 cards, 60 ms for a warm open, with no poster read and no save after it.

### How the design was chosen

The renderer rests on a measured comparison of two whole designs, each built as a working prototype and run through the same bench ([scripts/perf/](../../scripts/perf/README.md)): 400 realistic cards, real touchpad-style input, headless Edge on the reference laptop (an RTX 3060 laptop GPU, a 165 Hz display), the release build.

| | Culled still cards in React Flow (this design) | One `<canvas>` scene with a DOM live layer |
| --- | --- | --- |
| Pans, zooms, zoom sweeps across the LOD | 160–165 fps (the display's ceiling) | 165 fps |
| All 450 cards in view as colour tiles | 152 fps | 165 fps |
| All 400 in view with pictures | 126 fps | 148–151 fps |
| Software raster at DPR 2 (a GPU-blocklisted WebView2 on a 4K screen) | 57–60 fps (the 60 Hz ceiling) | 16–23 fps with about 1.8 s of lag |
| Hover | 0 blank frames | 0 blank frames |
| Cost to build | about 2–3 weeks, inside standards the app needs anyway (manifests, declared geometry, the thumbnail tier) | 6–9 weeks for the renderer alone, plus a software-raster fallback that must exist before shipping |
| What it changes | nothing React Flow gives: drag, snap, box select, connections, touch, edge hit tests | takes React Flow out of ~40 files; rebuilds all of those behaviours; draws every node type twice (a painter plus the live DOM); changes the plugin node contract; leaves canvas text with no selection, find or accessibility |

On a GPU both designs reach the display's ceiling; the canvas scene wins only the forced-detail wall of 400 pictures, a view the level of detail avoids by design (far zoom-out shows colour tiles). It collapses under software raster, where the culled stills hold 60 Hz. **The canvas keeps React Flow** because the culled-stills design matches the scene where it matters, keeps every React Flow behaviour, costs a third of the time, and degrades gracefully on a machine without a GPU. Neither half works alone: culling with full cards falls to 48 fps with 330 ms stalls when zoomed out; still cards without culling stop near 100 fps with a 1 s open. Everything above the renderer (the store, the index, declared geometry, the media layer) is renderer-neutral, so a canvas overview layer for far zoom stays possible if pictures are ever wanted there.

The bench keeps both measurements as files. `scripts/perf/out/baseline-v2.json` is the reference: the same cards drawn without these mechanisms (every card mounted and fully drawn, per-card whole-graph selectors, a permanent compositor layer under the viewport). `scripts/perf/out/release.json` is this design, judged by profile `A` in [thresholds.json](../../scripts/perf/thresholds.json). At 400 cards, release build, DPR 1:

| Scenario | Reference (`baseline-v2.json`) | This design (`release.json`) |
| --- | --- | --- |
| a two-finger pan right after opening | 22.5 fps (p95 79 ms) | 165 fps (p95 6.2 ms) |
| a pinch zoom across the LOD threshold | 13.3 fps | 164.5 fps |
| a pan right after a zoom | 9.5 fps | 165 fps |
| two zoom sweeps, 0.6 ↔ 0.2 | 8.5 fps | 164.1 fps |
| a pan at zoom 0.30 on a wide grid | 7.4 fps | 162.4 fps |
| a pan with every card in view | 23.9 fps | 158 fps |
| a full-screen pane at zoom 0.35 (~130 cards with pictures) | 6.7 fps | 153.3 fps |
| a 2 s card drag | 22.1 fps | 164.1 fps |
| cold open, until every card in view is painted | 7.25 s, 552 poster reads | 130 ms, 14 poster reads |
| warm open | 913 ms, 152 poster reads, 2 saves | 60 ms, 0 poster reads, 0 saves |
| hover a video card | 7 blank frames | 0 blank frames |
| a pan under software raster, DPR 2 | 28.8 fps | 60 fps |

Profile `A` passes with two accepted exceptions, each named and reasoned in the profile: `software-raster-full-pane-pan` (the full-screen pane at zoom 0.35 under software raster holds 26–28 fps; the dot grid alone holds that pane near 27 fps, hiding it would be a visible change for 43–46 fps that still misses, and a layer makes software compositing slower) and `first-ever-cold-open` (the browser profile's very first canvas open pays one-time GPU shader compiles: 408 ms at 100 cards, while the 400-card cold open paints in 130 ms).

## Decisions

### The renderer

| Decision | Why | What we rejected |
| --- | --- | --- |
| React Flow stays the renderer; every card is a culled still with declared geometry. | Measured at 400 cards (release, 165 Hz): culled stills hold 160–165 fps for every pan, zoom and sweep, 152 fps with all 450 cards as tiles and 57–60 fps under software raster at DPR 2, and keep drag, snap, box select, connections and touch; a single-canvas scene ties on a GPU, costs 6–9 weeks, removes React Flow from ~40 files, draws every type twice and falls to 16–23 fps under software raster. | A single-canvas scene renderer; a hybrid with a canvas overview layer now (it stays possible later, above a renderer-neutral data plane). |
| Culling and still cards are built together. | Culling alone falls to 48 fps with 330 ms stalls zoomed out; stills alone stop near 100 fps with a 1 s open; together they reach the display rate everywhere. | Either half alone. |
| React Flow draws; `canvasStore` owns the node and edge arrays; React Flow only sends change requests. | One owner of the data means one place for undo, autosave and events. | Letting React Flow keep uncontrolled state (two copies that drift). |
| The card sizes the user sees are kept (media cards 272 × 189 / 172 × 330, results by aspect); generators are 480 × 212 with the settings bar at the bottom edge, sequence cards 280 × 360. | Nothing moves on screen; the generator's settings sit inside its box and the sequence deck stays whole. | The equal-area rule on first open (every saved card resized). |
| Far zoom-out shows flat colour tiles, not pictures. | Tiles hold 152 fps with all 450 cards in view; pictures there measure 126 fps (p95 24 ms). | A micro-thumbnail tier; a canvas overview layer. |
| React Flow is not patched and no dependency is added. | A patched or overridden React Flow is a dependency change; the per-mount cost it would save mostly vanishes in the release build. | A pnpm override of React Flow's Handle or ResizeObserver. |

### The binding and the component table

| Decision | Why | What we rejected |
| --- | --- | --- |
| React Flow gets stable props only: nodes, edges, nodeTypes, the frozen `RF_STATIC` and one memoised tool-props object; every handler is a module function reading the stores at call time. | A store write must never hand React Flow a changed prop; a handler with a stable identity costs nothing per render. | Inline arrows and objects on `<ReactFlow>`; handlers that close over React state. |
| `RF_STATIC` is frozen and a test checks every function in it is an export of `flowHandlers.ts`. | A new handler cannot sneak in as an inline arrow. | A grep-only check. |
| Culling is `onlyRenderVisibleElements: true` in `RF_STATIC`. | The props gate refuses any attribute on the element; a constant costs nothing per render. | An inline prop; virtualising the list ourselves. |
| Only one FlowCanvas is mounted at a time; the handlers keep their gesture state as module variables (a second mount warns in development). | Handlers with stable identities cannot close over component state. | Handlers created per mount (a changed prop for React Flow). |
| The handlers reach React Flow's store through `bindFlowStore`, for the selection-box flag alone. | The handlers are module functions and `ReactFlowInstance` does not expose that store. | Keeping the whole store type in a global. |
| The menu builders are pure functions returning rows (`canvasMenus.ts`); the handlers only prevent the browser menu and open ours. | The rows are pinned by a Node snapshot, including what each row dispatches; catalog model names become placeholders so a new model does not churn it. | Builders inside the handlers (untestable without a DOM event); literal model names in the snapshot. |
| Only the dot grid reads the theme (`useThemeVersion` in `CanvasBackground`). | A theme switch re-renders the grid and nothing else of the canvas. | The theme hook in FlowCanvas. |
| One shell component draws every declared card; a type's components are its LIVE / STILL bodies. | The box, ring, header, ports, badges, status and media are drawn one way for every type; a body draws only what is its own. | A frame wrapper around each type's own component. |
| The table routes by `rendersOnShell` (`ui.size` + `ui.header`); a registered type without them takes `legacyFramed(component)`, memoised per component. | The test is the same one that gives a node declared handles, so ports and handles agree; an installed apiVersion-1 plugin keeps working inside a frame that owns its ring and ports; a table rebuild remounts no legacy card. | A legacy component route that draws its own ring and handles. |
| `ui.size`, `ui.header` and `ui.status` are required of every bundled manifest by a test, optional in the schema. | Installed apiVersion-1 plugins still load; bundled types can never slip off the shell. | A runtime refusal in the host (tests register plugins as bundled and would break). |
| The table always seats `default` → the shell's placeholder path (I20); its ports are the handles its stored edges use, never connectable, and its header names the stored type. | A canvas never crashes or loses work because a plugin is missing; a port no edge uses would only invite a connection the rules refuse; React Flow hands the lane `type: "default"`. | Filtering unknown nodes out; five guessed generic handles; stamping the type into data (I20 keeps data untouched). |
| The kernel stores component NAMES; the host maps them to components. | The kernel folder never imports React (it runs in Node tests). | Manifests that import components. |
| A chips function must be registered before a manifest that names it; registration refuses an unknown one. | A typo fails at registration, like an unknown data type. | A lazy check at render time. |
| No minimap. | The user does not want one; the manifests' `minimapColor` stays for a later one. | React Flow's `MiniMap`. |

### The node shell

| Decision | Why | What we rejected |
| --- | --- | --- |
| A still body lives in a still-only file, checked by grep (no store import, no hook but `useMemo`, no input or player). | 400 cards render their still at once; a subscription or an effect there costs every frame; a file-level check is reliable. | Slicing function bodies out of mixed live / still files. |
| A whole still card is at most 16 elements (a test renders it); the budget is proven on family-shaped test manifests and covers every bundled type automatically. | A culled full-screen pane at zoom 0.35 mounts about 130 cards; every element is style, layout and paint work. | An unbounded card; a per-type budget. |
| The card-folder grep checks every file of the card folders with no exemption; the checked set is derived from the manifests (the shell, every file exporting a registered body, what they import). | A hand-kept list grows; a derived one tightens itself. | An allowlist of files. |
| A card is live while dragged, with a popover, edited, selected (at most 8) or hovered through the one intent, and lingers 300 ms; entering is synchronous and the first cause wins while live. | The few cards the user works on get their controls; Ctrl+A never mounts 400 live bodies; a selected card never shows a still frame first. | Live on every selection; a hover without an intent. |
| The shell keeps its own per-id subscriptions (facts, live, status); only bodies are held to "no subscription". | One subscription per mounted card, woken only for that card. | Passing graph-wide state down as props. |
| A liked / picked mark on a still card is a pseudo-element of the badge row. | The state stays visible when the card leaves live, at zero elements. | A button on every still card. |
| The card's hairline is the `.ns-card` border; the selection ring is the one `.react-flow__node.selected > .ns::after` rule for every card. | A z-indexed overlay per card is one more out-of-order paint layer (about 10 % of the 400-card pan and zoom frames); one ring for every card, never cancelled by a focus rule. | An `::after` hairline; an outline on `.react-flow__node`; per-type rings. |
| Cards never take focus (`nodesFocusable: false`). | A focused card's `:focus { outline: none }` hides the selection ring. | Focusable cards. |
| A card popover is a portal into `.canvas-stage-main`, one open at a time, closed by a gesture or an outside press. | Floating chrome never grows the box or gets clipped by `contain`; one listener exists only while it is open. | A window `pointerdown` listener per card; menus inside the card. |
| A bar header reserves one 24 px slot per declared badge, decided once per type from the manifest. | Badges never cover the chips; no render follows a badge appearing. | Measuring the badges at runtime; a `:has()` selector over 400 cards. |
| The status plate replaces the header pill while it shows; it carries the reason (danger and warning only) and Cancel on a live, unstacked card. | One place speaks for status; still cards stay free of buttons. | A pill and a plate repeating the same word; Cancel on every still card. |
| The only measured card is the `auto` text label: the shell measures its live body's content height AND width (`scrollWidth + 2`, when the rule declares `minW` / `maxW`) and commits them through `withGeometry(node, { h, w })` as a background patch, never mid-gesture; a height-only commit keeps the committed width. | A label's box must follow its text both ways, as Excalidraw's does, without anyone measuring still cards. | Measuring every card; a size written per keystroke; a fixed-width label that only grows downward. |
| Port colours are `--port-<type>` tokens; the media family's ports (`--port-image` / `video` / `media` / `asset`) are the one blue, `--port-active`; the arrows keep the orange `--media`. | A port is a place to drop an arrow and must stand out from the arrow it receives; a blue dot on a grey card reads at a glance, and the themes still own the values. | Literal colours per port; ports in the arrow's own orange (dot and line merged into one blur). |
| A generator's header has no title (`title: "none"`) and no model chip: the large filled kind icon (`iconSize: "large"`) on the left, "2 running" flush in the right corner when runs are in flight. | A generator needs no name, and its model is changed in the settings bar, so a second copy of the model's name in the corner said nothing new — the owner asked for it to go; the kind icon is what tells an image generator from a video one at a glance. | "Untitled image generator" in every header; the model chip with the provider's letter in the corner (removed by the owner). |
| The media and result cards have no header (`variant: "none"`), no tags and no corner buttons: the picture, its kind mark and the `stack` badge only. | A card is its picture; the name, the length, the origin (uploaded / session / generated) and the like / pick / fullscreen actions are the Inspector's and the right-click menu's. | The overlay header with the name and the duration; GENERATED / uploaded / session / dup tags; heart / check / fullscreen buttons on the card. |
| A media card's kind mark is ONE element (`.ns-kind`) whose glyph is a CSS mask; the kind word is `cardKind` on `data-kind`. | One mark per card at one element, so the still budget holds; a mask costs no SVG per card and recolours with the theme. | An inline SVG per card; a kind tag in text. |
| Zoomed out, a tile draws its kind's glyph (`.ns-card[data-kind]::after`) over its colour; a frameless label draws nothing. | The graph must read from afar — which cards generate, which hold video — without zooming in; a pseudo-element is one paint and no element; a label is unreadable at that zoom. | Flat colour only; a micro-thumbnail tier; tiles for labels. |
| The `ns-pop` animation (scale 0.6 → 1.14 → 1 with opacity, 360–420 ms, `cubic-bezier(0.2, 0.8, 0.2, 1)`) runs ONCE when a card becomes selected, on the generator's large kind icon and a media card's kind mark, with `animation-fill-mode: backwards`; `prefers-reduced-motion` turns it off. | A click should answer; one run never loops (no infinite animation on the canvas). Fill-mode must be `backwards`, never `forwards`: Chrome keeps an element with a finished transform animation on its own compositor layer, which broke the viewport's one moving layer (the smoke's `moving:one-layer`). | A looping pulse; `forwards` (the layer breaks); animating the whole card. |
| The model chip keeps the base chip's INLINE pill box. | A full-height `inline-flex` box made Chrome keep the chip, and the whole header after it, out of the viewport's one moving layer (measured with the LayerTree protocol; `moving:one-layer` went red). | A flex chip with the tile centred by `align-items`. |
| The text label is frameless (`ui.frame: "none"` → `.ns.is-frameless`): a transparent card, only the selection ring. | Free text on a canvas has no box around it, as Excalidraw's. | A framed sticky note. |
| A list of choices in a card (a generator's aspect and duration, the Transcribe card's model / language / vocals) is ONE `ChoiceMenu` inside the shell's NodePopover; never a native `<select>` inside a card. | The browser's own popup drew outside the theme (grey rows, its own font) and got clipped by the card's box. | `<select>` elements in the live bodies. |
| `displayName(node)` is the one derived name. | The header, the Inspector, the Navigator and `graph.get` must agree. | Per-surface `data.name ?? …` chains. |

### The cards on the shell

| Decision | Why | What we rejected |
| --- | --- | --- |
| The media card keeps ONE manifest for video, image and sound: its size switches on `kind`, and a sound card draws its waveform, never a picture. | The kind is a fact the probe learns after the card exists; the card keeps its id, edges and notes. | A node type per media kind. |
| Every media-card creator derives its box from the manifest (the Library, the Documents builder and frame clones included); an unprobed card takes the pending box 170 × 236. | One rule for one card type; per-creator sizes drift apart. | Each creator's own size. |
| The like button is the shell's `like` badge; the media card's live body is only its tooltip; the media card declares no plate (a failure shows in its `problems` pill). | The liked state stays visible on still cards; an asset always has bytes, so a plate could never show. | A like button inside the card's body. |
| A result card's size is keyed by the REQUESTED aspect, never by its bytes' pixel size. | A card that resized when its bytes arrived would shove its batch column. | The equal-area rule; the ratio of the settled pixel size. |
| The model chip is the chips function `gen.modelChip`, registered by core before the core manifests; a generator shows it always, a result only while it has no bytes. | Labels come from the active provider's catalog (I15); the result cards need it before any provider activates (the provider kit registers it only when it is absent and never removes it). | A raw model id in a declarative chip; the provider kit owning and unregistering it (the result cards would lose their chip). |
| A generator is ONE fixed 480 × 212 card: the prompt box from the card's left padding (10 px), an actions row (the references chip, Run), and the settings bar `.gen-bar` as the box's bottom edge, full width (`margin: 0 -10px`, `--card-bar`) holding every setting and, at its right, the prompt library / Copy / Delete icons; the still draws the SAME bar — the pills as spans in the live buttons' metrics (`.gen-pill`, the chevron a CSS `::after`), the icons as the bar's own background sprite (`.gen-bar-still`) — and the still prompt uses the live textarea's metrics. | Both kinds share one box; the bar is on show on every card, selected or not, and a still ↔ live swap moves no letter; the icons live in the bar so the actions row is quiet; the port icons live outside the card, so the prompt needs no gutter; because a generator is live only when selected, nothing lights up on hover. The still's icons are one image because a video generator's still spends the whole 16-element budget. | A floating pill; a 36 px gutter for port captions inside the body; the bar as a line of text on a still (it looked like a different card); icon elements in the still; a 440 px box (the five settings plus three icons did not fit). |
| A generator is live on select or edit only (`liveOn: ["select", "edit"]`). | Hovering a generator showed the typing cursor and a textarea's controls under a passing pointer. | Live on hover like a media card. |
| A generator's "N running" chip is the plugin fact `gen.runs` (one facts provider for every provider kit), recorded by `noteGeneratorRun`; chips functions receive the card's `facts.ext`. | A generator is never a run's node, so Run stays re-runnable; a fact wakes only the card whose count moved. | A run-registry subscription per card; the generator in the run's `nodeIds` (a second Run would be BUSY). |
| A prompt focus request makes that card live as edited; "@" mention rows keep the textarea's focus. | The new generator's prompt takes the keyboard; a mention is ONE commit, one undo step. | Selecting the generator; a blur commit of a bare "@". |
| A text label commits `canvas.setNodeParams { text }` through `useDraft` (a 400 ms pause or blur); `setNodeParams` snapshots only when the text changes; an empty label deletes itself (`canvas.deleteNodes`) when the edit ends. | One pause = one undo step and one action-log row, the same command an agent uses (I18); the draft flushes when the live body unmounts; a stray click never leaves an invisible card behind. | A store write per keystroke; a separate note command; snapshotting every settings patch; keeping empty labels. |
| The text label is free text in Excalidraw's handwriting (the bundled Virgil face, OFL-1.1): no frame, no header, no ports, no badges; it attaches to nothing, so no bundled manifest declares a note port and the graph index keeps no note facts. | A note pinned to a card by an arrow was heavy to place and read; a free label the user drops anywhere, typing at once, is what a thinking canvas needs. | The sticky note with its `note-out` port and `NOTE_IN` on every card; the forgiving note drop on a card's body; a note badge. |
| The Captions card (`py.transcript`) is a fixed 320 × 200 text card with a bar header, no media layer and no pill; its language, word count and vocals are ONE chip ([chapter 12](12-local-models.md)). | The transcription's result is the SRT, not the video again; the source video keeps its picture, its hover clip and its fullscreen. | A video card mirroring the source with a word strip under the picture (a `width` size rule, a bitmap of words). |
| An Audio card with no bytes of its own draws its source video's waveform (`ui.media.sourceFallback`, from `facts.source`); on the shell the waveform draws no AUDIO corner mark. | Older Audio cards keep their waveform without a graph scan; the header already names the card (3 elements saved per sound card). | A migration copying bytes into old cards; the mark hidden by CSS. |
| The Transcribe card's still and live rows share one metric, and its status line comes from the shell's status view, never a stored word. | A swap moves no letter; status is the run's (S). | Generic still rows; reading `data.status`. |
| The sequence card lays its deck out with `deckLayout`, solved exactly from the box; each poster is one `<img>` (`CardPictureImg`) and the lanes plus facts are one element; its summary is the plugin fact `seq.summary`. | The deck is never cut; one document subscription serves every card; the playhead re-renders no card. | A shrink-by-steps loop; an element per lane; a store selector per card. |
| A sequence card's worst still (five posters, the current chip, a note) is accepted at 19 elements. | Sequence cards are few per canvas; the budget's reason is hundreds of media cards. | Dropping posters to fit 16. |
| A remounted card picture starts on a URL that already decoded this session. | A still ↔ live swap remounts the deck's posters, which would otherwise paint one empty frame each time (measured: 0 blank frames with the rule). | Living with the flash. |

### Geometry, culling and level of detail

| Decision | Why | What we rejected |
| --- | --- | --- |
| A card's box and port positions are declared by its manifest; `createNode.ts` is the ONE writer of `width`, `height`, `measured` and `handles`. | One rule decides a card's size, so no creator drifts; React Flow draws every edge on the first frame, culled or not. | A size literal per creator; CSS-sized cards measured by React Flow. |
| `media`, `buckets` and `width` size the picture with header and chrome added; `fixed` and `auto` size the whole box. | Picture-first cards keep their media's shape; tool cards are one box. | One meaning for every mode. |
| Handles are declared only for types that render on the shell. | A legacy component places its own handles with CSS; declared handles would put arrow ends off its dots. | Handles for every declared type. |
| In memory `measured` mirrors the declared box; `serialize()` drops `measured` and `handles`. | React Flow skips a node whose DOM box equals `measured`, so no store change re-measures a card; derived facts are recomputed on load. | Stripping `measured` on load (every card re-measured); saving it. |
| Geometry re-derives only where it can change: `rederiveChanged` after `mutate`, `withDataPatch` only when a patch names a size field, a re-normalize as a background patch when a node type registers or leaves. | Frequent patches cost nothing extra; free-form paths (paste, generation, plugin commands) cannot bypass the factory; a changed size is content, so the saved canvas matches the drawing. | Normalizing the whole array after every write. |
| Sizes are never migrated; no schema version marks a size change. | Size is derived from the manifest and the data on every load. | A migration rewriting widths. |
| Port sides come from the DECLARED data type; coordinates are whole pixels. | A port never moves when data changes; handles are integers. | The resolved type, which could move a port. |
| Nothing re-measures cards or remaps edges: no `updateNodeInternals`, no edge remap, no measured-count signal. | Declared boxes and handles give React Flow every edge end at once; a re-measure through a DOM miss would re-measure culled cards. | Keeping the re-measure "just in case". |
| Every handle an edge uses is mounted — a ghost or a system port as an invisible, never-connectable anchor. | React Flow's ResizeObserver re-measures a card on every MOUNT and keeps only the handles in the DOM; with culling that is every scroll into view, and an unmounted handle makes its arrow vanish. | Never mounting ghosts; mounting every ghost (the DOM budget); patching React Flow. |
| A hit test reads the store's declared boxes (`cardAt`: `zIndex`, +1000 when selected, then array order). | A culled card has no element. | `elementsFromPoint`. |
| The React Flow root carries `data-node-count`. | With culling the DOM holds only the mounted cards; the bench needs the canvas's count. | Probing app modules (a production build has none). |
| The level of detail is ONE class (`lod-low`) on the React Flow root, written imperatively from the SETTLED zoom with the tiers' hysteresis (`isLowZoom`: below 0.25, back above 0.32). | A flip costs a class write, never a render, and never happens mid-gesture; the picture tiers and the LOD agree. | A React context re-rendering every card; its own constants. |
| The settled view is the store's committed viewport, published when busy turns off; `subscribeViewport` is its door. | It never follows the per-frame transform; only src/state subscribes to the store. | Subscribing to React Flow's transform (per frame, inside its context). |
| A card that MOUNTS while low is a tile (box, colour, ports) and becomes the whole card once when the level goes full; a flip re-renders no mounted card. | A zoomed-out pan mounts cards at the pane edge every frame; measured on the release fit-all pan: 127 fps with two 78 ms long tasks → 135–137 fps with none. | Re-rendering every card on a flip; rendering the full card and hiding it. |
| A tile's ports are plain `PortAnchors`, never a `<Handle>`. | React Flow's re-measure reads only the classes and data attributes; each Handle is a component plus a store selector re-run every viewport frame, and a zoomed-out pan mounts hundreds of tiles. | Port-less tiles (an upgraded tile gets no second measure); Handles on tiles. |
| Below the LOD threshold React Flow gets no arrows (`NO_EDGES`); FlowCanvas reads the published level. | Each mounted arrow costs a component, a per-frame selector and an SVG repaint: dev fit-all 76 → 126 fps, release DPR 2 fit-all 137 → 155 fps. | Hiding arrows with CSS (the raster saving only, 139 → 143 fps); arrows at every zoom. |
| The picture layer is `display: none` under `lod-low` but stays mounted; the dot grid hides. | A hidden-but-rendered picture layer costs the fit-all pan about 20 %; the grid is sub-pixel haze at that zoom. | `visibility: hidden`; unmounting the picture. |
| Card visibility (visible / near / background) is recomputed when the view settles, a drag ends or the ids change, and arms itself on first use. | Media priority without per-frame work. | A per-frame visibility pass. |

### The moving layer

| Decision | Why | What we rejected |
| --- | --- | --- |
| The viewport is ONE compositor layer only while it moves: `is-moving` on the root from the gesture engine's first event and React Flow's `onMoveStart`, dropped 150 ms after the move. | Without it every zoom frame re-rasters the pane (a 55–115 ms worst frame per pinch); with it pinches and pans reach 164 fps with no frame over 12 ms at DPR 1 and 2; the 150 ms hold lets a quick second flick reuse the layer. | A permanent `will-change` (a stale raster scale forever, and an Overlap chain of 38 → 57 layers whose Layerize costs every pan after a zoom); a zoom-only hint (pans keep re-rastering, a 61 ms first promotion inside the zoom); dropping the class at once (a later cold-open paint, 322 vs 238 ms). |
| While moving, the viewport's `::before` is a hairline plate around the whole graph (from the declared boxes plus 2000 px). | Chrome keeps a chunk out of a layer it would make sparse, so every card and arrow svg becomes its own layer (21–27); with the plate the layer tree shows one. | A fixed huge box (an 800 000 px layer at zoom 4); CSS on the cards (removing the radius, `contain` or the edge z-index leaves the layer count unchanged). |
| The hint runs only when a GPU composites (WebGPU's `requestAdapter`, no device, no context; no WebGPU counts as a GPU). | With software compositing a layer that size costs more than re-rasterising (pans 57 → 24 fps, the full pane 27 → 9 fps). | The hint everywhere; a WebGL renderer probe (a second GL context, I17). |
| A per-frame watch remakes the layer (the class off for one frame) once the zoom is `driftFor(windowDevicePx())` times smaller than the zoom the layer was made at. | A layer keeps its raster scale; one sweep from 160 % to 25 % drifts 6.2×, and without the bound Chromium's tile manager runs out of GPU memory (measured at 400 cards, 2× scale: 197 out-of-memory signals, 616 memory-policy violations) and drops other layers' tiles — the Inspector and the chrome flash black. With the bound: 0 signals at 2×, 2.5× and 3×. | An unbounded layer for the whole gesture. |
| The bound is `√(TILE_BUDGET_PX / window device px)`, four 4K screens of tiles, clamped to 1.25..2. | A zoom-out of d makes the layer cover d² screens at its old scale, so the safe drift depends on the window's size: 2 on a 4K window, tighter on a denser one. | A fixed ratio (too loose for a dense window, too many heavy frames on a small one). |
| Zooming IN never remakes the layer. | A layer made at a smaller zoom needs FEWER tiles as it grows (it only looks soft until the move ends); each remake costs one heavier frame (42–61 ms per remake; 97 vs 36 ms in the A/B sweep). | Remaking in both directions. |
| The hint never runs on a window denser than `HINT_MAX_DEVICE_PX` (10 Mpx). | There the layer alone outgrows the budget even with the drift bounded: 0 signals at 8.3 Mpx (a 4K screen), 28 at 13 Mpx, 212 at 18.7 Mpx with the hint and 0 without it. | Tighter drift bounds on dense windows (the layer itself is the problem). |
| Zoom gestures keep the hint; only the layer's size is bounded. | Without a layer every zoom frame re-rasters the pane (28–49 ms GPU flushes); the remake costs one frame per halving of the zoom, paid only by long zoom-outs. | Dropping the hint for zoom gestures. |
| `zoom-glitch.mjs` is the probe for long zoom gestures: continuous sweeps, the drift per frame, the black share of the Inspector and the top bar, and the tile manager's out-of-memory signals. | The bench's pinches are short and never hold one layer through a deep-in, far-out sweep, so they cannot show the failure. | Judging GPU memory by eye. |
| No shader warm-up at startup. | The open's own `setViewport` promotes the viewport once while the canvas opens. | An idle-time warm-up promotion. |

### Ports and arrows

| Decision | Why | What we rejected |
| --- | --- | --- |
| Connection legality is DATA: manifests declare ports, `connectionVerdict` computes the answer. | Agents, the Docs Hub and plugins read the same rules that run. | `if (type === "…")` rulebooks. |
| Kernel-owned ports refuse hand-drawn and agent connections; only `resultEdge` writes on them. | A user or agent must never fake a result. | Trusting callers. |
| A union source must resolve to a concrete type or is refused. | An unprobed media card is not yet known to be an image or a video. | Guessing. |
| No bundled card declares a note port and the text label has no ports; `connectionVerdict`'s annotation rule and the `NOTE_IN` constant stay in the kernel for an installed plugin's card; the note arrows of older saves leave on load (schema 14). | Text attaches to nothing by design; a plugin written against the annotation port keeps loading. | Removing the annotation rule (an installed plugin's edges would be refused); keeping the forgiving note drop in `onConnectEnd`. |
| Capacity lives in `capacityConflicts`, keyed on the resolved target port; the eviction runs inside the `onEdgeCreated` microtask. | A handle-less and an explicit edge must agree; one snapshot covers the arrow and the eviction. | Per-caller checks; a second snapshot. |
| Mode-gating is the manifest's `activeWhen` ghosts, never a rule; ghosts keep their slot. | Programmatic wiring works whatever mode the card shows; a mode toggle moves no anchor. | Refusing frame edges in Ingredients mode; re-stacking visible ports. |
| `FlowEdge` draws a floating path between facing borders from the index's `nodeById`. | An arrow survives any handle coordinate and anchors on a culled card. | Handle-anchored paths only. |
| Edge colours come from theme tokens through `cssToken()`. | An SVG stroke cannot read `var(--x)`. | Hard-coded colours. |
| Node `zIndex` stays 0; piles order by array position. | A node's z-index leaks onto its edges and hides them. | z-index cascades. |
| Copy scopes walk `ref`, `link` and `result` edges backwards, never `note` (an older save's or a plugin's). | A result cannot be re-made without its generator; an annotation is commentary. | Copying the selection only; following every edge. |
| A paste regenerates ids, remaps owner links, shares media handles and re-derives every box through `mutate`. | Bytes are never copied (I11); a pasted text label keeps its measured box. | Deep-copying bytes; pasting through `createNode` (a label's measured box would be lost). |

### Gestures, tools and keys

| Decision | Why | What we rejected |
| --- | --- | --- |
| ONE capture-phase wheel listener owns scroll and pinch; React Flow's `zoomOnScroll` / `panOnScroll` are off, `zoomOnPinch` stays for touch screens. | Figma's semantics and a smoothed zoom need one owner. | Tuning React Flow's props (two owners, no smoothing). |
| The zoom eases by the CLOCK (τ = 70 ms) in log space; pans are instant. | The same feel at 30 Hz and 165 Hz; a lagging pan feels broken. | Frame-count lerps; inertia. |
| What a plain wheel does comes from the SETTING; the classifier only labels the Settings card. | A touchpad scroll can arrive as whole notches; a wrong guess turns every pan into a zoom. | Tuning classifier thresholds. |
| `zoomHotkeysEnabled: true` AND the zoom guard (the wheel half in `installZoomGuard`, the key half in the key router's capture step C2). | WebView2 swallows touchpad pinches otherwise; the page must stop the UI from zooming. | A Rust hook (new dependencies). |
| A `.nowheel` box keeps its scroll only for a floating picker or a SELECTED card. | A two-finger pan that crosses a prompt would stop dead. | Every `.nowheel` box wins. |
| The store's viewport is written ONCE at the end of a gesture, is never content, and an equal view is no write. | The view is session state; saving it on every pan is an autosave storm. | Saving the viewport with the document on every pan. |
| The zoom range is 0.05–4. | Pictures stop looking sharp above 4×. | Figma's 2 %–25 600 %. |
| The hover intent counts only a REAL move (the coordinates changed) after the last wheel, re-checks busy when it fires, and ignores the first move after a gesture. | A card sliding under a still pointer during a pan never starts a clip. | Counting every `pointermove`. |
| Z is Figma's zoom tool dispatching `view.zoomAt` / `view.zoomToRect`; its Alt cursor reads the router's `useHeldModifier`. | An agent has the same reach (I18); one key owner. | A key listener in the overlay. |
| T is the text tool, the FOURTH cursor tool: its overlay places one label per click through `canvas.addTextNote { pos }` and returns to Select; a double-click on the empty pane places one too, whatever the tool. | Excalidraw's two gestures for free text; the command is the one door, so the dock button, the pane menu and an agent share it; the tool returning to Select keeps a click from littering labels. | A sticky tool; a Note button only; a new command per gesture. |
| The cursor tools are the left group of the zoom pill in `.canvas-stage-main`, and nothing hides the pill; it reads only the zoom. | The strip hides the dock, never the tools; a pan re-renders no pill. | Tools in the dock with a CSS exception; `useViewport` (a render per pan frame). |
| Space is the canvas surface's pointer-routed hold (`panActivationKeyCode: null`), matching plain Space only, and a pointer-routed key walks only the pointer surface's own table. | Space pans over the canvas even with the strip open and clicked; Space over the Inspector or the Navigator stays theirs; a focused control elsewhere keeps its Space. | React Flow's own Space handling; any Space (Shift+Space panned too); walking the pointer surface's whole chain. |
| Arrow nudges within 600 ms share one undo step. | Holding an arrow is one gesture (I19). | A snapshot per press. |
| Dock drags and card drops are pointer-based with a ghost. | HTML5 drag events never reach the page inside WebView2 with the OS drop handler on. | HTML5 drag-and-drop; turning `dragDropEnabled` off. |

### Selection, menus and drops

| Decision | Why | What we rejected |
| --- | --- | --- |
| Selection is session state: it never bumps `rev`, never snapshots, never saves. | A click is not an edit. | Snapshotting or saving selection. |
| Shift-click is a true toggle decided from a capture-phase pre-selection. | Whatever React Flow did, the user gets add-or-remove. | Trusting React Flow's toggle. |
| Shift is not React Flow's rubber-band key (`selectionKeyCode: null`); the band is the left drag on the empty pane. | React Flow's default (`"Shift"`) makes a Shift press on a card start a band whose first move clears the selection: measured by `shift-probe.mjs`, a Shift-click that moved 2 px left only the clicked card selected; with the key off, every case keeps the selection. | React Flow's default; a larger click distance (the band starts at 0 px while the key is down, whatever the setting). |
| The dashed group box shows only around more than one selected card, corrected synchronously from the index subscription and a microtask after `onSelectionEnd`. | React Flow shows it around a single boxed card and turns it on after the callback returns. | A React effect after commit (one frame late); a requestAnimationFrame (a frame may paint with the box). |
| A single click on a media card = the Inspector's preview; a double click = with its subpanel and the strip. | The Inspector is the player. | Double-click = fullscreen. |
| Plugins add menu rows through `ctx.nodeMenus.add`; provider doors and plugin rows appear by `commandTitle()` / `hasCommand()` only. | A contribution, never a branch (I15). | Literal labels; type checks in the menu. |
| The selection box is `pointer-events: none`; a selection's menu is reached from a selected card. | Clicks through the box reach the cards under it. | A menu on the box. |
| A card dropped on the strip is a DOM `CustomEvent` (`bcv:card-drop`) hit-tested against the lanes' BOX; a card dropped on a sequence card is found by `cardAt` and joins through `seq.addTo`. | Core never imports the plugin; the dragged card hides the lanes from `elementFromPoint`; a culled card has no element. | Core importing the drop sink; a DOM hit test. |
| A `.json` dropped on the canvas imports a canvas under a NEW id. | An imported canvas must never overwrite an existing one. | A separate import dialog. |

### Performance and data

| Decision | Why | What we rejected |
| --- | --- | --- |
| No component except the binding subscribes to the node array; cards read the graph index. | A drag replaces the array every frame. | Object selectors; per-card scans. |
| No `backdrop-filter` on anything a card repeats; `contain: layout style` on nodes, `contain: strict` on `.ns-card`; an opaque background painted outside a clipped box carries its own `overflow: hidden` (the still's references chip). | Twenty blurred buttons re-blur the canvas every pan frame (measured on a populated canvas). | Glass buttons on cards. |
| One hover intent feeds the live tier and the hover video; the video is revealed on its first decoded frame over the kept picture. | Zero blank frames on hover; no clip starts mid-gesture (I9, I17). | A hover per card on `mouseenter`; unmounting the picture under the video. |
| A canvas open shows a veil until two frames past `loadDoc`. | A loading screen beats a frozen picture. | Mounting cards in chunks per frame. |
| `canvas.changed` is a content signal, throttled to ~10 / s per canvas. | Subscribers and the Terminal must never see every change (C9). | Per-change events. |
| No layout pass runs when a generation settles. | A layout pass under the user's hands moves cards they are arranging. | A settle-time auto-layout. |
| A canvas change is judged by the bench on the release build (profile `A`: four modes, 100 and 400 cards) and by the click-level smoke; the profile's only accepted misses are named, reasoned and scoped. | Dev mode pays React's development checks per mount (fit-all 126 vs 158 fps); a gate that names its exceptions cannot drift. | Judging on the dev build; loosening a GPU frame-rate rule. |
| A canvas exports and imports as ONE JSON file without blob bytes. | A file is easy to share and diff; bytes belong to the blob store. | Bundling bytes. |
| Media travels as handles on cards and in events, never as bytes. | Bytes are written once (I11). | Blobs in node data. |
| A poster is shared across duplicated canvases; deleting a canvas never deletes posters. | Any garbage collection must ref-count across canvas, library, prompts and studio first (C13). | Per-canvas posters. |

## Rules that must hold

- **G (declared geometry)** — a node type's manifest declares its card; `createNode.ts` is the ONLY writer of `width` / `height` / `measured` / `handles`; nothing re-measures a card or remaps edges; nothing assumes a card is in the DOM (hit tests read the store); every handle an edge uses is mounted.
- **I9 / I17** — only the cards and arrows in view are mounted; the LOD is ONE class entering below 0.25 and leaving above 0.32 of the settled zoom; below it no arrows and new cards are tiles; the viewport is one layer only while it moves (only on a GPU, only on a window of at most 10 Mpx, remade past the drift bound so its tiles stay within `TILE_BUDGET_PX`); at most one hover `<video>` on the canvas, started only after the 150 ms hover intent; every `<video>` mount site reports a slot; one WebGL grade renderer app-wide.
- **K (one key owner)** — the canvas binds keys on its surface; no component on the canvas listens to keys; Space is the canvas surface's pointer-routed hold.
- **S (live run state never stored)** — a card's live status is read from the run registry; a card body never reads or writes a status word in `node.data`.
- **I11 / I16** — cards carry MediaHandles and keys, never bytes; graded pictures are an in-memory LRU.
- **I12 / I18** — every user-initiated change dispatches a command; exempt by design: `onNodesChange` / `onEdgesChange` / `setViewport` per pointer move, selection-only mutates, background patches through the patch queue, `settleNodeRun`, layout `mutate({ snapshot: false })`.
- **I5 / I19** — one drag = one snapshot at drag start; nudges within 600 ms share one; background patches never snapshot.
- **I15** — nothing provider-specific in the canvas: labels from `commandTitle()`, doors from `hasCommand()`, generator ids from `generatorTypeId()`.
- **I20** — an unknown node type renders the shell's placeholder with its data, box and arrows preserved; nothing may connect to it.
- **C3** — FlowCanvas unmounts at the project gate and clears `getRf()`; commands guard with `getRf()?.` and `availableWhen: "canvasOpen"`.
- **C8** — a node inserted in the same tick as its edges draws them on frame 1 because its box and handles are declared; `zIndex` stays 0.
- **C9** — `onNodesChange` fires per pointer move; `canvas.changed` is throttled; the Terminal never logs per-change events.
- **C10 / C11** — Tauri drop coordinates are physical pixels ÷ `devicePixelRatio`; new drags are pointer-based.
- **C19** — `CanvasDoc` embeds React Flow's node and edge types, and the node shell relies on React Flow facts (a node whose `measured` equals its DOM box is not re-measured by `updateNodeInternals`; the mount re-measure reads `.source` / `.target` elements with `data-handleid` / `data-handlepos`) and the plate on Chrome's layer-sparsity rule: a React Flow or Chromium upgrade re-runs the geometry tests, the budget test, the smoke's `moving:*` rows and `zoom-glitch.mjs`.
- The `zoomHotkeysEnabled` + zoom-guard pair stays together ([gestures.test.ts](../../tests/gestures.test.ts)).
- The dock renders only `ui.dock` declarations; the cursor tools live in the zoom pill ([dock.characterization.test.ts](../../tests/dock.characterization.test.ts)).

The ledgers live verbatim in [invariants.md](../../.claude/skills/bcv-kernel/references/invariants.md) and [corner-cases.md](../../.claude/skills/bcv-kernel/references/corner-cases.md).

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src/canvas/FlowCanvas.tsx](../../src/canvas/FlowCanvas.tsx) | The binding: nodes / edges (or `NO_EDGES`), nodeTypes, `RF_STATIC`, tool props; arms the handlers, the selection-box rule, the LOD root; `data-node-count`; pending focus; OS drops |
| [src/canvas/flowProps.ts](../../src/canvas/flowProps.ts) | `RF_STATIC`, `NO_EDGES`, `toolProps`, `zoomToolActive`, `textToolActive` |
| [src/canvas/flowHandlers.ts](../../src/canvas/flowHandlers.ts) | Every React Flow handler as a module function; the selection-box rule; Shift-click pre-selection; the pane double-click (`onPaneDoubleClick`, a text label); the strip and sequence-card drops; OS file drops; the moving hint's calls from `onMoveStart` / `onMoveEnd` |
| [src/canvas/canvasMenus.ts](../../src/canvas/canvasMenus.ts) | The right-click row builders |
| [src/canvas/nodeComponents.ts](../../src/canvas/nodeComponents.ts) | The name → component registry and the node-type table (shell / legacy frame / placeholder) |
| [src/canvas/createNode.ts](../../src/canvas/createNode.ts) | `createNode`, `withGeometry`, `normalizeNodes`, `stripDerived`, `handlesFor`, `rendersOnShell`, `rederiveChanged`, `withDataPatch` |
| [src/canvas/shell/](../../src/canvas/shell/) | `NodeShell` (+ the tile, `cardKind`), `Ports` (+ `PortAnchors`, `mountedPorts`, the `.port-ico` icons), `Header`, `Badges`, `ChoiceMenu` (the one list-of-choices menu), `NodePopover`, `nodeLive` (tiers), `lod` (the LOD writer, `canvasLod`, `viewportMoveStarted/Ended`), `movingHint` (the layer, the plate, the drift bound, the tile budget), `stillBodies`, `icons`, `LegacyFrame`, `autoHeight` (`commitAutoSize`, `isAutoWidth`), `types` |
| [src/canvas/nodes/](../../src/canvas/nodes/) | The core bodies: `TextStill` / `TextLive`, `AssetLive` (in `AssetNode.tsx`), `ResultLive`, `GeneratorStill` / `GeneratorLive` (+ `generatorSettings.ts`), `UnknownStill` / `UnknownLive` (in `UnknownNode.tsx`) |
| [src/canvas/nodeManifests.ts](../../src/canvas/nodeManifests.ts) | The core manifests: `asset`, `genImage`, `genVideo`, `text` |
| [src/canvas/cardAt.ts](../../src/canvas/cardAt.ts) | The store hit test |
| [src/canvas/compositing.ts](../../src/canvas/compositing.ts) | The GPU gate of the moving hint |
| [src/canvas/settledZoom.ts](../../src/canvas/settledZoom.ts), [cardVisibility.ts](../../src/canvas/cardVisibility.ts) | The settled view; visible / near / background per card |
| [src/media/tiers.ts](../../src/media/tiers.ts) | `isLowZoom` (the one hysteresis pair), `pictureTier` |
| [src/media/card/](../../src/media/card/) | `CardMedia`, `CardPicture`, `CardWave`, `cardHover`, `cardMediaOf` ([chapter 09](09-the-media-pipeline.md)) |
| [src/canvas/status/](../../src/canvas/status/) | `StatusPill`, `useNodeStatus`, the presentation ([chapter 04](04-the-kernel.md)) |
| [src/canvas/dataTypes.ts](../../src/canvas/dataTypes.ts), [edgeRules.ts](../../src/canvas/edgeRules.ts) | The core data types; `isValidConnection`, `verdictFor`, `buildEdgeForConnection`, `refEdge`, `resultEdge` |
| [src/canvas/edges/FlowEdge.tsx](../../src/canvas/edges/FlowEdge.tsx) | The one edge component |
| [src/canvas/useGestures.ts](../../src/canvas/useGestures.ts), [gestures.ts](../../src/canvas/gestures.ts), [canvasInput.ts](../../src/canvas/canvasInput.ts) | The wheel owner, the pure maths, the input setting |
| [src/canvas/ZoomControls.tsx](../../src/canvas/ZoomControls.tsx), [CursorTools.tsx](../../src/canvas/CursorTools.tsx), [ZoomToolOverlay.tsx](../../src/canvas/ZoomToolOverlay.tsx), [TextToolOverlay.tsx](../../src/canvas/TextToolOverlay.tsx) | The zoom pill, the four cursor tools, the Z tool, the T tool |
| [src/canvas/ContextMenu.tsx](../../src/canvas/ContextMenu.tsx), [menuHint.ts](../../src/canvas/menuHint.ts) | The app-wide menu; hints |
| [src/canvas/clipboard.ts](../../src/canvas/clipboard.ts), [copyScopes.ts](../../src/canvas/copyScopes.ts), [canvasJson.ts](../../src/canvas/canvasJson.ts) | Copy / paste with scopes; the canvas file |
| [src/canvas/placeBeside.ts](../../src/canvas/placeBeside.ts), [frameAssign.ts](../../src/canvas/frameAssign.ts), [spawnGens.ts](../../src/canvas/spawnGens.ts), [autoLayout.ts](../../src/canvas/autoLayout.ts) | Placement helpers; the column and pile maths |
| [src/canvas/DockBar.tsx](../../src/canvas/DockBar.tsx), [dockItems.ts](../../src/canvas/dockItems.ts), [dockDrag.ts](../../src/canvas/dockDrag.ts) | The bottom dock |
| [src/canvas/CanvasVeil.tsx](../../src/canvas/CanvasVeil.tsx), [CanvasBackground.tsx](../../src/canvas/CanvasBackground.tsx), [EmptyHint.tsx](../../src/canvas/EmptyHint.tsx) | The veil, the dot grid (the only theme reader of the canvas), the blank-canvas invitation |
| [src/state/canvasStore.ts](../../src/state/canvasStore.ts), [canvasIndex.ts](../../src/state/canvasIndex.ts), [useCanvasIndex.ts](../../src/state/useCanvasIndex.ts) | The store and the graph index ([chapter 05](05-state-controller-and-storage.md)) |
| [src/kernel/protocol/nodeUi.ts](../../src/kernel/protocol/nodeUi.ts), [src/kernel/registry/nodeGeometry.ts](../../src/kernel/registry/nodeGeometry.ts) | The card contract and its pure geometry ([chapter 04](04-the-kernel.md)) |
| [src/styles.css](../../src/styles.css) | The node shell section: `.ns`, the ring, `.ns-kind` and the kind glyphs, `.gen-bar`, `.port-ico`, `ns-pop`, `is-frameless`, `.txt-text` (the Virgil face), `lod-low`, `is-moving` and the plate |
| [scripts/perf/](../../scripts/perf/README.md) | The canvas gate: `canvas-bench.mjs`, `smoke.mjs`, `zoom-glitch.mjs`, `thresholds.json` (profile `A`), `out/baseline-v2.json`, `out/release.json` |
| [tests/flowCanvas.props.test.ts](../../tests/flowCanvas.props.test.ts), [canvasSelectors.gate.test.ts](../../tests/canvasSelectors.gate.test.ts), [nodeStandard.*.test.ts](../../tests/), [nodeGeometry.load.test.ts](../../tests/nodeGeometry.load.test.ts), [nodeLive.test.ts](../../tests/nodeLive.test.ts), [movingHint.test.ts](../../tests/movingHint.test.ts), [cardAt.test.ts](../../tests/cardAt.test.ts), [canvasMenus.test.ts](../../tests/canvasMenus.test.ts), [gestures.test.ts](../../tests/gestures.test.ts), [edgeRules.characterization.test.ts](../../tests/edgeRules.characterization.test.ts), [unknownNodeType.test.ts](../../tests/unknownNodeType.test.ts), [perfGate.test.ts](../../tests/perfGate.test.ts) | The pins |
| [docs/handbook/node-types.md](../../docs/handbook/node-types.md) | The platform reference for manifests, the card contract, the shell and the rule |

## Things that trip people up

- **A card is not in the DOM just because it is on the canvas.** Hit-test with `cardAt`, read sizes from the store; never `querySelector` a card to learn where it is.
- **React Flow re-measures a card every time it MOUNTS** — with culling, every time it scrolls into view — and keeps only the handles it finds in the DOM. A handle an edge uses that is not mounted makes the arrow vanish; that is why used ghosts are mounted as anchors. Re-check this on any React Flow upgrade.
- **Zoomed out below 0.25, React Flow holds no edges** (`NO_EDGES`). Code that needs the edges reads `canvasStore` or the graph index, never `getRf().getEdges()`; a box selection down there selects no arrows.
- **A new thing that moves the viewport** outside React Flow's own move events and the gesture engine must call `viewportMoveStarted()` / `viewportMoveEnded()` (lod.ts), or it moves without the one layer.
- **Keep `zoom-glitch.mjs`'s out-of-memory signals at 0.** A change to the moving hint, the plate or the cards' painting runs it at 2×, 2.5× and 3× scale; black flashes in the Inspector or the tab strip during a zoom mean GPU tiles run out.
- **Content looks soft for a moment while zooming.** That is the scaled layer; it rasters sharp 150 ms after the move. Never "fix" it with a permanent `will-change`.
- **The hint is off on purpose** on a software-composited page and on a window denser than 10 Mpx: there the canvas re-rasters while it moves. Read the Terminal's `canvas` line about compositing before chasing a slow pan there.
- **Never add a size literal to a creator.** Go through `createNode(type, pos, data)`; the manifest decides the box.
- **A card body shows nothing of its status, name or ports.** The shell draws them; a body that draws a `<Handle>` fails the grep test.
- **A still body that imports a store fails the still test.** Move the interactive part to the live body.
- **The still DOM budget is 16 elements with the shell.** A bar header with an icon already costs about 5; keep stills to one or two elements (a bitmap in one `<canvas>`, a pseudo-element for a mark).
- **Mounted cards never re-render on an LOD flip.** Do not subscribe a card to `canvasLod()`; only NodeShell's tile and FlowCanvas read it.
- **A hover check must move the pointer twice** after a viewport change (the first real move after a gesture is ignored by design); a probe that moves once never hovers.
- **Wheels do nothing / zoom instead of pan.** The engine in `useGestures.ts` owns them; a plain wheel zooms only in `mouse` mode. Read the "Last gesture" line in Settings.
- **Pinch is dead on a laptop.** Check `zoomHotkeysEnabled` AND the zoom guard; they go together.
- **The HUD says PROD or DEV.** Judge smoothness on the release build: dev at far zoom pays React's development checks on every mount. The first canvas open in a fresh browser profile is slower (one-time shader compiles).
- **Every member of a reference pile reports `isTop`** because all `zIndex` are 0; do not fix it with z-index — edges would vanish.
- **`interacting` ends the hover.** No clip starts during a pan or drag, and the first pointer move after a gesture is ignored by design.
- **Ctrl+Shift+anything may never arrive** while `zoomHotkeysEnabled` is on; prefer function keys or unclaimed chords.
- **Delete "does nothing".** `deleteKeyCode` is `null`; look at the canvas surface's bindings ([chapter 16](16-shortcuts-tests-and-styling.md)).
- **A `.nowheel` box keeps its scroll only while its card is selected.**
- **Colours in comments vs the theme.** The tokens are neutral greys with a white accent; the one blue is `--port-active` on the ports, and the arrows are orange (`--media`) on purpose — do not "fix" either to match the other.
- **A generator does not go live on hover.** That is its `liveOn: ["select", "edit"]`; click it. A hover probe that expects a textarea on a generator is wrong.
- **A menu `<select>` inside a card.** The browser's popup ignores the theme and the card's `contain` clips it; open a `ChoiceMenu` through the card's popover.
- **A text label has no ports.** Nothing connects to it; `connectionVerdict` refuses the edge, and the note arrows of an older save are gone after the load (schema 14).

## Terms for the glossary

- **React Flow** — the `@xyflow/react` library that draws nodes and edges and reports pointer gestures; it never owns the node list.
- **card / node** — one box on the canvas; a node is `{ id, type, position, data, width, height }`.
- **handle / port** — the dot arrows attach to; its manifest description.
- **node shell** — the ONE component that draws every declared card from its manifest.
- **body** — what a card type draws inside the shell: a pure still body and an interactive live body.
- **still / live tier** — which body a card shows; live while dragged, edited, with a popover, selected (≤ 8) or hovered.
- **declared geometry** — a card's box, `measured` and `handles` computed from its manifest by `createNode.ts`.
- **legacy frame** — how an installed apiVersion-1 node type renders: its stored box, the shell's ring and ports, its component inside.
- **placeholder (I20)** — the card a node renders when its type has no manifest; data, box and arrows preserved.
- **culling** — mounting only the cards and arrows in view (`onlyRenderVisibleElements`).
- **tile** — a card mounted while the canvas is low: box, colour, port anchors.
- **port anchor** — a plain element carrying a handle's classes and data attributes, drawn on tiles instead of a `<Handle>`.
- **ghost port** — a declared, inactive port; it keeps its slot and mounts only while an edge uses it.
- **LOD** — the `lod-low` class: below zoom 0.25 (until above 0.32) cards are tiles, no arrows, no dot grid.
- **settled zoom** — the zoom after a gesture ends; the LOD and the picture tiers read it.
- **compositor layer** — a finished picture of part of the page the GPU moves and scales without drawing it again.
- **moving hint** — `is-moving` on the React Flow root: the viewport is one GPU layer while it moves.
- **plate** — the hairline box around the whole graph painted while moving, so everything joins one layer.
- **tile budget** — `TILE_BUDGET_PX`, four 4K screens of GPU tiles: the most the moving layer may need.
- **drift bound** — `driftFor(window device px)`: how far the zoom may fall below the layer's own zoom before the layer is made again.
- **software compositing** — the browser blending layers on the CPU because no GPU is available; the moving hint stays off there.
- **`NO_EDGES`** — the empty edge list React Flow gets below the LOD threshold.
- **`cardAt`** — the hit test that finds the top card under a flow point from the store's boxes.
- **stable props** — the React Flow binding rule: nodes, edges, nodeTypes, `RF_STATIC` and one memoised tool object.
- **connection verdict** — the answer of the one rule: `{ valid, reason, kind, targetHandle, slot }`.
- **capacity** — how many arrows a port holds; a capacity-1 port evicts its previous occupant.
- **system port** — a kernel-owned port only result edges land on.
- **edge kind** — `ref`, `result`, `note` or `link`.
- **floating edge** — an arrow drawn between two cards' facing borders.
- **viewport** — the camera: `{ x, y, zoom }`; a move is never content.
- **gesture engine** — the one wheel / pinch owner plus the pure maths.
- **ViewportSmoother** — the target-and-ease zoom that moves by the clock.
- **hover intent** — 150 ms of stillness after a real pointer move, never mid-gesture; the one input of the live tier and the hover video.
- **hover slot** — `useApp.hover`, the one card allowed to play its clip inline.
- **pile** — cards collapsed on each other with a "× N" badge.
- **frame clone** — a per-generator duplicate of an image wired into a frame slot.
- **copy scope** — what Ctrl+C takes: `nodes`, `upstream`, or `upstream+results`.
- **veil** — the loading screen while a canvas opens.
- **zoom pill** — the zoom buttons and the four cursor tools (Select, Hand, Zoom, Text) at the canvas's bottom right.
- **text label** — the `text` card: free handwritten text (Virgil), no frame, no header, no ports; placed by the T tool, a pane double-click, the dock or the pane menu through `canvas.addTextNote`.
- **kind mark** — `.ns-kind`, the glyph of a media card's kind in its picture's corner; `cardKind` / `data-kind` is the same word on every card.
- **LOD glyph** — the kind's glyph a zoomed-out tile draws over its colour (`.ns-card[data-kind]::after`).
- **settings bar** — `.gen-bar`, the generator's bottom row of settings.
- **port icon** — `.port-ico`, a port's declared icon drawn outside the card beside the dot.
- **node menu** — a plugin's rows in a card's right-click menu (`ctx.nodeMenus.add`).
- **`bcv:card-drop`** — the DOM event fired when a card is released over the strip.
- **zoom guard** — the wheel half (`installZoomGuard`) and the key half (the key router's capture step C2) that keep the UI from zooming.
- **canvas JSON** — the `bcv-canvas` file a canvas exports to and imports from.
