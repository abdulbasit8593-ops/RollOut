# Invariants I1–I14 (verbatim from the conversion spec §1, v2.1 — the spec file itself was removed after the conversion completed 2026-08-31; this copy is now the authority, and git history keeps the original)

> How to check each one today: I1 `npm run dev` + Chrome smoke · I2 `npm run tauri dev` smoke · I3 `npx tsc --noEmit` (exit 0) · I4 `npx vitest run` (14 files / 103 tests after Phase 0; never fewer assertions) · I5 `tests/history.test.ts` + command tests from Phase 2 · I6 `grep -n "AUTOSAVE_MS\|s.id" src/state/controller.ts` · I7 `grep -n SCHEMA_VERSION src/types.ts` + migration tests · I8 `tests/flowEngine.test.ts` · I9 `grep -rn "<video" src --include=*.tsx` lists only CardMedia (the node shell's hover video: the media card since F2a, the generated results since F2b), Fullscreen, LibraryView (card + editor), DocsView sites · I10 `tests/projects.test.ts` (deleteProject cascade) · I11 `npx vitest run tests/mediaPlane.test.ts` + the Processes Media card flat across a tab-switch loop · I12/I13/I14 grep audits named in their phases.

## 1. Mission and invariants

**Mission.** A small kernel; everything else a plugin — including our own tabs. Every
action is a command; every change is an event; every piece of work is a run with a
guaranteed status; every plugin narrates to one Terminal, reports to one Processes tab,
and ships docs into one Docs Hub; media bytes exist once and travel as handles; users
install plugins (a theme, a node pack, a whole tab) without opening the source; agents
drive it all through MCP.

**Invariants — true after every phase:**

| # | Invariant | Check |
|---|---|---|
| I1 | Browser mode (`npm run dev`, `isTauri===false`) keeps working; kernel code is DOM-optional and Tauri-optional; desktop-only features feature-detect, never crash. | Chrome smoke |
| I2 | `npm run tauri dev` works: OS drop, Import picker, asset-protocol playback. | Tauri smoke |
| I3 | `npx tsc --noEmit` passes (after Phase 0) and stays passing. | gate |
| I4 | All vitest suites pass; assertions may move, never silently weaken. Vitest runs in Node — kernel modules need no DOM. | `npm test` |
| I5 | Undo semantics: one user action = one snapshot at the doorway; background hydration/status patches never snapshot. Known second step: a Run snapshots at `insertBatch` (genFeature.ts:169) and again at settle via `rearrange` (:840) — Undo after a Run undoes the rearrange first; the P2.1 double-snapshot guard must not fire on it. | `tests/history.test.ts` + command tests |
| I6 | Autosave: persisted-worthy canvas changes bump `rev`, and only they do (`rev` is derived from `contentDiff`, `src/state/contentRev.ts`; a selection, a measurement, a drag frame, an edge remap or a view move never bumps it); a 1.5 s debounced save (`AUTOSAVE_MS`), a viewport-only move (compared by value) saved 8 s after the last move and never while `useApp.interacting`; no save before a canvas is open (`s.id` gate). | `tests/canvasRev.test.ts`, `tests/controller.test.ts` + smoke |
| I7 | Existing IndexedDB data loads; every `CanvasDoc` change bumps `SCHEMA_VERSION` (11 today, `src/types.ts`) with migration + test. Load-time funnel semantics: a version mismatch ⇒ restamp + normalize, never reject. | migration tests |
| I8 | Generation works in both modes; placeholder is the test default, `flow` the app default; failures stay loud. | `tests/flowEngine.test.ts` |
| I9 | Performance rules hold: per surface at most one hover `<video>` (canvas `appStore.hover` slot; Library `hoveredId`; DocsView clip cards on local hover) + one editor + one fullscreen; bounded ingest queue; LOD flat rects below 0.28 zoom; every `<video>` mount site reports to the Phase 5 slot registry. | review + smoke |
| I10 | Project scoping: canvases + documents per project; library + prompts global; `deleteProject` cascade intact (`projectsStore.ts:130-157`). | `tests/projects.test.ts` (deleteProject cascade test added Phase 0, Task 4b) |
| I11 | **Media plane:** bytes are written once and referenced by key/handle everywhere; one object URL per key per session; disk media streams via the asset protocol and is never `fetch()`ed whole for display; events and commands carry handles, never Blobs; switching tabs performs zero media re-reads and zero re-probes. The standing exceptions are NAMED (rule 7): browser-mode session files copied into the Library, the Library preview's one `library.screenshot` scratch (one element, counted, revoked on the next shot), and graded thumbnails (an in-memory LRU). | `tests/mediaPlane.test.ts` (URL memoization + the tab-switch loop, probe-cache hit skips the decoder, references not copies, boot reads zero blobs, video slots) + `system.snapshot.media` |
| I12 | After Phase 2, ALL user-initiated mutations flow through `dispatch()`; no new user path bypasses it (the two legacy bypasses are fixed in Phase 2, not multiplied). Exempt by design and staying direct: `hydrateAsset`, status `updateNodeData`, layout `mutate({snapshot:false})`, `onNodesChange`/`setViewport` per pointer move, selection-only mutates (the Shift-click toggle in `src/canvas/flowHandlers.ts` `onNodeClick`, the pending-focus select in `FlowCanvas.tsx`, `LinesNav.tsx:22`), the `openMediaEditor.ts:94` stamp, and the pre-existing EngineChip `setEngineMode` toggle (`src/gen/EngineChip.tsx`; a confirmed command arrives with Phase 7). | grep audit |
| I13 | **Citizenship:** every log line, run, and error in the system is attributable — `pluginId` (and `nodeId`/`runId`/`commandId` where relevant) is stamped by the SDK, not by author diligence; the kernel guarantees baseline lifecycle status even if a plugin author does nothing. | Phase 7 tests |
| I14 | **Docs currency:** the Docs Hub, `docs/architecture/`, and `.claude/skills/` reflect reality at the end of every phase. | §0.1 checklist |

---


## 2. Invariants added by the canvas rebuild

| # | Invariant | Check |
|---|---|---|
| K | **One key owner per event:** every key event has ONE owner, and the owner depends on where the user is, never on who registered first. A key declared `route: "pointer"` (only plain Space, the canvas's pan hold) belongs to the surface under the pointer; every other key belongs to the active surface (the `[data-surface]` root of the last pointerdown or focusin; a tab change resets it to the tab's default). The walk is owner, its declared `extends`, the tab root, `app`; never a sibling. Only `src/shortcuts/router.ts` adds keydown / keyup listeners (the remaining ones are an allowlist that only shrinks) and only it calls stopImmediatePropagation; a plugin binds its keys through `ctx.surfaces` (namespaced, disposed with the plugin) and every modal pushes a key table (`useModal` / `ctx.surfaces.pushModal`) that pre-empts every surface below it. A binding whose run answers null is not consumed. Undo follows the active surface (`history.undo { surface? }`, `historyOf`). | `tests/keyRouter.gate.test.ts` (the listener grep), `tests/keyRouter.test.ts` (the routing cases), `tests/surfaces.registry.test.ts`, `tests/undoProviders.test.ts` |
