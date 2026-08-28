/**
 * Poster blobs live in storage; the DOM wants object URLs. This module keeps
 * a session cache of key -> objectURL so 2,000 cards never re-read storage.
 * URLs are kept for the app's lifetime (a few MB — cheap and simple).
 */
import { useEffect, useState } from "react";
import { getStorage } from "../storage/storage";

const urls = new Map<string, string>();
const inflight = new Map<string, Promise<string | null>>();

/** Object URLs only exist in browsers; tests run the logic without them. */
function makeObjectUrl(blob: Blob): string | null {
  return typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
    ? URL.createObjectURL(blob)
    : null;
}

export async function getPosterUrl(key: string): Promise<string | null> {
  const hit = urls.get(key);
  if (hit) return hit;
  const pending = inflight.get(key);
  if (pending) return pending;
  const p = (async () => {
    const blob = await getStorage().getPoster(key);
    if (!blob) return null;
    const url = makeObjectUrl(blob);
    if (url) urls.set(key, url);
    return url;
  })().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

/** Synchronous cache peek — null until getPosterUrl/primePosterUrl ran. */
export function peekPosterUrl(key: string): string | null {
  return urls.get(key) ?? null;
}

/** Register a freshly generated poster without a storage round-trip. */
export function primePosterUrl(key: string, blob: Blob, replace = false): void {
  if (!replace && urls.has(key)) return;
  const url = makeObjectUrl(blob);
  if (url) urls.set(key, url);
}

/** React hook: resolves a poster key to a displayable URL. */
export function usePosterUrl(key: string | undefined): string | null {
  const [url, setUrl] = useState<string | null>(key ? (urls.get(key) ?? null) : null);
  useEffect(() => {
    if (!key) return;
    const cached = urls.get(key);
    if (cached) {
      setUrl(cached);
      return;
    }
    let alive = true;
    getPosterUrl(key).then((u) => {
      if (alive) setUrl(u);
    });
    return () => {
      alive = false;
    };
  }, [key]);
  return url;
}
