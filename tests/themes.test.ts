/**
 * Phase 7, P7.4 — themes: a token map the kernel applies through an injected
 * applier; cssToken falls back to the map in Node; theme.set persists and
 * announces. The stylesheet checks live in scripts/check-theme-tokens.mjs.
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { activeTheme, applyTheme, configureThemeApplier, getTheme, listThemes, registerTheme, resetThemes } from "../src/kernel/registry/themes";
import { settingsService } from "../src/kernel/services/settings";
import { registerThemeCommands } from "../src/commands/defs/theme";
import { DEFAULT_TOKENS, FOREST_TOKENS, registerBuiltInThemes } from "../src/theme/themes";
import { clearTokenCache, cssToken } from "../src/theme/cssToken";

// the stylesheet itself (the :root drift guard + the literal-colour ratchet) is checked by
// scripts/check-theme-tokens.mjs — vitest does not process CSS in the Node environment

beforeEach(() => {
  resetThemes();
  clearTokenCache();
});

describe("the theme registry", () => {
  it("validates ids and token names; applies through the injected applier, clearing what the previous theme set and the new one does not", () => {
    const calls: { tokens: Record<string, string>; clear: string[]; css: string }[] = [];
    configureThemeApplier({ apply: (tokens, clear, cssText) => calls.push({ tokens, clear, css: cssText }) });
    expect(() => registerTheme({ id: "Bad Id", name: "x", tokens: {}, pluginId: "core" })).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST" }));
    expect(() => registerTheme({ id: "storm", name: "x", tokens: { accent: "#123" }, pluginId: "core" })).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST" }));
    registerBuiltInThemes();
    registerTheme({ id: "storm", name: "Storm", tokens: { "--accent": "#123456", "--custom": "x" }, fontFaces: "@font-face{}", pluginId: "weather-gen" });
    expect(listThemes().map((t) => t.id)).toEqual(["default", "forest", "storm"]);
    expect(() => applyTheme("nope")).toThrowError(expect.objectContaining({ code: "NOT_FOUND" }));
    applyTheme("forest");
    expect(calls.at(-1)).toEqual({ tokens: FOREST_TOKENS, clear: [], css: "" });
    applyTheme("storm");
    expect(calls.at(-1)!.clear.sort()).toEqual(Object.keys(FOREST_TOKENS).filter((k) => k !== "--accent").sort());
    expect(calls.at(-1)!.css).toBe("@font-face{}");
    applyTheme("default");
    expect(calls.at(-1)!.clear).toEqual(["--custom"]); // the default sets every other token
    expect(activeTheme()).toBe("default");
    expect(() => registerTheme({ id: "storm", name: "Hijack", tokens: {}, pluginId: "other" })).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST" }));
    configureThemeApplier(null);
  });

  it("unregisterTheme restores the default when the removed theme was ACTIVE — Phase 8: uninstall restores", () => {
    const calls: { tokens: Record<string, string>; clear: string[] }[] = [];
    configureThemeApplier({ apply: (tokens, clear) => calls.push({ tokens, clear }) });
    registerBuiltInThemes();
    const dispose = registerTheme({ id: "storm", name: "Storm", tokens: { "--accent": "#123456", "--custom": "x" }, pluginId: "storm-theme" });
    applyTheme("storm");
    dispose();
    expect(listThemes().map((t) => t.id)).toEqual(["default", "forest"]);
    expect(activeTheme()).toBe("default");
    expect(calls.at(-1)!.tokens).toEqual(DEFAULT_TOKENS);
    expect(calls.at(-1)!.clear).toEqual(["--custom"]); // the token storm added and the default does not set
    const d2 = registerTheme({ id: "extra", name: "Extra", tokens: {}, pluginId: "p" });
    const n = calls.length;
    d2(); // removing a NON-active theme repaints nothing
    expect(calls.length).toBe(n);
    expect(activeTheme()).toBe("default");
    configureThemeApplier(null);
  });

  it("every token the app reads from JS exists in the default map; the dead --dot is gone; the FP2-1 tokens exist; Forest is a PARTIAL map — only known tokens, each with a value that differs from Graphite", () => {
    for (const k of ["--edge", "--edge-dim", "--edge-dim-lit", "--accent-lit", "--note", "--grid-dot", "--minimap-mask", "--wave", "--wave-dim", "--timeline-shade", "--handle", "--accent", "--font-mono"]) expect(DEFAULT_TOKENS[k], k).toBeTruthy();
    expect(DEFAULT_TOKENS["--dot"]).toBeUndefined();
    for (const k of ["--scrollbar-hover", "--info", "--slot", "--text-on-accent"]) expect(DEFAULT_TOKENS[k], k).toBeTruthy();
    expect(Object.keys(FOREST_TOKENS).length).toBeGreaterThan(0);
    for (const [k, v] of Object.entries(FOREST_TOKENS)) {
      expect(DEFAULT_TOKENS[k], `forest overrides an unknown token ${k}`).toBeTruthy();
      expect(v, `forest repeats the default for ${k} — drop it from the partial map`).not.toBe(DEFAULT_TOKENS[k]);
    }
  });

  it("cssToken falls back to the default map without a DOM and forgets its cache when a theme is applied", () => {
    configureThemeApplier(null);
    registerBuiltInThemes();
    expect(cssToken("--edge")).toBe("#6b6b6b");
    expect(cssToken("--nope")).toBe("");
    applyTheme("forest");
    expect(cssToken("--accent")).toBe("#e8762c"); // no DOM: the ACTIVE theme's map, then the default (review round)
    expect(cssToken("--slot")).toBe("#3a3a3a"); // Forest does not override it → the default
  });

  it("theme.list / theme.set through the bus: NOT_FOUND names the ids; set applies, persists the kernel setting and announces theme.changed", async () => {
    configureThemeApplier(null);
    registerBuiltInThemes();
    settingsService.reset();
    settingsService.registerSettings("kernel", "B-Roll Canvas", [{ key: "theme", type: "string", label: "Theme", description: "x", default: "default" }]);
    await settingsService.load();
    const hub = createEventHub();
    const seen: string[] = [];
    hub.on("theme.changed", (e) => seen.push((e.payload as { id: string }).id));
    const bus = createCommandBus({ emit: (n, p, c) => void hub.emit(n, p, c) });
    registerThemeCommands(bus);
    expect(await bus.dispatch("theme.set", { id: "nope" })).toMatchObject({ ok: false, error: { code: "NOT_FOUND", detail: expect.stringContaining("forest") } });
    expect(await bus.dispatch("theme.set", { id: "forest" })).toMatchObject({ ok: true, value: { id: "forest" } });
    expect(activeTheme()).toBe("forest");
    expect(settingsService.get("kernel", "theme")).toBe("forest");
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toEqual(["forest"]);
    const l = await bus.dispatch("theme.list", {});
    expect(l.ok && (l.value as { id: string; active: boolean }[]).find((t) => t.id === "forest")?.active).toBe(true);
    expect(getTheme("forest")?.pluginId).toBe("core");
  });
});
