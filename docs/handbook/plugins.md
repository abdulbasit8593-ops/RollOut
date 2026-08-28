---
name: bcv-handbook-plugins
description: What a B-Roll Canvas plugin declares (PluginManifest, node types, ports, data types, settings, docs) and the citizenship contract it signs; use when writing a plugin manifest or deciding what a plugin may contribute.
---

# Plugins (stub — the host lands in Phase 7)

A plugin is a folder with a **manifest** (data), a **bundle** (code), and **docs**. The manifest shapes are zod schemas in `src/kernel/protocol/manifests.ts`; `parsePluginManifest(json)` returns either the value or a `BAD_MANIFEST` error whose detail names every bad field and the fix.

```json
{
  "id": "weather-gen", "name": "WeatherGen", "version": "0.1.0", "apiVersion": 1, "trust": "core",
  "contributes": {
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

Rules baked into the schemas: plugin ids are kebab-case, node/port/setting ids are camelCase, `apiVersion` is `1`, port `capacity` is `1` or `"many"`, setting `type` ∈ `string | number | boolean | enum | secret`, docs entry is always `docs/index.md`.

## The citizenship contract (Phase 7)

Every plugin gets a `PluginContext`; the three obligations are wired by the SDK, not by author diligence: **Terminal** (`ctx.log` stamps `pluginId`; thrown errors are caught and shown), **Processes** (every unit of work is a run with the guaranteed lifecycle), **Docs** (`contributes.docs` feeds the Docs Hub).
