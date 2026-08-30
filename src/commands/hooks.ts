/**
 * App-side wiring of the kernel bus: the availability probes, the undo
 * snapshot, correlation stamps and the terminal logger. Since Phase 3 the
 * emit hook is the real event hub — the Terminal narrates failures through
 * its own `command.failed` subscription (terminalStore.ts), not here.
 * The kernel never reads a store (§4); everything it needs is injected.
 */
import type { CommandBus } from "../kernel/commands/bus";
import { eventHub } from "../kernel/events/hub";
import { canvasStore } from "../state/canvasStore";
import { useProjects } from "../projects/projectsStore";
import { term } from "../plugins/terminal/store";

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
    log: (level, tag, text, detail, ctx) => term[level](tag, text, detail, ctx),
    emit: (name, payload, ctx) => eventHub.emit(name, payload, ctx),
  });
}
