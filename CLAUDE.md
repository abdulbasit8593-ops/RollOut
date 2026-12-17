# Working agreements for Claude Code in this repo
- The 13-phase kernel+plugin conversion is COMPLETE (2026-08-31, all phases
  reviewed + user-smoked). The "After Phase N" rules below are PERMANENT
  invariants, not history. Read docs/architecture/00-start-here.md before
  structural work; every chapter of that guide has a Purpose section and a
  Decisions table (decision · why · what we rejected) — the docs describe the
  program AS IT IS, never a diary (history lives only in CHANGELOG.md and
  git); docs/handbook/ is the platform reference (the
  invariant ledger I1–I14 and corner cases C1–C30 live verbatim in
  .claude/skills/bcv-kernel/references/). Code wins over docs. The spec and
  phase plans were removed post-completion — git history keeps them.
- Gates: `npm run check` before every commit; `npm run build` before ending a
  session. Vitest is Node — kernel code never touches DOM/Tauri directly.
- After Phase 2: ALL user-initiated mutations go through dispatch(). New user
  actions = commands with zod schemas (src/commands/defs/, catalog in
  docs/handbook/command-catalog.md; exempt classes listed in docs/handbook/commands.md). After Phase 5: media moves as
  MediaHandles only — bytes are written once; events/commands never carry
  Blobs; nothing fetch()es whole media for display. After Phase 7: a tab, panel,
  overlay, theme, setting or node type is a plugin CONTRIBUTION through the
  PluginContext (never a literal in TopBar/BrollCanvasApp/appStore); settings are
  declared in manifests and secrets go only through `secrets.set` (the keychain in
  Tauri, the warned fallback elsewhere — never in an event, log or snapshot); a new
  colour is a token in `:root` + `DEFAULT_TOKENS` (the theme gate inside `npm run
  check` refuses a raw literal); a money-path setting is `dangerous` and only the
  Settings tab may set its dangerous value. After Phase 8: installed plugins live
  under `<appData>/plugins/<id>/` behind a PER-VERSION consent screen — the loader
  imports bundles lazily, so no plugin code runs before consent; the `plugins.*`
  management commands are UI-only (`plugins.list` excepted); a plugin's docs are
  `docs/index.md` in Agent-Skills format and appear in the Docs Hub (rendered from
  marked tokens — never innerHTML); `scripts/sync-skills.mjs` mirrors plugin docs
  into `.claude/skills/` (the pre-commit hook runs it — edit the plugin's `docs/`,
  never the mirror); the webview never reads the environment (secrets only). After
  Phase 9: the Studio tab is the REFERENCE plugin — the media pool comes only from
  `ctx.media.pool()` (re-read on `studio.poolChanged`; never emit that event from a
  plugin), sequences live in `broll-studio` and carry MediaHandles never blobs,
  playback is ONE cancellable run through the fullscreen slot (`loop?`/`onEnded?`),
  and `view.revealNode` is how anything points at a card. After Phase 10: external
  agents reach the app only through the localhost MCP gateway (per-launch bearer,
  shown ONLY in Settings → Agent — the token never rides an event, log or store,
  and `token` is a poisoned hub-event key by design); the kernel agent router
  (`src/kernel/agent/bridge.ts`) gets its transport INJECTED — src/kernel may
  import neither @tauri-apps nor src/platform; agent READS bypass dispatch (no
  action-log spam), agent MUTATIONS dispatch with source:"agent" (the ⚡ badge)
  and non-agentVisible commands are FORBIDDEN at the tool layer too; `get_state`,
  `list_commands`, `describe_command` and `dispatch` are UNGUARDED — `dispatch`
  lets only an `availableWhen: "always"` command through on the gate
  (`project.list` / `create` / `enter`; the blanket guard once refused the very
  `project.enter` its error named, 2026-10-11); a command that creates cards
  RETURNS their ids (`gen.newGeneratorFrom` → genId, `gen.spawn*` → genIds,
  `canvas.pasteGraph` → nodeIds + edgeIds, `library.sendNodeToLibrary` →
  itemId — never make an agent diff the graph); a plugin type's `agent.dataKeys`
  is its graph.get whitelist (core types keep `graphView.ts`'s); `gen.run` on an
  executor card answers after `EXECUTOR_GRACE_MS` (a refusal still surfaces, the
  run goes on — the gateway cuts a tool at 25 s); recipes live
  in `broll-kernel` v4 and `recipes.save` refuses `<secret>`-masked steps; any
  Rust-touching commit runs `cargo check && cargo clippy -- -D warnings &&
  cargo test` by hand (verify.sh runs them; the pre-commit hook stays JS-only).
  After Phase 12: finished runs + the action log PERSIST (`broll-kernel`
  v5, 2000 each FIFO, per project; the service is enqueue-serialized and
  error-swallowed — dispatch never waits on IDB); RunRecord carries projectId +
  runKey (stamp them at every new createRun site); result cards carry runId
  (SCHEMA_VERSION 5, stamp-only — a migration must never invent fields); the
  duplicate-request toast hashes the APP model id + testMode + engineMode (NEVER
  the wire string — flowClient stays the only file that talks HTTP) and
  generation always proceeds; toasts may carry ONE action button. After Phase 11
  (executed last): workers are spawned FROM RUST (supervisor.rs, tokio::process
  — zero capability entries ever; the webview must stay unable to run programs);
  the NDJSON worker wire's authority is src/kernel/protocol/worker.ts; worker
  traffic rides worker://event / worker://metrics (Tauri events), never the hub
  (the one hub summary is worker.statusChanged); the media-worker hash MUST stay
  byte-identical to libraryFs.fingerprintPath (the pinned two-language parity
  fixtures are the gate — change one side only and a test goes red); library
  scans are cancellable `library.scan` runs, worker-hashed behind
  kernel.workerHash with the in-page fallback (I1); "unresponsive" is a stored
  RunRecord FLAG, never a status; a new worker = a workspace member under
  src-tauri/workers/ + bundle.externalBin + scripts/build-worker.mjs.
- Feature Pack 1 (complete; its commits are `fp1-N:`)
  adds invariants I15–I20: I15 nothing provider-specific outside
  src/plugins/google-flow-nodes/ (no FlowPilot/flowClient/flowConfig/WIRE_MODEL/
  Google model ids in core — ARMED since FP1-1: tests/providerIsolation.test.ts,
  case-insensitive incl. marketing labels, whitelist rows need a reason; its F1
  twin refuses bare "imageGen"/"videoGen" literals); I16 trim/speed/grading are node.data parameters,
  stored bytes never change, graded thumbnails are in-memory LRU only (never the
  blob store); I17 one decoder + ONE WebGL renderer app-wide (Inspector/
  fullscreen/grading share the single video slot); I18 every new control
  dispatches a schema'd agentVisible command; I19 one drag = one snapshot
  (onInput = no-snapshot patch, onCommit = the command); I20 unknown node types
  render data-preserving placeholders, never a crash. Pack principles: schema
  first (UI/commands/docs/tests derive from the zod schemas), sections not
  branches, one displayName(node), preview = export by construction (LUT-baked;
  spatial passes documented "near-identical"). After FP1-1: generation is
  gen-kit (src/plugins/gen-kit/ — the GenerationProvider contract, the KIT owns
  the poll loop, the catalog answers every model question from the ACTIVE
  provider's models.json, the runtime seam answers testMode/concurrency/
  spendWord) + provider plugins (google-flow-nodes is the reference — its
  models.json app ids are STABLE, they enter the runKey); generator types are
  flow.imageGen/flow.videoGen (SCHEMA_VERSION 6 — the first REWRITING
  migration; the old ids are one-version registry ALIASES and the zod enums
  accept both, so old recipes replay; new code uses canonical ids only, F1);
  the node-types table serves `default` → the node shell's placeholder path (I20); a provider's
  settings live under ITS plugin id (legacy kernel.flow* carried over
  copy-if-absent via settingsService.rawStored — a legacy testMode=false is
  never carried); plugin registrations live in activate() via arm functions
  returning disposers, NEVER at module evaluation (disabling must disable;
  tests arm via tests/setup.ts); type ids and default models come from
  generatorTypeId()/the catalog, never spelled. After FP1-2: the Inspector
  (src/inspector/) is the canvas's right panel — sections come from the
  inspectorSections registry with appliesTo (dataTypes decided from the
  MANIFEST via mediaTypeOf; never a type check in the panel); MediaView
  (src/media/MediaView.tsx) is the ONE preview box and yields its <video>
  only to the fullscreen viewer and the canvas Library panel's editor (never
  to a hover preview — that restarted the clip); a focused slider/checkbox
  is not "typing" (isEditableTarget) so Ctrl+Z works after a drag; trim/speed
  ranges come from src/media/editSchema.ts (schema first); a slider's LIVE
  value lives in useLiveEdit, never the store — the commit command snapshots
  once (one drag = one undo step, I19; undo restores the pre-gesture value);
  the data-changing commands are undo:"internal" (the roster forbids
  "boundary"); node double-click = media.fullscreen (Shift+F toggles);
  displayName(node) is the one derived name; SCHEMA_VERSION 7 is stamp-only
  and the v6 aliases stay until the next release. After FP1-3: the colour
  grade is node.data.adjust shaped by src/media/grade/schema.ts (AdjustSchema
  — the ONLY place a range lives; sliders iterate PARAMS/HSL_PARAMS); the
  maths is src/media/grade/bake.ts baked into the 33^3 LUT the renderer AND
  the export share (preview = export by construction; changing the maths is
  ask-first now that tests/grade.bake.test.ts exists); ONE WebGL2 renderer
  app-wide (getGradeRenderer(), leased via claim/release — never a second
  canvas/context; stats().gradeContexts must read 1); graded thumbnails are
  the in-memory LRU in src/media/grade/thumbs.ts (never the blob store,
  I16; WebP since the feather); `effects.feather` (2026-10-11) is the fifth
  spatial knob and the ONE that writes alpha — the renderer's canvas is
  `alpha: true` / `premultipliedAlpha: false`, the shader writes straight
  alpha, the overlay hides the media element under it while it shows a
  frame, and a stored grade without `feather` parses as 0 (`.default(0)`,
  never a migration); a card's grade TRAVELS into a Studio clip
  (`PoolEntry.adjust` → `clipInputOf` / `clipInputOfCard` → `Clip.adjust`,
  a snapshot like trim / speed); every grade VALUE control dispatches adjust.* (I18; the HSL tab's
  chosen range and armed eyedropper are view state) with the live value in
  useLiveEdit.adjust (I19; bakes coalesce to one per frame during a drag);
  SCHEMA_VERSION 8 is stamp-only. After FP1-4: the left dock (src/sidebar/)
  renders ONLY the sidebarPanels registry (registerSidebarPanel /
  ctx.sidebarPanels.add / contributes.sidebarPanels — Navigator 0, Lines 10,
  Library 20 are core; never a literal panel in BrollCanvasApp); the open
  panel + width live in appStore (sidebarPanel/sidebarW, persisted) and
  libOpen.canvas is DERIVED from it (the Library panel lives in the dock now —
  the right rail keeps Inspector + Terminal; LeftRail.tsx is gone); the
  Navigator (src/navigator/) is a DERIVED view — the pure memoized selector
  builds rows + haystacks, the panel never writes the store: every gesture is
  nav.focusNode / nav.select / node.rename / canvas.* (I18), selection never
  snapshots; the tree windows in-house past 200 rows (no react-window); copy
  scopes (src/canvas/copyScopes.ts) walk ref/link/result edges backwards and
  never note edges (F11); Ctrl+B = sidebar.toggle; `/` focuses the Navigator
  search only outside editables (F12; a tab:canvas binding acting on
  src/navigator/searchHandle.ts). After FP1-5: the bottom dock renders
  ONLY node-type manifests' ui.dock declarations (src/canvas/dockItems.ts +
  DockBar.tsx holds no entry of its own — never add a node entry or a tool
  there; the cursor tools Select / Hand / Zoom / Text are src/canvas/CursorTools.tsx
  in the zoom pill; the characterization test greps both); a provider's generators get their
  buttons from the gen-kit factory; the user layout is kernel.dockItems
  (Settings → Dock items, written via settings.set). After FP1-6: the Library
  is a CORE PLUGIN (src/plugins/library/, id + namespace `library`; its data
  model is protocol in src/kernel/protocol/libraryTypes.ts) — nothing in src/
  outside that folder may import it (tests/library.plugin.test.ts greps; the
  plugin registry is the one exception); core reaches it through the seam
  src/state/libraryAccess.ts (empty default, filled by activate, cleared by
  deactivate) — Documents, the rename mirror, the legacy fullscreen viewer,
  the controller; the clip editor is DELETED (never resurrect it — the
  preview pane is MediaView + the Inspector's trim/speed rows committing via
  library.setItemEdit, the metadata form via library.setItemMeta — I18); the
  Inspector's MediaView yields to the fullscreen viewer AND to a hidden canvas
  tab (`yieldSlot={fullscreen || !onCanvas}` — the hidden panel must not keep
  decoding + driving the shared playhead); a core component that calls a
  seam-provided hook remounts on `present` (hook counts may not change
  between renders); the SDK now has ctx.project, ctx.databases.open
  (names must start with broll-<pluginId>; joins the factory reset),
  ctx.media.useUrl (+ BCV.useMediaUrl), ctx.inspector.registerSection and
  ctx.sidebar.registerPanel; library.* are plugin commands (108 core + 8:
  `library.list` / `library.get` are the agent's door, 2026-10-11); a
  `library:<itemId>` in a Studio pool id list is a Library item resolved
  through the seam's `itemHandle` (`clipsFromPool`, `ensureLibraryEntries`),
  and Media › Library is live over the same entries — the Studio never
  imports the Library plugin.
  ALL SEVEN PHASES OF FEATURE PACK 1 ARE BUILT (2026-09-05); the user's smoke
  rounds are pending.
- Feature Pack 2 (complete; its commits are `fp2-N:`).
  After FP2-0: posters are 1280 px / quality 0.9 (src/media/probe.ts —
  POSTER_MAX; graded thumbs follow) and a probe asks for CORS only off-origin
  (crossOriginFor); a Library card with no poster and no probe running shows
  a RETRY, never an endless spinner (reprobe / posterMissing /
  regenerateThumbnails in libraryStore); useMediaUrl catches + scopes like
  usePosterUrl; index.html carries the static splash (same classes as
  BootSplash.tsx — keep them in step) and the window opens maximized with a
  dark backgroundColor. After FP2-1: the default theme is GRAPHITE (neutral
  grays, a white accent, --text-on-accent for accent-filled controls; 66
  tokens); the old palette is the Forest theme; NO blue anywhere by design
  (the ONE exception, the owner's choice: `--port-active`, the media ports);
  @phosphor-icons/react is the second icon library (the chrome), lucide the
  long tail. After FP2-2: every Documents-tab action is a docs.* command
  (`docs.moveLine` / `docs.splitGroup` since 2026-10-11 — the importer's one
  BODY paragraph becomes scenes without deleting lines)
  (src/commands/defs/docs.ts; the store keeps no history → undo:"none");
  DocsView dispatches them — text fields commit via useDraft (pause / blur),
  never per keystroke; docs.delete / aiStructure / exportJson are UI-only.
  After FP2-3: the canvas reads kernel.canvasInput (auto / mouse / trackpad,
  src/canvas/canvasInput.ts — a pure wheel classifier + detector); in
  trackpad mode panOnScroll is on and zoomOnScroll off; Ctrl+wheel zooms in
  both; zoomOnDoubleClick is off. After FP2-4: the Studio tab is a TIMELINE
  editor (src/plugins/studio/timeline/ — model.ts is the schema + pure
  resolver, ops.ts the pure editing operations, store.ts the documents +
  the "studio" undo history, commands.ts the 53 studio.* commands, Preview.tsx
  the canvas compositor, TimelineEditor.tsx the ruler / lanes / drags,
  keys.ts CapCut's keymap); a sequence IS a timeline (broll-studio v2, v1
  records migrate on load; the Phase 9 studio.* commands act on the main
  track); every gesture ends in ONE command (a drag keeps its live offset
  locally — I19); Ctrl+Z goes through history.undo / history.redo and the
  undo-provider registry (src/kernel/registry/history.ts — a surface that
  keeps its own past/future registers with the views it owns; never wire a
  key straight to canvas.undo again); plugins register rebindable keys with
  ctx.keys.register (src/kernel/registry/keyActions.ts; ids must be
  namespaced); the preview may hold TWO decoders during a transition (the
  I17 amendment; tests/mediaPlane.test.ts rule-6 list names Preview.tsx and
  capture.ts); Phosphor icons are imported PER ICON PATH
  (@phosphor-icons/react/dist/csr/<Name>) — never the barrel; a tab id is
  read from the manifest, never compared as a literal (C20). After the Flow
  integration (2026-09-08): ONE Run click = ONE provider job whatever the
  quantity (`GenRequest.count` → `quantity: "x<N>"`; the kit's
  `runProviderBatch` + `downloadAll` → `ProviderBatch`; the engine's
  `generateImageBatch` / `generateVideoBatch`; `genFeature.runBatchIntoCards`
  fills N cards from N slots) — never N requests for a ×N; references ride
  the request as `GenRef`s (`refs` / `frames`) and the provider decides
  bytes-vs-id; result and asset cards carry the provider-neutral
  `provider { id, mediaId, projectId?, tileId? }` (SCHEMA_VERSION 9,
  stamp-only) that the provider's own commands act on (`flow.uploadMedia`,
  `flow.downloadOptions`, `flow.downloadMedia`, `flow.pickDownload` in
  `src/plugins/google-flow-nodes/media.ts`); core offers them by
  `commandTitle()` / `hasCommand()` only (I15); `src/canvas/placeBeside.ts`
  puts a re-download right of its source; `flow.listProjects` /
  `flow.useProject` (projects.ts, 2026-10-11) read FlowPilot's project list
  and pin one through the plugin's `projectId` setting (the "Not inside a
  Flow project" job error names them); the KIT retries a request ONCE when
  the provider's `shouldRetry(error)` calls it transient (`MAX_RETRIES = 1`,
  `retryDelayMs`; Flow: "unusual activity") — never a timeout or a cancel.
  FlowPilot's contract lives in
  `C:\Users\Nimra\Desktop\Api\docs\INTEGRATION_GUIDE.md` (never `git init`
  there, never `--reload`, never delete its `user_data/`).
- Feature Pack 3 (complete; its commits are `fp3-N:`).
  After FP3-0: a generated video's poster is PROVEN before it is stored
  (`src/media/ensurePoster.ts` — decode the provider's thumbnail, else decode
  the clip's first frame locally) and every card picture renders through
  the card media layer's CardPicture (PosterImg is retired) — onError → the
  average colour; never a broken-image glyph;
  `--radius-card` is the one radius for `.react-flow__node` / `.asset-card` /
  `.asset-lod`; `view.focusWorkflow` (Ctrl+Space, a KEY_ACTION on the canvas
  surface; the Space hold matches plain Space only) closes every panel and fits the graph;
  `inspector.toggle` is the Inspector's door (never `setInspectorOpen` from a
  control); the canvas tab strip holds tabs + "+" only — Rename / Duplicate /
  Delete… live in the tab's right-click menu. After FP3-1: the Inspector is
  THREE asides in a row — the Adjust panel (registry tab `adjust`, LEFT), the
  preview (MediaView at the asset's real bytes; default width 560 under the
  `inspector-v2` width key), the Edit | Details subpanel (RIGHT) — driven by
  `appStore.inspectorSub` / `adjustOpen` (session) through `inspector.setTab`
  (opens the subpanel), `inspector.toggleSub`, `inspector.toggleAdjust`,
  `inspector.reveal {sub}` (the canvas: single click = preview alone, double
  click = with the subpanel; a card's double click no longer opens fullscreen);
  `media.screenshot` (Shift+S = `editor.screenshot`; plain F stays "fit") takes
  the frame of the MOUNTED preview (MediaView registers its `<video>` in
  `src/media/previewVideos.ts`; newest surface wins) and places it beside the
  clip through `placeAssetBeside` — never guesses a time (NOT_READY without a
  preview); the waveform starts on. After FP3-2: the shell bar
  (`src/shell/ShellBar.tsx`) is the bottom of `.app-shell` on every tab and
  the gate; the Terminal is the plugin's `shell-bottom` drawer (`PanelSlot`
  now `"canvas-right" | "shell-bottom"`); the log bridge
  (`src/state/logBridge.ts`, installed once by the app shell) narrates the
  action log + every hub event (except `SKIPPED_EVENTS`) + window errors at
  debug level — never add ad-hoc logging for what the bridge already covers,
  never put a value in `settings.changed`; the Terminal ring is 2500 and
  evicts the oldest NON-error first (C17 kept); the lines live in `termLog`
  (`src/plugins/terminal/log.ts` — two lanes, O(1) counters, at most ONE
  notification per frame) and `useTerminal` is UI state only; the drawer is
  windowed with COUNTED row heights (`termWindow.ts`, memo rows, never a
  `scrollHeight` read) and the shell bar / Processes read counters, never lines; every line has a `topic`
  from `topicOf(tag)` — a new tag gets a row in `TOPIC_OF_TAG`; the filters
  are commands (`terminal.setLevel/setTopic/setChannel/setQuery/resetFilters`)
  and `terminal.read` is how an agent reads the log; a render crash lands in
  the Terminal through `ErrorBoundary` (canvas, tabs). After PY-1
  (2026-09-13): the supervisor (`src-tauri/src/supervisor.rs`) runs a TABLE
  of workers (`WorkerSpec`: media-worker, python-worker) and routes tasks by
  the kinds each hello declared (`route_kind`); the Python interpreter is
  DISCOVERED by Rust (`python/.venv` under the exe dir / the resource dir /
  the repo in debug, or `PYTHON_WORKER_EXE`) — never a PATH python, never
  named by the webview (C23); the supervisor reads BOTH worker pipes as
  bytes, decoded lossily (`next_lossy_line` — ONNX Runtime logs UTF-16 on
  Windows; tokio's `lines()` took the first such line for EOF, stderr stopped
  draining and the worker blocked on a full pipe: a transcription that never
  progressed, 2026-10-10) and a manual Kill terminates the process TREE
  (`kill_tree`, `taskkill /T` — the venv's python.exe is a launcher; its
  child is the real interpreter); the worker script `src-tauri/python/worker/
  broll_worker.py` is a bundle resource and `scripts/setup-python.mjs` makes
  the venv; the wire has `cancel` and an optional `started` line (the worker
  took the task off its queue — a worker-riding run moves Queued → Running
  there, never at submit; the first progress is the fallback for a worker
  that never sends it); the client is per-worker
  (`available(workerId)`, `workerFor(kind)`, `request(kind, payload,
  { timeoutMs, onProgress, onStarted, signal })`, `cancel`) and a crash
  rejects only the tasks the worker had STARTED — the waiting ones PARK (no
  timer) and the restart's hello re-submits them in order (2026-10-11); a
  manual Kill rides `crashed` as `manual: true` and narrates as a kill, never
  a crash; a worker-riding
  executor names its lane (`ctx.nodeTypes.register(…, executor, { lane:
  "worker:<id>", verb })`) so a task behind a busy worker reads "queued · N
  ahead"; the Python worker has TWO runner threads — the heavy lane
  (`transcribe`) and the LIGHT lane (`LIGHT_KINDS` = `PYTHON_LIGHT_KINDS`:
  `pyInfo`, `probeAudio`, `peaks`), so a waveform never waits behind a
  transcription (tests/pythonModels.test.ts pins the script's KINDS /
  LIGHT_KINDS to the protocol). After PY-3: the
  `python-models` core plugin (`src/plugins/python-models/`, namespace `py`)
  owns the local model nodes — data types `audio` / `sound` (audio | video) /
  `transcript` (`ctx.dataTypes.register`), node types `py.audio`,
  `py.transcribe` (executor `executor.ts` → the worker's `transcribe`),
  `py.transcript` (the CAPTIONS card: `words[]`, `segments[]`, `srtPath?` —
  text, never the video again; `mirrorMedia` stays for the Audio card); a video wired
  into a transcriber gets `py.insertAudioNode` dispatched from
  `canvas.edgeCreated`; a generated clip is written once to
  `$APPDATA/python-models/` for the worker; new local models = a worker kind
  + a card in this plugin. After FP3-3: the
  Library's canvas embed (`embed.mode === "canvas"`) draws its own head
  (`EmbedHead`: title + search + videos / images toggles) and never mounts
  the inner directory `Sidebar` (the dock hides its generic head for it via
  `data-panel="library"`); no dock head has a collapse icon (the strip icon
  and Ctrl+B collapse); `.panel-resize` / `.drawer-resize` are hairlines.
  ALL FOUR PHASES OF FEATURE PACK 3 ARE BUILT (2026-09-08); the user's
  smokes are pending. After 2026-09-17: a clip's grade is `Clip.adjust`
  (AdjustSchema) drawn through the ONE grade renderer (`draw.ts`
  `gradedSource`; the preview and the export LEASE it - claim / release);
  properties copy as patches in `timeline/propClipboard.ts` and paste
  through `studio.setClips`; the canvas grade clipboard holds a whole grade
  or a partial patch (`adjust.copy { paths }`); ContextMenu clamps itself
  inside the window; no minimap.
  After the Studio pack of 2026-09-16: the Media pane is
  `src/plugins/studio/mediaPane/` (CapCut's tabs + sidebars; ONE command
  `studio.setMediaView`; `MediaMeta.tags` / `categories` ride the pool);
  compound clips are `kind: "compound"` + `compound.tracks` (a nested
  timeline; `resolveAt` recurses; `allClipsDeep` for element caches);
  `studio.export` records the preview's compositor (`timeline/draw.ts`,
  shared with Preview.tsx) in real time via MediaRecorder (MP4 else WebM)
  or mixes audio offline to WAV (`exportRender.ts`; the pure half is
  `exportPure.ts`) - no ffmpeg, ever; the export takes `path` from an agent
  (`exportPathFor` puts the format's extension on it) and the save dialog
  stays the UI's (2026-10-11).
  After the sequence cards (2026-09-17): `sequence-node` is a core plugin
  (`src/plugins/sequence-node/`, namespace `seq`; node type `seq.sequence`
  with `data.sequenceId` = a Studio document tagged `origin { canvasId,
  nodeId }` — it imports the Studio's stores ON PURPOSE, one engine); the
  Studio duck-types a sequence card on `data.sequenceId` (never the type
  id); plugins add rows to a card's right-click menu through
  `ctx.nodeMenus.add` (`registerNodeMenu` in the ui registry;
  `src/canvas/canvasMenus.ts` appends them) and take the Inspector's preview aside through
  `ctx.inspector.registerPreview` (`previewFor`); a compound from a canvas
  sequence is LINKED (`Clip.linkedSequenceId` / `linkedAt`,
  `refreshLinkedCompounds` armed by `armLinkedCompoundSync` — a background
  patch, no history; cycles skipped); `mediaTypeOf` answers `audio` and
  `dataTypes: ["media"]` still excludes it; the Audio card mirrors its
  video's bytes with `kind: "audio"` and no status word (`isReadyAudio` =
  its mirrored handle, the pool's `meta.kind`), MediaView delegates sound to `AudioView`
  (`src/media/AudioView.tsx`, `drawWave`), the Library scans `AUDIO_EXTS`
  (`mediaKind: "audio"`, an `asset` card with `kind: "audio"`); ONE popup
  system (`src/ui/dialogs.tsx` — `openDialog` / `promptDialog` /
  `confirmDialog`, `<DialogHost>` in the app shell, `ctx.ui.dialog / prompt
  / confirm`) — never `window.prompt` / `confirm` again; menu shortcuts are
  `hint`s drawn at the row's right edge (`splitHint` lifts a trailing
  "(Ctrl+X)"); the zoom pill (`ZoomControls`) replaced React Flow's
  controls; the strip under the canvas has NO player — the Inspector plays;
  the Inspector is ONE column (the preview, then for sound the Audio section,
  then the collapsible Details block: `inspectorSub` = expanded, default
  true, `inspector.reveal { sub:false }` leaves it) — the grade keeps its
  LEFT aside for image / video only; the in-page waveform decode
  (`decodePeaksInPage`, private to the peaks job) falls back to plugin-fs
  `readFile` for a disk file and logs failures under the `waveform` tag; a
  flat or empty result draws as a dotted line (`isFlatPeaks`, compared as
  a float32);
  ARROWS draw from DECLARED geometry (step R retired the old rule): a card's
  box and `handles` come from createNode.ts, so React Flow draws every edge
  on the first frame, its cards mounted or culled — never re-measure a card
  (`updateNodeInternals`) or remap the edges (`refreshEdges`, deleted);
  `gen.rearrange`, the
  Rearrange button (CanvasActions) and the settle-time auto-layout are GONE
  (never re-add a layout pass after a generation); ONE selection ring: the
  node shell's `.react-flow__node.selected > .ns::after` for every card (a
  legacy frame included) — no outline on `.react-flow__node`, no per-type
  rings; STABLE REACT
  FLOW PROPS: `<ReactFlow>` gets nodes / edges / nodeTypes, `{...RF_STATIC}`
  (`src/canvas/flowProps.ts`: module constants + the module handlers of
  `src/canvas/flowHandlers.ts`, which read the stores at call time) and one
  tool-props object memoised on [tool, spaceHeld] — never an inline arrow,
  object or array (tests/flowCanvas.props.test.ts); the right-click rows are
  `src/canvas/canvasMenus.ts` (pinned by tests/canvasMenus.test.ts); a card
  never takes focus (`nodesFocusable: false`), Space is the key router's alone
  (`panActivationKeyCode: null`; the canvas surface's pointer-routed hold), and the dashed group box shows only around
  MORE than one selected card (`correctSelectionBox`, re-run by the graph
  index's subscription on every selected-ids change and a microtask after
  `onSelectionEnd`); ONE GRAPH INDEX (`src/state/canvasIndex.ts`, the one
  derived-facts subscription to canvasStore, bound first): a change is
  classified geometry / selection / structure — a drag frame builds nothing
  and wakes only the moved ids, a rebuild reuses every equal object; cards
  read `useNodeFacts(id)` (notes, stack, refs, inPorts, handlesUsed, source,
  plugin `ext` via `registerNodeFacts`, selected), edges `useEdgeFacts(id)`,
  panels `useNodeContent` / `useNodeData` / `useCanvasKey` /
  `useStructureDerived` / `useNavigatorModel` (`src/state/useCanvasIndex.ts`),
  handlers `canvasIndex.current()` (nodeById, edgeById, edgesByNode,
  selectedIds, keys) — never a whole-graph selector or a
  `getState().nodes.find` per card; the index is the one
  `studio.poolChanged` announcer (tests/canvasIndex.test.ts holds it to the
  P02 oracles on 200 graphs); THE SELECTOR GATE
  (tests/canvasSelectors.gate.test.ts, NO allowlist): no `useCanvas(`
  selector names `nodes` / `edges` except FlowCanvas's React Flow binding
  (`(s) => s.nodes`, `(s) => s.edges`), `useCanvas` always takes a scalar
  selector under its own name, only src/state/ subscribes to canvasStore,
  and no card / edge component, node-shell file or sequence-node plugin
  file reads `getState().nodes` / `.edges` (no exemption left); a
  panel's own fold is `useStructureDerived(fn, deps)` returning a PRIMITIVE
  (the Studio's sequence cards = `seqCardFold`, the strip's captions =
  `wordsOwnerOf` + that card's data); geometry has no signal of its own
  (nothing waits for React Flow to measure a card); the Inspector's
  Library section shows the full form for every media card (a card not in
  the Library is filed on the first commit — `DraftMetaForm`); the Words
  section is retired (the transcript card shows its words; the toolbar has
  Transcribe / Copy SRT / Save .srt by `hasCommand`); PERF RULE: no
  component selects over `s.nodes` (a drag replaces the array every frame;
  the selector gate refuses it) — read the graph index (a key, or the one
  card's facts / content / data); NEVER
  give `document.body` a class that a component also uses for itself (the
  strip's `canvas-tl-open` on the body sized the app to 300 px — the body
  class is `has-canvas-timeline`); waveform peaks are PERSISTED (the
  peaks job below — never a per-URL memory cache); the Studio preview's backing store is the
  on-screen size (the export renders the document's size); a card's own
  sequence writes the card's trim when its clip's edges move (In / Out live
  on the timeline, not in the Inspector). After 2026-09-18: the debug HUD
  (`src/debug/perf.ts` — `PerfSampler`, `foldFrames`; `DebugHud.tsx` at the
  top of the app shell; `debug.toggleHud` = F8, `debug.perf`) —
  the stores, the hub, the autosave, the blob store's poster reads and React
  Flow's re-measures call `perf.count(<name>)`; every counter is DECLARED
  once in `COUNTERS` (perf.ts — the HUD's counters row, `debug.perf` and the
  bench read that list; the bench reads the totals through the read-only
  `window.__bcvPerf`; the HUD shows DEV / PROD — judge smoothness on PROD;
  its counters row ends with `media q`, the ONE app media scheduler's
  waiting / running jobs — `mediaScheduler` in src/media/mediaWiring.ts,
  busy = interacting || isGestureActive() || clocks.transport playing, and
  it reads 0/0 with no frame requested while idle); a card picture is
  written ONLY through `storePicture` (src/media/pictures.ts: the bytes,
  their primed URL, the 480 px WebP `thumb:<sourceKey>` — the probe's own
  or the `makeThumb` job's, encoded in a module worker — the session thumb
  index of ONE `listKeys("thumb:")`, invalidation on `replace`);
  `primePosterUrl(` anywhere else is a reasoned whitelist row in
  tests/pictureWriters.characterization.test.ts (clip bytes, or a writer
  that moves in a named later step — delete its row when it moves);
  `armMediaJobs()` (the app shell) registers the `picture` / `makeThumb` /
  `graded` / `posterRepair` jobs, forgets a result whose URL was replaced
  (`media.urlReplaced`) or whose graded URL the LRU evicted, and arms the
  idle back-fill (canvas open + `studio.poolChanged`, background priority,
  cards in view first); the card media layer (`src/media/card/`:
  `cardMediaOf(node)` = the ONE description of a card's media, from its
  data + manifest `ui.media`; `CardPicture` = ONE persistent never-lazy
  `<img>`, swapped only after `decode()`, the colour tier hiding it;
  `CardMedia` = the hover video over it after the 150 ms intent of the ONE
  `cardHover()`, revealed on its first rVFC frame; `CardWave`; needs through
  `usePicture` / `usePeaks`, priority from `useCardPriority`) exists before
  any card uses it — the node-shell steps move the cards onto it; the
  surfaces OFF the canvas (Studio clip tiles, pool + subprojects, the
  sequence VideoPicker, the Library grid, the Documents clip card, the
  Prompts tiles) draw through the same layer with `zoomAware={false}`, an
  owner of their own (`<surface>:<id>:<useId()>` — never a bare node id:
  the hidden canvas keeps its cards' needs), a CONTROLLED `hovered` and
  their own video slot (`studio.hover` / `library.hover` / `docs.card`);
  no tile calls `usePosterUrl(` — only a player (MediaView / Fullscreen) may,
  and MediaView reads its poster through `usePicture` at the poster tier (the
  cardMedia characterization greps); a pool / Library / Docs entry is described by
  `cardMediaFrom(facts)`; a Library image's probe keeps its picture
  (`libposter:<id>` + thumb) and an image with none yet falls back to the
  file itself; plugins reach it through `ctx.media.usePicture` /
  `usePeaks` (the host prefixes the owner with the plugin id),
  `ctx.nodeFacts.register` (`<namespace>.*`, disposed on deactivate) and
  `BCV.CardPicture` / `CardMedia` / `CardWave` / `cardMediaOf` /
  `cardMediaFrom`; tiers and
  visibility read the SETTLED view (`src/canvas/settledZoom.ts`, published
  only when no gesture runs; only src/state subscribes to the canvas store,
  so the view's door is `subscribeViewport`); graded card pictures render
  at the tier's edge (`GRADE_EDGE` 480 / 1280, the `graded` job, never while
  busy, in memory only — I16); MediaView's poster is `usePicture` (poster
  tier) and a MediaView / AudioView that reports its time drives
  `clocks.inspector`; WAVEFORMS are a `peaks` need (`usePeaks`) answered by
  the `peaks` job (src/media/jobs/peaksJob.ts): the stored `peaks:<mediaKey>`
  record (640 floats, 2.5 KB; 0 bytes = over the in-page cap; the flat line
  = no audio), else the Python worker's streamed `peaks` kind for a disk
  file, else the bytes in hand, else — ONLY when the need says
  `allowInPageDecode: true` (AudioView, the timeline's ClipWave, the Library
  pane) — `decodePeaksInPage` once, else DEFERRED (a dotted line); every
  maker writes the record, and a waveform made for one need refreshes the
  deferred answers of the same media (`refreshPeaksOf`), a worker hello
  retries the deferred disk files (`retryDeferredPeaks`); a canvas card or a
  Media tile ALWAYS passes `allowInPageDecode: false` and never resolves its
  clip's URL for a waveform (tests/media.peaks.test.ts greps both;
  `decodePeaksInPage` / `decodePeaksFromBytes` are imported by the job
  alone);
  THE CANVAS GATE is `scripts/perf/` (Node + CDP, no dependencies, own ports
  5199 / 5198, a throwaway Edge profile, never 5173): `canvas-bench.mjs
  --prod --assert <profile>` judges a run against `thresholds.json`
  (ratio rules against `out/baseline-v2.json`, the seed-v2 HEAD before the
  rebuild) and `smoke.mjs` is the click-level smoke every rebuild step runs
  — a check HEAD fails is an `EXPECTED_FAIL` row naming the step that fixes
  it, and that step deletes the row (an unexpected pass fails the smoke);
  a viewport move
  does NOT bump `rev` (`setViewport` writes only the viewport; the
  save scheduler saves it `VIEWPORT_MS` later); a canvas exports / imports as
  ONE JSON file (`src/canvas/canvasJson.ts` pack / parse,
  `workspace.exportCanvasJson` / `importCanvasJson`, a dropped `.json` on
  the canvas imports, `importCanvasDoc` gives it a NEW id); PLAYBACK RULE:
  a playhead is a CLOCK (`src/kernel/media/playClock.ts`: `clocks.inspector`
  / `transport` / `hover`), never React state and never a store written per
  frame; nothing subscribes React to `transport.playheadSec` per frame — the
  editor / the player write the playhead line, the lit caption, the
  follow-scroll and the readout by hand (`useClockDom`, or a store
  subscription that fires on seeks only; `useClockEvery(0.25)` / a coarse
  quarter-second selector is the most a component may take); the ONE loop
  over a playing element is `attachPlaybackLoop` (rVFC, only between play
  and pause, the trim wrap inside — `usePlayhead` is GONE); the Inspector /
  the Library pane drive `clocks.inspector` (MediaView / AudioView
  `clock="inspector"`; the fullscreen viewer drives none), `requestSeek` is
  how anything else moves them, and the canvas strip syncs by EVENTS
  (src/plugins/studio/inspectorSync.ts: the Inspector's pause / seek /
  ended commit the transport once each, the line reads `mapClock`, a strip
  seek asks back, no echo flag); `kernel.inspectorPlayback`
  (play = select plays and loops, the default; still = the poster until a
  click); playback pauses while the document is hidden; THE TRANSPORT IS
  A CLOCK: `transport.playheadSec` is the COMMIT (written on pause, stop,
  seek, the end and `setActive` — never per frame; pauses go through
  `pauseTransport()`), `livePlayhead()` is "the playhead now" (the strip's
  Inspector source, else `clocks.transport` while it plays the active
  document, else the commit) and every command / gesture reads it; ONE
  DRIVER: `Preview` takes `active` and the active one drives
  `clocks.transport` through a lease (`driveTransport` — the NEWEST lease
  wins; the Studio's on the Studio tab, the sequence card's on the canvas;
  a lease released while its document plays commits the clock's time) —
  `tickTransport` / `publishTransport` publish through it; every other
  mounted Preview is a still; the Preview draws through `armPreviewLoop`
  (`createDrawLoop`: every frame only while it drives a playing transport,
  else ONE frame per invalidation — never a perpetual rAF, never a React
  render per media event); the playing video is the clock; the next two
  seconds' clips are pre-made and parked on their first frame
  (LOOKAHEAD_SEC), at most MAX_SLOTS elements live; `setActive` stops
  playback and keeps `playheads[docId]` = the live playhead; a viewed
  clip's sequence is TRANSIENT (`origin.preview`, never persisted —
  `persist()` skips it, `dropTransientDocs` replaces it, `listedCanvasSequences`
  / `stripSequences` exclude it; `cleanupStaleCardSequences` sweeps the old
  persisted ones on canvas open); the pool takes images (`isReadyImage`,
  `meta.kind: "image"` → image clips); a card dropped on the strip is
  hit-tested against the lanes' BOX, a card dropped on a sequence card
  joins it (`seq.addTo` by name). After 2026-09-20 (the vision pass): the
  Studio's timeline is THE main timeline (a CapCut clone to be); the canvas
  is the thinking / generating brain and a sequence card is a quick on-the-
  spot edit; a compound clip OPENS IN ISOLATION (`studio.openCompound` —
  double-click; `src/plugins/studio/subCompositions.ts`): a TRANSIENT
  `TimelineDoc` tagged `sub { docId, clipId }` (never persisted — `persist`
  skips it; `orderWithSubs` seats its tab after its timeline's) whose every
  change is written back into the clip by `armSubCompositionSync` (a
  background patch, no history; `refreshSubCompositions` with the module's
  `subSynced` map; orphans close themselves) and the FIRST edit inside CUTS
  `linkedSequenceId` (the user's rule: edited inside = no longer the canvas
  sequence); `refreshLinkedCompounds` skips a clip that is open
  (`openCompoundClipIds`); PERF RULES for a populated canvas: NO
  `backdrop-filter` on anything a card repeats (twenty of them re-blurred
  the canvas every pan frame), NO permanent `will-change` on
  `.react-flow__viewport` (its layer made Chrome composite every card
  overlapping it - an Overlap squashing chain whose Layerize cost every
  pan after a zoom; removing it measured faster on every bench scenario,
  GPU and no-GPU) - the viewport is ONE layer only WHILE it moves
  (`is-moving` on the React Flow root, `src/canvas/shell/movingHint.ts`:
  will-change plus the PLATE, a hairline box around the whole graph that
  keeps every card and arrow in that one layer, dropped `MOVING_HOLD_MS`
  150 ms after the move; only on a GPU - `src/canvas/compositing.ts` asks
  WebGPU's adapter, software compositing keeps re-rastering; the smoke's
  `moving:*` rows pin it; THE TILE BUDGET: a will-change layer keeps the
  raster scale it was made at, so a long zoom-out once held a world-sized
  layer at its old resolution, Chromium's tile manager ran out of GPU
  memory and the Inspector / tab strip / docks flashed black - while it is
  on, a per-frame watch REMAKES the layer (the class off for one frame)
  once the zoom is `driftFor(windowDevicePx())` times smaller than the
  layer's zoom (2 on a 4K screen, never under 1.25; zooming IN never
  remakes it), and the hint never runs on a window denser than
  `HINT_MAX_DEVICE_PX` (10 Mpx); `scripts/perf/zoom-glitch.mjs` counts the
  out-of-memory signals of a long zoom sweep - keep them at 0), below the LOD threshold React Flow gets NO
  arrows (`NO_EDGES`) and a tile's ports are plain anchors (`PortAnchors`,
  never a `<Handle>`), a card resolves its clip's blob URL only while HOVERED
  (`useMediaUrl(hovered ? handle : null)`), and the HUD's `busy` cell
  (heartbeat lateness, `PerfSampler.late`) tells JS-bound from GPU-bound —
  read it BEFORE guessing at a lag. After the 2026-09-20 debug pass: the
  HUD is a GAME OVERLAY (`.hud` fixed top-left over everything, 14 px mono,
  values green / amber / red by threshold — never a coloured background —
  a frame-time graph, and a "slowest 10s" row fed by `perf.span(label,
  ms)`: every command from the log bridge, `canvas.loadDoc`,
  `canvas.open (wall)`, `studio.refreshPool`, LOD flips, long tasks — name a
  new heavy phase with a span, never a console.time); its key is **F8**
  (Ctrl+Shift+D never reached the page — the WebView keeps the browser's
  own accelerator chords while `zoomHotkeysEnabled` is on, so never bind
  an app chord to a Chromium / Edge accelerator; the Studio's ripple delete
  is Shift+Delete now) and it toggles on EVERY tab before the text-field
  gate; a canvas open shows the VEIL (`useApp.canvasOpening`, `CanvasVeil`
  inside `.canvas-stage-main`, cleared two frames after `loadDoc`) — a
  loading screen, never a frozen picture; the Terminal body reads like a
  terminal (`--term-bg` black, mono 13 px, `time.ms │ LEVEL │ tag │ text`,
  the detail printed under the line — no expander; the stamp carries
  milliseconds); the interface scale is `kernel.uiScale` (Settings →
  Interface; `src/shell/uiScale.ts` applies it through `Webview.setZoom`
  in Tauri — capability `core:webview:allow-set-webview-zoom` — else CSS
  zoom; `armUiScale()` runs right after the settings load in initApp).
  After the canvas timeline (2026-09-17, replacing the 2026-09-16
  clip-timeline plugin): `PanelSlot` has `canvas-bottom` (a strip under the
  canvas, Canvas tab only; `.canvas-stage` is a column, the floating chrome
  lives in `.canvas-stage-main`); the strip is the STUDIO's
  `CanvasTimelinePanel` showing an ordinary TimelineDoc tagged
  `origin { canvasId, nodeId? }` (`src/plugins/studio/canvasSequences.ts`:
  a card's own sequence is a COPY taken on first open - trim / speed / grade carried,
  the sound inside the video clip; free ones from the +); Ctrl+R =
  `studio.toggleCanvasTimeline` (the dock hides under the body class
  `has-canvas-timeline`);
  `useTimeline.activeId` is "the document being edited now" - the strip sets
  it while it shows, StudioView takes `lastStudioSeq` back; a canvas
  sequence rides pool id lists as `seq:<id>` and lands as a COMPOUND clip
  (`compoundInputOf`, fresh nested ids; Media > Subprojects lists them); a
  card dropped on the strip is the canvas's `bcv:card-drop` CustomEvent
  (`onNodeDragStop` in `src/canvas/flowHandlers.ts`)
  (core never imports the plugin's drop sink) and the card stays put; the
  words are duck-typed (`data.words` + `sourceNodeId`) - never a
  python-models literal.
  After the Inspector reorder (2026-09-16): the asides are
  [Adjust][subpanel][preview] - the PREVIEW is the rightmost, fixed aside
  (`.insp-preview`); the core Edit tab is retired (trim -> the canvas
  timeline, `speed` section -> the adjust tab; the Edit tab renders only when
  a plugin registers `tab: "edit"` sections); `node.setTags` writes
  `data.tags[]` / `data.categories[]` and mirrors the Library twin
  (`mirrorTagsToLibrary`); Details sections render as blocks.
  After the Figma controls (2026-09-16): ONE wheel
  owner — `src/canvas/useGestures.ts` (capture-phase on `.react-flow`;
  React Flow's zoomOnScroll / panOnScroll stay OFF, zoomOnPinch = touch
  screens only) with the pure rules in `src/canvas/gestures.ts` (scroll
  pans, Ctrl + wheel / pinch zooms about the cursor; ONLY the explicit
  `kernel.canvasInput = mouse` makes a plain wheel zoom — the FP2-3 device
  guess is a label, never the wheel's meaning; the zoom eases by the CLOCK, `kernel.smoothZoom` / `kernel.zoomSpeed`);
  `zoomHotkeysEnabled` is ON in tauri.conf.json (WebView2 swallows touchpad
  pinches otherwise) and `installZoomGuard()` (the wheel) plus the key
  router's step C2 (Ctrl + = + - _ 0) prevent every browser zoom —
  never turn either off alone; Z = the zoom tool (`ZoomToolOverlay`,
  `view.zoomAt` / `view.zoomToRect`; its Alt cursor is the router's
  `useHeldModifier("alt")`), arrows = `canvas.nudgeSelection`.
  After the Studio dock (2026-09-13): the Studio tab is
  a DOCK — `src/plugins/studio/layout/` (model.ts = the pure layout tree +
  presets + ops, store.ts = the per-user tree in localStorage, DockLayout.tsx
  = the renderer with divider drags committing ONE `studio.setSplit` and
  title drags dispatching `studio.swapPanes`, commands.ts = getLayout /
  setLayout / setSplit / swapPanes); pane bodies come from StudioView (the
  dock knows nothing about the pool / preview / timeline); the default
  preset is CapCut's. Posters: `src/media/repairPoster.ts` sweeps the ready
  video cards on `canvas.opened` by KEYS only (armed by the app shell; one
  `listPosterKeys()` per session + `hasKeys`, each poster key checked once
  per session — never a `getPoster` in the sweep) and declares a missing one
  as a background `posterRepair` job; a failed card picture (CardPicture's
  repair need) asks for the same job, which keeps a stored poster that
  decodes and remakes only its derived pictures — the repair is keyed by
  the poster key and writes through `storePicture` (replace); a poster is
  never left empty. The OPEN PATH (C7): `openCanvasInner` flushes the patch
  queue, reads the document + index + metas in parallel inside the lane,
  migrates, `loadDoc` is the ONE canvasStore write (rev 0), resets the save
  scheduler, sets the view, remembers the active canvas fire-and-forget,
  builds the tabs from the metas already read, then emits `canvas.opened`
  — add no second store write or awaited read to it. The Studio re-reads
  its sequences only when the opened canvas's project changes and sweeps
  stale card sequences once per canvas per session, when idle
  (`src/plugins/studio/openFeed.ts`); it never refreshes the pool on
  `canvas.opened` (`studio.poolChanged` covers a switch).
- The hidden canvas tab (the canvas rebuild, step C8): `.view-host` wraps
  the tab bodies; the canvas view (its tab strip, ALWAYS mounted, +
  `.canvas-wrap`) hides under another tab with the class `is-hidden`
  (`position:absolute; inset:0; visibility:hidden; pointer-events:none;
  contain:strict`) — NEVER `display:none` (tests/canvasHidden.test.ts
  greps), so the pane keeps its size and a return re-measures nothing. A
  canvas component that goes away off the canvas keeps its BOX (the strip
  renders an empty placeholder of its height); "am I on the canvas" is
  `useApp.view`, never element visibility; the key router's `rootShown`
  counts the visibility property (a laid-out hidden surface root is never
  live); `has-canvas-timeline` follows the
  strip's `open` alone. The hidden rule's `content-visibility: hidden` is
  LOAD-BEARING, never optional: React Flow writes an inline `visibility:
  visible` on every measured card and gives cards / ports `pointer-events:
  all`, so without it the cards paint over, and take clicks from, every tab
  without positioned panes (Documents, Library, Settings...; the smoke's
  `tabs:no-paint-through` sweeps every tab). It also skips style / layout /
  paint in the hidden canvas while a background patch lands, and the C8
  bench re-measured 0 cards on the return with it. If `g_tab_return` ever
  re-measures, replace it with another guard that passes that smoke row —
  never just drop it.
- The node status standard, S1 (the canvas rebuild, step L4): runs BEGIN
  QUEUED — `createRun` and `ctx.runs.start` never start themselves; the owner
  calls `started()` when the work really begins (the SDK also starts on the
  first `progress()`, and `done()` from queued is running → done in 0 ms). A
  run on a card names `nodeIds` (a xN batch = N cards; a bare `nodeId` =
  `[nodeId]`) and the `canvasId` captured at start (`BAD_PARAMS` without it;
  the host fills it from the open canvas); a card has ONE active run — a
  second is `BUSY` (a soft code); generators are never in `nodeIds`. A card's
  live state is `runRegistry.activeForNode(id)` (a frozen view, the same
  object until that card's run changes) + `subscribeNode` — never node data;
  `ahead` is derived within a `lane`; `node.statusChanged` carries `runId` /
  `recorded` (the registry announces queued / running with `recorded:false`,
  a terminal move only for `settles:false` runs). The words live in
  `src/kernel/protocol/status.ts` (`NODE_STATUSES`, `LastRunSchema`,
  `RUN_OWNED_KEYS`, `RETIRED_NODE_KEYS`); `nodeRunView` (src/kernel/runs/
  nodeView.ts) is the one pure reader. No node data carries a status word
  (S8) — never ADD a node-data status write; `run.cancel {nodeId}` reaches a card's run through
  the registry alone (`cancelByNode` over `nodeIds` — no stamped-`runId`
  fallback).
  S4a (reading): every surface reads a card's status through ONE presentation
  (`src/canvas/status/presentation.ts` — `nodeStatusPresentation` /
  `runStatusPresentation`, tokens not CSS, exhaustive over NODE_STATUSES +
  unknown, static glyphs) and ONE per-node read (`useNodeStatus` =
  subscribeNode + activeForNode + nodeRunView; `BCV.useNodeStatus` for
  installed plugins) — never a `s.nodes` scan, never a raw status word on a
  row; a card reads its run, else `lastRun`, else the manifest's orphan
  rule, else idle — there is no read adapter (S8). The surfaces are the
  Navigator dot (tone, static; `nav-pulse` is gone — no infinite animation on
  Navigator rows), the Inspector header's inline `StatusPill` ("always"), the
  Processes table and the status bar's "N running" chip; which types show a
  status is `statusUiFor(type)` (the manifest's `ui.status`, a category
  fallback until the types declare it). The stale ticker
  (`src/canvas/status/staleTicker.ts`, armed in hostWiring) exists only while
  runs do — an idle app holds no timer.
  C6 (the one terminal writer; invariant S; SCHEMA_VERSION 12 stamp-only —
  `lastRun` / `needsProbe` / `unreadable` DECLARED, `RunOutcomeFields` in
  src/types.ts): how a card's run ENDED is `node.data.lastRun`, written ONLY
  by `settleNodeRun` / `settleNodeRuns` (`src/kernel/runs/nodeOutcome.ts`,
  kernel, store-free) on the canvas CAPTURED at run start — through the app
  sink `src/state/nodeOutcomeSink.ts` (`armNodeOutcomeSink()` in initApp):
  the open canvas in ONE store write via the patch queue, no snapshot; a
  closed canvas's stored document (load → migrate → patch → save) inside the
  canvas LANE; gone → "missing", never a throw; then `node.statusChanged
  {recorded:true}`. `patchNodeAnywhere` is the non-terminal sibling (no
  event); `placeOnCanvas` puts a run's result card on its start canvas; the
  app patch queue forwards a patch captured for a closed canvas to its
  stored document (never drops it). EVERY `storage.loadCanvas` /
  `saveCanvas` runs inside `onCanvasLane` (src/state/canvasLane.ts — one
  promise chain; a lane callback NEVER awaits another lane call, so never
  call `saveNow` / `switchToCanvas` / a settle inside one;
  tests/canvasLane.test.ts lists every call site). The autosave serializes
  INSIDE the lane (`takeUnsaved`); an open swaps documents in one
  synchronous step with taking the leaving canvas's unsaved content
  (`takeLeaving`) and writes it after; a deleted canvas is never written
  again. Undo / redo keep every restored card's CURRENT `lastRun` + the keys
  a settle in between `wrote` (`carrySettled`, src/state/outcomeCarry.ts;
  the store's outcome ledger for a card undone while its run was live — I5).
  `host.executeNode(node, { canvasId?, commandId?, rethrow? })` settles the
  card BEFORE the run leaves the registry and resolves to the executor's
  `NodeRunResult` (`{ note?, resultNodeId?, patch?, value? }`); `gen.run`
  passes the open canvas; an executor never writes status into node data.
  S4b (readiness is a fact, R5): "can this card's media be used?" is
  `isMediaReady(node)` (src/kernel/media/pool.ts — a handle + no
  `needsProbe` + not `unreadable`; `isMediaSettled(data)` = the facts
  without the handle, what `cardMediaOf.ready` reads so a mirrored sound
  card can still draw its source); `isReadyVideo / Audio / Image` =
  isMediaReady + their kind — never compare a status word (a word in a
  card's data neither vetoes nor grants; a card that names no bytes is NOT
  ready).
  `isDisplayable` = media type + (isMediaReady or a registered preview).
  graph.get / the snapshot never show the raw `data.status` / `error`: each
  node carries the DERIVED `status` (resolveNodeStatus, the pill's own read;
  on types that show a status or that ran), `lastRun` and, on media cards,
  `mediaReady` (`compactGraph(..., runs)` takes the run registry injected).
  tests/nodeStatus.characterization.test.ts is the grep gate, STRICT since
  S8: no legacy allowlist; the old vocabulary (GenStatus, GEN_STATUSES,
  runStatusFromCard, INTERRUPTED_*, a read adapter) exists nowhere in src
  but migrations.ts; its few entries are not node data (a run record, a
  settle outcome, a wire type), each with a reason.
  S5 (the ingest settles through the one writer): a dropped file's card is
  born with `kind` (from its name) + `needsProbe: true` — never a status
  word; `hydrateAsset` is GONE. `enqueueProbe(created, { canvasId? })` makes
  each card an `ingest.probe` run (`nodeIds`, the canvas captured NOW, lane
  `ingest`, verb Reading; `started()` when its IngestQueue slot opens) that
  ends in `settleNodeRuns`: done = the facts (width / height / duration /
  posterKey / avgColor, `needsProbe` deleted) + the box derived by
  `withGeometry`; failed = `unreadable: true` + lastRun failed — on the
  captured canvas, open or closed. A frame's probe settles are ONE writer
  call per canvas (`src/state/settleBatch.ts`; `takeUnsaved` and the open
  flush it first). The poster + the probe's thumbnail go through
  `storePicture`; a cache hit asks it for a missing thumbnail. After every
  open, `sweepUnprobed` re-reads a `needsProbe` card no run is reading: a
  disk file is re-probed (the probe cache answers, no decoder), a session
  file settles failed "This session's file is gone — drop it again."
  (`SESSION_FILE_GONE`) + `unreadable`. An old `status: "processing"`
  card loads as `needsProbe` (S8), so the sweep re-reads it too.
  S6 (generation settles through the one writer): a generator's result
  cards are born with NO status; the ONE batch run names them all
  (`target.nodeIds` into `generateImageBatch` / `generateVideoBatch`, the
  canvas captured at the click, lane `gen`, verb Generating, the
  generator in `target.generatorId` for its "2 running" chip — the engine's
  `onRun` hook is gone) and NOTHING writes the canvas store between
  `insertBatch` and the settle. The engine awaits the caller's `settle`
  BEFORE the run's terminal move; genFeature's settle stores each slot's
  bytes (an image and a clip's proven poster through `storePicture`, the
  clip's bytes once + a background `peaks` need from the bytes in hand,
  owner `gen:<nodeId>`) and writes every card in ONE `settleNodeRuns`
  (media + `runId` + lastRun; a slot's refusal = failed `JOB_FAILED` with
  the provider's words; a cancel = cancelled on every card) on the
  captured canvas, open or closed; the provider's ref uploads land through
  `patchNodeAnywhere`. `curateBatch` keeps a card whose run is live
  (`activeForNode`), never a word. The sink's `applyOpen` hands a settle to
  the patch queue as ONE arrival (`queueMany`), so it is one store commit
  even under the synchronous Node rule.
  S7 (python + the constant writers): NO bundled code writes a status word,
  progress or an outcome into node data. The Transcribe executor
  (python-models/executor.ts) writes only the word card (placeTranscript,
  one undo step, on the run's captured canvas); its progress is
  `run.progress` (at most 5/s), `run.started()` rides the worker's
  `started` line, and while it waits / runs it mirrors
  `worker.statusChanged` for `python-worker` onto `run.setUnresponsive`
  (disposed in `finally`); a missing worker is a thrown NOT_AVAILABLE the
  host settles failed; it returns `{ note, resultNodeId, value }`.
  `py.transcribe` goes through `runExecutor(node, { canvasId, commandId,
  rethrow: true })` → the host's executeNode and returns `value` — ONE path
  with the card's Run, so BUSY covers both. The constant `status: "ready"`
  is gone from py.audio (defaults + audioCardData), py.transcript,
  seq.sequence, the Library's canvasIn / ItemPreview, prompts' canvasOut,
  frameAssign, placeBeside and the Documents builder, and py.transcribe's
  `status: "idle"` default too — a card with a handle and no `needsProbe`
  IS ready. `applyNodePatches` announces no status (only the registry's
  live moves and the settle's `recorded:true` do).
  tests/nodeStatus.lifecycle.test.ts drives a fake worker through queued →
  started → progress → result with undo, a reload and a canvas switch and
  checks, for every node, `live === (activeForNode !== undefined)` and no
  RETIRED_NODE_KEYS in data.
  S8 (SCHEMA_VERSION 13, the ONE rewriting migration — owner-approved):
  `rewriteStatusWords` (src/storage/migrations.ts) moves every saved status
  word out of node data, TYPE-BLIND (by the word, never a type id) and
  gated on the ORIGINAL version (the inverted v6 gate — docs stamped 12
  still carried words): queued / generating / running → lastRun
  interrupted ("The app closed before this finished."); processing →
  `needsProbe`; failed / error → lastRun failed with the error text MOVED
  (the v2 "Interrupted —" sentinel → interrupted; `error` also
  `unreadable`); cancelled → lastRun cancelled; done → lastRun done with
  its note / resultNodeId; ready / idle → nothing; an unknown word →
  untouched (I20). A recognised word takes all five RETIRED_NODE_KEYS with
  it; `at` = lastRunAt ?? doc.updatedAt; a stored lastRun is never
  overwritten (only its empty slots take moved text when it ended the same
  way; a differing error stays), so it is idempotent. The old v2 rule
  (in-flight results → failed + sentinel) is folded into it. Deleted: the
  read adapter (readLegacyStatus / LegacyRead / the `legacy` opts), the
  branch in isMediaSettled, GenStatus / AssetStatus / GEN_STATUSES /
  GEN_STATUS_TO_RUN_STATUS / runStatusFromCard / INTERRUPTED_*, and the
  types' `status` fields. A manifest's `defaults` refuses RUN_OWNED_KEYS and
  RETIRED_NODE_KEYS (BAD_MANIFEST naming the key).
- Edge target handles (SCHEMA_VERSION 10): a stored edge's `targetHandle`
  names an in-port its target's MANIFEST declares. `migrateDoc` decides it on
  every load through `repairTargetHandle` (src/storage/migrations.ts): a
  declared or absent handle stays; an undeclared `in` becomes `ref` only on a
  type that declares `ref` and no `in` (the legacy generator); any other
  undeclared handle goes back to `in` where the type declares `in` (heals the
  pre-v10 damage on the Audio card / transcriber / sequence card); an
  unregistered target type is left alone. Never rewrite a handle on load by
  its name or a type id.
- Content-only rev (the canvas rebuild, step C3; SCHEMA_VERSION 11):
  canvasStore's ONE `setState` (the `withContentRev` middleware — the actions
  AND `canvasStore.setState` go through it) derives `rev` from `contentDiff`
  (src/state/contentRev.ts): one bump per write that changed content (add /
  remove / reorder, a drag END, data / type / size, rename, undo / redo),
  never for session state (a selection, a React Flow measurement, a drag
  frame, an edge remap, a viewport move) — so `canvas.changed` is a content
  signal and a selection never autosaves. No action writes `rev` by hand (a
  write carrying `rev` is a baseline: `loadDoc` / `reset`; tests/canvasRev
  greps for `rev: x.rev + 1`). React Flow's transient keys
  (`TRANSIENT_NODE_KEYS`: selected, dragging, resizing, measured, internals,
  positionAbsolute, handles; `selected` on an edge) are never document data:
  `serialize()` writes `persistedNode` / `persistedEdge` and `migrateDoc`
  strips them on every load. A drag's end calls `commitDrag()` (a pointer
  lost mid-drag still saves). An equal view (same x / y / zoom, a new
  object) is no store write (`sameViewport`); when a view-only move is
  saved is the save scheduler's rule (below).
- Background patches (the canvas rebuild, step C4): a BACKGROUND writer
  (a probe hydrating a card, the poster repair, a preview stamping
  `mediaDurationSec`) never writes the canvas store per card — it calls
  `queueNodePatch({ canvasId, nodeId, data?, size? })`
  (src/state/patchQueue.ts), with `canvasId` captured when its work
  STARTED. The queue merges a frame's patches (last write wins per key per
  node) into ONE `applyNodePatches` set (one `rev` bump; a value already
  there writes nothing; declared geometry re-derives; `node.statusChanged`
  once per real change, after the write); it flushes on the next animation
  frame, on `setTimeout(16)` while the page is hidden (and at once as it
  hides), synchronously where there is no rAF (Node / vitest). The store
  forces a flush before `snapshot()` (so before a drag start), `undo()` /
  `redo()`, `serialize()`, `loadDoc()`, `reset()` and its own
  `updateNodeData` / `mutate`; the save
  (`writeCanvas`) flushes before it compares `rev`. A patch whose canvas is not the open one
  is never applied to another canvas: the app queue FORWARDS it to that
  canvas's stored document (C6; a queue without the handler drops it with a
  Terminal debug line, tag `canvas`). User-intent
  writes (typing, a command handler) stay synchronous `updateNodeData`.
- The save scheduler (the canvas rebuild, step C5; I6): WHEN the open
  canvas is written is `src/state/saveScheduler.ts` (pure, deps injected;
  the controller wires it): content `QUIET_MS` (1.5 s) after the LAST
  change and never later than `MAX_WAIT_MS` (10 s) after the first unsaved
  one; a view-only move `VIEWPORT_MS` (8 s) after the LAST move (a content
  save carries the view; navigating in short gestures never saves); NEVER mid-gesture (`isBusy` =
  `useApp.interacting || isGestureActive() || useApp.canvasOpening`; a due
  save waits for the busy end + `BUSY_RETRY_MS` 250 ms — the 10 s bound
  never overrides a gesture); the write runs inside `requestIdleCallback`
  (which checks busy again); one save at a time (a change during a save
  re-arms after it); a failed save is logged and retried `QUIET_MS` later.
  Nothing changed = nothing scheduled (no timer, no idle callback, no busy
  listener). `saveNow()` is the scheduler's FLUSH (busy or not, after any
  save in flight): a canvas switch / create / duplicate / import / delete,
  leaving the project, a rename, the page hiding (`visibilitychange` →
  hidden), `pagehide`, and the Tauri close handshake (`armSaveFlushes()` in
  initApp; `onAppCloseRequested` in src/platform; Rust
  `src-tauri/src/closing.rs` holds the main window's close, emits
  `app://close-requested` and destroys the window on `app_close_ready` or
  after a 4 s grace). A new document (an id change or a lower `rev`) owes
  nothing (`reset()`). `canvas.saved` carries `dirtyNodes` / `removedNodes`
  (`contentDiff` against the content as last saved, CanvasSavedPayloadSchema)
  and the tab strip's `setCanvases` runs only when the saved name differs
  (workspace.list reads `lastSavedAt(id)` for `updatedAt`).
- Declared geometry (the canvas rebuild, step N2): `src/canvas/createNode.ts`
  is the ONE writer of `width` / `height` / `measured` / `handles` for a
  node whose type declares `ui.size` (`createNode` for a new card,
  `withGeometry` / `normalizeNodes` to re-derive; tests/nodeStandard.sizes
  greps that no other src file writes `measured` or `handles`). The store
  calls it on `loadDoc` (one write, rev 0), on an `updateNodeData` /
  background patch touching `sizeDeps`, after `mutate`, on duplicate, on
  undo / redo, and on `onNodeTypesChanged` (a background patch, no snapshot;
  a node whose type stops declaring its size drops its in-memory `handles` +
  `measured`, which React Flow would otherwise re-read on every change). In memory
  `measured` mirrors the declared box (React Flow needs no measure to draw
  an edge; its ResizeObserver still re-reads a card as it MOUNTS and keeps
  the DOM's handles, so every handle an edge uses is mounted); `handles` only when the type renders on the shell (`ui.size` +
  `ui.header`, `rendersOnShell`); `serialize()` saves neither
  (`stripDerived`). A type without `ui.size` (an installed apiVersion-1
  plugin) and an unknown type (I20) are never touched. Every bundled type
  declares its size; never add a size literal to a creator.
- The node shell (the canvas rebuild, step N3): `src/canvas/shell/` draws
  every card whose manifest declares `ui.size` AND `ui.header`
  (`nodeTypesTable` routes by `rendersOnShell`; every bundled type is on it,
  plus the I20 placeholder, which is `default` — `ui.size`, `ui.header` and
  `ui.status` are REQUIRED of a bundled manifest,
  tests/nodeStandard.manifest.test.ts). The generators (F3, `flow.imageGen` / `flow.videoGen` from
  the gen-kit factory) are ONE fixed 480x212 card with the settings BAR
  INSIDE it, drawn by the core `GeneratorStill` / `GeneratorLive` (the kind
  is the manifest's out port); no status pill — a generator is never a run's
  node — its header's "2 running" is the plugin fact `gen.runs` (genRuns.ts,
  `noteGeneratorRun` when the engine creates the run) read by the `gen.modelChip` chips
  function (a chips function gets the card's `facts.ext`); every menu opens
  in NodePopover; the other mode's ports are ghosts (a mode toggle moves no
  anchor); every generator creator goes through `createNode` (never a width
  literal, GEN_W / GEN_H or the retired widenGens — the declared box wins on
  load); a prompt focus request (`useApp.focusPromptId`) makes that card live
  as edited. The media card
  (F2a, `asset`) keeps ONE manifest for video / image / sound (size `switch`
  on `kind`: today's buckets 272x189 / 172x330, 170x236 until probed, sound
  300x150); every asset creator goes through `createNode("asset", …)` and
  the probe's settle derives its box through `withGeometry` (never re-add
  `cardSizeFor` or a per-creator literal); its media is CardMedia's (poster / thumb tier, the hover clip
  revealed on its first frame, the grade, the waveform, the repair) and its
  only badge is `stack` (like / pick / fullscreen are rows of a ready card's right-click
  menu; fullscreen is also the Inspector's button). The text label (F1) is the ONE measured type (`auto` {60,
  33..2000, minW 40, maxW 720}; its live body's root sizes to its content
  both ways) and its text commits `canvas.setNodeParams { text }` once per
  typing pause / blur through `useDraft` (src/ui/useDraft.ts) — one pause =
  one undo step; never a store write per keystroke. The python cards (F4)
  are on the shell too: py.audio 300x150 (CardWave via `ui.media.wave` +
  `sourceFallback`), py.transcribe 320x156 (pill "always", Run / Cancel from
  `status.live` — never the old `data.status` word), py.transcript a fixed
  320x200 text card (`CAPTIONS_BOX`, no media layer, no pill); every py
  creator goes through `createNode` (SIZES is gone). The sequence card (F5,
  `seq.sequence`) is a fixed 280x360 card (SEQ_SIZE is gone; old 264x420 /
  320x196 cards load as the declared box): `SequenceStill` / `SequenceLive`
  lay the fanned posters out with `deckLayout(n, stage, ar)` from the BOX
  (sequence-node/deck.ts — never a fixed poster width; the deck is never
  cut), each poster ONE `<img>` through `CardPictureImg` (owner
  `seq:<nodeId>:<clipId>`, `priorityFrom` the card), the lanes and the facts
  row ONE foot element; what it shows is the plugin fact `seq.summary`
  (sequence-node/facts.ts: ONE `useTimeline` subscription comparing `docs`
  by identity + one on the current card, for every card — never a store
  selector per card); "current" is the `seq.chips` header chip (no glow
  ring); a card takes its sequence's name as a background patch whenever that
  document changes (a rename, the reload every canvas open does); a deck
  (`ui.media.picture: "deck"`) gets no shell media layer. A placeholder's ports
  are the handles its stored edges name, never connectable. Its `ui.component` / `ui.still` are
  the LIVE / STILL bodies (`BodyProps` / `LiveBodyProps`, shell/types.ts). A
  still is PURE and lives in a still-only file (`*Still.tsx`; no store
  import, no hook but useMemo, no input or player —
  tests/nodeStandard.still.test.ts); a whole still card is at most 16
  elements (tests/nodeStandard.budget.test.ts). A card is live while dragged,
  with a popover, edited, selected (≤ LIVE_SELECT_MAX = 8) or hovered through
  the ONE hover intent (`cardHover`), and lingers 300 ms (shell/nodeLive.ts).
  Only shell/Ports.tsx renders `<Handle>` (inline from `portLayout`; a
  ghost or a system port mounts only while an edge uses it — a ghost as an
  invisible, never-connectable anchor, because React Flow re-measures a
  card each time it mounts and keeps only the handles in the DOM);
  badges, header chips,
  the status pill and the media layer are the shell's; floating card chrome
  goes through NodePopover (a portal into `.canvas-stage-main`, closed by a
  gesture or an outside press). tests/nodeStandard.grep.test.ts checks the
  card folders with NO exemption (every file of src/canvas/nodes,
  src/canvas/shell, src/plugins/<id>/nodes, plus every file exporting a
  registered body and what it imports). `lod-low` (and `connecting`) on the
  React Flow root is written by shell/lod.ts from the SETTLED zoom through
  `isLowZoom` — a mounted card never re-renders for a flip; under it the
  cards are colour tiles and the dot grid hides, and a card that MOUNTS
  while low (`canvasLod()`) is a bare tile (box, colour, ports) until the
  level goes full, then the whole card once. THE RENDERER (the canvas rebuild, step R): React Flow
  mounts only the cards and arrows in view (`onlyRenderVisibleElements` in
  RF_STATIC — never an attribute on the element), each card the shell's
  still unless live; nothing may assume a card is in the DOM — read the
  graph index, hit-test through the store (`src/canvas/cardAt.ts`, the drop
  on a sequence card), and the React Flow root's `data-node-count` says how
  many cards the canvas holds (the perf bench's "mounted"). There is no
  legacy component route and no LodContext: a registered type that does not
  render on the shell (an installed apiVersion-1 node plugin) takes
  `legacyFramed` (shell/LegacyFrame.tsx: the stored box, the ring, the
  manifest's ports); React Flow renders a card without declared handles
  (a legacy frame, an I20 placeholder) once to measure it, then culls it.
- One key owner per event (the canvas rebuild, step L6): every key event
  has ONE owner, and the owner depends on where the user is, never on who
  registered first. A key declared `route: "pointer"` (only plain Space: the
  canvas's pan hold and the timeline's play / pause) belongs to the surface UNDER THE POINTER; every other key
  belongs to the ACTIVE surface - the `[data-surface]` root of the last
  pointerdown / focusin (chrome with no surface leaves it unchanged; a tab
  change resets it to the tab's default surface; a root that is gone or
  hidden falls back to that default). Surfaces live in the kernel registry
  `src/kernel/registry/surfaces.ts` (pure: registerSurface / addBindings /
  chainOf / historyOf / defaultSurfaceFor / pushModal); a key walks the owner,
  its DECLARED `extends`, the tab root, then `app` - never a sibling - and the
  first binding whose run returns non-null runs; only then is the key
  consumed. `src/shortcuts/router.ts` is the ONLY file that adds keydown /
  keyup listeners (installed at module load of BrollCanvasApp, before React
  mounts, so its capture listener runs first; tests/keyRouter.gate.test.ts
  greps it with NO allowlist - a component that needs a held modifier reads
  `useHeldModifier`, never a key listener of its own); the decision is the pure
  `src/shortcuts/route.ts` (capture C0-C7 - the top MODAL comes before the
  project gate, so an open modal owns its keys even there; a pointer-routed
  key walks the pointer surface's OWN table only, so Space over the Inspector
  or the Navigator is not the canvas's pan - bubble B1-B4;
  tests/keyRouter.test.ts); the core surfaces (chrome, app, tab:canvas,
  canvas = `.canvas-stage-main`, inspector = `.insp-group`, navigator =
  `.nav-panel`, tab:docs) are
  `src/shortcuts/coreSurfaces.ts`, bound FROM the SHORTCUTS rows in keymap.ts
  (the cheatsheet's source; a row names its surface and binding id) plus
  KEY_ACTIONS (`{ action }`). Every binding declares `repeat` ("ignore" for
  toggles, holds, deletes and opens) and exactly one of run / hold; a hold is
  released on keyup, window blur, the page hidden or its surface
  unregistering; a `{ local }` result is view state only. A widget that
  handles a key calls preventDefault / stopPropagation and the router leaves
  it alone (a slider keeps its arrows; Ctrl+Z after a drag still undoes).
  Undo follows the active surface: `history.undo` / `history.redo` take
  `{ surface? }`, `focusedHistory` resolves `historyOf(surface)` first (a
  named provider that is absent answers null, never another surface's) and
  falls back to the view's provider; the Studio's `studio.strip` /
  `studio.timeline` name "studio". Never add a key listener: bind the key on
  a surface; the Settings recorder is `data-keys="all"`. `useShortcuts` is
  gone. PLUGINS reach the router through `ctx.surfaces` (register /
  addBindings / pushModal / activate - surface, modal and binding ids start
  with the plugin's namespace, a bare modal id is namespaced for it, all of
  it leaves with the plugin; the host registers `tab:<id>` for every plugin
  tab): the Studio's `studio.timeline` / `studio.strip` carry ONE table built
  from TIMELINE_KEYS (each row declares `repeat`; Space is pointer-routed;
  Esc / Backspace / Delete answer null with nothing selected - a null run is
  never consumed) and it adds Ctrl+R to `tab:canvas` (the Studio tab has no
  Ctrl+R); the Library's `library.preview` (the pane claims the keys on open;
  its bindings act on `previewHandle.ts`) and the type-anywhere row on its
  tab root. EVERY MODAL pushes a key table instead of listening - `useModal`
  (src/shortcuts/useSurface.ts; its bindings are read live from the latest
  render; push order = the stack, so a dialog over the fullscreen viewer owns
  Escape) for the palette, the cheatsheet, each dialog (`dialog:<id>`), both
  fullscreen forms (`fullscreen`), consent (`settings.consent`), the append
  box (`canvas.promptAppend`) and the eyedropper (`inspector.eyedropper`,
  block:false); the prompt picker through `ctx.surfaces.pushModal`
  (`prompts.picker`). stopImmediatePropagation lives in router.ts only. The
  Terminal drawer is the `terminal.drawer` surface (no keys, extends the tab
  root: Delete after a click in the log never deletes cards). The cursor
  tools are canvas chrome in the zoom pill (`ZoomControls` in
  `.canvas-stage-main`, not a <ReactFlow> child) and nothing hides them - no
  `has-canvas-timeline` rule may reach `.zoom-ctl` / `.cursor-tools` (K9).
  The `?` cheatsheet and Settings -> Shortcuts are grouped BY SURFACE from the
  registered tables (`src/shortcuts/shortcutGroups.ts`: cheatsheetGroups /
  settingsGroups), with a warning for two keys on one combo inside ONE
  surface (the same key on two surfaces is legal).
- After 2026-10-10 (the card restyle, the text label, the Captions card,
  Parakeet): GENERATORS ARE LIVE ONLY ON SELECT / EDIT (`liveOn: ["select",
  "edit"]`, gen-kit nodeTypes.ts — a hovered generator stays a still, so no
  cursor or control appears under a passing pointer); a card's setting with
  a few values is a button opening `ChoiceMenu` (`src/canvas/shell/
  ChoiceMenu.tsx`) in the shell's popover — NEVER a native `<select>` inside
  a card (the browser's popup draws outside the theme and clips); `py.addNode`
  without `pos` lands at the screen centre; the video generator's Frames /
  Ingredients toggle changes `data.mode` only (opens no panel);
  `media.screenshot` places the frame beside the clip UNSELECTED
  (`placeAssetBeside(…, { select: false })` — the Inspector stays on the clip).
  THE TEXT LABEL: `text` is a FREE label as Excalidraw's — Virgil handwriting
  (`public/fonts/Virgil-Regular.woff2`, `.txt-text`), `ui.frame: "none"`
  (`.ns.is-frameless`, only the selection ring), `header: { variant: "none" }`,
  `ports: []` (nothing attaches to it, no badge, no `facts.notes`); the `auto`
  size rule takes `minW` / `maxW` (together) and the box follows the text
  BOTH ways (`sizeOfPolicy`, `withGeometry(node, { h, w? })`, `isAutoWidth`,
  `commitAutoSize` in shell/autoHeight.ts — a height-only commit keeps the
  width); placing = the T tool (`tool.set { tool: "text" }`, the fourth
  cursor tool, `TextToolOverlay.tsx`: one click, then back to Select), a
  double-click on the empty pane (`onPaneDoubleClick`), the dock's Text
  button, the pane menu's "Add text" — ALL through `canvas.addTextNote`
  (title "Add text"), which also sets `useApp.focusPromptId` so typing starts
  at once; `TextLive` edits on double-click (`field-sizing: content`, Escape
  ends it), an EMPTY label deletes itself (`canvas.deleteNodes`); `Tool` =
  select | hand | zoom | text; SCHEMA_VERSION 14 (`migrateDoc` drops every
  edge with `data.kind === "note"` / `sourceHandle === "note-out"` /
  `targetHandle === "note"`, gated on the original version; the texts stay);
  NO bundled manifest declares `NOTE_IN` (it stays an exported protocol
  constant for installed plugins; `connectionVerdict`'s annotation rule stays
  for them). THE CAPTIONS CARD: `py.transcript` is a TEXT card (name
  "Captions", `CAPTIONS_BOX` 320x200, out port `transcript`, no media layer,
  no pill, `CaptionsStill` / `CaptionsLive`, `captionsView(data)` the pure
  reading) — NEVER the video again (no mirrored media fields, no word strip,
  no hover clip); its data is words / segments / language / model / device /
  durationSec / vocalsSeparated / sourceNodeId / transcriberId / srtPath? /
  wordsSrtPath? / transcribedAt; THE CUES COME FROM THE WORDS: the executor
  stores `segments = cuesFromWords(words)` (`withCues`; transcript.ts — a new
  cue after a sentence end, a pause over 0.8 s, 42 characters or 5 s; the
  worker's pieces are never the cues — Parakeet's are 25 s VAD cuts) and
  WRITES TWO files beside a disk video (`srtPathFor(video, kind)`: clip.mp4 →
  clip.srt + clip.words.srt — `toSrt(t, { words: true })` is one cue per
  word, the exact moment each was spoken) else under
  `$APPDATA/python-models/` (`writeSrtFiles`; a failure is logged, never
  fatal); `py.transcriptSrt` / `py.exportSrt` take `words?: boolean`;
  `CaptionsLive` lists the whole transcription (scrollable, ≤ 3000 lines)
  with a Cues | Words switch (`listing`, body state — `wordTime` to the
  hundredth) and Copy / Save as `ChoiceMenu`s offering either file; the
  Studio's caption lane still duck-types `words` + `sourceNodeId`. THE
  TRANSCRIBE CARD reads like a generator (320x156): `TranscribeStatus` is ONE
  element (the headline as text, the detail in `data-sub` drawn by CSS, the
  determinate track as `--pct` on `[data-pct]` — moves only when the
  registry reports), the settings bar `.gen-bar.py-tx-bar` with three
  pills (`MODEL_SHORT` / `LANGUAGE_LABEL` / `VOCAL_SHORT` on the pill, the
  long labels in the `ChoiceMenu`), and the actions row (source chip /
  Cancel / Run) on the LIVE card only — a resting card has no Run, as a
  resting generator has none; the still is six elements (the chrome takes
  ten of the sixteen). A running card's pill wears the DETERMINATE RING
  (`.status-ring`, a conic gradient on `--pct`) in the glyph's place when the
  percent is known (the 2 px bar is gone). PARAKEET: the default
  speech model is NVIDIA Parakeet-TDT 0.6B v3 (`parakeet` in
  `WHISPER_MODELS`; the worker's `PARAKEET` / `PARAKEET_ONNX` /
  `PARAKEET_LANGS`, onnx-asr on ONNX Runtime, CUDA when the GPU build + the
  nvidia-* pip libraries are there else the CPU, Silero VAD cuts long audio);
  `auto` = Parakeet unless the asked language is outside `PARAKEET_LANGS`,
  then Whisper large-v3 (CUDA) / large-v3-turbo (CPU) — `_pick_model`; Demucs
  applies to both; `scripts/setup-python.mjs` installs exactly ONE ONNX
  Runtime (`onnxruntime-gpu` + the CUDA 13 nvidia-* libraries with `--cuda`,
  else `onnxruntime` — the two cannot coexist) and the CUDA 13 torch
  (`--cuda` = cu130: ONE cuDNN per process — `cudnn64_9.dll` ships in torch
  and in the nvidia pip package, Windows loads the name once; a cu126 torch
  beside ORT cu13 popped "Entry Point Not Found" boxes that BLOCKED the
  worker, 2026-10-11); the worker sets `SetErrorMode` at start
  (`_no_error_dialogs`: never a message box) and `_arm_cuda_dlls` preloads
  ORT's libraries with `cudnn=False` when torch/lib has cuDNN; the card is named
  "Transcribe". THE CARD LOOK (the restyle): a generator has NO title and
  NO model chip in its header (`header: { variant: "bar", icon, title:
  "none", iconSize: "large", chipsFn }` — the 22 px filled kind icon left,
  "2 running" flush right (`gen.modelChip` returns ONLY the running count
  on a generator; the model's name is the settings bar's pill — the owner
  asked for the corner copy of it to go; `Chip.tile` stays in the contract,
  unused by core), `.ns-head.no-title { justify-content: flex-end }` with
  the icon kept left by `margin-right: auto`); its reference
  ports wear `PortUi.icon` (Images / SkipBack / SkipForward, drawn OUTSIDE
  the card as `.port-ico`) — never a caption; the prompt starts at the
  card's left padding and the settings are the SETTINGS BAR `.gen-bar` on
  the box's bottom edge (`--card-bar`), ON SHOW ON EVERY CARD: batch, model,
  duration, aspect, mode and, at its right, `.gen-bar-acts` = the prompt
  library / Copy / Delete (they left the actions row, which keeps the refs
  chip and Run); the still draws the SAME bar — `.gen-pill` spans in the
  live buttons' metrics (inline-block, `.has-chev::after` the chevron, no
  icon element) and the three icons as the bar's OWN background sprite
  (`.gen-bar-still` / `.has-library`; a video generator's still spends the
  whole 16-element budget) — and its refs chip `.gen-still-refs` carries a
  LOAD-BEARING `overflow: hidden` (an unclipped opaque chunk inside a card
  refuses to merge into the moving viewport layer and becomes an "Overlap"
  layer that drags the pills and the text labels out with it — bisected
  with the LayerTree protocol; the smoke's `moving:one-layer` row pins it:
  any opaque background a card paints outside a clipped box needs its own
  clip); the seed's generators are `GEN_W` 480 wide;
  media + result cards have `header: { variant: "none" }`, NO tags, badges
  `["stack"]` only (like / pick / fullscreen are the first rows of a ready card's right-click menu, fullscreen also
  the Inspector), and `media.kindMark: true` → the shell's `.ns-kind` in the
  picture's corner (a CSS mask glyph, never an SVG per card; the pill moves
  right of it); `cardKind(manifest, data)` writes `data-kind` on every
  `.ns-card` (`gen-<out type>` for a generator, else `data.kind`, else the
  out port's type) and under `lod-low` `.ns-card[data-kind]::after` draws
  the kind's glyph over the tile (one pseudo-element paint per card);
  tokens `--card-bg` / `--card-head` / `--card-bar` (cards a step lighter
  than the panels) and `--port-active #4f8cff` — BLUE, the Graphite rule's
  one exception by the owner's choice: `--port-image / video / media / asset`
  point at it, arrows keep `--media`; 87 tokens; the model chip KEEPS the
  base chip's inline pill box (a full-height flex box kept the chip and the
  header after it out of the viewport's one moving layer — the smoke's
  `moving:one-layer` row); the select pop is `@keyframes ns-pop`, ONCE on
  selection, `animation-fill-mode: backwards` (never forwards — a finished
  transform animation keeps its element on its own compositor layer), off
  under `prefers-reduced-motion`; no infinite animation anywhere.
- After the harness increment (2026-12-17): the production layer is four
  plugins (`production`, `knowledge`, `verify`, `replay`; chapter 19) that
  talk ONLY through commands and hub events, one plan repository per plugin
  (never a second repo over `broll-production`; every write goes through the
  one repo the plugin hands its `register<Concern>Commands`); a canvas DRAWN
  FROM A PLAN (`derivedFrom`, SCHEMA_VERSION 15) refuses every `structural`
  command (`DERIVED_CANVAS`) and only `upsertDerivedCanvas` writes it, never
  redrawn while one of its cards has a live run; a `risk: "spend"` command
  runs only inside an amount a person approved (`spend.approve`, the spend
  book `src/kernel/spend/`, `NEEDS_APPROVAL` for agents, the "Approve
  spending" popup for a person's click; approvals last the session; "used" =
  held when the command returned, not billed); the quote prices what is SENT
  (`quoteFor(…, { kind })`: a model of the other kind is not known, never 0;
  the active provider's runtime `pricedModel` names what its wire really
  sends — in test mode the cheap tier — and only the quote reads it; a
  generator's model field refuses the other kind's id), a job keeps the
  transport decided when it was created (a placeholder job stays
  placeholder), and `plan.generate` sends exactly the batch its price pinned
  (live slots re-checked + marked in one synchronous block → a second call is
  BUSY; the request key names its run; a whole-request failure leaves failed
  takes); a command labelled `risk: "read"` leaves NO audit line (no
  action-log entry, so no durable history and no Terminal "cmd" line; a
  failed read still emits `command.failed`) — a read must change nothing
  (the bus refuses to register a read that declares an undo or is
  `structural`, BAD_COMMAND); only a PERSON (source `ui` or
  `keyboard`) approves a take, passes a gate, confirms the script, switches
  trust, or accepts / drops / edits knowledge - an agent's pick is never an
  approval and an agent cannot displace (`plan.pick` / `redo` / `clearMark`)
  a person's approval (`guardPersonApproval`), nor remove or rewrite (kind,
  prompts, models, words) a slot a person approved work on (`FORBIDDEN`), and
  an agent's stored plan edit after the plan gate passed puts that gate back
  to waiting; only a person undoes a plan edit (the `plan` history provider
  gets the dispatch's `{ source }` and refuses all but ui / keyboard with
  FORBIDDEN); a plan is reached only from its own project (`planOf.ts`:
  another project's plan or take is `NOT_FOUND`), but a `plan.generate` run
  checks its OWN plan's takes when it ends (`sendTakesToChecks`) whatever
  project is open; a verdict keeps the file it checked (`subjectPath`) and
  what it judged against (`subjectExpect`), and stands for the take only on
  the take's own file judged against what `subjectsFor` expects of it today
  (`verdictOfTake`); a check that did not run is
  NOT_CHECKED, never PASS (a named check with no verdict reads "-"), and an
  incomplete calibration never replaces the measured accuracy; a plan PINS
  its playbook (the whole playbook frozen in the plan); an imported kit is a
  read-only plan; the owner's `D:\Studio\Projects` data is READ-ONLY (never
  written, moved or deleted); the replay provider is `neverActive`, never
  becomes the active provider and never calls `configureProviderRuntime`;
  plan generation goes through the provider's transport (`transportFor`),
  never `runProviderBatch` on a paid provider; a file take's picture is the
  `filePicture` job writing through `storePicture` (`filepic:<hash>`), never
  into a kit folder; the agent door has 16 tools (`briefing` and `notices` are reads) and
  every list answer is a page (total, returned, next); the tabs are titled
  Brief (id `docs`) and Activity (id `processes`) and Prompts was retired
  once (`RETIRED_CORE_PLUGINS`; Settings switches it back on, data untouched).
- After harness increment 2, part 1 (2026-12-18; tasks 1-8 and 15 only — the
  rest of the increment is not on this branch): THE AGENT DOOR v2 — the
  gateway names a session per MCP connection (`Mcp-Session-Id`; Rust keeps no
  table, the bearer and origin checks are unchanged) and a session takes ONE
  role through `briefing { role }` — planner / maker / checker
  (`src/kernel/protocol/agentRoles.ts`: `ROLE_LIMITS`, `roleAllows`; a
  planner never runs plan.generate / repair / redoSame, a maker never
  knowledge.propose / proposeFrom / plan.patch / propose, a checker reads
  and `check.answerLook` only; a second role is FORBIDDEN; a call with no
  session is unrestricted and is NOT a person); the role is checked BEFORE
  the agent-visible check, `cctx.agent` reaches the handler and a child
  dispatched through `cctx.dispatch` INHERITS it, and recipe steps obey the
  CALLER's role; one error shape (`toAgentError` / `ERROR_GUIDE`:
  code, message, meaning, next, charged — `charged: "unknown"` on a paid
  command that failed after it started); the 16th tool `notices`
  (`createNoticeBoard`, a per-session cursor, every answer carries the unread
  count); `dispatch` of anything that is not a `read` or `availableWhen:
  "always"` MUST name `project` (`BAD_PARAMS` / `WRONG_PROJECT`, nothing
  runs); EVERY command declares `risk: read | change | spend | outward`
  (tests/commandRisk.test.ts — a new command without one fails the gate).
  THE MONEY LEDGER: `src/kernel/spend/ledger.ts`, `broll-kernel` v6 store
  `ledger` (append-only — a line is never changed or removed; hold / settle /
  release / approve / revoke are lines); a request with a `requestKey` AWAITS
  its `intent` line before `provider.submit` (a failed write = nothing sent,
  `NOT_AVAILABLE`), then `sent`, then an `outcome` ONLY for a SURE ending
  (`endingOf` in gen-kit/provider.ts: cancel, `JOB_FAILED`, and before a job
  id existed `NOT_CONFIGURED` / `SPEC_MISSING` / an HTTP 4xx — a time-out, a
  5xx, an unreadable answer and anything after a job id leave it UNFINISHED);
  `spend.unfinished` / `spend.ledger` / `spend.reconcile` are reads,
  `spend.resolve` is a person's (it asks the provider's `lookup`, else
  re-sends the SAME key only to a provider with `dedupesRequestKey`, else
  records `unknown`; Flow says false — FlowPilot forgets keys on restart);
  `reconcile` compares only a provider with `balance` AND listed in the
  setting `kernel.soleAccounts` (one comma-list); a price has a unit
  (credits | usd) and a quote draws only on approvals of ITS unit.
  fal (`src/plugins/fal-provider/`, id `fal`): `neverActive`, armed ONLY while
  its `enabled` setting is on, `http.ts` the one HTTP file, the key only
  through `secrets` (never in an error), only DOCUMENTED endpoint ids,
  Wan asks for a silent clip; `tests/providerIsolation.test.ts` keeps every
  fal word inside the folder. WORKER KINDS v2 (all LIGHT lane):
  `loudness`, `shots`, `voiceActivity`, `cropFrame`, with alignment by text in
  `src/worker/alignWords.ts`; Silero loads on the CPU ONLY (a fresh worker
  never armed the CUDA libraries and latched to the energy rule). KNOWLEDGE:
  `broll-knowledge` v2 store `brands`; a product fact drives a check only
  when `factUsable` (confirmed + evidence + a `from`); a person alone
  confirms facts, sets brands and settles conflicts; two rules that disagree
  are held back as `conflict` (a lone PROPOSAL never holds an active rule);
  `knowledge.proposeFrom` makes ONE lesson per source; `noteFired` counts
  once per outcome:ref and is plugin / system only; `exportPack` /
  `exportSkill` write a file and ONLY a person may replace an existing one
  (`checkReplace`). THE LIBRARY DESCRIBES CLIPS: `desc` / `uses` on the item
  (optional fields, no DB bump); `library.describeQueue` starts no clip after
  `DESCRIBE_BUDGET_MS` 15 s (limit default 5, max 20, a session cache by
  hash) because the gateway cuts a tool at 25 s; a person's description is
  never overwritten by an agent or a plan; `countUse` is idempotent per
  plan + slot. PLAYBOOKS: five bundled (broll-voiceover, avatar-broll,
  animation, drama, revision); a shipped playbook file NEVER changes — even
  metadata is the next version (`avatar-broll` v2 carries `projectCategories`,
  v1 stays byte-identical); the project categories come from the playbooks
  through `src/projects/categorySource.ts`. PRODUCTION `broll-production` v2
  (stores notes, briefs, refAds): a person's note is a record the agent must
  answer (`plan.addNote` / `answerNote`; an agent writes only `from: "agent"`);
  `plan.claim` is for an agent WITH a session (a person is never refused);
  `plan.repair` is ONE paid path with `plan.generate` (`risk: "spend"`) and an
  agent stops after the part's `repairs` (default 2) by EVERY door — then
  `needsPerson`, cleared only by a person's mark; a part whose last paid
  request is in doubt (unfinished in the ledger) refuses an agent's re-send
  (`inDoubtError`, NOT_READY) until a person resolves it; the price step
  writes nothing (the repair-limit refusal is pure, the flag is stored
  after); a job on another brand's account is refused in
  the PRICE step; a cleared reference fault KEEPS its record (`clearedAt` /
  `clearedBy`); `armPlanResume` turns a recovered request into takes.
  PERF: the declared counter `gradeDraws` counts a draw of a NEW video frame;
  `scripts/perf/grade-fps.mjs --assert` judges page rate AND graded-per-
  presented AND presented-per-expected (never the page's rAF rate alone).
- Plugins sign the citizenship contract: pluginId-stamped logs, kernel-guaranteed
  run status, docs/index.md in Agent-Skills format. Use the bcv-plugin-author
  skill's scaffold for every new plugin.
- Undo: one user action = one snapshot; background patches never snapshot.
- Persistence: saved-shape changes bump SCHEMA_VERSION with migration + test in the
  same commit. Never delete user data.
- Ask first: WIRE_MODEL / flowConfig.testMode / FlowPilot wire changes; data
  deletion; security posture (ACL, gateway auth, secrets); new dependencies;
  changing an invariant; skipping a gate. Decide everything else yourself and
  record it as a row in the OWNING CHAPTER's Decisions table in
  docs/architecture/ (present tense: decision · why · rejected; the template
  is docs/architecture/00-start-here.md) — never a dated entry.
- Keep current, unprompted, with every change: docs/architecture, docs/handbook,
  the Docs Hub content, .claude/skills (scripts/sync-skills.mjs runs in the
  pre-commit hook and `npm run check` fails on drift), this file.
- Small commits: `<area>: <what> (<why>)` — e.g. `library: faster scans (worker
  pool)`. The `phase-N:` prefix ended with the conversion.
