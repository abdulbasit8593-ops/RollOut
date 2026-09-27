/**
 * The key router (src/shortcuts/route.ts pure decision + src/shortcuts/router.ts
 * handlers): ONE owner per key event, chosen by where the user is. The core
 * surfaces are the real ones (coreSurfaces); the Studio strip, the modals and
 * the Library preview are STUBS shaped like the tables their plugins register
 * (the strip's keys still ride its own listener until the plugin SDK moves
 * them) — so every routing rule is pinned here, in Node.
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

const BODY: TargetInfo = { editable: false, owns: "none", inTextarea: false, inFormControl: false };
const INPUT: TargetInfo = { editable: true, owns: "none", inTextarea: false, inFormControl: true };
const SLIDER: TargetInfo = { editable: false, owns: "nav", inTextarea: false, inFormControl: true };
const RECORDER: TargetInfo = { editable: true, owns: "all", inTextarea: false, inFormControl: true };

function k(key: string, o: Partial<Omit<KeyInfo, "key">> = {}): KeyInfo {
  const code = o.code ?? (key === " " ? "Space" : key.length === 1 ? `Key${key.toUpperCase()}` : key);
  return { key, code, ctrl: false, shift: false, alt: false, repeat: false, composing: false, target: BODY, ...o };
}

/** the stub strip: the rows the Studio's table has, in the shape its plugin registers them */
let stripSelection: string[] = [];
const cmd = (name: string, params?: unknown) => ({ command: name, ...(params === undefined ? {} : { params }) });
const STRIP_BINDINGS: Binding[] = [
  { id: "studio.key.playPause", label: "play", match: { combo: "Space" }, repeat: "ignore", route: "pointer", run: () => cmd("studio.togglePlay") },
  { id: "studio.key.escape", label: "deselect", match: { combo: "Escape" }, repeat: "ignore", run: () => cmd("studio.deselect") },
  { id: "studio.key.backspace", label: "remove", match: { combo: "Backspace" }, repeat: "ignore", run: () => (stripSelection.length ? cmd("studio.removeClips") : null) },
  { id: "studio.key.delete", label: "delete", match: { combo: "Delete" }, repeat: "ignore", run: () => (stripSelection.length ? cmd("studio.removeClips") : null) },
  { id: "studio.key.prevFrame", label: "prev", match: { combo: "ArrowLeft" }, repeat: "allow", run: () => cmd("studio.seek", { deltaFrames: -1 }) },
  { id: "studio.key.copy", label: "copy", match: { combo: "Ctrl+C" }, repeat: "ignore", run: () => (stripSelection.length ? cmd("studio.copyClips") : null) },
  { id: "studio.key.duplicate", label: "dup", match: { combo: "Ctrl+D" }, repeat: "ignore", run: () => (stripSelection.length ? cmd("studio.duplicateClips") : null) },
  { id: "studio.key.toggleEnabled", label: "enable", match: { combo: "V" }, repeat: "ignore", run: () => (stripSelection.length ? cmd("studio.setClipsEnabled", { enabled: false }) : null) },
  { id: "studio.key.split", label: "split", match: { combo: "Ctrl+B" }, repeat: "ignore", run: () => cmd("studio.splitClips") },
];

function armAll(): void {
  for (const s of coreSurfaceSpecs()) registerSurface(s);
  registerSurface({ id: "studio.strip", label: "strip", history: "studio", bindings: STRIP_BINDINGS });
  // the plugin's Ctrl+R row on tab:canvas (the core row returns null: no studio command registered in this test)
  addBindings("tab:canvas", [{ id: "studio.key.canvasTimelineStub", label: "strip", match: { combo: "Ctrl+R" }, repeat: "ignore", run: () => cmd("studio.toggleCanvasTimeline") }]);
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
  armAll();
  stripSelection = [];
  useApp.setState({ view: "canvas", libOpen: { canvas: false, docs: false }, paletteOpen: false, cheatsheetOpen: false, spaceHeld: false });
});
afterEach(() => resetSurfaces());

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

  it("over no surface (the Inspector, the dock) nothing holds; Ctrl+Space is the canvas's focusWorkflow, never the hold", () => {
    expect(routeCapture(k(" "), env({ pointer: null }))).toBeNull();
    expect(nameOf(route(k(" ", { ctrl: true }), env()))).toBe("view.focusWorkflow");
  });
});

describe("one owner: Backspace, Escape and the rest never reach two surfaces", () => {
  it("Backspace in the strip removes clips only; with nothing selected it is not consumed; the canvas's delete is NEVER produced", () => {
    stripSelection = ["c1"];
    expect(nameOf(route(k("Backspace"), env({ active: "studio.strip" })))).toBe("studio.removeClips");
    stripSelection = [];
    expect(route(k("Backspace"), env({ active: "studio.strip" }))).toEqual({ kind: "native", reason: "unbound" });
    expect(nameOf(route(k("Backspace"), env({ active: "canvas" })))).toBe("canvas.deleteSelection");
  });

  it("Escape: the strip deselects only; the canvas clears its selection, or closes the Library panel first", () => {
    expect(nameOf(route(k("Escape"), env({ active: "studio.strip" })))).toBe("studio.deselect");
    expect(nameOf(route(k("Escape"), env({ active: "canvas" })))).toBe("canvas.clearSelection");
    useApp.setState({ libOpen: { canvas: true, docs: false } });
    expect(nameOf(route(k("Escape"), env({ active: "canvas" })))).toBe("local:close the Library panel");
  });

  it("Delete / arrows / Ctrl+C / Ctrl+D / V go to the panel clicked last", () => {
    stripSelection = ["c1"];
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

  it("Escape closes the palette / cheatsheet first (chrome), outside a text field", () => {
    useApp.setState({ cheatsheetOpen: true });
    expect(commandOf(route(k("Escape"), env()))).toEqual({ name: "help.toggleCheatsheet", params: { open: false } });
    useApp.setState({ cheatsheetOpen: false, paletteOpen: true });
    expect(commandOf(route(k("Escape"), env({ active: "studio.strip" })))).toEqual({ name: "help.togglePalette", params: { open: false } });
    expect(routeCapture(k("Escape", { target: INPUT }), env())).toBeNull(); // the palette's own input closes itself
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
  const fs: Binding[] = [
    { id: "fs.close", label: "close", match: { combo: "Escape" }, repeat: "ignore", inEditable: true, run: () => ({ local: "close fullscreen", run: () => {} }) },
    { id: "fs.next", label: "next", match: { combo: "ArrowRight" }, repeat: "allow", run: () => ({ local: "next", run: () => {} }) },
  ];

  it("a blocking modal: its keys run, everything else goes nowhere (bubble included); Escape even from an input under it", () => {
    pushModal({ id: "fullscreen", block: true, bindings: fs });
    expect(route(k("Delete"), env())).toEqual({ kind: "native", reason: "modal-block" });
    expect(nameOf(route(k("ArrowRight"), env()))).toBe("local:next");
    expect(nameOf(route(k("Escape", { target: INPUT }), env()))).toBe("local:close fullscreen");
    expect(routeCapture(k(" "), env())).toEqual({ kind: "native", reason: "modal-block" }); // no pan under the viewer
  });

  it("a non-blocking modal (the eyedropper) takes Escape and lets the rest through", () => {
    pushModal({ id: "inspector.eyedropper", block: false, bindings: [{ id: "eye.disarm", label: "disarm", match: { combo: "Escape" }, repeat: "ignore", inEditable: true, run: () => ({ local: "disarm", run: () => {} }) }] });
    expect(nameOf(route(k("Escape"), env()))).toBe("local:disarm");
    expect(nameOf(route(k("v"), env()))).toBe("tool.set");
  });

  it("a dialog over the fullscreen viewer owns Escape (the stack order)", () => {
    pushModal({ id: "fullscreen", block: true, bindings: fs });
    const pop = pushModal({ id: "dialog:1", block: true, bindings: [{ id: "dialog.close", label: "close", match: { combo: "Escape" }, repeat: "ignore", inEditable: true, run: () => ({ local: "close dialog", run: () => {} }) }] });
    expect(nameOf(route(k("Escape"), env()))).toBe("local:close dialog");
    pop();
    expect(nameOf(route(k("Escape"), env()))).toBe("local:close fullscreen");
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

  it("a surface opened by a gesture claims the keys while the pointer is elsewhere", () => {
    registerSurface({ id: "library.preview", label: "preview", bindings: [{ id: "library.preview.close", label: "close", match: { combo: "Escape" }, repeat: "ignore", inEditable: true, run: () => ({ local: "close preview", run: () => {} }) }] });
    live.add("library.preview");
    activateSurface("library.preview");
    pointer = "canvas";
    routerForTests.keydown(ev("Escape"));
    const last = lastDecisions().at(-1)!;
    expect(last.decision).toMatchObject({ kind: "run", owner: "library.preview", binding: "library.preview.close" });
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
