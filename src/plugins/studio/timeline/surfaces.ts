/**
 * The Studio's key surfaces (the key router, src/shortcuts/router.ts):
 *  - studio.timeline  the Studio tab (`.studio-view`), its default surface
 *  - studio.strip     the timeline under the canvas (`.canvas-tl`)
 * Both carry the SAME table, built from TIMELINE_KEYS (keys.ts) plus Escape
 * (deselect) and Backspace (remove the selection); every run reads the
 * timeline store at press time and answers null when there is nothing to act
 * on — the key is then NOT consumed and walks on up the chain. Both name the
 * "studio" undo history, so Ctrl+Z after a click in the strip undoes the strip
 * (not the canvas under it), and both extend the TAB ROOT — never the canvas:
 * a key the strip does not bind never falls to the canvas beside it. Space is
 * pointer-routed: over the strip it plays, over the canvas it pans. Ctrl+R
 * (show / hide the strip) is a row the plugin adds to tab:canvas.
 */
import { tabSurfaceId, type Binding, type KeyResult } from "../../../kernel/registry/surfaces";
import type { PluginContext } from "../../../kernel/plugins/context";
import { CANVAS_TIMELINE_KEY, TIMELINE_KEYS, type TimelineKey } from "./keys";
import { useTimeline } from "./store";

export const TIMELINE_SURFACE = "studio.timeline";
export const STRIP_SURFACE = "studio.strip";

/** what a timeline row reads at press time: the document being edited now and its selection; null = no timeline open */
function pressContext(): Parameters<TimelineKey["run"]>[0] | null {
  const s = useTimeline.getState();
  const d = s.activeId ? s.docs.find((x) => x.id === s.activeId) : undefined;
  if (!d) return null;
  const sel = s.selection;
  const enabled = sel.length ? sel.every((id) => d.tracks.some((t) => t.clips.some((c) => c.id === id && c.enabled))) : null;
  return { selection: sel, magnet: d.settings.magnet, snapping: d.settings.snapping, linkage: d.settings.linkage, previewAxis: d.settings.previewAxis, enabledOfSelection: enabled };
}

function rowBinding(k: TimelineKey): Binding {
  return {
    id: k.id,
    label: k.label,
    match: { action: k.id },
    repeat: k.repeat,
    ...(k.route ? { route: k.route } : {}),
    run: (): KeyResult => {
      const at = pressContext();
      const r = at ? k.run(at) : null;
      return r ? (r.params === undefined ? { command: r.name } : { command: r.name, params: r.params }) : null;
    },
  };
}

const hasSelection = () => pressContext() !== null && useTimeline.getState().selection.length > 0;

/** the table both timeline surfaces carry (a function: the rows are read when armed) */
export function timelineBindings(): Binding[] {
  return [
    ...TIMELINE_KEYS.map(rowBinding),
    // fixed keys: Escape clears the selection, Backspace removes it — nothing selected = not the timeline's (the key walks on)
    { id: "studio.key.escape", label: "Timeline · clear the selection (Esc)", match: { combo: "Escape" }, repeat: "ignore", run: () => (hasSelection() ? { command: "studio.deselect" } : null) },
    { id: "studio.key.backspace", label: "Timeline · delete the selection (Backspace)", match: { combo: "Backspace" }, repeat: "ignore", run: () => (hasSelection() ? { command: "studio.removeClips" } : null) },
  ];
}

/** the canvas tab's Ctrl+R row (the strip reaches it through its chain; the Studio tab has no such row) */
export function canvasTimelineBinding(): Binding {
  return { id: CANVAS_TIMELINE_KEY.id, label: CANVAS_TIMELINE_KEY.label, match: { action: CANVAS_TIMELINE_KEY.id }, repeat: "ignore", run: () => ({ command: "studio.toggleCanvasTimeline" }) };
}

/** registered in activate() through ctx.surfaces; the host also disposes them (and any hold they started) with the plugin */
export function armTimelineSurfaces(surfaces: PluginContext["surfaces"], studioTabId: string, canvasTabId: string): () => void {
  const offs = [
    surfaces.register({ id: TIMELINE_SURFACE, label: "Studio timeline", history: "studio", defaultFor: [studioTabId], bindings: timelineBindings() }),
    surfaces.register({ id: STRIP_SURFACE, label: "Timeline under the canvas", history: "studio", bindings: timelineBindings() }),
    surfaces.addBindings(tabSurfaceId(canvasTabId), [canvasTimelineBinding()]),
  ];
  return () => {
    for (const off of offs) off();
  };
}
