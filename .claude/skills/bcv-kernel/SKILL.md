---
name: bcv-kernel
description: Guards the B-Roll Canvas kernel rules — invariants I1–I14, "commands are the only user-initiated mutation path", one snapshot per user action, media as handles — for any work under src/kernel/, src/state/, src/storage/, or the controller.
---

# bcv-kernel

Read before touching `src/kernel/**`, `src/state/**`, `src/storage/**`, `src/plugins/gen-kit/engine.ts`, `src/plugins/gen-kit/jobQueue.ts`, `src/inspector/**`.

## The five rules
1. Components read stores and call actions/commands; they never touch storage or Tauri directly.
2. One user action = one undo snapshot; hydration and status patches never snapshot (`mutate(fn, { snapshot: false })`, `updateNodeData`). Known pre-existing pair: a Run snapshots at insert and again at settle-time rearrange — do not multiply it.
3. Every persisted-worthy change bumps `rev`; autosave (500 ms, `s.id` gate) is the only writer of canvases.
4. Persisted-shape change ⇒ bump `SCHEMA_VERSION` + migration + test in the same commit. The funnel restamps any mismatch and normalizes unconditionally — never make it reject.
5. Kernel code (`src/kernel/`) imports no React, no `@xyflow/react`, no `@tauri-apps/*`, no slice stores — inject probes/adapters from app code instead.

## Money paths (ask first)
`src/plugins/google-flow-nodes/config.ts` (`testMode: true` HARD RULE), `src/plugins/google-flow-nodes/client.ts` (the wire) and its `models.json` (wire ids). Anything that changes what is sent to FlowPilot, including which default video model a node runs, is ask-first.

## The protocol package (Phase 1)
`src/kernel/protocol/` is the vocabulary: `KernelError` (`{code, message, detail?}`, message never carries the code), `RunStatus` + `assertTransition`, `EVENT_NAMES` + `assertPayloadSerializable` (no bytes in events), `MediaHandle` + `handleId`, `CommandSpec`/invocation/result envelopes, the manifest zod schemas (`parsePluginManifest` names field + fix). Add new shapes there, `.describe()` every zod field, and keep `tests/kernelImports.test.ts` green (it greps `src/kernel/**` for forbidden runtime imports). Handbook pages: `docs/handbook/`.

## The command bus (Phase 2)
- `src/kernel/commands/bus.ts` is the only door in: `dispatch(name, params, { source })` → lookup → injected `availableWhen` probes → zod → handler → result → events → action log. It never throws; failures are `ok:false` values. It never imports a store — probes/snapshot/emit/log come from `src/commands/hooks.ts`.
- Adding a command: `src/commands/defs/<namespace>.ts`, `reg(bus, spec, handler)`; `name` = `namespace.verbObject`; every zod field `.describe()`d; resolve ids → `KernelError("NOT_FOUND", …)`; `undo:"internal"` when the body snapshots, `"none"` when it never does, `"boundary"` only for a brand-new non-snapshotting handler; `agentVisible:false` for native pickers; `await` lazily-initialised stores. Then add it to `docs/handbook/command-catalog.md` (`tests/commandCatalog.test.ts` checks) and make the UI `run()`/`dispatch` it — never call the function from a `.tsx` file (`tests/commandGate.test.ts`).
- `keymap.ts` dispatches by name and must never import `src/commands/` or anything touching `window` at import time (Node test). Keys stay data.
- I12 exemptions (stay direct): hydration and status patches, layout `mutate({snapshot:false})`, per-pointer-move changes, selection-only mutates, drag-start snapshots, per-keystroke text edits, pure UI state — the list is in `docs/handbook/commands.md`.

## Events (Phase 3)
- Emit through `src/kernel/events/hub.ts`: plain data only (ids, keys, handles — the DEV guard walks every payload), `namespace.nounPastTense` names from `EVENT_NAMES` (extend the catalog + `docs/handbook/events.md` + chapter 17 together). Delivery is a microtask; only `work.pendingChanged` is synchronous — do not add more sync streams without a written reason.
- Anything that can fire per pointer move goes through `emitThrottled(key, …)` (C9). `canvas.changed` means "rev moved", never "content changed".
- Never subscribe the Terminal to `"*"` (C17). App-side sources and adapters register at module evaluation in modules tests already import (appStore, canvasStore, terminalStore) — there is no kernel bootstrap in vitest.
- Correlation: pass `ctx` down (`generate*({ctx})` → `GenerateRequest.ctx` → `JobOptions.ctx`); narrate with `term.withCtx(ctx)`.

## Runs (Phase 4)
- Every slow job is a `RunRecord` (`src/kernel/runs/runRegistry.ts`): `createRun` → `transition` through the protocol matrix (`BAD_TRANSITION` otherwise; owners call `safeTransition` so bookkeeping never breaks the work) → `run.finished`. Records are plain data (`error` = `{code, message, detail?}`) — never Blobs, nodes or error instances.
- The OWNER holds the `AbortController` (the engine); the queue only observes `JobOptions.signal`; transports take `ctx: {signal, progress}` and check `isCancellation(e)` BEFORE wrapping into NETWORK. A cancel narrates at info — never write an error entry for one (one error per FAILED job is pinned by `tests/flowEngine.test.ts`).
- Cancel by node until Phase 12 (`run.cancel {nodeId}` → newest active run on the card); `stalled` is derived at read time (no kernel timers); ingest probes are runs without `cancel`; the reload wording stays `failed` + "Interrupted —".
- `system.snapshot` = `kernel.getSnapshot()` (`src/kernel/kernel.ts`, providers wired in `src/commands/kernelWiring.ts`) — extend it there and keep it serializable. New `view` ids go in four places: `appStore` (two unions), `TopBar`, `view.set`.

## Media plane (Phase 5)
- Bytes are written once; everything else passes keys/handles (`MediaHandle`, `src/kernel/protocol/media.ts`). Never copy a blob between slices — point at the key; a copy is a named rule-7 decision in chapter 17.
- URLs: ask the kernel URL cache (`usePosterUrl`/`getPosterUrl` are shims over `src/kernel/media/urlCache.ts`). Never revoke a blob-key URL; a minter outside the cache registers (`urlCache.registerForeign`). Probes: consult the probe cache first (`enqueueProbe` does); posters of dropped files are `poster:h:<hash>` and shared.
- Every mounted `<video>` reports a slot (`useVideoSlot(surface, active)`; offscreen creators `acquireVideoSlot`). The kernel may not import `storage/`/`platform/` — inject through `src/media/mediaWiring.ts`.
- Databases: one list (`src/kernel/services/databases.ts`); a new store goes into `kernelDb.ts` with a `KERNEL_DB_VERSION` bump and an idempotent upgrade; a new database registers a closer. Boot: slice inits are awaited in `initApp` and must memoize their in-flight promise; nothing reads media at boot.
- The instruments (`system.snapshot.media`, the Processes Media card) must stay flat across tab switches — `tests/mediaPlane.test.ts` simulates it; the handbook page `media-plane.md` tells the complete story.

## Registries (Phase 6)
- A node type is a JSON manifest (`NodeTypeManifestSchema`) in `src/kernel/registry/nodeTypes.ts`; the six core ones live in `src/canvas/nodeManifests.ts`. Anything that must be CODE is named by id (`predicate: "videoRefsAllowed"` + `registerConnectionPredicate`; `resolveType: { fromData }`); `ui.component` is a component NAME the host resolves (`NODE_COMPONENTS` in `FlowCanvas.tsx`). A manifest must refer to registered data types; a different manifest for a taken id needs `{ replace: true }`.
- `connectionVerdict` is the ONE legality rule; `edgeRules.ts` keeps its exported signatures and calls it (`verdictFor` exposes the reason to `canvas.connect`). It judges NEW connections only — the registry never re-validates stored edges on load. Mode-gating stays a UI affordance.
- Capacity only through `capacityConflicts(edge, edges, targetType) → { duplicate, evict }` (keyed on the resolved target port via `targetPortOf`); the `onEdgeCreated` eviction stays inside its microtask; cascades (the `frameClone` delete) stay caller-side.
- Every rulebook change must show in `tests/edgeRules.characterization.test.ts` — re-baseline ONLY with the flipped cells listed in the commit. Agents read `nodes.describe`; the page is `docs/handbook/node-types.md`.

## Plugin host (Phase 7)
- A plugin is `src/plugins/<id>/{manifest.ts,index.ts,docs/index.md}`; the host (`src/kernel/plugins/host.ts`) hands it ONE `PluginContext` and tracks every registration — never let a plugin reach a store, the bus or the hub directly; extend the ctx instead (and its test in `tests/pluginHost.test.ts`).
- UI contributions are OPAQUE values in kernel registries (`registry/ui.ts`, `settingsSections.ts`, `themes.ts`); the host app renders them (`PluginSurfaces.tsx`, `TopBar`). `appStore.view` is a string — `view.set` validates; never compare `view` to a literal other than `canvas`/`docs`/`library` (the audit test).
- Settings are declared (`contributes.settings`), read through `ctx.settings.require` (→ `CONFIG_MISSING`), stored in `broll-kernel` v2; secrets only through the `SecretStore` (keychain inside Tauri, the warned fallback elsewhere) — never in an event, a log line, a snapshot or the action log (the guards exist; keep them). A money-path setting is `dangerous` with a confirm word (`flowTestMode` → `SPEND`).
- Boot order is fixed: commands → core plugins registered → settings loaded + FlowPilot applied → theme → plugins activated → `initApp`. The Terminal SERVICE is module-evaluated and always on; only its panel is a plugin.
- Themes are token maps; new colours are tokens in `:root` + `DEFAULT_TOKENS` (the gate script fails on a new literal); JS reads `cssToken()`.

## Installed plugins + the docs index (Phase 8)
- `src/kernel/plugins/installed.ts` discovers `<appData>/plugins/<id>/` over INJECTED adapters (`PluginFs`, a bundle importer, `pluginStateIdb` — `broll-kernel` v3, the `plugins` store); the bundle imports LAZILY at first activation, so NO plugin code runs before consent; consent is per VERSION; every broken folder is contained and narrated (C29). Never import Tauri here — extend the adapters in `src/plugins/installed/` instead.
- The host has `setEnabled`/`unregister` (Phase 8); themes and settings specs go WITH their plugin — an active theme falls back to `default` on the spot. The `plugins.*` management commands are UI-only (enabling arbitrary code is a human decision); only `plugins.list` is agent-visible.
- `src/kernel/docs/docsIndex.ts` is pure (frontmatter, headings+slugs, scored search, link resolution) — the docs-hub PLUGIN feeds it sources and renders marked TOKENS as React; there is no innerHTML anywhere, keep it that way.

## The agent gateway (Phase 10)
- `src/kernel/agent/bridge.ts` is a PURE router: the Tauri transport is INJECTED (src/kernel may import neither `@tauri-apps` nor `src/platform` — that slice is in the forbidden set); every request gets exactly ONE response; guarded tools answer `NO_PROJECT` (a bridge-only code — the bus says `NOT_AVAILABLE`); a hung tool is cut at 25 s under the Rust 30 s oneshot. The Rust half is `src-tauri/src/gateway.rs` (axum, 127.0.0.1 only, per-launch bearer, `/health` open).
- Tools (`src/agent/tools.ts`): READS hit kernel/stores directly and never touch the action log; MUTATIONS dispatch with `source:"agent"` (the ⚡ badge) and refuse non-`agentVisible` commands. The bearer token never rides a hub event (`token` is a poisoned key in `assertPayloadSerializable`), a log line, or storage — Settings → Agent is its only surface.
- Recipes: `broll-kernel` v4 `recipes` store + `src/kernel/services/recipesStore.ts` (templating: exact `{{param}}` keeps the value's type; `{{$N.path}}` reads step N's result); `recipes.save` captures the SUMMARIZED action log and refuses `<secret>`-masked steps.
- Any Rust change: `cargo check && cargo clippy -- -D warnings && cargo test` before the commit — verify.sh runs them, the pre-commit hook does not.

## History + provenance (Phase 12)
- Finished runs + the action log persist in `broll-kernel` v5 (`runHistory`/`actionHistory`, 2000 each, FIFO over sortable `${ts16}:${id}` keys; `runKeys` = the `${projectId}:${runKey}` duplicate index). The service (`kernel/services/history.ts`) is enqueue-serialized, error-swallowed, and debounces action-log writes 500 ms — dispatch NEVER waits on IDB; a log clear() discards its buffer (factory reset re-persists no ghosts).
- `RunRecord.projectId` scopes history — stamp it at every NEW createRun site (the ctx already carries it); the kernel may not read the projects store.
- Result cards carry `runId` (SCHEMA_VERSION 5, stamp-only): the engine `onRun` callback is the only moment the id can reach the card. Pasted cards KEEP it (historical truth). `gen.rerun` trusts the CARD, not the generator; `run.show` deep-links Processes.
- The runKey hashes the APP model id + testMode + engineMode + sorted ref identities — never the wire model string (flowClient stays the only file that talks HTTP), and the duplicate toast is a HINT: generation always proceeds.

## OS workers (Phase 11)
- Spawn from RUST only (`src-tauri/src/supervisor.rs`, tokio::process, CREATE_NO_WINDOW) — zero capability entries; the webview must never gain process-spawning. The worker wire is NDJSON; `src/kernel/protocol/worker.ts` is the authority WITH teeth: the Tauri transport `safeParse`s every event and `tests/workerRustShapes.test.ts` greps the Rust `json!` literals against the schemas — a Rust key rename goes red.
- `src/kernel/workers/client.ts` gets its transport INJECTED (never Tauri); worker traffic rides `worker://event`/`worker://metrics` Tauri events — the hub sees only `worker.statusChanged`.
- The media-worker `hash_file` must stay BYTE-IDENTICAL to `libraryFs.fingerprintPath` (empty tail ≤128 KB, the overlap band, big-endian size, caller-trusted size) — the two-language pinned parity fixtures (`tests/workerHash.test.ts` + the crate tests) are the drift gate.
- `unresponsive` is a stored RunRecord FLAG (`setUnresponsive`), never a status — the run's OWNER sets it from `worker.statusChanged` while riding the worker (the scan run does). A worker crash never maps to `interrupted`: the per-file in-page fallback takes over and the run ends `done` (the crash story lives in the Terminal + the Workers table). Library scans are `library.scan` runs — cancellable, worker-hashed behind `kernel.workerHash`, in-page fallback per file (I1).

## Feature Pack 1 principles (docs/FEATURE_PACK_1_PROMPT.md, in progress; invariants I15–I20 in CLAUDE.md)
- **Schema first**: every parameter set (AdjustSchema, trim, speed, ModelCatalog, provider extras) is a zod schema with `.describe()` + explicit min/max/default — UI, commands, agent docs and tests all DERIVE from it; a range duplicated in UI code is a bug.
- **Sections, not branches** (LIVE since FP1-2): anything varying by node type is an `inspectorSections`/`adjustTabs`/`sidebarPanels` contribution with `appliesTo` (`src/kernel/registry/inspectorSections.ts`; `dataTypes` is decided from the manifest by `mediaTypeOf`), never a `type ===` check (the legacy ~65 checks are backlog; add zero).
- **Gesture-level undo (I19, as built in FP1-2)**: slider `onInput` → the transient `useLiveEdit` override (the preview reads it; the STORE is untouched); `onCommit` (pointer-up/key-up/blur/Enter) → the registered command, `undo:"internal"`, whose body snapshots ONCE and only on a real change (the roster test forbids `"boundary"`). One drag = exactly one `past` entry, and undo restores the PRE-gesture value — a live store patch + a commit snapshot would capture the post-drag state (`tests/inspector.commands.test.ts` proves it on a private `createCanvasStore()`).
- **One renderer, one decoder (I17, as built in FP1-3)**: `getGradeRenderer()` (`src/media/grade/renderer.ts`) is the ONE canvas + WebGL2 context app-wide, LEASED (`claim`/`release`; the newest claim wins, the previous owner re-takes when free) and parked over MediaView's media element — the `<video>` keeps decoding, the canvas paints each presented frame through the LUT; `stats().gradeContexts` must read 1. `MediaView` holds the single video slot per surface and YIELDS to the fullscreen viewer and the canvas Library panel's editor — NOT to a hover preview (that restarted the clip; a hover may briefly be a second decoder, as rule 6 always allowed). Graded thumbnails are the in-memory LRU in `src/media/grade/thumbs.ts` (200, foreign URLs, revoked on eviction) — never the blob store (I16).
- **Preview = export by construction (as built)**: `src/media/grade/bake.ts` is the per-pixel chain, baked into the 33³ red-fastest LUT (`bakeLut`) that the renderer's LUT pass and `exportGraph.ts` share; only the spatial pass (sharpen/clarity/vignette/particles) may differ and is documented "near-identical". `tests/grade.bake.test.ts` are the reference tests — changing the maths is ASK-FIRST. `AdjustSchema` (`src/media/grade/schema.ts`) is the only place a range lives (PARAMS/HSL_PARAMS carry the slider metadata beside each field).
- **Derived views, not second models (as built in FP1-4)**: the Navigator (`src/navigator/selector.ts`) is a PURE memoized function of the store's nodes + edges (rows, nesting via `result` edges, lowercase haystacks; `model.ms` against the 2 ms budget) — the panel draws `node.selected` and dispatches `nav.*` / `canvas.*` for every gesture, never writing the store. The left dock renders only the `sidebarPanels` registry (`registerSidebarPanel`; core panels in `src/sidebar/register.ts` at module evaluation, like the Inspector); `libOpen.canvas` is derived from `sidebarPanel`. Copy scopes (`src/canvas/copyScopes.ts`) walk `ref`/`link`/`result` edges backwards and never `note` edges (F11).
- **Core reaches a plugin only through a seam CORE owns (as built in FP1-6)**: the Library is `src/plugins/library/`; core never imports it (`tests/library.plugin.test.ts` greps — `src/plugins/registerCore.ts` is the one exception). What core needs (Documents: items / roots / the picker embed; the Inspector: the rename mirror; the fullscreen viewer: screenshots; the controller: boot + canvas-root maintenance) is an interface in `src/state/libraryAccess.ts` with an EMPTY default (a real zustand store that does nothing), filled by `activate(ctx)` via `setLibraryAccess`, cleared on deactivate — so a switched-off plugin degrades to "empty", never to a throw. Shared TYPES go to the protocol (`kernel/protocol/libraryTypes.ts`). Plugin commands keep their old names when the namespace matches; the core roster loses them (108) and the catalog marks them `*(plugin: id)*`. Convert the next slice the same way (Documents, Canvas remain).
- **Nothing provider-specific in core (I15, ARMED since FP1-1)**: provider vocabulary lives only in `src/plugins/google-flow-nodes/` — `tests/providerIsolation.test.ts` is the gate; a whitelist row needs a written reason and self-checks for staleness. Every model question is answered by the gen-kit catalog from the ACTIVE provider's models.json (core never spells a model id); money-path questions (testMode/concurrency/spendWord) go through `gen-kit/runtime.ts`. Generator types are `flow.imageGen`/`flow.videoGen` (v6; old ids are one-version aliases — DATA may carry them, new CODE may not).

## Checklists
- Invariants I1–I14 with the command that proves each: `references/invariants.md`.
- Corner-case ledger C1–C30 distilled: `references/corner-cases.md`.
- Gate: `bash scripts/verify.sh` must end with `PASS: gate green` before claiming done.
