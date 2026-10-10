---
name: bcv-handbook-navigator
description: The Navigator of B-Roll Canvas — the left-dock panel that lists the project's canvases and the open canvas's nodes as a tree (result cards under their generator), search by any word of a prompt, selection mirrored both ways with the canvas, keyboard and context menu, copy scopes ("copy with workflow"), the nav.* commands, the selector's 2 ms budget and the in-house windowing; use when finding nodes, wiring selection, or extending the tree.
---

# The Navigator

## Purpose

The Navigator is the first panel of the left dock. It shows *where you are* (the project and its canvases) and *what is on the open canvas* (every node, as a tree you can search, select from and act on). A canvas with a hundred cards is hard to read as pictures; the same hundred as named rows with a search box is not.

We want the tree to always agree with the canvas without a second copy of the truth. So the Navigator is a **derived view**: a pure function turns the canvas store's nodes and edges into rows, and the panel never writes the store. Every gesture in the tree — a click, an arrow key, a rename, a delete — is a command on the same bus the canvas uses (I18). Selection flows both ways because both surfaces read one `selected` flag.

We also want it to stay fast on a big canvas. The selector is memoized (the same arrays give the same model back), its cost is measured against a 2 ms budget, the search runs over precomputed lowercase text rather than over React, and past 200 visible rows the tree renders only what is on screen.

## Words first

- **Left dock** — the icon strip on the left of the canvas plus one open panel (see [sidebar-and-dock.md](sidebar-and-dock.md)). The Navigator is its first panel; Ctrl+B collapses the dock.
- **Row** — one line of the tree = one node. A row shows a chevron (when it has children), a colour dot (the node type's minimap colour from its manifest), a small icon (a wand for generators, an image or a film icon for media, a note icon for text labels — the kind decided from the manifest's category (`notes`) and `mediaTypeOf`, never from a type name typed in code), the **display name**, and a **status dot** when the card needs attention — the node status standard: a row whose type shows a status (its manifest's `ui.status`; until a type declares one, media and result cards and types with an executor) subscribes to its ONE node's run (`useNodeStatus`) and draws the presentation's tone — live runs and problems (queued, running, failed, cancelled, interrupted) in `problems` mode, idle and done hidden. The dot never animates; a row carries the node's `lastRun` (node data holds no status word).
- **Display name** — the one derived name (`displayName(node)`, `src/canvas/displayName.ts`): your override, else the prompt's first words, else "parent · n", the file name, a text label's first line ("Untitled text" while empty). An *empty* generator ("Untitled image generator") is drawn muted.
- **Nesting** — a result card sits under the generator that made it (the `result` edge, else `data.genId` when that node is a generator; a card whose generator is gone sits at the top level). Only generators parent, so the tree is one level deep. Everything else is flat, in the order the canvas array holds them — stable, no sorting.
- **Selector** — `src/navigator/selector.ts`, the pure function `buildNavigator(nodes, edges)` that turns nodes + edges into rows. *Derived view*: nothing is stored twice; *memoized*: the same arrays give the same model object back without recomputing (a WeakMap on the nodes array plus an edges identity check); *event-driven*: the panel reads it through the graph index's `useNavigatorModel()` (`src/state/useCanvasIndex.ts`), which builds it once per STRUCTURE change (a card added, removed, re-wired or its data edited) — never per drag frame, per selection click or on a timer.
- **Haystack** — each row's lowercase search text, built once by the selector: display name + prompt + type + file name + a label's text. The search runs over these strings, never over the screen.

## What you see

- **Header:** the project name with a chevron — click it for a menu of your projects (`project.enter`) and "Back to projects…" (`project.leave`); under it the open canvas's name.
- **Canvases:** the project's canvases in tab order; the open one highlighted. The magnifier filters the list; **+** makes a new canvas (`workspace.createCanvas`); click one to open it (`workspace.switchCanvas`); right-click the *open* one for Rename (inline — `workspace.renameCanvas`), Duplicate (`workspace.duplicateCanvas`), Delete… (`workspace.deleteCanvas` — safe: its nodes move to the neighbour first; purge: with its Library items). Only the open canvas can be renamed, duplicated or deleted, because those commands act on the open canvas — right-click another one and you get "Open".
- **Nodes:** the search box, a count, then the tree. Type any words: every word must appear somewhere in a row's haystack (any order, any case) — "drone harbour" finds the generator whose *prompt* says "sunset over the drone harbour" and every card it made (their derived names carry the prompt words). Matches are highlighted (`src/navigator/highlight.ts`); a matching card shows its generator above it so the tree still reads. The search waits 60 ms after you stop typing — never at keystroke rate. **`/`** puts the caret in the box from anywhere on the canvas view (unless you are already typing somewhere); **Esc** clears it.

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
| double-click | rename inline (`node.rename` on Enter) |
| right-click | Reveal on canvas · Rename (inline → `node.rename`) · Copy · Copy with workflow · Copy with workflow + results (`canvas.copySelection`) · Paste (`canvas.pasteGraph`) · Delete |

Select something on the canvas (or let an agent run `nav.select`) and the tree scrolls to it, uncollapsing its generator if it was folded (`selectionSyncPlan`). A selection made *in the tree* does not yank the tree back to the first selected row. Selection never makes an undo step — on the canvas or here.

The panel is a **key surface** of the key router (`data-surface="navigator"`, extending the canvas): after a click in it, the canvas's keys still work. The tree keeps only its own widget keys (Up / Down / Home / End move the selection, Left / Right fold, Enter centres, Esc leaves the tree); Delete and Backspace are not the tree's — they reach the canvas's delete binding through the surface's chain, so the selection is deleted once (the fixed Delete / Backspace and the rebindable "Canvas · delete selection" key both count). The search key is the rebindable **"Navigator · focus the node search"** (`nav.focusSearch`, default `/`), a binding of the canvas TAB (`tab:canvas`, `src/shortcuts/coreSurfaces.ts`) that acts on the mounted field through `src/navigator/searchHandle.ts`: it answers only while the panel is open, never inside a text field and never under a modal (the router's rules), and it works after a click anywhere on the canvas tab, the strip under the canvas included. The fixed table's `?` (Shift+/) is untouched.

## Copy scopes ("copy with workflow")

`canvas.copySelection {scope}` decides what travels with a copy (`src/canvas/copyScopes.ts`, pure):

| scope | what is copied |
| --- | --- |
| `nodes` (default; Ctrl+C) | exactly the selected nodes |
| `upstream` — **Copy with workflow** | the selection plus every *ancestor*: what feeds it, found by walking edges backwards — reference edges, frame slots (they are reference edges with a slot), link edges, and the `result` edge from a card back to the generator that made it (a card cannot be re-made without its generator) |
| `upstream+results` | `upstream` plus every result card made by anything in the set (walking `result` edges forwards) |

Edges of kind `note` are never followed (an installed plugin's annotation arrows; no bundled card has an annotation port, and a text label has no ports at all) — a note on a card is commentary, not lineage. Paste is unchanged by the scope: fresh ids, links to owners that came along are remapped, and pasted cards **share** their media (the same blob keys) — bytes are never copied. The whole connected workflow is captured alongside, so Ctrl+V can offer "paste selection" versus "paste whole workflow" when they differ (`canvas.pasteGraph {which}`).

## Commands (all agent-visible; [command-catalog.md](command-catalog.md))

| Command | What |
| --- | --- |
| `nav.search {query}` → `{nodeIds}` | the search box as a query — an agent finds nodes by a prompt word; the ids come back in tree order |
| `nav.select {nodeIds, mode}` | replace / add / toggle the canvas selection; NOT_FOUND for a ghost id; never undoable |
| `nav.focusNode {nodeId}` | select + glide (the `pendingFocus` door `view.revealNode` also uses) |
| `sidebar.setPanel {id}` / `sidebar.toggle {id?}` | which dock panel is open (see [sidebar-and-dock.md](sidebar-and-dock.md)) |
| `canvas.copySelection {scope}` | the copy scopes above |

## Budgets and size

- **Selector: ≤ 2 ms at 500 nodes.** `model.ms` records every build; the panel writes one debug line to the Terminal (tag `navigator`) when a build passes the budget (rate-limited to one per five seconds); `tests/navigator.selector.test.ts` builds 600 nodes and prints the cost.
- **Windowing:** past 200 visible rows (`WINDOW_THRESHOLD`) the tree renders only the rows on screen plus a band of 8 above and below (`OVERSCAN`) between two spacers, so a thousand rows scroll like ten (`src/navigator/windower.ts`, 24 px rows). It is in-house: a dependency for one fixed-height list is not worth its weight.
- **The model follows structure only and rows are memoized**: a canvas drag re-renders neither the panel nor its rows; a selection click re-renders the panel (the selection is the index's `selectedKey`) and only the rows whose dot changed.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| The Navigator is a DERIVED view: a pure, memoized selector builds rows + haystacks; the panel never writes the store | one source of truth; the tree cannot disagree with the canvas | a tree with its own selection or its own node list |
| Every gesture is a command (`nav.focusNode`, `nav.select`, `node.rename`, `canvas.*`) | I18 — an agent can do what a user does in the tree | store writes from the panel |
| A click is `nav.focusNode` (select + glide); Up / Down only select | browsing with arrow keys must not make the canvas jump | click = select only; centring on arrow keys |
| Selection never snapshots — on the canvas or in the tree | selecting is not an edit; an undo step per click would bury real edits | a snapshot per selection change |
| The model is built once per structure change by the graph index (`useNavigatorModel`, keyed on `structureVersion`), never throttled on `canvas.changed` | a drag frame or a selection click cannot change a row, and the index already classifies every store write, so no second cache is needed; a build costs about 1 ms at 600 nodes | rebuilding on every store write; a cache keyed on `rev`; a worker |
| The budget instrument is `model.ms` + a rate-limited Terminal debug line past 2 ms + the test's printed figure — no Processes counter | the Processes cards are media / runs / workers instruments; a navigator number on a media card would mislead | a new Processes card for one number |
| The search is debounced 60 ms and runs over precomputed haystacks | never search at keystroke rate; nothing is escaped or rebuilt per keystroke | searching the rendered rows |
| Only generators parent; the tree is one level deep; a `genId` pointing at a non-generator leaves the row at the top level | a row must never vanish under a parent that is never emitted | deeper nesting; trusting `genId` blindly |
| Children always follow their parent in the output, whatever the array order | a parent listed after its child in the canvas array must still read as a tree | emitting rows in raw array order |
| A selection made elsewhere scrolls the tree to it and expands the parent; a selection made in the tree does not yank the tree | a collapse the user just made must stick; browsing must not fight the user | syncing on every list change |
| Windowing is in-house past 200 rows (24 px rows, an 8-row overscan) | rows are a fixed height, so "which rows are on screen" is arithmetic; a dependency for one list is not worth its weight | `react-window` |
| Rows are memoized components | a selection click re-renders the panel; only the rows whose data or selection changed may re-render | re-rendering the whole tree per click |
| `/` focuses the search only outside editables, with no overlay open and the canvas view shown; the tree handles its own arrows / Enter / Delete and stops propagation | a global `/` would steal the slash from every text field; Delete must not fire twice | a global `/`; letting keys bubble to the canvas |
| Copy scopes walk `ref` / `link` / `result` edges backwards and never `note` edges | a card cannot be re-made without its generator; a note is commentary, not lineage | following every edge kind |
| Paste shares media (the same blob keys) — bytes are never copied | media moves as handles; a copy of a card is a copy of a reference | duplicating blobs on paste |
| Rename / Duplicate / Delete are offered only for the OPEN canvas; another canvas gets "Open" | the `workspace.*` commands act on the open canvas by contract | a `canvasId` parameter on every workspace command |
| The type icon is chosen from the node's kind (category + `mediaTypeOf`), never from a type name | a plugin's node type gets an icon with no code in the Navigator | icons keyed by type id |
| Class names are `navp-*`; only the shared row classes are reused | the Documents tab's own navigator owns `.nav-head` / `.nav-section` | reusing every `nav-*` class (two panels styling each other) |

## Honest limits

- No sort menu (name / type / created) — canvas array order only.
- Only result cards nest; other groupings do not exist.
- Rename, duplicate and delete act on the *open* canvas only (the `workspace.*` commands are open-canvas commands).
- The tree is one level deep by design (generator → cards); a plugin node type cannot declare children of its own.
