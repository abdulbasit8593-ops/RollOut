# 16. Shortcuts, tests, styling and theming

## Purpose

This chapter covers three support systems. None of them is a feature a user clicks, but the app would feel broken without any of them.

**Keyboard shortcuts.** When the user presses `V`, `Ctrl+Z` or holds `Space`, something must decide what that key means *right now* — is the user typing in a box? which tab is showing? is an overlay open? — and then do the right thing. We want every key to be discoverable (a `?` cheatsheet that cannot go stale), most keys to be rebindable (Settings → Shortcuts), a plugin such as the Studio to bring its own keys, and every key to end in a command on the one command bus, so an agent can do by name exactly what a finger does on a key. We achieve this with **the keymap as data**: two plain lists in [keymap.ts](../../src/shortcuts/keymap.ts) (a fixed table that renders the cheatsheet, and a rebindable table of *key actions*), a registry for plugin keys, and ONE window listener in [useShortcuts.ts](../../src/shortcuts/useShortcuts.ts) that walks a fixed chain of gates in a fixed order.

**Tests and gates.** We want a change to be refused automatically when it breaks a rule — not by a reviewer remembering the rule. The suite runs in Node (no browser), each file in its own worker, and a good part of it is *characterization* and *grep* tests: they read the source files as text and refuse a forbidden import, a spelled type literal, a provider name in core, or a command missing from the handbook. `npm run check` chains the type check, the suite, the theme gate and the docs-mirror check; the pre-commit hook runs it.

**Styling and theming.** One stylesheet, [styles.css](../../src/styles.css), organised in named sections, with every recurring colour, radius, shadow and font as a *token* (a CSS custom property on `:root`). A *theme* is a map of token overrides; the default is Graphite (neutral greys, a white accent, no blue), Forest is the green-black alternative, and a plugin can contribute one. A gate script keeps the stylesheet's `:root` byte-identical to the TypeScript copy the tests and the canvas-2D code read through `cssToken()`.

## Words you need

| Term | Meaning |
| --- | --- |
| shortcut entry | A row of the fixed table `SHORTCUTS`: display text, label, group, a `match(e)` predicate and an `action`. It renders the cheatsheet. |
| key action | A rebindable key: `{ id, label, def }` where `def` is the default combo. Core ones live in `KEY_ACTIONS`; plugins register theirs. |
| combo | A key description string such as `"Ctrl+Shift+Z"`, `"Space"`, `"/"`. Modifiers first, the key last. `Ctrl` also means `Cmd` on macOS. |
| override | A user-chosen combo for a key action, stored per browser under `localStorage["bcv:keys"]`. |
| gate (listener) | One `if` in `useShortcuts` that decides whether a key press continues down the chain. |
| editable target | A place people type: an `INPUT` that takes text, a `TEXTAREA`, a `SELECT`, or a contentEditable. A slider, checkbox or button is NOT one. |
| capture phase | The first pass of DOM event delivery, root first. A capture listener runs ahead of ordinary (bubble) listeners on the same window. |
| history provider | A surface that keeps its own undo past and future (the canvas, the Studio timeline) and names the tabs it owns. `history.undo` asks the provider of the focused tab. |
| accelerator | A key chord the WebView itself acts on (Ctrl+Shift+D, Ctrl+wheel …). The page may never receive it. |
| zoom guard | The window-level listener that stops Ctrl+wheel and Ctrl+plus/minus/0 from zooming the whole interface. |
| characterization test | A test that pins today's observable behaviour (often a snapshot) so a rewrite is proven to change nothing. |
| grep test | A test that reads source files as text (`import.meta.glob(..., "?raw")`) and fails on a forbidden pattern. |
| gate (build) | A command that must pass ahead of a commit or a session end: `npm run check`, `npm run build`, `scripts/verify.sh`. |
| token | A CSS custom property such as `--accent`, defined once on `:root`, used as `var(--accent)`. |
| token map | `{ "--accent": "#e8762c", … }` — what a theme is. |
| partial map | A theme that lists only the tokens it changes; the rest fall back to the stylesheet's `:root` value. |
| applier | The small app-side function that writes a token map onto `document.documentElement.style`. The kernel never touches the DOM. |
| one-off literal | A colour written once, for one element, with no semantic name. It stays a literal on purpose and the theme gate pins it in a baseline file. |
| cast | A faint tint in a "grey" (`#5b6784` is blue-cast; `#6b6b6b` is true grey). Graphite has none. |
| Phosphor / lucide | The two icon libraries: `@phosphor-icons/react` for the chrome, `lucide-react` for the long tail. |

## How it works

### The keymap as data: two layers

```text
src/shortcuts/keymap.ts
├── SHORTCUTS (fixed table, canvas tab only)      → renders the ? cheatsheet
│     { keys, label, group, match(e), action }     every action dispatches a command
│                                                  by NAME with source "keyboard"
└── KEY_ACTIONS (rebindable, 15 core rows)         → Settings → Shortcuts
      { id, label, def }
      + listRegisteredKeyActions()                 ← plugins, via ctx.keys.register
      keyOf(id)      = override ?? core def ?? plugin def
      matchesKey(e, id)
      comboFromEvent(e)   (the Settings recorder)
```

**The fixed table.** Each `SHORTCUTS` row carries a `match` predicate written with three helpers: `ctrl(e)` (Ctrl or Cmd), `plain(e, key)` (no modifier), and `shiftDigit(e, digit, produced)` (Shift plus a digit checks the physical `e.code` too, because a US layout turns Shift+1 into `!`). The `action` is `key("view.fitAll")`: `dispatch(name, params, { source: "keyboard" })` with no `await` — a failure is a value the bus reports (a toast is the UI's job), never a thrown error. Three rows are display-only (`match: () => false`): "Space (hold)", "Ctrl + wheel / pinch" and "Ctrl + K" — they exist so the cheatsheet teaches them; the listener and the gesture engine handle them elsewhere. `dispatchShortcut(e)` runs the table: first the two special cases that need the key itself (Ctrl+digit → `workspace.jumpToCanvas { index }`; an arrow → `canvas.nudgeSelection { dx, dy }`, 1 px or 10 px with Shift), then the first matching row. It returns `true` when something handled the key so the caller can `preventDefault()`.

**The rebindable layer.** `KEY_ACTIONS` ids are command names where a command exists (`canvas.deleteSelection`, `canvas.copySelection`, `canvas.pasteGraph`, `media.fullscreen`, `sidebar.toggle`, `debug.toggleHud`, `nav.focusSearch`, `view.focusWorkflow`) and local ids for keys handled inside a video surface (`editor.playPause`, `editor.restart`, `editor.screenshot`, the four seeks). Every id matches `COMMAND_NAME_RE` ([commands.ts](../../src/kernel/protocol/commands.ts)); [keymap.test.ts](../../tests/keymap.test.ts) checks it. Overrides live in the `useKeymap` zustand store, persisted as JSON under `localStorage["bcv:keys"]`; `loadOverrides()` runs a small rename map (`RENAMED_ACTIONS`) so a stored rebind survives a command rename. `keyOf(id)` answers the override, else the core default, else a plugin's registered default. `normalizeKeyName` turns `" "` into `"Space"` and a single character into upper case; `comboFromEvent(e)` builds `Ctrl+Shift+Alt+Key` (ignoring a bare modifier press); `matchesKey(e, id)` demands that each of Ctrl, Shift and Alt is present exactly when the combo names it, then compares the normalised key.

**Plugin keys.** [keyActions.ts](../../src/kernel/registry/keyActions.ts) is a pure registry (a `Map` plus listeners). `registerKeyActions(actions)` refuses an id that is not `ns.action` and returns a disposer. The host's `ctx.keys.register` ([host.ts](../../src/kernel/plugins/host.ts)) adds a stricter rule — the id must start with the plugin's own namespace (`BAD_MANIFEST` otherwise) — stamps `pluginId`, and ties the disposer to deactivation, so a plugin's keys leave with it. `listKeyActions()` is the core list plus the registered ones; `onKeyActionsChanged` lets the Settings card re-render when a plugin activates.

**The Settings → Shortcuts recorder.** [settingsSection.tsx](../../src/shortcuts/settingsSection.tsx) registers a settings section (`id: "shortcuts"`, order 30) through the kernel's settings-section registry. Each row is a read-only input: focus it, press the new combo, and `onKeyDown` calls `comboFromEvent(e)` and `setKey(id, combo)`; `Backspace` clears the override (back to the default). The label says exactly that.

**The cheatsheet.** [Cheatsheet.tsx](../../src/shortcuts/Cheatsheet.tsx) renders `SHORTCUTS` grouped by `Tools / View / Edit / Canvases / Help`. Because it reads the same array the listener runs, it cannot drift. `?` toggles it (`help.toggleCheatsheet`, available inside a project); `Ctrl+K` opens the command palette ([CommandPalette.tsx](../../src/commands/CommandPalette.tsx)), which lists every registered command on every tab.

### The listener: the order of the gates

`useShortcuts()` is called once by the app shell ([BrollCanvasApp.tsx](../../src/BrollCanvasApp.tsx)) and installs three window listeners: `keydown`, `keyup` (releases the held Space) and `blur` (releases it when the window loses focus). The `keydown` handler is a chain; the order is the design:

```text
keydown
 1. F8 (debug.toggleHud)          every tab, the project gate too, EVEN inside a text field
 2. Ctrl+K (help.togglePalette)   every tab, even inside a text field
 3. isEditableTarget(e)?          → return (the input keeps its keys)
 4. Esc cascade (every tab)       palette → cheatsheet → Library panel on the canvas tab
                                  → Library panel on the Documents tab
 5. no project open?              → return (no NOT_AVAILABLE warning per key)
 6. view !== "canvas"?            → only Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y (history.undo / redo), then return
 7. sidebar.toggle                (Ctrl+B by default)
 8. canvas.copySelection          (Ctrl+C)
 9. canvas.pasteGraph             (Ctrl+V — through pasteAt(lastMouse), the chooser)
10. F2                            the rename bar for the one selected node (view state)
11. media.fullscreen              (Shift+F) one selected node
12. editor.screenshot             (Shift+S) → media.screenshot on the one selected node
13. canvas.deleteSelection        (D)
14. studio.key.canvasTimeline     (Ctrl+R) only when hasCommand("studio.toggleCanvasTimeline")
15. view.focusWorkflow            (Ctrl+Space) — checked AHEAD of the Space branch
16. Space                         hold-to-pan: setSpaceHeld(true), blur the focused button, preventDefault
17. dispatchShortcut(e)           Ctrl+digit, arrows, then the SHORTCUTS table
```

Why each gate sits where it does:

- **F8 and Ctrl+K first, even while typing.** A debug overlay and a command palette are chrome, not text editing; a user in a prompt box must still reach them.
- **The editable rule.** `isEditableTarget` is duck-typed (it reads `tagName`, `type`, `isContentEditable`) so it runs in Node. An `INPUT` counts as typing unless its `type` is in `NON_TEXT_INPUTS` (`range`, `checkbox`, `radio`, `button`, `submit`, `reset`, `color`, `file`, `image`). That is why `Ctrl+Z` works right after a slider drag: the focused range input is not "typing".
- **The Esc cascade** closes the topmost thing first. The two Library-panel branches write `setLibOpen(view, false)` directly — the documented exception to "every gesture is a command", because the open panel is pure view state with no agent meaning. The Library's own preview pane handles its Esc itself.
- **The project gate.** With no project open, `view` still says `"canvas"`; without this return every key press would dispatch a canvas command and log a `NOT_AVAILABLE` warning.
- **The canvas-only table.** Off the canvas tab only undo and redo pass — they go to `history.undo` / `history.redo`, and the focused surface's provider answers (the Studio timeline on the Studio tab).
- **Ctrl+Space ahead of Space.** The hold-to-pan branch swallows every Space whatever the modifiers; `view.focusWorkflow` must be tested first.
- **Ctrl+R by feature detection.** The canvas-timeline key is a Studio key action; core checks `hasCommand` so a disabled Studio plugin leaves the chord free.

### Surfaces that own their own keyboard

Several surfaces install a **capture-phase** listener while they are mounted; they see the key first and call `stopImmediatePropagation()`, so `useShortcuts` never sees it:

| Surface | File | What it takes |
| --- | --- | --- |
| The Studio timeline (and the strip under the canvas) | [TimelineEditor.tsx](../../src/plugins/studio/timeline/TimelineEditor.tsx) | Runs only while `useApp.view === myTab` (the tab id from the manifest, or `"canvas"` for the strip), not in an editable, not with the palette or the fullscreen open. `Esc` → `studio.deselect`; `Backspace` → `studio.removeClips`; then it walks `TIMELINE_KEYS` with `matchesKey` and dispatches the row's command. While the strip is open on the canvas tab, its listener takes the CapCut keys first — `Space` plays the sequence there. |
| The fullscreen viewer | [Fullscreen.tsx](../../src/media/Fullscreen.tsx) | `Esc` / `media.fullscreen` close it; plain Left/Right step to the sibling card (the same-key frame-step `editor.*` defaults yield); `editor.screenshot` → `media.screenshot`; the transport keys drive its `<video>`. |
| The Library preview | [ItemPreview.tsx](../../src/plugins/library/ItemPreview.tsx) | The `editor.*` transport keys, `Ctrl+C` copies an image, `Ctrl+A` / `Ctrl+D` nudge the In / Out points. |
| The Navigator | [NavigatorPanel.tsx](../../src/navigator/NavigatorPanel.tsx) | `nav.focusSearch` (`/`) focuses the node search — outside editables, on the canvas tab, with no fullscreen or palette open; inside the tree `Delete` dispatches `canvas.deleteSelection`. |

### Undo reaches the focused surface

[history.ts](../../src/kernel/registry/history.ts) is a pure registry of `HistoryProvider { id, views, canUndo, canRedo, undo, redo }`. The app injects "which tab is focused" with `configureHistoryFocus(() => view)`; `focusedHistory()` answers the provider whose `views` include it. The canvas registers itself in [hooks.ts](../../src/commands/hooks.ts); the Studio registers the `"studio"` provider from its timeline store. `history.undo` / `history.redo` ([history.ts](../../src/commands/defs/history.ts)) are the commands the keymap, the off-canvas branch and the agent's undo tool all dispatch. No key is ever wired straight to `canvas.undo`.

### Every shortcut

**The fixed table (`SHORTCUTS`, canvas tab):**

| Keys | Group | Command |
| --- | --- | --- |
| `V` | Tools | `tool.set { tool: "select" }` |
| `H` | Tools | `tool.set { tool: "hand" }` |
| `Space` (hold) | Tools | temporary hand tool (`setSpaceHeld`; released on keyup or window blur) |
| `Z` | Tools | `tool.set { tool: "zoom" }` (click = in, Alt+click = out, drag = zoom to the box; [ZoomToolOverlay.tsx](../../src/canvas/ZoomToolOverlay.tsx)) |
| `F` | View | `view.fitAll` |
| `Shift+1` | View | `view.fitAll` |
| `Shift+2` | View | `view.zoomToSelection` |
| `Shift+0` | View | `view.zoomTo { zoom: 1 }` |
| `+` / `Ctrl+=` | View | `view.zoomIn` |
| `-` / `Ctrl+-` | View | `view.zoomOut` |
| `Ctrl+0` | View | `view.zoomTo { zoom: 1 }` |
| `Ctrl+wheel` / pinch | View | the gesture engine ([useGestures.ts](../../src/canvas/useGestures.ts)); scroll pans, Shift+scroll pans sideways |
| Arrows | Edit | `canvas.nudgeSelection { dx, dy }` (1 px; Shift = 10 px) |
| `Delete` / `Backspace` | Edit | `canvas.deleteSelection` |
| `Ctrl+A` | Edit | `canvas.selectAll` |
| `Ctrl+D` | Edit | `canvas.duplicateSelection` |
| `Ctrl+Z` | Edit | `history.undo` |
| `Ctrl+Shift+Z` / `Ctrl+Y` | Edit | `history.redo` |
| `Esc` | Edit | close the cheatsheet, else the palette, else `canvas.clearSelection` |
| `Ctrl+T` | Canvases | `workspace.createCanvas` |
| `Ctrl+Tab` | Canvases | `workspace.cycleCanvas { dir: 1 }` |
| `Ctrl+Shift+Tab` | Canvases | `workspace.cycleCanvas { dir: -1 }` |
| `Ctrl+1…9` | Canvases | `workspace.jumpToCanvas { index }` |
| `?` | Help | `help.toggleCheatsheet` |
| `Ctrl+K` | Help | `help.togglePalette` (every tab) |
| `F2` | — | the rename bar of the one selected node (its commit dispatches `canvas.renameNode`) |

`Ctrl+W` is deliberately unbound: browsers and OS windows own it; canvases close from the tab strip.

**The rebindable core key actions (`KEY_ACTIONS`):**

| Id | Default | What it does |
| --- | --- | --- |
| `canvas.deleteSelection` | `D` | the command of the same name |
| `canvas.copySelection` | `Ctrl+C` | the command of the same name |
| `canvas.pasteGraph` | `Ctrl+V` | `pasteAt(lastMouse)` — pastes, or asks selection vs workflow, then dispatches `canvas.pasteGraph` |
| `editor.playPause` | `Ctrl+Space` | play / pause in the fullscreen viewer and the Library preview |
| `editor.restart` | `Ctrl+Shift+Space` | restart from the In point (same surfaces) |
| `editor.screenshot` | `Shift+S` | on the canvas: `media.screenshot { nodeId }` of the one selected card (the MOUNTED preview's frame); in the viewer / Library preview: their own screenshot |
| `editor.seekBackFrames` | `ArrowLeft` | back 3 frames (video surfaces) |
| `editor.seekFwdFrames` | `ArrowRight` | forward 3 frames |
| `editor.seekBack5s` | `Ctrl+ArrowLeft` | back 5 seconds |
| `editor.seekFwd5s` | `Ctrl+ArrowRight` | forward 5 seconds |
| `media.fullscreen` | `Shift+F` | `media.fullscreen { nodeId }` for the one selected media card; the overlay closes on the same key |
| `sidebar.toggle` | `Ctrl+B` | collapse / expand the left dock |
| `debug.toggleHud` | `F8` | the performance HUD ([DebugHud.tsx](../../src/debug/DebugHud.tsx)) |
| `nav.focusSearch` | `/` | focus the Navigator's node search |
| `view.focusWorkflow` | `Ctrl+Space` | close every panel and fit the graph |

**The Studio's keys (`TIMELINE_KEYS`, registered through `ctx.keys.register`, 57 rows):**

| Id (`studio.key.*`) | Default | Command |
| --- | --- | --- |
| `playPause` | `Space` | `studio.togglePlay` |
| `shuttleBack` | `J` | `studio.shuttle { dir: "back" }` |
| `shuttleStop` | `K` | `studio.shuttle { dir: "stop" }` |
| `shuttleFwd` | `L` | `studio.shuttle { dir: "fwd" }` |
| `prevFrame` | `ArrowLeft` | `studio.seek { deltaFrames: -1 }` |
| `nextFrame` | `ArrowRight` | `studio.seek { deltaFrames: 1 }` |
| `back10` | `Shift+ArrowLeft` | `studio.seek { deltaFrames: -10 }` |
| `fwd10` | `Shift+ArrowRight` | `studio.seek { deltaFrames: 10 }` |
| `toStart` | `Home` | `studio.seek { to: "start" }` |
| `toEnd` | `End` | `studio.seek { to: "end" }` |
| `prevCut` | `ArrowUp` | `studio.seek { to: "prevCut" }` |
| `nextCut` | `ArrowDown` | `studio.seek { to: "nextCut" }` |
| `playFromIn` | `Shift+Enter` | `studio.playPreview { fromIn: true }` |
| `setIn` | `I` | `studio.setInOutAtPlayhead { which: "in" }` |
| `setOut` | `O` | `studio.setInOutAtPlayhead { which: "out" }` |
| `split` | `Ctrl+B` | `studio.splitClips` |
| `splitAll` | `Ctrl+Shift+B` | `studio.splitClips { all: true }` |
| `delete` | `Delete` | `studio.removeClips` (with a selection) |
| `deleteLeft` | `Q` | `studio.deleteLeft` |
| `deleteRight` | `W` | `studio.deleteRight` |
| `rippleDelete` | `Shift+Delete` | `studio.removeClips { ripple: true }` |
| `copy` | `Ctrl+C` | `studio.copyClips` |
| `cut` | `Ctrl+X` | `studio.cutClips` |
| `paste` | `Ctrl+V` | `studio.pasteClips` |
| `copyProps` | `Ctrl+Alt+C` | `studio.copyClipProps` (one clip) |
| `pasteProps` | `Ctrl+Alt+V` | `studio.pasteClipProps` |
| `duplicate` | `Ctrl+D` | `studio.duplicateClips` |
| `selectAll` | `Ctrl+A` | `studio.selectAll` |
| `deselect` | `Alt+X` | `studio.deselect` |
| `selectLeft` | `[` | `studio.selectSide { side: "left" }` |
| `selectRight` | `]` | `studio.selectSide { side: "right" }` |
| `group` | `Ctrl+G` | `studio.groupClips` (two or more) |
| `ungroup` | `Ctrl+Shift+G` | `studio.ungroupClips` |
| `compound` | `Alt+G` | `studio.makeCompound` |
| `explodeCompound` | `Alt+Shift+G` | `studio.explodeCompound` (one clip) |
| `toggleEnabled` | `V` | `studio.setClipsEnabled { enabled }` |
| `detachAudio` | `Ctrl+Shift+S` | `studio.detachAudio` (one clip) |
| `link` | `Ctrl+L` | `studio.linkClips` (two or more) |
| `muteClip` | `Ctrl+M` | `studio.toggleMute` |
| `freeze` | `Alt+F` | `studio.freezeFrame` |
| `rotate` | `R` | `studio.rotateClips { degrees: 90 }` |
| `flipH` | `Ctrl+Shift+F` | `studio.flipClips { axis: "h" }` |
| `addKeyframe` | `Alt+K` | `studio.keyframeHere` (one clip) |
| `canvasTimeline` | `Ctrl+R` | `studio.toggleCanvasTimeline` |
| `toolSelect` | `A` | `studio.setTool { tool: "select" }` |
| `toolSplit` | `B` | `studio.setTool { tool: "split" }` |
| `zoomIn` | `Ctrl+=` | `studio.zoom { factor: 1.5 }` |
| `zoomOut` | `Ctrl+-` | `studio.zoom { factor: 1/1.5 }` |
| `zoomFit` | `Shift+Z` | `studio.zoomFit` |
| `magnet` | `P` | `studio.setSettings { patch: { magnet } }` (toggle) |
| `snapping` | `N` | `studio.setSettings { patch: { snapping } }` |
| `linkage` | `` ` `` | `studio.setSettings { patch: { linkage } }` |
| `previewAxis` | `S` | `studio.setSettings { patch: { previewAxis } }` |
| `marker` | `M` | `studio.addMarker` |
| `markerColor` | `Alt+M` | `studio.addMarker { nextColor: true }` |
| `nextMarker` | `Shift+M` | `studio.seek { to: "nextMarker" }` |
| `prevMarker` | `Alt+Shift+M` | `studio.seek { to: "prevMarker" }` |

Right-click menus draw a row's combo as a dim hint at the right edge; `splitHint` lifts a trailing `"(Ctrl+B)"` out of a label ([menuHint.test.ts](../../tests/menuHint.test.ts)).

### The WebView accelerator rule

`zoomHotkeysEnabled` is `true` in [tauri.conf.json](../../src-tauri/tauri.conf.json). On Windows that is the only way a touchpad pinch reaches the page at all: WebView2 swallows the gesture when its pinch zoom is off, and with it on the pinch arrives as Ctrl+wheel and the page decides. The price is that the WebView keeps the browser's own accelerator chords: Ctrl+Shift+D (Edge's "add all tabs to favourites") never reaches a `keydown` listener. Two rules follow:

- **Never bind an app chord to a Chromium / Edge accelerator.** The HUD is on `F8` (not an accelerator); the Studio's ripple delete is `Shift+Delete`.
- **`installZoomGuard()`** ([useGestures.ts](../../src/canvas/useGestures.ts)), called once at module load by the app shell, prevents Ctrl/Cmd+wheel anywhere the canvas did not already handle it, and Ctrl + `=` `+` `-` `_` `0` in the capture phase — so the interface itself never zooms by accident. The one door to interface size is the setting `kernel.uiScale` ([uiScale.ts](../../src/shell/uiScale.ts): `Webview.setZoom` in Tauri, CSS zoom in a browser). Never turn `zoomHotkeysEnabled` off or remove the guard alone; they are a pair ([gestures.test.ts](../../tests/gestures.test.ts) pins both).

### Life of `V` on the canvas

1. The user presses `V` with a card selected. The Studio strip is closed, so no capture listener claims the key.
2. `useShortcuts` `keydown`: not `F8`, not `Ctrl+K`; the target is `document.body`, so `isEditableTarget` is false; not `Esc`; a project is open; `view === "canvas"`.
3. `matchesKey(e, "sidebar.toggle")` … `matchesKey(e, "view.focusWorkflow")` all miss; the key is not Space.
4. `dispatchShortcut(e)`: no Ctrl+digit, no arrow; the `V` row's `plain(e, "v")` matches → `dispatch("tool.set", { tool: "select" }, { source: "keyboard" })`; returns `true`, the handler calls `preventDefault()`.
5. The bus validates the params, runs the handler, writes the action log with `source: "keyboard"`; the log bridge prints the line in the Terminal.

### Life of `Ctrl+Z` on the Studio tab

1. `TimelineEditor`'s capture listener runs first: `Ctrl+Z` is in no `TIMELINE_KEYS` row, so it falls through.
2. `useShortcuts`: gates 1–5 pass; `view !== "canvas"`, so the off-canvas branch dispatches `history.undo`.
3. The handler calls `focusedHistory()`; `configureHistoryFocus` answers `"studio"`; the Studio provider's `undo()` pops its own past register and returns `true`.

### Life of a rebind

1. Settings → Shortcuts; the user clicks the "Timeline · split at the playhead" field and presses `Ctrl+J`.
2. `comboFromEvent` returns `"Ctrl+J"`; `useKeymap.setKey("studio.key.split", "Ctrl+J")` writes the override and `localStorage["bcv:keys"]`.
3. On the next `Ctrl+J` in the timeline, `matchesKey(e, "studio.key.split")` reads `keyOf` → the override → true → `studio.splitClips`. `Backspace` in the field deletes the override and the default `Ctrl+B` is back.

### The tests

The suite is Vitest in the **Node** environment ([vite.config.ts](../../vite.config.ts) `test` block): `globals: true`, `include: tests/**/*.test.ts`, `isolate: true` (LOAD-BEARING: module-level registries — node types, inspector sections, the stores — are singletons files register into at import time; never run with `--no-isolate`). Kernel code touches no DOM or Tauri, so it needs no browser; files that need a database import `fake-indexeddb/auto`; files that must read the repo use `node:fs` through the tiny declaration in [node-fs.d.ts](../../tests/node-fs.d.ts) (the app build never sees Node types). [setup.ts](../../tests/setup.ts) ARMS the generation provider plugin (`armGoogleFlowProvider`, `armGoogleFlowNodeTypes`) — in the app `activate()` does this; tests get the same guarantee explicitly, per file. Two snapshot files live in [`tests/__snapshots__`](../../tests/__snapshots__) (the edge rulebook grid and `nodes.describe`).

What each file proves, one line each:

#### Kernel

| File | Proves |
| --- | --- |
| [actionLog.test.ts](../../tests/actionLog.test.ts) | the action-log ring and its entries |
| [agentBridge.test.ts](../../tests/agentBridge.test.ts) | the kernel agent router over an injected fake transport: reqId correlation, the 25 s timeout, the NO_PROJECT guard, exactly one response |
| [commandBus.test.ts](../../tests/commandBus.test.ts) | the bus: schemas, results, hooks |
| [correlation.test.ts](../../tests/correlation.test.ts) | correlation ids travel from the command into the queue narration |
| [eventBus.test.ts](../../tests/eventBus.test.ts) | the hub delivers in a microtask, in emit order |
| [protocol.test.ts](../../tests/protocol.test.ts) | ids, run statuses, legal transitions, handle-id stability |
| [runs.test.ts](../../tests/runs.test.ts) | the run registry lifecycle the kernel guarantees |
| [runKey.test.ts](../../tests/runKey.test.ts) | the duplicate-request fingerprint and its non-blocking toast |
| [history.test.ts](../../tests/history.test.ts) | durable history: the `broll-kernel` v5 stores, the FIFO, the restart gate |
| [recipes.test.ts](../../tests/recipes.test.ts) | the recipes store, templating, the four `recipes.*` commands and the `<secret>` refusal |
| [settingsService.test.ts](../../tests/settingsService.test.ts) | declarative settings and secrets; a secret never leaves the store except through `require()` |
| [secretsTauri.test.ts](../../tests/secretsTauri.test.ts) | the Tauri keychain adapter |
| [storage.test.ts](../../tests/storage.test.ts) | the IndexedDB adapter round-trips on fake-indexeddb |
| [migrations.test.ts](../../tests/migrations.test.ts) | `SCHEMA_VERSION` stamping; stamp-only migrations invent no fields |
| [projects.test.ts](../../tests/projects.test.ts) | the `deleteProject` cascade (I10) |
| [workPending.test.ts](../../tests/workPending.test.ts) | `work.pendingChanged` folds into `queuePending`, clamped at 0 |
| [terminalEvents.test.ts](../../tests/terminalEvents.test.ts) | terminal entries carry `ts` and context ids |
| [logBridge.test.ts](../../tests/logBridge.test.ts) | the log bridge narrates hub events and commands, never loops, evicts non-errors first; filters and `terminal.read` are commands |
| [undoProviders.test.ts](../../tests/undoProviders.test.ts) | `history.undo` / `redo` reach the focused provider; `ctx.keys.register` lands namespaced keys that leave with the plugin |
| [pluginHost.test.ts](../../tests/pluginHost.test.ts) | registration tracking, containment of a failing `activate`, `pluginId` stamping (I13) |
| [pluginLoader.test.ts](../../tests/pluginLoader.test.ts) | installed plugins: state, per-version consent, install / uninstall with zip guards, the storm-theme fixture |
| [corePluginSwitch.test.ts](../../tests/corePluginSwitch.test.ts) | core plugins switch off from Settings; the stored set applies ahead of activation |
| [sdkGaps.test.ts](../../tests/sdkGaps.test.ts) | `ctx.project`, `ctx.databases.open`, `ctx.media.useUrl`, the inspector / sidebar sugar |
| [docsIndex.test.ts](../../tests/docsIndex.test.ts) | frontmatter, heading slugs, scored search, in-hub links; every handbook page has a name and a description |
| [docsHubPlugin.test.ts](../../tests/docsHubPlugin.test.ts) | the Docs Hub plugin: tab, commands, a disabled plugin's docs excluded, the renderer never uses innerHTML |
| [workerClient.test.ts](../../tests/workerClient.test.ts) | the worker client's availability state machine, correlation, timeouts, the in-flight cap |
| [workerWiring.test.ts](../../tests/workerWiring.test.ts) | `startWorkerBridge`'s seed decision tree and the one-error-line-per-crash narration |
| [workerRustShapes.test.ts](../../tests/workerRustShapes.test.ts) | the Rust wire shapes against the zod authority (a raw-source scan) |
| [workerHash.test.ts](../../tests/workerHash.test.ts) | the byte-for-byte hash parity fixtures shared with the Rust worker's tests |
| [libraryFsFallback.test.ts](../../tests/libraryFsFallback.test.ts) | the in-page hash fallback produces the worker's digest (I1) |
| [libraryScanRun.test.ts](../../tests/libraryScanRun.test.ts) | library scans are cancellable kernel runs, worker-hashed behind the flag |

#### Registry and contributions

| File | Proves |
| --- | --- |
| [registry.test.ts](../../tests/registry.test.ts) | the node-type and data-type registries; `connectionVerdict` |
| [edgeRules.characterization.test.ts](../../tests/edgeRules.characterization.test.ts) | the connection rulebook as a generated, snapshotted grid |
| [nodesDescribe.test.ts](../../tests/nodesDescribe.test.ts) | `nodes.describe`, snapshotted — the manifests are the docs |
| [tabsRegistry.test.ts](../../tests/tabsRegistry.test.ts) | tabs are contributions; `view.set` validates at runtime; the literal audit (C20) |
| [themes.test.ts](../../tests/themes.test.ts) | the theme registry, the injected applier, `cssToken` fallback in Node, `theme.set` persists and announces; Forest repeats no Graphite value |
| [unknownNodeType.test.ts](../../tests/unknownNodeType.test.ts) | a missing plugin never breaks a canvas: the `default` placeholder, data preserved (I20) |
| [inspector.sections.test.ts](../../tests/inspector.sections.test.ts) | sections match by `appliesTo` decided from the manifest, never a type literal |
| [inspector.panel.test.ts](../../tests/inspector.panel.test.ts) | the Inspector's registrations |
| [sidebar.test.ts](../../tests/sidebar.test.ts) | the sidebar-panels registry, the `sidebar.*` commands, the keymap entry, the source contract |
| [dock.characterization.test.ts](../../tests/dock.characterization.test.ts) | the bottom dock renders only manifests' `ui.dock`; the grep gate on `DockBar.tsx` / `dockDrag.ts` |
| [generatorFactory.test.ts](../../tests/generatorFactory.test.ts) | a synthetic provider: manifests derive from the catalog, two providers coexist, the disposer takes everything |

#### Commands and the canvas

| File | Proves |
| --- | --- |
| [coreCommands.test.ts](../../tests/coreCommands.test.ts) | every core command exists, is describable, and its handler behaves over the live store |
| [commandGate.test.ts](../../tests/commandGate.test.ts) | no `.tsx` file calls a doorway function directly (I12) |
| [commandCatalog.test.ts](../../tests/commandCatalog.test.ts) | the handbook's command catalog names every registered command, core and plugin (I14) |
| [eventsCatalog.test.ts](../../tests/eventsCatalog.test.ts) | `docs/handbook/events.md` names every `EVENT_NAMES` entry (I14) |
| [kernelImports.test.ts](../../tests/kernelImports.test.ts) | nothing under `src/kernel/` imports React, React Flow, Tauri, zustand or a slice folder |
| [canvasHistory.test.ts](../../tests/canvasHistory.test.ts) | undo / redo over a fresh store instance |
| [canvasEvents.test.ts](../../tests/canvasEvents.test.ts) | `canvas.changed` |
| [controller.test.ts](../../tests/controller.test.ts) | deleting a canvas picks its neighbours inside the active project |
| [copyScopes.test.ts](../../tests/copyScopes.test.ts) | copy scopes walk ref / link / result edges backwards, never note edges; the clipboard round trip shares media keys |
| [batchOps.test.ts](../../tests/batchOps.test.ts) | batch planning targets generators only |
| [spawnGens.test.ts](../../tests/spawnGens.test.ts) | spawned generators carry the same data and edges the dock's add writes |
| [autoLayout.test.ts](../../tests/autoLayout.test.ts) | `columnLayout` |
| [gridPlace.test.ts](../../tests/gridPlace.test.ts) | `gridPositions` never overlap |
| [graphView.test.ts](../../tests/graphView.test.ts) | `graph.get` whitelists data per type |
| [fuzzy.test.ts](../../tests/fuzzy.test.ts) | the palette's fuzzy match |
| [keymap.test.ts](../../tests/keymap.test.ts) | matching of the fixed table, `isEditableTarget`, every action dispatches by name, `KEY_ACTIONS` ids are command names |
| [gestures.test.ts](../../tests/gestures.test.ts) | the pure wheel rules, zoom about a point, the clock-timed smoother; the source pins for one wheel owner and the zoom guard |
| [canvasInput.test.ts](../../tests/canvasInput.test.ts) | the wheel classifier and device detector |
| [menuHint.test.ts](../../tests/menuHint.test.ts) | `splitHint` |
| [dialogs.test.ts](../../tests/dialogs.test.ts) | the dialog stack; `prompt` / `confirm` resolution rules |
| [debugPerf.test.ts](../../tests/debugPerf.test.ts) | `PerfSampler` folds frames and spans; a canvas packs to JSON and back |
| [nav.commands.test.ts](../../tests/nav.commands.test.ts) | `nav.search`, `nav.select` (never a snapshot), `nav.focusNode` |
| [navigator.panel.test.ts](../../tests/navigator.panel.test.ts) | the windower, highlighting, the panel's source contract (every gesture a command, `/` respects editables) |
| [navigator.selector.test.ts](../../tests/navigator.selector.test.ts) | the derived Navigator model and its 2 ms budget |
| [inspector.commands.test.ts](../../tests/inspector.commands.test.ts) | the Inspector's commands; I19: fifty live steps make no undo entry, the commit makes one |
| [inspector.fullscreen.test.ts](../../tests/inspector.fullscreen.test.ts) | the sibling ring the arrows walk; the rebindable toggle key |
| [inspector.schema.test.ts](../../tests/inspector.schema.test.ts) | trim / speed schemas and `displayName()` |
| [inspector.slider.test.ts](../../tests/inspector.slider.test.ts) | the slider maths; a slider / checkbox / button is not "typing" |
| [format.test.ts](../../tests/format.test.ts) | `formatDuration`, `kindFromName` |

#### Generation

| File | Proves |
| --- | --- |
| [genFeature.test.ts](../../tests/genFeature.test.ts) | the generation graph end to end with stub blobs |
| [genFeature.characterization.test.ts](../../tests/genFeature.characterization.test.ts) | the frozen bus-contract net: batches, piles, curation, refs, cancel — only its seam import may change |
| [genProvider.test.ts](../../tests/genProvider.test.ts) | the provider contract, the `models.json` validator, the kit-owned poll loop |
| [genStatus.test.ts](../../tests/genStatus.test.ts) | `genStatusPresentation` |
| [flowEngine.test.ts](../../tests/flowEngine.test.ts) | the job queue, lifecycle phases, the failure path |
| [flowBatch.test.ts](../../tests/flowBatch.test.ts) | one Run click = one provider job; refs on the wire; the provider ref on cards; the media doors |
| [flowSettings.test.ts](../../tests/flowSettings.test.ts) | provider settings under the plugin's namespace; the confirm words; a legacy `testMode=false` is never carried |
| [videoGen.test.ts](../../tests/videoGen.test.ts) | video generation graph logic and its connection rules |
| [videoModelDefault.test.ts](../../tests/videoModelDefault.test.ts) | one default video model, declared by the provider |
| [providerIsolation.test.ts](../../tests/providerIsolation.test.ts) | nothing provider-specific outside the provider plugin, case-insensitive, whitelist rows need a reason (I15) |

#### Media

| File | Proves |
| --- | --- |
| [mediaPlane.test.ts](../../tests/mediaPlane.test.ts) | I11: the database registry, the URL cache, the probe cache, video slots, the pool, completeness, boot; the rule lists of `<video>` sites and decoders |
| [fp2.posters.test.ts](../../tests/fp2.posters.test.ts) | the poster size rule; the source pins behind the Library's retry-not-spinner |
| [fp3.quickwins.test.ts](../../tests/fp3.quickwins.test.ts) | a poster is proven ahead of storage; `view.focusWorkflow` and `inspector.toggle` are commands; the CSS pins for `--radius-card` and `PosterImg` |
| [grade.bake.test.ts](../../tests/grade.bake.test.ts) | the colour maths: identity, monotonic exposure, the LUT layout |
| [grade.commands.test.ts](../../tests/grade.commands.test.ts) | the `adjust.*` commands; one snapshot per real change; I19 for a grade slider |
| [grade.renderer.smoke.test.ts](../../tests/grade.renderer.smoke.test.ts) | the renderer's DOM-free parts and the one-context stat |
| [grade.schema.test.ts](../../tests/grade.schema.test.ts) | `AdjustSchema` is the single source of ranges and defaults |
| [grade.tabs.test.ts](../../tests/grade.tabs.test.ts) | the tabs iterate the schema; every commit a command; every input the live override |
| [grade.thumbs.test.ts](../../tests/grade.thumbs.test.ts) | graded thumbnails are an in-memory LRU that never touches storage (I16) |
| [audioMedia.test.ts](../../tests/audioMedia.test.ts) | sound as media: the pool, `mediaTypeOf`, the Library, the audio track, linked compounds |

#### Library, Studio, Documents, other plugins

| File | Proves |
| --- | --- |
| [library.test.ts](../../tests/library.test.ts) | content-addressed ids, dedupe, missing tracking, manifests, filtering |
| [library.characterization.test.ts](../../tests/library.characterization.test.ts) | the plugin's surfaces (ids from the fingerprint, kinds, the search grammar, the sidecar contract) answer exactly as the pure brain does |
| [library.plugin.test.ts](../../tests/library.plugin.test.ts) | activation through the real host; disabling empties the seam; nothing in `src/` outside the plugin imports it |
| [fp3.libraryPanel.test.ts](../../tests/fp3.libraryPanel.test.ts) | the Library dock panel's own head, no inner sidebar, no collapse icon, hairline resize handles (CSS pins) |
| [studio.test.ts](../../tests/studio.test.ts) | the pool feed, the sequences store, the plugin and its commands, the player, the I11 proof |
| [timeline.ops.test.ts](../../tests/timeline.ops.test.ts) | the pure editing operations over deep-frozen inputs: the magnet main track, overlap rules, companions, splits, ripple |
| [studio.canvasSequences.test.ts](../../tests/studio.canvasSequences.test.ts) | a card's own sequence, free sequences, the `seq:<id>` compound input with fresh ids |
| [studio.compound.test.ts](../../tests/studio.compound.test.ts) | make / explode a compound; the recursive resolver |
| [studio.subCompositions.test.ts](../../tests/studio.subCompositions.test.ts) | a compound opened in isolation writes back; the first edit cuts the link |
| [studio.props.test.ts](../../tests/studio.props.test.ts) | the properties clipboard and the clip grade |
| [studio.mediaPane.test.ts](../../tests/studio.mediaPane.test.ts) | the Media pane's tabs, search / sort, the one view command |
| [studio.layout.test.ts](../../tests/studio.layout.test.ts) | the dock layout tree, presets, resizing, the four commands |
| [studio.export.test.ts](../../tests/studio.export.test.ts) | what an export covers, the recorder MIME, the WAV encoder; UI-only |
| [sequenceNode.test.ts](../../tests/sequenceNode.test.ts) | the sequence card's `seq.*` commands through the host |
| [pythonModels.test.ts](../../tests/pythonModels.test.ts) | the python-models plugin: data and node types, the automatic Audio card, SRT helpers, honest refusals off the desktop |
| [docs.test.ts](../../tests/docs.test.ts) | the Documents parser and structure helpers |
| [docs.commands.test.ts](../../tests/docs.commands.test.ts) | an agent writes a script through `docs.*` alone; UI-only commands are not agent-visible |
| [prompts.test.ts](../../tests/prompts.test.ts) | prompt version naming |
| [pluginPrompts.test.ts](../../tests/pluginPrompts.test.ts) | the Prompts plugin: commands, the picker, disable removes the tab |
| [pluginSettings.test.ts](../../tests/pluginSettings.test.ts) | the Settings plugin: sections from the service, factory reset behind a word that leaves secrets alone |
| [pluginTerminal.test.ts](../../tests/pluginTerminal.test.ts) | the Terminal service is always on; the plugin contributes the drawer and its commands |

**The rule-enforcing tests, collected.** These read source as text and are the reason a rule holds without a reviewer: `kernelImports` (the kernel folder rule), `commandGate` (I12), `providerIsolation` (I15), `library.plugin` (the Library seam), `mediaPlane` (the named lists of `<video>` sites and decoders, I17), `tabsRegistry` (no tab-id literal, C20), `dock.characterization` (no node entry in the dock), `navigator.panel` and `grade.tabs` (I18 / I19 source contracts), `commandCatalog` / `eventsCatalog` / `docsIndex` (I14 docs currency), `fp3.quickwins` / `fp3.libraryPanel` / `fp2.posters` (CSS and source pins), `gestures` (the wheel owner and the zoom guard), `workerRustShapes` and `workerHash` (the two-language wire and hash gates: the same five digests are pinned in the Rust worker's `#[test]`s, so changing one side alone goes red).

### The gates

```text
npm run check   = tsc --noEmit
               && vitest run
               && node scripts/check-theme-tokens.mjs      (the stylesheet's test)
               && node scripts/sync-skills.mjs --check     (plugin docs mirrored into .claude/skills)
npm run build   = tsc --noEmit && vite build
.husky/pre-commit = sync-skills (writes + stages the mirrors) → npm run check
scripts/verify.sh = check → build → the worker binary → cargo check / clippy -D warnings / test
                  → a grep for a retired product name in src/ and the docs → the doorway grep
```

`npm run check` runs ahead of every commit; `npm run build` ends a session; a Rust-touching change runs `verify.sh` by hand (the hook stays JS-only so a commit never waits on cargo).

### Styling: `styles.css` section by section

One file, read top to bottom. Banner comments name each section; this is the order:

```text
:root — the 71 theme tokens (surfaces, text, accent, identities, states,
        overlays, the canvas, shape, type, the terminal, the HUD)
base — box-sizing, html/body/#root, button/input/kbd resets, .app-shell, the boot splash
chrome — top bar + tab strip · the bottom dock pill + its drag ghost · status bar, toasts, empty hint
cards — generation cards · asset cards · the cheatsheet backdrop · React Flow overrides (.react-flow__node radius,
        the ONE selection ring, no will-change on .react-flow__viewport)
features — the image-generation module · side panels · media handles + edge tags · the Library tab, editor,
           search, scrollbars · hearts / bucket / mute · the Prompts tab · the type scale · the Documents tab
           and its editors · the project gate · batch / notes / selection colours · the unknown-node placeholder
docks — the left dock strip + panel · the Library panel head · the Navigator panel · the frame dock
inspector — gallery + fullscreen + sliders · the Inspector row of asides · the Adjust header and HSL circles ·
            MediaView (the one preview box) · the grade overlay
terminal + settings — the terminal and its bottom drawer · the command palette · the Actions chip · the agent badge ·
                      the Processes tab · settings forms, plugin cards, safety warnings · the icon refresh (Phosphor)
studio — the timeline · the python-models cards · the Media pane · the strip under the canvas · popups ·
         the sound stage (AudioView) · the sequence card · the Inspector as one column
debug — the HUD · the canvas veil · the Terminal that reads like a terminal
```

Rules the stylesheet keeps:

- **`--radius-card` (3 px)** is the one radius for `.react-flow__node`, `.asset-card` and `.asset-lod` (and the drag ghost, dock panes, the python and sequence cards). `--radius` (6 px) is for chrome. The three card rules must match or the drag ghost and the LOD square off differently.
- **One selection ring.** `.react-flow__node.selected { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: var(--radius-card) }` — no per-type rings; a text note keeps `--radius`.
- **The body-class rule.** A class on `document.body` is a *state flag* (`body.has-canvas-timeline .dock { display: none }`, set by [CanvasTimelinePanel.tsx](../../src/plugins/studio/CanvasTimelinePanel.tsx)). Never give the body a class a component also uses for itself: `.canvas-tl-open { height: 300px }` on the body would size the whole app to 300 px.
- **Performance.** `.react-flow__viewport` carries no permanent `will-change` (its layer made Chrome composite every overlapping card); nothing a card repeats carries a `backdrop-filter` (twenty blurred cards re-blur the canvas every pan frame). The few `backdrop-filter`s left belong to one-off overlays.
- **The type scale** is a short section (`--font-head` for titles, `--font-ui` for labels); font sizes stay literal — a theme changes colours, not layout.
- **Motion.** `.ico-btn` lifts its glyph a hair on hover; `@media (prefers-reduced-motion: reduce)` turns every icon transition and the spinner off. GSAP animates only three things: the context menu's pop, the prompt picker and the Prompts tab.
- **The terminal and the HUD** have their own tokens: `--term-bg` (black; the drawer's head, filters and body), `--hud-bg`, `--hud-ok`, `--hud-warn` (a value is coloured by threshold — green / amber / red via `--danger-2` — never a coloured background).

### Theme tokens and themes

```text
src/styles.css :root { --bg: #121212; … }        ← the stylesheet (71 tokens)
src/theme/themes.ts DEFAULT_TOKENS               ← the same 71, byte-identical (the gate)
                    FOREST_TOKENS                ← a PARTIAL map (45 tokens that differ)
src/kernel/registry/themes.ts                    ← registerTheme / applyTheme / activeTheme (no DOM)
src/plugins/hostWiring.ts configureThemeApplier  ← writes tokens onto :root, extra CSS into #bcv-theme-css
src/commands/defs/theme.ts theme.list / theme.set ← persisted as the kernel setting `theme`, emits theme.changed
src/theme/cssToken.ts cssToken("--edge")         ← for SVG strokes, React Flow props, canvas-2D fills
src/theme/useThemeVersion.ts                     ← re-render on a theme change
```

**Graphite, the default.** Neutral blacks, whites and greys with no cast — surfaces climb from `--bg #121212` through `--panel #1e1e1e` to `--panel-3 #2a2a2a`; text runs from `--text-bright #f5f5f5` down to `--text-faint #5c5c5c`. **The accent is white** (`--accent #e6e6e6`, `--accent-lit #ffffff`): a selected chip, the active rail button, a focus ring and the playhead are white, and anything that FILLS with the accent writes its text with `--text-on-accent` (`#121212`), never `--white`. The five `--accent-*` tints are plain `rgba()` values, NOT derived from `--accent` — a theme that changes the accent must set them too (Forest does); newer washes use `color-mix(in srgb, var(--accent) N%, transparent)` and follow the accent for free. The canvas group (edges, grid dots, the selection outline, the waveform, the scrollbar) is true grey. Identities keep muted hues (`--video` teal, `--image` violet, `--note` yellow, `--media` orange, `--pink`); `--blue` keeps its NAME for the handle-hover rule but is a light grey (`#bdbdbd`). States stay coloured (`--danger*`, `--salmon`, `--ok`, `--warn`, `--info`) — a red is a red. **No blue anywhere by design**; the one exception is a Library colour *label* (`.color-dot.blue`), which is a label, not a cast.

**Forest** is the green-black palette with a dark-orange accent, kept as a PARTIAL map: only the 45 tokens whose value differs from Graphite (a test refuses a repeated default), so the tokens it leaves out fall back to Graphite's neutrals.

**The registry and the applier.** `registerTheme({ id, name, tokens, fontFaces?, css?, pluginId })` validates ids and token names; `applyTheme(id)` hands the applier the new map plus the list of keys the PREVIOUS theme set and the new one does not, so an unset token falls back to the stylesheet. A plugin contributes one with `ctx.themes.register(...)`; it leaves with the plugin, and `unregisterTheme` re-applies `default` when the removed theme was active. The working example of a third-party theme plugin — three files, zero source edits — is [examples/plugins/storm-theme](../../examples/plugins/storm-theme). Boot applies the remembered theme (`applyStoredTheme`) as soon as the settings load, while the splash still covers the shell, and again when plugin activation ends, in case the stored theme belongs to an installed plugin.

**`cssToken()`.** An SVG `stroke`, a React Flow prop and a canvas-2D `fillStyle` cannot say `var(--x)`. `cssToken(name)` reads the live value from `:root` with `getComputedStyle`, caches it, and forgets the cache on `theme.changed`; with no DOM (tests) it answers from the active theme's map, then `DEFAULT_TOKENS`. The sites: edge strokes ([FlowEdge.tsx](../../src/canvas/edges/FlowEdge.tsx)), the grid dots ([FlowCanvas.tsx](../../src/canvas/FlowCanvas.tsx)), the trim range's waveform ([RangeDual.tsx](../../src/inspector/RangeDual.tsx)), the timeline compositor's caption font ([draw.ts](../../src/plugins/studio/timeline/draw.ts)). Components that read tokens call `useThemeVersion()` so a theme change re-renders them.

**The theme gate** ([check-theme-tokens.mjs](../../scripts/check-theme-tokens.mjs)) is a script, not a Vitest test, because Vitest's Node environment hands a test an empty string for `styles.css?raw`. It fails when: (1) `:root` and `DEFAULT_TOKENS` differ in names or values; (2) a NEW literal colour appears below `:root` — a ratchet against [theme-literals.baseline.txt](../../scripts/theme-literals.baseline.txt), the pinned list of one-off tints (a removed one is reported; `--update` tightens the file); (3) a raw `ui-monospace` stack comes back (use `var(--font-mono)`); (4) a fallback-less `var(--x)` names a token `:root` does not define (a typo silently voids the whole declaration). Which one-offs stay, and why — per-state chip colours, the Library colour labels, the black-and-white glass washes, the Terminal's `var(--x, #fallback)` fallbacks — is stated in [theming.md](../../docs/handbook/theming.md): they are used once or twice each and naming them would not make a theme better.

**Fonts and the CSP.** [index.html](../../index.html) preconnects to Google Fonts and loads Inter (UI) and Poppins (titles) with `display=swap`; the static splash uses the system stack until they arrive; `--font-mono` is a local stack. A theme may swap installed fonts through `--font-ui` / `--font-head` / `--font-mono` and add `@font-face` rules through `fontFaces` — installed or `file://` faces only; a theme cannot fetch a web font. `app.security.csp` is `null` in `tauri.conf.json`; if a CSP is ever set, `font-src` / `style-src` must allow `fonts.googleapis.com` and `fonts.gstatic.com`. The static splash in `index.html` carries Graphite's colours written out and the same classes as [BootSplash.tsx](../../src/BootSplash.tsx); a change to `--bg`, `--panel`, `--border-2`, `--text` or `--text-dim` is a change there too. The window opens maximized with `backgroundColor: "#121212"` so the first frame is dark.

**Icons.** `@phosphor-icons/react` draws the chrome, `lucide-react` the long tail. Phosphor icons are imported PER ICON PATH — `import { KeyboardIcon } from "@phosphor-icons/react/dist/csr/Keyboard"` — never the barrel, which re-exports every icon and costs Vitest seconds of transform per importing file. Manifests, tabs and sidebar panels name an icon as a STRING; [icons.ts](../../src/sidebar/icons.ts) is the ONE name → glyph resolver, and an unknown name draws a cube, never a crash.

### Life of a theme switch

1. Settings → Theme, the user picks Forest → `dispatch("theme.set", { id: "forest" }, { source: "ui" })`.
2. The handler calls `applyTheme("forest")`: the registry computes the keys Graphite had set that Forest does not, and the applier removes those from `:root` and sets Forest's 45 tokens; `activeId` becomes `"forest"` and the listeners bump.
3. `settingsService.set("kernel", "theme", "forest")` remembers it; `theme.changed { id }` goes out on the hub.
4. `cssToken` clears its cache; `useThemeVersion()` re-renders the edges, the grid dots and the waveform, which read the new values; every `var(--x)` in CSS repaints on its own.

## Decisions

### Keys

| Decision | Why | What we rejected |
| --- | --- | --- |
| Every shortcut lives in one data table (`SHORTCUTS`) and the cheatsheet renders from it | A list that is also the documentation cannot drift | A hand-written help page |
| Every key action dispatches a command BY NAME with `source: "keyboard"`; `keymap.ts` imports only the DOM-free bus and the app store | The palette and agents see the whole keymap; the file stays importable in Node so its test runs without a browser | Bodies inside `keymap.ts`; importing the registration module (it pulls the controller, GSAP, Tauri) |
| `KEY_ACTIONS` ids ARE command names where a command exists; the `editor.*` ids stay local transport keys | One vocabulary for keys, commands and the catalog; the transport keys act on a `<video>` that is not app state | Aliasing old ids in `keyOf` forever |
| Camera, tool and help keys are commands (`view.*`, `tool.set`, `help.*`) | An agent can fit, zoom and open the palette exactly as a finger can | Leaving them as direct store writes |
| Overrides persist in `localStorage["bcv:keys"]` through the `useKeymap` store, with a rename map on load | A rebind is a per-machine preference, cheap to read at every key press; a stored rebind survives a command rename | The settings service (a database read on the key path); dropping stored rebinds on a rename |
| Plugin keys go through `ctx.keys.register` with ids under the plugin's namespace, and leave on deactivate | 57 Studio keys cannot be a const in the core keymap; a plugin's keys must die with it | Editing `KEY_ACTIONS` by hand per plugin |
| `Ctrl` and `Cmd` are one modifier everywhere | One table for Windows, Linux and macOS | Per-platform tables |
| Shift+digit checks `e.code` as well as `e.key` | A US layout produces `!` for Shift+1; the physical key is the intent | Trusting `e.key` alone |
| F8 and Ctrl+K are handled first, even inside a text field | A debug overlay and a command palette are chrome, not editing; a palette that works on one tab is not a palette | A `SHORTCUTS` row (canvas-only, behind the editable gate) |
| A focused slider, checkbox or button is NOT "typing" (`NON_TEXT_INPUTS`) | Ctrl+Z must work right after a slider drag | Blurring the slider on every commit |
| The project gate returns early | With no project open every canvas command is unavailable; dispatching one per key press would spam `NOT_AVAILABLE` | Letting the bus refuse each press |
| Off the canvas tab only undo / redo pass, through `history.undo` / `history.redo` and the provider registry keyed by the focused tab | Ctrl+Z must reach the timeline on the Studio tab and the canvas elsewhere; the agent's undo tool takes the same road | Wiring Ctrl+Z to `canvas.undo`; the timeline listening for Ctrl+Z itself (the agent tool would still undo the canvas) |
| `view.focusWorkflow` (Ctrl+Space) is a rebindable key action tested AHEAD of the hold-to-pan branch | The Space branch swallows every Space; inside a video surface the same chord stays play / pause because that surface's capture listener wins while mounted | Changing the play / pause default; a fixed-table row (unreachable behind the Space branch) |
| The fullscreen toggle defaults to `Shift+F`; the screenshot to `Shift+S` | Plain F is "fit everything", a fixed-table row that cannot move | A contextual F (surprising) |
| In the fullscreen viewer plain Left / Right step siblings and the same-key frame-step defaults yield | Walking a batch is the viewer's first job; users can rebind the frame steps | Alt+arrows for siblings |
| The HUD is on `F8`; the Studio's ripple delete is `Shift+Delete` | `zoomHotkeysEnabled` keeps the browser's accelerator chords, so Ctrl+Shift+D never reaches the page; F8 is no accelerator; Shift+Delete is Premiere's ripple delete | Turning `zoomHotkeysEnabled` off (kills the touchpad pinch); another Ctrl chord (most are accelerators) |
| `zoomHotkeysEnabled: true` plus an app-wide zoom guard | WebView2 swallows touchpad pinches with its pinch zoom off; with it on the pinch arrives as Ctrl+wheel and the page decides; the guard stops the interface from zooming | A Rust `with_webview` hook setting `IsPinchZoomEnabled` (new direct dependencies) |
| The interface scale is a setting (`kernel.uiScale`) applied as the WebView's own zoom | A 4K screen at 100 % makes 11 px chrome unreadable; the WebView zoom scales everything together while the canvas keeps its own zoom; the guard keeps the wheel from changing it by accident | Per-panel font settings; CSS `zoom` on the root in Tauri (React Flow's pointer maths under a zoomed root) |
| The Esc cascade and the dock resize write view state directly (`setLibOpen`, `setSidebarW`) | Pure view state with no agent meaning; every state an agent could want is behind `sidebar.*` | A `sidebar.setWidth` command |
| `F2` opens the rename bar as view state; the bar's commit dispatches `canvas.renameNode` | Typing a name is not a mutation until it is committed | A command per keystroke |
| The Ctrl+R canvas-timeline key is checked by `hasCommand("studio.toggleCanvasTimeline")` | Core offers a plugin's key only while the plugin is active; the chord stays free otherwise | A core key that fails when the Studio is disabled |
| Surfaces with their own keyboard (timeline, fullscreen, Library preview) install capture-phase listeners scoped to their tab and call `stopImmediatePropagation` | The nearest surface owns the key while it shows; the global listener needs no knowledge of plugins | A priority table in `useShortcuts` |
| `Ctrl+W` is unbound | Browsers and OS windows own it; a close key that sometimes closes the app is a trap | Overriding it |
| Menu rows draw their combo as a right-edge hint (`splitHint`) | One look for every menu; a label never carries "(Ctrl+X)" twice | Hints typed into each label |

### Tests and gates

| Decision | Why | What we rejected |
| --- | --- | --- |
| Vitest runs in the Node environment; kernel code needs no DOM or Tauri | Fast, deterministic, and it enforces the kernel's DOM-optional rule by construction (C22) | jsdom (slow, and it would let DOM leak into the kernel) |
| Per-file isolation is on and never disabled | Module-level registries and stores are singletons files register into at import time | `--no-isolate` for speed |
| `tests/setup.ts` arms the provider plugin explicitly | Registration lives in `activate()`, so a disabled plugin really disables; tests get the same guarantee per file | Registering node types at module evaluation |
| Rules are enforced by grep tests over `import.meta.glob(..., "?raw")` | A rule a reviewer must remember is not a rule; a red test is | Lint plugins per rule; code review |
| Characterization first, then the rewrite; the generation net is FROZEN (only its seam import may change) | The snapshot is the proof a split kept the contract; editing assertions would erase the proof | Retiring the net once the split landed |
| Whitelist rows in a grep gate carry a reason | An entry without a reason is a finding, not a pass | Bare path lists |
| The hash parity gate pins the same five digests in TypeScript and Rust | Change one side alone and a test goes red; the fixtures bracket the 128 KB boundary | Trusting two implementations of one recipe |
| `commandCatalog` / `eventsCatalog` / `docsIndex` fail when the handbook lags | Docs currency is an invariant (I14); regenerate the page, never trim the list | Deleting a command from the docs to pass |
| The theme checks are a gate SCRIPT inside `npm run check`, not a Vitest test | Vitest's Node environment returns an empty string for `styles.css?raw`; a gate that cannot read the file is no gate | `@types/node` + `readFileSync` in a test; CSS processing in Vitest for one test |
| `npm run check` ahead of every commit (the hook), `npm run build` at a session's end, `verify.sh` by hand for Rust | Type errors, red tests, token drift and stale skill mirrors never land; cargo stays off the commit path | A cargo pre-commit hook (minutes per commit) |
| `sync-skills.mjs --check` is part of check; the hook writes the mirrors | One file serves the plugin folder, the Docs Hub and Claude Code; a stale mirror is drift | Hand-maintained skill copies |
| A test needing the repo reads through `tests/node-fs.d.ts` | The app build never pulls Node types | `@types/node` (a new dependency) |

### Styling and theme

| Decision | Why | What we rejected |
| --- | --- | --- |
| Every recurring colour, radius, shadow and font is a token on `:root`; `DEFAULT_TOKENS` is its byte-identical mirror | A theme repaints the whole app with zero source edits; JS and tests read the same values | Literals everywhere; two hand-kept copies |
| Type sizes are NOT tokenized | A theme changes colours, not layout; a type scale needs a layout audit first | Tokens per size |
| The one-off literals stay literal and are pinned by a ratchet | Ninety colours used once or twice cannot honestly carry semantic names; a new literal must be justified | Generated token names for every literal |
| Graphite is the default: neutral greys, a white accent, `--text-on-accent` for filled controls, no blue | Shades of black and white, no cast; white text on a white fill would vanish | A blue-accent theme as default |
| Forest is a partial map of only the differing tokens | Unset tokens fall back to the stylesheet; a repeated default is dead weight (a test refuses it) | A full copy per theme |
| The `--accent-*` tints are plain `rgba()` tokens; new washes use `color-mix` on `--accent` | Many rules use the tints directly; the washes written with `color-mix` follow the accent for free | Deriving every tint at runtime |
| `--blue` keeps its name as a light grey | The handle-hover rule names it; renaming touches CSS and manifests for no gain | Renaming the token |
| A Library colour label may be blue | It is a label the user picks, not a cast in the chrome | Greying the labels |
| Themes are token maps in the kernel with an injected DOM applier | The kernel never touches `document`; tests apply themes through a fake applier | `document.documentElement.style` inside the registry |
| `applyTheme` clears the previous theme's keys the new one does not set | Otherwise a partial theme would inherit stray values from the last one | Clearing every key (a flash of the stylesheet defaults) |
| `theme.set` persists as the kernel setting `theme` and emits `theme.changed` | The choice survives restarts; JS token readers know when to forget their cache | A theme store outside the settings service |
| A removed active theme restores `default` | Uninstall restores; nothing may leave the app half-themed | Keeping stale tokens on `:root` |
| `cssToken()` reads `getComputedStyle`, caches, and falls back to the maps in Node | SVG, React Flow and canvas-2D cannot say `var()`; tests have no DOM | Passing token values as props everywhere |
| Slider gradients are content beside the schema field, not tokens | A temperature ramp means "blue → yellow" in every theme | Six tokens that must never be re-themed |
| `--radius-card` is the one radius for the node wrapper, the card and the LOD rectangle; `--radius` stays for chrome | The three must match or the ghost and the LOD square off differently | Changing `--radius` globally |
| One selection ring: `.react-flow__node.selected` | One look on every card; per-type rings drift apart | Per-type rings |
| The body carries only state-flag classes (`has-canvas-timeline`) | A body class a component also uses for itself sizes the whole app to that component's height (`.canvas-tl-open` is 300 px) | Reusing the strip's own class |
| No `backdrop-filter` on anything a card repeats; no permanent `will-change` on `.react-flow__viewport` | Twenty blurred cards re-blur the canvas every pan frame; a viewport layer made Chrome composite every overlapping card and a pan after a zoom paid its Layerize | Glass cards; a `will-change: transform` viewport |
| The static splash in `index.html` mirrors the live `.boot` rules with the colours written out | The hand-off from the static to the live splash must be invisible; the window opens dark and maximized | A white first frame |
| Phosphor for the chrome, lucide for the long tail; Phosphor imported per icon path only | Two libraries cover every glyph; the barrel costs Vitest seconds per importing file | react-icons (no duotone); heroicons-animated (needs `motion`); the barrel with an alias |
| Icons are named as strings in manifests and resolved by one curated map with a cube fallback | The whole icon namespace would drag every icon into the bundle; an unknown name must not crash | An icon-URL manifest field (a fetch and a CSP question per glyph) |
| Inter and Poppins load from Google Fonts with `display=swap`; the splash uses the system stack | Text paints on the first frame; the fonts arrive when they arrive | Bundling the fonts (licence and size) |
| A theme's `fontFaces` may name installed or `file://` faces only | A theme must not fetch from the network | Web fonts in themes |
| The terminal and the HUD have their own tokens; HUD values are coloured by threshold, never backgrounds | A black terminal and a game-style overlay must read on a 4K screen; a coloured cell hides the number | Reusing `--panel` for the terminal; red cells |
| Motion honours `prefers-reduced-motion` | Accessibility; the OS asked | Always-on hover lifts |

## Rules that must hold

- Every new control dispatches a schema'd command (I18); a key is a control. A key never writes a store directly, except the two documented view-state exceptions (the Esc cascade's Library panel, `F2`'s rename bar).
- One drag = one snapshot (I19); Ctrl+Z after a slider drag works because a slider is not "typing".
- Undo goes through `history.undo` / `history.redo` and the provider registry; never wire a key to `canvas.undo`.
- A plugin's key ids are namespaced (`ns.action`) and registered in `activate()` through `ctx.keys.register`; never at module evaluation.
- Never bind an app chord to a Chromium / Edge accelerator; `zoomHotkeysEnabled` and `installZoomGuard()` are a pair.
- A tab id is read from the manifest, never compared as a literal (C20); `tabsRegistry.test.ts` greps for it.
- Vitest is Node (C22, I4): no DOM in kernel tests; `fake-indexeddb/auto`; per-file isolation on; assertions may move, never silently weaken.
- `tsc --noEmit` stays green (I3); `npm run check` ahead of every commit.
- The grep gates stand: no kernel import of React / Tauri / zustand / a slice; no doorway call from a `.tsx`; nothing provider-specific outside the provider plugin (I15); nothing outside the Library plugin imports it; the `<video>` and decoder lists in `mediaPlane.test.ts` (I17); no node entry in the dock; the two-language hash and wire-shape gates.
- The handbook catalogs name every command and every event (I14).
- `:root` and `DEFAULT_TOKENS` are byte-identical; a new colour is a token in both, never a raw literal below `:root`; a `var()` without a fallback names a defined token.
- No blue in the chrome by design; `--text-on-accent` on every accent fill.
- `--radius-card` on cards, one selection ring, only state-flag classes on `body`, no repeated `backdrop-filter`.
- Phosphor icons are imported per icon path; lucide for the long tail; icon names resolve through `src/sidebar/icons.ts`.
- The terminal ring keeps errors when it evicts (C17); the HUD toggles on every tab ahead of the text-field gate.

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src/shortcuts/keymap.ts](../../src/shortcuts/keymap.ts) | `SHORTCUTS`, `dispatchShortcut`, `isEditableTarget`, `KEY_ACTIONS`, `useKeymap`, `listKeyActions`, `keyOf`, `matchesKey`, `comboFromEvent`, `normalizeKeyName` |
| [src/shortcuts/useShortcuts.ts](../../src/shortcuts/useShortcuts.ts) | the one global listener and its chain of gates; hold-Space |
| [src/shortcuts/Cheatsheet.tsx](../../src/shortcuts/Cheatsheet.tsx) | the `?` overlay rendered from `SHORTCUTS` |
| [src/shortcuts/settingsSection.tsx](../../src/shortcuts/settingsSection.tsx) | Settings → Shortcuts: the recorder rows |
| [src/kernel/registry/keyActions.ts](../../src/kernel/registry/keyActions.ts) | the plugin key-action registry |
| [src/kernel/registry/history.ts](../../src/kernel/registry/history.ts) | undo providers and the focused-view injection |
| [src/commands/defs/history.ts](../../src/commands/defs/history.ts) | `history.undo` / `history.redo` |
| [src/commands/hooks.ts](../../src/commands/hooks.ts) | the canvas registers itself as a history provider |
| [src/commands/defs/view.ts](../../src/commands/defs/view.ts) | `view.*`, `tool.set`, `help.toggleCheatsheet`, `help.togglePalette`, `view.focusWorkflow` |
| [src/commands/defs/debug.ts](../../src/commands/defs/debug.ts) | `debug.toggleHud`, `debug.perf` |
| [src/commands/CommandPalette.tsx](../../src/commands/CommandPalette.tsx) | Ctrl+K |
| [src/commands/ui.ts](../../src/commands/ui.ts) | `run`, `commandTitle`, `hasCommand` |
| [src/plugins/studio/timeline/keys.ts](../../src/plugins/studio/timeline/keys.ts) | `TIMELINE_KEYS` — CapCut's keymap as data |
| [src/plugins/studio/timeline/TimelineEditor.tsx](../../src/plugins/studio/timeline/TimelineEditor.tsx) | the Studio's capture-phase listener |
| [src/plugins/studio/index.ts](../../src/plugins/studio/index.ts) | `ctx.keys.register(TIMELINE_KEYS)` in `activate()` |
| [src/media/Fullscreen.tsx](../../src/media/Fullscreen.tsx), [src/plugins/library/ItemPreview.tsx](../../src/plugins/library/ItemPreview.tsx) | the `editor.*` transport keys on a `<video>` |
| [src/navigator/NavigatorPanel.tsx](../../src/navigator/NavigatorPanel.tsx) | `nav.focusSearch` (`/`) |
| [src/canvas/useGestures.ts](../../src/canvas/useGestures.ts), [src/canvas/gestures.ts](../../src/canvas/gestures.ts) | the one wheel owner; `installZoomGuard` |
| [src/shell/uiScale.ts](../../src/shell/uiScale.ts) | `kernel.uiScale` |
| [src/canvas/clipboard.ts](../../src/canvas/clipboard.ts), [src/canvas/mouseTracker.ts](../../src/canvas/mouseTracker.ts) | `pasteAt`, `lastMouse` |
| [src-tauri/tauri.conf.json](../../src-tauri/tauri.conf.json) | `zoomHotkeysEnabled`, `maximized`, `backgroundColor`, `csp: null` |
| [tests/](../../tests/) | the 112 suites; [setup.ts](../../tests/setup.ts); [node-fs.d.ts](../../tests/node-fs.d.ts); [`__snapshots__`](../../tests/__snapshots__) |
| [vite.config.ts](../../vite.config.ts) | the `test` block: Node, isolate, setupFiles |
| [package.json](../../package.json) | `test`, `check`, `build` |
| [.husky/pre-commit](../../.husky/pre-commit) | sync-skills, then `npm run check` |
| [scripts/verify.sh](../../scripts/verify.sh) | check, build, the worker binary, cargo, the greps |
| [scripts/check-theme-tokens.mjs](../../scripts/check-theme-tokens.mjs), [scripts/theme-literals.baseline.txt](../../scripts/theme-literals.baseline.txt) | the theme gate and the pinned one-offs |
| [scripts/sync-skills.mjs](../../scripts/sync-skills.mjs) | plugin docs → `.claude/skills/` mirrors |
| [src/styles.css](../../src/styles.css) | the stylesheet, `:root` first |
| [src/theme/themes.ts](../../src/theme/themes.ts) | `DEFAULT_TOKENS`, `FOREST_TOKENS`, `registerBuiltInThemes` |
| [src/theme/cssToken.ts](../../src/theme/cssToken.ts), [src/theme/useThemeVersion.ts](../../src/theme/useThemeVersion.ts) | tokens from JS |
| [src/kernel/registry/themes.ts](../../src/kernel/registry/themes.ts) | the theme registry and the applier interface |
| [src/plugins/hostWiring.ts](../../src/plugins/hostWiring.ts) | the DOM applier; `applyStoredTheme` |
| [src/commands/defs/theme.ts](../../src/commands/defs/theme.ts) | `theme.list`, `theme.set` |
| [src/sidebar/icons.ts](../../src/sidebar/icons.ts) | the icon-name resolver |
| [index.html](../../index.html), [src/BootSplash.tsx](../../src/BootSplash.tsx) | fonts, the static and live splash |
| [examples/plugins/storm-theme](../../examples/plugins/storm-theme) | a third-party theme plugin |
| [docs/handbook/theming.md](../../docs/handbook/theming.md) | the handbook page: the token groups, the one-off whitelist and its reasons |

## Things that trip people up

- **A new key does nothing on the Studio tab.** `useShortcuts` returns early off the canvas tab (only undo / redo pass). A Studio key belongs in `TIMELINE_KEYS`; a global one goes ahead of the `view !== "canvas"` gate on purpose, with a reason.
- **A key does nothing while the strip under the canvas is open.** The strip's capture listener takes every `TIMELINE_KEYS` chord first — `Space` plays the sequence instead of holding the hand tool. Close the strip (Ctrl+R) or rebind.
- **Ctrl+Shift+anything never fires.** It is probably a browser accelerator the WebView keeps. Pick a key that is not one (function keys, Shift+Delete) — do not turn `zoomHotkeysEnabled` off.
- **`matchesKey` never matches a combo with a bare `Meta`.** Combos say `Ctrl`; `Cmd` is folded into it in both `comboFromEvent` and `matchesKey`.
- **A plugin's `ctx.keys.register` throws `BAD_MANIFEST`.** Ids must start with the plugin's namespace (`studio.key.split`, not `key.split`).
- **A test passes alone and fails in the suite (or vice versa).** Registries are singletons filled at import; keep `isolate: true` and never import `src/inspector/register.ts`-style modules by accident.
- **A test wants the stylesheet text.** Vitest hands it an empty string; put a CSS check in `scripts/check-theme-tokens.mjs`, or read the file with `readFileSync` through `tests/node-fs.d.ts` as the CSS-pin tests do.
- **`npm run check` fails with "NEW literal colours below :root".** Use an existing token; if none fits, add one to `:root` AND `DEFAULT_TOKENS`. Run `--update` only for a justified one-off, and say why in `theming.md`.
- **A whole CSS declaration vanished.** A `var(--typo)` without a fallback voids it silently; the gate's fourth check names the token.
- **A theme changed the accent but the hover washes stayed.** Set the five `--accent-*` tints too; only `color-mix` washes follow the accent for free.
- **Text disappears on a selected chip.** The accent is white; use `--text-on-accent`, not `--white`, on an accent fill.
- **The whole app is 300 px tall.** Something gave `document.body` a class a component uses for itself. Body classes are state flags only.
- **Vitest takes seconds per file when you add an icon.** You imported the Phosphor barrel. Import `@phosphor-icons/react/dist/csr/<Name>`.
- **A canvas of twenty cards pans at 8 fps.** Look for a `backdrop-filter` on a card element, and read the HUD's `busy` cell (F8) ahead of guessing.

## Terms for the glossary

- **shortcut entry** — a row of the fixed keymap table: display keys, label, group, a match predicate and an action that dispatches a command.
- **key action** — a rebindable key with an id, a label and a default combo; core ones in `KEY_ACTIONS`, plugin ones through `ctx.keys.register`.
- **combo** — a key description string such as `Ctrl+Shift+Z`; modifiers first, the key last; `Ctrl` covers `Cmd`.
- **override** — a user's rebind of a key action, stored under `localStorage["bcv:keys"]`.
- **editable target** — a text input, textarea, select or contentEditable; a slider, checkbox or button is not one.
- **Esc cascade** — the ordered closing of the palette, the cheatsheet, then the open Library panel, then the selection.
- **history provider** — a surface with its own undo registers that names the tabs it owns; `history.undo` asks the focused one.
- **accelerator** — a key chord the WebView acts on itself, which the page never receives.
- **zoom guard** — `installZoomGuard()`: the window listener that keeps Ctrl+wheel and Ctrl+plus/minus/0 from zooming the interface.
- **characterization test** — a test that pins today's behaviour (usually a snapshot) so a rewrite is proven to change nothing.
- **grep test** — a test that reads source as text through `import.meta.glob(..., "?raw")` and fails on a forbidden pattern.
- **theme gate** — `scripts/check-theme-tokens.mjs`: `:root` equals `DEFAULT_TOKENS`, no new literal below `:root`, no raw mono stack, no undefined `var()`.
- **token** — a CSS custom property on `:root` such as `--accent`, the app's one source for a colour, radius, shadow or font.
- **token map** — the `--token → value` object a theme is.
- **partial map** — a theme listing only the tokens it changes; the rest fall back to the stylesheet.
- **applier** — the app-side function that writes a token map onto `:root`; the kernel never touches the DOM.
- **one-off literal** — a colour used once, kept literal on purpose and pinned in `theme-literals.baseline.txt`.
- **Graphite** — the default theme: neutral greys, a white accent, `--text-on-accent` on accent fills, no blue.
- **Forest** — the green-black theme with a dark-orange accent, a partial map of 45 tokens.
- **`cssToken()`** — reads a token's live value for SVG, React Flow and canvas-2D code; falls back to the maps in Node.
- **body-class rule** — `document.body` carries only state-flag classes, never a class a component also uses for itself.
