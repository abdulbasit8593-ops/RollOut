# Phase 6 — Node-type & data-type registries — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The six node types and their connection rules become **data the kernel owns** (manifests + a registry) instead of six hard-coded tables (`nodeTypes`, `minimapColor`, `isValidConnection`, `buildEdgeForConnection`, `defaultGenData`, the four duplicate/eviction sites) — with a characterization snapshot proving the rulebook did not change, one `capacityConflicts`, a `nodes.describe` command that teaches an agent what connects to what, and the default-video-model bug fixed in its own commit after your answer.

**Architecture:** `src/kernel/registry/` is DOM-free and store-free like the rest of the kernel. Manifests are plain JSON (the Phase 1 `NodeTypeManifestSchema`), so anything that must be *code* — the video-ref predicate, the asset out-port's runtime data type — is referenced **by id** in the manifest (`predicate: "videoRefsAllowed"`, `resolveType: { fromData: "kind" }`) and registered as a function beside it. The core manifests live app-side in `src/canvas/nodeManifests.ts` (they read `models.ts` defaults) and register at module evaluation; `edgeRules.ts` keeps its exported signatures byte-for-byte and consults the registry inside. Order fixed by the pre-flight: characterization → protocol/data types → manifests (defaults UNCHANGED) → rewrite → `nodes.describe` → `capacityConflicts` → docs → **P6.3b last, after the user's answer**.

**Tech Stack:** TypeScript 5.9 strict, zod 4.5, vitest 4 (`toMatchSnapshot` — the repo's first `tests/__snapshots__`), React 19. No new dependencies.

**Spec:** [docs/BCV_PLATFORM_PROMPT.md](../../BCV_PLATFORM_PROMPT.md) — "Phase 6 — Node-type & data-type registries" (P6.1–P6.6 + Gate, v2.1). Pre-flight: [docs/BCV_PREFLIGHT.md](../../BCV_PREFLIGHT.md) §B6 (all fourteen rows folded in; line numbers re-harvested 2026-08-29).

## Harvest corrections (facts that differ from the spec / pre-flight text)

- **Spawned generators no longer lack `videoModel`** — Phase 2 made `spawnGens` write `defaultGenData` (chapter 07 item 20's "the ones from spawnGens.ts" is stale). The dual default is now: `defaultGenData` writes `"omni-flash"` (`canvasStore.ts:120`), `DEFAULT_VIDEO_MODEL` is `"veo-3-1"` (`models.ts:109`), `videoModelById` falls back by **index** to `VIDEO_MODELS[1]` = omni-flash (`models.ts:114`). Nodes born through `canvas.setNodeParams` or older saves can still have `videoModel: undefined`.
- **`WIRE_MODEL` lives in `flowClient.ts:192-197`, not `flowConfig.ts`.** `veo-3-1` → "Veo 3.1 - Lite [Lower Priority]" (free), `omni-flash` → "Omni Flash" (240 credits); `testMode` is **on by default** and forces the Lite tier on the wire regardless.
- **The manifest schemas already exist and are tested** (`src/kernel/protocol/manifests.ts`: `PortSpec` with `system`/`capacity`, `ui.minimapColor` as `string | { fromData: "avgColor", fallback }`) — but `PortSpec` has **no** `predicate`/`resolveType` field, and its id regex is camelCase-only while the text node's real handle id is **`note-out`** (hyphen).
- **`defaultGenData` hard-codes every default** (`"nano-banana-2"`, `"9:16"`, `"omni-flash"`, `"frames"`, `8`, `1`) and `canvasStore.ts` does not import `models.ts` at all; `batchOps.ts:25` hard-codes `"veo-3-1"`; `newVideoFromMedia` (`genFeature.ts:815`) hard-codes `"omni-flash"`.
- The five `DEFAULT_VIDEO_MODEL` fallback sites today: `genFeature.ts:286` (generateVideos), `edgeRules.ts:53`, `genFeature.ts:507` (allowedRefKinds), `batchOps.ts:25` (literal), `models.ts:114` (display fallback).
- The string-switch census is **78 `type ===` occurrences across 18 files** (150 literal occurrences across 25 files counting construction sites and the `graphView` whitelist) — not 77/31.
- `tests/history.test.ts:69-84` connects two *generators* (`imageGen → videoGen` on `in`) — no edge is ever created; the assertion is vacuous, as the gate says.
- `onConnect`'s duplicate key is **four** fields (source, target, kind, slot), not three as its comment says.

## Global Constraints

- **Kernel folder rule:** `src/kernel/registry/` imports only `zod`, `../protocol/*`; `tests/kernelImports.test.ts` enforces it. Manifests are plain data; predicates/resolvers are functions registered by id (never inside a manifest).
- **Exported signatures of `edgeRules.ts` stay identical** (`isValidConnection`, `buildEdgeForConnection`, `resultEdge`, `refEdge`); every caller (`canvasStore`, `FlowCanvas`, `frameAssign`, `spawnGens`, `genFeature`) is untouched by the rewrite.
- **Characterization first, byte-for-byte** through P6.4 — with ONE logged, listed exception (H5: text→text/self/missing). P6.3b re-baselines in its own commit and lists the flipped cells.
- **Defaults UNCHANGED until P6.3b**: the manifests transcribe today's `defaultGenData` (videoGen born `omni-flash`/`frames`/`8`/`1`; imageGen `nano-banana-2`/`9:16`/`1`), and `DEFAULT_VIDEO_MODEL` stays `"veo-3-1"`.
- **Mode-gating stays a UI affordance** (`isConnectable`/`.ghost` in `VideoGenNode`); `edgeRules` stays mode-agnostic; the two "wrong-mode but valid" cells stay valid.
- **The registry never re-validates stored edges on load**; `migrations.ts` is untouched (`SCHEMA_VERSION` stays 4).
- **Handle CSS unchanged**: `dataType.color` is for docs/minimap only.
- **Money paths untouched** (`WIRE_MODEL`, `testMode`); P6.3b changes `DEFAULT_VIDEO_MODEL` only after your explicit answer (spec §0 item 5).
- **Commit format** `phase-6: <what> (<why>)`; every commit through the husky hook; gate = `bash scripts/verify.sh`.
- **Docs currency (I14):** chapter 05 §5.6/§5.17 → the registry + manifests, chapter 07 §7 recipe + item 20, chapter 17 (migration log, vocabulary, decisions), a new handbook page `node-types.md` (+ index, `plugins.md` node recipe, `command-catalog.md` 73), skills (`bcv-plugin-author` node-manifest recipe; the scaffold fixed), CHANGELOG.

## Decisions needing your go (veto any)

| # | Decision | Why |
| --- | --- | --- |
| H1 | `src/kernel/registry/` (`nodeTypes.ts`, `dataTypes.ts`, `index.ts`): `registerNodeType(manifest, hooks?)`, `registerDataType`, `getNodeType`, `portOf(type, handleId, direction)`, `connectionVerdict(source, target, targetHandle)` (type compatibility + capacity + system-port rejection + predicate + the annotation force-to-`note` case), `capacityConflicts`, `minimapColorFor(type, data)`, `describeNodeTypes(query?)`, `defaultsFor(type)`. Manifests are JSON; `predicate` and `resolveType` are **ids** resolved against functions registered beside the manifest. | The kernel may not hold app code in data; JSON manifests are what `nodes.describe`, the Docs Hub and plugins exchange. |
| H2 | Data types `image`, `video`, `media` (the union an asset's `out` port carries, resolved per node by `resolveType: { fromData: "kind" }` — a placeholder asset is born `kind:"video"` and validates as a video source until probed, exactly as today), `annotation`. Compatibility: equal ids, or a `media` port accepts `image`/`video`; colors from today's CSS (`#ff8a3c` for the three media types, `#f2c14e` for annotation) — docs/minimap only. | Pre-flight rows 8 and 13. |
| H3 | The port-id regex widens from camelCase to `^[a-z][a-zA-Z0-9-]*$` so the text node's real handle `note-out` is a valid manifest port. | Renaming the handle would need a `SCHEMA_VERSION` 5 migration of every saved note edge's `sourceHandle` for a cosmetic id. |
| H4 | The five non-text manifests get `{ id: "note", dataType: "annotation", direction: "in", capacity: "many" }`; text gets `note-out` (annotation, out); rule: an annotation source is valid on any node with an annotation-in port, and the built edge docks at `note`. `in` on `genImage`/`genVideo` is `system: true` (result edges only). | Pre-flight row 7; the Phase 1 `system` semantics. |
| H5 | **Text→text, text→self and text→missing-target are FIXED (rejected)** by the rewrite — today `buildEdgeForConnection`'s text branch skips validation, so `canvas.connect` (an agent call) could store a note edge that targets a `note` handle the text node does not render (a dangling edge). The forgiving drop in `FlowCanvas` already excludes self and is unchanged. The characterization snapshot records today's behaviour in P6.1 and is re-baselined for exactly these cells in the P6.4 commit, which lists them. | The spec says "decide reproduce-or-fix and log it"; reproducing a dangling edge on purpose is not a rule worth keeping. |
| H6 | `minimapColor` in manifests: `asset`/`genImage`/`genVideo` `{ fromData: "avgColor", fallback: "#4a4a55" }`, `imageGen` `"#a78bfa"`, `videoGen` and `text` `"#2dd4bf"` (text explicit, no more fall-through); an **unknown** type gets neutral `"#4a4a55"` (today it gets teal by fall-through). `FlowCanvas` derives `nodeTypes` from the registry through a component-name map (`{ AssetNode, GenImageNode, … }`) so React stays out of the kernel. | Pre-flight row 11; a plugin node should not look like a text note on the minimap. |
| H7 | `defaultGenData(kind)` reads the registry (`defaultsFor`), and the manifests' `defaults` are built from `models.ts` constants — today's values, so nothing changes until P6.3b. `newVideoFromMedia`'s hard-coded `"omni-flash"` stays (it deliberately picks the ingredient-capable model). | One source for "what a new generator carries" — the spec's "addGenNode and the manifest read the same constant". |
| H8 | `capacityConflicts(edge, edges) → { duplicate: boolean; evict: Edge[] }` in the registry — `duplicate` = the store's four-field match, `evict` = existing edges on a capacity-1 target port (frame slots). The five sites call it: `onConnect` uses `duplicate`; `onEdgeCreated` uses `evict` **still inside its microtask**; `setFrameUpload` uses `evict`; `assignFrame`/`assignFrameFromSpec` use `evict` and keep their `frameClone` delete cascade caller-side. Behaviour identical (`tests/videoGen.test.ts` slot replacement stays green unchanged). | Pre-flight row 6. |
| H9 | `nodes.describe { query? }` (agent-visible, `always`): the manifests' `agent` sections + port tables + data types, filtered by a substring on id/name/description; result schema in `schemas.ts`; a snapshot test; catalog 72 → 73. | P6.5 — the future gateway tool. |
| H10 | The characterization grid is generated: 7 source types (six + a missing node) × 7 target types × 7 handles (`ref`, `frameFirst`, `frameLast`, `in`, `out`, `note`, `null`) × 9 predicate variants (`videoModel` ∈ {undefined, veo-3-1, omni-flash} × `mode` ∈ {undefined, frames, ingredients}) for `isValidConnection` and `buildEdgeForConnection` (kind/slot/targetHandle/deletable/tone), plus self-loops and `refEdge`/`resultEdge` outputs — one `toMatchSnapshot()` per table (~3,300 verdict rows, stable-sorted, ids stripped). Asset sources appear as both `kind:"image"` and `kind:"video"`. | P6.1 exactly as the pre-flight sized it; snapshots make "byte-for-byte" a diff, not a claim. |
| H11 | New handbook page `docs/handbook/node-types.md` (the registry, the data types, the legal-connections table generated from the manifests, the "78 string switches stay hard-coded — a third-party node renders and connects but is invisible to piles/curation/displayable/Send-to-Library" honesty note); `plugins.md` gains the node-manifest recipe; the `bcv-plugin-author` scaffold is fixed (it emits a removed `trust` field and omits the required `namespace`). | P6 gate + pre-flight risks; the scaffold would fail `parsePluginManifest` today. |
| H12 | **P6.3b (ask-first — see the question below):** whichever model you pick, `DEFAULT_VIDEO_MODEL` changes in `models.ts`, `videoModelById` falls back **by id** to that constant (not `VIDEO_MODELS[1]`), the five fallback sites read the constant (`batchOps.ts` loses its literal), the manifests' `defaults` follow, a grep gate keeps the `"veo-3-1"` literal to the catalog + `WIRE_MODEL` (+ the `VideoModelId` union, the zod enum and the docs bridge, which name both ids by nature — listed as exemptions), and the characterization is re-baselined with the flipped cells listed in the commit. Until you answer, everything else ships with defaults unchanged. | Spec §0 item 5; the tier claim in v2 was inverted. |

## The question (money path — spec §0 item 5)

A video generator born without a model today **displays** Omni Flash but **runs** Veo 3.1 (two different defaults). One constant has to win:

- **`omni-flash`** — matches today's dock behaviour (every new generator *is* Omni Flash), enables video ingredients out of the box (`videoRefsAllowed` is Omni + Ingredients only), and is what the docs builder writes for "omni" lines. On the wire it is the **240-credit** tier — but only once `testMode` is deliberately turned off (it is on by default and forces the free Lite tier).
- **`veo-3-1`** — the **free** Lite tier on the wire even with `testMode` off; but new generators would be born Veo (a visible change from today), video ingredients would be illegal until the user picks Omni, and the docs builder's "omni" lines would still write omni-flash explicitly.

**My recommendation: `omni-flash`** — it is the behaviour users already see, and the credit risk is exactly what the Phase 7 confirm (FlowPilot settings, `testMode` off) is for. P6.3b waits for your word either way.

## File map

| Action | Path | Responsibility |
| --- | --- | --- |
| create | `tests/edgeRules.characterization.test.ts` (+ `tests/__snapshots__/`) | the generated grid + asymmetries + refEdge/resultEdge snapshots |
| modify | `src/kernel/protocol/manifests.ts` | `PortSpec.predicate?`, `PortSpec.resolveType?`, the widened port-id regex |
| create | `src/kernel/registry/nodeTypes.ts`, `dataTypes.ts`, `index.ts` | the registry (H1, H8) |
| create | `src/canvas/nodeManifests.ts`, `src/canvas/dataTypes.ts` | the six core manifests + four data types + the registered predicate/resolver, registered at module evaluation |
| modify | `src/canvas/edgeRules.ts` | internals over the registry; signatures identical |
| modify | `src/canvas/FlowCanvas.tsx` | `nodeTypes` + `minimapColor` from the registry (component-name map) |
| modify | `src/state/canvasStore.ts` (`defaultGenData`, `onConnect` duplicate), `src/gen/genFeature.ts` (`onEdgeCreated`, `setFrameUpload`), `src/canvas/frameAssign.ts` | `capacityConflicts`, `defaultsFor` |
| create | `src/commands/defs/nodes.ts` (+ registerCore line, `schemas.ts`) | `nodes.describe` |
| modify | `tests/history.test.ts` | the strengthened edge-deletion case |
| modify | `scripts/scaffold.mjs`, `.claude/skills/bcv-plugin-author/{SKILL.md,references/manifest.md}` | the node-manifest recipe; the scaffold emits a valid manifest |
| create/modify | docs: `docs/handbook/node-types.md` (new), `plugins.md`, `index.md`, `command-catalog.md`, `events.md` (none new), ch05/07/16/17, CHANGELOG | I14 |
| P6.3b (after your answer) | `src/gen/models.ts`, `src/gen/batchOps.ts`, `src/canvas/nodeManifests.ts`, `tests/*` re-baseline, `docs` | H12 |

## Tasks

1. **P6.1 characterization** — the generated grid, `toMatchSnapshot`, the asymmetry assertions (text→text buildable today; `ref` in frames mode and frame slots in ingredients mode valid). Commit.
2. **P6.2 + P6.3** — protocol additions; the registry; the four data types; the six manifests with today's defaults; `defaultGenData` over `defaultsFor`; registry unit tests (`tests/registry.test.ts`). Commit.
3. **P6.4** — `edgeRules` internals over the registry (H5 re-baseline listed); `nodeTypes`/`minimapColor` from the registry. Characterization green except the listed cells. Commit.
4. **P6.5** — `nodes.describe` + catalog + snapshot test. Commit.
5. **P6.6** — `capacityConflicts` + the five sites; `videoGen.test.ts` slot replacement unchanged-green. Commit.
6. **Gate items + docs** — `history.test.ts` strengthened; handbook/skills/scaffold/chapters/changelog. Commit.
7. **P6.3b** — after your answer. Commit that re-baselines and lists the flipped cells.

## Gate
`npm run check` per commit; `bash scripts/verify.sh` → `PASS: gate green`. Manual: a legal/illegal connection sweep (image→imageGen ref ✓, video→videoGen ref only on Omni+Ingredients ✓, note onto anything ✓, media into a result card ✗, note onto a note ✗ now), frame-slot replacement still replaces, the minimap colours unchanged, `nodes.describe` from the palette reads like a teaching card.
