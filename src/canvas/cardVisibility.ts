/**
 * Card visibility (the card media standard R3): which cards are in the
 * SETTLED view, which are near it, and which are far away — the priority a
 * card's media needs are declared at (visible first, then near, then the
 * rest in idle time).
 *
 * - `classifyCards` is pure: a card that intersects the view is `visible`;
 *   one that intersects the view grown by `margin` view-sizes on every side
 *   is `near`; everything else is `background`.
 * - The app's one instance recomputes when a gesture settles (the settled
 *   view moved), when a drag / interaction ends, and when the set of card
 *   ids changes — never per frame — and notifies only the ids whose class
 *   changed. It arms itself on first use and reads the graph index, never a
 *   whole-graph selector.
 */
import { useCallback, useSyncExternalStore } from "react";
import type { Node } from "@xyflow/react";
import { canvasIndex } from "../state/canvasIndex";
import { useApp } from "../state/appStore";
import { settledView, type SettledViewport } from "./settledZoom";

export type CardVisibility = "visible" | "near" | "background";

export interface CardRect {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ScreenBox {
  w: number;
  h: number;
}

/** a card React Flow has not measured and whose node carries no size */
const DEFAULT_W = 280;
const DEFAULT_H = 200;

export function rectOf(n: Node): CardRect {
  return { id: n.id, x: n.position.x, y: n.position.y, w: n.measured?.width ?? n.width ?? DEFAULT_W, h: n.measured?.height ?? n.height ?? DEFAULT_H };
}

/** pure: every card's class for a view (flow coordinates from the viewport transform) */
export function classifyCards(rects: Iterable<CardRect>, view: SettledViewport, screen: ScreenBox, margin = 1): Map<string, CardVisibility> {
  const zoom = view.zoom > 0 ? view.zoom : 1;
  const vx = -view.x / zoom;
  const vy = -view.y / zoom;
  const vw = screen.w / zoom;
  const vh = screen.h / zoom;
  const nx = vx - vw * margin;
  const ny = vy - vh * margin;
  const nw = vw * (1 + 2 * margin);
  const nh = vh * (1 + 2 * margin);
  const out = new Map<string, CardVisibility>();
  for (const r of rects) {
    const hits = (x: number, y: number, w: number, h: number) => r.x < x + w && r.x + r.w > x && r.y < y + h && r.y + r.h > y;
    out.set(r.id, hits(vx, vy, vw, vh) ? "visible" : hits(nx, ny, nw, nh) ? "near" : "background");
  }
  return out;
}

export interface CardVisibilityDeps {
  rects(): Iterable<CardRect>;
  view(): SettledViewport;
  screen(): ScreenBox;
  /** calls back whenever the classes may have changed (a settled view, a gesture end, new ids) */
  watch(cb: () => void): () => void;
}

export interface CardVisibilityStore {
  /** the card's class (unknown ids — not on the canvas — read undefined) */
  get(id: string): CardVisibility | undefined;
  subscribe(id: string, cb: () => void): () => void;
  recompute(): void;
  dispose(): void;
}

export function createCardVisibility(deps: CardVisibilityDeps): CardVisibilityStore {
  let classes = new Map<string, CardVisibility>();
  let computed = false;
  const listeners = new Map<string, Set<() => void>>();
  let off: (() => void) | null = null;

  const recompute = () => {
    computed = true;
    const next = classifyCards(deps.rects(), deps.view(), deps.screen());
    const prev = classes;
    classes = next;
    for (const [id, set] of listeners) {
      if (prev.get(id) === next.get(id)) continue;
      for (const cb of [...set]) cb();
    }
  };
  const arm = () => {
    if (!off) off = deps.watch(recompute);
    if (!computed) recompute();
  };

  return {
    get(id) {
      arm();
      return classes.get(id);
    },
    subscribe(id, cb) {
      arm();
      let set = listeners.get(id);
      if (!set) listeners.set(id, (set = new Set()));
      set.add(cb);
      return () => {
        set!.delete(cb);
        if (set!.size === 0) listeners.delete(id);
      };
    },
    recompute,
    dispose() {
      off?.();
      off = null;
      listeners.clear();
    },
  };
}

/** the canvas pane's size; the window where the pane is not mounted */
function canvasScreen(): ScreenBox {
  if (typeof document !== "undefined") {
    const r = document.querySelector(".react-flow")?.getBoundingClientRect();
    if (r && r.width > 0 && r.height > 0) return { w: r.width, h: r.height };
  }
  if (typeof window !== "undefined") return { w: window.innerWidth, h: window.innerHeight };
  return { w: 1920, h: 1080 };
}

let app: CardVisibilityStore | null = null;

/** the app's one visibility store (armed on first use) */
export function cardVisibility(): CardVisibilityStore {
  if (!app) {
    app = createCardVisibility({
      rects: () => canvasIndex.current().nodes.map(rectOf),
      view: () => settledView().get(),
      screen: canvasScreen,
      watch(cb) {
        let ids = canvasIndex.current().keys.idsKey;
        const offs = [
          settledView().subscribe(cb),
          useApp.subscribe((s, prev) => {
            if (!s.interacting && prev.interacting) cb(); // a drag ended: cards may have moved into the view
          }),
          canvasIndex.subscribe(() => {
            const next = canvasIndex.current().keys.idsKey;
            if (next === ids) return;
            ids = next;
            cb();
          }),
        ];
        return () => offs.forEach((o) => o());
      },
    });
  }
  return app;
}

/** a card's class in the settled view (undefined off the canvas) — re-renders only when it changes */
export function useCardVisibility(id: string): CardVisibility | undefined {
  const subscribe = useCallback((cb: () => void) => cardVisibility().subscribe(id, cb), [id]);
  const get = () => cardVisibility().get(id);
  return useSyncExternalStore(subscribe, get, get);
}
