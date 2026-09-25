# 7. Around the canvas: the tabs strip, the docks, the Inspector, menus and dialogs

## Purpose

The canvas ([chapter 6](06-the-canvas.md)) is a picture of nodes. Everything *around* that picture is chrome: the bar of tabs at the top, the strip of canvas tabs under it, the dock of tools at the bottom, the left dock with the Navigator, the Inspector on the right, the strip under the canvas, the right-click menus, the popups, the toasts, the fullscreen viewer, the command palette and the shell bar at the very bottom. This chapter is about that chrome.

The goal is simple to state and hard to keep: the chrome must let a person **find** anything (a canvas, a node, a command), **see** the selected clip at full quality and **change** it quickly (a name, a tag, the speed, the colour), and it must do all of that without ever becoming a second copy of the truth. The canvas store owns the nodes; the registries own what panels, tabs and buttons exist; the chrome only *reads* those and dispatches commands. That is why the Navigator never keeps its own selection, why the bottom dock holds no button of its own, and why every click you can make here is also a command an agent can dispatch.

We achieve it with four rules that repeat in every file of this chapter. First, **the shell renders registries** — tabs, sidebar panels, Inspector sections, dock buttons and node-menu rows are *contributions* from core or from plugins, looked up through `useSyncExternalStore`; the shell has no literal list. Second, **every control dispatches a command** (I18): a tab click is `view.set`, a dock click is the manifest's command, a Navigator click is `nav.focusNode`, a slider's release is `speed.set`. Third, **one gesture = one undo step** (I19): while a slider moves its value lives in a transient override outside the store, and only the release snapshots. Fourth, **derived views, never copies**: the Navigator's tree is a pure function of nodes and edges, the dock's groups a pure function of manifests and one setting, the Inspector's sections a pure filter over a registry. If the reader remembers nothing else: the chrome is a *view* of registries and stores, and it talks back only through the command bus.

## Words you need

| Term | Meaning |
| --- | --- |
| App shell | The one React tree in `BrollCanvasApp.tsx` that mounts the top bar, the canvas with its docks, the plugin tabs, the overlays and the shell bar. |
| Registry | A kernel map of *contributions* (tabs, panels, sidebar panels, Inspector sections, node menus) with a version counter so React can subscribe with `useSyncExternalStore`. |
| Contribution | One entry a plugin or core adds to a registry: an id, an order, a React component the kernel stores as an opaque value. |
| Panel slot | Where a panel contribution renders: `canvas-right` (a column right of the canvas), `canvas-bottom` (a strip under the canvas), `shell-bottom` (a drawer above the shell bar, on every tab). |
| Tab (top bar) | A top-level view (Canvas, Studio, Library …) contributed to the tab registry; `useApp.view` holds its id as a string. |
| Canvas tab | One canvas of the project, shown in the strip under the top bar (`TabsBar`). |
| Bottom dock | The pill of buttons at the bottom of the canvas: the cursor tools plus one button per node type that declares `ui.dock` in its manifest. |
| Dock item | One such button, derived from a node-type manifest: icon, label, group, order, the command it dispatches, whether it can be dragged onto the canvas. |
| Left dock | The icon strip on the canvas's left plus ONE open panel from the `sidebarPanels` registry (Navigator, Lines & B-Rolls, Library, a plugin's). |
| Navigator | The first left-dock panel: the project, its canvases, and the open canvas's nodes as a searchable tree. |
| Selector | A pure function that turns store data into what a panel draws — the Navigator's `buildNavigator(nodes, edges)`. |
| Haystack | A row's lowercase search text (name + prompt + type + file name + note text), built once by the selector so the search never touches React. |
| Windowing | Rendering only the rows on screen (plus a band above and below) between two spacers, so a thousand rows scroll like ten. |
| Copy scope | What `canvas.copySelection` takes along: the selection only, its upstream workflow, or the workflow plus its results. |
| Inspector | The core `canvas-right` panel that follows the canvas selection: the preview, a toolbar, and the sections that apply to the node. |
| Section | One block of the Inspector (a title + a component taking `{ nodeId }`) registered with an `appliesTo` rule; never a type check inside the panel. |
| `appliesTo` | A section's rule: `nodeTypes` (ids), `dataTypes` (the media the node carries, decided from its manifest), or a code `predicate`. |
| `mediaTypeOf` | The function that answers `image`, `video`, `audio` or `null` for a node from the resolved type of its manifest's out port. |
| MediaView | The ONE preview box: a fixed-aspect area showing the real image or the real clip, honouring trim, speed and the colour grade. |
| Live edit | The transient value of a slider while it is being dragged (`useLiveEdit`); the preview reads it, the store does not. |
| Plugin preview | A component a plugin registers to take over the Inspector's preview area for its node types (the sequence card's player). |
| Context menu | The right-click menu any surface opens with `useApp.openCtxMenu({ x, y, items })`. |
| Hint | A shortcut drawn small and dim at a menu row's right edge. |
| Dialog | A popup from the one dialog system: a title, a body, and action buttons supplied by the caller. |
| Toast | A small transient message at the bottom, with at most one action button. |
| Zoom pill | The rounded control at the canvas's bottom right: zoom out, the percentage, zoom in, fit. |
| Fullscreen viewer | The overlay that shows one node's media over everything (`media.fullscreen`, Shift+F). |
| Command palette | The Ctrl+K list of every registered command. |
| Cheatsheet | The `?` overlay of keyboard shortcuts, rendered from the keymap table. |
| Shell bar | The slim bar at the very bottom of every tab: the Terminal's door, error counts, the last log line, the engine chip, the version. |

## How it works

### The skeleton

```text
.app-shell (a flex column)
├─ DebugHud (F8)
├─ TopBar            project chip · project-scope tabs · [spacer] · global tabs
├─ TabsBar           canvas tabs · + · JSON            (Canvas tab only)
├─ .canvas-wrap      (a flex row; display:none on other tabs — never unmounted, I9)
│   ├─ LeftDock      icon strip + ONE panel (sidebarPanels registry)
│   ├─ .canvas-stage (a column)
│   │   ├─ .canvas-stage-main   FlowCanvas · CanvasVeil · RenameBar · DockBar · StatusBar · zoom pill
│   │   └─ panels of slot canvas-bottom   (the Studio's strip under the canvas)
│   ├─ panels of slot canvas-right        (the Inspector, then any plugin's)
│   └─ ToolsRail     the Inspector button
├─ PluginTabs        the ONE visible non-canvas tab
├─ PluginOverlays    every overlay, mounted once
├─ FullscreenOverlay
├─ panels of slot shell-bottom            (the Terminal drawer)
└─ ShellBar
outside the shell: Cheatsheet · CommandPalette · Toasts · ContextMenu · DialogHost · BootSplash
```

`BrollCanvasApp` mounts this tree once a project is open. With no project open it mounts the project gate instead, still with the `shell-bottom` drawer, the shell bar, the palette and the toasts — so the Terminal and Ctrl+K work on the gate too. Three surfaces are wrapped in an `ErrorBoundary` (the canvas, the tabs): a render crash writes its stack to the Terminal and shows a "Reload this surface" card, while the shell bar and the drawer stay alive so the crash can be read.

The plugin surfaces are three small components in `PluginSurfaces.tsx`. `PluginTabs` renders only the tab whose id equals `useApp.view` (the canvas is the one always-mounted-hidden surface, I9). `PluginOverlays` renders every overlay once at shell level. `PluginPanels({ slot })` renders the panels of one slot. All three read the UI registry (`src/kernel/registry/ui.ts`) through `useSyncExternalStore`; the registry caches its sorted arrays until something registers or unregisters, so React sees stable references.

### The top bar and the canvas tabs

`TopBar` draws the project chip (a click is `project.leave`, which autosaves) and two groups of tab buttons from `listTabs()`: project-scoped tabs on the left, global tabs past the spacer, each sorted by `order`. A tab's icon is a *name* the manifest gives; `resolveIcon` in `src/sidebar/icons.ts` turns the name into a Phosphor glyph (regular at rest, filled when the tab is on; an unknown name draws a cube, never a crash). A click is `view.set { view }`, which refuses an unregistered id with `NOT_FOUND`. The tab id is a string read from the registry — nothing compares it to a literal (C20).

`TabsBar` is one row per canvas of the project: a click is `workspace.switchCanvas`, a double-click on the *open* tab renames it inline (Enter commits `workspace.renameCanvas`, Esc cancels, blur commits), and the strip ends with "+" (`workspace.createCanvas`) and a **JSON** button (`workspace.exportCanvasJson` — the file that, dropped on any canvas, loads back). Everything else lives in the tab's right-click menu: Open (for a tab that is not the open one), Rename, Duplicate, and a Delete… flyout with the safe mode (move its nodes to the neighbour first) and the purge mode (with its Library items, drawn in the danger colour). The `workspace.*` commands act on the OPEN canvas by contract, so a menu on another tab switches to it first (`onCanvas`). Ctrl+T, Ctrl+Tab / Ctrl+Shift+Tab and Ctrl+1…9 are the keyboard versions.

### The bottom dock

`DockBar` owns exactly three buttons: **Select** (V), **Hand** (H, or hold Space) and **Zoom** (Z) — cursor tools, dispatched as `tool.set`. Every other button comes from `useDockGroups()`:

```text
node-type manifests ──► ui.dock { icon, label, group, order, command, params, draggable }
        │
        ▼
dockItemsFrom(manifests, config)     config = kernel.dockItems  { hidden: [...], order: [...] }
        │   (pure: declared order, then the user's order; hidden ones dropped; grouped)
        ▼
[ tools: Note ] [ generate: Image Gen · Video Gen ] [ import: Import ]   ← a divider per group
```

Note and Import are declared in `src/canvas/nodeManifests.ts`; the two generator buttons come from the gen-kit's node-type factory with the type id it minted as `params.kind`. The hook subscribes to `onNodeTypesChanged` and to `settings.changed` for the `kernel.dockItems` key (`isDockLayoutEvent`), so switching a plugin off removes its buttons at once and editing the layout redraws the dock. `parseDockConfig` tolerates garbage: a hand-edited setting that is not JSON gives the declared layout, never a broken dock.

A click dispatches `item.command` with `item.params`. A *draggable* item goes through `startDockDrag` instead: pointer capture on the button, a `.dock-ghost` element ("+ Image Gen") that follows the pointer once it has moved 5 px, and on release either a plain click (under 5 px) or — when the pointer is over `.react-flow` — the same command with `pos` added, converted through `rf.screenToFlowPosition`. Pointer events and a ghost, not HTML5 drag-and-drop, because the desktop shell's OS file-drop handler swallows HTML5 drag events inside WebView2 on Windows and the app needs that handler for real file paths.

**Settings → Dock items** (`dockSettings.tsx`) lists every declared button with a Show checkbox and up / down arrows. The whole layout is ONE setting written through `settings.set { pluginId: "kernel", key: "dockItems", value: JSON }` — so an agent lays out the dock the same way. `tests/dock.characterization.test.ts` pins that the registry yields exactly Note | Image Gen · Video Gen | Import with their commands, and greps the four dock files for a node entry or a type literal — there must be none.

### The left dock

`LeftDock` reads `listSidebarPanels()` and draws a 36 px strip (`role="tablist"`) with one icon per panel in `order`, then ONE open panel. The core registers two at module evaluation in `src/sidebar/register.ts` — Navigator (order 0, icon `Layers`) and Lines & B-Rolls (order 10, the `LinesNav` of the Documents workflow) — and the Library plugin registers the third (order 20) through `ctx.sidebar.registerPanel`, so switching that plugin off takes its icon out of the strip.

State and persistence live in `appStore`: `sidebarPanel` (the open id, `null` = collapsed; stored as `bcv:sidebarPanel`, absent = Navigator, `""` = collapsed), `sidebarLast` (what to reopen), `sidebarW` (stored as `bcv:sidebarW`, default 280, clamped by `clampSidebarW` to 220 px … 60 % of the window at render time, so a width saved on a larger screen still fits). `libOpen.canvas` is **derived** from this state: it is true exactly when the open panel is `library`; `setLibOpen("canvas", …)` drives the dock and `setSidebarPanel` writes the flag. One state, two names, so the Inspector's yield rule and the Escape shortcut read the flag they always read.

Every click is a command: a strip icon is `sidebar.toggle { id }` (open that panel, or collapse when it is already the open one); Ctrl+B is `sidebar.toggle` with no id (collapse, or expand to `sidebarLast` — or the first registered panel when the remembered one is a disabled plugin's); `sidebar.setPanel { id }` opens one by id and answers `NOT_FOUND` with the registered ids. The only direct store writes are the resize handle (`setSidebarW`) and the Escape-closes-the-Library shortcut — pure view state with no meaning to an agent.

The panel head shows the title and nothing else: there is no collapse icon (the strip icon and Ctrl+B collapse). A panel may draw its own head — the Library does: `.dock-panel[data-panel="library"] .dock-panel-head { display: none }` hides the generic one, and the plugin's `EmbedHead` draws title + search + the videos / images toggles. The resize handle `.panel-resize` is a hairline, like the Inspector's and the drawer's.

### The Navigator

The panel (`NavigatorPanel.tsx`) has three parts. **Header**: the project name with a chevron menu (every project → `project.enter`, "Back to projects…" → `project.leave`), and the open canvas's name. **Canvases**: the project's canvases in tab order with a filter, "+" (`workspace.createCanvas`), a click to switch, and — for the open canvas only, because the `workspace.*` commands act on the open canvas — Rename (inline → `workspace.renameCanvas`), Duplicate and Delete… ; another canvas offers only "Open". **Nodes**: a search box, a count and the tree.

The tree is a derived view. On every store change the panel calls `buildNavigator(nodes, edges)` (`selector.ts`), which returns the SAME model object while both arrays are the same objects (a `WeakMap` on the nodes array plus an edges identity check), so a re-render costs nothing when nothing changed. The model's rows:

```text
row  { id, type, kind, depth 0|1, parentId, children[], name, derived, empty, status?, haystack }
kind     = the manifest's category: generator · result · note · media · other
parent   = the GENERATOR behind a `result` edge, else data.genId when that node IS a generator
           (only generators parent; one level deep; children always follow their parent)
name     = displayName(node)   — the ONE derived name (override, prompt words, "parent · n", file name, first line)
empty    = a generator with no prompt and no name (drawn muted)
status   = a result card's run status (the coloured dot)
haystack = `${name} ${prompt} ${type} ${file} ${text}`.toLowerCase()
```

`searchNavigator(model, query)` tokenises the query and keeps every row whose haystack contains EVERY token; `expand` names the parents of matches so a matching card shows its generator above it. The panel debounces typing by 60 ms and highlights hits through `highlightSegments` (overlapping hits merged into one `<mark>`). `visibleRows` gives the top level plus the children of expanded parents — or, with a query, the matches plus their parents. Past 200 visible rows the tree is windowed by `windower.ts` (24 px rows, an overscan of 8, two spacers so the scrollbar reads the full list). `model.ms` records what a build cost; over the 2 ms budget the panel writes one debug line to the Terminal (rate-limited to one per five seconds). Rows are memoised: a canvas drag replaces the nodes array every frame, and only the rows whose props changed repaint.

Selection is mirrored **both ways** through the canvas store, never kept in the panel. Rows draw `node.selected`; the panel subscribes to the selected ids as one joined string (a drag must not re-render the tree). Gestures:

| Gesture | Command |
| --- | --- |
| click | `nav.focusNode { nodeId }` — select this node and glide the canvas to it |
| Ctrl-click | `nav.select { nodeIds, mode: "toggle" }` |
| Shift-click | `nav.select { nodeIds: the range, mode: "add" }` |
| ↑ ↓ Home End (tree focused) | `nav.select` the neighbour (`replace`) |
| ← → | collapse / expand the focused generator (panel state) |
| Enter | `nav.focusNode` on the focused row |
| Delete / Backspace / the rebindable delete key | `canvas.deleteSelection`, once — the tree stops the event there |
| double-click | inline rename → `node.rename` (a cancelled or unchanged rename dispatches nothing) |
| right-click | Reveal on canvas · Rename · Copy · Copy with workflow · Copy with workflow + results · Paste · Delete |

A selection made ELSEWHERE (the canvas, an agent) scrolls the tree to its first selected row through the pure `selectionSyncPlan`, uncollapsing the parent when needed; the effect runs on selection changes only and skips changes the tree itself made (`fromTree`), so a collapse the user just made sticks and a Ctrl-click far down the list does not yank the tree back. The search key is the rebindable `nav.focusSearch` (default `/`), honoured only outside editables and while no fullscreen viewer or palette is up. `nav.search { query }` is the same search as a command, answering ids in tree order, so an agent finds nodes by a prompt word.

**Copy scopes** (`copyScopes.ts`, pure set arithmetic): `nodes` is the selection; `upstream` adds every ancestor by a reverse walk over `ref` (references and frame slots), `link` and `result` edges — a result card's producer is its generator, and the card cannot be re-made without it; `upstream+results` adds every result card reachable forward over `result` edges. `note` edges are never followed: a sticky note pinned to a card is commentary, not lineage. Paste regenerates ids and shares the media handles — bytes are never copied.

### Life of a click on a card

1. `FlowCanvas.onNodeClick` fires. A Shift-click toggles `selected` on that node with a no-snapshot mutate (selection never snapshots) and stops. A stacked pile expands (`gen.expandStack`); a dimmed card re-piles its batch.
2. For a card that carries media (`mediaTypeOf(node) !== null` — decided from the manifest, never a type literal) the canvas dispatches `inspector.reveal { sub: false }`: open the Inspector, leave the Details block as it was. A double-click dispatches `inspector.reveal { sub: true }` (expand the Details block) and, when the Studio plugin is on, `studio.toggleCanvasTimeline { open: true }` so the strip under the canvas shows the card's timeline.
3. `InspectorPanel` sees one selected node. It subscribes to that node's `id`, `type` and `data` — three fields, not the nodes array — so a drag that replaces the node object sixty times a second re-renders nothing here.
4. The preview area asks `previewFor(node)`: a plugin preview whose `appliesTo` matches wins (the sequence card's player); otherwise `MediaView` mounts the real bytes on the `canvas.inspector` video slot, reporting its playhead every frame to `usePlayhead.setT` (the strip under the canvas follows it) and stamping the clip's real length as `mediaDurationSec` through the no-snapshot patch path.
5. Under the preview, `sectionsFor(node, "details")` renders the registry's Details sections in order; for a sound card the `adjust` sections render inline first (the Audio section). The Adjust aside opens to the LEFT only for an image or a video (`inspector.toggleAdjust`), because the grade is big and never applies to sound.

### The Inspector, part by part

```text
.insp-group
├─ aside .insp-adjust  (image / video only, 320 px, appStore.adjustOpen)
│     sections of tab "adjust": Adjust (Basic | HSL tabs, On checkbox, copy / paste / reset) · Speed
└─ aside .insp-preview (width inspectorW["inspector-v2"], default 560, 300 px … 60 % of the window)
      head     InlineName (node.rename) · ✕ (inspector.toggle {open:false})
      toolbar  Adjust · Details · [Edit] · … · 📷 · 🎤 · CC · 💾 · ⛶
      body     .insp-stage   plugin preview | MediaView | "No preview for this node"
               [adjust sections inline — sound and anything that is not a picture]
               .insp-details (collapsible, appStore.inspectorSub, open by default)
                    Name & info · Tags & categories · Provenance · Library · [a plugin's Edit sections]
```

The **sections registry** (`src/kernel/registry/inspectorSections.ts`) is the whole reason nothing in the panel branches on a node type. `registerInspectorSection` takes an id, a `tab` (`adjust` | `details` | `edit`), an `order`, a title, a component and `appliesTo`. `sectionApplies` is an OR of three tests: the node's canonical type id is in `nodeTypes` (an alias resolves first); `mediaTypeOf(node)` is in `dataTypes` — where `media` means image or video and `audio` names sound; or the `predicate` returns true (a throwing predicate hides its own section, never the panel). `mediaTypeOf` walks the manifest's non-system out ports and resolves each one's type against the node's data, so an asset answers by `data.kind`, a result card by its port, and a generator — whose out port is kernel-owned — is not media.

Core registers five sections in `src/inspector/register.ts`: **Adjust** (tab `adjust`, order 0, `media`) with the Basic and HSL adjust tabs ([chapter 9](09-the-media-pipeline.md) owns the colour maths); **Speed** (`adjust`, 10, `video`); **Name & info** (`details`, 0, every node); **Tags & categories** (`details`, 5, `media` + `audio`); **Provenance** (`details`, 10, a predicate on the manifest category `results`: prompt, model, aspect, batch position, "Show run", "Re-run with same settings"). Plugins add theirs: the Library's **Library** section (`details`, `media` + `audio`) is the full metadata form for EVERY media card — a card not yet in the Library shows the same form and its first commit files the card (`library.sendNodeToLibrary`) and then writes the metadata (`library.setItemMeta`), so nobody meets a "Send to Library" hurdle; the python-models **Audio** section (`adjust`, `audio`: In / Out readouts, Speed, Volume, Mute); the sequence-node's **preview** for `seq.sequence` cards. The core **Edit** tab is empty by design: the toolbar shows an Edit button only when a plugin registers `tab: "edit"` sections.

The **toolbar** is built from what exists, never from a type: Adjust and Details toggles; a screenshot button for videos (`media.screenshot`, key Shift+S = the rebindable `editor.screenshot` — plain F stays "fit everything"); Transcribe when `hasCommand("py.transcribeVideos")`; Copy SRT and Save .srt when the card carries `data.words` and `hasCommand("py.transcriptSrt")`; fullscreen for any media. `commandTitle()` / `hasCommand()` are how core offers a plugin's command without naming the plugin.

**Tags & categories** is one search box: `#word` adds a tag, `@word` a category, a bare word a tag; suggestions come from every tag and category in use on the canvas and in the Library; Enter or a pick commits, chips remove with ✕, Backspace on an empty box removes the last chip. Each change is one `node.setTags` (one undo step) whose body writes `data.tags[]` / `data.categories[]` and mirrors a filed card's Library twin through the seam (`mirrorTagsToLibrary`). A rename does the same through `mirrorNameToLibrary`.

**The undo contract (I19).** `SliderRow` is the one slider: a label (double-click resets), an editable readout (click to type an exact value), a track with magnetic snap points and an optional log scale. Its two callbacks are the contract. `onInput(value)` fires while the value moves and the section writes it to `useLiveEdit.setLive(nodeId, { speed })` — a transient override that `MediaView` reads on top of node data, so the preview follows the thumb with **no store write and no snapshot**. `onCommit(value)` fires once when the gesture ends (pointer up, key released, readout entered or blurred) and the section dispatches the command (`speed.set`, `trim.set`, `adjust.set`); its body in `nodeEdits.ts` snapshots ONCE, only when the value really changed, writes through `mutate({ snapshot: false })`, and the override clears. Undo therefore restores the *pre-gesture* value. Two safety rules keep the override honest: the command clears it in a `finally` whether or not the commit was accepted (a refused value never lingers in the preview), and every section clears it when it unmounts (a gesture abandoned mid-drag). Two more details make Ctrl+Z work right away: `isEditableTarget` does not count a range input, a checkbox or a button as "typing", and the slider blurs itself on a pointer commit so the keyboard returns to the canvas.

`nodeEdits.ts` holds the store-level bodies the commands call: `renameNode` (an empty name clears the override on generators and notes, whose names derive; a media or result card must keep a name), `setNodeTags`, `setTrim` (clamped into the clip's known length; a window covering the whole clip is stored as no trim), `setSpeed` (1× is stored as no speed), and the grade family (`setAdjust`, `resetAdjust`, `setAdjustEnabled`, copy / paste). Absent means default — never an `undefined` key in the data.

### The strip under the canvas

`CanvasTimelinePanel` is the Studio plugin's `canvas-bottom` contribution: the selected card's own timeline (a video card's clip on the main track with its sound inside; an audio card's clip on the audio track; a sequence card's multi-track document, duck-typed on `data.sequenceId` so the file never names that plugin), the card's captions as a lane, and a row of tabs for this canvas's sequences. The **Inspector is the player**: while a card's own sequence shows, the strip's playhead follows `usePlayhead` and a click on the ruler asks the Inspector's preview to seek. Ctrl+R is `studio.toggleCanvasTimeline`; while the strip shows, the panel puts `has-canvas-timeline` on the body and `.dock { display: none }` makes room — the body class is never the strip's own class (`.canvas-tl-open` sizes the strip to 300 px and would size the body). A card dropped on the strip arrives as FlowCanvas's `bcv:card-drop` CustomEvent, so core never imports the plugin's drop sink. The timeline model, its commands and its editor are [chapter 11](11-the-studio.md)'s.

### The context menu

Anything opens the one menu: `useApp.getState().openCtxMenu({ x, y, items })` with `CtxMenuItem { label, hint?, danger?, run?, children? }` — cards, canvas tabs, Navigator rows, the Studio's timeline, the Documents editor. `ContextMenu.tsx` renders it and solves three things. **Clamping**: the box mounts hidden, measures itself in a layout effect, and `clampToWindow` (pure, tested) moves it up or left so every row is inside the window with an 8 px margin; a menu taller than the window scrolls. **Flyouts**: a row with `children` opens its submenu as a *portal* on `document.body`, fixed at the row's edge — to the right, or to the left when the right side has no room — with a 140 ms grace on leave; a portal, because a flyout inside the menu was clipped by the menu's own scroll box. **Hints**: `splitHint(label, hint)` lifts a trailing "(Ctrl+B)" out of a label into a `<kbd class="ctx-hint">` drawn dim at the right edge (an explicit `hint` wins; parentheses that are not a key combo stay in the label). The backdrop closes on pointer-down; the open animation is skipped under `prefers-reduced-motion`.

A card's menu is assembled in `FlowCanvas.onNodeContextMenu` from *what applies*: pile rows for a stack, Send to Library for a ready video or audio, the active provider's doors offered by `commandTitle()` when `hasCommand()` says they exist, the audio and grade clipboard rows, then every plugin's rows through `nodeMenuItems({ clicked, nodes })` from the `nodeMenus` registry (`ctx.nodeMenus.add`; a throwing contribution adds nothing), batch rows, the image → generator spawns, provenance rows, and Delete. A plugin's rows are a function of the clicked card and the selection — never a type literal in the canvas.

### Dialogs and toasts

`src/ui/dialogs.tsx` is the ONE popup system. A dialog is a spec on a stack: `title`, `subtitle?`, a `body` (any React, or a function of `{ close }`), `actions` supplied by the caller (`{ label, primary?, danger?, run?, disabled? }` — `run` returning `false` keeps the dialog open, a form that failed), a `width` (default 440), `onClose` (called once, however it closed) and `closeOnBackdrop`. `openDialog(spec)` resolves when it closes; `promptDialog({ title, label, value … })` resolves with the trimmed text or `null`; `confirmDialog({ title, message, okLabel, danger })` resolves `true` on the primary action. `DialogHost`, mounted once by the shell, draws the frame for the whole stack: the ✕, Escape and a click outside close the top dialog; Enter triggers its primary action unless the caret is in an input, select, button or textarea; the first field gets focus; an action that is running disables the buttons. Plugins reach it through `ctx.ui.dialog / prompt / confirm` (the host falls back to a toast, `null` and `false` when no dialog adapter is injected — tests). `window.prompt` and `window.confirm` appear nowhere in `src/`.

Not every confirmation deserves a popup. A small destructive click uses the **× → ✓ pattern** (`DeleteTick` in the Studio's `SequenceTabs.tsx`, shared with the strip): the × turns into a ✓ in place, a second click deletes, and leaving the row disarms it.

Toasts are `useApp.toast(text, action?)`: the store keeps the last four; a toast may carry ONE action button ("Show it") whose click also dismisses it, and an actionable toast lives longer so the button is reachable. `Toasts.tsx` draws them; failed `run()` calls toast their short message.

### The zoom pill, the fullscreen viewer, the veil

`ZoomControls` (inside `FlowCanvas.tsx`) is the rounded pill at the canvas's bottom right: zoom out (`view.zoomOut`), the percentage (a click is `view.zoomTo { zoom: 1 }`), zoom in (`view.zoomIn`), a separator, fit (`view.fitAll`). It replaces React Flow's own controls; there is no minimap. It carries `nodrag nopan` and stops pointer and wheel events so the canvas gestures under it stay quiet.

`FullscreenOverlay` shows `useApp.fullscreen`. The **node form** (`{ nodeId }`, opened by `media.fullscreen` — `UNSUPPORTED_NODE` unless `isDisplayable`: media by `mediaTypeOf` and, when the node declares a status, `ready`) mounts `MediaView` on the `canvas.fullscreen` surface with autoplay, controls and sound; trim, speed and the grade apply because it is the same box. Esc, the toggle key, a double-click on the media and a click on the backdrop close it; PLAIN Left / Right step through `stepFullscreen` (the batch's sibling cards by `seq`, else every displayable node in canvas order, wrapping); a modified arrow reaches the transport (Ctrl+← / → seeks 5 s); `editor.playPause`, `editor.restart` and `editor.screenshot` (→ `media.screenshot`) work; while the caret is in one of the Inspector's inputs behind the overlay, the arrows stay with the caret. When the node vanishes (deleted, or the canvas switched) the viewer closes itself. The **src form** (`{ kind, src, loop?, onEnded? }`) is what the Library's preview and the Studio hand over: images wheel-zoom 1–6× about the cursor, drag to pan, double-click to reset; Esc or Space closes an image. Shift+F is the rebindable `media.fullscreen` key, dispatched by `useShortcuts` for the one selected node; the overlay handles its own close.

`media.screenshot { nodeId }` takes the frame of the **mounted** preview: `MediaView` registers its `<video>` in `previewVideos.ts` as it mounts and forgets it as it unmounts; the newest registration wins (the viewer above the Inspector), and the shot lands as a new image card beside the clip (`placeAssetBeside`). Without a mounted preview the command is `NOT_READY` — it never guesses a time.

`CanvasVeil` is a loading screen over the canvas while `useApp.canvasOpening` is set — from the moment a switch starts until the new cards have mounted and two more frames have passed — because opening a populated canvas is one long main-thread task and a loading screen is honest where a frozen picture is not. `EmptyHint` invites the user on a blank canvas.

### Keys, the palette, the cheatsheet, the shell bar

`useShortcuts` installs the one window `keydown` listener and decides in a fixed order: **F8** (the HUD — even inside a text field, on every tab, the gate included) → **Ctrl+K** (the palette — even inside a text field) → the editable gate (`isEditableTarget`: nothing below fires while typing) → the **Esc cascade** (palette, then cheatsheet, then the Library panel) → stop on the project gate → on a non-canvas tab only undo / redo (`history.undo` / `history.redo`, the focused surface's history) → **Ctrl+B** → copy / paste → **F2** (the rename bar) → **Shift+F** → **Shift+S** → the delete key → **Ctrl+R** (a plugin key, checked through `hasCommand`) → **Ctrl+Space** (`view.focusWorkflow`, checked ahead of the hold-to-pan Space branch that swallows every Space) → Space (hold to pan) → the `SHORTCUTS` table. `view.focusWorkflow` closes the left dock, the Inspector, the fullscreen viewer, the cheatsheet, the palette and the Terminal (when the plugin is on), then fits the graph two frames later, once the panels have left the layout. Rebindable keys are `KEY_ACTIONS` (plus `ctx.keys.register` for plugins); the fixed table is `SHORTCUTS`.

`CommandPalette` (Ctrl+K, `help.togglePalette`) lists every registered command from `commandBus.listCommands()` with a fuzzy score over name + title, twelve rows at a time; Enter runs a parameter-less, available command through `run()` (a failure toasts); a command that needs parameters or is unavailable is listed with a badge, not hidden — the list is daily proof that the registry is complete, and what a person sees is what an agent sees. `Cheatsheet` (`?`, `help.toggleCheatsheet`) renders straight from the `SHORTCUTS` table in its groups (Tools, View, Edit, Canvases, Help), so it cannot drift from the keys.

`ShellBar` is the bottom of `.app-shell` on every tab and on the gate: the **Terminal** button (`terminal.toggle`, disabled with a tooltip when the plugin is off — the drawer is the plugin's `shell-bottom` panel), the unseen-error badge, the live error and warning counts (a click opens the drawer filtered to that level through `terminal.setLevel`), the last line the app wrote, the pending-work spinner, the engine chip and the version. `StatusBar` is the small readout at the canvas's corner (node count, selection count, processing count); `ToolsRail` is the slim column at the canvas's right edge holding the Inspector button (`inspector.toggle`) — on the Documents host it holds the Library button instead. `RenameBar` is the floating F2 field whose Enter commits `canvas.renameNode` (which renames the Library twin too).

## Decisions

### The shell and the registries

| Decision | Why | What we rejected |
| --- | --- | --- |
| Tabs, overlays, panels, sidebar panels and node-menu rows are registry contributions; the shell renders `listTabs()` / `listPanels(slot)` / `listSidebarPanels()` and holds no literal list. | A plugin's tab or panel must appear by registering and vanish by disabling; one pattern for every UI contribution. | A `switch` over known tab ids; a hard-coded panel list in `BrollCanvasApp`. |
| The kernel stores components as opaque values; only the host casts and renders them. | The kernel never imports React, so it stays testable in Node. | React types in the kernel. |
| The registry caches its sorted arrays and bumps one version counter. | `useSyncExternalStore` needs a stable snapshot; a fresh array per read would re-render every consumer every time. | Recomputing on every `listTabs()` call. |
| `PanelSlot` has three values: `canvas-right`, `canvas-bottom`, `shell-bottom`. | The Inspector needs a column beside the canvas, the strip a row under it (Canvas tab only), the Terminal a drawer on every tab. | One generic slot with a position field. |
| The canvas is always mounted and hidden with `display: none` on other tabs; every other tab mounts only while visible (I9). | The canvas keeps its effects (drop listener, pending focus); a Studio or Library tab must not keep decoding when hidden. | Unmounting the canvas on every switch (lost React Flow state). |
| The Inspector's `MediaView` yields its decoder while the canvas is not the visible tab (`yieldSlot = fullscreen \|\| !onCanvas`). | A hidden Inspector kept decoding and driving the shared playhead behind the Library's preview pane. | Unmounting the Inspector on a tab switch. |
| A tab id is read from the registry and compared as a string, never against a literal (C20). | Widening `view` produces zero compiler errors, so a literal is a silent bug. | A union type of known tabs. |
| `ErrorBoundary` wraps the canvas and the tabs separately; a crash writes to the Terminal and offers "Reload this surface". | A render error must not blank the window with nothing in the log; the shell bar and the drawer stay alive to read it. | One boundary around the whole shell (the Terminal would die with it). |
| The shell bar, the Terminal drawer, the palette and the toasts mount on the project gate too. | Agents and people run `system.status` / `terminal.*` / `project.*` there; the Terminal is the debugging surface everywhere. | A canvas-only shell bar. |
| A tab's icon is a NAME the manifest gives, resolved by one curated map (`resolveIcon`), each glyph imported by its own path; an unknown name draws a cube. | Third-party manifests carry strings, not components; the icon barrel would drag 1500 glyphs through every build; a bad name must never crash the strip. | Component references in manifests; the barrel import. |
| Every canvas open shows the veil (`CanvasVeil`) until the cards have mounted and two more frames have passed. | Opening a populated canvas is one long main-thread task; a loading screen is honest, a frozen picture is not. | Rendering cards in chunks (the arrows need every card measured). |

### The canvas tabs and the bottom dock

| Decision | Why | What we rejected |
| --- | --- | --- |
| The tab strip holds tabs, "+" and the JSON export only; Rename / Duplicate / Delete… live in the tab's right-click menu. | A strip of icons per tab reads as noise; a required `mode` on `workspace.deleteCanvas` keeps delete out of a bare Enter. | Delete and duplicate icons on every tab. |
| A menu on a tab that is not the open one switches to it first, then acts. | The `workspace.*` commands act on the OPEN canvas by contract; the Navigator does the same. | A `canvasId` parameter on every workspace command. |
| The bottom dock renders ONLY node-type manifests' `ui.dock` declarations, grouped by `group` and sorted by `order`; Select, Hand and Zoom are the dock's own. | Zero branching in the dock; a plugin's node type gets its button by declaring one; the three tools are cursor tools, not node types. | Tool manifests; the dock inferring a button from a node category. |
| A dock declaration carries its own `command` + `params` (+ `draggable` when the command accepts `pos`). | Note and Import are not "add a node of this type"; a plugin's button runs the plugin's command. | `canvas.addNode { type }` for everything. |
| The user layout is ONE kernel setting (`kernel.dockItems`, JSON `{ hidden, order }`) edited through `settings.set`; garbage is ignored. | The Settings tab and an agent share the door; a hand-edited setting must never break the dock. | A `dock.configure` command; per-item settings. |
| Groups stay together when the user reorders. | A divider between every button reads as noise. | Flat reordering across groups. |
| Dock dragging is pointer events + a ghost element, never HTML5 drag-and-drop. | The desktop shell's OS file-drop handler swallows HTML5 drag events in WebView2 on Windows, and the app needs that handler for real file paths. | HTML5 `draggable`; a drag-and-drop dependency. |
| A drag under 5 px is a click (add at the viewport centre); a drop lands only when the pointer is over `.react-flow`. | One button serves both gestures without a mode; a drop on a panel must not add a node off-screen. | Separate click and drag affordances. |
| `tests/dock.characterization.test.ts` greps the dock files for a node entry or type literal. | The rule "no node entry in the dock" must fail a build, not a review. | Trusting code review. |

### The left dock and the Navigator

| Decision | Why | What we rejected |
| --- | --- | --- |
| The left dock is an icon strip + ONE open panel from the `sidebarPanels` registry; core registers Navigator (0) and Lines (10), the Library plugin registers Library (20). | Figma's shape; one panel at a time keeps the canvas wide; a disabled plugin takes its icon with it. | A `canvas-left` slot without icon / order / title; several panels open at once. |
| `libOpen.canvas` is DERIVED from `sidebarPanel === "library"`; `setLibOpen("canvas", …)` drives the dock. | One state, two names — the Inspector's yield rule and the Escape shortcut keep reading the flag they read. | Two flags that could disagree. |
| The open panel and the width persist per user (`bcv:sidebarPanel`, `bcv:sidebarW`); the width is clamped at render (220 px … 60 % of the window). | A layout choice is personal, not project data; a width saved on a larger screen must still fit. | Storing them in the project; clamping only on write. |
| Ctrl+B is `sidebar.toggle`; the strip icon of the open panel collapses; no dock head has a collapse icon. | Ctrl+B is free in the fixed key table; one rule for every panel. | A per-panel collapse button. |
| A remembered panel that has left the registry (a disabled plugin's) counts as collapsed, so the next toggle OPENS a panel. | Otherwise the first Ctrl+B "collapses" nothing. | Erroring on the stale id. |
| The resize handle and the Escape-closes-the-Library shortcut write view state directly — the one I18 exception. | Pure view state with no agent meaning; everything an agent could want is behind `sidebar.*`. | A `sidebar.setWidth` command. |
| A panel may hide the generic head through `data-panel` and draw its own (the Library does). | One panel needs it; the attribute hook is one CSS rule; a registry field can follow when a second panel asks. | A `head` field on the contribution. |
| The Navigator's tree is a PURE memoised selector called on render; recompute is not throttled. | The store subscription already coalesces; a build is ≈1 ms at 600 nodes; a second cache would be a second source of truth. | A store-side cache keyed on `rev`; a worker. |
| Only generators parent; a result card nests by the `result` edge or `data.genId`; one level deep; children always follow their parent; canvas order otherwise. | A card whose edge is gone still nests; a `genId` pointing at a card must not hide the row under a parent that is never drawn. | Multi-level nesting; sorting by name / type. |
| The search runs over precomputed haystacks, every token must match, debounced 60 ms. | Never search at keystroke rate, never over React. | Searching the DOM; a per-keystroke rebuild. |
| The panel keeps no selection; every gesture is `nav.focusNode` / `nav.select` / `node.rename` / `canvas.*`, and selection never snapshots. | The canvas and the tree must always agree; an agent gets the same gestures. | A local selection mirrored on change. |
| The selection-sync effect runs on selection changes only, through the pure `selectionSyncPlan`, and skips changes the tree itself made. | Keyed on the list it undid a collapse the user just made and re-scrolled on every drag frame. | Syncing on every render. |
| A click is `nav.focusNode` (select + glide); ↑ / ↓ only select. | Centring on arrow keys makes browsing jumpy. | Click = select only. |
| The tree handles its own arrows, Enter and Delete and stops propagation; the search key is the rebindable `nav.focusSearch`, honoured only outside editables and with no overlay up. | Delete must not fire twice; `/` inside a prompt must type. | A global `/`. |
| In-house windowing past 200 visible rows (24 px rows, overscan 8). | A dependency for one fixed-height list is not worth its weight; forty lines suffice. | `react-window`; rendering everything. |
| The 2 ms selector budget is instrumented by `model.ms` and a rate-limited Terminal debug line. | A number a developer reads, not a Processes counter that would mislead. | A Processes card for one number. |
| `upstream` walks `result` edges backwards; `upstream+results` forwards; `note` edges are never followed. | A copied card without its generator cannot be re-run; a note is commentary, not lineage. | ref / link only. |
| Rename / Duplicate / Delete are offered for the OPEN canvas only; another canvas offers "Open". | The `workspace.*` commands act on the open canvas; switching as a side effect of a rename would surprise. | Switch-then-rename chains. |
| Rows are memoised; the panel subscribes to the selected ids as one joined string. | A canvas drag makes a new nodes array every frame; the tree must not repaint for it. | Subscribing to `s.nodes`. |
| The Navigator's class names are `navp-*`; only the shared row classes are reused. | The Documents tab's DocNav owns `.nav-head` / `.nav-section`; a shared name stacked its headers with a stray border. | Sharing the header classes. |

### The Inspector

| Decision | Why | What we rejected |
| --- | --- | --- |
| The Inspector is ONE core `canvas-right` contribution registered at module evaluation ahead of the plugins. | Insertion order puts it left of any plugin panel; core tabs register the same way. | A settings-plugin contribution; three registered panels (a plugin could land between them). |
| Sections, not branches: anything that varies by node type is a registry section with `appliesTo`; the panel never tests a type. | A plugin's node type joins for free; zero type literals in the panel. | `type === "asset"` lists. |
| `appliesTo.dataTypes` is manifest-driven through `mediaTypeOf` (a non-system out port's resolved type). | The manifest already says what a node emits; a generator's kernel-owned port is not media. | A `kind` field the panel reads. |
| `media` means image or video; `audio` names sound. | The colour grade must never apply to sound; sound gets its own sections and its own stage (`AudioView`). | A separate registry for sound. |
| ONE column: the preview, then for sound the Audio section, then the collapsible Details block; the grade keeps a LEFT aside for pictures only. | The picture's place is fixed so editors never hunt for it; the grade is big; sound has no grade. | Three asides for every node; a subpanel beside the preview. |
| The core Edit tab is retired: speed lives in the Adjust panel, trim on the canvas timeline; the Edit tab renders only for a plugin's `edit` sections. | Cuts belong on a timeline; an empty tab is a lie. | An Edit tab with trim sliders. |
| `inspector.reveal { sub }` is ONE command per click: a single click opens the preview alone, a double click expands the Details block. | The most common gesture must not double the action log; the user's mapping. | `inspector.toggle` + `inspector.toggleSub` from the canvas. |
| A card's double click opens the Inspector with details (and the strip); fullscreen is the preview's double click, Shift+F, the toolbar button or `media.fullscreen`. | The Inspector is the player; four doors to fullscreen remain. | Fullscreen on the card. |
| `inspector.toggle` is the Inspector's only door; the rail and the ✕ dispatch it. | I18 — an agent could not open the Inspector while the rail wrote the store. | `setInspectorOpen` from a control. |
| The panel subscribes to the selected node's `id`, `type` and `data`, never to `s.nodes`. | A drag replaces the node object sixty times a second without changing its data. | Subscribing to the array. |
| Live slider values live in `useLiveEdit`, never the store; the commit command snapshots once (I19). | A live store patch plus a snapshot at commit captures the post-drag state and undo becomes a no-op; the override gives fifty steps → zero entries, one commit → one entry, undo → the pre-gesture value. | Live store patches + a gesture-start snapshot from the UI. |
| The data-changing commands are `undo: "internal"`; their bodies snapshot once and only on a real change. | One user action = one snapshot (I5); the roster forbids `"boundary"`. | `"boundary"` snapshots at the bus. |
| The commit command clears the override in a `finally`; every section clears it on unmount. | A refused value or an abandoned gesture must never leave the preview on a value the store never got. | Clearing only on success. |
| `isEditableTarget` ignores range, checkbox, radio and button inputs; `SliderRow` blurs on a pointer commit. | A focused slider swallowed Ctrl+Z, so undo "did not work" following every drag. | Special-casing undo. |
| The slider row is label + editable readout + a snapping track — no number box, no preset buttons; speed rides a log track. | The extra inputs stole the keyboard; the snap points do the presets' job; 0.5 / 1 / 2 / 4 sit evenly. | Presets as buttons. |
| A keyboard step commits the DOM value WITHOUT the magnetic snap. | A step to ±1 must settle there, not be pulled back to a snap point. | Snapping on every commit. |
| Absent means default: a 1× speed, a whole-clip trim, a default grade and an empty name are stored as no key. | `undefined` keys drift into saved documents and recipes. | Writing explicit defaults. |
| Tags and categories are node data (`tags[]`, `categories[]`) written by `node.setTags` and mirrored to the Library twin through the seam. | A card need not be filed to be tagged; the Library's facets stay the search index. | Library-only tags. |
| The Library section shows the full form for EVERY media card; a card not in the Library is filed on its first commit. | Nobody should meet a "Send to Library" hurdle to describe a clip. | A Send-to-Library button ahead of the form. |
| The toolbar offers Transcribe / Copy SRT / Save .srt by `hasCommand()` and labels provider doors by `commandTitle()`. | Core never names a plugin; the buttons vanish with the plugin. | Type checks; literal plugin names. |
| A plugin may take the whole preview area with `ctx.inspector.registerPreview`; the first match by order wins over `MediaView`. | The sequence card needs the Studio's player as its preview. | A `predicate` on MediaView. |
| `media.screenshot` takes the frame of the MOUNTED preview (newest surface wins) and is `NOT_READY` otherwise; the shot is a canvas card beside the clip. | "What you see is what you get" — a hidden decode could land on another frame. | An offscreen decode at the playhead; a Library ingest first. |
| `editor.screenshot` defaults to Shift+S; `media.fullscreen` to Shift+F. | Plain F is "fit everything" (a fixed-table key); a contextual F would surprise. | Overloading F by context. |
| The width key is `inspector-v2` (default 560). | Every earlier stored width was a narrow one under the old key; the wider default must actually show. | Migrating the stored value. |
| The real clip length is `mediaDurationSec`, stamped by the no-snapshot patch path; `durationSec` keeps meaning "requested". | `gen.rerun` re-requests `durationSec`; overwriting it would change the re-run. | Overwriting `durationSec`. |
| The Inspector head carries a ✕ and the aside a resize grip. | A panel you can only close from elsewhere is a trap. | A header with the name only. |
| The scroll rule: every link of the flex chain carries `min-height: 0`, the body `flex: 1 1 auto; min-height: 0; overflow-y: auto`. | Without it a flex child refuses to shrink and the panel grows off screen instead of scrolling. | Fixed heights. |

### Menus, dialogs, toasts, viewers

| Decision | Why | What we rejected |
| --- | --- | --- |
| ONE context menu opened through `openCtxMenu`; every surface uses it. | One look, one clamp, one hint rule. | Per-surface menus. |
| The menu clamps itself inside the window (measure, then `clampToWindow`); a taller menu scrolls. | A menu near the bottom or right edge ran off screen with its last rows unreachable. | Positioning at the raw click point. |
| Flyouts are portals fixed at the row's edge, opening left when the right has no room. | Inside the menu the flyout was clipped by the menu's scroll box. | Nested absolute flyouts. |
| Shortcut hints are `hint`s drawn at the row's right edge; `splitHint` lifts a trailing "(Ctrl+X)" out of a label. | Labels stay readable; existing callers need no change. | Hints inside the label text. |
| A plugin's menu rows come from the `nodeMenus` registry as a function of the clicked card and the selection. | A contribution, never a type literal in `FlowCanvas`. | `hasCommand` checks in core for every plugin. |
| ONE popup system (`dialogs.tsx`) with caller-supplied actions; `ctx.ui.dialog / prompt / confirm` for plugins; never `window.prompt` / `window.confirm`. | Every prompt in the app's own style, closable by ✕, Escape and a click outside; a form may keep the dialog open by returning `false`. | Per-feature modals; browser prompts. |
| Only the TOP dialog listens for Escape and Enter, as a capturing listener. | A stacked dialog must not close its parent; Enter must reach the primary action ahead of the canvas keys. | One listener for the stack. |
| Enter triggers the primary action unless the caret is in an input, select, button or textarea. | A textarea needs its newline; a focused button must not fire twice. | Enter always submits. |
| Small confirmations use the in-place × → ✓ tick, not a popup. | A dialog for every tab delete is heavy; leaving the row disarms it. | A confirm dialog per delete. |
| A toast keeps at most one action button and the store keeps the last four; an actionable toast lives longer. | Toasts are glances; one button is reachable, two is a form. | Rich toasts. |
| The zoom pill replaces React Flow's controls; there is no minimap. | The minimap re-rendered on every change of a populated canvas; the pill dispatches commands like everything else. | React Flow's `<Controls>` and `<MiniMap>`. |
| The fullscreen viewer is `MediaView` again for a node; plain Left / Right step siblings; modified arrows reach the transport. | Trim, speed and grade apply by construction; the frame-step keys yield to sibling stepping. | A second player; Alt+arrows for siblings. |
| Ctrl+Space is `view.focusWorkflow`, checked ahead of the hold-to-pan Space branch; inside the viewer the same chord stays play / pause. | The Space branch swallows every Space regardless of modifiers; the viewer's capturing listener wins while mounted. | A fixed-table entry (unreachable behind the Space branch). |
| The fit in `view.focusWorkflow` waits two animation frames. | The canvas is wider only once the panels have left the layout. | Fitting synchronously. |
| Ctrl+K and F8 fire even inside a text field, on every tab and on the gate. | A palette that works on one tab is not a palette; a debug overlay is chrome, not editing. | A canvas-only palette. |
| The palette lists unavailable and parameter-needing commands with a badge instead of hiding them. | The badge is more honest; the list proves the registry is complete. | Filtering them out. |
| The cheatsheet renders from the `SHORTCUTS` table. | It cannot drift from the keys. | A hand-written list. |
| The Terminal drawer is a plugin's `shell-bottom` panel above a core shell bar; the bar disables its button when the plugin is off. | The plugin owns the drawer; the bar is chrome on every tab. | A core Terminal; a Terminal tab. |
| F8 toggles the HUD, never Ctrl+Shift+D. | The WebView keeps the browser's own accelerator chords while zoom hotkeys are on; a chord Chromium owns never reaches the page. | Rebinding a browser chord. |

## Rules that must hold

- Every control in this chapter dispatches a command (I18); the only direct store writes are pure view state — panel widths, the Escape shortcut, a Shift-click's selection toggle (I12's selection exemption).
- One gesture = one snapshot (I19): a slider's live value lives in `useLiveEdit`, the commit command snapshots once, background patches (`mediaDurationSec`, selection) never snapshot (I5).
- The shell renders registries: never a literal tab, panel, sidebar panel, dock button or menu row in `BrollCanvasApp`, `TopBar`, `DockBar`, `LeftDock`, `InspectorPanel` or `FlowCanvas`'s menu; `tests/dock.characterization.test.ts` greps the dock, `tests/tabsRegistry.test.ts` the tabs.
- Sections, not branches: the Inspector decides what applies through `appliesTo` and `mediaTypeOf`, never through a node-type check; `dataTypes: ["media"]` excludes audio.
- The canvas is mounted-hidden on every tab (I9); the Inspector's `MediaView` yields its decoder while the canvas is hidden or the fullscreen viewer is up (I17: one decoder app-wide for the preview surfaces).
- Never subscribe a heavy component to `s.nodes`: the Inspector reads three fields of the one node, the Navigator a joined id string.
- Selection never snapshots and is never kept twice; the Navigator reads `node.selected` from the store.
- `window.prompt` / `window.confirm` never appear; popups go through `dialogs.tsx` or `ctx.ui.*`.
- The dock's user layout is the one setting `kernel.dockItems`; a garbage value yields the declared layout.
- A tab id, a panel id and a node type id are read from registries and compared as strings (C20); an unknown icon name draws a cube, never a crash.
- The React Flow instance is forgotten when the project gate unmounts the canvas (C3: `clearRf` on unmount).
- The Terminal's ring keeps errors ahead of chatter (C17); the shell bar's counts read that ring.
- Never give `document.body` a class that a component uses for itself: the strip sets `has-canvas-timeline`, never its own `.canvas-tl-open`.
- Never bind an app chord to a Chromium / Edge accelerator (Ctrl+Shift+D never reaches the page); F8 is the HUD.

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [BrollCanvasApp.tsx](../../src/BrollCanvasApp.tsx) | The app shell: the boot chain, the gate branch, the layout tree, the boundaries. |
| [PluginSurfaces.tsx](../../src/canvas/PluginSurfaces.tsx) | `PluginTabs`, `PluginOverlays`, `PluginPanels({ slot })` — the registry renderers. |
| [ui.ts](../../src/kernel/registry/ui.ts) | The tabs / overlays / panels / sidebar panels / node menus registry, `PanelSlot`, `nodeMenuItems`. |
| [TopBar.tsx](../../src/canvas/TopBar.tsx) | The project chip and the registry's tabs. |
| [TabsBar.tsx](../../src/canvas/TabsBar.tsx) | The canvas tabs, "+", JSON, the inline rename, the tab menu. |
| [DockBar.tsx](../../src/canvas/DockBar.tsx) · [dockItems.ts](../../src/canvas/dockItems.ts) · [dockDrag.ts](../../src/canvas/dockDrag.ts) · [dockSettings.tsx](../../src/canvas/dockSettings.tsx) | The bottom dock: the three tools, the pure item derivation, the pointer-ghost drag, Settings → Dock items. |
| [nodeManifests.ts](../../src/canvas/nodeManifests.ts) | The core manifests declaring the Note and Import dock buttons. |
| [ToolsRail.tsx](../../src/canvas/ToolsRail.tsx) · [StatusBar.tsx](../../src/canvas/StatusBar.tsx) · [RenameBar.tsx](../../src/canvas/RenameBar.tsx) · [CanvasVeil.tsx](../../src/canvas/CanvasVeil.tsx) · [EmptyHint.tsx](../../src/canvas/EmptyHint.tsx) | The right rail, the corner readout, the F2 field, the loading veil, the blank-canvas hint. |
| [FlowCanvas.tsx](../../src/canvas/FlowCanvas.tsx) | The card click / double-click doors (`inspector.reveal`), the card menu assembly, `ZoomControls`, the `bcv:card-drop` event. |
| [src/sidebar/](../../src/sidebar/) | `LeftDock.tsx` (strip + panel), `register.ts` (Navigator, Lines), `LinesPanel.tsx`, `icons.ts` (the one icon resolver). |
| [LinesNav.tsx](../../src/canvas/LinesNav.tsx) | The Lines & B-Rolls navigator the `lines` panel wraps. |
| [src/navigator/](../../src/navigator/) | `NavigatorPanel.tsx`, `selector.ts` (the pure model + search + sync plan), `windower.ts`, `highlight.ts`. |
| [copyScopes.ts](../../src/canvas/copyScopes.ts) | `scopeIds` — nodes / upstream / upstream+results. |
| [src/inspector/](../../src/inspector/) | `InspectorPanel.tsx`, `register.ts` (the core sections and adjust tabs), `liveEdit.ts` (`useLiveEdit`, `usePlayhead`), `nodeEdits.ts` (the command bodies), `SliderRow.tsx`, `RangeDual.tsx`, `sliderMath.ts`, `format.ts`, `sections/` (adjust, speed, nameInfo, tags, provenance), `grade/` (the Basic and HSL tabs). |
| [inspectorSections.ts](../../src/kernel/registry/inspectorSections.ts) | The sections / adjust tabs / previews registry, `mediaTypeOf`, `sectionsFor`, `previewFor`. |
| [MediaView.tsx](../../src/media/MediaView.tsx) · [AudioView.tsx](../../src/media/AudioView.tsx) | The one preview box (as the Inspector and the viewer use it) and its sound stage. |
| [Fullscreen.tsx](../../src/media/Fullscreen.tsx) · [fullscreenNav.ts](../../src/media/fullscreenNav.ts) · [previewVideos.ts](../../src/media/previewVideos.ts) · [screenshot.ts](../../src/media/screenshot.ts) | The viewer's two forms, the sibling ring, the mounted-preview stack, the screenshot body. |
| [displayable.ts](../../src/preview/displayable.ts) | `isDisplayable` — what the viewer may show. |
| [ContextMenu.tsx](../../src/canvas/ContextMenu.tsx) · [menuHint.ts](../../src/canvas/menuHint.ts) | The clamped menu, the portal flyouts, `clampToWindow`, `splitHint`. |
| [dialogs.tsx](../../src/ui/dialogs.tsx) | `openDialog`, `promptDialog`, `confirmDialog`, `DialogHost`, `useDialogs`. |
| [SequenceTabs.tsx](../../src/plugins/studio/SequenceTabs.tsx) | `DeleteTick` — the × → ✓ confirmation. |
| [Toasts.tsx](../../src/canvas/Toasts.tsx) · [appStore.ts](../../src/state/appStore.ts) | The toast list; the chrome state (`view`, `tool`, `sidebarPanel`, `sidebarW`, `libOpen`, `inspectorOpen`, `inspectorSub`, `adjustOpen`, `inspectorW`, `fullscreen`, `ctxMenu`, `toasts`, `paletteOpen`, `cheatsheetOpen`, `renamingNode`, `canvasOpening`). |
| [CanvasTimelinePanel.tsx](../../src/plugins/studio/CanvasTimelinePanel.tsx) | The strip under the canvas (the Studio's `canvas-bottom` panel). |
| [SequencePreview.tsx](../../src/plugins/sequence-node/SequencePreview.tsx) · [InspectorLibraryMeta.tsx](../../src/plugins/library/InspectorLibraryMeta.tsx) · [AudioSection.tsx](../../src/plugins/python-models/AudioSection.tsx) · [LibraryPanel.tsx](../../src/plugins/library/LibraryPanel.tsx) · [TerminalPanel.tsx](../../src/plugins/terminal/TerminalPanel.tsx) | The plugins' contributions this chapter draws: the sequence preview, the Library form, the Audio section, the Library dock panel, the Terminal drawer. |
| [ShellBar.tsx](../../src/shell/ShellBar.tsx) · [ErrorBoundary.tsx](../../src/shell/ErrorBoundary.tsx) | The bottom bar and the crash card. |
| [CommandPalette.tsx](../../src/commands/CommandPalette.tsx) · [Cheatsheet.tsx](../../src/shortcuts/Cheatsheet.tsx) · [keymap.ts](../../src/shortcuts/keymap.ts) · [useShortcuts.ts](../../src/shortcuts/useShortcuts.ts) | Ctrl+K, `?`, the fixed `SHORTCUTS` table and the rebindable `KEY_ACTIONS`, the one keydown listener. |
| [view.ts](../../src/commands/defs/view.ts) · [inspector.ts](../../src/commands/defs/inspector.ts) · [nav.ts](../../src/commands/defs/nav.ts) · [sidebar.ts](../../src/commands/defs/sidebar.ts) | The `view.*` / `tool.set` / `help.*`, `node.*` / `trim.set` / `speed.set` / `inspector.*` / `media.*`, `nav.*` and `sidebar.*` command definitions. |
| [tests/](../../tests/) | `dock.characterization`, `sidebar`, `navigator.selector`, `navigator.panel`, `nav.commands`, `copyScopes`, `inspector.*` (schema, sections, commands — the I19 gesture proof —, fullscreen, panel, slider), `dialogs`, `menuHint`, `tabsRegistry`. |
| [docs/handbook/inspector.md](../handbook/inspector.md) · [navigator.md](../handbook/navigator.md) · [sidebar-and-dock.md](../handbook/sidebar-and-dock.md) · [command-catalog.md](../handbook/command-catalog.md) | The Docs Hub pages for these parts and the command catalog. |

## Things that trip people up

- **Adding a button to the dock by editing `DockBar.tsx`.** The characterization test greps the dock files and goes red. Declare `ui.dock` on the node-type manifest instead; the button appears, grouped and ordered, and leaves with the plugin.
- **Adding a panel to the shell as JSX.** Register it: `ctx.panels.add({ slot })` for a column or drawer, `ctx.sidebar.registerPanel` for the left dock, `ctx.tabs.add` for a top-level view. The shell has no literal list to edit.
- **A type check inside the Inspector.** Write a section with `appliesTo` — `dataTypes` for media, `nodeTypes` for your ids, a `predicate` for the rest. `dataTypes: ["media"]` does not include sound; add `"audio"` when a sound card should get the section.
- **Writing a slider's live value to the store.** The preview will follow, and undo will be a no-op (the snapshot captures the post-drag state). Use `useLiveEdit.setLive` in `onInput` and dispatch the command in `onCommit`.
- **Undo "does not work" following a drag.** Check that the control blurs itself and that `isEditableTarget` does not count it as typing; a focused text-like input swallows Ctrl+Z by design.
- **A `NOT_READY` from `media.screenshot`.** No preview is mounted for that node — open it in the Inspector or the viewer first; the command never guesses a time.
- **Subscribing a panel to `s.nodes`.** A drag replaces the array every frame and the panel repaints sixty times a second. Select the one node's fields, or the ids as a joined string.
- **Comparing `useApp.view` to `"studio"`.** Read the id from the manifest or the registry; a literal compiles fine and breaks silently when the id changes (C20).
- **A panel that grows off screen instead of scrolling.** A link of the flex chain is missing `min-height: 0`; the body needs `flex: 1 1 auto; min-height: 0; overflow-y: auto`.
- **Ctrl+B "does nothing" the first time.** The remembered panel belongs to a disabled plugin; the toggle opens the last registered panel on the next press — check `sidebarLast` and the registry.
- **A context menu row's shortcut in the label.** Write `hint: "Ctrl+B"` (or keep the trailing "(Ctrl+B)" — `splitHint` lifts it); the hint is drawn at the right edge, dim.
- **`window.confirm` for a quick yes / no.** Use `confirmDialog` (a real popup) or the × → ✓ tick for a small in-place delete.
- **Binding Ctrl+Shift+D or another browser chord.** The WebView keeps Chromium's accelerators while zoom hotkeys are on; the key never reaches the page. Pick a free key (F8 is the HUD's).
- **Putting `.canvas-tl-open` on the body to hide the dock.** That class sizes the strip to 300 px and would size the whole app; the body class is `has-canvas-timeline`.
- **The Navigator tree "forgets" a collapse.** A selection change re-syncs the tree only when the selection changed elsewhere; if your code sets a selection through the store outside the `nav.*` commands, the tree treats it as external and may expand a parent — dispatch `nav.select` instead.

## Terms for the glossary

- **app shell** — the one React tree that mounts the top bar, the canvas with its docks, the plugin tabs, the overlays and the shell bar.
- **registry** — a kernel map of contributions with a version counter React subscribes to.
- **contribution** — one entry a plugin or core adds to a registry (a tab, a panel, a section, a menu row).
- **panel slot** — where a panel renders: `canvas-right`, `canvas-bottom` or `shell-bottom`.
- **dock item** — a bottom-dock button derived from a node-type manifest's `ui.dock` declaration.
- **left dock** — the icon strip plus one open panel from the `sidebarPanels` registry.
- **Navigator** — the left-dock panel listing the project, its canvases and the open canvas's nodes as a searchable tree.
- **selector** — a pure function that turns store data into what a panel draws.
- **haystack** — a row's precomputed lowercase search text.
- **windowing** — rendering only the rows on screen between two spacers.
- **copy scope** — what a copy takes along: nodes, upstream, or upstream+results.
- **Inspector** — the right-hand panel that follows the selection: preview, toolbar, sections.
- **section** — an Inspector block registered with an `appliesTo` rule.
- **`mediaTypeOf`** — the manifest-driven answer to "what media does this node carry" (image, video, audio, none).
- **MediaView** — the one preview box for the Inspector, the viewer and the Library.
- **live edit** — a slider's transient value while dragged, held outside the store.
- **plugin preview** — a component that takes over the Inspector's preview area for a plugin's node types.
- **context menu** — the one right-click menu opened with `openCtxMenu`.
- **hint** — a shortcut drawn dim at a menu row's right edge.
- **dialog** — a popup of the one dialog system with caller-supplied actions.
- **× → ✓ tick** — the in-place two-click confirmation for a small delete.
- **toast** — a transient bottom message with at most one action.
- **zoom pill** — the canvas's zoom control: out, percentage, in, fit.
- **fullscreen viewer** — the overlay showing one node's media over everything.
- **command palette** — the Ctrl+K list of every registered command.
- **cheatsheet** — the `?` overlay rendered from the keymap table.
- **shell bar** — the bottom bar on every tab: the Terminal's door, counts, the last line, the engine chip.
