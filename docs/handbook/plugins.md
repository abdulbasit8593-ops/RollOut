---
name: bcv-handbook-plugins
description: What a B-Roll Canvas plugin declares (PluginManifest, node types, ports, data types, settings, docs), the node-manifest recipe, how trust is decided by the host, and the citizenship contract it signs; use when writing a plugin manifest or deciding what a plugin may contribute.
---

# Plugins (stub — the host lands in Phase 7)

A plugin is a folder with a **manifest** (data), a **bundle** (code), and **docs**. The manifest shapes are zod schemas in `src/kernel/protocol/manifests.ts` — strict objects, so a typo'd key is an error, not silently dropped. `parsePluginManifest(json)` returns either the value or a `BAD_MANIFEST` error whose detail names every bad field and the fix.

```json
{
  "id": "weather-gen", "namespace": "weatherGen", "name": "WeatherGen", "version": "0.1.0", "apiVersion": 1,
  "contributes": {
    "commands": ["weatherGen.fetch"],
    "docs": { "entry": "docs/index.md", "title": "WeatherGen" },
    "settings": [{ "key": "apiKey", "type": "secret", "label": "API key", "description": "OpenWeather key", "required": true }],
    "nodeTypes": [{
      "id": "weatherGen", "name": "Weather", "category": "generators",
      "ports": [{ "id": "out", "dataType": "image", "direction": "out", "capacity": "many", "label": "Image" }],
      "defaults": { "city": "Lahore" },
      "agent": { "description": "Generates a weather card image for a city." },
      "ui": { "component": "WeatherGenNode", "minimapColor": { "fromData": "avgColor", "fallback": "#4a4a55" } }
    }]
  }
}
```

## Names and namespaces

- `id` is **kebab-case** (`weather-gen`) — used for folders, storage keys (`<pluginId>.<key>`), the consent screen.
- `namespace` is **camelCase** (`weatherGen`) — every command and event the plugin registers must start with `<namespace>.` (`weatherGen.fetch`, `weatherGen.fetched`). `parsePluginManifest` rejects a `contributes.commands` entry outside the namespace.
- Node type and setting ids are camelCase; port ids are camelCase or kebab (`ref`, `frameFirst`, `note-out`); tab, theme and settings-section ids are kebab-case.

## Contributing a node type (Phase 6 — the registry is live)

A node type is a manifest the kernel registry holds (`registerNodeType`, `src/kernel/registry/nodeTypes.ts`) — see [node-types.md](node-types.md) for every field. The recipe:

1. **Ports.** One entry per handle: `id` (camelCase or kebab, e.g. `ref`, `note-out`), `direction`, `dataType` (`image`, `video`, `media`, `annotation`, or one you contribute under `contributes.dataTypes`), `capacity` (`1` = the next connection replaces the previous edge; `"many"`), `label`. Put `"system": true` on ports only the kernel writes to (result edges). Add a `note` in-port (`annotation`, `many`) if sticky notes may attach.
2. **Rules that need code.** JSON cannot hold a function, so a manifest *names* code: `"predicate": "myRule"` on a port + `registerConnectionPredicate("myRule", ({ source, target, sourceType, targetPort }) => boolean)` beside the manifest; `"resolveType": { "fromData": "kind" }` when a port's real data type is read from node data.
3. **`defaults`** — plain JSON only (never a status or an id): what a fresh node's `data` starts with. `defaultInPort` if a handle-less connection should land somewhere.
4. **`agent`** — `description` (one honest sentence: what it does) and `paramsHint` (how to fill `data`). `nodes.describe` shows exactly these. A port that carries an app-side edge label declares it (`"slot": "first"`).
5. **`ui`** — `component` is the *name* of your React component (the host maps names to components; the kernel never imports React) and `minimapColor` (a colour, or `{ fromData: "avgColor", fallback }`).
6. **Tests** — `connectionVerdict` for each port you expect to accept and refuse; `capacityConflicts` for a capacity-1 port; a `nodes.describe("<yourType>")` snapshot.

What the registry does **not** give a third-party node yet: piles/curation, `isDisplayable`, Send-to-Library, the Documents builder, the `graph.get` data whitelist — those checks are still `type === "…"` code (about 65 of them in 17 files) and become hooks in the plugin phases.

## Trust is not a manifest field

A manifest cannot claim to be trusted. The host decides **provenance** when it loads a plugin and keeps it in a `PluginRecord { manifest, trust: "core" | "trusted", origin: "bundled" | "appData", enabled }`: plugins that ship with the app are `core`; plugins installed under `<appData>/plugins/` are `trusted` only after the consent screen (Phase 8).

## Other rules baked into the schemas

`apiVersion` is `1`; `version` is semver (`1.2.3`, `1.2.3-beta.1`); port `capacity` is `1` or `"many"`; a port marked `system: true` is kernel-owned (users and agents cannot connect to it, only the kernel/executor creates edges on it — result edges are not deletable — and it is omitted from agent-facing inputs); setting `type` ∈ `string | number | boolean | enum | secret`, secrets cannot carry a `default`, `enum` needs `options`; `settingsSections` are `{ id, title, order? }`; docs entry is always `docs/index.md`.

## The citizenship contract (Phase 7)

Every plugin gets a `PluginContext`; the three obligations are wired by the SDK, not by author diligence: **Terminal** (`ctx.log` stamps `pluginId`; thrown errors are caught and shown), **Processes** (every unit of work is a run with the guaranteed lifecycle), **Docs** (`contributes.docs` feeds the Docs Hub).
