/**
 * Phase 7, P7.2.4 (approved 2026-08-30) — the FlowPilot settings section:
 * persisted values are applied to flowConfig at boot before anything runs and
 * re-applied on change; turning test mode OFF needs the confirm word; so does
 * switching the engine to flow while test mode is off. flowEngine.test.ts is
 * untouched (it drives setFlowConfig directly).
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createMemorySettingsPersistence, createSettingsService, settingsService } from "../src/kernel/services/settings";
import { registerSettingsCommands } from "../src/commands/defs/settings";
import { registerEngineCommands } from "../src/commands/defs/engine";
import { getFlowConfig, setFlowConfig } from "../src/gen/flow/flowConfig";
import { FLOW_SETTINGS, SPEND_WORD, applyFlowSettings, watchFlowSettings } from "../src/gen/flow/flowSettings";
import { getEngineMode, setEngineMode } from "../src/plugins/gen-kit/engine";

beforeEach(async () => {
  settingsService.reset();
  settingsService.configure({ persistence: createMemorySettingsPersistence() }); // reset() keeps the adapters — a fresh store per test
  settingsService.registerSettings("kernel", "B-Roll Canvas", FLOW_SETTINGS);
  await settingsService.load();
  setFlowConfig({ baseUrl: "http://127.0.0.1:8001", projectId: "", concurrency: 2, testMode: true });
  setEngineMode("placeholder");
});

describe("FlowPilot settings", () => {
  it("a dangerous setting refuses its dangerous value without the word, in the service and through settings.set; the safe value never needs it", async () => {
    await expect(settingsService.set("kernel", "flowTestMode", false)).rejects.toMatchObject({ code: "REJECTED", detail: expect.stringContaining("credits") });
    await expect(settingsService.set("kernel", "flowTestMode", false, { confirm: "spend" })).rejects.toMatchObject({ code: "REJECTED" });
    await settingsService.set("kernel", "flowTestMode", false, { confirm: SPEND_WORD });
    expect(settingsService.get("kernel", "flowTestMode")).toBe(false);
    await settingsService.set("kernel", "flowTestMode", true); // back on: no word
    const bus = createCommandBus();
    registerSettingsCommands(bus);
    expect(await bus.dispatch("settings.set", { pluginId: "kernel", key: "flowTestMode", value: false })).toMatchObject({ ok: false, error: { code: "REJECTED" } });
    // review round: the word is a lookup for an agent — only the Settings tab (source ui) may set the dangerous value
    expect(await bus.dispatch("settings.set", { pluginId: "kernel", key: "flowTestMode", value: false, confirm: SPEND_WORD }, { source: "agent" })).toMatchObject({ ok: false, error: { code: "REJECTED", message: expect.stringContaining("Settings tab") } });
    expect(await bus.dispatch("settings.set", { pluginId: "kernel", key: "flowTestMode", value: false, confirm: SPEND_WORD }, { source: "plugin", pluginId: "weather-gen" })).toMatchObject({ ok: false, error: { code: "REJECTED" } });
    expect(settingsService.get("kernel", "flowTestMode")).toBe(true);
    expect((await bus.dispatch("settings.set", { pluginId: "kernel", key: "flowTestMode", value: false, confirm: SPEND_WORD }, { source: "ui" })).ok).toBe(true);
    expect((await bus.dispatch("settings.set", { pluginId: "kernel", key: "flowTestMode", value: true }, { source: "agent" })).ok).toBe(true); // the safe direction stays open
    const d = (await bus.dispatch("settings.describe", { pluginId: "kernel" })) as { value: { specs: { key: string; dangerous?: { confirmWord: string } }[] }[] };
    expect(d.value[0].specs.find((s) => s.key === "flowTestMode")?.dangerous?.confirmWord).toBe(SPEND_WORD);
  });

  it("applyFlowSettings pushes stored values into flowConfig (defaults when unset); watchFlowSettings re-applies on change", async () => {
    applyFlowSettings();
    expect(getFlowConfig()).toMatchObject({ baseUrl: "http://127.0.0.1:8001", projectId: "", concurrency: 2, testMode: true });
    const off = watchFlowSettings();
    await settingsService.set("kernel", "flowBaseUrl", "http://10.0.0.5:9000");
    await settingsService.set("kernel", "flowConcurrency", 9); // clamped to FlowPilot's 6
    await settingsService.set("kernel", "flowProjectId", "proj_1");
    expect(getFlowConfig()).toMatchObject({ baseUrl: "http://10.0.0.5:9000", projectId: "proj_1", concurrency: 6, testMode: true });
    await settingsService.set("kernel", "flowTestMode", false, { confirm: SPEND_WORD });
    expect(getFlowConfig().testMode).toBe(false);
    off();
    await settingsService.set("kernel", "flowTestMode", true);
    expect(getFlowConfig().testMode).toBe(false); // no longer watching
    applyFlowSettings();
    expect(getFlowConfig().testMode).toBe(true);
  });

  it("a persisted testMode=false survives a fresh service and is applied by load-then-apply BEFORE any job (the boot order)", async () => {
    const persistence = createMemorySettingsPersistence();
    const a = createSettingsService({ persistence });
    a.registerSettings("kernel", "B-Roll Canvas", FLOW_SETTINGS);
    await a.load();
    await a.set("kernel", "flowTestMode", false, { confirm: SPEND_WORD });
    await a.set("kernel", "flowConcurrency", 3);
    // a new process: the singleton service over the same persistence
    settingsService.reset();
    settingsService.configure({ persistence });
    settingsService.registerSettings("kernel", "B-Roll Canvas", FLOW_SETTINGS);
    setFlowConfig({ testMode: true, concurrency: 2 });
    await settingsService.load();
    applyFlowSettings();
    expect(getFlowConfig()).toMatchObject({ testMode: false, concurrency: 3 });
    settingsService.configure({ persistence: createMemorySettingsPersistence() });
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
