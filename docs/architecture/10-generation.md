# 10. Generation: the gen-kit, providers, Google Flow, batches, references and curation

## Purpose

Generation is how a prompt on the canvas becomes pictures and clips. The user types a prompt into a *generator card* (an image generator or a video generator), wires reference images to it, picks a model, a size and a quantity, and clicks **Run**. Result cards appear at once, fill in when the provider delivers, and can then be curated: picked, liked, piled up, deleted, re-run, uploaded back to the provider or downloaded at a higher quality.

We are trying to achieve three things at once. First, **spending must be safe by default**: a Run click must never cost real credits unless a human typed a word saying so. Second, **the app must not know Google**: the canvas is the "thinking and generating brain" of the product, and it will host other providers (Higgsfield, HeyGen) as nodes, so everything Google-specific must live in one folder that a new provider can copy. Third, **nothing may lag or lie**: cards must show the real state of a job (queued, generating, ready, failed, cancelled), a cancel must really stop the app listening, and an identical request must be pointed out rather than silently skipped.

The shape of the solution is a split into two halves. The **gen-kit** (`src/plugins/gen-kit/`) is the provider-agnostic machinery: a `GenerationProvider` contract (submit, poll, download), a poll loop the kit owns, a catalog that answers every model question from the active provider's `models.json`, a factory that builds the two generator node types from that catalog, a priority queue, one kernel *run* per Run click with a working cancel, the fan-in that fills N cards from one batch, the piles and curation logic, and the duplicate-request hint. The **provider plugin** (`src/plugins/google-flow-nodes/`) is everything Google: the FlowPilot wire client, the catalog file, the money-path settings (test mode on by default, `SPEND` to disarm), the four `flow.*` media commands and the Settings section. A grep test (`tests/providerIsolation.test.ts`) is the wall between the halves: no provider word may appear outside the plugin folder. Core offers the provider's commands only by their titles, through `commandTitle()` and `hasCommand()`.

## Words you need

| Term | Meaning |
| --- | --- |
| generator card | A canvas node of type `flow.imageGen` or `flow.videoGen`: a prompt box, reference inputs, a Run button and a settings pill. It is the machine, not a picture. |
| result card | A canvas node of type `genImage` or `genVideo` that a Run click creates. It carries a status, its bytes' key, and the curation flags. |
| provider | The service that turns a prompt into pixels. Google Flow is the reference provider; a provider is always a plugin. |
| gen-kit (the kit) | The provider-agnostic generation library under `src/plugins/gen-kit/`. It is a library folder, not a registered plugin. |
| `GenerationProvider` | The contract a provider plugin implements: `submit`, `poll`, `download`, optionally `downloadAll` and `cancel`. |
| transport | The kit's internal execution seam (`GenTransport`): `generateImage`, `generateVideo`, `generateBatch`. The placeholder painter and the provider's adapter both have this shape. |
| engine | `src/plugins/gen-kit/engine.ts`: the mode switch (`flow` or `placeholder`) plus the code that turns one request into one queued job and one run. |
| engine mode | Where pixels come from: `flow` (the registered provider, real jobs) or `placeholder` (local painted gradients, free). |
| placeholder | The zero-credit local transport that paints gradients and records a short WebM so every layer above it can be exercised without a provider. |
| job | One unit of work in the local queue. One Run click is one job whatever the quantity. |
| run | A `RunRecord` in the kernel run registry: a guaranteed lifecycle (queued, running, done, failed, cancelled, interrupted) with an attached cancel. Every job is a run. |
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
| pick | The ✓ on a result card: the keeper of its batch. Picking dims and piles the rest. |
| like | The ♥ on a result card: a liked card never piles. |
| runKey | A hash of a Run click's intent (app model id, test mode, engine mode, aspect, duration, mode, prompt, reference identities). It powers the duplicate-request toast. |
| FlowPilot | The local service (FastAPI plus Playwright driving a logged-in Chrome) that the Google Flow plugin talks to at `http://127.0.0.1:8001`. It is not part of this repository. |
| I15 | The pack invariant "nothing provider-specific outside the provider plugin", armed by `tests/providerIsolation.test.ts`. |

## How it works

### The two halves

```text
  canvas (generator cards, result cards, menus, dock)
        │  gen.* / run.* / engine.* commands           (the only mutation path)
        ▼
  ┌──────────────────────── gen-kit (provider-agnostic) ────────────────────────┐
  │ genFeature.ts   Run → N cards → runBatchIntoCards → piles / curation        │
  │ engine.ts       mode switch · openRun (one RunRecord + AbortController)     │
  │ jobQueue.ts     high / normal / low lanes · concurrency from the seam       │
  │ provider.ts     GenerationProvider contract · runProviderBatch (THE loop)   │
  │ catalog.ts      every model question ← the ACTIVE provider's models.json   │
  │ nodeTypes.ts    factory: <ns>.imageGen / <ns>.videoGen from capabilities   │
  │ runtime.ts      testMode() · concurrency() · spendWord                      │
  │ runKey.ts       the duplicate-request fingerprint                           │
  │ placeholder.ts  the free local painters (a GenTransport)                    │
  └──────────────────────────────┬──────────────────────────────────────────────┘
                                 │ registry.ts: registerGenerationProvider(p, { transport })
  ┌──────────────────── google-flow-nodes (everything Google) ──────────────────┐
  │ client.ts   submit → poll → downloadAll over FlowPilot's REST (the ONLY     │
  │             file that talks HTTP, with media.ts)                            │
  │ models.json the catalog · config.ts the test-mode override                  │
  │ settings.ts baseUrl / projectId / concurrency / testMode (dangerous, SPEND) │
  │ media.ts    flow.uploadMedia · downloadOptions · downloadMedia · pickDownload│
  │ nodes.ts    registerProviderNodeTypes(provider, { namespace: "flow", … })   │
  └─────────────────────────────────────────────────────────────────────────────┘
                                 │
                        FlowPilot (localhost:8001) ── Google Flow
```

### 1. The provider contract and the kit-owned loop

A provider implements `GenerationProvider` (`src/plugins/gen-kit/provider.ts`): an `id`, a `label`, its validated `models`, and three wire verbs — `submit(req, signal)` returns a job id, `poll(jobId, signal)` reports `queued`, `running`, `done` or `failed`, `download(jobId, signal)` returns the first item's bytes. Optional members: `downloadAll` (every item of a finished batch as a `ProviderBatch { expected, items[], errors[], refs? }`), `cancel` (a courtesy), and the two timings `pollIntervalMs` (default 2500) and `pollTimeoutMs` (default ten minutes).

The provider never loops. `runProviderRequest` in the kit drives submit → poll → download: it checks the abort signal before every step, races each poll against the remaining deadline (so a service that accepts the connection and never answers still ends in `TIMEOUT` instead of parking a card on "Generating…" forever), forwards each `queued` / `running` poll as a progress heartbeat, sleeps with `abortableSleep` (a timer the signal can interrupt), and on abort or timeout fires the courtesy `cancel()` once — unless the job already completed server-side, because cancelling a finished, billed job could make a provider delete the asset. This is why every provider's cancellation behaves identically: the behaviour is in the loop, not in the provider.

`runProviderBatch` is the batch twin: one submit, the same loop, then `downloadAll` (or the single `download` wrapped as a one-item batch for a provider without it).

### 2. The catalog: models.json answers every model question

Each provider ships a `models.json`. `parseModelCatalog` validates it with the zod schemas in `provider.ts` at plugin load; a bad entry is a `BAD_MANIFEST` error that names the field, never a crash. An entry is `{ id, wireId, kind, label, tier, testModeWireId?, capabilities, ui? }`, with `capabilities = { aspects, durations?, frames { first, last }, refs { image, video, max }, maxBatch }`. Ids must be unique.

Core never spells a model id. `src/plugins/gen-kit/catalog.ts` answers from the first registered provider: `modelsOf(kind)`, `modelEntry(kind, id)` (an unknown id answers the kind's default entry, and the last resort is the *cheapest* tier — never whatever sits first in the file), `durationsOf` / `clampDuration` for the duration menu, `videoRefsAllowed(model, mode)` (true exactly when the selected model's `refs.video` is true and the generator is in ingredients mode), `videoRefCapableModelId()` (the first video model that accepts video references), and the picker views (`imageModelViews`, `videoModelViews`, `modelById`, `videoModelById`). The `ui` block (`iconLetter`, `credits`, `badge`, `tags`, `description`) is presentation for the picker, never wire data. The kit's own tables — `ASPECTS`, the card and render sizes per aspect, `DEFAULT_ASPECT` (9:16), `DEFAULT_BATCH` (1), `DEFAULT_VIDEO_MODE` (frames), `DEFAULT_DURATION` (8) — are provider-agnostic and live beside them.

### 3. The node-type factory: generator cards from capabilities

A provider gets its two generator types by calling `registerProviderNodeTypes(provider, { namespace, image, video, aliases? })` from its `activate()` (`src/plugins/gen-kit/nodeTypes.ts`). The factory derives each manifest from the catalog: the image generator gets a `ref` input (data type `image`, many) when any image model accepts references; the video generator gets a `ref` input (data type `media`, many, guarded by the namespaced predicate `<ns>.videoRefsAllowed`) plus `frameFirst` / `frameLast` slots (capacity 1) when any video model has frame slots. Both get a `note` input and a system-owned `out` port (only `resultEdge` writes from a generator; a generator is never a user-drawn source). The manifest's `defaults` carry the declared default models — validated against the catalog at registration, terminally, because a missing default would let every unknown-model card fall through to an arbitrary, possibly premium, entry. A `models` block (app id, label, tier, capabilities — never wire ids) rides the manifest so `nodes.describe` tells an agent what `data.model` may legally be.

The manifests name the shared UI shells `ImageGenNode` / `VideoGenNode` (`src/canvas/nodes/`), so a provider ships zero React to get working generators. They also declare `ui.dock` — "Image Gen" (order 10) and "Video Gen" (order 20) in the `generate` group, `command: canvas.addGenerator { kind }`, draggable — which is where the bottom dock's buttons come from (`src/canvas/dockItems.ts` renders only what manifests declare; the user's layout is the `kernel.dockItems` setting). Switching the provider plugin off removes its buttons and its types; existing generator cards render as the data-preserving `UnknownNode` (I20).

`generatorTypeId(kind)` records the registered ids so the kit and `canvasBuilder` name generators without spelling a namespace. The registry also answers the alias ids `imageGen` / `videoGen` (old documents and saved recipes name them): the load-time migration rewrites them to the canonical ids, and the zod enums of `gen.*` / `canvas.*` accept both spellings so an old recipe replays.

### 4. The runtime seam: the three money questions

`src/plugins/gen-kit/runtime.ts` holds one `ProviderRuntime`: `testMode()`, `concurrency()`, `spendWord`. The provider plugin configures it from its live settings (`armGoogleFlowProvider` in `client.ts`); with no provider the answers are the SAFE ones — test mode on, concurrency 2, nothing can spend. The queue reads `concurrency()` on every pump, `engine.setMode` reads `testMode()` and `spendWord`, and `computeRunKey` reads `testMode()`.

### 5. The engine: modes, the queue, runs

`engine.ts` keeps the mode in a module variable persisted under `localStorage["bcv:engine-mode"]`. The default in a window is `flow` — the provider is live out of the box, so a missing FlowPilot produces a loud red `NETWORK` card with a checklist, never a convincing fake. Headless (tests, Node) the default is `placeholder`. `setEngineMode` writes the banner to the Terminal and emits `engine.modeChanged`; `transport()` resolves the placeholder painter or the first registered provider's transport, and throws `NOT_CONFIGURED` when flow mode has no provider.

Every request becomes a job in `jobQueue.ts`: three FIFO lanes (`high`, `normal`, `low`), at most `concurrency()` running, every lifecycle step (`queued`, `generating`, `ready`, `failed`, `cancelled`) reported through `onPhase` and narrated in the Terminal with timings. A failed job writes exactly one error line with the full detail; a cancel narrates at info. The queue only *observes* an abort signal: aborted while waiting, the job leaves its lane and `run` is never called; aborted while running, the slot frees at once and a late settle is dropped by a `settled` guard. A producer that throws synchronously settles like any rejection, so a thrown `transport()` cannot leak a slot.

Every job is also a kernel run. `openRun` in the engine calls `createRun` (`src/kernel/runs/runRegistry.ts`) with the kind `gen.image` or `gen.video`, the label, the correlation ids and the `runKey`; owns one `AbortController` and attaches its `abort` as the run's cancel; fires the `onRun` callback with the fresh `runId` (the one moment the id can reach the cards, which insert before any run exists); moves the run to `running` on the `generating` phase; and settles it `done`, `cancelled` (when `isCancellation(err)`) or `failed` through `safeTransition`, so a bookkeeping slip can never break a generation. The registry emits `run.created` / `run.statusChanged` / `run.progress` (throttled, flushed before the end) / `run.finished`; "stalled" is derived at read time from the last heartbeat (120 s), never stored.

### 6. One Run click = one job

A generator's `batch` is 1–4. `generateImageBatch` / `generateVideoBatch` open ONE run and ONE queue slot for the whole batch and call the transport's `generateBatch` with `count`; the outcome has exactly `count` slots in order. A transport without `generateBatch` (the placeholder) gets its N single calls *inside* the one job, so the queue, the run and the cancel behave the same either way. On the wire the Google plugin sends `quantity: "x<N>"` in one request and gets one row back — never N requests.

`genFeature.runBatchIntoCards` is the one fan-in for images and videos: every card moves to `generating` together; at settle each card takes its slot — `ready` with its bytes and provider ref, or `failed` with the provider's own reason for that slot ("fewer items than requested" for a missing one); a cancel calms every card. The `refs` of the outcome stamp `provider` onto the reference cards the provider uploaded on the way, so the next run attaches them by id.

### 7. References on the wire

A generator's ingredient references are the cards wired into its `ref` input; frame slots are the two `slot`-tagged ref edges. `refInputsOf` / `slotInputOf` turn them into `GenRef`s: the media *handle* (never the bytes), the card's `nodeId`, and `providerMediaId` when the card already carries a provider ref. Images ride `refs`; a frames-mode video sends `frames { first, last }`; ingredients mode sends the pile. The provider decides how each travels: the Google client sends `{ mediaName, role }` when it already holds the media and `{ filename, fileData, role }` (the bytes as a data URL, read through `readHandleBytes` — the blob store directly, or the media URL) otherwise; roles are `start` / `end` for frames and `add` for ingredients. Reading whole media is legitimate here because the bytes must travel; the rule "nothing fetches whole media for *display*" (I11) is untouched. The Terminal narration shows `{ filename, role, bytes }` per reference, never the data.

### 8. The Google Flow provider

**The wire** (`client.ts`, the contract lives in `C:\Users\Nimra\Desktop\Api\docs\INTEGRATION_GUIDE.md`; the rules for that folder: never `git init` there, never `--reload`, never delete its `user_data/`):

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

**The settings** (`settings.ts`, declared in the manifest so the Settings tab renders the form under the plugin's card): `baseUrl` (default `http://127.0.0.1:8001`), `projectId` (blank = the project FlowPilot has open), `concurrency` (default 2, clamped 1–6), and `testMode` — default ON, `dangerous: { when: false, confirmWord: "SPEND", warning: … }`. `applyFlowSettings` pushes the stored values into the runtime config at activation and on every change (`watchFlowSettings`). At activation the plugin also copies values still stored under the older `kernel.flow*` keys into its own namespace, only where its own key has never been written, and never copies a stored `flowTestMode = false`: spending never re-arms without the word. The plugin's Settings section (`GoogleFlowSection`, "Generation engine") holds the engine switch and shows the `SPEND` box when switching to Google Flow would spend; the four values are not repeated there.

**The four commands** (`media.ts`, registered from `activate()`; the host unregisters them on deactivate):

| Command | What it does |
| --- | --- |
| `flow.uploadMedia { nodeId }` | A READY IMAGE card (an image asset or a `genImage`) goes into the open Flow project: `POST /api/upload-media` with the bytes as a data URL, then `GET /api/upload-status` every poll interval (six-minute deadline) until `complete`; the returned `mediaName` is stamped on the card as its provider ref (a background patch, never a snapshot). A run of kind `flow.upload` shows it in Processes. Agent-visible. |
| `flow.downloadOptions { nodeId }` | For a card carrying a Google Flow ref: `GET /api/download-options` → the qualities Flow's Download menu offers (`text`, `priced`, and the mapped `quality`: original, 2k, 4k, 1080p via `qualityOf`). Agent-visible. |
| `flow.downloadMedia { nodeId, quality, allowPaid? }` | `POST /api/download-media` then `GET /api/download-file`; the bytes land under `flowdl:<nodeId>:<quality>:<stamp>`, are probed for size / poster / colour, and `placeAssetBeside` (`src/canvas/placeBeside.ts`) puts them as a NEW asset card right of the source, carrying the same provider ref — one undo step. `allowPaid` with test mode on is `REJECTED`. Agent-visible. |
| `flow.pickDownload { nodeId, x, y }` | UI only: asks `flow.downloadOptions`, opens a context menu; a priced option reads "needs test mode OFF" while test mode is on and asks "Spend credits?" (`ctx.ui.confirm`) otherwise, then dispatches `flow.downloadMedia`. |

**The provider ref on cards.** `ProviderMediaRef { id, mediaId, projectId?, tileId? }` (`src/types.ts`) sits on result and asset cards. It is provider-neutral by name so core can store where a card came from and offer the provider's own doors without learning provider vocabulary. The canvas context menu offers "Upload to Google Flow" (a ready image without a `provider.mediaId`) and "Download from Google Flow…" (a card with one) by `commandTitle("flow.uploadMedia")` / `commandTitle("flow.pickDownload")`, and only while `hasCommand` says the plugin is enabled.

### 9. The I15 wall

`tests/providerIsolation.test.ts` reads every file under `src/` and fails when a file outside `src/plugins/google-flow-nodes/` matches the case-insensitive token list (FlowPilot, WIRE_MODEL, flowClient, flowConfig, the model ids and their marketing labels, "Google Flow"). A whitelist names the honest exceptions with a reason each (the Documents tab's persisted script vocabulary and `canvasBuilder.docVideoModel`), and a second test fails when a whitelisted file goes clean, so the list cannot rot. Its twin gate refuses bare `"imageGen"` / `"videoGen"` string literals outside the alias and migration machinery: creation sites and type checks go through `generatorTypeId()` and the registry, never a spelled id.

### 10. Result cards, piles and curation on the canvas

A Run click inserts `batch` result cards at once (`insertBatch`: one `mutate`, one undo snapshot, `workPending(+N)`), each with `status: "queued"`, `genId`, `batchId`, a creation-order `seq`, the recorded settings (prompt, model, aspect; for video also `durationSec` and `mode`), `picked: false`, and a `resultEdge` from the generator. The cards go in a column right of the generator (`batchPositions` → `batchColumnX` + `columnLayout` in `src/canvas/autoLayout.ts`); each batch gets its own column by index. Status patches are `updateNodeData` calls — never snapshots — and each announces `node.statusChanged` with the canvas id captured at run start (a tab switch mid-run must not stamp another canvas).

`genStatusPresentation` (`src/canvas/nodes/genStatus.ts`) is the one place a status becomes a picture: queued (clock), generating (spinner, "Generating…"), failed (alert, red, the error text), cancelled (ban, "stopped by you — no result"), ready (the media). Queued and generating cards show a ✕ that dispatches `run.cancel { nodeId }`. A ready card shows the ♥ (`gen.toggleLike`), the ✓ (`gen.togglePick`), a fullscreen button (`media.fullscreen`) and the count badge when it tops a pile. A ready video card plays its clip inline, muted, while hovered — the only moment it resolves the clip's URL, through the shared video-slot registry.

**Curation** (`curateBatch`): the KEEP set of a batch is picked, liked, consumed (the card feeds another generator as a reference or frame) or still `generating`; everything else piles into ONE slot at the column's end when there are at least two of them (`keepPileColumn` + `stackLayout`, cascade offset 14 px), so a keeper and a pile can never overlap. Once anything is picked, the unpicked, unliked, unconsumed cards are `dimmed` and their result edges turn `dim` while picked ones turn `accent`; a pile hides every edge but the top card's, which carries `countLabel`. The cascade is array order (`raiseInArray` moves pile members to the end — React Flow paints later nodes on top) and `zIndex` stays 0, because a node zIndex leaks onto its edges and hides them. `expandBatch` spreads a batch back into a column; `recollapseBatch` piles it again; `deleteUnpicked` removes every unpicked result of a batch in one undo step (liked cards included — like protects from piling, not from this delete).

**Reference piles** (`collapseRefs` / `expandRefs`): a generator's ingredient references hug its left edge in a column; frame-slot images and liked references never pile; the rest pile when there are at least two; the generator remembers `refsCollapsed`, and its "N refs ▾ / ▸" chip toggles the two commands. A reference that is *another generator's result* is anchored — its producer owns its position, and a consumer never moves or piles it. A hand-drawn ingredient edge joins the column or the pile (`onEdgeCreated`); a hand-drawn slot edge evicts the slot's previous occupant inside the same snapshot (`capacityConflicts`).

**Click rules** (`FlowCanvas`): a click on a stacked card expands its pile (`gen.expandStack` — a reference pile or a result batch); a click on a dimmed, expanded result re-piles the batch (`gen.recollapseBatch`); any other click reveals the card in the Inspector. The right-click menu adds "Expand pile", "Delete unselected", "Re-run with same settings" (`gen.rerun`), the two provider doors, and — with images selected — the spawn rows.

### 11. Spawning generators, frame slots, the + door

- **Spawn from images** (`src/canvas/spawnGens.ts`): "→ Video gen · START / END frame" makes one video generator per selected image with that image in the slot (`gen.spawnFrameGenerators`); "→ Video gen · ingredient" / "→ Image gen · ingredient" make one generator fed by all of them or one per image (`gen.spawnIngredientGenerators`); a video generator spawned with ingredients is born in ingredients mode. One snapshot per spawn.
- **Frame assignment** (`src/canvas/frameAssign.ts`): with video generators SELECTED, an image on the canvas (`gen.assignFrame`) or one that may not be on the canvas yet — a Library item, a file (`gen.assignFrameFromSpec`) — becomes each generator's first or last frame (or an ingredient). Every generator gets its own duplicate of the image (`frameClone: true`) so one popular frame never fans a dozen edges across the canvas; re-assigning a slot removes the previous edge and, when its source was such a clone, the clone too.
- **The + door** (`gen.newGeneratorFrom { sourceId, kind }` → `newGenFromImage` / `newVideoFromMedia`): a fresh generator placed right of a media card, centred and with its prompt focused; an image lands in the video generator's first-frame slot, a video becomes an ingredient on a video-reference-capable model in ingredients mode. It is a command door (agents, recipes); the canvas menu's spawn rows are the UI route.
- **Uploads**: the blue `ref` input's click opens the native picker (`gen.addReferenceUploads`; non-image files are skipped unless the model and mode allow video); a frame slot's click uploads one image into it (`gen.setFrameUpload`).
- **Multi-select batch operations** (`batchOps.ts`, applied by `FlowCanvas`): with several generators selected, one menu sets the quantity, the model (per kind) or the duration on all of them; `planDuration` skips a video generator whose model cannot take that length.

### 12. The duplicate-request hint

`computeRunKey` (`runKey.ts`) hashes a versioned canonical JSON of the click's intent: kind, the APP model id, `testMode`, `engineMode`, aspect, duration, mode, the prompt and the sorted reference identities (`refIdentity`: `contentHash`, else `blobKey`, else `posterKey`, else `path`, else the node id; frame-slot references ride prefixed `first:` / `last:`). The key is stored on the run; the history service indexes finished `done` gen runs by `${projectId}:${runKey}`. `warnIfDuplicate` fires once per Run click, fire-and-forget through the injected `genHistory()` seam (wired in `src/state/historyWiring.ts`; a no-op in tests), and on a hit toasts "You generated this exact request before — it's on the canvas." with a **Show it** button that switches canvas, opens the Canvas tab and focuses the prior card. Generation always proceeds: the provider is non-deterministic and no seed rides the wire, so skipping would be a lie.

### 13. The engine banner and chip

`engineBanner()` is one honest sentence about where pixels come from ("engine: Google Flow (FlowPilot) — Run clicks submit real generation jobs", or the placeholder wording, or "flow mode with NO provider registered"). `setEngineMode` writes it to the Terminal, and `EngineChip` shows it: one read-only button on the shell bar at the bottom of every tab (`src/shell/ShellBar.tsx`) and on the Processes tab, re-rendered from `engine.modeChanged`, labelled with the provider's short name or "Placeholder", opening Settings on click. The switch itself is `engine.setMode { mode, confirm? }`: switching to `flow` while test mode is OFF is accepted only from the Settings tab (`source: "ui"`) with the provider's confirm word — for an agent that can read `settings.describe`, a word is a lookup, so the money path needs a human, not a password.

### Life of a Run click (×3 images, Google Flow, test mode on)

1. The user clicks **Run** on an image generator; `ImageGenNode` dispatches `gen.run { genId }`. The bus validates, snapshots once (undo `internal`) and calls `generateImages`.
2. `generateImages` reads the card's prompt, model (`nano-banana-pro`), aspect and batch (3); computes the three positions; makes a `batchId`; computes the `runKey` and fires `warnIfDuplicate` (fire-and-forget); logs `run: 3× image — nano-banana-pro · 9:16 — "…"`; inserts three `genImage` cards with `status: "queued"` and their result edges in one `mutate`; announces `node.statusChanged` for each.
3. `runBatchIntoCards` calls `generateImageBatch({ count: 3, refs, runKey, batchId, … })`. The engine's `openRun` creates the `gen.image` run, attaches the abort, and the `onRun` hook stamps `runId` onto the three cards (a background patch).
4. `submitJob` queues the job in the `normal` lane and reports `queued`; when a slot is free it reports `generating` — the three cards flip to "Generating…" and the run moves to `running`.
5. `flowTransport.generateBatch` → `runFlowBatch` → `runProviderBatch`. `submit` builds `settings { mode: "image", modelName: "Nano Banana 2" (the test-mode override), aspectRatio: "9:16", quantity: "x3" }`, reads each reference's bytes (or sends its `mediaName`), and posts to `/api/generate-and-return` with `clientRequestId = batchId`. The Terminal shows the payload with byte counts, then "image x3 job accepted → J, waiting for Google Flow"; the run's progress note reads "job accepted — waiting for Google Flow".
6. The kit polls every 2.5 s; each poll is a progress heartbeat ("preparing — still queued at Google, 45 s"), so the Processes row never looks stalled. On `complete` the client remembers the row and returns `done`; the kit notes "downloading media…".
7. `downloadAll` fetches the three clips in order and builds each item's provider ref. `generateBatch` inspects each image for its real size and colour and returns three `ok` slots (a refused tile would be a `JOB_FAILED: <Google's text>` slot instead).
8. Back in `runBatchIntoCards`, each card stores its bytes under `genimg:<nodeId>` (`getStorage().setPoster`, the poster URL primed), then patches `status: "ready"` with `blobKey`, size, colour and `provider`. The reference cards the provider uploaded get their `provider` stamped. `workPending(-1)` per card.
9. The queue reports `ready`; the engine moves the run to `done`; `run.finished` reaches the history service, which persists the record and indexes the runKey. The Processes tab and the action log show one run for the click.

A video Run differs in three places: frames mode sends `frames { first, last }` (ingredients mode sends the pile), the settings carry `subMode` and `seconds`, and the store step proves the poster before saving it (`proveVideoPoster` decodes the provider's thumbnail, else the clip's first frame locally) so a generated video never shows a broken picture.

### Life of a pick

The ✓ dispatches `gen.togglePick { nodeId }` (undo `none` — a cheap, reversible toggle). `togglePick` flips `picked` and calls `curateBatch(genId, batchId)`: the picked card (plus liked, consumed and still-generating siblings) keeps a full slot; the rest pile into the last slot, dimmed, their edges hidden except the top one with "× N". Clicking the pile spreads it again; clicking a dimmed card re-piles.

### Life of a cancel

The ✕ on a queued or generating card dispatches `run.cancel { nodeId }`. The registry finds the newest active cancellable run on that node — or, for a card of a ×N batch (one run whose `nodeId` is the first card), the `runId` stamped on the card — and calls the engine's `abort`. Waiting job: it leaves its lane, `run` is never called. Running job: the slot frees now; the kit loop throws `CANCELLED` at its next check, fires the courtesy `cancel()` unless the job already completed, and the client prints its honest line. `runBatchIntoCards` sees `isCancellation(err)` and patches every card `cancelled` — calm grey, no error text, no snapshot; the run ends `cancelled`; the toast says "Generation cancelled". A card whose job settled a moment earlier answers `cancelled: 0` — a harmless race, not an error.

### Life of a quality download

Right-click a card that came from Flow → "Download from Google Flow…" (`flow.pickDownload`). The menu lists Flow's own options (1K / 2K / 4K for images; 720p / 1080p free and 4K for 50 credits for videos). A free option dispatches `flow.downloadMedia { quality }`; a priced one is blocked while test mode is on and asks "Spend credits?" otherwise. The download runs as a `flow.download` run, the file is probed, and `placeAssetBeside` puts it as a new asset card right of the source in the same band, past anything already there, carrying the same provider ref — one undo step.

### Writing a new provider (Higgsfield, HeyGen)

Copy `src/plugins/google-flow-nodes/` to `src/plugins/<name>-nodes/`. In the manifest set `id`, `namespace` and the settings (keep a `testMode` with a `dangerous` confirm word when requests cost money). Transcribe the catalog into `models.json` (app ids, wire ids, capabilities); a bad entry fails loudly with its field name. Rewrite `client.ts`: `submit` posts the request and returns a job id; `poll` maps the service's states onto `queued` / `running` / `done` / `failed` (remember the result on `done` so `download` reads no extra wire); `download` and, when the service answers a quantity with one job, `downloadAll` (send `req.count`, map per-item failures into `errors`); throw `GenApiError` with the standard codes (`NOT_CONFIGURED`, `HTTP`, `JOB_FAILED`, `BAD_RESPONSE`, `NETWORK`, `TIMEOUT`) and cards and the Terminal render them for free. Register from `activate()` through arm functions that return disposers — `arm<Name>Provider()` (registry + transport + `configureProviderRuntime`) and `arm<Name>NodeTypes()` (`registerProviderNodeTypes(provider, { namespace, image, video })`, no aliases) — and return the combined disposer so disabling the plugin really disables it. Write `docs/index.md` in the Agent-Skills format, add the plugin to the core list or ship it as an installed plugin, run `npm run check`. The picker, `nodes.describe`, the dock buttons, the engine chip, the queue, runs and cancellation, batches, piles, curation, undo, the duplicate hint and the I15 wall all come for free.

## Decisions

### The split

| Decision | Why | What we rejected |
| --- | --- | --- |
| Generation is two halves: a provider-agnostic kit and a provider plugin shaped exactly like a third-party plugin. | The canvas must host other providers as nodes; a new provider must be a folder copy, not a core edit. | Google wired through core with a "provider" switch. |
| The kit keeps `GenTransport` as its internal execution seam and ADAPTS `GenerationProvider` into it (`runProviderBatch` + the plugin's post-processing). | The engine, queue and `genFeature` stay written against one stable shape while providers get the exact submit/poll/download contract. | Rewriting engine/queue/genFeature onto the provider shape (risk without benefit). |
| The kit is a LIBRARY folder under `src/plugins/`, not a registered plugin; `gen.*` commands live on the core bus. | Zero churn in the command catalog for no user-visible gain; the kit's plugin-ification is deferred work. | Moving `gen.*` into a plugin (catalog split, recipe re-plumbing). |
| The engine's `flow` mode resolves the FIRST registered provider's transport; the catalog answers from the first registered provider. | A single-provider world, and no provider string may live in the kit (I15). | A kit-side `"google-flow"` literal; a provider-selection UI (a later pack). |
| A provider registers from `activate()` through arm functions returning disposers, never at module evaluation. | Disabling a plugin must disable it: with module-evaluation registration the Settings section would vanish while Run still hits the wire. | Module-evaluation registration with a disable check inside the client. |
| A second registration with the same provider id is a terminal `BAD_MANIFEST`; re-registering the identical object is a no-op. | Two plugins claiming one id is a configuration bug the user must see; HMR re-evaluates modules. | Silent last-writer-wins. |
| The generator UI shells (`ImageGenNode`, `VideoGenNode`, `ModelPicker`) are shared core components named by the manifests and fed by the catalog. | A provider ships zero React to get working generators; the picker renders any catalog. | Per-provider card components. |
| Core offers a provider's commands by `commandTitle()` / `hasCommand()` only (the two context-menu doors). | The labels are the plugin's own titles, so core spells no provider name and a disabled plugin removes the rows automatically. | A menu-contribution registry (more machinery than two items warrant — the natural step when a second provider lands). |
| `ProviderMediaRef { id, mediaId, projectId?, tileId? }` is a provider-NEUTRAL field on result and asset cards (stamp-only schema bump). | Core must store where a card came from so the provider's own commands can act, without learning provider vocabulary; a card copied to another canvas keeps it. | A `flowMediaName` field (an I15 leak); a side table in the plugin's database. |
| The I15 test is a grep over every core file with a reasoned whitelist that self-checks for staleness; its tokens are case-insensitive and include the marketing labels. | A comment saying "FlowPilot" leaks the same as code; a whitelist row without a reason is a review finding; a clean file must drop its row. | A lint on imports only. |
| The Documents tab's `veo-3.1` / `omni` vocabulary and `canvasBuilder.docVideoModel` are whitelisted I15 exceptions. | They are values in persisted user documents (a script format), not provider wiring. | Renaming the document format (rewrites user data for a lint). |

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
| Reference bytes never reach the Terminal: the submit narration shows `{ filename, role, bytes }`. | A data URL of a 4 MB image in a log line is unreadable and the Terminal persists. | Logging the full payload. |
| With no provider configured, the runtime seam answers the SAFE values (test mode on, nothing can spend). | Core must never assume spending is allowed. | Throwing with no provider (the chip and menus render it). |
| The default engine mode in a window is `flow`; headless it is `placeholder`. | The placeholder silently answering real Run clicks is the "why did I get the fake video?" trap; a missing FlowPilot must fail loudly. | Placeholder everywhere by default. |
| `NOT_CONFIGURED` is thrown before any network call when the base URL is blank; `NETWORK` carries a checklist (is FlowPilot running, CORS). | A card and the Terminal must say what to do, not just that it failed. | A generic error. |

### Batches and references

| Decision | Why | What we rejected |
| --- | --- | --- |
| ONE Run click = ONE provider job whatever the quantity (`quantity: "x<N>"`); the queue's concurrency counts jobs. | Flow's ×N is one generation returning one row; N requests would spend N queue slots, run N separate generations and could not honour `clientRequestId` idempotency. | N jobs with merged results; a kit-level batch coalescer. |
| A slot the provider could not deliver fails ITS card with the provider's reason (or "fewer items than requested"); delivered slots stay ready. | A partial row is normal (a refused tile); failing the whole batch would throw away paid results. | All-or-nothing batches; silently deleting the missing cards. |
| A transport without `generateBatch` (the placeholder) gets its N single calls INSIDE the one job. | The queue, the run and the cancel behave the same either way; the cards never see the difference. | A separate placeholder code path in `genFeature`. |
| The Run click's batch id travels as `clientRequestId`; `waitForSlot: true` is always sent. | A retried request returns the same job instead of spending twice; FlowPilot queues behind Flow's six-in-flight limit instead of refusing. | Retrying blindly; failing on a full queue. |
| References ride the request as `GenRef { handle, providerMediaId?, nodeId }`; the PROVIDER decides bytes-vs-id and reads bytes through `readHandleBytes`. | The kit stays provider-agnostic yet a provider that already holds the media must not re-upload; whole-media reads are legitimate for an upload. | Uploading every reference on every run; a kernel bytes API. |
| After a job, the provider's ids of the references it uploaded are stamped on the reference cards. | The next run attaches them by id; nothing uploads twice. | Forgetting the ids (re-upload every time). |
| A quality download lands as a NEW asset card right of the source (`placeAssetBeside`), with the same provider ref and blobKey `flowdl:<nodeId>:<quality>:<stamp>`. | The original stays untouched (stored bytes never change, I16); the Library's screenshot placement is the proven model. | Replacing the card's bytes; a child pile. |
| The COMPLETE poll remembers the whole result; `downloadAll` adds zero wire reads. | Download must not re-ask a service that may have moved on. | Re-polling at download time. |
| Image settings never carry `seconds` / `subMode`. | FlowPilot's validator refuses them for `mode: "image"`. | One settings shape for both kinds. |

### Runs and cancellation

| Decision | Why | What we rejected |
| --- | --- | --- |
| The ENGINE owns the `AbortController` and the `RunRecord`; the queue only observes the signal. | The record needs its cancel attached where it is created. | Queue-owned controllers. |
| The kit owns the poll loop: cadence, the TIMEOUT deadline racing a hanging poll, the courtesy cancel on abort OR timeout (never after completion), progress heartbeats. | Every provider's cancellation is identical by construction; a dead service cannot park a card forever; cancelling a finished, billed job could delete the asset. | A provider-written loop; a bare `setTimeout` sleep (cannot be cancelled). |
| `CANCELLED` is a code, `cancelled` is a phase and a status, and `isCancellation()` is checked BEFORE wrapping a throw into `NETWORK`. | A fetch abort looks like a network failure; a cancel must never paint red. | Treating cancel as a failure. |
| A cancel narrates at info, writes no error text on the card, takes no snapshot. | A cancel is not a user edit of the graph; the "one error line per FAILED job" contract is pinned. | A red state; a snapshot per cancel. |
| A `cancelled` card piles like a failed one (only `generating` counts as in-flight for the keep set). | Calm, non-error look; piling is the useful default. | Keeping cancelled cards in the full column. |
| `run.cancel { runId or nodeId }` (exactly one); by node it takes the newest active run, else the `runId` stamped on the card (a ×N batch shares one run whose `nodeId` is the first card); a finished card answers `cancelled: 0`. | Cards of one batch must all reach the one job; clicking ✕ as a job settles is a harmless race, not an error. | `NOT_FOUND` for a finished card. |
| Every poll is a progress heartbeat; "stalled" is derived at read time from the last heartbeat, never stored, no kernel timer. | A long Google queue must never look stalled; a run that really stopped talking must. | A stored "stalled" status. |
| A finished run drops its `cancel`. | "Recently finished" rows must never offer a Cancel that can only fail; 100 controllers must not stay reachable. | Keeping the closure. |
| Owners use `safeTransition`; an illegal move is logged, never thrown into the generation. | A bookkeeping slip must never break the real work. | Letting `transition` throw into the engine. |
| The queue guards a synchronously throwing producer. | A thrown `transport()` (no provider) must not leak a concurrency slot forever. | Trusting producers to be async. |
| A job Google already accepted cannot be recalled; the Terminal says so in three distinct lines (during submit, mid-poll, during download). | Honesty about credits: the app can stop listening, it cannot un-spend. | Claiming "cancelled" as if nothing happened. |
| Cards that are queued or generating when the app closes load as `failed` with the text "Interrupted — the app closed while this was generating."; `runStatusFromCard` reads it back as `interrupted`. | There is no job to resume; the card must say why it is empty. | A separate card status word. |
| The three `run.*` commands are agent-visible, undo `none`. | An agent must be able to stop what it started and find what ran. | UI-only cancel. |

### Cards, piles and curation

| Decision | Why | What we rejected |
| --- | --- | --- |
| Result cards are inserted finished-shaped with `status: "queued"` and then patched; the insert is the ONE undo step of a Run. | The screen responds at once, each card fails independently, and Ctrl+Z never has to "un-generate" a status tick. | Inserting cards on delivery. |
| Status, `runId` and provider-ref patches are `updateNodeData` calls — never snapshots (C5). | They are background data arriving, not user actions. | Snapshotting hydration. |
| Batches and pile members order by the creation-order `seq` stamp, never by array position. | Piles reorder the nodes array for paint order. | Trusting array order. |
| Pile cascade = array order (`raiseInArray`); node `zIndex` stays 0. | React Flow leaks a node's zIndex onto its edges and hides them (C8). | zIndex-based stacking. |
| The keep set and the pile share one column and the pile IS a slot (`keepPileColumn`). | Overlap becomes structurally impossible; no collision detection pass. | Lay out, then detect collisions. |
| Liked cards never pile; frame-slot images never pile; a card that feeds another generator never piles. | ♥ means "keep visible"; a slot image is in use; a reference in use must not vanish into a pile. | Piling everything unpicked. |
| A reference that is another generator's result is anchored: the consumer never moves it. | Its producer owns its position; two layouts must not fight. | Moving shared cards. |
| Pick, like, expand and collapse are commands with undo `none`; `deleteUnpicked` is undo `internal`. | Cheap reversible toggles are not undo steps; a delete is. | Snapshotting every toggle. |
| `deleteUnpicked` removes liked cards too. | Like protects from piling, not from an explicit delete of everything unpicked. | A third exemption rule. |
| `canvas.setNodeParams` takes a strict whitelist (`model, aspect, batch, videoModel, mode, durationSec, text, name`) — never `status`, `genId`, `batchId`, `picked`. | Agents must not forge card status or provenance. | An open patch record. |
| The prompt commits on blur through `canvas.commitPrompt`; the pill patches through `canvas.setNodeParams`. | One undo step per edit, never per keystroke (I18, I19). | Per-keystroke commands. |
| A ready video card resolves its clip URL only while hovered and plays inline, muted, through the shared video-slot registry. | A populated canvas must not open every card's blob at mount; at most one hover `<video>` per surface (I9). | A `<video>` per card. |
| A generated video's poster is PROVEN before it is stored (the provider's thumbnail decoded, else the first frame decoded locally). | A card must never show a broken picture. | Trusting the provider's thumbnail. |
| Cards stay where a Run put them; there is no auto-layout pass after a generation and no Rearrange. | A layout pass after delivery moves cards the user has already arranged. | A settle-time rearrange. |
| `genStatusPresentation` is the one pure status-to-picture switch, exhaustive by type. | Two card components must agree; a new status word without a branch fails `tsc`. | Inline conditionals in each card. |
| Video generators spawned with ingredients are born in ingredients mode; a video dropped into `newVideoFromMedia` picks a video-reference-capable model. | Otherwise the card opens in frames mode with its edges on a ghosted handle, or in a configuration that cannot accept the clip. | The frames default everywhere. |
| Frame assignment gives every selected generator its own duplicate of the image (`frameClone`); re-assigning removes the previous edge and its clone. | One popular frame must not fan a dozen edges across the canvas; only this file knows it made the clone. | Shared edges; a registry-side cascade. |
| Which edge leaves a full slot is the registry's capacity rule (`capacityConflicts`), applied inside the same snapshot. | One snapshot must cover the new edge and the eviction. | Evicting in `onConnect` (splits the undo step). |
| The @-mention in a prompt is a label (`@1`, `@2` from the attached references), not something the wire interprets. | The provider takes references by role, not by name. | A mention syntax on the wire. |

### Provenance and the duplicate hint

| Decision | Why | What we rejected |
| --- | --- | --- |
| The runKey hashes the APP model id + `testMode` + `engineMode`, NOT the wire model string. | The wire mapping is private to the money-path file, and test mode collapses every model to the free tier — hashing the wire string would collide models and flip every key on a toggle. | Exporting `wireModel()` from the client; ignoring test mode (a test dupe is not a real-money dupe). |
| Reference identities ride the runKey (`contentHash`, else `blobKey`, else `posterKey`, else `path`, else the node id); frame slots ride prefixed. | Two runs differing only by references are different intents; under-firing is the safe direction for a hint; two frames-mode runs with swapped images must hash apart. | Excluding references (the toast would over-fire). |
| The check fires ONCE per Run click, fire-and-forget, through the injected `genHistory()` seam (default no-op). | Card insertion stays synchronous; a batch of 4 must not toast 4 times; the pinned generation tests stay IDB-free. | Awaiting IndexedDB before insertion; per-job checks. |
| A hit is a toast with one action ("Show it"); generation ALWAYS proceeds. | Generation is non-deterministic and no seed rides the wire — skipping would lie. | Skipping the run; a blocking dialog. |
| App model ids are stable by contract. | They enter the runKey; renaming one silently orphans stored duplicate hints. | Free renames. |
| Result cards carry `runId` (stamped through the engine's `onRun` hook) and video cards record `aspect` / `mode` at creation; a pasted card KEEPS its `runId`. | "Show run" and "Re-run with same settings" need the truth the card recorded; the bytes really came from that run. | Guessing at re-run time; remapping on paste. |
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
| The alias ids `imageGen` / `videoGen` resolve for one schema version and the migration rewrites documents; core code never spells them (the F1 gate). | Old documents and recipes keep working while new code uses canonical ids only; the rename must finish. | Keeping the old ids forever; a hard break. |
| The dock renders only what manifests declare in `ui.dock`; the provider's generators get their buttons from the factory. | A plugin switching off takes its buttons with it; no literal node entry in the dock. | Hardcoded dock buttons. |
| `defaultImageModelId()` / `defaultVideoModelId()` read the registered generator manifests' defaults and answer `""` with no provider. | The provider's declaration is the one authority; menus and chips must render with no provider armed. | A kit-side default; throwing. |

## Rules that must hold

- I5 / C5: one Run click = one undo snapshot (the batch insert); status, `runId`, provider-ref and layout patches never snapshot.
- I8: generation works in both modes; `placeholder` is the headless default, `flow` the app default; failures stay loud (`tests/flowEngine.test.ts` pins the wire bodies and the one-error-per-failed-job line).
- I11 / C24: reference bytes travel only for an upload, through `readHandleBytes`; result bytes are written once under `genimg:` / `genvid:` keys; events and commands carry handles, never Blobs.
- I12 / I18: every user gesture on a generator or result card is a schema'd command (`gen.*`, `run.*`, `engine.setMode`, `canvas.setNodeParams`, `canvas.commitPrompt`, `flow.*`).
- I13: every job narrates with `runId` / `nodeId` / `commandId` in its lines; the kernel guarantees the run lifecycle even when a provider does nothing.
- I15: nothing provider-specific outside `src/plugins/google-flow-nodes/` — `tests/providerIsolation.test.ts` is the gate; its F1 twin refuses bare `"imageGen"` / `"videoGen"` literals.
- I20: an unknown generator type (its provider disabled) renders `UnknownNode` with its data preserved.
- C8: a same-tick node + edge insert is followed by `refreshEdges()` in a frame; node `zIndex` stays 0; piles order by array position.
- C15: test mode defaults to true; the Lite pin on `veo-3-1`; the picker shows the chosen model while the wire carries the cheap one; only the Settings tab may set the dangerous value.
- C22: the kit runs in Node — the placeholder returns stub Blobs without a `document`; `runProviderBatch` and the queue need no DOM.
- C26: FlowPilot is external and may be down, slow or CORS-blocked; the placeholder is the fallback one click away.
- C29: a throwing provider is contained — a `GenApiError` lands on the card and in the Terminal; the app never white-screens.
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
| [src/plugins/gen-kit/catalog.ts](../../src/plugins/gen-kit/catalog.ts) | The agnostic aspect / size tables and defaults; every model question answered from the active provider's catalog; the picker views. |
| [src/plugins/gen-kit/nodeTypes.ts](../../src/plugins/gen-kit/nodeTypes.ts) | The generator node-type factory (`createGeneratorNodeType`, `registerProviderNodeTypes`, `generatorTypeId`) and the namespaced video-reference predicate. |
| [src/plugins/gen-kit/runtime.ts](../../src/plugins/gen-kit/runtime.ts) | The runtime seam: `testMode()`, `concurrency()`, `spendWord`; the SAFE defaults. |
| [src/plugins/gen-kit/engine.ts](../../src/plugins/gen-kit/engine.ts) | The engine mode, `engineBanner`, `openRun`, `generateImage` / `generateVideo` and the batch twins. |
| [src/plugins/gen-kit/transport.ts](../../src/plugins/gen-kit/transport.ts) | `GenTransport`, `GenRef`, the request / result / batch shapes, `GenApiError` and its codes, `isCancellation`, `cancelledError`, `errorParts`. |
| [src/plugins/gen-kit/jobQueue.ts](../../src/plugins/gen-kit/jobQueue.ts) | The three-lane priority queue, `submitJob`, `queueStats`. |
| [src/plugins/gen-kit/abortable.ts](../../src/plugins/gen-kit/abortable.ts) | `abortableSleep` and `throwIfAborted`. |
| [src/plugins/gen-kit/placeholder.ts](../../src/plugins/gen-kit/placeholder.ts) | The zero-credit painters (`placeholderTransport`): a gradient JPEG, a 2.4 s recorded WebM. |
| [src/plugins/gen-kit/genFeature.ts](../../src/plugins/gen-kit/genFeature.ts) | Run → cards → `runBatchIntoCards`; references and frame uploads; `curateBatch`, piles, pick / like, `deleteUnpicked`, the + door; the `onEdgeCreated` listener; `warnIfDuplicate`. |
| [src/plugins/gen-kit/runKey.ts](../../src/plugins/gen-kit/runKey.ts) | `computeRunKey`, `refIdentity`, the injected `genHistory()` seam. |
| [src/plugins/gen-kit/batchOps.ts](../../src/plugins/gen-kit/batchOps.ts) | Pure plans for multi-selected generators (`planQuantity`, `planDuration`, `planModel`), note text collection, prompt appending. |
| [src/plugins/gen-kit/EngineChip.tsx](../../src/plugins/gen-kit/EngineChip.tsx) | The read-only engine chip and `useEngineMode`. |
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
| [src/kernel/runs/runRegistry.ts](../../src/kernel/runs/runRegistry.ts) | The run registry: `createRun`, `transition`, `progress`, `getRuns`, `attachCancel`, `cancelRun`, `cancelByNode`, `cancelAll`, `safeTransition`. |
| [src/kernel/protocol/status.ts](../../src/kernel/protocol/status.ts) | `LEGAL_TRANSITIONS`, `GEN_STATUS_TO_RUN_STATUS`, `INTERRUPTED_ERROR`, `runStatusFromCard`. |
| [src/kernel/services/history.ts](../../src/kernel/services/history.ts) | The persisted run history and the `findRunKey` index; wired by [src/state/historyWiring.ts](../../src/state/historyWiring.ts). |
| [src/canvas/nodes/ImageGenNode.tsx](../../src/canvas/nodes/ImageGenNode.tsx) | The image generator card: prompt, @-mentions, the refs chip, Run, the settings pill, the blue `ref` input. |
| [src/canvas/nodes/VideoGenNode.tsx](../../src/canvas/nodes/VideoGenNode.tsx) | The video generator card: plus the duration menu, the Frames / Ingredients toggle and the two frame slots (ghosted in the other mode). |
| [src/canvas/nodes/GenImageNode.tsx](../../src/canvas/nodes/GenImageNode.tsx) | A generated image card: status states, ✕ / ♥ / ✓ / fullscreen, the pile badge. |
| [src/canvas/nodes/GenVideoNode.tsx](../../src/canvas/nodes/GenVideoNode.tsx) | A generated video card: the same, plus inline muted playback on hover. |
| [src/canvas/nodes/genStatus.ts](../../src/canvas/nodes/genStatus.ts), [GenStatusIcon.tsx](../../src/canvas/nodes/GenStatusIcon.tsx) | The pure status-to-presentation switch and its icon. |
| [src/canvas/nodes/UnknownNode.tsx](../../src/canvas/nodes/UnknownNode.tsx) | The data-preserving placeholder for a node type whose plugin is off (I20). |
| [src/canvas/ModelPicker.tsx](../../src/canvas/ModelPicker.tsx) | The model dropdown rendered from the catalog views. |
| [src/canvas/autoLayout.ts](../../src/canvas/autoLayout.ts) | The pure position math: `columnLayout`, `stackLayout`, `batchColumnX`, `keepPileColumn`. |
| [src/canvas/edgeRules.ts](../../src/canvas/edgeRules.ts) | `refEdge`, `resultEdge`, and the registry-backed connection verdict. |
| [src/canvas/stackInfo.ts](../../src/canvas/stackInfo.ts) | `useStackInfo`: "am I in a pile, how big, am I on top?" |
| [src/canvas/spawnGens.ts](../../src/canvas/spawnGens.ts) | Generators spawned from selected images (frame or ingredient). |
| [src/canvas/frameAssign.ts](../../src/canvas/frameAssign.ts) | `assignFrame` / `assignFrameFromSpec`: per-generator clones into the slots. |
| [src/canvas/placeBeside.ts](../../src/canvas/placeBeside.ts) | `placeAssetBeside`: a new card right of its source, in the same band. |
| [src/canvas/dockItems.ts](../../src/canvas/dockItems.ts), [DockBar.tsx](../../src/canvas/DockBar.tsx) | The dock rendered from manifests' `ui.dock`; the bar keeps only the tools. |
| [src/canvas/FlowCanvas.tsx](../../src/canvas/FlowCanvas.tsx) | The click rules for piles, the context menus (spawn rows, batch operations, the provider doors, Re-run). |
| [src/media/ensurePoster.ts](../../src/media/ensurePoster.ts) | `proveVideoPoster`: a generated video's poster decoded before it is stored. |
| [src/types.ts](../../src/types.ts) | `GenNodeData`, `GenImageData`, `GenVideoData`, `ProviderMediaRef`, `FlowEdgeData`, `GenKind`, `Batch`, `VideoMode`. |
| [src/storage/migrations.ts](../../src/storage/migrations.ts) | The alias rewrite of generator types and the interrupted-card rule. |
| [tests/providerIsolation.test.ts](../../tests/providerIsolation.test.ts) | The I15 grep gate and its F1 twin. |
| [tests/flowEngine.test.ts](../../tests/flowEngine.test.ts), [tests/flowBatch.test.ts](../../tests/flowBatch.test.ts) | The wire pins (request bodies, `NOT_CONFIGURED` before any fetch, one error line per failed job) and the one-request batch rule, partial rows, references, the doors. |
| [tests/genProvider.test.ts](../../tests/genProvider.test.ts), [tests/generatorFactory.test.ts](../../tests/generatorFactory.test.ts) | The contract and loop; the factory's manifests from capabilities. |
| [tests/genFeature.test.ts](../../tests/genFeature.test.ts), [tests/genFeature.characterization.test.ts](../../tests/genFeature.characterization.test.ts) | Batches, piles, curation, references, cancel — the second driven through the command bus and frozen as the regression net. |
| [tests/runs.test.ts](../../tests/runs.test.ts), [tests/runKey.test.ts](../../tests/runKey.test.ts) | The run lifecycle and cancellation; the runKey recipe, the once-per-click toast, always-proceeds. |
| [tests/spawnGens.test.ts](../../tests/spawnGens.test.ts), [tests/batchOps.test.ts](../../tests/batchOps.test.ts), [tests/genStatus.test.ts](../../tests/genStatus.test.ts), [tests/videoGen.test.ts](../../tests/videoGen.test.ts), [tests/flowSettings.test.ts](../../tests/flowSettings.test.ts) | Spawns, the batch plans, the status switch, video generation, the settings and carry-over. |
| [tests/setup.ts](../../tests/setup.ts) | Arms the provider suite-wide by calling the same arm functions `activate()` calls. |
| [docs/handbook/generation-providers.md](../../docs/handbook/generation-providers.md), [docs/handbook/runs-and-processes.md](../../docs/handbook/runs-and-processes.md) | The handbook pages: the provider architecture and the run lifecycle. |

## Things that trip people up

- **"Generating…" does not mean Google started.** The card flips to `generating` when the LOCAL queue starts the job, before the POST. The server-side moments arrive as progress notes on the run ("still queued at Google, 45 s") and as `[flow] job J: queued → generating` lines in the Terminal.
- **The picker lies on purpose in test mode.** The card says Nano Banana Pro or Veo 3.1; the wire says Nano Banana 2 or Veo 3.1 Lite. Look at the Terminal's `submit` line for the real `modelName`.
- **`testModeWireId` in `models.json` is declared but not read.** The test-mode override is `effectiveModel` in `config.ts`, which uses the two constants `TEST_VIDEO_MODEL` / `TEST_IMAGE_MODEL`. Changing a catalog entry's `testModeWireId` changes nothing; change `config.ts` (ask first — the money path).
- **`provider.capabilities()` and `effectivePriority` have no production callers.** The catalog reads `provider.models` directly, and nothing passes a `priority` to the engine — every job runs in the `normal` lane. The queue's lanes are real; the callers are not there yet.
- **`SPEC_MISSING` is a declared error code nothing throws.**
- **`gen.newGeneratorFrom` has no button.** The "+ door" is a command (agents, recipes); on the canvas the right-click spawn rows (`gen.spawnFrameGenerators`, `gen.spawnIngredientGenerators`) are the UI route.
- **Comments still mention "Rearrange".** The feature, its command and the settle-time layout pass do not exist; cards stay where a Run put them. Do not re-add a layout pass after a generation.
- **The Run button's tooltip says "placeholder renders for now"** while the app defaults to the provider. Read the engine chip, not the tooltip.
- **The count badge is drawn by every pile member.** `useStackInfo` computes `isTop` from `zIndex`, and every member's zIndex is 0, so every member says "top"; the cascade hides all but the visible top card's badge. Do not fix this with zIndex (C8).
- **Queued cards can be piled.** The keep set protects `generating`, not `queued`; picking while a batch is still queued piles the queued siblings until you expand the pile.
- **Replacing a slot keeps the old image node** except when `frameAssign` made it: `setFrameUpload` and the `onEdgeCreated` rule remove the old EDGE only; the clone-delete cascade lives in `frameAssign.ts` alone.
- **Column math assumes portrait placeholders** (`addRefUploads` reserves 172 × 330 per new file); landscape files hydrate wider, so a fresh column looks uneven until the next `expandRefs`.
- **`@N` is a label, not wire syntax**, and its numbering follows the nodes array, which piles reorder.
- **A cancel is not a refund.** Cancelling mid-poll stops the app listening; FlowPilot may still finish the job. Cancelling during the download means credits were already spent. The Terminal's three honest lines say which case happened.
- **Closing the app mid-generation** leaves no job to resume; the cards load as failed with "Interrupted — the app closed while this was generating." Run again.
- **`run.cancel { nodeId }` on a card of a ×N batch** works through the `runId` stamped on the card — the run's own `nodeId` is the first card only.
- **Undo after a Run removes the whole batch; undo after a pick does not un-pick.** Pick, like, expand and collapse are undo `none`; a `gen.rerun` that seeded a fresh generator takes two Ctrl+Z (cards, then generator).
- **A second provider's generators appear in the dock but not in every menu.** `FlowCanvas` and `batchOps` still compare `flow.imageGen` / `flow.videoGen` literally in a few places; generalising those is the next step when a second provider lands.
- **Selectors that return arrays or objects need `useShallow`** (`ImageGenNode`'s `refNames`, `useStackInfo`) or React re-renders forever.
- **The webview's fetch to `127.0.0.1:8001` is cross-origin**; FlowPilot needs CORS headers for the app's origin, which is what the `NETWORK` checklist says.
- **The placeholder video is always about 2.4 s** whatever the card's duration says, and the placeholder image waits 0.9–2.3 s on purpose so the states are visible.

## Terms for the glossary

- **generator card** — an image or video generator node (`flow.imageGen` / `flow.videoGen`): prompt, references, Run, settings pill.
- **result card** — a `genImage` / `genVideo` node created by a Run click, carrying a status and the curation flags.
- **provider** — the service that turns a prompt into pixels; always a plugin (Google Flow is the reference).
- **gen-kit** — the provider-agnostic generation library under `src/plugins/gen-kit/`.
- **GenerationProvider** — the contract a provider implements: submit, poll, download (+ downloadAll, cancel).
- **transport** — the kit's internal execution seam (`GenTransport`); the placeholder painter and a provider's adapter both have it.
- **engine mode** — `flow` (the registered provider) or `placeholder` (free local gradients).
- **placeholder** — the zero-credit local transport used headless by default and as the fallback when the provider is down.
- **job** — one unit of work in the local priority queue; one Run click is one job.
- **run** — a kernel `RunRecord` with a guaranteed lifecycle and an attached cancel.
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
- **pile (stack)** — cascaded cards in one slot with a count badge on top.
- **pick** — the ✓ that marks a result as its batch's keeper and piles the rest.
- **like** — the ♥ that keeps a card out of piles.
- **runKey** — the hash of a Run click's intent that powers the duplicate-request toast.
- **FlowPilot** — the local service the Google Flow plugin talks to; not part of this repository.
- **engine chip** — the read-only shell-bar button that names where pixels come from.
- **I15** — the invariant "nothing provider-specific outside the provider plugin", armed by a grep test.
