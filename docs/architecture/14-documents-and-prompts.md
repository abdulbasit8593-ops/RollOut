# 14. The Documents tab and the Prompts plugin

## Purpose

A short talking-head ad starts as a **script**: a Word file with a few alternative openings ("HOOK 1", "HOOK 2") and a main body ("BODY"). The Documents tab (titled **Brief** in the tab strip; its id stays `docs`) turns that file into a **tree** the rest of the app can work with: a document has **groups** (each one a hook or a paragraph), a group has **lines** (one spoken sentence each), and a line carries **b-roll marks** (a few highlighted words that a cut-away clip should cover), **extra words** (bridging words like "So," or "okay?" said around the line), a **duration** and a **model** choice. The goal is that every line becomes one video generator on the canvas with a ready-made prompt, every b-roll mark becomes either an image generator or the real Library clip the user picked, and the whole tree can be read and written by an agent without a human at the keyboard.

We achieve this with three layers. A **pure core** ([docsCore.ts](../../src/docs/docsCore.ts)) holds every rule — how a `.docx` is read, how headers are recognised, how marks survive a rewrite — as functions with no store, no screen and no disk, so they are unit-tested in Node. A **store** ([docsStore.ts](../../src/docs/docsStore.ts)) keeps the one current copy of every document and writes it through to its own IndexedDB database on every change. The **views** ([DocsView.tsx](../../src/docs/DocsView.tsx), [TextEditor.tsx](../../src/docs/TextEditor.tsx)) show the tree and turn every gesture into a `docs.*` **command** on the one command bus, so the same door serves the user, the action log and an agent. A **builder** ([canvasBuilder.ts](../../src/docs/canvasBuilder.ts)) reconciles the tree into two canvases and stamps every card with the line or mark it came from, so pressing "Build canvases" again updates in place instead of wiping the user's layout; every card it makes goes through `createNode`, so its box is the one its manifest declares.

The **Prompts plugin** ([src/plugins/prompts/](../../src/plugins/prompts/)) is the recipe book beside it: reusable prompt texts, each with named **versions** ("Human", "Objects") and example images of what the text produced, so a prompt is found by the *look* of its pictures rather than by re-reading words. A **picker** overlay drops a version's text into a generator's prompt box or into a document's master prompt; while it is open it is a blocking key **modal**, so Escape closes it and nothing underneath reacts. It is **retired by default**: the first boot after the tab plan switches it off once (see the Decisions table), so its tab, picker and book buttons are absent until the person switches it back on in Settings → Plugins. Its data is never touched. It is an ordinary plugin: a tab, one overlay, four commands, its own database, and nothing in the shell knows its name.

Both surfaces draw their pictures through the app's one **card media layer** — the assigned clip of a b-roll mark and every prompt tile show a 480 px thumbnail made once and kept, never a full poster or a full example image, and a clip plays on hover over its picture without a blank frame.

## Words you need

| Term | Meaning |
| --- | --- |
| script | the text of an ad; a `.docx` or `.txt` file, or text typed straight into the tab |
| hook | an alternative opening line of the script (not a React hook — this chapter says "React hook" for those) |
| paragraph | a block of the main script body |
| group | one hook or one paragraph; a `DocGroup` holding lines |
| line | one spoken sentence; a `DocLine` |
| index string | a line's label: `H2-L3` = third line of the second hook, `P1-L2` = second line of the first paragraph |
| b-roll mark | a highlighted stretch of a line (a `BrollMark`) that a cut-away clip should cover; stored as character offsets plus the words themselves |
| extra words | bridging words spoken before (left) or after (right) a line; kept apart from the line text |
| spoken text | left extras + line + right extras, joined — everything the character says |
| master prompt | the style / character text every line's prompt starts with; carries a voice (`she` / `he`) |
| line prompt | `"<master prompt> She says: \"<spoken text>\""` — the text a video generator receives |
| stamp | a small id (`lineId` or `markId`) written into a canvas card's data so the app can find "the card of this line" later |
| reconcile | compare what exists with what should exist: add the missing, patch the changed, remove the gone |
| completeness | whether a line or a mark is "done" — a take of its generator is picked, or the mark has a clip |
| clip | a Library item (a `ClipRef`: item id, name, poster key) assigned to a b-roll mark |
| the Library seam | the interface core owns ([libraryAccess.ts](../../src/state/libraryAccess.ts)) through which Documents reaches the Library plugin without importing it |
| command | the one way a user action changes data: a named, schema'd request on the command bus (`docs.markBroll`) |
| UI-only command | a command an agent may not dispatch (`agentVisible: false`) — reserved for the user's own decisions |
| `useDraft` | a small React hook in `DocsView.tsx`: the field's text stays local while typing and the command fires after a pause or on blur |
| contentEditable | an HTML attribute that makes a `<div>` typeable; `"plaintext-only"` forbids pasted formatting |
| uncontrolled row | a text row React seeds once and never re-renders; the DOM owns the text so the caret never jumps |
| secret | a setting stored in the OS keychain (or the warned fallback) and never in an event, log or snapshot; here `docs.openrouterApiKey` |
| OpenRouter | a web service that forwards chat requests to many AI models; the tab asks `openai/gpt-4o-mini` to split a script |
| prompt entry | a `PromptEntry` in the Prompts library: title, kind (image / video), versions |
| version | a named variant of a prompt (`PromptVersion`) with its own text and its own example images |
| example image | a `PromptImage`: bytes in the shared blob store under a `promptimg:` key, plus width / height |
| the picker | the Prompts plugin's overlay (`PromptPicker`) that generators and documents open to choose a version |
| blob store | the shared IndexedDB store of raw bytes reached by key; a `blobKey` names one entry |
| card media layer | `src/media/card/`: the one way any surface draws a clip's picture (`CardPicture`), its hover video (`CardMedia`) and its waveform; a surface off the canvas uses it with `zoomAware={false}` |
| thumbnail tier | the 480 px WebP `thumb:<sourceKey>` made once from a stored picture and kept in the blob store; what every small tile shows |
| owner | the name under which a surface asks the media scheduler for a picture (`docs.card:<markId>:<id>`); one mount, one owner |
| video slot | the media plane's count of live `<video>` elements per surface; the Documents clip cards share the `docs.card` slot |
| key surface / modal | a region that owns key bindings (`tab:docs`, `library.preview`); a modal (`prompts.picker`) pushes its key table above every surface while it is open |

## How it works

### The data tree

```text
DocEntry   (one per project — id, name, projectId, wordMin / wordMax, masterPrompts[], source[], usedSource[], blockAssigns?)
 └── groups[]: DocGroup { id, kind: "hook" | "paragraph" }
      └── lines[]: DocLine { id, text, durationSec, model, leftExtras[], rightExtras[], startFrame?, endFrame? }
           └── brolls[]: BrollMark { id, start, end, text, clip?, startFrame?, endFrame? }
                └── clip?: ClipRef { itemId, name, posterKey? }      ← a Library item

index strings:  H1-L1  H1-L2  H2-L1  P1-L1  P1-L2 …   (hooks count among hooks, paragraphs among paragraphs)
```

`source[]` is every paragraph of the uploaded file in order; `usedSource[]` says which of them landed in a group; `blockAssigns[]` is the Text editor's per-block routing. The types live in [types.ts](../../src/docs/types.ts). A new line defaults to 8 seconds and the `veo-3.1` model; a new document defaults to a 14–22 word range. `DocModel` is the script's own two-word vocabulary (`"veo-3.1" | "omni"`) and `MODEL_DURATIONS` lists the seconds each allows (`8 / 6 / 4`, and `10 / 8 / 6 / 4`).

### The modules

```text
 .docx / .txt file                  Settings → Plugins → Documents (the secret docs.openrouterApiKey)
      │ fflate unzip → word/document.xml            │ settingsService (keychain / fallback)
      ▼                                             ▼
 ┌────────────────────────────────────────────────────────────────────────┐
 │ docsStore.ts   (zustand `useDocs`)                                     │
 │   docs, selectedId, focusedGroupId, activeBroll, midTab, extras …      │
 │   persist → IndexedDB "broll-docs"  (stores: docs, settings)           │
 └──────────┬──────────────────────────────┬──────────────────────────────┘
            │ pure rules                    │ read by
            ▼                               ▼
 ┌─────────────────────────┐   ┌──────────────────────────────────────────┐
 │ docsCore.ts (pure)      │   │ DocsView.tsx — the tab (surface tab:docs)│
 │  docx → paragraphs      │   │   DocNav: master prompts, Structure |    │
 │  matchHeader/autoStructure│  │   B-Rolls, Upload                        │
 │  buildIndexes, words    │   │   Editor: name, word slider, Build,      │
 │  addMark/refindMarks    │   │   Export, [Text editor | Structure]      │
 │  mergeLines/splitLineAt │   │   ClipCard → the card media layer        │
 │  lineJson/documentJson  │   │   right: the Library embed (the seam)    │
 │  linePrompt             │   │  TextEditor.tsx (¶ blocks)               │
 └─────────────────────────┘   └───────────────┬──────────────────────────┘
            ▲                                  │ every gesture = dispatch("docs.*")
            │                                  ▼
            │              ┌────────────────────────────────────────────┐
            │              │ commands/defs/docs.ts (28) + bridges.ts (3) │
            │              │   the handlers call the store's actions      │
            │              └───────────────┬────────────────────────────┘
            │ linePrompt, lineSpokenText   │ docs.buildCanvases
 ┌──────────┴───────────────────────────────▼─────────────────────────────┐
 │ canvasBuilder.ts — every new card through createNode                   │
 │   open target:   canvasStore.mutate (one snapshot) + saveNow()         │
 │   closed target: load (migrateDoc) → reconcile → save, on the canvas lane│
 │   "{doc} · UGC"      video generators stamped lineId                    │
 │   "{doc} · B-Rolls"  image generators / media cards stamped markId      │
 └────────────────────────────────────────────────────────────────────────┘
            ▲ reads useDocs + the live canvas through the graph index (completeness.ts)
 ┌──────────┴──────────────┐
 │ canvas/LinesNav.tsx     │  the "Lines" panel of the canvas's left dock — jumps to a stamped card
 └─────────────────────────┘
```

The tab itself is registered in [hostWiring.ts](../../src/plugins/hostWiring.ts) as the core tab `docs` (title "Brief", order 10, project scope, icon `FileText`). Documents is a **core slice**, not a plugin: it lives in `src/docs/`, its commands are core commands, its key surface `tab:docs` is one of the core surfaces in [coreSurfaces.ts](../../src/shortcuts/coreSurfaces.ts), and its one secret is declared under the pseudo-plugin id `docs` in [settingsWiring.ts](../../src/state/settingsWiring.ts).

### Life of an upload (`.docx`)

1. The user clicks **Upload document** (in `DocNav`, or in the empty state). `uploadDocument` in the store creates a detached `<input type="file" accept=".docx,.txt">` and clicks it — the plain browser picker, which hands over the bytes the same way in the desktop shell and in a browser.
2. A `.docx` is a ZIP; `unzipSync` (fflate) opens it in memory and `word/document.xml` goes to `docxXmlToParas`. That function is a regex scan, not an XML parser: it splits on `<w:p>`, turns `<w:tab/>` and `<w:br/>` into spaces first (so two words separated only by a tab do not glue together), collects every `<w:t>` run, unescapes the five XML entities, squeezes whitespace, drops empty paragraphs, and flags a paragraph `strong` when it has a Heading style or any bold run. A `.txt` goes through `textToLines` with every line `strong: false`. A parse failure toasts "Couldn't read that file" and stops.
3. `importParas` runs `autoStructure(paras)`. `matchHeader` recognises the shapes real scripts use — `HOOK 1` alone, `HOOK 1This will…` (a bold header glued to its content), `HOOK 2: "…"`, `BODY`, `BODY (VO):`, `BODYFirst, apples…`, and a bare `HOOKS` after which every paragraph is its own hook. A header is accepted only when it has a number, a separator, nothing after it, or the paragraph is `strong` — so a sentence that merely starts with "Hook them with…" stays content. A header opens a group (its glued rest becomes line 1); other paragraphs join the current group; paragraphs before the first header are ignored; **one source block is exactly one line** (`splitIntoLines` never splits sentences).
4. The document is built with `newId("doc")`, the file name (extension stripped), the active project's id, `source`, `usedSource`, the 14–22 word range. **One document per project**: when the project already has one, the new entry keeps the old `id` and the old `masterPrompts`.
5. The store selects it, focuses the first group, shows the Text editor, and `persist(id)` writes it to the `docs` object store. A toast says "Auto-structured: N hooks · M paragraphs" or "Imported N lines — no HOOK/BODY headers found, structure it manually or with AI"; the Terminal gets a `docs` line.

An agent takes the same road through text: `docs.importText { name, text }` calls `importText`, which is `importParas` minus the picker — one paragraph per line, the same header rules. A script whose BODY has no inner headers lands as ONE paragraph group; `docs.splitGroup { groupId, atLineId }` cuts a group before a line into a new group of the same kind right after it, and `docs.moveLine { lineId, toGroupId, index? }` carries a line — marks, extras, frames and settings — into another group, so an agent structures the body into scenes without deleting and re-adding lines.

### Life of typing inside a line (Structure tab)

Each line's text is a `contentEditable="plaintext-only"` `<div>` inside `LineBlock`. The key router leaves every key typed into it alone (a text field keeps its keys), so Enter, Backspace and Delete below are the row's own.

1. Typing fires `onInput` → `commitSoon`, which restarts a 350 ms timer. When it fires, `commitNow` reads `textContent`, swaps non-breaking spaces for normal ones, and if the text differs dispatches `docs.setLineText`.
2. The handler calls `updateLineText`, which stores the text **and** re-anchors every mark with `refindMarks`: each mark's words are searched again in order (so repeated words keep their order); a mark whose words are gone is dropped; clips and frames ride along on the survivors.
3. The editable `<div>` is keyed by `${line.id}:${nonce}`, so React does not rebuild it on every keystroke and the caret stays put. On **blur** the component commits and bumps `nonce`, remounting the div with clean `lineSegments` so the highlight spans line up with the re-found marks.
4. **Enter** commits, reads the caret offset (`caretOffsetIn`, a TreeWalker over the text nodes) and dispatches `docs.splitLine { offset }` → `splitLineAt`: the head keeps the marks that end inside it, the tail (a new id, no extras, no frames) keeps the marks that start in it re-based, and a mark straddling the cut is dropped. **Backspace at offset 0** dispatches `docs.mergeLine { direction: "up" }` → `mergeLines` appends this line to the previous one and shifts the absorbed marks. **Delete at the end** merges down. **Escape** blurs. After a split or merge the store sets `caretTo`; the target `LineBlock` consumes it and places the caret with `setCaretAt`.

### Life of "Mark as B-Roll" and of assigning a clip

1. The user drag-selects words and releases. `onMouseUp` checks the selection lies inside this line, commits pending text first (so offsets match the store), walks the text nodes to turn the DOM range into `start` / `end` offsets, and shows a floating **Mark as B-Roll** button above the selection.
2. Clicking it dispatches `docs.markBroll { start, end }`. The handler resolves the range with `rangeFor` (explicit offsets here; an agent may pass `text` and `occurrence` instead), refuses an overlap with `BAD_PARAMS`, and calls `markBroll` → `addMark`: clamp the range, trim spaces, snap the offsets to the trimmed words, refuse empty or overlapping ranges, insert sorted by `start`. The Terminal gets a `broll` line: `marked "biofilm" on H1-L1 (1 on this line)`.
3. A `BrollRow` appears under the line ("no clip yet"). Clicking it dispatches `docs.setActiveBroll` — the mark becomes the **target** and the row says "← pick a clip in the Library panel". Clicking a highlight while not editing dispatches `docs.unmarkBroll`.
4. The right side of the tab is the Library plugin's own screen in embed mode: `<LibraryEmbed embed={{ mode: "docs", onPick }} />`, taken from the seam (`useLibraryAccess().EmbedView`). In `docs` mode it filters to videos and mounts its `ItemPreview`. `onPick(item)` dispatches `docs.assignClip { lineId, markId, itemId }`; the handler reads the item through the seam's store (`NOT_AVAILABLE` when the plugin is off, `NOT_FOUND` for an unknown id) and writes a `ClipRef`. The `ToolsRail` button on the far right toggles `libOpen.docs`.
5. The row now shows a `ClipCard`, drawn by the card media layer:

```text
 ClipCard (remounts when the Library plugin comes or goes — key on lib.present)
   pictureKey = the mark's posterKey ?? the item's posterKey ?? (an image) the item's stored bytes
   source     = cardMediaFrom({ kind, posterKey: pictureKey, handle, avgColor, width, height })
   owner      = "docs.card:<markId>:<useId()>"            one mount, one scheduler owner
   <CardMedia zoomAware={false} cssLongEdge={156} priority=visible
              hovered={hover} surface="docs.card" owner={owner} source={source} />
     ├ the picture: the 480 px thumbnail of pictureKey, decoded before it shows, over the
     │   average colour until then (never a broken-image glyph)
     └ hover (controlled by the card's own mouseenter / mouseleave):
         lib.useItemSrc(item) is asked NOW, only while hovered → an ephemeral handle
         → the clip mounts in the `docs.card` video slot, muted, revealed on its first frame
   an image the Library has not pictured yet → the file itself (the one fallback)
   ×  → docs.assignClip { itemId: null }
```

A double-click on the card sets the store's `libPlayer`, which nothing reads (see the trip-ups); the visible preview of a clip is the embed's own `ItemPreview`.

### Life of the Text editor

`TextEditor` shows the raw script as neutral blocks (¶1, ¶2 …) — no roles here; that is the Structure tab's job.

1. `blocksRef` is seeded from `doc.source` (plus the saved `blockAssigns`) once per `docId:updatedAt`; an empty source gives one empty block. Each block is a `TeRow` whose `<div contentEditable="plaintext-only">` receives its text **exactly once** in an effect; typing mutates the DOM and the ref through `onCommit`, and React never renders the text again. That is why the caret never jumps.
2. **Enter** splits the block at the caret (the tail is unrouted); **Backspace at a block's start** merges it into the previous one (the previous block's routing survives). Both bump `version` so the rows remount, then `focusRow` places the caret.
3. **Right-click** a row → the app context menu offers `→ Hook n` for every hook the parser sees in a dry run of `structureBlocks`, `→ New hook`, `→ New paragraph`, and — only when the block is routed — `Auto (continue previous)`. The gutter shows `→H2`, `→H+` or `→P` instead of `¶n`.
4. **Leaving** the tab (or switching documents) applies the edits: `useEffect(() => apply, [apply])` returns `apply` as the cleanup. It skips when nothing is routed and the text equals `doc.source`; otherwise it calls the store's `applyBlocks`, which runs `structureBlocks` (the header rules plus the manual routing) and then does the important thing: **a line whose text is unchanged keeps its old `DocLine` object** — same id, marks, extras, duration, model — through a text → old-lines map. Canvas stamps therefore stay stable and a rebuild does not churn. A toast reports "Restructured — N hooks · M paragraphs".

### Life of "Structure with AI"

Offered only when the Structure tab shows zero groups (the "Divide the script" empty state).

1. The button dispatches `docs.aiStructure` — a UI-only command, because it spends the user's key.
2. `aiStructure` asks `resolveOpenRouterKey()` ([openrouterKey.ts](../../src/docs/openrouterKey.ts)). The **only** source is the declared secret `docs.openrouterApiKey`, read through `settingsService.has` / `require`. The webview never reads the environment; without the secret the toast says "No OpenRouter key — set it in Settings → Plugins → Documents → OpenRouter API key" and nothing is sent.
3. The source paragraphs are numbered `0: text`, `1: text` … and `fetch`ed to `https://openrouter.ai/api/v1/chat/completions` with `Authorization: Bearer <key>`, model `openai/gpt-4o-mini`, `temperature: 0`, and a system prompt that demands strict JSON `{"groups":[{"kind":"hook"|"paragraph","lineIndexes":[…]}]}` and forbids header-only lines inside a group.
4. The reply is stripped of code fences and parsed; a kind is `hook` only when it says exactly `"hook"`; every integer index that exists in `source` becomes a line; empty groups are skipped; zero groups is an error. `patchDoc` replaces `groups` and `usedSource`; the toast says "AI structured: N blocks", the Terminal gets an `ai` line. Any failure toasts "AI structuring failed — check the console".

### Life of "Build canvases"

1. The **Build canvases** button (disabled with zero groups) dispatches `docs.buildCanvases { docId }` ([bridges.ts](../../src/commands/defs/bridges.ts)). The handler inits the docs store and the Library store through the seam, refuses an empty document (`EMPTY_DOC`) and a document of another project (`WRONG_PROJECT`), and calls `buildDocCanvasesReport`.
2. `ugcSpecs(doc)` makes one spec per line: `label` (`H1-L1`), `lineText` (the spoken text), `prompt = linePrompt(masterPrompts[0], lineSpokenText(line))`, `durationSec`, and `videoModel = docVideoModel(line.model)`.
3. `docVideoModel` is the **one place** the script's vocabulary meets an app model id: `"omni"` → `"omni-flash"`, anything else → `defaultVideoModelId()` from the gen-kit catalog. The generator type ids come from `generatorTypeId("video")` / `generatorTypeId("image")` (an empty string when no provider is armed, so an untyped card can never match); the image model from `defaultImageModelId()`. Nothing else in the file spells a model or a type.
4. `upsertCanvas(doc, "UGC", reconcileUgc)` finds the canvas named `"{doc} · UGC"` in this project (from the canvas metas, never a whole document). When it is the **open** canvas it edits the live store with `mutate` (one undo snapshot) and `saveNow()`; otherwise, **on the canvas lane**, it loads the stored `CanvasDoc` through `migrateDoc` (or creates one with `SCHEMA_VERSION`, zoom 0.8), reconciles and saves it, then appends a new id to the workspace index. If the target canvas opens while the lane is busy, the live branch takes over; `saveNow` always runs outside the lane.
5. `reconcileUgc` keys the existing video generators by `data.lineId`: a card whose line is gone is removed; a card whose prompt / duration / model changed is patched **in place** (position untouched — an untouched line stays byte-identical on the canvas); a new line gets `createNode(videoGenType(), …)` at `x: 90, y: 90 + i × 360`, nudged down-right by `freeSpot` when the spot is taken, with `data { prompt, videoModel, mode: "frames", durationSec, batch: 1, lineId, label, lineText }`. The box is the generator manifest's (440 × 212), never a literal in the builder.
6. The same for `"{doc} · B-Rolls"` with `brollSpecs(doc, items, roots)`, rows 380 px apart: a mark with an assigned clip becomes `createNode("asset", …)` with `kind`, `name`, `path` from the item's first live location, `blobKey`, `posterKey`, `durationSec`, `width`, `height`, `markId` — its box from the media card's manifest, and no status word (a card with a handle and no `needsProbe` is ready); a bare mark becomes an image generator with `{ prompt: mark.text, model: defaultImageModelId(), aspect: "9:16", batch: 1, markId }`. A mark that flips clip ↔ gen is dropped and re-added. A mark whose clip is not in the Library any more falls back to the generator.
7. `refreshTabs()` makes the new canvases visible in the tab strip; the Terminal gets `build "doc" → UGC: +3 ~0 −0 · B-Rolls: +2 ~0 −0`; the handler emits `canvas.changed { reason: "docs-build", live, added, updated, removed }` per canvas; the tab toasts the summary. Later, when a generator runs, `resultName` in [genFeature.ts](../../src/plugins/gen-kit/genFeature.ts) names its results `"P1-L1 - First, apples."` from the `label` and `lineText` stamps.

```text
 docs.buildCanvases
   ├─► upsertCanvas("UGC",     reconcileUgc   ∘ ugcSpecs)
   ├─► upsertCanvas("B-Rolls", reconcileBroll ∘ brollSpecs(items, roots))   ← the Library through the seam
   ├─► refreshTabs()
   └─► canvas.changed per canvas

 upsertCanvas:  the open canvas → mutate (1 snapshot) + saveNow()
                a closed canvas → onCanvasLane( load → migrateDoc → reconcile → save )

 reconcile:  existing cards keyed by stamp (lineId | markId)
     gone from the doc → remove     changed → patch data, keep position     new → createNode at a free spot
```

### The jump back from the canvas

The canvas's left dock has a **Lines** panel ([LinesPanel.tsx](../../src/sidebar/LinesPanel.tsx) → [LinesNav.tsx](../../src/canvas/LinesNav.tsx)) with three tabs: Lines (grouped by `H1` / `P1`), B-Rolls, and Other (media on this canvas tied to no line). Each row shows a dot (a take is picked = done) and a heart (a take is liked). Clicking a row calls `jumpToStamp`: a card with that stamp on the open canvas (found through `canvasIndex.current()`, never a store scan) is selected (a selection-only `mutate` with `snapshot: false`) and framed with `fitView`; otherwise the panel finds `"{doc} · UGC"` or `"{doc} · B-Rolls"` by project and name, sets `pendingFocus { key, value }` in the app store, and dispatches `workspace.switchCanvas`; `FlowCanvas` consumes `pendingFocus` once the stamped card is in the graph index. No canvas yet → "Build the canvases first".

The dots come from [completeness.ts](../../src/docs/completeness.ts): `completenessIndex(nodes)` maps each stamped generator (`flow.videoGen` / `flow.imageGen`) to its stamp, then folds every result card (`data.genId`) into `{ done: any picked, liked: any liked }`. `markComplete` adds "the document assigned a clip". The panel reads it through the graph index as `useStructureDerived(completenessOf, [])`: one fold per *structure* change of the canvas (a data change, an add, a removal), never on a drag frame or a selection click, returning one joined string (`serializeIndex`) so React re-renders only when a fact changes. The "Other" list is the same kind of primitive fold (`othersFold`). Pick and like are data patches that never touch a run, which is why the index reads node **data**, not run state. It is live-canvas-only.

### Keys on the Documents tab

The key router gives every key press exactly one owner ([chapter 16](16-shortcuts-tests-and-styling.md)). On this tab:

```text
 the active surface is the [data-surface] root you clicked last; on this tab:
   a text field (a line, a block, the name, a master prompt)  → the field keeps its keys
   library.preview  (the embed's preview pane, after a double-click opened it)
        Esc: leave a field, else close the preview · the video transport keys · Ctrl+C an image
        then the walk goes on to the tab root → tab:docs
   tab:docs  (the tab's own surface, a core surface)
        Esc: close the Library panel — only while it is open (otherwise the key is not consumed)
        extends → app (Ctrl+Z / Ctrl+Y, history)
   prompts.picker  (a MODAL while the picker is open, pushed by the Prompts plugin)
        Esc closes it — even from its search box; nothing below it acts
```

So with the preview open, the first Escape closes the preview, the second closes the Library panel. The tab id `docs` is the core's own registration, so `coreSurfaces.ts` names it as a constant (`DOCS_TAB`); a plugin's tab id is never compared as a literal (C20).

### Export, copy and print

- **Export JSON** dispatches `docs.exportJson` (UI-only) → `documentJson(doc)` → `downloadJson` ([download.ts](../../src/utils/download.ts)). The shape is `{ schema: "broll-document", version: 1, name, wordRange, masterPrompts, groups[{ kind, index, lines[lineJson] }] }`.
- The per-line **Copy JSON** button writes `lineJson(index, kind, line, masterPrompts[0])` to the clipboard; **Copy** writes `"H1-L1 - the line text"` (`copyString`). Both are clipboard writes, not data changes.
- `docs.printJson` (agent-visible) prints `documentJson` into the Terminal and returns it — the Terminal panel's "Doc JSON" button dispatches it.

### The Documents commands

Thirty commands live in [docs.ts](../../src/commands/defs/docs.ts) and three in [bridges.ts](../../src/commands/defs/bridges.ts) (`docs.setMasterPromptText`, `docs.printJson`, `docs.buildCanvases`) — 33 `docs.*` in all. Every one is `availableWhen: "projectOpen"`; every one but `docs.buildCanvases` is `undo: "none"`, because the docs store keeps no history. `docId` is optional almost everywhere: the selected document, else the project's. Reads return ids (`docs.list`, `docs.get` with every group, line, mark and master prompt id plus the `H1-L2` index) so an agent can address a line on the next call. The model enum is built from the keys of `MODEL_DURATIONS`, never spelled in the command file. The errors are honest codes: `NOT_FOUND`, `EXISTS`, `BAD_PARAMS`, `NOT_AVAILABLE`, `EMPTY_DOC`, `WRONG_PROJECT`.

Three are **UI-only** (`agentVisible: false`): `docs.delete` (deleting a document is the user's decision), `docs.aiStructure` (spends the OpenRouter key), `docs.exportJson` (a file download; agents read `docs.get` instead). [docs.commands.test.ts](../../tests/docs.commands.test.ts) drives an agent's whole session through the bus (create → groups → lines → mark by words → assign → read back) and pins the visibility of those three.

Two doors stay direct store calls by design: the file **upload** (`uploadDocument` — a browser file picker; its text twin for agents is `docs.importText`) and the Text editor's **apply-on-leave** (`applyBlocks`). View state — the middle tab, the master-prompt editor, the active line, the collapsed sections — is plain store state, not a command.

### Text fields and sliders

`useDraft(value, commit, delay = 400)` keeps a field's text local while typing and fires the command after a 400 ms pause or on blur — one action-log row per edit, never per keystroke. The document name (`docs.rename`), a master prompt's name and text (`docs.setMasterPrompt`) use it. The word slider keeps its live values local while the thumb moves and dispatches **one** `docs.setWordRange` 250 ms after the last move; the add-line input dispatches `docs.addLine` on Enter. The duration chip cycles `MODEL_DURATIONS[model]` through `docs.setLineDuration`; the model chip toggles through `docs.setLineModel` (the duration snaps to the new model's options).

### Master prompts

`docs.addMasterPrompt` appends `"Master prompt N"` (voice `she`) and opens the `MasterPromptEditor`: a name field, **She says / He says** chips (`docs.setMasterPrompt { patch: { voice } }`), a **Library** button that renders only when `hasCommand("prompts.openPicker")` and dispatches `prompts.openPicker { mp: { docId, mpId }, kind: "video" }`, Copy, Delete, the text area, and a live preview `linePrompt(mp, "…the line itself…")`. `linePrompt` produces `"<text> She says: \"<line>\""` (`He says:` for `he`; no master prompt → just the says-part). Only `masterPrompts[0]` feeds `ugcSpecs` and the per-line Copy JSON; `documentJson` passes none, so a full export's `prompt` fields carry only the says-part.

### The Documents settings sections

[settingsSections.tsx](../../src/docs/settingsSections.tsx) registers two sections through the kernel settings-section service (`registerSettingsSection`, ids `docs-extras-left` / `docs-extras-right`, orders 10 / 20): the **Left extra words** and **Right extra words** lists. Adding a word (Enter or +) or removing a chip calls `setExtrasSettings`, which writes the `extras` key of the `settings` object store; `DEFAULT_EXTRAS` seeds them (`And`, `So`, `Listen,`, `Now,`, `Because` / `okay?`, `right?`, `you see.`, `and then…`). The `+` menus at both ends of every line list those words and dispatch `docs.addExtra`; a chip click dispatches `docs.removeExtra`. The word count of a line includes its extras. The **OpenRouter API key** field is not a section of this file: it is the declared secret under the pseudo-plugin `docs`, rendered by the Settings tab's Plugins card ([chapter 15](15-settings-terminal-processes-docs-hub-and-the-debug-hud.md)).

### The Prompts plugin

**Manifest and activation.** [manifest.ts](../../src/plugins/prompts/manifest.ts): id and namespace `prompts`, one global tab `prompts` (order 10, icon `BookOpen`), four commands, docs at `docs/index.md`. [index.ts](../../src/plugins/prompts/index.ts) `activate(ctx)` hands the context to the store (`configurePrompts`), adds the tab with `PromptsView`, mounts **one** overlay `prompt-picker` (`PromptPicker`) at the app shell, arms the picker's key modal (`armPickerModal(ctx.surfaces)`), registers the commands, and returns a disposer that disarms the modal and forgets the context; the host removes the rest (including the tab's key surface `tab:prompts`, which it registered with the tab).

**Data and storage.** [types.ts](../../src/plugins/prompts/types.ts): a `PromptEntry` has a title, a `kind` (`image` / `video`), `versions[]`, timestamps; a `PromptVersion` has a name, text and `images[]`; a `PromptImage` has a `blobKey`, optional width / height and `addedAt`. Records live in the plugin's own IndexedDB `broll-prompts` (store `prompts`, opened in [store.ts](../../src/plugins/prompts/store.ts), its closer registered, its name in `APP_DATABASES`). The library is **global**, not per project. Image **bytes** go into the shared blob store through `ctx.storageBlobs("promptimg:")` — the host allow-lists that prefix for this plugin (`legacyBlobPrefixes` in [hostWiring.ts](../../src/plugins/hostWiring.ts)) so users' libraries keep their images — and right after the bytes land, `storePicture({ sourceKey, bytes, alreadyStored: true })` primes the image's URL and makes its 480 px thumbnail `thumb:promptimg:<id>` (core writes the derived key, which lies outside the plugin's prefix). A new prompt starts with the two versions `Human` and `Objects`; `nextVersionName` continues with `Version 3`, `Version 4` …; `deleteVersion` always keeps one; deleting a prompt or a version deletes its blobs.

**Tiles.** Every example image on screen — the sidebar covers, the gallery, the expanded grid, the picker's rows — is a [PromptThumb](../../src/plugins/prompts/PromptThumb.tsx): ONE `<img>` at the thumbnail tier through `CardPictureImg` (owner `prompts.thumb:<blobKey>:<useId()>`, `zoomAware={false}`, visible priority, long edge 300 CSS px), decoded before it is shown, over the well colour until it is. The full example image is never decoded for a tile.

**The tab.** [PromptsView.tsx](../../src/plugins/prompts/PromptsView.tsx): the sidebar is covers-first (up to three exact 9:16 tiles and a `+N`; a prompt without images is a slim one-line row), with a search box and All / Images / Videos chips over `searchPrompts` (kind filter + free text across title, version names and texts, newest first). The editor pane has the title, the Image / Video switch, Delete (through `confirmDialog` — the one popup system), the version chips (click = switch, double-click = rename, × = delete), the text with **Copy prompt**, and the gallery: a dashed + tile (`addImages` — the desktop file dialog + `readFile`, else a browser file input), a fanned stack of the newest three, and the expanded grid of tiles. A tile's double-click dispatches `prompts.sendImageToCanvas`; its clipboard button transcodes the stored bytes to PNG through an off-screen canvas because Chromium clipboards want PNG. Icons are Phosphor, imported per icon path; gsap animations respect `prefers-reduced-motion`.

**The picker.** [PromptPicker.tsx](../../src/plugins/prompts/PromptPicker.tsx) reads the store's `picker` request; `null` renders nothing. On open it inits the store, clears the search, and pre-filters the kind chip to the asker's medium. Each row shows up to three covers beside one button per version; version-name chips (`Human`, `Objects` first, then the custom names in use, six at most) narrow the rows. While a request is open, `armPickerModal` keeps ONE key modal pushed through `ctx.surfaces.pushModal` (id `picker`, namespaced to `prompts.picker`, `block: true`): its one binding, Escape, closes the picker even from inside its search box (`inEditable`), and because the modal blocks, no canvas or tab key fires underneath. A press on the backdrop closes it too.

**The commands** ([commands.ts](../../src/plugins/prompts/commands.ts), registered through `ctx.commands` and auto-namespaced):

| Command | What it does | Undo | Agent |
| --- | --- | --- | --- |
| `prompts.openPicker` | opens the picker for `{ genId, kind }` or `{ mp: { docId, mpId }, kind }` | none | no |
| `prompts.closePicker` | dismisses it | none | no |
| `prompts.pickForGenerator` | replaces a generator's prompt through `applyPromptToGenerator` → `canvasStore.commitPrompt` (one undo step); refuses a non-generator with `NOT_A_GENERATOR` | internal | yes |
| `prompts.sendImageToCanvas` | drops an example image on the open canvas as an image card | internal | yes |

### Life of a prompt pick

1. A generator's live body renders a 📖 button only when `hasCommand("prompts.openPicker")` ([GeneratorLive.tsx](../../src/canvas/nodes/GeneratorLive.tsx)); the card is live while it is selected or its prompt is being edited (a generator declares `liveOn: ["select", "edit"]`, so a hovered generator stays a still card), so the button is there once the card is selected. The button carries `nodrag` so React Flow does not start a drag. The click dispatches `prompts.openPicker { genId, kind }`. The master-prompt editor does the same with `{ mp }`.
2. The overlay appears and the `prompts.picker` modal owns Escape. Clicking a version calls `pick(text)`: for a document it runs `docs.setMasterPromptText { docId, mpId, text }` — a Documents command, never the docs store; for a generator it runs `prompts.pickForGenerator { genId, text }` → `commitPrompt`, so one Ctrl+Z brings the typed prompt back. A toast says "Prompt applied", the picker closes and the modal is popped.

### Life of "copy an example image to the canvas"

`sendPromptImageToCanvas` ([canvasOut.ts](../../src/plugins/prompts/canvasOut.ts)) computes the canvas point under the screen centre with `screenToFlowPosition`, and builds ONE card with `createNode("asset", …, { selected: true })`: `path: ""`, `blobKey` and `posterKey` both the image's key, `kind: "image"`, `width` / `height`, `origin: "uploaded"` — its box from the media card's manifest, no status word (it has a handle and no `needsProbe`, so it is ready), and its picture is the thumbnail the prompt already made. It deselects everything else and appends the card with `canvasStore.mutate` (an undo snapshot). Then the plugin dispatches `view.set { view: "canvas" }` through `ctx.commands.dispatch` — a command, not a store call — and toasts "Copied to canvas".

### How Documents and Prompts feed the canvas

Both areas end on the canvas ([chapter 8](08-how-a-node-gets-onto-the-canvas.md)). Documents adds whole canvases: stamped generators whose prompts are already composed, and media cards for the clips the user chose. Prompts adds text into a generator's box and, on request, an example image as a card that can be wired into a generator as a reference. The rest — running the generator, the takes, picking one — is the canvas's and the generation kit's business; Documents only reads the outcome back through the completeness fold.

### The agent door

Every agent-visible `docs.*` command reaches the app through the localhost MCP gateway like any other command: an agent can create a script, structure it, mark b-rolls by their words, assign Library clips by id, read the tree back with `docs.get`, and build the canvases. Transcripts exist on the canvas as the Python-models plugin's transcript cards (a video card carrying `words[]`), and nothing links a transcript to a document — that is the product vision's next step, and this chapter describes only what runs.

## Decisions

### Data model

| Decision | Why | What we rejected |
| --- | --- | --- |
| `docs.splitGroup` cuts a group before a line into a new group of the same kind right after it; `docs.moveLine` carries a line, with everything on it, into another group at a position | the importer puts a header-less BODY into one paragraph, and the only way to make scenes was delete + re-add, which lost the marks (the owner's MCP test) | a smarter importer that guesses paragraph breaks; a merge-groups command (delete the emptied group instead) |
| A script is a tree: groups → lines → marks, with the line text and its marks stored together | every line becomes one generator and every mark one b-roll card; the tree is the unit the builder reconciles | a flat list of sentences (no hooks vs body); marks as a separate table (they would drift from the text) |
| One document per project; an upload replaces the content but keeps the document id and the master prompts | the script IS the project's plan; the id is what the canvases' stamps and the Terminal lines refer to; the master prompt is the project's style, not the file's | several documents per project (which one builds the canvases?); a new id per upload (every stamp orphaned) |
| A mark stores its words (`text`) as well as its offsets | `refindMarks` re-anchors marks by their words after every edit, so the text can be the editor instead of a locked field | offsets only (the first edit shifts every mark) |
| Extra words are kept apart from `line.text` | the spoken text and the JSON keep them separate; the word count and the prompt add them back | folding them into the text (the parser's block would stop matching its source paragraph, and the JSON could not tell them apart) |
| One source block is exactly one line — no automatic sentence splitting | a person decides where a line ends (Enter in the editors); an automatic split guesses wrong on quotes and ellipses | a ~24-word sentence splitter |
| The script's model vocabulary is `veo-3.1` / `omni` with `MODEL_DURATIONS` beside it | these are values in persisted user documents (a script format), not provider wiring; the durations a line may take belong to the format | renaming the format for a lint (rewrites user data) |
| Frames (`startFrame` / `endFrame`) stay in the model and the JSON export as data only | the export format keeps its shape; nothing in the tab sets them and the builder does not read them | dropping the fields (a format change) |
| The tab `docs` is titled "Brief" and the Processes tab "Activity"; ids never change (the file name of this chapter stays too) | ids are structural (key surface `tab:docs`, `view.set`, `run.show`, tests); only the words a person reads change | renaming the ids, or comparing a title in code |
| Prompts is retired ONCE: `RETIRED_CORE_PLUGINS = ["prompts"]` in corePluginSwitch.ts adds it to `kernel.disabledCorePlugins` and to the marker `kernel.retiredCorePlugins` at boot; switching it back on in Settings → Plugins keeps it on at every later boot | the owner finds Prompts not useful, yet a person who wants it must be able to bring it back for good; its data (`broll-prompts`, `promptimg:`) is untouched | `DISABLED_CORE_PLUGINS` (re-enabling lasts one session) or deleting the plugin or its data |
| Documents belong to a project (`projectId`); a document with none is adopted by the oldest project once at load | project scoping (I10) — canvases and documents per project, the Library and the Prompts global | a global document list |
| A new line is 8 s on `veo-3.1`; a new document counts words in 14–22 | the sample scripts' norms; a line outside the range is coloured, never refused | a mandatory word limit |

### Storage

| Decision | Why | What we rejected |
| --- | --- | --- |
| Documents live in their own IndexedDB `broll-docs` (stores `docs`, `settings`), written through on every change | crash-safe and simple; the canvas storage adapter stays untouched | routing documents through the canvas storage adapter |
| `openDocsDb()` is the ONE opener of `broll-docs`, and the project store reaches it by dynamic import | an `openDB("broll-docs", 1)` without the upgrade callback creates an empty database with no object stores, and `init()` then fails forever; the dynamic import avoids the import cycle | a second opener in the project store |
| `init()` is memoized (one in-flight promise) and a failed load forgets the memo | the boot, the bridges and the views all join one load; a failure must be retryable | a `ready` flag alone (a failed first load blocked every retry) |
| `broll-docs` and `broll-prompts` are in `APP_DATABASES` and register closers | the factory reset closes connections first and deletes every listed database; a database missing from the list survives a reset | a hand-typed list in the Settings view |
| The project delete cascade removes the project's documents | a confirmed project deletion must not leak documents | leaving orphan documents |
| Prompt records and prompt image bytes live in two places: the records in `broll-prompts`, the bytes in the shared blob store under `promptimg:` keys | one blob store, one URL cache, one card media layer — the Prompts tab gets thumbnails for free; a record stays tiny with fifty images | bytes inside the prompt record (huge records, no URL cache) |
| The host allow-lists the `promptimg:` prefix for the Prompts plugin | a plugin's blobs are normally prefixed by its id; users' libraries hold their images under `promptimg:` and must keep working | re-keying every user's images |
| A new example image is written by the plugin's scoped blob access, then `storePicture({ alreadyStored: true })` makes its thumbnail (core writes the `thumb:` key) | the derived thumbnail lies outside the plugin's prefix; one writer keeps every picture and its thumbnail in step | widening the plugin's prefix to `thumb:`; a thumbnail writer in the plugin |
| A thumbnail whose example image was deleted is not collected | it is a derived cache, and posters are not collected either; a factory reset clears it | deleting derived records per writer |
| The Prompts library is global | a prompt is a recipe, reused across projects | a `projectId` on prompts |

### Editing

| Decision | Why | What we rejected |
| --- | --- | --- |
| The line editor and the Text editor are uncontrolled `contentEditable` rows: the DOM owns the text while typing; React remounts a row only on structural edits, then places the caret on purpose | a controlled `contentEditable` (React re-rendering the text on every keystroke) yanks the caret; "bug-free editing is the whole point" | controlled inputs; a third-party editor |
| `contentEditable="plaintext-only"` | pasted formatting must never enter a script | a paste handler that strips HTML |
| A line commits its text 350 ms after the last keystroke and on blur; on blur the row remounts with clean segments | one command per edit, and the highlight spans must line up with the re-found marks | committing per keystroke; never remounting (stale spans) |
| Enter splits, Backspace at the start merges up, Delete at the end merges down; the key router leaves keys typed into a text row to the row | the text IS the editor; the keys people already know; a canvas Delete must never fire from inside a script | separate split / merge buttons |
| A mark that straddles a split is dropped; the tail of a split gets a new id, no extras and no frames | half a mark is meaningless; extras and frames belong to the sentence they were chosen for | splitting the mark in two |
| The Text editor applies its blocks on unmount, and a line whose text is unchanged keeps its `DocLine` identity | leaving the tab is the natural "done"; stable ids keep marks, durations, models, extras and the canvas stamps, so a rebuild does not churn | an Apply button; new ids on every apply (every rebuild would wipe the layout) |
| The Text editor's routing is a right-click menu whose hook list comes from a dry run of `structureBlocks` | the menu must offer exactly the hooks the parser will see | a fixed list of hook numbers |
| The header recogniser accepts `HOOK` / `BODY` only with a number, a separator, nothing after it, or a bold / Heading paragraph | a sentence that starts with "Hook them with…" is content | matching the word alone |
| Overlapping marks are refused (`BAD_PARAMS`), and a selection is trimmed and snapped to the words inside it | two clips cannot cover the same words; a sloppy drag must still mark the words meant | allowing overlaps; marking the raw selection with its spaces |
| Marking a b-roll commits pending text first | the offsets the button sends must match the store's text | marking against the DOM text (offsets one edit out of date) |

### Commands and undo

| Decision | Why | What we rejected |
| --- | --- | --- |
| Every action that changes a document is a `docs.*` command the tab dispatches and an agent can dispatch (I18) | one door for the user, the action log and the agent; the log narrates every edit | store calls from the view (invisible to agents and the log) |
| The docs store keeps no undo history, so every `docs.*` command is `undo: "none"`; `docs.buildCanvases` is `undo: "internal"` because its live branch snapshots | a recorded limit: documents are edited in place and persisted at once; canvas-style snapshots would need a history the store does not have | canvas-style snapshots for documents |
| `docs.delete`, `docs.aiStructure` and `docs.exportJson` are UI-only | deleting a document and spending the OpenRouter key are the user's decisions; a download needs a browser and an agent reads `docs.get` | letting an agent spend the key |
| `docs.markBroll` accepts the words (`text`, `occurrence`) — case-sensitive first, then case-insensitive — as well as offsets | an agent should never compute character offsets | offsets only |
| `docId` is optional: the selected document, else the project's | a project has one script; an agent should not need to look the id up first | a required `docId` |
| Reads return every id (`docs.get`) and error codes are specific (`NOT_FOUND`, `EXISTS`, `BAD_PARAMS`, `NOT_AVAILABLE`, `EMPTY_DOC`, `WRONG_PROJECT`) with a hint | a small model must be able to retry the right thing | a generic failure |
| The model enum is built from the keys of `MODEL_DURATIONS` | the vocabulary lives in one file; the command file never spells a model name (I15) | a second enum in the command file |
| Text fields commit through `useDraft` (400 ms pause or blur); the word slider once per drag (I19's shape) | one action-log row per edit, not per keystroke or per pixel | a command per keystroke |
| The file upload and the Text editor's apply stay direct store calls; `docs.importText` is the agent's twin of the upload | a browser file picker cannot be a command; the apply is a view-lifecycle write of blocks the user already typed | a `docs.upload` command with no file |
| `docs.setMasterPromptText` exists beside `docs.setMasterPrompt` | it is the exact door the prompt picker uses ("replace the text of one master prompt"); the picker must never import the docs store | the picker patching the store directly |
| `docs.printJson` is agent-visible and prints into the Terminal; `docs.exportJson` is UI-only | agents read; a download is a user gesture | one command for both |
| `docs.buildCanvases` emits `canvas.changed { reason: "docs-build" }` per touched canvas | the rest of the app (tab strip, Navigator, listeners) learns from fact which canvases changed | a silent storage write |

### AI structuring and secrets

| Decision | Why | What we rejected |
| --- | --- | --- |
| The OpenRouter key is the declared secret `docs.openrouterApiKey` (Settings → Plugins → Documents) and the ONLY source; `resolveOpenRouterKey` reads the settings service | secrets go through `secrets.set` into the keychain (or the warned fallback) and never ride an event, log or snapshot (C30); the webview never reads the environment, so no plugin can either | an environment variable read by a Rust command; a key baked into the bundle |
| A missing key toasts where to set it and sends nothing | the feature is optional; the app must degrade to a message, never a request without authorisation | failing silently |
| The model is `openai/gpt-4o-mini` at temperature 0 with a strict-JSON system prompt, and the reply is validated (kind, integer indexes that exist, non-empty groups) | a deterministic split; the tab must never trust a free-form reply | free-form parsing |
| AI structuring is offered only when the Structure tab has zero groups | it replaces the whole structure; with groups present the user is already past that step | a button that overwrites existing groups |
| Secrets stay masked in the Settings form and out of "Copy for AI" | secrets hygiene (C30) | showing the value |

### Building canvases

| Decision | Why | What we rejected |
| --- | --- | --- |
| Cards are stamped (`lineId`, `markId`) and the builder reconciles instead of rebuilding: patch in place, add the missing, remove the gone, keep positions | pressing Build again must not wipe hand-arranged positions or generated takes | rebuild from scratch; a "clear canvas" step |
| The target canvas is found by project + name (`"{doc} · UGC"`, `"{doc} · B-Rolls"`) from the canvas metas; the open canvas is edited live (one snapshot), a stored one in storage | the document never stores canvas ids, so it never depends on canvas internals; the live branch stays undoable | storing canvas ids in the document; always editing storage (the open canvas would show stale cards) |
| A closed canvas's load, reconcile and save run inside the canvas lane; a target that opened while the lane was busy is edited live instead; `saveNow` always runs outside the lane | a run's outcome settling on that canvas, a canvas open or an autosave can never interleave with the build's read-modify-write; a lane callback that awaited another lane call would deadlock | an unordered load + save; awaiting `saveNow` inside the lane |
| A stored canvas is loaded through `migrateDoc` before it is reconciled | a rebuild re-saves with the current schema stamp and normalisations, exactly like an open | saving a raw stored document |
| Every new card goes through `createNode` (the generator's declared 480 × 212 box, the media card's box for its kind); the builder writes no size and no status word | declared geometry has one writer, so React Flow draws its arrows on the first frame; a card with a handle and no `needsProbe` is ready by its facts | a size literal per creator; a constant `status: "ready"` |
| `docVideoModel` is the ONE mapping from the script's vocabulary to an app model id, and it is a named, reasoned I15 exception together with `types.ts`, `docsStore.ts` and `DocsView.tsx` | the vocabulary is a persisted format; the mapping must exist somewhere, and the provider-isolation test lists exactly where with a reason that self-checks for staleness | provider words scattered through core; renaming the format |
| Generator type ids come from `generatorTypeId()`, models from the catalog's defaults; `""` when no provider is armed | creation sites never spell a type or a model id; an untyped card can never match `undefined === undefined` | literal type ids in the builder |
| The builder reads the Library only through the seam and awaits its `init()` | an agent may build canvases before the Library tab ever mounted; the seam is empty (not throwing) while the plugin is off | importing the plugin's store |
| A mark whose Library item is gone falls back to an image generator seeded with the marked text | the build must succeed on a stale clip reference | failing the whole build |
| Positions: a column on the far left (`x: 90`, one row per spec) nudged by `freeSpot` when a kept card sits there | every generator's result tree grows rightward; formula positions must not land on kept cards | a layout pass over the whole canvas |
| Result cards are named `"P1-L1 - <spoken text>"` from the stamps | a take is found by its line, not by a generator id | generic names |
| Completeness is a pure fold over node **data**, read through the graph index as `useStructureDerived(completenessOf, [])` and serialized to one string for React | pick and like are data patches that never touch a run, so run events are the wrong signal; the fold runs once per structure change, never per drag frame or selection click, and a selector over the whole node array is refused by the selector gate | subscribing to `node.statusChanged`; a `useCanvas` selector over `s.nodes` |
| The jump to a stamped card reads `canvasIndex.current()` | a handler reads the index, never `getState().nodes.find` | a store scan per click |
| Completeness is live-canvas-only | cross-canvas needs a project-wide storage scan per row | scanning every canvas on every render |

### The Library seam and the clip card

| Decision | Why | What we rejected |
| --- | --- | --- |
| Documents reaches the Library plugin only through `src/state/libraryAccess.ts` — a store view, `useItemSrc`, `EmbedView`, `takeScreenshot` — with an EMPTY default that the plugin fills at activation | nothing in core may import the plugin (a test greps it); an empty store degrades to nothing instead of throwing while the plugin is off | dynamic imports (still an import); a command round trip per render |
| The embed contract (`LibraryEmbed { mode: "docs" \| "canvas", onPick, onDouble, menuExtras }`) is a protocol type | core and the plugin must agree on the picker's shape without core importing the plugin | duplicating the type |
| `ClipCard` remounts (`key` on `lib.present`) when the plugin comes or goes | the seam's empty `useItemSrc` calls no React hooks while the plugin's calls one; React forbids a hook count that changes between renders | giving the empty seam a matching hook shape (couples core to the plugin's hook count forever) |
| The clip card draws through the card media layer (`CardMedia`, built with `cardMediaFrom` from the Library item): the stored picture at the thumbnail tier, `zoomAware={false}`, visible priority | one picture writer and one decoder rule for every surface; a 156 px card never decodes a 1280 px poster | an `<img>` of the poster URL per card |
| Its hover is CONTROLLED by the card (`hovered`), its scheduler owner is `docs.card:<markId>:<useId()>`, and its video plays in the Documents' own `docs.card` slot | a Library item carries canvas node ids: writing the app's hover slot would make the hidden canvas's card play too; an owner shared with the canvas would release the canvas card's picture need (one declare replaces an owner's needs) | the canvas's hover intent across surfaces; the node id as owner |
| The clip's playable source is asked for only while hovered (`useItemSrc`) and handed to `CardMedia` as an ephemeral handle; the video is revealed on its first decoded frame | boot and the tab read zero media bytes until needed (I11); a hover shows no blank frame; core cannot import the plugin, so the seam's URL is the handle | resolving every clip's URL on mount; a separate clip-URL prop on the media layer |
| An image the Library has not pictured yet shows the file itself | an image's picture is made when the Library probes it; until then the file is the only picture, and a colour tile would hide a real image | a colour tile until a re-probe |
| `docs.assignClip` reports `NOT_AVAILABLE` when the plugin is off and the tab shows "The Library plugin is switched off" | a disabled plugin must leave an honest message, never a crash | hiding the whole right pane silently |

### Keys

| Decision | Why | What we rejected |
| --- | --- | --- |
| The Documents tab is the core key surface `tab:docs`; its one binding, Escape, closes the Library panel only while it is open and is not consumed otherwise | a key belongs to where the user is; a null run lets the walk continue to `app` | a key listener in `DocsView` |
| The embed's preview is the Library plugin's `library.preview` surface, whose walk goes on to the tab root (`tab:docs` here), so the first Escape closes the preview and the second the panel | the panel the user clicked last owns the key; nested panels close from the inside out | one Escape closing both; the preview checking the panel by hand |
| Core tab ids (`canvas`, `docs`) are constants in `coreSurfaces.ts` | both are the core's own registrations; C20 forbids comparing a PLUGIN tab id as a literal, and those come from the manifest | reading the core tab ids from a plugin manifest that does not exist |

### Prompts

| Decision | Why | What we rejected |
| --- | --- | --- |
| Prompts is a plain plugin: a tab, ONE picker overlay mounted at the app shell, four commands, its own database — nothing in the shell or the Documents tab knows its name | a disabled plugin leaves no button, no tab and no command; the Documents tab must not mount a second copy of the picker | a literal tab in the shell; a picker mounted by each caller |
| The picker's request (`{ genId, kind }` or `{ mp, kind }`) lives in the plugin's store behind `prompts.openPicker` / `prompts.closePicker` | the asker and the overlay never share React props; a request is a small serializable description | callbacks threaded through React Flow; request state in the app store |
| The open picker is a blocking key modal (`prompts.picker`, pushed through `ctx.surfaces.pushModal` by `armPickerModal`, popped when the request clears and on deactivate); its Escape works inside the search box | one owner per key: nothing on the canvas or the tab acts under an open picker, and the modal leaves with the plugin | an Escape handler on the picker's input (the modal owns Escape in capture, so it could never run); the picker checking other surfaces by hand |
| The 📖 buttons feature-detect with `hasCommand("prompts.openPicker")`; the generator's button lives on its live body | a plugin's button renders only while its command exists; nothing changes the registry between boot and render, so a non-reactive read is enough; a still card holds no controls | a reactive hook (nothing to react to); a button on the still |
| `prompts.pickForGenerator` writes through `commitPrompt` (`undo: "internal"`) | picking a prompt overwrites the typed one; one Ctrl+Z must bring it back | `updateNodeData` (never snapshots) |
| A pick for a document dispatches `docs.setMasterPromptText` | a plugin reaches another slice through a command, never its store | importing the docs store |
| A prompt has named versions, `Human` and `Objects` by default, each with its own text and images | the same idea tuned for different subjects; the art style a prompt produces matters more than its words | one text per prompt |
| The sidebar is covers-first and a prompt without images is a slim row | you hunt for an art style with your eyes; an empty box wastes the column | a text list; a giant empty card |
| Every tile is a `PromptThumb` (`CardPictureImg` at the thumbnail tier, its own owner per mount, decoded before it shows) | a tile is about 300 CSS px; decoding every full example image for it costs memory and main-thread time, and a half-decoded `<img>` flashes | `<img>` of the full image per tile |
| The plugin imports the card media layer from `src/media/card/` and says so in its docs | it is a core plugin; `ctx.media.usePicture` and `BCV.CardPicture` are the doors a ctx-only plugin uses | pretending it reaches only `ctx` |
| A dropped example image is an `asset` card made by `createNode` with `blobKey = posterKey` and `path: ""` | the bytes already live in the blob store; no copy is made (I11); the box is the manifest's | copying the bytes to a file; a size literal |
| The tab switch after "copy to canvas" is `view.set` dispatched through `ctx.commands.dispatch` | a plugin mutates the app only through commands (I12) | a store call |
| Toasts go through `ctx.ui.toast`, silent while the plugin is inactive | citizenship: the SDK stamps the plugin id; tests and a disabled plugin must not throw | the app store's toast |
| Deleting a prompt asks through `confirmDialog` | one popup system for the whole app | `window.confirm` |
| The clipboard copy transcodes to PNG through an off-screen canvas | Chromium clipboards accept PNG; the stored bytes may be JPEG or WebP | writing the stored type |

## Rules that must hold

- Every change to a document goes through a `docs.*` command (I12, I18); the only direct doors are the file upload and the Text editor's apply-on-leave. A new control dispatches a schema'd, agent-visible command unless it is the user's own decision.
- The docs store keeps no undo history; every `docs.*` command is `undo: "none"` except `docs.buildCanvases` (`internal`). One user action = one snapshot on the live canvas branch; background patches never snapshot (I5).
- `docs.delete`, `docs.aiStructure` and `docs.exportJson` stay `agentVisible: false`; [docs.commands.test.ts](../../tests/docs.commands.test.ts) pins it.
- Text fields commit on a pause or blur (`useDraft`), never per keystroke; the word slider once per drag (I19's shape).
- The OpenRouter key comes only from the declared secret `docs.openrouterApiKey`; the webview never reads the environment; the value never rides an event, a log or a snapshot (C30).
- Nothing provider-specific outside the provider plugin (I15): the four Documents files are the named, reasoned exceptions in [providerIsolation.test.ts](../../tests/providerIsolation.test.ts), and `docVideoModel` is the one doc-vocabulary → model-id mapping. A whitelist row without a reason is a review finding; a stale row fails the test.
- Creation sites never spell a generator type id or a model id (`generatorTypeId()`, the catalog's defaults); every card the builder or the Prompts plugin makes goes through `createNode` and carries no status word (G, S).
- The builder's closed-canvas load and save run inside the canvas lane, and nothing it calls inside the lane awaits another lane call (S).
- Documents reaches the Library only through the seam; nothing in `src/` outside the plugin imports it ([library.plugin.test.ts](../../tests/library.plugin.test.ts) greps). A core component that calls a seam-provided hook remounts on `present`.
- One source block is one line; the header rules and the "never auto-split" rule are pinned by [docs.test.ts](../../tests/docs.test.ts).
- Marks never overlap; a mark survives an edit by its words or is dropped.
- Media moves as keys and handles, never bytes (I11): a clip card resolves its URL only while hovered; a prompt image on the canvas points at the blob it already has; tiles show the thumbnail tier through the card media layer; at most one hover `<video>` on the Documents surface (I9), in the `docs.card` slot.
- A surface off the canvas uses its own scheduler owner per mount and a controlled hover, never the canvas's hover slot or a bare node id.
- Documents are per project, the Prompts library is global; the project delete cascade removes the project's documents (I10).
- `broll-docs` and `broll-prompts` stay in `APP_DATABASES` with closers; `openDocsDb()` is the one opener.
- The Prompts plugin mutates the app only through commands (`view.set`, `docs.setMasterPromptText`, `commitPrompt` behind `prompts.pickForGenerator`); its toasts go through `ctx.ui.toast`; its registrations — the picker's key modal included — live in `activate()` and leave on deactivate.
- No key listener in `src/docs/` or the Prompts plugin: keys are bindings on `tab:docs`, the Library's `library.preview` or the `prompts.picker` modal (K).
- A tab id is read from the manifest, never compared as a literal (C20); the core's own `docs` and `canvas` are constants in `coreSurfaces.ts`.

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src/docs/types.ts](../../src/docs/types.ts) | the data model: `DocEntry`, `DocGroup`, `DocLine`, `BrollMark`, `ClipRef`, `FrameRef`, `MasterPrompt`, `DocModel`, `MODEL_DURATIONS`, `ExtrasSettings`, `DEFAULT_EXTRAS` |
| [src/docs/docsCore.ts](../../src/docs/docsCore.ts) | the pure rules: `docxXmlToParas`, `textToLines`, `matchHeader`, `autoStructure`, `structureBlocks`, `buildIndexes`, `lineWordCount`, `wordLevel`, `addMark`, `removeMark`, `lineSegments`, `refindMarks`, `mergeLines`, `splitLineAt`, `lineSpokenText`, `linePrompt`, `lineJson`, `documentJson`, `copyString` |
| [src/docs/docsStore.ts](../../src/docs/docsStore.ts) | the `useDocs` store, `openDocsDb`, the `broll-docs` persistence, `uploadDocument`, `importText` / `importParas`, `aiStructure`, `applyBlocks`, every line / mark / master-prompt action, the extras lists |
| [src/docs/DocsView.tsx](../../src/docs/DocsView.tsx) | the tab: `DocNav`, `StructurePanel`, `LineBlock`, `BrollRow`, `ClipCard` (the card media layer), `GroupCard`, `WordSlider`, `MasterPromptEditor`, `Editor`, `useDraft`, the Library embed, the empty state |
| [src/docs/TextEditor.tsx](../../src/docs/TextEditor.tsx) | the ¶-blocks editor: uncontrolled rows, Enter / Backspace, the routing menu, apply-on-unmount |
| [src/docs/canvasBuilder.ts](../../src/docs/canvasBuilder.ts) | `docVideoModel`, `ugcSpecs`, `brollSpecs`, `reconcileUgc` / `reconcileBroll`, `upsertCanvas` (the live branch and the lane branch), `buildDocCanvasesReport` |
| [src/docs/completeness.ts](../../src/docs/completeness.ts) | `completenessIndex`, `markComplete`, `serializeIndex` / `parseIndex`, `completenessOf` |
| [src/docs/openrouterKey.ts](../../src/docs/openrouterKey.ts) | `OPENROUTER_SETTING`, `resolveOpenRouterKey` — the declared secret, the only source |
| [src/docs/settingsSections.tsx](../../src/docs/settingsSections.tsx) | the Left / Right extra-words settings sections |
| [src/commands/defs/docs.ts](../../src/commands/defs/docs.ts) | the 28 `docs.*` commands, `viewOf`, `rangeFor` |
| [src/commands/defs/bridges.ts](../../src/commands/defs/bridges.ts) | `docs.setMasterPromptText`, `docs.printJson`, `docs.buildCanvases` |
| [src/state/settingsWiring.ts](../../src/state/settingsWiring.ts) | `registerSettings("docs", "Documents", [openrouterApiKey])` — the secret's declaration |
| [src/state/libraryAccess.ts](../../src/state/libraryAccess.ts) | the Library seam: `LibraryAccess`, `libraryAccess()`, `useLibraryAccess()`, `setLibraryAccess()` |
| [src/state/canvasLane.ts](../../src/state/canvasLane.ts) | `onCanvasLane` — the one queue the builder's closed-canvas load and save run on |
| [src/canvas/createNode.ts](../../src/canvas/createNode.ts) | `createNode` — how the builder and the Prompts plugin make every card |
| [src/media/card/CardMedia.tsx](../../src/media/card/CardMedia.tsx), [src/media/card/CardPicture.tsx](../../src/media/card/CardPicture.tsx), [src/media/card/cardMediaOf.ts](../../src/media/card/cardMediaOf.ts) | the card media layer the clip card and the prompt tiles draw through (`CardMedia`, `CardPictureImg`, `cardMediaFrom`) |
| [src/media/pictures.ts](../../src/media/pictures.ts) | `storePicture` — the prompt image's URL and thumbnail |
| [src/kernel/protocol/libraryTypes.ts](../../src/kernel/protocol/libraryTypes.ts) | `LibraryItem`, `LibraryRoot`, `LibraryEmbed` — the protocol types Documents reads |
| [src/plugins/library/useItemSrc.ts](../../src/plugins/library/useItemSrc.ts) | the plugin's `useItemSrc` the seam exposes (lazy blob resolution through `ctx.media.useUrl`) |
| [src/plugins/library/LibraryView.tsx](../../src/plugins/library/LibraryView.tsx) | the Library screen; in `embed.mode === "docs"` it filters to videos and mounts `ItemPreview` |
| [src/plugins/library/keys.ts](../../src/plugins/library/keys.ts) | the `library.preview` surface the embed's preview claims |
| [src/shortcuts/coreSurfaces.ts](../../src/shortcuts/coreSurfaces.ts) | the core surfaces, `tab:docs` and its Escape binding among them |
| [src/canvas/LinesNav.tsx](../../src/canvas/LinesNav.tsx), [src/sidebar/LinesPanel.tsx](../../src/sidebar/LinesPanel.tsx) | the canvas dock's Lines panel: lines / b-rolls / other, completeness dots through `useStructureDerived`, `jumpToStamp` |
| [src/canvas/ToolsRail.tsx](../../src/canvas/ToolsRail.tsx) | the `host="docs"` rail button that toggles the Library embed |
| [src/plugins/hostWiring.ts](../../src/plugins/hostWiring.ts) | the core tab `docs`, the `legacyBlobPrefixes` allow-list for `promptimg:`, the settings-sections import |
| [src/plugins/gen-kit/genFeature.ts](../../src/plugins/gen-kit/genFeature.ts) | `resultName` — takes named from the `label` / `lineText` stamps |
| [src/plugins/gen-kit/catalog.ts](../../src/plugins/gen-kit/catalog.ts), [src/plugins/gen-kit/nodeTypes.ts](../../src/plugins/gen-kit/nodeTypes.ts) | `defaultVideoModelId` / `defaultImageModelId`, `generatorTypeId` |
| [src/utils/download.ts](../../src/utils/download.ts) | `downloadJson` |
| [src/plugins/prompts/manifest.ts](../../src/plugins/prompts/manifest.ts), [index.ts](../../src/plugins/prompts/index.ts) | the plugin's contributions and `activate(ctx)` (the picker modal armed there) |
| [src/plugins/prompts/types.ts](../../src/plugins/prompts/types.ts), [core.ts](../../src/plugins/prompts/core.ts) | `PromptEntry` / `PromptVersion` / `PromptImage`; `nextVersionName`, `searchPrompts`, `coverImages` |
| [src/plugins/prompts/store.ts](../../src/plugins/prompts/store.ts) | `usePrompts`, `broll-prompts`, `promptBlobs()` through `ctx.storageBlobs`, the `storePicture` call per new image, `notify`, `dispatchFromPrompts`, `copyImageToClipboard`, the picker request |
| [src/plugins/prompts/commands.ts](../../src/plugins/prompts/commands.ts) | the four `prompts.*` commands |
| [src/plugins/prompts/applyPrompt.ts](../../src/plugins/prompts/applyPrompt.ts), [canvasOut.ts](../../src/plugins/prompts/canvasOut.ts) | `applyPromptToGenerator` (via `commitPrompt`), `sendPromptImageToCanvas` (via `createNode`) |
| [src/plugins/prompts/PromptsView.tsx](../../src/plugins/prompts/PromptsView.tsx), [PromptPicker.tsx](../../src/plugins/prompts/PromptPicker.tsx), [PromptThumb.tsx](../../src/plugins/prompts/PromptThumb.tsx) | the tab, the picker overlay with `armPickerModal`, the one tile |
| [src/plugins/prompts/docs/index.md](../../src/plugins/prompts/docs/index.md) | the plugin's Docs Hub page (Agent-Skills format; mirrored into `.claude/skills/`) |
| [src/canvas/nodes/GeneratorLive.tsx](../../src/canvas/nodes/GeneratorLive.tsx) | the generator's live body with the 📖 button behind `hasCommand("prompts.openPicker")` |
| [src/commands/ui.ts](../../src/commands/ui.ts) | `run()` (dispatch + toast on failure) and `hasCommand()` |
| [tests/docs.test.ts](../../tests/docs.test.ts) | the pure core's spec: docx parsing, indexing, word counts, marks, auto-structure, live-edit maths, routing, `linePrompt`, the builder's specs |
| [tests/docs.commands.test.ts](../../tests/docs.commands.test.ts) | an agent's session through the bus, `rangeFor`, the UI-only visibility |
| [tests/prompts.test.ts](../../tests/prompts.test.ts), [tests/pluginPrompts.test.ts](../../tests/pluginPrompts.test.ts) | version naming, search, covers; the plugin through a real host |
| [tests/providerIsolation.test.ts](../../tests/providerIsolation.test.ts) | the I15 gate with the four Documents whitelist rows |
| [tests/canvasLane.test.ts](../../tests/canvasLane.test.ts) | the canvas lane's call-site list (the builder is one of the four files) |
| [tests/secretsTauri.test.ts](../../tests/secretsTauri.test.ts) | the `docs.openrouterApiKey` secret round trip through the settings service |
| [docs/handbook/command-catalog.md](../../docs/handbook/command-catalog.md) | the catalog rows of every `docs.*` and `prompts.*` command |
| [docs/handbook/settings.md](../../docs/handbook/settings.md) | "The Documents secret" section |
| [a.json](../../a.json) | one exported line (the per-line Copy JSON shape), committed as a sample |

## Things that trip people up

- **No sentence splitting.** One block of the source is one line; you split with Enter in either editor. The tests pin it.
- **A paragraph that starts with "Hook" is content** unless it has a number, a separator, nothing after it, or is bold / a Heading. Plain `BODY` alone matches because nothing follows it.
- **Only `masterPrompts[0]` is applied.** Extra master prompts are stored and exported but never reach a prompt. A full export's `prompt` fields carry only the `She says:` part; the per-line Copy JSON carries the master prompt.
- **Leaving the Text editor applies your edits** — switching to the Structure tab, another top-level tab, or another document restructures the document with a toast. A line whose text you changed gets a new id, so its canvas card is removed and re-added on the next build and its marks are gone; unchanged lines keep everything.
- **Renaming the document and building again** makes a new `"{new name} · UGC"` pair; the old canvases stay, because the target is found by name.
- **Non-stamped cards are never touched** by a rebuild, and generated takes survive it — only stamped generators and media cards are reconciled.
- **Do not `await saveNow()` inside `onCanvasLane`.** The builder keeps its live branch (and its `saveNow`) outside the lane on purpose; a lane callback that awaits another lane call hangs forever.
- **AI structuring appears only with zero groups.** Delete the groups (or re-upload) to see the button again. Without the secret it toasts where to set it; in a browser build the secret store is the warned fallback.
- **The word-range description says "orange"** (`docs.setWordRange`) while the tooltip in the tab says yellow below and red above; the level classes are `under` / `ok` / `over` and the theme decides the colour.
- **Terminal topics.** The tag `docs` lands under the `documents` topic; the store's other tags (`broll`, `edit`, `ai`, `prompt`, `json`, `build`) have no row in the tag table and land under `app`. A new tag needs a row in `TOPIC_OF_TAG` ([terminal/log.ts](../../src/plugins/terminal/log.ts)).
- **`docs.assignClip` writes the selected document.** The handler selects the target document first when it differs; call it with the project's document in view.
- **Double-clicking a clip card sets `libPlayer`, and nothing reads it** — the "big player docked in the Library panel" is not mounted; the visible preview of a clip is the embed's own `ItemPreview`. `openFramePick` / `setFrame`, `addSourceLine`, `reparseSource`, `openPreview` and the pure `classifyParas` / `toggleQueryToken` have no callers outside tests.
- **A clip card shows a colour, not a picture.** The Library item has no stored picture yet (an old item, or a scan still probing). Settings → Library hygiene → Regenerate thumbnails makes them; an image with no picture shows the file itself meanwhile.
- **Escape did not close the Library panel.** The preview pane owned the key (you double-clicked a clip): the first Escape closes the preview, the second the panel. With the prompt picker open, Escape belongs to the picker.
- **The 📖 button is missing on a generator.** It lives on the card's live body, and a generator is live only when selected or edited: click the card first (hovering is not enough). If it is still missing, the Prompts plugin is switched off.
- **Spelled canonical type ids.** `completeness.ts` (`STAMPED_GENERATORS`) and `prompts.pickForGenerator` spell `flow.videoGen` / `flow.imageGen`; the builder itself uses `generatorTypeId()`. A second provider's generators would not count as "done" or pass the picker's check until those two read the registry.
- **The Documents settings sections write the store directly** (`setExtrasSettings`), not a command; they live under the `settings` object store key `extras`, so a factory reset clears them.
- **The Prompts tab persists per keystroke** — the title and the version text call `updatePrompt` / `setVersionText` on every `onChange`, one IndexedDB `put` each. Do not add anything heavy to `persist`.
- **A prompt image on the canvas has `path: ""`.** Code that assumes an asset has a file must check `blobKey` first. Removing the image from the prompt deletes the blob; a card still pointing at that key loses its picture — there is no reference counting (its thumbnail stays until a factory reset).
- **`PROMPTS_ICON` is exported and unused**; the tab's icon comes from the manifest (`BookOpen`).
- **Disable the Prompts plugin and the 📖 buttons vanish** — that is feature detection working, not a bug. Disable the Library plugin and the Documents right pane says so; `docs.assignClip` answers `NOT_AVAILABLE`.
- **`fake-indexeddb`** is what lets the command test run headless; the views and the stores' React side are not unit-tested.

## Terms for the glossary

- **b-roll mark** — a highlighted stretch of a script line (`BrollMark`: offsets plus the words) that a cut-away clip should cover; becomes an image generator or a media card on the B-Rolls canvas
- **hook / paragraph** — the two kinds of group in a script: an alternative opening, or a block of the main body
- **index string** — a line's label such as `H2-L3` (hook 2, line 3) or `P1-L2`; hooks and paragraphs are numbered independently
- **extra words** — bridging words spoken before (left) or after (right) a line, kept apart from the line text; their lists live in Settings
- **master prompt** — the style / character text every line's prompt starts with, with a `she` / `he` voice
- **line prompt** — `"<master prompt> She says: \"<spoken text>\""`, the text a video generator receives (`linePrompt`)
- **stamp** — a `lineId` / `markId` written into a canvas card's data so the builder and the Lines panel can find "the card of this line"
- **reconcile (documents)** — the builder's add-the-missing / patch-the-changed / remove-the-gone pass over stamped cards, keeping positions
- **completeness index** — a pure map from stamp to `{ done, liked }` folded from the live canvas's result cards once per structure change; feeds the Lines panel's dots
- **`useDraft`** — the Documents tab's text-field hook: local while typing, one command after a 400 ms pause or on blur
- **UI-only command** — a command with `agentVisible: false`, reserved for the user's own decisions (`docs.delete`, `docs.aiStructure`, `docs.exportJson`)
- **the Library seam** — `src/state/libraryAccess.ts`: the interface core owns to reach the Library plugin, empty by default and filled at activation
- **clip card** — the assigned clip of a b-roll mark, drawn by the card media layer in the `docs.card` video slot with a controlled hover
- **`docs.openrouterApiKey`** — the declared secret the AI structuring reads; the only source of the OpenRouter key
- **`tab:docs`** — the Documents tab's key surface; its Escape closes the Library panel
- **prompt version** — a named variant (`Human`, `Objects`, `Version 3` …) of a prompt with its own text and example images
- **the picker** — the Prompts plugin's overlay that a generator or a master prompt opens through `prompts.openPicker`; a blocking key modal (`prompts.picker`) while open
- **`PromptThumb`** — the one prompt tile: the example image's 480 px thumbnail through `CardPictureImg`
- **`promptimg:`** — the blob-store key prefix of prompt example images, allow-listed for the Prompts plugin by the host
- **`broll-docs` / `broll-prompts`** — the IndexedDB databases of documents (per project) and of the global prompt library
