/**
 * Phase 7, P7.5.4 — the Terminal plugin: the service is always on (the shim
 * exports the same objects), the plugin contributes the canvas-right panel and
 * three commands, and the channel filter separates plugins' lines.
 */
import { describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createPluginHost } from "../src/kernel/plugins/host";
import { createSettingsService } from "../src/kernel/services/settings";
import { listPanels, resetUi } from "../src/kernel/registry/ui";
import { registerCorePlugins } from "../src/plugins/registerCore";
import * as terminal from "../src/plugins/terminal";
import { channelsOf, formatEntry as formatNew, log as logNew, term as termNew, useTerminal as useNew, visibleEntries, termLog } from "../src/plugins/terminal/store";
import { formatEntry, log, term, useTerminal, SOFT_CODES, type TermEntry, type TermFilter } from "../src/plugins/terminal/store";

function boot() {
  const bus = createCommandBus();
  const hub = createEventHub();
  const host = createPluginHost({
    bus,
    hub,
    runs: createRunRegistry({ hub }),
    media: createMediaService(),
    settings: createSettingsService(),
    kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
    log: (level, tag, text, detail, ctx) => term[level](tag, text, detail, ctx),
    toast: () => {},
    blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
    nodeComponents: { register: () => () => {} },
  });
  return { bus, host };
}

describe("the Terminal plugin", () => {
  it("the one-phase shim re-exports the very same service objects (ToolsRail, hooks, flowEngine.test keep working)", () => {
    expect(useTerminal).toBe(useNew);
    expect(log).toBe(logNew);
    expect(term).toBe(termNew);
    expect(formatEntry).toBe(formatNew);
    expect(SOFT_CODES.has("NOT_FOUND")).toBe(true);
    const f: TermFilter = "all";
    const e: TermEntry = { id: 1, time: "t", level: "info", tag: "x", topic: "app", text: "y" };
    expect(formatEntry(e)).toContain("[x] y");
    expect(f).toBe("all");
  });

  it("activates: the shell-bottom drawer and the eight terminal.* commands; deactivate removes them; the service keeps narrating", async () => {
    resetUi();
    const { bus, host } = boot();
    registerCorePlugins(host, [terminal], new Set());
    await host.activateAll();
    expect(listPanels("shell-bottom").map((p) => [p.id, p.pluginId])).toEqual([["terminal", "terminal"]]); // FP3-2: a bottom drawer on every tab
    for (const n of ["terminal.toggle", "terminal.clear", "terminal.setChannel", "terminal.setLevel", "terminal.setTopic", "terminal.setQuery", "terminal.resetFilters", "terminal.read"]) expect(bus.getSpec(n), n).toBeDefined();
    expect((await bus.dispatch("terminal.setTopic", { topic: "api" })).ok).toBe(true);
    expect(useTerminal.getState().topic).toBe("api");
    expect((await bus.dispatch("terminal.setQuery", { query: "job" })).ok).toBe(true);
    expect((await bus.dispatch("terminal.resetFilters", {})).ok).toBe(true);
    expect(useTerminal.getState()).toMatchObject({ topic: "all", query: "", filter: "all", channel: "all" });
    term.warn("flow", "FlowPilot responded 500");
    const read = await bus.dispatch("terminal.read", { limit: 5, topic: "api", level: "warn" });
    expect(read.ok && (read.value as { lines: { text: string; topic: string }[] }).lines.map((l) => [l.topic, l.text])).toEqual([["api", "FlowPilot responded 500"]]);
    useTerminal.getState().clear();
    await bus.dispatch("terminal.toggle", { open: false });
    expect(useTerminal.getState().open).toBe(false);
    await bus.dispatch("terminal.toggle", {});
    expect(useTerminal.getState().open).toBe(true);
    await host.deactivate("terminal");
    expect(listPanels()).toEqual([]);
    expect(bus.getSpec("terminal.toggle")).toBeUndefined();
    log("gen", "still narrating");
    expect(termLog.entries().at(-1)?.text).toBe("still narrating");
  });

  it("channels: entries are attributed by the pluginId the SDK stamps; setChannel narrows the visible lines; the dropdown lists core + plugins in first-seen order", async () => {
    resetUi();
    const { bus, host } = boot();
    registerCorePlugins(host, [terminal], new Set());
    host.register({ id: "weather-gen", namespace: "weatherGen", name: "Weather", version: "0.1.0", apiVersion: 1, contributes: {} }, (ctx) => void ctx.log.info("fetched Lahore"));
    host.register({ id: "other", namespace: "other", name: "Other", version: "0.1.0", apiVersion: 1, contributes: {} }, (ctx) => void ctx.log.warn("careful"));
    useTerminal.getState().clear();
    useTerminal.getState().setChannel("all");
    await host.activateAll();
    term.info("gen", "a core line");
    const s = { ...useTerminal.getState(), entries: termLog.entries() };
    expect(channelsOf(s.entries)).toEqual(["core", "terminal", "weather-gen", "other"]);
    expect(termLog.channels()).toEqual(["core", "terminal", "weather-gen", "other"]); // the service keeps the same list at push
    expect(visibleEntries({ entries: s.entries, filter: "all", channel: "weather-gen" }).map((e) => e.text)).toEqual(["fetched Lahore"]);
    expect(visibleEntries({ entries: s.entries, filter: "warn", channel: "all" }).map((e) => e.text)).toEqual(["careful"]);
    expect(visibleEntries({ entries: s.entries, filter: "all", channel: "core" }).map((e) => e.text)).toEqual(["a core line"]);
    expect((await bus.dispatch("terminal.setChannel", { channel: "other" })).ok).toBe(true);
    expect(useTerminal.getState().channel).toBe("other");
    expect(visibleEntries({ ...useTerminal.getState(), entries: termLog.entries() }).map((e) => e.text)).toEqual(["careful"]);
    useTerminal.getState().setChannel("all");
  });
});
