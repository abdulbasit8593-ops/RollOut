/**
 * The right-click menu of a grade slider (2026-09-17): copy THIS parameter
 * (several copies add up), copy the whole grade, paste what was copied onto
 * this card or onto every selected media card — `adjust.copy` with `paths`
 * and `adjust.paste` over the selection (one undo step for the batch).
 */
import type { MouseEvent } from "react";
import { run } from "../../commands/ui";
import { useApp } from "../../state/appStore";
import { canvasStore } from "../../state/canvasStore";
import { mediaTypeOf } from "../../kernel/registry/inspectorSections";
import { adjustClipboardLabels } from "../nodeEdits";

export function gradeParamMenu(e: MouseEvent, nodeId: string, path: string, label: string): void {
  e.preventDefault();
  e.stopPropagation();
  const held = adjustClipboardLabels();
  const selected = canvasStore
    .getState()
    .nodes.filter((n) => n.selected && mediaTypeOf({ id: n.id, type: n.type, data: n.data as Record<string, unknown> }) !== null)
    .map((n) => n.id);
  const targets = selected.length > 1 ? selected : [nodeId];
  const what = held === "grade" ? "the colour grade" : held ? `${held.length} parameter${held.length === 1 ? "" : "s"}` : "";
  useApp.getState().openCtxMenu({
    x: e.clientX,
    y: e.clientY,
    items: [
      { label: `Copy ${label}`, run: () => void run("adjust.copy", { nodeId, paths: [path] }) },
      { label: "Copy the whole grade", run: () => void run("adjust.copy", { nodeId }) },
      ...(held
        ? [
            { label: `Paste ${what} → this card`, run: () => void run("adjust.paste", { nodeIds: [nodeId] }) },
            ...(targets.length > 1 ? [{ label: `Paste ${what} → the ${targets.length} selected cards`, run: () => void run("adjust.paste", { nodeIds: targets }) }] : []),
          ]
        : []),
    ],
  });
}
