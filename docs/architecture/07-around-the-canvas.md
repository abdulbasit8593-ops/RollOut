# 7. Around the canvas: the tabs strip, the docks, the Inspector, menus and dialogs

## Purpose

The canvas ([chapter 6](06-the-canvas.md)) is a picture of cards. Everything *around* that picture is *chrome* (the frame of controls a program draws around its content): the bar of tabs at the top, the strip of canvas tabs under it, the zoom pill with the cursor tools, the dock of node buttons at the bottom, the left dock with the Navigator, the Inspector on the right, the strip under the canvas, the right-click menus, the card popovers, the dialogs, the toasts, the fullscreen viewer, the command palette and the shell bar at the very bottom. This chapter is about that chrome.

The goal is simple to state and hard to keep. The chrome must let a person **find** anything (a canvas, a card, a command), **see** the selected clip at full quality and **change** it quickly (a name, a tag, the speed, the colour). It must do all of that without ever becoming a second copy of the truth, and without ever slowing the canvas down: a panel that re-renders on every drag frame, a player that writes a store sixty times a second, or a hidden tab that re-measures 400 cards on the way back would each make the canvas stutter.

We achieve it with six rules that repeat in every file of this chapter.

1. **The shell renders registries.** Tabs, sidebar panels, Inspector sections, dock buttons, menu rows and key tables are *contributions* (entries that core or a plugin adds to a kernel list), read through `useSyncExternalStore`. The shell has no literal list of them.
2. **Every control dispatches a command** (I18). A tab click is `view.set`, a dock click is the manifest's command, a Navigator click is `nav.focusNode`, a slider's release is `speed.set`. What a person can click, an agent can dispatch.
3. **One gesture = one undo step** (I19). While a slider moves, its value lives in a transient override outside the store; only the release snapshots.
4. **Views, never copies, and never the whole graph.** The Navigator's tree, the dock's groups and the Inspector's sections are pure functions of registries and of the *graph index* (the derived facts of the open canvas, [chapter 5](05-state-controller-and-storage.md)); no panel subscribes to the node array.
5. **One owner per key event.** Every key belongs to the panel the user clicked last (its *surface*), Space belongs to the panel under the pointer, and an open popup owns its keys. Only one file listens to the keyboard.
6. **Time is a clock, not state.** The Inspector plays a clip through a *clock* (a plain signal object) that the strip and the waveforms read directly; nothing writes a store or renders React per video frame.

If the reader remembers nothing else: the chrome is a *view* of registries, of the graph index and of clocks, and it talks back only through the command bus.

## Words you need

| Term | Meaning |
| --- | --- |
| App shell | The one React tree in `BrollCanvasApp.tsx` that mounts the top bar, the canvas view, the plugin tabs, the overlays and the shell bar. |
| Registry | A kernel map of *contributions* (tabs, panels, sidebar panels, Inspector sections, node menus, key surfaces) with a version counter so React can subscribe with `useSyncExternalStore`. |
| Contribution | One entry a plugin or core adds to a registry: an id, an order, a React component the kernel stores as an opaque value. |
| Panel slot | Where a panel contribution renders: `canvas-right` (a column right of the canvas), `canvas-bottom` (a strip under the canvas), `shell-bottom` (a drawer above the shell bar, on every tab). |
| Tab (top bar) | A top-level view (Canvas, Studio, Library …) contributed to the tab registry; `useApp.view` holds its id as a string. |
| Canvas tab | One canvas of the project, shown in the strip under the top bar (`TabsBar`). |
| View host | `.view-host`, the box that holds the canvas view and the one visible plugin tab. |
| Hidden canvas | The canvas view while another tab shows: still mounted, still laid out at its real size, but invisible (`.canvas-view.is-hidden`). |
| `content-visibility` | A CSS property; `hidden` tells the browser to skip style, layout and paint for an element's contents. |
| Zoom pill | The rounded control at the canvas's bottom right: the four cursor tools, zoom out, the percentage, zoom in, fit. |
| Cursor tool | What the left mouse button does on the canvas: Select (V), Hand (H), Zoom (Z) or Text (T, a click places a text label) — `useApp.tool`. |
| Bottom dock | The pill of node buttons at the bottom of the canvas: one button per node type that declares `ui.dock` in its manifest. |
| Dock item | One such button, derived from a node-type manifest: icon, label, group, order, the command it dispatches, whether it can be dragged onto the canvas. |
| Left dock | The icon strip on the canvas's left plus ONE open panel from the `sidebarPanels` registry (Navigator, Lines & B-Rolls, Library, a plugin's). |
| Navigator | The first left-dock panel: the project, its canvases, and the open canvas's cards as a searchable tree. |
| Graph index | `canvasIndex` (src/state/canvasIndex.ts): the open canvas's derived facts per card, keys such as `selectedKey`, and the hooks panels read (`useCanvasKey`, `useNodeContent`, `useNavigatorModel`). |
| Selector | A pure function that turns store data into what a panel draws — the Navigator's `buildNavigator(nodes, edges)`. |
| Haystack | A row's lowercase search text (name + prompt + type + file name + a label's text), built once by the selector so the search never touches React. |
| Windowing | Rendering only the rows on screen (plus a band above and below) between two spacers, so a thousand rows scroll like ten. |
| Inspector | The core `canvas-right` panel that follows the canvas selection: the preview, a toolbar, the status pill and the sections that apply to the card. |
| Section | One block of the Inspector (a title + a component taking `{ nodeId }`) registered with an `appliesTo` rule; never a type check inside the panel. |
| `appliesTo` | A section's rule: `nodeTypes` (ids), `dataTypes` (the media the card carries, decided from its manifest), or a code `predicate`. |
| `mediaTypeOf` | The function that answers `image`, `video`, `audio` or `null` for a card from the resolved type of its manifest's out port. |
| MediaView | The ONE preview box: a fixed-aspect area showing the real image or the real clip, honouring trim, speed and the colour grade. |
| Status pill | The small label that says how a card is doing (Queued, Generating 40 %, Failed …), drawn by `StatusPill` from the run registry. |
| Live edit | The transient value of a slider while it is being dragged (`useLiveEdit`); the preview reads it, the store does not. |
| Clock | A plain object (`src/kernel/media/playClock.ts`) holding a playhead `t`, `playing`, `rate` and the id of the media it describes; readers draw from it imperatively. |
| Inspector clock | `clocks.inspector`: the clock the Inspector's preview drives while it plays. |
| Plugin preview | A component a plugin registers to take over the Inspector's preview area for its node types (the sequence card's player). |
| Strip | The Studio's timeline panel under the canvas (`canvas-bottom` slot): the selected card's own sequence, or a sequence card's document. |
| Key surface | A named region of the app that owns keys (`canvas`, `inspector`, `navigator`, `studio.strip`, `terminal.drawer` …); its root element carries `data-surface="<id>"`. |
| Active surface | The surface whose root received the last pointer press or focus; most keys go to it. |
| Modal | A popup that pushes its own key table on top of every surface while it is open (`useModal`): dialogs, the fullscreen viewer, the palette, the cheatsheet. |
| Popover | Floating chrome a card opens (a model picker, a menu) through `NodePopover`: one at a time, outside the card's box. |
| Context menu | The right-click menu any surface opens with `useApp.openCtxMenu({ x, y, items })`. |
| Hint | A shortcut drawn small and dim at a menu row's right edge. |
| Dialog | A popup from the one dialog system: a title, a body, and action buttons supplied by the caller. |
| Toast | A small transient message at the bottom, with at most one action button. |
| Fullscreen viewer | The overlay that shows one card's media over everything (`media.fullscreen`, Shift+F). |
| Command palette | The Ctrl+K list of every registered command. |
| Cheatsheet | The `?` overlay of keyboard shortcuts, grouped by the surfaces the user is in. |
| Shell bar | The slim bar at the very bottom of every tab: the Terminal's door, error counts, the last log line, the engine chip, the version. |

## How it works

### The skeleton

```text
.app-shell (a flex column)
├─ DebugHud (F8)
├─ TopBar              project chip · project-scope tabs · [spacer] · global tabs
├─ .view-host          the tab bodies (position: relative)
│   ├─ .canvas-view    ALWAYS mounted; under another tab it is .canvas-view.is-hidden (never display:none)
│   │   ├─ TabsBar     canvas tabs · + · JSON            (always mounted: the canvas never changes height)
│   │   └─ .canvas-wrap (a flex row)                      [ErrorBoundary "canvas"]
│   │       ├─ LeftDock      icon strip + ONE panel (sidebarPanels registry)   Navigator root: data-surface="navigator"
│   │       ├─ .canvas-stage (a column)
│   │       │   ├─ .canvas-stage-main  data-surface="canvas"
│   │       │   │     FlowCanvas · CanvasVeil · RenameBar · DockBar · ZoomControls (CursorTools inside) · StatusBar
│   │       │   │     (+ the NodePopover portal while a card has a popover open)
│   │       │   └─ panels of slot canvas-bottom   the Studio's strip (data-surface="studio.strip")
│   │       ├─ panels of slot canvas-right        the Inspector (.insp-group, data-surface="inspector"), then any plugin's
│   │       └─ ToolsRail     the Inspector button
│   └─ PluginTabs      the ONE visible non-canvas tab      [ErrorBoundary "tab"]
├─ PluginOverlays      every overlay, mounted once
├─ FullscreenOverlay
├─ panels of slot shell-bottom                    the Terminal drawer (data-surface="terminal.drawer")
└─ ShellBar
outside the shell: Cheatsheet · CommandPalette · Toasts · ContextMenu · DialogHost · BootSplash
```

`BrollCanvasApp` mounts this tree once a project is open. With no project open it mounts the project gate instead, still with the `shell-bottom` drawer, the shell bar, the palette and the toasts — so the Terminal and Ctrl+K work on the gate too. The canvas and the plugin tabs sit inside separate `ErrorBoundary`s: a render crash writes its stack to the Terminal and shows a "Reload this surface" card, while the shell bar and the drawer stay alive so the crash can be read.

The plugin surfaces are three small components in [PluginSurfaces.tsx](../../src/canvas/PluginSurfaces.tsx). `PluginTabs` renders only the tab whose id equals `useApp.view` (the canvas is the one surface that is always mounted). `PluginOverlays` renders every overlay once at shell level. `PluginPanels({ slot })` renders the panels of one slot. All three read the UI registry ([ui.ts](../../src/kernel/registry/ui.ts)) through `useSyncExternalStore`; the registry caches its sorted arrays until something registers or unregisters, so React sees stable references.

Two things are installed before React mounts, at module load of `BrollCanvasApp`: the core key surfaces (`armCoreSurfaces()`) with the one key listener (`installKeyRouter()`), and the wheel half of the zoom guard (`installZoomGuard()`). The order matters: listeners on the same target and phase run in the order they were added, and a child component's effect runs before the shell's, so a router added from a React hook could land after a panel's own listener and lose Space to it.

### The hidden canvas tab: the canvas keeps its size

The canvas is never unmounted while a project is open (I9). It keeps its React Flow instance, its drop listener, its pending focus and — just as important — its *size*. When another tab shows, `BrollCanvasApp` gives the canvas view the class `is-hidden`:

```text
.canvas-view.is-hidden {
  position: absolute; inset: 0;      the view-host's full box, under the tab that shows
  visibility: hidden;                nothing paints
  pointer-events: none;              nothing takes a click
  contain: strict;                   nothing inside affects layout outside
  content-visibility: hidden;        the browser skips style / layout / paint inside — LOAD-BEARING
}
```

Why not `display: none`? Because `display: none` takes the element out of layout: every mounted card's box becomes 0 × 0, and on the way back React Flow's resize observer re-measures every one of them in one long frame, and the pane lays out again. With the class, the React Flow pane keeps its real size on every tab, so a return re-measures nothing. The release bench pins it: returning from the Studio to a canvas of 400 cards re-measures **0** cards, and the first pan after the return runs at **164 fps** (`g_tab_return`).

Why is `content-visibility: hidden` load-bearing and not just a speed-up? React Flow writes an inline `visibility: visible` on every card it has measured and gives cards and ports `pointer-events: all`. Inline styles beat the parent's `visibility: hidden`, so without `content-visibility` the cards would paint over — and take clicks from — every tab that has no positioned panes of its own (Documents, Library, Settings …). The smoke check `tabs:no-paint-through` sweeps every tab for exactly this. As a bonus, while a background patch lands on the hidden canvas, the browser skips its style, layout and paint work entirely.

Three smaller rules keep the box steady:

- **TabsBar is always mounted** inside the canvas view. A strip that appeared and disappeared with the tab would change the height left for the canvas on every switch.
- **The strip under the canvas keeps its box off the canvas.** `CanvasTimelinePanel` renders an empty placeholder of its own height (`canvas-tl-open` 300 px or `canvas-tl-collapsed` 22 px) with no editor, no preview and no key surface — never `null`, which would grow the pane above it by 300 px and shrink it again on the way back.
- **`has-canvas-timeline` on the body follows the strip's `open` flag alone**, not "open and on the canvas", so the hidden canvas's dock is not re-laid out on every tab switch.

"Am I on the canvas?" is always `useApp.view === "canvas"` (read as `onCanvas`), never "is this element visible": a hidden canvas is laid out, so geometry alone cannot tell. Two consumers rely on it. The Inspector's preview yields its decoder while the canvas is hidden (`yieldSlot = fullscreen || !onCanvas`), so a hidden Inspector never keeps decoding a clip and driving the playhead behind the Studio or the Library pane. And the key router asks `rootShown(el)` — `checkVisibility` with the `visibilityProperty` option — so a laid-out but hidden surface root never counts as live.

**Life of a tab round trip (Canvas → Studio → Canvas).**

1. The user clicks the Studio tab: `view.set { view: "studio" }` writes `useApp.view`.
2. `BrollCanvasApp` re-renders: `.canvas-view` gains `is-hidden`; `PluginTabs` mounts the Studio beside it in `.view-host`. Nothing in the canvas unmounts and nothing changes size.
3. The Inspector's `MediaView` sees `onCanvas === false` and yields: it shows the poster, its video stops, it releases the Inspector clock. The strip renders its placeholder box.
4. The key router resets the active surface to the Studio tab's default surface (`studio.timeline`); a Delete or Space pressed there acts on the Studio only.
5. The user clicks Canvas again: the class goes, React Flow finds every card at the size it left it (0 re-measures), the Inspector takes its video slot back and plays, the strip mounts its editor again.

### Keys around the canvas: one owner per event

[Chapter 16](16-shortcuts-tests-and-styling.md) owns the key router in detail; this is what the chrome needs to know. [router.ts](../../src/shortcuts/router.ts) is the ONLY file in the app that adds `keydown` / `keyup` listeners (a gate test asserts the list is exactly that file). The decision itself is the pure [route.ts](../../src/shortcuts/route.ts). A *surface* is a named key table whose root element carries `data-surface`; the chrome's surfaces are:

| Surface | Root | Walks on to | Holds |
| --- | --- | --- | --- |
| `chrome` | — (always first) | — | F8 (the HUD) and Ctrl+K (the palette), even inside a text field, on every tab and on the gate |
| `app` | — | — | Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y → `history.undo` / `history.redo { surface }` |
| `tab:canvas` | the Canvas tab | `app` | Ctrl+T, Ctrl+Tab, Ctrl+1…9, Ctrl+B (`sidebar.toggle`), `?`, `/` (the Navigator's search); the Studio adds Ctrl+R |
| `canvas` | `.canvas-stage-main` | the tab root | the tools, the view, the selection, Delete, Esc, F2, Shift+F, Shift+S, Ctrl+Space, and the Space HOLD (pointer-routed) |
| `inspector` | `.insp-group` | `canvas` | no keys of its own — Delete after a click in the Inspector still deletes the selection, once |
| `navigator` | `.nav-panel` | `canvas` | no keys of its own; the tree's arrows, Enter and Escape are the tree widget's |
| `studio.strip` | the strip (`.canvas-tl`) | the tab root (never the canvas) | the timeline table; history `studio` |
| `terminal.drawer` | `.term-drawer` | the tab root | no keys: Delete after a click in the log never deletes cards |
| `tab:docs` | the Brief tab (id `docs`) | `app` | Esc closes the Documents Library panel |

The *active surface* is the `[data-surface]` root of the last `pointerdown` or `focusin`; a click on chrome with no surface leaves it unchanged; a tab change resets it to that tab's default surface. Most keys walk the active surface, then what it declares it `extends`, then the tab root, then `app` — never a sibling — and the first binding whose run returns non-null runs; only then is the key consumed. Plain Space is different: it is *pointer-routed* and walks only the OWN table of the surface under the pointer. So Space over the canvas pans even after a click in the strip, and Space over the Inspector or the Navigator is not the canvas's pan hold (that hold would blur the focused control and stop a button's own Space).

Undo follows the user: `history.undo { surface }` resolves the active surface's history first, so Ctrl+Z after a strip edit undoes the strip, and Ctrl+Z after a card click undoes the canvas.

Every popup pushes a key table instead of listening — `useModal` ([useSurface.ts](../../src/shortcuts/useSurface.ts)) for the palette, the cheatsheet, each dialog (`dialog:<id>`), both fullscreen forms (`fullscreen`), the consent screen, the prompt-append box and the eyedropper (non-blocking); the prompt picker through `ctx.surfaces.pushModal`. The top modal comes first, before the project gate, so a palette open on the gate still closes on Escape. A *blocking* modal swallows every key it does not bind: under the fullscreen viewer, Space and Delete do nothing instead of panning or deleting the cards behind it. `useModal` reads its bindings live from the latest render (a binding may close over the component's state) and pushes again only when its id or its block flag changes, so the modal stack keeps the order things opened in — a dialog opened over the fullscreen viewer owns Escape first.

A widget that handles a key itself (a slider's arrows, a text field) calls `preventDefault`, and the router leaves that key alone. A component that needs to know whether a modifier is held (the zoom tool's Alt cursor) reads `useHeldModifier`, never a listener of its own.

### The top bar and the canvas tabs

`TopBar` draws the project chip (a click is `project.leave`, which flushes the autosave) and two groups of tab buttons from `listTabs()`: project-scoped tabs on the left, global tabs past the spacer, each sorted by `order`. A tab's icon is a *name* the manifest gives; `resolveIcon` in [icons.ts](../../src/sidebar/icons.ts) turns the name into a Phosphor glyph (regular at rest, filled when the tab is on; an unknown name draws a cube, never a crash). A click is `view.set { view }`, which refuses an unregistered id with `NOT_FOUND`. The tab id is a string read from the registry — nothing compares it to a literal (C20).

`TabsBar` is one row per canvas of the project: a click is `workspace.switchCanvas`, a double-click on the *open* tab renames it inline (Enter commits `workspace.renameCanvas`, Esc cancels, blur commits), and the strip ends with "+" (`workspace.createCanvas`) and a **JSON** button (`workspace.exportCanvasJson` — the file that, dropped on any canvas, loads back as a new canvas). Everything else lives in the tab's right-click menu: Open (for a tab that is not the open one), Rename, Duplicate, and a Delete… flyout with the safe mode (move its cards to the neighbour first) and the purge mode (with its Library items, drawn in the danger colour). The `workspace.*` commands act on the OPEN canvas by contract, so a menu on another tab switches to it first (`onCanvas`). Ctrl+T, Ctrl+Tab / Ctrl+Shift+Tab and Ctrl+1…9 are the keyboard versions, bound on `tab:canvas`.

### The zoom pill and the cursor tools

[ZoomControls.tsx](../../src/canvas/ZoomControls.tsx) is the rounded pill at the canvas's bottom right. Its left group is [CursorTools.tsx](../../src/canvas/CursorTools.tsx): **Select** (V), **Hand** (H, or hold Space over the canvas), **Zoom** (Z) and **Text** (T — a click on the canvas places a text label and the tool returns to Select; a double-click on the empty pane places one too), each a `tool.set` command, the lit one filled. Then zoom out (`view.zoomOut`), the percentage (a click is `view.zoomTo { zoom: 1 }`), zoom in (`view.zoomIn`) and fit (`view.fitAll`).

The pill is canvas chrome: a child of `.canvas-stage-main` beside the dock, not a child of `<ReactFlow>` (the app's `ReactFlowProvider` gives it the viewport), stacked at `z-index` 6 so it stays above the React Flow wrapper and the zoom-tool overlay. Nothing hides it — no `has-canvas-timeline` rule may reach `.zoom-ctl` or `.cursor-tools` (a CSS grep test checks it), so the strip under the canvas can hide the dock without hiding the tools. It reads only the zoom (`useStore` on `transform[2]`), so a pan never re-renders it; only a zoom change does. It stops pointer and wheel events so the canvas gestures under it stay quiet. There is no minimap and React Flow's own controls are not used.

### The bottom dock

[DockBar.tsx](../../src/canvas/DockBar.tsx) owns no button of its own. Every button comes from `useDockGroups()`:

```text
node-type manifests ──► ui.dock { icon, label, group, order, command, params, draggable }
        │
        ▼
dockItemsFrom(manifests, config)     config = kernel.dockItems  { hidden: [...], order: [...] }
        │   (pure: declared order, then the user's order; hidden ones dropped; grouped)
        ▼
[ tools: Text ] [ generate: Image Gen · Video Gen · Transcribe ] [ import: Import ]   ← a divider between groups
```

Text (icon `TextT`, `canvas.addTextNote`) and Import are declared by the core manifests in [nodeManifests.ts](../../src/canvas/nodeManifests.ts) (`text` and `asset`); the two generator buttons come from the gen-kit's node-type factory with the type id it minted as `params.kind`; Transcribe comes from the python-models plugin (`py.addNode`). The hook subscribes to `onNodeTypesChanged` and to `settings.changed` for the `kernel.dockItems` key (`isDockLayoutEvent`), so switching a plugin off removes its buttons at once and editing the layout redraws the dock. `parseDockConfig` tolerates garbage: a hand-edited setting that is not JSON gives the declared layout, never a broken dock. The dock draws a divider only between groups and renders nothing at all when every item is hidden — no empty pill.

A click dispatches `item.command` with `item.params`. A *draggable* item goes through `startDockDrag` ([dockDrag.ts](../../src/canvas/dockDrag.ts)) instead: pointer capture on the button, a `.dock-ghost` element ("+ Image Gen") that follows the pointer once it has moved 5 px, and on release either a plain click (under 5 px, the card lands at the view's centre) or — when the pointer is over `.react-flow` — the same command with `pos` added, converted through `screenToFlowPosition`. Pointer events and a ghost, not HTML5 drag-and-drop, because the desktop shell's OS file-drop handler swallows HTML5 drag events inside WebView2 on Windows, and the app needs that handler for real file paths.

**Settings → Dock items** ([dockSettings.tsx](../../src/canvas/dockSettings.tsx)) lists every declared button with a Show checkbox and up / down arrows. The whole layout is ONE setting written through `settings.set { pluginId: "kernel", key: "dockItems", value: JSON }`, so an agent lays out the dock the same way. While the strip under the canvas shows, `body.has-canvas-timeline .dock { display: none }` makes room — the dock only; the pill stays.

### The left dock

[LeftDock.tsx](../../src/sidebar/LeftDock.tsx) reads `listSidebarPanels()` and draws a 36 px strip (`role="tablist"`) with one icon per panel in `order`, then ONE open panel. The core registers two at module evaluation in [register.ts](../../src/sidebar/register.ts) — Navigator (order 0, icon `Layers`) and Lines & B-Rolls (order 10, the `LinesNav` of the Documents workflow) — and the Library plugin registers the third (order 20) through `ctx.sidebar.registerPanel`, so switching that plugin off takes its icon out of the strip.

State and persistence live in `appStore`: `sidebarPanel` (the open id, `null` = collapsed; stored as `bcv:sidebarPanel`, absent = Navigator, `""` = collapsed), `sidebarLast` (what to reopen), `sidebarW` (stored as `bcv:sidebarW`, default 280, clamped by `clampSidebarW` to 220 px … 60 % of the window at render time, so a width saved on a larger screen still fits). `libOpen.canvas` is **derived** from this state: it is true exactly when the open panel is `library`; `setLibOpen("canvas", …)` drives the dock and `setSidebarPanel` writes the flag. One state, two names, so the Inspector's yield rule and the canvas's Escape binding read the flag they always read.

Every click is a command: a strip icon is `sidebar.toggle { id }` (open that panel, or collapse when it is already the open one); Ctrl+B is `sidebar.toggle` with no id (collapse, or expand to `sidebarLast` — or the first registered panel when the remembered one belongs to a disabled plugin); `sidebar.setPanel { id }` opens one by id and answers `NOT_FOUND` with the registered ids. The only direct store writes are the resize handle (`setSidebarW`) and the canvas's Escape binding closing the Library panel — pure view state with no meaning to an agent.

The panel head shows the title and nothing else: there is no collapse icon (the strip icon and Ctrl+B collapse). A panel may draw its own head — the Library does: `.dock-panel[data-panel="library"] .dock-panel-head { display: none }` hides the generic one, and the plugin's `EmbedHead` draws title + search + the videos / images toggles. The resize handle `.panel-resize` is a hairline, like the Inspector's and the drawer's.

### The Navigator

The panel ([NavigatorPanel.tsx](../../src/navigator/NavigatorPanel.tsx), root `.nav-panel`, the `navigator` key surface) has three parts. **Header**: the project name with a chevron menu (every project → `project.enter`, "Back to projects…" → `project.leave`), and the open canvas's name. **Canvases**: the project's canvases in tab order with a filter, "+" (`workspace.createCanvas`), a click to switch, and — for the open canvas only, because the `workspace.*` commands act on the open canvas — Rename (inline → `workspace.renameCanvas`), Duplicate and Delete…; another canvas offers only "Open". **Nodes**: a search box, a count and the tree.

The tree is a derived view of the graph index. `useNavigatorModel()` calls the pure `buildNavigator(nodes, edges)` ([selector.ts](../../src/navigator/selector.ts)) once per STRUCTURE change of the canvas (a card added, removed, retyped or its data changed) — never per drag frame and never per selection click. A repeat call with the same two arrays returns the same model (a `WeakMap` on the nodes array plus an edges identity check). The model's rows:

```text
row  { id, type, kind, depth 0|1, parentId, children[], name, derived, empty,
       hasStatus, statusMode?, orphan?, hasMedia, lastRun?, haystack }
kind      = the manifest's category: generator · result · note · media · other
parent    = the GENERATOR behind a `result` edge, else data.genId when that node IS a generator
            (only generators parent; one level deep; children always follow their parent)
name      = displayName(node) — the ONE derived name (override, prompt words, "parent · n", file name, first line)
empty     = a generator with no prompt and no name (drawn muted)
hasStatus = the type shows a status (statusUiFor(type), from the manifest's ui.status)
haystack  = `${name} ${prompt} ${type} ${file} ${text}`.toLowerCase()
```

A row never carries a status *word*. A row whose type shows a status draws a `NavStatusDot`, which subscribes to that ONE card's run through `useNodeStatus` and draws the presentation's tone as a **static** dot, only for states worth seeing (the type's pill mode, `problems` by default: every state but idle and done — queued, running, failed, cancelled, interrupted). A healthy card draws no dot. Nothing in the tree animates: an infinite animation on hundreds of repeated rows costs a paint every frame.

`searchNavigator(model, query)` tokenises the query and keeps every row whose haystack contains EVERY token; `expand` names the parents of matches so a matching card shows its generator above it. The panel debounces typing by 60 ms and highlights hits through `highlightSegments` (overlapping hits merged into one `<mark>`). `visibleRows` gives the top level plus the children of expanded parents — or, with a query, the matches plus their parents. Past 200 visible rows the tree is windowed by [windower.ts](../../src/navigator/windower.ts) (24 px rows, an overscan of 8, two spacers so the scrollbar reads the full list). `model.ms` records what a build cost; over the 2 ms budget the panel writes one debug line to the Terminal (at most one per five seconds). Rows are memoised; each row's icon and colour read the card's content from `canvasIndex.current()` at render.

Selection is mirrored **both ways** through the canvas store, never kept in the panel. The panel reads the selected ids as ONE joined string (`useCanvasKey("selectedKey")`), so a drag never re-renders the tree. Gestures:

| Gesture | Command |
| --- | --- |
| click | `nav.focusNode { nodeId }` — select this card and glide the canvas to it |
| Ctrl-click | `nav.select { nodeIds, mode: "toggle" }` |
| Shift-click | `nav.select { nodeIds: the range, mode: "add" }` |
| ↑ ↓ Home End (tree focused) | `nav.select` the neighbour (`replace`) |
| ← → | collapse / expand the focused generator (panel state) |
| Enter | `nav.focusNode` on the focused row |
| Delete / Backspace | not the tree's: it walks the navigator surface's chain to the canvas's `canvas.deleteSelection` binding — once |
| double-click | inline rename → `node.rename` (a cancelled or unchanged rename dispatches nothing) |
| right-click | Reveal on canvas · Rename · Copy · Copy with workflow · Copy with workflow + results · Paste · Delete |

A selection made ELSEWHERE (the canvas, an agent) scrolls the tree to its first selected row through the pure `selectionSyncPlan`, uncollapsing the parent when needed. The effect runs on selection changes only and skips changes the tree itself made (`fromTree`), so a collapse the user just made sticks and a Ctrl-click far down the list does not yank the tree back. The search key is the rebindable `nav.focusSearch` (default `/`), a binding on `tab:canvas` that acts on a module handle ([searchHandle.ts](../../src/navigator/searchHandle.ts)): the mounted panel sets the handle, so `/` works from any surface of the Canvas tab (the strip included) while the Navigator is open, and with no panel the binding answers null and the key types normally. Inside a text field the router never runs it. `nav.search { query }` is the same search as a command, answering ids in tree order, so an agent finds cards by a prompt word.

**Copy scopes** ([copyScopes.ts](../../src/canvas/copyScopes.ts), pure set arithmetic): `nodes` is the selection; `upstream` adds every ancestor by a reverse walk over `ref` (references and frame slots), `link` and `result` edges — a result card's producer is its generator, and the card cannot be re-made without it; `upstream+results` adds every result card reachable forward over `result` edges. `note` edges (an older save's, or an installed plugin's annotation) are never followed: an annotation is commentary, not lineage; a text label itself has no edges at all. Paste regenerates ids and shares the media handles — bytes are never copied.

### Life of a click on a card

1. React Flow sends a `select` change through `onNodesChange`; the store writes it. Selection is session state: no `rev` bump, no snapshot, no autosave. The graph index classifies the write as *selection* and updates `selectedKey` / `selectedCount` without rebuilding anything.
2. [flowHandlers.ts](../../src/canvas/flowHandlers.ts)' `onNodeClick` runs. A Shift-click toggles `selected` on that card with a no-snapshot mutate and stops. A stacked pile expands (`gen.expandStack`); a dimmed card re-piles its batch. For a card that carries media (`mediaTypeOf(node) !== null` — decided from the manifest, never a type literal) it dispatches `inspector.reveal { sub: false }`: open the Inspector, leave the Details block as it was. A double-click (`onNodeDoubleClick`) dispatches `inspector.reveal { sub: true }` (expand the Details block) and, when the Studio plugin is on, `studio.toggleCanvasTimeline { open: true }`, so the strip shows the card's timeline.
3. `InspectorPanel` re-renders because `selectedCount` and `selectedKey` changed. With exactly one card selected it reads that card through `useNodeContent(id)`: one `{ id, type, data }` object that changes only when the card's type or data changes — so a drag that replaces the node object every frame re-renders nothing here.
4. The header shows the card's name (`InlineName`, `node.rename` on Enter or blur) and, for a type that shows a status, its inline `StatusPill` in `always` mode.
5. The preview area asks `previewFor(node)`: a plugin preview whose `appliesTo` matches wins (the sequence card's player); otherwise `MediaView` mounts the real bytes on the `canvas.inspector` video slot with `clock="inspector"` and the autoplay of the `kernel.inspectorPlayback` setting. A clip whose real length is unknown reports it on `loadedmetadata`, and `stampDuration` writes it as `data.mediaDurationSec` through the background patch queue (no snapshot).
6. Under the preview, the sections of the registry render in order (below). The Adjust aside opens to the LEFT only for an image or a video (`inspector.toggleAdjust`).

### The Inspector, part by part

```text
.insp-group  data-surface="inspector"
├─ aside .insp-adjust  (image / video only, 320 px, appStore.adjustOpen)
│     sections of tab "adjust": Adjust (Basic | HSL tabs, On checkbox, copy / paste / reset) · Speed
└─ aside .insp-preview (width inspectorW["inspector-v2"], default 560, 300 px … 60 % of the window)
      head     InlineName (node.rename) · StatusPill (inline, "always") · ✕ (inspector.toggle {open:false})
      toolbar  Adjust · Details · [Edit] · … · 📷 · 🎤 · CC · 💾 · ⛶
      body     .insp-stage   plugin preview | MediaView | "No preview for this node"
               [adjust sections inline — sound and anything that is not a picture]
               .insp-details (collapsible, appStore.inspectorSub, open by default)
                    Name & info · Tags & categories · Provenance · Library · [a plugin's Edit sections]
```

The **sections registry** ([inspectorSections.ts](../../src/kernel/registry/inspectorSections.ts)) is the whole reason nothing in the panel branches on a card type. `registerInspectorSection` takes an id, a `tab` (`adjust` | `details` | `edit`), an `order`, a title, a component and `appliesTo`. `sectionApplies` is an OR of three tests: the card's canonical type id is in `nodeTypes` (an alias resolves first); `mediaTypeOf(node)` is in `dataTypes` — where `media` means image or video and `audio` names sound; or the `predicate` returns true (a throwing predicate hides its own section, never the panel). `mediaTypeOf` walks the manifest's non-system out ports and resolves each one's type against the card's data, so an asset answers by `data.kind`, a result card by its port, and a generator — whose out port is kernel-owned — is not media.

Core registers five sections in [register.ts](../../src/inspector/register.ts): **Adjust** (tab `adjust`, order 0, `media`) with the Basic and HSL adjust tabs ([chapter 9](09-the-media-pipeline.md) owns the colour maths); **Speed** (`adjust`, 10, `video`); **Name & info** (`details`, 0, every card); **Tags & categories** (`details`, 5, `media` + `audio`); **Provenance** (`details`, 10, a predicate on the manifest category `results`: prompt, model, aspect, batch position, "Show run", "Re-run with same settings"). Plugins add theirs: the Library's **Library** section (`details`, `media` + `audio`) is the full metadata form for EVERY media card — a card not yet in the Library shows the same form and its first commit files the card (`library.sendNodeToLibrary`) and then writes the metadata (`library.setItemMeta`), so nobody meets a "Send to Library" hurdle; the python-models **Audio** section (`adjust`, `audio`: In / Out readouts, Speed, Volume, Mute); the sequence-node's **preview** for `seq.sequence` cards (`ctx.inspector.registerPreview`). Core registers no `edit` sections: trimming happens on the strip under the canvas, so the toolbar shows an Edit button only when a plugin registers `tab: "edit"` sections.

Every section reads its card through the graph index hooks — `useNodeData(id)`, `useNodeContent(id)`, `useNodeFacts(id)` — never a `useCanvas` selector (the selector gate refuses one). The tags section's suggestions read the index's `facetKey`; provenance counts its batch through `useStructureDerived` over the index's `batchCountById`.

The **status pill** in the header is the node status standard's one presentation ([chapter 4](04-the-kernel.md)): `StatusPill` subscribes to that ONE card's run through `useNodeStatus` (the run registry's per-node subscription), reads the card's stored `lastRun` when no run is live, and draws the presentation's label and tone in `always` mode (Idle and Done show too). It appears only for a type whose manifest shows a status (`statusUiFor(type).pill !== "none"`), so a text label or a generator shows no Idle pill. While a cancellable run is live, the pill carries a Cancel button (`run.cancel`).

The **toolbar** is built from what exists, never from a type: Adjust and Details toggles; a screenshot button for videos (`media.screenshot`, key Shift+S = the rebindable `editor.screenshot` — plain F stays "fit everything"); Transcribe when `hasCommand("py.transcribeVideos")`; Copy SRT and Save .srt when the card carries `data.words` and `hasCommand("py.transcriptSrt")`; fullscreen for any media. `commandTitle()` / `hasCommand()` are how core offers a plugin's command without naming the plugin.

**Tags & categories** is one search box: `#word` adds a tag, `@word` a category, a bare word a tag; suggestions come from every tag and category in use on the canvas and in the Library; Enter or a pick commits, chips remove with ✕, Backspace on an empty box removes the last chip. Each change is one `node.setTags` (one undo step) whose body writes `data.tags[]` / `data.categories[]` and mirrors a filed card's Library twin through the seam (`mirrorTagsToLibrary`). A rename does the same through `mirrorNameToLibrary`.

**The undo contract (I19).** `SliderRow` is the one slider: a label (double-click resets), an editable readout (click to type an exact value), a track with magnetic snap points and an optional log scale. Its two callbacks are the contract. `onInput(value)` fires while the value moves and the section writes it to `useLiveEdit.setLive(nodeId, { speed })` — a transient override that `MediaView` reads on top of the card's data, so the preview follows the thumb with **no store write and no snapshot**. `onCommit(value)` fires once when the gesture ends (pointer up, key released, readout entered or blurred) and the section dispatches the command (`speed.set`, `trim.set`, `adjust.set`); its body in [nodeEdits.ts](../../src/inspector/nodeEdits.ts) snapshots ONCE, only when the value really changed, writes through `mutate({ snapshot: false })`, and the override clears. Undo therefore restores the *pre-gesture* value. Two safety rules keep the override honest: the command clears it in a `finally` whether or not the commit was accepted (a refused value never lingers in the preview), and every section clears it when it unmounts (a gesture abandoned mid-drag). Two more details make Ctrl+Z work right away: `isEditableTarget` does not count a range input, a checkbox or a button as "typing", and the slider blurs itself on a pointer commit so the keyboard returns to the canvas.

`nodeEdits.ts` holds the store-level bodies the commands call: `renameNode` (an empty name clears the override on generators and text labels — the `generators` and `notes` categories, whose names derive; a media or result card must keep a name), `setNodeTags`, `setTrim` (clamped into the clip's known length; a window covering the whole clip is stored as no trim), `setSpeed` (1× is stored as no speed), and the grade family (`setAdjust`, `resetAdjust`, `setAdjustEnabled`, copy / paste). Absent means default — never an `undefined` key in the data.

### The Inspector is the player: the clock

The owner's rule is "the Inspector is the video player": selecting a video plays it there, looping inside its trim window. The cost rule is just as firm: playback writes **no store** and renders **no React** per frame.

```text
 MediaView (clock="inspector")                 readers (imperative, never React state)
   <video> ── attachPlaybackLoop ──► clocks.inspector ──► CardWave's lit part (sound cards)
     rVFC per presented frame          { t, playing,     ──► the strip's playhead line (mapClock, timeline seconds)
     only between play and pause         sourceId }      ──► the Library pane's marker and readout
     the trim wrap inside                   │
                                            └─ discrete events: play · pause · ended · seek · seekRequest
                                                 └─► inspectorSync: pause / seek / ended commit the strip's transport ONCE
```

- **One loop.** `attachPlaybackLoop` ([playbackLoop.ts](../../src/media/playbackLoop.ts)) is the ONE loop over a playing element. It is paced by `requestVideoFrameCallback` (rVFC, one call per frame the video actually presents; `requestAnimationFrame` for audio), runs only between play and pause, and wraps the trim window inside itself: at the Out point it jumps back to In. It also wraps at the media's own end when looping — with rVFC the last frame lands one frame before the end, so an untrimmed clip would otherwise stop instead of loop.
- **One driver per clock.** A `MediaView` or `AudioView` with `clock="inspector"` drives [clocks.inspector](../../src/kernel/media/playClock.ts); the NEWEST driver wins and the old one pauses its media. The fullscreen viewer drives no clock.
- **Readers draw by hand.** A reader subscribes to the clock and writes the DOM itself (`useClockDom`); the most a React component may take is `useClockEvery(clock, 0.25)` — a re-render per quarter second.
- **Seeks by request.** Anyone else moves the playhead with `clocks.inspector.requestSeek(t, by)`; only the active driver acts on it. A seek on the strip's ruler, or a click in the Library's range, is such a request.
- **Paused while hidden.** `pauseWhileHidden` pauses the media while the document is hidden and resumes only what it paused itself. The loop also stops when the Inspector is closed (the panel renders nothing) and when the tab changes (the yield rule).
- **The setting.** `kernel.inspectorPlayback` ([inspectorPlayback.ts](../../src/media/inspectorPlayback.ts)) is `play` (the default: a video plays on select, a sound waits for its button) or `still` (the poster until a click). It is a radio row in **Settings → Interface** ([InterfaceSettings.tsx](../../src/shell/InterfaceSettings.tsx)) written through `settings.set`; it applies to the canvas Inspector only.

Measured on the release build at 400 cards: while the Inspector plays a clip and the user pans, the canvas store takes **0** writes a second and the pan holds **165 fps**, the display's rate (`i_pan_inspector_playing`). A playhead written into a store per frame costs about 165 writes a second at that display rate, each one waking every subscriber.

### The strip under the canvas

[CanvasTimelinePanel.tsx](../../src/plugins/studio/CanvasTimelinePanel.tsx) is the Studio plugin's `canvas-bottom` contribution: the selected card's own timeline (a video card's clip on the main track with its sound inside; an audio card's clip on the audio track; a sequence card's multi-track document, duck-typed on `data.sequenceId` so the file never names that plugin), the card's captions as a lane, and a row of tabs for this canvas's sequences. The timeline model, its commands and its editor are [chapter 11](11-the-studio.md)'s; what concerns the chrome is how it lives next to the canvas.

- **It is a key surface of its own**, `studio.strip`, whose root is the strip. It carries the Studio's timeline table (the same rows as the Studio tab, each with a repeat policy), names the `studio` undo history and extends the TAB ROOT — never the canvas — so a key the strip does not bind never falls to the cards beside it. Escape and Backspace answer null with nothing selected in the timeline, so they are not consumed there. Space over the strip plays it; Space over the canvas pans (pointer routing). Ctrl+R (`studio.toggleCanvasTimeline`) is a row the plugin adds to `tab:canvas`; the Studio tab itself has no Ctrl+R.
- **The Inspector is the player.** While a card's own sequence shows, the strip keeps in step with the Inspector through discrete clock events only ([inspectorSync.ts](../../src/plugins/studio/inspectorSync.ts), pure): `followInspector` commits the strip's transport once on each of the Inspector's pause, seek and ended; the strip's playhead line reads a `mapClock` view of `clocks.inspector` in timeline seconds (`stripLineClock`) while it plays; a seek on the strip asks the Inspector to move (`askInspectorSeek` → `requestSeek`) unless the Inspector already stands there — that idempotence, not a flag, stops the echo. `setLivePlayheadSource` lets the timeline's commands read the live time (`livePlayhead()`) while the Inspector plays, so a split or a snap never reads a stale playhead.
- **It renders only on the Canvas tab**, and off it keeps its box as an empty placeholder (see the hidden canvas above).
- **`has-canvas-timeline` on the body** hides the dock's buttons while the strip shows. The body class is never the strip's own class: `.canvas-tl-open` sizes the strip to 300 px and, on the body, would size the whole app.
- **A card dropped on the strip** arrives as the DOM `CustomEvent` `bcv:card-drop`, fired by `onNodeDragStop` after it tested the pointer against the lanes' box; core never imports the plugin's drop sink, and the card itself stays where it was.

### Card popovers

A card that needs floating chrome — the generator's model picker, its duration and aspect menus, the "@" reference list, the Transcribe card's model / language / vocals fields — opens it through [NodePopover.tsx](../../src/canvas/shell/NodePopover.tsx): `popover.open(anchorEl, render)` from the card's live body. A list of a few values is the ONE [ChoiceMenu.tsx](../../src/canvas/shell/ChoiceMenu.tsx) (`items`, `current`, `label`, `onPick`); a card never holds a native `<select>`, whose popup ignores the theme and is clipped by the card's box. The popover renders through a PORTAL into `.canvas-stage-main`, positioned under its anchor, so the card's `contain: strict` box never clips it and the card never grows. At most one popover is open app-wide. It closes when a gesture starts (`useApp.interacting` turns on — a pan, a zoom, a drag), on a press outside it and outside its anchor, when its card unmounts or when its body calls `close()`. The outside-press check is ONE capture listener on the document that exists only while a popover is open — never a listener per card. While a popover is open its card stays *live* (the interactive body).

### The context menu

Anything opens the one menu: `useApp.getState().openCtxMenu({ x, y, items })` with `CtxMenuItem { label, hint?, danger?, run?, children? }` — cards, canvas tabs, Navigator rows, the Studio's timeline, the Documents editor. [ContextMenu.tsx](../../src/canvas/ContextMenu.tsx) renders it and solves three things. **Clamping**: the box mounts hidden, measures itself in a layout effect, and `clampToWindow` (pure, tested) moves it up or left so every row is inside the window with an 8 px margin; a menu taller than the window scrolls. **Flyouts**: a row with `children` opens its submenu as a *portal* on `document.body`, fixed at the row's edge — to the right, or to the left when the right side has no room — with a 140 ms grace on leave; a portal, because a flyout inside the menu is clipped by the menu's own scroll box. **Hints**: `splitHint(label, hint)` in [menuHint.ts](../../src/canvas/menuHint.ts) lifts a trailing "(Ctrl+B)" out of a label into a `<kbd class="ctx-hint">` drawn dim at the right edge (an explicit `hint` wins; parentheses that are not a key combo stay in the label). The backdrop closes on pointer-down; the open animation is skipped under `prefers-reduced-motion`.

The canvas's rows are pure builders in [canvasMenus.ts](../../src/canvas/canvasMenus.ts) — `nodeMenu(node, at)`, `selectionMenu`, `edgeMenu`, `paneMenu` (one row, "Add text" → `canvas.addTextNote { pos }`) — and the React Flow handlers only prevent the browser's menu and open ours; [canvasMenus.test.ts](../../tests/canvasMenus.test.ts) pins every menu as a snapshot, including what each row dispatches. A card's menu is assembled from *what applies*: pile rows for a stack, Send to Library for a ready video or audio card (`isReadyVideo` / `isReadyAudio` — readiness is a fact, not a word), the active provider's doors offered by `commandTitle()` when `hasCommand()` says they exist, the audio and grade clipboard rows, then every plugin's rows through `nodeMenuItems({ clicked, nodes })` from the `nodeMenus` registry (`ctx.nodeMenus.add`; a throwing contribution adds nothing), batch rows when a generator is in scope, the image → generator spawns, provenance rows, and Delete. A plugin's rows are a function of the clicked card and the selection — never a type literal in the canvas. The dashed selection box lets clicks through (`pointer-events: none`), so a selection's menu is reached by right-clicking a selected card.

### Dialogs and toasts

[dialogs.tsx](../../src/ui/dialogs.tsx) is the ONE popup system. A dialog is a spec on a stack: `title`, `subtitle?`, a `body` (any React, or a function of `{ close }`), `actions` supplied by the caller (`{ label, primary?, danger?, run?, disabled? }` — `run` returning `false` keeps the dialog open, a form that failed), a `width` (default 440), `onClose` (called once, however it closed) and `closeOnBackdrop`. `openDialog(spec)` resolves when it closes; `promptDialog({ title, label, value … })` resolves with the trimmed text or `null`; `confirmDialog({ title, message, okLabel, danger })` resolves `true` on the primary action. `DialogHost`, mounted once by the shell, draws the frame for the whole stack: the ✕ and a click outside close the top dialog; the first field gets focus; an action that is running disables the buttons.

Each open dialog is a blocking modal on the key router, `dialog:<id>`, with the table `dialogBindings(close, primary)`: Escape closes it (even from its own field), and Enter runs the primary action unless the caret is in a textarea, a form field or a button (a textarea needs its newline; a focused button must not fire twice). Because modals stack in the order they opened, the top dialog owns the keys and a dialog opened over the fullscreen viewer closes before the viewer does. Plugins reach the system through `ctx.ui.dialog / prompt / confirm` (the host falls back to a toast, `null` and `false` when no dialog adapter is injected — tests). `window.prompt` and `window.confirm` appear nowhere in `src/`.

Not every confirmation deserves a popup. A small destructive click uses the **× → ✓ pattern** (`DeleteTick` in the Studio's [SequenceTabs.tsx](../../src/plugins/studio/SequenceTabs.tsx), shared with the strip): the × turns into a ✓ in place, a second click deletes, and leaving the row disarms it.

Toasts are `useApp.toast(text, action?)`: the store keeps the last four; a toast may carry ONE action button ("Show it") whose click also dismisses it, and an actionable toast lives longer (6 s instead of 2.6 s) so the button is reachable. [Toasts.tsx](../../src/canvas/Toasts.tsx) draws them; failed `run()` calls toast their short message.

### The fullscreen viewer, the screenshot, the veil

[Fullscreen.tsx](../../src/media/Fullscreen.tsx) shows `useApp.fullscreen` in two forms, both the router's blocking `fullscreen` modal:

- **The card form** (`{ nodeId }`, opened by `media.fullscreen` — `UNSUPPORTED_NODE` unless `isDisplayable`: the card carries media by `mediaTypeOf` and that media is ready (`isMediaReady`: a handle, read, not unreadable) or a plugin preview is registered for it) mounts `MediaView` on the `canvas.fullscreen` surface with autoplay, controls and sound; trim, speed and the grade apply because it is the same box. Its key table (`nodeFullscreenBindings`): Escape and the toggle key (`media.fullscreen`, Shift+F) close it, even from a field under the viewer; PLAIN Left / Right step through `stepFullscreen` (the batch's sibling cards by `seq`, else every displayable card in canvas order, wrapping); Shift+S takes the screenshot of this frame; `editor.playPause`, `editor.restart` and Ctrl+← / → (5 s) drive the video. A double-click on the media and a click on the backdrop close it too. Every key it does not bind goes nowhere — Space and Delete never reach the cards behind it. When the card vanishes (deleted, or the canvas switched) the viewer closes itself.
- **The src form** (`{ kind, src, loop?, onEnded? }`) is what the Library's preview and the Studio hand over: images wheel-zoom 1–6× about the cursor, drag to pan, double-click to reset; Escape (and Space, on an image) closes it; a video gets the whole transport, frame steps included (`srcFullscreenBindings`).

`media.screenshot { nodeId }` takes the frame of the **mounted** preview: `MediaView` registers its `<video>` in [previewVideos.ts](../../src/media/previewVideos.ts) as it mounts and forgets it as it unmounts; the newest registration wins (the viewer above the Inspector), and the shot lands as a new image card beside the clip (`placeAssetBeside` with `{ select: false }`, [chapter 8](08-how-a-node-gets-onto-the-canvas.md)) — left unselected, so the Inspector stays on the clip being watched. Without a mounted preview the command is `NOT_READY` — it never guesses a time.

[CanvasVeil.tsx](../../src/canvas/CanvasVeil.tsx) is a loading screen over `.canvas-stage-main` while `useApp.canvasOpening` is set — from the moment a switch starts until two frames after `loadDoc` — because a frozen picture of the old canvas is a lie and a loading screen is honest. [EmptyHint.tsx](../../src/canvas/EmptyHint.tsx) invites the user on a blank canvas (`useCanvasKey("empty")`, hidden while ingest work is pending).

### The palette, the cheatsheet, the status bar, the shell bar

[CommandPalette.tsx](../../src/commands/CommandPalette.tsx) (Ctrl+K, `help.togglePalette`) lists every registered command from `commandBus.listCommands()` with a fuzzy score over name + title, twelve rows at a time; Enter runs a parameter-less, available command through `run()` (a failure toasts); a command that needs parameters or is unavailable is listed with a badge, not hidden — the list is daily proof that the registry is complete, and what a person sees is what an agent sees. It is the modal `PALETTE_MODAL`: Escape closes it, even from its input.

[Cheatsheet.tsx](../../src/shortcuts/Cheatsheet.tsx) (`?`, `help.toggleCheatsheet`) is built from the registered key tables, grouped by surface ([shortcutGroups.ts](../../src/shortcuts/shortcutGroups.ts), `cheatsheetGroups`): first the active surface's own chain (the panel the user clicked last), then the tab's default surface, then every other live surface, then the tab root, `app` and `chrome`. A row is a key that works where it is listed; a plugin's table (the Studio's, the Library's) appears with no hand-written list, and two keys on one combo inside ONE surface print a warning. It is the modal `CHEATSHEET_MODAL`: Escape and `?` close it. Settings → Shortcuts uses the same grouping (`settingsGroups`).

`view.focusWorkflow` (Ctrl+Space, a binding on the canvas surface) closes the left dock, the Inspector, the fullscreen viewer, the cheatsheet, the palette and the Terminal (when the plugin is on), then fits the graph two frames later, once the panels have left the layout. Plain Space stays the pan hold — that binding matches plain Space only.

[StatusBar.tsx](../../src/canvas/StatusBar.tsx) is the small readout at the canvas's corner: the card count and the selection count (`useCanvasKey("nodeCount")`, `useCanvasKey("selectedCount")`) and a live-runs chip ("2 running · 1 queued") from the run registry, re-counted only on `run.created`, `run.statusChanged` and `run.finished` ([runCounts.ts](../../src/canvas/status/runCounts.ts)), never on progress ticks. Its ring spins only while a run is running; it is one of the two sanctioned animated status glyphs (the other is the Processes table), and it sits outside the canvas's transformed layer.

[ShellBar.tsx](../../src/shell/ShellBar.tsx) is the bottom of `.app-shell` on every tab and on the gate: the **Terminal** button (`terminal.toggle`, disabled with a tooltip when the plugin is off — the drawer is the plugin's `shell-bottom` panel), the unseen-error badge, the live error and warning counts (a click opens the drawer filtered to that level through `terminal.setLevel`), the last line the app wrote, the pending-work spinner, the engine chip and the version. It reads the log's counters only, never its lines. The drawer is the `terminal.drawer` key surface: no keys of its own, so Delete or an arrow after a click in the log never touches the cards, while the tab's keys and Ctrl+Z still work.

[ToolsRail.tsx](../../src/canvas/ToolsRail.tsx) is the slim column at the canvas's right edge holding the Inspector button (`inspector.toggle`) — on the Documents host it holds the Library button instead. [RenameBar.tsx](../../src/canvas/RenameBar.tsx) is the floating F2 field whose Enter commits `canvas.renameNode` (which renames the Library twin too).

### Why the chrome never flashes black during a zoom

The chrome shares the GPU's tile memory with the canvas. While the view moves, the canvas becomes one GPU layer (the *moving hint*, [chapter 6](06-the-canvas.md)), and a layer keeps the raster scale it was made at. Without a bound, one long zoom-out gesture (deep in, then far out without lifting the fingers) asks the GPU to cover a world many times the screen at the layer's first, high resolution; Chromium's tile manager runs out of GPU memory (measured: 197 out-of-memory signals in one sweep at 400 cards and 2× scale) and drops tiles of the OTHER layers too — the Inspector, the tab strip and the docks flash black. So while the hint is on, a per-frame watch remakes the layer at the current zoom once the zoom is `driftFor(windowDevicePx())` times smaller than the layer's (2 on a 4K screen, never under 1.25; zooming in never remakes it, because a layer made at a smaller zoom needs fewer tiles), and the hint does not run at all on a window denser than `HINT_MAX_DEVICE_PX` (10 Mpx), where the layer alone outgrows the budget. With the bound, the probe `scripts/perf/zoom-glitch.mjs` measures 0 signals at 2×, 2.5× and 3× scale; the cost is one heavier frame (60–97 ms) when one gesture zooms out past the bound.

## Decisions

### The shell and the registries

| Decision | Why | What we rejected |
| --- | --- | --- |
| Tabs, overlays, panels, sidebar panels, Inspector sections, node-menu rows and key surfaces are registry contributions; the shell renders `listTabs()` / `listPanels(slot)` / `listSidebarPanels()` and holds no literal list. | A plugin's tab or panel must appear by registering and vanish by disabling; one pattern for every UI contribution. | A `switch` over known tab ids; a hard-coded panel list in `BrollCanvasApp`. |
| The kernel stores components as opaque values; only the host casts and renders them. | The kernel never imports React, so it stays testable in Node. | React types in the kernel. |
| The registry caches its sorted arrays and bumps one version counter. | `useSyncExternalStore` needs a stable snapshot; a fresh array per read would re-render every consumer every time. | Recomputing on every `listTabs()` call. |
| `PanelSlot` has three values: `canvas-right`, `canvas-bottom`, `shell-bottom`. | The Inspector needs a column beside the canvas, the strip a row under it (Canvas tab only), the Terminal a drawer on every tab. | One generic slot with a position field. |
| A tab id is read from the registry and compared as a string, never against a literal (C20). | Widening `view` produces zero compiler errors, so a literal is a silent bug. | A union type of known tabs. |
| `ErrorBoundary` wraps the canvas and the tabs separately; a crash writes to the Terminal and offers "Reload this surface". | A render error must not blank the window with nothing in the log; the shell bar and the drawer stay alive to read it. | One boundary around the whole shell (the Terminal would die with it). |
| The shell bar, the Terminal drawer, the palette and the toasts mount on the project gate too. | Agents and people run `system.status` / `terminal.*` / `project.*` there; the Terminal is the debugging surface everywhere. | A canvas-only shell bar. |
| A tab's icon is a NAME the manifest gives, resolved by one curated map (`resolveIcon`), each glyph imported by its own path; an unknown name draws a cube. | Third-party manifests carry strings, not components; the icon barrel would drag 1500 glyphs through every build; a bad name must never crash the strip. | Component references in manifests; the barrel import. |
| The key router and the core surfaces are installed at module load of the app shell, before React mounts. | Listeners on one target and phase run in the order they were added, and a child's effect runs before the shell's: a router added from a hook could land after a panel's own listener and lose Space. | A `useEffect` in the app shell. |
| Every canvas open shows the veil (`CanvasVeil`) until two frames after `loadDoc`. | A loading screen is honest; a frozen picture of the old canvas is not. | Rendering cards in chunks across frames. |

### The hidden canvas tab

| Decision | Why | What we rejected |
| --- | --- | --- |
| The canvas stays mounted under every tab and is hidden by a class on its wrapper (`.canvas-view.is-hidden`: absolute, inset 0, `visibility: hidden`, `pointer-events: none`, `contain: strict`, `content-visibility: hidden`), never `display: none`. | The pane keeps its real size, so a return re-measures nothing: 0 re-measured cards and a 164 fps first pan on a 400-card canvas in the release bench (`g_tab_return`); without a layout flip the return measures 27–32 ms against 42 ms with one. | `display: none` (every mounted card sized 0 → real, and React Flow re-measures them all on the way back); unmounting the canvas (React Flow state lost). |
| `content-visibility: hidden` stays in the hidden rule, as a load-bearing guard. | React Flow writes an inline `visibility: visible` on every measured card and gives cards and ports `pointer-events: all`, so without it the cards paint over and take clicks from tabs without positioned panes (the smoke's `tabs:no-paint-through`); it also skips the hidden canvas's style, layout and paint while background patches land. | `visibility` alone; dropping it as "optional". |
| TabsBar is always mounted inside the canvas view. | A strip that appears and disappears with the tab changes the canvas's height on every switch. | Rendering the strip only on the Canvas tab. |
| Off the canvas, the strip renders an empty placeholder of its own height. | Rendering nothing grows the pane above it by 300 px and shrinks it again on return — a resize every round trip. | `null`; keeping the whole strip rendered while hidden (a second editor and preview fighting the Studio for the active document). |
| `has-canvas-timeline` on the body follows the strip's `open` flag alone. | With the hidden canvas laid out, toggling it on every tab switch re-lays out the dock for nothing. | `open && onCanvas`. |
| "Am I on the canvas" is `useApp.view`, never element visibility. | A hidden canvas is laid out; its geometry cannot tell. | Reading `offsetParent` or a bounding box. |
| The key router's liveness check reads the `visibility` property (`rootShown` with `checkVisibility({ visibilityProperty: true })`). | The default `checkVisibility()` ignores `visibility: hidden`, so a laid-out hidden root would count as live; a tab change already resets the active surface, so this is defence in depth. | Relying on `content-visibility` alone. |
| The Inspector's `MediaView` yields its decoder while the canvas is not the visible tab (`yieldSlot = fullscreen \|\| !onCanvas`). | A hidden Inspector would keep decoding and driving the shared playhead behind the Studio and the Library pane (I17). | Unmounting the Inspector on a tab switch. |
| Nothing polls the canvas's rectangles on a timer while another tab shows. | A read inside the hidden subtree forces a layout of what `content-visibility` skipped; the readers that exist are event-driven. | Timer-driven geometry reads. |

### Keys and modals around the canvas

| Decision | Why | What we rejected |
| --- | --- | --- |
| Every key event has ONE owner: the surface the user clicked last (with its declared `extends`, then the tab root, then `app`); only `router.ts` listens to keys. | Keys follow where the user is, not who registered first; Delete after a click in the Terminal never deletes cards, and Ctrl+Z undoes the panel the user just used. | Capture-phase listeners per component with `stopImmediatePropagation`; a global key table. |
| Plain Space is pointer-routed and walks only the surface under the pointer's OWN table. | Space over the canvas pans even after a click in the strip; over the Inspector or the Navigator (which extend the canvas for every other key) the pan hold would blur the focused control and stop a button's Space while panning nothing. | Walking the pointer surface's whole chain; a Space binding on the Inspector just to shadow the hold. |
| The Inspector, the Navigator and the Terminal drawer are surfaces: the first two extend the canvas with no keys, the drawer extends the tab root with none. | Delete after a click in the Inspector or the tree deletes the selection once; the log is not the cards. | Leaving them outside every surface (the last canvas click would keep the keys). |
| The strip is its own surface extending the TAB ROOT, naming the `studio` history; Ctrl+R lives on `tab:canvas`. | A key the strip does not bind must never fall to the cards beside it; the Studio tab must not toggle the canvas strip. | The strip extending the canvas; Ctrl+R in the timeline table. |
| `/` is a `tab:canvas` binding acting on the Navigator's search handle; with no panel open it answers null. | The key works from every surface of the Canvas tab, and is the Navigator's only while it is open; nothing renders from the handle, so it needs no store. | A document listener in the panel; a store field; opening the Navigator on `/`. |
| Every popup pushes a key table (`useModal` / `ctx.surfaces.pushModal`); the top modal comes before the project gate. | A modal owns its keys wherever it shows — the palette on the project gate closes on Escape; a dialog over the viewer closes first. | Each popup listening on its own; the gate first. |
| `useModal` reads its bindings live from the latest render and pushes again only when the id or block flag changes. | Dialogs, the viewer and consent close over component state; a push per render would reorder the modal stack. | Freezing the first render's bindings; pushing on every render. |
| The fullscreen viewer and dialogs are BLOCKING modals: an unbound key goes nowhere. | A non-blocking viewer lets Space fall through to the pan hold and Delete to the cards behind it. | Non-blocking viewer tables. |
| The eyedropper's modal is non-blocking. | Escape disarms it while every other key keeps working. | A blocking eyedropper. |
| The cheatsheet and Settings → Shortcuts are built from the registered surfaces, grouped by surface; a clash is two keys on one combo inside ONE surface. | A row is a key that works where it is listed; plugin tables appear with no hand list; the same key on two surfaces is legal. | A hand-written list; a static "group" field on each row. |
| Ctrl+K and F8 are `chrome` bindings that run even inside a text field, on every tab and on the gate. | A palette that works on one tab is not a palette; a debug overlay is chrome, not editing. | A canvas-only palette. |
| F8 toggles the HUD, never Ctrl+Shift+D. | The WebView keeps the browser's own accelerator chords while zoom hotkeys are on; a chord Chromium owns never reaches the page. | Rebinding a browser chord. |

### The canvas tabs, the zoom pill and the bottom dock

| Decision | Why | What we rejected |
| --- | --- | --- |
| The tab strip holds tabs, "+" and the JSON export only; Rename / Duplicate / Delete… live in the tab's right-click menu. | A strip of icons per tab reads as noise; a required `mode` on `workspace.deleteCanvas` keeps delete out of a bare Enter. | Delete and duplicate icons on every tab. |
| A menu on a tab that is not the open one switches to it first, then acts. | The `workspace.*` commands act on the OPEN canvas by contract; the Navigator does the same. | A `canvasId` parameter on every workspace command. |
| The cursor tools are the left group of the zoom pill, a child of `.canvas-stage-main`, and nothing hides the pill. | The strip under the canvas hides the dock, never the tools; the app's `ReactFlowProvider` supplies the viewport outside `<ReactFlow>`. | Tools in the dock with a CSS exception; the pill as a `<ReactFlow>` child. |
| The pill holds FOUR cursor tools: Select, Hand, Zoom and Text (T); the Text tool places one label per click and returns to Select, and the dock's Text button, the pane's double-click and the pane menu's "Add text" dispatch the same `canvas.addTextNote`. | Free text is a cursor gesture in Excalidraw, the model the canvas follows; one command behind every door keeps an agent's reach equal to a finger's (I18). | A Note card button only; a sticky text tool. |
| The pill reads only the zoom (`useStore` on `transform[2]`). | `useViewport` re-renders it on every pan frame; a pan must re-render no chrome. | `useViewport`. |
| The pill replaces React Flow's controls; there is no minimap. | A minimap re-renders on every change of a populated canvas; the pill dispatches commands like everything else. | React Flow's `<Controls>` and `<MiniMap>`. |
| The bottom dock renders ONLY node-type manifests' `ui.dock` declarations, grouped by `group`, sorted by `order`, with a divider only between groups; it renders nothing when every item is hidden. | Zero branching in the dock; a plugin's node type gets its button by declaring one; no empty pill. | Tool manifests; the dock inferring a button from a category; a hand-written button list. |
| A dock declaration carries its own `command` + `params` (+ `draggable` when the command accepts `pos`). | Text and Import are not "add a node of this type"; a plugin's button runs the plugin's command. | `canvas.addNode { type }` for everything. |
| The user layout is ONE kernel setting (`kernel.dockItems`, JSON `{ hidden, order }`) edited through `settings.set`; garbage is ignored. | The Settings tab and an agent share the door; a hand-edited setting must never break the dock. | A `dock.configure` command; per-item settings. |
| Groups stay together when the user reorders. | A divider between every button reads as noise. | Flat reordering across groups. |
| Dock dragging is pointer events + a ghost element, never HTML5 drag-and-drop. | The desktop shell's OS file-drop handler swallows HTML5 drag events in WebView2 on Windows, and the app needs that handler for real file paths. | HTML5 `draggable`; a drag-and-drop dependency. |
| A drag under 5 px is a click (add at the view's centre); a drop lands only when the pointer is over `.react-flow`. | One button serves both gestures without a mode; a drop on a panel must not add a card off-screen. | Separate click and drag affordances. |
| `tests/dock.characterization.test.ts` greps the dock files for a node entry or type literal. | The rule "no node entry in the dock" must fail a build, not a review. | Trusting code review. |

### The left dock and the Navigator

| Decision | Why | What we rejected |
| --- | --- | --- |
| The left dock is an icon strip + ONE open panel from the `sidebarPanels` registry; core registers Navigator (0) and Lines (10), the Library plugin registers Library (20). | Figma's shape; one panel at a time keeps the canvas wide; a disabled plugin takes its icon with it. | A `canvas-left` slot without icon / order / title; several panels open at once. |
| `libOpen.canvas` is DERIVED from `sidebarPanel === "library"`; `setLibOpen("canvas", …)` drives the dock. | One state, two names — the Inspector's yield rule and the Escape binding keep reading the flag they read. | Two flags that could disagree. |
| The open panel and the width persist per user (`bcv:sidebarPanel`, `bcv:sidebarW`); the width is clamped at render (220 px … 60 % of the window). | A layout choice is personal, not project data; a width saved on a larger screen must still fit. | Storing them in the project; clamping only on write. |
| Ctrl+B is `sidebar.toggle`; the strip icon of the open panel collapses; no dock head has a collapse icon. | One rule for every panel. | A per-panel collapse button. |
| A remembered panel that has left the registry (a disabled plugin's) counts as collapsed, so the next toggle OPENS a panel. | Otherwise the first Ctrl+B "collapses" nothing. | Erroring on the stale id. |
| The resize handle and the Escape binding that closes the Library panel write view state directly — the one I18 exception. | Pure view state with no agent meaning; everything an agent could want is behind `sidebar.*`. | A `sidebar.setWidth` command. |
| A panel may hide the generic head through `data-panel` and draw its own (the Library does). | One panel needs it; the attribute hook is one CSS rule; a registry field can follow when a second panel asks. | A `head` field on the contribution. |
| The Navigator's model comes from the graph index (`useNavigatorModel`), rebuilt once per STRUCTURE change; the selection is the index's joined `selectedKey`. | A drag frame or a selection click never rebuilds the tree or re-renders the panel; a build is about 1 ms at 600 cards, under the 2 ms budget. | Calling the selector on every store change; subscribing to `s.nodes`. |
| Only generators parent; a result card nests by the `result` edge or `data.genId`; one level deep; children always follow their parent; canvas order otherwise. | A card whose edge is gone still nests; a `genId` pointing at a card must not hide the row under a parent that is never drawn. | Multi-level nesting; sorting by name / type. |
| The search runs over precomputed haystacks, every token must match, debounced 60 ms. | Never search at keystroke rate, never over React. | Searching the DOM; a per-keystroke rebuild. |
| The panel keeps no selection; every gesture is `nav.focusNode` / `nav.select` / `node.rename` / `canvas.*`, and selection never snapshots. | The canvas and the tree must always agree; an agent gets the same gestures. | A local selection mirrored on change. |
| The selection-sync effect runs on selection changes only, through the pure `selectionSyncPlan`, and skips changes the tree itself made. | Keyed on the list, it would undo a collapse the user just made and re-scroll on every drag frame. | Syncing on every render. |
| A click is `nav.focusNode` (select + glide); ↑ / ↓ only select. | Centring on arrow keys makes browsing jumpy. | Click = select only. |
| The tree's arrows, Enter and Escape are the tree widget's; Delete is not — it reaches the canvas's binding through the navigator surface, once. | One owner per key; Delete must not fire twice. | A Delete branch in the tree. |
| A Navigator row shows a status as a STATIC dot from the one presentation, only for states worth seeing; a healthy card has no dot. | An infinite animation on hundreds of repeated rows repaints every frame; a green "ready" dot on every media row is noise. | A pulsing dot; a dot on every row; the raw status word on the row. |
| In-house windowing past 200 visible rows (24 px rows, overscan 8). | A dependency for one fixed-height list is not worth its weight; forty lines suffice. | `react-window`; rendering everything. |
| The 2 ms selector budget is instrumented by `model.ms` and a rate-limited Terminal debug line. | A number a developer reads, not a Processes counter that would mislead. | A Processes card for one number. |
| `upstream` walks `result` edges backwards; `upstream+results` forwards; `note` edges (an older save's or a plugin's annotation) are never followed. | A copied card without its generator cannot be re-run; an annotation is commentary, not lineage. | ref / link only. |
| Rename / Duplicate / Delete are offered for the OPEN canvas only; another canvas offers "Open". | The `workspace.*` commands act on the open canvas; switching as a side effect of a rename would surprise. | Switch-then-rename chains. |
| The Navigator's class names are `navp-*`; only the shared row classes are reused. | The Documents tab's DocNav owns `.nav-head` / `.nav-section`; a shared name stacks its headers with a stray border. | Sharing the header classes. |

### The Inspector

| Decision | Why | What we rejected |
| --- | --- | --- |
| The Inspector is ONE core `canvas-right` contribution registered at module evaluation ahead of the plugins. | Insertion order puts it left of any plugin panel; core tabs register the same way. | A settings-plugin contribution; several registered panels (a plugin could land between them). |
| Sections, not branches: anything that varies by card type is a registry section with `appliesTo`; the panel never tests a type. | A plugin's node type joins for free; zero type literals in the panel. | `type === "asset"` lists. |
| `appliesTo.dataTypes` is manifest-driven through `mediaTypeOf` (a non-system out port's resolved type). | The manifest already says what a card emits; a generator's kernel-owned port is not media. | A `kind` field the panel reads. |
| `media` means image or video; `audio` names sound. | The colour grade must never apply to sound; sound gets its own sections and its own stage (`AudioView`). | A separate registry for sound. |
| ONE column: the preview, then for sound the Audio section, then the collapsible Details block; the grade keeps a LEFT aside for pictures only. | The picture's place is fixed so editors never hunt for it; the grade is big; sound has no grade. | Three asides for every card; a subpanel beside the preview. |
| Core registers no Edit sections; speed lives in the Adjust panel, trim on the strip; the Edit button renders only for a plugin's `edit` sections. | Cuts belong on a timeline; an empty tab is a lie. | An Edit tab with trim sliders. |
| The Inspector reads `selectedCount`, `selectedKey` and the one card's `useNodeContent`; every section reads the index hooks. | A drag replaces the node object every frame without changing its data; a click on another card must not re-render the column. | Subscribing to `s.nodes`; a `useCanvas` selector per section. |
| The header wears the card's status as ONE inline pill in `always` mode, only for types whose manifest shows a status; it subscribes to that one card's run. | One presentation for every surface; a note or a generator would only ever say Idle. | A pill on every card; reading a status word from the card's data. |
| `inspector.reveal { sub }` is ONE command per click: a single click opens the preview alone, a double click expands the Details block. | The most common gesture must not double the action log. | `inspector.toggle` + `inspector.toggleSub` from the canvas. |
| A card's double click opens the Inspector with details (and the strip); fullscreen is the preview's double click, Shift+F, the toolbar button or `media.fullscreen`. | The Inspector is the player; four doors to fullscreen remain. | Fullscreen on the card. |
| `inspector.toggle` is the Inspector's only door; the rail and the ✕ dispatch it. | I18 — an agent could not open the Inspector if the rail wrote the store. | `setInspectorOpen` from a control. |
| Live slider values live in `useLiveEdit`, never the store; the commit command snapshots once (I19). | A live store patch plus a snapshot at commit captures the post-drag state and undo becomes a no-op; the override gives fifty steps → zero entries, one commit → one entry, undo → the pre-gesture value. | Live store patches + a gesture-start snapshot from the UI. |
| The data-changing commands are `undo: "internal"`; their bodies snapshot once and only on a real change. | One user action = one snapshot (I5); the roster forbids `"boundary"`. | `"boundary"` snapshots at the bus. |
| The commit command clears the override in a `finally`; every section clears it on unmount. | A refused value or an abandoned gesture must never leave the preview on a value the store never got. | Clearing only on success. |
| `isEditableTarget` ignores range, checkbox, radio and button inputs; `SliderRow` blurs on a pointer commit. | A focused slider would swallow Ctrl+Z, so undo would "not work" after every drag. | Special-casing undo. |
| The slider row is label + editable readout + a snapping track — no number box, no preset buttons; speed rides a log track. | Extra inputs steal the keyboard; the snap points do the presets' job; 0.5 / 1 / 2 / 4 sit evenly. | Presets as buttons. |
| A keyboard step commits the DOM value WITHOUT the magnetic snap. | A step to ±1 must settle there, not be pulled back to a snap point. | Snapping on every commit. |
| Absent means default: a 1× speed, a whole-clip trim, a default grade and an empty name are stored as no key. | `undefined` keys drift into saved documents and recipes. | Writing explicit defaults. |
| Tags and categories are card data (`tags[]`, `categories[]`) written by `node.setTags` and mirrored to the Library twin through the seam. | A card need not be filed to be tagged; the Library's facets stay the search index. | Library-only tags. |
| The Library section shows the full form for EVERY media card; a card not in the Library is filed on its first commit. | Nobody should meet a "Send to Library" hurdle to describe a clip. | A Send-to-Library button ahead of the form. |
| The toolbar offers Transcribe / Copy SRT / Save .srt by `hasCommand()` and labels provider doors by `commandTitle()`. | Core never names a plugin; the buttons vanish with the plugin. | Type checks; literal plugin names. |
| A plugin may take the whole preview area with `ctx.inspector.registerPreview`; the first match by order wins over `MediaView`. | The sequence card needs the Studio's player as its preview. | A `predicate` on MediaView. |
| `media.screenshot` takes the frame of the MOUNTED preview (newest surface wins) and is `NOT_READY` otherwise; the shot is a canvas card beside the clip, left UNSELECTED. | "What you see is what you get" — a hidden decode could land on another frame; selecting the shot pulled the Inspector off the clip the user was watching (Shift+S twice jumped to the screenshot). | An offscreen decode at the playhead; a Library ingest first; selecting the new card. |
| `editor.screenshot` defaults to Shift+S; `media.fullscreen` to Shift+F. | Plain F is "fit everything"; a contextual F would surprise. | Overloading F by context. |
| The width key is `inspector-v2` (default 560). | Widths stored under the first key are narrow ones; the wider default must actually show. | Migrating the stored value. |
| The real clip length is `mediaDurationSec`, written through the background patch queue; `durationSec` keeps meaning "requested". | `gen.rerun` re-requests `durationSec`; overwriting it would change the re-run; a learned fact is not a user action (no snapshot). | Overwriting `durationSec`; a direct store write. |
| The Inspector head carries a ✕ and the aside a resize grip. | A panel you can only close from elsewhere is a trap. | A header with the name only. |
| The scroll rule: every link of the flex chain carries `min-height: 0`, the body `flex: 1 1 auto; min-height: 0; overflow-y: auto`. | Without it a flex child refuses to shrink and the panel grows off screen instead of scrolling. | Fixed heights. |

### Playback in the Inspector and the strip

| Decision | Why | What we rejected |
| --- | --- | --- |
| A playhead is a CLOCK (`clocks.inspector`), never React state and never a store written per frame; readers draw imperatively, a component takes at most a quarter-second bucket. | With the clock, a 400-card pan with the Inspector playing takes 0 store writes a second and holds 165 fps (release bench). | A playhead in React state; a store field written per frame (about 165 writes a second, each waking every subscriber). |
| `attachPlaybackLoop` is the ONE loop over a playing element: rVFC-paced, only between play and pause, the trim wrap inside. | One loop to reason about; an idle app requests no frames (10 s of idle time = 0 frame requests in the test). | A perpetual `requestAnimationFrame` per view. |
| The loop wraps at the media's own end too when looping, swallowing the end-of-media pause. | rVFC's last frame lands one frame before the end, so an untrimmed clip would stop instead of looping. | A larger end epsilon (cuts the loop's tail); the native `loop` attribute (ignores the In point). |
| The newest driver of a clock wins; the fullscreen viewer drives none. | One driver per clock; the viewer is a second look, not the transport. | First-claim tokens. |
| Playback pauses while the document is hidden and resumes only what it paused itself; the loop stops when the Inspector closes or the tab changes. | A hidden or closed player must cost nothing. | Playing on in the background. |
| `kernel.inspectorPlayback` is `play` (the default: video plays on select, sound waits for its button) or `still` (the poster until a click), written only through `settings.set`; it applies to the canvas Inspector only. | The owner wants the Inspector to be the player; "still" makes the canvas truly idle; passing `true` for every kind would make sound cards blast on select. | `autoPlay = mode === "play"`; tying the Library pane to it. |
| The Inspector-to-strip sync is a pure module of discrete events: pause, seek and ended each commit the strip's transport once; the line reads a mapped view of the clock. | Testable headless; no per-frame mirror between two stores. | Effects inside the panel mirroring every frame. |
| Echo prevention is idempotence: the strip asks the Inspector to seek only when the Inspector does not already stand there (within 0.03 s). | The Inspector's own commit comes back as a transport change and must stop there. | A "syncing" flag. |
| The strip's commands read `livePlayhead()` while the Inspector plays its card. | With the transport committed only on events, a split or a snap would read a stale playhead. | Reading the committed playhead everywhere. |

### Menus, popovers, dialogs, toasts, viewers

| Decision | Why | What we rejected |
| --- | --- | --- |
| ONE context menu opened through `openCtxMenu`; every surface uses it. | One look, one clamp, one hint rule. | Per-surface menus. |
| The canvas's rows are pure builders (`canvasMenus.ts`) pinned by a snapshot; the handlers only open the menu. | The rows, and what each dispatches, are testable in Node. | Builders inside the handlers. |
| The menu clamps itself inside the window (measure, then `clampToWindow`); a taller menu scrolls. | A menu near the bottom or right edge would run off screen with its last rows unreachable. | Positioning at the raw click point. |
| Flyouts are portals fixed at the row's edge, opening left when the right has no room. | Inside the menu a flyout is clipped by the menu's scroll box. | Nested absolute flyouts. |
| Shortcut hints are `hint`s drawn at the row's right edge; `splitHint` lifts a trailing "(Ctrl+X)" out of a label. | Labels stay readable; existing callers need no change. | Hints inside the label text. |
| A plugin's menu rows come from the `nodeMenus` registry as a function of the clicked card and the selection. | A contribution, never a type literal in the canvas. | `hasCommand` checks in core for every plugin. |
| The dashed selection box lets clicks through; a selection's menu is reached from a selected card. | Clicks through the box reach the cards under it. | A menu on the box. |
| A card's floating chrome is ONE popover at a time, a portal into `.canvas-stage-main`, closed by a gesture or an outside press, with one document listener only while open. | The card never grows or gets clipped by `contain`; a window listener per card costs every card a listener. | Menus inside the card; a window `pointerdown` listener per card. |
| A setting with a few values (a generator's aspect and duration, the Transcribe card's model / language / vocals) is a button opening the one `ChoiceMenu` in the popover; never a native `<select>` inside a card. | The browser's own popup drew grey rows in its own font outside the theme and was clipped by the card's box. | `<select>` elements in live bodies. |
| ONE popup system (`dialogs.tsx`) with caller-supplied actions; `ctx.ui.dialog / prompt / confirm` for plugins; never `window.prompt` / `window.confirm`. | Every prompt in the app's own style, closable by ✕, Escape and a click outside; a form may keep the dialog open by returning `false`. | Per-feature modals; browser prompts. |
| Each dialog is a blocking modal whose table is `dialogBindings`: Escape closes, Enter runs the primary action unless the caret is in a textarea, a field or a button. | The top dialog owns the keys; a textarea needs its newline; a focused button must not fire twice. | One capturing listener per dialog. |
| Small confirmations use the in-place × → ✓ tick, not a popup. | A dialog for every tab delete is heavy; leaving the row disarms it. | A confirm dialog per delete. |
| A toast keeps at most one action button and the store keeps the last four; an actionable toast lives longer. | Toasts are glances; one button is reachable, two is a form. | Rich toasts. |
| The fullscreen viewer's card form is the same `MediaView`; plain Left / Right step siblings; modified arrows reach the transport. | Trim, speed and grade apply by construction; the frame-step keys yield to sibling stepping. | A second player; Alt+arrows for siblings. |
| Ctrl+Space is `view.focusWorkflow` on the canvas surface, and the pan hold matches plain Space only; inside the viewer the same chord stays play / pause. | Two meanings never collide: modifiers decide, and the viewer's modal owns its keys while it is up. | A pan hold on any Space (Shift+Space panned too). |
| The fit in `view.focusWorkflow` waits two animation frames. | The canvas is wider only once the panels have left the layout. | Fitting synchronously. |
| The palette lists unavailable and parameter-needing commands with a badge instead of hiding them. | The badge is more honest; the list proves the registry is complete. | Filtering them out. |
| The status bar's chip counts live runs from the run registry, re-counted on the run lifecycle events only; its ring spins only while a run is running. | Progress arrives about five times a second and the chip does not show it; one animated glyph outside the canvas is enough. | Re-counting on every `run.*` event; a second busy chip beside the shell bar's. |
| The Terminal drawer is a plugin's `shell-bottom` panel above a core shell bar; the bar disables its button when the plugin is off and reads only the log's counters. | The plugin owns the drawer; the bar is chrome on every tab and must never re-render per line. | A core Terminal; a Terminal tab; the bar reading the lines. |
| While the view moves, the canvas's one GPU layer is remade once a zoom-out passes the tile budget, and the hint stays off on windows denser than 10 Mpx. | A layer keeps its raster scale; an unbounded long zoom-out exhausts GPU tile memory (197 out-of-memory signals in one sweep at 400 cards) and the Inspector, tab strip and docks flash black; with the bound, 0 signals, for one heavier frame (60–97 ms) per long zoom-out. | Letting the layer drift without bound; a permanent `will-change`. |

## Rules that must hold

- Every control in this chapter dispatches a command (I18); the only direct store writes are pure view state — panel widths, the Escape binding that closes the Library panel, a Shift-click's selection toggle (I12's selection exemption).
- One gesture = one snapshot (I19): a slider's live value lives in `useLiveEdit`, the commit command snapshots once; background patches (`mediaDurationSec`) and selection changes never snapshot (I5).
- The shell renders registries: never a literal tab, panel, sidebar panel, dock button or menu row in `BrollCanvasApp`, `TopBar`, `DockBar`, `LeftDock`, `InspectorPanel` or the canvas's menus; [dock.characterization.test.ts](../../tests/dock.characterization.test.ts) greps the dock, [tabsRegistry.test.ts](../../tests/tabsRegistry.test.ts) the tabs.
- Sections, not branches: the Inspector decides what applies through `appliesTo` and `mediaTypeOf`, never through a card-type check; `dataTypes: ["media"]` excludes audio.
- The canvas is mounted and hidden on every other tab, never `display: none`, with `content-visibility: hidden` in the hidden rule ([canvasHidden.test.ts](../../tests/canvasHidden.test.ts) greps both); a canvas component that goes away off the canvas keeps its box; "am I on the canvas" is `useApp.view` (I9).
- The Inspector's `MediaView` yields its decoder while the canvas is hidden or the fullscreen viewer is up (I17: one decoder app-wide for the preview surfaces).
- No panel subscribes to `s.nodes`: the Inspector reads `selectedCount` / `selectedKey` / one card's content, the Navigator the index's model and `selectedKey`, every section the index hooks ([canvasSelectors.gate.test.ts](../../tests/canvasSelectors.gate.test.ts), no allowlist).
- A playhead is a clock: nothing writes a store or renders React per video frame; `attachPlaybackLoop` is the one loop over a playing element.
- One key owner per event (invariant K): only `router.ts` adds key listeners ([keyRouter.gate.test.ts](../../tests/keyRouter.gate.test.ts), no allowlist); a component binds keys on a surface or pushes a modal; a component that needs a held modifier reads `useHeldModifier`.
- No `has-canvas-timeline` rule may reach `.zoom-ctl` or `.cursor-tools`; the body class is never a class a component uses for itself (the strip's own is `.canvas-tl-open`).
- A card's status reaches the chrome only through the one presentation (`useNodeStatus` + `StatusPill` / the Navigator dot); no row or header shows a raw status word, and no status glyph on a repeated row animates.
- Selection never snapshots and is never kept twice; the Navigator reads the selection from the index.
- `window.prompt` / `window.confirm` never appear; popups go through `dialogs.tsx` or `ctx.ui.*`.
- The dock's user layout is the one setting `kernel.dockItems`; a garbage value yields the declared layout.
- A tab id, a panel id and a node type id are read from registries and compared as strings (C20); an unknown icon name draws a cube, never a crash.
- The React Flow instance is forgotten when the project gate unmounts the canvas (corner case C3: `clearRf` on unmount).
- The Terminal's ring keeps errors ahead of chatter (C17); the shell bar's counts read the log's counters.
- Never bind an app chord to a Chromium / Edge accelerator (Ctrl+Shift+D never reaches the page); F8 is the HUD.

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [BrollCanvasApp.tsx](../../src/BrollCanvasApp.tsx) | The app shell: the boot chain, the gate branch, the layout tree with `.view-host` and the hidden canvas view, the boundaries; installs the key router at module load. |
| [PluginSurfaces.tsx](../../src/canvas/PluginSurfaces.tsx) | `PluginTabs`, `PluginOverlays`, `PluginPanels({ slot })` — the registry renderers. |
| [ui.ts](../../src/kernel/registry/ui.ts) | The tabs / overlays / panels / sidebar panels / node menus registry, `PanelSlot`, `nodeMenuItems`. |
| [TopBar.tsx](../../src/canvas/TopBar.tsx) · [TabsBar.tsx](../../src/canvas/TabsBar.tsx) | The project chip and the registry's tabs; the canvas tabs, "+", JSON, the inline rename, the tab menu. |
| [ZoomControls.tsx](../../src/canvas/ZoomControls.tsx) · [CursorTools.tsx](../../src/canvas/CursorTools.tsx) | The zoom pill and its cursor tools. |
| [DockBar.tsx](../../src/canvas/DockBar.tsx) · [dockItems.ts](../../src/canvas/dockItems.ts) · [dockDrag.ts](../../src/canvas/dockDrag.ts) · [dockSettings.tsx](../../src/canvas/dockSettings.tsx) | The bottom dock: the pure item derivation, the pointer-ghost drag, Settings → Dock items. |
| [nodeManifests.ts](../../src/canvas/nodeManifests.ts) | The core manifests declaring the Text and Import dock buttons. |
| [ToolsRail.tsx](../../src/canvas/ToolsRail.tsx) · [StatusBar.tsx](../../src/canvas/StatusBar.tsx) · [RenameBar.tsx](../../src/canvas/RenameBar.tsx) · [CanvasVeil.tsx](../../src/canvas/CanvasVeil.tsx) · [EmptyHint.tsx](../../src/canvas/EmptyHint.tsx) | The right rail, the corner readout with the live-runs chip, the F2 field, the loading veil, the blank-canvas hint. |
| [flowHandlers.ts](../../src/canvas/flowHandlers.ts) · [canvasMenus.ts](../../src/canvas/canvasMenus.ts) | The card click / double-click doors (`inspector.reveal`), the menu handlers, the `bcv:card-drop` event; the right-click row builders. |
| [NodePopover.tsx](../../src/canvas/shell/NodePopover.tsx) · [ChoiceMenu.tsx](../../src/canvas/shell/ChoiceMenu.tsx) | The one card popover: portal, placement, closing rules; the one list-of-choices menu it shows. |
| [TextToolOverlay.tsx](../../src/canvas/TextToolOverlay.tsx) | The T tool's click layer: one label per click through `canvas.addTextNote`, then back to Select. |
| [src/sidebar/](../../src/sidebar/) | `LeftDock.tsx` (strip + panel), `register.ts` (Navigator, Lines), `LinesPanel.tsx`, `icons.ts` (the one icon resolver). |
| [LinesNav.tsx](../../src/canvas/LinesNav.tsx) | The Lines & B-Rolls navigator the `lines` panel wraps. |
| [src/navigator/](../../src/navigator/) | `NavigatorPanel.tsx`, `selector.ts` (the pure model + search + sync plan), `windower.ts`, `highlight.ts`, `searchHandle.ts` (the `/` key's target). |
| [useCanvasIndex.ts](../../src/state/useCanvasIndex.ts) | The index hooks the chrome reads: `useCanvasKey`, `useNodeContent`, `useNodeData`, `useNodeFacts`, `useStructureDerived`, `useNavigatorModel`. |
| [copyScopes.ts](../../src/canvas/copyScopes.ts) | `scopeIds` — nodes / upstream / upstream+results. |
| [src/inspector/](../../src/inspector/) | `InspectorPanel.tsx`, `register.ts` (the core sections and adjust tabs), `liveEdit.ts` (`useLiveEdit`), `nodeEdits.ts` (the command bodies), `SliderRow.tsx`, `RangeDual.tsx`, `sliderMath.ts`, `format.ts`, `sections/` (adjust, speed, nameInfo, tags, provenance), `grade/` (the Basic and HSL tabs). |
| [inspectorSections.ts](../../src/kernel/registry/inspectorSections.ts) | The sections / adjust tabs / previews registry, `mediaTypeOf`, `sectionsFor`, `previewFor`. |
| [src/canvas/status/](../../src/canvas/status/) | `StatusPill`, `useNodeStatus`, `presentation.ts`, `statusUi.ts` (`statusUiFor`), `runCounts.ts`, `staleTicker.ts`. |
| [MediaView.tsx](../../src/media/MediaView.tsx) · [AudioView.tsx](../../src/media/AudioView.tsx) | The one preview box and its sound stage. |
| [playClock.ts](../../src/kernel/media/playClock.ts) · [playbackLoop.ts](../../src/media/playbackLoop.ts) · [useClock.ts](../../src/media/useClock.ts) · [inspectorPlayback.ts](../../src/media/inspectorPlayback.ts) | The clocks, the one playback loop and `pauseWhileHidden`, the clock hooks, the playback setting. |
| [InterfaceSettings.tsx](../../src/shell/InterfaceSettings.tsx) | Settings → Interface: the interface scale and the Inspector's playback. |
| [Fullscreen.tsx](../../src/media/Fullscreen.tsx) · [fullscreenNav.ts](../../src/media/fullscreenNav.ts) · [previewVideos.ts](../../src/media/previewVideos.ts) · [screenshot.ts](../../src/media/screenshot.ts) | The viewer's two forms and their key tables, the sibling ring, the mounted-preview stack, the screenshot body. |
| [displayable.ts](../../src/preview/displayable.ts) | `isDisplayable` — what the viewer may show. |
| [ContextMenu.tsx](../../src/canvas/ContextMenu.tsx) · [menuHint.ts](../../src/canvas/menuHint.ts) | The clamped menu, the portal flyouts, `clampToWindow`, `splitHint`. |
| [dialogs.tsx](../../src/ui/dialogs.tsx) | `openDialog`, `promptDialog`, `confirmDialog`, `dialogBindings`, `DialogHost`, `useDialogs`. |
| [SequenceTabs.tsx](../../src/plugins/studio/SequenceTabs.tsx) | `DeleteTick` — the × → ✓ confirmation. |
| [Toasts.tsx](../../src/canvas/Toasts.tsx) · [appStore.ts](../../src/state/appStore.ts) | The toast list; the chrome state (`view`, `tool`, `sidebarPanel`, `sidebarW`, `libOpen`, `inspectorOpen`, `inspectorSub`, `adjustOpen`, `inspectorW`, `fullscreen`, `ctxMenu`, `toasts`, `paletteOpen`, `cheatsheetOpen`, `renamingNode`, `canvasOpening`). |
| [CanvasTimelinePanel.tsx](../../src/plugins/studio/CanvasTimelinePanel.tsx) · [inspectorSync.ts](../../src/plugins/studio/inspectorSync.ts) · [timeline/surfaces.ts](../../src/plugins/studio/timeline/surfaces.ts) | The strip under the canvas, its sync with the Inspector clock, its key surfaces and the Ctrl+R row. |
| [SequencePreview.tsx](../../src/plugins/sequence-node/SequencePreview.tsx) · [InspectorLibraryMeta.tsx](../../src/plugins/library/InspectorLibraryMeta.tsx) · [AudioSection.tsx](../../src/plugins/python-models/AudioSection.tsx) · [LibraryPanel.tsx](../../src/plugins/library/LibraryPanel.tsx) · [TerminalPanel.tsx](../../src/plugins/terminal/TerminalPanel.tsx) | The plugins' contributions this chapter draws: the sequence preview, the Library form, the Audio section, the Library dock panel, the Terminal drawer. |
| [ShellBar.tsx](../../src/shell/ShellBar.tsx) · [ErrorBoundary.tsx](../../src/shell/ErrorBoundary.tsx) | The bottom bar and the crash card. |
| [router.ts](../../src/shortcuts/router.ts) · [route.ts](../../src/shortcuts/route.ts) · [coreSurfaces.ts](../../src/shortcuts/coreSurfaces.ts) · [useSurface.ts](../../src/shortcuts/useSurface.ts) · [surfaces.ts](../../src/kernel/registry/surfaces.ts) | The one key listener, the pure decision, the core surfaces, `useModal`, the surface registry ([chapter 16](16-shortcuts-tests-and-styling.md)). |
| [CommandPalette.tsx](../../src/commands/CommandPalette.tsx) · [Cheatsheet.tsx](../../src/shortcuts/Cheatsheet.tsx) · [shortcutGroups.ts](../../src/shortcuts/shortcutGroups.ts) · [keymap.ts](../../src/shortcuts/keymap.ts) | Ctrl+K, `?`, the grouping by surface, the fixed `SHORTCUTS` rows and the rebindable `KEY_ACTIONS`. |
| [view.ts](../../src/commands/defs/view.ts) · [inspector.ts](../../src/commands/defs/inspector.ts) · [nav.ts](../../src/commands/defs/nav.ts) · [sidebar.ts](../../src/commands/defs/sidebar.ts) | The `view.*` / `tool.set` / `help.*`, `node.*` / `trim.set` / `speed.set` / `inspector.*` / `media.*`, `nav.*` and `sidebar.*` command definitions. |
| [src/styles.css](../../src/styles.css) | `.view-host`, `.canvas-view.is-hidden`, `.zoom-ctl`, `.cursor-tools`, `body.has-canvas-timeline .dock`. |
| [tests/](../../tests/) | `canvasHidden`, `dock.characterization`, `sidebar`, `navigator.selector`, `navigator.panel`, `nav.commands`, `copyScopes`, `inspector.*` (schema, sections, commands — the I19 gesture proof —, fullscreen, panel, slider), `playback.characterization`, `media.idle`, `keyRouter`, `keyRouter.gate`, `shortcutGroups`, `nodeLive`, `nodeStatus.presentation`, `canvasMenus`, `dialogs`, `menuHint`, `tabsRegistry`, `movingHint`. |
| [docs/handbook/inspector.md](../handbook/inspector.md) · [navigator.md](../handbook/navigator.md) · [sidebar-and-dock.md](../handbook/sidebar-and-dock.md) · [command-catalog.md](../handbook/command-catalog.md) | The Docs Hub pages for these parts and the command catalog. |

## Things that trip people up

- **Adding a button to the dock by editing `DockBar.tsx`.** The characterization test greps the dock files and goes red. Declare `ui.dock` on the node-type manifest instead; the button appears, grouped and ordered, and leaves with the plugin. A cursor tool belongs in `CursorTools.tsx`, never in the dock.
- **Adding a panel to the shell as JSX.** Register it: `ctx.panels.add({ slot })` for a column or drawer, `ctx.sidebar.registerPanel` for the left dock, `ctx.tabs.add` for a top-level view. The shell has no literal list to edit.
- **Hiding something with `display: none` on another tab.** A component inside the canvas view that goes away off the canvas must keep its box (render an empty placeholder of its size), or React Flow re-lays out the pane on every switch. And never give a descendant of `.canvas-view` an inline `visibility: visible` of your own — it would paint through the hidden canvas.
- **"Is the canvas showing?" answered by geometry.** The hidden canvas is laid out at its real size, so a bounding box says "visible". Read `useApp.view`.
- **A type check inside the Inspector.** Write a section with `appliesTo` — `dataTypes` for media, `nodeTypes` for your ids, a `predicate` for the rest. `dataTypes: ["media"]` does not include sound; add `"audio"` when a sound card should get the section.
- **A section reading `useCanvas`.** The selector gate refuses it. Read `useNodeData(id)` / `useNodeContent(id)` / `useNodeFacts(id)`.
- **Writing a slider's live value to the store.** The preview will follow, and undo will be a no-op (the snapshot captures the post-drag state). Use `useLiveEdit.setLive` in `onInput` and dispatch the command in `onCommit`.
- **Undo "does not work" after a drag.** Check that the control blurs itself and that `isEditableTarget` does not count it as typing; a focused text-like input keeps Ctrl+Z by design. Also check which surface was clicked last: Ctrl+Z undoes the ACTIVE surface's history (a click in the strip makes it the Studio's).
- **Adding a `keydown` listener.** The gate test fails. Bind the key on a surface (`ctx.surfaces.addBindings` for a plugin, a row in `keymap.ts` for core), or push a modal with `useModal` for a popup.
- **A widget that calls `preventDefault` on keys it does not really handle.** The router treats a prevented key as "the element handled it" and leaves it alone — the key silently stops working everywhere under that widget.
- **Space "does not pan" over the Inspector.** By design: Space is pointer-routed and the Inspector's own table has no Space binding. Space pans over the canvas, whatever was clicked last.
- **Driving a playhead with React state.** Every frame becomes a render. Drive a clock; draw from it with `useClockDom`, or take `useClockEvery(clock, 0.25)` at most.
- **A `NOT_READY` from `media.screenshot`.** No preview is mounted for that card — open it in the Inspector or the viewer first; the command never guesses a time.
- **Comparing `useApp.view` to `"studio"`.** Read the id from the manifest or the registry; a literal compiles fine and breaks silently when the id changes (C20).
- **A panel that grows off screen instead of scrolling.** A link of the flex chain is missing `min-height: 0`; the body needs `flex: 1 1 auto; min-height: 0; overflow-y: auto`.
- **Ctrl+B "does nothing" the first time.** The remembered panel belongs to a disabled plugin; the toggle opens the first registered panel on the next press — check `sidebarLast` and the registry.
- **A context menu row's shortcut in the label.** Write `hint: "Ctrl+B"` (or keep the trailing "(Ctrl+B)" — `splitHint` lifts it); the hint is drawn at the right edge, dim.
- **A menu inside a card.** It gets clipped by the card's `contain: strict` box. Open it through the card's popover (`popover.open(anchor, render)`).
- **`window.confirm` for a quick yes / no.** Use `confirmDialog` (a real popup) or the × → ✓ tick for a small in-place delete.
- **Binding Ctrl+Shift+D or another browser chord.** The WebView keeps Chromium's accelerators while zoom hotkeys are on; the key never reaches the page. Pick a free key (F8 is the HUD's).
- **Putting `.canvas-tl-open` on the body to hide the dock.** That class sizes the strip to 300 px and would size the whole app; the body class is `has-canvas-timeline`, and it hides the dock only — never the zoom pill.
- **The Navigator tree "forgets" a collapse.** A selection change re-syncs the tree only when the selection changed elsewhere; if your code sets a selection through the store outside the `nav.*` commands, the tree treats it as external and may expand a parent — dispatch `nav.select` instead.

## Terms for the glossary

- **app shell** — the one React tree that mounts the top bar, the canvas view, the plugin tabs, the overlays and the shell bar.
- **registry** — a kernel map of contributions with a version counter React subscribes to.
- **contribution** — one entry a plugin or core adds to a registry (a tab, a panel, a section, a menu row, a key surface).
- **panel slot** — where a panel renders: `canvas-right`, `canvas-bottom` or `shell-bottom`.
- **view host** — `.view-host`, the box holding the canvas view and the one visible plugin tab.
- **hidden canvas** — the canvas view under another tab: mounted, laid out at its real size, invisible (`.canvas-view.is-hidden`).
- **zoom pill** — the canvas's zoom control with the cursor tools: select · hand · zoom · text, out, percentage, in, fit.
- **cursor tool** — what the left mouse button does on the canvas: Select, Hand, Zoom or Text.
- **dock item** — a bottom-dock button derived from a node-type manifest's `ui.dock` declaration.
- **left dock** — the icon strip plus one open panel from the `sidebarPanels` registry.
- **Navigator** — the left-dock panel listing the project, its canvases and the open canvas's cards as a searchable tree.
- **selector** — a pure function that turns store data into what a panel draws.
- **haystack** — a row's precomputed lowercase search text.
- **windowing** — rendering only the rows on screen between two spacers.
- **copy scope** — what a copy takes along: nodes, upstream, or upstream+results.
- **Inspector** — the right-hand panel that follows the selection: preview, toolbar, status pill, sections.
- **section** — an Inspector block registered with an `appliesTo` rule.
- **`mediaTypeOf`** — the manifest-driven answer to "what media does this card carry" (image, video, audio, none).
- **MediaView** — the one preview box for the Inspector, the viewer and the Library.
- **live edit** — a slider's transient value while dragged, held outside the store.
- **clock** — a plain playhead signal (`t`, `playing`, `sourceId`) that readers draw from imperatively.
- **Inspector clock** — `clocks.inspector`, driven by the Inspector's preview while it plays.
- **plugin preview** — a component that takes over the Inspector's preview area for a plugin's node types.
- **key surface** — a named region that owns keys; its root carries `data-surface`.
- **active surface** — the surface whose root got the last pointer press or focus.
- **pointer-routed key** — a key (plain Space) that belongs to the surface under the pointer.
- **modal** — a popup that pushes its own key table on top of every surface while open.
- **popover** — a card's floating chrome, one at a time, through `NodePopover`.
- **context menu** — the one right-click menu opened with `openCtxMenu`.
- **hint** — a shortcut drawn dim at a menu row's right edge.
- **dialog** — a popup of the one dialog system with caller-supplied actions.
- **× → ✓ tick** — the in-place two-click confirmation for a small delete.
- **toast** — a transient bottom message with at most one action.
- **fullscreen viewer** — the overlay showing one card's media over everything.
- **command palette** — the Ctrl+K list of every registered command.
- **cheatsheet** — the `?` overlay of the keys that work where the user is, grouped by surface.
- **shell bar** — the bottom bar on every tab: the Terminal's door, counts, the last line, the engine chip.
