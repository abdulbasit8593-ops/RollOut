/**
 * The settled view (the card media standard R1, I9): the canvas viewport as
 * it is when NO gesture runs — published only when a pan / zoom / drag has
 * ended, never per frame. The picture tiers and the node shell's level of
 * detail read it, so no boundary flips in the middle of a gesture and a
 * gesture costs the cards nothing.
 *
 * The source is the canvas store's viewport, which is itself written only
 * when a move ends (the wheel engine's finish, React Flow's onMoveEnd, a
 * canvas open). A write that lands while the app still counts as busy
 * (`useApp.interacting` / `isGestureActive()` — the wheel engine writes the
 * view a moment before it drops the flag) is published when busy turns off.
 *
 * `createSettledView` is pure over its deps (tests drive it with fakes);
 * `settledView` is the app's one instance, armed on first use.
 */
import { useSyncExternalStore } from "react";
import { canvasStore, subscribeViewport } from "../state/canvasStore";
import { useApp } from "../state/appStore";
import { isGestureActive } from "./useGestures";

export interface SettledViewport {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface SettledViewDeps {
  /** the committed viewport now */
  view(): SettledViewport;
  /** a gesture is running (an interaction flag or the wheel engine) */
  busy(): boolean;
  /** calls back whenever the committed viewport may have changed */
  watchView(cb: () => void): () => void;
  /** calls back whenever busy may have turned off */
  watchIdle(cb: () => void): () => void;
}

export interface SettledView {
  /** the last viewport published while nothing was busy (the same object until it changes) */
  get(): SettledViewport;
  /** called once per published change */
  subscribe(cb: () => void): () => void;
  dispose(): void;
}

const same = (a: SettledViewport, b: SettledViewport) => a.x === b.x && a.y === b.y && a.zoom === b.zoom;

export function createSettledView(deps: SettledViewDeps): SettledView {
  let current: SettledViewport = { ...deps.view() };
  const subs = new Set<() => void>();
  const check = () => {
    if (deps.busy()) return; // published when the gesture ends (watchIdle)
    const v = deps.view();
    if (same(v, current)) return;
    current = { x: v.x, y: v.y, zoom: v.zoom };
    for (const cb of [...subs]) cb();
  };
  const offs = [deps.watchView(check), deps.watchIdle(check)];
  return {
    get: () => current,
    subscribe(cb) {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    dispose() {
      for (const off of offs) off();
      subs.clear();
    },
  };
}

let app: SettledView | null = null;

/** the app's settled view (armed on first use; it lives as long as the page) */
export function settledView(): SettledView {
  if (!app) {
    app = createSettledView({
      view: () => canvasStore.getState().viewport,
      busy: () => useApp.getState().interacting || isGestureActive(),
      watchView: subscribeViewport,
      watchIdle: (cb) =>
        useApp.subscribe((s, prev) => {
          if (!s.interacting && prev.interacting) cb();
        }),
    });
  }
  return app;
}

const subscribeApp = (cb: () => void) => settledView().subscribe(cb);
const getZoom = () => settledView().get().zoom;
const getView = () => settledView().get();

/** the settled zoom — re-renders only when a gesture ended at a new zoom */
export function useSettledZoom(): number {
  return useSyncExternalStore(subscribeApp, getZoom, getZoom);
}

/** the settled viewport — re-renders only when a gesture ended somewhere new */
export function useSettledView(): SettledViewport {
  return useSyncExternalStore(subscribeApp, getView, getView);
}
