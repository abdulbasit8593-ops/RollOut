/**
 * Media → timeline drag (2026-09-13): a pool card is dragged with the HTML5
 * drag API and dropped on a lane at a time. The payload is the pool node ids
 * (the whole selection when the dragged card is part of it, else the card
 * alone) under one MIME type, so nothing else on the page mistakes it for a
 * file drop. The drop dispatches ONE `studio.addClips` at the pointer's time
 * on the lane under it (the main track when dropped on empty space).
 */
export const POOL_DRAG_MIME = "application/x-broll-pool-nodes";

export function readPoolDrag(dt: DataTransfer | null): string[] {
  if (!dt) return [];
  try {
    const raw = dt.getData(POOL_DRAG_MIME);
    if (!raw) return [];
    const ids = JSON.parse(raw) as unknown;
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function hasPoolDrag(dt: DataTransfer | null): boolean {
  return !!dt && Array.from(dt.types).includes(POOL_DRAG_MIME);
}
