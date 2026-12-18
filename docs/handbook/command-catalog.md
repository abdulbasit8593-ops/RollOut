---
name: bcv-handbook-command-catalog
description: Every command registered by the B-Roll Canvas core and its core plugins, grouped by namespace, with its parameters, undo mode, availability and agent visibility; use to find the exact command name and params before dispatching or when writing a plugin that calls the app.
---

# Command catalog

## Purpose

This page is the list of every command the app registers — the core ones from `src/commands/defs/` and the ones the core plugins register in their `activate()` (marked *(plugin: id)*). A **command** is a named, schema-checked function the kernel runs on someone's behalf; how commands work is explained in [commands.md](commands.md). This page exists so that a person, a plugin author or an agent can find the exact name and parameters before dispatching, without reading the code.

What we want from it: the docs and the registry never drift. The page is generated from the live registry (`commands.list` / `describeCommand`), and the drift test `tests/commandCatalog.test.ts` fails when a registered command is missing here or when the count line at the bottom is wrong — a command is never deleted from the docs to make the test pass; the page is regenerated instead.

How to read a row: a trailing `?` marks an optional parameter. **Undo**: `internal` = the body takes its own snapshot (one Ctrl+Z), `none` = never snapshots. **Available**: `canvasOpen` needs a project AND a canvas, `projectOpen` a project, `always` also works on the project gate. **Agent**: exposed through `commands.list` and the MCP gateway ([agent-gateway.md](agent-gateway.md)). Destructive commands (`workspace.deleteCanvas`, `project.delete`) keep a required parameter on purpose, so the palette never runs them from a bare Enter. The params column names the fields; `commands.list` returns the full JSON Schema with every field's `.describe()` string. Thirty-three commands that add or remove cards or arrows are **structural** (the list is in [commands.md](commands.md)): on a canvas drawn from a plan they answer `DERIVED_CANVAS`.

**Risk** — every command declares what it may do to the world (`risk` in `commands.list`; `tests/commandRisk.test.ts` fails on a command without one): `read` only looks (no action-log line), `spend` may cost credits at a provider (`gen.run`, `gen.rerun`, `flow.downloadMedia`, `plan.generate` — the spend gate, see [commands.md](commands.md)), `outward` sends something out of the app for free (`flow.uploadMedia`, `flow.downloadOptions`, `flow.listProjects`, `flow.useProject`, `flow.pickDownload`, `docs.aiStructure`), and `change` is everything else. The reads: `commands.list`, `docs.get`, `docs.list`, `docsHub.search`, `debug.perf`, `graph.get`, `library.list`, `library.get`, `nav.search`, `nodes.describe`, `plugins.list`, `project.list`, `py.getTranscript`, `py.info`, `py.transcriptSrt`, `recipes.list`, `secrets.has`, `settings.describe`, `settings.get`, `settings.listPlugins`, `studio.getLayout`, `studio.getTimeline`, `studio.getTransport`, `studio.listSequences`, `system.snapshot`, `system.status`, `terminal.read`, `theme.list`, `workspace.list`, and the harness reads (`plan.list`, `plan.get`, `plan.playbooks`, `plan.stage`, `plan.briefing`, `plan.takeChain`, `plan.validate`, `knowledge.list`, `knowledge.get`, `knowledge.stats`, `knowledge.rulesFor`, `knowledge.ruleKinds`, `check.list`, `check.verdicts`, `check.examples`, `spend.list`, `replay.status`). An agent that dispatches a command that is neither a read nor `always` names the open project (`dispatch { name, params, project }`, see [agent-gateway.md](agent-gateway.md)), and a session's role limits which risks it may run.

## `canvas.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `canvas.addGenerator` | `kind` `pos?` | internal | canvasOpen | yes | Add an image or video generator card. |
| `canvas.addTextNote` | `pos?` | internal | canvasOpen | yes | Place a text label (Excalidraw-style handwriting) on the canvas; it attaches to nothing. The label opens for typing at once; an empty one deletes itself when the typing ends. |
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
| `canvas.nudgeSelection` | `dx?` `dy?` | internal | canvasOpen | yes | Move every selected node by (dx, dy) flow pixels — the arrow keys (1 px; Shift = 10 px). Presses within 600 ms of each other share one undo step. |
| `canvas.pasteGraph` | `which?` `at?` | internal | canvasOpen | yes | Paste the copied selection or its whole workflow at a flow position, with fresh ids. Returns the new node and edge ids in the copied order (the clipboard survives a canvas switch, so this is how a card travels between canvases). |
| `canvas.redo` | — | none | canvasOpen | yes | Redo the most recently undone snapshot. |
| `canvas.renameNode` | `nodeId` `name` | internal | canvasOpen | yes | Rename a card; its Library twin (libraryItemId) is renamed too. The same body as node.rename (one undo step when it changed) — prefer node.rename, which also clears an override. |
| `canvas.selectAll` | — | none | canvasOpen | yes | Select every node and edge. |
| `canvas.setNodeParams` | `nodeIds` `patch` | internal | canvasOpen | yes | Change generator settings (model, aspect, batch, video model, mode, duration), a text label's text or a card's name — NOT the prompt: a generator's prompt is canvas.commitPrompt. A model id of the other kind (a video model as `model`, an image model as `videoModel`) is refused (BAD_PARAMS). A changed label text is ONE undo step (the label commits once per typing pause); the settings are not undoable — matches the settings pills. |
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
| `gen.rerun` | `nodeId` | internal | canvasOpen | yes | Run a result card's RECORDED settings again (the card's recorded provenance, not the generator's possibly-changed data). Reuses the original generator when its settings still match (its CURRENT batch applies); otherwise seeds a fresh one near the card with batch 1 and NO reference edges — undoing that path takes two steps (cards, then generator), mirroring the manual add+run flow. Old video cards without recorded aspect/mode fall back to defaults, narrated. It spends like gen.run (priced before anything is seeded; the gen.run it dispatches rides on the same approval). |
| `gen.expandStack` | `nodeId` | none | canvasOpen | yes | Spread the pile this card sits in (a reference pile or a result batch). |
| `gen.newGeneratorFrom` | `sourceId` `kind` | internal | canvasOpen | yes | Add a generator to the right of an image or video card, wired to it as a reference (image → first frame for video generators). Returns the new generator's id — set its prompt with canvas.commitPrompt, its settings with canvas.setNodeParams, then gen.run it. |
| `gen.recollapseBatch` | `genId` `batchId` | none | canvasOpen | yes | Pile the unpicked results of a batch back up. |
| `gen.run` | `genId` | internal | canvasOpen | yes | Run a generator: N result cards appear at once (queued), then the jobs fill them in. Returns as soon as the cards exist; watch node statuses (get_graph / get_runs) for progress. It spends: the price is the generator's model × batch (× seconds for a per-second price) from the provider's catalog — the model the provider really SENDS (in test mode its cheap tier; a model of the other kind does not fit and is not known) — and it runs only inside an amount a person approved (spend.list) — otherwise NEEDS_APPROVAL, with the quote in the detail. A plugin node type with an executor (a Transcribe card) runs through the plugin host instead (on this computer, free): the command answers as soon as the run is accepted (a refusal such as BUSY or NOT_AVAILABLE still comes back) and the card's status says how it ends. |
| `gen.setFrameUpload` | `genId` `slot` | internal | canvasOpen | no | Open the native picker and put the chosen image into a video generator's first or last frame slot. |
| `gen.spawnFrameGenerators` | `imageIds` `slot` | internal | canvasOpen | yes | For each image, add a video generator to its right with that image as the first or last frame. Returns the new generators' ids in the images' order. |
| `gen.spawnIngredientGenerators` | `imageIds` `kind` `mode` | internal | canvasOpen | yes | Add a generator fed by the images as ingredients — one generator for all of them, or one per image. Returns the new generators' ids (one, or one per image in order). |
| `gen.toggleLike` | `nodeId` | none | canvasOpen | yes | Toggle the heart on a card. |
| `gen.togglePick` | `nodeId` | none | canvasOpen | yes | Toggle a result card as a keeper; the rest of its batch piles up. |

## `run.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `run.cancel` | `runId?`, `nodeId?` (exactly one) | none | projectOpen | yes | Stop one queued or running job: by runId (Processes tab, getRuns) or by nodeId (any card whose live status the run is — card 3 of a x4 batch reaches the batch's one run; answers cancelled: 0 when the card already finished). The card turns cancelled (calm, not an error); the provider may still finish server-side. |
| `run.cancelAll` | — | none | projectOpen | yes | Stop every queued or running generation at once (ingest probes are not cancellable and are left alone). Returns the run ids asked to stop. |
| `run.show` | `runId` | none | projectOpen | yes | Open the Processes tab pointed at one run — live (active/recent) or from the durable history tail (the last 2000 finished runs of this project). Cards carry their runId (the card menu's Show run). |

## `workspace.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `workspace.createCanvas` | — | none | projectOpen | yes | Create an empty canvas in the open project and switch to it. |
| `workspace.cycleCanvas` | `dir` | none | projectOpen | yes | Open the next (1) or previous (-1) canvas, wrapping around. |
| `workspace.deleteCanvas` | `mode` | none | canvasOpen | yes | Delete the open canvas. mode safe: first move its nodes and edges onto the nearest canvas of this project that is not drawn from a plan, re-file its Library clips there and open it (refused when the project has only this canvas, REJECTED when every other canvas is drawn from a plan). mode purge: delete it together with its Library items. Destructive and NOT undoable — the neighbour is edited in storage while closed, and opening a canvas clears undo history. |
| `workspace.duplicateCanvas` | — | none | canvasOpen | yes | Copy the open canvas (nodes, edges, viewport) into a new canvas right after it and open the copy. |
| `workspace.jumpToCanvas` | `index` | none | projectOpen | yes | Open the N-th canvas of the tab strip (1-based). |
| `workspace.exportCanvasJson` | — | none | canvasOpen | no | Write the open canvas (nodes, edges, viewport) as one JSON file through a save dialog (a download in the browser). Drop the file on any canvas to load it as a new canvas. The bytes of generated clips stay in this machine's store — the file points at them. |
| `workspace.importCanvasJson` | `json` | none | projectOpen | yes | Load a canvas exported as JSON (workspace.exportCanvasJson, or any saved canvas document) as a NEW canvas in the open project, right after the open one, and switch to it. The canvas keeps its cards and connections; a generated clip plays when its bytes are in this machine's store. |
| `workspace.list` | — | none | projectOpen | yes | The canvases of the open project in tab order, plus which one is open. A canvas drawn from a plan carries `derivedFrom { planId, section }`: it refuses commands that add or remove cards or arrows (change the plan instead). |
| `workspace.renameCanvas` | `name` | none | canvasOpen | yes | Rename the open canvas (saved immediately; not undoable). |
| `workspace.switchCanvas` | `canvasId` | none | projectOpen | yes | Open another canvas of this project (the current one autosaves first). Undo history does not carry across canvases. |

## `project.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `project.create` | `name` `category` | none | always | yes | Create a project (does not open it — call project.enter next). Only the enabled categories are accepted. |
| `project.delete` | `projectId` | none | always | yes | Delete a project AND its canvases and documents. Destructive; not undoable. |
| `project.enter` | `projectId` | none | always | yes | Open a project: its last canvas loads (or a first one is created) and the Canvas tab shows. |
| `project.leave` | — | none | projectOpen | yes | Autosave and return to the project gate. |
| `project.list` | — | none | always | yes | Every project on this computer (newest opened first) and which one is open. Works on the project gate — an agent calls it before project.enter. |

## `view.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `view.fitAll` | — | none | canvasOpen | yes | Zoom and pan so every node is visible. |
| `view.focusWorkflow` | — | none | canvasOpen | yes | Close every panel (the left dock, the Inspector and its side panels, the Terminal, the fullscreen viewer, the palette and the cheat sheet) and zoom out so the whole workflow is visible. Ctrl+Space. |
| `view.set` | `view` | none | projectOpen | yes | Switch the visible tab by id: canvas, docs (Documents), library, prompts, processes (runs, queue, cancel), settings — or a tab a plugin contributed (the registry decides; an unknown id is NOT_FOUND). |
| `view.revealNode` | `nodeId` | none | canvasOpen | yes | Switch to the Canvas tab and center + select the node with this id (Studio pool entries, run records and clickable Terminal lines all point at cards this way). NOT_FOUND when the id is not on the open canvas. |
| `view.zoomIn` | — | none | canvasOpen | yes | Zoom the canvas in one step. |
| `view.zoomOut` | — | none | canvasOpen | yes | Zoom the canvas out one step. |
| `view.zoomTo` | `zoom?` | none | canvasOpen | yes | Set the zoom factor (1 = 100%). |
| `view.zoomToSelection` | — | none | canvasOpen | yes | Zoom to the selected nodes; fits everything when nothing is selected. |

## `tool.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `tool.set` | `tool` | none | canvasOpen | yes | Choose the cursor tool: select (box-select, drag nodes), hand (pan), zoom, or text (a click places a text label). |
| `view.zoomAt` | `factor?` `x` `y` | none | canvasOpen | yes | Multiply the zoom by a factor keeping the flow point (x, y) where it is on screen — the zoom tool's click (factor 2) and Alt + click (0.5). |
| `view.zoomToRect` | `x` `y` `width` `height` | none | canvasOpen | yes | Fit a rectangle in flow coordinates into the view — the zoom tool's drag. |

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
| `terminal.setLevel` *(plugin: terminal)* | `level` | none | always | yes | Show only the lines of one level (debug \| info \| warn \| error), or all. |
| `terminal.setTopic` *(plugin: terminal)* | `topic` | none | always | yes | Show only the lines about one part of the app (api = the provider service and the agent gateway; generation; commands; runs; canvas; library; documents; studio; media; storage; plugins; workers; settings; app), or all. API problems = topic api + level warn. |
| `terminal.setQuery` *(plugin: terminal)* | `query` | none | always | yes | Show only the lines whose text, tag, topic or correlation ids (run / node / command / canvas) contain this text; empty = no search. |
| `terminal.resetFilters` *(plugin: terminal)* | — | none | always | yes | Clear the level, topic, channel and search filters. |
| `terminal.read` *(plugin: terminal)* | `limit` `offset` `level?` `topic?` `query?` | none | always | yes | The last N lines that match the current filters (or the ones given) — what a person sees in the drawer, for an agent. Never includes secrets (the log never carries them). |

## `py.*` (the python-models plugin)

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `py.addNode` *(plugin: python-models)* | `type` `pos?` | internal | canvasOpen | yes | Add a Transcribe card or an Audio card at a flow position (the dock's Transcribe button; a drag drops it where released). |
| `py.setParams` *(plugin: python-models)* | `nodeId` `patch` | none | canvasOpen | yes | Set a Transcribe card's model, language or vocal separation. Not undoable — matches the settings pills. |
| `py.extractAudio` *(plugin: python-models)* | `nodeIds` | internal | canvasOpen | yes | Give each ready video card an Audio card to its right (video → audio): the video's sound, drawn as a waveform, ready for a Transcribe card. The right-click menu of a video or a batch of videos. |
| `py.transcribeVideos` *(plugin: python-models)* | `nodeIds` `run?` | internal | canvasOpen | yes | For each ready video: an Audio card, then a Transcribe card (video → audio → transcriber), and — unless run is false — the transcription starts at once; each Captions card lands right of its transcriber (the words, the cues, the .srt written beside a disk video). The right-click menu of a video or a batch. |
| `py.insertAudioNode` *(plugin: python-models)* | `edgeId` | internal | canvasOpen | yes | Replace a video → transcriber connection with video → Audio card → transcriber: the Audio card stands for the video's sound (its waveform) and is what the model reads. Dispatched automatically when a video is connected to a Transcribe card. |
| `py.setAudioProps` *(plugin: python-models)* | `nodeId` `volume?` `muted?` | internal | canvasOpen | yes | An Audio card's own volume (0 … 2, 1 = as recorded) and mute — what the Inspector's Audio section commits; the canvas sequence made from the card carries them. One undo step. |
| `py.setAudioProps` *(plugin: python-models)* | `nodeId` `volume?` `muted?` | internal | canvasOpen | yes | An Audio card's own volume (0 … 2, 1 = as recorded) and mute — what the Inspector's Audio section commits; the canvas sequence made from the card carries them. One undo step. |
| `py.transcribe` *(plugin: python-models)* | `nodeId` | internal | canvasOpen | yes | Run a Transcribe card now: the connected video's audio goes to the Python worker (Parakeet or Whisper, word timestamps; Demucs for songs) and a Captions card appears to its right (the .srt is written beside a video that lives on disk). The same as gen.run on the card. Desktop only; NOT_AVAILABLE names what is missing. |
| `py.getTranscript` *(plugin: python-models)* | `nodeId` | none | canvasOpen | yes | The words (text, start, end, probability), segments and language of a Captions card. |
| `py.transcriptSrt` *(plugin: python-models)* | `nodeId` `words?` | none | canvasOpen | yes | The Captions card's transcription as SubRip subtitle text: the cues (a sentence, a pause, 42 characters or 5 s each), or with words: true one cue per WORD with its start and end. |
| `py.exportSrt` *(plugin: python-models)* | `nodeId` `words?` | none | canvasOpen | no | Save the Captions card's subtitles as a .srt file through a save dialog — the captions, or with words: true one cue per word (UI only — an agent reads py.transcriptSrt; the run already wrote both, data.srtPath / data.wordsSrtPath). |
| `py.info` *(plugin: python-models)* | — | none | always | yes | What the Python worker can do: its Python, whether faster-whisper / Demucs import, CUDA, the Whisper models already downloaded. NOT_AVAILABLE with the reason when the worker is not running. |

## `seq.*` (the sequence-node plugin)

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `seq.create` *(plugin: sequence-node)* | `nodeIds` `name?` | internal | canvasOpen | yes | Make a sequence card beside the first of these videos with the videos (and audio cards) as its clips, in order — the card becomes the current sequence, the strip under the canvas opens on it. A video's trim and speed carry over. |
| `seq.new` *(plugin: sequence-node)* | `pos?` `name?` `pick?` | internal | canvasOpen | yes | An empty sequence card at a flow position (the middle of the view when omitted) — the + of the strip under the canvas. It becomes the current sequence; with pick (default true) the popup asks which of this canvas's videos to add. |
| `seq.addTo` *(plugin: sequence-node)* | `nodeIds` `sequenceNodeId?` | internal | canvasOpen | yes | Append these videos / audio cards to the end of a sequence card's timeline — the current one when none is named (NOT_FOUND when there is none: make one first). Videos go on the main track, audio on the audio track. One undo step in the Studio's history. |
| `seq.setCurrent` *(plugin: sequence-node)* | `nodeId` | none | canvasOpen | yes | Make a sequence card the CURRENT sequence: the strip under the canvas opens on its timeline and the Inspector shows its player; later "Add to the current sequence" rows append here. |
| `seq.pickVideos` *(plugin: sequence-node)* | `sequenceNodeId?` | none | canvasOpen | no | UI-only: the popup listing this canvas's ready videos and audio cards with checkboxes; the chosen ones are appended to the sequence card (seq.addTo). |

## `seq.*` (the sequence-node plugin)

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `seq.create` *(plugin: sequence-node)* | `nodeIds` `name?` | internal | canvasOpen | yes | Make a sequence card beside the first of these videos with the videos (and audio cards) as its clips, in order — the card becomes the current sequence, the strip under the canvas opens on it. A video's trim and speed carry over. |
| `seq.new` *(plugin: sequence-node)* | `pos?` `name?` `pick?` | internal | canvasOpen | yes | An empty sequence card at a flow position (the middle of the view when omitted) — the + of the strip under the canvas. It becomes the current sequence; with pick (default true) the popup asks which of this canvas's videos to add. |
| `seq.addTo` *(plugin: sequence-node)* | `nodeIds` `sequenceNodeId?` | internal | canvasOpen | yes | Append these videos / audio cards to the end of a sequence card's timeline — the current one when none is named (NOT_FOUND when there is none: make one first). Videos go on the main track, audio on the audio track. One undo step in the Studio's history. |
| `seq.setCurrent` *(plugin: sequence-node)* | `nodeId` | none | canvasOpen | yes | Make a sequence card the CURRENT sequence: the strip under the canvas opens on its timeline and the Inspector shows its player; later "Add to the current sequence" rows append here. |
| `seq.pickVideos` *(plugin: sequence-node)* | `sequenceNodeId?` | none | canvasOpen | no | UI-only: the popup listing this canvas's ready videos and audio cards with checkboxes; the chosen ones are appended to the sequence card (seq.addTo). |

## `knowledge.*` (the knowledge plugin)

Facts, rules and lessons with a scope and a binding; brand packs with product truth; the lesson loop; rule conflicts; packs and skill files. Everything that arrives is a proposal; only a person accepts, confirms a fact or settles a conflict. Every write announces `knowledge.changed { ids, brands?, meta? }`.

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `knowledge.list` *(plugin: knowledge)* | `status?` `kind?` `level?` `target?` `binding?` `query?` `offset?` `limit?` | none | always | yes | The facts, rules and lessons, newest first, as a page (total, returned and next say what is left). Filter by status, kind, scope level and target, binding kind, or a search word. |
| `knowledge.get` *(plugin: knowledge)* | `id` | none | always | yes | One record, whole: title, text, the author's words with dates, scope, binding, source codes, status and times. |
| `knowledge.stats` *(plugin: knowledge)* | — | none | always | yes | How many records exist by status, kind and binding; how many rules are active and how many of those have only guidance; `ruleCounts`: per rule id, how often it fired and how often it was broken. |
| `knowledge.import` *(plugin: knowledge)* | `path` `format?` | none | always | yes | Read a rules/1 JSON file or a lessons markdown file and store every entry as a PROPOSED record; entries already stored are skipped. Answers created, skipped and total. |
| `knowledge.propose` *(plugin: knowledge)* | `kind` `title` `text` `scope` `binding?` `codes?` | none | always | yes | Add one fact, rule or lesson as a PROPOSAL for a person to review; it is not active until a person accepts it. |
| `knowledge.accept` *(plugin: knowledge)* | `ids` | none | always | no | Make proposed records active. A person's decision: refused for agents and plugins ("Only a person can accept knowledge in the app."). |
| `knowledge.drop` *(plugin: knowledge)* | `ids` `reason?` | none | always | no | Mark records dropped: they stay in the store, no rule list includes them. Nothing is deleted. A person's decision. |
| `knowledge.update` *(plugin: knowledge)* | `id` `patch` | none | always | no | Change a record's title, text, kind (a lesson becomes a rule), scope, binding or status; the blanks of a rule kind are checked (BAD_PARAMS). A person's decision. |
| `knowledge.rulesFor` *(plugin: knowledge)* | `project?` `brand?` `category?` `provider?` `model?` `product?` `stage?` | none | always | yes | The ACTIVE rules that apply to a piece of work: every global rule plus those scoped to what is named; says how many have only guidance and how many are held back by a conflict (`heldBack`, never listed). Complete. |
| `knowledge.ruleKinds` *(plugin: knowledge)* | — | none | always | yes | The rule kinds a rule can be bound to, each with its label and the JSON Schema of its blanks. |
| `knowledge.brands` *(plugin: knowledge)* | `offset?` `limit?` | none | always | yes | The brand packs, by name, as a page: products with their facts, provider accounts, edit settings. Risk read. |
| `knowledge.brand` *(plugin: knowledge)* | `name` | none | always | yes | One brand pack, whole; NOT_FOUND names the brands that exist. Risk read. |
| `knowledge.setBrand` *(plugin: knowledge)* | `name` `accounts?` `edit?` | none | always | no | Create or update a brand pack (the id is a slug of the name): its provider accounts (one brand per account, else REJECTED) and its cut (speed, no repeated clip). A person's decision. Risk change. |
| `knowledge.addProduct` *(plugin: knowledge)* | `brand` `name` | none | always | no | Add a product to a brand pack; one already there answers `created: false`. A person's decision. Risk change. |
| `knowledge.addFact` *(plugin: knowledge)* | `brand` `product` `key` `value` `evidence?` | none | always | yes | Add a product fact (size.ratio, label.line, usage, say.as, prompt.must, prompt.mustNot, look) with its evidence when known; it arrives PROPOSED. The value is checked against the key. Risk change. |
| `knowledge.confirmFact` *(plugin: knowledge)* | `brand` `product` `factId` `evidence?` | none | always | no | Confirm a fact, giving or replacing its evidence; a fact without evidence is NOT_READY ("A fact needs evidence before it can drive a check."). A person's decision. Risk change. |
| `knowledge.productTruth` *(plugin: knowledge)* | `brand` `product?` | none | always | yes | Every product of a brand (or the one named) with each fact, its evidence, status and `usable` (confirmed AND with evidence — the only facts a check may use). Risk read. |
| `knowledge.accountsFor` *(plugin: knowledge)* | `brand` | none | always | yes | The provider accounts a brand's work is made on. Risk read. |
| `knowledge.brandOfAccount` *(plugin: knowledge)* | `providerId` `account` | none | always | yes | The brand a provider account belongs to, or null. Risk read. |
| `knowledge.proposeFrom` *(plugin: knowledge)* | `from` `scope?` | none | always | yes | Turn a mark, a note or a failed check (`from: { kind, id, text, planId? }`) into a PROPOSED lesson whose source is `<kind>:<id>`; the same source twice answers the proposal already made. Risk change. |
| `knowledge.noteFired` *(plugin: knowledge)* | `ruleIds` `outcome` `ref` | none | always | no | Count one incident per rule: `fired` (a plan check named it) or `broken` (a take failed a check bound to it); the same `ref` counts once. Plugins and the system only. Risk change. |
| `knowledge.conflicts` *(plugin: knowledge)* | — | none | always | yes | The groups of rules of the same rule kind and scope that set the same target to different values (setting.equals / number.max / prompt.maxWords); two active rules that disagree are both held back. Complete. Risk read. |
| `knowledge.settle` *(plugin: knowledge)* | `keepId` `replaceIds` | none | always | no | Keep one rule (it becomes active); the others become replaced. A person's decision. Risk change. |
| `knowledge.exportPack` *(plugin: knowledge)* | `path` `scope?` `replace?` | none | always | yes | Write a `pack/1` JSON file of the ACTIVE rules and the brand packs in a scope; a file already there is refused unless `replace`, and only a person may replace one (`FORBIDDEN` for an agent). Risk change. |
| `knowledge.importPack` *(plugin: knowledge)* | `path` | none | always | yes | Read a `pack/1` file: every rule arrives PROPOSED, a new brand arrives with every fact proposed and no accounts, an existing brand is never overwritten (a proposal record says what the pack held). Risk change. |
| `knowledge.exportSkill` *(plugin: knowledge)* | `path` `scope` `stage?` `replace?` | none | always | yes | Write a SKILL.md in Agent-Skills format: front matter, then the active rules in the scope grouped by binding, each with its words and date; a file already there is refused unless `replace`, and only a person may replace one (`FORBIDDEN` for an agent). Risk change. |

## `library.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `library.addItemToCanvas` *(plugin: library)* | `itemId` | internal | canvasOpen | yes | Drop a Library clip or image onto the open canvas at the screen centre as a ready asset card that remembers its Library twin. |
| `library.assignItemFrame` *(plugin: library)* | `itemId` `slot` | internal | canvasOpen | yes | Use a Library image as the first/last frame — or an ingredient — of every SELECTED video generator. Select the generators first. |
| `library.get` *(plugin: library)* | `itemId` | none | always | yes | One Library item's facts and words, with every disk location it is known at (library.list finds ids). |
| `library.list` *(plugin: library)* | `query?` `mediaKind?` `rootId?` `tags?` `categories?` `minStars?` `includeMissing?` `sort?` `limit?` `offset?` | none | always | yes | The Library's items (answers `total`, `returned`, `offset` and `next`: pass `next` back for the rest) with their facts and words (name, kind, length, size, description, #tags, @categories, stars, colour, trim, where the file is), filtered like the Library grid: query words must all match the name / description / tags / categories, `#tag` and `@category` inside the query filter exactly, plus kind, root, tags, categories and stars. Items whose file is missing are listed with `missing: true`. The Studio takes an item as `library:<id>` in studio.addClips / dropClips; docs.assignClip, library.setItemMeta and setItemEdit take the id. |
| `library.screenshotToCanvas` *(plugin: library)* | `itemId` `sourceItemId` `name` `width` `height` | internal | canvasOpen | no | After a screenshot was taken from a clip and ingested into the Library, place it as an image card in the row to the right of that clip on the open canvas. nodeId is null when the clip is not on this canvas. |
| `library.sendNodeToLibrary` *(plugin: library)* | `nodeId` | none | canvasOpen | yes | File a ready media card — a generated clip or image, an uploaded video or image, an audio card — into the Library under a Canvas · <name> root (one identity per bytes, whichever door); the card's #tags and @categories file with it. Returns the Library item id (the same id when the bytes were filed before) — library.setItemMeta / setItemEdit / docs.assignClip take it. The Inspector's Details tab offers it for anything not in the Library yet. |
| `library.setItemEdit` *(plugin: library)* | `itemId` `inSec` `outSec` `speed?` | none | always | yes | Set the playable window (In/Out, seconds of the original clip) and the speed of ONE Library video — non-destructive metadata the preview and Export B-Rolls honour. The whole clip at 1× clears the edit. Not undoable — the Library keeps no history. |
| `library.setItemMeta` *(plugin: library)* | `itemId` `patch` | none | always | yes | Change the name, description, categories, tags, stars or colour label of ONE Library item — only the fields given change. Not undoable — the Library keeps no history. |
| `library.countUse` *(plugin: library)* | `itemId` `planId` `slotId` `brand?` | none | always | yes | Record that a plan's slot uses this clip. Counting the same plan and slot twice counts once. When the brand has 'no repeat' on (knowledge.brand), a second use of the same file for the same brand in another slot is REJECTED. |
| `library.describe` *(plugin: library)* | `itemId` `desc` | none | always | yes | Write the fixed-field description of ONE Library clip (shows, who, product, action, place, quality 1-5, goodFor, warnings, parts). It belongs to the file, so it follows the file. An agent's description never replaces a person's. |
| `library.describeQueue` *(plugin: library)* | `limit?` (default 5, at most 20) | none | always | yes | The clips nobody has described yet, oldest first, each with a frame sheet picture path, the clip's words when it has sound, and suggestedParts for a clip over 12 seconds. One tracked run per call; it starts no new clip after 15 seconds (total says what is left: call again), and finished clips are kept for the session. |
| `library.search` *(plugin: library)* | `words?` `kind?` `brand?` `product?` `minQuality?` `offset?` `limit?` | none | always | yes | Find Library clips by their described fields (best first, as a page). Every word must be found in the name, the description or a described field. |
| `library.uses` *(plugin: library)* | `itemId` | none | always | yes | Every plan slot that has used this Library clip, oldest first. |

## `flow.*` (the Google Flow provider plugin)

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `flow.uploadMedia` *(plugin: google-flow-nodes)* | `nodeId` | none | canvasOpen | yes | Upload an image card into the open Google Flow project (FlowPilot's upload-media) and remember its Flow media id on the card, so later generations attach it by id instead of uploading again. |
| `flow.downloadOptions` *(plugin: google-flow-nodes)* | `nodeId` | none | canvasOpen | yes | What Google Flow's Download menu offers for a card that came from Flow: the qualities (1K / 2K / 4K for images, 720p / 1080p / 4K for videos) and which cost credits. |
| `flow.downloadMedia` *(plugin: google-flow-nodes)* | `nodeId` `quality` `allowPaid?` | internal | canvasOpen | yes | Download a Flow-made card at a quality (original, 2k, 4k for images; original = 720p, 1080p, 4k for videos) and place the file as a NEW card right of the source. A priced quality (video 4K, 50 credits) needs allowPaid and test mode OFF — and, as its price is not known to the app, a person's approval at the click (an agent gets NEEDS_APPROVAL). Without allowPaid FlowPilot refuses every priced entry, so nothing can be spent. |
| `flow.pickDownload` *(plugin: google-flow-nodes)* | `nodeId` `x` `y` | none | canvasOpen | no | Open the quality menu for a card that came from Google Flow (UI only — asks flow.downloadOptions, then flow.downloadMedia). |
| `flow.listProjects` *(plugin: google-flow-nodes)* | — | none | always | yes | The Google Flow projects FlowPilot knows for the signed-in account (name, id, archived, generation count) and which one this app pins (google-flow-nodes.projectId; blank = whatever page FlowPilot is on — a generation fails with "Not inside a Flow project" when that is the home page). Pin one with flow.useProject. |
| `flow.useProject` *(plugin: google-flow-nodes)* | `projectId` | none | always | yes | Pin every generation, upload and download to ONE Google Flow project (the plugin's projectId setting; an empty id unpins — FlowPilot's open page decides again). Checked against flow.listProjects when FlowPilot answers; when it does not, the id is pinned unverified and the result says so. |

## `prompts.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `prompts.pickForGenerator` *(plugin: prompts)* | `genId` `text` | internal | canvasOpen | yes | Replace a generator's prompt with the given text (one undo step). |
| `prompts.openPicker` *(plugin: prompts)* | `genId` `kind` \| `mp` `kind` | none | projectOpen | no | Open the prompt picker for a generator ({ genId, kind }) or a document master prompt ({ mp: { docId, mpId }, kind }); the pick is applied through prompts.pickForGenerator or docs.setMasterPromptText. |
| `prompts.closePicker` *(plugin: prompts)* | — | none | always | no | Dismiss the prompt picker without picking. |
| `prompts.sendImageToCanvas` *(plugin: prompts)* | `promptId` `imageId` `versionId?` | internal | canvasOpen | yes | Drop one of a prompt's example images onto the open canvas as a ready image card, then show the Canvas tab. |

## `history.*`

Undo for the ACTIVE surface: the panel the user clicked last (the canvas, the strip under it, the Studio timeline), whose key surface names an undo provider (`historyOf`, `src/kernel/registry/surfaces.ts`); with no surface or none named, the focused tab's provider (the undo-provider registry, `src/kernel/registry/history.ts`). The key router passes the surface that owned Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y as `surface`; the agent's `undo` tool sends `{}`. `canvas.undo` / `canvas.redo` stay as the canvas's own doors.

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `history.undo` | `surface?` | none | projectOpen | yes | Undo the last step of the active surface (or the named one); the result names the provider that answered (canvas, studio …) or null when the surface or view keeps no history. A surface that names a provider that is not registered answers null, never another surface's history. The plan's history (the Storyboard) answers a person only (source ui / keyboard): an agent's call is `FORBIDDEN` and changes nothing. |
| `history.redo` | `surface?` | none | projectOpen | yes | Redo the last undone step of the active surface (or the named one). The plan's history answers a person only, as for `history.undo`. |

## `docs.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `docs.setMasterPromptText` | `docId` `mpId` `text` | none | projectOpen | yes | Replace the text of one master prompt of a document — what the prompt picker does for a document. Not undoable, like typing in the field. |
| `docs.printJson` | `docId?` | none | projectOpen | yes | Write the selected document (or the one named) as JSON into the Terminal and return it — what the Terminal's Doc JSON button does. |
| `docs.buildCanvases` | `docId` | internal | projectOpen | yes | Create or refresh the UGC and B-Rolls canvases of a script document in the open project. Canvases that are not open are edited in storage (not undoable); the open one is edited live. |

The Documents tab as commands (every one `undo: none` — the docs store keeps no history; `docId` defaults to the selected document):

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `docs.list` | — | none | projectOpen | yes | The documents of the open project: id, name and counts. A project has one script document. |
| `docs.get` | `docId?` | none | projectOpen | yes | The whole script with every id an agent needs: groups (hooks / paragraphs), lines with their H1-L2 index, text, duration, model, extra words, and each B-roll mark with its character range and assigned clip. |
| `docs.create` | `name?` | none | projectOpen | yes | Start the project's script document (empty; add groups and lines next). Refuses when the project already has one. |
| `docs.importText` | `name` `text` | none | projectOpen | yes | Replace the project document's content with this text — one paragraph per line; HOOK / BODY headers become the structure, as a .txt upload does. |
| `docs.importKitDoc` | `projectId?` `name` `source` `groups` `masterPrompts?` `kit` | none | always | yes | Create or replace a project's script document with structured groups, B-roll marks, optional master prompts, and the full FlowPilot Kit brief payload (spans, instructions, analysis, final edit status, revisions, reference scenes, and external sources). Works from the project gate when `projectId` is passed. |
| `docs.updateKitInstructions` | `docId?` `text` | none | projectOpen | yes | Save edited standing instructions (imported from `claude_instructions.md`) on a project document's Kit brief payload. |
| `docs.rename` | `docId?` `name` | none | projectOpen | yes | Set the document's name. |
| `docs.setWordRange` | `docId?` `wordMin` `wordMax` | none | projectOpen | yes | The two-way word slider: lines over wordMin turn orange, over wordMax red. |
| `docs.addGroup` | `docId?` `kind` | none | projectOpen | yes | Append an empty group (a hook or a paragraph block) to the document and focus it. |
| `docs.deleteGroup` | `docId?` `groupId` | none | projectOpen | yes | Remove a group with every line in it. |
| `docs.addLine` | `docId?` `groupId` `text` | none | projectOpen | yes | Append one line of script to a group. |
| `docs.deleteLine` | `docId?` `lineId` | none | projectOpen | yes | Remove one line (and its B-roll marks). |
| `docs.setLineText` | `docId?` `lineId` `text` | none | projectOpen | yes | Replace the text of a line; its B-roll marks are re-found by their words. |
| `docs.splitLine` | `docId?` `lineId` `offset` | none | projectOpen | yes | Cut a line in two at a character offset (Enter in the editor). |
| `docs.mergeLine` | `docId?` `lineId` `direction` | none | projectOpen | yes | Join a line with the previous (up) or the next (down) one. |
| `docs.moveLine` | `docId?` `lineId` `toGroupId` `index?` | none | projectOpen | yes | Move one line into another hook or paragraph (its B-roll marks, extras, frames and settings travel with it) at a position — the end of the group when omitted. With docs.splitGroup, this is how the one BODY paragraph docs.importText makes becomes real paragraphs. |
| `docs.splitGroup` | `docId?` `groupId` `atLineId` | none | projectOpen | yes | Cut a group in two before a line: that line and every line after it form a NEW group of the same kind, placed right after the old one. The way to turn the one BODY paragraph docs.importText makes into several paragraphs (each a scene of 2–4 lines, say). |
| `docs.markBroll` | `docId?` `lineId` `text?` `occurrence?` `start?` `end?` | none | projectOpen | yes | Highlight a stretch of a line as a B-roll — name the TEXT or give offsets; refuses an overlap. |
| `docs.unmarkBroll` | `docId?` `lineId` `markId` | none | projectOpen | yes | Un-highlight a B-roll mark (its assigned clip goes with it). |
| `docs.assignClip` | `docId?` `lineId` `markId` `itemId` | none | projectOpen | yes | Attach a Library item (by id) to a B-roll mark; null clears it. |
| `docs.setActiveBroll` | `lineId` `markId?` | none | projectOpen | yes | Make one B-roll mark the Library panel's target and reveal its line; a null lineId clears it. |
| `docs.setLineDuration` | `docId?` `lineId` `durationSec` | none | projectOpen | yes | The seconds this line's clip should run — one of its model's options. |
| `docs.setLineModel` | `docId?` `lineId` `model` | none | projectOpen | yes | Which video model the line is meant for (veo-3.1 or omni). |
| `docs.addExtra` | `docId?` `lineId` `side` `word` | none | projectOpen | yes | Attach an extra word before (left) or after (right) a line. |
| `docs.removeExtra` | `docId?` `lineId` `side` `word?` `at?` | none | projectOpen | yes | Drop one extra word from a line, by word or position. |
| `docs.addMasterPrompt` | `docId?` `name?` `text?` `voice?` | none | projectOpen | yes | Add a master prompt to the document and open it (`voice` is the narrator's pronoun: `he` or `she`). |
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
| `graph.get` | — | none | canvasOpen | yes | The compact view of the open canvas: nodes with whitelisted data (prompts, models, names) plus each node's DERIVED status (queued / running / done / failed / cancelled / interrupted / idle), its lastRun outcome and, on media cards, mediaReady, edges as ids with kind/slot, the camera and the revision. A canvas drawn from a plan carries `derivedFrom { planId, section, builtAt }`: commands that add or remove cards or arrows are refused there (change the plan instead). Call this before acting on node ids. The raw `data.status` word is never in the view: an old `generating` word never reads live (a card's live status is its run's; the word with no run reads `interrupted`), and the old `ready` is `mediaReady: true` (a finished run reads `done`) — wait on `mediaReady`, never on a word. |

## `nodes.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `nodes.describe` | `query?` | none | always | yes | Teach me the node types: for each one its purpose, how to fill its data, its input/output ports with data type and capacity, a generator's selectable models with their capabilities, plus the data types and the connection rules in plain words. Optional query = a case-insensitive substring on id, name, category or description (e.g. video). Call this before canvas.connect. |

## `node.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `node.setTags` | `nodeId` `tags?` `categories?` | internal | canvasOpen | yes | Set a media card's #tags and / or @categories (each list replaces its predecessor; omit one to keep it). One undo step when something changed; the Library twin of a filed card follows. The Details panel's search box (# tag, @ category). |
| `node.rename` | `nodeId` `name` | internal | canvasOpen | yes | Set a node's display name (the Inspector header; also its Library twin when it has one). One undo step when it actually changed. An empty name clears the override on generators and notes (their name derives from the prompt / first line again); media and result cards keep needing a name. |

## `trim.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `trim.set` | `nodeId` `inSec` `outSec` | internal | canvasOpen | yes | Set a video's playable window (In/Out in seconds of the original clip); playback and (later) export loop inside it, the stored bytes never change. Out is clamped to the clip's length; a window covering the whole clip clears the trim. One undo step. Video cards, video assets and audio cards. |

## `speed.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `speed.set` | `nodeId` `speed` | internal | canvasOpen | yes | Set a video's playback speed multiplier (0.1× … 8×; 1 = normal, stored as no override). Preview honours it at once; export will too. One undo step. Video cards, video assets and audio cards. |

## `inspector.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `inspector.toggle` | `open?` | none | always | yes | Open or close the Inspector panel (the selected node's preview at full quality, with its Details / Edit subpanel and the Adjust panel). |
| `inspector.setTab` | `tab` | none | always | yes | Show the Inspector's subpanel on its Edit tab (trim, speed) or its Details tab (name, provenance, library metadata). Opens the subpanel. |
| `inspector.toggleSub` | `open?` | none | always | yes | Open or close the Inspector's subpanel (Edit \| Details, right of the preview). |
| `inspector.toggleAdjust` | `open?` | none | always | yes | Open or close the colour Adjust panel (left of the Inspector's preview). |
| `inspector.reveal` | `sub` | none | canvasOpen | yes | Open the Inspector for the selection: with sub=false the preview alone (a single click on a card), with sub=true the preview and its subpanel on the last tab (a double click). |
| `media.screenshot` | `nodeId` | internal | canvasOpen | yes | Save the frame the mounted preview (Inspector or fullscreen) is showing, at the clip's native size, as a NEW image card right of the clip. NOT_READY when the clip is not open in a preview. |
| `inspector.setAdjustTab` | `tab` | none | always | yes | Pick which grading tab the Inspector's Adjust section shows (a registered adjust tab: basic, hsl, … — NOT_FOUND otherwise). |

## `media.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `media.fullscreen` | `nodeId` | none | canvasOpen | yes | Open a ready media node (an image or video asset, a result card) in the fullscreen viewer — trim and speed apply; Left/Right step through the batch's siblings; Esc, a double-click, the backdrop or the toggle key close it. |
| `media.exitFullscreen` | — | none | always | yes | Close the fullscreen viewer if it is open. |

## `adjust.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `adjust.set` | `nodeId` `patch` | internal | canvasOpen | yes | Change a media node's colour grade with a deep-partial patch: color (temp, tint, saturation), lightness (exposure, contrast, highlight, shadow, whites, blacks, brilliance), effects (sharpen, clarity, particles, fade, vignette, feather — a soft transparent border), hsl.ranges.{red\|orange\|yellow\|green\|teal\|blue\|purple\|magenta}.{hue,saturation,brightness}, the enabled flags. Every value is -100…100 (unipolar effects 0…100); 0 = as shot. One undo step per real change; a grade equal to the default (all zeros, enabled, HSL off) is stored as nothing; the preview and (later) export apply the same baked LUT. |
| `adjust.reset` | `nodeId` `group?` | internal | canvasOpen | yes | Reset a media node's grade: one group (color, lightness, effects, hsl — its enable flag is kept) or everything (all, the default). One undo step. |
| `adjust.setEnabled` | `nodeId` `section` `enabled` | internal | canvasOpen | yes | Turn the Adjust section or the HSL section on or off without losing its values (the CapCut-style checkbox). One undo step. |
| `adjust.copy` | `nodeId` `paths?` | none | canvasOpen | yes | Remember a media node's grade (identity counts) so adjust.paste can apply it to other nodes — the WHOLE grade, or with `paths` only those parameters (color.temp, lightness.exposure, effects.vignette, hsl.ranges.blue.hue …; several copies add up). Session-only; nothing changes. |
| `adjust.paste` | `nodeIds` | internal | canvasOpen | yes | Apply the copied grade — or the copied parameters over each node's own grade — to these media nodes (EMPTY_CLIPBOARD when nothing was copied). ONE undo step for the whole paste; nodes already carrying that grade are skipped. |

## `sidebar.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `sidebar.setPanel` | `id` | none | canvasOpen | yes | Open this panel in the left dock (navigator, lines, library, or a plugin's). NOT_FOUND names the registered ids. |
| `sidebar.toggle` | `id?` | none | canvasOpen | yes | Without an id: collapse the left dock, or expand it to the panel that was open last. With an id: open that panel, or collapse the dock when it is already the open one (the strip button's behaviour). |

## `nav.*`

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

## `spend.*`

A command labelled `risk: "spend"` (in `commands.list`: `gen.run`, `gen.rerun`, `flow.downloadMedia`, `plan.generate`) runs only inside an amount a person approved — see [commands.md](commands.md) (the spend gate).

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `spend.approve` | `amount` `unit?` `planId?` `note?` | none | projectOpen | no | Approve an amount that paid commands (gen.run, a quality download, an agent's work) may spend in the open project — or only for one plan of it — in credits (the default) or US dollars (`unit: "usd"`); a paid command draws only on approvals of its quote's unit. A paid command draws on it instead of asking again; spend.list shows what is left. Approvals last this session (the ledger keeps the line). Only a person can approve, in the app. |
| `spend.list` | `planId?` `unit?` | none | projectOpen | yes | What a person approved for paid commands in the open project this session, and what is used, held (paid commands still running) and remaining. Pass planId for what that plan can draw on (its own approvals and the project-wide ones), unit for the usd totals (credits by default; the approvals of both units are listed). A paid command (risk: spend in commands.list) runs for an agent only when its price fits in what remains. |
| `spend.revoke` | `approvalId` | none | projectOpen | no | Take back an approval of the open project: nothing more can be spent from it. What it already paid for stays recorded (used); a paid command still running finishes on what it held. Only a person can revoke, in the app. |
| `spend.ledger` | `planId?` `allProjects?` `offset?` `limit?` | none | always | yes | The money ledger, newest first: every approval and revoke, every hold, settle and release of a paid command's quote, and every paid request's intent (written before it left, with its request number and the whole request), sent (the provider's job id) and outcome. Lines are only ever added and survive a restart. An agent reads only the open project's lines (no project open = an empty page; allProjects is REJECTED for it — an intent holds the whole request); a person sees every project's when none is open, or with allProjects. planId keeps one plan's. A page: total, returned, next. |
| `spend.unfinished` | `offset?` `limit?` | none | always | yes | The paid requests whose ending the app does not know (an intent with no outcome: the app closed, the connection broke or the wait timed out after the request may have left). Every project's, oldest first, each with `can` (lookup / resend / cannotTell / providerOff); a request this session is still running is not listed. Nothing is ever re-sent by itself. A page. |
| `spend.resolve` | `requestKey` | none | always | no | Ask the provider how an unfinished paid request ended, without paying twice: a lookup follows the job it has (no send) or marks one it never got failed (nothing re-sent); a provider that answers the same job for the same number gets the SAME request again; any other provider cannot tell: nothing is sent and the request is closed as unknown (the Activity tab's "I checked — close it"). Writes the outcome line; a result that comes back goes to the request's resume handler (a plan's takes). risk: spend, price 0. Only a person can ask, in the app. |
| `spend.reconcile` | `providerId` | none | always | yes | Compare what the provider says is left on its account with what the ledger says was paid it since the last reading: `first`, `matches` or `differs` with the numbers — or `cannotCompare` unless the provider can tell its balance AND the setting `kernel.soleAccounts` lists it (the account is this app's alone). |

## `engine.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `engine.setMode` | `mode` `confirm?` | none | always | no | Choose where pixels come from: flow (the active generation provider — real jobs) or placeholder (fake local gradients, free). Switching to flow while the provider's test mode is OFF needs its confirm word. |

## `theme.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `theme.list` | — | none | always | yes | Every registered theme (built-in and plugin-contributed) and which one is active. |
| `theme.set` | `id` | none | always | yes | Apply a registered theme to the whole app (its token map goes onto :root — edges, minimap and timeline repaint too) and remember it across restarts. |

## `check.*` (the verify plugin)

The checks that judge every arriving take. Each verdict is PASS, FAIL, UNSURE or NOT_CHECKED, with evidence and what it did not cover. `check.run` and `check.calibrate` answer at once with a run id; the worker does the work in one run.

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `check.list` *(plugin: verify)* | — | none | always | yes | Every check with its version, what it applies to, what it does not look at, and its measured accuracy from the latest calibration (absent = never measured). |
| `check.run` *(plugin: verify)* | `subjects` `checks?` | none | always | yes | Run the checks that apply on the given subjects. ONE run for the call; every (subject × check) gets a verdict. Answers with the run id and how many verdicts are queued. |
| `check.verdicts` *(plugin: verify)* | `planId?` `takeIds?` `offset?` `limit?` | none | always | yes | The verdicts of real takes, oldest first, as a page (total, returned, next). |
| `check.examples` *(plugin: verify)* | `checkId?` | none | always | yes | The known examples the checks are tested on, all of them, optionally of one check. |
| `check.seed` *(plugin: verify)* | `subjects` `faults?` | none | always | yes | From approved takes, make good examples (expect PASS) and bad copies with a planted fault (black, freeze, cut, wrongStart). Needs the worker for the planted faults. Answers how many were created. |
| `check.addExamples` *(plugin: verify)* | `examples` | none | always | yes | Store known examples a caller built (for instance a clip a kit flagged as bad). |
| `check.calibrate` *(plugin: verify)* | `checkId` | none | always | yes | Run one check on all its known examples (ONE run) and store how many good and bad it got right and which bad ones it let through. |

## `plan.*` (the production plugin)

The plan of record of each ad (script → slots → parts → takes), the project's notes, brief and reference ads, and the claims between agents. Every write announces `plan.changed { planId, what }` (a new note also `plan.noteAdded`). A command that names a plan or a take reaches only the OPEN project's: another project's answers `NOT_FOUND` ("No plan … in this project.").

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `plan.list` *(plugin: production)* | `includeArchived?` | none | projectOpen | yes | The plans of record of the open project, most recently changed first: title, category, the pinned playbook version, whether the script is confirmed, how many slots and references. Archived plans are left out unless includeArchived — the answer says how many it hid (`hiddenArchived`). |
| `plan.get` *(plugin: production)* | `planId` `include?` `offset?` `limit?` | none | projectOpen | yes | One plan of record, whole: the script, the references, the slots, the gates, the trust switches and the frozen playbook it is pinned to. include: ["takes", "marks"] adds its takes and marks, each as a page (offset / limit; total, returned and next say what is left). |
| `plan.playbooks` *(plugin: production)* | — | none | always | yes | Every playbook this app knows, each version on its own row (latest = what plan.create pins by default): the ad category, the stages and their gates, the Storyboard groups and the slot kinds with their parts. |
| `plan.create` *(plugin: production)* | `title` `playbookId` `version?` `provider?` `script` | none | projectOpen | yes | Start the plan of record of one ad in the open project: it pins the playbook version (the newest unless version is given) by keeping a frozen copy, reads the script into sections and lines (from `script.text` with headings, or from structured `script.sections` — `{ id, label, kind, text }`, kept as given), and waits at the script gate until a person confirms the script. Returns the new plan's id. |
| `plan.archive` *(plugin: production)* | `planId` `archived` | none | projectOpen | no | Hide a plan from the plan list (archived: true) or bring it back (archived: false). Nothing is deleted. A person's decision: refused for agents and plugins ("Only a person can archive a plan in the app."). |
| `plan.importKit` *(plugin: production)* | `path` `readOnly?` `buildCanvases?` `populateDoc?` `createSequence?` | none | projectOpen | yes | Read a FlowPilot kit (`rollout_kit.json`, schema `rollout-kit/1`) or legacy finished kit folder (`project.json` + `media.json`, schema `project/1`) and import it into the open project (plan, takes linked in place, marks, notes, brief, reference ads, Brief document, and canvases). Returns `{ planId, format, canvases, report }`. |
| `plan.importKitProject` *(plugin: production)* | `path` `projectName?` `readOnly?` `buildCanvases?` `populateDoc?` `createSequence?` `open?` `ifExists?` | none | always | yes | Create a dedicated RollOut project for a single FlowPilot kit (`rollout-kit/1`) or legacy `project/1` folder, import its plan, takes, marks, notes, brief, reference ads, and Brief document, build its canvases (`References & Cuts` plus one canvas per script section), and optionally open it. Works from the project gate. |
| `plan.importKitsBatch` *(plugin: production)* | `path` `slugs?` `includePractice?` `buildCanvases?` `populateDoc?` `ifExists?` | none | always | yes | Read a FlowPilot `kits/` folder (`rollout_index.json` or subdirectory scan) and import each selected kit as its own RollOut project (reporting `imported`, `skipped`, and `failed` without stopping on a single failure). |
| `plan.approve` *(plugin: production)* | `takeId` `note?` | none | projectOpen | yes | Approve a take. Only a person approves; an agent is refused with FORBIDDEN unless a person switched "trust this phase" on for the stage that makes the part (then the mark is by trust). Returns `{ markId, by }`. |
| `plan.pick` *(plugin: production)* | `takeId` | none | projectOpen | yes | Choose a take. A pick is not an approval; with trust on for the stage an agent's pick also records the approval by trust. Returns `{ markId, approvedByTrust }`. |
| `plan.redo` *(plugin: production)* | `takeId` `note?` | none | projectOpen | yes | Send a take back with a note; the part goes to the state redo. A person's note is also stored as a `redo` note an agent must answer (`noteId` in the answer). |
| `plan.clearMark` *(plugin: production)* | `planId` `slotId` `part` | none | projectOpen | yes | Take a part's decision back (a clear mark; earlier marks stay in the history). |
| `plan.setTrust` *(plugin: production)* | `planId` `stage` `on` | none | projectOpen | no | Switch "trust this phase" on or off for one stage. A person's decision; written into the action log with its source. |
| `plan.requestGate` *(plugin: production)* | `planId` `stage` `note?` | none | projectOpen | yes | Say a stage is ready for the person's yes: its gate goes to waiting. Only a person passes it. |
| `plan.passGate` *(plugin: production)* | `planId` `stage` `force?` | none | projectOpen | no | Say yes at a gate. Lists the blockers and refuses unless `force: true`; the brief gate passes only through `plan.confirmScript`. A person's decision. |
| `plan.confirmScript` *(plugin: production)* | `planId` | none | projectOpen | no | A person confirms the script shown at the script gate: sets `script.confirmedAt` and passes the brief gate. |
| `plan.stage` *(plugin: production)* | `planId` | none | projectOpen | yes | The stage machine of one plan: the current stage, every stage with its gate state, blockers and trust switch, the script gate's evidence and the part-state counts. |
| `plan.briefing` *(plugin: production)* | `planId?` `stage?` | none | projectOpen | yes | Everything an agent needs before working on one plan and stage: state, waiting items, budget, rules in scope (active only), what it may not do, what to do next. Lists capped at 50 with the true totals. |
| `plan.propose` *(plugin: production)* | `planId` `slots` `references?` | none | projectOpen | yes | Hand over the whole set of slots (and optionally the references) for a plan, as data. Every rule is checked first and ALL faults are answered at once; the proposal is stored WHOLE only when no blocking fault is left, otherwise nothing changes. Returns `{ ok, faults, stored, reopenedGate? }`. Refused for a read-only import (`REJECTED`) and until a person confirms the script (`NOT_READY`). From an agent: removing a slot a person approved work on, or changing its kind, prompts, models or words, is `FORBIDDEN`; a stored change after a person passed the plan gate puts that gate back to waiting (`reopenedGate: "plan"`). |
| `plan.validate` *(plugin: production)* | `planId` | none | projectOpen | yes | Check the stored slots and references of a plan against its playbook and the active rules and answer every fault. Changes nothing. Returns `{ ok, faults }`. |
| `plan.patch` *(plugin: production)* | `planId` `ops` | none | projectOpen | yes | Change a plan with small ops (setSlot, addSlot, removeSlot, moveSlot, setReference, removeReference); the result is checked like a proposal and stored only when valid. One call is one undo step in the Storyboard (history provider `plan`). Returns `{ ok, faults, stored, reopenedGate? }`; the same person's-yes rules as `plan.propose`. |
| `plan.generate` *(plugin: production)* | `planId` `part` `slotIds?` `count?` | none | projectOpen | yes | Make takes of ONE part (frame, video, image, end or line) for the plan's slots through the plan's provider (`transportFor(plan.provider)` — the replay provider for a demo): one request per slot for `count` takes (default the playbook's), each take stored with its prompt, model, settings, references used, cost and run, then checked (`plan.runChecks`). Without `slotIds` it makes the slots that have no take of that part yet or were sent back. **It spends** (`risk: "spend"`): the price is every request's model × count (× seconds) from the provider's catalog, summed, naming the plan (a simulated provider's quote says so); it runs only inside an amount a person approved — otherwise `NEEDS_APPROVAL` with the quote. Refused first: a read-only plan (`REJECTED`), an unknown provider (`NOT_FOUND`), the stage rules (`NOT_READY`: the script gate, the plan gate, "No video from a frame a person has not approved (slot …)."), an agent on a part that waits for a person (it made its two repairs since a person last marked it — `NOT_READY`) or whose last paid request has no known ending (`NOT_READY` "… a person must resolve it in Activity first."; without `slotIds` such slots are left), a slot another agent claimed (`BUSY` "Claimed by another agent until …"), a slot already being made (`BUSY` — also for a second dispatch of the same slots at once), the provider signed in to an account of another brand than the plan's (`REJECTED`). The handler sends exactly the batch the price quoted; each request's key names its run and the request names its plan; a request that failed as a whole leaves a `failed` take per take it asked for; every take keeps who asked (`madeBy`). Answers at once `{ runId, slots, slotIds, quote, warnings? }` (the quote's unit is the model's: credits or usd); the takes arrive as the run goes. |
| `plan.repair` *(plugin: production)* | `takeId` `prompt?` `model?` `refIds?` | none | projectOpen | yes | Make ONE new take of a failed take's slot and part with a changed prompt, model or references for this request only (the slot is not edited); the take records `repair { of, try }`. Only a take whose newest standing verdict of some check is FAIL (`NOT_READY` "Only a failed take is repaired."), never after the part was approved (`REJECTED` "This part already passed."). An agent repairs a part at most twice (the playbook part's `repairs`) since a person last marked it; then the part waits for a person — its next repair answers `NOT_READY` "Two repairs are used; the slot waits for a person." and its `plan.generate` of the part is refused too; the slot is flagged (`needsPerson`) in the background once that last repair failed. An agent's repair is also refused while a paid request of the part has no known ending (`NOT_READY` "Slot <id> has a paid request whose ending is not known; a person must resolve it in Activity first."). A person repairs without a limit. **It spends** exactly like `plan.generate` (the same price rule, pinning, claims, account check and `BUSY`). Returns `{ runId, slotId, part, try, quote, warnings? }`. |
| `plan.runChecks` *(plugin: production)* | `planId` `takeIds?` | none | projectOpen | yes | Run the checks the playbook names for each part on the plan's takes that arrived with a copy on disk (all, or `takeIds`), through the verify plugin's `check.run` — one run per list of checks. Answers at once `{ queued, runIds, subjects, note? }`; the verdicts arrive as `check.verdict` events. With the verify plugin off: `queued: 0` and a note. |
| `plan.cut` *(plugin: production)* | `planId` `name?` | none | projectOpen | yes | The first cut: the approved takes of the plan's timed slots in script order (hooks first, then the body; the approved take of each slot's last part, as long as the slot's words) on a NEW Studio timeline (`studio.createSequenceFromMedia`, opened). Refused (`NOT_READY`) until a person passed the videos gate, and when no slot has an approved take. Returns `{ sequenceId, clips, skipped }`. |
| `plan.buildCanvas` *(plugin: production)* | `planId` `section?` | none | projectOpen | yes | Draw the plan on canvases: one canvas per section with slots to draw (or only `section`), named `<plan title> · <section> (plan)`, every card and arrow from the plan (a row per slot: references, image generator, picture takes, video generator, its takes; references → the image generator, the approved start frame — else the pick — and an avatar line's master, else cast, reference → the video generator's first frame). A redraw keeps the cards a person moved and what the canvas learned about each file; the same drawing is not written again. Kept media is never drawn (`skipped` says so). `BUSY` while a card on the canvas has a live run. Returns `{ canvases: [{ section, name, canvasId, nodes, edges, created, redrawn }], skipped }`. |
| `plan.showTake` *(plugin: production)* | `takeId` | none | projectOpen | yes | Draw the take's section again (so it is current), open that canvas and reveal the take's card (the Canvas tab shows, the view centres on it). Kept media — an imported kit's `asset` slots and `extra` takes — is refused: "This take is kept media, not part of the plan's drawing; it stays in the Storyboard."; a take with no file too. Returns `{ canvasId, nodeId }`. The Storyboard's G key. |
| `plan.addNote` *(plugin: production)* | `planId?` `slotId?` `takeId?` `text` `from?` `kind?` `range?` | none | projectOpen | yes | Store a note of the open project that must be answered, about the project, a plan, a slot, a take or a stretch of the script. A person's note is from the person or the client; an agent's from the agent (`FORBIDDEN` otherwise). Announced as `plan.noteAdded`. Returns `{ noteId, from }`. |
| `plan.answerNote` *(plugin: production)* | `noteId` `text` | none | projectOpen | yes | Answer a note: the answer keeps who wrote it, when, and an agent's session; the note becomes answered. A closed note is `REJECTED`. Returns `{ noteId, state, answers }`. |
| `plan.closeNote` *(plugin: production)* | `noteId` | none | projectOpen | no | A person closes a note (done); it and its answers are kept. |
| `plan.notes` *(plugin: production)* | `planId?` `state?` `offset?` `limit?` | none | projectOpen | yes | The open project's notes, oldest first, as a page, with `unanswered` (the open notes in scope); `state: "unanswered"` lists what an agent still owes. |
| `plan.setBrief` *(plugin: production)* | `clientBrief?` `agentInstructions?` | none | projectOpen | no | A person stores the open project's client brief and / or the one box of instructions for the agent; a field left out keeps its text. |
| `plan.brief` *(plugin: production)* | — | none | projectOpen | yes | The open project's client brief and instructions for the agent (empty when none was stored). |
| `plan.addRefAd` *(plugin: production)* | `path` `name?` | none | projectOpen | yes | Store a reference ad of the open project as a record: its path and a name (the file is not read or copied). Returns `{ refAdId, name }`. |
| `plan.refAds` *(plugin: production)* | `offset?` `limit?` | none | projectOpen | yes | The open project's reference ads, oldest first, as a page: path, name, shots, words, beats. |
| `plan.setRefAd` *(plugin: production)* | `id` `shots?` `words?` `beats?` | none | projectOpen | yes | Fill in a reference ad's shots, words and / or beats; a list given replaces the old one. |
| `plan.claim` *(plugin: production)* | `planId` `slotIds` `ttlSec?` | none | projectOpen | yes | Claim slots for this agent session (all or nothing, `ttlSec` default 600, at most 3600; claiming again extends): another agent's `plan.generate`, `plan.repair` and `plan.patch` on them answer `BUSY` until the claim ends. A person is never blocked (and cannot claim); an agent call with no session id cannot claim (`BAD_PARAMS`) and every claim refuses it. Returns `{ slotIds, until }`. |
| `plan.release` *(plugin: production)* | `planId` `slotIds?` | none | projectOpen | yes | End this session's claims on a plan (all, or `slotIds`); another agent's claims stay; a person may release any. Returns `{ released }`. |
| `plan.claims` *(plugin: production)* | `planId` | none | projectOpen | yes | The live claims on a plan's slots as a page: slot, until when, and whether this session holds it (`mine`). |
| `plan.markReferenceFaulty` *(plugin: production)* | `planId` `refId` `note` | none | projectOpen | yes | Flag a reference as faulty with what is wrong; every approved take made from it (through the frames made from it too) gets a `check` note "made from a faulty reference: <note>". It only flags. Returns `{ refId, already, takes, noteIds }`. |
| `plan.clearReferenceFault` *(plugin: production)* | `planId` `refId` | none | projectOpen | no | A person takes the faulty flag off a reference: the fault record is stamped `clearedAt` / `clearedBy` and kept, never removed; the notes it caused stay. Returns `{ refId, cleared }`. |
| `plan.takesFromReference` *(plugin: production)* | `planId` `refId` `offset?` `limit?` | none | projectOpen | yes | Every take made from a reference — directly, or through a take made from it (a clip from a start frame), to any depth — as a page in slot order with `via`, `depth`, its part's state and `approved`; and `isFaulty` plus the reference's newest fault record (`faulty`, a cleared one included). |
| `plan.takeChain` *(plugin: production)* | `takeId` | none | projectOpen | yes | Why a take looks the way it does: the slot (words, idea, why), the prompt, model, settings, cost and run, the slot's references (role, used or not), the start frame it was made from (approved or not), the active rules in force for its part (`knowledge.rulesFor`), the checks that ran (latest verdict each) and the ones that did not run with why, and every decision and note. `unavailable` says what could not be read (the knowledge or verify plugin is off). |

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
| `studio.createSequenceFromMedia` *(plugin: studio)* | `name` `clips` `open?` | none | projectOpen | yes | Create a NEW timeline from media handles rather than canvas cards (each clip `{ handle, kind, label?, durationSec?, posterKey? }`, in order on the main track, a sound on the audio track, trimmed to its `durationSec`); `open: true` makes it the active timeline and shows the Studio tab. Returns `{ sequenceId, clipIds }`. `plan.cut` uses it. |
| `studio.addToSequence` *(plugin: studio)* | `sequenceId` `nodeIds` | none | canvasOpen | yes | Append READY pool videos (by nodeId, in order) to an existing sequence. |
| `studio.moveClip` *(plugin: studio)* | `sequenceId` `from` `to` | none | projectOpen | yes | Move a clip from one 0-based position to another (the drag and the arrow buttons both dispatch this). |
| `studio.removeClip` *(plugin: studio)* | `sequenceId` `index` | none | projectOpen | yes | Remove the clip at a 0-based position (the clip's bytes are untouched — only the list entry goes). |
| `studio.renameSequence` *(plugin: studio)* | `sequenceId` `name` | none | projectOpen | yes | Give a sequence a new name. |
| `studio.toggleCanvasTimeline` *(plugin: studio)* | `open?` | none | canvasOpen | yes | Show or hide the timeline under the canvas (Ctrl+R): the selected video card's own sequence — its clip on the main track, sound inside it, more tracks and drops welcome — with its captions as a lane, the tabs of this canvas's sequences, and a compact player. The dock toolbar makes room while it shows. |
| `studio.openCanvasSequence` *(plugin: studio)* | `nodeId?` `sequenceId?` `rebuild?` | none | canvasOpen | yes | Show a canvas sequence in the timeline under the canvas: a video card's own (`nodeId` — built on first use from the card, its trim and speed carried; `rebuild` makes it again from the card) or a sequence by id. Opens the panel. |
| `studio.createCanvasSequence` *(plugin: studio)* | `name?` | none | canvasOpen | yes | A new free sequence under the canvas (named for you unless given — "Timeline 01" …), opened at once; drop cards onto it. It appears in the Studio's Media › Subprojects as a compound entry. |
| `studio.duplicateSequence` *(plugin: studio)* | `sequenceId` `name?` | none | projectOpen | yes | A copy of a sequence with fresh ids (named "<name> copy" unless a name is given); the copy opens. |
| `studio.deleteSequence` *(plugin: studio)* | `sequenceId` | none | projectOpen | no | Forget a sequence (its clips' bytes are untouched). UI only — deleting user data is a human decision. |
| `studio.play` *(plugin: studio)* | `sequenceId` | none | projectOpen | no | Play the main track through the fullscreen player as ONE cancellable run (the ✕ in Processes, or close the player). UI only. |
| `studio.export` *(plugin: studio)* | `sequenceId?` `what?` `include?` `fps?` `path?` | none | projectOpen | yes | Render the timeline (inside its In / Out points when set) or the selected clips to a file: video + audio or video only as MP4 (WebM when the WebView cannot write MP4) recorded in real time from the same compositor the preview uses, or audio only as an exact offline WAV mix. One cancellable run (it takes as long as the cut plays). The file goes to `path` when given — the extension follows the format — else to the file a save dialog picks, which only the app's own UI can open: an agent gives a path. Desktop only. |
| `studio.setMediaView` *(plugin: studio)* | `tab?` `side?` `query?` `sort?` `dir?` `layout?` | none | projectOpen | yes | Set the Studio's Media pane: the top tab (media, audio, text, stickers, effects, transitions, captions, filters, adjustment, templates, ai-avatar), the tab's sidebar item, the search query (words match the name, #tags, @categories, the node type, the length), the sort (added \| name \| duration) and its direction, grid or list. Omitted fields keep their value. |

The TIMELINE (a sequence is a timeline: tracks, clips with trim / speed / volume / transform / keyframes, markers, In / Out). Editing commands are one undo step each (`internal` — the timeline's own history, Ctrl+Z on the Studio tab); transport, selection and view commands are `none`. `sequenceId` defaults to the timeline open in the Studio tab; `clipIds` defaults to the selection.

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `studio.getTimeline` *(plugin: studio)* | `sequenceId?` | none | projectOpen | yes | The whole timeline: tracks (top to bottom), every clip with its id, start / end, source range, speed, volume, transform, keyframes; markers; settings; In / Out. No file paths. |
| `studio.getTransport` *(plugin: studio)* | — | none | projectOpen | yes | The playhead, playing / rate, the selection, the clips under the playhead, the tool and the zoom. |
| `studio.openSequence` *(plugin: studio)* | `sequenceId` | none | projectOpen | yes | Make a timeline the one the Studio tab shows and the other studio.* commands act on by default. |
| `studio.addClips` *(plugin: studio)* | `sequenceId?` `nodeIds` `trackId?` `atSec?` | internal | projectOpen | yes | Place READY media cards of the open canvas (the pool), Library items (`library:<itemId>` — any canvas's clip or a scanned folder's, library.list finds them) or canvas sequences (`seq:<id>`, a LINKED compound clip) on a track (the main track by default) at a time (the track's end by default). |
| `studio.addTextClip` *(plugin: studio)* | `sequenceId?` `text?` `trackId?` `atSec?` `durationSec?` | internal | projectOpen | yes | Put a title on a text track (made above the video when none exists) at a time (the playhead by default). `text` is a partial style object: `{ content, size (px at the frame's size), color, align (left/center/right), x, y (0–1, the box's centre), bold, background? }`. |
| `studio.splitClips` *(plugin: studio)* | `sequenceId?` `atSec?` `clipIds?` `all?` | internal | projectOpen | yes | Cut clips in two at a time: the named clips, else the selection, else every clip under that time (Ctrl+B / Ctrl+Shift+B). |
| `studio.deleteLeft` *(plugin: studio)* | `sequenceId?` `atSec?` `clipIds?` | internal | projectOpen | yes | Remove the part of each clip before a time (Q). |
| `studio.deleteRight` *(plugin: studio)* | `sequenceId?` `atSec?` `clipIds?` | internal | projectOpen | yes | Remove the part of each clip after a time (W). |
| `studio.removeClips` *(plugin: studio)* | `sequenceId?` `clipIds?` `ripple?` | internal | projectOpen | yes | Delete clips; the magnet closes the gap on the main track, ripple closes it elsewhere (Delete / Shift+Delete). |
| `studio.cutClips` *(plugin: studio)* | `sequenceId?` `clipIds?` | internal | projectOpen | yes | Copy the clips to the Studio clipboard and remove them (Ctrl+X). |
| `studio.moveClipTo` *(plugin: studio)* | `sequenceId?` `clipId` `startSec` `trackId?` `newTrack?` | internal | projectOpen | yes | Put a clip at a time, optionally on another track; groups and linked audio follow; the magnet reorders the main track; an overlap elsewhere is refused. |
| `studio.trimClip` *(plugin: studio)* | `sequenceId?` `clipId` `inSec?` `outSec?` | internal | projectOpen | yes | Change a clip's source In / Out; trimming In keeps the clip's end, trimming Out keeps its start. |
| `studio.duplicateClips` *(plugin: studio)* | `sequenceId?` `clipIds?` | internal | projectOpen | yes | Copy clips right after themselves (Ctrl+D). |
| `studio.copyClips` *(plugin: studio)* | `sequenceId?` `clipIds?` | none | projectOpen | yes | Copy clips to the Studio clipboard (Ctrl+C). |
| `studio.pasteClips` *(plugin: studio)* | `sequenceId?` `atSec?` `trackId?` | internal | projectOpen | yes | Place the copied clips at a time (the playhead by default) on their original tracks when they exist (Ctrl+V). |
| `studio.setClip` *(plugin: studio)* | `sequenceId?` `clipId` `patch` | internal | projectOpen | yes | Change one clip: name, speed, volume, muted, opacity, enabled, transform, crop, text, transitionIn, adjust (a deep-partial colour grade; null clears it) — only the fields given. |
| `studio.setClips` *(plugin: studio)* | `sequenceId?` `clipIds?` `patch` | internal | projectOpen | yes | Apply one properties patch (speed, volume, muted, opacity, transform, transitionIn, adjust) to the given clips or the selection, in ONE undo step. A field a clip cannot take (a speed on an image, a picture property on audio) is skipped for that clip. |
| `studio.copyClipProps` *(plugin: studio)* | `sequenceId?` `clipId?` `props?` | none | projectOpen | yes | Remember properties of a clip (the one selected when omitted) for studio.pasteClipProps: every property, or only the named ones (speed, volume, opacity, transform, transitionIn, adjust). Copies merge; session-only. Ctrl+Alt+C. |
| `studio.pasteClipProps` *(plugin: studio)* | `sequenceId?` `clipIds?` | internal | projectOpen | yes | Apply the copied properties (studio.copyClipProps, or the right-click menus of the Properties pane) to the given clips or the selection — one undo step (studio.setClips underneath). Ctrl+Alt+V. |
| `studio.setClipsEnabled` *(plugin: studio)* | `sequenceId?` `clipIds?` `enabled` | internal | projectOpen | yes | Activate / deactivate clips (a deactivated clip stays but neither plays nor exports — V). |
| `studio.toggleMute` *(plugin: studio)* | `sequenceId?` `clipIds?` | internal | projectOpen | yes | Flip the sound of the clips (Ctrl+M). |
| `studio.rotateClips` *(plugin: studio)* | `sequenceId?` `clipIds?` `degrees` | internal | projectOpen | yes | Add degrees to the clips' rotation (R = 90°). |
| `studio.flipClips` *(plugin: studio)* | `sequenceId?` `clipIds?` `axis` | internal | projectOpen | yes | Mirror the clips horizontally or vertically. |
| `studio.addTrack` *(plugin: studio)* | `sequenceId?` `kind` `name?` `index?` | internal | projectOpen | yes | Add a video / text track above the main track, or an audio track below it - at the top / bottom, or at a track index (a video track only above the main track, an audio track only below). |
| `studio.dropClips` *(plugin: studio)* | `sequenceId?` `nodeIds` `kind` `index?` `atSec` | internal | projectOpen | yes | What a Media drag onto the timeline does: a NEW track of the kind at the index (video above the main track, audio below), the clips placed on it from atSec one after another (pool ids, `library:<itemId>` or `seq:<id>`). As audio, a video's sound goes on (an audio clip of the same media). |
| `studio.removeTrack` *(plugin: studio)* | `sequenceId?` `trackId` | internal | projectOpen | yes | Remove a track and its clips (never the main track). |
| `studio.setTrack` *(plugin: studio)* | `sequenceId?` `trackId` `patch` | internal | projectOpen | yes | Rename, mute, hide or lock a track. |
| `studio.moveTrack` *(plugin: studio)* | `sequenceId?` `trackId` `toIndex` | internal | projectOpen | yes | Reorder tracks (video / text above the main track, audio below). |
| `studio.addMarker` *(plugin: studio)* | `sequenceId?` `sec?` `color?` `label?` `nextColor?` | internal | projectOpen | yes | Put a marker on the ruler (M; Alt+M cycles the colour). |
| `studio.setMarker` *(plugin: studio)* | `sequenceId?` `markerId` `patch` | internal | projectOpen | yes | Move, recolour or label a marker. |
| `studio.removeMarker` *(plugin: studio)* | `sequenceId?` `markerId` | internal | projectOpen | yes | Take a marker off the ruler. |
| `studio.groupClips` *(plugin: studio)* | `sequenceId?` `clipIds?` | internal | projectOpen | yes | Make clips move together (Ctrl+G). |
| `studio.ungroupClips` *(plugin: studio)* | `sequenceId?` `clipIds?` | internal | projectOpen | yes | Let grouped clips move on their own (Ctrl+Shift+G). |
| `studio.makeCompound` *(plugin: studio)* | `sequenceId?` `clipIds?` `name?` | internal | projectOpen | yes | Turn the selected clips (or the given ones) into ONE compound clip holding them as a nested timeline: it sits on the topmost involved video track from the earliest start, spanning to the last end, and moves / trims / splits as one (Alt+G). studio.explodeCompound restores the clips. |
| `studio.explodeCompound` *(plugin: studio)* | `sequenceId?` `clipId?` | internal | projectOpen | yes | Put a compound clip's nested clips back on the timeline at its place — each on its original track when it still exists, else a new one (Alt+Shift+G). The compound's own trim and speed are not applied to them. |
| `studio.openCompound` *(plugin: studio)* | `sequenceId?` `clipId?` | none | projectOpen | yes | Open a compound clip as its own composition: a tab of its own where the clips inside are edited in isolation (double-click a compound clip). Every edit inside is written back into the compound at once; a compound that was linked to a canvas sequence stops following it at the first edit inside (from then on the compound and the sequence are different things). studio.closeCompound returns to the timeline it sits on. |
| `studio.closeCompound` *(plugin: studio)* | `sequenceId?` | none | projectOpen | yes | Close an opened compound clip's composition and return to the timeline it sits on (its edits are in the compound already). |
| `studio.linkClips` *(plugin: studio)* | `sequenceId?` `clipIds?` | internal | projectOpen | yes | Link a video and an audio clip so the linkage toggle moves them together (Ctrl+L). |
| `studio.unlinkClips` *(plugin: studio)* | `sequenceId?` `clipIds?` | internal | projectOpen | yes | Break the link between clips. |
| `studio.detachAudio` *(plugin: studio)* | `sequenceId?` `clipId?` | internal | projectOpen | yes | Split a video clip's sound onto an audio track as its own clip, linked to the video (Ctrl+Shift+S). |
| `studio.addKeyframe` *(plugin: studio)* | `sequenceId?` `clipId` `atSec?` `props` | internal | projectOpen | yes | Store property values (opacity, x, y, scale, rotation, volume) at a moment inside a clip; values between keyframes are interpolated. |
| `studio.keyframeHere` *(plugin: studio)* | `sequenceId?` `clipId?` | internal | projectOpen | yes | Store the clip's current values as a keyframe at the playhead (Alt+K). |
| `studio.setKeyframe` *(plugin: studio)* | `sequenceId?` `clipId` `keyframeId` `patch` | internal | projectOpen | yes | Move a keyframe or change its values. |
| `studio.removeKeyframe` *(plugin: studio)* | `sequenceId?` `clipId` `keyframeId` | internal | projectOpen | yes | Delete a keyframe. |
| `studio.freezeFrame` *(plugin: studio)* | `sequenceId?` `clipId?` `atSec?` `durationSec?` | internal | projectOpen | yes | Split a video clip at a time and insert a still of that frame between the halves (captured from the clip's decoder; UI-side). |
| `studio.setSettings` *(plugin: studio)* | `sequenceId?` `patch` | internal | projectOpen | yes | The toggles: magnet (P), snapping (N), linkage (~), previewAxis (S). |
| `studio.setInOut` *(plugin: studio)* | `sequenceId?` `inSec?` `outSec?` | internal | projectOpen | yes | The playback range on the ruler; null clears. |
| `studio.setInOutAtPlayhead` *(plugin: studio)* | `sequenceId?` `which` | internal | projectOpen | yes | Set the In (I) or Out (O) point where the playhead is. |
| `studio.setTimelineProps` *(plugin: studio)* | `sequenceId?` `patch` | internal | projectOpen | yes | Rename the timeline or change its frame rate / frame size. |
| `studio.seek` *(plugin: studio)* | `sec?` `deltaFrames?` `to?` | none | projectOpen | yes | Move the playhead: to a time, by frames, or to start / end / prevCut / nextCut / prevMarker / nextMarker / in / out. |
| `studio.playPreview` *(plugin: studio)* | `rate?` `fromIn?` `loop?` | none | projectOpen | yes | Start the preview from the playhead (or the In point) at a rate. |
| `studio.pausePreview` *(plugin: studio)* | — | none | projectOpen | yes | Stop the preview where it is (K). |
| `studio.togglePlay` *(plugin: studio)* | — | none | projectOpen | yes | Space: pause when playing, play otherwise. |
| `studio.shuttle` *(plugin: studio)* | `dir` | none | projectOpen | yes | J / K / L: each press doubles the rate in that direction; stop pauses. |
| `studio.select` *(plugin: studio)* | `sequenceId?` `clipIds` `mode?` | none | projectOpen | yes | Set, add to or toggle the clip selection. |
| `studio.selectAll` *(plugin: studio)* | `sequenceId?` | none | projectOpen | yes | Select every clip (Ctrl+A). |
| `studio.selectSide` *(plugin: studio)* | `sequenceId?` `side` `atSec?` | none | projectOpen | yes | [ / ]: select everything left / right of the playhead. |
| `studio.deselect` *(plugin: studio)* | — | none | projectOpen | yes | Clear the selection (Alt+X / Esc). |
| `studio.setTool` *(plugin: studio)* | `tool` | none | projectOpen | yes | select (A) or split (B — a click cuts). |
| `studio.zoom` *(plugin: studio)* | `pxPerSec?` `factor?` `fit?` | none | projectOpen | yes | Zoom the timeline: an absolute scale, a factor (Ctrl+= / Ctrl+−), or fit into a width. |
| `studio.zoomFit` *(plugin: studio)* | — | none | projectOpen | yes | Fit the whole timeline in the Studio tab (Shift+Z). |
| `studio.getLayout` *(plugin: studio)* | — | none | projectOpen | yes | The Studio's dock layout: the preset it came from (null once customised), the tree of splits (row / column with the fraction each child takes) and panes (media, details, player, timeline), the panes in reading order, and the presets on offer. |
| `studio.setLayout` *(plugin: studio)* | `preset` | none | projectOpen | yes | Arrange the Studio's panes by a preset: capcut (the default — media, details and player across the top, the timeline below), timeline (a tall timeline), player (a big player), classic (the pool left, the player over the details right, the timeline below). The layout picker button at the top right of the Studio tab lists the same presets. |
| `studio.setSplit` *(plugin: studio)* | `path` `sizes` | none | projectOpen | yes | Set the fractions of one split of the layout tree (path = child indexes from the root; sizes = one fraction per child, normalised to sum 1, none below 0.1). A divider drag commits this once on release. |
| `studio.swapPanes` *(plugin: studio)* | `a` `b` | none | projectOpen | yes | The two panes trade places in the layout (dragging a pane's title onto another pane does this). |

## `recipes.*`

A recipe is a saved sequence of commands. `{{param}}` placeholders fill from `params` at apply time; `{{$N.field}}` reads step N's result (how a later step uses the node id an earlier step created). The built-in `recipe.imageBatch` (params `prompt`, `count`) expands to add/prompt/run triplets. `recipes.save` captures the ACTION LOG, whose params are summarized — it refuses steps carrying a masked `<secret>`, and long strings may have been truncated, so review saved steps.

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `recipes.list` | — | none | always | yes | Every recipe — built-ins plus saved ones — with its placeholder params. Apply one with recipes.apply. |
| `recipes.apply` | `id` `params?` | none | projectOpen | yes | Replay a recipe's steps in order, substituting {{param}} placeholders from params ({{$N.field}} reads step N's result). Stops on the first failing step and reports it. Steps needing an open canvas fail NOT_AVAILABLE when only a project is open; an agent caller may only replay agent-visible steps its role allows. |
| `recipes.save` | `name` `count` | none | projectOpen | yes | Save the last N successful actions (from the action log) as a replayable recipe. Refuses steps whose params carry a masked `<secret>` or were shortened by the log (strings over 200 chars) — replaying either would corrupt data. |
| `recipes.delete` | `id` | none | always | yes | Delete a saved recipe. Built-ins cannot be deleted. |

## `replay.*` (the replay plugin)

The replay provider answers generation requests with the pictures and clips a past ad recorded (the kit folder of the setting `sourcePath`), with simulated costs: nothing is generated or charged.

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `replay.status` *(plugin: replay)* | — | none | always | yes | The recorded kit folder and how many items, pictures and clips it recorded (a missing file, a 4K copy, a cleaned picture and an upload are not counted). Read again from disk on every call; with no folder set it answers zeros and a note. |
| `replay.newDemoPlan` *(plugin: replay)* | — | none | projectOpen | yes | Start a plan the replay provider makes, through `plan.create`: titled `Replay · <kit title>`, the `broll-voiceover` playbook, provider `replay`, the kit's own script — its structured script (`project.json` sections with `plan/plan.json`'s words per section) when it has one, else `brief/script.txt`. It waits at the script gate like any plan. Returns `{ planId }`. |
| `replay.proposePlan` *(plugin: replay)* | `planId` | none | projectOpen | yes | Propose the kit's b-roll slots (`plan/broll/plan_slots.json`) for a plan through `plan.propose`: section, words, idea, start, seconds, frame and video prompts, and the plan's reference each `ref` names. Checked like any proposal; answers `{ ok, faults, stored }`, plus the `slots` as built when they were not stored (fix what the faults name, then `plan.propose`). |

## `worker.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `worker.kill` | `workerId` | none | always | yes | Terminate an OS worker process (the Processes Workers section's Kill). The supervisor restarts it fresh — the crash strike counter resets, a kill is a restart button. Desktop only. |

## `system.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `system.snapshot` | — | none | always | yes | The one JSON to orient on: project, the open canvas graph (or null), active runs with status/progress/cancellable, engine mode, test mode, queue slots, ingest depth, the busy counter and the schema version. |
| `system.status` | — | none | always | yes | A quick health snapshot: engine mode, test mode, busy counter, the visible tab, whether a project/canvas is open, and the command count. |

## `debug.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `debug.toggleHud` | `open?` | none | always | yes | Show or hide the debug overlay in the top-left corner (F8): fps with a frame-time graph, average and worst frame time, slow frames, busy (main-thread lateness), long tasks, the DEV / PROD build badge, store updates and hub events per second, autosaves, JS heap, DOM and media element counts, the declared counters per second, zoom, node / edge counts, pending ingest, waveforms made / read from their stored records, whether a drag is in flight, and the slowest named things of the last ten seconds. |
| `debug.perf` | — | none | always | yes | The last second of the debug sampler as numbers (fps, avgMs, maxMs, slow frames, busyMs, long tasks, store updates, hub events, saves, heap MB, DOM and media element counts, every declared counter per second) plus the slowest named things of the last ten seconds, the running totals of the declared counters since the page loaded and the build (dev / prod). Per-second values are zeros until the HUD has been on for a second; the totals always count. |

## `commands.*`

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `commands.list` | — | none | always | yes | Every agent-visible command with its JSON-Schema parameters and result — the same descriptors the palette and the MCP gateway serve. |

_163 commands. Every params field carries a `.describe()` string; `commands.list` returns the full JSON Schema (params in input mode: a field with a default is optional for the caller)._
