# Changelog

## Phase 2 — The command bus
- `src/kernel/commands/`: the bus (`dispatch`, registry, injected availability probes, zod-validated params, action log ring of 200, double-snapshot guard) — failures are values, never throws.
- `src/commands/`: 69 core commands registered over the existing doorway functions (canvas, gen, workspace, project, view/tool/help/terminal, library, prompts, docs, and the `graph.get` / `workspace.list` / `system.status` / `commands.list` queries); every UI button, menu and key dispatches (`tests/commandGate.test.ts` + `verify.sh` enforce it).
- `Ctrl+K` command palette on every tab; Terminal **Actions** chip with LIFO Undo.
- Keyboard dispatches by name; `KEY_ACTIONS` ids renamed to command names (saved rebinds migrated).
- `spawnGens` fixed (real generator defaults, real `refEdge`); `SCHEMA_VERSION` 3 → 4 normalizes edge slots.
- Safe-delete is project-scoped and refuses on a single-canvas project (D1); ingredient spawns are born in ingredients mode (D2); picking a library prompt is undoable (D3); the store resets when leaving a project (C3).
- Handbook: bus section + drift-tested command catalog. Tests 18 files / 137 → 27 files / 185.

## Phase 1 — The protocol package
- `zod@^4` added; `src/kernel/protocol/` (ids, errors, status, events, media, commands, manifests) with zod schemas, every field described; `tests/kernelImports.test.ts` enforces the kernel folder rule.
- `GenStatus` gained `"cancelled"`; `SCHEMA_VERSION` 2 → 3 (stamp-only) with the first schema tests (`tests/migrations.test.ts`); `canvasBuilder` loads stored canvases through `migrateDoc`.
- Pure `genStatusPresentation()`; both result cards render a gray, non-error **Cancelled** state.
- `docs/handbook/` kernel handbook skeleton (docs-as-skills format).
- Tests 14 files / 103 → 18 files / 137.

## Phase 0 — Stabilize, de-ClipPilot, bootstrap self-management
- Repository put under git; `npm run check` gate added.
- Deleted 13 unmounted component files (3 of them broke `tsc`), `gallery/galleryMedia.ts`, `gen/imageGenFeature.ts` (+ duplicate test); `tsc` and `npm run build` green again.
- `assignFrame` / `assignFrameFromSpec` / `FrameSpec` moved to `src/canvas/frameAssign.ts`; `displayable.ts` reduced to `isDisplayable`.
- `appStore`: inspector/frame-dock fields and the dead `"gallery"` view id removed; `HoverTarget` is `{ nodeId }`; 69 orphan CSS rules pruned; dead-end "Make available globally" menu item removed (`useGallery.publish` deprecated).
- ClipPilot / merge-contract wording removed from source, README and the architecture guide (chapters 00–16 swept; chapter 17 added as the running migration + decision log).
- `deleteProject` cascade characterization test added (14 files / 103 tests).
- Self-management bootstrap: `CLAUDE.md`, `.claude/skills/{bcv-kernel,bcv-plugin-author,bcv-docs,bcv-verify}`, `scripts/scaffold.mjs`, `scripts/verify.sh`, husky pre-commit running `npm run check`.
- `docs/BCV_PLATFORM_PROMPT.md` updated to v2.1 with the pre-flight corrections (`docs/BCV_PREFLIGHT.md`).
