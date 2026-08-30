/**
 * Phase 7, P7.3 — tabs are contributions: the registry orders them, the shell
 * and TopBar render from it, `view.set` validates at runtime (C20 — the
 * compiler is not the checklist, so the literal audit is a test too).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerViewCommands } from "../src/commands/defs/view";
import { useApp } from "../src/state/appStore";
import { getTab, listOverlays, listPanels, listTabs, registerOverlay, registerPanel, registerTab, resetUi, subscribeUi, uiVersion } from "../src/kernel/registry/ui";

const SOURCES = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

beforeEach(() => resetUi());

describe("the tab registry", () => {
  it("orders project tabs first, then by order and title; duplicate or bad ids are refused; the disposer removes only its own entry", () => {
    const fires: number[] = [];
    const off = subscribeUi(() => fires.push(uiVersion()));
    const offDocs = registerTab({ id: "docs", title: "Documents", order: 10, scope: "project", component: null, pluginId: "core" });
    registerTab({ id: "canvas", title: "Canvas", order: 20, scope: "project", component: null, pluginId: "core" });
    registerTab({ id: "settings", title: "Settings", order: 40, scope: "global", iconOnly: true, icon: "Settings", component: null, pluginId: "core" });
    registerTab({ id: "prompts", title: "Prompts", order: 10, scope: "global", component: null, pluginId: "prompts" });
    registerTab({ id: "weather", title: "Weather", component: null, pluginId: "weather-gen" }); // defaults: global, order 100
    expect(listTabs().map((t) => t.id)).toEqual(["docs", "canvas", "prompts", "settings", "weather"]);
    expect(listTabs()).toBe(listTabs()); // stable reference until a change
    expect(getTab("settings")).toMatchObject({ iconOnly: true, icon: "Settings" });
    expect(() => registerTab({ id: "docs", title: "Again", component: null, pluginId: "x" })).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST" }));
    expect(() => registerTab({ id: "Bad Id", title: "x", component: null, pluginId: "x" })).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST" }));
    const before = listTabs();
    offDocs();
    expect(listTabs().map((t) => t.id)).toEqual(["canvas", "prompts", "settings", "weather"]);
    expect(listTabs()).not.toBe(before);
    offDocs(); // idempotent
    expect(fires.length).toBeGreaterThanOrEqual(6);
    off();
  });

  it("overlays and panels: registered once per id, listed per slot, removed by their disposer", () => {
    const offO = registerOverlay({ id: "picker", component: null, pluginId: "prompts" });
    registerPanel({ id: "terminal", slot: "canvas-right", component: null, pluginId: "terminal" });
    expect(listOverlays().map((o) => o.id)).toEqual(["picker"]);
    expect(listPanels("canvas-right").map((p) => p.id)).toEqual(["terminal"]);
    expect(() => registerOverlay({ id: "picker", component: null, pluginId: "x" })).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST" }));
    offO();
    expect(listOverlays()).toEqual([]);
  });
});

describe("view.set validates against the registry (J4)", () => {
  it("an unknown tab is NOT_FOUND naming the registered ones; a registered one switches the view", async () => {
    const bus = createCommandBus({ availability: () => ({ projectOpen: true, canvasOpen: true }) });
    registerViewCommands(bus);
    registerTab({ id: "canvas", title: "Canvas", scope: "project", component: null, pluginId: "core" });
    const r = await bus.dispatch("view.set", { view: "processes" });
    expect(r).toMatchObject({ ok: false, error: { code: "NOT_FOUND", detail: expect.stringContaining("canvas") } });
    registerTab({ id: "processes", title: "Processes", component: null, pluginId: "processes" });
    expect((await bus.dispatch("view.set", { view: "processes" })).ok).toBe(true);
    expect(useApp.getState().view).toBe("processes");
    expect((await bus.dispatch("view.set", { view: "canvas" })).ok).toBe(true);
    expect(useApp.getState().view).toBe("canvas");
  });
});

describe("the literal audit (C20): no tab id is compared as a literal except the structural three", () => {
  it("every `view === \"x\"` / `view !== \"x\"` in src/ names canvas, docs or library; every literal setView() names canvas", () => {
    const bad: string[] = [];
    for (const [file, src] of Object.entries(SOURCES)) {
      for (const m of src.matchAll(/\bview\s*(?:===|!==)\s*"([a-zA-Z-]+)"/g)) if (!["canvas", "docs", "library"].includes(m[1])) bad.push(`${file}: view === "${m[1]}"`);
      for (const m of src.matchAll(/setView\(\s*"([a-zA-Z-]+)"\s*\)/g)) if (m[1] !== "canvas") bad.push(`${file}: setView("${m[1]}")`);
    }
    expect(bad).toEqual([]);
    // the old hand-copied union is gone everywhere
    expect(Object.values(SOURCES).filter((s) => s.includes('"canvas" | "library" | "prompts" | "docs" | "settings" | "processes"'))).toEqual([]);
  });
});
