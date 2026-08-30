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
import { FLOW_SETTINGS, applyFlowSettings, watchFlowSettings } from "../gen/flow/flowSettings";

settingsService.configure({
  persistence: createIdbSettingsPersistence(),
  secrets: createIdbFallbackSecretStore(),
  emit: (name, payload) => void eventHub.emit(name, payload),
});

// the app's own settings ("kernel" is the pseudo-plugin): the theme now, the FlowPilot section in Task 10
settingsService.registerSettings("kernel", "B-Roll Canvas", [
  { key: "theme", type: "string", label: "Theme", description: "The active theme id (Settings → Theme; theme.list shows them). Unset = the default green-black theme.", default: "default" },
  ...FLOW_SETTINGS,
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
