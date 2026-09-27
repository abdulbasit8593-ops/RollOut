/**
 * The Library's keys (the key router, src/shortcuts/router.ts), registered in
 * activate() through ctx.surfaces:
 *  - library.preview  the preview pane (`aside.lib-details`, ItemPreview) — it
 *    claims the keys when it opens (a double-click opened it) and keeps them
 *    until another panel is clicked: Esc (a field → leave the field, else close
 *    the pane), Ctrl+C (copy an image), the rebindable `editor.*` video
 *    transport, Ctrl+A / Ctrl+D (+Shift) nudge the In / Out point. Its bindings
 *    act on the mounted pane's handle (previewHandle.ts) and answer null
 *    without one. It extends the tab root: on the Library tab and in the
 *    Documents embed alike.
 *  - the Library TAB root (tab:<id>): type anywhere → the search box, while no
 *    preview is open.
 */
import { tabSurfaceId, type Binding, type KeyInfo, type KeyResult } from "../../kernel/registry/surfaces";
import type { PluginContext } from "../../kernel/plugins/context";
import { previewHandle, type PreviewHandle } from "./previewHandle";
import { useLibrary } from "./libraryStore";

export const PREVIEW_SURFACE = "library.preview";

const FRAME_STEP = 3 / 30;

/** a binding that acts on the mounted pane (null — not consumed — when none is) */
const withPane = (label: string, fn: (h: PreviewHandle, k: KeyInfo) => boolean | void) => (k: KeyInfo): KeyResult => {
  const h = previewHandle();
  if (!h) return null;
  return { local: label, run: () => void fn(h, k) };
};
/** the same, only while the pane shows a video */
const withVideo = (label: string, fn: (v: HTMLVideoElement, h: PreviewHandle) => void) => (): KeyResult => {
  const h = previewHandle();
  const v = h?.video() ?? null;
  return h && v ? { local: label, run: () => fn(v, h) } : null;
};
const seek = (v: HTMLVideoElement, d: number) => (v.currentTime = Math.min(v.duration || 1e9, Math.max(0, v.currentTime + d)));
const ctrlLetter = (letter: string, shift: boolean) => ({ test: (k: KeyInfo) => k.ctrl && !k.alt && k.shift === shift && k.key.toLowerCase() === letter, display: `Ctrl + ${shift ? "Shift + " : ""}${letter.toUpperCase()}` });

function leaveField(): void {
  const el = typeof document === "undefined" ? null : document.activeElement;
  if (el && "blur" in el && typeof (el as HTMLElement).blur === "function") (el as HTMLElement).blur();
}

/** the preview pane's table */
export function previewBindings(): Binding[] {
  return [
    {
      id: "library.preview.escape",
      label: "Leave the field / close the preview",
      match: { combo: "Escape" },
      repeat: "ignore",
      inEditable: true,
      run: (k) => {
        const h = previewHandle();
        if (!h) return null;
        return k.target.editable ? { local: "leave the field", run: leaveField } : { local: "close the preview", run: () => h.close() };
      },
    },
    {
      id: "library.preview.copyImage",
      label: "Copy the image",
      match: { combo: "Ctrl+C" },
      repeat: "ignore",
      run: () => {
        const h = previewHandle();
        const it = h ? useLibrary.getState().items[h.itemId] : undefined;
        return h && it && (it.mediaKind ?? "video") === "image" ? { local: "copy the image", run: () => void h.copyImage() } : null;
      },
    },
    { id: "library.preview.restart", label: "Video · restart from the In point", match: { action: "editor.restart" }, repeat: "ignore", run: withVideo("restart", (v, h) => ((v.currentTime = h.inSec()), void v.play())) },
    { id: "library.preview.playPause", label: "Video · play / pause", match: { action: "editor.playPause" }, repeat: "ignore", run: withVideo("play / pause", (v) => void (v.paused ? v.play() : v.pause())) },
    { id: "library.preview.screenshot", label: "Video · take a screenshot", match: { action: "editor.screenshot" }, repeat: "ignore", run: withPane("screenshot", (h) => h.screenshot()) },
    { id: "library.preview.back5s", label: "Video · back 5 seconds", match: { action: "editor.seekBack5s" }, repeat: "allow", run: withVideo("back 5 s", (v) => seek(v, -5)) },
    { id: "library.preview.fwd5s", label: "Video · forward 5 seconds", match: { action: "editor.seekFwd5s" }, repeat: "allow", run: withVideo("forward 5 s", (v) => seek(v, 5)) },
    { id: "library.preview.backFrames", label: "Video · back 3 frames", match: { action: "editor.seekBackFrames" }, repeat: "allow", run: withVideo("back 3 frames", (v) => seek(v, -FRAME_STEP)) },
    { id: "library.preview.fwdFrames", label: "Video · forward 3 frames", match: { action: "editor.seekFwdFrames" }, repeat: "allow", run: withVideo("forward 3 frames", (v) => seek(v, FRAME_STEP)) },
    // In / Out nudges: a held key repeats (the pane commits once, 350 ms after the last press)
    { id: "library.preview.inLater", label: "In point later", match: ctrlLetter("a", false), repeat: "allow", run: withPane("In point later", (h) => h.nudge("in", 1)) },
    { id: "library.preview.inEarlier", label: "In point earlier", match: ctrlLetter("a", true), repeat: "allow", run: withPane("In point earlier", (h) => h.nudge("in", -1)) },
    { id: "library.preview.outEarlier", label: "Out point earlier", match: ctrlLetter("d", false), repeat: "allow", run: withPane("Out point earlier", (h) => h.nudge("out", -1)) },
    { id: "library.preview.outLater", label: "Out point later", match: ctrlLetter("d", true), repeat: "allow", run: withPane("Out point later", (h) => h.nudge("out", 1)) },
  ];
}

/** one printable character, no Ctrl / Alt: the Library tab's type-anywhere search */
export const isTypeaheadKey = (k: KeyInfo): boolean => k.key.length === 1 && !k.ctrl && !k.alt;

/** the Library tab root's type-anywhere search; null while a preview is open (the pane owns the keys) */
export function typeaheadBinding(typeInto: (ch: string) => void): Binding {
  return {
    id: "library.typeahead",
    label: "Type anywhere to search",
    match: { test: isTypeaheadKey, display: "type to search" },
    repeat: "allow",
    run: (k) => (useLibrary.getState().editingId ? null : { local: "type to search", run: () => typeInto(k.key) }),
  };
}

/** registered in activate(); the host also disposes them with the plugin */
export function armLibraryKeys(surfaces: PluginContext["surfaces"], libraryTabId: string, typeInto: (ch: string) => void): () => void {
  const offs = [surfaces.register({ id: PREVIEW_SURFACE, label: "Library preview", bindings: previewBindings() }), surfaces.addBindings(tabSurfaceId(libraryTabId), [typeaheadBinding(typeInto)])];
  return () => {
    for (const off of offs) off();
  };
}
