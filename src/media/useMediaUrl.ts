/**
 * The media-handle hook (Phase 9, L3 — closes the J16 SDK gap "a useMediaUrl
 * hook"): a MediaHandle in, a src a <video>/<img> can load out, re-resolved
 * when the kernel replaces a blob key's URL (`media.urlReplaced`). Blob
 * handles go through the ONE URL cache (rule 2); file/ephemeral handles
 * resolve through the media service's fileUrl. Mirrors `usePosterUrl`, but
 * takes a HANDLE — exactly what `ctx.media.pool()` hands a plugin.
 */
import { useEffect, useState } from "react";
import { on } from "../kernel/events/hub";
import { mediaService } from "../kernel/media/mediaService";
import { urlCache } from "../kernel/media/urlCache";
import { handleId, type MediaHandle } from "../kernel/protocol/media";

export function useMediaUrl(handle: MediaHandle | null): string | null {
  const id = handle ? handleId(handle) : null;
  const [url, setUrl] = useState<string | null>(() => (handle?.src === "blob" ? urlCache.peek(handle.key) : null));
  useEffect(() => {
    if (!handle) {
      setUrl(null);
      return;
    }
    let alive = true;
    const resolve = () => void mediaService.url(handle).then((u) => alive && setUrl(u));
    resolve();
    if (handle.src !== "blob") {
      return () => {
        alive = false;
      };
    }
    const off = on("media.urlReplaced", (e) => {
      if ((e.payload as { key?: string }).key === handle.key) resolve();
    });
    return () => {
      alive = false;
      off();
    };
    // the handle's IDENTITY is its handleId — a new object with the same id must not re-run the effect
  }, [id]); // eslint-not-used: intentional
  return url;
}
