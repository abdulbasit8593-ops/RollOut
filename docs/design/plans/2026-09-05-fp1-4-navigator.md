# FP1-4 — Left dock + Navigator: implementation plan

> Working plan (session continuity). Spec: `docs/FEATURE_PACK_1_PROMPT.md` §3.4, §4 conventions,
> Phase FP1-4, ledger F10 / F11 / F12, Appendix A; ref-05 (Figma's left sidebar) as described in
> §1. **Status: BUILT 2026-09-05** (the user's go: "ok lets move on to FP1-4") — tasks 1+2 in 3472d98 (the dock, the registry, the selector, copy scopes, the commands), task 3 in 504cd44 (the Navigator panel), task 4 (docs + the three-lens review + gates) in the last commit; the as-built record is ch17's FP1-4 section.

## What the harvest found (re-verified by grep)

- **Today's "left rail" is the Lines & B-Rolls navigator toggle only** (`src/canvas/LeftRail.tsx`
  → `linesOpen` → `<LinesNav />`, a per-project-width aside listing lines/b-rolls/other media).
  The spec's "library quick-access rail … quick add to canvas, recent items" does not exist on
  the left: the canvas's Library panel (`CanvasLibPanel`, the full `LibraryView` embed with
  add-to-canvas / frame assignment) hangs off the RIGHT tools rail (`ToolsRail`, `libOpen.canvas`).
- Panels already have a registry (`registerPanel`, slot `canvas-right`, opaque components);
  the Inspector and the Terminal ride it. No `sidebarPanels` contribution exists yet.
- Selection is React Flow's `node.selected`; `canvasStore` bumps `rev` on selection and emits a
  throttled `canvas.changed` (100 ms); `view.revealNode` centres a node through
  `useApp.pendingFocus` (FlowCanvas glides to it). `displayName(node)` exists (FP1-2).
- Copy/paste: `src/canvas/clipboard.ts` captures two readings (selection, whole workflow via
  `workflowClosure`, any direction) and `canvas.pasteGraph {which}` pastes with ids remapped.
  Edge kinds are `ref` (incl. frame slots via `data.slot`), `result`, `link`, `note`.
- Free keys: Ctrl+B and `/` are unused in the fixed table (Ctrl+A/D/Z/Y/T, `?`, Tab, ±, 0 taken).
- Node-type manifests carry `ui.minimapColor` and the dock `icon` is "a lucide icon name the host
  resolves" — no resolver exists yet.

## Decisions (logged in ch17 at the end)

1. **The left dock hosts THREE panels**: **Navigator** (order 0, default), **Lines** (order 10 —
   the existing LinesNav body, so nothing is lost; `linesOpen` retires), **Library** (order 20 —
   the canvas Library embed MOVES from the right rail into the dock, per Appendix A "the library
   quick-access rail survives as the second left-dock panel" and FP1-6's "Library panel in the left
   dock (FP1-4)"). The right tools rail keeps Inspector + Terminal on the canvas host; the Documents
   host keeps its own Library button and panel untouched. `LeftRail.tsx` is deleted (grep gate).
2. **`sidebarPanels` is a registry in `src/kernel/registry/ui.ts`** beside tabs/overlays/panels
   (`registerSidebarPanel { id, title, icon, order, component, pluginId }`), exposed as
   `ctx.sidebarPanels.add` + `contributes.sidebarPanels` in the manifest — the same shape as
   every other UI contribution.
3. **Dock state lives in appStore**: `sidebarPanel: string | null` (null = collapsed; persisted
   `bcv:sidebarPanel`, default `"navigator"`) and `sidebarW` (persisted `bcv:sidebarW`, default
   280, min 220, max 60 % of the window). `libOpen.canvas` is DERIVED from it (`sidebarPanel ===
   "library"`) so the Inspector's yield rule and the Library shortcuts keep working.
4. **Commands** (all agent-visible, UI-state ones `undo: "none"`): `sidebar.setPanel {id}`,
   `sidebar.toggle {id?}` (collapse/expand; with an id: open it or collapse if it is open),
   `nav.focusNode {nodeId}` (select + centre, the `pendingFocus` path), `nav.search {query}` →
   `{nodeIds}` (a query over the selector's index), `nav.select {nodeIds, mode}`, and
   `canvas.copySelection {scope}` extended. Roster 107 → **112**. Keymap: `sidebar.toggle` =
   Ctrl+B (rebindable); `/` focuses the Navigator search only while the Navigator is open and
   focus is not in an editable; Esc clears; Up/Down/Enter/Delete are handled by the tree itself
   (focus-scoped, F12).
5. **The selector is pure** (`src/navigator/selector.ts`): `buildNavigator(nodes, edges)` →
   `{ rows, byId, index }` memoized on the nodes/edges array identities; result cards nest under
   their generator via `result` edges (Appendix A); everything else is flat in canvas array
   order. Each row carries `haystack` (lowercase: display name + prompt + type + file name).
   `searchNavigator(model, query)` tokenizes, all terms must match, returns the matching ids +
   the ancestor ids to expand. The recompute is timed; over 2 ms it logs one debug Terminal line
   (rate-limited), and the test prints the 500-node budget.
6. **Virtualization is in-house** (a 40-line windower: row height 24 px, render the visible
   window + overscan under a spacer) — `react-window` is pre-approved but a dependency for one
   list is not worth its weight; logged.
7. **Copy scopes** (`src/canvas/copyScopes.ts`, pure): `upstream` = seeds ∪ ancestors by
   reverse BFS over `ref` + `link` edges (frame slots ARE `ref` edges) AND `result` edges walked backwards (a card's producer is its ancestor — as built, logged in ch17); `upstream+results` adds
   result cards reachable from the set via `result` edges; `note` edges are never followed (F11).
   "Copy with workflow" in the UI = `upstream` (Appendix A). Paste is unchanged (ids regenerated,
   handles shared — bytes never copied).
8. **Icons**: a curated lucide map (`src/sidebar/icons.ts`) resolves manifest icon names for the
   few node types + a `Box` fallback; the whole lucide namespace is not imported (bundle).
9. **Selection sync both ways** through the store: the tree renders `node.selected` (no second
   selection model); tree clicks mutate `selected` through `nav.select` (snapshot-free — selection
   never snapshots, as on the canvas); the tree scrolls to the first selected row when the
   selection changes elsewhere.
10. Not built, by the spec: sort menus (name/type/created), other nesting categories, the "recent
    items" list the spec attributed to the rail (it never existed).

## Tasks (each ends gate-green, one commit each, `fp1-4:` prefix)

1. **Registry + left dock + commands** — `ui.ts` sidebar panels, manifest/context/host SDK,
   appStore state, `src/sidebar/{LeftDock,LinesPanel,LibraryPanel,register,icons}.tsx`,
   `src/commands/defs/sidebar.ts`, keymap entry, `LeftRail.tsx` deleted, ToolsRail/Inspector/
   shortcuts repointed. Tests: `tests/sidebar.test.ts` (registry, commands, pins).
2. **Selector + copy scopes** — `src/navigator/selector.ts`, `src/canvas/copyScopes.ts`,
   `canvas.copySelection {scope}` + `nav.search`. Tests: `tests/navigator.selector.test.ts`,
   `tests/copyScopes.test.ts`.
3. **Navigator panel** — `src/navigator/NavigatorPanel.tsx` (+ `Tree.tsx`, `windower.ts`),
   `nav.focusNode`, `nav.select`, the context menu, CSS. Tests: `tests/navigator.panel.test.ts`
   (source pins: commands only, `/` scoping, windowing threshold).
4. **Docs + review + gates** — `navigator.md`, `sidebar-and-dock.md`, inspector / media-plane /
   catalog / CHANGELOG / ch17 section + decisions / CLAUDE.md "After FP1-4" / skills (plugin-author
   recipe "add a sidebar panel"); three-lens review; `verify.sh` + build; report with the manual
   smokes (300-node canvas scrolls; search by a mid-prompt word; selection syncs both ways; the
   Lines and Library panels work inside the dock; copy with workflow → paste).
