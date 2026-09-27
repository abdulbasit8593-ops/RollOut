/**
 * Node executors (Phase 7, J13): the CODE that runs a plugin-contributed node
 * type, registered by node-type id beside its manifest. `gen.run` asks
 * `executorFor(node.type)`; when one exists the host runs it inside a kernel
 * run under the owning plugin's id (host.executeNode). Core generators keep
 * their engine path — no core node registers an executor.
 */
import type { ExecuteNodeOpts, ExecutorRunOpts, NodeExecutor, NodeRunResult } from "../plugins/context";

export interface ExecutorEntry {
  fn: NodeExecutor;
  pluginId: string;
  /** the lane / verb the host opens the executor's run with */
  runOpts?: ExecutorRunOpts;
}

const executors = new Map<string, ExecutorEntry>();

export function registerExecutor(typeId: string, fn: NodeExecutor, pluginId: string, runOpts?: ExecutorRunOpts): () => void {
  const rec: ExecutorEntry = { fn, pluginId, ...(runOpts ? { runOpts: { ...runOpts } } : {}) };
  executors.set(typeId, rec);
  return () => {
    if (executors.get(typeId) === rec) executors.delete(typeId);
  };
}

export function executorFor(typeId: string | undefined): ExecutorEntry | undefined {
  return typeId === undefined ? undefined : executors.get(typeId);
}

type Runner = (node: { id: string; type: string; data: Record<string, unknown> }, opts?: ExecuteNodeOpts) => Promise<NodeRunResult | undefined>;
let runner: Runner | null = null;

/** The host installs how a node with an executor is run (host.executeNode); app code never imports the host for it. */
export function configureExecutorRunner(fn: Runner | null): void {
  runner = fn;
}

/** true when `gen.run` should hand this node to a plugin executor instead of the engine */
export function hasExecutor(typeId: string | undefined): boolean {
  return executorFor(typeId) !== undefined;
}

/**
 * Run a plugin node through its executor inside a kernel run; the host settles the card (its `lastRun`)
 * on `opts.canvasId` (default: the canvas open now) and resolves to the executor's result. Throws when
 * no host runner is installed; the executor's own error only with `rethrow`.
 */
export async function runExecutor(node: { id: string; type: string; data: Record<string, unknown> }, opts?: ExecuteNodeOpts): Promise<NodeRunResult | undefined> {
  if (!runner) throw new Error("no plugin host is wired (configureExecutorRunner)");
  return runner(node, opts);
}

/** Tests only. */
export function resetExecutors(): void {
  executors.clear();
}
