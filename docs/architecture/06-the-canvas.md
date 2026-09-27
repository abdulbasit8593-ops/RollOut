# 6. The canvas: React Flow, cards, arrows, gestures and performance

## Purpose

The canvas is the thinking and generating brain of the app. The user drops videos and images on it, adds generators (a *generator* is a card that asks a provider such as Google Flow for new images or clips), wires media into generators with arrows, runs them, and sees the results appear as new cards next to the generator. While clips are still generating, the user makes quick on-the-spot edits right there: a *sequence card* (a small multi-track timeline living on the canvas) and the *strip* under the canvas (the selected clip's own timeline). Every serious cut happens in the Studio; the canvas is where ideas are laid out and material is made.

Three things must be true at once. The picture must never lag, even with twenty videos on screen — performance is the core requirement. Everything the user can do must be a *command* (one named action with a checked parameter schema), so an agent can do it too. And a plugin must be able to add its own kind of card without the canvas learning its name.

We achieve this with one drawing library and one owner of the data. *React Flow* (the `@xyflow/react` package) draws nodes, edges, the dotted background and handles the pointer; it never owns the list of nodes — our `canvasStore` does, and React Flow only *asks* for changes. Every node type is a *manifest* (a small JSON description of its ports and how to draw it) kept in a kernel registry; React Flow's component table is generated from that registry, and a type nobody registered renders a data-preserving placeholder instead of crashing. One rulebook, `connectionVerdict`, decides which handles may be connected, computed from the manifests. One gesture engine owns the mouse wheel and trackpad so a scroll pans, a pinch zooms about the cursor, and the zoom eases by the clock. And a short list of performance rules — one hover video, no blur filters on cards, no heavy component subscribed to the node array, a loading veil while a canvas opens — keeps a populated canvas smooth.

## Words you need

| Term | Meaning |
| --- | --- |
| React Flow | The library (`@xyflow/react`) that draws nodes and edges on a pannable, zoomable surface and reports pointer gestures back to us. |
| node / card | One box on the canvas. "Node" is React Flow's word (`{ id, type, position, data }`); "card" is what the user sees. |
| edge / arrow | A line between two handles. "Edge" is React Flow's word; the user sees an arrow. |
| handle / port | A dot on a card's border that arrows attach to. "Handle" is the DOM element; "port" is its description in a manifest (id, data type, direction, capacity). |
| data type | What flows through a port: `image`, `video`, `audio`, `annotation`, and unions such as `media` (image or video). |
| union | A data type that stands for several concrete ones (`media` = image or video). A source must resolve past a union; a port may accept one. |
| manifest | A plain JSON description of a node type: its ports, its starting data, agent text, and the name of the React component that draws it. |
| registry | The kernel module that holds manifests and answers questions about them (`src/kernel/registry/`). It never imports React. |
| component table | The object React Flow's `nodeTypes` prop reads: type id → React component, generated from the registry. |
| placeholder (I20) | The card a node renders when its type has no manifest (its plugin is off): data and arrows preserved, nothing crashes. |
| viewport | Where the camera is: `{ x, y, zoom }`. `zoom` 1 = 100 %. |
| flow coordinates | Positions in the canvas's own space (a node's `position`). Screen pixels become flow coordinates through `screenToFlowPosition`. |
| LOD | Level of detail. Below zoom 0.28 media cards stop drawing pictures and become flat rectangles in their average colour. |
| gesture engine | The one wheel / pinch listener (`useGestures.ts`) plus the pure maths (`gestures.ts`) that turn a scroll into a pan and a pinch into a smoothed zoom. |
| smoother | `ViewportSmoother`: zoom requests move a target; each frame the shown viewport eases toward it by the clock. |
| snapshot | An undo checkpoint of `{ nodes, edges }`. One user action = one snapshot. |
| capacity | How many arrows a port holds: `1` (a frame slot) or `"many"`. |
| predicate | A small yes/no function a port names by id when JSON cannot express its rule (a video reference is legal only on some models). |
| system port | A kernel-owned port (`system: true`): a generator's `out`, a result card's `in`. Only the kernel writes result edges on it. |
| pile | Several cards collapsed on top of each other with a "× N" badge — a reference pile beside a generator, or a result batch. |
| poster | A card's still picture (1280 px JPEG stored under a poster key); a video card's face when not hovered. |
| average colour | `data.avgColor`, computed by the probe; the flat rectangle at low zoom and the fallback when a picture fails. |
| decoder | The scarce browser resource behind a mounted `<video>`. Rule: at most one hover video on the canvas. |
| hover slot | `useApp.hover` — the ONE card allowed to play its clip inline right now. |
| veil | The loading screen over the canvas while a canvas opens (`CanvasVeil`). |
| HUD | The debug overlay (F8) with fps, `busy`, long tasks and named slow spans. |
| context menu | The right-click menu (`ContextMenu.tsx`); a *flyout* is a submenu; a *hint* is the dimmed shortcut at a row's right edge. |
| copy scope | What Ctrl+C takes along: the nodes only, plus their ancestors (upstream), or plus the results they made. |
| MediaHandle | A small record saying where bytes live (`{ src: "blob", key }` or a path). Cards and events carry handles, never bytes. |
| strip | The Studio's timeline panel under the canvas (`canvas-bottom` slot), showing the selected clip's own sequence. |
| provider | A plugin that talks to a generation service; its generators are cards built by the gen-kit factory. |
| dispatch / command | `dispatch("canvas.connect", params)` — the one door for a user-initiated change; the bus validates the params. |

## How it works

### The big picture

```text
 BrollCanvasApp.tsx ── <ReactFlowProvider> ─────────────────────────────────────────────┐
 │  .canvas-stage (a column)                                                              │
 │    .canvas-stage-main                                                                  │
 │      FlowCanvas.tsx ── <LodProvider> (ONE zoom subscriber → a boolean context)         │
 │        <ReactFlow nodes edges nodeTypes edgeTypes onNodesChange onConnect …>           │
 │           nodeTypes = nodeTypesTable()           ◄── kernel node-type registry          │
 │             "asset"          → AssetNode           (core manifest)                      │
 │             "genImage/genVideo" → GenImageNode / GenVideoNode                           │
 │             "flow.imageGen/videoGen" → ImageGenNode / VideoGenNode (gen-kit factory)    │
 │             "text"           → TextNode                                                 │
 │             "py.audio/transcribe/transcript", "seq.sequence" → plugin components       │
 │             default          → UnknownNode (I20)                                        │
 │           edgeTypes = { flow: FlowEdge }                                                │
 │           isValidConnection ← edgeRules.ts ← connectionVerdict (registry)               │
 │           <Background dots> <ZoomControls> <ZoomToolOverlay when Z>                     │
 │        <PromptAppendModal/> <EmptyHint/>                                                │
 │      CanvasVeil (while a canvas opens)                                                  │
 │      DockBar (tools + manifest dock buttons)                                            │
 │    PluginPanels slot="canvas-bottom" (the Studio's strip)                               │
 │  ContextMenu (one for the whole app)                                                    │
 └────────────────────────────────────────────────────────────────────────────────────────┘
        ▲ reads nodes / edges / viewport            │ onNodesChange / onEdgesChange (per pointer move)
        │                                            ▼ dispatch("canvas.connect") → store.onConnect
    canvasStore.ts  ◄── edgeRules.buildEdgeForConnection, capacityConflicts
        ▲ mutate({snapshot:false}) / updateNodeData (background patches)
    gen-kit/genFeature.ts (piles, columns — chapter 10), controller.ts (open, ingest, autosave)
    rfInstance.ts: getRf() lets commands call fitView / setViewport / screenToFlowPosition
```

React Flow is a magnetic whiteboard with a camera on rails. We do not let the whiteboard keep the list of what is on it: the list lives in `canvasStore`. When the user moves a card, React Flow phones the store ("node X moved"), the store updates its array, and the whiteboard redraws from the array.

### What FlowCanvas hands React Flow

[FlowCanvas.tsx](../../src/canvas/FlowCanvas.tsx) is the wiring. The props, and why each is set:

| Prop | Value | Why |
| --- | --- | --- |
| `nodes`, `edges` | from `useCanvas` | the store owns the data |
| `onNodesChange`, `onEdgesChange` | the store's handlers | React Flow asks; `applyNodeChanges` applies (per pointer move — exempt from dispatch by design) |
| `onConnect` | `dispatch("canvas.connect", c)` | a hand-drawn arrow is a user action, so it is a command |
| `nodeTypes` | `nodeTypesTable()` via `useSyncExternalStore` | generated from the registry; a plugin registering a type updates it live |
| `edgeTypes` | `{ flow: FlowEdge }`, `defaultEdgeOptions={{ type: "flow" }}` | one edge component for every arrow |
| `isValidConnection` | `edgeRules.isValidConnection` | the handle lights up only when the rulebook says yes |
| `selectionMode` | `Partial` | a box select takes cards it touches, not only cards it contains |
| `multiSelectionKeyCode` | `"Shift"` | Shift-click adds to the selection |
| `deleteKeyCode` | `null`, `disableKeyboardA11y` | Delete goes through our keymap so undo stays clean |
| `snapToGrid` | `[16, 16]` | cards land on a grid |
| `panOnDrag` | hand tool or held Space → `true`; else `[1, 2]` | the left button box-selects; middle and right buttons pan |
| `selectionOnDrag`, `nodesDraggable` | off while the hand or zoom tool is on | the hand pans, the zoom overlay takes the pointer |
| `panOnScroll`, `zoomOnScroll` | `false` | the gesture engine owns every wheel |
| `zoomOnPinch` | `true` | touch-screen pinches go through d3's touch path, not wheels |
| `zoomOnDoubleClick` | `false` | a card's double click opens the Inspector |
| `minZoom`, `maxZoom` | `MIN_ZOOM` 0.05, `MAX_ZOOM` 4 | shared with the view commands; posters are 1280 px, so 4× is where cards stop looking sharp |
| `onInit` | `setRf(rf)`; restore the stored viewport | commands outside React reach the camera through `getRf()` |
| `onMoveStart / onMoveEnd` | the `interacting` flag; `setViewport` once | skipped while the gesture engine is active (it fires these per frame) |
| `onNodeDragStart / onSelectionDragStart` | one `snapshot()` | one drag = one undo step |
| `onNodeDragStop` | the strip and sequence-card drop tests | a card released over the strip or a sequence card joins it and stays where it was |

There is no minimap. The zoom pill (`ZoomControls`) at the bottom right dispatches `view.zoomOut`, `view.zoomTo { zoom: 1 }`, `view.zoomIn`, `view.fitAll`. The `EmptyHint` invites a drop on a blank canvas. The `PromptAppendModal` is the "Append to prompts…" batch dialog.

### The component table and the I20 placeholder

The kernel registry ([nodeTypes.ts](../../src/kernel/registry/nodeTypes.ts)) holds manifests; the host-side table ([nodeComponents.ts](../../src/canvas/nodeComponents.ts)) maps the `ui.component` NAME in each manifest to a React component. The kernel never sees React, which is why the two live apart. `nodeTypesTable()` rebuilds only when a manifest or a component changes and always seats `default: UnknownNode`. React Flow uses `default` for any type absent from the table, so a node whose plugin is disabled renders [UnknownNode.tsx](../../src/canvas/nodes/UnknownNode.tsx): the type id, a sentence, a button that dispatches `view.set { view: "settings" }`, and generic hidden handles (`out`, `ref`, `in`, `frameFirst`, `frameLast`) so its stored arrows keep drawing. Its data, position, size and edges are untouched; re-enabling the plugin restores the real card at the next table build. The rulebook refuses NEW connections to an unknown type.

`registerNodeType` validates hard: every port's data type must be registered, port ids must be unique per direction, `defaultInPort` must name an in-port. The same manifest twice is a no-op (hot reload); a different manifest under a taken id is refused unless `{ replace: true }`; an alias (an old id that resolves to a new one for one schema version) may never collide with a live id. `onNodeTypesChanged` is what the host table subscribes to, so a plugin arming its types from `activate()` reaches React Flow.

### The cards

Every non-text card renders `NoteAnchor` (a top target handle `note`) and `NoteBadge` (the sticky icon when notes are attached) from [noteBits.tsx](../../src/canvas/nodes/noteBits.tsx). Every media card reads `LodContext` and draws `.asset-lod` in its average colour when zoomed far out. Every picture goes through [PosterImg.tsx](../../src/canvas/nodes/PosterImg.tsx), which swaps in the average-colour rectangle on a decode error and calls `onFail` — never the browser's broken-image glyph.

| Type id | Component | Handles | What it shows |
| --- | --- | --- | --- |
| `asset` | [AssetNode.tsx](../../src/canvas/nodes/AssetNode.tsx) | `note` (top in), `out` (right, resolves to image / video / audio from `data.kind`) | `processing` spinner · `ready` poster (a disk image shows itself, the poster is only its placeholder) · `error` card. Flags: uploaded / session / dup; duration; like; the stack count. A hovered ready video mounts one muted looping `<video>`; an audio asset draws `AudioTile` (the waveform, lit while the Inspector plays it). |
| `genImage` | [GenImageNode.tsx](../../src/canvas/nodes/GenImageNode.tsx) | `note`, `in` (left, system), `out` (right) | Status from `genStatusPresentation` (queued / generating / failed / cancelled / ready) with a cancel ✕ that dispatches `run.cancel`; ready: the graded poster, "generated", like, fullscreen (`media.fullscreen`), the pick check (`gen.togglePick`). `dimmed` greys an unpicked sibling. |
| `genVideo` | [GenVideoNode.tsx](../../src/canvas/nodes/GenVideoNode.tsx) | same as `genImage` | Same, plus the duration badge and the hover video. The clip's URL is resolved only while hovered (`useMediaUrl(hovered ? handle : null)`); a poster that fails to decode asks `repairVideoPoster`. |
| `flow.imageGen` | [ImageGenNode.tsx](../../src/canvas/nodes/ImageGenNode.tsx) | `note`, `ref` (left, image, many; a click uploads references), `out` (right, system) | The machine: a prompt box (typing `@` offers the attached references by name), Run (`gen.run`), the pill (batch ×N, the model picker fed by the active provider's catalog, aspect, the prompt library, copy, delete). Every control dispatches `canvas.setNodeParams` or `canvas.commitPrompt`. |
| `flow.videoGen` | [VideoGenNode.tsx](../../src/canvas/nodes/VideoGenNode.tsx) | `note`, `ref` (media, many, predicate), `frameFirst` / `frameLast` (image, capacity 1), `out` (system) | The same machine plus duration and a Frames ⇄ Ingredients toggle. Handles that do not apply to the mode are `ghost`; a filled slot lights. A mode change calls `updateNodeInternals` so the handles are re-measured. |
| `text` | [TextNode.tsx](../../src/canvas/nodes/TextNode.tsx) | `note-out` (right source, annotation) | A sticky note; its textarea writes `updateNodeData` as it is typed. Drag from its edge onto any card to attach it. |
| `py.audio` | [PyAudioNode.tsx](../../src/plugins/python-models/nodes/PyAudioNode.tsx) | `in` (video, 1), `out` (audio) | A clip's sound: the source's bytes mirrored (a reference, never a copy), a large waveform lit while the Inspector plays it, volume / mute badges. |
| `py.transcribe` | [PyTranscribeNode.tsx](../../src/plugins/python-models/nodes/PyTranscribeNode.tsx) | `in` (`sound` = audio or video, 1), `out` (transcript, system) | A fixed-height machine: model / language / vocals fields (`py.setParams`), a status box, Run (`gen.run` → the plugin's executor). |
| `py.transcript` | [PyTranscriptNode.tsx](../../src/plugins/python-models/nodes/PyTranscriptNode.tsx) | `in` (transcript, system), `out` (video) | A VIDEO card (mirrored media fields + `words[]`): poster, hover preview, the word timeline under the picture with the spoken word lit. |
| `seq.sequence` | [SequenceNode.tsx](../../src/plugins/sequence-node/SequenceNode.tsx) | `in` (video, many; the default in-port), `out` (sequence) | Up to five clip posters fanned like a deck, name, length, clip and track counts, a CURRENT ring while the strip shows it. Double-click → `seq.setCurrent`. A video wired into `in` joins the sequence (`seq.addTo`, fired from `canvas.edgeCreated`). |

The generator manifests are not written by hand: [gen-kit/nodeTypes.ts](../../src/plugins/gen-kit/nodeTypes.ts) builds `<namespace>.imageGen` / `<namespace>.videoGen` from the provider's `models.json` — a `ref` port only when some model takes references, frame slots only when some model takes frames, `defaultInPort: "ref"` on the video generator, and the dock button that dispatches `canvas.addGenerator`. The predicate `<namespace>.videoRefsAllowed` says a video may enter `ref` only when the selected model's capabilities allow video references and the node is in Ingredients mode. Core code names generator types through `generatorTypeId()`, never a literal.

### Data types, ports and the one connection rule

Core data types live in [dataTypes.ts](../../src/canvas/dataTypes.ts): `image`, `video`, `media` (accepts image, video), `audio`, `asset` (accepts image, video, audio — an asset card's `out` port resolves to one of them from `data.kind`), `annotation`. Plugins add theirs through `ctx.dataTypes.register`: `sound` (audio or video) and `transcript` from python-models, `sequence` from sequence-node. `compatible(target, source)` is true when the ids are equal or the target's union lists the source. `resolvePortType(port, data)` reads `data[fromData]` and accepts it only when it names the port's own type or one of its union members — an asset with no `kind` stays `asset`, and an unresolved union source is refused outright.

`connectionVerdict(source, target, targetHandle, sourceHandle?)` in the registry is the ONE rule. Read top to bottom; the first "no" wins:

1. Both nodes exist and differ.
2. Both types are registered.
3. The source's out port: the named handle (which must exist) or the first non-system out port. A system out port is refused.
4. The source type resolves (`resolveType`); a union that did not resolve is refused ("set data.kind").
5. An `annotation` source attaches to any target with an annotation in-port and always docks at `note`. Kind `note`.
6. Otherwise the handle is `targetHandle ?? defaultInPort`; none → "needs a target handle".
7. The port exists, is not `system`, accepts the source type, and its predicate (if any) says yes.
8. Kind `ref`; the edge carries the port's `slot` (`frameFirst` → `first`).

`capacityConflicts(edge, edges, targetType)` answers `{ duplicate, evict }`: `duplicate` when the same source, target, kind and resolved target port already exist (the store ignores the arrow; `canvas.connect` answers "Already wired"), `evict` = every previous occupant of a capacity-1 port. Callers decide when: the gen-kit's `onEdgeCreated` listener evicts inside its microtask so the store's one snapshot covers both the new arrow and the eviction; `frameAssign` evicts synchronously and also deletes the evicted clone it made.

Mode-gating (which video-generator handles glow in Frames vs Ingredients) is a UI affordance in `VideoGenNode`, not a rule — programmatic wiring stays mode-agnostic. The full grid of every source × target × handle is pinned in [edgeRules.characterization.test.ts](../../tests/edgeRules.characterization.test.ts). An agent reads the same rules through `nodes.describe`.

### Edges and arrows

[edgeRules.ts](../../src/canvas/edgeRules.ts) turns a verdict into an edge: `buildEdgeForConnection` (a user's arrow: `{ kind: "ref", slot, deletable: true, tone: "normal" }` or `{ kind: "note" }`), `refEdge` (a system-made reference: uploads, spawned generators, frame assignment) and `resultEdge` (generator `out` → result `in`, `kind: "result"`, not deletable). `FlowEdgeData.kind` is one of:

| Kind | Who writes it | Drawn as |
| --- | --- | --- |
| `ref` | the user, `refEdge` | a bezier; a "First frame" / "Last frame" tag when it has a slot; a mid-point ✕ (`canvas.deleteEdge`) |
| `result` | the kernel when a run finishes | a bezier; no ✕; `tone` accent for a picked take, dim for an unpicked one; "× N" while its batch is a pile |
| `note` | a text note | a straight dashed line in the note colour |
| `link` | nothing today — the migration stamps it on documents from an earlier schema | a bezier; copy scopes still walk it as ancestry |

[FlowEdge.tsx](../../src/canvas/edges/FlowEdge.tsx) draws a *floating* path between the two cards' facing borders, computed from the nodes' positions and measured sizes, so an arrow is immune to a handle whose coordinates React Flow has not resolved. Colours come from theme tokens through `cssToken()` because an SVG stroke cannot read `var(--x)`. Every edge touching a selected card lights up (`neighborSelected`).

**The arrows rule.** React Flow drops an edge created in the same tick as its card and never retries, because the card's handles are not measured yet. FlowCanvas therefore keeps the set of known ids; for every node that APPEARS it calls `updateNodeInternals(fresh)` on the next two frames and then `refreshEdges()` (the store remaps the edge array, which makes React Flow revalidate). A second effect calls `refreshEdges()` whenever the count of measured nodes grows. Helpers that insert a card and its arrow in one `mutate` — `spawnGens`, `frameAssign`, the gen-kit's `insertBatch` — also schedule `refreshEdges()` on the next frame. Node `zIndex` stays 0: a node's z-index leaks onto its edges and hides them, so piles order by array position instead.

**Copy scopes.** [copyScopes.ts](../../src/canvas/copyScopes.ts) is pure set arithmetic: `nodes` = the selection; `upstream` = plus every ancestor by a reverse walk over `ref`, `link` and `result` edges (a result card cannot be re-made without its generator); `upstream+results` = plus every result reachable forward. `note` edges are never followed. [clipboard.ts](../../src/canvas/clipboard.ts) captures both the scoped selection and the whole connected workflow; Ctrl+V pastes at the mouse (`mouseTracker.ts`) and, when the two readings differ, asks which one. Ids are regenerated, `genId` / `batchId` links are remapped when their owner came along and dropped otherwise, handles are shared — bytes are never copied.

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

The viewport is `{ x, y, zoom }`. Writing it to the store (`setViewport`) does NOT bump `rev`: a pan is not a content change, so it triggers no `canvas.changed`, no autosave burst; the save scheduler saves the viewport on its own slow rule (`VIEWPORT_MS`, 8 s after the last move, never mid-gesture). `view.zoomAt` and `view.zoomToRect` are the zoom tool's two gestures as commands; `view.fitAll`, `view.zoomToSelection`, `view.zoomIn / Out / To` are the pill's and the keys'.

### The gesture engine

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
 ViewportSmoother.zoomBy / panBy  → requestAnimationFrame(frame)
   frame(dt): zoom eases in log space by 1 − e^(−dt/τ), τ = 70 ms; pans are instant
   rf.setViewport(vp) per frame; `interacting` held; released 160 ms past the last event
   the store's viewport written ONCE at the end (a background value, never a snapshot)
```

[useGestures.ts](../../src/canvas/useGestures.ts) is the DOM half; [gestures.ts](../../src/canvas/gestures.ts) is the pure half that [gestures.test.ts](../../tests/gestures.test.ts) pins. What a plain wheel does comes from the SETTING (`kernel.canvasInput`): `auto` and `trackpad` pan, only an explicit `mouse` makes a plain wheel zoom. The device classifier in [canvasInput.ts](../../src/canvas/canvasInput.ts) (a notch is a whole ±100 / ±120 on Y in pixel mode; a trackpad sends small, fractional, two-axis deltas; a majority of four opinions) only labels the Settings card — it never decides the wheel's meaning. `normalizeDelta` turns line / page modes into pixels and caps one event at ±400. A wheel notch is one `ZOOM_STEP` (×1.2, up to three per fast spin); a pinch follows its own delta (`exp(−dy × 0.01 × speed)`). `kernel.smoothZoom` switches the easing off; `kernel.zoomSpeed` is slow / normal / fast (×0.6 / ×1 / ×1.6). `useGestureDiag` records the last gesture in words so Settings → Canvas navigation can show why a laptop's pinch never arrives.

Two settings must stay together: `zoomHotkeysEnabled: true` in [tauri.conf.json](../../src-tauri/tauri.conf.json) (WebView2 swallows touchpad pinches otherwise) and `installZoomGuard()` (called once by the app shell), which prevents Ctrl + wheel outside the canvas and Ctrl + / − / 0 so the UI itself never zooms. Turning either off alone breaks pinch or lets the whole window scale.

### Tools, selection and keys

The tool is `useApp.tool`: `select` (V), `hand` (H, or hold Space — the hold blurs a focused dock button so the pane owns the drag), `zoom` (Z). [ZoomToolOverlay.tsx](../../src/canvas/ZoomToolOverlay.tsx) sits above the cards while Z is on: a click dispatches `view.zoomAt { factor: 2 }`, Alt + click `0.5`, a drag of at least 4 px draws a box and dispatches `view.zoomToRect`. `tool.set` is the command behind all three.

Selection is React Flow's: a click sends a `select` change through `onNodesChange`; the store marks `selected` (this bumps `rev` but never snapshots). ONE ring: `.react-flow__node.selected` draws an outline — no per-type rings. Shift-click is a true toggle: a capture-phase `pointerdown` listener records the selection ahead of React Flow's own handling, and `onNodeClick` sets `selected = !was`. A box select with more than one card re-asserts `nodesSelectionActive` on every selection change, because React Flow clears its box on node clicks. A single click on a media card dispatches `inspector.reveal { sub: false }` (the preview alone); a double click `inspector.reveal { sub: true }` and opens the strip (`studio.toggleCanvasTimeline { open: true }`). A click on a stacked card expands its pile (`gen.expandStack`); a click on a dimmed result re-collapses its batch (`gen.recollapseBatch`).

`view.revealNode { nodeId }` (and `nav.focusNode` from the Navigator) set `useApp.pendingFocus`; FlowCanvas finds the node, selects it without a snapshot and glides the camera to it (`fitView` with `maxZoom: 1`). An id that is not on the open canvas clears the stamp with a toast.

The keys live in [keymap.ts](../../src/shortcuts/keymap.ts) (the fixed table the `?` cheatsheet renders) and `KEY_ACTIONS` (the rebindable layer, Settings-editable): F / Shift+1 fit, Shift+2 zoom to selection, Shift+0 / Ctrl+0 100 %, + / − zoom steps, arrows nudge 1 px (Shift 10 px) through `canvas.nudgeSelection` — presses within 600 ms share one undo step — Delete, Ctrl+A, Ctrl+D duplicate, Ctrl+Z / Ctrl+Shift+Z through `history.undo / redo` (the undo-provider registry: the canvas on the canvas, the timeline on the Studio tab), Ctrl+C / Ctrl+V copy / paste, Shift+F fullscreen, Shift+S screenshot, Ctrl+B the left dock, Ctrl+R the strip (a plugin key), F8 the HUD (on every tab, ahead of the text-field gate), Ctrl+Space `view.focusWorkflow` — checked ahead of the hold-to-pan Space branch, which swallows every Space. `isEditableTarget` treats a slider or a checkbox as NOT typing, so Ctrl+Z works straight from a slider drag. Never bind an app chord to a Chromium / Edge accelerator (Ctrl+Shift+D never reached the page while `zoomHotkeysEnabled` is on).

### The context menu and the plugins' rows

Anything opens the menu with `useApp.openCtxMenu({ x, y, items })`; [ContextMenu.tsx](../../src/canvas/ContextMenu.tsx) draws it. It measures itself once mounted and moves up / left so every row stays inside the window (`clampToWindow`, 8 px margin); a menu taller than the window scrolls. A flyout is a portal fixed at its row's edge, opening to the left when the right side has no room, with a 140 ms leave grace. A label such as "Split here (Ctrl+B)" is split by [menuHint.ts](../../src/canvas/menuHint.ts) into the label and a dimmed `kbd` hint at the right edge; an explicit `hint` wins.

A card's right-click assembles, in order: pile rows (Expand pile; Delete unselected for a dimmed pile); Send to Library for a ready video or audio card (the kernel pool's `isReadyVideo` / `isReadyAudio`); the active provider's doors by `hasCommand` / `commandTitle` only (`flow.uploadMedia` for a ready image without a provider ref, `flow.pickDownload` when the card carries `provider.mediaId`) — core never spells a provider name; the *scope* = the selection ∪ the clicked card; the python-models rows (`py.extractAudio`, `py.transcribeVideos`) by `hasCommand`; the grade rows (`adjust.copy`, `adjust.paste` onto every selected media card); every plugin's rows through `nodeMenuItems` from the ui registry ([ui.ts](../../src/kernel/registry/ui.ts) — `registerNodeMenu` / `ctx.nodeMenus.add`, sorted by `order`, the sequence card's "Edit in sequence ▸" flyout lives there); the batch rows when a generator is in scope (quantity, duration, models and aspects read from the active provider's catalog, Append to prompts…, Set start / end frame, Run all); "→ Video gen · START / END frame / ingredient" for image assets (`gen.spawnFrameGenerators`, `gen.spawnIngredientGenerators`); Show run (when the result carries a `runId`) and Re-run for result cards; Delete. A selection-box right-click gets the batch, audio, grade and delete rows; an edge gets Delete connection; the pane gets Add text note at the click point.

### Drops: OS files, JSON, the dock, the strip, sequence cards

OS file drops arrive through `listenForOsFileDrops` (in Tauri the coordinates are physical pixels divided by `devicePixelRatio`). A `.json` file is read and dispatched as `workspace.importCanvasJson` (the canvas loads under a NEW id); every other file goes to `canvas.ingestFiles` at `screenToFlowPosition(client)`, which places placeholders in a grid centred on the drop point ([gridPlace.ts](../../src/media/gridPlace.ts)) and lets the probe queue fill them in. A placeholder is born `kind: "video"` and corrected by the probe (C12) — never hand-build one.

Dock buttons are pointer drags with a ghost ([dockDrag.ts](../../src/canvas/dockDrag.ts)), because Tauri's OS drop handler swallows HTML5 drag events inside WebView2 on Windows; the drop dispatches the item's command with `pos` added. The dock ([DockBar.tsx](../../src/canvas/DockBar.tsx), [dockItems.ts](../../src/canvas/dockItems.ts)) holds the three cursor tools and otherwise renders ONLY the manifests' `ui.dock` declarations, reshaped by the user's `kernel.dockItems` layout.

A card dragged and released over the strip: `onNodeDragStop` tests the pointer against the lanes' BOX (`.canvas-tl-open .tl-lanes`) — the dragged card sits under the pointer, so `elementFromPoint` would never see the lanes — restores the card's position without a snapshot and fires the DOM `CustomEvent` `bcv:card-drop { nodeIds, x, y }`; the Studio's [CanvasTimelinePanel.tsx](../../src/plugins/studio/CanvasTimelinePanel.tsx) listens and feeds its drop sink. Core never imports the plugin. A card released over another card that carries `data.sequenceId` (duck-typed, never the type id) is restored and joins that sequence through `seq.addTo` — offered only while `hasCommand("seq.addTo")`.

### Piles, placeBeside, frameAssign, spawnGens

A *pile* is a set of cards collapsed on top of each other: result cards of one batch (`data.batchId`) or reference cards feeding one generator. [stackInfo.ts](../../src/canvas/stackInfo.ts) answers each card "am I in a pile, how big, am I on top" with a shallow-compared selector; the top card wears the "× N" badge and the pile's one visible edge shows `countLabel`. Which cards pile, dim (`curateBatch` greys unpicked siblings once a take is picked; liked cards never pile) and where columns go is [chapter 10](10-generation.md)'s (the gen-kit's `genFeature.ts` with the pure maths in [autoLayout.ts](../../src/canvas/autoLayout.ts)). No automatic layout pass runs when a generation settles.

[placeBeside.ts](../../src/canvas/placeBeside.ts) puts a new media card right of an existing one, in the same band, past anything already there — a quality download from a provider lands in front of its source, a screenshot beside its clip — as one undo step. [frameAssign.ts](../../src/canvas/frameAssign.ts) gives each selected video generator its own `frameClone` duplicate of the chosen image wired into `frameFirst` / `frameLast` (or as an ingredient), evicts the slot's previous occupant and deletes the clone it made, so one popular frame never fans a dozen arrows across the canvas. [spawnGens.ts](../../src/canvas/spawnGens.ts) creates generators FROM images: one video generator per image with that image as first / last frame, or ingredient generators (one fed by all, or one each) born in Ingredients mode with `defaultGenData` — [chapter 10](10-generation.md) owns what happens when they run.

### Hover previews and the one-decoder rule (I17)

`useApp.hover` holds ONE `nodeId`. A ready video card sets it on mouse enter (never while `interacting`, never when stacked, never at low detail) and only that card mounts a `<video>` — muted, autoplay, loop, the RAW clip (the poster is graded, the hover clip is not). Images never preview on hover. `setInteracting(true)` clears the hover, so no clip plays during a pan or a drag. Each mount reports to the slot registry through [useVideoSlot.ts](../../src/media/useVideoSlot.ts) (`acquireVideoSlot("canvas.hover")` in [videoSlots.ts](../../src/kernel/media/videoSlots.ts)); the rule-6 list in [mediaPlane.test.ts](../../tests/mediaPlane.test.ts) names every file allowed to mount one. The Inspector's `MediaView` does not yield to a hover — unmounting the preview restarted the clip on every mouse-over — so a hover may briefly be a second decoder; it yields only to the fullscreen viewer and to a hidden canvas tab.

### Performance rules and the debug counters

- **Never subscribe a heavy component to `s.nodes`.** A drag replaces the array every frame. Select ids as a joined string (`selIdsJoined`, `idsJoined` in FlowCanvas; `NoteBadge` joins note texts with a record separator) or one card's `data`; `useStackInfo` and the generators' `refNames` use `useShallow`. A selector that returns a fresh object every call loops React.
- **No `backdrop-filter` on anything a card repeats** (twenty blurred buttons re-blurred the canvas on every pan frame). No permanent `will-change` on `.react-flow__viewport` (its compositor layer made Chrome composite every card overlapping it, and the Layerize of that squashing chain cost every pan after a zoom); `.react-flow__node { contain: layout style }` (layout never leaks out; handles still paint outside).
- **A card resolves its clip's blob URL only while hovered.** Opening every card's blob at mount was the 8 fps.
- **One hover video; posters through `PosterImg`;** a missing or undecodable poster is repaired in place ([repairPoster.ts](../../src/media/repairPoster.ts): a sweep on `canvas.opened`, and `onFail` from a card) — a poster is never left empty.
- **LOD below 0.28** ([LodContext.tsx](../../src/canvas/LodContext.tsx)): ONE component subscribes to the zoom and hands a boolean down through context; two thousand cards do not each watch the viewport. A flip is named in the HUD (`perf.span("lod flip: …")`) because it re-mounts every picture.
- **The veil.** Opening a populated canvas is one long main-thread task (read, mount every card, measure for the arrows). The controller sets `useApp.canvasOpening` at the switch and clears it two frames past `loadDoc`; [CanvasVeil.tsx](../../src/canvas/CanvasVeil.tsx) draws a loading screen instead of a frozen picture. `perf.span("canvas.loadDoc")` and `"canvas.open (wall)"` name the cost.
- **A viewport move does not bump `rev`;** `canvas.changed` is throttled to ~10 / s per canvas (a drag fires `onNodesChange` per pointer move); the stores call `perf.count("storeUpdates")`.
- **Never give `document.body` a class a component uses for itself.** The strip's own class is `canvas-tl-open`; the body class is `has-canvas-timeline` (the body sized itself to 300 px otherwise).
- **Read the HUD's `busy` cell BEFORE guessing at a lag:** it is the worst lateness of a 100 ms heartbeat in the last second — high busy means JavaScript, layout or paint is the bottleneck (read the "slowest 10s" spans); low busy with a low fps means the GPU / compositor is ([chapter 15](15-settings-terminal-processes-docs-hub-and-the-debug-hud.md) owns the HUD).
- Cards are `memo`; the `nodeTypes` table keeps its identity until a registration changes (a new object would remount every card). `onlyRenderVisibleElements` is not used — it hitches while panning.

### The canvas as one JSON file

[canvasJson.ts](../../src/canvas/canvasJson.ts) is pure. `packCanvasJson(doc)` writes `{ format: "bcv-canvas", version: 1, exportedAt, app, canvas }`; `canvasJsonFileName(name)` proposes `<name>.bcv-canvas.json`; `parseCanvasJson(text)` shape-checks (nodes, edges, an id) and refuses a document saved by a newer schema. `workspace.exportCanvasJson` (the JSON button on the canvas tab bar) and `workspace.importCanvasJson` (a `.json` dropped on the canvas) are the commands; an import gives the canvas a NEW id. The bytes of blob-backed cards (generated clips) are NOT in the file — they stay in this machine's blob store — so a re-import on the same machine plays them and a file carried elsewhere shows those cards with their bytes missing; path-backed uploads point at their files.

### Life of a pinch on a trackpad

1. Chromium delivers the pinch as a `wheel` event with `ctrlKey` set and a small fractional `deltaY`. The capture-phase listener on `.react-flow` sees it first; d3-zoom never runs.
2. The target is not a `.nowheel` box (or it is, but the card is not selected), so the event is prevented and stopped.
3. `wheelIntent` → `{ kind: "zoom", factor: exp(−dy × 0.01 × speed), source: "pinch" }`; `describeIntent` writes the diagnostic sentence.
4. `begin()`: the first event of a gesture creates a `ViewportSmoother` from React Flow's viewport and sets `interacting` (the hover video unmounts). `zoomBy(factor, cursor)` rebases the anchor on the cursor's flow point and moves the target zoom.
5. `frame(dt)`: the shown zoom eases toward the target in log space (so ×2 and ×½ take the same time); `rf.setViewport(vp)` per frame; `LodProvider` flips the boolean if 0.28 is crossed.
6. 160 ms past the last event, once the ease has settled, `finish()` writes the viewport to the store once (no `rev`) and releases `interacting`. The controller saves the viewport 8 s later.

### Life of a hand-drawn arrow (image card → video generator, first frame)

1. The user drags from the image card's `out` handle. `onConnectStart` sees a non-text source and does nothing.
2. Over each handle React Flow asks `isValidConnection` → `connectionVerdict`: the asset's `out` resolves to `image`; `frameFirst` is an `image` port, capacity 1, no predicate — valid, the handle lights.
3. On release React Flow calls `onConnect` → `dispatch("canvas.connect", conn)`. The command re-checks the verdict (a REJECTED error names the reason), checks `duplicate`, then calls the store's `onConnect`.
4. `buildEdgeForConnection` makes `{ kind: "ref", slot: "first", deletable: true, tone: "normal" }`; the store takes ONE snapshot, appends the edge, bumps `rev`, queues `onEdgeCreated` listeners in a microtask, then emits `canvas.edgeCreated`.
5. The gen-kit listener evicts the slot's previous occupant with `{ snapshot: false }` — one Ctrl+Z undoes both.
6. `FlowEdge` draws the arrow with a "First frame" tag; `VideoGenNode`'s slot lights.

### Life of a card that appears (an Audio card inserted by a plugin)

1. A plugin's command adds a node and its edge in one `mutate`. React Flow mounts the card but drops the edge — the handles are unmeasured.
2. FlowCanvas's `idsJoined` selector sees a new id. Next frame: `updateNodeInternals([id])`; the frame following: `updateNodeInternals([id])` again, then `refreshEdges()`.
3. The store remaps the edge array; React Flow revalidates and draws the arrow. The `measuredCount` effect fires a second `refreshEdges()` as a belt and braces.

### Life of a canvas open

1. `openCanvas(id)` sets `canvasOpening` to the canvas's name; `CanvasVeil` covers `.canvas-stage-main`.
2. The document is read and migrated; `loadDoc` swaps the store's contents (history cleared, `rev` 0); `getRf()?.setViewport(doc.viewport)` restores the camera; `canvas.opened` is emitted (the poster repair sweep listens).
3. Every card mounts and is measured; the arrows rule runs for every id.
4. Two frames later the veil clears and `perf.span("canvas.open (wall)")` records the whole cost.

## Decisions

### Rendering and the component table

| Decision | Why | What we rejected |
| --- | --- | --- |
| React Flow draws; `canvasStore` owns the node and edge arrays; React Flow only sends change requests. | One owner of the data means one place for undo, autosave and events. | Letting React Flow keep uncontrolled state (two copies that drift). |
| The `nodeTypes` table is generated from the kernel registry and rebuilt through `onNodeTypesChanged`. | A plugin registering a type from `activate()` must reach React Flow; a hand-written table would hide it. | A static table in FlowCanvas; invalidating only from the plugin context path (a provider armed from `activate()` rendered as placeholders while Settings said "active"). |
| The table always seats `default: UnknownNode` (I20). | A canvas must never crash or lose work because a plugin is missing. | Filtering out unknown nodes (they would vanish and their edges with them); throwing. |
| The placeholder carries generic hidden handles for `out`, `ref`, `in`, `frameFirst`, `frameLast`. | Stored edges into a placeholder must keep drawing; without a handle React Flow drops them. | A handle-less placeholder (a hidden generator's result arrows disappeared). |
| The kernel stores React components as opaque values; the host maps `ui.component` names to components. | The kernel folder never imports React (it runs in Node tests). | Manifests that import components. |
| The generator manifests are built by the gen-kit factory from the provider's catalog, with a namespaced predicate. | A new provider ships zero React to get working generators; two providers never clobber each other's rule. | Hand-written generator manifests per provider; one global `videoRefsAllowed`. |
| Every card picture renders through `PosterImg` with the average-colour fallback. | A broken-image glyph on a card is a bug the user sees; the flat rectangle already exists for LOD. | Bare `<img>` tags. |
| A disk image shows itself; its poster is only the placeholder while the file decodes. | A thumbnail of an image the user dropped looks worse than the image. | Always the poster. |
| Cards share `--radius-card`; `.react-flow__node.selected` is the ONE selection ring. | The wrapper, the card and the LOD rectangle must square off identically; per-type rings drifted. | Per-type rings and radii. |
| No minimap. | The user does not want one; the manifests' `minimapColor` stays for a later one. | React Flow's `MiniMap`. |
| `onlyRenderVisibleElements` is off. | It hitches while panning; LOD is the zoom-out saving instead. | Virtualising the node list. |
| `genStatusPresentation` is the one pure status → presentation function shared by both result cards. | Adding a status word without a branch fails `tsc`; two cards never disagree. | Inline switches in each card. |
| `displayName(node)` is the one derived name (`data.name`, else the prompt's first words, else parent + n, else the file name). | The Inspector, fullscreen, the Navigator and `graph.get` must agree on a card's name. | Per-surface `data.name ?? …` chains. |

### Ports and arrows

| Decision | Why | What we rejected |
| --- | --- | --- |
| Connection legality is DATA: manifests declare ports, `connectionVerdict` computes the answer. | Agents (`nodes.describe`), the Docs Hub and plugins read the same rules that run. | `if (type === "…")` rulebooks. |
| Kernel-owned ports (`system: true`) refuse hand-drawn and agent connections; only `resultEdge` writes on them. | A user or agent must never fake a result. | Trusting callers. |
| A union source must resolve to a concrete type or is refused. | An asset with no `kind` is not yet known to be an image or a video. | Guessing. |
| A text note attaches to any node with a note port and always docks at `note`; never to another note, itself or a missing node. | Notes are commentary, not data flow; a dangling note edge is garbage. | Building the edge wherever the pointer dropped. |
| Notes are forgiving: a drop anywhere ON a card attaches (`onConnectEnd` hit-tests `.react-flow__node`). | Hitting a 10 px anchor is hard. | Requiring the anchor. |
| Capacity lives in one place (`capacityConflicts`), keyed on the RESOLVED target port. | A handle-less edge and an explicit one on the same port must agree; frame slots hold one image. | Per-caller duplicate checks. |
| The slot eviction runs inside the `onEdgeCreated` microtask with `{ snapshot: false }`. | The store's one snapshot must cover both the new arrow and the eviction — one Ctrl+Z. | A second snapshot. |
| Mode-gating is a UI affordance in `VideoGenNode`, never a rule. | Programmatic wiring must work whatever mode the card shows. | Refusing frame edges in Ingredients mode. |
| `FlowEdge` draws a floating path between facing borders. | An arrow must survive a handle whose coordinates React Flow has not resolved (the arrows-vanishing bug). | Handle-anchored paths only. |
| Edge colours come from theme tokens through `cssToken()`. | An SVG stroke cannot read `var(--x)`; the theme must still apply. | Hard-coded colours. |
| The ONE arrows rule: every node that appears gets `updateNodeInternals` on two frames, then `refreshEdges()`. | React Flow drops an edge created in the same tick as its card and never retries. | Per-feature workarounds (each inserter nudging React Flow its own way). |
| Node `zIndex` stays 0; piles order by array position. | A node's z-index leaks onto its edges and hides them. | z-index cascades. |
| Copy scopes walk `ref`, `link` and `result` edges backwards, never `note`. | A result card cannot be re-made without its generator; a note pinned to a card is commentary, not lineage. | Copying the selection only; following every edge. |
| A paste regenerates ids, remaps `genId` / `batchId` when the owner came along, and shares media handles. | Bytes are never copied (I11); orphaned owner links would point at nothing. | Deep-copying bytes. |

### Gestures, tools and keys

| Decision | Why | What we rejected |
| --- | --- | --- |
| ONE capture-phase wheel listener on `.react-flow` owns scroll and pinch; React Flow's `zoomOnScroll` / `panOnScroll` are off, `zoomOnPinch` stays for touch screens. | Figma's semantics and a smoothed zoom need one owner; d3-zoom's wheel path is instant and per-library. | Tuning React Flow's props (no smoothing, two owners). |
| The zoom eases by the CLOCK (`1 − e^(−dt/τ)`, τ = 70 ms) in log space; pans are instant. | The same feel on a 30 Hz laptop and a 120 Hz desktop; a per-frame lerp runs twice as fast at 120 Hz; a lagging pan feels broken. | Frame-count lerps; inertia. |
| What a plain wheel does comes from the SETTING (`auto` = pans); the device classifier only labels the Settings card. | A touchpad scroll can arrive as whole ±100 notches; a guess that says "mouse" turns every pan into a zoom. Figma pans on a plain scroll on every device. | Tuning classifier thresholds (another laptop breaks it again). |
| `zoomHotkeysEnabled: true` in tauri.conf.json AND `installZoomGuard()` — never one without the other. | WebView2 swallows touchpad pinches when its pinch zoom is off; with it on, the page must stop the UI from zooming. | A Rust hook setting `IsPinchZoomEnabled` (new dependencies). |
| A `.nowheel` box keeps its scroll only for a floating picker or a SELECTED card. | A two-finger pan that crossed a generator's prompt stopped dead as the prompt scrolled. | Every `.nowheel` box wins. |
| The store's viewport is written ONCE at the end of a gesture and never bumps `rev`; the controller saves it on an 8 s timer. | The autosave toast fired every two seconds while panning. | Saving the viewport with the document on every pan. |
| The zoom range is 0.05–4, shared by the engine and the view commands. | Posters are 1280 px; 4× is where cards stop looking sharp. | Figma's 2 %–25 600 %. |
| Z is Figma's zoom tool (click ×2, Alt + click ×0.5, drag = fit the box) dispatching `view.zoomAt` / `view.zoomToRect`. | An agent has the same reach (I18); the canvas copies Figma's controls so a designer's hands already know them. | Keeping Z = zoom to selection. |
| Arrow nudges within 600 ms share one undo step. | Holding an arrow is one gesture (I19). | A snapshot per press. |
| Ctrl+Space = `view.focusWorkflow`, checked ahead of the hold-to-pan Space branch. | The Space branch swallows every Space; the chord closes every panel and fits the graph. | Another chord. |
| Ctrl+Z goes through `history.undo` and the undo-provider registry. | A surface with its own history (the timeline) needs the same key; wiring a key straight to `canvas.undo` would undo the wrong thing. | The timeline listening for Ctrl+Z itself. |
| F8 is the HUD's key and toggles on every tab ahead of the text-field gate. | Ctrl+Shift+D never reached the page — WebView2 keeps the browser's accelerator chords while `zoomHotkeysEnabled` is on. | Another Ctrl chord. |
| A slider or checkbox is not "typing" (`isEditableTarget`). | Ctrl+Z must work straight from a slider drag. | Treating every input as editable. |
| Dock drags and card drops are pointer-based with a ghost, never HTML5 drag events. | Tauri's OS drop handler swallows HTML5 drag events inside WebView2 on Windows, and we need it for real file paths. | HTML5 drag-and-drop; turning `dragDropEnabled` off. |

### Selection, menus and drops

| Decision | Why | What we rejected |
| --- | --- | --- |
| Selection changes bump `rev` but never snapshot. | A click is not an edit; undo must not stop at selections. | Snapshotting selection. |
| Shift-click is a true toggle decided from a capture-phase pre-selection. | Whatever React Flow did with the multi-select key, the user gets add-or-remove. | Trusting React Flow's toggle. |
| A single click on a media card = the Inspector's preview alone; a double click = with its subpanel and the strip; no card double-click opens fullscreen. | The Inspector is the player; fullscreen is the preview's own double click, Shift+F or the card's button. | Double-click = fullscreen. |
| The right-click menu is assembled in one place, with the scope = selection ∪ clicked card. | Every card type agrees on the rows; batch rows act on the whole selection. | Per-card menus. |
| Plugins add rows through `ctx.nodeMenus.add` (a registry), never a type literal in FlowCanvas. | A contribution, never a branch — the rule every UI surface follows (tabs, panels, Inspector sections, menus). | `hasCommand` checks for every plugin row. |
| Provider doors and python-models rows are offered by `commandTitle()` / `hasCommand()` only. | Core never spells a provider or plugin name (I15). | Literal labels. |
| Result cards offer "Show run" only when they carry a `runId`. | A card made without run provenance has nothing to show. | Hiding the row for all. |
| The menu clamps itself inside the window; flyouts are portals at the row's edge, opening left when the right side has no room. | A menu near the bottom or right edge ran off the screen with its last rows unreachable; inside the menu a flyout was clipped by the scroll box. | Letting the browser clip. |
| Menu shortcuts are `hint`s drawn dim at the row's right edge; `splitHint` lifts a trailing "(Ctrl+X)". | One look tells the shortcut; the label stays short. | Shortcuts inside labels. |
| A card dropped on the strip is a DOM `CustomEvent` (`bcv:card-drop`) hit-tested against the lanes' BOX; the card stays where it was. | Core must not import the plugin's drop sink; the dragged card itself hides the lanes from `elementFromPoint`. | Core importing `poolDrag`; leaving the card over the strip. |
| A card dropped on a sequence card joins it, duck-typed on `data.sequenceId` and dispatched by name (`seq.addTo`). | The canvas knows no plugin type ids. | Comparing the type id. |
| A `.json` dropped on the canvas imports a canvas under a NEW id; media files ingest at the drop point in a grid. | One drop surface, two file kinds; an imported canvas must never overwrite an existing one. | A separate import dialog. |
| Placeholders are born `kind: "video"` and corrected by the probe. | The probe decides what a file is; nothing else may hand-build one (C12). | Guessing from the extension. |

### Performance

| Decision | Why | What we rejected |
| --- | --- | --- |
| No heavy component subscribes to `s.nodes`; ids are selected as a joined string or one card's `data`. | A drag replaces the array every frame; a fresh-array selector loops React. | Object selectors. |
| LOD below 0.28 with ONE zoom subscriber (`LodProvider`) handing a boolean down. | Two thousand cards must not each watch the viewport. | Per-card `useViewport`. |
| No `backdrop-filter` on anything a card repeats; no permanent `will-change` on the viewport; `contain: layout style` on nodes. | Twenty blurred buttons re-blurred the whole canvas every pan frame; a viewport layer made Chrome composite every overlapping card (an Overlap squashing chain whose Layerize dominated a pan after a zoom; without it every bench scenario ran faster, GPU and no-GPU); a card's layout must not leak out. | Glass buttons on cards; `will-change: transform` on the viewport. |
| A generated-video card resolves its clip's blob URL only while hovered. | Every card opened its clip's blob at mount — the 8 fps canvas. | A card-size thumbnail LRU (kept as the next step if the HUD still shows GPU time). |
| ONE hover video (`useApp.hover`); the hover clip is the RAW clip. | Decoders are scarce (I9, I17); leasing the grade renderer to hover cards would steal it from the Inspector on every mouse-over. | A floating hover preview; graded hover clips. |
| A canvas open shows a veil until two frames past the cards' mount. | Opening a populated canvas is one long task; a loading screen beats a frozen picture. | Mounting cards in chunks per frame (arrows would come late); `onlyRenderVisibleElements`. |
| `canvas.changed` is throttled to ~10 / s per canvas; the stores count into the HUD. | A drag fires per pointer move; subscribers and the Terminal must never see every change. | Per-change events. |
| Posters are repaired in place on canvas open and on a failed decode, one attempt per card per session. | A poster is never left empty; the sweep is cheap. | A "fix thumbnails" button. |
| The HUD's `busy` cell tells JavaScript-bound from GPU-bound. | The populated-canvas case must be read, not guessed. | React's `Profiler` (a no-op in production builds). |
| The body class is `has-canvas-timeline`, never the strip's own `canvas-tl-open`. | A class shared with a component sized the app to 300 px. | Reusing component classes on the body. |
| No layout pass runs when a generation settles. | A layout pass under the user's hands moved cards they were arranging. | A settle-time auto-layout; a rearrange button. |

### Data

| Decision | Why | What we rejected |
| --- | --- | --- |
| A canvas exports and imports as ONE JSON file (`bcv-canvas`, version 1) without blob bytes. | A file is easy to share and diff; bytes belong to the blob store and can be gigabytes. | Bundling bytes. |
| `parseCanvasJson` refuses a document from a newer schema and repairs missing fields. | An older app cannot migrate forward; a hand-edited file should still load. | Rejecting anything imperfect. |
| Media travels as handles on cards and in events, never as bytes. | Bytes are written once (I11); events must be serialisable. | Blobs in node data. |
| A poster is shared across duplicated canvases; deleting a canvas never deletes posters. | Any future garbage collection must ref-count across canvas, library, prompts and studio first (C13). | Per-canvas posters. |

## Rules that must hold

- **I9 / I17** — at most one hover `<video>` on the canvas (`useApp.hover`), one fullscreen, one Inspector preview; every `<video>` mount site reports a slot; LOD flat rectangles below 0.28; one WebGL grade renderer app-wide.
- **I11 / I16** — cards carry MediaHandles and keys, never bytes; a paste shares handles; graded posters are an in-memory LRU, never the blob store.
- **I12 / I18** — every user-initiated change dispatches a command. Exempt by design: `onNodesChange` / `onEdgesChange` / `setViewport` per pointer move, selection-only mutates, `hydrateAsset`, status `updateNodeData`, layout `mutate({ snapshot: false })`.
- **I5 / I19** — one drag = one snapshot at `onNodeDragStart` / `onSelectionDragStart`; nudges within 600 ms share one; background patches never snapshot.
- **I15** — nothing provider-specific in the canvas: labels come from `commandTitle()`, doors from `hasCommand()`, generator ids from `generatorTypeId()`.
- **I20** — an unknown node type renders `UnknownNode` with its data and arrows preserved; the rulebook refuses new connections to it.
- **C3** — FlowCanvas unmounts at the project gate and clears `getRf()`; commands guard with `getRf()?.` and `availableWhen: "canvasOpen"`.
- **C6** — selection bumps `rev`; `selectAll` does not; rename is not undoable.
- **C8** — a same-tick node + edge insert needs the arrows rule (`updateNodeInternals` ×2 then `refreshEdges`); `zIndex` stays 0.
- **C9** — `onNodesChange` fires per pointer move; subscribers throttle; the Terminal never logs per-change events.
- **C10 / C11** — Tauri drop coordinates are physical pixels ÷ `devicePixelRatio`; HTML5 drag-and-drop is dead in-app on Windows — new drags are pointer-based.
- **C12 / C13** — never hand-build an asset placeholder; posters are shared and never deleted with a canvas.
- **C19** — `CanvasDoc` embeds React Flow's node and edge types; a React Flow upgrade is a data decision.
- **C20** — a tab id is read from the manifest, never compared as a literal.
- The `zoomHotkeysEnabled` + `installZoomGuard()` pair stays together ([gestures.test.ts](../../tests/gestures.test.ts) pins it).
- The dock renders only `ui.dock` declarations plus the three tools ([dock.characterization.test.ts](../../tests/dock.characterization.test.ts) greps for a node entry).

The ledgers live verbatim in [invariants.md](../../.claude/skills/bcv-kernel/references/invariants.md) and [corner-cases.md](../../.claude/skills/bcv-kernel/references/corner-cases.md).

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src/canvas/FlowCanvas.tsx](../../src/canvas/FlowCanvas.tsx) | The wiring: React Flow props, the arrows rule, selection, clicks, the right-click menus, OS and JSON drops, the strip / sequence-card drop tests, the zoom pill |
| [src/canvas/nodeComponents.ts](../../src/canvas/nodeComponents.ts) | The live name → component table with `default: UnknownNode` |
| [src/canvas/nodeManifests.ts](../../src/canvas/nodeManifests.ts) | The core manifests: `asset`, `genImage`, `genVideo`, `text` |
| [src/canvas/dataTypes.ts](../../src/canvas/dataTypes.ts) | The core data types: image, video, media, audio, asset, annotation |
| [src/canvas/edgeRules.ts](../../src/canvas/edgeRules.ts) | `isValidConnection`, `verdictFor`, `buildEdgeForConnection`, `refEdge`, `resultEdge` |
| [src/canvas/edges/FlowEdge.tsx](../../src/canvas/edges/FlowEdge.tsx) | The one edge component: floating paths, tones, tags, the ✕, "× N" |
| [src/canvas/LodContext.tsx](../../src/canvas/LodContext.tsx) | `LOD_THRESHOLD` 0.28 and the one zoom subscriber |
| [src/canvas/nodes/](../../src/canvas/nodes/) | `AssetNode`, `AudioTile`, `GenImageNode`, `GenVideoNode`, `ImageGenNode`, `VideoGenNode`, `TextNode`, `UnknownNode`, `PosterImg`, `noteBits`, `genStatus`, `GenStatusIcon` |
| [src/canvas/useGestures.ts](../../src/canvas/useGestures.ts) | The one wheel / WebKit-gesture listener, the rAF loop, the diagnostics, `installZoomGuard` |
| [src/canvas/gestures.ts](../../src/canvas/gestures.ts) | Pure: `wheelIntent`, `zoomAround`, `ViewportSmoother`, the zoom range and speeds |
| [src/canvas/canvasInput.ts](../../src/canvas/canvasInput.ts) | `kernel.canvasInput`, the wheel classifier (a label only), `wheelMode()` |
| [src/canvas/ZoomToolOverlay.tsx](../../src/canvas/ZoomToolOverlay.tsx) | The Z tool: click, Alt + click, drag a box |
| [src/canvas/ContextMenu.tsx](../../src/canvas/ContextMenu.tsx) | The app-wide right-click menu: `clampToWindow`, flyout portals, hints |
| [src/canvas/menuHint.ts](../../src/canvas/menuHint.ts) | `splitHint` — a trailing "(Ctrl+X)" becomes the row's hint |
| [src/canvas/clipboard.ts](../../src/canvas/clipboard.ts), [copyScopes.ts](../../src/canvas/copyScopes.ts) | Ctrl+C / Ctrl+V with scopes and the whole-workflow reading |
| [src/canvas/canvasJson.ts](../../src/canvas/canvasJson.ts) | `packCanvasJson`, `parseCanvasJson`, `canvasJsonFileName` |
| [src/canvas/stackInfo.ts](../../src/canvas/stackInfo.ts) | "Am I in a pile, how big, am I on top" |
| [src/canvas/placeBeside.ts](../../src/canvas/placeBeside.ts) | A new card right of its source, past anything in the band |
| [src/canvas/frameAssign.ts](../../src/canvas/frameAssign.ts) | Per-generator frame clones wired into slots, with eviction |
| [src/canvas/spawnGens.ts](../../src/canvas/spawnGens.ts) | Generators spawned from images (frames / ingredients) |
| [src/canvas/autoLayout.ts](../../src/canvas/autoLayout.ts) | Pure column and pile maths the gen-kit calls ([chapter 10](10-generation.md)) |
| [src/canvas/displayName.ts](../../src/canvas/displayName.ts) | The one derived name of a node |
| [src/canvas/rfInstance.ts](../../src/canvas/rfInstance.ts), [mouseTracker.ts](../../src/canvas/mouseTracker.ts) | The camera handle for non-component code; where the mouse last was |
| [src/canvas/CanvasVeil.tsx](../../src/canvas/CanvasVeil.tsx), [EmptyHint.tsx](../../src/canvas/EmptyHint.tsx) | The loading veil; the blank-canvas invitation |
| [src/canvas/DockBar.tsx](../../src/canvas/DockBar.tsx), [dockItems.ts](../../src/canvas/dockItems.ts), [dockDrag.ts](../../src/canvas/dockDrag.ts), [dockSettings.tsx](../../src/canvas/dockSettings.tsx) | The bottom dock: tools + manifest buttons, the user's layout, pointer drags |
| [src/canvas/navSettings.tsx](../../src/canvas/navSettings.tsx) | Settings → Canvas navigation (input device, smoothing, speed, the last gesture) |
| [src/canvas/TabsBar.tsx](../../src/canvas/TabsBar.tsx), [TopBar.tsx](../../src/canvas/TopBar.tsx), [ToolsRail.tsx](../../src/canvas/ToolsRail.tsx), [StatusBar.tsx](../../src/canvas/StatusBar.tsx), [RenameBar.tsx](../../src/canvas/RenameBar.tsx), [Toasts.tsx](../../src/canvas/Toasts.tsx), [ModelPicker.tsx](../../src/canvas/ModelPicker.tsx), [LinesNav.tsx](../../src/canvas/LinesNav.tsx), [PluginSurfaces.tsx](../../src/canvas/PluginSurfaces.tsx) | The canvas chrome: tab strip (with the JSON export), top bar, right rail, corner readout, F2 rename, toasts, the model dropdown, the Lines panel body, the plugin tab / overlay / panel renderers |
| [src/kernel/registry/nodeTypes.ts](../../src/kernel/registry/nodeTypes.ts), [dataTypes.ts](../../src/kernel/registry/dataTypes.ts) | The registries: `registerNodeType`, `connectionVerdict`, `capacityConflicts`, `resolvePortType`, `describeNodeTypes`, `compatible` |
| [src/kernel/registry/ui.ts](../../src/kernel/registry/ui.ts) | `registerNodeMenu` / `nodeMenuItems`, panels (`canvas-bottom`), tabs, overlays |
| [src/kernel/protocol/manifests.ts](../../src/kernel/protocol/manifests.ts) | `NodeTypeManifestSchema`, `PortSpecSchema`, `DataTypeManifestSchema` (zod, strict) |
| [src/plugins/gen-kit/nodeTypes.ts](../../src/plugins/gen-kit/nodeTypes.ts) | The generator manifest factory and the namespaced video-ref predicate |
| [src/plugins/gen-kit/genFeature.ts](../../src/plugins/gen-kit/genFeature.ts) | Piles, columns, curation, the `onEdgeCreated` listener ([chapter 10](10-generation.md)) |
| [src/plugins/python-models/nodeTypes.ts](../../src/plugins/python-models/nodeTypes.ts), [nodes/](../../src/plugins/python-models/nodes/) | `sound` / `transcript` data types; the Audio, Transcribe and Word-timeline cards |
| [src/plugins/sequence-node/index.ts](../../src/plugins/sequence-node/index.ts), [SequenceNode.tsx](../../src/plugins/sequence-node/SequenceNode.tsx) | The `sequence` data type, the sequence card, its menu rows, the wire-to-join listener |
| [src/plugins/studio/CanvasTimelinePanel.tsx](../../src/plugins/studio/CanvasTimelinePanel.tsx) | The strip under the canvas and the `bcv:card-drop` sink |
| [src/state/canvasStore.ts](../../src/state/canvasStore.ts) | Nodes, edges, viewport, history, `onConnect`, `refreshEdges`, `loadDoc`, the throttled `canvas.changed` |
| [src/state/appStore.ts](../../src/state/appStore.ts) | `tool`, `spaceHeld`, `interacting`, `hover`, `ctxMenu`, `pendingFocus`, `canvasOpening` |
| [src/state/controller.ts](../../src/state/controller.ts) | `openCanvas` (the veil, the spans), ingest, the viewport save timer |
| [src/commands/defs/view.ts](../../src/commands/defs/view.ts), [canvas.ts](../../src/commands/defs/canvas.ts) | `view.*`, `tool.set`, `canvas.connect`, `canvas.nudgeSelection`, copy / paste, node params |
| [src/shortcuts/keymap.ts](../../src/shortcuts/keymap.ts), [useShortcuts.ts](../../src/shortcuts/useShortcuts.ts) | The fixed shortcut table, `KEY_ACTIONS`, `isEditableTarget`, the Space hold, the F8 and Ctrl+Space ordering |
| [src/media/useVideoSlot.ts](../../src/media/useVideoSlot.ts), [src/kernel/media/videoSlots.ts](../../src/kernel/media/videoSlots.ts) | Every mounted `<video>` reports a slot |
| [src/media/repairPoster.ts](../../src/media/repairPoster.ts), [gridPlace.ts](../../src/media/gridPlace.ts), [useMediaUrl.ts](../../src/media/useMediaUrl.ts), [posterUrls.ts](../../src/media/posterUrls.ts), [grade/useGradedPoster.ts](../../src/media/grade/useGradedPoster.ts) | Poster repair, the drop grid, handle → URL, poster key → URL, the graded-poster LRU hook |
| [src/debug/perf.ts](../../src/debug/perf.ts), [DebugHud.tsx](../../src/debug/DebugHud.tsx) | `perf.count`, `perf.span`, `PerfSampler.late`, the HUD ([chapter 15](15-settings-terminal-processes-docs-hub-and-the-debug-hud.md)) |
| [src/styles.css](../../src/styles.css) | `.react-flow__node` containment, the selection ring, `.asset-lod`, `.tool-hand`, `.zoom-tool-overlay`, `.ctx-menu`, `.canvas-veil` |
| [src-tauri/tauri.conf.json](../../src-tauri/tauri.conf.json) | `zoomHotkeysEnabled: true`, the maximized dark window |
| [tests/gestures.test.ts](../../tests/gestures.test.ts), [canvasInput.test.ts](../../tests/canvasInput.test.ts), [edgeRules.characterization.test.ts](../../tests/edgeRules.characterization.test.ts), [unknownNodeType.test.ts](../../tests/unknownNodeType.test.ts), [copyScopes.test.ts](../../tests/copyScopes.test.ts), [spawnGens.test.ts](../../tests/spawnGens.test.ts), [menuHint.test.ts](../../tests/menuHint.test.ts), [canvasEvents.test.ts](../../tests/canvasEvents.test.ts), [canvasHistory.test.ts](../../tests/canvasHistory.test.ts), [mediaPlane.test.ts](../../tests/mediaPlane.test.ts), [dock.characterization.test.ts](../../tests/dock.characterization.test.ts) | The pins: gesture maths and the source rules, the classifier, every connection cell, I20, scopes, spawns, hints, the throttled event, history, video slots, the dock |
| [docs/handbook/node-types.md](../../docs/handbook/node-types.md) | The handbook page on manifests, the rule and `nodes.describe` |

## Things that trip people up

- **Wheels do nothing / zoom instead of pan.** React Flow's own wheel handling is OFF; the engine in `useGestures.ts` owns it. A plain wheel zooms only when Settings → Canvas navigation says `mouse`. Read the "Last gesture" line there first.
- **Pinch is dead on a laptop.** Check `zoomHotkeysEnabled` in tauri.conf.json AND that `installZoomGuard()` runs; the two go together.
- **An arrow vanishes when a card and its edge are added together.** Follow the arrows rule: the store insert is fine, FlowCanvas re-measures every new id and remaps the edges; if you insert from a helper, also schedule `refreshEdges()` on the next frame.
- **A plugin's card renders as the placeholder while Settings says "active".** The component name in `ui.component` must be registered through `ctx.nodeTypes.register(manifest, { Name })`; the table logs an unknown name once per build.
- **`nodeTypes` must keep its identity.** A new object each render remounts every card; read `nodeTypesTable()` through `useSyncExternalStore`.
- **A selector that returns a fresh array or object loops React** ("Maximum update depth exceeded"). Return a primitive, a joined string, or wrap with `useShallow`.
- **Every member of a reference pile reports `isTop`** because all `zIndex` are 0; the "× N" badge is visible only on the card painted last (array order). Do not fix it with z-index — edges would vanish.
- **`interacting` clears the hover.** A card cannot start a hover video during a pan or a drag by design; the engine holds the flag for the whole gesture plus 160 ms.
- **Ctrl+Shift+anything may never arrive.** WebView2 keeps browser accelerators while `zoomHotkeysEnabled` is on. Prefer function keys or unclaimed chords.
- **Delete "does nothing".** `deleteKeyCode` is `null`; look at the keymap, not FlowCanvas.
- **`panOnDrag={[1, 2]}`** means a right-drag pans in select mode; a right-click without movement still opens the menu.
- **The hand tool also disables node dragging** — with the hand or the zoom tool on you cannot move cards.
- **Assets are born `kind: "video"`.** A dropped image is a "video" until the probe answers; never hand-build a placeholder or reason from the extension.
- **A `.nowheel` box keeps its scroll only while its card is selected.** A two-finger pan over an unselected generator's prompt pans the canvas.
- **A dropped `.json` is not a media file.** It imports a canvas; the name test is `.json`, the content decides for real.
- **`TextNode` writes the store directly** (`updateNodeData` per keystroke, no snapshot). It is one of the documented direct-write sites; do not copy the pattern for a new control — dispatch a command.
- **Colours in comments vs the theme.** Comments say "blue reference input"; the tokens are neutral greys with a white accent. Do not hunt for a blue.

## Terms for the glossary

- **React Flow** — the `@xyflow/react` library that draws nodes and edges and reports pointer gestures; it never owns the node list.
- **card / node** — one box on the canvas; a node is `{ id, type, position, data }`.
- **handle / port** — the dot arrows attach to; its manifest description (id, data type, direction, capacity).
- **data type** — what flows through a port (`image`, `video`, `audio`, `annotation`); a union (`media`, `asset`, `sound`) stands for several.
- **manifest** — a JSON description of a node type: ports, defaults, agent text, the component name.
- **component table** — React Flow's `nodeTypes` object, generated from the registry, with `default: UnknownNode`.
- **placeholder (I20)** — the card a node renders when its type has no manifest; data and arrows preserved.
- **connection verdict** — the answer of the one rule: `{ valid, reason, kind, targetHandle, slot }`.
- **capacity** — how many arrows a port holds (`1` or `"many"`); a capacity-1 port evicts its previous occupant.
- **system port** — a kernel-owned port only result edges land on.
- **edge kind** — `ref`, `result`, `note` or `link` in `FlowEdgeData.kind`.
- **floating edge** — an arrow drawn between two cards' facing borders, independent of handle coordinates.
- **the arrows rule** — every node that appears gets `updateNodeInternals` on two frames, then `refreshEdges()`.
- **viewport** — the camera: `{ x, y, zoom }`; a move never bumps `rev`.
- **flow coordinates** — the canvas's own space; `screenToFlowPosition` converts a screen pixel.
- **gesture engine** — the one wheel / pinch owner plus the pure maths; scroll pans, Ctrl + wheel and pinch zoom about the cursor.
- **ViewportSmoother** — the target-and-ease zoom that moves by the clock (τ = 70 ms), pans instantly, keeps the anchor still.
- **LOD** — level of detail; below zoom 0.28 media cards are flat rectangles in their average colour.
- **average colour** — `data.avgColor`, the probe's colour used for LOD and as the fallback picture.
- **hover slot** — `useApp.hover`, the one card allowed to play its clip inline.
- **video slot** — the registry entry every mounted `<video>` reports (`acquireVideoSlot`).
- **pile** — cards collapsed on each other with a "× N" badge (a result batch or a reference pile).
- **frame clone** — a per-generator duplicate of an image wired into a frame slot (`data.frameClone`).
- **copy scope** — what Ctrl+C takes: `nodes`, `upstream`, or `upstream+results`.
- **veil** — the loading screen over the canvas while a canvas opens.
- **busy** — the HUD cell: the worst lateness of a 100 ms heartbeat in the last second.
- **span** — a named cost the HUD lists in its "slowest 10s" row (`perf.span`).
- **node menu** — a plugin's rows in a card's right-click menu (`ctx.nodeMenus.add`).
- **hint** — the dimmed shortcut at a menu row's right edge.
- **flyout** — a submenu, drawn as a portal at its row's edge.
- **strip** — the Studio's timeline under the canvas (`canvas-bottom`), showing the selected clip's own sequence.
- **`bcv:card-drop`** — the DOM event FlowCanvas fires when a card is released over the strip.
- **zoom guard** — `installZoomGuard()`: the UI never zooms though the WebView's zoom hotkeys are on.
- **canvas JSON** — the `bcv-canvas` file a canvas exports to and imports from, without blob bytes.
