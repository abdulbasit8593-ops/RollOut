---
name: bcv-handbook-command-catalog
description: Every command registered by the B-Roll Canvas core (Phase 2), grouped by namespace, with its parameters, undo mode, availability and agent visibility; use to find the exact command name and params before dispatching or when writing a plugin that calls the app.
---

# Command catalog (core, Phase 2)

Generated from the live registry (`commands.list` / `describeCommand`); the drift test `tests/commandCatalog.test.ts` fails when a registered command is missing here. A trailing `?` marks an optional parameter. **Undo**: `internal` = the body takes its own snapshot (one Ctrl+Z), `none` = never snapshots. **Available**: `canvasOpen` needs a project AND a canvas, `projectOpen` a project, `always` also works on the project gate. **Agent**: exposed through `commands.list` and the MCP gateway (Phase 10). Destructive commands (`workspace.deleteCanvas`, `project.delete`) keep a required parameter on purpose, so the palette never runs them from a bare Enter.

## `canvas.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `canvas.addGenerator` | `kind` `pos?` | internal | canvasOpen | yes | Add an image or video generator card. |
| `canvas.addTextNote` | `pos?` | internal | canvasOpen | yes | Add a sticky note; connect it to any node to attach information. |
| `canvas.appendPrompts` | `genIds` `text` | internal | canvasOpen | yes | Append text to the end of every listed generator's prompt (one undo step). |
| `canvas.clearSelection` | — | none | canvasOpen | yes | Deselect every node and edge. |
| `canvas.commitPrompt` | `nodeId` `prompt` | internal | canvasOpen | yes | Replace a generator's prompt (one undo step when it actually changed). |
| `canvas.connect` | `source` `target` `sourceHandle?` `targetHandle?` | internal | canvasOpen | yes | Draw an edge between two handles. The registry's wiring rules decide (nodes.describe lists every port and rule); an illegal pair or a duplicate is REJECTED with the reason. |
| `canvas.copySelection` | `scope?` | none | canvasOpen | yes | Copy the selection to the in-app clipboard. scope: nodes = exactly the selected nodes (default); upstream = plus every input they depend on (references, frames, the generator behind a result card — 'copy with workflow'); upstream+results = plus the result cards those nodes made. The whole connected workflow is captured alongside for the paste menu. Bytes are never copied — pasted cards share their media. |
| `canvas.deleteEdge` | `edgeId` | internal | canvasOpen | yes | Remove one edge by id. |
| `canvas.deleteNodes` | `nodeIds` | internal | canvasOpen | yes | Delete the given nodes and every edge touching them. |
| `canvas.deleteSelection` | — | internal | canvasOpen | no | Delete the selected nodes and edges. |
| `canvas.duplicateSelection` | `nodeIds?` | internal | canvasOpen | yes | Clone the selected nodes (and the edges between them) 28 px down-right. |
| `canvas.importViaPicker` | `originClient?` | internal | canvasOpen | no | Open the native file picker and add the chosen media to the canvas. |
| `canvas.ingestFiles` | `files` `origin?` | internal | canvasOpen | yes | Place media files on the canvas as asset cards; they are probed in the background. Use when you already have paths — humans drop files or use Import. |
| `canvas.pasteGraph` | `which?` `at?` | internal | canvasOpen | yes | Paste the copied selection or its whole workflow at a flow position, with fresh ids. |
| `canvas.redo` | — | none | canvasOpen | yes | Redo the most recently undone snapshot. |
| `canvas.renameNode` | `nodeId` `name` | internal | canvasOpen | yes | Rename a card; its Library twin (libraryItemId) is renamed too. Since FP1-2 the same body as node.rename (one undo step when it changed) — prefer node.rename, which also clears an override. |
| `canvas.selectAll` | — | none | canvasOpen | yes | Select every node and edge. |
| `canvas.setNodeParams` | `nodeIds` `patch` | none | canvasOpen | yes | Change generator settings (model, aspect, batch, video model, mode, duration), a note's text or a card's name. Not undoable — matches the settings pills. |
| `canvas.undo` | — | none | canvasOpen | yes | Undo the most recent snapshot on this canvas (last-in-first-out). |

## `gen.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `gen.addReferenceUploads` | `genId` | internal | canvasOpen | no | Open the native picker and wire the chosen images (or videos, when the model allows) into a generator as references. |
| `gen.assignFrame` | `sourceId` `slot` | internal | canvasOpen | yes | Use an image already on the canvas as the first or last frame of every SELECTED video generator (each gets its own clone of the image). Select the generators first. |
| `gen.assignFrameFromSpec` | `spec` `slot` | internal | canvasOpen | yes | Use an image that may not be on the canvas (a Library item, a file) as the first/last frame — or an ingredient — of every SELECTED video generator. Select the generators first. |
| `gen.collapseRefs` | `genId` | none | canvasOpen | yes | Pile a generator's unliked ingredient references (frame slots and liked ones stay). |
| `gen.deleteUnpicked` | `genId` `batchId` | internal | canvasOpen | yes | Delete every result of a batch that is not picked (one undo step). |
| `gen.expandBatch` | `genId` `batchId` | none | canvasOpen | yes | Spread a whole result batch into a column. |
| `gen.expandRefs` | `genId` | none | canvasOpen | yes | Spread a generator's reference pile into a column. |
| `gen.rerun` | `nodeId` | internal | canvasOpen | yes | Run a result card's RECORDED settings again (Phase 12 provenance — the card, not the generator's possibly-changed data). Reuses the original generator when its settings still match (its CURRENT batch applies); otherwise seeds a fresh one near the card with batch 1 and NO reference edges — undoing that path takes two steps (cards, then generator), mirroring the manual add+run flow. Old video cards without recorded aspect/mode fall back to defaults, narrated. |
| `gen.expandStack` | `nodeId` | none | canvasOpen | yes | Spread the pile this card sits in (a reference pile or a result batch). |
| `gen.newGeneratorFrom` | `sourceId` `kind` | internal | canvasOpen | yes | Add a generator to the right of an image or video card, wired to it as a reference (image → first frame for video generators). |
| `gen.rearrange` | `nodeIds?` | internal | canvasOpen | yes | Auto-arrange generators, references and results: the given nodes, else the selection, else the whole canvas (one undo step). |
| `gen.recollapseBatch` | `genId` `batchId` | none | canvasOpen | yes | Pile the unpicked results of a batch back up. |
| `gen.run` | `genId` | internal | canvasOpen | yes | Run a generator: N result cards appear at once (queued), then the jobs fill them in. Returns as soon as the cards exist; watch node statuses for progress. A plugin node type with an executor runs through the plugin host instead (a run under the plugin's id). |
| `gen.setFrameUpload` | `genId` `slot` | internal | canvasOpen | no | Open the native picker and put the chosen image into a video generator's first or last frame slot. |
| `gen.spawnFrameGenerators` | `imageIds` `slot` | internal | canvasOpen | yes | For each image, add a video generator to its right with that image as the first or last frame. |
| `gen.spawnIngredientGenerators` | `imageIds` `kind` `mode` | internal | canvasOpen | yes | Add a generator fed by the images as ingredients — one generator for all of them, or one per image. |
| `gen.toggleLike` | `nodeId` | none | canvasOpen | yes | Toggle the heart on a card; liked cards never pile up on Rearrange. |
| `gen.togglePick` | `nodeId` | none | canvasOpen | yes | Toggle a result card as a keeper; the rest of its batch piles up. |

## `run.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `run.cancel` | `runId?`, `nodeId?` (exactly one) | none | projectOpen | yes | Stop one queued or running job: by runId (Processes tab, getRuns) or by nodeId (a result card — its newest active run; answers cancelled: 0 when the card already finished). The card turns cancelled (calm, not an error); the provider may still finish server-side. |
| `run.cancelAll` | — | none | projectOpen | yes | Stop every queued or running generation at once (ingest probes are not cancellable and are left alone). Returns the run ids asked to stop. |
| `run.show` | `runId` | none | projectOpen | yes | Open the Processes tab pointed at one run — live (active/recent) or from the durable history tail (the last 2000 finished runs of this project). Cards carry their runId since Phase 12 (the card menu's Show run). |

## `workspace.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `workspace.createCanvas` | — | none | projectOpen | yes | Create an empty canvas in the open project and switch to it. |
| `workspace.cycleCanvas` | `dir` | none | projectOpen | yes | Open the next (1) or previous (-1) canvas, wrapping around. |
| `workspace.deleteCanvas` | `mode` | none | canvasOpen | yes | Delete the open canvas. mode safe: first move its nodes and edges onto the neighbouring canvas of this project and re-file its Library clips there (refused when the project has only this canvas). mode purge: delete it together with its Library items. Destructive and NOT undoable — the neighbour is edited in storage while closed, and opening a canvas clears undo history. |
| `workspace.duplicateCanvas` | — | none | canvasOpen | yes | Copy the open canvas (nodes, edges, viewport) into a new canvas right after it and open the copy. |
| `workspace.jumpToCanvas` | `index` | none | projectOpen | yes | Open the N-th canvas of the tab strip (1-based). |
| `workspace.list` | — | none | projectOpen | yes | The canvases of the open project in tab order, plus which one is open. |
| `workspace.renameCanvas` | `name` | none | canvasOpen | yes | Rename the open canvas (saved immediately; not undoable). |
| `workspace.switchCanvas` | `canvasId` | none | projectOpen | yes | Open another canvas of this project (the current one autosaves first). Undo history does not carry across canvases. |

## `project.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `project.create` | `name` `category` | none | always | yes | Create a project (does not open it — call project.enter next). Only the enabled categories are accepted. |
| `project.delete` | `projectId` | none | always | yes | Delete a project AND its canvases and documents. Destructive; not undoable. |
| `project.enter` | `projectId` | none | always | yes | Open a project: its last canvas loads (or a first one is created) and the Canvas tab shows. |
| `project.leave` | — | none | projectOpen | yes | Autosave and return to the project gate. |

## `view.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `view.fitAll` | — | none | canvasOpen | yes | Zoom and pan so every node is visible. |
| `view.set` | `view` | none | projectOpen | yes | Switch the visible tab by id: canvas, docs (Documents), library, prompts, processes (runs, queue, cancel), settings — or a tab a plugin contributed (the registry decides; an unknown id is NOT_FOUND). |
| `view.revealNode` | `nodeId` | none | canvasOpen | yes | Switch to the Canvas tab and center + select the node with this id (Studio pool entries, run records and clickable Terminal lines all point at cards this way). NOT_FOUND when the id is not on the open canvas. |
| `view.zoomIn` | — | none | canvasOpen | yes | Zoom the canvas in one step. |
| `view.zoomOut` | — | none | canvasOpen | yes | Zoom the canvas out one step. |
| `view.zoomTo` | `zoom?` | none | canvasOpen | yes | Set the zoom factor (1 = 100%). |
| `view.zoomToSelection` | — | none | canvasOpen | yes | Zoom to the selected nodes; fits everything when nothing is selected. |

## `tool.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `tool.set` | `tool` | none | canvasOpen | yes | Choose the cursor tool: select (box-select, drag nodes) or hand (pan). |

## `help.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `help.toggleCheatsheet` | `open?` | none | projectOpen | no | Show or hide the keyboard cheatsheet overlay (mounted inside a project). |
| `help.togglePalette` | `open?` | none | always | no | Show or hide the Ctrl+K command palette. |

## `terminal.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `terminal.clear` *(plugin: terminal)* | — | none | always | yes | Drop every Terminal entry (the kernel action log is kept). |
| `terminal.toggle` *(plugin: terminal)* | `open?` | none | always | yes | Open or close the Terminal panel. |
| `terminal.setChannel` *(plugin: terminal)* | `channel` | none | always | yes | Show only the lines of one plugin (its id), the kernel and app lines (core), or everything (all). |

## `library.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `library.addItemToCanvas` *(plugin: library)* | `itemId` | internal | canvasOpen | yes | Drop a Library clip or image onto the open canvas at the screen centre as a ready asset card that remembers its Library twin. |
| `library.assignItemFrame` *(plugin: library)* | `itemId` `slot` | internal | canvasOpen | yes | Use a Library image as the first/last frame — or an ingredient — of every SELECTED video generator. Select the generators first. |
| `library.screenshotToCanvas` *(plugin: library)* | `itemId` `sourceItemId` `name` `width` `height` | internal | canvasOpen | no | After a screenshot was taken from a clip and ingested into the Library, place it as an image card in the row to the right of that clip on the open canvas. nodeId is null when the clip is not on this canvas. |
| `library.sendNodeToLibrary` *(plugin: library)* | `nodeId` | none | canvasOpen | yes | File a ready media card — a generated clip or image, an uploaded video or image — into the Library under a Canvas · <name> root (one identity per bytes, whichever door). The Inspector's Details tab offers it for anything not in the Library yet. |
| `library.setItemEdit` *(plugin: library)* | `itemId` `inSec` `outSec` `speed?` | none | always | yes | Set the playable window (In/Out, seconds of the original clip) and the speed of ONE Library video — non-destructive metadata the preview and Export B-Rolls honour. The whole clip at 1× clears the edit. Not undoable — the Library keeps no history. |
| `library.setItemMeta` *(plugin: library)* | `itemId` `patch` | none | always | yes | Change the name, description, categories, tags, stars or colour label of ONE Library item — only the fields given change. Not undoable — the Library keeps no history. |

## `prompts.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `prompts.pickForGenerator` *(plugin: prompts)* | `genId` `text` | internal | canvasOpen | yes | Replace a generator's prompt with the given text (one undo step). |
| `prompts.openPicker` *(plugin: prompts)* | `genId` `kind` \| `mp` `kind` | none | projectOpen | no | Open the prompt picker for a generator ({ genId, kind }) or a document master prompt ({ mp: { docId, mpId }, kind }); the pick is applied through prompts.pickForGenerator or docs.setMasterPromptText. |
| `prompts.closePicker` *(plugin: prompts)* | — | none | always | no | Dismiss the prompt picker without picking. |
| `prompts.sendImageToCanvas` *(plugin: prompts)* | `promptId` `imageId` `versionId?` | internal | canvasOpen | yes | Drop one of a prompt's example images onto the open canvas as a ready image card, then show the Canvas tab. |

## `docs.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `docs.setMasterPromptText` | `docId` `mpId` `text` | none | projectOpen | yes | Replace the text of one master prompt of a document — what the prompt picker does for a document. Not undoable, like typing in the field. |
| `docs.printJson` | `docId?` | none | projectOpen | yes | Write the selected document (or the one named) as JSON into the Terminal and return it — what the Terminal's Doc JSON button does. |
| `docs.buildCanvases` | `docId` | internal | projectOpen | yes | Create or refresh the UGC and B-Rolls canvases of a script document in the open project. Canvases that are not open are edited in storage (not undoable); the open one is edited live. |

FP2-2 — the Documents tab as commands (every one `undo: none` — the docs store keeps no history; `docId` defaults to the selected document):

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `docs.list` | — | none | projectOpen | yes | The documents of the open project: id, name and counts. A project has one script document. |
| `docs.get` | `docId?` | none | projectOpen | yes | The whole script with every id an agent needs: groups (hooks / paragraphs), lines with their H1-L2 index, text, duration, model, extra words, and each B-roll mark with its character range and assigned clip. |
| `docs.create` | `name?` | none | projectOpen | yes | Start the project's script document (empty; add groups and lines next). Refuses when the project already has one. |
| `docs.importText` | `name` `text` | none | projectOpen | yes | Replace the project document's content with this text — one paragraph per line; HOOK / BODY headers become the structure, as a .txt upload does. |
| `docs.rename` | `docId?` `name` | none | projectOpen | yes | Set the document's name. |
| `docs.setWordRange` | `docId?` `wordMin` `wordMax` | none | projectOpen | yes | The two-way word slider: lines over wordMin turn orange, over wordMax red. |
| `docs.addGroup` | `docId?` `kind` | none | projectOpen | yes | Append an empty group (a hook or a paragraph block) to the document and focus it. |
| `docs.deleteGroup` | `docId?` `groupId` | none | projectOpen | yes | Remove a group with every line in it. |
| `docs.addLine` | `docId?` `groupId` `text` | none | projectOpen | yes | Append one line of script to a group. |
| `docs.deleteLine` | `docId?` `lineId` | none | projectOpen | yes | Remove one line (and its B-roll marks). |
| `docs.setLineText` | `docId?` `lineId` `text` | none | projectOpen | yes | Replace the text of a line; its B-roll marks are re-found by their words. |
| `docs.splitLine` | `docId?` `lineId` `offset` | none | projectOpen | yes | Cut a line in two at a character offset (Enter in the editor). |
| `docs.mergeLine` | `docId?` `lineId` `direction` | none | projectOpen | yes | Join a line with the previous (up) or the next (down) one. |
| `docs.markBroll` | `docId?` `lineId` `text?` `occurrence?` `start?` `end?` | none | projectOpen | yes | Highlight a stretch of a line as a B-roll — name the TEXT or give offsets; refuses an overlap. |
| `docs.unmarkBroll` | `docId?` `lineId` `markId` | none | projectOpen | yes | Un-highlight a B-roll mark (its assigned clip goes with it). |
| `docs.assignClip` | `docId?` `lineId` `markId` `itemId` | none | projectOpen | yes | Attach a Library item (by id) to a B-roll mark; null clears it. |
| `docs.setActiveBroll` | `lineId` `markId?` | none | projectOpen | yes | Make one B-roll mark the Library panel's target and reveal its line; a null lineId clears it. |
| `docs.setLineDuration` | `docId?` `lineId` `durationSec` | none | projectOpen | yes | The seconds this line's clip should run — one of its model's options. |
| `docs.setLineModel` | `docId?` `lineId` `model` | none | projectOpen | yes | Which video model the line is meant for (veo-3.1 or omni). |
| `docs.addExtra` | `docId?` `lineId` `side` `word` | none | projectOpen | yes | Attach an extra word before (left) or after (right) a line. |
| `docs.removeExtra` | `docId?` `lineId` `side` `word?` `at?` | none | projectOpen | yes | Drop one extra word from a line, by word or position. |
| `docs.addMasterPrompt` | `docId?` `name?` `text?` `voice?` | none | projectOpen | yes | Add a master prompt to the document and open it. |
| `docs.setMasterPrompt` | `docId?` `mpId` `patch` | none | projectOpen | yes | Change a master prompt's name, text or voice — only the fields given change. |
| `docs.deleteMasterPrompt` | `docId?` `mpId` | none | projectOpen | yes | Remove a master prompt from the document. |
| `docs.focusGroup` | `groupId` | none | projectOpen | yes | Scroll the Documents tab to a hook or paragraph and highlight it. |
| `docs.delete` | `docId` | none | projectOpen | no | Delete the document — a user's decision: UI only. |
| `docs.aiStructure` | `docId?` | none | projectOpen | no | Ask the OpenRouter model to split the script into hooks and paragraphs (spends the key: UI only). |
| `docs.exportJson` | `docId?` | none | projectOpen | no | Download the document as a JSON file; agents read docs.get instead. |

## `docsHub.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `docsHub.search` *(plugin: docs-hub)* | `query` `limit?` | none | always | yes | Search every indexed document — the kernel handbook plus each enabled plugin's docs — over titles, frontmatter descriptions, headings and bodies. |
| `docsHub.open` *(plugin: docs-hub)* | `id` `slug?` | none | always | yes | Show one document in the Docs Hub tab; with a slug it scrolls to that heading. Ids come from docsHub.search. |
| `docsHub.reindex` *(plugin: docs-hub)* | — | none | always | yes | Rebuild the documentation index now (it also rebuilds itself on every plugin change) and emit docsHub.indexed. |

## `graph.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `graph.get` | — | none | canvasOpen | yes | The compact view of the open canvas: nodes with whitelisted data (prompts, statuses, models, names), edges as ids with kind/slot, the camera and the revision. Call this before acting on node ids. |

## `nodes.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `nodes.describe` | `query?` | none | always | yes | Teach me the node types: for each one its purpose, how to fill its data, its input/output ports with data type and capacity, a generator's selectable models with their capabilities, plus the data types and the connection rules in plain words. Optional query = a case-insensitive substring on id, name, category or description (e.g. video). Call this before canvas.connect. |

## `node.*` (FP1-2)

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `node.rename` | `nodeId` `name` | internal | canvasOpen | yes | Set a node's display name (the Inspector header; also its Library twin when it has one). One undo step when it actually changed. An empty name clears the override on generators and notes (their name derives from the prompt / first line again); media and result cards keep needing a name. |

## `trim.*` (FP1-2)

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `trim.set` | `nodeId` `inSec` `outSec` | internal | canvasOpen | yes | Set a video's playable window (In/Out in seconds of the original clip); playback and (later) export loop inside it, the stored bytes never change. Out is clamped to the clip's length; a window covering the whole clip clears the trim. One undo step. Video cards and video assets only. |

## `speed.*` (FP1-2)

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `speed.set` | `nodeId` `speed` | internal | canvasOpen | yes | Set a video's playback speed multiplier (0.1× … 8×; 1 = normal, stored as no override). Preview honours it at once; export will too. One undo step. Video cards and video assets only. |

## `inspector.*` (FP1-2)

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `inspector.setTab` | `tab` | none | always | yes | Show the Inspector's Edit tab (trim, speed, adjust) or its Details tab (name, provenance, library metadata). |
| `inspector.setAdjustTab` | `tab` | none | always | yes | Pick which grading tab the Inspector's Adjust section shows (a registered adjust tab: basic, hsl, … — NOT_FOUND otherwise). |

## `media.*` (FP1-2)

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `media.fullscreen` | `nodeId` | none | canvasOpen | yes | Open a ready media node (an image or video asset, a result card) in the fullscreen viewer — trim and speed apply; Left/Right step through the batch's siblings; Esc, a double-click, the backdrop or the toggle key close it. |
| `media.exitFullscreen` | — | none | always | yes | Close the fullscreen viewer if it is open. |

## `adjust.*` (FP1-3)

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `adjust.set` | `nodeId` `patch` | internal | canvasOpen | yes | Change a media node's colour grade with a deep-partial patch: color (temp, tint, saturation), lightness (exposure, contrast, highlight, shadow, whites, blacks, brilliance), effects (sharpen, clarity, particles, fade, vignette), hsl.ranges.{red\|orange\|yellow\|green\|teal\|blue\|purple\|magenta}.{hue,saturation,brightness}, the enabled flags. Every value is -100…100 (unipolar effects 0…100); 0 = as shot. One undo step per real change; a grade equal to the default (all zeros, enabled, HSL off) is stored as nothing; the preview and (later) export apply the same baked LUT. |
| `adjust.reset` | `nodeId` `group?` | internal | canvasOpen | yes | Reset a media node's grade: one group (color, lightness, effects, hsl — its enable flag is kept) or everything (all, the default). One undo step. |
| `adjust.setEnabled` | `nodeId` `section` `enabled` | internal | canvasOpen | yes | Turn the Adjust section or the HSL section on or off without losing its values (the CapCut-style checkbox). One undo step. |
| `adjust.copy` | `nodeId` | none | canvasOpen | yes | Remember a media node's grade (identity counts) so adjust.paste can apply it to other nodes. Session-only; nothing changes. |
| `adjust.paste` | `nodeIds` | internal | canvasOpen | yes | Apply the copied grade to these media nodes (EMPTY_CLIPBOARD when nothing was copied). ONE undo step for the whole paste; nodes already carrying that grade are skipped. |

## `sidebar.*` (FP1-4)

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `sidebar.setPanel` | `id` | none | canvasOpen | yes | Open this panel in the left dock (navigator, lines, library, or a plugin's). NOT_FOUND names the registered ids. |
| `sidebar.toggle` | `id?` | none | canvasOpen | yes | Without an id: collapse the left dock, or expand it to the panel that was open last. With an id: open that panel, or collapse the dock when it is already the open one (the strip button's behaviour). |

## `nav.*` (FP1-4)

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `nav.search` | `query` | none | canvasOpen | yes | Find nodes on the open canvas the way the Navigator's search box does: every word must appear (any order, case-insensitive) in the node's display name, prompt, type, file name or note text. Returns the matching node ids in the Navigator's tree order (a generator, then its cards); an empty query matches nothing. |
| `nav.select` | `nodeIds` `mode?` | none | canvasOpen | yes | Change the canvas selection: replace it with these nodes (the Navigator's arrow keys), add them (a Shift-click range), or toggle each one (a Ctrl-click). Not undoable — selection never is. NOT_FOUND when an id is not on the open canvas. |
| `nav.focusNode` | `nodeId` | none | canvasOpen | yes | Select this one node and glide the canvas to it (a Navigator click, or Enter on the focused row). NOT_FOUND when the id is not on the open canvas. |

## `settings.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `settings.describe` | `pluginId?` | none | always | yes | Every declared setting of one plugin (or all): the spec the form is built from, the current non-secret values, and for each secret only whether it is set. |
| `settings.get` | `pluginId` `key` | none | always | yes | The effective value of one non-secret setting (stored, else its default). For a secret it answers only { set: true\|false } — the value never leaves the store. |
| `settings.set` | `pluginId` `key` `value` `confirm?` | none | always | yes | Set one non-secret setting (string, number, boolean or an enum option — validated against its spec). Secrets are refused here: the Settings tab sets them with secrets.set. A dangerous value (test mode OFF) is REJECTED unless the dispatch comes from the Settings tab (source ui) with the confirm word. |
| `settings.factoryReset` *(plugin: settings)* | `confirm` | none | always | no | Wipe every project, canvas, document, the library, the prompts, every preference, the action log, run history and the settings store; secrets are NOT touched. The confirm word must be RESET. |
| `settings.clearSecrets` *(plugin: settings)* | `confirm` | none | always | no | Delete every stored secret of every plugin. Separate from the factory reset on purpose; the confirm word must be FORGET. |
| `settings.listPlugins` *(plugin: settings)* | — | none | always | yes | Every registered plugin with its status (active, failed with the error, disabled), provenance and what it contributes. |

## `secrets.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `secrets.set` | `pluginId` `key` `secret` | none | always | no | Store a secret setting (API key, token). The value goes to the OS keychain (or the unencrypted dev fallback) and is masked in the action log. |
| `secrets.clear` | `pluginId` `key` | none | always | no | Delete one stored secret; the plugin sees CONFIG_MISSING until it is set again. |
| `secrets.has` | `pluginId` `key` | none | always | yes | Whether a secret setting has a stored value (never the value itself), and whether the store is the OS keychain. |

## `engine.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `engine.setMode` | `mode` `confirm?` | none | always | no | Choose where pixels come from: flow (the active generation provider — real jobs) or placeholder (fake local gradients, free). Switching to flow while the provider's test mode is OFF needs its confirm word. |

## `theme.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `theme.list` | — | none | always | yes | Every registered theme (built-in and plugin-contributed) and which one is active. |
| `theme.set` | `id` | none | always | yes | Apply a registered theme to the whole app (its token map goes onto :root — edges, minimap and timeline repaint too) and remember it across restarts. |

## `plugins.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `plugins.list` | — | none | always | yes | Every plugin installed under `<appData>/plugins` with its consent state, host status and declared contributions; `available` says whether this build can install at all (desktop only). |
| `plugins.consent` | `id` `accept` | none | always | no | Accept (enable + activate) or decline (keep it listed, inert) a newly installed plugin version. UI only: enabling arbitrary code is a human decision. |
| `plugins.enable` | `id` | none | always | no | Switch a consented installed plugin — or a switched-off core plugin — on (persists; it activates now). UI only. An unconsented installed version is refused — the consent screen comes first. |
| `plugins.disable` | `id` | none | always | no | Switch an installed plugin, or a bundled core plugin (the Settings plugin itself excepted), off (persists; its tabs, commands and themes disappear now and its node types render as placeholders — I20). UI only. |
| `plugins.install` | `path` `replace?` | none | always | no | Install a plugin from a folder or a .zip the user picked (zip-slip guarded, size-capped). The destination folder is named by the manifest id. UI only. |
| `plugins.uninstall` | `id` `confirm` `forgetSecrets` | none | always | no | Deactivate, forget the plugin and its stored settings, then delete its folder (or tombstone it when removal is not granted). Secrets go only when asked. UI only; confirm must be the plugin id. |
| `plugins.reload` | `id` | none | always | no | Deactivate, re-read the folder and import a FRESH copy of the bundle — the author's fast loop. UI only. |

## `studio.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `studio.listSequences` *(plugin: studio)* | — | none | projectOpen | yes | Every sequence of the open project: name, clips (with the requested-duration marker), total duration. |
| `studio.createSequence` *(plugin: studio)* | `name` `nodeIds` | none | canvasOpen | yes | Create a named sequence from READY videos of the open canvas (pool nodeIds, in the given order). Clips snapshot their handle, name, poster and duration — the sequence outlives its cards. |
| `studio.addToSequence` *(plugin: studio)* | `sequenceId` `nodeIds` | none | canvasOpen | yes | Append READY pool videos (by nodeId, in order) to an existing sequence. |
| `studio.moveClip` *(plugin: studio)* | `sequenceId` `from` `to` | none | projectOpen | yes | Move a clip from one 0-based position to another (the drag and the arrow buttons both dispatch this). |
| `studio.removeClip` *(plugin: studio)* | `sequenceId` `index` | none | projectOpen | yes | Remove the clip at a 0-based position (the clip's bytes are untouched — only the list entry goes). |
| `studio.renameSequence` *(plugin: studio)* | `sequenceId` `name` | none | projectOpen | yes | Give a sequence a new name. |
| `studio.deleteSequence` *(plugin: studio)* | `sequenceId` | none | projectOpen | no | Forget a sequence (its clips' bytes are untouched). UI only — deleting user data is a human decision. |
| `studio.play` *(plugin: studio)* | `sequenceId` | none | projectOpen | no | Play the whole sequence through the fullscreen player as ONE cancellable run (the ✕ in Processes, or close the player). UI only. |

## `recipes.*`

Phase 10 (P10.4): a recipe is a saved sequence of commands. `{{param}}` placeholders fill from `params` at apply time; `{{$N.field}}` reads step N's result (how a later step uses the node id an earlier step created). The built-in `recipe.imageBatch` (params `prompt`, `count`) expands to add/prompt/run triplets. `recipes.save` captures the ACTION LOG, whose params are summarized — it refuses steps carrying a masked `<secret>`, and long strings may have been truncated, so review saved steps.

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `recipes.list` | — | none | always | yes | Every recipe — built-ins plus saved ones — with its placeholder params. Apply one with recipes.apply. |
| `recipes.apply` | `id` `params?` | none | projectOpen | yes | Replay a recipe's steps in order, substituting {{param}} placeholders from params ({{$N.field}} reads step N's result). Stops on the first failing step and reports it. Steps needing an open canvas fail NOT_AVAILABLE when only a project is open; an agent caller may only replay agent-visible steps. |
| `recipes.save` | `name` `count` | none | projectOpen | yes | Save the last N successful actions (from the action log) as a replayable recipe. Refuses steps whose params carry a masked `<secret>` or were shortened by the log (strings over 200 chars) — replaying either would corrupt data. |
| `recipes.delete` | `id` | none | always | yes | Delete a saved recipe. Built-ins cannot be deleted. |

## `worker.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `worker.kill` | `workerId` | none | always | yes | Terminate an OS worker process (the Processes Workers section's Kill). The supervisor restarts it fresh — the crash strike counter resets, a kill is a restart button. Desktop only. |

## `system.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `system.snapshot` | — | none | always | yes | The one JSON to orient on: project, the open canvas graph (or null), active runs with status/progress/cancellable, engine mode, test mode, queue slots, ingest depth, the busy counter and the schema version. |
| `system.status` | — | none | always | yes | A quick health snapshot: engine mode, test mode, busy counter, the visible tab, whether a project/canvas is open, and the command count. |

## `commands.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `commands.list` | — | none | always | yes | Every agent-visible command with its JSON-Schema parameters and result — the same descriptors the palette and the MCP gateway serve. |

_136 commands. Every params field carries a `.describe()` string; `commands.list` returns the full JSON Schema (params in input mode: a field with a default is optional for the caller)._
