---
name: bcv-plugin-author
description: Creates or extends a B-Roll Canvas plugin (tab, panel, overlay, node type, data type, theme, settings, docs) using the Phase 7 plugin host — the manifest, activate(ctx), the citizenship contract the SDK enforces, and the docs-as-skills format; use when asked to add a plugin, node, tab or theme, to convert a slice into a plugin, or to work under src/plugins/.
---

# bcv-plugin-author

Read `docs/handbook/plugins.md` (the context member by member), `node-types.md`, `settings.md`, `theming.md` first. The core plugins under `src/plugins/{processes,prompts,settings,terminal}/` are the models to copy.

1. **Scaffold:** `node scripts/scaffold.mjs <id> "<Name>"` → `src/plugins/<id>/{manifest.ts,index.ts,docs/index.md}` + `tests/plugin-<id>.test.ts`. The manifest carries `id` (kebab) + `namespace` (camelCase, derived) and NO `trust` field (the host stamps provenance); `index.ts` exports `activate(ctx)`; the test parses the manifest with `parsePluginManifest` and activates the plugin on a fresh host.
2. **Declare in the manifest** (`contributes.*`: tabs, commands, nodeTypes, dataTypes, themes, settings, settingsSections, docs). Every zod field is `.describe()`d — agents read those strings. Commands and events must start with `<namespace>.`.
3. **Register in `activate(ctx)`** — the declaration is data, the registration is code: `ctx.tabs.add({ …manifestTab, component })`, `ctx.commands.register({ name: "verb", … }, handler)` (auto-namespaced), `ctx.nodeTypes.register(manifest, { ComponentName }, executor?)`, `ctx.ui.overlay`, `ctx.panels.add`, `ctx.settingsSections.add`, `ctx.themes.register`. Never import a store from another slice — dispatch its command (`ctx.commands.dispatch`) or add the command to that slice.
4. **The citizenship contract is wired for you:** log only through `ctx.log` (pluginId stamped, a channel in the Terminal); every unit of work is `ctx.runs.start(kind, label)` → `progress/done/fail` (the kernel owns the lifecycle; a throw in an executor fails the run and is narrated); config through `contributes.settings` + `ctx.settings.require(key)` (throws the canonical `CONFIG_MISSING`); toasts through `ctx.ui.toast`; blobs through `ctx.storageBlobs("<id>:…")`. A throw in `activate` marks the plugin `failed` and the app keeps booting.
5. **Docs-as-skills:** `docs/index.md` with frontmatter `name` + a third-person `description` that reads as a trigger, plain Markdown body. Mirrored into `.claude/skills/` by `scripts/sync-skills.mjs` (Phase 8).
6. **Core plugin?** Add it to `CORE_PLUGINS` in `src/plugins/registerCore.ts` (order matters), keep a one-phase shim at any old import path, update `tests/mediaPlane.test.ts` raw-source keys if you moved a file it names, and the command catalog (`docs/handbook/command-catalog.md`: plugin commands are listed with a *(plugin: id)* marker; the count line counts core commands only).
7. **Tests** live under `tests/` (vitest collects only `tests/**/*.test.ts`): activate on a fresh `createPluginHost` (see `tests/pluginPrompts.test.ts` for the harness), assert the tab/commands exist, deactivate removes them, and `DISABLED_CORE_PLUGINS` leaves no trace.
8. Run `bash scripts/verify.sh` before claiming done.
