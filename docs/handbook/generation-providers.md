---
name: bcv-handbook-generation-providers
description: The generation-provider architecture of B-Roll Canvas (FP1-1) — the gen-kit / provider-plugin split, the GenerationProvider contract with the kit-owned poll loop, models.json capabilities driving ports and rules, the node-type factory with v6 aliases, the runtime seam for money-path questions, the I15 isolation wall, and the write-a-provider-in-an-afternoon walkthrough; use when adding a provider, touching generation plumbing, or asking what a model can do.
---

# Generation providers

Since FP1-1 the app's generation stack is split in two:

- **The gen-kit** (`src/plugins/gen-kit/`) — everything provider-agnostic:
  batches, result cards, piles, curation, rearrange, the run/queue plumbing,
  the media-plane writes, the `gen.*` commands, and the machinery on this
  page: the provider contract, the registry, the poll loop, the catalog.
  (The generator UI shells — ImageGenNode/VideoGenNode and the model picker —
  live in `src/canvas/`, named by the manifests and resolved by the host;
  they read the catalog through the kit and are shared by every provider.)
- **A provider plugin** (`src/plugins/google-flow-nodes/` is the reference) —
  everything specific to one service: the wire client, the `models.json`
  catalog, the settings (including the dangerous test-mode switch), the
  Settings section, docs. Pack invariant **I15** is the wall:
  `tests/providerIsolation.test.ts` greps every core file for provider
  vocabulary and fails the gate on a leak.

A "provider" is the thing that turns a prompt into pixels — Google Flow today;
Higgsfield or HeyGen tomorrow, as plugins with the same shape.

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
  pollIntervalMs?; pollTimeoutMs?;
}
```

**The kit owns the loop.** `runProviderJob(provider, req, ctx)` drives
submit → poll → download: cadence, the TIMEOUT deadline (a hanging poll is
raced against it, so a dead service cannot stall a job forever), abort
handling (the courtesy `cancel()` fires once on abort or timeout — never
after the job already completed), and progress heartbeats (each poll feeds
the run, so a long queue never looks stalled). A provider never sleeps,
loops, or touches the canvas/queue/storage — this is what makes cancellation
behave identically for every provider *by construction*.

## Batches and references (2026-09-08)

**One Run click = ONE job.** `GenRequest.count` is the quantity the user
chose (1–4). The kit's `runProviderBatch` drives one submit → poll →
`downloadAll` and hands back a `ProviderBatch`: the delivered items in order,
one error string per refused or missing slot, and `refs` (which reference,
by wire index, got which provider media id). The engine's
`generateImageBatch` / `generateVideoBatch` open ONE run and ONE queue slot
per batch; `genFeature.runBatchIntoCards` fills the N cards from the N slots
(a missing slot fails its card with the reason). A transport without
`generateBatch` (the placeholder painter) is called N times — the kit hides
that difference from the cards.

**References** ride the request as `GenRef { handle, providerMediaId?, nodeId }`:
ingredients in `refs`, a frames-mode video's start / end in `frames`. The
provider decides how they travel (bytes, or the id it already holds). When
the job reports the ids it assigned, the kit stamps `provider` on the
reference cards so the next run sends ids only.

**The provider ref** (`ProviderMediaRef { id, mediaId, projectId?, tileId? }`,
`src/types.ts`, schema v9 stamp-only) is provider-neutral by name: core
stores it and shows the provider's own commands (by their titles) on cards
that carry it — `commandTitle()` / `hasCommand()` in `src/commands/ui.ts`
keep provider words out of core (I15). `src/canvas/placeBeside.ts` places a
provider's re-download right of its source card.

## The catalog (`models.json`)

Each entry: `{ id, wireId, kind: "image"|"video", label, tier, testModeWireId?,
capabilities, ui? }`. It is zod-validated at plugin load — a bad entry is a
**terminal error naming the field**, never a crash. Two rules with teeth:

- `id` is the **app model id** and is stable by contract: it enters the
  Phase-12 duplicate-request fingerprint (runKey), so renaming one silently
  orphans stored duplicate hints.
- `capabilities` (aspects, durations, frame slots, reference rules, maxBatch)
  drive everything: the generator node type's ports (the kit factory), the
  video-reference legality rule, the duration menus, and `nodes.describe` —
  the factory stamps a `models` block (app id, label, tier, capabilities;
  never wire ids) onto each generator manifest, so agents learn what
  `data.model`/`data.videoModel` may legally be. Core never spells a model
  id — `src/plugins/gen-kit/catalog.ts` answers every model question from
  the ACTIVE provider's catalog.

## Node types from the factory

`registerProviderNodeTypes(provider, { namespace, image, video, aliases })`
builds `<ns>.imageGen` / `<ns>.videoGen` manifests from the catalog and
registers them (plus the retired-id ALIASES — the v6 one-version bridge that
keeps old documents, saved recipes and fixtures resolving). The UI shells are
the shared components; a provider ships zero React to get working generators.

## The runtime seam (`src/plugins/gen-kit/runtime.ts`)

Core's three money-path questions — *is test mode on? how wide is the queue?
what word arms spending?* — are answered by `providerRuntime()`, which the
provider plugin configures from its own live settings. With no provider the
answers are the safe ones (test mode on; nothing can spend).

## Write the Higgsfield plugin in an afternoon

1. **Copy the folder**: `src/plugins/google-flow-nodes` → `src/plugins/higgsfield-nodes`.
   Manifest: `id: "higgsfield-nodes"`, `namespace: "higgs"`, your settings
   (keep a `testMode` with a `dangerous` confirm word if requests cost money).
2. **Transcribe your catalog** into `models.json`: your model ids, wire ids,
   capabilities. Run the app once — a bad entry fails loudly with the field name.
3. **Implement the client**: `submit` posts your wire request and returns your
   job id; `poll` maps your job states onto `queued|running|done|failed`
   (remember the result URL on `done` so `download` reads no extra wire);
   `download` fetches the bytes — and `downloadAll` the whole row when your
   service answers a quantity with one job (send `req.count`; map your
   per-item failures into `errors`). Throw `GenApiError` with the standard codes
   (`NOT_CONFIGURED`, `HTTP`, `JOB_FAILED`, `BAD_RESPONSE`, `NETWORK`) — cards
   and the Terminal render them for free.
4. **Register from `activate()`** (never at module evaluation — a disabled
   plugin must actually be disabled): export arm functions that register and
   return disposers, call them in `activate()`, and return the combined
   disposer as your Deactivate. The reference plugin's shape:
   `armHiggsfieldProvider()` (registers provider + transport +
   `configureProviderRuntime`) and `armHiggsfieldNodeTypes()`
   (`registerProviderNodeTypes(provider, { namespace: "higgs", ... })` —
   no aliases; those are only for renames).
5. **Add to CORE_PLUGINS** (or ship as an installed plugin), write
   `docs/index.md`, run `npm run check`. The picker, `nodes.describe`
   (including your models block) and the engine chip render your catalog
   with zero further edits. Two places still spell the `flow.` type ids
   today — the dock's ghost buttons and the canvas context menus — so a
   second provider's generators appear there only after the FP1-5 dock
   work generalizes them (logged in chapter 17).

What you inherit without writing it: the queue and its priorities, runs +
cancellation + the Processes tab, batches/piles/curation/rearrange, undo,
the duplicate-request hint, placeholder mode, and the I15 wall that keeps
your vocabulary inside your folder.

## The honest limits (today)

- ONE active provider drives the engine (`flow` mode = the first registered
  provider). Multi-provider selection is a later pack.
- The gen-kit is a library folder, not yet a registered plugin of its own —
  `gen.*` commands still register with the core bus (names unchanged; the
  kit's plugin-ification is logged as deferred in chapter 17).
- References are not sent on the wire for Google Flow (its plugin docs carry
  the caveat verbatim).
