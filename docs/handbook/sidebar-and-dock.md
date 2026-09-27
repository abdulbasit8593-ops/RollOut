---
name: bcv-handbook-sidebar-and-dock
description: The left dock of B-Roll Canvas — the Figma-style icon strip + one open panel, the sidebarPanels contribution point (registry, ctx.sidebar.registerPanel, contributes.sidebarPanels), the three core panels (Navigator, Lines & B-Rolls, Library — the Library drawing its own head), the sidebar.* commands and Ctrl+B, width and open-panel persistence, and the bottom dock's node-type buttons from manifests; use when adding a sidebar panel or changing the shell's left side or the bottom dock.
---

# The left dock

## Purpose

The left side of the canvas is a narrow strip of icons and, next to it, ONE open panel. The Navigator, the Lines & B-Rolls navigator and the Library live there. A plugin can add a panel of its own with one registration.

We want the shell to know nothing about which panels exist. So the strip and the panel come from a **registry** that core and plugins fill; the shell renders the registry and nothing else. Which panel is open and how wide it is are the user's own state, remembered per user; opening and collapsing are commands, so an agent can open the Library the way a person does.

The bar at the bottom of the canvas follows the same rule. It is the **node-type palette**, and it renders only what node-type manifests declare — a provider's generators, the Note, the Import button, a plugin's own card. A user can hide and reorder the buttons through one setting; a plugin switched off takes its buttons away.

## Words first

- **Strip** — the 36 px column of icons (`.dock-strip`), one per registered panel, in `order`. Click an icon to open its panel; click the open one to collapse the dock. An open icon draws filled.
- **Panel** — the area next to the strip (`.dock-panel`), 280 px by default; drag its right edge (a hairline handle, `.panel-resize`) to resize, from 220 px (`SIDEBAR_MIN_W`) to 60 % of the window, remembered per user. Its head shows the panel's title; collapsing is the strip icon (click the open one again) or Ctrl+B — no dock head has a collapse icon. A panel may hide the generic head and draw its own: the Library does (`.dock-panel[data-panel="library"] .dock-panel-head { display: none }`) — `EmbedHead` in the plugin's `LibraryView.tsx` draws the title, the search and the videos / images toggles, with the filters below and no inner directory panel (roots are picked in the Library tab).
- **`sidebarPanels`** — the contribution point: `registerSidebarPanel({ id, title, icon, order, component, pluginId })` in `src/kernel/registry/ui.ts`, beside tabs, overlays, node menus and the `canvas-right` / `canvas-bottom` / `shell-bottom` panels. Ids are kebab-case and global; `order` sorts the strip (ties by title); `icon` is an icon *name* the host resolves (`src/sidebar/icons.ts` — a curated map from the names manifests carry to Phosphor glyphs, each imported by its own path; an unknown name draws a cube, never crashes).
- **Open panel** — `useApp.sidebarPanel` (`null` = collapsed); persisted as `bcv:sidebarPanel`, default `navigator`. `sidebarLast` remembers what to reopen; `sidebarW` (persisted as `bcv:sidebarW`) the width.

## The three core panels

| order | id | what |
| --- | --- | --- |
| 0 | `navigator` | canvases + the node tree ([navigator.md](navigator.md)) |
| 10 | `lines` | the Lines & B-Rolls navigator (`src/sidebar/LinesPanel.tsx` wrapping `src/canvas/LinesNav.tsx`) — its width and its open state are the dock's |
| 20 | `library` | the canvas's embedded Library (`LibraryView` in canvas embed mode: double-click adds to the canvas — `library.addItemToCanvas`; right-click assigns frames / ingredients — `library.assignItemFrame`). It is the **Library plugin's** contribution (`ctx.sidebar.registerPanel` in `src/plugins/library/index.ts`, declared in its manifest) — switch the plugin off and the icon leaves the strip |

Core registers only Navigator and Lines in `src/sidebar/register.ts`, at module evaluation before the plugins activate — the same pattern as the Inspector. The right tools rail keeps the Inspector and the Terminal on the canvas; the Documents tab keeps its own Library button and panel (the plugin's screen in `docs` embed mode, reached through the seam `src/state/libraryAccess.ts`).

**`libOpen.canvas` is derived.** Some core code (the Inspector's yield rule; the Escape shortcut that closes the Library) reads `useApp.libOpen.canvas`. That flag *means* "the dock is showing the Library panel": `setSidebarPanel("library")` sets it, `setLibOpen("canvas", true)` opens the panel, `setLibOpen("canvas", false)` collapses the dock only when the Library was the open panel. One state, two names.

## Commands and keys

| Command | What |
| --- | --- |
| `sidebar.setPanel {id}` | open this panel; NOT_FOUND names the registered ids |
| `sidebar.toggle {id?}` | without an id: collapse, or expand to the last open panel (the first registered one when that panel is gone); with an id: open it, or collapse when it is already open (what the strip button does) |

**Ctrl+B** is `sidebar.toggle` (rebindable in Settings → Shortcuts as "Sidebar · collapse / expand the left dock"). Both commands are agent-visible: an agent can open the Navigator or the Library the way you do. A remembered panel that is not registered (a disabled plugin's) counts as collapsed.

## Contributing a panel (plugin recipe)

```ts
// in activate(ctx) — ctx.sidebarPanels.add takes the same object:
ctx.sidebar.registerPanel({
  id: "weather",            // kebab-case, unique
  title: "Weather",         // the strip tooltip and the panel head
  icon: "Layers",           // an icon name the host knows (see src/sidebar/icons.ts)
  order: 30,                // Navigator 0, Lines 10, Library 20 — pick a slot
  component: WeatherPanel,  // React; fills the panel body (flex column, min-height 0 — scroll INSIDE your component)
});
```

Declare it in the manifest too (`contributes.sidebarPanels: [{ id, title, icon?, order? }]`) so Settings → Plugins and the consent screen can list it. The panel disappears when the plugin deactivates; if it was open, the dock shows nothing until the user picks another (or `sidebar.toggle` reopens the first registered one).

## The scroll rule, again

The dock panel is a flex column: `.dock-panel` → `.dock-panel-body` (`flex: 1 1 auto; min-height: 0`) → your component. Every link carries `min-height: 0`, so a long list scrolls inside the panel instead of growing the page (see [inspector.md](inspector.md) for why).

## The bottom dock: dock items

The bar at the bottom of the canvas is the **node-type palette** (`src/canvas/DockBar.tsx`, the rule in `src/canvas/dockItems.ts`). It renders ONLY what node-type manifests declare in `ui.dock` ([node-types.md](node-types.md) has the field): the provider plugin's generators ("Image Gen", "Video Gen" — draggable onto the canvas), the core "Note" and "Import" manifests, a plugin's own card (the python-models "Transcribe"). The cursor tools (Select, Hand, Zoom) are not node types and not the dock's: they are the left group of the zoom pill at the canvas's bottom-right (`src/canvas/CursorTools.tsx` inside `ZoomControls`), canvas chrome that nothing hides — while the strip under the canvas shows, the dock (node buttons only) makes room and the tools stay. Buttons sit in **groups** (`tools` · `generate` · `import`) between dividers, in declared `order`.

- A click dispatches the item's `command` with its `params`; a drag drops where you release and adds `pos` to the same command (`src/canvas/dockDrag.ts` — pointer events, not HTML5 drag, because Tauri's file-drop handler swallows those inside the WebView and the app needs it for real file paths).
- **Settings → Dock items** (`src/canvas/dockSettings.tsx`) lists every declared button with a Show checkbox and up / down arrows. The layout is one setting, `kernel.dockItems` (JSON `{ hidden: [...], order: [...] }` of node type ids), written through `settings.set` — an agent can lay the dock out the same way. "Reset to the declared layout" clears it. A hand-edited setting that is not JSON is ignored, never a broken dock.
- Switching a plugin off takes its buttons away at once and switching it on brings them back — the dock subscribes to the node-type registry (`onNodeTypesChanged`) and to `settings.changed`.
- `tests/dock.characterization.test.ts` pins the dock the registry yields (Note | Image Gen · Video Gen | Import, with their commands) and greps that `DockBar.tsx` / `dockDrag.ts` hold no node entry, tool or type literal (every cursor tool is `CursorTools.tsx`'s, a `tool.set` command; `tests/keyRouter.gate.test.ts` checks no `has-canvas-timeline` rule reaches the zoom pill).

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| The left dock renders ONLY the `sidebarPanels` registry — never a literal panel in the shell | a plugin adds a panel with one registration; the shell knows nothing about which panels exist | a `canvas-left` panel slot (no icon / order / title); a list typed into the shell |
| `sidebarPanels` is a registry in `ui.ts` + `ctx.sidebar.registerPanel` + `contributes.sidebarPanels`, the same shape as every UI contribution | one pattern for tabs / overlays / panels / sidebar panels; Settings → Plugins and the consent screen list it from the manifest | a bespoke API for the left side |
| The dock hosts THREE panels — Navigator, Lines, Library — with the Library as the plugin's contribution | the Library's quick access belongs beside the canvas; the Lines navigator must not be lost; a plugin's panel leaves with the plugin | keeping the Library on the right rail; dropping the Lines navigator |
| Core registers its panels at module evaluation, before the plugins activate | the core panels must sit first in the strip, like the Inspector | registering from a settings plugin |
| `libOpen.canvas` is DERIVED from `sidebarPanel` (`setLibOpen("canvas")` drives the dock) | one state, two names — the Inspector's yield rule, the Escape shortcut and the Documents view keep reading what they read | migrating every reader; two flags that could disagree |
| Ctrl+B = `sidebar.toggle` | Ctrl+B is free in the fixed key table (A / D / Z / Y / T, Tab, ±, 0 are taken) | Ctrl+\ (unusual) |
| The dock resize handle and the Escape-closes-the-Library shortcut write view state directly (`setSidebarW`, `setLibOpen`) | pure view state with no agent meaning — the one I18 exception, with the Inspector width's precedent; every state an agent could want is behind `sidebar.*` | a `sidebar.setWidth` command |
| The Library panel draws its own head and the dock hides its generic head for it (`data-panel`) | one panel needs it; the attribute hook is enough; a registry field can follow when a second panel asks | a `sidebarPanels.head` contribution |
| No dock head has a collapse icon | the strip icon and Ctrl+B already collapse; one rule for all panels | a per-panel flag |
| Resize handles are hairlines app-wide (dock, Inspector, drawer) | one rule keeps the three handles alike | styling only the dock's |
| A remembered panel that is not registered counts as collapsed; `sidebar.toggle` falls back to the first registered panel | a disabled plugin's panel must not leave the dock in a state nothing can leave | throwing NOT_FOUND from the toggle |
| The width is clamped at render between 220 px and 60 % of the window | a width stored on a larger window must not swallow a smaller one | trusting the stored value |
| Icons are names the host resolves through one curated map (Phosphor glyphs imported per path) | manifests, recipes and tests carry stable names; the barrel would drag 1500 icons through every transform; an unknown name draws a cube | importing the icon barrel; a component in the manifest |
| The bottom dock renders ONLY manifests' `ui.dock` declarations; the cursor tools are `CursorTools` in the zoom pill | zero node entries in the dock; the cursor tools are not node types, and the strip under the canvas hides the dock but never the tools | tool manifests (a contribution point for three buttons); a node entry in the dock; the tools inside the dock (hidden with it) |
| A provider's generators get their dock buttons from the gen-kit factory | a second provider's generators appear with zero dock edits | a dock button per provider |
| The user layout is ONE kernel setting (`kernel.dockItems`, JSON) edited through `settings.set` | the Settings tab and an agent share the door; no new command; garbage is ignored | `dock.configure` (a command that would only wrap `settings.set`); per-item settings |
| Dock dragging is pointer events + a ghost element, not HTML5 drag-and-drop | Tauri's OS file-drop handler swallows HTML5 drag events inside the WebView, and the app needs that handler for real file paths | HTML5 drag |
| The dock subscribes to the node-type registry and to `settings.changed` | a plugin switched off must lose its buttons at once; a layout edit must show at once | rebuilding the dock on reload only |
| The Library's canvas embed draws its own head and never mounts the inner directory sidebar | roots are picked in the Library tab; the dock panel is for quick access | the full Library screen in 280 px |

## Where it lives

| File or folder | What is in it |
| --- | --- |
| `src/sidebar/LeftDock.tsx` | the strip + the open panel, both from the registry |
| `src/sidebar/register.ts` | the core Navigator and Lines registrations |
| `src/sidebar/LinesPanel.tsx` | the Lines & B-Rolls panel (wraps `src/canvas/LinesNav.tsx`) |
| `src/sidebar/icons.ts` | the icon-name resolver |
| `src/kernel/registry/ui.ts` | `registerSidebarPanel` / `listSidebarPanels` / `getSidebarPanel` |
| `src/commands/defs/sidebar.ts` | `sidebar.setPanel`, `sidebar.toggle` |
| `src/state/appStore.ts` | `sidebarPanel`, `sidebarLast`, `sidebarW`, the derived `libOpen.canvas` |
| `src/plugins/library/index.ts` | the Library panel registration |
| `src/canvas/dockItems.ts`, `DockBar.tsx`, `dockDrag.ts`, `dockSettings.tsx` | the bottom dock |
| `src/canvas/ZoomControls.tsx`, `CursorTools.tsx` | the zoom pill and its cursor tools (canvas chrome, never hidden) |
| `tests/sidebar.test.ts`, `tests/dock.characterization.test.ts` | the pins |
