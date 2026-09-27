/**
 * Key surfaces: the one rule for who owns a key press. Every key event has ONE
 * owner, and the owner depends on where the user is, never on who registered
 * first. A SURFACE is a region of the app with its own key table (the canvas,
 * the Studio strip, the Library preview …); its DOM root carries
 * `data-surface="<id>"`. The router (src/shortcuts/router.ts) decides which
 * surface owns an event and walks that surface's table, then the parents it
 * DECLARED (`extends`), then the tab root, then `app` — never a sibling.
 *
 * Pure registry: no DOM, no React, no store. The DOM half (which root was
 * clicked, what is under the pointer) lives in the router; the decision
 * itself is src/shortcuts/route.ts, testable in Node.
 */
import { KernelError } from "../protocol/errors";

export type RepeatPolicy = "ignore" | "allow";

/** what the event's target is, as far as keys are concerned (src/shortcuts/keyInfo.ts reads it off the DOM) */
export interface TargetInfo {
  /** a place people TYPE: a text input, textarea, select or contenteditable */
  editable: boolean;
  /** nav: a slider (input[type=range] / [role=slider]) owns NAV_KEYS; own: [data-keys="own"] owns every key; all: [data-keys="all"] (the Settings recorder) owns even F8 / Ctrl+K */
  owns: "none" | "nav" | "own" | "all";
  /** inside a textarea */
  inTextarea: boolean;
  /** inside an input, select or button (a dialog's Enter rule) */
  inFormControl: boolean;
}

/** the keys a slider keeps for itself */
export const NAV_KEYS = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"] as const;

/** a key event as the router sees it (DOM-free) */
export interface KeyInfo {
  key: string;
  code: string;
  /** ctrlKey || metaKey (Cmd counts as Ctrl everywhere) */
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  repeat: boolean;
  composing: boolean;
  target: TargetInfo;
}

/**
 * What a binding asks for. `command` is dispatched with source "keyboard".
 * `local` is VIEW STATE ONLY (the exempt class in docs/handbook/commands.md:
 * video transport, focusing a field, the rename bar, closing a view panel);
 * the string labels it in the decision log. `null` = "not mine right now": the
 * key is NOT consumed and the walk continues up the chain.
 */
export type KeyResult = { command: string; params?: unknown } | { local: string; run: () => void } | null;

export type KeyMatch =
  /** a rebindable key action id (KEY_ACTIONS or ctx.keys) → keyOf / the user's combo */
  | { action: string }
  /** a fixed combo in the KEY_ACTIONS grammar, e.g. "Ctrl+Shift+Z" */
  | { combo: string }
  /** a fixed predicate (Ctrl+digit, arrows, "?", "+", typeahead); `display` is what a cheat sheet prints */
  | { test: (k: KeyInfo) => boolean; display: string };

/** where the walk that reached a binding started (`owner`) and whose table holds it (`surface`) */
export interface KeyContext {
  owner: string;
  surface: string;
}

export interface Binding {
  /** namespaced and unique inside its surface ("canvas.nudge", "studio.key.split") */
  id: string;
  /** the Settings / cheat-sheet row */
  label: string;
  match: KeyMatch;
  /** REQUIRED. Toggles, holds, deletes and opens: "ignore" (a held key fires once). Seek, nudge, zoom, undo: "allow" */
  repeat: RepeatPolicy;
  /** "pointer": the surface UNDER THE POINTER owns it (today only plain Space); default "active": the surface last clicked or focused */
  route?: "active" | "pointer";
  /** runs even when the target is a text field (a modal's Escape, the chrome keys) */
  inEditable?: boolean;
  /** exactly one of run | hold */
  run?: (k: KeyInfo, at: KeyContext) => KeyResult;
  /** a hold: `up` fires on keyup, window blur, the page hidden, or when the surface unregisters */
  hold?: { down: () => void; up: () => void };
}

export interface SurfaceSpec {
  /** core: "chrome" | "app" | "canvas" | "inspector" | "navigator"; tab roots "tab:<tabId>"; plugins "<ns>.<name>" */
  id: string;
  /** the Settings → Shortcuts group title */
  label: string;
  /** the ONE declared parent (inspector → canvas). Omitted = the current tab root. Never inferred from the DOM */
  extends?: string;
  /** the undo provider id (canvas | studio …); omitted = the first one up the chain */
  history?: string;
  /** tab ids whose default (reset) surface this is */
  defaultFor?: string[];
  bindings: Binding[];
  pluginId?: string;
}

/** a modal pre-empts every surface while it is on top of the stack; `block` = keys it does not bind go nowhere (its own inputs still type) */
export interface ModalSpec {
  id: string;
  block: boolean;
  bindings: Binding[];
}

export const APP_SURFACE = "app";
export const CHROME_SURFACE = "chrome";
export const tabSurfaceId = (tabId: string): string => `tab:${tabId}`;

const bad = (msg: string, fix: string) => new KernelError("BAD_MANIFEST", msg, fix);

/** a binding must declare its repeat policy and exactly one of run / hold; a hold is pointer-routed Space-like, never repeated */
export function checkBinding(b: Binding, where: string): void {
  if (!b.id || typeof b.id !== "string") throw bad(`A key binding in "${where}" has no id.`, "Give every binding a namespaced id, e.g. canvas.nudge.");
  if (b.repeat !== "ignore" && b.repeat !== "allow") throw bad(`Key binding "${b.id}" in "${where}" declares no repeat policy.`, 'Set repeat: "ignore" (toggles, deletes, opens) or "allow" (seek, nudge, zoom, undo).');
  if (!!b.run === !!b.hold) throw bad(`Key binding "${b.id}" in "${where}" must have exactly one of run / hold.`, "A press that does something once is run; a press-and-release is hold.");
}

const bases = new Map<string, SurfaceSpec>();
interface Added {
  token: number;
  bindings: Binding[];
  pluginId?: string;
}
const added = new Map<string, Added[]>();
interface ModalEntry {
  token: number;
  spec: ModalSpec;
}
let modals: ModalEntry[] = [];
let nextToken = 1;
let merged = new Map<string, SurfaceSpec>();
let listCache: SurfaceSpec[] | null = null;
const listeners = new Set<() => void>();

function changed(): void {
  merged = new Map();
  listCache = null;
  for (const l of [...listeners]) l();
}

export function registerSurface(spec: SurfaceSpec): () => void {
  if (!spec.id) throw bad("A key surface has no id.", 'Use "<namespace>.<name>", e.g. studio.strip.');
  const taken = bases.get(spec.id);
  if (taken) throw bad(`A key surface with id "${spec.id}" already exists (registered by "${taken.pluginId ?? "core"}").`, "Pick another id; surface ids are global.");
  for (const b of spec.bindings) checkBinding(b, spec.id);
  bases.set(spec.id, spec);
  changed();
  return () => {
    if (bases.get(spec.id) !== spec) return;
    bases.delete(spec.id);
    changed();
  };
}

/** a plugin (or the core) adds rows to a surface it does not own (Ctrl+R onto tab:canvas); they merge whenever that surface exists */
export function addBindings(surfaceId: string, bindings: Binding[], pluginId?: string): () => void {
  for (const b of bindings) checkBinding(b, surfaceId);
  const entry: Added = { token: nextToken++, bindings, pluginId };
  added.set(surfaceId, [...(added.get(surfaceId) ?? []), entry]);
  changed();
  return () => {
    const list = added.get(surfaceId);
    if (!list || !list.includes(entry)) return;
    const rest = list.filter((e) => e !== entry);
    if (rest.length) added.set(surfaceId, rest);
    else added.delete(surfaceId);
    changed();
  };
}

/** the surface with every added binding merged in (its own first); undefined when not registered */
export function getSurface(id: string): SurfaceSpec | undefined {
  const hit = merged.get(id);
  if (hit) return hit;
  const base = bases.get(id);
  if (!base) return undefined;
  const extra = added.get(id);
  const spec = extra?.length ? { ...base, bindings: [...base.bindings, ...extra.flatMap((e) => e.bindings)] } : base;
  merged.set(id, spec);
  return spec;
}

/** every registered surface, merged; the same array until something changes (useSyncExternalStore-safe) */
export function listSurfaces(): SurfaceSpec[] {
  if (!listCache) listCache = [...bases.keys()].map((id) => getSurface(id)!);
  return listCache;
}

export function onSurfacesChanged(cb: () => void): () => void {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

/** the parent a surface walks to next: its declared `extends`, else the tab root; a tab root walks to app; app and chrome end the walk */
function parentOf(s: SurfaceSpec, view: string): string | null {
  if (s.extends) return s.extends;
  if (s.id === APP_SURFACE || s.id === CHROME_SURFACE) return null;
  if (s.id.startsWith("tab:")) return APP_SURFACE;
  return tabSurfaceId(view);
}

/**
 * The walk for keys the owner does not bind: owner → extends … → tab:<view> →
 * app. Only registered surfaces appear; cycle-safe; no duplicates. The tab
 * root and app are always tried last, even when the owner is unknown.
 */
export function chainOf(ownerId: string, view: string): SurfaceSpec[] {
  const out: SurfaceSpec[] = [];
  const seen = new Set<string>();
  let id: string | null = ownerId;
  while (id && !seen.has(id)) {
    seen.add(id);
    const s = getSurface(id);
    if (!s) break;
    out.push(s);
    id = parentOf(s, view);
  }
  for (const tail of [tabSurfaceId(view), APP_SURFACE]) {
    if (seen.has(tail)) continue;
    seen.add(tail);
    const s = getSurface(tail);
    if (s) out.push(s);
  }
  return out;
}

/** the undo provider of a surface: the first `history` along its chain; null when none declares one */
export function historyOf(surfaceId: string, view: string): string | null {
  for (const s of chainOf(surfaceId, view)) if (s.history) return s.history;
  return null;
}

/** the surface a tab starts on (and falls back to when the active one is gone): a `defaultFor` match, else the tab root */
export function defaultSurfaceFor(view: string): string {
  for (const s of bases.values()) if (s.defaultFor?.includes(view)) return s.id;
  return tabSurfaceId(view);
}

/** push a modal; the disposer removes THAT entry wherever it sits (StrictMode's double mount leaves the stack right) */
export function pushModal(spec: ModalSpec): () => void {
  for (const b of spec.bindings) checkBinding(b, spec.id);
  const entry: ModalEntry = { token: nextToken++, spec };
  modals = [...modals, entry];
  changed();
  return () => {
    if (!modals.includes(entry)) return;
    modals = modals.filter((m) => m !== entry);
    changed();
  };
}

/** is a modal with this id anywhere on the stack? (a hold a modal started ends when it leaves) */
export function isModalOpen(id: string): boolean {
  return modals.some((m) => m.spec.id === id);
}

export function topModal(): ModalSpec | null {
  return modals.length ? modals[modals.length - 1].spec : null;
}

/** tests */
export function resetSurfaces(): void {
  bases.clear();
  added.clear();
  modals = [];
  changed();
}
