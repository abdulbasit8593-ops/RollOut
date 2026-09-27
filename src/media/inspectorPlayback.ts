/**
 * The Inspector's playback choice (the media standard §7): `kernel.inspectorPlayback`.
 *
 * - "play" (default, today's behaviour): selecting a video plays it in the
 *   Inspector and loops it inside its trim window — "the Inspector is the
 *   player". A sound card waits for its play button, as before.
 * - "still": nothing starts by itself; the poster shows until a click on
 *   the preview (or the sound's play button).
 *
 * Either way the playback costs no per-frame React render and no store
 * write: the Inspector clock (`clocks.inspector`) carries the playhead. The
 * setting is written only through `settings.set` (Settings → Interface).
 */
import { useSyncExternalStore } from "react";
import { on } from "../kernel/events/hub";
import { settingsService } from "../kernel/services/settings";

export const INSPECTOR_PLAYBACK_KEY = "inspectorPlayback";
export const INSPECTOR_PLAYBACK_OPTIONS = ["play", "still"] as const;
export type InspectorPlayback = (typeof INSPECTOR_PLAYBACK_OPTIONS)[number];

/** the stored value read safely (pure): anything but "still" is "play" */
export function parseInspectorPlayback(raw: unknown): InspectorPlayback {
  return raw === "still" ? "still" : "play";
}

/**
 * The `autoPlay` the Inspector hands MediaView (pure): "play" keeps each
 * media kind's own default (a video plays, a sound waits), "still" starts
 * nothing.
 */
export function inspectorAutoPlay(mode: InspectorPlayback): false | undefined {
  return mode === "still" ? false : undefined;
}

export function readInspectorPlayback(): InspectorPlayback {
  return parseInspectorPlayback(settingsService.get("kernel", INSPECTOR_PLAYBACK_KEY));
}

function subscribe(cb: () => void): () => void {
  return on("settings.changed", (e) => {
    const p = e.payload as { pluginId?: string; key?: string } | undefined;
    if (p?.pluginId === "kernel" && p.key === INSPECTOR_PLAYBACK_KEY) cb();
  });
}

/** the current choice, re-rendering only when the setting changes */
export function useInspectorPlayback(): InspectorPlayback {
  return useSyncExternalStore(subscribe, readInspectorPlayback, readInspectorPlayback);
}
