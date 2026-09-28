/**
 * The moving hint (rebuild step R2): while the canvas VIEWPORT moves — a
 * two-finger pan, a pinch or Ctrl + wheel zoom, a drag-pan, a programmatic
 * move such as `fitView` — the React Flow root carries `is-moving`, and the
 * CSS under it (styles.css) makes the viewport ONE compositor layer:
 *
 * - `will-change: transform` on `.react-flow__viewport`: the GPU translates
 *   and scales the layer, so a gesture frame re-rasters nothing (without it,
 *   every zoom frame re-rastered the whole pane at the new scale and decoded
 *   the pictures again at their new size: 28-49 ms GPU flushes, a 55-115 ms
 *   worst frame per pinch);
 * - the PLATE, a hairline `::before` box around the whole graph (the
 *   `--plate-*` variables, written here when a move starts). Chrome keeps a
 *   paint chunk out of a composited layer when merging it would make the layer
 *   sparse (its bounds far larger than what it paints): without the plate every
 *   card and every arrow's own `<svg>` became a layer of its own ("Overlap",
 *   21-27 layers at the start view, measured with the DevTools layer tree).
 *   The plate is painted first, so everything in the viewport merges into it.
 *
 * `holdMs` after the move ends the class goes: the canvas is rastered once at
 * its settled scale and the layer is released. The PERMANENT will-change stays
 * retired (owner answer 4): it kept one world-sized layer at a stale raster
 * scale for good.
 *
 * Only on a GPU (`allowed`, src/canvas/compositing.ts): software compositing
 * of a layer this size costs more than re-rastering (measured with
 * --disable-gpu at DPR 2: pans 57 -> 24 fps with the hint).
 *
 * `createMovingHint` is pure over its deps (tests drive it with fakes); the
 * app's instance is armed by `armCanvasRoot` (lod.ts) with React Flow's root.
 */

export const MOVING_CLASS = "is-moving";
/** how long the layer outlives the move (a quick second flick reuses it instead of rastering twice) */
export const MOVING_HOLD_MS = 150;
/** world px of plate beyond the outermost card (an arrow bulges a little past its cards) */
export const PLATE_MARGIN = 2000;

export interface WorldBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MovingRoot {
  classList: { add(name: string): void; remove(name: string): void };
  style: { setProperty(name: string, value: string): void };
}

export interface MovingHintDeps {
  root(): MovingRoot | null;
  /** false on a software-composited WebView (compositing.ts) */
  allowed(): boolean;
  /** the graph's bounding box in world px (null when empty) */
  world(): WorldBox | null;
  holdMs?: number;
  setTimer?(cb: () => void, ms: number): unknown;
  clearTimer?(handle: unknown): void;
}

export interface MovingHint {
  /** a viewport move started (idempotent while one runs) */
  start(): void;
  /** the move ended: the class goes `holdMs` later unless another move starts first */
  end(): void;
  /** the class is on now */
  on(): boolean;
  /** drop the class at once (canvas unmount) */
  dispose(): void;
}

/** The world box of every card, from the declared boxes, with the plate margin (pure; null for an empty graph). */
export function worldBox(nodes: readonly { position: { x: number; y: number }; width?: number | null; height?: number | null }[], margin = PLATE_MARGIN): WorldBox | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const n of nodes) {
    const x = n.position.x;
    const y = n.position.y;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x + (n.width ?? 0));
    y1 = Math.max(y1, y + (n.height ?? 0));
  }
  if (x0 === Infinity) return null;
  return { x: Math.floor(x0 - margin), y: Math.floor(y0 - margin), w: Math.ceil(x1 - x0 + 2 * margin), h: Math.ceil(y1 - y0 + 2 * margin) };
}

export function createMovingHint(d: MovingHintDeps): MovingHint {
  const hold = d.holdMs ?? MOVING_HOLD_MS;
  const setTimer = d.setTimer ?? ((cb: () => void, ms: number) => setTimeout(cb, ms));
  const clearTimer = d.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let written: MovingRoot | null = null;
  let timer: unknown = null;
  const cancel = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  const drop = () => {
    timer = null;
    written?.classList.remove(MOVING_CLASS);
    written = null;
  };
  return {
    start() {
      cancel();
      if (written || !d.allowed()) return;
      const root = d.root();
      if (!root) return;
      const box = d.world();
      if (box) {
        root.style.setProperty("--plate-x", `${box.x}px`);
        root.style.setProperty("--plate-y", `${box.y}px`);
        root.style.setProperty("--plate-w", `${box.w}px`);
        root.style.setProperty("--plate-h", `${box.h}px`);
      }
      root.classList.add(MOVING_CLASS);
      written = root;
    },
    end() {
      if (!written) return;
      cancel();
      if (hold <= 0) drop();
      else timer = setTimer(drop, hold);
    },
    on: () => written !== null,
    dispose() {
      cancel();
      drop();
    },
  };
}
