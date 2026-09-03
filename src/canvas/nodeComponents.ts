/**
 * The host-side node component registry (Phase 7, J13). A node-type manifest
 * names its React component (`ui.component`); the kernel never sees React, so
 * the NAME → component table lives here, in app code. Core components register
 * at module evaluation; a plugin registers its own through
 * `ctx.nodeTypes.register(manifest, components)` and they vanish on deactivate.
 * `nodeTypesTable()` is what React Flow's `nodeTypes` prop reads — a stable
 * reference until a manifest or a component changes (useSyncExternalStore).
 */
import type { ComponentType } from "react";
import type { NodeProps } from "@xyflow/react";
import { listNodeTypes, onNodeTypesChanged } from "../kernel/registry/nodeTypes";
import { log } from "../plugins/terminal/store";
import { AssetNode } from "./nodes/AssetNode";
import { UnknownNode } from "./nodes/UnknownNode";
import { GenImageNode } from "./nodes/GenImageNode";
import { GenVideoNode } from "./nodes/GenVideoNode";
import { ImageGenNode } from "./nodes/ImageGenNode";
import { TextNode } from "./nodes/TextNode";
import { VideoGenNode } from "./nodes/VideoGenNode";

type NodeComponent = ComponentType<NodeProps>;

const components = new Map<string, NodeComponent>();
const listeners = new Set<() => void>();
let version = 0;
let tableVersion = -1;
let table: Record<string, NodeComponent> = {};

function bump(): void {
  version++;
  for (const l of [...listeners]) l();
}

/** Register a component under the name manifests use; returns the disposer (a plugin deactivating). */
export function registerNodeComponent(name: string, component: unknown): () => void {
  const comp = component as NodeComponent;
  components.set(name, comp);
  bump();
  return () => {
    if (components.get(name) === comp) {
      components.delete(name);
      bump();
    }
  };
}

export function nodeComponent(name: string): NodeComponent | undefined {
  return components.get(name);
}

/** Tell React Flow's table that a manifest changed without a component change (a plugin registered a type over a known component). */
export function invalidateNodeTypesTable(): void {
  bump();
}

/** type id → component for every registered manifest whose component is known; unknown names are narrated once per table build. */
export function nodeTypesTable(): Record<string, NodeComponent> {
  if (tableVersion !== version) {
    // I20 (FP1-1): React Flow uses `default` for any type absent from this
    // table — a node whose plugin is disabled renders the data-preserving
    // placeholder instead of crashing or vanishing.
    const next: Record<string, NodeComponent> = { default: UnknownNode as NodeComponent };
    for (const m of listNodeTypes()) {
      const comp = components.get(m.ui.component);
      if (!comp) log("canvas", `node type "${m.id}" names an unknown component "${m.ui.component}" — it renders as a plain box`);
      else next[m.id] = comp;
    }
    table = next;
    tableVersion = version;
  }
  return table;
}

export function subscribeNodeComponents(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

// FP1-1 smoke fix: the table follows the KERNEL registry, not only the host's
// ctx path — a provider plugin arming its types from activate() (after the
// canvas already built the table) must reach React Flow, or its generators
// render as I20 placeholders while Settings says "active".
onNodeTypesChanged(bump);

// the six core components, under the names the core manifests use
registerNodeComponent("AssetNode", AssetNode);
registerNodeComponent("ImageGenNode", ImageGenNode);
registerNodeComponent("VideoGenNode", VideoGenNode);
registerNodeComponent("GenImageNode", GenImageNode);
registerNodeComponent("GenVideoNode", GenVideoNode);
registerNodeComponent("TextNode", TextNode);
