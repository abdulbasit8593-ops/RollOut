/**
 * The Image-Gen / Video-Gen card shells (visuals copied from the ElevenLabs
 * Flows reference). The Run button is intentionally disabled — wiring these
 * to real generation engines is a later phase, by design.
 */
import { memo, useEffect, useState } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Clapperboard, Image as ImageIcon } from "lucide-react";
import type { GenNodeData } from "../../types";
import { canvasStore } from "../../state/canvasStore";

const LOOKS = {
  imageGen: { label: "Image", model: "GPT Image 2", chips: ["9:16", "1K", "Medium"], Icon: ImageIcon, cls: "image" },
  videoGen: { label: "Video", model: "Veo 3.1 Fast", chips: ["9:16", "720p", "4s"], Icon: Clapperboard, cls: "video" },
} as const;

function GenNodeInner({ id, type, data, selected }: NodeProps) {
  const d = data as GenNodeData;
  const look = LOOKS[type as keyof typeof LOOKS] ?? LOOKS.imageGen;
  const Icon = look.Icon;

  // The textarea edits locally and commits to the store on blur, so undo
  // gets one clean history entry per editing session (and typing stays fast).
  const [prompt, setPrompt] = useState(d.prompt);
  useEffect(() => setPrompt(d.prompt), [d.prompt]); // reflect undo/redo

  return (
    <div className={selected ? "rf-selected" : ""}>
      <div className={`gen-node ${look.cls}`}>
        <div className="gen-head">
          <Icon size={15} />
          <span className="kind">{look.label}</span>
          <span className="model">{look.model}</span>
        </div>
        <div className="gen-well">Your generation will appear here</div>
        <div className="gen-foot">
          <textarea
            className="nodrag nowheel"
            placeholder={`Describe the ${look.label.toLowerCase()}...`}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onBlur={() => canvasStore.getState().commitPrompt(id, prompt)}
            rows={2}
          />
          <button className="gen-run" disabled title="Generation wiring comes later — this is a visual shell">
            Run
          </button>
        </div>
        <div className="gen-chips">
          {look.chips.map((c) => (
            <span key={c}>{c}</span>
          ))}
        </div>
      </div>

      {/* Image feeds into Video, like the reference: image(out) -> video(in). */}
      {type === "videoGen" && <Handle type="target" position={Position.Left} id="in" />}
      <Handle type="source" position={Position.Right} id="out" />
    </div>
  );
}

export const GenNode = memo(GenNodeInner);
