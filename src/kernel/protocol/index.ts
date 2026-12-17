/**
 * The kernel protocol: pure types + zod schemas + tiny helpers. No React, no
 * DOM, no Tauri, no stores (enforced by tests/kernelImports.test.ts).
 * Designed as a wire format — Phase 10 sends these shapes across a process
 * boundary.
 */
export * from "./ids";
export * from "./errors";
export * from "./status";
export * from "./events";
export * from "./media";
export * from "./commands";
export * from "./agentRoles";
export * from "./manifests";
export * from "./worker";
export * from "./nodeUi";
