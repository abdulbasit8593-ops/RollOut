/**
 * The bottom-center dock (styled after the ElevenLabs Flows toolbar).
 * Gen buttons work two ways: click = add at the middle of the screen,
 * drag = drop the new node exactly where you release (pointer ghost).
 * Every button dispatches a command (Phase 2); the drag path dispatches
 * canvas.addGenerator with the release point.
 */
import { Clapperboard, Hand, Image as ImageIcon, MousePointer2, StickyNote, Upload } from "lucide-react";
import { useApp } from "../state/appStore";
import { run } from "../commands/ui";
import type { GenKind } from "../types";
import { startDockDrag } from "./dockDrag";

function addAtCenter(kind: GenKind) {
  void run("canvas.addGenerator", { kind }); // no pos → the handler uses the screen centre
}

export function DockBar() {
  const tool = useApp((s) => s.tool);

  return (
    <div className="dock">
      <button className={`dock-btn ${tool === "select" ? "active" : ""}`} title="Select (V)" onClick={() => void run("tool.set", { tool: "select" })}>
        <MousePointer2 size={16} />
      </button>
      <button className="dock-btn" title="Text note — attaches information to any node" onClick={() => void run("canvas.addTextNote")}>
        <StickyNote size={16} />
      </button>
      <button className={`dock-btn ${tool === "hand" ? "active" : ""}`} title="Hand — pan the canvas (H, or hold Space)" onClick={() => void run("tool.set", { tool: "hand" })}>
        <Hand size={16} />
      </button>

      <div className="divider" />

      <button
        className="dock-btn"
        title="Add an Image Generation node (click, or drag onto the canvas)"
        onPointerDown={(e) => startDockDrag("flow.imageGen", e, () => addAtCenter("flow.imageGen"))}
      >
        <ImageIcon size={16} />
        <span className="lbl">Image Gen</span>
      </button>
      <button
        className="dock-btn"
        title="Add a Video Generation node (click, or drag onto the canvas)"
        onPointerDown={(e) => startDockDrag("flow.videoGen", e, () => addAtCenter("flow.videoGen"))}
      >
        <Clapperboard size={16} />
        <span className="lbl">Video Gen</span>
      </button>

      <div className="divider" />

      <button
        className="dock-btn"
        title="Import videos or images (you can also just drag files onto the canvas)"
        onClick={() => void run("canvas.importViaPicker")}
      >
        <Upload size={16} />
        <span className="lbl">Import</span>
      </button>
    </div>
  );
}
