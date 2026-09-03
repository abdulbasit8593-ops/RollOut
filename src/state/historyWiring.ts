/**
 * Phase 12: wires the kernel history service to the real singletons at module
 * evaluation (the mediaWiring pattern). Imported by the boot shell only —
 * tests build their own service over fakes, so importing the bus elsewhere
 * never drags IDB writes into a suite.
 */
import { commandBus } from "../kernel/commands/bus";
import { eventHub } from "../kernel/events/hub";
import { runRegistry } from "../kernel/runs/runRegistry";
import { createHistory } from "../kernel/services/history";
import { createIdbHistoryPersistence } from "../kernel/services/historyIdb";
import { configureGenHistory } from "../plugins/gen-kit/runKey";

export const history = createHistory({
  hub: eventHub,
  getRun: (runId) => runRegistry.getRun(runId),
  actionLog: commandBus.actionLog,
  persistence: createIdbHistoryPersistence(),
});

// the duplicate-request hint reads the runKeys index through this seam (P7)
configureGenHistory({ find: (projectId, runKey) => history.findRunKey(projectId, runKey) });
