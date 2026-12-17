---
name: bcv-handbook-settings
description: Declarative settings and secrets in B-Roll Canvas — how a SettingSpec in a manifest becomes a form, storage in broll-kernel, the OS keychain versus the unencrypted fallback, require() and the CONFIG_MISSING error, dangerous settings with a confirm word (test mode), every kernel setting (theme, workerHash, dockItems, canvasInput, smoothZoom, zoomSpeed, uiScale, inspectorPlayback, disabledCorePlugins), every plugin's settings, the Settings tab's cards, the reset, and the commands; use when adding a setting or secret to a plugin, reading one at run time, or explaining where a value lives.
---

# Settings and secrets

## Purpose

A **setting** is a value the user can change that the program reads at run time — a URL, a switch, a choice from a list. A **secret** is a setting that must never be shown or logged, such as an API key. The settings system exists so that a plugin can declare what it needs once and get, for free, the form the user fills in, the place the value is stored, the way the plugin reads it, and the exact error the user sees when it is missing.

The goal is that no plugin ever draws its own settings form or opens its own store, that a secret can never leak into an event, a log line, a snapshot or the action log, and that a value which can cost money cannot be flipped by a program — only by a person typing a word.

We achieve it with one list: `contributes.settings` in the plugin's manifest, a list of `SettingSpec` records. The kernel's settings service (`src/kernel/services/settings.ts`) keeps every spec, validates every write against it, stores non-secrets in the `broll-kernel` database and secrets in a `SecretStore` (the OS keychain inside the desktop app, a warned fallback elsewhere). The Settings tab renders every plugin's form from the specs. The app's own settings live under the pseudo-plugin id `kernel`, declared in `src/state/settingsWiring.ts`.

Two commands are the doors: `settings.set` for ordinary values (agents may use it, except for a *dangerous* value) and `secrets.set` for secrets (the Settings tab only). Every change announces `settings.changed { pluginId, key }` — the key, never the value.

## Words first

- **SettingSpec** — one declared setting: `{ key, type, label, description, required?, default?, options?, dangerous? }`. `type` is `string | number | boolean | enum | secret`. A secret cannot have a default; an enum needs a non-empty `options` list.
- **Secret** — a value that must never be shown or logged (an API key). It never sits in a normal store: the OS keychain inside Tauri, an unencrypted fallback in the browser.
- **Dangerous** — a setting whose one particular value needs a typed confirm word (`dangerous: { when: false, confirmWord: "SPEND", warning }`). Money paths use it.
- **The kernel pseudo-plugin** — the app's own settings live under the id `kernel`; a provider's money-path settings live under ITS plugin id; the Documents slice's secret lives under `docs`.
- **Storage key** — `<pluginId>.<key>`, e.g. `kernel.theme`; the keychain service for secrets is `bcv/<pluginId>`.

## The life of one setting

1. **Declare** — in the manifest: `{ key: "apiKey", type: "secret", label: "API key", description: "OpenWeather key", required: true }`. The host registers the specs with the settings service the moment the plugin is registered (before activation), so Settings can show them even for a disabled plugin.
2. **Form** — Settings → Plugins renders it from the spec: text/number inputs, checkboxes, selects; a secret is a masked field with **Set / Replace / Clear** and shows only "set" / "not set". A dangerous value opens a confirm box that demands the word.
3. **Store** — non-secrets: `broll-kernel` → `settings`, key `<pluginId>.<key>`. Secrets: `SecretStore` (`src/kernel/services/secrets.ts`) — inside Tauri the Rust `secret_set` / `secret_get` / `secret_has` / `secret_delete` commands (Windows Credential Manager through the `keyring` crate, service `bcv/<pluginId>`), otherwise `broll-kernel` → `secrets` with a visible "⚠ stored unencrypted — dev mode" warning on every secret field. A keychain read that fails at boot counts as "unset" and never stops the boot.
4. **Boot** — `loadSettingsAndApply()` is the FIRST awaited step: values are in memory before any job can run (the provider plugin applies its own config at activation, still before the app step).
5. **Read** — `ctx.settings.get(key)` (never a secret — it answers `undefined`), `ctx.settings.require(key)` (secrets included) which throws the canonical error when unset:

   ```text
   KernelError { code: "CONFIG_MISSING", message: 'Weather needs "API key" to be set.',
                 detail: "Set it in Settings → Plugins → Weather → API key. The node cannot run without it. (setting: weather.apiKey)" }
   ```

6. **Change** — `settings.changed { pluginId, key }` (never the value); `ctx.settings.onChange(cb)`.

## What never happens

A secret value never appears in an event payload (the hub refuses string values under keys named `secret` / `apiKey` / `api_key` / `token` / `password` / `passphrase`), in the action log (`secrets.set`'s parameter is masked as `<secret>`), in `settings.get` / `settings.describe` (booleans only), in `system.snapshot`, in a Terminal line, or in "Copy for AI". The kernel reads a secret only inside `require`.

## Commands

| Command | Who | What |
| --- | --- | --- |
| `settings.describe { pluginId? }` | agents too | the specs, the non-secret values, and for secrets only set/unset |
| `settings.get { pluginId, key }` | agents too | a non-secret value; `{ set }` for a secret |
| `settings.set { pluginId, key, value, confirm? }` | agents too — except a dangerous value, which only the Settings tab (source `ui`) may set | validated by the spec; a dangerous value needs `confirm` AND a human; secrets are refused |
| `secrets.set { pluginId, key, secret }` | the UI only | stores a secret (masked in the log); answers whether the store is the keychain |
| `secrets.clear { pluginId, key }` | the UI only | forgets one secret |
| `secrets.has { pluginId, key }` | agents too | `{ set, secure }` |
| `settings.factoryReset { confirm: "RESET" }` | the UI only | wipes every `bcv:*` preference (`bcv:engine-mode`, `bcv:keys`, `bcv:sidebar`, `bcv:studio-layout`…), the action log, the run registry, the settings values, and every registered database (canvases, projects, documents, library, prompts, the Studio, the kernel's own) — and keeps the secrets, in both stores (the fallback store is written back after the delete) |
| `settings.clearSecrets { confirm: "FORGET" }` | the UI only | forgets every secret of every plugin |
| `settings.listPlugins` | agents too | every plugin's status, provenance, error and contribution counts |

## The kernel's own settings

Declared in `src/state/settingsWiring.ts` under the id `kernel`. Every one is set through `settings.set { pluginId: "kernel", key, value }`, so an agent can change them too.

| Key | Type | Default | What it does | Card |
| --- | --- | --- | --- | --- |
| `theme` | string | `default` | the active theme id (`theme.list` shows them); `theme.set` writes it | Settings → Theme |
| `workerHash` | boolean | `true` | library scans hash files in the separate media-worker process; off, or no worker: the app hashes in the page — the digests are byte-identical either way (see [workers.md](workers.md)) | the Plugins card's kernel form |
| `dockItems` | string | `""` | the bottom dock's layout as JSON `{ hidden: [typeIds], order: [typeIds] }`; unset = every declared item in its declared order | Settings → Dock items |
| `canvasInput` | enum `auto` / `mouse` / `trackpad` | `auto` | how the canvas reads scrolling (below) | Settings → Canvas navigation |
| `smoothZoom` | boolean | `true` | the view eases toward each zoom over about 200 ms, timed by the clock | Settings → Canvas navigation |
| `zoomSpeed` | enum `slow` / `normal` / `fast` | `normal` | how much one wheel notch or pinch changes the zoom | Settings → Canvas navigation |
| `uiScale` | enum `100` / `125` / `150` / `175` / `200` | `100` | the interface scale in percent | Settings → Interface |
| `inspectorPlayback` | enum `play` / `still` | `play` | `play`: selecting a video plays it in the Inspector and loops it inside its trim; `still`: the poster until a click (a sound card always waits for its play button) | Settings → Interface |
| `soleAccounts` | string | `""` | comma-separated ids of the providers whose account only THIS app spends from; `spend.reconcile` compares a provider's balance with the ledger only when its id is listed (empty = compare nothing) — see [commands.md](commands.md) (the ledger) | `settings.set` |
| `disabledCorePlugins` | string | `""` | comma-separated ids of bundled plugins switched off in Settings → Plugins; applied at boot before activation | the Switch off / Switch on buttons |

## Every plugin's settings

| Plugin id | Key | Type | Default | Note |
| --- | --- | --- | --- | --- |
| `docs` (the Documents slice) | `openrouterApiKey` (`docs.openrouterApiKey`, Settings → Plugins → Documents) | secret | — | feeds the Documents tab's AI structuring; the ONLY source — the webview never reads the environment, so until it is set the AI button toasts where to set it |
| `google-flow-nodes` | `baseUrl` | string | `http://127.0.0.1:8001` | where the FlowPilot service listens |
| `google-flow-nodes` | `projectId` | string | `""` | pin every generation to one Google Flow project; blank = the project FlowPilot has open |
| `google-flow-nodes` | `concurrency` | number | `2` | how many Run clicks are in flight at once (clamped to 1…6) |
| `google-flow-nodes` | `testMode` | boolean, **dangerous when `false`** | `true` | ON forces the free tier; OFF spends real credits — the confirm word is `SPEND` |
| `python-models` | `model` | enum `auto` / `large-v3` / `large-v3-turbo` / `medium` / `small` / `base` | `auto` | the default Whisper model for new Transcribe cards (a card's own setting overrides it) |
| `python-models` | `separateVocals` | enum `auto` / `on` / `off` | `auto` | whether Demucs separates the vocals before transcribing |
| `replay` | `sourcePath` | string | `""` | the recorded kit folder whose pictures and clips the replay provider hands back; empty = it has nothing to answer with |
| `replay` | `creditsPerVideo` | number | `10` | what one replayed video counts in the spend records — simulated, nothing is charged |
| `replay` | `creditsPerImage` | number | `0` | what one replayed picture counts in the spend records — simulated, nothing is charged |

The other core plugins declare no settings. An installed plugin's settings appear on its own card the same way.

## The Settings tab's cards

The tab renders the registered settings SECTIONS (`src/kernel/registry/settingsSections.ts`) as a sticky section list plus one card per section; the tab draws each card's title, the section component draws only the body. In order:

| Order | Card | Registered by |
| --- | --- | --- |
| 10 / 20 | Left extra words / Right extra words | the Documents slice (`src/docs/settingsSections.tsx`) |
| 30 | Shortcuts | the shortcuts slice — every key grouped by the key SURFACE it works in (the canvas, the canvas tab, the Studio timeline and the strip under the canvas, the Library preview, every tab, everywhere; built from the registered tables, `src/shortcuts/shortcutGroups.ts`): a rebindable key (core or a plugin's `ctx.keys.register`) is an editable field, a fixed key is printed, and a group whose table puts two keys on one combo warns (only the first would run there) |
| 34 | Interface | `src/shell/InterfaceSettings.tsx` (`kernel.uiScale`, `kernel.inspectorPlayback`) |
| 35 | Dock items | `src/canvas/dockSettings.tsx` (`kernel.dockItems`) |
| 36 | Canvas navigation | `src/canvas/navSettings.tsx` (`kernel.canvasInput`, `kernel.smoothZoom`, `kernel.zoomSpeed`) |
| 40 | Library hygiene | the Library plugin |
| 45 | Generation engine | the `google-flow-nodes` plugin (the engine switch only — the four settings render on the Plugins card) |
| 50 | Plugins | the Settings plugin — every plugin's status and its generated settings form, secrets masked; the install / consent / switch buttons |
| 55 | Agent | the Settings plugin — the gateway's port, token and "Check gateway" (see [agent-gateway.md](agent-gateway.md)) |
| 60 | Theme | the Settings plugin — the theme picker |
| 90 | Danger zone | the Settings plugin — the factory reset (two confirms, then `settings.factoryReset`) and the separate secrets reset |

## Canvas navigation

The **Canvas navigation** card chooses how the canvas reads your scrolling — one setting, `kernel.canvasInput`:

| Value | What the canvas does |
| --- | --- |
| `auto` (default) | **Figma's controls**: scrolling pans, Ctrl + wheel and a pinch zoom — whatever the device. The card also shows what the wheel events look like (whole ±100 / ±120 notches read as a mouse, small fractional two-axis deltas as a trackpad), but that guess is a LABEL only: it never changes what scrolling does. |
| `mouse` | the plain wheel zooms (the explicit choice for wheel-zoom fans); Shift + wheel pans sideways; drag with the middle or right button, or hold Space, to pan |
| `trackpad` | the same as `auto` |

Ctrl + wheel zooms in every mode; double-click on the empty canvas never zooms (a card's double-click opens the Inspector). The device classifier lives in `src/canvas/canvasInput.ts` (`classifyWheel`, pure and tested) and the card writes through `settings.set`, so an agent can switch it too.

ONE listener owns every wheel and pinch over the canvas (`src/canvas/useGestures.ts`; the rules are pure in `src/canvas/gestures.ts`): a scroll pans, Shift + scroll pans sideways, Ctrl / Cmd + scroll and a pinch zoom about the cursor (in `mouse` mode the plain wheel zooms). Space + drag, the middle or right button drag, and the Hand tool pan. Keys: `+` / `-` (or with Ctrl) zoom, Shift + 0 = 100 %, Shift + 1 = fit, Shift + 2 = zoom to selection, Ctrl + 0 = 100 %, F = fit, Z = the zoom tool (click = in, Alt + click = out, drag = zoom to the box), arrows nudge the selection 1 px (Shift: 10 px).

Two more settings sit under the same card:

| Setting | What it does |
| --- | --- |
| `kernel.smoothZoom` (default on) | the view eases toward each zoom over ~200 ms, timed by the CLOCK (`1 − e^(−dt/τ)` per frame), so a 30 Hz laptop and a 120 Hz desktop draw the same curve; off = every step lands at once — the choice for a slow computer |
| `kernel.zoomSpeed` (slow / normal / fast) | how much one notch or pinch step changes the zoom |

**A Windows limitation the card states.** On a precision touchpad, two-finger panning locks to one axis and a flick carries on for a moment before the other axis answers. The WebView's engine (Chromium) hands touchpad gestures to Windows DirectManipulation with axis rails and inertia hard-wired, so the page only ever receives one-axis wheel events; Chrome, Edge and the Figma desktop app behave the same on Windows. Space + drag and the middle button pan freely.

The card also shows the **last gesture the canvas saw** (`pinch ×1.08 (dx 0, dy −7.3, ctrl; trackpad)`): when a laptop's pinch never appears there, the system never delivered it — the first thing to report. On Windows `zoomHotkeysEnabled` is ON in `tauri.conf.json` because WebView2 swallows touchpad pinches when its pinch zoom is off; `installZoomGuard()` (`src/canvas/useGestures.ts`) prevents every Ctrl + wheel the canvas does not use, and the key router (`src/shortcuts/router.ts`, step C2) prevents Ctrl + = + - _ 0 while still routing them to the zoom they mean, so the UI never zooms by accident.

## Interface scale

The **Interface** card has one radio row, `kernel.uiScale` (100 / 125 / 150 / 175 / 200 %): how large the whole app is drawn — text, icons, panels, the Terminal, the debug HUD. `src/shell/uiScale.ts` applies it as the WebView's own zoom in the Tauri app (`Webview.setZoom`, capability `core:webview:allow-set-webview-zoom`) and as CSS zoom in a browser; the canvas's own zoom is untouched, and the zoom guard still keeps the wheel from changing it. `armUiScale()` runs right after the settings load in `initApp`. A 4K screen wants 150 % or more.

Below it, **Inspector playback** is one radio row, `kernel.inspectorPlayback`: `play` (the default — "the Inspector is the player": a selected video plays and loops inside its trim) or `still` (nothing starts by itself; the poster shows until a click on the preview). `src/media/inspectorPlayback.ts` reads it (`useInspectorPlayback`, re-rendering only on `settings.changed`); the Inspector hands MediaView `inspectorAutoPlay(mode)`. Either way playback costs no per-frame React render and no store write — the playhead is the Inspector clock — and it pauses while the window is hidden.

## Dock items

The **Dock items** card lists every node-type button the bottom dock can show (the manifests declare them — [node-types.md](node-types.md), `ui.dock`): a Show checkbox and up / down arrows per button, and "Reset to the declared layout". It edits ONE setting, `kernel.dockItems` (JSON `{ hidden, order }` of node type ids), through `settings.set` — the same door an agent uses. A hand-edited value that is not JSON is ignored. The cursor tools (Select, Hand, Zoom) are not listed: they live in the zoom pill, which always stays.

## The provider section (a money path)

The four provider values live under the **google-flow-nodes plugin's own namespace** (`google-flow-nodes.baseUrl` / `.projectId` / `.concurrency` / `.testMode`, declared in its manifest; the Plugins card renders the plugin's generated form, and the separate Settings → Generation engine section holds only the ENGINE switch — the form is drawn once, never twice). The plugin's activation applies them to its runtime config before any job can run and re-applies on every change.

A store written by an older build may still hold the same four values under `kernel.flowBaseUrl` / `flowProjectId` / `flowConcurrency` / `flowTestMode`. Activation copies each one into the plugin's namespace ONLY when the new key has never been written (`carryOverLegacyFlowSettings`, reading both sides with `settingsService.rawStored` — the raw read, because the old namespace has no registered specs). A stored `flowTestMode: false` is deliberately NOT copied: spending never re-arms silently; `SPEND` is typed once.

Turning **test mode OFF** is dangerous: the warning names the credits, only the Settings tab may set the dangerous value (for a program the word is a lookup, not a decision), and the engine switch (`engine.setMode`) demands the provider's confirm word when switching to `flow` while test mode is off — supplied through the gen-kit runtime seam, so core never reads provider config directly (I15).

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| One declared list drives the form, the storage, the read API and the error | A plugin cannot draw a wrong form or invent a store; the CONFIG_MISSING detail can name the exact Settings path | Hand-written forms per plugin |
| Secrets live in a `SecretStore` — the OS keychain inside Tauri, a warned IndexedDB fallback elsewhere — and the kernel reads one only inside `require` | A secret in a normal store is one export away from a leak; the browser demo still needs to work, so the fallback warns on every field | Secrets in the settings store; refusing to run without a keychain |
| `settings.get` answers `undefined` for a secret and `describe` says only set / unset | No read path other than `require` may hand out a secret | Returning the value to the UI |
| `secrets.set` is UI-only and its parameter is named `secret` | The action log masks keys named `secret` as `<secret>`; an agent never sets a key | An agent-visible secrets command |
| The hub refuses a string under a secret-named key (`BAD_PAYLOAD`); `settings.changed` carries the key only | C30: a value may be a secret; an event payload is logged | Trusting emitters |
| A `dangerous` value needs a typed confirm word AND a human (`source: "ui"`) | For a program the word is a lookup, not a decision; a money path must be a person's choice | Letting an agent pass the word |
| A provider's money-path settings live under ITS plugin id | Nothing provider-specific exists outside the provider's folder (I15); a second provider brings its own | Provider settings on the kernel pseudo-plugin |
| An older store's `kernel.flow*` values are copied once, copy-if-absent, never `testMode: false` | Users keep their URL and project id; copying an "off" test mode would re-arm spending without the confirm word | Copying all four blindly; dropping them |
| The Documents secret is the ONLY source for the OpenRouter key — no environment fallback | The webview must never read the environment, so no plugin can either | An `OPENROUTER_API_KEY` fallback |
| Specs are registered when the plugin registers, before activation | A disabled plugin's form shows, so it can be configured before it runs | Registering in `activate` |
| The factory reset is a command with a confirm word and keeps secrets; the secrets reset is a separate command with its own word | A reset must land in the action log and be reachable by a test; a user wiping projects rarely wants to lose API keys | An inline onClick; one reset for everything |
| `kernel.canvasInput` defaults to `auto`, where scrolling pans on every device; only the explicit `mouse` choice makes a plain wheel zoom; the device guess is a label | A laptop must work without a setting; a wrong guess once turned every pan into a zoom | Making the guess decide; trackpad by default |
| The zoom eases by the CLOCK (`kernel.smoothZoom`), with `kernel.zoomSpeed` for the step | The same curve on a 30 Hz laptop and a 120 Hz desktop; a slow computer can switch it off | Easing by frame count |
| The Windows one-axis touchpad pan is documented, not worked around | DirectManipulation's rails are Windows' own; Chrome, Edge and Figma behave the same; the real fix is raw HID input in Rust (declined) | A raw-input reader |
| `zoomHotkeysEnabled` stays ON; `installZoomGuard()` (the wheel) and the key router's step C2 (the keys) block browser zoom | WebView2 swallows touchpad pinches otherwise; the guard keeps Ctrl + wheel from zooming the UI, the router keeps Ctrl + = / − / 0 for the app's own zoom | Turning either off alone; a second key listener for the chords |
| The interface scale is a setting (`kernel.uiScale`) applied as the WebView's own zoom | A 4K screen at 100 % is unreadable; the WebView zoom scales everything together while the canvas's own zoom stays | Per-panel font settings; CSS `zoom` on the root in Tauri |
| The Inspector's autoplay is a setting (`kernel.inspectorPlayback`, default `play`) | The owner wants the Inspector to be the player (select = play and loop), and a playing Inspector costs one number per video frame; `still` is there for anyone who wants idle to mean idle | Removing autoplay; a per-card switch |
| The dock layout is ONE kernel setting edited through `settings.set` | The Settings tab and an agent share the door; no new command | A `dock.configure` command; per-item settings |
| Switched-off core plugins persist in `kernel.disabledCorePlugins`, applied before activation | A switched-off plugin must not run a session; a stale id is ignored | A localStorage flag |
| The Settings tab is a sticky section list + one card per section, the tab draws the titles, forms bounded to 560 px | One shared frame instead of a stack of mismatched blocks | A per-section restyle |
| `settings.changed` narrates the key only in the Terminal | A value may be a secret; a large value is unreadable in a log line | Logging values |

## Where things are enforced

`tests/settingsService.test.ts`, `tests/flowSettings.test.ts`, `tests/secretsTauri.test.ts`, `tests/pluginSettings.test.ts`, `tests/corePluginSwitch.test.ts`; the `settings` and `secrets` stores of the kernel database (`KERNEL_DB_VERSION` 5 in `src/kernel/services/kernelDb.ts`) are checked by `tests/settingsService.test.ts`.
