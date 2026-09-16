/**
 * Adjust / Speed (video only, order 10 — 2026-09-16, moved out of the Edit
 * tab the user retired): the snapping speed slider whose readout is
 * editable. The live value goes to useLiveEdit (the preview follows, no
 * store write); the commit dispatches `speed.set` (one undo step — I19).
 * Trimming moved to the canvas timeline (the Studio's strip under the canvas).
 */
import { useEffect } from "react";
import { run } from "../../commands/ui";
import { useCanvas } from "../../state/canvasStore";
import { useLiveEdit } from "../liveEdit";
import { SPEED_MAX, SPEED_MIN, SPEED_PRESETS } from "../../media/editSchema";
import { SliderRow } from "../SliderRow";

const round = (v: number, places = 2) => Number(v.toFixed(places));

export function SpeedSection({ nodeId }: { nodeId: string }) {
  const stored = useCanvas((s) => (s.nodes.find((n) => n.id === nodeId)?.data as { speed?: number } | undefined)?.speed);
  const live = useLiveEdit((s) => (s.live?.nodeId === nodeId ? s.live.speed : undefined));
  // a gesture abandoned mid-way must not outlive this section (review M1)
  useEffect(() => () => useLiveEdit.getState().clearLive(nodeId), [nodeId]);
  const speed = live ?? stored ?? 1;
  return (
    <SliderRow
      label="Speed"
      value={speed}
      min={SPEED_MIN}
      max={SPEED_MAX}
      step={0.05}
      bigStep={0.5}
      defaultValue={1}
      scale="log"
      snapPoints={SPEED_PRESETS}
      format={(v) => `${Number(v.toFixed(2))}×`}
      onInput={(v) => useLiveEdit.getState().setLive(nodeId, { speed: v })}
      onCommit={(v) => void run("speed.set", { nodeId, speed: round(v) })}
    />
  );
}
