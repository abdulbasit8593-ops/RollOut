/**
 * The media-handle hook (Phase 9, L3 — closes the J16 SDK gap "a useMediaUrl
 * hook"): a MediaHandle in, a src a <video>/<img> can load out, re-resolved
 * when the kernel replaces a blob key's URL (`media.urlReplaced`). Blob
 * handles go through the ONE URL cache (rule 2); file/ephemeral handles
 * resolve through the media service's fileUrl. Mirrors `usePosterUrl`, but
 * takes a HANDLE — exactly what `ctx.media.pool()` hands a plugin.
 *
 * FP2-0 (the Library spinner): the state is scoped to the handle's id so a
 * previous handle's URL never shows for the next one, a failed read resolves
 * to null instead of an unhandled rejection, and the wiring import makes the
 * hook safe to call before anything else wired the cache — the three things
 * `usePosterUrl` already did and the FP1-6 move silently dropped.
 */
import { useEffect, useState } from "react";
import "./mediaWiring";
import { on } from "../kernel/events/hub";
import { mediaService } from "../kernel/media/mediaService";
import { urlCache } from "../kernel/media/urlCache";
import { handleId, type MediaHandle } from "../kernel/protocol/media";

export function useMediaUrl(handle: MediaHandle | null): string | null {
  const id = handle ? handleId(handle) : null;
  const [state, setState] = useState<{ id: string | null; url: string | null }>(() => ({ id, url: handle?.src === "blob" ? urlCache.peek(handle.key) : null }));
  useEffect(() => {
    if (!handle || !id) return;
    let alive = true;
    // an unwired cache or a failed read shows nothing, never an unhandled rejection
    const resolve = () => void mediaService.url(handle).then((u) => alive && setState({ id, url: u })).catch(() => alive && setState({ id, url: null }));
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
  return state.id === id ? state.url : null;
}
