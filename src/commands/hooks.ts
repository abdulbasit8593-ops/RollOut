/**
 * App-side wiring of the kernel bus: the availability probes, the undo
 * snapshot, correlation stamps, the terminal logger and the spend gate's
 * "Approve spending" popup (confirmSpend). Since Phase 3 the
 * emit hook is the real event hub — the Terminal narrates failures through
 * its own `command.failed` subscription (terminalStore.ts), not here.
 * The kernel never reads a store (§4); everything it needs is injected.
 */
import type { CommandBus } from "../kernel/commands/bus";
import { eventHub } from "../kernel/events/hub";
import { canvasStore, isDerivedCanvasOpen } from "../state/canvasStore";
import { useApp } from "../state/appStore";
import { configureHistoryFocus, registerHistoryProvider } from "../kernel/registry/history";
import { useProjects } from "../projects/projectsStore";
import { term } from "../plugins/terminal/store";
import { activeSurface } from "../shortcuts/router";
import { confirmDialog } from "../ui/dialogs";
import { spendQuestion } from "../kernel/spend/spendBook";

export function installBusHooks(bus: CommandBus): void {
  // FP2-4: the canvas is one undo provider among others; history.undo asks the provider of the ACTIVE key surface
  // (the panel clicked last: the canvas, the strip, the Studio), else the provider of the focused view
  configureHistoryFocus({ view: () => useApp.getState().view, surface: activeSurface });
  registerHistoryProvider({
    id: "canvas",
    views: ["canvas"],
    canUndo: () => canvasStore.getState().past.length > 0,
    canRedo: () => canvasStore.getState().future.length > 0,
    undo: () => {
      const before = canvasStore.getState().past.length;
      canvasStore.getState().undo();
      return before > 0;
    },
    redo: () => {
      const before = canvasStore.getState().future.length;
      canvasStore.getState().redo();
      return before > 0;
    },
  });
  bus.setHooks({
    availability: () => {
      const projectOpen = useProjects.getState().activeId !== null;
      // C3: never trust canvasStore.id alone — the gate can sit over a store that still holds a canvas
      return { projectOpen, canvasOpen: projectOpen && canvasStore.getState().id !== null };
    },
    // core change 1 of the harness: the bus refuses a `structural` command while the open canvas is drawn from a plan
    isDerivedCanvasOpen: () => isDerivedCanvasOpen(),
    snapshot: () => canvasStore.getState().snapshot(),
    context: () => {
      const canvasId = canvasStore.getState().id;
      const projectId = useProjects.getState().activeId;
      return { ...(canvasId ? { canvasId } : {}), ...(projectId ? { projectId } : {}) };
    },
    log: (level, tag, text, detail, ctx) => term[level](tag, text, detail, ctx),
    emit: (name, payload, ctx) => eventHub.emit(name, payload, ctx),
  });
  // the spend gate's question to a person (core change 3): the one popup system, the sum shown before the yes
  bus.setHooks({ confirmSpend: (q) => confirmDialog({ title: "Approve spending", message: spendQuestion(q), okLabel: "Approve", cancelLabel: "Cancel" }) });
}
