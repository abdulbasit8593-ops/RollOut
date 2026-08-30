/**
 * Where the OpenRouter key comes from (Phase 7 → Phase 8, C30): ONLY the
 * declared secret `docs.openrouterApiKey` (Settings → Plugins → Documents).
 * The OPENROUTER_API_KEY environment fallback and the Rust `env_var` command
 * were removed in Phase 8 (Q3) — the webview no longer reads the environment
 * at all, so no plugin can either.
 */
import { settingsService } from "../kernel/services/settings";

export const OPENROUTER_SETTING = { pluginId: "docs", key: "openrouterApiKey" } as const;

export interface ResolvedKey {
  key: string | null;
  source: "secret" | null;
}

export async function resolveOpenRouterKey(): Promise<ResolvedKey> {
  try {
    if (settingsService.has(OPENROUTER_SETTING.pluginId, OPENROUTER_SETTING.key)) {
      return { key: settingsService.require<string>(OPENROUTER_SETTING.pluginId, OPENROUTER_SETTING.key), source: "secret" };
    }
  } catch {
    /* the spec is not registered (tests) — treated as unset */
  }
  return { key: null, source: null };
}
