/**
 * Node executors (Phase 7, J13): the CODE that runs a plugin-contributed node
 * type, registered by node-type id beside its manifest. `gen.run` asks
 * `executorFor(node.type)`; when one exists the host runs it inside a kernel
 * run under the owning plugin's id (host.executeNode). Core generators keep
 * their engine path — no core node registers an executor.
 */
import type { NodeExecutor } from "../plugins/context";

export interface ExecutorEntry {
  fn: NodeExecutor;
  pluginId: string;
}

const executors = new Map<string, ExecutorEntry>();

export function registerExecutor(typeId: string, fn: NodeExecutor, pluginId: string): () => void {
  const rec: ExecutorEntry = { fn, pluginId };
  executors.set(typeId, rec);
  return () => {
    if (executors.get(typeId) === rec) executors.delete(typeId);
  };
}

export function executorFor(typeId: string | undefined): ExecutorEntry | undefined {
  return typeId === undefined ? undefined : executors.get(typeId);
}

/** Tests only. */
export function resetExecutors(): void {
  executors.clear();
}
