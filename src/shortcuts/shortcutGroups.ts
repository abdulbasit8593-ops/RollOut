/**
 * The keys as people read them: grouped by SURFACE (the key router's regions:
 * the canvas, the canvas tab, the strip under it, the Studio timeline, the
 * Library preview, every tab …), never by a hand-kept category — the groups
 * are built from the registered surfaces themselves, so a key that works is a
 * row, and a row is a key that works. Two readers:
 *  - the `?` cheatsheet (cheatsheetGroups): the surfaces the user is in right
 *    now — the active surface's chain, the tab's default surface, every other
 *    surface on screen, then the tab root, every tab (`app`) and everywhere
 *    (`chrome`); the canvas gestures (display-only SHORTCUTS rows) join the
 *    Canvas group;
 *  - Settings → Shortcuts (settingsGroups): every registered surface with
 *    keys (two surfaces carrying the same table — the Studio timeline and the
 *    strip under the canvas — show once), then the rebindable keys no
 *    registered surface binds.
 * Each group carries its CLASHES: two bindings inside ONE surface on the same
 * key (the same display, or a user's rebind that a fixed key of that surface
 * also answers). Only the first one ever runs there, so the page warns; the
 * same key on two DIFFERENT surfaces is legal (the owner decides) and is not
 * a clash. Pure over the registry and the keymap (Node-testable).
 */
import { APP_SURFACE, CHROME_SURFACE, chainOf, defaultSurfaceFor, getSurface, listSurfaces, type Binding, type KeyInfo, type SurfaceSpec } from "../kernel/registry/surfaces";
import { SHORTCUTS, displayOf, keyMatches, keyOf, listKeyActions, useKeymap, type KeyAction } from "./keymap";

export interface ShortcutRow {
  /** the binding id (a rebindable row: the action id in the "other" group) */
  id: string;
  label: string;
  /** what to print for the key (a rebindable key: the user's combo) */
  keys: string;
  /** the rebindable action id, when the row is editable in Settings */
  action?: string;
}

/** two or more bindings of one surface on the same key: only the first runs there */
export interface KeyClash {
  keys: string;
  ids: string[];
  labels: string[];
}

export interface ShortcutGroup {
  /** the surface id ("a+b" when two surfaces with one table merged; OTHER_GROUP for the unbound rebindable keys) */
  id: string;
  label: string;
  rows: ShortcutRow[];
  clashes: KeyClash[];
}

/** the surface whose group shows the canvas gestures (the SHORTCUTS rows with no surface: display only) */
export const GESTURE_GROUP = "canvas";
/** Settings: the rebindable keys no registered surface binds (a viewer or panel that opens on demand, a disabled plugin's) */
export const OTHER_GROUP = "other";

const norm = (keys: string): string => keys.replace(/\s+/g, "").toLowerCase();
const isRoot = (id: string): boolean => id === APP_SURFACE || id === CHROME_SURFACE || id.startsWith("tab:");

/** a combo in the KEY_ACTIONS grammar ("Ctrl+Shift+Z", "Space", "Shift+1") as the key press it names; null when empty */
export function comboKeyInfo(combo: string): KeyInfo | null {
  if (!combo) return null;
  const cut = combo.length > 1 ? combo.lastIndexOf("+", combo.length - 2) : -1;
  const mods = cut > 0 ? combo.slice(0, cut).split("+") : [];
  const name = cut > 0 ? combo.slice(cut + 1) : combo;
  const shift = mods.includes("Shift");
  const letter = /^[a-z]$/i.test(name);
  const key = name === "Space" ? " " : letter ? (shift ? name.toUpperCase() : name.toLowerCase()) : name;
  const code = name === "Space" ? "Space" : letter ? `Key${name.toUpperCase()}` : /^\d$/.test(name) ? `Digit${name}` : "";
  return {
    key,
    code,
    ctrl: mods.includes("Ctrl"),
    shift,
    alt: mods.includes("Alt"),
    repeat: false,
    composing: false,
    target: { editable: false, owns: "none", inTextarea: false, inFormControl: false },
  };
}

const isOverridden = (actionId: string): boolean => actionId in useKeymap.getState().overrides;

/**
 * The clashes inside ONE surface's table: bindings that print the same key,
 * and a rebindable key the user moved onto a key another binding of the table
 * answers (a fixed row matches by predicate, so the display alone cannot see
 * it). Defaults never clash (tests/surfaces.registry.test.ts pins every
 * table); a probe runs only for the user's own rebinds.
 */
export function clashesIn(bindings: readonly Binding[], overridden: (actionId: string) => boolean = isOverridden): KeyClash[] {
  const sets = new Map<string, { keys: string; members: Binding[] }>();
  const note = (keys: string, members: Binding[]) => {
    const ids = [...new Set(members.map((b) => b.id))].sort();
    if (ids.length < 2) return;
    const sig = ids.join("\n");
    if (!sets.has(sig)) sets.set(sig, { keys, members: ids.map((id) => members.find((b) => b.id === id)!) });
  };
  const byKeys = new Map<string, Binding[]>();
  for (const b of bindings) {
    const k = norm(displayOf(b.match));
    if (!k) continue;
    byKeys.set(k, [...(byKeys.get(k) ?? []), b]);
  }
  for (const list of byKeys.values()) note(displayOf(list[0].match), list);
  for (const b of bindings) {
    if (!("action" in b.match) || !overridden(b.match.action)) continue;
    const combo = keyOf(b.match.action);
    const k = comboKeyInfo(combo);
    if (!k) continue;
    const hit = bindings.filter((o) => o !== b && keyMatches(k, o.match));
    if (hit.length) note(combo, [b, ...hit]);
  }
  return [...sets.values()].map(({ keys, members }) => ({ keys, ids: members.map((b) => b.id), labels: members.map((b) => b.label) }));
}

/** a binding as a row */
export function rowOf(b: Binding): ShortcutRow {
  return { id: b.id, label: b.label, keys: displayOf(b.match), ...("action" in b.match ? { action: b.match.action } : {}) };
}

function groupOf(spec: SurfaceSpec): ShortcutGroup {
  return { id: spec.id, label: spec.label, rows: spec.bindings.map(rowOf), clashes: clashesIn(spec.bindings) };
}

/**
 * The `?` cheatsheet: the surfaces the user is in — the active surface and
 * its declared parents, the tab's default surface, every other surface on
 * screen (`isLive`), then the tab root, every tab, everywhere. A surface
 * with no keys is left out; the canvas gestures join the Canvas group.
 */
export function cheatsheetGroups(view: string, active: string, isLive: (id: string) => boolean): ShortcutGroup[] {
  const own: string[] = [];
  const add = (id: string) => void (!isRoot(id) && !own.includes(id) && own.push(id));
  for (const s of chainOf(active, view)) add(s.id);
  for (const s of chainOf(defaultSurfaceFor(view), view)) add(s.id);
  for (const s of listSurfaces()) if (!isRoot(s.id) && isLive(s.id)) add(s.id);
  const ids = [...own, `tab:${view}`, APP_SURFACE, CHROME_SURFACE];
  const groups: ShortcutGroup[] = [];
  for (const id of ids) {
    const spec = getSurface(id);
    if (!spec) continue;
    const g = groupOf(spec);
    if (id === GESTURE_GROUP) g.rows.push(...SHORTCUTS.filter((r) => r.surface === null).map((r) => ({ id: r.id, label: r.label, keys: r.keys })));
    if (g.rows.length) groups.push(g);
  }
  return groups;
}

/**
 * Settings → Shortcuts: every registered surface that has keys, in
 * registration order (the core's first); surfaces carrying the SAME table
 * show once under both names; then the rebindable keys no surface binds.
 */
export function settingsGroups(surfaces: readonly SurfaceSpec[] = listSurfaces(), actions: readonly KeyAction[] = listKeyActions()): ShortcutGroup[] {
  const groups: ShortcutGroup[] = [];
  const bySig = new Map<string, ShortcutGroup>();
  for (const s of surfaces) {
    if (!s.bindings.length) continue;
    const sig = s.bindings.map((b) => b.id).join("\n");
    const same = bySig.get(sig);
    if (same) {
      same.id = `${same.id}+${s.id}`;
      same.label = `${same.label} · ${s.label}`;
      continue;
    }
    const g = groupOf(s);
    bySig.set(sig, g);
    groups.push(g);
  }
  const bound = new Set(groups.flatMap((g) => g.rows.map((r) => r.action).filter((a): a is string => !!a)));
  const rest = actions.filter((a) => !bound.has(a.id));
  if (rest.length) groups.push({ id: OTHER_GROUP, label: "Other keys (viewers and panels that open on demand)", rows: rest.map((a) => ({ id: a.id, label: a.label, keys: keyOf(a.id), action: a.id })), clashes: [] });
  return groups;
}
