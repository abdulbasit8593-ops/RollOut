---
name: bcv-design-feature-pack-1
description: The design note for Feature Pack 1 — provider plugins, the Inspector panel, the non-destructive color pipeline, the Figma-style Navigator, dock-item contributions, and the Library-as-a-plugin conversion; restates the approved architecture in plain words.
---

# Feature Pack 1 — design note

This is the plain-words companion to the work order `docs/FEATURE_PACK_1_PROMPT.md`:
what we are building on top of the finished kernel/plugin platform, and the shape it
must have. The decisions here are **approved** — sessions implement them, they do not
relitigate them. Reference screenshots live in [refs/](refs/README.md) (see the README
there for what each shows and which are still to be saved).

**One inheritance note.** The work order says "inherit everything from
`docs/BCV_PLATFORM_PROMPT.md` §0". That file was removed when the platform conversion
completed (2026-08-31, post-completion cleanup — chapter 17 records it). Its §0 rules
live on, verbatim where it matters, in `CLAUDE.md` (the working agreements + the
"After Phase N" invariants) and `.claude/skills/bcv-kernel/references/` (the invariant
ledger I1–I14 and corner cases C1–C30). Those are what this pack inherits.

## The product principle

**What you see in the preview is what export will produce.** Every color effect that
can be expressed per-pixel is baked into one lookup table (a LUT — a 3D table that
maps every input color to an output color), and the same LUT drives both the live
preview and any future export. Only *spatial* effects (sharpen, clarity, vignette,
grain — effects that look at neighboring pixels) run as separate passes, and those are
documented as "near-identical" for export, with the reason. Parity is a property of
the design, not a promise.

## The five deliverables, in one paragraph each

**1. Providers (FP1-1).** Today's generation code mixes "how batches, result cards and
piles work" (provider-agnostic) with "how Google Flow is called" (provider-specific).
It splits into a **gen-kit** core plugin (the agnostic half + a `generationProviders`
registry + a factory that builds generator node types from a provider's declared
capabilities) and a **google-flow-nodes** plugin (the Google half: wire client, a
zod-validated `models.json` catalog, its settings including the dangerous test-mode
switch, its own Inspector section, its dock icons). The plugin has the *same shape* a
third-party provider would have — that is the point: Higgsfield or HeyGen become an
afternoon of work, not a fork. Node types are renamed `imageGen → flow.imageGen`,
`videoGen → flow.videoGen` (schema v6, aliases for one version), and a canvas whose
plugin is missing renders **placeholder nodes** that preserve everything (I20).

**2. Inspector (FP1-2).** One core right-dock panel replaces the preview panel. Two
tabs: **Edit** (trim + speed for video, then the Adjust tab strip) and **Details**
(the old metadata form, provenance for generated cards). Everything inside is an
`inspectorSections` *contribution* filtered by `appliesTo` — never a `type ===` branch.
The preview is a shared `MediaView`: edge to edge, `object-fit: contain`, no rounded
corners, no bezel (ref-01), one video slot, double-click for fullscreen.

**3. Color pipeline (FP1-3).** `AdjustSchema` (zod, every field described in eye terms,
with ranges/defaults/gradients) is the single source of truth. Parameters bake into a
33³ LUT (< 5 ms), one app-wide WebGL2 `GradeRenderer` applies it live plus the spatial
passes. Grading is **non-destructive**: parameters live on `node.data.adjust`, stored
bytes never change, graded thumbnails are an in-memory LRU only (I16). CapCut's
Basic + HSL tabs ship now; Curves/Color wheel/Mask/LUT-import/keyframes are reserved
slots, not built.

**4. Left dock + Navigator (FP1-4).** A Figma-style left dock (icon strip + one open
panel) behind a new `sidebarPanels` contribution point. The **Navigator** panel shows
the project's canvases (Pages) and the active canvas's nodes (Layers) as a searchable
tree — a memoized *derived view* over `canvasStore`, selection mirrored both ways,
result cards nested under their generator. Copy grows scopes: nodes / with upstream
workflow / with workflow + results.

**5. Dock items (FP1-5) and the Library plugin (FP1-6).** The bottom dock renders from
`NodeTypeManifest.ui.dock` contributions (zero hardcoded entries), and the Library
converts to a plugin using the new surfaces — closing the named SDK gaps on the way
(`ctx.project`, `ctx.databases.open`, `ctx.media.useUrl`, `ctx.inspector.registerSection`,
`ctx.sidebar.registerPanel`). Its clip editor is deleted in favor of the Inspector.

## The pack's rules (I15–I20, also in CLAUDE.md)

- **I15 — nothing provider-specific in core**: no file outside
  `src/plugins/google-flow-nodes/` may mention FlowPilot, `flowClient`, `flowConfig`,
  `WIRE_MODEL`, or Google model ids (grep-gated; the gate arms when FP1-1 lands).
- **I16 — non-destructive media**: trim/speed/grading are `node.data` parameters;
  bytes are never rewritten; graded thumbnails never touch the blob store.
- **I17 — one decoder, one renderer**: the Inspector preview, fullscreen, and grading
  share the single video slot; exactly one WebGL renderer instance exists.
- **I18 — every control is a command**: sliders, tabs, rename, trim, speed, navigator
  actions, copy scopes — all schema'd, `agentVisible`, in the drift-tested catalog.
- **I19 — gesture-level undo**: one drag = one snapshot; live values ride the
  no-snapshot patch path; the command commits on gesture end.
- **I20 — missing plugin ≠ broken canvas**: unknown node types render data-preserving
  placeholders; re-enabling the plugin restores them.

## Conventions every phase follows

Schema first (UI, commands, agent docs and tests all derive from the zod schemas —
ranges are never duplicated in UI code). Sections, not branches. One shared slider-row
component. One `displayName(node)` function everywhere a node is named. Performance
budgets are logged numbers (LUT bake ≤ 5 ms, preview frame ≤ 16 ms @1080p, navigator
selector ≤ 2 ms @500 nodes, graded-poster LRU ≤ 200). Commit style for the pack:
`fp1-N: <what> (<why>)`.
