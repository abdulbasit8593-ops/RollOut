/**
 * The text tool (T): while it is on, a click anywhere on the canvas places a
 * text label there (`canvas.addTextNote { pos }` — the command also asks for
 * the focus, so typing starts at once) and the tool goes back to Select, as
 * Excalidraw's does. The overlay sits above the pane and the cards (the
 * zoom tool's shape); a double-click on the empty pane places a label too,
 * whatever the tool (flowHandlers.onPaneDoubleClick).
 */
import { run } from "../commands/ui";
import { getRf } from "./rfInstance";

export function TextToolOverlay() {
  return (
    <div
      className="text-tool-overlay"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const rf = getRf();
        if (!rf) return;
        e.preventDefault();
        const pos = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
        void run("canvas.addTextNote", { pos }).then(() => run("tool.set", { tool: "select" }));
      }}
    />
  );
}
