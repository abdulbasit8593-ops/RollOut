# FP1-2 — Inspector panel, MediaView, trim + speed, fullscreen: implementation plan

> Working plan (session continuity). Spec: `docs/FEATURE_PACK_1_PROMPT.md` §3.2 + Phase
> FP1-2 + §4 conventions. Ground truth for every claim below: a three-reader harvest
> (panels/fullscreen · library/media · commands/tests) of the code on 2026-09-05.
> **Status: COMPLETE (2026-09-05) — tasks 1–5 committed (a5943eb foundations · 640fcc2
> registries · ae8e372 commands · 7e79bef MediaView + fullscreen · d126b21 the panel), the docs
> round (21785bd) and the three-lens review's fixes (the final `fp1-2:` commit); gate green
> 73 files / 599 tests, verify.sh + build green. ch17's FP1-2 section is the as-built record
> (review paragraph + fourteen decision rows); the decisions below all held. One as-built delta
> beyond them: `isDisplayable` became manifest-driven in the review round (media by
> `mediaTypeOf` + a ready status), so a plugin's media node gets fullscreen too.**

## Harvest facts that shape the plan (the spec did not know these)

- **There is no canvas preview panel component.** The right-of-canvas preview is the
  LIBRARY clip editor (`LibraryEditor` → `Editor`, `src/library/LibraryView.tsx:850-1316`)
  mounted in the canvas stage (`BrollCanvasApp.tsx:102`) and opened by node
  double-click through `src/canvas/openMediaEditor.ts` (which also LIBRARIFIES the node:
  ingests it, stamps `libraryItemId`). It reads the library store's `editingId`, never
  the canvas selection. "Replacing the canvas preview panel" therefore means: drop that
  canvas mount + the double-click door; the Library tab and the Documents embed keep
  their own editor untouched (F18).
- The editor already has trim/speed prior art: `ClipEdit { inSec, outSec, speed }` on
  library items, a rAF loop that wraps at `outSec`, `playbackRate = speed`, a 350 ms
  debounced commit, keyboard nudges. The Timeline's waveform peaks are keyed by LIBRARY
  item id (`getPeaks(itemId, …)`) — not reusable for canvas nodes as-is.
- Right-dock panels: `registerPanel({ id, slot: "canvas-right", component, pluginId })`
  (`src/kernel/registry/ui.ts:108`), rendered by `PluginPanels` in insertion order
  (`BrollCanvasApp.tsx:108`); the Terminal is the only occupant. Core code may register a
  panel directly (the core tabs do the same with `registerTab`).
- Fullscreen: `appStore.fullscreen = { kind, src, name?, libraryItemId?, loop?, onEnded?,
  onError? } | null` (function fields — not command-serializable); `FullscreenOverlay`
  (`src/media/Fullscreen.tsx`) holds the ONE fullscreen `<video>` slot, closes on Esc /
  backdrop; Studio plays sequences through it with `loop:false` + `onEnded`.
- Keymap: **`F` is taken twice** — `view.fitAll` (`keymap.ts:64`, plain f) and the
  rebindable `editor.screenshot` (default "F"). Left/Right are `editor.seekBackFrames` /
  `editor.seekFwdFrames` defaults (used inside the editor + fullscreen).
- Selection: no `selectedIds` — `node.selected` on each node; the single-node selector
  pattern is `useCanvas(s => s.nodes.filter(n => n.selected))`.
- Video slots: `useVideoSlot(surface, active)`; `tests/mediaPlane.test.ts:173-176` names
  every `<video>`-mounting file and pins `LibraryView.tsx` at exactly 2 calls.
- Undo: `tests/coreCommands.test.ts:128-133` asserts NO command is `undo:"boundary"` —
  handlers snapshot themselves (`internal`). `updateNodeData` never snapshots;
  `createCanvasStore()` exists (`canvasStore.ts:128`); node drags snapshot once at
  `onNodeDragStart`.
- Names: `name` exists on cards/assets, NOT on generators/text; no `displayName` helper;
  `resultName()` is module-private in gen-kit. Generated videos are UNPROBED
  (`probeCache.meta` answers null for blob handles; `GenVideoData.durationSec` is the
  REQUESTED length).
- `graph.get` whitelist is per type (`src/commands/graphView.ts:9-18`);
  `tests/graphView.test.ts:40` deep-equals a whole compact node.
- Roster: `EXPECTED` = 95 names (set equality), catalog count line `_95 commands.`;
  `commandCatalog.test` needs every name in backticks.
- `contributes` in `PluginManifestSchema` is a `strictObject` — a new contribution key
  must be declared there; `ctx.settingsSections.add` (host.ts:229) is the wiring template.

## Decisions (logged in ch17 at the end)

1. **Live edits go through a transient override, not the store.** Slider `onInput`
   writes `useLiveEdit` (`{ nodeId, trim?, speed? }`) that MediaView reads on top of node
   data; `onCommit` dispatches `trim.set` / `speed.set`, whose handlers snapshot once and
   write the store; the override clears. A 50-step drag = 0 past entries + 1 on commit,
   and undo restores the PRE-gesture value (a live `updateNodeData` + a snapshot at commit
   would capture the post-drag state and undo would be a no-op). The spec's I19 intent is
   met exactly; its literal "updateNodeData" wording is not followed for this reason.
2. Commands use `undo: "internal"` + handler snapshots (the repo forbids "boundary").
3. Fullscreen toggle key: rebindable `media.fullscreen` KEY_ACTION, default **Shift+F**
   (`F` conflicts, see facts). Inside the overlay Esc / backdrop click / double-click /
   the same combo close it.
4. In node-fullscreen, Left/Right step through sibling result cards of the same batch
   (else displayable canvas order — the Navigator arrives in FP1-4); the frame-step
   `editor.*` defaults on the same keys yield there.
5. `SCHEMA_VERSION` 6 → 7, stamp-only (declares `name` on every node, `trim`, `speed`,
   `mediaDurationSec`); the v6 aliases STAY — "one version" means one release cycle.
6. The probed duration is written to `data.mediaDurationSec`; `durationSec` keeps meaning
   "requested" for generated clips (gen.rerun reads it).
7. The Inspector is a CORE panel (`registerPanel`, pluginId core) registered at module
   evaluation from `src/inspector/register.ts` (imported by hostWiring) — before plugins,
   so it sits left of the Terminal.
8. Node double-click → `media.fullscreen` (was: the Library editor). The canvas mount of
   `LibraryEditor` and `openMediaEditor` go; "Send to Library" in the Details tab covers
   librarifying (videos, via the existing bridge; images have no bridge — logged).
9. `appliesTo.dataTypes` is manifest-driven: the node's NON-system out port, resolved
   through `resolvePortType` (asset by `data.kind`, genImage image, genVideo video;
   generators' out ports are system → they are not media).
10. `adjustTabs` is a core-registered registry this phase (no ctx member — FP1-3's tabs
    are core); `enableToggle` is accepted in the spec and rendered in FP1-3 with
    `adjust.setEnabled`.
11. `canvas.renameNode` keeps its name and delegates to `node.rename`'s helper (undoable
    now; catalog row updated).
12. MediaView YIELDS its `<video>` (poster only) while a hover preview or the fullscreen
    overlay holds a slot — `activeVideoSlots ≤ 1` while previewing.
13. Trim range: a waveform-less `RangeDual` (two thumbs, in/out timecodes, numeric inputs).

## Tasks (each ends gate-green, one commit each, `fp1-2:` prefix)

1. **Schema + types + v7 + displayName + graph.get.** `src/media/editSchema.ts`
   (`TrimSchema`, `SpeedSchema`, `SPEED_PRESETS`, `SPEED_MIN/MAX`, helpers); `types.ts`
   (`name?` on GenNodeData/TextNodeData, `trim?`/`speed?`/`mediaDurationSec?` on
   GenVideoData/AssetNodeData, SCHEMA_VERSION 7); migrations history + stamp-only test;
   `src/canvas/displayName.ts` (§4 rules, `{ text, derived }`); graph.get whitelist +
   `displayName` on compact nodes (schema + test fixture). Tests: `tests/displayName.test.ts`,
   migrations, graphView.
2. **Registries + SDK.** `src/kernel/registry/inspectorSections.ts` (sections + adjustTabs,
   `sectionsFor(node, tab)`, `mediaTypeOf(node)`), manifest `contributes.inspectorSections`,
   `ctx.inspectorSections.add`, host wiring. Tests: `tests/inspectorSections.test.ts`.
3. **Commands + live-edit store.** `src/commands/defs/inspector.ts`: `node.rename`,
   `trim.set`, `speed.set`, `inspector.setTab`, `inspector.setAdjustTab`,
   `media.fullscreen`, `media.exitFullscreen`; appStore `inspectorTab`/`adjustTab`/
   `inspectorOpen` + `fullscreen` gains the `{ nodeId }` shape; `src/inspector/liveEdit.ts`;
   EXPECTED + catalog (102). Tests: `tests/inspectorCommands.test.ts` (schema bounds,
   video-only, rename undo round-trip + twin, the I19 gesture test on `createCanvasStore()`).
4. **MediaView + fullscreen.** `src/media/MediaView.tsx`; `FullscreenOverlay` node mode
   (MediaView, exits, sibling stepping); keymap `media.fullscreen` (Shift+F);
   `useShortcuts` toggle; FlowCanvas double-click → `media.fullscreen`; card `fs-btn`s
   route through the command; remove the canvas `LibraryEditor` mount + `openMediaEditor`;
   mediaPlane test file list.
5. **The panel + core sections.** `src/inspector/InspectorPanel.tsx` (header: inline
   rename + Edit|Details; body `min-height:0; overflow-y:auto`; empty states; resize;
   ToolsRail toggle), `SliderRow.tsx` (§4 contract), `RangeDual.tsx`, sections
   `trimSpeed.tsx`, `adjust.tsx` (strip host + Basic/HSL placeholders), `nameInfo.tsx`,
   `provenance.tsx`, `libraryMeta.tsx` (ref-02 form moved: description/categories/tags/
   stars/color/facts + "Send to Library"); CSS (tokens only); `register.ts`.
6. **Docs + review + gates.** `docs/handbook/inspector.md`, handbook index row,
   plugins.md contribution row, node-types.md pointer, catalog rows + count, CHANGELOG,
   ch17 FP1-2 section + decisions + vocabulary, CLAUDE.md "After FP1-2", bcv-plugin-author
   recipe "add an Inspector section", `.claude/skills/bcv-kernel` I17/I19 notes;
   three-lens review; `verify.sh` + build; report with manual smokes.

## Invariants in play

I17 (one decoder — MediaView yields; `activeVideoSlots ≤ 1`), I18 (every control a
command — all seven `agentVisible`), I19 (one drag = one snapshot — the override design),
platform I5 (no double snapshot), F18 (the old clip editor is never updated — only its
canvas mount is removed and `ChipEditor` is exported for reuse), the Phase-2 dispatch rule.
