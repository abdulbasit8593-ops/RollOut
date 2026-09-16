/**
 * Edit / Adjust / Basic (FP1-3, ref-03): Color, Lightness and Effects — every
 * row comes from the schema's PARAMS (label, range, default, gradient), so a
 * range typed here would be a bug. Each slider: onInput = the live override
 * (the preview re-bakes, the store untouched), onCommit = `adjust.set` with
 * the one-field patch (one undo step). A group's reset is `adjust.reset`.
 */
import { RotateCcw } from "lucide-react";
import { run } from "../../commands/ui";
import { SliderRow } from "../SliderRow";
import { useLiveEdit } from "../liveEdit";
import { paramsOf, type ParamGroup } from "../../media/grade/schema";
import { groupTouched, patchAt, withPatch } from "./gradeEdit";
import { useGrade } from "./useGrade";
import { gradeParamMenu } from "./paramMenu";

const GROUPS: { id: ParamGroup; label: string }[] = [
  { id: "color", label: "Color" },
  { id: "lightness", label: "Lightness" },
  { id: "effects", label: "Effects" },
];

const whole = (v: number) => String(Math.round(v));

export function BasicTab({ nodeId }: { nodeId: string }) {
  const grade = useGrade(nodeId);
  const onInput = (path: string, v: number) => useLiveEdit.getState().setLive(nodeId, { adjust: withPatch(grade, patchAt(path, v)) });
  const onCommit = (path: string, v: number) => void run("adjust.set", { nodeId, patch: patchAt(path, v) });
  return (
    <div className={`basic-tab${grade.enabled ? "" : " bypassed"}`}>
      {GROUPS.map((g) => (
        <div className="adjust-group" key={g.id}>
          <div className="adjust-group-head">
            <span>{g.label}</span>
            <span className="grow" />
            <button className="icon-btn" title={`Reset ${g.label.toLowerCase()}`} disabled={!groupTouched(grade, g.id)} onClick={() => void run("adjust.reset", { nodeId, group: g.id })}>
              <RotateCcw size={12} />
            </button>
          </div>
          {paramsOf(g.id).map((m) => (
            <SliderRow
              key={m.path}
              label={m.label}
              value={(grade[g.id] as Record<string, number>)[m.key] ?? m.def}
              min={m.min}
              max={m.max}
              step={1}
              bigStep={10}
              defaultValue={m.def}
              snapPoints={m.bipolar ? [m.def] : undefined}
              gradient={m.gradient}
              format={whole}
              onInput={(v) => onInput(m.path, v)}
              onCommit={(v) => onCommit(m.path, v)}
              onContextMenu={(e) => gradeParamMenu(e, nodeId, m.path, m.label)}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
