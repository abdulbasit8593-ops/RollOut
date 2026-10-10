# 10. Generation: the gen-kit, providers, Google Flow, the generator card, batches, references and curation

## Purpose

Generation is how a prompt on the canvas becomes pictures and clips. The user types a prompt into a *generator card* (an image generator or a video generator), wires reference images to it, picks a model, a size and a quantity, and clicks **Run**. Result cards appear at once, fill in when the provider delivers, and can then be curated: picked, liked, piled up, deleted, re-run, uploaded back to the provider or downloaded at a higher quality.

We are trying to achieve four things at once. First, **spending must be safe by default**: a Run click must never cost real credits unless a human typed a word saying so. Second, **the app must not know Google**: the canvas is the "thinking and generating brain" of the product and will host other providers (Higgsfield, HeyGen) as nodes, so everything Google-specific lives in one folder that a new provider can copy. Third, **nothing may lie**: a card shows the real state of its job (queued, generating, done, failed, cancelled, interrupted), a cancel really stops the app listening, a canvas switch in the middle of a run never loses the result, and an identical request is pointed out rather than silently skipped. Fourth, **nothing may lag**: a canvas of hundreds of cards must pan at the screen's frame rate while a batch generates, so a resting generator is a cheap still picture, and nothing writes the canvas document while a job runs.

The solution is two halves and one standard. The **gen-kit** (`src/plugins/gen-kit/`) is the provider-agnostic machinery: a `GenerationProvider` contract (submit, poll, download), a poll loop the kit owns, a catalog that answers every model question from the active provider's `models.json`, a factory that builds the two generator node types from that catalog, a priority queue, ONE kernel *run* per Run click with a working cancel, the fan-in that fills N cards from one batch, the piles and curation logic, the "2 running" count and the duplicate-request hint. The **provider plugin** (`src/plugins/google-flow-nodes/`) is everything Google: the FlowPilot wire client, the catalog file, the money-path settings (test mode on by default, `SPEND` to disarm), the four `flow.*` media commands and the Settings section. The **node standards** that every card follows ([chapter 6](06-the-canvas.md)) decide how the cards look and report their status: the generator is ONE fixed 440 × 212 card on the node shell — no title, a large kind icon, the model chip in the header's right corner, the prompt, and the settings bar along the box's bottom edge — and a result card is born with no status at all and shows nothing but its picture and a kind mark — while it works, its state is its run's (held in the kernel's run registry); when the run ends, the kernel's one terminal writer records the outcome on the canvas the click happened on, in one write. A grep test (`tests/providerIsolation.test.ts`) is the wall between the halves: no provider word may appear outside the plugin folder. Core offers the provider's commands only by their titles, through `commandTitle()` and `hasCommand()`.

## Words you need

| Term | Meaning |
| --- | --- |
| generator card | A canvas node of type `flow.imageGen` or `flow.videoGen`: a prompt box, reference inputs, a settings bar and a Run button. It is the machine, not a picture. It has no title; its header is the kind icon and, while runs are in flight, "2 running". It never shows a status pill. The model is in its settings bar, never in the header. |
| result card | A canvas node of type `genImage` or `genVideo` that a Run click creates. It carries the curation flags, its bytes' key once they arrive, and `lastRun` (how its run ended). It carries no status word. On the canvas it is its picture and a kind mark, nothing else. |
| settings bar | The generator's bottom row (`.gen-bar`): batch, model, duration, aspect, mode — full width along the box's bottom edge; the still draws the same bar as one line of text. |
| model chip | The chip of `gen.modelChip` on an UNFINISHED result card (muted, the model's name); a generator's header never carries one — its model is the settings bar's pill, which opens the model picker. |
| kind mark | The one mark a media card wears (`.ns-kind`, `ui.media.kindMark`): a small image / video / audio glyph in the picture's top-left corner, drawn by the shell. |
| port icon | A Phosphor icon the live tier draws OUTSIDE the card next to an in-port (`ui.ports.<id>.icon`): `Images` on the references port, `SkipBack` / `SkipForward` on the first / last frame slots. |
| node shell | The shared card frame (`src/canvas/shell/`, [chapter 6](06-the-canvas.md)) that draws every card from its manifest: the box, the header, the ports, the badges, the status. A node type supplies only a *still body* (a pure picture of the card at rest) and a *live body* (the interactive one). |
| live card | A card the shell draws with its live body: while dragged, edited, with a menu open, selected (up to 8 cards) or hovered. A generator declares `liveOn: ["select", "edit"]`, so a hovered generator stays its still body. Every other card is its still body. |
| `NodePopover` | The shell's one floating menu (a portal next to the card). Every generator menu (model, duration, aspect, the @ list) opens in it; a pan, a zoom, a drag or an outside press closes it. |
| ghost port | A port the manifest declares but the current mode does not use (a video generator's frame slots in ingredients mode). It keeps its place, so a mode toggle moves no arrow. |
| chips function | A pure function named in a manifest (`ui.header.chipsFn`) that returns a card's header chips. `gen.modelChip` names the model and the "2 running" count. |
| plugin fact | A per-card value a plugin adds to the graph index (`registerNodeFacts`), read by the card as `facts.ext[...]`. `gen.runs` is a generator's in-flight run count. |
| provider | The service that turns a prompt into pixels. Google Flow is the reference provider; a provider is always a plugin. |
| gen-kit (the kit) | The provider-agnostic generation library under `src/plugins/gen-kit/`. It is a library folder, not a registered plugin. |
| `GenerationProvider` | The contract a provider plugin implements: `submit`, `poll`, `download`, optionally `downloadAll` and `cancel`. |
| transport | The kit's internal execution seam (`GenTransport`): `generateImage`, `generateVideo`, `generateBatch`. The placeholder painter and the provider's adapter both have this shape. |
| engine | `src/plugins/gen-kit/engine.ts`: the mode switch (`flow` or `placeholder`) plus the code that turns one request into one queued job and one run. |
| engine mode | Where pixels come from: `flow` (the registered provider, real jobs) or `placeholder` (local painted gradients, free). |
| placeholder | The zero-credit local transport that paints gradients and records a short WebM, so every layer above it can be exercised without a provider. |
| job | One unit of work in the local queue (`jobQueue.ts`). One Run click is one job whatever the quantity. |
| run | A `RunRecord` in the kernel run registry: queued, running, then done, failed, cancelled or interrupted, with an attached cancel. Every job is a run. |
| live run | A run that has not ended. A card's live state is `runRegistry.activeForNode(cardId)` — memory only, never node data, never saved. |
| `lastRun` | `node.data.lastRun`: how the card's last run ended (`{ status, at, runId?, kind?, error?, code?, note? }`). Only the terminal writer writes it. |
| settle | Writing a run's outcome onto its cards: the media, the `runId` and `lastRun`, in one write (`settleNodeRuns`, `src/kernel/runs/nodeOutcome.ts`). |
| captured canvas | The canvas id taken at the Run click. The settle writes there even when another canvas is open by then. |
| lane | Two things share the word. The job queue has three *priority lanes* (`high`, `normal`, `low`). The run registry has a *run lane* (`gen` for generation) inside which a queued run's `ahead` count ("Queued · 2 ahead") is derived. |
| verb | The running word a card shows: generation runs say "Generating". |
| plate | The status panel the shell draws over a result card's body while it has no picture: the glyph, the label ("Queued", "Generating 42%", "Failed", "Cancelled", "Interrupted"), a failure's reason and, on a live card, Cancel. |
| orphan rule | The manifest's `ui.status.orphan: "interrupted"`: a result card with no media, no live run and no `lastRun` reads Interrupted ("The app closed before this finished."). |
| batch | The N results of one Run click; the cards share a `batchId`. On the wire it is `quantity: "x<N>"` in one request. |
| slot | One position of a batch's outcome; a slot is delivered, refused (with the provider's reason) or missing. |
| catalog | A provider's `models.json`: one entry per model with its app id, wire id, tier and capabilities. Zod-validated at plugin load. |
| app model id | The stable id of a model inside the app (`nano-banana-2`, `veo-3-1`). It enters the runKey, so renaming one orphans stored duplicate hints. |
| wire id | The exact string the provider's service expects for a model (`"Veo 3.1 - Lite [Lower Priority]"`). It never leaves the plugin. |
| capabilities | What a model can do: aspects, durations, which frame slots exist, which references it accepts, the largest batch. Ports and controls derive from them. |
| test mode | The provider's dangerous setting. ON (the default) forces the cheapest tier on every request; OFF spends real credits and needs the word `SPEND`. |
| runtime seam | `providerRuntime()`: the three money questions core may ask (is test mode on, how wide is the queue, what word arms spending), answered by the active provider. |
| reference (ingredient) | A media card wired into a generator's `ref` input. Video generators in *ingredients* mode take many; in *frames* mode they take one first-frame and one last-frame image instead. |
| frame slot | The `frameFirst` / `frameLast` input of a video generator; each holds exactly one image. |
| `GenRef` | How a reference rides a request: `{ handle, providerMediaId?, nodeId? }`. The provider decides whether to send bytes or the id it already holds. |
| provider ref | `ProviderMediaRef { id, mediaId, projectId?, tileId? }` on a result or asset card: the provider's own identity of that media, provider-neutral by name. |
| pile (stack) | Several cards cascaded into one slot with a count badge on the top card; the unpicked results of a batch, or a generator's unliked references. |
| pick | The tick button on a result card: the keeper of its batch. Picking dims and piles the rest. |
| like | The heart button on a result card: a liked card never piles. |
| runKey | A hash of a Run click's intent (app model id, test mode, engine mode, aspect, duration, mode, prompt, reference identities). It powers the duplicate-request toast. |
| FlowPilot | The local service (FastAPI plus Playwright driving a logged-in Chrome) that the Google Flow plugin talks to at `http://127.0.0.1:8001`. It is not part of this repository. |
| I15 | The invariant "nothing provider-specific outside the provider plugin", armed by `tests/providerIsolation.test.ts`. |

## How it works

### The two halves

```text
  canvas (generator cards, result cards, menus, dock)
        │  gen.* / run.* / engine.* / canvas.setNodeParams commands     (the only mutation path)
        ▼
  ┌──────────────────────── gen-kit (provider-agnostic) ────────────────────────┐
  │ genFeature.ts   Run → N status-free cards → runBatchIntoCards → ONE settle   │
  │                 · piles / curation · references · the + door                 │
  │ engine.ts       mode switch · openRun (one RunRecord + AbortController)      │
  │                 · track(): the caller's settle BEFORE the terminal move      │
  │ jobQueue.ts     high / normal / low priority lanes · concurrency from seam   │
  │ provider.ts     GenerationProvider contract · runProviderBatch (THE loop)    │
  │ catalog.ts      every model question ← the ACTIVE provider's models.json    │
  │ nodeTypes.ts    factory: <ns>.imageGen / <ns>.videoGen, the 480x212 card     │
  │ genRuns.ts      "2 running": a generator's runs as the plugin fact gen.runs  │
  │ modelChip.ts    the chips function gen.modelChip (model label + run count)   │
  │ runtime.ts      testMode() · concurrency() · spendWord                       │
  │ runKey.ts       the duplicate-request fingerprint                            │
  │ placeholder.ts  the free local painters (a GenTransport)                     │
  └──────────────────────────────┬───────────────────────────────────────────────┘
                                 │ registry.ts: registerGenerationProvider(p, { transport })
  ┌──────────────────── google-flow-nodes (everything Google) ──────────────────┐
  │ client.ts   submit → poll → downloadAll over FlowPilot's REST (the ONLY      │
  │             file that talks HTTP, with media.ts)                             │
  │ models.json the catalog · config.ts the test-mode override                   │
  │ settings.ts baseUrl / projectId / concurrency / testMode (dangerous, SPEND)  │
  │ media.ts    flow.uploadMedia · downloadOptions · downloadMedia · pickDownload│
  │ nodes.ts    registerProviderNodeTypes(provider, { namespace: "flow", … })    │
  └──────────────────────────────────────────────────────────────────────────────┘
                                 │
                        FlowPilot (localhost:8001) ── Google Flow

  the card bodies are core (src/canvas/nodes/): GeneratorStill · GeneratorLive · ResultLive
  the status words, the plate, the badges are the node shell's (src/canvas/shell/, src/canvas/status/)
```

### 1. The provider contract and the kit-owned loop

A provider implements `GenerationProvider` (`src/plugins/gen-kit/provider.ts`): an `id`, a `label`, its validated `models`, and three wire verbs — `submit(req, signal)` returns a job id, `poll(jobId, signal)` reports `queued`, `running`, `done` or `failed`, `download(jobId, signal)` returns the first item's bytes. Optional members: `downloadAll` (every item of a finished batch as a `ProviderBatch { expected, items[], errors[], refs? }`), `cancel` (a courtesy), and the two timings `pollIntervalMs` (default 2500) and `pollTimeoutMs` (default ten minutes).

The provider never loops. `runProviderRequest` in the kit drives submit → poll → download: it checks the abort signal before every step, races each poll against the remaining deadline (so a service that accepts the connection and never answers still ends in `TIMEOUT` instead of parking a card on "Generating" forever), forwards each `queued` / `running` poll as a progress heartbeat, sleeps with `abortableSleep` (a timer the signal can interrupt), and on abort or timeout fires the courtesy `cancel()` once — unless the job already completed server-side, because cancelling a finished, billed job could make a provider delete the asset. Every provider's cancellation behaves identically because the behaviour is in the loop, not in the provider.

`runProviderBatch` is the batch twin: one submit, the same loop, then `downloadAll` (or the single `download` wrapped as a one-item batch for a provider without it). `runProviderJob` is the single-item form. Both run through `runProviderRequest`, which re-submits the WHOLE request once (`MAX_RETRIES = 1`) when the provider's optional `shouldRetry(error)` calls a failure transient — after `retryDelayMs` (default 5 s), with a heartbeat on the cards — and never for a timeout, a cancel or a second refusal.

### 2. The catalog: models.json answers every model question

Each provider ships a `models.json`. `parseModelCatalog` validates it with the zod schemas in `provider.ts` at plugin load; a bad entry is a `BAD_MANIFEST` error that names the field, never a crash. An entry is `{ id, wireId, kind, label, tier, testModeWireId?, capabilities, ui? }`, with `capabilities = { aspects, durations?, frames { first, last }, refs { image, video, max }, maxBatch }`. Ids must be unique.

Core never spells a model id. `src/plugins/gen-kit/catalog.ts` answers from the first registered provider: `modelsOf(kind)`, `modelEntry(kind, id)` (an unknown id answers the kind's default entry, and the last resort is the *cheapest* tier — never whatever sits first in the file), `durationsOf` / `clampDuration` for the duration menu, `videoRefsAllowed(model, mode)` (true exactly when the selected model's `refs.video` is true and the generator is in ingredients mode), `videoRefCapableModelId()` (the first video model that accepts video references), `defaultImageModelId()` / `defaultVideoModelId()` (the registered generator manifests' defaults, `""` with no provider), and the picker views (`imageModelViews`, `videoModelViews`, `modelById`, `videoModelById`). The `ui` block (`iconLetter`, `credits`, `badge`, `tags`, `description`) is presentation for the picker, never wire data. The kit's own tables — `ASPECTS`, the render sizes per aspect, `DEFAULT_ASPECT` (9:16), `DEFAULT_BATCH` (1), `DEFAULT_VIDEO_MODE` (frames), `DEFAULT_DURATION` (8) — are provider-agnostic and live beside them.

### 3. The node-type factory and the generator card

A provider gets its two generator types by calling `registerProviderNodeTypes(provider, { namespace, image, video, aliases? })` from its `activate()` (`src/plugins/gen-kit/nodeTypes.ts`). The factory derives each manifest from the catalog:

- **Ports.** The image generator gets a `ref` input (data type `image`, many) when any image model accepts references. The video generator gets a `ref` input (data type `media`, many, guarded by the namespaced predicate `<ns>.videoRefsAllowed`) plus `frameFirst` / `frameLast` slots (capacity 1) when any video model has frame slots. Both get a system-owned `out` port (only `resultEdge` writes from a generator; a generator is never a user-drawn source).
- **Defaults.** The manifest's `defaults` carry the declared default models, validated against the catalog at registration — terminally, because a missing default would let every unknown-model card fall through to an arbitrary, possibly premium, entry. A `models` block (app id, label, tier, capabilities — never wire ids) rides the manifest so `nodes.describe` tells an agent what `data.model` may legally be.
- **The dock.** `ui.dock` declares "Image Gen" (order 10) and "Video Gen" (order 20) in the `generate` group, `command: canvas.addGenerator { kind }`, draggable. The bottom dock renders only what manifests declare (`src/canvas/dockItems.ts`; the user's layout is the `kernel.dockItems` setting). Switching the provider plugin off removes its buttons and its types; existing generator cards render as the node shell's data-preserving placeholder (I20).
- **The card.** Both kinds declare the SAME card (`generatorCard` in `nodeTypes.ts`, `GENERATOR_BOX`):

```text
       ┌──────────────────────────────────── 480 x 212 ────────────────────────────────────┐
       │ [IMAGE]                                                                  2 running │ ← bar header: the 22 px filled kind
       │                                                                                    │   icon (Image / FilmSlate), no title,
  [≡] ●│ a misty forest at dawn, slow push…                                                 │   "2 running" flush right; no model
       │ the prompt: a textarea (live) or clamped lines (still), from the padding           ● out   chip (the bar holds the model)
       │                                                                                    │
       │ [2 refs ▾]                                                                   [Run] │ ← actions row (a live card)
       ├────────────────────────────────────────────────────────────────────────────────────┤
       │ [1x] [Nano Banana 2 ▾] [9:16 ▾]                          [library] [copy] [delete] │ ← the settings bar, the box's
       └────────────────────────────────────────────────────────────────────────────────────┘   bottom edge, on every card
  video kind: the bar adds [8s ▾] and [Frames ▾ | Ingredients ▾]; the left ports carry icons
  outside the box — [≡] Images on Refs (ingredients mode), [⏮] / [⏭] on the first / last
  frame slot (frames mode) — the other mode's ports are ghosts; the ports are blue
```

The header is a bar (`variant: "bar"`) with `title: "none"` — a generator has no name to show — the `Image` or `FilmSlate` icon at `iconSize: "large"` (22 px, Phosphor's fill weight) on the left, and the chips of `gen.modelChip` pushed to the right (`.ns-head.no-title`, `justify-content: flex-end`): on a generator that is "2 running" alone — NO model chip (the owner's call: the model's name sits in the settings bar, where it is changed, and a second copy in the corner said nothing new). `status: { pill: "none" }` — a generator shows no status pill, because it is never the node of a run (its runs name the result cards), which also keeps Run clickable while a batch works. `liveOn: ["select", "edit"]` — a generator is live only while it is selected or its prompt is being edited; a passing pointer keeps it a still card, so no textarea (and no typing cursor) grows under the pointer. The port presentation (`ui.ports`) gives `ref` the icon `Images` and a click that dispatches `gen.addReferenceUploads`, and gives `frameFirst` / `frameLast` the icons `SkipBack` / `SkipForward`, a click that dispatches `gen.setFrameUpload { slot }`, `showFilled` while an edge holds them, and `activeWhen { mode: "frames" }`; on the video kind `ref` is active only in ingredients mode. The shell's `Ports.tsx` draws an icon as `.port-ico` OUTSIDE the card, 24 px left of the handle, in the port's colour (an empty slot's icon is dimmed), so the prompt starts at the card's own padding (10 px) and no gutter is kept for captions. The inactive ones are ghosts: declared, placed, never moved, so a mode toggle re-measures nothing. The media ports are blue: `--port-active` (`#4f8cff`) is what `--port-image` / `--port-video` / `--port-media` / `--port-asset` resolve to, while arrows and the rest of the media colour (`--media`) stay orange. The card is a lighter grey than the panels around it (`--card-bg` for the body, `--card-head` for the header bar, `--card-bar` for the settings bar).

**The two bodies** are core components the manifests name (`component: "GeneratorLive"`, `still: "GeneratorStill"`), so a provider ships zero React to get working generators. Both read the card through `generatorSettings()` (`src/canvas/nodes/generatorSettings.ts`), and the kind (image or video) comes from the manifest's out port (`generatorKind`), never from a type id.

- `GeneratorStill` is pure and at most nine elements: the prompt, clamped to the lines the prompt box shows, drawn in the live textarea's metrics (13 px type, 19 px lines, the same padding) so a still ↔ live swap moves no letter; the references chip where the live actions row keeps it; and the settings bar at the box's bottom edge drawn pill for pill as the live bar draws it (`.gen-pill` spans in the live buttons' metrics — batch, the model, the video's duration, the aspect, the mode — the chevron a CSS `::after`), with the prompt library / Copy / Delete icons as the bar's OWN background sprite (`.gen-bar-still`, one image, no element: a video generator's still, with its two frame slots mounted, spends the whole 16-element budget).
- `GeneratorLive` holds the textarea (it commits `canvas.commitPrompt` on blur — one undo step when the text changed; typing "@" opens the attached references in the popover, and a pick inserts "@N" as ONE commit because the list's buttons keep the focus), the actions row (the refs chip that stacks or spreads the references, the prompt library when the Prompts plugin is on, Copy, Delete, Run = `gen.run`) and the settings bar (`.gen-bar`: batch cycles 1x → 4x, the model through `ModelPicker`, the duration, the aspect, the video's Frames / Ingredients toggle — every value one `canvas.setNodeParams`; the toggle changes `data.mode` and nothing else, it opens no panel). Every menu opens in `NodePopover` (the aspect and duration menus are the shell's `ChoiceMenu`); the body adds no window listener. Because a generator is live only when selected, nothing on it lights up on hover.

The references the bodies count (`facts.refs`: names, ingredient count, which frame slots are filled) come from the graph index ([chapter 6](06-the-canvas.md)), never from a scan of the canvas. A prompt focus request (`useApp.focusPromptId`, set by the + door) makes that one card live as "edited" through the shell's live tracker; the live body focuses its textarea and ends the edit when the focus did not take.

**"2 running".** `genRuns.ts` keeps `runId → generator` for the runs in flight. The engine calls `noteGeneratorRun(runId, genId)` the moment it creates a run (from the request's `target.generatorId`); the registry's batch listener re-counts (queued / running per generator) and names only the generators whose count changed. The count reaches the card as the plugin fact `gen.runs` (one facts provider for every arming provider, over a live list of generator types), and `gen.modelChip` turns it into "2 running", "1 queued" or "2 running · 1 queued". An idle generator carries no fact at all.

**Creation.** Every generator creator goes through `createNode` (`src/canvas/createNode.ts`, the one writer of a card's box and handles): `canvasStore.addGenNode`, `canvas.addGenerator`, the spawners, the + door, the Documents builder. The box always comes from the manifest — on load too, so a generator saved at another size takes the declared 480 × 212 when its canvas opens.

`generatorTypeId(kind)` records the registered ids so the kit and the Documents builder name generators without spelling a namespace. The registry also answers the alias ids `imageGen` / `videoGen` (old documents and saved recipes name them): the load-time migration rewrites them to the canonical ids, and the zod enums of `gen.*` / `canvas.*` accept both spellings so an old recipe replays.

### 4. The runtime seam: the three money questions

`src/plugins/gen-kit/runtime.ts` holds one `ProviderRuntime`: `testMode()`, `concurrency()`, `spendWord`. The provider plugin configures it from its live settings (`armGoogleFlowProvider` in `client.ts`); with no provider the answers are the SAFE ones — test mode on, concurrency 2, nothing can spend. The queue reads `concurrency()` on every pump, `engine.setMode` reads `testMode()` and `spendWord`, and `computeRunKey` reads `testMode()`.

### 5. The engine: modes, the queue, runs

`engine.ts` keeps the mode in a module variable persisted under `localStorage["bcv:engine-mode"]`. The default in a window is `flow` — the provider is live out of the box, so a missing FlowPilot produces a loud `NETWORK` failure with a checklist, never a convincing fake. Headless (tests, Node) the default is `placeholder`. `setEngineMode` writes the banner to the Terminal and emits `engine.modeChanged`; `transport()` resolves the placeholder painter or the first registered provider's transport, and throws `NOT_CONFIGURED` when flow mode has no provider.

Every request becomes a job in `jobQueue.ts`: three FIFO priority lanes (`high`, `normal`, `low`), at most `concurrency()` running, every lifecycle step (`queued`, `generating`, `ready`, `failed`, `cancelled`) reported through `onPhase` and narrated in the Terminal with timings. A failed job writes exactly one error line with the full detail; a cancel narrates at info. The queue only *observes* an abort signal: aborted while waiting, the job leaves its lane and its work never starts; aborted while running, the slot frees at once and a late answer is dropped by a `settled` guard. A producer that throws synchronously settles like any rejection, so a thrown `transport()` cannot leak a slot.

Every job is also a kernel run. `openRun` calls `createRun` (`src/kernel/runs/runRegistry.ts`) with the kind `gen.image` or `gen.video`, the label, the correlation ids, the `runKey` and the request's **target** (`GenRunTarget`): `nodeIds` = every result card the run fills, `canvasId` = the canvas captured at the click (the registry refuses a run with cards and no canvas, `BAD_PARAMS`), run lane `gen`, verb `Generating`, and `generatorId` for the "2 running" chip. The run is born **queued**; the queue's `generating` phase calls `runRegistry.started(runId)` (the slot opened, the work really began). The engine owns one `AbortController` and attaches its `abort` as the run's cancel. Its `track()` awaits the job, then awaits the caller's **settle** with a `GenRunEnd` (`{ runId, ok: true, value }` or `{ runId, ok: false, error, cancelled }`), and only then moves the run to `done`, `cancelled` (when `isCancellation(err)`) or `failed` through `safeTransition` — so a bookkeeping slip can never break a generation, and a card always has either its live run or its `lastRun`, never a gap between them. A settle that throws is a Terminal warning (`settleQuietly`) and the run still ends. The registry emits `run.created` / `run.statusChanged` / `run.progress` (throttled, flushed before the end) / `run.finished`, and `node.statusChanged { recorded: false }` per card for the live moves; "stalled" is derived at read time from the last heartbeat (two minutes), never stored.

### 6. One Run click = one job

A generator's `batch` is 1–4. `generateImageBatch` / `generateVideoBatch` open ONE run and ONE queue slot for the whole batch and call the transport's `generateBatch` with `count`; the outcome has exactly `count` slots in order. A transport without `generateBatch` (the placeholder) gets its N single calls *inside* the one job (`batchVia`), so the queue, the run and the cancel behave the same either way. On the wire the Google plugin sends `quantity: "x<N>"` in one request and gets one row back — never N requests.

### 7. Result cards: born status-free, settled once

`genFeature.runBatchIntoCards` is the one fan-in for images and videos. Its contract is the node status standard ([chapter 4](04-the-kernel.md)): a card's live state is its run's, its outcome is `lastRun`, and only the terminal writer writes the outcome.

```text
 click        insertBatch            queue slot opens          provider done        settle               terminal
   │       (ONE store write,       (runRegistry.started)      (bytes in hand)   (ONE store write:          move
   │        one undo step)                                                     media + runId + lastRun)
   ▼              ▼                         ▼                         ▼                  ▼                    ▼
 card:   ─────── Queued ──────────────── Generating 42% ──────────────────────────── Done (the picture) ──────────
 store:           W ──────────── nothing writes the canvas document ───────────────────  W ─────────────────────
 run:             queued ──────────────── running ──────────────────────── (the settle is awaited) ─── done
```

1. **Insert.** `generateImages` / `generateVideos` capture the run's canvas (`runCanvasOf`: the command context's canvas, else the open one; with none they log a Terminal warning and stop — no card is inserted without a run). The N cards are made by `createNode("genImage" | "genVideo", …)` with `genId`, `batchId`, the recorded settings (prompt, model, aspect; for video also `durationSec` and `mode`), a name and `picked: false` — and NO status, run id or outcome. `insertBatch` stamps the creation-order `seq`, adds a `resultEdge` per card, and writes everything in ONE `mutate` (one undo step, `workPending(+N)`). This is the last canvas-store write until the settle.
2. **While it works.** The registry is the card's state: the plate reads "Queued" (or "Queued · 1 ahead" inside the run lane `gen` — approximate there, because the queue runs several jobs at once), then "Generating" (with a percent when the provider reports one). Progress, the run id and the phase never touch node data.
3. **Settle.** The engine hands the outcome to genFeature's `settle` before the run's terminal move. For every delivered slot the bytes are stored first: an image's own bytes through `storePicture({ sourceKey: "genimg:<nodeId>", bytes })` (the bytes, their primed URL and the 480 px card thumbnail — [chapter 9](09-the-media-pipeline.md)); a clip's bytes once under `genvid:<nodeId>` with their URL warmed (`primePosterUrl`), its poster PROVEN (`proveVideoPoster`: the provider's thumbnail decoded, else the clip's first frame decoded locally) and stored through `storePicture` under `poster:genvid:<nodeId>`, and a background `peaks` need declared from the bytes in hand (owner `gen:<nodeId>`, released once the waveform exists, so the scheduler does not hold the Blob for the session). Then ONE `settleNodeRuns(runCanvasId, items)` writes every card: a delivered slot is `done` with `blobKey`, size, colour, `provider` and `runId`; a slot the provider did not fill is `failed` with `KernelError("JOB_FAILED", <the provider's own reason>)` ("The provider delivered fewer items than requested." for a missing one); a whole-batch failure is `failed` with the thrown error (its code kept: `NETWORK`, `NOT_CONFIGURED`, …); a cancel is `cancelled` on every card, no error text. Every settled card carries the run's id.
4. **Where it lands.** On the open canvas the app sink hands the whole settle to the patch queue as one arrival, so it is ONE store commit with no undo snapshot ([chapter 5](05-state-controller-and-storage.md)). On a canvas the user switched away from, the sink loads that canvas's stored document inside the canvas lane, migrates it, patches it and saves it — the pictures are there on return. A card deleted or undone in the meantime settles as "missing" (a debug line), and the store's outcome ledger gives it back its outcome if redo restores it.
5. **Provider refs.** The references the provider uploaded on the way (`outcome.refs`) get their `provider` stamped through `patchNodeAnywhere` (the same routing, no outcome, no event), so the next run attaches them by id.
6. **No run at all.** If the run could not even be created, no settle ran; `runBatchIntoCards` then settles every card `failed` (without a run id) and writes a Terminal error, so no card waits for a run that does not exist.

What a result card shows comes from its manifest (`src/canvas/nodeManifests.ts`) and the shell: the box is today's table keyed by the REQUESTED aspect (`RESULT_BOX`: 16:9 276 × 155, 4:3 248 × 186, 1:1 220 × 220, 3:4 186 × 248, 9:16 176 × 313), so a card never moves when its bytes arrive; `header: { variant: "none" }` — no name, no duration, no model chip on the card; `status: { pill: "problems", orphan: "interrupted", plate: true }`; the media layer with `kindMark: true` (an image is its own bytes; a video shows its poster and plays its clip on hover after the 150 ms hover intent, revealed on its first decoded frame, the clip URL resolved only while the card is live; the shell draws the kind mark — `<span class="ns-kind" data-kind="image|video">`, a CSS-mask glyph, no SVG per card — in the picture's top-left corner, and the status pill moves right of it); `badges: ["stack"]` only, and no tags. A media card is its picture and its kind mark, nothing else: the name, the length, the model and where it came from are the Inspector's. Liking, picking and fullscreen are the first rows of a ready card's right-click menu (`gen.toggleLike` / `gen.togglePick` / `media.fullscreen`, `nodeMenu` in `src/canvas/canvasMenus.ts`); fullscreen is also the Inspector's button, its preview's double-click and Shift+F — none of them is a button on the card. While the plate shows, the header pill steps aside (one place speaks). The plate's Cancel appears only on a live, unstacked card. The live body (`ResultLive`) adds only the prompt as the card's tooltip. The same look holds for the imported media card (`asset`): no header, no tags, the kind mark (image / video / audio), the stack badge.

After a reload no run exists. A card with its bytes reads its `lastRun` (Done, Failed with the reason, Cancelled); an EMPTY card with no `lastRun` — its app closed mid-generation — reads Interrupted through the orphan rule. An agent sees the same thing in `graph.get`: the derived `status`, `lastRun` and `mediaReady`, never a word stored in data.

### 8. References on the wire

A generator's ingredient references are the cards wired into its `ref` input; frame slots are the two `slot`-tagged ref edges. `refInputsOf` / `slotInputOf` turn them into `GenRef`s: the media *handle* (never the bytes), the card's `nodeId`, and `providerMediaId` when the card already carries a provider ref. Images ride `refs`; a frames-mode video sends `frames { first, last }`; ingredients mode sends the pile. The provider decides how each travels: the Google client sends `{ mediaName, role }` when it already holds the media and `{ filename, fileData, role }` (the bytes as a data URL, read through `readHandleBytes` — the blob store directly, or the media URL) otherwise; roles are `start` / `end` for frames and `add` for ingredients. Reading whole media is legitimate here because the bytes must travel; the rule "nothing fetches whole media for *display*" (I11) is untouched. The Terminal narration shows `{ filename, role, bytes }` per reference, never the data.

### 9. The Google Flow provider

**The wire** (`client.ts`; the contract lives in `C:\Users\Nimra\Desktop\Api\docs\INTEGRATION_GUIDE.md`, and the rules for that folder are: never `git init` there, never `--reload`, never delete its `user_data/`):

```text
1. SUBMIT   POST /api/generate-and-return
            { prompt, settings { mode, modelName, aspectRatio, quantity, subMode?, seconds? },
              references?, projectId?, clientRequestId, waitForSlot: true }
            → { success, accepted, jobId }        accepted:false = the validator refused; nothing ran
2. POLL     GET  /api/generation-job?jobId=…
            → job.status: queued → preparing → generating → downloading → complete | failed
              complete: result.clips[] (the whole row), result.errors[] (refused tiles),
                        missingCount, references[] (the media ids of what we uploaded)
3. DOWNLOAD GET  {baseUrl}{clip.clipUrl} per clip (+ thumbUrl for a video)
```

`settingsFor` builds the settings: image settings never carry `seconds` / `subMode` (the validator refuses them); `wireModel` maps the app id to the catalog's `wireId`, then `effectiveModel` (`config.ts`) overrides it while test mode is on — `"Veo 3.1 - Lite [Lower Priority]"` for video, `"Nano Banana 2"` for image. `clientRequestId` is the Run click's batch id, so a retry returns the same job instead of spending twice; `waitForSlot: true` queues behind Flow's six-in-flight limit instead of refusing. `poll` narrates every status change (and a tick every ten unchanged polls), throws `JOB_FAILED` with Google's own text on `failed`, and on `complete` remembers the whole result so `downloadAll` adds zero wire reads. `downloadAll` fetches every clip in order (plus the thumbnail for a video, best-effort), builds each item's provider ref from `mediaName` / `tileId` / the job's `projectId`, and turns refused tiles and missing items into `errors`. `runFlowBatch` wraps the kit loop with three honest cancel lines: cancelled during submit ("FlowPilot may have accepted a job we never learned the id of"), cancelled mid-poll ("FlowPilot may still finish it server-side; we stopped listening"), cancelled during the download ("the media exists and credits were spent"). The per-job bookkeeping is deleted at settle.

`flowTransport` is the provider's execution adapter: `generateBatch` runs the batch, inspects each image for its real size and average colour (`inspectImage`), takes the poster's colour for a video, and maps the `refs` back to card ids; `generateImage` / `generateVideo` are batches of one.

**The catalog** (`models.json`): `nano-banana-pro` (image, premium), `nano-banana-2` (image, standard, the default), `veo-3-1` (video, standard, the default; its `wireId` is deliberately the free Lite tier even with test mode off — a paid tier is a deliberate edit of this file), `omni-flash` (video, cheap, the one model with `refs.video: true`, durations 4–10 s). Every model allows a batch of 4.

**The settings** (`settings.ts`, declared in the manifest so the Settings tab renders the form under the plugin's card): `baseUrl` (default `http://127.0.0.1:8001`), `projectId` (blank = the project FlowPilot has open), `concurrency` (default 2, clamped 1–6), and `testMode` — default ON, `dangerous: { when: false, confirmWord: "SPEND", warning: … }`. `applyFlowSettings` pushes the stored values into the runtime config at activation and on every change (`watchFlowSettings`). At activation the plugin also copies values still stored under the older `kernel.flow*` keys into its own namespace (`settingsService.rawStored`), only where its own key has never been written, and never copies a stored `flowTestMode = false`: spending never re-arms without the word. The plugin's Settings section (`GoogleFlowSection`, "Generation engine") holds the engine switch and shows the `SPEND` box when switching to Google Flow would spend; the four values are not repeated there.

**The four commands** (`media.ts`, registered from `activate()`; the host unregisters them on deactivate):

| Command | What it does |
| --- | --- |
| `flow.uploadMedia { nodeId }` | A READY IMAGE card (an image asset or a `genImage`) goes into the open Flow project: `POST /api/upload-media` with the bytes as a data URL, then `GET /api/upload-status` every poll interval (six-minute deadline) until `complete`; the returned `mediaName` is stamped on the card as its provider ref (a background write, never a snapshot). It is the card's run (kind `flow.upload`, verb "Uploading", `settles: false`), so Processes shows it and a second one on the same card is `BUSY`. Agent-visible. |
| `flow.downloadOptions { nodeId }` | For a card carrying a Google Flow ref: `GET /api/download-options` → the qualities Flow's Download menu offers (`text`, `priced`, and the mapped `quality`: original, 2k, 4k, 1080p via `qualityOf`). Agent-visible. |
| `flow.downloadMedia { nodeId, quality, allowPaid? }` | `POST /api/download-media` then `GET /api/download-file` (a run of kind `flow.download`, verb "Downloading"); the bytes land under `flowdl:<nodeId>:<quality>:<stamp>` (an image through `storePicture`), are probed for size / poster / colour, and `placeAssetBeside` (`src/canvas/placeBeside.ts`) puts them as a NEW asset card right of the source, carrying the same provider ref — one undo step. `allowPaid` with test mode on is `REJECTED`. Agent-visible. |
| `flow.listProjects {}` | FlowPilot's project list for the signed-in account (`GET /api/project-list`: id, name, archived, generation count) and the pinned id. Available always. |
| `flow.useProject { projectId }` | Pins one project through the plugin's `projectId` setting (verified against the list when FlowPilot answers, unverified otherwise; empty unpins) — the fix for "Not inside a Flow project", which the job error now names. |
| `flow.pickDownload { nodeId, x, y }` | UI only: asks `flow.downloadOptions`, opens a context menu; a priced option reads "needs test mode OFF" while test mode is on and asks "Spend credits?" (`ctx.ui.confirm`) otherwise, then dispatches `flow.downloadMedia`. |

**The provider ref on cards.** `ProviderMediaRef { id, mediaId, projectId?, tileId? }` (`src/types.ts`) sits on result and asset cards. It is provider-neutral by name so core can store where a card came from and offer the provider's own doors without learning provider vocabulary. The card menu (`src/canvas/canvasMenus.ts`) offers "Upload to Google Flow" (a ready image without a `provider.mediaId`) and "Download from Google Flow…" (a card with one) by `commandTitle("flow.uploadMedia")` / `commandTitle("flow.pickDownload")`, and only while `hasCommand` says the plugin is enabled.

### 10. The I15 wall

`tests/providerIsolation.test.ts` reads every file under `src/` and fails when a file outside `src/plugins/google-flow-nodes/` matches the case-insensitive token list (FlowPilot, WIRE_MODEL, flowClient, flowConfig, the model ids and their marketing labels, "Google Flow"). A whitelist names the honest exceptions with a reason each (the Documents tab's persisted script vocabulary and `canvasBuilder.docVideoModel`), and a second test fails when a whitelisted file goes clean, so the list cannot rot. Its alias-literal twin refuses bare `"imageGen"` / `"videoGen"` string literals outside the alias and migration machinery: creation sites and type checks go through `generatorTypeId()` and the registry, never a spelled id. The model chip keeps the wall too: `gen.modelChip` reads the label from the ACTIVE provider's catalog, so no core manifest or stylesheet names a model.

### 11. Piles and curation on the canvas

The Run's cards go in a column right of the generator (`batchPositions` → `batchColumnX` + `columnLayout` in `src/canvas/autoLayout.ts`, each card's box from its manifest through `resultBox` → `sizeFor`); each batch gets its own column by index. Cards stay where a Run put them: there is no layout pass after a generation.

**Curation** (`curateBatch`): the KEEP set of a batch is picked, liked, consumed (the card feeds another generator as a reference or frame), or still working — a card whose run is live (`runRegistry.activeForNode(id) !== undefined`, queued or running), read from the registry, never from node data. Everything else piles into ONE slot at the column's end when there are at least two of them (`keepPileColumn` + `stackLayout`, cascade offset 14 px), so a keeper and a pile can never overlap. Once anything is picked, the unpicked, unliked, unconsumed cards are `dimmed` and their result edges turn `dim` while picked ones turn `accent`; a pile hides every edge but the top card's, which carries `countLabel`. The cascade is array order (`raiseInArray` moves pile members to the end — React Flow paints later nodes on top) and `zIndex` stays 0, because a node zIndex leaks onto its edges and hides them. `expandBatch` spreads a batch back into a column; `recollapseBatch` piles it again; `deleteUnpicked` removes every unpicked result of a batch in one undo step (liked cards included — like protects from piling, not from this delete). Curation writes are layout `mutate({ snapshot: false })` calls; pick and like are `updateNodeData` from their commands.

**Reading a pile.** A card learns whether it sits in a pile from the graph index (`src/state/canvasIndex.ts`): `facts.stack = { count, isTop } | null`, computed once per structure change for every card, and the shell's `Badges.tsx` draws the count on the top card. No card scans the canvas for its siblings.

**Reference piles** (`collapseRefs` / `expandRefs`): a generator's ingredient references hug its left edge in a column; frame-slot images and liked references never pile; the rest pile when there are at least two; the generator remembers `refsCollapsed`, and its refs chip ("2 refs ▾ / ▸") toggles the two commands. A reference that is *another generator's result* is anchored — its producer owns its position, and a consumer never moves or piles it. A hand-drawn ingredient edge joins the column or the pile (`onEdgeCreated`); a hand-drawn slot edge evicts the slot's previous occupant inside the same snapshot (`capacityConflicts`).

**Click rules** (`onNodeClick` in `src/canvas/flowHandlers.ts`): a click on a stacked card expands its pile (`gen.expandStack` — a reference pile or a result batch); a click on a dimmed, expanded result re-piles the batch (`gen.recollapseBatch`); any other click on a media card reveals it in the Inspector. **Like and pick** are commands, not buttons on the card: `gen.toggleLike` / `gen.togglePick` (agent-visible, the palette); the result manifests declare only the `stack` badge, so the shell draws no heart, tick or fullscreen button on a result (`Badges.tsx` draws them only for a manifest that declares them). Fullscreen is the Inspector's: its button, the preview's double-click, Shift+F. **The right-click menu** (`nodeMenu` in `src/canvas/canvasMenus.ts`) adds "Expand pile", "Delete unselected", "Show run" (`run.show`, when the card carries a `runId`), "Re-run with same settings" (`gen.rerun`), the two provider doors, and — with images selected — the spawn rows.

### 12. Spawning generators, frame slots, the + door

- **Spawn from images** (`src/canvas/spawnGens.ts`): "→ Video gen · START / END frame" makes one video generator per selected image with that image in the slot (`gen.spawnFrameGenerators`); "→ Video gen · ingredient" / "→ Image gen · ingredient" make one generator fed by all of them or one per image (`gen.spawnIngredientGenerators`); a video generator spawned with ingredients is born in ingredients mode. One snapshot per spawn, every generator through `createNode`.
- **Frame assignment** (`src/canvas/frameAssign.ts`): with video generators SELECTED, an image on the canvas (`gen.assignFrame`) or one that may not be on the canvas yet — a Library item, a file (`gen.assignFrameFromSpec`) — becomes each generator's first or last frame (or an ingredient). Every generator gets its own duplicate of the image (`frameClone: true`) so one popular frame never fans a dozen edges across the canvas; re-assigning a slot removes the previous edge and, when its source was such a clone, the clone too.
- **The + door** (`gen.newGeneratorFrom { sourceId, kind }` → `newGenFromImage` / `newVideoFromMedia`): a fresh generator placed right of a media card, centred and with its prompt focused; an image lands in the video generator's first-frame slot, a video becomes an ingredient on a video-reference-capable model in ingredients mode. It is a command door (agents, recipes); the card menu's spawn rows are the UI route.
- **Uploads**: the `ref` port's click opens the native picker (`gen.addReferenceUploads`; non-image files are skipped unless the model and mode allow video); a frame slot's click uploads one image into it (`gen.setFrameUpload`). Uploaded files are ingest cards: each becomes an `ingest.probe` run that settles its facts ([chapter 8](08-how-a-node-gets-onto-the-canvas.md)).
- **Multi-select batch operations** (`batchOps.ts` plans, applied by `batchItems` in `canvasMenus.ts`): with several generators selected, one menu sets the quantity, the model (per kind), the aspect or the duration on all of them, appends text to every prompt, sets start / end frames, or runs them all; `planDuration` skips a video generator whose model cannot take that length.

### 13. The duplicate-request hint

`computeRunKey` (`runKey.ts`) hashes a versioned canonical JSON of the click's intent: kind, the APP model id, `testMode`, `engineMode`, aspect, duration, mode, the prompt and the sorted reference identities (`refIdentity`: `contentHash`, else `blobKey`, else `posterKey`, else `path`, else the node id; frame-slot references ride prefixed `first:` / `last:`). The key is stored on the run; the history service indexes finished `done` gen runs by `${projectId}:${runKey}` (`findRunKey`). `warnIfDuplicate` fires once per Run click, fire-and-forget through the injected `genHistory()` seam (wired in `src/state/historyWiring.ts`; a no-op in tests), and on a hit toasts "You generated this exact request before — it's on the canvas." with a **Show it** button that switches canvas, opens the Canvas tab and focuses the prior card. Generation always proceeds: the provider is non-deterministic and no seed rides the wire, so skipping would be a lie.

### 14. The engine banner and chip

`engineBanner()` is one honest sentence about where pixels come from ("engine: Google Flow (FlowPilot) — Run clicks submit real generation jobs", or the placeholder wording, or "flow mode with NO provider registered"). `setEngineMode` writes it to the Terminal, and `EngineChip` shows it: one read-only button on the shell bar at the bottom of every tab (`src/shell/ShellBar.tsx`) and on the Processes tab, re-rendered from `engine.modeChanged`, labelled with the provider's short name or "Placeholder", opening Settings on click. The switch itself is `engine.setMode { mode, confirm? }`: switching to `flow` while test mode is OFF is accepted only from the Settings tab (`source: "ui"`) with the provider's confirm word — for an agent that can read `settings.describe`, a word is a lookup, so the money path needs a human, not a password.

### Life of a Run click (×3 images, Google Flow, test mode on)

1. The user clicks **Run** in the generator's live body; it dispatches `gen.run { genId }`. The bus validates; the generator type has no plugin executor, so the handler calls `generateImages(genId, { ctx })`.
2. `generateImages` reads the card's prompt, model (`nano-banana-pro`), aspect and batch (3); captures the canvas; computes three positions from the result manifest's box for 9:16; makes a `batchId`; computes the `runKey` and fires `warnIfDuplicate` (fire-and-forget); logs `run: 3× image — nano-banana-pro · 9:16 — "…"`; creates three `genImage` cards through `createNode` with no status; and `insertBatch` writes them and their result edges in one `mutate` — the one undo step of the Run.
3. `runBatchIntoCards` calls `generateImageBatch({ count: 3, refs, runKey, batchId, ctx, target, settle })`. `openRun` creates the `gen.image` run naming the three cards, the captured canvas, lane `gen`, verb `Generating`; the registry announces `node.statusChanged { queued, recorded: false }` for each card, so each plate reads "Queued"; `noteGeneratorRun` makes the generator's header read "1 queued".
4. `submitJob` queues the job in the `normal` priority lane; when a slot is free it reports `generating`, the engine calls `runRegistry.started`, the three plates read "Generating" and the header "1 running". Nothing has written the canvas document after step 2.
5. `flowTransport.generateBatch` → `runFlowBatch` → `runProviderBatch`. `submit` builds `settings { mode: "image", modelName: "Nano Banana 2" (the test-mode override), aspectRatio: "9:16", quantity: "x3" }`, reads each reference's bytes (or sends its `mediaName`), and posts to `/api/generate-and-return` with `clientRequestId = batchId`. The Terminal shows the payload with byte counts, then "image x3 job accepted → J, waiting for Google Flow".
6. The kit polls every 2.5 s; each poll is a progress heartbeat on the run ("preparing — still queued at Google, 45 s"), so the Processes row never looks stalled — and still no store write. On `complete` the client remembers the row and returns `done`; the kit notes "downloading media…".
7. `downloadAll` fetches the three clips in order and builds each item's provider ref. `generateBatch` inspects each image for its real size and colour and returns three `ok` slots (a refused tile would be a failed slot carrying Google's text).
8. The engine's `track()` awaits the settle: each picture goes through `storePicture` under `genimg:<nodeId>`, then ONE `settleNodeRuns` writes the three cards (`blobKey`, size, colour, `provider`, `runId`, `lastRun { status: "done" }`) in one store commit with no snapshot, and announces `node.statusChanged { done, recorded: true }` per card. The reference cards the provider uploaded get their `provider` through `patchNodeAnywhere`. `workPending(-1)` per card.
9. Only then the engine moves the run to `done`; `run.finished` reaches the history service, which persists the record and indexes the runKey; the generator's chip disappears. The Processes tab and the action log show one run for the click.

A video Run differs in three places: frames mode sends `frames { first, last }` (ingredients mode sends the pile), the settings carry `subMode` and `seconds`, and the store step writes the clip's bytes once, proves the poster before storing it, and declares the clip's waveform from the bytes in hand.

### Life of a pick

The pick button dispatches `gen.togglePick { nodeId }` (undo `none` — a cheap, reversible toggle). `togglePick` flips `picked` and calls `curateBatch(genId, batchId)`: the picked card (plus liked, consumed and still-working siblings) keeps a full slot; the rest pile into the last slot, dimmed, their edges hidden except the top one with "× N". Clicking the pile spreads it again; clicking a dimmed card re-piles.

### Life of a cancel (card 3 of a ×4)

The plate's Cancel on card 3 dispatches `run.cancel { runId }` (the card's run view knows the id; an agent sends `{ nodeId }` and `cancelByNode` finds the one active run whose `nodeIds` include the card). The registry calls the engine's `abort`. A waiting job leaves its lane and never starts. A running job frees its slot now; the kit loop throws `CANCELLED` at its next check, fires the courtesy `cancel()` unless the job already completed, and the client prints its honest line. `track()` sees `isCancellation(err)` and awaits the settle, which writes `cancelled` on all four cards in one commit — calm grey, no error text, no snapshot; then the run ends `cancelled`. A card whose job settled a moment earlier answers `cancelled: 0` — a harmless race, not an error.

### Life of a canvas switch in the middle of a run

The user clicks Run on canvas A and opens canvas B while the job works. The run keeps going; its cards were captured on A. When the provider delivers, `settleNodeRuns("A", items)` sees that A is not open, so the app sink loads A's stored document inside the canvas lane, migrates it, patches the batch's cards and saves it. Canvas B is untouched. Opening A again shows the pictures and the Done outcome.

### Life of a quality download

Right-click a card that came from Flow → "Download from Google Flow…" (`flow.pickDownload`). The menu lists Flow's own options (1K / 2K / 4K for images; 720p / 1080p free and 4K for 50 credits for videos). A free option dispatches `flow.downloadMedia { quality }`; a priced one is blocked while test mode is on and asks "Spend credits?" otherwise. The download runs as a `flow.download` run, the file is probed, and `placeAssetBeside` puts it as a new asset card right of the source in the same band, past anything already there, carrying the same provider ref — one undo step.

### Writing a new provider (Higgsfield, HeyGen)

Copy `src/plugins/google-flow-nodes/` to `src/plugins/<name>-nodes/`. In the manifest set `id`, `namespace` and the settings (keep a `testMode` with a `dangerous` confirm word when requests cost money). Transcribe the catalog into `models.json` (app ids, wire ids, capabilities); a bad entry fails loudly with its field name. Rewrite `client.ts`: `submit` posts the request and returns a job id; `poll` maps the service's states onto `queued` / `running` / `done` / `failed` (remember the result on `done` so `download` reads no extra wire); `download` and, when the service answers a quantity with one job, `downloadAll` (send `req.count`, map per-item failures into `errors`); throw `GenApiError` with the standard codes (`NOT_CONFIGURED`, `HTTP`, `JOB_FAILED`, `BAD_RESPONSE`, `NETWORK`, `TIMEOUT`) and the cards and the Terminal render them for free. Register from `activate()` through arm functions that return disposers — `arm<Name>Provider()` (registry + transport + `configureProviderRuntime`) and `arm<Name>NodeTypes()` (`registerProviderNodeTypes(provider, { namespace, image, video })`, no aliases) — and return the combined disposer so disabling the plugin really disables it. Write `docs/index.md` in the Agent-Skills format, add the plugin to the core list or ship it as an installed plugin, run `npm run check`. The generator card, its bodies and its "2 running" chip, the picker, `nodes.describe`, the dock buttons, the engine chip, the queue, runs and cancellation, the settle, batches, piles, curation, undo, the duplicate hint and the I15 wall all come for free.

## Decisions

### The split

| Decision | Why | What we rejected |
| --- | --- | --- |
| The kit retries a request ONCE when the provider's `shouldRetry(error)` calls the failure transient (`MAX_RETRIES = 1`, `retryDelayMs`), never on a timeout or a cancel | an account-side refusal ("unusual activity") passed on the next try in the owner's test; the loop is the kit's so every provider retries the same way; twice is a refusal, and retries spend credits | retrying inside a provider; retrying every failure; a retry count per provider |
| Generation is two halves: a provider-agnostic kit and a provider plugin shaped exactly like a third-party plugin. | The canvas must host other providers as nodes; a new provider must be a folder copy, not a core edit. | Google wired through core with a "provider" switch. |
| The kit keeps `GenTransport` as its internal execution seam and ADAPTS `GenerationProvider` into it (`runProviderBatch` + the plugin's post-processing). | The engine, queue and `genFeature` stay written against one stable shape while providers get the exact submit/poll/download contract. | Rewriting engine/queue/genFeature onto the provider shape (risk without benefit). |
| The kit is a LIBRARY folder under `src/plugins/`, not a registered plugin; `gen.*` commands live on the core bus. | Zero churn in the command catalog for no user-visible gain. | Moving `gen.*` into a plugin (catalog split, recipe re-plumbing). |
| The engine's `flow` mode resolves the FIRST registered provider's transport; the catalog answers from the first registered provider. | A single-provider world, and no provider string may live in the kit (I15). | A kit-side `"google-flow"` literal; a provider-selection UI. |
| A provider registers from `activate()` through arm functions returning disposers, never at module evaluation. | Disabling a plugin must disable it: with module-evaluation registration the Settings section would vanish while Run still hits the wire. | Module-evaluation registration with a disable check inside the client. |
| A second registration with the same provider id is a terminal `BAD_MANIFEST`; re-registering the identical object is a no-op. | Two plugins claiming one id is a configuration bug the user must see; HMR re-evaluates modules. | Silent last-writer-wins. |
| The generator bodies (`GeneratorStill`, `GeneratorLive`, `ModelPicker`) and the result body (`ResultLive`) are core components named by the manifests and fed by the catalog. | A provider ships zero React to get working generators; the picker renders any catalog. | Per-provider card components. |
| Core offers a provider's commands by `commandTitle()` / `hasCommand()` only (the two card-menu doors). | The labels are the plugin's own titles, so core spells no provider name and a disabled plugin removes the rows automatically. | A menu-contribution registry (more machinery than two items warrant — the natural step when a second provider lands). |
| `ProviderMediaRef { id, mediaId, projectId?, tileId? }` is a provider-NEUTRAL field on result and asset cards (a stamp-only schema version). | Core must store where a card came from so the provider's own commands can act, without learning provider vocabulary; a card copied to another canvas keeps it. | A `flowMediaName` field (an I15 leak); a side table in the plugin's database. |
| The I15 test is a grep over every core file with a reasoned whitelist that self-checks for staleness; its tokens are case-insensitive and include the marketing labels. | A comment saying "FlowPilot" leaks the same as code; a whitelist row without a reason is a review finding; a clean file must drop its row. | A lint on imports only. |
| The Documents tab's `veo-3.1` / `omni` vocabulary and `canvasBuilder.docVideoModel` are whitelisted I15 exceptions. | They are values in persisted user documents (a script format), not provider wiring. | Renaming the document format (rewrites user data for a lint). |

### The generator card

| Decision | Why | What we rejected |
| --- | --- | --- |
| Both generator kinds are ONE fixed 480 × 212 card on the node shell with the settings bar as the box's bottom edge (`.gen-bar`, full width, `--card-bar`) holding every setting and, at its right, the prompt library / Copy / Delete icons, an actions row (the references chip, Run) above it, and the still drawing the SAME bar: the pills as static spans in the live buttons' metrics, the icons as the bar's background sprite. | The owner wants the bar on show on every card, not only a selected one, with the actions at its right; the video settings (batch, model, duration, aspect, mode) plus the icons need 480 px; a box that holds everything is a box the shell can declare, cull and hit-test without measuring. Moving the generators onto the shell measured, at 400 cards in the release build with culling off, a fit-all pan going from 23 to 43 fps and a cold open from 1.41 s to 0.83 s. A bar along the edge reads as the card's base; a pill floating inside the body did not. | One row holding everything; a pill hanging below the box, outside the card's declared size; a rounded pill inside the body. |
| The header has no title (`title: "none"`): the 22 px filled kind icon on the left (`iconSize: "large"`), "2 running" flush in the right corner, and NO model chip. | "Untitled image generator" said nothing the icon does not say; the model is the settings bar's pill, where it is changed — the owner asked for the corner copy of it to go. | The derived name; the model inside the prompt box; the model chip with the provider's letter in the corner. |
| A header chip keeps the base chip's INLINE pill box (`Chip.tile`, a one-letter tile before the label, stays in the contract for a plugin's chip; no bundled chip uses it now). | A full-height `inline-flex` box made Chrome keep the chip and the header after it out of the viewport's one moving layer (measured with the LayerTree protocol — the smoke's `moving:one-layer` row went red). | A flex box for the chip. |
| A generator is live only when SELECTED or edited (`liveOn: ["select", "edit"]`). | Hovering a generator grew its textarea under the pointer, so the typing cursor appeared on every pass; nothing on a generator needs a hover. | The default select / hover / edit triggers. |
| The references port carries the icon `Images`, the frame slots `SkipBack` / `SkipForward` (`PortUi.icon`), drawn by the shell OUTSIDE the card 24 px left of the handle in the port's colour; the prompt starts at the card's padding. | An icon says "references" and "first / last frame" better than "Refs", "1", "2"; outside the box they never cover the prompt and the body keeps no left gutter for them. | Captions inside a 36 px left gutter; icons over the text. |
| The media ports are blue (`--port-active`, what `--port-image` / `--port-video` / `--port-media` / `--port-asset` resolve to); arrows and the media colour stay orange. | A port must read as a connector, not as the media it carries; one accent for every media port and slot. | Orange ports (they vanished against orange arrows); a colour per data type. |
| The video generator's Frames / Ingredients toggle changes `data.mode` and nothing else. | A toggle that also opened the Library panel surprised every click; a mode is a setting. | Opening the Library on Ingredients. |
| The cards are a lighter grey than the panels: `--card-bg`, `--card-head`, `--card-bar` tokens for the body, the header bar and the settings bar. | Cards must stand out from the canvas and the panels around them; a token is the one way a colour enters the stylesheet. | The panel colour on cards; raw literals. |
| When a card becomes selected, a generator's large kind icon and a media card's kind mark pop once (`ns-pop`, 360–420 ms, `animation-fill-mode: backwards`; off under `prefers-reduced-motion`). | A short pop says "this one"; `backwards` never leaves the element on a transform of its own — a finished `forwards` animation would keep it on its own compositor layer and break the viewport's one moving layer; no animation runs forever. | A looping glow; `forwards`. |
| The size is derived from the manifest on every load (`normalizeNodes`), with no schema version and no migration. | Size is not data: `createNode` is the one writer of a card's box, so a generator saved at another width simply takes 440 × 212 when its canvas opens. | A migration that rewrites stored widths. |
| The card has no status pill (`status.pill: "none"`) and is never in a run's `nodeIds`; its header says "2 running" from the plugin fact `gen.runs`, read by the chips function `gen.modelChip`. | A generator stays re-runnable while its batches work (a card with a live run refuses a second one with BUSY); a fact notifies only the card whose count moved. | A run-registry subscription per card; a status pill that always reads Idle; putting the generator into the run's `nodeIds` (BUSY on the second Run). |
| A chips function receives the card's plugin facts as its second argument (`ChipsFn(node, ext)`); the Header passes `facts.ext`. | A chips function can follow a registry and stay pure. | A second chips field in the manifest; a hook inside the Header. |
| The engine records which generator a run works for (`noteGeneratorRun(runId, target.generatorId)`) the moment it creates the run. | The registry notifies before the caller learns the run id, and reading the graph index from inside a facts provider's `get` would re-enter the index's own sync. | Mapping a run's result cards back to `data.genId` through the canvas index. |
| ONE facts provider (`gen.runs`) serves every provider that arms generators, over a live list of their type ids. | `registerNodeFacts` refuses a duplicate id, and two providers can be registered at once. | One facts provider per namespace (a different `ext` key per provider). |
| `gen.modelChip` is registered by core before the core manifests; the factory registers it only when it is absent (a headless arming) and never unregisters it. | `registerNodeType` refuses a manifest that names an unregistered chips function, and the core result cards name it too — a provider deactivating must not take their chip away. | Registering it from the provider's `activate` (core result cards would lose it on deactivate). |
| One still body and one live body for both kinds; the kind comes from the manifest's out port (`generatorKind`). | Two cards would drift; the out port is what makes a generator a video generator, whatever its type id is called. | Separate image and video components; a type-id comparison. |
| The still prompt is drawn in the live textarea's metrics (13 px type, 19 px lines, the same padding) and paints the panel behind itself; the still body is two elements. | A still ↔ live swap moves no letter; the still card stays inside the shell's 16-element budget. | The generic still-text metrics (the text jumps on every swap); a `:has()` background rule on every card. |
| The other mode's ports are ghosts (declared and placed, never moved); a mode toggle changes only which ports are active. | An edge keeps its anchor and nothing re-measures on a toggle. | Mounting ports per mode and re-measuring the card (`updateNodeInternals`) after a toggle. |
| Every menu (model, duration, aspect, the @ list) opens in `NodePopover`; the aspect and duration lists are the shell's `ChoiceMenu`. | One portal that closes on a pan, a zoom, a drag or an outside press, and keeps the card live while open; one list-of-choices menu for every card. | Window `pointerdown` listeners per card; menus inside the box; a native `<select>`. |
| The @ mention buttons call `preventDefault` on mousedown, so the textarea keeps the focus. | A mention is ONE `canvas.commitPrompt`; otherwise the blur commits the bare "@" first — two undo steps. | Committing on the button's click after the blur. |
| A prompt focus request is routed by the shell's live tracker (one `useApp` subscription) as "edited"; the live body focuses its textarea and ends the edit when the focus did not take. | The card must be live to have a textarea, and only that one card may wake. | Selecting the new generator; a per-card subscription to `focusPromptId`. |
| The video generator's header icon is Phosphor's `FilmSlate` (its clapperboard); the dock button keeps the lucide `Clapperboard` name. | The shell's header icons are Phosphor, imported per icon; the dock is lucide. | Adding a second clapperboard icon to the shell's table. |
| A bar header whose type declares badges reserves room for them by a per-type class decided from `manifest.ui.badges`. | The class is static, so no render follows a badge appearing. | A `:has(.ns-badges)` selector on 400 cards; a per-card computed flag. |

### Result cards and their status

| Decision | Why | What we rejected |
| --- | --- | --- |
| Result cards are born with NO status, run id or outcome; the batch run names every card (`target.nodeIds`) and the canvas captured at the click. | A card's live state is its run's (invariant S): after a reload, an undo or a canvas switch nothing stale can remain in the data. | Cards born with a "queued" word and patched through "generating" to "ready". |
| NOTHING writes the canvas store between `insertBatch` and the settle. | The status words cost 2N store commits per batch mid-run (a run-id stamp and a "generating" word per card), each one waking the save scheduler; the smoke row `gen:one-settle-write` counts exactly one write touching the cards between the Run and the settle. | Background patches for the phases; stamping the run id at creation. |
| The settle is ONE `settleNodeRuns(runCanvasId, items)` call: media + `runId` + `lastRun` for every card, one store commit on the open canvas, one load-patch-save of a closed one. | One commit is one render of the batch and one save; a closed canvas still gets its pictures. | One write per card; writing only to the open canvas (results lost on a tab switch). |
| The engine awaits the caller's settle BEFORE the run's terminal move (`GenRunEnd` handed to `settle`; a settle failure is logged and the run still ends). | A result card with no run, no media and no `lastRun` reads Interrupted by its orphan rule, so a done-then-settle order would flash Interrupted on every card. The executor host keeps the same order. | Settling after `track()` resolves. |
| The run id reaches the cards through the settle's `GenRunEnd`; the "2 running" chip is fed by the engine from `target.generatorId`. | The run id is needed only at the settle (provenance and `lastRun`). | A per-card hook fired at run creation; reading `activeForNode` right after starting the job (relies on the synchronous prefix of an async function). |
| Every settled card carries `runId` — done, failed and cancelled alike. | The card menu's "Show run" and the Inspector's provenance read it, and a failed card is exactly the one whose run the user wants to open. | `runId` on done cards only. |
| A slot the provider did not fill fails with `KernelError("JOB_FAILED", <the provider's reason>)`; a whole-batch failure keeps the thrown error's code; `lastRun.error` is the plain message and `lastRun.code` the code. | The message never contains the code (the house rule), and the card shows Google's own words. | A code-prefixed error text on the card. |
| When no run could be created, every card is settled failed (no run id) and the Terminal says why. | A card must never sit waiting for a run that does not exist. | Leaving the cards to read Interrupted. |
| With no canvas to capture, the Run stops with a Terminal warning before inserting anything. | `createRun` refuses cards without a canvas, and a settle needs one. | Inserting cards with no run. |
| An empty result card with no run and no `lastRun` reads Interrupted through the manifest's orphan rule (`orphan: "interrupted"`, "The app closed before this finished."). | There is no job to resume after a reload; the card must say why it is empty, and nothing has to be written for it to say so. | A stored failed word carrying an "Interrupted —" sentinel text. |
| A result card's box is today's table keyed by the REQUESTED aspect (`RESULT_BOX`). | A card that resized when its bytes arrived would shove the batch column. | An equal-area rule; the ratio from the delivered pixel size. |
| The model label is the chips function `gen.modelChip`, which reads the field the out port implies (`videoModel` for video, else `model`); the result manifests declare no header, so no chip shows on a result card. | The label comes from the ACTIVE provider's catalog (I15-safe); a take is its picture, and the model it came from is in the Inspector. | A raw model id in a declarative chip; the model name inside the plate; the model on the card. |
| A result card and a media card wear NOTHING but the picture and a kind mark (`header: { variant: "none" }`, no tags, `badges: ["stack"]`, `media.kindMark: true`): no name, no duration, no GENERATED / uploaded / session / dup tag, no heart / tick / fullscreen button. | The picture is the information; every word and button on it hid part of it and cost elements on 400 cards; the name, the length, the origin and the actions live in the Inspector, and like / pick stay commands (`gen.toggleLike` / `gen.togglePick`). | The overlay header; the tags; the three buttons on a live card. |
| The kind mark is ONE element (`.ns-kind`) whose glyph is a CSS mask (`--kind-glyph`), and zoomed out the box's `::after` draws the same glyph at 46 % of the card (`cardKind`: `gen-<out type>` for a generator, else `data.kind`, else the out port's type, written as `data-kind`). | A media card must say image / video / audio and a generator image / video from afar, without zooming in; a mask is one paint per card, no SVG element per card. | An `<svg>` per card; no mark on the tile. |
| ONE place speaks for the status: while the plate covers a result's body, the header pill steps aside; the plate shows a reason only for danger and warn tones, clamped to 4 lines. | The pill and the plate repeating the same word is noise; a running card's note belongs in the tooltip. | Both at once; a detail line for every state. |
| The plate's Cancel appears only on a live, unstacked card. | A still card stays cheap. | Cancel on every still card. |
| Generation runs carry the verb "Generating". | The plate and the Processes row say what the card is doing. | The generic "Running". |
| A cancelled card turns Cancelled on its own; no toast follows a cancel. | The card is the answer; a toast from a shell button would repeat it. | A "Generation cancelled" toast. |
| Every surface reads a result's status through the one presentation (`nodeStatusPresentation` over the run view, `src/canvas/status/`). | The canvas plate, the Navigator dot, the Inspector pill and Processes must agree; a new status word without a branch fails `tsc`. | A per-type status switch and icon for result cards. |
| A result card's picture and hover clip are the shared card media layer's: the hover video starts after the 150 ms hover intent, is revealed on its first decoded frame, and the clip's URL is resolved only while the card is live. | A populated canvas must not open every card's clip at mount, and a hover must never blank before the first frame (I9). | A `<video>` per card; a hover that starts mid-gesture. |
| A generated image's bytes go through `storePicture` (the bytes, the primed URL, the 480 px card thumbnail); a clip's proven poster too; the clip's own bytes are written once and their URL warmed. | One picture writer makes every card picture and thumbnail the same way ([chapter 9](09-the-media-pipeline.md)); genFeature is the only writer of these bytes, so it needs no "already stored" path. | Writing posters directly; a second writer for generated pictures. |
| A generated clip's waveform is a background `peaks` need from the bytes in hand (owner `gen:<nodeId>`), released once the result lands. | A blob-backed clip has no file a worker could stream; holding the need would keep the clip's Blob alive in the job's parameters for the whole session. | Leaving the need declared; decoding the waveform when a card first shows. |
| A generated video's poster is PROVEN before it is stored (the provider's thumbnail decoded, else the first frame decoded locally). | A card must never show a broken picture. | Trusting the provider's thumbnail. |
| The generation tests arm the app's outcome sink per file (and disarm it after). | That is the convention of the other settling writers; arming it for the whole suite would change the state of about 160 other test files. | Arming the sink in `tests/setup.ts`. |

### The wire and the money path

| Decision | Why | What we rejected |
| --- | --- | --- |
| `client.ts` (with `media.ts`) is the ONLY file that talks HTTP. | One place to audit every endpoint, header and payload — the money path. | fetch calls sprinkled through the kit. |
| Test mode is ON by default and forces the cheapest tier per mode on every request; the card still shows the chosen model. | A Run click must never spend by accident; the picker "lies" by design so the workflow can be exercised for free. | A per-run confirm; a separate "demo" provider. |
| `testMode` is a `dangerous` setting: turning it OFF needs the typed word `SPEND`, and only the Settings tab (`source: "ui"`) may set the dangerous value. | For a human the word is a slip-guard; for an agent that can read `settings.describe` it is a lookup — the money path needs a human. | Hiding the word from `describe` (the form needs it); a separate confirm-token flow. |
| `engine.setMode` to `flow` with test mode OFF needs the same word and is hidden from agents. | Switching engines is the other door to real spending. | A confirm on every engine switch (placeholder is free). |
| The engine chip is read-only and opens Settings; the switch lives in the provider's Settings section. | A one-click chip with no confirm is exactly the trap the dangerous setting exists to close. | A toggling chip. |
| `veo-3-1`'s `wireId` is the free Lite tier even with test mode off. | Upgrading to a paid tier is a deliberate `models.json` edit, never an accident. | Mapping the app id to the paid tier. |
| A stored `kernel.flowTestMode = false` is never copied into the plugin's namespace; the other three values copy only where the plugin's key has never been written. | Copying it would silently re-arm real spending without the word; the safe direction costs one retype. | Copying all four values blindly. |
| A priced download quality is refused while test mode is on and confirmed by the user otherwise (`allowPaid`). | The money path stays behind SPEND; image upscales are free per the guide. | Always allowing paid; a second dangerous setting. |
| `flow.uploadMedia` takes ready IMAGE cards only. | Flow's upload door is for images; the video-reference path is not plumbed. | Uploading videos "just in case". |
| The flow upload and download are the card's own runs (`nodeId`, verbs "Uploading" / "Downloading", `settles: false`). | The card shows what it is doing and a second upload of the same card is BUSY; nothing writes an outcome the card does not need. | Runs about no card; an outcome written for a transfer. |
| Reference bytes never reach the Terminal: the submit narration shows `{ filename, role, bytes }`. | A data URL of a 4 MB image in a log line is unreadable and the Terminal persists. | Logging the full payload. |
| With no provider configured, the runtime seam answers the SAFE values (test mode on, nothing can spend). | Core must never assume spending is allowed. | Throwing with no provider (the chip and menus render it). |
| The default engine mode in a window is `flow`; headless it is `placeholder`. | The placeholder silently answering real Run clicks is the "why did I get the fake video?" trap; a missing FlowPilot must fail loudly. | Placeholder everywhere by default. |
| `NOT_CONFIGURED` is thrown before any network call when the base URL is blank; `NETWORK` carries a checklist (is FlowPilot running, CORS). | A card and the Terminal must say what to do, not just that it failed. | A generic error. |

### Batches and references

| Decision | Why | What we rejected |
| --- | --- | --- |
| ONE Run click = ONE provider job whatever the quantity (`quantity: "x<N>"`); the queue's concurrency counts jobs. | Flow's ×N is one generation returning one row; N requests would spend N queue slots, run N separate generations and could not honour `clientRequestId` idempotency. | N jobs with merged results; a kit-level batch coalescer. |
| A slot the provider could not deliver fails ITS card with the provider's reason (or "fewer items than requested"); delivered slots stay done. | A partial row is normal (a refused tile); failing the whole batch would throw away paid results. | All-or-nothing batches; silently deleting the missing cards. |
| A transport without `generateBatch` (the placeholder) gets its N single calls INSIDE the one job. | The queue, the run and the cancel behave the same either way; the cards never see the difference. | A separate placeholder code path in `genFeature`. |
| The Run click's batch id travels as `clientRequestId`; `waitForSlot: true` is always sent. | A retried request returns the same job instead of spending twice; FlowPilot queues behind Flow's six-in-flight limit instead of refusing. | Retrying blindly; failing on a full queue. |
| References ride the request as `GenRef { handle, providerMediaId?, nodeId }`; the PROVIDER decides bytes-vs-id and reads bytes through `readHandleBytes`. | The kit stays provider-agnostic yet a provider that already holds the media must not re-upload; whole-media reads are legitimate for an upload. | Uploading every reference on every run; a kernel bytes API. |
| After a job, the provider's ids of the references it uploaded are stamped on the reference cards through `patchNodeAnywhere`. | The next run attaches them by id and nothing uploads twice; the stamp lands on the run's canvas even after a switch. | Forgetting the ids (re-upload every time); a write to the open canvas only. |
| A quality download lands as a NEW asset card right of the source (`placeAssetBeside`), with the same provider ref and blobKey `flowdl:<nodeId>:<quality>:<stamp>`. | The original stays untouched (stored bytes never change, I16); the Library's screenshot placement is the proven model. | Replacing the card's bytes; a child pile. |
| The COMPLETE poll remembers the whole result; `downloadAll` adds zero wire reads. | Download must not re-ask a service that may have moved on. | Re-polling at download time. |
| Image settings never carry `seconds` / `subMode`. | FlowPilot's validator refuses them for `mode: "image"`. | One settings shape for both kinds. |

### Runs and cancellation

| Decision | Why | What we rejected |
| --- | --- | --- |
| The ENGINE owns the `AbortController` and the `RunRecord`; the queue only observes the signal. | The record needs its cancel attached where it is created. | Queue-owned controllers. |
| The run is born queued and starts on the queue's `generating` phase (`runRegistry.started`). | A card waiting for a slot must read Queued, and only real work reads Generating. | Starting the run at creation. |
| The run lives in the run lane `gen`, so a queued card reads "Queued · N ahead"; the count is approximate there. | The job queue runs several jobs at once, so "ahead" counts every earlier live run of the lane; an exact position would need the queue's internals in the kernel. | No queue position; a position computed by the queue and written into the cards. |
| The kit owns the poll loop: cadence, the TIMEOUT deadline racing a hanging poll, the courtesy cancel on abort OR timeout (never after completion), progress heartbeats. | Every provider's cancellation is identical by construction; a dead service cannot park a card forever; cancelling a finished, billed job could delete the asset. | A provider-written loop; a bare `setTimeout` sleep (cannot be cancelled). |
| `CANCELLED` is a code, `cancelled` is a phase and a status, and `isCancellation()` is checked BEFORE wrapping a throw into `NETWORK`. | A fetch abort looks like a network failure; a cancel must never paint red. | Treating cancel as a failure. |
| A cancel narrates at info, writes no error text on the card, takes no snapshot. | A cancel is not a user edit of the graph; the "one error line per FAILED job" contract is pinned. | A red state; a snapshot per cancel. |
| `run.cancel { runId or nodeId }` (exactly one); by node it reaches the one active run whose `nodeIds` include the card (`cancelByNode`); a finished card answers `cancelled: 0`. | Card 3 of a ×4 must reach the batch's one run through the registry; clicking Cancel as a job settles is a harmless race, not an error. | A run id stamped on each card as a fallback; `NOT_FOUND` for a finished card. |
| Every poll is a progress heartbeat; "stalled" is derived at read time from the last heartbeat, never stored, no kernel timer. | A long Google queue must never look stalled; a run that really stopped talking must. | A stored "stalled" status. |
| A finished run drops its `cancel`. | "Recently finished" rows must never offer a Cancel that can only fail; 100 controllers must not stay reachable. | Keeping the closure. |
| Owners use `safeTransition`; an illegal move is logged, never thrown into the generation. | A bookkeeping slip must never break the real work. | Letting `transition` throw into the engine. |
| The queue guards a synchronously throwing producer. | A thrown `transport()` (no provider) must not leak a concurrency slot forever. | Trusting producers to be async. |
| A job Google already accepted cannot be recalled; the Terminal says so in three distinct lines (during submit, mid-poll, during download). | Honesty about credits: the app can stop listening, it cannot un-spend. | Claiming "cancelled" as if nothing happened. |
| The three `run.*` commands are agent-visible, undo `none`. | An agent must be able to stop what it started and find what ran. | UI-only cancel. |

### Piles and curation

| Decision | Why | What we rejected |
| --- | --- | --- |
| A Run's card insert is the ONE undo step of the Run; the settle, provider refs and layout writes never snapshot. | The screen responds at once, each card ends independently, and Ctrl+Z never has to "un-generate" a status tick (I5). | Inserting cards on delivery; snapshotting the settle. |
| Batches and pile members order by the creation-order `seq` stamp, never by array position. | Piles reorder the nodes array for paint order. | Trusting array order. |
| Pile cascade = array order (`raiseInArray`); node `zIndex` stays 0. | React Flow leaks a node's zIndex onto its edges and hides them. | zIndex-based stacking. |
| The keep set and the pile share one column and the pile IS a slot (`keepPileColumn`). | Overlap becomes structurally impossible; no collision detection pass. | Lay out, then detect collisions. |
| The keep set protects a card whose run is live (queued or running), asked of the registry (`activeForNode`). | Node data holds no live state; a waiting card must not vanish into a pile. A finished card (cancelled or failed included) piles like any other. | Reading a "generating" word in node data. |
| Liked cards never pile; frame-slot images never pile; a card that feeds another generator never piles. | Like means "keep visible"; a slot image is in use; a reference in use must not vanish into a pile. | Piling everything unpicked. |
| A card reads its pile from the graph index (`facts.stack = { count, isTop }`), computed once per structure change. | One pass for the whole canvas; a drag frame wakes no card. | A `useStackInfo` selector per card that scanned every node on every change. |
| A reference that is another generator's result is anchored: the consumer never moves it. | Its producer owns its position; two layouts must not fight. | Moving shared cards. |
| Pick, like, expand and collapse are commands with undo `none`; `deleteUnpicked` is undo `internal`. | Cheap reversible toggles are not undo steps; a delete is. | Snapshotting every toggle. |
| `deleteUnpicked` removes liked cards too. | Like protects from piling, not from an explicit delete of everything unpicked. | A third exemption rule. |
| `canvas.setNodeParams` takes a strict whitelist (`model, aspect, batch, videoModel, mode, durationSec, text, name`) — never `status`, `genId`, `batchId`, `picked`. | Agents must not forge card status or provenance. | An open patch record. |
| The prompt commits on blur through `canvas.commitPrompt`; the pill patches through `canvas.setNodeParams`. | One undo step per edit, never per keystroke (I18, I19). | Per-keystroke commands. |
| Cards stay where a Run put them; there is no layout pass after a generation and no Rearrange. | A layout pass after delivery moves cards the user has already arranged. | A settle-time rearrange. |
| Video generators spawned with ingredients are born in ingredients mode; a video dropped into `newVideoFromMedia` picks a video-reference-capable model. | Otherwise the card opens in frames mode with its edges on a ghosted port, or in a configuration that cannot accept the clip. | The frames default everywhere. |
| Frame assignment gives every selected generator its own duplicate of the image (`frameClone`); re-assigning removes the previous edge and its clone. | One popular frame must not fan a dozen edges across the canvas; only this file knows it made the clone. | Shared edges; a registry-side cascade. |
| Which edge leaves a full slot is the registry's capacity rule (`capacityConflicts`), applied inside the same snapshot. | One snapshot must cover the new edge and the eviction. | Evicting in `onConnect` (splits the undo step). |
| The @-mention in a prompt is a label (`@1`, `@2` from the attached references), not something the wire interprets. | The provider takes references by role, not by name. | A mention syntax on the wire. |

### Provenance and the duplicate hint

| Decision | Why | What we rejected |
| --- | --- | --- |
| The runKey hashes the APP model id + `testMode` + `engineMode`, NOT the wire model string. | The wire mapping is private to the money-path file, and test mode collapses every model to the free tier — hashing the wire string would collide models and flip every key on a toggle. | Exporting `wireModel()` from the client; ignoring test mode (a test duplicate is not a real-money duplicate). |
| Reference identities ride the runKey (`contentHash`, else `blobKey`, else `posterKey`, else `path`, else the node id); frame slots ride prefixed. | Two runs differing only by references are different intents; under-firing is the safe direction for a hint; two frames-mode runs with swapped images must hash apart. | Excluding references (the toast would over-fire). |
| The check fires ONCE per Run click, fire-and-forget, through the injected `genHistory()` seam (default no-op). | Card insertion stays synchronous; a batch of 4 must not toast 4 times; the generation tests stay IndexedDB-free. | Awaiting IndexedDB before insertion; per-job checks. |
| A hit is a toast with one action ("Show it"); generation ALWAYS proceeds. | Generation is non-deterministic and no seed rides the wire — skipping would lie. | Skipping the run; a blocking dialog. |
| App model ids are stable by contract. | They enter the runKey; renaming one silently orphans stored duplicate hints. | Free renames. |
| Video cards record `aspect` / `mode` at creation; a pasted card KEEPS its `runId`. | "Show run" and "Re-run with same settings" need the truth the card recorded; the bytes really came from that run. | Guessing at re-run time; remapping on paste. |
| `gen.rerun` reads the CARD, reuses the original generator only when its current settings equal the recorded ones, else seeds a fresh generator near the card with batch 1 — two undo steps on that path. | `gen.run` re-reads the generator, whose settings may have drifted; batch is on no card; the seeded path mirrors the manual add-then-run flow. | Patching the original generator; snapshot suppression inside `insertBatch`. |
| Finished runs persist (2000 per project, FIFO) with the runKey index; the service is enqueue-serialized and error-swallowed. | Dispatch never waits on IndexedDB; a failed write never breaks a generation. | Awaiting persistence. |

### Node types and the catalog

| Decision | Why | What we rejected |
| --- | --- | --- |
| `models.json` is validated with zod at plugin load; a bad entry is a terminal error naming the field. | A provider author must see the mistake on the first run, not on the first Run click. | Trusting the file; a runtime warning. |
| `capabilities` drive the generator manifest's ports and the connection rule; the `ui` block is presentation only. | Ports and controls must derive from what a model can do; the picker is catalog-driven with one source of truth. | A parallel picker-info table. |
| `modelEntry`'s last resort is the CHEAPEST tier; a declared default model missing from the catalog is TERMINAL at registration. | A silent fallback that picks whatever sits first in the file is a money bug. | First-entry fallback; a warning nobody reads before spending. |
| `capabilities(modelId)` throws for an unknown id (no cross-kind fallback). | Answering an unknown VIDEO id with an image model's capabilities would be a silent lie. | A default entry. |
| The video-reference predicate is NAMESPACED (`flow.videoRefsAllowed`) and registered / unregistered per provider. | Two providers must never clobber each other's connection rule; a predicate must die with its plugin. | One global predicate (last writer wins). |
| Generator manifests carry a `models` block that `nodes.describe` passes through — app ids only. | Agents learn what a model can do; wire ids never reach an agent. | Teaching agents through prose hints only. |
| The alias ids `imageGen` / `videoGen` resolve for one schema version and the migration rewrites documents; core code never spells them (the alias-literal gate). | Old documents and recipes keep working while new code uses canonical ids only; the rename must finish. | Keeping the old ids forever; a hard break. |
| The dock renders only what manifests declare in `ui.dock`; the provider's generators get their buttons from the factory. | A plugin switching off takes its buttons with it; no literal node entry in the dock. | Hardcoded dock buttons. |
| `defaultImageModelId()` / `defaultVideoModelId()` read the registered generator manifests' defaults and answer `""` with no provider. | The provider's declaration is the one authority; menus and chips must render with no provider armed. | A kit-side default; throwing. |

## Rules that must hold

- **I5 / corner case C5:** one Run click = one undo snapshot (the batch insert); the settle, `runId`, provider refs and layout writes never snapshot; undo keeps every restored card's current `lastRun`.
- **Invariant S:** no result card carries a status word; its live state is `runRegistry.activeForNode(id)`; its outcome is `lastRun`, written only by `settleNodeRuns` on the canvas captured at the click; nothing writes the canvas store between `insertBatch` and the settle (`tests/genFeature.test.ts`, the smoke rows `gen:born-status-free`, `gen:one-run-names-every-card`, `gen:one-settle-write`, `gen:cancel-card-3`).
- **Invariant G:** a generator's and a result's box come from their manifests through `createNode`; no creator writes a width.
- A generator is never in a run's `nodeIds`; the batch run names every result card it fills.
- I8: generation works in both modes; `placeholder` is the headless default, `flow` the app default; failures stay loud (`tests/flowEngine.test.ts` pins the wire bodies and the one-error-per-failed-job line).
- I11 / corner case C24: reference bytes travel only for an upload, through `readHandleBytes`; result bytes are written once under `genimg:` / `genvid:` keys; events and commands carry handles, never Blobs.
- I12 / I18: every user gesture on a generator or result card is a schema'd command (`gen.*`, `run.*`, `engine.setMode`, `canvas.setNodeParams`, `canvas.commitPrompt`, `media.fullscreen`, `flow.*`).
- I13: every job narrates with `runId` / `nodeId` / `commandId` in its lines; the kernel guarantees the run lifecycle even when a provider does nothing.
- I15: nothing provider-specific outside `src/plugins/google-flow-nodes/` — `tests/providerIsolation.test.ts` is the gate; its alias-literal twin refuses bare `"imageGen"` / `"videoGen"` literals.
- I20: an unknown generator type (its provider disabled) renders the node shell's placeholder with its data preserved.
- Corner case C8: an inserted card draws its arrows on the first frame only because its box and handles are declared; node `zIndex` stays 0; piles order by array position.
- Corner case C15: test mode defaults to true; the Lite pin on `veo-3-1`; the picker shows the chosen model while the wire carries the cheap one; only the Settings tab may set the dangerous value.
- Corner case C22: the kit runs in Node — the placeholder returns stub Blobs without a `document`; `runProviderBatch` and the queue need no DOM.
- Corner case C26: FlowPilot is external and may be down, slow or CORS-blocked; the placeholder is the fallback one click away.
- Corner case C29: a throwing provider is contained — a `GenApiError` lands on the card's `lastRun` and in the Terminal; the app never white-screens.
- ONE Run click = ONE provider job whatever the quantity; the queue counts jobs.
- The kit owns the poll loop; a provider never sleeps, loops, or touches the canvas, the queue or storage.
- App model ids are stable; the runKey hashes the app id + test mode + engine mode, never the wire string.
- Any change to `client.ts`'s request bodies, `config.ts`'s test-mode override, or `models.json`'s wire ids is ask-first (the money path).
- Never `git init`, never `--reload`, never delete `user_data/` in the FlowPilot folder.

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src/plugins/gen-kit/provider.ts](../../src/plugins/gen-kit/provider.ts) | The `GenerationProvider` contract, the catalog schemas and `parseModelCatalog`, `GenRequest` / `ProviderBatch`, and the kit-owned loop `runProviderJob` / `runProviderBatch`. |
| [src/plugins/gen-kit/registry.ts](../../src/plugins/gen-kit/registry.ts) | `registerGenerationProvider` (+ its transport), `getGenerationProvider`, `listGenerationProviders`, `unregisterGenerationProvider`. |
| [src/plugins/gen-kit/catalog.ts](../../src/plugins/gen-kit/catalog.ts) | The agnostic aspect / render-size tables and defaults; every model question answered from the active provider's catalog; the picker views. |
| [src/plugins/gen-kit/nodeTypes.ts](../../src/plugins/gen-kit/nodeTypes.ts) | The generator node-type factory (`createGeneratorNodeType`, `registerProviderNodeTypes`, `generatorTypeId`), the card (`GENERATOR_BOX`, the bar header, the port presentation and ghosts) and the namespaced video-reference predicate. |
| [src/plugins/gen-kit/genRuns.ts](../../src/plugins/gen-kit/genRuns.ts) | "2 running": `noteGeneratorRun`, the pure `countGeneratorRuns`, `runCountLabel`, the plugin fact `gen.runs` (`armGeneratorRunFacts`). |
| [src/plugins/gen-kit/modelChip.ts](../../src/plugins/gen-kit/modelChip.ts) | The chips function `gen.modelChip` (`MODEL_CHIP_ID`, `modelChips`): the catalog label and the run count. |
| [src/plugins/gen-kit/runtime.ts](../../src/plugins/gen-kit/runtime.ts) | The runtime seam: `testMode()`, `concurrency()`, `spendWord`; the SAFE defaults. |
| [src/plugins/gen-kit/engine.ts](../../src/plugins/gen-kit/engine.ts) | The engine mode, `engineBanner`, `openRun` (`GenRunTarget`, `GenRunEnd`, the settle before the terminal move), `generateImage` / `generateVideo` and the batch twins. |
| [src/plugins/gen-kit/transport.ts](../../src/plugins/gen-kit/transport.ts) | `GenTransport`, `GenRef`, the request / result / batch shapes, `GenApiError` and its codes, `isCancellation`, `cancelledError`, `errorParts`. |
| [src/plugins/gen-kit/jobQueue.ts](../../src/plugins/gen-kit/jobQueue.ts) | The three-lane priority queue, `submitJob`, `queueStats`. |
| [src/plugins/gen-kit/abortable.ts](../../src/plugins/gen-kit/abortable.ts) | `abortableSleep` and `throwIfAborted`. |
| [src/plugins/gen-kit/placeholder.ts](../../src/plugins/gen-kit/placeholder.ts) | The zero-credit painters (`placeholderTransport`): a gradient JPEG, a 2.4 s recorded WebM. |
| [src/plugins/gen-kit/genFeature.ts](../../src/plugins/gen-kit/genFeature.ts) | Run → status-free cards → `runBatchIntoCards` and its one settle; references and frame uploads; `curateBatch`, piles, pick / like, `deleteUnpicked`, the + door; the `onEdgeCreated` listener; `warnIfDuplicate`. |
| [src/plugins/gen-kit/runKey.ts](../../src/plugins/gen-kit/runKey.ts) | `computeRunKey`, `refIdentity`, the injected `genHistory()` seam. |
| [src/plugins/gen-kit/batchOps.ts](../../src/plugins/gen-kit/batchOps.ts) | Pure plans for multi-selected generators (`planQuantity`, `planDuration`, `planModel`), note text collection, prompt appending. |
| [src/plugins/gen-kit/EngineChip.tsx](../../src/plugins/gen-kit/EngineChip.tsx) | The read-only engine chip and `useEngineMode`. |
| [src/canvas/nodes/GeneratorStill.tsx](../../src/canvas/nodes/GeneratorStill.tsx), [GeneratorLive.tsx](../../src/canvas/nodes/GeneratorLive.tsx) | The generator's still body (prompt + the settings bar as one line) and live body (textarea, actions row, the settings bar, menus in `NodePopover`). |
| [src/canvas/nodes/generatorSettings.ts](../../src/canvas/nodes/generatorSettings.ts) | The one reading of a generator's settings both bodies share: `generatorKind`, `generatorSettings`, `referencesLabel`, `settingsLine`. |
| [src/canvas/nodes/ResultLive.tsx](../../src/canvas/nodes/ResultLive.tsx) | The result cards' live body (the prompt as the tooltip). |
| [src/canvas/nodeManifests.ts](../../src/canvas/nodeManifests.ts) | The `asset` / `genImage` / `genVideo` manifests: `RESULT_BOX`, no header, `status { pill: "problems", orphan: "interrupted", plate: true }`, the media layer with the kind mark, the `stack` badge; registers `gen.modelChip` first. |
| [src/canvas/ModelPicker.tsx](../../src/canvas/ModelPicker.tsx) | The model dropdown rendered from the catalog views. |
| [src/canvas/shell/NodeShell.tsx](../../src/canvas/shell/NodeShell.tsx), [Header.tsx](../../src/canvas/shell/Header.tsx), [Ports.tsx](../../src/canvas/shell/Ports.tsx), [Badges.tsx](../../src/canvas/shell/Badges.tsx), [ChoiceMenu.tsx](../../src/canvas/shell/ChoiceMenu.tsx), [NodePopover.tsx](../../src/canvas/shell/NodePopover.tsx), [nodeLive.ts](../../src/canvas/shell/nodeLive.ts) | The node shell: the plate and its Cancel, `cardKind` and the kind mark, the bar header with `title: "none"` / the large icon / the chip tile, the port icons (`.port-ico`), the stack badge, the list-of-choices menu, the one floating menu, the live tracker (`liveOn`, the prompt focus request). |
| [src/kernel/protocol/nodeUi.ts](../../src/kernel/protocol/nodeUi.ts) | The node UI contract the cards declare: `HeaderUi` (`title`, `iconSize`), `Chip.tile`, `PortUi.icon`, `MediaUi.kindMark`, `liveOn`, the chip tone `model`. |
| [src/canvas/status/presentation.ts](../../src/canvas/status/presentation.ts), [StatusPill.tsx](../../src/canvas/status/StatusPill.tsx) | The one status presentation and `CancelRunButton`. |
| [src/canvas/createNode.ts](../../src/canvas/createNode.ts) | The one writer of a card's box and handles; every generator and result creator goes through it. |
| [src/state/canvasIndex.ts](../../src/state/canvasIndex.ts) | The graph index: `facts.stack`, `facts.refs`, the plugin facts (`registerNodeFacts`). |
| [src/kernel/runs/runRegistry.ts](../../src/kernel/runs/runRegistry.ts) | The run registry: `createRun`, `started`, `progress`, `activeForNode`, `subscribeNode`, `attachCancel`, `cancelRun`, `cancelByNode`, `cancelAll`, `safeTransition`. |
| [src/kernel/runs/nodeOutcome.ts](../../src/kernel/runs/nodeOutcome.ts) | The one terminal writer: `settleNodeRuns`, `settleNodeRun`, `patchNodeAnywhere`, `buildLastRun`. |
| [src/kernel/runs/nodeView.ts](../../src/kernel/runs/nodeView.ts) | `nodeRunView` (run, else `lastRun`, else the orphan rule, else idle) and `ORPHAN_ERROR`. |
| [src/kernel/protocol/status.ts](../../src/kernel/protocol/status.ts) | `RUN_STATUSES`, `NODE_STATUSES`, `LastRunSchema`, `RUN_OWNED_KEYS`, `RETIRED_NODE_KEYS`, `LEGAL_TRANSITIONS`. |
| [src/state/nodeOutcomeSink.ts](../../src/state/nodeOutcomeSink.ts) | The app sink: the open canvas in one patch-queue commit, a closed canvas's stored document in the canvas lane. |
| [src/media/pictures.ts](../../src/media/pictures.ts), [src/media/ensurePoster.ts](../../src/media/ensurePoster.ts), [src/media/jobs/peaksJob.ts](../../src/media/jobs/peaksJob.ts) | `storePicture`; `proveVideoPoster`; the `peaks` job a new clip's waveform rides. |
| [src/plugins/google-flow-nodes/manifest.ts](../../src/plugins/google-flow-nodes/manifest.ts) | Plugin id `google-flow-nodes`, namespace `flow`, the four commands, the settings, the Settings section, the docs entry. |
| [src/plugins/google-flow-nodes/index.ts](../../src/plugins/google-flow-nodes/index.ts) | `activate()`: arms the provider and node types, applies and watches the settings, registers the media commands and the Settings section; returns the disposer. |
| [src/plugins/google-flow-nodes/client.ts](../../src/plugins/google-flow-nodes/client.ts) | The FlowPilot wire (submit / poll / downloadAll), the fetch helpers, `readHandleBytes`, `flowTransport`, `armGoogleFlowProvider`. |
| [src/plugins/google-flow-nodes/config.ts](../../src/plugins/google-flow-nodes/config.ts) | The runtime config (base URL, project, test mode, concurrency, poll timings) and the test-mode override `effectiveModel`. |
| [src/plugins/google-flow-nodes/settings.ts](../../src/plugins/google-flow-nodes/settings.ts) | The four `SettingSpec`s (test mode dangerous, `SPEND`), `applyFlowSettings`, `watchFlowSettings`, the older-key carry-over. |
| [src/plugins/google-flow-nodes/models.json](../../src/plugins/google-flow-nodes/models.json) | The catalog: two image models, two video models, with wire ids, tiers, capabilities and picker presentation. |
| [src/plugins/google-flow-nodes/media.ts](../../src/plugins/google-flow-nodes/media.ts) | `flow.uploadMedia`, `flow.downloadOptions`, `flow.downloadMedia`, `flow.pickDownload`; `qualityOf`. |
| [src/plugins/google-flow-nodes/nodes.ts](../../src/plugins/google-flow-nodes/nodes.ts) | `armGoogleFlowNodeTypes`: the factory call with namespace `flow`, the default models and the alias ids. |
| [src/plugins/google-flow-nodes/GoogleFlowSection.tsx](../../src/plugins/google-flow-nodes/GoogleFlowSection.tsx) | The Settings section: the engine switch and the `SPEND` box. |
| [src/plugins/google-flow-nodes/docs/index.md](../../src/plugins/google-flow-nodes/docs/index.md) | The plugin's Docs Hub page (Agent-Skills format), mirrored into `.claude/skills/`. |
| [src/commands/defs/gen.ts](../../src/commands/defs/gen.ts) | The `gen.*` commands: run, newGeneratorFrom, addReferenceUploads, setFrameUpload, assignFrame, assignFrameFromSpec, spawnFrameGenerators, spawnIngredientGenerators, togglePick, toggleLike, expandStack, expandBatch, recollapseBatch, deleteUnpicked, expandRefs, collapseRefs, rerun. |
| [src/commands/defs/engine.ts](../../src/commands/defs/engine.ts) | `engine.setMode` with the confirm-word rule. |
| [src/commands/defs/run.ts](../../src/commands/defs/run.ts) | `run.cancel`, `run.cancelAll`, `run.show`. |
| [src/commands/ui.ts](../../src/commands/ui.ts) | `run()`, `commandTitle()`, `hasCommand()`. |
| [src/kernel/services/history.ts](../../src/kernel/services/history.ts) | The persisted run history and the `findRunKey` index; wired by [src/state/historyWiring.ts](../../src/state/historyWiring.ts). |
| [src/canvas/autoLayout.ts](../../src/canvas/autoLayout.ts) | The pure position math: `columnLayout`, `stackLayout`, `batchColumnX`, `keepPileColumn`. |
| [src/canvas/edgeRules.ts](../../src/canvas/edgeRules.ts) | `refEdge`, `resultEdge`, and the registry-backed connection verdict. |
| [src/canvas/flowHandlers.ts](../../src/canvas/flowHandlers.ts) | `onNodeClick`: the pile click rules. |
| [src/canvas/canvasMenus.ts](../../src/canvas/canvasMenus.ts) | The card menu (pile rows, Show run, Re-run, the provider doors, the spawn rows) and `batchItems` (the multi-generator operations). |
| [src/canvas/spawnGens.ts](../../src/canvas/spawnGens.ts) | Generators spawned from selected images (frame or ingredient). |
| [src/canvas/frameAssign.ts](../../src/canvas/frameAssign.ts) | `assignFrame` / `assignFrameFromSpec`: per-generator clones into the slots. |
| [src/canvas/placeBeside.ts](../../src/canvas/placeBeside.ts) | `placeAssetBeside`: a new card right of its source, in the same band. |
| [src/canvas/dockItems.ts](../../src/canvas/dockItems.ts), [DockBar.tsx](../../src/canvas/DockBar.tsx) | The dock rendered from manifests' `ui.dock`. |
| [src/types.ts](../../src/types.ts) | `GenNodeData`, `GenImageData`, `GenVideoData`, `ProviderMediaRef`, `FlowEdgeData`, `GenKind`, `Batch`, `VideoMode`, `RunOutcomeFields`. |
| [src/storage/migrations.ts](../../src/storage/migrations.ts) | The alias rewrite of generator types and the status-word rewrite of old saves ([chapter 5](05-state-controller-and-storage.md)). |
| [tests/providerIsolation.test.ts](../../tests/providerIsolation.test.ts) | The I15 grep gate and its alias-literal twin. |
| [tests/flowEngine.test.ts](../../tests/flowEngine.test.ts), [tests/flowBatch.test.ts](../../tests/flowBatch.test.ts) | The wire pins (request bodies, `NOT_CONFIGURED` before any fetch, one error line per failed job) and the one-request batch rule, partial rows, references, the doors. |
| [tests/genProvider.test.ts](../../tests/genProvider.test.ts), [tests/generatorFactory.test.ts](../../tests/generatorFactory.test.ts) | The contract and loop; the factory's manifests from capabilities. |
| [tests/genFeature.test.ts](../../tests/genFeature.test.ts), [tests/genFeature.characterization.test.ts](../../tests/genFeature.characterization.test.ts) | Batches, the status-free cards, the one settle, the canvas switch, piles, curation, references, cancel — the second driven through the command bus and frozen as the regression net. |
| [tests/nodeStandard.sizes.gen.test.ts](../../tests/nodeStandard.sizes.gen.test.ts) | The generator card: sizes, handles, the mode ghosts, the bodies, the focus request, the run count. |
| [tests/nodeStatus.presentation.test.ts](../../tests/nodeStatus.presentation.test.ts), [tests/nodeStatus.characterization.test.ts](../../tests/nodeStatus.characterization.test.ts) | The one status presentation; the grep gate that keeps status words out of node data (genFeature's words live only in `outcome:` objects). |
| [tests/runs.test.ts](../../tests/runs.test.ts), [tests/runKey.test.ts](../../tests/runKey.test.ts) | The run lifecycle and cancellation; the runKey recipe, the once-per-click toast, always-proceeds. |
| [tests/spawnGens.test.ts](../../tests/spawnGens.test.ts), [tests/batchOps.test.ts](../../tests/batchOps.test.ts), [tests/videoGen.test.ts](../../tests/videoGen.test.ts), [tests/flowSettings.test.ts](../../tests/flowSettings.test.ts) | Spawns, the batch plans, video generation, the settings and carry-over. |
| [tests/setup.ts](../../tests/setup.ts) | Arms the provider suite-wide by calling the same arm functions `activate()` calls. |
| [docs/handbook/generation-providers.md](../../docs/handbook/generation-providers.md), [docs/handbook/runs-and-processes.md](../../docs/handbook/runs-and-processes.md) | The handbook pages: the provider architecture and the run lifecycle. |

## Things that trip people up

- **"Generating" does not mean Google started.** The run starts when the LOCAL queue gives the job a slot, before the POST. The server-side moments arrive as progress notes on the run ("still queued at Google, 45 s") and as `[flow] job J: queued → generating` lines in the Terminal.
- **Looking for a status in a card's data.** There is none: the live state is `runRegistry.activeForNode(id)`, the outcome is `data.lastRun`. A surface reads both through `useNodeStatus` (or `nodeRunView`), an agent reads `status` / `lastRun` / `mediaReady` from `graph.get`. Writing a status word into a card's data fails the strict grep gate.
- **Writing to a result card while its run works.** Nothing may: the settle owns the card until the run ends. A new per-card fact belongs in the settle's patch (or `patchNodeAnywhere` for a non-terminal fact), never in an `updateNodeData` during the run.
- **Expecting a status pill or BUSY on the generator.** The generator is never a run's node; its header's "2 running" chip is the count, and Run stays clickable so a second batch can start while the first works.
- **Looking for the heart, the tick or a fullscreen button on a result card.** The card is its picture and its kind mark. Right-click it: a ready card's menu starts with Like / Unlike, Pick this take / Unpick (a result) and Fullscreen (`gen.toggleLike`, `gen.togglePick`, `media.fullscreen` — `nodeMenu` in `src/canvas/canvasMenus.ts`); fullscreen is also the Inspector's button, the preview's double-click and Shift+F.
- **Hovering a generator and expecting its controls.** A generator is live only when selected or edited (`liveOn`); click it first. A hovered generator stays a still card on purpose, so the typing cursor never appears under a passing pointer.
- **The picker lies on purpose in test mode.** The card says Nano Banana Pro or Veo 3.1; the wire says Nano Banana 2 or Veo 3.1 Lite. Look at the Terminal's `submit` line for the real `modelName`.
- **`testModeWireId` in `models.json` is declared but not read.** The test-mode override is `effectiveModel` in `config.ts`, which uses the two constants `TEST_VIDEO_MODEL` / `TEST_IMAGE_MODEL`. Changing a catalog entry's `testModeWireId` changes nothing; change `config.ts` (ask first — the money path).
- **`provider.capabilities()` and `effectivePriority` have no production callers.** The catalog reads `provider.models` directly, and nothing passes a `priority` to the engine — every job runs in the `normal` priority lane. The queue's lanes are real; the callers are not there yet.
- **`SPEC_MISSING` is a declared error code nothing throws.**
- **"Queued · 2 ahead" on a generation is approximate.** The `gen` run lane counts every earlier live run, but the job queue runs `concurrency()` jobs at once.
- **`gen.newGeneratorFrom` has no button.** The "+ door" is a command (agents, recipes); on the canvas the right-click spawn rows (`gen.spawnFrameGenerators`, `gen.spawnIngredientGenerators`) are the UI route.
- **Comments still mention "Rearrange".** The feature, its command and the settle-time layout pass do not exist; cards stay where a Run put them. Do not add a layout pass after a generation.
- **The count badge is computed for every pile member.** `facts.stack.isTop` compares a card's `zIndex` with the pile's highest, and every member's zIndex is 0, so every member says "top"; the cascade hides all but the visible top card's badge. Do not fix this with zIndex (React Flow would hide the edges). A stacked generated VIDEO reads its pile through its first reference edge, like a reference pile — so a pile of video takes that feed nothing shows its count only on the result edge's label. The graph index's oracle test pins both rules.
- **Replacing a slot keeps the old image node** except when `frameAssign` made it: `setFrameUpload` and the `onEdgeCreated` rule remove the old EDGE only; the clone-delete cascade lives in `frameAssign.ts` alone.
- **Column math assumes portrait placeholders** (`addRefUploads` reserves 172 × 330 per new file); landscape files settle wider, so a fresh column looks uneven until the next `expandRefs`.
- **`@N` is a label, not wire syntax**, and its numbering follows the nodes array, which piles reorder.
- **A cancel is not a refund.** Cancelling mid-poll stops the app listening; FlowPilot may still finish the job. Cancelling during the download means credits were already spent. The Terminal's three honest lines say which case happened.
- **Closing the app mid-generation** leaves no job to resume; after a reload the empty cards read Interrupted ("The app closed before this finished.") through the orphan rule. Run again.
- **Undo during a run.** Ctrl+Z after a Run removes the whole batch even while it works; the run keeps going and its settle finds the cards "missing" (a debug line). Redo brings them back with their outcome and pictures from the store's outcome ledger. Undo after a pick does not un-pick (pick, like, expand and collapse are undo `none`); a `gen.rerun` that seeded a fresh generator takes two Ctrl+Z (cards, then generator).
- **A settle that throws** is a Terminal warning and the run still ends; the cards then have no `lastRun` and read Interrupted. Nothing is lost silently, but the cards do not show the error.
- **A second provider's generators appear in the dock but not in every menu.** `canvasMenus.ts`, `batchOps.ts`, `genFeature.ts` and the `gen.*` schemas still compare `flow.imageGen` / `flow.videoGen` literally in a few places; generalising those is the next step when a second provider lands.
- **The webview's fetch to `127.0.0.1:8001` is cross-origin**; FlowPilot needs CORS headers for the app's origin, which is what the `NETWORK` checklist says.
- **The placeholder video is always about 2.4 s** whatever the card's duration says, and the placeholder image waits 0.9–2.3 s on purpose so the states are visible.

## Terms for the glossary

- **generator card** — an image or video generator node (`flow.imageGen` / `flow.videoGen`): one fixed 480 × 212 card with the large kind icon in the header (and "2 running" while runs are in flight), the prompt, references through icon-marked ports, the settings bar at the bottom edge (every setting, then the library / copy / delete icons) and Run; no title, no model chip, no status pill; live only when selected or edited.
- **result card** — a `genImage` / `genVideo` node created by a Run click, born with no status; its live state is its run's, its outcome `lastRun`.
- **GeneratorStill / GeneratorLive** — the generator's still body (prompt + the settings bar as one line) and live body (textarea, actions row, the settings bar).
- **settings bar** — `.gen-bar`: the generator's bottom row along the box's edge — batch, model, duration, aspect, mode.
- **model chip** — the muted header chip of an unfinished result card naming its model; a generator's header has none (its model is the settings bar's pill).
- **kind mark** — `.ns-kind`: the image / video / audio glyph in a media card's top-left corner, the one mark a media card wears; zoomed out, the same glyph fills the tile.
- **port icon** — a Phosphor icon drawn outside the card next to an in-port (`Images`, `SkipBack`, `SkipForward`) instead of a caption.
- **plate** — the status panel over a result card's body while it has no picture, with Cancel on a live card.
- **orphan rule** — `ui.status.orphan: "interrupted"`: an empty result card with no run and no outcome reads Interrupted.
- **settle** — writing a run's outcome (media + `runId` + `lastRun`) onto its cards in one write, on the canvas captured at the click.
- **captured canvas** — the canvas id taken at the Run click; the settle writes there whatever is open.
- **gen.runs** — the plugin fact carrying a generator's in-flight run count; `gen.modelChip` shows it as "2 running".
- **gen.modelChip** — the chips function that names the model (from the active provider's catalog) and the run count.
- **ghost port** — a declared port the current mode does not use; it keeps its place so a mode toggle moves no arrow.
- **provider** — the service that turns a prompt into pixels; always a plugin (Google Flow is the reference).
- **gen-kit** — the provider-agnostic generation library under `src/plugins/gen-kit/`.
- **GenerationProvider** — the contract a provider implements: submit, poll, download (+ downloadAll, cancel).
- **transport** — the kit's internal execution seam (`GenTransport`); the placeholder painter and a provider's adapter both have it.
- **engine mode** — `flow` (the registered provider) or `placeholder` (free local gradients).
- **placeholder** — the zero-credit local transport used headless by default and as the fallback when the provider is down.
- **job** — one unit of work in the local priority queue; one Run click is one job.
- **run** — a kernel `RunRecord` with a guaranteed lifecycle and an attached cancel; born queued.
- **run lane** — the queue a run waits in (`gen` for generation); "N ahead" is derived inside it.
- **batch** — the N results of one Run click, sharing a `batchId`; one wire request with `quantity: "x<N>"`.
- **slot** — one position of a batch's outcome: delivered, refused with a reason, or missing.
- **catalog** — a provider's `models.json`, zod-validated at load.
- **app model id** — a model's stable in-app id; it enters the runKey.
- **wire id** — the exact model string the provider's service expects; never leaves the plugin.
- **capabilities** — what a model can do (aspects, durations, frame slots, references, max batch); ports derive from them.
- **test mode** — the dangerous setting that forces the cheapest tier; ON by default; `SPEND` turns it off.
- **runtime seam** — `providerRuntime()`: test mode, concurrency and the spend word, answered by the active provider.
- **reference (ingredient)** — a media card wired into a generator's `ref` input.
- **frame slot** — a video generator's `frameFirst` / `frameLast` input, one image each.
- **GenRef** — a reference on a request: a handle plus the provider's id when known; the provider decides bytes-vs-id.
- **provider ref** — `ProviderMediaRef { id, mediaId, projectId?, tileId? }` on a card: the provider's identity of that media.
- **pile (stack)** — cascaded cards in one slot with a count badge on top; a card reads it as `facts.stack`.
- **pick** — `gen.togglePick`: marks a result as its batch's keeper and piles the rest; a command, not a button on the card.
- **like** — `gen.toggleLike`: keeps a card out of piles; a command, not a button on the card.
- **runKey** — the hash of a Run click's intent that powers the duplicate-request toast.
- **FlowPilot** — the local service the Google Flow plugin talks to; not part of this repository.
- **engine chip** — the read-only shell-bar button that names where pixels come from.
- **I15** — the invariant "nothing provider-specific outside the provider plugin", armed by a grep test.
