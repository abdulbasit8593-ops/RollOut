# 8. Every way a card gets onto the canvas

## Purpose

A *card* (in code: a *node* — one object `{ id, type, position, data, width, height }` in the open canvas's `nodes` array) can appear on the canvas through about thirty different gestures. A file dropped from Explorer, a dock button, Run on a generator, Ctrl+V, a double-click in the Library, a right-click row that spawns a generator, a video wired into a transcriber, a screenshot, a JSON file dropped on the canvas, Ctrl+Z — every one of them ends with a new card on screen.

What we want from all of them is the same six things. The card must appear **at once**, even when its bytes still have to be read (the user never waits on a decoder). It must appear **at its final size with its arrows drawn on the first frame**, whether or not it is in view (nothing is measured later). One gesture must be **one undo step**, however many cards it makes. Every door must be reachable by an **agent as a command**, not only by a mouse. Each card must carry only **references** to its media (a *handle* — where the bytes live — never the bytes), so copying, pasting and saving stay cheap. And a card's **live state** (queued, working, how far along) must never be written into the card: it lives in the *run* that works on it, and only the run's *outcome* is written, once, by one function.

We achieve this with one funnel and one factory. Every door is a command on the command bus; its body builds the cards with ONE factory, `createNode(type, pos, data)` ([createNode.ts](../../src/canvas/createNode.ts)), which puts the manifest's defaults under the data and computes the card's box and port positions from its manifest (*declared geometry*) — no creator ever writes a size. The body hands the cards to the one store, `canvasStore`, which takes the undo snapshot and replaces the `nodes` array; the store's one `setState` bumps `rev` (a counter meaning "something worth saving changed"). From there the *common tail* is identical for every door: the graph index updates, React Flow draws the card and its arrows on the next frame, the save scheduler arms, and the event hub tells the Studio, the Terminal and the agent bridge what changed. A card that needs its bytes read is born with `needsProbe: true` and read by a bounded background queue as an `ingest.probe` *run*; a generator's result cards are born empty and named by ONE batch run. When a run ends, the one terminal writer (`settleNodeRuns`) writes its outcome and the facts it learned in one store write — on the canvas the run started on, even if the user has switched away.

This chapter is a cross-cutting trace: the master table lists every door with its command, its data, its box, its placement and its undo behaviour; the traces follow the most important ones step by step; the rest explains the common tail and the decisions behind it.

## Words you need

| Term | Meaning |
| --- | --- |
| node / card | One item on the canvas: `{ id, type, position, data, width, height }`, the shape React Flow draws. "Card" is the user's word, "node" the code's. |
| edge | A line between two cards: `{ id, source, target, sourceHandle, targetHandle, type: "flow", data: { kind, slot?, deletable } }`. |
| handle (React Flow) | A small dot on a card where an edge starts or ends; each has an id such as `out`, `in`, `ref`, `frameFirst`, `frameLast`. |
| manifest | The JSON description of a node type (ports, `defaults`, and the `ui` contract: `size`, `header`, `status`, `media`, `ports`, `dock`), kept in the kernel's node-type registry. |
| `createNode` | The one factory: `createNode(type, pos, data?, { id?, selected? })` makes a card from its manifest — defaults under the data, the declared box and handles. |
| declared geometry | A card's `width`, `height`, `measured` and `handles` computed from its manifest (`ui.size` + its ports) by `createNode.ts`, never measured from the DOM. |
| size rule | A manifest's `ui.size`: `fixed` (one box), `buckets` (a box by the media's ratio), `switch` (a rule per value of a data field), `width` (fixed width, height from the picture's ratio), `auto` (the text label: height — and width, when `minW` / `maxW` are declared — from its content, clamped). |
| `sizeDeps` | The data fields a type's size rule reads (`kind`, `width`, `height`, `aspect`); a write that touches one re-derives the box. |
| MediaHandle | The kernel's record of where a card's bytes live: `{ src: "blob", key }`, `{ src: "file", path }` or `{ src: "ephemeral", url }`. Never the bytes. |
| `canvasStore` | The one zustand store holding the open canvas: `nodes`, `edges`, `viewport`, the undo stacks `past` / `future`, and `rev`. |
| `rev` | A counter in `canvasStore` that goes up once per write whose CONTENT changed (never for a selection, a drag frame or a view move); the save scheduler watches it. |
| snapshot | A deep copy of `{ nodes, edges }` pushed onto `past` *before* a change, so Ctrl+Z can restore it. One user action = one snapshot. |
| `mutate` | The store's generic write: `mutate(fn)` snapshots first; `mutate(fn, { snapshot: false })` does not. Either way it re-derives the box of every added or changed card of a declared type. |
| graph index | `canvasIndex` (src/state/canvasIndex.ts): the derived facts of the open canvas, bound as the store's first subscriber; the one announcer of `studio.poolChanged`. |
| run | A record in the kernel's run registry for one piece of work on one or more cards (`nodeIds`): it starts *queued*, moves to *running* when the work really begins, and ends done / failed / cancelled. A card's live status is its run's. |
| settle | Writing how a run ended into its cards: `settleNodeRun` / `settleNodeRuns` ([nodeOutcome.ts](../../src/kernel/runs/nodeOutcome.ts)) — the ONE terminal writer of `data.lastRun`. |
| `lastRun` | `{ status, at, runId?, kind?, error?, code?, note?, resultNodeId? }` — how a card's last run ended; written only by the settle. |
| `needsProbe` / `unreadable` | Media FACTS on a card: its file has not been read yet / its file could not be read. Never a status word. |
| background patch | A store write that is data arriving, not the user acting: no snapshot, merged per frame by the patch queue (`queueNodePatch`). |
| canvas lane | `onCanvasLane` ([canvasLane.ts](../../src/state/canvasLane.ts)): one promise chain every load / save of a stored canvas runs inside, so an open, a save and a settle into a closed canvas never interleave. |
| probe | Open a media file off-screen just to read its size and duration and grab one frame. |
| poster | The thumbnail picture of a video or image, stored in the blob store under a *poster key* (`posterKey`), written through `storePicture`. |
| blob store | The IndexedDB record store where posters and generated bytes live, addressed by a key (`blobKey`, `posterKey`). |
| ephemeral / session file | A file dropped in browser mode: its `path` is a `blob:` URL that dies with the session. The card shows a "session" tag. |
| probe cache | A store of `{ meta, posterKey }` by file identity (`path + size + mtime`), so a file dropped twice is decoded once. |
| ingest queue | `IngestQueue(2)`: at most two probes decode at the same time; the rest wait. |
| flow position | A card's `position` in canvas units. A mouse point is in screen pixels; `getRf().screenToFlowPosition(p)` converts, taking pan and zoom into account. |
| `getRf()` | The module-level handle to the React Flow instance ([rfInstance.ts](../../src/canvas/rfInstance.ts)) that non-component code uses for coordinates and camera moves. |
| generator | A `flow.imageGen` or `flow.videoGen` card: the prompt box with the Run button. |
| result card | A `genImage` or `genVideo` card: one output of a Run. It carries `genId` (its generator) and `batchId` (its Run click). |
| batch | All the result cards of one Run click; one provider job and one run whatever the quantity. |
| reference / ingredient | An image or video wired *into* a generator on its `ref` handle. |
| frame slot | The `frameFirst` / `frameLast` handle of a video generator in frames mode; holds exactly one image. |
| `frameClone` | A per-generator duplicate of a frame image, so one popular frame never fans a dozen edges across the canvas. |
| provider ref | `data.provider { id, mediaId, projectId?, tileId? }`: the generation provider's own identity of a card's media. |
| command / `dispatch` | Every user-initiated mutation is a named command with a zod schema on the one command bus. UI code dispatches; agents dispatch the same names. |
| event hub | The in-app publish/subscribe bus (`canvas.changed`, `node.statusChanged`, `canvas.edgeCreated`, …). Events carry ids and handles, never bytes. |
| microtask | A callback the browser runs as soon as the current function ends, before repaint. |
| animation frame | `requestAnimationFrame`: a callback run just before the next repaint ("one frame later"). |
| `CanvasDoc` | The saved shape of one canvas: `{ schemaVersion, id, name, projectId?, viewport, nodes, edges, updatedAt, derivedFrom? }`. |
| `SCHEMA_VERSION` | The number stamped on every saved `CanvasDoc` (15); `migrateDoc` brings an older document to the current shape on load. |
| canvas drawn from a plan | A canvas the plan builder writes whole (`upsertDerivedCanvas`); its document carries `derivedFrom { planId, section?, builtAt }`. Every door that adds or removes a card or an arrow is refused there; every other canvas is a *free canvas*. |
| structural command | A command that adds or removes cards or arrows on the open canvas; it declares `structural: true`, and the bus refuses it on a canvas drawn from a plan (`DERIVED_CANVAS`). |
| `DroppedFile` | `{ path, name, ephemeral, size?, lastModified? }`: a file as the platform layer reports it, from the OS, the picker or a browser drop. |
| copy scope | What Ctrl+C takes along: `nodes` (the selection), `upstream` (plus its inputs), `upstream+results` (plus the cards it made). |
| sequence card | A `seq.sequence` card: a multi-track timeline living on the canvas, `data.sequenceId` naming a Studio document. |
| Audio card | A `py.audio` card standing for a video's sound; it mirrors its video's media fields and feeds a transcriber. |
| Captions card | A `py.transcript` card: the words a Transcribe run produced, with their start and end, the subtitle cues and the `.srt` file's path; not a video — the source stays its own card. |
| text label | The `text` card: free handwritten text with no frame, no header and no ports. |

## How it works

### The shape of every door

```text
  THE DOORS (gestures)                 THE COMMAND              THE BODY                 THE ONE FACTORY + DESK             THE COMMON TAIL
  ───────────────────────              ───────────              ────────                 ──────────────────────             ───────────────
  Explorer / browser drop ─────────▶ canvas.ingestFiles ───▶ ingestFiles ──────────┐
  Import button ───────────────────▶ canvas.importViaPicker  importViaPicker ───────┤   createNode(type, pos, data)
  dock click / ghost drag ─────────▶ canvas.addGenerator     addGenNode ────────────┤     defaults + declared box
                                     py.addNode              (plugin body)          │     + declared handles
  T tool / 2-click / Text button ──▶ canvas.addTextNote      addTextNode ───────────┤            │
  Run ─────────────────────────────▶ gen.run                 generateImages/Videos ─┤            ▼
  Refs port / frame slot ──────────▶ gen.addReferenceUploads addRefUploads ─────────┤   canvasStore                       ├─▶ graph index updates (bound first)
                                     gen.setFrameUpload      setFrameUpload ────────┤     snapshot()                      ├─▶ React Flow draws the card + its
  Ctrl+V ──────────────────────────▶ canvas.pasteGraph       pasteGraph ────────────┼──▶  addAssetPlaceholders ── set ───┤     arrows on the next frame
  Ctrl+D ──────────────────────────▶ canvas.duplicateSelection duplicateSelected ───┤     addGenNode / addTextNode        │     (culled or not: nothing measured)
  Prompts double-click ────────────▶ prompts.sendImageToCanvas sendPromptImageToCanvas┤   mutate(fn) ─ rederiveChanged    ├─▶ rev bumped → save scheduler
  Library double-click / menu ─────▶ library.addItemToCanvas addItemToCanvas ───────┤     duplicateSelected ─ normalize   ├─▶ canvas.changed (throttled),
  frame / ingredient rows ─────────▶ gen.assignFrame(FromSpec) frameAssign ─────────┤     loadDoc ─ normalizeNodes        │     studio.poolChanged (the index)
  "→ Video gen …" rows ────────────▶ gen.spawn*Generators    spawnGens ─────────────┤     undo / redo ─ normalize         └─▶ runs → settleNodeRuns (later)
  Shift+S ─────────────────────────▶ media.screenshot        screenshotNode ────────┤
  Download from the provider ──────▶ flow.downloadMedia      placeAssetBeside ──────┤
  video wired into a transcriber ──▶ py.insertAudioNode      (plugin body) ─────────┤
  a Transcribe run ────────────────▶ gen.run → executor      placeTranscriptOn ─────┤
  Edit in sequence ▸ / strip + ────▶ seq.create / seq.new    makeSequenceNode ──────┤
  Build canvases ──────────────────▶ docs.buildCanvases      canvasBuilder ─────────┤  (or a stored document, in the canvas lane)
  a .json dropped on the canvas ───▶ workspace.importCanvasJson importCanvasDoc ────┤  → openCanvas → loadDoc
  open / switch a canvas ──────────▶ workspace.switchCanvas  openCanvas ────────────┘
  Ctrl+Z / Ctrl+Shift+Z ───────────▶ history.undo / redo → canvas.undo / redo
```

Read it left to right. A gesture dispatches a command. The command's handler (one short function in `src/commands/defs/*.ts` or a plugin's `commands.ts`) resolves ids, refuses unknown ones with a `KernelError`, and calls the body. The body builds its cards through `createNode` and writes them through `canvasStore`. Everything to the right of the store is the same for all doors, so it is described once, in "The common tail".

Three doors write a *closed* canvas instead of the store: `docs.buildCanvases` for a canvas that is not open, the plan builder (`plan.buildCanvas`, row 31) for a canvas drawn from a plan that is not open, and the "safe" mode of `workspace.deleteCanvas`. Both edit that canvas's saved `CanvasDoc` inside the canvas lane; the cards appear when that canvas is opened, through `loadDoc`. A run's settle (and the Transcribe card's word card) can also land in a closed canvas's stored document — the canvas the run started on.

### A canvas drawn from a plan refuses every door

A canvas can be *drawn from a plan*: the plan builder writes the whole canvas through `upsertDerivedCanvas` ([chapter 05](05-state-controller-and-storage.md)) and its document carries `derivedFrom { planId, section?, builtAt }`. There the plan is the record — a person changes the plan (`plan.patch`, the Storyboard) and the app redraws the canvas — so no door may add or remove a card or an arrow by hand (FR-CMP-02: an agent never connects ports by hand).

```text
  any door ──▶ bus: lookup → availableWhen → spec.structural && isDerivedCanvasOpen()?
                                                   │ yes → { ok: false, error: DERIVED_CANVAS }   (no parse, no body, no snapshot)
                                                   │ no  → parse → handler → the store
                                                                              │
             canvasStore's one setState (the backstop): derived canvas + node-id set or edge-id set changes
             + not inside withDerivedWrite → throws DERIVED_CANVAS and writes nothing
```

Every door in the table below that makes or removes a card or an arrow is a **structural command** (`structural: true`, 33 of them: the canvas, generation and screenshot doors, and the plugins' Library, model-card, sequence, Prompts and provider-download doors — the list is in [commands.md](../handbook/commands.md)). The refusal reads "This canvas is drawn from the plan. Change the plan." (`DERIVED_CANVAS_MESSAGE`), with the detail "Change the plan (plan.patch or the Storyboard); the app redraws this canvas." A button shows it as a toast (`run()`), the Terminal as a warning (a soft code). What stays free on such a canvas: moving and nudging cards, selecting, the view, renaming, every data edit (a prompt, a grade, a trim), undo / redo of those, and the canvas-level doors that make a NEW canvas — a duplicate and an import arrive as free canvases (they never carry `derivedFrom`). A safe delete never puts its cards on a plan's canvas: they go to the nearest free canvas, and with none it is refused. `docs.buildCanvases` never picks a plan's canvas as its target, even by name. The ONE door that puts cards and arrows on such a canvas is the plan builder (row 31): `plan.buildCanvas` / `plan.showTake` draw a whole section of the plan (`src/plugins/production/canvas/build.ts`, pure) and hand the document to `upsertDerivedCanvas`, which writes the store inside `withDerivedWrite` when the canvas is open. In the canvas tab strip (`TabsBar`) a plan's canvas wears a small film-strip glyph (the Storyboard's icon, in the tab's own colour) before its name, and its tooltip says "Drawn from a plan: change the plan to add or remove cards".

### Where a card's box comes from

No creator writes a size. [createNode.ts](../../src/canvas/createNode.ts) is the ONE writer of `width`, `height`, `measured` and `handles` for every type whose manifest declares `ui.size` (a grep in [nodeStandard.sizes.test.ts](../../tests/nodeStandard.sizes.test.ts) refuses any other file; [nodeStandard.sizes.media.test.ts](../../tests/nodeStandard.sizes.media.test.ts) refuses a `box: { width: <digit>` literal in a settle). The pure maths live in the kernel ([nodeGeometry.ts](../../src/kernel/registry/nodeGeometry.ts): `sizeFor`, `portLayout`); `createNode.ts` turns them into React Flow's shape:

```text
 manifest.ui.size + node.data ──► sizeFor()    ──► { w, h }
 manifest ports + data + box  ──► portLayout() ──► [{ id, side, x, y }]
                                        │
   createNode(type, pos, data)        a new card: defaultsFor(type) under data, then withGeometry
   withGeometry(node, content?)       re-derive after a change — the SAME object back when nothing moved
   normalizeNodes(nodes)              withGeometry over a canvas — the SAME array back when nothing moved
                                        │
   node.width / height = the box        (saved: a cache, re-derived on every load)
   node.measured       = the same box   (in memory only — React Flow then measures nothing)
   node.handles        = handlesFor(portLayout(...))   (in memory only; shell types only)
```

| Type | Size rule | Box |
| --- | --- | --- |
| `asset` (video / image) | `switch` on `kind` → `buckets` by the media's width / height | 272 × 189 (ratio ≥ 1), 172 × 330 (portrait), 170 × 236 while the pixel size is unknown (a card still being read) |
| `asset` (sound) | `switch` case `audio` → `fixed` | 300 × 150 |
| `genImage`, `genVideo` | `buckets` by the REQUESTED `aspect` (never the bytes' size) | 16:9 276 × 155, 4:3 248 × 186, 1:1 220 × 220, 3:4 186 × 248, 9:16 (and no aspect) 176 × 313 |
| `flow.imageGen`, `flow.videoGen` | `fixed` (the settings bar at the box's bottom edge) | 480 × 212 |
| `text` | `auto` with `minW` / `maxW` (the one measured type: its live body reports its content height AND width) | 60 wide at birth, then the text's own size: 40 … 720 wide, 33 … 2000 high |
| `py.audio` | `fixed` | 300 × 150 |
| `py.transcribe` | `fixed` | 320 × 156 |
| `py.transcript` | `fixed` (`CAPTIONS_BOX`) | 320 × 200 |
| `seq.sequence` | `fixed` | 280 × 360 |

The store derives the box on every path, so no door can bypass the factory:

- **Birth** — `createNode` (every creator below).
- **A free-form write** — `mutate` runs `rederiveChanged(before, after)`: an added card, a retyped card, a card whose box someone else wrote, or a card whose `sizeDeps` field changed is re-derived; every unchanged card costs one identity check. Paste, generation, plugin commands and the Documents build go through it.
- **A data patch** — `updateNodeData` and the patch queue's `applyNodePatches` re-derive only when the patch names a `sizeDeps` key (the probe's pixel size, an aspect, a kind), so the frequent patches cost nothing extra.
- **A load, a duplicate, an undo / redo** — `normalizeNodes`.
- **A node type registered or removed while a canvas is open** — `armGeometryRenormalize` re-derives the open canvas with one no-snapshot write; a card whose type stops declaring its size drops its in-memory `handles` and `measured`, so React Flow measures it again.

A type without `ui.size` (an installed apiVersion-1 plugin, drawn in the legacy frame) keeps its stored size; a card whose type is not registered at all (I20) is returned byte for byte. Re-deriving never touches `node.data`: not copied, not added to.

### The master table

"Undo" says how many Ctrl+Z steps remove what the door made. "Then" is the door-specific part of what happens next; the common tail always runs too. Every box comes from the manifest (the table above) — the column below names it only where it matters.

| # | Door (what the user does) | Command | Body | Card(s) made and their data | Where it lands | Undo | Then |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Drop files from Explorer onto the window | `canvas.ingestFiles { files, origin? }` (flowHandlers' `onOsFileDrop` dispatches it) | `ingestFiles` → `addAssetPlaceholders` → `enqueueProbe` | `asset` per file: `{ path, name, kind (from the file name), needsProbe: true, ephemeral, origin: "uploaded", dup? }` — no status word; the pending box 170 × 236 | a grid centred on the drop point: `gridPositions` (8 columns, 296 × 344 cells) | one step for the whole drop | `ingest.dropped`; each card is an `ingest.probe` run (Queued → Reading); the probe cache is checked first; the settle writes `width`, `height`, `durationSec`, `posterKey`, `avgColor`, deletes `needsProbe`, and the box follows the pixel size — or `unreadable` + a failed `lastRun` |
| 2 | Drop files in browser mode | same | same | same, plus `ephemeral: true` (a "session" tag); `path` is a `blob:` URL | same | same | never cached (the URL is new every session); the poster key is `poster:<nodeId>`; after a reload, an unread session card settles failed: "This session's file is gone — drop it again." |
| 3 | Dock **Import** | `canvas.importViaPicker { originClient? }` (UI-only) | `importViaPicker` → `pickMediaFiles` → `ingestFiles` | as row 1 | grid centred on the screen centre | one step | as row 1 |
| 4 | Dock **Image Gen** / **Video Gen** — click, or drag the ghost and release over the canvas | `canvas.addGenerator { kind, pos? }` (the manifest's `ui.dock` names it; `startDockDrag` adds `pos`) | `addGenNode` → `createNode(kind, …)` | `flow.imageGen` / `flow.videoGen` with the manifest's `defaults` (every setting from birth); 440 × 212 | `cascadeFrom(pos ?? the screen centre)`: nudged 32 px down-right while another card's corner is within 24 px | one step | — |
| 5 | Dock **Transcribe** (click or drag) | `py.addNode { type, pos? }` | the plugin's body → `createNode(type, …, { selected: true })` | `py.transcribe` (300 × 220) or `py.audio` (300 × 150) with the manifest's defaults, selected | `pos`, else the screen centre (as the generators) | one step | — |
| 6 | The **T** tool's click, a **double-click on the empty pane**, the dock's **Text** button, or right-click empty canvas → *Add text* | `canvas.addTextNote { pos? }` | `addTextNode` → `createNode("text", …, { selected: true })`; the command then sets `useApp.focusPromptId` | `text { text: "" }`, selected, everything else deselected; 60 × 33 until its content is measured | `cascadeFrom(pos)`; the T tool returns to Select after the click | one step | the label opens for typing at once; typing commits `canvas.setNodeParams { patch: { text } }` once per pause or on blur — one undo step per pause; the box follows the text both ways with a no-snapshot write (`commitAutoSize`); an EMPTY label deletes itself (`canvas.deleteNodes`) when the edit ends |
| 7 | **Run** on a generator | `gen.run { genId }` | `generateImages` / `generateVideos` → `batchPositions` → `createNode` per card → `insertBatch` → `runBatchIntoCards` | N × `genImage` / `genVideo` `{ genId, batchId, seq, prompt, model + aspect (image) or videoModel + durationSec + aspect + mode (video), name, picked: false }` — born status-free (no `status`, `runId` or `lastRun`) — + N `result` edges (not deletable); box by the requested aspect | a column right of the generator: `batchColumnX(right, batchIndex, w)` = `right + 120 + batchIndex·(w + 96)`; y from `columnLayout` centred on the generator | one step for all N cards | ONE provider job and ONE run naming every card (`nodeIds`, the canvas captured at the click, lane `gen`, verb Generating); nothing writes the store until the end; ONE `settleNodeRuns` writes media + provider ref + `runId` + `lastRun` on every card |
| 8 | *Re-run with same settings* on a result card | `gen.rerun { nodeId }` | reuses the original generator when its settings still match, else `addGenNode` + `updateNodeData` | a fresh generator seeded from the CARD's recorded settings, `batch: 1`, no reference edges | 60 px under the card | two steps by design (cards, then the generator) | dispatches `gen.run` |
| 9 | Click the **ref** input of a generator | `gen.addReferenceUploads { genId }` (UI-only) | `addRefUploads` → `addAssetPlaceholders(files, …, positions)` + `refEdge` | `asset` cards born `needsProbe` + `ref` edges to the `ref` handle | a column hugging the generator's left: `columnLayout(sizes, centerY, { rightEdgeX: left − 96 })`; existing references move to the top of it first | one step (the placeholders' snapshot) | files of the wrong kind are skipped with a toast; probe as row 1 |
| 10 | Click frame slot **1** / **2** (frames mode) | `gen.setFrameUpload { genId, slot }` (UI-only) | `setFrameUpload` | one `asset` born `needsProbe` + `refEdge(node, gen, slot)` to `frameFirst` / `frameLast` | one of two fixed slots left of the generator | one step | the slot's previous edge leaves (`capacityConflicts`); probe |
| 11 | *(command only — no button)* new generator from a media card | `gen.newGeneratorFrom { sourceId, kind }` | `newGenFromImage` / `newVideoFromMedia` → `placeGenAfter` → `addGenNode` | a generator + one `ref` edge: an image feeds an image generator, or a video generator's FIRST frame; a video becomes an ingredient on a video-ref-capable model in ingredients mode | `media.x + width + 96`, vertically centred on the media card; the camera glides there (`setCenter`, ≥ 0.9 zoom) and the prompt box takes focus | one step | — |
| 12 | **Ctrl+C** then **Ctrl+V** | `canvas.copySelection { scope }` then `canvas.pasteGraph { which, at? }` (`pasteAt` is the keyboard's chooser) | `copySelection` / `pasteGraph` | clones of any types with fresh ids and the edges between them; `genId` remapped when its generator came along, dropped otherwise; `batchId` dropped (it names a Run click, not a card); every other field, `runId` and `lastRun` included, kept; media keys shared, bytes never copied; the box re-derived by `mutate` | the group's top-left moves to the mouse (`lastMouse`); an agent's default is the screen centre | one step | when the whole connected workflow is bigger than the copied reading, a two-row menu asks which to paste |
| 13 | **Ctrl+D** | `canvas.duplicateSelection { nodeIds? }` | `duplicateSelected` | `structuredClone` of each selected card with a fresh id, `genId` / `batchId` kept verbatim, edges inside the selection remapped; `normalizeNodes` on the clones | original + 28 px down-right (`DUPLICATE_OFFSET`) | one step | — |
| 14 | Prompts tab: double-click an example image | `prompts.sendImageToCanvas { promptId, imageId, versionId? }` | `sendPromptImageToCanvas` → `createNode("asset", …)` | `asset { kind: "image", blobKey, posterKey (= the same key), name: the prompt's title, path: "", width, height, origin: "uploaded" }`, selected | screen centre − (88, 155) | one step | `view.set { view: "canvas" }`; no probe (the bytes are already in the blob store) |
| 15 | Library panel: double-click an item, or *Add to canvas* | `library.addItemToCanvas { itemId }` | `addItemToCanvas` (`specOfItem` finds the absolute path through the roots) → `createNode("asset", …)` | `asset { kind: video / image / audio, libraryItemId, name, path, blobKey, posterKey, width, height, durationSec }`, selected | `cascadeFrom(screen centre)` | one step | no probe; the card remembers its Library twin |
| 16 | Library panel: *Set as START / END frame*, *Add as ingredient* (selected gens) | `library.assignItemFrame { itemId, slot }` → `gen.assignFrameFromSpec { spec, slot }` | `assignFrameFromSpec` → `createNode("asset", …)` | one `asset` clone PER SELECTED video generator, `{ kind: "image", frameClone: true, … }` + a slot or `ref` edge | `gen.x − 216`, `gen.y − 4` (first) / `+ 156` (last) / `+ 316` (ingredient) | one step for all gens | a frame slot's previous occupant leaves, and when it was itself a `frameClone`, that clone goes too |
| 17 | Canvas right-click (video gens selected) → *Set start / end frame* with an image card | `gen.assignFrame { sourceId, slot }` | `assignFrame` → `createNode(source.type, …)` | a clone of the on-canvas image per selected gen (`frameClone: true`, the source's `genId` dropped) | same formula as row 16 | one step | same eviction |
| 18 | Right-click image cards → *→ Video gen · START / END frame*, *… ingredient*, *Each of N …*, *All → ONE …* | `gen.spawnFrameGenerators { imageIds, slot }` / `gen.spawnIngredientGenerators { imageIds, kind, mode }` | `spawnFrameGens` / `spawnIngredientGens` → `createNode` | one video generator per image with a slot edge; or a generator per image / one for all with `ref` edges, born in ingredients mode | `image.x + width + 70`, same y; for a group: the group's right edge + 70, the group's top | one step | a toast |
| 19 | **Shift+S** / the Inspector's camera button on a video | `media.screenshot { nodeId }` | `screenshotNode` → `placeAssetBeside(…, { select: false })` | `asset { kind: "image", blobKey: "shot:<id>", name: "<clip> · frame m:ss", width, height, avgColor }`, NOT selected (the Inspector stays on the clip) | right of the clip in the same band, past anything already there | one step | NOT_READY without a mounted preview — the frame is the one the user is looking at |
| 20 | Library preview: *Take screenshot* | `library.screenshotToCanvas { itemId, sourceItemId, name, width, height }` (UI-only) | `placeScreenshotNode` → `createNode("asset", …)` | `asset { kind: "image", blobKey: "libmedia:<itemId>", libraryItemId, width, height }` | right of the card whose `libraryItemId` is the source clip (same band rule); `null` when it is not on this canvas | one step | — |
| 21 | Right-click a provider card → *Download from Google Flow…* → a quality | `flow.pickDownload` (UI-only) → `flow.downloadMedia { nodeId, quality, allowPaid }` | the provider's body → `placeAssetBeside` | `asset { kind, blobKey: "flowdl:<nodeId>:<quality>:<stamp>", posterKey?, width, height, durationSec, avgColor, provider }` | right of its source, same band | one step | a `flow.download` run; the bytes are probed for a poster before placement; the original card's bytes never change |
| 22 | Wire a video card into a Transcribe card | `canvas.edgeCreated` (hub) → `py.insertAudioNode { edgeId }` | the plugin's body → `createNode("py.audio", …)` | `py.audio { …mirrorMedia(video), name: "<video> · audio", sourceNodeId, kind: "audio", durationSec }` — no status word — + two `ref` edges replacing the drawn one | midway between the video's right edge and the transcriber | one step (the connection's own snapshot is a second) | the Audio card is what the model reads |
| 23 | Right-click videos → *Extract audio* / *Extract audio & transcribe* | `py.extractAudio { nodeIds }` / `py.transcribeVideos { nodeIds, run? }` | `chainFromVideos` → `createNode` | an Audio card per video (+ a Transcribe card after it) with `ref` edges | Audio at `video.x + width + 60`; Transcribe 60 px past the Audio card | one step for the whole batch | the transcription may start at once |
| 24 | A Transcribe run finishes | `gen.run { genId }` (the plugin's executor through the host) or `py.transcribe { nodeId }` (the same path, `runExecutor` with `rethrow`) | `transcribeExecutor` → `placeTranscriptOn` → `createNode("py.transcript", …)` | the Captions card `py.transcript { name: "<video> · captions", sourceNodeId, transcriberId, language, model, device, durationSec, vocalsSeparated, words[], segments[], srtPath?, transcribedAt }` — no mirrored media (the video stays its own card) — + a `result` edge; 300 × 200 | right of the transcriber (`+ width + 60`), on the canvas the run STARTED on (a closed canvas's stored document included) | one step | the run also writes the `.srt` file beside a disk video, else under the app's data folder; the host settles the transcriber: `lastRun` done with the note "N words · lang" and `resultNodeId`; the executor itself writes nothing into the transcriber |
| 25 | Right-click videos → *Edit in sequence ▸ New sequence*; the strip's **+** | `seq.create { nodeIds, name? }` / `seq.new { pos?, name?, pick }` | `makeSequenceNode` (the Studio document is built first, then the card) → `createNode("seq.sequence", …)` | `seq.sequence { name, sequenceId }` — no status word —, 280 × 360, selected | beside the first video (`+ width + 60`, `cascadeFrom`); `seq.new` at the view's centre | one step on the canvas (the timeline has its own history) | the card becomes the current sequence; the strip opens; `seq.new` opens the *Add videos* popup |
| 26 | Documents tab → *Build canvases* | `docs.buildCanvases { docId }` | `buildDocCanvasesReport` → `upsertCanvas` → `reconcileUgc` / `reconcileBroll` → `createNode` | a `flow.videoGen` per line `{ prompt, videoModel, mode: "frames", durationSec, batch: 1, lineId, label, lineText }`; per b-roll mark a `flow.imageGen { prompt, model, aspect: "9:16", batch: 1, markId }` or a media `asset { …, markId }` | one column at x = 90, y = 90 + i·360 (lines) or i·380 (marks), nudged by `freeSpot` | one step when the target is the open canvas; none for a closed canvas (edited in its stored document, in the canvas lane) | rebuild updates in place by `lineId` / `markId`; `refreshTabs` shows new canvases |
| 27 | Drop a `.json` file on the canvas | `workspace.importCanvasJson { json }` (the drop handler reads the file's text) | `parseCanvasJson` → `importCanvasDoc` | every card of the file, under a NEW canvas id | the saved positions; the new canvas sits right after the open one | none (a new canvas) | `migrateDoc`; the canvas opens at once and every box is re-derived by `loadDoc`; a generated clip plays only when its bytes are in this machine's blob store |
| 28 | Open / switch / create / duplicate a canvas | `workspace.switchCanvas`, `createCanvas`, `duplicateCanvas`, `jumpToCanvas`, `cycleCanvas` | `openCanvas` → `migrateDoc` → `loadDoc` | whatever was saved; boxes and handles derived in memory | the saved positions; the viewport is restored | clears the history (`past: [], future: [], rev: 0`) | a loading veil until two frames after `loadDoc`; `canvas.opened`; the poster-repair sweep; `sweepUnprobed` re-reads any card saved before its file was read |
| 29 | Delete a canvas in *safe* mode | `workspace.deleteCanvas { mode: "safe" }` | `deleteActiveCanvas("safe")` | the deleted canvas's cards and edges, appended to the STORED document of the nearest canvas that is not drawn from a plan (left first; in the canvas lane; `REJECTED` when there is none) | shifted right of that canvas's right-most card by 140 px (`dx = tRight + 140 − mLeft`) | none | the canvas that took the cards opens; the deleted canvas is never written again |
| 30 | **Ctrl+Z** / **Ctrl+Shift+Z** | `history.undo` / `history.redo` → `canvas.undo` / `canvas.redo` when the active surface's history is the canvas's | `undo` / `redo` | the previous snapshot's cards, each keeping its CURRENT `lastRun` (and the keys a settle wrote) | their snapshot positions | moves one entry between `past` and `future` | `rev` bumps, so the restored state is saved; `normalizeNodes` re-derives the boxes |
| 31 | Storyboard **G** on a take; an agent drawing a plan | `plan.showTake { takeId }` / `plan.buildCanvas { planId, section? }` | `createCanvasWriter().buildCanvases` → `buildSectionGraph` → `createNode` per card → `carryOver` → `upsertDerivedCanvas` | per slot of the section: an `asset` per reference `{ kind, name, path / blobKey, planId, slotId, refId, role, planAt, planName }`, the provider's image and video generators `{ prompt, model / videoModel, aspect, mode: "frames", batch: 1, planId, slotId, part, planAt }`, an `asset` per take that arrived `{ kind, name, path / blobKey, posterKey?, width?, height?, durationSec?, planId, slotId, takeId, part, planAt, planName }` — a file with no stored picture born `needsProbe`; `ref` edges (references → the image generator; the approved start frame, else the standing pick, or an avatar line's master / cast reference → `frameFirst`), not deletable; kept media never drawn | a row per slot (max(380, 220 × references) high, 80 apart): references at x 0, the image generator at 360, picture takes from 900 every 200, the video generator at 900 + 200 × max(pictures, 2) + 160, its takes 540 past it; a card the person moved keeps its place (`planAt`) | none: a written redraw of the open canvas clears its history; an identical drawing is not written | a new canvas, or the section's canvas replaced in place (the open one in ONE store write through `withDerivedWrite`); `plan.canvases[section]` records it; `plan.showTake` then switches to it and reveals the take's card; BUSY (nothing written) while a card on it has a live run |

### Life of a file drop (rows 1–3)

1. **The platform reports files.** On the desktop, `listenForOsFileDrops` in [platform.ts](../../src/platform/platform.ts) listens to the webview's drag-drop event, keeps only `type === "drop"`, divides the physical pixel position by `devicePixelRatio` (the desktop shell reports physical pixels) and makes one `DroppedFile { path, name, ephemeral: false }` per path. In the browser the same function listens to the window's HTML5 `drop` and makes `{ path: <blob: URL>, name, ephemeral: true, size, lastModified }`.
2. **The canvas sorts the drop.** `onOsFileDrop` ([flowHandlers.ts](../../src/canvas/flowHandlers.ts)) sends `.json` files to `workspace.importCanvasJson` (row 27) and everything else to `canvas.ingestFiles` with `origin = screenToFlowPosition(client)`.
3. **Non-media is refused.** `ingestFiles` runs `filterMedia` (it keeps a file whose name `kindFromName` recognises as a video or an image); a toast counts the ignored files; nothing left means stop. `ingest.dropped { count }` is emitted.
4. **The cards appear at once.** `addAssetPlaceholders(kept, origin)` takes ONE snapshot, computes `gridPositions(count, origin)`, marks a path already on the canvas with `dup: true`, and creates one card per file through `createNode("asset", spot, { path, name, kind: kindFromName(name), needsProbe: true, ephemeral, origin: "uploaded" })`. The manifest gives a card whose pixel size is unknown the pending box, 170 × 236. No status word is written: "not read yet" is the FACT `needsProbe`. The function returns `[{ nodeId, file }]` so the jobs can find their cards.
5. **The busy counter moves.** `workPending(+N, "ingest")` emits the synchronous `work.pendingChanged`; the shell bar shows the pending work.
6. **Each card becomes a run.** `enqueueProbe(created)` captures the open canvas's id NOW, then for each card creates a run `{ kind: "ingest.probe", nodeIds: [nodeId], canvasId, lane: "ingest", verb: "Reading" }` — it starts *queued*, so the card's pill says Queued — and pushes a job onto `IngestQueue(2)`. A card that already has a live run is refused with `BUSY` and skipped (that run will settle it).
7. **The job runs, two at a time.** When a queue slot opens the run moves to *running* (`runRegistry.started`; the pill says Reading). `identify(file)` returns `null` for a session file (never cached), the browser `File`'s own `size` / `lastModified`, or a `stat` of the disk path. A **probe-cache hit** whose shared poster still exists fills the card without opening a decoder, and asks `storePicture({ sourceKey })` for the card thumbnail only when the thumbnail index lacks it. Otherwise `probeAndPoster(toMediaSrc(path, ephemeral), kind)` decodes the file; the poster and the probe's own 480 px thumbnail go through `storePicture` under a content key `poster:h:<hash>` (shared by every card of that file) or `poster:<nodeId>` for a session file, and the cache remembers the result. Two cards of one file dropped together share ONE in-flight decode (the `probing` map).
8. **The settle.** The job hands its result to the frame's *settle batch* (`createSettleBatch`, [settleBatch.ts](../../src/state/settleBatch.ts)), which makes ONE `settleNodeRuns` call per canvas per frame. On success the card's patch is only the facts the probe knows — `width`, `height`, `durationSec` (not for an image), `posterKey`, `avgColor` — plus `needsProbe: undefined` (an `undefined` value DELETES a key) and the box `withGeometry` derives from the new pixel size (272 × 189 landscape, 172 × 330 portrait); `lastRun` becomes done. On failure: `needsProbe` deleted, `unreadable: true`, `lastRun` failed with the reason. The settle lands on the canvas captured in step 6 — the open store in one write, or that canvas's stored document if the user switched away — and then announces `node.statusChanged { recorded: true }`.
9. **The run ends.** Only after its settle does the job move the run to done or failed, so the card always has either its live run or its `lastRun` — it never flashes "no run, no outcome". `ingest.probed { nodeId, ok, ms, cached }` fires and `workPending(−1)` runs in `finally`.

Steps 1–6 are synchronous: the cards exist before the command returns. One Ctrl+Z removes every card of the drop; settles never add undo steps. Fifty cache hits settle in ONE store write.

**After a reload.** A card saved with `needsProbe` that no run is reading (the app closed mid-ingest) is read again by `sweepUnprobed`, right after `canvas.opened`: a disk file is re-probed (the probe cache answers without a decoder when the file is unchanged); a session file — its `blob:` URL died with the old session — or a card with no path settles failed with `SESSION_FILE_GONE` ("This session's file is gone — drop it again.") and `unreadable`. A card whose probe is still running (a switch back mid-ingest) is left to that run.

### Life of a Run click (row 7)

1. `gen.run` finds the generator; a plugin node type with an executor (a Transcribe card) runs through the plugin host instead (row 24).
2. `generateImages` / `generateVideos` reads the generator's settings with defaults from the catalog and captures the canvas the cards will live on (`runCanvasOf`; with no canvas open it logs a warning and stops). `resultBox(type, aspect)` asks the result manifest's size rule for the box of the REQUESTED aspect, and `batchPositions(gen, batch, box)` lays the column out: x is `batchColumnX(gen.right, batchesOf(gen).length, box.w)` — a second Run lands one column further right — and the y's come from `columnLayout` centred on the generator's middle.
3. It builds N cards through `createNode("genImage" | "genVideo", pos, data, { id: newId("genimg" | "genvid") })` sharing one `batchId = newId("batch")`, each `{ genId, batchId, prompt, …, name: resultName(gen, prompt, kind, i), picked: false }`. A video card also records `aspect` and `mode` so a re-run needs no guessing. No card carries a status, a `runId` or a `lastRun`.
4. `insertBatch` stamps each card with `seq` (stable creation order — piles reorder the array for paint order, so layout never trusts array position), makes one `resultEdge(genId, id)` per card (`out → in`, `kind: "result"`, not deletable), and writes both with ONE snapshotting `mutate` — the LAST canvas-store write until the run ends. `workPending(+N, "gen")`. A duplicate-request hint (`warnIfDuplicate` on the run key) is fire-and-forget; generation always proceeds.
5. `runBatchIntoCards` starts ONE provider job for the whole batch. Its run names every card: `target { nodeIds: every created card, canvasId: the captured canvas, lane: "gen", verb: "Generating", generatorId }`. Every card's pill reads Queued, then Generating when the provider's queue slot opens; the generator's header chip reads "2 running" (the plugin fact `gen.runs`, fed from `target.generatorId` — a generator is never in a run's `nodeIds`, so it stays re-runnable). Cancel on any card cancels the run, and therefore all N.
6. **Nothing writes the canvas store while it works.** Progress lives in the run registry; the cards' pills read it there.
7. **The settle, before the run ends.** The engine hands the outcome to the caller's `settle(end)` and waits for it BEFORE the run's terminal move. The settle stores each filled slot's bytes — an image's own bytes through `storePicture`; a clip's bytes written once, its poster proven (`proveVideoPoster`: the provider's thumbnail decoded, else the clip's first frame decoded locally) and stored through `storePicture`, and a background `peaks` need declared from the bytes in hand — then writes EVERY card in ONE `settleNodeRuns(runCanvasId, items)`: a filled slot is done with `blobKey`, `posterKey`, size, `avgColor`, the provider ref and `runId`; an unfilled slot is failed with `JOB_FAILED` and the provider's own reason for that slot; a whole-batch failure is failed with the error's code and message; a cancel is cancelled on every card. Every settled card carries the run's id (the menu's "Show run"). References the provider uploaded on the way are remembered on their cards through `patchNodeAnywhere`.
8. Only then does the run move to done / failed / cancelled — so a card never reads Interrupted between the run leaving and its outcome arriving. If the user switched canvases mid-run, the settle lands in the stored document of the canvas the Run was clicked on, and returning shows the pictures.

### Life of a paste (row 12)

1. **Ctrl+C** → `canvas.copySelection { scope }`. `scopeIds` (pure, [copyScopes.ts](../../src/canvas/copyScopes.ts)) computes the scoped reading: `nodes` is the selection; `upstream` adds every ancestor by a reverse walk over `ref`, `link` and `result` edges (a result card's producer is its generator); `upstream+results` adds the result cards reachable forward. `note` edges are never followed. `copySelection` also keeps the whole connected component (`workflowClosure`) as a second reading. Both are `structuredClone`d into a module variable — an in-app clipboard, never the OS clipboard.
2. **Ctrl+V** → the canvas surface's paste binding calls `pasteAt(lastMouse)`: it converts the mouse to a flow position; when the workflow reading is no bigger than the copied one it dispatches `canvas.pasteGraph { which: "selection", at }` at once, otherwise it opens a two-row menu at the mouse.
3. `pasteGraph` ([clipboard.ts](../../src/canvas/clipboard.ts)) maps every old id to `newId(type)`, moves the group so its top-left is at `at`, remaps `data.genId` to the new id when its generator was copied too and deletes it otherwise (a pasted result must not claim a generator that stayed behind), deletes `data.batchId` (no card is a batch), copies edges with new ids, and writes everything with one `snapshot()` + `mutate(…, { snapshot: false })` that also deselects the rest. `mutate` re-derives every pasted card's box; a text label keeps its stored measured box.

### Life of a screenshot and a re-download (rows 19–21)

Both end in `placeAssetBeside(sourceNodeId, spec)` ([placeBeside.ts](../../src/canvas/placeBeside.ts)), the one "beside the source" placement. It creates the card through `createNode("asset", …, { selected })` — so its box is the media manifest's, from the pixel size the spec carries — then starts at `source.x + width + 28` and scans every card whose vertical span overlaps the source's band (±40 px), moving right past each one (`right + 24`). One `snapshot()` + `mutate(…, { snapshot: false })`; the new card is selected by default (`select` true), and a caller passing `{ select: false }` keeps the selection where it is. `media.screenshot` does exactly that — the shot must not pull the Inspector off the clip being watched — and supplies `blobKey: "shot:<id>"` from the frame of the mounted preview (`previewVideoFor`), stored through `storePicture`; `flow.downloadMedia` supplies the downloaded bytes, a probed poster and the provider ref. Neither touches the source card's bytes. The Library's `placeScreenshotNode` follows the same band rule.

### Life of wiring a video into a transcriber (rows 22–24)

1. The user drags a connection from a video card to a Transcribe card. `canvas.connect` → `canvasStore.onConnect` builds the edge (`buildEdgeForConnection`), refuses a duplicate, snapshots, appends it, notifies `onEdgeCreated` listeners in a microtask and emits `canvas.edgeCreated { edgeId, source, target, kind, slot }`.
2. The python-models plugin listens: a `ref` edge whose target is a Transcribe card and whose source is a video (by `mediaTypeOf`, never a type literal) dispatches `py.insertAudioNode { edgeId }`.
3. The command creates an Audio card through `createNode("py.audio", …)` and puts it halfway between the two. Its data is a MIRROR of the video's media fields (`mirrorMedia`: `path`, `blobKey`, `ephemeral`, `posterKey`, size, durations, `avgColor` — a reference, never a copy) plus `kind: "audio"` and `sourceNodeId`; no status word — the card is usable exactly when its mirrored handle is (`isReadyAudio`). The drawn edge is replaced by video → Audio → Transcribe. One snapshot.
4. Run (`gen.run` → the host's `executeNode` → `transcribeExecutor`) creates a run on the transcriber (queued until the worker's `started` line, progress through `run.progress`, the worker's heartbeat verdict as the run's unresponsive flag). The executor writes NOTHING into the transcriber's data. On success `placeTranscriptOn` creates the Captions card (`py.transcript`) through `createNode` right of the transcriber, joined by a `result` edge, on the canvas the run started on (`placeOnCanvas`: the open store, or that canvas's stored document). Then the host settles the transcriber: `lastRun` done with the note "N words · lang" and the Captions card as `resultNodeId`. A missing worker is a thrown `NOT_AVAILABLE` that the host settles as a failed `lastRun` with that sentence.

### Life of a canvas open (rows 27–28)

`openCanvas` shows the veil (`setCanvasOpening`) and runs the open path in a fixed order ([controller.ts](../../src/state/controller.ts), [chapter 05](05-state-controller-and-storage.md)):

1. This frame's probe settles and background patches land on the canvas that leaves.
2. Inside the canvas lane, the document, the workspace index and the tab metas are read IN PARALLEL.
3. `migrateDoc` brings the document to the current shape: the generator type rename for documents that do not positively declare v6+, the status-word rewrite for documents that do not declare v13+ (an old word becomes a `lastRun`, `needsProbe` or nothing), the version stamp, then the unconditional normalizations — React Flow's transient keys stripped, `zIndex` reset, result `seq` filled, edge defaults, each edge's target handle repaired from its target's manifest.
4. `loadDoc` is THE one store write of an open, at `rev: 0`, `past` / `future` emptied: `normalizeNodes` derives every declared box, `measured` and `handles` in memory, so React Flow measures nothing. The leaving canvas's unsaved content is taken in the same synchronous step and written right after it.
5. The save scheduler owes nothing for the new document; the viewport is restored; the active canvas is remembered fire-and-forget; the tab strip is built from the metas already read; `canvas.opened` is emitted.
6. `sweepUnprobed` re-reads a card saved before its file was read. The veil clears two frames after `loadDoc`.

Measured on the release build at 400 cards: a warm open paints in 60 ms, a cold one in 130 ms, with 0 poster reads and 0 saves in the 20 s after. A JSON import (`importCanvasDoc`) is the same path with a fresh `newId("canvas")`, the active project stamped and the new canvas seated after the open one.

### Placement — the six rules

| Rule | Used by | What it does |
| --- | --- | --- |
| `gridPositions(count, origin)` ([gridPlace.ts](../../src/media/gridPlace.ts)) | drops, Import | up to 8 columns of 296 × 344 cells, the whole grid centred on the origin; a cell fits the larger read card, so landscape and portrait never overlap once the probes settle |
| `cascadeFrom(pos, nodes)` ([canvasStore.ts](../../src/state/canvasStore.ts)) | dock generators, text labels, Library items, sequence cards | nudge 32 px down-right, up to 16 times, while another card's top-left is within 24 px |
| `columnLayout` + `batchColumnX` ([autoLayout.ts](../../src/canvas/autoLayout.ts)) | results, references, frame slots | a vertical column (26 px gaps) centred on the generator's middle, hugging its left (`rightEdgeX: left − 96`) or starting right of it (`right + 120`, then `+ (w + 96)` per batch) |
| `placeAssetBeside` ([placeBeside.ts](../../src/canvas/placeBeside.ts)) | screenshots, re-downloads (the Library's screenshot uses the same band rule) | same band as the source, right of it, past every neighbour in that band |
| the plan builder's rows ([canvas/build.ts](../../src/plugins/production/canvas/build.ts)) | `plan.buildCanvas`, `plan.showTake` | one row per slot of a section; references, image generator, picture takes, video generator and its takes at fixed x (row 31); a card the person moved keeps its place on every redraw |
| fixed formulas | `frameAssign` (`gen.x − 216`, `y − 4 / + 156 / + 316`), `spawnGens` (`+ width + 70`), `placeGenAfter` (`+ width + 96`, centred), the python-models chain (`+ width + 60`, the midpoint for an inserted Audio card), `canvasBuilder` (`x = 90`, `y = 90 + i·360` with `freeSpot`'s 36 px nudges), `gen.rerun` (`y + height + 60`) | positions relative to the card the gesture started from |

Every rule is a pure function of positions and sizes. A placement reads a card's size from `measured` (else `width` / `height`) — which, for every declared type, IS the declared box, mounted or culled. A size a placement assumes for a card that does not exist yet (the 172 × 330 cells `addRefUploads` reserves for new references) is a layout estimate, never written onto a card.

### Writing a card after it exists

Once a card is on the canvas, five doors write it, and which one a writer uses is a rule, not a taste:

| Writer | Who uses it | Snapshot | When it lands |
| --- | --- | --- | --- |
| a store action / `mutate(fn)` | a user's gesture: a door, a command body | one | now |
| `mutate(fn, { snapshot: false })` / `updateNodeData(id, patch)` | the follow-up write of a door that snapshotted once; a user setting (`py.setParams`, a like or a pick); a layout nudge; a text label's measured box (`commitAutoSize`, held until a gesture ends) | none | now (a queued background patch lands first, so the order of writes to one key is kept) |
| `queueNodePatch({ canvasId, nodeId, data?, size? })` ([patchQueue.ts](../../src/state/patchQueue.ts)) | BACKGROUND facts: a preview learning a clip's real length (`mediaDurationSec`), the poster repair's colour and size | none | merged per frame (last write wins per key per node) into ONE store write; `setTimeout(16)` while the page is hidden; at once in Node; a patch whose canvas is not the open one is FORWARDED to that canvas's stored document |
| `settleNodeRun` / `settleNodeRuns` ([nodeOutcome.ts](../../src/kernel/runs/nodeOutcome.ts)) | the ONE terminal writer: a run's outcome (`lastRun`) together with the facts it produced and, for an ingest card, its box | none | on the canvas CAPTURED when the run started: the open store in one write (handed to the patch queue as one arrival and flushed at once), or the stored document (load → migrate → patch → save, in the canvas lane); a gone canvas or card is "missing", never a throw; then `node.statusChanged { recorded: true }` |
| `patchNodeAnywhere` | a non-terminal fact for a card that may sit on a closed canvas (the provider's reference uploads) | none | the settle's routing, without an outcome or an event |

`lastRun`, `needsProbe` and `unreadable` have no other writer (the load-time migration excepted), and no code writes a status word, a progress number or a run id into a card while its run works. A card's live state is `runRegistry.activeForNode(id)`; the card, the Navigator's dot, the Inspector's pill and `graph.get` all read it through one presentation ([chapter 4](04-the-kernel.md)).

### The common tail

```text
  body ──▶ canvasStore.setState(...)   — the ONE setState (the withContentRev middleware)
              │   rev = rev + 1 when contentDiff says content changed (never: selection, a measure,
              │   a drag frame, a view move); a write that carries rev itself (loadDoc / reset) is a baseline
              │
              ├─▶ the graph index (the FIRST subscriber): classifies the write
              │     geometry → swaps the moved entries, wakes only their ids
              │     selection → updates selectedKey / selectedCount
              │     structure → rebuilds, reusing every equal object; announces studio.poolChanged
              │                 when the ready-media id set changed
              ├─▶ FlowCanvas: <ReactFlow nodes edges> — React Flow mounts the card if it is in view,
              │     the node shell draws it from its manifest, and every arrow draws on this frame from the
              │     declared handles (a culled card anchors its arrows too)
              ├─▶ the save scheduler: a content change is saved QUIET_MS (1.5 s) after the last one, never
              │     later than MAX_WAIT_MS (10 s) after the first, never mid-gesture, in idle time;
              │     serialize() strips measured / handles / transient keys and stamps SCHEMA_VERSION;
              │     canvas.saved { canvasId, rev, nodes, edges, ms, dirtyNodes, removedNodes } once the put is done
              ├─▶ canvas.changed { canvasId, rev, reason: "store" }, throttled to about 10 a second
              └─▶ perf.count("storeUpdates") (and "contentRevs") for the HUD
              │
              └─▶ (when the door took one) past = [...past, snapshot]; future = []   → Ctrl+Z
```

**Ids.** `newId(prefix)` = `prefix_<base-36 time>_<6 random chars>` ([ids.ts](../../src/utils/ids.ts)). `createNode` names a card after the last segment of its type id unless the caller passes one: `asset`, `text`, `imageGen` / `videoGen`, `audio`, `transcribe`, `transcript`; result cards pass `genimg` / `genvid`, sequence cards `seq`; other prefixes in use are `batch`, `edge`, `shot`, `canvas`. React Flow keys cards by id, so a door that reused an id would swallow a card.

**Data shapes.** [types.ts](../../src/types.ts) declares `AssetNodeData` (`path`, `blobKey?`, `name`, `kind`, `ephemeral?`, `dup?`, `origin?`, `provider?`, `posterKey?`, sizes, `durationSec?`, `trim?`, `speed?`, `adjust?`, `libraryItemId` by convention), `GenNodeData` (a generator's settings; every generator carries them from birth via the manifest's `defaults`), `GenImageData` / `GenVideoData` (`genId`, `batchId`, `seq`, `runId?`, `provider?`, `blobKey?`, `posterKey?`, the recorded settings, `name`, curation flags), `TextNodeData`, and `RunOutcomeFields` (`lastRun`, `needsProbe`, `unreadable`, declared on any node). No data type has a `status` field. Plugin cards (Audio, Captions, sequence) are open records read by duck-typing (`data.sequenceId`, `data.words` + `sourceNodeId`) and by `mediaTypeOf` from the manifest — never by a type literal in core. A manifest's `defaults` may not declare `lastRun`, `status` or any run-owned or retired key (`BAD_MANIFEST`). The bytes behind any media card resolve through `handleOf(data)`: `blobKey` → a blob handle, an `ephemeral` path → a session URL, else a file handle; "can this card's media be used?" is `isMediaReady(node)` — a handle, no `needsProbe`, not `unreadable`.

**The snapshot rule.** Named store actions (`addGenNode`, `addTextNode`, `addAssetPlaceholders`, `duplicateSelected`, `onConnect`) snapshot themselves. A door that makes several writes calls `snapshot()` once and passes `{ snapshot: false }` to every write that follows, so one Ctrl+Z removes the whole gesture. Background patches and settles never snapshot. `noteSnapshot()` in the bus warns (in development) when a command snapshots twice. The history keeps 50 snapshots. Undo and redo keep every restored card's CURRENT `lastRun` and the keys a settle wrote in between (`carrySettled`), so Ctrl+Z after a run finished never brings back a card that looks unfinished (I5).

**The version stamp.** A card never carries a version. `serialize()` stamps `SCHEMA_VERSION` on the whole `CanvasDoc` at save time; `migrateDoc` reads it at load time and restamps + normalizes anything older, never rejecting. A saved-shape change bumps the number with a migration and a test in the same commit; a stamp-only bump declares new optional fields and invents no values. A card's box is NOT migrated: it is derived from its manifest on every load.

**Posters.** A dropped file's poster comes from the probe (content-keyed and shared). A generated clip's poster is proven before it is stored. Every picture is written through `storePicture` (the bytes, their URL, the 480 px card thumbnail). A card draws its picture through the card media layer, which falls back to the card's `avgColor` on a decode error and asks for a repair; the poster sweep on `canvas.opened` checks the stored poster keys of the ready video cards (keys only) and declares a background `posterRepair` job for a missing one. A poster is never left empty ([chapter 9](09-the-media-pipeline.md)).

## Decisions

### Doors and commands

| Decision | Why | What we rejected |
| --- | --- | --- |
| Every door is a command with a zod schema; UI code dispatches it, never calls the body. | One bus gives agents every door, the action log every gesture, and [commandGate.test.ts](../../tests/commandGate.test.ts) a grep to enforce it. | Buttons calling store functions directly (agents would get a subset of the app). |
| The door's body stays where it lives (`canvasStore`, `controller`, `clipboard`, `genFeature`, a plugin); the handler is one line that resolves ids and refuses unknown ones with a `KernelError`. | The bodies are tested on their own; the handler adds validation and nothing else. | Moving every body into `src/commands/defs/`. |
| Doors that open a native picker (`canvas.importViaPicker`, `gen.addReferenceUploads`, `gen.setFrameUpload`, `flow.pickDownload`, `seq.pickVideos`) are `agentVisible: false`. | An agent cannot answer a file dialog; it passes paths to `canvas.ingestFiles` instead. | Exposing pickers and letting the call hang. |
| Every door that adds or removes cards or arrows declares `structural: true`, and the bus refuses it on a canvas drawn from a plan (`DERIVED_CANVAS`) before its body runs; the canvas store refuses a node-set or edge-set change outside `withDerivedWrite` as the backstop. | The plan is the record of a production canvas (FR-CMP-02): a door that drew on it by hand would be overwritten by the next redraw, and an agent must never wire ports by hand. The flag covers the mouse, the keys, the palette and the agent at once; the backstop catches a door whose flag was forgotten. | A check inside each door's body (33 places to forget); a read-only canvas (moving, selecting and editing a prompt must stay free). |
| `gen.newGeneratorFrom` exists as a command with no button. | The bodies (`newGenFromImage` / `newVideoFromMedia`) are the cleanest "generator fed by this card" door for recipes and agents; the canvas menu's spawn rows cover the mouse. | Deleting the bodies because no button calls them. |
| The dock renders ONLY node-type manifests' `ui.dock` declarations; a click dispatches the declared command, a drag adds `pos`. | A second provider's generators appear in the dock by declaring them; a plugin switching off takes its buttons away. | A hard-coded button list in the dock. |
| A canvas JSON file dropped on the canvas imports as a NEW canvas; media files in the same drop still ingest. | The file name (`.json`) routes the drop; the content decides for real (`parseCanvasJson` throws a plain sentence when it is not a canvas). | A separate Import JSON button only. |
| The Library's double-click and menu, the Prompts double-click and the Documents build are commands under the plugin's own namespace (`library.*`, `prompts.*`, `docs.*`). | A plugin's doors belong to the plugin; core offers them by `hasCommand` / `commandTitle`. | Core spelling plugin commands or importing plugin bodies. |
| The canvas menu's rows for a plugin appear only by `hasCommand()` and read their label from `commandTitle()`. | Provider- and plugin-specific words stay out of core; switching a plugin off removes the rows. | Literal labels and command names in the canvas. |
| A video wired straight into a transcriber gets its Audio card inserted automatically from `canvas.edgeCreated`. | The Audio card stands for the sound the model reads and the waveform the user sees; a manual step here is easy to forget. | Letting the transcriber take a video edge silently. |
| `py.transcribe` reaches the card's Run path through the host's `runExecutor` with `rethrow`. | ONE path for the command and the card's Run, so `BUSY` covers both and the host settles both. | A second, command-only run with its own settle. |
| A card dropped ON a sequence card joins that sequence (`seq.addTo` by name, the target found by `cardAt` on the store's boxes); a card released over the strip fires a `bcv:card-drop` DOM event the plugin listens to. | The canvas never imports the Studio's drop sink; a culled card has no element to hit-test. | Core importing the plugin; a DOM hit test. |

### Size and geometry

| Decision | Why | What we rejected |
| --- | --- | --- |
| Every creator goes through `createNode(type, pos, data)`; the manifest's `ui.size` decides the box, and `createNode.ts` is the ONE writer of `width`, `height`, `measured` and `handles`. | One rule per card type, so no creator drifts; a grep refuses any other writer. | A size literal per creator (they drift: Library cards at 533 × 300, built clips at 176 × 313, frame clones 176 high — three boxes for one card type); a size table per plugin or per family. |
| In memory `measured` mirrors the declared box and `handles` come from the same `portLayout` the DOM ports use; `serialize()` saves neither. | React Flow skips a card whose DOM box equals `measured`, so an open of 400 cards measures nothing (507 dimension changes on open when the mirror is stripped); the arrows draw on the first frame whether the cards are mounted or culled. | Stripping `measured` on load (every card re-measured); saving it. |
| Declared `handles` only for types that render on the node shell (`ui.size` + `ui.header`). | A component that places its own handles by CSS would disagree with declared ones. | Handles for every declared type. |
| `mutate` re-derives every added or changed card of a declared type (`rederiveChanged`); `updateNodeData` and the patch queue re-derive only when a patch names a `sizeDeps` key. | Free-form paths (paste, generation, plugin commands) cannot bypass the factory; the frequent patches that touch no size field cost nothing extra. | Normalizing the whole array after every write; `withGeometry` on every patch. |
| Media cards keep their established sizes: 272 × 189 landscape, 172 × 330 portrait, 170 × 236 while unread, 300 × 150 for sound — one manifest for video, image and sound, switching on `kind`. | Nothing moves on screen when a saved canvas opens; the kind is a fact the probe learns after the card exists, and the card keeps its id, edges and notes. | The equal-area rule (every saved card resized on open); a node type per media kind. |
| A result card's box is keyed by the REQUESTED aspect, never by its bytes' pixel size. | A card that resized when its bytes arrived would shove the whole batch column. | The ratio of the settled pixel size. |
| A generator is ONE fixed 480 × 212 box with the settings bar as its bottom edge — every setting and the prompt library / Copy / Delete icons at its right — and Run with the references chip in an actions row above it. | With the settings inside, the declared box is the whole card — the box the arrows, the hit tests and the culling read; the video's five settings plus the three icons need the 480 px. | A pill floating outside the box; a box per kind; the 440 px box. |
| A sequence card is a fixed 280 × 360 box laying its posters out from the box. | A box that does not fit its deck cuts the deck; laid out from the box, the deck is never cut, and every saved card loads at 280 × 360. | The card's stored size. |
| The Captions card is a fixed 320 × 200 box (`CAPTIONS_BOX`); an older word-timeline card loads at that box, its stale mirrored media fields ignored (the manifest decides). | The result of a transcription is text, not the video again; a fixed box needs no measure and no ratio. | A `width` rule from the source's ratio plus a word strip; a migration rewriting the old cards' fields. |
| A probe's settle carries its box, computed with `withGeometry` on the media manifest. | The closed-canvas sink writes the box as given, so a probe landing in a closed document still gets the declared size. | No box (the stored document keeps the pending box until its next load); a size literal. |
| A size change after a node type (un)registers is one write with no snapshot; `rev` moves only when a box really changed. | A changed size is content, so the saved canvas matches what is drawn. | Hiding the change from the save scheduler. |
| A text label's height AND width are measured from its live body and committed through `withGeometry(node, { h, w })`, clamped into the `auto` rule (40 … 720 wide, 33 … 2000 high), with a no-snapshot write, never mid-gesture; a height-only commit keeps the committed width. | The one card whose size depends on its content, both ways as Excalidraw's text; a still card is never measured. | A CSS-sized label React Flow measures; a fixed-width label. |
| Size is derived, never migrated: there is no width rewrite in `migrateDoc`. | `loadDoc`'s `normalizeNodes` gives every card its declared box on every load. | A migration rewriting widths. |

### Placement

| Decision | Why | What we rejected |
| --- | --- | --- |
| Dropped files land in a grid centred on the drop point (8 columns, 296 × 344 cells). | Five hundred files must not pile on one spot; a cell fits the larger read card, so landscape and portrait never overlap. | A single pile; a row. |
| A dropped card is born at the pending box (170 × 236) and takes its real box when its probe settles. | The grid is built before the file is read; the probe tells landscape from portrait. | Probing before placing (the user would wait). |
| New single cards cascade (`cascadeFrom`: 32 px down-right while a corner is within 24 px). | Two clicks on the same dock button must not stack two identical cards. | Random offsets; always the exact centre. |
| A dock click with no `pos` lands at the screen centre for every dock card: the generators and `py.addNode`'s Transcribe / Audio cards alike. | A card born where the user is looking; the Transcribe card used to land 340 px left of the whole graph, off screen. | A corner of the graph; the last drop point. |
| The T tool places ONE label per click at the pointer and returns to Select; a double-click on the EMPTY pane places one whatever the tool; both go through `canvas.addTextNote`, which also asks for the focus. | Excalidraw's two gestures; typing must start at once; a tool that stayed on would litter labels under stray clicks. | A sticky text tool; a separate command per gesture; a label that waits for a second click. |
| An empty text label deletes itself when its edit ends (`canvas.deleteNodes` from the live body). | A stray click or double-click must never leave an invisible card behind. | Keeping empty labels; a placeholder card. |
| The screenshot is placed beside its clip UNSELECTED (`placeAssetBeside(…, { select: false })`); every other "beside" placement selects the new card. | Selecting the shot moved the Inspector off the clip the user was watching, so a second Shift+S screenshotted the screenshot. | Selecting it like a download. |
| Result cards form a column right of their generator; each Run click takes the next column to the right. | A generator's results read left to right in Run order; the column maths is pure (`batchColumnX`, `columnLayout`) and tested. | A layout pass after every generation (there is no settle-time auto-layout, and none may be added). |
| References form a column hugging the generator's left, frame slots first. | The input reads before the machine; existing references move to the top of the column so new uploads join below. | A pile only; references anywhere. |
| A screenshot, a re-download and the Library's screenshot land RIGHT of their source in the same band, past anything already there. | "The second file in front of the image / video"; the original stays untouched; one rule for all three. | Replacing the source card's bytes; a child pile. |
| A frame assignment makes ONE clone per selected video generator (`frameClone: true`) at a fixed offset left of it. | One popular frame must never fan a dozen edges across the canvas; re-assigning a slot removes the clone it made and its edge. | One image card with N edges. |
| Spawned generators sit 70 px right of their image (or of the group's right edge). | The generator reads as "made from this image"; a group spawn starts at the group's top. | `cascadeFrom` at the centre. |
| Document-built cards go in one column at x = 90, `freeSpot`-nudged. | Every generator's result tree grows rightward; hand-arranged positions of kept cards survive a rebuild. | Re-laying out the whole canvas on rebuild. |
| The Audio card inserted on a connection sits at the midpoint between the video and the transcriber. | It must read as "between" the two it now joins. | Beside the video (it would overlap the transcriber). |
| `gen.rerun` seeds its fresh generator 60 px under the card. | The re-run reads as "from this card"; the original generator stays as it is. | Reusing a generator whose settings changed (the run would not match the card). |
| A run's result card (a Transcribe run's word card) lands on the canvas the run STARTED on, the stored document included. | A user who switched away must find the words when they return. | Refusing because "the transcriber left the canvas". |
| Safe delete shifts the moved cards right of the neighbour's right-most card by 140 px. | The merged cards must not land on top of the neighbour's. | Keeping the original positions. |

### Status and runs

| Decision | Why | What we rejected |
| --- | --- | --- |
| No card is born with, or ever given, a status word; "not read yet" is the fact `needsProbe`, "cannot be read" the fact `unreadable`, and how the last run ended is `lastRun`. | A word in the card's data is a second source of truth that goes stale (a card saved mid-run would say Generating forever after a reload); the run registry is the one live source. | `status: "processing" / "ready" / "error"` in node data; a constant `status: "ready"` on creators. |
| A dropped file's probe is an `ingest.probe` RUN of that card (`nodeIds`, the canvas captured at the drop, lane `ingest`, verb Reading), started when its queue slot opens. | The card's pill says Queued, then Reading, then nothing; the Processes tab lists it; the outcome lands on the right canvas even after a switch. | An invisible probe hydrating the card. |
| A probe's settles of one frame are ONE `settleNodeRuns` call per canvas (`createSettleBatch`). | The sink commits once per call, so fifty cache hits would be fifty store commits; batched, they are one. | One settle per probe; deferring the sink's own flush (it would break settle-before-done for every other run). |
| The settle patch carries only the facts the probe knows; `needsProbe` is deleted by an `undefined` value. | An `undefined` value deletes a key, and an image has no duration to write. | Writing every field every time. |
| After an open, `sweepUnprobed` re-reads a `needsProbe` card no run is reading; a session file settles failed `SESSION_FILE_GONE`. | A reload mid-ingest must re-probe exactly once (the probe cache answers without a decoder), and a dead `blob:` URL must say so plainly. | Leaving the card unread forever; sweeping inside the canvas lane (a lane callback must not start settles it would wait on). |
| A Run's result cards are born status-free and ONE batch run names them all (`target.nodeIds`, the canvas captured at the click, lane `gen`, verb Generating). | One Run click is one provider job and one run; each card's pill reads that run; Cancel on any card cancels the batch. | A run naming only the first card; per-card runs. |
| Nothing writes the canvas store between `insertBatch` and the settle. | Progress lives in the registry; a mid-run write per phase costs a store commit per card per phase. | Writing "generating" into the cards. |
| The engine awaits the caller's settle BEFORE the run's terminal move; the host's `executeNode` and the probe job do the same. | A card always has its live run or its `lastRun`, never neither — the result cards' orphan rule would otherwise flash Interrupted. | Ending the run first and settling after. |
| Every settled result card gets the run's `runId`, done, failed and cancelled alike. | "Show run" and the Inspector's provenance read it, and a failed card is exactly the one whose run the user wants to open. | `runId` on done cards only. |
| A slot the provider did not fill fails with `JOB_FAILED` and the provider's own reason; the message never contains the code. | The user reads why THIS card failed; codes live in `lastRun.code`. | A blanket message; a code-prefixed message. |
| A Run with no canvas open returns early with a Terminal warning; a run that could not even start settles every card failed. | A run needs a canvas to settle on; cards must never wait for a run that does not exist. | Inserting cards with no run. |
| A generator is never in a run's `nodeIds`; its "2 running" chip is the plugin fact `gen.runs`. | A second Run on a live generator must not be `BUSY`. | Making the generator a run's card. |
| The Transcribe executor writes nothing into the transcriber; its progress is `run.progress`, its start the worker's `started` line, its outcome the host's settle. | The run is the card's live state; the one writer writes its outcome. | Executor patches of status / progress / error words. |
| The migration moves every saved status word into `lastRun`, `needsProbe` or nothing, by the word and never by the type, only for documents older than v13. | A canvas saved by an older schema keeps its failure reasons and its unread files; in a v13 document a `status` key in data is a plugin's own data (I20). | A rewrite on every load; a type-by-type table. |

### Background writes

| Decision | Why | What we rejected |
| --- | --- | --- |
| A background writer calls `queueNodePatch` with the canvas captured when its work started; the queue merges a frame's patches into ONE store write. | A probe or a repair writing the store itself costs one commit per card; merged, a 50-file drop costs at most one commit a frame. | Writing the store per card. |
| A patch captured for a canvas that is not open is forwarded to that canvas's stored document. | The canvas can switch between the queue and the flush; the fact still belongs to its canvas. | Dropping it; checking before queueing. |
| The store flushes the queue before `snapshot()`, `undo()` / `redo()`, `serialize()`, `loadDoc()`, `reset()` and its own direct writes. | An undo step never loses a fact that arrived this frame, a save carries it, and a user's write to a key a patch already queued wins. | Flushing only on the next frame. |
| A patch whose values are already there writes nothing and moves no `rev`. | An equal background write must not trigger a save. | Always writing. |
| A settle on the open canvas is handed to the queue as ONE arrival (`queueMany`) and flushed at once. | A batch settle is one store commit in every environment, with no one-frame gap between the run leaving and its outcome arriving. | One queue entry per card (one commit per card under the synchronous Node rule). |
| A settle into a closed canvas runs inside the canvas lane: load → migrate → patch → save. | An open, a save and a settle into the same document never interleave. | Writing the stored document outside the lane. |

### Data

| Decision | Why | What we rejected |
| --- | --- | --- |
| `newId(prefix)` is the one id factory for every card, edge, batch and canvas. | React Flow keys by id; hand-rolled ids can collide (C18). | Per-door id schemes. |
| A card carries a handle to its bytes (`blobKey` or `path`), never the bytes; events and commands carry handles too (I11). | Copy, paste, save and the Studio pool stay cheap; bytes are written once. | Blobs in node data (a canvas save would copy every clip). |
| Every generator carries its settings from birth (the manifest's `defaults`, which `createNode` puts under the data); the spawners and the Documents build write the same fields. | A generator with missing fields would run with one default and display another. | Filling defaults at Run time only. |
| Default models and generator type ids come from the catalog and `generatorTypeId()`; creation sites never spell a provider's model id. | Nothing provider-specific outside the provider plugin (I15); a second provider needs no core edits. | Literal model ids in creation code. |
| A result card records what made it (`genId`, `batchId`, `seq`, `runId`, the settings, the provider ref) inside its own data. | A canvas is one self-contained JSON document; provenance survives copy, paste and export; `gen.rerun` reads the card, not the generator. | Separate provenance tables. |
| A video result records `aspect` and `mode` at creation. | "Re-run with same settings" must not guess them. | Reading the generator (its settings may have changed). |
| Paste remaps `genId` when its generator came along and drops it otherwise; it drops `batchId`; it keeps `runId` and `lastRun`. | A pasted result must not claim a generator that stayed behind or pile into a batch it was not made in; its bytes really came from that run. | Copying the links verbatim (batch counts would lie). |
| `duplicateSelected` keeps `genId` / `batchId` verbatim. | A duplicate is a same-canvas twin next to the original; its batch is the original's. | Remapping (there is no new owner). |
| Copy scopes never follow `note` edges (an older save's, or an installed plugin's annotation); a text label has no edges. | An annotation is commentary, not lineage. | Treating every edge as lineage. |
| The Audio card MIRRORS its video's media fields (`mirrorMedia`), a reference never a copy (I16); the Captions card mirrors nothing and names its source by `sourceNodeId`. | The Audio card must play and draw the same bytes without a second copy in the blob store; captions are text, and the video stays its own card. | Copying the clip; pointing at the card only (a deleted video would blank the Audio card); a captions card that is a second video card. |
| A Prompts image card uses its image's blob key as both `blobKey` and `posterKey`. | The image is its own thumbnail; the bytes are already stored. | A second poster record per prompt image. |
| A Library card remembers its twin in `libraryItemId`; `library.sendNodeToLibrary` stamps it back on a canvas card. | Rename, tags and the screenshot placement can find the twin in either direction. | Matching by name or path. |
| The `dup` flag marks a path already on the canvas at drop time. | The user sees "you dropped this one twice" without a refusal. | Refusing the drop; silent duplicates. |
| A dropped card is born with the kind its file name says (`kindFromName`). | The card is right from its first frame; the probe confirms the pixel size, not the kind. | A placeholder kind corrected later. |
| `SCHEMA_VERSION` is stamped on the document at save time; a migration restamps and normalizes on load, never rejects. | Old data must always load; a stamp-only bump only declares new optional fields. | Per-node versions; refusing unknown versions. |
| A canvas JSON export carries no blob bytes; a path-backed upload points at its file. | The file stays small; on the same machine every clip plays; elsewhere the cards show with their bytes missing, honestly. | Embedding the blob store in the file. |
| An import always gets a NEW canvas id. | A re-import must never overwrite the canvas it was exported from. | Keeping the id (an accidental overwrite). |

### Undo

| Decision | Why | What we rejected |
| --- | --- | --- |
| One gesture = one snapshot, taken at the door (I5, I19). Multi-write doors snapshot once and pass `{ snapshot: false }` afterwards. | Ctrl+Z must undo what the user did, not what the code did in pieces. | Snapshotting inside `set` (a drop of 500 files = 500 undo steps). |
| Settles, background patches, `runId` / `provider` stamps, box re-derivations and layout nudges never snapshot (corner case C5). | They are data arriving, not the user acting; a snapshot there would push undo steps under the user's hands. | Snapshotting everything. |
| Undo / redo keep every restored card's CURRENT `lastRun` and the keys a settle wrote (`carrySettled`), with a ledger for a card undone while its run was live. | Ctrl+Z after a run finished must not bring back a card that looks unfinished, nor lose the pictures it received (I5). | Restoring the snapshot's data blindly. |
| A Run is ONE undo step for all its cards and edges. | The user pressed Run once. | One step per card. |
| A typing pause in a text label is one undo step (`canvas.setNodeParams { text }` committed per pause or blur). | One pause = one undo step and one action-log row, the same command an agent uses. | A store write per keystroke; a snapshot per keystroke. |
| A seeded `gen.rerun` takes TWO undo steps (cards, then the generator). | It mirrors the manual add-then-run flow; the command's description says so. | Merging them (a special case in the bus). |
| Opening a canvas clears the history and resets `rev` to 0. | Undo never crosses canvases; a just-opened canvas is not re-saved until something changes. | Per-canvas history stacks in memory. |
| `docs.buildCanvases` on a CLOSED canvas and safe delete edit storage directly and are not undoable; the command descriptions say so. | The store holds only the open canvas; editing another canvas through it would mean opening it. | Loading each target into the store. |
| `canvas.undo` / `canvas.redo` are `undo: "none"`: they ARE the undo; Ctrl+Z reaches them through `history.undo { surface }` when the active surface's history is the canvas's (the cards, the Inspector, the Navigator). | The Studio and the canvas keep their own histories; the key goes to the surface the user clicked last. | Wiring Ctrl+Z straight to `canvas.undo`. |
| The history keeps 50 snapshots. | Deep copies of a populated canvas are not free. | Unbounded history. |

### Arrows and drawing

| Decision | Why | What we rejected |
| --- | --- | --- |
| A card's arrows draw from its DECLARED handles on the first frame, whether the card is mounted or culled; nothing re-measures a card or remaps the edges after a door. | `measured` equals the declared box and `handles` come from the same layout the DOM ports use, so React Flow has every edge end at once. | Re-measuring every card that appears over two frames and remapping the edges (it would re-measure culled cards); per-door `requestAnimationFrame` edge refreshes. |
| Every handle an edge uses is mounted — a ghost or a system port as an invisible, never-connectable anchor. | React Flow re-measures a card each time it MOUNTS and keeps only the handles in the DOM; with culling that is every scroll into view, and an unmounted handle makes its arrow vanish. | Never mounting ghost ports. |
| Piles order by array position, never `zIndex`; a migration strips `zIndex`. | A card's `zIndex` leaks onto its edges in React Flow and hides them. | Stacking by `zIndex`. |
| `onEdgeCreated` listeners run in a microtask queued BEFORE the hub's `canvas.edgeCreated`. | The generation feature's slot and column logic must run before any plugin sees the edge ([canvasEvents.test.ts](../../tests/canvasEvents.test.ts)). | Two independent orders. |
| Programmatic edges (`resultEdge`, `refEdge` via `mutate`) do not go through `onConnect`. | The feature that makes them lays them out itself; only user-drawn connections need the listener. | Routing every edge through `onConnect`. |
| An unknown node type draws a data-preserving placeholder (I20). | A canvas saved with a plugin that is now off must open, and its data must survive a resave. | A crash; dropping the card. |

### Media and probes

| Decision | Why | What we rejected |
| --- | --- | --- |
| Card first, facts later; at most two probes decode at once (`IngestQueue(2)`). | Decoders are expensive; the UI stays responsive; cards fill in as results land. | Awaiting each probe before placing; unbounded parallel decodes. |
| The probe cache is consulted FIRST; a hit fills the card without a decoder when its shared poster still exists, and asks for the card thumbnail only when the index lacks it. | A file dropped twice is decoded once; a wiped poster with a stale cache row is detected and re-probed. | Always decoding. |
| Posters of dropped files are content-keyed (`poster:h:<hash>`) and shared by every card of that file; a session file's poster is per card. | One poster per file, however many cards; a session URL can never hit the cache. | A poster per card. |
| Two cards of one file dropped together share one in-flight decode. | The second card must not wait on its own copy of the same work. | Two decodes. |
| A probe is not cancellable. | It is too short to cancel; the run is there to be seen, not stopped. | Cancellable probes. |
| A session (browser) file never enters the cache and never gets a content poster. | Its URL is new every session and every re-drop; a cache row could never hit. | Hashing the blob (a full read per drop). |
| Every picture a door produces (a probe's poster and thumbnail, a generated image, a proven poster, a screenshot) is written through `storePicture`. | One writer of the bytes, their URL and the card thumbnail; the card never decodes a 1280 px poster to draw a 272 px card. | Each door priming its own URL. |
| A generated video's poster is proven before the card is stored; a card picture falls back to its average colour and asks for a repair; the open sweep checks poster keys only. | A card must never show a broken-image glyph; a byte-reading sweep costs 152 poster reads in the 20 s after a warm open of 400 cards, the keys-only sweep 0. | Trusting the provider's thumbnail; a byte-reading sweep. |
| A generated clip's waveform is made once from the bytes in hand, as a background need released when its result lands. | A blob-backed clip has no file a worker could stream; a need kept declared would hold the clip's bytes for the whole session. | Decoding the waveform per card view. |
| The screenshot takes the frame of the MOUNTED preview and is `NOT_READY` otherwise. | What you see is what you get; a hidden decode could land on another frame. | An off-screen decode at a guessed time. |
| A quality download is a NEW card carrying the same provider ref; the original's bytes never change. | I16: stored bytes never change; the user can compare the two. | Replacing the card's bytes. |
| `work.pendingChanged` is delivered synchronously and folded into one `queuePending` counter, never below 0 (C27). | The shell bar and the empty hint read one number; tests read it right after an await. | Manual counter bumps at each site. |

### Documents and canvases

| Decision | Why | What we rejected |
| --- | --- | --- |
| `docs.buildCanvases` reconciles by `lineId` / `markId`: it updates prompts in place, adds cards for new lines, removes cards whose line is gone, and keeps positions and generated results. | Pressing the button twice gives the same canvas as once; the writer's edits flow into the generators without losing work. | Rebuilding from scratch. |
| The open canvas is edited live (undoable) and saved; a closed canvas is loaded through `migrateDoc`, edited and saved inside the canvas lane, then `refreshTabs`. | The store holds one canvas; a re-save must carry the current stamp and normalizations, and must not interleave with another write. | Opening each target canvas. |
| A document's canvases stay inside the document's project; the build refuses documents of another project. | Canvases are project-scoped (I10). | Cross-project builds. |
| `docs.buildCanvases` finds its target canvas by name among the FREE canvases only. | A plan's canvas belongs to the plan builder; a document that happened to share its name must not edit it. | Matching any canvas by name. |
| The plan builder draws a canvas from the plan as a whole document (`buildSectionGraph`, deterministic ids) and hands it to `upsertDerivedCanvas`; a card the person moved keeps its place, a rename and what the canvas learned about the same file are carried over, an identical drawing is not written, and a canvas with a live run on a card is never redrawn. | The plan is the record: the same plan always gives the same canvas, and nobody wires ports by hand (FR-CMP-02); a redraw must not lose a person's arrangement, a probe's poster, or a run's card. | Reconciling card by card like `docs.buildCanvases` (the plan can change any slot); letting an agent add the cards. |
| Safe delete picks its neighbour among THIS project's canvases and is refused on a single-canvas project (`SINGLE_CANVAS`); the deleted canvas is never written again. | Cards must never merge into another project's canvas; a late save or settle must not re-create a deleted canvas. | The global index neighbour; resetting the store before the next open (the canvas would flash empty). |
| An open is ONE store write at `rev: 0`, after reading the document, the index and the metas in parallel. | A warm open of 400 cards paints in 60 ms and a cold one in 130 ms, with no save and no poster read after it. | Several store writes and awaited reads on the open path. |
| A canvas open shows a veil until two frames after `loadDoc`. | Opening a populated canvas is one long task; a loading screen beats a frozen picture. | No feedback. |

## Rules that must hold

- Every user-initiated card creation is a command on the bus (I12, I18); [commandGate.test.ts](../../tests/commandGate.test.ts) greps for a `.tsx` file calling a door body.
- Every door that adds or removes cards or arrows declares `structural: true`; on a canvas drawn from a plan only the plan builder (`withDerivedWrite`) changes the set of cards and arrows ([derivedCanvas.test.ts](../../tests/derivedCanvas.test.ts)).
- Every creator goes through `createNode`; no file but `createNode.ts` writes `width` / `height` for a declared type, `measured` or `handles` (invariant G; [nodeStandard.sizes.test.ts](../../tests/nodeStandard.sizes.test.ts) and its per-family siblings).
- One gesture = one snapshot at the door; settles, background patches, `runId` / `provider` stamps, box re-derivations and layout nudges never snapshot (I5, I19, corner case C5).
- No code writes a status word, a progress number or a live run id into a card; a card's live state is its run's; `lastRun`, `needsProbe` and `unreadable` are written only by the settle (and the load-time migration) — apart from a card's birth with `needsProbe: true` (a dropped file, a plan's file not read yet) and a carry that keeps a card's current outcome (undo / redo, a plan's redraw) (invariant S; [nodeStatus.characterization.test.ts](../../tests/nodeStatus.characterization.test.ts), [nodeStatus.lifecycle.test.ts](../../tests/nodeStatus.lifecycle.test.ts)).
- A run that names cards names the canvas captured at its start; its settle lands there, open or closed; a run's terminal move waits for its settle.
- A background writer never writes the store per card: it calls `queueNodePatch` with the canvas captured when its work started.
- Every load or save of a stored canvas runs inside `onCanvasLane`; a lane callback never awaits another lane call ([canvasLane.test.ts](../../tests/canvasLane.test.ts)).
- Cards carry handles, never bytes; events and commands carry handles; nothing `fetch()`es whole media to place a card (I11). A mirror is a reference (I16).
- Every id comes from `newId` (C18). A canvas has no cards until `openCanvas` → `loadDoc`; before that `canvasStore.id === null` and nothing autosaves (corner case C3, I6).
- Browser mode keeps working: drops give session files, the picker is a hidden `<input>`, the probe runs in the page (I1, I2).
- The probe queue is bounded; per-pointer-move store writes (`onNodesChange`) never snapshot or spam the hub (C9); `queuePending` never drops below 0 (C27).
- A saved-shape change bumps `SCHEMA_VERSION` with a migration and a test in the same commit; a migration restamps and normalizes, never rejects, and a stamp-only bump invents no fields (I7).
- Creation sites never spell a provider's type or model id; a plugin's rows in the canvas menu appear by `hasCommand` and read `commandTitle` (I15). An unknown type renders a data-preserving placeholder (I20).
- Arrows draw from declared geometry: never re-measure a card or remap the edges after a door, and never add a layout pass after a generation.
- The Studio's pool comes only from `ctx.media.pool()`, fed by `studio.poolChanged`, which the graph index announces; a plugin never emits that event.
- `document.body` never carries a class a component uses for itself; no component subscribes to `s.nodes` (read the graph index).

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src/canvas/createNode.ts](../../src/canvas/createNode.ts) | `createNode`, `withGeometry`, `normalizeNodes`, `stripDerived`, `handlesFor`, `rendersOnShell`, `rederiveChanged`, `withDataPatch` — the one geometry writer |
| [src/kernel/registry/nodeGeometry.ts](../../src/kernel/registry/nodeGeometry.ts), [src/kernel/protocol/nodeUi.ts](../../src/kernel/protocol/nodeUi.ts) | The pure size and port maths (`sizeFor`, `portLayout`, `sizeDeps`); the size rules of the card contract |
| [src/state/canvasStore.ts](../../src/state/canvasStore.ts) | The one store: `addGenNode`, `addTextNode`, `addAssetPlaceholders`, `mutate`, `updateNodeData`, `applyNodePatches`, `duplicateSelected`, `onConnect`, `snapshot` / `undo` / `redo`, `loadDoc` / `serialize`, `cascadeFrom`, `armGeometryRenormalize`, the `canvas.changed` subscription |
| [src/state/controller.ts](../../src/state/controller.ts) | `ingestFiles`, `importViaPicker`, `enqueueProbe` (the probe runs, the cache, the shared decode, the settle batch), `sweepUnprobed`, `SESSION_FILE_GONE`, the open path, `importCanvasDoc`, `deleteActiveCanvas`, `duplicateActiveCanvas` |
| [src/kernel/runs/nodeOutcome.ts](../../src/kernel/runs/nodeOutcome.ts), [src/state/nodeOutcomeSink.ts](../../src/state/nodeOutcomeSink.ts), [src/state/settleBatch.ts](../../src/state/settleBatch.ts) | The one terminal writer (`settleNodeRun`, `settleNodeRuns`, `patchNodeAnywhere`); the app sink (open store / stored document, `placeOnCanvas`); the per-frame settle batch |
| [src/state/patchQueue.ts](../../src/state/patchQueue.ts), [src/state/canvasLane.ts](../../src/state/canvasLane.ts), [src/state/outcomeCarry.ts](../../src/state/outcomeCarry.ts) | `queueNodePatch` and the frame rule; `onCanvasLane`; `carrySettled` for undo / redo |
| [src/state/canvasIndex.ts](../../src/state/canvasIndex.ts), [src/state/contentRev.ts](../../src/state/contentRev.ts), [src/state/saveScheduler.ts](../../src/state/saveScheduler.ts) | The graph index (and the `studio.poolChanged` announcer); the content-only `rev`; when a canvas is saved |
| [src/commands/defs/canvas.ts](../../src/commands/defs/canvas.ts) | `canvas.ingestFiles`, `importViaPicker`, `addGenerator`, `addTextNote`, `duplicateSelection`, `copySelection`, `pasteGraph`, `setNodeParams`, `undo`, `redo`, `connect` |
| [src/commands/defs/gen.ts](../../src/commands/defs/gen.ts) | `gen.run`, `newGeneratorFrom`, `addReferenceUploads`, `setFrameUpload`, `assignFrame`, `assignFrameFromSpec`, `spawnFrameGenerators`, `spawnIngredientGenerators`, `rerun` |
| [src/commands/defs/workspace.ts](../../src/commands/defs/workspace.ts) | `workspace.switchCanvas` … `deleteCanvas`, `exportCanvasJson`, `importCanvasJson` |
| [src/commands/defs/inspector.ts](../../src/commands/defs/inspector.ts) | `media.screenshot` |
| [src/commands/defs/bridges.ts](../../src/commands/defs/bridges.ts) | `docs.buildCanvases` |
| [src/commands/defs/nodes.ts](../../src/commands/defs/nodes.ts) | `nodes.describe` — how an agent learns the node types and ports before it connects |
| [src/canvas/flowHandlers.ts](../../src/canvas/flowHandlers.ts), [src/canvas/canvasMenus.ts](../../src/canvas/canvasMenus.ts) | The OS-drop handler (JSON vs media), the card-drop onto the strip or a sequence card; the right-click rows that open these doors |
| [src/canvas/nodeManifests.ts](../../src/canvas/nodeManifests.ts), [src/plugins/gen-kit/nodeTypes.ts](../../src/plugins/gen-kit/nodeTypes.ts), [src/plugins/python-models/nodeTypes.ts](../../src/plugins/python-models/nodeTypes.ts), [src/plugins/sequence-node/index.ts](../../src/plugins/sequence-node/index.ts) | The manifests: sizes, `defaults`, the `ui.dock` declarations (Text, Import; Image Gen, Video Gen; Transcribe) |
| [src/canvas/DockBar.tsx](../../src/canvas/DockBar.tsx), [src/canvas/dockItems.ts](../../src/canvas/dockItems.ts), [src/canvas/dockDrag.ts](../../src/canvas/dockDrag.ts) | The dock: manifest-declared items, the user's layout, the pointer-ghost drag |
| [src/canvas/clipboard.ts](../../src/canvas/clipboard.ts), [src/canvas/copyScopes.ts](../../src/canvas/copyScopes.ts), [src/canvas/mouseTracker.ts](../../src/canvas/mouseTracker.ts) | Copy (two readings), the paste chooser, `pasteGraph`; the pure scope arithmetic; the last mouse point |
| [src/canvas/spawnGens.ts](../../src/canvas/spawnGens.ts), [src/canvas/frameAssign.ts](../../src/canvas/frameAssign.ts) | Generators spawned from image cards; per-generator frame clones and slot eviction |
| [src/canvas/placeBeside.ts](../../src/canvas/placeBeside.ts) | `placeAssetBeside` — the one "beside the source" placement |
| [src/canvas/canvasJson.ts](../../src/canvas/canvasJson.ts) | `packCanvasJson` / `parseCanvasJson` / `looksLikeCanvasJson` |
| [src/canvas/autoLayout.ts](../../src/canvas/autoLayout.ts), [src/media/gridPlace.ts](../../src/media/gridPlace.ts) | The pure column, batch and grid maths and their gap constants |
| [src/canvas/edgeRules.ts](../../src/canvas/edgeRules.ts) | `resultEdge`, `refEdge`, `buildEdgeForConnection` — every edge a door makes |
| [src/canvas/rfInstance.ts](../../src/canvas/rfInstance.ts) | `getRf()` for screen → flow coordinates and camera moves |
| [src/plugins/gen-kit/genFeature.ts](../../src/plugins/gen-kit/genFeature.ts), [src/plugins/gen-kit/engine.ts](../../src/plugins/gen-kit/engine.ts) | `generateImages` / `generateVideos`, `insertBatch`, `batchPositions`, `resultBox`, `runBatchIntoCards` (the settle), `addRefUploads`, `setFrameUpload`, `placeGenAfter`, the `onEdgeCreated` listener; the run creation and settle-before-terminal |
| [src/plugins/library/canvasIn.ts](../../src/plugins/library/canvasIn.ts), [src/plugins/library/commands.ts](../../src/plugins/library/commands.ts), [src/plugins/library/LibraryPanel.tsx](../../src/plugins/library/LibraryPanel.tsx) | Library → canvas: `addItemToCanvas`, `specOfItem`, `placeScreenshotNode`; the `library.*` commands; the panel's double-click and menu |
| [src/plugins/library/canvasBridge.ts](../../src/plugins/library/canvasBridge.ts) | Canvas → Library: `sendToLibrary` (files a card and stamps `libraryItemId`; makes no card) |
| [src/plugins/prompts/canvasOut.ts](../../src/plugins/prompts/canvasOut.ts), [src/plugins/prompts/commands.ts](../../src/plugins/prompts/commands.ts) | `sendPromptImageToCanvas` and `prompts.sendImageToCanvas` |
| [src/docs/canvasBuilder.ts](../../src/docs/canvasBuilder.ts), [src/docs/DocsView.tsx](../../src/docs/DocsView.tsx) | The Documents build: specs, reconciliation (`reconcileUgc`, `reconcileBroll`), the live vs stored path; the button that dispatches it |
| [src/plugins/python-models/index.ts](../../src/plugins/python-models/index.ts), [src/plugins/python-models/commands.ts](../../src/plugins/python-models/commands.ts), [src/plugins/python-models/executor.ts](../../src/plugins/python-models/executor.ts), [src/plugins/python-models/transcript.ts](../../src/plugins/python-models/transcript.ts) | The `canvas.edgeCreated` listener; `py.addNode`, `py.insertAudioNode`, `py.extractAudio`, `py.transcribeVideos`; `transcribeExecutor`, `placeTranscript` / `placeTranscriptOn`; `mirrorMedia` |
| [src/plugins/sequence-node/commands.tsx](../../src/plugins/sequence-node/commands.tsx) | `seq.create`, `seq.new`, `seq.addTo`, `seq.setCurrent`, `seq.pickVideos`; `makeSequenceNode` |
| [src/plugins/google-flow-nodes/media.ts](../../src/plugins/google-flow-nodes/media.ts) | `flow.uploadMedia` (stamps the provider ref), `flow.downloadMedia` (a new card beside the source), `flow.pickDownload` |
| [src/media/screenshot.ts](../../src/media/screenshot.ts), [src/media/previewVideos.ts](../../src/media/previewVideos.ts) | `screenshotNode` and the registry of mounted preview `<video>`s |
| [src/media/probe.ts](../../src/media/probe.ts), [src/media/ingestQueue.ts](../../src/media/ingestQueue.ts), [src/kernel/media/probeCache.ts](../../src/kernel/media/probeCache.ts), [src/media/pictures.ts](../../src/media/pictures.ts) | `probeAndPoster`, the bounded queue, the probe cache and content poster keys, `storePicture` |
| [src/media/ensurePoster.ts](../../src/media/ensurePoster.ts), [src/media/repairPoster.ts](../../src/media/repairPoster.ts) | `proveVideoPoster`; the keys-only poster sweep armed on `canvas.opened` |
| [src/kernel/media/pool.ts](../../src/kernel/media/pool.ts) | `handleOf`, `isMediaReady`, `isMediaSettled`, `isReadyVideo` / `isReadyImage` / `isReadyAudio` |
| [src/kernel/runs/runRegistry.ts](../../src/kernel/runs/runRegistry.ts) | `createRun` (`nodeIds`, `canvasId`, lane, verb; `BUSY`), `started`, `activeForNode` |
| [src/kernel/events/work.ts](../../src/kernel/events/work.ts) | `workPending` — the synchronous busy counter stream |
| [src/kernel/registry/nodeTypes.ts](../../src/kernel/registry/nodeTypes.ts) | `defaultsFor`, `resolveNodeTypeId`, `capacityConflicts` (slot eviction), `describeNodeTypes` |
| [src/utils/ids.ts](../../src/utils/ids.ts), [src/kernel/protocol/ids.ts](../../src/kernel/protocol/ids.ts) | `newId` and the kernel's own prefixes |
| [src/types.ts](../../src/types.ts), [src/storage/migrations.ts](../../src/storage/migrations.ts) | `SCHEMA_VERSION`, every node data shape, `RunOutcomeFields`, `CanvasDoc`, `DroppedFile`; `migrateDoc` |
| [src/platform/platform.ts](../../src/platform/platform.ts), [src/utils/format.ts](../../src/utils/format.ts) | `listenForOsFileDrops`, `pickMediaFiles`, `filterMedia`, `toMediaSrc`, `statFile`; the media extension lists and `kindFromName` |
| [src/shortcuts/coreSurfaces.ts](../../src/shortcuts/coreSurfaces.ts), [src/shortcuts/keymap.ts](../../src/shortcuts/keymap.ts) | Ctrl+C / Ctrl+V (`pasteAt`) / Ctrl+D / Ctrl+Z as canvas-surface bindings and the rebindable actions behind them |
| [src/inspector/InspectorPanel.tsx](../../src/inspector/InspectorPanel.tsx) | The camera button that dispatches `media.screenshot` |
| [docs/handbook/command-catalog.md](../../docs/handbook/command-catalog.md), [docs/handbook/commands.md](../../docs/handbook/commands.md), [docs/handbook/node-types.md](../../docs/handbook/node-types.md) | Every command with its parameters; the classes that stay direct by design; the card contract and the factory |
| [tests/](../../tests/) | `nodeStandard.sizes` (and `.media`, `.gen`, `.py`, `.seq`, `.text`), `nodeGeometry.load`, `controller`, `patchQueue`, `nodeOutcome`, `nodeStatus.lifecycle`, `nodeStatus.characterization`, `canvasLane`, `genFeature`, `genFeature.characterization`, `gridPlace`, `copyScopes`, `spawnGens`, `canvasHistory`, `canvasRev`, `migrations`, `canvasEvents`, `dock.characterization`, `sequenceNode`, `pythonModels`, `commandGate`, `derivedCanvas` — the pins of the doors |

## Things that trip people up

- **You built a card by hand instead of calling `createNode`.** It has no declared box or handles, so React Flow measures it, its arrows may not draw while it is culled, and the sizes grep fails. Use `createNode(type, pos, data)` and write it through the store.
- **You wrote a size into a creator.** The manifest decides the box; the store re-derives it on the next `mutate` anyway, and the grep fails. Change the manifest's `ui.size` if the card should be another size.
- **You built an `asset` card for a file and skipped `enqueueProbe`.** The card stays `needsProbe` until the next open's sweep reads it. Create cards with `addAssetPlaceholders`, announce `workPending(+n, "ingest")`, then hand the result to `enqueueProbe`.
- **You wrote `status: "ready"` (or any status word) into a card.** No reader looks at it, the status gate fails, and the next load's migration does not touch it either (from v13 on it is just data). Readiness is `isMediaReady` (a handle, no `needsProbe`, not `unreadable`); a live state is a run.
- **Your background writer called `updateNodeData`.** It wrote the store once per card and could land on the wrong canvas after a switch. Use `queueNodePatch` with the canvas id captured when the work STARTED; for a run's outcome, use the settle.
- **Your run's settle used the open canvas at settle time.** Capture the canvas when the run starts (`RunHandle.canvasId`, the `canvasId` on `createRun`); the settle routes to it, open or closed.
- **Your new door works on every canvas but the plan's.** It answers `DERIVED_CANVAS` there by design if it declares `structural: true` — and it must, when it adds or removes cards or arrows; without the flag the canvas store's backstop throws the same error after your body already took its undo snapshot.
- **Your new door calls a store function from a `.tsx` file.** [commandGate.test.ts](../../tests/commandGate.test.ts) fails. Register a command (`reg(bus, { name, title, description, params, undo, availableWhen, agentVisible }, handler)`) and dispatch it; `undo: "internal"` when the body snapshots, `"none"` when it never does.
- **You call `updateNodeInternals` or remap the edges after adding cards.** There is nothing to fix: declared handles draw the arrows on the first frame. A re-measure would re-measure culled cards; leave it out.
- **Two undo steps for one gesture.** You called a self-snapshotting action (`addGenNode`, `addAssetPlaceholders`) AND `snapshot()` yourself, or `mutate(fn)` without `{ snapshot: false }` for a follow-up write. The development bus warns (`noteSnapshot`).
- **Ctrl+Z after a reference upload leaves the old references where the column moved them.** In `addRefUploads` the repositioning write runs before the placeholders' snapshot on purpose (a layout nudge is a background change).
- **A lane callback that awaits `saveNow`, `switchToCanvas` or a settle.** The lane is one promise chain; the callback waits for itself forever. Do the waiting outside the lane.
- **`canvasBridge.ts` goes canvas → Library**, not the other way round. Library → canvas is `canvasIn.ts` (`library.addItemToCanvas`).
- **`gen.newGeneratorFrom` has no button.** The mouse door for "a generator from this image" is the card menu's *→ Video gen …* / *→ Image gen …* rows (`spawnGens`).
- **Paste and duplicate differ on `genId` / `batchId`.** Paste remaps `genId` (or drops it) and drops `batchId`; duplicate keeps both.
- **The in-app clipboard is not the OS clipboard.** Ctrl+C on the canvas fills a module variable; nothing reaches other apps.
- **A closed canvas edited by `docs.buildCanvases` or safe delete cannot be undone**, and opening a canvas clears the history anyway.
- **A canvas JSON file carried to another machine shows generated cards with their bytes missing.** The file points at this machine's blob store; only path-backed uploads travel.
- **Session files (browser drops) never hit the probe cache, cannot be sent to a transcriber's worker, and read "This session's file is gone" after a reload** — their bytes exist only as a session URL.
- **The screenshot says NOT_READY.** Open the clip in the Inspector or fullscreen first: the command takes the frame the mounted preview shows and refuses to guess a time.
- **Never add a layout pass after a generation.** Results go where `batchPositions` puts them; there is no Rearrange pass, by decision.
- **Windows drops report physical pixels.** `listenForOsFileDrops` divides by `devicePixelRatio`; a new drop listener must too.
- **Audio files dropped from Explorer are ignored.** `filterMedia` keeps what `kindFromName` recognises (video and image extensions); sound reaches the canvas through the Library or as an Audio card made from a video.

## Terms for the glossary

- **card / node** — one item on the canvas, `{ id, type, position, data, width, height }`; the user says card, the code says node.
- **door (doorway)** — a user gesture or command that ends with a new card on the canvas.
- **`createNode`** — the one factory: a card from its manifest, with the manifest's defaults and its declared box and handles.
- **size rule** — a manifest's `ui.size`: `fixed`, `buckets`, `switch`, `width` or `auto`.
- **common tail** — what every door shares once the store is written: the index, the drawing, the save scheduler, the events.
- **`needsProbe`** — the media fact "this card's file has not been read yet".
- **`unreadable`** — the media fact "this card's file could not be read".
- **`lastRun`** — how a card's last run ended, written only by the settle.
- **settle** — writing a run's outcome and the facts it produced into its cards, on the canvas the run started on.
- **settle batch** — the per-frame grouping that makes a frame's probe settles one writer call per canvas.
- **probe** — read a media file's size and duration and grab one frame, off-screen.
- **probe cache** — `{ meta, posterKey }` by `path + size + mtime`, so a file is decoded once.
- **ingest queue** — the bounded pool (`IngestQueue(2)`) that runs probes two at a time.
- **poster / poster key** — a card's thumbnail picture in the blob store and the key that names it.
- **content poster key** — `poster:h:<hash>`, a poster shared by every card of one file.
- **MediaHandle** — where a card's bytes live (blob key, file path or session URL), never the bytes.
- **session (ephemeral) file** — a browser-mode drop whose `blob:` URL dies with the session.
- **snapshot** — a deep copy of `{ nodes, edges }` taken before a user action so Ctrl+Z can restore it.
- **background patch** — a store write with no snapshot, merged per frame by the patch queue (`queueNodePatch`).
- **canvas lane** — the one promise chain every load and save of a stored canvas runs inside.
- **`rev`** — the store counter that goes up once per content change; the save scheduler watches it.
- **batch** — the result cards of one Run click; one provider job and one run; they share a `batchId`.
- **`seq`** — a result card's stable creation number (layout never trusts array order).
- **frame slot** — a video generator's `frameFirst` / `frameLast` input; holds one image.
- **frameClone** — a per-generator duplicate of a frame image made by a frame assignment.
- **provider ref** — `data.provider { id, mediaId, projectId?, tileId? }`, the provider's identity of a card's media.
- **copy scope** — what Ctrl+C takes: `nodes`, `upstream`, or `upstream+results`.
- **`placeAssetBeside`** — the placement that puts a new card right of its source in the same band.
- **`cascadeFrom`** — the placement that nudges a card down-right until it stops covering another card's corner.
- **`CanvasDoc`** — the saved shape of a canvas, stamped with `SCHEMA_VERSION`.
- **structural command** — a command that adds or removes cards or arrows (`structural: true`); refused with `DERIVED_CANVAS` on a canvas drawn from a plan.
- **`migrateDoc`** — the load-time funnel that restamps and normalizes an older `CanvasDoc`.
- **mirrorMedia** — the Audio card's copy of its video's media fields: a reference to the same bytes.
- **Captions card** — the `py.transcript` card a Transcribe run places: words, cues and the `.srt` path, not a video.
- **text label** — the `text` card: free handwritten text, no frame, no header, no ports; born through `canvas.addTextNote`.
- **sequence card** — a `seq.sequence` card whose `data.sequenceId` names a Studio timeline document.
