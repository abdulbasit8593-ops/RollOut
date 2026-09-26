/**
 * Hover intent (the media standard R2, I9): ONE state machine decides when
 * the pointer really means a card — it feeds both the card's hover video and
 * the node shell's live tier.
 *
 * A card becomes hovered after HOVER_INTENT_MS (150 ms) of dwell that
 * - starts from a REAL pointer move: the pointer's position changed. A card
 *   that slides under a still pointer (a wheel pan, a zoom) gets enter /
 *   synthetic move events at the same coordinates — those never arm it;
 * - happens after the last wheel (`lastWheelAt()`): a real move must follow
 *   the wheel, and a wheel during the dwell cancels it;
 * - is not busy (`isBusy()` — a gesture, `useApp.interacting`) when it fires;
 * - is not the first real move after a gesture settled (`gesture()`), which
 *   only records where the pointer is.
 * `gesture()` also ends the hovered card at once. Only one intent is pending
 * at a time: entering B cancels A.
 *
 * Pure: timers, the clock and the busy/wheel reads are injected; the app's
 * wiring owns the singleton.
 */

export const HOVER_INTENT_MS = 150;

export interface HoverIntentDeps {
  setTimeout(cb: () => void, ms: number): unknown;
  clearTimeout(h: unknown): void;
  /** a gesture is running (useApp.interacting || isGestureActive()) */
  isBusy(): boolean;
  /** the time of the last wheel event on the canvas (useGestures' lastWheelAt), 0 = never */
  lastWheelAt(): number;
  /** the same clock lastWheelAt uses (performance.now in the app) */
  now(): number;
  onStart(id: string): void;
  onEnd(id: string): void;
  /** the dwell (default HOVER_INTENT_MS) */
  delayMs?: number;
}

export interface HoverIntentState {
  pending: string | null;
  armed: boolean;
  hovered: string | null;
}

export interface HoverIntent {
  /** the pointer entered card `id` at (x, y) (client px) */
  enter(id: string, x: number, y: number): void;
  /** a pointermove over card `id` at (x, y) */
  move(id: string, x: number, y: number): void;
  /** the pointer left card `id` */
  leave(id: string): void;
  /** a gesture began: end the hovered card, drop the pending intent, ignore the next real move */
  gesture(): void;
  state(): HoverIntentState;
  dispose(): void;
}

export function createHoverIntent(d: HoverIntentDeps): HoverIntent {
  const delay = d.delayMs ?? HOVER_INTENT_MS;
  let pending: string | null = null;
  let timer: unknown = null;
  let armedAt = 0;
  let hovered: string | null = null;
  let lastX = Number.NaN;
  let lastY = Number.NaN;
  let lastRealMoveAt = Number.NEGATIVE_INFINITY;
  let skipNextRealMove = false;

  const disarm = () => {
    if (timer !== null) d.clearTimeout(timer);
    timer = null;
  };
  const end = () => {
    if (hovered === null) return;
    const id = hovered;
    hovered = null;
    d.onEnd(id);
  };
  const fire = () => {
    timer = null;
    const id = pending;
    if (id === null) return;
    if (d.isBusy() || d.lastWheelAt() >= armedAt) return; // a gesture or a wheel during the dwell: wait for the next real move
    pending = null;
    if (hovered === id) return;
    end();
    hovered = id;
    d.onStart(id);
  };
  /** records the point; true when the pointer really moved (and the move counts) */
  const realMove = (x: number, y: number): boolean => {
    if (x === lastX && y === lastY) return false;
    lastX = x;
    lastY = y;
    if (skipNextRealMove) {
      skipNextRealMove = false;
      return false;
    }
    lastRealMoveAt = d.now();
    return true;
  };
  const tryArm = () => {
    if (pending === null || timer !== null) return;
    if (lastRealMoveAt <= d.lastWheelAt()) return;
    if (d.isBusy()) return;
    armedAt = d.now();
    timer = d.setTimeout(fire, delay);
  };

  return {
    enter(id, x, y) {
      if (pending !== id) {
        disarm();
        pending = id;
      }
      if (hovered !== null && hovered !== id) end();
      const moved = realMove(x, y);
      if (moved && hovered !== id) tryArm();
    },
    move(id, x, y) {
      if (pending !== id && hovered !== id) {
        // a move over a card we never saw enter (mounted under the pointer): treat it as the enter
        disarm();
        pending = id;
      }
      if (realMove(x, y) && hovered !== id) tryArm();
    },
    leave(id) {
      if (pending === id) {
        disarm();
        pending = null;
      }
      if (hovered === id) end();
    },
    gesture() {
      disarm();
      pending = null;
      end();
      skipNextRealMove = true;
    },
    state: () => ({ pending, armed: timer !== null, hovered }),
    dispose() {
      disarm();
      pending = null;
      hovered = null;
    },
  };
}
