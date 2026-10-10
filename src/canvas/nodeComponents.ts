/**
 * The host-side node component registry (Phase 7, J13). A node-type manifest
 * names its React component (`ui.component`); the kernel never sees React, so
 * the NAME → component table lives here, in app code. Core components register
 * at module evaluation; a plugin registers its own through
 * `ctx.nodeTypes.register(manifest, components)` and they vanish on deactivate.
 * `nodeTypesTable()` is what React Flow's `nodeTypes` prop reads — a stable
 * reference until a manifest or a component changes (useSyncExternalStore).
 *
 * The node standard (rebuild step R: every bundled type is on it): a type whose
 * manifest declares `ui.size` AND `ui.header` (`rendersOnShell`) is routed to
 * the ONE node shell (src/canvas/shell/NodeShell.tsx) — its `ui.component` /
 * `ui.still` names are its LIVE / STILL bodies, resolved by the shell through
 * this same registry. A type that does not (an INSTALLED apiVersion-1 node
 * plugin) renders its own component inside the legacy frame
 * (shell/LegacyFrame.tsx: the stored box, the one ring, its manifest's ports).
 * There is no other route: no card draws its own frame, ring or handles.
 */
import { useSyncExternalStore, type ComponentType } from "react";
import type { NodeProps } from "@xyflow/react";
import { listNodeTypes, onNodeTypesChanged } from "../kernel/registry/nodeTypes";
import { rendersOnShell } from "./createNode";
import { NodeShell } from "./shell/NodeShell";
import { legacyFramed } from "./shell/LegacyFrame";
import { PLACEHOLDER_LIVE, PLACEHOLDER_STILL } from "./shell/types";
import { log } from "../plugins/terminal/store";
import { AssetLive } from "./nodes/AssetNode";
import { UnknownLive } from "./nodes/UnknownNode";
import { UnknownStill } from "./nodes/UnknownStill";
import { ResultLive } from "./nodes/ResultLive";
import { GeneratorLive } from "./nodes/GeneratorLive";
import { GeneratorStill } from "./nodes/GeneratorStill";
import { TextLive } from "./nodes/TextLive";
import { TextStill } from "./nodes/TextStill";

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

/** the registry's version: moves whenever a component or a node type (un)registers */
export function nodeComponentsVersion(): number {
  return version;
}

/** Re-render when a component or a node type (un)registers (the node shell re-reads its manifest and bodies). */
export function useNodeComponentsVersion(): number {
  return useSyncExternalStore(subscribeNodeComponents, nodeComponentsVersion, nodeComponentsVersion);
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
    // placeholder instead of crashing or vanishing. Since F1 that is the node
    // shell's placeholder path (the stored box, ports from its stored edges,
    // the UnknownStill / UnknownLive bodies).
    const next: Record<string, NodeComponent> = { default: NodeShell as NodeComponent };
    for (const m of listNodeTypes()) {
      if (rendersOnShell(m)) {
        // the node standard: the shell draws the card; ui.component is its LIVE body (a still-only card may have none yet)
        if (!components.has(m.ui.component)) log("canvas", `node type "${m.id}" names an unknown live body "${m.ui.component}" — its card stays still`);
        next[m.id] = NodeShell as NodeComponent;
        continue;
      }
      // an installed apiVersion-1 type (no ui.size / ui.header): its own component inside the legacy frame
      const comp = components.get(m.ui.component);
      if (!comp) log("canvas", `node type "${m.id}" names an unknown component "${m.ui.component}" — it renders as a placeholder`);
      else next[m.id] = legacyFramed(comp);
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

// the core components, under the names the core manifests use (a card on the
// shell registers its LIVE body under ui.component and its STILL under ui.still)
registerNodeComponent("AssetLive", AssetLive);
// the provider generators' shared bodies (the gen-kit factory's manifests name them: a provider ships zero React)
registerNodeComponent("GeneratorLive", GeneratorLive);
registerNodeComponent("GeneratorStill", GeneratorStill);
registerNodeComponent("ResultLive", ResultLive);
registerNodeComponent("TextLive", TextLive);
registerNodeComponent("TextStill", TextStill);
// the I20 placeholder's bodies (the shell draws a node whose type is not registered)
registerNodeComponent(PLACEHOLDER_STILL, UnknownStill);
registerNodeComponent(PLACEHOLDER_LIVE, UnknownLive);
