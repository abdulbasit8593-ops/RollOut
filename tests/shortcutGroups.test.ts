/**
 * Discoverability (the key router, L7b): the `?` cheatsheet and Settings →
 * Shortcuts are grouped by SURFACE, built from the registered tables, so they
 * cannot drift — every fixed core row is in its surface's group, the canvas
 * gestures join the Canvas group, the Studio timeline and the strip (one
 * table) show once in Settings, and a clash INSIDE one surface (the same key,
 * or a user's rebind a fixed key there also answers) is reported while the
 * same key on two surfaces is not. Plus the Navigator's search handle the
 * `/` binding acts on.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addBindings, pushModal, registerSurface, resetSurfaces, type Binding } from "../src/kernel/registry/surfaces";
import { registerKeyActions, resetKeyActions } from "../src/kernel/registry/keyActions";
import { coreSurfaceSpecs } from "../src/shortcuts/coreSurfaces";
import { KEY_ACTIONS, SHORTCUTS, keyMatches, listKeyActions, useKeymap } from "../src/shortcuts/keymap";
import { GESTURE_GROUP, OTHER_GROUP, cheatsheetGroups, clashesIn, comboKeyInfo, settingsGroups } from "../src/shortcuts/shortcutGroups";
import { CANVAS_TIMELINE_KEY, TIMELINE_KEYS } from "../src/plugins/studio/timeline/keys";
import { armTimelineSurfaces } from "../src/plugins/studio/timeline/surfaces";
import { focusNavigatorSearch, hasNavigatorSearch, setNavigatorSearch } from "../src/navigator/searchHandle";

const surfacesApi = {
  register: (spec: Parameters<typeof registerSurface>[0]) => registerSurface({ ...spec, pluginId: "studio" }),
  addBindings: (id: string, b: Binding[]) => addBindings(id, b, "studio"),
  pushModal,
  activate: () => {},
};

beforeEach(() => {
  resetSurfaces();
  resetKeyActions();
  useKeymap.setState({ overrides: {} });
  for (const s of coreSurfaceSpecs()) registerSurface(s);
  registerKeyActions([...TIMELINE_KEYS, CANVAS_TIMELINE_KEY].map(({ id, label, def }) => ({ id, label, def, pluginId: "studio" })));
  armTimelineSurfaces(surfacesApi, "studio", "canvas");
});
afterEach(() => {
  resetSurfaces();
  resetKeyActions();
  useKeymap.setState({ overrides: {} });
  setNavigatorSearch(null);
});

const none = () => false;
/** a user's rebind, as the Settings recorder stores it (the store's own setKey also writes localStorage, absent in Node) */
const rebind = (id: string, combo: string | null) => useKeymap.setState((st) => {
  const overrides = { ...st.overrides };
  if (combo === null) delete overrides[id];
  else overrides[id] = combo;
  return { overrides };
});

describe("the cheatsheet: the surfaces the user is in", () => {
  it("on the canvas: Canvas, the canvas tab, every tab, everywhere — every fixed core row in its surface's group, the gestures under Canvas, no clash", () => {
    const groups = cheatsheetGroups("canvas", "canvas", none);
    expect(groups.map((g) => g.id)).toEqual(["canvas", "tab:canvas", "app", "chrome"]);
    for (const row of SHORTCUTS) {
      const g = groups.find((x) => x.id === (row.surface ?? GESTURE_GROUP));
      expect(g?.rows.some((r) => r.id === row.id && r.keys === row.keys), row.id).toBe(true);
    }
    expect(groups.find((g) => g.id === "tab:canvas")!.rows.map((r) => r.id)).toContain("studio.key.canvasTimeline"); // a plugin's row on a core surface shows too
    expect(groups.flatMap((g) => g.clashes)).toEqual([]);
  });

  it("after a click in the strip, the strip's table leads; the canvas still shows (the tab's default surface); a live surface on screen joins", () => {
    const ids = cheatsheetGroups("canvas", "studio.strip", none).map((g) => g.id);
    expect(ids).toEqual(["studio.strip", "canvas", "tab:canvas", "app", "chrome"]);
    expect(cheatsheetGroups("canvas", "canvas", (id) => id === "studio.strip").map((g) => g.id)).toEqual(["canvas", "studio.strip", "tab:canvas", "app", "chrome"]);
  });

  it("a surface with no keys (the Inspector, the Navigator) is left out; on the Studio tab the timeline's table is the first group", () => {
    expect(cheatsheetGroups("canvas", "inspector", none).map((g) => g.id)).toEqual(["canvas", "tab:canvas", "app", "chrome"]);
    const studio = cheatsheetGroups("studio", "studio.timeline", none);
    expect(studio[0].id).toBe("studio.timeline");
    expect(studio.map((g) => g.id)).not.toContain("canvas");
  });
});

describe("Settings → Shortcuts: every surface with keys, grouped", () => {
  it("the core and the Studio's groups, the strip and the timeline merged into one, rebindable rows editable, fixed rows printed", () => {
    const groups = settingsGroups();
    const ids = groups.map((g) => g.id);
    expect(ids.slice(0, 4)).toEqual(["chrome", "app", "tab:canvas", "canvas"]);
    expect(ids).toContain("studio.timeline+studio.strip");
    expect(groups.find((g) => g.id === "studio.timeline+studio.strip")!.label).toBe("Studio timeline · Timeline under the canvas");
    const canvas = groups.find((g) => g.id === "canvas")!;
    expect(canvas.rows.find((r) => r.id === "canvas.deleteSelection")).toMatchObject({ action: "canvas.deleteSelection", keys: "D" });
    expect(canvas.rows.find((r) => r.id === "canvas.fit")).toEqual({ id: "canvas.fit", label: "Fit everything in view", keys: "F" });
    expect(groups.flatMap((g) => g.clashes)).toEqual([]); // the defaults never clash
  });

  it("every rebindable key is listed exactly where it works, and the ones no registered surface binds land in Other", () => {
    const groups = settingsGroups();
    const editable = new Set(groups.flatMap((g) => g.rows.map((r) => r.action).filter(Boolean)));
    for (const a of listKeyActions()) expect(editable.has(a.id), a.id).toBe(true);
    const other = groups.find((g) => g.id === OTHER_GROUP)!;
    // the video transport keys are the Library preview's and the fullscreen viewer's (neither registered here) and the Studio's playback keys are its own
    expect(other.rows.map((r) => r.id)).toEqual(KEY_ACTIONS.filter((a) => a.id.startsWith("editor.") && a.id !== "editor.screenshot").map((a) => a.id));
    expect(groups.find((g) => g.id === "tab:canvas")!.rows.map((r) => r.id)).toContain("nav.focusSearch");
  });

  it("a user's rebind onto a key a fixed row of the same surface answers is a clash there; the same key on another surface is not", () => {
    rebind("canvas.deleteSelection", "F"); // F = fit, a fixed canvas row
    const canvas = settingsGroups().find((g) => g.id === "canvas")!;
    expect(canvas.clashes).toEqual([{ keys: "F", ids: ["canvas.deleteSelection", "canvas.fit"], labels: ["Delete the selection", "Fit everything in view"] }]);
    rebind("canvas.deleteSelection", "Ctrl+B"); // Ctrl+B = the left dock, on tab:canvas: another surface
    expect(settingsGroups().flatMap((g) => g.clashes)).toEqual([]);
    rebind("canvas.deleteSelection", "Ctrl+C"); // two rebindable keys of the canvas on one combo
    expect(settingsGroups().find((g) => g.id === "canvas")!.clashes.map((c) => c.ids)).toEqual([["canvas.copySelection", "canvas.deleteSelection"]]);
    rebind("canvas.deleteSelection", null);
  });

  it("clashesIn: same display, or a rebind a predicate answers; defaults are not probed (Shift+F yields to fit on purpose)", () => {
    const b = (id: string, match: Binding["match"]): Binding => ({ id, label: id, match, repeat: "ignore", run: () => null });
    expect(clashesIn([b("a.one", { combo: "Ctrl+J" }), b("a.two", { test: () => false, display: "Ctrl + J" })], none).map((c) => c.ids)).toEqual([["a.one", "a.two"]]);
    const fixedF = b("a.fit", { test: (k) => k.key.toLowerCase() === "f" && !k.ctrl, display: "F" });
    expect(clashesIn([b("media.fullscreen", { action: "media.fullscreen" }), fixedF], none)).toEqual([]);
    expect(clashesIn([b("media.fullscreen", { action: "media.fullscreen" }), fixedF], () => true).map((c) => c.ids)).toEqual([["a.fit", "media.fullscreen"]]);
  });

  it("comboKeyInfo turns a combo into the press a predicate sees (letters by case, digits by code, Space, a trailing +)", () => {
    expect(comboKeyInfo("Shift+1")).toMatchObject({ key: "1", code: "Digit1", shift: true, ctrl: false });
    expect(comboKeyInfo("Ctrl+Shift+Z")).toMatchObject({ key: "Z", code: "KeyZ", ctrl: true, shift: true });
    expect(comboKeyInfo("v")).toMatchObject({ key: "v", code: "KeyV" });
    expect(comboKeyInfo("Space")).toMatchObject({ key: " ", code: "Space" });
    expect(comboKeyInfo("Ctrl++")).toMatchObject({ key: "+", ctrl: true });
    expect(comboKeyInfo("")).toBeNull();
    expect(keyMatches(comboKeyInfo("Ctrl+=")!, { combo: "Ctrl+=" })).toBe(true);
  });
});

describe("the Navigator's search handle ('/')", () => {
  it("focuses and selects the mounted field; an older panel's unmount never clears a newer one's field", () => {
    expect(hasNavigatorSearch()).toBe(false);
    expect(focusNavigatorSearch()).toBe(false);
    const calls: string[] = [];
    const a = { focus: () => void calls.push("a.focus"), select: () => void calls.push("a.select") };
    const b = { focus: () => void calls.push("b.focus"), select: () => void calls.push("b.select") };
    setNavigatorSearch(a);
    setNavigatorSearch(b); // a remount: the new panel mounts before the old one's cleanup
    setNavigatorSearch(null, a);
    expect(focusNavigatorSearch()).toBe(true);
    expect(calls).toEqual(["b.focus", "b.select"]);
    setNavigatorSearch(null, b);
    expect(hasNavigatorSearch()).toBe(false);
    setNavigatorSearch({ ...a, isConnected: false }); // a detached field is not a panel
    expect(focusNavigatorSearch()).toBe(false);
  });
});
