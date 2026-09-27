/**
 * The key router: the ONLY file that listens to keydown / keyup (the rule,
 * CLAUDE.md "one key owner per event"; tests/keyRouter.gate.test.ts greps it).
 * Every key event gets ONE owner, chosen by where the user is:
 *  - a pointer-routed key (plain Space) belongs to the surface UNDER THE POINTER;
 *  - every other key belongs to the ACTIVE surface: the `[data-surface]` root of
 *    the last pointerdown or focusin (chrome with no surface leaves it
 *    unchanged; a tab change resets it to the tab's default surface; a root
 *    that is gone or hidden falls back to that default).
 * The decision is src/shortcuts/route.ts (pure); this file reads the DOM,
 * keeps the holds (released on keyup, window blur, the page hidden, or the
 * surface unregistering), prevents the keyup of every key it consumed in
 * capture (a focused button never activates on Space), and executes: a
 * `command` is dispatched as the keyboard, a `local` runs (view state only).
 * Every decision lands in an in-memory ring (lastDecisions) — never a
 * Terminal line per key.
 *
 * installKeyRouter() is called ONCE by the app shell at module load, before
 * React mounts, so its capture listener runs before any listener a mounted
 * component adds. No other file listens to keys (tests/keyRouter.gate.test.ts:
 * no allowlist); a component that needs a held modifier reads
 * useHeldModifier, never a keydown / keyup of its own.
 */
import { useSyncExternalStore } from "react";
import { defaultSurfaceFor, getSurface, isModalOpen, onSurfacesChanged, type KeyInfo } from "../kernel/registry/surfaces";
import { dispatch } from "../kernel/commands/bus";
import { useApp } from "../state/appStore";
import { useProjects } from "../projects/projectsStore";
import { lastMouse } from "../canvas/mouseTracker";
import { routeBubble, routeCapture, isZoomGuardKey, type Decision, type RouteEnv } from "./route";
import { keyId, keyInfoOf, type KeyEventLike } from "./keyInfo";
import { comboFromEvent, keyMatches } from "./keymap";

/* ------------------------------------------------------------------ the DOM seam (tests replace it) */

interface RouterDom {
  /** the surface whose root is under the last pointer position */
  pointerSurface: () => string | null;
  /** does the surface have a mounted, visible root? */
  isLive: (id: string) => boolean;
}

function surfaceOf(el: unknown): string | null {
  const root = (el as { closest?: (s: string) => Element | null } | null)?.closest?.("[data-surface]");
  return root?.getAttribute("data-surface") ?? null;
}

const browserDom: RouterDom = {
  pointerSurface: () => (typeof document === "undefined" ? null : surfaceOf(document.elementFromPoint(lastMouse.x, lastMouse.y))),
  isLive: (id) => {
    if (typeof document === "undefined") return false;
    const el = document.querySelector<HTMLElement>(`[data-surface="${id.replace(/["\\]/g, "\\$&")}"]`);
    return !!el && rootShown(el);
  },
};

/** the part of an element `rootShown` reads (tests pass a plain object) */
export interface ShownLike {
  checkVisibility?: (options?: { checkVisibilityCSS?: boolean; visibilityProperty?: boolean }) => boolean;
  offsetParent: unknown;
}

/**
 * Is a surface root on screen? The canvas hides under another tab with
 * `visibility: hidden` and keeps its layout (C8), so "laid out" is not
 * enough: the visibility property counts too. A tab change already resets
 * the active surface; this keeps a surface on the hidden canvas (the canvas,
 * the strip under it) from counting as live if something activates it while
 * another tab shows (content-visibility: hidden hides it from the default
 * check as well, but this check must not lean on one CSS declaration).
 */
export function rootShown(el: ShownLike): boolean {
  if (typeof el.checkVisibility === "function") return el.checkVisibility({ checkVisibilityCSS: true, visibilityProperty: true });
  if (el.offsetParent === null) return false;
  return typeof getComputedStyle !== "function" || getComputedStyle(el as unknown as Element).visibility !== "hidden";
}
let dom: RouterDom = browserDom;

/* ------------------------------------------------------------------ state */

/** the explicitly active surface (null = the tab's default) */
let active: string | null = null;
interface Held {
  surface: string;
  modal: boolean;
  up: () => void;
}
const held = new Map<string, Held>();
/** keys consumed in capture whose keyup must be prevented too */
const consumedUp = new Set<string>();
const routerPrevented = new WeakSet<object>();
const decidedInCapture = new WeakSet<object>();
const activeListeners = new Set<(id: string) => void>();
const mods = { alt: false, shift: false, ctrl: false };
const modListeners = new Set<() => void>();

export interface DecisionEntry {
  at: number;
  combo: string;
  decision: Decision;
}
const RING = 64;
let ring: DecisionEntry[] = [];

/* ------------------------------------------------------------------ surfaces */

/** the active surface, validated: a live root, else the default surface of the tab showing */
export function activeSurface(): string {
  if (active && dom.isLive(active)) return active;
  return defaultSurfaceFor(useApp.getState().view);
}

export function pointerSurface(): string | null {
  return dom.pointerSurface();
}

/** does the surface have a mounted, visible root right now? (the cheatsheet lists the surfaces on screen) */
export function isSurfaceLive(id: string): boolean {
  return dom.isLive(id);
}

function notifyActive(): void {
  const id = activeSurface();
  for (const cb of [...activeListeners]) cb(id);
}

/** a surface opened BY a gesture claims the keys (the Library preview on mount) */
export function activateSurface(id: string): void {
  if (active === id) return;
  active = id;
  notifyActive();
}

export function subscribeActive(cb: (id: string) => void): () => void {
  activeListeners.add(cb);
  return () => void activeListeners.delete(cb);
}

function activateFrom(target: unknown): void {
  const id = surfaceOf(target);
  if (id && id !== active) {
    active = id;
    notifyActive();
  }
}

/* ------------------------------------------------------------------ holds */

function safe(fn: () => void): void {
  try {
    fn();
  } catch (e) {
    console.warn("[keys] a key handler threw", e);
  }
}

function release(id: string): void {
  const h = held.get(id);
  if (!h) return;
  held.delete(id);
  safe(h.up);
}

/** every hold ends (window blur, the page hidden) */
export function releaseAllHolds(): void {
  for (const id of [...held.keys()]) release(id);
  consumedUp.clear();
}

/** a surface or modal that unregistered takes its running holds with it */
function releaseOrphans(): void {
  for (const [id, h] of [...held]) if (h.modal ? !isModalOpen(h.surface) : !getSurface(h.surface)) release(id);
}

/* ------------------------------------------------------------------ the decision log */

function record(k: KeyInfo, decision: Decision): void {
  const combo = comboFromEvent({ key: k.key, ctrlKey: k.ctrl, metaKey: false, shiftKey: k.shift, altKey: k.alt }) ?? k.key;
  ring = ring.length >= RING ? [...ring.slice(ring.length - RING + 1), { at: Date.now(), combo, decision }] : [...ring, { at: Date.now(), combo, decision }];
}

/** the last 64 decisions (newest last): why a key did — or did not — do something */
export function lastDecisions(): readonly DecisionEntry[] {
  return ring;
}

/* ------------------------------------------------------------------ the handlers */

interface KeyEventish extends KeyEventLike {
  defaultPrevented?: boolean;
  preventDefault(): void;
  stopImmediatePropagation?(): void;
}

function env(): RouteEnv {
  return {
    view: useApp.getState().view,
    projectOpen: useProjects.getState().activeId !== null,
    active: activeSurface(),
    pointer: () => dom.pointerSurface(),
    matches: keyMatches,
  };
}

function prevent(e: KeyEventish): void {
  e.preventDefault();
  routerPrevented.add(e);
}

function execute(d: Decision, id: string): void {
  if (d.kind === "run") {
    const r = d.result;
    if ("command" in r) void dispatch(r.command, r.params, { source: "keyboard" });
    else safe(r.run);
  } else if (d.kind === "hold") {
    held.set(id, { surface: d.surface, modal: !getSurface(d.surface) && isModalOpen(d.surface), up: d.hold.up });
    safe(d.hold.down);
  }
}

function trackMods(e: KeyEventLike): void {
  const next = { alt: e.altKey, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey };
  if (next.alt === mods.alt && next.shift === mods.shift && next.ctrl === mods.ctrl) return;
  Object.assign(mods, next);
  for (const l of [...modListeners]) l();
}

function clearMods(): void {
  if (!mods.alt && !mods.shift && !mods.ctrl) return;
  Object.assign(mods, { alt: false, shift: false, ctrl: false });
  for (const l of [...modListeners]) l();
}

function onKeyDownCapture(e: KeyEventish): void {
  trackMods(e);
  const k = keyInfoOf(e);
  const id = keyId(k);
  if (held.has(id)) {
    // a held key auto-repeats: swallowed wherever the pointer went (no toggle storm)
    prevent(e);
    e.stopImmediatePropagation?.();
    decidedInCapture.add(e);
    return;
  }
  if (isZoomGuardKey(k)) prevent(e); // C2: the router's OWN prevent, so the bubble half still routes Ctrl+= to a zoom
  const d = routeCapture(k, env());
  if (!d) return;
  decidedInCapture.add(e);
  record(k, d);
  if (d.kind === "native") return;
  prevent(e);
  e.stopImmediatePropagation?.();
  consumedUp.add(id);
  execute(d, id);
}

function onKeyDownBubble(e: KeyEventish): void {
  if (decidedInCapture.has(e)) return; // B0
  const k = keyInfoOf(e);
  const d = routeBubble(k, env(), !!e.defaultPrevented && !routerPrevented.has(e));
  record(k, d);
  if (d.kind === "native") return;
  prevent(e);
  execute(d, keyId(k));
}

function onKeyUp(e: KeyEventish): void {
  trackMods(e);
  const id = keyId({ code: e.code ?? "", key: e.key });
  release(id);
  if (consumedUp.delete(id)) e.preventDefault();
}

/* ------------------------------------------------------------------ install */

let uninstall: (() => void) | null = null;

/** idempotent; the app shell calls it once at module load (replaces useShortcuts) */
export function installKeyRouter(): () => void {
  if (uninstall) return uninstall;
  if (typeof window === "undefined") return () => {};
  const down = (e: KeyboardEvent) => onKeyDownCapture(e);
  const bubble = (e: KeyboardEvent) => onKeyDownBubble(e);
  const up = (e: KeyboardEvent) => onKeyUp(e);
  const blur = () => {
    releaseAllHolds();
    clearMods();
  };
  const visibility = () => {
    if (document.visibilityState === "hidden") blur();
  };
  const pointer = (e: Event) => activateFrom(e.target);
  window.addEventListener("keydown", down, true);
  window.addEventListener("keydown", bubble);
  window.addEventListener("keyup", up, true);
  window.addEventListener("blur", blur);
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("pointerdown", pointer, true);
  window.addEventListener("focusin", pointer, true);
  let view = useApp.getState().view;
  const offView = useApp.subscribe((s) => {
    if (s.view === view) return;
    view = s.view;
    active = null; // a tab change resets the keys to that tab's default surface
    releaseAllHolds();
    notifyActive();
  });
  const offSurfaces = onSurfacesChanged(releaseOrphans);
  uninstall = () => {
    window.removeEventListener("keydown", down, true);
    window.removeEventListener("keydown", bubble);
    window.removeEventListener("keyup", up, true);
    window.removeEventListener("blur", blur);
    document.removeEventListener("visibilitychange", visibility);
    window.removeEventListener("pointerdown", pointer, true);
    window.removeEventListener("focusin", pointer, true);
    offView();
    offSurfaces();
    releaseAllHolds();
    uninstall = null;
  };
  return uninstall;
}

/** is a modifier held right now (the zoom tool's Alt cursor)? One subscription to the router's key state — no listener of its own */
export function useHeldModifier(m: "alt" | "shift" | "ctrl"): boolean {
  return useSyncExternalStore(
    (cb) => {
      modListeners.add(cb);
      return () => void modListeners.delete(cb);
    },
    () => mods[m],
    () => false,
  );
}

/**
 * Tests: drive the router's handlers with plain event objects and a stub DOM.
 * `reset` forgets the active surface, the holds, the ring and the modifiers.
 */
export const routerForTests = {
  keydown(e: KeyEventish): void {
    onKeyDownCapture(e);
    onKeyDownBubble(e);
  },
  capture: onKeyDownCapture,
  bubble: onKeyDownBubble,
  keyup: onKeyUp,
  blur(): void {
    releaseAllHolds();
    clearMods();
  },
  releaseOrphans,
  pointerDown: activateFrom,
  setDom(d: RouterDom | null): void {
    dom = d ?? browserDom;
  },
  held: (): string[] => [...held.keys()],
  /** the modifiers useHeldModifier reads */
  modifiers: (): { alt: boolean; shift: boolean; ctrl: boolean } => ({ ...mods }),
  reset(): void {
    active = null;
    held.clear();
    consumedUp.clear();
    ring = [];
    Object.assign(mods, { alt: false, shift: false, ctrl: false });
  },
};
