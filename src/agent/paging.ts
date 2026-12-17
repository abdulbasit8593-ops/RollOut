// FR-AGT-06: every list an agent tool answers is COMPLETE or says exactly what
// it left out — how many exist (`total`), how many are in this answer
// (`returned`), and how to get the rest (`next`: the offset + limit to pass
// back, null = nothing left). Pure; the tools build every list answer with it.

export interface Page<T> {
  items: T[];
  /** how many exist (after the tool's own filters) */
  total: number;
  /** how many are in this answer */
  returned: number;
  offset: number;
  /** pass these back to get the rest; null = nothing left */
  next: { offset: number; limit: number } | null;
  note?: string;
}

export interface PageOpts {
  offset?: number;
  limit?: number;
  /** the biggest page one call may return */
  max: number;
  defaultLimit: number;
}

function window(o: PageOpts): { off: number; lim: number } {
  const lim = Math.max(1, Math.min(Math.floor(o.limit ?? o.defaultLimit), o.max));
  const off = Math.max(0, Math.floor(o.offset ?? 0));
  return { off, lim };
}

/** A page counted from the FIRST item (docs, commands, runs listed newest first). */
export function pageOf<T>(all: readonly T[], o: PageOpts): Page<T> {
  const { off: want, lim } = window(o);
  const off = Math.min(want, all.length);
  const items = all.slice(off, off + lim);
  const end = off + items.length;
  return { items, total: all.length, returned: items.length, offset: off, next: end < all.length ? { offset: end, limit: lim } : null };
}

/**
 * A page counted back from the NEWEST item of an oldest-first list (the
 * terminal, the action log): offset 0 = the newest `limit` items, offset N =
 * skip the newest N. The items stay oldest-first inside the page, so a log
 * still reads top to bottom; `next` asks for the older ones.
 */
export function tailPageOf<T>(all: readonly T[], o: PageOpts): Page<T> {
  const { off: want, lim } = window(o);
  const off = Math.min(want, all.length);
  const hi = all.length - off;
  const items = all.slice(Math.max(0, hi - lim), hi);
  const end = off + items.length;
  return { items, total: all.length, returned: items.length, offset: off, next: end < all.length ? { offset: end, limit: lim } : null };
}
