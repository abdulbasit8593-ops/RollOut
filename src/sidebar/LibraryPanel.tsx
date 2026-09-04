/**
 * The Library panel of the left dock (FP1-4): the canvas's embedded Library
 * — the full LibraryView (search, filters, editors) with add-to-canvas on
 * double-click and the frame / ingredient assignments on right-click — the
 * very body that used to hang off the RIGHT tools rail as CanvasLibPanel
 * (Appendix A: "the library quick-access rail survives as the second
 * left-dock panel"). `libOpen.canvas` is derived from the dock state, so the
 * Inspector's yield rule and the Library shortcuts see no change. FP1-6
 * turns this into the Library plugin's contribution.
 */
import { LibraryView } from "../library/LibraryView";
import { run } from "../commands/ui";

export function LibraryPanel() {
  return (
    <div className="dock-library">
      <LibraryView
        embed={{
          mode: "canvas",
          onDouble: (item) => void run("library.addItemToCanvas", { itemId: item.id }),
          menuExtras: (item) => [
            { label: "Add to canvas", run: () => void run("library.addItemToCanvas", { itemId: item.id }) },
            ...((item.mediaKind ?? "video") === "image"
              ? [
                  { label: "Set as START frame (selected gens)", run: () => void run("library.assignItemFrame", { itemId: item.id, slot: "first" }) },
                  { label: "Set as END frame (selected gens)", run: () => void run("library.assignItemFrame", { itemId: item.id, slot: "last" }) },
                  { label: "Add as ingredient (selected gens)", run: () => void run("library.assignItemFrame", { itemId: item.id, slot: "ingredient" }) },
                ]
              : []),
          ],
        }}
      />
    </div>
  );
}
