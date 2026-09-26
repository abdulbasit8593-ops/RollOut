/**
 * The React side of the canvas graph index (rebuild step C2a, data plane R2):
 * every hook subscribes to ONE id (or to the index's keys) and returns an
 * object the index stores, so a component re-renders only when ITS facts,
 * content or key changed — never because another card moved.
 *
 * - useNodeFacts(id)     — the card's derived facts (notes, pile, refs, ports, source, plugin ext, selected)
 * - useEdgeFacts(id)     — the edge's derived facts (neighborSelected)
 * - useNodeContent(id)   — {id, type, data}: a new object only when the type or the data changed
 * - useNodeData(id)      — that content's data
 * - useCanvasKey(k)      — one of the index's keys (counts, joined ids, the pool, the facet signature)
 * - useStructureDerived  — a panel's own PRIMITIVE fold of (nodes, edges), recomputed once per structure change
 * - useNavigatorModel()  — the Navigator's model, rebuilt once per structure change
 * - useMeasuredCount()   — how many cards React Flow has measured (FlowCanvas's edge revalidation; a geometry signal)
 *
 * The rule for new code: a component never selects over `s.nodes` / `s.edges`
 * (tests/canvasSelectors.gate.test.ts — only FlowCanvas's React Flow binding
 * does); a handler reads `canvasIndex.current()`.
 */
import "./canvasStore"; // the live store binds the index at its evaluation — importing a hook guarantees it is bound
import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import type { Edge, Node } from "@xyflow/react";
import { canvasIndex, EMPTY_EDGE_FACTS, EMPTY_FACTS, type CanvasKeys, type EdgeFacts, type NodeContent, type NodeFacts } from "./canvasIndex";
import { buildNavigator, type NavModel, type NavNode } from "../navigator/selector";

const NOOP_UNSUB = () => {};
const noopSubscribe = () => NOOP_UNSUB;

export function useNodeFacts(id: string): NodeFacts {
  const subscribe = useCallback((cb: () => void) => canvasIndex.subscribeId(id, cb), [id]);
  const get = () => canvasIndex.current().factsById.get(id) ?? EMPTY_FACTS;
  return useSyncExternalStore(subscribe, get, get);
}

export function useEdgeFacts(id: string): EdgeFacts {
  const subscribe = useCallback((cb: () => void) => canvasIndex.subscribeEdge(id, cb), [id]);
  const get = () => canvasIndex.current().edgeFactsById.get(id) ?? EMPTY_EDGE_FACTS;
  return useSyncExternalStore(subscribe, get, get);
}

export function useNodeContent(id: string | null | undefined): NodeContent | undefined {
  const subscribe = useCallback((cb: () => void) => (id ? canvasIndex.subscribeId(id, cb) : NOOP_UNSUB), [id]);
  const get = () => (id ? canvasIndex.current().contentById.get(id) : undefined);
  return useSyncExternalStore(id ? subscribe : noopSubscribe, get, get);
}

export function useNodeData<T = Record<string, unknown>>(id: string | null | undefined): T | undefined {
  return useNodeContent(id)?.data as T | undefined;
}

export function useCanvasKey<K extends keyof CanvasKeys>(k: K): CanvasKeys[K] {
  const get = () => canvasIndex.current().keys[k];
  return useSyncExternalStore(canvasIndex.subscribe, get, get);
}

const getMeasured = () => canvasIndex.current().measuredCount;
const subscribeMeasured = (cb: () => void) => canvasIndex.subscribeMeasured(cb);

/** How many cards React Flow has measured: moves when a card is measured for the first time, never on a drag frame. */
export function useMeasuredCount(): number {
  return useSyncExternalStore(subscribeMeasured, getMeasured, getMeasured);
}

const sameDeps = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]));

/**
 * A panel's or plugin's own fold over the graph. `fn` must be pure of (nodes, edges) plus `deps` and return a
 * PRIMITIVE (a joined key, a count, a flag); it runs once per structure change (or deps change), never per
 * drag frame or selection click.
 */
export function useStructureDerived<T extends string | number | boolean | null>(
  fn: (nodes: readonly Node[], edges: readonly Edge[]) => T,
  deps: readonly unknown[],
): T {
  const cache = useRef<{ version: number; deps: readonly unknown[]; value: T } | null>(null);
  const get = () => {
    const idx = canvasIndex.current();
    const c = cache.current;
    if (c && c.version === idx.structureVersion && sameDeps(c.deps, deps)) return c.value;
    const value = fn(idx.nodes, idx.edges);
    cache.current = { version: idx.structureVersion, deps, value };
    return value;
  };
  return useSyncExternalStore(canvasIndex.subscribe, get, get);
}

let navCache: { version: number; model: NavModel } | null = null;

/** The Navigator's model, built once per structure change (a drag or a selection click never rebuilds it). */
export function useNavigatorModel(): NavModel {
  const get = () => canvasIndex.current().structureVersion;
  const version = useSyncExternalStore(canvasIndex.subscribe, get, get);
  return useMemo(() => {
    if (navCache && navCache.version === version) return navCache.model;
    const i = canvasIndex.current();
    const model = buildNavigator(i.nodes as readonly NavNode[], i.edges);
    navCache = { version, model };
    return model;
  }, [version]);
}
