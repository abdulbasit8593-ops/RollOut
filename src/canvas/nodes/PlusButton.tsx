/**
 * The + button on the middle-right of image cards. Opens a two-item menu:
 * "Generate image" spawns a new generator fed by this image; "Generate video"
 * wires this image into a video node.
 */
import { useEffect, useRef, useState } from "react";
import { Clapperboard, Image as ImageIcon, Plus } from "lucide-react";
import { newGenFromImage, newVideoFromMedia } from "../../gen/genFeature";

export function PlusButton({ nodeId, kind }: { nodeId: string; kind: "image" | "video" }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as globalThis.Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [open]);

  return (
    <div ref={rootRef} className="plus-wrap nodrag">
      <button
        className="plus-btn"
        title="Create something from this"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <Plus size={13} />
      </button>
      {open && (
        <div className="plus-menu nopan" onPointerDown={(e) => e.stopPropagation()}>
          {kind === "image" && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                newGenFromImage(nodeId);
              }}
            >
              <ImageIcon size={13} /> Generate image
            </button>
          )}
          <button
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
              newVideoFromMedia(nodeId);
            }}
          >
            <Clapperboard size={13} /> Generate video
          </button>
        </div>
      )}
    </div>
  );
}
