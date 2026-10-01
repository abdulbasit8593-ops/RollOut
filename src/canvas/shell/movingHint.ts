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
 * THE DRIFT BOUND. A will-change layer keeps the raster scale it was made at.
 * A long zoom gesture (deep in, then far out without lifting the fingers)
 * therefore asks the GPU to cover a world area many times larger than the
 * screen at the old, high resolution: at 160 % -> 25 % on a 4K screen that
 * is gigabytes of tiles. Chromium's tile manager then runs out of GPU memory
 * (measured by scripts/perf/zoom-glitch.mjs: 197 "not enough memory" signals
 * in one sweep) and drops tiles of the OTHER layers too — the Inspector, the
 * tab strip and the docks flash black while the canvas zooms. So while the
 * class is on, a per-frame watch compares the zoom with the zoom the layer was
 * made at; once the zoom is `driftFor(window device px)` times SMALLER (2 on
 * a 4K screen, tighter on a denser one, never under 1.25), the class goes for
 * ONE frame (the layer is released and that frame re-rasters at the current
 * zoom) and comes back with the current zoom as its base. The GPU then never
 * holds more than `TILE_BUDGET_PX` of tiles for it (four 4K screens). And
 * on a window denser than `HINT_MAX_DEVICE_PX` (10 Mpx: more than a 4K
 * screen) the hint does not run at all — there the layer alone outgrows the
 * tile budget. Zooming IN is left
 * alone: a layer made at a smaller zoom needs FEWER tiles as it grows (it
 * only looks soft until the move ends and the canvas re-rasters sharp), and
 * every remake costs one heavier frame (measured: 42-61 ms at DPR 2, 400
 * cards), so it is paid only where memory needs it.
 *
 * `createMovingHint` is pure over its deps (tests drive it with fakes); the
 * app's instance is armed by `armCanvasRoot` (lod.ts) with React Flow's root.
 */

export const MOVING_CLASS = "is-moving";
/** how long the layer outlives the move (a quick second flick reuses it instead of rastering twice) */
export const MOVING_HOLD_MS = 150;
/** world px of plate beyond the outermost card (an arrow bulges a little past its cards) */
export const PLATE_MARGIN = 2000;
/**
 * The tile budget the layer may need, in DEVICE pixels: four screens of a 4K display (3840 x 2160) —
 * about 133 MB of RGBA tiles. A zoom-out of drift d makes the layer cover d^2 screens at its old
 * resolution, so the allowed drift is sqrt(budget / one screen's device pixels).
 */
export const TILE_BUDGET_PX = 4 * 3840 * 2160;
/** the bound's range: never tighter than 1.25 (a remake costs one heavier frame), never looser than 2 */
export const MIN_SCALE_DRIFT = 1.25;
export const MAX_SCALE_DRIFT = 2;

/**
 * The largest window (in device pixels) the one-layer hint runs on. Above it the layer itself outgrows the
 * GPU's tile budget even with the drift bounded (scripts/perf/zoom-glitch.mjs, 400 cards: 8.3 Mpx — a 4K
 * screen — 0 out-of-memory signals; 13 Mpx 28; 18.7 Mpx 212; with the hint off at 18.7 Mpx: 0), so a denser
 * window re-rasters while it moves, as a software-composited one does.
 */
export const HINT_MAX_DEVICE_PX = 10_000_000;

/** the window is small enough for the one-layer hint (pure) */
export function hintFits(screenDevicePx: number): boolean {
  return !(screenDevicePx > HINT_MAX_DEVICE_PX);
}

/** the window's size in device pixels (the GPU's tiles are device pixels) */
export function windowDevicePx(): number {
  if (typeof window === "undefined") return 0;
  return window.innerWidth * window.innerHeight * (window.devicePixelRatio || 1) ** 2;
}

/** how far the viewport may zoom OUT from the layer's zoom before the layer is remade, for a window of `screenDevicePx` (pure) */
export function driftFor(screenDevicePx: number, budgetPx = TILE_BUDGET_PX): number {
  if (!(screenDevicePx > 0)) return MAX_SCALE_DRIFT;
  return Math.min(MAX_SCALE_DRIFT, Math.max(MIN_SCALE_DRIFT, Math.sqrt(budgetPx / screenDevicePx)));
}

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
  /** the viewport's zoom NOW (React Flow's live transform); without it there is no drift bound */
  scale?(): number | null;
  holdMs?: number;
  /** the allowed zoom-out drift, read when each layer is made (`driftFor` of the window's device pixels in the app; MAX_SCALE_DRIFT by default) */
  maxDrift?: number | (() => number);
  setTimer?(cb: () => void, ms: number): unknown;
  clearTimer?(handle: unknown): void;
  /** requestAnimationFrame by default (none outside a browser: no watch) */
  raf?(cb: () => void): unknown;
  cancelRaf?(handle: unknown): void;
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
  /** how many times the layer was remade because the zoom drifted (tests, the HUD) */
  refreshes(): number;
}

/** the viewport zoomed OUT far enough from the layer's zoom that the layer must be remade (pure; zooming in never is) */
export function driftedTooFar(base: number, now: number, maxDrift = MAX_SCALE_DRIFT): boolean {
  if (!(base > 0) || !(now > 0)) return false;
  return base / now > maxDrift;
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
  const driftNow = (): number => (typeof d.maxDrift === "function" ? d.maxDrift() : (d.maxDrift ?? MAX_SCALE_DRIFT));
  /** the bound of the layer that exists now (read when it is made: a window resize mid-move changes the next layer's) */
  let maxDrift = MAX_SCALE_DRIFT;
  const setTimer = d.setTimer ?? ((cb: () => void, ms: number) => setTimeout(cb, ms));
  const clearTimer = d.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const raf = d.raf ?? (typeof requestAnimationFrame === "function" ? (cb: () => void) => requestAnimationFrame(cb) : null);
  const cancelRaf = d.cancelRaf ?? (typeof cancelAnimationFrame === "function" ? (h: unknown) => cancelAnimationFrame(h as number) : () => {});
  let written: MovingRoot | null = null;
  let timer: unknown = null;
  /** the zoom the current layer was made at */
  let base: number | null = null;
  let watch: unknown = null;
  let refreshCount = 0;
  const cancel = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  const stopWatch = () => {
    if (watch !== null) cancelRaf(watch);
    watch = null;
  };
  /** one check per frame while the class is on: past the drift bound, release the layer for ONE frame and make it again at the current zoom */
  const watchDrift = () => {
    if (!raf || !d.scale) return;
    watch = raf(() => {
      watch = null;
      const root = written;
      if (!root) return;
      const now = d.scale?.() ?? null;
      if (base !== null && now !== null && driftedTooFar(base, now, maxDrift)) {
        root.classList.remove(MOVING_CLASS);
        refreshCount++;
        watch = raf!(() => {
          watch = null;
          if (written !== root) return; // the move ended meanwhile: the layer stays released
          root.classList.add(MOVING_CLASS);
          base = d.scale?.() ?? now;
          maxDrift = driftNow();
          watchDrift();
        });
        return;
      }
      watchDrift();
    });
  };
  const drop = () => {
    timer = null;
    stopWatch();
    written?.classList.remove(MOVING_CLASS);
    written = null;
    base = null;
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
      base = d.scale?.() ?? null;
      maxDrift = driftNow();
      watchDrift();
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
    refreshes: () => refreshCount,
  };
}
