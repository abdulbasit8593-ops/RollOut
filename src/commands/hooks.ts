/**
 * App-side wiring of the kernel bus: the availability probes, the undo
 * snapshot, correlation stamps, the terminal logger, and — until Phase 3
 * builds the event hub — an event stub that narrates command outcomes to the
 * Terminal. The kernel never reads a store (§4); everything it needs is here.
 */
import type { CommandBus } from "../kernel/commands/bus";
import type { KernelErrorLike } from "../kernel/protocol/errors";
import { canvasStore } from "../state/canvasStore";
import { useProjects } from "../projects/projectsStore";
import { term } from "../terminal/terminalStore";

/** Errors that mean "the caller got it wrong", not "something broke" — warn, do not scream. */
const SOFT_CODES = new Set(["NOT_AVAILABLE", "BAD_PARAMS", "UNKNOWN_COMMAND", "NOT_FOUND", "REJECTED", "SINGLE_CANVAS", "EMPTY_CLIPBOARD", "CATEGORY_DISABLED", "NOT_A_GENERATOR", "EMPTY_DOC", "WRONG_PROJECT", "UNSUPPORTED_ITEM", "UNSUPPORTED_NODE", "NOT_READY", "NO_CANVAS_VIEW", "NO_SELECTION", "PROJECT_OPEN"]);

export function installBusHooks(bus: CommandBus): void {
  bus.setHooks({
    availability: () => {
      const projectOpen = useProjects.getState().activeId !== null;
      // C3: never trust canvasStore.id alone — the gate can sit over a store that still holds a canvas
      return { projectOpen, canvasOpen: projectOpen && canvasStore.getState().id !== null };
    },
    snapshot: () => canvasStore.getState().snapshot(),
    context: () => {
      const canvasId = canvasStore.getState().id;
      const projectId = useProjects.getState().activeId;
      return { ...(canvasId ? { canvasId } : {}), ...(projectId ? { projectId } : {}) };
    },
    log: (level, tag, text, detail) => term[level](tag, text, detail),
    emit: (name, payload) => {
      const p = payload as { name?: string; durationMs?: number; source?: string; undo?: string; error?: KernelErrorLike; canvasId?: string };
      if (name === "command.completed") {
        // selection/camera/query commands (undo:"none") would flood the 600-entry terminal; the action log keeps them all (D8)
        if (p.undo !== "none") term.debug("cmd", `${p.name} · ${p.durationMs} ms · ${p.source}`);
      } else if (name === "command.failed") {
        const text = `${p.name} failed: ${p.error?.message ?? "unknown error"}`;
        if (p.error && SOFT_CODES.has(p.error.code)) term.warn("cmd", text, p.error.detail);
        else term.error("cmd", text, p.error?.detail);
      } else if (name === "canvas.changed" || name === "canvas.opened") {
        term.debug("canvas", `${name} ${p.canvasId ?? ""}`);
      }
    },
  });
}
