/**
 * The Studio's key surfaces (the key router, src/shortcuts/router.ts):
 *  - studio.timeline  the Studio tab (`.studio-view`), its default surface
 *  - studio.strip     the timeline under the canvas (`.canvas-tl`)
 * Both name the "studio" undo history, so Ctrl+Z after a click in the strip
 * undoes the strip (not the canvas under it), and both extend the TAB ROOT —
 * never the canvas: a key the strip does not bind never falls to the canvas.
 * The strip's own key table still rides TimelineEditor's listener; its rows
 * move onto these surfaces with the plugin SDK's ctx.surfaces.
 */
import { registerSurface } from "../../../kernel/registry/surfaces";

export const TIMELINE_SURFACE = "studio.timeline";
export const STRIP_SURFACE = "studio.strip";

/** registered in activate(); the disposer takes both surfaces (and any hold they started) with the plugin */
export function armTimelineSurfaces(studioTabId: string): () => void {
  const offs = [
    registerSurface({ id: TIMELINE_SURFACE, label: "Studio timeline", history: "studio", defaultFor: [studioTabId], bindings: [], pluginId: "studio" }),
    registerSurface({ id: STRIP_SURFACE, label: "Timeline under the canvas", history: "studio", bindings: [], pluginId: "studio" }),
  ];
  return () => {
    for (const off of offs) off();
  };
}
