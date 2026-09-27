/**
 * The live tier (the node standard, S3 part 2 / I9): which cards render
 * their interactive LIVE body. Every other card is a STILL — a pure body with
 * no store subscription, no effect, no `<video>` / `<textarea>` / `<select>`.
 *
 * A card is live while ONE of these holds:
 * - `drag`    — it is the card under the pointer of a node drag (React Flow's
 *               per-node `dragging`; the other cards of a group drag stay still);
 * - `popover` — its NodePopover is open;
 * - `edit`    — a field inside its live body has focus (`setEditing`), or a
 *               prompt focus request names it (`useApp.focusPromptId`: the
 *               "+" menu's new generator — its live body takes the focus);
 * - `select`  — it is selected AND at most LIVE_SELECT_MAX cards are
 *               (Ctrl+A over 400 cards never makes 400 live bodies);
 * - `hover`   — the ONE app hover intent chose it (src/media/card/cardHover.ts:
 *               150 ms of stillness after a real pointer move, never during a
 *               gesture — the same intent that starts a card's hover video).
 * The manifest's `ui.liveOn` switches the select / hover / edit triggers off
 * per type (default all three); drag and popover always count.
 *
 * Leaving live waits LIVE_LINGER_MS, so a pointer brushing past a card's edge
 * or a click that re-selects never swaps the body back and forth. Entering
 * is immediate: `useLive` reads the trigger synchronously, so a card that is
 * selected renders its live body on that very render.
 *
 * `createLiveTracker` is pure over injected timers (tests drive it with fake
 * ones); `nodeLive()` is the app's one tracker, wired once to the hover slot
 * (`useApp.hover`) and to the selection count (the graph index's keys).
 */
import { useCallback, useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import type { LiveTrigger } from "../../kernel/protocol/nodeUi";
import { useApp } from "../../state/appStore";
import { canvasIndex } from "../../state/canvasIndex";

/** a card leaves the live tier this long after its last trigger ended */
export const LIVE_LINGER_MS = 300;
/** selection makes a card live only while at most this many cards are selected */
export const LIVE_SELECT_MAX = 8;
/** the triggers a manifest may switch off; drag and popover always count */
export const DEFAULT_LIVE_ON: readonly LiveTrigger[] = Object.freeze(["select", "hover", "edit"]);

export type LiveCause = "drag" | "popover" | "edit" | "select" | "hover";

export interface LiveInputs {
  selected: boolean;
  hovered: boolean;
  editing: boolean;
  dragging: boolean;
  popover: boolean;
}

export interface LiveState {
  readonly live: boolean;
  /** what made the card live (kept while it stays live); null when still */
  readonly cause: LiveCause | null;
}

const NO_INPUTS: LiveInputs = Object.freeze({ selected: false, hovered: false, editing: false, dragging: false, popover: false });
export const STILL: LiveState = Object.freeze({ live: false, cause: null });

/** The trigger that holds now, in priority order; null = none (pure). */
export function liveCause(i: LiveInputs, selectedCount: number, liveOn: readonly LiveTrigger[] = DEFAULT_LIVE_ON): LiveCause | null {
  if (i.dragging) return "drag";
  if (i.popover) return "popover";
  if (i.editing && liveOn.includes("edit")) return "edit";
  if (i.selected && selectedCount <= LIVE_SELECT_MAX && liveOn.includes("select")) return "select";
  if (i.hovered && liveOn.includes("hover")) return "hover";
  return null;
}

export interface LiveTrackerDeps {
  setTimeout(cb: () => void, ms: number): unknown;
  clearTimeout(h: unknown): void;
  /** default LIVE_LINGER_MS */
  lingerMs?: number;
}

export interface LiveTracker {
  /** merge inputs for one card (and its manifest's liveOn) and re-decide it */
  update(id: string, patch: Partial<LiveInputs>, liveOn?: readonly LiveTrigger[]): void;
  /** how many cards are selected (re-decides every selected card) */
  setSelectedCount(n: number): void;
  selectedCount(): number;
  /** the card's state (the same object until it changes — a useSyncExternalStore snapshot) */
  get(id: string): LiveState;
  /** the trigger that would hold with these inputs merged in (no state change) */
  causeWith(id: string, patch: Partial<LiveInputs>, liveOn?: readonly LiveTrigger[]): LiveCause | null;
  inputs(id: string): Readonly<LiveInputs>;
  /** called when THIS card's state changed */
  subscribe(id: string, cb: () => void): () => void;
  /** the card unmounted: drop its entry and any linger timer */
  forget(id: string): void;
  dispose(): void;
}

interface Entry {
  inputs: LiveInputs;
  liveOn: readonly LiveTrigger[];
  state: LiveState;
  timer: unknown;
}

export function createLiveTracker(d: LiveTrackerDeps): LiveTracker {
  const linger = d.lingerMs ?? LIVE_LINGER_MS;
  const entries = new Map<string, Entry>();
  const listeners = new Map<string, Set<() => void>>();
  let selected = 0;

  const notify = (id: string) => {
    const set = listeners.get(id);
    if (set) for (const cb of [...set]) cb();
  };
  const entry = (id: string): Entry => {
    let e = entries.get(id);
    if (!e) {
      e = { inputs: { ...NO_INPUTS }, liveOn: DEFAULT_LIVE_ON, state: STILL, timer: null };
      entries.set(id, e);
    }
    return e;
  };
  const clear = (e: Entry) => {
    if (e.timer !== null) d.clearTimeout(e.timer);
    e.timer = null;
  };
  const decide = (id: string, e: Entry) => {
    const cause = liveCause(e.inputs, selected, e.liveOn);
    if (cause) {
      clear(e);
      if (!e.state.live) {
        e.state = { live: true, cause };
        notify(id);
      }
      return;
    }
    if (!e.state.live || e.timer !== null) return;
    e.timer = d.setTimeout(() => {
      e.timer = null;
      if (liveCause(e.inputs, selected, e.liveOn)) return;
      e.state = STILL;
      notify(id);
    }, linger);
  };

  return {
    update(id, patch, liveOn) {
      const e = entry(id);
      e.inputs = { ...e.inputs, ...patch };
      if (liveOn) e.liveOn = liveOn;
      decide(id, e);
    },
    setSelectedCount(n) {
      if (n === selected) return;
      selected = n;
      for (const [id, e] of entries) if (e.inputs.selected) decide(id, e);
    },
    selectedCount: () => selected,
    get: (id) => entries.get(id)?.state ?? STILL,
    causeWith(id, patch, liveOn) {
      const e = entries.get(id);
      return liveCause({ ...(e?.inputs ?? NO_INPUTS), ...patch }, selected, liveOn ?? e?.liveOn ?? DEFAULT_LIVE_ON);
    },
    inputs: (id) => entries.get(id)?.inputs ?? NO_INPUTS,
    subscribe(id, cb) {
      let set = listeners.get(id);
      if (!set) listeners.set(id, (set = new Set()));
      set.add(cb);
      return () => {
        set!.delete(cb);
        if (set!.size === 0 && listeners.get(id) === set) listeners.delete(id);
      };
    },
    forget(id) {
      const e = entries.get(id);
      if (!e) return;
      clear(e);
      entries.delete(id);
    },
    dispose() {
      for (const e of entries.values()) clear(e);
      entries.clear();
      listeners.clear();
    },
  };
}

let app: LiveTracker | null = null;

/** the app's one live tracker (armed on first use: the hover slot and the selection count feed it) */
export function nodeLive(): LiveTracker {
  if (app) return app;
  const t = createLiveTracker({
    setTimeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  });
  // the hover slot is written by the one hover intent (cardHover): route its changes to the two cards involved
  let hovered = useApp.getState().hover?.nodeId ?? null;
  if (hovered) t.update(hovered, { hovered: true });
  useApp.subscribe((s) => {
    const next = s.hover?.nodeId ?? null;
    if (next === hovered) return;
    const prev = hovered;
    hovered = next;
    if (prev) t.update(prev, { hovered: false });
    if (next) t.update(next, { hovered: true });
  });
  // a prompt focus request (the "+" menu's new generator: useApp.focusPromptId) makes that card live as EDITED, so its
  // live body mounts and takes the focus; the body's blur (or a focus that did not take) ends the edit
  let focusReq = useApp.getState().focusPromptId;
  if (focusReq) t.update(focusReq, { editing: true });
  useApp.subscribe((s) => {
    if (s.focusPromptId === focusReq) return;
    focusReq = s.focusPromptId;
    if (focusReq) t.update(focusReq, { editing: true });
  });
  t.setSelectedCount(canvasIndex.current().keys.selectedCount);
  canvasIndex.subscribe(() => t.setSelectedCount(canvasIndex.current().keys.selectedCount));
  app = t;
  return t;
}

/**
 * One card's tier. `selected` / `dragging` are React Flow's node props; the
 * hover, edit and popover inputs arrive through the tracker. Entering live is
 * synchronous (no still frame first); leaving lingers LIVE_LINGER_MS.
 */
export function useLive(id: string, selected: boolean, dragging: boolean, liveOn: readonly LiveTrigger[] = DEFAULT_LIVE_ON): LiveState {
  const t = nodeLive();
  const subscribe = useCallback((cb: () => void) => t.subscribe(id, cb), [t, id]);
  const get = useCallback(() => t.get(id), [t, id]);
  const state = useSyncExternalStore(subscribe, get, get);
  useLayoutEffect(() => {
    t.update(id, { selected, dragging }, liveOn);
  }, [t, id, selected, dragging, liveOn]);
  useEffect(() => () => t.forget(id), [t, id]);
  if (state.live) return state;
  const cause = t.causeWith(id, { selected, dragging }, liveOn);
  return cause ? { live: true, cause } : STILL;
}

/** A live body's field took or lost the focus (the card stays live while editing). */
export function setNodeEditing(id: string, on: boolean): void {
  nodeLive().update(id, { editing: on });
}
