/**
 * Media → timeline drag (2026-09-13): the pointer drag (`pointerDrag.ts`)
 * carries the pool node ids — the whole selection when the dragged card is
 * part of it, else the card alone — and the TIMELINE registers a DROP SINK
 * here while it is mounted: the drag asks the sink on every move whether the
 * pointer is over the lanes (the sink draws the landing time and the
 * insertion line) and hands it the ids on release. The drop is ONE
 * `studio.dropClips`. No HTML5 drag events (Tauri swallows them on Windows).
 */
/** what the timeline draws where the drop would land */
export interface DropPreview {
  posterUrl: string | null;
  durationSec: number;
}

export interface PoolDropSink {
  /** the pointer moved: true when it is over the lanes (the sink shows where the drop would land) */
  hover(x: number, y: number, preview?: DropPreview): boolean;
  /** the pointer left the lanes, or the drag ended without a drop */
  leave(): void;
  /** released over the lanes */
  drop(x: number, y: number, nodeIds: string[]): void;
}

let sink: PoolDropSink | null = null;

export function setPoolDropSink(s: PoolDropSink | null): void {
  sink = s;
}

export function poolDropSink(): PoolDropSink | null {
  return sink;
}
