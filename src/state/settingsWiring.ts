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
import { isTauri } from "../platform/platform";
import { invoke } from "@tauri-apps/api/core";
import { FLOW_SETTINGS, applyFlowSettings, watchFlowSettings } from "../gen/flow/flowSettings";

settingsService.configure({
  persistence: createIdbSettingsPersistence(),
  // inside Tauri the OS keychain (Windows Credential Manager, Task 11); in the browser the unencrypted fallback that warns
  secrets: isTauri ? createTauriSecretStore((cmd, args) => invoke(cmd, args)) : createIdbFallbackSecretStore(),
  emit: (name, payload) => void eventHub.emit(name, payload),
});

// the app's own settings ("kernel" is the pseudo-plugin): the theme now, the FlowPilot section in Task 10
settingsService.registerSettings("kernel", "B-Roll Canvas", [
  { key: "theme", type: "string", label: "Theme", description: "The active theme id (Settings → Theme; theme.list shows them). Unset = the default green-black theme.", default: "default" },
  ...FLOW_SETTINGS,
]);

// the Documents slice's one secret (P7.2.5): the OpenRouter key used by "AI structure" — until it is set, the
// allow-listed OPENROUTER_API_KEY environment variable still works (src/docs/openrouterKey.ts)
settingsService.registerSettings("docs", "Documents", [
  { key: "openrouterApiKey", type: "secret", label: "OpenRouter API key", description: "Used by the Documents tab's AI structuring (openai/gpt-4o-mini through openrouter.ai). Unset: the OPENROUTER_API_KEY environment variable is tried, then the button toasts where to set it." },
]);

let watching = false;
/** Boot: read the store, push the FlowPilot values into flowConfig BEFORE any job can run, and keep them applied. */
export async function loadSettingsAndApply(): Promise<void> {
  await settingsService.load();
  applyFlowSettings();
  if (!watching) {
    watching = true;
    watchFlowSettings();
  }
}

export { settingsService };
