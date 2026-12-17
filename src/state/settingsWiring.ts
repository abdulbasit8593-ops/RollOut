/**
 * App-side wiring of the kernel settings service (Phase 7, P7.2): the
 * IndexedDB persistence, the secret store, and the hub for `settings.changed`.
 * Imported by the controller before boot; the Tauri keychain adapter is chosen
 * here when the app runs inside Tauri (Task 11), the IndexedDB fallback
 * otherwise — every secret field warns while the fallback is active.
 */
import { eventHub } from "../kernel/events/hub";
import { settingsService } from "../kernel/services/settings";
import { createIdbFallbackSecretStore, createIdbSettingsPersistence } from "../kernel/services/settingsIdb";
import { createTauriSecretStore } from "../kernel/services/secrets";
import { SOLE_ACCOUNTS_SETTING } from "../kernel/spend/ledger";
import { isTauri } from "../platform/platform";
import { invoke } from "@tauri-apps/api/core";

settingsService.configure({
  persistence: createIdbSettingsPersistence(),
  // inside Tauri the OS keychain (Windows Credential Manager, Task 11); in the browser the unencrypted fallback that warns
  secrets: isTauri ? createTauriSecretStore((cmd, args) => invoke(cmd, args)) : createIdbFallbackSecretStore(),
  emit: (name, payload) => void eventHub.emit(name, payload),
});

// the app's own settings ("kernel" is the pseudo-plugin)
settingsService.registerSettings("kernel", "B-Roll Canvas", [
  { key: "theme", type: "string", label: "Theme", description: "The active theme id (Settings → Theme; theme.list shows them). Unset = the default Graphite theme.", default: "default" },
  {
    key: "workerHash",
    type: "boolean",
    label: "Fingerprint files with the worker process",
    description:
      "ON: library scans hash files in the separate media-worker process (visible in Activity → Workers; a crash falls back mid-scan). OFF, or no worker available: the app hashes in the page as before. The digests are byte-identical either way (Phase 11).",
    default: true,
  },
  // FP1-1: the four provider settings moved to the google-flow-nodes plugin
  // (its activation carries stored kernel.flow* values over, copy-if-absent)
  // FP1-5: the bottom dock's user layout — JSON { hidden: [typeIds], order: [typeIds] } (Settings → Dock items)
  {
    key: "dockItems",
    type: "string",
    label: "Dock items",
    description: "Which node-type buttons the bottom dock shows and in what order, as JSON { hidden: [...], order: [...] } of node type ids. Unset = every declared item in its declared order. Edit it in Settings → Dock items.",
    default: "",
  },
  // FP2-3: how the canvas reads scrolling (Settings → Canvas navigation)
  {
    key: "canvasInput",
    type: "enum",
    label: "Canvas input device",
    description: "auto (default) and trackpad: scrolling pans, Ctrl + wheel and a pinch zoom (Figma's controls, whatever the device); mouse: the plain wheel zooms. The device guess shown in Settings is a label only.",
    options: ["auto", "mouse", "trackpad"],
    default: "auto",
  },
  // 2026-09-16 (Figma controls): the feel of the zoom (Settings → Canvas navigation)
  {
    key: "smoothZoom",
    type: "boolean",
    label: "Smooth zoom",
    description: "ON (default): the view eases toward each zoom over about 200 ms, timed by the clock so every machine draws the same curve. OFF: each wheel notch or pinch step lands at once — the choice for a slow computer or a preference for a crisp feel.",
    default: true,
  },
  {
    key: "zoomSpeed",
    type: "enum",
    label: "Zoom speed",
    description: "How much one wheel notch or pinch changes the zoom: slow, normal (default), fast.",
    options: ["slow", "normal", "fast"],
    default: "normal",
  },
  // 2026-09-20: the interface scale (Settings → Interface)
  {
    key: "uiScale",
    type: "enum",
    label: "Interface scale",
    description: "How large the whole interface is drawn, in percent (100 = as designed; 150 or more for a 4K screen). The WebView's own zoom in the app; the canvas's zoom is untouched.",
    options: ["100", "125", "150", "175", "200"],
    default: "100",
  },
  // the Inspector's playback (Settings → Interface): play = select plays and loops a video (today's behaviour), still = the poster until a click
  {
    key: "inspectorPlayback",
    type: "enum",
    label: "Inspector playback",
    description: "play (default): selecting a video plays it in the Inspector and loops it inside its trim window. still: the poster shows until you click the preview. Either way the playback writes no store per frame, and it pauses while the window is hidden.",
    options: ["play", "still"],
    default: "play",
  },
  // the money ledger (src/kernel/spend/ledger.ts): the providers whose account this app alone spends from — only for
  // them does spend.reconcile compare the provider's balance with the ledger (default: none)
  SOLE_ACCOUNTS_SETTING,
  {
    key: "disabledCorePlugins",
    type: "string",
    label: "Switched-off core plugins",
    description: "Comma-separated ids of bundled plugins switched off in Settings → Plugins — they register but never activate (their nodes become placeholders on the canvas). Unset = every core plugin runs.",
    default: "",
  },
  {
    key: "retiredCorePlugins",
    type: "string",
    hidden: true,
    label: "Retired core plugins",
    description: "Bookkeeping, leave it alone: ids of core plugins already switched off once by default (the tab plan retires Prompts). It lets a plugin you switch back on stay on at every later start.",
    default: "",
  },
]);

// the Brief tab's slice's one secret (P7.2.5, env fallback removed in Phase 8/Q3): the OpenRouter key used by "AI structure"
settingsService.registerSettings("docs", "Brief", [
  { key: "openrouterApiKey", type: "secret", label: "OpenRouter API key", description: "Used by the Brief tab's AI structuring (openai/gpt-4o-mini through openrouter.ai). Unset: the button toasts where to set it." },
]);

/** Boot: read the store. (The provider values are applied by the
 *  google-flow-nodes plugin's activation — before any job can run, since
 *  plugins activate before the app step.) */
export async function loadSettingsAndApply(): Promise<void> {
  await settingsService.load();
}

export { settingsService };
