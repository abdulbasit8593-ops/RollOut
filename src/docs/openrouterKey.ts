/**
 * Where the OpenRouter key comes from (Phase 7, P7.2.5, C30): the declared
 * secret `docs.openrouterApiKey` FIRST (Settings → Plugins → Documents), and
 * — only while that is unset — the OPENROUTER_API_KEY environment variable
 * through the allow-listed Rust `env_var` command, so nobody who only set the
 * variable loses the feature. The env fallback goes away in Phase 8.
 */
import { settingsService } from "../kernel/services/settings";
import { isTauri } from "../platform/platform";

export const OPENROUTER_SETTING = { pluginId: "docs", key: "openrouterApiKey" } as const;

async function tauriEnv(name: string): Promise<string | null> {
  if (!isTauri) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  return (await invoke<string | null>("env_var", { name })) ?? null;
}

export interface ResolvedKey {
  key: string | null;
  source: "secret" | "env" | null;
}

export async function resolveOpenRouterKey(readEnv: (name: string) => Promise<string | null> = tauriEnv): Promise<ResolvedKey> {
  try {
    if (settingsService.has(OPENROUTER_SETTING.pluginId, OPENROUTER_SETTING.key)) {
      return { key: settingsService.require<string>(OPENROUTER_SETTING.pluginId, OPENROUTER_SETTING.key), source: "secret" };
    }
  } catch {
    /* not registered (tests) — fall through to the environment */
  }
  let env: string | null = null;
  try {
    env = await readEnv("OPENROUTER_API_KEY");
  } catch {
    env = null;
  }
  return env ? { key: env, source: "env" } : { key: null, source: null };
}
