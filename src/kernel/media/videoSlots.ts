/**
 * Video slots (Phase 5, rule 6): decoders are the scarce resource, so every
 * mounted <video> — on screen or offscreen — reports here. The count is the
 * instrument behind `stats().activeVideoSlots`; the rule it measures is "one
 * hover video, one fullscreen, one editor, two probes". Pure bookkeeping:
 * nothing here creates or refuses a slot.
 */
const bySurface = new Map<string, number>();
let active = 0;
let peak = 0;

/** Report a mounted <video>. Returns the release (idempotent — a double release never goes negative). */
export function acquireVideoSlot(surface: string): () => void {
  bySurface.set(surface, (bySurface.get(surface) ?? 0) + 1);
  active++;
  if (active > peak) peak = active;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    active--;
    const n = (bySurface.get(surface) ?? 1) - 1;
    if (n <= 0) bySurface.delete(surface);
    else bySurface.set(surface, n);
  };
}

export function videoSlotStats(): { active: number; peak: number; bySurface: Record<string, number> } {
  return { active, peak, bySurface: Object.fromEntries(bySurface) };
}

/** Tests only. */
export function resetVideoSlots(): void {
  bySurface.clear();
  active = 0;
  peak = 0;
}
