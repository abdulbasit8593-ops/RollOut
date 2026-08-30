---
name: bcv-handbook-settings
description: Declarative settings and secrets in B-Roll Canvas (Phase 7) — how a SettingSpec in a manifest becomes a form, storage in broll-kernel, the OS keychain versus the unencrypted fallback, require() and the CONFIG_MISSING error, dangerous settings with a confirm word (test mode), the FlowPilot section, the reset, and the commands; use when adding a setting or secret to a plugin, reading one at run time, or explaining where a value lives.
---

# Settings and secrets (Phase 7)

**In one sentence:** a plugin *declares* its settings once (`contributes.settings`), and that one list drives the form the user sees, where the value is stored, how the plugin reads it, and the exact error the user gets when it is missing.

## Words first

- **SettingSpec** — one declared setting: `{ key, type, label, description, required?, default?, options?, dangerous? }`. `type` is `string | number | boolean | enum | secret`.
- **Secret** — a value that must never be shown or logged (an API key). It never sits in a normal store: the OS keychain inside Tauri, an unencrypted fallback in the browser.
- **Dangerous** — a setting whose one particular value needs a typed confirm word (`dangerous: { when: false, confirmWord: "SPEND", warning }`). Money paths use it.
- **The kernel pseudo-plugin** — the app's own settings live under the id `kernel` (the theme, the FlowPilot section); the Documents slice's secret lives under `docs`.

## The life of one setting

1. **Declare** — in the manifest: `{ key: "apiKey", type: "secret", label: "API key", description: "OpenWeather key", required: true }`. The host registers the specs with the settings service the moment the plugin is registered (before activation), so Settings can show them even for a disabled plugin.
2. **Form** — Settings → Plugins renders it from the spec: text/number inputs, checkboxes, selects; a secret is a masked field with **Set / Replace / Clear** and shows only "set" / "not set". A dangerous value opens a confirm box that demands the word.
3. **Store** — non-secrets: `broll-kernel` → `settings`, key `<pluginId>.<key>`. Secrets: `SecretStore` (`src/kernel/services/secrets.ts`) — inside Tauri the Rust `secret_*` commands (Windows Credential Manager through the `keyring` crate, service `bcv/<pluginId>`), otherwise `broll-kernel` → `secrets` with a visible "stored unencrypted — dev mode" warning on every secret field (and a boot line whenever a secret is already stored that way).
4. **Boot** — `loadSettingsAndApply()` is the FIRST awaited step: values are in memory (and the FlowPilot config applied) before any job can run.
5. **Read** — `ctx.settings.get(key)` (never a secret), `ctx.settings.require(key)` (secrets included) which throws the canonical error when unset:

```text
KernelError { code: "CONFIG_MISSING", message: 'Weather needs "API key" to be set.',
              detail: "Set it in Settings → Plugins → Weather → API key. The node cannot run without it. (setting: weather.apiKey)" }
```

6. **Change** — `settings.changed { pluginId, key }` (never the value); `ctx.settings.onChange(cb)`.

## What never happens

A secret value never appears in an event payload (the DEV guard refuses string values under keys named `secret`/`apiKey`/`token`/`password`), in the action log (`secrets.set`'s parameter is masked as `<secret>`), in `settings.get`/`settings.describe` (booleans only), in `system.snapshot`, in a Terminal line, or in "Copy for AI".

## Commands

| Command | Who | What |
| --- | --- | --- |
| `settings.describe { pluginId? }` | agents too | the specs, the non-secret values, and for secrets only set/unset |
| `settings.get { pluginId, key }` | agents too | a non-secret value; `{ set }` for a secret |
| `settings.set { pluginId, key, value, confirm? }` | agents too — except a dangerous value, which only the Settings tab (source `ui`) may set | validated by the spec; a dangerous value needs `confirm` AND a human; secrets are refused |
| `secrets.set { pluginId, key, secret }` | the UI only | stores a secret (masked in the log) |
| `secrets.clear { pluginId, key }` | the UI only | forgets one secret |
| `secrets.has { pluginId, key }` | agents too | `{ set, secure }` |
| `settings.factoryReset { confirm: "RESET" }` | the UI only | wipes every `bcv:*` preference (`bcv:engine-mode`, `bcv:keys`, panel widths…), the action log, run history, the settings values, every registered database (canvases, projects, documents, library, prompts, the kernel's probe cache) — and keeps the secrets, in both stores |
| `settings.clearSecrets { confirm: "FORGET" }` | the UI only | forgets every secret |
| `settings.listPlugins` | agents too | every plugin's status and error |

## The FlowPilot section (a money path)

`kernel.flowBaseUrl`, `kernel.flowProjectId`, `kernel.flowConcurrency` and `kernel.flowTestMode` are declared settings applied to `flowConfig` at boot and on change. Turning **test mode OFF** is dangerous: the form shows the warning ("every Run spends real Google Flow credits at the price of the model on the card — Omni Flash: 240 credits per video") and demands `SPEND` — and only the Settings tab may do it: `settings.set` from an agent or a plugin is refused even with the word, because for a program the word is a lookup, not a decision. The engine switch (`engine.setMode`) needs the same word when switching to FlowPilot while test mode is off; the engine chip in the Terminal and Processes is read-only and opens this section. `WIRE_MODEL` (the wire names) is untouched.

## The Documents secret

`docs.openrouterApiKey` (Settings → Plugins → Documents) feeds the Documents tab's AI structuring, and it is the ONLY source: the `OPENROUTER_API_KEY` environment fallback and the Rust `env_var` command were removed in Phase 8 (Q3) — the webview no longer reads the environment at all, so no plugin can either. Until the secret is set, the AI button toasts where to set it.

## Where things are enforced

`tests/settingsService.test.ts`, `tests/flowSettings.test.ts`, `tests/secretsTauri.test.ts`, `tests/pluginSettings.test.ts`; the `secrets` store keys are checked by `tests/settingsService.test.ts` (kernel DB v2).
