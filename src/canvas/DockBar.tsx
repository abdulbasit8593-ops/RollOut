/**
 * The bottom-center dock (styled after the ElevenLabs Flows toolbar).
 * Gen buttons work two ways: click = add at the middle of the screen,
 * drag = drop the new node exactly where you release (pointer ghost).
 */
import { Clapperboard, Hand, Image as ImageIcon, MousePointer2, StickyNote, Upload } from "lucide-react";
import { useApp } from "../state/appStore";
import { canvasStore } from "../state/canvasStore";
import { importViaPicker } from "../state/controller";
import type { GenKind } from "../types";
import { startDockDrag } from "./dockDrag";
import { getRf } from "./rfInstance";

function screenCenter() {
  return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
}

function addAtCenter(kind: GenKind) {
  const rf = getRf();
  if (!rf) return;
  canvasStore.getState().addGenNode(kind, rf.screenToFlowPosition(screenCenter()));
}

export function DockBar() {
  const tool = useApp((s) => s.tool);
  const setTool = useApp((s) => s.setTool);

  return (
    <div className="dock">
      <button
        className={`dock-btn ${tool === "select" ? "active" : ""}`}
        title="Select (V)"
        onClick={() => setTool("select")}
      >
        <MousePointer2 size={16} />
      </button>
      <button
        className="dock-btn"
        title="Text note — attaches information to any node"
        onClick={() => {
          const rf = getRf();
          if (rf) canvasStore.getState().addTextNode(rf.screenToFlowPosition(screenCenter()));
        }}
      >
        <StickyNote size={16} />
      </button>
      <button
        className={`dock-btn ${tool === "hand" ? "active" : ""}`}
        title="Hand — pan the canvas (H, or hold Space)"
        onClick={() => setTool("hand")}
      >
        <Hand size={16} />
      </button>

      <div className="divider" />

      <button
        className="dock-btn"
        title="Add an Image Generation node (click, or drag onto the canvas)"
        onPointerDown={(e) => startDockDrag("imageGen", e, () => addAtCenter("imageGen"))}
      >
        <ImageIcon size={16} />
        <span className="lbl">Image Gen</span>
      </button>
      <button
        className="dock-btn"
        title="Add a Video Generation node (click, or drag onto the canvas)"
        onPointerDown={(e) => startDockDrag("videoGen", e, () => addAtCenter("videoGen"))}
      >
        <Clapperboard size={16} />
        <span className="lbl">Video Gen</span>
      </button>

      <div className="divider" />

      <button
        className="dock-btn"
        title="Import videos or images (you can also just drag files onto the canvas)"
        onClick={() => {
          const rf = getRf();
          if (rf) void importViaPicker(screenCenter(), (p) => rf.screenToFlowPosition(p));
        }}
      >
        <Upload size={16} />
        <span className="lbl">Import</span>
      </button>
    </div>
  );
}
