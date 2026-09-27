/**
 * The live tier and the level of detail (the node standard, S3 part 2 —
 * rebuild step N3), with fake timers:
 * - a card is live while it is dragged, has a popover, is edited, is selected
 *   (only while ≤ LIVE_SELECT_MAX cards are) or is hovered with intent; the
 *   manifest's liveOn switches select / hover / edit off;
 * - it leaves live LIVE_LINGER_MS after its last trigger, and a trigger during
 *   the linger keeps it; its state object is stable (a uSES snapshot);
 * - the hover input is the ONE hover intent: 150 ms of stillness after a real
 *   move, never while a gesture runs, never the first move after one;
 * - nextLod: enter below 0.25, leave above 0.32 (the pair the picture tiers share);
 * - the LOD writer toggles ONE class on the root, only when the settled zoom
 *   crosses, and reports each flip as a span — no React anywhere.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLiveTracker, liveCause, LIVE_LINGER_MS, LIVE_SELECT_MAX, nodeLive, STILL, type LiveInputs } from "../src/canvas/shell/nodeLive";
import { createLodWriter, LOD_CLASS, nextLod, setCanvasRootFlag, armCanvasRoot } from "../src/canvas/shell/lod";
import { createHoverIntent, HOVER_INTENT_MS } from "../src/media/card/hoverIntent";
import { COLOR_ENTER_ZOOM, COLOR_LEAVE_ZOOM } from "../src/media/tiers";
import { useApp } from "../src/state/appStore";
import { canvasStore } from "../src/state/canvasStore";
import { SCHEMA_VERSION } from "../src/types";

const none: LiveInputs = { selected: false, hovered: false, editing: false, dragging: false, popover: false };

function tracker() {
  return createLiveTracker({ setTimeout: (cb, ms) => setTimeout(cb, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) });
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("liveCause (pure)", () => {
  it("drag > popover > edit > select > hover; none = still", () => {
    expect(liveCause(none, 0)).toBeNull();
    expect(liveCause({ ...none, hovered: true }, 0)).toBe("hover");
    expect(liveCause({ ...none, hovered: true, selected: true }, 1)).toBe("select");
    expect(liveCause({ ...none, selected: true, editing: true }, 1)).toBe("edit");
    expect(liveCause({ ...none, editing: true, popover: true }, 1)).toBe("popover");
    expect(liveCause({ ...none, popover: true, dragging: true }, 1)).toBe("drag");
  });

  it(`selection makes a card live only while at most ${LIVE_SELECT_MAX} are selected`, () => {
    expect(liveCause({ ...none, selected: true }, LIVE_SELECT_MAX)).toBe("select");
    expect(liveCause({ ...none, selected: true }, LIVE_SELECT_MAX + 1)).toBeNull();
    expect(liveCause({ ...none, selected: true, hovered: true }, 400)).toBe("hover"); // Ctrl+A: only the hovered one
    expect(liveCause({ ...none, selected: true, dragging: true }, 400)).toBe("drag"); // the card under the pointer of a group drag
  });

  it("the manifest's liveOn switches select / hover / edit off; drag and popover always count", () => {
    const only = ["edit"] as const;
    expect(liveCause({ ...none, selected: true }, 1, only)).toBeNull();
    expect(liveCause({ ...none, hovered: true }, 1, only)).toBeNull();
    expect(liveCause({ ...none, editing: true }, 1, only)).toBe("edit");
    expect(liveCause({ ...none, dragging: true }, 1, [])).toBe("drag");
    expect(liveCause({ ...none, popover: true }, 1, [])).toBe("popover");
  });
});

describe("the live tracker (fake timers)", () => {
  it("enters at once, lingers LIVE_LINGER_MS after the trigger ends, then goes still", () => {
    const t = tracker();
    const calls: string[] = [];
    t.subscribe("a", () => calls.push(t.get("a").live ? "live" : "still"));
    t.update("a", { hovered: true });
    expect(t.get("a")).toEqual({ live: true, cause: "hover" });
    t.update("a", { hovered: false });
    expect(t.get("a").live).toBe(true);
    vi.advanceTimersByTime(LIVE_LINGER_MS - 1);
    expect(t.get("a").live).toBe(true);
    vi.advanceTimersByTime(1);
    expect(t.get("a")).toBe(STILL);
    expect(calls).toEqual(["live", "still"]);
  });

  it("a trigger during the linger keeps the card live (no still / live flicker), and keeps what made it live", () => {
    const t = tracker();
    const calls: number[] = [];
    t.subscribe("a", () => calls.push(1));
    t.update("a", { selected: true });
    t.update("a", { selected: false });
    vi.advanceTimersByTime(200);
    t.update("a", { hovered: true });
    vi.advanceTimersByTime(1000);
    expect(t.get("a")).toEqual({ live: true, cause: "select" });
    expect(calls).toHaveLength(1);
  });

  it("the state object is stable while nothing changes (a useSyncExternalStore snapshot)", () => {
    const t = tracker();
    t.update("a", { selected: true });
    const s = t.get("a");
    t.update("a", { selected: true });
    t.update("a", { hovered: true });
    expect(t.get("a")).toBe(s);
    expect(t.get("never")).toBe(STILL);
  });

  it(`selecting a ninth card turns the selected ones still (after the linger); deselecting back to ${LIVE_SELECT_MAX} brings them back`, () => {
    const t = tracker();
    const ids = Array.from({ length: LIVE_SELECT_MAX + 1 }, (_, i) => `c${i}`);
    t.setSelectedCount(LIVE_SELECT_MAX);
    for (const id of ids.slice(0, LIVE_SELECT_MAX)) t.update(id, { selected: true });
    expect(ids.slice(0, LIVE_SELECT_MAX).every((id) => t.get(id).live)).toBe(true);
    t.setSelectedCount(LIVE_SELECT_MAX + 1);
    t.update(ids[LIVE_SELECT_MAX], { selected: true });
    expect(t.get(ids[LIVE_SELECT_MAX]).live).toBe(false);
    vi.advanceTimersByTime(LIVE_LINGER_MS);
    expect(ids.every((id) => !t.get(id).live)).toBe(true);
    t.setSelectedCount(LIVE_SELECT_MAX);
    expect(t.get(ids[0]).live).toBe(true);
  });

  it("causeWith answers a render's props without changing state; forget drops the entry and its timer", () => {
    const t = tracker();
    expect(t.causeWith("a", { selected: true })).toBe("select");
    expect(t.get("a")).toBe(STILL);
    t.update("a", { dragging: true });
    t.update("a", { dragging: false });
    t.forget("a");
    vi.advanceTimersByTime(LIVE_LINGER_MS * 2);
    expect(t.get("a")).toBe(STILL);
    expect(t.inputs("a")).toEqual(none);
  });

  it("editing keeps a card live after it is deselected; ending the edit lets it go", () => {
    const t = tracker();
    t.update("a", { selected: true });
    t.update("a", { editing: true });
    t.update("a", { selected: false });
    vi.advanceTimersByTime(5000);
    expect(t.get("a").live).toBe(true);
    t.update("a", { editing: false });
    vi.advanceTimersByTime(LIVE_LINGER_MS);
    expect(t.get("a").live).toBe(false);
  });
});

describe("the hover input is the one hover intent", () => {
  function wired() {
    const t = tracker();
    let busy = false;
    let now = 10_000;
    let wheelAt = 0;
    const intent = createHoverIntent({
      setTimeout: (cb, ms) => setTimeout(cb, ms),
      clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      isBusy: () => busy,
      lastWheelAt: () => wheelAt,
      now: () => now,
      onStart: (id) => t.update(id, { hovered: true }),
      onEnd: (id) => t.update(id, { hovered: false }),
    });
    const tick = (ms: number) => {
      now += ms;
      vi.advanceTimersByTime(ms);
    };
    return { t, intent, tick, setBusy: (b: boolean) => (busy = b), wheel: () => (wheelAt = now) };
  }

  it(`live after ${HOVER_INTENT_MS} ms of stillness following a real move — not before`, () => {
    const { t, intent, tick } = wired();
    intent.enter("a", 10, 10);
    tick(HOVER_INTENT_MS - 1);
    expect(t.get("a").live).toBe(false);
    tick(1);
    expect(t.get("a")).toEqual({ live: true, cause: "hover" });
  });

  it("never while a gesture runs", () => {
    const { t, intent, tick, setBusy } = wired();
    setBusy(true);
    intent.enter("a", 10, 10);
    tick(HOVER_INTENT_MS * 3);
    expect(t.get("a").live).toBe(false);
  });

  it("never on the first move after a gesture settles; a later real move arms it", () => {
    const { t, intent, tick } = wired();
    intent.gesture();
    intent.enter("a", 10, 10); // the first real move after the gesture only records where the pointer is
    tick(HOVER_INTENT_MS * 2);
    expect(t.get("a").live).toBe(false);
    intent.move("a", 12, 10);
    tick(HOVER_INTENT_MS);
    expect(t.get("a").live).toBe(true);
  });

  it("a card sliding under a still pointer after a wheel never goes live", () => {
    const { t, intent, tick, wheel } = wired();
    intent.enter("a", 10, 10);
    tick(20);
    wheel();
    intent.move("a", 10, 10); // same point: not a move
    tick(HOVER_INTENT_MS * 2);
    expect(t.get("a").live).toBe(false);
  });
});

describe("the app tracker follows the hover slot and the selection count", () => {
  it("useApp.setHover routes to the two cards involved; the selection count comes from the graph index", () => {
    const t = nodeLive();
    useApp.getState().setHover({ nodeId: "h1" });
    expect(t.get("h1")).toEqual({ live: true, cause: "hover" });
    useApp.getState().setHover({ nodeId: "h2" });
    expect(t.get("h2").live).toBe(true);
    vi.advanceTimersByTime(LIVE_LINGER_MS);
    expect(t.get("h1").live).toBe(false);
    useApp.getState().setHover(null);
    const nodes = Array.from({ length: 3 }, (_, i) => ({ id: `s${i}`, type: "text", position: { x: 0, y: 0 }, data: { text: "" }, selected: true }));
    canvasStore.getState().loadDoc({ schemaVersion: SCHEMA_VERSION, id: "c-live", name: "Live", projectId: "p", viewport: { x: 0, y: 0, zoom: 1 }, nodes, edges: [], updatedAt: 0 });
    expect(t.selectedCount()).toBe(3);
  });
});

describe("the level of detail", () => {
  it("nextLod: enter below 0.25, leave above 0.32 — the picture tiers' pair", () => {
    expect([COLOR_ENTER_ZOOM, COLOR_LEAVE_ZOOM]).toEqual([0.25, 0.32]);
    expect(nextLod("full", 0.26)).toBe("full");
    expect(nextLod("full", 0.25)).toBe("full");
    expect(nextLod("full", 0.249)).toBe("low");
    expect(nextLod("low", 0.3)).toBe("low");
    expect(nextLod("low", 0.32)).toBe("low");
    expect(nextLod("low", 0.321)).toBe("full");
  });

  function fakeRoot() {
    const classes = new Set<string>();
    let writes = 0;
    return {
      classes,
      writes: () => writes,
      classList: {
        toggle(name: string, force?: boolean) {
          writes++;
          const on = force ?? !classes.has(name);
          if (on) classes.add(name);
          else classes.delete(name);
          return on;
        },
      },
    };
  }

  it("ONE class on the root, written only when the settled zoom crosses; each flip is a span", () => {
    const root = fakeRoot();
    let zoom = 1;
    let notify = () => {};
    const spans: string[] = [];
    const w = createLodWriter({ root: () => root, zoom: () => zoom, subscribe: (cb) => ((notify = cb), () => {}), span: (l) => spans.push(l), now: () => 0 });
    expect(w.get()).toBe("full");
    const first = root.writes();
    zoom = 0.3;
    notify();
    expect(root.writes()).toBe(first); // 0.3 from full: no flip, no write
    zoom = 0.2;
    notify();
    expect(root.classes.has(LOD_CLASS)).toBe(true);
    zoom = 0.3;
    notify();
    expect(root.classes.has(LOD_CLASS)).toBe(true); // still low below 0.32
    zoom = 0.5;
    notify();
    expect(root.classes.has(LOD_CLASS)).toBe(false);
    expect(root.writes()).toBe(first + 2);
    expect(spans).toHaveLength(3); // the first write on arm + two flips
  });

  it("a root that is not mounted yet is written when it appears", () => {
    const root = fakeRoot();
    let mounted = false;
    let notify = () => {};
    const w = createLodWriter({ root: () => (mounted ? root : null), zoom: () => 0.1, subscribe: (cb) => ((notify = cb), () => {}) });
    expect(w.get()).toBe("low");
    mounted = true;
    notify();
    expect(root.classes.has(LOD_CLASS)).toBe(true);
  });

  it("armCanvasRoot carries the connecting flag on the same root; disarmed, nothing is written", () => {
    const el = { classList: { toggle: vi.fn() } } as unknown as HTMLElement;
    const off = armCanvasRoot(() => el);
    setCanvasRootFlag("connecting", true);
    expect(el.classList.toggle).toHaveBeenCalledWith("connecting", true);
    off();
    (el.classList.toggle as ReturnType<typeof vi.fn>).mockClear();
    setCanvasRootFlag("connecting", false);
    expect(el.classList.toggle).not.toHaveBeenCalled();
  });
});

describe("the card popover keeps its card live and closes on a gesture or an outside press", () => {
  it("open → live (popover); a gesture closes it; an outside press closes it; a press inside does not", async () => {
    const { openNodePopover, closeNodePopover } = await import("../src/canvas/shell/NodePopover");
    const listeners: ((e: { target: unknown }) => void)[] = [];
    vi.stubGlobal("document", {
      addEventListener: (_t: string, f: (e: { target: unknown }) => void) => listeners.push(f),
      removeEventListener: (_t: string, f: (e: { target: unknown }) => void) => listeners.splice(listeners.indexOf(f), 1),
      querySelector: () => null,
    });
    const inside = {};
    const pop = { contains: (t: unknown) => t === inside };
    const host = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800 }), querySelector: () => pop };
    const anchor = { closest: () => host, getBoundingClientRect: () => ({ left: 10, bottom: 40 }), contains: () => false } as unknown as HTMLElement;
    const t = nodeLive();
    try {
      openNodePopover("p1", anchor, () => null);
      expect(t.get("p1")).toEqual({ live: true, cause: "popover" });
      expect(listeners).toHaveLength(1);
      listeners[0]({ target: inside });
      expect(listeners).toHaveLength(1); // a press inside keeps it
      useApp.getState().setInteracting(true); // a pan starts
      expect(listeners).toHaveLength(0);
      expect(t.inputs("p1").popover).toBe(false);
      useApp.getState().setInteracting(false);
      openNodePopover("p1", anchor, () => null);
      listeners[0]({ target: {} }); // outside
      expect(listeners).toHaveLength(0);
      closeNodePopover("p1"); // already closed: a no-op
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
