# Manifest shapes — the CODE wins: `src/kernel/protocol/manifests.ts` (Phase 1, extended in Phase 6)

What the schemas say today (every field `.describe()`d; strict objects):

- `DataTypeManifest {id, name, color?, accepts?, description?}` — `accepts` makes a union (`media` = `["image", "video"]`).
- `PortSpec {id, dataType, direction, capacity: 1|"many", label, system?, predicate?, resolveType?: {fromData}}` — port ids are camelCase or kebab (`note-out`); `predicate` names a function registered with `registerConnectionPredicate`; `resolveType` reads the concrete type from node data.
- `NodeTypeManifest {id, name, category, ports, defaultInPort?, defaults, dataSchema?, agent:{description, paramsHint?}, ui:{component, minimapColor?}}` — `minimapColor` is a colour or `{fromData: "avgColor", fallback}`.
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
