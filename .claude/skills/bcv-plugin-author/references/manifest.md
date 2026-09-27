# Manifest shapes — the CODE wins: `src/kernel/protocol/manifests.ts` (Phase 1, extended in Phase 6)

What the schemas say today (every field `.describe()`d; strict objects):

- `DataTypeManifest {id, name, color?, accepts?, description?}` — `accepts` makes a union (`media` = `["image", "video"]`).
- `PortSpec {id, dataType, direction, capacity: 1|"many", label, system?, predicate?, resolveType?: {fromData}}` — port ids are camelCase or kebab (`note-out`); `predicate` names a function registered with `registerConnectionPredicate`; `resolveType` reads the concrete type from node data.
- `NodeTypeManifest {id, name, category, ports, defaultInPort?, defaults, dataSchema?, agent:{description, paramsHint?}, ui: NodeUi}` — `ui.minimapColor` is a colour or `{fromData: "avgColor", fallback}`; the whole `ui` contract is the next line.
- `ui` is the node UI contract, `NodeUiSchema` in `src/kernel/protocol/nodeUi.ts`: `{component, still?, size?, header?, status?, media?, ports?, badges?, tags?, liveOn?, minimapColor?, dock?}`. Every field but `component` is optional in the SCHEMA only so that an installed apiVersion-1 manifest keeps loading — it renders its component inside the legacy frame (`src/canvas/shell/LegacyFrame.tsx`: its stored box, the ring, its manifest's ports); a NEW node type declares `size`, `header` and `status` (every bundled type must: tests/nodeStandard.manifest.test.ts) and renders on the shell. `size` is `fixed {w,h}` | `media {area, maxLong, minShort, ratio, pending?, chrome?}` | `buckets {ratio, buckets[{minRatio,w,h}], pending?, chrome?}` | `auto {w, minH, maxH}` | `switch {field, cases, default}` — the maths is `src/kernel/registry/nodeGeometry.ts` (`sizeFor`, `bodyRect`, `portLayout`, `sizeDeps`; pure). `header {variant: bar|overlay|none, icon? (a Phosphor NAME), title?, chips?, chipsFn?, tone?}`; `status {pill: problems|always|none, orphan?, verb?, plate?}`; `media {picture: poster|self|deck|none, hover: video|none, wave?, fit?, grade?}`; `ports` = presentation of DECLARED ports only (`caption`, `click {command, nodeParam, params?}`, `activeWhen` = a ghost rule, `showFilled`); `badges` from note|stack|like|pick|fullscreen. `registerNodeType` refuses a `ui.ports` key that names no port and a `chipsFn` not yet registered (`registerChipsFn(id, fn)` first). The note anchor is ONE export: `NOTE_IN` from `nodeUi.ts` — never copy it. A node of a type that declares `ui.size` gets its box ONLY from `src/canvas/createNode.ts` (`createNode(type, pos, data?)` for a new card; the store re-derives on load, on a size-field patch and after `mutate`) — never write `width` / `height` / `measured` / `handles` yourself. A type that declares `ui.size` AND `ui.header` renders through the ONE node shell (`src/canvas/shell/NodeShell.tsx`): `ui.component` is then its LIVE body (`LiveBodyProps`: id, type, data, manifest, box, body rect, graph facts, status, selected, plus `popover`, `setEditing`, `enteredBy`) and `ui.still` its STILL body (`BodyProps`; PURE — no store import, no hook but useMemo, no input or player, in a still-only `*Still.tsx` file, the whole still card at most 16 elements). The shell draws the box, ring, header, ports (the only `<Handle>`s), badges, status pill and media; a body never does. Floating chrome goes through `popover.open(anchor, render)`. The canvas mounts only the cards in view (culling): never assume a card is in the DOM — read the graph (`canvasIndex.current()`, the node's facts), and hit-test through the store (`src/canvas/cardAt.ts`).
- `PluginManifest {id (kebab), namespace (camelCase), name, version (semver), apiVersion: 1, contributes:{commands?, tabs?, nodeTypes?, dataTypes?, themes?, settings?, docs?, settingsSections?}}` — there is NO `trust` field; the host decides provenance (`PluginRecord.trust`).
- `parsePluginManifest(json)` → `{ok, value}` or `{ok: false, error: BAD_MANIFEST}` whose detail names every bad field; commands outside `<namespace>.` are rejected.

The original spec text (P1.6, v2.1) for reference — superseded where it differs:


**P1.6 — `manifests.ts`.** `DataTypeManifest`, `PortSpec {id, dataType,
direction, capacity: 1|"many", label, system?}`, `NodeTypeManifest {id, name,
category, ports, defaults, agent:{description, paramsHint?}, ui:{component,
minimapColor?}}`, `SettingSpec {key, type:"string"|"number"|"boolean"|"enum"|"secret",
label, description, required?, default?, options?}`, `DocsManifest {entry:
"docs/index.md", title}`, `PluginManifest {id, name, version, apiVersion:1,
trust:"core"|"trusted", contributes:{commands?, tabs?, nodeTypes?, dataTypes?,
themes?, settings?: SettingSpec[], docs?: DocsManifest, settingsSections?}}`.
Zod-validate everything; validation errors must name the field and the fix.


## The PluginContext (Phase 7) — what `activate(ctx)` receives

`log` (a channel stamped with your id) · `commands.register/dispatch/has` (auto-namespaced; source "plugin") · `events.on/emit` (emit only `<namespace>.*`) · `runs.start(kind, label, { nodeId?, lane?, verb?, settles? }?) → { runId, signal, started, progress, done, fail, onCancel }` (begins queued) · `tabs.add` · `ui.toast/overlay` · `panels.add({ slot: "canvas-right" })` · `nodeTypes.register(manifest, components, executor?, runOpts? { lane?, verb? })` · `dataTypes.register` · `themes.register({ id, name, tokens })` · `settings.get/set/require/onChange` (`require` → CONFIG_MISSING) · `settingsSections.add` · `media` · `storageBlobs("<id>:…")` · `kernel.getRuns/getSnapshot` · `plugins.list`. Full table: `docs/handbook/plugins.md`.
