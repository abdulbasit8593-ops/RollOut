# B-Roll Canvas — Feature Pack 1: Providers, Inspector, Color Grading, Navigator, Library plugin

> **What this is.** The phased work order for the first feature pack built ON the
> kernel/plugin platform (see `docs/BCV_PLATFORM_PROMPT.md` and `docs/handbook/`).
> Nothing here bypasses the platform: every new capability is a plugin, a
> contribution point, a command, or a section — never a hardcoded branch.
>
> **What it delivers.** (1) Generation nodes split into a provider-agnostic generation
> kit plus a `google-flow-nodes` provider plugin with a declarative models catalog, so
> Higgsfield/HeyGen providers can follow as separate plugins. (2) A core Inspector
> panel with an `inspectorSections` contribution point, Edit/Details tabs, a fixed
> preview surface, trim + speed, fullscreen by double-click. (3) A non-destructive,
> real-time color pipeline (CapCut Adjust: Basic + HSL tabs) with LUT baking so preview
> and future export match by construction. (4) A Figma-style left dock with a Navigator
> panel (canvases + nodes tree, search, multi-select, copy with/without workflow).
> (5) Dock-icon contributions for plugin nodes. (6) The Library converted to a plugin
> using the new surfaces.
>
> **How to use.** Place in `docs/`. Save the five reference screenshots into
> `docs/design/refs/` with the names in §1. One phase per Claude Code session, in
> order, using the kickoff in Appendix B.

---

## 0. Standing instructions (inherit everything from the platform prompt)

All of `docs/BCV_PLATFORM_PROMPT.md` §0 applies unchanged: ground truth is the code;
plan first; small commits `fp1-N: <what> (<why>)`; `npm run check` continuously;
never delete user data; money paths are ask-first. The autonomy mandate (§0.1 there)
applies: you keep `docs/architecture/`, `docs/handbook/`, the Docs Hub content,
`.claude/skills/` (run `scripts/sync-skills.mjs`), and the decision log in
`docs/architecture/17-kernel-and-plugins.md` current every phase without being asked.

**Read first, every session:** `CLAUDE.md`, `docs/handbook/index.md`,
`docs/handbook/plugins.md`, `docs/handbook/node-types.md`,
`docs/handbook/media-plane.md`, `docs/handbook/command-catalog.md`, and the phase's
own "Read first" list. Use the `bcv-plugin-author` skill's scaffold for every new
plugin.

**Ask-first additions for this pack:** any change to what `google-flow-nodes` sends on
the wire (the protections move into the plugin; the rule moves with them); adding a
dependency beyond those named here (`react-window` or equivalent virtualizer is
pre-approved if needed; nothing else); changing the color-pipeline math after its
reference tests are written (parity is a product principle, see §3.3).

**Product principle for this pack (write it into the handbook):** what the user sees
in the preview is what export will produce. Any effect that cannot be made identical
across preview and export must be documented as "near-identical" with the reason.

---

## 1. Reference screenshots (save to `docs/design/refs/`, described here so the spec is self-contained)

- `ref-01-preview-fit.png` — the current preview panel showing an image (an apple)
  inside a frame with **rounded corners and a visible bezel gap**. Requirement: no
  border radius, no bezel; the media fills the preview box edge to edge with
  `object-fit: contain` and a neutral background for letterboxing.
- `ref-02-details-form.png` — the current metadata form shown by default in the
  preview panel: PROMPT, PROJECT, CREATED, DESCRIPTION (textarea), CATEGORIES (input
  with +), TAGS (input with +), STARS (five), COLOR LABEL (eight swatches), then ID
  (`br_…` with copy), SIZE, VIDEO dimensions, LOCATIONS count. Requirement: this whole
  form moves to a **Details** tab; the default tab becomes **Edit** (trim/speed +
  color grading).
- `ref-03-capcut-basic.png` — CapCut's Adjust panel, **Basic** tab. Tab strip at top:
  Basic · HSL · Curves · Color wheel · Mask. Sections, each with an enable checkbox, a
  reset icon, and keyframe diamonds: Auto adjust (SKIP), Color match (SKIP), Color
  correction (SKIP), LUT (Name dropdown "None", Intensity 100, Protect skin tone toggle
  — SKIP the toggle; LUT UI DEFERRED, schema slot reserved), **Adjust** with three
  groups — Color: Temp (blue→yellow gradient slider), Tint (green→magenta),
  Saturation (gray→red); Lightness: Exposure, Contrast, Highlight, Shadow, Whites,
  Blacks, Brilliance; Effects: Sharpen, Clarity, Particles, Fade, Vignette. Every row:
  label, slider, numeric stepper (default 0), keyframe diamonds (RESERVED, not built).
  Color/Lightness sliders and Vignette are bipolar (centered); Sharpen, Clarity,
  Particles, Fade start at the left (unipolar).
- `ref-04-capcut-hsl.png` — the **HSL** tab: a "Basic" section header with checkbox
  and reset; an eyedropper button and eight color-range circles (red, orange, yellow,
  green, teal, blue, purple, magenta), the selected one highlighted; three sliders for
  the selected range: Hue (hue-shift gradient), Saturation, Brightness, each with a
  numeric stepper.
- `ref-05-figma-sidebar.png` — Figma's left sidebar: a narrow vertical **icon strip**
  (File, Assets, Tools, Variables, help at the bottom) and a **panel** with: a header
  (project name with chevron, subtitle), a **Pages** section (search icon, + icon,
  list of pages, active one highlighted), and a **Layers** section (a tree with
  expand chevrons, a type icon per row, names; grouped rows show children). Mapping:
  icon strip → our left-dock panel strip; Pages → the project's **canvases**;
  Layers → the **nodes** of the active canvas, with result cards nested under their
  generator.

---

## 2. Invariants for this pack (in addition to platform I1–I14)

| # | Invariant | Check |
|---|---|---|
| I15 | **Nothing provider-specific in core.** No file outside `src/plugins/google-flow-nodes/` may reference FlowPilot, `flowClient`, `flowConfig`, `WIRE_MODEL`, or Google model ids. | grep gate |
| I16 | **Non-destructive media.** Trim, speed, and grading are parameters on `node.data`; stored bytes are never modified; graded thumbnails are an in-memory cache, never written to the blob store. | code review + media stats |
| I17 | **One decoder, still.** The Inspector preview, fullscreen, and the grading renderer share the single video slot; the grading canvas adds zero decoders and there is exactly one WebGL renderer instance in the app. | `activeVideoSlots` stays ≤ 1 during preview; WebGL context count test |
| I18 | **Every new control is a command.** Sliders, tabs, rename, trim, speed, navigator actions, copy scopes — all dispatch registered, schema'd, `agentVisible` commands; the catalog drift test enumerates them. | command-catalog test |
| I19 | **Gesture-level undo.** One drag = one snapshot; intermediate values use the no-snapshot patch path; the command commits on gesture end. | `tests/inspector.undo.test.ts` |
| I20 | **Missing plugin ≠ broken canvas.** A canvas containing node types whose plugin is disabled/uninstalled renders placeholder nodes that preserve data and edges; re-enabling restores them. | `tests/unknownNodeType.test.ts` |

---

## 3. Architecture decisions for this pack (approved by the user; do not relitigate)

### 3.1 Provider split: generation kit + provider plugins

Today `genFeature.ts` mixes provider-agnostic logic (batches, result cards, piles,
curation, rearrange, run/queue plumbing, media-plane writes) with provider-specific
logic (wire payloads, polling, tiers, test mode, the Lite pin). The split:

- **`src/plugins/gen-kit/`** (core plugin, `trust:"core"`): everything
  provider-agnostic. Contributes result-card node types `genImage`/`genVideo`, the
  `gen.*` commands, the generator node UI shell (prompt, model picker, batch, aspect,
  frame slots, references), and the `generationProviders` registry.
- **`src/plugins/google-flow-nodes/`** (core plugin now; identical shape to a
  third-party plugin so Higgsfield/HeyGen can copy it): implements
  `GenerationProvider`, ships `models.json`, contributes node types `flow.imageGen`
  and `flow.videoGen` via the kit's factory, declares settings (base URL, project id,
  test mode, concurrency — the FlowPilot section moves here from Settings), contributes
  an Inspector section "Google Flow settings" for its nodes, dock icons, and docs.

```ts
// src/plugins/gen-kit/provider.ts  (the promoted FlowTransport seam)
export interface GenerationProvider {
  id: string;                 // "google-flow"
  label: string;
  models: ModelCatalog;       // validated models.json
  capabilities(modelId: string): ModelCapabilities;
  submit(req: GenRequest, signal: AbortSignal): Promise<{ jobId: string }>;
  poll(jobId: string, signal: AbortSignal): Promise<GenPollStatus>;
  download(jobId: string, signal: AbortSignal): Promise<Blob>;
  cancel?(jobId: string): Promise<void>;
}
export interface GenRequest {
  kind: "image" | "video"; modelId: string; prompt: string; aspect: string;
  durationSec?: number; refs: MediaHandle[]; frames?: { first?: MediaHandle; last?: MediaHandle };
  seed?: number; extras: Record<string, unknown>;   // provider section values
}
export interface ModelCapabilities {
  aspects: string[]; durations?: number[]; frames: { first: boolean; last: boolean };
  refs: { image: boolean; video: boolean; max: number }; maxBatch: number;
  extrasSchema?: ZodTypeAny;  // provider-specific settings rendered by its section
}
```

`models.json` entries: `{ id, wireId, kind, label, tier: "cheap"|"standard"|"premium",
testModeWireId?, capabilities }`, zod-validated at plugin load; a bad entry is a
terminal error naming the field, never a crash. The kit's model picker renders the
selected provider's catalog filtered by node kind; capabilities drive which ports and
controls appear. `nodes.describe` exposes models + capabilities to agents.

**Schema migration 5 → 6:** node `type` `imageGen` → `flow.imageGen`, `videoGen` →
`flow.videoGen`. The registry additionally accepts aliases for one version so a
half-migrated document cannot crash. Existing canvases keep every parameter.

### 3.2 Inspector: one core panel, contributed sections

A new core panel `inspector` in the right dock replaces the canvas preview panel and
(in FP1-6) the Library clip editor. Contribution point `inspectorSections`:

```ts
interface InspectorSectionSpec {
  id: string; tab: "edit" | "details"; order: number;
  appliesTo: { nodeTypes?: string[]; dataTypes?: ("image"|"video"|"media")[];
               predicate?: (node: NodeLike) => boolean };
  title: string; component: ComponentType<{ nodeId: string }>;
  enableToggle?: boolean;   // CapCut-style checkbox that bypasses the section
}
```
The Inspector filters the registry by the selected node, sorts by `order`, renders
inside a scrollable body. The **Edit** tab's grading area has its own sub-registry
`adjustTabs` (Basic, HSL now; Curves, Color wheel, Mask later) so future tabs are
contributions, not edits. Values live on `node.data` (`name`, `trim`, `speed`,
`adjust`, `extras`), persisted with the canvas, undoable, copied with the node.

### 3.3 Color pipeline: parameters → baked LUT → one renderer

- `src/media/grade/` (core module, DOM-free math + one WebGL2 renderer):
  `AdjustSchema` (zod; the single source of truth for ranges, defaults, agent docs),
  `bakeLut(params) → Float32Array (33³ RGB)`, `GradeRenderer` (WebGL2: source texture
  from `<video>`/`<img>` → 3D-LUT pass → spatial passes: clarity, sharpen, vignette,
  grain → output canvas), `renderGradedPoster(posterBlob, params) → Blob` (offscreen,
  for card thumbnails), and a stub `toExportFilterGraph(params)` interface with a
  documented TODO for the future ffmpeg `lut3d` + filter mapping.
- Everything expressible per-pixel is baked into the LUT (temp, tint, saturation,
  exposure, contrast, highlight/shadow/whites/blacks, brilliance, fade, HSL). Only
  spatial effects (sharpen, clarity, vignette, particles) run as separate passes and
  are documented "near-identical" for export. This is what makes preview = export a
  property of the design rather than a promise.
- WebGL2 is the target (WebView2 supports it). If unavailable (old browser in browser
  mode), the preview shows ungraded media with a visible "grading preview unavailable"
  notice — never a crash.
- Reserved, not built: LUT import/selection (schema slot `adjust.lut = { id: null,
  intensity: 100 }`), keyframes (schema shaped so a numeric param can later become a
  track), Curves, Color wheel, Mask.

### 3.4 Left dock + Navigator

A new left dock: a narrow icon strip (Figma-style) + one open panel, registered
through a new contribution point `sidebarPanels { id, title, icon, order,
component }`. Two panels ship: **Navigator** (first, default) and **Library** (second,
hosting the functions of today's left rail so nothing is lost). The Navigator is a
derived view over `canvasStore` (memoized selector, event-driven, never rescanning),
mirroring the canvas selection both ways.

### 3.5 Dock items

`NodeTypeManifest.ui.dock?: { icon, label, group, order }`. The bottom dock renders
from the registry; users can hide/reorder items in Settings. `google-flow-nodes`
declares dock icons for its two node types so the dock keeps working after the split.

### 3.6 Library becomes a plugin

`src/plugins/library/` using the new surfaces. The SDK gaps named in the platform
backlog are closed on the way: `ctx.project` (current project id + subscribe),
`ctx.databases.open(name, schema)`, a media URL hook exposed on the plugin surface, and
the Inspector as the shared player/editor. Content-addressed ids, sidecar manifests,
search grammar, export, and worker scanning stay untouched.

---

## 4. Global conventions for this pack

- **Schema first.** Every parameter set (`AdjustSchema`, `TrimSchema`, `SpeedSchema`,
  `ModelCatalogSchema`, provider `extrasSchema`) is a zod schema with `.describe()` on
  every field and explicit min/max/default. UI, commands, agent tools, docs, and tests
  all derive from these schemas — never duplicate ranges in UI code.
- **Sections, not branches.** Anything that varies by node type is an
  `inspectorSections` contribution with `appliesTo`, not a `type ===` check in the
  Inspector. (The existing ~65 `type ===` checks are backlog; do not add new ones.)
- **Derived names.** `displayName(node)`: `data.name` if set; else generator → first
  8 words of the prompt (ellipsis); result card → parent generator's display name +
  ` · n`; asset → filename; text → first line; empty generator → "Untitled image
  generator" / "Untitled video generator" rendered muted. One function, used by the
  Inspector header, the Navigator, fullscreen, and `graph.get`.
- **Slider rows** are one shared component: label, gradient track (per-parameter
  gradient from the schema's `ui.gradient`), thumb, numeric stepper, double-click
  label → reset, arrow keys ±1, Shift+arrows ±10, bipolar/unipolar from schema.
- **Performance budgets** are numbers, logged to Processes counters: LUT bake ≤ 5 ms
  (debounced 16 ms during drags); preview frame ≤ 16 ms at 1080p and ≤ 33 ms at 4K on
  the dev machine; Navigator selector recompute ≤ 2 ms for 500 nodes; graded-poster
  cache ≤ 200 entries (LRU, in memory).
- **Docs per plugin** (`docs/index.md`, Agent-Skills format) and handbook pages:
  `generation-providers.md`, `inspector.md`, `color-pipeline.md`, `navigator.md`,
  `sidebar-and-dock.md`. The `bcv-plugin-author` skill gains two recipes: "write a
  generation provider" and "add an Inspector section".

---

## Phase FP1-0 — Prepare (½ day)

1. Save the five screenshots to `docs/design/refs/` with the §1 names; create
   `docs/design/feature-pack-1.md` linking them and restating §3 in the guide's
   voice (this becomes the Docs Hub's design note for the pack).
2. Baseline: `npm run check`, `npm run build`, record test counts and the current
   media stats after a five-tab loop, and note them in the migration log.
3. Add the pack's invariants I15–I20 to `CLAUDE.md` in one short block.
4. Update `.claude/skills/bcv-kernel` with the pack's principles (schema first,
   sections not branches, gesture-level undo, one renderer).

**Gate:** refs present, design note in the Docs Hub, baseline logged.

---

## Phase FP1-1 — Generation kit + `google-flow-nodes` provider (4–6 days)

**Read first:** `docs/architecture/09-…`, `10-…`, `handbook/node-types.md`,
`handbook/plugins.md`, `src/gen/*`, the existing `FlowTransport` seam.

**1.1 Characterize before moving.** Write `tests/genFeature.characterization.test.ts`
capturing today's observable behavior in placeholder mode: batch of N creates N
result cards with result edges and correct layout; refs and frame slots are read
from edges; piles/curation/likes/rearrange mutate as documented in ch. 10; cancel
behavior from Phase 4. This is the safety net for the split.

**1.2 Create `gen-kit`.** Move provider-agnostic code from `src/gen/` into
`src/plugins/gen-kit/` (batches, result cards, piles, curation, rearrange, run/queue
plumbing, media-plane writes, `gen.*` commands). Add `provider.ts` (§3.1 interfaces),
`registry.ts` (`generationProviders`: register/list/get; a second registration with
the same id is a terminal error), and `createGeneratorNodeType(provider, kind)` — a
factory returning a `NodeTypeManifest` + components whose ports and controls derive
from `capabilities(selectedModel)`. The kit renders the model picker from
`provider.models` filtered by kind, grouped by tier, with the test-mode badge from the
provider.

**1.3 Create `google-flow-nodes`.** Move `flowClient`, `flowConfig`, `flowTypes`,
`models.ts` content, and the Lite pin into the plugin. Implement `GenerationProvider`
over the existing submit → poll (2.5 s) → download loop with `AbortSignal` threaded
exactly as today. `models.json` transcribes the current catalog with capabilities
(video: which models support first/last frames and video references — the
`videoRefsAllowed(model, mode)` rule becomes data; image: aspects, max batch).
Settings via manifest: `baseUrl`, `projectId`, `testMode` (dangerous: human-confirm,
credit warning text), `concurrency`. The plugin's Inspector section "Google Flow
settings" edits `data.extras["google-flow"]` per its `extrasSchema` (mode etc.). Dock
icons for both node types. Docs with the honest "references are not sent on the wire"
note carried over verbatim.

**1.4 Migration v6.** `SCHEMA_VERSION` 5 → 6: rewrite node types to `flow.*`; registry
aliases `imageGen→flow.imageGen`, `videoGen→flow.videoGen` for one version; migration
test on a v5 fixture with both node kinds, references, and frame edges.

**1.5 Missing-plugin placeholders (I20).** The canvas renders an `unknownNode`
placeholder for any type with no registered manifest: shows the type id, keeps
position/size/edges, is selectable/movable/deletable, and shows a "plugin not
enabled" hint linking to Settings → Plugins. Data is preserved byte-for-byte across
save/load. Test: disable `google-flow-nodes` in code → canvas with generators still
opens; re-enable → generators render normally.

**1.6 Wire everything back.** Bottom dock, `nodes.describe`, `graph.get` whitelists,
the command catalog, Studio's pool selector (uses `genVideo` result cards — unchanged
ids, verify), Documents' `canvasBuilder` (creates generators — must use the registered
`flow.*` types via the kit's factory, never string literals).

**Gate:** characterization test green against the split code; migration test green;
I15 grep gate (zero provider references outside the plugin); I20 test green; manual
placeholder-mode and flow-mode runs with cancel; dock shows the two icons; Docs Hub
shows both plugins' docs; `nodes.describe` lists models with capabilities. Handbook
`generation-providers.md` written with a "how to write the Higgsfield plugin in an
afternoon" walkthrough. Decision log updated.

---

## Phase FP1-2 — Inspector panel, preview surface, trim + speed, fullscreen (4–6 days)

**Read first:** `docs/architecture/06-…`, `08-…`, `11-…` (clip editor), the fullscreen
slot and hover slot code, `handbook/media-plane.md`.

**2.1 `MediaView`** (`src/media/MediaView.tsx`, shared by canvas Inspector, Library,
fullscreen): a fixed-aspect box with a neutral background, media rendered
`object-fit: contain`, **no border radius, no bezel** (ref-01). For video: URL from
the media plane, mounted through the single video slot, loops within `data.trim`,
`playbackRate = data.speed`. When `data.adjust` is non-default and WebGL2 is
available, the `GradeRenderer` (FP1-3) paints frames to an overlay canvas; until
FP1-3 lands, the overlay is a no-op. Duration for generated videos (currently
unprobed) is read from `loadedmetadata` on first mount and written to `data` via the
no-snapshot patch path.

**2.2 The `inspector` core panel** replaces the canvas preview panel. Header: display
name (editable inline → `node.rename`), segmented control **Edit | Details**, nothing
else (remove the fullscreen and copy buttons). Body: `min-height: 0` on the flex
chain, `overflow-y: auto` — write this into the component and into
`handbook/inspector.md` as the rule for any scrollable panel. Sections come from the
`inspectorSections` registry (§3.2). Register core sections:

- Edit / `trim-speed` (video only, order 0): a dual-handle range over the clip
  duration with in/out timecodes and numeric inputs; a speed slider 0.1×–8× with
  presets 0.5/1/2/4; both commit via `trim.set {nodeId, inSec, outSec}` and
  `speed.set {nodeId, speed}`. Preview reflects both live.
- Edit / `adjust` (all media, order 10): the tab strip host for `adjustTabs`
  (content in FP1-3; ship the strip with Basic/HSL placeholders that read "coming in
  the next phase" so the layout is real now).
- Details / `name-info` (all nodes, order 0): display name (override field), node
  type, created time, dimensions, size.
- Details / `provenance` (gen results, order 10): prompt, model, aspect, batch index,
  run link ("Show run" → Processes), "Re-run with same settings".
- Details / `library-meta` (temporary, order 20): the ref-02 form moved as-is for
  library-backed items; FP1-6 replaces it with the library plugin's own section.

**2.3 Commands (all `agentVisible`):** `node.rename {nodeId, name}` (undo:
boundary — rename finally joins undo), `trim.set`, `speed.set`, `inspector.setTab
{tab}`, `inspector.setAdjustTab {tab}`, `media.fullscreen {nodeId}`,
`media.exitFullscreen`.

**2.4 Fullscreen.** Double-click on `MediaView` → `media.fullscreen` using the
existing single fullscreen slot; the overlay reuses `MediaView` (grading included).
Exits: `Esc`, double-click, click on the backdrop, `F` (toggle; registered in the
keymap as rebindable; check for conflicts first). Left/Right arrows step through
sibling result cards of the same batch, else Navigator order.

**2.5 Gesture-level undo (I19).** Slider component contract: `onInput` → no-snapshot
patch (`updateNodeData`); `onCommit` (pointer-up / blur / Enter) → dispatch the
command with `undo:"boundary"`. Numeric stepper: each click commits. Test with the
`createCanvasStore()` factory: a 50-step drag yields exactly one `past` entry.

**Gate:** ref-01 fixed in canvas preview and Library preview (same component);
Details tab shows the ref-02 form; Edit tab shows trim/speed for video and the adjust
strip; panels scroll; double-click fullscreen with all four exits; `tests/inspector.*`
(section matching by `appliesTo` and order; undo gesture; rename undo round-trip;
trim/speed schema bounds). Media stats: five-tab loop flat, `activeVideoSlots ≤ 1`
while previewing. Handbook `inspector.md` written (contribution recipe + scroll rule).

---

## Phase FP1-3 — Color pipeline: Basic + HSL (6–9 days; the engineering core)

**Read first:** ref-03, ref-04, `handbook/media-plane.md`, `src/media/MediaView.tsx`.

**3.1 `AdjustSchema`** (`src/media/grade/schema.ts`), the single source of truth:

```ts
adjust: {
  enabled: boolean;                        // section checkbox (bypass)
  color:     { temp, tint, saturation }    // -100..100, default 0, bipolar
  lightness: { exposure, contrast, highlight, shadow, whites, blacks, brilliance }
  effects:   { sharpen, clarity, particles, fade: 0..100 (unipolar); vignette: -100..100 }
  hsl: { enabled: boolean;
         ranges: Record<"red"|"orange"|"yellow"|"green"|"teal"|"blue"|"purple"|"magenta",
                        { hue: -100..100; saturation: -100..100; brightness: -100..100 }> }
  lut: { id: string | null; intensity: 0..100 }  // RESERVED; no UI in this pack
}
```
Every field `.describe()`d with what the eye sees ("Temp: negative = cooler/blue,
positive = warmer/yellow"). `ui.gradient` metadata per field drives the slider
tracks (temp blue→yellow, tint green→magenta, saturation gray→red, HSL hue rainbow).
Defaults = identity. `isIdentity(params)` helper.

**3.2 Math + LUT baking** (`src/media/grade/bake.ts`, pure, DOM-free, unit-tested):
order of operations, documented in `handbook/color-pipeline.md` with the formulas:
exposure (stops) → white balance (temp/tint as channel gains) → contrast (pivot
0.5) → tone (highlight/shadow/whites/blacks as smooth region weights) → brilliance
(shadow lift + local-contrast approximation; document it as an approximation of
CapCut's) → saturation → HSL (per-range masks in hue space with soft edges, apply
hue rotate / sat / brightness) → fade (lift blacks toward gray). `bakeLut(params)`
samples a 33³ grid → `Float32Array`. Reference tests: identity params → identity LUT
(max error < 1e-6); exposure +100 is monotonic; saturation −100 yields gray for a
red input; HSL red-range hue shift leaves pure blue unchanged; bake time < 5 ms in
the test environment (log, don't fail on slow CI).

**3.3 `GradeRenderer`** (`src/media/grade/renderer.ts`, WebGL2, **one instance
app-wide**): programs: LUT pass (3D texture, trilinear), clarity (local contrast via
blurred-luma difference), sharpen (unsharp mask), vignette (radial falloff), particles
(hash-noise grain). Source texture uploaded per frame from `<video>` (rAF loop only
while playing/visible) or once from `<img>`. Handle `webglcontextlost`/`restored` by
rebuilding programs and textures. Expose `frameMs` and `bakeMs` to media stats and
the Processes tab. Budgets per §4.

**3.4 Sections.** `adjustTabs` registry gets **Basic** and **HSL**:
- Basic (ref-03): section header "Adjust" with enable checkbox + reset (resets the
  group); groups Color / Lightness / Effects using the shared slider row. Keyframe
  diamonds NOT rendered (reserved). Auto adjust / Color match / Color correction /
  Protect skin tone NOT built. LUT section hidden while `lut.id` catalog is empty.
- HSL (ref-04): header "Basic" with checkbox + reset; eyedropper (samples the
  preview pixel under the cursor and selects the nearest of the eight ranges — simple,
  no magic); eight range circles with the selected one highlighted; Hue / Saturation /
  Brightness sliders for the selected range.
- Tabs Curves / Color wheel / Mask: not registered (they will be contributions
  later); the strip renders only registered tabs.

**3.5 Commands:** `adjust.set {nodeId, patch}` (deep-partial of `AdjustSchema`,
validated; undo: boundary; commits on gesture end), `adjust.reset {nodeId,
group?}`, `adjust.setEnabled {nodeId, section, enabled}`, `adjust.copy {nodeId}` /
`adjust.paste {nodeIds}` (grade transfer between nodes — cheap and expected in a
grading tool). All `agentVisible`; `describe_command` shows every range from the
schema.

**3.6 Graded thumbnails.** On `adjust.set` commit, `renderGradedPoster` produces a
graded poster into an in-memory LRU (`posterKey + hash(adjust)`, ≤ 200 entries,
counted in media stats). Cards display the graded poster when present, else the plain
poster. Nothing is written to the blob store (I16). On load, thumbnails regenerate
lazily on first render.

**3.7 Export hook (interface only).** `toExportFilterGraph(params)` returns a typed
description `{ lut: Float32Array, spatial: [...] }` with a documented mapping to
ffmpeg (`lut3d`, `unsharp`, `vignette`, `noise`) — a stub with tests on shape only,
so the future export phase has its contract.

**Gate:** `tests/grade.bake.test.ts`, `tests/grade.schema.test.ts`,
`tests/grade.renderer.smoke.test.ts` (headless WebGL2 if available in the test env;
otherwise a program-compile test marked skipped with reason). Manual: grade a 1080p
video live at display rate; drag sliders → one undo step; graded thumbnails on cards;
WebGL context count stays 1 across tabs; five-tab loop still flat. Handbook
`color-pipeline.md` with formulas, order of operations, parity statement, and the
reserved-features list. Decision log: brilliance approximation, LUT size 33, HSL mask
widths.

---

## Phase FP1-4 — Left dock + Navigator (4–6 days)

**Read first:** ref-05, `docs/architecture/06-…` (dock and rails), `07-…` (clipboard),
`handbook/events.md`, Studio's pool selector as the derived-view pattern.

**4.1 `sidebarPanels` contribution + left dock.** Icon strip (28–36 px wide) +
panel (default 280 px, drag-resizable, width persisted per user), collapsible with a
keymap entry. Register **Navigator** (order 0) and **Library** (order 10, hosting the
functions of the current left rail: quick add to canvas, recent items). The old rail
component is deleted once its functions are inside the panel (grep-verified).

**4.2 Navigator layout (ref-05):**
- Header: project name with chevron (project switch → existing `project.*`
  commands), subtitle: active canvas name.
- **Canvases** section: search icon (filters canvases), + icon
  (`workspace.createCanvas`), list from `workspace.list`; active canvas highlighted;
  click → `workspace.switchCanvas`; right-click → rename / duplicate / delete
  (existing commands).
- **Nodes** section: a tree of the active canvas. Rows: type icon from the manifest
  (`ui.minimapColor`/icon), display name (§4 `displayName`), status dot for runs
  (queued/running/done/failed/cancelled), muted style for empty generators.
  Generators are expandable with their result cards nested; assets and text notes are
  flat. Order: canvas array order by default (stable), with a sort menu (name, type,
  created) later — not now.
- Search box above the tree: tokenized, case-insensitive, all-terms-match over prompt
  + display name + type + filename; matches highlighted; the tree shows matching rows
  with their ancestors expanded; `/` focuses search; `Esc` clears.
- Selection mirrors the canvas both ways: click selects + centers (`nav.focusNode`
  reusing `pendingFocus`); Ctrl-click toggles; Shift-click ranges; Up/Down move;
  Enter centers; Delete → `canvas.deleteSelection`. Selection made on the canvas
  highlights and scrolls the tree.
- Context menu: Reveal, Rename (inline → `node.rename`), Copy, Copy with workflow,
  Copy with workflow + results, Paste, Delete.

**4.3 Derived view.** `src/navigator/selector.ts`: memoized over `canvasStore`
(nodes, edges, selection) producing `{ rows, index }` where `index` is a precomputed
lowercase haystack per node; recompute on throttled `canvas.changed` and immediately
on selection change; budget ≤ 2 ms at 500 nodes (log). Virtualize the tree beyond ~200
rows (windowing; `react-window` pre-approved, or a small in-house windower — log the
decision).

**4.4 Copy scopes.** Extend `canvas.copySelection {scope: "nodes" | "upstream" |
"upstream+results"}` (default `nodes`): `upstream` = selection ∪ all ancestors via
reverse-edge BFS over `ref`/`link` edges and frame slots; `upstream+results` adds
result cards reachable via `result` edges. Paste stays the existing clipboard path
(ids regenerated, handles shared — bytes never copied). DECIDED BY DEFAULT: "copy with
workflow" in the UI = `upstream`; the third scope is exposed as a separate menu item.
The user may flip this.

**4.5 Commands (all `agentVisible`):** `nav.focusNode {nodeId}`, `nav.search
{query}` → `{nodeIds}` (a query, so agents can find nodes by prompt text),
`nav.select {nodeIds, mode:"replace"|"add"|"toggle"}`, `sidebar.setPanel {id}`,
`sidebar.toggle`, plus the extended `canvas.copySelection`.

**Gate:** `tests/navigator.selector.test.ts` (names, empty generators, search
tokens, ancestor expansion, budget log), `tests/copyScopes.test.ts` (BFS correctness
on a fixture with refs, frames, results; paste regenerates ids and shares handles).
Manual: 300-node canvas scrolls smoothly; search finds by mid-prompt words; selection
syncs both ways; the old rail's functions all work inside the Library panel. Handbook
`navigator.md` + `sidebar-and-dock.md`.

---

## Phase FP1-5 — Dock items contribution (1–2 days)

`NodeTypeManifest.ui.dock` per §3.5; the bottom dock renders from the registry
grouped by `group`; Settings → Canvas gains "Dock items" (show/hide, reorder,
persisted). `google-flow-nodes` and the kit's text/asset entries declare theirs; the
dock is otherwise empty of hardcoded entries (grep gate). Drag-out and click-to-add
behave exactly as today (characterize first: `tests/dock.characterization.test.ts`).

**Gate:** zero hardcoded dock entries; toggling a plugin removes/restores its icons
live; docs updated.

---

## Phase FP1-6 — Library as a plugin (5–8 days)

**Read first:** `docs/architecture/11-…` (all), `handbook/plugins.md`,
`handbook/workers.md`, the platform backlog entry for Library in chapter 17.

**6.1 Close the SDK gaps** in `PluginContext` (each with tests and handbook
entries): `ctx.project { current(): ProjectId | null; onChange(cb) }`;
`ctx.databases.open(name, { version, stores })` returning a thin IDB wrapper that is
automatically registered with factory reset; `ctx.media.useUrl(handle)` (the media
URL hook, exported for plugin React code); `ctx.inspector.registerSection(spec)`
(sugar over the contribution); `ctx.sidebar.registerPanel(spec)`.

**6.2 Move the Library** to `src/plugins/library/` as a core plugin: tab, store,
scanning (worker path unchanged), sidecar manifests, filters/search grammar, export,
canvas bridge. The clip editor is deleted; the Library tab's preview uses the
**Inspector** with `MediaView`, and the plugin contributes the Details section
`library-meta` (the ref-02 form: description, categories, tags, stars, color label,
id/size/dimensions/locations) with `appliesTo` = library-backed items. The temporary
core `library-meta` section from FP1-2 is removed.

**6.3 Keep every behavior.** Characterize first
(`tests/library.characterization.test.ts` over scanning, ids, filters, export). The
Library panel in the left dock (FP1-4) and the Library tab are two views of the same
plugin store. Posters use `ctx.media.useUrl`.

**Gate:** all library tests green; grep: nothing in core imports `src/plugins/library`
(only the registry knows it); disabling the plugin hides the tab and the sidebar panel
without errors; Docs Hub shows the library docs; the tab-switch media test still
flat. Backlog entry in chapter 17 closed with the list of closed SDK gaps; the
remaining unconverted slices (Documents, Canvas) re-listed with their coupling.

---

## Corner-case ledger for this pack (check every phase)

**F1 Type rename.** After v6, any string literal `"imageGen"`/`"videoGen"` in code
is a bug; grep gate. Aliases exist for one version only.
**F2 Unknown node types** render placeholders, never crash; edges to placeholders are
kept; deleting a placeholder is a normal delete.
**F3 Gesture undo.** Slider `onInput` never dispatches; only `onCommit` does. A
stepper click is a commit. Keyboard arrow holds commit on key-up.
**F4 One renderer, one decoder.** The grade renderer is a singleton; the preview and
fullscreen never both hold a `<video>`; WebGL context count is asserted in a test.
**F5 Context loss.** Rebuild on `webglcontextrestored`; never leave a black preview
without the "grading preview unavailable" notice.
**F6 Frame upload cost.** Only upload video frames while playing and visible; pause
the rAF loop when the Inspector is hidden or the tab is not the canvas.
**F7 Graded thumbnails** live in memory only; LRU bounded; counted; never in the
blob store (I16, media rule 7).
**F8 Trim on unprobed durations.** Read `loadedmetadata` once; store via the
no-snapshot path; trim UI disabled until duration is known.
**F9 Speed and audio.** `playbackRate` above ~4× may mute audio in WebView2; say so
in the section tooltip; export handles it later.
**F10 Search cost.** Haystacks are precomputed in the selector; the search box is
debounced 60 ms; never regex-escape at keystroke time without a cache.
**F11 Copy scopes and handles.** BFS must not follow `note` edges; paste never copies
bytes; cross-canvas paste relies on posters being shared (media rule + C13).
**F12 Keymap conflicts.** `F`, `/`, arrows, Delete inside the Navigator and fullscreen
are scoped (focus-aware) and rebindable; check the keymap registry before assigning.
**F13 Provider settings** live in `data.extras[providerId]` and are validated by the
provider's `extrasSchema`; unknown keys are preserved, not dropped.
**F14 Test mode moves with the plugin;** the human-confirm dialog and credit text
move with it; the ask-first rule follows.
**F15 Documents' canvasBuilder** must create generators through the kit factory's
registered type ids, never literals; it must keep stamping `lineId`/`markId`.
**F16 Studio pool** keys on result-card types (`genVideo`) and asset kind — unchanged
by the split; verify with its test.
**F17 Agent docs.** Every new command's description says what the eye sees, not what
the code does ("Temp: negative cools the image toward blue").
**F18 Library conversion order.** Never update the old clip editor; it is deleted in
FP1-6 and replaced by the Inspector — that is why FP1-2 comes first.

---

## Verification protocol (every phase)

1. `npm run check`; `npm run build`.
2. Chrome smoke: generate (placeholder) → select result → Edit tab (trim/speed,
   adjust) → drag a slider → undo once → Details tab → double-click fullscreen → Esc →
   Navigator search by a prompt word → copy with workflow → paste → five-tab loop with
   media stats flat.
3. Tauri smoke when Rust/platform or fullscreen/keymap touched.
4. Phase grep gates and budget logs (bake ms, frame ms, selector ms).
5. §0 autonomy checklist: architecture chapters, handbook, plugin docs, Docs Hub,
   skills (sync), decision log, CLAUDE.md.

---

## Appendix A — Decisions taken by default (flip by telling Claude Code)

- "Copy with workflow" = upstream inputs + selected nodes; results via a separate item.
- The library quick-access rail survives as the second left-dock panel.
- Color pipeline targets WebGL2 now; WebGPU is a future renderer behind the same
  `GradeRenderer` interface.
- Result cards nest under their generator in the Navigator; other categories later.
- Keyframe UI, LUT import/selection, Curves, Color wheel, Mask, and export are
  reserved (schema/interfaces exist, no UI).

## Appendix B — Session kickoff (paste to start each session)

```text
We are executing docs/FEATURE_PACK_1_PROMPT.md, Phase FP1-<N>: <title>, on top of the
platform described in docs/BCV_PLATFORM_PROMPT.md and docs/handbook/.
1) Read CLAUDE.md, this phase, its "Read first" list, the pack invariants I15–I20 and
   ledger items F1–F18 it cites. Re-verify guide claims by grep.
2) Post your plan (files, tests, risks, invariants in play) and wait for go.
3) Implement in small commits, `npm run check` continuously, budgets logged.
4) Finish with gate evidence, the docs/skills updates, and anything deferred with a
   reason. Do not start the next phase. Ask only for the ask-first list.
```

## Appendix C — Sequencing and effort

| Phase | Delivers | Effort |
|---|---|---|
| FP1-0 | Refs, design note, baseline | ½ d |
| FP1-1 | gen-kit + google-flow-nodes + models.json + v6 + placeholders | 4–6 d |
| FP1-2 | Inspector, sections, MediaView fit, trim/speed, fullscreen, rename | 4–6 d |
| FP1-3 | Color pipeline: schema, LUT bake, renderer, Basic + HSL, thumbnails | 6–9 d |
| FP1-4 | Left dock, Navigator, copy scopes | 4–6 d |
| FP1-5 | Dock items contribution | 1–2 d |
| FP1-6 | Library as a plugin, SDK gaps closed | 5–8 d |

After this pack, the next providers (Higgsfield, HeyGen) are afternoons, the next
Adjust tabs (Curves, Color wheel, Mask) are contributions, and Studio's timeline
inherits trim, speed, and grading from the same schemas.
