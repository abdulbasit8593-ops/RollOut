# 16. Shortcuts, tests and styling

## Purpose

This chapter covers four support systems. None of them is a feature a user clicks, but the app would feel broken — or would quietly break — without any of them.

**Keyboard shortcuts.** When the user presses `V`, `Ctrl+Z`, `Delete` or holds `Space`, something must decide what that key means *right now*: is the user typing in a box? which panel did they click last? is a dialog open? is the pointer over the canvas or over the timeline strip? We want every key event to have **exactly one owner**, chosen by where the user is — never by which piece of code happened to register its listener first. We achieve this with **one key router**: [router.ts](../../src/shortcuts/router.ts) is the only file in the app that listens to `keydown` / `keyup`. The app is divided into **key surfaces** (the canvas, the Inspector, the strip under the canvas, the Studio timeline, the Library preview, the Terminal drawer…), each with its own key table. A plain key belongs to the surface the user clicked last; plain `Space` belongs to the surface under the pointer; an open dialog owns every key until it closes. The decision itself is a pure function ([route.ts](../../src/shortcuts/route.ts)) tested in Node, and every key ends in a command on the one command bus, so an agent can do by name exactly what a finger does on a key. The `?` cheatsheet and Settings → Shortcuts are built *from* the registered tables, grouped by surface, so they cannot drift.

**Tests.** We want a change to be refused automatically when it breaks a rule — not by a reviewer remembering the rule. The suite runs in Node (no browser), each file in its own worker. A large part of it is *characterization* (a test that pins today's behaviour so a rewrite is proven to change nothing), *oracles* (frozen copies of old code that the new code must agree with on hundreds of generated inputs) and *grep gates* (tests that read the source files as text and refuse a forbidden pattern — a second key listener, a whole-graph selector, a status word in node data, a provider name in core). `npm run check` chains the type check, the suite, the theme gate and the docs-mirror check; the pre-commit hook runs it.

**The canvas gate.** Some rules cannot be checked in Node: "panning 400 cards stays at the display rate", "hovering a video card never shows a blank frame", "a click selects and rings the card". [scripts/perf/](../../scripts/perf/) holds a click-level **smoke** that drives a real browser with real input (114 checks, all required), a **bench** that measures frame times on the release build and judges them against declared thresholds, and a **GPU-memory probe** for long zoom gestures. The release build is accepted by one judged run (`out/release.json`, profile `A`), with two misses accepted on the record, each scoped and reasoned.

**Styling and theming.** One stylesheet, [styles.css](../../src/styles.css), organised in named sections, with every recurring colour, radius, shadow and font as a *token* (a CSS custom property on `:root`, 87 of them). The cards of the canvas have ONE section of their own (the node shell). A *theme* is a map of token overrides; the default is Graphite (neutral greys, a white accent, no blue in the chrome — the ports' `--port-active` is the one blue), Forest is the green-black alternative, and a plugin can contribute one. A gate script keeps the stylesheet's `:root` byte-identical to the TypeScript copy the tests and the canvas-2D code read through `cssToken()`.

## Words you need

| Term | Meaning |
| --- | --- |
| key router | `src/shortcuts/router.ts`: the one module that listens to keys and decides, for each key event, which surface owns it. |
| key surface | A region of the app with its own key table, registered in the kernel registry ([surfaces.ts](../../src/kernel/registry/surfaces.ts)); its DOM root carries `data-surface="<id>"`. |
| binding | One row of a surface's table: `{ id, label, match, repeat, route?, inEditable? }` plus exactly one of `run` or `hold`. |
| match | What a binding answers to: `{ action }` (a rebindable key action, resolved through the user's overrides), `{ combo }` (a fixed combo such as `"Escape"`) or `{ test, display }` (a predicate, such as "Ctrl + a digit"). |
| active surface | The surface whose root received the last `pointerdown` or `focusin`. Every key that is not pointer-routed belongs to it. |
| pointer-routed key | A binding with `route: "pointer"` (plain `Space`): it belongs to the surface under the mouse pointer, not to the active one. |
| chain | The walk a key takes when the owner does not bind it: the owner → the parent it *declared* (`extends`) → the tab root (`tab:<id>`) → `app`. Never a sibling. |
| tab root | The surface `tab:<tabId>` every tab has; the bottom of each chain before `app`. |
| `chrome` / `app` | Two core surfaces: `chrome` (F8, Ctrl+K) runs before every other rule, everywhere; `app` (undo / redo) is the end of every chain. |
| modal | A key table pushed on a stack while a dialog, viewer or overlay is open (`useModal`, `ctx.surfaces.pushModal`). The top modal pre-empts every surface; a *blocking* modal swallows the keys it does not bind. |
| hold | A binding that acts on press and on release (`hold: { down, up }`) — the Space pan. |
| repeat policy | Every binding declares what a held key's auto-repeat does: `"ignore"` (fires once: toggles, deletes, opens, holds) or `"allow"` (fires on every repeat: seek, nudge, zoom, undo). |
| `local` result | A binding result that runs view-state code directly (focus a field, the rename bar, video transport, close a view panel) instead of dispatching a command. |
| capture / bubble phase | The two passes of DOM event delivery: capture goes root-first before any element sees the event; bubble comes back up afterwards. The router listens in both. |
| shortcut row | A row of the fixed table `SHORTCUTS` in [keymap.ts](../../src/shortcuts/keymap.ts): an id, the display text, the surface, the repeat policy, a predicate and the command. The core surfaces are built from it. |
| key action | A rebindable key: `{ id, label, def }` where `def` is the default combo. Core ones live in `KEY_ACTIONS`; plugins register theirs with `ctx.keys.register`. |
| combo | A key description string such as `"Ctrl+Shift+Z"`, `"Space"`, `"/"`. Modifiers first, the key last. `Ctrl` also means `Cmd` on macOS. |
| override | A user-chosen combo for a key action, stored per browser under `localStorage["bcv:keys"]`. |
| clash | Two bindings inside ONE surface on the same key; only the first would run there, so the cheatsheet and Settings warn. The same key on two surfaces is legal. |
| editable target | A place people type: an `INPUT` that takes text, a `TEXTAREA`, a `SELECT`, or a contentEditable. A slider, checkbox or button is NOT one. |
| history provider | A surface's undo past and future (the canvas, the Studio timeline). `history.undo` asks the active surface's provider. |
| accelerator | A key chord the WebView itself acts on (Ctrl+Shift+D, Ctrl+wheel …). The page may never receive it. |
| zoom guard | `installZoomGuard()`: the window wheel listener that stops Ctrl+wheel from zooming the whole interface. |
| characterization test | A test that pins today's observable behaviour (often a snapshot) so a rewrite is proven to change nothing. |
| oracle | A frozen, verbatim copy of an old function kept in the tests; the new code must give the same answers on hundreds of seeded inputs. |
| grep gate | A test that reads source files as text (`import.meta.glob(..., "?raw")` or `node:fs`) and fails on a forbidden pattern. |
| allowlist | The list of files a grep gate excuses. The key router's, the selector gate's and the status gate's legacy lists are empty. |
| smoke | `scripts/perf/smoke.mjs`: a real browser driven with real mouse and keyboard input, checking what a person would notice. |
| bench | `scripts/perf/canvas-bench.mjs`: frame times and app counters for scripted pans, zooms, opens and hovers on canvases of 100 and 400 cards. |
| profile | A named list of threshold rules in `scripts/perf/thresholds.json` that a bench run is judged against (`--assert <profile>`). |
| accepted exception | A miss of one rule, declared in a profile with its scope, its own limit and its reason; the judge prints it `acc` instead of failing. |
| `EXPECTED_FAIL` | The smoke's list of checks known to fail, each with its reason. It is empty: every check is required. |
| token | A CSS custom property such as `--accent`, defined once on `:root`, used as `var(--accent)`. |
| token map | `{ "--accent": "#e6e6e6", … }` — what a theme is. |
| partial map | A theme that lists only the tokens it changes; the rest fall back to the stylesheet's `:root` value. |
| applier | The small app-side function that writes a token map onto `document.documentElement.style`. The kernel never touches the DOM. |
| one-off literal | A colour written once, for one element, with no semantic name. It stays a literal on purpose and the theme gate pins it in a baseline file. |
| cast | A faint tint in a "grey" (`#5b6784` is blue-cast; `#6b6b6b` is true grey). Graphite has none. |
| Phosphor / lucide | The two icon libraries: `@phosphor-icons/react` for the chrome, `lucide-react` for the long tail. |

## How it works

### Keys: one owner per event

```text
                       window  (keydown capture · keydown bubble · keyup · blur · visibilitychange
                                · pointerdown capture · focusin capture)
                                         │
                                         ▼
 src/shortcuts/router.ts  ── the ONLY key listener; installed at module load, before React mounts
   • tracks the ACTIVE surface: the [data-surface] root of the last pointerdown / focusin
   • keeps the holds, the held modifiers, a ring of the last 64 decisions
   • executes a decision: dispatch(command, params, { source: "keyboard" }) or run a `local`
                                         │  asks
                                         ▼
 src/shortcuts/route.ts   ── the DECISION, pure (routeCapture / routeBubble), tested in Node
                                         │  reads
                                         ▼
 src/kernel/registry/surfaces.ts ── the surfaces, their tables, chainOf, historyOf, the modal stack (pure)
        ▲ registered by
        │
 coreSurfaces.ts (chrome, app, tab:canvas, canvas, inspector, navigator, tab:docs)
   ← built from keymap.ts: SHORTCUTS rows + KEY_ACTIONS
 plugins through ctx.surfaces (studio.timeline, studio.strip, library.preview, terminal.drawer, plan.storyboard,
   rows on tab:canvas / tab:<library>; modals such as prompts.picker); the host adds tab:<id> per plugin tab
 useModal (palette, cheatsheet, dialog:<id>, fullscreen, settings.consent, canvas.promptAppend,
   inspector.eyedropper)
```

#### The surfaces

| Surface | Root | Extends | Undo history | Keys |
| --- | --- | --- | --- | --- |
| `chrome` | — | — | — | F8 (the HUD), Ctrl+K (the palette); before every rule, on every tab and the project gate, even inside a text field |
| `app` | — | — | — | Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y — the end of every chain |
| `tab:canvas` | the canvas tab | `app` | `canvas` | canvases (Ctrl+T, Ctrl+Tab, Ctrl+1…9), the left dock (Ctrl+B), `?`, the Navigator search (`/`); the Studio adds Ctrl+R |
| `canvas` | `.canvas-stage-main` | (the tab root) | `canvas` (from the tab root) | the tools, the view, the selection, the Space hold; the canvas tab's default surface |
| `inspector` | `.insp-group` | `canvas` | `canvas` | none of its own: Delete after a click there still deletes the selection, once |
| `navigator` | `.nav-panel` | `canvas` | `canvas` | none of its own (the tree's arrows are a widget's) |
| `tab:docs` | the Documents tab | `app` | — | Escape closes the Documents tab's Library panel |
| `studio.timeline` | `.studio-view` | (the tab root) | `studio` | the CapCut table; the Studio tab's default surface |
| `studio.strip` | `.canvas-tl` (the strip under the canvas) | (the tab root, never the canvas) | `studio` | the same table |
| `library.preview` | `aside.lib-details` | (the tab root) | — | Escape, Ctrl+C, the video transport, the In / Out nudges; claims the keys when it opens |
| `tab:<library>` | the Library tab | `app` | — | type anywhere → the search box |
| `terminal.drawer` | `.term-drawer` | (the tab root) | — | none: a click in the log keeps keys away from the cards |
| `plan.storyboard` | `.sb` (the Storyboard tab) | (the tab root) | `plan` | ↓ ↑ slots and → ← takes (↻), A approve, R redo with a note, P pick, G open on the canvas, `/` the search, Esc closes a check; the Storyboard tab's default surface |

A surface with no `extends` walks to the root of the tab showing. "Undo history" is the first `history` along the chain (`historyOf`), so the canvas surface, the Inspector and the Navigator all undo the canvas, while the strip — which sits on the canvas tab but extends the tab root and names `studio` itself — undoes the timeline.

#### The decision: capture C0–C7, then bubble B1–B4

The router listens on `window` in the capture phase (before any element sees the key) and again in the bubble phase (after the elements had their chance). `route.ts` labels its steps:

```text
CAPTURE (window keydown, capture)
 C0  IME composing, or a "Process" / "Dead" key ............................ native
 C1  the target owns every key (data-keys="all": the Settings recorder) ..... native
 C2  Ctrl + = + - _ 0: the router prevents the WebView's own zoom, then keeps routing (Ctrl+= is view.zoomIn)
 C3  the chrome surface: F8, Ctrl+K — every tab, the gate, even in a text field
 C4  the TOP MODAL: its binding runs; unbound + block → "modal-block" (nothing below runs)
 C5  no project open ........................................................ native
 C6  a text field → no decision yet (the input keeps its keys)
 C7  pointer-routed rows of the surface UNDER THE POINTER — its own table only (plain Space)
BUBBLE (window keydown, bubble — only when capture decided nothing and no element stopped the event)
 B1  an element already called preventDefault (not the router) ............. native "element"
 B2  a text field, or a target that owns the key (a slider's arrows) ........ native
 B3  the ACTIVE surface's chain: owner → extends → tab root → app (pointer rows skipped)
 B4  nothing ran ............................................................ native "unbound" (no preventDefault)
```

Inside a table, the first binding that matches **and** whose `run` returns a result wins. A `run` that returns `null` means "not mine right now" — the key is not consumed and the walk goes on up the chain. Only a binding that runs is consumed (`preventDefault`); an unbound key is left alone for the browser. A key the router consumed in capture also has its `keyup` prevented, so a focused button never activates on a Space the router already used.

#### The active surface and the pointer

- **The active surface** is the `[data-surface]` root of the last `pointerdown` or `focusin`. A press on chrome with no surface (the top bar, the tab strip, the shell bar) leaves it unchanged. A tab change resets it to that tab's default surface (`defaultSurfaceFor`). If its root is unmounted or hidden, the router falls back to the default too: `rootShown(el)` asks `checkVisibility({ checkVisibilityCSS: true, visibilityProperty: true })`, because the canvas stays laid out under another tab with `visibility: hidden` (chapter [07](07-around-the-canvas.md)) and the default check would call it visible. A surface opened *by* a gesture can claim the keys itself (`activateSurface`, `ctx.surfaces.activate`): the Library preview does on mount.
- **The pointer surface** is asked lazily, only when a pointer-routed key is pressed: one `elementFromPoint` at the last mouse position (`lastMouse`), then `closest("[data-surface]")`. Only that surface's *own* table is walked, never its parents: Space over the Inspector or the Navigator (which extend the canvas for every other key) is therefore not the canvas's pan hold — it stays native, so a focused button there still activates.

#### Bindings and results

A binding is plain data plus a function. `checkBinding` refuses (with `BAD_MANIFEST`) a binding with no id, no declared repeat policy, or not exactly one of `run` / `hold`. `run(k, { owner, surface })` receives the key and where the walk started (`owner`) and whose table holds the row (`surface`), and answers:

- `{ command, params? }` — dispatched on the bus with `source: "keyboard"`, no `await` (a failure is a value the bus reports and the Terminal narrates; a toast is the UI's job);
- `{ local, run }` — view state only: video transport, focusing a field, the rename bar, closing a view panel (the exempt class in [commands.md](../handbook/commands.md)); the string labels it in the decision ring;
- `null` — not mine right now.

`matches` resolves `{ action }` through `keyOf(id)` at press time, so a rebind takes effect on the next press with no re-registration. `inEditable: true` lets a binding run while the target is a text field (a modal's Escape, the chrome keys).

#### Holds

A hold (`canvas.panHold`: `setSpaceHeld(true)` and blur the focused element on press, `setSpaceHeld(false)` on release) is released on keyup, on window blur, when the page is hidden, and when its surface (or modal) unregisters. While a key is held, every auto-repeat `keydown` of that physical key is swallowed in capture wherever the pointer goes — so a Space held over the canvas never starts toggling the timeline's play when the pointer drifts onto the strip. Components that need to know a modifier is down read `useHeldModifier("alt" | "shift" | "ctrl")` (the zoom tool's Alt cursor), a subscription to the router's own key state — never a listener of their own.

#### Modals

`useModal(spec | null)` ([useSurface.ts](../../src/shortcuts/useSurface.ts)) pushes a modal key table while the component is mounted and the spec is non-null. It pushes again only when the id or the `block` flag changes; the bindings are read *live* from the latest render through a getter, so a binding may close over the component's state (a busy flag, a video ref). Push order is the stack: a dialog opened over the fullscreen viewer is on top of it and owns Escape. The stack's entries are tokened, so React StrictMode's double mount pushes and pops its own entry and leaves the stack right.

| Modal | Block | What it binds |
| --- | --- | --- |
| `palette` ([CommandPalette.tsx](../../src/commands/CommandPalette.tsx)) | yes | Escape closes (even from its input); Ctrl+K is chrome and toggles it |
| `cheatsheet` ([Cheatsheet.tsx](../../src/shortcuts/Cheatsheet.tsx)) | yes | Escape or `?` closes |
| `dialog:<id>` ([dialogs.tsx](../../src/ui/dialogs.tsx), `dialogBindings`) | yes | Escape closes (even from a field); Enter runs the primary action outside textareas and form controls |
| `fullscreen` ([Fullscreen.tsx](../../src/media/Fullscreen.tsx), `nodeFullscreenBindings` / `srcFullscreenBindings`) | yes | Escape and Shift+F close; plain ← / → step to the sibling card; Shift+S screenshots; the `editor.*` transport on its video; on an image, Space closes |
| `settings.consent` ([ConsentOverlay.tsx](../../src/plugins/settings/ConsentOverlay.tsx)) | yes | Escape snoozes the screen for the session |
| `canvas.promptAppend` ([PromptAppendModal.tsx](../../src/canvas/PromptAppendModal.tsx)) | yes | Escape cancels (Ctrl+Enter stays the textarea's own) |
| `inspector.eyedropper` ([HslTab.tsx](../../src/inspector/grade/HslTab.tsx)) | no | Escape disarms; every other key falls through |
| `prompts.picker` ([PromptPicker.tsx](../../src/plugins/prompts/PromptPicker.tsx), through `ctx.surfaces.pushModal`) | yes | Escape closes |

Because C4 runs before the project gate (C5), a modal that is open owns its keys wherever it shows — the palette on the project gate closes on Escape.

#### Undo follows the active surface

[history.ts](../../src/kernel/registry/history.ts) is a pure registry of `HistoryProvider { id, views, canUndo, canRedo, undo, redo }`; `undo` / `redo` take an optional `{ source }` (the dispatch's, passed on by `history.undo` / `history.redo`), so a provider may refuse an asker — the plan's answers a person only (`ui` / `keyboard`; a key press dispatches as `keyboard`). The app injects the focus with `configureHistoryFocus({ view, surface: activeSurface })` ([hooks.ts](../../src/commands/hooks.ts), which also registers the canvas provider; the Studio registers `studio` from its timeline store). `history.undo` / `history.redo` ([history.ts](../../src/commands/defs/history.ts)) take an optional `{ surface }`. `focusedHistory(surface)` resolves `historyOf(surface ?? activeSurface)` first; a surface that names a provider that is not registered answers `null` — never another surface's history; with no surface named anywhere along the chain, it falls back to the provider of the tab being shown. The app surface's Ctrl+Z passes the walk's **owner** as `surface`, so the undo always belongs to the panel the user clicked last. The Studio toolbar's Undo / Redo buttons pass their own surface explicitly. An agent's bare `history.undo {}` follows the user's active surface, and a stored recipe's `history.undo {}` still validates.

#### The keymap as data

```text
src/shortcuts/keymap.ts
├── SHORTCUTS (the core's FIXED keys, 27 rows)      → coreSurfaces builds a binding per row with a surface
│     { id, keys, label, surface, repeat,             (a display-only row, surface null, teaches a gesture)
│       match(e), command?, route?, inEditable? }    rows needing more than a command get a run in coreSurfaces
└── KEY_ACTIONS (REBINDABLE, 15 core rows)          → Settings → Shortcuts; bound as { action: id }
      { id, label, def }
      + listRegisteredKeyActions()                  ← plugins, via ctx.keys.register
      keyOf(id) = override ?? core def ?? plugin def
      keyMatches(k, match) · matchesKey(e, id) · comboFromEvent(e) · displayOf(match)
```

**The fixed table.** Each `SHORTCUTS` row names its surface, its binding id, its repeat policy and the command a press dispatches. Its `match` predicate is written with three helpers: `ctrl(e)` (Ctrl or Cmd), `plain(e, key)` (no modifier), and `shiftDigit(e, digit, produced)` (Shift plus a digit also checks the physical `e.code`, because a US layout turns Shift+1 into `!`). [coreSurfaces.ts](../../src/shortcuts/coreSurfaces.ts) turns each row into a binding (`rowBinding`); a row whose press needs more than a fixed command — the Space hold, the arrow of a nudge, the digit of Ctrl+1…9, the rename bar, Escape, the owner of an undo — gets its `run` from `ROW_RUNS`. `keymap.ts` imports only the DOM-free kernel registries, so [keymap.test.ts](../../tests/keymap.test.ts) checks both directions in Node: every row with a surface IS a binding there, and every fixed binding of a core surface is a row.

**The rebindable layer.** `KEY_ACTIONS` ids are command names where a command exists (`canvas.deleteSelection`, `canvas.copySelection`, `canvas.pasteGraph`, `media.fullscreen`, `sidebar.toggle`, `debug.toggleHud`, `nav.focusSearch`, `view.focusWorkflow`) and local ids for keys handled inside a video surface (`editor.playPause`, `editor.restart`, `editor.screenshot`, the four seeks). On each core surface the rebindable bindings come *before* the fixed rows, so a user's rebind wins over a fixed key. Overrides live in the `useKeymap` zustand store, persisted as JSON under `localStorage["bcv:keys"]`; `loadOverrides()` runs a small rename map (`RENAMED_ACTIONS`) so a stored rebind survives a command rename. `comboFromEvent(e)` builds `Ctrl+Shift+Alt+Key` (ignoring a bare modifier press); `comboMatches` demands that each of Ctrl, Shift and Alt is present exactly when the combo names it, then compares the normalised key.

**Plugin keys.** A plugin brings two things. Its *rebindable actions* go through `ctx.keys.register` ([keyActions.ts](../../src/kernel/registry/keyActions.ts) is a pure registry): ids must start with the plugin's namespace (`BAD_MANIFEST` otherwise), and they leave on deactivate. Its *surfaces and bindings* go through `ctx.surfaces` ([context.ts](../../src/kernel/plugins/context.ts), [host.ts](../../src/kernel/plugins/host.ts)): `register(spec)` (a surface whose root carries `data-surface`), `addBindings(surfaceId, bindings)` (rows on a surface the plugin does not own — the Studio's Ctrl+R on `tab:canvas`), `pushModal(spec)` (a bare modal id is namespaced for it) and `activate(id)` (only an id in its own namespace). Surface, modal and binding ids must start with the plugin's namespace; everything leaves with the plugin, open modals are popped, and a hold its surface started is released. The host also registers `tab:<id>` for every plugin tab, so every tab has a root its surfaces can walk to.

**The Settings → Shortcuts recorder.** [settingsSection.tsx](../../src/shortcuts/settingsSection.tsx) registers a settings section (`id: "shortcuts"`, order 30). Each rebindable row is a read-only input marked `data-keys="all"` — the router's step C1 leaves *every* key to it, so F8, Ctrl+K and Space can be recorded. Focus it, press the new combo, and its own `onKeyDown` calls `comboFromEvent(e)` and `setKey(id, combo)`; `Backspace` clears the override (back to the default). A fixed key is printed, not editable.

#### The cheatsheet and Settings, grouped by surface

[shortcutGroups.ts](../../src/shortcuts/shortcutGroups.ts) builds both pages from the registered surfaces themselves, so a row is a key that works where it is listed:

- `cheatsheetGroups(view, active, isLive)` — the `?` sheet: the active surface's chain, the tab's default surface, every other surface on screen (`isSurfaceLive`), then the tab root, every tab (`app`) and everywhere (`chrome`). The display-only canvas gestures (Ctrl + wheel / pinch) join the Canvas group. A surface with no keys is left out.
- `settingsGroups(surfaces, actions)` — Settings → Shortcuts: every registered surface that has keys, in registration order. Two surfaces carrying the same table (the Studio timeline and the strip) show once, under both names. Rebindable actions no registered surface binds (a viewer that opens on demand, a disabled plugin's keys) go to an "Other" group, so none becomes uneditable.
- `clashesIn(bindings)` — each group's warnings: bindings in ONE surface that print the same key, plus a user's own rebind that another binding of that surface also answers (a fixed row matches by predicate, so the display alone would miss "rebind Delete to F"). The defaults are not probed; the roster test pins them unique.

The cheatsheet is itself a blocking modal (Escape or `?` closes it). `?` is bound on the canvas tab; on other tabs the palette (Ctrl+K) opens it by name.

#### The gate: one listener file

[keyRouter.gate.test.ts](../../tests/keyRouter.gate.test.ts) reads the whole `src/` tree as text and refuses, with **no allowlist**: any `keydown` / `keyup` listener outside `router.ts`; `onkeydown` / `onkeyup` properties; React Flow's `useKeyPress`; `stopImmediatePropagation` outside the router. It also pins that the router is installed at module load of the app shell, that the Inspector, Navigator and Terminal roots carry `data-surface`, that every modal pushes a key table, that the plugins' tables ride `ctx.surfaces`, and that no `has-canvas-timeline` rule hides the zoom pill or the cursor tools. React Flow keeps no key of its own: `panActivationKeyCode: null`, `deleteKeyCode: null`, `disableKeyboardA11y: true` (only `multiSelectionKeyCode: "Shift"`, a modifier, stays its own).

#### Life of `V` on the canvas

1. The user clicked an empty spot of the canvas a moment ago: that `pointerdown`'s target sits inside `.canvas-stage-main`, so the active surface is `canvas`. They press `V`.
2. Capture: no key is held; `V` is no zoom chord. `routeCapture`: not composing (C0), not the recorder (C1); the chrome table has nothing for `V` (C3); no modal is open (C4); a project is open (C5); the target is `document.body`, not a text field (C6); C7 asks the pointer surface — `canvas` — for its pointer-routed rows: only `canvas.panHold`, which matches plain Space alone. No decision.
3. Bubble: no element prevented the key (B1), the target owns nothing (B2). B3 walks `chainOf("canvas", "canvas")` = `canvas` → `tab:canvas` → `app`. In `canvas`, the rebindable rows (Ctrl+C, Ctrl+V, Shift+F, Shift+S, D, Ctrl+Space) miss; the fixed row `canvas.tool.select` (`plain(e, "v")`) matches and its run answers `{ command: "tool.set", params: { tool: "select" } }`.
4. The router records the decision in its ring, calls `preventDefault()` and dispatches `tool.set { tool: "select" }` with `source: "keyboard"`.
5. The bus validates the params, runs the handler, writes the action log with `source: "keyboard"`; the log bridge prints the line in the Terminal.

#### Life of `Space` with the strip open

1. The strip under the canvas is open and the user just clicked a clip in it: the active surface is `studio.strip`. They move the pointer over the canvas and hold Space to pan.
2. Capture: C7 asks `elementFromPoint` at the last mouse position — it lands in `.canvas-stage-main`, so the pointer surface is `canvas`. Its own table's pointer-routed row `canvas.panHold` matches plain Space: a **hold**. The router prevents the key, stops it from reaching anything else, remembers its `keyup` must be prevented too, and runs `hold.down`: `setSpaceHeld(true)` and blur the focused element. The pane pans under the drag.
3. The key auto-repeats while held. Each repeat `keydown` finds the key in `held` and is swallowed at once, even if the pointer drifts onto the strip — the strip's own pointer-routed `studio.key.playPause` never sees it, so play never toggles thirty times.
4. `keyup`: the router releases the hold (`setSpaceHeld(false)`) and prevents the keyup. Had the window lost focus mid-hold, `blur` would have released it the same way.
5. With the pointer over the strip instead, step 2 finds `studio.strip`, whose own table's `studio.key.playPause` (route pointer, repeat `ignore`) plays the sequence once.

#### Life of `Ctrl+Z` after a click in the strip

1. Active surface: `studio.strip` (the last `pointerdown`). The user presses Ctrl+Z.
2. Capture decides nothing (Ctrl+Z is no chrome key, no modal, not pointer-routed).
3. Bubble walks `chainOf("studio.strip", "canvas")` = `studio.strip` → `tab:canvas` → `app`. The strip's table has no Ctrl+Z, nor does the canvas tab's. `app.undo` answers `{ command: "history.undo", params: { surface: "studio.strip" } }` — the walk's owner.
4. `history.undo` calls `focusedHistory("studio.strip")`; `historyOf` finds `history: "studio"` on the strip's own spec; the Studio provider pops its own past register. The canvas, right above the strip, is untouched.

#### Life of `Escape` with a dialog over the fullscreen viewer

1. The fullscreen viewer is open (modal `fullscreen`), and the user opened a rename dialog on top (modal `dialog:<id>`). They press Escape inside the dialog's text field.
2. C3: chrome has nothing. C4: the top modal is the dialog; `dialog.close` matches Escape and is `inEditable`, so it runs even from the field — the dialog closes. Nothing below sees the key.
3. A second Escape: the top modal is now `fullscreen`; `fs.close` closes the viewer. A third Escape reaches the canvas and clears the selection (or closes the Library panel).

#### Life of a rebind

1. Settings → Shortcuts; under "Studio timeline · Timeline under the canvas" the user clicks the "Timeline · split at the playhead" field and presses `Ctrl+J`.
2. The field carries `data-keys="all"`, so the router's step C1 leaves the key to it. `comboFromEvent` returns `"Ctrl+J"`; `useKeymap.setKey("studio.key.split", "Ctrl+J")` writes the override and `localStorage["bcv:keys"]`. `clashesIn` re-runs on the new overrides: no other binding of that table answers Ctrl+J, so no warning.
3. On the next `Ctrl+J` with the timeline active, the binding's `{ action: "studio.key.split" }` resolves through `keyOf` → the override → `studio.splitClips`. `Backspace` in the field deletes the override and the default `Ctrl+B` is back.

#### Every shortcut

**The core surfaces** (from `SHORTCUTS` and `KEY_ACTIONS`; ★ = rebindable; repeat `allow` marked ↻):

| Surface | Keys | What |
| --- | --- | --- |
| chrome | `F8` ★ | `debug.toggleHud` — every tab, even in a text field |
| chrome | `Ctrl+K` | `help.togglePalette` — every tab, even in a text field |
| app | `Ctrl+Z` ↻ | `history.undo { surface: owner }` |
| app | `Ctrl+Shift+Z` / `Ctrl+Y` ↻ | `history.redo { surface: owner }` |
| tab:canvas | `Ctrl+B` ★ | `sidebar.toggle` (collapse / expand the left dock) |
| tab:canvas | `/` ★ | focus the Navigator's node search (`local`; only while the Navigator is open, never inside a text field) |
| tab:canvas | `Ctrl+T` | `workspace.createCanvas` |
| tab:canvas | `Ctrl+Tab` / `Ctrl+Shift+Tab` | `workspace.cycleCanvas { dir: 1 / -1 }` |
| tab:canvas | `Ctrl+1…9` | `workspace.jumpToCanvas { index }` |
| tab:canvas | `?` | `help.toggleCheatsheet` |
| tab:canvas | `Ctrl+R` ★ | `studio.toggleCanvasTimeline` — added by the Studio plugin |
| canvas | `Ctrl+C` ★ | `canvas.copySelection` |
| canvas | `Ctrl+V` ★ | the paste chooser at the pointer (`pasteAt(lastMouse)` — pastes, or asks selection vs workflow, then dispatches `canvas.pasteGraph`) |
| canvas | `Shift+F` ★ | `media.fullscreen { nodeId }` — exactly one selected card, else not consumed |
| canvas | `Shift+S` ★ | `media.screenshot { nodeId }` — the MOUNTED preview's frame; exactly one selected card |
| canvas | `D` ★ | `canvas.deleteSelection` |
| canvas | `Ctrl+Space` ★ | `view.focusWorkflow` (close every panel, fit the graph) |
| canvas | `V` / `H` / `Z` / `T` | `tool.set { tool: "select" / "hand" / "zoom" / "text" }` (Z: click = in, Alt+click = out, drag = zoom to the box; T: a click places a text label, then the tool is Select again) |
| canvas | `Space` (hold, pointer-routed) | the temporary hand tool |
| canvas | `F`, `Shift+1` | `view.fitAll` |
| canvas | `Shift+2` | `view.zoomToSelection` |
| canvas | `Shift+0`, `Ctrl+0` | `view.zoomTo { zoom: 1 }` |
| canvas | `+` / `Ctrl+=` ↻ | `view.zoomIn` |
| canvas | `-` / `Ctrl+-` ↻ | `view.zoomOut` |
| canvas | Arrows ↻ | `canvas.nudgeSelection { dx, dy }` (1 px; Shift = 10 px) |
| canvas | `Delete` / `Backspace` | `canvas.deleteSelection` |
| canvas | `Ctrl+A` | `canvas.selectAll` |
| canvas | `Ctrl+D` | `canvas.duplicateSelection` |
| canvas | `F2` | the rename bar of the one selected card (`local`; its commit dispatches `canvas.renameNode`) |
| canvas | `Esc` | close the canvas Library panel (`local`), else `canvas.clearSelection` |
| canvas (shown only) | `Ctrl + wheel` / pinch | the gesture engine ([useGestures.ts](../../src/canvas/useGestures.ts)): zoom about the cursor; scroll pans, Shift+scroll pans sideways |
| tab:docs | `Esc` | close the Documents tab's Library panel (`local`; not consumed when closed) |

`Ctrl+W` is deliberately unbound: browsers and OS windows own it; canvases close from the tab strip.

**The rebindable core key actions (`KEY_ACTIONS`, 15):**

| Id | Default | Bound on |
| --- | --- | --- |
| `canvas.deleteSelection` | `D` | canvas |
| `canvas.copySelection` | `Ctrl+C` | canvas |
| `canvas.pasteGraph` | `Ctrl+V` | canvas (the paste chooser) |
| `editor.playPause` | `Ctrl+Space` | the fullscreen viewer and the Library preview |
| `editor.restart` | `Ctrl+Shift+Space` | the same (restart from the In point) |
| `editor.screenshot` | `Shift+S` | canvas (`media.screenshot`), the fullscreen viewer, the Library preview |
| `editor.seekBackFrames` / `editor.seekFwdFrames` | `ArrowLeft` / `ArrowRight` | the Library preview and the source-file viewer (3 frames); in the card viewer plain arrows step to the sibling cards instead |
| `editor.seekBack5s` / `editor.seekFwd5s` | `Ctrl+ArrowLeft` / `Ctrl+ArrowRight` | the fullscreen viewer and the Library preview |
| `media.fullscreen` | `Shift+F` | canvas; the viewer closes on the same key |
| `sidebar.toggle` | `Ctrl+B` | tab:canvas |
| `debug.toggleHud` | `F8` | chrome |
| `nav.focusSearch` | `/` | tab:canvas |
| `view.focusWorkflow` | `Ctrl+Space` | canvas (inside the viewer and the Library preview the same chord is play / pause: they own the keys while open) |

**The Studio's table** (`TIMELINE_KEYS`, 56 rows, all rebindable through `ctx.keys.register`; carried by both `studio.timeline` and `studio.strip`, plus the fixed Escape and Backspace; Ctrl+R is the plugin's row on `tab:canvas`). A row whose action needs a selection answers `null` without one, and every row answers `null` when no timeline document is active — the key walks on. ↻ = repeats while held:

| Id (`studio.key.*`) | Default | Command |
| --- | --- | --- |
| `playPause` | `Space` (pointer-routed) | `studio.togglePlay` |
| `shuttleBack` / `shuttleStop` / `shuttleFwd` | `J` / `K` / `L` | `studio.shuttle { dir }` |
| `prevFrame` / `nextFrame` ↻ | `ArrowLeft` / `ArrowRight` | `studio.seek { deltaFrames: ∓1 }` |
| `back10` / `fwd10` ↻ | `Shift+ArrowLeft` / `Shift+ArrowRight` | `studio.seek { deltaFrames: ∓10 }` |
| `toStart` / `toEnd` ↻ | `Home` / `End` | `studio.seek { to: "start" / "end" }` |
| `prevCut` / `nextCut` ↻ | `ArrowUp` / `ArrowDown` | `studio.seek { to: "prevCut" / "nextCut" }` |
| `playFromIn` | `Shift+Enter` | `studio.playPreview { fromIn: true }` |
| `setIn` / `setOut` | `I` / `O` | `studio.setInOutAtPlayhead { which }` |
| `split` / `splitAll` | `Ctrl+B` / `Ctrl+Shift+B` | `studio.splitClips` (`{ all: true }`) |
| `delete` | `Delete` | `studio.removeClips` (with a selection) |
| `deleteLeft` / `deleteRight` | `Q` / `W` | `studio.deleteLeft` / `studio.deleteRight` |
| `rippleDelete` | `Shift+Delete` | `studio.removeClips { ripple: true }` |
| `copy` / `cut` / `paste` | `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | `studio.copyClips` / `studio.cutClips` / `studio.pasteClips` |
| `copyProps` / `pasteProps` | `Ctrl+Alt+C` / `Ctrl+Alt+V` | `studio.copyClipProps` (one clip) / `studio.pasteClipProps` |
| `duplicate` | `Ctrl+D` | `studio.duplicateClips` |
| `selectAll` / `deselect` | `Ctrl+A` / `Alt+X` | `studio.selectAll` / `studio.deselect` |
| `selectLeft` / `selectRight` | `[` / `]` | `studio.selectSide { side }` |
| `group` / `ungroup` | `Ctrl+G` / `Ctrl+Shift+G` | `studio.groupClips` (two or more) / `studio.ungroupClips` |
| `compound` / `explodeCompound` | `Alt+G` / `Alt+Shift+G` | `studio.makeCompound` / `studio.explodeCompound` (one clip) |
| `toggleEnabled` | `V` | `studio.setClipsEnabled { enabled }` |
| `detachAudio` | `Ctrl+Shift+S` | `studio.detachAudio` (one clip) |
| `link` | `Ctrl+L` | `studio.linkClips` (two or more) |
| `muteClip` | `Ctrl+M` | `studio.toggleMute` |
| `freeze` | `Alt+F` | `studio.freezeFrame` |
| `rotate` | `R` | `studio.rotateClips { degrees: 90 }` |
| `flipH` | `Ctrl+Shift+F` | `studio.flipClips { axis: "h" }` |
| `addKeyframe` | `Alt+K` | `studio.keyframeHere` (one clip) |
| `toolSelect` / `toolSplit` | `A` / `B` | `studio.setTool { tool }` |
| `zoomIn` / `zoomOut` ↻ | `Ctrl+=` / `Ctrl+-` | `studio.zoom { factor: 1.5 / 1/1.5 }` |
| `zoomFit` | `Shift+Z` | `studio.zoomFit` |
| `magnet` / `snapping` / `linkage` / `previewAxis` | `P` / `N` / `` ` `` / `S` | `studio.setSettings { patch }` (toggles) |
| `marker` / `markerColor` | `M` / `Alt+M` | `studio.addMarker` (`{ nextColor: true }`) |
| `nextMarker` / `prevMarker` ↻ | `Shift+M` / `Alt+Shift+M` | `studio.seek { to: "nextMarker" / "prevMarker" }` |
| `escape` (fixed) | `Escape` | `studio.deselect` — `null` with nothing selected |
| `backspace` (fixed) | `Backspace` | `studio.removeClips` — `null` with nothing selected |
| `canvasTimeline` (on `tab:canvas`) | `Ctrl+R` | `studio.toggleCanvasTimeline` |

**The Library** ([keys.ts](../../src/plugins/library/keys.ts)): `library.preview` binds Escape (inside a field: leave the field; else close the pane), `Ctrl+C` (copy the image), the `editor.*` transport and the In / Out nudges `Ctrl+A` / `Ctrl+Shift+A` / `Ctrl+D` / `Ctrl+Shift+D` (↻). Its bindings act on the mounted pane's handle ([previewHandle.ts](../../src/plugins/library/previewHandle.ts)) and answer `null` without one. The Library tab root adds "type anywhere to search" while no preview is open.

**The Storyboard** ([surface.ts](../../src/plugins/production/surface.ts)): `plan.storyboard` binds ↓ / ↑ (the next / previous slot of the rows shown, ↻), → / ← (the next / previous take of the selected slot, ↻), A (`plan.approve`), R (a dialog asks for the note, then `plan.redo`), P (`plan.pick`), G (`plan.showTake`), `/` (the search) and Escape (closes the open check). A take key answers `null` with no selected take or while its command is not registered; the arrows answer `null` with no rows.

Right-click menus draw a row's combo as a dim hint at the right edge; `splitHint` lifts a trailing `"(Ctrl+B)"` out of a label ([menuHint.test.ts](../../tests/menuHint.test.ts)).

#### The WebView accelerator rule

`zoomHotkeysEnabled` is `true` in [tauri.conf.json](../../src-tauri/tauri.conf.json). On Windows that is the only way a touchpad pinch reaches the page at all: WebView2 swallows the gesture when its pinch zoom is off, and with it on the pinch arrives as Ctrl+wheel and the page decides. The price is that the WebView keeps the browser's own accelerator chords: Ctrl+Shift+D (Edge's "add all tabs to favourites") never reaches a page listener. Two rules follow:

- **Never bind an app chord to a Chromium / Edge accelerator.** The HUD is on `F8` (not an accelerator); the Studio's ripple delete is `Shift+Delete`.
- **The UI never zooms by accident.** `installZoomGuard()` ([useGestures.ts](../../src/canvas/useGestures.ts)), called once at module load by the app shell, prevents Ctrl/Cmd+wheel anywhere the canvas did not already handle it; the router's step C2 prevents Ctrl + `=` `+` `-` `_` `0` and still routes the key (Ctrl+= is `view.zoomIn` on the canvas, `studio.zoom` on the timeline). The one door to interface size is the setting `kernel.uiScale` (chapter [15](15-settings-terminal-processes-docs-hub-and-the-debug-hud.md)). Never turn `zoomHotkeysEnabled` off or remove the guard alone; they are a pair ([gestures.test.ts](../../tests/gestures.test.ts) pins both).

### Tests

The suite is Vitest in the **Node** environment ([vite.config.ts](../../vite.config.ts) `test` block): `globals: true`, `include: tests/**/*.test.ts`, `isolate: true` (LOAD-BEARING: module-level registries — node types, inspector sections, key surfaces, the stores — are singletons files register into at import time; never run with `--no-isolate`). It holds **171 test files** with close to 1,800 `it` cases. Kernel code touches no DOM or Tauri, so it needs no browser; files that need a database import `fake-indexeddb/auto`; files that must read the repo use `node:fs` through the tiny declaration in [node-fs.d.ts](../../tests/node-fs.d.ts) (the app build never sees Node types). [setup.ts](../../tests/setup.ts) ARMS the generation provider plugin (`armGoogleFlowProvider`, `armGoogleFlowNodeTypes`) — in the app `activate()` does this; tests get the same guarantee explicitly, per file. Three shared fixtures live in [tests/fixtures/](../../tests/fixtures/): `canvasOracles.ts` (the frozen selector oracles and the seeded graph generator), `bundledNodeTypes.ts` (every bundled node type armed the way the app arms it, through a real plugin host) and `geometryTypes.ts` (neutral test manifests for the geometry rules). Four snapshot files live in [tests/\_\_snapshots\_\_](../../tests/__snapshots__/) (the canvas menus, the edge rulebook grid, the node-standard `connectionVerdict` grid and `nodes.describe`).

A test that activates a plugin registering surfaces twice without deactivating it must call `resetSurfaces()` (a surface id may be registered once).

#### The kinds of test, and why each exists

```text
 characterization ── pins what IS (a snapshot, a literal table), before a rewrite; a deliberate change
                     updates the pin in the same commit and says why; a bug it finds is pinned as
                     "recorded, not endorsed" until its fix updates the pin
 oracle ──────────── a verbatim copy of retired code (tests/fixtures/canvasOracles.ts) + a seeded generator:
                     the graph index must answer exactly what the frozen selectors answer on 200 graphs;
                     the oracles' own answers hash to ONE pinned digest (8547 rows, cb6853ab — the facts without note texts)
 grep gate ───────── reads src/ as text: a forbidden import, listener, selector, word or literal fails;
                     an allowlist row (where one exists) carries its reason, and a stale row fails too
 behaviour ───────── the ordinary kind: a pure function or a store over fake timers, fake frames,
                     fake IndexedDB, a fake worker transport
```

#### What each file proves

##### The kernel: commands, events, runs, plugins, storage

| File | Proves |
| --- | --- |
| [actionLog.test.ts](../../tests/actionLog.test.ts) | the action-log ring and its entries |
| [agentBridge.test.ts](../../tests/agentBridge.test.ts) | the kernel agent router over an injected fake transport: reqId correlation, the 25 s timeout, the NO_PROJECT guard, exactly one response |
| [commandBus.test.ts](../../tests/commandBus.test.ts) | the bus: the registry, the dispatch pipeline, schemas, results, hooks, closest names |
| [correlation.test.ts](../../tests/correlation.test.ts) | correlation ids travel from the command into the queue narration |
| [eventBus.test.ts](../../tests/eventBus.test.ts) | the hub delivers in a microtask, in emit order |
| [protocol.test.ts](../../tests/protocol.test.ts) | ids, errors, run statuses and legal transitions, the node status vocabulary, events, handle-id stability |
| [runs.test.ts](../../tests/runs.test.ts) | the run registry: runs begin queued, one active run per card (`BUSY`), frozen per-node views, lanes and `ahead`, `nodeRunView`, cancellation |
| [runKey.test.ts](../../tests/runKey.test.ts) | the duplicate-request fingerprint and its non-blocking toast |
| [history.test.ts](../../tests/history.test.ts) | durable history: the `broll-kernel` v5 stores, the FIFO, the restart gate; a stored run keeps `nodeIds` / lane / verb |
| [recipes.test.ts](../../tests/recipes.test.ts) | the recipes store, templating, the four `recipes.*` commands and the `<secret>` refusal |
| [settingsService.test.ts](../../tests/settingsService.test.ts) | declarative settings and secrets; a secret never leaves the store except through `require()` |
| [secretsTauri.test.ts](../../tests/secretsTauri.test.ts) | the Tauri keychain adapter |
| [storage.test.ts](../../tests/storage.test.ts) | the IndexedDB adapter round-trips on fake-indexeddb; the `canvasMeta` store; key-only and batched blob reads |
| [migrations.test.ts](../../tests/migrations.test.ts) | `SCHEMA_VERSION` 15; stamp-only migrations invent no fields (v15: no `derivedFrom` is invented, a stored one survives byte for byte); the edge target-handle repair; transient keys stripped; the type-blind status-word rewrite, idempotent, gated on the original version; the note arrows of an older save leave while the texts and every other edge stay |
| [projects.test.ts](../../tests/projects.test.ts) | the `deleteProject` cascade (I10) |
| [workPending.test.ts](../../tests/workPending.test.ts) | `work.pendingChanged` folds into `queuePending`, clamped at 0 |
| [pluginHost.test.ts](../../tests/pluginHost.test.ts) | registration tracking, containment of a failing `activate`, `pluginId` stamping (I13), executors inside kernel runs, `executeNode` settles the card before done |
| [pluginLoader.test.ts](../../tests/pluginLoader.test.ts) | installed plugins: state, per-version consent, install / uninstall with zip guards, the storm-theme fixture |
| [corePluginSwitch.test.ts](../../tests/corePluginSwitch.test.ts) | core plugins switch off from Settings; the stored set applies ahead of activation |
| [sdkGaps.test.ts](../../tests/sdkGaps.test.ts) | `ctx.project`, `ctx.databases.open`, `ctx.media.useUrl` / `usePicture` / `usePeaks`, `ctx.nodeFacts`, the card media layer on the SDK global |
| [kernelImports.test.ts](../../tests/kernelImports.test.ts) | nothing under `src/kernel/` imports React, React Flow, Tauri, zustand or a slice folder |
| [commandGate.test.ts](../../tests/commandGate.test.ts) | no `.tsx` file calls a doorway function directly (I12) |
| [commandCatalog.test.ts](../../tests/commandCatalog.test.ts) | the handbook's command catalog names every registered command, core and plugin (I14) |
| [eventsCatalog.test.ts](../../tests/eventsCatalog.test.ts) | `docs/handbook/events.md` names every `EVENT_NAMES` entry (I14) |
| [coreCommands.test.ts](../../tests/coreCommands.test.ts) | every core command exists, is describable, and its handler behaves over the live store; the real availability probes |

##### Workers

| File | Proves |
| --- | --- |
| [workerClient.test.ts](../../tests/workerClient.test.ts) | the worker client's availability state machine, correlation, timeouts, the in-flight cap |
| [workerWiring.test.ts](../../tests/workerWiring.test.ts) | `startWorkerBridge`'s seed decision tree and the one-error-line-per-crash narration |
| [workerRustShapes.test.ts](../../tests/workerRustShapes.test.ts) | the Rust wire shapes against the zod authority (a raw-source scan) |
| [workerHash.test.ts](../../tests/workerHash.test.ts) | the byte-for-byte hash parity fixtures shared with the Rust worker's tests |
| [libraryFsFallback.test.ts](../../tests/libraryFsFallback.test.ts) | the in-page hash fallback produces the worker's digest (I1) |
| [libraryScanRun.test.ts](../../tests/libraryScanRun.test.ts) | library scans are cancellable kernel runs, worker-hashed behind the flag |
| [pythonTranscribeQueue.test.ts](../../tests/pythonTranscribeQueue.test.ts) | a transcription waits Queued in the `worker:python-worker` lane ("Queued · 1 ahead") and runs only on the worker's `started` line (the first progress is the fallback) |

##### Registries and contributions

| File | Proves |
| --- | --- |
| [registry.test.ts](../../tests/registry.test.ts) | the node-type and data-type registries; `connectionVerdict`; manifest `defaults` refuse run-owned and retired keys; every bundled runner declares a status pill |
| [nodeUi.schema.test.ts](../../tests/nodeUi.schema.test.ts) | the manifest `ui` contract (`src/kernel/protocol/nodeUi.ts`) and the references `registerNodeType` checks; an apiVersion-1 manifest keeps loading |
| [edgeRules.characterization.test.ts](../../tests/edgeRules.characterization.test.ts) | the connection rulebook as a generated, snapshotted grid |
| [nodesDescribe.test.ts](../../tests/nodesDescribe.test.ts) | `nodes.describe`, snapshotted — the manifests are the docs |
| [tabsRegistry.test.ts](../../tests/tabsRegistry.test.ts) | tabs are contributions; `view.set` validates at runtime; the literal audit (C20) |
| [themes.test.ts](../../tests/themes.test.ts) | the theme registry, the injected applier, `cssToken` fallback in Node, `theme.set` persists and announces; Forest repeats no Graphite value |
| [unknownNodeType.test.ts](../../tests/unknownNodeType.test.ts) | a missing plugin never breaks a canvas: the `default` placeholder, data preserved (I20) |
| [inspector.sections.test.ts](../../tests/inspector.sections.test.ts) | sections match by `appliesTo` decided from the manifest, never a type literal |
| [inspector.panel.test.ts](../../tests/inspector.panel.test.ts) | the Inspector's registrations |
| [sidebar.test.ts](../../tests/sidebar.test.ts) | the sidebar-panels registry, the `sidebar.*` commands, the rebindable keys, the source contract |
| [dock.characterization.test.ts](../../tests/dock.characterization.test.ts) | the bottom dock renders only manifests' `ui.dock`; the grep gate on the dock and its drag (no node entry, no type literal, no tool) |
| [generatorFactory.test.ts](../../tests/generatorFactory.test.ts) | a synthetic provider: manifests derive from the catalog, two providers coexist, the disposer takes everything |

##### The canvas data plane: the store, the index, saves and opens

| File | Proves |
| --- | --- |
| [canvasHistory.test.ts](../../tests/canvasHistory.test.ts) | undo / redo over a fresh store instance; undo carries a card's run outcome (I5) |
| [canvasEvents.test.ts](../../tests/canvasEvents.test.ts) | `canvas.changed` is a content signal; `canvas.edgeCreated` |
| [canvasRev.test.ts](../../tests/canvasRev.test.ts) | `rev` never moves for session state (a selection, a measurement, a drag frame, a view move) and moves exactly once per content write; `contentDiff`; `serialize()` saves no session key |
| [serialize.characterization.test.ts](../../tests/serialize.characterization.test.ts) | `serialize()`'s shape: eight keys in order (a ninth, `derivedFrom`, only on a canvas drawn from a plan), `persistedNode` / `persistedEdge` without React Flow's transient keys, the store's own objects when nothing is stripped, a fresh id per call with no canvas |
| [derivedCanvas.test.ts](../../tests/derivedCanvas.test.ts) | a canvas drawn from a plan (FR-CMP-02): a structural command is refused with `DERIVED_CANVAS` before its body, moving and selecting stay free, the store refuses a node-set change outside `withDerivedWrite`, a free canvas is unaffected; `upsertDerivedCanvas` creates then replaces in place (live on the open canvas); an imported or duplicated canvas is free |
| [canvasIndex.oracle.test.ts](../../tests/canvasIndex.oracle.test.ts) | the oracles ARE the retired selectors (verbatim, while a selector still exists), the live `collectNoteTexts` agrees on 200 graphs, and the oracles' answers hash to the pinned digest with every branch exercised |
| [canvasIndex.test.ts](../../tests/canvasIndex.test.ts) | the graph index: its facts equal the oracles on the 200 seeded graphs, also after hundreds of live edits; a drag frame builds nothing and wakes only the moved ids; plugin facts |
| [canvasSelectors.gate.test.ts](../../tests/canvasSelectors.gate.test.ts) | the selector gate, NO allowlist: no `useCanvas` selector names `nodes` / `edges` except React Flow's two identity bindings in FlowCanvas; only `src/state/` subscribes to the canvas store; no card or edge reads `getState().nodes` |
| [patchQueue.test.ts](../../tests/patchQueue.test.ts) | a frame's background patches commit in ONE store write (last write wins per key); the flush points; a patch for another canvas is forwarded, never applied here; no status announced |
| [saveScheduler.test.ts](../../tests/saveScheduler.test.ts) | the save scheduler on a fake clock: quiet, bounded, idle, never mid-gesture, nothing scheduled when nothing changed |
| [canvasLane.test.ts](../../tests/canvasLane.test.ts) | every canvas load / save runs on the ONE promise chain; the list of call sites, each inside a lane callback |
| [nodeOutcome.test.ts](../../tests/nodeOutcome.test.ts) | the one terminal writer: the open canvas in one commit without a snapshot, a closed canvas's stored document inside the lane, the canvas captured at run start |
| [controller.test.ts](../../tests/controller.test.ts) | deleting a canvas picks its neighbours inside the active project; `canvas.saved` / `canvas.opened`; the autosave reads content-only `rev`; the save scheduler in the app; the one-write open path |
| [graphView.test.ts](../../tests/graphView.test.ts) | `graph.get` whitelists data per type; status, `lastRun` and `mediaReady` are derived, never the raw word |
| [canvasHidden.test.ts](../../tests/canvasHidden.test.ts) | the hidden canvas tab: no `display:none`, the `.view-host` order, every property of `.canvas-view.is-hidden` (`content-visibility` included), the strip's placeholder box, `rootShown`'s options |

##### The renderer and the canvas's operations

| File | Proves |
| --- | --- |
| [flowCanvas.props.test.ts](../../tests/flowCanvas.props.test.ts) | React Flow gets stable props only (module constants, module handlers, one memoised tool-props object; `RF_STATIC` frozen); a card never takes focus; the dashed box only around more than one card; culling on, nothing re-measured or remapped; the viewport's `will-change` only under `is-moving` |
| [canvasMenus.test.ts](../../tests/canvasMenus.test.ts) | every right-click menu's rows, danger flags, submenus and the command each row dispatches, snapshotted |
| [movingHint.test.ts](../../tests/movingHint.test.ts) | the moving hint: one compositor layer only while the viewport moves, released 150 ms after, only on a GPU, never on a window over 10 Mpx, remade once a zoom-out drifts past the tile budget |
| [cardAt.test.ts](../../tests/cardAt.test.ts) | the store hit test that answers "which card is under this point" from the declared boxes (a culled card has no element) |
| [gestures.test.ts](../../tests/gestures.test.ts) | the pure wheel rules, zoom about a point, the clock-timed smoother; Z and Shift+digits; the arrows nudge through the canvas surface's row; the source pins for one wheel owner and the zoom guard |
| [canvasInput.test.ts](../../tests/canvasInput.test.ts) | the wheel classifier and device detector |
| [copyScopes.test.ts](../../tests/copyScopes.test.ts) | copy scopes walk ref / link / result edges backwards, never note edges; the clipboard round trip shares media keys |
| [batchOps.test.ts](../../tests/batchOps.test.ts) | batch planning targets generators only; note edges; frame-dock assignment; the clipboard workflow closure |
| [spawnGens.test.ts](../../tests/spawnGens.test.ts) | spawned generators carry the same data and edges the dock's add writes |
| [autoLayout.test.ts](../../tests/autoLayout.test.ts) | `columnLayout`, `stackLayout`, `batchColumnX`, `keepPileColumn` |
| [gridPlace.test.ts](../../tests/gridPlace.test.ts) | `gridPositions` never overlap |

##### The node standard: every card from its manifest

| File | Proves |
| --- | --- |
| [nodeStandard.characterization.test.ts](../../tests/nodeStandard.characterization.test.ts) | what the cards must KEEP: every bundled type's ports (a literal table), `displayName` for 26 cards, the handle ids stored edges use (a fixture canvas built through the real producers) and what a load does to them, `connectionVerdict` for every source × target × handle (a 1372-line snapshot plus 25 literal cells) |
| [nodeStandard.manifest.test.ts](../../tests/nodeStandard.manifest.test.ts) | every bundled type declares `ui.size`, `ui.header` and `ui.status` and its bodies, icon and chips resolve; the React Flow table routes to the shell exactly when `rendersOnShell` |
| [nodeStandard.grep.test.ts](../../tests/nodeStandard.grep.test.ts) | the card code's grep ratchet with NO exemptions: no `<Handle>` outside `Ports.tsx`, no whole-graph read, no `<video>` / `<img>` / poster hook outside the media layer, no re-measure, no `pointerdown` listener; the checked set is derived from the manifests |
| [nodeStandard.still.test.ts](../../tests/nodeStandard.still.test.ts) | still bodies are pure: no store import, no hook but `useMemo`, no input or player; a still lives in a still-only file |
| [nodeStandard.budget.test.ts](../../tests/nodeStandard.budget.test.ts) | a still card is at most 16 elements; the shell's markup rules (inline ports, ghost ports only while used, the ring is CSS); a tile mounting zoomed out is a bare tile with port anchors |
| [nodeStandard.sizes.test.ts](../../tests/nodeStandard.sizes.test.ts) | `createNode` is the ONE writer of a declared node's geometry on every store path; only `createNode.ts` writes `measured` / `handles` |
| [nodeStandard.sizes.text.test.ts](../../tests/nodeStandard.sizes.text.test.ts) | the text label: the `auto` size that follows the text both ways (40–720 wide, 33–2000 high), no ports on every path that makes or brings one back, the one measured box (a background patch, never mid-gesture), one undo step per typing pause |
| [nodeStandard.sizes.media.test.ts](../../tests/nodeStandard.sizes.media.test.ts) | the media card and the result cards: their declared sizes, and every creator ends with the derived box |
| [nodeStandard.sizes.gen.test.ts](../../tests/nodeStandard.sizes.gen.test.ts) | the generators: one fixed 440x212 card, the bodies, every creator derives the box, a mode toggle moves no anchor, the "2 running" chip from a plugin fact |
| [nodeStandard.sizes.py.test.ts](../../tests/nodeStandard.sizes.py.test.ts) | the python cards: their boxes (the Captions card's fixed 300 × 200), the tiers, the Transcribe card's rows and its Run / Cancel from the run registry |
| [nodeStandard.sizes.seq.test.ts](../../tests/nodeStandard.sizes.seq.test.ts) | the sequence card: its 280 x 360 box, the summary as a plugin fact, the tiers |
| [nodeGeometry.test.ts](../../tests/nodeGeometry.test.ts) | the pure geometry: the equal-area size rule, buckets, fixed / auto / switch sizes, `bodyRect`, `portLayout` |
| [nodeGeometry.load.test.ts](../../tests/nodeGeometry.load.test.ts) | `loadDoc` derives the declared geometry in one write at rev 0; `serialize` saves none; `normalizeNodes` is idempotent; React Flow does not re-measure a card whose `measured` mirrors its box |
| [nodeLive.test.ts](../../tests/nodeLive.test.ts) | the live tier (dragged, popover, edited, selected ≤ 8, hovered with intent; a 300 ms linger) and the level of detail written as ONE class from the settled zoom |
| [sequenceDeck.test.ts](../../tests/sequenceDeck.test.ts) | the sequence card's deck never cuts a poster, and the summary the facts provider hands the card |

##### Node status

| File | Proves |
| --- | --- |
| [nodeStatus.characterization.test.ts](../../tests/nodeStatus.characterization.test.ts) | the status grep gate, STRICT: no status word written into node data, no comparison with the old ready word, the old vocabulary (rule c2) only in `migrations.ts`, outcomes written only by the one terminal writer, `StatusPill` imported only by its four surfaces, every infinite CSS animation on an allowlisted off-canvas selector; its few entries are not node data, each with a reason, and a stale entry fails |
| [nodeStatus.lifecycle.test.ts](../../tests/nodeStatus.lifecycle.test.ts) | a fake worker drives the Transcribe card through queued → started → progress → result with undo, a reload and a canvas switch; at every checkpoint, for every node, `live === (activeForNode !== undefined)` and no retired key is in data |
| [nodeStatus.presentation.test.ts](../../tests/nodeStatus.presentation.test.ts) | the one presentation is exhaustive over every status + unknown; `runStatusPresentation` (Processes) agrees with the node table; a run always wins over the outcome |
| [staleTicker.test.ts](../../tests/staleTicker.test.ts) | the stale ticker holds no timer while the registry is empty and stops when the last run finishes |

##### Keys, dialogs and the palette

| File | Proves |
| --- | --- |
| [keyRouter.gate.test.ts](../../tests/keyRouter.gate.test.ts) | ONE key listener file with no allowlist; `stopImmediatePropagation` only in the router; the router installed at module load; every modal pushes a table; the surface roots; the cursor tools in the zoom pill that nothing hides |
| [keyRouter.test.ts](../../tests/keyRouter.test.ts) | every routing rule on the REAL tables (the core surfaces, the Studio strip, the Library, the modals): Space by the pointer, one owner (Backspace and Escape never reach two surfaces), text fields and widgets, modals pre-empt, holds and keyups, `/` from every surface, Delete from the Navigator / Inspector once and from the Terminal never |
| [surfaces.registry.test.ts](../../tests/surfaces.registry.test.ts) | the pure surface registry (chains, histories, defaults, the tokened modal stack) and the roster: every binding declares its repeat and one of run / hold, ids are namespaced, no two default combos clash inside one surface, the one pointer-routed key is plain Space — for the core, the plugin and the modal tables |
| [shortcutGroups.test.ts](../../tests/shortcutGroups.test.ts) | the cheatsheet and Settings are grouped by surface from the registered tables; the strip and the timeline show once; a clash inside one surface is reported, the same key on two surfaces is not; the Navigator's search handle |
| [keymap.test.ts](../../tests/keymap.test.ts) | the fixed table's matching, `isEditableTarget`, the fixed table and the core surfaces as one source, undo passing its owner, `KEY_ACTIONS` canvas ids are command names |
| [undoProviders.test.ts](../../tests/undoProviders.test.ts) | `history.undo` / `redo` follow the active surface (an absent named provider answers null), else the view's; a recipe's `{}` still validates; `ctx.keys.register` lands namespaced keys that leave with the plugin |
| [menuHint.test.ts](../../tests/menuHint.test.ts) | `splitHint` |
| [dialogs.test.ts](../../tests/dialogs.test.ts) | the dialog stack; `prompt` / `confirm` resolution rules; each dialog is a key-router modal |
| [fuzzy.test.ts](../../tests/fuzzy.test.ts) | the palette's fuzzy match |

##### The Terminal, the HUD, Settings and the Docs Hub

| File | Proves |
| --- | --- |
| [terminalLog.test.ts](../../tests/terminalLog.test.ts) | the two-lane ring keeps the oldest-non-error eviction without scanning; the counters equal a recount after 10,000 seeded pushes; one entries array per version; 500 pushes = 1 notification |
| [termWindow.test.ts](../../tests/termWindow.test.ts) | the drawer's arithmetic: counted lines, the layout, the window, spacers and rows always add up to the total |
| [terminal.panel.test.ts](../../tests/terminal.panel.test.ts) | the drawer maps only the window's rows as memoised `TermLine`s, never reads `scrollHeight`; the shell bar and Processes read counters; the store keeps UI state only |
| [terminalEvents.test.ts](../../tests/terminalEvents.test.ts) | entries carry `ts` and context ids; `terminal.entry` carries ids only; soft codes warn |
| [logBridge.test.ts](../../tests/logBridge.test.ts) | the log bridge narrates hub events and commands, never loops, evicts non-errors first; filters and `terminal.read` are commands |
| [pluginTerminal.test.ts](../../tests/pluginTerminal.test.ts) | the Terminal service is always on; the plugin contributes the drawer and its eight commands; channels |
| [debugPerf.test.ts](../../tests/debugPerf.test.ts) | `PerfSampler` folds frames, heartbeat and spans; the declared `COUNTERS` in a pinned order; per-second values reset, totals never; `window.__bcvPerf` is frozen; a canvas packs to JSON and back |
| [pluginSettings.test.ts](../../tests/pluginSettings.test.ts) | the Settings plugin: sections from the service, factory reset behind a word that leaves secrets alone |
| [docsIndex.test.ts](../../tests/docsIndex.test.ts) | frontmatter, heading slugs, scored search, in-hub links; every handbook page has a name and a description |
| [docsHubPlugin.test.ts](../../tests/docsHubPlugin.test.ts) | the Docs Hub plugin: tab, commands, a disabled plugin's docs excluded, the renderer never uses innerHTML |

##### The Navigator and the Inspector

| File | Proves |
| --- | --- |
| [nav.commands.test.ts](../../tests/nav.commands.test.ts) | `nav.search`, `nav.select` (never a snapshot), `nav.focusNode` |
| [navigator.panel.test.ts](../../tests/navigator.panel.test.ts) | the windower, highlighting, the panel's source contract (every gesture a command, `/` is a key binding on the mounted field) |
| [navigator.selector.test.ts](../../tests/navigator.selector.test.ts) | the derived Navigator model and its 2 ms budget; the static status dot |
| [inspector.commands.test.ts](../../tests/inspector.commands.test.ts) | the Inspector's commands; one drag = one snapshot: fifty live steps make no undo entry, the commit makes one (I19) |
| [inspector.fullscreen.test.ts](../../tests/inspector.fullscreen.test.ts) | the sibling ring the arrows walk (displayable = usable media); the rebindable toggle key |
| [inspector.schema.test.ts](../../tests/inspector.schema.test.ts) | trim / speed schemas, `displayName()`, the Inspector clock's seek request |
| [inspector.slider.test.ts](../../tests/inspector.slider.test.ts) | the slider maths; a slider / checkbox / button is not "typing" |
| [format.test.ts](../../tests/format.test.ts) | `formatDuration`, `kindFromName` |

##### Media

| File | Proves |
| --- | --- |
| [mediaPlane.test.ts](../../tests/mediaPlane.test.ts) | I11: the database registry, the URL cache, the probe cache, video slots, the pool, completeness, boot; the rule lists of `<video>` sites and decoders |
| [media.scheduler.test.ts](../../tests/media.scheduler.test.ts) | the media scheduler: priorities, lane limits, one job per key, cancellation, busy holds, idle-only background work, ONE flush per frame, no frame requested while idle |
| [media.wiring.test.ts](../../tests/media.wiring.test.ts) | the app's one scheduler: the busy signal, the timer fallbacks, the perf hooks, `media q` reading 0/0 while idle |
| [media.tiers.test.ts](../../tests/media.tiers.test.ts) | the picture tier table (colour / 480 thumb / 1280 poster) from the drawn size, the settled zoom and the pixel scale, with the LOD's hysteresis |
| [media.pictureKeys.test.ts](../../tests/media.pictureKeys.test.ts) | which blob key holds a card's picture; the thumbnail and waveform keys |
| [media.pictures.test.ts](../../tests/media.pictures.test.ts) | `storePicture` writes, primes, indexes and invalidates; one `listKeys` per session; the `makeThumb` / `picture` jobs; the encoder's worker pool and fallback; the idle back-fill |
| [pictureWriters.characterization.test.ts](../../tests/pictureWriters.characterization.test.ts) | a card picture is written only through `storePicture`; every whitelist row gives its reason and a row whose file stops needing it fails |
| [media.swap.test.ts](../../tests/media.swap.test.ts) | decode before swap: the shown picture changes only after the new one decoded |
| [media.cardMediaOf.test.ts](../../tests/media.cardMediaOf.test.ts) | `cardMediaOf`: the one description of what a card shows, for every bundled type, from data and manifest |
| [media.cardComponents.test.ts](../../tests/media.cardComponents.test.ts) | the card media components: no empty frame, the settled view, visibility and priority, the hover intent singleton, the markup |
| [cardMedia.characterization.test.ts](../../tests/cardMedia.characterization.test.ts) | what the media and result cards show through the shell, and the surfaces off the canvas drawing through the same layer |
| [media.hoverIntent.test.ts](../../tests/media.hoverIntent.test.ts) | a card is hovered only after 150 ms of dwell begun by a real move after the last wheel; a gesture ends it |
| [media.playClock.test.ts](../../tests/media.playClock.test.ts) | the playback clock: the newest driver wins, subscribers fire only on a bucket change, a seek request never moves the playhead by itself, `mapClock` |
| [media.loops.test.ts](../../tests/media.loops.test.ts) | `attachPlaybackLoop` (no frame while paused, the trim wrap) and `createDrawLoop` (one frame per invalidation) |
| [media.idle.test.ts](../../tests/media.idle.test.ts) | idle means idle: 10 s of fake time with everything armed request zero frames and zero scheduler flushes |
| [playback.characterization.test.ts](../../tests/playback.characterization.test.ts) | a playhead is a clock: the Inspector and the transport write no store per frame, the strip syncs by events, `livePlayhead()`, the end-of-media wrap, a hidden document pauses |
| [media.peaks.test.ts](../../tests/media.peaks.test.ts) | the `peaks` job's order (record → worker → bytes → allowed decode → deferred); the record format; the in-page decode is private to the job and no canvas card asks for it |
| [media.repair.test.ts](../../tests/media.repair.test.ts) | the poster repair reads keys only (zero poster reads on a healthy open), one job per poster key per session |
| [fp2.posters.test.ts](../../tests/fp2.posters.test.ts) | the poster size rule; the source pins behind the Library's retry-not-spinner |
| [fp3.quickwins.test.ts](../../tests/fp3.quickwins.test.ts) | a poster is proven ahead of storage; every card picture goes through `CardPicture`; `view.focusWorkflow` and `inspector.toggle` are commands; the card radius pins |
| [grade.bake.test.ts](../../tests/grade.bake.test.ts) | the colour maths: identity, monotonic exposure, the LUT layout |
| [grade.commands.test.ts](../../tests/grade.commands.test.ts) | the `adjust.*` commands; one snapshot per real change; I19 for a grade slider |
| [grade.renderer.smoke.test.ts](../../tests/grade.renderer.smoke.test.ts) | the renderer's DOM-free parts and the one-context stat |
| [grade.schema.test.ts](../../tests/grade.schema.test.ts) | `AdjustSchema` is the single source of ranges and defaults |
| [grade.tabs.test.ts](../../tests/grade.tabs.test.ts) | the tabs iterate the schema; every commit a command; every input the live override |
| [grade.thumbs.test.ts](../../tests/grade.thumbs.test.ts) | graded thumbnails are an in-memory LRU that never touches storage (I16) |
| [audioMedia.test.ts](../../tests/audioMedia.test.ts) | sound as media: readiness is a fact (`isMediaReady`), the pool, `mediaTypeOf`, the Library, the audio track, linked compounds |

##### Generation

| File | Proves |
| --- | --- |
| [genFeature.test.ts](../../tests/genFeature.test.ts) | the generation graph end to end with stub blobs; generation settles through the one writer |
| [genFeature.characterization.test.ts](../../tests/genFeature.characterization.test.ts) | the frozen bus-contract net: batches, piles, curation, refs, cancel — only its seam import may change |
| [genProvider.test.ts](../../tests/genProvider.test.ts) | the provider contract, the `models.json` validator, the kit-owned poll loop |
| [flowEngine.test.ts](../../tests/flowEngine.test.ts) | the job queue, lifecycle phases, the mocked FlowPilot wire, the test-mode override, the failure path |
| [flowBatch.test.ts](../../tests/flowBatch.test.ts) | one Run click = one provider job; refs on the wire; the provider ref on cards; the media doors |
| [flowSettings.test.ts](../../tests/flowSettings.test.ts) | provider settings under the plugin's namespace; the confirm words; a legacy `testMode=false` is never carried |
| [videoGen.test.ts](../../tests/videoGen.test.ts) | video generation graph logic and its connection rules |
| [videoModelDefault.test.ts](../../tests/videoModelDefault.test.ts) | one default video model, declared by the provider |
| [providerIsolation.test.ts](../../tests/providerIsolation.test.ts) | nothing provider-specific outside the provider plugin, case-insensitive, whitelist rows need a reason (I15) |

##### The Library, the Studio, Documents, Prompts and local models

| File | Proves |
| --- | --- |
| [library.test.ts](../../tests/library.test.ts) | content-addressed ids, dedupe, missing tracking, manifests, filtering |
| [library.characterization.test.ts](../../tests/library.characterization.test.ts) | the plugin's surfaces answer exactly as the pure brain does |
| [library.plugin.test.ts](../../tests/library.plugin.test.ts) | activation through the real host; disabling empties the seam; nothing in `src/` outside the plugin imports it; sending a card reads readiness as a fact |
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
| [sequenceNode.test.ts](../../tests/sequenceNode.test.ts) | the sequence card's `seq.*` commands through the host; a sequence card is not displayable media |
| [pythonModels.test.ts](../../tests/pythonModels.test.ts) | the python-models plugin: data and node types, the automatic Audio card, SRT helpers, the worker script's kinds and light lane, honest refusals off the desktop |
| [docs.test.ts](../../tests/docs.test.ts) | the Documents parser and structure helpers |
| [docs.commands.test.ts](../../tests/docs.commands.test.ts) | an agent writes a script through `docs.*` alone; UI-only commands are not agent-visible |
| [prompts.test.ts](../../tests/prompts.test.ts) | prompt version naming |
| [pluginPrompts.test.ts](../../tests/pluginPrompts.test.ts) | the Prompts plugin: commands, the picker, disable removes the tab |

##### Experiments

| File | Proves |
| --- | --- |
| [experiments/e1-checks.test.ts](../../tests/experiments/e1-checks.test.ts) | Experiment E1 (do the checks find the faults?). Skipped unless `BCV_E1=1`. Copies real clips of the EL WK 41 kit (read only) to a temp folder, plants faults with the worker's `seedFault` kind (black, freeze, cut, black from the first frame), runs the four checks' own `run()` over the Python worker's real measurements and counts, per check and fault kind, caught / missed / cannot tell / false alarms. Writes JSON results to `BCV_E1_OUT` (defaulting to a temporary file, outside version control). It is a measurement, not a gate: it asserts only that it produced its rows. |

The faults the worker cannot plant in a file are planted on the other side of the comparison and the result file says how: `wrongStart` (a clip judged against another slot's approved frame), `speech` (a talking line clip judged as a silent b-roll), and `dropped` / `added` / `wrongLine` (a line take judged against a script that differs from what it says). A check's rows for faults it does not promise to find carry `covered: false`. A FAIL on a clean copy is listed in `unexplainedCleanFails` ("unexplained clean FAIL (not yet looked at)"): the experiment does not know whether the check or the clip is wrong.

##### The perf gate

| File | Proves |
| --- | --- |
| [perfGate.test.ts](../../tests/perfGate.test.ts) | the judge is strict (a missing number fails, "nothing checked" fails, an exception passes only its own miss within its limit and `requires`); every rule of `thresholds.json` reads a number `baseline-v2` recorded and `R` fails on it; `out/release.json` holds the four modes, profile `A` passes it only by its two declared exceptions, and no exception loosens a GPU mode's frame-rate rule |

**The rule-enforcing tests, collected.** These read source as text (or pin a structure) and are the reason a rule holds without a reviewer: `kernelImports` (the kernel folder rule), `commandGate` (I12), `providerIsolation` (I15), `library.plugin` (the Library seam), `mediaPlane` (the named lists of `<video>` sites and decoders, I17), `tabsRegistry` (no tab-id literal, C20), `dock.characterization` (no node entry or tool in the dock), `navigator.panel` and `grade.tabs` (I18 / I19 source contracts), `commandCatalog` / `eventsCatalog` / `docsIndex` (I14 docs currency), `fp3.quickwins` / `fp3.libraryPanel` / `fp2.posters` (CSS and source pins), `gestures` (the wheel owner and the zoom guard), `workerRustShapes` and `workerHash` (the two-language wire and hash gates: the same digests are pinned in the Rust worker's `#[test]`s, so changing one side alone goes red), and the canvas's own: `canvasSelectors.gate` (no whole-graph selector, no allowlist), `flowCanvas.props` (stable React Flow props), the node-standard family `nodeStandard.grep` / `.still` / `.budget` / `.manifest` / `.sizes` (no exemption), `nodeStatus.characterization` (strict), `keyRouter.gate` (one listener file, no allowlist), `terminal.panel` (a windowed drawer), `canvasHidden` (never `display:none`), `canvasLane` (the call-site list), `pictureWriters.characterization`, `media.peaks`, `cardMedia.characterization`, `playback.characterization` and `perfGate`. The oracles (`canvasIndex.oracle` + `canvasIndex`) hold the graph index to the retired selectors.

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
scripts/perf/     = the canvas gate (below): run by hand — it needs a real browser
```

`npm run check` runs ahead of every commit; `npm run build` ends a session; a Rust-touching change runs `verify.sh` by hand (the hook stays JS-only so a commit never waits on cargo); a change that touches the canvas, its cards, its keys or its media runs the smoke, and a change that can move frame times runs the bench with `--assert`.

### The canvas gate: `scripts/perf/`

```text
scripts/perf/
├── harness.mjs        shared: its OWN Vite server per port (own dependency cache), a throwaway Edge
│                      profile, real CDP mouse / keyboard input, the media files, the seed; refuses a busy port
├── smoke.mjs          port 5198 · the click-level smoke · 114 checks, all required · out/smoke.json
├── canvas-bench.mjs   port 5199 · the bench · out/<tag>.json · --assert <profile> / --check <file>
├── zoom-glitch.mjs    port 5197 · the GPU-memory probe for long zoom gestures
├── grade-fps.mjs      port 5199 · the grading frame-rate bench (NFR-PERF-06) · out/grade-fps-<date>[-n].json
├── shift-probe.mjs    port 5196 · the Shift-click probe (a hand's 2 px keeps the selection)
├── assert.mjs         the judge, pure (a run + a profile → verdicts); assert.d.mts types it for vitest
├── thresholds.json    the profiles: rules, includes, accepted exceptions
├── page-bench.js      injected into every page: the frame sampler, long tasks, open / paint / hover probes
├── seed-page.js       seeds through the app's own modules on the dev server (seed v2: every node type)
└── out/               baseline-v2.json (the reference), release.json (the acceptance run), baseline.json,
                       repro-seed1.json; every other result stays untracked; the default tag is `last`
```

Nothing here touches real data or the developer's own dev server: every script serves the app itself on its own port (never 5173), with its own cache, in a throwaway browser profile it deletes afterwards, and it stops every process it started. Edge is the browser by default because the desktop app on Windows runs in WebView2, which is Edge. Input is real browser input over the DevTools protocol (`Input.dispatchMouseEvent` / `dispatchKeyEvent`), so a check measures what a person's touchpad and keyboard would do. The bench reads only the DOM React Flow renders, the `data-node-count` attribute on React Flow's root (with culling, the DOM holds only the cards in view) and the app's read-only counters (`window.__bcvPerf`, chapter [15](15-settings-terminal-processes-docs-hub-and-the-debug-hud.md)) — never an app module — so the same scenarios run on the dev server and on a production build.

**The smoke** ([smoke.mjs](../../scripts/perf/smoke.mjs), about two and a half minutes) seeds a small canvas holding every node type (N = 32), then clicks, drags, box-selects, connects, deletes, hovers, pans with Space (with and without the strip open), plays a video in the Inspector, Shift-clicks, right-clicks, places a text label with a double-click on the empty pane (`text:dblclick-places` — a fresh card in the Virgil face with the focus; `text:no-ports` — it has no handle; `text:empty-deletes` — left empty, it is gone), drops cards on the strip and on a sequence card, goes Canvas → Studio → Canvas, runs a placeholder generation and cancels a batch, and pans to check the moving layer. Each check prints PASS or FAIL; its groups are `waves`, `select`, `ring`, `box`, `drag`, `connect`, `delete`, `hover`, `hover-plays`, `space`, `tools` (`tools:visible-with-strip` expects the pill's FOUR cursor tools), `keys`, `box-fit`, `ports`, `playback`, `shift`, `menu` (`menu:pane` expects the one row "Add text"), `text`, `status`, `drop`, `save`, `tabs`, `gen` and `moving` — 114 results in the last full run, all passing (the [README](../../scripts/perf/README.md) lists what each one checks). `EXPECTED_FAIL` holds the checks known to fail with their reasons; it is empty, so every check is required. The list is a ratchet: a listed check that passes fails the run (`UNEXPECTED-PASS`) until its row is deleted, and a row that matches no check fails it too (`STALE`), so a renamed subject cannot drop out silently.

**The bench** ([canvas-bench.mjs](../../scripts/perf/canvas-bench.mjs)) fills canvases with 100 and 400 realistic cards of every type (seed v2: generated batches and piles, imported assets, notes and references on every generator, a sequence card, the python cards, an audio asset, a placeholder, every card with its own 1280 poster and 480 thumbnail), puts the view back to the same place before every scenario, and moves around the way a person does with a touchpad: fresh and repeated pans, a pan after idle and after the window was hidden, zooms and LOD sweeps, cold and warm opens, hovers, a pan while the Inspector plays, a drag with undo, a tab return, zoomed-out pans on a wide grid, and the thumbnail back-fill. It records frames per second, p95 / max frame times, long tasks, the lag after the last input, and every declared app counter as a delta and a per-second rate. A run has a mode: `prod-headless-dpr1`, `prod-headless-dpr2`, `prod-headless-dpr2-nogpu` (software raster: a GPU-blocklisted WebView2) and `dev-headless-dpr1`. Gates are judged on the release build (`--prod`) on an otherwise idle machine. `--only` runs some scenarios as an iteration aid; a gate judges a full run.

**The judge** ([assert.mjs](../../scripts/perf/assert.mjs)) is pure: a run plus a profile gives verdicts. A rule names a metric of some scenarios, modes and sizes, against an absolute `min` / `max`, or a factor of a stored file (`ratioOf: "baseline-v2"`, same mode), of another scenario of the same run (`ratioOfScenario`), or of another metric of the same row (`ratioOfMetric`). A profile may `include` others. A scenario or metric the run lacks FAILS, and a profile that checks nothing fails too — a gate that cannot read its number must never pass. `out/baseline-v2.json` is the reference ratio rules compare against: a frozen recording of an earlier build (commit `ecce17e`), measured on seed v2 in the four modes at N = 100 and 400.

**Accepted exceptions.** A profile may carry `exceptions`: an accepted miss of ONE rule, named, reasoned (a `why` of at least 20 characters) and scoped to the exact modes, sizes and scenarios that miss, with its own accepted limit and optional `requires` (other metrics of the same row that must still hold, so the rest of that number cannot drift). A result that misses the rule but meets its exception passes, printed `acc` with the exception's id; beyond the exception it still fails. The rule itself is unchanged everywhere else, so the profile without the exception (`R`) still names the miss. The judge refuses an exception that names a rule or scenario its profile does not judge, has no limit or no reason.

**Release acceptance.** Profile `A` is the renderer profile `R` (pans ≥ 150 fps at N = 400 and ≥ 155 at N = 100 with p95 ≤ 7 ms, lag ≤ 20 ms and no long task; zooms and sweeps ≥ 145 fps with no frame over 25 ms; zoomed-out pans ≥ 145 fps; fit-all ≥ 135 fps; cold open ≤ 350 ms, warm ≤ 150 ms; no blank hover frame; drag p95 ≤ 8 ms; a live generator or a playing Inspector ≥ 145 fps; software raster at DPR 2 ≥ 55 fps; dev fit-all ≥ 95 fps) plus the one-write-open rows (warm open ≤ 100 ms and cold ≤ 300 ms at N = 400, no poster read and no save after a warm open), the Inspector-clock rows (at most 2 store writes a second while the Inspector plays; that pan within 5 % of a fresh pan) and the hidden-tab rows (a tab return re-measures no card; the first pan after it ≥ 150 fps). It is judged on `out/release.json`, one file holding the four modes at N = 100 and 400:

```text
node scripts/perf/canvas-bench.mjs --check scripts/perf/out/release.json --assert A
  prod-headless-dpr1        86 pass (1 by an accepted exception)
  prod-headless-dpr2        78 pass
  prod-headless-dpr2-nogpu  22 pass (2 by an accepted exception)
  dev-headless-dpr1          2 pass
  ASSERT A: PASS            188 checks, 3 of them by the two exceptions below
```

Measured on that run against `baseline-v2` at 400 cards, release build, DPR 1: a fresh pan 22.5 → 165 fps (lag 3.1 s → 1 ms); a pan after a zoom 9.5 → 165 fps; a zoom 13.3 → 164.5 fps; the full-pane zoomed-out pan 6.7 → 153 fps; a cold open 7.25 s → 130 ms; a warm open 913 → 60 ms; a drag's p95 248 → 6.4 ms.

| Exception | Scope | Accepted | Rule |
| --- | --- | --- | --- |
| `software-raster-full-pane-pan` | `prod-headless-dpr2-nogpu`, N = 100 and 400, `g_pan_z035_full`, fps | ≥ 25 (measured 26.3 / 28.3) | `software-raster`: ≥ 55 |
| `first-ever-cold-open` | `prod-headless-dpr1`, N = 100, `e_open_cold`, `paintedMs` | ≤ 450 and `mountedMs` ≤ 100 (measured 408; re-samples 260 / 304 / 408) | `open-cold`: ≤ 350 |

Their reasons are rows of the Decisions table below.

**The GPU-memory probe** ([zoom-glitch.mjs](../../scripts/perf/zoom-glitch.mjs), about three minutes) opens the 400-card canvas with the panels open, zooms deep in, then runs continuous Ctrl+wheel sweeps (deep → far → deep, no pause, so the moving layer stays on) while it screencasts every frame and measures how much of the Inspector and the top bar is black, samples per frame how far the zoom drifted from the zoom the layer was made at, and counts Chromium's tile-manager out-of-memory signals (`had_enough_memory_to_schedule_tiles_needed_now: false`) in a trace. Those signals are what make the app's chrome flash black during a long zoom; **they must stay at 0**. `--dpr 2` is a 4K screen's pixel count; `--dpr 2.5` / `--dpr 3` check that denser windows keep the moving layer off; `--inject-css` turns it off by hand for a baseline. The mechanism it guards — the moving layer remade once a zoom-out passes the tile budget, and never used on a window over 10 megapixels — is chapter [06](06-the-canvas.md)'s.

**The grading frame-rate bench** ([grade-fps.mjs](../../scripts/perf/grade-fps.mjs), about 40 s, port 5199 — never beside the canvas bench) answers NFR-PERF-06, "colour-grade a playing clip at the screen's frame rate". It seeds the bench project on the dev server, grades one video card through the real `adjust.set` command (warm, contrast, saturation, vignette, clarity, a red HSL push), saves, switches to the PRODUCTION build on the same origin, clicks the card so the Inspector plays it, waits 1.5 s, then reads the page for 10 s: the page's frame times (a `requestAnimationFrame` loop, the HUD's own measure), the video's presented frames (`requestVideoFrameCallback`) and the decoder's counts, and the declared counter `gradeDraws` (the grade renderer adds one each time it draws a NEW video frame; a redraw of the same frame does not count) through `window.__bcvPerf`. The JSON (`out/grade-fps-<local date>[-n].json`) holds `pageMedianFps` and `pageP5Fps` (per-second page rates), `refreshHz`, the clip's fps (the decoder's frames per media second), `videoFramesExpected` (clip fps × media seconds that really passed, loops allowed), `videoFramesPresented`, `gradedNewFrames`, `gradedPerPresented`, loops, drops, whether the `<video>` is hidden under the canvas, and a one-line `claim`. `--assert` passes only when `pageMedianFps` ≥ 0.95 × the refresh rate AND `gradedPerPresented` ≥ 0.98 AND `videoFramesPresented` ≥ 0.95 × expected (and the clip played the whole window). `--no-grade` is the ungraded baseline (its file ends `-nograde`; `gradeDraws` must read 0). On the owner's PC (165 Hz, 1920 × 1049, Edge, headed off-screen) three graded runs read: page 165 fps (5th percentile 164–164.9), 278 new graded frames for 278 presented video frames (ratio 1–1.0036), 278 of 278 expected frames, no drops, the `<video>` hidden; the baseline reads the same page rate with 0 graded draws. What it proves: the grade renderer keeps up with EVERY frame of a clip while the page holds the screen's rate. What it does not: the bench clip is a 28 fps recording, so no clip is graded at 165 frames a second (none exists); the graded rate is the clip's rate.

#### Life of a gate run

1. A change to the card shell is ready. `npm run check` is green.
2. `node scripts/perf/smoke.mjs` starts its own Vite server on 5198, seeds N = 32 through the app's modules, opens a throwaway Edge and drives the 114 checks with real input. One check fails: `box-fit:asset.video` — a badge now sticks 3 px out of the card's box. The run exits 1 and saves `out/shots/smoke-box-fit-*.png`. The badge is fixed; the smoke passes.
3. `node scripts/perf/canvas-bench.mjs --prod --tag shell-badge --assert A` builds the bundle, seeds through the dev server, serves the bundle with `vite preview` on the same origin (so the production app finds the seeded project in IndexedDB), measures every scenario at N = 100 and 400, writes `out/shell-badge.json` and judges the rules of profile `A` that apply to its mode (prod, DPR 1): every row `ok` or `acc` (the declared first-open exception), exit 0. A miss would print `FAIL` with the number and the limit, and exit 1.
4. To re-judge later without measuring, `--check scripts/perf/out/shell-badge.json --assert A`.

### Styling: `styles.css` section by section

One file, read top to bottom. Banner comments name each section; this is the order:

```text
:root — the 87 theme tokens (surfaces, text, accent, identities, states, overlays, the canvas,
        shape, type, the terminal, the HUD, the node shell's ports / ring gap / fallback colour / card greys)
base — box-sizing, html/body/#root, resets, .app-shell, .view-host and the hidden canvas tab, the boot splash
chrome — top bar + tab strip · the bottom dock pill · status bar, the status pill, toasts, empty hint
card media — the card media layer (.card-media, .card-pic, .card-live, .card-wave) · the cheatsheet backdrop ·
        React Flow overrides (.react-flow__node radius and containment; no permanent will-change on the viewport)
features — the generator card bodies · side panels · edge tags · the Library tab, search, scrollbars ·
           hearts / bucket / mute · the Prompts tab · the type scale · the Documents tab and its editors ·
           the project gate · batch / notes / selection colours · the Navigator · the frame dock ·
           gallery + fullscreen + sliders · the Inspector rows
terminal + settings — the terminal and its bottom drawer · the command palette · the Actions chip ·
           the Processes tab · settings forms, plugin cards, safety warnings
studio — the timeline · the Media pane · the strip under the canvas · popups · the sound stage (AudioView) ·
         the Inspector as one column
debug — the HUD · the canvas veil · the Terminal that reads like a terminal (the windowed body)
node shell — the ONE stylesheet of every card on the canvas (below)
```

**The node shell's section** (the last one) styles every card the shell draws (chapter [06](06-the-canvas.md)). Its own banner states its rules: the React Flow box IS the card — nothing in it sets a card's width or height (`createNode` declares them); tokens only; no infinite animation; the ring, the badges and the ports are siblings of the clipped card, so `contain` never clips them; the level of detail is the one class `.react-flow.lod-low`. What it holds:

- `.ns-card` — the card: `contain: strict`, `overflow: hidden`, the background `var(--avg, var(--card-fallback))` (the picture's average colour, else `--card-fallback`), and the hairline as its own `border` with `box-sizing: border-box`; its layers keep the box's coordinates through `.ns-card > * { margin: -1px }` and the padding-box clip hides their outer pixel.
- **One selection ring** for every card: `.react-flow__node.selected > .ns::after` — a gap of `--ring-gap` (3 px), then a 2 px `--accent` line whose radius is `--radius-card` plus the gap and the line. No outline, no per-type ring.
- The ports: `.react-flow__handle.port-in` / `.port-out`, 12 px with a 24 px hit area, coloured `var(--port-c, var(--port-default))` — `Ports.tsx` sets `--port-c` to the port's data type token (`--port-image`, `--port-video`, `--port-media`, `--port-asset` follow `--port-active`, the one BLUE in the app, while the arrows keep the orange `--media`; `--port-annotation` follows `--note`; `--port-audio`, `--port-sound`, `--port-transcript`, `--port-sequence` carry the data types' own colours), else the data type manifest's colour. A port shows when connected, on a live card or while an arrow is dragged; a ghost port an edge still uses is invisible and never pressed. A port's declared icon is `.port-ico`, drawn 24 px left of the dot OUTSIDE the card in the port's colour (dim on an empty frame slot).
- The header bar (`--card-head`; `.ns-head.no-title` pushes the chips to the right corner with `justify-content: flex-end`; `.ns-head-icon.is-large` is the generator's 22 px kind icon; `.ns-chip-tile` is a chip's optional one-letter tile, the chip kept an INLINE pill), the badges (glyphs as CSS masks, so a still card stays inside its element budget), the tags, the plate and the status pill on a card (`.status-ring`: the determinate ring of a running card with a known percent, a conic gradient on `--pct`); the kind mark `.ns-kind` (a mask on `--kind-glyph`, the pill moved right of it); the generator's body and settings bar (`.gen-body` on `--card-bg`, `.gen-bar` on `--card-bar`: `.gen-pill` is the still's pill in the live button's metrics, `.has-chev::after` the chevron, `.gen-bar-acts` the icons on a live card and `.gen-bar-still`'s background sprite the same icons on a still; `.gen-still-refs` is the still's references chip with its LOAD-BEARING overflow clip — an unclipped opaque chip refused to merge into the moving layer); the Transcribe card's status block and bar (`.py-tx-main`, its `data-sub` detail and `--pct` track; `.py-tx-bar`); the Captions card's list, its Cues | Words switch and foot (`.py-cap-*`); the text label (`@font-face "Virgil"` from `public/fonts/`, `.txt-text` 20 px on a 25 px line, `.ns.is-frameless` with no hairline and no background); the placeholder; the popover.
- `lod-low`: below the settled 0.25 zoom the header, badges, tags, body, plate, pill and ports are hidden; the picture layer is `display: none` but stays mounted; the dot grid is out of the render; `.ns-card[data-kind]::after` draws the card's kind glyph over its colour (one pseudo-element paint per tile: a background image from `--kind-bg`, never a mask or an opacity — measured 10–17 % fewer frames on the zoomed-out pans at 400 cards, a quarter with a mask); a frameless label is hidden outright.
- `ns-pop`: the one-shot click animation (scale 0.6 → 1.14 → 1 with opacity, 360–420 ms, `cubic-bezier(0.2, 0.8, 0.2, 1)`) on the generator's large kind icon and the kind mark when a card becomes selected — `animation-fill-mode: backwards`, off under `prefers-reduced-motion`.
- `is-moving`: only while the viewport moves (and on a GPU), `.react-flow__viewport` gets `will-change: transform` and a `::before` plate around the whole graph (the `--plate-*` variables), so everything moves as one compositor layer.

Rules the stylesheet keeps:

- **`--radius-card` (3 px)** is the one radius of a card: `.react-flow__node`, `.ns-card`, the ring's radius, the drag ghost, dock panes. `--radius` (6 px) is for chrome.
- **The body-class rule.** A class on `document.body` is a *state flag*: `body.has-canvas-timeline .dock { display: none }` hides the dock's node buttons while the strip under the canvas is open (the class follows the strip's `open` alone; [CanvasTimelinePanel.tsx](../../src/plugins/studio/CanvasTimelinePanel.tsx) sets it). No `has-canvas-timeline` rule may reach the zoom pill or its cursor tools. Never give the body a class a component also uses for itself: `.canvas-tl-open { height: 300px }` on the body would size the whole app to 300 px.
- **The hidden canvas tab.** `.canvas-view.is-hidden { position: absolute; inset: 0; visibility: hidden; pointer-events: none; contain: strict; content-visibility: hidden }` — never `display: none` (chapter [07](07-around-the-canvas.md)); `content-visibility` is load-bearing.
- **Performance.** `.react-flow__viewport` carries no permanent `will-change`; nothing a card repeats carries a `backdrop-filter` (the few that remain sit on panels, overlays and hover-only buttons off the canvas: the side panel, the dialog and picker backdrops, the Prompts tile actions); a status shown on or near the canvas never animates — the infinite animations sit on allowlisted off-canvas selectors (`.ico-spin` for the Processes table and the status bar chip, `.spin` for buttons and dialogs, the boot splash), which the status gate checks.
- **The type scale** is a short section (`--font-head` for titles, `--font-ui` for labels); font sizes stay literal — a theme changes colours, not layout.
- **Motion.** `.ico-btn` lifts its glyph a hair on hover; `@media (prefers-reduced-motion: reduce)` turns every icon transition and the spinner off. GSAP animates only three things: the context menu's pop, the prompt picker and the Prompts tab.
- **The terminal and the HUD** have their own tokens: `--term-bg` (black; the drawer's head, filters and body, 13 px monospace rows), `--hud-bg`, `--hud-ok`, `--hud-warn` (a value is coloured by threshold — green / amber / red via `--danger-2` — never a coloured background).

### Theme tokens and themes

```text
src/styles.css :root { --bg: #121212; … }        ← the stylesheet (87 tokens)
src/theme/themes.ts DEFAULT_TOKENS               ← the same 87, byte-identical (the gate)
                    FOREST_TOKENS                ← a PARTIAL map (45 tokens that differ)
src/kernel/registry/themes.ts                    ← registerTheme / applyTheme / activeTheme (no DOM)
src/plugins/hostWiring.ts configureThemeApplier  ← writes tokens onto :root, extra CSS into #bcv-theme-css
src/commands/defs/theme.ts theme.list / theme.set ← persisted as the kernel setting `theme`, emits theme.changed
src/theme/cssToken.ts cssToken("--edge")         ← for SVG strokes, canvas-2D fills, React props
src/theme/useThemeVersion.ts                     ← re-render on a theme change
```

**Graphite, the default.** Neutral blacks, whites and greys with no cast — surfaces climb from `--bg #121212` through `--panel #1e1e1e` to `--panel-3 #2a2a2a`; text runs from `--text-bright #f5f5f5` down to `--text-faint #5c5c5c`. **The accent is white** (`--accent #e6e6e6`, `--accent-lit #ffffff`): a selected chip, the active rail button, a focus ring, the selection ring and the playhead are white, and anything that FILLS with the accent writes its text with `--text-on-accent` (`#121212`), never `--white`. The five `--accent-*` tints are plain `rgba()` values, NOT derived from `--accent` — a theme that changes the accent must set them too (Forest does); newer washes use `color-mix(in srgb, var(--accent) N%, transparent)` and follow the accent for free. The canvas group (edges, grid dots, the waveform, the scrollbar) is true grey. Identities keep muted hues (`--video` teal, `--image` violet, `--note` yellow, `--media` orange, `--pink`); `--blue` keeps its NAME for the handle-hover rule but is a light grey (`#bdbdbd`). States stay coloured (`--danger*`, `--salmon`, `--ok`, `--warn`, `--info`) — a red is a red. **No blue in the chrome by design**; the two exceptions are the ports and a Library colour *label* (`.color-dot.blue`, a label, not a cast). The node shell adds sixteen tokens: eleven `--port-*` colours — `--port-default`, `--port-active` (`#4f8cff`, the BLUE of the media ports: `--port-image` / `video` / `media` / `asset` point at it, so a port stands out from the orange arrow it receives) and the data types' own — `--ring-gap`, `--card-fallback` (`#3a3a3a`), and the three card greys `--card-bg` (`#262626`, the generator / Transcribe / Captions bodies), `--card-head` (`#2c2c2c`, the header bar) and `--card-bar` (`#202020`, the settings bar): a card is a lighter grey than the panels.

**Forest** is the green-black palette with a dark-orange accent, kept as a PARTIAL map: only the 45 tokens whose value differs from Graphite (a test refuses a repeated default), so the tokens it leaves out fall back to Graphite's neutrals.

**The registry and the applier.** `registerTheme({ id, name, tokens, fontFaces?, css?, pluginId })` validates ids and token names; `applyTheme(id)` hands the applier the new map plus the list of keys the PREVIOUS theme set and the new one does not, so an unset token falls back to the stylesheet. A plugin contributes one with `ctx.themes.register(...)`; it leaves with the plugin, and `unregisterTheme` re-applies `default` when the removed theme was active. The working example of a third-party theme plugin — three files, zero source edits — is [examples/plugins/storm-theme](../../examples/plugins/storm-theme). Boot applies the remembered theme (`applyStoredTheme`) as soon as the settings load, while the splash still covers the shell, and again when plugin activation ends, in case the stored theme belongs to an installed plugin.

**`cssToken()`.** An SVG `stroke`, a canvas-2D `fillStyle` and some component props cannot say `var(--x)`. `cssToken(name)` reads the live value from `:root` with `getComputedStyle`, caches it, and forgets the cache on `theme.changed`; with no DOM (tests) it answers from the active theme's map, then `DEFAULT_TOKENS`. The sites: edge strokes ([FlowEdge.tsx](../../src/canvas/edges/FlowEdge.tsx)), the grid dots ([CanvasBackground.tsx](../../src/canvas/CanvasBackground.tsx) — the only part of the canvas that re-renders on a theme switch), the trim range's waveform ([RangeDual.tsx](../../src/inspector/RangeDual.tsx)), the timeline compositor's caption font ([draw.ts](../../src/plugins/studio/timeline/draw.ts)). Components that read tokens call `useThemeVersion()` so a theme change re-renders them. A port's colour needs no `cssToken`: it is a `var(--port-<type>)` the browser resolves.

**The theme gate** ([check-theme-tokens.mjs](../../scripts/check-theme-tokens.mjs)) is a script, not a Vitest test, because Vitest's Node environment hands a test an empty string for `styles.css?raw`. It fails when: (1) `:root` and `DEFAULT_TOKENS` differ in names or values; (2) a NEW literal colour appears below `:root` — a ratchet against [theme-literals.baseline.txt](../../scripts/theme-literals.baseline.txt), the pinned list of 76 one-off tints (a removed one is reported; `--update` tightens the file); (3) a raw `ui-monospace` stack comes back (use `var(--font-mono)`); (4) a fallback-less `var(--x)` names a token `:root` does not define (a typo silently voids the whole declaration). It prints `theme-token gate OK: 87 tokens, 76 one-off literals pinned`. Which one-offs stay, and why — per-state chip colours, the Library colour labels, the black-and-white glass washes, the Terminal's `var(--x, #fallback)` fallbacks — is stated in [theming.md](../handbook/theming.md): they are used once or twice each and naming them would not make a theme better.

**Fonts and the CSP.** [index.html](../../index.html) preconnects to Google Fonts and loads Inter (UI) and Poppins (titles) with `display=swap`; the static splash uses the system stack until they arrive; `--font-mono` is a local stack. One face is bundled: Virgil, Excalidraw's handwriting (`public/fonts/Virgil-Regular.woff2`, OFL-1.1, its licence note in `public/fonts/README.md`), declared by the stylesheet's `@font-face "Virgil"` with `font-display: swap` and used by the text label alone (`.txt-text`). A theme may swap installed fonts through `--font-ui` / `--font-head` / `--font-mono` and add `@font-face` rules through `fontFaces` — installed or `file://` faces only; a theme cannot fetch a web font. `app.security.csp` is `null` in `tauri.conf.json`; if a CSP is ever set, `font-src` / `style-src` must allow `fonts.googleapis.com` and `fonts.gstatic.com`. The static splash in `index.html` carries Graphite's colours written out and the same classes as [BootSplash.tsx](../../src/BootSplash.tsx); a change to `--bg`, `--panel`, `--border-2`, `--text` or `--text-dim` is a change there too. The window opens maximized with `backgroundColor: "#121212"` so the first frame is dark.

**Icons.** `@phosphor-icons/react` draws the chrome, `lucide-react` the long tail. Phosphor icons are imported PER ICON PATH — `import { KeyboardIcon } from "@phosphor-icons/react/dist/csr/Keyboard"` — never the barrel, which re-exports every icon and costs Vitest seconds of transform per importing file. Manifests, tabs and sidebar panels name an icon as a STRING; [icons.ts](../../src/sidebar/icons.ts) is the ONE name → glyph resolver, and an unknown name draws a cube, never a crash.

#### Life of a theme switch

1. Settings → Theme, the user picks Forest → `dispatch("theme.set", { id: "forest" }, { source: "ui" })`.
2. The handler calls `applyTheme("forest")`: the registry computes the keys Graphite had set that Forest does not, and the applier removes those from `:root` and sets Forest's 45 tokens; `activeId` becomes `"forest"` and the listeners bump.
3. `settingsService.set("kernel", "theme", "forest")` remembers it; `theme.changed { id }` goes out on the hub.
4. `cssToken` clears its cache; `useThemeVersion()` re-renders the edges, the grid dots and the waveform, which read the new values; every `var(--x)` in CSS — the ring, the ports, the cards' fallback colour — repaints on its own.

## Decisions

### Key routing

| Decision | Why | What we rejected |
| --- | --- | --- |
| Every key event has ONE owner, chosen by where the user is, never by who registered first (rule K in the [invariant ledger](../../.claude/skills/bcv-kernel/references/invariants.md)). | Arbitration by listener order produces real bugs: a capture listener on the strip eats the canvas's Space; Space's auto-repeat toggles play over and over; Backspace and Escape fire on the strip AND the canvas; Ctrl+Z undoes by tab, not by the panel clicked; window capture listeners kill element handlers. | A priority table in one global listener; capture listeners per surface calling `stopImmediatePropagation`. |
| ONE file listens to keys (`router.ts`); the gate test has no allowlist. | A second listener is a second owner; a rule with exceptions decays. | An allowlist that shrinks over time. |
| The router is installed at MODULE LOAD of the app shell, before React mounts. | Listeners on one target and phase run in registration order, and a child's effect runs before the shell's, so a hook-installed router could land behind a component's capture listener and lose Space. | A `useEffect` in the app shell. |
| The decision is pure (`route.ts`); the DOM half is `router.ts`; the surfaces are a pure kernel registry. | Every routing rule is a Node test over the real tables. | Routing logic inside the listener. |
| Plain keys belong to the ACTIVE surface (the last `pointerdown` / `focusin` root); chrome with no surface leaves it unchanged; a tab change resets it to the tab's default. | The DAW / CapCut panel-focus model: after a click in the strip, Delete stays with the strip even with the pointer over the canvas, until the canvas is clicked. Hover never steers a key except Space. | Routing every key by the pointer; routing by the tab alone. |
| Space is pointer-routed, and a pointer-routed key walks only the pointer surface's OWN table, never its parents. | Space over the canvas pans even when the strip was clicked last; Space over the Inspector or the Navigator (which extend the canvas for every other key) stays native, so a focused button there activates and nothing pans under a panel. | Walking the pointer surface's chain (Space over the Inspector would start the canvas's pan); a Space binding on the Inspector to shadow it. |
| The canvas's pan hold matches plain Space only. | A pointer-routed binding must not swallow chords: Shift+Space and Ctrl+Space keep their own meanings. | Any Space. |
| The pointer surface is computed lazily, one `elementFromPoint` per pointer-routed key. | The router must do no per-key or per-frame work it does not need. | Computing it for every key press. |
| The router swallows every keydown of a physical key it is holding, wherever the pointer goes. | A held Space whose pointer drifts onto the strip must not toggle play on every auto-repeat. | Relying on the route's repeat rule alone. |
| The router prevents the keyup of a key it consumed in capture. | `preventDefault` on keydown alone may not stop a focused button's Space-activated click. | Preventing keydown only. |
| A hold is released on keyup, window blur, the page hidden, or its surface / modal unregistering. | A stuck "Space held" state after an Alt+Tab or a plugin switch-off would leave the canvas in hand mode. | Releasing on keyup only. |
| The router's zoom-chord prevent (step C2) is recorded as its OWN prevent, so the bubble half still routes the key. | Ctrl+= must still reach `view.zoomIn` (or `studio.zoom`); a widget's prevent and the router's must not be confused. | A separate zoom-guard keydown listener. |
| A binding's `run` gets `{ owner, surface }`; undo passes the OWNER. | The undo row lives on `app`, but the undo belongs to the panel where the walk started. | Reading the active surface inside the run (wrong for pointer-routed walks). |
| A `run` returning `null` is "not mine right now": not consumed, the walk continues. | A Studio Escape with nothing selected, or Shift+F with no single card, must leave the key to the next surface (or the browser), never eat it. | Consuming every matched key. |
| `local` results are view state only and labelled; commands go through the bus with `source: "keyboard"`. | Video transport, focusing a field, the rename bar and closing a view panel have no agent meaning; everything else must be reachable by name. | Store writes from bindings; a command for every keystroke. |
| Every binding declares its repeat policy and exactly one of run / hold; `checkBinding` refuses otherwise. | A held toggle or delete must fire once; seeks, nudges and zooms should repeat; an undeclared policy is a bug waiting for a held key. | A default policy. |
| A modal's table pre-empts every surface, BEFORE the project gate. | An open dialog owns its keys wherever it shows: the palette on the project gate must close on Escape. | The project gate first; per-component Escape handlers. |
| `useModal` reads its bindings live from the latest render and re-pushes only when the id or `block` changes. | Dialogs, the viewer, consent and the eyedropper close over component state; a re-push per render would reorder the modal stack. | Freezing the first render's bindings; re-pushing every render. |
| The modal stack is tokened; a disposer pops ITS entry. | React StrictMode mounts twice; the stack must come out right. | Popping the top. |
| The fullscreen viewer is a BLOCKING modal. | Space and Delete under the viewer must not pan or delete cards behind it. | Letting unbound keys fall through. |
| A widget inside a modal (the prompt picker's input, the append box's textarea) carries no Escape handler of its own. | The modal owns Escape in capture, even from a field (`inEditable`); a widget's handler could never run and would be a second owner. | Keeping dead widget branches. |
| `ctx.surfaces.pushModal` tracks open modals in a per-plugin set with ONE deactivate disposer. | A modal opened a hundred times must not leave a hundred disposers in the host's list. | One tracked disposer per push. |
| Plugin surface, modal and binding ids are namespaced; `ctx.surfaces.activate` accepts only the plugin's own ids; everything leaves with the plugin. | A plugin must not steal the canvas's keys, and a switched-off plugin must take its keys and holds with it. | Global ids; manual cleanup. |
| The host registers `tab:<id>` for every plugin tab; the core keeps its own tab roots. | Every chain needs a tab root to walk to; core tabs are registered by the core, so no id clashes. | Tab roots registered by hand per plugin. |
| The Studio's two surfaces extend the TAB ROOT, never the canvas, and name the `studio` history. | A key the strip does not bind must never fall to the canvas beside it; Ctrl+Z after a strip edit undoes the strip. | Extending the canvas. |
| Ctrl+R (the strip) is the Studio plugin's own row on `tab:canvas`, a separate `CANVAS_TIMELINE_KEY`. | Core offers a plugin's key only while the plugin is active; on the Studio tab the chord means nothing. | A core row guarded by `hasCommand`. |
| The Library's and the viewer's tables are exported pure builders acting on a module handle; the tests use the real tables. | A test of a stub table proves nothing about the real one; a handle needs no store because nothing renders from it. | Bindings inline in components; stub tables in tests. |
| `/` (the Navigator's search) is a `tab:canvas` binding acting on a module handle the mounted panel sets. | It works from every surface on the canvas tab and is "mine" only while the Navigator is open. | A store field; the panel listening; opening the Navigator when closed. |
| The Terminal drawer registers its own surface `terminal.drawer`, with no keys, extending the tab root. | After a click in the log, Delete must never delete cards; the registration leaves with the plugin. | A core surface for a plugin's panel; no surface (the last canvas click would keep the keys). |
| A component that needs a held modifier reads `useHeldModifier`. | The router already tracks the modifiers and clears them on blur; a component's own key and blur listeners would be a second owner (and a leak when one is forgotten). | Per-component key listeners. |
| `isLive` uses `rootShown` with `checkVisibility({ checkVisibilityCSS, visibilityProperty })`. | The hidden canvas stays laid out with `visibility: hidden`; the default check calls such a root visible, so a surface on the hidden canvas could keep the keys. | Relying on `content-visibility` alone. |
| The Settings recorder carries `data-keys="all"` and the router leaves every key to it (step C1). | The recorder must be able to record F8, Ctrl+K and Space, which the chrome surface and the hold would otherwise take. | Special-casing the recorder in each binding. |
| React Flow keeps no key of its own (`panActivationKeyCode: null`, `deleteKeyCode: null`, `disableKeyboardA11y`); only the Shift multi-select modifier stays. | Space-pan and Delete have one owner each; React Flow's own `useKeyPress` would be a second, invisible listener. | React Flow's default keys. |
| The router keeps a ring of its last 64 decisions; it writes no Terminal line per key and counts no key in the HUD. | "Why did this key do nothing?" needs an answer (`lastDecisions()`), but a line per key would cost a Terminal render per key, and the HUD's counters are a pinned list. | Logging every key; a `keys.local` counter. |
| Core tab ids (`canvas`, `docs`) are constants inside `coreSurfaces.ts`; plugin tab ids come from their manifests. | The core's own registrations may name themselves; comparing a PLUGIN tab id as a literal is forbidden (C20). | Literal tab ids anywhere. |

### The keymap, the cheatsheet and Settings

| Decision | Why | What we rejected |
| --- | --- | --- |
| `SHORTCUTS` stays the ONE source of the core's fixed keys; each row names its surface, id, repeat and command, and `coreSurfaces` builds the bindings from it. | `keymap.ts` must stay Node-safe (`coreSurfaces` imports stores and the clipboard), and the test checks both directions: no fixed binding without a row, no row without a binding. | Deriving the table from the surfaces; a hand-written help page. |
| Every key action dispatches a command BY NAME with `source: "keyboard"`. | The palette and agents see the whole keymap; an agent can do by name what a finger does. | Bodies inside the keymap. |
| `KEY_ACTIONS` ids ARE command names where a command exists; the `editor.*` ids stay local transport keys. | One vocabulary for keys, commands and the catalog; the transport keys act on a `<video>` that is not app state. | Aliasing old ids forever. |
| Camera, tool and help keys are commands (`view.*`, `tool.set`, `help.*`). | An agent can fit, zoom and open the palette exactly as a finger can. | Direct store writes. |
| A core surface's rebindable bindings come before its fixed rows. | A user's rebind wins over a fixed key on the same surface. | Fixed rows first. |
| Overrides persist in `localStorage["bcv:keys"]` through the `useKeymap` store, with a rename map on load; a `{ action }` match resolves the override at press time. | A rebind is a per-machine preference, cheap to read at every key press, effective on the next press; a stored rebind survives a command rename. | The settings service (a database read on the key path); re-registering bindings on a rebind. |
| Plugin keys: rebindable actions through `ctx.keys.register`, tables through `ctx.surfaces`, ids under the plugin's namespace; they leave on deactivate. | 57 Studio keys cannot be a constant in the core keymap; a plugin's keys must die with it. | Editing `KEY_ACTIONS` per plugin. |
| The cheatsheet and Settings are BUILT from the registered surfaces and grouped by surface; the category field of the rows is gone. | A row is a key that works where it is listed, and plugin tables appear with no hand list. | A separate display table; categories nobody read. |
| The cheatsheet shows the active chain, the tab's default surface, every other live surface, then the tab, app and chrome; the gestures join the Canvas group. | The sheet shows the keys that work here, starting with the panel clicked last; the canvas's keys must not vanish after a strip click. | Only the active chain. |
| Settings merges surfaces with identical tables and lists unbound rebindable actions under "Other". | The 57 Studio keys would otherwise show twice; no rebindable key may become uneditable (a disabled plugin's, a viewer's). | Listing both; dropping unbound actions. |
| A clash is two bindings printing the same key inside ONE surface, or a user's rebind another binding of that surface answers; defaults are not probed. | Fixed rows match by predicate, so display equality alone misses "rebind Delete to F"; probing defaults would warn on a fresh install (Shift+F yields to fit by design). The roster test pins the defaults unique. | Display-only comparison; probing every default. |
| `Ctrl` and `Cmd` are one modifier everywhere. | One table for Windows, Linux and macOS. | Per-platform tables. |
| Shift+digit checks `e.code` as well as `e.key`. | A US layout produces `!` for Shift+1; the physical key is the intent. | Trusting `e.key` alone. |
| F8 and Ctrl+K are chrome: before every rule, even inside a text field. | A debug overlay and a command palette are chrome, not editing; a palette that works on one tab is not a palette. | Canvas-only rows behind the text-field rule. |
| A focused slider, checkbox or button is NOT "typing" (`NON_TEXT_INPUTS`); a slider keeps its own arrows. | Ctrl+Z must work right after a slider drag; the slider's arrows must step the slider. | Blurring the slider on every commit. |
| `view.focusWorkflow` defaults to Ctrl+Space on the canvas; in the viewer and the Library preview the same chord is play / pause. | The surface that owns the keys decides; the two never meet. | Changing the play / pause default. |
| The fullscreen toggle defaults to `Shift+F`; the screenshot to `Shift+S`; both act on exactly one selected card. | Plain F is "fit everything". | A contextual F. |
| In the node viewer plain ← / → step siblings and the same-key frame-steps yield. | Walking a batch is the viewer's first job; users can rebind the frame steps. | Alt+arrows for siblings. |
| The HUD is on `F8`; the Studio's ripple delete is `Shift+Delete`. | `zoomHotkeysEnabled` keeps the browser's accelerator chords, so Ctrl+Shift+D never reaches the page; F8 is no accelerator; Shift+Delete is Premiere's ripple delete. | Turning `zoomHotkeysEnabled` off (kills the touchpad pinch); another Ctrl chord. |
| `zoomHotkeysEnabled: true` plus the wheel guard and the router's zoom-chord prevent. | WebView2 swallows touchpad pinches with its pinch zoom off; with it on the pinch arrives as Ctrl+wheel and the page decides; the guard and the router stop the interface from zooming. | A Rust `with_webview` hook setting `IsPinchZoomEnabled` (new direct dependencies). |
| The interface scale is a setting (`kernel.uiScale`) applied as the WebView's own zoom. | A 4K screen at 100 % makes 11 px chrome unreadable; the WebView zoom scales everything together while the canvas keeps its own zoom. | Per-panel font settings; CSS `zoom` on the root in Tauri. |
| Escape on the canvas closes the Library panel as `local` view state, else clears the selection; the Documents tab's Escape is its own row. | Pure view state with no agent meaning; every state an agent could want is behind `sidebar.*`. | A command for closing a view panel. |
| `F2` opens the rename bar as view state; the bar's commit dispatches `canvas.renameNode`. | Typing a name is not a mutation until it is committed. | A command per keystroke. |
| `Ctrl+W` is unbound. | Browsers and OS windows own it; a close key that sometimes closes the app is a trap. | Overriding it. |
| Menu rows draw their combo as a right-edge hint (`splitHint`). | One look for every menu; a label never carries "(Ctrl+X)" twice. | Hints typed into each label. |

### Tests and gates

| Decision | Why | What we rejected |
| --- | --- | --- |
| Vitest runs in the Node environment; kernel code needs no DOM or Tauri. | Fast, deterministic, and it enforces the kernel's DOM-optional rule by construction (C22). | jsdom (slow, and it would let DOM leak into the kernel). |
| Per-file isolation is on and never disabled. | Module-level registries and stores are singletons files register into at import time. | `--no-isolate` for speed. |
| `tests/setup.ts` arms the provider plugin explicitly. | Registration lives in `activate()`, so a disabled plugin really disables; tests get the same guarantee per file. | Registering node types at module evaluation. |
| Rules are enforced by grep tests over the raw sources (comments blanked where a rule's word may appear in prose). | A rule a reviewer must remember is not a rule; a red test is. | Lint plugins per rule; code review. |
| Characterization first, then the rewrite; a deliberate change updates the pin in the same commit and says why; a bug a characterization finds is pinned "recorded, not endorsed" until its fix updates the pin. | The pin is the proof a rewrite kept the contract; editing assertions silently would erase the proof. | Fixing inside a tests-only change; retiring a net once the rewrite landed. |
| The generation net is FROZEN; only its seam import may change. | It is the proof the gen-kit split kept the bus contract byte for byte. | Updating it with the code. |
| The retired per-card selectors live on as ORACLES in a helper module (`tests/fixtures/canvasOracles.ts`), copied verbatim between markers. | The graph index's property test imports the same oracles and generator; importing one test file from another would run its tests twice. | Oracles inside a test file. |
| An oracle is proven by comparing TEXT with the old source while that source exists; afterwards a pinned digest of its answers on 200 seeded graphs (8547 rows, `cb6853ab` — the facts carry no note texts since the text label attaches to nothing) guards it. | The copied selectors are inline in React hooks that cannot run in Node; the conditional pin lets the old code be deleted without editing the test, and the digest keeps the copies from drifting. | Rendering the hooks with `react-dom/server` (the wrong snapshot); `fn.toString()` (lost after the type strip); an unconditional "the selectors exist" assertion. |
| The graph index is held to the oracles on the same 200 graphs, also after hundreds of random live edits. | The incremental paths must never drift from a full build. | Comparing against hand-made graphs only. |
| `connectionVerdict` is a 1372-line snapshot backed by 25 literal cells; models are chosen from the catalog; the reason text is not pinned. | The full grid is the rulebook; a new model must not churn it; wording may change, the verdict may not. | A literal 1372-line table; pinning the reason text. |
| The stored-edge fixture is built through the app's real producers (`canvas.connect` as a UI drag and as an agent call, `refEdge`, `resultEdge`, the automatic Audio card, `placeTranscript`, `seq.create`). | Both edge shapes exist on disk; a hand-written list could drift from what the app writes. | A hand-written edge list. |
| The selector gate has NO allowlist; React Flow's two identity bindings are a structural rule of their own. It matches `nodes` / `edges` anywhere in a `useCanvas` argument and refuses aliases, identity selectors and named selectors. | A whole-graph selector re-runs on every store write — sixty times a second during a drag, each O(N); a one-row allowlist is still an allowlist. | An allowlist with the binding as its row; a `.nodes`-only pattern (destructuring would slip through). |
| `RF_STATIC` is frozen and the test checks every function in it is an export of `flowHandlers.ts`. | A new handler cannot sneak in as an inline arrow. | A grep-only check. |
| The node-standard grep ratchet has NO exemptions: the checked set is derived from the manifests (the shell folder, every file exporting a registered body, and their imports), and the placeholder's bodies are always checked. | A hand-kept list drifts; a body no scanned file exports fails as "unlocated". | A hand-kept allowlist; exempting the placeholder (it has no manifest). |
| Still bodies live in still-only files, checked by a file-level grep (no store import, no hook but `useMemo`, no input or player). | 400 stills render at once; a file-level check is reliable. | Slicing function bodies out of mixed files by regex. |
| A still card's DOM budget (≤ 16 elements) is proven on test manifests shaped like each family and automatically on every bundled type. | A culled canvas mounts every visible card at once; the budget must hold before a family exists. | Waiting for each family's own budget. |
| `ui.size` / `ui.header` / `ui.status` being required of a bundled manifest is enforced by the manifest test, not at runtime. | The host treats every test-registered plugin as bundled; a runtime refusal would break unrelated suites. | A check in `host.nodeTypes.register`. |
| The status gate is STRICT: no legacy allowlist; its few entries are not node data at all (a run record, a settle outcome, a wire type, a schema, a derived view), each with a reason, and a stale entry fails; rule (c2) confines the old vocabulary to `migrations.ts`. | A line regex cannot tell node data from a run record, so each file is judged once with a reason; the list cannot rot. | A parser-based check; allowlisting by line number. |
| The status gate's animation rule reads the CSS from disk and asserts it finds `.spin`. | Vitest serves CSS `?raw` imports empty; an empty scan must not pass silently. | Trusting `?raw`. |
| The canvas-lane test scans the raw sources for every load / save call site and accepts a helper only when every use of it sits in a lane callback. | A canvas write outside the one promise chain can interleave with a switch; line numbers move. | An allowlist by line number. |
| A whitelist row in a grep gate carries a reason, and a row whose file stops offending fails. | An entry without a reason is a finding, not a pass; a stale entry hides the next offender. | Bare path lists. |
| The hash parity gate pins the same digests in TypeScript and Rust. | Change one side alone and a test goes red; the fixtures bracket the 128 KB boundary. | Trusting two implementations of one recipe. |
| `commandCatalog` / `eventsCatalog` / `docsIndex` fail when the handbook lags. | Docs currency is an invariant (I14); regenerate the page, never trim the list. | Deleting a command from the docs to pass. |
| The theme checks are a gate SCRIPT inside `npm run check`, not a Vitest test. | Vitest's Node environment returns an empty string for `styles.css?raw`; a gate that cannot read the file is no gate. | `@types/node` + `readFileSync` in a test; CSS processing in Vitest. |
| `npm run check` ahead of every commit (the hook), `npm run build` at a session's end, `verify.sh` by hand for Rust. | Type errors, red tests, token drift and stale skill mirrors never land; cargo stays off the commit path. | A cargo pre-commit hook (minutes per commit). |
| `sync-skills.mjs --check` is part of check; the hook writes the mirrors. | One file serves the plugin folder, the Docs Hub and Claude Code; a stale mirror is drift. | Hand-maintained skill copies. |
| A test needing the repo reads through `tests/node-fs.d.ts`. | The app build never pulls Node types. | `@types/node` (a new dependency). |

### The canvas gate

| Decision | Why | What we rejected |
| --- | --- | --- |
| The canvas's frame rate, hover and click behaviour are gated by real-browser scripts in `scripts/perf/`, run by hand. | Node cannot measure a frame, a blank hover frame or a ring on screen; "laggy" needs numbers before and after every change. | Trusting unit tests for rendering; a CI browser farm (none exists). |
| The smoke and the bench share `harness.mjs`, each with its own port (5198 / 5199, the probes 5197 / 5196) and its own Vite cache; a busy port is refused; 5173 is never touched. | They can run side by side without sharing a dependency cache, and never disturb the developer's dev server or real data. | One monolithic script with a smoke mode; sharing a port. |
| A throwaway Edge profile per run, deleted afterwards. | IndexedDB, caches and the first-open GPU state must start clean, and nothing may leak into the user's browser. | The user's own profile. |
| Real input over the DevTools protocol. | A check must feel what a touchpad and a keyboard do, through every listener and the router. | Calling app functions to simulate a gesture. |
| The bench reads only the DOM, `data-node-count` and `window.__bcvPerf`, never an app module. | The same scenarios run on the dev server and on a production bundle, where no module is reachable. | Probing through app modules. |
| Gates are judged on the release build on an otherwise idle machine. | React's development build is several times slower at far zoom; a parallel build or test run moves every number. | Judging dev runs. |
| Seed v2 holds every node type, notes and references on every generator, piles and an extras band; it is deliberately heavier than the first bench's seed. | A gate on a canvas without notes and references would miss their cost: measured on the reference build, seed v2 pans at 22.5 fps where seed 1 gives about 30. `--seed 1` still reproduces the first bench. | A light seed that flatters the numbers. |
| `baseline-v2.json` (a frozen recording of commit `ecce17e`, seed v2, the four modes, N = 100 and 400) is the one reference ratio rules read, by exact mode name. | A ratio rule needs a fixed, recorded "before"; `perfGate.test.ts` checks every rule reads a number it holds. | Comparing against the previous run. |
| The judge is pure and strict: a missing scenario or metric FAILS; a profile that checks nothing fails. | A gate that cannot read its number must never pass. | Skipping what is missing. |
| The judge and the thresholds are tested in Vitest through a `.d.mts` declaration. | The judge is plain JavaScript run by Node; types without `allowJs` keep the app's TypeScript settings untouched. | `allowJs` for one file. |
| The default output tag is `last` (git-ignored); only the references stay tracked. | A run without a tag never overwrites a committed baseline; experiments do not litter the repo. | Writing to a fixed tracked file. |
| The grading frame rate is its own bench (`grade-fps.mjs`) that grades through `adjust.set`, saves, then measures the PRODUCTION build of the same origin. | The canvas bench fills a canvas with ungraded cards; the grade renderer draws only for a graded clip in the Inspector, and a dev build's frame rate is not the app's. | Adding a scenario to the canvas bench (a 12-minute run for a 10-second question); measuring the dev server. |
| The headline is graded frames per presented video frame (the declared counter `gradeDraws`), beside the page's rAF rate (`pageMedianFps`) and the video's presented-versus-expected frames. | The page draws at the screen's rate whether or not a grade ran, so the page rate alone proves nothing about grading; the renderer's own count of new frames drawn does. The clip's own rate cannot be raised by the app, so "at the screen's rate" is reported as "every frame of the clip, with the page at the screen's rate". | Reporting the rAF rate as the grading rate; counting video frames against the refresh rate (a 28 fps clip could never pass); an ad-hoc global counter. |
| Experiment E1 is an env-gated test (`BCV_E1=1`) that writes its numbers to `BCV_E1_OUT` (untracked, defaulting to the system temp folder). | The result is a benchmark figure, not a regression gate: it needs the owner's real clips and the Python venv, and the clips are read only. | A tracked result file (it would name the owner's clips); a gate that fails when a check misses. |
| E1 plants faults with `seedFault` on temp COPIES and judges the clean copy of the same clips beside them. | A "caught" count means nothing without the false alarms of the same population, and the owner's folder is never written. | Seeding into the kit folder; counting only faulty clips. |
| The smoke's `EXPECTED_FAIL` is a ratchet: a listed check that passes fails the run (`UNEXPECTED-PASS`), a row that matches no check fails it (`STALE`). It is empty. | The change that fixes a check must make it required; a renamed check must not drop out silently. | Warn-only expected failures. |
| `select:<type>` is a row of its own, separate from `ring:<type>`. | An expected ring failure must never hide a click that stopped selecting. | One combined row. |
| The ring check compares screenshot pixels on all four sides of the card's content box (the best line from 3 px inside to 8 px outside). | It does not depend on how the ring is drawn, so it holds whether the ring is an outline or the shell's `::after`. | Reading a computed outline style. |
| The box-fit check measures the visible content box against React Flow's box, not `scrollWidth`. | Port dots sit outside the box by design; `scrollWidth` would fail every card. | `scrollWidth`. |
| The smoke seeds N = 32. | 32 is the smallest seed whose 4th batch is an image batch, so an image generator exists for the ring, connect and box-fit checks. | A special seed shape only for the smoke. |
| The Inspector playback check allows at most 2 store writes in 2 s. | One event-driven commit (a loop wrap, a seek) is legal; per-frame writing measured about 310 in 2 s. | A strict 0 that a legitimate commit would make flaky. |
| The Space-pan check clicks into the strip first, then holds Space over an empty spot of the pane, with a control run without the strip. | That is how a person works; the control proves the probe itself works. | Testing with the strip untouched. |
| The hover probes move the pointer twice, and `hover-plays` proves the clip really played. | The hover intent ignores the first real move after a gesture (the view reset is one), so a single move would pass vacuously. | Weakening the intent rule for the test. |
| `moving:one-layer` reads the DevTools layer tree, and it fails when the plate is removed (verified). | The plate relies on Chromium's layer-sparsity rule; a Chromium or React Flow upgrade must re-run it. | Trusting the CSS alone. |
| The `tabs` checks go Canvas → Studio → Canvas and sweep every other tab for paint-through. | The hidden canvas's `content-visibility` is load-bearing; only a tab without positioned panes reveals a card painting through. | Checking the Studio tab only. |
| The bench saves page pictures as JPEG and gives up a frame wait after 1 s. | A full-page PNG at DPR 2 is large enough to close the DevTools socket and hang the run; a stalled renderer must not hang a gate. | PNG; waiting forever. |
| The click-level gate items are smoke checks, not hand checks: `keys:*` (one owner with the strip clicked, Escape on the palette, a dialog over the viewer), `tools:*` (the four cursor tools visible with the strip open, H / Z / V, `/`), `tabs:*` (the hidden canvas), `text:*` (a pane double-click places a label that opens for typing, the label has no ports, an empty one deletes itself). | A hand check is skipped the day it matters; a check in the smoke runs on every change. | Leaving them to a person's smoke round. |
| The seed writes every card's thumbnail as `thumb:<posterKey>`, and `j_backfill` — last, largest N only — deletes them through raw IndexedDB and measures the back-fill. | The seed must look like a canvas whose thumbnails were already made, and the back-fill must be measured from a real loss. | A seed-only key; deleting through app modules (absent from a production build). |
| `g_pan_z035_full` closes every panel with Ctrl+Space (`view.focusWorkflow`), the user's own path, and restores the page's storage before the next load. | The most cards a full screen shows (about 130) is the scenario that matters; later scenarios must keep the default panels. | Writing internal panel keys into storage. |
| `--check` on a file with several modes judges only the modes the profile names, and fails when none is present. | One stored file can hold the four modes; a profile for one mode must not fail the others, nor pass on an empty file. | Judging every mode against every profile. |
| The bench's page helpers read the card shell's media DOM honestly (`.card-media[data-kind]`, the colour tier, the waveform as painted, the hover video counted only once `data-shown` is set). | A probe that recognised only an older DOM would measure nothing and pass. | Keeping legacy classes on shell cards for the bench. |
| An accepted exception is declared in the profile with its exact scope, its own limit, optional `requires` and its reason; only profile `A` carries any, none loosens a GPU mode's frame-rate rule, and `R` alone still names the miss. | A miss accepted on the record stays visible and bounded; it cannot grow, spread to other modes, or hide another number of the same row. | Relaxing the rule; deleting the scenario; an unrecorded "known slow". |
| The release build is accepted by ONE judged file (`out/release.json`, the four modes at N = 100 and 400) and profile `A` (`R` plus the open, Inspector-clock and hidden-tab rows). | One run, all modes, every gate together: 188 checks, 3 of them by the two exceptions. | Judging each change's own profile and calling the sum "accepted". |
| Accepted: **software raster, the full-pane zoomed-out pan** (`prod-headless-dpr2-nogpu`, `g_pan_z035_full`) at 26–28 fps against 55, accepted ≥ 25. | Software raster only — a WebView2 that falls back to software drawing; the owner's machine composites on its GPU (148–158 fps there). The dot grid alone holds that pane near 27 fps; hiding it is rejected as a visible change for 43–46 fps that still misses; the one structural lever (a composited layer) makes software compositing slower (with the layer, pans measure 24 fps instead of 57 and this pan 9 instead of 27), so the moving layer is off there. Every other software-raster scenario holds 55–60 fps. | Hiding the dot grid in software mode; the moving layer in software mode; lowering the rule for every scenario. |
| Accepted: **the first-ever cold open** (`prod-headless-dpr1`, N = 100, `e_open_cold`) at 260–408 ms against 350, accepted ≤ 450 with `mountedMs` ≤ 100. | The browser profile's first-ever canvas open is the release run's first scenario: GPU first-draw frames of 120–133 ms with no script (shader compiles on a fresh profile). The mount is steady at 80–88 ms, which `requires` keeps under 100 ms; the N = 400 cold open paints in 130 ms. A CPU profile shows about 27 ms of script for the whole open, and warming caches in the open path measures no gain. | Work-arounds in the open path for a GPU-process cost; a warm-up open before measuring (it would hide a real first open). |
| The GPU-memory probe's out-of-memory signals must stay at 0, measured with continuous sweeps at 2x, 2.5x and 3x. | Those tile-manager signals are what makes the Inspector, the tab strip and the docks flash black during a long zoom (measured: 197 in one sweep at 400 cards, 2x scale, without the tile budget; 0 at all three scales with it); a frame-rate bench cannot see them. The cost is one heavier frame (97 ms against 36 ms in the A/B) when one gesture zooms out past the budget. | Judging the glitch by fps; screenshots by eye. |

### Styling and theme

| Decision | Why | What we rejected |
| --- | --- | --- |
| Every recurring colour, radius, shadow and font is a token on `:root`; `DEFAULT_TOKENS` is its byte-identical mirror (87 tokens). | A theme repaints the whole app with zero source edits; JS and tests read the same values. | Literals everywhere; two hand-kept copies. |
| The cards' greys are three tokens, `--card-bg` / `--card-head` / `--card-bar`, lighter than the panels. | A card must read as an object on the canvas, not as a hole in it; one token per surface of the card keeps a theme in charge. | The panel tokens on cards; literals in the shell section. |
| Type sizes are NOT tokenized. | A theme changes colours, not layout; a type scale needs a layout audit first. | Tokens per size. |
| The one-off literals stay literal and are pinned by a ratchet (76 of them). | Colours used once or twice cannot honestly carry semantic names; a new literal must be justified. | Generated token names for every literal. |
| Graphite is the default: neutral greys, a white accent, `--text-on-accent` for filled controls, no blue in the chrome. | Shades of black and white, no cast; white text on a white fill would vanish. | A blue-accent theme as default. |
| The media ports are blue (`--port-active`, which `--port-image` / `video` / `media` / `asset` point at); the arrows and the rest of the media colour stay orange (`--media`). | A port is a target to drop on and must stand out from the line it receives and from the grey card; blue against orange is the one pair that reads at a glance. | Orange ports (dot and arrow blur into one); grey ports; a blue accent for the whole app. |
| Forest is a partial map of only the differing tokens. | Unset tokens fall back to the stylesheet; a repeated default is dead weight (a test refuses it). | A full copy per theme. |
| The `--accent-*` tints are plain `rgba()` tokens; new washes use `color-mix` on `--accent`. | Many rules use the tints directly; the washes written with `color-mix` follow the accent for free. | Deriving every tint at runtime. |
| `--blue` keeps its name as a light grey. | The handle-hover rule names it; renaming touches CSS and manifests for no gain. | Renaming the token. |
| A Library colour label may be blue. | It is a label the user picks, not a cast in the chrome. | Greying the labels. |
| Themes are token maps in the kernel with an injected DOM applier. | The kernel never touches `document`; tests apply themes through a fake applier. | `document.documentElement.style` inside the registry. |
| `applyTheme` clears the previous theme's keys the new one does not set. | Otherwise a partial theme would inherit stray values from the last one. | Clearing every key (a flash of the stylesheet defaults). |
| `theme.set` persists as the kernel setting `theme` and emits `theme.changed`. | The choice survives restarts; JS token readers know when to forget their cache. | A theme store outside the settings service. |
| A removed active theme restores `default`. | Uninstall restores; nothing may leave the app half-themed. | Keeping stale tokens on `:root`. |
| `cssToken()` reads `getComputedStyle`, caches, and falls back to the maps in Node; only the dot grid reads a token on the canvas itself. | SVG and canvas-2D cannot say `var()`; tests have no DOM; a theme switch re-renders the grid and nothing else of the canvas. | Passing token values as props everywhere. |
| Slider gradients are content beside the schema field, not tokens. | A temperature ramp means "blue → yellow" in every theme. | Six tokens that must never be re-themed. |
| The cards have ONE stylesheet section (the node shell), tokens only, and nothing in it sets a card's width or height. | Every card is drawn by one shell from its manifest; a size in CSS would fight the declared geometry `createNode` writes. | Per-type card stylesheets. |
| The port colours are tokens `--port-<type>`, set as `--port-c` inline by `Ports.tsx`; image / video / media / asset follow `--port-active`, annotation follows `--note`, the others carry their data types' colours; a port's icon (`.port-ico`) takes the same colour. | Ports follow the theme like everything else, and a plugin data type falls back to its manifest's colour. | Literal colours per port; a colour prop resolved in JS. |
| A media card's kind mark and the zoomed-out tile's glyph are CSS masks on `--kind-glyph` (Phosphor's fill weight, one data URI per kind), on one element and one pseudo-element. | No SVG per card: the still budget holds and the glyph recolours with the theme; the tile's glyph is one paint. | An inline SVG per card; a sprite image. |
| The `ns-pop` click animation runs ONCE per selection with `animation-fill-mode: backwards`, never `forwards`, and never loops; `prefers-reduced-motion` turns it off. | A finished transform animation kept `forwards` leaves the element on its own compositor layer and broke the viewport's one moving layer (the smoke's `moving:one-layer` went red); the no-infinite-animation rule on the canvas stands. | `forwards`; a looping pulse. |
| The model chip keeps the base chip's INLINE pill box (no `inline-flex` of its own). | A full-height flex box made Chrome keep the chip and the header after it out of the one moving layer (measured with the LayerTree protocol; `moving:one-layer` went red). | A flex chip centring its tile. |
| Virgil (OFL-1.1) is the one bundled font, declared by `@font-face` in the stylesheet; Inter and Poppins still load from Google Fonts with `display=swap`. | The handwriting is the label's look and cannot wait on a network; its licence allows bundling; the UI faces stay a swap-in. | Bundling Inter and Poppins (size); a system cursive stack alone for labels (the fallbacks remain). |
| `--ring-gap` and `--card-fallback` are tokens. | The ring's gap and the colour of a card with no picture yet are theme decisions. | Literals in the shell section. |
| The card's hairline is the `.ns-card` border (`box-sizing: border-box`, layers pulled out by `margin: -1px`), not a z-indexed `::after`. | An `::after` per card is one more out-of-order paint layer per card: it cost the 400-card pan and zoom frames about 10 %. | The `::after` border; an outline (positioned layers paint over it). |
| ONE selection ring for every card: `.react-flow__node.selected > .ns::after`, a gap then a 2 px accent line. | One look on every card; no focus or outline rule can cancel it (cards never take focus). | Outlines on `.react-flow__node`; per-type rings. |
| Under `lod-low` the picture layer is `display: none` but stays mounted, and the dot grid is out of the render. | A hidden-but-rendered picture layer cost the fit-all pan about 20 % at 400 cards; at that zoom the grid is sub-pixel haze the pan repaints every frame; a remounted `<img>` would decode again. | `visibility: hidden`; unmounting the picture. |
| The viewport gets `will-change: transform` and the plate only under `.react-flow.is-moving`; never permanently. | A permanent layer made Chromium composite every overlapping card (an "Overlap" chain that grew to 57 layers after a zoom) and Layerize dominated every pan; without any hint every zoom frame re-rastered the pane (b_zoom max frames 55–115 ms); with the transient layer and the plate, zooms and pans run at 164 fps with a 12 ms max frame. | A permanent `will-change`; a zoom-only hint; a fixed huge plate. |
| `--radius-card` is the one radius of a card (node wrapper, `.ns-card`, the ring); `--radius` stays for chrome. | The wrapper, the card and the ring must match or they square off differently. | Changing `--radius` globally. |
| The body carries only state-flag classes (`has-canvas-timeline`, which follows the strip's `open` alone and hides only the dock's node buttons). | A body class a component also uses for itself sizes the whole app to that component's height (`.canvas-tl-open` is 300 px); following `open` alone keeps a tab switch from re-laying out the dock; the zoom pill and its cursor tools must stay visible. | Reusing the strip's own class; `open && onCanvas`; hiding the pill with the dock. |
| No `backdrop-filter` on anything a card repeats; no infinite animation on a status on or near the canvas. | Twenty blurred cards re-blur the canvas every pan frame; an animation on a repeated element repaints every frame. | Glass cards; spinners on cards and Navigator rows. |
| The static splash in `index.html` mirrors the live `.boot` rules with the colours written out. | The hand-off from the static to the live splash must be invisible; the window opens dark and maximized. | A white first frame. |
| Phosphor for the chrome, lucide for the long tail; Phosphor imported per icon path only. | Two libraries cover every glyph; the barrel costs Vitest seconds per importing file. | react-icons (no duotone); heroicons-animated (needs `motion`); the barrel with an alias. |
| Icons are named as strings in manifests and resolved by one curated map with a cube fallback. | The whole icon namespace would drag every icon into the bundle; an unknown name must not crash. | An icon-URL manifest field (a fetch and a CSP question per glyph). |
| Inter and Poppins load from Google Fonts with `display=swap`; the splash uses the system stack. | Text paints on the first frame; the fonts arrive when they arrive. | Bundling the UI fonts (licence and size). |
| A theme's `fontFaces` may name installed or `file://` faces only. | A theme must not fetch from the network. | Web fonts in themes. |
| The terminal and the HUD have their own tokens; HUD values are coloured by threshold, never backgrounds. | A black terminal and a game-style overlay must read on a 4K screen; a coloured cell hides the number. | Reusing `--panel` for the terminal; red cells. |
| Motion honours `prefers-reduced-motion`. | Accessibility; the OS asked. | Always-on hover lifts. |

## Rules that must hold

- **One key owner per event** (rule K): only `src/shortcuts/router.ts` adds `keydown` / `keyup` listeners; `stopImmediatePropagation` lives there alone; no `onkeydown` property; no React Flow key handling. A new key is a binding on a surface (`ctx.surfaces` in a plugin), a new modal pushes a table (`useModal` / `ctx.surfaces.pushModal`), and a component that needs a held modifier reads `useHeldModifier`. `tests/keyRouter.gate.test.ts` enforces it with no allowlist.
- Every binding declares its repeat policy and exactly one of run / hold; no two default combos clash inside one surface (the roster test); pointer-routed is plain Space only.
- Every new control dispatches a schema'd command (I18); a key is a control. A key never writes a store directly — a `local` result is view state only (video transport, focusing a field, the rename bar, closing a view panel).
- One drag = one snapshot (I19); Ctrl+Z after a slider drag works because a slider is not "typing".
- Undo goes through `history.undo` / `history.redo`, resolved by the active surface's history; never wire a key to `canvas.undo`.
- A plugin's key ids, surface ids and modal ids are namespaced and registered in `activate()`; never at module evaluation.
- Never bind an app chord to a Chromium / Edge accelerator; `zoomHotkeysEnabled`, `installZoomGuard()` (the wheel) and the router's zoom-chord prevent stay together.
- No `has-canvas-timeline` rule may reach `.zoom-ctl` / `.cursor-tools`.
- A tab id is read from the manifest, never compared as a literal (C20); `tabsRegistry.test.ts` greps for it.
- Vitest is Node (C22, I4): no DOM in kernel tests; `fake-indexeddb/auto`; per-file isolation on; assertions may move, never silently weaken.
- `tsc --noEmit` stays green (I3); `npm run check` ahead of every commit.
- The grep gates stand, and the ones without an allowlist keep none: no kernel import of React / Tauri / zustand / a slice; no doorway call from a `.tsx`; nothing provider-specific outside the provider plugin (I15); nothing outside the Library plugin imports it; the `<video>` and decoder lists (I17); no node entry in the dock; the two-language hash and wire-shape gates; no whole-graph selector; the node-standard ratchet with no exemption; no status word in node data; one key listener file; the canvas never hidden with `display: none`.
- The oracles and their digest are never edited; a change to a characterization pin says why in the same commit.
- The handbook catalogs name every command and every event (I14).
- The smoke exits 0 with an empty `EXPECTED_FAIL` (or with rows that each name a reason and fail when they pass); a canvas change runs it. A frame-time change is judged with `--assert` on the release build; the release acceptance passes profile `A` only by its declared exceptions, and an exception never loosens a GPU mode's frame-rate rule.
- The GPU-memory probe's out-of-memory signals stay at 0.
- `:root` and `DEFAULT_TOKENS` are byte-identical; a new colour is a token in both, never a raw literal below `:root`; a `var()` without a fallback names a defined token.
- No blue in the chrome by design — the ports' `--port-active` is the one blue and the arrows stay orange; `--text-on-accent` on every accent fill.
- The cards' CSS lives in the node shell section, sets no card size and uses tokens only; one selection ring; `--radius-card` on cards; only state-flag classes on `body`; no repeated `backdrop-filter`; no infinite animation outside the allowlisted off-canvas selectors (`ns-pop` runs once, fill-mode `backwards`); no permanent `will-change` on the viewport.
- Phosphor icons are imported per icon path; lucide for the long tail; icon names resolve through `src/sidebar/icons.ts`.

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src/shortcuts/router.ts](../../src/shortcuts/router.ts) | `installKeyRouter` (the one key listener), the active surface, `activateSurface`, `activeSurface`, `isSurfaceLive`, `rootShown`, the holds, `useHeldModifier`, `lastDecisions`, `routerForTests` |
| [src/shortcuts/route.ts](../../src/shortcuts/route.ts) | `routeCapture` (C0–C7), `routeBubble` (B1–B4), `isZoomGuardKey` — the pure decision |
| [src/shortcuts/keyInfo.ts](../../src/shortcuts/keyInfo.ts) | `keyInfoOf`, `targetInfoOf` (`data-keys`, sliders), `isEditableTarget`, `keyId` |
| [src/shortcuts/coreSurfaces.ts](../../src/shortcuts/coreSurfaces.ts) | `armCoreSurfaces`, `coreSurfaceSpecs`, `rowBinding`, `ROW_RUNS`, the rebindable bindings per surface |
| [src/shortcuts/keymap.ts](../../src/shortcuts/keymap.ts) | `SHORTCUTS`, `KEY_ACTIONS`, `useKeymap`, `listKeyActions`, `keyOf`, `comboMatches`, `matchesKey`, `keyMatches`, `comboFromEvent`, `displayOf`, `ARROWS` |
| [src/shortcuts/useSurface.ts](../../src/shortcuts/useSurface.ts) | `useModal`, `surfaceAttr` |
| [src/shortcuts/shortcutGroups.ts](../../src/shortcuts/shortcutGroups.ts) | `cheatsheetGroups`, `settingsGroups`, `clashesIn`, `comboKeyInfo` |
| [src/shortcuts/Cheatsheet.tsx](../../src/shortcuts/Cheatsheet.tsx) | the `?` sheet, grouped by surface; `CHEATSHEET_MODAL` |
| [src/shortcuts/settingsSection.tsx](../../src/shortcuts/settingsSection.tsx) | Settings → Shortcuts: grouped by surface, the recorder rows (`data-keys="all"`), clash warnings |
| [src/kernel/registry/surfaces.ts](../../src/kernel/registry/surfaces.ts) | `registerSurface`, `addBindings`, `getSurface`, `listSurfaces`, `chainOf`, `historyOf`, `defaultSurfaceFor`, `pushModal`, `topModal`, `checkBinding`, `NAV_KEYS` |
| [src/kernel/registry/keyActions.ts](../../src/kernel/registry/keyActions.ts) | the plugin key-action registry |
| [src/kernel/registry/history.ts](../../src/kernel/registry/history.ts) | undo providers, `configureHistoryFocus`, `focusedHistory` |
| [src/kernel/plugins/context.ts](../../src/kernel/plugins/context.ts), [host.ts](../../src/kernel/plugins/host.ts) | `ctx.keys`, `ctx.surfaces` (register / addBindings / pushModal / activate), the `tab:<id>` roots |
| [src/commands/defs/history.ts](../../src/commands/defs/history.ts) | `history.undo` / `history.redo { surface? }` |
| [src/commands/hooks.ts](../../src/commands/hooks.ts) | the canvas history provider; the focus injection (view + active surface) |
| [src/commands/defs/view.ts](../../src/commands/defs/view.ts) | `view.*`, `tool.set`, `help.toggleCheatsheet`, `help.togglePalette`, `view.focusWorkflow` |
| [src/commands/defs/debug.ts](../../src/commands/defs/debug.ts) | `debug.toggleHud`, `debug.perf` |
| [src/commands/CommandPalette.tsx](../../src/commands/CommandPalette.tsx) | Ctrl+K; `PALETTE_MODAL` |
| [src/ui/dialogs.tsx](../../src/ui/dialogs.tsx) | `dialogBindings`, each dialog a modal |
| [src/media/Fullscreen.tsx](../../src/media/Fullscreen.tsx) | `nodeFullscreenBindings`, `srcFullscreenBindings` |
| [src/plugins/studio/timeline/keys.ts](../../src/plugins/studio/timeline/keys.ts), [surfaces.ts](../../src/plugins/studio/timeline/surfaces.ts) | `TIMELINE_KEYS`, `CANVAS_TIMELINE_KEY`; `armTimelineSurfaces`, `timelineBindings`, `canvasTimelineBinding` |
| [src/plugins/library/keys.ts](../../src/plugins/library/keys.ts), [previewHandle.ts](../../src/plugins/library/previewHandle.ts) | `previewBindings`, `typeaheadBinding`, `armLibraryKeys`; the pane's handle |
| [src/navigator/searchHandle.ts](../../src/navigator/searchHandle.ts) | the handle the `/` binding acts on |
| [src/plugins/terminal/index.ts](../../src/plugins/terminal/index.ts) | the `terminal.drawer` surface |
| [src/canvas/useGestures.ts](../../src/canvas/useGestures.ts), [src/canvas/gestures.ts](../../src/canvas/gestures.ts) | the one wheel owner; `installZoomGuard` (the wheel) |
| [src/canvas/CursorTools.tsx](../../src/canvas/CursorTools.tsx), [ZoomControls.tsx](../../src/canvas/ZoomControls.tsx), [ZoomToolOverlay.tsx](../../src/canvas/ZoomToolOverlay.tsx) | the cursor tools in the zoom pill; the zoom tool's Alt cursor through `useHeldModifier` |
| [src/canvas/flowProps.ts](../../src/canvas/flowProps.ts) | React Flow's key props off (`panActivationKeyCode: null`, `deleteKeyCode: null`, `disableKeyboardA11y`) |
| [src/shell/uiScale.ts](../../src/shell/uiScale.ts) | `kernel.uiScale` |
| [src/canvas/clipboard.ts](../../src/canvas/clipboard.ts), [src/canvas/mouseTracker.ts](../../src/canvas/mouseTracker.ts) | `pasteAt`, `lastMouse` |
| [src-tauri/tauri.conf.json](../../src-tauri/tauri.conf.json) | `zoomHotkeysEnabled`, `maximized`, `backgroundColor`, `csp: null` |
| [tests/](../../tests/) | the 171 test files; [setup.ts](../../tests/setup.ts); [node-fs.d.ts](../../tests/node-fs.d.ts); [fixtures/](../../tests/fixtures/); [`__snapshots__`](../../tests/__snapshots__/) |
| [vite.config.ts](../../vite.config.ts) | the `test` block: Node, isolate, setupFiles |
| [package.json](../../package.json) | `test`, `check`, `build` |
| [.husky/pre-commit](../../.husky/pre-commit) | sync-skills, then `npm run check` |
| [scripts/verify.sh](../../scripts/verify.sh) | check, build, the worker binary, cargo, the greps |
| [scripts/perf/README.md](../../scripts/perf/README.md) | the canvas gate's manual: flags, scenarios, metrics, every smoke check |
| [scripts/perf/smoke.mjs](../../scripts/perf/smoke.mjs) | the click-level smoke, `EXPECTED_FAIL` |
| [scripts/perf/canvas-bench.mjs](../../scripts/perf/canvas-bench.mjs) | the bench, `--assert` / `--check` / `--only` |
| [scripts/perf/zoom-glitch.mjs](../../scripts/perf/zoom-glitch.mjs) | the GPU-memory probe |
| [scripts/perf/harness.mjs](../../scripts/perf/harness.mjs), [cdp.mjs](../../scripts/perf/cdp.mjs), [page-bench.js](../../scripts/perf/page-bench.js), [seed-page.js](../../scripts/perf/seed-page.js), [vite.perf.config.mjs](../../scripts/perf/vite.perf.config.mjs) | the shared harness, the DevTools client, the page probes, seed v2, the scripts' Vite config |
| [scripts/perf/assert.mjs](../../scripts/perf/assert.mjs), [assert.d.mts](../../scripts/perf/assert.d.mts), [thresholds.json](../../scripts/perf/thresholds.json) | the judge, its types, the profiles and the accepted exceptions |
| [scripts/perf/out/baseline-v2.json](../../scripts/perf/out/baseline-v2.json), [release.json](../../scripts/perf/out/release.json) | the reference and the release acceptance run |
| [scripts/check-theme-tokens.mjs](../../scripts/check-theme-tokens.mjs), [scripts/theme-literals.baseline.txt](../../scripts/theme-literals.baseline.txt) | the theme gate and the pinned one-offs |
| [scripts/sync-skills.mjs](../../scripts/sync-skills.mjs) | plugin docs → `.claude/skills/` mirrors |
| [src/styles.css](../../src/styles.css) | the stylesheet, `:root` first, the node shell section last |
| [src/canvas/shell/Ports.tsx](../../src/canvas/shell/Ports.tsx) | `--port-c` from the `--port-<type>` tokens |
| [src/theme/themes.ts](../../src/theme/themes.ts) | `DEFAULT_TOKENS`, `FOREST_TOKENS`, `registerBuiltInThemes` |
| [src/theme/cssToken.ts](../../src/theme/cssToken.ts), [src/theme/useThemeVersion.ts](../../src/theme/useThemeVersion.ts) | tokens from JS |
| [src/kernel/registry/themes.ts](../../src/kernel/registry/themes.ts) | the theme registry and the applier interface |
| [src/plugins/hostWiring.ts](../../src/plugins/hostWiring.ts) | the DOM applier; `applyStoredTheme` |
| [src/commands/defs/theme.ts](../../src/commands/defs/theme.ts) | `theme.list`, `theme.set` |
| [src/sidebar/icons.ts](../../src/sidebar/icons.ts) | the icon-name resolver |
| [index.html](../../index.html), [src/BootSplash.tsx](../../src/BootSplash.tsx) | fonts, the static and live splash |
| [examples/plugins/storm-theme](../../examples/plugins/storm-theme) | a third-party theme plugin |
| [docs/handbook/theming.md](../handbook/theming.md) | the handbook page: the token groups, the one-off whitelist and its reasons |
| [.claude/skills/bcv-kernel/references/invariants.md](../../.claude/skills/bcv-kernel/references/invariants.md) | rule K (one key owner per event) and the other invariants the gates enforce |

## Things that trip people up

- **A key does nothing after a click in a panel.** Keys go to the panel clicked last. After a click in the strip, the Inspector, the Terminal or the Library preview, a canvas-only key (F, H, F2…) waits for a click on the canvas. That is the design; check `lastDecisions()` to see who owned the key and why.
- **Space does not pan over the Inspector or the Navigator.** Space is pointer-routed and only the pointer surface's own table is walked; those panels have no Space binding, so the key stays native there.
- **You added `window.addEventListener("keydown", …)` and a test went red.** Only the router listens. Add a binding to the right surface (`ctx.surfaces.register` / `addBindings` in a plugin), push a modal with `useModal`, or read `useHeldModifier`.
- **A key you bound never runs.** Check the chain: a binding on a sibling surface is never walked; a binding whose `run` returns `null` hands the key on; a modal above may block it; a text field keeps its keys unless the binding is `inEditable`.
- **A held key fires once and your seek does not repeat.** Its binding says `repeat: "ignore"`. Seeks, nudges and zooms declare `"allow"`.
- **A test passes alone and fails after re-activating a plugin.** Surfaces are a registry: a second `registerSurface` with a taken id throws. Call `resetSurfaces()` in the harness (as `tests/studio.test.ts` does).
- **Ctrl+Shift+anything never fires.** It is probably a browser accelerator the WebView keeps. Pick a key that is not one (function keys, Shift+Delete) — do not turn `zoomHotkeysEnabled` off. The Library preview's "Out point later" is `Ctrl+Shift+D`, the same chord as Edge's "add all tabs to favourites", so in the desktop app it may never arrive.
- **`comboMatches` never matches a combo with a bare `Meta`.** Combos say `Ctrl`; `Cmd` is folded into it in both `comboFromEvent` and the matcher.
- **A plugin's `ctx.keys.register` or `ctx.surfaces.register` throws `BAD_MANIFEST`.** Ids must start with the plugin's namespace (`studio.key.split`, not `key.split`), and every binding needs its repeat policy and one of run / hold.
- **A test passes alone and fails in the suite (or vice versa).** Registries are singletons filled at import; keep `isolate: true` and never import `src/inspector/register.ts`-style modules by accident.
- **You edited an oracle in `tests/fixtures/canvasOracles.ts` and the digest went red.** The oracles are frozen copies; the index must match them, never the other way.
- **A characterization snapshot changed.** If you meant it, update the snapshot in the same commit and say why; if not, you changed behaviour you did not intend to.
- **A grep gate flags a comment.** Most gates blank comments first; if one does not, rephrase the comment rather than adding an exemption.
- **A test wants the stylesheet text.** Vitest hands it an empty string; put a CSS check in `scripts/check-theme-tokens.mjs`, or read the file with `node:fs` through `tests/node-fs.d.ts` as the CSS-pin tests do.
- **The smoke fails with `UNEXPECTED-PASS` or `STALE`.** You fixed a listed check (delete its `EXPECTED_FAIL` row) or renamed a subject (fix the row or the check).
- **A bench number looks great on the dev server and fails the gate.** Gates judge `--prod` runs on an idle machine; dev builds and a busy machine are not comparable. Compare like modes only.
- **The bench says a scenario or metric is missing.** The judge fails what it cannot read: a renamed scenario or a counter not in `COUNTERS` breaks every rule that names it.
- **`npm run check` fails with "NEW literal colours below :root".** Use an existing token; if none fits, add one to `:root` AND `DEFAULT_TOKENS`. Run `--update` only for a justified one-off, and say why in `theming.md`.
- **A whole CSS declaration vanished.** A `var(--typo)` without a fallback voids it silently; the gate's fourth check names the token.
- **A card's size will not change from CSS.** The shell section sets no size on purpose; the manifest's `ui.size` decides and `createNode` writes it.
- **You put a spinner on a status near the canvas and the status gate failed.** Infinite animations are allowed only on the allowlisted off-canvas selectors.
- **A theme changed the accent but the hover washes stayed.** Set the five `--accent-*` tints too; only `color-mix` washes follow the accent for free.
- **Text disappears on a selected chip.** The accent is white; use `--text-on-accent`, not `--white`, on an accent fill.
- **The whole app is 300 px tall.** Something gave `document.body` a class a component uses for itself. Body classes are state flags only.
- **Vitest takes seconds per file when you add an icon.** You imported the Phosphor barrel. Import `@phosphor-icons/react/dist/csr/<Name>`.
- **A canvas of twenty cards pans at 8 fps.** Look for a `backdrop-filter` on a card element, and read the HUD's `busy` cell (F8) ahead of guessing.

## Terms for the glossary

- **key router** — `src/shortcuts/router.ts`, the one module that listens to keys and gives each key event one owner.
- **key surface** — a region with its own key table, marked `data-surface="<id>"`, registered in the kernel registry.
- **binding** — one row of a surface's key table: match, repeat policy, run or hold.
- **active surface** — the surface whose root got the last pointerdown or focusin; plain keys go to it.
- **pointer-routed key** — a binding (plain Space) that belongs to the surface under the pointer, walking only its own table.
- **chain** — owner → declared `extends` → tab root → `app`; the walk a key takes, never a sibling.
- **tab root** — the surface `tab:<tabId>` every tab has.
- **modal (key table)** — a table pushed while a dialog or viewer is open; the top one pre-empts every surface; a blocking one swallows unbound keys.
- **hold** — a binding acting on press and release (the Space pan), released on keyup, blur, hidden page or unregistration.
- **repeat policy** — `ignore` (fires once while held) or `allow` (fires on every auto-repeat); every binding declares one.
- **`local` result** — a binding result that runs view-state code instead of dispatching a command.
- **shortcut row** — a row of `SHORTCUTS`: the core's fixed key with its surface, id, repeat and command; the core surfaces are built from it.
- **key action** — a rebindable key with an id, a label and a default combo; core ones in `KEY_ACTIONS`, plugin ones through `ctx.keys.register`.
- **combo** — a key description string such as `Ctrl+Shift+Z`; modifiers first, the key last; `Ctrl` covers `Cmd`.
- **override** — a user's rebind of a key action, stored under `localStorage["bcv:keys"]`.
- **clash** — two bindings on one key inside one surface; the cheatsheet and Settings warn.
- **editable target** — a text input, textarea, select or contentEditable; a slider, checkbox or button is not one.
- **history provider** — a surface's own undo registers; `history.undo` asks the active surface's provider.
- **accelerator** — a key chord the WebView acts on itself, which the page never receives.
- **zoom guard** — `installZoomGuard()`: the window wheel listener that keeps Ctrl+wheel from zooming the interface (the router prevents the keyboard zoom chords).
- **characterization test** — a test that pins today's behaviour (usually a snapshot) so a rewrite is proven to change nothing.
- **oracle** — a frozen verbatim copy of retired code the new code must agree with on seeded inputs; its answers hash to a pinned digest.
- **grep gate** — a test that reads source as text and fails on a forbidden pattern.
- **allowlist** — the files a grep gate excuses, each with a reason; the key router's and the selector gate's are empty.
- **smoke** — `scripts/perf/smoke.mjs`: real input in a real browser, 114 required checks of what a person would notice.
- **bench** — `scripts/perf/canvas-bench.mjs`: frame times and app counters on 100- and 400-card canvases, judged against `thresholds.json`.
- **profile (perf)** — a named list of threshold rules a bench run is judged against; `A` is the release acceptance, `R` the renderer.
- **accepted exception** — a declared, scoped, reasoned miss of one rule in a profile, printed `acc` by the judge.
- **`EXPECTED_FAIL`** — the smoke's ratchet of known failures; empty, so every check is required.
- **release acceptance** — `out/release.json` judged by profile `A`: 188 checks, 3 by its two accepted exceptions.
- **GPU-memory probe** — `scripts/perf/zoom-glitch.mjs`: long zoom sweeps whose tile-manager out-of-memory signals must stay at 0.
- **theme gate** — `scripts/check-theme-tokens.mjs`: `:root` equals `DEFAULT_TOKENS`, no new literal below `:root`, no raw mono stack, no undefined `var()`.
- **token** — a CSS custom property on `:root` such as `--accent`, the app's one source for a colour, radius, shadow or font.
- **token map** — the `--token → value` object a theme is.
- **partial map** — a theme listing only the tokens it changes; the rest fall back to the stylesheet.
- **applier** — the app-side function that writes a token map onto `:root`; the kernel never touches the DOM.
- **one-off literal** — a colour used once, kept literal on purpose and pinned in `theme-literals.baseline.txt`.
- **node shell section** — the one stylesheet section of every card: tokens only, no card size, the ring, the ports, `lod-low`, `is-moving`.
- **port token** — `--port-<type>`, the colour of a port carrying that data type.
- **Graphite** — the default theme: neutral greys, a white accent, `--text-on-accent` on accent fills, no blue in the chrome (the ports' `--port-active` is the one blue).
- **card greys** — `--card-bg` / `--card-head` / `--card-bar`, the three tokens a card is drawn in, lighter than the panels.
- **`ns-pop`** — the one-shot click animation of a selected card's kind icon and kind mark; fill-mode `backwards`.
- **Forest** — the green-black theme with a dark-orange accent, a partial map of 45 tokens.
- **`cssToken()`** — reads a token's live value for SVG and canvas-2D code; falls back to the maps in Node.
- **body-class rule** — `document.body` carries only state-flag classes, never a class a component also uses for itself.
