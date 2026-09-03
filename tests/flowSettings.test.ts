/**
 * Phase 7, P7.2.4 (approved 2026-08-30), MOVED in FP1-1: the Google Flow
 * settings live under the `google-flow-nodes` plugin's own namespace now (a
 * money path travels with its provider — F14). Persisted values are applied
 * to the runtime config at activation before anything runs and re-applied on
 * change; turning test mode OFF needs the confirm word; so does switching the
 * engine to flow while test mode is off; and the legacy kernel.flow* values
 * carry over ONCE, copy-if-absent — with a legacy testMode=false deliberately
 * NOT carried (never silently re-arm spending).
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createMemorySettingsPersistence, createSettingsService, settingsService } from "../src/kernel/services/settings";
import { registerSettingsCommands } from "../src/commands/defs/settings";
import { registerEngineCommands } from "../src/commands/defs/engine";
import { getFlowConfig, setFlowConfig } from "../src/plugins/google-flow-nodes/config";
import { GF_SETTINGS, PLUGIN_ID, SPEND_WORD, applyFlowSettings, carryOverLegacyFlowSettings, watchFlowSettings } from "../src/plugins/google-flow-nodes/settings";
import { getEngineMode, setEngineMode } from "../src/plugins/gen-kit/engine";

beforeEach(async () => {
  settingsService.reset();
  settingsService.configure({ persistence: createMemorySettingsPersistence() }); // reset() keeps the adapters — a fresh store per test
  settingsService.registerSettings(PLUGIN_ID, "Google Flow", GF_SETTINGS);
  await settingsService.load();
  setFlowConfig({ baseUrl: "http://127.0.0.1:8001", projectId: "", concurrency: 2, testMode: true });
  setEngineMode("placeholder");
});

describe("Google Flow settings (the plugin's own namespace)", () => {
  it("a dangerous setting refuses its dangerous value without the word, in the service and through settings.set; the safe value never needs it", async () => {
    await expect(settingsService.set(PLUGIN_ID, "testMode", false)).rejects.toMatchObject({ code: "REJECTED", detail: expect.stringContaining("credits") });
    await expect(settingsService.set(PLUGIN_ID, "testMode", false, { confirm: "spend" })).rejects.toMatchObject({ code: "REJECTED" });
    await settingsService.set(PLUGIN_ID, "testMode", false, { confirm: SPEND_WORD });
    expect(settingsService.get(PLUGIN_ID, "testMode")).toBe(false);
    await settingsService.set(PLUGIN_ID, "testMode", true); // back on: no word
    const bus = createCommandBus();
    registerSettingsCommands(bus);
    expect(await bus.dispatch("settings.set", { pluginId: PLUGIN_ID, key: "testMode", value: false })).toMatchObject({ ok: false, error: { code: "REJECTED" } });
    // review round: the word is a lookup for an agent — only the Settings tab (source ui) may set the dangerous value
    expect(await bus.dispatch("settings.set", { pluginId: PLUGIN_ID, key: "testMode", value: false, confirm: SPEND_WORD }, { source: "agent" })).toMatchObject({ ok: false, error: { code: "REJECTED", message: expect.stringContaining("Settings tab") } });
    expect(await bus.dispatch("settings.set", { pluginId: PLUGIN_ID, key: "testMode", value: false, confirm: SPEND_WORD }, { source: "plugin", pluginId: "weather-gen" })).toMatchObject({ ok: false, error: { code: "REJECTED" } });
    expect(settingsService.get(PLUGIN_ID, "testMode")).toBe(true);
    expect((await bus.dispatch("settings.set", { pluginId: PLUGIN_ID, key: "testMode", value: false, confirm: SPEND_WORD }, { source: "ui" })).ok).toBe(true);
    expect((await bus.dispatch("settings.set", { pluginId: PLUGIN_ID, key: "testMode", value: true }, { source: "agent" })).ok).toBe(true); // the safe direction stays open
    const d = (await bus.dispatch("settings.describe", { pluginId: PLUGIN_ID })) as { value: { specs: { key: string; dangerous?: { confirmWord: string } }[] }[] };
    expect(d.value[0].specs.find((s) => s.key === "testMode")?.dangerous?.confirmWord).toBe(SPEND_WORD);
  });

  it("applyFlowSettings pushes stored values into the config (defaults when unset); watchFlowSettings re-applies on change", async () => {
    applyFlowSettings();
    expect(getFlowConfig()).toMatchObject({ baseUrl: "http://127.0.0.1:8001", projectId: "", concurrency: 2, testMode: true });
    const off = watchFlowSettings();
    await settingsService.set(PLUGIN_ID, "baseUrl", "http://10.0.0.5:9000");
    await settingsService.set(PLUGIN_ID, "concurrency", 9); // clamped to FlowPilot's 6
    await settingsService.set(PLUGIN_ID, "projectId", "proj_1");
    expect(getFlowConfig()).toMatchObject({ baseUrl: "http://10.0.0.5:9000", projectId: "proj_1", concurrency: 6, testMode: true });
    await settingsService.set(PLUGIN_ID, "testMode", false, { confirm: SPEND_WORD });
    expect(getFlowConfig().testMode).toBe(false);
    off();
    await settingsService.set(PLUGIN_ID, "testMode", true);
    expect(getFlowConfig().testMode).toBe(false); // no longer watching
    applyFlowSettings();
    expect(getFlowConfig().testMode).toBe(true);
  });

  it("a persisted testMode=false survives a fresh service and is applied by load-then-apply BEFORE any job (the boot order)", async () => {
    const persistence = createMemorySettingsPersistence();
    const a = createSettingsService({ persistence });
    a.registerSettings(PLUGIN_ID, "Google Flow", GF_SETTINGS);
    await a.load();
    await a.set(PLUGIN_ID, "testMode", false, { confirm: SPEND_WORD });
    await a.set(PLUGIN_ID, "concurrency", 3);
    // a new process: the singleton service over the same persistence
    settingsService.reset();
    settingsService.configure({ persistence });
    settingsService.registerSettings(PLUGIN_ID, "Google Flow", GF_SETTINGS);
    setFlowConfig({ testMode: true, concurrency: 2 });
    await settingsService.load();
    applyFlowSettings();
    expect(getFlowConfig()).toMatchObject({ testMode: false, concurrency: 3 });
    settingsService.configure({ persistence: createMemorySettingsPersistence() });
  });

  it("FP1-1 carry-over: legacy kernel.flow* values copy ONCE if the new key was never written — and a legacy testMode=false is NEVER carried", async () => {
    // HONEST fixture (review round): at carry-over time the kernel namespace
    // has NO registered specs — the legacy values sit raw in persistence from a
    // previous version. Seed the store directly, never through set().
    const persistence = createMemorySettingsPersistence();
    await persistence.put("kernel.flowBaseUrl", "http://10.1.1.1:8001");
    await persistence.put("kernel.flowConcurrency", 4);
    await persistence.put("kernel.flowTestMode", false); // legacy spend-armed
    settingsService.reset();
    settingsService.configure({ persistence });
    settingsService.registerSettings(PLUGIN_ID, "Google Flow", GF_SETTINGS); // ONLY the new namespace has specs
    await settingsService.load();
    await carryOverLegacyFlowSettings();
    expect(settingsService.get(PLUGIN_ID, "baseUrl")).toBe("http://10.1.1.1:8001");
    expect(settingsService.get(PLUGIN_ID, "concurrency")).toBe(4);
    // never silently re-arm spending: the dangerous false stays behind (raw:
    // never written) and the spec default TRUE applies; SPEND is re-typed once
    expect(settingsService.rawStored(PLUGIN_ID, "testMode")).toBeUndefined();
    expect(settingsService.get(PLUGIN_ID, "testMode")).toBe(true);
    // idempotent + copy-if-absent: a value the user already wrote is never overwritten
    await settingsService.set(PLUGIN_ID, "baseUrl", "http://user-chose:9");
    await carryOverLegacyFlowSettings();
    expect(settingsService.get(PLUGIN_ID, "baseUrl")).toBe("http://user-chose:9");
  });

  it("FP1-1 carry-over: a WRONG-TYPED legacy value is skipped (spec check throws, caught) — the default applies, activation survives", async () => {
    const persistence = createMemorySettingsPersistence();
    await persistence.put("kernel.flowConcurrency", "four"); // corrupted/legacy-typed store
    await persistence.put("kernel.flowBaseUrl", "http://10.2.2.2:8001"); // a good neighbor still carries
    settingsService.reset();
    settingsService.configure({ persistence });
    settingsService.registerSettings(PLUGIN_ID, "Google Flow", GF_SETTINGS);
    await settingsService.load();
    await expect(carryOverLegacyFlowSettings()).resolves.toBeUndefined(); // never throws
    expect(settingsService.rawStored(PLUGIN_ID, "concurrency")).toBeUndefined(); // the bad value was not copied
    expect(settingsService.get(PLUGIN_ID, "concurrency")).toBe(2); // spec default
    expect(settingsService.get(PLUGIN_ID, "baseUrl")).toBe("http://10.2.2.2:8001");
  });

  it("engine.setMode: placeholder always; flow needs SPEND while test mode is off; hidden from agents", async () => {
    const bus = createCommandBus();
    registerEngineCommands(bus);
    expect(bus.getSpec("engine.setMode")!.agentVisible).toBe(false);
    expect((await bus.dispatch("engine.setMode", { mode: "flow" })).ok).toBe(true); // test mode on: free
    expect(getEngineMode()).toBe("flow");
    expect((await bus.dispatch("engine.setMode", { mode: "placeholder" })).ok).toBe(true);
    setFlowConfig({ testMode: false });
    expect(await bus.dispatch("engine.setMode", { mode: "flow" })).toMatchObject({ ok: false, error: { code: "REJECTED", detail: expect.stringContaining(SPEND_WORD) } });
    expect(getEngineMode()).toBe("placeholder");
    expect(await bus.dispatch("engine.setMode", { mode: "flow", confirm: SPEND_WORD }, { source: "plugin", pluginId: "x" })).toMatchObject({ ok: false, error: { code: "REJECTED", message: expect.stringContaining("human") } });
    expect(await bus.dispatch("engine.setMode", { mode: "flow", confirm: SPEND_WORD }, { source: "ui" })).toMatchObject({ ok: true, value: { mode: "flow" } });
    setFlowConfig({ testMode: true });
    setEngineMode("placeholder");
  });
});
