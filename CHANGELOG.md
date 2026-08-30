# Changelog

## Phase 8 — Dynamic install + consent, the Docs Hub, docs-as-skills
- Installed plugins: `<appData>/plugins/<id>/` (`plugin.json` + ONE self-contained ES-module `ui/bundle.js` + `docs/` + `assets/`), discovered at boot by `src/kernel/plugins/installed.ts` over injected adapters (the Tauri fs + a blob-URL importer — origin-independent, so dev, release and tests behave the same); every broken folder is contained and narrated; the bundle imports LAZILY at activation, so NO plugin code runs before consent.
- Consent per VERSION (`broll-kernel` v3, the `plugins` store): a new or changed version registers disabled + "needs consent"; the screen lists the EXACT declared contributions and says plainly that an installed plugin is arbitrary code; decline keeps it listed but inert; enable/disable persists; hot reload imports a fresh bundle; install from a folder or a .zip (zip-slip guards: `..`, absolute paths, 20 MB/file, 50 MB, 2000 entries); uninstall deletes the folder (`fs:allow-remove` scoped to `$APPDATA/plugins/**` — the one ACL widening, Q1) or tombstones, clears the plugin's settings, asks about its secrets, and restores the default theme when the active one was the plugin's.
- Host additions: `setEnabled`/`unregister`, `parsePluginManifest` inside `register` (the namespace cross-check is live), themes and settings specs torn down with their plugin; the manifest gains optional `author`/`description`; `globalThis.BCV = { React, h, Fragment }` for bundle components; 7 `plugins.*` commands (management UI-only — enabling arbitrary code is a human decision; `plugins.list` agent-visible); the consent overlay + Plugins-card controls; `examples/plugins/storm-theme/` is the acceptance demo AND the end-to-end loader fixture.
- The Docs Hub: core plugin `docs-hub` (tab order 35) over `src/kernel/docs/docsIndex.ts` (hand-rolled frontmatter, headings with slugs, scored search, in-hub link resolution); sources = the bundled handbook + active in-repo plugin docs + enabled installed plugins' docs; `marked` (pinned, Q2) tokens rendered as React — no innerHTML anywhere, raw HTML shows as text; `docsHub.search/open/reindex` agent-visible; `docsHub.indexed` after every (re)index, which follows `plugin.*`.
- Docs-as-skills: `scripts/sync-skills.mjs` mirrors `src/plugins/*/docs/` into `.claude/skills/bcv-plugin-<id>/` with the AUTO-SYNCED marker — the writer runs in the pre-commit hook (and stages), `--check` runs inside `npm run check`; hand-written skills are never touched.
- Removals: the Phase 7 one-phase shims (every importer on the plugin paths) and the Rust `env_var` command + `OPENROUTER_API_KEY` fallback (Q3) — the webview never reads the environment. Handbook: `installing-plugins.md` + `plugin-author-quickstart.md` new; the catalog at 87 core commands + the `docsHub.*` rows. Tests 48 files / 358 → 51 files / 408 (the review round added 7 gate tests).

## Phase 7 — Plugin host, citizenship SDK, settings/secrets, themes, core conversions
- `src/kernel/plugins/`: the host (`createPluginHost`) and the `PluginContext` — every registration tracked and bulk-cleaned on deactivate; a throwing `activate` is contained (`failed`, `plugin.failed`, a terminal line, boot continues); `ctx.log/commands/events/runs` stamp `pluginId`; runs owned by the kernel; `storageBlobs` namespaced; node types with executors run inside kernel runs.
- New registries: tabs/overlays/panels (`registry/ui.ts`), settings sections, themes, executors; `appStore.view` is a string validated by `view.set`; `TopBar` and the shell render from the registries; `FlowCanvas` reads a live node-type table.
- Declarative settings + secrets (`services/settings.ts`, `secrets.ts`, `broll-kernel` v2): `CONFIG_MISSING` with the Settings path, values never in events/logs/snapshots, `dangerous` settings with a confirm word; the OS keychain inside Tauri (`keyring` 3, `secret_*` commands) and the unencrypted fallback that warns; `settings.*` / `secrets.*` commands.
- Core plugins: Processes (tab), Prompts (tab + one picker overlay, `prompts.openPicker`, `docs.setMasterPromptText`, feature-detected 📖), Settings (sections from the kernel service, the Plugins card with generated forms, `settings.factoryReset`/`clearSecrets`/`listPlugins`), Terminal (the service always on; the panel + channel dropdown; `docs.printJson`). One-phase shims at the old paths.
- Themes: 60 tokens on `:root`, 302 literals replaced by script, `cssToken()` at the 14 JSX sites, the theme registry + `theme.list/set`, the Slate theme, a Theme section; `scripts/check-theme-tokens.mjs` inside `npm run check`.
- The money path (approved): the FlowPilot section (`flowBaseUrl/ProjectId/Concurrency/TestMode` persisted and applied before any job; test mode OFF needs `SPEND`; `engine.setMode` behind the same word; the chip is read-only). `WIRE_MODEL` untouched; `flowEngine.test.ts` byte-identical.
- Security (approved): `env_var` allow-listed to `OPENROUTER_API_KEY`; the OpenRouter key is a declared secret with a warned environment fallback. `cargo check` clean.
- Handbook: `plugins.md` rewritten, `settings.md` and `theming.md` new, `errors.md` (CONFIG_MISSING vs NOT_CONFIGURED), `commands.md`, `command-catalog.md` (80 core + plugin rows), `events.md`; chapters 01/06/09/13/14/15/17; skills `bcv-kernel`, `bcv-plugin-author` (+ scaffold), `bcv-docs`. Tests 39 files / 307 → 48 files / 353.

## Phase 6 — Node-type & data-type registries
- `src/kernel/registry/`: the node-type registry (`registerNodeType`, `registerConnectionPredicate`, `connectionVerdict` — the ONE legality rule, `capacityConflicts` — capacity in one place, `minimapColorFor`, `defaultsFor`, `describeNodeTypes`) and the data-type registry (`registerDataType`, `compatible`; `media` = image | video). Manifests are plain JSON; code (predicates, per-port type resolvers) is referenced by id. Protocol: port ids may be kebab (`note-out`), `PortSpec.predicate`/`resolveType`, `DataTypeManifest.accepts`, `NodeTypeManifest.defaultInPort`.
- The six core manifests (`src/canvas/nodeManifests.ts`) + four data types (`src/canvas/dataTypes.ts`). `edgeRules.ts` keeps its exported signatures and consults the registry inside; `FlowCanvas` builds React Flow's `nodeTypes` and the minimap colours from the manifests (an unknown type is neutral grey); `defaultGenData` reads `defaultsFor`. Generator `out` ports are kernel-owned (`system`), like result cards' `in`.
- Rulebook proof: `tests/edgeRules.characterization.test.ts` pins every source × target × handle × videoGen model/mode cell (913 lines); the rewrite changed exactly 15 cells — text → text / self / missing no longer build a dangling note edge (H5).
- Capacity: `canvasStore.onConnect` (duplicate), the `onEdgeCreated` listener (evict, still in its microtask), `setFrameUpload`, `assignFrame`/`assignFrameFromSpec` (evict; the `frameClone` cascade stays caller-side) all call `capacityConflicts`.
- `nodes.describe { query? }` — the teaching card for agents (73 commands). Handbook `node-types.md` (new), `plugins.md` node recipe, the `bcv-plugin-author` scaffold fixed (`namespace` emitted, `trust` dropped, the test parses the manifest). Tests 35 files / 282 → 38 files / 298.
- Review round (three lenses): `duplicate`/`evict` keyed on the resolved target port (`targetPortOf`; `PortSpec.slot` replaces the kernel's hard-coded handle names); an unresolved or foreign `data.kind` is never a source; a named `sourceHandle` must exist; `registerNodeType` validates references and refuses hijacking a taken id; `canvas.connect` throws the verdict's reason; the card uses manifest names; 395 new characterization cells (all invalid). Tests 38 files / 304.
- P6.3b (2026-08-30, the user chose `veo-3-1`): ONE default video model — the manifest's `defaults`, `videoModelById`'s fallback (by id), `batchOps.planDuration` and `canvasBuilder.docVideoModel` read `DEFAULT_VIDEO_MODEL`; `tests/videoModelDefault.test.ts` pins the decision and grep-gates the model-id literals to the model list, the wire map, the type/enum, the picker labels, the document-mention mapping and the video-ingredient rule. `WIRE_MODEL` untouched.

## Phase 5 — The Media Plane
- `src/kernel/media/`: the URL cache (one object URL per key per session, counted, `media.urlMinted`), the probe cache (`broll-kernel`, `path|size|mtime` → `{meta, posterKey}` — a re-drop never touches a decoder; content-keyed shared posters `poster:h:<hash>`), video slots (every `<video>` counts; the editor double mount is gone), the Studio pool selector (`studio.poolChanged`), `MediaService` (`system.snapshot.media`, a Media card in Processes).
- `src/kernel/services/`: `kernelDb` (versioned, idempotent upgrade) and the ONE database list behind Factory reset (closes first, reports blocked, includes the missed `broll-prompts`); the blob store keeps one connection per adapter.
- Library ← Canvas passes references (no `libmedia:` copies for canvas-born/disk media); both librarification doors agree on one `br_` identity; Send-to-Library stamps `libraryItemId`.
- Boot awaits memoized library/docs/prompts inits with a Terminal trace and reads zero media bytes (warm-ups dropped; `useItemSrc`).
- Documents completeness is a pure, rev-keyed index; `DroppedFile` gained optional `size`/`lastModified`.
- Handbook `media-plane.md` written in full (seven golden rules + instruments, the life of one video, the named exceptions). Review round: session drops never cache (the ephemeral check runs first), the completeness memo cannot go stale across canvases, a failed store load no longer bricks boot, stale probe-cache hits are forgotten, `media.urlReplaced` keeps mounted consumers honest, the Library probes when its tab mounts. Tests 34 files / 253 → 35 files / 282; `flowEngine`/`correlation`/`canvasEvents`/`runs` untouched.

## Phase 4 — Runs, cancellation, the Processes tab
- `src/kernel/runs/`: the run registry — `RunRecord` lifecycle through the protocol matrix, `run.created/statusChanged/progress/finished` (plain data), last-100 ring, read-time `stalled`, cancel by run or by node.
- Cancellation end to end: the engine owns one `AbortController` per job; the queue drops waiting jobs / races running ones; the transport takes `ctx: {signal, progress}` (the dead `onPhase` param is gone); `flowClient` passes the signal to every fetch, races the poll sleep, throws `CANCELLED` (never NETWORK) and reports every poll as progress; the placeholder aborts its sleeps and its capture loop. Cancelled cards are calm (no error text, no snapshot); cancel narrates at info.
- Commands `run.cancel {runId | nodeId}`, `run.cancelAll`, `system.snapshot` (72 total); the ✕ on queued/generating result cards; `KernelApi` (`src/kernel/kernel.ts` + `commands/kernelWiring.ts`).
- The **Processes** tab (`view: "processes"`): active runs with Cancel, recent finished, queue/ingest/busy counters, the action-log tail, the ONE shared engine chip (`engine.modeChanged`).
- Ingest probes are `ingest.probe` runs (not cancellable); `ingestStats()`.
- Tests 32 files / 226 → 34 files / 253; `flowEngine.test.ts` untouched (one error entry per failed job still pinned).

## Phase 3 — Event bus + structured terminal
- `src/kernel/events/`: the hub (microtask delivery, `ns.*`/`*` patterns, keep-last throttle, DEV payload guard, contained listeners) + the synchronous `work.pendingChanged` stream.
- Sources: the command bus emits for real; `canvas.changed` (throttled ~10/s, "rev moved"), `canvas.saved` (after the IndexedDB put), `canvas.opened`, `canvas.edgeCreated` (after `onEdgeCreated`), `node.statusChanged`, `ingest.dropped/probed`; the 7 `bumpQueue` sites replaced (adapter in `appStore.ts`, clamp at 0).
- Structured terminal: entries carry `ts` + correlation `ctx` (`term.withCtx`); subscribes to `command.failed` (never `*`); announces `terminal.entry`; clickable node entries center the card; **Copy for AI** on warn/error with `__APP_VERSION__`.
- Correlation end to end: `gen.run` → generators → engine → job queue narration (three additive `ctx?` fields).
- Tests 27 files / 195 → 32 files / 223; `flowEngine.test.ts` untouched (one error entry per failed job still pinned).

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
