/**
 * The thumbnail back-fill (the media standard S3): a canvas made before
 * card thumbnails existed — or one whose writers have not moved onto
 * `storePicture` yet — gets its `thumb:` keys made in the background.
 *
 * On `canvas.opened`, after the first idle callback, it declares `makeThumb`
 * at priority BACKGROUND (owner `backfill`) for every media card of the open
 * canvas whose thumbnail the thumb index does not have. Cards in the view
 * come first, then the rest by their distance from it (the scheduler runs
 * one priority FIFO, so the declare order IS the work order). Background
 * jobs start only in idle slices and never during a gesture or playback, so
 * the back-fill costs a pan nothing.
 *
 * It declares again when the ready media changes (`studio.poolChanged`:
 * an ingest or a generation settled), and a second open of a canvas whose
 * thumbnails are all there declares nothing.
 */
import type { Node } from "@xyflow/react";
import { thumbKeyOf, pictureSourceKey, type PictureFrom } from "../../kernel/media/pictureKeys";
import { PRIORITY, type MediaScheduler } from "../../kernel/media/scheduler";
import type { ThumbIndex } from "../thumbs/thumbIndex";
import { makeThumbJob } from "./pictureJobs";

export const BACKFILL_OWNER = "backfill";

export interface ViewRect {
  x: number;
  y: number;
  zoom: number;
}
export interface ScreenSize {
  w: number;
  h: number;
}

/** a card's size when React Flow has not measured it and the node carries none */
const DEFAULT_W = 280;
const DEFAULT_H = 200;

function boxOf(n: Node): { x: number; y: number; w: number; h: number } {
  const w = n.measured?.width ?? n.width ?? DEFAULT_W;
  const h = n.measured?.height ?? n.height ?? DEFAULT_H;
  return { x: n.position.x, y: n.position.y, w, h };
}

/**
 * The source keys whose thumbnails are missing, in work order: cards in the
 * view first (top to bottom, left to right), then the rest nearest-first.
 * One entry per source (cards sharing a poster share its thumbnail). Pure.
 */
export function backfillSources(nodes: readonly Node[], has: (thumbKey: string) => boolean, pictureFrom: (n: Node) => PictureFrom | null, view: ViewRect, screen: ScreenSize): string[] {
  const zoom = view.zoom > 0 ? view.zoom : 1;
  const vx = -view.x / zoom;
  const vy = -view.y / zoom;
  const vw = screen.w / zoom;
  const vh = screen.h / zoom;
  const cx = vx + vw / 2;
  const cy = vy + vh / 2;
  const best = new Map<string, { visible: boolean; y: number; x: number; dist: number; order: number }>();
  let order = 0;
  for (const n of nodes) {
    const from = pictureFrom(n);
    if (!from) continue;
    const src = pictureSourceKey((n.data ?? {}) as Record<string, unknown>, from);
    if (!src || has(thumbKeyOf(src))) continue;
    const b = boxOf(n);
    const visible = b.x < vx + vw && b.x + b.w > vx && b.y < vy + vh && b.y + b.h > vy;
    const dist = Math.hypot(b.x + b.w / 2 - cx, b.y + b.h / 2 - cy);
    const prev = best.get(src);
    const rank = { visible, y: b.y, x: b.x, dist, order: order++ };
    if (!prev || (rank.visible && !prev.visible) || (rank.visible === prev.visible && rank.dist < prev.dist)) best.set(src, rank);
  }
  return [...best.entries()]
    .sort(([, a], [, b]) => {
      if (a.visible !== b.visible) return a.visible ? -1 : 1;
      if (a.visible) return a.y - b.y || a.x - b.x || a.order - b.order;
      return a.dist - b.dist || a.order - b.order;
    })
    .map(([src]) => src);
}

export interface BackfillDeps {
  /** the idle slice the scan waits for (requestIdleCallback in the app) */
  idle(cb: () => void): void;
  /** subscribe to a hub event; returns the disposer */
  on(event: "canvas.opened" | "studio.poolChanged", cb: () => void): () => void;
  /** the open canvas's nodes and view */
  nodes(): readonly Node[];
  view(): ViewRect;
  screen(): ScreenSize;
  /** where a node's still comes from (image → its own bytes, video → its poster), null = no picture */
  pictureFrom(n: Node): PictureFrom | null;
  index: ThumbIndex;
  scheduler: Pick<MediaScheduler, "declare" | "release">;
}

export interface Backfill {
  /** the scan now (tests; the app waits for an idle slice) — resolves with how many thumbnails were declared */
  scan(): Promise<number>;
  dispose(): void;
}

export function createThumbBackfill(deps: BackfillDeps): Backfill {
  let scheduled = false;
  let alive = true;

  async function scan(): Promise<number> {
    await deps.index.ready();
    if (!alive) return 0;
    const sources = backfillSources(deps.nodes(), (k) => deps.index.has(k), deps.pictureFrom, deps.view(), deps.screen());
    deps.scheduler.declare(
      BACKFILL_OWNER,
      sources.map((s) => makeThumbJob(s)),
      PRIORITY.background,
    );
    return sources.length;
  }

  const schedule = () => {
    if (scheduled || !alive) return;
    scheduled = true;
    deps.idle(() => {
      scheduled = false;
      if (alive) void scan();
    });
  };

  const offs = [deps.on("canvas.opened", schedule), deps.on("studio.poolChanged", schedule)];

  return {
    scan,
    dispose() {
      alive = false;
      for (const off of offs) off();
      deps.scheduler.release(BACKFILL_OWNER);
    },
  };
}
