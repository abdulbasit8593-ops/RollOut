/**
 * The real KernelApi (Phase 4, F9): the kernel object plus the app-side
 * providers it may not import itself. `system.snapshot` serves
 * `kernel.getSnapshot()` to agents; the MCP gateway (Phase 10) will hold this
 * same object.
 */
import { commandBus } from "../kernel/commands/bus";
import { eventHub } from "../kernel/events/hub";
import { createKernel, type KernelApi } from "../kernel/kernel";
import { runRegistry } from "../kernel/runs/runRegistry";
import { canvasStore } from "../state/canvasStore";
import { useApp } from "../state/appStore";
import { ingestStats } from "../state/controller";
import { mediaService } from "../kernel/media/mediaService";
import "../media/mediaWiring"; // the media plane is wired before anyone reads its stats
import { useProjects } from "../projects/projectsStore";
import { getEngineMode } from "../plugins/gen-kit/engine";
import { providerRuntime } from "../plugins/gen-kit/runtime";
import { queueStats } from "../plugins/gen-kit/jobQueue";
import { SCHEMA_VERSION } from "../types";
import { compactGraph } from "./graphView";

export const kernel: KernelApi = createKernel({
  bus: commandBus,
  hub: eventHub,
  runs: runRegistry,
  providers: {
    project: () => {
      const s = useProjects.getState();
      const p = s.activeId ? s.projects[s.activeId] : undefined;
      return p ? { id: p.id, name: p.name } : { id: null };
    },
    canvas: () => {
      const s = canvasStore.getState();
      if (!s.id) return null;
      return compactGraph(s.nodes, s.edges, { canvasId: s.id, name: s.name, rev: s.rev, viewport: s.viewport, ...(s.derivedFrom ? { derivedFrom: s.derivedFrom } : {}) }, runRegistry);
    },
    engineMode: () => getEngineMode(),
    testMode: () => providerRuntime().testMode(),
    queue: () => queueStats(),
    pending: () => useApp.getState().queuePending,
    ingest: () => ingestStats(),
    media: () => mediaService.stats(),
    schemaVersion: SCHEMA_VERSION,
  },
});
