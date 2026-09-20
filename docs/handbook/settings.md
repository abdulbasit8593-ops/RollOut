---
name: bcv-handbook-settings
description: Declarative settings and secrets in B-Roll Canvas (Phase 7) — how a SettingSpec in a manifest becomes a form, storage in broll-kernel, the OS keychain versus the unencrypted fallback, require() and the CONFIG_MISSING error, dangerous settings with a confirm word (test mode), the provider section, the reset, and the commands; use when adding a setting or secret to a plugin, reading one at run time, or explaining where a value lives.
---

# Settings and secrets (Phase 7)

**In one sentence:** a plugin *declares* its settings once (`contributes.settings`), and that one list drives the form the user sees, where the value is stored, how the plugin reads it, and the exact error the user gets when it is missing.

## Words first

- **SettingSpec** — one declared setting: `{ key, type, label, description, required?, default?, options?, dangerous? }`. `type` is `string | number | boolean | enum | secret`.
- **Secret** — a value that must never be shown or logged (an API key). It never sits in a normal store: the OS keychain inside Tauri, an unencrypted fallback in the browser.
- **Dangerous** — a setting whose one particular value needs a typed confirm word (`dangerous: { when: false, confirmWord: "SPEND", warning }`). Money paths use it.
- **The kernel pseudo-plugin** — the app's own settings live under the id `kernel` (the theme, the worker flag); a provider's money-path settings live under ITS plugin id (FP1-1); the Documents slice's secret lives under `docs`.

## The life of one setting

1. **Declare** — in the manifest: `{ key: "apiKey", type: "secret", label: "API key", description: "OpenWeather key", required: true }`. The host registers the specs with the settings service the moment the plugin is registered (before activation), so Settings can show them even for a disabled plugin.
2. **Form** — Settings → Plugins renders it from the spec: text/number inputs, checkboxes, selects; a secret is a masked field with **Set / Replace / Clear** and shows only "set" / "not set". A dangerous value opens a confirm box that demands the word.
3. **Store** — non-secrets: `broll-kernel` → `settings`, key `<pluginId>.<key>`. Secrets: `SecretStore` (`src/kernel/services/secrets.ts`) — inside Tauri the Rust `secret_*` commands (Windows Credential Manager through the `keyring` crate, service `bcv/<pluginId>`), otherwise `broll-kernel` → `secrets` with a visible "stored unencrypted — dev mode" warning on every secret field (and a boot line whenever a secret is already stored that way).
4. **Boot** — `loadSettingsAndApply()` is the FIRST awaited step: values are in memory before any job can run (the provider plugin applies its own config at activation, still before the app step).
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

## Canvas navigation (FP2-3)

The **Canvas navigation** card chooses how the canvas reads your scrolling — one setting, `kernel.canvasInput`:

| Value | What the canvas does |
| --- | --- |
| `auto` (default) | **Figma's controls**: scrolling pans, Ctrl + wheel and a pinch zoom — whatever the device. The card still shows what the wheel events look like (whole ±100 / ±120 notches read as a mouse, small fractional two-axis deltas as a trackpad), but since 2026-09-16 that guess is a LABEL only: on a laptop whose two-finger scroll arrived as whole notches the guess said "mouse" and every pan zoomed in and out. |
| `mouse` | the plain wheel zooms (the explicit choice for wheel-zoom fans); Shift + wheel pans sideways; drag with the middle or right button, or hold Space, to pan |
| `trackpad` | the same as `auto` |

Ctrl + wheel zooms in every mode; double-click on the empty canvas never zooms (node double-click opens the Inspector). The rule lives in `src/canvas/canvasInput.ts` (`classifyWheel`, pure and tested) and the card writes through `settings.set`, so an agent can switch it too.

### Figma's controls and the feel (2026-09-16)

Since 2026-09-16 ONE listener owns every wheel and pinch over the canvas (`src/canvas/useGestures.ts`; the rules are pure in `src/canvas/gestures.ts`): a scroll pans, Shift + scroll pans sideways, Ctrl / Cmd + scroll and a pinch zoom about the cursor (in `mouse` mode the plain wheel zooms, as before). Space + drag, the middle or right button drag, and the Hand tool pan. Keys: `+` / `-` (or with Ctrl) zoom, Shift + 0 = 100 %, Shift + 1 = fit, Shift + 2 = zoom to selection, Ctrl + 0 = 100 %, F = fit, Z = the zoom tool (click = in, Alt + click = out, drag = zoom to the box), arrows nudge the selection 1 px (Shift: 10 px).

Two more settings sit under the same card:

| Setting | What it does |
| --- | --- |
| `kernel.uiScale` (default 100) | the interface scale in percent — how large the whole app is drawn (Settings → Interface; 150 or more for a 4K screen). The WebView's own zoom in the Tauri app (`Webview.setZoom`), CSS zoom in a browser; the canvas's zoom is untouched; the zoom guard still keeps the wheel and Ctrl + / − from changing it by accident. | — |
| `kernel.smoothZoom` (default on) | the view eases toward each zoom over ~200 ms, timed by the CLOCK (`1 − e^(−dt/τ)` per frame), so a 30 Hz laptop and a 120 Hz desktop draw the same curve; off = every step lands at once — the choice for a slow computer |
| `kernel.zoomSpeed` (slow / normal / fast) | how much one notch or pinch step changes the zoom |

**A known Windows limitation (2026-09-16, decided with the user).** On a precision touchpad, two-finger panning locks to one axis and a flick carries on for a moment before the other axis answers. The WebView's engine (Chromium) hands touchpad gestures to Windows DirectManipulation with axis rails and inertia hard-wired (`RAILS_X | RAILS_Y | TRANSLATE_INERTIA`, no flag), so the page only ever receives one-axis wheel events; Chrome, Edge and the Figma desktop app behave the same on Windows. The only real fix would be reading the touchpad in Rust (raw HID input) — offered and declined for now; Space + drag and the middle button pan freely. The card says so.

The card also shows the **last gesture the canvas saw** (`pinch ×1.08 (dx 0, dy −7.3, ctrl; trackpad)`): when a laptop's pinch never appears there, the system never delivered it — the first thing to report. Windows: `zoomHotkeysEnabled` is ON in `tauri.conf.json` because WebView2 swallows touchpad pinches when its pinch zoom is off; the app itself prevents every Ctrl + wheel and Ctrl + / − / 0 the canvas does not use, so the UI never zooms.

## Dock items (FP1-5)

The **Dock items** card lists every node-type button the bottom dock can show (the manifests declare them — `node-types.md`, `ui.dock`): a Show checkbox and up / down arrows per button, and "Reset to the declared layout". It edits ONE setting, `kernel.dockItems` (JSON `{ hidden, order }` of node type ids), through `settings.set` — the same door an agent uses. The Select and Hand tools are not listed; they always stay.

## The provider section (a money path — moved to its plugin in FP1-1)

The four values live under the **google-flow-nodes plugin's own namespace** now (`google-flow-nodes.baseUrl` / `.projectId` / `.concurrency` / `.testMode`, declared in its manifest; the Plugins card renders the plugin's generated form, and the separate Settings → Google Flow section holds only the ENGINE switch — the form is drawn once, never twice). The plugin's activation applies them to its runtime config before any job can run and **carries the legacy `kernel.flow*` values over once** (copy-if-absent, via `settingsService.rawStored` — the raw read, because the old namespace has no registered specs any more). A legacy `testMode: false` is deliberately NOT carried: spending never re-arms silently; `SPEND` is re-typed once. Turning **test mode OFF** stays dangerous exactly as before: the warning names the credits, only the Settings tab may set the dangerous value (for a program the word is a lookup, not a decision), and the engine switch (`engine.setMode`) demands the provider's confirm word — supplied through the gen-kit runtime seam, so core never reads provider config directly (I15). The wire names are untouched.

## The Documents secret

`docs.openrouterApiKey` (Settings → Plugins → Documents) feeds the Documents tab's AI structuring, and it is the ONLY source: the `OPENROUTER_API_KEY` environment fallback and the Rust `env_var` command were removed in Phase 8 (Q3) — the webview no longer reads the environment at all, so no plugin can either. Until the secret is set, the AI button toasts where to set it.

## Where things are enforced

`tests/settingsService.test.ts`, `tests/flowSettings.test.ts`, `tests/secretsTauri.test.ts`, `tests/pluginSettings.test.ts`; the `secrets` store keys are checked by `tests/settingsService.test.ts` (kernel DB v2).
