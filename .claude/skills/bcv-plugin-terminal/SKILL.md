---
name: bcv-plugin-terminal
description: Explains the Terminal of B-Roll Canvas — the always-on log service (log, term, levels, details, the command.failed narration, Copy for AI) and the plugin that contributes the right-docked panel with level and per-plugin channel filters and the toggle/clear/setChannel commands; use when narrating work, reading errors by plugin, or adding a panel contribution.
---
<!-- AUTO-SYNCED from src/plugins/terminal/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Terminal

**In one sentence:** the app narrates everything it does into one log; the *service* (`store.ts`) is always on, and the *panel* that shows it is a plugin contribution in the `canvas-right` slot (a flex sibling of the canvas, not a tab).

## The service (always on)
- `log(tag, text)` / `term.debug|info|warn|error(tag, text, detail?, ctx?)` / `term.withCtx(ctx)`; every entry carries a level, an optional long detail, and the correlation ids (`pluginId` first — the SDK stamps it for plugins).
- Subscribes to `command.failed` only (never `*`, C17): soft codes warn, the rest error.
- Announces `terminal.entry` with ids only — never the text.
- The import path is `src/plugins/terminal/store.ts` (the old `src/terminal/terminalStore.ts` shim was removed in Phase 8).

## What the plugin contributes
- Panel `terminal` in slot `canvas-right` (visible on the Canvas tab; the tools-rail icon toggles it).
- Commands `terminal.toggle { open? }`, `terminal.clear`, `terminal.setChannel { channel }` — `all`, `core`, or a plugin id. The channel dropdown lists every plugin that has written a line.
- "Doc JSON" dispatches `docs.printJson` (the Documents slice prints the selected document into the log) — the panel no longer imports the docs store.
- The engine chip in the header is a READ-ONLY badge (Phase 7) — switching engines lives in Settings → FlowPilot.

## How to extend it
- A new panel elsewhere: `ctx.panels.add({ id, slot: "canvas-right", component })`; new slots are a kernel change (`PanelSlot`).
- A new filter: extend `visibleEntries()` in `store.ts` — keep it a pure function of the state.
