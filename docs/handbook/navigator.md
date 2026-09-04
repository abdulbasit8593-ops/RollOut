---
name: bcv-handbook-navigator
description: The Navigator of B-Roll Canvas (FP1-4) — the left-dock panel that lists the project's canvases and the open canvas's nodes as a tree (result cards under their generator), search by any word of a prompt, selection mirrored both ways with the canvas, keyboard and context menu, copy scopes ("copy with workflow"), the nav.* commands, the selector's 2 ms budget and the in-house windowing; use when finding nodes, wiring selection, or extending the tree.
---

# The Navigator (FP1-4)

**In one sentence:** the Navigator is the first panel of the left dock — it shows *where you are* (the project, the canvases) and *what is on the open canvas* (every node, as a tree you can search, select from and act on), and it always agrees with the canvas because both read the same store.

## Words first

- **Left dock** — the icon strip on the left of the canvas plus one open panel (see `sidebar-and-dock.md`). The Navigator is its first panel; Ctrl+B collapses the dock.
- **Row** — one line of the tree = one node. A row shows a chevron (when it has children), a colour dot (the node type's minimap colour from its manifest), a small icon (a wand for generators, an image or a film icon for media — decided from the manifest, never a type name typed in code), the **display name**, and a **status dot** for result cards.
- **Display name** — the one derived name (`displayName(node)`, FP1-2): your override, else the prompt's first words, else "parent · n", the file name, a note's first line. An *empty* generator ("Untitled image generator") is drawn muted.
- **Nesting** — a result card sits under the generator that made it (the `result` edge; a card whose generator is gone sits at the top level). Everything else is flat, in the order the canvas array holds them — stable, no sorting this phase.
- **Selector** — `src/navigator/selector.ts`, the pure function that turns nodes + edges into rows. *Derived view*: nothing is stored twice; *memoized*: the same arrays give the same model object back without recomputing; *event-driven*: the panel asks again only when the store changed (React re-renders it), never on a timer.
- **Haystack** — each row's lowercase search text, built once by the selector: display name + prompt + type + file name + note text. The search runs over these strings, never over the screen.

## What you see

- **Header:** the project name with a chevron — click it for a menu of your projects (`project.enter`) and "Back to projects…" (`project.leave`); under it the open canvas's name.
- **Canvases:** the project's canvases in tab order; the open one highlighted. The magnifier filters the list; **+** makes a new canvas (`workspace.createCanvas`); click one to open it (`workspace.switchCanvas`); right-click the *open* one for Rename (inline — `workspace.renameCanvas`), Duplicate, Delete (safe: its nodes move to the neighbour first; purge: with its Library items). Only the open canvas can be renamed, duplicated or deleted, because those commands act on the open canvas — right-click another one and you get "Open".
- **Nodes:** the search box, a count, then the tree. Type any words: every word must appear somewhere in a row's haystack (any order, any case) — "drone harbour" finds the generator whose *prompt* says "sunset over the drone harbour" and every card it made (their derived names carry the prompt words). Matches are highlighted; a matching card shows its generator above it so the tree still reads. The search waits 60 ms after you stop typing (F10). **`/`** puts the caret in the box from anywhere on the canvas view (unless you are already typing somewhere); **Esc** clears it.

## Selection, both ways

The tree does not keep its own selection. Rows draw `node.selected` from the canvas store, and every click is a command that changes that store:

| Gesture | Command |
| --- | --- |
| click | `nav.focusNode {nodeId}` — select just this node and glide the canvas to it |
| Ctrl-click | `nav.select {nodeIds, mode: "toggle"}` |
| Shift-click | `nav.select {nodeIds: the range, mode: "add"}` |
| ↑ / ↓ (tree focused) | `nav.select` the neighbour (replace) |
| Enter | `nav.focusNode` on the focused row |
| ← / → | collapse / expand the focused generator |
| Delete / Backspace | `canvas.deleteSelection` |
| right-click | Reveal on canvas · Rename (inline → `node.rename`) · Copy · Copy with workflow · Copy with workflow + results · Paste · Delete |

Select something on the canvas (or let an agent run `nav.select`) and the tree scrolls to it, uncollapsing its generator if it was folded. Selection never makes an undo step — on the canvas or here.

The tree handles its own keys and stops them there (F12): with the tree focused, Delete deletes the selection once, not twice (the fixed Delete / Backspace and the rebindable "Canvas · delete selection" key both count); the search key is the rebindable **"Navigator · focus the node search"** (default `/`, in Settings → Shortcuts and the `?` cheat sheet), scoped to "not typing in an editable, no overlay open"; the fixed table's `?` (Shift+/) is untouched. The type icon next to the colour dot is chosen from the node's *kind* (generator / note / image / video, the last two decided by `mediaTypeOf` from the manifest); manifest-declared icons arrive with FP1-5's dock items.

## Copy scopes ("copy with workflow")

`canvas.copySelection {scope}` decides what travels with a copy (`src/canvas/copyScopes.ts`, pure):

| scope | what is copied |
| --- | --- |
| `nodes` (default; Ctrl+C) | exactly the selected nodes |
| `upstream` — **Copy with workflow** | the selection plus every *ancestor*: what feeds it, found by walking edges backwards — reference edges, frame slots (they are reference edges with a slot), link edges, and the `result` edge from a card back to the generator that made it (a card cannot be re-made without its generator) |
| `upstream+results` | `upstream` plus every result card made by anything in the set (walking `result` edges forwards) |

Sticky-note edges (`note`) are never followed — a note pinned to a card is commentary, not lineage (F11). Paste is unchanged: fresh ids, links to owners that came along are remapped, and pasted cards **share** their media (the same blob keys) — bytes are never copied. The whole connected workflow is still captured alongside, so Ctrl+V can still offer "paste selection" vs "paste whole workflow" when they differ.

## Commands (all agent-visible; `docs/handbook/command-catalog.md`)

| Command | What |
| --- | --- |
| `nav.search {query}` → `{nodeIds}` | the search box as a query — an agent finds nodes by a prompt word |
| `nav.select {nodeIds, mode}` | replace / add / toggle the canvas selection; NOT_FOUND for a ghost id |
| `nav.focusNode {nodeId}` | select + glide (the `pendingFocus` door `view.revealNode` also uses) |
| `sidebar.setPanel {id}` / `sidebar.toggle {id?}` | which dock panel is open (see `sidebar-and-dock.md`) |
| `canvas.copySelection {scope}` | the copy scopes above |

## Budgets and size

- **Selector: ≤ 2 ms at 500 nodes** (spec §4). `model.ms` records every build; the panel writes one debug line to the Terminal when a build passes the budget (rate-limited); `tests/navigator.selector.test.ts` builds 600 nodes and prints the cost.
- **Windowing:** past 200 visible rows the tree renders only the rows on screen (plus a band above and below) between two spacers, so a thousand rows scroll like ten (`src/navigator/windower.ts`, 24 px rows). It is in-house: `react-window` was pre-approved, but a dependency for one fixed-height list is not worth its weight.

## Honest limits (today)

- No sort menu (name / type / created) — canvas array order only, by the spec.
- Only result cards nest; other groupings are later.
- Rename, duplicate and delete act on the *open* canvas only (the `workspace.*` commands are open-canvas commands).
- The tree is one level deep by design (generator → cards); a plugin node type that wants children of its own needs a later pack.
