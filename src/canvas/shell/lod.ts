/**
 * The canvas level of detail (the node standard, S3 part 2 / I9): ONE class,
 * `lod-low`, on the `.react-flow` root — written imperatively, never by
 * React, so a flip costs a class write and zero component renders.
 *
 * - The zoom it reads is the SETTLED zoom (src/canvas/settledZoom.ts): it
 *   is published only when a pan / zoom / drag has ended, so the class never
 *   flips in the middle of a gesture.
 * - The hysteresis is THE canvas pair the picture tiers share (`isLowZoom`
 *   in src/media/tiers.ts): low below 0.25, back to full above 0.32 — never
 *   a second pair of constants here.
 * - The node shell's CSS does the rest under `.react-flow.lod-low`: headers,
 *   badges, tags, bodies and ports hide; the card keeps its box, its ring
 *   and its average colour. The picture layer (CardMedia) is taken out of
 *   the render (`display: none`) — it would only paint the same colour a
 *   second time, and that layer cost the fit-all pan about 20 % at 400
 *   cards — but it stays MOUNTED: the same `<img>` comes back on zoom-in.
 *
 * The same armed root carries `connecting` while an arrow is being dragged
 * (`setCanvasRootFlag`), so the shell's in-ports show during a connection
 * without a React render either.
 *
 * `createLodWriter` is pure over its deps (tests drive it with a fake root);
 * `armCanvasRoot` is the app's wiring, called once by FlowCanvas.
 *
 * The armed writer also PUBLISHES the level (`canvasLod` / `onCanvasLod`) for
 * one reader: a card that MOUNTS while the canvas is low (culling mounts cards
 * as they scroll into view) renders as a bare tile — its box, its colour, its
 * ports — and upgrades once when the level goes back to full. A flip down
 * renders nothing; a flip up renders only the tiles mounted while low, and
 * never remounts a picture (a card that had one keeps it, hidden by CSS).
 * FlowCanvas reads the same published level (`useCanvasLod`) to hand React
 * Flow no arrows while low; it is the one React reader besides the tile.
 *
 * The same armed root carries the MOVING hint (`is-moving`, movingHint.ts):
 * `viewportMoveStarted` / `viewportMoveEnded` are called by the gesture engine
 * and React Flow's move handlers; the hint runs only when compositing.ts says
 * a GPU composites the page.
 */
import { useSyncExternalStore } from "react";
import { isLowZoom } from "../../media/tiers";
import { settledView } from "../settledZoom";
import { perf } from "../../debug/perf";
import { canvasIndex } from "../../state/canvasIndex";
import { armCompositingProbe, compositingPath, hintAllowed } from "../compositing";
import { createMovingHint, driftFor, hintFits, windowDevicePx, worldBox, type MovingHint, type MovingRoot } from "./movingHint";
import { getRf } from "../rfInstance";

export type Lod = "full" | "low";
export const LOD_CLASS = "lod-low";

/** The next level of detail from the previous one and the settled zoom (pure hysteresis). */
export function nextLod(prev: Lod, zoom: number): Lod {
  return isLowZoom(zoom, prev === "low") ? "low" : "full";
}

export interface RootLike {
  classList: { toggle(name: string, force?: boolean): boolean };
}

export interface LodWriterDeps {
  /** the `.react-flow` root, when mounted */
  root(): RootLike | null;
  /** the settled zoom now */
  zoom(): number;
  /** calls back whenever the settled zoom may have changed */
  subscribe(cb: () => void): () => void;
  /** reports each flip's class write (the HUD's "slowest 10s") */
  span?(label: string, ms: number): void;
  now?(): number;
}

export interface LodWriter {
  get(): Lod;
  /** re-read the zoom and write the class when the level changed (or the root has not been written yet) */
  apply(): void;
  dispose(): void;
}

export function createLodWriter(d: LodWriterDeps & { onChange?(lod: Lod): void }): LodWriter {
  let lod: Lod = "full";
  let written: RootLike | null = null;
  const apply = () => {
    const next = nextLod(lod, d.zoom());
    const root = d.root();
    if (next === lod && root === written) return;
    const moved = next !== lod;
    lod = next;
    if (root) {
      const t0 = d.now?.() ?? 0;
      root.classList.toggle(LOD_CLASS, lod === "low");
      written = root;
      d.span?.(lod === "low" ? "lod class: cards -> colour tiles" : "lod class: colour tiles -> cards", (d.now?.() ?? 0) - t0);
    }
    if (moved) d.onChange?.(lod); // after the class: a tile that upgrades renders under the level it is told
  };
  const off = d.subscribe(apply);
  apply();
  return {
    get: () => lod,
    apply,
    dispose: off,
  };
}

let rootOf: (() => HTMLElement | null) | null = null;

/** the level the armed canvas shows now ("full" when no canvas is armed) */
let published: Lod = "full";
const lodListeners = new Set<(lod: Lod) => void>();

function publish(lod: Lod): void {
  if (lod === published) return;
  published = lod;
  for (const cb of [...lodListeners]) cb(lod);
}

/** The canvas's level of detail now (read at a card's mount: a card mounting while low renders as a bare tile). */
export function canvasLod(): Lod {
  return published;
}

/** Called with the new level whenever it changes; returns the unsubscribe. */
export function onCanvasLod(cb: (lod: Lod) => void): () => void {
  lodListeners.add(cb);
  return () => void lodListeners.delete(cb);
}

/** The published level as React state — for FlowCanvas alone (the arrows it hands React Flow); never a card (a flip re-renders no mounted card). */
export function useCanvasLod(): Lod {
  return useSyncExternalStore(onCanvasLod, canvasLod, canvasLod);
}

/**
 * FlowCanvas arms the root once per mount (React Flow's `domNode`); the
 * returned function disarms it. The class follows the settled zoom from now on.
 */
export function armCanvasRoot(root: () => HTMLElement | null): () => void {
  rootOf = root;
  const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
  const view = settledView();
  const writer = createLodWriter({
    root,
    zoom: () => view.get().zoom,
    subscribe: (cb) => view.subscribe(cb),
    span: (label, ms) => perf.span(label, ms),
    now,
    onChange: publish,
  });
  // React Flow sets its domNode during its own mount: write the class on the next frame if it was not there yet
  const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => writer.apply()) : 0;
  armCompositingProbe();
  moving?.dispose();
  const hint = createMovingHint({
    root: () => root() as MovingRoot | null,
    allowed: () => hintAllowed(compositingPath()) && hintFits(windowDevicePx()), // a GPU, and a window no denser than 10 Mpx (movingHint.ts)
    world: () => worldBox(canvasIndex.current().nodes),
    scale: () => getRf()?.getZoom() ?? null, // the live transform: the drift bound remakes the layer once the zoom-out exceeds the tile budget
    maxDrift: () => driftFor(windowDevicePx()),
  });
  moving = hint;
  return () => {
    if (raf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
    writer.dispose();
    hint.dispose();
    if (moving === hint) moving = null;
    if (rootOf === root) {
      rootOf = null;
      publish("full"); // no canvas: a card mounting next (another canvas) starts full until its writer says otherwise
    }
  };
}

/** A class on the armed canvas root, toggled without React (e.g. `connecting` while an arrow is dragged). */
export function setCanvasRootFlag(name: string, on: boolean): void {
  rootOf?.()?.classList.toggle(name, on);
}

/* ---------------------------------------------------------------- the moving hint (movingHint.ts) */

let moving: MovingHint | null = null;

/** A viewport move started (the gesture engine's first event, React Flow's onMoveStart): the viewport becomes one layer. */
export function viewportMoveStarted(): void {
  moving?.start();
}

/** The viewport move ended: the layer is released MOVING_HOLD_MS later. */
export function viewportMoveEnded(): void {
  moving?.end();
}
