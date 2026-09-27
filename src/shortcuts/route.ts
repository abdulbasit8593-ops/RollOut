/**
 * The key router's DECISION, pure: which surface owns a key event and what
 * it does. No DOM and no listener here (src/shortcuts/router.ts wires the
 * events); the surfaces come from the kernel registry, the environment (the
 * tab, the project gate, the active and pointer surfaces, the matcher) is
 * injected — so every routing case is a Node test (tests/keyRouter.test.ts).
 *
 * CAPTURE (window keydown, capture phase), in this order:
 *   C0 composing (IME) or a "Process" / "Dead" key → native
 *   C1 the target owns every key (data-keys="all", the Settings recorder) → native
 *   C2 the browser zoom chords (Ctrl + = + - _ 0) are prevented by the router (router.ts; the key still routes)
 *   C3 the chrome surface: F8, Ctrl+K — on every tab, the gate, even inside a text field
 *   C4 the top modal: its binding runs; unbound + block → native "modal-block" (nothing below runs).
 *      Before the project gate: a modal that is open owns its keys wherever it
 *      shows (the command palette on the project gate closes on Escape)
 *   C5 no project open → native
 *   C6 a text field → null (the input keeps its keys; bubble says "editable")
 *   C7 pointer-routed bindings (plain Space) of the surface UNDER THE POINTER — its own table
 *      only: a pointer key belongs to that surface, so over the Inspector or
 *      the Navigator (which extend the canvas for every OTHER key) Space is
 *      not the canvas's pan hold; with no binding there it stays native
 * BUBBLE (window keydown, bubble phase — only if no element stopped the event):
 *   B1 an element prevented it (not the router) → native "element" (the widget contract)
 *   B2 a text field, or a target that owns the key (a slider's arrows) → native
 *   B3 the ACTIVE surface's chain (owner → extends → tab root → app), pointer-routed rows skipped
 *   B4 nothing ran → native "unbound" (no preventDefault)
 * A binding whose run returns null is "not mine right now": the walk goes on.
 */
import { CHROME_SURFACE, NAV_KEYS, chainOf, getSurface, topModal, type Binding, type KeyInfo, type KeyMatch, type KeyResult } from "../kernel/registry/surfaces";

export interface RouteEnv {
  view: string;
  projectOpen: boolean;
  /** the active surface, already validated (a live root, else the tab's default) */
  active: string;
  /** the surface under the pointer — asked only when a pointer-routed key needs it (one elementFromPoint per press) */
  pointer: () => string | null;
  matches: (k: KeyInfo, m: KeyMatch) => boolean;
}

export type NativeReason = "composing" | "recorder" | "no-project" | "modal-block" | "editable" | "owned" | "element" | "unbound";

export type Decision =
  | { kind: "native"; reason: NativeReason }
  | { kind: "run"; phase: "capture" | "bubble"; owner: string; surface: string; binding: string; result: Exclude<KeyResult, null> }
  | { kind: "hold"; owner: string; surface: string; binding: string; hold: NonNullable<Binding["hold"]> }
  /** matched, but a repeat of a repeat:"ignore" binding (or of a hold): prevented, nothing runs */
  | { kind: "swallow"; owner: string; surface: string; binding: string };

const native = (reason: NativeReason): Decision => ({ kind: "native", reason });

const ZOOM_KEYS = new Set(["=", "+", "-", "_", "0"]);
/** C2: the WebView's zoom chords — the UI never zooms (the router prevents them and still routes the key: Ctrl+= is view.zoomIn) */
export function isZoomGuardKey(k: KeyInfo): boolean {
  return k.ctrl && !k.alt && ZOOM_KEYS.has(k.key);
}

interface Walk {
  phase: "capture" | "bubble";
  owner: string;
  surface: string;
  /** only pointer-routed rows (C7) / skip them (B3) / take every row (chrome, modals) */
  route: "pointer" | "active" | "any";
}

/** the first binding of a table that matches AND says "mine"; null when none does */
function walk(bindings: readonly Binding[], k: KeyInfo, env: RouteEnv, w: Walk): Decision | null {
  for (const b of bindings) {
    const pointerRow = b.route === "pointer";
    if (w.route === "pointer" && !pointerRow) continue;
    if (w.route === "active" && pointerRow) continue;
    if (k.target.editable && !b.inEditable) continue;
    if (!env.matches(k, b.match)) continue;
    if (b.hold) {
      if (k.repeat) return { kind: "swallow", owner: w.owner, surface: w.surface, binding: b.id };
      return { kind: "hold", owner: w.owner, surface: w.surface, binding: b.id, hold: b.hold };
    }
    const result = b.run ? b.run(k, { owner: w.owner, surface: w.surface }) : null;
    if (!result) continue;
    if (k.repeat && b.repeat === "ignore") return { kind: "swallow", owner: w.owner, surface: w.surface, binding: b.id };
    return { kind: "run", phase: w.phase, owner: w.owner, surface: w.surface, binding: b.id, result };
  }
  return null;
}

/** the capture half: a decision, or null = let the element see the key (then the bubble half decides) */
export function routeCapture(k: KeyInfo, env: RouteEnv): Decision | null {
  if (k.composing || k.key === "Process" || k.key === "Dead") return native("composing"); // C0
  if (k.target.owns === "all") return native("recorder"); // C1
  const chrome = getSurface(CHROME_SURFACE); // C3
  if (chrome) {
    const d = walk(chrome.bindings, k, env, { phase: "capture", owner: CHROME_SURFACE, surface: CHROME_SURFACE, route: "any" });
    if (d) return d;
  }
  const modal = topModal(); // C4
  if (modal) {
    const d = walk(modal.bindings, k, env, { phase: "capture", owner: modal.id, surface: modal.id, route: "any" });
    if (d) return d;
    if (modal.block) return native("modal-block");
  }
  if (!env.projectOpen) return native("no-project"); // C5
  if (k.target.editable) return null; // C6
  const pointer = env.pointer(); // C7: the pointer surface's OWN table — never a parent's (Space over the Inspector is not the canvas's pan)
  const under = pointer ? getSurface(pointer) : undefined;
  if (under) {
    const d = walk(under.bindings, k, env, { phase: "capture", owner: under.id, surface: under.id, route: "pointer" });
    if (d) return d;
  }
  return null;
}

/** the bubble half: runs only when capture returned null and no element stopped the event */
export function routeBubble(k: KeyInfo, env: RouteEnv, handledByElement: boolean): Decision {
  if (handledByElement) return native("element"); // B1
  if (k.target.editable) return native("editable"); // B2
  if (k.target.owns === "own") return native("owned");
  if (k.target.owns === "nav" && (NAV_KEYS as readonly string[]).includes(k.key)) return native("owned");
  for (const s of chainOf(env.active, env.view)) {
    const d = walk(s.bindings, k, env, { phase: "bubble", owner: env.active, surface: s.id, route: "active" }); // B3
    if (d) return d;
  }
  return native("unbound"); // B4
}
