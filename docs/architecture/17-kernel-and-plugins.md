# Chapter 17 — Kernel and plugins: migration log and decision log

> This chapter is written incrementally by every phase of [docs/BCV_PLATFORM_PROMPT.md](../BCV_PLATFORM_PROMPT.md).
> **Migration log** = what changed in the tree and in persisted data, phase by phase.
> **Decision log** = every autonomous decision: date · decision · why · alternatives rejected.
> The pre-flight verification that shaped Phase 0 is [docs/BCV_PREFLIGHT.md](../BCV_PREFLIGHT.md).

## Migration log

### Phase 0 — Stabilize, de-ClipPilot, bootstrap self-management (2026-08-28)

- Repository initialized (`git init -b main`, repo-local identity, `core.autocrlf=false`); baseline commit taken before any change. `*.code-workspace` added to `.gitignore`; `a.json` (a sample document-line export cited by chapters 02/03/12) is committed as-is.
- `npm run check` (= `tsc --noEmit && vitest run`) added to `package.json` before any deletion so the standing instruction "run check continuously" held from the first edit.
- Deleted 13 unmounted component files: `canvas/NodeEditor.tsx`, `docs/SourceEditor.tsx`, `preview/PlayerModal.tsx` (these three broke `tsc` with 7 errors), `panels/LeftPanel.tsx`, `panels/RightPanel.tsx`, `preview/HoverPreview.tsx`, `canvas/GalleryDock.tsx`, `gallery/GalleryView.tsx`, `terminal/TerminalDrawer.tsx`, `canvas/nodes/GenNode.tsx`, `canvas/nodes/PlusButton.tsx`, `docs/FrameGallery.tsx`, `docs/MediaPreview.tsx`; plus `gallery/galleryMedia.ts` (only importers were GalleryDock/GalleryView) and `gen/imageGenFeature.ts` + `tests/imageGenFeature.test.ts` (zero prod importers; its 5 test cases were verbatim duplicates of `tests/genFeature.test.ts`). The `src/panels/` folder is gone.
- `assignFrame`, `assignFrameFromSpec`, `FrameSpec` moved verbatim from `LeftPanel.tsx` to `src/canvas/frameAssign.ts`; importers re-pointed (`FlowCanvas.tsx`, `ToolsRail.tsx`, `spawnGens.ts`, `tests/batchOps.test.ts`).
- `src/preview/displayable.ts` reduced to `isDisplayable` (`useDisplayable`, `Displayable`, `spatialOrder` had no live importers).
- `appStore` lost `galleryDockOpen`, `leftOpen`, `rightOpen`, `inspectorNodeId`, `rightTab` and the actions `openInspector`, `setInspectorNode`, `setRightTab`, `toggleLeft`, `toggleRight`, `setGalleryDockOpen`; `HoverTarget` is `{ nodeId }`; the dead `"gallery"` member left the `view` union. Live touches removed with them: FlowCanvas `onPaneClick` + `rf-right-open`/`rf-left-open` classes, the keymap Esc `rightOpen` branch, two CSS rules.
- The "Make available globally" context-menu item was removed from `FlowCanvas.tsx`; `useGallery.publish` is marked DEPRECATED (no UI caller remains; `galleryStore.ts` stays because a test imports `canvasImages`).
- 69 orphan CSS rules removed from `styles.css` (`.gdock*`, `.gallery-*`, `.gen-node/.gen-head/.gen-well/.gen-foot/.gen-run/.gen-chips`, `.plus-btn*`, `.panel-edge-tab*`, `.fg-*`, `.fd-*`, `.node-editor …`); 2228 → 2067 lines. Orphans that share a name with live rules were deliberately left (`.plus-wrap`, `.plus-menu`, `.fd-hole`, `.gcard-*`, `.se-*`, `.mp-overlay`, `.ne-note`) — chapter 15 lists them for the Phase 7 token pass.
- ClipPilot / merge-contract wording removed from `main.tsx`, `BrollCanvasApp.tsx`, `storage/storage.ts`, `storage/migrations.ts` (header now describes the real stamp-and-normalize behaviour), `types.ts` (`contentHash` comment), `README.md`, and this guide (dangling links to the already-deleted `MERGE_CONTRACT.md` / `CODE_TOUR.md` / `LIBRARY_FORMAT.md` removed).
- `tests/projects.test.ts` gained a characterization test for the `deleteProject` cascade (invariant I10 had no test). Test count 107 → 103 (14 files).
- Added: `CLAUDE.md`, `.claude/skills/{bcv-kernel,bcv-plugin-author,bcv-docs,bcv-verify}`, `scripts/scaffold.mjs`, `scripts/verify.sh`, husky pre-commit hook running `npm run check`, `CHANGELOG.md`, this chapter.
- Persisted data: unchanged. `SCHEMA_VERSION` stays 2. No IndexedDB database or key was touched.

### Phase 1 — The protocol package (2026-08-29)

- `zod@^4` (4.5.1) added — the first runtime schema dependency.
- `src/kernel/protocol/` created: `ids.ts` (re-exported `newId`, `ID_PREFIXES` cmd/run/evt/plg), `errors.ts` (`KernelError`, duck-typed `toKernelError`, `isKernelErrorLike`), `status.ts` (`RunStatus` ×6, `LEGAL_TRANSITIONS`, `assertTransition`, `isTerminal`, `GEN_STATUS_TO_RUN_STATUS` ×5, `runStatusFromCard`), `events.ts` (`EVENT_NAMES` ×21, `EventCtx`, `EventEnvelope`, `makeEvent`, `assertPayloadSerializable`), `media.ts` (`MediaHandle` blob/file/ephemeral, `MediaMeta`, `handleId`), `commands.ts` (`CommandSpec`, `CommandInvocation`, `CommandResult`, zod envelopes, `assertCommandName`), `manifests.ts` (zod schemas for data types, ports, node types, settings, docs, plugins; `parsePluginManifest`), `index.ts` barrel. No React/DOM/Tauri/store imports — enforced by `tests/kernelImports.test.ts` (reads the sources through Vite's raw glob; type-only imports are ignored).
- **Persisted shape:** `GenStatus` gained `"cancelled"`; `SCHEMA_VERSION` 2 → 3. The existing unconditional stamp branch in `migrations.ts` IS the migration (stamp-only, no data rewrite). `tests/migrations.test.ts` is the first real schema test set (v2 + cancelled card → 3 untouched; v1 and v99 load without throwing; the Interrupted rule unchanged). A v3 doc opened by an older build is silently stamped back to 2 — acceptable for a single-user desktop app.
- `canvasBuilder.upsertCanvas` now loads stored canvases through `migrateDoc` (the same funnel `openCanvas` uses) before reconciling and re-saving.
- `src/canvas/nodes/genStatus.ts`: pure `genStatusPresentation(status, error?)`; both result cards branch on it — `queued`/`generating`/`cancelled` share the calm gray look (`cancelled` adds `.gencancel` and a slash icon), `failed` stays red, `ready` is the media. Nothing produces `"cancelled"` until Phase 4 wires `run.cancel`.
- `docs/handbook/` skeleton: `index`, `commands`, `events`, `runs-and-processes`, `media-plane` (stub), `plugins` (stub), `errors` — all with Agent-Skills frontmatter.
- Tests: 14 files / 103 → 18 files / 132.

## Vocabulary (Phase 1)

| Name | File | One line |
| --- | --- | --- |
| `newId`, `ID_PREFIXES` | `protocol/ids.ts` | the app's id factory + the kernel's prefixes (`cmd`, `run`, `evt`, `plg`) |
| `KernelError`, `toKernelError`, `isKernelErrorLike` | `protocol/errors.ts` | `{ code, message, detail? }`; message never carries the code; anything with a string `code` is adopted |
| `RunStatus`, `LEGAL_TRANSITIONS`, `assertTransition`, `isTerminal` | `protocol/status.ts` | queued → running → done \| failed \| cancelled \| interrupted (queued may also go straight to cancelled/failed) |
| `GEN_STATUS_TO_RUN_STATUS`, `runStatusFromCard` | `protocol/status.ts` | card words → run status; `interrupted` derived from the `Interrupted` error text |
| `EVENT_NAMES`, `EventCtx`, `EventEnvelope`, `makeEvent`, `assertPayloadSerializable` | `protocol/events.ts` | the catalog + the no-bytes rule |
| `MediaHandle`, `MediaMeta`, `handleId` | `protocol/media.ts` | how media is referred to without moving bytes; `handleId` = `<src>:<locator>` |
| `CommandSpec`, `CommandInvocation`, `CommandResult`, `assertCommandName` | `protocol/commands.ts` | what a command declares / one call / its outcome; `namespace.verbObject` |
| `PluginManifestSchema` & friends, `parsePluginManifest` | `protocol/manifests.ts` | what a plugin declares; errors name field + fix |
| `genStatusPresentation` | `canvas/nodes/genStatus.ts` | status → `{ kind, label, className, isError, spin }` for both result cards |

## Decision log

| Date | Decision | Why | Alternatives rejected |
| --- | --- | --- | --- |
| 2026-08-28 | Put the tree under git (`git init -b main`) as Phase 0 Task 0; commit `a.json` as-is; ignore `*.code-workspace` | The whole plan assumes commits and a pre-commit hook; `a.json` is a sample export referenced by three guide chapters; the workspace file is editor state | Moving `a.json` to `docs/examples/` (breaks three chapter links for no gain) |
| 2026-08-28 | Repo-local git identity (`zainunreal2233` / the user's email) and `core.autocrlf=false` | The machine's global identity belongs to a different account; the tree is LF and autocrlf would rewrite every file on first touch | Using the global identity (misattribution); `.gitattributes eol=lf` (equivalent, more files) |
| 2026-08-28 | `npm run check` added before P0.1, not in P0.4 | Standing instruction §0 item 3 says "run `npm run check` continuously" — it must exist from the first edit | — |
| 2026-08-28 | Pre-commit hook via husky v9 (`.husky/pre-commit` runs `npm run check`) | Versioned, survives clones, works with Git for Windows' sh | Hand-written `.git/hooks/pre-commit` (unversioned, lost on re-clone) |
| 2026-08-28 | Remove the "Make available globally" menu item; keep `useGallery.publish` (deprecated) and `galleryStore.ts` | The item wrote into `broll-gallery`, which no UI reads and which the library migration deletes — a user-facing no-op; `canvasImages` is still imported by a test | Deleting `galleryStore.ts` (breaks `tests/batchOps.test.ts`); leaving the dead-end button |
| 2026-08-28 | Keep `newGenFromImage` / `newVideoFromMedia` in `genFeature.ts` with no UI caller | `tests/genFeature.test.ts` imports `newVideoFromMedia`; Phase 2 exposes both as `gen.newGeneratorFrom` | Deleting them and porting the test |
| 2026-08-28 | `spawnGens.ts` wrong model ids and wrong `slot` strings NOT fixed in Phase 0 | The spec assigns it to P2.3, and the fix touches which wire model a spawned generator runs (§0 item 5 territory) | Fixing now |
| 2026-08-28 | ClipPilot gate scoped to `src/`, `README.md`, `docs/architecture/` (case-insensitive) | `docs/BCV_PLATFORM_PROMPT.md` and `docs/BCV_PREFLIGHT.md` must mention ClipPilot; the original pattern was case-sensitive and missed `migrations.ts:4` | Grepping all of `docs/` (unsatisfiable) |
| 2026-08-28 | `scripts/verify.sh` runs under Git Bash (present via Git for Windows) | Matches the spec's file name; husky hooks run in the same sh | A Node `.mjs` verify script (fine too; revisit if a contributor lacks Git Bash) |
| 2026-08-28 | Orphan CSS removed by a selector-level script: a rule was deleted only if **every** comma-selector referenced an orphan class and none referenced a shared class (`.fd-hole`, `.edit-stage`, `.fact-prompt`, `.lib-details`, `.mp-*`) | Mechanical and reviewable (68 rules listed in the commit); avoids hand-editing 2200 lines | Leaving the orphans (confusing for the Phase 7 token pass) |
| 2026-08-28 | `deleteProject` characterization test added in Phase 0 | Invariant I10's check column cited a test that did not exist | Deferring to Phase 2 |
| 2026-08-28 | The dead `"gallery"` view-union member removed in Phase 0 rather than Phase 7 | It belongs with the appStore sweep; nothing set or compared it | Waiting five phases |
| 2026-08-28 | `scripts/verify.sh`'s ClipPilot gate excludes this chapter (`--exclude=17-kernel-and-plugins.md`) | The migration log must be able to name what was removed; every other chapter, `src/` and `README.md` stay at zero hits | Rewording history to avoid the word (misleading); no gate on docs at all |
| 2026-08-28 | Guide chapters 00–16 swept by three parallel agents (one per chapter group), then link-checked (5,219 links, 0 broken) | 15 of 17 chapters cited deleted files; a single sequential pass would have been slower and no safer | Updating only the four chapters the original spec named |
| 2026-08-29 | `zod@^4` (4.4.3) is the schema library | Named by the spec; v4 ships `z.toJSONSchema()` which Phase 10's `describe_command` needs (v3 would need a second package) | zod v3 + zod-to-json-schema |
| 2026-08-29 | Tests stay under `tests/`; `test.include` / `tsconfig` not widened | One place to look; `scripts/scaffold.mjs` already writes tests there; no risk of a co-located test silently not running | Widening `include` to `src/**/*.test.ts` |
| 2026-08-29 | Phase 1 landed P1.7's `GenStatus`/`SCHEMA_VERSION` change *before* the protocol package | `status.ts`'s 5-row table type-checks against the new `GenStatus`; the migration tests ride in the same commit as the bump (I7) | Bumping inside the protocol commit |
| 2026-08-29 | The user granted permission to delete their existing local projects/canvases if a migration ever needs it ("I have saved all the data") — recorded, **not exercised**: Phase 1's bump is stamp-only | Keeps the standing "never delete user data" rule honest: an explicit, dated permission exists if a destructive migration becomes necessary | Deleting the databases pre-emptively (no reason to) |
| 2026-08-29 | Run transition table: `queued → running \| cancelled \| failed`; `running → done \| failed \| cancelled \| interrupted`; terminal states allow nothing | Matches what jobQueue can already do (a waiting job may be rejected or cancelled before it starts) and what Phase 4's cancel needs; `interrupted` only ever comes from a load-time derivation | Allowing `interrupted` from `queued` (a queued job has nothing to interrupt) |
| 2026-08-29 | `handleId` = `<src>:<locator>` with the locator untouched | Keys nest (`poster:genvid:<id>`) and paths contain `:`; the variant prefix alone keeps `blob:x` and `file:x` apart | Hashing the locator (unreadable in logs); splitting on `:` (breaks nested keys) |
| 2026-08-29 | `assertPayloadSerializable` rejects Blob / ArrayBuffer / typed arrays and arrays of `{id, position, data}`-shaped objects (node arrays) — a heuristic | Cheap, catches the two ways bytes and whole graphs leak into events; anything else that fails `JSON.stringify` will surface in Phase 10's wire tests | A full structured-clone check (over-broad: Dates and Maps are fine) |
| 2026-08-29 | `cancelled` cards reuse the queued gray + `.gencancel`; `rearrange`'s `isKeep` still treats only `generating` as in-flight, so a cancelled card piles like a failed one | Calm, non-error look was the spec's intent; piling cancelled results is the useful default | A red state; keeping cancelled cards in the full column |
| 2026-08-29 | `tests/kernelImports.test.ts` reads sources via `import.meta.glob(…, { query: "?raw" })` instead of `node:fs` | tsconfig has no `@types/node`; adding it would be an unnamed dependency (ask-first) | `@types/node` devDependency |
| 2026-08-29 | Phase 1 was implemented inline (one session, sequential commits) and then reviewed by a three-lens workflow (spec conformance · zod 4 API + tests · wire-format design) | The code was fully specified by the plan; parallel writers would have added risk, not speed; an independent review still catches what the author cannot | Subagent-per-task execution |
