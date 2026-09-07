---
name: bcv-handbook-sidebar-and-dock
description: The left dock of B-Roll Canvas (FP1-4) — the Figma-style icon strip + one open panel, the sidebarPanels contribution point (registry, ctx.sidebarPanels.add, contributes.sidebarPanels), the three core panels (Navigator, Lines & B-Rolls, Library), the sidebar.* commands and Ctrl+B, width and open-panel persistence, and what FP1-5's dock items add; use when adding a sidebar panel or changing the shell's left side.
---

# The left dock (FP1-4)

**In one sentence:** the left side of the canvas is a narrow strip of icons and, next to it, ONE open panel — which panels exist comes from a registry that core and plugins fill, never from a list typed into the shell.

## Words first

- **Strip** — the 36 px column of icons (`.dock-strip`), one per registered panel, in `order`. Click an icon to open its panel; click the open one to collapse the dock.
- **Panel** — the area next to the strip (`.dock-panel`), 280 px by default, drag its right edge (a hairline handle) to resize (220 px to 60 % of the window; remembered per user). Its header shows the panel's title; collapsing is the strip icon (click the open one again) or Ctrl+B — there is no collapse button since FP3-3. A panel may hide the generic head and draw its own: the Library does (`.dock-panel[data-panel="library"] .dock-panel-head { display: none }`) — title + search + the videos / images toggles, the filters below, and no inner directory panel (roots are picked in the Library tab).
- **`sidebarPanels`** — the contribution point: `registerSidebarPanel({ id, title, icon, order, component, pluginId })` in `src/kernel/registry/ui.ts`, beside tabs, overlays and the `canvas-right` panels. Ids are kebab-case and global; `order` sorts the strip (ties by title); `icon` is a lucide icon *name* the host resolves (`src/sidebar/icons.ts` — a curated map; an unknown name draws a box).
- **Open panel** — `useApp.sidebarPanel` (`null` = collapsed); persisted as `bcv:sidebarPanel`, default `navigator`. `sidebarLast` remembers what to reopen; `sidebarW` the width.

## The three core panels

| order | id | what |
| --- | --- | --- |
| 0 | `navigator` | canvases + the node tree (`navigator.md`) |
| 10 | `lines` | the Lines & B-Rolls navigator (`src/canvas/LinesNav.tsx`) — this WAS the whole left rail before FP1-4; it lost nothing but its own width handle (the dock owns the width now) |
| 20 | `library` | the canvas's embedded Library (`LibraryView` in canvas mode: double-click adds to the canvas, right-click assigns frames / ingredients). It used to hang off the RIGHT tools rail; Appendix A of the pack says the library quick-access lives in the left dock. Since FP1-6 it is the **Library plugin's** contribution (`ctx.sidebar.registerPanel` in `src/plugins/library/index.ts`) — switch the plugin off and the icon leaves the strip |

The right tools rail keeps the Inspector and the Terminal on the canvas; the Documents tab keeps its own Library button and panel (the plugin's screen in "docs" embed mode, reached through the seam — `src/state/libraryAccess.ts`). Core registers only Navigator and Lines in `src/sidebar/register.ts`.

**`libOpen.canvas` is derived.** Older code (the Inspector's yield rule — it shows the poster while the Library's editor is open; the Escape shortcut that closes the Library) reads `useApp.libOpen.canvas`. Since FP1-4 that flag *means* "the dock is showing the Library panel": `setSidebarPanel("library")` sets it, `setLibOpen("canvas", true)` opens the panel, `setLibOpen("canvas", false)` collapses the dock only when the Library was the open panel. One state, two names.

## Commands and keys

| Command | What |
| --- | --- |
| `sidebar.setPanel {id}` | open this panel; NOT_FOUND names the registered ids |
| `sidebar.toggle {id?}` | without an id: collapse, or expand to the last open panel; with an id: open it, or collapse when it is already open (what the strip button does) |

**Ctrl+B** is `sidebar.toggle` (rebindable in Settings → Shortcuts; it was free in the fixed key table). Both commands are agent-visible: an agent can open the Navigator or the Library the way you do.

## Contributing a panel (plugin recipe)

```ts
// in activate(ctx):
ctx.sidebarPanels.add({
  id: "weather",            // kebab-case, unique
  title: "Weather",         // the strip tooltip and the panel header
  icon: "Layers",           // a lucide name the host knows (see src/sidebar/icons.ts)
  order: 30,                // Navigator 0, Lines 10, Library 20 — pick a slot
  component: WeatherPanel,  // React; fills the panel body (flex column, min-height 0 — scroll INSIDE your component)
});
```

Declare it in the manifest too (`contributes.sidebarPanels: [{ id, title, icon?, order? }]`) so Settings → Plugins and the consent screen can list it. The panel disappears when the plugin deactivates; if it was open, the dock shows nothing until the user picks another (or `sidebar.toggle` reopens the first registered one). Core registers its three in `src/sidebar/register.ts` at module evaluation, before the plugins activate — the same pattern as the Inspector.

## The scroll rule, again

The dock panel is a flex column: `.dock-panel` → `.dock-panel-body` (`flex: 1 1 auto; min-height: 0`) → your component. Every link carries `min-height: 0`, so a long list scrolls inside the panel instead of growing the page (see `inspector.md` for why).

## The bottom dock: dock items (FP1-5)

The bar at the bottom of the canvas is the **node-type palette**. Since FP1-5 it renders ONLY what node-type manifests declare in `ui.dock` (`node-types.md` has the field): the provider plugin's generators ("Image Gen", "Video Gen" — draggable onto the canvas), the kit's "Note" and "Import". The two cursor tools (Select, Hand) are the dock's own — they are not node types. Buttons sit in **groups** (`tools` · `generate` · `import`) between dividers, in declared `order`.

- A click dispatches the item's `command` with its `params`; a drag drops where you release and adds `pos` to the same command (`src/canvas/dockDrag.ts` — pointer events, not HTML5 drag, because Tauri's file-drop handler swallows those).
- **Settings → Dock items** lists every declared button with a Show checkbox and up/down arrows. The layout is one setting, `kernel.dockItems` (JSON `{ hidden: [...], order: [...] }` of node type ids), written through `settings.set` — an agent can lay the dock out the same way. "Reset to the declared layout" clears it. A hand-edited setting that is not JSON is ignored, never a broken dock.
- Switching a plugin off takes its buttons away at once and switching it on brings them back — the dock subscribes to the node-type registry (`onNodeTypesChanged`) and to `settings.changed`.
- `tests/dock.characterization.test.ts` pins that the registry yields exactly the dock the app had before (Note | Image Gen · Video Gen | Import, same commands) and greps that `DockBar.tsx` / `dockDrag.ts` hold no node entry or type literal.
