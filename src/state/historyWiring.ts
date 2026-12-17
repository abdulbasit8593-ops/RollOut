/**
 * Phase 12: wires the kernel history service to the real singletons at module
 * evaluation (the mediaWiring pattern). Imported by the boot shell only —
 * tests build their own service over fakes, so importing the bus elsewhere
 * never drags IDB writes into a suite. The money ledger (src/kernel/spend/ledger.ts)
 * is pointed at the same kernel database here: it is in memory until this runs.
 */
import { commandBus } from "../kernel/commands/bus";
import { eventHub } from "../kernel/events/hub";
import { runRegistry } from "../kernel/runs/runRegistry";
import { createHistory } from "../kernel/services/history";
import { createIdbHistoryPersistence } from "../kernel/services/historyIdb";
import { createIdbLedgerPersistence, ledger } from "../kernel/spend/ledger";
import { configureGenHistory } from "../plugins/gen-kit/runKey";

export const history = createHistory({
  hub: eventHub,
  getRun: (runId) => runRegistry.getRun(runId),
  actionLog: commandBus.actionLog,
  persistence: createIdbHistoryPersistence(),
});

// the ledger's lines go to broll-kernel's `ledger` store from boot on (FR-PAY-04/05: they must survive a restart)
ledger.persistTo(createIdbLedgerPersistence());

// the duplicate-request hint reads the runKeys index through this seam (P7)
configureGenHistory({ find: (projectId, runKey) => history.findRunKey(projectId, runKey) });
