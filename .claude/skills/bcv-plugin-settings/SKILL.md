---
name: bcv-plugin-settings
description: Explains the Settings tab of B-Roll Canvas as a plugin — settings sections registered by any slice or plugin through the kernel service, the Plugins card with each plugin's status and auto-rendered settings form (secrets masked), the factory reset command and the separate secrets reset; use when adding a settings section, a plugin setting, or reading why a plugin failed.
---
<!-- AUTO-SYNCED from src/plugins/settings/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Settings

**In one sentence:** the Settings tab is a list of *sections* that other code registers (`registerSettingsSection`), plus two sections of its own — the Plugins card and the Danger zone — and, since Phase 7, a plain plugin.

## What it contributes
- One global, icon-only tab `settings` (order 40).
- Sections `plugins` (order 50) and `danger-zone` (order 90).
- Commands `settings.factoryReset { confirm: "RESET" }` (hidden from agents), `settings.clearSecrets { confirm: "FORGET" }` (hidden), `settings.listPlugins` (agent-visible).

## Sections from elsewhere
| Section | Registered by | Order |
| --- | --- | --- |
| Left / Right extra words | `src/docs/settingsSections.tsx` (the Documents slice) | 10, 20 |
| Shortcuts | `src/shortcuts/settingsSection.tsx` | 30 |
| Library hygiene | `src/library/settingsSection.tsx` | 40 |
| Theme | the settings plugin (Phase 7, Task 8) | 60 |

Any slice or plugin calls `registerSettingsSection({ id, title, order, component })` (a plugin: `ctx.settingsSections.add`); the tab renders them in order, each in its own card under the registered `title` — a section component draws **no title of its own** — with a sticky list of sections on the left that scrolls to and tracks them, and forms bounded to a readable width (FP1-2 follow-up: the first smoke called the old full-width stack "trash", fairly).

## The Plugins card
For every registered plugin: name, version, trust (`core` / `trusted`), origin, status (`active`, `failed` with the error code, message, detail and a Copy button, `disabled`, `registered`), and the **generated form** for its `contributes.settings`: text/number inputs, checkboxes, selects — and for a `secret`, a masked field with Set / Replace / Clear that never shows the value. While the build has no OS keychain every secret field shows "stored unencrypted — dev mode".

## Factory reset
Two dialogs (the first names what goes), then `settings.factoryReset` with the confirm word: every `bcv:*` preference (`bcv:engine-mode`, `bcv:keys`, panel widths), the action log, run history, the settings values (theme, FlowPilot), then every registered database — canvases, projects, documents, the library, the prompts, the kernel database with the probe cache, and any plugin-owned database (`deleteAllDatabases` — connections closed first, "blocked" reported honestly), then a reload. Secrets survive on purpose, in the keychain AND in the browser fallback (they are written back after the delete): **Forget all secrets** is its own button and command.
