/**
 * Installs the global keyboard listeners: the shortcut table from keymap.ts,
 * plus the hold-Space-to-pan behavior. Typing in an input/textarea suppresses
 * single-key shortcuts entirely (pressing "v" in a prompt must not switch
 * tools). The right panel's preview tab adds its own ←/→ listener.
 */
import { useEffect } from "react";
import { useApp } from "../state/appStore";
import { copySelection, pasteAt } from "../canvas/clipboard";
import { matchesKey } from "./keymap";
import { useLibrary } from "../library/libraryStore";
import { canvasStore } from "../state/canvasStore";
import { lastMouse } from "../canvas/mouseTracker";
import { dispatchShortcut, isEditableTarget } from "./keymap";

export function useShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const app = useApp.getState();

      if (isEditableTarget(e)) return; // let inputs behave natively

      // Esc cascade, every tab: editor first, then the library panel
      if (e.key === "Escape") {
        const lib = useLibrary.getState();
        if (lib.editingId) {
          lib.openEditor(null);
          e.preventDefault();
          return;
        }
        if (app.view === "canvas" && app.libOpen.canvas) {
          app.setLibOpen("canvas", false);
          e.preventDefault();
          return;
        }
        if (app.view === "docs" && app.libOpen.docs) {
          app.setLibOpen("docs", false);
          e.preventDefault();
          return;
        }
      }
      // The Library has its own simple interactions — canvas shortcuts
      // (tools, delete, duplicate…) must not fire underneath it.
      if (app.view !== "canvas") return;

      if (matchesKey(e, "canvas.copy")) {
        copySelection();
        e.preventDefault();
        return;
      }
      if (matchesKey(e, "canvas.paste")) {
        pasteAt({ ...lastMouse });
        e.preventDefault();
        return;
      }

      if (e.key === "F2") {
        const sel = canvasStore.getState().nodes.filter((n) => n.selected);
        if (sel.length === 1) {
          app.setRenamingNode(app.renamingNode ? null : sel[0].id);
          e.preventDefault();
          return;
        }
      }

      // "d" deletes like Delete (never while the editor's A/D trim keys live)
      if (matchesKey(e, "canvas.delete")) {
        canvasStore.getState().deleteSelected();
        e.preventDefault();
        return;
      }

      if (e.key === " ") {
        if (!e.repeat) {
          app.setSpaceHeld(true);
          // a focused dock button / just-added node steals the hold —
          // release it so the pane owns the drag
          const el = document.activeElement;
          if (el instanceof HTMLElement && el !== document.body) el.blur();
        }
        e.preventDefault(); // stop the page from scrolling
        return;
      }

      if (dispatchShortcut(e)) e.preventDefault();
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === " ") useApp.getState().setSpaceHeld(false);
    };
    const onBlur = () => useApp.getState().setSpaceHeld(false);

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);
}
