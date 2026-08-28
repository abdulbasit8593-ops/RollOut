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
> **How to use it.** Put this file in `docs/`. Run one phase per Claude Code session,
> in order, starting each session with the kickoff message in Appendix B.

---

## 0. Standing instructions to Claude Code (every session)

1. **Ground truth.** Read `docs/architecture/00-START-HERE.md` plus the chapters each
   phase names. The guide was code-verified on 22 Aug 2026 — **when guide and code
   disagree, the code wins**; re-verify load-bearing claims by grep.
2. **Plan first.** Post a short plan (files, tests, risks, invariants in play) and wait
   for a go before editing.
3. **Small commits**, format `phase-N: <what> (<why>)`. Run `npm run check`
   (tsc + vitest) continuously; `npm run build` before ending a session;
   `npm run tauri dev` when a phase touches Rust or platform behavior.
4. **Never delete user data.** Persisted-shape changes go through `SCHEMA_VERSION` +
   the owning migration funnel, with a test, in the same commit.
5. **Money paths are ask-first.** Never modify `WIRE_MODEL`, `flowConfig.testMode`, or
   anything changing what is sent to FlowPilot without flagging it explicitly first
   (`flowConfig.ts:7-18`, `flowClient.ts:185-190` are deliberate credit protections).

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
**Ask first:** anything on the money paths (§0.5), deleting user data or weakening a
migration, changing the security posture (ACL, gateway auth, secret storage), adding
dependencies beyond those this document names, altering an invariant (§1), or skipping
an acceptance gate.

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
| I5 | Undo semantics: one user action = one snapshot; background hydration/status patches never snapshot. | `tests/history.test.ts` + command tests |
| I6 | Autosave: persisted-worthy canvas changes bump `rev`; 500 ms debounced save; no save before a canvas is open (`s.id` gate). | smoke |
| I7 | Existing IndexedDB data loads; every `CanvasDoc` change bumps `SCHEMA_VERSION` (2 today, `src/types.ts:8`) with migration + test. | migration tests |
| I8 | Generation works in both modes; placeholder is the test default, `flow` the app default; failures stay loud. | `tests/flowEngine.test.ts` |
| I9 | Performance rules hold: no `<video>` in cards except the single hovered one; bounded ingest queue; LOD flat rects below 0.28 zoom. | review + smoke |
| I10 | Project scoping: canvases + documents per project; library + prompts global; `deleteProject` cascade intact. | `tests/projects.test.ts` |
| I11 | **Media plane:** bytes are written once and referenced by key/handle everywhere; one object URL per key per session; disk media streams via the asset protocol and is never `fetch()`ed whole for display; events and commands carry handles, never Blobs; switching tabs performs zero media re-reads and zero re-probes. | Phase 5 instrumentation + tests |
| I12 | After Phase 2, ALL mutations flow through `dispatch()`; no new path bypasses it (the two legacy bypasses are fixed in Phase 2, not multiplied). | grep audit |
| I13 | **Citizenship:** every log line, run, and error in the system is attributable — `pluginId` (and `nodeId`/`runId`/`commandId` where relevant) is stamped by the SDK, not by author diligence; the kernel guarantees baseline lifecycle status even if a plugin author does nothing. | Phase 7 tests |
| I14 | **Docs currency:** the Docs Hub, `docs/architecture/`, and `.claude/skills/` reflect reality at the end of every phase. | §0.1 checklist |

---

## 2. The codebase you are converting (brief, with anchors)

Line numbers may have drifted — grep. Full detail lives in `docs/architecture/`.

**Shell.** `src-tauri/main.rs` (~20 lines): window, dialog + fs plugins, asset
protocol, one command `env_var`. ACL: `capabilities/default.json` (read/write/copy `**`,
no remove/rename/shell). `tauri.conf.json`: 1500×940, dev 5173, MSI.

**Boot.** `index.html → main.tsx → <BrollCanvasApp/>` (StrictMode-guarded boot →
`controller.initApp`); `ProjectGate` until a project opens; canvas wrapper always
mounted, hidden with `display:none` on other tabs.

**State.** zustand: `useApp` (view string, tool, panels, toasts, `queuePending`, hover
slot, fullscreen slot), `canvasStore` (vanilla factory + one live instance; nodes/
edges/viewport; `rev`; snapshot undo cap 50; `mutate(fn,{snapshot})`; `updateNodeData`
never snapshots; `onEdgeCreated` microtask pub/sub), `useProjects`, `useLibrary`,
`useDocs`, `usePrompts` (fully self-contained), `useGallery` (half-dead), `useTerminal`
(600-entry cap, levels, unseenErrors), `useKeymap` (keymap-as-data, `bcv:keys`).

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
  `genimg:`, `genvid:`, `libposter:`, `libmedia:`, `promptimg:`) and every surface
  references keys, not copies.
- `posterUrls.ts` memoizes one object URL per key for the whole session; every tab
  showing the same media reuses the same URL.
- Disk video never enters JS memory: `<video src=assetUrl>` streams via the asset
  protocol with HTTP range requests (seeking works without reading the file).
- The canvas never unmounts (React Flow state survives tab switches); other views
  unmount UI only — their stores persist.
- At most one hover `<video>` (single `hover` slot) + one fullscreen player; probes go
  through `IngestQueue(2)`; LOD below 0.28 zoom.
- Cross-tab hand-offs pass ids/keys: `lineId`/`markId` stamps (docs↔canvas),
  `libraryItemId` (library↔canvas), blob keys (everywhere).

**Storage.** `StorageAdapter` (9 methods) → `IdbStorage` → `broll-canvas`
{canvases, meta, posters}; slice DBs `broll-projects/docs/library/prompts/gallery`;
`localStorage bcv:*`; Settings factory reset enumerates by hand. The adapter stays —
justified by future backends (project folders on disk, server mode), **not** ClipPilot.

**Known rot (Phase 0 targets).** `npm run build` fails: 7 tsc errors in three unmounted
files (`canvas/NodeEditor.tsx`, `docs/SourceEditor.tsx`, `preview/PlayerModal.tsx`).
Eleven unmounted components (incl. `LeftPanel` whose `assignFrame`/`assignFrameFromSpec`
helpers ARE live — extract before deleting); `imageGenFeature.ts` dead in prod;
`view:"gallery"` unreachable; lazy slice-store `init()` ordering trap; `spawnGens`
writes wrong model ids; two different default-video-model behaviors.

**ClipPilot (REMOVE in Phase 0).** `docs/MERGE_CONTRACT.md`, the "merge surface"
comments in `main.tsx`/`BrollCanvasApp.tsx`/`storage.ts`, and every plan-level mention.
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
  `@tauri-apps/*`, or slice stores; handlers living beside feature code may.
- **Schemas.** `zod` for command params, manifests, settings specs; every field
  `.describe()`d — agents read those strings.
- **IDs.** Keep `newId(prefix)`; add `cmd`, `run`, `evt`, `plg` prefixes.
- **Errors.** `KernelError { code, message, detail? }` modeled on
  `FlowApiError`/`errorParts`: short card/agent-safe message + long detail that says
  what to do next (the NETWORK checklist is the house style). Command failures return
  `{ok:false, error}` — never throw across the bus.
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
  behavior-preserving rewrites (Phase 6 mandates one for edgeRules).

---

## Phase 0 — Stabilize, de-ClipPilot, bootstrap self-management (1 day)

**Read first:** guide chapters 01 §8, 02, 06 §8, 14 §8.

**P0.1 — Fix the build.** Confirm the 7 tsc errors in `canvas/NodeEditor.tsx`,
`docs/SourceEditor.tsx`, `preview/PlayerModal.tsx`; grep-verify no live importer;
delete them. `npx tsc --noEmit` and `npm run build` must pass.

**P0.2 — Extract live helpers, delete dead shells.** Move `assignFrame` /
`assignFrameFromSpec` from `panels/LeftPanel.tsx` into `src/canvas/frameAssign.ts`
(pure move); update importers (`FlowCanvas`, `ToolsRail`, `spawnGens`, and
`GalleryDock` if present). Then delete, each after a grep check: `LeftPanel.tsx`,
`RightPanel.tsx`, `preview/HoverPreview.tsx`, `canvas/GalleryDock.tsx`,
`gallery/GalleryView.tsx`, `terminal/TerminalDrawer.tsx`, `canvas/nodes/GenNode.tsx`,
`canvas/nodes/PlusButton.tsx`, `canvas/FrameGallery.tsx`, `docs/MediaPreview.tsx`
(verify `DocsView` first). Delete `gen/imageGenFeature.ts` + its test (port any unique
assertion to a genFeature test). Mark `galleryStore.publish` `// DEPRECATED: no reader
UI` — removal is a product decision, not cleanup. Sweep `appStore` for fields whose
only readers/writers died (`galleryDockOpen`, `leftOpen`, `rightOpen`,
`inspectorNodeId`, `rightTab`, `openInspector`); `hover` stays (live for inline card
video).

**P0.3 — Remove ClipPilot.** Delete `docs/MERGE_CONTRACT.md`. Rewrite the header
comments in `src/main.tsx`, `src/BrollCanvasApp.tsx`, `src/storage/storage.ts` to
drop every ClipPilot/merge mention; the `storage` prop's new one-line rationale:
"test injection / future alternate backends." Grep `ClipPilot|MERGE_CONTRACT|merge
surface` across `src/`, `docs/`, `README.md`, `CODE_TOUR.md` — zero hits remain
(update README/CODE_TOUR lines that reference it).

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
3. Add `"check": "tsc --noEmit && vitest run"` to package.json scripts, and a
   pre-commit hook (husky or a documented `.git/hooks` script — pick one, log the
   decision) that runs `npm run check` so the gate holds deterministically.
4. Seed `docs/architecture/17-kernel-and-plugins.md` with Migration log + Decision
   log sections; log Phase 0.

**Gate:** `npm run check` + `npm run build` green; Chrome smoke (drop image,
placeholder run, undo, all tabs); Tauri smoke (OS drop); zero ClipPilot grep hits;
the four skills exist and `bcv-verify`'s script runs; guide chapters 01/06/08/14
updated for deletions.

---

## Phase 1 — The protocol package (1–2 days)

**Read first:** chapters 04 §5.3, 09 §5.5.

`src/kernel/protocol/` — pure types + zod + tiny helpers. No React/DOM/Tauri/stores.
Design as a wire format: Phase 10 crosses a process boundary with these shapes.

**P1.1 — `ids.ts`, `errors.ts`.** Re-export `newId`; `KernelError`,
`toKernelError(err)` modeled on `errorParts`.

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
`docs.indexed`, `terminal.entry`. **Rule stamped in the type's doc comment: payloads
carry ids/keys/handles — NEVER Blobs, ArrayBuffers, or node arrays.**

**P1.4 — `status.ts`.** `RunStatus = "queued"|"running"|"done"|"failed"|"cancelled"|
"interrupted"`; `LEGAL_TRANSITIONS`; `assertTransition`. (`unresponsive`/`crashed`
reserved in a comment for Phase 11 OS workers.)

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
`SCHEMA_VERSION` to 3** with a stamp-only migration + test; `GenImageNode`/
`GenVideoNode` render it (gray, non-error). Map old→new words in one exported table
(`queued→queued, generating→running, ready→done, failed→failed`).

**P1.8 — Kernel handbook skeleton.** Create `docs/handbook/` with entry files (all in
docs-as-skills format): `index.md`, `commands.md`, `events.md`, `runs-and-processes.md`,
`media-plane.md` (stub until Phase 5), `plugins.md` (stub), `errors.md`. These are the
Docs Hub's kernel section; keep them current per §0.1.

**Gate:** `tests/protocol.test.ts` (schema round-trips, illegal transitions throw,
v2→v3 migration, cancelled renders); handbook skeleton exists; chapter 17 vocabulary
section written.

---

## Phase 2 — The command bus (3–5 days; the spine)

**Read first:** chapters 04 §5.6, 07 (ALL — §3.1 is the checklist), 15 (keymap).

**P2.1 — Bus.** `src/kernel/commands/bus.ts`: `registerCommand(spec, handler)`,
`dispatch(name, params, source?, pluginId?)`, `listCommands(filter?)`. Pipeline:
lookup (unknown → error naming 3 closest matches) → `availableWhen` guard
(`canvasOpen` ⇒ `canvasStore.getState().id !== null`; the ProjectGate window is a real
state) → zod parse (`BAD_PARAMS` with flattened detail) → `undo:"boundary"` ⇒
`snapshot()` → handler with `ctx {commandId, source, dispatch, emit, log}` →
emit `command.*` (stub to terminal until Phase 3) → append to the **action log**
(ring 200, `src/kernel/commands/actionLog.ts`). Node-safe, DOM-free.
Double-snapshot guard: dev-mode warn when `mutate` snapshots inside an active
boundary command. Existing self-snapshotting store actions wrap as `undo:"internal"`.

**P2.2 — Fix the two bypasses first.** Safe-delete (doorway 17) becomes
`workspace.deleteCanvas {mode:"safe"|"purge"}` — keep the direct-storage
implementation (it edits a canvas that is not open) but emit `canvas.changed` for the
target id and document why it cannot be undoable. `canvasBuilder`'s non-live branch
becomes part of `docs.buildCanvases` with per-canvas events; `refreshTabs()` stays.

**P2.3 — Commandize every doorway** plus workspace/view/project actions (~30 commands).
Bodies move, they do not change. The set (wraps → today's function):
`canvas.ingestFiles`/`importViaPicker` (controller), `canvas.addGenerator`/
`addTextNote`/`deleteSelection`/`duplicateSelection`/`copySelection`/`paste`/`undo`/
`redo`/`selectAll`/`clearSelection`/`connect`/`setNodeParams` (store + clipboard +
edge path), `gen.run` (generateImages/Videos by node type), `gen.addReferenceUploads`,
`gen.setFrameUpload`, `gen.assignFrameFromSpec` (frameAssign.ts), `gen.spawnGenerators`,
`gen.rearrange`, `gen.curate` + pile ops, `workspace.createCanvas`/`switchCanvas`/
`duplicateCanvas`/`deleteCanvas`/`renameCanvas`/`jumpToCanvas`/`cycleCanvas`,
`project.enter`/`leave`/`create`/`delete`, `view.set`, `library.addItemToCanvas`,
`library.sendNodeToLibrary`, `prompts.sendImageToCanvas`, `prompts.pickForGenerator`,
`docs.buildCanvases`, `terminal.toggle`/`clear`. Queries (`undo:"none"`,
`agentVisible:true`): `graph.get` (the COMPACT agent view — whitelisted data fields,
no RF internals, few KB), `workspace.list`, `system.status`, `commands.list`.
While in `spawnGens.ts`, fix its wrong model ids (chapter 07 §8.5) — the manifest
defaults from Phase 6 will be the single source; for now use `models.ts` constants.

**P2.4 — Keyboard through the bus.** `keymap.ts` actions become `dispatch(...)`;
keymap stays data.

**P2.5 — Command palette.** `Ctrl+K`: fuzzy list of `listCommands()` filtered by
`availableWhen`; Enter dispatches params-less commands. Humans discover what agents
will see; daily proof the registry is complete.

**P2.6 — Actions panel.** Terminal gains an "Actions" chip: time, source badge, name,
duration, ok/error, Undo on the most recent undoable entry (snapshot undo is LIFO —
say so in the tooltip).

**Gate:** grep audit — no live UI file calls `controller.ingestFiles`,
`genFeature.generateImages`, `addItemToCanvas`, `sendPromptImageToCanvas`,
`buildDocCanvases` directly. `tests/commandBus.test.ts` (collision, near-name
suggestions, BAD_PARAMS, availableWhen gating, boundary snapshot + undo round-trip via
`createCanvasStore()` factory, action log records failures). `history.test.ts` +
`flowEngine.test.ts` untouched-green. Manual: every ch. 07 doorway works, Chrome AND
Tauri. Skills `bcv-kernel`/`bcv-plugin-author` updated with the command conventions.

---

## Phase 3 — Event bus + structured terminal (2–3 days)

**Read first:** chapters 09 §5.8–5.9, 04 §5.6, 14 §6.

**P3.1 — Hub.** `src/kernel/events/hub.ts`: `emit(name, payload, ctx?)`,
`on(name|prefix|"*", cb)`, `emitThrottled(key, …, ms)` coalescing bursts (keep last).
Delivery via `queueMicrotask` (same reasoning as `onEdgeCreated`,
`canvasStore.ts:38-40`). DOM-free.

**P3.2 — Sources.** Command bus emits for real. `canvasStore` emits `canvas.changed
{canvasId, rev}` **throttled ~10/s** (drags fire per pointer move). `saveNow` →
`canvas.saved`. `openCanvas`/`loadDoc` → `canvas.opened`. `onEdgeCreated` stays for
genFeature; the store also emits `canvas.edgeCreated`; new consumers use the hub only.
Replace the 10 hand-placed `bumpQueue(±n)` sites with `work.pendingChanged {delta}`
events + one adapter keeping `appStore.queuePending` for StatusBar/EmptyHint; delete
`bumpQueue` when callers are gone.

**P3.3 — Structured terminal.** `TermEntry` gains optional `ctx?: EventCtx`
(back-compatible; `formatEntry` appends `plugin=… run=… node=…`). `term.withCtx(ctx)`
sugar. Terminal subscribes to `command.failed` + `run.statusChanged` and renders them —
existing narration keeps working AND the bus becomes a source. Add "Copy for AI" on
error entries: `{entry, lastActions: tail(5), engineBanner, appVersion}` as JSON.

**P3.4 — Correlation.** Thread ctx dispatch → handlers → genFeature →
`engine.generate*` → `submitJob` (extend `JobOptions` with `ctx?`) → queue narration.
Entries with `nodeId` are clickable → center canvas (reuse `pendingFocus`).

**Gate:** `tests/eventBus.test.ts` (throttle coalesces, wildcard, ctx passthrough,
no-Blob payload assertion helper); 3-second node drag ⇒ ≤ ~10 `canvas.changed`/s
(fake timers); `queuePending` counts correctly on a 10-file drop; chapter 17 event
catalog written; handbook `events.md` filled.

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

**P4.3 — Cancellation end to end.** `jobQueue`: per-job `AbortController`;
`submitJob` also returns `cancel`; cancelling a waiting job removes it from its lane
(`CANCELLED` rejection); running → abort signal. `FlowTransport` methods gain
`signal?`; `flowClient` passes it to every fetch and races the poll sleep against
abort; `placeholder` checks around its delay. `genFeature`: on CANCELLED →
`updateNodeData({status:"cancelled"})` (no snapshot). Cards get ✕ →
`dispatch("run.cancel",{runId})`; add `run.cancel`, `run.cancelAll`. Honesty line in
the terminal: FlowPilot may still finish server-side; we stopped listening.

**P4.4 — Adopt runs.** `engine.generate*` creates the RunRecord (ctx from Phase 3),
transitions on queue phases, attaches cancel. `enqueueProbe` wraps each probe in an
`ingest.probe` run. RunRecords hold ids and strings only — never Blobs or nodes.

**P4.5 — Stall visibility (honest watchdog).** In-page code cannot detect its own
crash; it CAN detect stall: 15 s sweep flags any `running` run with no
progress/status event for `staleAfterMs` (default 120 s) as `stalled` (yellow in the
UI, not a status change). Wire `flowClient`'s poll loop to `run.progress` notes
("still queued at Google, 45 s") so flow runs never look stalled while polling.
`pollTimeoutMs` remains the real TIMEOUT. App-restart interruption: extend the
existing `migrations.ts` stale-card rule to write status `"cancelled"`? NO — keep
`failed "Interrupted"` wording but map it to run status `interrupted` in the history
(Phase 12); do not change user-visible behavior here.

**P4.6 — The Processes tab.** `src/processes/ProcessesView.tsx` + `view:"processes"`
+ TopBar button (hardcoded now; Phase 7 converts it — that conversion is the proof
contributions work). Contents: active runs (label · plugin · node-link · status ·
waited · elapsed · progress · Cancel), recent finished, queue stats (`queueStats()`
finally has a production caller), ingest depth, action-log tail, engine chip, and
counters (terminal entries, media stats from Phase 5). Renders fine with zero runs.
Name it **Processes** everywhere (not Task Manager).

**Gate:** `tests/runs.test.ts` (transition matrix; cancel-while-queued never calls
the transport; cancel-while-running aborts poll promptly under fake timers; cancelled
card not snapshotted and survives reload via v3 schema). `flowEngine.test.ts`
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
Internally delegate to `posterUrls.ts` (keep its never-revoke behavior — it is why
the app feels instant; GC is a measured, later decision) and `platform.toMediaSrc`.
Emit `media.urlMinted` on first mint (instrumentation only).

**P5.2 — The probe cache (kills re-probe cost).** Probing is deterministic → cache
`MediaMeta` keyed by `path + size + mtime` (Tauri: stat via plugin-fs; browser:
name+size+lastModified) in a new `broll-kernel` DB store `probeCache`.
`enqueueProbe` consults it first; hit ⇒ hydrate instantly, no decoder touched, count
a `probeCacheHits`. Re-dropping a 500-file folder must be near-instant.

**P5.3 — The seven golden rules** — write them in handbook `media-plane.md`, enforce
in code review, and instrument each:
1. Bytes are written once (blob store or disk); everything else passes
   keys/`MediaHandle`s. No blob copies between slices.
2. One object URL per key per session — every tab shares it.
3. Disk video never enters JS memory for display: `<video src=assetUrl>` streams with
   range requests; `fetch()` on media only for explicit byte work (hashing, export).
4. Events and commands carry handles, never Blobs/ArrayBuffers (protocol comment +
   a test helper that asserts payload shapes).
5. Tab switches cost zero media work: canvas stays mounted; stores + URL cache
   persist; probes come from the cache. Instrument: `stats().urls` must not change on
   a tab-switch loop.
6. Decoders are the scarce resource: single hover `<video>`, single fullscreen,
   `IngestQueue(2)` — `activeVideoSlots` counts mounted `<video>` elements (a tiny
   registry the three mounting components report to).
7. If bytes must be duplicated, the duplication is a named, documented decision in
   chapter 17 — never an accident.

**P5.4 — Cross-tab flow contracts (the choreography the user described).**
1. **Library ← Canvas.** Audit `canvasBridge.sendToLibrary`/`ingestExternal` for byte
   copies; where the same content lands under both a canvas key and `libmedia:`,
   dedupe by content hash (library already hashes) or record the exception per rule 7.
   Auto-ingest stays event-driven: library listens (when its store is inited) to
   `node.statusChanged`/`canvas.changed` for canvas-root maintenance — no storage
   scans on tab switch.
2. **Documents completeness.** Docs plugin maintains a completeness index
   (`lineId`/`markId` → done/missing) by subscribing to `node.statusChanged` +
   `canvas.opened`, computed incrementally; `LinesNav` reads the index. No polling.
   Auto-adding nodes remains `docs.buildCanvases` (already a command).
3. **Studio feed (consumed in Phase 9).** A kernel selector publishes the pool:
   every node with type `genVideo`, or `asset` with `kind:"video"`, status done/ready
   → `MediaHandle[]` + meta, emitted as `studio.poolChanged` (throttled, ids only).
4. Fix the lazy-`init()` trap while here: `initApp` explicitly awaits
   `useLibrary/useDocs/usePrompts` init before `enterProject` side-effects
   (`pruneCanvasRoots`) and before plugin activation (Phase 7). Boot trace to the
   terminal.

**P5.5 — The complete story, written.** `docs/handbook/media-plane.md` gets the
life-of-one-video trace: generated on canvas (bytes → `genvid:` once) → visible in
Studio (same handle, same URL) → cataloged in Library (key reference or hash-dedup)
→ referenced by a Document line (`lineId` stamp) — with "what does NOT happen"
called out at each arrow (no re-read, no re-probe, no copy). Also update guide
chapter 08 to point at the service.

**Gate:** `tests/mediaPlane.test.ts` (URL memoization; probe cache hit path skips
probe fn; handleId stability; stats). Instrumented manual: switch through all tabs
5× → `stats().urls` unchanged, zero probe misses; re-drop a folder → cache hits
logged, cards ready near-instantly. Processes tab shows media counters. I11 is now
enforced by tests, not vibes.

---

## Phase 6 — Node-type & data-type registries (3–5 days)

**Read first:** chapter 05 (§5.6, §5.17), 07 §7.

**P6.1 — Characterization FIRST.** `tests/edgeRules.characterization.test.ts`:
enumerate every (source type × kind × target type × handle × videoModel × videoMode)
combo; record `isValidConnection` verdicts and `buildEdgeForConnection` outputs
(kind, slot, forced note handle, deletable). ~100 generated assertions. Safety net
for the swap.

**P6.2 — Data types.** `image`, `video`, `media` (union used by asset `out`),
`annotation`. Colors from existing CSS so nothing visibly changes.

**P6.3 — Six manifests**, transcribing chapter 05 §5.6: `asset` (out `out:media`),
`genImage` (system in, out image), `genVideo` (system in, out video), `imageGen`
(ref:image many; defaults from `models.ts`), `videoGen` (ref image|video many with a
`connectionPredicate` carrying `videoRefsAllowed(model,mode)`; frameFirst/frameLast
image capacity 1), `text` (note-out:annotation to any non-text). Agent descriptions
with param hints on each. FIX the dual-default bug (ch. 07 §8.20): manifest default
video model = `"omni-flash"` (current dock behavior, free tier); `addGenNode` and
`generateVideos` fallback both read the manifest.

**P6.4 — Regenerate the rulebook.** Rewrite `edgeRules.ts` INTERNALS to consult the
registry (type compatibility + capacity + system-port rejection + predicate + the
annotation force-to-note case), exported signatures IDENTICAL. Characterization must
pass byte-for-byte. Then drive `nodeTypes` + `minimapColor` in `FlowCanvas` from
manifests (component strings resolve via a small map — React stays out of the
kernel).

**P6.5 — `nodes.describe {query?}`** command returning manifests' agent sections +
port tables — the future gateway tool that teaches a small model what connects to
what.

**P6.6 — Capacity in one place.** `capacityConflicts(edge, edges)` in the registry;
the three existing duplicate/replacement spots (store check, `onEdgeCreated`
replacement, frame-slot replacement) all call it. Behavior identical.

**Gate:** characterization green on the new implementation; `nodes.describe`
snapshot test; `history.test.ts` edge case green; manual legal/illegal connection
sweep; frame-slot replacement still replaces. Skills updated (`bcv-plugin-author`
gains the node-manifest recipe).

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
   "bcv/<pluginId>", key)` using the `keyring` crate (Windows Credential Manager);
   browser mode falls back to IndexedDB with a visible "stored unencrypted — dev
   mode" warning. Secrets NEVER appear in events, logs, snapshots, or `graph.get`.
3. Runtime: `ctx.settings.get(key)`; executors call
   `ctx.settings.require(key)` which throws the canonical
   `CONFIG_MISSING` KernelError (§3.1) with the exact Settings path in `detail`.
4. Add the missing FlowPilot settings section here (baseUrl, testMode with a scary
   confirm spelling out credit spend, concurrency, projectId → `setFlowConfig`),
   closing chapter 09 §8.7's "code-only config" gap.

**P7.3 — Tabs become contributions.** `appStore.view` widens to `string`; TopBar +
`BrollCanvasApp` render from the tab registry (canvas keeps the special
always-mounted-hidden treatment — I9); `view.set` validates against registered tabs;
delete the dead `"gallery"` union member; `useShortcuts` guards keep comparing
strings (compiler errors are the checklist).

**P7.4 — Theme tokens + contribution.** Extract EVERY color/font/radius/spacing at
the top of `styles.css` into documented CSS custom properties (convert stragglers);
`themes.register` applies a token override map to `:root`; theme picker in Settings;
ship one alternate built-in theme as proof. After this phase, "a plugin that recolors
the entire app" is a manifest + token map — zero source edits. Document the token
list in the handbook (`theming.md`).

**P7.5 — Convert core tabs to core plugins (dogfood order):**
1. **Processes** (Phase 4's tab — newest, zero coupling) → `src/plugins/processes/`.
2. **Prompts** → `src/plugins/prompts/` (ch. 14 proves zero outside store access);
   move tab + PromptPicker + canvasOut + `prompts.*` commands; fix the PromptPicker
   double-mount (ch. 14 §8.7) — the plugin owns exactly one mount.
3. **Settings** → `src/plugins/settings/`, rebuilt as `settingsSections`
   contributions; factory reset now enumerates DBs/keys from a registry plugins
   append to (fixes "reset skips broll-prompts", ch. 14 §8.14) and clears action
   log, run history, probe cache, and — with a separate confirm — keychain secrets.
4. **Terminal** → `src/plugins/terminal/` with the per-plugin channel dropdown;
   `term`/`log` re-export from the old path for one phase.
Each converted plugin ships `docs/index.md` (docs-as-skills format) from day one.
Library, Docs, Canvas stay unconverted here — they are the heavy cross-importers;
log their coupling lists as backlog in chapter 17. **They remain fully functional
tabs throughout — conversion is re-plumbing, never removal.**

**Gate:** `tests/pluginHost.test.ts` (registration/cleanup, error containment: a
plugin whose activate throws does not take down boot; ctx.log stamps pluginId;
settings.require throws CONFIG_MISSING with the right detail; secret round-trip
mocked). Disable prompts plugin in code → app boots, tab absent, 📖 hidden by
feature-detect. Theme switch repaints live. Rust `cargo check` clean; secrets ask-first
review done (§0.1). Handbook `plugins.md` + `theming.md` written.

---

## Phase 8 — Dynamic install + the Docs Hub + docs-as-skills (4–6 days)

**Read first:** chapter 03 (asset protocol, ACL), 02 §3.

**P8.1 — Installed plugins on disk.** Layout under the app data dir:
`<appData>/plugins/<pluginId>/` containing `plugin.json` (the PluginManifest as
JSON), `ui/bundle.js` (ES module, built by the author), `nodes/` (executor code
loaded by the same bundle), `docs/` (index.md + references), `assets/`. Loader:
enumerate at boot (after core plugins), validate manifests with zod (a bad manifest
= terminal error + skipped, never a crash), and import the bundle —
`convertFileSrc`/asset-protocol URL + dynamic `import()`. Record the decision (and
any CSP interaction — `csp: null` today) in the decision log.

**P8.2 — Consent + management.** First activation of a newly discovered plugin shows
a consent screen: name, version, author, and the exact contributions requested
(tabs, node types, themes, settings incl. secrets, commands). Accept persists
enabled state (`broll-kernel.plugins`); decline keeps it listed but inert.
Settings → Plugins: enable/disable, uninstall (removes folder + its settings, asks
about its secrets), "Install plugin…" (folder picker or .zip — unzip via existing fs
capability into the plugins dir), and a dev **hot reload** button per plugin
(deactivate → re-import with cache-bust → activate) so authors iterate fast.
Trust v1 = everything installed is `trusted` (full ctx) behind consent; sandboxing
is future work — the ctx surface IS the eventual capability-gating boundary, so no
API redesign later.

**P8.3 — The Docs Hub.** Core plugin `src/plugins/docs-hub/`: a "Docs" tab
aggregating (a) the kernel handbook (`docs/handbook/`, bundled with the app) and
(b) every enabled plugin's `contributes.docs` folder. Sidebar tree by
plugin, markdown rendering (pick a light renderer; log the dependency decision),
client-side search over titles + frontmatter descriptions + headings, and a version
badge from each manifest. One place, one link — this is the user's single
documentation home. Emit `docs.indexed` after each (re)index.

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
clip from the Phase 5 studio feed (`genVideo` done + `asset` video ready) as poster
cards (MediaService URLs) with duration, source-node link ("Reveal on canvas" →
`pendingFocus`), and live updates — generate a video on the canvas, switch to
Studio, it is already there.
**P9.2 — Sequences (the timeline seed).** Multi-select → "Add to sequence": a named
ordered list `Sequence { id, name, clips: [{handle, nodeId?, in?, out?}] }` persisted
in `broll-studio` DB (own store, project-scoped, registered with factory reset).
Reorder by drag; play a sequence = the fullscreen slot playing clips consecutively
(single `<video>`, swap src — respects rule 6). Explicit v0 NON-goals, written in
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

**Read first:** chapter 03 (all), 02 §3.

The webview cannot listen on a port; Rust can.

```text
Agent ──MCP (streamable HTTP, 127.0.0.1:8517, bearer token)──▶ Rust (axum + tokio)
Rust ⇄ webview: emit("agent://request",{reqId,method,params})
               invoke("agent_response",{reqId,result}) → oneshot channel
Webview bridge (src/kernel/agent/bridge.ts) → KernelApi → reply
```

**P10.1 — Rust.** Deps: axum, tokio, serde, serde_json, uuid. Server task on setup;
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
`cargo check`/clippy clean; ACL audit: gateway widens nothing. End-to-end: curl
dispatch adds a generator; a real MCP client runs get_state → describe_node_types →
dispatch gen.run → get_runs → (on failure) get_terminal → docs_search. Security
review (ask-first item): 127.0.0.1 bind, bearer everywhere but /health, token
rotates per launch, default-on decision logged. Handbook `agent-gateway.md` written.

---

## Phase 11 — OS workers, supervisor, real processes (4–8 days; deferrable)

**Read first:** chapters 03 §7.5, 08, 11.

Infrastructure for the ffmpeg/AI-node future, proved on one real job.

- **Protocol** (`protocol/worker.ts`): NDJSON over stdio — hello {workerId, kinds,
  pid, version} · heartbeat (500 ms) · task · progress · result · log · shutdown.
- **Rust supervisor:** spawn sidecars (shell-plugin sidecar, capability scoped to the
  NAMED binaries only — never broad `shell:allow-execute`); process table; 3 missed
  heartbeats → `unresponsive`; exit → `crashed {code, stderrTail}`; restart with
  backoff (max 3); forward everything as `worker://event`; metrics 1 Hz via
  `sysinfo` → `worker://metrics`.
- **Kernel adoption:** worker tasks map to RunRecords; the reserved statuses go live
  (`unresponsive` flag, `crashed` → `interrupted` + stderr detail). Processes tab
  gains a Processes-proper section: pid, kind, state, CPU, RSS, restarts, Kill →
  `worker.kill`. The Phase 4 contract said rows get richer — this is that.
- **First worker:** `workers/media-worker/` (Node → sidecar binary): `hashFile`
  (stream SHA-256 — MUST reproduce the library's `br_…` derivation byte-for-byte on
  fixtures) and `probeMeta` stub. Library uses it when `isTauri && workerAvailable`,
  webview fallback otherwise (I1), feature-flagged one phase.

**Gate:** kill the worker → supervisor restarts, terminal narrates, in-flight task
fails as `interrupted`, UI never hangs. Hash parity fixtures pass. Metrics visible.
Browser mode untouched.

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
**C3 The gate window** — before `openCanvas`: `canvasStore.id===null`, `getRf()`
null; `availableWhen` guards + `getRf()?.`; autosave keeps the `s.id` gate.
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
**C10 Physical pixels** — Tauri drop coords ÷ `devicePixelRatio` (platform.ts:84-86).
**C11 HTML5 DnD is dead** in-app on Windows — new drags are pointer-based
(dockDrag pattern).
**C12 Placeholder kind lie** — assets are born `kind:"video"`, corrected in
`enqueueProbe`; never hand-build asset placeholders.
**C13 Posters are shared** — canvas duplication shares keys; deleting a canvas never
deletes posters; any future GC ref-counts across canvas+library+prompts+studio first.
**C14 Ephemeral browser files** die on reload — provenance/handles tolerate dead
paths (`ephemeral` handles render the poster, warn on play).
**C15 Engine safety** — testMode default true; Lite pin; picker "lies" by design;
the Settings toggle confirms credit spend; §0.5 always.
**C16 References aren't on the wire** — nothing may claim otherwise in snapshots or
Processes.
**C17 Terminal cap 600** — audit data lives in action log + run history, never only
the terminal.
**C18 Ids** — keep `newId`; fix hand-rolled stragglers (`takeScreenshot`)
opportunistically.
**C19 `CanvasDoc` embeds RF types** — no React Flow upgrade during this migration.
**C20 `view` widening** ripples into `useShortcuts`/`setView` — compiler errors are
the checklist.
**C21 SCHEMA_VERSION discipline** — bumps at Phases 1 (3) and 12 (4); migration +
test in the same commit; load-time funnel semantics preserved.
**C22 Vitest is Node** — no DOM in kernel tests; `fake-indexeddb/auto`;
`createCanvasStore()` factory; guard `localStorage`/`createObjectURL` like existing
code.
**C23 Agent + plugin security** — gateway 127.0.0.1 + bearer only; installed plugins
are full-trust behind consent (v1) — say so plainly in the consent screen and
handbook; secrets never in events/logs/snapshots; ACL never widens for convenience.
**C24 Media golden rules** (Phase 5) bind every phase after it — especially: events
carry handles not Blobs; no `fetch()` of whole media for display; URL cache is the
only URL minter.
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
stored value; masked in UI; excluded from "Copy for AI".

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
- After Phase 2: ALL mutations go through dispatch(). New user actions = commands
  with zod schemas. After Phase 5: media moves as MediaHandles only — bytes are
  written once; events/commands never carry Blobs; nothing fetch()es whole media
  for display.
- Plugins sign the citizenship contract: pluginId-stamped logs, kernel-guaranteed
  run status, docs/index.md in Agent-Skills format. Use the bcv-plugin-author
  skill's scaffold for every new plugin.
- Undo: one user action = one snapshot; background patches never snapshot.
- Persistence: saved-shape changes bump SCHEMA_VERSION with migration + test in the
  same commit. Never delete user data.
- Ask first: WIRE_MODEL / flowConfig.testMode / FlowPilot wire changes; data
  deletion; security posture (ACL, gateway auth, secrets); new dependencies beyond
  the prompt's list; changing an invariant; skipping a gate. Decide everything else
  yourself and record it in the decision log (docs/architecture/17-…).
- Keep current, unprompted, every phase: docs/architecture, docs/handbook, the Docs
  Hub content, .claude/skills (run scripts/sync-skills.mjs), this file.
- Small commits: `phase-N: <what> (<why>)`.
```

## Appendix B — Session kickoff (paste to start each session)

```text
We are executing docs/BCV_PLATFORM_PROMPT.md, Phase <N>: <title>.
1) Read CLAUDE.md, the phase section, its "Read first" chapters, and cited ledger
   items. Re-verify guide claims by grep.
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
| 0 | Clean build, ClipPilot gone, skills + hook bootstrap | 1 d | no |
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
