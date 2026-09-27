/**
 * The key router (src/shortcuts/route.ts pure decision + src/shortcuts/router.ts
 * handlers): ONE owner per key event, chosen by where the user is. The core
 * surfaces are the real ones (coreSurfaces); the Studio strip is the REAL
 * table the plugin registers (timeline/surfaces.ts, armed through a
 * ctx.surfaces stand-in over the registry), and the modals are the real key
 * tables of the palette, the cheatsheet, dialogs and the fullscreen viewer —
 * so every routing rule is pinned here, in Node.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addBindings, pushModal, registerSurface, resetSurfaces, type Binding, type KeyInfo, type TargetInfo } from "../src/kernel/registry/surfaces";
import { coreSurfaceSpecs } from "../src/shortcuts/coreSurfaces";
import { isZoomGuardKey, routeBubble, routeCapture, type Decision, type RouteEnv } from "../src/shortcuts/route";
import { keyMatches } from "../src/shortcuts/keymap";
import { keyInfoOf, targetInfoOf } from "../src/shortcuts/keyInfo";
import { activateSurface, activeSurface, lastDecisions, routerForTests } from "../src/shortcuts/router";
import { useApp } from "../src/state/appStore";
import { useProjects } from "../src/projects/projectsStore";
import { registerKeyActions, resetKeyActions } from "../src/kernel/registry/keyActions";
import { CANVAS_TIMELINE_KEY, TIMELINE_KEYS } from "../src/plugins/studio/timeline/keys";
import { armTimelineSurfaces } from "../src/plugins/studio/timeline/surfaces";
import { useTimeline } from "../src/plugins/studio/timeline/store";
import { DEFAULT_SETTINGS, type TimelineDoc } from "../src/plugins/studio/timeline/model";
import { PALETTE_MODAL } from "../src/commands/CommandPalette";
import { CHEATSHEET_MODAL } from "../src/shortcuts/Cheatsheet";
import { dialogBindings } from "../src/ui/dialogs";
import { nodeFullscreenBindings, srcFullscreenBindings } from "../src/media/Fullscreen";
import { PREVIEW_SURFACE, previewBindings, typeaheadBinding } from "../src/plugins/library/keys";
import { setPreviewHandle } from "../src/plugins/library/previewHandle";
import { useLibrary } from "../src/plugins/library/libraryStore";
import { setNavigatorSearch } from "../src/navigator/searchHandle";

const BODY: TargetInfo = { editable: false, owns: "none", inTextarea: false, inFormControl: false };
const INPUT: TargetInfo = { editable: true, owns: "none", inTextarea: false, inFormControl: true };
const SLIDER: TargetInfo = { editable: false, owns: "nav", inTextarea: false, inFormControl: true };
const RECORDER: TargetInfo = { editable: true, owns: "all", inTextarea: false, inFormControl: true };

function k(key: string, o: Partial<Omit<KeyInfo, "key">> = {}): KeyInfo {
  const code = o.code ?? (key === " " ? "Space" : key.length === 1 ? `Key${key.toUpperCase()}` : key);
  return { key, code, ctrl: false, shift: false, alt: false, repeat: false, composing: false, target: BODY, ...o };
}

/** the strip's selection, in the timeline store the real bindings read at press time */
function setStrip(selection: string[]): void {
  useTimeline.setState({ docs: [{ id: "t1", tracks: [], settings: DEFAULT_SETTINGS } as unknown as TimelineDoc], activeId: "t1", selection });
}

/** ctx.surfaces as the host builds it, straight over the registry (the host's namespace checks are pinned in surfaces.registry.test) */
const surfacesApi = {
  register: (spec: Parameters<typeof registerSurface>[0]) => registerSurface({ ...spec, pluginId: "studio" }),
  addBindings: (id: string, b: Binding[]) => addBindings(id, b, "studio"),
  pushModal,
  activate: () => {},
};

function armAll(): void {
  for (const s of coreSurfaceSpecs()) registerSurface(s);
  registerKeyActions([...TIMELINE_KEYS, CANVAS_TIMELINE_KEY].map(({ id, label, def }) => ({ id, label, def, pluginId: "studio" })));
  armTimelineSurfaces(surfacesApi, "studio", "canvas");
}

function env(o: Partial<Omit<RouteEnv, "pointer">> & { pointer?: string | null } = {}): RouteEnv {
  const pointer = o.pointer === undefined ? "canvas" : o.pointer;
  return { view: "canvas", projectOpen: true, active: "canvas", matches: keyMatches, ...o, pointer: () => pointer };
}

/** capture, then (if capture let it through) bubble — what the two window listeners decide together */
function route(key: KeyInfo, e: RouteEnv, handledByElement = false): Decision {
  return routeCapture(key, e) ?? routeBubble(key, e, handledByElement);
}
const commandOf = (d: Decision) => (d.kind === "run" && "command" in d.result ? { name: d.result.command, params: d.result.params } : null);
const nameOf = (d: Decision) => commandOf(d)?.name ?? (d.kind === "run" ? `local:${"local" in d.result ? d.result.local : ""}` : `${d.kind}:${"reason" in d ? d.reason : d.binding}`);

beforeEach(() => {
  resetSurfaces();
  resetKeyActions();
  armAll();
  setStrip([]);
  useApp.setState({ view: "canvas", libOpen: { canvas: false, docs: false }, paletteOpen: false, cheatsheetOpen: false, spaceHeld: false });
});
afterEach(() => {
  resetSurfaces();
  resetKeyActions();
  useTimeline.setState({ docs: [], activeId: null, selection: [] });
});

describe("Space: routed by the pointer", () => {
  it("over the canvas it is the canvas's pan HOLD — even when the strip was clicked last (the #1 bug)", () => {
    for (const active of ["canvas", "studio.strip"]) {
      const d = routeCapture(k(" "), env({ active, pointer: "canvas" }));
      expect(d).toMatchObject({ kind: "hold", surface: "canvas", binding: "canvas.panHold" });
    }
  });

  it("over the strip it plays, once: a repeat is swallowed, not a toggle storm", () => {
    const d = routeCapture(k(" "), env({ active: "canvas", pointer: "studio.strip" }));
    expect(commandOf(d!)).toEqual({ name: "studio.togglePlay", params: undefined });
    expect(routeCapture(k(" ", { repeat: true }), env({ active: "canvas", pointer: "studio.strip" }))).toMatchObject({ kind: "swallow", binding: "studio.key.playPause" });
  });

  it("over no surface (the dock, the top bar) nothing holds; Ctrl+Space is the canvas's focusWorkflow, never the hold", () => {
    expect(routeCapture(k(" "), env({ pointer: null }))).toBeNull();
    expect(nameOf(route(k(" ", { ctrl: true }), env()))).toBe("view.focusWorkflow");
  });
});

describe("one owner: Backspace, Escape and the rest never reach two surfaces", () => {
  it("Backspace in the strip removes clips only; with nothing selected it is not consumed; the canvas's delete is NEVER produced", () => {
    setStrip(["c1"]);
    expect(nameOf(route(k("Backspace"), env({ active: "studio.strip" })))).toBe("studio.removeClips");
    setStrip([]);
    expect(route(k("Backspace"), env({ active: "studio.strip" }))).toEqual({ kind: "native", reason: "unbound" });
    expect(nameOf(route(k("Backspace"), env({ active: "canvas" })))).toBe("canvas.deleteSelection");
  });

  it("Escape: the strip deselects only; the canvas clears its selection, or closes the Library panel first", () => {
    setStrip(["c1"]);
    expect(nameOf(route(k("Escape"), env({ active: "studio.strip" })))).toBe("studio.deselect");
    expect(nameOf(route(k("Escape"), env({ active: "canvas" })))).toBe("canvas.clearSelection");
    useApp.setState({ libOpen: { canvas: true, docs: false } });
    expect(nameOf(route(k("Escape"), env({ active: "canvas" })))).toBe("local:close the Library panel");
  });

  it("Delete / arrows / Ctrl+C / Ctrl+D / V go to the panel clicked last", () => {
    setStrip(["c1"]);
    const canvas = env({ active: "canvas", pointer: "studio.strip" }); // the pointer does not steer them
    const strip = env({ active: "studio.strip", pointer: "canvas" });
    expect([k("Delete"), k("ArrowLeft"), k("c", { ctrl: true }), k("d", { ctrl: true }), k("v")].map((x) => nameOf(route(x, canvas)))).toEqual([
      "canvas.deleteSelection",
      "canvas.nudgeSelection",
      "canvas.copySelection",
      "canvas.duplicateSelection",
      "tool.set",
    ]);
    expect([k("Delete"), k("ArrowLeft"), k("c", { ctrl: true }), k("d", { ctrl: true }), k("v")].map((x) => nameOf(route(x, strip)))).toEqual([
      "studio.removeClips",
      "studio.seek",
      "studio.copyClips",
      "studio.duplicateClips",
      "studio.setClipsEnabled",
    ]);
  });

  it("a key the strip does not bind falls to ITS chain (the tab root, app), never to the canvas beside it", () => {
    expect(nameOf(route(k("f"), env({ active: "studio.strip" })))).toBe("native:unbound"); // F = fit is the canvas's
    expect(nameOf(route(k("t", { ctrl: true }), env({ active: "studio.strip" })))).toBe("workspace.createCanvas"); // tab:canvas
  });

  it("Ctrl+B is the left dock on the canvas and a split in the strip; Ctrl+R from the strip reaches tab:canvas", () => {
    expect(nameOf(route(k("b", { ctrl: true }), env({ active: "canvas" })))).toBe("sidebar.toggle");
    expect(nameOf(route(k("b", { ctrl: true }), env({ active: "studio.strip" })))).toBe("studio.splitClips");
    expect(nameOf(route(k("r", { ctrl: true }), env({ active: "studio.strip" })))).toBe("studio.toggleCanvasTimeline");
  });

  it("undo carries the owner: Ctrl+Z after a strip click undoes the strip's history, after a card click the canvas's", () => {
    expect(commandOf(route(k("z", { ctrl: true }), env({ active: "studio.strip" })))).toEqual({ name: "history.undo", params: { surface: "studio.strip" } });
    expect(commandOf(route(k("z", { ctrl: true }), env({ active: "canvas" })))).toEqual({ name: "history.undo", params: { surface: "canvas" } });
    expect(commandOf(route(k("y", { ctrl: true }), env({ active: "canvas" })))).toEqual({ name: "history.redo", params: { surface: "canvas" } });
  });

  it("F2 / Shift+F / Shift+S act on exactly one selected card: with none they are NOT consumed (Shift+F falls to fit)", () => {
    expect(route(k("F2"), env())).toEqual({ kind: "native", reason: "unbound" });
    expect(nameOf(route(k("F", { shift: true }), env()))).toBe("view.fitAll");
    expect(route(k("S", { shift: true }), env())).toEqual({ kind: "native", reason: "unbound" });
  });
});

describe("the leftovers on surfaces: the Navigator, the Inspector, the Terminal (L7b)", () => {
  beforeEach(() => void registerSurface({ id: "terminal.drawer", label: "Terminal", bindings: [], pluginId: "terminal" }));
  afterEach(() => setNavigatorSearch(null));

  it("Space belongs to the surface under the pointer ALONE: over the Inspector, the Navigator or the Terminal it is not the canvas's pan", () => {
    for (const pointer of ["inspector", "navigator", "terminal.drawer"]) expect(routeCapture(k(" "), env({ pointer })), pointer).toBeNull();
    expect(route(k(" "), env({ active: "inspector", pointer: "inspector" }))).toEqual({ kind: "native", reason: "unbound" });
    expect(routeCapture(k(" "), env({ active: "inspector", pointer: "canvas" }))).toMatchObject({ kind: "hold", binding: "canvas.panHold" });
  });

  it("'/' focuses the Navigator's search from any canvas-tab surface while the panel is open; with no panel, in a field or off the canvas tab it is not consumed", () => {
    expect(route(k("/"), env())).toEqual({ kind: "native", reason: "unbound" });
    let focused = 0;
    let selected = 0;
    setNavigatorSearch({ focus: () => void focused++, select: () => void selected++, isConnected: true });
    for (const active of ["canvas", "inspector", "navigator", "studio.strip"]) {
      const d = route(k("/"), env({ active }));
      expect(d, active).toMatchObject({ kind: "run", surface: "tab:canvas", binding: "nav.focusSearch" });
      if (d.kind === "run" && "run" in d.result) d.result.run();
    }
    expect([focused, selected]).toEqual([4, 4]);
    expect(route(k("/", { target: INPUT }), env())).toEqual({ kind: "native", reason: "editable" });
    expect(route(k("/"), env({ view: "docs", active: "tab:docs", pointer: null }))).toEqual({ kind: "native", reason: "unbound" });
    setNavigatorSearch(null);
    expect(route(k("/"), env())).toEqual({ kind: "native", reason: "unbound" });
  });

  it("Delete after a click in the Navigator or the Inspector deletes the selection ONCE (they extend the canvas); after a click in the Terminal it deletes nothing", () => {
    for (const active of ["navigator", "inspector"]) expect(route(k("Delete"), env({ active })), active).toMatchObject({ kind: "run", owner: active, surface: "canvas", binding: "canvas.delete" });
    expect(route(k("Delete"), env({ active: "terminal.drawer" }))).toEqual({ kind: "native", reason: "unbound" });
    expect(route(k("f"), env({ active: "terminal.drawer" }))).toEqual({ kind: "native", reason: "unbound" }); // the canvas's F is not the Terminal's
    expect(nameOf(route(k("t", { ctrl: true }), env({ active: "terminal.drawer" })))).toBe("workspace.createCanvas"); // the tab's keys still work
    expect(commandOf(route(k("z", { ctrl: true }), env({ active: "terminal.drawer" })))).toEqual({ name: "history.undo", params: { surface: "terminal.drawer" } });
  });
});

describe("the Studio's real table (studio.strip / studio.timeline)", () => {
  it("a null binding is not consumed: Escape / Backspace / Delete / Ctrl+C with nothing selected walk on and end unbound", () => {
    for (const key of [k("Escape"), k("Backspace"), k("Delete"), k("c", { ctrl: true })]) expect(route(key, env({ active: "studio.strip" })), key.key).toEqual({ kind: "native", reason: "unbound" });
  });

  it("Backspace in the strip removes clips and NEVER deletes cards; Escape deselects the strip only", () => {
    setStrip(["c1"]);
    const seen = [k("Backspace"), k("Delete"), k("Escape")].map((x) => nameOf(route(x, env({ active: "studio.strip", pointer: "canvas" }))));
    expect(seen).toEqual(["studio.removeClips", "studio.removeClips", "studio.deselect"]);
    expect(seen).not.toContain("canvas.deleteSelection");
    expect(seen).not.toContain("canvas.clearSelection");
  });

  it("repeat policies: a held seek repeats, a held split / delete fires once", () => {
    setStrip(["c1"]);
    const strip = env({ active: "studio.strip" });
    expect(nameOf(route(k("ArrowRight", { repeat: true }), strip))).toBe("studio.seek");
    expect(route(k("b", { ctrl: true, repeat: true }), strip)).toMatchObject({ kind: "swallow", binding: "studio.key.split" });
    expect(route(k("Delete", { repeat: true }), strip)).toMatchObject({ kind: "swallow", binding: "studio.key.delete" });
    expect(nameOf(route(k("=", { ctrl: true, repeat: true }), strip))).toBe("studio.zoom"); // the router's zoom prevent still routes to the timeline's zoom
  });

  it("Space follows the pointer; with no timeline open it is nobody's", () => {
    expect(nameOf(routeCapture(k(" "), env({ active: "canvas", pointer: "studio.strip" }))!)).toBe("studio.togglePlay");
    useTimeline.setState({ docs: [], activeId: null });
    expect(routeCapture(k(" "), env({ active: "canvas", pointer: "studio.strip" }))).toBeNull();
  });

  it("the Studio tab carries the same table; Ctrl+R is the canvas tab's (the Studio tab no longer toggles the strip)", () => {
    setStrip(["c1"]);
    const studio = env({ view: "studio", active: "studio.timeline", pointer: "studio.timeline" });
    expect(nameOf(route(k("b", { ctrl: true }), studio))).toBe("studio.splitClips");
    expect(nameOf(routeCapture(k(" "), studio)!)).toBe("studio.togglePlay");
    expect(route(k("r", { ctrl: true }), studio)).toEqual({ kind: "native", reason: "unbound" });
    expect(nameOf(route(k("r", { ctrl: true }), env({ active: "canvas" })))).toBe("studio.toggleCanvasTimeline");
    expect(commandOf(route(k("z", { ctrl: true }), studio))).toEqual({ name: "history.undo", params: { surface: "studio.timeline" } });
  });
});

describe("text fields, widgets and the chrome", () => {
  it("a slider keeps its arrows, but Ctrl+Z after a slider drag still undoes (FP1-2)", () => {
    expect(route(k("ArrowLeft", { target: SLIDER }), env())).toEqual({ kind: "native", reason: "owned" });
    expect(commandOf(route(k("z", { ctrl: true, target: SLIDER }), env()))).toEqual({ name: "history.undo", params: { surface: "canvas" } });
  });

  it("an element that handled the key (preventDefault / stopPropagation) keeps it; the router's own zoom prevent does not count", () => {
    expect(route(k("Delete"), env(), true)).toEqual({ kind: "native", reason: "element" });
    const zoom = k("=", { ctrl: true });
    expect(isZoomGuardKey(zoom)).toBe(true);
    expect(nameOf(route(zoom, env(), false))).toBe("view.zoomIn"); // routerPrevented → handledByElement false
    expect(isZoomGuardKey(k("=", { ctrl: true, alt: true }))).toBe(false);
  });

  it("'v' typed in a field stays a letter; F8 works inside a field; the recorder owns even F8; IME composition is native", () => {
    expect(routeCapture(k("v", { target: INPUT }), env())).toBeNull();
    expect(routeBubble(k("v", { target: INPUT }), env(), false)).toEqual({ kind: "native", reason: "editable" });
    expect(nameOf(route(k("F8", { target: INPUT }), env()))).toBe("debug.toggleHud");
    expect(nameOf(route(k("k", { ctrl: true, target: INPUT }), env()))).toBe("help.togglePalette");
    expect(route(k("F8", { target: RECORDER }), env())).toEqual({ kind: "native", reason: "recorder" });
    expect(route(k("a", { composing: true }), env())).toEqual({ kind: "native", reason: "composing" });
    expect(route(k("Process"), env())).toEqual({ kind: "native", reason: "composing" });
  });

  it("the palette and the cheatsheet are modals: Escape closes them (the palette even from its input), every other key stays theirs", () => {
    const pop = pushModal(CHEATSHEET_MODAL);
    expect(commandOf(route(k("Escape"), env()))).toEqual({ name: "help.toggleCheatsheet", params: { open: false } });
    expect(commandOf(route(k("?", { shift: true }), env()))).toEqual({ name: "help.toggleCheatsheet", params: { open: false } });
    expect(route(k("Delete"), env())).toEqual({ kind: "native", reason: "modal-block" });
    pop();
    pushModal(PALETTE_MODAL);
    expect(commandOf(route(k("Escape", { target: INPUT }), env({ active: "studio.strip" })))).toEqual({ name: "help.togglePalette", params: { open: false } });
    expect(routeCapture(k("ArrowDown", { target: INPUT }), env())).toEqual({ kind: "native", reason: "modal-block" }); // the input's own list keys
    expect(nameOf(route(k("k", { ctrl: true, target: INPUT }), env()))).toBe("help.togglePalette"); // the chrome's toggle closes it
  });

  it("a modal owns its keys even on the project gate (the palette there closes on Escape)", () => {
    pushModal(PALETTE_MODAL);
    expect(commandOf(route(k("Escape", { target: INPUT }), env({ projectOpen: false })))).toEqual({ name: "help.togglePalette", params: { open: false } });
    expect(route(k("v"), env({ projectOpen: false }))).toEqual({ kind: "native", reason: "modal-block" });
  });

  it("with no project open only the chrome runs; an unbound key is left alone", () => {
    const gate = env({ projectOpen: false });
    expect(nameOf(route(k("F8"), gate))).toBe("debug.toggleHud");
    expect(route(k("v"), gate)).toEqual({ kind: "native", reason: "no-project" });
    expect(route(k("q"), env())).toEqual({ kind: "native", reason: "unbound" });
  });

  it("the Documents tab's Escape closes its Library panel, and is not consumed when it is closed", () => {
    const docs = env({ view: "docs", active: "tab:docs", pointer: null });
    expect(route(k("Escape"), docs)).toEqual({ kind: "native", reason: "unbound" });
    useApp.setState({ libOpen: { canvas: false, docs: true } });
    expect(nameOf(route(k("Escape"), docs))).toBe("local:close the Documents Library panel");
    expect(commandOf(route(k("z", { ctrl: true }), docs))).toEqual({ name: "history.undo", params: { surface: "tab:docs" } });
  });
});

describe("modals pre-empt everything below", () => {
  const video = { current: null };
  const fs = () => nodeFullscreenBindings("n1", video, () => {});

  it("a blocking modal (the fullscreen viewer): its keys run, everything else goes nowhere (bubble included); Escape even from an input under it", () => {
    pushModal({ id: "fullscreen", block: true, bindings: fs() });
    expect(route(k("Delete"), env())).toEqual({ kind: "native", reason: "modal-block" });
    expect(nameOf(route(k("ArrowRight"), env()))).toBe("local:next sibling");
    expect(nameOf(route(k("Escape", { target: INPUT }), env()))).toBe("local:close fullscreen");
    expect(route(k("ArrowRight", { target: INPUT }), env())).toEqual({ kind: "native", reason: "modal-block" }); // a field's caret keeps its arrows
    expect(routeCapture(k(" "), env())).toEqual({ kind: "native", reason: "modal-block" }); // no pan under the viewer
    expect(route(k("S", { shift: true }), env())).toEqual({ kind: "native", reason: "modal-block" }); // no video yet: no screenshot
  });

  it("the legacy src viewer: Space closes an image, not a video; a video has the frame steps", () => {
    pushModal({ id: "fullscreen", block: true, bindings: srcFullscreenBindings({ kind: "image" }, video) });
    expect(nameOf(route(k(" "), env()))).toBe("local:close fullscreen");
    resetSurfaces();
    const v = { current: {} as HTMLVideoElement };
    pushModal({ id: "fullscreen", block: true, bindings: srcFullscreenBindings({ kind: "video" }, v) });
    expect(route(k(" "), env())).toEqual({ kind: "native", reason: "modal-block" });
    expect(nameOf(route(k("ArrowRight"), env()))).toBe("local:forward 3 frames");
  });

  it("a non-blocking modal (the eyedropper) takes Escape and lets the rest through", () => {
    pushModal({ id: "inspector.eyedropper", block: false, bindings: [{ id: "eyedropper.disarm", label: "disarm", match: { combo: "Escape" }, repeat: "ignore", inEditable: true, run: () => ({ local: "disarm", run: () => {} }) }] });
    expect(nameOf(route(k("Escape"), env()))).toBe("local:disarm");
    expect(nameOf(route(k("v"), env()))).toBe("tool.set");
  });

  it("the dialog stack owns Escape: a dialog over the fullscreen viewer closes first, then the viewer", () => {
    pushModal({ id: "fullscreen", block: true, bindings: fs() });
    const pop = pushModal({ id: "dialog:1", block: true, bindings: dialogBindings(() => {}, null) });
    const pop2 = pushModal({ id: "dialog:2", block: true, bindings: dialogBindings(() => {}, () => {}) });
    expect(route(k("Escape"), env())).toMatchObject({ kind: "run", owner: "dialog:2", binding: "dialog.close" });
    pop2();
    expect(route(k("Escape"), env())).toMatchObject({ kind: "run", owner: "dialog:1", binding: "dialog.close" });
    pop();
    expect(nameOf(route(k("Escape"), env()))).toBe("local:close fullscreen");
  });

  it("a dialog's Enter runs its primary action outside its fields and buttons; in a field it stays the field's", () => {
    pushModal({ id: "dialog:1", block: true, bindings: dialogBindings(() => {}, () => {}) });
    expect(nameOf(route(k("Enter"), env()))).toBe("local:the dialog's main action");
    expect(route(k("Enter", { target: INPUT }), env())).toEqual({ kind: "native", reason: "modal-block" }); // the prompt field submits itself
    expect(route(k("Enter", { target: { ...BODY, inFormControl: true } }), env())).toEqual({ kind: "native", reason: "modal-block" }); // a focused button clicks
    resetSurfaces();
    pushModal({ id: "dialog:2", block: true, bindings: dialogBindings(() => {}, null) });
    expect(route(k("Enter"), env())).toEqual({ kind: "native", reason: "modal-block" }); // no primary action
  });
});

describe("the router's handlers: active surface, holds, keyups", () => {
  interface FakeEvent {
    key: string;
    code: string;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
    repeat: boolean;
    target: unknown;
    defaultPrevented: boolean;
    stopped: boolean;
    preventDefault(): void;
    stopImmediatePropagation(): void;
  }
  const ev = (key: string, o: Partial<FakeEvent> = {}): FakeEvent => ({
    key,
    code: key === " " ? "Space" : key,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    repeat: false,
    target: null,
    defaultPrevented: false,
    stopped: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopImmediatePropagation() {
      this.stopped = true;
    },
    ...o,
  });
  let live = new Set<string>(["canvas"]);
  let pointer: string | null = "canvas";

  beforeEach(() => {
    routerForTests.reset();
    live = new Set(["canvas", "studio.strip"]);
    pointer = "canvas";
    routerForTests.setDom({ pointerSurface: () => pointer, isLive: (id) => live.has(id) });
    useProjects.setState({ activeId: "p1" });
  });
  afterEach(() => {
    routerForTests.setDom(null);
    routerForTests.reset();
    useProjects.setState({ activeId: null });
  });

  it("Space over the canvas holds: keydown sets spaceHeld, repeats are swallowed, keyup releases and is prevented", () => {
    const down = ev(" ");
    routerForTests.keydown(down);
    expect(useApp.getState().spaceHeld).toBe(true);
    expect(down.defaultPrevented && down.stopped).toBe(true);
    pointer = "studio.strip"; // the pointer wanders onto the strip while Space is held
    const rep = ev(" ", { repeat: true });
    routerForTests.keydown(rep);
    expect(rep.stopped).toBe(true); // swallowed: the strip's listener never sees it (no play toggle)
    expect(useApp.getState().spaceHeld).toBe(true);
    const up = ev(" ");
    routerForTests.keyup(up);
    expect(useApp.getState().spaceHeld).toBe(false);
    expect(up.defaultPrevented).toBe(true); // a focused button never activates on the released Space
  });

  it("a window blur, or the canvas surface unregistering, ends the hold", () => {
    routerForTests.keydown(ev(" "));
    routerForTests.blur();
    expect(useApp.getState().spaceHeld).toBe(false);
    routerForTests.keydown(ev(" "));
    expect(routerForTests.held()).toEqual(["Space"]);
    resetSurfaces(); // every surface gone (a disabled plugin takes its surfaces the same way)
    routerForTests.releaseOrphans();
    expect(useApp.getState().spaceHeld).toBe(false);
    expect(routerForTests.held()).toEqual([]);
  });

  it("the active surface is the [data-surface] root last clicked; a stale one falls back to the tab's default", () => {
    const strip = { closest: () => ({ getAttribute: () => "studio.strip" }) };
    routerForTests.pointerDown(strip);
    expect(activeSurface()).toBe("studio.strip");
    routerForTests.pointerDown({ closest: () => null }); // chrome with no surface: unchanged
    expect(activeSurface()).toBe("studio.strip");
    live.delete("studio.strip"); // the strip closed
    expect(activeSurface()).toBe("canvas");
  });

  it("the Library preview, opened by a gesture, claims the keys while the pointer is elsewhere; without a pane its keys are nobody's", () => {
    registerSurface({ id: PREVIEW_SURFACE, label: "preview", bindings: previewBindings() });
    const nudges: string[] = [];
    let closed = 0;
    const off = setPreviewHandle({ itemId: "i1", video: () => null, inSec: () => 0, nudge: (w, d) => void nudges.push(`${w}${d}`), copyImage: () => false, screenshot: () => {}, close: () => void closed++ });
    live.add(PREVIEW_SURFACE);
    activateSurface(PREVIEW_SURFACE);
    pointer = "canvas";
    routerForTests.keydown(ev("Escape"));
    expect(lastDecisions().at(-1)!.decision).toMatchObject({ kind: "run", owner: PREVIEW_SURFACE, binding: "library.preview.escape" });
    expect(closed).toBe(1);
    routerForTests.keydown(ev("a", { ctrlKey: true, code: "KeyA" }));
    routerForTests.keydown(ev("A", { ctrlKey: true, shiftKey: true, code: "KeyA", repeat: true })); // a held nudge repeats
    routerForTests.keydown(ev("d", { ctrlKey: true, code: "KeyD" }));
    expect(nudges).toEqual(["in1", "in-1", "out-1"]);
    routerForTests.keydown(ev(" ", { ctrlKey: true, code: "Space" })); // play / pause with no video: not the pane's, and not the canvas's either
    expect(lastDecisions().at(-1)!.decision).toMatchObject({ kind: "native", reason: "unbound" });
    off();
    routerForTests.keydown(ev("Escape"));
    expect(lastDecisions().at(-1)!.decision).toMatchObject({ kind: "native", reason: "unbound" });
    expect(closed).toBe(1);
  });

  it("the Library tab types anywhere into its search, but not while a preview is open", () => {
    const typed: string[] = [];
    registerSurface({ id: "tab:library", label: "Library tab", bindings: [] });
    addBindings("tab:library", [typeaheadBinding((ch) => void typed.push(ch))]);
    useApp.setState({ view: "library" });
    live.clear();
    routerForTests.keydown(ev("c", { code: "KeyC" }));
    routerForTests.keydown(ev("c", { ctrlKey: true, code: "KeyC" })); // a chord is not typing
    expect(typed).toEqual(["c"]);
    useLibrary.setState({ editingId: "i1" });
    routerForTests.keydown(ev("x", { code: "KeyX" }));
    expect(typed).toEqual(["c"]);
    expect(lastDecisions().at(-1)!.decision).toMatchObject({ kind: "native", reason: "unbound" });
    useLibrary.setState({ editingId: null });
    useApp.setState({ view: "canvas" });
  });

  it("the bubble half leaves a key an element already handled; the router's own zoom prevent still routes", () => {
    const handled = ev("Delete");
    routerForTests.capture(handled);
    handled.preventDefault(); // a widget took it
    routerForTests.bubble(handled);
    expect(lastDecisions().at(-1)!.decision).toEqual({ kind: "native", reason: "element" });
    const zoom = ev("=", { ctrlKey: true, code: "Equal" });
    routerForTests.keydown(zoom);
    expect(zoom.defaultPrevented).toBe(true);
    expect(lastDecisions().at(-1)!.decision).toMatchObject({ kind: "run", binding: "canvas.zoomIn" });
  });

  it("the held modifiers (the zoom tool's Alt cursor, useHeldModifier) follow the router's own key events and clear on blur", () => {
    routerForTests.keydown(ev("Alt", { altKey: true, code: "AltLeft" }));
    expect(routerForTests.modifiers()).toEqual({ alt: true, shift: false, ctrl: false });
    routerForTests.keyup(ev("Alt", { code: "AltLeft" }));
    expect(routerForTests.modifiers().alt).toBe(false);
    routerForTests.keydown(ev("Alt", { altKey: true, code: "AltLeft" }));
    routerForTests.blur(); // Alt+Tab away: the key-up never arrives
    expect(routerForTests.modifiers().alt).toBe(false);
  });

  it("keyInfoOf / targetInfoOf read the DOM duck-typed: data-keys, sliders, text fields", () => {
    const el = (tagName: string, attrs: Record<string, string> = {}, inside: string[] = []) => ({
      tagName,
      type: attrs.type,
      closest: (sel: string) => (inside.some((s) => sel.includes(s)) ? {} : null),
    });
    expect(targetInfoOf(el("INPUT", { type: "range" }))).toMatchObject({ editable: false, owns: "nav" });
    expect(targetInfoOf(el("INPUT", { type: "text" }, ['data-keys="all"']))).toMatchObject({ editable: true, owns: "all" });
    expect(targetInfoOf(el("DIV", {}, ['role="slider"']))).toMatchObject({ owns: "nav" });
    expect(targetInfoOf(el("TEXTAREA"))).toMatchObject({ editable: true, inTextarea: true });
    expect(targetInfoOf(null)).toEqual(BODY);
    expect(keyInfoOf({ key: "z", ctrlKey: false, metaKey: true, shiftKey: false, altKey: false })).toMatchObject({ ctrl: true, code: "" });
  });
});
