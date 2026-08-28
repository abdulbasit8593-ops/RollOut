# Chapter 10 — Generation features: batches, references and frame slots, piles, pick/curate, like, the + button, and Rearrange

> **Files covered:** [src/gen/genFeature.ts](../../src/gen/genFeature.ts) · [src/gen/imageGenFeature.ts](../../src/gen/imageGenFeature.ts) · [src/gen/batchOps.ts](../../src/gen/batchOps.ts) · [src/canvas/autoLayout.ts](../../src/canvas/autoLayout.ts) · [src/canvas/stackInfo.ts](../../src/canvas/stackInfo.ts) · [src/canvas/spawnGens.ts](../../src/canvas/spawnGens.ts) · [src/canvas/nodes/ImageGenNode.tsx](../../src/canvas/nodes/ImageGenNode.tsx) · [src/canvas/nodes/VideoGenNode.tsx](../../src/canvas/nodes/VideoGenNode.tsx) · [src/canvas/nodes/GenImageNode.tsx](../../src/canvas/nodes/GenImageNode.tsx) · [src/canvas/nodes/GenVideoNode.tsx](../../src/canvas/nodes/GenVideoNode.tsx) · [src/canvas/nodes/GenNode.tsx](../../src/canvas/nodes/GenNode.tsx) · [src/canvas/nodes/PlusButton.tsx](../../src/canvas/nodes/PlusButton.tsx) · [src/canvas/CanvasActions.tsx](../../src/canvas/CanvasActions.tsx) · [src/canvas/edgeRules.ts](../../src/canvas/edgeRules.ts) · tests: [genFeature.test.ts](../../tests/genFeature.test.ts), [imageGenFeature.test.ts](../../tests/imageGenFeature.test.ts), [videoGen.test.ts](../../tests/videoGen.test.ts), [batchOps.test.ts](../../tests/batchOps.test.ts), [autoLayout.test.ts](../../tests/autoLayout.test.ts)
> **Read this after:** chapters 04 (store/controller), 05 (canvas, nodes, edges), 09 (generation engine)   **Time to read:** ~60 min

---

## 1. What this part is for (plain words)

When you press **Run** on a generator card, something has to decide *how many* result cards to make, *where* to put them, *what to write on them while they load*, and *what to do when the picture or clip comes back*. When you click the check mark on one result, something has to grey out the others and stack them into a neat pile. When you drag an image onto a generator's blue input, something has to slide that image into a tidy column on the generator's left. When you press **Rearrange**, something has to compute a clean layout for everything and slide the cards there smoothly.

All of that "something" is this chapter. One file, [genFeature.ts](../../src/gen/genFeature.ts), is the brain: the node components (the visible cards) only draw things and call into it. The pure geometry lives in [autoLayout.ts](../../src/canvas/autoLayout.ts). Everything else here is either a card that calls the brain, a small helper, or the tests that pin the behaviour down.

---

## 2. Words you need to know first

- **Generator** — a card where you type a prompt and press Run. Two kinds: an **image generator** (node type `imageGen`) and a **video generator** (node type `videoGen`).
- **Result / result card** — a card produced by a generator. Node type `genImage` (a generated image) or `genVideo` (a generated video). In code these two types are called `RESULT_KINDS` ([genFeature.ts:68](../../src/gen/genFeature.ts#L68)).
- **Batch** — the group of result cards made by ONE Run click. `batch` is also the setting "how many per run" (1 to 4). Each Run stamps its cards with the same `batchId`.
- **Reference** — a media card (an uploaded image/video or a generated one) that feeds a generator through a **ref edge**. Two flavours: an **ingredient** (goes into the generator's single blue input; many allowed) and a **frame slot** (video generators in Frames mode have two fixed slots: **first frame** and **last frame**, one image each).
- **Edge** — a line between two nodes. React Flow (the canvas library, chapter 05) draws it. Every edge here carries a small data object, `FlowEdgeData` ([types.ts:103](../../src/types.ts#L103)): `kind` (`ref` / `result` / `link` / `note`), `slot` (`first` / `last` for frame slots), `deletable`, `tone` (`normal` / `accent` / `dim`), `countLabel` (the "× N" number on a pile's one visible edge).
- **Handle** — a small dot on a node that an edge can attach to. React Flow names them by id: `ref`, `frameFirst`, `frameLast`, `in`, `out`, `note`.
- **Pile / stack** — several cards collapsed into a cascade (each card offset 14 px down-right from the one under it) so they take one slot. A piled card has `data.stacked = true`. Only the top card of a pile shows the count badge; only one edge of the pile stays visible and carries `countLabel`.
- **Pick / curate** — clicking the check (✓) on a result sets `data.picked = true`. The picked cards keep full slots in an accent column; the others become **dimmed** (`data.dimmed = true`, greyed) and pile up.
- **Like (♥)** — `data.liked = true` on any media card. A liked card never piles up; it keeps a full slot.
- **Keep set** — the cards in a batch that keep a full slot: picked, liked, still generating, or **consumed** (feeding another generator). Everything else is the **rest**, which may pile.
- **Store** — one JavaScript object holding the app's data plus functions to change it (the library is **zustand**). The canvas store is `canvasStore` ([canvasStore.ts](../../src/state/canvasStore.ts), chapter 04). React components **subscribe** to a slice of it with the hook `useCanvas(selector)` and re-render only when that slice changes.
- **`mutate`** — the store's generic "change nodes and edges" function ([canvasStore.ts:152](../../src/state/canvasStore.ts#L152)). By default it first takes an **undo snapshot** (a deep copy of nodes+edges pushed onto the `past` list). Pass `{ snapshot: false }` to skip that (for background changes).
- **`updateNodeData`** — patch one node's `data` object with no undo snapshot ([canvasStore.ts:158](../../src/state/canvasStore.ts#L158)).
- **Snapshot** — here, an undo checkpoint. "This change is one undo step" means exactly one snapshot was taken before it.
- **Hook** — a React function starting with `use…` that lets a component remember state or subscribe to a store.
- **Selector** — the small function you pass to `useCanvas(...)` that picks the piece of the store you want.
- **Pure function** — a function whose output depends only on its inputs and that changes nothing outside itself. Easy to test. [autoLayout.ts](../../src/canvas/autoLayout.ts) is all pure functions.
- **Async / await** — JavaScript's way of waiting for slow work (a network call, a file read) without freezing the screen. A function marked `async` returns a **Promise** (an "I owe you a value later").
- **Microtask** — a tiny piece of work JavaScript runs *right after* the current function finishes, before anything else. `queueMicrotask(fn)` schedules one.
- **Blob** — a bag of raw bytes (an image file's bytes, a video file's bytes) held in memory.
- **Object URL** — a temporary `blob:…` address the browser gives you for a Blob so an `<img>` or `<video>` tag can show it.
- **Poster** — a small still image used as a card's thumbnail. For generated videos, the engine returns a poster Blob next to the clip Blob.
- **IndexedDB** — the browser's built-in database for storing big things (Blobs) on disk. `getStorage().setPoster(key, blob)` writes a Blob under a string key (chapter 04).
- **Probe** — reading a media file to learn its width/height/duration and make a poster (chapter 08). `enqueueProbe(created)` queues that work.
- **Hydrate** — fill in a placeholder node's missing data once the slow work is done (e.g. after a probe).
- **LOD (level of detail)** — when you zoom far out, cards stop drawing their pictures and become flat coloured rectangles. The boolean comes from `LodContext` ([LodContext.tsx](../../src/canvas/LodContext.tsx)).
- **Tween** — an animation that moves a number smoothly from a start value to an end value over a duration, calling your function on every frame. The library used is **GSAP** (`gsap.to(...)`).
- **rfInstance** — a module-level handle to React Flow's control object so non-React code can move the camera ([rfInstance.ts](../../src/canvas/rfInstance.ts)).
- **Measured size** — React Flow measures each node's real pixel size after it renders and stores it as `node.measured.width/height`. The helpers `w()`/`h()` prefer that, then `node.width/height`, then a fallback number.
- **Seq** — a creation counter stamped into each result's `data.seq` so ordering never depends on the array position (piles reorder the array).
- **Terminal** — the app's log drawer (chapter 09). `term.info("gen", …)` writes a line there.
- **zIndex** — a number on a node that says which box paints on top when two overlap (bigger = on top). This chapter keeps it at `0` on purpose and uses array order instead (see §5.1).
- **Toast** — a small message that pops up at the bottom of the screen for a few seconds and then disappears (`useApp.getState().toast("…")`, chapter 06).
- **`memo`** — React's `memo(Component)` wraps a component so it re-renders only when its props change, not every time its parent does. Every card here is exported as `memo(...)`.
- **`useShallow`** — a zustand helper: when a selector builds a *new* array or object on every call, `useShallow` compares its *contents* instead of its identity, so React does not think something changed on every check (otherwise it re-renders forever — "Maximum update depth exceeded").
- **`prefers-reduced-motion`** — an operating-system accessibility setting ("animate less") that the browser exposes to CSS/JS; Rearrange skips its animation when it is on.
- **Idempotent** — doing something twice gives the same result as doing it once. Rearrange is tested to be idempotent (clicking it again moves nothing).
- **Node (the runtime) / `fake-indexeddb`** — the tests run in Node (JavaScript outside a browser, no `document`, no object URLs); `fake-indexeddb` is a small library that imitates IndexedDB in memory so the storage code can run there.

---

## 3. The big picture

```text
                 USER CLICKS / DRAGS (React components — they only draw and call in)
 ┌──────────────────┐ ┌──────────────────┐ ┌───────────────────┐ ┌────────────────┐ ┌──────────────────┐
 │ ImageGenNode.tsx │ │ VideoGenNode.tsx │ │ GenImageNode.tsx  │ │ FlowCanvas.tsx │ │ CanvasActions.tsx│
 │ Run · blue input │ │ Run · slots ·    │ │ GenVideoNode.tsx  │ │ node click,    │ │ "Rearrange"      │
 │ refs chip · pill │ │ mode · duration  │ │ ✓ pick · ♥ like   │ │ right-click,   │ │ button           │
 └────────┬─────────┘ └────────┬─────────┘ └─────────┬─────────┘ │ batch menus    │ └────────┬─────────┘
          │                    │                     │           └───────┬────────┘          │
          ▼                    ▼                     ▼                   ▼                   ▼
 ┌────────────────────────────────────────────────────────────────────────────────────────────────────┐
 │                         src/gen/genFeature.ts  — THE BRAIN (feature functions)                     │
 │  generateImages / generateVideos     addRefUploads / setFrameUpload     togglePick / curateBatch    │
 │  toggleLike   expandRefs / collapseRefs   expandBatch / recollapseBatch / deleteUnpicked            │
 │  expandStackFor   newGenFromImage / newVideoFromMedia   onEdgeCreated listener   rearrange           │
 └───────┬───────────────────────┬──────────────────────────┬────────────────────────┬─────────────────┘
         │ reads settings,       │ WHERE? (pure math)       │ edges                  │ pixels
         │ writes nodes/edges    ▼                          ▼                        ▼
         ▼              ┌────────────────┐        ┌──────────────────┐     ┌──────────────────────┐
 ┌──────────────┐       │ autoLayout.ts  │        │ edgeRules.ts     │     │ gen/engine.ts (ch 09)│
 │ canvasStore  │       │ columnLayout   │        │ resultEdge       │     │ generateImage/Video  │
 │ mutate /     │       │ stackLayout    │        │ refEdge          │     │ → Blob + poster      │
 │ updateNode-  │       │ batchColumnX   │        │ isValidConnection│     └──────────┬───────────┘
 │ Data /       │       │ keepPileColumn │        │ buildEdgeFor…    │                │ bytes
 │ snapshot     │       └────────────────┘        └──────────────────┘                ▼
 └──────┬───────┘                                                         ┌──────────────────────┐
        │ store changes → React re-renders the cards                      │ storage.setPoster    │
        ▼                                                                 │ (IndexedDB, ch 04)   │
 ┌────────────────────────┐   useStackInfo (stackInfo.ts) answers          │ primePosterUrl       │
 │ cards redraw: dimmed,  │   "am I in a pile / on top / how many?"        │ (object URL cache)   │
 │ stacked, picked, ♥,    │   FlowEdge.tsx draws tone / × N / First frame  └──────────────────────┘
 │ Queued/Generating/Ready│
 └────────────────────────┘
```

Walk through it left to right. The **components** (top row) are dumb in the best sense: a card renders what is in its `data`, and when you click something it calls one function in [genFeature.ts](../../src/gen/genFeature.ts). That file owns every *decision*: how many cards, which are picked, which pile, which edges hide. To decide **where** cards go, it calls the pure functions in [autoLayout.ts](../../src/canvas/autoLayout.ts) (which never touch the store — [autoLayout.ts:1-5](../../src/canvas/autoLayout.ts#L1-L5)). To make edges it calls [edgeRules.ts](../../src/canvas/edgeRules.ts). To get pixels it calls the engine (chapter 09), then saves the bytes to storage and patches the card's `data.status`. Every change goes through `canvasStore.mutate` / `updateNodeData`, so React Flow redraws, undo/redo sees it (when a snapshot was taken), and autosave sees the `rev` bump (chapter 04).

**The analogy:** think of a photo studio. The **components** are the customers at the counter: they can say "run", "I pick this one", "tidy up". The **brain** ([genFeature.ts](../../src/gen/genFeature.ts)) is the studio manager who actually arranges the prints on the wall, decides which prints go in the drawer (pile) and which stay up, and orders new prints from the lab. [autoLayout.ts](../../src/canvas/autoLayout.ts) is the manager's tape measure: it only answers "if I have these sizes, where do they go?" The **engine** is the lab that develops the photos. The **store** is the wall itself — the one place everything hangs — and undo is a photo of the wall taken before each rearrangement.

---

## 4. Step by step: what happens when… (the traces)

All traces below use one setup unless said otherwise: a fresh image generator at position `(0, 0)`. `addGenNode` gives it `width: 380` and no height ([canvasStore.ts:196-211](../../src/state/canvasStore.ts#L196-L211)), so `genGeometry` ([genFeature.ts:95-101](../../src/gen/genFeature.ts#L95-L101)) computes `left = 0`, `right = 380`, `centerY = 0 + 240/2 = 120` (the fallback `GEN_H = 240`, [genFeature.ts:93](../../src/gen/genFeature.ts#L93)). Default aspect is `9:16`, whose card size is `176 × 313` ([models.ts:57](../../src/gen/models.ts#L57)).

### 4.1 Life of a Run click on an image generator (batch = 3)

1. You click **Run** on the card. [ImageGenNode.tsx:127](../../src/canvas/nodes/ImageGenNode.tsx#L127) calls `generateImages(id)`. (The "Run all (N)" right-click item does the same per generator — [FlowCanvas.tsx:196-205](../../src/canvas/FlowCanvas.tsx#L196-L205).)
2. `generateImages` ([genFeature.ts:190-254](../../src/gen/genFeature.ts#L190-L254)) reads the generator's settings from its `data`: `model`, `aspect`, `batch`, `prompt` (lines 193-197), each with a default from [models.ts](../../src/gen/models.ts).
3. `batchPositions(gen, 3, card)` ([genFeature.ts:177-186](../../src/gen/genFeature.ts#L177-L186)):
   - `batchIndex = batchesOf(gen.id).length` = 0 for the first run.
   - `colX = batchColumnX(380, 0, 176)` = `380 + RESULT_GAP_X(120) + 0` = **500** ([autoLayout.ts:48-50](../../src/canvas/autoLayout.ts#L48-L50)).
   - `columnLayout([176×313 ×3], centerY 120, { leftEdgeX: 500 })` ([autoLayout.ts:24-37](../../src/canvas/autoLayout.ts#L24-L37)): total height = 3·313 + 2·26 = 991; first y = 120 − 991/2 = −375.5. Positions: **(500, −375.5), (500, −36.5), (500, 302.5)**. The column is centred on the generator's middle.
4. A new `batchId = newId("batch")` is made (line 201) and a terminal line is written: `run: 3× image — nano-banana-2 · 9:16 — "…"` (line 202).
5. Three nodes are built (lines 203-215), each `type: "genImage"` with `data = { status: "queued", genId, batchId, prompt, model, aspect, name, picked: false }` and `width/height` = the card size. `name` comes from `resultName` ([genFeature.ts:151-155](../../src/gen/genFeature.ts#L151-L155)): the first 26 characters of the prompt, or `image 1`, or — for generators built by the Documents pipeline, which carry `label`/`lineText` — `"P1-L1 - First, apples."`.
6. `insertBatch(genId, created)` ([genFeature.ts:166-175](../../src/gen/genFeature.ts#L166-L175)): stamps each node's `data.seq` with `nextSeq()` (lines 157-163, always one above the largest seq on the canvas), builds a `resultEdge(genId, n.id)` per card ([edgeRules.ts:90-101](../../src/canvas/edgeRules.ts#L90-L101): `kind: "result"`, **`deletable: false`**, from handle `out` to handle `in`), and does **one `mutate` with the default snapshot** → **this is one undo step**. Then it asks React Flow to re-validate edges next frame (`refreshEdges`, line 173 — a workaround for React Flow v12 dropping edges created in the same tick as their nodes, [canvasStore.ts:97-100](../../src/state/canvasStore.ts#L97-L100)) and bumps `queuePending` by 3 so the status bar shows "processing 3…" ([StatusBar.tsx:14](../../src/canvas/StatusBar.tsx#L14)).
7. **React re-renders.** Each card shows the **Queued** face ([GenImageNode.tsx:44-49](../../src/canvas/nodes/GenImageNode.tsx#L44-L49)) — a clock icon and the model name.
8. **Async part.** For each card a job starts (lines 218-248): `await generateImage({ prompt, model, aspect, seed, label, onStatus })` (chapter 09 owns the engine and its queue). `seed = Date.now() % 100000 + i * 977` so sibling cards differ.
   - When the job actually starts, `onStatus("generating")` fires and the card is patched `status: "generating"` via `updateNodeData` (lines 226-228, **no snapshot**) → the card shows the spinner face ([GenImageNode.tsx:50-55](../../src/canvas/nodes/GenImageNode.tsx#L50-L55)).
   - On success: `blobKey = "genimg:" + n.id` (line 230); `await getStorage().setPoster(blobKey, result.blob)` writes the bytes to IndexedDB (line 231); `primePosterUrl(blobKey, result.blob)` puts an object URL in the session cache so the card can show it without a storage round-trip (line 232, [posterUrls.ts:41-45](../../src/media/posterUrls.ts#L41-L45)); then `updateNodeData(n.id, { status: "ready", blobKey, width, height, avgColor })` (lines 233-239). The card's `usePosterUrl(d.blobKey)` ([GenImageNode.tsx:27](../../src/canvas/nodes/GenImageNode.tsx#L27)) resolves and the `<img>` appears with the `generated` flag.
   - On failure: `updateNodeData(n.id, { status: "failed", error: errorParts(err).message })` (line 244) — the card shows the red **Failed** face with the reason ([GenImageNode.tsx:56-61](../../src/canvas/nodes/GenImageNode.tsx#L56-L61)). The comment at lines 241-243 explains why the message is the same short code-prefixed text the terminal shows.
   - `finally`: `bumpQueue(-1)` (line 246).
9. When **all** jobs settle (success or failure), `rearrange([genId])` runs (lines 249-252) — "generations tidy themselves". With `{ instant: true }` (tests) the function awaits this; otherwise it returns right after step 6 and the rest happens in the background.

What is undoable: step 6 only (the insert of three queued cards + edges). Status/blob patches are not snapshotted (by design — see the history model comment at [canvasStore.ts:6-9](../../src/state/canvasStore.ts#L6-L9)). The final `rearrange` takes its own snapshot (see 4.12).

**Second Run** → `batchIndex = 1` → `colX = 380 + 120 + 1·(176 + 96) = 772`: a new column to the right, never on top of the first. The test "a second run forms a new batch column further right" ([genFeature.test.ts:67-77](../../tests/genFeature.test.ts#L67-L77)) asserts exactly this.

### 4.2 Life of a Run click on a video generator

Same shape, different fields ([genFeature.ts:256-324](../../src/gen/genFeature.ts#L256-L324)):

- Settings read: `videoModel` (default `veo-3-1`), `durationSec` (default 8), `batch`, `prompt`, `aspect` (default `9:16`), `mode` (default `frames`) — lines 260-269.
- Result nodes are `type: "genVideo"` with `data = { status: "queued", genId, batchId, prompt, videoModel, durationSec, name, picked: false }` (lines 270-282).
- The engine call is `generateVideo({ prompt, model, durationSec, aspect, mode, seed, label, onStatus })` (lines 287-298) and the result has **two** Blobs: the clip and a poster.
- Two keys are stored: `blobKey = "genvid:" + n.id` and `posterKey = "poster:" + blobKey` (lines 299-300); both are written to storage and primed (lines 301-304); the card gets `status: "ready", blobKey, posterKey, width, height, avgColor` (lines 305-312).
- [GenVideoNode.tsx](../../src/canvas/nodes/GenVideoNode.tsx) shows the poster (`usePosterUrl(d.posterKey)`, line 22) and, while hovered, mounts a muted looping `<video>` from `usePosterUrl(d.blobKey)` (lines 23, 74-75). Only the hovered card ever mounts a `<video>` (the "one decoder" rule, header comment lines 1-6).

The test [videoGen.test.ts:44-64](../../tests/videoGen.test.ts#L44-L64) asserts: N cards, `status: "ready"`, `durationSec` carried, both keys present, result edges non-deletable.

### 4.3 Life of a pick (✓ Select) — curateBatch

Setup: one batch of 4 (9:16 cards at `colX = 500`).

1. You click the ✓ on the first card. [GenImageNode.tsx:98-110](../../src/canvas/nodes/GenImageNode.tsx#L98-L110) calls `togglePick(id)` (the video card does the same at [GenVideoNode.tsx:111-123](../../src/canvas/nodes/GenVideoNode.tsx#L111-L123); the right panel and node editor also expose a "Pick" button — [RightPanel.tsx:369](../../src/panels/RightPanel.tsx#L369), [NodeEditor.tsx:201](../../src/canvas/NodeEditor.tsx#L201)).
2. `togglePick` ([genFeature.ts:684-690](../../src/gen/genFeature.ts#L684-L690)) flips `data.picked` with `updateNodeData` (**no snapshot**) and calls `curateBatch(genId, batchId)` (default `expandUnpicked = false`).
3. `curateBatch` ([genFeature.ts:584-675](../../src/gen/genFeature.ts#L584-L675)):
   - Finds the batch's members (sorted by `seq`) and the batch index → `colX` again (lines 587-594).
   - Builds `consumedIds`: members that are the *source* of a ref edge whose target still exists — i.e. results feeding another generator (lines 598-602).
   - `isKeep(m)` = picked **or** liked **or** consumed **or** `status === "generating"` (lines 603-607). `anyPicked` = any member picked (line 608).
   - `keeps = [first]`, `rest = [3 others]`; `collapseThem = !expandUnpicked && rest.length >= 2` → **true** (line 612; "piles need at least two cards").
   - Positions (lines 621-627): `keepPileColumn([176×313], pileTop 176×313, centerY 120, { leftEdgeX: 500 })` ([autoLayout.ts:57-69](../../src/canvas/autoLayout.ts#L57-L69)) lays out **two** slots (the keep + the pile's one slot): total = 313+26+313 = 652, first y = 120 − 326 = −206 → keep at **(500, −206)**, `pileAnchor` = **(500, 133)**. `stackLayout(3, pileAnchor)` ([autoLayout.ts:40-45](../../src/canvas/autoLayout.ts#L40-L45)) → **(500,133), (514,147), (528,161)**. Because the pile occupies a real slot in the same column, the keep card and the pile can never overlap — that is the whole point of `keepPileColumn` (its comment, lines 52-56).
   - One `mutate` with `{ snapshot: false }` (lines 634-674) writes: for every member `position`, `zIndex: 0`, `data.stacked` (true for the rest), `data.dimmed = anyPicked && !picked && !liked && !consumed` (line 647); the nodes array is reordered with `raiseInArray` so pile members are **last** (line 653 — later in the array paints on top; this is how the cascade shows without touching `zIndex`, see [genFeature.ts:443-446](../../src/gen/genFeature.ts#L443-L446)); and every result edge of this batch gets `hidden` (true for pile members except the top one), `data.tone` (picked → `accent`; liked/consumed-but-unpicked → `normal`; otherwise `dim` when something is picked — line 666 and `toneFor` at lines 572-575) and `data.countLabel = 3` on the top pile edge only (line 667).
4. **React re-renders.** The picked card is full size with an orange ✓ (`.select-btn.picked`, [styles.css:452](../../src/styles.css#L452)); the three others are greyed (`.genimg-wrap.dimmed`, [styles.css:441](../../src/styles.css#L441)) and cascaded; [FlowEdge.tsx](../../src/canvas/edges/FlowEdge.tsx) draws the accent edge thicker in `#e8762c` (`TONE_STROKE` line 14, width line 89), the dim edges in `#363b49` (line 15), hides the hidden ones, and paints "× 3" on the visible pile edge (lines 112-121).

Nothing in this trace is an undo step (no snapshot anywhere). The test "picking one image dims + stacks the rest and re-tones the edges" ([genFeature.test.ts:81-109](../../tests/genFeature.test.ts#L81-L109)) pins every bullet above.

### 4.4 Life of a click on a pile, or on a dimmed card

Clicks are handled **centrally** in [FlowCanvas.tsx:333-348](../../src/canvas/FlowCanvas.tsx#L333-L348) so every card type agrees (the card components' header comments say so too):

- Click a card with `data.stacked` → `expandStackFor(nodeId)` ([genFeature.ts:716-731](../../src/gen/genFeature.ts#L716-L731)). If the node has a ref edge that is hidden or carries a `countLabel`, it is in a **reference pile** → `expandRefs(targetGen)`. Otherwise, if it is a result → `expandBatch(genId, batchId)` = `curateBatch(…, true)`: the pile spreads back into a full column, **still dimmed** (the test at [genFeature.test.ts:111-130](../../tests/genFeature.test.ts#L111-L130) checks `stacked=false` for all and `dimmed` count = 2).
- Click a card with `data.dimmed` (a result that is expanded but not picked) → `recollapseBatch(genId, batchId)` = `curateBatch(…, false)`: the pile re-forms.
- Right-click a stacked card → context menu "Expand pile", and, if it is a dimmed result, "Delete unselected" ([FlowCanvas.tsx:360-366](../../src/canvas/FlowCanvas.tsx#L360-L366)).

### 4.5 Life of "Delete unselected"

`deleteUnpicked(genId, batchId)` ([genFeature.ts:700-713](../../src/gen/genFeature.ts#L700-L713)): collects every member with `!picked` (**note: liked or consumed members are not protected here — only `picked` is checked**), removes those nodes and every edge touching them with **one default `mutate` → one undo step**, toasts "Deleted N unselected", then re-runs `curateBatch` so the survivor column is re-laid. Test: [genFeature.test.ts:127-129](../../tests/genFeature.test.ts#L127-L129).

### 4.6 Life of a reference upload (click the blue input)

1. You click the blue handle on an image generator ([ImageGenNode.tsx:206-218](../../src/canvas/nodes/ImageGenNode.tsx#L206-L218)) or on a video generator in **Ingredients** mode ([VideoGenNode.tsx:272-286](../../src/canvas/nodes/VideoGenNode.tsx#L272-L286)). Both call `addRefUploads(id)`.
2. `addRefUploads` ([genFeature.ts:473-532](../../src/gen/genFeature.ts#L473-L532)):
   - `allowedRefKinds(gen)` (lines 464-470): image generators take images only; video generators take images, plus videos **only if** `videoRefsAllowed(videoModel, mode)` = `omni-flash` **and** `ingredients` ([models.ts:128-130](../../src/gen/models.ts#L128-L130)).
   - `await pickMediaFiles()` opens the OS file picker (chapter 03/07). Files of the wrong kind are dropped with a toast like "2 non-image files skipped (images only here)" (lines 477-486).
   - It computes the **whole** expanded left column: existing left-column nodes (`leftColumnNodes` = frame-slot sources first, then ingredients, [genFeature.ts:329-337](../../src/gen/genFeature.ts#L329-L337)) plus one `172 × 330` slot per new file, laid out with `columnLayout(sizes, centerY, { rightEdgeX: gen.left − REF_GAP_X(96) })` (lines 489-495) so the column's **right** edge hugs the generator's left.
   - Worked example with the generator at `(1000, 0)` and three **existing** refs that are still at the placeholder size `170 × 236` (the size `addAssetPlaceholders` gives every new card, [canvasStore.ts:252](../../src/state/canvasStore.ts#L252)): `rightEdgeX = 904`, `x = 904 − 170 = 734`; total = 3·236 + 2·26 = 760; first y = 120 − 380 = −260 → **(734, −260), (734, 2), (734, 264)**. (For the *new* files in the same call the brain does not know the size yet, so it reserves `172 × 330` per file — line 493 — the portrait size a probed image gets, see §8 item 9.)
   - Existing refs are moved into the top slots, `stacked: false` (lines 499-508, no snapshot).
   - `addAssetPlaceholders(files, {x:0,y:0}, remainingPositions)` creates processing placeholders at the remaining slots ([canvasStore.ts:229-256](../../src/state/canvasStore.ts#L229-L256) — **this takes the undo snapshot**, so the upload is one undo step).
   - A `refEdge(c.nodeId, genId)` per new file ([edgeRules.ts:104-116](../../src/canvas/edgeRules.ts#L104-L116): `kind: "ref"`, `deletable: true`, target handle `ref`) is appended; all existing ref edges into this generator are un-hidden and lose their `countLabel` (lines 515-528).
   - `updateNodeData(genId, { refsCollapsed: false })`, `bumpQueue(+n)`, `enqueueProbe(created)` (lines 529-531) — chapter 08 then probes the files and hydrates the cards.
3. **React re-renders:** the new cards appear in the column with spinners; the generator's "N refs ▾" chip appears when N ≥ 2 ([ImageGenNode.tsx:116-125](../../src/canvas/nodes/ImageGenNode.tsx#L116-L125)).

### 4.7 Life of a frame slot (Frames mode, video generator)

**Upload into a slot.** Click the "1" or "2" slot handle ([VideoGenNode.tsx:287-318](../../src/canvas/nodes/VideoGenNode.tsx#L287-L318)) → `setFrameUpload(id, "first" | "last")` ([genFeature.ts:535-568](../../src/gen/genFeature.ts#L535-L568)): picks ONE image (toast "Frame references must be images" otherwise), computes two fixed slot positions with `columnLayout([172×330, 172×330], centerY, { rightEdgeX: left − 96 })` — first on top, last below (lines 547-555) — creates one placeholder at that slot (`addAssetPlaceholders`, snapshot → one undo step), removes the **old slot edge** (`slotEdgeOf(genId, slot)`, [genFeature.ts:115-117](../../src/gen/genFeature.ts#L115-L117)) and adds `refEdge(nodeId, genId, slot)` whose target handle is `frameFirst`/`frameLast` (lines 558-565). The old slot *image node* is **not** deleted — only its edge.

**Hand-drawn connection into a slot.** You drag from an image card's `out` dot onto the `1` handle. React Flow asks `isValidConnection` ([FlowCanvas.tsx:44-46](../../src/canvas/FlowCanvas.tsx#L44-L46) → [edgeRules.ts:33-57](../../src/canvas/edgeRules.ts#L33-L57)): frame slots accept **image sources only** (line 48). On drop, `canvasStore.onConnect` builds the edge with `buildEdgeForConnection` (handle `frameFirst` → `slot: "first"`, [edgeRules.ts:74-77](../../src/canvas/edgeRules.ts#L74-L77)), refuses duplicates, takes a snapshot, appends the edge, and fires `notifyEdgeCreated` as a **microtask** ([canvasStore.ts:131-149](../../src/state/canvasStore.ts#L131-L149), [canvasStore.ts:38-40](../../src/state/canvasStore.ts#L38-L40)). The listener in [genFeature.ts:789-814](../../src/gen/genFeature.ts#L789-L814) sees `d.slot` and **deletes every other edge into the same generator with the same slot** (lines 794-807) — "frame slots hold exactly ONE image — a new connection replaces the old". Test: [videoGen.test.ts:92-112](../../tests/videoGen.test.ts#L92-L112) (it `await Promise.resolve()`s to flush the microtask).

**Rules check.** [videoGen.test.ts:66-90](../../tests/videoGen.test.ts#L66-L90) pins: slots accept images never videos; a **video** source on the `ref` handle is legal only when the target is Omni Flash in Ingredients mode (default new video generators are Omni Flash but **Frames** mode — [canvasStore.ts:206](../../src/state/canvasStore.ts#L206) — so videos are rejected until you toggle the mode).

**Toggling Frames ⇄ Ingredients.** The pill button ([VideoGenNode.tsx:209-215](../../src/canvas/nodes/VideoGenNode.tsx#L209-L215)) patches `data.mode` and also opens the embedded library panel (`setLibOpen("canvas", true)`, chapter 11). All three handles stay **mounted** in both modes; the inactive ones get the `ghost` class (invisible, `pointer-events: none`, [styles.css:628](../../src/styles.css#L628)) and `isConnectable={false}`, so edges made in the other mode keep their anchor when you toggle back (comment at lines 267-271). `useUpdateNodeInternals` tells React Flow to re-measure handles when the mode changes (lines 47-48). Existing edges are **not** removed on toggle.

### 4.8 Life of a hand-drawn ingredient connection

Drag from a media card's `out` dot to the blue `ref` handle. After `onConnect` (snapshot + edge), the listener ([genFeature.ts:809-813](../../src/gen/genFeature.ts#L809-L813)) checks the generator's `data.refsCollapsed`: if the pile is collapsed **and** there are ≥ 2 ingredients → `collapseRefs(gen)` (the newcomer joins the pile); otherwise `expandRefs(gen)` (the newcomer slides into the column). So the layout is "self-managing" — you never hand-place a reference.

### 4.9 Life of the refs chip ("3 refs ▾" / "3 refs ▸")

Click → `d.refsCollapsed ? expandRefs(id) : collapseRefs(id)` ([ImageGenNode.tsx:120](../../src/canvas/nodes/ImageGenNode.tsx#L120), [VideoGenNode.tsx:155](../../src/canvas/nodes/VideoGenNode.tsx#L155)).

- `expandRefs` ([genFeature.ts:340-373](../../src/gen/genFeature.ts#L340-L373)): left-column nodes (slots then ingredients) that are **not anchored elsewhere** get column positions (`rightEdgeX = left − 96`), `zIndex 0`, `stacked: false`; anchored ones keep their position and just get `zIndex 0` + `stacked: false` (line 363); the generator gets `refsCollapsed: false`; all ingredient edges are un-hidden and lose `countLabel`. No snapshot.
- `collapseRefs` ([genFeature.ts:380-431](../../src/gen/genFeature.ts#L380-L431)): keeps = frame-slot sources + **liked** ingredients; pile = unliked ingredients (anchored references are left out of both lists — lines 383-384 — so another generator's result is never moved here); if the pile has < 2 → just `expandRefs`. Otherwise `keepPileColumn(keepSizes, pileTop, centerY, { rightEdgeX })` gives the keeps their slots and the pile one slot; `stackLayout` cascades the pile; the nodes array is reordered so pile members paint last; the generator gets `refsCollapsed: true`; of the pile's edges only the **top member's** stays visible with `countLabel = pile.length` (lines 418-428). No snapshot. Worked example (generator at `(1000,0)`, 3 unliked refs of 170×236): `keepPileColumn([], 170×236, 120, {rightEdgeX: 904})` → one slot at **(734, 2)** → pile **(734,2), (748,16), (762,30)**.
- **Anchored** means "this reference is another generator's result and that generator still exists" (`isAnchoredElsewhere`, [genFeature.ts:437-441](../../src/gen/genFeature.ts#L437-L441)); the producer owns its position, so a consumer never moves or piles it.

Test: [genFeature.test.ts:134-172](../../tests/genFeature.test.ts#L134-L172) — collapse leaves exactly one visible edge with `countLabel 3` and `refsCollapsed true`; expand restores every edge.

### 4.10 Life of ♥ Like

Hover any ready card → ♥ button ([GenImageNode.tsx:74-84](../../src/canvas/nodes/GenImageNode.tsx#L74-L84), [GenVideoNode.tsx:87-97](../../src/canvas/nodes/GenVideoNode.tsx#L87-L97), [AssetNode.tsx:76-86](../../src/canvas/nodes/AssetNode.tsx#L76-L86)) → `toggleLike(id)` ([genFeature.ts:677-682](../../src/gen/genFeature.ts#L677-L682)): flips `data.liked` with `updateNodeData`, **no snapshot, no re-layout**. The effect shows up the next time `curateBatch` / `collapseRefs` runs: liked cards are in the keep set (full slot, never piled, never dimmed, edge tone `normal`). Other readers of `liked`: the frame dock sorts liked first ([LeftPanel.tsx:116](../../src/panels/LeftPanel.tsx#L116)), the lines navigator shows a heart ([LinesNav.tsx:79](../../src/canvas/LinesNav.tsx#L79)), FrameGallery filters on it (chapter 12). The right panel / node editor toggle `liked` directly with `updateNodeData`, not through `toggleLike` ([RightPanel.tsx:376](../../src/panels/RightPanel.tsx#L376), [NodeEditor.tsx:208](../../src/canvas/NodeEditor.tsx#L208)) — same effect.

### 4.11 Life of the + button ("Generate image" / "Generate video")

**Honesty first:** [PlusButton.tsx](../../src/canvas/nodes/PlusButton.tsx) is not imported by any file (I grepped `src/`): neither [GenImageNode.tsx](../../src/canvas/nodes/GenImageNode.tsx) nor [AssetNode.tsx](../../src/canvas/nodes/AssetNode.tsx) renders it, even though their header comments and the README still describe a "+ button (middle-right)". So today the functions below are reachable only from tests (`newVideoFromMedia` in [genFeature.test.ts:254](../../tests/genFeature.test.ts#L254)). The logic is still worth knowing because it is complete:

1. `PlusButton` opens a two-item menu; "Generate image" → `newGenFromImage(nodeId)`, "Generate video" → `newVideoFromMedia(nodeId)` ([PlusButton.tsx:38-57](../../src/canvas/nodes/PlusButton.tsx#L38-L57)).
2. `placeGenAfter(mediaId, kind)` ([genFeature.ts:735-748](../../src/gen/genFeature.ts#L735-L748)): new generator at `x = media.x + media.w + REF_GAP_X`, vertically centred on the media card; `addGenNode` (**takes the snapshot** → one undo step); then the **camera glides**: `getRf()?.setCenter(center, { zoom: max(current, 0.9), duration: 380 })` (lines 742-745); then `useApp.setFocusPrompt(genId)` (line 746) — the generator card watches `focusPromptId`, focuses its textarea and clears the flag ([ImageGenNode.tsx:33-38](../../src/canvas/nodes/ImageGenNode.tsx#L33-L38)).
3. `newGenFromImage` (lines 751-758) adds `refEdge(image, gen)` (ingredient) with `snapshot: false` so the whole thing stays one undo step.
4. `newVideoFromMedia` (lines 764-785): if the media is a video (a `genVideo`, or an `asset` of kind `video`) the new generator is switched to `videoModel: "omni-flash", mode: "ingredients"` and the video becomes an ingredient; if it is an image it lands in the **first frame slot** (`refEdge(media, gen, "first")`).

### 4.12 Life of Rearrange (with the GSAP tween)

Triggers: the floating **Rearrange** button ([CanvasActions.tsx:14-19](../../src/canvas/CanvasActions.tsx#L14-L19): selection if any, else every node), the node right-click "Rearrange" / "Rearrange selection" ([FlowCanvas.tsx:416-419](../../src/canvas/FlowCanvas.tsx#L416-L419), [457](../../src/canvas/FlowCanvas.tsx#L457)), and every settled Run (4.1 step 9).

`rearrange(ids)` ([genFeature.ts:825-882](../../src/gen/genFeature.ts#L825-L882)):

1. **Which generators?** (lines 826-836) A generator in `ids` → itself; a result in `ids` → its `genId`; a ref edge whose source is in `ids` → its target. Nothing found → return.
2. `before` = a map of every node's current position (line 839). **`snapshot()` once** (line 840) — the whole shuffle is one undo step.
3. For each generator: `expandRefs(genId)` and `curateBatch(genId, batchId, true)` for every batch (lines 842-847). **Read the comment at lines 843-844: "piling is retired for now: everything expands into clean columns and the section separator guarantees nothing overlaps."** So despite the doc comment above the function (lines 818-824: "references pile up… unused results pile up") and the README, **Rearrange currently piles nothing**. The tests are the spec: "rearrange keeps everything expanded — no piles, every edge visible" ([genFeature.test.ts:203-215](../../tests/genFeature.test.ts#L203-L215)) and the idempotence test ([217-246](../../tests/genFeature.test.ts#L217-L246): running it twice moves nothing, batches keep separate columns).
4. **Loose assets** (lines 848-877): `asset` nodes with no edge at all are reflowed into a square-ish grid starting at their min x/y, cell = max width + 28 by max height + 28, sorted by y then x. Only when there are ≥ 2.
5. `separateSections(genIds)` (lines 947-986): each generator's **section** = itself + its results + its free (unanchored, unclaimed) references (`sectionNodeIds`, lines 933-944; the comment at 927-932 explains why a node may be claimed by only one section: double-counting made sections drift further apart on every click). Sections sorted by top; for each later section, if it overlaps an earlier one horizontally (within `GAP = 48`) and would overlap vertically, it is pushed down by the needed amount (one `mutate` per pushed section, no snapshot — lines 972-983).
6. `layoutNotes(claimed)` (lines 886-925): text notes attached by `note` edges to a node in the rearranged set are stacked above their target, centred: `x = target.x + tw/2 − nw/2`, `y = target.y − (nh + 26)·(index+1)`. Test: [batchOps.test.ts:39-68](../../tests/batchOps.test.ts#L39-L68).
7. `animateToCurrentPositions(before)` (lines 991-1037). At this moment the store already holds the **final** positions. The function: kills any running tween (line 992); returns if there is no `document` (tests) or the user prefers reduced motion (lines 995-997); collects `finals` = nodes that moved more than 0.5 px (lines 998-1004); **resets** those nodes to `before` (lines 1007-1013, no snapshot); then `gsap.to(proxy, { t: 1, duration: 0.45, ease: "power3.inOut", onUpdate })` — a **tween** of one number `t` from 0 to 1 over 0.45 s; on every frame `onUpdate` writes `position = from + (to − from)·t` for each moved node with `mutate({snapshot:false})` (lines 1014-1036). The last frame has `t = 1`, so the store ends exactly at the layout's positions. Each frame bumps `rev`, which the controller's 500 ms debounced autosave absorbs ([controller.ts:30-36](../../src/state/controller.ts#L30-L36)).

What keeps a full slot after Rearrange: everything (see step 3). What `curateBatch` *would* protect if piling were turned back on (`expandUnpicked=false`): picked, liked, consumed, generating.

### 4.13 Life of a batch operation (right-click with several generators selected)

[FlowCanvas.tsx:57-207](../../src/canvas/FlowCanvas.tsx#L57-L207) (`batchItems`) builds the menu; [batchOps.ts](../../src/gen/batchOps.ts) supplies the **plans** (pure, tested):

- **Set quantity ×1…×4** → `planQuantity(selNodes)` = ids of every generator ([batchOps.ts:15-17](../../src/gen/batchOps.ts#L15-L17)) → `updateNodeData(id, { batch: q })` each.
- **Set duration 4/6/8/10 s** → `planDuration(nodes, sec)` ([batchOps.ts:20-30](../../src/gen/batchOps.ts#L20-L30)) keeps only video generators whose model allows that length (`clampDuration(model, sec) === sec`); the rest are counted as `skipped` and the terminal says so. Test: 10 s applies to Omni only ([batchOps.test.ts:14-24](../../tests/batchOps.test.ts#L14-L24)).
- **Set video model** → `planModel(nodes, "videoGen")` ([batchOps.ts:33-35](../../src/gen/batchOps.ts#L33-L35)); each gets `videoModel` **and** `durationSec: clampDuration(vm, current)` — the duration snaps to a legal value ([FlowCanvas.tsx:98-102](../../src/canvas/FlowCanvas.tsx#L98-L102)). The single-node picker does the same ([VideoGenNode.tsx:111-115](../../src/canvas/nodes/VideoGenNode.tsx#L111-L115)); `clampDuration` ([models.ts:118-121](../../src/gen/models.ts#L118-L121)) returns the duration if the model lists it, else the model's **longest** allowed value (so 10 s on Veo → 8 s; test [videoGen.test.ts:115-121](../../tests/videoGen.test.ts#L115-L121)).
- **Set image model / aspect ratio** → `planModel(nodes, "imageGen")`.
- **Append to prompts…** → opens a modal; on Apply, one `snapshot()` then `updateNodeData(id, { prompt: appendedPrompt(cur, add) })` per generator ([FlowCanvas.tsx:220-231](../../src/canvas/FlowCanvas.tsx#L220-L231)); `appendedPrompt` joins with exactly one space and ignores blank additions ([batchOps.ts:53-58](../../src/gen/batchOps.ts#L53-L58), test [batchOps.test.ts:102-108](../../tests/batchOps.test.ts#L102-L108)).

Note the quantity/duration/model items patch with `updateNodeData`, i.e. **no undo snapshot**; only "Append to prompts" snapshots.

### 4.14 Life of "→ Video gen · START frame" (spawnGens)

Right-click an uploaded image asset → items from [FlowCanvas.tsx:385-403](../../src/canvas/FlowCanvas.tsx#L385-L403) call `spawnFrameGens(ids, "first"|"last")` or `spawnIngredientGens(ids, kind, "one"|"each")` in [spawnGens.ts](../../src/canvas/spawnGens.ts). Each takes one `snapshot()` then one `mutate({snapshot:false})` that pushes a new generator per image (or one for all) at `x = image.right + 70` and a ref edge per image (lines 22-47, 49-77), then `refreshEdges` next frame and a toast. **Caveats I found by reading (see §8):** these edges are built by spawnGens' own local `refEdge` (lines 18-20), which stores `data.slot = "frameFirst" | "frameLast" | "ref"` — not the `"first" | "last" | undefined` that `FlowEdgeData` and `genFeature.ts` expect — and the generator data uses field names (`model: "veo-3.1"`, `ingredients`, `frameFirst`) that nothing else in `src/` reads.

### 4.15 Life of an @ mention in the prompt

Type `@` at the **end** of the prompt → `setMentionOpen(v.endsWith("@"))` ([ImageGenNode.tsx:71-75](../../src/canvas/nodes/ImageGenNode.tsx#L71-L75)) → a popup lists the attached references as `@1 name`, `@2 name`… ([ImageGenNode.tsx:132-144](../../src/canvas/nodes/ImageGenNode.tsx#L132-L144)); `refNames` is a `useShallow` selector over the store: the ref edges into this generator → their source nodes → names ([ImageGenNode.tsx:44-53](../../src/canvas/nodes/ImageGenNode.tsx#L44-L53)). Clicking `@2` replaces the trailing `@` with `@2 ` and **commits the prompt** (`commitPrompt`, an undo step, [canvasStore.ts:272-280](../../src/state/canvasStore.ts#L272-L280)) ([ImageGenNode.tsx:76-82](../../src/canvas/nodes/ImageGenNode.tsx#L76-L82)). **I found no code that turns `@2` into an actual image when generating** — the prompt string goes to the engine as typed ([genFeature.ts:220-229](../../src/gen/genFeature.ts#L220-L229)). The mapping is purely a UI convenience: "@N = the N-th reference in the list". Also note the numbering follows the **nodes array order** (`s.nodes.filter(...)`), which piles reorder (`raiseInArray`), so `@2` can point at a different card after a collapse. The video card's popup is identical and lists **all** ref edges (slots and ingredients), while its "N refs" chip counts **ingredients only** ([VideoGenNode.tsx:59-76](../../src/canvas/nodes/VideoGenNode.tsx#L59-L76)).

---

## 5. File by file

### 5.1 [src/gen/genFeature.ts](../../src/gen/genFeature.ts) (1037 lines) — the brain

**(a) Purpose.** Every *action* of the generation module for both generators: make batches, manage references and frame slots, pick/curate, like, piles, the + button, the hand-drawn-connection reaction, and Rearrange. Its header (lines 1-18) says it plainly: "the components only render and call in… The layout is self-managing."

**(b) Exports.**

| Export | Line | What it does | Who calls it |
| --- | --- | --- | --- |
| `slotEdgeOf(genId, "first"\|"last")` | [115](../../src/gen/genFeature.ts#L115) | the ref edge filling that frame slot, if any | `setFrameUpload`, `leftColumnNodes`, `slotNodesOf`; [LeftPanel.tsx:38,180](../../src/panels/LeftPanel.tsx#L38) (frame dock); [videoGen.test.ts:106](../../tests/videoGen.test.ts#L106) |
| `refNodesOf(genId)` | [118](../../src/gen/genFeature.ts#L118) | ingredient source nodes (slot sources excluded) | internal; tests |
| `generateImages(genId, {instant?})` | [190](../../src/gen/genFeature.ts#L190) | Run for image gens (§4.1) | [ImageGenNode.tsx:127](../../src/canvas/nodes/ImageGenNode.tsx#L127); [FlowCanvas.tsx:200](../../src/canvas/FlowCanvas.tsx#L200); tests |
| `generateVideos(genId, {instant?})` | [256](../../src/gen/genFeature.ts#L256) | Run for video gens (§4.2) | [VideoGenNode.tsx:170](../../src/canvas/nodes/VideoGenNode.tsx#L170); [FlowCanvas.tsx:201](../../src/canvas/FlowCanvas.tsx#L201); tests |
| `expandRefs(genId)` | [340](../../src/gen/genFeature.ts#L340) | references into an expanded left column | refs chip; `collapseRefs` (pile < 2); `addRefUploads`; `expandStackFor`; `onEdgeCreated`; `rearrange` |
| `collapseRefs(genId)` | [380](../../src/gen/genFeature.ts#L380) | unliked ingredients into one pile slot | refs chip; `onEdgeCreated` |
| `addRefUploads(genId)` | [473](../../src/gen/genFeature.ts#L473) | file picker → ingredient placeholders + ref edges | blue handle click in both gen cards |
| `setFrameUpload(genId, slot)` | [535](../../src/gen/genFeature.ts#L535) | file picker → one image into a frame slot | slot handle click ([VideoGenNode.tsx:298,314](../../src/canvas/nodes/VideoGenNode.tsx#L298)) |
| `curateBatch(genId, batchId, expandUnpicked=false)` | [584](../../src/gen/genFeature.ts#L584) | recompute one batch's positions, dim/stacked flags, edge tone/hidden/countLabel | `togglePick`, `expandBatch`, `recollapseBatch`, `deleteUnpicked`, `rearrange` |
| `toggleLike(nodeId)` | [677](../../src/gen/genFeature.ts#L677) | flip `data.liked` | ♥ buttons in GenImageNode / GenVideoNode / AssetNode |
| `togglePick(nodeId)` | [684](../../src/gen/genFeature.ts#L684) | flip `data.picked` then curate | ✓ buttons; [RightPanel.tsx:369](../../src/panels/RightPanel.tsx#L369); [NodeEditor.tsx:201](../../src/canvas/NodeEditor.tsx#L201) |
| `expandBatch(genId, batchId)` | [692](../../src/gen/genFeature.ts#L692) | `curateBatch(…, true)` | `expandStackFor`; tests |
| `recollapseBatch(genId, batchId)` | [695](../../src/gen/genFeature.ts#L695) | `curateBatch(…, false)` | [FlowCanvas.tsx:345](../../src/canvas/FlowCanvas.tsx#L345) (click a dimmed card) |
| `deleteUnpicked(genId, batchId)` | [700](../../src/gen/genFeature.ts#L700) | delete all `!picked` members of a batch (undo step) | [FlowCanvas.tsx:364](../../src/canvas/FlowCanvas.tsx#L364) |
| `expandStackFor(nodeId)` | [716](../../src/gen/genFeature.ts#L716) | open whichever pile this card sits in | [FlowCanvas.tsx:343,361](../../src/canvas/FlowCanvas.tsx#L343) |
| `newGenFromImage(imageId)` | [751](../../src/gen/genFeature.ts#L751) | + → new image gen fed by this image | [PlusButton.tsx:43](../../src/canvas/nodes/PlusButton.tsx#L43) (component itself unused) |
| `newVideoFromMedia(mediaId)` | [764](../../src/gen/genFeature.ts#L764) | + → new video gen (image = first frame, video = Omni ingredient) | [PlusButton.tsx:53](../../src/canvas/nodes/PlusButton.tsx#L53) (unused); [genFeature.test.ts:254](../../tests/genFeature.test.ts#L254) |
| `rearrange(ids)` | [825](../../src/gen/genFeature.ts#L825) | the tidy button (§4.12) | [CanvasActions.tsx:17](../../src/canvas/CanvasActions.tsx#L17); [FlowCanvas.tsx:418,457](../../src/canvas/FlowCanvas.tsx#L418); the settle step of both `generate*` |
| *(side effect)* `onEdgeCreated(listener)` | [789](../../src/gen/genFeature.ts#L789) | registers the "user drew a connection" reaction at module load | runs whenever `canvasStore.onConnect` accepts an edge |

**(c) Internal logic worth knowing.**

- **Node/edge accessors** ([82-84](../../src/gen/genFeature.ts#L82-L84)) always read `canvasStore.getState()` fresh — the brain never caches the graph.
- **`w()` / `h()`** ([86-91](../../src/gen/genFeature.ts#L86-L91)): measured size → explicit `width/height` → fallback. In tests there is no DOM, so `measured` is undefined and the explicit numbers set at creation are used (results: the aspect card size; placeholders: 170 × 236; generators: width 380, height fallback 240).
- **`ResultData`** ([69-80](../../src/gen/genFeature.ts#L69-L80)): the curation fields shared by `genImage`/`genVideo`: `genId`, `batchId`, `seq`, `picked`, `liked`, `dimmed`, `stacked`, `status`. The comment on `seq` (72-73) is the key invariant: *"grouping/layout must NEVER rely on array position, because piles reorder the nodes array for paint order"*.
- **`batchesOf`** ([129-146](../../src/gen/genFeature.ts#L129-L146)) groups a generator's results by `batchId` and sorts members and batches by `seq` — so `batchIndex` (which column) is stable.
- **`insertBatch` / `batchPositions`** ([166-186](../../src/gen/genFeature.ts#L166-L186)) — see §4.1.
- **`leftColumnNodes` / `slotNodesOf`** ([329-337](../../src/gen/genFeature.ts#L329-L337), [454-461](../../src/gen/genFeature.ts#L454-L461)): column order on the left is *first frame, last frame, then ingredients*.
- **`isAnchoredElsewhere`** ([437-441](../../src/gen/genFeature.ts#L437-L441)): a consumer never moves another generator's result. A dock-made `frameClone` ([LeftPanel.tsx:54](../../src/panels/LeftPanel.tsx#L54)) has `genId: undefined`, so it is *not* anchored and may be moved by the consumer.
- **`raiseInArray`** ([446-451](../../src/gen/genFeature.ts#L446-L451)): moves given nodes to the end of the array, in order. Reason in its comment: React Flow v12 leaks a node's `zIndex` onto its edges and hides them, so piles cascade by **array order**, with `zIndex` kept at 0.
- **`allowedRefKinds`** ([464-470](../../src/gen/genFeature.ts#L464-L470)) — the one place the "videos only on Omni + Ingredients" rule applies to *uploads*; [edgeRules.ts:51-54](../../src/canvas/edgeRules.ts#L51-L54) applies it to *connections*; both call `videoRefsAllowed`.
- **`curateBatch`'s keep logic** ([598-612](../../src/gen/genFeature.ts#L598-L612)) and edge styling ([654-670](../../src/gen/genFeature.ts#L654-L670)) — see §4.3. Note `isKeep` checks `status === "generating"` only; a **queued** card is not in the keep set.
- **The `onEdgeCreated` listener** ([789-814](../../src/gen/genFeature.ts#L789-L814)) — see §4.7/4.8. It ignores non-`ref` edges (notes, links).
- **Rearrange internals** (`layoutNotes`, `sectionNodeIds`, `separateSections`, `animateToCurrentPositions`, [886-1037](../../src/gen/genFeature.ts#L886-L1037)) — see §4.12. `rearrangeTween` ([988](../../src/gen/genFeature.ts#L988)) is module state so a second click kills the first animation.

**(d) Gotchas.** The function doc-comments above `collapseRefs` (376-379), `curateBatch` (577-583) and `rearrange` (818-824) describe piling that `rearrange` itself no longer asks for (lines 843-846). `togglePick`, `toggleLike`, `expandRefs`, `collapseRefs`, `curateBatch` take **no** undo snapshot — only `insertBatch`, `deleteUnpicked`, the placeholder creation inside `addRefUploads`/`setFrameUpload`, `addGenNode` inside `placeGenAfter`, and `rearrange` do.

### 5.2 [src/gen/imageGenFeature.ts](../../src/gen/imageGenFeature.ts) (457 lines) — the older, image-only brain

**(a) Purpose.** The previous version of the brain, for image generators only. **No file in `src/` imports it** (I grepped); only [tests/imageGenFeature.test.ts](../../tests/imageGenFeature.test.ts) does, and those tests still pass. The README lines 39 and 41 still point at it; that is stale — the app runs [genFeature.ts](../../src/gen/genFeature.ts).

**(b) Exports** (same names, older behaviour): `refNodesOf` ([65](../../src/gen/imageGenFeature.ts#L65)), `generateImages` ([89](../../src/gen/imageGenFeature.ts#L89)), `expandRefs` ([157](../../src/gen/imageGenFeature.ts#L157)), `collapseRefs` ([185](../../src/gen/imageGenFeature.ts#L185)), `addRefUploads` ([220](../../src/gen/imageGenFeature.ts#L220)), `curateBatch` ([278](../../src/gen/imageGenFeature.ts#L278)), `togglePick` ([353](../../src/gen/imageGenFeature.ts#L353)), `expandBatch` ([361](../../src/gen/imageGenFeature.ts#L361)), `recollapseBatch` ([364](../../src/gen/imageGenFeature.ts#L364)), `deleteUnpicked` ([369](../../src/gen/imageGenFeature.ts#L369)), `expandStackFor` ([383](../../src/gen/imageGenFeature.ts#L383)), `newGenFromImage` ([403](../../src/gen/imageGenFeature.ts#L403)), `sendToVideo` ([423](../../src/gen/imageGenFeature.ts#L423)) and a second `onEdgeCreated` listener ([449](../../src/gen/imageGenFeature.ts#L449)) that would register **only if** this module were ever loaded (in the app it is not).

**(c) How it differs from the live brain** — useful to see *why* the new one is shaped as it is:

| Topic | imageGenFeature.ts (old) | genFeature.ts (live) |
| --- | --- | --- |
| Initial status | `"generating"` ([111](../../src/gen/imageGenFeature.ts#L111)) | `"queued"`, then `"generating"` via `onStatus` |
| Failure | no `catch` — a rejected job leaves the card spinning | `status: "failed"` + reason |
| After Run | `collapseRefs` if ≥ 2 refs ([129-130](../../src/gen/imageGenFeature.ts#L129-L130)) | nothing at insert; `rearrange` when all settle |
| Pile paint order | `zIndex: 10 + i` ([201](../../src/gen/imageGenFeature.ts#L201), [311](../../src/gen/imageGenFeature.ts#L311)) | `zIndex: 0` + array order (RF v12 edge bug) |
| Unpicked pile | floats **below** the picked column: `stackLayout(n, { x: colX+26, y: columnBottom+56 })` ([306-311](../../src/gen/imageGenFeature.ts#L306-L311)) | takes a **real slot** via `keepPileColumn` (no overlap by construction) |
| Keep set | picked only | picked / liked / consumed / generating |
| Order | array order (`batchesOf` no sort, [71-85](../../src/gen/imageGenFeature.ts#L71-L85)) | `seq` |
| Slots / video | none | frame slots, anchored refs, video gens |
| `sendToVideo` | finds **any** existing `videoGen` (or makes one) and adds a `kind: "link"` edge ([423-445](../../src/gen/imageGenFeature.ts#L423-L445)) | replaced by `newVideoFromMedia` |
| Generator width | `GEN_W = 320` ([50](../../src/gen/imageGenFeature.ts#L50)) | `380` (matches `addGenNode`) |

**(d) Gotcha.** Because it is dead in the app but alive in tests, a change to the store can break [imageGenFeature.test.ts](../../tests/imageGenFeature.test.ts) without anything being wrong for users. My reading: it is a candidate for deletion together with its test, but that is a decision for the owner.

### 5.3 [src/gen/batchOps.ts](../../src/gen/batchOps.ts) (58 lines) — pure planning for multi-select operations

**(a) Purpose.** "The pure planning side (unit-tested). The context menu applies these plans via the store" (header, lines 1-4).

**(b) Exports.**

| Export | Line | What it does | Who calls it |
| --- | --- | --- | --- |
| `BatchPlan { apply: string[]; skipped: number }` | [9](../../src/gen/batchOps.ts#L9) | result shape for duration | — |
| `planQuantity(nodes)` | [15](../../src/gen/batchOps.ts#L15) | ids of every `imageGen`/`videoGen` | [FlowCanvas.tsx:65](../../src/canvas/FlowCanvas.tsx#L65) |
| `planDuration(nodes, sec)` | [20](../../src/gen/batchOps.ts#L20) | video gens whose model allows `sec` (via `clampDuration`); others counted as skipped | [FlowCanvas.tsx:82](../../src/canvas/FlowCanvas.tsx#L82) |
| `planModel(nodes, kind)` | [33](../../src/gen/batchOps.ts#L33) | ids of that kind | [FlowCanvas.tsx:98,119,132](../../src/canvas/FlowCanvas.tsx#L98) |
| `quantityLabel(q)` | [37](../../src/gen/batchOps.ts#L37) | `"×N"` | **no callers found** — FlowCanvas builds its own label string ([FlowCanvas.tsx:69](../../src/canvas/FlowCanvas.tsx#L69)); looks unused |
| `collectNoteTexts(nodes, edges, targetId)` | [42](../../src/gen/batchOps.ts#L42) | trimmed texts of `text` nodes attached to `targetId` by `note` edges, in edge order, blanks dropped | [noteBits.tsx:20](../../src/canvas/nodes/noteBits.tsx#L20) (the badge), [NodeEditor.tsx:37-39](../../src/canvas/NodeEditor.tsx#L37-L39), [RightPanel.tsx:172-174](../../src/panels/RightPanel.tsx#L172-L174) |
| `appendedPrompt(old, add)` | [53](../../src/gen/batchOps.ts#L53) | single-space join, empty-safe | [FlowCanvas.tsx:226](../../src/canvas/FlowCanvas.tsx#L226) |

**(c)** `planDuration` defaults a missing `videoModel` to `"veo-3-1"` ([25](../../src/gen/batchOps.ts#L25)). **(d)** "Batch operations" here means *operations over a multi-selection of generators*, not the result **batch** of §4.1 — same word, two meanings.

### 5.4 [src/canvas/autoLayout.ts](../../src/canvas/autoLayout.ts) (69 lines) — the tape measure

**(a) Purpose.** Pure position math; "No store access here" (lines 1-5).

**(b) Exports.**

| Export | Line | Meaning |
| --- | --- | --- |
| `REF_GAP_X = 96` | [8](../../src/canvas/autoLayout.ts#L8) | gap between a reference column and the generator |
| `RESULT_GAP_X = 120` | [9](../../src/canvas/autoLayout.ts#L9) | gap between a generator and its first result column |
| `COLUMN_GAP_Y = 26` | [10](../../src/canvas/autoLayout.ts#L10) | vertical gap between cards in a column |
| `STACK_OFFSET = 14` | [11](../../src/canvas/autoLayout.ts#L11) | cascade offset in a pile |
| `BATCH_GAP_X = 96` | [12](../../src/canvas/autoLayout.ts#L12) | gap between result batch columns |
| `Sized { w, h }` | [14](../../src/canvas/autoLayout.ts#L14) | a card's size |
| `columnLayout(items, centerY, { rightEdgeX } \| { leftEdgeX })` | [24](../../src/canvas/autoLayout.ts#L24) | a vertical column centred on `centerY`; x is either right-aligned or left-aligned |
| `stackLayout(count, anchor, offset = 14)` | [40](../../src/canvas/autoLayout.ts#L40) | `(anchor.x + i·offset, anchor.y + i·offset)` |
| `batchColumnX(genRightX, batchIndex, columnW)` | [48](../../src/canvas/autoLayout.ts#L48) | `genRightX + 120 + batchIndex·(columnW + 96)` |
| `keepPileColumn(keeps, pileTop, centerY, edge)` | [57](../../src/canvas/autoLayout.ts#L57) | `columnLayout([...keeps, pileTop])` → keep positions + the last slot as `pileAnchor` (null when no pile) |

**(c) The formulas, worked.** `columnLayout`: `total = Σh + 26·(n−1)`, `y₀ = centerY − total/2`, then each next `y += h + 26`; `x = rightEdgeX − w` or `x = leftEdgeX`. With two 100-tall items centred on 500: `y₀ = 500 − 113 = 387`, second at 513; `(387 + 613)/2 = 500` — exactly the test at [autoLayout.test.ts:5-12](../../tests/autoLayout.test.ts#L5-L12). `batchColumnX(1000, 1, 200) − batchColumnX(1000, 0, 200) = 296` ([autoLayout.test.ts:40-47](../../tests/autoLayout.test.ts#L40-L47)). `keepPileColumn`: the pile anchor is "strictly below the last keep card" by `h + 26` ([autoLayout.test.ts:49-61](../../tests/autoLayout.test.ts#L49-L61)).

**(d)** Nothing here knows about nodes, stores or React — which is precisely why the tests are three lines each.

### 5.5 [src/canvas/stackInfo.ts](../../src/canvas/stackInfo.ts) (49 lines) — "am I in a pile?"

**(a) Purpose.** A hook for cards: returns `{ count, isTop } | null` so the top card of a pile can wear the × N badge.

**(b) Export.** `useStackInfo(nodeId)` ([16](../../src/canvas/stackInfo.ts#L16)) — used by [GenImageNode.tsx:28](../../src/canvas/nodes/GenImageNode.tsx#L28), [GenVideoNode.tsx:24](../../src/canvas/nodes/GenVideoNode.tsx#L24), [AssetNode.tsx:31](../../src/canvas/nodes/AssetNode.tsx#L31); the badge renders at [GenImageNode.tsx:111](../../src/canvas/nodes/GenImageNode.tsx#L111) etc. as `.stack-count` ([styles.css:454](../../src/styles.css#L454)).

**(c) Logic.** Wrapped in `useShallow` so the fresh object it returns does not re-render forever (comment lines 17-18). Null unless `data.stacked`. For `genImage`: siblings = stacked `genImage`s with the same `batchId` (lines 25-32). Otherwise (the "reference pile" branch, lines 33-43): find *my* ref edge, then all stacked sources of ref edges into the same target. Fewer than 2 siblings → null. `isTop` = my `zIndex` equals the max sibling `zIndex` (lines 45-46).

**(d) Gotchas (my reading, not confirmed on screen).** (1) The live brain keeps every piled node at `zIndex: 0`, so `topZ = 0` and **every** member reports `isTop: true`; the cascade mostly hides the lower badges but each card renders one. This logic matches the *old* brain's `zIndex: 10 + i`. (2) A piled `genVideo` result falls into the reference branch (only `genImage` is special-cased at line 25); if it feeds no generator there is no ref edge → `null` → **no count badge on video result piles**, although the header comment (lines 1-6) promises both kinds.

### 5.6 [src/canvas/spawnGens.ts](../../src/canvas/spawnGens.ts) (77 lines) — generators from selected images

**(a) Purpose.** Right-click items that spawn generators *from* images: one video gen per image with the image in a frame slot, or one/many gens fed by the images as ingredients (header lines 1-5).

**(b) Exports.** `spawnFrameGens(imageIds, "first"|"last")` ([22](../../src/canvas/spawnGens.ts#L22)), `spawnIngredientGens(imageIds, "videoGen"|"imageGen", "one"|"each")` ([49](../../src/canvas/spawnGens.ts#L49)) — both called only from [FlowCanvas.tsx:389-400](../../src/canvas/FlowCanvas.tsx#L389-L400). No tests exercise them.

**(c) Logic.** `specOf(n)` ([12-15](../../src/canvas/spawnGens.ts#L12-L15)) copies name/path/blobKey/posterKey/width/height into a `FrameSpec` (type from [LeftPanel.tsx](../../src/panels/LeftPanel.tsx)); the new generator is placed at `right + 70`; a local `refEdge` ([18-20](../../src/canvas/spawnGens.ts#L18-L20)) builds edges with `targetHandle` = the slot name and `data: { kind: "ref", slot }`. One snapshot, one mutate, `refreshEdges`, toast.

**(d) Gotchas — things I found by reading, flagged as my reading:** (1) `data.slot` is written as `"frameFirst"/"frameLast"/"ref"` but `FlowEdgeData.slot` is `"first" | "last"` ([types.ts:108](../../src/types.ts#L108)); `slotEdgeOf`, `ingredientEdgesOf`, `FlowEdge`'s "First frame" tag and `VideoGenNode`'s `firstFilled` all compare against `"first"`/`"last"`/undefined, so these edges are ref edges that are *neither* a recognised slot *nor* an ingredient to the brain. (2) Video gens get `model: "veo-3.1"` (the image-model field, and not a `VideoModelId`, which is `"veo-3-1"`) and no `videoModel`; the card then displays `videoModelById(undefined)` = Omni Flash ([models.ts:114](../../src/gen/models.ts#L114)) while `generateVideos` would run `DEFAULT_VIDEO_MODEL` = Veo 3.1. (3) Image gens get `model: "nano-banana"`, not a valid `ModelId`; `generateImages` passes it through as-is. (4) The `ingredients` / `frameFirst` / `frameLast` data fields have no reader in `src/`. (5) These edges have no `deletable: true`, so no ✕ button.

### 5.7 [src/canvas/nodes/ImageGenNode.tsx](../../src/canvas/nodes/ImageGenNode.tsx) (224 lines) — the image generator card

**(a) Purpose.** "This node is the *machine*": prompt box with @ mentions, blue reference input, output handle, Run, and the floating settings pill (header lines 1-6).

**(b) Export.** `ImageGenNode` = `memo(ImageGenNodeInner)` ([224](../../src/canvas/nodes/ImageGenNode.tsx#L224)), registered as node type `imageGen` in [FlowCanvas.tsx:320](../../src/canvas/FlowCanvas.tsx#L320).

**(c) Logic.** Reads `data` as `GenNodeData` ([20-23](../../src/canvas/nodes/ImageGenNode.tsx#L20-L23)): `model` (via `modelById`), `aspect`, `batch`. Local `prompt` state mirrors `d.prompt` and is re-synced on undo/redo ([27-28](../../src/canvas/nodes/ImageGenNode.tsx#L27-L28)); it commits to the store **on blur** with `commitPrompt` ([69](../../src/canvas/nodes/ImageGenNode.tsx#L69), one undo step per editing session). `focusPromptId` handling ([33-38](../../src/canvas/nodes/ImageGenNode.tsx#L33-L38)). `refNames` selector with `useShallow` — the comment at [41-43](../../src/canvas/nodes/ImageGenNode.tsx#L41-L43) explains the infinite-render trap it avoids. Dropdowns close on any outside pointer-down ([56-66](../../src/canvas/nodes/ImageGenNode.tsx#L56-L66)). `patch(p)` = `updateNodeData(id, p)` ([68](../../src/canvas/nodes/ImageGenNode.tsx#L68)) — **so model/aspect/batch changes are not undo steps.** The pill: `{batch}x` cycles 1→4→1 with `cycleBatch` ([149-155](../../src/canvas/nodes/ImageGenNode.tsx#L149-L155), [models.ts:69-71](../../src/gen/models.ts#L69-L71)); model via [ModelPicker](../../src/canvas/ModelPicker.tsx) ([179-187](../../src/canvas/nodes/ImageGenNode.tsx#L179-L187)); aspect from `ASPECTS` ([188-203](../../src/canvas/nodes/ImageGenNode.tsx#L188-L203)); prompt library (`openPromptPicker`, chapter 13, [163-170](../../src/canvas/nodes/ImageGenNode.tsx#L163-L170)); copy; delete (a default `mutate` removing the node and its edges, [84-88](../../src/canvas/nodes/ImageGenNode.tsx#L84-L88) — undoable). Handles: target `ref` (clickable → `addRefUploads`, [206-218](../../src/canvas/nodes/ImageGenNode.tsx#L206-L218)) and source `out` ([219](../../src/canvas/nodes/ImageGenNode.tsx#L219)). CSS: `.gen2-card`, `.gen2-prompt`, `.gen2-actions`, `.chip-btn`, `.run-btn`, `.mention-pop`, `.gen-pill`, `.pill-btn`, `.mini-menu`, `.ref-handle`, `.out-handle` ([styles.css:292-400](../../src/styles.css#L292-L400)).

**(d) Gotchas.** The Run title says "placeholder renders for now" ([127](../../src/canvas/nodes/ImageGenNode.tsx#L127)) but the engine defaults to the live Flow transport in the app ([engine.ts:38-47](../../src/gen/engine.ts#L38-L47), chapter 09). `refNames` counts **all** ref edges; for image gens that equals ingredients.

### 5.8 [src/canvas/nodes/VideoGenNode.tsx](../../src/canvas/nodes/VideoGenNode.tsx) (324 lines) — the video generator card

**(a) Purpose.** Same shape as the image card plus model picker (Veo 3.1 / Omni Flash), duration, Frames ⇄ Ingredients toggle, and the two frame slots (header lines 1-9).

**(b) Export.** `VideoGenNode` ([324](../../src/canvas/nodes/VideoGenNode.tsx#L324)), node type `videoGen` ([FlowCanvas.tsx:321](../../src/canvas/FlowCanvas.tsx#L321)).

**(c) Logic.** Settings: `videoModel` (via `videoModelById`), `mode` (default `frames`), `durationSec` (default 8), `aspect`, `batch` ([33-37](../../src/canvas/nodes/VideoGenNode.tsx#L33-L37)). Store-derived booleans: `ingredientCount` (ref edges without `slot`), `firstFilled`, `lastFilled` ([69-82](../../src/canvas/nodes/VideoGenNode.tsx#L69-L82)). `pickModel` clamps the duration ([111-115](../../src/canvas/nodes/VideoGenNode.tsx#L111-L115)). The duration menu lists only `model.durations` ([234-249](../../src/canvas/nodes/VideoGenNode.tsx#L234-L249); Veo: 4/6/8, Omni: 4/6/8/10 — [models.ts:96,105](../../src/gen/models.ts#L96)). The actions row shows the refs chip only in ingredients mode, and a `1✓ 2· frames` indicator in frames mode ([151-165](../../src/canvas/nodes/VideoGenNode.tsx#L151-L165)). Handles: `ref` (ghost in frames mode), `frameFirst` at `top: 58%`, `frameLast` at `top: 82%` (ghost in ingredients mode), `out` ([272-319](../../src/canvas/nodes/VideoGenNode.tsx#L272-L319)); slot handles get the `filled` class (orange, [styles.css:620](../../src/styles.css#L620)). `refsHint` tells the user "images + videos" vs "images only" ([128](../../src/canvas/nodes/VideoGenNode.tsx#L128)).

**(d) Gotchas.** The mode toggle also opens the canvas library panel ([212](../../src/canvas/nodes/VideoGenNode.tsx#L212)). Model/duration/aspect/mode changes use `updateNodeData` → not undoable. New video gens from the dock are **Omni Flash + Frames** ([canvasStore.ts:206](../../src/state/canvasStore.ts#L206)), while code-level defaults elsewhere are Veo 3.1 (`DEFAULT_VIDEO_MODEL`, [models.ts:109](../../src/gen/models.ts#L109)) — the card and the brain both read the node's own data first, so this only matters for nodes that lack `videoModel` (see §5.6).

### 5.9 [src/canvas/nodes/GenImageNode.tsx](../../src/canvas/nodes/GenImageNode.tsx) (121 lines) — a generated image card

**(a) Purpose.** The preview box for a generated image with four faces: queued, generating, failed, ready; plus dimmed/stacked looks (header lines 1-11).

**(b) Export.** `GenImageNode` ([121](../../src/canvas/nodes/GenImageNode.tsx#L121)), node type `genImage` ([FlowCanvas.tsx:323](../../src/canvas/FlowCanvas.tsx#L323)).

**(c) Logic.** `usePosterUrl(status === "ready" ? blobKey : undefined)` ([27](../../src/canvas/nodes/GenImageNode.tsx#L27)); `useStackInfo(id)` ([28](../../src/canvas/nodes/GenImageNode.tsx#L28)); LOD short-circuit to a flat `avgColor` rectangle ([30-32](../../src/canvas/nodes/GenImageNode.tsx#L30-L32)). Wrapper class `genimg-wrap dimmed` when `d.dimmed` ([39](../../src/canvas/nodes/GenImageNode.tsx#L39)). Faces: `queued` ([44-49](../../src/canvas/nodes/GenImageNode.tsx#L44-L49)), `generating` ([50-55](../../src/canvas/nodes/GenImageNode.tsx#L50-L55)), `failed` with `d.error` ([56-61](../../src/canvas/nodes/GenImageNode.tsx#L56-L61)), `ready` ([62-113](../../src/canvas/nodes/GenImageNode.tsx#L62-L113)): `<img>` or colour block, `generated` flag, name, and — **only when not stacked** — the ♥ button (`toggleLike`), a fullscreen button (`setFullscreen`, chapter 06), and the ✓ button (`togglePick`); the `× N` badge when `stack?.isTop`. Handles: target `in` (where the result edge lands) and source `out` (drag into a generator) ([115-116](../../src/canvas/nodes/GenImageNode.tsx#L115-L116)). Clicks are **not** handled here — see §4.4.

**(d) Gotchas.** The header says the card has "the + button (middle-right)"; it does not render `PlusButton`. The comment at [34-36](../../src/canvas/nodes/GenImageNode.tsx#L34-L36) says single click = metadata panel, but [FlowCanvas.tsx:347](../../src/canvas/FlowCanvas.tsx#L347) now says "single click selects only — the inspector opens on double-click" (and FlowCanvas's own comment two lines above `onNodeClick`, [FlowCanvas.tsx:331-332](../../src/canvas/FlowCanvas.tsx#L331-L332), still repeats the old "One click = metadata panel" wording — stale too; the code in the function body is what runs).

### 5.10 [src/canvas/nodes/GenVideoNode.tsx](../../src/canvas/nodes/GenVideoNode.tsx) (134 lines) — a generated video card

**(a) Purpose.** Same as the image card, plus hover-to-play inline (header lines 1-6).

**(b) Export.** `GenVideoNode` ([134](../../src/canvas/nodes/GenVideoNode.tsx#L134)), node type `genVideo` ([FlowCanvas.tsx:324](../../src/canvas/FlowCanvas.tsx#L324)).

**(c) Logic.** Two URLs: `posterUrl` from `d.posterKey`, `clipUrl` from `d.blobKey` ([22-23](../../src/canvas/nodes/GenVideoNode.tsx#L22-L23)). `hovered` = the app store's `hover.nodeId === id` ([25](../../src/canvas/nodes/GenVideoNode.tsx#L25)); `onEnter` reports hover only when ready, not stacked, and the user is not panning/dragging (`app.interacting`) ([31-35](../../src/canvas/nodes/GenVideoNode.tsx#L31-L35)). While hovered a muted looping `<video>` replaces the poster ([74-75](../../src/canvas/nodes/GenVideoNode.tsx#L74-L75)). Duration badge `.dur` ([82](../../src/canvas/nodes/GenVideoNode.tsx#L82)). ♥, fullscreen, ✓ and badge as in the image card ([85-124](../../src/canvas/nodes/GenVideoNode.tsx#L85-L124)).

**(d) Gotcha (my reading).** The fullscreen button passes `(d.src ?? posterUrl)` as a `kind: "video"` source ([103-104](../../src/canvas/nodes/GenVideoNode.tsx#L103-L104)); generated videos have no `d.src`, so the poster URL (a JPEG still) is handed to the video overlay instead of `clipUrl`. The overlay ([Fullscreen.tsx:101](../../src/media/Fullscreen.tsx#L101), chapter 06) renders `kind: "video"` as a plain `<video src={fs.src} controls autoPlay loop />`, and a `<video>` tag cannot decode a JPEG — so my reading is that fullscreen on a generated video shows an empty/black player instead of the clip. Passing `clipUrl` there would fix it. I did not click it to confirm.

### 5.11 [src/canvas/nodes/GenNode.tsx](../../src/canvas/nodes/GenNode.tsx) (63 lines) — the old card shell

**(a) Purpose.** "The Image-Gen / Video-Gen card shells… The Run button is intentionally disabled" (header lines 1-5). **(b) Export.** `GenNode` ([63](../../src/canvas/nodes/GenNode.tsx#L63)). **(c)** A static look table `LOOKS` ([12-15](../../src/canvas/nodes/GenNode.tsx#L12-L15)), a textarea that commits on blur, a disabled Run ([45-47](../../src/canvas/nodes/GenNode.tsx#L45-L47)), handles `in`/`out`. **(d) This file is dead code: no import anywhere in `src/`, and `nodeTypes` registers `ImageGenNode`/`VideoGenNode` instead ([FlowCanvas.tsx:318-328](../../src/canvas/FlowCanvas.tsx#L318-L328)).** [docs/CODE_TOUR.md:35](../../docs/CODE_TOUR.md#L35) still lists it as "the Image/Video generation card shells" — stale. Its CSS (`.gen-node`, [styles.css:141](../../src/styles.css#L141)) is also orphaned.

### 5.12 [src/canvas/nodes/PlusButton.tsx](../../src/canvas/nodes/PlusButton.tsx) (62 lines) — the + menu

**(a) Purpose.** A `+` that opens "Generate image" / "Generate video" (header lines 1-5). **(b) Export.** `PlusButton({ nodeId, kind })` ([10](../../src/canvas/nodes/PlusButton.tsx#L10)). **(c)** Local `open` state; closes on any outside pointer-down ([14-21](../../src/canvas/nodes/PlusButton.tsx#L14-L21)); `stopPropagation` everywhere so React Flow does not treat the click as a drag; "Generate image" only for `kind === "image"` ([38-48](../../src/canvas/nodes/PlusButton.tsx#L38-L48)). CSS `.plus-wrap/.plus-btn/.plus-menu` ([styles.css:462-481](../../src/styles.css#L462-L481)). **(d) Unused: no file imports it** (see §4.11). The README row about the + button describes a feature that is wired in the brain but not in any card.

### 5.13 [src/canvas/CanvasActions.tsx](../../src/canvas/CanvasActions.tsx) (32 lines) — the floating Rearrange button

**(a) Purpose.** "Floating actions at the top-center of the canvas. One button for now: Rearrange" (header lines 1-5). **(b) Export.** `CanvasActions()` ([11](../../src/canvas/CanvasActions.tsx#L11)), mounted by [BrollCanvasApp.tsx:76](../../src/BrollCanvasApp.tsx#L76). **(c)** `onRearrange` ([14-19](../../src/canvas/CanvasActions.tsx#L14-L19)): selected ids if any, else all ids → `rearrange(...)` → toast "Selection rearranged" / "Canvas rearranged". CSS `.canvas-actions` ([styles.css:637](../../src/styles.css#L637)). **(d)** No keyboard shortcut triggers Rearrange (I grepped [src/shortcuts/](../../src/shortcuts/keymap.ts)).

### 5.14 [src/canvas/edgeRules.ts](../../src/canvas/edgeRules.ts) (116 lines) — the connection rulebook

**(a) Purpose.** "Which handle-to-handle links are legal, and how a user-drawn connection becomes a typed edge. Both React Flow (validation) and the store (edge creation) read from here, so the rules live once" (header lines 1-13).

**(b) Exports.**

| Export | Line | What | Who calls |
| --- | --- | --- | --- |
| `isValidConnection(conn, nodes)` | [33](../../src/canvas/edgeRules.ts#L33) | text → anything but text; image sources → `imageGen:ref`; image sources → `videoGen:ref/frameFirst/frameLast`; video sources → `videoGen:ref` only if `videoRefsAllowed` | [FlowCanvas.tsx:44-46](../../src/canvas/FlowCanvas.tsx#L44-L46) (React Flow's `isValidConnection` prop, line 511); [videoGen.test.ts](../../tests/videoGen.test.ts) |
| `buildEdgeForConnection(conn, nodes)` | [60](../../src/canvas/edgeRules.ts#L60) | text → `kind: "note"` edge docked at handle `note`; otherwise validate, map handle → `slot`, `{ kind: "ref", slot, deletable: true, tone: "normal" }` | [canvasStore.ts:132](../../src/state/canvasStore.ts#L132) (`onConnect`) |
| `resultEdge(genId, resultId)` | [90](../../src/canvas/edgeRules.ts#L90) | `kind: "result"`, **`deletable: false`**, `out` → `in` | `insertBatch` (both brains) |
| `refEdge(sourceId, genId, slot?)` | [104](../../src/canvas/edgeRules.ts#L104) | `kind: "ref"`, `deletable: true`, target handle `frameFirst`/`frameLast`/`ref` by slot | `addRefUploads`, `setFrameUpload`, `newGenFromImage`, `newVideoFromMedia`; [LeftPanel.tsx:57,212](../../src/panels/LeftPanel.tsx#L57) (the frame dock) |

**(c)** `isImageSource` / `isVideoSource` ([19-31](../../src/canvas/edgeRules.ts#L19-L31)) define "image sources = uploaded image assets, generated images; video sources = uploaded video assets, generated videos". **(d)** `resultEdge`'s `deletable: false` is why result edges have no ✕ ([FlowEdge.tsx:91](../../src/canvas/edges/FlowEdge.tsx#L91)) — but the right-click "Delete connection" item ([FlowCanvas.tsx:461-474](../../src/canvas/FlowCanvas.tsx#L461-L474)) never reads `deletable`: its `run` just filters the edges array by id (lines 469-470). So a result edge *can* be removed that way (I confirmed this in the code, not on screen); the card then floats free of its generator until the next Run or Rearrange.

### 5.15 The tests — the executable spec

| Test file | What it pins down |
| --- | --- |
| [genFeature.test.ts](../../tests/genFeature.test.ts) | Run makes `batch` cards, all `ready`, with `blobKey`, non-deletable `result` edges, to the right of the generator (41-65); second Run = new column further right, two `batchId`s (67-77); pick → picked not stacked, others `dimmed`+`stacked`, accent edge, exactly one visible pile edge with `countLabel 3` and `dim` tone (81-109); `expandBatch` un-stacks but keeps dimming, `deleteUnpicked` leaves the picked one (111-130); `collapseRefs` → one visible counted edge + `refsCollapsed`, `expandRefs` restores (134-172); Rearrange with all liked → one column, no stacked, no overlap (176-201); Rearrange keeps everything expanded (203-215); multi-batch Rearrange is idempotent and keeps separate columns (217-246); a result feeding another generator stays expanded and undimmed (248-266). |
| [imageGenFeature.test.ts](../../tests/imageGenFeature.test.ts) | The same first five scenarios against the **old** module (39-171). |
| [videoGen.test.ts](../../tests/videoGen.test.ts) | video Run carries model+duration, `blobKey` and `posterKey` (44-64); frame slots accept images not videos (67-73); video refs only on Omni+Ingredients (75-90); new slot connection replaces the old, via `onConnect` + microtask (92-112); `clampDuration` (115-121). |
| [batchOps.test.ts](../../tests/batchOps.test.ts) | `planQuantity` (9-12); `planDuration` 10 s Omni-only (14-24); `collectNoteTexts` ignores non-text sources, non-note edges and blanks (27-37); Rearrange stacks an attached note above its target (39-68); frame-dock clone/reassign (70-100, chapter 06); `appendedPrompt` (102-108); plus two tests that belong to other chapters (clipboard closure 110-123, gallery dedupe 125-146). |
| [autoLayout.test.ts](../../tests/autoLayout.test.ts) | `columnLayout` centring/alignment, `stackLayout` offsets, `batchColumnX` spacing, `keepPileColumn` real slot. |

All tests run in Node (`environment: "node"`, [vite.config.ts](../../vite.config.ts)) with `fake-indexeddb`; the engine is the placeholder transport there ([engine.ts:38-40](../../src/gen/engine.ts#L38-L40)) and object URLs are skipped ([posterUrls.ts:13-17](../../src/media/posterUrls.ts#L13-L17)). I ran the five files: 33 tests, all passing.

---

## 6. How this part talks to the rest of the app

| This part → other part | Via what | Owned by |
| --- | --- | --- |
| brain → canvas store | `canvasStore.getState().mutate / updateNodeData / snapshot / addGenNode / addAssetPlaceholders / refreshEdges` | chapter 04 |
| canvas store → brain | `onEdgeCreated(listener)` pub/sub, fired from `onConnect` as a microtask ([canvasStore.ts:29-40](../../src/state/canvasStore.ts#L29-L40)) | chapter 04 |
| brain → app store | `useApp.getState().bumpQueue / toast / setFocusPrompt`; cards read `focusPromptId`, `hover`, `interacting` | chapter 04 / 06 |
| brain → engine | `generateImage / generateVideo` with `onStatus` ([engine.ts:97,142](../../src/gen/engine.ts#L97)) | chapter 09 |
| brain → storage | `getStorage().setPoster(key, blob)` with keys `genimg:<id>`, `genvid:<id>`, `poster:genvid:<id>` | chapter 04 |
| brain → poster cache | `primePosterUrl(key, blob)`; cards use `usePosterUrl(key)` | chapter 08 |
| brain → probe pipeline | `enqueueProbe(created)` after reference uploads | chapter 08 |
| brain → OS | `pickMediaFiles()` (file dialog) | chapter 03 |
| brain → React Flow camera | `getRf()?.setCenter(...)` | chapter 05 |
| brain → terminal | `term.info("gen", …)` | chapter 09 |
| brain → GSAP | `gsap.to(...)` for the Rearrange tween | this chapter |
| canvas (FlowCanvas) → brain | `generateImages/Videos` (Run all), `expandStackFor`, `recollapseBatch`, `deleteUnpicked`, `rearrange`; `isValidConnection` from edgeRules; `batchOps` plans; `spawnGens` | chapter 05 |
| panels → brain | `togglePick` ([RightPanel.tsx:369](../../src/panels/RightPanel.tsx#L369), [NodeEditor.tsx:201](../../src/canvas/NodeEditor.tsx#L201)); `slotEdgeOf` + `refEdge` in the frame dock ([LeftPanel.tsx:38,57](../../src/panels/LeftPanel.tsx#L38)) | chapter 06 |
| FlowEdge (edge drawing) ← brain | reads `data.tone / hidden / countLabel / slot / deletable` that the brain writes | chapter 05 |
| Documents pipeline → brain | builds generators with `label` / `lineText` ([canvasBuilder.ts:137,148](../../src/docs/canvasBuilder.ts#L137)) that `resultName` uses; reads `picked` as "take done" ([LinesNav.tsx:79](../../src/canvas/LinesNav.tsx#L79)) | chapter 12 |
| Gallery / Library ← results | `genImage` cards with `blobKey` are published/exported elsewhere | chapters 11, 13 |

Store fields this part **writes**: on generators `prompt`, `model`, `aspect`, `batch`, `videoModel`, `mode`, `durationSec`, `refsCollapsed`; on results `status`, `error`, `genId`, `batchId`, `seq`, `blobKey`, `posterKey`, `width`, `height`, `avgColor`, `name`, `picked`, `liked`, `dimmed`, `stacked`; on reference cards `stacked`, `liked`; on every node `position`, `zIndex` and array order; on edges `hidden`, `data.tone`, `data.countLabel`, and edge add/remove.

---

## 7. System design view

**Pattern 1 — store / feature / view.** Components never compute positions and never loop over the graph to change it; they call a named feature function. The feature functions read the store fresh, decide, and write through `mutate`/`updateNodeData`. The pure math sits one level lower in [autoLayout.ts](../../src/canvas/autoLayout.ts). Evidence: the header of [genFeature.ts:1-18](../../src/gen/genFeature.ts#L1-L18) ("the components only render and call in"), the header of [autoLayout.ts:1-5](../../src/canvas/autoLayout.ts#L1-L5) ("No store access here… Pure = easy to unit test"), and `mutate`'s doc in [canvasStore.ts:74-82](../../src/state/canvasStore.ts#L74-L82). **Why it helps undo and autosave:** there is exactly one write path, so "is this an undo step?" is answered by one flag at one call site (`snapshot: false` or not), and every write bumps `rev` so the 500 ms debounced autosave never misses a change. If a card moved nodes itself with React Flow's own APIs, undo would not see it and the layout rules would live in many places.

**Pattern 2 — pub/sub for dependency inversion.** The store must react to hand-drawn edges with feature logic, but the store cannot import the feature (that would be an import cycle: feature imports store). So the store exposes `onEdgeCreated` and the feature registers a listener at module load ([canvasStore.ts:29-37](../../src/state/canvasStore.ts#L29-L37)). The listener runs as a microtask so the store's own `set` has finished first. Trade-off: behaviour depends on the module being imported somewhere (it is — by every card), and the old module would double-register if ever imported.

**Pattern 3 — optimistic placeholders + a status machine.** Run inserts finished-shaped nodes immediately with `status: "queued"`, then patches `generating → ready | failed` as the engine reports. The screen is responsive at once, each card fails independently, and the insert is the only undo step. The status patches are deliberately not snapshotted — "hydration is NOT snapshotted — it's background data arriving, not a user action" ([canvasStore.ts:6-9](../../src/state/canvasStore.ts#L6-L9)).

**Pattern 4 — content keyed by node id.** Blobs live in IndexedDB under `genimg:<nodeId>` / `genvid:<nodeId>`; the node only carries the key. Canvas JSON stays small; media survives restarts; the object-URL cache is a session-only accelerator. (The key is the node id, not a hash of the bytes — so two identical renders are two entries.)

**Pattern 5 — structural no-overlap.** Rather than "lay out, then detect collisions", the keep cards and the pile share one column and the pile *is* a slot (`keepPileColumn`, [autoLayout.ts:52-56](../../src/canvas/autoLayout.ts#L52-L56)); batches get disjoint columns by index; sections are pushed apart once (`separateSections`). The `seq` stamp and `batchesOf` ordering make this deterministic regardless of array reshuffles. Tests guard the invariants (no overlap, idempotence).

**Pattern 6 — paint order by array position.** Because React Flow v12 leaks node `zIndex` onto edges (comment [genFeature.ts:443-446](../../src/gen/genFeature.ts#L443-L446)), the brain cascades piles by moving nodes to the end of the array. Trade-off: array order now carries meaning, which is why ordering logic must use `seq` (see Pattern 5) and why `useStackInfo`'s zIndex-based `isTop` no longer discriminates (§5.5).

**Pattern 7 — plan, then apply.** [batchOps.ts](../../src/gen/batchOps.ts) returns *which ids* a multi-select operation would touch; [FlowCanvas.tsx](../../src/canvas/FlowCanvas.tsx) applies the patches. The plan is pure and tested; the apply is three lines.

**Trade-offs I can point at in the code:** self-managing layout means users cannot hand-arrange generator trees (the header says so); every Rearrange animation frame writes the store (fine at this scale, and `rearrangeTween?.kill()` prevents pile-ups); undo does not cover pick/like/collapse (cheap, reversible toggles); and model/aspect/batch/duration tweaks are not undo steps either.

**How to extend.**
- *New result kind* (say `genAudio`): add the type to [types.ts](../../src/types.ts), add it to `RESULT_KINDS` ([genFeature.ts:68](../../src/gen/genFeature.ts#L68)), write a `generateX` that builds nodes with the curation fields and uses `insertBatch`, register the card in `nodeTypes` ([FlowCanvas.tsx:318-328](../../src/canvas/FlowCanvas.tsx#L318-L328)), teach `isImageSource`/`isVideoSource` in [edgeRules.ts](../../src/canvas/edgeRules.ts) if it can be a reference, and add a branch to `useStackInfo`.
- *New generator setting*: add the field to `GenNodeData` ([types.ts:29-43](../../src/types.ts#L29-L43)), a pill button that `patch`es it, read it in `generateImages/Videos`, and (optionally) a `batchOps` plan + menu item.
- *Turn piling back on in Rearrange*: change the two lines at [genFeature.ts:845-846](../../src/gen/genFeature.ts#L845-L846) to `collapseRefs` and `curateBatch(…, false)` — and update the tests, which currently assert the opposite.

---

## 8. Things that trip people up

1. **Rearrange does not pile anything right now.** The README, the doc comments above `rearrange`/`curateBatch`/`collapseRefs`, and the tooltip all describe piling; the code says "piling is retired for now" ([genFeature.ts:843-844](../../src/gen/genFeature.ts#L843-L844)) and the tests assert everything expanded. Piling still happens on **pick** (`togglePick` → `curateBatch(…, false)`) and on the **refs chip** / **hand-drawn ref into a collapsed pile**.
2. **Three files are dead:** [imageGenFeature.ts](../../src/gen/imageGenFeature.ts) (only its test imports it), [GenNode.tsx](../../src/canvas/nodes/GenNode.tsx) (not in `nodeTypes`), [PlusButton.tsx](../../src/canvas/nodes/PlusButton.tsx) (no importer). README rows 39-41 and CODE_TOUR line 35 still point at them. Consequently `newGenFromImage`/`newVideoFromMedia` have no UI entry point today.
3. **CODE_TOUR's "Life of a Run click" step 3 is stale** (it says references auto-pile on Run) — that was the old brain ([imageGenFeature.ts:129-130](../../src/gen/imageGenFeature.ts#L129-L130)); the live brain calls `rearrange` when the batch settles instead.
4. **"Blue" edges are orange.** Docs say picked edges are blue; `TONE_STROKE.accent = "#e8762c"` ([FlowEdge.tsx:14](../../src/canvas/edges/FlowEdge.tsx#L14)) and `.select-btn.picked` is `#ff8a3c`. The *reference input handle* is the blue thing.
5. **What is and is not an undo step** (see §5.1 (d)). Undo after a pick does not un-pick; undo after Run removes the whole batch; undo after Rearrange restores every position in one go. If you press undo **during** the Rearrange tween, my reading is that the running tween keeps writing interpolated positions over the restored ones until it ends.
6. **`deleteUnpicked` deletes liked cards too** — the keep set protects them from piling, not from this delete ([genFeature.ts:703-705](../../src/gen/genFeature.ts#L703-L705)).
7. **Queued cards can be piled** — `isKeep` protects `status === "generating"`, not `"queued"` ([genFeature.ts:607](../../src/gen/genFeature.ts#L607)). Picking while a batch is still queued will pile the queued siblings (they expand again when `rearrange` runs at settle).
8. **Replacing a slot keeps the old image node.** `setFrameUpload` and the `onEdgeCreated` slot rule remove the old **edge** only. The frame dock (`assignFrame`, chapter 06) additionally removes its own `frameClone` duplicate.
9. **Column math assumes portrait placeholders.** `addRefUploads` reserves `172 × 330` per new file ([genFeature.ts:493](../../src/gen/genFeature.ts#L493)); landscape files hydrate to `272 × 189` ([controller.ts:277](../../src/state/controller.ts#L277)), so the column looks uneven until the next `expandRefs`/Rearrange.
10. **`@N` is not interpreted** by the engine; it is a label (§4.15), and its numbering follows the nodes array, which piles reorder.
11. **Batch index after deleting a whole batch.** If all cards of batch A are deleted, the next Run's `batchIndex` equals the number of *remaining* batches and can momentarily share a column with batch B; the settle-time `rearrange` re-indexes every batch, so it self-heals.
12. **spawnGens writes a different edge/data dialect** (`slot: "frameFirst"`, `model: "veo-3.1"`, `ingredients`) that the brain does not read — §5.6. Edges still render (the target handle is right), but they are neither slots nor ingredients to `genFeature.ts`, and no test covers this file.
13. **`useStackInfo` quirks** — every pile member reports `isTop` (all `zIndex 0`), and stacked `genVideo` results without a ref edge get no badge (§5.5).
14. **Windows/WebView2 reality:** Rearrange honours `prefers-reduced-motion` and skips the tween; tests skip it because there is no `document`. The video hover preview mounts a real `<video>` decoder only for the hovered card — keep that rule if you touch [GenVideoNode.tsx](../../src/canvas/nodes/GenVideoNode.tsx).
15. **React Flow v12 quirks you will meet here:** edges created in the same tick as their nodes are dropped until `refreshEdges` re-maps them ([canvasStore.ts:97-100](../../src/state/canvasStore.ts#L97-L100), [FlowCanvas.tsx:279-285](../../src/canvas/FlowCanvas.tsx#L279-L285)); node `zIndex` hides edges (hence array-order piles); handles that change with mode need `useUpdateNodeInternals` ([VideoGenNode.tsx:47-48](../../src/canvas/nodes/VideoGenNode.tsx#L47-L48)).
16. **Selectors that return arrays/objects need `useShallow`** or React loops forever — the comments at [ImageGenNode.tsx:41-43](../../src/canvas/nodes/ImageGenNode.tsx#L41-L43) and [stackInfo.ts:17-18](../../src/canvas/stackInfo.ts#L17-L18) are the warning signs; [noteBits.tsx:18-19](../../src/canvas/nodes/noteBits.tsx#L18-L19) solves it by selecting a joined string instead.

---

## 9. Check yourself

1. **Where does the third card of a first 9:16 batch land for a generator at (0,0)?** — `colX = 380 + 120 = 500`; column total 991 centred on y = 120 → cards at y = −375.5, −36.5, 302.5; the third is at (500, 302.5).
2. **Which undo steps does one Run click create?** — One (the `insertBatch` mutate). Status/blob patches are not snapshotted; the settle-time `rearrange` adds its own single step.
3. **I picked one of four results. What did the edges become?** — picked: `tone: "accent"`; the three others: `tone: "dim"`, two of them `hidden`, the top pile member visible with `countLabel: 3`.
4. **Why do piles use array order instead of `zIndex`?** — React Flow v12 leaks node `zIndex` onto connected edges and hides them ([genFeature.ts:443-446](../../src/gen/genFeature.ts#L443-L446)).
5. **How does a hand-drawn connection reach the brain without the store importing it?** — `canvasStore.onConnect` calls `notifyEdgeCreated`, which runs the listeners registered via `onEdgeCreated` as a microtask; the brain registered one at module load.
6. **Can a video be dragged into a video generator's blue input?** — Only if the generator is Omni Flash **and** in Ingredients mode (`videoRefsAllowed`); frame slots never accept videos.
7. **What keeps a full slot when `curateBatch` piles?** — picked, liked, consumed (feeds another generator), or `status === "generating"` cards.
8. **What does Rearrange do today to a generator with 5 references and two batches?** — `expandRefs` (full left column), `curateBatch(…, true)` per batch (two full columns at batch index 0 and 1), push sections apart, stack notes above, tween from old to new positions. No piles.
9. **Which pure function guarantees a pile cannot overlap kept cards, and how?** — `keepPileColumn`: it lays out `[...keeps, pileTop]` as one column, so the pile's anchor is a real slot below the last keep.
10. **Why is `seq` stamped on results?** — Because piles reorder the nodes array; grouping and column index must come from creation order, not array position.
