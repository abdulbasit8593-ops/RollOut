/**
 * Phase 7, Task 11 (approved 2026-08-30) — the Tauri keychain adapter maps to
 * the four secret_* commands with `bcv/<pluginId>` services and reports
 * secure=true; the OpenRouter key resolves from the declared secret first and
 * the allow-listed environment variable only while the secret is unset.
 */
import { describe, expect, it } from "vitest";
import { createMemorySecretStore, createTauriSecretStore } from "../src/kernel/services/secrets";
import { createMemorySettingsPersistence, createSettingsService, settingsService } from "../src/kernel/services/settings";
import { resolveOpenRouterKey } from "../src/docs/openrouterKey";

describe("the Tauri secret store", () => {
  it("routes has/get/set/delete to secret_* with the service and key; get maps null to null; keys() is empty by design", async () => {
    const calls: { cmd: string; args?: Record<string, unknown> }[] = [];
    const answers: Record<string, unknown> = { secret_has: true, secret_get: "sk-1", secret_set: undefined, secret_delete: undefined };
    const store = createTauriSecretStore(async (cmd, args) => {
      calls.push({ cmd, args });
      return answers[cmd] as never;
    });
    expect(store.secure).toBe(true);
    expect(await store.has("bcv/weather", "apiKey")).toBe(true);
    expect(await store.get("bcv/weather", "apiKey")).toBe("sk-1");
    await store.set("bcv/weather", "apiKey", "sk-2");
    await store.delete("bcv/weather", "apiKey");
    answers.secret_get = null;
    expect(await store.get("bcv/weather", "apiKey")).toBeNull();
    expect(await store.keys("bcv/weather")).toEqual([]);
    expect(calls).toEqual([
      { cmd: "secret_has", args: { service: "bcv/weather", key: "apiKey" } },
      { cmd: "secret_get", args: { service: "bcv/weather", key: "apiKey" } },
      { cmd: "secret_set", args: { service: "bcv/weather", key: "apiKey", value: "sk-2" } },
      { cmd: "secret_delete", args: { service: "bcv/weather", key: "apiKey" } },
      { cmd: "secret_get", args: { service: "bcv/weather", key: "apiKey" } },
    ]);
  });

  it("the settings service over the keychain adapter: set → secret_set under bcv/<pluginId>; require reads the cache; clearAll walks the specs (no enumeration needed)", async () => {
    const vault = new Map<string, string>();
    const svc = createSettingsService({
      persistence: createMemorySettingsPersistence(),
      secrets: createTauriSecretStore(async (cmd, args) => {
        const k = `${args!.service}/${args!.key}`;
        if (cmd === "secret_set") vault.set(k, args!.value as string);
        if (cmd === "secret_get") return (vault.get(k) ?? null) as never;
        if (cmd === "secret_has") return vault.has(k) as never;
        if (cmd === "secret_delete") vault.delete(k);
        return undefined as never;
      }),
    });
    svc.registerSettings("weather", "Weather", [{ key: "apiKey", type: "secret", label: "API key", description: "x" }]);
    await svc.load();
    await svc.set("weather", "apiKey", "sk-live");
    expect([...vault.keys()]).toEqual(["bcv/weather/apiKey"]);
    expect(svc.require("weather", "apiKey")).toBe("sk-live");
    expect(svc.isSecure()).toBe(true);
    await svc.clearAll({ secrets: true });
    expect(vault.size).toBe(0);
    expect(svc.has("weather", "apiKey")).toBe(false);
  });
});

describe("the OpenRouter key (P7.2.5)", () => {
  it("the declared secret wins; the environment variable is the fallback only while it is unset; neither → null", async () => {
    settingsService.reset();
    settingsService.configure({ persistence: createMemorySettingsPersistence(), secrets: createMemorySecretStore() });
    settingsService.registerSettings("docs", "Documents", [{ key: "openrouterApiKey", type: "secret", label: "OpenRouter API key", description: "x" }]);
    await settingsService.load();
    const env = async (name: string) => (name === "OPENROUTER_API_KEY" ? "env-key" : null);
    expect(await resolveOpenRouterKey(env)).toEqual({ key: "env-key", source: "env" });
    expect(await resolveOpenRouterKey(async () => null)).toEqual({ key: null, source: null });
    await settingsService.set("docs", "openrouterApiKey", "secret-key");
    expect(await resolveOpenRouterKey(env)).toEqual({ key: "secret-key", source: "secret" });
    expect(await resolveOpenRouterKey(async () => { throw new Error("no tauri"); })).toEqual({ key: "secret-key", source: "secret" });
  });
});
