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

settingsService.configure({
  persistence: createIdbSettingsPersistence(),
  secrets: createIdbFallbackSecretStore(),
  emit: (name, payload) => void eventHub.emit(name, payload),
});

export { settingsService };
