/**
 * Put a library prompt into a generator's prompt box — through commitPrompt,
 * so one Ctrl+Z brings the typed prompt back (Phase 2, decision D3; the
 * picker used to patch with updateNodeData, which never snapshots).
 */
import { canvasStore } from "../../state/canvasStore";

export function applyPromptToGenerator(genId: string, text: string): void {
  canvasStore.getState().commitPrompt(genId, text);
}
