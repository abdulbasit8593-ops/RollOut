/** One-phase shim (Phase 7): the Terminal log service lives in src/plugins/terminal/store.ts. Removed in Phase 8. */
export { log, term, useTerminal, formatEntry, SOFT_CODES, channelOf, channelsOf, visibleEntries } from "../plugins/terminal/store";
export type { TermEntry, TermFilter, TermLevel, TerminalState } from "../plugins/terminal/store";
