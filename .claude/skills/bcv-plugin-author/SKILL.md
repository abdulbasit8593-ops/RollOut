---
name: bcv-plugin-author
description: Creates or extends a B-Roll Canvas plugin (tab, node type, data type, theme, settings, docs) using the manifest spec, the citizenship contract and the docs-as-skills format; use when asked to add a plugin, node, tab or theme, or to work under src/plugins/.
---

# bcv-plugin-author

1. Scaffold: `node scripts/scaffold.mjs <id> "<Name>"` — creates `src/plugins/<id>/{manifest.ts,index.ts,docs/index.md}` and `tests/plugin-<id>.test.ts`. The manifest carries `id` (kebab) + `namespace` (camelCase, derived) and NO `trust` field (the host decides provenance); the test runs `parsePluginManifest` on it.
2. Fill the manifest per `references/manifest.md` (contribution points: commands, tabs, nodeTypes, dataTypes, themes, settings, docs). Manifests are zod-validated by the kernel from Phase 1 on; every field is `.describe()`d because agents read those strings. Plugin commands are ordinary `CommandSpec`s (see `src/commands/defs/*.ts` for the shape and `docs/handbook/commands.md` for the rules) registered through the host in Phase 7; their names must start with the manifest `namespace`.
3. Citizenship contract (from Phase 7): log only through `ctx.log` (pluginId is stamped for you); every unit of work is a run via `ctx.runs.start(kind, label)` and reports progress; errors thrown in handlers are caught by the host and shown in the Terminal + Processes — never swallow them. Config the plugin needs goes through `contributes.settings` and `ctx.settings.require(key)` (throws the canonical `CONFIG_MISSING` error).
4. Docs-as-skills format: `docs/index.md` with frontmatter `name` + a third-person `description` that reads as a trigger, plain Markdown body, optional `references/`. The same folder is mirrored into `.claude/skills/` by `scripts/sync-skills.mjs` (Phase 8).
5. Tests live under `tests/` (vitest only collects `tests/**/*.test.ts`).
6. Node types (Phase 6): a node type is a JSON manifest in the kernel registry (`registerNodeType`, `src/kernel/registry/nodeTypes.ts`; the six core ones in `src/canvas/nodeManifests.ts` are the model). Ports carry `dataType` + `capacity` (+ `system: true` for kernel-only ports); code is named by id (`predicate: "myRule"` + `registerConnectionPredicate`, `resolveType: { fromData }`); `ui.component` is a component NAME the host resolves (`NODE_COMPONENTS` in `FlowCanvas.tsx`). Legality is `connectionVerdict`, capacity is `capacityConflicts`, agents read `nodes.describe`. Recipe + the honesty note (what a third-party node cannot do yet): `docs/handbook/node-types.md`, `docs/handbook/plugins.md`.
7. Run `bash scripts/verify.sh` before claiming done.
