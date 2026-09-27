/**
 * The kernel's key-surface registry (src/kernel/registry/surfaces.ts): the
 * pure half of the key router. Registering, adding rows to a surface one does
 * not own, the walk a key takes (owner → declared extends → tab root → app,
 * never a sibling), whose undo history a surface uses, the tab's default
 * surface, and the modal stack (tokened, so StrictMode's double mount leaves
 * it right). Then the roster rules over the core's own surfaces: every
 * binding declares its repeat policy and exactly one of run / hold, ids are
 * namespaced, no two default combos collide inside one surface, and the one
 * pointer-routed key is plain Space — then the same rules over the plugin
 * tables (the Studio timeline, the Library preview) and the modal tables.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  APP_SURFACE,
  addBindings,
  chainOf,
  defaultSurfaceFor,
  getSurface,
  historyOf,
  isModalOpen,
  listSurfaces,
  onSurfacesChanged,
  pushModal,
  registerSurface,
  resetSurfaces,
  topModal,
  type Binding,
  type KeyInfo,
} from "../src/kernel/registry/surfaces";
import { coreSurfaceSpecs } from "../src/shortcuts/coreSurfaces";
import { comboMatches, displayOf, keyLikeOf } from "../src/shortcuts/keymap";
import { registerKeyActions, resetKeyActions } from "../src/kernel/registry/keyActions";
import { CANVAS_TIMELINE_KEY, TIMELINE_KEYS } from "../src/plugins/studio/timeline/keys";
import { canvasTimelineBinding, timelineBindings } from "../src/plugins/studio/timeline/surfaces";
import { previewBindings, typeaheadBinding } from "../src/plugins/library/keys";
import { PALETTE_MODAL } from "../src/commands/CommandPalette";
import { CHEATSHEET_MODAL } from "../src/shortcuts/Cheatsheet";
import { dialogBindings } from "../src/ui/dialogs";
import { nodeFullscreenBindings, srcFullscreenBindings } from "../src/media/Fullscreen";

afterEach(() => resetSurfaces());

const b = (id: string, extra: Partial<Binding> = {}): Binding => ({ id, label: id, match: { combo: "X" }, repeat: "ignore", run: () => null, ...extra });
const ids = (view: string, owner: string) => chainOf(owner, view).map((s) => s.id);

describe("the surface registry", () => {
  it("registers, refuses a taken id, and the disposer removes only its own entry", () => {
    const off = registerSurface({ id: "canvas", label: "Canvas", bindings: [b("canvas.a")] });
    expect(() => registerSurface({ id: "canvas", label: "again", bindings: [] })).toThrow(/already exists/);
    expect(getSurface("canvas")?.bindings.map((x) => x.id)).toEqual(["canvas.a"]);
    off();
    expect(getSurface("canvas")).toBeUndefined();
    off(); // idempotent
  });

  it("refuses a binding without a repeat policy or with both / neither of run and hold", () => {
    expect(() => registerSurface({ id: "s", label: "s", bindings: [{ id: "s.x", label: "x", match: { combo: "X" }, run: () => null } as unknown as Binding] })).toThrow(/repeat/);
    expect(() => registerSurface({ id: "s", label: "s", bindings: [b("s.x", { hold: { down: () => {}, up: () => {} } })] })).toThrow(/exactly one/);
    expect(() => registerSurface({ id: "s", label: "s", bindings: [{ id: "s.x", label: "x", match: { combo: "X" }, repeat: "allow" }] })).toThrow(/exactly one/);
  });

  it("addBindings merges rows into a surface (even one registered later) and its disposer takes them back", () => {
    const offAdd = addBindings("tab:canvas", [b("studio.key.canvasTimeline")], "studio");
    registerSurface({ id: "tab:canvas", label: "Canvas tab", extends: APP_SURFACE, bindings: [b("tab.canvas.new")] });
    expect(getSurface("tab:canvas")?.bindings.map((x) => x.id)).toEqual(["tab.canvas.new", "studio.key.canvasTimeline"]);
    offAdd();
    expect(getSurface("tab:canvas")?.bindings.map((x) => x.id)).toEqual(["tab.canvas.new"]);
  });

  it("listSurfaces is the same array until something changes, and listeners hear every change", () => {
    let heard = 0;
    const off = onSurfacesChanged(() => heard++);
    registerSurface({ id: "a", label: "a", bindings: [] });
    const first = listSurfaces();
    expect(listSurfaces()).toBe(first);
    registerSurface({ id: "b", label: "b", bindings: [] });
    expect(listSurfaces()).not.toBe(first);
    expect(heard).toBe(2);
    off();
  });

  it("chainOf walks owner → declared extends → tab root → app; never a sibling; cycle-safe; unknown owners still reach the tab root and app", () => {
    registerSurface({ id: APP_SURFACE, label: "app", bindings: [] });
    registerSurface({ id: "tab:canvas", label: "tab", extends: APP_SURFACE, bindings: [] });
    registerSurface({ id: "canvas", label: "canvas", defaultFor: ["canvas"], bindings: [] });
    registerSurface({ id: "inspector", label: "inspector", extends: "canvas", bindings: [] });
    registerSurface({ id: "studio.strip", label: "strip", bindings: [] }); // extends omitted = the tab root, NOT the canvas
    expect(ids("canvas", "inspector")).toEqual(["inspector", "canvas", "tab:canvas", "app"]);
    expect(ids("canvas", "studio.strip")).toEqual(["studio.strip", "tab:canvas", "app"]);
    expect(ids("canvas", "nowhere")).toEqual(["tab:canvas", "app"]);
    expect(ids("studio", "tab:studio")).toEqual(["app"]); // an unregistered tab root: straight to app
    registerSurface({ id: "loop.a", label: "a", extends: "loop.b", bindings: [] });
    registerSurface({ id: "loop.b", label: "b", extends: "loop.a", bindings: [] });
    expect(ids("canvas", "loop.a")).toEqual(["loop.a", "loop.b", "tab:canvas", "app"]);
  });

  it("historyOf takes the first history up the chain; defaultSurfaceFor is a defaultFor match, else the tab root", () => {
    registerSurface({ id: "tab:canvas", label: "tab", history: "canvas", bindings: [] });
    registerSurface({ id: "canvas", label: "canvas", defaultFor: ["canvas"], bindings: [] });
    registerSurface({ id: "inspector", label: "inspector", extends: "canvas", bindings: [] });
    registerSurface({ id: "studio.strip", label: "strip", history: "studio", bindings: [] });
    registerSurface({ id: "terminal.drawer", label: "drawer", bindings: [] });
    expect(historyOf("inspector", "canvas")).toBe("canvas");
    expect(historyOf("studio.strip", "canvas")).toBe("studio");
    expect(historyOf("terminal.drawer", "docs")).toBeNull();
    expect(defaultSurfaceFor("canvas")).toBe("canvas");
    expect(defaultSurfaceFor("docs")).toBe("tab:docs");
  });

  it("the modal stack: tokened pushes, a disposer pops its own entry wherever it sits, a StrictMode double push/pop leaves it right", () => {
    const popA = pushModal({ id: "fullscreen", block: true, bindings: [] });
    const popB = pushModal({ id: "dialog:1", block: true, bindings: [] });
    expect(topModal()?.id).toBe("dialog:1");
    popA(); // not on top: still removed
    expect(topModal()?.id).toBe("dialog:1");
    expect(isModalOpen("fullscreen")).toBe(false);
    popB();
    expect(topModal()).toBeNull();
    // StrictMode: mount → unmount → mount
    const first = pushModal({ id: "palette", block: true, bindings: [] });
    first();
    const second = pushModal({ id: "palette", block: true, bindings: [] });
    expect(topModal()?.id).toBe("palette");
    first(); // a stale disposer never pops the live entry
    expect(topModal()?.id).toBe("palette");
    second();
    expect(topModal()).toBeNull();
  });

  it("resetSurfaces forgets surfaces, added rows and modals", () => {
    registerSurface({ id: "a", label: "a", bindings: [] });
    addBindings("a", [b("a.x")]);
    pushModal({ id: "m", block: false, bindings: [] });
    resetSurfaces();
    expect(listSurfaces()).toEqual([]);
    expect(topModal()).toBeNull();
    registerSurface({ id: "a", label: "a", bindings: [] });
    expect(getSurface("a")?.bindings).toEqual([]);
  });
});

/** a plain key as the router sees it */
function key(k: string, mods: Partial<Pick<KeyInfo, "ctrl" | "shift" | "alt">> = {}, code = ""): KeyInfo {
  return { key: k, code, ctrl: false, shift: false, alt: false, repeat: false, composing: false, target: { editable: false, owns: "none", inTextarea: false, inFormControl: false }, ...mods };
}

describe("the core's roster", () => {
  const specs = coreSurfaceSpecs();

  it("every binding declares repeat and exactly one of run / hold; ids are namespaced", () => {
    for (const s of specs)
      for (const x of s.bindings) {
        expect(["ignore", "allow"], `${s.id}/${x.id}`).toContain(x.repeat);
        expect(!!x.run !== !!x.hold, `${s.id}/${x.id}`).toBe(true);
        expect(x.id, s.id).toMatch(/^[a-zA-Z][\w-]*\.[\w.-]+$/);
      }
  });

  it("no two default combos collide inside one surface (actions by their default, combos literally, tests by their display)", () => {
    for (const s of specs) {
      const seen = new Map<string, string>();
      for (const x of s.bindings) {
        const d = displayOf(x.match);
        expect(seen.has(d), `${s.id}: ${x.id} and ${seen.get(d)} both on ${d}`).toBe(false);
        seen.set(d, x.id);
      }
    }
  });

  it("the one pointer-routed binding is the canvas's Space hold, and it matches plain Space only", () => {
    const pointer = specs.flatMap((s) => s.bindings.filter((x) => x.route === "pointer").map((x) => ({ s: s.id, x })));
    expect(pointer.map((p) => `${p.s}/${p.x.id}`)).toEqual(["canvas/canvas.panHold"]);
    const { x } = pointer[0];
    expect(x.hold).toBeDefined();
    const test = (k: KeyInfo) => ("test" in x.match ? x.match.test(k) : comboMatches(keyLikeOf(k), "Space"));
    expect(test(key(" ", {}, "Space"))).toBe(true);
    expect(test(key(" ", { ctrl: true }, "Space"))).toBe(false); // Ctrl+Space = view.focusWorkflow
    expect(test(key(" ", { shift: true }, "Space"))).toBe(false);
    expect(test(key("x"))).toBe(false);
  });

  it("the canvas is the canvas tab's default surface; tab:canvas names the canvas history; inspector and navigator extend the canvas", () => {
    for (const s of specs) registerSurface(s);
    expect(defaultSurfaceFor("canvas")).toBe("canvas");
    expect(historyOf("canvas", "canvas")).toBe("canvas");
    expect(ids("canvas", "navigator")).toEqual(["navigator", "canvas", "tab:canvas", "app"]);
    expect(ids("docs", "tab:docs")).toEqual(["tab:docs", "app"]);
  });
});

describe("the plugin and modal roster", () => {
  const video = { current: null };
  const tables = (): [string, Binding[]][] => [
    ["studio.timeline / studio.strip", timelineBindings()],
    ["tab:canvas (studio row)", [canvasTimelineBinding()]],
    ["library.preview", previewBindings()],
    ["tab:library", [typeaheadBinding(() => {})]],
    ["palette", PALETTE_MODAL.bindings],
    ["cheatsheet", CHEATSHEET_MODAL.bindings],
    ["dialog", dialogBindings(() => {}, () => {})],
    ["fullscreen (node)", nodeFullscreenBindings("n", video, () => {})],
    ["fullscreen (image)", srcFullscreenBindings({ kind: "image" }, video)],
    ["fullscreen (video)", srcFullscreenBindings({ kind: "video" }, video)],
  ];

  beforeEach(() => void registerKeyActions([...TIMELINE_KEYS, CANVAS_TIMELINE_KEY].map(({ id, label, def }) => ({ id, label, def, pluginId: "studio" }))));
  afterEach(() => resetKeyActions());

  it("every binding declares repeat and exactly one of run / hold; ids are namespaced; no default combo collides inside one table", () => {
    for (const [where, bindings] of tables()) {
      const seen = new Map<string, string>();
      for (const x of bindings) {
        expect(["ignore", "allow"], `${where}/${x.id}`).toContain(x.repeat);
        expect(!!x.run !== !!x.hold, `${where}/${x.id}`).toBe(true);
        expect(x.id, where).toMatch(/^[a-zA-Z][\w-]*\.[\w.-]+$/);
        const d = displayOf(x.match);
        expect(seen.has(d), `${where}: ${x.id} and ${seen.get(d)} both on ${d}`).toBe(false);
        seen.set(d, x.id);
      }
    }
  });

  it("the Studio's only pointer-routed row is plain Space (play / pause); the seek, frame, marker and zoom rows repeat, the rest fire once", () => {
    const rows = timelineBindings();
    expect(rows.filter((x) => x.route === "pointer").map((x) => [x.id, displayOf(x.match)])).toEqual([["studio.key.playPause", "Space"]]);
    const allow = rows.filter((x) => x.repeat === "allow").map((x) => x.id);
    expect(allow).toEqual(["studio.key.prevFrame", "studio.key.nextFrame", "studio.key.back10", "studio.key.fwd10", "studio.key.toStart", "studio.key.toEnd", "studio.key.prevCut", "studio.key.nextCut", "studio.key.zoomIn", "studio.key.zoomOut", "studio.key.nextMarker", "studio.key.prevMarker"]);
    expect(rows.map((x) => x.id)).not.toContain(CANVAS_TIMELINE_KEY.id); // Ctrl+R is the canvas tab's row
    for (const [, bindings] of tables()) expect(bindings.filter((x) => x.route === "pointer" && x.id !== "studio.key.playPause")).toEqual([]);
  });
});
