/**
 * Installs the global keyboard listeners: the shortcut table from keymap.ts,
 * plus the hold-Space-to-pan behavior. Typing in an input/textarea suppresses
 * single-key shortcuts entirely (pressing "v" in a prompt must not switch
 * tools). The Library editor and the fullscreen overlay add their own
 * capture-phase video-transport listeners (editor.* keys).
 *
 * Phase 2: keys dispatch commands (source "keyboard"). Ctrl+K and Esc are
 * handled before the canvas-only gate so the palette works on every tab.
 * This is the ONLY file that imports mouseTracker (a window listener at
 * import time), which is why keymap.ts stays Node-safe.
 */
import { useEffect } from "react";
import { useApp } from "../state/appStore";
import { pasteAt } from "../canvas/clipboard";
import { useProjects } from "../projects/projectsStore";
import { canvasStore } from "../state/canvasStore";
import { lastMouse } from "../canvas/mouseTracker";
import { dispatch } from "../kernel/commands/bus";
import { dispatchShortcut, isEditableTarget, matchesKey } from "./keymap";
import { hasCommand } from "../commands/ui";

const asKeyboard = (name: string, params?: unknown) => void dispatch(name, params, { source: "keyboard" });

export function useShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const app = useApp.getState();

      // F8: the performance HUD — on every tab, the gate included, even from inside a text field (a debug overlay is chrome, not editing)
      if (matchesKey(e, "debug.toggleHud")) {
        asKeyboard("debug.toggleHud", {});
        e.preventDefault();
        return;
      }
      // Ctrl+K: the command palette, on every tab and even from inside a text field (D6) — it is not a text-editing chord
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
        asKeyboard("help.togglePalette");
        e.preventDefault();
        return;
      }

      if (isEditableTarget(e)) return; // let inputs behave natively

      // Esc cascade, every tab: palette, cheatsheet (a full-screen overlay), editor, then the library panel
      if (e.key === "Escape") {
        if (app.paletteOpen) {
          asKeyboard("help.togglePalette", { open: false });
          e.preventDefault();
          return;
        }
        if (app.cheatsheetOpen) {
          asKeyboard("help.toggleCheatsheet", { open: false });
          e.preventDefault();
          return;
        }
        // (FP1-6: the Library's preview pane handles its own Esc — the plugin owns that keyboard)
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
      // On the project gate no canvas command can run (and `view` still says "canvas" — leaveProject never resets it):
      // stop here instead of dispatching a NOT_AVAILABLE warn per key press.
      if (useProjects.getState().activeId === null) return;
      // The Library has its own simple interactions — canvas shortcuts
      // (tools, delete, duplicate…) must not fire underneath it.
      if (app.view !== "canvas") {
        // FP2-4: undo / redo reach the focused surface on every tab (the timeline on Studio); the rest of the table is the canvas's
        if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key.toLowerCase() === "z" || (!e.shiftKey && e.key.toLowerCase() === "y"))) {
          asKeyboard(e.shiftKey || e.key.toLowerCase() === "y" ? "history.redo" : "history.undo");
          e.preventDefault();
        }
        return;
      }

      if (matchesKey(e, "sidebar.toggle")) {
        asKeyboard("sidebar.toggle", {}); // FP1-4: the left dock
        e.preventDefault();
        return;
      }
      if (matchesKey(e, "canvas.copySelection")) {
        asKeyboard("canvas.copySelection");
        e.preventDefault();
        return;
      }
      if (matchesKey(e, "canvas.pasteGraph")) {
        pasteAt({ ...lastMouse }); // the chooser: pastes directly, or asks selection vs workflow — then dispatches canvas.pasteGraph
        e.preventDefault();
        return;
      }

      if (e.key === "F2") {
        const sel = canvasStore.getState().nodes.filter((n) => n.selected);
        if (sel.length === 1) {
          app.setRenamingNode(app.renamingNode ? null : sel[0].id); // UI state: the rename bar (its commit dispatches canvas.renameNode)
          e.preventDefault();
          return;
        }
      }

      // FP1-2: the fullscreen toggle (Shift+F by default, rebindable) — open on the one selected media node; the overlay itself handles the close
      if (matchesKey(e, "media.fullscreen")) {
        const sel = canvasStore.getState().nodes.filter((n) => n.selected);
        if (sel.length === 1) {
          asKeyboard("media.fullscreen", { nodeId: sel[0].id });
          e.preventDefault();
          return;
        }
      }

      // FP3-1: the screenshot of the one selected video's mounted preview (Inspector or fullscreen)
      if (matchesKey(e, "editor.screenshot")) {
        const sel = canvasStore.getState().nodes.filter((n) => n.selected);
        if (sel.length === 1) {
          asKeyboard("media.screenshot", { nodeId: sel[0].id });
          e.preventDefault();
          return;
        }
      }

      // "d" deletes like Delete
      if (matchesKey(e, "canvas.deleteSelection")) {
        asKeyboard("canvas.deleteSelection");
        e.preventDefault();
        return;
      }

      // FP3-0: Ctrl+Space = focus the workflow — checked BEFORE the hold-to-pan space branch, which swallows every Space
      // 2026-09-17: the timeline under the canvas (Ctrl+R by default — a plugin key; the open panel's own listener catches it first)
      if (hasCommand("studio.toggleCanvasTimeline") && matchesKey(e, "studio.key.canvasTimeline")) {
        asKeyboard("studio.toggleCanvasTimeline");
        e.preventDefault();
        return;
      }
      if (matchesKey(e, "view.focusWorkflow")) {
        asKeyboard("view.focusWorkflow");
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
