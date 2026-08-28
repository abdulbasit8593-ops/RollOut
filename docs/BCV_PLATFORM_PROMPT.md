# B-Roll Canvas → Kernel + Plugin Platform — Build Prompt for Claude Code (v2)

> **What this document is.** The complete, phased work order that converts B-Roll Canvas
> (React + zustand + Tauri, a layered modular monolith) into a fully plugin-based
> platform: a small kernel with a command bus, event bus, run scheduler, and media
> plane; a plugin host where **everything** — tabs, nodes, themes, data types, settings,
> docs — is a contribution; mandatory observability (every plugin reports to the
> kernel's Terminal and Processes tab); a central Docs Hub fed by plugin-shipped,
> Agent-Skills-compatible documentation; dynamic plugin installation without touching
> source code; and an agent gateway (MCP) so AI agents drive the app through the same
> commands humans click.
>
> **v2 changes.** ClipPilot integration is REMOVED everywhere (Phase 0 deletes it).
> New: the Media Plane phase (zero re-read tab switching, formalized), Studio v0, the
> plugin citizenship contract, declarative settings/secrets with OS-keychain storage,
> dynamic plugin install with consent, the Docs Hub + docs-as-skills pipeline, and a
> standing autonomy mandate so Claude Code self-manages docs and skills.
>
> **v2.1 (2026-08-28) — pre-flight corrections.** Applied from docs/BCV_PREFLIGHT.md
> after a code-level verification of every load-bearing claim: git repository
> precondition (Phase 0 Task 0), corrected file paths/names/counts, the cancellation
> path (P4.3), the probe-cache poster strategy (P5.2), kernel import-rule fixes (P2.1,
> P5.1, P10), the Phase 6 reorder and money-path note, Phase 7/8 scoping, and the
> Phase 11 fingerprint definition. See the report for evidence.
>
> **How to use it.** Put this file in `docs/`. Run one phase per Claude Code session,
> in order, starting each session with the kickoff message in Appendix B.

---

## 0. Standing instructions to Claude Code (every session)

0. **Precondition.** The tree is a git repository (Phase 0 Task 0: `git init -b main`,
   a repo-local `user.name`/`user.email`, and a baseline commit BEFORE any change).
   Every commit rule, the pre-commit hook, and the session kickoff assume one; the
   `npm run check` script is created in the same task so item 3 is true from the
   first edit.
1. **Ground truth.** Read `docs/architecture/00-START-HERE.md` plus the chapters each
   phase names. The guide was code-verified on 22 Aug 2026 — **when guide and code
   disagree, the code wins**; re-verify load-bearing claims by grep.
2. **Plan first.** Post a short plan (files, tests, risks, invariants in play) and wait
   for a go before editing.
3. **Small commits**, format `phase-N: <what> (<why>)`. Run `npm run check`
   (tsc + vitest; created in Phase 0 Task 0) continuously; `npm run build` before
   ending a session;
   `npm run tauri dev` when a phase touches Rust or platform behavior.
4. **Never delete user data.** Persisted-shape changes go through `SCHEMA_VERSION` +
   the owning migration funnel, with a test, in the same commit.
5. **Money paths are ask-first.** Never modify `WIRE_MODEL`, `flowConfig.testMode`, or
   anything changing what is sent to FlowPilot without flagging it explicitly first
   (`flowConfig.ts:7-19`, `flowClient.ts:185-190` are deliberate credit protections).

### 0.1 The autonomy mandate (the user does not want to be pulled in for routine calls)

You own, and keep current **without being asked**, at the end of every phase:

- `docs/architecture/` — update every chapter whose folder you touched, plus the
  migration log and decision log in `docs/architecture/17-kernel-and-plugins.md`.
- The **kernel handbook** (`docs/handbook/`, created Phase 1) — the plugin-author-facing
  docs that the Docs Hub will serve.
- `.claude/skills/` — the four project skills from Phase 0, updated whenever a
  convention they teach changes; plus one auto-synced skill per in-repo plugin
  (Phase 8's sync script).
- `CLAUDE.md` — when a working agreement changes, change the file.
- The decision log — every decision you make autonomously gets one line:
  date, decision, why, alternatives rejected.

**Decide autonomously:** naming, file layout, internal APIs, test structure, refactors
within a phase, doc wording, skill content.
**Ask first:** anything on the money paths (§0 item 5), deleting user data or weakening a
migration, changing the security posture (ACL, gateway auth, secret storage), adding
dependencies beyond those this document names (npm: `zod@^4`, `husky`, `marked`;
Rust: `axum`, `keyring`, `sysinfo` — each introduced by the phase that needs it),
altering an invariant (§1), or skipping an acceptance gate.

---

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
| I6 | Autosave: persisted-worthy canvas changes bump `rev`; 500 ms debounced save; no save before a canvas is open (`s.id` gate). | smoke |
| I7 | Existing IndexedDB data loads; every `CanvasDoc` change bumps `SCHEMA_VERSION` (2 today, `src/types.ts:8`) with migration + test. Load-time funnel semantics: a version mismatch ⇒ restamp + normalize, never reject. | migration tests |
| I8 | Generation works in both modes; placeholder is the test default, `flow` the app default; failures stay loud. | `tests/flowEngine.test.ts` |
| I9 | Performance rules hold: per surface at most one hover `<video>` (canvas `appStore.hover` slot; Library `hoveredId`; DocsView clip cards on local hover) + one editor + one fullscreen; bounded ingest queue; LOD flat rects below 0.28 zoom; every `<video>` mount site reports to the Phase 5 slot registry. | review + smoke |
| I10 | Project scoping: canvases + documents per project; library + prompts global; `deleteProject` cascade intact (`projectsStore.ts:130-157`). | `tests/projects.test.ts` (deleteProject cascade test added Phase 0, Task 4b) |
| I11 | **Media plane:** bytes are written once and referenced by key/handle everywhere; one object URL per key per session; disk media streams via the asset protocol and is never `fetch()`ed whole for display; events and commands carry handles, never Blobs; switching tabs performs zero media re-reads and zero re-probes. One standing exception to name per rule 7 before declaring I11 enforced: the Library editor `fetch()`es file-served videos ≤ 80 MB whole for display (`LibraryView.tsx:465-500`; the alternative is CORS headers on asset responses — a Rust check). | Phase 5 instrumentation + tests |
| I12 | After Phase 2, ALL user-initiated mutations flow through `dispatch()`; no new user path bypasses it (the two legacy bypasses are fixed in Phase 2, not multiplied). Exempt by design and staying direct: `hydrateAsset`, status `updateNodeData`, layout `mutate({snapshot:false})`, `onNodesChange`/`setViewport` per pointer move, selection-only mutates (`FlowCanvas.tsx:336`, `LinesNav.tsx:22`), the `openMediaEditor.ts:94` stamp. | grep audit |
| I13 | **Citizenship:** every log line, run, and error in the system is attributable — `pluginId` (and `nodeId`/`runId`/`commandId` where relevant) is stamped by the SDK, not by author diligence; the kernel guarantees baseline lifecycle status even if a plugin author does nothing. | Phase 7 tests |
| I14 | **Docs currency:** the Docs Hub, `docs/architecture/`, and `.claude/skills/` reflect reality at the end of every phase. | §0.1 checklist |

---

## 2. The codebase you are converting (brief, with anchors)

Line numbers may have drifted — grep. Full detail lives in `docs/architecture/`.

**Shell.** `src-tauri/src/main.rs` (exactly 20 lines): window, dialog + fs plugins,
asset protocol, one command `env_var`. ACL baseline, `capabilities/default.json` —
granted at `**`: read/write/copy, mkdir, read-dir, stat, exists, open, read-text-file,
write-text-file; plus unscoped read/seek and `fs:default`; NO remove/rename/shell
(this exact list is what the Phase 10 ACL audit diffs against). `tauri.conf.json`:
1500×940, dev 5173, MSI, `csp: null`, asset scope `**`, `dragDropEnabled`.

**Boot.** `index.html → main.tsx → <BrollCanvasApp/>` (StrictMode-guarded boot →
`controller.initApp`); `ProjectGate` until a project opens; canvas wrapper always
mounted, hidden with `display:none` on other tabs.

**State.** zustand: `useApp` (view string, tool, panels, toasts, `queuePending`, hover
slot, fullscreen slot), `canvasStore` (vanilla factory + one live instance; nodes/
edges/viewport; `rev`; snapshot undo cap 50; `mutate(fn,{snapshot})`; `updateNodeData`
never snapshots; `onEdgeCreated` microtask pub/sub), `useProjects`, `useLibrary`,
`useDocs`, `usePrompts` (no outside reader/writer of its store — ch. 14 §6.1; the
slice itself imports `canvasStore`/`appStore`/`rfInstance` and dynamic-imports
`docsStore`), `useGallery` (half-dead: one live writer — the "Make available globally"
menu item — and no reader), `useTerminal` (600-entry cap, levels, unseenErrors),
`useKeymap` (user overrides for the 10 `KEY_ACTIONS`, persisted in `bcv:keys`; the
`SHORTCUTS[]` table of 19 entries is the keymap-as-data — ch. 15 §7).

**Controller.** `src/state/controller.ts`: autosave subscription (500 ms on `rev`);
canvas lifecycle (`enterProject`, `openCanvas`, `switchToCanvas`, create/duplicate/
delete/rename, `leaveProject`); ingestion (`ingestFiles`, `enqueueProbe`,
`importViaPicker`) via `IngestQueue(2)`.

**Canvas.** React Flow v12 in `FlowCanvas.tsx`; six node types (`asset`, `genImage`,
`genVideo`, `imageGen`, `videoGen`, `text`); one edge type with
`kind ∈ {ref,result,note,link}`, `slot ∈ {first,last}`; **`edgeRules.ts` is the single
rulebook**; pure layout math (`autoLayout`, `gridPlace`, `cascadeFrom`); RF quirks:
same-tick node+edge insert drops edges (rAF `refreshEdges()`), node `zIndex` must stay
0. `rfInstance.ts` camera side door; `mouseTracker.ts` paste position. The 17 doorways
table (`docs/architecture/07-…` §3.1) is the Phase 2 checklist; doorway 17 (safe-delete)
and doorway 14's non-live branch bypass the store.

**Generation.** `genFeature.ts` → `engine.ts` (seam; `"placeholder"|"flow"`; module var
+ `bcv:engine-mode`; flow default in app) → `jobQueue.ts` (3 lanes, concurrency 2,
phases queued→generating→ready|failed, terminal narration, **no cancel**) → transports
(`placeholder.ts`; `flow/flowClient.ts` submit→poll(2.5 s)→download against FlowPilot
`127.0.0.1:8001`, 10-min timeout, per-card jobs, references NOT sent, priority ignored).
`testMode:true` forces cheap tiers; `setFlowConfig` has no UI. Stale in-flight cards →
`failed "Interrupted"` on load (`migrations.ts`).

**What already makes it fast — PRESERVE AND PROMOTE (this becomes Phase 5):**
- Bytes are written once to the shared `posters` blob store (prefixes `poster:`,
  `genimg:`, `genvid:`, `poster:genvid:`, `libposter:`, `libmedia:`, `promptimg:`) and
  every surface references keys, not copies — with one known exception to name per
  rule 7: Send-to-Library COPIES clip + poster into `libmedia:`/`libposter:`
  (libraryStore.ts:485-496) while `genvid:` stays.
- `posterUrls.ts` memoizes one object URL per blob-store key for the whole session;
  every tab showing the same media reuses the same URL. (Other never-revoked minters
  exist — `libraryFs.ts:241`, `LibraryView.tsx:488/563`, `platform.ts:59/109` — Phase 5
  folds them in.)
- Disk video never enters JS memory: `<video src=assetUrl>` streams via the asset
  protocol with HTTP range requests (a Tauri-runtime property — cite Tauri, not our
  code; seeking works without reading the file). Exception: the Library editor
  `fetch()`es file-served videos ≤ 80 MB whole to un-taint its canvas
  (`LibraryView.tsx:465-500`).
- The canvas never unmounts within a project session (React Flow state survives tab
  switches; the whole tree unmounts on `leaveProject`, `BrollCanvasApp.tsx:57-64`);
  other views unmount UI only — their stores persist.
- At most one hover `<video>` per surface (canvas `hover` slot; Library `hoveredId`)
  plus one fullscreen player; probes go through `IngestQueue(2)` (two instances:
  `controller.ts:252`, `libraryStore.ts:93`); LOD below 0.28 zoom.
- Cross-tab hand-offs pass ids/keys: `lineId`/`markId` stamps (docs↔canvas),
  `libraryItemId` (library↔canvas), blob keys (everywhere).

**Storage.** `StorageAdapter` (9 methods) → `IdbStorage` → `broll-canvas`
{canvases, meta, posters}; slice DBs `broll-projects/docs/library/prompts/gallery`;
`localStorage bcv:*`; Settings factory reset enumerates by hand (`SettingsView.tsx:74`
— already misses `broll-prompts`). The adapter stays —
justified by future backends (project folders on disk, server mode), **not** ClipPilot.

**Known rot (Phase 0 targets).** `npm run build` fails: 7 tsc errors in three unmounted
files (`canvas/NodeEditor.tsx`, `docs/SourceEditor.tsx`, `preview/PlayerModal.tsx`).
Thirteen unmounted component files (three of which break tsc; incl. `LeftPanel` whose
`assignFrame`/`assignFrameFromSpec`/`FrameSpec` exports ARE live — extract before
deleting); `imageGenFeature.ts` dead in prod (its test is 5 verbatim duplicates of
`genFeature.test.ts`); `useGallery.publish` (a live menu item, "Make available
globally", writes to `broll-gallery` — a DB nothing reads and the library migration
deletes once per machine); `view:"gallery"` unreachable; lazy slice-store `init()`
ordering trap (`controller.ts:130`); `spawnGens` writes wrong model ids (:37
`"veo-3.1"`, :67 `"nano-banana"` vs `models.ts` `"veo-3-1"`/`"nano-banana-2"`) AND
stores handle ids in `edge.data.slot` (`"frameFirst"`/`"frameLast"`/`"ref"` where
`FlowEdgeData.slot` is `"first"|"last"|undefined`); two different default-video-model
behaviors (`addGenNode` writes `"omni-flash"`, `DEFAULT_VIDEO_MODEL` is `"veo-3-1"`).

**ClipPilot (REMOVE in Phase 0).** `docs/MERGE_CONTRACT.md` is already gone (as are
`docs/CODE_TOUR.md` and `docs/LIBRARY_FORMAT.md`) — what remains is its dangling links
and the wording: the ClipPilot/"merge surface" comments in `main.tsx`,
`BrollCanvasApp.tsx`, `storage.ts` (header + :102), `types.ts:149`, the lowercase
"merge contract" in `migrations.ts:4`, and every plan-level mention.
`BrollCanvasApp` remains the root component on its own merits; the optional `storage`
prop may stay for tests/alternate backends with a rewritten comment.

---

## 3. Target architecture

```text
UI shell (tabs/panels/themes = plugin contributions)                  Phases 7–8
    │ commands ↓                events ↑
Command bus + Event bus (the ONLY doors in and out)                   Phases 2–3
    │
Kernel (TypeScript, in-page, DOM-free, Tauri-free):                   Phases 1,4,5,6
  protocol · command registry · event hub · run scheduler (Processes)
  MEDIA PLANE (handles, URL cache, probe cache, instrumentation)
  node-type + data-type registries · plugin host · services
  (storage · settings/secrets · logs · docs index · snapshot)
    │
Executors: in-page transports today; OS workers later                 Phases 4, 11
    │
Rust host: window · fs/dialog · asset protocol · SECRETS (keychain)   Phases 7, 10, 11
           · agent gateway (MCP over localhost) · worker supervisor
    │
Plugins: core (our tabs) + installed (folders under app data)         Phases 7–9
  each signs the CITIZENSHIP CONTRACT: Terminal · Processes · Docs
```

### 3.1 The plugin citizenship contract (the heart of v2)

Every plugin — core or installed — receives a `PluginContext` at activation, and the
three obligations are wired BY the SDK, not by author diligence:

1. **Terminal.** `ctx.log` is a pre-stamped channel: every line carries `pluginId`
   automatically; errors thrown anywhere in the plugin's handlers/executors are caught
   by the host, logged with full detail, and surfaced — a plugin cannot fail silently.
   The Terminal gains per-plugin channels (filter dropdown) over the unified stream.
2. **Processes.** Every unit of work a plugin starts becomes a kernel `RunRecord` with
   the guaranteed lifecycle (queued → running → done|failed|cancelled|interrupted).
   The kernel owns the transitions; the plugin *enriches* via `run.progress(pct, note)`
   and status text. Rows are attributed to `pluginId`. Today these are logical
   processes (runs); when OS workers land (Phase 11), real processes with PIDs/CPU/RAM
   join the same table — the contract does not change, the rows get richer.
3. **Docs.** The manifest's `contributes.docs` points at a shipped docs folder; the
   Docs Hub aggregates every plugin's docs plus the kernel handbook into one place,
   searchable, versioned with the plugin, and exposed to agents (Phase 8/10).

The canonical error story (build it exactly like this): a node needs an API key the
user never set → the executor's config check throws
`KernelError{ code:"CONFIG_MISSING", message:"WeatherGen needs an API key.",
detail:"Set it in Settings → Plugins → WeatherGen → API key. The node cannot run
without it. (setting: weathergen.apiKey)" }` → the card shows the short message, the
Terminal shows the full detail under the plugin's channel with a copy button, the
Processes row shows the failed run, and clicking the entry focuses the node.

### 3.2 Mapping — promote, don't replace

| Today | Becomes | Phase |
|---|---|---|
| `controller.ts` + store actions + 17 doorways | Command handlers behind `dispatch()` | 2 |
| `rev` autosave subscription; `onEdgeCreated` | Event-bus middleware / domain events | 3 |
| `engine.ts` + `jobQueue` | Run scheduler (RunRecord, cancel, progress) | 4 |
| `GenStatus`/`JobPhase` | Full status state machine | 4 |
| `posterUrls` + blob-store prefixes + `toMediaSrc` | **Media Plane service** (`MediaHandle`) | 5 |
| `edgeRules.ts` + `nodeTypes` map + `types.ts` shapes | Node/data-type registries (manifests) | 6 |
| `terminalStore` | Structured log service, per-plugin channels | 3, 7 |
| `appStore.view` + TopBar branches | `tabs` contribution point | 7 |
| `styles.css` token block | `themes` contribution point (token overrides) | 7 |
| ad-hoc localStorage/env config | Declarative settings/secrets (manifest → auto UI → keychain) | 7 |
| `docs/architecture/` + per-plugin READMEs | Docs Hub + docs-as-skills pipeline | 8 |
| Library content-addressed ids (`br_…`) | Cache keys / provenance | 5, 12 |

---

## 4. Global conventions (all phases)

- **Folders.** Kernel: `src/kernel/{protocol,commands,events,runs,media,registry,
  plugins,services}`. Core plugins: `src/plugins/<id>/` with `manifest.ts`, `docs/`,
  `tests` alongside. Nothing under `src/kernel/` imports React, `@xyflow/react`,
  `@tauri-apps/*`, or slice stores; handlers living beside feature code may. Where a
  kernel module needs app state or a platform call, app code INJECTS it at wiring
  (the bus's availability probe and snapshot hook — P2.1; `fileUrl: toMediaSrc` and
  the DOM-free URL cache — P5.1; the agent bridge's Tauri transport — P10). Enforced
  from Phase 1 by a Node-only vitest that greps `src/kernel/**` imports.
- **Schemas.** `zod@^4` (not installed today; `npm i zod` is P1.1 step 1 — v4 ships
  `z.toJSONSchema()`, which P10.3 needs; v3 would need a second package) for command
  params, manifests, settings specs; every field `.describe()`d — agents read those
  strings.
- **IDs.** Keep `newId(prefix)`; add `cmd`, `run`, `evt`, `plg` prefixes.
- **Errors.** `KernelError { code, message, detail? }` modeled on
  `FlowApiError`/`errorParts` (`gen/flow/flowTypes.ts` — a feature module, so the
  kernel duck-types `typeof err.code === "string"` and never imports it): short
  card/agent-safe message + long detail that says what to do next (the NETWORK
  checklist is the house style). Unlike `errorParts`, which folds the code into the
  message (`"NETWORK (HTTP 503): …"`), `KernelError.message` excludes the code.
  Command failures return `{ok:false, error}` — never throw across the bus.
- **Media.** Bytes move only inside the Media Plane; every other layer passes
  `MediaHandle`s (Phase 5 golden rules). Violations are bugs even when they work.
- **Docs-as-skills format (binding from Phase 1).** Every docs unit — kernel handbook
  chapters and each plugin's `docs/` — has an entry file with Agent-Skills-portable
  frontmatter (`name`, `description` written in the third person, specific enough to
  act as a load trigger), plain Markdown body, optional `references/` for depth. One
  format, three consumers: Docs Hub (users), MCP docs tools (runtime agents),
  `.claude/skills/` (Claude Code at dev time).
- **Naming.** Commands `namespace.verbObject` (`canvas.ingestFiles`, `run.cancel`);
  events `namespace.nounPastTense`/`.changed` (`run.statusChanged`, `canvas.saved`).
- **Feature flags** for risky swaps: default old path for exactly one phase, then
  removed.
- **Tests.** One vitest file per new unit; characterization tests BEFORE
  behavior-preserving rewrites (Phase 6 mandates one for edgeRules). Vitest collects
  only `tests/**/*.test.ts` today (vite.config.ts:27) — a test placed beside a plugin
  silently never runs and `npm test` stays green; Phase 1 widens `test.include` (and
  keeps `tsconfig` `include` in sync) before any co-located test exists.

---

## Phase 0 — Stabilize, de-ClipPilot, bootstrap self-management (1–1.5 days)

**Read first:** guide chapters 01 §8, 02, 06 §8, 14 §8; the task-by-task
implementation plan `docs/superpowers/plans/2026-08-28-phase-0-stabilize.md` (Tasks
0–12 — it already applies every pre-flight correction in this section).

**P0.0 — Version control + the `check` gate (Task 0; the blocker).** The tree is NOT
a git repository today. `git init -b main`; set a repo-local `user.name`/`user.email`
(the machine's global identity belongs to a different account); ignore
`*.code-workspace`; commit the baseline exactly as it is (`a.json` at the root is a
sample export cited by guide chapters 02/03/12 — commit it; `.gitignore` already
excludes `node_modules`, `dist`, `src-tauri/target`). Then add
`"check": "tsc --noEmit && vitest run"` to package.json (it must exist before the
first edit — §0 item 3; today only `dev/build/preview/test/tauri` exist) and create
`CHANGELOG.md`. The gate is red at this point for the right reason (the 7 tsc errors).

**P0.1 — Fix the build (Task 1).** Confirm the 7 tsc errors in `canvas/NodeEditor.tsx`,
`docs/SourceEditor.tsx`, `preview/PlayerModal.tsx`; grep-verify no live importer;
delete them. `npx tsc --noEmit` and `npm run build` must pass.

**P0.2 — Extract live helpers, delete dead shells (Tasks 2–6).** Move `assignFrame`,
`assignFrameFromSpec` AND the `FrameSpec` type (`LeftPanel.tsx:22`, `:166`, `:154-161`
— `FrameSpec` is type-imported by `spawnGens.ts:10` and `ToolsRail.tsx:18`) from
`panels/LeftPanel.tsx` into `src/canvas/frameAssign.ts` (verbatim move); re-point the
four importers `FlowCanvas.tsx:21`, `ToolsRail.tsx:18`, `spawnGens.ts:10`,
`tests/batchOps.test.ts:88` (a dynamic import — tsc type-checks `tests/`); sequence:
create → re-point → `npm run check` → delete. Then delete, each after a grep check:
`panels/LeftPanel.tsx`, `panels/RightPanel.tsx`, `preview/HoverPreview.tsx`,
`canvas/GalleryDock.tsx`, `gallery/GalleryView.tsx`, `gallery/galleryMedia.ts` (its
only importers were GalleryDock/GalleryView), `terminal/TerminalDrawer.tsx`,
`canvas/nodes/GenNode.tsx`, `canvas/nodes/PlusButton.tsx`, `docs/FrameGallery.tsx`
(NOT `canvas/`), `docs/MediaPreview.tsx` (verify `DocsView` first). Prune
`preview/displayable.ts` to `isDisplayable` — its only live export
(`FlowCanvas.tsx:37,350`); `useDisplayable`/`Displayable`/`spatialOrder` die with the
panels. Delete `gen/imageGenFeature.ts` + `tests/imageGenFeature.test.ts` (its 5
cases are verbatim duplicates of `tests/genFeature.test.ts:41-173` — confirm, then the
count drops 107 → 102). Remove the "Make available globally" context-menu item
(`FlowCanvas.tsx:166-195`): it is the only live caller of
`useGallery.getState().publish` (galleryStore.ts:184-212), which writes into
`broll-gallery`, a DB `libraryStore.migrateGalleryData` deletes once per machine
(libraryStore.ts:305) and no surviving UI reads — a user-facing no-op; mark `publish`
`// DEPRECATED (Phase 0): no reader UI` and log the decision. Removing the STORE is a
product decision, not cleanup, and `galleryStore.ts` must stay
(`tests/batchOps.test.ts:127` imports `canvasImages`). Keep
`newGenFromImage`/`newVideoFromMedia` in `genFeature.ts` (a test imports them; Phase
2 exposes them as `gen.newGeneratorFrom`). Sweep `appStore` with an EXPLICIT edit
list (Task 5), not "whatever died": remove fields `galleryDockOpen`, `leftOpen`,
`rightOpen`, `inspectorNodeId`, `rightTab`; actions `openInspector`,
`setInspectorNode`, `setRightTab`, `toggleLeft`, `toggleRight`, `setGalleryDockOpen`;
the `x`/`y` members of `HoverTarget` (no reader once `HoverPreview` is gone); and the
dead `"gallery"` member of the `view` union (both occurrences — pulled forward from
Phase 7). `leftOpen`/`rightOpen` are NOT dead — they have live touches the compiler
will not flag: `FlowCanvas.tsx:273-274` (selectors), `:435` (className
`rf-right-open`/`rf-left-open`), `:497-500` (`onPaneClick`), `keymap.ts:148` (Esc
cascade), `styles.css:630-632` — edit each explicitly. KEEP (live): `hover`/`setHover`
(inline card video), `interacting`, `inspectorW`/`setInspectorW` (panel widths,
despite its name), `libOpen`, `fullscreen`. Cosmetic follow-through (Task 6): ~70
orphan CSS lines (`.gdock*`, `.gallery-*`, `.gen-*` for GenNode, `.plus-btn*`,
`.panel-edge-tab*`, `.fg-*`, `.fd-*`, `.mp-*` — grep each class against TSX before
deleting; several `fd-`/`mp-` rules are shared with live Library code) and README
rows 38–52 that describe deleted UI.

**P0.2b — Characterization test for the `deleteProject` cascade (Task 4b).**
`tests/projects.test.ts` has 3 tests and none calls `deleteProject` — I10 has no test
today. Add one: two projects, three canvases, delete A ⇒ only B's canvas survives in
`listCanvases()`, the index `order` shrinks, an `activeId` that pointed at a deleted
canvas becomes `null`, project B intact (`projectsStore.ts:130-157`). 102 → 103 tests.

**P0.3 — Remove ClipPilot (Tasks 7–8).** `docs/MERGE_CONTRACT.md`, `docs/CODE_TOUR.md`
and `docs/LIBRARY_FORMAT.md` no longer exist — the work is the wording and the
dangling links. Rewrite the header comments in `src/main.tsx`, `src/BrollCanvasApp.tsx`,
`src/storage/storage.ts` (header + :102), `src/storage/migrations.ts:1-5` (says "merge
contract" in lowercase) and `src/types.ts:149` (the `contentHash` doc) to drop every
ClipPilot/merge mention; the `storage` prop's new one-line rationale: "test
injection / future alternate backends." Remove the dangling links and rewrite the
gotchas that cite them: `README.md:3,73,204-206`; `00-START-HERE.md:51-53`; `01:274`;
`02:657`; `03:452/553/628/671`; `04:576/798`; `05:397`; `08:439`; `14:702`; `15:564`
(where a gotcha said "CODE_TOUR claims X, code does Y", keep the code fact and drop
the CODE_TOUR half). Gate grep, case-insensitive and SCOPED:
`grep -rniE 'clippilot|merge[ _-]?(contract|surface)' src README.md docs/architecture`
— zero hits; `docs/BCV_PLATFORM_PROMPT.md` and `docs/BCV_PREFLIGHT.md` are exempt
(they must mention ClipPilot). Budget ~half a day for the guide sweep (Task 8): 38
ClipPilot hits in 11 chapters, and deleted files are cited in 15 of 17 chapters
(13: ~42 mentions; 03: ~34; 12: ~25; 10: ~25; 05 has whole sections §5.14/§5.15) —
a section that only describes a deleted file keeps its heading and gets a one-line
"removed in Phase 0" body so cross-references still resolve.

**P0.4 — Bootstrap agent self-management.**
1. Create `CLAUDE.md` at repo root (Appendix A).
2. Create `.claude/skills/` with four project skills, each a folder with `SKILL.md`
   (frontmatter `name` + third-person `description` as the trigger, lean body,
   `references/` for depth):
   - `bcv-kernel` — invariants I1–I14, command/event/run patterns, "commands are the
     only mutation path", the corner-case ledger distilled. Trigger: work under
     `src/kernel/` or on stores/controller.
   - `bcv-plugin-author` — manifest spec, contribution recipes, citizenship contract,
     docs-as-skills format; `scripts/scaffold.mjs` that stamps a plugin skeleton
     (manifest, docs/index.md with frontmatter, test file, empty contributions).
     Trigger: "create/add a plugin", new nodes/tabs/themes.
   - `bcv-docs` — chapter ownership, Docs Hub registration, decision-log discipline,
     glossary rules. Trigger: any documentation work.
   - `bcv-verify` — the phase gates + smoke checklists; `scripts/verify.sh` wrapping
     `npm run check` + build. Trigger: end of any task, "verify", "gate".
3. The `check` script already exists (P0.0). Add a pre-commit hook that runs
   `npm run check` so the gate holds deterministically — husky v9
   (`.husky/pre-commit`; versioned, survives clones, runs under Git for Windows' sh)
   over a hand-written `.git/hooks` script (unversioned, lost on re-clone); log the
   decision. Test it both ways (a deliberate type error must abort a commit).
4. Seed `docs/architecture/17-kernel-and-plugins.md` with Migration log + Decision
   log sections; log Phase 0 (every decision above gets its row).

**Gate:** `npm run check` + `npm run build` green (103 tests: 107 − 5 duplicates +
Task 4b); Chrome smoke (drop image, placeholder run, undo, all tabs); Tauri smoke (OS
drop); zero hits from the scoped, case-insensitive ClipPilot grep; the four skills
exist and `bcv-verify`'s script runs; every guide chapter that cites a deleted file or
ClipPilot updated (15 of 17 chapters — the sections documenting a deleted file: 03
§5.7–5.8/§5.12, 04 §5.4, 05 §5.14–5.15, 07 §5.7/§5.12, 09 §5.10, 10 §5.2/§5.11–5.12,
12 §5.6–5.8, 13 §5.8–5.10, 15 §6); ~13 `phase-0:` commits on `main`.

---

## Phase 1 — The protocol package (1–2 days)

**Read first:** chapters 04 §5.3, 09 §5.5.

**Requires the Phase 0 gate green** — a git repository, `npm run check` present, tsc
green (P1.7 cannot land on a red tsc, and every gate below runs `npm run check`).

`src/kernel/protocol/` — pure types + zod + tiny helpers. No React/DOM/Tauri/stores.
Design as a wire format: Phase 10 crosses a process boundary with these shapes.

**P1.1 — `ids.ts`, `errors.ts`, test plumbing.** Step 1: `npm i zod@^4` (§4). Re-export
`newId`; `KernelError`, `toKernelError(err)` modeled on `errorParts` but DUCK-TYPED
(`typeof err.code === "string"`) — `errorParts`/`FlowApiError` live in
`gen/flow/flowTypes.ts` and are never imported into the kernel; `KernelError.message`
excludes the code. Widen vitest's `test.include` (vite.config.ts:27) to
`src/**/*.test.ts` as well and keep `tsconfig` `include` in sync — or keep every test
under `tests/`; either way, decide before a co-located test can silently not run. Add
a Node-only vitest that greps `src/kernel/**` imports for React, `@xyflow/react`,
`@tauri-apps/*` and slice stores — nothing else enforces the §4 folder rule.

**P1.2 — `commands.ts`.**

```ts
export interface CommandSpec<P, R> {
  name: string; title: string; description: string;   // agent-facing
  params: z.ZodType<P>; result?: z.ZodType<R>;
  undo: "none" | "boundary" | "internal";
  availableWhen?: "always" | "canvasOpen" | "projectOpen";
  agentVisible: boolean;
}
export interface CommandInvocation { id: string; name: string; params: unknown;
  source: "ui"|"keyboard"|"agent"|"plugin"|"system"; pluginId?: string; ts: number; }
export interface CommandResult { id: string; ok: boolean; value?: unknown;
  error?: KernelError; durationMs: number; }
```

**P1.3 — `events.ts`.** `EventEnvelope { id, name, ts, ctx?: EventCtx, payload }`,
`EventCtx { commandId?, runId?, nodeId?, canvasId?, projectId?, pluginId? }`. Initial
names: `command.dispatched|completed|failed`, `run.created|statusChanged|progress|
finished`, `canvas.changed|saved|opened|edgeCreated`, `node.statusChanged`,
`media.urlMinted|probeCached`, `plugin.activated|failed|installed|disabled`,
`docsHub.indexed` (the Documents tab owns the `docs` id), `work.pendingChanged`,
`terminal.entry`; `ingest.*` if Phase 3 promotes the controller's ingest telemetry.
**Rule stamped in the type's doc comment: payloads carry ids/keys/handles — NEVER
Blobs, ArrayBuffers, or node arrays.**

**P1.4 — `status.ts`.** `RunStatus = "queued"|"running"|"done"|"failed"|"cancelled"|
"interrupted"`; `LEGAL_TRANSITIONS`; `assertTransition`. (`unresponsive`/`crashed`
reserved in a comment for Phase 11 OS workers.) The card-word mapping lives here too:
the exported 5-row `GEN_STATUS_TO_RUN_STATUS` (`GenStatus` has five values after
P1.7); `interrupted` is derived from the `Interrupted —` error string
(`migrations.ts:33-43`), not from a status word.

**P1.5 — `media.ts`.**

```ts
export type MediaHandle =
  | { src: "blob"; key: string }        // shared posters store (genvid:, libmedia:, …)
  | { src: "file"; path: string }       // on disk — plays via asset protocol
  | { src: "ephemeral"; url: string };  // browser-mode session blob
export interface MediaMeta { kind: "video"|"image"; durationSec?; width?; height?;
  avgColor?; posterKey?: string; contentHash?: string; }
export function handleId(h: MediaHandle): string;   // stable map key
```
Blob keys are opaque strings and they nest — the video poster key is
`poster:genvid:<nodeId>` (genFeature.ts:300), node ids use `genimg_…` while blob keys
use `genimg:…` — so `handleId` must not split on `:`, and `MediaMeta.posterKey` may
itself be nested.

**P1.6 — `manifests.ts`.** `DataTypeManifest`, `PortSpec {id, dataType,
direction, capacity: 1|"many", label, system?}`, `NodeTypeManifest {id, name,
category, ports, defaults, agent:{description, paramsHint?}, ui:{component,
minimapColor?}}`, `SettingSpec {key, type:"string"|"number"|"boolean"|"enum"|"secret",
label, description, required?, default?, options?}`, `DocsManifest {entry:
"docs/index.md", title}`, `PluginManifest {id, name, version, apiVersion:1,
trust:"core"|"trusted", contributes:{commands?, tabs?, nodeTypes?, dataTypes?,
themes?, settings?: SettingSpec[], docs?: DocsManifest, settingsSections?}}`.
Zod-validate everything; validation errors must name the field and the fix.

**P1.7 — Card status compat.** Add `"cancelled"` to `GenStatus`; **bump
`SCHEMA_VERSION` to 3** — the unconditional stamp branch already exists
(`migrations.ts:18-21`), so bumping the constant IS the migration (no separate
`migrateV2toV3`); loading is never version-gated and normalization always runs.
Test: a v2 doc with a cancelled card loads stamped 3 with nodes untouched — and v1
and v99 docs load without throwing (these are the first real schema tests;
`flowEngine.test.ts:365-384` is the only existing touch of `migrateDoc`). Also route
`canvasBuilder.upsertCanvas` through `migrateDoc`: it loads via `storage.loadCanvas`
WITHOUT the funnel and re-saves with the original stamp (`canvasBuilder.ts:248-261`).
`GenImageNode`/`GenVideoNode` render `cancelled` gray, non-error — but both cards
branch `queued → generating → failed → else`, and `else` IS the ready branch
(GenImageNode.tsx:44-62, GenVideoNode.tsx:50-72): add an explicit
`status === "cancelled"` branch BEFORE `else` (reuse the `.generating.queued` gray or
add `.gencancel`; `AssetNode` untouched), and put the branching in a pure
`genStatusPresentation(status)` helper both cards call so it is testable in Node
(vitest env is `node`; no jsdom/@testing-library — C22). Map old→new words in the
5-row table in `status.ts` (`queued→queued, generating→running, ready→done,
failed→failed, cancelled→cancelled`). Write down that `rearrange`'s `isKeep` treats
only `generating` as in-flight, so cancelled cards pile like failed ones; and that a
v3 doc opened by an older build is silently stamped back to 2 (single-user desktop).

**P1.8 — Kernel handbook skeleton.** Create `docs/handbook/` with entry files (all in
docs-as-skills format): `index.md`, `commands.md`, `events.md`, `runs-and-processes.md`,
`media-plane.md` (stub until Phase 5), `plugins.md` (stub), `errors.md`. These are the
Docs Hub's kernel section; keep them current per §0.1.

**Gate:** `tests/protocol.test.ts` (schema round-trips, illegal transitions throw,
v2→v3 stamp + v1/v99 tolerance, `genStatusPresentation("cancelled")` is non-error,
the kernel import-rule grep); Chrome smoke of a hand-cancelled card; handbook skeleton
exists; chapter 17 vocabulary section written.

---

## Phase 2 — The command bus (3–5 days; the spine)

**Read first:** chapters 04 §5.6, 07 (ALL — §3.1 is the checklist), 15 (keymap).

**P2.1 — Bus.** `src/kernel/commands/bus.ts`: `registerCommand(spec, handler)`,
`dispatch(name, params, source?, pluginId?)`, `listCommands(filter?)`. Pipeline:
lookup (unknown → error naming 3 closest matches) → `availableWhen` guard
(`projectOpen` ⇒ `useProjects.activeId !== null`; `canvasOpen` ⇒
`activeId !== null && canvasStore.id !== null` — `canvasStore.id !== null` alone is
true only until the first project switch, because `leaveProject` never resets
`canvasStore.id` (only `loadDoc` writes it) and `getRf()` is never cleared, so on any
later gate screen shortcuts would mutate AND autosave the hidden stale canvas;
alternatively reset the store on leave — either way add a bus test for it; the
ProjectGate window is a real state) → zod parse (`BAD_PARAMS` with flattened detail)
→ `undo:"boundary"` ⇒ `snapshot()` → handler with `ctx {commandId, source, dispatch,
emit, log}` → emit `command.*` (stub to terminal until Phase 3) → append to the
**action log** (ring 200, `src/kernel/commands/actionLog.ts`). Node-safe, DOM-free —
and §4-clean: the bus must NOT import `canvasStore`/`useProjects` (`canvasStore`
imports `@xyflow/react` runtime symbols); app code injects
`bus.setAvailability({canvasOpen, projectOpen})` and a `snapshot` hook at wiring, from
an app-side registration file that `keymap.ts` never imports (`mouseTracker.ts` adds
a `window` listener at module load and would break `tests/keymap.test.ts` in Node).
Double-snapshot guard: dev-mode warn when `mutate` snapshots inside an active
command, keyed on an *active command* flag. Practically EVERY existing doorway
already snapshots itself (store actions, `pasteGraph`, `assignFrame*`, `spawn*Gens`,
`rearrange`, `takeScreenshot`, `mutate`'s default) — so every wrapped doorway
registers as `undo:"internal"` (or `"none"`); `boundary` is only for brand-new
handlers. `generateImages/Videos` also snapshot at settle via `rearrange`
(genFeature.ts:249-252, :840), outside any command window — the guard must not fire
on that (I5).

**P2.2 — Fix the two bypasses first.** Safe-delete (doorway 17) becomes
`workspace.deleteCanvas {mode:"safe"|"purge"}` — keep the direct-storage
implementation (it edits a canvas that is not open) but emit `canvas.changed` for the
target id and document why it cannot be undoable. Note that safe-delete ALSO mutates
the library (`retargetCanvasRoot` :214 / `purgeCanvasRoot` :217) and silently degrades
to purge when only one canvas exists (:202) — document both in the command's
description, or refuse the single-canvas case with a KernelError. `canvasBuilder`'s
non-live branch becomes part of `docs.buildCanvases` with per-canvas events;
`refreshTabs()` stays.

**P2.3 — Commandize every doorway** plus workspace/view/project actions (~40 commands).
Bodies move, they do not change. The set (command → today's function, verified
file:line; params are ids and plain values, never objects or callbacks):
- `canvas.ingestFiles` → `controller.ingestFiles` (:303); `canvas.importViaPicker
  {originClient?}` → `controller.importViaPicker(originClient, screenToFlow)` (:315)
  takes a FUNCTION parameter — the handler resolves `screenToFlow` via `getRf()`.
- `canvas.addGenerator` → `canvasStore.addGenNode` (:196); `canvas.addTextNote` →
  `addTextNode` (:213); `canvas.deleteSelection` → `deleteSelected` (:285);
  `canvas.duplicateSelection` → `duplicateSelected` (:299); `canvas.selectAll` →
  `selectAll` (:332); `canvas.clearSelection` → `clearSelection` (:337);
  `canvas.undo`/`canvas.redo` → `undo` (:169)/`redo` (:181); `canvas.connect` →
  `onConnect` (:131); `canvas.deleteEdge` → the `mutate` path in `FlowEdge.tsx:94-98`
  (missing from the doorway table).
- `canvas.copySelection` → `clipboard.copySelection` (:50); `canvas.pasteGraph {which,
  at}` → `clipboard.pasteGraph` (:63) — there is no export named `paste`;
  `pasteAt(screen)` (:112) is the keyboard chooser (it may open a context menu) and
  stays keyboard-side.
- `canvas.setNodeParams` → `updateNodeData` (:158, no snapshot) — but prompt edits use
  `commitPrompt` (:272, self-snapshotting) and `TextNode` patches per keystroke
  (TextNode.tsx:35): coalesce those or exclude them from the action log.
- `gen.run` → `generateImages` (:190) / `generateVideos` (:256) by node type;
  `gen.newGeneratorFrom` → `newGenFromImage`/`newVideoFromMedia` (kept in Phase 0;
  `genFeature.test.ts:17` imports them).
- `gen.addReferenceUploads` → `addRefUploads` (:473); `gen.setFrameUpload` →
  `setFrameUpload` (:535) — both await a native picker inside (register them
  `agentVisible:false`).
- `gen.assignFrame {sourceId, slot}` → `assignFrame` (frameAssign.ts; on-canvas
  images, `FlowCanvas.tsx:160`) AND `gen.assignFrameFromSpec {spec, slot}` →
  `assignFrameFromSpec` — two live functions, not one.
- `gen.spawnFrameGenerators {imageIds, slot:"first"|"last"}` → `spawnFrameGens` (:22);
  `gen.spawnIngredientGenerators {imageIds, kind, mode:"one"|"each"}` →
  `spawnIngredientGens` (:49).
- `gen.rearrange` → `rearrange` (:825); pile/curation ops: `gen.togglePick` (:684),
  `gen.toggleLike` (:677), `gen.expandStack` → `expandStackFor` (:716),
  `gen.expandBatch` (:692), `gen.recollapseBatch` (:695), `gen.deleteUnpicked` (:700),
  `gen.expandRefs` (:340), `gen.collapseRefs` (:380).
- `workspace.createCanvas` → `createCanvas` (:168); `workspace.switchCanvas` →
  `switchToCanvas` (:160); `workspace.duplicateCanvas` → `duplicateActiveCanvas`
  (:179); `workspace.deleteCanvas {mode}` → `deleteActiveCanvas(mode)` (:194);
  `workspace.renameCanvas` → `renameActiveCanvas` (:232); `workspace.jumpToCanvas`
  (:237); `workspace.cycleCanvas` (:242).
- `project.enter {id}` → TWO calls: `useProjects.openProject(id)` (sets `activeId`)
  THEN `controller.enterProject(id)` — `enterProject` alone leaves the tab strip empty
  and the gate showing (ProjectGate.tsx:29-32); `project.create {name, category}` →
  `createProject` (:95; returns `null` for disabled categories → KernelError);
  `project.delete` → `deleteProject` (:130); `project.leave` → `leaveProject` (:141).
- `view.set` → `appStore.setView` (:157).
- `library.addItemToCanvas {itemId}` → there is NO such export today:
  `addItemToCanvas(item)` is private to `ToolsRail.tsx:40` (used :141/:143) —
  export/move it first (e.g. `library/canvasIn.ts`); `library.screenshotToCanvas` →
  `LibraryView.takeScreenshot` (LibraryView.tsx:653-696; doorway 12d; hand-rolled id,
  C18); `library.sendNodeToLibrary {nodeId}` → `canvasBridge.sendToLibrary(nodeId)`
  (:17; direction canvas→library).
- `prompts.sendImageToCanvas {imageId, title}` → `canvasOut.sendPromptImageToCanvas
  (img, title)` (:12) takes a full `PromptImage` — the command takes ids and resolves;
  `prompts.pickForGenerator {genId, text}` → no function exists: it is a closure in
  `PromptPicker.tsx:91-102` (`updateNodeData` for generators, `useDocs.patchMasterPrompt`
  for docs) — extract `applyPromptToGenerator(genId, text)` first.
- `docs.buildCanvases {docId}` → `canvasBuilder.buildDocCanvases(doc)` (:269; called
  via dynamic import at DocsView.tsx:820).
- `terminal.toggle`/`terminal.clear` → `useTerminal.toggle` (:72)/`clear` (:86).

Queries (`undo:"none"`, `agentVisible:true`): `graph.get` (the COMPACT agent view —
whitelisted data fields, no RF internals, few KB), `workspace.list`, `system.status`,
`commands.list`.
While in `spawnGens.ts`, fix its wrong model ids (chapter 07 §8.5; :37 `"veo-3.1"`,
:67 `"nano-banana"` vs `models.ts` `"veo-3-1"`/`"nano-banana-2"`) by writing the SAME
object `addGenNode` writes (or a shared `makeGenData()`) — wire-preserving; the
omni-flash-vs-veo default decision belongs to P6.3b, not here, so spawned generators
do not change model twice. Also delete its local `refEdge` and call
`edgeRules.refEdge`: the local one stores the HANDLE id (`"frameFirst"`/`"frameLast"`/
`"ref"`, spawnGens.ts:18-20) as `data.slot`, while `FlowEdgeData.slot` is
`"first"|"last"|undefined` — `slotEdgeOf` never finds them, frame chips stay empty,
slot replacement adds a second frame edge, and ingredient edges are excluded from
`ingredientEdgesOf`. Saved canvases may already contain such edges: add a
normalization (`frameFirst→first`, `frameLast→last`, `ref→undefined`) to
`migrations.ts` with a test, under a `SCHEMA_VERSION` bump (§0 item 4; note it in
C21).

**P2.4 — Keyboard through the bus.** Two files, not one: `keymap.ts` holds the
`SHORTCUTS[]` table (19 entries), but copy/paste/delete/F2 live in
`useShortcuts.ts:46-71` (the `KEY_ACTIONS` layer), Ctrl+1..9 is special-cased in
`dispatchShortcut`, and the `editor.*` transport keys are handled inside
`LibraryView.tsx:969-992` and `Fullscreen.tsx:32-57` (those stay local — say so, or
list their commands). 8 of the 19 `SHORTCUTS` actions have no command (tool
select/hand, fitAll, zoomToSelection, zoomIn/Out/To, toggleCheatsheet, the Esc
cascade): add `tool.set`, `view.fitAll`/`view.zoomToSelection`/`view.zoomIn`/
`view.zoomOut`/`view.zoomTo` and `help.toggleCheatsheet`, or state that camera/tool
actions stay direct. `KEY_ACTIONS` ids already use `canvas.delete`/`canvas.copy`/
`canvas.paste` (keymap.ts:233-235) and will collide with command names — align the
two namespaces; `tests/keymap.test.ts:37-40` asserts the groups exactly. Keymap stays
data (`useKeymap` = the user's overrides in `bcv:keys`).

**P2.5 — Command palette.** `Ctrl+K`: fuzzy list of `listCommands()` filtered by
`availableWhen`; Enter dispatches params-less commands. Humans discover what agents
will see; daily proof the registry is complete.

**P2.6 — Actions panel.** Terminal gains an "Actions" chip: time, source badge, name,
duration, ok/error, Undo on the most recent undoable entry (snapshot undo is LIFO —
say so in the tooltip).

**Gate:** grep audit — no live UI file calls `controller.ingestFiles`,
`genFeature.generateImages`, `addItemToCanvas`, `sendPromptImageToCanvas`,
`buildDocCanvases` directly. `tests/commandBus.test.ts` (collision, near-name
suggestions, BAD_PARAMS, availableWhen gating incl. `canvasOpen` after a project
switch, boundary snapshot + undo round-trip via `createCanvasStore()` factory, action
log records failures). `history.test.ts` + `flowEngine.test.ts` + `keymap.test.ts`
untouched-green. Manual: every reachable ch. 07 doorway works (24 rows, 23 reachable —
doorway 6 `PlusButton` was deleted in Phase 0), Chrome AND Tauri. Skills
`bcv-kernel`/`bcv-plugin-author` updated with the command conventions.

---

## Phase 3 — Event bus + structured terminal (2–3 days)

**Read first:** chapters 09 §5.8–5.9, 04 §5.6, 14 §6.

**P3.1 — Hub.** `src/kernel/events/hub.ts`: `emit(name, payload, ctx?)`,
`on(name|prefix|"*", cb)`, `emitThrottled(key, …, ms)` coalescing bursts (keep last).
Delivery via `queueMicrotask` (same reasoning as `onEdgeCreated`,
`canvasStore.ts:38-40`) — except `work.pendingChanged`, which is delivered
synchronously (P3.2). Spike fake timers vs microtasks before relying on them:
vitest's default `toFake` excludes `queueMicrotask`. DOM-free.

**P3.2 — Sources.** Command bus emits for real. `canvasStore` emits `canvas.changed
{canvasId, rev}` **throttled ~10/s** (drags fire per pointer move); it means "rev
moved", NOT "content changed" — `rev` bumps on selection clicks, rename, viewport
moves, the `refreshEdges` rAF and hydration; gate the emit on `s.id` (the
`createCanvasStore()` test factory would otherwise emit `canvasId: null`); Phase 5
consumers must not treat it as a content signal. `saveNow` → `canvas.saved`, emitted
only after the IDB put (controller.ts:49). `openCanvas` → `canvas.opened`
(`openCanvas` is not exported and is the only prod caller of `loadDoc`; five test
files call `loadDoc` in `beforeEach` — keep `loadDoc` pure). `onEdgeCreated` stays for
genFeature; the store also emits `canvas.edgeCreated`; new consumers use the hub
only; document the ordering of the two delivery paths for one connection. Replace
the **7** hand-placed `bumpQueue(±n)` sites (genFeature.ts:174,246,316,530,566;
controller.ts:296,311 — the other 3 were in `imageGenFeature.ts`, deleted in Phase 0)
with `work.pendingChanged {delta}` events + one adapter keeping `appStore.queuePending`
for StatusBar/EmptyHint. Deliver `work.pendingChanged` SYNCHRONOUSLY (`bumpQueue` is
synchronous today, and `flowEngine.test.ts:305,328` read `queuePending` right after
an await) and install the adapter at module evaluation in a module the tests already
import — there is no kernel bootstrap in tests (`initApp` runs only from
`BrollCanvasApp.tsx:54`), so an adapter registered there would be absent in vitest
and `toBe(0)` would pass vacuously; add a positive test (10 → 0). The controller's
other telemetry (`canvas.switch`, `ingest.job`, `ingest.dropped`) either becomes
`ingest.*` events in the P1.3 catalog or is logged as staying console-only. Delete
`bumpQueue` when callers are gone.

**P3.3 — Structured terminal.** `TermEntry` gains optional `ctx?: EventCtx` AND
`ts?: number` (`time` is a locale string — nothing numeric to order against events)
(back-compatible; `formatEntry` appends `plugin=… run=… node=…`). `term.withCtx(ctx)`
sugar. Terminal subscribes to `command.failed` and renders it — existing narration
keeps working AND the bus becomes a source. `run.statusChanged`: nothing emits it
until Phase 4, and `jobQueue` already `term.error`s every failure while
`flowEngine.test.ts` asserts exactly ONE error entry per failed job — default: defer
that subscription to P4.4; if you wire it now, emit from `jobQueue`'s `onPhase` and
remove the direct `term.error` in the same commit. Never bridge `"*"` into the
terminal — a wildcard would evict real errors from the 600-entry cap. Add "Copy for
AI" on error entries: `{entry, lastActions: tail(5), engineBanner, appVersion}` as
JSON — no version exists in `src/` today: add `define: { __APP_VERSION__ }` (from
package.json) in vite.config.ts plus a `.d.ts`.

**P3.4 — Correlation.** Thread ctx dispatch → handlers →
`generateImages/Videos(genId, opts?)` (genFeature.ts:190,258) →
`GenerateRequest`/`GenerateVideoRequest` (engine.ts:77-88,120-131) → `submitJob`
(`JobOptions.ctx?`) → queue narration — three additive extensions, all named.
Entries with `nodeId` are clickable → center canvas: widen `pendingFocus` from
`{key: "lineId"|"markId"}` (matched against `node.data[key]`) to
`key: "id" | "lineId" | "markId"` so it can target a node by id (P9.1 reuses this).

**Gate:** `tests/eventBus.test.ts` (throttle coalesces, wildcard, ctx passthrough,
no-Blob payload assertion helper); 3-second node drag ⇒ ≤ ~10 `canvas.changed`/s
(fake timers); `queuePending` counts correctly on a 10-file drop (10 → 0, positive
assertion); `flowEngine.test.ts` still sees exactly one error entry per failed job;
chapter 17 event catalog written; handbook `events.md` filled.

---

## Phase 4 — Runs, cancellation, the Processes tab (4–6 days)

**Read first:** chapter 09 (all), 10 §1.

**P4.1 — RunRecord + registry.** `src/kernel/runs/runRegistry.ts`:

```ts
export interface RunRecord {
  runId: string; kind: "gen.image"|"gen.video"|"ingest.probe"|string;
  label: string; pluginId?: string;
  nodeId?: string; canvasId?: string; commandId?: string;
  status: RunStatus; error?: KernelError;
  createdAt: number; startedAt?: number; endedAt?: number;
  progress?: { pct?: number; note?: string };   // plugin-enriched
  cancel?: () => void;
}
```
`createRun`, `transition` (via `assertTransition`, emits `run.statusChanged`),
`progress(runId, pct, note)` (emits throttled `run.progress`), `getRuns`,
`attachCancel`. Last 100 finished kept in memory; persistence Phase 12.
**The kernel guarantees the lifecycle; plugins enrich** — encode that split in the
handbook `runs-and-processes.md`.

**P4.2 — KernelApi.** `src/kernel/kernel.ts`: `{dispatch, on, getRuns, cancelRun,
getSnapshot}` where `getSnapshot()` = `{project, canvas: graph.get, runs: active,
engineMode, queue: queueStats(), pending, media: mediaStats() (Phase 5)}` — the one
JSON an agent reads to orient.

**P4.3 — Cancellation end to end.** Nothing crosses queue → engine → transport today:
`JobOptions.run` is a zero-arg closure built in `engine.ts` (jobQueue.ts:21) and the
engine calls `transport().generateX(req)` with ONE argument (engine.ts:106,152) — so
a signal cannot reach `flowClient` as the v2 text assumed. Thread a per-job ctx:
`jobQueue` owns an `AbortController` per job and calls `run(ctx: {signal, progress})`;
the engine forwards ctx into the transport (`generate*(req, ctx?)`; `flowTypes.ts:61-64`
and `placeholder.ts` mirror the signature); `flowClient` passes `signal` to every fetch
and races the poll sleep against abort. Error path: add `CANCELLED` to `FlowErrorCode`
(or as a KernelError code) and `cancelled` to `JobPhase`; `fetchJson`/`fetchBytes` wrap
EVERY throw — including `AbortError` — into a red `NETWORK` failure
(flowClient.ts:109-120, 142-149), so check `signal?.aborted || e.name === "AbortError"`
BEFORE wrapping; `jobQueue` logs a cancel at info level and emits
`onPhase("cancelled")`; `genFeature`'s catch marks any rejection `failed` today
(:244/:314) — branch on the code → `updateNodeData({status:"cancelled"})` (no
snapshot). Cancelling a waiting job removes it from its lane; a cancelled `running`
job must not keep its concurrency slot until the transport settles — race `run()`
against the abort. `submitJob` keeps returning a bare `Promise<T>` (the engine returns
it directly; tests await it); the engine attaches `cancel` to the RunRecord instead.
Card data carries no `runId` until Phase 12: index the registry by `nodeId` and have
cards' ✕ dispatch `run.cancel {nodeId}` (or pull `runId` on cards into the v3 bump);
add `run.cancel`, `run.cancelAll`. `placeholder`: the headless path returns
synchronously (no cancel window in tests); the DOM video path's long part is the
`MediaRecorder` rAF loop (placeholder.ts:130-145) — abort inside the rAF tick and stop
the recorder/tracks. Honesty line in the terminal: FlowPilot may still finish
server-side; we stopped listening.

**P4.4 — Adopt runs.** `engine.generate*` creates the RunRecord (ctx from Phase 3),
transitions on queue phases, attaches cancel. `enqueueProbe` wraps each probe in an
`ingest.probe` run. RunRecords hold ids and strings only — never Blobs or nodes.

**P4.5 — Stall visibility (honest watchdog).** In-page code cannot detect its own
crash; it CAN detect stall: 15 s sweep flags any `running` run with no
progress/status event for `staleAfterMs` (default 120 s) as `stalled` (yellow in the
UI, not a status change). Wire `flowClient`'s poll loop to `run.progress` notes
("still queued at Google, 45 s") through the P4.3 ctx channel (`ctx.progress` /
`RunHandle`) so flow runs never look stalled while polling — the transport's existing
`onPhase` parameter is never passed by `engine.ts` (engine.ts:105-114, 151-162), so
the `flowClient.ts:232/259` and `placeholder.ts:152/156` phase calls are dead in
production and the only phase source today is `jobQueue`.
`pollTimeoutMs` remains the real TIMEOUT. App-restart interruption: extend the
existing `migrations.ts` stale-card rule to write status `"cancelled"`? NO — keep
`failed "Interrupted"` wording but map it to run status `interrupted` in the history
(Phase 12); do not change user-visible behavior here.

**P4.6 — The Processes tab.** `src/processes/ProcessesView.tsx` + `view:"processes"`
+ TopBar button (hardcoded now; Phase 7 converts it — that conversion is the proof
contributions work). Contents: active runs (label · plugin · node-link · status ·
waited · elapsed · progress · Cancel), recent finished, queue stats (`queueStats()`
finally has a production caller), ingest depth (the `IngestQueue` instance is
module-private, controller.ts:252, and `queuePending` mixes gen + ingest — export an
`ingestStats()` or derive it from the Phase 3 `work.pendingChanged` stream; ingest
probes are not abortable, their `RunRecord.cancel` stays undefined), action-log tail,
ONE shared engine chip (engine mode is a module variable and today's `EngineChip`
re-renders via a terminal-count subscription hack — emit an event on `setEngineMode`
or move the mode into a tiny store), and counters (terminal entries, media stats from
Phase 5). Renders fine with zero runs. Name it **Processes** everywhere (not Task
Manager).

**Gate:** `tests/runs.test.ts` (transition matrix; cancel-while-queued never calls
the transport; cancel-while-running aborts the poll promptly under fake timers —
tested against the mocked flow transport with a never-completing poll; cancelled card
not snapshotted, NO error-level terminal entry on cancel, and survives reload via v3
schema). `flowEngine.test.ts`
extended. Manual: 4-batch, cancel two mid-flight → two cancelled, two complete;
Processes reflects live; undo does not resurrect statuses. Handbook
`runs-and-processes.md` written with the guarantee/enrich split and the CONFIG_MISSING
error story.

---

## Phase 5 — The Media Plane (3–5 days) — THE CORE OF THE APP'S FEEL

**Read first:** chapters 08 (all), 11 §1, 14 §6.3(a).

The user's requirement, verbatim intent: *videos already loaded are not re-read just
because tabs change; the docs must tell the complete story of how this is achieved.*
Today this is true by discipline; this phase makes it true by law, with instruments.

**P5.1 — MediaService.** `src/kernel/media/mediaService.ts`, a PROMOTION of existing
code, not a rewrite:

```ts
export interface MediaService {
  url(h: MediaHandle): Promise<string>;          // wraps posterUrls memoization +
                                                 // toMediaSrc/convertFileSrc for files
  posterUrl(h: MediaHandle): Promise<string|null>;
  meta(h: MediaHandle): Promise<MediaMeta|null>; // served from the probe cache
  stats(): { urls: number; blobBytesEstimate: number; probeCacheHits: number;
             probeCacheMisses: number; activeVideoSlots: number };
}
```
Internally delegate to the memoization `posterUrls.ts` holds today (keep its
never-revoke behavior — it is why the app feels instant; GC is a measured, later
decision) — but `posterUrls.ts` imports React (the hook) and `platform.ts` imports
`@tauri-apps/*`, and `src/kernel/` may import neither (§4): split `posterUrls.ts`
into a DOM-free `src/kernel/media/urlCache.ts` (map + mint + stats) and the React
hook that wraps it, and inject `fileUrl: toMediaSrc` at wiring instead of importing
`platform.ts`. In Node `makeObjectUrl` returns null (posterUrls.ts:13-17) — the gate
test stubs `URL.createObjectURL` and uses `fake-indexeddb`. Emit `media.urlMinted` on
first mint (instrumentation only). The URL cache is the only minter for BLOB-STORE
keys; the other never-revoked minters — `libraryFs.ts:241` (`browserUrls`),
`LibraryView.tsx:488` (`editorBlobCache`), `:563` (`shotVidCache`, which also keeps an
offscreen `<video>` per src forever — a decoder-slot leak), `platform.ts:59/109` —
are owned and counted by MediaService, and `primePosterUrl(replace=true)`
(libraryStore.ts:488/494) must revoke the URL it orphans.

**P5.2 — The probe cache (kills re-probe cost).** Probing is deterministic → cache
`MediaMeta` keyed by `path + size + mtime` in a new `broll-kernel` DB store
`probeCache`; the record is `{meta, posterKey}`. Two gaps to close first, or the gate
cannot pass: (a) posters are stored per NODE id (`poster:<nodeId>`, controller.ts:273)
and a re-dropped file gets a new node id — decide content-keyed shared posters
(`poster:h:<cacheKey>`, a rule-7 decision) or an explicit, documented byte copy;
(b) `DroppedFile` is `{path, name, ephemeral}` — the browser `File` is discarded at
platform.ts:59/109, so `size`/`lastModified` are unavailable: extend `DroppedFile`
with `size` and `lastModified`; on Tauri that is one `stat()` IPC per file via
plugin-fs (imported only in canvasBridge/libraryFs today). `enqueueProbe` consults the
cache first; hit ⇒ hydrate instantly, no decoder touched, count a `probeCacheHits`.
The Library already has a hash-keyed cache — P5.2 targets the canvas path. Every DB
today is `openDB(name, 1, {upgrade})` and stores can only be added on a version bump:
create `src/kernel/services/kernelDb.ts` with `KERNEL_DB_VERSION` + an idempotent
`upgrade(db, old)` (Phases 7, 8, 10 and 12 add stores through it), and add
`broll-kernel` (and the already-missed `broll-prompts`) to the factory-reset list
(`SettingsView.tsx:74`) now. Re-dropping a 500-file folder must be near-instant.

**P5.3 — The seven golden rules** — write them in handbook `media-plane.md`, enforce
in code review, and instrument each:
1. Bytes are written once (blob store or disk); everything else passes
   keys/`MediaHandle`s. No blob copies between slices.
2. One object URL per key per session — every tab shares it.
3. Disk video never enters JS memory for display: `<video src=assetUrl>` streams with
   range requests (a Tauri-runtime property); `fetch()` on media only for explicit
   byte work (hashing, export). Standing violation to resolve: the Library editor
   `fetch()`es any file-served video ≤ 80 MB whole for DISPLAY to un-taint its canvas
   (LibraryView.tsx:465-500) — either a named rule-7 exception or serve asset
   responses with CORS headers (a Rust check).
4. Events and commands carry handles, never Blobs/ArrayBuffers (protocol comment +
   a test helper that asserts payload shapes).
5. Tab switches cost zero media work: canvas stays mounted; stores + URL cache
   persist; probes come from the cache. Instrument: `stats().urls` must not change on
   a tab-switch loop. (Every ready `GenVideoNode` resolves its clip URL at render,
   GenVideoNode.tsx:23 — every generated clip on an open canvas is resident in RAM;
   count it in `blobBytesEstimate`.)
6. Decoders are the scarce resource: per surface one hover `<video>`, one fullscreen,
   `IngestQueue(2)` — TWO instances today (controller.ts:252, libraryStore.ts:93).
   `activeVideoSlots` counts mounted `<video>` elements via a tiny registry EVERY
   mount site reports to: six live sites (AssetNode:90, GenVideoNode:75,
   Fullscreen:101, LibraryView:378, LibraryView:1152, DocsView:598) plus 3 offscreen
   creators. Fix first: the clip editor is mounted TWICE (`LibraryEditor` in the
   hidden canvas-wrap, BrollCanvasApp.tsx:77, and `<Editor/>` in LibraryView:1390) —
   two `<video>`s for one clip; `activeVideoSlots` is not trustworthy until that is
   gone.
7. If bytes must be duplicated, the duplication is a named, documented decision in
   chapter 17 — never an accident.

**P5.4 — Cross-tab flow contracts (the choreography the user described).**
1. **Library ← Canvas.** Send-to-Library COPIES clip + poster into
   `libmedia:`/`libposter:` (libraryStore.ts:485-496) while `genvid:` stays, and the
   two librarification doors use different identities (`sendToLibrary` hashes bytes →
   `br_…`; `openMediaEditor` uses `c<hash(blobKey)>` without reading bytes) — the same
   clip can become two library items. Pass `mediaBlobKey`/`posterKey` REFERENCES
   instead of blobs through `canvasBridge.sendToLibrary`/`ingestExternal`; unify
   identity by fingerprinting the stored blob (a 256 KB read — the derivation is
   spelled out in Phase 11); record any remaining copy per rule 7. Auto-ingest stays
   event-driven: library listens (when its store is inited) to
   `node.statusChanged`/`canvas.changed` for canvas-root maintenance — no storage
   scans on tab switch.
2. **Documents completeness.** Docs plugin maintains a completeness index
   (`lineId`/`markId` → done/missing), computed incrementally; `LinesNav` reads the
   index. No polling. Its inputs are node DATA changes, not status: "done" in
   `LinesNav` = a result of the stamped generator has `picked` (LinesNav.tsx:72-80)
   plus `mark.clip` from the doc, and pick/like are `updateNodeData` patches that
   never change `status` — so the inputs are `picked`/`liked` data changes +
   `mark.clip` + `canvas.opened`. Today's computation is live-canvas-only: decide
   cross-canvas (one scan on project enter) vs live-canvas-only and log it.
   Auto-adding nodes remains `docs.buildCanvases` (already a command).
3. **Studio feed (consumed in Phase 9).** A kernel selector publishes the pool:
   every node with type `genVideo`, or `asset` with `kind:"video"`, whose
   `status === "ready"` (the literal for both types — cards never become `done`;
   extract `isReadyVideo`, FlowCanvas.tsx:367-371, into the kernel selector and
   decide whether `stacked` pile members are included) → `MediaHandle[]` + meta,
   emitted as `studio.poolChanged` (throttled, ids only). Handle resolution: `blobKey`
   → blob, `ephemeral` → url, else file (assets can be blob-backed with `path: ""`).
4. Fix the lazy-`init()` trap while here: `initApp` explicitly awaits
   `useLibrary/useDocs/usePrompts` init before `enterProject` side-effects
   (`pruneCanvasRoots`) and before plugin activation (Phase 7). Memoize each `init()`'s
   in-flight promise (StrictMode double-run — none of the three do today).
   `useLibrary.init` warms an object URL for EVERY `mediaBlobKey`
   (libraryStore.ts:232-235 — reads whole clips into RAM) and `usePrompts.init`
   likewise: drop the eager warm-ups or count them in `blobBytesEstimate`. Boot trace
   to the terminal.

**P5.5 — The complete story, written.** `docs/handbook/media-plane.md` gets the
life-of-one-video trace: generated on canvas (bytes → `genvid:` once) → visible in
Studio (same handle, same URL) → cataloged in Library (key reference or hash-dedup)
→ referenced by a Document line (`lineId` stamp) — with "what does NOT happen"
called out at each arrow (no re-read, no re-probe, no copy). Also update guide
chapter 08 to point at the service.

**Gate:** `tests/mediaPlane.test.ts` (URL memoization with `URL.createObjectURL`
stubbed + fake-indexeddb; probe cache hit path skips the probe fn; handleId
stability; stats). Instrumented manual: switch through all tabs
5× → `stats().urls` unchanged, zero probe misses; re-drop a folder → cache hits
logged, cards ready near-instantly. Processes tab shows media counters. I11 is now
enforced by tests, not vibes.

---

## Phase 6 — Node-type & data-type registries (3–5 days)

**Read first:** chapter 05 (§5.6, §5.17), 07 §7.

**Order (fixed by pre-flight):** P6.1 → P6.2 → P6.3 (manifests transcribed, default
UNCHANGED) → P6.4 (rewrite; characterization byte-for-byte) → P6.3b (the
default-model decision, its own commit that re-baselines) → P6.5 → P6.6.
`isValidConnection` itself depends on the default
(`videoRefsAllowed(d.videoModel ?? DEFAULT_VIDEO_MODEL, …)`, edgeRules.ts:53), so
flipping the default flips every `{videoModel: undefined, mode: ingredients, video
source}` cell — a P6.1 baseline cannot stay green through a default change.

**P6.1 — Characterization FIRST.** `tests/edgeRules.characterization.test.ts`:
generate the full grid programmatically — 7 source types × 7 target types × 7 handles
(incl. `null`) = 343 cells, × the 9 predicate variants (videoModel × videoMode;
"kind" means `AssetKind`), plus self-loop/missing-node cases; record
`isValidConnection` verdicts and `buildEdgeForConnection` outputs (kind, slot, forced
note handle, deletable) and snapshot `refEdge`/`resultEdge` outputs with
`toMatchSnapshot()` (~350 cells, not ~100 hand-written assertions). Assert the
asymmetry that text→text notes are buildable today (`buildEdgeForConnection`'s text
branch does NO validation, edgeRules.ts:62-72; `FlowCanvas`'s `onConnectEnd` is a
forgiving drop) and the two "wrong-mode but valid" cells (`ref` in frames mode, frame
slots in ingredients mode — mode-gating lives in `VideoGenNode.tsx:277-309`, not in
edgeRules). Safety net for the swap.

**P6.2 — Data types.** `image`, `video`, `media` (union used by asset `out`),
`annotation`. `dataType.color` is for docs/minimap only — all media handles share the
same orange `#ff8a3c` today and only annotation differs; handle CSS is unchanged.

**P6.3 — Six manifests**, transcribing chapter 05 §5.6 with TODAY's defaults: `asset`
(out `out:media` with a per-port resolver `resolveType: (data) => data.kind` —
legality is decided at runtime by `data.kind` via `isImageSource`/`isVideoSource`,
and a placeholder asset is born `kind:"video"` (C12) and validates as a video source
until probed), `genImage` (system in, out image), `genVideo` (system in, out video),
`imageGen` (ref:image many; defaults from `models.ts`), `videoGen` (ref image|video
many with a `connectionPredicate` carrying `videoRefsAllowed(model,mode)`;
frameFirst/frameLast image capacity 1), `text` (note-out:annotation). Every NON-text
node also renders a target handle `note` (`NoteAnchor`, noteBits.tsx:12), and a note
dropped on `in`/`ref`/`frameFirst` is valid and rewritten to `note`: add
`{id:"note", dataType:"annotation", direction:"in", capacity:"many"}` to the five
manifests plus the rule "annotation matches any node with an annotation-in port".
`ui.minimapColor` is dynamic for three types (`data.avgColor ?? "#4a4a55"`) and
`#2dd4bf` for text by fall-through: type it
`string | { fromData: "avgColor"; fallback: string }` (JSON-serializable) and give
text an explicit color. Agent descriptions with param hints on each. The dual-default
bug (ch. 07 §8.20) is fixed in P6.3b, after the rewrite.

**P6.4 — Regenerate the rulebook.** Rewrite `edgeRules.ts` INTERNALS to consult the
registry (type compatibility + capacity + system-port rejection + predicate + the
annotation force-to-note case), exported signatures IDENTICAL. Characterization must
pass byte-for-byte. Keep mode-gating a UI affordance (programmatic wiring depends on
edgeRules staying mode-agnostic); decide reproduce-or-fix for text→text notes and log
it; the registry must not re-validate stored edges on load. Then drive `nodeTypes` +
`minimapColor` in `FlowCanvas` from manifests (component strings resolve via a small
map — React stays out of the kernel).

**P6.3b — The default video model (own commit, AFTER P6.4; ask-first per §0 item 5).**
The v2 text called `"omni-flash"` "current dock behavior, free tier": dock behavior
is TRUE (`addGenNode` writes omni-flash) but the tier claim is INVERTED —
`WIRE_MODEL` maps `veo-3-1` → "Veo 3.1 - Lite [Lower Priority]" (free) and
`omni-flash` → "Omni Flash" (240 credits); only `testMode: true` hides this. Choosing
omni-flash changes what every videoModel-less node submits once testMode is off, so
the choice goes on the Phase 6 session's ask-first list. Whatever is chosen: change
`DEFAULT_VIDEO_MODEL` itself (`models.ts:109`, `"veo-3-1"` today) and fix
`videoModelById`'s fallback (`VIDEO_MODELS[1]`, models.ts:114 — index-based, currently
omni-flash, which is why spawned generators RUN veo-3-1 but DISPLAY Omni Flash).
There are FIVE fallback sites, not two: `generateVideos` (genFeature.ts:260),
`isValidConnection` (edgeRules.ts:53), `allowedRefKinds` (genFeature.ts:467), the
`planDuration` literal (batchOps.ts:25), and the display fallback in
`videoModelById`; `addGenNode` and the manifest read the same constant. Grep gate:
the `"veo-3-1"` literal appears only in the catalog + `WIRE_MODEL`. Re-baseline the
characterization in this commit and list the flipped cells in the commit message.

**P6.5 — `nodes.describe {query?}`** command returning manifests' agent sections +
port tables — the future gateway tool that teaches a small model what connects to
what.

**P6.6 — Capacity in one place.** `capacityConflicts(edge, edges) → { duplicate:
boolean; evict: Edge[] }` in the registry; FIVE existing sites with two semantics and
a side effect call it: (a) the store rejects exact duplicates silently
(canvasStore.ts:133-145); (b) `onEdgeCreated` evicts the previous slot occupant in a
microtask (genFeature.ts:789-807 — moving it into `onConnect` would change
intermediate state, so keep the timing); (c1) `setFrameUpload` evicts (:558-565);
(c2/c3) `assignFrame`/`assignFrameFromSpec` evict AND delete the previous `frameClone`
node + its edges — that cascade stays caller-side. Behavior identical.

**Gate:** characterization green on the new implementation; `nodes.describe`
snapshot test; `history.test.ts` edge case strengthened and green (today it connects
imageGen→videoGen on `in` — illegal, so no edge is created and the assertion is
vacuous: use asset→videoGen `ref` and assert 1 edge before delete); manual
legal/illegal connection sweep; frame-slot replacement still replaces. Handbook note:
77 `type === "…"` string switches across 31 files stay hard-coded after Phase 6 — a
third-party node renders and connects but is invisible to piles/curation/displayable/
Send-to-Library; say so. Skills updated (`bcv-plugin-author` gains the node-manifest
recipe).

---

## Phase 7 — Plugin host, citizenship SDK, settings/secrets, themes, core conversions (5–8 days)

**Read first:** chapters 14 §7.4, 13, 15 (styles tokens), 03 §7.5.

**P7.1 — Host + PluginContext (the citizenship contract in code).**
`src/kernel/plugins/host.ts`: `registerPlugin(manifest, activate)` where
`activate(ctx: PluginContext): void | Deactivate`.

```ts
interface PluginContext {
  id: string;
  log: TermChannel;                        // pre-stamped pluginId channel
  commands: { register; dispatch };        // register auto-namespaces + stamps source
  events: { on; emit };                    // emit auto-stamps ctx.pluginId
  runs: { start(kind,label,opts?): RunHandle; }  // RunHandle: progress(), done(), fail()
  tabs: { add({id,title,order?,scope,component}) };
  nodeTypes: { register(manifest, components, executor?) };
  dataTypes: { register(m) };
  themes: { register({id,name,tokens}) };
  settings: { get(key), onChange(cb) };    // values from the declarative store, secrets included
  media: MediaService;                     // handles only — no raw blob APIs exposed
  storageBlobs(prefix): { get; set; delete };  // namespaced posters access
  ui: { toast(msg, level?) };              // Prompts/Docs use useApp.toast today
  docs?: never;                            // docs come from the manifest, not runtime
  kernel: Pick<KernelApi,"getRuns"|"getSnapshot">;
}
```
Host guarantees (I13): every handler/executor call is try/caught — a throw becomes a
structured terminal error under the plugin's channel + a failed run; a plugin that
throws during `activate` is marked `failed` (visible in Settings → Plugins and the
terminal) and the app keeps running. Deactivate must unsubscribe everything the ctx
handed out (the ctx tracks registrations and bulk-cleans — authors cannot leak).

**P7.2 — Declarative settings & secrets (zero manual management).**
Manifest `contributes.settings: SettingSpec[]` drives everything:
1. Settings → Plugins → <name> auto-renders the form from the specs (secret fields
   masked, with a "set/replace" flow, never displayed back).
2. Storage: non-secrets in a `broll-kernel` `settings` store, keyed
   `<pluginId>.<key>`. Secrets: Rust commands `secret_set/get/delete/has(service:
   "bcv/<pluginId>", key)` using the `keyring` crate (Windows Credential Manager) with
   its `windows-native` feature enabled — v3 silently uses a mock store that persists
   nothing without it; browser mode falls back to IndexedDB with a visible "stored
   unencrypted — dev mode" warning. Secrets NEVER appear in events, logs, snapshots,
   or `graph.get`.
3. Runtime: `ctx.settings.get(key)`; executors call
   `ctx.settings.require(key)` which throws the canonical
   `CONFIG_MISSING` KernelError (§3.1) with the exact Settings path in `detail`.
4. Add the missing FlowPilot settings section here (baseUrl, testMode with a scary
   confirm spelling out credit spend, concurrency, projectId). Reality today:
   `setFlowConfig` is `Object.assign` on an in-memory object with NO persistence, no
   Settings toggle exists, `testMode` has no UI, and the only engine switch is the
   Terminal-header `EngineChip` (flow↔placeholder, toast, no confirm). Persist the
   section in `broll-kernel` settings and re-apply it at boot BEFORE the first job;
   move `EngineChip` into this section. This CREATES the credit-spend confirm (C15)
   — money path, ask-first (§0 item 5). Closes chapter 09 §8.7's "code-only config"
   gap.
5. Migrate the one existing secret path: `docsStore.aiStructure` reads
   `OPENROUTER_API_KEY` via `invoke("env_var")` and sends it as a Bearer header
   (docsStore.ts:299-320) → a `docs.openrouterApiKey` secret spec. `env_var` is a
   GENERIC env reader — after Phase 8 any full-trust plugin could read any variable:
   remove it or namespace-restrict it (ask-first: security posture; C30).

**P7.3 — Tabs become contributions.** `appStore.view` widens to `string`; TopBar +
`BrollCanvasApp` render from the tab registry (canvas keeps the special
always-mounted-hidden treatment — I9); `view.set` validates against registered tabs.
Widening produces ZERO tsc errors (every consumer is `view === "x"` or a literal
argument), so the compiler is NOT the checklist: run an explicit grep audit
(`view ===|view !==|setView(|\.view\b` — 9 sites in 6 files, `useShortcuts` included)
and either keep a nominal `TabId` brand or rely on `view.set`'s runtime validation.
(The dead `"gallery"` union member was removed in Phase 0.)

**P7.4 — Theme tokens + contribution (1–2 days — size it honestly).** Below `:root`,
`styles.css` has 289 lines with a literal color (92 distinct hex, 77 distinct rgba),
~185 font-size literals over 12 sizes, ~20 radius values (only 4 uses of `--radius`)
and 44 shadow literals; plus 28 literals in TSX (FlowEdge stroke colors, FlowCanvas
minimap/background, Timeline canvas-2D); React Flow's own `--xy-*` vars and the RF
override block (styles.css:238-279) are untouched by our tokens. Define a semantic
token set (~40–60), replace mechanically, read the JSX sites via
`getComputedStyle(...).getPropertyValue`, EXCLUDE persisted `avgColor` fallbacks, and
tokenize the RF override block. Fonts: Google Fonts are fetched in `index.html`; a
theme can swap to installed fonts via `--font-ui`/`--font-head` but cannot ADD a web
font — add a `--font-mono` token (4 hard-coded monospace rules), an optional
`fontFaces`/`css` field in the theme contribution, and note the offline fallback
(Segoe UI) and CSP allow-listing if a CSP is ever set. `themes.register` applies a
token override map to `:root`; theme picker in Settings; ship one alternate built-in
theme as proof. After this phase, "a plugin that recolors the entire app" is a
manifest + token map — zero source edits. Catalog the token list in the handbook
(`theming.md`).

**P7.5 — Convert core tabs to core plugins (dogfood order):**
1. **Processes** (Phase 4's tab — newest, zero coupling) → `src/plugins/processes/`.
2. **Prompts** → `src/plugins/prompts/` — the LIGHTEST cross-importer, not a
   zero-coupling one (ch. 14 §6.1: no outside reader/writer of the store; §6.4: "most
   self-contained"): the slice touches `useApp` (toast + the `promptPicker` request
   state), `canvasStore` (canvasOut, PromptPicker), `getRf`, `posterUrls`,
   `getStorage`, and dynamic-imports `docsStore` (PromptPicker.tsx:94); the picker is
   opened from ImageGenNode:167, VideoGenNode:221 and DocsView:751. Conversion
   checklist: `ctx.media` for URLs, `ctx.storageBlobs("promptimg:")`, dispatch for
   canvasOut/pick, `ctx.ui.toast`, move the `promptPicker` request state into the
   plugin behind a `prompts.openPicker` command, a `docs.setMasterPromptText` command
   instead of importing docsStore, and a registry probe (`commands.has("prompts.pick")`)
   at the three 📖 sites so the buttons feature-detect. Move tab + PromptPicker +
   canvasOut + `prompts.*` commands; fix the double-mount (ch. 14 §8.7;
   BrollCanvasApp.tsx:90 + DocsView.tsx:894) — the plugin owns exactly one mount.
   Moving `src/prompts` breaks `tests/prompts.test.ts:2-3` unless shimmed.
3. **Settings** → `src/plugins/settings/`. `settingsSections` and the factory-reset
   registry are KERNEL services callable from non-plugin code — three of the four
   existing sections belong to slices left unconverted here (docs extras → `useDocs`,
   shortcuts → `useKeymap`, library hygiene → `useLibrary`). Reset today is a
   hard-coded list of 5 DB names + a `bcv:*` sweep (SettingsView.tsx:74) that misses
   `broll-prompts` and would miss `broll-kernel`/`broll-studio`; registry entries
   carry `{dbName, close?()}` because `deleteDatabase` is `blocked` while the app's
   own handles are open; reset also clears `bcv:engine-mode` and `bcv:keys`, the
   action log, run history, probe cache, and — with a separate confirm — keychain
   secrets (fixes ch. 14 §8.14).
4. **Terminal** → the log SERVICE becomes `src/plugins/terminal/` with the per-plugin
   channel dropdown, but the Terminal is NOT a tab: `TerminalPanel` is a right-docked
   flex sibling inside `.canvas-wrap` (visible only on the canvas; ToolsRail's toggle
   on Docs flips an invisible panel) and imports `gen/engine` (EngineChip),
   `docs/docsStore` + `docsCore` (Doc JSON button) and `useApp.inspectorW`. Either add
   a `panels`/`rail` contribution point to `PluginContext` or keep the panel UI as
   kernel chrome and convert only the service; first move `EngineChip` → the P7.2.4
   FlowPilot section (money-path UI) and Doc JSON → the docs slice. The one-phase shim
   at the old path must re-export `log, term, useTerminal, formatEntry, TermEntry,
   TermFilter` (ToolsRail.tsx:12, flowEngine.test.ts:23).
Each converted plugin ships `docs/index.md` (docs-as-skills format) from day one.
Library, Docs, Canvas stay unconverted here — they are the heavy cross-importers;
log their coupling lists as backlog in chapter 17. **They remain fully functional
tabs throughout — conversion is re-plumbing, never removal.**

**Gate:** `tests/pluginHost.test.ts` (registration/cleanup, error containment: a
plugin whose activate throws does not take down boot; ctx.log stamps pluginId;
settings.require throws CONFIG_MISSING with the right detail; secret round-trip
mocked). Disable prompts plugin in code → app boots, tab absent, 📖 hidden by the
registry probe at all three sites. Theme switch repaints live. FlowPilot settings
survive a restart and apply before the first job. Rust `cargo check` clean; secrets
ask-first review done (§0.1), incl. the `env_var` decision. Handbook `plugins.md` +
`theming.md` written.

---

## Phase 8 — Dynamic install + the Docs Hub + docs-as-skills (4–6 days)

**Read first:** chapter 03 (asset protocol, ACL; §5.1–5.4 for the shell files), 02 §3
plus §5.9 (Cargo.toml), §5.11 (main.rs), §5.12 (capabilities).

**P8.1 — Installed plugins on disk.** Layout under the app data dir:
`<appData>/plugins/<pluginId>/` containing `plugin.json` (the PluginManifest as
JSON), `ui/bundle.js` — a SINGLE self-contained ES module with no relative or bare
imports: `convertFileSrc` percent-encodes the whole path into one URL segment, so a
relative `import "./nodes/x.js"` inside the bundle resolves to
`http://asset.localhost/nodes/x.js` and 404s — `nodes/` is source only, bundled in by
the author (alternative loader: `readTextFile` + `import(blob: URL)`), `docs/`
(index.md + references), `assets/`. Loader: `mkdir(join(appDataDir(), "plugins"),
{recursive: true})` BEFORE `readDir` (`%APPDATA%/com.tavio.brollcanvas` does not
exist today and `readDir` on a missing dir rejects; `@tauri-apps/api/path` has zero
importers but `appDataDir()` is permitted by `core:default`; narrate "no plugins dir
yet"; log Roaming vs Local as a decision); enumerate at boot (after core plugins),
validate manifests with zod (a bad manifest = terminal error + skipped, never a
crash), and import the bundle — `convertFileSrc`/asset-protocol URL + dynamic
`import(/* @vite-ignore */ url)`. Dynamic `import()` from the asset origin has NEVER
run in this app: do the 30-minute spike first, on both the dev (`localhost:5173`) and
release (`tauri.localhost`) origins; if a CSP is ever added, `script-src` must include
`http://asset.localhost`. Record the decision (and any CSP interaction — `csp: null`
today) in the decision log.

**P8.2 — Consent + management.** First activation of a newly discovered plugin shows
a consent screen: name, version, author, and the exact contributions requested
(tabs, node types, themes, settings incl. secrets, commands). Accept persists
enabled state (`broll-kernel.plugins`); decline keeps it listed but inert.
Settings → Plugins: enable/disable, uninstall (`fs:allow-remove`/`allow-rename` are
NOT granted today, so removing a folder needs an ACL widening: either
`fs:allow-remove` scoped to `$APPDATA/plugins/**` — ask-first, C23 — or uninstall v1
= disable + tombstone; either way its settings go and it asks about its secrets),
"Install plugin…" (folder picker or .zip — unzip via the existing fs capability,
which already covers mkdir/write-file/copy-file, with zip-slip guards: `..`, absolute
paths, a size cap), and a dev **hot reload** button per plugin (deactivate →
re-import with cache-bust → activate; ES modules cannot be unloaded — the old
instance just goes unreferenced) so authors iterate fast. Trust v1 = everything
installed is `trusted` (full ctx) behind consent — the consent screen must say
plainly that an installed plugin is arbitrary code with `**` disk access; sandboxing
is future work — the ctx surface IS the eventual capability-gating boundary, so no
API redesign later.

**P8.3 — The Docs Hub.** Core plugin `src/plugins/docs-hub/` — tab id `docs-hub`
(title "Docs Hub"), events `docsHub.*`, commands `docsHub.*`: the existing Documents
tab already owns the id `docs` (`appStore.view`, TopBar, `docs.buildCanvases`).
Aggregates (a) the kernel handbook (`docs/handbook/`, bundled with the app — the
`import.meta.glob("/docs/handbook/**/*.md", {query: "?raw"})` route from outside
`src/` is untested; spike it) and (b) every enabled plugin's `contributes.docs`
folder. Sidebar tree by plugin, markdown rendering with `marked` (named here so it is
not an ask-first surprise; log the decision), frontmatter via a hand-rolled `---`
block reader for `name`/`description` (no YAML dependency), client-side search over
titles + frontmatter descriptions + headings, and a version badge from each
manifest. One place, one link — this is the user's single documentation home. Emit
`docsHub.indexed` after each (re)index.

**P8.4 — Docs-as-skills pipeline (so one file serves three consumers).**
1. The format from §4 is now enforced: `docs/index.md` frontmatter
   `{name, description}` (third-person, trigger-quality description), Markdown body,
   `references/` optional — this is the Agent Skills portable core, so the same
   folder works as a Claude Code skill unchanged.
2. `scripts/sync-skills.mjs`: mirrors each IN-REPO plugin's `docs/` into
   `.claude/skills/bcv-plugin-<id>/` (index.md → SKILL.md, references copied),
   with a generated "AUTO-SYNCED — edit the plugin's docs/, not this copy" header.
   Wire it into the pre-commit hook and `npm run check`. Now the plugin's own docs
   teach Claude Code how to extend it, automatically, forever (§0.1 — the user never
   has to ask).
3. Gateway docs tools land in Phase 10 on top of the same index.

**Gate:** `tests/pluginLoader.test.ts` (manifest validation failures are contained
and narrated; enable/disable round-trip; consent state persists).
`tests/docsIndex.test.ts` (frontmatter parsing, search hits). Manual: hand-write a
tiny third-party theme plugin in a temp folder, install via picker, consent, watch
the whole app recolor — zero source edits (THE acceptance demo of the user's core
requirement); uninstall restores. `sync-skills` produces valid skills; hot reload
works. Handbook `installing-plugins.md` + an author quickstart written.

---

## Phase 9 — Studio v0: the media pool (3–4 days)

**Read first:** chapters 05, 08; Phase 5's contracts.

The Studio is the future video-editing surface. v0 proves the platform: a brand-new
core plugin, built ONLY with the public PluginContext, fed by the Media Plane, with
zero re-reads — and it must feel instant.

**P9.1 — `src/plugins/studio/`.** Tab "Studio" (scope: project). Pool view: every
clip from the Phase 5 studio feed (`genVideo` + `asset` video with
`status === "ready"` — cards never become `done`) as poster cards (MediaService URLs)
with duration (for `genVideo` the REQUESTED seconds, not probed — label it),
source-node link ("Reveal on canvas" → `pendingFocus {key:"id"}`, widened in P3.4),
and live updates — generate a video on the canvas, switch to Studio, it is already
there.
**P9.2 — Sequences (the timeline seed).** Multi-select → "Add to sequence": a named
ordered list `Sequence { id, name, clips: [{handle, nodeId?, in?, out?}] }` persisted
in `broll-studio` DB (own store, project-scoped, registered with the P7.5.3
factory-reset registry — if Phase 9 runs before Phase 7, append to
`SettingsView.tsx:74`). Reorder by drag; play a sequence = the fullscreen slot
playing clips consecutively (single `<video>`, swap src — respects rule 6). The slot
has no playlist/`onEnded` and its element is hard-coded `loop` (Fullscreen.tsx:101)
— extend it to `{kind, src, loop?, onEnded?}` or a playlist. Fix in passing the real
bug this exposes: `GenVideoNode`'s fullscreen button passes `d.src ?? posterUrl` and
`src` is never stamped, so generated videos fullscreen the poster JPEG today — use
the blobKey URL. Explicit v0 NON-goals, written in
the plugin's docs: no timeline scrubbing engine, no transitions, no export — those
are the future studio roadmap items and they will slot into runs/workers when they
come.
**P9.3 — Citizenship demo.** Studio narrates (`ctx.log`), its sequence-play is a run
(cancellable in Processes), and its `docs/index.md` documents the feed contract —
making Studio the reference example in `bcv-plugin-author`.

**Gate:** the I11 proof: with instrumentation open, generate a video → open Studio →
back to canvas → Library → Studio: `media.stats().urls` did not grow after first
mint, zero probe misses, no duplicate bytes written (blob store size unchanged).
`tests/studio.test.ts` (feed selector correctness incl. status filtering; sequence
persistence). Docs Hub shows Studio's docs; sync-skills picked them up.

---

## Phase 10 — Agent gateway: MCP over localhost (4–7 days; Rust)

**Read first:** chapter 03 (all — §5.1–5.4 for the shell files), 02 §3 plus §5.9
(Cargo.toml), §5.11 (main.rs), §5.12 (capabilities).

The webview cannot listen on a port; Rust can.

```text
Agent ──MCP (streamable HTTP, 127.0.0.1:8517, bearer token)──▶ Rust (axum + tokio)
Rust ⇄ webview: emit("agent://request",{reqId,method,params})
               invoke("agent_response",{reqId,result}) → oneshot channel
Webview bridge: src/platform/agentBridge.ts (Tauri transport, feature-detected)
              → src/kernel/agent/bridge.ts (correlation, timeout) → KernelApi → reply
```

The bridge's Tauri half must import `@tauri-apps/api/event` + `core`, which nothing
under `src/kernel/` may (§4) — hence the split: transport in `src/platform/`,
correlation logic in the kernel; log the decision.

**P10.1 — Rust.** Deps: ADD `axum` (the only new crate); PROMOTE `tokio` (features
`rt-multi-thread`, `macros`, `net`, `time`) and `uuid` (`v4`) from transitive (in
Cargo.lock via tauri) to direct; `serde`/`serde_json` are direct already
(Cargo.toml:15-16). No `rust-toolchain` pin exists, and the first `tokio::spawn`
inside Tauri's runtime is greenfield (`src-tauri/src/main.rs` is 20 lines with no
`.setup()` hook today). Server task on setup;
port via `BCV_AGENT_PORT` else 8517, increment on conflict. Endpoints: `GET /health`
(no auth); `POST /mcp` (MCP streamable HTTP: initialize, tools/list, tools/call);
`POST /rpc` for scripts. Per-session bearer token; `get_agent_info` command surfaces
token + connect snippet in Settings → Agent. 30 s round-trip timeout → JSON-RPC
error. Gateway logs → terminal via `agent://log`.

**P10.2 — Bridge + guards.** No project open → every tool but `system.status`
returns `{code:"NO_PROJECT", message:"Open a project in the app first."}`. Browser
mode: bridge no-ops; Settings says desktop-only.

**P10.3 — Tools (~14, written for small models):** `get_state` (snapshot incl. active
runs + last 3 errors), `get_graph`, `list_commands`, `describe_command` (zod → JSON
Schema), `dispatch`, `describe_node_types`, `get_runs`, `cancel_run`,
`get_terminal {level?,limit?,pluginId?}`, `get_action_log`, `undo`, and the docs
trio on the Phase 8 index: `docs_list`, `docs_get {path}`, `docs_search {query}` —
agents read the SAME docs users do. Every agent dispatch lands in the action log
with an ⚡ badge.

**P10.4 — Recipes.** `recipes.list/apply {id,params}` over `broll-kernel.recipes`:
ordered command invocations with `{{param}}` templating; "Save last N actions as
recipe" in the Actions panel; ship `recipe.imageBatch {prompt,batch}` built-in.
Recipes are the small-model force multiplier.

**Gate:** `tests/agentBridge.test.ts` (correlation, timeout, NO_PROJECT).
`cargo check`/clippy clean; ACL audit: diff `capabilities/default.json` against the
§2 baseline — the gateway adds no entries (app commands need none, as `env_var`
proves). End-to-end: curl dispatch adds a generator; a real MCP client runs get_state
→ describe_node_types → dispatch gen.run → get_runs → (on failure) get_terminal →
docs_search. Security review (ask-first item) must state the chain explicitly:
"widens nothing" is true of the ACL FILE, not of the attack surface — a new localhost
HTTP ingress in front of a webview with `csp: null`, asset scope `**`, and fs
read/write/copy/mkdir at `**` makes the bearer token the single gate to arbitrary
file read/write via dispatched commands, and `/health` is unauthenticated.
127.0.0.1 bind, bearer everywhere but /health, token rotates per launch, default-on
decision logged. Handbook `agent-gateway.md` written.

---

## Phase 11 — OS workers, supervisor, real processes (4–8 days; deferrable)

**Read first:** chapters 03 §7.5, 08, 11.

Infrastructure for the ffmpeg/AI-node future, proved on one real job.

- **Protocol** (`protocol/worker.ts`): NDJSON over stdio — hello {workerId, kinds,
  pid, version} · heartbeat (500 ms) · task · progress · result · log · shutdown.
- **Rust supervisor:** spawn sidecars FROM RUST (`tauri_plugin_shell`'s Rust API or
  `tokio::process`) — capabilities gate only webview→Rust IPC, so no capability entry
  is needed and adding one (`shell:allow-execute` in any form) would widen the ACL
  for nothing (C23); add `bundle.externalBin` with target-triple binary names (no
  `tauri-plugin-shell`, no `externalBin` today); process table; 3 missed
  heartbeats → `unresponsive`; exit → `crashed {code, stderrTail}`; restart with
  backoff (max 3); forward everything as `worker://event`; metrics 1 Hz via
  `sysinfo` → `worker://metrics`.
- **Kernel adoption:** worker tasks map to RunRecords; the reserved statuses go live
  (`unresponsive` flag, `crashed` → `interrupted` + stderr detail). Processes tab
  gains a Processes-proper section: pid, kind, state, CPU, RSS, restarts, Kill →
  `worker.kill`. The Phase 4 contract said rows get richer — this is that.
- **First worker:** `workers/media-worker/` (Node → sidecar binary): `hashFile` —
  MUST reproduce the library's `br_…` derivation byte-for-byte on fixtures, and that
  derivation is NOT a whole-file hash: `fingerprintPath` = SHA-256 over the head
  128 KB + the tail 128 KB + an 8-byte size (`libraryFs.ts:8,25-34,60,72`;
  `libraryCore.ts:37-39`); a streaming whole-file hash would never match. Fixtures
  must cover files above AND below 256 KB. Plus a `probeMeta` stub. Library uses it
  when `isTauri && workerAvailable`, webview fallback otherwise (I1), feature-flagged
  one phase.

**Gate:** kill the worker → supervisor restarts, terminal narrates, in-flight task
fails as `interrupted`, UI never hangs. Hash parity fixtures pass (both sides of
256 KB). Metrics visible. Browser mode untouched. Zero capability-file edits.

---

## Phase 12 — History, provenance, honest caching (2–3 days)

- Persist finished RunRecords + action log to `broll-kernel` (caps 2 000 each, FIFO);
  Processes gains a History filter; `enterProject` loads the tail; factory-reset
  registry includes it.
- Provenance: add `runId` to `GenImageData`/`GenVideoData` (**SCHEMA_VERSION 4**,
  no-op migration + test); card menu "Show run" and "Re-run with same settings".
- Honest caching: FlowPilot generation is non-deterministic with no seed on the wire —
  never claim skip-if-unchanged. Instead: `runKey = hash(kind, wire model, aspect,
  duration, prompt, refHashes[])` on each run; identical `runKey` previously `done`
  in this project ⇒ non-blocking toast "You generated this exact request before —
  [Show it]" and proceed. (Probe caching already landed in Phase 5.)

**Gate:** history survives restart; duplicate toast fires; migration test green.

---

## Corner-case ledger (check applicable items every phase)

**C1 Browser mode** — feature-detect like `platform.ts`; gateway/workers/keychain are
desktop-only with visible fallbacks; kernel runs in Chrome AND Node.
**C2 StrictMode** — boot registrations idempotent/ref-guarded (dev effects run twice).
**C3 The gate window** — before the FIRST `openCanvas`: `canvasStore.id===null`,
`getRf()` null; but `leaveProject` never resets `canvasStore.id` (nor `getRf()`), so
after the first project switch the gate screen sits over a stale, hidden canvas —
guard `canvasOpen` with `activeId !== null && canvasStore.id !== null` (or reset on
leave; P2.1); `availableWhen` guards + `getRf()?.`; autosave keeps the `s.id` gate.
**C4 `loadDoc` wipes undo** — commands must not assume history across canvas switch;
Actions Undo disables on switch.
**C5 Snapshot discipline** — never snapshot hydration/status patches; one snapshot
per action; the ref-upload ordering quirk (07 §8.8) is pre-existing — log, don't
silently "fix".
**C6 Known inconsistencies stay** unless asked: rename not undoable; selection bumps
rev, selectAll doesn't (04 §5.5e).
**C7 Boot ordering** — `initApp` awaits slice inits before plugin activation and
project side-effects (fixed Phase 5.4); keep the boot trace.
**C8 RF v12** — same-tick node+edge insert needs rAF `refreshEdges()`; `zIndex` stays
0 (edges inherit and vanish); piles order by array position.
**C9 Event storms** — `onNodesChange` fires per pointer move; canvas subscribers
throttle ~10/s; terminal never logs per-change events.
**C10 Physical pixels** — Tauri drop coords ÷ `devicePixelRatio` (platform.ts:83-85).
**C11 HTML5 DnD is dead** in-app on Windows — new drags are pointer-based
(dockDrag pattern).
**C12 Placeholder kind lie** — assets are born `kind:"video"`, corrected in
`enqueueProbe`; never hand-build asset placeholders.
**C13 Posters are shared** — canvas duplication shares keys; deleting a canvas never
deletes posters; any future GC ref-counts across canvas+library+prompts+studio first.
**C14 Ephemeral browser files** die on reload — provenance/handles tolerate dead
paths (`ephemeral` handles render the poster, warn on play).
**C15 Engine safety** — testMode default true; Lite pin; picker "lies" by design;
the Settings credit-spend confirm does not exist yet — Phase 7 (P7.2.4) CREATES it
(today the only switch is the Terminal `EngineChip`, no confirm); §0 item 5 always.
**C16 References aren't on the wire** — nothing may claim otherwise in snapshots or
Processes.
**C17 Terminal cap 600** — audit data lives in action log + run history, never only
the terminal.
**C18 Ids** — keep `newId`; fix hand-rolled stragglers (`takeScreenshot`)
opportunistically.
**C19 `CanvasDoc` embeds RF types** — no React Flow upgrade during this migration.
**C20 `view` widening** ripples into `useShortcuts`/`setView` — but produces ZERO
compiler errors (every consumer is a string comparison or literal argument); the P7.3
grep audit (9 sites in 6 files) is the checklist.
**C21 SCHEMA_VERSION discipline** — bumps at Phases 1 (3) and 12 (4), plus wherever
a normalization lands (P2.3's edge-slot fix); migration + test in the same commit;
load-time funnel semantics preserved: a mismatch ⇒ restamp + normalize, never reject
(the funnel is stamp-only today — the v1→v2 call is commented out).
**C22 Vitest is Node** — no DOM in kernel tests; `fake-indexeddb/auto`;
`createCanvasStore()` factory; guard `localStorage`/`createObjectURL` like existing
code.
**C23 Agent + plugin security** — gateway 127.0.0.1 + bearer only; installed plugins
are full-trust behind consent (v1) — say so plainly in the consent screen and
handbook; secrets never in events/logs/snapshots; ACL never widens for convenience.
**C24 Media golden rules** (Phase 5) bind every phase after it — especially: events
carry handles not Blobs; no `fetch()` of whole media for display; URL cache is the
only URL minter for blob-store keys, and MediaService owns/counts the rest.
**C25 Object URLs are never revoked** by design (speed) — instrument size; GC is a
measured future decision recorded in chapter 17, not a drive-by.
**C26 FlowPilot is external** — may be down/slow/CORS-blocked; placeholder is the
universal fallback, one click away.
**C27 `queuePending` never below 0**; Phase 3 centralizes it — no new manual bumps.
**C28 Windows path dup detection** compares raw strings — known; don't build on
`path` equality; content hash is the real identity.
**C29 Plugin failure containment** — a throwing plugin (activate, handler, executor)
is narrated and contained; the app never white-screens because of a plugin.
**C30 Secrets hygiene** — CONFIG_MISSING details name the setting KEY, never any
stored value; masked in UI; excluded from "Copy for AI". `env_var` is a generic env
reader (the `OPENROUTER_API_KEY` path, docsStore.ts:299-320) — retire or restrict it
once that key moves to a secret (P7.2.5).

---

## Verification protocol (every phase)

1. `npm run check` green; `npm run build` succeeds.
2. Chrome smoke: project → drop 3 files → placeholder run → cancel one → undo →
   paste → visit every tab twice (watch media stats stay flat from Phase 5 on) →
   reload → data intact.
3. `npm run tauri dev` smoke when Rust/platform touched: OS drop (scaled monitor if
   possible), picker, hover playback; from Phase 10: the curl round-trip.
4. The phase's grep audits and instrumentation checks.
5. §0.1 checklist: architecture chapters, handbook, chapter 17 logs, skills,
   CLAUDE.md — all current; sync-skills clean (Phase 8+).
6. Commit + one-line CHANGELOG entry.

---

## Appendix A — CLAUDE.md (repo root)

```markdown
# Working agreements for Claude Code in this repo
- Read docs/architecture/00-START-HERE.md and docs/BCV_PLATFORM_PROMPT.md before
  structural work. Guide is dated 2026-08-22; code wins over docs.
- Gates: `npm run check` before every commit; `npm run build` before ending a
  session. Vitest is Node — kernel code never touches DOM/Tauri directly.
- After Phase 2: ALL user-initiated mutations go through dispatch(). New user
  actions = commands with zod schemas. After Phase 5: media moves as
  MediaHandles only — bytes are written once; events/commands never carry
  Blobs; nothing fetch()es whole media for display.
- Plugins sign the citizenship contract: pluginId-stamped logs, kernel-guaranteed
  run status, docs/index.md in Agent-Skills format. Use the bcv-plugin-author
  skill's scaffold for every new plugin.
- Undo: one user action = one snapshot; background patches never snapshot.
- Persistence: saved-shape changes bump SCHEMA_VERSION with migration + test in the
  same commit. Never delete user data.
- Ask first: WIRE_MODEL / flowConfig.testMode / FlowPilot wire changes; data
  deletion; security posture (ACL, gateway auth, secrets); new dependencies beyond
  the prompt's list; changing an invariant; skipping a gate (spec §0 item 5 and
  §0.1). Decide everything else yourself and record it in the decision log
  (docs/architecture/17-kernel-and-plugins.md).
- Keep current, unprompted, every phase: docs/architecture, docs/handbook, the Docs
  Hub content, .claude/skills (run scripts/sync-skills.mjs once it exists), this file.
- Small commits: `phase-N: <what> (<why>)`.
```

## Appendix B — Session kickoff (paste to start each session)

```text
We are executing docs/BCV_PLATFORM_PROMPT.md, Phase <N>: <title>.
0) Phases 1+ assume the Phase 0 gate is green: git repository, `npm run check`
   present, tsc green (`git log --oneline | grep phase-0` shows the commits).
1) Read CLAUDE.md, the phase section, its "Read first" chapters, and cited ledger
   items. Re-verify guide claims by grep (docs/BCV_PREFLIGHT.md has the evidence).
2) Post your plan (files, tests, risks, invariants I1–I14 in play) and wait for go.
3) Implement in small commits, running `npm run check` continuously.
4) Finish with: gate evidence (test output, grep audits, instrumentation numbers),
   the §0.1 docs/skills updates, and anything deferred with a reason.
Do not start the next phase. Do not weaken tests. Ask only for the ask-first list;
decide the rest and log it.
```

## Appendix C — Sequencing and effort

| Phase | Delivers | Effort | Deferrable? |
|---|---|---|---|
| 0 | Git repo + `check` gate, clean build, ClipPilot gone, skills + hook bootstrap | 1–1.5 d | no |
| 1 | Protocol, handbook skeleton, cancelled status | 1–2 d | no |
| 2 | Command bus, palette, action log | 3–5 d | no |
| 3 | Event bus, structured terminal, correlation | 2–3 d | no |
| 4 | Runs, cancel, Processes tab | 4–6 d | no |
| 5 | **Media Plane** + cross-tab contracts + the written story | 3–5 d | no |
| 6 | Node/data-type registries | 3–5 d | no |
| 7 | Plugin host, citizenship SDK, secrets, themes, core conversions | 5–8 d | no |
| 8 | Dynamic install + consent, Docs Hub, docs-as-skills sync | 4–6 d | no |
| 9 | Studio v0 (pool + sequences) — the platform's proof | 3–4 d | pairs with 5–8 |
| 10 | Agent gateway (MCP) + recipes + docs tools | 4–7 d | after 2–4 minimum |
| 11 | OS workers, supervisor, real process metrics | 4–8 d | yes, until heavy nodes |
| 12 | History, provenance, honest caching | 2–3 d | yes |

After Phase 8, every future feature follows one recipe: declare data types → write
node manifests + executors → register commands → contribute the tab/panel/theme →
ship docs/index.md → the Docs Hub, the Processes tab, the Terminal, Claude Code, and
every agent get it automatically. That recipe — not any single tab — is the product.
