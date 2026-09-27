---
name: bcv-plugin-settings
description: Explains the Settings tab of B-Roll Canvas as a plugin — settings sections registered by any slice or plugin through the kernel service, the Plugins card with each plugin's status and auto-rendered settings form (secrets masked), the consent screen for installed plugins, the factory reset command and the separate secrets reset; use when adding a settings section, a plugin setting, or reading why a plugin failed.
---
<!-- AUTO-SYNCED from src/plugins/settings/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Settings

## Purpose

The Settings tab is where the user changes how the app behaves and sees what runs inside it. It is a list of *sections* — cards that other code registers — plus four sections of its own: the Plugins card, the Agent card, the Theme picker and the Danger zone.

We want every part of the app to own its settings without the Settings tab knowing them: a slice or a plugin registers a section and it appears; a plugin declares settings in its manifest and a form is generated from that declaration, never hand-written. We want secrets (API keys, tokens) never to show and never to be wiped by accident. And we want destructive actions to be commands with a typed word, so they leave a trace and no button can fire them by a slip.

We achieve this with the kernel's settings-sections registry (`registerSettingsSection`; a plugin calls `ctx.settingsSections.add`), a form that reads each plugin's `contributes.settings`, a secret field that masks its value, the consent overlay that gates an installed plugin's code behind the user's yes, and two commands — `settings.factoryReset` behind the word `RESET` and `settings.clearSecrets` behind `FORGET`.

**In one sentence:** the Settings tab is a list of *sections* that other code registers (`registerSettingsSection`), plus four sections of its own — the Plugins card, the Agent card, the Theme picker and the Danger zone — and a plain plugin.

## What it contributes

- One global, icon-only tab `settings` (order 40).
- Sections `plugins` (order 50), `agent` (order 55 — the MCP gateway's status, the per-launch bearer token, a ready `claude mcp add` line and a health check; desktop only), `theme` (order 60 — pick one of the registered themes; `theme.set` applies and remembers it) and `danger-zone` (order 90).
- The overlay `plugin-consent`: the consent screen, mounted once at the shell.
- Commands `settings.factoryReset { confirm: "RESET" }` (hidden from agents), `settings.clearSecrets { confirm: "FORGET" }` (hidden), `settings.listPlugins` (agent-visible: every plugin with its status, trust, origin, error and what it contributes — what the Plugins card shows).

## Sections from elsewhere

| Section | Registered by | Order |
| --- | --- | --- |
| Left / Right extra words | `src/docs/settingsSections.tsx` (the Documents slice) | 10, 20 |
| Shortcuts | `src/shortcuts/settingsSection.tsx` | 30 |
| Interface (the interface scale, `kernel.uiScale`) | `src/shell/InterfaceSettings.tsx` | 34 |
| Dock items | `src/canvas/dockSettings.tsx` | 35 |
| Canvas navigation | `src/canvas/navSettings.tsx` | 36 |
| Library hygiene | the `library` plugin | 40 |
| Generation engine | the `google-flow-nodes` plugin | 45 |

Any slice or plugin calls `registerSettingsSection({ id, title, order, component })` (a plugin: `ctx.settingsSections.add`); the tab renders them in order, each in its own card under the registered `title` — a section component draws **no title of its own** — with the owning plugin's id beside the title, a sticky list of sections on the left that scrolls to and tracks them, and forms bounded to a readable width.

## The Plugins card

For every registered plugin: name, version, trust (`core` / `trusted`), origin (`bundled` / `appData`), status (`active`, `failed` with the error code, message, detail and a Copy button, `disabled`, `registered`, `activating`), and the **generated form** for its `contributes.settings`: text / number inputs, checkboxes, selects — and for a `secret`, a masked field with Set / Replace / Clear that never shows the value (its command is `secrets.set { secret }`). In a build without an OS keychain (the browser) every secret field says "stored unencrypted — dev mode". A core plugin can be switched off and on here too (Settings itself excepted); its nodes stay on the canvas as placeholders until it is back. An installed plugin additionally shows its consent badge (needs consent / declined), the on / off toggle, Reload and Uninstall (an inline confirm: a checkbox to forget its secrets, type the id — Cancel really cancels); the header installs from a folder or a `.zip` (desktop only); a folder that did not load is listed as broken with its problem.

## The consent screen

An installed plugin's current version runs only after the user says yes on the consent screen (`plugins.consent`): it names the plugin, its version and what it will add. Only the "Not now" button records a decline; both the accepted and the declined version are remembered, so a new version asks again and a declined one is never nagged. "Review & enable" on the card reopens it. Escape or a click outside only closes it until the next start; while it shows it is a blocking key modal (`settings.consent`), so no canvas key fires under it.

## Factory reset

Two dialogs (the first names what goes), then `settings.factoryReset` with the confirm word: every `bcv:*` preference (`bcv:engine-mode`, `bcv:keys`, panel widths), the action log, run history (the writer is flushed and stopped first), the settings values (theme, provider settings), then every registered database — canvases, projects, documents, the library, the prompts, the kernel database with the probe cache, and any plugin-owned database (`deleteAllDatabases` — connections closed first, "blocked" reported honestly), then a reload. Secrets survive on purpose, in the keychain AND in the browser fallback (they are written back after the delete): **Forget all secrets** is its own button and command.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| The tab renders registered SECTIONS; slices and plugins register theirs through the kernel service | The Settings tab must not know every part of the app; a section arrives with its owner and leaves with it | Hard-coded sections; converting every slice first |
| A section component draws no title; the registry's title heads the card, with the owner's plugin id beside it | One look for every card; the owner is visible when reading why a setting exists | Per-section headers |
| A sticky section list on the left tracks the scroll; forms are bounded to a readable width | A full-width stack on a wide screen is unreadable and unnavigable | A full-width stack |
| A plugin's settings form is GENERATED from its manifest's `SettingSpec` list | The declaration IS the form; a plugin cannot forget a field or mis-type one | Hand-written forms per plugin |
| A secret field masks its value ("set" + Replace / Clear) and its command takes `{ secret }` | The value never shows; a parameter named `secret` is masked by name in the action log | A `value` parameter (it would land in the log in clear) |
| The secret store is an adapter: the OS keychain in Tauri, an unencrypted fallback that WARNS everywhere else | The browser demo has no keychain and must still work honestly | Refusing secrets in the browser |
| A `dangerous` setting's dangerous value is accepted only from `source: "ui"` (this tab) with its confirm word | For an agent that can read `settings.describe` a word is a lookup; the money path needs a human (C15) | Hiding the word from `describe`; a token flow |
| The factory reset is a command behind `RESET` that never touches secrets; `settings.clearSecrets` is its own command behind `FORGET` | A reset that also forgot API keys would be a trap; a command leaves a trace and a test can reach it | An inline onClick; one confirm for everything |
| The reset deletes databases through the ONE list (`deleteAllDatabases`): connections closed first, a blocked delete reported | A hand-typed list forgets databases; a "blocked" delete mistaken for done leaves ghosts | A hand-typed array |
| The history writer is flushed and stopped before the delete | Its enqueued writes would re-open the kernel database mid-delete, and the reset's own success entry would flush into a fresh database | Deleting with the writer live |
| Fallback-stored secrets are written back after the reset | In the browser build the secrets live in the database the reset deletes | Losing them |
| The boot never blocks on the settings or the keychain | A keychain error or a blocked IndexedDB must not leave the app on "Loading…" with no line | Failing loud and stopping boot |
| Consent is per VERSION; the accepted AND the declined version are remembered; only "Not now" records a decline | A new version may request new contributions; a user who said no is not nagged for the same version | Consent once per id forever; re-asking every boot |
| Installed bundles are imported lazily at first activation | No plugin code runs before consent | Importing at install |
| Core plugins can be switched off here too (Settings itself excepted) | Disable → placeholders → re-enable needs a UI door | A hidden list only |
| Uninstall is an inline confirm with a secrets checkbox and type-the-id | Names what goes; keeps the keys for a later reinstall unless asked; Cancel really cancels | A one-click uninstall |
| The Agent card shows the gateway's bearer token in clear | The token is per launch and the user must paste it into an MCP client; it is shown ONLY here and never logged, evented or stored | A masked token field |

## How to extend it

- A new section from a slice: `registerSettingsSection({ id, title, order, component })` in the slice's own file; from a plugin: `ctx.settingsSections.add(...)` in `activate`.
- A new plugin setting: a `SettingSpec` row in the manifest's `contributes.settings`; the form follows. A secret is `type: "secret"` and goes only through `secrets.set`. A money-path setting is `dangerous` with a confirm word.

