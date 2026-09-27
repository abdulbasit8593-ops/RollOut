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
 */
import { isLowZoom } from "../../media/tiers";
import { settledView } from "../settledZoom";
import { perf } from "../../debug/perf";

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

export function createLodWriter(d: LodWriterDeps): LodWriter {
  let lod: Lod = "full";
  let written: RootLike | null = null;
  const apply = () => {
    const next = nextLod(lod, d.zoom());
    const root = d.root();
    if (next === lod && root === written) return;
    lod = next;
    if (!root) return;
    const t0 = d.now?.() ?? 0;
    root.classList.toggle(LOD_CLASS, lod === "low");
    written = root;
    d.span?.(lod === "low" ? "lod class: cards -> colour tiles" : "lod class: colour tiles -> cards", (d.now?.() ?? 0) - t0);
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
  });
  // React Flow sets its domNode during its own mount: write the class on the next frame if it was not there yet
  const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => writer.apply()) : 0;
  return () => {
    if (raf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
    writer.dispose();
    if (rootOf === root) rootOf = null;
  };
}

/** A class on the armed canvas root, toggled without React (e.g. `connecting` while an arrow is dragged). */
export function setCanvasRootFlag(name: string, on: boolean): void {
  rootOf?.()?.classList.toggle(name, on);
}
