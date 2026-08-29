/**
 * Poster blobs live in storage; the DOM wants object URLs. Since Phase 5 the
 * session cache itself lives in the kernel (`src/kernel/media/urlCache.ts`,
 * counted and instrumented); this module is the React hook plus thin shims,
 * so the 12 existing call sites did not change. URLs are kept for the app's
 * lifetime on purpose — see the cache header for why.
 */
import { useEffect, useState } from "react";
import "./mediaWiring"; // injects the blob-store read into the kernel cache
import { urlCache } from "../kernel/media/urlCache";
import { on } from "../kernel/events/hub";

export function getPosterUrl(key: string): Promise<string | null> {
  return urlCache.get(key);
}

/** Synchronous cache peek — null until getPosterUrl/primePosterUrl ran. */
export function peekPosterUrl(key: string): string | null {
  return urlCache.peek(key);
}

/** Register a freshly generated poster without a storage round-trip (`replace` revokes the orphaned URL and tells mounted consumers). */
export function primePosterUrl(key: string, blob: Blob, replace = false): void {
  urlCache.prime(key, blob, replace);
}

/**
 * React hook: resolves a poster key to a displayable URL. State is scoped to
 * the key (a key change never shows the previous key's URL for a frame), and a
 * `media.urlReplaced` for this key re-resolves — so a consumer never keeps
 * rendering a URL that `prime(replace)` revoked (Phase 5 review).
 */
export function usePosterUrl(key: string | undefined): string | null {
  const [state, setState] = useState<{ key: string | undefined; url: string | null }>(() => ({ key, url: key ? urlCache.peek(key) : null }));
  useEffect(() => {
    if (!key) return;
    let alive = true;
    const load = () => {
      const cached = urlCache.peek(key);
      if (cached) {
        setState({ key, url: cached });
        return;
      }
      urlCache
        .get(key)
        .then((u) => {
          if (alive) setState({ key, url: u });
        })
        .catch(() => {
          if (alive) setState({ key, url: null }); // an unwired cache or a failed read shows nothing, never an unhandled rejection
        });
    };
    load();
    const off = on("media.urlReplaced", (e) => {
      if ((e.payload as { key: string }).key === key) load();
    });
    return () => {
      alive = false;
      off();
    };
  }, [key]);
  return state.key === key ? state.url : null;
}
