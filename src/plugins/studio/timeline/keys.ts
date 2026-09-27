/**
 * The timeline's keyboard (FP2-4): CapCut's defaults, every one a rebindable
 * key action (`ctx.keys.register`, Settings → Shortcuts) that dispatches a
 * studio.* command. The key router owns the press (src/shortcuts/router.ts):
 * timeline/surfaces.ts builds the bindings of the two key surfaces —
 * studio.timeline (the Studio tab) and studio.strip (the timeline under the
 * canvas) — from THIS table, so a key works where the user last clicked, and
 * only there. Each row declares its repeat policy (seek, frames, markers and
 * zoom repeat while held; toggles, cuts and deletes fire once) and Space is
 * pointer-routed (over the strip it plays, over the canvas it pans). A row
 * whose run answers null is not the timeline's right now: the key is not
 * consumed. Ctrl+R (the strip itself) is a row of the canvas TAB, not of the
 * timeline (CANVAS_TIMELINE_KEY).
 */
import type { RepeatPolicy } from "../../../kernel/registry/surfaces";

export interface TimelineKey {
  id: string;
  label: string;
  def: string;
  /** held down: "allow" repeats (seek, frames, markers, zoom), "ignore" fires once */
  repeat: RepeatPolicy;
  /** "pointer": the surface under the pointer owns it (Space only) */
  route?: "pointer";
  /** the command and params to dispatch; null = nothing to act on (the key is not consumed) */
  run: (ctx: { selection: string[]; magnet: boolean; snapping: boolean; linkage: boolean; previewAxis: boolean; enabledOfSelection: boolean | null }) => { name: string; params?: unknown } | null;
}

const cmd = (name: string, params?: unknown) => () => ({ name, params });

export const TIMELINE_KEYS: TimelineKey[] = [
  // transport
  { id: "studio.key.playPause", label: "Timeline · play / pause", def: "Space", repeat: "ignore", route: "pointer", run: cmd("studio.togglePlay") },
  { id: "studio.key.shuttleBack", label: "Timeline · shuttle backwards (J)", def: "J", repeat: "ignore", run: cmd("studio.shuttle", { dir: "back" }) },
  { id: "studio.key.shuttleStop", label: "Timeline · shuttle stop (K)", def: "K", repeat: "ignore", run: cmd("studio.shuttle", { dir: "stop" }) },
  { id: "studio.key.shuttleFwd", label: "Timeline · shuttle forwards (L)", def: "L", repeat: "ignore", run: cmd("studio.shuttle", { dir: "fwd" }) },
  { id: "studio.key.prevFrame", label: "Timeline · previous frame", def: "ArrowLeft", repeat: "allow", run: cmd("studio.seek", { deltaFrames: -1 }) },
  { id: "studio.key.nextFrame", label: "Timeline · next frame", def: "ArrowRight", repeat: "allow", run: cmd("studio.seek", { deltaFrames: 1 }) },
  { id: "studio.key.back10", label: "Timeline · back 10 frames", def: "Shift+ArrowLeft", repeat: "allow", run: cmd("studio.seek", { deltaFrames: -10 }) },
  { id: "studio.key.fwd10", label: "Timeline · forward 10 frames", def: "Shift+ArrowRight", repeat: "allow", run: cmd("studio.seek", { deltaFrames: 10 }) },
  { id: "studio.key.toStart", label: "Timeline · first frame", def: "Home", repeat: "allow", run: cmd("studio.seek", { to: "start" }) },
  { id: "studio.key.toEnd", label: "Timeline · last frame", def: "End", repeat: "allow", run: cmd("studio.seek", { to: "end" }) },
  { id: "studio.key.prevCut", label: "Timeline · previous cut point", def: "ArrowUp", repeat: "allow", run: cmd("studio.seek", { to: "prevCut" }) },
  { id: "studio.key.nextCut", label: "Timeline · next cut point", def: "ArrowDown", repeat: "allow", run: cmd("studio.seek", { to: "nextCut" }) },
  { id: "studio.key.playFromIn", label: "Timeline · play from the In point", def: "Shift+Enter", repeat: "ignore", run: cmd("studio.playPreview", { fromIn: true }) },
  { id: "studio.key.setIn", label: "Timeline · In point here", def: "I", repeat: "ignore", run: () => ({ name: "studio.setInOutAtPlayhead", params: { which: "in" } }) },
  { id: "studio.key.setOut", label: "Timeline · Out point here", def: "O", repeat: "ignore", run: () => ({ name: "studio.setInOutAtPlayhead", params: { which: "out" } }) },
  // cutting
  { id: "studio.key.split", label: "Timeline · split at the playhead", def: "Ctrl+B", repeat: "ignore", run: cmd("studio.splitClips") },
  { id: "studio.key.splitAll", label: "Timeline · split every track", def: "Ctrl+Shift+B", repeat: "ignore", run: cmd("studio.splitClips", { all: true }) },
  { id: "studio.key.delete", label: "Timeline · delete the selection", def: "Delete", repeat: "ignore", run: ({ selection }) => (selection.length ? { name: "studio.removeClips" } : null) },
  { id: "studio.key.deleteLeft", label: "Timeline · delete left of the playhead (Q)", def: "Q", repeat: "ignore", run: cmd("studio.deleteLeft") },
  { id: "studio.key.deleteRight", label: "Timeline · delete right of the playhead (W)", def: "W", repeat: "ignore", run: cmd("studio.deleteRight") },
  { id: "studio.key.rippleDelete", label: "Timeline · delete and close the gap", def: "Shift+Delete", repeat: "ignore", run: ({ selection }) => (selection.length ? { name: "studio.removeClips", params: { ripple: true } } : null) }, // 2026-09-20: Ctrl+Shift+D is a browser accelerator the WebView keeps; Shift+Delete is Premiere's ripple delete
  { id: "studio.key.copy", label: "Timeline · copy", def: "Ctrl+C", repeat: "ignore", run: ({ selection }) => (selection.length ? { name: "studio.copyClips" } : null) },
  { id: "studio.key.cut", label: "Timeline · cut", def: "Ctrl+X", repeat: "ignore", run: ({ selection }) => (selection.length ? { name: "studio.cutClips" } : null) },
  { id: "studio.key.paste", label: "Timeline · paste at the playhead", def: "Ctrl+V", repeat: "ignore", run: cmd("studio.pasteClips") },
  { id: "studio.key.copyProps", label: "Timeline · copy the clip's properties", def: "Ctrl+Alt+C", repeat: "ignore", run: ({ selection }) => (selection.length === 1 ? { name: "studio.copyClipProps" } : null) },
  { id: "studio.key.pasteProps", label: "Timeline · paste properties onto the selection", def: "Ctrl+Alt+V", repeat: "ignore", run: ({ selection }) => (selection.length ? { name: "studio.pasteClipProps" } : null) },
  { id: "studio.key.duplicate", label: "Timeline · duplicate", def: "Ctrl+D", repeat: "ignore", run: ({ selection }) => (selection.length ? { name: "studio.duplicateClips" } : null) },
  { id: "studio.key.selectAll", label: "Timeline · select every clip", def: "Ctrl+A", repeat: "ignore", run: cmd("studio.selectAll") },
  { id: "studio.key.deselect", label: "Timeline · clear the selection", def: "Alt+X", repeat: "ignore", run: cmd("studio.deselect") },
  { id: "studio.key.selectLeft", label: "Timeline · select everything left of the playhead", def: "[", repeat: "ignore", run: cmd("studio.selectSide", { side: "left" }) },
  { id: "studio.key.selectRight", label: "Timeline · select everything right of the playhead", def: "]", repeat: "ignore", run: cmd("studio.selectSide", { side: "right" }) },
  { id: "studio.key.group", label: "Timeline · group", def: "Ctrl+G", repeat: "ignore", run: ({ selection }) => (selection.length > 1 ? { name: "studio.groupClips" } : null) },
  { id: "studio.key.ungroup", label: "Timeline · ungroup", def: "Ctrl+Shift+G", repeat: "ignore", run: ({ selection }) => (selection.length ? { name: "studio.ungroupClips" } : null) },
  { id: "studio.key.compound", label: "Timeline · create a compound clip", def: "Alt+G", repeat: "ignore", run: ({ selection }) => (selection.length ? { name: "studio.makeCompound" } : null) },
  { id: "studio.key.explodeCompound", label: "Timeline · ungroup the compound clip", def: "Alt+Shift+G", repeat: "ignore", run: ({ selection }) => (selection.length === 1 ? { name: "studio.explodeCompound" } : null) },
  { id: "studio.key.toggleEnabled", label: "Timeline · activate / deactivate the clip (V)", def: "V", repeat: "ignore", run: ({ selection, enabledOfSelection }) => (selection.length ? { name: "studio.setClipsEnabled", params: { enabled: enabledOfSelection === false } } : null) },
  { id: "studio.key.detachAudio", label: "Timeline · detach / extract audio", def: "Ctrl+Shift+S", repeat: "ignore", run: ({ selection }) => (selection.length === 1 ? { name: "studio.detachAudio" } : null) },
  { id: "studio.key.link", label: "Timeline · link the selected clips", def: "Ctrl+L", repeat: "ignore", run: ({ selection }) => (selection.length > 1 ? { name: "studio.linkClips" } : null) },
  { id: "studio.key.muteClip", label: "Timeline · mute / unmute the clip", def: "Ctrl+M", repeat: "ignore", run: ({ selection }) => (selection.length ? { name: "studio.toggleMute" } : null) },
  { id: "studio.key.freeze", label: "Timeline · freeze frame", def: "Alt+F", repeat: "ignore", run: cmd("studio.freezeFrame") },
  { id: "studio.key.rotate", label: "Timeline · rotate the clip 90°", def: "R", repeat: "ignore", run: ({ selection }) => (selection.length ? { name: "studio.rotateClips", params: { degrees: 90 } } : null) },
  { id: "studio.key.flipH", label: "Timeline · flip the clip horizontally", def: "Ctrl+Shift+F", repeat: "ignore", run: ({ selection }) => (selection.length ? { name: "studio.flipClips", params: { axis: "h" } } : null) },
  { id: "studio.key.addKeyframe", label: "Timeline · add a keyframe at the playhead", def: "Alt+K", repeat: "ignore", run: ({ selection }) => (selection.length === 1 ? { name: "studio.keyframeHere" } : null) },
  // tools and view
  { id: "studio.key.toolSelect", label: "Timeline · select tool (A)", def: "A", repeat: "ignore", run: cmd("studio.setTool", { tool: "select" }) },
  { id: "studio.key.toolSplit", label: "Timeline · split tool (B)", def: "B", repeat: "ignore", run: cmd("studio.setTool", { tool: "split" }) },
  { id: "studio.key.zoomIn", label: "Timeline · zoom in", def: "Ctrl+=", repeat: "allow", run: cmd("studio.zoom", { factor: 1.5 }) },
  { id: "studio.key.zoomOut", label: "Timeline · zoom out", def: "Ctrl+-", repeat: "allow", run: cmd("studio.zoom", { factor: 1 / 1.5 }) },
  { id: "studio.key.zoomFit", label: "Timeline · fit the whole timeline", def: "Shift+Z", repeat: "ignore", run: () => ({ name: "studio.zoomFit" }) },
  { id: "studio.key.magnet", label: "Timeline · main track magnet (P)", def: "P", repeat: "ignore", run: ({ magnet }) => ({ name: "studio.setSettings", params: { patch: { magnet: !magnet } } }) },
  { id: "studio.key.snapping", label: "Timeline · auto snapping (N)", def: "N", repeat: "ignore", run: ({ snapping }) => ({ name: "studio.setSettings", params: { patch: { snapping: !snapping } } }) },
  { id: "studio.key.linkage", label: "Timeline · linkage (~)", def: "`", repeat: "ignore", run: ({ linkage }) => ({ name: "studio.setSettings", params: { patch: { linkage: !linkage } } }) },
  { id: "studio.key.previewAxis", label: "Timeline · preview axis (S)", def: "S", repeat: "ignore", run: ({ previewAxis }) => ({ name: "studio.setSettings", params: { patch: { previewAxis: !previewAxis } } }) },
  // markers
  { id: "studio.key.marker", label: "Timeline · add a marker (M)", def: "M", repeat: "ignore", run: cmd("studio.addMarker") },
  { id: "studio.key.markerColor", label: "Timeline · add a marker with the next colour", def: "Alt+M", repeat: "ignore", run: cmd("studio.addMarker", { nextColor: true }) },
  { id: "studio.key.nextMarker", label: "Timeline · next marker", def: "Shift+M", repeat: "allow", run: cmd("studio.seek", { to: "nextMarker" }) },
  { id: "studio.key.prevMarker", label: "Timeline · previous marker", def: "Alt+Shift+M", repeat: "allow", run: cmd("studio.seek", { to: "prevMarker" }) },
];

/** Ctrl+R: show / hide the timeline under the canvas — a row of the CANVAS TAB (the strip reaches it through its chain; the Studio tab never toggles the canvas strip) */
export const CANVAS_TIMELINE_KEY = { id: "studio.key.canvasTimeline", label: "Canvas · show / hide the timeline under the canvas", def: "Ctrl+R" } as const;
