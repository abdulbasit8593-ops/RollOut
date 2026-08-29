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

export function getPosterUrl(key: string): Promise<string | null> {
  return urlCache.get(key);
}

/** Synchronous cache peek — null until getPosterUrl/primePosterUrl ran. */
export function peekPosterUrl(key: string): string | null {
  return urlCache.peek(key);
}

/** Register a freshly generated poster without a storage round-trip (`replace` revokes the orphaned URL). */
export function primePosterUrl(key: string, blob: Blob, replace = false): void {
  urlCache.prime(key, blob, replace);
}

/** React hook: resolves a poster key to a displayable URL. */
export function usePosterUrl(key: string | undefined): string | null {
  const [url, setUrl] = useState<string | null>(key ? urlCache.peek(key) : null);
  useEffect(() => {
    if (!key) return;
    const cached = urlCache.peek(key);
    if (cached) {
      setUrl(cached);
      return;
    }
    let alive = true;
    void urlCache.get(key).then((u) => {
      if (alive) setUrl(u);
    });
    return () => {
      alive = false;
    };
  }, [key]);
  return url;
}
