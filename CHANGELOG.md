# Changelog

## Phase 0 — Stabilize, de-ClipPilot, bootstrap self-management
- Repository put under git; `npm run check` gate added.
- Deleted 13 unmounted component files (3 of them broke `tsc`), `gallery/galleryMedia.ts`, `gen/imageGenFeature.ts` (+ duplicate test); `tsc` and `npm run build` green again.
- `assignFrame` / `assignFrameFromSpec` / `FrameSpec` moved to `src/canvas/frameAssign.ts`; `displayable.ts` reduced to `isDisplayable`.
- `appStore`: inspector/frame-dock fields and the dead `"gallery"` view id removed; `HoverTarget` is `{ nodeId }`; 69 orphan CSS rules pruned; dead-end "Make available globally" menu item removed (`useGallery.publish` deprecated).
- ClipPilot / merge-contract wording removed from source, README and the architecture guide (chapters 00–16 swept; chapter 17 added as the running migration + decision log).
- `deleteProject` cascade characterization test added (14 files / 103 tests).
- Self-management bootstrap: `CLAUDE.md`, `.claude/skills/{bcv-kernel,bcv-plugin-author,bcv-docs,bcv-verify}`, `scripts/scaffold.mjs`, `scripts/verify.sh`, husky pre-commit running `npm run check`.
- `docs/BCV_PLATFORM_PROMPT.md` updated to v2.1 with the pre-flight corrections (`docs/BCV_PREFLIGHT.md`).
