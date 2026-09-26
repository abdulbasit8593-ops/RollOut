/**
 * THE app's hover intent (the card media standard R2, I9): one instance of
 * the pure state machine in hoverIntent.ts, shared by every card surface —
 * CardMedia's hover video now, the node shell's live tier later. It writes
 * the one hover slot (`useApp.setHover`), so at most one card plays inline
 * (I17: the `canvas.hover` decoder slot stays ≤ 1).
 *
 * A card becomes hovered after 150 ms over it with a real pointer move made
 * after the last canvas wheel (`lastWheelAt`), and never while a gesture
 * runs; any gesture (an interaction flag turning on) ends it at once.
 */
import { createHoverIntent, type HoverIntent } from "./hoverIntent";
import { useApp } from "../../state/appStore";
import { isGestureActive, lastWheelAt } from "../../canvas/useGestures";

const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());

let intent: HoverIntent | null = null;

/** the one hover intent (armed on first use: a gesture ends the hovered card and drops the pending one) */
export function cardHover(): HoverIntent {
  if (intent) return intent;
  const created = createHoverIntent({
    setTimeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    isBusy: () => useApp.getState().interacting || isGestureActive(),
    lastWheelAt,
    now,
    onStart: (id) => useApp.getState().setHover({ nodeId: id }),
    onEnd: (id) => {
      const app = useApp.getState();
      if (app.hover?.nodeId === id) app.setHover(null);
    },
  });
  useApp.subscribe((s, prev) => {
    if (s.interacting && !prev.interacting) created.gesture();
  });
  intent = created;
  return created;
}
