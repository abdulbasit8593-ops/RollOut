---
name: bcv-handbook-generation-providers
description: The generation-provider architecture of B-Roll Canvas — the gen-kit / provider-plugin split, the GenerationProvider contract with the kit-owned poll loop, one job per Run click with references on the wire, the provider ref on cards and the four flow.* media commands, models.json capabilities driving ports and rules, the node-type factory, the runtime seam for money-path questions, the I15 isolation wall, and the write-a-provider-in-an-afternoon walkthrough; use when adding a provider, touching generation plumbing, or asking what a model can do.
---

# Generation providers

## Purpose

A **provider** is the service that turns a prompt into pixels — an image or a video. Google Flow is the provider that ships with the app; Higgsfield or HeyGen would be more of them. The app must be able to add a provider without touching the canvas, the queue, the run registry, the undo history or the media plane, and it must never learn one provider's vocabulary in its core code.

We achieve that with a split. The **gen-kit** (`src/plugins/gen-kit/`) holds everything that is the same for every provider: the run and queue plumbing, result cards, batches, piles and curation, the media-plane writes, the `gen.*` commands, and the machinery this page describes — the provider contract, the registry, the poll loop, the catalog. A **provider plugin** (`src/plugins/google-flow-nodes/` is the reference) holds everything that belongs to one service: the wire client, its `models.json` catalog, its settings (including the dangerous test-mode switch), its Settings section and its docs.

The wall between the two is invariant **I15**: nothing provider-specific may live outside the provider's folder. `tests/providerIsolation.test.ts` greps every core file for provider vocabulary (case-insensitive, marketing labels included) and fails the gate on a leak; a whitelist row needs a written reason.

The contract between the kit and a provider is small on purpose: a provider implements *submit → poll → download* and nothing else. The kit drives that loop, so cancellation, timeouts and progress behave identically for every provider by construction. One click on Run is ONE job whatever the quantity; references ride the request as handles; every result card remembers which provider made it, so the provider's own commands can act on the card later.

## The split

- **The gen-kit** (`src/plugins/gen-kit/`) — provider-agnostic: batches, result cards, piles, curation, the run/queue plumbing, the media-plane writes, the `gen.*` commands, the provider contract, the registry, the poll loop, the catalog. The generator card's bodies — `GeneratorStill` / `GeneratorLive` (`src/canvas/nodes/`) and the model picker — live in `src/canvas/`, are named by the manifests the kit's factory builds (a fixed 440 × 212 card on the node shell: no title, the large kind icon on the left, the `gen.modelChip` model chip — the provider's `iconLetter` tile and the model's name — flush in the header's right corner, the prompt, and the settings bar along the box's bottom edge; live only when selected or edited; the reference ports marked by icons outside the card) and resolved by the host; they read the catalog through the kit and are shared by every provider.
- **A provider plugin** (`src/plugins/google-flow-nodes/` is the reference) — specific to one service: the wire client (`client.ts`), the `models.json` catalog, the settings (`settings.ts`), the Settings section (`GoogleFlowSection.tsx`), the media commands (`media.ts`), docs.

The gen-kit is a library folder under `src/plugins/`, not a registered plugin of its own: the `gen.*` commands register with the core bus, and the generator node types register through the provider plugin using the kit's factory.

## The contract (`src/plugins/gen-kit/provider.ts`)

```ts
interface GenerationProvider {
  id: string;                 // "google-flow"
  label: string;              // shown on the engine chip and banner
  models: ModelCatalog;       // the validated models.json
  capabilities(modelId): ModelCapabilities;
  submit(req: GenRequest, signal): Promise<{ jobId }>;   // req.count = the quantity, req.refs / req.frames = references
  poll(jobId, signal): Promise<GenPollStatus>;   // queued | running | done | failed
  download(jobId, signal): Promise<Blob>;        // the first item
  downloadAll?(jobId, signal): Promise<ProviderBatch>;  // the whole row: { expected, items[{ blob, poster?, provider? }], errors[], refs? }
  cancel?(jobId): Promise<void>;                 // best-effort courtesy
  pollIntervalMs?; pollTimeoutMs?;               // defaults 2500 ms and 10 min
  // what the ledger may ask after a restart (all optional)
  dedupesRequestKey?: boolean;                   // the same requestKey answers the job it already has, never a second charge
  lookup?(q: { requestKey, jobId | null }, signal): Promise<{ found: true, jobId, status } | { found: false } | { found: "unknown" }>;
  balance?(signal): Promise<{ amount, unit } | null>;   // what is left on the account (spend.reconcile)
  account?(): string | null;                     // the account in use, as the person knows it
}
```

**The kit owns the loop.** `runProviderJob(provider, req, ctx)` drives submit → poll → download: the cadence, the TIMEOUT deadline (a hanging poll is raced against it, so a dead service cannot stall a job forever), abort handling (the courtesy `cancel()` fires once on abort or timeout — never after the job already completed, because cancelling a finished, billed job could make a provider delete the asset), and progress heartbeats (each poll feeds the run, so a long queue never looks stalled). A provider never sleeps, loops, or touches the canvas, the queue or storage — that is what makes cancellation behave identically for every provider *by construction*.

The registry (`src/plugins/gen-kit/registry.ts`) holds providers by id together with their **transport** (the provider's execution adapter, built on `runProviderJob` plus its own post-processing such as pixel inspection and posters). A second registration of the same id is a terminal error — two plugins claiming `google-flow` is a configuration bug the user must see.

## One Run click = one job

`GenRequest.count` is the quantity the user chose (1–4). The kit's `runProviderBatch` drives ONE submit → poll → `downloadAll` and hands back a `ProviderBatch`: the delivered items in order, one error string per refused or missing slot, and `refs` (which reference, by wire index, got which provider media id). The engine's `generateImageBatch` / `generateVideoBatch` open ONE run and ONE queue slot per batch; `genFeature.runBatchIntoCards` fills the N cards from the N slots — a missing slot fails *its* card with the provider's reason, the delivered slots stay ready. A transport without `generateBatch` (the placeholder painter) is called N times inside that one job; the kit hides the difference from the cards.

**References** ride the request as `GenRef { handle, providerMediaId?, nodeId }` (`src/plugins/gen-kit/transport.ts`): ingredients in `refs`, a frames-mode video's start / end in `frames`. The provider decides how they travel — the bytes, or the id it already holds — and reads bytes through `readHandleBytes` (an upload is a legitimate whole-media read; the media-plane rule "nothing fetches whole media for DISPLAY" is untouched). When the job reports the ids it assigned, the kit stamps `provider` on the reference cards, so the next run sends ids only.

**The provider ref** — `ProviderMediaRef { id, mediaId, projectId?, tileId? }` in `src/types.ts` — is a provider-neutral field on result and asset cards. Core stores it and offers the provider's own commands on cards that carry it by their *titles*: `commandTitle()` / `hasCommand()` in `src/commands/ui.ts` keep provider words out of core (I15), and a disabled plugin removes the menu rows automatically. The reference plugin registers four such commands in `media.ts`:

| Command | What |
| --- | --- |
| `flow.uploadMedia {nodeId}` | put a ready image card into the open Flow project; the card gets its `provider` ref |
| `flow.downloadOptions {nodeId}` | the qualities the provider offers for this card (some priced) |
| `flow.downloadMedia {nodeId, quality, allowPaid?}` | fetch the card at a quality; the bytes land as a NEW asset card right of the source (`placeAssetBeside` in `src/canvas/placeBeside.ts`) carrying the same provider ref. A `risk: "spend"` command: an upscale with `allowPaid` has an unknown price (a person's "Approve spending", never an agent); everything else quotes 0 |
| `flow.pickDownload {nodeId}` | the quality menu — a row click dispatches `flow.downloadMedia` as the person, so a priced choice meets the spend gate's popup |

## Request numbers and the ledger

A request that carries a **request number** (`GenRequest.requestKey` — the engine's batch id, a plan's `plan:<planId>:<slot>:<part>:<runId>:<n>`) is a money record. The kit's loop (`runProviderJob` / `runProviderBatch`), not the provider, writes it in the spend ledger (`src/kernel/spend/ledger.ts`): it AWAITS an `intent` line — the number, the provider, the model, the quote's share (`quoteFor`), the project, the plan (`TransportCtx.planId`) and the whole request — BEFORE `provider.submit`; then a `sent` line with the job id; then an `outcome` line (`done`, `failed`, `cancelled`). A ledger that cannot be written refuses the send (`NOT_AVAILABLE` "The ledger could not be written; nothing was sent."). An ending the kit cannot be sure of — a timeout, a broken connection, a provider error after the send, the app closing — writes no outcome: the request stays **unfinished** (`unfinishedRequests()`), and nothing is re-sent at start-up.

A person resolves an unfinished request from the Activity tab (**Ask the provider** = `spend.resolve`). The kit's `resolveRequest` uses what the provider offers, in this order: `lookup` (a job it has is followed to its end through the same poll loop — no submit; `found: false` = it never got the request: outcome failed, nothing re-sent); else `dedupesRequestKey` (the SAME stored request is sent again with the SAME number: the provider answers the job it already has, so nothing is paid twice); else nothing is sent and the outcome is `unknown` (the Activity tab offers such a row as "I checked — close it": the person looks in the provider first). A recovered result goes to the request's **resume handler**: `registerRequestResume(prefix, fn(intent, batch))` (the longest matching prefix of the number; returns a disposer, registered in `activate()`). A request this session is still running is not unfinished (`spend.unfinished` leaves it out; a resolve is `BUSY`). Declare `dedupesRequestKey` only when the same number answers the same job ACROSS your service's restart — a service that remembers request ids in memory would charge again after it restarts (the reference provider declares false for that reason).

`balance` and `account` serve `spend.reconcile`, which compares only for an account the kernel setting `kernel.soleAccounts` lists (a comma list of provider ids: the accounts only this app spends from).

## The catalog (`models.json`)

Each entry: `{ id, wireId, kind: "image"|"video", label, tier, testModeWireId?, capabilities, ui?, price? }`. It is zod-validated at plugin load (`parseModelCatalog`) — a bad entry is a **terminal error naming the field**, never a crash. Two rules with teeth:

- `id` is the **app model id** and is stable by contract: it enters the duplicate-request fingerprint (the `runKey`), so renaming one silently orphans stored duplicate hints. `wireId` is what goes on the wire; `testModeWireId` is the cheap stand-in while the provider's test mode is on. Neither ever leaves the provider.
- `capabilities` (aspects, durations, frame slots, reference rules, `maxBatch`) drive everything: the generator node type's ports (the kit factory), the video-reference legality rule, the duration menus, and `nodes.describe` — the factory stamps a `models` block (app id, label, tier, capabilities; never wire ids) onto each generator manifest, so agents learn what `data.model` / `data.videoModel` may legally be. Core never spells a model id: `src/plugins/gen-kit/catalog.ts` answers every model question from the ACTIVE provider's catalog, and an unknown id falls back to the kind's default entry, then to the CHEAPEST tier — never to whatever sits first in the file.

The optional `ui` block (`iconLetter`, `credits`, `badge`, `tags`, `description`) is presentation for the picker and the generator card's model chip (whose one-letter tile is `iconLetter`) — data, never wire.

The optional `price` block (`{ unit: "credits" | "usd", perItem?, perSecond?, note?, asOf? }` — a provider's own credits or US dollars; the quote carries the unit and draws only on approvals of it) is what a request costs — catalog metadata, never wire. `quoteFor(providerId, modelId, { count, seconds?, kind? })` (`catalog.ts`) turns it into the quote the bus's spend gate shows a person before `gen.run` spends (`count × (perItem + perSecond × seconds)`); a model without a price has an unknown price, so only a person can run it (an agent gets `NEEDS_APPROVAL`), and so does a model of the other kind than the request (`kind`). The quote prices what your provider really SENDS: when your wire swaps the model (a test mode's cheap tier), answer `pricedModel(kind, appModelId)` on the runtime seam with the app id of the model that goes out, and its entry's price is the one quoted ("… (sent as …)"). Write the price from the provider's own price list with `asOf`, and leave it out when you do not know it — never guess.

## Node types from the factory

`registerProviderNodeTypes(provider, { namespace, image, video, aliases })` (`src/plugins/gen-kit/nodeTypes.ts`) builds the `<ns>.imageGen` / `<ns>.videoGen` manifests from the catalog and registers them, together with a NAMESPACED connection predicate (`<ns>.videoRefsAllowed`: a video reference is legal exactly when the selected model's capabilities say so and the node is in ingredients mode). The declared default model ids are checked against the catalog at registration — a default that misses is terminal. `aliases` are retired ids that must keep resolving for one schema version (the reference plugin maps `imageGen` / `videoGen` onto `flow.imageGen` / `flow.videoGen`, so older documents, saved recipes and fixtures keep loading). The UI shells are the shared components: a provider ships zero React to get working generators. `generatorTypeId(kind)` tells the kit which ids are registered, so nothing in the kit hardcodes a namespace. The function returns the disposer a deactivating plugin calls.

## The runtime seam (`src/plugins/gen-kit/runtime.ts`)

Core's money-path questions — *is test mode on? how wide is the queue? what word arms spending? which model's price applies to what is really sent (`pricedModel`, optional)?* — are answered by `providerRuntime()`, which the provider plugin configures from its own live settings (`configureProviderRuntime`); the reference plugin answers `pricedModel` from its own wire rule (`pricedModelFor`), so core never learns its test-mode mapping. With no provider the answers are the safe ones: test mode on, nothing can spend. The reference plugin's test mode is a `dangerous` setting: turning it off means typing `SPEND`, and only the Settings tab may set its dangerous value.

## A provider reached by name (the replay provider)

The ACTIVE provider is the first registered one that may be active, `listGenerationProviders()[0]` — the canvas generators, the model picker and the engine chip use it. A provider registered with `registerGenerationProvider(p, { transport, neverActive: true })` is reached only by its id (`getGenerationProvider(id)`, `transportFor(id)`) and is never listed, so it never becomes the active one, whatever order plugins are switched on and off in. The `replay` plugin's provider is one: a plan whose provider is `replay` generates through it (`plan.generate` → `transportFor(plan.provider)`), the canvas never does.

- **`transportFor(providerId?)`** (`engine.ts`) — the placeholder painter while the engine is in placeholder mode, else the named provider's transport, by default the active one's.
- **`providerTransport(provider)`** (`provider.ts`) — the generic transport for a provider with no pixel inspection or poster fetch of its own: one batch through `runProviderBatch`, the items' reported `width` / `height` / `durationSec` kept, the request's `extras` passed on as `GenRequest.extras`. `itemsFromBatch(batch, kind, size, count)` is how it turns a batch into items, and a resume handler places a recovered batch with the same helper.
- **`simulated: true`** on a provider — its work costs nothing real; `quoteFor` marks its quotes `simulated` and the "Approve spending" popup says "(simulated: nothing is spent)". A person still approves the sum.
- A `neverActive` provider never calls `configureProviderRuntime`: that one slot belongs to the active provider.

## Write the next provider in an afternoon

1. **Copy the folder**: `src/plugins/google-flow-nodes` → `src/plugins/higgsfield-nodes`. Manifest: `id: "higgsfield-nodes"`, `namespace: "higgs"`, your settings (keep a `testMode` with a `dangerous` confirm word if requests cost money).
2. **Transcribe your catalog** into `models.json`: your model ids, wire ids, capabilities. Run the app once — a bad entry fails loudly with the field name.
3. **Implement the client**: `submit` posts your wire request and returns your job id; `poll` maps your job states onto `queued | running | done | failed` (remember the result URL on `done` so `download` reads no extra wire); `download` fetches the bytes — and `downloadAll` the whole row when your service answers a quantity with one job (send `req.count`; map your per-item failures into `errors`). Throw `GenApiError` with the standard codes (`NOT_CONFIGURED`, `HTTP`, `TIMEOUT`, `JOB_FAILED`, `BAD_RESPONSE`, `NETWORK`) — cards and the Terminal render them for free.
4. **Register from `activate()`** — never at module evaluation, because a disabled plugin must actually be disabled. Export arm functions that register and return disposers, call them in `activate()`, and return the combined disposer as your Deactivate. The reference plugin's shape: `armGoogleFlowProvider()` (registers the provider + transport and calls `configureProviderRuntime`) and `armGoogleFlowNodeTypes()` (`registerProviderNodeTypes(provider, { namespace: "flow", ... })`). A new provider needs no aliases — those are only for renames.
5. **Add it to the core plugin list** (`src/plugins/registerCore.ts`) or ship it as an installed plugin, write `docs/index.md`, run `npm run check`. The picker, `nodes.describe` (including your models block), the engine chip and the bottom dock's generator buttons render your catalog with zero further edits.

What you inherit without writing it: the queue and its priorities, runs + cancellation + the Processes tab, batches / piles / curation, undo, the duplicate-request hint, placeholder mode, and the I15 wall that keeps your vocabulary inside your folder.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| The KIT writes a request's intent, sent and outcome lines; a provider only answers `lookup` / `dedupesRequestKey` when asked | every provider gets the same money record by construction, and a provider cannot forget to write one | a ledger call inside each provider's client |
| A request is resolved by asking the provider, in the order lookup → the same request again (only for a provider that dedupes the number) → nothing | asking never buys twice: a lookup sends nothing, a deduping provider answers the job it has; a provider that cannot tell is left alone | re-sending unfinished requests at start-up; re-sending to a provider that does not dedupe |
| The KIT owns the poll loop; a provider only implements submit / poll / download | cancellation, timeouts and progress behave the same for every provider by construction | a provider-owned promise per job (every provider re-implements abort and timeout) |
| The kit keeps its TRANSPORT as the internal execution seam and adapts a `GenerationProvider` into it | the engine, the queue and `genFeature` stay unchanged and characterization-tested; providers still get the small contract | rewriting the engine onto the provider shape (risk without benefit) |
| The gen-kit is a library folder, not a registered plugin; `gen.*` stay on the core bus | zero churn in the command roster and the recipes | moving `gen.*` into a plugin (a roster split and a recipe re-plumb for no user-visible gain) |
| Registration lives in `activate()` through arm functions that return disposers | disabling a provider must disable it — its generators become I20 placeholders and Run cannot reach the wire | registering at module evaluation with a disable check inside the client |
| The engine's `flow` mode resolves the FIRST registered provider | a single-provider world with no provider string in the kit (I15) | a kit-side `google-flow` literal; a provider-selection UI |
| A provider may be registered `neverActive`: reached only by its id, never listed | the replay provider must answer a plan that names it and never take the canvas over, even when the active provider is switched off and on again (it then registers after replay) | relying on registration order alone; a provider-selection setting |
| A `simulated` provider's quotes carry `simulated: true` | a demo exercises the spend gate with honest words; a quote of 0 would skip the approval | special-casing a provider id in the spend gate |
| A second provider (fal, `src/plugins/fal-provider/`) is a plugin folder and nothing else: `neverActive`, armed only while its `enabled` setting is on, its key a `secret` setting read at call time, its one HTTP file `http.ts`; it declares no `dedupesRequestKey` (the queue API documents no key that returns the same job again) and no `balance` | adding a provider must change no core file (`tests/falProvider.test.ts`, the second word list in `tests/providerIsolation.test.ts`); a provider claims dedupe only when its service documents it | declaring dedupe because a retry looks harmless; a fal word in shared code |
| A second registration of the same provider id is a terminal error | two plugins claiming one id is a configuration bug the user must see | silent last-writer-wins |
| `models.json` ids are APP ids and stable; they enter the `runKey` | renaming one silently orphans stored duplicate hints | hashing the wire string (private to the client, and test mode collapses every model onto one wire id) |
| The `runKey` hashes the app model id + testMode + engineMode, never the wire string | the wire mapping stays private to the one file that talks HTTP; a test-mode duplicate is not a real-money duplicate | exporting the wire model from the client; ignoring test mode |
| A bad catalog entry is a terminal error naming the field | a provider author fixes it in one read; a half-loaded catalog would hide a premium model behind a typo | crashing; skipping the entry |
| `modelEntry`'s last resort is the CHEAPEST tier; a declared default missing from the catalog is terminal at registration | a silent fallback that picks whatever sits first is a money bug | first-entry fallback; a runtime warning nobody reads before spending |
| The `ui` block lives in `models.json` | the picker is catalog-driven; presentation is data, never wire | a parallel picker-info table (two sources of truth) |
| A model's price is an optional `price` block in `models.json`; absent = unknown (person-only) | the spend gate needs a sum before the yes and the catalog is where model facts live; unknown is the safe default | reading the picker's `ui.credits` (presentation, unchecked); a price table in core (I15) |
| The model picker's tiles show the provider through the catalog's `iconLetter`, never a provider word in core (a generator's header carries no model chip; its model is the settings bar's pill) | I15: core draws a letter the catalog gives it; the picker is the same component for every provider | a provider logo in the shell; a chip per provider |
| The video-reference predicate is NAMESPACED per provider and registered / unregistered by the factory | two providers must never clobber each other's connection rule; a predicate must die with its plugin | one global predicate (last writer wins silently) |
| ONE Run click = ONE provider job whatever the quantity (`count` → the wire quantity); the queue counts jobs | the provider's ×N is one generation returning one row — N requests spent N queue slots and could not honour idempotency | N jobs merged afterwards; a kit-level coalescer over single requests |
| A slot the provider could not deliver fails ITS card with the reason; the delivered slots stay ready | a partial row is normal (a refused tile); failing the whole batch would throw away paid results | all-or-nothing batches; silently deleting the missing cards |
| References ride as `GenRef { handle, providerMediaId?, nodeId }`; the PROVIDER decides bytes-vs-id and reads bytes through `readHandleBytes` | the kit stays provider-agnostic yet a provider that already holds the media must not re-upload; an upload is a legitimate whole-media read | uploading every reference on every run; a kernel bytes API |
| `ProviderMediaRef` is a provider-NEUTRAL field on result and asset cards | core must store where a card came from so the provider's commands can act, without learning provider vocabulary | a `flowMediaName` field (an I15 leak); a side table in the plugin's database (a card copied to another canvas would lose it) |
| Core offers the provider's doors by `commandTitle()` / `hasCommand()` | the labels are the plugin's own titles, so core spells no provider name and a disabled plugin removes the rows automatically | a menu-contribution registry for two items |
| A quality download lands as a NEW asset card right of the source | the original stays untouched (I16 — bytes never change); the screenshot placement is the proven model | replacing the card's bytes; a child pile |
| The courtesy `cancel()` fires on abort or timeout but never after the job completed server-side | cancelling a finished, billed job could make a provider delete the asset | cancelling unconditionally |
| Every poll is raced against the remaining deadline | a wire that accepts the connection and never answers must still TIMEOUT instead of parking the run "generating" forever | trusting the provider's poll to return |
| The provider's settings live under ITS plugin id; test mode is a `dangerous` setting disarmed by typing `SPEND` and defaults ON | the money path must never flip by accident; only the Settings tab may set a dangerous value | kernel-level provider settings |
| The Documents tab's model vocabulary is a WHITELISTED I15 exception | those words are values in persisted user documents (a script format), not provider wiring | renaming the document format (rewrites user data for a lint) |
| The canvas context-menu branches in `src/canvas/canvasMenus.ts` still spell `flow.imageGen` / `flow.videoGen` | the dock is registry-driven; the menu branches wait for a second provider to need them | rewriting the canvas menu without a second provider |

## The honest limits

- ONE active provider drives the engine (`flow` mode = the first registered provider). Multi-provider selection is later work.
- The gen-kit is a library folder, not a registered plugin of its own — `gen.*` commands register with the core bus.
- `GenRequest.extras` preserves unknown per-provider node settings end to end, but no provider declares an `extrasSchema` and no UI renders one.
- The generator cards' aspect chips, batch maximum and the frames / ingredients toggle still read shared tables; durations, video references and model lists are catalog-driven.
- `flow.uploadMedia` takes images only; video references are not plumbed on the reference provider (its own docs carry the caveat).
- The canvas context menus spell the reference provider's generator ids; a second provider's generators appear in the dock but not in those menu branches.
