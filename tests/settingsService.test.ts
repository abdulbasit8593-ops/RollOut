/**
 * Phase 7, P7.2 — declarative settings + secrets: specs drive validation,
 * storage and the canonical CONFIG_MISSING error; a secret value never leaves
 * the store except through require(); the kernel database gains v2 stores.
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { createEventHub } from "../src/kernel/events/hub";
import { KERNEL_DB_VERSION, KERNEL_STORES, upgradeKernelDb, openKernelDb, closeKernelDb } from "../src/kernel/services/kernelDb";
import { createMemorySecretStore } from "../src/kernel/services/secrets";
import { createMemorySettingsPersistence, createSettingsService, settingsService } from "../src/kernel/services/settings";
import { createIdbFallbackSecretStore, createIdbSettingsPersistence } from "../src/kernel/services/settingsIdb";
import type { SettingSpec } from "../src/kernel/protocol/manifests";
import { summarizeParams } from "../src/kernel/commands/actionLog";

const WEATHER: SettingSpec[] = [
  { key: "city", type: "string", label: "City", description: "Default city", default: "Lahore" },
  { key: "count", type: "number", label: "Count", description: "How many" },
  { key: "fast", type: "boolean", label: "Fast", description: "Use the fast model", default: false },
  { key: "units", type: "enum", label: "Units", description: "C or F", options: ["metric", "imperial"], default: "metric" },
  { key: "apiKey", type: "secret", label: "API key", description: "OpenWeather key", required: true },
];

function fresh() {
  const hub = createEventHub({ guardPayloads: true });
  const events: { name: string; payload: unknown }[] = [];
  hub.on("*", (e) => events.push({ name: e.name, payload: e.payload }));
  const persistence = createMemorySettingsPersistence();
  const secrets = createMemorySecretStore();
  const svc = createSettingsService({ persistence, secrets, emit: (n, p) => void hub.emit(n, p) });
  svc.registerSettings("weather", "Weather", WEATHER);
  svc.registerSettings("other", "Other", [{ key: "name", type: "string", label: "Name", description: "x" }]);
  return { svc, events, persistence, secrets };
}

describe("settings service (P7.2, J5)", () => {
  it("Phase 8: unregisterSettings hides the form; clearPlugin deletes the values and, only when asked, the secrets", async () => {
    const { svc, persistence, secrets } = fresh();
    await svc.load();
    await svc.set("weather", "count", 7);
    await svc.set("weather", "apiKey", "sk-1");
    await svc.set("other", "name", "keep");
    await svc.clearPlugin("weather", { secrets: false });
    expect(svc.get("weather", "city")).toBe("Lahore"); // back to the default
    expect(svc.get("weather", "count")).toBeUndefined();
    expect(await persistence.load()).toEqual({ "other.name": "keep" });
    expect(svc.has("weather", "apiKey")).toBe(true); // the secret survived — uninstall asks first
    expect(svc.require("weather", "apiKey")).toBe("sk-1");
    await svc.clearPlugin("weather", { secrets: true });
    expect(svc.has("weather", "apiKey")).toBe(false);
    expect(await secrets.get("bcv/weather", "apiKey")).toBeNull();
    expect(svc.get("other", "name")).toBe("keep");
    svc.unregisterSettings("weather");
    expect(svc.describe().map((d) => d.pluginId)).toEqual(["other"]);
    expect(() => svc.get("weather", "city")).toThrowError(expect.objectContaining({ code: "NOT_FOUND" }));
  });

  it("defaults, validation by spec, persistence, and settings.changed without the value", async () => {
    const { svc, events, persistence } = fresh();
    await svc.load();
    expect(svc.get("weather", "city")).toBe("Lahore");
    expect(svc.get("weather", "count")).toBeUndefined();
    expect(svc.has("weather", "city")).toBe(true);
    expect(svc.has("weather", "count")).toBe(false);
    await expect(svc.set("weather", "count", "x")).rejects.toMatchObject({ code: "BAD_PARAMS" });
    await expect(svc.set("weather", "units", "kelvin")).rejects.toMatchObject({ code: "BAD_PARAMS" });
    await expect(svc.set("weather", "fast", 1)).rejects.toMatchObject({ code: "BAD_PARAMS" });
    await expect(svc.set("weather", "nope", 1)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await svc.set("weather", "count", 3);
    await svc.set("weather", "units", "imperial");
    expect(await persistence.load()).toEqual({ "weather.count": 3, "weather.units": "imperial" });
    await new Promise((r) => setTimeout(r, 0));
    expect(events.filter((e) => e.name === "settings.changed").map((e) => e.payload)).toEqual([{ pluginId: "weather", key: "count" }, { pluginId: "weather", key: "units" }]);
    // a fresh service over the same persistence sees the stored values
    const again = createSettingsService({ persistence, secrets: createMemorySecretStore() });
    again.registerSettings("weather", "Weather", WEATHER);
    await again.load();
    expect(again.get("weather", "count")).toBe(3);
  });

  it("require: the canonical CONFIG_MISSING names the Settings path and the key, never a value", async () => {
    const { svc } = fresh();
    await svc.load();
    expect(() => svc.require("weather", "apiKey")).toThrowError(
      expect.objectContaining({
        code: "CONFIG_MISSING",
        message: 'Weather needs "API key" to be set.',
        detail: "Set it in Settings → Plugins → Weather → API key. The node cannot run without it. (setting: weather.apiKey)",
      }),
    );
    expect(() => svc.require("weather", "count")).toThrowError(expect.objectContaining({ code: "CONFIG_MISSING" }));
    expect(svc.require("weather", "city")).toBe("Lahore"); // a default satisfies require
    await svc.set("weather", "apiKey", "sk-live-123");
    expect(svc.require("weather", "apiKey")).toBe("sk-live-123");
  });

  it("secrets: set goes to the secret store, get answers undefined, describe says only set/unset, clearSecret and clearAll", async () => {
    const { svc, secrets, events } = fresh();
    await svc.load();
    await svc.set("weather", "apiKey", "sk-live-123");
    expect(await secrets.get("bcv/weather", "apiKey")).toBe("sk-live-123");
    expect(svc.get("weather", "apiKey")).toBeUndefined();
    expect(svc.has("weather", "apiKey")).toBe(true);
    const d = svc.describe("weather")[0];
    expect(d.values).toEqual({ city: "Lahore", count: undefined, fast: false, units: "metric" });
    expect(d.secretsSet).toEqual({ apiKey: true });
    expect(JSON.stringify(d)).not.toContain("sk-live");
    await new Promise((r) => setTimeout(r, 0));
    expect(JSON.stringify(events)).not.toContain("sk-live");
    await svc.clearSecret("weather", "apiKey");
    expect(svc.has("weather", "apiKey")).toBe(false);
    await svc.set("weather", "apiKey", "k2");
    await svc.set("weather", "count", 9);
    await svc.clearAll({ secrets: false });
    expect(svc.get("weather", "count")).toBeUndefined();
    expect(svc.has("weather", "apiKey")).toBe(true); // secrets survive a values-only reset
    await svc.clearAll({ secrets: true });
    expect(svc.has("weather", "apiKey")).toBe(false);
    expect(await secrets.get("bcv/weather", "apiKey")).toBeNull();
  });

  it("a plugin registered AFTER load hydrates its secrets on the next load()", async () => {
    const { svc, secrets } = fresh();
    await secrets.set("bcv/late", "token", "t-1");
    await svc.load();
    svc.registerSettings("late", "Late", [{ key: "token", type: "secret", label: "Token", description: "x" }]);
    await svc.load(); // awaits the pending hydration
    expect(svc.require("late", "token")).toBe("t-1");
  });

  it("review round: a secret store that throws never rejects load() (the secret reads as unset) and never leaves an unhandled rejection", async () => {
    const broken = { ...createMemorySecretStore(), get: async () => { throw new Error("Platform failure: Credential Manager"); } };
    const svc = createSettingsService({ persistence: createMemorySettingsPersistence(), secrets: broken });
    svc.registerSettings("weather", "Weather", WEATHER);
    await expect(svc.load()).resolves.toBeUndefined();
    expect(svc.has("weather", "apiKey")).toBe(false);
    svc.registerSettings("late", "Late", [{ key: "token", type: "secret", label: "Token", description: "x" }]); // after load: hydrates in the background
    await expect(svc.load()).resolves.toBeUndefined();
    expect(() => svc.require("late", "token")).toThrowError(expect.objectContaining({ code: "CONFIG_MISSING" }));
  });

  it("review round: withSecretsPreserved writes the cached secrets back after a reset that wiped the fallback store", async () => {
    const secrets = createMemorySecretStore();
    const svc = createSettingsService({ persistence: createMemorySettingsPersistence(), secrets });
    svc.registerSettings("weather", "Weather", WEATHER);
    await svc.load();
    await svc.set("weather", "apiKey", "sk-keep");
    const r = await svc.withSecretsPreserved(async () => {
      await secrets.delete("bcv/weather", "apiKey"); // what deleting broll-kernel does to the fallback store
      return "reset-done";
    });
    expect(r).toBe("reset-done");
    expect(await secrets.get("bcv/weather", "apiKey")).toBe("sk-keep");
    expect(svc.require("weather", "apiKey")).toBe("sk-keep");
  });

  it("the action log masks secret-looking params (C30)", () => {
    expect(summarizeParams({ pluginId: "weather", key: "apiKey", secret: "sk-live", nested: { token: "abc", n: 1 } })).toEqual({ pluginId: "weather", key: "apiKey", secret: "<secret>", nested: { token: "<secret>", n: 1 } });
  });
});

describe("the IndexedDB adapters + the kernel database v2", () => {
  beforeEach(async () => {
    await closeKernelDb();
  });

  it("KERNEL_DB_VERSION is 6 with settings + secrets + plugins + recipes + the history stores + the ledger; the upgrade is idempotent", async () => {
    expect(KERNEL_DB_VERSION).toBe(6); // Phase 12 added runHistory + actionHistory + runKeys; the harness the ledger
    expect(KERNEL_STORES).toMatchObject({
      probeCache: "probeCache", settings: "settings", secrets: "secrets", plugins: "plugins", recipes: "recipes",
      runHistory: "runHistory", actionHistory: "actionHistory", runKeys: "runKeys",
    });
    const made: string[] = [];
    upgradeKernelDb({ objectStoreNames: { contains: (n) => n === "probeCache" }, createObjectStore: (n) => made.push(n as string) }, 1);
    expect(made).toEqual(["settings", "secrets", "plugins", "recipes", "runHistory", "actionHistory", "runKeys", "ledger"]);
    // a Phase 10 database (v4: everything but the history stores) gains ONLY those three and the ledger — nothing is dropped
    const madeFromV4: string[] = [];
    upgradeKernelDb({ objectStoreNames: { contains: (n) => !["runHistory", "actionHistory", "runKeys", "ledger"].includes(n as string) }, createObjectStore: (n) => madeFromV4.push(n as string) }, 4);
    expect(madeFromV4).toEqual(["runHistory", "actionHistory", "runKeys", "ledger"]);
    const db = await openKernelDb();
    expect(db.version).toBe(6);
    expect(db.objectStoreNames.contains("settings")).toBe(true);
    expect(db.objectStoreNames.contains("secrets")).toBe(true);
    expect(db.objectStoreNames.contains("plugins")).toBe(true);
    expect(db.objectStoreNames.contains("recipes")).toBe(true);
    expect(db.objectStoreNames.contains("runHistory")).toBe(true);
    expect(db.objectStoreNames.contains("runKeys")).toBe(true);
  });

  it("settings persist across service instances; the fallback secret store reports secure=false", async () => {
    const persistence = createIdbSettingsPersistence();
    const secrets = createIdbFallbackSecretStore();
    expect(secrets.secure).toBe(false);
    const a = createSettingsService({ persistence, secrets });
    a.registerSettings("weather", "Weather", WEATHER);
    await a.load();
    await a.set("weather", "count", 7);
    await a.set("weather", "apiKey", "k-idb");
    const b = createSettingsService({ persistence: createIdbSettingsPersistence(), secrets: createIdbFallbackSecretStore() });
    b.registerSettings("weather", "Weather", WEATHER);
    await b.load();
    expect(b.get("weather", "count")).toBe(7);
    expect(b.require("weather", "apiKey")).toBe("k-idb");
    expect(await secrets.keys("bcv/weather")).toEqual(["apiKey"]);
    await b.clearAll({ secrets: true });
  });
});

describe("the settings commands", () => {
  const bus = createCommandBus();
  registerCoreCommands(bus);

  it("describe/get/set for agents; secrets only through secrets.set (hidden) and answered as booleans", async () => {
    settingsService.reset();
    settingsService.registerSettings("weather", "Weather", WEATHER);
    await settingsService.load();
    expect(bus.getSpec("secrets.set")!.agentVisible).toBe(false);
    expect(bus.getSpec("settings.set")!.agentVisible).toBe(true);
    const d = await bus.dispatch("settings.describe", { pluginId: "weather" });
    expect(d.ok && (d.value as { pluginId: string }[])[0].pluginId).toBe("weather");
    expect((await bus.dispatch("settings.set", { pluginId: "weather", key: "count", value: 2 })).ok).toBe(true);
    expect(await bus.dispatch("settings.get", { pluginId: "weather", key: "count" })).toMatchObject({ ok: true, value: { value: 2, set: true } });
    expect(await bus.dispatch("settings.set", { pluginId: "weather", key: "apiKey", value: "x" })).toMatchObject({ ok: false, error: { code: "REJECTED" } });
    expect(await bus.dispatch("secrets.set", { pluginId: "weather", key: "apiKey", secret: "sk-1" })).toMatchObject({ ok: true, value: { ok: true, secure: false } });
    expect(await bus.dispatch("settings.get", { pluginId: "weather", key: "apiKey" })).toMatchObject({ ok: true, value: { set: true } });
    expect(await bus.dispatch("secrets.has", { pluginId: "weather", key: "apiKey" })).toMatchObject({ ok: true, value: { set: true } });
    expect(JSON.stringify(bus.actionLog.entries().at(-3))).not.toContain("sk-1"); // masked as <secret>
    expect((await bus.dispatch("secrets.clear", { pluginId: "weather", key: "apiKey" })).ok).toBe(true);
    expect(await bus.dispatch("secrets.has", { pluginId: "weather", key: "apiKey" })).toMatchObject({ ok: true, value: { set: false } });
    expect(await bus.dispatch("settings.get", { pluginId: "weather", key: "nope" })).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
  });
});
